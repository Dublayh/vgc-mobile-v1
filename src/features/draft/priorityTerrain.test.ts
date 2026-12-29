/** Priority attacks in the damage race and team terrain, on real data. */
import { describe, expect, it } from 'vitest';
import dexJson from '../../../public/data/dex.json';
import regJson from '../../../public/data/regulations/m-c.json';
import usageJson from '../../../public/data/usage/m-c.json';
import { DexLookup, type RegulationData } from '../../data/dex';
import { UsageLookup, type UsageData } from '../../data/usage';
import { auditMatchup, type Hit, type MatchupAudit } from '../../engine/threat';
import type { ChampionsSet } from '../../engine/types';
import { usageMonToSet } from '../meta/threatSet';
import { buildMatchupMatrix, matchupMatrixNow, raceVerdict } from './benchPlan';
import { analyzeDraftMatchup } from './draftPipeline';
import { cheapestSlot, fieldSummaries, priorityEdges, rosterFields, speedContext, toActors } from './gamePlan';
import { tuneMoves } from './moveTuning';
import { toPlanSide } from './planInputs';
import { answersOf, sourcesOf, toActor } from './support';

const lookup = new DexLookup(dexJson as never, regJson as unknown as RegulationData);
const usage = new UsageLookup(usageJson as unknown as UsageData);
const ladder = (n: string): ChampionsSet => usageMonToSet(usage.get(n)!, lookup)!;
const withMoves = (n: string, moves: string[], ability?: string): ChampionsSet => ({
  ...ladder(n), ...(ability ? { ability } : {}), moves: moves as ChampionsSet['moves'],
});
const foesOf = (names: string[]) =>
  names.map((name) => ({ name, set: ladder(name), types: lookup.getSpecies(name)!.types, weight: 0.6 }));

const hit = (move: string, maxPercent: number, priority = 0, extra: Partial<Hit> = {}): Hit => ({ move, maxPercent, priority, ...extra });
const best = (hits: Hit[]) => hits.reduce((a, b) => (b.maxPercent > a.maxPercent ? b : a));
const race = (mySpeed: number, theirSpeed: number, mine: Hit[], theirs: Hit[]): MatchupAudit => ({
  outgoing: best(mine), incoming: best(theirs), outgoingHits: mine, incomingHits: theirs,
  mySpeed, theirSpeed, speed: 'tie', actsFirst: mySpeed > theirSpeed, verdict: 'shaky',
});

describe('priority in the race', () => {
  const big = [hit('Close Combat', 100)];
  it('a priority KO beats Speed, Tailwind and Trick Room', () => {
    const a = race(50, 200, [hit('Bullet Punch', 100, 1)], big);
    for (const m of ['neutral', 'theirTailwind', 'trickRoom'] as const) expect(raceVerdict(a, m)).toBe('safe');
    expect(raceVerdict(a, 'neutral', { noPriority: true })).toBe('loses');
  });
  it('can finish after a stronger first hit, but only if the damage adds up', () => {
    const two = [hit('Close Combat', 60)];
    expect(raceVerdict(race(50, 200, [hit('Iron Head', 70), hit('Bullet Punch', 35, 1)], two))).toBe('safe');
    expect(raceVerdict(race(50, 200, [hit('Iron Head', 70), hit('Bullet Punch', 20, 1)], two))).toBe('loses');
  });
  it('higher bracket wins, then Speed', () => {
    const jet = [hit('Aqua Jet', 100, 1)];
    expect(raceVerdict(race(50, 200, [hit('Extreme Speed', 100, 2)], jet))).toBe('safe');
    expect(raceVerdict(race(50, 200, [hit('Bullet Punch', 100, 1)], jet))).toBe('loses');
  });
  it('Sucker Punch is only half a win, and turn-1 moves cannot finish later', () => {
    expect(raceVerdict(race(50, 200, [hit('Sucker Punch', 100, 1, { guess: true })], big))).toBe('shaky');
    const late = [hit('Leech Life', 60), hit('First Impression', 90, 2, { once: true })];
    expect(raceVerdict(race(50, 200, late, [hit('Close Combat', 60)]))).toBe('loses');
  });
  it('a move with negative priority finishes last even from the faster mon', () => {
    expect(raceVerdict(race(200, 50, [hit('Focus Punch', 100, -3)], big))).toBe('loses');
  });
});

describe('priority and terrain in the audit', () => {
  const glide = withMoves('Rillaboom', ['Grassy Glide'], 'Grassy Surge');
  const plain = withMoves('Rillaboom', ['Grassy Glide'], 'Overgrow');
  const priorityOf = (s: ChampionsSet, foe: string, ctx = {}) => auditMatchup(s, ladder(foe), ctx).outgoingHits?.[0]?.priority;

  it('Grassy Glide jumps the queue only with the terrain up, whoever set it', () => {
    expect(priorityOf(glide, 'Garchomp')).toBe(1);
    expect(priorityOf(plain, 'Garchomp')).toBe(0);
    expect(priorityOf(plain, 'Garchomp', { terrain: 'Grassy' })).toBe(1);
  });
  it('terrain changes power: Grass 1.3×, Earthquake halved', () => {
    const pct = (s: ChampionsSet, foe: string, terrain?: 'Grassy') => auditMatchup(s, ladder(foe), { terrain }).outgoing!.maxPercent;
    expect(pct(plain, 'Garchomp', 'Grassy') / pct(plain, 'Garchomp')).toBeCloseTo(1.3, 1);
    const eq = withMoves('Garchomp', ['Earthquake']);
    expect(pct(eq, 'Incineroar', 'Grassy') / pct(eq, 'Incineroar')).toBeCloseTo(0.5, 1);
  });
  it('Armor Tail and a teammate’s Psychic Terrain block priority; Flying types stay exposed', () => {
    const tail = { ...ladder('Farigiraf'), ability: 'Armor Tail' };
    expect(auditMatchup(glide, tail).outgoing).toBeNull();
    expect(auditMatchup(plain, tail).outgoing).not.toBeNull();
    const punch = withMoves('Scizor', ['Bullet Punch']);
    expect(auditMatchup(punch, ladder('Garchomp'), { terrain: 'Psychic' }).outgoing).toBeNull();
    expect(auditMatchup(punch, ladder('Charizard-Mega-Y'), { terrain: 'Psychic' }).outgoing).not.toBeNull();
  });
  it('Surge Surfer doubles Speed and Expanding Force hits both foes', () => {
    const at = (s: ChampionsSet, terrain?: 'Electric' | 'Psychic') => auditMatchup(s, ladder('Garchomp'), { terrain });
    const base = ladder('Garchomp');
    const surfer = { ...base, species: 'Raichu-Alola', megaStone: undefined, item: undefined, ability: 'Surge Surfer', moves: ['Expanding Force'] as ChampionsSet['moves'] };
    expect(at(surfer, 'Electric').mySpeed).toBe(at(surfer).mySpeed * 2);
    expect(at(surfer).outgoingSpread).toBeNull();
    expect(at(surfer, 'Psychic').outgoingSpread?.move).toBe('Expanding Force');
  });
});

describe('in the plan', () => {
  it('terrain is a field of its own, with priority edges to show', async () => {
    const mine = ['Rillaboom', 'Incineroar', 'Sneasler', 'Primarina'].map(ladder);
    mine[0] = { ...mine[0], ability: 'Grassy Surge' };
    const theirs = ['Garchomp', 'Milotic', 'Basculegion', 'Kingambit'].map(ladder);
    expect(rosterFields(mine, lookup)).toEqual(['Grassy']);
    const m = (await buildMatchupMatrix(mine, theirs, {}))!;
    const up = (await buildMatchupMatrix(mine, theirs, { terrain: 'Grassy' }))!;
    const a = toActors(toPlanSide(mine, lookup, usage, []), lookup, usage);
    const b = toActors(toPlanSide(theirs, lookup, usage, []), lookup, usage);
    const all = [0, 1, 2, 3];
    const speed = speedContext(a, b, m, lookup, { Grassy: up });
    expect(fieldSummaries(all, all, a, b, speed)).toMatchObject([{ state: 'Grassy', mySetters: [0], theirSetters: [] }]);
    for (const e of priorityEdges(all, all, m, 'neutral')) {
      expect(e.foes.length).toBeGreaterThan(0);
      expect((e.mine ? mine : theirs)[e.index].moves).toContain(e.move);
    }
  });

  it('weather and terrain can be up together, each doing its part', () => {
    const mine = [withMoves('Rillaboom', ['Grassy Glide'], 'Overgrow'), withMoves('Basculegion', ['Wave Crash'], 'Swift Swim')];
    const at = (ctx: object) => matchupMatrixNow(mine, [ladder('Garchomp')], ctx).audits.map((r) => r[0]!);
    const both = at({ weather: 'Rain', terrain: 'Grassy' });
    expect(both[0].outgoing).toEqual(at({ terrain: 'Grassy' })[0].outgoing);
    expect(both[0].outgoingHits![0].priority).toBe(1);
    expect(both[1].outgoing).toEqual(at({ weather: 'Rain' })[1].outgoing);
    expect(both[1].mySpeed).toBe(at({})[1].mySpeed * 2);
  });

  it('a tech never costs the priority move that wins a matchup', () => {
    const s = withMoves('Scizor', ['Bullet Punch', 'U-turn', 'Close Combat', 'Protect']);
    const x = race(50, 200, [hit('Close Combat', 110), hit('Bullet Punch', 100, 1), hit('U-turn', 20)], [hit('Flare Blitz', 100)]);
    expect(cheapestSlot(toActor('Scizor', s, lookup, null), [x], [1])?.move?.name).toBe('U-turn');
  });

  it('priority attacks are something to answer', () => {
    const foe = toActor('Rillaboom', withMoves('Rillaboom', ['Grassy Glide'], 'Grassy Surge'), lookup, null);
    const src = sourcesOf(foe, 'priority', lookup)[0];
    const duel = { mySpeed: 1, theirSpeed: 2, outgoing: null };
    const vias = (n: string, ability: string, moves: string[]) =>
      answersOf('priority', toActor(n, withMoves(n, moves, ability), lookup, null), foe, src, duel, lookup).map((x) => x.via);
    expect(vias('Farigiraf', 'Armor Tail', ['Psychic'])).toEqual(['Armor Tail']);
    expect(vias('Garchomp', 'Rough Skin', ['Earthquake'])).toEqual([]);
  });
});

describe('terrain in set tuning', () => {
  const foes = foesOf(['Sneasler', 'Garchomp', 'Incineroar', 'Rillaboom']);
  const gardevoir = withMoves('Gardevoir', ['Psychic', 'Protect', 'Trick Room', 'Helping Hand'], 'Telepathy');

  it('a Psychic Terrain teammate puts Expanding Force on the table, no teammate does not', () => {
    expect(tuneMoves(gardevoir, foes, lookup, 'Doubles').set.moves).not.toContain('Expanding Force');
    const team = { terrain: 'Psychic' as const, odds: 0.9 };
    expect(tuneMoves(gardevoir, foes, lookup, 'Doubles', undefined, team).set.moves).toContain('Expanding Force');
    expect(tuneMoves(gardevoir, foes, lookup, 'Doubles', undefined, { ...team, odds: 0.15 }).set.moves).not.toContain('Expanding Force');
  });

  it('a Psychic Surge mon swaps Psychic for Expanding Force itself', () => {
    const indeedee = withMoves('Indeedee', ['Psychic', 'Protect', 'Trick Room', 'Imprison'], 'Psychic Surge');
    expect(tuneMoves(indeedee, foes, lookup, 'Doubles').set.moves).toContain('Expanding Force');
  });

  it('runs end to end with terrain on both sides', async () => {
    const r = await analyzeDraftMatchup({
      myPicks: ['Rillaboom', 'Incineroar', 'Sneasler', 'Primarina', 'Gholdengo', 'Garchomp', 'Kingambit'],
      theirPicks: ['Indeedee-F', 'Gardevoir', 'Milotic', 'Basculegion', 'Dragonite', 'Whimsicott', 'Tyranitar'],
      lookup, usage, gameType: 'Doubles',
    });
    expect(Object.keys(r!.fields).sort()).toEqual(['Grassy', 'Psychic', 'Sand']);
  });
});
