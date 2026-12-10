/**
 * Picks → per-matchup sets → bring plan, for one pairing of draft rosters.
 *
 *  1. base sets for both rosters (ladder standard; generated when absent)
 *  2. audit matrix on the base sets → first-pass bring odds for both sides
 *  3. optimize MY sets vs. their bring odds, THEIR sets vs. my bring odds
 *     (each side prepares for what the other is likely to bring)
 *  4. audit matrix on the optimized sets — the final plan is built on it
 *
 * Their locks feed the first-pass odds (so my sets prepare for a mon they
 * WILL bring); final planning with locks is instant (planBring is pure).
 * Chunked per mon with progress; `cancelled` abandons a stale run.
 */
import type { DexLookup } from '../../data/dex';
import type { UsageLookup } from '../../data/usage';
import type { ChampionsSet } from '../../engine/types';
import { buildMatchupMatrix, planBring, type Lock, type MatchupMatrix } from './benchPlan';
import type { Foe } from './moveTuning';
import { toPlanSide } from './planInputs';
import { baseSetFor, optimizeSet, type OptimizedSet } from './setOptimizer';

export interface SideSets {
  /** standard (ladder / generated) sets, roster order */
  base: ChampionsSet[];
  /** matchup-optimized sets with their explanations, roster order */
  optimized: OptimizedSet[];
}

export interface DraftAnalysis {
  mine: SideSets;
  theirs: SideSets;
  /** audit matrix on the base sets */
  baseMatrix: MatchupMatrix;
  /** audit matrix on the optimized sets */
  matrix: MatchupMatrix;
  /** picks that didn't resolve to a dex species */
  unknown: string[];
}

export interface PipelineInput {
  myPicks: string[];
  theirPicks: string[];
  lookup: DexLookup;
  usage: UsageLookup | null | undefined;
  gameType: 'Doubles' | 'Singles';
  theirLocks?: Lock[];
  onProgress?: (percent: number, phase: string) => void;
  cancelled?: () => boolean;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

const toFoes = (sets: ChampionsSet[], weights: number[], lookup: DexLookup): Foe[] =>
  sets.map((set, i) => {
    const sp = lookup.getSpecies(set.megaStone ?? set.species);
    return { name: sp?.name ?? set.species, set, types: sp?.types ?? [], weight: weights[i] ?? 0 };
  });

export async function analyzeDraftMatchup(input: PipelineInput): Promise<DraftAnalysis | null> {
  const { lookup, usage, gameType, onProgress, cancelled } = input;
  const unknown: string[] = [];
  const known = (picks: string[]) =>
    picks.filter((p) => {
      const ok = !!lookup.getSpecies(p);
      if (!ok) unknown.push(p);
      return ok;
    });
  const myPicks = known(input.myPicks);
  const theirPicks = known(input.theirPicks);
  if (!myPicks.length || !theirPicks.length) return null;

  // 1. Base sets. Generated sets fill attacks vs. the other roster's ladder sets.
  const ladderOnly = (picks: string[]) =>
    picks.map((p) => baseSetFor(p, lookup, usage, [], gameType)!.set);
  const flat = (sets: ChampionsSet[]) => toFoes(sets, sets.map(() => 0.5), lookup);
  const myLadder = ladderOnly(myPicks);
  const theirLadder = ladderOnly(theirPicks);
  const myBase = myPicks.map((p) => baseSetFor(p, lookup, usage, flat(theirLadder), gameType)!);
  const theirBase = theirPicks.map((p) => baseSetFor(p, lookup, usage, flat(myLadder), gameType)!);
  onProgress?.(2, 'Standard sets');
  await tick();

  // 2. First-pass matrix + odds.
  const baseMatrix = await buildMatchupMatrix(
    myBase.map((b) => b.set),
    theirBase.map((b) => b.set),
    { gameType },
    { cancelled, onProgress: (p) => onProgress?.(2 + p * 0.08, 'Auditing standard sets') },
  );
  if (!baseMatrix || cancelled?.()) return null;
  const first = planBring(
    toPlanSide(myBase.map((b) => b.set), lookup, usage, []),
    toPlanSide(theirBase.map((b) => b.set), lookup, usage, input.theirLocks ?? []),
    baseMatrix,
  );

  // 3. Optimize each side vs. the other's likely bring.
  const theirFoes = toFoes(theirBase.map((b) => b.set), first.theirBringProb, lookup);
  const myFoes = toFoes(myBase.map((b) => b.set), first.myBringProb, lookup);
  const total = myBase.length + theirBase.length;
  let done = 0;
  const optimizeAll = async (bases: typeof myBase, foes: Foe[]) => {
    const out: OptimizedSet[] = [];
    for (const b of bases) {
      if (cancelled?.()) return null;
      out.push(optimizeSet(b.set, foes, lookup, usage, gameType, b.fromLadder));
      done++;
      onProgress?.(10 + (done / total) * 80, 'Optimizing sets');
      await tick();
    }
    return out;
  };
  const myOpt = await optimizeAll(myBase, theirFoes);
  if (!myOpt) return null;
  const theirOpt = await optimizeAll(theirBase, myFoes);
  if (!theirOpt) return null;

  // 4. Final matrix on the optimized sets.
  const matrix = await buildMatchupMatrix(
    myOpt.map((o) => o.set),
    theirOpt.map((o) => o.set),
    { gameType },
    { cancelled, onProgress: (p) => onProgress?.(90 + p * 0.1, 'Auditing optimized sets') },
  );
  if (!matrix || cancelled?.()) return null;

  return {
    mine: { base: myBase.map((b) => b.set), optimized: myOpt },
    theirs: { base: theirBase.map((b) => b.set), optimized: theirOpt },
    baseMatrix,
    matrix,
    unknown,
  };
}
