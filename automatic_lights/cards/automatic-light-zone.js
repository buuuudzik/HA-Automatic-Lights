import {
  LitElement,
  html,
  css,
  nothing,
} from "lit";
import {repeat} from "lit/directives/repeat.js";
import {CardScrollbar,cardScrollbar,cardScrollbarStyles} from "./card-scrollbar.js";
import {LiveDiagnostics} from "./live-diagnostics.mjs";
import {timeChoices} from "../web/duration-picker.js";

const CARD_VERSION = "1.6.6";

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function finite(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function entityId(value, key, required = false) {
  if (value === undefined && !required) return undefined;
  if (typeof value !== "string" || !/^[a-z0-9_]+\.[a-z0-9_]+$/i.test(value)) {
    throw new Error(`${key} musi być prawidłowym identyfikatorem encji.`);
  }
  return value;
}

function durationValue(value) {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)) && Number(value) >= 0) {
    return Number(value);
  }
  return null;
}

function formatDuration(seconds) {
  if (!finite(seconds) || seconds < 0) return "Nieznany czas";
  if (seconds === 0) return "Wyłączone";
  if (seconds < 60) return `${Number(seconds.toFixed(1))} s`;
  if (seconds < 3600) return `${Number((seconds / 60).toFixed(1))} min`;
  return `${Number((seconds / 3600).toFixed(1))} godz.`;
}

function clampByte(value) {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function hsToRgb(hue, saturation) {
  const h = ((hue % 360) + 360) % 360 / 60;
  const s = Math.max(0, Math.min(100, saturation)) / 100;
  const x = s * (1 - Math.abs(h % 2 - 1));
  const channels = h < 1 ? [s, x, 0] : h < 2 ? [x, s, 0] :
    h < 3 ? [0, s, x] : h < 4 ? [0, x, s] :
      h < 5 ? [x, 0, s] : [s, 0, x];
  return channels.map((channel) => clampByte((channel + 1 - s) * 255));
}

function rgbToHs(rgb) {
  const [red, green, blue] = rgb;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const delta = max - min;
  let hue = 0;
  if (delta !== 0) {
    if (max === red) hue = (green - blue) / delta;
    else if (max === green) hue = (blue - red) / delta + 2;
    else hue = (red - green) / delta + 4;
  }
  return [((hue * 60) + 360) % 360, max === 0 ? 0 : delta / max * 100];
}

function colorHex(state) {
  const attributes = state?.attributes;
  if (!isObject(attributes)) return null;
  let rgb = attributes.rgb_color;
  if ((!Array.isArray(rgb) || rgb.length < 3 || !rgb.slice(0, 3).every(finite)) &&
      Array.isArray(attributes.hs_color) && attributes.hs_color.length >= 2 &&
      attributes.hs_color.slice(0, 2).every(finite)) {
    rgb = hsToRgb(attributes.hs_color[0], attributes.hs_color[1]);
  }
  if (!Array.isArray(rgb) || rgb.length < 3 || !rgb.slice(0, 3).every(finite)) return null;
  const brightness = finite(attributes.brightness) ? clampByte(attributes.brightness) / 255 : 1;
  return `#${rgb.slice(0, 3).map((value) => clampByte(clampByte(value) * brightness).toString(16).padStart(2, "0")).join("")}`;
}

function supportsRgb(state) {
  const modes = state?.attributes?.supported_color_modes;
  return Array.isArray(modes)
    ? modes.some((mode) => ["rgb", "rgbw", "rgbww", "hs", "xy"].includes(mode))
    : colorHex(state) !== null;
}

function colorTemperatureRange(state) {
  const attributes = state?.attributes;
  const modes = attributes?.supported_color_modes;
  if (!Array.isArray(modes) || !modes.includes("color_temp")) return null;
  const min = attributes.min_color_temp_kelvin;
  const max = attributes.max_color_temp_kelvin;
  return finite(min) && finite(max) && min > 0 && max >= min ? { min, max } : null;
}

function supportsBrightness(state) {
  const attributes = state?.attributes;
  const modes = attributes?.supported_color_modes;
  return finite(attributes?.brightness) ||
    (Array.isArray(modes) && modes.some((mode) =>
      ["brightness", "color_temp", "hs", "xy", "rgb", "rgbw", "rgbww"].includes(mode))) ||
    (Number.isInteger(attributes?.supported_features) && (attributes.supported_features & 1) !== 0);
}

function hexToRgb(value) {
  if (typeof value !== "string" || !/^#[0-9a-f]{6}$/i.test(value)) return null;
  return [1, 3, 5].map((index) => Number.parseInt(value.slice(index, index + 2), 16));
}

function serviceDomain(id, allowed, key) {
  const domain = id?.split(".")[0];
  if (!allowed.includes(domain)) {
    throw new Error(`${key} musi należeć do domeny: ${allowed.join(" lub ")}.`);
  }
  return domain;
}

class AutomaticLightZone extends LitElement {
  static get properties() {
    return {
      hass: {},
      config: {},
      busy: { state: true },
      error: { state: true },
      zoneQuery: { state: true },
      selectedLight: { state: true },
      colorEditorOpen: { state: true },
      durationEditorOpen: { state: true },
      miniEmbedded: {},
    };
  }

  constructor() {
    super();
    this.diagnosticsFeed = new LiveDiagnostics(this);
    this.cardScrollbar = new CardScrollbar(this);
    this.busy = false;
    this.error = "";
    this.zoneQuery = "";
    this.colorEditorOpen = false;
  }

  setConfig(config) {
    if (!isObject(config)) throw new Error("Konfiguracja automatic-light-zone musi być obiektem.");
    if (config.mini !== undefined && typeof config.mini !== "boolean") {
      throw new Error("mini musi być wartością true lub false.");
    }
    if (config.scrollbar !== undefined && typeof config.scrollbar !== "boolean") {
      throw new Error("scrollbar musi być wartością true lub false.");
    }
    if (config["show-output-names"] !== undefined && typeof config["show-output-names"] !== "boolean") {
      throw new Error("show-output-names musi być wartością true lub false.");
    }
    if (config.zone_id !== undefined && (typeof config.zone_id !== "string" || !config.zone_id.trim())) {
      throw new Error("zone_id musi być niepustym identyfikatorem strefy.");
    }
    if (config.max_height !== undefined && (!finite(config.max_height) || config.max_height < 1)) {
      throw new Error("max_height musi być dodatnią wysokością w pikselach (co najmniej 1).");
    }
    const lightEntity = entityId(config.light_entity, "light_entity");
    const durationEntity = entityId(config.duration_entity, "duration_entity");
    const disabledEntity = entityId(config.disabled_entity, "disabled_entity");
    const colorEntity = entityId(config.color_entity, "color_entity");
    const iconEntity = entityId(config.icon_entity, "icon_entity");
    const doorEntity = entityId(config.door_entity, "door_entity");
    const doorOpenState = config.door_open_state ?? "on";
    if (!["on", "off"].includes(doorOpenState)) {
      throw new Error("door_open_state musi mieć wartość on lub off.");
    }
    const sunEntity = entityId(config.sun_entity, "sun_entity");
    const sunAzimuthThreshold = config.sun_azimuth_threshold ?? 0;
    if (!finite(sunAzimuthThreshold)) {
      throw new Error("sun_azimuth_threshold musi być liczbą.");
    }
    const presets = config.duration_presets ?? [];
    if (!Array.isArray(presets) || !presets.every((preset) =>
      isObject(preset) && durationValue(preset.value) !== null &&
      (preset.label === undefined || typeof preset.label === "string"))) {
      throw new Error("duration_presets musi być listą wartości sekundowych z opcjonalną etykietą.");
    }
    for (const [key, value] of [["icon", config.icon], ["icon_on", config.icon_on], ["icon_off", config.icon_off]]) {
      if (value !== undefined && (typeof value !== "string" || !value.trim())) {
        throw new Error(`${key} musi być niepustym identyfikatorem ikony.`);
      }
    }
    if (durationEntity) serviceDomain(durationEntity, ["input_number", "number"], "duration_entity");
    if (disabledEntity) serviceDomain(disabledEntity, ["input_boolean", "switch"], "disabled_entity");
    this.config = {
      mini: config.mini === true,
      scrollbar: config.scrollbar === true,
      "show-output-names": config["show-output-names"] === true,
      title: typeof config.title === "string" && config.title.trim() ? config.title : null,
      light_entity: lightEntity,
      zone_id: config.zone_id,
      max_height: config.max_height,
      color_entity: colorEntity,
      icon_entity: iconEntity,
      door_entity: doorEntity,
      door_open_state: config.door_open_state,
      sun_entity: sunEntity,
      sun_azimuth_threshold: sunAzimuthThreshold,
      duration_entity: durationEntity,
      disabled_entity: disabledEntity,
      duration_presets: presets.map((preset) => ({ ...preset, value: durationValue(preset.value) })),
      icon: config.icon || null,
      icon_on: config.icon_on || null,
      icon_off: config.icon_off || null,
    };
    this.selectedLight = undefined;
    this.durationEditorOpen = false;
  }

  static getStubConfig() {
    return { type: "custom:automatic-light-zone" };
  }

  getCardSize() {
    return this.showsAllZones ? 6 : this.config?.mini ? 1 : 3;
  }

  get showsAllZones() {
    return Boolean(this.config && !this.config.zone_id && !this.config.light_entity);
  }

  connectedCallback() {
    super.connectedCallback();
    this.clockTimer = window.setInterval(() => {
      if (!this.config?.mini && this.zoneSnapshot()) this.requestUpdate();
    }, 1000);
  }

  disconnectedCallback() {
    window.clearInterval(this.clockTimer);
    super.disconnectedCallback();
  }

  get zones() {
    const data = this.diagnosticsFeed.summary;
    if (data?.schemaVersion !== 1 || typeof data.enabled !== "boolean" || !Array.isArray(data.zones)) {
      return null;
    }
    return data.zones.filter(zone => isObject(zone) && typeof zone.id === "string" && zone.id);
  }

  zoneSnapshot() {
    if (!this.config || this.showsAllZones) return null;
    const matches = this.zones?.filter((zone) => {
      if (this.config.zone_id) return zone.id === this.config.zone_id;
      return Array.isArray(zone.outputs)
        ? zone.outputs.some((output) => output?.id === this.config.light_entity)
        : (zone.outputDetails?.id || zone.output) === this.config.light_entity;
    });
    return matches?.length === 1 ? matches[0] : null;
  }

  renderDiagnostics(zone) {
    if (!zone) {
      const error = this.diagnosticsFeed.error;
      return error || this.config.zone_id ? html`<p role="status">${error ||
        (this.diagnosticsFeed.summary ? "Brak danych automatyki strefy." : "Oczekiwanie na dane Automatic Lights…")}</p>` : "";
    }
    if (this.diagnosticsFeed.summary?.limited) {
      return html`<p>Automatyka strefy: ${zone.automationEnabled === true ? "aktywna" :
        zone.automationEnabled === false ? "nieaktywna" : "brak danych"}</p>`;
    }
    const outputs = Array.isArray(zone.outputs) ? zone.outputs.filter(isObject) :
      zone.outputDetails || zone.output ? [{
        id: zone.output, state: zone.outputState, ...zone.outputDetails,
        lastCommand: zone.lastCommand, lastOutputChange: zone.lastOutputChange,
      }] : [];
    const presence = zone.presence;
    const deadline = Date.parse(presence?.holdUntil);
    const now = Date.now();
    const remaining = Math.max(0, Math.ceil((deadline - now) / 1000));
    const date = (value) => {
      const time = typeof value === "number" ? value : Date.parse(value);
      return Number.isFinite(time) ? new Date(time).toLocaleString("pl-PL", {
        timeZone: this.hass?.config?.time_zone,
      }) : "Brak danych";
    };
    return html`<details class="zone-diagnostics">
      <summary>Automatyka strefy: ${zone.automationEnabled === true ? "aktywna" :
        zone.automationEnabled === false ? "nieaktywna" : "brak danych"}</summary>
      <p>${zone.evaluatedThisEvent === true ? "Decyzja w opublikowanym odczycie" : "Ostatnia decyzja"}:
        ${zone.at ? date(zone.at) : "jeszcze nie oceniono"} · ${zone.reason || zone.code || "Brak uzasadnienia"}</p>
      ${typeof zone.shouldBeOn === "boolean" ?
        html`<p>Intencja przed blokadami: ${zone.shouldBeOn ? "włącz" : "wyłącz"}</p>` : ""}
      ${zone.guards?.sunBlocksSwitchOn === true ? html`<p>Słońce blokuje włączenie.</p>` : ""}
      ${presence?.active === true ? html`<p>Aktywna obecność · brak stałego terminu zgaszenia</p>` :
        Number.isFinite(deadline) ? html`<p>Pozostałe podtrzymanie: ${remaining} s</p>` : ""}
      ${presence?.source === "zone" && Array.isArray(presence.sourceIds) ?
        html`<p>Obecność ze stref: ${presence.sourceIds.join(", ")}</p>` : ""}
      ${Array.isArray(zone.presenceFromZones) && zone.presenceFromZones.length ?
        html`<p>Skonfigurowane źródła obecności: ${zone.presenceFromZones.join(", ")}</p>` : ""}
      ${zone.detectorPresence ? html`<p>Surowa obecność czujek:
        ${zone.detectorPresence.known !== true ? "nieznana" : zone.detectorPresence.active === true ? "aktywna" : "nieaktywna"}
        · ${date(zone.detectorPresence.lastPresenceAt)}</p>` : ""}
      ${outputs.map((output) => {
        const command = output.lastCommand;
        const change = output.lastOutputChange;
        const commandAt = Date.parse(command?.at);
        const confirmation = command?.confirmation ?? (Number.isFinite(Date.parse(command?.confirmedAt)) ?
          "confirmed" : !Number.isFinite(commandAt) ? null : now - commandAt > 30000 ? "expired" : "pending");
        return html`<div>
          <strong>${output.name || output.id}</strong> · ${output.state ?? "brak odczytu"}
          ${output.availability && output.availability !== "available" ? html` · ${{
            missing: "brak encji", unknown: "stan nieznany", unavailable: "encja niedostępna",
          }[output.availability] || output.availability}` : ""}
          ${output.outputMode === "only_on" ? " · Tylko włączanie" : output.outputMode === "only_off" ? " · Tylko gaszenie" : ""}
          ${output.turnOffWhen != null ? html`<p>Warunek gaszenia: ${JSON.stringify(output.turnOffWhen)}</p>` : ""}
          ${command ? html`<p>Ostatnie zlecenie automatu: ${command.command === "on" ? "włącz" :
            command.command === "off" ? "wyłącz" : command.command} · ${date(command.at)} · ${{
            confirmed: "potwierdzono zdarzeniem wyjścia", pending: "oczekuje na potwierdzenie",
            expired: "brak potwierdzenia w oknie 30 s",
          }[confirmation] || "nieznany status potwierdzenia"} · ${command.reason || "brak uzasadnienia"}</p>` : ""}
          ${change ? html`<p>${change.source === "external" ? "Zmiana zewnętrzna" :
            change.source === "script" ? "Zmiana skorelowana z komendą automatu" : "Zmiana o nieznanym źródle"}
            · ${change.oldState ?? "brak"} → ${change.newState ?? "brak"} · ${date(change.at)}</p>` : ""}
          ${output.colorControl ? html`<p>Ostatnia wysłana jasność: ${output.colorControl.lastSentBrightness ?? "brak danych"}
            · ${date(output.colorControl.lastSentAt)}
            ${output.colorControl.manuallyOverridden === true ? html` · Aktywna ręczna korekta jasności
              · Próg ochrony: ${output.colorControl.overrideThresholdBrightness ?? "brak danych"}` : ""}</p>` : ""}
        </div>`;
      })}
    </details>`;
  }

  async perform(action) {
    this.error = "";
    if (this.busy) return;
    this.busy = true;
    try {
      await action();
    } catch (error) {
      this.error = `Nie udało się wykonać polecenia: ${error.message || error}`;
    } finally {
      this.busy = false;
    }
  }

  async sendZoneControl(zone, change) {
    await this.perform(() => this.hass.callApi("POST", "events/node-red-scripts_command", {
      script_name:"automatic-lights", payload:{zone_control:{zone:zone.id,...change}},
    }));
  }

  async setDuration(value) {
    const zone = this.zoneSnapshot();
    const id = zone?.controls ? zone.controls.durationEntity : this.config.duration_entity;
    if (!id) {
      if (zone?.controls) await this.sendZoneControl(zone,{duration:value});
      return;
    }
    const domain = serviceDomain(id, ["input_number", "number"], "duration_entity");
    await this.perform(() => this.hass.callService(domain, "set_value", {entity_id:id,value}));
  }

  async setAutomationEnabled(enabled) {
    const zone = this.zoneSnapshot();
    const id = zone?.controls ? zone.controls.disabledEntity : this.config.disabled_entity;
    if (!id) {
      if (zone?.controls) await this.sendZoneControl(zone,{disabled:!enabled});
      return;
    }
    const domain = serviceDomain(id, ["input_boolean", "switch"], "disabled_entity");
    const on = !enabled !== Boolean(zone?.controls?.disabledInversed);
    await this.perform(() => this.hass.callService(domain,on ? "turn_on" : "turn_off",{entity_id:id}));
  }

  lightIds(zone = this.zoneSnapshot()) {
    const outputs = zone?.outputs?.map(output => output.id) ?? [zone?.output];
    return [...new Set([this.config.light_entity, ...outputs])]
      .filter(id => /^(light|switch)\./.test(id ?? ""));
  }

  lightId(zone) {
    const ids = this.lightIds(zone);
    return ids.includes(this.selectedLight) ? this.selectedLight : ids[0];
  }

  colorId(zone) {
    const light = this.lightId(zone);
    return light === this.lightIds(zone)[0] ? this.config.color_entity ?? light : light;
  }

  async toggleLight(id = this.lightId()) {
    const light = this.hass?.states?.[id];
    if (!light || !["on", "off"].includes(light.state)) {
      this.error = "Nie można przełączyć światła: jego stan jest niedostępny.";
      this.requestUpdate();
      return;
    }
    const domain = serviceDomain(id, ["light", "switch"], "light_entity");
    await this.perform(() => this.hass.callService(domain, light.state === "on" ? "turn_off" : "turn_on", {
      entity_id: id,
    }));
  }

  async setZoneLights(ids, on) {
    const action = on ? "turn_on" : "turn_off";
    await this.perform(async () => {
      const results = await Promise.allSettled(ids.map(async id => {
        await this.hass.callService(id.split(".")[0], action, {entity_id:id});
      }));
      const errors = ids.filter((id,index) => results[index].status === "rejected");
      if (errors.length) throw new Error("Nie udało się przełączyć: " + errors.join(", "));
    });
  }

  async setColor(value) {
    const rgb = hexToRgb(value);
    if (!rgb) {
      this.error = "Nieprawidłowy kolor RGB.";
      this.requestUpdate();
      return;
    }
    const id = this.colorId();
    const domain = serviceDomain(id, ["light"], "color_entity");
    const colorState = this.hass?.states?.[id];
    if (!supportsRgb(colorState)) {
      this.error = "Podłączona encja nie zgłasza obsługi koloru RGB.";
      this.requestUpdate();
      return;
    }
    await this.perform(() => this.hass.callService(domain, "turn_on", {
      entity_id: id,
      hs_color: rgbToHs(rgb),
      brightness: Math.max(...rgb),
    }));
  }

  async setBrightness(value) {
    const brightness = Number(value);
    if (!Number.isInteger(brightness) || brightness < 0 || brightness > 255) {
      this.error = "Jasność musi być liczbą całkowitą od 0 do 255.";
      this.requestUpdate();
      return;
    }
    const id = this.colorId();
    const colorState = this.hass?.states?.[id];
    if (!supportsBrightness(colorState)) {
      this.error = "Podłączona encja nie zgłasza obsługi jasności.";
      this.requestUpdate();
      return;
    }
    await this.perform(() => this.hass.callService("light", "turn_on", {
      entity_id: id,
      brightness,
    }));
  }

  async setColorTemperature(value) {
    const id = this.colorId();
    const domain = serviceDomain(id, ["light"], "color_entity");
    const range = colorTemperatureRange(this.hass?.states?.[id]);
    if (!range) {
      this.error = "Podłączona encja nie zgłasza prawidłowego zakresu temperatury bieli.";
      this.requestUpdate();
      return;
    }
    const kelvin = Number(value);
    if (!Number.isInteger(kelvin) || kelvin < range.min || kelvin > range.max) {
      this.error = `Temperatura bieli musi być liczbą całkowitą od ${range.min} do ${range.max} K.`;
      this.requestUpdate();
      return;
    }
    await this.perform(() => this.hass.callService(domain, "turn_on", {
      entity_id: id,
      color_temp_kelvin: kelvin,
    }));
  }

  renderZoneList() {
    const zones = this.zones;
    const query = this.config.mini ? "" : this.zoneQuery.trim().toLocaleLowerCase("pl");
    const visible = zones?.filter(zone => {
      const outputs = Array.isArray(zone.outputs) ? zone.outputs.flatMap(output => [output?.name, output?.id]) : [];
      return [zone.name, zone.id, ...outputs].some(value => typeof value === "string" && value.toLocaleLowerCase("pl").includes(query));
    });
    const title = this.config.title ?? "Strefy oświetlenia";
    const scrollbar = this.config.scrollbar === true && this.cardScrollbar.touchOnly;
    const limit = this.config.max_height ?? (scrollbar ? 320 : undefined);
    return html`<ha-card>
      <div class="card zone-list-card">
        <h2>${title}</h2>
        ${zones?.length && !this.config.mini ? html`<label class="zone-search">
          <span>Szukaj strefy</span>
          <input type="search" .value=${this.zoneQuery} placeholder="Nazwa strefy lub lampy"
            @input=${event => { this.zoneQuery = event.target.value; }}>
        </label>` : nothing}
        ${visible?.length ? html`
          <div class="scroll-frame"><div class="zone-stack" role="region" aria-label="Lista stref"
            ?data-card-scroll=${Boolean(limit)} ?data-custom-scrollbar=${scrollbar} tabindex=${limit ? "0" : nothing}
            style=${limit ? `--zone-stack-height: ${limit}px` : nothing}>
            ${repeat(visible, zone => zone.id, zone => html`
              <automatic-light-zone .hass=${this.hass}
                .config=${{ ...this.config, title:null, zone_id:zone.id }} .miniEmbedded=${this.config.mini === true}>
              </automatic-light-zone>`)}
          </div>${cardScrollbar(scrollbar)}</div>` : html`<p class="zone-list-status" role="status">${zones
            ? zones.length ? "Brak stref pasujących do wyszukiwania." : "Brak skonfigurowanych stref."
            : this.diagnosticsFeed.error || "Oczekiwanie na dane Automatic Lights…"}</p>`}
      </div>
    </ha-card>`;
  }

  durationPicker(options, onSelect) {
    return html`<automatic-lights-duration-picker .options=${options}
      @duration-select=${event => onSelect(event.detail)}>
    </automatic-lights-duration-picker>`;
  }

  async openDurationEditor() {
    this.durationEditorOpen = true;
    await this.updateComplete;
    const dialog = this.renderRoot.querySelector(".mini-duration-dialog");
    if (dialog?.isConnected && !dialog.open) dialog.showModal();
  }

  renderMini(zone, lightIds, automationEnabled, durationOptions, durationText) {
    const states = this.hass?.states ?? {};
    const title = this.config.title ?? zone?.name ??
      states[this.config.light_entity]?.attributes?.friendly_name ?? this.config.zone_id ?? "Światło";
    const lockState = automationEnabled ?? (typeof zone?.automationEnabled === "boolean" ? zone.automationEnabled : null);
    const lockLabel = automationEnabled === null ? lockState === null ? "Stan blokady niedostępny" :
      lockState ? "Strefa odblokowana" : "Strefa zablokowana" :
      automationEnabled ? "Zablokuj strefę" : "Odblokuj strefę";
    const showNames = this.config["show-output-names"] === true;
    const row = html`<div class="mini-row">
      <strong class="mini-name" title=${title}>${title}</strong>
      <div class=${showNames ? "mini-actions mini-actions-named" : "mini-actions"}>
        ${lightIds.slice(0, 2).map(id => {
          const state = states[id];
          const name = state?.attributes?.friendly_name ?? zone?.outputs?.find(output => output.id === id)?.name ?? id;
          const on = state?.state === "on";
          const known = on || state?.state === "off";
          const label = `${name} · ${known ? on ? "Wyłącz światło" : "Włącz światło" : "Stan niedostępny"}`;
          const button = html`<button type="button" class=${on ? "mini-on" : ""} title=${label} aria-label=${label}
            aria-pressed=${String(on)} ?disabled=${this.busy || !known} @click=${() => this.toggleLight(id)}>
            <ha-icon icon=${on ? "mdi:lightbulb" : "mdi:lightbulb-outline"}></ha-icon>
          </button>`;
          return showNames ? html`<span class="mini-output">${button}
            <span class="mini-output-name" title=${name}>${name}</span>
          </span>` : button;
        })}
        <button type="button" class=${lockState === null ? "" : lockState ? "mini-unlocked" : "mini-locked"}
          title=${lockLabel} aria-label=${lockLabel}
          ?disabled=${this.busy || automationEnabled === null}
          @click=${() => this.setAutomationEnabled(automationEnabled !== true)}>
          <ha-icon icon=${lockState === null ? "mdi:lock-question" : lockState ? "mdi:lock-open-outline" : "mdi:lock"}></ha-icon>
        </button>
        <button type="button" title="Zmień czas świecenia" aria-label=${`Zmień czas świecenia · ${durationText}`}
          aria-haspopup="dialog" ?disabled=${!durationOptions || durationOptions.disabled}
          @click=${() => this.openDurationEditor()}>
          <ha-icon icon="mdi:timer-outline"></ha-icon><span>${durationText}</span>
        </button>
      </div>
    </div>
    ${this.durationEditorOpen && durationOptions ? html`
      <dialog class="mini-duration-dialog" aria-labelledby="mini-duration-title"
        @close=${() => { this.durationEditorOpen = false; }}>
        <div class="mini-dialog-header">
          <h2 id="mini-duration-title">Czas świecenia · ${title}</h2>
          <button type="button" autofocus title="Zamknij" aria-label="Zamknij"
            @click=${event => event.currentTarget.closest("dialog").close()}>
            <ha-icon icon="mdi:close"></ha-icon>
          </button>
        </div>
        ${this.durationPicker(durationOptions, value => {
          this.renderRoot.querySelector(".mini-duration-dialog").close();
          void this.setDuration(value);
        })}
      </dialog>` : nothing}
    ${this.error || this.diagnosticsFeed.error ? html`<p class="warning mini-warning" role="alert">
      ${this.error || this.diagnosticsFeed.error}</p>` : nothing}`;
    return this.miniEmbedded ? row : html`<ha-card>${row}</ha-card>`;
  }

  render() {
    if (!this.config) return html``;
    if (this.showsAllZones) return this.renderZoneList();
    const states = this.hass?.states || {};
    const zone = this.zoneSnapshot();
    const lightIds = this.lightIds(zone);
    const lightId = this.lightId(zone);
    const colorId = this.colorId(zone);
    const light = states[lightId];
    const colorState = states[colorId];
    const iconSource = states[this.config.icon_entity] ?? light;
    const zoneDoor = zone?.doors?.[0];
    const doorId = this.config.door_entity ?? zoneDoor?.id;
    const door = states[doorId];
    const controls = zone?.controls;
    const durationId = controls ? controls.durationEntity : this.config.duration_entity;
    const disabledId = controls ? controls.disabledEntity : this.config.disabled_entity;
    const duration = durationId ? states[durationId] : null;
    const disabled = disabledId ? states[disabledId] : null;
    const presets = controls ? (controls.presets ?? []).map(value => ({value})) : this.config.duration_presets;
    const hasDuration = Boolean(controls || durationId);
    const hasDisabled = Boolean(controls || disabledId);
    const sunId = this.config.sun_entity ?? ((zone?.settings?.enableBySun || zone?.settings?.onlyWhenSunUp) ? zone.guards?.sun?.id : null);
    const sun = states[sunId];
    const azimuthValue = sun?.attributes?.azimuth;
    const sunAzimuth = finite(azimuthValue)
      ? azimuthValue
      : typeof azimuthValue === "string" && azimuthValue.trim() !== "" && Number.isFinite(Number(azimuthValue))
        ? Number(azimuthValue)
        : null;
    const isOn = light?.state === "on";
    const lightKnown = Boolean(light) && ["on", "off"].includes(light.state);
    const lightWarning = !lightIds.length
      ? zone && "Do tej strefy nie przypisano żadnej lampy. Nie ma czym sterować."
      : !lightIds.some(id => ["on", "off"].includes(states[id]?.state)) && "Żadna z przypisanych lamp nie jest dostępna do sterowania.";
    const disabledKnown = controls ? typeof controls.disabled === "boolean" : Boolean(disabled) && ["on", "off"].includes(disabled.state);
    const automationEnabled = disabledKnown ? controls ? !controls.disabled : disabled.state !== "on" : null;
    const currentDuration = controls ? controls.seconds : duration ? durationValue(duration.state) : null;
    const timeLabel = seconds => seconds === 0 && disabledId ? "Bez podtrzymania" : formatDuration(seconds);
    const durationOptions = hasDuration ? {
      choices:timeChoices(presets,currentDuration,timeLabel),value:currentDuration,
      disabled:this.busy || (controls ? !controls.durationAvailable : currentDuration === null),
      label:"Czas podtrzymania",previous:"Krótsze czasy",next:"Dłuższe czasy",custom:"Własny czas",
      inputLabel:"Własny czas (s)",apply:"Ustaw",cancel:"Anuluj",min:controls?.min ?? duration?.attributes?.min ?? 0,
      max:controls?.max ?? duration?.attributes?.max,step:controls?.step ?? duration?.attributes?.step,
    } : null;
    if (this.config.mini) {
      return this.renderMini(zone,lightIds,automationEnabled,durationOptions,
        finite(currentDuration) ? formatDuration(currentDuration) : "—");
    }
    const doorKnown = Boolean(door) && ["on", "off"].includes(door.state);
    const doorOpen = !this.config.door_entity && !this.config.door_open_state && zoneDoor
      ? ["open", "closed"].includes(zoneDoor.position) ? zoneDoor.position === "open" : null
      : doorKnown ? door.state === (this.config.door_open_state ?? "on") : null;
    const sunConditionMet = zone ? (typeof zone.guards?.sunBlocksSwitchOn === "boolean" ?
      !zone.guards.sunBlocksSwitchOn : null) : sunAzimuth === null
      ? null
      : sunAzimuth < this.config.sun_azimuth_threshold;
    const color = isOn ? colorHex(colorState) : null;
    const rgbSupported = colorId?.startsWith("light.") && supportsRgb(colorState);
    const temperatureRange = colorId?.startsWith("light.")
      ? colorTemperatureRange(colorState) : null;
    const whiteMode = colorState?.attributes?.color_mode === "color_temp";
    const temperature = colorState?.attributes?.color_temp_kelvin;
    const temperatureKnown = whiteMode && finite(temperature) && temperatureRange &&
      temperature >= temperatureRange.min && temperature <= temperatureRange.max;
    const brightnessSupported = colorId?.startsWith("light.") && supportsBrightness(colorState);
    const brightness = finite(colorState?.attributes?.brightness) ? clampByte(colorState.attributes.brightness) : 255;
    const entityIcon = typeof iconSource?.attributes?.icon === "string" ? iconSource.attributes.icon : null;
    const finalIcon = isOn
      ? this.config.icon_on || this.config.icon || entityIcon || "mdi:lightbulb"
      : this.config.icon_off || this.config.icon || entityIcon || "mdi:lightbulb-outline";
    const iconStyle = isOn ? "light-on" : lightKnown ? "light-off" : "light-unknown";
    const hasAutomationControl = hasDisabled || sunId;
    const rowLayout = hasAutomationControl && hasDuration
      ? "automation-and-duration"
      : hasAutomationControl ? "automation-only"
        : hasDuration ? "duration-only" : "";
    const availableLights = (zone?.outputs ?? []).map(output => output.id)
      .filter(id => lightIds.includes(id) && ["on", "off"].includes(states[id]?.state));

    return html`<ha-card>
      <div class="card">
        <div class=${`main-row ${rowLayout}`}>
          <header class="heading">
          ${lightId ? html`<button type="button" class=${`light-icon ${iconStyle}`} style=${color ? `--light-color: ${color}` : ""}
            aria-label=${lightKnown ? isOn ? "Wyłącz światło" : "Włącz światło" : "Nie można przełączyć światła: stan nieznany"}
            title=${lightKnown ? isOn ? "Wyłącz światło" : "Włącz światło" : "Stan światła niedostępny"}
            ?disabled=${this.busy || !lightKnown} @click=${() => this.toggleLight()}>
            <ha-icon icon=${finalIcon}></ha-icon>
          </button>` : nothing}
          ${rgbSupported || temperatureRange ? html`
            <button type="button" class="color-trigger" aria-label="Edytuj kolor światła i biel"
              title="Edytuj kolor światła i biel" aria-expanded=${String(this.colorEditorOpen)}
              ?disabled=${this.busy} @click=${() => { this.colorEditorOpen = !this.colorEditorOpen; }}>
              <span class="rainbow-circle"></span>
            </button>` : ""}
          <div class="title-group">
            <h2>${this.config.title ?? zone?.name ?? "Światło"}</h2>
            <span class=${`light-state ${iconStyle}`}>
              ${lightKnown ? isOn ? "Włączone" : "Wyłączone" : lightId ? "Stan niedostępny" : zone ? "Brak lamp" : nothing}
            </span>
          </div>
          ${doorId ? html`
            <span class=${`door-indicator ${
              doorOpen === true ? "door-open" : doorOpen === false ? "door-closed" : "door-unknown"
            }`}
              role="status"
              aria-label=${doorOpen === true ? "Drzwi otwarte" :
                doorOpen === false ? "Drzwi zamknięte" : "Stan drzwi niedostępny"}
              title=${`${doorId}: ${doorOpen === true ? "otwarte" :
                doorOpen === false ? "zamknięte" : "stan niedostępny"}`}>
              <ha-icon icon=${doorOpen === true ? "mdi:door-open" :
                doorOpen === false ? "mdi:door-closed" : "mdi:alert-circle-outline"}></ha-icon>
              <span>${doorOpen === true ? "Otwarte" : doorOpen === false ? "Zamknięte" : "Nieznane"}</span>
            </span>` : ""}
          ${color ? html`<span class="color-swatch" style=${`--light-color: ${color}`} title=${`Kolor światła: ${color}`}></span>` : ""}
        </header>
        ${hasAutomationControl ? html`
          <section class="automation-control">
            ${sunId ? html`
              <span class=${`sun-condition ${sunConditionMet === true ? "sun-hidden" : "sun-warning"}`}
                role="status" aria-hidden=${String(sunConditionMet === true)}
                title=${zone ? (sunConditionMet === null ? "Brak danych o blokadzie słońca" :
                  sunConditionMet ? "Słońce nie blokuje włączenia" : "Słońce blokuje włączenie") : sunAzimuth === null
                  ? `Brak wartości azimuth w ${sunId}`
                  : `Azymut ${sunAzimuth}°; warunek: poniżej ${this.config.sun_azimuth_threshold}°`}>
                <ha-icon icon="mdi:weather-sunny-alert"></ha-icon>
              </span>` : ""}
            ${hasDisabled ? html`<button type="button" class=${`automation-toggle ${
              automationEnabled === true ? "automation-enabled" :
                automationEnabled === false ? "automation-disabled" : "automation-unknown"
            }`}
              ?disabled=${this.busy || !disabledKnown}
              title=${automationEnabled === true ? "Wyłącz automat dla tej strefy" :
                automationEnabled === false ? "Włącz automat dla tej strefy" : "Stan automatyki niedostępny"}
              aria-label=${automationEnabled === true ? "Automatyka włączona; wyłącz automat dla tej strefy" :
                automationEnabled === false ? "Automatyka wyłączona; włącz automat dla tej strefy" :
                  "Stan automatyki niedostępny"}
              @click=${() => this.setAutomationEnabled(automationEnabled !== true)}>
              <ha-icon icon=${automationEnabled === false ? "mdi:robot-off" : "mdi:robot"}></ha-icon>
              <span>${this.busy ? "…" : automationEnabled === true ? "Auto: wł." :
                automationEnabled === false ? "Auto: wył." : "Auto: ?"}</span>
            </button>` : ""}
          </section>
        ` : ""}
        ${hasDuration ? html`
          <section class="duration-control">
            <div class="duration-current">
              <strong>Czas</strong>
              <span>${currentDuration === null ? duration?.state || "Stan niedostępny" : timeLabel(currentDuration)}</span>
            </div>
            ${this.durationPicker(durationOptions, value => this.setDuration(value))}
          </section>
        ` : ""}
        </div>
        ${lightIds.length > 1 ? html`
          <div class="zone-lights">
            <div class="light-choices" role="group" aria-label="Wybierz lampę strefy">
              ${lightIds.map(id => {
                const state = states[id];
                const title = state?.attributes?.friendly_name ?? zone?.outputs?.find(output => output.id === id)?.name ?? id;
                const reading = state?.state === "on" ? "włączona" : state?.state === "off" ? "wyłączona" : "niedostępna";
                return html`<button type="button" class="light-choice" aria-pressed=${String(id === lightId)}
                  aria-label=${title + " · " + reading} ?disabled=${this.busy}
                  @click=${() => { this.selectedLight = id; this.colorEditorOpen = false; }}>
                  <ha-icon icon=${state?.state === "on" ? "mdi:lightbulb-on" : "mdi:lightbulb-outline"}></ha-icon>
                  ${title}
                </button>`;
              })}
            </div>
            <div class="light-choices" role="group" aria-label="Sterowanie lampami w strefie">
              <button type="button" ?disabled=${this.busy || !availableLights.some(id => states[id].state === "off")}
                @click=${() => this.setZoneLights(availableLights, true)}>Włącz wszystkie</button>
              <button type="button" ?disabled=${this.busy || !availableLights.some(id => states[id].state === "on")}
                @click=${() => this.setZoneLights(availableLights, false)}>Wyłącz wszystkie</button>
            </div>
          </div>` : ""}
        ${lightWarning ? html`<p class="warning light-warning" role="status">${lightWarning}</p>` : nothing}
        ${this.renderDiagnostics(zone)}
        ${(rgbSupported || temperatureRange) && this.colorEditorOpen ? html`
          <div class="color-editor">
            ${temperatureRange ? html`
              <span class="color-value" role="status">Tryb: ${
                whiteMode ? "biel" : ["hs", "xy", "rgb", "rgbw", "rgbww"].includes(colorState?.attributes?.color_mode)
                  ? "kolor" : "nieznany"
              }</span>` : ""}
            ${rgbSupported ? html`<label>Kolor
              <input type="color" aria-label="Wybierz kolor światła"
                .value=${colorHex(colorState) || "#ffffff"}
                ?disabled=${this.busy}
                @change=${(event) => this.setColor(event.target.value)}>
            </label>
            <span class="color-value">${colorHex(colorState) || "Wybierz kolor"}</span>` : ""}
            ${temperatureRange ? html`
              <label class="temperature-control">Temperatura bieli
                <input type="range" min=${temperatureRange.min} max=${temperatureRange.max} step="1"
                  aria-label="Temperatura bieli"
                  .value=${String(temperatureKnown ? temperature : Math.round((temperatureRange.min + temperatureRange.max) / 2))}
                  ?disabled=${this.busy}
                  @change=${(event) => this.setColorTemperature(event.target.value)}>
              </label>
              <span class="color-value">${temperatureKnown ? `${temperature} K` : "Wybierz temperaturę"}</span>` : ""}
            ${brightnessSupported ? html`
              <label class="brightness-control">Jasność
                <input type="range" min="0" max="255" step="1" aria-label="Jasność światła"
                  .value=${String(brightness)} ?disabled=${this.busy}
                  @change=${(event) => this.setBrightness(event.target.value)}>
              </label>
              <span class="color-value">${Math.round(brightness / 255 * 100)}%</span>` : ""}
            <button type="button" class="editor-close" ?disabled=${this.busy}
              @click=${() => { this.colorEditorOpen = false; }}>Zamknij</button>
          </div>` : ""}
        ${disabledId && !disabledKnown ? html`
          <p class="warning" role="status">Brak dostępnego stanu automatyki (${disabledId}).</p>` : ""}
        ${durationId && !duration ? html`
          <p class="warning" role="status">Brak encji czasu (${durationId}).</p>` : ""}
        ${this.error ? html`<p class="warning" role="alert">${this.error}</p>` : ""}
      </div>
    </ha-card>`;
  }

  static get styles() {
    return [cardScrollbarStyles,css`
      :host { display: block; color: var(--primary-text-color, #212121); }
      * { box-sizing: border-box; }
      ha-card { container-type: inline-size; }
      .card { padding: 12px; }
      .zone-list-card { display:grid; grid-template-columns:minmax(0,1fr); gap:10px; }
      .zone-list-card h2 { overflow-wrap:anywhere; white-space:normal; }
      .zone-search { display:grid; gap:4px; font-size:.85rem; }
      .zone-search input { width:100%; min-width:0; padding:8px; border:1px solid var(--divider-color,#aaa);
        border-radius:7px; color:inherit; background:var(--ha-card-background,Canvas); font:inherit; }
      .zone-stack { display:grid; grid-template-columns:minmax(0,1fr); gap:8px;
        max-height:var(--zone-stack-height,none); }
      .zone-stack > automatic-light-zone { min-width:0; }
      .zone-list-status { margin:0; color:var(--secondary-text-color,#666); font-size:.85rem; }
      .main-row { display: grid; grid-template-columns: minmax(0, 1fr); align-items: center; gap: 12px; }
      .automation-and-duration { grid-template-columns: minmax(125px, 1fr) auto minmax(0, 2fr); }
      .automation-only { grid-template-columns: minmax(0, 1fr) auto; }
      .duration-only { grid-template-columns: minmax(0, 1fr) minmax(0, 2fr); }
      .heading { display: flex; align-items: center; gap: 9px; min-width: 0; }
      .title-group { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
      h2 { margin: 0; font-size: .96rem; line-height: 1.25; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .light-icon { display: grid; place-items: center; width: 38px; height: 38px; flex: 0 0 38px; border: 1px solid var(--divider-color, #ccc); border-radius: 50%; padding: 0; }
      .light-icon ha-icon { --mdc-icon-size: 24px; }
      .light-on { color: var(--light-color, var(--warning-color, #b77900)); }
      .light-icon.light-on { background: color-mix(in srgb, var(--light-color, #ffc107) 18%, transparent); }
      .light-off { color: var(--disabled-text-color, #888); }
      .light-icon.light-off { background: var(--secondary-background-color, #eee); }
      .light-unknown, .uncertain { color: var(--warning-color, #9a6200); }
      .light-icon.light-unknown { background: var(--secondary-background-color, #eee); }
      .light-icon:not(:disabled) { cursor: pointer; }
      .light-icon:disabled { opacity: .65; }
      .zone-diagnostics { margin-top: 8px; font-size: .85rem; }
      .zone-diagnostics summary { cursor: pointer; }
      .zone-lights { display:grid; gap:6px; border-top:1px solid var(--divider-color,#ddd); margin-top:8px; padding-top:8px; }
      .light-choices { display:flex; flex-wrap:wrap; gap:6px; }
      .light-choice { display:inline-flex; align-items:center; gap:5px; max-width:100%; overflow-wrap:anywhere; text-align:left; }
      .light-choice ha-icon { flex:none; --mdc-icon-size:16px; }
      .light-choice[aria-pressed="true"] { border-color:var(--primary-color,#03a9f4); font-weight:650; }
      .color-trigger { display: grid; place-items: center; width: 30px; height: 30px; flex: 0 0 30px; padding: 3px; border-radius: 50%; }
      .rainbow-circle { display: block; width: 20px; height: 20px; border-radius: 50%; background: conic-gradient(#f44336, #ff9800, #ffeb3b, #4caf50, #2196f3, #9c27b0, #f44336); }
      .light-state { color: var(--secondary-text-color, #666); font-size: .76rem; font-weight: 500; }
      .light-state.light-off { color: var(--disabled-text-color, #999); }
      .door-indicator { display: inline-flex; align-items: center; gap: 3px; flex: 0 0 auto; white-space: nowrap; font-size: .7rem; font-weight: 600; }
      .door-indicator ha-icon { --mdc-icon-size: 20px; font-size: var(--mdc-icon-size); line-height: 1; }
      .door-open { color: var(--warning-color, #a66300); }
      .door-closed { color: var(--secondary-text-color, #666); }
      .door-unknown { color: var(--error-color, #b3261e); }
      .color-swatch { width: 13px; height: 13px; flex: 0 0 13px; border-radius: 50%; background: var(--light-color); border: 1px solid var(--divider-color, #ccc); }
      .automation-control, .duration-control { min-width: 0; }
      .automation-control { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
      .automation-toggle { display: inline-flex; align-items: center; justify-content: center; gap: 5px; white-space: nowrap; font-weight: 600; }
      .automation-toggle ha-icon { --mdc-icon-size: 18px; }
      .automation-enabled { color: #fff; background: var(--success-color, #188038); border-color: var(--success-color, #188038); }
      .automation-enabled:hover:not(:disabled) { background: var(--success-color, #126b2e); }
      .automation-disabled { color: #fff; background: var(--error-color, #b3261e); border-color: var(--error-color, #b3261e); }
      .automation-disabled:hover:not(:disabled) { background: var(--error-color, #8c1d18); }
      .automation-unknown { color: var(--secondary-text-color, #666); }
      .sun-condition { display: inline-grid; place-items: center; width: 20px; height: 24px; flex: 0 0 20px; color: #f9a825; }
      .sun-condition ha-icon { --mdc-icon-size: 19px; }
      .sun-hidden { visibility: hidden; }
      .duration-control {
        display: grid; grid-template-columns: auto minmax(0, 1fr);
        align-items: center; justify-self: end; gap: 8px; width: min(100%, 28rem);
      }
      .color-editor { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; border-top: 1px solid var(--divider-color, #ddd); padding-top: 9px; }
      .color-editor label { display: inline-flex; align-items: center; gap: 8px; font-size: .82rem; }
      .color-editor input { width: 42px; height: 34px; padding: 2px; border: 1px solid var(--divider-color, #ccc); border-radius: 6px; background: var(--ha-card-background, #fff); cursor: pointer; }
      .color-editor .brightness-control { flex: 1; }
      .color-editor .temperature-control { flex: 1 1 220px; }
      .color-editor input[type="range"] { width: min(160px, 100%); height: 24px; padding: 0; accent-color: var(--primary-color, #03a9f4); }
      .color-value { color: var(--secondary-text-color, #666); font-size: .8rem; font-variant-numeric: tabular-nums; }
      .editor-close { margin-left: auto; }
      .duration-current { display: flex; flex-direction: column; gap: 2px; }
      .duration-current strong { color: var(--secondary-text-color, #666); font-size: .73rem; font-weight: 500; }
      .duration-current span { font-size: .93rem; font-weight: 600; font-variant-numeric: tabular-nums; }
      button { font: inherit; color: var(--primary-text-color, #212121); background: var(--ha-card-background, var(--card-background-color, #fff)); border: 1px solid var(--divider-color, #ccc); border-radius: 7px; padding: 6px 9px; min-height: 34px; cursor: pointer; font-size: .8rem; }
      button:hover:not(:disabled) { background: var(--secondary-background-color, #f5f5f5); }
      button:focus-visible { outline: 2px solid var(--primary-color, #03a9f4); outline-offset: 2px; }
      button:disabled { opacity: .5; cursor: not-allowed; }
      .mini-row { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:4px 8px; padding:5px 8px; }
      .mini-name { min-width:0; flex:1 1 4rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:.88rem; }
      .mini-actions, .mini-dialog-header { display:flex; align-items:center; gap:4px; }
      .mini-actions-named { align-items:flex-start; flex-wrap:wrap; max-width:100%; }
      .mini-output { display:grid; justify-items:center; gap:2px; min-width:0; max-width:5rem; }
      .mini-output-name { max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:.65rem; line-height:1.15; color:var(--secondary-text-color,#666); }
      .mini-actions button, .mini-dialog-header button { display:inline-flex; align-items:center; gap:3px; padding:4px 6px; min-height:32px; white-space:nowrap; }
      .mini-actions ha-icon, .mini-dialog-header ha-icon { --mdc-icon-size:18px; }
      .mini-actions .mini-unlocked,
      .mini-actions .mini-unlocked:hover:not(:disabled) { color:#fff; background:#188038; border-color:#188038; }
      .mini-actions .mini-locked,
      .mini-actions .mini-locked:hover:not(:disabled) { color:#fff; background:#b3261e; border-color:#b3261e; }
      .mini-actions .mini-on { color:var(--primary-text-color,#212121); background:var(--state-light-active-color,#ffd56a); }
      .mini-duration-dialog { width:min(30rem, calc(100vw - 24px)); max-height:calc(100dvh - 24px); padding:14px;
        border:1px solid var(--divider-color,#ccc); border-radius:12px; color:inherit;
        background:var(--ha-card-background,var(--card-background-color,#fff)); }
      .mini-duration-dialog::backdrop { background:rgb(0 0 0 / 48%); }
      .mini-dialog-header { justify-content:space-between; margin-bottom:12px; }
      .mini-dialog-header h2 { white-space:normal; overflow-wrap:anywhere; }
      .mini-warning { padding:0 8px 5px; }
      .warning { color: var(--warning-color, #9a6200); margin: 0; font-size: .82rem; overflow-wrap: anywhere; }
      .light-warning { margin-top: 8px; }
      @container (max-width: 620px) {
        .main-row { grid-template-columns: minmax(0, 1fr) auto; gap: 8px; }
        h2 { white-space: normal; overflow-wrap: anywhere; }
        .duration-control { grid-column: 1 / -1; width: 100%; border-top: 1px solid var(--divider-color, #ddd); padding-top: 8px; }
      }
      @container (max-width: 390px) {
        .main-row, .duration-control { grid-template-columns: minmax(0, 1fr); }
        .door-indicator span { display: none; }
        .door-indicator { width: 20px; justify-content: center; }
        .duration-current { flex-direction: row; align-items: baseline; gap: 8px; }
      }
    `];
  }
}

customElements.define("automatic-light-zone", AutomaticLightZone);
window.customCards = window.customCards || [];
window.customCards.push({
  type: "automatic-light-zone",
  name: "Automatic Light Zone",
  description: "Stan światła, sterowanie automatyką strefy i skróty czasu podtrzymania",
});
console.info(`AutomaticLightZone v${CARD_VERSION} loaded`);
