import { describe, expect, test } from 'vitest';
import { DexLookup, type RegulationData } from '../../data/dex';
import type { TournamentData, TournamentMon } from '../../data/tournaments';
import { UsageLookup, type UsageData } from '../../data/usage';
import { usageMonToSet } from './threatSet';
import { estimateSpread, tournamentUsage, withTournamentMons } from './tournamentUsage';
import dexJson from '../../../public/data/dex.json';
import regJson from '../../../public/data/regulations/m-d.json';
import usageJson from '../../../public/data/usage/m-c.json';

const lookup = new DexLookup(
  dexJson as unknown as ConstructorParameters<typeof DexLookup>[0],
  regJson as unknown as RegulationData,
);
const ladder = (stale?: string) => {
  const u = new UsageLookup(usageJson as unknown as UsageData);
  u.staleRegulation = stale;
  return u;
};

const heatran = (item: string): TournamentMon => ({
  species: 'Heatran',
  item,
  ability: 'Flash Fire',
  alignment: 'Modest',
  moves: ['Heat Wave', 'Earth Power', 'Flash Cannon', 'Protect'],
});
const bundle = (...teams: TournamentMon[][]): TournamentData => ({
  generatedAt: '',
  source: '',
  sourceUrl: '',
  events: [
    {
      id: 'e',
      name: 'e',
      date: '2026-12-10',
      format: 'Reg M-D',
      placements: teams.map((mons, i) => ({ place: i + 1, player: `p${i}`, mons })),
    },
  ],
});
const zard: TournamentMon = { species: 'Charizard', item: 'Charizardite Y', moves: ['Heat Wave'] };
const data = bundle([heatran('Shuca Berry'), zard], [heatran('Shuca Berry')], [heatran('Leftovers')], [zard]);

describe('tournamentUsage', () => {
  test('counts teams per forme, resolving megas from their stone', () => {
    const rows = tournamentUsage(data, lookup).map((r) => [r.name, r.teams, r.share]);
    expect(rows).toEqual([
      ['Heatran', 3, 0.75],
      ['Charizard-Mega-Y', 2, 0.5],
    ]);
  });
});

describe('withTournamentMons', () => {
  test('adds only mons the stale ladder lacks, as a playable set', () => {
    const base = ladder('m-c');
    const merged = withTournamentMons(base, data, lookup);
    expect(merged.mons.length).toBe(base.mons.length + 1);
    expect(merged.staleRegulation).toBe('m-c');
    const mon = merged.get('Heatran')!;
    expect(mon.rank).toBe(1);
    expect(mon.tournament).toEqual({ teams: 3, of: 4 });
    const set = usageMonToSet(mon, lookup)!;
    expect(set.item).toBe('Shuca Berry');
    expect(set.moves).toHaveLength(4);
    expect(merged.get('Charizard-Mega-Y')!.tournament).toBeUndefined();
    expect(base.get('Heatran')).toBeUndefined();
  });

  test('a base forme is not new when its mega is ranked', () => {
    const plain: TournamentMon = { species: 'Metagross', item: 'Leftovers', moves: ['Protect'] };
    const stale = ladder('m-c');
    expect(stale.get('Metagross')).toBeUndefined();
    expect(withTournamentMons(stale, bundle([plain], [plain]), lookup)).toBe(stale);
  });

  test('leaves a current ladder, missing data and one-off picks alone', () => {
    const current = ladder();
    expect(withTournamentMons(current, data, lookup)).toBe(current);
    const stale = ladder('m-c');
    expect(withTournamentMons(stale, null, lookup)).toBe(stale);
    expect(withTournamentMons(stale, bundle([heatran('Leftovers')], [zard]), lookup)).toBe(stale);
  });
});

describe('estimateSpread', () => {
  test('follows the alignment, then base Speed', () => {
    const base = { atk: 90, spa: 130, spe: 77 };
    expect(estimateSpread('Modest', base)).toMatchObject({ spa: 32, spe: 32, hp: 0 });
    expect(estimateSpread('Quiet', base)).toMatchObject({ spa: 32, hp: 32, spe: 0 });
    expect(estimateSpread('Modest', { ...base, spe: 40 })).toMatchObject({ spa: 32, hp: 32 });
    expect(estimateSpread('Calm', base)).toMatchObject({ hp: 32, spd: 32 });
  });
});
