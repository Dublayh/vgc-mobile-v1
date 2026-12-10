import Dexie, { type EntityTable } from 'dexie';
import type { Team } from '../engine/types';
import type { DraftRoster } from './rosters';

export const db = new Dexie('champions-tb') as Dexie & {
  teams: EntityTable<Team, 'id'>;
  rosters: EntityTable<DraftRoster, 'id'>;
};

db.version(1).stores({
  teams: 'id, name, regulation, format',
});
// v2: draft-league rosters (up to 10 drafted mons per coach)
db.version(2).stores({
  teams: 'id, name, regulation, format',
  rosters: 'id, name, owner',
});
// v3: rosters store picks only — sets are derived per matchup.
db.version(3)
  .stores({
    teams: 'id, name, regulation, format',
    rosters: 'id, name, owner',
  })
  .upgrade((tx) =>
    tx
      .table('rosters')
      .toCollection()
      .modify((r: DraftRoster & { sets?: { species: string; megaStone?: string }[] }) => {
        r.picks ??= (r.sets ?? []).map((s) => s.megaStone ?? s.species);
        delete r.sets;
      }),
  );
