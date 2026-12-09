import { useCallback, useState } from 'react';
import type { ActiveSession, BootManifest, KidProfile } from '@pepperai/shared';
import { pepperApi, type CatalogItemWithPolicy, type DeviceHandshakeResponse } from './api/client';
import { BootScreen } from './components/BootScreen';
import { LoginScreen } from './components/LoginScreen';
import { ConsoleHome } from './components/ConsoleHome';
import { HydrationStage } from './components/HydrationStage';
import { StreamViewport } from './components/StreamViewport';
import { ParentDashboard } from './components/ParentDashboard';
import { useConsoleGamepad } from './hooks/useGamepad';

type Screen = 'boot' | 'login' | 'home' | 'hydrating' | 'streaming' | 'parent';

export function App() {
  const isParentPath = typeof window !== 'undefined' && window.location.pathname.startsWith('/parent');
  const [screen, setScreen] = useState<Screen>(isParentPath ? 'parent' : 'boot');
  const [manifest, setManifest] = useState<BootManifest | null>(null);
  const [handshake, setHandshake] = useState<DeviceHandshakeResponse | null>(null);
  const [profile, setProfile] = useState<Omit<KidProfile, 'pin'> | null>(null);
  const [catalog, setCatalog] = useState<CatalogItemWithPolicy[]>([]);
  const [session, setSession] = useState<ActiveSession | null>(null);

  const { gamepadName } = useConsoleGamepad({});

  const handleBootComplete = useCallback((m: BootManifest, h: DeviceHandshakeResponse) => {
    setManifest(m);
    setHandshake(h);
    setScreen('login');
  }, []);

  const refreshCatalog = useCallback(async () => {
    if (!profile) return;
    const res = await pepperApi.fetchCatalog(profile.id);
    setCatalog(res.items);
  }, [profile]);

  const handleExitSession = useCallback(
    async (mode: 'suspended' | 'ended') => {
      if (session) {
        if (mode === 'suspended') {
          await pepperApi.suspendSession(session.id);
        } else {
          await pepperApi.terminateSession(session.id);
        }
      }
      setSession(null);
      setScreen('home');
      await refreshCatalog();
    },
    [refreshCatalog, session]
  );

  if (screen === 'boot') {
    return <BootScreen onBootComplete={handleBootComplete} />;
  }

  if (screen === 'streaming' && profile && session) {
    return <StreamViewport profile={profile} session={session} onExitSession={handleExitSession} />;
  }

  return (
    <div className="console-shell">
      <header className="console-topbar">
        <div className="brand-lockup">
          <div
            style={{
              width: 38,
              height: 38,
              borderRadius: 12,
              background: 'var(--pepper)',
              color: '#fff',
              display: 'grid',
              placeItems: 'center',
              fontFamily: 'var(--font-display)',
              fontWeight: 700,
              fontSize: '1.25rem',
              boxShadow: '0 3px 0 var(--pepper-deep)'
            }}
          >
            P
          </div>
          <div>
            <div className="brand-wordmark">PepperAi</div>
            <div className="brand-sub">
              {manifest ? `Stage 1 RAM Harness v${manifest.version}` : 'AI Console Thin-Client OS'}
            </div>
          </div>
        </div>

        <div className="topbar-right">
          <span className="status-chip">
            <span className="status-dot" /> Online{handshake ? ` • ${handshake.device.bootMode}` : ''}
          </span>
          {gamepadName && <span className="status-chip">🎮 Controller Connected</span>}
          {profile && screen !== 'parent' && (
            <button
              className="btn btn-secondary"
              style={{ padding: '7px 13px', fontSize: '0.84rem' }}
              onClick={() => {
                setProfile(null);
                setScreen('login');
              }}
            >
              {profile.avatarEmoji} {profile.name} • Switch
            </button>
          )}
          <button
            id="parent-portal-nav-btn"
            className={screen === 'parent' ? 'btn btn-teal' : 'btn btn-secondary'}
            style={{ padding: '7px 14px', fontSize: '0.84rem' }}
            onClick={() => setScreen(screen === 'parent' ? (profile ? 'home' : 'boot') : 'parent')}
          >
            {screen === 'parent' ? 'Console View' : 'Parent Portal'}
          </button>
        </div>
      </header>

      {screen === 'login' && handshake && (
        <LoginScreen
          handshake={handshake}
          onLoggedIn={(prof, items) => {
            setProfile(prof);
            setCatalog(items);
            setScreen('home');
          }}
          onOpenParentDashboard={() => setScreen('parent')}
        />
      )}

      {screen === 'home' && profile && (
        <ConsoleHome
          profile={profile}
          catalog={catalog}
          onRefreshCatalog={refreshCatalog}
          onStartSession={(sess) => {
            setSession(sess);
            setScreen('hydrating');
          }}
        />
      )}

      {screen === 'hydrating' && session && (
        <HydrationStage
          session={session}
          onSessionUpdate={setSession}
          onEnterStream={(readySess) => {
            setSession(readySess);
            setScreen('streaming');
          }}
          onCancel={() => void handleExitSession('ended')}
        />
      )}

      {screen === 'parent' && (
        <ParentDashboard
          onBackToConsole={() => {
            if (profile) {
              void refreshCatalog();
              setScreen('home');
            } else if (handshake) {
              setScreen('login');
            } else {
              setScreen('boot');
            }
          }}
        />
      )}

      <footer className="console-legend">
        <div className="legend-keys">
          <span>
            <span className="kbd">1–4</span> Gamepad PIN Symbols
          </span>
          <span>
            <span className="kbd">↑ ↓ ← →</span> Navigate
          </span>
          <span>
            <span className="kbd">Enter / A</span> Select
          </span>
          <span>
            <span className="kbd">G</span> Pepper Guide Overlay
          </span>
        </div>
        <div>Stateless Netboot Console • Zero Local OS Bloat</div>
      </footer>
    </div>
  );
}
