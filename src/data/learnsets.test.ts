import { describe, expect, test } from 'vitest';
import dexJson from '../../public/data/dex.json';
import type { DexMove, DexSpecies } from './dex';
import { nominalPower } from './movePower';

const { species, moves } = dexJson as unknown as { species: DexSpecies[]; moves: DexMove[] };
// Globbed, not imported: the vendored file's own type import doesn't resolve here.
const [vendored] = Object.values(
  import.meta.glob<{ Learnsets: Record<string, { learnset?: Record<string, string[]> }> }>(
    '../../scripts/vendor/champions-learnsets.ts',
    { eager: true },
  ),
);
const mod = vendored.Learnsets;
const move = (id: string) => moves.find((m) => m.id === id)!;

describe('learnsets', () => {
  test('every forme has moves', () => {
    expect(species.filter((s) => s.learnset.length === 0).map((s) => s.name)).toEqual([]);
  });

  test('REGRESSION: a species learns only what the Champions mod lists, no mainline extras', () => {
    let checked = 0;
    for (const s of species) {
      const official = mod[s.id]?.learnset;
      if (!official) continue; // inherits its base species
      checked++;
      expect(s.learnset.filter((m) => !(m in official)), s.name).toEqual([]);
    }
    expect(checked).toBeGreaterThan(200);
  });
});

test('Champions-specific move text', () => {
  expect(move('makeitrain').shortDesc).toContain('by 2');
  expect(move('saltcure').shortDesc).toContain('1/16');
  expect(move('toxicthread').shortDesc).toContain('by 2');
});

test('nominalPower ranks multi-hit and variable-power moves', () => {
  expect(nominalPower(move('dualwingbeat'))).toBe(80);
  expect(nominalPower(move('lowkick'))).toBeGreaterThan(60);
  expect(nominalPower(move('protect'))).toBe(0);
});
