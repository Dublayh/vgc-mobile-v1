import { describe, expect, test } from 'vitest';
import { autoFieldOptions, speedOnField } from './autoField';
import { toCalcPokemon } from './calc';
import { auditMatchup } from './threat';
import { EMPTY_SP, type ChampionsSet } from './types';

const set = (species: string, ability: string, extra: Partial<ChampionsSet> = {}): ChampionsSet => ({
  species, ability, alignment: 'Serious', sp: { ...EMPTY_SP }, moves: [], ...extra,
});
const mon = (...args: Parameters<typeof set>) => toCalcPokemon(set(...args));

describe('field set by the two mons themselves', () => {
  test('the slower weather setter wins', () => {
    const torkoal = mon('Torkoal', 'Drought');
    const pelipper = mon('Pelipper', 'Drizzle');
    expect(autoFieldOptions(torkoal, pelipper).weather).toBe('Sun');
    expect(autoFieldOptions(pelipper, torkoal).weather).toBe('Sun');
  });

  test('speed counts items and weather abilities', () => {
    const base = speedOnField(mon('Garchomp', 'Rough Skin'), {});
    expect(speedOnField(mon('Garchomp', 'Rough Skin', { item: 'Choice Scarf' }), {})).toBe(Math.floor(base * 1.5));
    expect(speedOnField(mon('Garchomp', 'Rough Skin', { item: 'Iron Ball' }), {})).toBe(Math.floor(base / 2));
    const venu = mon('Venusaur', 'Chlorophyll');
    expect(speedOnField(venu, { weather: 'Sun' })).toBe(speedOnField(venu, {}) * 2);
    expect(speedOnField(venu, { weather: 'Rain' })).toBe(speedOnField(venu, {}));
  });

  test('threat audits use the weather a setter brings', () => {
    const target = set('Snorlax', 'Immunity', { moves: ['Body Slam'] });
    const hit = (ability: string) =>
      auditMatchup(set('Torkoal', ability, { moves: ['Flamethrower'] }), target).outgoing!.maxPercent;
    expect(hit('Drought')).toBeGreaterThan(hit('White Smoke') * 1.4);
  });
});
