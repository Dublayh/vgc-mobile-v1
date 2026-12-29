/**
 * Multi-target OHKO sweep (Calc › Sweep): "who can OHKO Tyranitar AND Kingambit?"
 * Sweeps every regulation forme at max offensive investment against up to four
 * usage-seeded targets and ranks attackers by their WEAKEST matchup, so the
 * top of the list answers the whole core. Same engine + result list as the
 * dex "Who can OHKO this?" panel (useOhkoSweep / SweepResults).
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Button } from '../../app/ui/Button';
import { Chip, Segmented } from '../../app/ui/Chip';
import { Panel } from '../../app/ui/Panel';
import { SearchSelect } from '../../app/ui/SearchSelect';
import { Sprite } from '../../app/ui/Sprite';
import { POKEMON_TYPES, TypeBadge } from '../../app/ui/TypeBadge';
import type { DexAbility, DexItem, DexLookup, DexSpecies } from '../../data/dex';
import { useUsage } from '../../data/useUsage';
import { SweepResults } from '../analysis/SweepResults';
import {
  useOhkoSweep,
  useVerifyInCalc,
  type MatchMode,
  type SweepTarget,
} from '../analysis/useOhkoSweep';
import { SpeciesSearch } from '../dex/SpeciesSearch';
import type { FieldOptions } from '../../engine/calc';
import type { ChampionsSet } from '../../engine/types';
import { ItemField, ItemRow, SpreadChips, sweepSpreads, useSetUsage } from '../teams/fields';
import { seedSelection } from './jumpToCalc';

const MAX_TARGETS = 4;

type Weather = FieldOptions['weather'];
const WEATHERS: { value: Weather; label: string }[] = [
  { value: undefined, label: 'None' },
  { value: 'Sun', label: 'Sun' },
  { value: 'Rain', label: 'Rain' },
  { value: 'Sand', label: 'Sand' },
  { value: 'Snow', label: 'Snow' },
];

/** Usual damage items, listed first in the attacker picker. */
const COMMON_ATTACK_ITEMS = ['Life Orb', 'Choice Band', 'Choice Specs', 'Expert Belt'];

export function MultiSweep({ lookup }: { lookup: DexLookup }) {
  const usage = useUsage();
  const sweep = useOhkoSweep(lookup);
  const [weather, setWeather] = useState<Weather>(undefined);
  const verify = useVerifyInCalc(lookup, weather);

  const [targets, setTargets] = useState<SweepTarget[]>([]);
  const [matchMode, setMatchMode] = useState<MatchMode>('all');
  const [filterTypes, setFilterTypes] = useState<string[]>([]);
  const [filterAbility, setFilterAbility] = useState<DexAbility | undefined>();

  const [attackerItemOn, setAttackerItemOn] = useState(false);
  const [pickedItem, setPickedItem] = useState<DexItem | undefined>(() => lookup.getItem('Life Orb'));
  const [targetItemsOn, setTargetItemsOn] = useState(true);

  const attackerItems = useMemo(() => {
    const rank = (i: DexItem) => {
      const at = COMMON_ATTACK_ITEMS.indexOf(i.name);
      return at < 0 ? COMMON_ATTACK_ITEMS.length : at;
    };
    return lookup.items
      .filter((i) => !lookup.regulation.bannedItems.includes(i.name) && lookup.stoneFormes(i).length === 0)
      .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  }, [lookup]);
  const attackerItem = attackerItemOn ? pickedItem?.name : undefined;
  // Toggled off, targets are itemless; the picked items are kept for toggling
  // back on. Megas always hold their stone.
  const activeTargets = targetItemsOn
    ? targets
    : targets.map((t) => (t.set.megaStone || !t.set.item ? t : { ...t, set: { ...t.set, item: undefined }, edited: true }));

  const patchTarget = (id: string, patch: Partial<ChampionsSet>) => {
    setTargets(
      targets.map((t) => (t.species.id === id ? { ...t, set: { ...t.set, ...patch }, edited: true } : t)),
    );
    sweep.reset();
  };

  const addTarget = (species: DexSpecies) => {
    const { set, sourceLabel } = seedSelection(species, usage, lookup);
    setTargets([...targets, { species, set, sourceLabel }]);
    sweep.reset();
  };
  const filtered = filterTypes.length > 0 || !!filterAbility;
  const run = () =>
    sweep.run(activeTargets, {
      matchMode,
      attackerItem,
      weather,
      attackerFilter: (s) =>
        filterTypes.every((ft) => s.types.some((st) => st.toLowerCase() === ft)) &&
        (!filterAbility || s.abilities.includes(filterAbility.name)),
    });

  const targetLabel =
    targets.length === 1 ? targets[0].species.name : matchMode === 'all' ? `all ${targets.length}` : 'any of them';

  return (
    <div className="flex flex-col gap-3 lg:grid lg:grid-cols-[20rem_minmax(0,1fr)] lg:items-start lg:gap-4 xl:grid-cols-[26rem_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-3">
        <Panel
          title="Targets"
          aside={
            <span className="label-caps">
              {targets.length}/{MAX_TARGETS}
            </span>
          }
        >
          {targets.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {targets.map((t) => (
                <button
                  key={t.species.id}
                  onClick={() => {
                    setTargets(targets.filter((x) => x.species.name !== t.species.name));
                    sweep.reset();
                  }}
                  className="chamfer-sm flex items-center gap-1.5 border border-gold-600/50 bg-gold-950 px-2 py-1 font-display text-xs font-semibold tracking-wide uppercase text-gold-300"
                  title="Remove target"
                >
                  <Sprite spriteId={t.species.spriteId} size={22} />
                  {t.species.name} ✕
                </button>
              ))}
            </div>
          )}
          {targets.length < MAX_TARGETS && (
            <SpeciesSearch
              species={lookup.species.filter(
                (s) => !targets.some((t) => t.species.name === s.name),
              )}
              lookup={lookup}
              usage={usage}
              onPick={addTarget}
              placeholder="Add a target (usage-ranked)…"
              limit={30}
              showTypes={false}
              spriteSize={28}
              listClass="max-h-48 overflow-y-auto"
            />
          )}
        </Panel>

        {targets.length > 0 && (
          <Panel title={targets.length === 1 ? 'Target spread' : 'Target spreads'}>
            <div className="flex flex-col gap-3">
              {targets.map((t) => (
                <div key={t.species.id}>
                  <p className="label-caps mb-1.5">{t.species.name}</p>
                  <SpreadChips
                    named
                    size="xs"
                    spreads={sweepSpreads(usage?.get(t.species.name))}
                    current={t.set}
                    onPick={(alignment, sp) => patchTarget(t.species.id, { alignment, sp })}
                  />
                </div>
              ))}
              <p className="text-xs text-ink-500">
                Percentages are ladder usage. Max Def is Bold 32 HP / 32 Def / 2 SpD; Max SpD is
                Calm 32 HP / 2 Def / 32 SpD.
              </p>
            </div>
          </Panel>
        )}

        {targets.length > 0 && (
          <Panel title="Items & weather">
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-1.5">
                <span className="label-caps w-16">Weather</span>
                <Segmented<Weather>
                  value={weather}
                  options={WEATHERS}
                  onChange={(w) => {
                    setWeather(w);
                    sweep.reset();
                  }}
                />
              </div>
              <ItemToggle
                label="Attacker item"
                on={attackerItemOn}
                onToggle={(on) => {
                  setAttackerItemOn(on);
                  sweep.reset();
                }}
              >
                <SearchSelect<DexItem>
                  value={pickedItem}
                  placeholder="Pick an item"
                  options={attackerItems}
                  keyOf={(i) => i.id}
                  filter={(i, q) => i.name.toLowerCase().includes(q)}
                  renderValue={(i) => <ItemRow item={i} />}
                  renderOption={(i) => <ItemRow item={i} />}
                  onSelect={(i) => {
                    setPickedItem(i);
                    sweep.reset();
                  }}
                />
                <p className="mt-1 text-xs text-ink-500">
                  Held by every attacker except megas, which keep their stone.
                </p>
              </ItemToggle>
              <ItemToggle
                label={targets.length === 1 ? 'Target item' : 'Target items'}
                on={targetItemsOn}
                onToggle={(on) => {
                  setTargetItemsOn(on);
                  sweep.reset();
                }}
              >
                <div className="flex flex-col gap-1.5">
                  {targets.map((t) => (
                    <TargetItem
                      key={t.species.id}
                      target={t}
                      lookup={lookup}
                      onChange={(item) => patchTarget(t.species.id, { item })}
                    />
                  ))}
                </div>
              </ItemToggle>
            </div>
          </Panel>
        )}

        {targets.length > 0 && (
          <Panel title="Attacker filters" aside={<span className="label-caps">optional</span>}>
            <div className="flex flex-col gap-2.5">
              {targets.length > 1 && (
                <div className="flex items-center gap-1.5">
                  <span className="label-caps w-16">Must KO</span>
                  <Segmented<MatchMode>
                    value={matchMode}
                    options={[
                      { value: 'all', label: 'All targets' },
                      { value: 'any', label: 'Any target' },
                    ]}
                    onChange={(m) => {
                      setMatchMode(m);
                      sweep.reset();
                    }}
                  />
                </div>
              )}
              <div className="flex items-start gap-1.5">
                <span className="label-caps w-16 pt-1">Type</span>
                <div className="flex flex-1 flex-wrap gap-1">
                  {POKEMON_TYPES.map((pt) => (
                    <button
                      key={pt}
                      onClick={() => {
                        setFilterTypes(
                          filterTypes.includes(pt)
                            ? filterTypes.filter((x) => x !== pt)
                            : [...filterTypes, pt],
                        );
                        sweep.reset();
                      }}
                      className={filterTypes.includes(pt) ? '' : 'opacity-40'}
                    >
                      <TypeBadge type={pt} size="sm" />
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="label-caps w-16">Ability</span>
                <div className="flex-1">
                  <SearchSelect<DexAbility>
                    value={filterAbility}
                    placeholder="Any ability"
                    options={lookup.abilities}
                    keyOf={(a) => a.id}
                    filter={(a, q) => a.name.toLowerCase().includes(q)}
                    renderValue={(a) => <span>{a.name}</span>}
                    renderOption={(a) => (
                      <span className="flex flex-col">
                        <span>{a.name}</span>
                        {a.shortDesc && <span className="text-xs text-ink-500">{a.shortDesc}</span>}
                      </span>
                    )}
                    onSelect={(a) => {
                      setFilterAbility(a);
                      sweep.reset();
                    }}
                    onClear={() => {
                      setFilterAbility(undefined);
                      sweep.reset();
                    }}
                  />
                </div>
              </div>
            </div>
          </Panel>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-3">
        {targets.length === 0 && (
          <p className="hidden py-4 text-sm text-ink-400 lg:block">
            Pick up to {MAX_TARGETS} targets to find every Pokémon that can OHKO them.
          </p>
        )}
        {targets.length > 0 && sweep.rows === null && (
          <div className="flex items-center gap-3">
            <Button variant="primary" onClick={run} disabled={sweep.running}>
              {sweep.running
                ? `Sweeping… ${sweep.progress}%`
                : `Who can OHKO ${targets.length === 1 ? 'it' : targetLabel}?`}
            </Button>
            {sweep.running && (
              <div className="h-1.5 flex-1 bg-ink-800">
                <div className="h-full bg-gold-500" style={{ width: `${sweep.progress}%` }} />
              </div>
            )}
          </div>
        )}

        {sweep.rows !== null && (
          <Panel
            title={`Can OHKO ${targets.length === 1 ? targetLabel : matchMode === 'all' ? `all ${targets.length} targets` : 'at least one target'}`}
            aside={
              <span className="stat-num text-xs text-illegal">
                {sweep.rows.filter((r) => r.score >= 100).length} can
              </span>
            }
          >
            <SweepResults
              rows={sweep.rows}
              targets={activeTargets}
              attackerItem={attackerItem}
              weather={weather}
              targetItems={targetItemsOn}
              matchMode={matchMode}
              gameMode={sweep.gameMode}
              filtered={filtered}
              onVerify={(row, idx, option) => verify(row, activeTargets[idx], idx, option)}
            />
          </Panel>
        )}
      </div>
    </div>
  );
}

function ItemToggle({
  label,
  on,
  onToggle,
  children,
}: {
  label: string;
  on: boolean;
  onToggle: (on: boolean) => void;
  /** pickers, shown while on */
  children: ReactNode;
}) {
  return (
    <div>
      <div className="flex items-center justify-between">
        <span className="label-caps">{label}</span>
        <Chip active={on} aria-pressed={on} aria-label={label} onClick={() => onToggle(!on)}>
          {on ? 'On' : 'Off'}
        </Chip>
      </div>
      {on && <div className="mt-1.5">{children}</div>}
    </div>
  );
}

/** One target's item: starts as its top ladder item, options usage-ranked. */
function TargetItem({
  target,
  lookup,
  onChange,
}: {
  target: SweepTarget;
  lookup: DexLookup;
  onChange: (item: string | undefined) => void;
}) {
  const { itemOptions, itemUsage } = useSetUsage(target.set, lookup);
  return (
    <div className="flex items-center gap-1.5">
      <Sprite spriteId={target.species.spriteId} size={28} />
      <div className="flex-1">
        <ItemField
          set={target.set}
          lookup={lookup}
          itemOptions={itemOptions}
          itemUsage={itemUsage}
          onChange={onChange}
        />
      </div>
    </div>
  );
}
