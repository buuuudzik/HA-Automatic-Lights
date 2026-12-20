"""Expose the Automatic Lights add-on's live diagnostics to dashboard cards."""

import asyncio
import json

import aiohttp
import voluptuous as vol

from homeassistant.auth.permissions.const import POLICY_CONTROL, POLICY_READ
from homeassistant.components import websocket_api
from homeassistant.const import EVENT_HOMEASSISTANT_STOP
from homeassistant.core import callback


async def async_setup(hass, config):
    """Register the diagnostics subscription and share one stream from the add-on."""
    subscribers = set()
    task = None
    summary = None

    def broadcast(message):
        for callback in tuple(subscribers):
            callback(message)

    async def stream():
        nonlocal summary
        connector = aiohttp.UnixConnector(
            path=hass.config.path(".automatic_lights", "cards.sock")
        )
        timeout = aiohttp.ClientTimeout(total=None, connect=5, sock_read=45)
        async with aiohttp.ClientSession(
            connector=connector, timeout=timeout, read_bufsize=4 * 1024 * 1024
        ) as session:
            while True:
                try:
                    async with session.get("http://localhost/live") as response:
                        response.raise_for_status()
                        async for line in response.content:
                            if not line.strip():
                                continue
                            current = json.loads(line)
                            if current != summary:
                                message = _state_message(summary, current)
                                summary = current
                                broadcast(message)
                except (aiohttp.ClientError, TimeoutError, OSError, ValueError):
                    pass
                if summary is not None:
                    summary = None
                    broadcast({"summary": None})
                await asyncio.sleep(2)

    @websocket_api.websocket_command({"type": "automatic_lights/widget_info"})
    @callback
    def widget_info(hass, connection, msg):
        """Report which dashboard access protocol is running in Home Assistant."""
        connection.send_result(msg["id"], {"accessVersion": 2})

    @websocket_api.websocket_command({"type": "automatic_lights/subscribe"})
    @callback
    def subscribe(hass, connection, msg):
        nonlocal task, summary
        message_id = msg["id"]

        previous = None
        denied = False

        def forward(message):
            nonlocal previous, denied
            if not connection.user.is_admin:
                if summary and summary.get("widgetsAdminOnly") is True:
                    if not denied:
                        denied = True
                        previous = None
                        connection.send_message(websocket_api.event_message(
                            message_id, {"summary": None, "accessDenied": True}
                        ))
                    return
                public = _card_summary(summary, connection.user.permissions.check_entity)
                if public is None:
                    if not denied and previous is None and "summary" not in message:
                        return
                elif previous is not None and all(
                    public[key] == previous[key] for key in ("zones", "enabled", "simulation")
                ):
                    return
                message = {"summary": public}
                previous = public
                denied = False
            connection.send_message(websocket_api.event_message(message_id, message))

        def unsubscribe():
            nonlocal task, summary
            subscribers.discard(forward)
            if not subscribers and task is not None:
                task.cancel()
                task = None
                summary = None

        subscribers.add(forward)
        connection.subscriptions[message_id] = unsubscribe
        connection.send_result(message_id)
        forward({"summary": summary})
        if task is None:
            task = hass.async_create_background_task(stream(), "Automatic Lights diagnostics")

    @websocket_api.require_admin
    @websocket_api.websocket_command(
        {"type": "automatic_lights/set_simulation", vol.Required("enabled"): bool}
    )
    @websocket_api.async_response
    async def set_simulation(hass, connection, msg):
        await post_control(connection, msg, "simulation", {"enabled": msg["enabled"]})

    @websocket_api.websocket_command({
        "type": "automatic_lights/set_zone",
        vol.Required("zone"): str,
        vol.Exclusive("disabled", "change"): bool,
        vol.Exclusive("duration", "change"): vol.Any(int, float),
    })
    @websocket_api.async_response
    async def set_zone(hass, connection, msg):
        role = "disabled" if "disabled" in msg else "duration"
        user = connection.user
        zone = next((z for z in (summary or {}).get("zones", []) if z["id"] == msg["zone"]), None)
        if (not zone or role not in msg or "revision" not in summary
                or (not user.is_admin and (summary.get("widgetsAdminOnly")
                    or not _can_control(zone, user.permissions.check_entity, role)))):
            connection.send_error(msg["id"], "unauthorized", "Zone control unavailable.")
            return
        await post_control(connection, msg, "zone", {
            "zone": zone["id"], role: msg[role], "revision": summary["revision"],
            "admin": user.is_admin,
        })

    async def post_control(connection, msg, endpoint, payload):
        connector = aiohttp.UnixConnector(
            path=hass.config.path(".automatic_lights", "cards.sock")
        )
        try:
            async with aiohttp.ClientSession(
                connector=connector, timeout=aiohttp.ClientTimeout(total=10)
            ) as session:
                async with session.post(
                    f"http://localhost/{endpoint}", json=payload
                ) as response:
                    result = await response.json()
                    if response.status >= 400:
                        connection.send_error(msg["id"], f"{endpoint}_error", result["error"])
                        return
        except (aiohttp.ClientError, TimeoutError, OSError, ValueError):
            connection.send_error(
                msg["id"], f"{endpoint}_unavailable", "Automatic Lights is unavailable."
            )
            return
        connection.send_result(msg["id"], result)

    async def stop(_event):
        if task is not None:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)

    hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STOP, stop)
    websocket_api.async_register_command(hass, widget_info)
    websocket_api.async_register_command(hass, subscribe)
    websocket_api.async_register_command(hass, set_simulation)
    websocket_api.async_register_command(hass, set_zone)
    return True


def _state_message(previous, current):
    """Send changed fields and zones while retaining the backend's zone order."""
    if previous is None or current is None or previous.keys() != current.keys():
        return {"summary": current}
    old_zones = {zone["id"]: zone for zone in previous["zones"]}
    zones = current["zones"]
    if list(old_zones) != [zone["id"] for zone in zones]:
        return {"summary": current}
    return {
        "fields": {
            key: value
            for key, value in current.items()
            if key != "zones" and previous[key] != value
        },
        "zones": [zone for zone in zones if old_zones[zone["id"]] != zone],
    }


def _can_control(zone, check, role):
    outputs = zone.get("outputs") or []
    controls = zone.get("controls") or {}
    helper = controls.get(role + "Entity")

    def allowed(entity):
        return entity and check(entity, POLICY_READ) and check(entity, POLICY_CONTROL)

    return bool(controls and outputs and all(allowed(o.get("id")) for o in outputs)
                and (helper is None or allowed(helper)))


def _card_controls(zone, check):
    source = zone.get("controls") or {}
    result = {"disabled": None, "durationAvailable": False, "seconds": None}
    if _can_control(zone, check, "disabled"):
        for key in ("disabled", "disabledEntity", "disabledInversed"):
            result[key] = source.get(key)
    if _can_control(zone, check, "duration"):
        for key in ("durationEntity", "durationAvailable", "seconds", "min", "max", "step", "presets"):
            result[key] = source.get(key)
    return result


def _card_summary(summary, check_entity):
    """Expose visible light output state and permitted controls without internal diagnostics."""
    if summary is None:
        return None
    zones = []
    for zone in summary["zones"]:
        outputs = zone.get("outputs")
        if not isinstance(outputs, list):
            output = zone.get("output")
            details = zone.get("outputDetails") or {}
            output = details.get("id") or output
            outputs = [dict(details, id=output, state=details.get("state", zone.get("outputState")))] if output else []
        outputs = [
            {key: output[key] for key in ("id", "name", "state", "availability") if key in output}
            for output in outputs
            if output.get("id") and check_entity(output["id"], POLICY_READ)
        ]
        if outputs:
            zones.append({
                "id": zone["id"],
                "name": zone.get("name"),
                "automationEnabled": zone.get("automationEnabled"),
                "outputs": outputs,
                "controls": _card_controls(zone, check_entity),
            })
    simulation = summary.get("simulation") or {}
    return {
        "schemaVersion": summary["schemaVersion"],
        "at": summary["at"],
        "enabled": summary["enabled"],
        "zones": zones,
        "simulation": {"phase": simulation["phase"]} if "phase" in simulation else None,
        "limited": True,
    }
