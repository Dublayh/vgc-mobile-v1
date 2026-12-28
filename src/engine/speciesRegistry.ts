/**
 * Dex-authoritative species/forme data, registered once when the dex bundle
 * loads. The damage-calc library's own forme data lags Showdown (0.11 had
 * Starmie-Mega at 140 base Atk instead of 100, Drampa-Mega at the wrong
 * weight, Golisopod-Mega with Emergency Exit) and omits hidden abilities, so
 * the engine consults this first. Kept engine-pure (no calc import) so the
 * data layer can fill it without dragging @smogon/calc into the main chunk.
 */
import type { StatsTable } from './types';

const toId = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export interface RegisteredSpecies {
  name: string;
  abilities: string[];
  baseStats?: StatsTable;
  weightkg?: number;
}

const registry = new Map<string, RegisteredSpecies>();

export function registerSpecies(entries: Iterable<RegisteredSpecies>): void {
  for (const { name, abilities, baseStats, weightkg } of entries) {
    registry.set(toId(name), { name, abilities: [...abilities], baseStats, weightkg });
  }
}

/** Registered data for a species/forme name, or undefined if unknown. */
export function registeredSpecies(nameOrId: string): RegisteredSpecies | undefined {
  return registry.get(toId(nameOrId));
}

/** Registered abilities for a species/forme name, or undefined if unknown. */
export function knownAbilities(nameOrId: string): string[] | undefined {
  return registry.get(toId(nameOrId))?.abilities;
}
