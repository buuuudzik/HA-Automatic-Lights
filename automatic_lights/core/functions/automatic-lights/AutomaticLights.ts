import type {
  EntityConfig,
  GetConfigIndexed,
  LightColorScheduleEntry,
  ZoneConfigIndexed,
} from "../../types/getConfig";
import type {
  ScheduleEvent,
  StateChangedEvent,
  ScriptCommandEvent,
  ScriptEvent,
} from "../../types/functionNode";
import { dispatchScriptEvent, isRecord, warnUnsupportedCommand } from "../../libs/scriptCommands";
import { getEntityConfig, getZoneEntityConfig } from "../../libs/createConfigGetters";
import {
  getEntityState,
  getEntityLastChanged,
  getEntityNumberValue,
  getEntityStateValue,
  isStateOn,
} from "../../libs/entities";
import {
  isEntityUsedByScript,
  isEntityUsedByScriptZone,
  isScriptEnabled,
  isScriptZoneEnabled,
} from "../../libs/functions";
import { createLogger, isAnyLoggingEnabled } from "../../libs/logging";
import { isSunDown, isSunUp } from "../../libs/sun";
import {
  getLastPresence,
  getDetectorLastPresence,
  hasActiveDetectorNewerThan,
  isAnyDetectorActive,
  isDetectorActive,
} from "../../libs/presence";
import { describeEntity, stateText, timestamp } from "./diagnostics";
import type {
  DecisionCode, DetectorGateDiagnostics, DetectorPresence, DoorDiagnostics, EvaluationTrigger, LastLightCommand,
  LightsSummary, OutputChange, PresenceDiagnostics,
  ZoneStatus, ZoneSummary,
} from "./types";
export type { ZoneStatus, ZoneSummary } from "./types";

export type LightCommand = {
  topic: "command";
  payload: {
    action: `${string}.turn_on` | `${string}.turn_off`;
    data: { entity_id: string } & LightData;
  };
};

export type LightData = {
  hs_color?: [number, number];
  rgb_color?: [number, number, number];
  brightness?: number;
  color_temp_kelvin?: number;
};

const getMaxColorTempKelvin = (attributes: unknown): number | undefined => {
  if (!isRecord(attributes)) return undefined;

  const maxKelvin = Number(attributes.max_color_temp_kelvin);
  if (Number.isInteger(maxKelvin) && maxKelvin > 0) return maxKelvin;

  const minMireds = Number(attributes.min_mireds);
  return Number.isFinite(minMireds) && minMireds > 0
    ? Math.round(1_000_000 / minMireds)
    : undefined;
};

// Kolor/jasność dołączane tylko do komendy "on"; hsv_color to alias hs_color
export const getColorData = (
  output: EntityConfig,
  attributes?: unknown,
): LightData | undefined => {
  const { color } = output;
  if (!color) return undefined;

  const data: LightData = {};
  const colorTempKelvin = color.color_temp_kelvin === "max"
    ? getMaxColorTempKelvin(attributes)
    : color.color_temp_kelvin;
  if (colorTempKelvin !== undefined) {
    data.color_temp_kelvin = colorTempKelvin;
  } else {
    const hs = color.hs_color ?? color.hsv_color;
    if (hs) data.hs_color = hs;
    if (color.rgb_color) data.rgb_color = color.rgb_color;
  }
  if (color.brightness !== undefined) data.brightness = color.brightness;

  return Object.keys(data).length ? data : undefined;
};

// Wartość encji "duration" w strefie jest podawana w sekundach
export const DURATION_UNIT_MS = 1000;

export type StateStore = {
  get: (key: string) => any;
  set: (key: string, value: any) => void;
};

export const createMemoryStore = (): StateStore => {
  const data: Record<string, any> = {};
  return { get: (key) => data[key], set: (key, value) => (data[key] = value) };
};

// Komenda wysłana przez skrypt i oczekująca na potwierdzenie zmianą stanu wyjścia
const PENDING_COMMAND_TTL_MS = 30 * 1000;
const DEFAULT_TEMPORARY_DISABLE_SECONDS = 3600;

export const SUMMARY_KEY = "summary";

type ZoneDecision = {
  commands: LightCommand[];
  status: ZoneStatus;
  code: DecisionCode;
  reason: string;
  shouldBeOn?: boolean;
};

type PendingCommand = { command: "on" | "off"; ts: number; recovery?: boolean };
type OutputColorProfile = {
  data: LightData;
  signature: string;
  brightness?: number;
};
type OutputColorState = {
  lastSent?: { signature: string; brightness?: number; at: number };
  manualOverride?: { brightness?: number; at: number };
};
type PendingColorCommand = { signature: string; data: LightData; ts: number };
type AutomaticOn = { output: string; at: number };
type GateResetState = {
  triggerId: string;
  outputId: string;
  offSince?: number;
  resetForOffSince?: number;
  resetAt?: number;
  requiresNewMotion: boolean;
};

export class AutomaticLights {
  // Powód ostatniego wyniku shouldLightBeOn (do summary)
  private presenceReason = "";
  private trigger: EvaluationTrigger = {
    type: "direct", entityId: null, oldState: null, newState: null,
  };
  private detectorPresence = new Map<string, DetectorPresence>();
  private motionConfirmations = new Map<string, {
    since: number; startedByAt: number; endedAt: number | null; repeated: boolean; allowed: boolean;
  }>();
  private colorSchedules = new WeakMap<LightColorScheduleEntry[], (LightColorScheduleEntry & { minute: number })[]>();

  constructor(
    private config: GetConfigIndexed,
    private now: () => number = Date.now,
    private store: StateStore = createMemoryStore(),
    private isSimulating: (zone: ZoneConfigIndexed) => boolean = () => false,
    private isScheduled: (id: string) => boolean = () => false,
  ) {}

  onInit(): LightCommand[] {
    this.trigger = { type: "init", entityId: null, oldState: null, newState: null };
    this.trackGateResets();
    return this.evaluateAll();
  }

  onScheduleEvent(_event?: ScheduleEvent): LightCommand[] {
    this.trigger = { type: "schedule", entityId: null, oldState: null, newState: null };
    this.trackGateResets();
    return this.evaluateAll();
  }

  onStateChangedEvent(event: StateChangedEvent): LightCommand[] {
    const entityId = event.payload.entity_id;
    const globalLog = this.globalLogger();

    if (!isEntityUsedByScript(entityId, this.config)) return [];
    this.trigger = {
      type: "state_changed",
      entityId,
      oldState: stateText(event.payload.event?.old_state?.state),
      newState: stateText(event.payload.event?.new_state?.state),
    };
    globalLog(`state changed: ${entityId}`, event.payload.event);
    this.trackGateResets(event);
    const recoveries = new Set<string>();
    this.config.zones.forEach((zone) => {
      if (this.trackManualChange(zone, event)) recoveries.add(zone.id);
    });
    const sun = getEntityConfig(this.config, "sunStatus");
    const zones = this.config.zones.filter((zone) =>
      (sun && !Array.isArray(sun) && sun.id === entityId &&
        (this.getZoneSettingValue(zone, "onlyWhenSunUp") || this.getZoneSettingValue(zone, "enableBySun") &&
        (this.usesManualControlWhileSun(zone) || this.getZoneSettingValue(zone, "turnOffAtSunrise")))) ||
      isEntityUsedByScriptZone(entityId, zone) ||
      (zone.presenceFromZones ?? []).some((id) =>
        this.config.zones.find((source) => source.id === id)?.entitiesConfig
          .some((entity) => entity.name === "presenceDetectors" &&
            entity.array?.some((detector) => detector.id === entityId))) ||
      (!!this.store.get(this.key(zone, "sunOverrideOutput")) && !this.getSunOverrideUntil(zone)),
    );
    const doorOpenings = new Map<string, EntityConfig>();
    zones.forEach((zone) => {
      if (
        event.payload.event?.old_state?.state === "off" &&
        event.payload.event?.new_state?.state === "on" &&
        this.zoneEntities(zone, "temporaryDisableResetLamps").some((lamp) => lamp.id === entityId)
      ) {
        this.store.set(this.key(zone, "disabledUntil"), 0);
        this.zoneLogger(zone)(`temporary pause cleared by ${entityId}`);
      }
      const door = this.trackDoorOpening(zone, event);
      if (door) doorOpenings.set(zone.id, door);
    });
    if (!isScriptEnabled(this.config)) {
      globalLog("script disabled -> skip");
      return this.evaluateAll();
    }
    return this.evaluateZones(zones, recoveries, doorOpenings);
  }

  onEvent(event: ScriptEvent): LightCommand[] {
    return dispatchScriptEvent(event, "automatic-lights", {
      schedule: (input) => this.onScheduleEvent(input),
      stateChanged: (input) => this.onStateChangedEvent(input),
      command: (input) => this.onCommandEvent(input),
      ignored: () => [],
    });
  }

  private onCommandEvent(event: ScriptCommandEvent): LightCommand[] {
    if (event.payload.script_name !== undefined &&
        event.payload.script_name !== "automatic-lights") return [];
    const payload = event.payload.payload;
    if (!isRecord(payload) || !("ignore_sun" in payload)) {
      warnUnsupportedCommand("automatic-lights");
      return [];
    }
    const zone = this.config.zones.find((item) => item.id === payload.zone_id);
    const seconds = payload.duration_seconds;
    const until = typeof seconds === "number" ? this.now() + seconds * 1000 : NaN;
    if (!zone || typeof payload.ignore_sun !== "boolean" ||
        typeof seconds !== "number" || !Number.isFinite(seconds) ||
        (payload.ignore_sun ? seconds <= 0 : seconds !== 0) ||
        !Number.isSafeInteger(until) || Math.abs(until) > 8640000000000000) {
      console.warn("[AutomaticLights] Niepoprawna komenda ignore_sun: zone_id, ignore_sun lub duration_seconds");
      return [];
    }
    this.store.set(this.key(zone, "sunOverrideUntil"), payload.ignore_sun ? until : 0);
    this.trigger = { type: "command", entityId: null, oldState: null, newState: null };
    this.trackGateResets();
    return isScriptEnabled(this.config) ? this.evaluateZones([zone]) : this.evaluateAll();
  }

  private globalLogger() {
    return createLogger(isAnyLoggingEnabled(this.config), "AutomaticLights");
  }

  private zoneLogger(zone: ZoneConfigIndexed) {
    const enabled = zone.settings?.logging ?? this.config.settings?.logging;
    return createLogger(enabled, `AutomaticLights:${zone.name}`);
  }

  private evaluateAll(): LightCommand[] {
    if (!isScriptEnabled(this.config)) {
      this.refreshDetectorPresence();
      this.globalLogger()("script disabled -> skip");
      this.saveSummary(
        "script disabled",
        this.config.zones.map((zone) =>
          this.describeZone(zone, {
            commands: [],
            status: "script-disabled",
            code: "script_disabled",
            reason: "skrypt wyłączony (script disabled)",
          }),
        ),
      );
      return [];
    }
    return this.evaluateZones(this.config.zones);
  }

  private evaluateZones(
    zones: ZoneConfigIndexed[],
    recoveries = new Set<string>(),
    doorOpenings = new Map<string, EntityConfig>(),
  ): LightCommand[] {
    this.refreshDetectorPresence();
    const commands: LightCommand[] = [];
    const described = zones.map((zone) => {
      const door = doorOpenings.get(zone.id);
      this.trackMotionConfirmation(zone);
      const decision = this.decideZone(zone, recoveries.has(zone.id), door);
      if (door?.presenceFromZone) {
        const usedAsPresence = decision.code === "door_opened";
        if (usedAsPresence) {
          this.store.set(this.key(zone, "doorOpenedAt"), this.store.get(this.key(zone, `doorOpening.${door.id}`)));
        }
        const key = this.key(zone, `doorEvent.${door.id}`);
        const event: DoorDiagnostics["lastEvent"] = this.store.get(key);
        if (event) this.store.set(key, { ...event, usedAsPresence, reason: decision.reason });
      }
      commands.push(...decision.commands);
      return this.describeZone(zone, decision);
    });
    this.saveSummary(
      commands.length ? `${commands.length} command(s)` : "no commands",
      described,
    );
    return commands;
  }

  evaluateZone(zone: ZoneConfigIndexed): LightCommand[] {
    this.refreshDetectorPresence();
    return this.decideZone(zone).commands;
  }

  // Decyzje pozostają przypisane do ich oceny; snapshot wejść odświeżamy dla wszystkich stref.
  private saveSummary(result: string, updated: ZoneSummary[]) {
    const previous = (this.store.get(SUMMARY_KEY)?.zones ??
      []) as ZoneSummary[];
    const previousById = new Map(previous.map((zone) => [zone.id, zone]));
    const updatedById = new Map(updated.map((zone) => [zone.id, zone]));
    const zones = this.config.zones
      .map((zone) => {
        const updatedZone = updatedById.get(zone.id);
        if (updatedZone) return updatedZone;
        const previous = previousById.get(zone.id);
        const snapshot = this.describeZone(zone, {
          commands: [],
          status: previous?.status ?? "not-evaluated",
          code: previous?.code ?? "not_evaluated",
          reason: previous?.reason ?? "strefa nie została jeszcze oceniona",
          shouldBeOn: previous?.shouldBeOn,
        });
        return {
          ...snapshot,
          at: previous?.at ?? null,
          trigger: previous?.trigger ?? null,
          command: previous?.command,
          evaluatedThisEvent: false,
        };
      });

    const enabled = isScriptEnabled(this.config);
    this.store.set(SUMMARY_KEY, {
      schemaVersion: 1,
      configVersion: this.config.version,
      at: new Date(this.now()).toISOString(),
      result,
      enabled,
      status: enabled ? "enabled" : "disabled",
      reason: enabled ? "skrypt aktywny; warunki sterowania są oceniane osobno dla każdej strefy"
        : "skrypt wyłączony przez encję disabled; brak automatycznych komend",
      trigger: this.trigger,
      disabled: this.describeConfiguredEntity(getEntityConfig(this.config, "disabled")),
      zones,
    } satisfies LightsSummary);
  }

  private describeZone(zone: ZoneConfigIndexed, d: ZoneDecision): ZoneSummary {
    const output = getZoneEntityConfig(zone, "output") as
      EntityConfig | undefined;
    const outputId = output && !Array.isArray(output) ? output.id : undefined;
    const now = this.now();
    const durationEntity = getZoneEntityConfig(zone, "duration");
    const duration = this.getZoneDuration(zone);
    const lastCommand = this.store.get(this.key(zone, "lastCommand")) as LastLightCommand | undefined;
    const outputChanged = outputId ? getEntityLastChanged(outputId) : undefined;
    const pauseUntil = this.getTemporarilyDisabledUntil(zone);
    const gates = this.getDetectorSwitchOnGates(zone);
    const doors = this.zoneEntities(zone, "doorOpeningSensors").map((door): DoorDiagnostics => {
      const entity = describeEntity(door);
      return {
        ...entity,
        position: entity.state === (door.inversed ? "on" : "off") ? "closed"
          : entity.state === (door.inversed ? "off" : "on") ? "open" : "unknown",
        lastOpeningAt: timestamp(this.store.get(this.key(zone, `doorOpening.${door.id}`))),
        lastEvent: this.store.get(this.key(zone, `doorEvent.${door.id}`)) ?? null,
      };
    });
    return {
      id: zone.id,
      name: zone.name,
      status: d.status,
      code: d.code,
      reason: d.reason,
      output: outputId,
      outputState: outputId ? getEntityStateValue(outputId) : undefined,
      shouldBeOn: d.shouldBeOn,
      command: d.commands.length
        ? d.commands[0].payload.action.endsWith(".turn_on") ? "on" : "off"
        : undefined,
      at: timestamp(now),
      trigger: this.trigger,
      snapshotAt: new Date(now).toISOString(),
      evaluatedThisEvent: true,
      enabled: isScriptZoneEnabled(zone),
      automationEnabled: isScriptEnabled(this.config) && isScriptZoneEnabled(zone) && !this.isManualDuration(zone, duration) && !this.isSimulating(zone),
      outputDetails: this.describeConfiguredEntity(output),
      outputs: this.outputs(zone).map((output) => ({
        ...describeEntity(output),
        outputMode: this.getOutputMode(output),
        turnOffWhen: output.turnOffWhen ?? null,
        lastCommand: this.store.get(this.outputKey(zone, output, "lastCommand")) ?? null,
        lastOutputChange: this.store.get(this.outputKey(zone, output, "lastOutputChange")) ?? null,
        colorControl: (() => {
          const colorState = this.store.get(this.outputKey(zone, output, "colorState")) as
            OutputColorState | undefined;
          return {
            lastSentAt: timestamp(colorState?.lastSent?.at),
            lastSentBrightness: colorState?.lastSent?.brightness ?? null,
            manuallyOverridden: !!colorState?.manualOverride,
            overrideThresholdBrightness: colorState?.manualOverride?.brightness ?? null,
          };
        })(),
      })),
      detectorPresence: this.getDetectorPresence(zone),
      presenceFromZones: zone.presenceFromZones ?? [],
      lastCommand: lastCommand ? {
        ...lastCommand,
        confirmation: lastCommand.confirmedAt ? "confirmed"
          : now - Date.parse(lastCommand.at) <= PENDING_COMMAND_TTL_MS ? "pending" : "expired",
      } : null,
      lastOutputChange: this.store.get(this.key(zone, "lastOutputChange")) ?? null,
      duration: {
        seconds: duration ?? null,
        source: durationEntity && !Array.isArray(durationEntity) &&
          getEntityNumberValue(durationEntity.id) !== undefined ? "entity"
          : typeof zone.settings?.duration === "number" ? "zone_setting"
            : typeof this.config.settings?.duration === "number" ? "global_setting" : "missing",
        entity: this.describeConfiguredEntity(durationEntity),
      },
      settings: {
        onlyOff: !!this.getZoneSettingValue(zone, "onlyOff"),
        enableBySun: !!this.getZoneSettingValue(zone, "enableBySun"),
        onlyWhenSunUp: !!this.getZoneSettingValue(zone, "onlyWhenSunUp"),
        manualControlWhileSun: this.usesManualControlWhileSun(zone),
        turnOffAtSunrise: !!this.getZoneSettingValue(zone, "enableBySun") &&
          !!this.getZoneSettingValue(zone, "turnOffAtSunrise"),
        canSwitchOnWhenUnlocked: !!this.getZoneSettingValue(zone, "canSwitchOnWhenUnlocked"),
        requireDoorOpeningAfterManualOff: !!this.getZoneSettingValue(zone, "requireDoorOpeningAfterManualOff"),
        treatManualSwitchOnAsPresenceTrigger: !!this.getZoneSettingValue(zone, "treatManualSwitchOnAsPresenceTrigger"),
        temporaryDisableSeconds: this.getTemporaryDisableMs(zone) / 1000,
        quickOffProtectionSeconds: this.getZoneSettingValue(zone, "ignoreManualOffAfterAutomaticOnSeconds") ?? 0,
      },
      presence: this.getPresenceDiagnostics(zone),
      switchOnPresence: this.getPresenceDiagnostics(zone, this.switchOnDetectors(zone, gates)),
      detectorSwitchOnGates: gates,
      detectors: this.zoneEntities(zone, "presenceDetectors").map((detector) => {
        const active = isDetectorActive(detector, now);
        const entity = describeEntity(detector);
        const blockingGateIds = gates.filter(
          (gate) => !gate.unlocked && gate.detectorIds.includes(detector.id),
        ).map((gate) => gate.id);
        return {
          ...entity,
          active,
          delaySeconds: detector.duration ?? 0,
          staleSeconds: detector.staleSeconds ?? null,
          switchOnAllowed: detector.canSwitchOn !== false && blockingGateIds.length === 0,
          blockingGateIds,
          lastPresenceAt: timestamp(getDetectorLastPresence(detector, now)),
          newerThanOutput: active && outputChanged !== undefined &&
            (getEntityLastChanged(detector.id) ?? -Infinity) > outputChanged,
          reason: entity.availability !== "available"
            ? `stan ${entity.availability}; obecna logika interpretuje czujkę jako ${active ? "aktywną" : "nieaktywną"}${detector.inversed ? " (odwrócona polaryzacja)" : ""}`
            : active ? `czujka aktywna${detector.inversed ? " (odwrócona polaryzacja)" : ""}; podtrzymuje obecność`
              : `czujka nieaktywna; ostatnia obecność = last_changed minus ${detector.duration ?? 0} s opóźnienia`,
        };
      }),
      doors,
      guards: {
        disabled: this.describeConfiguredEntity(getZoneEntityConfig(zone, "disabled")),
        sun: this.describeConfiguredEntity(getEntityConfig(this.config, "sunStatus")),
        sunBlocksSwitchOn: !this.canSwitchOn(zone),
        sunOverrideUntil: timestamp(this.getSunOverrideUntil(zone)),
        changeBlockers: this.zoneEntities(zone, "blockingChangingStateLamps").map((lamp) => ({
          ...describeEntity(lamp), blocking: isStateOn(getEntityStateValue(lamp.id)),
        })),
        switchOnBlockers: this.zoneEntities(zone, "blockingSwitchingOnLamps").map((lamp) => ({
          ...describeEntity(lamp), blocking: isStateOn(getEntityStateValue(lamp.id)),
        })),
        manualOffUntilDoorOpened: !!this.getZoneSettingValue(zone, "requireDoorOpeningAfterManualOff") &&
          this.store.get(this.key(zone, "manualOffUntilDoorOpened")) === true,
        allDoorsClosed: this.areAllDoorsClosed(zone),
        pausedUntil: pauseUntil > now ? timestamp(pauseUntil) : null,
        pauseRemainingSeconds: Math.max(0, Math.ceil((pauseUntil - now) / 1000)),
        manualOnAt: timestamp(this.getManualOnPresence(zone)),
        doorOpenedAt: timestamp(this.getDoorOpeningPresence(zone)),
        durationUnlockAvailable: !!output && !Array.isArray(output) && this.isUnlockedAfter(zone, output),
      },
    };
  }

  private describeConfiguredEntity(entity: EntityConfig | EntityConfig[] | undefined) {
    return entity && !Array.isArray(entity) ? describeEntity(entity) : null;
  }

  private zoneEntities(zone: ZoneConfigIndexed, name: string): EntityConfig[] {
    return (getZoneEntityConfig(zone, name) || []) as EntityConfig[];
  }

  private outputs(zone: ZoneConfigIndexed): EntityConfig[] {
    const output = getZoneEntityConfig(zone, "output");
    return !output ? [] : Array.isArray(output) ? output : [output];
  }

  private refreshDetectorPresence() {
    const now = this.now();
    this.detectorPresence.clear();
    for (const zone of this.config.zones) {
      const detectors = this.zoneEntities(zone, "presenceDetectors");
      const available = detectors.filter((detector) =>
        describeEntity(detector).availability === "available",
      );
      const lastPresenceAt = getLastPresence(detectors, now);
      const presence: DetectorPresence = {
        active: isAnyDetectorActive(detectors, now),
        known: detectors.length > 0 && available.length === detectors.length &&
          lastPresenceAt !== undefined && Number.isFinite(lastPresenceAt),
        lastPresenceAt: lastPresenceAt !== undefined && Number.isFinite(lastPresenceAt)
          ? lastPresenceAt : null,
      };
      this.detectorPresence.set(zone.id, presence);
      this.store.set(this.key(zone, "detectorPresence"), presence);
    }
  }

  private getDetectorPresence(zone: ZoneConfigIndexed): DetectorPresence {
    return this.detectorPresence.get(zone.id) ??
      { active: false, known: false, lastPresenceAt: null };
  }

  private referencedPresence(zone: ZoneConfigIndexed) {
    return (zone.presenceFromZones ?? []).map((id) => ({
      id,
      presence: this.detectorPresence.get(id),
    }));
  }

  private trackMotionConfirmation(zone: ZoneConfigIndexed) {
    const now = this.now();
    const outputs = this.outputs(zone);
    if (!outputs.some(output => output.motionConfirmation)) return;
    const detectors = this.switchOnDetectors(zone,this.getDetectorSwitchOnGates(zone));
    const known = this.zoneEntities(zone,"presenceDetectors").filter(detector =>
      describeEntity(detector).availability === "available");
    const isActive = (detector: EntityConfig) => isDetectorActive(detector,now);
    for (const output of outputs) {
      const rule = output.motionConfirmation;
      if (!rule) continue;
      const key = this.key(zone,`motionConfirmation.${output.id}`);
      if (isStateOn(getEntityStateValue(output.id))) {
        this.motionConfirmations.delete(key);
        continue;
      }
      const starters = known.filter(detector => detectors.includes(detector) &&
        (!rule.detectorId || detector.id === rule.detectorId));
      const starting = starters.filter(isActive);
      const holding = rule.holdDetectorIds === "all" ? known :
        known.filter(detector => starters.includes(detector) || rule.holdDetectorIds?.includes(detector.id));
      let session = this.motionConfirmations.get(key);
      if (session?.endedAt != null && now-session.endedAt > Math.max(rule.repeatSeconds,rule.gapSeconds)*1000) {
        this.motionConfirmations.delete(key);
        session = undefined;
      }
      if (!session) {
        if (!starting.length) continue;
        session = {since:now,startedByAt:Math.max(...starting.map(detector=>getEntityLastChanged(detector.id) ?? -Infinity)),
          endedAt:null,repeated:false,allowed:false};
        this.motionConfirmations.set(key,session);
      }
      if (!holding.length) {
        this.motionConfirmations.delete(key);
        continue;
      }
      if (!holding.some(isActive)) {
        session.endedAt ??= now;
        session.allowed = false;
        continue;
      }
      if (session.endedAt !== null) {
        const gap = now-session.endedAt;
        if (gap > rule.gapSeconds*1000) {
          session.since = now;
          session.repeated = rule.repeatSeconds > 0 && gap <= rule.repeatSeconds*1000;
        }
        session.endedAt = null;
      }
      session.allowed = session.repeated || now-session.since >= rule.continuousSeconds*1000;
    }
  }

  private motionConfirmed(zone: ZoneConfigIndexed, output: EntityConfig) {
    return !output.motionConfirmation ||
      this.motionConfirmations.get(this.key(zone,`motionConfirmation.${output.id}`))?.allowed === true;
  }

  private decideZone(zone: ZoneConfigIndexed, recoverOff = false, door?: EntityConfig): ZoneDecision {
    const zlog = this.zoneLogger(zone);
    const skip = (
      status: ZoneStatus,
      reason: string,
      code: DecisionCode,
      shouldBeOn?: boolean,
    ): ZoneDecision => ({ commands: [], status, code, reason, shouldBeOn });

    if (this.isSimulating(zone)) return skip("paused", "symulacja obecności steruje oświetleniem", "presence_simulation");

    if (!this.usesManualControlWhileSun(zone) || isSunDown(this.config)) {
      this.store.set(this.key(zone, "manualControlWhileSun"), false);
    }

    if (!isScriptZoneEnabled(zone)) {
      const disabled = getZoneEntityConfig(zone, "disabled");
      const output = getZoneEntityConfig(zone, "output");
      const disabledTransition = disabled && !Array.isArray(disabled) &&
        this.trigger.type === "state_changed" && this.trigger.entityId === disabled.id &&
        this.trigger.oldState === (disabled.inversed ? "on" : "off") &&
        this.trigger.newState === (disabled.inversed ? "off" : "on");
      if (disabledTransition && Array.isArray(output) &&
          !this.isManualDuration(zone) &&
          !this.getOnLamp(zone, "blockingChangingStateLamps") &&
          !this.getOnLamp(zone, "blockingSwitchingOnLamps")) {
        const commands = this.outputs(zone).flatMap((item) => {
          const automaticOn = this.store.get(this.outputKey(zone, item, "automaticOn")) as
            AutomaticOn | undefined;
          if (automaticOn?.output !== item.id || getEntityStateValue(item.id) !== "on") return [];
          return this.sendCommand(zone, item, false, "zone_disabled_off",
            `zlecam wyłączenie ${item.id}: wyłączono automat strefy; oczekuję na zmianę stanu wyjścia`).commands;
        });
        if (commands.length) {
          return {
            commands,
            status: "command",
            code: "zone_disabled_off",
            reason: `wyłączono automat strefy; zlecono wyłączenie ${commands.length} wyjść`,
            shouldBeOn: false,
          };
        }
      }
      const automaticOn = (this.store.get(this.key(zone, "automaticOutputOn")) ??
        this.store.get(this.key(zone, "automaticOn"))) as AutomaticOn | undefined;
      const shouldTurnOff = disabledTransition && !this.isManualDuration(zone) &&
        output && !Array.isArray(output) && automaticOn?.output === output.id &&
        getEntityStateValue(output.id) === "on" &&
        !this.getOnLamp(zone, "blockingChangingStateLamps") &&
        !this.getOnLamp(zone, "blockingSwitchingOnLamps");
      this.store.set(this.key(zone, "automaticOutputOn"), undefined);
      this.store.set(this.key(zone, "automaticOn"), undefined);
      const pending = this.store.get(this.key(zone, "pending")) as PendingCommand | undefined;
      if (pending?.command === "on") this.store.set(this.key(zone, "pending"), undefined);
      if (shouldTurnOff && output && !Array.isArray(output)) {
        return this.sendCommand(zone, output, false, "zone_disabled_off",
          `zlecam wyłączenie ${output.id}: wyłączono automat strefy; oczekuję na zmianę stanu wyjścia`);
      }
      if (Array.isArray(output)) {
        for (const item of output) {
          this.store.set(this.outputKey(zone, item, "automaticOn"), undefined);
          this.store.set(this.outputKey(zone, item, "pending"), undefined);
        }
      }
      zlog("zone disabled -> skip");
      return skip("disabled", "strefa wyłączona przez encję disabled", "zone_disabled");
    }

    if (this.isManualDuration(zone)) {
      zlog("duration is 0 -> automation off, manual control allowed");
      return skip(
        "automation-off",
        "duration = 0: automat wyłączony, sterowanie ręczne",
        "duration_zero",
      );
    }

    const unknownSources = this.referencedPresence(zone).filter((source) => !source.presence?.known);
    if (unknownSources.length) {
      const reason = `nie steruję: brak wiarygodnej obecności w ${unknownSources.map((source) => source.id).join(", ")}`;
      console.warn(`[AutomaticLights:${zone.name}] ${reason}`);
      return skip("blocked", reason, "presence_unknown");
    }

    if (Array.isArray(getZoneEntityConfig(zone, "output"))) {
      return this.decideMultipleOutputs(zone, recoverOff, door);
    }

    const output = getZoneEntityConfig(zone, "output") as
      EntityConfig | undefined;
    if (!output || Array.isArray(output)) {
      zlog("no valid 'output' entity configured -> skip");
      return skip("no-output", "brak poprawnej encji 'output'", "no_output");
    }

    const testOutput = this.store.get(this.key(zone, "sunOverrideOutput")) === output.id;
    if (testOutput && getEntityStateValue(output.id) === "off") {
      this.store.set(this.key(zone, "sunOverrideOutput"), undefined);
    }
    const testEndedOff = testOutput && getEntityStateValue(output.id) !== "off" &&
      !this.getSunOverrideUntil(zone) &&
      !this.canSwitchOn(zone);
    if (this.usesManualControlWhileSun(zone) && isSunUp(this.config) &&
        this.store.get(this.key(zone, "manualControlWhileSun")) === true) {
      return skip(
        "automation-off",
        "ręczne sterowanie w dzień: automat wróci po zachodzie słońca",
        "manual_control_while_sun",
      );
    }

    const presenceActive = this.evaluatePresence(zone);
    const sunriseOff = !this.getSunOverrideUntil(zone) &&
      !!this.getZoneSettingValue(zone, "enableBySun") && !this.getZoneSettingValue(zone, "onlyWhenSunUp") &&
      !!this.getZoneSettingValue(zone, "turnOffAtSunrise") && isSunUp(this.config);
    const doorOpened = !!door;
    const shouldBeOn = !testEndedOff && !sunriseOff && (recoverOff || doorOpened || presenceActive);
    let presence = recoverOff
      ? "przywracam przypadkowe wyłączenie po automatycznym włączeniu"
      : door?.presenceFromZone ? `otwarcie drzwi przy obecności w ${door.presenceFromZone}`
        : doorOpened ? "otwarcie drzwi" : this.presenceReason;
    if (sunriseOff) presence = "słońce nad horyzontem: wyłączanie po wschodzie";
    if (testEndedOff) presence = "koniec testu: słońce blokuje światło włączone podczas testu";
    const outputState = getEntityStateValue(output.id);
    const isOn = isStateOn(outputState);
    const outputMode = this.getOutputMode(output);
    const linkedOutputIsOff = !!output.turnOffWhen &&
      getEntityStateValue(output.turnOffWhen) === "off";
    if (outputMode === "only_off" && linkedOutputIsOff && isOn) {
      return this.sendCommand(zone, output, false, "presence_expired",
        `zlecam wyłączenie ${output.id}: ${output.turnOffWhen} jest wyłączone`);
    }
    if (outputMode === "only_off" && shouldBeOn) {
      return skip("only-off", `outputMode only_off: nie włączam ${output.id} (${presence})`,
        "only_off", true);
    }
    if (outputMode === "only_on" && !shouldBeOn) {
      return skip("in-sync", `outputMode only_on: nie wyłączam ${output.id}`,
        "in_sync", false);
    }
    zlog(
      `output ${output.id}=${outputState} (on=${isOn}), shouldBeOn=${shouldBeOn}`,
    );

    const colorProfile = shouldBeOn
      ? isOn
        ? this.getColorProfileToApply(zone, output)
        : this.getScheduledColorProfile(output)
      : undefined;
    if (shouldBeOn === isOn && !colorProfile) {
      zlog("no change needed");
      return skip(
        "in-sync",
        outputState === "on" || outputState === "off"
          ? `światło ${isOn ? "włączone" : "wyłączone"} zgodnie z oczekiwaniem (${presence})`
          : `brak komendy: stan wyjścia ${stateText(outputState) ?? "nieznany"} jest interpretowany przez automat jako ${isOn ? "on" : "off"}; brak potwierdzenia fizycznego stanu światła (${presence})`,
        "in_sync",
        shouldBeOn,
      );
    }

    const triggeredByDoor = this.trigger.type === "state_changed" &&
      this.zoneEntities(zone, "doorOpeningSensors").some(
        (door) => door.id === this.trigger.entityId,
      );
    if (shouldBeOn && triggeredByDoor && !doorOpened && !recoverOff) {
      zlog("door event without an opening -> never switching on");
      return skip(
        "blocked",
        "zdarzenie drzwi bez otwarcia: nie włączam światła; zamknięcie, zmiana atrybutów i odzyskanie dostępności nie są intencją włączenia",
        "door_event_without_opening",
        shouldBeOn,
      );
    }

    if (
      shouldBeOn &&
      this.getZoneSettingValue(zone, "requireDoorOpeningAfterManualOff") &&
      this.store.get(this.key(zone, "manualOffUntilDoorOpened")) === true
    ) {
      zlog("manual off with closed doors -> waiting for a door opening");
      return skip(
        "manual-off",
        "ręczne wyłączenie przy zamkniętych drzwiach: czekam na ich otwarcie",
        "closed_door_manual_off",
        shouldBeOn,
      );
    }

    if (shouldBeOn && this.getZoneSettingValue(zone, "onlyOff")) {
      zlog("onlyOff -> never switching on, only off");
      return skip(
        "only-off",
        `onlyOff: automat tylko wyłącza, nie włącza światła (${presence})`,
        "only_off",
        shouldBeOn,
      );
    }

    zlog(
      "blockingChangingStateLamps:",
      this.describeLamps(zone, "blockingChangingStateLamps"),
    );
    const changeBlocker = this.getOnLamp(zone, "blockingChangingStateLamps");
    if (changeBlocker) {
      zlog(`state change blocked by lamp ${changeBlocker.id} being on`);
      return skip(
        "blocked",
        `zmiana zablokowana: lampa ${changeBlocker.id} jest włączona (${presence})`,
        "change_blocker",
        shouldBeOn,
      );
    }

    if (shouldBeOn) {
      const switchOnBlocker = this.getOnLamp(zone, "blockingSwitchingOnLamps");
      if (switchOnBlocker) {
        zlog(`switching on blocked by lamp ${switchOnBlocker.id} being on`);
        return skip(
          "blocked",
          `włączenie zablokowane: lampa ${switchOnBlocker.id} jest włączona`,
          "switch_on_blocker",
          shouldBeOn,
        );
      }
    }

    if (shouldBeOn) {
      const until = this.getTemporarilyDisabledUntil(zone);
      if (until > this.now()) {
        zlog(
          `temporarily disabled after manual off, ${Math.round((until - this.now()) / 1000)}s left -> keep off`,
        );
        return skip(
          "paused",
          `ręczne wyłączenie: automat wstrzymany do ${new Date(until).toISOString()} (${Math.round((until - this.now()) / 1000)}s)`,
          "manual_off_pause",
          shouldBeOn,
        );
      }
    }

    if (shouldBeOn && (!isOn || !this.getZoneSettingValue(zone, "onlyWhenSunUp")) && !this.canSwitchOn(zone)) {
      return skip(
        "blocked",
        this.sunBlockReason(zone),
        this.getZoneSettingValue(zone, "onlyWhenSunUp") ? "sun_down" : "sun_up",
        shouldBeOn,
      );
    }

    if (shouldBeOn && !isOn && !recoverOff && !doorOpened) {
      const gates = this.getDetectorSwitchOnGates(zone);
      const switchOnPresence = this.getPresenceDiagnostics(zone, this.switchOnDetectors(zone, gates));
      if (!switchOnPresence.shouldBeOn && output.motionConfirmation?.holdDetectorIds === undefined) {
        const blocked = gates.filter((gate) => !gate.unlocked);
        zlog("detectors cannot switch on:", blocked);
        return skip(
          "blocked",
          this.switchOnBlockReason(blocked),
          "detector_switch_on_gate",
          shouldBeOn,
        );
      }
      if (switchOnPresence.shouldBeOn) presence = switchOnPresence.reason;
    }

    if (shouldBeOn && !isOn && !this.motionConfirmed(zone,output)) {
      return skip("blocked","motion_confirmation","czekam na potwierdzenie ruchu",shouldBeOn);
    }

    if (shouldBeOn && !isOn && !recoverOff && !doorOpened && this.isManuallyOff(zone, output)) {
      if (this.isUnlockedAfter(zone, output)) {
        zlog(
          "duration changed after manual off, canSwitchOnWhenUnlocked -> allow",
        );
      } else {
        zlog(
          "output was switched off manually after last presence signal -> keep off",
        );
        return skip(
          "manual-off",
          "wyłączone ręcznie po ostatniej obecności: czekam na nową obecność",
          "manual_off_waiting_for_presence",
          shouldBeOn,
        );
      }
    }

    if (shouldBeOn && this.getSunOverrideUntil(zone) &&
        this.getZoneSettingValue(zone, "enableBySun") && isSunUp(this.config)) {
      this.store.set(this.key(zone, "sunOverrideOutput"), output.id);
    }
    const code: DecisionCode = testEndedOff ? "sun_override_ended" : sunriseOff ? "sunrise_off" : recoverOff ? "quick_off_recovery"
      : doorOpened ? "door_opened"
        : shouldBeOn ? !isOn && this.isManuallyOff(zone, output) && this.isUnlockedAfter(zone, output)
          ? "duration_unlocked" : "presence_on"
          : this.getPresenceDiagnostics(zone).lastPresenceAt ? "presence_expired" : "presence_unknown";
    const reason = `zlecam ${shouldBeOn ? "włączenie" : "wyłączenie"} ${output.id}: ${presence}${code === "duration_unlocked" ? "; zmiana duration odblokowała włączenie" : ""}; oczekuję na zmianę stanu wyjścia`;
    return this.sendCommand(zone, output, shouldBeOn, code, reason, recoverOff, colorProfile);
  }

  private sendCommand(
    zone: ZoneConfigIndexed,
    output: EntityConfig,
    shouldBeOn: boolean,
    code: DecisionCode,
    reason: string,
    recoverOff = false,
    colorProfile?: OutputColorProfile,
  ): ZoneDecision {
    if (this.isScheduled(output.id)) {
      return {commands: [], status: "paused", code: "output_schedule", reason: "harmonogram steruje tym wyjściem"};
    }
    const colorData = shouldBeOn
      ? colorProfile?.data ?? getColorData(output, getEntityState(output.id)?.attributes)
      : undefined;
    if (shouldBeOn && output.color?.color_temp_kelvin === "max" &&
        colorData?.color_temp_kelvin === undefined) {
      console.warn(`[AutomaticLights] Nie można odczytać maksymalnej temperatury bieli dla ${output.id}`);
    }
    this.zoneLogger(zone)(`sending command: ${shouldBeOn ? "on" : "off"}`, colorData ?? "");
    const outputWasOn = isStateOn(getEntityStateValue(output.id));
    if (shouldBeOn !== outputWasOn) {
      this.store.set(this.outputKey(zone, output, "pending"), {
        command: shouldBeOn ? "on" : "off",
        ts: this.now(),
        ...(recoverOff ? { recovery: true } : {}),
      } satisfies PendingCommand);
    } else {
      this.store.set(this.outputKey(zone, output, "pending"), undefined);
    }
    this.store.set(this.outputKey(zone, output, "lastCommand"), {
      output: output.id,
      command: shouldBeOn ? "on" : "off",
      at: new Date(this.now()).toISOString(),
      code,
      reason,
      trigger: this.trigger,
      confirmedAt: null,
    } satisfies LastLightCommand);
    if (colorProfile) {
      const previous = this.store.get(this.outputKey(zone, output, "colorState")) as
        OutputColorState | undefined;
      this.store.set(this.outputKey(zone, output, "colorPending"), {
        signature: colorProfile.signature,
        data: colorProfile.data,
        ts: this.now(),
      });
      this.store.set(this.outputKey(zone, output, "colorState"), {
        lastSent: {
          signature: colorProfile.signature,
          brightness: colorProfile.brightness,
          at: this.now(),
        },
        ...(outputWasOn && previous?.manualOverride &&
          (colorProfile.brightness === undefined ||
            previous.manualOverride.brightness === undefined ||
            colorProfile.brightness <= previous.manualOverride.brightness)
          ? { manualOverride: previous.manualOverride }
          : {}),
      } satisfies OutputColorState);
    }
    return {
      status: "command",
      code,
      reason,
      shouldBeOn,
      commands: [
        {
          topic: "command",
          payload: {
            action: `${output.id.split(".")[0]}.${shouldBeOn ? "turn_on" : "turn_off"}`,
            data: {
              entity_id: output.id,
              ...(shouldBeOn && colorData ? colorData : {}),
            },
          },
        },
      ],
    };
  }

  private getScheduledColorProfile(
    output: EntityConfig,
  ): OutputColorProfile | undefined {
    const schedule = output.colorSchedule;
    if (!schedule?.length) return undefined;
    let ordered = this.colorSchedules.get(schedule);
    if (!ordered) {
      ordered = [];
      for (const entry of schedule) {
        const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(entry.from);
        if (!match) {
          console.warn(`[AutomaticLights] Niepoprawna godzina colorSchedule (${output.id}): ${entry.from}`);
          continue;
        }
        ordered.push({ ...entry, minute: Number(match[1]) * 60 + Number(match[2]) });
      }
      ordered.sort((a, b) => a.minute - b.minute).reverse();
      this.colorSchedules.set(schedule, ordered);
    }
    if (!ordered.length) return undefined;
    const date = new Date(this.now());
    const currentMinute = date.getHours() * 60 + date.getMinutes();
    const selected = ordered.find((entry) => entry.minute <= currentMinute) ?? ordered[0];
    const color = { ...output.color, ...selected.color };
    const data = getColorData({ ...output, color }, getEntityState(output.id)?.attributes);
    if (!data) return undefined;
    return {
      data,
      signature: JSON.stringify(data),
      brightness: data.brightness,
    };
  }

  private getColorProfileToApply(
    zone: ZoneConfigIndexed,
    output: EntityConfig,
  ): OutputColorProfile | undefined {
    const profile = this.getScheduledColorProfile(output);
    if (!profile) return undefined;
    const key = this.outputKey(zone, output, "colorState");
    const state = this.store.get(key) as OutputColorState | undefined;
    if (state?.lastSent?.signature === profile.signature) return undefined;
    if (state?.manualOverride) {
      const threshold = state.manualOverride.brightness;
      if (threshold === undefined || profile.brightness === undefined ||
          profile.brightness <= threshold) {
        return undefined;
      }
    }
    return profile;
  }

  private trackOutputColorChange(
    zone: ZoneConfigIndexed,
    output: EntityConfig,
    event: StateChangedEvent,
  ) {
    if (!output.colorSchedule?.length) return;
    const oldState = event.payload.event?.old_state;
    const newState = event.payload.event?.new_state;
    const oldOn = isStateOn(oldState?.state);
    const newOn = isStateOn(newState?.state);
    const colorAttributes = ["brightness", "hs_color", "rgb_color", "color_temp_kelvin", "color_mode"];
    const colorChanged = oldOn && newOn && colorAttributes.some((attribute) =>
      JSON.stringify(oldState?.attributes?.[attribute]) !==
      JSON.stringify(newState?.attributes?.[attribute]),
    );
    const stateKey = this.outputKey(zone, output, "colorState");
    const state = this.store.get(stateKey) as OutputColorState | undefined;
    const pending = this.store.get(this.outputKey(zone, output, "colorPending")) as
      PendingColorCommand | undefined;
    const pendingCommand = this.store.get(this.outputKey(zone, output, "pending")) as
      PendingCommand | undefined;
    const command = newOn ? "on" : "off";
    const causedByStateCommand = oldOn !== newOn && pendingCommand?.command === command &&
      this.now() >= pendingCommand.ts &&
      this.now() - pendingCommand.ts <= PENDING_COMMAND_TTL_MS;
    const pendingMatchesAttributes = !!pending && Object.entries(pending.data).every(
      ([attribute, value]) => JSON.stringify(newState?.attributes?.[attribute]) ===
        JSON.stringify(value),
    );
    const causedByScript = colorChanged && pendingMatchesAttributes &&
      this.now() >= pending!.ts && this.now() - pending!.ts <= PENDING_COMMAND_TTL_MS;

    if (colorChanged) {
      this.store.set(this.outputKey(zone, output, "lastOutputChange"), {
        at: new Date(this.now()).toISOString(),
        oldState: stateText(oldState?.state),
        newState: stateText(newState?.state),
        source: causedByScript ? "script" : "external",
      } satisfies OutputChange);
      if (causedByScript) {
        const commandKey = this.outputKey(zone, output, "lastCommand");
        const lastCommand = this.store.get(commandKey) as LastLightCommand | undefined;
        if (lastCommand) {
          this.store.set(commandKey, {
            ...lastCommand,
            confirmedAt: new Date(this.now()).toISOString(),
          });
        }
        this.store.set(this.outputKey(zone, output, "colorPending"), undefined);
      } else if (state?.lastSent) {
        const currentProfile = this.getScheduledColorProfile(output);
        this.store.set(stateKey, {
          ...state,
          manualOverride: state.manualOverride ?? {
            brightness: currentProfile?.brightness ?? state.lastSent.brightness,
            at: this.now(),
          },
        } satisfies OutputColorState);
      }
      this.store.set(this.outputKey(zone, output, "colorPending"), undefined);
    }
    if (oldOn !== newOn) {
      this.store.set(stateKey, newOn && causedByStateCommand ? state : undefined);
      this.store.set(this.outputKey(zone, output, "colorPending"), undefined);
    }
  }

  private decideMultipleOutputs(
    zone: ZoneConfigIndexed,
    recoverOff = false,
    door?: EntityConfig,
  ): ZoneDecision {
    const skip = (status: ZoneStatus, code: DecisionCode, reason: string,
      shouldBeOn?: boolean): ZoneDecision => ({ commands: [], status, code, reason, shouldBeOn });
    const outputs = this.outputs(zone);
    if (!outputs.length) return skip("no-output", "no_output", "pusta lista output");
    const presence = this.getPresenceDiagnostics(zone);
    const linkedOffOutputs = outputs.filter((output) =>
      this.getOutputMode(output) === "only_off" &&
      !!output.turnOffWhen &&
      getEntityStateValue(output.turnOffWhen) === "off" &&
      isStateOn(getEntityStateValue(output.id)),
    );
    if (linkedOffOutputs.length) {
      return {
        commands: linkedOffOutputs.flatMap((output) =>
          this.sendCommand(zone, output, false, "presence_expired",
            `zlecam wyłączenie ${output.id}: ${output.turnOffWhen} jest wyłączone`).commands,
        ),
        shouldBeOn: presence.shouldBeOn,
        status: "command",
        code: "presence_expired",
        reason: `zlecam wyłączenie wyjść powiązanych z wyłączonym światłem`,
      };
    }
    if (this.getZoneSettingValue(zone, "onlyOff")) {
      if (presence.shouldBeOn) {
        return skip("only-off", "only_off", `onlyOff: nie gaszę (${presence.reason})`, true);
      }
      const blocker = this.getOnLamp(zone, "blockingChangingStateLamps");
      if (blocker) return skip("blocked", "change_blocker", `zmiana zablokowana: ${blocker.id}`, false);
      const commands: LightCommand[] = [];
      for (const output of outputs) {
        if (this.getOutputMode(output) === "only_on") continue;
        if (getEntityStateValue(output.id) !== "on") continue;
        commands.push(...this.sendCommand(zone, output, false, "presence_expired",
          `zlecam wyłączenie ${output.id}: ${presence.reason}`).commands);
      }
      return {
        commands,
        shouldBeOn: false,
        status: commands.length ? "command" : "in-sync",
        code: commands.length ? "presence_expired" : "in_sync",
        reason: commands.length ? `zlecam wyłączenie ${commands.length} wyjść: ${presence.reason}`
          : "brak włączonych wyjść do wyłączenia",
      };
    }

    if (this.usesManualControlWhileSun(zone) && isSunUp(this.config) &&
        this.store.get(this.key(zone, "manualControlWhileSun")) === true) {
      return skip("automation-off", "manual_control_while_sun",
        "ręczne sterowanie w dzień: automat wróci po zachodzie");
    }
    const activePresence = this.evaluatePresence(zone);
    const sunriseOff = !this.getSunOverrideUntil(zone) &&
      !!this.getZoneSettingValue(zone, "enableBySun") && !this.getZoneSettingValue(zone, "onlyWhenSunUp") &&
      !!this.getZoneSettingValue(zone, "turnOffAtSunrise") && isSunUp(this.config);
    const shouldBeOn = !sunriseOff && (recoverOff || !!door || activePresence);
    const blocker = this.getOnLamp(zone, "blockingChangingStateLamps");
    if (blocker) return skip("blocked", "change_blocker",
      `zmiana zablokowana: ${blocker.id}`, shouldBeOn);
    const replacedOutputs = outputs.filter(output => this.linkedOutputIsOn(output) &&
      isStateOn(getEntityStateValue(output.id)));
    if (replacedOutputs.length) {
      return {
        commands: replacedOutputs.flatMap(output => this.sendCommand(zone,output,false,"linked_output_on",
          `zlecam wyłączenie ${output.id}: ${output.turnOffWhenOn} jest włączone`).commands),
        shouldBeOn,
        status:"command",
        code:"linked_output_on",
        reason:"zlecam wyłączenie lamp zastąpionych przez włączone światło",
      };
    }
    let detectorBlockReason: string | undefined;
    if (shouldBeOn) {
      const switchOnBlocker = this.getOnLamp(zone, "blockingSwitchingOnLamps");
      if (switchOnBlocker) return skip("blocked", "switch_on_blocker",
        `włączenie zablokowane: ${switchOnBlocker.id}`, true);
      if (this.getTemporarilyDisabledUntil(zone) > this.now()) {
        return skip("paused", "manual_off_pause",
          `ręczne wyłączenie: automat wstrzymany do ${new Date(this.getTemporarilyDisabledUntil(zone)).toISOString()}`, true);
      }
      if (!this.canSwitchOn(zone) && (!this.getZoneSettingValue(zone, "onlyWhenSunUp") ||
          outputs.some(output => this.getOutputMode(output) !== "only_off" && getEntityStateValue(output.id) !== "on"))) {
        return skip("blocked", this.getZoneSettingValue(zone, "onlyWhenSunUp") ? "sun_down" : "sun_up",
          this.sunBlockReason(zone), true);
      }
      const gates = this.getDetectorSwitchOnGates(zone);
      const switchOnPresence = this.getPresenceDiagnostics(zone, this.switchOnDetectors(zone, gates));
      if (!recoverOff && !door && !switchOnPresence.shouldBeOn) {
        const blocked = gates.filter((gate) => !gate.unlocked);
        detectorBlockReason = this.switchOnBlockReason(blocked);
      }
    }

    const commands: LightCommand[] = [];
    const outputReasons: string[] = [];
    let blockedOutput = false;
    let waitingForMotion = false;
    for (const output of outputs) {
      const state = getEntityStateValue(output.id);
      const isOn = isStateOn(state);
      const mode = this.getOutputMode(output);
      const linkedOutputIsOff = !!output.turnOffWhen &&
        getEntityStateValue(output.turnOffWhen) === "off";
      const outputShouldBeOn = shouldBeOn && mode !== "only_off" && !this.linkedOutputIsOn(output);
      const outputShouldBeOff = mode !== "only_on" &&
        (!shouldBeOn || mode === "only_off" && linkedOutputIsOff);
      if (outputShouldBeOn && !isOn && detectorBlockReason && output.motionConfirmation?.holdDetectorIds === undefined) {
        blockedOutput = true;
        continue;
      }
      if (outputShouldBeOn && !isOn && !this.motionConfirmed(zone,output)) {
        waitingForMotion = true;
        continue;
      }
      if (outputShouldBeOn && !isOn && !recoverOff && !door && mode === "auto" &&
          this.isManuallyOff(zone, output) &&
          !this.isUnlockedAfter(zone, output)) continue;
      if (outputShouldBeOn && isOn) {
        const profile = this.getColorProfileToApply(zone, output);
        if (profile) {
          commands.push(...this.sendCommand(zone, output, true, "presence_on",
            `aktualizuję profil ${output.id} (${presence.reason})`, false, profile).commands);
          outputReasons.push(output.id);
        }
      } else if (outputShouldBeOn && !isOn) {
        const profile = this.getScheduledColorProfile(output);
        commands.push(...this.sendCommand(zone, output, true, "presence_on",
          `zlecam włączenie ${output.id}: ${presence.reason}`, false, profile).commands);
        outputReasons.push(output.id);
      } else if (outputShouldBeOff && isOn) {
        const code: DecisionCode = sunriseOff ? "sunrise_off" : "presence_expired";
        commands.push(...this.sendCommand(zone, output, false, code,
          `zlecam wyłączenie ${output.id}: ${linkedOutputIsOff && mode === "only_off"
            ? `${output.turnOffWhen} jest wyłączone`
            : sunriseOff ? "słońce nad horyzontem" : presence.reason}`).commands);
        outputReasons.push(output.id);
      }
    }
    if (!commands.length && blockedOutput && detectorBlockReason) {
      return skip("blocked", "detector_switch_on_gate", detectorBlockReason, true);
    }
    if (!commands.length && waitingForMotion) {
      return skip("blocked","motion_confirmation","czekam na potwierdzenie ruchu",true);
    }
    const commandCode: DecisionCode = sunriseOff ? "sunrise_off" : shouldBeOn ? "presence_on" : "presence_expired";
    return {
      commands,
      shouldBeOn,
      status: commands.length ? "command" : "in-sync",
      code: commands.length ? commandCode : "in_sync",
      reason: commands.length
        ? `wysłano ${commands.length} komend dla: ${outputReasons.join(", ")}`
        : shouldBeOn ? `wyjścia zgodne z obecnością (${presence.reason})`
          : "brak włączonych wyjść do wyłączenia",
    };
  }

  private linkedOutputIsOn(output: EntityConfig) {
    return output.turnOffWhenOn && this.getOutputMode(output) !== "only_on" &&
      getEntityStateValue(output.turnOffWhenOn) === "on";
  }

  private getOutputMode(output: EntityConfig): "auto" | "only_on" | "only_off" {
    return output.outputMode === "only_on" || output.outputMode === "only_off"
      ? output.outputMode : "auto";
  }

  // Gdy słońce jest nad horyzontem (jasno) blokuje włączanie, gdy enableBySun=true (strefa nadpisuje globalne)
  canSwitchOn(zone: ZoneConfigIndexed): boolean {
    if (this.getZoneSettingValue(zone, "onlyWhenSunUp")) return isSunUp(this.config);
    const enableBySun = this.getZoneSettingValue(zone, "enableBySun");
    return !(enableBySun && isSunUp(this.config) && !this.getSunOverrideUntil(zone));
  }

  private sunBlockReason(zone: ZoneConfigIndexed): string {
    return this.getZoneSettingValue(zone, "onlyWhenSunUp")
      ? "włączenie działa tylko w dzień: brak potwierdzenia, że słońce jest nad horyzontem"
      : "włączenie zablokowane przez słońce (enableBySun, słońce nad horyzontem)";
  }

  private getSunOverrideUntil(zone: ZoneConfigIndexed): number | undefined {
    const until: unknown = this.store.get(this.key(zone, "sunOverrideUntil"));
    return typeof until === "number" && Number.isFinite(until) && until > this.now()
      ? until : undefined;
  }

  /**
   * Wyłączenie podczas blokady lamp nie jest intencją zatrzymania automatu.
   * W pozostałych przypadkach czekamy na nowszy sygnał obecności.
   */
  private isManuallyOff(zone: ZoneConfigIndexed, output: EntityConfig) {
    const outputChanged = getEntityLastChanged(output.id);
    if (outputChanged === undefined) return false;

    const blockedOff = this.store.get(this.key(zone, "blockedManualOff")) as
      { output: string; changedAt: number } | undefined;
    if (blockedOff?.output === output.id && blockedOff.changedAt === outputChanged) return false;

    const detectors = this.switchOnDetectors(zone, this.getDetectorSwitchOnGates(zone));
    const doorOpenedAt = this.getDoorOpeningPresence(zone);
    const startedByAt = output.motionConfirmation?.holdDetectorIds !== undefined
      ? this.motionConfirmations.get(this.key(zone,`motionConfirmation.${output.id}`))?.startedByAt
      : undefined;
    if (startedByAt !== undefined && startedByAt > outputChanged) return false;
    return !hasActiveDetectorNewerThan(detectors, outputChanged, this.now()) &&
      !(doorOpenedAt !== undefined && doorOpenedAt > outputChanged);
  }

  private maxTimestamp(a?: number, b?: number) {
    return a === undefined ? b : b === undefined ? a : Math.max(a, b);
  }

  // Ręczne włączenie traktowane jako sygnał obecności (bez duration czujki)
  private clearManualDuration(zone: ZoneConfigIndexed) {
    if (this.store.get(this.key(zone, "manualDuration")) === undefined) return;
    this.store.set(this.key(zone, "manualDuration"), undefined);
    this.store.set(this.key(zone, "manualOnAt"), 0);
  }

  private manualSeconds(zone: ZoneConfigIndexed) {
    const key = isSunUp(this.config) ? "manualDaySeconds" : isSunDown(this.config) ? "manualNightSeconds" : null;
    return key ? this.getZoneSettingValue(zone, key) : undefined;
  }

  private recordManualOn(zone: ZoneConfigIndexed) {
    const seconds = this.manualSeconds(zone);
    this.store.set(this.key(zone, "manualDuration"), seconds);
    this.store.set(this.key(zone, "manualOnAt"), this.now());
  }

  private getManualOnPresence(zone: ZoneConfigIndexed): number | undefined {
    if (this.store.get(this.key(zone, "manualDuration")) === undefined &&
        !this.getZoneSettingValue(zone, "treatManualSwitchOnAsPresenceTrigger"))
      return undefined;
    const ts = Number(this.store.get(this.key(zone, "manualOnAt")));
    return ts || undefined;
  }

  private getDoorOpeningPresence(zone: ZoneConfigIndexed): number | undefined {
    const value = this.store.get(this.key(zone, "doorOpenedAt"));
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
  }

  private trackDoorOpening(zone: ZoneConfigIndexed, event: StateChangedEvent): EntityConfig | undefined {
    const door = this.zoneEntities(zone, "doorOpeningSensors").find((item) => item.id === event.payload.entity_id);
    if (!door) return undefined;
    const oldState = event.payload.event?.old_state?.state;
    const newState = event.payload.event?.new_state?.state;
    const closed = door.inversed ? "on" : "off";
    const open = door.inversed ? "off" : "on";
    const openingDetected = oldState === closed && newState === open;
    const disabledReason = !isScriptEnabled(this.config) ? "skrypt wyłączony"
      : !isScriptZoneEnabled(zone) ? "strefa wyłączona"
        : this.isManualDuration(zone) ? "duration = 0 (tryb ręczny)" : null;
    const directionBlocker = openingDetected && !disabledReason && door.presenceFromZone
      ? this.getDoorDirectionBlocker(zone, door.presenceFromZone) : null;
    const blockedBy = disabledReason ?? directionBlocker;
    const usedAsPresence = openingDetected && blockedBy === null && !door.presenceFromZone;
    if (door.presenceFromZone) {
      const holdKey = this.key(zone, `directionalDoorOpen.${door.id}`);
      if (newState !== open) this.store.set(holdKey, undefined);
      else if (openingDetected) this.store.set(holdKey, blockedBy === null);
    }
    this.store.set(this.key(zone, `doorEvent.${door.id}`), {
      at: new Date(this.now()).toISOString(),
      oldState: stateText(oldState),
      newState: stateText(newState),
      openingDetected,
      usedAsPresence,
      reason: openingDetected
        ? usedAsPresence ? "otwarcie drzwi: nowy sygnał obecności i intencja włączenia"
          : blockedBy ? `otwarcie drzwi bez sygnału obecności: ${blockedBy}`
            : "otwarcie drzwi z obecnością w strefie źródłowej: sprawdzam reguły włączenia"
        : oldState === open && newState === closed ? "zamknięcie drzwi: nie jest nową obecnością"
          : oldState === newState && oldState !== undefined ? "brak zmiany stanu: nie jest nową obecnością"
            : "brak potwierdzonego przejścia zamknięte → otwarte: nie jest nową obecnością",
    } satisfies NonNullable<DoorDiagnostics["lastEvent"]>);
    if (openingDetected) {
      this.store.set(this.key(zone, `doorOpening.${door.id}`), this.now());
    }
    if (oldState === undefined || newState === undefined) {
      console.warn(`[AutomaticLights:${zone.name}] Brak old_state lub new_state w zdarzeniu drzwi ${door.id}; nie można wykryć otwarcia`);
      return undefined;
    }
    if (!openingDetected || !isScriptEnabled(this.config)) return undefined;
    if (door.presenceFromZone) return blockedBy === null ? door : undefined;
    this.store.set(this.key(zone, "manualOffUntilDoorOpened"), false);
    if (disabledReason !== null) return undefined;

    this.store.set(this.key(zone, "doorOpenedAt"), this.now());
    this.store.set(this.key(zone, "disabledUntil"), 0);
    this.zoneLogger(zone)("door opened -> pause cleared, treated as presence and intent to switch on");
    return door;
  }

  private getDoorDirectionBlocker(zone: ZoneConfigIndexed, sourceId: string): string | null {
    const source = this.config.zones.find((item) => item.id === sourceId && item.id !== zone.id);
    if (!source) {
      console.warn(`[AutomaticLights:${zone.name}] Nieprawidłowa strefa źródłowa kontaktronu: ${sourceId}`);
      return "brak poprawnej strefy źródłowej";
    }

    const now = this.now();
    const hasActivePresence = (item: ZoneConfigIndexed) => this.zoneEntities(item, "presenceDetectors")
      .some((detector) => describeEntity(detector).availability === "available" && isDetectorActive(detector, now));
    if (!hasActivePresence(source)) return `brak aktywnej obecności w ${sourceId}`;
    if (hasActivePresence(zone)) return "aktywna obecność w strefie docelowej";
    const output = getZoneEntityConfig(zone, "output");
    if (!output || Array.isArray(output) || getEntityStateValue(output.id) !== "off") {
      return "brak potwierdzenia, że światło docelowe jest wyłączone";
    }
    return null;
  }

  private key(zone: ZoneConfigIndexed, name: string) {
    return `automaticLights.${zone.id}.${name}`;
  }

  private outputKey(zone: ZoneConfigIndexed, output: EntityConfig, name: string) {
    return this.key(zone, Array.isArray(getZoneEntityConfig(zone, "output"))
      ? `output.${output.id}.${name}` : name);
  }

  // forceTemporarilyDisabled: true = 1 godzina, liczba = czas w sekundach
  private getTemporaryDisableMs(zone: ZoneConfigIndexed): number {
    const value = this.getZoneSettingValue(zone, "forceTemporarilyDisabled");
    if (!value) return 0;
    const seconds =
      typeof value === "number" ? value : DEFAULT_TEMPORARY_DISABLE_SECONDS;
    return seconds * 1000;
  }

  private getTemporarilyDisabledUntil(zone: ZoneConfigIndexed): number {
    return Number(this.store.get(this.key(zone, "disabledUntil"))) || 0;
  }

  private usesManualControlWhileSun(zone: ZoneConfigIndexed): boolean {
    return !!this.getZoneSettingValue(zone, "enableBySun") && !this.getZoneSettingValue(zone, "onlyWhenSunUp") &&
      !!this.getZoneSettingValue(zone, "manualControlWhileSun");
  }

  /**
   * Zmiana wyjścia, której nie wywołał skrypt, to akcja użytkownika:
   * ręczne wyłączenie wstrzymuje automat, ręczne włączenie znosi wstrzymanie.
   */
  private trackManualChange(zone: ZoneConfigIndexed, event: StateChangedEvent): boolean {
    if (this.isSimulating(zone) || this.isScheduled(event.payload.entity_id)) return false;
    if (Array.isArray(getZoneEntityConfig(zone, "output"))) {
      const output = this.outputs(zone).find((item) => item.id === event.payload.entity_id);
      if (!output) return false;
      this.trackOutputColorChange(zone, output, event);
      const oldOn = isStateOn(event.payload.event?.old_state?.state);
      const newOn = isStateOn(event.payload.event?.new_state?.state);
      if (oldOn === newOn) return false;
      const pendingKey = this.outputKey(zone, output, "pending");
      const pending = this.store.get(pendingKey) as PendingCommand | undefined;
      const command = newOn ? "on" : "off";
      const causedByScript = pending?.command === command &&
        this.now() >= pending.ts && this.now() - pending.ts <= PENDING_COMMAND_TTL_MS;
      this.store.set(this.outputKey(zone, output, "lastOutputChange"), {
        at: new Date(this.now()).toISOString(),
        oldState: this.trigger.oldState,
        newState: this.trigger.newState,
        source: causedByScript ? "script" : "external",
      } satisfies OutputChange);
      this.store.set(pendingKey, undefined);
      const commandKey = this.outputKey(zone, output, "lastCommand");
      const lastCommand = this.store.get(commandKey) as LastLightCommand | undefined;
      if (causedByScript && lastCommand) {
        this.store.set(commandKey, { ...lastCommand, confirmedAt: new Date(this.now()).toISOString() });
      }
      this.store.set(this.outputKey(zone, output, "automaticOn"), causedByScript && newOn
        ? { output: output.id, at: this.now() } satisfies AutomaticOn
        : undefined);
      if (!newOn && this.outputs(zone).every(item => !isStateOn(getEntityStateValue(item.id)))) {
        this.clearManualDuration(zone);
      }
      if (!causedByScript && newOn && this.getZoneSettingValue(zone, "onlyOff") &&
          this.manualSeconds(zone) !== undefined) this.recordManualOn(zone);
      if (!causedByScript && !this.getZoneSettingValue(zone, "onlyOff") &&
          this.getOutputMode(output) === "auto") {
        if (newOn) {
          this.store.set(this.key(zone, "disabledUntil"), 0);
          this.store.set(this.key(zone, "manualOffUntilDoorOpened"), false);
          this.recordManualOn(zone);
        } else {
          const disableMs = this.getTemporaryDisableMs(zone);
          if (disableMs) this.store.set(this.key(zone, "disabledUntil"), this.now() + disableMs);
        }
      }
      return false;
    }
    const output = getZoneEntityConfig(zone, "output") as
      EntityConfig | undefined;
    if (!output || Array.isArray(output)) return false;
    if (event.payload.entity_id !== output.id) return false;

    this.trackOutputColorChange(zone, output, event);
    const oldOn = isStateOn(event.payload.event?.old_state?.state);
    const newOn = isStateOn(event.payload.event?.new_state?.state);
    if (oldOn === newOn) return false;

    const command = newOn ? "on" : "off";
    const pending = this.store.get(this.key(zone, "pending")) as
      PendingCommand | undefined;
    const causedByScript =
      !!pending &&
      pending.command === command &&
      this.now() >= pending.ts &&
      this.now() - pending.ts <= PENDING_COMMAND_TTL_MS;

    this.store.set(this.key(zone, "lastOutputChange"), {
      at: new Date(this.now()).toISOString(),
      oldState: stateText(event.payload.event?.old_state?.state),
      newState: stateText(event.payload.event?.new_state?.state),
      source: causedByScript ? "script" : "external",
    } satisfies OutputChange);
    this.store.set(this.key(zone, "pending"), undefined);
    this.store.set(this.key(zone, "blockedManualOff"), undefined);
    if (!newOn) this.clearManualDuration(zone);
    if (causedByScript) {
      if (!newOn) this.store.set(this.key(zone, "sunOverrideOutput"), undefined);
      const lastCommand = this.store.get(this.key(zone, "lastCommand")) as LastLightCommand | undefined;
      if (lastCommand && lastCommand.output === output.id && lastCommand.command === command) {
        this.store.set(this.key(zone, "lastCommand"), {
          ...lastCommand, confirmedAt: new Date(this.now()).toISOString(),
        } satisfies LastLightCommand);
      }
      this.store.set(this.key(zone, "automaticOn"), newOn && !pending.recovery
        ? { output: output.id, at: this.now() } satisfies AutomaticOn
        : undefined);
      this.store.set(this.key(zone, "automaticOutputOn"), newOn
        ? { output: output.id, at: this.now() } satisfies AutomaticOn
        : undefined);
      return false;
    }

    if (this.getOutputMode(output) !== "auto") return false;

    if (!newOn && (this.getOnLamp(zone, "blockingChangingStateLamps") ||
        this.getOnLamp(zone, "blockingSwitchingOnLamps"))) {
      const eventChanged = event.payload.event?.new_state?.last_changed;
      const changedAt = eventChanged ? Date.parse(eventChanged) : getEntityLastChanged(output.id);
      if (changedAt !== undefined && Number.isFinite(changedAt)) {
        this.store.set(this.key(zone, "blockedManualOff"), { output: output.id, changedAt });
      }
    }

    const automaticOn = this.store.get(this.key(zone, "automaticOn")) as AutomaticOn | undefined;
    this.store.set(this.key(zone, "sunOverrideOutput"), undefined);
    this.store.set(this.key(zone, "automaticOn"), undefined);
    this.store.set(this.key(zone, "automaticOutputOn"), undefined);
    if (this.usesManualControlWhileSun(zone) && isSunUp(this.config) &&
        event.payload.event?.old_state?.state === (newOn ? "off" : "on") &&
        event.payload.event?.new_state?.state === (newOn ? "on" : "off")) {
      if (newOn) this.store.set(this.key(zone, "manualControlWhileSun"), true);
      this.store.set(this.key(zone, "disabledUntil"), 0);
      this.store.set(this.key(zone, "manualOnAt"), 0);
      this.store.set(this.key(zone, "manualOffUntilDoorOpened"), false);
      this.zoneLogger(zone)("daytime manual change -> no manual-off pause");
      return false;
    }
    const lockUntilDoorOpened =
      !newOn &&
      !!this.getZoneSettingValue(zone, "requireDoorOpeningAfterManualOff") &&
      this.areAllDoorsClosed(zone);
    const windowSeconds = this.getZoneSettingValue(zone, "ignoreManualOffAfterAutomaticOnSeconds");
    const elapsed = automaticOn ? this.now() - automaticOn.at : -1;
    if (!lockUntilDoorOpened && !newOn && automaticOn?.output === output.id &&
        typeof windowSeconds === "number" && Number.isFinite(windowSeconds) &&
        windowSeconds > 0 && elapsed >= 0 && elapsed <= windowSeconds * 1000 &&
        isScriptEnabled(this.config) && isScriptZoneEnabled(zone) &&
        !this.isManualDuration(zone)) {
      this.zoneLogger(zone)("manual off shortly after automatic on -> restore once");
      return true;
    }

    if (newOn) this.recordManualOn(zone);
    else this.store.set(this.key(zone, "manualOnAt"), 0);

    const zlog = this.zoneLogger(zone);
    if (!newOn) {
      if (this.getZoneSettingValue(zone, "requireDoorOpeningAfterManualOff")) {
        this.store.set(this.key(zone, "manualOffUntilDoorOpened"), lockUntilDoorOpened);
      }
      const ms = this.getTemporaryDisableMs(zone);
      if (!ms) return false;
      const hasLampDependencies =
        this.zoneEntities(zone, "blockingChangingStateLamps").length > 0 ||
        this.zoneEntities(zone, "blockingSwitchingOnLamps").length > 0;
      if (hasLampDependencies &&
          (automaticOn?.output !== output.id ||
            this.getOnLamp(zone, "blockingChangingStateLamps") ||
            this.getOnLamp(zone, "blockingSwitchingOnLamps"))) {
        zlog("manual off outside unblocked automatic control -> no pause");
        return false;
      }
      this.store.set(this.key(zone, "disabledUntil"), this.now() + ms);
      zlog(`manual off detected -> automation paused for ${ms / 1000}s`);
    } else {
      this.store.set(this.key(zone, "manualOffUntilDoorOpened"), false);
      // Ręczne włączenie zawsze znosi wstrzymanie z forceTemporarilyDisabled
      this.store.set(this.key(zone, "disabledUntil"), 0);
      zlog(
        this.getManualOnPresence(zone)
          ? "manual on detected -> pause cleared, treated as presence signal"
          : "manual on detected -> pause cleared",
      );
    }
    return false;
  }

  private areAllDoorsClosed(zone: ZoneConfigIndexed): boolean {
    const doors = (getZoneEntityConfig(zone, "doorOpeningSensors") ||
      []) as EntityConfig[];
    return doors.length > 0 && doors.every((door) => {
      const state = getEntityStateValue(door.id);
      return state === (door.inversed ? "on" : "off");
    });
  }

  private getZoneSettingValue(zone: ZoneConfigIndexed, name: string) {
    return zone.settings?.[name] ?? this.config.settings?.[name];
  }

  private describeLamps(zone: ZoneConfigIndexed, name: string) {
    const lamps = (getZoneEntityConfig(zone, name) || []) as EntityConfig[];
    return lamps.map((lamp) => `${lamp.id}=${getEntityStateValue(lamp.id)}`);
  }

  // Pierwsza włączona lampa z listy encji o podanej nazwie
  private getOnLamp(zone: ZoneConfigIndexed, name: string) {
    const lamps = (getZoneEntityConfig(zone, name) || []) as EntityConfig[];
    return lamps.find((lamp) => isStateOn(getEntityStateValue(lamp.id)));
  }

  // Odblokowanie: encja duration zmieniła się (np. z 0 na >0) po zmianie stanu wyjścia
  private isUnlockedAfter(zone: ZoneConfigIndexed, output: EntityConfig) {
    if (!this.getZoneSettingValue(zone, "canSwitchOnWhenUnlocked"))
      return false;

    const durationConfig = getZoneEntityConfig(zone, "duration") as
      EntityConfig | undefined;
    if (!durationConfig) return false;

    const durationChanged = getEntityLastChanged(durationConfig.id);
    const outputChanged = getEntityLastChanged(output.id);
    return (
      durationChanged !== undefined &&
      outputChanged !== undefined &&
      durationChanged > outputChanged
    );
  }

  private isManualDuration(zone: ZoneConfigIndexed, duration = this.getZoneDuration(zone)) {
    return duration === 0 && !getZoneEntityConfig(zone, "disabled");
  }

  // Kolejność: encja "duration" (gdy ma wartość liczbową) > zone.settings.duration > settings.duration
  private getZoneDuration(zone: ZoneConfigIndexed): number | undefined {
    const durationConfig = getZoneEntityConfig(zone, "duration") as
      | EntityConfig
      | undefined;
    const fromEntity = durationConfig
      ? getEntityNumberValue(durationConfig.id)
      : undefined;
    if (fromEntity !== undefined) return fromEntity;

    const fixed = zone.settings?.duration ?? this.config.settings?.duration;
    return typeof fixed === "number" ? fixed : undefined;
  }

  shouldLightBeOn(zone: ZoneConfigIndexed): boolean {
    this.refreshDetectorPresence();
    return this.evaluatePresence(zone);
  }

  private evaluatePresence(zone: ZoneConfigIndexed): boolean {
    const presence = this.getPresenceDiagnostics(zone);
    this.presenceReason = presence.reason;
    this.zoneLogger(zone)(presence.reason);
    return presence.shouldBeOn;
  }

  private getDetectorSwitchOnGates(zone: ZoneConfigIndexed): DetectorGateDiagnostics[] {
    const detectors = this.zoneEntities(zone, "presenceDetectors");
    const now = this.now();
    return (zone.detectorSwitchOnGates ?? []).map((gate) => {
      const trigger = detectors.find((detector) => detector.id === gate.triggerId);
      const valid = !!trigger && trigger.staleSeconds === undefined &&
        Number.isFinite(gate.unlockSeconds) && gate.unlockSeconds > 0 &&
        (gate.resetAfterOutputOffSeconds === undefined ||
          Number.isFinite(gate.resetAfterOutputOffSeconds) && gate.resetAfterOutputOffSeconds > 0) &&
        !!gate.id && !!gate.name && gate.detectorIds.length > 0 &&
        gate.detectorIds.every((id) => id !== gate.triggerId && detectors.some((d) => d.id === id));
      const reading = trigger ? describeEntity(trigger) : null;
      const knownState = reading?.availability === "available" &&
        (reading.state === "on" || reading.state === "off");
      const active = valid && !!trigger && knownState && isDetectorActive(trigger, now);
      const changed = trigger ? getEntityLastChanged(trigger.id) : undefined;
      const lastMotion = active ? now : knownState && changed !== undefined &&
        Number.isFinite(changed) && changed <= now ? changed : undefined;
      const until = lastMotion === undefined ? undefined : lastMotion + gate.unlockSeconds * 1000;
      const reset = this.store.get(this.key(zone, `gateReset.${gate.id}`)) as GateResetState | undefined;
      const requiresNewMotion = gate.resetAfterOutputOffSeconds !== undefined &&
        reset?.requiresNewMotion === true;
      const resetDue = gate.resetAfterOutputOffSeconds !== undefined && reset?.offSince !== undefined
        ? reset.offSince + gate.resetAfterOutputOffSeconds * 1000 : undefined;
      const unlocked = valid && !requiresNewMotion && (active || (until !== undefined && now < until));
      const reason = !valid ? "nieprawidłowa konfiguracja blokady; włączanie chronionymi czujkami zablokowane"
        : requiresNewMotion ? `reset po ${gate.resetAfterOutputOffSeconds} s wyłączonego wyjścia; wymagany nowy ruch ${gate.triggerId} (przejście brak ruchu → ruch)`
          : !knownState ? "brak wiarygodnego stanu czujki odblokowującej"
          : active ? `ruch aktywny w ${gate.triggerId}; odliczanie rozpocznie się po ustaniu ruchu`
            : until === undefined ? "brak poprawnego czasu ustania ruchu"
              : unlocked ? `odblokowane do ${timestamp(until)} po ustaniu ruchu w ${gate.triggerId}`
                : `minęło ${gate.unlockSeconds} s od ustania ruchu w ${gate.triggerId}`;
      if (!valid) console.warn(`[AutomaticLights:${zone.name}] ${gate.id}: ${reason}`);
      return {
        ...gate,
        resetAfterOutputOffSeconds: gate.resetAfterOutputOffSeconds ?? null,
        outputOffSince: timestamp(reset?.offSince),
        resetDueAt: timestamp(resetDue),
        resetRemainingSeconds: resetDue === undefined ? null : Math.max(0, Math.ceil((resetDue - now) / 1000)),
        resetAt: timestamp(reset?.resetAt),
        requiresNewMotion,
        valid,
        unlocked,
        triggerActive: !!active,
        trigger: reading,
        lastMotionAt: timestamp(lastMotion),
        unlockedUntil: requiresNewMotion || active ? null : timestamp(until),
        remainingSeconds: requiresNewMotion ? 0 : active || until === undefined ? null
          : Math.max(0, Math.ceil((until - now) / 1000)),
        reason,
      };
    });
  }

  private trackGateResets(event?: StateChangedEvent) {
    const now = this.now();
    for (const zone of this.config.zones) {
      const output = getZoneEntityConfig(zone, "output");
      if (!output || Array.isArray(output)) continue;
      for (const gate of zone.detectorSwitchOnGates ?? []) {
        const seconds = gate.resetAfterOutputOffSeconds;
        if (seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) continue;
        const key = this.key(zone, `gateReset.${gate.id}`);
        const previous = this.store.get(key) as GateResetState | undefined;
        const reset: GateResetState = previous?.triggerId === gate.triggerId && previous.outputId === output.id
          ? { ...previous } : { triggerId: gate.triggerId, outputId: output.id, requiresNewMotion: false };
        const outputState = getEntityStateValue(output.id);
        const changed = getEntityLastChanged(output.id);
        const oldOutput = event?.payload.entity_id === output.id ? event.payload.event?.old_state : undefined;
        const oldOffSince = oldOutput?.state === "off" && oldOutput.last_changed
          ? Date.parse(oldOutput.last_changed) : undefined;
        if (oldOffSince !== undefined && Number.isFinite(oldOffSince) && oldOffSince <= now) {
          reset.offSince = oldOffSince;
        }
        if (outputState === "off" && changed !== undefined && Number.isFinite(changed) && changed <= now) {
          reset.offSince = changed;
        }
        const due = reset.offSince === undefined ? undefined : reset.offSince + seconds * 1000;
        // Uwzględnij przekroczenie progu także wtedy, gdy następnym zdarzeniem jest włączenie wyjścia.
        const offEndedAt = outputState === "on" ? changed : undefined;
        if (due !== undefined && now >= due && reset.resetForOffSince !== reset.offSince &&
            (outputState === "off" || offEndedAt !== undefined && offEndedAt >= due)) {
          reset.requiresNewMotion = true;
          reset.resetAt = due;
          reset.resetForOffSince = reset.offSince;
        }
        if (outputState !== "off") reset.offSince = undefined;
        const trigger = this.zoneEntities(zone, "presenceDetectors").find((d) => d.id === gate.triggerId);
        if (reset.requiresNewMotion && trigger && event?.payload.entity_id === gate.triggerId &&
            event.payload.event?.old_state?.state === (trigger.inversed ? "on" : "off") &&
            event.payload.event?.new_state?.state === (trigger.inversed ? "off" : "on")) {
          reset.requiresNewMotion = false;
        }
        this.store.set(key, reset);
      }
    }
  }

  private switchOnBlockReason(gates: DetectorGateDiagnostics[]): string {
    return gates.length
      ? `włączenie zablokowane: ${gates.map((gate) => `${gate.name}: ${gate.reason}`).join("; ")}`
      : "włączenie zablokowane: brak sygnału z czujki uprawnionej do włączania";
  }

  private switchOnDetectors(zone: ZoneConfigIndexed, gates: DetectorGateDiagnostics[]): EntityConfig[] {
    return this.zoneEntities(zone, "presenceDetectors").filter(
      (detector) => detector.canSwitchOn !== false && !gates.some((gate) => !gate.unlocked && gate.detectorIds.includes(detector.id)),
    );
  }

  private getPresenceDiagnostics(
    zone: ZoneConfigIndexed,
    detectors = this.zoneEntities(zone, "presenceDetectors"),
  ): PresenceDiagnostics {
    const now = this.now();
    const cached = detectors === getZoneEntityConfig(zone, "presenceDetectors")
      ? this.detectorPresence.get(zone.id) : undefined;
    const references = this.referencedPresence(zone);
    const referencedLastPresence = references.reduce<number | undefined>((last, source) =>
      this.maxTimestamp(last, source.presence?.lastPresenceAt ?? undefined), undefined);
    const configuredDuration = this.getZoneDuration(zone);
    const manualDuration = this.store.get(this.key(zone, "manualDuration"));
    const duration = typeof manualDuration === "number" ? manualDuration : configuredDuration ?? 0;
    const activeDoors = configuredDuration === 0 && !this.isManualDuration(zone, configuredDuration)
      ? this.zoneEntities(zone, "doorOpeningSensors").filter((door) =>
        getEntityStateValue(door.id) === (door.inversed ? "off" : "on") &&
        (!door.presenceFromZone || this.store.get(this.key(zone, `directionalDoorOpen.${door.id}`)) === true),
      ) : [];
    const active = (cached?.active ?? isAnyDetectorActive(detectors, now)) ||
      activeDoors.length > 0 || references.some((source) => source.presence?.active);
    const detectorPresence = cached ? cached.lastPresenceAt ?? undefined : getLastPresence(detectors, now);
    const manualOn = this.getManualOnPresence(zone);
    const doorOpened = this.getDoorOpeningPresence(zone);
    const lastPresence = this.maxTimestamp(
      this.maxTimestamp(this.maxTimestamp(detectorPresence, manualOn), doorOpened), referencedLastPresence,
    );
    const remaining = lastPresence === undefined ? undefined
      : lastPresence + duration * DURATION_UNIT_MS - now;
    const knownPresence = timestamp(lastPresence) !== null;
    const source = references.some((item) => item.presence?.active) ||
      (referencedLastPresence !== undefined && referencedLastPresence === lastPresence)
      ? "zone" : activeDoors.length ? "door" : active || (lastPresence !== undefined && lastPresence === detectorPresence)
      ? "detector" : lastPresence !== undefined && lastPresence === doorOpened
        ? "door" : lastPresence !== undefined && lastPresence === manualOn ? "manual_on" : "unknown";
    const sourceIds = source === "zone"
      ? references.filter((item) => active ? item.presence?.active
        : item.presence?.lastPresenceAt === lastPresence).map((item) => item.id)
      : source === "detector"
      ? detectors.filter((d) => active ? isDetectorActive(d, now)
        : getDetectorLastPresence(d, now) === lastPresence).map((d) => d.id)
      : source === "door" ? (activeDoors.length ? activeDoors : this.zoneEntities(zone, "doorOpeningSensors")
        .filter((d) => this.store.get(this.key(zone, `doorOpening.${d.id}`)) === doorOpened)).map((d) => d.id)
        : source === "manual_on" ? [getZoneEntityConfig(zone, "output")]
          .filter((e): e is EntityConfig => !!e && !Array.isArray(e)).map((e) => e.id) : [];
    const reason = active ? `wykryto obecność: ${sourceIds.join(", ")}`
      : !knownPresence || lastPresence === undefined ? "brak obecności, ostatnia nieznana"
        : (remaining ?? 0) > 0
          ? `ostatnia obecność ${Math.round((now - lastPresence) / 1000)}s temu (${source}: ${sourceIds.join(", ")}), zostało ${Math.round((remaining ?? 0) / 1000)}s z ${duration}s`
          : `brak obecności od ${Math.round((now - lastPresence) / 1000)}s (${source}: ${sourceIds.join(", ")}), duration=${duration}s minął`;
    return {
      active,
      shouldBeOn: active || (remaining ?? 0) > 0,
      source,
      sourceIds,
      lastPresenceAt: timestamp(lastPresence),
      holdUntil: active || lastPresence === undefined ? null
        : timestamp(lastPresence + duration * DURATION_UNIT_MS),
      remainingSeconds: active || remaining === undefined || !Number.isFinite(remaining)
        ? null : Math.max(0, Math.ceil(remaining / 1000)),
      reason,
    };
  }
}
