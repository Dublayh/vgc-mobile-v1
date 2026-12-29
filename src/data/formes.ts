/**
 * Forme ↔ base-species resolution, regulation-authoritative. A mega forme's
 * roster-legal base is NOT always `species.baseSpecies` (Floette-Mega's base
 * is Floette-Eternal), so every place that turns a forme into a set goes
 * through here.
 */
import type { DexLookup, DexSpecies } from './dex';
import { EMPTY_SP, type ChampionsSet } from '../engine/types';

export function baseSpeciesOf(sp: DexSpecies, lookup: DexLookup): string {
  return sp.baseSpecies ? (lookup.megaBaseOf(sp.name) ?? sp.baseSpecies) : sp.name;
}

export function baseSpeciesName(name: string, lookup: DexLookup): string {
  const sp = lookup.getSpecies(name);
  return sp ? baseSpeciesOf(sp, lookup) : name;
}

/**
 * The mega forme a mon evolves into with the item it holds. A stone can cover
 * several formes (Tatsugirinite): take the one whose roster-legal base this is.
 */
export function megaFromItem(
  base: string,
  item: string | undefined,
  lookup: DexLookup,
): string | undefined {
  const stone = item ? lookup.getItem(item) : undefined;
  const hit =
    stone &&
    lookup.stoneFormes(stone).find(([evolver, f]) => (lookup.megaBaseOf(f) ?? evolver) === base);
  return hit && lookup.getSpecies(hit[1])?.name;
}

/** Showdown pastes list megas as the base mon holding its stone: mark those as the mega. */
export function withMegaFromItem(set: ChampionsSet, lookup: DexLookup): ChampionsSet {
  if (set.megaStone) return set;
  const megaStone = megaFromItem(baseSpeciesName(set.species, lookup), set.item, lookup);
  return megaStone ? { ...set, megaStone } : set;
}

/**
 * A mega set as it plays when a teammate takes the one Mega Evolution: base
 * stats, typing and ability, still holding its stone.
 */
export function withoutMega(set: ChampionsSet, lookup: DexLookup): ChampionsSet {
  if (!set.megaStone) return set;
  const { megaStone: _evolved, ...base } = set;
  // The set may carry the mega's ability (ladder sets do).
  const own = lookup.getSpecies(set.species)?.abilities ?? [];
  return { ...base, ability: own.includes(set.ability) ? set.ability : (own[0] ?? set.ability) };
}

/** Any dex species (or mega forme) as a neutral 0-SP set, with optional overrides. */
export function formeSet(
  sp: DexSpecies,
  lookup: DexLookup,
  partial: Partial<ChampionsSet> = {},
): ChampionsSet {
  return {
    species: baseSpeciesOf(sp, lookup),
    ...(sp.baseSpecies ? { megaStone: sp.name } : {}),
    ability: sp.abilities[0] ?? '',
    alignment: 'Serious',
    sp: { ...EMPTY_SP },
    moves: [],
    ...partial,
  };
}
