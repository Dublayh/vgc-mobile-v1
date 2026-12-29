import { describe, expect, test } from 'vitest';
import { DexLookup, type RegulationData } from '../../data/dex';
import { UsageLookup, type UsageMon } from '../../data/usage';
import { sortSpecies, speciesUsage } from './dexSort';
import dexJson from '../../../public/data/dex.json';
import regJson from '../../../public/data/regulations/m-c.json';

const lookup = new DexLookup(
  dexJson as unknown as ConstructorParameters<typeof DexLookup>[0],
  regJson as unknown as RegulationData,
);
const mon = (name: string, usage: number): UsageMon => ({
  name, rank: 0, usage, abilities: [], items: [], moves: [], spreads: [], teammates: [],
});
const usage = new UsageLookup({
  format: 'test',
  month: '2026-09',
  totalBattles: 1,
  generatedAt: '',
  mons: [mon('Incineroar', 0.3), mon('Garchomp', 0.05), mon('Garchomp-Mega', 0.4)],
});
const pick = ['Whimsicott', 'Incineroar', 'Garchomp', 'Excadrill'].map((n) => lookup.getSpecies(n)!);
const order = (sort: Parameters<typeof sortSpecies>[1], u: UsageLookup | null = usage) =>
  sortSpecies(pick, sort, (s) => speciesUsage(s, u, lookup)).map((s) => s.name);

describe('dex sorting', () => {
  test('a species counts as much as its most used forme', () => {
    expect(speciesUsage(lookup.getSpecies('Garchomp')!, usage, lookup)).toBe(0.4);
    expect(speciesUsage(lookup.getSpecies('Whimsicott')!, usage, lookup)).toBeNull();
  });

  test('by usage: unranked species follow A–Z; without a ladder it is just A–Z', () => {
    expect(order('usage')).toEqual(['Garchomp', 'Incineroar', 'Excadrill', 'Whimsicott']);
    expect(order('usage', null)).toEqual(['Excadrill', 'Garchomp', 'Incineroar', 'Whimsicott']);
  });

  test('by name, Speed and BST', () => {
    expect(order('name')).toEqual(['Excadrill', 'Garchomp', 'Incineroar', 'Whimsicott']);
    expect(order('speed')).toEqual(['Whimsicott', 'Garchomp', 'Excadrill', 'Incineroar']);
    expect(order('bst')[0]).toBe('Garchomp');
  });
});
