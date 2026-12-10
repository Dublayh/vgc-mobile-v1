/** Real-data integration: two snake-drafted M-C rosters, real calcs end to end. */
import { describe, expect, it } from 'vitest';
import dexJson from '../../../public/data/dex.json';
import regJson from '../../../public/data/regulations/m-c.json';
import usageJson from '../../../public/data/usage/m-c.json';
import { DexLookup, type RegulationData } from '../../data/dex';
import { UsageLookup, type UsageData } from '../../data/usage';
import type { ChampionsSet } from '../../engine/types';
import { usageMonToSet } from '../meta/threatSet';
import { buildMatchupMatrix, explainBring, planBring } from './benchPlan';
import { parseRosterPicks, toPlanSide } from './planInputs';

const lookup = new DexLookup(dexJson as never, regJson as unknown as RegulationData);
const usage = new UsageLookup(usageJson as unknown as UsageData);

/** Snake draft over the top 20 of the ladder: A takes 0,3,4,7,8,… B takes 1,2,5,6,… */
function snake(): [ChampionsSet[], ChampionsSet[]] {
  const a: ChampionsSet[] = [];
  const b: ChampionsSet[] = [];
  usage.top(20).forEach((mon, i) => {
    const set = usageMonToSet(mon, lookup)!;
    (i % 4 === 0 || i % 4 === 3 ? a : b).push(set);
  });
  return [a, b];
}

describe('draft bring planner on real data', () => {
  it('audits 10×10 and produces a coherent plan', async () => {
    const [mine, theirs] = snake();
    expect(mine).toHaveLength(10);
    expect(theirs).toHaveLength(10);
    const matrix = await buildMatchupMatrix(mine, theirs, { gameType: 'Doubles' });
    expect(matrix).not.toBeNull();
    const nulls = matrix!.mine.flat().filter((v) => v === null).length;
    expect(nulls).toBe(0);

    const me = toPlanSide(mine, lookup, usage, []);
    const them = toPlanSide(theirs, lookup, usage, []);
    const plan = planBring(me, them, matrix!);
    expect(plan.theirOptions).toHaveLength(210);
    expect(plan.myOptions[0].bring).toHaveLength(6);
    const expected = plan.theirBringProb.reduce((s, p) => s + p, 0);
    expect(expected).toBeCloseTo(6, 6); // six mons brought in every sheet

    const { members } = explainBring(plan.myOptions[0].bring, matrix!, plan.theirBringProb);
    expect(members).toHaveLength(6);
  }, 60_000);

  it('parses picks from a Showdown paste: base + own stone = the mega', () => {
    const { picks, unknown } = parseRosterPicks(
      'Garchomp @ Garchompite Z\nAbility: Rough Skin\nJolly Nature\n- Earthquake\n\nChompy (Rillaboom) (M) @ Miracle Seed\n- Fake Out\n\nNotAMon @ Leftovers',
      lookup,
    );
    expect(picks).toEqual(['Garchomp-Mega-Z', 'Rillaboom']);
    expect(unknown).toEqual(['NotAMon']);
  });

  it('parses a plain comma/line list, megas by name, no duplicates', () => {
    const { picks, unknown } = parseRosterPicks('Kingambit, Charizard-Mega-Y\nsinistcha, Kingambit', lookup);
    expect(picks).toEqual(['Kingambit', 'Charizard-Mega-Y', 'Sinistcha']);
    expect(unknown).toEqual([]);
  });
});
