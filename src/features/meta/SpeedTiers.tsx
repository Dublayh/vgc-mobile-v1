import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { useUI, type SpeedView } from '../../app/store';
import { Chip, Segmented } from '../../app/ui/Chip';
import { pct } from '../../app/ui/format';
import { Sprite } from '../../app/ui/Sprite';
import type { DexLookup, DexSpecies } from '../../data/dex';
import type { UsageLookup } from '../../data/usage';
import { SPEED_CONDITION, type FieldState } from '../../engine/autoField';
import { effectiveSpeed } from '../../engine/speed';
import type { ChampionsSet } from '../../engine/types';
import { db } from '../../storage/db';
import { SpeedCompare } from './SpeedCompare';
import {
  extremeSpeed,
  foeSpeeds,
  mySpeed,
  speedMatchups,
  teamSpeedStates,
  teamTriggers,
  type FoeMatchup,
  type FoeSpeed,
  type SpeedBoost,
  type SpeedField,
} from './speedMatchups';

interface TeamMon {
  set: ChampionsSet;
  species: DexSpecies;
}

/**
 * Meta › Speed. Opens on "what does my team move before?" against the top
 * ladder mons; the full speed ladder is the second view.
 */
export function SpeedTiers({ usage, lookup }: { usage: UsageLookup; lookup: DexLookup }) {
  const teams = useLiveQuery(() => db.teams.toArray(), []);
  const { metaTeamId, setMetaTeamId, speedView, setSpeedView } = useUI();
  const [trickRoom, setTrickRoom] = useState(false);
  const [myTailwind, setMyTailwind] = useState(false);
  const [theirTailwind, setTheirTailwind] = useState(false);
  const [state, setState] = useState<FieldState | undefined>();
  const [triggered, setTriggered] = useState<string[]>([]);

  const team = teams?.find((t) => t.id === metaTeamId) ?? teams?.[0];
  const mine = useMemo<TeamMon[]>(
    () =>
      (team?.sets ?? []).flatMap((set) => {
        const species = lookup.getSpecies(set.megaStone ?? set.species);
        return species ? [{ set, species }] : [];
      }),
    [team, lookup],
  );
  const states = useMemo(() => teamSpeedStates(mine.map((m) => m.set)), [mine]);
  const triggers = useMemo(() => teamTriggers(mine.map((m) => m.set)), [mine]);
  // A state picked for one team must not linger on another that can't set it.
  const activeState = state && states.includes(state) ? state : undefined;
  const field = useMemo<SpeedField>(
    () => ({ trickRoom, myTailwind, theirTailwind, state: activeState, triggered }),
    [trickRoom, myTailwind, theirTailwind, activeState, triggered],
  );

  if (!teams) return null;

  return (
    <div className="flex flex-col gap-3 lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-4 xl:grid-cols-[minmax(0,1fr)_26rem]">
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <Segmented<SpeedView>
            value={speedView}
            options={[
              { value: 'team', label: 'My team' },
              { value: 'ladder', label: 'Full ladder' },
            ]}
            onChange={setSpeedView}
          />
          {teams.length > 1 && (
            <select
              value={team?.id ?? ''}
              onChange={(e) => setMetaTeamId(e.target.value)}
              aria-label="Team"
              className="ml-auto max-w-44 border border-ink-700 bg-ink-850 px-2 py-1 text-sm"
            >
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Chip active={myTailwind} onClick={() => setMyTailwind((v) => !v)}>
            My Tailwind
          </Chip>
          <Chip active={theirTailwind} onClick={() => setTheirTailwind((v) => !v)}>
            Their Tailwind
          </Chip>
          <Chip active={trickRoom} onClick={() => setTrickRoom((v) => !v)}>
            Trick Room
          </Chip>
          {states.map((s) => (
            <Chip
              key={s}
              active={activeState === s}
              onClick={() => setState(activeState === s ? undefined : s)}
            >
              {s}
            </Chip>
          ))}
          {triggers.map((a) => (
            <Chip
              key={a}
              active={triggered.includes(a)}
              title={`Your ${a} mons ${SPEED_CONDITION[a]}`}
              onClick={() =>
                setTriggered((on) => (on.includes(a) ? on.filter((x) => x !== a) : [...on, a]))
              }
            >
              My {a}
            </Chip>
          ))}
        </div>

        {speedView === 'team' ? (
          <TeamMatchups mine={mine} usage={usage} lookup={lookup} field={field} />
        ) : (
          <Ladder mine={mine} usage={usage} lookup={lookup} field={field} />
        )}
      </div>

      {/* On phones it would sit below the whole ladder, so only My team shows it. */}
      <aside className={`lg:sticky lg:top-[4.5rem] lg:block ${speedView === 'ladder' ? 'hidden' : ''}`}>
        <p className="label-caps mb-2">Compare two mons</p>
        <SpeedCompare lookup={lookup} usage={usage} />
      </aside>
    </div>
  );
}

type Scope = 25 | 50;

function TeamMatchups({
  mine,
  usage,
  lookup,
  field,
}: {
  mine: TeamMon[];
  usage: UsageLookup;
  lookup: DexLookup;
  field: SpeedField;
}) {
  const [scope, setScope] = useState<Scope>(25);
  const [open, setOpen] = useState<number | null>(null);
  const foes = useMemo(() => foeSpeeds(usage.top(scope), lookup, field), [usage, scope, lookup, field]);
  const cards = useMemo(
    () =>
      mine
        .map((m, slot) => ({ ...m, slot, result: speedMatchups(m.set, foes, field) }))
        .sort((a, b) => (field.trickRoom ? 1 : -1) * (a.result.speed - b.result.speed)),
    [mine, foes, field],
  );

  if (mine.length === 0) {
    return (
      <p className="py-4 text-sm text-ink-500">
        Add Pokémon to a team to see what they outspeed. The full ladder works without one.
      </p>
    );
  }

  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="label-caps">Against the most used</span>
        <Segmented<Scope>
          value={scope}
          options={[
            { value: 25, label: 'Top 25' },
            { value: 50, label: 'Top 50' },
          ]}
          onChange={setScope}
        />
      </div>

      {cards.map(({ slot, set, species, result }) => {
        const expanded = open === slot;
        return (
          <section key={slot} className="chamfer border border-ink-800 bg-ink-900">
            <button
              onClick={() => setOpen(expanded ? null : slot)}
              aria-expanded={expanded}
              className="flex w-full flex-col gap-2 p-3 text-left hover:bg-ink-850"
            >
              <span className="flex w-full items-center gap-2.5">
                <Sprite spriteId={species.spriteId} size={40} />
                <span className="min-w-0 flex-1">
                  <span className="block font-display font-semibold tracking-wide text-gold-300 uppercase">
                    {species.name}
                  </span>
                  <span className="block text-xs text-ink-500">
                    {set.sp.spe} SP {set.alignment}
                    {set.item === 'Choice Scarf' && ' · Choice Scarf'}
                  </span>
                </span>
                <span className="stat-num text-xl text-ink-100">{result.speed}</span>
                <span className="w-3 text-center text-gold-400" aria-hidden>
                  {expanded ? '▾' : '▸'}
                </span>
              </span>
              {!expanded && (
                <>
                  <SpriteRow label="Moves before" tone="text-legal" foes={result.before} />
                  <SpriteRow label="Ties" tone="text-warn" foes={result.ties} />
                  <SpriteRow label="Moves after" tone="text-illegal" foes={result.after} />
                </>
              )}
            </button>
            {expanded && (
              <div className="flex flex-col gap-3 border-t border-ink-800 p-3">
                <FoeList
                  label="Moves after"
                  tone="text-illegal"
                  foes={result.after}
                  note={(f) => spNote(f, field)}
                />
                <FoeList label="Ties" tone="text-warn" foes={result.ties} note={(f) => spNote(f, field)} />
                <FoeList
                  label="Moves before"
                  tone="text-legal"
                  foes={result.before}
                  note={(f) =>
                    !field.trickRoom && f.maxSpeed >= result.speed ? `can reach ${f.maxSpeed}` : null
                  }
                />
              </div>
            )}
          </section>
        );
      })}

      <p className="text-xs text-ink-500">
        Each mon's most common ladder spread. Common Choice Scarf sets (underlined blue) and
        Speed abilities like Unburden or Swift Swim (gold) count separately, at their boosted speed. Tap a card for speeds and the SP needed to pass each one.
      </p>
    </>
  );
}

const spNote = (f: FoeMatchup, field: SpeedField): string | null =>
  field.trickRoom ? null : f.spNeeded === null ? 'out of reach' : `+${f.spNeeded} SP passes`;

const BOOST_TAG = { item: 'bg-info/15 text-info', ability: 'bg-gold-950 text-gold-300' };
const BOOST_LINE = { item: 'border-info', ability: 'border-gold-500' };

function BoostTag({ boost }: { boost: SpeedBoost }) {
  return (
    <span className={`chamfer-sm px-1 font-display text-[0.7rem] font-semibold uppercase ${BOOST_TAG[boost.kind]}`}>
      {boost.label} {pct(boost.share, 0)}
    </span>
  );
}

function SpriteRow({ label, tone, foes }: { label: string; tone: string; foes: FoeSpeed[] }) {
  if (foes.length === 0) return null;
  return (
    <span className="flex w-full items-start gap-2">
      <span className={`label-caps flex w-28 shrink-0 justify-between pt-1.5 whitespace-nowrap ${tone}`}>
        {label} <span className="stat-num">{foes.length}</span>
      </span>
      <span className="flex min-w-0 flex-1 flex-wrap">
        {foes.map((f) => (
          <span
            key={f.key}
            title={`${f.name}${f.boost ? ` (${[f.boost.label, f.boost.when].filter(Boolean).join(' ')})` : ''} · ${f.speed}`}
            className={`border-b-2 ${f.boost ? BOOST_LINE[f.boost.kind] : 'border-transparent'}`}
          >
            <Sprite spriteId={f.spriteId} size={28} />
          </span>
        ))}
      </span>
    </span>
  );
}

function FoeList<F extends FoeSpeed>({
  label,
  tone,
  foes,
  note,
}: {
  label: string;
  tone: string;
  foes: F[];
  note: (f: F) => string | null;
}) {
  if (foes.length === 0) return null;
  return (
    <div>
      <p className={`label-caps mb-1 ${tone}`}>
        {label} <span className="stat-num">{foes.length}</span>
      </p>
      <ul>
        {foes.map((f) => (
          <li key={f.key} className="flex items-center gap-2 border-b border-ink-800/60 py-1 last:border-0">
            <Sprite spriteId={f.spriteId} size={28} />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-x-1.5">
                <span className="font-display text-sm font-semibold tracking-wide uppercase">{f.name}</span>
                {f.boost && <BoostTag boost={f.boost} />}
              </span>
              <span className="block text-xs text-ink-500">
                {f.spread}
                {f.boost?.when && ` · ${f.boost.when}`}
              </span>
            </span>
            <span className="text-right text-xs text-ink-400">{note(f)}</span>
            <span className="stat-num w-9 text-right text-sm">{f.speed}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

type LadderMode = 'typical' | 'max' | 'min';

interface Row {
  key: string;
  name: string;
  sub: string;
  spriteId: string;
  speed: number;
  mine?: boolean;
  boost?: SpeedBoost;
}

/** Every forme on one speed ladder, my team slotted in. One row per forme (plus boosted sets). */
function Ladder({
  mine,
  usage,
  lookup,
  field,
}: {
  mine: TeamMon[];
  usage: UsageLookup;
  lookup: DexLookup;
  field: SpeedField;
}) {
  const [mode, setMode] = useState<LadderMode>('typical');
  const [query, setQuery] = useState('');

  const rows = useMemo<Row[]>(() => {
    const team = mine.map(({ set, species }, i) => ({
      key: `mine-${i}`,
      name: species.name,
      sub: `${set.sp.spe} SP ${set.alignment}`,
      spriteId: species.spriteId,
      speed: mySpeed(set, field),
      mine: true,
    }));
    const others: Row[] =
      mode === 'typical'
        ? foeSpeeds(usage.mons, lookup, field).map((f) => ({ ...f, sub: f.spread }))
        : lookup.species.map((s) => ({
            key: s.id,
            name: s.name,
            sub: '',
            spriteId: s.spriteId,
            speed: effectiveSpeed(extremeSpeed(s.baseStats, mode), { tailwind: field.theirTailwind }),
          }));
    return [...team, ...others].sort((a, b) => (field.trickRoom ? 1 : -1) * (a.speed - b.speed));
  }, [mine, usage, lookup, field, mode]);

  const q = query.trim().toLowerCase();
  const shown = q ? rows.filter((r) => r.mine || r.name.toLowerCase().includes(q)) : rows;

  return (
    <>
      <Segmented<LadderMode>
        value={mode}
        options={[
          { value: 'typical', label: 'Typical' },
          { value: 'max', label: 'Max' },
          { value: 'min', label: 'Min' },
        ]}
        onChange={setMode}
      />
      <p className="text-xs text-ink-500">
        {mode === 'typical'
          ? 'Most common ladder spread of every ranked mon.'
          : mode === 'max'
            ? 'Every forme at 32 SP with a +Spe alignment, before items and abilities.'
            : 'Every forme at 0 SP with a −Spe alignment, before items and abilities.'}
      </p>
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Filter by name… (your team always shows)"
        className="min-h-10 border border-ink-700 bg-ink-850 px-3 text-sm outline-none placeholder:text-ink-500 focus:border-gold-600"
      />
      <ul className="chamfer border border-ink-800 bg-ink-900">
        {shown.map((r) => (
          <li
            key={r.key}
            className={`flex items-center gap-2.5 border-b border-ink-800/60 px-3 py-1 ${
              r.mine ? 'bg-gold-950' : ''
            }`}
            style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 37px' }}
          >
            <Sprite spriteId={r.spriteId} size={28} />
            <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2">
              <span
                className={`font-display text-sm font-semibold tracking-wide uppercase ${
                  r.mine ? 'text-gold-300' : ''
                }`}
              >
                {r.name}
              </span>
              {r.boost && <BoostTag boost={r.boost} />}
              <span className="text-xs text-ink-500">{r.sub}</span>
            </span>
            <span className="stat-num w-9 text-right text-sm">{r.speed}</span>
          </li>
        ))}
      </ul>
    </>
  );
}
