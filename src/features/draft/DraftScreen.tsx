/**
 * Draft league: my drafted roster + every opponent's, and a bring planner
 * per opponent (their likely 6 of 10 → my best 6 of 10).
 *   #draft · #draft/<rosterId> (edit) · #draft/<opponentId>/plan[/<tab>]
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useUI } from '../../app/store';
import { Button } from '../../app/ui/Button';
import { EmptyState } from '../../app/ui/EmptyState';
import { Panel } from '../../app/ui/Panel';
import { Sprite } from '../../app/ui/Sprite';
import type { DexLookup } from '../../data/dex';
import { db } from '../../storage/db';
import { createRoster, deleteRoster, ROSTER_SIZE, type DraftRoster } from '../../storage/rosters';
import { BringPlanner } from './BringPlanner';
import { RosterEditor } from './RosterEditor';

export function DraftScreen({ lookup }: { lookup: DexLookup }) {
  const { draftRosterId, draftPlan } = useUI();
  const rosters = useLiveQuery(() => db.rosters.orderBy('name').toArray(), []);
  if (!rosters) return null;

  const mine = rosters.find((r) => r.owner === 'me');
  const current = draftRosterId ? rosters.find((r) => r.id === draftRosterId) : undefined;
  if (current && draftPlan && mine && current.id !== mine.id) {
    return <BringPlanner lookup={lookup} mine={mine} opponent={current} />;
  }
  return (
    <div className="mx-auto max-w-xl">
      {current ? (
        <RosterEditor lookup={lookup} roster={current} />
      ) : (
        <DraftHome lookup={lookup} rosters={rosters} />
      )}
    </div>
  );
}

function SpriteRow({ roster, lookup }: { roster: DraftRoster; lookup: DexLookup }) {
  return (
    <span className="flex min-h-9 flex-wrap items-center gap-0.5">
      {roster.picks.map((pick) => {
        const id = lookup.getSpecies(pick)?.spriteId;
        return id ? <Sprite key={pick} spriteId={id} size={34} /> : null;
      })}
      {roster.picks.length === 0 && <span className="text-sm text-ink-500">Empty — tap to add your picks</span>}
    </span>
  );
}

function DraftHome({ lookup, rosters }: { lookup: DexLookup; rosters: DraftRoster[] }) {
  const { openDraftRoster, openDraftPlan } = useUI();
  const [coach, setCoach] = useState('');
  const mine = rosters.find((r) => r.owner === 'me');
  const opponents = rosters.filter((r) => r.owner === 'opponent');

  if (!mine) {
    return (
      <EmptyState
        icon="draft"
        title="Draft league"
        hint="Enter your 10 drafted Pokémon, then each opponent's, to predict their bring and plan yours."
        action={
          <Button
            variant="primary"
            onClick={async () => openDraftRoster((await createRoster('me', 'My roster')).id)}
          >
            Enter my roster
          </Button>
        }
      />
    );
  }

  const addOpponent = async () => {
    const name = coach.trim();
    if (!name) return;
    setCoach('');
    openDraftRoster((await createRoster('opponent', name)).id);
  };

  return (
    <div className="flex flex-col gap-3">
      <Panel
        title="My roster"
        aside={
          <span className="stat-num text-xs text-ink-400">
            {mine.picks.length}/{ROSTER_SIZE}
          </span>
        }
      >
        <button onClick={() => openDraftRoster(mine.id)} className="w-full text-left">
          <span className="font-display text-lg font-bold tracking-wide uppercase">{mine.name}</span>
          <SpriteRow roster={mine} lookup={lookup} />
        </button>
      </Panel>

      <Panel title="Opponents" aside={<span className="stat-num text-xs text-ink-400">{opponents.length}</span>}>
        <div className="flex flex-col gap-3">
          {opponents.map((r) => (
            <div key={r.id} className="border-b border-ink-800 pb-3 last:border-b-0 last:pb-0">
              <button onClick={() => openDraftRoster(r.id)} className="w-full text-left">
                <span className="flex items-center justify-between">
                  <span className="font-display text-lg font-bold tracking-wide uppercase">{r.name}</span>
                  <span className="stat-num text-xs text-ink-400">
                    {r.picks.length}/{ROSTER_SIZE}
                  </span>
                </span>
                <SpriteRow roster={r} lookup={lookup} />
              </button>
              <div className="mt-2 flex items-center justify-end gap-1">
                <Button
                  variant="ghost"
                  className="hover:text-illegal"
                  onClick={() => {
                    if (confirm(`Delete ${r.name}'s roster?`)) void deleteRoster(r.id);
                  }}
                >
                  Delete
                </Button>
                <Button
                  variant="primary"
                  disabled={r.picks.length === 0 || mine.picks.length === 0}
                  onClick={() => openDraftPlan(r.id)}
                >
                  Plan bring
                </Button>
              </div>
            </div>
          ))}
          <div className="flex gap-2">
            <input
              value={coach}
              onChange={(e) => setCoach(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void addOpponent()}
              placeholder="Coach name"
              className="min-h-10 flex-1 border border-ink-700 bg-ink-850 px-2.5 text-sm outline-none placeholder:text-ink-500 focus:border-gold-600"
            />
            <Button onClick={addOpponent} disabled={!coach.trim()}>
              Add opponent
            </Button>
          </div>
        </div>
      </Panel>
    </div>
  );
}
