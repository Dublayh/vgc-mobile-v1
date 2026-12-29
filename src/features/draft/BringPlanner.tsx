/**
 * Bring planner: my drafted picks vs. one opponent's. Nothing is entered by
 * hand — the pipeline (draftPipeline.ts) builds every set per matchup:
 * ladder standard → each side optimized vs. the other's likely bring →
 * re-audited → bring plan. Locks re-plan instantly; their locks also
 * re-optimize (my sets should prepare for a mon they WILL bring).
 */
import { useEffect, useMemo, useState } from 'react';
import { useSettings } from '../../app/settings';
import { useUI } from '../../app/store';
import { Button } from '../../app/ui/Button';
import { Chip, Segmented } from '../../app/ui/Chip';
import { Icon } from '../../app/ui/Icon';
import { pct, spreadLabel } from '../../app/ui/format';
import { Panel } from '../../app/ui/Panel';
import { Sprite } from '../../app/ui/Sprite';
import { useCopy } from '../../app/ui/useCopy';
import { useDesktop } from '../../app/ui/useDesktop';
import type { DexLookup } from '../../data/dex';
import { useUsage } from '../../data/useUsage';
import type { ChampionsSet } from '../../engine/types';
import type { DraftRoster } from '../../storage/rosters';
import { putTeam } from '../../storage/teams';
import { VERDICT_STYLE } from '../analysis/verdictStyle';
import { useCalc } from '../calc/calcStore';
import { serializeTeam } from '../import-export/showdown';
import { explainBring, planBring, type Lock } from './benchPlan';
import { analyzeDraftMatchup, type DraftAnalysis } from './draftPipeline';
import { moveCaveat } from './moveTuning';
import { spriteIdOf, toPlanSide } from './planInputs';
import type { OptimizedSet } from './setOptimizer';

const NEXT_LOCK: Record<Lock, Lock> = { auto: 'in', in: 'out', out: 'auto' };
const LOCK_LABEL: Record<Lock, string> = { auto: 'Auto', in: 'In', out: 'Out' };
const VERDICT_MARK = { safe: 'W', shaky: '~', loses: 'L' } as const;
const VERDICT_WORD = { safe: 'Win', shaky: 'Close', loses: 'Loss' } as const;

type SetMode = 'optimized' | 'ladder';

const fitLocks = (locks: Lock[], n: number): Lock[] =>
  Array.from({ length: n }, (_, i) => locks[i] ?? 'auto');

function MonSprite({ set, lookup, size = 32 }: { set: ChampionsSet; lookup: DexLookup; size?: number }) {
  const id = spriteIdOf(set, lookup);
  return id ? <Sprite spriteId={id} size={size} /> : <span style={{ width: size }} />;
}

function LockChip({ lock, onClick }: { lock: Lock; onClick: () => void }) {
  return (
    <Chip
      size="xs"
      active={lock !== 'auto'}
      onClick={onClick}
      className={`w-11 shrink-0 ${lock === 'out' ? 'opacity-70' : ''}`}
      title="Auto → definitely In → Out"
    >
      {LOCK_LABEL[lock]}
    </Chip>
  );
}

/** Item · ability · alignment · spread, then moves (changes vs. ladder in gold) + why. */
function SetBlock({
  opt,
  showChanges,
  lookup,
  maxGains = 3,
  maxCosts = 2,
}: {
  opt: OptimizedSet;
  showChanges: boolean;
  lookup: DexLookup;
  maxGains?: number;
  maxCosts?: number;
}) {
  const set = showChanges ? opt.set : opt.base;
  const added = new Set(showChanges ? opt.movesIn : []);
  const gains = showChanges ? opt.reasons.filter((r) => r.kind === 'gain').slice(0, maxGains) : [];
  const costs = showChanges ? opt.reasons.filter((r) => r.kind === 'cost').slice(0, maxCosts) : [];
  return (
    <div className="mt-0.5 text-xs lg:text-sm">
      <div className="text-ink-400">
        {[set.item, set.ability, set.alignment].filter(Boolean).join(' · ')}
        {' · '}
        <span className={`stat-num ${showChanges && opt.spreadChanged ? 'text-gold-300' : ''}`}>
          {spreadLabel(set.sp, 'named') || '0 SP'}
        </span>
      </div>
      <div className="text-ink-300">
        {set.moves
          .filter((m): m is string => !!m)
          .map((m, k) => {
            const caveat = added.has(m) ? moveCaveat(m, lookup) : null;
            return (
              <span key={m}>
                {k > 0 && ' / '}
                <span className={added.has(m) ? 'font-semibold text-gold-300' : ''}>{m}</span>
                {caveat && <span className="text-ink-500"> ({caveat})</span>}
              </span>
            );
          })}
      </div>
      {showChanges && (opt.movesOut.length > 0 || opt.spreadChanged) && (
        <div className="text-ink-500">
          {[
            opt.movesOut.length ? `replaces ${opt.movesOut.join(', ')}` : '',
            opt.spreadChanged ? `spread: ${opt.spreadLabel}` : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </div>
      )}
      {gains.map((r) => (
        <div key={r.text} className="text-gold-400">
          + {r.text}
        </div>
      ))}
      {costs.map((r) => (
        <div key={r.text} className="text-ink-500">
          − {r.text}
        </div>
      ))}
      {!opt.fromLadder && <div className="text-ink-500">no ladder data — set generated from learnset</div>}
    </div>
  );
}

export function BringPlanner({
  lookup,
  mine,
  opponent,
}: {
  lookup: DexLookup;
  mine: DraftRoster;
  opponent: DraftRoster;
}) {
  const usage = useUsage();
  const gameMode = useSettings((s) => s.gameMode);
  const { openDraftRoster, openTeam, openCalc } = useUI();
  const { copied, copy } = useCopy();
  const desktop = useDesktop();
  const [analysis, setAnalysis] = useState<DraftAnalysis | null>(null);
  const [running, setRunning] = useState<{ pct: number; phase: string } | null>(null);
  const [myLocks, setMyLocks] = useState<Lock[]>([]);
  const [theirLocks, setTheirLocks] = useState<Lock[]>([]);
  const [optionIdx, setOptionIdx] = useState(0);
  const [mode, setMode] = useState<SetMode>('optimized');

  // Only picks the dex knows take part (lock indices follow these lists).
  const myPicks = useMemo(() => mine.picks.filter((p) => lookup.getSpecies(p)), [mine.picks, lookup]);
  const theirPicks = useMemo(
    () => opponent.picks.filter((p) => lookup.getSpecies(p)),
    [opponent.picks, lookup],
  );
  const skipped = [...mine.picks, ...opponent.picks].filter((p) => !lookup.getSpecies(p));
  const theirLocksFit = fitLocks(theirLocks, theirPicks.length);

  const key = JSON.stringify([myPicks, theirPicks, gameMode, theirLocksFit, usage === undefined]);
  useEffect(() => {
    if (usage === undefined) return; // wait for ladder data (or its absence)
    let cancelled = false;
    setRunning({ pct: 0, phase: 'Standard sets' });
    void analyzeDraftMatchup({
      myPicks,
      theirPicks,
      lookup,
      usage,
      gameType: gameMode,
      theirLocks: theirLocksFit,
      onProgress: (p, phase) => {
        if (!cancelled) setRunning({ pct: p, phase });
      },
      cancelled: () => cancelled,
    }).then((a) => {
      if (cancelled) return;
      setRunning(null);
      if (a) setAnalysis(a);
    });
    return () => {
      cancelled = true;
    };
  }, [key]);

  const view = useMemo(() => {
    if (!analysis || usage === undefined) return null;
    const optimized = mode === 'optimized';
    const mySets = optimized ? analysis.mine.optimized.map((o) => o.set) : analysis.mine.base;
    const theirSets = optimized ? analysis.theirs.optimized.map((o) => o.set) : analysis.theirs.base;
    if (mySets.length !== myPicks.length || theirSets.length !== theirPicks.length) return null; // stale
    const matrix = optimized ? analysis.matrix : analysis.baseMatrix;
    const me = toPlanSide(mySets, lookup, usage, fitLocks(myLocks, mySets.length));
    const them = toPlanSide(theirSets, lookup, usage, fitLocks(theirLocks, theirSets.length));
    return { me, them, matrix, ...planBring(me, them, matrix) };
  }, [analysis, usage, mode, lookup, myLocks, theirLocks, myPicks.length, theirPicks.length]);

  // A re-plan can shrink the option list; reset the selection with it.
  useEffect(() => setOptionIdx(0), [view]);

  const header = (
    <div className="flex items-center justify-between gap-2">
      <Button variant="ghost" className="px-0" onClick={() => openDraftRoster(null)}>
        ‹ Draft
      </Button>
      <Button variant="ghost" onClick={() => openDraftRoster(opponent.id)}>
        Edit {opponent.name}
      </Button>
    </div>
  );
  const progressBar = running && (
    <div>
      <span className="label-caps">{running.phase}…</span>
      <div className="mt-1 h-1 w-full bg-ink-800">
        <div className="h-full bg-gold-500" style={{ width: `${running.pct}%` }} />
      </div>
    </div>
  );

  if (!view || !analysis) {
    return (
      <div className="flex flex-col gap-3">
        {header}
        <Panel title={`${mine.name} vs ${opponent.name}`}>
          {progressBar ?? <span className="label-caps">Preparing…</span>}
          <p className="mt-2 text-xs text-ink-500">
            Building sets for {myPicks.length + theirPicks.length} picks and auditing every matchup.
          </p>
        </Panel>
      </div>
    );
  }

  const optimized = mode === 'optimized';
  const { me, them, matrix, theirBringProb, theirOptions, myOptions } = view;
  const chosen = myOptions[Math.min(optionIdx, myOptions.length - 1)];
  const best = myOptions[0];
  const { members, uncovered } = explainBring(chosen.bring, matrix, theirBringProb);
  const theirOrder = theirBringProb
    .map((p, j) => [p, j] as const)
    .sort((a, b) => b[0] - a[0])
    .map(([, j]) => j);
  const likelySix = theirOrder.slice(0, Math.min(6, theirOrder.length));
  const nameOfTheirs = (j: number) => them.mons[j].name;
  const chosenSets = chosen.bring.map((i) => me.mons[i].set);
  const multiMega = chosenSets.filter((s) => s.megaStone).length > 1;
  const itemClash = (() => {
    const seen = new Map<string, string[]>();
    for (const i of chosen.bring) {
      const item = me.mons[i].set.item;
      if (item) seen.set(item, [...(seen.get(item) ?? []), me.mons[i].name]);
    }
    return [...seen].filter(([, holders]) => holders.length > 1);
  })();

  const toCalc = (i: number, j: number) => {
    useCalc.getState().patch({
      attacker: { set: structuredClone(me.mons[i].set), sourceLabel: mine.name, fromTeam: false },
      defender: { set: structuredClone(them.mons[j].set), sourceLabel: opponent.name, fromTeam: false },
      customMove: null,
      expandedMove: null,
    });
    openCalc('matchup');
  };

  const saveAsTeam = async () => {
    const team = {
      id: crypto.randomUUID(),
      name: `vs ${opponent.name}`,
      regulation: lookup.regulation.id,
      format: 'doubles' as const,
      sets: chosenSets.map((s) => structuredClone(s)),
    };
    await putTeam(team);
    openTeam(team.id);
  };

  const theirPanel = (
    <Panel title="Their likely 6" aside={<span className="label-caps">bring odds</span>}>
      <ul className="flex flex-col">
        {theirOrder.map((j, rank) => {
          const p = theirBringProb[j];
          const lock = fitLocks(theirLocks, them.mons.length)[j];
          const set = them.mons[j].set;
          return (
            <li
              key={j}
              className={`flex items-start gap-2 border-b py-1.5 last:border-b-0 ${
                rank === 5 && theirOrder.length > 6 ? 'border-b-gold-600/60' : 'border-ink-800/60'
              }`}
            >
              <MonSprite set={set} lookup={lookup} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span
                    className={`w-28 shrink-0 truncate font-display text-sm font-semibold tracking-wide uppercase ${
                      rank < 6 ? 'text-ink-50' : 'text-ink-500'
                    }`}
                  >
                    {nameOfTheirs(j)}
                  </span>
                  <span className="h-1.5 flex-1 bg-ink-800">
                    <span className="block h-full bg-gold-500" style={{ width: `${p * 100}%` }} />
                  </span>
                  <span className="stat-num w-9 text-right text-xs text-ink-300">{pct(p, 0)}</span>
                </div>
                {rank < 6 && (
                  <div className="truncate text-xs text-ink-500">
                    {[set.item, set.moves.filter(Boolean).join(' / ')].filter(Boolean).join(' · ')}
                  </div>
                )}
              </div>
              <LockChip
                lock={lock}
                onClick={() => {
                  const next = fitLocks(theirLocks, them.mons.length);
                  next[j] = NEXT_LOCK[lock];
                  setTheirLocks(next);
                }}
              />
            </li>
          );
        })}
      </ul>
      {theirOptions.length > 1 && (
        <div className="mt-3">
          <span className="label-caps">Most likely sheets</span>
          {theirOptions.slice(0, 3).map((o, k) => (
            <div key={k} className="mt-1 flex items-center gap-1">
              {o.bring.map((j) => (
                <MonSprite key={j} set={them.mons[j].set} lookup={lookup} size={30} />
              ))}
              <span className="stat-num ml-auto text-xs text-ink-400">{pct(o.prob ?? 0, 0)}</span>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );

  const bringPanel = (
    <Panel
      title={optionIdx === 0 ? 'Your best 6' : `Your option ${optionIdx + 1}`}
      aside={
        <span className="flex gap-3">
          <Button
            variant="ghost"
            className="px-0 text-sm"
            onClick={() => void copy(serializeTeam(chosenSets))}
          >
            {copied ? 'Copied' : 'Copy paste'}
          </Button>
          <Button variant="ghost" className="px-0 text-sm" onClick={saveAsTeam}>
            Save as team
          </Button>
        </span>
      }
    >
      <div className="flex flex-wrap items-center gap-1">
        {chosenSets.map((s, k) => (
          <MonSprite key={k} set={s} lookup={lookup} size={44} />
        ))}
      </div>

      {uncovered.length > 0 && (
        <p className="chamfer-sm mt-2 flex items-start gap-1.5 bg-warn/10 px-2 py-1.5 text-sm text-warn">
          <Icon name="alert" size={16} className="mt-0.5 shrink-0" />
          No clean answer to{' '}
          {uncovered.map((j) => `${nameOfTheirs(j)} (${pct(theirBringProb[j], 0)})`).join(', ')}
        </p>
      )}
      {itemClash.map(([item, holders]) => (
        <p key={item} className="mt-2 text-xs text-illegal">
          Item clause: {item} on {holders.join(' and ')} — change one in the team editor.
        </p>
      ))}
      {multiMega && (
        <p className="mt-2 text-xs text-ink-400">
          Brings more than one mega — only one can Mega Evolve per battle.
        </p>
      )}

      <ul className="mt-2 flex flex-col xl:grid xl:grid-cols-2 xl:gap-x-6">
        {members.map((m) => (
          <li
            key={m.index}
            className="flex items-start gap-2 border-b border-ink-800/60 py-2 last:border-b-0"
          >
            <MonSprite set={me.mons[m.index].set} lookup={lookup} />
            <div className="min-w-0 flex-1 text-xs lg:text-sm">
              <div className="font-display text-sm font-bold tracking-wide uppercase italic">
                {me.mons[m.index].name}
              </div>
              {m.beats.length > 0 && (
                <div className="text-legal">Beats {m.beats.map(nameOfTheirs).join(', ')}</div>
              )}
              {m.losesTo.length > 0 && (
                <div className="text-illegal">
                  Loses to {m.losesTo.map(nameOfTheirs).join(', ')}
                </div>
              )}
              {m.beats.length === 0 && m.losesTo.length === 0 && (
                <div className="text-ink-500">Even trades vs. their likely 6</div>
              )}
              <SetBlock
                opt={analysis.mine.optimized[m.index]}
                showChanges={optimized}
                lookup={lookup}
              />
            </div>
          </li>
        ))}
      </ul>

      {myOptions.length > 1 && (
        <div className="mt-3">
          <span className="label-caps">Alternatives</span>
          {myOptions.slice(0, 4).map((o, k) => (
            <button
              key={k}
              onClick={() => setOptionIdx(k)}
              className={`mt-1 flex w-full items-center gap-1 border px-1 py-0.5 text-left ${
                k === optionIdx
                  ? 'border-gold-600 bg-gold-950/40'
                  : 'border-transparent hover:border-ink-700'
              }`}
            >
              {o.bring.map((i) => (
                <MonSprite key={i} set={me.mons[i].set} lookup={lookup} size={30} />
              ))}
              <span className="stat-num ml-auto text-xs text-ink-400">
                {k === 0 ? 'best' : (o.score - best.score).toFixed(2)}
              </span>
            </button>
          ))}
        </div>
      )}
    </Panel>
  );

  const gridPanel = (
    <Panel
      title="Matchup grid"
      aside={<span className="label-caps">{desktop ? 'click' : 'tap'} → calc</span>}
    >
      <div className="overflow-x-auto">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th />
              {likelySix.map((j) => (
                <th key={j} className="px-0.5 pb-1 font-normal">
                  <div className="flex flex-col items-center">
                    <MonSprite set={them.mons[j].set} lookup={lookup} size={30} />
                    <span className="hidden font-display text-xs font-semibold tracking-wide uppercase lg:block">
                      {nameOfTheirs(j)}
                    </span>
                    <span className="stat-num text-[0.65rem] text-ink-400">
                      {pct(theirBringProb[j], 0)}
                    </span>
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {chosen.bring.map((i) => (
              <tr key={i}>
                <td className="pr-1">
                  <span className="flex items-center gap-2">
                    <MonSprite set={me.mons[i].set} lookup={lookup} size={30} />
                    <span className="hidden font-display text-sm font-semibold tracking-wide uppercase lg:inline">
                      {me.mons[i].name}
                    </span>
                  </span>
                </td>
                {likelySix.map((j) => {
                  const v = matrix.mine[i][j];
                  const a = matrix.audits[i][j];
                  return (
                    <td key={j} className="p-0.5">
                      <button
                        onClick={() => toCalc(i, j)}
                        title={
                          a
                            ? `${me.mons[i].name} ${a.outgoing ? `${a.outgoing.move} ${a.outgoing.maxPercent.toFixed(0)}%` : 'no damage'} · takes ${a.incoming ? `${a.incoming.maxPercent.toFixed(0)}% (${a.incoming.move})` : '—'} · ${a.speed}`
                            : 'uncalcable'
                        }
                        className={`chamfer-sm stat-num h-8 w-full text-sm font-semibold ${
                          v ? VERDICT_STYLE[v] : 'bg-ink-850 text-ink-500'
                        }`}
                      >
                        {v ? (desktop ? VERDICT_WORD[v] : VERDICT_MARK[v]) : '·'}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-ink-500">
        {desktop ? 'Each cell is a 1v1' : 'W = wins the 1v1, ~ = close, L = loses'} — best moves
        both ways and speed order ({gameMode === 'Doubles' ? 'doubles' : 'singles'} calcs).
      </p>
    </Panel>
  );

  const rosterPanel = (
    <Panel title="Your roster" aside={<span className="label-caps">lock picks</span>}>
      <ul className="flex flex-col">
        {me.mons.map((m, i) => {
          const lock = fitLocks(myLocks, me.mons.length)[i];
          const inBring = chosen.bring.includes(i);
          return (
            <li
              key={i}
              className="flex items-center gap-2 border-b border-ink-800/60 py-1 last:border-b-0"
            >
              <MonSprite set={m.set} lookup={lookup} />
              <span
                className={`flex-1 truncate font-display text-sm font-semibold tracking-wide uppercase ${
                  inBring ? 'text-ink-50' : 'text-ink-500'
                }`}
              >
                {m.name}
              </span>
              {inBring && <Icon name="check" size={16} className="text-gold-400" />}
              <LockChip
                lock={lock}
                onClick={() => {
                  const next = fitLocks(myLocks, me.mons.length);
                  next[i] = NEXT_LOCK[lock];
                  setMyLocks(next);
                }}
              />
            </li>
          );
        })}
      </ul>
    </Panel>
  );

  return (
    <div className="flex flex-col gap-3">
      {header}
      <h2 className="font-display text-2xl font-bold tracking-wide uppercase">
        {mine.name} <span className="text-ink-500">vs</span> {opponent.name}
      </h2>
      <div className="flex flex-wrap items-center gap-2">
        <span className="label-caps">Sets</span>
        <Segmented
          size="xs"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'optimized', label: 'Optimized for this matchup' },
            { value: 'ladder', label: 'Ladder standard' },
          ]}
        />
      </div>
      {progressBar}
      {skipped.length > 0 && (
        <p className="text-xs text-illegal">Not in the dex, skipped: {skipped.join(', ')}</p>
      )}

      {desktop ? (
        <div className="grid grid-cols-[20rem_minmax(0,1fr)] items-start gap-4 xl:grid-cols-[26rem_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-4">
            {theirPanel}
            {rosterPanel}
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            {gridPanel}
            {bringPanel}
          </div>
        </div>
      ) : (
        <>
          {theirPanel}
          {bringPanel}
          {gridPanel}
          {rosterPanel}
        </>
      )}

      <p className="text-xs text-ink-500">
        Every set starts from the ladder standard (generated from the learnset when a mon has no ladder
        data). Each side is then optimized against the other's likely bring: attacking moves
        re-picked from the learnset (utility, priority, speed control and situational attacks kept),
        and the spread adjusted to hit benchmarks — Speed to move before a likely foe, bulk to survive
        its best hit, offense for the next KO tier (never at the cost of the speed tier). Their bring
        odds come from scoring every 6-of-{them.mons.length} sheet against your roster; your 6 is
        scored against those odds.
        {usage
          ? ` Ladder data: ${usage.staleRegulation ? `Reg ${usage.staleRegulation.toUpperCase()} ` : ''}${usage.data.month}.`
          : ' No ladder data loaded — sets generated from learnsets.'}
      </p>
    </div>
  );
}
