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

  test('triggered abilities: doubled, staged, and Unburden drops the item', () => {
    const ratio = (species: string, ability: string, item?: string) => {
      const p = mon(species, ability, { item });
      return speedOnField(p, {}, false, true) / p.rawStats.spe;
    };
    expect(ratio('Sneasler', 'Unburden', 'White Herb')).toBe(2);
    expect(ratio('Sneasler', 'Unburden', 'Iron Ball')).toBe(2);
    expect(ratio('Venusaur', 'Chlorophyll')).toBe(2);
    expect(ratio('Blaziken', 'Speed Boost')).toBeCloseTo(1.5, 1);
    expect(ratio('Armarouge', 'Weak Armor')).toBe(2);
    expect(ratio('Garchomp', 'Rough Skin')).toBe(1);
    // already up on the field: not doubled twice
    const venu = mon('Venusaur', 'Chlorophyll');
    expect(speedOnField(venu, { weather: 'Sun' }, false, true)).toBe(venu.rawStats.spe * 2);
  });

  test('threat audits use the weather a setter brings', () => {
    const target = set('Snorlax', 'Immunity', { moves: ['Body Slam'] });
    const hit = (ability: string) =>
      auditMatchup(set('Torkoal', ability, { moves: ['Flamethrower'] }), target).outgoing!.maxPercent;
    expect(hit('Drought')).toBeGreaterThan(hit('White Smoke') * 1.4);
  });
});
