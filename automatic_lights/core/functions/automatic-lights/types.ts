export type ZoneStatus =
  | "command" | "in-sync" | "blocked" | "paused" | "manual-off"
  | "only-off" | "automation-off" | "disabled" | "script-disabled"
  | "no-output" | "not-evaluated";

export type DecisionCode =
  | "script_disabled" | "zone_disabled" | "zone_disabled_off" | "duration_zero" | "no_output" | "presence_simulation" | "output_schedule"
  | "in_sync" | "closed_door_manual_off" | "only_off"
  | "change_blocker" | "switch_on_blocker" | "manual_off_pause"
  | "sun_down" | "sun_up" | "manual_off_waiting_for_presence" | "not_evaluated"
  | "manual_control_while_sun" | "sunrise_off"
  | "sun_override_ended" | "linked_output_on"
  | "presence_on" | "door_opened" | "quick_off_recovery"
  | "duration_unlocked" | "presence_expired" | "presence_unknown"
  | "door_event_without_opening" | "detector_switch_on_gate" | "motion_confirmation";

export type EvaluationTrigger = {
  type: "init" | "schedule" | "state_changed" | "direct" | "command";
  entityId: string | null;
  oldState: string | null;
  newState: string | null;
};

export type EntityDiagnostics = {
  id: string;
  name: string;
  state: string | null;
  availability: "available" | "missing" | "unknown" | "unavailable";
  lastChangedAt: string | null;
  lastUpdatedAt: string | null;
  inversed: boolean;
};

export type DetectorDiagnostics = EntityDiagnostics & {
  active: boolean;
  delaySeconds: number;
  staleSeconds: number | null;
  lastPresenceAt: string | null;
  newerThanOutput: boolean;
  reason: string;
  switchOnAllowed: boolean;
  blockingGateIds: string[];
};

export type DetectorGateDiagnostics = {
  id: string;
  name: string;
  triggerId: string;
  detectorIds: string[];
  unlockSeconds: number;
  resetAfterOutputOffSeconds: number | null;
  outputOffSince: string | null;
  resetDueAt: string | null;
  resetRemainingSeconds: number | null;
  resetAt: string | null;
  requiresNewMotion: boolean;
  valid: boolean;
  unlocked: boolean;
  triggerActive: boolean;
  trigger: EntityDiagnostics | null;
  lastMotionAt: string | null;
  unlockedUntil: string | null;
  remainingSeconds: number | null;
  reason: string;
};

export type DoorDiagnostics = EntityDiagnostics & {
  position: "open" | "closed" | "unknown";
  lastOpeningAt: string | null;
  lastEvent: {
    at: string;
    oldState: string | null;
    newState: string | null;
    openingDetected: boolean;
    usedAsPresence: boolean;
    reason: string;
  } | null;
};

export type PresenceDiagnostics = {
  active: boolean;
  shouldBeOn: boolean;
  source: "detector" | "door" | "manual_on" | "zone" | "unknown";
  sourceIds: string[];
  lastPresenceAt: string | null;
  holdUntil: string | null;
  remainingSeconds: number | null;
  reason: string;
};

export type DetectorPresence = {
  active: boolean;
  known: boolean;
  lastPresenceAt: number | null;
};

export type LastLightCommand = {
  command: "on" | "off";
  output: string;
  at: string;
  reason: string;
  code: DecisionCode;
  trigger: EvaluationTrigger;
  confirmedAt: string | null;
};

export type OutputChange = {
  at: string;
  oldState: string | null;
  newState: string | null;
  source: "script" | "external";
};

export type ZoneSummary = {
  id: string;
  name: string;
  status: ZoneStatus;
  code: DecisionCode;
  reason: string;
  output?: string;
  outputState?: string;
  shouldBeOn?: boolean;
  command?: "on" | "off";
  at: string | null;
  trigger: EvaluationTrigger | null;
  snapshotAt: string;
  evaluatedThisEvent: boolean;
  enabled: boolean;
  automationEnabled: boolean;
  outputDetails: EntityDiagnostics | null;
  outputs: (EntityDiagnostics & {
    outputMode: "auto" | "only_on" | "only_off";
    turnOffWhen: string | null;
    lastCommand: LastLightCommand | null;
    lastOutputChange: OutputChange | null;
    colorControl: {
      lastSentAt: string | null;
      lastSentBrightness: number | null;
      manuallyOverridden: boolean;
      overrideThresholdBrightness: number | null;
    };
  })[];
  detectorPresence: DetectorPresence;
  presenceFromZones: string[];
  lastCommand: (LastLightCommand & {
    confirmation: "pending" | "confirmed" | "expired";
  }) | null;
  lastOutputChange: OutputChange | null;
  duration: {
    seconds: number | null;
    source: "entity" | "zone_setting" | "global_setting" | "missing";
    entity: EntityDiagnostics | null;
  };
  settings: {
    onlyOff: boolean;
    enableBySun: boolean;
    onlyWhenSunUp: boolean;
    manualControlWhileSun: boolean;
    turnOffAtSunrise: boolean;
    canSwitchOnWhenUnlocked: boolean;
    requireDoorOpeningAfterManualOff: boolean;
    treatManualSwitchOnAsPresenceTrigger: boolean;
    temporaryDisableSeconds: number;
    quickOffProtectionSeconds: number;
  };
  presence: PresenceDiagnostics;
  switchOnPresence: PresenceDiagnostics;
  detectorSwitchOnGates: DetectorGateDiagnostics[];
  detectors: DetectorDiagnostics[];
  doors: DoorDiagnostics[];
  guards: {
    disabled: EntityDiagnostics | null;
    sun: EntityDiagnostics | null;
    sunBlocksSwitchOn: boolean;
    sunOverrideUntil: string | null;
    changeBlockers: (EntityDiagnostics & { blocking: boolean })[];
    switchOnBlockers: (EntityDiagnostics & { blocking: boolean })[];
    manualOffUntilDoorOpened: boolean;
    allDoorsClosed: boolean;
    pausedUntil: string | null;
    pauseRemainingSeconds: number;
    manualOnAt: string | null;
    doorOpenedAt: string | null;
    durationUnlockAvailable: boolean;
  };
};

export type LightsSummary = {
  schemaVersion: 1;
  configVersion: string;
  at: string;
  result: string;
  enabled: boolean;
  status: "enabled" | "disabled";
  reason: string;
  trigger: EvaluationTrigger;
  disabled: EntityDiagnostics | null;
  zones: ZoneSummary[];
};
