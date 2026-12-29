/**
 * The field two sets bring by themselves: weather/terrain from their abilities
 * and what it does to their Speed. For 1v1 audits, where nobody sets a field
 * by hand; the Matchup calc and the OHKO sweep have explicit controls instead.
 */
import type { Pokemon } from '@smogon/calc';
import { buildField, type FieldOptions } from './calc';
import { isGrounded } from './championsRules';
import { effectiveSpeed } from './speed';

const WEATHER: Record<string, FieldOptions['weather']> = {
  Drought: 'Sun',
  Drizzle: 'Rain',
  'Sand Stream': 'Sand',
  'Snow Warning': 'Snow',
};
const TERRAIN: Record<string, FieldOptions['terrain']> = {
  'Electric Surge': 'Electric',
  'Grassy Surge': 'Grassy',
  'Psychic Surge': 'Psychic',
  'Misty Surge': 'Misty',
};

export type Weather = NonNullable<FieldOptions['weather']>;
export type Terrain = NonNullable<FieldOptions['terrain']>;
/** Weather or terrain, for code that treats "what a team can put up" alike. */
export type FieldState = Weather | Terrain;

const TERRAINS = new Set<string | undefined>(Object.values(TERRAIN));
export const isTerrain = (s: FieldState): s is Terrain => TERRAINS.has(s);
/** What a teammate set, as audit options. */
export const fieldOf = (s: FieldState | undefined): { weather?: Weather; terrain?: Terrain } =>
  !s ? {} : isTerrain(s) ? { terrain: s } : { weather: s };

/** The weather or terrain whose Speed ability (Swift Swim, Surge Surfer…) this is, if any. */
export const speedStateOf = (ability: string): FieldState | undefined =>
  ability === 'Surge Surfer' ? 'Electric' : SPEED_WEATHER[ability];

/** Single-target on its own, hits both foes from a grounded user on Psychic Terrain. */
export const hitsBothFoes = (move: { name: string; target?: string }, user: Pokemon, terrain?: Terrain): boolean =>
  /^allAdjacent/.test(move.target ?? '') || (move.name === 'Expanding Force' && terrain === 'Psychic' && isGrounded(user));

/**
 * With two setters the slower one's activates last and stays. `weather`
 * and `terrain` override both: a teammate set it.
 */
export function autoFieldOptions(
  a: Pokemon,
  b: Pokemon,
  weather?: Weather,
  terrain?: Terrain,
): Pick<FieldOptions, 'weather' | 'terrain'> {
  const [slow, fast] = a.rawStats.spe <= b.rawStats.spe ? [a, b] : [b, a];
  const from = <T>(table: Record<string, T>) => table[slow.ability ?? ''] ?? table[fast.ability ?? ''];
  return { weather: weather ?? from(WEATHER), terrain: terrain ?? from(TERRAIN) };
}

export const autoField = (a: Pokemon, b: Pokemon, gameType: 'Doubles' | 'Singles', weather?: Weather, terrain?: Terrain) =>
  buildField({ gameType, ...autoFieldOptions(a, b, weather, terrain) });

const SPEED_WEATHER: Record<string, FieldOptions['weather']> = {
  Chlorophyll: 'Sun',
  'Swift Swim': 'Rain',
  'Sand Rush': 'Sand',
  'Slush Rush': 'Snow',
};

/** Abilities that raise Speed only once something happens, and what that is. */
export const SPEED_CONDITION: Record<string, string> = {
  Unburden: 'once its item is used',
  Chlorophyll: 'in sun',
  'Swift Swim': 'in rain',
  'Sand Rush': 'in sand',
  'Slush Rush': 'in snow',
  'Surge Surfer': 'on Electric Terrain',
  'Speed Boost': 'after one turn',
  'Weak Armor': 'after a physical hit',
  'Quick Feet': 'while statused',
};

/**
 * Speed including item, ability and status under the given field. `triggered`
 * assumes the ability's own condition (SPEED_CONDITION) has been met.
 */
export function speedOnField(
  p: Pokemon,
  field: Pick<FieldOptions, 'weather' | 'terrain'>,
  tailwind?: boolean,
  triggered = false,
): number {
  const ability = p.ability ?? '';
  const itemGone = triggered && ability === 'Unburden';
  const itemWorks = ability !== 'Klutz' && !itemGone;
  return effectiveSpeed(p.rawStats.spe, {
    tailwind,
    stage: !triggered ? 0 : ability === 'Speed Boost' ? 1 : ability === 'Weak Armor' ? 2 : 0,
    choiceScarf: itemWorks && p.item === 'Choice Scarf',
    ironBall: p.item === 'Iron Ball' && !itemGone, // slows even Klutz holders
    swiftSwimLike:
      itemGone ||
      (triggered && !!speedStateOf(ability)) ||
      (!!field.weather && SPEED_WEATHER[ability] === field.weather) ||
      (ability === 'Surge Surfer' && field.terrain === 'Electric'),
    quickFeet: ability === 'Quick Feet' && (triggered || !!p.status),
    slowStart: ability === 'Slow Start',
  });
}
