/**
 * Matchup-specific move tuning: re-pick a set's ATTACKING slots from its
 * learnset to best damage the opponent's likely bring (weighted by bring
 * odds). Utility is never touched: status moves, priority (Fake Out, Sucker
 * Punch, Grassy Glide…) and damaging speed control / pivots stay put — those
 * are roles, not coverage. Every number is a real calc vs. their actual sets.
 *
 * Value of a move vs. one foe = KO tier (1 = OHKO, ½ = 2HKO, …) plus a small
 * damage term, × accuracy, × a doubles spread bonus (spread moves hit both
 * foes; the calc already applies the 0.75 spread penalty). The best chosen
 * move per foe counts; current moves get a tiny stickiness bonus so we only
 * suggest a swap that actually gains something.
 */
import type { DexLookup, DexMove } from '../../data/dex';
import { nominalPower } from '../../data/movePower';
import { autoField } from '../../engine/autoField';
import { runCalc, toCalcPokemon } from '../../engine/calc';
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
  'nuzzle', 'firstimpression', 'direclaw', 'knockoff', 'partingshot',
  'lastrespects', 'ragefist', 'weatherball', 'electroshot', 'solarbeam', 'solarblade',
  'expandingforce', 'risingvoltage', 'terrainpulse', 'storedpower', 'powertrip',
  'acrobatics', 'hex', 'venoshock', 'boltbeak', 'fishiousrend', 'steelroller',
  'matchagotcha', 'drainpunch', 'gigadrain', 'hornleech', 'drainingkiss',
  'paraboliccharge', 'oblivionwing', 'bitterblade', 'leechlife', 'saltcure',
]);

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
const LOCK_IN = new Set(['outrage', 'petaldance', 'thrash', 'ragingfury']);
const factorOf = (m: DexMove, gameType: 'Doubles' | 'Singles', isCurrent: boolean): number => {
  if (isCurrent) return 1; // the player chose it — judge it on damage
  if (LOCK_IN.has(m.id)) return gameType === 'Doubles' ? 0.6 : 0.85;
  return FACTOR[m.id] ?? 1;
};

export const TUNE = {
  /** learnset candidates kept after the cheap BP×eff×STAB pre-rank */
  candidates: 14,
  spreadBonus: 1.2,
  damageTerm: 0.15,
  /** per current move kept — swaps must beat this to be suggested */
  stickiness: 0.01,
  /** foes below this bring odds are ignored */
  minWeight: 0.05,
};

export interface Foe {
  name: string;
  set: ChampionsSet;
  types: string[];
  weight: number;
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

const isSpread = (m: DexMove) => m.target === 'allAdjacentFoes' || m.target === 'allAdjacent';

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

  // Cheap pre-rank, then calc only the shortlist (+ the set's own attacks).
  const pool = learnset
    .map((id) => lookup.getMove(id))
    .filter(
      (m): m is DexMove =>
        !!m &&
        !keepIds.has(m.id) &&
        !isUtility(m) &&
        (currentIds.has(m.id) || (!m.drawback && factorOf(m, gameType, false) > 0)),
    );
  const pre = (m: DexMove) =>
    targets.reduce(
      (s, f) =>
        s +
        f.weight *
          nominalPower(m) *
          effectiveness(m.type, f.types) *
          (species.types.includes(m.type) ? 1.5 : 1),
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
  let attacker: ReturnType<typeof toCalcPokemon>;
  try {
    attacker = toCalcPokemon(set, { formeName: set.megaStone });
  } catch {
    return unchanged;
  }
  const defenders = targets.map((f) => {
    try {
      return toCalcPokemon(f.set, { formeName: f.set.megaStone });
    } catch {
      return null;
    }
  });
  const pctOf = new Map<string, number[]>(); // move name → per-target max%
  const valOf = new Map<string, number[]>();
  for (const m of shortlist) {
    const pcts = defenders.map((d) => {
      if (!d) return 0;
      try {
        return runCalc(attacker, d, m.name, autoField(attacker, d, gameType)).maxPercent;
      } catch {
        return 0;
      }
    });
    if (pcts.every((p) => p <= 0)) continue;
    const mult =
      ((m.accuracy ?? 100) / 100) *
      (gameType === 'Doubles' && isSpread(m) ? TUNE.spreadBonus : 1) *
      factorOf(m, gameType, currentIds.has(m.id));
    pctOf.set(m.name, pcts);
    valOf.set(m.name, pcts.map((p) => koValue(p) * mult));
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
    return total + TUNE.stickiness * pick.filter((n) => current.includes(n)).length;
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

  // A swap must change a KO tier somewhere; filling an empty slot always helps.
  if (gains.length === 0 && attacksNow.length >= slots) return unchanged;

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
