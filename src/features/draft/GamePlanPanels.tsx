/**
 * Bring planner panels for what a 1v1 grid can't show: how to play the six
 * (GameLinesPanel), turn order per speed field (SpeedPanel) and their support
 * moves with the answers to them (SupportPanel). Logic: gamePlan.ts.
 */
import { useState, type ReactNode } from 'react';
import { Button } from '../../app/ui/Button';
import { Chip, Segmented } from '../../app/ui/Chip';
import { pct } from '../../app/ui/format';
import { Icon } from '../../app/ui/Icon';
import { Panel } from '../../app/ui/Panel';
import { Sprite } from '../../app/ui/Sprite';
import { isTerrain, type FieldState } from '../../engine/autoField';
import type { SpeedMode } from './benchPlan';
import type { GameLine, MegaLine, MegaView, ModeSummary, PriorityEdge, SpeedRow, SupportThreat, Tech, FieldSummary } from './gamePlan';
import type { SupportKind } from './support';

/** Name + sprite of a roster mon, by side and index. */
export interface MonLabel {
  name: string;
  spriteId?: string;
}

export const MODE_LABEL: Record<SpeedMode, string> = {
  neutral: 'No speed control',
  myTailwind: 'Your Tailwind',
  theirTailwind: 'Their Tailwind',
  trickRoom: 'Trick Room',
};

export const STATE_LABEL: Record<FieldState, string> = {
  Rain: 'Rain', Sun: 'Sun', Sand: 'Sand', Snow: 'Snow', Hail: 'Snow',
  Electric: 'Electric Terrain', Grassy: 'Grassy Terrain', Psychic: 'Psychic Terrain', Misty: 'Misty Terrain',
};
/** What terrain does to mons on the ground (Champions: 1.3× power). */
const TERRAIN_NOTE: Partial<Record<FieldState, string>> = {
  Electric: 'Electric moves hit 30% harder and Rising Voltage doubles.',
  Grassy: 'Grass moves hit 30% harder, Grassy Glide goes first and Earthquake is halved.',
  Psychic: 'Psychic moves hit 30% harder, Expanding Force hits both foes and priority fails.',
  Misty: 'Dragon moves are halved.',
};

const names = (idx: number[], of: MonLabel[]) => idx.map((i) => of[i].name).join(', ');

function Mon({ mon, size = 30 }: { mon: MonLabel; size?: number }) {
  return mon.spriteId ? <Sprite spriteId={mon.spriteId} size={size} /> : <span style={{ width: size }} />;
}

/* --------------------------------------------------------------- speed */

export function SpeedPanel({
  modes,
  mode,
  onMode,
  fields,
  picked,
  onState,
  ladder,
  priority,
  mine,
  theirs,
}: {
  modes: ModeSummary[];
  mode: SpeedMode;
  onMode: (m: SpeedMode) => void;
  fields: FieldSummary[];
  /** null = only what the two mons in a matchup bring themselves */
  picked: (FieldState | null)[];
  onState: (kind: 'weather' | 'terrain', s: FieldState | null) => void;
  ladder: SpeedRow[];
  /** matchups priority moves decide under this field */
  priority: PriorityEdge[];
  mine: MonLabel[];
  theirs: MonLabel[];
}) {
  const groups = (['weather', 'terrain'] as const)
    .map((kind) => ({ kind, options: fields.filter((w) => isTerrain(w.state) === (kind === 'terrain')) }))
    .filter((x) => x.options.length > 0);
  const notes = fields
    .filter((w) => picked.includes(w.state))
    .map((w) => {
      const setters = [...w.mySetters.map((i) => mine[i].name), ...w.theirSetters.map((j) => theirs[j].name)].join(', ');
      const fast = [...w.myFast.map((i) => mine[i].name), ...w.theirFast.map((j) => theirs[j].name)].join(', ');
      const does = [TERRAIN_NOTE[w.state], fast && `Doubles the Speed of ${fast}.`].filter(Boolean).join(' ');
      return `${STATE_LABEL[w.state]}, set by ${setters}. ${does || 'Changes damage only.'}`;
    });
  const active = modes.find((m) => m.mode === mode);
  const setBy = active && [
    active.mySetters.length ? `Yours: ${names(active.mySetters, mine)}.` : '',
    active.theirSetters.length ? `Theirs: ${names(active.theirSetters, theirs)}.` : '',
  ].filter(Boolean);
  return (
    <>
      <Panel
        title="Matchups won and lost"
        aside={<span className="label-caps">out of {modes[0]?.pairs}</span>}
      >
        <div className="flex flex-col gap-2">
          {modes.map((m) => (
            <button
              key={m.mode}
              onClick={() => onMode(m.mode)}
              aria-pressed={m.mode === mode}
              aria-label={`${MODE_LABEL[m.mode]}: ${m.wins} won, ${m.pairs - m.wins - m.losses} close, ${m.losses} lost`}
              className={`flex min-h-11 items-center gap-3 border px-2.5 text-left ${
                m.mode === mode ? 'border-gold-600 bg-gold-950/40' : 'border-ink-800 hover:border-ink-700'
              }`}
            >
              <span className="w-28 shrink-0 font-display text-sm font-semibold tracking-wide uppercase">
                {MODE_LABEL[m.mode]}
              </span>
              <span className="flex h-2.5 min-w-0 flex-1 bg-warn/50">
                <span className="bg-legal" style={{ width: `${(m.wins / m.pairs) * 100}%` }} />
                <span
                  className="ml-auto bg-illegal"
                  style={{ width: `${(m.losses / m.pairs) * 100}%` }}
                />
              </span>
              <span className="stat-num w-14 shrink-0 text-right text-sm">
                <span className="text-legal">{m.wins}</span>
                <span className="text-ink-500">–</span>
                <span className="text-illegal">{m.losses}</span>
              </span>
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-ink-400">
          Green won, orange close, red lost. Tap one to see its order below and its results in the
          matchup grid.
        </p>
        {active && (
          <p className="mt-1 text-xs text-ink-400">
            {MODE_LABEL[mode]}: you move first in {active.first} of {active.pairs}
            {mode === 'trickRoom' && ' (slowest first)'}. {setBy?.join(' ')}
          </p>
        )}
        {fields.length > 0 && (
          <div className="mt-3 border-t border-ink-800 pt-3">
            {groups.map(({ kind, options }) => (
              <div key={kind} className="mb-1.5 flex items-start gap-2">
                <span className="label-caps w-16 shrink-0 pt-1.5">{kind === 'terrain' ? 'Terrain' : 'Weather'}</span>
                <Segmented
                  value={options.find((w) => picked.includes(w.state))?.state ?? null}
                  onChange={(s) => onState(kind, s)}
                  options={[
                    { value: null as FieldState | null, label: 'Auto' },
                    ...options.map((w) => ({ value: w.state as FieldState | null, label: isTerrain(w.state) ? w.state : STATE_LABEL[w.state] })),
                  ]}
                />
              </div>
            ))}
            {(notes.length > 0
              ? notes
              : ['Auto counts weather and terrain only when one of the two mons sets it.']
            ).map((n) => (
              <p key={n} className="mt-1 text-xs text-ink-500">
                {n}
              </p>
            ))}
          </div>
        )}
      </Panel>

      <SpeedOrder mode={mode} ladder={ladder} priority={priority} mine={mine} theirs={theirs} />
    </>
  );
}

/** Both sides in acting order, plus the priority moves that ignore it. */
export function SpeedOrder({
  mode,
  ladder,
  priority,
  mine,
  theirs,
}: {
  mode: SpeedMode;
  ladder: SpeedRow[];
  priority: PriorityEdge[];
  mine: MonLabel[];
  theirs: MonLabel[];
}) {
  return (
    <Panel title="Who moves first" aside={<span className="label-caps">{MODE_LABEL[mode]}</span>}>
    <div className="grid grid-cols-[1fr_3rem_1fr] items-center gap-x-2 text-xs lg:text-sm">
      <span className="label-caps text-right">Yours</span>
      <span className="label-caps text-center">Spe</span>
      <span className="label-caps">Theirs</span>
      {ladder.map((r) => {
        const mon = (r.mine ? mine : theirs)[r.index];
        const label = (
          <span className={`flex min-w-0 items-center gap-1.5 ${r.mine ? 'flex-row-reverse text-right' : ''}`}>
            <Mon mon={mon} size={26} />
            <span className="min-w-0">
              <span
                className={`block truncate font-display font-semibold tracking-wide uppercase ${
                  r.mine ? 'text-gold-300' : 'text-ink-200'
                }`}
              >
                {mon.name}
              </span>
              {r.boosted && (
                <span className="block text-ink-500">
                  <span className="stat-num">{r.boosted.speed}</span> with {r.boosted.by}
                </span>
              )}
            </span>
          </span>
        );
        return (
          <div key={`${r.mine}-${r.index}`} className="col-span-3 grid grid-cols-subgrid items-center border-t border-ink-800/60 py-0.5">
            {r.mine ? label : <span />}
            <span className={`stat-num text-center ${r.mine ? 'text-gold-300' : 'text-ink-200'}`}>{r.speed}</span>
            {r.mine ? <span /> : label}
          </div>
        );
      })}
    </div>
    <p className="mt-2 text-xs text-ink-500">
      {mode === 'trickRoom' ? 'Slowest moves first. ' : 'Fastest moves first. '}
      Priority moves ignore this order{priority.length > 0 ? ' and decide these:' : '.'}
    </p>
    {priority.length > 0 && (
      <div className="text-xs lg:text-sm">
        {priority.map((e) => (
          <div key={`${e.mine}-${e.index}-${e.move}`} className="mt-1 flex items-center gap-1.5">
            <Mon mon={(e.mine ? mine : theirs)[e.index]} size={24} />
            <span className="min-w-0">
              <span className={e.mine ? 'text-legal' : 'text-warn'}>
                {e.mine ? 'Your' : 'Their'} {(e.mine ? mine : theirs)[e.index].name}: {e.move}
              </span>{' '}
              <span className="text-ink-500">
                improves the matchup vs {names(e.foes, e.mine ? theirs : mine)}
                {e.guess && ' (only if they attack, so counted as close)'}
              </span>
            </span>
          </div>
        ))}
      </div>
    )}
    </Panel>
  );
}

/* ---------------------------------------------------------- game lines */

const LINE_TITLE: Record<SpeedMode, string> = {
  neutral: 'Straight offense',
  myTailwind: 'Tailwind',
  theirTailwind: '',
  trickRoom: 'Trick Room',
};
const LINE_CLOCK: Partial<Record<SpeedMode, string>> = {
  myTailwind: 'Lasts 4 turns counting the one it goes up, so attack right away and save Protect for after.',
  trickRoom: 'Lasts 5 turns counting the one it goes up. It moves last, so the setter must survive the turn.',
};

/** Two stone holders in one game: say who evolves and who doesn't. */
export function MegaNote({ view, picks }: { view: MegaView; picks: number[] }) {
  const { mega, me } = view;
  const stay = picks.filter((i) => i !== mega && me.mons[i].stone);
  if (stay.length === 0) return null;
  const rest = stay.map((i) => me.mons[i].name).join(' and ');
  return (
    <p className="mt-2 text-sm text-gold-300">
      {mega !== null && picks.includes(mega) ? `Mega Evolve ${me.mons[mega].name}. ` : ''}
      {rest} {stay.length > 1 ? 'stay' : 'stays'} unevolved.
    </p>
  );
}

export const lineTitle = (l: GameLine): string => (l.state ? STATE_LABEL[l.state] : LINE_TITLE[l.mode]);

/** One card per way to play the six, best first. */
export function GameLines({
  lines,
  modes,
  fields,
  labels,
  theirs,
}: {
  lines: MegaLine[];
  /** win counts without a field picked */
  modes: ModeSummary[];
  fields: FieldSummary[];
  /** my mons as a line plays them (a mega that doesn't evolve is its base forme) */
  labels: (l: MegaLine) => MonLabel[];
  theirs: MonLabel[];
}) {
  return (
    <div className="flex flex-col gap-3 xl:grid xl:grid-cols-2 xl:items-start xl:gap-4">
      {lines.map((l, k) => (
        <LineCard
          key={l.mode + (l.state ?? '')}
          line={l}
          best={k === 0}
          modes={modes}
          fields={fields}
          mine={labels(l)}
          theirs={theirs}
        />
      ))}
    </div>
  );
}

export function LineCard({
  line: l,
  best,
  modes,
  fields,
  mine,
  theirs,
  bench,
  children,
}: {
  line: MegaLine;
  best: boolean;
  /** team preview: the two that stay home (also names every mon) */
  bench?: number[];
  children?: ReactNode;
  modes: ModeSummary[];
  fields: FieldSummary[];
  mine: MonLabel[];
  theirs: MonLabel[];
}) {
  const [open, setOpen] = useState(false);
  const neutral = modes.find((m) => m.mode === 'neutral');
  const wins = l.state
    ? fields.find((f) => f.state === l.state)?.wins
    : modes.find((m) => m.mode === l.mode)?.wins;
  const setup = l.setter !== null && l.mode !== 'neutral';
  const [lead, ally] = l.leads.map((i) => mine[i].name);
  const plan = setup
    ? l.cover
      ? `${lead} sets it while ${ally}'s ${l.cover} covers the turn.`
      : `${lead} sets it next to ${ally}, and has to survive that turn.`
    : l.state
      ? `${lead} puts it up.`
      : 'No setup turn: attack from turn one.';
  const more = !!LINE_CLOCK[l.mode] || l.flips.length > 0 || l.beats.length > 0 || l.risks.length > 0;
  return (
    <Panel
      title={lineTitle(l)}
      aside={best && <span className="label-caps text-gold-400">best line</span>}
    >
      <div className={bench ? 'grid grid-cols-2 gap-x-2 gap-y-3' : 'flex items-end gap-8'}>
        {(
          [
            ['Lead', l.leads],
            ['Back', l.back],
          ] as const
        ).map(([label, group]) => (
          <div key={label}>
            <span className="label-caps">{label}</span>
            <div className="flex gap-2">
              {group.map((i) => (
                <span key={i} title={mine[i].name} className={bench ? 'flex w-20 flex-col items-center' : ''}>
                  <Mon mon={mine[i]} size={bench ? 52 : 44} />
                  <span
                    className={
                      bench
                        ? 'text-center font-display text-xs leading-tight font-semibold uppercase'
                        : 'sr-only'
                    }
                  >
                    {mine[i].name}
                  </span>
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
      <MegaNote view={l.view} picks={[...l.leads, ...l.back]} />
      <p className="mt-2 text-sm text-ink-200">
        {plan}
        {(setup || l.state) &&
          neutral &&
          wins !== undefined &&
          ` You win ${wins} of ${neutral.pairs} matchups with it up, ${neutral.wins} without.`}
      </p>
      {l.risks.length > 0 && (
        <p className="mt-1.5 text-sm text-warn">
          Can be stopped by:{' '}
          {l.risks
            .slice(0, 3)
            .map((r) => `${theirs[r.index].name} (${r.via})`)
            .join(', ')}
        </p>
      )}
      {more && (
        <button
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="label-caps -mb-2 py-2 text-gold-400"
        >
          {open ? 'Less' : 'Details ›'}
        </button>
      )}
      {open && (
        <div className="mt-1 flex flex-col gap-0.5 text-xs lg:text-sm">
          {LINE_CLOCK[l.mode] && <div className="text-ink-400">{LINE_CLOCK[l.mode]}</div>}
          {l.flips.map((f) => (
            <div key={f.index} className="text-legal">
              {mine[f.index].name} now moves before {names(f.foes, theirs)}
            </div>
          ))}
          {l.beats.map((f) => (
            <div key={`b${f.index}`} className="text-legal">
              {mine[f.index].name} now beats {names(f.foes, theirs)}
            </div>
          ))}
          {l.risks.slice(0, 3).map((r) => (
            <div key={r.index} className="text-warn">
              {theirs[r.index].name}: {r.via} <span className="text-ink-500">({r.detail})</span>
            </div>
          ))}
        </div>
      )}
      {children}
      {bench && bench.length > 0 && (
        <p className="mt-1.5 text-xs text-ink-400">Leave out: {names(bench, mine)}</p>
      )}
    </Panel>
  );
}

/* -------------------------------------------------------- their support */

const KIND: Record<SupportKind, { label: string; tip: string }> = {
  tailwind: { label: 'Tailwind', tip: 'Protect and switch to run out its 4 turns.' },
  trickRoom: { label: 'Trick Room', tip: 'Double into the setter before it moves, or Protect and switch to run out its 5 turns.' },
  fakeOut: { label: 'Fake Out', tip: 'Protect the mon that has to move on turn 1.' },
  redirection: { label: 'Redirection', tip: 'Attack the redirector itself until it falls.' },
  setup: { label: 'Setup', tip: 'Double into it the turn it boosts.' },
  sleep: { label: 'Sleep', tip: 'KO or pressure the user first; it needs a free turn.' },
  speedDrop: { label: 'Speed drops', tip: 'Switching out resets the drop.' },
  status: { label: 'Status', tip: 'Keep your key attacker away until the user is gone.' },
  screens: { label: 'Screens', tip: 'Stall them out or play for the turns after.' },
  disruption: { label: 'Taunt, Encore and Disable', tip: 'Do not lead a support mon alone into it; attack instead.' },
  weather: { label: 'Weather', tip: 'Take out the setter before what it powers up.' },
  terrain: { label: 'Terrain', tip: 'Flying types and Levitate users are not affected.' },
  intimidate: { label: 'Intimidate', tip: 'Lean on special attackers, or switch to reset the drop.' },
  spread: { label: 'Spread attacks', tip: 'Protect one side and trade with the other.' },
  priority: { label: 'Priority attacks', tip: 'It ignores Speed, Tailwind and Trick Room: keep frail mons healthy or switch in a resist.' },
};
const FIRST_SHOWN = 5;

export function SupportPanel({
  threats,
  modes,
  fields,
  mine,
  theirs,
  onTech,
  title = 'Their support, your answers',
}: {
  threats: SupportThreat[];
  /** win counts without a field picked (the panel compares against neutral) */
  modes: ModeSummary[];
  fields: FieldSummary[];
  mine: MonLabel[];
  theirs: MonLabel[];
  /** swap a suggested move in (missing = too late to change sets, don't suggest) */
  onTech?: (t: Tech) => void;
  title?: string;
}) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<SupportKind | null>(null);
  const wins = (m: SpeedMode) => modes.find((x) => x.mode === m);
  const neutral = wins('neutral');
  return (
    <Panel title={title} aside={<span className="label-caps">odds</span>}>
      {threats.length === 0 && <p className="text-sm text-ink-400">No notable support expected from their side.</p>}
      <ul className="flex flex-col">
        {(all ? threats : threats.slice(0, FIRST_SHOWN)).map((t) => {
          const under = t.kind === 'tailwind' ? wins('theirTailwind') : t.kind === 'trickRoom' ? wins('trickRoom') : undefined;
          const sourceMons = new Set(t.sources.map((s) => s.index)).size;
          const answering = [...new Set(t.answers.map((x) => x.index))].slice(0, 3);
          const isOpen = open === t.kind;
          return (
            <li key={t.kind} className="border-b border-ink-800/60 text-xs last:border-b-0 lg:text-sm">
              <button
                onClick={() => setOpen(isOpen ? null : t.kind)}
                aria-expanded={isOpen}
                className="flex min-h-11 w-full items-center gap-2 text-left hover:bg-ink-850"
              >
                <span className="w-28 shrink-0 font-display text-sm font-semibold tracking-wide uppercase">
                  {KIND[t.kind].label}
                </span>
                <span className="flex min-w-0 flex-1 items-center gap-1">
                  {answering.map((i) => (
                    <span key={i} title={mine[i].name}>
                      <Mon mon={mine[i]} size={32} />
                      <span className="sr-only">{mine[i].name}</span>
                    </span>
                  ))}
                  {answering.length === 0 && (
                    <span className="flex items-center gap-1.5 text-warn">
                      <Icon name="alert" size={14} className="shrink-0" />
                      No answer
                    </span>
                  )}
                </span>
                <span className="stat-num text-sm text-ink-300">{pct(t.prob, 0)}</span>
                <span className="w-4 text-center text-gold-400" aria-hidden>
                  {isOpen ? '▾' : '›'}
                </span>
              </button>
              {isOpen && (
              <div className="pb-2.5">
              <div className="text-ink-400">
                {t.sources.slice(0, 4).map((s, k) => (
                  <span key={`${s.index}-${s.via}`}>
                    {k > 0 && ', '}
                    {theirs[s.index].name}
                    {s.via !== KIND[t.kind].label && ` ${s.via}`}
                    {!s.onSet && <span className="text-ink-500"> (on {pct(s.carry, 0)} of ladder sets)</span>}
                  </span>
                ))}
              </div>
              {under && neutral && under.wins !== neutral.wins && (
                <div className={under.wins < neutral.wins ? 'text-illegal' : 'text-legal'}>
                  With it up you win {under.wins} of {under.pairs} matchups, {neutral.wins} without
                </div>
              )}
              {(t.kind === 'weather' || t.kind === 'terrain') &&
                neutral &&
                fields
                  .filter((w) => w.theirSetters.length > 0 && isTerrain(w.state) === (t.kind === 'terrain'))
                  .map((w) => (
                    <div key={w.state} className={w.wins < neutral.wins ? 'text-illegal' : 'text-ink-400'}>
                      In {STATE_LABEL[w.state]} you win {w.wins} of {neutral.pairs} matchups, {neutral.wins}{' '}
                      without
                      {w.theirFast.length > 0 && `; it doubles the Speed of ${names(w.theirFast, theirs)}`}
                    </div>
                  ))}
              {t.answers.slice(0, 3).map((x) => (
                <div key={`${x.index}-${x.via}`} className="mt-1 flex items-center gap-1.5">
                  <Mon mon={mine[x.index]} size={24} />
                  <span className="min-w-0">
                    <span className={x.strength >= 0.6 ? 'text-legal' : 'text-warn'}>
                      {mine[x.index].name}: {x.via}
                    </span>{' '}
                    <span className="text-ink-500">
                      {x.detail}
                      {x.vs.length < sourceMons && ` (vs ${names(x.vs, theirs)})`}
                    </span>
                  </span>
                </div>
              ))}
              {t.answers.length === 0 && (
                <div className="mt-1 flex items-start gap-1.5 text-warn">
                  <Icon name="alert" size={14} className="mt-0.5 shrink-0" />
                  Nothing on this six stops it. {KIND[t.kind].tip}
                </div>
              )}
              {onTech && t.techs.map((x) => (
                <div key={`${x.index}-${x.move}`} className="mt-1 flex items-center gap-1.5">
                  <Mon mon={mine[x.index]} size={24} />
                  <span className="min-w-0 flex-1">
                    <span className="text-ink-200">
                      {mine[x.index].name} could run {x.move}
                    </span>{' '}
                    <span className="text-ink-500">
                      {x.replaces ? `over ${x.replaces}` : 'in its free slot'}; {x.detail}
                    </span>
                  </span>
                  <Chip active={false} size="xs" className="shrink-0" onClick={() => onTech(x)}>
                    Swap in
                  </Chip>
                </div>
              ))}
              {t.answers.length > 0 && t.protectors.length > 0 && (
                <div className="mt-1 text-ink-500">Watch for: {t.protectors.join('; ')}.</div>
              )}
              </div>
              )}
            </li>
          );
        })}
      </ul>
      {threats.length > FIRST_SHOWN && (
        <Button variant="ghost" className="mt-1 !px-0 text-sm" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show ${threats.length - FIRST_SHOWN} more`}
        </Button>
      )}
    </Panel>
  );
}
