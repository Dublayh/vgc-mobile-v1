/**
 * Per-matchup set building: a draft roster is just picks — every set is
 * DERIVED for the opponent at hand.
 *
 *  1. baseSet — the mon's most common ladder set (moves, item, ability,
 *     spread). Mons without ladder data get a generated set: Protect (if
 *     learnable), up to two support moves when their offenses are modest, and
 *     the best attacks vs. the opposing roster.
 *  2. optimizeSet — against weighted foes (their bring odds):
 *       moves  — tuneMoves (attacking slots only; utility/roles kept)
 *       spread — candidates = top ladder spreads, standard archetypes, and
 *                targeted BENCHMARKS (min Spe to outspeed a likely foe,
 *                min bulk to survive its best hit), each scored by real
 *                1v1 audits weighted by bring odds; ladder spread preferred
 *                on ties.
 *       moves again — re-tuned for the chosen offense investment.
 *     Every change is explained against the ladder set ("outspeeds X",
 *     "survives X's Move", "OHKOs X (was 2HKO)").
 * Item and ability stay the ladder's (item clause spans the whole bring).
 */
import type { DexLookup, DexSpecies } from '../../data/dex';
import { formeSet } from '../../data/formes';
import type { UsageLookup } from '../../data/usage';
import { nominalPower } from '../../data/movePower';
import { autoField, autoFieldOptions, speedOnField, isTerrain, speedStateOf, type FieldState, type Terrain, type Weather } from '../../engine/autoField';
import { runCalc, toCalcPokemon } from '../../engine/calc';
import { validateSP } from '../../engine/stats';
import { auditMatchup, type MatchupAudit } from '../../engine/threat';
import {
  EMPTY_SP,
  SP_POOL,
  SP_STAT_MAX,
  type AlignmentName,
  type ChampionsSet,
  type SPSpread,
} from '../../engine/types';
import { usageMonToSet } from '../meta/threatSet';
import { raceVerdict } from './benchPlan';
import { hitsToKO, koValue, tuneMoves, TUNE, type Foe, type TeamTerrain } from './moveTuning';

type Off = 'atk' | 'spa';

/** Alignment raising `plus` and lowering `minus` (natures table, no neutral). */
const ALIGN: Record<string, AlignmentName> = {
  'atk-spa': 'Adamant', 'atk-spe': 'Brave', 'atk-def': 'Lonely', 'atk-spd': 'Naughty',
  'spa-atk': 'Modest', 'spa-spe': 'Quiet', 'spa-def': 'Mild', 'spa-spd': 'Rash',
  'spe-atk': 'Timid', 'spe-spa': 'Jolly', 'spe-def': 'Hasty', 'spe-spd': 'Naive',
  'def-atk': 'Bold', 'def-spa': 'Impish', 'def-spe': 'Relaxed', 'def-spd': 'Lax',
  'spd-atk': 'Calm', 'spd-spa': 'Careful', 'spd-spe': 'Sassy', 'spd-def': 'Gentle',
};
const align = (plus: string, minus: string): AlignmentName => ALIGN[`${plus}-${minus}`] ?? 'Serious';

export const OPT = {
  /** audit value: verdict + this × (my KO value − theirs on me) */
  koTerm: 0.25,
  /** preference for the ladder's top spread (× total foe weight) */
  ladderStickiness: 0.03,
  /** foes considered for benchmarks */
  benchmarkWeight: 0.15,
  ladderSpreads: 3,
};

const PROTECTS = new Set(['protect', 'detect', 'spikyshield', 'kingsshield', 'banefulbunker', 'silktrap', 'burningbulwark']);

const VERDICT_VALUE = { safe: 1, shaky: 0, loses: -1 } as const;

/** One matchup as a number: who wins the race, plus how close each side is to a KO. */
export function auditValue(a: MatchupAudit): number {
  return (
    VERDICT_VALUE[raceVerdict(a)] +
    OPT.koTerm * (koValue(a.outgoing?.maxPercent ?? 0) - koValue(a.incoming?.maxPercent ?? 0))
  );
}

const safeAudit = (
  mine: ChampionsSet,
  foe: ChampionsSet,
  gameType: 'Doubles' | 'Singles',
  weather?: Weather,
  terrain?: Terrain,
) => {
  try {
    return auditMatchup(mine, foe, { gameType, weather, terrain });
  } catch {
    return null;
  }
};

/* --------------------------------------------------------------- base set */

/** Team-defining support first, then disruption; what a drafted mon is picked for. */
const ROLE_MOVES = ['Fake Out', 'Tailwind', 'Follow Me', 'Rage Powder', 'Trick Room'];
const DISRUPTION = ['Parting Shot', 'Taunt', 'Encore', 'Will-O-Wisp', 'Thunder Wave', 'Icy Wind', 'Wide Guard', 'Helping Hand'];

/** One role move below 115 offense, one disruption move below 95. */
export function supportFor(sp: DexSpecies, learns: (id: string) => boolean, gameType: 'Doubles' | 'Singles'): string[] {
  const offense = Math.max(sp.baseStats.atk, sp.baseStats.spa);
  if (gameType === 'Singles' || offense >= 115) return [];
  const id = (m: string) => m.toLowerCase().replace(/[^a-z]/g, '');
  const role = ROLE_MOVES.find((m) => learns(id(m)) && (m !== 'Trick Room' || sp.baseStats.spe <= 65));
  const extra = offense < 95 ? DISRUPTION.find((m) => learns(id(m))) : undefined;
  return [role, extra].filter((m): m is string => !!m);
}

/** Mons the ladder has no set for: Protect + support; attacks filled by tuning. */
function generatedSet(sp: DexSpecies, lookup: DexLookup, gameType: 'Doubles' | 'Singles'): ChampionsSet {
  const off: Off = sp.baseStats.atk >= sp.baseStats.spa ? 'atk' : 'spa';
  const dump: Off = off === 'atk' ? 'spa' : 'atk';
  const learns = (id: string) =>
    sp.learnset.includes(id) || !!lookup.getSpecies(sp.baseSpecies ?? sp.name)?.learnset.includes(id);
  const stone = sp.baseSpecies ? lookup.stoneFor(sp.name)?.name : undefined;
  const support = supportFor(sp, learns, gameType);
  const trickRoom = support.includes('Trick Room');
  return formeSet(sp, lookup, {
    ...(stone ? { item: stone } : {}),
    alignment: trickRoom ? align(off, 'spe') : align(sp.baseStats.spe >= 80 ? 'spe' : off, dump),
    sp: trickRoom ? { ...EMPTY_SP, hp: 32, [off]: 32, def: 2 } : { ...EMPTY_SP, [off]: 32, spe: 32, hp: 2 },
    moves: [...(learns('protect') ? ['Protect'] : []), ...support] as ChampionsSet['moves'],
  });
}

/**
 * The standard set a mon starts from: its top ladder set, else a generated
 * one whose attacks are tuned vs. `fill` (the opposing roster, flat weights).
 */
export function baseSetFor(
  name: string,
  lookup: DexLookup,
  usage: UsageLookup | null | undefined,
  fill: Foe[],
  gameType: 'Doubles' | 'Singles',
  /** weathers and terrains the roster can set: a Speed ability for one of them is preferred */
  fields: FieldState[] = [],
): { set: ChampionsSet; fromLadder: boolean } | null {
  const sp = lookup.getSpecies(name);
  if (!sp) return null;
  const mon = usage?.get(sp.name);
  const ladder = mon ? usageMonToSet(mon, lookup) : null;
  // Swift Swim & co. when the roster brings the weather, unless the ladder all but never runs it.
  const fast = sp.abilities.find((a) => {
    const w = speedStateOf(a);
    return !!w && fields.includes(w) && (mon?.abilities.find(([n]) => n === a)?.[1] ?? (mon ? 0 : 1)) >= 0.1;
  });
  const withAbility = (s: ChampionsSet) => (fast ? { ...s, ability: fast } : s);
  if (ladder && ladder.moves.filter(Boolean).length >= 2) return { set: withAbility(ladder), fromLadder: true };
  const start = withAbility(generatedSet(sp, lookup, gameType));
  const up = fast ? speedStateOf(fast) : undefined;
  return {
    set: tuneMoves(start, fill, lookup, gameType, up && !isTerrain(up) ? up : undefined).set,
    fromLadder: false,
  };
}

/* --------------------------------------------------------- spread search */

export interface SpreadCandidate {
  alignment: AlignmentName;
  sp: SPSpread;
  label: string;
}

const spKey = (c: SpreadCandidate) => `${c.alignment}|${Object.values(c.sp).join('/')}`;

function offenseOf(set: ChampionsSet, sp: DexSpecies, lookup: DexLookup): Off {
  let phys = 0;
  let spec = 0;
  for (const m of set.moves) {
    const mv = m ? lookup.getMove(m) : undefined;
    if (mv?.category === 'Physical' && nominalPower(mv) > 0) phys++;
    if (mv?.category === 'Special' && nominalPower(mv) > 0) spec++;
  }
  if (phys !== spec) return phys > spec ? 'atk' : 'spa';
  return sp.baseStats.atk >= sp.baseStats.spa ? 'atk' : 'spa';
}

type Stat = keyof SPSpread;

/**
 * Move `amount` SP into `target` (overflowing into `overflow` once capped),
 * taken from `donors` in order. null when the donors can't cover it.
 */
function shift(
  sp: SPSpread,
  target: Stat,
  amount: number,
  donors: Stat[],
  overflow?: Stat,
): SPSpread | null {
  const out = { ...sp };
  let need = amount;
  // Unspent pool first (sets with < 66 SP).
  const unspent = SP_POOL - Object.values(out).reduce((a, b) => a + b, 0);
  let free = Math.max(0, unspent);
  const give = (k: Stat, n: number) => {
    const room = SP_STAT_MAX - out[k];
    const put = Math.min(room, n);
    out[k] += put;
    return n - put;
  };
  while (need > 0) {
    let took = false;
    if (free > 0) {
      free--;
      took = true;
    } else {
      const d = donors.find((k) => out[k] > 0);
      if (d) {
        out[d]--;
        took = true;
      }
    }
    if (!took) return null;
    let rest = give(target, 1);
    if (rest > 0 && overflow) rest = give(overflow, rest);
    if (rest > 0) return null;
    need--;
  }
  return out;
}

/** Donors ordered by current investment (biggest first), never Speed unless asked. */
const donorsBy = (sp: SPSpread, stats: Stat[]): Stat[] =>
  [...stats].sort((a, b) => sp[b] - sp[a]);

function bestHit(
  attacker: ReturnType<typeof toCalcPokemon>,
  moves: (string | undefined)[],
  defender: ReturnType<typeof toCalcPokemon>,
  field: ReturnType<typeof autoField>,
): { move: string; pct: number } | null {
  let best: { move: string; pct: number } | null = null;
  for (const m of moves) {
    if (!m) continue;
    try {
      const pct = runCalc(attacker, defender, m, field).maxPercent;
      if (pct > 0 && (!best || pct > best.pct)) best = { move: m, pct };
    } catch {
      /* uncalcable */
    }
  }
  return best;
}

/**
 * Spread candidates = the set's own spread, the ladder's other top spreads,
 * and TARGETED ADJUSTMENTS of the set's spread — never wholesale archetypes
 * (a ladder spread encodes doubles realities a 1v1 audit can't see):
 *   speed creep  — SP into Spe to move before a likely foe (from bulk first)
 *   survive      — SP into HP/Def/SpD for one more hit from a likely foe
 *   KO tier      — SP into the attacking stat for the next KO tier
 * Bulk and offense benchmarks never take from Speed: the speed tier holds.
 */
export function spreadCandidates(
  set: ChampionsSet,
  sp: DexSpecies,
  foes: Foe[],
  lookup: DexLookup,
  usage: UsageLookup | null | undefined,
  gameType: 'Doubles' | 'Singles',
  weather?: Weather,
): SpreadCandidate[] {
  const off = offenseOf(set, sp, lookup);
  const slow =
    sp.baseStats.spe <= 55 || set.moves.some((m) => m?.toLowerCase() === 'trick room');
  const attacks = set.moves.filter((m) => {
    const mv = m ? lookup.getMove(m) : undefined;
    return mv && nominalPower(mv) > 0;
  }).length;
  const out: SpreadCandidate[] = [];
  const add = (alignment: AlignmentName, s: SPSpread | null, label: string) => {
    if (!s || !validateSP(s).valid) return;
    const c = { alignment, sp: s, label };
    if (!out.some((o) => spKey(o) === spKey(c))) out.push(c);
  };

  add(set.alignment, { ...set.sp }, 'ladder');
  const ladder = usage?.get(set.megaStone ?? sp.name) ?? usage?.get(sp.name);
  (ladder?.spreads.slice(0, OPT.ladderSpreads) ?? []).forEach((s, k) =>
    add(s.alignment as AlignmentName, { ...s.sp }, k === 0 ? 'ladder' : `ladder spread #${k + 1}`),
  );

  // Support kits (2+ support moves besides Protect) only get speed/bulk
  // benchmarks: chasing KOs costs them the bulk their job needs.
  const supportMoves = set.moves.filter((m) => {
    const mv = m ? lookup.getMove(m) : undefined;
    return mv && (mv.id === 'fakeout' || (mv.category === 'Status' && !PROTECTS.has(mv.id)));
  }).length;
  const support = supportMoves >= 2;

  const calcMon = (s: ChampionsSet) => toCalcPokemon(s, { formeName: s.megaStone });
  let me: ReturnType<typeof toCalcPokemon>;
  try {
    me = calcMon(set);
  } catch {
    return out;
  }
  const base = set.sp;
  const bulk: Stat[] = ['hp', 'def', 'spd'];
  const offStats: Stat[] = off === 'atk' ? ['atk', 'spa'] : ['spa', 'atk'];

  for (const f of foes.filter((x) => x.weight >= OPT.benchmarkWeight)) {
    let foe: ReturnType<typeof toCalcPokemon>;
    try {
      foe = calcMon(f.set);
    } catch {
      continue;
    }
    const field = autoField(me, foe, gameType, weather ?? f.weather);

    // Speed creep.
    if (!slow) {
      const fsp = lookup.getSpecies(f.set.megaStone ?? f.set.species);
      if (fsp) {
        const conditions = autoFieldOptions(me, foe, weather ?? f.weather);
        const theirs = speedOnField(foe, conditions);
        const mine = (s: number) => speedOnField(calcMon({ ...set, sp: { ...set.sp, spe: s } }), conditions);
        if (mine(base.spe) <= theirs) {
          for (let s = base.spe + 1; s <= SP_STAT_MAX; s++) {
            if (mine(s) > theirs) {
              add(
                set.alignment,
                shift(base, 'spe', s - base.spe, [...donorsBy(base, bulk), ...offStats.slice(1), offStats[0]]),
                `outspeed ${f.name}`,
              );
              break;
            }
          }
        }
      }
    }

    // Survive one more hit (up to 3HKO), bulk from the unused offense first.
    const hit = bestHit(foe, f.set.moves, me, field);
    if (hit) {
      const h = hitsToKO(hit.pct);
      if (h <= 2) {
        const cat = lookup.getMove(hit.move)?.category === 'Special' ? 'spd' : 'def';
        const other: Stat = cat === 'def' ? 'spd' : 'def';
        const donors: Stat[] = [offStats[1], other, offStats[0]];
        for (let k = 1; k <= 40; k++) {
          const s = shift(base, cat, k, donors, 'hp');
          if (!s) break;
          try {
            const pct = runCalc(foe, calcMon({ ...set, sp: s }), hit.move, field).maxPercent;
            if (hitsToKO(pct) > h) {
              add(set.alignment, s, `survive ${f.name}`);
              break;
            }
          } catch {
            break;
          }
        }
      }
    }

    // Next KO tier with the attacking stat, from bulk.
    if (attacks > 0 && !support) {
      const mine = bestHit(me, set.moves, foe, field);
      if (mine) {
        const h = hitsToKO(mine.pct);
        if (h >= 2 && h <= 4) {
          for (let k = 1; k <= 32; k++) {
            const s = shift(base, offStats[0], k, [offStats[1], ...donorsBy(base, bulk)]);
            if (!s) break;
            try {
              const pct = runCalc(calcMon({ ...set, sp: s }), foe, mine.move, field).maxPercent;
              if (hitsToKO(pct) < h) {
                add(set.alignment, s, `${h - 1 === 1 ? 'OHKO' : `${h - 1}HKO`} ${f.name}`);
                break;
              }
            } catch {
              break;
            }
          }
        }
      }
    }
  }
  return out;
}

/* ------------------------------------------------------------ optimize */

export interface SetReason {
  foe: string;
  kind: 'gain' | 'cost';
  text: string;
}

export interface OptimizedSet {
  /** the standard starting set (ladder or generated) */
  base: ChampionsSet;
  /** the matchup-optimized set */
  set: ChampionsSet;
  fromLadder: boolean;
  movesIn: string[];
  movesOut: string[];
  spreadChanged: boolean;
  /** which candidate won ("ladder", "outspeed Garchomp", …) */
  spreadLabel: string;
  /** what the optimized set does better vs. likely foes than the base set */
  reasons: SetReason[];
}

const koLabel = (p: number) => (p >= 100 ? 'OHKO' : p > 0 ? `${hitsToKO(p)}HKO` : 'no damage');

/** What `final` does better and worse than `base`, likeliest foes first. */
export function changeReasons(
  base: ChampionsSet,
  final: ChampionsSet,
  foes: Foe[],
  gameType: 'Doubles' | 'Singles',
  weather?: Weather,
  team?: TeamTerrain,
): SetReason[] {
  const reasons: SetReason[] = [];
  for (const f of [...foes].sort((a, b) => b.weight - a.weight)) {
    if (f.weight < 0.25) continue;
    const terrain = team && team.odds >= 0.5 ? team.terrain : undefined;
    const before = safeAudit(base, f.set, gameType, weather ?? f.weather, terrain);
    const after = safeAudit(final, f.set, gameType, weather ?? f.weather, terrain);
    if (!before || !after) continue;
    const push = (kind: SetReason['kind'], text: string) => reasons.push({ foe: f.name, kind, text });

    if (!before.actsFirst && after.actsFirst) push('gain', `moves before ${f.name}`);
    if (before.actsFirst && !after.actsFirst) push('cost', `now moves after ${f.name}`);

    const inBefore = hitsToKO(before.incoming?.maxPercent ?? 0);
    const inAfter = hitsToKO(after.incoming?.maxPercent ?? 0);
    const theirMove = after.incoming?.move ?? before.incoming?.move ?? 'attack';
    if (inAfter > inBefore) {
      push('gain', inBefore === 1 ? `survives ${f.name}'s ${theirMove}` : `takes an extra ${theirMove} from ${f.name}`);
    } else if (inAfter < inBefore) {
      push('cost', inAfter === 1 ? `now OHKO'd by ${f.name}'s ${theirMove}` : `takes one fewer ${theirMove} from ${f.name}`);
    }

    const outBefore = hitsToKO(before.outgoing?.maxPercent ?? 0);
    const outAfter = hitsToKO(after.outgoing?.maxPercent ?? 0);
    if (outAfter < outBefore && after.outgoing) {
      // Say so when the KO needs the teammate's terrain.
      const alone = terrain && safeAudit(final, f.set, gameType, weather ?? f.weather)?.outgoing?.maxPercent;
      const needs = alone !== undefined && hitsToKO(alone) > outAfter ? ` in ${terrain} Terrain` : '';
      push(
        'gain',
        `${koLabel(after.outgoing.maxPercent)}s ${f.name} with ${after.outgoing.move}${needs} (was ${koLabel(before.outgoing?.maxPercent ?? 0)})`,
      );
    } else if (outAfter > outBefore && before.outgoing) {
      push('cost', `only ${koLabel(after.outgoing?.maxPercent ?? 0)}s ${f.name} (was ${koLabel(before.outgoing.maxPercent)})`);
    }
  }
  return reasons;
}

/** Matchup-optimize a base set against weighted foes. */
export function optimizeSet(
  base: ChampionsSet,
  foes: Foe[],
  lookup: DexLookup,
  usage: UsageLookup | null | undefined,
  gameType: 'Doubles' | 'Singles',
  fromLadder = true,
  /** weather this mon's own team sets for it (it has the Speed ability) */
  weather?: Weather,
  /** terrain a teammate sets, with that teammate's bring odds */
  team?: TeamTerrain,
): OptimizedSet {
  const sp = lookup.getSpecies(base.megaStone ?? base.species);
  const unchanged: OptimizedSet = {
    base,
    set: base,
    fromLadder,
    movesIn: [],
    movesOut: [],
    spreadChanged: false,
    spreadLabel: 'ladder',
    reasons: [],
  };
  const targets = foes.filter((f) => f.weight >= TUNE.minWeight);
  if (!sp || targets.length === 0) return unchanged;

  const score = (s: ChampionsSet) => {
    let total = 0;
    for (const f of targets) {
      const q = team?.odds ?? 0;
      const plain = q < 1 && safeAudit(s, f.set, gameType, weather ?? f.weather);
      if (plain) total += f.weight * (1 - q) * auditValue(plain);
      const boosted = q > 0 && safeAudit(s, f.set, gameType, weather ?? f.weather, team!.terrain);
      if (boosted) total += f.weight * q * auditValue(boosted);
    }
    return total;
  };

  // Moves for the ladder spread, then the best spread for those moves,
  // then moves again for the chosen investment.
  const moved = tuneMoves(base, targets, lookup, gameType, weather, team).set;
  const totalWeight = targets.reduce((s, f) => s + f.weight, 0);
  let best: { set: ChampionsSet; label: string; score: number } | null = null;
  for (const c of spreadCandidates(moved, sp, targets, lookup, usage, gameType, weather)) {
    const trial: ChampionsSet = { ...moved, alignment: c.alignment, sp: c.sp };
    const isBase = spKey(c) === spKey({ alignment: base.alignment, sp: base.sp, label: '' });
    const s = score(trial) + (isBase ? OPT.ladderStickiness * totalWeight : 0);
    if (!best || s > best.score) best = { set: trial, label: isBase ? 'ladder' : c.label, score: s };
  }
  const final = tuneMoves(best?.set ?? moved, targets, lookup, gameType, weather, team).set;

  const baseMoves = base.moves.filter((m): m is string => !!m);
  const finalMoves = final.moves.filter((m): m is string => !!m);
  const spreadChanged =
    final.alignment !== base.alignment ||
    Object.entries(final.sp).some(([k, v]) => base.sp[k as keyof SPSpread] !== v);

  return {
    base,
    set: final,
    fromLadder,
    movesIn: finalMoves.filter((m) => !baseMoves.includes(m)),
    movesOut: baseMoves.filter((m) => !finalMoves.includes(m)),
    spreadChanged,
    spreadLabel: spreadChanged ? (best?.label ?? 'ladder') : 'ladder',
    reasons: changeReasons(base, final, targets, gameType, weather, team),
  };
}
