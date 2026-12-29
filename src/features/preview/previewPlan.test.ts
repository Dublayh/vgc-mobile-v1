/** Team preview on real ladder data. */
import { describe, expect, it } from 'vitest';
import dexJson from '../../../public/data/dex.json';
import regJson from '../../../public/data/regulations/m-c.json';
import usageJson from '../../../public/data/usage/m-c.json';
import { DexLookup, type RegulationData } from '../../data/dex';
import { UsageLookup } from '../../data/usage';
import { usageMonToSet } from '../meta/threatSet';
import { likelyForme, planPreview } from './previewPlan';

const lookup = new DexLookup(dexJson as never, regJson as unknown as RegulationData);
const usage = new UsageLookup(usageJson as never);
const sets = (names: string[]) => names.map((n) => usageMonToSet(usage.get(n)!, lookup)!);
const MINE = ['Garchomp', 'Rillaboom', 'Incineroar', 'Whimsicott', 'Kingambit', 'Charizard-Mega-Y'];
const FOES = ['Sneasler', 'Rillaboom', 'Incineroar', 'Pelipper', 'Archaludon', 'Basculegion'];
const plan = (gameType: 'Doubles' | 'Singles', foes = FOES) =>
  planPreview({ mySets: sets(MINE), foes, lookup, usage, gameType });

describe('likelyForme', () => {
  it('assumes the mega players actually use, and the base when none is ranked', () => {
    expect(likelyForme(lookup.getSpecies('Charizard')!, usage, lookup)).toBe('Charizard-Mega-Y');
    expect(likelyForme(lookup.getSpecies('Incineroar')!, usage, lookup)).toBe('Incineroar');
    expect(likelyForme(lookup.getSpecies('Charizard')!, null, lookup)).toBe('Charizard');
  });
});

describe('planPreview', () => {
  it('doubles: four different mons per line, best first, and four of theirs expected', async () => {
    const p = (await plan('Doubles'))!;
    expect(p.lines.length).toBeGreaterThan(1);
    for (const l of p.lines) expect(new Set([...l.leads, ...l.back]).size).toBe(4);
    expect(p.lines[0].score).toBeGreaterThanOrEqual(p.lines[1].score);
    expect(p.theirProb.reduce((a, b) => a + b, 0)).toBeCloseTo(4);
    // Whimsicott is the only Tailwind on the team.
    expect(p.lines.find((l) => l.mode === 'myTailwind')?.setter).toBe(3);
  });

  it('lets only one of my megas evolve, and scores the others in base forme', async () => {
    const team = sets(['Charizard-Mega-Y', 'Raichu-Mega-X', 'Garchomp-Mega', 'Rillaboom', 'Kingambit', 'Basculegion']);
    for (const gameType of ['Doubles', 'Singles'] as const) {
      const p = (await planPreview({ mySets: team, foes: FOES, lookup, usage, gameType }))!;
      const views = gameType === 'Doubles' ? p.lines.map((l) => l.view) : [p.trio!.view];
      expect(views.length).toBeGreaterThan(0);
      for (const v of views) {
        expect(v.me.mons.filter((m) => m.set.megaStone)).toHaveLength(1);
        expect(v.me.mons.filter((m) => m.stone)).toHaveLength(2);
        for (const m of v.me.mons.filter((x) => x.stone)) {
          expect(m.name).not.toMatch(/-Mega/);
          expect(lookup.getSpecies(m.name)!.abilities).toContain(m.set.ability);
          expect(m.set.item).toMatch(/ite/);
        }
      }
    }
  });

  it('counts a base mon holding its stone as the mega', async () => {
    const pasted = sets(MINE).map(({ megaStone: _m, ...s }) => s);
    const p = (await planPreview({ mySets: pasted, foes: FOES, lookup, usage, gameType: 'Doubles' }))!;
    expect(p.lines[0].view.me.mons.map((m) => m.name)).toContain('Charizard-Mega-Y');
  });

  it('never writes one of their mons off or calls it certain', async () => {
    for (const p of (await plan('Doubles'))!.theirProb) {
      expect(p).toBeGreaterThan(0.02);
      expect(p).toBeLessThan(0.99);
    }
  });

  it('singles: three of mine, three of theirs, no doubles lines', async () => {
    const p = (await plan('Singles'))!;
    expect(p.lines).toEqual([]);
    expect(new Set(p.trio!.picks).size).toBe(3);
    expect(p.theirProb.reduce((a, b) => a + b, 0)).toBeCloseTo(3);
  });

  it('gives a mon without ladder data attacks, not just Protect', async () => {
    const foes = ['Charizard', ...FOES.slice(1)];
    expect(usage.get('Charizard')).toBeUndefined();
    const set = (await plan('Doubles', foes))!.them.mons[0].set;
    expect(set.moves.filter((m) => m && lookup.getMove(m)?.category !== 'Status').length).toBeGreaterThan(1);
  });

  it('works with a partly entered team and stops when cancelled', async () => {
    expect((await plan('Doubles', FOES.slice(0, 4)))!.theirProb).toEqual([1, 1, 1, 1]);
    expect(await planPreview({ mySets: sets(MINE), foes: FOES, lookup, usage, gameType: 'Doubles', cancelled: () => true })).toBeNull();
  });
});
