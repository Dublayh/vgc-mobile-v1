/**
 * OHKO sweep: "who in the whole regulation can OHKO this mon?"
 * Every attacker is modeled at MAXIMUM offensive potential — 32 SP with a
 * +nature in the attacking stat, itemless unless `attackerItem` is given
 * (megas never take it: their slot is the stone) — and its strongest learnset move
 * (heuristically pre-ranked by BP × effectiveness × STAB, then verified with
 * real calcs). Numbers are max rolls; doubles spread penalty applies when
 * gameType is Doubles.
 */
import type { DexLookup, DexMove, DexSpecies } from '../../data/dex';
import { formeSet } from '../../data/formes';
import { nominalPower } from '../../data/movePower';
import { buildField, runCalc, toCalcPokemon, type FieldOptions } from '../../engine/calc';
import { effectiveness } from '../../engine/typechart';
import { EMPTY_SP, type ChampionsSet } from '../../engine/types';

export interface OhkoMoveOption {
  move: string;
  moveType: string;
  category: 'Physical' | 'Special';
  maxPercent: number;
  /** "recharge" / "charge turn" / "self-KO" / … — a move you wouldn't really click */
  drawback?: string;
}

export interface OhkoEntry extends OhkoMoveOption {
  name: string; // attacker forme display name
  spriteId: string;
  spreadLabel: string; // e.g. "Adamant 32 Atk"
  /** item the numbers include (undefined = itemless, or a mega) */
  item?: string;
  /** every verified damaging option, sorted by max %, headline included */
  alternatives: OhkoMoveOption[];
}

export interface OhkoOptions {
  gameType?: 'Doubles' | 'Singles';
  /** verified moves per attacker after heuristic pre-ranking */
  movesPerAttacker?: number;
  /** alternatives below this max % are dropped (headline always kept) */
  keepThreshold?: number;
  /** item every non-mega attacker holds */
  attackerItem?: string;
  weather?: FieldOptions['weather'];
}

const WEATHER_BALL_TYPE: Record<string, string> = {
  Sun: 'Fire',
  Rain: 'Water',
  Sand: 'Rock',
  Snow: 'Ice',
  Hail: 'Ice',
};
/** charge moves that fire immediately in their weather */
const NO_CHARGE_IN: Record<string, string> = {
  solarbeam: 'Sun',
  solarblade: 'Sun',
  electroshot: 'Rain',
};

/**
 * How a move reads in the given weather: Weather Ball's type and power, and no
 * charge-turn drawback for Solar Beam in sun / Electro Shot in rain. Used for
 * ranking and labels only — the calc applies weather to the damage itself.
 */
export function moveInWeather(move: DexMove, weather: FieldOptions['weather']): DexMove {
  if (!weather) return move;
  if (move.id === 'weatherball') {
    return { ...move, type: WEATHER_BALL_TYPE[weather], basePower: move.basePower * 2 };
  }
  if (NO_CHARGE_IN[move.id] === weather) return { ...move, drawback: undefined };
  return move;
}

/** Sun/rain damage multiplier for the heuristic pre-rank. */
function weatherBoost(type: string, weather: FieldOptions['weather']): number {
  if (weather === 'Sun') return type === 'Fire' ? 1.5 : type === 'Water' ? 0.5 : 1;
  if (weather === 'Rain') return type === 'Water' ? 1.5 : type === 'Fire' ? 0.5 : 1;
  return 1;
}

/** "Adamant 32 Atk" / "Modest 32 SpA" — the sweep's max-offense spread label. */
export const maxSpreadLabel = (category: 'Physical' | 'Special'): string =>
  category === 'Physical' ? 'Adamant 32 Atk' : 'Modest 32 SpA';

export function maxAttackerSet(
  species: DexSpecies,
  category: 'Physical' | 'Special',
  lookup: DexLookup,
  item?: string,
): ChampionsSet {
  return formeSet(species, lookup, {
    ...(item && !species.baseSpecies ? { item } : {}),
    alignment: category === 'Physical' ? 'Adamant' : 'Modest',
    sp: { ...EMPTY_SP, [category === 'Physical' ? 'atk' : 'spa']: 32 },
  });
}

/**
 * Best verified entry for one attacker vs. the prepared defender, or null.
 * `mustVerifyMoves` (the mon's real ladder moves, from usage stats) are always
 * calc-verified even when the BP×eff heuristic would rank them out — coverage
 * a mon never runs must not crowd out the moves it actually clicks.
 */
export function sweepOne(
  attacker: DexSpecies,
  defender: ReturnType<typeof toCalcPokemon>,
  defenderTypes: string[],
  lookup: DexLookup,
  opts: OhkoOptions = {},
  mustVerifyMoves: string[] = [],
): OhkoEntry | null {
  const item = attacker.baseSpecies ? undefined : opts.attackerItem;
  const field = buildField({ gameType: opts.gameType ?? 'Doubles', weather: opts.weather });
  const getMove = (id: string) => {
    const m = lookup.getMove(id);
    return m && moveInWeather(m, opts.weather);
  };

  // Heuristic pre-rank: BP × type effectiveness × STAB.
  const ranked = attacker.learnset
    .map(getMove)
    .filter((m): m is DexMove => !!m && nominalPower(m) > 0)
    .map((m) => ({
      move: m,
      score:
        nominalPower(m) *
        effectiveness(m.type, defenderTypes) *
        weatherBoost(m.type, opts.weather) *
        (attacker.types.includes(m.type) ? 1.5 : 1),
    }))
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score)
    // An item can favor a type or category the pre-rank doesn't know about
    // (Choice Specs, Charcoal), so verify a wider shortlist when one is held.
    .slice(0, opts.movesPerAttacker ?? (item ? 16 : 10));

  const candidates = [...ranked];
  const seen = new Set(ranked.map((c) => c.move.id));
  for (const name of mustVerifyMoves) {
    const m = getMove(name);
    if (m && nominalPower(m) > 0 && !seen.has(m.id)) {
      if (effectiveness(m.type, defenderTypes) > 0) candidates.push({ move: m, score: 0 });
      seen.add(m.id);
    }
  }

  const options: OhkoMoveOption[] = [];
  const pokemonByCategory: Partial<Record<'Physical' | 'Special', ReturnType<typeof toCalcPokemon>>> = {};

  for (const { move } of candidates) {
    const category = move.category as 'Physical' | 'Special';
    try {
      pokemonByCategory[category] ??= toCalcPokemon(maxAttackerSet(attacker, category, lookup, item), {
        formeName: attacker.baseSpecies ? attacker.name : undefined,
      });
      const result = runCalc(pokemonByCategory[category]!, defender, move.name, field);
      if (result.maxPercent > 0) {
        options.push({
          move: move.name,
          moveType: move.type,
          category,
          maxPercent: result.maxPercent,
          ...(move.drawback ? { drawback: move.drawback } : {}),
        });
      }
    } catch {
      // move unknown to calc data — skip
    }
  }
  if (options.length === 0) return null;
  options.sort((a, b) => b.maxPercent - a.maxPercent);

  // Headline = strongest PRACTICAL move; drawback moves (Hyper Beam, Focus
  // Punch, Explosion…) only headline when nothing practical damages at all.
  // They stay visible — tagged — in `alternatives`.
  const headline = options.find((o) => !o.drawback) ?? options[0];

  // The dropdown only lists moves that matter: OHKOs and near-misses
  // (≥ keepThreshold), never a mon's whole filler movepool.
  const threshold = opts.keepThreshold ?? 85;
  const alternatives = options.filter((o) => o.maxPercent >= threshold || o === headline);

  return {
    name: attacker.name,
    spriteId: attacker.spriteId,
    ...headline,
    spreadLabel: maxSpreadLabel(headline.category),
    ...(item ? { item } : {}),
    alternatives,
  };
}

export function prepareDefender(defenderSet: ChampionsSet) {
  return toCalcPokemon(defenderSet, { formeName: defenderSet.megaStone });
}
