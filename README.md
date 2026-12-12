# Automatic Lights

**English** · [Polski](README.pl.md) · [Deutsch](README.de.md) · [Español](README.es.md)

[![Add app repository to My Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fbuuuudzik%2FHA-Automatic-Lights)

[![Buy me a coffee](https://img.shields.io/badge/Buy%20me%20a%20coffee-FFDD00?style=for-the-badge&logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/buuuudzik)

**Automatic lighting you can troubleshoot.** Automatic Lights is a Home Assistant add-on that controls lights using motion, presence, doors, and daylight. Each zone has its own rules. The panel shows what the sensors reported, when a light should turn off, and which condition blocked a command.

![Automatic Lights zone panel with presence, light state, and the last command](screenshots/en/zones.png)

## What you can automate

| Scenario | How it works |
| --- | --- |
| **Light on door opening** | A door contact turns on the light. Set a hold time or use zero seconds with a separate `disabled` entity to turn it off when the door closes. |
| **Accent light next to a brighter light** | The accent light turns on automatically in daylight while the brighter light is off. When the brighter light comes on, automation leaves the accent light as it is and manual control remains available. |
| **Gentle night lighting** | Motion turns on a light after dark. Set higher brightness in the evening and lower brightness overnight. |
| **Switch on manually, switch off automatically** | Turn the light on yourself. Automation can switch it off after presence ends and the hold time expires. |
| **Shared presence** | A sensor in one zone can keep another zone lit. Outputs in the same zone can use different control modes. |

## Virtual zones

In **Virtual zones**, combine presence, lighting or automation conditions with nested AND and OR groups. Saving publishes a `binary_sensor.automatic_lights_<id>` entity. Enable publishing on zone updates to notify Home Assistant even when the combined result stays the same.

![Virtual zone with nested AND and OR groups](screenshots/en/virtual-zones.png)

## Get started

1. Click **Add app repository** and confirm in Home Assistant.
2. Install **Automatic Lights** from the app store, start it, and select **Open Web UI**.
3. In **Guide**, select a scenario and click **Create zone from example**. Replace the sample light and sensor IDs, review the rules, and save the zone.
4. Enable automation in **Settings** and test one zone. If you are migrating from Node-RED, stop the old flow controlling those lights before enabling the add-on.

New installations and restored configurations start with automation paused. The panel and guide support English, Polish, German, and Spanish. The panel follows the Home Assistant language by default.

### Guide and examples

The guide walks through setup, testing, troubleshooting, and eight scenarios. Each includes instructions and a test. Creating a zone from an example opens a draft without replacing your existing zones. In **Settings**, you can download or restore configuration and simulation history backups and import a Node-RED configuration. The guide also includes complete sample configurations. A full import replaces the current configuration.

![Guide with lighting scenarios and buttons to create zone drafts](screenshots/en/guide.png)

![Configuration and simulation history backups in Settings](screenshots/en/settings.png)

## Controls and diagnostics

Use **Dashboard** to see all zones and switch lights manually. Expand **Change** on a zone to pause its automation or change the hold time. Filter by light state to find active or unavailable lights. Manual light switches remain available while automation is paused.

![Dashboard showing light state, automation status and current hold time](screenshots/en/quick.png)

In **Zones**, inspect the current decision, sensor readings, and blockers. **Zone history** shows the last 50 decisions, manual commands, and errors since startup. Set control mode, color, and schedules for individual lights in the editor. Advanced rules such as detector gates are available in the zone's full JSON.

![Zone editor with light controls, color and brightness settings, and a separate sensor group](screenshots/en/editor.png)

A `duration` entity overrides the zone setting and global default. With a configured `disabled` entity, `0` means **no hold time**. Without one, `0` pauses automation for that zone.

## Output schedule

In **Schedule**, select a light, switch or input boolean and choose **Keep on** or **Keep off**. Select weekdays, add optional start and end times, and use **From date** and **Through date** for seasonal or one-off rules. Leave the times blank for a full day. Home Assistant supplies the time zone, and overnight windows belong to the day they start.

When rules overlap, the lowest matching rule wins. To turn an output off automatically after its on window, put an all-day **Keep off** rule above its **Keep on** rule. With no matching rule, control returns to normal. Pausing Automatic Lights also pauses the schedule. Configuration backups include the schedule.

## Presence simulation

Choose zones to record. The add-on stores light transitions locally for up to 14 days. After recording a complete cycle from a previous day, replay it at the original times or vary the daily schedule by up to 10 minutes. Start simulation in the panel or through an entity such as `input_boolean.presence_simulation`.

An optional absence entity lets playback wait for an empty home, for example when the state is `not_home`. The chart shows recorded lighting, planned actions, and confirmed simulation changes. Choose a day, filter zones, or temporarily exclude a zone from playback while keeping its recording enabled. Start with lights you often use independently of motion, such as a living-room lamp.

![Recorded lighting timeline with zone filters and confirmed simulation actions](screenshots/en/simulation.png)

## Home Assistant dashboard cards

1. In **Widgets**, install the card and integration files.
2. Click **Add to configuration.yaml** or add `automatic_lights:` at the top level yourself. Restart Home Assistant to load the integration. This provides zone data over WebSocket. Standard accounts receive zones with readable lights, and administrators can access the full diagnostics.
3. Add the listed URLs from **Resources** as JavaScript modules. Then paste the YAML generated by the panel or use one of the examples below.

The **presence simulation card** shows playback status, the source day and the next switch, and allows administrators to enable or disable simulation. After updating, check the Dashboard cards tab for the installed files and the integration running in Core. Restart Home Assistant Core if the app asks you to reload the integration.

```yaml
type: custom:automatic-lights-simulation
```

![Preview of the zone, overview and presence simulation widgets](screenshots/en/cards.png)

The **zone overview** shows status, filters, and diagnostics. Optionally set `max_height` in pixels.

```yaml
type: custom:automatic-lights
max_height: 600
```

The **zone card** lets you control one light or all outputs. Omit both `zone_id` and `light_entity` for a searchable list of all zones.

```yaml
type: custom:automatic-light-zone
zone_id: zone.przedpokoj
```

Add `mini: true` to either card to show a compact row with the zone name, up to two light or switch controls, an automation lock, and the hold time. Select the hold time to open its picker in a dialog. Control availability follows Home Assistant permissions.

Add `show-output-names: true` alongside `mini: true` to show compact labels below the light and switch icons.

On touch-first devices, set `scrollbar: true` on the system card or zone list to display a draggable scrollbar when the content overflows. Swiping over the card content scrolls the dashboard. Use `max_height` to set the limit in pixels. The touch scrollbar defaults to 320 px. Desktop cards use native scrolling.

The add-on installs updated card files at startup. The dashboard loads the current files when the page reloads, using the same resource URLs. If your resources still include an old `?v=…` suffix, replace their URLs once with the stable URLs in **Widgets**, then reload the dashboard. Keep each card resource registered only once.

## Example files and local development

- [Entryway](automatic_lights/examples/basic.json) — motion, a door contact, and two brightness profiles.
- [Kitchen and dining room](automatic_lights/examples/shared-presence.json) — shared presence and multiple outputs.

Run the panel locally with Node.js 24:

```sh
cd automatic_lights
npm ci
npm run build
AUTOMATIC_LIGHTS_DEV=1 node server.mjs
```

The local panel is available at `http://127.0.0.1:8099`. Set `AUTOMATIC_LIGHTS_CORE` and `SUPERVISOR_TOKEN` to connect a test instance. The Home Assistant add-on uses Ingress and a WebSocket connection to Home Assistant. Its engine is derived from Automatic Lights 1.42 for Node-RED.
