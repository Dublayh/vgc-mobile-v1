import type { ReactNode } from 'react';
import { useDesktop } from './useDesktop';

/**
 * List + detail. Phone: one at a time (the detail replaces the list).
 * Desktop: list pinned on the left with its own scroll, detail beside it.
 * Callers pass `detail` only when something is selected, and on desktop
 * should fall back to a default selection so the right side is never empty.
 */
export function SplitPane({
  list,
  detail,
  placeholder,
}: {
  list: ReactNode;
  detail: ReactNode | null;
  /** desktop only: shown on the right while there is no detail */
  placeholder?: ReactNode;
}) {
  const desktop = useDesktop();
  if (!desktop) return <>{detail ?? list}</>;
  return (
    <div className="grid grid-cols-[20rem_minmax(0,1fr)] items-start gap-4 xl:grid-cols-[24rem_minmax(0,1fr)]">
      <div className="sticky top-[4.5rem] max-h-[calc(100dvh-5.5rem)] overflow-y-auto">{list}</div>
      <div className="min-w-0">{detail ?? placeholder}</div>
    </div>
  );
}
