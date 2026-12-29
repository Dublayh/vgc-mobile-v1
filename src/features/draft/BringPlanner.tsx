/**
 * Bring planner: my drafted picks vs. one opponent's. Nothing is entered by
 * hand — the pipeline (draftPipeline.ts) builds every set per matchup:
 * ladder standard → each side optimized vs. the other's likely bring →
 * re-audited → bring plan. Locks re-plan instantly; their locks also
 * re-optimize (my sets should prepare for a mon they WILL bring).
 * Around the grid: speed fields, lines to play and answers to their support
 * (gamePlan.ts); a suggested tech move can be swapped in, which re-audits
 * that mon and carries into the exports.
 */
import { useEffect, useMemo, useState } from 'react';
import { useSettings } from '../../app/settings';
import { useUI, type DraftTab } from '../../app/store';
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
import { fieldOf, isTerrain, type FieldState, type Terrain, type Weather } from '../../engine/autoField';
import type { ChampionsSet } from '../../engine/types';
import type { DraftRoster } from '../../storage/rosters';
import { putTeam } from '../../storage/teams';
import { VerdictGroup } from '../analysis/VerdictGroup';
import { VERDICT_STYLE } from '../analysis/verdictStyle';
import { useCalc } from '../calc/calcStore';
import { serializeTeam } from '../import-export/showdown';
import { explainBring, matchupMatrixNow, planBring, withMySet, type Lock, type SpeedMode } from './benchPlan';
import { analyzeDraftMatchup, type DraftAnalysis } from './draftPipeline';
import {
  allVerdicts,
  applyTech,
  megaLines,
  megaViews,
  priorityEdges,
  speedContext,
  speedLadder,
  speedModes,
  supportThreats,
  toActors,
  fieldSummaries,
  type Tech,
  type FieldMatrices,
} from './gamePlan';
import { GameLines, MODE_LABEL, STATE_LABEL, SpeedPanel, SupportPanel, type MonLabel } from './GamePlanPanels';
import { moveCaveat } from './moveTuning';
import { spriteIdOf, toPlanSide } from './planInputs';
import type { OptimizedSet } from './setOptimizer';

const NEXT_LOCK: Record<Lock, Lock> = { auto: 'in', in: 'out', out: 'auto' };
const LOCK_LABEL: Record<Lock, string> = { auto: 'Auto', in: 'In', out: 'Out' };
const VERDICT_WORD = { safe: 'Win', shaky: 'Close', loses: 'Lose' } as const;
const DRAFT_TABS: { value: DraftTab; label: string }[] = [
  { value: 'bring', label: 'Bring' },
  { value: 'lines', label: 'Game plan' },
  { value: 'speed', label: 'Speed' },
  { value: 'matchups', label: 'Matchups' },
];

type SetMode = 'optimized' | 'ladder';
type Swap = Pick<Tech, 'move' | 'replaces'>;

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
  tech,
  showChanges,
  lookup,
  maxGains = 3,
  maxCosts = 2,
}: {
  opt: OptimizedSet;
  /** a support move the user swapped in */
  tech?: Swap;
  showChanges: boolean;
  lookup: DexLookup;
  maxGains?: number;
  maxCosts?: number;
}) {
  const plain = showChanges ? opt.set : opt.base;
  const set = tech ? applyTech(plain, tech) : plain;
  const added = new Set(showChanges ? opt.movesIn : []);
  if (tech && set !== plain) added.add(tech.move);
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
  const { openDraftRoster, openTeam, openCalc, draftTab, setDraftTab } = useUI();
  const { copied, copy } = useCopy();
  const desktop = useDesktop();
  const [analysis, setAnalysis] = useState<DraftAnalysis | null>(null);
  const [running, setRunning] = useState<{ pct: number; phase: string } | null>(null);
  const [myLocks, setMyLocks] = useState<Lock[]>([]);
  const [theirLocks, setTheirLocks] = useState<Lock[]>([]);
  /** chosen sheet (its indices joined); null = the best one */
  const [selected, setSelected] = useState<string | null>(null);
  const [mode, setMode] = useState<SetMode>('optimized');
  const [speedMode, setSpeedMode] = useState<SpeedMode>('neutral');
  const [weatherPick, setWeatherPick] = useState<Weather | null>(null);
  const [terrainPick, setTerrainPick] = useState<Terrain | null>(null);
  /** unfolded rows: one of theirs, one of mine */
  const [openTheirs, setOpenTheirs] = useState<number | null>(null);
  const [openMine, setOpenMine] = useState<number | null>(null);
  const [allTheirs, setAllTheirs] = useState(false);
  const [showLocks, setShowLocks] = useState(false);
  const [showOptions, setShowOptions] = useState(false);
  const [techs, setTechs] = useState<Record<string, Swap>>({});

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
    const planned = optimized ? analysis.mine.optimized.map((o) => o.set) : analysis.mine.base;
    const theirSets = optimized ? analysis.theirs.optimized.map((o) => o.set) : analysis.theirs.base;
    if (planned.length !== myPicks.length || theirSets.length !== theirPicks.length) return null; // stale
    let matrix = optimized ? analysis.matrix : analysis.baseMatrix;
    const fields: FieldMatrices = { ...(optimized ? analysis.fields : analysis.baseFields) };
    const mySets = planned.map((set, i) => {
      const tech = techs[myPicks[i]];
      const next = tech ? applyTech(set, tech) : set;
      if (next !== set) {
        matrix = withMySet(matrix, i, next, theirSets, { gameType: gameMode });
        for (const w of Object.keys(fields) as FieldState[])
          fields[w] = withMySet(fields[w]!, i, next, theirSets, { gameType: gameMode, ...fieldOf(w) });
      }
      return next;
    });
    const me = toPlanSide(mySets, lookup, usage, fitLocks(myLocks, mySets.length));
    const them = toPlanSide(theirSets, lookup, usage, fitLocks(theirLocks, theirSets.length));
    const myActors = toActors(me, lookup, usage);
    const theirActors = toActors(them, lookup, usage);
    const speed = speedContext(myActors, theirActors, matrix, lookup, fields);
    return { me, them, matrix, myActors, theirActors, speed, ...planBring(me, them, matrix, speed) };
  }, [analysis, usage, mode, lookup, myLocks, theirLocks, techs, gameMode, myPicks, theirPicks]);

  // A re-plan starts from its best sheet; a tech swap keeps the sheet it was made for.
  useEffect(() => setSelected(null), [analysis, mode, myLocks, theirLocks]);

  const optionIdx = Math.max(0, view?.myOptions.findIndex((o) => o.bring.join() === selected) ?? 0);
  const plan = useMemo(() => {
    if (!view) return null;
    const { me, them, matrix, speed, myActors, theirActors, theirBringProb } = view;
    const bring = view.myOptions[optionIdx].bring;
    const likely = theirBringProb
      .map((p, j) => [p, j] as const)
      .sort((a, b) => b[0] - a[0])
      .slice(0, 6)
      .map(([, j]) => j);
    const fields = fieldSummaries(bring, likely, myActors, theirActors, speed);
    // A field picked for another sheet may have no setter in this one.
    const has = (s: FieldState | null) => fields.some((w) => w.state === s);
    const weather = has(weatherPick) ? weatherPick : null;
    const terrain = has(terrainPick) ? terrainPick : null;
    // Weather and terrain together: re-audited, not guessed from the two apart.
    const picked = weather ?? terrain;
    const shownMatrix =
      weather && terrain
        ? matchupMatrixNow(me.mons.map((m) => m.set), them.mons.map((m) => m.set), { gameType: gameMode, weather, terrain })
        : (speed.fields.find((w) => w.state === picked)?.matrix ?? matrix);
    const shown = picked ? { ...speed, verdicts: allVerdicts(shownMatrix) } : speed;
    return {
      fields,
      likely,
      weather,
      terrain,
      shown,
      shownMatrix,
      modes: speedModes(bring, likely, shownMatrix, shown),
      plainModes: speedModes(bring, likely, matrix, speed),
      ladderMons: {
        mine: bring.map((index) => ({ index, set: me.mons[index].set, name: me.mons[index].name })),
        theirs: likely.map((index) => ({ index, set: them.mons[index].set, name: them.mons[index].name })),
      },
      threats: supportThreats(bring, myActors, theirActors, theirBringProb, matrix, lookup, gameMode),
      lines:
        gameMode === 'Doubles'
          ? megaLines(
              megaViews({ me, mine: myActors, matrix, speed }, them, theirActors, bring, lookup, usage, gameMode),
              bring,
              theirActors,
              theirBringProb,
              lookup,
            )
          : [],
    };
  }, [view, optionIdx, lookup, usage, gameMode, weatherPick, terrainPick]);

  const header = (
    <div className="flex items-center justify-between gap-2">
      <Button variant="ghost" className="!px-0" onClick={() => openDraftRoster(null)}>
        ‹ Draft
      </Button>
      <Button variant="ghost" className="!px-0" onClick={() => openDraftRoster(opponent.id)}>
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

  if (!view || !plan || !analysis) {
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
  const chosen = myOptions[optionIdx];
  // The field picked may not exist for another sheet (no setter in it).
  const field: SpeedMode = plan.modes.some((m) => m.mode === speedMode) ? speedMode : 'neutral';
  const labels = (side: typeof me): MonLabel[] =>
    side.mons.map((m) => ({ name: m.name, spriteId: spriteIdOf(m.set, lookup) }));
  const myLabels = labels(me);
  const theirLabels = labels(them);
  const swaps = me.mons.flatMap((m, i) => {
    const tech = techs[myPicks[i]];
    return tech && m.set.moves.includes(tech.move) ? [{ pick: myPicks[i], name: m.name, tech }] : [];
  });
  const applySwap = (t: Tech) => {
    setSelected(chosen.bring.join());
    setTechs({ ...techs, [myPicks[t.index]]: { move: t.move, replaces: t.replaces } });
  };
  const undoSwap = (pick: string) => {
    setSelected(chosen.bring.join());
    setTechs(Object.fromEntries(Object.entries(techs).filter(([k]) => k !== pick)));
  };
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

  const theirLockFit = fitLocks(theirLocks, them.mons.length);
  const maybe = theirOrder.slice(6);
  const theirPanel = (
    <Panel title="Their likely 6" aside={<span className="label-caps">bring odds</span>}>
      <ul className="flex flex-col">
        {(allTheirs ? theirOrder : likelySix).map((j) => {
          const p = theirBringProb[j];
          const lock = theirLockFit[j];
          const set = them.mons[j].set;
          const isOpen = openTheirs === j;
          return (
            <li key={j}>
              <button
                onClick={() => setOpenTheirs(isOpen ? null : j)}
                aria-expanded={isOpen}
                className="flex min-h-11 w-full items-center gap-2 text-left hover:bg-ink-850"
              >
                <MonSprite set={set} lookup={lookup} />
                <span
                  className={`w-32 shrink-0 font-display text-sm leading-tight font-semibold tracking-wide uppercase ${
                    likelySix.includes(j) ? 'text-ink-50' : 'text-ink-400'
                  }`}
                >
                  {nameOfTheirs(j)}
                </span>
                <span className="h-1.5 min-w-0 flex-1 bg-ink-800">
                  <span className="block h-full bg-gold-500" style={{ width: `${p * 100}%` }} />
                </span>
                <span className="stat-num w-9 text-right text-xs text-ink-200">{pct(p, 0)}</span>
              </button>
              {isOpen && (
                <div className="pb-2.5 pl-10 text-xs text-ink-400 lg:text-sm">
                  <div>{[set.item, set.ability, set.alignment].filter(Boolean).join(' · ')}</div>
                  <div className="text-ink-300">{set.moves.filter(Boolean).join(' / ')}</div>
                  <Segmented<Lock>
                    className="mt-2"
                    value={lock}
                    options={[
                      { value: 'auto', label: 'Use the odds' },
                      { value: 'in', label: 'Will bring' },
                      { value: 'out', label: "Won't bring" },
                    ]}
                    onChange={(next) =>
                      setTheirLocks(theirLockFit.map((l, k) => (k === j ? next : l)))
                    }
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {maybe.length > 0 && (
        <button
          onClick={() => setAllTheirs(!allTheirs)}
          aria-expanded={allTheirs}
          className="mt-1 w-full py-1.5 text-left text-xs text-ink-400 hover:text-gold-300 lg:text-sm"
        >
          {allTheirs ? (
            'Show only their likely 6'
          ) : (
            <>
              Maybe:{' '}
              {maybe
                .slice(0, 3)
                .map((j) => `${nameOfTheirs(j)} ${pct(theirBringProb[j], 0)}`)
                .join(', ')}
              <span className="text-gold-400"> · all {theirOrder.length} ›</span>
            </>
          )}
        </button>
      )}
      {allTheirs && theirOptions.length > 1 && (
        <div className="mt-2">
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

  const warning = uncovered.length > 0 && (
    <p className="flex items-start gap-1.5 border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-warn">
      <Icon name="alert" size={16} className="mt-0.5 shrink-0" />
      <span>
        No clean answer to{' '}
        {uncovered.map((j) => `${nameOfTheirs(j)} (${pct(theirBringProb[j], 0)})`).join(', ')}
      </span>
    </p>
  );
  const swapNotes = swaps.map((s) => (
    <p key={s.pick} className="flex items-center gap-2 text-xs text-gold-300">
      {s.name}: {s.tech.move} {s.tech.replaces ? `over ${s.tech.replaces}` : 'added'}
      <Chip active={false} onClick={() => undoSwap(s.pick)}>
        Undo
      </Chip>
    </p>
  ));
  const setsToggle = (
    <div className="flex flex-wrap items-center gap-2">
      <span className="label-caps">Sets</span>
      <Segmented
        size={desktop ? 'xs' : 'sm'}
        value={mode}
        onChange={setMode}
        options={[
          { value: 'optimized', label: 'Optimized for this' },
          { value: 'ladder', label: 'Ladder standard' },
        ]}
      />
    </div>
  );

  const lockList = (
    <ul className="flex flex-col">
      {me.mons.map((m, i) => {
        const lock = fitLocks(myLocks, me.mons.length)[i];
        const inBring = chosen.bring.includes(i);
        return (
          <li
            key={i}
            className="flex min-h-11 items-center gap-2 border-b border-ink-800/60 py-1 last:border-b-0"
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
  );

  const bringPanel = (
    <Panel
      title={optionIdx === 0 ? 'Your best 6' : `Your option ${optionIdx + 1}`}
      aside={<span className="label-caps">{desktop ? 'click' : 'tap'} for full set</span>}
    >
      {(itemClash.length > 0 || swaps.length > 0 || multiMega) && (
        <div className="mb-2 flex flex-col gap-1.5">
          {itemClash.map(([item, holders]) => (
            <p key={item} className="text-xs text-illegal">
              Item clause: {item} on {holders.join(' and ')} — change one in the team editor.
            </p>
          ))}
          {swapNotes}
          {multiMega && (
            <p className="text-xs text-ink-400">
              Brings more than one mega — only one can Mega Evolve per battle.
            </p>
          )}
        </div>
      )}

      <ul className="flex flex-col xl:grid xl:grid-cols-2 xl:gap-x-6">
        {members.map((m) => {
          const isOpen = openMine === m.index;
          return (
            <li key={m.index} className="border-b border-ink-800/60 last:border-b-0">
              <button
                onClick={() => setOpenMine(isOpen ? null : m.index)}
                aria-expanded={isOpen}
                className="flex w-full items-center gap-2.5 py-1.5 text-left hover:bg-ink-850"
              >
                <MonSprite set={me.mons[m.index].set} lookup={lookup} size={36} />
                <span className="min-w-0 flex-1">
                  <span className="block font-display text-sm font-semibold tracking-wide uppercase">
                    {me.mons[m.index].name}
                  </span>
                  <span className="mt-0.5 flex">
                    {m.beats.length > 0 ? (
                      <VerdictGroup
                        verdict="safe"
                        label="Beats"
                        names={m.beats.map(nameOfTheirs)}
                        lookup={lookup}
                      />
                    ) : (
                      <span className="text-xs text-ink-500">
                        {m.losesTo.length ? 'No clean wins' : 'Even trades'}
                      </span>
                    )}
                  </span>
                </span>
                <span className="w-4 text-center text-gold-400" aria-hidden>
                  {isOpen ? '▾' : '›'}
                </span>
              </button>
              {isOpen && (
                <div className="pb-2.5 pl-11 text-xs lg:text-sm">
                  {m.losesTo.length > 0 && (
                    <div className="text-illegal">Loses to {m.losesTo.map(nameOfTheirs).join(', ')}</div>
                  )}
                  <SetBlock
                    opt={analysis.mine.optimized[m.index]}
                    tech={techs[myPicks[m.index]]}
                    showChanges={optimized}
                    lookup={lookup}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="primary" className="!px-3 !py-1.5" onClick={saveAsTeam}>
          Save as team
        </Button>
        <Button className="!px-3 !py-1.5" onClick={() => void copy(serializeTeam(chosenSets))}>
          {copied ? 'Copied' : 'Copy paste'}
        </Button>
        {!desktop && (
          <Button
            className="!px-3 !py-1.5"
            aria-expanded={showLocks}
            onClick={() => setShowLocks(!showLocks)}
          >
            Lock picks
          </Button>
        )}
      </div>
      {!desktop && showLocks && (
        <div className="mt-3 border-t border-ink-800 pt-2">
          <p className="text-xs text-ink-400">Tap to force a mon in or out; the rest re-plans.</p>
          {lockList}
        </div>
      )}

      {myOptions.length > 1 && (
        <button
          onClick={() => setShowOptions(!showOptions)}
          aria-expanded={showOptions}
          className="label-caps mt-2 block py-2 text-gold-400"
        >
          {showOptions ? 'Hide other sixes' : `Other sixes (${Math.min(4, myOptions.length) - 1}) ›`}
        </button>
      )}
      {showOptions &&
        myOptions.slice(0, 4).map((o, k) => (
          <button
            key={k}
            onClick={() => setSelected(o.bring.join())}
            aria-pressed={k === optionIdx}
            className={`mt-1 flex min-h-11 w-full items-center gap-1 border px-1 py-0.5 text-left ${
              k === optionIdx
                ? 'border-gold-600 bg-gold-950/40'
                : 'border-ink-800 hover:border-ink-700'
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
    </Panel>
  );

  const cells = chosen.bring.flatMap((i) => likelySix.map((j) => plan.shown.verdicts[field].mine[i][j]));
  const upNow = [
    field !== 'neutral' && MODE_LABEL[field],
    plan.weather && STATE_LABEL[plan.weather],
    plan.terrain && STATE_LABEL[plan.terrain],
  ].filter(Boolean);
  const gridPanel = (
    <Panel
      title="Matchup grid"
      aside={<span className="label-caps">{desktop ? 'click' : 'tap'} a cell for the calc</span>}
    >
      {upNow.length > 0 && (
        <p className="mb-2 flex items-center gap-2 text-xs text-gold-300">
          With {upNow.join(' and ')} up
          <Chip
            active={false}
            onClick={() => {
              setSpeedMode('neutral');
              setWeatherPick(null);
              setTerrainPick(null);
            }}
          >
            Clear
          </Chip>
        </p>
      )}
      <table className="w-full table-fixed border-collapse">
        <thead>
          <tr>
            <th className="w-10 lg:w-44" />
            {likelySix.map((j) => (
              <th key={j} className="px-0.5 pb-1 font-normal">
                <div className="flex flex-col items-center">
                  <MonSprite set={them.mons[j].set} lookup={lookup} size={32} />
                  <span className="hidden font-display text-xs font-semibold tracking-wide uppercase lg:block">
                    {nameOfTheirs(j)}
                  </span>
                  <span className="stat-num text-xs text-ink-400">{pct(theirBringProb[j], 0)}</span>
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {chosen.bring.map((i) => (
            <tr key={i}>
              <td className="pr-1">
                <span className="flex items-center gap-2" title={me.mons[i].name}>
                  <MonSprite set={me.mons[i].set} lookup={lookup} size={34} />
                  <span className="hidden font-display text-sm font-semibold tracking-wide uppercase lg:inline">
                    {me.mons[i].name}
                  </span>
                </span>
              </td>
              {likelySix.map((j) => {
                const v = plan.shown.verdicts[field].mine[i][j];
                const a = plan.shownMatrix.audits[i][j];
                return (
                  <td key={j} className="p-0.5">
                    <button
                      onClick={() => toCalc(i, j)}
                      aria-label={`${me.mons[i].name} vs ${nameOfTheirs(j)}: ${v ? VERDICT_WORD[v] : 'unknown'}`}
                      title={
                        a
                          ? `${me.mons[i].name} ${a.outgoing ? `${a.outgoing.move} ${a.outgoing.maxPercent.toFixed(0)}%` : 'no damage'} · takes ${a.incoming ? `${a.incoming.maxPercent.toFixed(0)}% (${a.incoming.move})` : '—'} · ${a.speed}`
                          : 'uncalcable'
                      }
                      className={`chamfer-sm h-11 w-full font-display text-sm font-semibold lg:h-9 ${
                        v ? VERDICT_STYLE[v] : 'bg-ink-850 text-ink-500'
                      }`}
                    >
                      {v ? VERDICT_WORD[v] : '·'}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="stat-num mt-3 flex gap-4 text-sm">
        <span className="text-legal">{cells.filter((v) => v === 'safe').length} win</span>
        <span className="text-warn">{cells.filter((v) => v === 'shaky').length} close</span>
        <span className="text-illegal">{cells.filter((v) => v === 'loses').length} lose</span>
      </p>
      <p className="mt-1.5 text-xs text-ink-500">
        Each cell is a 1v1 with the best moves both ways. Moving first (priority, then Speed) wins an
        even trade ({gameMode === 'Doubles' ? 'doubles' : 'singles'} calcs).
      </p>
    </Panel>
  );

  const rosterPanel = (
    <Panel title="Your roster" aside={<span className="label-caps">lock picks</span>}>
      {lockList}
    </Panel>
  );

  const linesPanel = plan.lines.length > 0 && (
    <GameLines
      lines={plan.lines}
      modes={plan.plainModes}
      fields={plan.fields}
      labels={(l) => labels(l.view.me)}
      theirs={theirLabels}
    />
  );
  const speedPanel = (
    <SpeedPanel
      modes={plan.modes}
      mode={field}
      onMode={setSpeedMode}
      fields={plan.fields}
      picked={[plan.weather, plan.terrain]}
      onState={(kind, s) =>
        kind === 'terrain' ? setTerrainPick(s && isTerrain(s) ? s : null) : setWeatherPick(s && !isTerrain(s) ? s : null)
      }
      ladder={speedLadder(plan.ladderMons.mine, plan.ladderMons.theirs, field, {
        weather: plan.weather ?? undefined,
        terrain: plan.terrain ?? undefined,
      })}
      priority={priorityEdges(chosen.bring, plan.likely, plan.shownMatrix, field)}
      mine={myLabels}
      theirs={theirLabels}
    />
  );
  const supportPanel = (
    <SupportPanel
      threats={plan.threats}
      modes={plan.plainModes}
      fields={plan.fields}
      mine={myLabels}
      theirs={theirLabels}
      onTech={applySwap}
    />
  );

  return (
    <div className="flex flex-col gap-3">
      {header}
      <h2 className="font-display text-2xl font-bold tracking-wide uppercase">
        {mine.name} <span className="text-ink-500">vs</span> {opponent.name}
      </h2>
      {desktop ? (
        setsToggle
      ) : (
        <div className="grid grid-cols-4 gap-1.5">
          {DRAFT_TABS.map((t) => (
            <Chip
              key={t.value}
              size="md"
              active={draftTab === t.value}
              aria-current={draftTab === t.value ? 'page' : undefined}
              onClick={() => setDraftTab(t.value)}
              className="min-h-11 !px-0 !tracking-[0.06em]"
            >
              {t.label}
            </Chip>
          ))}
        </div>
      )}
      {progressBar}
      {skipped.length > 0 && (
        <p className="text-xs text-illegal">Not in the dex, skipped: {skipped.join(', ')}</p>
      )}

      {desktop ? (
        <div className="grid grid-cols-[20rem_minmax(0,1fr)] items-start gap-4 xl:grid-cols-[26rem_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-4">
            {theirPanel}
            {speedPanel}
            {rosterPanel}
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            {warning}
            {gridPanel}
            {linesPanel}
            {supportPanel}
            {bringPanel}
          </div>
        </div>
      ) : (
        <>
          {(draftTab === 'bring' || draftTab === 'matchups') && warning}
          {draftTab === 'bring' && (
            <>
              {theirPanel}
              {bringPanel}
              {setsToggle}
            </>
          )}
          {draftTab === 'lines' && (
            <>
              {swapNotes}
              {linesPanel || (
                <p className="text-sm text-ink-400">Leads and speed control plans are for doubles.</p>
              )}
              {supportPanel}
            </>
          )}
          {draftTab === 'speed' && speedPanel}
          {draftTab === 'matchups' && gridPanel}
        </>
      )}

      <details className="text-xs text-ink-500">
        <summary className="label-caps cursor-pointer py-2">How this is worked out</summary>
        Every set starts from the ladder standard (generated from the learnset when a mon has no ladder
        data). Each side is then optimized against the other's likely bring: attacking moves
        re-picked from the learnset (utility, priority, speed control and situational attacks kept),
        and the spread adjusted to hit benchmarks — Speed to move before a likely foe, bulk to survive
        its best hit, offense for the next KO tier (never at the cost of the speed tier). Their bring
        odds come from scoring every 6-of-{them.mons.length} sheet against your roster; your 6 is
        scored against those odds. Tailwind, Trick Room, weather and terrain count for what they change in this pairing,
        less when the other side can stop the setter.
        {usage
          ? ` Ladder data: ${usage.staleRegulation ? `Reg ${usage.staleRegulation.toUpperCase()} ` : ''}${usage.data.month}.`
          : ' No ladder data loaded — sets generated from learnsets.'}
      </details>
    </div>
  );
}
