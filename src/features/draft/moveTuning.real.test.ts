/** Real-data move tuning: snake-drafted M-C rosters, real calcs. */
import { describe, expect, it } from 'vitest';
import dexJson from '../../../public/data/dex.json';
import regJson from '../../../public/data/regulations/m-c.json';
import usageJson from '../../../public/data/usage/m-c.json';
import { DexLookup, type RegulationData } from '../../data/dex';
import { UsageLookup, type UsageData } from '../../data/usage';
import type { ChampionsSet } from '../../engine/types';
import { usageMonToSet } from '../meta/threatSet';
import { tuneMoves, type Foe } from './moveTuning';
import { setName } from './planInputs';

const lookup = new DexLookup(dexJson as never, regJson as unknown as RegulationData);
const usage = new UsageLookup(usageJson as unknown as UsageData);

function snake(): [ChampionsSet[], ChampionsSet[]] {
  const a: ChampionsSet[] = [];
  const b: ChampionsSet[] = [];
  usage.top(20).forEach((mon, i) => {
    (i % 4 === 0 || i % 4 === 3 ? a : b).push(usageMonToSet(mon, lookup)!);
  });
  return [a, b];
}

describe('move tuning on real data', () => {
  const [mine, theirs] = snake();
  const foes: Foe[] = theirs.map((set) => ({
    name: setName(set, lookup),
    set,
    types: lookup.getSpecies(set.megaStone ?? set.species)!.types,
    weight: 0.6,
  }));

  it('only swaps attacks, for learnset moves, and keeps utility', () => {
    for (const set of mine) {
      const t = tuneMoves(set, foes, lookup, 'Doubles');
      const sp = lookup.getSpecies(set.megaStone ?? set.species)!;
      const moves = t.set.moves.filter(Boolean) as string[];
      expect(moves.length).toBeLessThanOrEqual(4);
      expect(new Set(moves).size).toBe(moves.length);
      for (const m of t.in) expect(sp.learnset).toContain(lookup.getMove(m)!.id);
      for (const m of t.out) {
        const mv = lookup.getMove(m)!;
        expect(mv.category).not.toBe('Status');
        expect(mv.priority).toBe(0);
      }
      // Every suggested swap is justified by a KO-tier gain (or fills a slot).
      if (t.out.length) expect(t.gains.length).toBeGreaterThan(0);
    }
  });

  it('never touches Fake Out', () => {
    const inc = mine.find((s) => s.species === 'Incineroar')!;
    expect(inc.moves).toContain('Fake Out');
    expect(tuneMoves(inc, foes, lookup).set.moves).toContain('Fake Out');
  });

  it('keeps situational power the calc undervalues (Last Respects)', () => {
    const bas = mine.find((s) => s.species.startsWith('Basculegion'))!;
    expect(bas.moves).toContain('Last Respects');
    expect(tuneMoves(bas, foes, lookup).set.moves).toContain('Last Respects');
  });

  it('never suggests delayed hits', () => {
    for (const set of mine) expect(tuneMoves(set, foes, lookup).in).not.toContain('Future Sight');
  });
});
