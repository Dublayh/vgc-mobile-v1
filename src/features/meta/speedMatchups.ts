/**
 * Meta › Speed: who each of my mons moves before, ties, or moves after.
 * Speeds come from the same `speedOnField` the threat audits use, so items
 * and weather abilities count and the two tabs agree.
 */
import type { DexLookup, DexSpecies } from '../../data/dex';
import type { UsageMon } from '../../data/usage';
import {
  autoFieldOptions,
  fieldOf,
  isTerrain,
  SPEED_CONDITION,
  speedOnField,
  speedStateOf,
  type FieldState,
} from '../../engine/autoField';
import { toCalcPokemon } from '../../engine/calc';
import { computeStats } from '../../engine/stats';
import { EMPTY_SP, type ChampionsSet } from '../../engine/types';
import { usageMonToSet } from './threatSet';

/** Below this share of sets a Scarf or Speed ability isn't worth its own line. */
const BOOST_MIN = 0.1;
/** Above this share the unscarfed line is the oddity, so it is dropped. */
const SCARF_ONLY = 0.9;

export interface SpeedField {
  trickRoom?: boolean;
  myTailwind?: boolean;
  theirTailwind?: boolean;
  /** weather/terrain my team put up */
  state?: FieldState;
  /** conditional Speed abilities (Unburden…) to count as triggered on MY mons */
  triggered?: readonly string[];
}

/** One speed a meta mon is commonly seen at (Scarf and ability boosts are separate lines). */
export interface FoeSpeed {
  key: string;
  name: string;
  spriteId: string;
  speed: number;
  /** same item and field, but 32 SP and +Spe */
  maxSpeed: number;
  /** "26 SP Careful"; "est. …" for tournament mons, whose SP isn't published */
  spread: string;
  /** what makes this line faster than the mon's plain one */
  boost?: SpeedBoost;
}

export interface SpeedBoost {
  kind: 'item' | 'ability';
  label: string; // "Scarf", "Unburden"
  share: number; // of the mon's sets
  /** abilities only: when it kicks in ("in rain") */
  when?: string;
}

export interface FoeMatchup extends FoeSpeed {
  /** extra Spe SP that would move me ahead; null = out of reach (or Trick Room) */
  spNeeded: number | null;
}

export interface SpeedMatchups {
  speed: number;
  before: FoeSpeed[];
  ties: FoeMatchup[];
  after: FoeMatchup[];
}

const calcMon = (set: ChampionsSet) => toCalcPokemon(set, { formeName: set.megaStone });

export function mySpeed(set: ChampionsSet, field: SpeedField): number {
  const p = calcMon(set);
  const triggered = !!field.triggered?.includes(p.ability ?? '');
  return speedOnField(p, fieldOf(field.state), field.myTailwind, triggered);
}

/** Whether an ability's boost is still pending: not already up, nor ruled out by the field. */
function canTrigger(ability: string, state: FieldState | undefined): boolean {
  if (!SPEED_CONDITION[ability]) return false;
  const needs = speedStateOf(ability);
  // One weather and one terrain at a time: with Sand up, nobody is in rain.
  return !needs || !state || isTerrain(needs) !== isTerrain(state);
}

export function foeSpeeds(mons: UsageMon[], lookup: DexLookup, field: SpeedField): FoeSpeed[] {
  return mons.flatMap((mon) => {
    const species = lookup.getSpecies(mon.name);
    const set = usageMonToSet(mon, lookup);
    if (!species || !set) return [];
    const scarf = mon.items.find(([item]) => item === 'Choice Scarf')?.[1] ?? 0;
    const line = (over: Partial<ChampionsSet>, boost?: SpeedBoost): FoeSpeed => {
      const held = { ...set, ...over };
      const speedOf = (s: ChampionsSet) =>
        speedOnField(calcMon(s), fieldOf(field.state), field.theirTailwind, boost?.kind === 'ability');
      return {
        key: boost ? `${mon.name}-${boost.label}` : mon.name,
        name: mon.name,
        spriteId: species.spriteId,
        speed: speedOf(held),
        maxSpeed: speedOf({ ...held, sp: { ...EMPTY_SP, spe: 32 }, alignment: 'Timid' }),
        spread: `${mon.tournament ? 'est. ' : ''}${set.sp.spe} SP ${set.alignment}`,
        ...(boost ? { boost } : {}),
      };
    };
    const lines: FoeSpeed[] = [];
    const plain = { item: set.item === 'Choice Scarf' ? undefined : set.item };
    if (scarf < SCARF_ONLY) lines.push(line(plain));
    if (scarf >= BOOST_MIN) {
      lines.push(line({ item: 'Choice Scarf' }, { kind: 'item', label: 'Scarf', share: scarf }));
    }
    // A mega has one ability whatever the set lists; others go by ladder share.
    const abilities: [string, number][] = set.megaStone ? [[calcMon(set).ability ?? '', 1]] : mon.abilities;
    for (const [ability, share] of abilities) {
      if (share < BOOST_MIN || !canTrigger(ability, field.state)) continue;
      const when = SPEED_CONDITION[ability];
      lines.push(line({ ...plain, ability }, { kind: 'ability', label: ability, share, when }));
    }
    return lines;
  });
}

/** Extra Spe SP for `set` to exceed `target`, keeping its alignment and item. */
export function spToPass(set: ChampionsSet, target: number, field: SpeedField): number | null {
  for (let spe = set.sp.spe + 1; spe <= 32; spe++) {
    if (mySpeed({ ...set, sp: { ...set.sp, spe } }, field) > target) return spe - set.sp.spe;
  }
  return null;
}

/** Each group is ordered closest speed first: those are the ones a few SP change. */
export function speedMatchups(set: ChampionsSet, foes: FoeSpeed[], field: SpeedField): SpeedMatchups {
  const speed = mySpeed(set, field);
  const byGap = [...foes].sort((a, b) => Math.abs(a.speed - speed) - Math.abs(b.speed - speed));
  const withSp = (f: FoeSpeed): FoeMatchup => ({
    ...f,
    spNeeded: field.trickRoom ? null : spToPass(set, f.speed, field),
  });
  const first = (f: FoeSpeed) => (field.trickRoom ? speed < f.speed : speed > f.speed);
  return {
    speed,
    before: byGap.filter(first),
    ties: byGap.filter((f) => f.speed === speed).map(withSp),
    after: byGap.filter((f) => f.speed !== speed && !first(f)).map(withSp),
  };
}

/** Weather/terrain this team can set itself AND that speeds one of its mons up. */
export function teamSpeedStates(sets: ChampionsSet[]): FieldState[] {
  const mons = sets.map(calcMon);
  const set = new Set<FieldState>();
  for (const p of mons) {
    const { weather, terrain } = autoFieldOptions(p, p);
    if (weather) set.add(weather);
    if (terrain) set.add(terrain);
  }
  return [...set].filter((s) => mons.some((p) => speedStateOf(p.ability ?? '') === s));
}

/** Conditional Speed abilities on this team that no field toggle already covers. */
export function teamTriggers(sets: ChampionsSet[]): string[] {
  const states = teamSpeedStates(sets);
  const abilities = new Set(sets.map((s) => calcMon(s).ability ?? ''));
  return [...abilities].filter((a) => {
    const state = speedStateOf(a);
    return !!SPEED_CONDITION[a] && !(state && states.includes(state));
  });
}

/** A forme's Speed stat at an extreme: 32 SP and +Spe, or 0 SP and −Spe. */
export function extremeSpeed(baseStats: DexSpecies['baseStats'], which: 'max' | 'min'): number {
  return which === 'max'
    ? computeStats(baseStats, { ...EMPTY_SP, spe: 32 }, 'Timid').spe
    : computeStats(baseStats, { ...EMPTY_SP }, 'Brave').spe;
}

