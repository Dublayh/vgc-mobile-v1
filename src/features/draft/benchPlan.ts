/**
 * Draft-league bring planner: each coach owns a roster of up to 10 and
 * brings 6 of them to a set (then picks 4 per game). Given both rosters:
 *
 *  1. buildMatchupMatrix — every my-mon × their-mon pair audited BOTH ways
 *     with the engine's 1v1 `auditMatchup` (real calcs, same heuristic as
 *     the Threats tab). Chunked so the UI can paint progress.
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
 * Heuristic, like every audit: verdicts are 1v1 with best moves, so
 * support value is approximated via roles. Every cell is a reproducible calc.
 */
import { auditMatchup, type AuditContext, type MatchupAudit } from '../../engine/threat';
import type { ChampionsSet } from '../../engine/types';
import type { Role, Verdict } from '../analysis/completer';

export type Lock = 'auto' | 'in' | 'out';

export interface PlanMon {
  /** forme display name (mega forme if the set is a mega) */
  name: string;
  set: ChampionsSet;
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

/* ----------------------------------------------------------- matrix */

export interface MatrixOptions {
  onProgress?: (percent: number) => void;
  cancelled?: () => boolean;
}

export async function buildMatchupMatrix(
  mine: ChampionsSet[],
  theirs: ChampionsSet[],
  ctx: AuditContext,
  opts: MatrixOptions = {},
): Promise<MatchupMatrix | null> {
  const safeAudit = (a: ChampionsSet, b: ChampionsSet): MatchupAudit | null => {
    try {
      return auditMatchup(a, b, ctx);
    } catch {
      return null;
    }
  };
  const m: MatchupMatrix = {
    mine: mine.map(() => theirs.map(() => null)),
    theirs: theirs.map(() => mine.map(() => null)),
    audits: mine.map(() => theirs.map(() => null)),
  };
  for (let i = 0; i < mine.length; i++) {
    if (opts.cancelled?.()) return null;
    for (let j = 0; j < theirs.length; j++) {
      const a = safeAudit(mine[i], theirs[j]);
      m.audits[i][j] = a;
      m.mine[i][j] = a?.verdict ?? null;
      m.theirs[j][i] = safeAudit(theirs[j], mine[i])?.verdict ?? null;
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
function bringOdds(options: BringOption[], n: number): number[] {
  const top = options[0]?.score ?? 0;
  let z = 0;
  for (const o of options) z += (o.prob = Math.exp((o.score - top) / PLAN_WEIGHTS.temperature));
  for (const o of options) o.prob! /= z || 1;
  const odds = Array<number>(n).fill(0);
  for (const o of options) for (const j of o.bring) odds[j] += o.prob!;
  return odds;
}

export function planBring(me: PlanSide, them: PlanSide, matrix: MatchupMatrix): BringPlan {
  const kThem = Math.min(BRING_SIZE, them.mons.length);
  const kMe = Math.min(BRING_SIZE, me.mons.length);

  // Their sheet vs. my WHOLE roster (they don't know which 6 I'll bring).
  const myUniform = me.mons.map(() => 1);
  const theirOptions: BringOption[] = subsets(them.mons.length, kThem, them.locks).map((bring) => ({
    bring,
    score:
      coverageScore(bring, matrix.theirs, matrix.mine, myUniform) +
      intrinsicScore(bring, them, PLAN_WEIGHTS.strengthTheirs),
  }));
  theirOptions.sort((a, b) => b.score - a.score);
  const theirBringProb = bringOdds(theirOptions, them.mons.length);

  // My sheet vs. their roster weighted by bring likelihood — exactly the
  // expectation over their sheets (coverageScore is linear in the weights
  // and every sheet has the same size).
  const myOptions: BringOption[] = subsets(me.mons.length, kMe, me.locks).map((bring) => ({
    bring,
    score:
      coverageScore(bring, matrix.mine, matrix.theirs, theirBringProb) +
      intrinsicScore(bring, me, PLAN_WEIGHTS.strengthMine),
  }));
  myOptions.sort((a, b) => b.score - a.score);
  // My odds the same way — what THEY should prepare for (set optimization).
  const myBringProb = bringOdds(myOptions, me.mons.length);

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
