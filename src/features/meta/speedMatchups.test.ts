import { describe, expect, test } from 'vitest';
import { DexLookup, type RegulationData } from '../../data/dex';
import type { UsageData, UsageMon } from '../../data/usage';
import { EMPTY_SP, type ChampionsSet } from '../../engine/types';
import { foeSpeeds, mySpeed, speedMatchups, teamSpeedStates, teamTriggers } from './speedMatchups';
import dexJson from '../../../public/data/dex.json';
import regJson from '../../../public/data/regulations/m-c.json';
import usageJson from '../../../public/data/usage/m-c.json';

const lookup = new DexLookup(
  dexJson as unknown as ConstructorParameters<typeof DexLookup>[0],
  regJson as unknown as RegulationData,
);
const usage = usageJson as unknown as UsageData;

const set = (species: string, over: Partial<ChampionsSet> = {}): ChampionsSet => ({
  species,
  ability: '',
  alignment: 'Jolly',
  sp: { ...EMPTY_SP, spe: 32 },
  moves: ['Protect'],
  ...over,
});
const foe = (name: string, scarf: number, spe = 32): UsageMon => ({
  name,
  rank: 1,
  usage: 0.5,
  abilities: [['Rough Skin', 1]],
  items: [['Life Orb', 1 - scarf], ['Choice Scarf', scarf]],
  moves: [['Earthquake', 1]],
  spreads: [{ alignment: 'Jolly', sp: { ...EMPTY_SP, spe }, pct: 1 }],
  teammates: [],
});

describe('foeSpeeds', () => {
  test('a common Choice Scarf gets its own line; a rare or universal one does not add one', () => {
    const lines = (scarf: number) => foeSpeeds([foe('Garchomp', scarf)], lookup, {});
    const [plain, scarfed] = lines(0.49);
    expect(plain.boost).toBeUndefined();
    expect(scarfed.boost).toMatchObject({ kind: 'item', share: 0.49 });
    expect(scarfed.speed).toBe(Math.floor(plain.speed * 1.5));
    expect(lines(0.02).map((l) => l.key)).toEqual(['Garchomp']);
    expect(lines(0.95).map((l) => l.key)).toEqual(['Garchomp-Scarf']);
  });

  test('conditional Speed abilities get a line, unless the field settles it', () => {
    const real = (name: string, field = {}) =>
      foeSpeeds(usage.mons.filter((m) => m.name === name), lookup, field);
    const [plain, unburden] = real('Sneasler');
    expect(unburden.boost).toMatchObject({ label: 'Unburden', when: 'once its item is used' });
    expect(unburden.boost!.share).toBeGreaterThan(0.5);
    expect(unburden.speed).toBe(plain.speed * 2);
    // megas report through their forme ability
    expect(real('Swampert-Mega').map((l) => l.boost?.label)).toEqual([undefined, 'Swift Swim']);
    // Sand up: Excadrill's one line is already doubled, and rain can't be
    expect(real('Excadrill', { state: 'Sand' })).toHaveLength(1);
    expect(real('Excadrill', { state: 'Sand' })[0].speed).toBe(real('Excadrill')[1].speed);
    expect(real('Swampert-Mega', { state: 'Sand' })).toHaveLength(1);
  });

  test('every real ladder mon resolves to at least one line', () => {
    const lines = foeSpeeds(usage.mons, lookup, {});
    expect(new Set(lines.map((l) => l.name)).size).toBe(
      usage.mons.filter((m) => lookup.getSpecies(m.name)).length,
    );
    for (const l of lines) expect(l.maxSpeed).toBeGreaterThanOrEqual(l.speed);
  });
});

describe('speedMatchups', () => {
  const foes = foeSpeeds([foe('Garchomp', 0.49)], lookup, {});

  test('splits by who moves first, and Trick Room flips it while ties stay ties', () => {
    const me = set('Garchomp');
    const normal = speedMatchups(me, foes, {});
    expect(normal.ties.map((f) => f.key)).toEqual(['Garchomp']);
    expect(normal.after.map((f) => f.key)).toEqual(['Garchomp-Scarf']);
    const tr = speedMatchups(me, foes, { trickRoom: true });
    expect(tr.ties.map((f) => f.key)).toEqual(['Garchomp']);
    expect(tr.before.map((f) => f.key)).toEqual(['Garchomp-Scarf']);
  });

  test('spNeeded is the smallest investment that passes the foe', () => {
    const slower = foeSpeeds([foe('Garchomp', 0, 10)], lookup, {});
    const me = set('Garchomp', { sp: { ...EMPTY_SP, spe: 5 } });
    const n = speedMatchups(me, slower, {}).after[0].spNeeded!;
    const at = (spe: number) => mySpeed({ ...me, sp: { ...EMPTY_SP, spe } }, {});
    expect(at(5 + n)).toBeGreaterThan(slower[0].speed);
    expect(at(5 + n - 1)).toBeLessThanOrEqual(slower[0].speed);
    expect(speedMatchups(set('Garchomp'), foes, {}).ties[0].spNeeded).toBeNull();
  });

  test('my own item and Tailwind count', () => {
    const base = mySpeed(set('Garchomp'), {});
    expect(mySpeed(set('Garchomp', { item: 'Choice Scarf' }), {})).toBe(Math.floor(base * 1.5));
    expect(mySpeed(set('Garchomp'), { myTailwind: true })).toBe(base * 2);
  });
});

describe('teamSpeedStates', () => {
  const drill = set('Excadrill', { ability: 'Sand Rush' });
  test('needs both the setter and the abuser', () => {
    expect(teamSpeedStates([drill])).toEqual([]);
    expect(teamSpeedStates([drill, set('Tyranitar', { ability: 'Sand Stream' })])).toEqual(['Sand']);
    expect(mySpeed(drill, { state: 'Sand' })).toBe(mySpeed(drill, {}) * 2);
  });
  test('abilities without a team setter become their own toggle', () => {
    const cat = set('Sneasler', { ability: 'Unburden', item: 'White Herb' });
    expect(teamTriggers([drill, cat])).toEqual(['Sand Rush', 'Unburden']);
    expect(teamTriggers([drill, cat, set('Tyranitar', { ability: 'Sand Stream' })])).toEqual(['Unburden']);
    expect(mySpeed(cat, { triggered: ['Unburden'] })).toBe(mySpeed(cat, {}) * 2);
  });
});
