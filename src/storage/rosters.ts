/**
 * Draft-league rosters: a coach's drafted POOL — up to 10 picks, megas drafted
 * as their own forme ("Garchomp-Mega"). Sets are never stored: every set is
 * derived per matchup by the bring planner (features/draft/setOptimizer.ts).
 * Exactly one roster is "mine"; the rest are opponents.
 */
import { db } from './db';

export const ROSTER_SIZE = 10;

export interface DraftRoster {
  id: string;
  /** coach / roster name */
  name: string;
  owner: 'me' | 'opponent';
  /** forme display names, draft order */
  picks: string[];
  createdAt: number;
}

export async function createRoster(owner: DraftRoster['owner'], name: string): Promise<DraftRoster> {
  const roster: DraftRoster = {
    id: crypto.randomUUID(),
    name,
    owner,
    picks: [],
    createdAt: Date.now(),
  };
  await db.rosters.add(roster);
  return roster;
}

export const renameRoster = (id: string, name: string) => db.rosters.update(id, { name });
export const deleteRoster = (id: string) => db.rosters.delete(id);
export const setRosterPicks = (id: string, picks: string[]) =>
  db.rosters.update(id, { picks: [...new Set(picks)].slice(0, ROSTER_SIZE) });
