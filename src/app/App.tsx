import { lazy, Suspense, useEffect, useState } from 'react';
import { useDex } from '../data/useDex';
import { useCalc } from '../features/calc/calcStore';
import { useSettings } from './settings';
import { DexBrowser } from '../features/dex/DexBrowser';
import { TeamsScreen } from '../features/teams/TeamsScreen';

// The calc + meta features carry @smogon/calc (~110KB gz) — load on demand.
const CalcView = lazy(() =>
  import('../features/calc/CalcView').then((m) => ({ default: m.CalcView })),
);
const DraftScreen = lazy(() =>
  import('../features/draft/DraftScreen').then((m) => ({ default: m.DraftScreen })),
);
const MetaScreen = lazy(() =>
  import('../features/meta/MetaScreen').then((m) => ({ default: m.MetaScreen })),
);
// Dev-only living design gallery — never part of the production bundle path.
const DesignGallery = lazy(() =>
  import('./DesignGallery').then((m) => ({ default: m.DesignGallery })),
);
import { useUI, type Tab } from './store';
import { Icon, type IconName } from './ui/Icon';

/** Desktop content width; phones use the full column. */
const SHELL = 'mx-auto w-full max-w-xl lg:max-w-[86rem] lg:px-6';

const TABS: { id: Tab; label: string; icon: IconName }[] = [
  { id: 'teams', label: 'Teams', icon: 'teams' },
  { id: 'calc', label: 'Calc', icon: 'calc' },
  { id: 'dex', label: 'Dex', icon: 'dex' },
  { id: 'meta', label: 'Meta', icon: 'meta' },
  { id: 'draft', label: 'Draft', icon: 'draft' },
];

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
}

export function App() {
  const { tab, setTab } = useUI();
  const [showGallery, setShowGallery] = useState(false);
  const [installEvent, setInstallEvent] = useState<InstallPromptEvent | null>(null);
  const lookup = useDex();
  const { gameMode, setGameMode } = useSettings();

  // The app-wide mode is the calc's default field mode (still overridable there).
  useEffect(() => {
    useCalc.getState().patch({ gameType: gameMode });
  }, [gameMode]);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as InstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    return () => window.removeEventListener('beforeinstallprompt', onPrompt);
  }, []);

  const goTo = (id: Tab) => {
    setTab(id);
    setShowGallery(false);
  };

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-10 border-b border-ink-800 bg-ink-950/90 backdrop-blur">
        <div
          className={`${SHELL} flex items-center justify-between px-4 py-2.5 lg:justify-start lg:gap-8 lg:py-0`}
        >
          <h1 className="flex items-center gap-2">
            <span className="chamfer-sm bg-gold-500 px-1.5 py-0.5 font-display text-sm font-bold text-ink-950 italic">
              TB
            </span>
            <span className="font-display text-xl font-bold tracking-[0.06em] uppercase italic">
              Champions
            </span>
          </h1>
          <nav aria-label="Main" className="hidden lg:flex">
            {TABS.map((t) => {
              const isActive = tab === t.id && !showGallery;
              return (
                <button
                  key={t.id}
                  onClick={() => goTo(t.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex items-center gap-2 border-b-2 px-3.5 pt-4 pb-3.5 font-display text-[0.95rem] font-semibold tracking-[0.1em] uppercase ${
                    isActive
                      ? 'border-gold-500 text-gold-300'
                      : 'border-transparent text-ink-300 hover:text-gold-300'
                  }`}
                >
                  <Icon name={t.icon} size={18} />
                  {t.label}
                </button>
              );
            })}
          </nav>
          <div className="flex items-center gap-2.5 lg:ml-auto">
            <button
              onClick={() => setGameMode(gameMode === 'Doubles' ? 'Singles' : 'Doubles')}
              title="Game mode — drives all damage calcs (usage data stays doubles-ladder)"
              className="chamfer-sm border border-ink-700 px-2 py-0.5 font-display text-xs font-semibold tracking-[0.14em] uppercase text-ink-300 hover:border-gold-600"
            >
              {gameMode === 'Doubles' ? '2v2' : '1v1'}
            </button>
            {installEvent && (
              <button
                onClick={async () => {
                  await installEvent.prompt();
                  setInstallEvent(null);
                }}
                className="chamfer-sm bg-gold-500 px-2 py-0.5 font-display text-xs font-semibold tracking-[0.12em] uppercase text-ink-950"
              >
                Install
              </button>
            )}
            {lookup && (
              <span className="chamfer-sm border border-gold-600/50 bg-gold-950 px-2 py-0.5 font-display text-xs font-semibold tracking-[0.14em] uppercase text-gold-300">
                {lookup.regulation.label.replace('Regulation', 'Reg')}
              </span>
            )}
            {import.meta.env.DEV && (
              <button
                onClick={() => setShowGallery((v) => !v)}
                className={`label-caps ${showGallery ? 'text-gold-400' : ''}`}
                title="Toggle design gallery (dev)"
              >
                UI
              </button>
            )}
          </div>
        </div>
      </header>

      <main className={`${SHELL} flex-1 px-4 py-4`}>
        {showGallery ? (
          <Suspense fallback={null}>
            <div className="mx-auto max-w-xl">
              <DesignGallery />
            </div>
          </Suspense>
        ) : !lookup ? (
          <p className="mt-16 text-center text-sm text-ink-500">Loading data…</p>
        ) : tab === 'teams' ? (
          <TeamsScreen lookup={lookup} />
        ) : tab === 'dex' ? (
          <DexBrowser lookup={lookup} />
        ) : tab === 'calc' ? (
          <Suspense
            fallback={<p className="mt-16 text-center text-sm text-ink-500">Loading calc…</p>}
          >
            <CalcView lookup={lookup} />
          </Suspense>
        ) : tab === 'draft' ? (
          <Suspense
            fallback={<p className="mt-16 text-center text-sm text-ink-500">Loading draft…</p>}
          >
            <DraftScreen lookup={lookup} />
          </Suspense>
        ) : (
          <Suspense
            fallback={<p className="mt-16 text-center text-sm text-ink-500">Loading meta…</p>}
          >
            <MetaScreen lookup={lookup} />
          </Suspense>
        )}
      </main>

      <nav
        aria-label="Main"
        className="sticky bottom-0 border-t border-ink-800 bg-ink-900/95 backdrop-blur lg:hidden"
      >
        <div className="mx-auto grid max-w-xl grid-cols-5">
          {TABS.map((t) => {
            const isActive = tab === t.id && !showGallery;
            return (
              <button
                key={t.id}
                onClick={() => goTo(t.id)}
                className={`relative flex flex-col items-center gap-1 pt-2.5 pb-2 ${
                  isActive ? 'text-gold-400' : 'text-ink-500'
                }`}
              >
                {isActive && (
                  <span className="absolute inset-x-6 top-0 h-0.5 bg-gold-500" aria-hidden />
                )}
                <Icon name={t.icon} />
                <span className="font-display text-xs font-semibold tracking-[0.12em] uppercase">
                  {t.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
