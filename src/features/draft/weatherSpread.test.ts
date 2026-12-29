/** Team weather (Swift Swim & co.) and spread moves, on real data. */
import { describe, expect, it } from 'vitest';
import dexJson from '../../../public/data/dex.json';
import regJson from '../../../public/data/regulations/m-c.json';
import usageJson from '../../../public/data/usage/m-c.json';
import { DexLookup, type RegulationData } from '../../data/dex';
import { UsageLookup, type UsageData } from '../../data/usage';
import type { ChampionsSet } from '../../engine/types';
import { auditMatchup } from '../../engine/threat';
import { usageMonToSet } from '../meta/threatSet';
import { buildMatchupMatrix, planBring, raceVerdict, spreadScore } from './benchPlan';
import { gameLines, rosterFields, speedContext, speedLadder, toActors, fieldSummaries, type FieldMatrices } from './gamePlan';
import { accuracyIn, tuneMoves } from './moveTuning';
import { toPlanSide } from './planInputs';
import { baseSetFor } from './setOptimizer';

const lookup = new DexLookup(dexJson as never, regJson as unknown as RegulationData);
const usage = new UsageLookup(usageJson as unknown as UsageData);
const ladder = (n: string): ChampionsSet => usageMonToSet(usage.get(n)!, lookup)!;
const foesOf = (names: string[]) =>
  names.map((name) => ({ name, set: ladder(name), types: lookup.getSpecies(name)!.types, weight: 0.6 }));

describe('team weather', () => {
  const excadrill = { ...ladder('Excadrill'), ability: 'Sand Rush' };

  it('doubles Speed in the audit when a teammate set it', () => {
    const foe = ladder('Garchomp');
    const plain = auditMatchup(excadrill, foe);
    const sand = auditMatchup(excadrill, foe, { weather: 'Sand' });
    expect(sand.mySpeed).toBe(plain.mySpeed * 2);
    expect(auditMatchup(excadrill, foe, { weather: 'Rain' }).mySpeed).toBe(plain.mySpeed);
  });

  it('feeds the bring odds, the summary, the Speed list and a line of its own', async () => {
    const mine = [ladder('Tyranitar'), excadrill, ...['Incineroar', 'Rillaboom', 'Sylveon', 'Whimsicott', 'Milotic', 'Gholdengo'].map(ladder)];
    const theirs = ['Garchomp', 'Sneasler', 'Kingambit', 'Farigiraf', 'Staraptor-Mega', 'Sinistcha'].map(ladder);
    expect(rosterFields(mine, lookup)).toEqual(['Sand', 'Grassy']);
    const plain = (await buildMatchupMatrix(mine, theirs, {}))!;
    const fields: FieldMatrices = { Sand: (await buildMatchupMatrix(mine, theirs, { weather: 'Sand' }))! };
    const me = toPlanSide(mine, lookup, usage, []);
    const them = toPlanSide(theirs, lookup, usage, []);
    const a = toActors(me, lookup, usage);
    const b = toActors(them, lookup, usage);
    const without = planBring(me, them, plain, speedContext(a, b, plain, lookup));
    const speed = speedContext(a, b, plain, lookup, fields);
    const withSand = planBring(me, them, plain, speed);
    // Setter and abuser together: worth more once the plan can see the sand.
    const core = (p: typeof withSand) =>
      p.myOptions.filter((o) => o.bring.includes(0) && o.bring.includes(1)).reduce((s, o) => s + o.prob!, 0);
    expect(core(withSand)).toBeGreaterThan(core(without));

    const all = [0, 1, 2, 3, 4, 5];
    const [sand] = fieldSummaries(all, all, a, b, speed);
    expect(sand).toMatchObject({ state: 'Sand', mySetters: [0], theirSetters: [], myFast: [1] });

    const row = [0, 1].map((index) => ({ index, set: mine[index], name: '' }));
    const at = (w?: 'Sand') => speedLadder(row, [], 'neutral', { weather: w }).find((r) => r.index === 1)!.speed;
    expect(at('Sand')).toBe(at() * 2);

    const line = gameLines(all, a, b, all.map(() => 1), plain, speed, lookup).find((l) => l.state === 'Sand');
    if (line) expect(line.setter).toBe(0);
    expect(raceVerdict(plain.audits[0][0]!)).toBe(plain.mine[0][0]);
  });

  it('gives a mon its Speed ability when the roster sets the weather, unless the ladder shuns it', () => {
    expect(baseSetFor('Overqwil', lookup, usage, [], 'Doubles', ['Rain'])!.set.ability).toBe('Swift Swim');
    expect(baseSetFor('Overqwil', lookup, usage, [], 'Doubles')!.set.ability).not.toBe('Swift Swim');
    expect(baseSetFor('Basculegion', lookup, usage, [], 'Doubles', ['Rain'])!.set.ability).toBe('Adaptability');
  });

  it('weather decides Blizzard and Hurricane accuracy', () => {
    const acc = (m: string, w?: 'Snow' | 'Rain' | 'Sun') => accuracyIn(lookup.getMove(m)!, w);
    expect([acc('Blizzard'), acc('Blizzard', 'Snow')]).toEqual([0.7, 1]);
    expect([acc('Hurricane'), acc('Hurricane', 'Rain'), acc('Hurricane', 'Sun')]).toEqual([0.7, 1, 0.5]);
  });
});

describe('spread moves', () => {
  const foes = foesOf(['Incineroar', 'Garchomp', 'Kingambit', 'Sneasler', 'Rillaboom', 'Gholdengo', 'Whimsicott', 'Staraptor-Mega']);
  it.each([
    ['Primarina', 'Hyper Voice'],
    ['Charizard-Mega-Y', 'Heat Wave'],
    ['Froslass-Mega', 'Blizzard'],
    ['Rillaboom', 'Grassy Glide'], // priority only in terrain, so its data says 0
  ])('%s keeps %s in doubles', (name, move) => {
    expect(ladder(name).moves).toContain(move);
    expect(tuneMoves(ladder(name), foes, lookup, 'Doubles').set.moves).toContain(move);
  });

  it('still gives way when most foes resist it', () => {
    const resist = foesOf(['Garchomp', 'Kingambit', 'Sneasler', 'Gholdengo']);
    expect(tuneMoves(ladder('Tyranitar'), resist, lookup, 'Doubles').set.moves).not.toContain('Rock Slide');
  });

  it('counts for the bring, best two attackers only', () => {
    const hit = { outgoingSpread: { move: 'Hyper Voice', maxPercent: 60 } } as never;
    const audits = [[hit], [hit], [hit], [null]];
    expect(spreadScore([0, 3], audits, [1], 'mine')).toBeGreaterThan(spreadScore([3], audits, [1], 'mine'));
    expect(spreadScore([0, 1, 2], audits, [1], 'mine')).toBe(spreadScore([0, 1], audits, [1], 'mine'));
  });
});
