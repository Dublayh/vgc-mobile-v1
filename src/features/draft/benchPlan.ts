/**
 * Draft-league bring planner: each coach owns a roster of up to 10 and
 * brings 6 of them to a set (then picks 4 per game). Given both rosters:
 *
 *  1. buildMatchupMatrix — every my-mon × their-mon pair audited with the
 *     engine's 1v1 `auditMatchup` (real calcs), judged by `raceVerdict`
 *     (turn order decides even trades). Chunked so the UI can paint progress.
 *  2. planBring (pure) — enumerates every 6-of-10 subset (210) per side:
 *     - THEIR likely 6: each subset scored by how well it handles MY whole
 *       roster (they know it: open team sheets) + meta strength + roles +
 *       ladder teammate synergy − redundant megas, turned into a softmax
 *       distribution. A mon's "bring likelihood" is the probability mass of
 *       the subsets that contain it.
 *     - MY best 6: each subset scored against THEIR roster weighted by those
 *       bring likelihoods (equivalent to the expectation over their likely
 *       sheets, because the score is linear in the opponent weights).
 *  Locks ("definitely in" / "out") constrain either side's enumeration.
 *
 *  3. Speed control (optional `SpeedContext`, built in gamePlan.ts): a sheet
 *     that can put up Tailwind / Trick Room earns part of what its matchups
 *     GAIN under that field, discounted by how well the other side stops the
 *     setter; it pays part of what it LOSES under the fields they can set,
 *     discounted by its own answers. So setters, slow mons, Taunt and Fake
 *     Out all count for what they do in THIS pairing.
 *
 *  4. Team weather and terrain work the same way: one matrix re-audited per
 *     field either roster can set (damage, Swift Swim-style Speed, Grassy
 *     Glide's priority, Psychic Terrain blocking priority), so an abuser is
 *     worth more on a sheet that also has its setter.
 *  5. Spread moves: a 1v1 only sees half of what they do, so a sheet's two
 *     best spread attackers add the damage they'd do to the second foe.
 *
 * Heuristic, like every audit: verdicts are 1v1 with best moves; other
 * support value is approximated via roles. Every cell is a reproducible calc.
 */
import { isTerrain, type FieldState } from '../../engine/autoField';
import { auditMatchup, type AuditContext, type Hit, type MatchupAudit } from '../../engine/threat';
import type { ChampionsSet } from '../../engine/types';
import type { Role, Verdict } from '../analysis/completer';

export type Lock = 'auto' | 'in' | 'out';

export interface PlanMon {
  /** forme display name (mega forme if the set is a mega) */
  name: string;
  set: ChampionsSet;
  /** holds a mega stone but isn't the one Mega Evolving here */
  stone?: boolean;
  /** ladder usage share 0..1 (0 when unknown) */
  usage: number;
  roles: Role[];
}

export interface PlanSide {
  mons: PlanMon[];
  /** per-mon lock, same order as mons (missing = auto) */
  locks?: Lock[];
  /** symmetric [i][j] ladder co-occurrence 0..1 (missing = none) */
  synergy?: number[][];
}

/**
 * mine[i][j] = verdict of MY mon i vs THEIR mon j (my perspective),
 * theirs[j][i] = verdict of THEIR mon j vs MY mon i (their perspective).
 * null = uncalcable pair.
 */
export interface MatchupMatrix {
  mine: (Verdict | null)[][];
  theirs: (Verdict | null)[][];
  audits: (MatchupAudit | null)[][]; // [mine][theirs], my perspective
}

const VALUE: Record<Verdict, number> = { safe: 1, shaky: 0, loses: -1 };
const val = (v: Verdict | null | undefined) => (v ? VALUE[v] : 0);

/* ----------------------------------------------------- speed control */

/** Who has speed control up. 'mine'/'theirs' = from my side of the table. */
export type SpeedMode = 'neutral' | 'myTailwind' | 'theirTailwind' | 'trickRoom';

export interface SetterInfo {
  /** odds each mon carries the move if brought (0 = not a setter) */
  carry: number[];
  /** [setter][foe] how well that foe stops it, 0..1 */
  stopped: number[][];
}
export interface SpeedSide {
  tailwind: SetterInfo;
  trickRoom: SetterInfo;
}
export interface StateField {
  state: FieldState;
  /** every pair re-audited with it up */
  matrix: MatchupMatrix;
  verdicts: SpeedContext['verdicts'];
  /** who can set THIS field, and how well a foe's own overrides it */
  mine: SetterInfo;
  theirs: SetterInfo;
}
export interface SpeedContext {
  verdicts: Record<SpeedMode, Pick<MatchupMatrix, 'mine' | 'theirs'>>;
  mine: SpeedSide;
  theirs: SpeedSide;
  fields: StateField[];
}

/** >0 I act first, <0 they do, 0 = Speed tie. `a` is a neutral-field audit, my side. */
export function turnOrder(a: Pick<MatchupAudit, 'mySpeed' | 'theirSpeed'>, mode: SpeedMode): number {
  const diff =
    a.mySpeed * (mode === 'myTailwind' ? 2 : 1) - a.theirSpeed * (mode === 'theirTailwind' ? 2 : 1);
  return mode === 'trickRoom' ? -diff : diff;
}

const turnsToKO = (hit: { maxPercent: number } | null) =>
  hit && hit.maxPercent > 0 ? Math.ceil(100 / hit.maxPercent) : Infinity;

/**
 * Who wins the damage race, turn order included. The engine's audit verdict
 * calls nearly every even trade "shaky" whoever moves first, which hides what
 * Tailwind and Trick Room do. Here:
 *   even trade            → whoever moves first wins it
 *   one turn behind       → close if the loser at least gets its hits in
 *                           first (a partner can finish), else a clean loss
 *   two or more behind    → a loss whatever the Speed
 * "First" is the priority bracket of a move that still gets the KO that turn,
 * then Speed: a priority finish beats Tailwind and Trick Room alike. Sucker
 * Punch only counts halfway (the foe can just not attack).
 * Symmetric: my win is their loss.
 */
export function raceVerdict(a: MatchupAudit, mode: SpeedMode = 'neutral', opts: RaceOptions = {}): Verdict {
  const sure = race(a, mode, (h) => !!opts.noPriority || !!h.guess, opts.without);
  if (opts.noPriority) return sure;
  return sure === race(a, mode, () => false, opts.without) ? sure : 'shaky';
}

export interface RaceOptions {
  /** judge on Speed alone */
  noPriority?: boolean;
  /** my set without this move */
  without?: string;
}

/**
 * The bracket a side can finish in: its best hit first, then a last hit that
 * completes `total` turns of damage, thrown on turn `on`.
 */
export function finisher(hits: Hit[] | undefined, best: number, total: number, on: number): Hit | null {
  let top: Hit | null = null;
  for (const h of hits ?? []) {
    if ((h.once && on > 1) || (total - 1) * best + h.maxPercent < 100) continue;
    if (!top || h.priority > top.priority) top = h;
  }
  return top;
}

function race(a: MatchupAudit, mode: SpeedMode, flat: (h: Hit) => boolean, without?: string): Verdict {
  const flatten = (hits?: Hit[]) => hits?.map((h) => (flat(h) ? { ...h, priority: Math.min(0, h.priority) } : h));
  const outHits = flatten(without ? a.outgoingHits?.filter((h) => h.move !== without) : a.outgoingHits);
  const inHits = flatten(a.incomingHits);
  const outgoing = without
    ? (outHits ?? []).reduce<Hit | null>((b, h) => (b && b.maxPercent >= h.maxPercent ? b : h), null)
    : a.outgoing;
  const mine = turnsToKO(outgoing);
  const theirs = turnsToKO(a.incoming);
  if (Math.abs(mine - theirs) > 1) return mine < theirs ? 'safe' : 'loses';
  const on = Math.min(mine, theirs);
  const bracket = (hits: Hit[] | undefined, best: { maxPercent: number } | null, total: number) =>
    finisher(hits, best?.maxPercent ?? 0, total, on)?.priority ?? 0;
  const order =
    on === Infinity ? 0 : bracket(outHits, outgoing, mine) - bracket(inHits, a.incoming, theirs) || turnOrder(a, mode);
  if (mine === theirs) {
    if (mine === Infinity || order === 0) return 'shaky';
    return order > 0 ? 'safe' : 'loses';
  }
  const ahead = mine < theirs;
  const loserFirst = ahead ? order < 0 : order > 0;
  if (Math.abs(mine - theirs) === 1 && loserFirst) return 'shaky';
  return ahead ? 'safe' : 'loses';
}

const FLIP: Record<Verdict, Verdict> = { safe: 'loses', shaky: 'shaky', loses: 'safe' };

/** Verdicts under a speed field (pairs without an audit keep the neutral verdict). */
export function verdictsUnder(m: MatchupMatrix, mode: SpeedMode): Pick<MatchupMatrix, 'mine' | 'theirs'> {
  if (mode === 'neutral') return { mine: m.mine, theirs: m.theirs };
  const race = m.audits.map((row) => row.map((a) => a && raceVerdict(a, mode)));
  return {
    mine: m.mine.map((row, i) => row.map((v, j) => race[i][j] ?? v)),
    theirs: m.theirs.map((row, j) => row.map((v, i) => (race[i][j] ? FLIP[race[i][j]!] : v))),
  };
}

/* ----------------------------------------------------------- matrix */

export interface MatrixOptions {
  onProgress?: (percent: number) => void;
  cancelled?: () => boolean;
}

const safeAudit = (a: ChampionsSet, b: ChampionsSet, ctx: AuditContext): MatchupAudit | null => {
  try {
    return auditMatchup(a, b, ctx);
  } catch {
    return null;
  }
};

/** The matrix with my mon `i` re-audited on another set (one row; synchronous). */
export function withMySet(
  m: MatchupMatrix,
  i: number,
  set: ChampionsSet,
  theirs: ChampionsSet[],
  ctx: AuditContext,
): MatchupMatrix {
  const row = theirs.map((t) => safeAudit(set, t, ctx));
  const race = row.map((a) => a && raceVerdict(a));
  return {
    mine: m.mine.map((r, k) => (k === i ? race : r)),
    audits: m.audits.map((r, k) => (k === i ? row : r)),
    theirs: m.theirs.map((r, j) => r.map((v, k) => (k === i ? race[j] && FLIP[race[j]!] : v))),
  };
}

/** The whole matrix at once, for a field picked in the UI (100 pairs at most). */
export function matchupMatrixNow(mine: ChampionsSet[], theirs: ChampionsSet[], ctx: AuditContext): MatchupMatrix {
  const empty: MatchupMatrix = {
    mine: mine.map(() => theirs.map(() => null)),
    theirs: theirs.map(() => mine.map(() => null)),
    audits: mine.map(() => theirs.map(() => null)),
  };
  return mine.reduce((m, set, i) => withMySet(m, i, set, theirs, ctx), empty);
}

export async function buildMatchupMatrix(
  mine: ChampionsSet[],
  theirs: ChampionsSet[],
  ctx: AuditContext,
  opts: MatrixOptions = {},
): Promise<MatchupMatrix | null> {
  const m: MatchupMatrix = {
    mine: mine.map(() => theirs.map(() => null)),
    theirs: theirs.map(() => mine.map(() => null)),
    audits: mine.map(() => theirs.map(() => null)),
  };
  for (let i = 0; i < mine.length; i++) {
    if (opts.cancelled?.()) return null;
    for (let j = 0; j < theirs.length; j++) {
      const a = safeAudit(mine[i], theirs[j], ctx);
      m.audits[i][j] = a;
      const v = a && raceVerdict(a);
      m.mine[i][j] = v;
      m.theirs[j][i] = v && FLIP[v];
    }
    opts.onProgress?.(Math.round(((i + 1) / mine.length) * 100));
    await new Promise((r) => setTimeout(r, 0));
  }
  return opts.cancelled?.() ? null : m;
}

/* ------------------------------------------------------------ scoring */

export const PLAN_WEIGHTS = {
  /**
   * per foe, answers sorted best-first count [1, 0.35, 0.15]: only 4 of the
   * 6 play each game, so a second and third answer keep mattering (a flat
   * "has 2 answers" bonus saturated and let roles decide).
   */
  depth: [1, 0.35, 0.15],
  /** share of the bring that a foe beats outright */
  pressure: 0.8,
  /** per distinct role (Fake Out / speed control / redirection / Intimidate) */
  role: 0.12,
  /** × mean pairwise ladder co-occurrence */
  synergy: 0.5,
  /** each mega beyond the first (only one can Mega Evolve per battle) */
  extraMega: -0.35,
  /** × mean meta strength (usage capped at 8%) — opponent prediction */
  strengthTheirs: 0.4,
  /** × mean meta strength — my pick (matchups should dominate) */
  strengthMine: 0.15,
  /** share of a speed field's coverage swing a sheet earns / pays */
  speedControl: 0.5,
  /** how much a perfect answer cuts the odds a speed field goes up */
  speedStopped: 0.7,
  /** same for weather and terrain: abilities set it for free, so it counts for more */
  field: 0.8,
  /** × damage share (0..1) of a sheet's two best spread attackers */
  spread: 0.25,
  /** softmax temperature over subset scores */
  temperature: 0.08,
};

const strength = (usage: number) => Math.min(usage, 0.08) / 0.08;

/**
 * How well `bring` (indices into side A) handles side B's mons, weighted:
 * per foe, its best three answers (graded, see PLAN_WEIGHTS.depth) minus how
 * much of the bring it beats outright. Returns a weighted mean over foes.
 */
export function coverageScore(
  bring: number[],
  aVsB: (Verdict | null)[][],
  bVsA: (Verdict | null)[][],
  weights: number[],
): number {
  let total = 0;
  let wsum = 0;
  for (let t = 0; t < weights.length; t++) {
    const w = weights[t];
    if (w <= 0) continue;
    let beatenBy = 0;
    const vals: number[] = [];
    for (const s of bring) {
      vals.push(val(aVsB[s][t]));
      if (bVsA[t][s] === 'safe') beatenBy++;
    }
    vals.sort((a, b) => b - a);
    let score = -PLAN_WEIGHTS.pressure * (bring.length ? beatenBy / bring.length : 0);
    PLAN_WEIGHTS.depth.forEach((w, k) => (score += w * (vals[k] ?? 0)));
    total += w * score;
    wsum += w;
  }
  return wsum ? total / wsum : 0;
}

/**
 * Odds side A gets a speed field up: its best setter in `bring`, cut by the
 * best answer among side B's mons (weighted by the odds each is there).
 */
export function setterOdds(info: SetterInfo, setters: [number, number][], foes: [number, number][]): number {
  let best = 0;
  for (const [s, w] of setters) {
    const p = w * info.carry[s];
    if (p <= best) continue;
    let stop = 0;
    for (const [f, fw] of foes) stop = Math.max(stop, fw * info.stopped[s][f]);
    best = Math.max(best, p * (1 - PLAN_WEIGHTS.speedStopped * stop));
  }
  return best;
}

/** What speed control adds to / takes from one sheet (see the file header). */
function speedScore(
  bring: number[],
  neutral: number,
  weights: number[],
  speed: SpeedContext,
  who: 'mine' | 'theirs',
): number {
  const other = who === 'mine' ? 'theirs' : 'mine';
  const cover = (mode: SpeedMode) =>
    coverageScore(bring, speed.verdicts[mode][who], speed.verdicts[mode][other], weights) - neutral;
  const own = bring.map((i): [number, number] => [i, 1]);
  const foes = weights.map((w, j): [number, number] => [j, w]);
  const ownTW = who === 'mine' ? 'myTailwind' : 'theirTailwind';
  const foeTW = who === 'mine' ? 'theirTailwind' : 'myTailwind';
  let gain = 0;
  let harm = 0;
  for (const [field, mineMode, foeMode] of [
    ['tailwind', ownTW, foeTW],
    ['trickRoom', 'trickRoom', 'trickRoom'],
  ] as const) {
    const pOwn = setterOdds(speed[who][field], own, foes);
    if (pOwn > 0) gain = Math.max(gain, pOwn * cover(mineMode));
    const pFoe = setterOdds(speed[other][field], foes, own);
    if (pFoe > 0) harm = Math.min(harm, pFoe * cover(foeMode));
  }
  // Weather and terrain can be up together; two weathers can't.
  const swings = { weather: [0, 0], terrain: [0, 0] };
  for (const w of speed.fields) {
    const pOwn = setterOdds(w[who], own, foes);
    const pFoe = setterOdds(w[other], foes, own);
    if (pOwn <= 0 && pFoe <= 0) continue;
    const swing = coverageScore(bring, w.verdicts.neutral[who], w.verdicts.neutral[other], weights) - neutral;
    const s = swings[isTerrain(w.state) ? 'terrain' : 'weather'];
    s[0] = Math.max(s[0], pOwn * swing);
    s[1] = Math.min(s[1], pFoe * swing);
  }
  const fieldSwing = [...swings.weather, ...swings.terrain].reduce((a, b) => a + b, 0);
  return PLAN_WEIGHTS.speedControl * (gain + harm) + PLAN_WEIGHTS.field * fieldSwing;
}

/** Second-foe damage of the sheet's two best spread attackers (only two are out at once). */
export function spreadScore(
  bring: number[],
  audits: MatchupMatrix['audits'],
  weights: number[],
  who: 'mine' | 'theirs',
): number {
  const total = weights.reduce((s, w) => s + w, 0) || 1;
  const each = bring.map(
    (s) =>
      weights.reduce((sum, w, t) => {
        const hit = who === 'mine' ? audits[s]?.[t]?.outgoingSpread : audits[t]?.[s]?.incomingSpread;
        return sum + w * (Math.min(hit?.maxPercent ?? 0, 100) / 100);
      }, 0) / total,
  );
  each.sort((a, b) => b - a);
  return PLAN_WEIGHTS.spread * ((each[0] ?? 0) + (each[1] ?? 0));
}

/** Bring-intrinsic value: roles, ladder synergy, megas, meta strength. */
export function intrinsicScore(bring: number[], side: PlanSide, strengthWeight: number): number {
  const mons = bring.map((i) => side.mons[i]);
  const roles = new Set(mons.flatMap((m) => m.roles));
  let syn = 0;
  let pairs = 0;
  for (let a = 0; a < bring.length; a++) {
    for (let b = a + 1; b < bring.length; b++) {
      syn += side.synergy?.[bring[a]]?.[bring[b]] ?? 0;
      pairs++;
    }
  }
  const megas = mons.filter((m) => m.set.megaStone).length;
  const meanStrength = mons.reduce((s, m) => s + strength(m.usage), 0) / (mons.length || 1);
  return (
    PLAN_WEIGHTS.role * roles.size +
    PLAN_WEIGHTS.synergy * (pairs ? syn / pairs : 0) +
    PLAN_WEIGHTS.extraMega * Math.max(0, megas - 1) +
    strengthWeight * meanStrength
  );
}

/** All k-subsets of 0..n-1 honoring locks (in = forced, out = excluded). */
export function subsets(n: number, k: number, locks: Lock[] = []): number[][] {
  const forced = [...Array(n).keys()].filter((i) => locks[i] === 'in');
  const pool = [...Array(n).keys()].filter((i) => locks[i] !== 'in' && locks[i] !== 'out');
  const need = k - forced.length;
  if (need < 0) return [forced.slice(0, k)];
  if (need > pool.length) return [[...forced, ...pool]]; // too many outs: best effort
  const out: number[][] = [];
  const pick: number[] = [];
  const rec = (start: number) => {
    if (pick.length === need) {
      out.push([...forced, ...pick].sort((a, b) => a - b));
      return;
    }
    for (let i = start; i <= pool.length - (need - pick.length); i++) {
      pick.push(pool[i]);
      rec(i + 1);
      pick.pop();
    }
  };
  rec(0);
  return out;
}

export const BRING_SIZE = 6;

export interface BringOption {
  /** indices into the side's mons, ascending */
  bring: number[];
  score: number;
  /** softmax probability of this exact sheet */
  prob?: number;
}

export interface BringPlan {
  /** opponent: every sheet, most likely first (probabilities sum to 1) */
  theirOptions: BringOption[];
  /** P(their mon j is brought), roster order */
  theirBringProb: number[];
  /** my sheets, best first (prob = softmax odds, same temperature) */
  myOptions: BringOption[];
  /** P(my mon i is brought), roster order — what they should prepare for */
  myBringProb: number[];
}

/** Softmax the (sorted) options into sheet odds; returns per-mon bring odds. */
function bringOdds(options: BringOption[], n: number, temperature: number): number[] {
  const top = options[0]?.score ?? 0;
  let z = 0;
  for (const o of options) z += (o.prob = Math.exp((o.score - top) / temperature));
  for (const o of options) o.prob! /= z || 1;
  const odds = Array<number>(n).fill(0);
  for (const o of options) for (const j of o.bring) odds[j] += o.prob!;
  return odds;
}

export function planBring(
  me: PlanSide,
  them: PlanSide,
  matrix: MatchupMatrix,
  speed?: SpeedContext,
  opts: {
    /** mons per side: a 6-mon sheet, or the 4 (3 in singles) of one game */
    size?: number;
    /** softmax temperature: higher = less sure of either side's choice */
    temperature?: number;
  } = {},
): BringPlan {
  const { size = BRING_SIZE, temperature = PLAN_WEIGHTS.temperature } = opts;
  const kThem = Math.min(size, them.mons.length);
  const kMe = Math.min(size, me.mons.length);

  // Their sheet vs. my WHOLE roster (they don't know which 6 I'll bring).
  const myUniform = me.mons.map(() => (me.mons.length ? kMe / me.mons.length : 1));
  const theirOptions: BringOption[] = subsets(them.mons.length, kThem, them.locks).map((bring) => {
    const cover = coverageScore(bring, matrix.theirs, matrix.mine, myUniform);
    return {
      bring,
      score:
        cover +
        (speed ? speedScore(bring, cover, myUniform, speed, 'theirs') : 0) +
        spreadScore(bring, matrix.audits, myUniform, 'theirs') +
        intrinsicScore(bring, them, PLAN_WEIGHTS.strengthTheirs),
    };
  });
  theirOptions.sort((a, b) => b.score - a.score);
  const theirBringProb = bringOdds(theirOptions, them.mons.length, temperature);

  // My sheet vs. their roster weighted by bring likelihood — exactly the
  // expectation over their sheets (coverageScore is linear in the weights
  // and every sheet has the same size).
  const myOptions: BringOption[] = subsets(me.mons.length, kMe, me.locks).map((bring) => {
    const cover = coverageScore(bring, matrix.mine, matrix.theirs, theirBringProb);
    return {
      bring,
      score:
        cover +
        (speed ? speedScore(bring, cover, theirBringProb, speed, 'mine') : 0) +
        spreadScore(bring, matrix.audits, theirBringProb, 'mine') +
        intrinsicScore(bring, me, PLAN_WEIGHTS.strengthMine),
    };
  });
  myOptions.sort((a, b) => b.score - a.score);
  // My odds the same way — what THEY should prepare for (set optimization).
  const myBringProb = bringOdds(myOptions, me.mons.length, temperature);

  return { theirOptions, theirBringProb, myOptions, myBringProb };
}

/* -------------------------------------------------------- explanation */

export interface MemberNote {
  index: number;
  beats: number[]; // their indices, most likely first
  losesTo: number[];
}

/** Per member of my bring: which of their likely mons it beats / loses to. */
export function explainBring(
  bring: number[],
  matrix: MatchupMatrix,
  theirBringProb: number[],
  minProb = 0.25,
): { members: MemberNote[]; uncovered: number[] } {
  const likely = theirBringProb
    .map((p, j) => [p, j] as const)
    .filter(([p]) => p >= minProb)
    .sort((a, b) => b[0] - a[0])
    .map(([, j]) => j);
  const members = bring.map((i) => ({
    index: i,
    beats: likely.filter((j) => matrix.mine[i][j] === 'safe'),
    losesTo: likely.filter((j) => matrix.theirs[j][i] === 'safe'),
  }));
  const uncovered = likely.filter((j) => !bring.some((i) => val(matrix.mine[i][j]) > 0));
  return { members, uncovered };
}
