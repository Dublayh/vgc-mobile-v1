/**
 * Edit a drafted roster: just the picks (megas are their own picks). No sets
 * here — the bring planner builds every set per matchup.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { useUI } from '../../app/store';
import { Button } from '../../app/ui/Button';
import { Panel } from '../../app/ui/Panel';
import { Sprite } from '../../app/ui/Sprite';
import { TypeBadge } from '../../app/ui/TypeBadge';
import type { DexLookup } from '../../data/dex';
import { useUsage } from '../../data/useUsage';
import { db } from '../../storage/db';
import { renameRoster, ROSTER_SIZE, setRosterPicks, type DraftRoster } from '../../storage/rosters';
import { SpeciesSearch } from '../dex/SpeciesSearch';
import { parseRosterPicks } from './planInputs';

export function RosterEditor({ lookup, roster }: { lookup: DexLookup; roster: DraftRoster }) {
  const usage = useUsage();
  const { openDraftRoster, openDraftPlan } = useUI();
  const mine = useLiveQuery(() => db.rosters.where('owner').equals('me').first(), []);
  const [name, setNameDraft] = useState(roster.name);
  const [adding, setAdding] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteNote, setPasteNote] = useState<string | null>(null);

  const full = roster.picks.length >= ROSTER_SIZE;
  const pickable = useMemo(() => {
    const taken = new Set(roster.picks);
    return lookup.species.filter((s) => !taken.has(s.name));
  }, [lookup, roster.picks]);

  const save = (picks: string[]) => setRosterPicks(roster.id, picks);

  const importText = (replace: boolean) => {
    const { picks, unknown } = parseRosterPicks(pasteText, lookup);
    const merged = replace ? picks : [...roster.picks, ...picks.filter((p) => !roster.picks.includes(p))];
    void save(merged);
    const over = merged.length - ROSTER_SIZE;
    setPasteNote(
      [
        `${picks.length} read`,
        unknown.length ? `not recognized: ${unknown.join(', ')}` : '',
        over > 0 ? `${over} over ${ROSTER_SIZE} dropped` : '',
      ]
        .filter(Boolean)
        .join(' · '),
    );
    setPasteText('');
    setPasteOpen(false);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <Button variant="ghost" className="px-0" onClick={() => openDraftRoster(null)}>
          ‹ Draft
        </Button>
        {roster.owner === 'opponent' && mine && (
          <Button
            variant="primary"
            disabled={roster.picks.length === 0 || mine.picks.length === 0}
            onClick={() => openDraftPlan(roster.id)}
          >
            Plan bring
          </Button>
        )}
      </div>

      <input
        value={name}
        onChange={(e) => setNameDraft(e.target.value)}
        onBlur={() => name.trim() && renameRoster(roster.id, name.trim())}
        className="border-b border-ink-800 bg-transparent pb-1 font-display text-2xl font-bold tracking-wide uppercase outline-none focus:border-gold-600"
      />
      <p className="text-sm text-ink-400">
        Just the picks — sets, spreads and moves are built per matchup when you plan a bring.
      </p>

      <Panel
        title="Picks"
        aside={
          <span className={`stat-num text-xs ${full ? 'text-gold-300' : 'text-ink-400'}`}>
            {roster.picks.length}/{ROSTER_SIZE}
          </span>
        }
      >
        <ul className="flex flex-col">
          {roster.picks.map((pick) => {
            const sp = lookup.getSpecies(pick);
            const onLadder = !!usage?.get(pick);
            return (
              <li key={pick} className="flex items-center gap-2.5 border-b border-ink-800/60 py-1.5 last:border-b-0">
                {sp ? <Sprite spriteId={sp.spriteId} size={36} /> : <span className="w-9" />}
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-display text-sm font-bold tracking-wide uppercase italic">{pick}</span>
                    {sp?.baseSpecies && (
                      <span className="chamfer-sm shrink-0 bg-gold-950 px-1 font-display text-[0.65rem] font-semibold tracking-[0.1em] text-gold-300 uppercase">
                        Mega
                      </span>
                    )}
                  </div>
                  {!sp ? (
                    <div className="text-xs text-illegal">Not in the current dex</div>
                  ) : (
                    usage &&
                    !onLadder && <div className="text-xs text-ink-500">No ladder data — set generated from learnset</div>
                  )}
                </div>
                {sp && (
                  <span className="flex gap-1">
                    {sp.types.map((t) => (
                      <TypeBadge key={t} type={t} size="sm" />
                    ))}
                  </span>
                )}
                <Button
                  variant="ghost"
                  className="px-1 text-xs hover:text-illegal"
                  onClick={() => save(roster.picks.filter((p) => p !== pick))}
                  aria-label={`Remove ${pick}`}
                >
                  Remove
                </Button>
              </li>
            );
          })}
          {roster.picks.length === 0 && <li className="py-2 text-sm text-ink-500">No picks yet.</li>}
        </ul>

        <div className="mt-3 flex flex-wrap gap-2">
          <Button disabled={full} onClick={() => setAdding((v) => !v)}>
            {adding ? 'Done' : 'Add Pokémon'}
          </Button>
          <Button onClick={() => setPasteOpen((v) => !v)}>Paste list</Button>
        </div>
        {pasteNote && <p className="mt-2 text-xs text-ink-400">{pasteNote}</p>}

        {adding && !full && (
          <div className="mt-3">
            <SpeciesSearch
              species={pickable}
              lookup={lookup}
              usage={usage}
              autoFocus
              placeholder="Search — megas are separate picks"
              onPick={(sp) => void save([...roster.picks, sp.name])}
            />
          </div>
        )}

        {pasteOpen && (
          <div className="mt-3 flex flex-col gap-2">
            <textarea
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              rows={6}
              placeholder={'Garchomp-Mega, Rillaboom, Kingambit…\nor a Showdown paste / team sheet'}
              className="w-full border border-ink-700 bg-ink-850 p-2 font-mono text-xs outline-none focus:border-gold-600"
            />
            <div className="flex gap-2">
              <Button variant="primary" disabled={!pasteText.trim()} onClick={() => importText(false)}>
                Add to roster
              </Button>
              <Button disabled={!pasteText.trim()} onClick={() => importText(true)}>
                Replace roster
              </Button>
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}
