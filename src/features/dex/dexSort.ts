/** Orders for the dex list. */
import type { DexLookup, DexSpecies } from '../../data/dex';
import type { UsageLookup } from '../../data/usage';

export type DexSort = 'usage' | 'name' | 'speed' | 'bst';

export const bstOf = (s: DexSpecies): number =>
  Object.values(s.baseStats).reduce((a, b) => a + b, 0);

/**
 * Ladder share of a base species: its most used forme's. A species on the
 * roster but not in the bundle is null, not 0%.
 */
export function speciesUsage(
  s: DexSpecies,
  usage: UsageLookup | null | undefined,
  lookup: DexLookup,
): number | null {
  if (!usage) return null;
  const shares = [s.name, ...lookup.megaFormesOf(s.name).map((m) => m.name)].flatMap(
    (n) => usage.get(n)?.usage ?? [],
  );
  return shares.length ? Math.max(...shares) : null;
}

/** Highest first, ties and unranked species A–Z. */
export function sortSpecies(
  species: DexSpecies[],
  sort: DexSort,
  usageOf: (s: DexSpecies) => number | null,
): DexSpecies[] {
  const key = {
    usage: (s: DexSpecies) => usageOf(s) ?? -1,
    name: () => 0,
    speed: (s: DexSpecies) => s.baseStats.spe,
    bst: bstOf,
  }[sort];
  return [...species].sort((a, b) => key(b) - key(a) || a.name.localeCompare(b.name));
}
