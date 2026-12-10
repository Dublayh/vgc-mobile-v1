/** Real-data pipeline: snake-drafted picks (names only) → optimized sets → plan. */
import { describe, expect, it } from 'vitest';
import dexJson from '../../../public/data/dex.json';
import regJson from '../../../public/data/regulations/m-c.json';
import usageJson from '../../../public/data/usage/m-c.json';
import { DexLookup, type RegulationData } from '../../data/dex';
import { UsageLookup, type UsageData } from '../../data/usage';
import { validateSP } from '../../engine/stats';
import { analyzeDraftMatchup } from './draftPipeline';

const lookup = new DexLookup(dexJson as never, regJson as unknown as RegulationData);
const usage = new UsageLookup(usageJson as unknown as UsageData);

function snakePicks(): [string[], string[]] {
  const a: string[] = [];
  const b: string[] = [];
  usage.top(20).forEach((mon, i) => (i % 4 === 0 || i % 4 === 3 ? a : b).push(mon.name));
  return [a, b];
}

describe('draft pipeline on real data', () => {
  it('builds legal, valid per-matchup sets for both rosters from picks alone', async () => {
    const [mine, theirs] = snakePicks();
    // A fringe pick with no ladder set gets a generated one.
    mine[9] = 'Machamp';
    const a = await analyzeDraftMatchup({ myPicks: mine, theirPicks: theirs, lookup, usage, gameType: 'Doubles' });
    expect(a).not.toBeNull();
    expect(a!.unknown).toEqual([]);
    for (const o of [...a!.mine.optimized, ...a!.theirs.optimized]) {
      const sp = lookup.getSpecies(o.set.megaStone ?? o.set.species)!;
      const moves = o.set.moves.filter(Boolean) as string[];
      expect(validateSP(o.set.sp).valid, sp.name).toBe(true);
      expect(moves.length).toBeGreaterThanOrEqual(1);
      expect(moves.length).toBeLessThanOrEqual(4);
      for (const m of moves) expect(sp.learnset, `${sp.name} ${m}`).toContain(lookup.getMove(m)!.id);
      if (o.set.megaStone) expect(o.set.item).toBe(lookup.stoneFor(o.set.megaStone)!.name);
    }
    const generated = a!.mine.optimized[9];
    expect(generated.fromLadder).toBe(false);
    expect(generated.set.moves.filter(Boolean).length).toBe(4);

  }, 120_000);
});
