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
  speedOnField,
  speedStateOf,
  type FieldState,
} from '../../engine/autoField';
import { toCalcPokemon } from '../../engine/calc';
import { computeStats } from '../../engine/stats';
import { EMPTY_SP, type ChampionsSet } from '../../engine/types';
import { usageMonToSet } from './threatSet';

/** Below this share of sets a Choice Scarf isn't worth its own line. */
const SCARF_MIN = 0.1;
/** Above this share the unscarfed line is the oddity, so it is dropped. */
const SCARF_ONLY = 0.9;

export interface SpeedField {
  trickRoom?: boolean;
  myTailwind?: boolean;
  theirTailwind?: boolean;
  /** weather/terrain my team put up */
  state?: FieldState;
}

/** One speed a meta mon is commonly seen at (scarfed sets are a separate line). */
export interface FoeSpeed {
  key: string;
  name: string;
  spriteId: string;
  speed: number;
  /** same item and field, but 32 SP and +Spe */
  maxSpeed: number;
  /** "26 SP Careful"; "est. …" for tournament mons, whose SP isn't published */
  spread: string;
  /** share of sets holding Choice Scarf; only on the scarfed line */
  scarf?: number;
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
  return speedOnField(calcMon(set), fieldOf(field.state), field.myTailwind);
}

export function foeSpeeds(mons: UsageMon[], lookup: DexLookup, field: SpeedField): FoeSpeed[] {
  return mons.flatMap((mon) => {
    const species = lookup.getSpecies(mon.name);
    const set = usageMonToSet(mon, lookup);
    if (!species || !set) return [];
    const scarf = mon.items.find(([item]) => item === 'Choice Scarf')?.[1] ?? 0;
    const speedOf = (s: ChampionsSet) => speedOnField(calcMon(s), fieldOf(field.state), field.theirTailwind);
    const line = (item: string | undefined): FoeSpeed => {
      const held = { ...set, item };
      const scarfed = item === 'Choice Scarf';
      return {
        key: scarfed ? `${mon.name}-scarf` : mon.name,
        name: mon.name,
        spriteId: species.spriteId,
        speed: speedOf(held),
        maxSpeed: speedOf({ ...held, sp: { ...EMPTY_SP, spe: 32 }, alignment: 'Timid' }),
        spread: `${mon.tournament ? 'est. ' : ''}${set.sp.spe} SP ${set.alignment}`,
        ...(scarfed ? { scarf } : {}),
      };
    };
    const lines: FoeSpeed[] = [];
    if (scarf < SCARF_ONLY) lines.push(line(set.item === 'Choice Scarf' ? undefined : set.item));
    if (scarf >= SCARF_MIN) lines.push(line('Choice Scarf'));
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

/** A forme's Speed stat at an extreme: 32 SP and +Spe, or 0 SP and −Spe. */
export function extremeSpeed(baseStats: DexSpecies['baseStats'], which: 'max' | 'min'): number {
  return which === 'max'
    ? computeStats(baseStats, { ...EMPTY_SP, spe: 32 }, 'Timid').spe
    : computeStats(baseStats, { ...EMPTY_SP }, 'Brave').spe;
}

