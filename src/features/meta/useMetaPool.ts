import { useMemo } from 'react';
import { useSettings } from '../../app/settings';
import type { DexLookup } from '../../data/dex';
import type { UsageLookup } from '../../data/usage';
import { useTournaments } from '../../data/useTournaments';
import { useUsage } from '../../data/useUsage';
import { withTournamentMons } from './tournamentUsage';

/**
 * The ladder plus, early in a regulation, the new mons only tournament teams
 * show (doubles data). undefined = still loading, null = no usage data.
 */
export function useMetaPool(lookup: DexLookup): UsageLookup | null | undefined {
  const ladder = useUsage();
  const tournaments = useTournaments();
  const gameMode = useSettings((s) => s.gameMode);
  return useMemo(() => {
    if (!ladder || gameMode !== 'Doubles') return ladder;
    return tournaments === undefined ? undefined : withTournamentMons(ladder, tournaments, lookup);
  }, [ladder, tournaments, lookup, gameMode]);
}
