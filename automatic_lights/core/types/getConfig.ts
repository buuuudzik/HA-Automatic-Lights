import type { FreeObject } from "./common";

export type Settings = FreeObject;

export type EntityName =
  | string
  | "disabled"
  | "disabledByService"
  | "disabledByCleaning";

export type LightColor = {
  hs_color?: [number, number]; // [hue, saturation]
  hsv_color?: [number, number]; // alias dla hs_color
  rgb_color?: [number, number, number];
  brightness?: number; // 0-255
  color_temp_kelvin?: number | "max";
};

export type LightColorScheduleEntry = {
  from: string;
  color: Partial<LightColor>;
};

export type EntityConfig = {
  color?: LightColor;
  colorSchedule?: LightColorScheduleEntry[];
  id: string;
  name: EntityName;
  outputMode?: "auto" | "only_on" | "only_off";
  turnOffWhen?: string;
  turnOffWhenOn?: string;
  inversed?: boolean;
  duration?: number; // seconds
  canSwitchOn?: boolean;
  motionConfirmation?: {detectorId?: string; holdDetectorIds?: "all" | string[]; continuousSeconds: number; repeatSeconds: number; gapSeconds: number};
  staleSeconds?: number; // encja event: stan (timestamp) starszy niż tyle sekund = brak aktywności
  presenceFromZone?: string; // doorOpeningSensors: aktywna obecność w strefie źródłowej
  array?: EntityConfig[];
};

export type EntitiesIndex = Record<string, boolean>;

export type EntitiesConfigArray = EntityConfig[];
export type EntitiesConfigIndex = Record<EntityConfig["name"], EntityConfig>;

export type TimeTriggersIndex = {
  cyclical?: "minutely" | "hourly" | "daily" | "weekly" | "monthly" | "yearly";
  everyNSeconds?: number; // e.g. 30 for every 30 seconds
  cronRules?: string[]; // e.g. ["0 0 * * *", "30 14 * * 1"]
  specificTime?:
    | {
        type: "time";
        value: string; // e.g. "14:30"
      }
    | {
        type: "datetime";
        value: string; // e.g. "2027-01-01 14:30:00"
      }
    | {
        type: "weekdaytime";
        value: string; // e.g. "Monday 14:30"
      };
};

export type ZoneConfig = {
  id: string;
  name: string;
  presenceFromZones?: string[];
  settings: Settings;
  entitiesConfig: EntitiesConfigArray;
  detectorSwitchOnGates?: {
    id: string;
    name: string;
    triggerId: string;
    unlockSeconds: number;
    resetAfterOutputOffSeconds?: number;
    detectorIds: string[];
  }[];
};

export type IndexedEntities = {
  ids: Set<string>;
  byName: Record<string, EntityConfig> | Record<string, EntityConfig[]>;
};

export type ZoneConfigIndexed = ZoneConfig & {
  entitiesIndexed: IndexedEntities;
};

export type GetConfig = {
  version: string;
  settings: Settings;
  entitiesConfig: EntitiesConfigArray;
  zones: ZoneConfig[];
  timeTriggersIndex: TimeTriggersIndex;
};

export type GetConfigIndexed = Omit<GetConfig, "entitiesIndexed" | "zones"> & {
  entitiesIndexed: IndexedEntities;
  zones: ZoneConfigIndexed[];
};
