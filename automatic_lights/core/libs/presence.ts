import type { EntityConfig } from "../types/getConfig";
import {
  getEntityLastChanged,
  getEntityStateValue,
  isStateOn,
} from "./entities";

// Encja event (np. event.domofon_motion): stan to timestamp ostatniego zdarzenia
const getEventTimestamp = (entityId: string): number | undefined => {
  const parsed = Date.parse(String(getEntityStateValue(entityId)));
  return Number.isNaN(parsed) ? getEntityLastChanged(entityId) : parsed;
};

export const isDetectorActive = (
  detector: EntityConfig,
  now: number = Date.now(),
) => {
  if (detector.staleSeconds !== undefined) {
    const ts = getEventTimestamp(detector.id);
    const active =
      ts !== undefined && now - ts >= 0 && now - ts < detector.staleSeconds * 1000;
    return detector.inversed ? !active : active;
  }
  const on = isStateOn(getEntityStateValue(detector.id));
  return detector.inversed ? !on : on;
};

/**
 * Czas ostatniej obecności w ms, albo undefined gdy nieznany.
 * Aktywny czujnik = teraz. Nieaktywny = last_changed - duration czujki
 * (czujka zgłasza brak z opóźnieniem, więc obecność skończyła się wcześniej).
 */
export const getDetectorLastPresence = (
  detector: EntityConfig,
  now: number,
): number | undefined => {
  if (isDetectorActive(detector, now)) return now;

  const lastChanged = getEntityLastChanged(detector.id);
  if (lastChanged === undefined) return undefined;

  return lastChanged - (detector.duration ?? 0) * 1000;
};

export const getLastPresence = (
  detectors: EntityConfig[],
  now: number,
): number | undefined => {
  let last: number | undefined;

  for (const detector of detectors) {
    const ts = getDetectorLastPresence(detector, now);
    if (ts !== undefined && (last === undefined || ts > last)) last = ts;
  }

  return last;
};

export const isAnyDetectorActive = (
  detectors: EntityConfig[],
  now: number = Date.now(),
) => detectors.some((detector) => isDetectorActive(detector, now));

/** Czy któraś aktywna czujka zgłosiła obecność (last_changed) później niż `timestamp`. */
export const hasActiveDetectorNewerThan = (
  detectors: EntityConfig[],
  timestamp: number,
  now: number = Date.now(),
) =>
  detectors.some((detector) => {
    if (!isDetectorActive(detector, now)) return false;
    const changed = getEntityLastChanged(detector.id);
    return changed !== undefined && changed > timestamp;
  });
