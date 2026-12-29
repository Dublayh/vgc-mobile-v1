import { useEffect, useState } from 'react';
import type { DexLookup, RegulationData } from './dex';
import type { UsageLookup } from './usage';

const NONE: ReadonlySet<string> = new Set();

/**
 * Formes the current regulation added, while the ladder bundle is still the
 * previous one's: they have no usage because nobody could play them yet, not
 * because nobody wants to. Empty once the ladder is current.
 */
export function useNewFormes(
  lookup: DexLookup,
  usage: UsageLookup | null | undefined,
): ReadonlySet<string> | undefined {
  const old = usage?.staleRegulation;
  const [found, setFound] = useState<{ old: string; formes: ReadonlySet<string> } | null>(null);
  useEffect(() => {
    if (!old) return;
    let live = true;
    const done = (formes: ReadonlySet<string>) => live && setFound({ old, formes });
    fetch(`${import.meta.env.BASE_URL}data/regulations/${old}.json`)
      .then((r) => r.json())
      .then((r: RegulationData) => done(newFormes(lookup.regulation, r)))
      .catch(() => done(NONE));
    return () => {
      live = false;
    };
  }, [old, lookup]);
  if (!old) return NONE;
  return found?.old === old ? found.formes : undefined;
}

const formesOf = (r: RegulationData) => [...r.allowedSpecies, ...Object.values(r.megaFormes).flat()];

export function newFormes(now: RegulationData, before: RegulationData): ReadonlySet<string> {
  const known = new Set(formesOf(before));
  return new Set(formesOf(now).filter((n) => !known.has(n)));
}
