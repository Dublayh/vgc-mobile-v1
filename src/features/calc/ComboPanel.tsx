/**
 * Combined damage (doubles' real question): can these TWO attackers KO the
 * defender together? Exact math over every damage roll — not an estimate.
 * Both attacks are computed under the current field.
 */
import { useMemo, useState } from 'react';
import { Chip } from '../../app/ui/Chip';
import { Panel } from '../../app/ui/Panel';
import { TypeBadge } from '../../app/ui/TypeBadge';
import type { DexLookup } from '../../data/dex';
import { buildField, damageOdds, runCalc, toCalcPokemon, type DamageResult } from '../../engine/calc';
import { useCalc, type CalcSelection } from './calcStore';
import { combatantsFromState, partnerPokemon } from './combatants';

interface MoveResult {
  move: string;
  result: DamageResult;
}

function damaging(
  sel: CalcSelection,
  pokemon: ReturnType<typeof toCalcPokemon>,
  defender: ReturnType<typeof toCalcPokemon>,
  field: ReturnType<typeof buildField>,
): MoveResult[] {
  const out: MoveResult[] = [];
  for (const move of sel.set.moves) {
    if (!move) continue;
    try {
      const result = runCalc(pokemon, defender, move, field);
      if (result.maxPercent > 0) out.push({ move, result });
    } catch {
      /* skip */
    }
  }
  return out.sort((a, b) => b.result.maxPercent - a.result.maxPercent);
}

export function ComboPanel({
  attacker,
  partner,
  defender,
  lookup,
}: {
  attacker: CalcSelection;
  partner: CalcSelection;
  defender: CalcSelection;
  lookup: DexLookup;
}) {
  const calc = useCalc();
  const [moveA, setMoveA] = useState<string | null>(null);
  const [moveB, setMoveB] = useState<string | null>(null);

  const combo = useMemo(() => {
    const { field, atk: atkA, def } = combatantsFromState(calc, attacker, defender);
    const atkB = partnerPokemon(calc, partner);
    return {
      hp: def.maxHP(),
      optionsA: damaging(attacker, atkA, def, field),
      optionsB: damaging(partner, atkB, def, field),
    };
  }, [attacker, partner, defender, calc]);

  const pickA = combo.optionsA.find((o) => o.move === moveA) ?? combo.optionsA[0];
  const pickB = combo.optionsB.find((o) => o.move === moveB) ?? combo.optionsB[0];

  const summary = useMemo(() => {
    if (!pickA || !pickB) return null;
    const b = damageOdds(pickB.result);
    let ko = 0;
    for (const [da, pa] of damageOdds(pickA.result)) {
      for (const [db, pb] of b) if (da + db >= combo.hp) ko += pa * pb;
    }
    const min = Math.min(...pickA.result.rolls) + Math.min(...pickB.result.rolls);
    const max = Math.max(...pickA.result.rolls) + Math.max(...pickB.result.rolls);
    // Never round a near-certain or near-impossible KO to a flat 100 / 0.
    const koPct = min >= combo.hp ? 100 : max < combo.hp ? 0 : Math.min(99.9, Math.max(0.1, ko * 100));
    return {
      minPct: Math.round((min / combo.hp) * 1000) / 10,
      maxPct: Math.round((max / combo.hp) * 1000) / 10,
      koPct: Math.round(koPct * 10) / 10,
    };
  }, [pickA, pickB, combo.hp]);

  const name = (sel: CalcSelection) => sel.set.megaStone ?? sel.set.species;

  const moveChips = (
    options: MoveResult[],
    pick: MoveResult | undefined,
    onPick: (m: string) => void,
  ) => (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => {
        const m = lookup.getMove(o.move);
        return (
          <Chip
            key={o.move}
            active={pick?.move === o.move}
            onClick={() => onPick(o.move)}
            className="flex items-center gap-1.5 tracking-[0.06em]"
          >
            {m && <TypeBadge type={m.type} size="sm" />}
            {o.move}
            <span className="stat-num normal-case opacity-75">{o.result.maxPercent}%</span>
          </Chip>
        );
      })}
      {options.length === 0 && (
        <span className="text-xs text-ink-500">no damaging move vs. this defender</span>
      )}
    </div>
  );

  return (
    <Panel
      title={`Combo vs ${name(defender)}`}
      aside={
        summary && (
          <span
            className={`stat-num text-sm ${summary.koPct >= 100 ? 'text-illegal' : summary.koPct > 0 ? 'text-warn' : 'text-ink-300'}`}
          >
            KO {summary.koPct}%
          </span>
        )
      }
    >
      <div className="flex flex-col gap-2.5">
        <div>
          <p className="label-caps mb-1">{name(attacker)}</p>
          {moveChips(combo.optionsA, pickA, setMoveA)}
        </div>
        <div>
          <p className="label-caps mb-1">{name(partner)}</p>
          {moveChips(combo.optionsB, pickB, setMoveB)}
        </div>

        {summary ? (
          <div>
            <div className="mb-1.5 h-2 bg-ink-800">
              <div
                className={`h-full ${summary.maxPct >= 100 ? 'bg-illegal' : 'bg-gold-500'}`}
                style={{ width: `${Math.min(100, summary.maxPct)}%` }}
              />
            </div>
            <p className="stat-num text-sm text-ink-100">
              Combined {summary.minPct} – {summary.maxPct}% ·{' '}
              {summary.koPct >= 100
                ? 'guaranteed KO'
                : summary.koPct <= 0
                  ? 'never KOs'
                  : `${summary.koPct}% to KO`}
            </p>
            <p className="mt-1 text-xs text-ink-500">
              Exact over all damage rolls. Field settings apply to both attacks; damage-order
              effects (Weakness Policy, berries) aren't modeled.
            </p>
          </div>
        ) : (
          <p className="text-sm text-ink-500">Pick a damaging move for each attacker.</p>
        )}
      </div>
    </Panel>
  );
}
