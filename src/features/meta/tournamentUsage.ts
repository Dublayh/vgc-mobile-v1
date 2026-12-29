/**
 * What tournament teams say about the meta. In a new regulation this is the
 * only current signal: the ladder bundle is still the PREVIOUS regulation's,
 * so mons the new one added are missing from it.
 */
import type { DexLookup } from '../../data/dex';
import type { TournamentData } from '../../data/tournaments';
import { UsageLookup, type UsageMon } from '../../data/usage';
import { ALIGNMENTS, EMPTY_SP, type AlignmentName, type ChampionsSet, type SPSpread } from '../../engine/types';
import { tournamentMonToSet } from './tournamentSets';

/** One appearance is a pet pick; two or more is something to prepare for. */
const MIN_TEAMS = 2;

export interface TournamentMonUsage {
  /** forme actually played (a stone holder counts as its mega) */
  name: string;
  teams: number;
  share: number; // 0..1 of all published teams
  sets: ChampionsSet[];
}

/** The formes on one placement, megas resolved from their stones. */
const formeOf = (set: ChampionsSet) => set.megaStone ?? set.species;

export function placementFormes(
  mons: TournamentData['events'][number]['placements'][number]['mons'],
  lookup: DexLookup,
): string[] {
  return mons.flatMap((m) => {
    const set = tournamentMonToSet(m, lookup);
    return set ? [formeOf(set)] : [];
  });
}

export function tournamentUsage(data: TournamentData, lookup: DexLookup): TournamentMonUsage[] {
  const teams = data.events.flatMap((e) => e.placements);
  const byName = new Map<string, ChampionsSet[]>();
  for (const team of teams) {
    for (const mon of team.mons) {
      const set = tournamentMonToSet(mon, lookup);
      if (!set) continue;
      const name = formeOf(set);
      byName.set(name, [...(byName.get(name) ?? []), set]);
    }
  }
  return [...byName]
    .map(([name, sets]) => ({ name, sets, teams: sets.length, share: sets.length / teams.length }))
    .sort((a, b) => b.teams - a.teams || a.name.localeCompare(b.name));
}

/**
 * Whether the old regulation's ladder has nothing on this forme. A plain
 * Metagross isn't news when Metagross-Mega is ranked; a new mega of a ranked
 * species is.
 */
export function missingFromLadder(name: string, usage: UsageLookup, lookup: DexLookup): boolean {
  if (!usage.staleRegulation) return false;
  return ![name, ...lookup.megaFormesOf(name).map((m) => m.name)].some((n) => usage.get(n));
}

function shares(values: (string | undefined)[], total: number): [string, number][] {
  const counts = new Map<string, number>();
  for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([v, n]) => [v, n / total]);
}

/**
 * Sources don't publish SP, so guess the plain spread the alignment points at:
 * a defensive one goes bulky, anything else maxes its attack plus Speed (or HP
 * if it is slow by nature or by alignment). Always label the result as a guess.
 */
export function estimateSpread(
  alignment: AlignmentName,
  base: { atk: number; spa: number; spe: number },
): SPSpread {
  const { plus, minus } = ALIGNMENTS[alignment];
  if (plus === 'def' || plus === 'spd') return { ...EMPTY_SP, hp: 32, [plus]: 32 };
  const attack =
    plus === 'atk' || minus === 'spa'
      ? 'atk'
      : plus === 'spa' || minus === 'atk'
        ? 'spa'
        : base.atk >= base.spa
          ? 'atk'
          : 'spa';
  const fast = plus === 'spe' || (minus !== 'spe' && base.spe >= 75);
  return { ...EMPTY_SP, [attack]: 32, [fast ? 'spe' : 'hp']: 32 };
}

/**
 * The ladder bundle plus tournament mons it doesn't know, as ordinary usage
 * entries (marked `tournament`) ranked by their share of teams. Returns the
 * bundle untouched when it already covers the current regulation.
 */
export function withTournamentMons(
  usage: UsageLookup,
  data: TournamentData | null | undefined,
  lookup: DexLookup,
): UsageLookup {
  if (!usage.staleRegulation || !data || data.synthetic) return usage;
  const placements = data.events.flatMap((e) => e.placements);
  const of = placements.length;
  const rosters = placements.map((p) => [...new Set(placementFormes(p.mons, lookup))]);
  const extra = tournamentUsage(data, lookup).flatMap((t): UsageMon[] => {
    const species = lookup.getSpecies(t.name);
    if (!species || t.teams < MIN_TEAMS || !missingFromLadder(t.name, usage, lookup)) return [];
    const alignment = shares(t.sets.map((s) => s.alignment), t.teams)[0][0] as AlignmentName;
    return [
      {
        name: t.name,
        rank: 0,
        usage: t.share,
        abilities: shares(t.sets.map((s) => s.ability), t.teams),
        items: shares(t.sets.map((s) => s.item), t.teams),
        moves: shares(t.sets.flatMap((s) => s.moves), t.teams),
        spreads: [{ alignment, sp: estimateSpread(alignment, species.baseStats), pct: 0 }],
        teammates: shares(
          rosters.filter((r) => r.includes(t.name)).flatMap((r) => r.filter((n) => n !== t.name)),
          t.teams,
        ),
        tournament: { teams: t.teams, of },
      },
    ];
  });
  if (extra.length === 0) return usage;
  const mons = [...usage.mons, ...extra]
    .sort((a, b) => b.usage - a.usage)
    .map((m, i) => ({ ...m, rank: i + 1 }));
  const merged = new UsageLookup({ ...usage.data, mons });
  merged.staleRegulation = usage.staleRegulation;
  return merged;
}
