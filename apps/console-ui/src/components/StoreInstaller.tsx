import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CURATED_STORE_APPS,
  type CatalogItem,
  type ComputeTier,
  type InstallSourceType,
  type KidProfile
} from '@pepperai/shared';
import { pepperApi, type GithubRepoInspectResponse } from '../api/client';

type StoreTab = 'curated' | 'github' | 'custom';
type CuratedCategoryFilter = 'all' | 'free-web' | 'linux-dev' | 'gpu-gaming' | 'windows-gpu';

interface StoreInstallerProps {
  mode: 'modal' | 'panel';
  isParent: boolean;
  kidProfile?: Omit<KidProfile, 'pin'>;
  onClose?: () => void;
  onCatalogChanged: () => Promise<void> | void;
  onLaunchApp?: (app: CatalogItem) => Promise<void> | void;
}

const CUSTOM_SOURCES: Array<{
  id: InstallSourceType;
  label: string;
  badge: string;
  placeholder: string;
  exampleRef: string;
  exampleTitle: string;
  defaultTier: ComputeTier;
  defaultCategory: CatalogItem['category'];
  helper: string;
}> = [
  {
    id: 'web-app',
    label: 'Instant Free Web / WASM App',
    badge: '$0/hr • Local',
    placeholder: 'https://turbowarp.org/editor',
    exampleRef: 'https://www.desmos.com/calculator',
    exampleTitle: 'Desmos Graphing Lab',
    defaultTier: 'tier0-local',
    defaultCategory: 'learn',
    helper: 'Runs instantly inside the console viewport with zero cloud VM cost.'
  },
  {
    id: 'steam',
    label: 'Steam Game (AppID)',
    badge: 'Linux GPU',
    placeholder: '413150 (Stardew Valley)',
    exampleRef: '413150',
    exampleTitle: 'Stardew Valley',
    defaultTier: 'tier2-linux-gpu',
    defaultCategory: 'play',
    helper: 'Enter any numeric Steam AppID; Proton & cloud saves hydrate automatically.'
  },
  {
    id: 'flatpak',
    label: 'Linux Flatpak ID',
    badge: 'Linux CPU',
    placeholder: 'org.godotengine.Godot',
    exampleRef: 'org.inkscape.Inkscape',
    exampleTitle: 'Inkscape Vector Studio',
    defaultTier: 'tier1-linux-cpu',
    defaultCategory: 'create',
    helper: 'Installs any Flathub app cleanly inside your cloud Linux VM.'
  },
  {
    id: 'apt',
    label: 'Linux APT Package',
    badge: 'Linux CPU',
    placeholder: 'gimp',
    exampleRef: 'blender',
    exampleTitle: 'Blender CLI & Studio',
    defaultTier: 'tier1-linux-cpu',
    defaultCategory: 'create',
    helper: 'Standard Ubuntu 24.04 package name hydrated on boot.'
  },
  {
    id: 'winget',
    label: 'Windows Winget ID',
    badge: 'Windows GPU',
    placeholder: 'Roblox.Roblox',
    exampleRef: 'EpicGames.EpicGamesLauncher',
    exampleTitle: 'Epic Games Launcher',
    defaultTier: 'tier2-windows-gpu',
    defaultCategory: 'play',
    helper: 'Auto-installs silently on Windows 11 GPU cloud VMs via winget.'
  },
  {
    id: 'prism-minecraft',
    label: 'Prism Minecraft Launcher',
    badge: 'Linux GPU',
    placeholder: 'org.prismlauncher.PrismLauncher',
    exampleRef: 'org.prismlauncher.PrismLauncher',
    exampleTitle: 'Prism Modded Minecraft',
    defaultTier: 'tier2-linux-gpu',
    defaultCategory: 'play',
    helper: 'Hydrates Prism Launcher with Fabric/Forge shader support.'
  }
];

const GITHUB_EXAMPLES = [
  'excalidraw/excalidraw',
  'godotengine/godot-demo-projects',
  'pallets/flask',
  'rust-lang/mdBook'
];

function tierFilterMatches(app: CatalogItem, filter: CuratedCategoryFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'free-web') return app.computeTier === 'tier0-local';
  if (filter === 'linux-dev') return app.computeTier === 'tier1-linux-cpu';
  if (filter === 'gpu-gaming') return app.computeTier === 'tier2-linux-gpu';
  if (filter === 'windows-gpu') return app.computeTier === 'tier2-windows-gpu';
  return true;
}

function tierBadgeCost(app: CatalogItem): string {
  return app.estimatedCostPerHourUsd === 0
    ? '$0.00/hr Free'
    : `~$${app.estimatedCostPerHourUsd.toFixed(2)}/hr Cloud`;
}

function kidNeedsApprovalForStoreApp(app: CatalogItem, kidProfile?: Omit<KidProfile, 'pin'>): boolean {
  if (!kidProfile) return false;
  if (app.requiresParentApproval) return true;
  if (app.computeTier === 'tier2-windows-gpu' || app.computeTier === 'tier2-linux-gpu') return true;
  if (kidProfile.ageTier === 'explorer' && app.computeTier !== 'tier0-local') return true;
  return false;
}

export function StoreInstaller({
  mode,
  isParent,
  kidProfile,
  onClose,
  onCatalogChanged,
  onLaunchApp
}: StoreInstallerProps) {
  const [activeTab, setActiveTab] = useState<StoreTab>('curated');
  const [curatedApps, setCuratedApps] = useState<CatalogItem[]>(CURATED_STORE_APPS);
  const [installedApps, setInstalledApps] = useState<CatalogItem[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<CuratedCategoryFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string; app?: CatalogItem } | null>(null);

  // GitHub Repo Installer state
  const [repoInput, setRepoInput] = useState('');
  const [inspectingRepo, setInspectingRepo] = useState(false);
  const [inspection, setInspection] = useState<GithubRepoInspectResponse | null>(null);
  const [githubTitle, setGithubTitle] = useState('');
  const [githubTier, setGithubTier] = useState<ComputeTier>('tier1-linux-cpu');
  const [githubCategory, setGithubCategory] = useState<CatalogItem['category']>('create');

  // Custom App Installer state
  const [customSource, setCustomSource] = useState<InstallSourceType>('web-app');
  const [customRef, setCustomRef] = useState('');
  const [customTitle, setCustomTitle] = useState('');
  const [customTagline, setCustomTagline] = useState('');
  const [customCategory, setCustomCategory] = useState<CatalogItem['category']>('create');
  const [customTier, setCustomTier] = useState<ComputeTier>('tier0-local');
  const [customLaunchCmd, setCustomLaunchCmd] = useState('');

  const loadStore = useCallback(async () => {
    try {
      const res = await pepperApi.fetchStore();
      setCuratedApps(res.curated);
      setInstalledApps(res.installed);
    } catch {
      // Keep built-in CURATED_STORE_APPS fallback if backend offline
    }
  }, []);

  useEffect(() => {
    void loadStore();
  }, [loadStore]);

  useEffect(() => {
    if (mode !== 'modal' || !onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, onClose]);

  const installedIdSet = useMemo(() => new Set(installedApps.map((a) => a.id)), [installedApps]);

  const filteredCurated = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return curatedApps.filter((app) => {
      if (!tierFilterMatches(app, categoryFilter)) return false;
      if (!q) return true;
      return (
        app.title.toLowerCase().includes(q) ||
        app.tagline.toLowerCase().includes(q) ||
        app.keywords.some((kw) => kw.toLowerCase().includes(q))
      );
    });
  }, [categoryFilter, curatedApps, searchQuery]);

  const handleInstallCurated = async (app: CatalogItem) => {
    if (busyId) return;
    setBusyId(app.id);
    setFeedback(null);
    try {
      const result = await pepperApi.installStoreApp({
        storeAppId: app.id,
        kidId: kidProfile?.id,
        isParentInitiated: isParent
      });
      if (result.installed) {
        setFeedback({ kind: 'ok', text: result.message || `${app.title} installed! Ready on your Console Shelf.`, app: result.app ?? app });
        await loadStore();
        await onCatalogChanged();
      } else if (result.status === 'pending-approval') {
        setFeedback({ kind: 'warn', text: result.message || `Sent ${app.title} install request to Parent Portal for approval!` });
      } else {
        setFeedback({ kind: 'err', text: result.safety.kidFriendlyMessage || result.message || 'Unable to install this app.' });
      }
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Install failed.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleUninstall = async (appId: string, title: string) => {
    if (busyId) return;
    setBusyId(appId);
    setFeedback(null);
    try {
      await pepperApi.uninstallStoreApp(appId);
      setFeedback({ kind: 'ok', text: `Removed ${title} from Console Shelf.` });
      await loadStore();
      await onCatalogChanged();
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Could not uninstall app.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleInspectGithub = async (targetRepo?: string) => {
    const query = (targetRepo ?? repoInput).trim();
    if (!query || inspectingRepo) return;
    if (targetRepo) setRepoInput(targetRepo);
    setInspectingRepo(true);
    setFeedback(null);
    try {
      const info = await pepperApi.inspectGithubRepo(query);
      setInspection(info);
      setGithubTitle(info.suggestedTitle);
      setGithubTier(info.suggestedTier);
      setGithubCategory(info.suggestedCategory);
    } catch (err) {
      setInspection(null);
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Could not inspect GitHub repository.' });
    } finally {
      setInspectingRepo(false);
    }
  };

  const handleInstallGithub = async () => {
    if (!inspection || busyId) return;
    setBusyId('github-install');
    setFeedback(null);
    try {
      const result = await pepperApi.installStoreApp({
        sourceType: 'github-repo',
        sourceRef: inspection.fullName,
        title: githubTitle.trim() || inspection.suggestedTitle,
        tagline: inspection.description,
        category: githubCategory,
        computeTier: githubTier,
        launchCommand: inspection.recipe.launchCommand,
        kidId: kidProfile?.id,
        isParentInitiated: isParent
      });
      if (result.installed) {
        setFeedback({
          kind: 'ok',
          text: result.message || `Installed ${inspection.fullName} to your Console Shelf!`,
          app: result.app
        });
        await loadStore();
        await onCatalogChanged();
      } else if (result.status === 'pending-approval') {
        setFeedback({
          kind: 'warn',
          text: result.message || `Sent ${inspection.fullName} to the Parent Portal for 1-click Approve & Install!`
        });
      } else {
        setFeedback({ kind: 'err', text: result.safety.kidFriendlyMessage || result.message });
      }
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'GitHub install failed.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleSelectCustomSource = (sourceId: InstallSourceType) => {
    setCustomSource(sourceId);
    const meta = CUSTOM_SOURCES.find((s) => s.id === sourceId);
    if (meta) {
      setCustomTier(meta.defaultTier);
      setCustomCategory(meta.defaultCategory);
    }
  };

  const handleInstallCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customRef.trim() || busyId) return;
    setBusyId('custom-install');
    setFeedback(null);
    try {
      const result = await pepperApi.installStoreApp({
        sourceType: customSource,
        sourceRef: customRef.trim(),
        title: customTitle.trim() || undefined,
        tagline: customTagline.trim() || undefined,
        category: customCategory,
        computeTier: customTier,
        launchCommand: customLaunchCmd.trim() || undefined,
        kidId: kidProfile?.id,
        isParentInitiated: isParent
      });
      if (result.installed) {
        setFeedback({
          kind: 'ok',
          text: result.message || 'Custom app installed and ready on Console Home!',
          app: result.app
        });
        setCustomRef('');
        setCustomTitle('');
        setCustomTagline('');
        setCustomLaunchCmd('');
        await loadStore();
        await onCatalogChanged();
      } else if (result.status === 'pending-approval') {
        setFeedback({
          kind: 'warn',
          text: result.message || 'Install request sent to Parent Portal for 1-tap approval!'
        });
      } else {
        setFeedback({ kind: 'err', text: result.safety.kidFriendlyMessage || result.message });
      }
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Custom install failed.' });
    } finally {
      setBusyId(null);
    }
  };

  const activeSourceMeta = CUSTOM_SOURCES.find((s) => s.id === customSource) ?? CUSTOM_SOURCES[0];

  const content = (
    <div className={mode === 'modal' ? 'console-modal-card console-modal-wide' : 'store-panel-wrap'} onClick={(e) => e.stopPropagation()}>
      {/* Header */}
      <div className="modal-header-bar">
        <div>
          <span className="eyebrow-tag" style={{ color: 'var(--pepper)' }}>
            {isParent ? 'Parent Instant-Install Mode' : 'Kid-Safe App & Repo Store'}
          </span>
          <h2 className="section-title" style={{ fontSize: mode === 'modal' ? '1.6rem' : '1.45rem' }}>
            App, Game &amp; GitHub Repo Store
          </h2>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span className="status-chip">
            📦 {installedApps.length} Installed
          </span>
          {mode === 'modal' && onClose && (
            <button id="close-store-modal-btn" className="btn btn-secondary" style={{ padding: '7px 14px' }} onClick={onClose}>
              ✕ Close
            </button>
          )}
        </div>
      </div>

      {/* Primary Store Tabs */}
      <div className="subtab-strip" role="tablist" aria-label="Installer Mode">
        <button
          id="store-tab-curated"
          role="tab"
          aria-selected={activeTab === 'curated'}
          className={`subtab-btn ${activeTab === 'curated' ? 'active' : ''}`}
          onClick={() => setActiveTab('curated')}
        >
          🎮 Curated Games &amp; Apps ({curatedApps.length})
        </button>
        <button
          id="store-tab-github"
          role="tab"
          aria-selected={activeTab === 'github'}
          className={`subtab-btn ${activeTab === 'github' ? 'active' : ''}`}
          onClick={() => setActiveTab('github')}
        >
          🐙 GitHub Repo Installer
        </button>
        <button
          id="store-tab-custom"
          role="tab"
          aria-selected={activeTab === 'custom'}
          className={`subtab-btn ${activeTab === 'custom' ? 'active' : ''}`}
          onClick={() => setActiveTab('custom')}
        >
          ⚡ Custom Game / App / Web URL
        </button>
      </div>

      {/* Live Feedback Banner */}
      {feedback && (
        <div className={`feedback-banner feedback-${feedback.kind}`}>
          <span>{feedback.text}</span>
          {feedback.app && onLaunchApp && (
            <button
              className="btn btn-primary"
              style={{ padding: '6px 13px', fontSize: '0.82rem' }}
              onClick={() => void onLaunchApp(feedback.app!)}
            >
              Launch {feedback.app.title} →
            </button>
          )}
        </div>
      )}

      {/* TAB 1: Curated Games & Apps Store */}
      {activeTab === 'curated' && (
        <div style={{ display: 'grid', gap: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div className="filter-tabs" role="tablist" aria-label="Store categories">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'free-web', label: 'Free Instant Web' },
                  { id: 'linux-dev', label: 'Linux Apps & Dev' },
                  { id: 'gpu-gaming', label: 'GPU Gaming' },
                  { id: 'windows-gpu', label: 'Windows GPU' }
                ] as const
              ).map((cat) => (
                <button
                  key={cat.id}
                  role="tab"
                  aria-selected={categoryFilter === cat.id}
                  className={`filter-tab ${categoryFilter === cat.id ? 'active' : ''}`}
                  onClick={() => setCategoryFilter(cat.id)}
                >
                  {cat.label}
                </button>
              ))}
            </div>
            <input
              type="search"
              className="pepper-input"
              style={{ minWidth: 200, maxWidth: 260, padding: '8px 14px', fontSize: '0.88rem' }}
              placeholder="Search Godot, Stardew, Web..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <div className="store-cards-grid">
            {filteredCurated.map((app) => {
              const isInstalled = installedIdSet.has(app.id);
              const needsParent = !isParent && kidNeedsApprovalForStoreApp(app, kidProfile);
              const isBusy = busyId === app.id;
              return (
                <article key={app.id} className={`store-card ${isInstalled ? 'store-card-installed' : ''}`}>
                  <div className="store-card-top" style={{ background: app.accentColor }}>
                    <span className="tile-tier-badge">{app.badgeLabel}</span>
                    {isInstalled ? (
                      <span className="installed-pill">Installed ✓</span>
                    ) : needsParent ? (
                      <span className="store-approval-pill">🔐 Parent Approval</span>
                    ) : null}
                  </div>
                  <div className="store-card-body">
                    <h3 className="tile-title" style={{ fontSize: '1.1rem' }}>{app.title}</h3>
                    <p className="tile-tagline" style={{ fontSize: '0.84rem' }}>{app.tagline}</p>
                    <div className="store-card-meta">
                      <span>{tierBadgeCost(app)}</span>
                      <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.72rem' }}>
                        {app.sourceType ?? app.streamProtocol}
                      </span>
                    </div>
                    <div className="store-card-actions">
                      {isInstalled ? (
                        <>
                          {onLaunchApp && (
                            <button
                              id={`store-launch-${app.id}`}
                              className="btn btn-primary"
                              style={{ padding: '7px 13px', fontSize: '0.82rem', flex: 1 }}
                              onClick={() => void onLaunchApp(app)}
                            >
                              ▶ Launch
                            </button>
                          )}
                          <button
                            id={`store-uninstall-${app.id}`}
                            className="btn btn-secondary"
                            style={{ padding: '7px 12px', fontSize: '0.8rem' }}
                            disabled={isBusy}
                            onClick={() => void handleUninstall(app.id, app.title)}
                          >
                            {isBusy ? '...' : 'Uninstall'}
                          </button>
                        </>
                      ) : (
                        <button
                          id={`store-install-${app.id}`}
                          className={needsParent ? 'btn btn-secondary' : 'btn btn-teal'}
                          style={{ padding: '8px 14px', fontSize: '0.84rem', width: '100%' }}
                          disabled={isBusy}
                          onClick={() => void handleInstallCurated(app)}
                        >
                          {isBusy
                            ? 'Installing...'
                            : needsParent
                              ? '🔐 Ask Parent to Install'
                              : '+ Install to Console'}
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: GitHub Repo Installer */}
      {activeTab === 'github' && (
        <div style={{ display: 'grid', gap: 16 }}>
          <div className="card-panel" style={{ padding: 20 }}>
            <h3 style={{ fontFamily: 'var(--font-display)', margin: '0 0 6px', fontSize: '1.2rem' }}>
              Install Any Open-Source GitHub Repo into a Cloud VM
            </h3>
            <p style={{ margin: '0 0 14px', color: 'var(--ink-secondary)', fontSize: '0.88rem' }}>
              Paste <code>owner/repo</code> or a full GitHub URL. PepperAi inspects its tech stack (Node, Python, Rust, Godot, Docker, HTML5) and generates safe VM hydration commands under <code>/workspace/apps</code>.
            </p>

            <form
              style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}
              onSubmit={(e) => {
                e.preventDefault();
                void handleInspectGithub();
              }}
            >
              <input
                id="github-repo-input"
                className="pepper-input"
                value={repoInput}
                onChange={(e) => setRepoInput(e.target.value)}
                placeholder="e.g. excalidraw/excalidraw or https://github.com/owner/repo"
              />
              <button
                id="inspect-github-btn"
                type="submit"
                className="btn btn-primary"
                disabled={inspectingRepo || !repoInput.trim()}
              >
                {inspectingRepo ? 'Inspecting...' : '🔍 Inspect Repo'}
              </button>
            </form>

            <div className="quick-prompts" style={{ marginTop: 12 }}>
              <span style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--ink-muted)', alignSelf: 'center' }}>
                Try:
              </span>
              {GITHUB_EXAMPLES.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  className="prompt-chip"
                  style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}
                  onClick={() => void handleInspectGithub(ex)}
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>

          {inspection && (
            <div className="dark-preview-card" id="github-inspect-preview">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 14, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                    <span className="telemetry-pill" style={{ background: 'rgba(16,185,129,0.2)', color: '#6ee7b7' }}>
                      Stack: {inspection.detectedStack}
                    </span>
                    <span className="telemetry-pill">★ {inspection.stars.toLocaleString()}</span>
                    <span className="telemetry-pill">{inspection.language}</span>
                    {!inspection.liveMetadata && (
                      <span className="telemetry-pill" style={{ background: 'rgba(245,158,11,0.22)', color: '#fde68a' }}>
                        Offline Recipe Mode
                      </span>
                    )}
                  </div>
                  <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.4rem', margin: 0, color: '#fff' }}>
                    {inspection.fullName}
                  </h3>
                  <p style={{ margin: '6px 0 0', color: '#cbd5e1', fontSize: '0.9rem' }}>{inspection.description}</p>
                </div>
                <button
                  id="install-github-repo-btn"
                  className="btn btn-primary"
                  disabled={busyId === 'github-install'}
                  onClick={() => void handleInstallGithub()}
                >
                  {busyId === 'github-install'
                    ? 'Installing...'
                    : isParent
                      ? '⚡ Install to Console'
                      : '🔐 Request Install to Console'}
                </button>
              </div>

              <div className="form-row-grid" style={{ marginTop: 14 }}>
                <label className="dark-field-label">
                  Display Name on Shelf
                  <input
                    className="dark-input"
                    value={githubTitle}
                    onChange={(e) => setGithubTitle(e.target.value)}
                  />
                </label>
                <label className="dark-field-label">
                  Cloud VM Compute Tier
                  <select
                    className="dark-input"
                    value={githubTier}
                    onChange={(e) => setGithubTier(e.target.value as ComputeTier)}
                  >
                    <option value="tier1-linux-cpu">Linux CPU VM • WebRTC (~$0.05/hr)</option>
                    <option value="tier2-linux-gpu">Linux GPU VM • Moonlight (~$0.39/hr)</option>
                    <option value="tier2-windows-gpu">Windows GPU VM • Moonlight (~$0.68/hr)</option>
                  </select>
                </label>
                <label className="dark-field-label">
                  Shelf Category
                  <select
                    className="dark-input"
                    value={githubCategory}
                    onChange={(e) => setGithubCategory(e.target.value as CatalogItem['category'])}
                  >
                    <option value="create">Create</option>
                    <option value="play">Play</option>
                    <option value="learn">Learn</option>
                    <option value="explore">Explore</option>
                  </select>
                </label>
              </div>

              <div className="code-recipe-box">
                <div style={{ fontSize: '0.74rem', color: '#38bdf8', fontWeight: 700, marginBottom: 6 }}>
                  GENERATED CLOUD VM HYDRATION COMMANDS (/workspace/apps)
                </div>
                {inspection.recipe.installCommands.map((cmd, i) => (
                  <div key={i} className="code-line">
                    <span style={{ color: '#f97316' }}>$</span> {cmd}
                  </div>
                ))}
                {inspection.recipe.launchCommand && (
                  <div className="code-line" style={{ color: '#86efac', marginTop: 6 }}>
                    <span style={{ color: '#22c55e' }}>▶</span> {inspection.recipe.launchCommand}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Custom Game / App / Web App */}
      {activeTab === 'custom' && (
        <form className="card-panel" style={{ padding: 20, display: 'grid', gap: 16 }} onSubmit={(e) => void handleInstallCustom(e)}>
          <div>
            <h3 style={{ fontFamily: 'var(--font-display)', margin: '0 0 6px', fontSize: '1.2rem' }}>
              Install by Steam AppID, Flatpak, APT, Winget, or Instant Web URL
            </h3>
            <p style={{ margin: 0, color: 'var(--ink-secondary)', fontSize: '0.86rem' }}>
              Pick a package source below. Free HTTPS web/WASM apps launch right inside the console viewport; desktop &amp; Steam titles hydrate onto your selected cloud VM.
            </p>
          </div>

          <div className="source-type-grid">
            {CUSTOM_SOURCES.map((src) => (
              <button
                key={src.id}
                type="button"
                className={`source-pill-card ${customSource === src.id ? 'active' : ''}`}
                onClick={() => handleSelectCustomSource(src.id)}
              >
                <span style={{ fontWeight: 800, fontSize: '0.86rem' }}>{src.label}</span>
                <span style={{ fontSize: '0.74rem', opacity: 0.8 }}>{src.badge}</span>
              </button>
            ))}
          </div>

          <div className="form-row-grid">
            <label className="field-label" style={{ gridColumn: 'span 2' }}>
              {activeSourceMeta.label} Identifier / URL
              <input
                id="custom-source-ref-input"
                className="pepper-input"
                value={customRef}
                onChange={(e) => setCustomRef(e.target.value)}
                placeholder={activeSourceMeta.placeholder}
                required
              />
              <span style={{ fontSize: '0.76rem', color: 'var(--ink-muted)', fontWeight: 500 }}>
                {activeSourceMeta.helper}{' '}
                <button
                  type="button"
                  className="inline-link-btn"
                  onClick={() => {
                    setCustomRef(activeSourceMeta.exampleRef);
                    if (!customTitle) setCustomTitle(activeSourceMeta.exampleTitle);
                  }}
                >
                  Fill example ({activeSourceMeta.exampleRef})
                </button>
              </span>
            </label>

            <label className="field-label">
              App Title (optional)
              <input
                id="custom-app-title-input"
                className="pepper-input"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                placeholder={activeSourceMeta.exampleTitle}
              />
            </label>

            <label className="field-label">
              Short Tagline (optional)
              <input
                className="pepper-input"
                value={customTagline}
                onChange={(e) => setCustomTagline(e.target.value)}
                placeholder="Describe what this app does..."
              />
            </label>

            <label className="field-label">
              Compute Tier
              <select
                className="pepper-input"
                value={customTier}
                onChange={(e) => setCustomTier(e.target.value as ComputeTier)}
              >
                <option value="tier0-local">Tier 0 • Instant Local Web ($0/hr)</option>
                <option value="tier1-linux-cpu">Tier 1 • Linux CPU VM (~$0.05/hr)</option>
                <option value="tier2-linux-gpu">Tier 2 • Linux GPU VM (~$0.39/hr)</option>
                <option value="tier2-windows-gpu">Tier 2 • Windows GPU VM (~$0.68/hr)</option>
              </select>
            </label>

            <label className="field-label">
              Console Shelf Category
              <select
                className="pepper-input"
                value={customCategory}
                onChange={(e) => setCustomCategory(e.target.value as CatalogItem['category'])}
              >
                <option value="play">Play</option>
                <option value="create">Create</option>
                <option value="learn">Learn</option>
                <option value="explore">Explore</option>
              </select>
            </label>

            {customSource !== 'web-app' && (
              <label className="field-label" style={{ gridColumn: 'span 2' }}>
                Custom Launch Command (optional)
                <input
                  className="pepper-input"
                  style={{ fontFamily: 'var(--font-mono)', fontSize: '0.86rem' }}
                  value={customLaunchCmd}
                  onChange={(e) => setCustomLaunchCmd(e.target.value)}
                  placeholder="Leave blank to use PepperAi's safe auto-generated command"
                />
              </label>
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button
              id="custom-install-submit-btn"
              type="submit"
              className="btn btn-primary"
              disabled={!customRef.trim() || busyId === 'custom-install'}
            >
              {busyId === 'custom-install'
                ? 'Installing...'
                : isParent
                  ? '+ Install Custom App'
                  : '🔐 Request Custom App Install'}
            </button>
          </div>
        </form>
      )}

      {/* Installed Custom Apps Strip */}
      {installedApps.length > 0 && (
        <div className="installed-strip">
          <div style={{ fontWeight: 800, fontSize: '0.84rem', color: 'var(--ink-secondary)', marginBottom: 8 }}>
            Currently Installed on Console Shelf ({installedApps.length})
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {installedApps.map((app) => (
              <div key={app.id} className="installed-chip-row">
                <span style={{ fontWeight: 700, fontSize: '0.82rem' }}>{app.title}</span>
                <span style={{ fontSize: '0.72rem', fontFamily: 'var(--font-mono)', color: 'var(--ink-muted)' }}>
                  {app.sourceType ?? 'custom'}
                </span>
                {onLaunchApp && (
                  <button
                    className="inline-link-btn"
                    style={{ color: 'var(--teal)' }}
                    onClick={() => void onLaunchApp(app)}
                  >
                    Launch
                  </button>
                )}
                <button
                  className="inline-link-btn"
                  style={{ color: 'var(--rose)' }}
                  disabled={busyId === app.id}
                  onClick={() => void handleUninstall(app.id, app.title)}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  if (mode === 'modal') {
    return (
      <div className="console-modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="App and Repo Store">
        {content}
      </div>
    );
  }

  return content;
}
