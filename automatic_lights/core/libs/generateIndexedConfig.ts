import type {
  GetConfig,
  GetConfigIndexed,
  IndexedEntities,
  ZoneConfigIndexed,
  EntityConfig,
} from "../types/getConfig";

export function generateIndexedConfig(config: GetConfig): GetConfigIndexed {
  const entitiesIndexed: IndexedEntities = {
    ids: new Set(),
    byName: {},
  };

  config.entitiesConfig.forEach((entity) => {
    if (entity.array) {
      const subEntities: EntityConfig[] = [];
      entitiesIndexed.byName[entity.name] = subEntities;

      entity.array.forEach((subEntity) => {
        entitiesIndexed.ids.add(subEntity.id);
        subEntities.push(subEntity);
      });
      return;
    }

    entitiesIndexed.ids.add(entity.id);
    entitiesIndexed.byName[entity.name] = entity;
  });

  const zonesIndexed: ZoneConfigIndexed[] = [];

  if (Array.isArray(config.zones)) {
    config.zones.forEach((zone) => {
      const zoneEntitiesIndexed: IndexedEntities = {
        ids: new Set(),
        byName: {},
      };

      zone.entitiesConfig.forEach((entity) => {
        if (entity.array) {
          zoneEntitiesIndexed.byName[entity.name] = [...entity.array];
          entity.array.forEach((subEntity) => {
            entitiesIndexed.ids.add(subEntity.id);
            zoneEntitiesIndexed.ids.add(subEntity.id);
          });
          return;
        }

        // Nazwy powtarzają się w różnych strefach, więc trafiają tylko do indeksu strefy
        entitiesIndexed.ids.add(entity.id);
        zoneEntitiesIndexed.ids.add(entity.id);
        zoneEntitiesIndexed.byName[entity.name] = entity;
      });

      zonesIndexed.push({ ...zone, entitiesIndexed: zoneEntitiesIndexed });
    });
  }

  return {
    ...config,
    entitiesIndexed,
    zones: zonesIndexed,
  };
}
