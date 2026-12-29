import { lazy, Suspense, useState } from 'react';
import { useUI } from '../../app/store';
import { pct } from '../../app/ui/format';
import { Panel } from '../../app/ui/Panel';
import { SplitPane } from '../../app/ui/SplitPane';
import { Sprite } from '../../app/ui/Sprite';
import { TypeBadge } from '../../app/ui/TypeBadge';
import { useDesktop } from '../../app/ui/useDesktop';
import type { DexLookup } from '../../data/dex';
import type { UsageLookup, UsageMon } from '../../data/usage';
import { ALIGNMENTS, STAT_IDS, STAT_LABELS, type AlignmentName } from '../../engine/types';
import { useJumpToCalc } from '../calc/jumpToCalc';

const OhkoSweepPanel = lazy(() =>
  import('../analysis/OhkoSweepPanel').then((m) => ({ default: m.OhkoSweepPanel })),
);

export function UsageBrowser({ usage, lookup }: { usage: UsageLookup; lookup: DexLookup }) {
  const { metaMon, openMetaMon } = useUI();
  const [query, setQuery] = useState('');

  const desktop = useDesktop();

  // Desktop always shows a detail, so it starts on the #1 mon.
  const selected = (metaMon && usage.get(metaMon)) || (desktop ? usage.mons[0] : undefined);

  const maxUsage = usage.mons[0]?.usage ?? 1;
  const shown = usage.mons.filter(
    (m) => !query || m.name.toLowerCase().includes(query.toLowerCase()),
  );

  const list = (
    <div className="flex flex-col gap-2">
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={`Search ${usage.mons.length} ranked mons…`}
        className="min-h-11 border border-ink-700 bg-ink-850 px-3 text-sm outline-none placeholder:text-ink-500 focus:border-gold-600 lg:sticky lg:top-0 lg:z-10"
      />
      <ul className="chamfer border border-ink-800 bg-ink-900">
        {shown.map((m) => {
          const sp = lookup.getSpecies(m.name);
          return (
            <li key={m.name}>
              <button
                onClick={() => openMetaMon(m.name)}
                aria-current={m === selected || undefined}
                className={`flex w-full items-center gap-2.5 border-b border-ink-800/60 px-3 py-1.5 text-left ${
                  m === selected ? 'bg-gold-950' : 'hover:bg-ink-850'
                }`}
              >
                <span className="stat-num w-6 text-right text-xs text-ink-500">{m.rank}</span>
                {sp && <Sprite spriteId={sp.spriteId} size={36} />}
                <span className="flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="font-display text-sm font-semibold tracking-wide uppercase">
                      {m.name}
                    </span>
                    <TrendChip mon={m} usage={usage} />
                  </span>
                  <span className="mt-0.5 block h-1 max-w-40 bg-ink-800">
                    <span
                      className="block h-full bg-gold-500"
                      style={{ width: `${(m.usage / maxUsage) * 100}%` }}
                    />
                  </span>
                </span>
                <span className="stat-num text-sm text-ink-200">{pct(m.usage)}</span>
              </button>
            </li>
          );
        })}
        {shown.length === 0 && <li className="px-3 py-4 text-sm text-ink-500">No matches</li>}
      </ul>
    </div>
  );

  return (
    <SplitPane
      list={list}
      detail={
        selected && (
          <MonUsageDetail
            mon={selected}
            usage={usage}
            lookup={lookup}
            onBack={() => openMetaMon(null)}
            onJump={(m) => openMetaMon(m.name)}
          />
        )
      }
    />
  );
}

/** Rank movement vs. last month: ▲ climbed, ▼ fell, "new" entrant. */
function TrendChip({ mon, usage }: { mon: UsageMon; usage: UsageLookup }) {
  if (!usage.prevMonth) return null;
  const prev = usage.prevOf(mon.name);
  if (!prev) {
    return (
      <span className="chamfer-sm bg-gold-950 px-1 font-display text-[0.65rem] font-semibold uppercase text-gold-400">
        new
      </span>
    );
  }
  const delta = prev.rank - mon.rank; // positive = climbed
  if (delta === 0) return null;
  return (
    <span
      className={`stat-num text-[0.7rem] ${delta > 0 ? 'text-legal' : 'text-illegal'}`}
      title={`was #${prev.rank} in ${usage.prevMonth}`}
    >
      {delta > 0 ? `▲${delta}` : `▼${-delta}`}
    </span>
  );
}

function RankedList({
  title,
  entries,
  render,
}: {
  title: string;
  entries: [string, number][];
  render?: (name: string) => React.ReactNode;
}) {
  if (entries.length === 0) return null;
  return (
    <Panel title={title}>
      <ul className="flex flex-col gap-1">
        {entries.map(([name, share]) => (
          <li key={name} className="flex items-center gap-2 text-sm">
            {render ? render(name) : <span className="flex-1">{name}</span>}
            <span className="stat-num w-12 text-right text-xs text-ink-300">{pct(share)}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function MonUsageDetail({
  mon,
  usage,
  lookup,
  onBack,
  onJump,
}: {
  mon: UsageMon;
  usage: UsageLookup;
  lookup: DexLookup;
  onBack: () => void;
  onJump: (m: UsageMon) => void;
}) {
  const species = lookup.getSpecies(mon.name);
  const jumpToCalc = useJumpToCalc(lookup);
  const desktop = useDesktop();

  const moves = (
    <RankedList
      title="Moves"
      entries={mon.moves}
      render={(name) => {
        const move = lookup.getMove(name);
        return (
          <span className="flex flex-1 items-center gap-2">
            {move && <TypeBadge type={move.type} size="sm" />}
            {name}
          </span>
        );
      }}
    />
  );
  const items = <RankedList title="Items" entries={mon.items} />;
  const abilities = <RankedList title="Abilities" entries={mon.abilities} />;
  const spreads = mon.spreads.length > 0 && (
    <Panel title="Spreads (SP)">
      <table className="w-full text-right text-sm">
        <thead>
          <tr className="label-caps">
            <th className="pb-1.5 text-left font-semibold">Align</th>
            {STAT_IDS.map((id) => (
              <th key={id} className="pb-1.5 font-semibold">
                {STAT_LABELS[id]}
              </th>
            ))}
            <th className="pb-1.5 font-semibold">Sets</th>
          </tr>
        </thead>
        <tbody>
          {mon.spreads.map((s, i) => {
            const { plus, minus } = ALIGNMENTS[s.alignment as AlignmentName] ?? {};
            return (
              <tr key={i} className="border-t border-ink-800/60">
                <th className="py-2 text-left font-display font-semibold tracking-wide text-ink-200">
                  {s.alignment}
                </th>
                {STAT_IDS.map((id) => {
                  const sp = s.sp[id];
                  const color =
                    id === plus
                      ? 'text-gold-300'
                      : id === minus
                        ? 'text-info'
                        : sp
                          ? 'text-ink-200'
                          : 'text-ink-500';
                  return (
                    <td key={id} className={`stat-num py-2 ${color} ${sp >= 20 ? 'font-bold' : ''}`}>
                      {sp}
                    </td>
                  );
                })}
                <td className="stat-num py-2 text-xs text-ink-300">{pct(s.pct)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-ink-400">
        <span className="text-gold-300">Gold</span>: +10% stat.{' '}
        <span className="text-info">Blue</span>: −10% stat.
      </p>
    </Panel>
  );
  const sweep = (
    <Suspense fallback={null}>
      <OhkoSweepPanel defenderName={mon.name} lookup={lookup} />
    </Suspense>
  );
  const teammates = mon.teammates.length > 0 && (
    <Panel title="Teammates">
      <div className="flex flex-wrap gap-1.5">
        {mon.teammates.map(([name, share]) => {
          const target = usage.get(name);
          return (
            <button
              key={name}
              disabled={!target}
              onClick={() => target && onJump(target)}
              className={`chamfer-sm border border-ink-700 px-2 py-1 text-xs ${
                target ? 'text-ink-200 hover:border-gold-600' : 'text-ink-500'
              }`}
            >
              {name} <span className="stat-num text-ink-500">{pct(share, 0)}</span>
            </button>
          );
        })}
      </div>
    </Panel>
  );

  return (
    <div className="flex flex-col gap-3">
      <button onClick={onBack} className="label-caps self-start py-1 text-gold-400 lg:hidden">
        ‹ Usage
      </button>

      <div className="flex items-center gap-3">
        {species && <Sprite spriteId={species.spriteId} size={56} />}
        <div className="flex-1">
          <p className="font-display text-xl font-bold tracking-wide uppercase italic">
            {mon.name}
          </p>
          <div className="mt-0.5 flex items-center gap-1.5">
            {species?.types.map((t) => (
              <TypeBadge key={t} type={t} size="sm" />
            ))}
            <span className="stat-num text-xs text-gold-300">
              #{mon.rank} · {pct(mon.usage)}
            </span>
            <TrendChip mon={mon} usage={usage} />
          </div>
          {usage.prevOf(mon.name) && (
            <p className="mt-0.5 text-xs text-ink-500">
              was #{usage.prevOf(mon.name)!.rank} · {pct(usage.prevOf(mon.name)!.usage)} in{' '}
              {usage.prevMonth}
            </p>
          )}
        </div>
        <button onClick={() => jumpToCalc(mon.name)} className="label-caps text-gold-400">
          Calc vs ›
        </button>
      </div>

      {desktop ? (
        <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] items-start gap-4">
          <div className="flex min-w-0 flex-col gap-4">
            {moves}
            {teammates}
            {sweep}
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            {items}
            {spreads}
            {abilities}
          </div>
        </div>
      ) : (
        <>
          {moves}
          {items}
          {abilities}
          {spreads}
          {sweep}
          {teammates}
        </>
      )}
    </div>
  );
}
