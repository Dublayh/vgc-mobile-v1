/**
 * Game plan for one bring vs. their likely bring, on top of the matchup
 * matrix (benchPlan.ts) and the support rules (support.ts):
 *
 *   speedContext  — who can set Tailwind / Trick Room, who stops them, and
 *                   every verdict under each field; feeds planBring's scoring
 *   speedModes    — per field: who acts first, wins/losses, who can set it
 *   supportThreats — their support, my answers on the six, and TECHS: moves a
 *                   mon could learn to answer it, with the slot that costs least
 *   gameLines     — my ways to play: field, leads, back two, what can stop it
 *
 * All pure and instant: damage comes from the audits already made.
 */
import type { DexLookup, DexMove } from '../../data/dex';
import { nominalPower } from '../../data/movePower';
import type { UsageLookup } from '../../data/usage';
import { withoutMega } from '../../data/formes';
import { autoFieldOptions, fieldOf, isTerrain, speedOnField, speedStateOf, type FieldState, type Terrain, type Weather } from '../../engine/autoField';
import { toCalcPokemon } from '../../engine/calc';
import type { ChampionsSet } from '../../engine/types';
import {
  coverageScore,
  raceVerdict,
  subsets,
  turnOrder,
  verdictsUnder,
  withMySet,
  type MatchupMatrix,
  type PlanSide,
  type SetterInfo,
  type SpeedContext,
  type SpeedMode,
} from './benchPlan';
import { toPlanSide } from './planInputs';
import {
  answersOf,
  COUNTERS,
  moveAnswer,
  protectorsOf,
  sourcesOf,
  toActor,
  stateOf,
  type Actor,
  type Answer,
  type Duel,
  type Source,
  type SupportKind,
} from './support';

export const toActors = (side: PlanSide, lookup: DexLookup, usage: UsageLookup | null | undefined): Actor[] =>
  side.mons.map((m) => toActor(m.name, m.set, lookup, usage));

export type FieldMatrices = Partial<Record<FieldState, MatchupMatrix>>;

/** Weathers and terrains a roster's sets can put up, by ability or move. */
export function rosterFields(sets: ChampionsSet[], lookup: DexLookup): FieldState[] {
  const out = new Set<FieldState>();
  for (const s of sets) {
    const a = toActor(s.species, s, lookup, null);
    for (const src of [...sourcesOf(a, 'weather', lookup), ...sourcesOf(a, 'terrain', lookup)]) {
      const w = stateOf(src);
      if (w) out.add(w);
    }
  }
  return [...out];
}

const NO_DUEL: Duel = { mySpeed: 0, theirSpeed: 0, outgoing: null };

/** Audit of my mon i vs. their mon j from my side. */
const myDuel = (m: MatchupMatrix, i: number, j: number): Duel => m.audits[i]?.[j] ?? NO_DUEL;
/** …and from theirs (they are the ones answering). */
const theirDuel = (m: MatchupMatrix, i: number, j: number): Duel => {
  const a = m.audits[i]?.[j];
  return a ? { mySpeed: a.theirSpeed, theirSpeed: a.mySpeed, outgoing: a.incoming, outgoingHits: a.incomingHits } : NO_DUEL;
};

/* --------------------------------------------------------- speed context */

type Field = 'tailwind' | 'trickRoom';
type StateKind = 'weather' | 'terrain';
const kindOf = (s: FieldState): StateKind => (isTerrain(s) ? 'terrain' : 'weather');

/** A matrix's verdicts under every speed field. */
export const allVerdicts = (m: MatchupMatrix): SpeedContext['verdicts'] => ({
  neutral: verdictsUnder(m, 'neutral'),
  myTailwind: verdictsUnder(m, 'myTailwind'),
  theirTailwind: verdictsUnder(m, 'theirTailwind'),
  trickRoom: verdictsUnder(m, 'trickRoom'),
});

export function speedContext(
  mine: Actor[],
  theirs: Actor[],
  matrix: MatchupMatrix,
  lookup: DexLookup,
  fields: FieldMatrices = {},
): SpeedContext {
  const info = (
    field: Field | StateKind,
    own: Actor[],
    foes: Actor[],
    ownIsMine: boolean,
    state?: FieldState,
  ): SetterInfo => {
    const src = own.map((a) =>
      sourcesOf(a, field, lookup, !ownIsMine).find((s) => !state || stateOf(s) === state),
    );
    return {
      carry: src.map((s) => s?.carry ?? 0),
      stopped: own.map((a, s) =>
        foes.map((f, k) => {
          const source = src[s];
          if (!source) return 0;
          const duel = ownIsMine ? theirDuel(matrix, s, k) : myDuel(matrix, k, s);
          return answersOf(field, f, a, source, duel, lookup)[0]?.strength ?? 0;
        }),
      ),
    };
  };
  const side = (own: Actor[], foes: Actor[], ownIsMine: boolean) => ({
    tailwind: info('tailwind', own, foes, ownIsMine),
    trickRoom: info('trickRoom', own, foes, ownIsMine),
  });
  return {
    verdicts: allVerdicts(matrix),
    mine: side(mine, theirs, true),
    theirs: side(theirs, mine, false),
    fields: (Object.entries(fields) as [FieldState, MatchupMatrix][]).map(([state, m]) => ({
      state,
      matrix: m,
      verdicts: allVerdicts(m),
      mine: info(kindOf(state), mine, theirs, true, state),
      theirs: info(kindOf(state), theirs, mine, false, state),
    })),
  };
}

export interface FieldSummary {
  state: FieldState;
  mySetters: number[];
  theirSetters: number[];
  /** mons whose Speed it doubles */
  myFast: number[];
  theirFast: number[];
  wins: number;
}

/** Weathers and terrains this bring or their likely six can put up. */
export function fieldSummaries(
  bring: number[],
  likely: number[],
  mine: Actor[],
  theirs: Actor[],
  speed: SpeedContext,
): FieldSummary[] {
  return speed.fields
    .map((w) => ({
      state: w.state,
      mySetters: bring.filter((i) => w.mine.carry[i] > 0),
      theirSetters: likely.filter((j) => w.theirs.carry[j] > 0),
      myFast: bring.filter((i) => speedStateOf(mine[i].ability) === w.state),
      theirFast: likely.filter((j) => speedStateOf(theirs[j].ability) === w.state),
      wins: bring.reduce((n, i) => n + likely.filter((j) => w.verdicts.neutral.mine[i][j] === 'safe').length, 0),
    }))
    .filter((w) => w.mySetters.length + w.theirSetters.length > 0);
}

/* ----------------------------------------------------------- speed modes */

export interface ModeSummary {
  mode: SpeedMode;
  /** pairs (my bring × their likely six) where I act first */
  first: number;
  wins: number;
  losses: number;
  pairs: number;
  /** who can put it up */
  mySetters: number[];
  theirSetters: number[];
}

/** Neutral plus every field somebody in this pairing can actually set. */
export function speedModes(
  bring: number[],
  likely: number[],
  matrix: MatchupMatrix,
  speed: SpeedContext,
): ModeSummary[] {
  const setters = (info: SetterInfo, of: number[]) => of.filter((i) => info.carry[i] > 0);
  const modes: [SpeedMode, number[], number[]][] = [
    ['neutral', [], []],
    ['myTailwind', setters(speed.mine.tailwind, bring), []],
    ['theirTailwind', [], setters(speed.theirs.tailwind, likely)],
    ['trickRoom', setters(speed.mine.trickRoom, bring), setters(speed.theirs.trickRoom, likely)],
  ];
  return modes
    .filter(([mode, a, b]) => mode === 'neutral' || a.length + b.length > 0)
    .map(([mode, mySetters, theirSetters]) => {
      let first = 0;
      let wins = 0;
      let losses = 0;
      for (const i of bring) {
        for (const j of likely) {
          const a = matrix.audits[i][j];
          if (a && turnOrder(a, mode) > 0) first++;
          const v = speed.verdicts[mode].mine[i][j];
          if (v === 'safe') wins++;
          if (v === 'loses') losses++;
        }
      }
      return { mode, first, wins, losses, pairs: bring.length * likely.length, mySetters, theirSetters };
    });
}

export interface SpeedRow {
  mine: boolean;
  index: number;
  /** in-battle Speed under the mode */
  speed: number;
  /** weather/terrain a teammate brings that changes it, and the Speed then */
  boosted?: { speed: number; by: string };
}

/** Both sides on one ladder, in acting order (Trick Room: slowest first). */
export function speedLadder(
  bring: { index: number; set: ChampionsSet; name: string }[],
  likely: { index: number; set: ChampionsSet; name: string }[],
  mode: SpeedMode,
  /** weather or terrain up for everyone (default: what each mon brings itself) */
  up: { weather?: Weather; terrain?: Terrain } = {},
): SpeedRow[] {
  const rows: SpeedRow[] = [];
  for (const [side, mine] of [[bring, true], [likely, false]] as const) {
    const tailwind = mode === (mine ? 'myTailwind' : 'theirTailwind');
    const mons = side.flatMap((m) => {
      try {
        return [{ ...m, p: toCalcPokemon(m.set, { formeName: m.set.megaStone }) }];
      } catch {
        return [];
      }
    });
    for (const m of mons) {
      const speed = speedOnField(m.p, autoFieldOptions(m.p, m.p, up.weather, up.terrain), tailwind);
      let boosted: SpeedRow['boosted'];
      for (const ally of mons) {
        if (ally === m) continue;
        // A picked weather or terrain replaces what the ally would bring.
        const s = speedOnField(m.p, autoFieldOptions(ally.p, ally.p, up.weather, up.terrain), tailwind);
        if (s > speed && s > (boosted?.speed ?? 0)) boosted = { speed: s, by: ally.name };
      }
      rows.push({ mine, index: m.index, speed, ...(boosted ? { boosted } : {}) });
    }
  }
  return rows.sort((a, b) => (mode === 'trickRoom' ? a.speed - b.speed : b.speed - a.speed));
}

/** A matchup that turns on who has the priority move, not on Speed. */
export interface PriorityEdge {
  mine: boolean;
  index: number;
  move: string;
  /** the other side's mons it does better against than on Speed alone */
  foes: number[];
  /** Sucker Punch: the foe can play around it */
  guess: boolean;
}

/** Whose priority attacks change which matchups under this speed field. */
export function priorityEdges(bring: number[], likely: number[], matrix: MatchupMatrix, mode: SpeedMode): PriorityEdge[] {
  const VALUE = { safe: 1, shaky: 0, loses: -1 } as const;
  const out = new Map<string, PriorityEdge>();
  for (const i of bring) {
    for (const j of likely) {
      const a = matrix.audits[i][j];
      if (!a) continue;
      const swing = VALUE[raceVerdict(a, mode)] - VALUE[raceVerdict(a, mode, { noPriority: true })];
      if (!swing) continue;
      const mine = swing > 0;
      const hits = (mine ? a.outgoingHits : a.incomingHits)?.filter((h) => h.priority > 0) ?? [];
      const move = hits.sort((x, y) => y.priority - x.priority || y.maxPercent - x.maxPercent)[0];
      if (!move) continue; // the other side's best hit moves last (Dragon Tail…)
      const index = mine ? i : j;
      const key = `${mine}|${index}|${move.move}`;
      const edge = out.get(key) ?? { mine, index, move: move.move, foes: [], guess: !!move.guess };
      edge.foes.push(mine ? j : i);
      out.set(key, edge);
    }
  }
  return [...out.values()].sort((a, b) => Number(b.mine) - Number(a.mine) || b.foes.length - a.foes.length);
}

/* ------------------------------------------------------- their support */

export interface ThreatSource extends Source {
  index: number;
  /** bring odds × odds it carries it */
  prob: number;
}
export interface MyAnswer extends Answer {
  index: number;
  /** which of their sources it handles */
  vs: number[];
}
export interface Tech {
  index: number;
  move: string;
  replaces: string | null;
  detail: string;
  strength: number;
  /** ladder share of the move on this mon, if known */
  share: number | null;
}
export interface SupportThreat {
  kind: SupportKind;
  sources: ThreatSource[];
  /** odds at least one source shows up with it */
  prob: number;
  answers: MyAnswer[];
  techs: Tech[];
  /** things of theirs that make answers fail */
  protectors: string[];
}

/** How much each kind decides games: orders the list. */
export const SEVERITY: Record<SupportKind, number> = {
  trickRoom: 1, tailwind: 1, sleep: 0.85, redirection: 0.75, setup: 0.75, fakeOut: 0.7, screens: 0.65,
  disruption: 0.6, spread: 0.55, priority: 0.5, speedDrop: 0.5, status: 0.5, weather: 0.5, intimidate: 0.45, terrain: 0.4,
};
const DOUBLES_ONLY = new Set<SupportKind>(['redirection', 'spread']);

/** Never offered up for a tech: Protect and the moves the plan is built on. */
const CORE = new Set([
  'protect', 'detect', 'spikyshield', 'kingsshield', 'banefulbunker', 'silktrap', 'burningbulwark',
  'tailwind', 'trickroom', 'fakeout', 'followme', 'ragepowder', 'taunt', 'wideguard',
]);
/** Kinds worth spending a slot on (weather, Intimidate… are answered by picks). */
const TECHABLE = new Set<SupportKind>([
  'trickRoom', 'tailwind', 'redirection', 'fakeOut', 'setup', 'sleep', 'status', 'screens', 'spread',
]);
const CHOICE = /^Choice |^Assault Vest$/;

/**
 * The slot a tech costs least: an attack that is no likely foe's best answer
 * is nearly free; a status move costs its ladder share. null = a free slot,
 * undefined = nothing should go.
 */
export function cheapestSlot(
  a: Actor,
  audits: MatchupMatrix['audits'][number],
  theirProb: number[],
): { move: DexMove | null; cost: number } | undefined {
  if (a.moves.length < 4) return { move: null, cost: 0 };
  const attacks = a.moves.filter((m) => nominalPower(m) > 0);
  const total = theirProb.reduce((s, p) => s + p, 0) || 1;
  let best: { move: DexMove; cost: number } | undefined;
  for (const m of a.moves) {
    if (CORE.has(m.id)) continue;
    const attack = nominalPower(m) > 0;
    if (attack && attacks.length <= 1) continue;
    const share = a.shares?.get(m.id) ?? 0.3;
    let cost = share * (attack ? 0.2 : 0.5);
    if (attack)
      audits.forEach((x, j) => {
        if (!x) return;
        // Losing the best hit, or the priority move that wins the race.
        const matters = x.outgoing?.move === m.name || (x.outgoingHits && raceVerdict(x) !== raceVerdict(x, 'neutral', { without: m.name }));
        if (matters) cost += theirProb[j] / total;
      });
    if (!best || cost < best.cost) best = { move: m, cost };
  }
  return best;
}

export function supportThreats(
  bring: number[],
  mine: Actor[],
  theirs: Actor[],
  theirProb: number[],
  matrix: MatchupMatrix,
  lookup: DexLookup,
  gameType: 'Doubles' | 'Singles' = 'Doubles',
): SupportThreat[] {
  const out: SupportThreat[] = [];
  const slots = new Map(bring.map((i) => [i, cheapestSlot(mine[i], matrix.audits[i], theirProb)]));
  for (const kind of Object.keys(SEVERITY) as SupportKind[]) {
    if (gameType === 'Singles' && DOUBLES_ONLY.has(kind)) continue;
    const sources = theirs
      .flatMap((a, index) =>
        sourcesOf(a, kind, lookup, true).map((s) => ({ ...s, index, prob: s.carry * theirProb[index] })),
      )
      .filter((s) => s.prob >= 0.1)
      .sort((a, b) => b.prob - a.prob);
    if (!sources.length) continue;

    // One entry per (my mon, via), remembering which sources it covers.
    const answers = new Map<string, MyAnswer>();
    const add = (map: Map<string, MyAnswer>, i: number, src: ThreatSource, x: Answer | null) => {
      if (!x) return;
      const key = `${i}|${x.via}`;
      const old = map.get(key);
      if (!old) map.set(key, { ...x, index: i, vs: [src.index] });
      else {
        if (!old.vs.includes(src.index)) old.vs.push(src.index);
        if (x.strength > old.strength) Object.assign(old, { strength: x.strength, detail: x.detail });
      }
    };
    for (const i of bring)
      for (const s of sources)
        for (const x of answersOf(kind, mine[i], theirs[s.index], s, myDuel(matrix, i, s.index), lookup))
          add(answers, i, s, x);
    const weight = (x: MyAnswer) =>
      x.strength * x.vs.reduce((t, j) => t + Math.max(...sources.filter((s) => s.index === j).map((s) => s.prob)), 0);
    const ranked = [...answers.values()].sort((a, b) => weight(b) - weight(a));

    // Techs: better than what the six already has, in a slot it can spare.
    const have = ranked[0] ? weight(ranked[0]) : 0;
    const perfect = [...new Set(sources.map((s) => s.index))].reduce(
      (t, j) => t + Math.max(...sources.filter((s) => s.index === j).map((s) => s.prob)),
      0,
    );
    const wanted = TECHABLE.has(kind) && have < 0.7 * perfect;
    const techs: (Tech & { rank: number })[] = [];
    for (const i of wanted ? bring : []) {
      const me = mine[i];
      const slot = slots.get(i);
      if (!slot || CHOICE.test(me.item)) continue;
      for (const id of COUNTERS[kind]) {
        const m = lookup.getMove(id);
        if (!m || !me.learnset.has(id) || me.moves.some((x) => x.id === id)) continue;
        // Never undo our own plan with the tech (Trick Room on a fast six…).
        if (kind !== 'trickRoom' && id === 'trickroom') continue;
        const found = new Map<string, MyAnswer>();
        for (const s of sources)
          add(found, i, s, moveAnswer(kind, me, m, theirs[s.index], s, myDuel(matrix, i, s.index)));
        const x = [...found.values()][0];
        if (!x || x.strength < 0.5 || weight(x) <= have + 0.05) continue;
        const share = me.shares ? (me.shares.get(id) ?? 0) : null;
        techs.push({
          index: i,
          move: m.name,
          replaces: slot.move?.name ?? null,
          detail: x.detail,
          strength: x.strength,
          share,
          rank: weight(x) + (share === 0 ? -0.25 : 0.3 * (share ?? 0)) - 0.5 * slot.cost,
        });
      }
    }
    techs.sort((a, b) => b.rank - a.rank);
    if (kind === 'spread' && !ranked.length && !techs.length) continue; // everyone has spread moves

    out.push({
      kind,
      sources,
      prob: 1 - sources.reduce((p, s) => p * (1 - s.prob), 1),
      answers: ranked,
      techs: techs.slice(0, 3).map(({ rank: _rank, ...t }) => t),
      protectors: [
        ...protectorsOf(kind, theirs.filter((_, j) => theirProb[j] >= 0.5)),
        ...(ranked.some((x) => x.via === 'Fake Out')
          ? bring
              .filter((i) => mine[i].ability === 'Psychic Surge')
              .map((i) => `your ${mine[i].name}'s Psychic Terrain blocks your own Fake Out on grounded foes`)
          : []),
      ],
    });
  }
  return out.sort((a, b) => SEVERITY[b.kind] * b.prob - SEVERITY[a.kind] * a.prob);
}

/* ------------------------------------------------------------- my lines */

export interface LineRisk extends Answer {
  /** their mon */
  index: number;
}
export interface GameLine {
  mode: SpeedMode;
  /** a weather or terrain line: what its setter puts up */
  state?: FieldState;
  setter: number | null;
  /** doubles leads (setter first) and the two in the back */
  leads: [number, number];
  back: number[];
  /** why this lead partner */
  cover: string | null;
  /** my mon → likely foes it only moves before under this field */
  flips: { index: number; foes: number[] }[];
  /** weather/terrain lines: my mon → likely foes it only beats with it up */
  beats: { index: number; foes: number[] }[];
  /** what of theirs can stop the setter, best first */
  risks: LineRisk[];
  score: number;
}

/**
 * How a lead partner protects the turn: Fake Out > redirection > Intimidate.
 * Next to our own Psychic Surge, Fake Out fails on every grounded foe.
 */
function coverOf(a: Actor, ally: Actor): { value: number; label: string } | null {
  const has = (id: string) => a.moves.find((m) => m.id === id);
  const psychic = a.ability === 'Psychic Surge' || ally.ability === 'Psychic Surge';
  const m = (psychic ? undefined : has('fakeout')) ?? has('followme') ?? has('ragepowder');
  if (m) return { value: m.id === 'fakeout' ? 0.5 : 0.45, label: m.name };
  return a.ability === 'Intimidate' ? { value: 0.2, label: 'Intimidate' } : null;
}

/**
 * Ways to play this six, best first: a plain line, plus one per speed field
 * it can set. Each picks the best four of six UNDER that field (a line only
 * counts as far as the setter is likely to get it up).
 */
export function gameLines(
  bring: number[],
  mine: Actor[],
  theirs: Actor[],
  theirProb: number[],
  matrix: MatchupMatrix,
  speed: SpeedContext,
  lookup: DexLookup,
): GameLine[] {
  if (bring.length < 2) return [];
  const VALUE = { safe: 1, shaky: 0, loses: -1 } as const;
  const lines: GameLine[] = [];
  type Plan = { mode: SpeedMode; field: Field | StateKind | null; w?: SpeedContext['fields'][number] };
  const plans: Plan[] = [
    { mode: 'neutral', field: null },
    { mode: 'myTailwind', field: 'tailwind' },
    { mode: 'trickRoom', field: 'trickRoom' },
    ...speed.fields.map((w): Plan => ({ mode: 'neutral', field: kindOf(w.state), w })),
  ];
  for (const { mode, field, w } of plans) {
    const carry = w ? w.mine.carry : field === 'tailwind' || field === 'trickRoom' ? speed.mine[field].carry : null;
    const setters: (number | null)[] = carry ? bring.filter((i) => carry[i] > 0) : [null];
    const v = (w ?? speed).verdicts[mode];
    const audits = (w?.matrix ?? matrix).audits;
    const n = speed.verdicts.neutral;
    let best: GameLine | null = null;
    for (const setter of setters) {
      const src =
        setter !== null && field
          ? sourcesOf(mine[setter], field, lookup).find((s) => !w || stateOf(s) === w.state)
          : undefined;
      const risks: LineRisk[] =
        setter !== null && field && src
          ? theirs
              .flatMap((f, j) => {
                const x = answersOf(field, f, mine[setter], src, theirDuel(matrix, setter, j), lookup)[0];
                return x && theirProb[j] >= 0.25 ? [{ ...x, index: j }] : [];
              })
              .sort((a, b) => b.strength * theirProb[b.index] - a.strength * theirProb[a.index])
          : [];
      const up = 1 - 0.5 * Math.max(0, ...risks.map((r) => r.strength * theirProb[r.index]));
      const mean = (i: number) => {
        const total = theirProb.reduce((s, p) => s + p, 0) || 1;
        return v.mine[i].reduce((s, x, j) => s + (x ? VALUE[x] : 0) * theirProb[j], 0) / total;
      };
      for (const pick of subsets(bring.length, Math.min(4, bring.length))) {
        const four = pick.map((k) => bring[k]);
        if (setter !== null && !four.includes(setter)) continue;
        const megas = four.filter((i) => mine[i].set.megaStone).length;
        const under = coverageScore(four, v.mine, v.theirs, theirProb);
        const plain = coverageScore(four, n.mine, n.theirs, theirProb);
        // Leads: the setter with its best-covering partner, else the best pair.
        let pair: { leads: [number, number]; value: number; cover: string | null } | null = null;
        for (const a of setter !== null ? [setter] : four) {
          for (const b of four) {
            if (a === b) continue;
            const cover = coverOf(mine[b], mine[a]);
            // Getting the field up is the whole line: protect that turn first.
            const value =
              setter === null || w ? mean(a) + mean(b) + (cover?.value ?? 0) : mean(b) + 2.5 * (cover?.value ?? 0);
            if (!pair || value > pair.value) pair = { leads: [a, b], value, cover: cover?.label ?? null };
          }
        }
        if (!pair) continue;
        // A partner that covers the setter makes the field likelier to go up.
        const cover = w ? 0 : (coverOf(mine[pair.leads[1]], mine[pair.leads[0]])?.value ?? 0);
        const odds = 1 - (1 - up) * (1 - cover);
        const score = odds * under + (1 - odds) * plain - 0.35 * Math.max(0, megas - 1) + 0.1 * pair.value;
        if (best && score <= best.score) continue;
        best = {
          mode,
          ...(w ? { state: w.state } : {}),
          setter,
          leads: pair.leads,
          back: four.filter((i) => !pair!.leads.includes(i)),
          cover: pair.cover,
          flips: [],
          beats: [],
          risks,
          score,
        };
      }
    }
    if (!best) continue;
    if (mode !== 'neutral' || w) {
      best.flips = [...best.leads, ...best.back]
        .map((i) => ({
          index: i,
          foes: theirProb
            .map((p, j) => [p, j] as const)
            .filter(([p, j]) => {
              const before = matrix.audits[i][j];
              const after = audits[i][j];
              return p >= 0.25 && !!before && !!after && turnOrder(before, 'neutral') <= 0 && turnOrder(after, mode) > 0;
            })
            .sort((a, b) => b[0] - a[0])
            .map(([, j]) => j),
        }))
        .filter((f) => f.foes.length > 0);
    }
    if (w)
      best.beats = [...best.leads, ...best.back]
        .map((i) => ({
          index: i,
          foes: theirProb.flatMap((p, j) => (p >= 0.25 && v.mine[i][j] === 'safe' && n.mine[i][j] !== 'safe' ? [j] : [])),
        }))
        .filter((f) => f.foes.length > 0);
    // A field nobody profits from is not a plan of its own.
    if (w && best.flips.length + best.beats.length === 0) continue;
    if (w && best.score <= (lines.find((l) => l.mode === 'neutral' && !l.state)?.score ?? -Infinity)) continue;
    lines.push(best);
  }
  return lines.sort((a, b) => b.score - a.score);
}

/** My side with one mon Mega Evolving and every other mega in its base forme. */
export interface MegaView {
  me: PlanSide;
  mine: Actor[];
  matrix: MatchupMatrix;
  speed: SpeedContext;
  /** who evolves (null = no mega among them) */
  mega: number | null;
}

/** Only one mon can Mega Evolve per battle: one view per mon that could be it. */
export function megaViews(
  all: Omit<MegaView, 'mega'>,
  them: PlanSide,
  theirs: Actor[],
  bring: number[],
  lookup: DexLookup,
  usage: UsageLookup | null | undefined,
  gameType: 'Doubles' | 'Singles',
): MegaView[] {
  const megas = bring.filter((i) => all.me.mons[i].set.megaStone);
  if (megas.length < 2) return [{ ...all, mega: megas[0] ?? null }];
  const theirSets = them.mons.map((m) => m.set);
  const base = new Map(megas.map((i) => [i, withoutMega(all.me.mons[i].set, lookup)]));
  return megas.map((mega) => {
    const stay = megas.filter((i) => i !== mega);
    const swap = (m: MatchupMatrix, state?: FieldState) =>
      stay.reduce(
        (x, i) => withMySet(x, i, base.get(i)!, theirSets, { gameType, ...(state ? fieldOf(state) : {}) }),
        m,
      );
    const sets = all.me.mons.map((m, i) => (stay.includes(i) ? base.get(i)! : m.set));
    const me = toPlanSide(sets, lookup, usage, all.me.locks ?? []);
    for (const i of stay) me.mons[i].stone = true;
    const mine = toActors(me, lookup, usage);
    const matrix = swap(all.matrix);
    const fields = Object.fromEntries(all.speed.fields.map((f) => [f.state, swap(f.matrix, f.state)]));
    return { me, mine, matrix, speed: speedContext(mine, theirs, matrix, lookup, fields), mega };
  });
}

export interface MegaLine extends GameLine {
  /** the sets, verdicts and names this line was scored with */
  view: MegaView;
}

/** gameLines over every choice of Mega Evolution, keeping the best of each kind. */
export function megaLines(
  views: MegaView[],
  bring: number[],
  theirs: Actor[],
  theirProb: number[],
  lookup: DexLookup,
): MegaLine[] {
  const best = new Map<string, MegaLine>();
  for (const view of views) {
    for (const l of gameLines(bring, view.mine, theirs, theirProb, view.matrix, view.speed, lookup)) {
      const key = l.mode + (l.state ?? '');
      const old = best.get(key);
      if (!old || l.score > old.score) best.set(key, { ...l, view });
    }
  }
  const plain = best.get('neutral')?.score ?? -Infinity;
  return [...best.values()].filter((l) => !l.state || l.score > plain).sort((a, b) => b.score - a.score);
}

/** `set` with a tech applied; unchanged if it no longer fits. */
export function applyTech(set: ChampionsSet, tech: { move: string; replaces: string | null }): ChampionsSet {
  const moves = set.moves.filter((m): m is string => !!m);
  if (moves.includes(tech.move)) return set;
  if (tech.replaces === null) {
    return moves.length < 4 ? { ...set, moves: [...moves, tech.move].slice(0, 4) as ChampionsSet['moves'] } : set;
  }
  if (!moves.includes(tech.replaces)) return set;
  return {
    ...set,
    moves: moves.map((m) => (m === tech.replaces ? tech.move : m)) as ChampionsSet['moves'],
  };
}
