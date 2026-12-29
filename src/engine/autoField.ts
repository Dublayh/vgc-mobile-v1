/**
 * The field two sets bring by themselves: weather/terrain from their abilities
 * and what it does to their Speed. For 1v1 audits, where nobody sets a field
 * by hand; the Matchup calc and the OHKO sweep have explicit controls instead.
 */
import type { Pokemon } from '@smogon/calc';
import { buildField, type FieldOptions } from './calc';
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

/** With two setters the slower one's activates last and stays. */
export function autoFieldOptions(a: Pokemon, b: Pokemon): Pick<FieldOptions, 'weather' | 'terrain'> {
  const [slow, fast] = a.rawStats.spe <= b.rawStats.spe ? [a, b] : [b, a];
  const from = <T>(table: Record<string, T>) => table[slow.ability ?? ''] ?? table[fast.ability ?? ''];
  return { weather: from(WEATHER), terrain: from(TERRAIN) };
}

export const autoField = (a: Pokemon, b: Pokemon, gameType: 'Doubles' | 'Singles') =>
  buildField({ gameType, ...autoFieldOptions(a, b) });

const SPEED_WEATHER: Record<string, FieldOptions['weather']> = {
  Chlorophyll: 'Sun',
  'Swift Swim': 'Rain',
  'Sand Rush': 'Sand',
  'Slush Rush': 'Snow',
};

/** Speed including item, ability and status under the given field. */
export function speedOnField(
  p: Pokemon,
  field: Pick<FieldOptions, 'weather' | 'terrain'>,
  tailwind?: boolean,
): number {
  const ability = p.ability ?? '';
  const itemWorks = ability !== 'Klutz';
  return effectiveSpeed(p.rawStats.spe, {
    tailwind,
    choiceScarf: itemWorks && p.item === 'Choice Scarf',
    ironBall: p.item === 'Iron Ball', // slows even Klutz holders
    swiftSwimLike:
      (!!field.weather && SPEED_WEATHER[ability] === field.weather) ||
      (ability === 'Surge Surfer' && field.terrain === 'Electric'),
    quickFeet: ability === 'Quick Feet' && !!p.status,
    slowStart: ability === 'Slow Start',
  });
}
