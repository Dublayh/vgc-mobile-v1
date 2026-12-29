/**
 * Matchup-specific move tuning: re-pick a set's ATTACKING slots from its
 * learnset to best damage the opponent's likely bring (weighted by bring
 * odds). Utility is never touched: status moves, priority (Fake Out, Sucker
 * Punch, Grassy Glide…) and damaging speed control / pivots stay put — those
 * are roles, not coverage. Every number is a real calc vs. their actual sets.
 *
 * Value of a move vs. one foe = KO tier (1 = OHKO, ½ = 2HKO, …) plus a small
 * damage term, × accuracy in the weather up. In doubles a spread move also
 * earns what it does to the SECOND foe (its average value over the likely
 * foes; the calc already applies the 0.75 spread penalty), so a single-target
 * move only replaces it by reaching a KO the spread move can't. The best chosen
 * move per foe counts; current moves get a tiny stickiness bonus so we only
 * suggest a swap that actually gains something.
 */
import type { DexLookup, DexMove } from '../../data/dex';
import { nominalPower } from '../../data/movePower';
import { autoField, autoFieldOptions, hitsBothFoes, speedOnField, type Terrain, type Weather } from '../../engine/autoField';
import { runCalc, toCalcPokemon } from '../../engine/calc';
import { isGrounded } from '../../engine/championsRules';
import { effectiveness } from '../../engine/typechart';
import type { ChampionsSet } from '../../engine/types';

/**
 * Damaging moves never swapped out: utility (speed drops, pivots, status
 * chance, item removal) and SITUATIONAL power the calc can't see out of
 * context (Last Respects scales with faints, Weather Ball / Electro Shot /
 * Solar Beam with weather, Expanding Force / Rising Voltage with terrain…),
 * plus drain/heal attacks — sustain a 1v1 damage number doesn't value.
 */
const KEEP = new Set([
  'icywind', 'electroweb', 'snarl', 'uturn', 'voltswitch', 'flipturn', 'bulldoze',
  'rocktomb', 'mudshot', 'strugglebug', 'lunge', 'breakingswipe', 'spiritbreak',
  'grassyglide', 'nuzzle', 'firstimpression', 'direclaw', 'knockoff', 'partingshot',
  'lastrespects', 'ragefist', 'weatherball', 'electroshot', 'solarbeam', 'solarblade',
  'expandingforce', 'risingvoltage', 'terrainpulse', 'storedpower', 'powertrip',
  'acrobatics', 'hex', 'venoshock', 'boltbeak', 'fishiousrend', 'steelroller',
  'matchagotcha', 'drainpunch', 'gigadrain', 'hornleech', 'drainingkiss',
  'paraboliccharge', 'oblivionwing', 'bitterblade', 'leechlife', 'saltcure',
]);

/** KEEP moves worth SUGGESTING too, once the mon's own side sets their terrain. */
const TERRAIN_MOVE: Record<string, Terrain> = {
  expandingforce: 'Psychic', risingvoltage: 'Electric', grassyglide: 'Grassy',
};
const SURGE: Record<string, Terrain> = {
  'Electric Surge': 'Electric', 'Grassy Surge': 'Grassy', 'Psychic Surge': 'Psychic', 'Misty Surge': 'Misty',
};
const BOOSTED: Record<Terrain, string> = { Electric: 'Electric', Grassy: 'Grass', Psychic: 'Psychic', Misty: '' };

/** Terrain a teammate sets, and the odds that teammate comes along. */
export interface TeamTerrain {
  terrain: Terrain;
  odds: number;
}

/**
 * Value multipliers for NEW candidates whose damage overstates their worth:
 * delayed hits (0 = never suggested), big self-costs, and lock-in moves
 * (random target + confusion in doubles).
 */
const FACTOR: Record<string, number> = {
  futuresight: 0, doomdesire: 0,
  steelbeam: 0.7, mindblown: 0.7, chloroblast: 0.7,
  headsmash: 0.85, lightofruin: 0.85,
};
const LOCK_IN = new Set(['outrage', 'petaldance', 'thrash', 'ragingfury', 'uproar']);
const factorOf = (m: DexMove, gameType: 'Doubles' | 'Singles', isCurrent: boolean, ability = ''): number => {
  if (isCurrent) return 1; // the player chose it — judge it on damage
  if (LOCK_IN.has(m.id)) return gameType === 'Doubles' ? 0.6 : 0.85;
  if (Array.isArray(m.multihit) && ability !== 'Skill Link') return 0.7; // max damage assumes all 5 hits
  return FACTOR[m.id] ?? 1;
};

export const TUNE = {
  /** learnset candidates kept after the cheap BP×eff×STAB pre-rank */
  candidates: 14,
  /** share of a spread move's average value counted for the second foe */
  collateral: 0.8,
  /** …when it also hits the partner (Earthquake, Discharge) */
  collateralAlly: 0.4,
  damageTerm: 0.15,
  /** a priority hit on a foe that would otherwise move first (terrain moves) */
  priority: 0.25,
  /** teammates' terrain below these odds doesn't put new moves up for selection */
  terrainOdds: 0.25,
  /** per current move kept — swaps must beat this to be suggested */
  stickiness: 0.01,
  /** …more for a spread move the ladder already runs: × total foe weight */
  spreadSticky: 0.03,
  /** foes below this bring odds are ignored */
  minWeight: 0.05,
};

export interface Foe {
  name: string;
  set: ChampionsSet;
  types: string[];
  weight: number;
  /** weather its own team sets for it (Swift Swim next to a Drizzle mon…) */
  weather?: Weather;
}

export interface MoveGain {
  foe: string;
  before: { move: string | null; maxPercent: number };
  after: { move: string; maxPercent: number };
}

export interface TunedSet {
  set: ChampionsSet;
  /** moves removed / added (empty = keep the set as is) */
  out: string[];
  in: string[];
  /** foes whose KO tier improved */
  gains: MoveGain[];
}

export const hitsToKO = (p: number) => (p > 0 ? Math.ceil(100 / p) : Infinity);
export const koValue = (p: number) =>
  p > 0 ? 1 / hitsToKO(p) + TUNE.damageTerm * Math.min(p, 100) / 100 : 0;

const isUtility = (m: DexMove | undefined) =>
  !m || m.category === 'Status' || m.priority !== 0 || KEEP.has(m.id) || nominalPower(m) <= 0;

/** Abilities that turn Normal (or sound) moves into another type, for the pre-rank. */
const TYPE_ABILITY: Record<string, string> = {
  Pixilate: 'Fairy', Aerilate: 'Flying', Refrigerate: 'Ice', Galvanize: 'Electric', Dragonize: 'Dragon',
};
const SOUND = new Set([
  'hypervoice', 'boomburst', 'bugbuzz', 'overdrive', 'clangingscales', 'disarmingvoice', 'psychicnoise',
  'uproar', 'round', 'echoedvoice', 'snarl', 'alluringvoice', 'chatter', 'relicsong', 'sparklingaria', 'torchsong',
]);
export const typeOf = (m: DexMove, ability: string): string => {
  if (ability === 'Liquid Voice' && SOUND.has(m.id)) return 'Water';
  return m.type === 'Normal' ? (TYPE_ABILITY[ability] ?? m.type) : m.type;
};

/** Accuracy (0..1) with the weather's changes. */
export function accuracyIn(m: DexMove, weather?: Weather): number {
  if (m.id === 'blizzard' && (weather === 'Snow' || weather === 'Hail')) return 1;
  if (['thunder', 'hurricane', 'bleakwindstorm', 'wildboltstorm', 'sandsearstorm'].includes(m.id)) {
    if (weather === 'Rain') return 1;
    if (weather === 'Sun' && (m.id === 'thunder' || m.id === 'hurricane')) return 0.5;
  }
  return (m.accuracy ?? 100) / 100;
}

const collateralOf = (m: DexMove, gameType: 'Doubles' | 'Singles', bothFoes = false): number => {
  if (gameType !== 'Doubles') return 0;
  if (bothFoes && m.target !== 'allAdjacent') return TUNE.collateral;
  if (m.target === 'allAdjacentFoes') return TUNE.collateral;
  return m.target === 'allAdjacent' ? TUNE.collateralAlly : 0;
};

function combos<T>(items: T[], k: number): T[][] {
  const out: T[][] = [];
  const pick: T[] = [];
  const rec = (start: number) => {
    if (pick.length === k) return void out.push([...pick]);
    for (let i = start; i <= items.length - (k - pick.length); i++) {
      pick.push(items[i]);
      rec(i + 1);
      pick.pop();
    }
  };
  rec(0);
  return out;
}

export function tuneMoves(
  set: ChampionsSet,
  foes: Foe[],
  lookup: DexLookup,
  gameType: 'Doubles' | 'Singles' = 'Doubles',
  /** weather this mon's own team sets for it */
  weather?: Weather,
  team?: TeamTerrain,
): TunedSet {
  const unchanged: TunedSet = { set, out: [], in: [], gains: [] };
  const targets = foes.filter((f) => f.weight >= TUNE.minWeight);
  const species = lookup.getSpecies(set.megaStone ?? set.species);
  if (!species || targets.length === 0) return unchanged;

  const current = set.moves.filter((m): m is string => !!m);
  const keep = current.filter((m) => isUtility(lookup.getMove(m)));
  const slots = 4 - keep.length;
  if (slots <= 0) return unchanged;

  const learnset = species.learnset.length
    ? species.learnset
    : (lookup.getSpecies(set.species)?.learnset ?? []);
  const currentIds = new Set(current.map((m) => lookup.getMove(m)?.id));
  const keepIds = new Set(keep.map((m) => lookup.getMove(m)?.id));

  let attacker: ReturnType<typeof toCalcPokemon>;
  try {
    attacker = toCalcPokemon(set, { formeName: set.megaStone });
  } catch {
    return unchanged;
  }
  // Terrain on our side: its own Surge, else a teammate's (only as likely as that teammate).
  const own = SURGE[set.ability];
  const shared = own ? undefined : team;
  const terrain = own ?? shared?.terrain;
  const grounded = isGrounded(attacker);
  const canUse = (m: DexMove) =>
    !!terrain && TERRAIN_MOVE[m.id] === terrain && (own ? 1 : shared!.odds) >= TUNE.terrainOdds &&
    (grounded || m.id === 'risingvoltage');

  // Cheap pre-rank, then calc only the shortlist (+ the set's own attacks).
  const pool = learnset
    .map((id) => lookup.getMove(id))
    .filter(
      (m): m is DexMove =>
        !!m &&
        !keepIds.has(m.id) &&
        (!isUtility(m) || canUse(m)) &&
        (currentIds.has(m.id) || (!m.drawback && factorOf(m, gameType, false) > 0)),
    );
  const boost = (m: DexMove) =>
    (terrain && grounded && typeOf(m, set.ability) === BOOSTED[terrain] ? 1.3 : 1) *
    (canUse(m) ? { expandingforce: 2, risingvoltage: 2, grassyglide: 1.4 }[m.id]! : 1);
  const pre = (m: DexMove) =>
    boost(m) *
    targets.reduce(
      (s, f) =>
        s +
        f.weight *
          nominalPower(m) *
          effectiveness(typeOf(m, set.ability), f.types) *
          (species.types.includes(typeOf(m, set.ability)) ? 1.5 : 1) *
          (1 + 0.5 * collateralOf(m, gameType)),
      0,
    );
  const shortlist = pool
    .map((m) => ({ m, s: pre(m) }))
    .filter((c) => c.s > 0 || currentIds.has(c.m.id))
    .sort((a, b) => b.s - a.s)
    .slice(0, TUNE.candidates)
    .map((c) => c.m);
  for (const m of pool) if (currentIds.has(m.id) && !shortlist.includes(m)) shortlist.push(m);
  if (shortlist.length === 0) return unchanged;

  // Real calcs: candidate × foe max %.
  const defenders = targets.map((f) => {
    try {
      return toCalcPokemon(f.set, { formeName: f.set.megaStone });
    } catch {
      return null;
    }
  });
  const pctOf = new Map<string, number[]>(); // move name → per-target max%
  const valOf = new Map<string, number[]>();
  const totalWeight = targets.reduce((s, f) => s + f.weight, 0);
  // Each foe with and without the teammate's terrain, weighted by its odds.
  const fields: [Terrain | undefined, number][] = shared
    ? [[undefined, 1 - shared.odds], [shared.terrain, shared.odds]]
    : [[undefined, 1]];
  const likely = fields.reduce((a, b) => (b[1] >= a[1] ? b : a))[0];
  for (const m of shortlist) {
    const factor = factorOf(m, gameType, currentIds.has(m.id), set.ability);
    const total = targets.map(() => 0);
    let shown: number[] = [];
    for (const [up, odds] of fields) {
      const pcts = targets.map(() => 0);
      const values = targets.map((f, j) => {
        const d = defenders[j];
        if (!d) return 0;
        const w = weather ?? f.weather;
        const on = autoFieldOptions(attacker, d, w, up);
        try {
          pcts[j] = runCalc(attacker, d, m.name, autoField(attacker, d, gameType, w, up)).maxPercent;
        } catch {
          return 0;
        }
        const jumps =
          m.id === 'grassyglide' && on.terrain === 'Grassy' && pcts[j] > 0 &&
          speedOnField(attacker, on) <= speedOnField(d, on);
        return koValue(pcts[j]) * accuracyIn(m, on.weather) + (jumps ? TUNE.priority : 0);
      });
      const both = hitsBothFoes(m, attacker, up ?? own);
      const second =
        (collateralOf(m, gameType, both) * values.reduce((s, v, j) => s + v * targets[j].weight, 0)) / totalWeight;
      // No credit vs. a foe it can't touch: you wouldn't click it there.
      values.forEach((v, j) => (total[j] += v > 0 ? odds * (v + second) * factor : 0));
      if (up === likely) shown = pcts;
    }
    if (total.every((v) => v <= 0)) continue;
    pctOf.set(m.name, shown);
    valOf.set(m.name, total);
  }
  const names = [...valOf.keys()];
  if (names.length === 0) return unchanged;

  const score = (pick: string[]) => {
    let total = 0;
    targets.forEach((f, j) => {
      let best = 0;
      for (const n of pick) best = Math.max(best, valOf.get(n)![j]);
      total += f.weight * best;
    });
    for (const n of pick) {
      if (!current.includes(n)) continue;
      total += TUNE.stickiness;
      if (collateralOf(lookup.getMove(n)!, gameType) > 0) total += TUNE.spreadSticky * totalWeight;
    }
    return total;
  };
  let best = names.slice(0, slots);
  let bestScore = -Infinity;
  for (const pick of combos(names, Math.min(slots, names.length))) {
    const s = score(pick);
    if (s > bestScore) [best, bestScore] = [pick, s];
  }

  const attacksNow = current.filter((m) => !keep.includes(m));
  const out = attacksNow.filter((m) => !best.includes(m));
  const added = best.filter((m) => !attacksNow.includes(m));
  if (out.length === 0 && added.length === 0) return unchanged;

  // Evidence: foes whose KO tier improved.
  const bestPct = (moves: string[], j: number) => {
    let move: string | null = null;
    let p = 0;
    for (const n of moves) {
      const v = pctOf.get(n)?.[j] ?? 0;
      if (v > p) [move, p] = [n, v];
    }
    return { move, maxPercent: p };
  };
  const gains: MoveGain[] = [];
  targets.forEach((f, j) => {
    const before = bestPct(attacksNow, j);
    const after = bestPct(best, j);
    if (after.move && hitsToKO(after.maxPercent) < hitsToKO(before.maxPercent)) {
      gains.push({ foe: f.name, before, after: { move: after.move, maxPercent: after.maxPercent } });
    }
  });

  // A swap must change a KO tier somewhere, or do on terrain what the old move
  // can't (Expanding Force hits both foes, Grassy Glide goes first); filling an
  // empty slot always helps.
  const onTerrain = added.some((m) => canUse(lookup.getMove(m)!));
  if (gains.length === 0 && !onTerrain && attacksNow.length >= slots) return unchanged;

  return {
    set: { ...set, moves: [...keep, ...best].slice(0, 4) as ChampionsSet['moves'] },
    out,
    in: added,
    gains,
  };
}

/** Short warning for a suggested move whose damage overstates it (UI label). */
export function moveCaveat(moveName: string, lookup: DexLookup): string | null {
  const id = lookup.getMove(moveName)?.id ?? '';
  if (['steelbeam', 'mindblown', 'chloroblast'].includes(id)) return 'costs ½ HP';
  if (['headsmash', 'lightofruin'].includes(id)) return 'heavy recoil';
  if (LOCK_IN.has(id)) return 'locks in';
  if (['dracometeor', 'overheat', 'leafstorm', 'fleurcannon', 'makeitrain'].includes(id)) return 'drops SpA';
  if (['closecombat', 'superpower', 'headlongrush', 'armorcannon'].includes(id)) return 'drops defenses';
  return null;
}
