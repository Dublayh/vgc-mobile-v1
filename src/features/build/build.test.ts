/** Build to beat on real ladder data. */
import { describe, expect, it } from 'vitest';
import dexJson from '../../../public/data/dex.json';
import regJson from '../../../public/data/regulations/m-c.json';
import usageJson from '../../../public/data/usage/m-c.json';
import { DexLookup, type RegulationData } from '../../data/dex';
import { UsageLookup } from '../../data/usage';
import { setViolations, teamViolations } from '../../engine/legality';
import { legalFormes, metaFoes, resolveSet } from './suggestedSet';
import { validateSP } from '../../engine/stats';
import type { MatchupAudit } from '../../engine/threat';
import type { ChampionsSet } from '../../engine/types';
import { toActor } from '../draft/support';
import { usageMonToSet } from '../meta/threatSet';
import { buildToBeat, isAvoided, settleItems, worthIt } from './buildToBeat';
import { pairPlay, toFighter, toFoe } from './pairPlay';
import { playText } from './playText';

const lookup = new DexLookup(dexJson as never, regJson as unknown as RegulationData);
const usage = new UsageLookup(usageJson as never);
const setOf = (name: string, over: Partial<ChampionsSet> = {}): ChampionsSet => ({
  ...usageMonToSet(usage.get(name)!, lookup)!,
  ...over,
});
/** One of mine vs. the target with the numbers spelled out, so each test is about one rule. */
interface Side {
  mon: string;
  moves: string[];
  /** max damage % of its attacks, by move */
  deals?: Record<string, number>;
  /** max damage % the target's attacks do to it */
  takes: Record<string, number>;
  speed: number;
  ability?: string;
}
const TARGET_SPEED = 100;
const play = (a: Side, b: Side, target: { mon: string; moves: string[]; ability?: string }) => {
  const actor = (mon: string, moves: string[], ability = 'Pressure') =>
    toActor(mon, setOf(mon, { moves: moves as ChampionsSet['moves'], ability, item: undefined }), lookup, null);
  const foe = toFoe(actor(target.mon, target.moves, target.ability));
  const hits = (of: Record<string, number>) =>
    Object.entries(of).map(([move, maxPercent]) => ({
      move,
      maxPercent,
      priority: lookup.getMove(move)!.priority,
      ...(move === 'Fake Out' ? { once: true } : {}),
    }));
  const side = (x: Side) =>
    toFighter(
      actor(x.mon, x.moves, x.ability),
      foe,
      {
        mySpeed: x.speed,
        theirSpeed: TARGET_SPEED,
        outgoingHits: hits(x.deals ?? {}),
        incomingHits: hits(x.takes),
      } as unknown as MatchupAudit,
      lookup,
    );
  return pairPlay(side(a), side(b), foe);
};
const kinds = (p: ReturnType<typeof play>) => p.steps.map((s) => s.kind);

describe('pairPlay', () => {
  const target = { mon: 'Garchomp', moves: ['Dragon Claw'] };
  /** KOs the target, but is slower and gets KO'd first */
  const slowKO: Side = { mon: 'Kingambit', moves: ['Iron Head'], deals: { 'Iron Head': 150 }, takes: { 'Dragon Claw': 120 }, speed: 50 };
  const bystander: Side = { mon: 'Incineroar', moves: ['Parting Shot'], takes: { 'Dragon Claw': 30 }, speed: 60 };
  const withMove = (move: string, extra: Partial<Side> = {}): Side => ({ ...bystander, moves: [move], ...extra });

  it('Fake Out buys a slower partner the KO', () => {
    const p = play(withMove('Fake Out', { deals: { 'Fake Out': 10 } }), slowKO, target);
    expect(kinds(p)).toEqual(['fakeOut', 'attack']);
    expect(p).toMatchObject({ koTurn: 1, lost: 0 });
    expect(p.value).toBeGreaterThan(play(bystander, slowKO, target).value);
  });

  it('never plans Fake Out into a Ghost, which it can\'t touch', () => {
    const p = play(withMove('Fake Out'), slowKO, { ...target, mon: 'Gengar-Mega' });
    expect(kinds(p)).not.toContain('fakeOut');
  });

  it('redirection protects a partner, unless the target ignores powder or hits both', () => {
    const p = play(withMove('Rage Powder'), slowKO, target);
    expect(kinds(p)).toEqual(['redirect', 'attack']);
    expect(p.lost).toBe(0);
    const grass = play(withMove('Rage Powder'), slowKO, { ...target, mon: 'Rillaboom' });
    expect(grass.value).toBeLessThan(p.value);
    const spread = { 'Rock Slide': 120 };
    const both = play(
      withMove('Rage Powder', { takes: { 'Rock Slide': 30 } }),
      { ...slowKO, takes: spread },
      { ...target, moves: ['Rock Slide'] },
    );
    expect(both.value).toBeLessThan(p.value);
  });

  it('Tailwind counts when it lets a partner move first, and is skipped when it already does', () => {
    const setter = withMove('Tailwind', { speed: 130 });
    const flips = play(setter, { ...slowKO, speed: 60 }, target);
    expect(kinds(flips)).toEqual(['tailwind', 'attack']);
    expect(flips).toMatchObject({ koTurn: 1, lost: 0 });
    // Too slow even with it.
    expect(play(setter, { ...slowKO, speed: 40 }, target).value).toBeLessThan(flips.value);
  });

  it('Trick Room only starts mattering the turn after', () => {
    // Needs two hits and only lives to throw the second if it moves first by then.
    const twoHits: Side = { ...slowKO, takes: { 'Dragon Claw': 45 }, deals: { 'Iron Head': 60 } };
    const p = play(withMove('Trick Room', { mon: 'Farigiraf' }), twoHits, target);
    expect(kinds(p)).toContain('trickRoom');
    expect(p).toMatchObject({ koTurn: 2, lost: 0 });
    expect(p.value).toBeGreaterThan(play(bystander, twoHits, target).value);
  });

  it('counts the user of Final Gambit as lost', () => {
    const gambit: Side = { mon: 'Staraptor', moves: ['Final Gambit'], deals: { 'Final Gambit': 200 }, takes: { 'Dragon Claw': 60 }, speed: 200 };
    const p = play(gambit, bystander, target);
    expect(p).toMatchObject({ koTurn: 1, lost: 1 });
    const brave = { ...gambit, moves: ['Brave Bird'], deals: { 'Brave Bird': 200 } };
    expect(play(brave, bystander, target).value).toBeGreaterThan(p.value);
  });

  it('Intimidate cuts physical damage both ways', () => {
    const fast: Side = { ...slowKO, speed: 150, deals: { 'Iron Head': 120 }, takes: { 'Dragon Claw': 30 } };
    expect(play(fast, bystander, target).koTurn).toBe(1);
    expect(play(fast, bystander, { ...target, ability: 'Intimidate' }).koTurn).toBe(2);
    // 120% becomes 80%: the slower attacker lives to get its KO.
    expect(play({ ...bystander, ability: 'Intimidate' }, slowKO, target).lost).toBe(0);
  });
});

describe('playText', () => {
  it('names the KO last and says who is free', () => {
    const step = { turn: 1, who: 0 as const, move: 'Wood Hammer', kind: 'attack' as const };
    expect(playText({ value: 1, steps: [step], koTurn: 1, lost: 0 }, ['A', 'B'], 'T')).toEqual([
      'A KOs it with Wood Hammer. B is free to act on its partner.',
    ]);
    expect(playText({ value: -1, steps: [step], koTurn: null, lost: 2 }, ['A', 'B'], 'T').at(-1)).toMatch(
      /still standing/,
    );
  });
});

describe('settleItems', () => {
  it('keeps megas on their stones and gives everyone else different items', () => {
    const sets = ['Garchomp-Mega', 'Incineroar', 'Rillaboom', 'Whimsicott'].map((n) => setOf(n));
    for (const s of sets.slice(1)) s.item = 'Sitrus Berry';
    const out = settleItems(sets, [false, false, true, false], usage, lookup, lookup.legalityContext());
    expect(out[0].item).toBe('Garchompite');
    expect(out[2].item).toBe('Sitrus Berry'); // the user's own pick keeps its item
    expect(new Set(out.map((s) => s.item)).size).toBe(4);
  });
});

describe('worthIt', () => {
  const targets = new Set(['Garchomp']);
  const gain = { foe: 'Garchomp', kind: 'gain' as const, text: '' };
  const cost = (foe: string) => ({ foe, kind: 'cost' as const, text: '' });
  it('takes a clear win only', () => {
    expect(worthIt([gain], targets)).toBe(true);
    expect(worthIt([gain, cost('Milotic')], targets)).toBe(true);
    expect(worthIt([gain, cost('Milotic'), cost('Heatran')], targets)).toBe(false);
    expect(worthIt([gain, cost('Garchomp')], targets)).toBe(false);
    expect(worthIt([], targets)).toBe(false);
  });
});

describe('resolveSet', () => {
  it('has a legal four-move set for every mon in the regulation', () => {
    const foes = metaFoes(usage, lookup);
    const ctx = lookup.legalityContext();
    const formes = legalFormes(lookup);
    expect(formes.length).toBeGreaterThan(300);
    for (const { name } of formes) {
      const found = resolveSet(name, lookup, usage, foes);
      expect(found, name).not.toBeNull();
      if (!found!.generated) continue;
      expect(setViolations(found!.set, ctx), name).toEqual([]);
      expect(found!.set.moves.filter(Boolean), name).toHaveLength(4);
      expect(validateSP(found!.set.sp).valid, name).toBe(true);
    }
  });

  it('prefers what people really run', () => {
    expect(resolveSet('Incineroar', lookup, usage)!.generated).toBe(false);
    expect(resolveSet('Umbreon', lookup, usage)!.generated).toBe(true);
  });
});

// A whole build takes seconds, and CI machines are several times slower than a desktop.
describe('buildToBeat', { timeout: 60_000 }, () => {
  const targets = ['Incineroar', 'Sneasler', 'Whimsicott'];

  it('returns different, legal teams of six with a plan for every target', async () => {
    const teams = (await buildToBeat({ targets, locked: [], usage, lookup }))!;
    expect(teams).toHaveLength(3);
    for (const t of teams) {
      expect(t.sets).toHaveLength(6);
      const team = { id: 'x', name: 'x', regulation: 'm-c', format: 'doubles' as const, sets: t.sets };
      expect(teamViolations(team, lookup.legalityContext())).toEqual([]);
      expect(t.sets.filter((s) => s.megaStone).length).toBeLessThanOrEqual(2);
      expect(t.plans.map((p) => p.name)).toEqual(targets);
      for (const p of t.plans) {
        expect(p.pair[0]).not.toBe(p.pair[1]);
        // Only one of the two can Mega Evolve.
        expect(p.pair.filter((i) => t.sets[i].megaStone).length).toBeLessThanOrEqual(1);
      }
    }
    const rosters = teams.map((t) => t.sets.map((s) => s.species));
    expect(rosters[0].filter((s) => !rosters[1].includes(s)).length).toBeGreaterThanOrEqual(2);
    // Whimsicott's Tailwind is part of the matchup, not just its damage.
    expect(teams[0].plans[2].denials.map((d) => d.kind)).toContain('tailwind');
  });

  it('keeps the mons you asked for, with their item, ability and moves', async () => {
    const mine = setOf('Pelipper', { item: 'Leftovers' });
    const teams = (await buildToBeat({ targets, locked: [mine], usage, lookup }))!;
    expect(teams.length).toBeGreaterThan(0);
    for (const t of teams) {
      const { sp: _sp, alignment: _al, ...kept } = t.sets[t.locked.indexOf(true)];
      const { sp: _sp2, alignment: _al2, ...asked } = mine;
      expect(kept).toEqual(asked);
    }
  });

  it('tunes spreads only for a gain it can name, and never past the SP rules', async () => {
    // Slower than Garchomp by a little, or close to a KO: something here is worth a benchmark.
    const teams = (await buildToBeat({ targets: ['Garchomp', 'Kingambit', 'Rillaboom'], locked: [], usage, lookup }))!;
    const all = teams.flatMap((t) => t.sets.map((set, i) => ({ set, tuned: t.tuned[i] })));
    const changed = all.filter((m) => m.tuned);
    expect(changed.length).toBeGreaterThan(0);
    for (const { set, tuned } of changed) {
      expect(validateSP(set.sp).valid).toBe(true);
      expect({ sp: set.sp, alignment: set.alignment }).not.toEqual(tuned!.from);
      expect(tuned!.reasons.some((r) => r.kind === 'gain')).toBe(true);
      expect(tuned!.reasons.filter((r) => r.kind === 'cost').map((r) => r.foe)).not.toContain('Kingambit');
      // Gains are about the targets, not some other mon.
      for (const r of tuned!.reasons.filter((x) => x.kind === 'gain'))
        expect(['Garchomp', 'Kingambit', 'Rillaboom']).toContain(r.foe);
    }
  });

  it('works with mons nobody has ladder data for, as target and as pick', async () => {
    const umbreon = resolveSet('Umbreon', lookup, usage)!.set;
    const teams = (await buildToBeat({ targets: ['Machamp'], locked: [umbreon], usage, lookup }))!;
    expect(teams.length).toBeGreaterThan(0);
    for (const t of teams) {
      expect(t.names).toContain('Umbreon');
      expect(t.generated[t.names.indexOf('Umbreon')]).toBe(true);
      expect(t.plans.map((p) => [p.name, p.generated])).toEqual([['Machamp', true]]);
    }
  });

  it('never suggests what you left out, megas included', async () => {
    const avoid = ['Rillaboom', 'Garchomp', 'Charizard-Mega-Y'];
    const teams = (await buildToBeat({ targets, locked: [], avoid, usage, lookup }))!;
    expect(teams).toHaveLength(3);
    const species = teams.flatMap((t) => t.sets.map((s) => s.species));
    expect(species).not.toContain('Rillaboom');
    expect(species).not.toContain('Garchomp');
    expect(teams.flatMap((t) => t.names)).not.toContain('Charizard-Mega-Y');
    // Leaving out a mega says nothing about the rest of its species.
    expect(isAvoided('Charizard-Mega-X', avoid, lookup)).toBe(false);
    expect(isAvoided('Garchomp-Mega', avoid, lookup)).toBe(true);
  });

  it('stops when cancelled, and has nothing to build without targets', async () => {
    expect(await buildToBeat({ targets, locked: [], usage, lookup, cancelled: () => true })).toBeNull();
    expect(await buildToBeat({ targets: [], locked: [], usage, lookup })).toEqual([]);
  });
});
