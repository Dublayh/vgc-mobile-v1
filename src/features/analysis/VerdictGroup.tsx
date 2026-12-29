import { Sprite } from '../../app/ui/Sprite';
import type { DexLookup } from '../../data/dex';
import type { Verdict } from './completer';
import { VERDICT_STYLE } from './verdictStyle';

/** The mons sharing a verdict, as sprites: a row says WHO, not just how many. */
export function VerdictGroup({
  verdict,
  label,
  names,
  lookup,
}: {
  verdict: Verdict;
  label: string;
  /** forme names */
  names: string[];
  lookup: DexLookup;
}) {
  const mons = names.flatMap((n) => lookup.getSpecies(n) ?? []);
  if (mons.length === 0) return null;
  return (
    <span
      title={mons.map((m) => m.name).join(', ')}
      className={`chamfer-sm flex flex-wrap items-center gap-x-0.5 pr-1 pl-1.5 font-display text-xs font-semibold ${VERDICT_STYLE[verdict]}`}
    >
      {label}
      <span className="sr-only">: {mons.map((m) => m.name).join(', ')}</span>
      {mons.map((m, i) => (
        <Sprite key={i} spriteId={m.spriteId} size={24} />
      ))}
    </span>
  );
}
