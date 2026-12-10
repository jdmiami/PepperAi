import { useCallback, useEffect, useState } from 'react';
import {
  AI_PROVIDER_META,
  createDefaultAiProvidersState,
  createDefaultHouseholdBranding,
  type ActiveSession,
  type AiProvidersState,
  type BootManifest,
  type CatalogItem,
  type HouseholdBranding,
  type KidProfile
} from '@pepperai/shared';
import { pepperApi, type CatalogItemWithPolicy, type DeviceHandshakeResponse } from './api/client';
import { applyHouseholdBrandingToRoot } from './utils/branding';
import { BootScreen } from './components/BootScreen';
import { LoginScreen } from './components/LoginScreen';
import { ConsoleHome } from './components/ConsoleHome';
import { HydrationStage } from './components/HydrationStage';
import { StreamViewport } from './components/StreamViewport';
import { ParentDashboard, type ParentTab } from './components/ParentDashboard';
import { StoreInstaller } from './components/StoreInstaller';
import { AiAccountsPanel } from './components/AiAccountsPanel';
import { MiniBrowserModal } from './components/MiniBrowserModal';
import { ParentPinGateModal } from './components/ParentPinGateModal';
import { useConsoleGamepad } from './hooks/useGamepad';

type Screen = 'boot' | 'login' | 'home' | 'hydrating' | 'streaming' | 'parent';

interface PendingGate {
  title: string;
  subtitle: string;
  onUnlock: () => void;
}

export function App() {
  const isParentPath = typeof window !== 'undefined' && window.location.pathname.startsWith('/parent');
  const [screen, setScreen] = useState<Screen>(isParentPath ? 'parent' : 'boot');
  const [parentTab, setParentTab] = useState<ParentTab>('overview');
  const [manifest, setManifest] = useState<BootManifest | null>(null);
  const [handshake, setHandshake] = useState<DeviceHandshakeResponse | null>(null);
  const [profile, setProfile] = useState<Omit<KidProfile, 'pin'> | null>(null);
  const [catalog, setCatalog] = useState<CatalogItemWithPolicy[]>([]);
  const [session, setSession] = useState<ActiveSession | null>(null);
  const [aiProviders, setAiProviders] = useState<AiProvidersState>(() => createDefaultAiProvidersState());
  const [branding, setBranding] = useState<HouseholdBranding>(() => createDefaultHouseholdBranding());

  // v0.2 Modals & Parent Gate
  const [storeModalOpen, setStoreModalOpen] = useState(false);
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [miniBrowserUrl, setMiniBrowserUrl] = useState<string | null>(null);
  const [parentUnlocked, setParentUnlocked] = useState<boolean>(isParentPath);
  const [pendingGate, setPendingGate] = useState<PendingGate | null>(null);

  const { gamepadName } = useConsoleGamepad({});

  // Apply live CSS custom properties (--pepper, --teal) whenever household branding updates
  useEffect(() => {
    applyHouseholdBrandingToRoot(branding);
  }, [branding]);

  const refreshAiProviders = useCallback(async () => {
    try {
      const res = await pepperApi.fetchAiProviders();
      setAiProviders(res.state);
    } catch {
      // Keep default state until control plane responds
    }
  }, []);

  const refreshBranding = useCallback(async () => {
    try {
      const res = await pepperApi.fetchBranding();
      setBranding(res.branding);
    } catch {
      // Keep default branding until control plane responds
    }
  }, []);

  const refreshHandshake = useCallback(async () => {
    try {
      const nextHandshake = await pepperApi.deviceHandshake('dev-living-room');
      setHandshake(nextHandshake);
      const nextBranding = nextHandshake.branding ?? nextHandshake.household.branding;
      if (nextBranding) {
        setBranding(nextBranding);
      }
      if (profile) {
        const updatedProfile = nextHandshake.profiles.find((p) => p.id === profile.id);
        if (updatedProfile) {
          setProfile(updatedProfile);
        } else {
          setProfile(null);
          setScreen((curr) => (curr === 'home' ? 'login' : curr));
        }
      }
    } catch {
      // Non-fatal
    }
  }, [profile]);

  useEffect(() => {
    void refreshAiProviders();
    void refreshBranding();
  }, [refreshAiProviders, refreshBranding]);

  const handleBrandingChanged = useCallback(
    (nextBranding: HouseholdBranding, nextHouseholdName?: string) => {
      setBranding(nextBranding);
      if (nextHouseholdName) {
        setHandshake((prev) =>
          prev
            ? {
                ...prev,
                branding: nextBranding,
                household: { ...prev.household, name: nextHouseholdName, branding: nextBranding }
              }
            : prev
        );
      }
    },
    []
  );

  const handleBootComplete = useCallback(
    (m: BootManifest, h: DeviceHandshakeResponse) => {
      setManifest(m);
      setHandshake(h);
      const bootBranding = h.branding ?? h.household.branding;
      if (bootBranding) {
        setBranding(bootBranding);
      }
      setScreen('login');
      void refreshAiProviders();
    },
    [refreshAiProviders]
  );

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

  const parentProfileId =
    handshake?.profiles.find((p) => p.ageTier === 'parent')?.id || 'parent-alex';

  const runParentGated = useCallback(
    (title: string, subtitle: string, action: () => void) => {
      if (parentUnlocked || screen === 'parent') {
        action();
        return;
      }
      setPendingGate({
        title,
        subtitle,
        onUnlock: () => {
          setParentUnlocked(true);
          setPendingGate(null);
          action();
        }
      });
    },
    [parentUnlocked, screen]
  );

  const handleOpenMiniBrowserFromKidScreen = useCallback(
    (url?: string) => {
      // Direct ChatGPT Sidekick launch when parent already signed in
      if (url === 'https://chatgpt.com' && aiProviders.providers['chatgpt-account']?.accountConnected) {
        setMiniBrowserUrl(url);
        return;
      }
      runParentGated(
        'Unlock Mini Browser & Key Vault',
        'Enter the Parent 4-symbol console PIN to open login portals, API keys, and the Password Vault.',
        () => setMiniBrowserUrl(url || 'pepper://vault')
      );
    },
    [aiProviders.providers, runParentGated]
  );

  const handleOpenAiHub = useCallback(() => {
    if (screen === 'parent') {
      setParentTab('ai');
      return;
    }
    runParentGated(
      'Unlock AI Brain & Keys Hub',
      'Enter the Parent 4-symbol console PIN to connect ChatGPT, Gemini, Claude, GPU.ai, or local Ollama.',
      () => setAiModalOpen(true)
    );
  }, [runParentGated, screen]);

  const handleLaunchFromStore = useCallback(
    async (app: CatalogItem) => {
      if (!profile) return;
      try {
        const { session: launched } = await pepperApi.launchApp(profile.id, app.id);
        setStoreModalOpen(false);
        setSession(launched);
        setScreen('hydrating');
      } catch {
        setStoreModalOpen(false);
        await refreshCatalog();
      }
    },
    [profile, refreshCatalog]
  );

  if (screen === 'boot') {
    return <BootScreen onBootComplete={handleBootComplete} />;
  }

  if (screen === 'streaming' && profile && session) {
    return (
      <StreamViewport
        profile={profile}
        session={session}
        branding={branding}
        onExitSession={handleExitSession}
      />
    );
  }

  const activeAiMeta = AI_PROVIDER_META[aiProviders.activeProvider];
  const consoleMark = (branding.consoleTitle.trim()[0] || 'P').toUpperCase();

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
            {consoleMark}
          </div>
          <div>
            <div className="brand-wordmark" id="topbar-console-title">
              {branding.consoleTitle}
            </div>
            <div className="brand-sub">
              {manifest ? `${branding.tagline} • v${manifest.version}` : branding.tagline}
            </div>
          </div>
        </div>

        <div className="topbar-right">
          <span className="status-chip">
            <span className="status-dot" /> Online{handshake ? ` • ${handshake.device.bootMode}` : ''}
          </span>

          <button
            id="topbar-ai-brain-pill"
            className="brain-status-pill"
            style={{ borderColor: activeAiMeta.accentColor }}
            onClick={handleOpenAiHub}
            title="Switch active AI brain or configure ChatGPT / Gemini / API keys"
          >
            <span className="brain-dot" style={{ background: activeAiMeta.accentColor }} />
            AI Brain: {activeAiMeta.shortName}
          </button>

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
            onClick={() => {
              if (screen === 'parent') {
                void refreshHandshake();
                void refreshBranding();
                setScreen(profile ? 'home' : handshake ? 'login' : 'boot');
              } else {
                setParentUnlocked(true);
                setParentTab('overview');
                setScreen('parent');
              }
            }}
          >
            {screen === 'parent' ? 'Console View' : 'Parent Portal'}
          </button>
        </div>
      </header>

      {screen === 'login' && handshake && (
        <LoginScreen
          handshake={handshake}
          branding={branding}
          onLoggedIn={(prof, items) => {
            setProfile(prof);
            setCatalog(items);
            setScreen('home');
            void refreshAiProviders();
          }}
          onOpenParentDashboard={() => {
            setParentUnlocked(true);
            setParentTab('overview');
            setScreen('parent');
          }}
          onOpenMiniBrowser={(url) => handleOpenMiniBrowserFromKidScreen(url)}
        />
      )}

      {screen === 'home' && profile && (
        <ConsoleHome
          profile={profile}
          catalog={catalog}
          aiProviders={aiProviders}
          branding={branding}
          onRefreshCatalog={refreshCatalog}
          onStartSession={(sess) => {
            setSession(sess);
            setScreen('hydrating');
          }}
          onOpenStore={() => setStoreModalOpen(true)}
          onOpenMiniBrowser={(url) => handleOpenMiniBrowserFromKidScreen(url)}
          onOpenAiHub={handleOpenAiHub}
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
          initialTab={parentTab}
          branding={branding}
          onBackToConsole={() => {
            void refreshHandshake();
            void refreshBranding();
            if (profile) {
              void refreshCatalog();
              void refreshAiProviders();
              setScreen('home');
            } else if (handshake) {
              void refreshAiProviders();
              setScreen('login');
            } else {
              setScreen('boot');
            }
          }}
          onAiStateChanged={setAiProviders}
          onBrandingChanged={handleBrandingChanged}
          onOpenMiniBrowserModal={(url) => setMiniBrowserUrl(url)}
        />
      )}

      {/* Store & GitHub Repo Installer Modal (from ConsoleHome) */}
      {storeModalOpen && profile && (
        <StoreInstaller
          mode="modal"
          isParent={parentUnlocked}
          kidProfile={profile}
          onClose={() => setStoreModalOpen(false)}
          onCatalogChanged={refreshCatalog}
          onLaunchApp={handleLaunchFromStore}
        />
      )}

      {/* AI Brain / Accounts Hub Modal (from Topbar / ConsoleHome) */}
      {aiModalOpen && (
        <AiAccountsPanel
          mode="modal"
          onClose={() => setAiModalOpen(false)}
          onOpenMiniBrowser={(url) => setMiniBrowserUrl(url)}
          onAiStateChanged={setAiProviders}
        />
      )}

      {/* Built-in Mini Browser & Key Vault Modal */}
      {miniBrowserUrl && (
        <MiniBrowserModal
          mode="modal"
          initialUrl={miniBrowserUrl}
          onClose={() => setMiniBrowserUrl(null)}
          onAiProviderUpdated={(nextState) => {
            if (nextState) setAiProviders(nextState);
            else void refreshAiProviders();
          }}
        />
      )}

      {/* Lightweight 4-Symbol Parent PIN Gate */}
      {pendingGate && (
        <ParentPinGateModal
          title={pendingGate.title}
          subtitle={pendingGate.subtitle}
          parentProfileId={parentProfileId}
          onUnlocked={pendingGate.onUnlock}
          onClose={() => setPendingGate(null)}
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
            <span className="kbd">G</span> {branding.mascotName} Guide Overlay
          </span>
        </div>
        <div>{branding.consoleTitle} • Stateless Netboot Console • Zero Local OS Bloat</div>
      </footer>
    </div>
  );
}
