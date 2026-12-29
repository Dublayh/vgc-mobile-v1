/** Support rules and speed control on real dex data. */
import { describe, expect, it } from 'vitest';
import dexJson from '../../../public/data/dex.json';
import regJson from '../../../public/data/regulations/m-c.json';
import { DexLookup, type RegulationData } from '../../data/dex';
import type { MatchupAudit } from '../../engine/threat';
import { EMPTY_SP, type ChampionsSet } from '../../engine/types';
import { planBring, raceVerdict, setterOdds, verdictsUnder, type MatchupMatrix, type PlanSide } from './benchPlan';
import { applyTech, cheapestSlot, gameLines, speedContext, speedModes, supportThreats } from './gamePlan';
import { answersOf, sourcesOf, toActor, type SupportKind } from './support';

const lookup = new DexLookup(dexJson as never, regJson as unknown as RegulationData);

const set = (species: string, ability: string, moves: string[], item?: string): ChampionsSet => ({
  species, ability, item, alignment: 'Serious', sp: { ...EMPTY_SP }, moves: moves as ChampionsSet['moves'],
});
const actor = (s: ChampionsSet) => toActor(s.species, s, lookup, null);
const audit = (mySpeed: number, theirSpeed: number, out = 60, inc = 60, move = 'Protect'): MatchupAudit => ({
  outgoing: { move, maxPercent: out },
  incoming: { move: 'Earthquake', maxPercent: inc },
  mySpeed, theirSpeed, speed: 'tie', actsFirst: mySpeed > theirSpeed, verdict: 'shaky',
});
const vias = (kind: SupportKind, me: ChampionsSet, foe: ChampionsSet, duel = audit(100, 100)) => {
  const f = actor(foe);
  return answersOf(kind, actor(me), f, sourcesOf(f, kind, lookup)[0], duel, lookup).map((a) => a.via);
};

const trSetter = set('Farigiraf', 'Cud Chew', ['Trick Room']);
const whims = set('Whimsicott', 'Prankster', ['Tailwind']);

describe('raceVerdict', () => {
  it('gives an even trade to whoever moves first, and Tailwind / Trick Room flip it', () => {
    const a = audit(100, 120, 100, 100);
    expect(raceVerdict(a)).toBe('loses');
    expect(raceVerdict(a, 'myTailwind')).toBe('safe');
    expect(raceVerdict(a, 'trickRoom')).toBe('safe');
    expect(raceVerdict(audit(120, 100, 100, 100), 'theirTailwind')).toBe('loses');
  });
  it('is close when the side one turn behind hits first', () => {
    expect(raceVerdict(audit(120, 100, 60, 100))).toBe('shaky');
    expect(raceVerdict(audit(90, 100, 60, 100))).toBe('loses');
  });
  it('ignores Speed when one side is far ahead', () => {
    for (const m of ['neutral', 'myTailwind', 'theirTailwind', 'trickRoom'] as const)
      expect(raceVerdict(audit(100, 120, 100, 20), m)).toBe('safe');
  });
});

describe('support answers', () => {
  it('Taunt always beats Trick Room (−7 priority), even from a slower mon', () => {
    expect(vias('trickRoom', set('Incineroar', 'Intimidate', ['Taunt']), trSetter, audit(10, 200))).toContain('Taunt');
  });
  it('Taunt loses to Prankster Tailwind even from a faster mon', () => {
    expect(vias('tailwind', set('Incineroar', 'Intimidate', ['Taunt']), whims, audit(300, 100))).not.toContain('Taunt');
  });
  it('Prankster Taunt fails into Dark types', () => {
    const taunt = set('Whimsicott', 'Prankster', ['Taunt']);
    expect(vias('setup', taunt, set('Kingambit', 'Defiant', ['Swords Dance']))).not.toContain('Taunt');
    expect(vias('setup', taunt, set('Garchomp', 'Rough Skin', ['Swords Dance']))).toContain('Taunt');
  });
  it('Fake Out stops Prankster Tailwind, but not a Ghost or an Armor Tail user', () => {
    const fake = set('Incineroar', 'Intimidate', ['Fake Out']);
    expect(vias('tailwind', fake, whims)).toContain('Fake Out');
    expect(vias('trickRoom', fake, set('Sinistcha', 'Hospitality', ['Trick Room']))).not.toContain('Fake Out');
    expect(vias('trickRoom', fake, set('Farigiraf', 'Armor Tail', ['Trick Room']))).not.toContain('Fake Out');
  });
  it('a KO only counts if it lands before the setter moves and no Focus Sash holds', () => {
    const ko = set('Kingambit', 'Defiant', ['Iron Head']);
    const hit = (mine: number) => audit(mine, 100, 120, 60, 'Iron Head');
    expect(vias('trickRoom', ko, trSetter, hit(50))).toContain('Iron Head');
    expect(vias('tailwind', ko, set('Pelipper', 'Drizzle', ['Tailwind']), hit(50))).not.toContain('Iron Head');
    expect(vias('trickRoom', ko, { ...trSetter, item: 'Focus Sash' }, hit(50))).not.toContain('Iron Head');
  });
  it('Grass types ignore Rage Powder but not Follow Me', () => {
    const grass = set('Rillaboom', 'Grassy Surge', ['Wood Hammer']);
    expect(vias('redirection', grass, set('Sinistcha', 'Hospitality', ['Rage Powder']))).toContain('Grass type');
    expect(vias('redirection', grass, set('Indeedee-F', 'Psychic Surge', ['Follow Me']))).not.toContain('Grass type');
  });
});

/** 2 v 1 board: mine[0] sets Tailwind, everything trades OHKOs and they are faster. */
function board(foe: ChampionsSet, damage = 100) {
  const mine = [set('Whimsicott', 'Prankster', ['Tailwind', 'Moonblast']), set('Incineroar', 'Intimidate', ['Flare Blitz', 'Darkest Lariat', 'Snarl', 'Protect'])];
  const audits = mine.map((s) => [audit(80, 120, damage, damage, s.moves[0] === 'Tailwind' ? 'Moonblast' : 'Flare Blitz')]);
  const m: MatchupMatrix = { audits, mine: [['loses'], ['loses']], theirs: [['safe', 'safe']] };
  const a = mine.map(actor);
  const b = [actor(foe)];
  return { mine, m, a, b, speed: speedContext(a, b, m, lookup) };
}

describe('speed control in the plan', () => {
  it('knows who sets it and what it changes', () => {
    const { m, speed } = board(set('Garchomp', 'Rough Skin', ['Earthquake']));
    expect(speed.mine.tailwind.carry).toEqual([1, 0]);
    const modes = speedModes([0, 1], [0], m, speed);
    expect(modes.map((x) => [x.mode, x.first, x.wins])).toEqual([['neutral', 0, 0], ['myTailwind', 2, 2]]);
    expect(verdictsUnder(m, 'myTailwind').theirs).toEqual([['loses', 'loses']]);
  });
  it('an answer lowers the odds the field goes up', () => {
    const free = board(set('Garchomp', 'Rough Skin', ['Earthquake'])).speed.mine.tailwind;
    const met = board(set('Rillaboom', 'Grassy Surge', ['Fake Out'])).speed.mine.tailwind;
    expect(setterOdds(free, [[0, 1]], [[0, 1]])).toBe(1);
    expect(setterOdds(met, [[0, 1]], [[0, 1]])).toBeLessThan(0.5);
  });
  it('brings a Tailwind setter over an otherwise equal mon', () => {
    const n = 7;
    const mk = (i: number) => set('Whimsicott', 'Infiltrator', i === 6 ? ['Tailwind'] : ['Moonblast']);
    const side = (sets: ChampionsSet[]): PlanSide => ({ mons: sets.map((s, i) => ({ name: `m${i}`, set: s, usage: 0.1, roles: [] })) });
    const mine = [...Array(n).keys()].map(mk);
    const foe = [set('Garchomp', 'Rough Skin', ['Earthquake'])];
    const m: MatchupMatrix = {
      audits: mine.map(() => [audit(80, 120, 100, 100)]),
      mine: mine.map(() => ['loses']),
      theirs: [mine.map(() => 'safe' as const)],
    };
    const speed = speedContext(mine.map(actor), foe.map(actor), m, lookup);
    expect(planBring(side(mine), side(foe), m, speed).myOptions[0].bring).toContain(6);
  });
  it('offers a Tailwind line led by the setter', () => {
    const { m, a, b, speed } = board(set('Garchomp', 'Rough Skin', ['Earthquake']));
    const line = gameLines([0, 1], a, b, [1], m, speed, lookup)[0];
    expect(line.mode).toBe('myTailwind');
    expect(line.leads[0]).toBe(0);
    expect(line.flips.map((f) => f.index).sort()).toEqual([0, 1]);
  });
});

describe('lead cover', () => {
  it('does not count Fake Out next to our own Psychic Surge', () => {
    const sets = [set('Indeedee-F', 'Psychic Surge', ['Trick Room']), set('Incineroar', 'Inner Focus', ['Fake Out'])];
    const m: MatchupMatrix = { audits: sets.map(() => [audit(80, 120)]), mine: [['loses'], ['loses']], theirs: [['safe', 'safe']] };
    const a = sets.map(actor);
    const b = [actor(set('Garchomp', 'Rough Skin', ['Earthquake']))];
    const lines = gameLines([0, 1], a, b, [1], m, speedContext(a, b, m, lookup), lookup);
    expect(lines.find((l) => l.mode === 'trickRoom')!.cover).toBeNull();
  });
});

describe('techs', () => {
  it('suggests a legal answer in the cheapest slot, never Protect or the main attack', () => {
    const { m, a, b } = board(trSetter, 60);
    const tr = supportThreats([1], a, b, [1], m, lookup).find((t) => t.kind === 'trickRoom')!;
    expect(tr.answers).toEqual([]);
    expect(tr.techs.length).toBeGreaterThan(0);
    for (const t of tr.techs) {
      expect(a[1].learnset.has(lookup.getMove(t.move)!.id)).toBe(true);
      expect(['Protect', 'Flare Blitz']).not.toContain(t.replaces);
    }
    expect(cheapestSlot(a[1], m.audits[1], [1])?.move?.name).not.toBe('Flare Blitz');
  });
  it('applies cleanly and does nothing once it no longer fits', () => {
    const s = set('Incineroar', 'Intimidate', ['Fake Out', 'Snarl', 'Flare Blitz', 'Protect']);
    expect(applyTech(s, { move: 'Taunt', replaces: 'Snarl' }).moves).toEqual(['Fake Out', 'Taunt', 'Flare Blitz', 'Protect']);
    expect(applyTech(s, { move: 'Taunt', replaces: 'U-turn' })).toBe(s);
  });
});
