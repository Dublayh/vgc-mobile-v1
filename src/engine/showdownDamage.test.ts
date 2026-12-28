/**
 * Our engine vs. numbers produced by Showdown's real simulator: at least one
 * matchup per damaging move, per ability (each side) and per item (each side).
 * Regenerate with scripts/verify-damage.ts — never edit the numbers by hand.
 */
import { beforeAll, describe, expect, test } from 'vitest';
import dexJson from '../../public/data/dex.json';
import regJson from '../../public/data/regulations/m-d.json';
import { DexLookup, type RegulationData } from '../data/dex';
import { buildField, calcSets, championsMove, damageOdds, runCalc, toCalcPokemon, type FieldOptions } from './calc';
import { runCase, type DamageCase } from './fixtures/damageCase';
import casesJson from './fixtures/showdown-damage.json';
import { EMPTY_SP, type ChampionsSet } from './types';

const cases = casesJson as unknown as (DamageCase & { min: number; max: number })[];
let lookup: DexLookup;
beforeAll(() => {
  lookup = new DexLookup(
    dexJson as unknown as ConstructorParameters<typeof DexLookup>[0],
    regJson as unknown as RegulationData,
  );
});

const set = (species: string, ability = '', extra: Partial<ChampionsSet> = {}): ChampionsSet => ({
  species, ability, alignment: 'Serious', sp: { ...EMPTY_SP }, moves: [], ...extra,
});
const max = (a: ChampionsSet, d: ChampionsSet, move: string, field: FieldOptions = { gameType: 'Singles' }) =>
  Math.max(...calcSets(a, d, move, field, { formeName: a.megaStone }, { formeName: d.megaStone }).rolls);
const SNORLAX = set('Snorlax', 'Immunity');

describe('Showdown parity', () => {
  test('every fixture matchup deals exactly the simulator’s damage', () => {
    const wrong = cases.flatMap((c) => {
      const ours = runCase(c);
      return ours.min === c.min && ours.max === c.max
        ? []
        : [`${c.attacker.species} (${c.attacker.ability}) ${c.move} > ${c.defender.species} (${c.defender.ability}): ` +
            `ours ${ours.min}-${ours.max}, Showdown ${c.min}-${c.max}`];
    });
    expect(wrong).toEqual([]);
  });

  test('the fixture covers every learnable damaging move but the history-dependent ones', () => {
    const covered = new Set(cases.map((c) => c.move));
    const learnable = new Set(lookup.species.flatMap((s) => s.learnset));
    const missing = [...learnable]
      .map((id) => lookup.getMove(id)!)
      .filter((m) => m.category !== 'Status' && !covered.has(m.name))
      .map((m) => m.id);
    // Depend on battle history or the foe's choice: see SKIP_MOVES in the script.
    const historyDependent = [
      'snore', 'lastresort', 'belch', 'futuresight', 'sheercold', 'fissure', 'guillotine', 'horndrill', 'counter',
      'mirrorcoat', 'metalburst', 'comeuppance', 'beatup', 'upperhand', 'focuspunch', 'spitup',
    ];
    expect(missing.filter((id) => !historyDependent.includes(id))).toEqual([]);
  });
});

describe('regressions from the damage audit', () => {
  test('multi-hit moves count every hit', () => {
    const hits = (a: ChampionsSet, move: string) => calcSets(a, SNORLAX, move, { gameType: 'Singles' });
    const bomb = hits(set('Maushold', 'Technician'), 'Population Bomb');
    expect(bomb.hits).toBe(10);
    expect(bomb.rolls[0]).toBe(bomb.hitRolls.reduce((n, h) => n + h[0], 0));
    expect(hits(set('Dragonite', 'Inner Focus'), 'Dual Wingbeat').hits).toBe(2);
    expect(hits(set('Garchomp', 'Rough Skin'), 'Scale Shot').hits).toBe(3);
    expect(hits(set('Cloyster', 'Skill Link'), 'Icicle Spear').hits).toBe(5);
  });

  test('Parental Bond adds a quarter-power hit, and Mummy does not make it full power', () => {
    const kang = set('Kangaskhan', 'Parental Bond', { megaStone: 'Kangaskhan-Mega', item: 'Kangaskhanite' });
    for (const target of [SNORLAX, set('Cofagrigus', 'Mummy')]) {
      const { hitRolls } = calcSets(kang, target, 'Thunder Punch', { gameType: 'Singles' }, { formeName: kang.megaStone });
      expect(hitRolls).toHaveLength(2);
      expect(hitRolls[1][15]).toBeLessThan(hitRolls[0][15] * 0.35);
    }
  });

  test('Aegislash attacks as Blade and defends as Shield', () => {
    const aegi = set('Aegislash', 'Stance Change');
    expect(toCalcPokemon(aegi).rawStats.def).toBe(160); // 140 + 20
    expect(max(aegi, SNORLAX, 'Iron Head')).toBeGreaterThan(max(set('Metagross', 'Clear Body'), SNORLAX, 'Iron Head') * 0.95);
  });

  test('Super Fang halves HP, Damp stops explosions, Slow Start halves Attack', () => {
    const hp = toCalcPokemon(SNORLAX).maxHP();
    expect(max(set('Raticate', 'Guts'), SNORLAX, 'Super Fang')).toBe(Math.floor(hp / 2));
    expect(max(set('Raticate', 'Guts'), set('Gengar', 'Cursed Body'), 'Super Fang')).toBe(0);
    expect(max(set('Snorlax', 'Immunity'), set('Swampert', 'Damp'), 'Self-Destruct')).toBe(0);
    expect(max(set('Regigigas', 'Slow Start'), SNORLAX, 'Body Slam')).toBeLessThan(
      max(set('Regigigas', 'Pressure'), SNORLAX, 'Body Slam') * 0.6,
    );
  });

  test('Freeze-Dry has no secondary effect here (nothing for Sheer Force to boost)', () => {
    expect(championsMove('Freeze-Dry').move.secondaries).toBeFalsy();
  });

  test('Rivalry is neutral: genders are not modeled', () => {
    expect(max(set('Luxray', 'Rivalry'), SNORLAX, 'Wild Charge')).toBe(max(set('Luxray', 'Intimidate'), SNORLAX, 'Wild Charge'));
  });

  test('Mega Sol ignores the sand SpD boost', () => {
    const meg = set('Meganium', 'Mega Sol', { megaStone: 'Meganium-Mega', item: 'Meganiumite' });
    const ttar = set('Tyranitar', 'Unnerve');
    expect(max(meg, ttar, 'Petal Dance', { gameType: 'Singles', weather: 'Sand' })).toBe(max(meg, ttar, 'Petal Dance'));
  });

  test('stats and weights of every forme come from our dex', () => {
    for (const s of lookup.species) {
      const p = toCalcPokemon(set(s.baseSpecies ?? s.name, s.abilities[0]), { formeName: s.name });
      expect(p.rawStats.atk, s.name).toBe(s.baseStats.atk + 20);
      if (s.weightkg) expect(p.weightkg, s.name).toBe(s.weightkg);
    }
  });
});

test('damageOdds: hits roll independently and probabilities sum to 1', () => {
  const r = runCalc(toCalcPokemon(set('Dragonite', 'Inner Focus')), toCalcPokemon(SNORLAX), 'Dual Wingbeat', buildField());
  const odds = damageOdds(r);
  expect(odds.reduce((n, [, p]) => n + p, 0)).toBeCloseTo(1, 10);
  const totals = odds.map(([d]) => d);
  expect(Math.min(...totals)).toBe(Math.min(...r.rolls));
  expect(Math.max(...totals)).toBe(Math.max(...r.rolls));
});
