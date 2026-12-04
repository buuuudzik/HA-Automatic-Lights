import type {
  GetConfigIndexed,
  ZoneConfigIndexed,
  EntityConfig,
} from "../types/getConfig";
import type { StateChangedEvent, ScheduleEvent } from "../types/functionNode";
import { getEntityConfig, getZoneEntityConfig } from "./createConfigGetters";
import { getEntityStateValue, isStateOn } from "./entities";
import { STATE_CHANGED_EVENT, SCHEDULE_EVENT } from "../types/functionNode";
import { log } from "./logging";

export const isScriptEnabled = (config: GetConfigIndexed) => {
  const disabledEntityConfig = getEntityConfig(config, "disabled");

  if (!disabledEntityConfig) return config.settings?.disabled !== true;
  const { id, inversed } = disabledEntityConfig as EntityConfig;
  const disabled = isStateOn(getEntityStateValue(id));

  return inversed ? disabled : !disabled;
};

export const isScriptZoneEnabled = (config: ZoneConfigIndexed) => {
  const disabledEntityConfig = getZoneEntityConfig(config, "disabled");

  if (!disabledEntityConfig) return config.settings?.disabled !== true;
  const { id, inversed } = disabledEntityConfig as EntityConfig;
  const disabled = isStateOn(getEntityStateValue(id));

  return inversed ? disabled : !disabled;
};

export const isEntitySwitchedOn = (
  entityName: string,
  config: GetConfigIndexed,
) => {
  const entityConfig = getEntityConfig(config, entityName);

  if (Array.isArray(entityConfig)) {
    log(
      `Entity config for ${entityName} is an array, expected a single entity config.`,
    );
    return false;
  }

  const { id, inversed } = entityConfig;
  const on = isStateOn(getEntityStateValue(id));
  return inversed ? !on : on;
};

export const isEntitySwitchedOff = (
  entityName: string,
  config: GetConfigIndexed,
) => {
  return !isEntitySwitchedOn(entityName, config);
};

export const isZoneEntitySwitchedOn = (
  entityName: string,
  config: ZoneConfigIndexed,
) => {
  const entityConfig = getZoneEntityConfig(config, entityName);

  if (Array.isArray(entityConfig)) {
    log(
      `Entity config for ${entityName} is an array, expected a single entity config.`,
    );
    return false;
  }

  const { id, inversed } = entityConfig;
  const on = isStateOn(getEntityStateValue(id));
  return inversed ? !on : on;
};

export const isZoneEntitySwitchedOff = (
  entityName: string,
  config: ZoneConfigIndexed,
) => {
  return !isZoneEntitySwitchedOn(entityName, config);
};

export const isEntityUsedByScript = (
  entityId: string,
  config: GetConfigIndexed,
) => {
  return config.entitiesIndexed.ids.has(entityId);
};

export const isEntityUsedByScriptZone = (
  entityId: string,
  config: ZoneConfigIndexed,
) => {
  return config.entitiesIndexed.ids.has(entityId);
};

export const isStateChangedEvent = (event: any): event is StateChangedEvent => {
  return event && event.topic === STATE_CHANGED_EVENT;
};

export const isScheduleEvent = (event: any): event is ScheduleEvent => {
  return event && event.topic === SCHEDULE_EVENT;
};

/**
 * Zwraca tablicę o dokładnie `count` elementach (wyjścia węzła Function):
 * brakujące elementy to null, nadmiarowe są odrzucane.
 */
export const fillOutputs = <T>(items: T[], count: number): (T | null)[] => {
  const size = Math.max(0, Math.floor(count));
  return Array.from({ length: size }, (_, i) =>
    i < items.length ? items[i] : null,
  );
};
