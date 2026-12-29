import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState, type ReactNode } from 'react';
import { useUI, type CalcScreen } from '../../app/store';
import { AlignmentPicker } from '../../app/ui/AlignmentPicker';
import { Chip, Segmented } from '../../app/ui/Chip';
import { spreadLabel } from '../../app/ui/format';
import { Panel } from '../../app/ui/Panel';
import { SearchSelect } from '../../app/ui/SearchSelect';
import { Sprite } from '../../app/ui/Sprite';
import { TypeBadge } from '../../app/ui/TypeBadge';
import { useCopy } from '../../app/ui/useCopy';
import { useDesktop } from '../../app/ui/useDesktop';
import type { DexLookup, DexMove, DexSpecies } from '../../data/dex';
import { useUsage } from '../../data/useUsage';
import { runCalc, type DamageResult } from '../../engine/calc';
import { computeStats } from '../../engine/stats';
import { type ChampionsSet, SP_POOL, STAT_IDS, STAT_LABELS, type Team } from '../../engine/types';
import { db } from '../../storage/db';
import { SpeciesSearch } from '../dex/SpeciesSearch';
import {
  AbilityField,
  Field,
  ItemField,
  MoveRow,
  SpreadChips,
  useSetUsage,
} from '../teams/fields';
import { SPAllocator } from '../teams/SPAllocator';
import { useCalc, type BoostState, type CalcSelection, type CalcState } from './calcStore';
import { combatantsFromState } from './combatants';
import { ComboPanel } from './ComboPanel';
import { seedSelection } from './jumpToCalc';
import { MultiSweep } from './MultiSweep';
import { OptimizerPanel } from './OptimizerPanel';

/** "Flame Orb active" chip for an orb holder — on = statused (end of turn 1 on),
 *  off = turn 1, before the orb fires. Immunity is handled by the engine. */
function orbToggle(
  sel: CalcSelection | null,
  value: boolean,
  onChange: (v: boolean) => void,
): Toggle[] {
  const item = sel?.set.item;
  return item === 'Flame Orb' || item === 'Toxic Orb'
    ? [{ label: `${item} active`, value, onChange }]
    : [];
}

export function CalcView({ lookup }: { lookup: DexLookup }) {
  const teams = useLiveQuery(() => db.teams.toArray(), []);
  const calc = useCalc();
  const usage = useUsage();
  const { calcScreen, openCalc } = useUI();
  const desktop = useDesktop();
  const [showPartner, setShowPartner] = useState(calc.attacker2 !== null);
  /** phone: the side whose picker or set editor is unfolded under the cards */
  const [open, setOpen] = useState<{ role: Role; mode: 'pick' | 'edit' } | null>(null);

  if (!teams) return null;

  const pickSpecies = (sp: DexSpecies) => seedSelection(sp, usage, lookup);

  const updateSet =
    (role: Role) => (patch: Partial<ChampionsSet>) => {
      const sel = calc[role];
      if (!sel) return;
      calc.patch({
        [role]: { ...sel, set: { ...sel.set, ...patch }, edited: true },
        expandedMove: null,
      });
    };

  const attacker: Side = {
    role: 'attacker',
    title: 'Attacker',
    selected: calc.attacker,
    onPick: (sel) => calc.patch({ attacker: sel, customMove: null, expandedMove: null }),
    onUpdateSet: updateSet('attacker'),
    boosts: calc.attackerBoosts,
    onBoosts: (attackerBoosts) => calc.patch({ attackerBoosts }),
    boostStats: ['atk', 'spa'],
    toggles: [
      {
        label: 'Burned',
        value: calc.attackerBurned,
        onChange: (attackerBurned) => calc.patch({ attackerBurned }),
      },
      ...orbToggle(calc.attacker, calc.attackerOrbActive, (attackerOrbActive) =>
        calc.patch({ attackerOrbActive }),
      ),
    ],
  };
  const defender: Side = {
    role: 'defender',
    title: 'Defender',
    selected: calc.defender,
    onPick: (sel) => calc.patch({ defender: sel, expandedMove: null }),
    onUpdateSet: updateSet('defender'),
    boosts: calc.defenderBoosts,
    onBoosts: (defenderBoosts) => calc.patch({ defenderBoosts }),
    boostStats: ['def', 'spd'],
    toggles: orbToggle(calc.defender, calc.defenderOrbActive, (defenderOrbActive) =>
      calc.patch({ defenderOrbActive }),
    ),
  };
  const partner: Side = {
    role: 'attacker2',
    title: 'Partner attacker',
    selected: calc.attacker2,
    onPick: (sel) => calc.patch({ attacker2: sel }),
    onUpdateSet: updateSet('attacker2'),
    boosts: calc.attacker2Boosts,
    onBoosts: (attacker2Boosts) => calc.patch({ attacker2Boosts }),
    boostStats: ['atk', 'spa'],
    toggles: [],
  };

  // Partner/combined damage is a doubles concept.
  const doubles = calc.gameType === 'Doubles';
  const partnerOn = doubles && showPartner;
  const removePartner = () => {
    calc.patch({ attacker2: null });
    setShowPartner(false);
    setOpen(null);
  };
  const sides = partnerOn ? [attacker, defender, partner] : [attacker, defender];
  // The first empty side opens its own picker.
  const empty = sides.find((side) => !side.selected);
  const active = open ?? (empty ? { role: empty.role, mode: 'pick' as const } : null);
  const activeSide = active && sides.find((side) => side.role === active.role);
  const shared: PickContext = { teams, lookup, pickSpecies };

  const both = calc.attacker && calc.defender && { attacker: calc.attacker, defender: calc.defender };
  const damage = both && <Results {...both} lookup={lookup} />;
  const combo = both && doubles && calc.attacker2 && (
    <ComboPanel {...both} partner={calc.attacker2} lookup={lookup} />
  );
  const optimizer = both && (
    <OptimizerPanel
      {...both}
      lookup={lookup}
      onUpdateAttacker={updateSet('attacker')}
      onUpdateDefender={updateSet('defender')}
    />
  );

  return (
    <div className="flex flex-col gap-3 lg:gap-4">
      <div className="flex items-center gap-3">
        <Segmented<CalcScreen>
          size="md"
          value={calcScreen}
          options={[
            { value: 'matchup', label: 'Matchup' },
            { value: 'sweep', label: 'Who can OHKO?' },
          ]}
          onChange={openCalc}
        />
        {calcScreen === 'matchup' && (
          <Chip
            active={false}
            size="md"
            onClick={calc.swap}
            className="hidden tracking-[0.12em] lg:ml-auto lg:block"
          >
            ⇄ Swap sides
          </Chip>
        )}
      </div>

      {calcScreen === 'sweep' && <MultiSweep lookup={lookup} />}

      {calcScreen === 'matchup' &&
        (desktop ? (
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1fr)] items-start gap-4">
            <div className="flex min-w-0 flex-col gap-3">
              <PokemonPanel side={attacker} {...shared} />
              {partnerOn ? (
                <>
                  <PokemonPanel side={partner} {...shared} />
                  <button onClick={removePartner} className="label-caps self-start text-illegal">
                    ✕ Remove partner
                  </button>
                </>
              ) : (
                doubles &&
                calc.attacker && (
                  <button
                    onClick={() => setShowPartner(true)}
                    className="label-caps self-start text-gold-400"
                  >
                    + Partner attacker (combined damage)
                  </button>
                )
              )}
            </div>
            {/* The answer leads, then the field it depends on. */}
            <div className="flex min-w-0 flex-col gap-4">
              {damage ?? (
                <Panel title="Damage">
                  <p className="text-sm text-ink-400">
                    Choose an attacker and a defender to see the damage here.
                  </p>
                </Panel>
              )}
              <FieldControls title="Field" />
              {combo}
              {optimizer}
            </div>
            <div className="min-w-0">
              <PokemonPanel side={defender} {...shared} />
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2">
              {sides.map((side) => (
                <SideCard
                  key={side.role}
                  side={side}
                  lookup={lookup}
                  open={active?.role === side.role ? active.mode : null}
                  onOpen={(mode) =>
                    setOpen(
                      active?.role === side.role && active.mode === mode ? null : { role: side.role, mode },
                    )
                  }
                />
              ))}
            </div>
            {activeSide && (
              <Panel
                title={`${active!.mode === 'pick' ? 'Choose' : 'Edit'} ${activeSide.title}`}
                aside={
                  activeSide.selected && (
                    <button onClick={() => setOpen(null)} className="label-caps text-gold-400">
                      {active!.mode === 'pick' ? 'Cancel' : 'Done'}
                    </button>
                  )
                }
              >
                {active!.mode === 'pick' || !activeSide.selected ? (
                  <Picker
                    key={activeSide.role}
                    {...shared}
                    onPick={(sel) => {
                      activeSide.onPick(sel);
                      setOpen(null);
                    }}
                  />
                ) : (
                  <SetFields selected={activeSide.selected} lookup={lookup} onUpdateSet={activeSide.onUpdateSet} />
                )}
              </Panel>
            )}
            <div className="flex flex-wrap justify-center gap-2">
              <Chip active={false} size="md" onClick={calc.swap}>
                ⇅ Swap
              </Chip>
              {doubles &&
                calc.attacker &&
                (partnerOn ? (
                  <Chip active={false} size="md" onClick={removePartner}>
                    ✕ Remove partner
                  </Chip>
                ) : (
                  <Chip active={false} size="md" onClick={() => setShowPartner(true)}>
                    + Partner attacker
                  </Chip>
                ))}
            </div>
            {damage}
            {combo}
            <FieldControls
              title="Field and boosts"
              aside={damage && <span className="label-caps">updates damage above</span>}
            >
              {sides
                .filter((side) => side.selected)
                .map((side) => (
                  <div key={side.role} className="flex flex-col gap-2 border-t border-ink-800 pt-2.5">
                    <span className="label-caps">{side.title}</span>
                    <BoostControls side={side} />
                  </div>
                ))}
            </FieldControls>
            {optimizer}
          </>
        ))}
    </div>
  );
}

type Role = 'attacker' | 'defender' | 'attacker2';

/** One participant and everything that edits it. */
interface Side {
  role: Role;
  title: string;
  selected: CalcSelection | null;
  onPick: (sel: CalcSelection) => void;
  onUpdateSet: (patch: Partial<ChampionsSet>) => void;
  boosts: BoostState;
  onBoosts: (b: BoostState) => void;
  boostStats: (keyof BoostState)[];
  toggles: Toggle[];
}

interface Toggle {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
}

/** What every picker needs. */
interface PickContext {
  teams: Team[];
  lookup: DexLookup;
  pickSpecies: (sp: DexSpecies) => CalcSelection;
}

// ---------------------------------------------------------------------------

/** Desktop: one side with its picker, set editor and boosts in a column. */
function PokemonPanel({ side, ...pick }: { side: Side } & PickContext) {
  const [picking, setPicking] = useState(false);
  const { selected } = side;
  const showPicker = picking || !selected;

  return (
    <Panel
      title={side.title}
      aside={
        <button onClick={() => setPicking((v) => !v)} className="label-caps text-gold-400">
          {showPicker && selected ? 'Cancel' : selected ? 'Change' : 'Choose'}
        </button>
      }
    >
      {showPicker ? (
        <Picker
          {...pick}
          onPick={(sel) => {
            side.onPick(sel);
            setPicking(false);
          }}
        />
      ) : (
        <SelectedSummary side={side} selected={selected} lookup={pick.lookup} />
      )}
    </Panel>
  );
}

/** Phone: one side at a glance, half the screen wide. */
function SideCard({
  side,
  lookup,
  open,
  onOpen,
}: {
  side: Side;
  lookup: DexLookup;
  /** what is unfolded for this side */
  open: 'pick' | 'edit' | null;
  onOpen: (mode: 'pick' | 'edit') => void;
}) {
  const { selected } = side;
  const forme = selected && lookup.getSpecies(selected.set.megaStone ?? selected.set.species);
  const partner = side.role === 'attacker2';
  const frame = `chamfer min-w-0 border bg-ink-900 ${open ? 'border-gold-600' : 'border-ink-800'} ${
    partner ? 'col-span-2' : ''
  }`;
  if (!selected || !forme) {
    return (
      <button
        onClick={() => onOpen('pick')}
        className={`${frame} flex min-h-24 flex-col items-center justify-center gap-1 p-2.5`}
      >
        <span className="font-display text-2xl leading-none text-gold-400">+</span>
        <span className="label-caps">{side.title}</span>
      </button>
    );
  }
  const { set } = selected;
  const stats = computeStats(forme.baseStats, set.sp, set.alignment);
  // An attacker's stats are the ones its moves use.
  const uses = (category: string) =>
    set.moves.some((m) => m && lookup.getMove(m)?.category === category);
  const shown =
    side.role === 'defender'
      ? (['hp', 'def', 'spd'] as const)
      : uses('Special')
        ? uses('Physical')
          ? (['atk', 'spa', 'spe'] as const)
          : (['spa', 'spe'] as const)
        : (['atk', 'spe'] as const);
  return (
    <div className={`${frame} flex flex-col gap-1 p-2.5`}>
      <div className="flex items-center justify-between gap-1">
        <span className="label-caps">{side.title}</span>
        <button
          onClick={() => onOpen('pick')}
          aria-label={`Change ${side.title.toLowerCase()}`}
          className="label-caps -m-2 p-2 text-gold-400"
        >
          Change
        </button>
      </div>
      <div className="flex min-h-10 items-center gap-2">
        <Sprite spriteId={forme.spriteId} size={40} />
        <span className="min-w-0 font-display text-base leading-tight font-bold tracking-wide break-words uppercase italic">
          {forme.name}
        </span>
      </div>
      <div className="flex flex-wrap gap-1">
        {forme.types.map((t) => (
          <TypeBadge key={t} type={t} size="sm" />
        ))}
      </div>
      <p className="text-xs text-ink-200">
        {set.alignment}
        {set.item && ` · ${set.item}`}
      </p>
      <p className="text-xs text-ink-400">
        {shown.map((id, i) => (
          <span key={id}>
            {i > 0 && ' · '}
            <span className="stat-num">{stats[id]}</span> {STAT_LABELS[id]}
          </span>
        ))}
      </p>
      {(selected.fromTeam || selected.edited) && (
        <p className="truncate text-xs text-ink-500">
          {selected.fromTeam ? `from ${selected.sourceLabel}` : ''}
          {selected.fromTeam && selected.edited ? ' · ' : ''}
          {selected.edited ? 'edited here only' : ''}
        </p>
      )}
      <button
        onClick={() => onOpen('edit')}
        aria-expanded={open === 'edit'}
        aria-label={`Edit ${side.title.toLowerCase()} set`}
        className="label-caps -mx-2.5 mt-auto -mb-2.5 p-2.5 text-left text-gold-400"
      >
        {open === 'edit' ? 'Done' : 'Edit set ›'}
      </button>
    </div>
  );
}

/** "Change" reopens on the team picked from last. */
let lastTeamId: string | null = null;

/** Saved teams or the whole dex → a selection. */
function Picker({
  teams,
  lookup,
  pickSpecies,
  onPick,
}: PickContext & { onPick: (sel: CalcSelection) => void }) {
  const usage = useUsage();
  const filledTeams = teams.filter((t) => t.sets.length > 0);
  const [source, setSource] = useState<'teams' | 'dex'>(filledTeams.length ? 'teams' : 'dex');
  const [openTeamId, setOpenTeamId] = useState<string | null>(
    lastTeamId && filledTeams.some((t) => t.id === lastTeamId)
      ? lastTeamId
      : filledTeams.length === 1
        ? filledTeams[0].id
        : null,
  );

  return (
    <div>
      <Segmented<'teams' | 'dex'>
        className="mb-2"
        value={source}
        options={[
          { value: 'teams', label: `Teams (${filledTeams.length})` },
          { value: 'dex', label: 'Dex' },
        ]}
        onChange={setSource}
      />

      {source === 'teams' ? (
        filledTeams.length === 0 ? (
          <p className="py-2 text-sm text-ink-500">No saved sets — use Dex, or build a team.</p>
        ) : (
          <TeamPicker
            teams={filledTeams}
            lookup={lookup}
            openId={openTeamId}
            onOpen={setOpenTeamId}
            onPick={(set, team) => {
              lastTeamId = team.id;
              onPick({ set: structuredClone(set), sourceLabel: team.name, fromTeam: true });
            }}
          />
        )
      ) : (
        <SpeciesSearch
          species={lookup.species}
          lookup={lookup}
          usage={usage}
          placeholder="Search the whole dex…"
          onPick={(s) => onPick(pickSpecies(s))}
        />
      )}
    </div>
  );
}

/** Saved teams as an accordion: tap a team to expand it, then tap a mon. */
function TeamPicker({
  teams,
  lookup,
  openId,
  onOpen,
  onPick,
}: {
  teams: Team[];
  lookup: DexLookup;
  openId: string | null;
  onOpen: (id: string | null) => void;
  onPick: (set: ChampionsSet, team: Team) => void;
}) {
  return (
    <ul className="max-h-96 overflow-y-auto">
      {teams.map((team) => {
        const open = team.id === openId;
        const members = team.sets.flatMap((set, slot) => {
          const sp = lookup.getSpecies(set.megaStone ?? set.species);
          return sp ? [{ set, slot, sp }] : [];
        });
        return (
          <li key={team.id} className="border-b border-ink-800/60 last:border-0">
            <button
              onClick={() => onOpen(open ? null : team.id)}
              aria-expanded={open}
              className="flex w-full items-center gap-2 px-1 py-2 text-left hover:bg-ink-850"
            >
              <span
                className={`min-w-0 flex-1 truncate font-display text-sm font-semibold tracking-wide uppercase ${
                  open ? 'text-gold-300' : ''
                }`}
              >
                {team.name}
              </span>
              {!open && (
                <span className="flex shrink-0">
                  {members.map(({ sp, slot }) => (
                    <Sprite key={slot} spriteId={sp.spriteId} size={26} />
                  ))}
                </span>
              )}
              <span className="w-4 shrink-0 text-center text-xs text-gold-400" aria-hidden>
                {open ? '▾' : '▸'}
              </span>
            </button>
            {open && (
              <ul className="mb-2 ml-1 border-l border-gold-600/50 pl-2">
                {members.map(({ set, slot, sp }) => (
                  <li key={slot}>
                    <button
                      onClick={() => onPick(set, team)}
                      className="flex w-full items-center gap-2.5 px-1 py-1.5 text-left hover:bg-ink-850"
                    >
                      <Sprite spriteId={sp.spriteId} size={32} />
                      <span className="flex-1">
                        <span className="font-display text-sm font-semibold tracking-wide uppercase">
                          {sp.name}
                        </span>
                        <span className="block text-xs text-ink-500">
                          {set.alignment} {spreadLabel(set.sp)}
                        </span>
                      </span>
                      {set.item && <span className="text-xs text-ink-400">{set.item}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Desktop summary of a chosen mon: the set, its stats, editor and boosts. */
function SelectedSummary({
  side,
  selected,
  lookup,
}: {
  side: Side;
  selected: CalcSelection;
  lookup: DexLookup;
}) {
  const { set } = selected;
  // There is room for the editor next to the result, so it starts open.
  const [editing, setEditing] = useState(true);
  const forme = lookup.getSpecies(set.megaStone ?? set.species);
  if (!forme) return null;
  const stats = computeStats(forme.baseStats, set.sp, set.alignment);
  const spTotal = STAT_IDS.reduce((sum, s) => sum + set.sp[s], 0);

  return (
    <div>
      <div className="flex items-center gap-3">
        <Sprite spriteId={forme.spriteId} size={48} />
        <div className="min-w-0 flex-1">
          <p className="font-display text-lg font-bold tracking-wide uppercase italic">{forme.name}</p>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
            {forme.types.map((t) => (
              <TypeBadge key={t} type={t} size="sm" />
            ))}
            <span className="text-xs text-ink-400">
              {set.item ? `${set.item} · ` : ''}
              {set.alignment} · {spTotal}/{SP_POOL} SP
            </span>
          </div>
          <p className="mt-0.5 text-xs text-ink-500">
            {selected.fromTeam ? `from ${selected.sourceLabel}` : selected.sourceLabel}
            {selected.edited ? ' · edited (calc only)' : ''}
          </p>
        </div>
        <button
          onClick={() => setEditing((v) => !v)}
          className={`label-caps ${editing ? 'text-gold-300' : 'text-gold-400'}`}
        >
          {editing ? 'Done' : 'Edit set'}
        </button>
      </div>

      <p className="stat-num mt-2 text-xs text-ink-300">
        {stats.hp} HP / {stats.atk} Atk / {stats.def} Def / {stats.spa} SpA / {stats.spd} SpD /{' '}
        {stats.spe} Spe
      </p>

      <div className="mt-2">
        {editing ? (
          <SetFields selected={selected} lookup={lookup} onUpdateSet={side.onUpdateSet} />
        ) : (
          !selected.fromTeam && (
            <LadderSpreads set={set} lookup={lookup} onUpdateSet={side.onUpdateSet} />
          )
        )}
      </div>
      <div className="mt-3">
        <BoostControls side={side} />
      </div>
    </div>
  );
}

/** One-tap switch between the mon's top ladder spreads. */
function LadderSpreads({
  set,
  lookup,
  onUpdateSet,
}: {
  set: ChampionsSet;
  lookup: DexLookup;
  onUpdateSet: (patch: Partial<ChampionsSet>) => void;
}) {
  const { mon } = useSetUsage(set, lookup);
  if (!mon || mon.spreads.length === 0) return null;
  return (
    <SpreadChips
      size="xs"
      spreads={mon.spreads.slice(0, 5)}
      current={{ alignment: set.alignment, sp: set.sp }}
      onPick={(alignment, sp) => onUpdateSet({ alignment, sp })}
    />
  );
}

/** Scratch editor: spreads, alignment, SP, item and ability (never saved to the team). */
function SetFields({
  selected,
  lookup,
  onUpdateSet,
}: {
  selected: CalcSelection;
  lookup: DexLookup;
  onUpdateSet: (patch: Partial<ChampionsSet>) => void;
}) {
  const { set } = selected;
  const { itemUsage, itemOptions } = useSetUsage(set, lookup);
  const forme = lookup.getSpecies(set.megaStone ?? set.species);
  const base = lookup.getSpecies(set.species) ?? forme;
  if (!forme || !base) return null;
  return (
    <div className="flex flex-col gap-3">
      <LadderSpreads set={set} lookup={lookup} onUpdateSet={onUpdateSet} />
      <Field label="Alignment">
        <AlignmentPicker value={set.alignment} onChange={(alignment) => onUpdateSet({ alignment })} />
      </Field>
      <SPAllocator
        baseStats={forme.baseStats}
        sp={set.sp}
        alignment={set.alignment}
        onChange={(sp) => onUpdateSet({ sp })}
      />
      <Field label="Item">
        <ItemField
          set={set}
          lookup={lookup}
          itemOptions={itemOptions}
          itemUsage={itemUsage}
          onChange={(item) => onUpdateSet({ item })}
        />
      </Field>
      <Field label="Ability">
        <AbilityField set={set} base={base} forme={forme} onChange={(ability) => onUpdateSet({ ability })} />
      </Field>
    </div>
  );
}

/** Stat stage steppers plus the side's own conditions (Burned, an active orb). */
function BoostControls({ side }: { side: Side }) {
  const { boosts, onBoosts } = side;
  const step =
    'h-9 w-9 border border-ink-700 font-mono text-sm text-ink-300 hover:border-gold-600 lg:h-7 lg:w-7';
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {side.boostStats.map((stat) => (
        <div key={stat} className="flex items-center gap-1">
          <span className="label-caps w-8">{STAT_LABELS[stat]}</span>
          <button
            onClick={() => onBoosts({ ...boosts, [stat]: Math.max(-6, boosts[stat] - 1) })}
            aria-label={`Lower ${side.title.toLowerCase()} ${STAT_LABELS[stat]}`}
            className={step}
          >
            −
          </button>
          <span
            className={`stat-num w-7 text-center text-sm ${
              boosts[stat] > 0 ? 'text-gold-400' : boosts[stat] < 0 ? 'text-illegal' : 'text-ink-500'
            }`}
          >
            {boosts[stat] > 0 ? `+${boosts[stat]}` : boosts[stat]}
          </span>
          <button
            onClick={() => onBoosts({ ...boosts, [stat]: Math.min(6, boosts[stat] + 1) })}
            aria-label={`Raise ${side.title.toLowerCase()} ${STAT_LABELS[stat]}`}
            className={step}
          >
            +
          </button>
        </div>
      ))}
      {side.toggles.map((t) => (
        <Chip key={t.label} active={t.value} onClick={() => t.onChange(!t.value)}>
          {t.label}
        </Chip>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------

type Weather = CalcState['weather'];
type Terrain = CalcState['terrain'];

function FieldControls({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: ReactNode;
  /** phone: the boosts live here too, below the answer they change */
  children?: ReactNode;
}) {
  const calc = useCalc();
  const flag = (label: string, value: boolean, onChange: (v: boolean) => void) => (
    <Chip active={value} onClick={() => onChange(!value)}>
      {label}
    </Chip>
  );
  return (
    <Panel title={title} aside={aside}>
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center gap-2">
          <span className="label-caps w-16 shrink-0">Mode</span>
          <Segmented<'Doubles' | 'Singles'>
            value={calc.gameType}
            options={[
              { value: 'Doubles', label: 'Doubles' },
              { value: 'Singles', label: 'Singles' },
            ]}
            onChange={(gameType) => calc.patch({ gameType })}
          />
          {flag('Crit', calc.isCrit, (isCrit) => calc.patch({ isCrit }))}
        </div>
        <div className="flex items-start gap-2">
          <span className="label-caps w-16 shrink-0 pt-1.5">Weather</span>
          <Segmented<Weather>
            value={calc.weather}
            options={[undefined, 'Sun', 'Rain', 'Sand', 'Snow'].map((w) => ({
              value: w as Weather,
              label: w ?? 'None',
            }))}
            onChange={(weather) => calc.patch({ weather })}
          />
        </div>
        <div className="flex items-start gap-2">
          <span className="label-caps w-16 shrink-0 pt-1.5">Terrain</span>
          <Segmented<Terrain>
            value={calc.terrain}
            options={[undefined, 'Electric', 'Grassy', 'Psychic', 'Misty'].map((t) => ({
              value: t as Terrain,
              label: t ?? 'None',
            }))}
            onChange={(terrain) => calc.patch({ terrain })}
          />
        </div>
        <div className="flex items-start gap-2">
          <span className="label-caps w-16 shrink-0 pt-1.5">Sides</span>
          <div className="flex flex-wrap gap-1.5">
            {flag('Helping Hand', calc.helpingHand, (helpingHand) => calc.patch({ helpingHand }))}
            {flag('Reflect', calc.screens.reflect, (v) =>
              calc.patch({ screens: { ...calc.screens, reflect: v } }),
            )}
            {flag('Light Screen', calc.screens.lightScreen, (v) =>
              calc.patch({ screens: { ...calc.screens, lightScreen: v } }),
            )}
            {flag('Aurora Veil', calc.screens.auroraVeil, (v) =>
              calc.patch({ screens: { ...calc.screens, auroraVeil: v } }),
            )}
            {flag('Friend Guard', calc.friendGuard, (friendGuard) => calc.patch({ friendGuard }))}
          </div>
        </div>
        {children}
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------------------

function Results({
  attacker,
  defender,
  lookup,
}: {
  attacker: CalcSelection;
  defender: CalcSelection;
  lookup: DexLookup;
}) {
  const calc = useCalc();
  const { copied, copy } = useCopy(1800);

  // Any attacker can test an extra learnset move on top of its set's moves.
  const savedMoves = attacker.set.moves.filter((m): m is string => !!m);
  const moveNames = [...savedMoves];
  if (calc.customMove && !savedMoves.some((m) => m.toLowerCase() === calc.customMove!.toLowerCase())) {
    moveNames.push(calc.customMove);
  }

  const learnsetOptions = useMemo(() => {
    const base = lookup.getSpecies(attacker.set.species);
    return (base?.learnset ?? [])
      .map((id) => lookup.getMove(id))
      .filter((m): m is DexMove => !!m && m.category !== 'Status')
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [attacker.set.species, lookup]);

  const [showSweep, setShowSweep] = useState(false);

  const combatants = useMemo(
    () => combatantsFromState(calc, attacker, defender),
    [attacker, defender, calc],
  );

  const rows = useMemo(() => {
    const { field, atk, def } = combatants;
    return moveNames.map((moveName) => {
      try {
        return { moveName, result: runCalc(atk, def, moveName, field, { isCrit: calc.isCrit }) };
      } catch {
        return { moveName, result: null };
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [combatants, calc.isCrit, moveNames.join('|')]);

  /** Whole-learnset sweep: the attacker's strongest options into THIS defender. */
  const sweep = useMemo(() => {
    if (!showSweep) return [];
    const { field, atk, def } = combatants;
    return learnsetOptions
      .map((move) => {
        try {
          return { move, result: runCalc(atk, def, move.name, field, { isCrit: calc.isCrit }) };
        } catch {
          return null;
        }
      })
      .filter((x): x is { move: DexMove; result: DamageResult } => !!x && x.result.maxPercent > 0)
      .sort((a, b) => b.result.maxPercent - a.result.maxPercent)
      .slice(0, 10);
  }, [showSweep, combatants, learnsetOptions, calc.isCrit]);

  const desktop = useDesktop();
  const best = rows.reduce(
    (acc, r, i) => (r.result && r.result.maxPercent > (rows[acc]?.result?.maxPercent ?? -1) ? i : acc),
    -1,
  );

  // Desktop: one move is always open, shown large above the list.
  const heroIdx = calc.expandedMove !== null && rows[calc.expandedMove] ? calc.expandedMove : best;
  const hero = rows[heroIdx];

  // Status moves have nothing to say here: one line for all of them.
  const isStatus = (moveName: string) => lookup.getMove(moveName)?.category === 'Status';
  const status = rows.filter((r) => isStatus(r.moveName)).map((r) => r.moveName);

  return (
    <Panel
      title="Damage"
      aside={
        copied ? (
          <span className="text-xs text-legal">Copied</span>
        ) : (
          best >= 0 && <span className="label-caps lg:hidden">tap a move for the rolls</span>
        )
      }
    >
      {desktop && hero?.result && (
        <DamageHero moveName={hero.moveName} result={hero.result} onCopy={copy} />
      )}

      {rows.length === 0 ? (
        <p className="text-sm text-ink-500">Pick a move below to run the calc.</p>
      ) : (
        <div className="flex flex-col">
          {rows.map(({ moveName, result }, i) => {
            if (isStatus(moveName)) return null;
            const move = lookup.getMove(moveName);
            const expanded = !desktop && calc.expandedMove === i;
            return (
              <div key={moveName} className="border-b border-ink-800/60 last:border-0">
                <button
                  onClick={() => calc.patch({ expandedMove: expanded ? null : i })}
                  aria-pressed={desktop ? i === heroIdx : undefined}
                  aria-expanded={desktop ? undefined : expanded}
                  className={`flex w-full items-center gap-2 py-2 text-left lg:px-2 lg:hover:bg-ink-850 ${
                    desktop && i === heroIdx ? 'bg-ink-800' : ''
                  }`}
                >
                  {move && <TypeBadge type={move.type} size="sm" />}
                  <span className="flex-1 text-sm">
                    {moveName}
                    {result && result.hits > 1 && (
                      <span className="stat-num ml-1.5 text-xs text-ink-500">×{result.hits}</span>
                    )}
                  </span>
                  {result && result.maxPercent > 0 ? (
                    <>
                      <span className={`stat-num text-sm ${i === best ? 'text-gold-300' : 'text-ink-200'}`}>
                        {result.percentRange}
                      </span>
                      <span className="label-caps shrink-0 text-right text-xs">{shortKO(result.koChance)}</span>
                    </>
                  ) : (
                    <span className="text-sm text-ink-500">No damage</span>
                  )}
                </button>
                {!desktop && result && result.maxPercent > 0 && (
                  <DamageBar result={result} className="mb-2.5 h-2" />
                )}
                {expanded && result && (
                  <div className="pb-2.5 pl-1">
                    <p className="stat-num text-xs break-all text-ink-400">[{result.rolls.join(', ')}]</p>
                    <p className="mt-1.5 text-xs text-ink-300">{result.description}</p>
                    <button onClick={() => copy(result.description)} className="label-caps mt-1.5 text-gold-400">
                      Copy calc
                    </button>
                  </div>
                )}
              </div>
            );
          })}
          {status.length > 0 && (
            <p className="py-2 text-xs text-ink-500 lg:px-2">
              {status.join(status.length > 2 ? ', ' : ' and ')} {status.length > 1 ? 'deal' : 'deals'} no
              damage
            </p>
          )}
        </div>
      )}

      {learnsetOptions.length > 0 && (
        <SearchSelect<DexMove>
          value={calc.customMove ? lookup.getMove(calc.customMove) : undefined}
          placeholder={savedMoves.length ? 'Test another move…' : 'Pick a move…'}
          options={learnsetOptions}
          keyOf={(m) => m.id}
          filter={(m, q) => m.name.toLowerCase().includes(q)}
          renderValue={(m) => <MoveRow move={m} />}
          renderOption={(m) => <MoveRow move={m} />}
          onSelect={(m) => calc.patch({ customMove: m.name, expandedMove: null })}
          onClear={() => calc.patch({ customMove: null, expandedMove: null })}
        />
      )}

      {learnsetOptions.length > 0 && (
        <div className="mt-2 border-t border-ink-800 pt-2">
          <button
            onClick={() => setShowSweep((v) => !v)}
            className={`label-caps ${showSweep ? 'text-gold-300' : 'text-gold-400'}`}
          >
            {showSweep ? '▾ Top learnset moves vs this defender' : '▸ Top learnset moves vs this defender'}
          </button>
          {showSweep && (
            <ul className="mt-1.5 flex flex-col">
              {sweep.map(({ move, result }) => (
                <li key={move.id}>
                  <button
                    onClick={() => calc.patch({ customMove: move.name, expandedMove: null })}
                    className="flex w-full items-center gap-2 border-b border-ink-800/40 py-1.5 text-left last:border-0 hover:bg-ink-850"
                    title="Add to the rows above"
                  >
                    <TypeBadge type={move.type} size="sm" />
                    <span className="flex-1 text-sm">{move.name}</span>
                    <span className="stat-num text-sm text-ink-200">{result.percentRange}</span>
                    <span className="label-caps shrink-0 text-xs">{shortKO(result.koChance)}</span>
                  </button>
                </li>
              ))}
              {sweep.length === 0 && (
                <li className="py-1.5 text-xs text-ink-500">Nothing in the learnset damages this defender.</li>
              )}
            </ul>
          )}
        </div>
      )}
    </Panel>
  );
}

/** Solid = always dealt, light = depends on the roll. */
function DamageBar({ result, className }: { result: DamageResult; className: string }) {
  const min = Math.min(100, result.minPercent);
  const max = Math.min(100, result.maxPercent);
  return (
    <div className={`flex bg-ink-800 ${className}`}>
      <div className="bg-gold-500" style={{ width: `${min}%` }} />
      <div className="bg-gold-300" style={{ width: `${max - min}%` }} />
    </div>
  );
}

/** Desktop headline for the selected move: range, KO odds, damage bar, rolls. */
function DamageHero({
  moveName,
  result,
  onCopy,
}: {
  moveName: string;
  result: DamageResult;
  onCopy: (text: string) => void;
}) {
  const lethal = result.maxPercent >= 100;
  return (
    <div className="mb-3">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm text-ink-200">
          {moveName}
          {result.hits > 1 && <span className="stat-num ml-1.5 text-ink-400">×{result.hits}</span>}
        </p>
        <button onClick={() => onCopy(result.description)} className="label-caps text-gold-400">
          Copy calc
        </button>
      </div>
      <p className="stat-num mt-1 text-3xl font-semibold tracking-tight xl:text-4xl">
        {result.percentRange}
      </p>
      <p
        className={`mt-1 font-display text-lg font-semibold tracking-wide uppercase ${
          lethal ? 'text-illegal' : 'text-gold-300'
        }`}
      >
        {result.maxPercent > 0 ? result.koChance : 'No damage'}
      </p>
      <DamageBar result={result} className="mt-2 h-3" />
      <p className="stat-num mt-2 text-xs text-ink-400">{result.rolls.join(', ')}</p>
    </div>
  );
}

function shortKO(text: string): string {
  if (!text) return '';
  const m = text.match(/(guaranteed|\d+(?:\.\d+)?%) (?:chance to )?(OHKO|\d+HKO)/);
  if (!m) return text.length > 18 ? '' : text;
  return m[1] === 'guaranteed' ? m[2] : `${m[1]} ${m[2]}`;
}
