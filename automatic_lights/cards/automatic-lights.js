import "./automatic-light-zone.js";
import {repeat} from "lit/directives/repeat.js";
import {
  LitElement,
  html,
  css,
  nothing,
} from "lit";
import {CardScrollbar,cardScrollbar,cardScrollbarStyles} from "./card-scrollbar.js";
import {LiveDiagnostics} from "./live-diagnostics.mjs";
import {timeChoices} from "../web/duration-picker.js";

const CARD_VERSION = "1.9.5";
const COMMAND_EVENT = "node-red-scripts_command";
const SUN_OVERRIDE_SECONDS = 30 * 60;
const STATUS_LABELS = {
  "not-evaluated": "Jeszcze nie oceniono",
  "script-disabled": "Skrypt wyłączony",
  disabled: "Strefa wyłączona",
  "automation-off": "Tryb ręczny",
  "no-output": "Brak wyjścia",
  "in-sync": "Bez potrzeby zmiany",
  "manual-off": "Oczekiwanie po wyłączeniu",
  "only-off": "Tylko gaszenie",
  blocked: "Zmiana zablokowana",
  paused: "Pauza po wyłączeniu",
  command: "Zlecono zmianę",
};
const DECISION_CODE_HINTS = {
  zone_disabled_off: "Przy wyłączeniu strefy zlecono jednorazowe zgaszenie światła włączonego przez automat.",
  manual_control_while_sun: "Wyjście zostało ręcznie włączone w dzień; automat nie zmieni go do zachodu słońca.",
  sunrise_off: "Zlecono wyłączenie przy słońcu nad horyzontem, niezależnie od obecności.",
  sun_override_ended: "Test pominięcia słońca się zakończył. Automat zlecił zgaszenie światła włączonego przez niego podczas testu, także przy obecności; zastane lub ręcznie przejęte światło nie jest gaszone.",
};
const SOURCE_LABELS = {
  detector: "Czujka",
  zone: "Obecność z innej strefy",
  door: "Impuls otwarcia drzwi",
  manual_on: "Zewnętrzne / ręczne włączenie",
  unknown: "Nieznane źródło",
};
const AVAILABILITY_LABELS = {
  missing: "Brak encji / odczytu",
  unknown: "Stan nieznany",
  unavailable: "Encja niedostępna",
};
const SETTINGS_LABELS = {
  onlyOff: "Tylko gaszenie",
  enableBySun: "Włączanie zależne od słońca",
  onlyWhenSunUp: "Automatyczne włączanie tylko w dzień",
  manualControlWhileSun: "Ręczne sterowanie wyjściem w dzień",
  turnOffAtSunrise: "Wyłączanie przy wschodzie słońca",
  canSwitchOnWhenUnlocked: "Włączanie po zmianie czasu podtrzymania",
  requireDoorOpeningAfterManualOff: "Po ręcznym wyłączeniu wymagaj otwarcia drzwi",
  treatManualSwitchOnAsPresenceTrigger: "Ręczne włączenie jako obecność",
  temporaryDisableSeconds: "Pauza po ręcznym wyłączeniu",
  quickOffProtectionSeconds: "Ochrona szybkiego wyłączenia",
};

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function finite(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function list(value) {
  return Array.isArray(value) ? value.filter(isObject) : [];
}

function timestamp(value) {
  const time = value instanceof Date ? value.getTime() : typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? time : null;
}

function yesNo(value) {
  return value === true ? "Tak" : value === false ? "Nie" : "Nie wiadomo";
}

function durationLabel(value) {
  if (!finite(value) || value < 0) return "Nie wiadomo";
  if (value === 0) return "0 s";
  if (value < 1) return `${value} s`;
  const seconds = Math.floor(value);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = Number((value % 60).toFixed(6));
  return [hours ? `${hours} godz.` : "", minutes ? `${minutes} min` : "",
    remainder ? `${remainder} s` : ""].filter(Boolean).join(" ");
}

function remainingSeconds(until, now) {
  const end = timestamp(until);
  return end === null ? null : Math.max(0, Math.ceil((end - now) / 1000));
}

function countdownLabel(value) {
  return durationLabel(finite(value) && value >= 0 ? Math.ceil(value) : value);
}

function summaryData(data) {
  if (!isObject(data)) return {};
  if (data.schemaVersion !== 1) {
    return { error: `Nieobsługiwana wersja schematu: ${data.schemaVersion ?? "brak"}. Wymagana: 1.` };
  }
  const ids = new Set();
  if (typeof data.enabled !== "boolean" || timestamp(data.at) === null ||
      !Array.isArray(data.zones) || !data.zones.every((zone) => {
        if (!isObject(zone) || typeof zone.id !== "string" || !zone.id || ids.has(zone.id)) return false;
        ids.add(zone.id);
        return true;
      })) {
    return { error: "Nieprawidłowe podsumowanie: sprawdź enabled, at i unikalne identyfikatory stref." };
  }
  return { data };
}

function freshness(at, now, staleAfterSeconds) {
  const time = timestamp(at);
  if (time === null) return { warning: true, label: "Nieznany czas publikacji" };
  const age = (now - time) / 1000;
  if (age < -5) return { warning: true, label: "Czas publikacji jest w przyszłości — sprawdź zegary" };
  return {
    warning: staleAfterSeconds !== undefined && age >= staleAfterSeconds,
    label: `Od ostatniej istotnej publikacji: ${durationLabel(Math.floor(Math.max(0, age)))}`,
  };
}

function availability(reading) {
  if (!isObject(reading)) return "missing";
  if (reading.availability && reading.availability !== "available") return reading.availability;
  if (reading.state === null || reading.state === undefined) return "missing";
  if (["unknown", "unavailable"].includes(reading.state)) return reading.state;
  return reading.availability === "available" ? "available" : "unknown";
}

function zoneOutputs(zone) {
  return Array.isArray(zone.outputs) ? list(zone.outputs) : [legacyOutput(zone)];
}

function legacyOutput(zone) {
  const reading = isObject(zone.outputDetails) ? zone.outputDetails : {
    id: zone.output,
    state: zone.outputState,
    availability: zone.outputState == null ? "missing" :
      ["unknown", "unavailable"].includes(zone.outputState) ? zone.outputState : "available",
  };
  return reading;
}

function outputReading(zone) {
  const readings = zoneOutputs(zone);
  const on = readings.filter((reading) => availability(reading) === "available" && reading.state === "on").length;
  const off = readings.filter((reading) => availability(reading) === "available" && reading.state === "off").length;
  const unknown = readings.length - on - off;
  const tone = !readings.length || unknown ? "warning" : on ? "on" : "off";
  if (readings.length > 1) {
    return { tone, readings, on, off, label: `${on} wł. · ${off} wył. · ${unknown} nieznanych` };
  }
  return {
    readings, tone, on, off,
    label: !readings.length ? "Brak lamp" : tone === "on" ? "Włączone" : tone === "off" ? "Wyłączone" : "Stan światła nieznany",
  };
}

function sensorStateClass(reading, active) {
  if (availability(reading) !== "available" || typeof active !== "boolean") return "state-uncertain";
  return active ? "state-active" : "state-inactive";
}

function presenceLabel(presence, now) {
  if (!isObject(presence)) return "Brak danych obecności";
  if (presence.active === true) return presence.source === "zone" ? "Aktywna obecność ze strefy — bez stałego terminu zgaszenia" :
    "Aktywna czujka — bez stałego terminu zgaszenia";
  const remaining = remainingSeconds(presence.holdUntil, now);
  if (remaining !== null) return remaining > 0
    ? `Podtrzymanie: ${durationLabel(remaining)}`
    : "Podtrzymanie upłynęło — stan wyjścia wymaga oceny skryptu";
  return "Brak aktywnej czujki; termin podtrzymania nieznany";
}

function gateStatus(gate, now) {
  if (gate.requiresNewMotion === true) return `Reset po ${durationLabel(gate.resetAfterOutputOffSeconds)} zgaszonego światła; oczekiwanie na nowy ruch`;
  if (gate.valid !== true) return "Blokada czujek — konfiguracja niepoprawna lub nieznana";
  if (gate.unlocked !== true) return "Czujki niedopuszczone do włączania";
  if (gate.triggerActive === true) return "Odblokowane podczas ruchu; odliczanie zacznie się po jego ustaniu";
  const remaining = remainingSeconds(gate.unlockedUntil, now);
  if (remaining === null) return "Odblokowane w odczycie skryptu; termin nieznany";
  return remaining > 0 ? `Odblokowane w odczycie skryptu · okno: ${durationLabel(remaining)}` :
    "Okno upłynęło — oczekiwanie na aktualizację skryptu; ostatni odczyt: odblokowane";
}

function gateTone(gate, now) {
  if (gate.valid !== true) return "error";
  if (gate.requiresNewMotion === true) return "warning";
  if (gate.unlocked !== true) return "warning";
  if (gate.triggerActive !== true && remainingSeconds(gate.unlockedUntil, now) === 0) return "warning";
  return "success";
}

function gateResetLabel(gate, now) {
  if (!finite(gate.resetAfterOutputOffSeconds)) return null;
  if (gate.requiresNewMotion === true) return "Wymagany nowy ruch — samo ręczne włączenie światła nie odblokuje czujek";
  const remaining = remainingSeconds(gate.resetDueAt, now);
  if (remaining === null) return "Reset po wyłączeniu: brak aktywnego odliczania";
  if (timestamp(gate.resetAt) !== null && timestamp(gate.resetAt) >= timestamp(gate.resetDueAt)) {
    return "Reset tego okresu wyłączenia wykonany — nowy ruch nie zostanie ponownie unieważniony";
  }
  return remaining > 0 ? `Reset odblokowania za ${durationLabel(remaining)} zgaszonego światła` :
    "Termin resetu upłynął — oczekiwanie na aktualizację skryptu";
}

function gateNames(ids, gates, includeIds = true) {
  return Array.isArray(ids) ? ids.map((id) => {
    const gate = list(gates).find((item) => item.id === id);
    return gate?.name ? includeIds ? `${gate.name} (${id})` : gate.name : id;
  }).join(", ") : "";
}

function activeGuards(zone, data, now) {
  const guards = zone.guards || {};
  const items = [];
  if (data.enabled === false) items.push("Globalny skrypt wyłączony");
  if (zone.enabled === false) items.push("Strefa wyłączona lokalnie");
  if (zone.settings?.onlyOff) items.push("Automat może tylko gasić");
  if (guards.manualOffUntilDoorOpened) items.push("Po wyłączeniu: oczekiwanie na otwarcie drzwi lub ręczne włączenie");
  if (guards.sunBlocksSwitchOn) items.push("Słońce blokuje włączanie");
  const pause = remainingSeconds(guards.pausedUntil, now);
  if (pause !== null && pause > 0) items.push(`Pauza po wyłączeniu: ${durationLabel(pause)}`);
  for (const [key, label] of [["changeBlockers", "Blokada każdej zmiany"], ["switchOnBlockers", "Blokada włączania"]]) {
    for (const lamp of list(guards[key])) {
      if (lamp.blocking === true) items.push(`${label}: ${lamp.name || lamp.id} (${lamp.id})`);
    }
  }
  for (const gate of list(zone.detectorSwitchOnGates)) {
    if (gate.valid !== true || gate.requiresNewMotion === true || gate.unlocked !== true) {
      items.push(`Warunkowe włączanie czujek: ${gate.name || gate.id} — ${gate.valid !== true ? "błąd konfiguracji" :
        gate.requiresNewMotion === true ? "po resecie: wymagany nowy ruch" : "brak dopuszczenia"}`);
    }
  }
  return items;
}

class AutomaticLights extends LitElement {
  static get properties() {
    return { hass: {}, config: {}, cardCollapsed: { state: true } };
  }

  constructor() {
    super();
    this.diagnosticsFeed = new LiveDiagnostics(this);
    this.cardScrollbar = new CardScrollbar(this);
    this.cardCollapsed = false;
    this.expandedZones = new Set();
    this.search = "";
    this.outputFilter = "all";
    this.clockTimer = null;
    this.sunOverrides = new Map();
    this.pendingSunOverrides = new Set();
    this.sunOverrideFeedback = new Map();
    this.pendingZoneToggles = new Set();
    this.zoneToggleFeedback = new Map();
  }

  setConfig(config) {
    if (!isObject(config)) throw new Error("Konfiguracja automatic-lights musi być obiektem.");
    if (config.mini !== undefined && typeof config.mini !== "boolean") {
      throw new Error("mini musi być wartością true lub false.");
    }
    if (config.scrollbar !== undefined && typeof config.scrollbar !== "boolean") {
      throw new Error("scrollbar musi być wartością true lub false.");
    }
    if (config["show-output-names"] !== undefined && typeof config["show-output-names"] !== "boolean") {
      throw new Error("show-output-names musi być wartością true lub false.");
    }
    if (config.max_height !== undefined && (!finite(config.max_height) || config.max_height < 1)) {
      throw new Error("max_height musi być dodatnią wysokością w pikselach (co najmniej 1).");
    }
    if (config.stale_after_seconds !== undefined &&
        (!finite(config.stale_after_seconds) || config.stale_after_seconds <= 0)) {
      throw new Error("stale_after_seconds musi być dodatnią liczbą sekund.");
    }
    if (config.time_zone !== undefined) {
      if (typeof config.time_zone !== "string" || !config.time_zone.trim()) throw new Error("Nieprawidłowa time_zone.");
      try {
        new Intl.DateTimeFormat("pl-PL", { timeZone: config.time_zone });
      } catch (error) {
        throw new Error(`Nieprawidłowa strefa czasowa: ${config.time_zone}`);
      }
    }
    this.config = { title: "Automatyczne światła", ...config };
  }

  static getStubConfig() {
    return { type: "custom:automatic-lights" };
  }

  getCardSize() {
    return 6;
  }

  connectedCallback() {
    super.connectedCallback();
    this.clockTimer = window.setInterval(() => { if (!this.config?.mini) this.requestUpdate(); }, 1000);
  }

  disconnectedCallback() {
    window.clearInterval(this.clockTimer);
    this.clockTimer = null;
    super.disconnectedCallback();
  }

  date(value) {
    if (timestamp(value) === null) return "Nieznany czas";
    return new Intl.DateTimeFormat("pl-PL", {
      dateStyle: "short", timeStyle: "medium",
      timeZone: this.config?.time_zone || this.hass?.config?.time_zone,
    }).format(new Date(value));
  }

  toggleZone(id) {
    if (this.expandedZones.has(id)) this.expandedZones.delete(id);
    else this.expandedZones.add(id);
    this.requestUpdate();
  }

  toggleCard() {
    this.cardCollapsed = !this.cardCollapsed;
  }

  trigger(trigger) {
    if (!trigger) return "Brak wyzwalacza";
    if (trigger.type === "state_changed") {
      return `Zmiana ${trigger.entityId || "nieznanej encji"}: ${trigger.oldState ?? "brak"} → ${trigger.newState ?? "brak"}`;
    }
    return { schedule: "Harmonogram", init: "Inicjalizacja", direct: "Wywołanie bezpośrednie", command: "Polecenie backendu" }[trigger.type] ||
      `Nieznany wyzwalacz: ${trigger.type}`;
  }

  row(label, value) {
    return html`<div class="fact"><dt>${label}</dt><dd>${value ?? "Brak danych"}</dd></div>`;
  }

  icon(name) {
    return html`<ha-icon icon=${`mdi:${name}`} aria-hidden="true"></ha-icon>`;
  }

  openEntity(entityId) {
    this.dispatchEvent(new CustomEvent("hass-more-info", {
      detail: { entityId },
      bubbles: true,
      composed: true,
    }));
  }

  entityControl(entityId, label, icon = "open-in-new") {
    return typeof entityId === "string" && entityId.trim() ? html`
      <button type="button" class="entity-control" title=${entityId}
        aria-label=${`${label}: ${entityId}`}
        @click=${() => this.openEntity(entityId)}>
        ${this.icon(icon)}${label}${this.icon("open-in-new")}
      </button>` : "";
  }

  sunOverrideState(zone, now) {
    const guards = zone.guards || {};
    if (Object.prototype.hasOwnProperty.call(guards, "sunOverrideUntil")) {
      const backendUntil = guards.sunOverrideUntil === null ? null : timestamp(guards.sunOverrideUntil);
      return {
        source: "backend",
        known: true,
        active: backendUntil !== null && backendUntil > now,
        expired: typeof guards.sunOverrideUntil === "string" && backendUntil !== null && backendUntil <= now,
        invalid: guards.sunOverrideUntil !== null && backendUntil === null,
        remaining: backendUntil === null ? null : remainingSeconds(guards.sunOverrideUntil, now),
      };
    }
    const localUntil = this.sunOverrides.get(zone.id);
    return {
      source: "local",
      known: finite(localUntil),
      active: finite(localUntil) && localUntil > now,
      expired: finite(localUntil) && localUntil <= now,
      remaining: finite(localUntil) ? Math.max(0, Math.ceil((localUntil - now) / 1000)) : null,
    };
  }

  async setSunOverride(zone, enable) {
    if (this.pendingSunOverrides.has(zone.id)) return;
    if (typeof this.hass?.callApi !== "function") {
      this.sunOverrideFeedback.set(zone.id, { error: "Brak połączenia z API Home Assistant." });
      this.requestUpdate();
      return;
    }
    this.pendingSunOverrides.add(zone.id);
    this.sunOverrideFeedback.delete(zone.id);
    this.requestUpdate();
    try {
      await this.hass.callApi("POST", `events/${COMMAND_EVENT}`, {
        script_name: "automatic-lights",
        payload: {
          zone_id: zone.id,
          ignore_sun: enable,
          duration_seconds: enable ? SUN_OVERRIDE_SECONDS : 0,
        },
      });
      if (enable) this.sunOverrides.set(zone.id, Date.now() + SUN_OVERRIDE_SECONDS * 1000);
      else this.sunOverrides.delete(zone.id);
      this.sunOverrideFeedback.set(zone.id, {
        message: enable
          ? "Wysłano do Home Assistant prośbę o testowe pominięcie słońca na 30 minut."
          : "Wysłano do Home Assistant prośbę o wyłączenie testowego pominięcia słońca.",
      });
    } catch (error) {
      this.sunOverrideFeedback.set(zone.id, {
        error: `Nie udało się wysłać polecenia do Home Assistant: ${error.message || error}`,
      });
    } finally {
      this.pendingSunOverrides.delete(zone.id);
      this.requestUpdate();
    }
  }

  async setZoneEnabled(zone, enable) {
    const disabled = zone.guards?.disabled;
    const entityId = zone.controls ? zone.controls.disabledEntity : disabled?.id;
    const local = zone.controls && !entityId;
    const domain = typeof entityId === "string" ? entityId.split(".")[0] : "";
    const state = this.hass?.states?.[entityId]?.state ?? disabled?.state;
    if (!local && (!["input_boolean", "switch"].includes(domain) || !entityId)) {
      this.zoneToggleFeedback.set(zone.id, {
        error: "Nie można zmienić stanu strefy: brak obsługiwanej encji disabled.",
      });
      this.requestUpdate();
      return;
    }
    if (!local && !["on", "off"].includes(state)) {
      this.zoneToggleFeedback.set(zone.id, {
        error: `Nie można zmienić stanu strefy: encja ${entityId} ma niedostępny stan.`,
      });
      this.requestUpdate();
      return;
    }
    if (this.pendingZoneToggles.has(zone.id)) return;
    if (typeof (local ? this.hass?.callApi : this.hass?.callService) !== "function") {
      this.zoneToggleFeedback.set(zone.id, {
        error: "Brak możliwości wywołania usługi Home Assistant.",
      });
      this.requestUpdate();
      return;
    }

    this.pendingZoneToggles.add(zone.id);
    this.zoneToggleFeedback.delete(zone.id);
    this.requestUpdate();
    try {
      if (local) await this.hass.callApi("POST", `events/${COMMAND_EVENT}`, {
        script_name:"automatic-lights",payload:{zone_control:{zone:zone.id,disabled:!enable}},
      });
      else {
        const on = !enable !== Boolean(zone.controls?.disabledInversed ?? disabled?.inversed);
        await this.hass.callService(domain,on ? "turn_on" : "turn_off",{entity_id:entityId});
      }
      this.zoneToggleFeedback.set(zone.id, {
        message: enable
          ? "Wysłano prośbę o włączenie automatyki strefy."
          : "Wysłano prośbę o wyłączenie automatyki strefy.",
      });
    } catch (error) {
      this.zoneToggleFeedback.set(zone.id, {
        error: `Nie udało się zmienić stanu strefy: ${error.message || error}`,
      });
    } finally {
      this.pendingZoneToggles.delete(zone.id);
      this.requestUpdate();
    }
  }

  zoneToggleControl(zone) {
    const disabled = zone.guards?.disabled;
    if (!zone.controls && (typeof disabled?.id !== "string" || !disabled.id)) return "";
    const supported = disabled?.id && ["input_boolean", "switch"].includes(disabled.id.split(".")[0]);
    const state = this.hass?.states?.[disabled?.id]?.state ?? disabled?.state;
    const known = zone.controls ? typeof zone.controls.disabled === "boolean" : supported && ["on", "off"].includes(state);
    const enabled = known ? zone.controls ? !zone.controls.disabled : (state !== "on") !== Boolean(disabled?.inversed) : null;
    const pending = this.pendingZoneToggles.has(zone.id);
    const feedback = this.zoneToggleFeedback.get(zone.id);
    return html`<div class="zone-toggle-control">
      <button type="button" class=${`zone-toggle ${
        enabled === true ? "zone-enabled" : enabled === false ? "zone-disabled" : "zone-unknown"
      }`}
        ?disabled=${pending || !known}
        aria-label=${enabled === true ? `Wyłącz automat dla strefy ${zone.name || zone.id}` :
          enabled === false ? `Włącz automat dla strefy ${zone.name || zone.id}` :
            `Stan automatyki strefy ${zone.name || zone.id} niedostępny`}
        title=${enabled === true ? "Wyłącz automat dla tej strefy" :
          enabled === false ? "Włącz automat dla tej strefy" : "Stan encji disabled niedostępny"}
        @click=${() => this.setZoneEnabled(zone, enabled !== true)}>
        ${this.icon(enabled === false ? "robot-off-outline" : "robot-outline")}
        ${pending ? "Zapisywanie…" : enabled === true ? "Automatyka włączona" :
          enabled === false ? "Automatyka wyłączona" : "Automatyka: brak danych"}
      </button>
      ${feedback?.message ? html`<span class="muted" role="status">${feedback.message}</span>` : ""}
      ${feedback?.error ? html`<span class="warning" role="alert">${feedback.error}</span>` : ""}
    </div>`;
  }

  sunOverrideControl(zone, now) {
    const override = this.sunOverrideState(zone, now);
    if (zone.guards?.sunBlocksSwitchOn !== true && !override.active && !override.expired && !override.invalid) return "";
    const pending = this.pendingSunOverrides.has(zone.id);
    const feedback = this.sunOverrideFeedback.get(zone.id);
    return html`<section class="sun-override">
      <h4>${this.icon(override.active ? "weather-sunny-alert" : "weather-sunny") }Testowe pominięcie blokady słonecznej</h4>
      ${override.active ? html`<p class=${override.source === "backend" ? "warning" : "muted"}>
        ${override.source === "backend" ? "Backend zgłasza aktywne pominięcie" :
          "Polecenie wysłano; oczekiwanie na potwierdzenie w stanie backendu"}
        · pozostało ${durationLabel(override.remaining)}.</p>` :
        override.expired ? html`<p class="warning">Termin pominięcia minął. Backend potwierdzi wygaśnięcie przy najbliższej ocenie strefy; do tego czasu opublikowany stan może nadal wskazywać aktywny wyjątek.</p>` :
          override.invalid ? html`<p class="warning">Backend opublikował nieprawidłowy termin pominięcia słońca; stan wymaga weryfikacji.</p>` :
            html`<p class="muted">Dostępne, ponieważ słońce blokuje włączanie w tej strefie. Wygaśnięcie zostanie obsłużone przy najbliższym zdarzeniu lub harmonogramie po 30 minutach.</p>`}
      <button type="button" class="sun-override-button" ?disabled=${pending}
        @click=${() => this.setSunOverride(zone, !override.active && !override.expired && !override.invalid)}>
        ${pending ? "Wysyłanie polecenia…" : override.active || override.expired || override.invalid ?
          "Wyłącz pominięcie słońca" : "Ignoruj słońce przez 30 minut"}
      </button>
      ${feedback?.message ? html`<p class="muted" role="status">${feedback.message}</p>` : ""}
      ${feedback?.error ? html`<p class="warning" role="alert">${feedback.error}</p>` : ""}
    </section>`;
  }

  reading(reading, controllable = false) {
    const state = availability(reading);
    return html`<div class="reading">
      <strong>${reading?.name || reading?.id || "Brak skonfigurowanej encji"}</strong>
      ${reading?.id ? html`<span class="entity-id">${reading.id}</span>` : ""}
      ${controllable ? this.entityControl(reading?.id, "Otwórz encję w Home Assistant") : ""}
      <span>Stan surowy: <code>${reading?.state ?? "brak"}</code></span>
      <span class=${state === "available" ? "muted" : "warning"}>
        ${state === "available" ? "Odczyt dostępny" : AVAILABILITY_LABELS[state] || `Nieznana dostępność: ${state}`}
      </span>
    </div>`;
  }

  commandHistory(zone, now = Date.now(), perOutput = Array.isArray(zone.outputs)) {
    if (Array.isArray(zone.outputs)) {
      return list(zone.outputs).map((output) => this.commandHistory(output, now, true));
    }
    const command = zone.lastCommand;
    const change = zone.lastOutputChange;
    const commandAt = timestamp(command?.at);
    const status = command?.confirmation ?? (perOutput && command ?
      timestamp(command.confirmedAt) !== null ? "confirmed" : commandAt === null ? null :
        now - commandAt > 30000 ? "expired" : "pending" : null);
    const confirmation = {
      pending: "Oczekuje na potwierdzenie",
      confirmed: "Potwierdzono pasującym zdarzeniem wyjścia",
      expired: "Brak potwierdzenia w oknie 30 s — nie oznacza błędu wykonania",
    };
    return html`<section class="history">
      <h4>${this.icon("history")}Dlaczego ostatnio przełączono${perOutput ? ` · ${zone.name || zone.id}` : ""}</h4>
      ${command ? html`
        <p><strong>Ostatnie zlecenie automatu: ${command.command === "on" ? "włącz" : command.command === "off" ? "wyłącz" : command.command}</strong>
          · ${this.date(command.at)}</p>
        <p>${command.reason || "Brak uzasadnienia komendy"}</p>
        <p class=${status === "confirmed" ? "muted" : "warning"}>
          ${confirmation[status] || "Nieznany status potwierdzenia"}
          ${command.confirmedAt ? html` · ${this.date(command.confirmedAt)}` : ""}
        </p>
      ` : html`<p class="muted">Brak zapisanej komendy automatu.</p>`}
      ${change ? html`<p>
        <strong>${change.source === "script" ? "Zmiana skorelowana z komendą automatu" :
          change.source === "external" ? "Zmiana zewnętrzna" : "Zmiana o nieznanym źródle"}</strong>:
        <code>${change.oldState ?? "brak"} → ${change.newState ?? "brak"}</code> · ${this.date(change.at)}
      </p>` : html`<p class="muted">Brak zapisanej zmiany wyjścia.</p>`}
    </section>`;
  }

  detector(detector, gates) {
    return html`<article class=${`device ${sensorStateClass(detector, detector.active)}`}>
      ${this.reading(detector)}
      <p class="sensor-state"><strong>Interpretacja algorytmu: ${detector.active === true ? "aktywna" : detector.active === false ? "nieaktywna" : "nieznana"}</strong></p>
      <p>${detector.reason || "Brak opisu interpretacji."}</p>
      <dl>
        ${this.row("Odwrócona polaryzacja", yesNo(detector.inversed))}
        ${this.row("Zmiana stanu HA", this.date(detector.lastChangedAt))}
        ${this.row("Aktualizacja HA", this.date(detector.lastUpdatedAt))}
        ${this.row("Skorygowana obecność (snapshot)", this.date(detector.lastPresenceAt))}
        ${this.row("Opóźnienie raportowania", durationLabel(detector.delaySeconds))}
        ${this.row("Ważność czujki zdarzeniowej", detector.staleSeconds == null ? "Nie dotyczy" : durationLabel(detector.staleSeconds))}
        ${this.row("Sygnał nowszy niż wyjście", yesNo(detector.newerThanOutput))}
        ${this.row("Dopuszczona do włączania", yesNo(detector.switchOnAllowed))}
        ${this.row("Blokady wykluczające czujkę", Array.isArray(detector.blockingGateIds) ?
          gateNames(detector.blockingGateIds, gates) || "Brak" : "Brak danych w tej wersji backendu")}
      </dl>
    </article>`;
  }

  switchOnPresence(presence, now, details = false) {
    return html`<section class=${`presence-panel ${presence?.shouldBeOn === true ? "presence-allowed" : ""}`}>
      <h4>${this.icon("lightbulb-on-outline")}Obecność dopuszczona do włączania</h4>
      ${isObject(presence) ? html`
        <p class=${`badge ${presence.shouldBeOn === true ? "success" : presence.shouldBeOn === false ? "warning" : ""}`}>
          ${this.icon(presence.shouldBeOn === true ? "check-circle-outline" : "minus-circle-outline")}
          Intencja obecności po filtrowaniu: ${yesNo(presence.shouldBeOn)}</p>
        ${details ? html`<p>${presenceLabel(presence, now)}</p>
        <p>${presence.reason || "Brak uzasadnienia obecności po filtrowaniu."}</p>
        <dl>
          ${this.row("Źródło dopuszczone do włączania", SOURCE_LABELS[presence.source] || presence.source)}
          ${this.row(presence.source === "zone" ? "Strefy źródłowe" : "Encje źródłowe", Array.isArray(presence.sourceIds) ? presence.sourceIds.join(", ") || "Brak" : "Brak danych")}
          ${this.row("Aktywna dopuszczona obecność", yesNo(presence.active))}
          ${this.row("Ostatnia użyta obecność (snapshot)", this.date(presence.lastPresenceAt))}
          ${this.row("Termin podtrzymania", this.date(presence.holdUntil))}
          ${this.row("Pozostało lokalnie (z terminu)", presence.active === true ? "Aktywna obecność — bez odliczania" :
            countdownLabel(remainingSeconds(presence.holdUntil, now)))}
          ${this.row("Pozostało w odczycie skryptu", countdownLabel(presence.remainingSeconds))}
        </dl>` : html`<p class="muted">${SOURCE_LABELS[presence.source] || "Brak dopuszczonego źródła"} · Pozostałe blokady nadal obowiązują.</p>`}
      ` : html`<p class="muted">Brak danych switchOnPresence w tej wersji backendu.</p>`}
      ${details ? html`<p class="muted">Podtrzymanie już włączonego światła może pochodzić również z czujek niedopuszczonych do włączania. To nie jest ostateczne pozwolenie ani komenda; pozostałe blokady nadal obowiązują.</p>` : ""}
    </section>`;
  }

  detectorGates(zone, now, details = false) {
    const gates = list(zone.detectorSwitchOnGates);
    return html`<section>
      <h4>${this.icon("shield-key-outline")}Warunkowe dopuszczenie czujek do włączania</h4>
      ${gates.length ? gates.map((gate) => html`<article class=${`device gate gate-${gateTone(gate, now)}`}>
        <div class="gate-header">
          ${this.icon(gate.valid !== true ? "alert-circle-outline" : gate.requiresNewMotion === true ? "lock-reset" :
            gate.unlocked === true ? "lock-open-variant-outline" : "lock-outline")}
          <strong>${gate.name || gate.id}</strong>
          <span class=${`badge ${gateTone(gate, now)}`}>${gate.valid !== true ? "Błąd konfiguracji" :
            gate.requiresNewMotion === true ? "Po resecie · nowy ruch" :
            gateTone(gate, now) === "warning" && gate.unlocked === true ? "Okno upłynęło" :
              gate.unlocked === true ? "Odblokowana w odczycie" : "Blokuje włączanie"}</span>
        </div>
        <p class=${`gate-timer ${gateTone(gate, now)}`}>${this.icon(gate.requiresNewMotion === true ? "lock-reset" :
          gate.triggerActive === true ? "motion-sensor" : "timer-outline")}${gateStatus(gate, now)}</p>
        ${gateResetLabel(gate, now) ? html`<p class=${`gate-reset ${gate.requiresNewMotion === true ||
          remainingSeconds(gate.resetDueAt, now) === 0 ? "warning" : "muted"}`}>
          ${this.icon("timer-refresh-outline")}${gateResetLabel(gate, now)}
        </p>` : ""}
        ${details ? html`
          <span class="entity-id">${gate.id}</span>
          <p>${gate.reason || "Brak uzasadnienia blokady."}</p>
          <h5>${this.icon("motion-sensor")}Czujka odblokowująca</h5>
          ${this.reading(gate.trigger)}
        ` : html`<p class=${availability(gate.trigger) === "available" ? "muted" : "warning"}>
          ${this.icon("motion-sensor")}Odblokowuje: ${gate.trigger?.name || gate.triggerId || "Brak czujki"}
          · ${availability(gate.trigger) === "available" ? `Stan: ${gate.trigger.state}` :
            AVAILABILITY_LABELS[availability(gate.trigger)] || "Dostępność nieznana"}
        </p>`}
        ${!gate.trigger && gate.triggerId ? html`<span class="entity-id">${gate.triggerId}</span>` : ""}
        <p>${this.icon("shield-outline")}Chronione czujki: ${Array.isArray(gate.detectorIds) ? gate.detectorIds.map((id) => {
          const detector = list(zone.detectors).find((item) => item.id === id);
          return detector?.name ? details ? `${detector.name} (${id})` : detector.name : id;
        }).join(", ") || "Brak" : "Brak danych"}</p>
        <p class="gate-impact">${this.icon("information-outline")}${zoneOutputs(zone).some((output) =>
          availability(output) === "available" && output.state === "on") ?
          "Światło włączone: chronione czujki nadal mogą je podtrzymywać." :
          "Blokada dotyczy tylko włączania z chronionych czujek — inne źródła mogą je uzasadnić."}</p>
        ${details ? html`<dl>
          ${this.row("ID czujki odblokowującej", gate.triggerId)}
          ${this.row("Poprawna konfiguracja", yesNo(gate.valid))}
          ${this.row("Odblokowana w odczycie skryptu", yesNo(gate.unlocked))}
          ${this.row("Wiarygodny aktywny ruch", yesNo(gate.triggerActive))}
          ${this.row("Długość okna odblokowania", durationLabel(gate.unlockSeconds))}
          ${this.row("Ostatni ruch / ustanie ruchu (snapshot)", this.date(gate.lastMotionAt))}
          ${this.row("Termin końca okna", this.date(gate.unlockedUntil))}
          ${this.row("Okno lokalnie (z terminu)", gate.requiresNewMotion === true ? "Wymagany nowy ruch" :
            gate.unlocked !== true ? "Brak dopuszczenia" : gate.triggerActive === true ? "Podczas ruchu — bez odliczania" :
              countdownLabel(remainingSeconds(gate.unlockedUntil, now)))}
          ${this.row("Pozostało w odczycie skryptu", countdownLabel(gate.remainingSeconds))}
          ${this.row("Reset po nieprzerwanym wyłączeniu", gate.resetAfterOutputOffSeconds === null ? "Nie skonfigurowano" :
            gate.resetAfterOutputOffSeconds === undefined ? "Brak danych w tej wersji backendu" : durationLabel(gate.resetAfterOutputOffSeconds))}
          ${this.row("Wyjście wyłączone od", this.date(gate.outputOffSince))}
          ${this.row("Termin resetu", this.date(gate.resetDueAt))}
          ${this.row("Reset lokalnie (z terminu)", gateResetLabel(gate, now) || "Nie skonfigurowano")}
          ${this.row("Do resetu w odczycie skryptu", countdownLabel(gate.resetRemainingSeconds))}
          ${this.row("Ostatni reset (termin)", this.date(gate.resetAt))}
          ${this.row("Wymagany nowy ruch po resecie", yesNo(gate.requiresNewMotion))}
          ${this.row("Zmiana stanu czujki HA", this.date(gate.trigger?.lastChangedAt))}
          ${this.row("Aktualizacja czujki HA", this.date(gate.trigger?.lastUpdatedAt))}
          ${this.row("Odwrócona polaryzacja", yesNo(gate.trigger?.inversed))}
        </dl>` : ""}
      </article>`) : html`<p class="muted">${Array.isArray(zone.detectorSwitchOnGates) ?
        "Brak skonfigurowanych blokad czujek." : "Brak danych detectorSwitchOnGates w tej wersji backendu."}</p>`}
      ${details ? html`<p class="muted">Stan odblokowania pochodzi ze skryptu, nie z zegara przeglądarki. Niedostępne źródło nie daje pozwolenia. Kilka blokad tej samej czujki wymaga odblokowania wszystkich. Blokady te nie zabraniają podtrzymywania zapalonego światła.</p>` : ""}
    </section>`;
  }

  door(door) {
    const event = door.lastEvent;
    return html`<article class=${`device door-state ${sensorStateClass(door, door.position === "open" ? true : door.position === "closed" ? false : null)}`}>
      ${this.reading(door)}
      <p class="sensor-state"><strong>Pozycja: ${{ open: "otwarte", closed: "zamknięte", unknown: "nieznana" }[door.position] || "nieznana"}</strong></p>
      <dl>
        ${this.row("Odwrócona polaryzacja", yesNo(door.inversed))}
        ${this.row("Zmiana stanu HA", this.date(door.lastChangedAt))}
        ${this.row("Aktualizacja HA", this.date(door.lastUpdatedAt))}
        ${this.row("Zaobserwowane otwarcie", this.date(door.lastOpeningAt))}
      </dl>
      ${event ? html`<p><strong>Ostatnie zdarzenie tych drzwi</strong> · ${this.date(event.at)}</p>
        <p><code>${event.oldState ?? "brak"} → ${event.newState ?? "brak"}</code></p>
        <p>Wykryto otwarcie: ${yesNo(event.openingDetected)} · Użyto jako obecność: ${yesNo(event.usedAsPresence)}</p>
        <p>${event.reason || "Brak opisu zdarzenia."}</p>
      ` : html`<p class="muted">Brak zapisanego zdarzenia drzwi. Otwarty stan sam w sobie nie jest impulsem obecności.</p>`}
    </article>`;
  }

  diagnostics(zone, now = Date.now()) {
    const guards = zone.guards || {};
    const presence = zone.presence || {};
    const duration = zone.duration || {};
    const sunOverride = this.sunOverrideState(zone, now);
    return html`<div class="diagnostics">
      <section>
        <h4>Wyjścia</h4>
        ${zoneOutputs(zone).map((output) => {
          const perOutput = Array.isArray(zone.outputs);
          const command = perOutput ? output.lastCommand : zone.lastCommand;
          const color = output.colorControl;
          return html`<article class="device">
            ${this.reading(output, true)}
            <dl>
              ${perOutput ? this.row("Tryb wyjścia", {
                auto: "Automatyczny", only_on: "Tylko włączanie", only_off: "Tylko gaszenie",
              }[output.outputMode] || output.outputMode || "Automatyczny") : ""}
              ${output.turnOffWhen != null ? this.row("Warunek gaszenia",
                isObject(output.turnOffWhen) ? JSON.stringify(output.turnOffWhen) : String(output.turnOffWhen)) : ""}
              ${this.row("Zmiana stanu HA", this.date(output.lastChangedAt))}
              ${this.row("Aktualizacja HA", this.date(output.lastUpdatedAt))}
              ${this.row("Odwrócona polaryzacja", yesNo(output.inversed))}
              ${this.row("Wyzwalacz ostatniej komendy", this.trigger(command?.trigger))}
              ${this.row("Wyjście ostatniej komendy", command?.output)}
              ${this.row("Kod ostatniej komendy", command?.code)}
              ${color ? html`
                ${this.row("Ostatnia wysłana jasność (0–255)", color.lastSentBrightness)}
                ${this.row("Czas wysłania profilu", this.date(color.lastSentAt))}
                ${this.row("Aktywna ręczna korekta jasności", yesNo(color.manuallyOverridden))}
                ${this.row("Próg ochrony korekty (0–255)", color.overrideThresholdBrightness)}
              ` : ""}
            </dl>
          </article>`;
        })}
        ${!Array.isArray(zone.outputs) ? this.row("Komenda tej decyzji", zone.command ?? "Brak komendy") : ""}
      </section>
      <section>
        <h4>Obecność i podtrzymanie</h4>
        <dl>
          ${this.row("Źródło", SOURCE_LABELS[presence.source] || presence.source)}
          ${this.row(presence.source === "zone" ? "Strefy źródłowe" : "Encje źródłowe", Array.isArray(presence.sourceIds) && presence.sourceIds.length ? presence.sourceIds.join(", ") : "Brak")}
          ${this.row("Aktywna obecność", yesNo(presence.active))}
          ${this.row("Intencja samej obecności", yesNo(presence.shouldBeOn))}
          ${Array.isArray(zone.presenceFromZones) ? this.row("Skonfigurowane źródła obecności",
            zone.presenceFromZones.join(", ") || "Brak stref źródłowych") : ""}
          ${zone.detectorPresence ? html`
            ${this.row("Surowa obecność czujek", yesNo(zone.detectorPresence.active))}
            ${this.row("Wiarygodna obecność czujek", yesNo(zone.detectorPresence.known))}
            ${this.row("Ostatnia surowa obecność czujek", finite(zone.detectorPresence.lastPresenceAt) ?
              this.date(new Date(zone.detectorPresence.lastPresenceAt)) : "Brak danych")}
          ` : ""}
          ${this.row("Ostatnia użyta obecność (snapshot)", this.date(presence.lastPresenceAt))}
          ${this.row("Termin podtrzymania", this.date(presence.holdUntil))}
          ${this.row("Pozostało w odczycie skryptu", countdownLabel(presence.remainingSeconds))}
          ${this.row("Pozostało lokalnie (z terminu)", presence.active === true ? "Aktywna obecność — bez odliczania" :
            countdownLabel(remainingSeconds(presence.holdUntil, now)))}
          ${this.row("Źródło czasu podtrzymania", {
            entity: "Encja", zone_setting: "Ustawienie strefy", global_setting: "Ustawienie globalne", missing: "Brak",
          }[duration.source] || duration.source)}
          ${Object.entries(duration).filter(([key]) => !["source", "entity"].includes(key)).map(([key, value]) =>
            this.row(`Czas podtrzymania · ${key}`, finite(value) ? durationLabel(value) : String(value ?? "Brak danych")))}
        </dl>
        ${duration.entity ? this.reading(duration.entity, true) : ""}
        <p>${presence.reason || "Brak uzasadnienia obecności."}</p>
        <p class="muted">Odliczanie nie przełącza lampy. Przy aktywnej czujce czas obecności oznacza czas odczytu, nie początek ruchu.</p>
      </section>
      <section>
        <h4>Wszystkie fakty o blokadach</h4>
        <dl>
          ${this.row("Wszystkie drzwi potwierdzone jako zamknięte", yesNo(guards.allDoorsClosed))}
          ${this.row("Blokada do otwarcia drzwi", yesNo(guards.manualOffUntilDoorOpened))}
          ${this.row("Słońce blokuje włączenie", yesNo(guards.sunBlocksSwitchOn))}
          ${this.row("Termin testowego pominięcia słońca", guards.sunOverrideUntil === undefined ?
            "Brak danych w tej wersji backendu" : guards.sunOverrideUntil === null ?
              "Brak aktywnego wyjątku" : this.date(guards.sunOverrideUntil))}
          ${this.row("Stan testowego pominięcia", guards.sunOverrideUntil === undefined ?
            "Brak danych w tej wersji backendu" : sunOverride.invalid ?
              "Nieprawidłowy termin w stanie backendu" : sunOverride.active ?
                "Aktywne w opublikowanym stanie backendu" : sunOverride.expired ?
                  "Termin minął — oczekiwanie na ocenę backendu" : "Nieaktywne")}
          ${this.row("Pauza do", this.date(guards.pausedUntil))}
          ${this.row("Pauza lokalnie (z terminu)", guards.pausedUntil == null ? "Brak aktywnej pauzy" :
            countdownLabel(remainingSeconds(guards.pausedUntil, now)))}
          ${this.row("Pauza w odczycie skryptu", countdownLabel(guards.pauseRemainingSeconds))}
          ${this.row("Ręczne włączenie jako obecność", this.date(guards.manualOnAt))}
          ${this.row("Otwarcie przyjęte jako impuls", this.date(guards.doorOpenedAt))}
          ${this.row("Odblokowanie zmianą duration dostępne", yesNo(guards.durationUnlockAvailable))}
        </dl>
        ${guards.disabled ? html`<h5>Lokalne wyłączenie</h5>${this.reading(guards.disabled)}` : ""}
        ${guards.sun ? html`<h5>Słońce</h5>${this.reading(guards.sun)}` : ""}
        ${["changeBlockers", "switchOnBlockers"].map((key) => html`
          <h5>${key === "changeBlockers" ? "Lampy blokujące każdą zmianę" : "Lampy blokujące włączanie"}</h5>
          ${list(guards[key]).length ? list(guards[key]).map((lamp) => html`<div class="device">
            ${this.reading(lamp)}<p>Blokuje według algorytmu: ${yesNo(lamp.blocking)}</p>
          </div>`) : html`<p class="muted">Brak skonfigurowanych lamp.</p>`}
        `)}
      </section>
      ${this.switchOnPresence(zone.switchOnPresence, now, true)}
      ${this.detectorGates(zone, now, true)}
      <section><h4>Czujki (${list(zone.detectors).length})</h4>
        ${list(zone.detectors).length ? list(zone.detectors).map((detector) => this.detector(detector, zone.detectorSwitchOnGates)) :
          html`<p class="muted">Brak skonfigurowanych czujek.</p>`}
      </section>
      <section><h4>Drzwi (${list(zone.doors).length})</h4>
        ${list(zone.doors).length ? list(zone.doors).map((door) => this.door(door)) :
          html`<p class="muted">Brak skonfigurowanych drzwi.</p>`}
      </section>
      <section><h4>Efektywne ustawienia (tylko odczyt)</h4><dl>
        ${Object.entries(SETTINGS_LABELS).map(([key, label]) => this.row(label,
          key.endsWith("Seconds") ? durationLabel(zone.settings?.[key]) : yesNo(zone.settings?.[key])))}
      </dl><p class="muted">Ustawienia ręcznego sterowania w dzień i wyłączania przy wschodzie słońca są efektywne tylko wtedy, gdy włączone jest „Włączanie zależne od słońca”.</p></section>
    </div>`;
  }

  durationControl(zone) {
    const controls = zone.controls;
    if (!controls) return "";
    const timeLabel = seconds => seconds === 0 && controls.disabledEntity ? "Bez podtrzymania" : durationLabel(seconds);
    const set = async (value) => {
      try {
        if (controls.durationEntity) {
          const domain = controls.durationEntity.split(".")[0];
          await this.hass.callService(domain,"set_value",{entity_id:controls.durationEntity,value});
        } else await this.hass.callApi("POST", `events/${COMMAND_EVENT}`, {
          script_name:"automatic-lights",payload:{zone_control:{zone:zone.id,duration:value}},
        });
        this.zoneToggleFeedback.delete(zone.id);
      } catch (error) {
        this.zoneToggleFeedback.set(zone.id,{error:error.message || String(error)});
      }
      this.requestUpdate();
    };
    return html`<div class="duration-picker-control">
      <span>Czas: ${timeLabel(controls.seconds)}</span>
      <automatic-lights-duration-picker
        .options=${{choices:timeChoices(controls.presets ?? [],controls.seconds,timeLabel),value:controls.seconds,
          disabled:!controls.durationAvailable,label:"Czas podtrzymania",previous:"Krótsze czasy",next:"Dłuższe czasy",
          custom:"Własny czas",inputLabel:"Własny czas (s)",apply:"Ustaw",cancel:"Anuluj",
          min:controls.min,max:controls.max,step:controls.step}}
        @duration-select=${event => set(event.detail)}>
      </automatic-lights-duration-picker>
    </div>`;
  }

  zoneCard(zone, data, now) {
    const output = outputReading(zone);
    const expanded = this.expandedZones.has(zone.id);
    const guards = activeGuards(zone, data, now);
    return html`<article class=${`zone zone-${output.tone}`} data-zone-id=${zone.id}>
      <header class="zone-header">
        <div class="zone-title"><span class=${`zone-icon ${output.tone}`}>${this.icon(output.tone === "on" ? "lightbulb-on-outline" : "lightbulb-outline")}</span>
          <div><h3>${zone.name || zone.id}</h3><span class="entity-id">${zone.id}</span></div></div>
        <span class=${`badge ${output.tone}`}><ha-icon icon="mdi:lightbulb-outline"></ha-icon>${output.label}</span>
      </header>
      ${data.limited ? html`
        <div class="entity-actions">${output.readings.map(reading=>this.entityControl(reading.id,
          reading.name || reading.id,"lightbulb-outline"))}</div>
        <span class="badge">${this.icon("robot-outline")}Automatyka strefy: ${zone.automationEnabled === true ? "aktywna" : zone.automationEnabled === false ? "nieaktywna" : "nieznana"}</span>
      ` : html`
      ${output.on + output.off === 0 ? html`<p class="warning light-warning" role="status">${output.readings.length
        ? "Żadna z przypisanych lamp nie jest dostępna do sterowania."
        : "Do tej strefy nie przypisano żadnej lampy. Nie ma czym sterować."}</p>` : nothing}
      <div class="entity-actions">
        ${output.readings.map((reading) => this.entityControl(reading.id,
          output.readings.length > 1 ? reading.name || reading.id : "Steruj światłem", "lightbulb-outline"))}
        ${this.entityControl(zone.duration?.entity?.id, "Zmień czas podtrzymania", "timer-outline")}
      </div>
      <div class="chips">
        <span class=${`badge ${zone.automationEnabled === true ? "success" : ""}`}>${this.icon("robot-outline")}Automatyka strefy: ${zone.automationEnabled === true ? "aktywna" : zone.automationEnabled === false ? "nieaktywna" : "nieznana"}</span>
        <span class="badge">${this.icon("arrow-decision-outline")}Intencja przed blokadami: ${zone.shouldBeOn === true ? "włącz" : zone.shouldBeOn === false ? "wyłącz" : "nie oceniono"}</span>
      </div>
      ${this.zoneToggleControl(zone)}
      ${this.durationControl(zone)}
      ${this.sunOverrideControl(zone, now)}
      ${output.readings.filter((reading) => output.readings.length > 1 || output.tone === "warning")
        .map((reading) => this.reading(reading))}
      <section class=${`decision ${["blocked", "manual-off", "paused", "only-off"].includes(zone.status) ? "decision-blocked" : ""}`}>
        <h4>${this.icon(zone.status === "blocked" ? "shield-lock-outline" : zone.status === "paused" ? "pause-circle-outline" :
          zone.status === "in-sync" ? "check-circle-outline" : "information-outline")}${STATUS_LABELS[zone.status] || `Nieznany status: ${zone.status ?? "brak"}`}</h4>
        <p>${zone.reason || (zone.status === "blocked" && zone.code === "presence_unknown" ?
          "Gaszenie wstrzymane z powodu niepewnej obecności." : "Brak uzasadnienia decyzji.")}</p>
        ${DECISION_CODE_HINTS[zone.code] ? html`<p class="muted">${DECISION_CODE_HINTS[zone.code]}</p>` : ""}
        <p class="muted">Decyzja zapisana w snapshotcie: ${this.date(zone.at)}</p>
        ${zone.evaluatedThisEvent !== true ? html`<p class="warning">
          ${zone.at ? "Nie oceniono w przebiegu zapisanym w snapshotcie — powyżej ostatnia decyzja strefy, nie nowy wniosek." : "Strefa nie ma jeszcze decyzji sterowania."}
        </p>` : ""}
        <details class="technical"><summary>${this.icon("code-braces")}Kod i wyzwalacz decyzji</summary>
          <p class="muted">Kod: <code>${zone.code ?? "brak"}</code></p>
          <p class="muted">Wyzwalacz decyzji: ${this.trigger(zone.trigger)}</p>
          <p class="muted">Odczyt wejść w snapshotcie: ${this.date(zone.snapshotAt)}</p>
          <p class="muted">Opisy, wyzwalacze i czasy odczytów dotyczą publikowanego snapshotu, nie ostatniego przebiegu skryptu. Odliczania z terminów aktualizują się lokalnie.</p>
        </details>
      </section>
      <section><h4>${this.icon("timer-sand")}Co teraz podtrzymuje światło</h4>
        <p>${presenceLabel(zone.presence, now)}</p>
        <p class="muted">${SOURCE_LABELS[zone.presence?.source] || zone.presence?.source || "Nieznane źródło"}</p>
        ${zone.presence?.source === "zone" && Array.isArray(zone.presence.sourceIds) ?
          html`<p>Strefy źródłowe: ${zone.presence.sourceIds.join(", ")}</p>` : ""}
        <div class="chips">
          ${list(zone.detectors).map((detector) => html`<span class=${`sensor-chip ${sensorStateClass(detector, detector.active)} ${availability(detector) !== "available" || detector.switchOnAllowed === false ? "sensor-warning" : ""}`}>
            <strong>${this.icon("motion-sensor")}${detector.name || detector.id}</strong>
            ${availability(detector) !== "available" ? html`<span class="warning">Odczyt niepewny</span>` : ""}
            <span class="sensor-state"><strong>Obecność wg algorytmu: ${detector.active === true ? "aktywna" : detector.active === false ? "nieaktywna" : "nie wiadomo"}</strong></span>
            <span class=${detector.switchOnAllowed === false ? "warning" : detector.switchOnAllowed === true ? "success" : "muted"}>${this.icon(detector.switchOnAllowed === false ? "lock-outline" : detector.switchOnAllowed === true ? "check-circle-outline" : "help-circle-outline")}
              Włączanie: ${detector.switchOnAllowed === true ? "dopuszczona" : detector.switchOnAllowed === false ? "niedopuszczona" : "brak danych"}</span>
            ${Array.isArray(detector.blockingGateIds) && detector.blockingGateIds.length ?
              html` · ${gateNames(detector.blockingGateIds, zone.detectorSwitchOnGates, false)}` : ""}
          </span>`)}
          ${list(zone.doors).map((door) => html`<span class=${`badge door-state ${sensorStateClass(door, door.position === "open" ? true : door.position === "closed" ? false : null)}`}>
            ${this.icon(door.position === "open" ? "door-open" : door.position === "closed" ? "door-closed" : "help-circle-outline")}
            <strong class="sensor-state">${door.name || door.id}: ${{ open: "otwarte", closed: "zamknięte" }[door.position] || "pozycja nieznana"}</strong>
            ${availability(door) !== "available" ? " (odczyt niepewny)" : ""}
          </span>`)}
        </div>
      </section>
      ${this.switchOnPresence(zone.switchOnPresence, now)}
      ${expanded ? "" : this.detectorGates(zone, now)}
      <section><h4>${this.icon("shield-alert-outline")}Aktywne ograniczenia</h4>
        ${guards.length ? html`<ul class="warning">${guards.map((guard) => html`<li>${guard}</li>`)}</ul>` :
          html`<p class="muted">${this.icon("check-circle-outline")}Brak zgłoszonych aktywnych ograniczeń.</p>`}
      </section>
      ${this.commandHistory(zone, now)}
      <button type="button" aria-expanded=${String(expanded)} @click=${() => this.toggleZone(zone.id)}>
        ${expanded ? "Ukryj szczegóły" : "Pokaż czujki, drzwi i diagnostykę"}
        <ha-icon icon=${expanded ? "mdi:chevron-up" : "mdi:chevron-down"}></ha-icon>
      </button>
      ${expanded ? this.diagnostics(zone, now) : ""}
          `}
    </article>`;
  }

  renderMini({data,error}) {
    const scrollbar = this.config.scrollbar === true && this.cardScrollbar.touchOnly;
    const limit = this.config.max_height ?? (scrollbar ? 320 : undefined);
    return html`<ha-card class=${this.config.white_background ? "white-background" : ""}>
      <div class="scroll-frame"><div class="mini-zones" role="region" aria-label=${this.config.title}
        ?data-card-scroll=${Boolean(limit)} ?data-custom-scrollbar=${scrollbar} tabindex=${limit ? "0" : nothing} style=${limit ? `--mini-height: ${limit}px` : nothing}>
        ${data?.zones.length ? repeat(data.zones, zone => zone.id, zone => html`
          <automatic-light-zone .hass=${this.hass} .miniEmbedded=${true}
            .config=${{mini:true,zone_id:zone.id,"show-output-names":this.config["show-output-names"]}}>
          </automatic-light-zone>`) : html`<p class="mini-status" role="status">${error || this.diagnosticsFeed.error ||
            (data ? "Brak skonfigurowanych stref." : "Oczekiwanie na dane Automatic Lights…")}</p>`}
      </div>${cardScrollbar(scrollbar)}</div>
    </ha-card>`;
  }

  render() {
    if (!this.config) return html``;
    const result = summaryData(this.diagnosticsFeed.summary);
    if (this.config.mini) return this.renderMini(result);
    const data = result.data;
    const now = Date.now();
    const fresh = data ? freshness(data.at, now, this.config.stale_after_seconds) : null;
    const query = this.search.trim().toLocaleLowerCase("pl");
    const zones = data?.zones.filter((zone) =>
      `${zone.name || ""} ${zone.id}`.toLocaleLowerCase("pl").includes(query) &&
      (this.outputFilter === "all" || (this.outputFilter === "on" ?
        outputReading(zone).on > 0 : outputReading(zone).tone === this.outputFilter))) || [];
    const scrollbar = this.config.scrollbar === true && this.cardScrollbar.touchOnly;
    const limit = this.config.max_height ?? (scrollbar ? 320 : undefined);
    return html`<ha-card class=${this.config.white_background ? "white-background" : ""}>
      <div class="card" style=${limit ? `--card-max-height: ${limit}px` : nothing}>
        <header class="main-header">
          <ha-icon icon="mdi:lightbulb-auto-outline"></ha-icon>
          <h2><button type="button" class="collapse-toggle"
            aria-expanded=${String(!this.cardCollapsed)} aria-label=${`${this.cardCollapsed ? "Rozwiń" : "Zwiń"} ${this.config.title}`}
            @click=${() => this.toggleCard()}>
            <span>${this.config.title}</span>
            ${this.icon(this.cardCollapsed ? "chevron-down" : "chevron-up")}
          </button></h2>
        </header>
        <div class="scroll-frame" ?hidden=${this.cardCollapsed}><div class="card-content" ?hidden=${this.cardCollapsed}
          ?data-card-scroll=${Boolean(limit)} ?data-custom-scrollbar=${scrollbar}
          tabindex=${limit ? "0" : nothing} role=${limit ? "region" : nothing}
          aria-label=${limit ? "Przegląd stref" : nothing}>
        ${!this.hass ? html`<p role="status">Oczekiwanie na Home Assistant…</p>` :
          !data ? html`<p role="status" class="warning">
            ${result.error || this.diagnosticsFeed.error || "Oczekiwanie na dane Automatic Lights…"}
          </p>` : html`
            <section class="global">
              <div class="chips"><strong class=${`badge ${data.enabled ? "success" : ""}`}>${this.icon(data.enabled ? "robot-outline" : "robot-off-outline")}Skrypt ${data.enabled ? "aktywny" : "wyłączony"}</strong>
                <span class="badge">${this.icon("floor-plan")}${data.zones.length} stref</span>
                <span class="badge">${this.icon("lightbulb-on-outline")}${data.zones.filter((zone) => outputReading(zone).on > 0).length} stref ze światłem</span>
                ${data.limited ? nothing : html`<span class="badge">${this.icon("shield-lock-outline")}${data.zones.filter((zone) =>
                  list(zone.detectorSwitchOnGates).some((gate) => gate.valid !== true || gate.requiresNewMotion === true || gate.unlocked !== true)).length} stref z blokadami czujek</span>`}</div>
              ${data.limited ? nothing : html`<p>${data.reason || "Brak globalnego opisu."}</p>
              <p class="muted">Ostatnia istotna publikacja: ${this.date(data.at)}</p>
              <p class=${fresh.warning ? "warning" : "muted"} role=${fresh.warning ? "alert" : "status"}>${fresh.label}</p>
              <p class="muted">Publikacja tylko po zmianie · Brak nowych zapisów może oznaczać stabilny stan, nie awarię.</p>
              <details class="technical"><summary>${this.icon("code-braces")}Diagnostyka publikacji</summary>
                <p class="muted">Wyzwalacz publikacji: ${this.trigger(data.trigger)}</p>
                <p class="muted">Konfiguracja: ${data.configVersion ?? "nieznana"} · Wynik przebiegu: ${data.result ?? "brak"}</p>
              </details>
              ${data.disabled ? html`<details><summary>Globalna encja wyłączająca</summary>${this.reading(data.disabled)}</details>` : ""}`}
            </section>
            <label class="search">Szukaj strefy
              <input type="search" placeholder="Nazwa lub ID strefy" .value=${this.search}
                @input=${(event) => { this.search = event.target.value; this.requestUpdate(); }}>
            </label>
            <div class="output-filters" role="group" aria-label="Filtr stanu światła">
              ${[
                ["all", "Wszystkie", "floor-plan"],
                ["on", "Światło włączone", "lightbulb-on-outline"],
                ["off", "Światło wyłączone", "lightbulb-outline"],
                ["warning", "Stan nieznany", "help-circle-outline"],
              ].map(([value, label, icon]) => html`<button type="button"
                class=${`output-filter ${this.outputFilter === value ? "selected" : ""}`}
                aria-pressed=${String(this.outputFilter === value)}
                @click=${() => { this.outputFilter = value; this.requestUpdate(); }}>
                ${this.icon(icon)}${label}
              </button>`)}
            </div>
            ${zones.map((zone) => this.zoneCard(zone, data, now))}
            ${!zones.length ? html`<p class="muted">${data.zones.length ?
              this.outputFilter === "all" ? "Brak stref pasujących do wyszukiwania." : "Brak stref pasujących do filtrów." :
              "Brak skonfigurowanych stref."}</p>` : ""}
          `}
        ${data?.limited ? nothing : html`<footer>Diagnostyka Node-RED · Sterowanie encjami w Home Assistant · Historia obejmuje tylko ostatnie zdarzenia</footer>`}
        </div>${cardScrollbar(scrollbar)}</div>
      </div>
    </ha-card>`;
  }

  static get styles() {
    return [cardScrollbarStyles,css`
      :host { display: block; color: var(--primary-text-color, #212121); font-variant-numeric: tabular-nums; }
      * { box-sizing: border-box; }
      .white-background {
        --ha-card-background: #fff;
        --card-background-color: #fff;
        --primary-text-color: #212121;
        --secondary-text-color: #666;
        --divider-color: #ddd;
        --secondary-background-color: #f5f5f5;
        --warning-color: #925300;
        --success-color: #226b44;
        --error-color: #b3261e;
      }
      ha-card { display: block; container-type: inline-size; color: var(--primary-text-color, #212121); }
      .card { box-sizing: border-box; max-height: var(--card-max-height, none); padding: 16px; display: flex; flex-direction: column; gap: 14px; }
      .card-content { display: flex; flex-direction: column; gap: 14px; }
      .card-content[tabindex] { min-height: 0; }
      .card-content[tabindex] > * { flex-shrink: 0; }
      .card-content[hidden], .scroll-frame[hidden] { display: none; }
      .main-header { flex-shrink: 0; }
      .main-header h2 { flex: 1; }
      .collapse-toggle { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; min-width: 0; text-align: left; color: inherit; background: transparent; border: 0; padding: 0; min-height: 0; font: inherit; cursor: pointer; }
      .collapse-toggle > ha-icon { color: var(--secondary-text-color, #666); }
      .collapse-toggle:focus-visible { outline: 2px solid var(--primary-color, #03a9f4); outline-offset: 3px; }
      h2, h3, h4, h5, p, dl { margin: 0; }
      h2 { font-size: 1.35rem; }
      h3 { font-size: 1.1rem; }
      h4 { font-size: .9rem; }
      h5 { font-size: .85rem; margin-top: 8px; }
      p, li { font-size: .88rem; line-height: 1.5; }
      ha-icon { --mdc-icon-size: 20px; flex: 0 0 auto; }
      .main-header, .zone-header { display: flex; align-items: center; gap: 10px; }
      .zone-header { justify-content: space-between; flex-wrap: wrap; }
      .zone-header > div { flex: 1; min-width: 120px; }
      .main-header h2, .zone-header h3 { overflow-wrap: anywhere; min-width: 0; }
      .global, .zone { border: 1px solid var(--divider-color, #ddd); border-radius: 10px; padding: 14px; display: flex; flex-direction: column; gap: 12px; min-width: 0; }
      .global { background: var(--secondary-background-color, #f5f5f5); }
      section { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
      .decision { border-left: 3px solid var(--primary-color, #03a9f4); padding-left: 10px; }
      h4, h5 { display: flex; align-items: center; gap: 7px; }
      h4 ha-icon, h5 ha-icon { color: var(--secondary-text-color, #666); }
      .zone { border-radius: 14px; gap: 16px; }
      .zone-title { display: flex; align-items: center; gap: 10px; }
      .zone-title > div { min-width: 0; }
      .zone-icon { display: flex; padding: 10px; border-radius: 12px; background: var(--secondary-background-color, #f5f5f5); }
      .zone-icon ha-icon { --mdc-icon-size: 26px; }
      .decision { background: var(--secondary-background-color, #f5f5f5); padding: 12px; border-radius: 0 8px 8px 0; }
      .gate-header { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
      .gate-header strong { flex: 1; min-width: 100px; }
      .gate { border-left-width: 3px; }
      .gate-success { border-left-color: var(--success-color, #38865b); background: rgba(57, 150, 100, .06); }
      .gate-warning { border-left-color: var(--warning-color, #a66300); background: rgba(225, 160, 40, .07); }
      .gate-error { border-left-color: var(--error-color, #b3261e); background: rgba(210, 60, 50, .07); }
      .gate-timer { display: flex; align-items: center; gap: 6px; font-weight: 600; }
      .gate-reset { display: flex; align-items: center; gap: 6px; padding: 8px; border: 1px dashed var(--divider-color, #ddd); border-radius: 6px; }
      .gate-impact { padding: 8px; border-radius: 6px; background: var(--secondary-background-color, #f5f5f5); }
      .sensor-chip { display: flex; flex: 1 1 210px; flex-direction: column; gap: 5px; padding: 10px; border: 1px solid var(--divider-color, #ddd); border-radius: 8px; font-size: .78rem; min-width: 0; overflow-wrap: anywhere; }
      .sensor-chip strong, .sensor-chip > span { display: flex; align-items: center; gap: 5px; }
      .sensor-chip ha-icon, .gate-impact ha-icon, .badge ha-icon { --mdc-icon-size: 17px; }
      .sensor-warning { border-left: 3px solid var(--warning-color, #a66300); }
      .state-active { background: rgba(57, 150, 100, .12); border-color: var(--success-color, #38865b); }
      .state-active .sensor-state { color: var(--success-color, #38865b); }
      .door-state.state-active { background: rgba(225, 160, 40, .14); border-color: var(--warning-color, #a66300); }
      .door-state.state-active .sensor-state { color: var(--warning-color, #a66300); }
      .state-inactive { background: var(--secondary-background-color, #f5f5f5); }
      .state-inactive .sensor-state { color: var(--secondary-text-color, #666); }
      .state-uncertain { background: rgba(225, 160, 40, .07); border-color: var(--warning-color, #a66300); }
      .state-uncertain .sensor-state { color: var(--warning-color, #a66300); }
      .sensor-state { font-weight: 700; }
      .success { color: var(--success-color, #38865b); }
      .error { color: var(--error-color, #b3261e); }
      .badge.success { background: rgba(57, 150, 100, .1); border-color: rgba(57, 150, 100, .25); }
      .badge.warning { background: rgba(225, 160, 40, .12); border-color: rgba(225, 160, 40, .3); }
      .badge.error { background: rgba(210, 60, 50, .1); border-color: rgba(210, 60, 50, .3); }
      .zone-on { border-top: 3px solid var(--warning-color, #a66300); }
      .zone-warning { border-top: 3px solid var(--error-color, #b3261e); }
      .decision-blocked { border-left-color: var(--warning-color, #a66300); }
      .presence-panel { border: 1px solid var(--divider-color, #ddd); border-radius: 8px; padding: 10px; }
      .presence-allowed { border-left: 3px solid var(--success-color, #38865b); }
      .sun-override { border: 1px solid var(--divider-color, #ddd); border-left: 3px solid var(--warning-color, #a66300); border-radius: 8px; padding: 10px; }
      .sun-override-button { align-self: flex-start; }
      .history { padding-top: 12px; border-top: 1px solid var(--divider-color, #ddd); }
      .technical summary { color: var(--secondary-text-color, #666); font-size: .75rem; }
      .chips { display: flex; flex-wrap: wrap; gap: 6px; }
      .entity-actions { display: flex; flex-wrap: wrap; gap: 6px; }
      .zone-toggle-control { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; }
      .zone-toggle { justify-content: flex-start; font-weight: 600; }
      .zone-enabled { color: #fff; background: var(--success-color, #188038); border-color: var(--success-color, #188038); }
      .zone-disabled { color: #fff; background: var(--error-color, #b3261e); border-color: var(--error-color, #b3261e); }
      .zone-unknown { color: var(--secondary-text-color, #666); }
      .entity-control { display: inline-flex; justify-content: flex-start; align-self: flex-start; color: var(--primary-color, #0277bd); }
      .mini-zones { max-height:var(--mini-height,none); }
      .mini-zones > automatic-light-zone + automatic-light-zone { border-top:1px solid var(--divider-color,#ddd); }
      .mini-status { margin:0; padding:8px; }
      .output-filters { display: flex; flex-wrap: wrap; gap: 6px; }
      .output-filter { justify-content: center; border-radius: 20px; font-size: .78rem; padding: 6px 10px; }
      .output-filter.selected { color: var(--primary-color, #0277bd); border-color: var(--primary-color, #0277bd); background: rgba(3, 169, 244, .1); font-weight: 600; }
      .badge { display: inline-flex; align-items: center; gap: 5px; border: 1px solid var(--divider-color, #ddd); border-radius: 16px; padding: 4px 9px; font-size: .78rem; line-height: 1.4; max-width: 100%; overflow-wrap: anywhere; }
      .on { color: var(--warning-color, #a66300); background: rgba(245, 180, 0, .12); }
      .off, .muted, footer { color: var(--secondary-text-color, #666); }
      .warning { color: var(--warning-color, #a66300); }
      .entity-id { display: block; font-size: .73rem; color: var(--secondary-text-color, #666); overflow-wrap: anywhere; }
      .reading { display: flex; flex-direction: column; gap: 3px; font-size: .82rem; }
      .search { display: flex; flex-direction: column; gap: 6px; font-size: .85rem; }
      input, button { font: inherit; color: var(--primary-text-color, #212121); background: var(--ha-card-background, var(--card-background-color, #fff)); border: 1px solid var(--divider-color, #ccc); border-radius: 6px; padding: 10px; min-height: 42px; }
      input { width: 100%; min-width: 0; }
      button { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; max-width: 100%; text-align: left; overflow-wrap: anywhere; font-size: .85rem; cursor: pointer; }
      button:hover { background: var(--secondary-background-color, #f5f5f5); }
      button:focus-visible, input:focus-visible, summary:focus-visible { outline: 2px solid var(--primary-color, #03a9f4); outline-offset: 2px; }
      .diagnostics { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 290px), 1fr)); gap: 16px; padding-top: 12px; border-top: 1px solid var(--divider-color, #ddd); }
      .device { border: 1px solid var(--divider-color, #ddd); border-radius: 6px; padding: 10px; display: flex; flex-direction: column; gap: 6px; }
      .fact { display: flex; flex-wrap: wrap; gap: 3px 8px; font-size: .8rem; padding: 4px 0; }
      dt { color: var(--secondary-text-color, #666); flex: 1 1 130px; }
      dd { margin: 0; flex: 1 1 130px; }
      code { font-size: .8em; }
      p, dd, strong, li, code { overflow-wrap: anywhere; }
      ul { margin: 0; padding-left: 20px; }
      summary { cursor: pointer; font-size: .85rem; padding: 6px 0; }
      footer { font-size: .72rem; line-height: 1.5; }
      @container (max-width: 450px) {
        .card { padding: 12px; }
        .zone, .global { padding: 10px; }
        .output-filters { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
      }
    `];
  }
}

customElements.define("automatic-lights", AutomaticLights);
window.customCards = window.customCards || [];
window.customCards.push({
  type: "automatic-lights",
  name: "Automatyczne światła",
  description: "Stan stref, decyzje automatu, czujki, drzwi i zmiany zewnętrzne",
});
console.info(`AutomaticLights v${CARD_VERSION} loaded`);
