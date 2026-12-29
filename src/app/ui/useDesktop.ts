import { useSyncExternalStore } from 'react';

/** Tailwind's `lg` breakpoint — keep the two in step. */
const DESKTOP = '(min-width: 1024px)';

const subscribe = (onChange: () => void) => {
  const query = window.matchMedia(DESKTOP);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
};

/**
 * True at desktop width. Only for differences CSS can't express (what is
 * selected by default, which tree a panel mounts in); plain layout uses `lg:`.
 */
export function useDesktop(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(DESKTOP).matches);
}
