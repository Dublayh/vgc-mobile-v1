/**
 * Build to beat: name the mons you keep losing to (and any you want to use),
 * get three different teams of six with a plan for each target.
 */
import { useEffect, useRef, useState } from 'react';
import { useSettings } from '../../app/settings';
import { useUI } from '../../app/store';
import { Button } from '../../app/ui/Button';
import { Segmented } from '../../app/ui/Chip';
import { spreadLabel } from '../../app/ui/format';
import { Icon } from '../../app/ui/Icon';
import { Panel } from '../../app/ui/Panel';
import { Sprite } from '../../app/ui/Sprite';
import type { DexLookup } from '../../data/dex';
import { baseSpeciesName } from '../../data/formes';
import type { UsageLookup } from '../../data/usage';
import { useNewFormes } from '../../data/useNewFormes';
import { putTeam } from '../../storage/teams';
import { VerdictGroup } from '../analysis/VerdictGroup';
import { SpeciesSearch } from '../dex/SpeciesSearch';
import { useMetaPool } from '../meta/useMetaPool';
import { buildToBeat, isAvoided, MAX_AVOIDED, MAX_LOCKED, MAX_TARGETS, type BuiltTeam, type TargetPlan } from './buildToBeat';
import { playText } from './playText';
import { legalFormes, resolveSet } from './suggestedSet';

/** Survives opening a saved team and coming back (session only). */
let last: { key: string; teams: BuiltTeam[] } | null = null;

export function BuildScreen({ lookup }: { lookup: DexLookup }) {
  const usage = useMetaPool(lookup);
  const fresh = useNewFormes(lookup, usage);
  const gameMode = useSettings((s) => s.gameMode);
  const { openBuild, buildTargets: targets, buildKeep: keep, buildAvoid: avoid } = useUI();
  const { setBuildTargets, setBuildKeep, setBuildAvoid } = useUI();
  const key = JSON.stringify([lookup.regulation.id, [...targets].sort(), [...keep].sort(), [...avoid].sort()]);
  const [teams, setTeams] = useState<BuiltTeam[] | null>(last?.key === key ? last.teams : null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState(false);
  const run = useRef(0);

  // New picks make the shown teams wrong: drop them and stop any search.
  useEffect(() => {
    setTeams(last?.key === key ? last.teams : null);
    setProgress(null);
    setError(false);
    return () => {
      run.current++;
    };
  }, [key, usage]);

  const build = async (pool: UsageLookup) => {
    const token = ++run.current;
    const cancelled = () => run.current !== token;
    setTeams(null);
    setError(false);
    setProgress(0);
    try {
      const locked = keep.flatMap((n) => resolveSet(n, lookup, pool)?.set ?? []);
      const out = await buildToBeat({ targets, locked, avoid, fresh, usage: pool, lookup, onProgress: setProgress, cancelled });
      if (!out || cancelled()) return;
      last = { key, teams: out };
      setTeams(out);
    } catch (e) {
      console.error(e);
      if (!cancelled()) setError(true);
    }
    if (!cancelled()) setProgress(null);
  };

  const megas = keep.filter((n) => lookup.getSpecies(n)?.baseSpecies).length;
  const keptBases = new Set(keep.map((n) => baseSpeciesName(n, lookup)));

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-3">
      <button onClick={() => openBuild(false)} className="label-caps self-start py-1 text-gold-400">
        ‹ Teams
      </button>
      <div>
        <h2 className="font-display text-2xl font-bold tracking-wide uppercase">Build to beat</h2>
        <p className="mt-1 text-sm text-ink-400">
          Pick the Pokémon that give you trouble and get full teams built to handle them.
        </p>
      </div>

      {gameMode === 'Singles' ? (
        <p className="border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-warn">
          This builds doubles teams only. Switch to 2v2 at the top of the screen to use it.
        </p>
      ) : usage === undefined || !fresh ? (
        <p className="label-caps">Loading usage data…</p>
      ) : usage === null ? (
        <p className="text-sm text-ink-500">This needs usage data, which couldn't be loaded.</p>
      ) : (
        <>
          <PickList
            title="Beat these"
            names={targets}
            max={MAX_TARGETS}
            placeholder="Add a Pokémon to beat…"
            onChange={setBuildTargets}
            usage={usage}
            lookup={lookup}
          />
          <PickList
            title="Use these"
            optional
            names={keep}
            max={MAX_LOCKED}
            placeholder="Add a Pokémon you want on the team…"
            onChange={setBuildKeep}
            usage={usage}
            lookup={lookup}
            // One per species, and two megas at most.
            allow={(n) =>
              !isAvoided(n, avoid, lookup) &&
              !keptBases.has(baseSpeciesName(n, lookup)) &&
              (megas < 2 || !lookup.getSpecies(n)?.baseSpecies)
            }
          />
          <PickList
            title="Don't use these"
            optional
            names={avoid}
            max={MAX_AVOIDED}
            placeholder="Add a Pokémon to leave out…"
            hint="Leaving out a Pokémon leaves out its megas too."
            onChange={setBuildAvoid}
            usage={usage}
            lookup={lookup}
            allow={(n) => !isAvoided(n, avoid, lookup) && !keep.some((k) => isAvoided(k, [n], lookup))}
          />
          <Button
            variant="primary"
            disabled={!targets.length || progress !== null}
            onClick={() => void build(usage)}
          >
            {progress !== null ? 'Building…' : 'Build teams'}
          </Button>
          {progress !== null && (
            <div className="h-1.5 bg-ink-800" role="progressbar" aria-valuenow={progress} aria-label="Building teams">
              <div className="h-full bg-gold-500" style={{ width: `${progress}%` }} />
            </div>
          )}
          {error && <p className="text-sm text-illegal">Something went wrong while building. Try again.</p>}
          {teams?.length === 0 && (
            <p className="text-sm text-warn">No full team fits these picks. Use or leave out fewer Pokémon.</p>
          )}
          {teams && teams.length > 0 && <Results key={key} teams={teams} targets={targets} usage={usage} lookup={lookup} />}
        </>
      )}
    </div>
  );
}

function PickList({
  title,
  optional,
  names,
  max,
  placeholder,
  hint,
  onChange,
  usage,
  lookup,
  allow,
}: {
  title: string;
  optional?: boolean;
  names: string[];
  max: number;
  placeholder: string;
  hint?: string;
  onChange: (names: string[]) => void;
  usage: UsageLookup;
  lookup: DexLookup;
  allow?: (name: string) => boolean;
}) {
  // The optional list starts folded: on a phone two long lists hide the button.
  const [open, setOpen] = useState(!optional || names.length > 0);
  const species = legalFormes(lookup).filter((s) => !names.includes(s.name) && (!allow || allow(s.name)));
  return (
    <Panel
      title={title}
      aside={
        <span className="label-caps">{optional && !names.length ? 'optional' : `${names.length}/${max}`}</span>
      }
    >
      {names.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {names.map((name) => (
            <button
              key={name}
              onClick={() => onChange(names.filter((n) => n !== name))}
              aria-label={`Remove ${name}`}
              className="chamfer-sm flex min-h-9 items-center gap-1.5 border border-gold-600/50 bg-gold-950 px-2 py-1 font-display text-xs font-semibold tracking-wide uppercase text-gold-300"
            >
              <Sprite spriteId={lookup.getSpecies(name)?.spriteId ?? ''} size={24} />
              {name} ✕
            </button>
          ))}
        </div>
      )}
      {!open ? (
        <button onClick={() => setOpen(true)} className="label-caps py-1 text-gold-400">
          Choose Pokémon ›
        </button>
      ) : (
        names.length < max && (
          <SpeciesSearch
            species={species}
            lookup={lookup}
            usage={usage}
            placeholder={placeholder}
            limit={30}
            showTypes={false}
            ownUsage
            spriteSize={28}
            listClass="max-h-44 overflow-y-auto"
            onPick={(s) => {
              onChange([...names, s.name]);
            }}
          />
        )
      )}
      {open && hint && <p className="mt-2 text-xs text-ink-500">{hint}</p>}
    </Panel>
  );
}

function Results({
  teams,
  targets,
  usage,
  lookup,
}: {
  teams: BuiltTeam[];
  targets: string[];
  usage: UsageLookup;
  lookup: DexLookup;
}) {
  const [index, setIndex] = useState(0);
  const openTeam = useUI((s) => s.openTeam);
  const team = teams[index];
  const guessed = team.names.filter((n) => usage.get(n)?.tournament);

  const save = async () => {
    const id = crypto.randomUUID();
    await putTeam({
      id,
      name: `${team.style} vs ${targets[0]}${targets.length > 1 ? ` +${targets.length - 1}` : ''}`,
      regulation: lookup.regulation.id,
      format: 'doubles',
      sets: structuredClone(team.sets),
    });
    openTeam(id);
  };

  return (
    <>
      <Segmented
        size="md"
        value={index}
        onChange={setIndex}
        options={teams.map((t, i) => {
          const nth = teams.slice(0, i).filter((o) => o.style === t.style).length;
          return { value: i, label: nth ? `${t.style} ${nth + 1}` : t.style };
        })}
      />
      <Panel title="The team" aside={index === 0 && <span className="label-caps text-gold-400">Best fit</span>}>
        <ul>
          {team.sets.map((set, i) => (
            <li key={team.names[i]} className="flex items-center gap-2.5 border-b border-ink-800/60 py-1.5 first:pt-0">
              <Sprite spriteId={lookup.getSpecies(team.names[i])?.spriteId ?? ''} size={40} />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="font-display text-sm font-semibold tracking-wide uppercase">{team.names[i]}</span>
                  {team.locked[i] && <span className="label-caps text-gold-400">your pick</span>}
                </span>
                <span className="block text-xs text-ink-400">
                  {[set.item, set.moves.filter(Boolean).join(' / ')].filter(Boolean).join(' · ')}
                </span>
                {team.generated[i] && (
                  <span className="block text-xs text-info">Suggested set: no ladder data for this one yet</span>
                )}
                <SpreadLine set={set} tuned={team.tuned[i]} generated={team.generated[i]} />
              </span>
            </li>
          ))}
        </ul>
        {team.roles.length > 0 && (
          <p className="mt-2 text-xs text-ink-300">
            <span className="label-caps">Brings</span> {team.roles.join(', ')}
          </p>
        )}
        <Button variant="primary" className="mt-3 w-full" onClick={() => void save()}>
          Save as team
        </Button>
      </Panel>

      {team.plans.map((p) => (
        <PlanCard key={p.name} plan={p} team={team} lookup={lookup} />
      ))}

      {team.weakTo.length > 0 && (
        <Panel title="Watch out for">
          <div className="flex flex-wrap items-center gap-1.5">
            <VerdictGroup verdict="loses" label="No easy answer" names={team.weakTo} lookup={lookup} />
          </div>
          <p className="mt-2 text-xs text-ink-500">
            Common Pokémon outside your list that nothing here beats one-on-one.
          </p>
        </Panel>
      )}

      <p className="text-xs text-ink-500">
        These are estimates, not win rates. Spread notes count the highest damage roll. Plans use their most common sets and don't account for Protect,
        switching or who the target is paired with.
        {guessed.length > 0 && ` Stat spreads for ${guessed.join(', ')} are guesses, so check them.`}
      </p>
    </>
  );
}

const MAX_GAINS = 3;
const MAX_COSTS = 2;

/** The spread, and when it was tuned: what it buys, what it costs, what it was. */
function SpreadLine({
  set,
  tuned,
  generated,
}: {
  set: BuiltTeam['sets'][number];
  tuned: BuiltTeam['tuned'][number];
  generated: boolean;
}) {
  const line = (s: Pick<typeof set, 'alignment' | 'sp'>) => `${s.alignment} · ${spreadLabel(s.sp, 'named') || '0 SP'}`;
  const list = (kind: 'gain' | 'cost', max: number) =>
    tuned?.reasons.filter((r) => r.kind === kind).slice(0, max).map((r) => r.text).join(', ');
  const costs = list('cost', MAX_COSTS);
  return (
    <span className="block text-xs">
      <span className={`stat-num ${tuned ? 'text-gold-300' : 'text-ink-400'}`}>{line(set)}</span>
      {tuned && (
        <>
          <span className="block text-legal">Tuned: {list('gain', MAX_GAINS)}</span>
          {costs && <span className="block text-warn">Costs: {costs}</span>}
          <span className="block text-ink-500">{generated ? 'Before tuning' : 'Usually'} {line(tuned.from)}</span>
        </>
      )}
    </span>
  );
}

const RATING: Record<TargetPlan['rating'], { label: string; className: string }> = {
  good: { label: 'Well covered', className: 'text-legal' },
  close: { label: 'Close', className: 'text-warn' },
  bad: { label: 'Still hard', className: 'text-illegal' },
};

function PlanCard({ plan, team, lookup }: { plan: TargetPlan; team: BuiltTeam; lookup: DexLookup }) {
  const pairOf = (pair: [number, number]) => pair.map((i) => team.names[i]) as [string, string];
  const names = (idx: number[]) => idx.map((i) => team.names[i]);
  const lead = pairOf(plan.pair);
  const lines = playText(plan.play, lead, plan.name);
  const backup = plan.backup && pairOf(plan.backup.pair);
  const rating = RATING[plan.rating];
  return (
    <Panel title={`Vs ${plan.name}`} aside={<span className={`label-caps ${rating.className}`}>{rating.label}</span>}>
      <div className="flex items-center gap-2">
        {lead.map((n) => (
          <Sprite key={n} spriteId={lookup.getSpecies(n)?.spriteId ?? ''} size={40} />
        ))}
        <span className="font-display text-sm font-semibold tracking-wide uppercase">{lead.join(' + ')}</span>
        <Sprite spriteId={lookup.getSpecies(plan.name)?.spriteId ?? ''} size={40} className="ml-auto opacity-60" />
      </div>
      <ol className="mt-1.5 flex flex-col gap-1 text-sm text-ink-200">
        {lines.map((l, i) => (
          <li key={i} className="flex gap-2">
            {plan.play.koTurn !== 1 && i < 3 && <span className="label-caps shrink-0 pt-0.5">Turn {i + 1}</span>}
            <span>{l}</span>
          </li>
        ))}
      </ol>
      {plan.generated && (
        <p className="mt-1 text-xs text-info">There is no ladder data for {plan.name}, so its set here is a guess.</p>
      )}
      {backup && plan.backup && (
        <p className="mt-2 text-xs text-ink-400">
          <span className="label-caps">Backup</span> {backup.join(' + ')}:{' '}
          {playText(plan.backup.play, backup, plan.name).join(' ')}
        </p>
      )}
      {plan.denials.map((d) => (
        <p key={d.kind} className="mt-1.5 flex items-start gap-1.5 text-xs text-ink-400">
          {!d.answers.length && <Icon name="alert" size={14} className="mt-0.5 shrink-0 text-warn" />}
          <span>
            <span className="label-caps">Its {d.via}</span>{' '}
            {d.answers.length
              ? d.answers
                  .slice(0, 2)
                  .map((a) => `${team.names[a.index]}'s ${a.answer.via}: ${a.answer.detail}`)
                  .join('; ')
              : 'nothing here stops it, so KO it early'}
          </span>
        </p>
      ))}
      {plan.beats.length + plan.losesTo.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          <VerdictGroup verdict="safe" label="Wins 1v1" names={names(plan.beats)} lookup={lookup} />
          <VerdictGroup verdict="loses" label="Loses 1v1" names={names(plan.losesTo)} lookup={lookup} />
        </div>
      )}
    </Panel>
  );
}
