"""Expose the Automatic Lights add-on's live diagnostics to dashboard cards."""

import asyncio
import json

import aiohttp
import voluptuous as vol

from homeassistant.auth.permissions.const import POLICY_READ
from homeassistant.components import websocket_api
from homeassistant.const import EVENT_HOMEASSISTANT_STOP
from homeassistant.core import callback

from .const import DOMAIN, SOCKET_DIRECTORY, SOCKET_NAME


async def async_setup(hass, config):
    """Register the bridge and import legacy YAML setup when present."""
    await _async_register_bridge(hass)
    if DOMAIN in config:
        # A leftover YAML entry must not re-enable a disabled UI entry.
        hass.data[DOMAIN]["enabled"] = not hass.config_entries.async_entries(DOMAIN)
        hass.async_create_task(hass.config_entries.flow.async_init(
            DOMAIN, context={"source": "import"}, data={}
        ))
    return True


async def async_setup_entry(hass, entry):
    """Enable the bridge for a UI-managed integration entry."""
    await _async_register_bridge(hass)
    hass.data[DOMAIN]["enabled"] = True
    hass.data[DOMAIN]["start"]()
    return True


async def async_unload_entry(hass, entry):
    """Stop streaming and disable commands when the entry is unloaded."""
    hass.data[DOMAIN]["enabled"] = False
    await hass.data[DOMAIN]["stop"]()
    return True


async def _async_register_bridge(hass):
    """Register the diagnostics subscription and share one stream from the add-on."""
    if DOMAIN in hass.data:
        return
    state = hass.data[DOMAIN] = {"enabled": False}
    subscribers = set()
    task = None
    summary = None

    def broadcast(message):
        for callback in tuple(subscribers):
            callback(message)

    async def stream():
        nonlocal summary
        connector = aiohttp.UnixConnector(
            path=hass.config.path(SOCKET_DIRECTORY, SOCKET_NAME)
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

    @callback
    def start():
        nonlocal task
        if subscribers and task is None and state["enabled"]:
            task = hass.async_create_background_task(stream(), "Automatic Lights diagnostics")

    @websocket_api.websocket_command({"type": "automatic_lights/widget_info"})
    @callback
    def widget_info(hass, connection, msg):
        """Report which dashboard access protocol is running in Home Assistant."""
        connection.send_result(msg["id"], {"accessVersion": 1})

    @websocket_api.websocket_command({"type": "automatic_lights/subscribe"})
    @callback
    def subscribe(hass, connection, msg):
        nonlocal task, summary
        if not state["enabled"]:
            connection.send_error(msg["id"], "not_loaded", "Set up the Automatic Lights integration first.")
            return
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
        start()

    @websocket_api.require_admin
    @websocket_api.websocket_command(
        {"type": "automatic_lights/set_simulation", vol.Required("enabled"): bool}
    )
    @websocket_api.async_response
    async def set_simulation(hass, connection, msg):
        if not state["enabled"]:
            connection.send_error(msg["id"], "not_loaded", "Set up the Automatic Lights integration first.")
            return
        connector = aiohttp.UnixConnector(
            path=hass.config.path(SOCKET_DIRECTORY, SOCKET_NAME)
        )
        try:
            async with aiohttp.ClientSession(
                connector=connector, timeout=aiohttp.ClientTimeout(total=10)
            ) as session:
                async with session.post(
                    "http://localhost/simulation", json={"enabled": msg["enabled"]}
                ) as response:
                    result = await response.json()
                    if response.status >= 400:
                        connection.send_error(msg["id"], "simulation_error", result["error"])
                        return
        except (aiohttp.ClientError, TimeoutError, OSError, ValueError):
            connection.send_error(
                msg["id"], "simulation_unavailable", "Automatic Lights is unavailable."
            )
            return
        connection.send_result(msg["id"], result)

    async def stop(_event=None):
        nonlocal task, summary
        if task is not None:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
            task = None
        summary = None
        broadcast({"summary": None})

    state["stop"] = stop
    state["start"] = start
    hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STOP, stop)
    websocket_api.async_register_command(hass, widget_info)
    websocket_api.async_register_command(hass, subscribe)
    websocket_api.async_register_command(hass, set_simulation)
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


def _card_summary(summary, check_entity):
    """Expose visible light output state without internal diagnostics or controls."""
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
