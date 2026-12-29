/**
 * Team preview helper: tap in the six on the opponent's preview screen, get
 * the four to bring and who leads. Built for a running clock: the answer sits
 * right under their team and appears from the fourth mon on.
 */
import { useEffect, useMemo, useState } from 'react';
import { useSettings } from '../../app/settings';
import { useUI } from '../../app/store';
import { Chip, Segmented } from '../../app/ui/Chip';
import { pct } from '../../app/ui/format';
import { Icon } from '../../app/ui/Icon';
import { Panel } from '../../app/ui/Panel';
import { Sprite } from '../../app/ui/Sprite';
import { useDesktop } from '../../app/ui/useDesktop';
import type { DexLookup } from '../../data/dex';
import { baseSpeciesName } from '../../data/formes';
import type { Team } from '../../engine/types';
import { VerdictGroup } from '../analysis/VerdictGroup';
import { SpeciesSearch } from '../dex/SpeciesSearch';
import { explainBring, type SpeedMode } from '../draft/benchPlan';
import { fieldSummaries, priorityEdges, speedLadder, speedModes, supportThreats } from '../draft/gamePlan';
import { LineCard, lineTitle, MegaNote, SpeedOrder, SupportPanel, type MonLabel } from '../draft/GamePlanPanels';
import { spriteIdOf } from '../draft/planInputs';
import { useMetaPool } from '../meta/useMetaPool';
import { formesOf, likelyForme, pickSize, planPreview, type PreviewPlan } from './previewPlan';

export function PreviewScreen({ team, lookup }: { team: Team; lookup: DexLookup }) {
  const usage = useMetaPool(lookup);
  const gameMode = useSettings((s) => s.gameMode);
  const { openPreview, previewFoes: foes, setPreviewFoes: setFoes } = useUI();
  const [selected, setSelected] = useState<string | null>(null);
  const [plan, setPlan] = useState<PreviewPlan | null>(null);
  const desktop = useDesktop();
  const size = pickSize(gameMode);
  const ready = foes.length >= size && team.sets.length >= size;

  const key = JSON.stringify([team.sets, foes, gameMode]);
  useEffect(() => {
    setPlan(null);
    if (!ready || usage === undefined) return;
    let cancelled = false;
    void planPreview({
      mySets: team.sets,
      foes,
      lookup,
      usage,
      gameType: gameMode,
      cancelled: () => cancelled,
    }).then((p) => {
      if (!cancelled) setPlan(p);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, usage, lookup]);

  const taken = new Set(foes.map((f) => baseSpeciesName(f, lookup)));
  const options = lookup.roster.filter((s) => !taken.has(s.name));
  const selectedBase = selected && lookup.getSpecies(baseSpeciesName(selected, lookup));
  const formes = selectedBase ? formesOf(selectedBase, lookup) : [];

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-3">
      <div className="flex items-center justify-between">
        <button onClick={() => openPreview(false)} className="label-caps py-1 text-gold-400">
          ‹ {team.name}
        </button>
        {foes.length > 0 && (
          <button
            onClick={() => {
              setFoes([]);
              setSelected(null);
            }}
            className="label-caps py-1 text-gold-400"
          >
            New opponent
          </button>
        )}
      </div>
      <h2 className="font-display text-2xl font-bold tracking-wide uppercase">Team preview</h2>

      <Panel title="Their team" aside={<span className="label-caps">{foes.length}/6</span>}>
        <div className="grid grid-cols-6 gap-1.5">
          {Array.from({ length: 6 }, (_, i) => {
            const sp = foes[i] ? lookup.getSpecies(foes[i]) : undefined;
            return sp ? (
              <button
                key={i}
                onClick={() => setSelected(selected === sp.name ? null : sp.name)}
                aria-pressed={selected === sp.name}
                aria-label={sp.name}
                className={`flex min-h-16 flex-col items-center justify-center border ${
                  selected === sp.name ? 'border-gold-600 bg-gold-950/40' : 'border-ink-700 bg-ink-850'
                }`}
              >
                <Sprite spriteId={sp.spriteId} size={40} />
                {sp.baseSpecies && (
                  <span className="font-display text-xs leading-tight font-semibold text-gold-300">
                    {megaLabel(sp.name)}
                  </span>
                )}
              </button>
            ) : (
              <span
                key={i}
                className="stat-num flex min-h-16 items-center justify-center border border-dashed border-ink-700 text-ink-500"
              >
                {i + 1}
              </span>
            );
          })}
        </div>

        {selected && foes.includes(selected) && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {formes.length > 1 &&
              formes.map((f) => (
                <Chip
                  key={f}
                  size="md"
                  active={f === selected}
                  onClick={() => {
                    setFoes(foes.map((x) => (x === selected ? f : x)));
                    setSelected(f);
                  }}
                >
                  {lookup.getSpecies(f)?.baseSpecies ? megaLabel(f) : 'No mega'}
                </Chip>
              ))}
            <Chip
              size="md"
              active={false}
              className="ml-auto"
              onClick={() => {
                setFoes(foes.filter((x) => x !== selected));
                setSelected(null);
              }}
            >
              ✕ Remove {selectedBase ? selectedBase.name : selected}
            </Chip>
          </div>
        )}

        {usage === undefined ? (
          // The usual mega is only known once the usage data is in.
          <p className="label-caps mt-2">Loading usage data…</p>
        ) : foes.length < 6 ? (
          <div className="mt-2">
            <SpeciesSearch
              species={options}
              lookup={lookup}
              usage={usage}
              placeholder="Type or tap their Pokémon…"
              limit={30}
              autoFocus={desktop} // on a phone the keyboard would cover the list
              showTypes={false}
              listClass="max-h-52 overflow-y-auto"
              onPick={(s) => {
                setFoes([...foes, likelyForme(s, usage, lookup)]);
                setSelected(null);
              }}
            />
          </div>
        ) : (
          <p className="mt-2 text-xs text-ink-400">
            Preview hides megas, so the usual one is assumed. Tap a mon to change it.
          </p>
        )}
      </Panel>

      {team.sets.length < size ? (
        <p className="text-sm text-warn">
          Your team needs at least {size} Pokémon for this ({team.sets.length} so far).
        </p>
      ) : !ready ? (
        <p className="text-sm text-ink-400">Add {size - foes.length} more to see what to bring.</p>
      ) : (
        !plan && <p className="label-caps">Working it out…</p>
      )}
      {plan && <Result plan={plan} lookup={lookup} usageMode={gameMode} complete={foes.length === 6} />}
    </div>
  );
}

const megaLabel = (name: string) => name.match(/-(Mega(?:-[XYZ])?)$/)?.[1].replace('-', ' ') ?? 'Mega';

function Result({
  plan,
  lookup,
  usageMode,
  complete,
}: {
  plan: PreviewPlan;
  lookup: DexLookup;
  usageMode: 'Doubles' | 'Singles';
  /** all six of theirs are in */
  complete: boolean;
}) {
  const { them, theirs, theirProb, lines, trio } = plan;
  const [lineIdx, setLineIdx] = useState(0);
  const [showSpeed, setShowSpeed] = useState(false);
  const line = lines[lineIdx];
  const { me, mine, matrix, speed } = line?.view ?? trio!.view;
  const four = line ? [...line.leads, ...line.back] : trio!.picks;
  const mode: SpeedMode = line?.mode ?? 'neutral';

  const labels = (side: typeof me): MonLabel[] =>
    side.mons.map((m) => ({ name: m.name, spriteId: spriteIdOf(m.set, lookup) }));
  const myLabels = labels(me);
  const theirLabels = labels(them);
  const order = theirProb.map((_, j) => j).sort((a, b) => theirProb[b] - theirProb[a]);

  // Verdicts with the chosen plan running (Tailwind up, sun up…).
  const state = line?.state && speed.fields.find((f) => f.state === line.state);
  const verdicts = (state || speed).verdicts[mode];
  const shown = useMemo(
    () => ({ mine: verdicts.mine, theirs: verdicts.theirs, audits: (state || { matrix }).matrix.audits }),
    [verdicts, state, matrix],
  );
  const { members, uncovered } = explainBring(four, shown, theirProb, 0.4);
  const threats = supportThreats(four, mine, theirs, theirProb, matrix, lookup, usageMode);
  const modes = speedModes(four, order, matrix, speed);
  const fields = fieldSummaries(four, order, mine, theirs, speed);
  const bench = me.mons.map((_, i) => i).filter((i) => !four.includes(i));
  const pack = (of: PreviewPlan['them'], idx: number[]) =>
    idx.map((index) => ({ index, set: of.mons[index].set, name: of.mons[index].name }));

  const detail = (
    <ul className="mt-3 flex flex-col border-t border-ink-800 pt-1">
      {members.map((m) => (
        <li key={m.index} className="flex items-center gap-2 border-b border-ink-800/60 py-1.5 last:border-b-0">
          <span className="w-24 shrink-0 font-display text-sm leading-tight font-semibold tracking-wide uppercase">
            {me.mons[m.index].name}
          </span>
          <span className="flex min-w-0 flex-wrap gap-1.5">
            <VerdictGroup verdict="safe" label="Beats" names={m.beats.map((j) => them.mons[j].name)} lookup={lookup} />
            <VerdictGroup verdict="loses" label="Loses" names={m.losesTo.map((j) => them.mons[j].name)} lookup={lookup} />
            {m.beats.length + m.losesTo.length === 0 && <span className="text-xs text-ink-500">Even trades</span>}
          </span>
        </li>
      ))}
    </ul>
  );

  return (
    <>
      {lines.length > 1 && (
        <Segmented
          size="md"
          value={lineIdx}
          onChange={setLineIdx}
          options={lines.map((l, i) => ({ value: i, label: lineTitle(l) }))}
        />
      )}
      {line ? (
        <LineCard
          key={lineIdx}
          line={line}
          best={lineIdx === 0}
          modes={modes}
          fields={fields}
          mine={myLabels}
          theirs={theirLabels}
          bench={bench}
        >
          {detail}
        </LineCard>
      ) : (
        <Panel title="Bring these 3" aside={<span className="label-caps">lead first</span>}>
          <div className="flex gap-4">
            {four.map((i, k) => (
              <span key={i} className="flex flex-col items-center">
                <Sprite spriteId={myLabels[i].spriteId ?? ''} size={48} />
                <span className="font-display text-xs font-semibold uppercase">{myLabels[i].name}</span>
                {k === 0 && <span className="label-caps text-gold-400">Lead</span>}
              </span>
            ))}
          </div>
          <MegaNote view={trio!.view} picks={four} />
          {detail}
        </Panel>
      )}
      {uncovered.length > 0 && (
        <p className="flex items-start gap-1.5 border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-warn">
          <Icon name="alert" size={16} className="mt-0.5 shrink-0" />
          <span>
            Double up on {uncovered.map((j) => them.mons[j].name).join(', ')}: nothing you bring wins that
            one-on-one.
          </span>
        </p>
      )}

      <Panel title={complete ? `Their likely ${pickSize(usageMode)}` : 'Their usual sets'}
        aside={complete && <span className="label-caps">estimate</span>}>
        <ul>
          {order.map((j) => {
            const { set, name } = them.mons[j];
            return (
              <li key={j} className="flex items-center gap-2 border-b border-ink-800/60 py-1.5 last:border-b-0">
                <Sprite spriteId={theirLabels[j].spriteId ?? ''} size={32} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-display text-sm font-semibold tracking-wide uppercase">{name}</span>
                    {complete && (
                      <span className="stat-num text-xs text-ink-200">{pct(theirProb[j], 0)}</span>
                    )}
                  </span>
                  <span className="block text-xs text-ink-400">
                    {[set.item, set.moves.filter(Boolean).join(' / ')].filter(Boolean).join(' · ')}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
        <p className="mt-2 text-xs text-ink-500">
          Sets are the most common ones, not theirs.{' '}
          {complete
            ? 'The odds come from the matchups and what is played, not from recorded games.'
            : 'Add the rest of their team to see which ones they are likely to bring.'}
        </p>
      </Panel>

      {complete && (
        <SupportPanel
          title="Watch for"
          threats={threats}
          modes={modes}
          fields={fields}
          mine={myLabels}
          theirs={theirLabels}
        />
      )}

      <button
        onClick={() => setShowSpeed(!showSpeed)}
        aria-expanded={showSpeed}
        className="label-caps self-start py-2 text-gold-400"
      >
        {showSpeed ? 'Hide who moves first' : 'Who moves first ›'}
      </button>
      {showSpeed && (
        <SpeedOrder
          mode={mode}
          ladder={speedLadder(pack(me, four), pack(them, order), mode)}
          priority={priorityEdges(four, order, shown, mode)}
          mine={myLabels}
          theirs={theirLabels}
        />
      )}
    </>
  );
}
