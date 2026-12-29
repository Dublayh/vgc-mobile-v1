import { useMemo, useState } from 'react';
import { SearchSelect } from '../../app/ui/SearchSelect';
import { Sprite } from '../../app/ui/Sprite';
import type { DexLookup, DexSpecies } from '../../data/dex';
import type { UsageLookup } from '../../data/usage';
import { computeStat, computeStats } from '../../engine/stats';
import { EMPTY_SP, type AlignmentName } from '../../engine/types';

const MAX_SP_SPE = { ...EMPTY_SP, spe: 32 };

interface SpeedProfile {
  min: number;
  common?: { speed: number; label: string };
  max: number;
}

function profileOf(sp: DexSpecies, usage: UsageLookup): SpeedProfile {
  const mon = usage.get(sp.name);
  const spread = mon?.spreads[0];
  return {
    min: computeStats(sp.baseStats, { ...EMPTY_SP }, 'Brave').spe,
    ...(spread
      ? {
          common: {
            speed: computeStats(sp.baseStats, spread.sp, spread.alignment as AlignmentName).spe,
            label: `${spread.sp.spe} SP ${spread.alignment}`,
          },
        }
      : {}),
    max: computeStats(sp.baseStats, MAX_SP_SPE, 'Timid').spe,
  };
}

/** Min Spe SP for `sp` to EXCEED target speed, for neutral and +Spe alignments. */
function spToOutspeed(sp: DexSpecies, target: number) {
  const solve = (alignment: AlignmentName) => {
    for (let n = 0; n <= 32; n++) {
      if (computeStat(sp.baseStats.spe, n, alignment, 'spe') > target) return n;
    }
    return null;
  };
  return { plus: solve('Timid'), neutral: solve('Serious') };
}

/** Side-by-side speed comparison with outspeed crossover numbers. */
export function SpeedCompare({ lookup, usage }: { lookup: DexLookup; usage: UsageLookup }) {
  const [a, setA] = useState<DexSpecies | undefined>();
  const [b, setB] = useState<DexSpecies | undefined>();

  const options = useMemo(
    () =>
      [...lookup.species].sort((x, y) => {
        const rx = usage.get(x.name)?.rank ?? Infinity;
        const ry = usage.get(y.name)?.rank ?? Infinity;
        return rx - ry || x.name.localeCompare(y.name);
      }),
    [lookup, usage],
  );

  const picker = (value: DexSpecies | undefined, onPick: (s: DexSpecies) => void, ph: string) => (
    <SearchSelect<DexSpecies>
      value={value}
      placeholder={ph}
      options={options}
      keyOf={(s) => s.id}
      filter={(s, q) => s.name.toLowerCase().includes(q)}
      renderValue={(s) => (
        <span className="flex items-center gap-2">
          <Sprite spriteId={s.spriteId} size={24} />
          <span className="font-display font-semibold uppercase">{s.name}</span>
        </span>
      )}
      renderOption={(s) => (
        <span className="flex items-center gap-2">
          <Sprite spriteId={s.spriteId} size={24} />
          <span className="flex-1">{s.name}</span>
          <span className="stat-num text-xs text-ink-500">base {s.baseStats.spe}</span>
        </span>
      )}
      onSelect={onPick}
    />
  );

  const pa = a ? profileOf(a, usage) : null;
  const pb = b ? profileOf(b, usage) : null;

  const cell = (v: number | undefined, other: number | undefined) => (
    <span
      className={`stat-num text-sm ${
        v === undefined
          ? 'text-ink-600'
          : other !== undefined && v > other
            ? 'text-legal'
            : other !== undefined && v < other
              ? 'text-illegal'
              : 'text-ink-200'
      }`}
    >
      {v ?? '—'}
    </span>
  );

  const crossover = (from: DexSpecies, to: DexSpecies, toProfile: SpeedProfile) => {
    const lines: string[] = [];
    for (const [what, target] of [
      ['common', toProfile.common?.speed],
      ['max', toProfile.max],
    ] as const) {
      if (target === undefined) continue;
      const { plus, neutral } = spToOutspeed(from, target);
      lines.push(
        `beats ${to.name}'s ${what} (${target}): ${
          plus === null ? 'impossible' : `${plus} SP +Spe`
        }${neutral !== null ? ` · ${neutral} SP neutral` : plus !== null ? ' · not neutral' : ''}`,
      );
    }
    return lines;
  };

  return (
    <div className="chamfer flex flex-col gap-2.5 border border-ink-800 bg-ink-900 p-3">
      <div className="grid grid-cols-2 gap-2">
        {picker(a, setA, 'First mon…')}
        {picker(b, setB, 'Second mon…')}
      </div>

      {pa && pb && a && b && (
        <>
          <div className="grid grid-cols-[4rem_1fr_1fr] gap-x-2 gap-y-1 text-sm">
            <span />
            <span className="label-caps truncate">{a.name}</span>
            <span className="label-caps truncate">{b.name}</span>
            <span className="label-caps">Max</span>
            {cell(pa.max, pb.max)}
            {cell(pb.max, pa.max)}
            <span className="label-caps">Common</span>
            {cell(pa.common?.speed, pb.common?.speed)}
            {cell(pb.common?.speed, pa.common?.speed)}
            <span className="label-caps">Min</span>
            {cell(pa.min, pb.min)}
            {cell(pb.min, pa.min)}
          </div>
          {(pa.common || pb.common) && (
            <p className="text-xs text-ink-500">
              common = top ladder spread ({pa.common?.label ?? '—'} · {pb.common?.label ?? '—'})
            </p>
          )}

          <div className="flex flex-col gap-0.5 text-xs text-ink-300">
            <p className="label-caps mt-1">{a.name}</p>
            {crossover(a, b, pb).map((l) => (
              <p key={l}>{l}</p>
            ))}
            <p className="label-caps mt-1">{b.name}</p>
            {crossover(b, a, pa).map((l) => (
              <p key={l}>{l}</p>
            ))}
          </div>
          <p className="text-xs text-ink-500">
            Raw Speed stats: no items, abilities, Tailwind or Trick Room.
          </p>
        </>
      )}
    </div>
  );
}
