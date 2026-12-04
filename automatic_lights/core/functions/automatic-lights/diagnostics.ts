import type { EntityConfig } from "../../types/getConfig";
import {
  getEntityLastChanged,
  getEntityLastUpdated,
  getEntityStateValue,
} from "../../libs/entities";
import type { EntityDiagnostics } from "./types";

export const stateText = (value: unknown): string | null =>
  typeof value === "string" ? value
    : typeof value === "boolean" || typeof value === "number" ? String(value) : null;

export const timestamp = (value: unknown): string | null =>
  typeof value === "number" && Number.isFinite(value) &&
  Math.abs(value) <= 8.64e15 ? new Date(value).toISOString() : null;

export function describeEntity(entity: EntityConfig): EntityDiagnostics {
  const state = stateText(getEntityStateValue(entity.id));
  return {
    id: entity.id,
    name: entity.name,
    state,
    availability: state === null ? "missing"
      : state === "unknown" ? "unknown"
        : state === "unavailable" ? "unavailable" : "available",
    lastChangedAt: timestamp(getEntityLastChanged(entity.id)),
    lastUpdatedAt: timestamp(getEntityLastUpdated(entity.id)),
    inversed: !!entity.inversed,
  };
}

// Porównujemy obserwowany zapis HA, nie ostatnią wysłaną wiadomość: nieudany zapis musi być ponawiany.
export function publicationFingerprint(value: unknown): string {
  const normalize = (item: unknown, path: string[]): unknown => {
    if (Array.isArray(item)) return item.map((entry) => normalize(entry, [...path, "[]"]));
    if (!item || typeof item !== "object") return item;
    const record = item as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      if (["reason", "remainingSeconds", "resetRemainingSeconds", "pauseRemainingSeconds",
        "snapshotAt", "evaluatedThisEvent", "lastUpdatedAt"].includes(key)) continue;
      const evaluation = path.length === 0 || path.join(".") === "zones.[]";
      if (evaluation && (key === "at" || key === "trigger")) continue;
      if (key === "lastPresenceAt" && record.active === true) continue;
      if (key === "lastMotionAt" && record.triggerActive === true) continue;
      result[key] = normalize(record[key], [...path, key]);
    }
    return result;
  };
  return JSON.stringify(normalize(value, []));
}
