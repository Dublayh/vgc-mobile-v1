/** One Showdown-verified matchup, and how our engine computes the same thing. */
import { buildField, runCalc, toCalcPokemon, type FieldOptions } from '../calc';
import type { ChampionsSet, StatsTable } from '../types';

export interface DamageCase {
  attacker: ChampionsSet;
  defender: ChampionsSet;
  move: string;
  gameType: 'Doubles' | 'Singles';
  weather?: FieldOptions['weather'];
  terrain?: FieldOptions['terrain'];
  attackerBoosts?: Partial<StatsTable>;
  defenderBoosts?: Partial<StatsTable>;
  crit?: boolean;
  helpingHand?: boolean;
  screen?: 'Reflect' | 'Light Screen' | 'Aurora Veil';
}

export function runCase(c: DamageCase): { min: number; max: number } {
  const { rolls } = runCalc(
    toCalcPokemon(c.attacker, { formeName: c.attacker.megaStone, boosts: c.attackerBoosts }),
    toCalcPokemon(c.defender, { formeName: c.defender.megaStone, boosts: c.defenderBoosts }),
    c.move,
    buildField({
      gameType: c.gameType,
      weather: c.weather,
      terrain: c.terrain,
      attackerSide: { isHelpingHand: c.helpingHand },
      defenderSide: {
        isReflect: c.screen === 'Reflect',
        isLightScreen: c.screen === 'Light Screen',
        isAuroraVeil: c.screen === 'Aurora Veil',
      },
    }),
    { isCrit: c.crit },
  );
  return { min: Math.min(...rolls), max: Math.max(...rolls) };
}
