/**
 * Team preview: my saved six vs. the six on the opponent's preview screen →
 * which to bring (4 in doubles, 3 in singles), who leads, and what they are
 * likely to bring. Same engine as the draft planner (benchPlan / gamePlan),
 * minus set optimization: my sets are the ones on the team, theirs are the
 * most common ones.
 */
import type { DexLookup, DexSpecies } from '../../data/dex';
import { withMegaFromItem } from '../../data/formes';
import type { UsageLookup } from '../../data/usage';
import { fieldOf } from '../../engine/autoField';
import type { ChampionsSet } from '../../engine/types';
import { buildMatchupMatrix, planBring, type PlanSide } from '../draft/benchPlan';
import { toFoes } from '../draft/draftPipeline';
import {
  megaLines,
  megaViews,
  rosterFields,
  speedContext,
  toActors,
  type FieldMatrices,
  type MegaLine,
  type MegaView,
} from '../draft/gamePlan';
import { toPlanSide } from '../draft/planInputs';
import { baseSetFor } from '../draft/setOptimizer';
import type { Actor } from '../draft/support';

/** How many of the six play. */
export const pickSize = (gameType: 'Doubles' | 'Singles') => (gameType === 'Doubles' ? 4 : 3);

/**
 * Fours differ more in score than sheets of six, so the draft planner's
 * temperature made these odds near-certain (99% for the top mon on average).
 * Nothing recorded backs that up; this keeps the top around 90% and the last
 * one around 33%.
 */
const TEMPERATURE = 0.2;

/** Every forme a species on the preview screen could turn out to be. */
export const formesOf = (species: DexSpecies, lookup: DexLookup): string[] => [
  species.name,
  ...lookup.megaFormesOf(species.name).map((m) => m.name),
];

/** Preview shows Charizard, not Charizard-Mega-Y: assume the most used forme. */
export function likelyForme(
  species: DexSpecies,
  usage: UsageLookup | null | undefined,
  lookup: DexLookup,
): string {
  const share = (n: string) => usage?.get(n)?.usage ?? 0;
  return formesOf(species, lookup).reduce((best, n) => (share(n) > share(best) ? n : best));
}

export interface PreviewPlan {
  them: PlanSide;
  theirs: Actor[];
  /** odds each of theirs is picked, entry order */
  theirProb: number[];
  /** doubles: ways to play, best first (singles: none) */
  lines: MegaLine[];
  /** singles: my three, lead first (doubles: null) */
  trio: { picks: number[]; view: MegaView } | null;
}

export async function planPreview(input: {
  mySets: ChampionsSet[];
  /** their formes, megas as mega formes */
  foes: string[];
  lookup: DexLookup;
  usage: UsageLookup | null | undefined;
  gameType: 'Doubles' | 'Singles';
  cancelled?: () => boolean;
}): Promise<PreviewPlan | null> {
  const { lookup, usage, gameType, cancelled } = input;
  // Teams pasted before imports recognised stones hold them unmarked.
  const mySets = input.mySets.map((s) => withMegaFromItem(s, lookup));
  // A mon without ladder data gets a generated set, whose attacks need targets.
  const targets = toFoes(mySets, mySets.map(() => 0.5), lookup);
  const theirSets = input.foes.flatMap((f) => baseSetFor(f, lookup, usage, targets, gameType)?.set ?? []);
  if (!mySets.length || !theirSets.length) return null;

  const matrix = await buildMatchupMatrix(mySets, theirSets, { gameType }, { cancelled });
  if (!matrix) return null;
  const fields: FieldMatrices = {};
  for (const w of new Set([...rosterFields(mySets, lookup), ...rosterFields(theirSets, lookup)])) {
    const m = await buildMatchupMatrix(mySets, theirSets, { gameType, ...fieldOf(w) }, { cancelled });
    if (!m) return null;
    fields[w] = m;
  }

  const me = toPlanSide(mySets, lookup, usage, []);
  const them = toPlanSide(theirSets, lookup, usage, []);
  const mine = toActors(me, lookup, usage);
  const theirs = toActors(them, lookup, usage);
  const speed = speedContext(mine, theirs, matrix, lookup, fields);
  const opts = { size: pickSize(gameType), temperature: TEMPERATURE };
  const { theirBringProb: theirProb } = planBring(me, them, matrix, speed, opts);
  const all = mySets.map((_, i) => i);
  if (cancelled?.()) return null;
  const views = megaViews({ me, mine, matrix, speed }, them, theirs, all, lookup, usage, gameType);
  if (gameType === 'Doubles')
    return { them, theirs, theirProb, lines: megaLines(views, all, theirs, theirProb, lookup), trio: null };

  // Singles: lead whoever does best against what they are likely to bring.
  const { view, picks } = views
    .map((v) => ({ view: v, picks: planBring(v.me, them, v.matrix, v.speed, opts).myOptions[0] }))
    .reduce((a, b) => (b.picks.score > a.picks.score ? b : a));
  const lead = (i: number) =>
    view.matrix.mine[i].reduce((s, v, j) => s + (v === 'safe' ? 1 : v === 'loses' ? -1 : 0) * theirProb[j], 0);
  return {
    them,
    theirs,
    theirProb,
    lines: [],
    trio: { view, picks: [...picks.bring].sort((a, b) => lead(b) - lead(a)) },
  };
}
