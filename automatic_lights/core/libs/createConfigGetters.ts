import { GetConfigIndexed, ZoneConfigIndexed } from "../types/getConfig";

export const getEntityConfig = (
  config: GetConfigIndexed,
  entityName: string,
) => {
  return config.entitiesIndexed.byName[entityName];
};

export function createEntityConfigGetter(config: GetConfigIndexed) {
  return (entityName: string) => {
    return getEntityConfig(config, entityName);
  };
}

export const getZoneEntityConfig = (
  zoneConfig: ZoneConfigIndexed,
  entityName: string,
) => {
  return zoneConfig.entitiesIndexed.byName[entityName];
};

export function createZoneEntityConfigGetter(zoneConfig: ZoneConfigIndexed) {
  return (entityName: string) => {
    return getZoneEntityConfig(zoneConfig, entityName);
  };
}

export const getSetting = (config: GetConfigIndexed, settingName: string) => {
  return config.settings.byName[settingName];
};

export function createSettingGetter(config: GetConfigIndexed) {
  return (settingName: string) => {
    return getSetting(config, settingName);
  };
}

export const getZoneSetting = (
  zoneConfig: ZoneConfigIndexed,
  settingName: string,
) => {
  return zoneConfig.settings.byName[settingName];
};

export function createZoneSettingGetter(zoneConfig: ZoneConfigIndexed) {
  return (settingName: string) => {
    return getZoneSetting(zoneConfig, settingName);
  };
}
