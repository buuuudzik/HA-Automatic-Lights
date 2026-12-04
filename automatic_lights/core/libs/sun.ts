import type { GetConfigIndexed } from "../types/getConfig";
import { getEntityConfig } from "./createConfigGetters";
import { getEntityStateValue } from "./entities";

export const isSunDown = (config: GetConfigIndexed) => {
  const sun = getEntityConfig(config, "sunStatus");
  if (!sun || Array.isArray(sun)) return false;
  return getEntityStateValue(sun.id) === "below_horizon";
};

export const isSunUp = (config: GetConfigIndexed) => {
  const sun = getEntityConfig(config, "sunStatus");
  if (!sun || Array.isArray(sun)) return false;
  return getEntityStateValue(sun.id) === "above_horizon";
};
