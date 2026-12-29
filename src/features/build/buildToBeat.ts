/**
 * Build to beat: a full team of six (around any locked mons) designed for a
 * list of targets. The targets are separate threats met on the ladder, not
 * one opposing team.
 *
 *  1. Shortlist — every legal mon: its most common ladder set (plus a variant
 *     when a support move sits just outside its top four), or a generated one
 *     without ladder data (suggestedSet.ts). Ranked by how it does against the
 *     targets, the support it brings and how proven it is, with places kept
 *     for unproven mons that do well.
 *  2. Pair table — pairPlay for every two shortlisted mons vs. every target,
 *     in the weather/terrain one of the two sets.
 *  3. Search — beam search over WHOLE teams, then swaps while they help. A
 *     team scores for its best pair per target, the pair left when one of
 *     those is gone, 1v1 answers, stopping the target's own support, the
 *     wider meta, shared weaknesses and real-world pairings.
 *  4. The best teams that differ get their items settled (item clause), then
 *     their stat spreads tuned to the targets: the draft optimizer proposes
 *     benchmarks (outspeed, survive, KO), and one is taken only when the
 *     WHOLE team scores better for it and the gain can be named.
 *
 * Scores are estimates to rank teams by, never win rates.
 */
import type { DexLookup } from '../../data/dex';
import { baseSpeciesName } from '../../data/formes';
import type { UsageLookup } from '../../data/usage';
import { fieldOf, isTerrain, speedStateOf, type FieldState, type Weather } from '../../engine/autoField';
import { setViolations, type LegalityContext } from '../../engine/legality';
import { computeStats } from '../../engine/stats';
import { auditMatchup, type MatchupAudit } from '../../engine/threat';
import { effectiveness, TYPES } from '../../engine/typechart';
import { STAT_IDS, type ChampionsSet } from '../../engine/types';
import { metaWeights, rolesOf, usagePrior, type Role } from '../analysis/completer';
import { coverageScore, raceVerdict, type SpeedMode } from '../draft/benchPlan';
import { SEVERITY } from '../draft/gamePlan';
import type { Foe as SpreadFoe } from '../draft/moveTuning';
import { pairSynergy, setName } from '../draft/planInputs';
import { auditValue, changeReasons, spreadCandidates, type SetReason } from '../draft/setOptimizer';
import {
  answersOf,
  sourcesOf,
  stateOf,
  toActor,
  type Actor,
  type Answer,
  type Source,
  type SupportKind,
} from '../draft/support';
import { usageMonToSet } from '../meta/threatSet';
import { legalFormes, metaFoes, resolveSet, type ResolvedSet, type TypedFoe } from './suggestedSet';
import { pairPlay, toFighter, toFoe, type Fighter, type Foe, type PairPlay } from './pairPlay';

export const MAX_TARGETS = 6;
export const MAX_LOCKED = 4;
export const MAX_AVOIDED = 20;
const TEAM = 6;
const SHORTLIST = 42;
/** kept per support role whatever their matchups */
const PER_ROLE = 3;
const META_FOES = 16;
const BEAM = 24;
const SHOWN = 3;
/** members two shown teams must differ by */
const MIN_DIFFERENT = 2;
/** under this ladder share a mon is unproven */
const PROVEN = 0.005;
/** unproven mons shortlisted on matchups alone */
const WILDCARDS = 12;
/** usage a mon too new for the ladder is assumed to have: no evidence either way */
const NEW_USAGE = 0.02;
/** ladder share at which a support move outside the top four earns a variant */
const VARIANT_SHARE = 0.25;

const W = {
  pair: 1,
  /** best pair without either half of the first one */
  backup: 0.6,
  /** graded 1v1 answers (coverageScore, about -1..1.5) */
  answers: 0.3,
  /** stopping what the target sets up */
  deny: 0.35,
  /** the worst target counts again: one hole loses that game */
  weakest: 0.5,
  meta: 0.6,
  synergy: 1.2,
  strength: 0.35,
  role: 0.1,
  noMega: -0.3,
  fieldClash: -0.35,
  /** Tailwind and Trick Room on one team undo each other */
  speedClash: -0.25,
  sharedWeakness: -0.12,
  sameItem: -0.08,
};

/**
 * What a new spread is judged on besides the team score, which stops moving
 * once a target's best pair wins cleanly: this mon's own matchups with the
 * targets, and with the common meta so a benchmark can't gut the rest.
 */
const TUNE = {
  targets: 0.3,
  meta: 0.5,
  /** per SP moved off the usual spread */
  moved: 0.002,
  /** what a change must add: near-ties keep the spread people really use */
  minGain: 0.03,
};
/** passes over the team (a second one lets a mon hit two benchmarks) */
const TUNE_ROUNDS = 2;

const VARIANT_MOVES = new Set([
  'tailwind', 'trickroom', 'fakeout', 'followme', 'ragepowder', 'icywind', 'electroweb', 'taunt', 'helpinghand',
]);
const DENY_KINDS: SupportKind[] = ['trickRoom', 'tailwind', 'redirection', 'sleep', 'setup', 'screens'];
const MODES: SpeedMode[] = ['myTailwind', 'trickRoom'];
/** Items that stop status moves working or lock a set into one. */
const LOCKING = /^Choice |^Assault Vest$/;
/** final Speed (level 50) at or under which Trick Room is a plus */
const SLOW_SPEED = 90;
/** slow mons a Trick Room team has, setter included */
const ROOM_MONS = 3;
const FALLBACK_ITEMS = ['Sitrus Berry', 'Focus Sash', 'Lum Berry', 'Leftovers', 'Mental Herb'];

export type Style = 'Tailwind' | 'Trick Room' | 'Rain' | 'Sun' | 'Sand' | 'Snow' | 'Balance';

/** Something the target sets up, and who on the team stops it. */
export interface Denial {
  kind: SupportKind;
  via: string;
  answers: { index: number; answer: Answer }[];
}

export interface TargetPlan {
  name: string;
  /** its set is a guess: no ladder data */
  generated: boolean;
  /** indices into the team's sets */
  pair: [number, number];
  play: PairPlay;
  /** the pair to use when one of those two is gone */
  backup: { pair: [number, number]; play: PairPlay } | null;
  /** 1v1, with turn order */
  beats: number[];
  losesTo: number[];
  denials: Denial[];
  rating: 'good' | 'close' | 'bad';
}

export interface BuiltTeam {
  sets: ChampionsSet[];
  /** per mon: its usual spread and why it was changed (null = kept) */
  tuned: ({ from: Pick<ChampionsSet, 'alignment' | 'sp'>; reasons: SetReason[] } | null)[];
  names: string[];
  locked: boolean[];
  /** per mon: the set was worked out here, not taken from the ladder */
  generated: boolean[];
  style: Style;
  score: number;
  roles: Role[];
  plans: TargetPlan[];
  /** common ladder mons nothing on the team beats one-on-one */
  weakTo: string[];
}

export interface BuildInput {
  /** usage names of the mons to beat */
  targets: string[];
  locked: ChampionsSet[];
  /** usage names never to suggest (see isAvoided) */
  avoid?: string[];
  /** formes too new to have ladder data (see useNewFormes) */
  fresh?: ReadonlySet<string>;
  usage: UsageLookup;
  lookup: DexLookup;
  onProgress?: (percent: number) => void;
  cancelled?: () => boolean;
}

interface Cand {
  name: string;
  set: ChampionsSet;
  usage: number;
  /** how proven it is, 0..1.6 (usagePrior) */
  prior: number;
  generated: boolean;
  actor: Actor;
  roles: Role[];
  types: string[];
  /** weather/terrain its ability puts up */
  state?: FieldState;
  /** moves first in Trick Room more often than not */
  slow: boolean;
  locked: boolean;
}

const safeAudit = (a: ChampionsSet, b: ChampionsSet, state?: FieldState): MatchupAudit | null => {
  try {
    return auditMatchup(a, b, { gameType: 'Doubles', ...fieldOf(state) });
  } catch {
    return null; // forme or move the calc doesn't know
  }
};

const isWeather = (s: FieldState | undefined): s is Weather => !!s && !isTerrain(s);

interface Origin {
  locked: boolean;
  generated: boolean;
  prior: number;
}

function toCand(set: ChampionsSet, lookup: DexLookup, usage: UsageLookup, { locked, generated, prior }: Origin): Cand {
  const name = setName(set, lookup);
  const actor = toActor(name, set, lookup, usage);
  const species = lookup.getSpecies(name);
  const field = [...sourcesOf(actor, 'weather', lookup), ...sourcesOf(actor, 'terrain', lookup)].find((s) => !s.move);
  return {
    name,
    set,
    usage: usage.get(name)?.usage ?? 0,
    prior,
    generated,
    actor,
    roles: rolesOf(set),
    types: actor.types,
    state: field && stateOf(field),
    slow:
      !!species &&
      set.item !== 'Choice Scarf' &&
      computeStats(species.baseStats, set.sp, set.alignment).spe <= SLOW_SPEED,
    locked,
  };
}

/** The most common set, plus one with a support move the top four just misses. */
function candidateSets(name: string, usage: UsageLookup, lookup: DexLookup, foes: TypedFoe[]): ResolvedSet[] {
  const mon = usage.get(name);
  const found = resolveSet(name, lookup, usage, foes);
  if (!found || found.generated || !mon) return found ? [found] : [];
  const { set } = found;
  const out = [set];
  const extra = mon.moves
    .slice(4)
    .find(([m, share]) => share >= VARIANT_SHARE && VARIANT_MOVES.has(lookup.getMove(m)?.id ?? ''));
  if (extra && !(set.item && LOCKING.test(set.item))) {
    const attacks = set.moves.filter((m) => m && lookup.getMove(m)?.category !== 'Status');
    // Moves are in ladder order, so the last attack is the one it misses least.
    if (attacks.length > 1) {
      const drop = attacks[attacks.length - 1];
      out.push({ ...set, moves: set.moves.map((m) => (m === drop ? extra[0] : m)) as ChampionsSet['moves'] });
    }
  }
  return out.map((s) => ({ set: s, generated: false }));
}

interface TargetInfo {
  name: string;
  set: ChampionsSet;
  generated: boolean;
  foe: Foe;
  /** support worth stopping, with how much it matters (0..1) */
  support: { kind: SupportKind; src: Source; weight: number }[];
}

/** Everything a team score needs about `cands` (the shortlist, or one finished six). */
interface Tables {
  cands: Cand[];
  targets: TargetInfo[];
  audits: (MatchupAudit | null)[][];
  fighter: (i: number, t: number, state: FieldState | undefined) => Fighter | null;
  play: (a: number, b: number, t: number) => PairPlay | null;
  deny: number[][];
  verdicts: Record<'neutral' | 'myTailwind' | 'trickRoom', ReturnType<typeof verdictTable>>;
  meta: ReturnType<typeof verdictTable>;
  metaWeight: number[];
  synergy: number[][];
  /** [type][cand] 1 weak, -1 resists, 0 neutral */
  typing: { weight: number; row: number[] }[];
}

function verdictTable(audits: (MatchupAudit | null)[][], foes: number, mode: SpeedMode) {
  const mine = audits.map((row) => row.map((a) => a && raceVerdict(a, mode)));
  const flip = { safe: 'loses', shaky: 'shaky', loses: 'safe' } as const;
  const theirs = Array.from({ length: foes }, (_, j) => mine.map((row) => (row[j] ? flip[row[j]!] : null)));
  return { mine, theirs };
}

function makeTables(
  cands: Cand[],
  targets: TargetInfo[],
  metaSets: { set: ChampionsSet; usage: number }[],
  audits: (MatchupAudit | null)[][],
  metaAudits: (MatchupAudit | null)[][],
  typeWeights: Record<string, number>,
  usage: UsageLookup,
  lookup: DexLookup,
  /** the same team with only this one's spread different: reuse the rest */
  prev?: { x: Tables; changed: number },
): Tables {
  const n = cands.length;
  // Fighters by field, built when a pair first needs them.
  const fighters = new Map<string, Fighter | null>();
  const fighter = (i: number, t: number, state: FieldState | undefined): Fighter | null => {
    if (prev && i !== prev.changed) return prev.x.fighter(i, t, state);
    const key = `${i}|${t}|${state ?? ''}`;
    const known = fighters.get(key);
    if (known !== undefined) return known;
    const own = cands[i].state === state;
    const audit = !state || own ? audits[i][t] : safeAudit(cands[i].set, targets[t].set, state);
    const f = audit && toFighter(cands[i].actor, targets[t].foe, audit, lookup, isWeather(state) ? state : undefined);
    fighters.set(key, f);
    return f;
  };
  const plays = new Map<number, PairPlay | null>();
  const play = (a: number, b: number, t: number): PairPlay | null => {
    if (prev && a !== prev.changed && b !== prev.changed) return prev.x.play(a, b, t);
    const [i, j] = a < b ? [a, b] : [b, a];
    const key = (i * n + j) * targets.length + t;
    const known = plays.get(key);
    if (known !== undefined) return known;
    let out: PairPlay | null = null;
    // Only one mon can Mega Evolve per battle.
    if (!(cands[i].set.megaStone && cands[j].set.megaStone)) {
      const state = cands[i].state ?? cands[j].state;
      const x = fighter(i, t, state);
      const y = fighter(j, t, state);
      if (x && y) out = pairPlay(x, y, targets[t].foe);
    }
    plays.set(key, out);
    return out;
  };
  const deny = cands.map((c, i) =>
    prev && i !== prev.changed ? prev.x.deny[i] : targets.map((t, j) => {
      const duel = audits[i][j];
      if (!duel || !t.support.length) return 0;
      return t.support.reduce(
        (s, x) => s + x.weight * (answersOf(x.kind, c.actor, t.foe.actor, x.src, duel, lookup)[0]?.strength ?? 0),
        0,
      );
    }),
  );
  return {
    cands,
    targets,
    audits,
    fighter,
    play,
    deny,
    verdicts: {
      neutral: verdictTable(audits, targets.length, 'neutral'),
      myTailwind: verdictTable(audits, targets.length, 'myTailwind'),
      trickRoom: verdictTable(audits, targets.length, 'trickRoom'),
    },
    meta: verdictTable(metaAudits, metaSets.length, 'neutral'),
    metaWeight: metaSets.map((m) => m.usage),
    synergy: prev?.x.synergy ?? cands.map((a, i) => cands.map((b, j) => (i === j ? 0 : pairSynergy(a.name, b.name, usage)))),
    typing: prev?.x.typing ?? TYPES.map((t) => ({
      weight: typeWeights[t] ?? 0,
      row: cands.map((c) => {
        const e = effectiveness(t, c.types);
        return e > 1 ? 1 : e < 1 ? -1 : 0;
      }),
    })),
  };
}

const has = (c: Cand, id: string) => c.actor.moves.some((m) => m.id === id);

interface PairPick {
  pair: [number, number];
  play: PairPlay;
}

/** The best pair of `team` for target `t`, and the best one that survives losing either half. */
function bestPairs(team: number[], t: number, x: Tables): { best: PairPick | null; backup: PairPick | null } {
  const all: PairPick[] = [];
  for (let i = 0; i < team.length; i++)
    for (let j = i + 1; j < team.length; j++) {
      const play = x.play(team[i], team[j], t);
      // Steps are recorded for the lower index first.
      if (play) all.push({ pair: team[i] < team[j] ? [team[i], team[j]] : [team[j], team[i]], play });
    }
  if (!all.length) return { best: null, backup: null };
  const top = (list: PairPick[]) => list.reduce<PairPick | null>((b, p) => (b && b.play.value >= p.play.value ? b : p), null);
  const best = top(all)!;
  const without = best.pair.map((m) => top(all.filter((p) => !p.pair.includes(m))));
  const backup =
    without[0] && without[1] ? (without[0].play.value <= without[1].play.value ? without[0] : without[1]) : null;
  return { best, backup };
}

const NO_PAIR = -0.6;

function targetScore(team: number[], t: number, x: Tables): number {
  const { best, backup } = bestPairs(team, t, x);
  const only = x.targets.map((_, j) => (j === t ? 1 : 0));
  const cover = (mode: keyof Tables['verdicts']) =>
    coverageScore(team, x.verdicts[mode].mine, x.verdicts[mode].theirs, only);
  let answers = cover('neutral');
  for (const mode of MODES) {
    if (!team.some((i) => has(x.cands[i], mode === 'trickRoom' ? 'trickroom' : 'tailwind'))) continue;
    // Not always up, so it counts for half of what it adds.
    answers = Math.max(answers, (answers + cover(mode as 'myTailwind' | 'trickRoom')) / 2);
  }
  const deny = Math.max(0, ...team.map((i) => x.deny[i][t]));
  return (
    W.pair * (best?.play.value ?? NO_PAIR) +
    W.backup * (backup?.play.value ?? NO_PAIR) +
    W.answers * answers +
    W.deny * deny
  );
}

function teamScore(team: number[], x: Tables): number {
  const mons = team.map((i) => x.cands[i]);
  const each = x.targets.map((_, t) => targetScore(team, t, x));
  let score = each.reduce((a, b) => a + b, 0) / each.length + W.weakest * Math.min(...each);
  score += W.meta * coverageScore(team, x.meta.mine, x.meta.theirs, x.metaWeight);

  let syn = 0;
  let pairs = 0;
  for (let i = 0; i < team.length; i++)
    for (let j = i + 1; j < team.length; j++) {
      syn += x.synergy[team[i]][team[j]];
      pairs++;
    }
  if (pairs) score += (W.synergy * syn) / pairs;
  // Same prior as the completer: keeps fringe picks out, flat among proven ones.
  score += W.strength * mons.reduce((s, m) => s + m.prior, 0) / mons.length;
  score += W.role * new Set(mons.flatMap((m) => m.roles)).size;
  if (!mons.some((m) => m.set.megaStone)) score += W.noMega;

  const states = new Set(mons.flatMap((m) => m.state ?? []));
  const weathers = [...states].filter((s) => !isTerrain(s)).length;
  score += W.fieldClash * (Math.max(0, weathers - 1) + Math.max(0, states.size - weathers - 1));

  if (mons.some((m) => has(m, 'tailwind')) && mons.some((m) => has(m, 'trickroom'))) score += W.speedClash;

  for (const { weight, row } of x.typing) {
    const net = team.reduce((s, i) => s + row[i], 0);
    if (net > 1) score += W.sharedWeakness * weight * (net - 1);
  }
  const items = mons.flatMap((m) => m.set.item ?? []);
  score += W.sameItem * (items.length - new Set(items).size);
  return score;
}

/** Whether `c` can join: species clause, two megas at most (nobody brings three). */
function fits(team: number[], c: number, cands: Cand[]): boolean {
  if (team.some((i) => cands[i].set.species === cands[c].set.species)) return false;
  return !cands[c].set.megaStone || team.filter((i) => cands[i].set.megaStone).length < 2;
}

function styleOf(mons: Cand[]): Style {
  if (mons.some((m) => has(m, 'trickroom')) && mons.filter((m) => m.slow).length >= ROOM_MONS) return 'Trick Room';
  const weather = mons.map((m) => m.state).find(isWeather);
  // A setter alone isn't a weather team; the style is what the team moves with.
  if (mons.some((m) => has(m, 'tailwind'))) return 'Tailwind';
  return (weather as Style | undefined) ?? 'Balance';
}

interface Found {
  team: number[];
  score: number;
}

/**
 * Settle the item clause: locked mons and megas keep theirs, then the most
 * used mon gets its usual item and the rest take their next most common one.
 */
export function settleItems(
  sets: ChampionsSet[],
  fixed: boolean[],
  usage: UsageLookup,
  lookup: DexLookup,
  ctx: LegalityContext,
): ChampionsSet[] {
  const taken = new Set(sets.flatMap((s, i) => ((fixed[i] || s.megaStone) && s.item ? [s.item] : [])));
  const share = (i: number) => usage.get(setName(sets[i], lookup))?.usage ?? 0;
  const out = [...sets];
  const order = sets.map((_, i) => i).filter((i) => !fixed[i] && !sets[i].megaStone).sort((a, b) => share(b) - share(a));
  for (const i of order) {
    const set = sets[i];
    const status = set.moves.some((m) => m && lookup.getMove(m)?.category === 'Status');
    const usual = set.item ? [set.item] : [];
    const others = (usage.get(setName(set, lookup))?.items ?? []).map(([n]) => n);
    const item = [...usual, ...others, ...FALLBACK_ITEMS].find((name, k) => {
      const it = lookup.getItem(name);
      if (!it || taken.has(it.name)) return false;
      if (k >= usual.length && ((status && LOCKING.test(it.name)) || lookup.stoneFormes(it).length)) return false;
      return !setViolations({ ...set, item: it.name }, ctx).some((v) => v.code.startsWith('item'));
    });
    const { item: _old, ...bare } = set;
    out[i] = item ? { ...bare, item } : bare;
    if (item) taken.add(item);
  }
  return out;
}

/** Leaving out a species leaves out its megas too; leaving out a mega, only that mega. */
export const isAvoided = (name: string, avoid: string[], lookup: DexLookup): boolean =>
  avoid.includes(name) || avoid.includes(baseSpeciesName(name, lookup));

const pause = () => new Promise((r) => setTimeout(r, 0));

/** The best few teams for these targets, best first; null when cancelled. */
export async function buildToBeat(input: BuildInput): Promise<BuiltTeam[] | null> {
  const { usage, lookup, cancelled } = input;
  const progress = (p: number) => input.onProgress?.(Math.round(p));
  const ctx = lookup.legalityContext();

  const metaTypes = metaFoes(usage, lookup);
  const targets = input.targets.slice(0, MAX_TARGETS).flatMap((name): TargetInfo[] => {
    const found = resolveSet(name, lookup, usage, metaTypes);
    if (!found) return [];
    const { set, generated } = found;
    const actor = toActor(name, set, lookup, usage);
    const support = DENY_KINDS.flatMap((kind) => {
      const src = sourcesOf(actor, kind, lookup, true)[0];
      return src ? [{ kind, src, weight: SEVERITY[kind] * src.carry }] : [];
    });
    return [{ name, set, generated, foe: toFoe(actor), support }];
  });
  if (!targets.length) return [];

  // 1. Everyone legal, at real sets, against the targets.
  const locked = input.locked.slice(0, MAX_LOCKED).map((s) =>
    toCand(s, lookup, usage, {
      locked: true,
      generated: !!resolveSet(setName(s, lookup), lookup, usage, metaTypes)?.generated,
      prior: usagePrior(1),
    }),
  );
  const lockedSpecies = new Set(locked.map((c) => c.set.species));
  const metaWeight = metaTypes.reduce((n, f) => n + f.weight, 0);
  // Generated attacks are picked for the meta, leaning towards the targets.
  const hitTypes = [
    ...metaTypes,
    ...targets.map((t) => ({ types: t.foe.actor.types, weight: (0.5 * metaWeight) / targets.length })),
  ];
  const priorOf = (name: string) =>
    usagePrior(usage.get(name)?.usage ?? (input.fresh?.has(name) ? NEW_USAGE : 0));
  const pool = legalFormes(lookup)
    .filter((s) => !isAvoided(s.name, input.avoid ?? [], lookup))
    .flatMap((s) => candidateSets(s.name, usage, lookup, hitTypes).map((x) => ({ ...x, prior: priorOf(s.name) })))
    .filter(({ set }) => !lockedSpecies.has(set.species) && setViolations(set, ctx).length === 0)
    .map(({ set, generated, prior }) => toCand(set, lookup, usage, { locked: false, generated, prior }));
  const everyone = [...locked, ...pool];
  const audits: (MatchupAudit | null)[][] = [];
  for (const [i, c] of everyone.entries()) {
    audits.push(targets.map((t) => safeAudit(c.set, t.set)));
    if (i % 10 === 0) {
      progress((i / everyone.length) * 25);
      await pause();
      if (cancelled?.()) return null;
    }
  }
  const VAL = { safe: 1, shaky: 0.2, loses: -0.5 };
  const solo = everyone.map((c, i) => {
    let s = 0;
    for (const a of audits[i]) {
      if (!a) continue;
      const v = (mode: SpeedMode) => VAL[raceVerdict(a, mode)];
      s += v('neutral') + 0.25 * (Math.max(v('neutral'), v('myTailwind'), v('trickRoom')) - v('neutral'));
      s += 0.3 * Math.min(1, (a.outgoing?.maxPercent ?? 0) / 100);
    }
    return s / targets.length + 0.15 * c.roles.length;
  });
  const free = everyone.map((_, i) => i).filter((i) => !everyone[i].locked);
  const proven = (i: number) => solo[i] + 0.5 * everyone[i].prior;
  const ranked = [...free].sort((a, b) => proven(b) - proven(a));
  const wild = free.filter((i) => everyone[i].usage < PROVEN).sort((a, b) => solo[b] - solo[a]);
  const keep = new Set([...locked.keys(), ...ranked.slice(0, SHORTLIST), ...wild.slice(0, WILDCARDS)]);
  const support: ((c: Cand) => boolean)[] = [
    (c) => has(c, 'fakeout'),
    (c) => has(c, 'tailwind'),
    (c) => has(c, 'trickroom'),
    (c) => has(c, 'followme') || has(c, 'ragepowder'),
    (c) => c.actor.ability === 'Intimidate',
  ];
  for (const role of support) for (const i of ranked.filter((k) => role(everyone[k])).slice(0, PER_ROLE)) keep.add(i);
  const chosen = [...keep].sort((a, b) => a - b); // locked mons stay first
  const cands = chosen.map((i) => everyone[i]);

  // The wider meta, minus the targets themselves.
  const metaSets = usage.mons
    .filter((m) => !targets.some((t) => t.name === m.name))
    .slice(0, META_FOES)
    .flatMap((m) => {
      const set = usageMonToSet(m, lookup);
      return set ? [{ name: m.name, set, usage: m.usage }] : [];
    });
  const metaAudits: (MatchupAudit | null)[][] = [];
  for (const [i, c] of cands.entries()) {
    metaAudits.push(metaSets.map((m) => safeAudit(c.set, m.set)));
    if (i % 4 === 0) {
      progress(25 + (i / cands.length) * 25);
      await pause();
      if (cancelled?.()) return null;
    }
  }

  // 2. Every pair vs. every target.
  const typeWeights = metaWeights(usage, lookup).attacking;
  const x = makeTables(
    cands, targets, metaSets, chosen.map((i) => audits[i]), metaAudits, typeWeights, usage, lookup,
  );
  for (let i = 0; i < cands.length; i++) {
    for (let j = i + 1; j < cands.length; j++) for (let t = 0; t < targets.length; t++) x.play(i, j, t);
    progress(50 + (i / cands.length) * 25);
    await pause();
    if (cancelled?.()) return null;
  }

  // 3. Search, once freely and once per way of controlling Speed.
  const scores = new Map<string, number>();
  const score = (team: number[]) => {
    const key = team.join();
    let s = scores.get(key);
    if (s === undefined) scores.set(key, (s = teamScore(team, x)));
    return s;
  };
  const with1 = (team: number[], c: number) => [...team, c].sort((a, b) => a - b);
  const start = locked.map((_, i) => i);
  const modes: ((c: Cand) => boolean)[] = [
    () => true,
    (c) => has(c, 'tailwind'),
    (c) => has(c, 'trickroom'),
    (c) => isWeather(c.state),
  ];
  const found = new Map<string, Found>();
  for (const [m, need] of modes.entries()) {
    const room = m === 2;
    // Trick Room also needs slow mons: keep enough free slots for them.
    const ok = (team: number[]) =>
      team.some((i) => need(cands[i])) &&
      (!room || team.filter((i) => cands[i].slow).length + TEAM - team.length >= ROOM_MONS);
    let beam: number[][] = [start];
    while (beam[0] && beam[0].length < TEAM) {
      const next = new Map<string, number[]>();
      for (const team of beam)
        for (let c = locked.length; c < cands.length; c++) {
          if (!fits(team, c, cands)) continue;
          const t = with1(team, c);
          // The required piece goes in first, so the rest is built around it.
          if (ok(t)) next.set(t.join(), t);
        }
      beam = [...next.values()].sort((a, b) => score(b) - score(a)).slice(0, beam[0].length < 2 ? BEAM * 3 : BEAM);
      await pause();
      if (cancelled?.()) return null;
    }
    // Swap one member at a time while it helps.
    for (const first of beam.slice(0, 6)) {
      let team = first;
      for (let moved = true; moved; ) {
        moved = false;
        let best = team;
        for (const out of team) {
          if (cands[out].locked) continue;
          const rest = team.filter((i) => i !== out);
          for (let c = locked.length; c < cands.length; c++) {
            if (c === out || !fits(rest, c, cands)) continue;
            const t = with1(rest, c);
            if (ok(t) && score(t) > score(best) + 1e-9) best = t;
          }
        }
        if (best !== team) [team, moved] = [best, true];
      }
      found.set(team.join(), { team, score: score(team) });
      await pause();
      if (cancelled?.()) return null;
    }
    for (const team of beam) found.set(team.join(), { team, score: score(team) });
    progress(75 + ((m + 1) / modes.length) * 10);
  }

  // 4. The best teams that are really different, a new style first.
  const all = [...found.values()].sort((a, b) => b.score - a.score);
  const picked: Found[] = [];
  const styles = new Set<Style>();
  const styleFor = (f: Found) => styleOf(f.team.map((i) => cands[i]));
  const differs = (f: Found) =>
    picked.every((p) => f.team.filter((i) => !p.team.some((k) => cands[k].set.species === cands[i].set.species)).length >= MIN_DIFFERENT);
  for (const fresh of [true, false])
    for (const f of all) {
      if (picked.length >= SHOWN) break;
      if (!differs(f) || (fresh && styles.has(styleFor(f)))) continue;
      picked.push(f);
      styles.add(styleFor(f));
    }

  const asFoe = (name: string, set: ChampionsSet): SpreadFoe => ({
    name,
    set,
    types: lookup.getSpecies(name)?.types ?? [],
    weight: 1,
  });
  const targetFoes = targets.map((t) => asFoe(t.name, t.set));
  const commonFoes = metaSets.map((m) => asFoe(m.name, m.set));

  const targetNames = new Set(targets.map((t) => t.name));

  const built: BuiltTeam[] = [];
  for (const [k, f] of picked.entries()) {
    const before = f.team.map((i) => cands[i]);
    const usual = settleItems(before.map((c) => c.set), before.map((c) => c.locked), usage, lookup, ctx);
    let mons = usual.map((s, i) => toCand(s, lookup, usage, before[i]));
    const same = usual.map((s, i) => s.item === before[i].set.item);
    let own = mons.map((c, i) => (same[i] ? x.audits[f.team[i]] : targets.map((t) => safeAudit(c.set, t.set))));
    let ownMeta = mons.map((c, i) => (same[i] ? metaAudits[f.team[i]] : metaSets.map((m) => safeAudit(c.set, m.set))));
    let y = makeTables(mons, targets, metaSets, own, ownMeta, typeWeights, usage, lookup);
    const team = mons.map((_, i) => i);
    let score = teamScore(team, y);

    // Weather a teammate sets for this one's Speed ability.
    const states = mons.map((c) => c.state);
    const weatherFor = (c: Cand): Weather | undefined => {
      const w = speedStateOf(c.set.ability);
      return isWeather(w) && states.includes(w) ? w : undefined;
    };
    const reasonsFor = (i: number, set: ChampionsSet): SetReason[] => {
      const why = (foes: SpreadFoe[]) => changeReasons(usual[i], set, foes, 'Doubles', weatherFor(mons[i]));
      return [...why(targetFoes), ...why(commonFoes).filter((r) => r.kind === 'cost')];
    };
    const own1v1 = (i: number, o: (MatchupAudit | null)[], om: (MatchupAudit | null)[], set: ChampionsSet) => {
      const mean = (list: (MatchupAudit | null)[], weight: (j: number) => number) => {
        let sum = 0;
        let total = 0;
        list.forEach((a, j) => {
          if (!a) return;
          sum += weight(j) * auditValue(a);
          total += weight(j);
        });
        return total ? sum / total : 0;
      };
      const moved = STAT_IDS.reduce((n, id) => n + Math.max(0, set.sp[id] - usual[i].sp[id]), 0);
      return TUNE.targets * mean(o, () => 1) + TUNE.meta * mean(om, (j) => metaSets[j].usage) - TUNE.moved * moved;
    };
    const swap = <T>(list: T[], i: number, v: T) => list.map((o, j) => (j === i ? v : o));

    for (let round = 0; round < TUNE_ROUNDS; round++) {
      let changed = false;
      for (const i of team) {
        const set = mons[i].set;
        const species = lookup.getSpecies(mons[i].name);
        if (!species) continue;
        const now = score + own1v1(i, own[i], ownMeta[i], set);
        let top = now + TUNE.minGain;
        let best: { mons: Cand[]; own: typeof own; ownMeta: typeof ownMeta; y: Tables; score: number } | null = null;
        for (const cand of spreadCandidates(set, species, targetFoes, lookup, usage, 'Doubles', weatherFor(mons[i]))) {
          const trial: ChampionsSet = { ...set, alignment: cand.alignment, sp: cand.sp };
          if (!worthIt(reasonsFor(i, trial), targetNames)) continue;
          const m = swap(mons, i, toCand(trial, lookup, usage, mons[i]));
          const o = swap(own, i, targets.map((t) => safeAudit(trial, t.set)));
          const om = swap(ownMeta, i, metaSets.map((t) => safeAudit(trial, t.set)));
          const z = makeTables(m, targets, metaSets, o, om, typeWeights, usage, lookup, { x: y, changed: i });
          const total = teamScore(team, z);
          const value = total + own1v1(i, o[i], om[i], trial);
          if (value <= top) continue;
          top = value;
          best = { mons: m, own: o, ownMeta: om, y: z, score: total };
        }
        if (best) {
          ({ mons, own, ownMeta, y, score } = best);
          changed = true;
        }
        progress(85 + ((k + (round + (i + 1) / team.length) / TUNE_ROUNDS) / picked.length) * 15);
        await pause();
        if (cancelled?.()) return null;
      }
      if (!changed) break;
    }

    built.push({
      sets: mons.map((c) => c.set),
      tuned: mons.map((c, i) => {
        const { alignment, sp } = usual[i];
        return c.set === usual[i] ? null : { from: { alignment, sp }, reasons: reasonsFor(i, c.set) };
      }),
      names: mons.map((c) => c.name),
      locked: mons.map((c) => c.locked),
      generated: mons.map((c) => c.generated),
      style: styleOf(before),
      score,
      roles: [...new Set(mons.flatMap((c) => c.roles))],
      plans: targets.flatMap((_, t) => explain(team, t, y, lookup) ?? []),
      weakTo: metaSets.filter((_, j) => !team.some((i) => y.meta.mine[i][j] === 'safe')).map((m) => m.name),
    });
  }
  progress(100);
  return built.sort((a, b) => b.score - a.score);
}

/**
 * A spread change has to be a clear win: something gained on a target, nothing
 * lost on any target, and no more lost to common mons than was gained. Scores
 * alone let big shifts through that bought one benchmark with several KOs.
 */
export function worthIt(reasons: SetReason[], targets: Set<string>): boolean {
  const gains = reasons.filter((r) => r.kind === 'gain').length;
  const costs = reasons.filter((r) => r.kind === 'cost');
  return gains > 0 && !costs.some((r) => targets.has(r.foe)) && costs.length <= gains;
}

/** Below these a target is "close" / "bad" (see pairPlay's values). */
const GOOD = 0.8;
const CLOSE = 0.45;

function explain(team: number[], t: number, x: Tables, lookup: DexLookup): TargetPlan | null {
  const { best, backup } = bestPairs(team, t, x);
  if (!best) return null;
  const target = x.targets[t];
  const v = x.verdicts.neutral.mine;
  const value = best.play.value;
  return {
    name: target.name,
    generated: target.generated,
    pair: best.pair,
    play: best.play,
    backup,
    beats: team.filter((i) => v[i][t] === 'safe'),
    losesTo: team.filter((i) => v[i][t] === 'loses'),
    denials: target.support.map(({ kind, src }) => ({
      kind,
      via: src.via,
      answers: team
        .flatMap((i) => {
          const duel = x.audits[i][t];
          const answer = duel && answersOf(kind, x.cands[i].actor, target.foe.actor, src, duel, lookup)[0];
          return answer ? [{ index: i, answer }] : [];
        })
        .sort((a, b) => b.answer.strength - a.answer.strength),
    })),
    rating: value >= GOOD && (backup?.play.value ?? -1) >= CLOSE ? 'good' : value >= CLOSE ? 'close' : 'bad',
  };
}
