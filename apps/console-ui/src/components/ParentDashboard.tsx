import { useCallback, useEffect, useState } from 'react';
import {
  AI_PROVIDER_META,
  CLOUD_PROVIDER_IDS,
  createDefaultCloudProvidersState,
  createDefaultHouseholdBranding,
  type AiProvidersState,
  type CloudProvidersState,
  type HouseholdBranding
} from '@pepperai/shared';
import { pepperApi, type ParentOverviewResponse } from '../api/client';
import { formatHour12 } from '../utils/branding';
import { AiAccountsPanel } from './AiAccountsPanel';
import { CloudProvidersPanel } from './CloudProvidersPanel';
import { FamilyBrandingPanel } from './FamilyBrandingPanel';
import { MiniBrowserModal } from './MiniBrowserModal';
import { StoreInstaller } from './StoreInstaller';

export type ParentTab = 'overview' | 'ai' | 'cloud' | 'store' | 'family' | 'browser';

interface ParentDashboardProps {
  initialTab?: ParentTab;
  branding?: HouseholdBranding;
  onBackToConsole: () => void;
  onAiStateChanged?: (state: AiProvidersState) => void;
  onBrandingChanged?: (branding: HouseholdBranding, householdName?: string) => void;
  onOpenMiniBrowserModal: (url: string) => void;
}

export function ParentDashboard({
  initialTab = 'overview',
  branding,
  onBackToConsole,
  onAiStateChanged,
  onBrandingChanged,
  onOpenMiniBrowserModal
}: ParentDashboardProps) {
  const [activeTab, setActiveTab] = useState<ParentTab>(initialTab);
  const [browserUrl, setBrowserUrl] = useState<string>('pepper://vault');
  const [data, setData] = useState<ParentOverviewResponse | null>(null);
  const [capInput, setCapInput] = useState('25');
  const [notice, setNotice] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const load = useCallback(async () => {
    try {
      setLoadError(null);
      const overview = await pepperApi.fetchParentOverview();
      setData(overview);
      setCapInput(String(overview.household.monthlyBudgetCapUsd));
      if (overview.household.aiProviders) {
        onAiStateChanged?.(overview.household.aiProviders);
      }
      const resolvedBranding = overview.branding ?? overview.household.branding;
      if (resolvedBranding) {
        onBrandingChanged?.(resolvedBranding, overview.household.name);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load Parent Companion Dashboard.');
    }
  }, [onAiStateChanged, onBrandingChanged]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleOpenMiniBrowserTab = useCallback(
    (url: string) => {
      setBrowserUrl(url);
      onOpenMiniBrowserModal(url);
    },
    [onOpenMiniBrowserModal]
  );

  const handleAiPanelStateChanged = useCallback(
    (nextState: AiProvidersState) => {
      onAiStateChanged?.(nextState);
      setData((prev) =>
        prev ? { ...prev, household: { ...prev.household, aiProviders: nextState } } : prev
      );
    },
    [onAiStateChanged]
  );

  const handleCloudPanelStateChanged = useCallback((nextCloud: CloudProvidersState) => {
    setData((prev) =>
      prev
        ? {
            ...prev,
            cloudProviders: nextCloud,
            household: { ...prev.household, cloudProviders: nextCloud }
          }
        : prev
    );
  }, []);

  const handleBrandingPanelSaved = useCallback(
    (nextBranding: HouseholdBranding, nextHouseholdName?: string) => {
      onBrandingChanged?.(nextBranding, nextHouseholdName);
      setData((prev) =>
        prev
          ? {
              ...prev,
              branding: nextBranding,
              household: {
                ...prev.household,
                name: nextHouseholdName || prev.household.name,
                branding: nextBranding
              }
            }
          : prev
      );
    },
    [onBrandingChanged]
  );

  if (loadError) {
    return (
      <main className="console-main">
        <div className="card-panel" style={{ maxWidth: 560, margin: '24px auto', textAlign: 'center' }}>
          <h1 className="section-title">Couldn&apos;t load Parent Dashboard</h1>
          <p style={{ color: 'var(--ink-secondary)' }}>{loadError}</p>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: 16 }}>
            <button className="btn btn-primary" onClick={() => void load()}>
              Retry
            </button>
            <button className="btn btn-secondary" onClick={onBackToConsole}>
              ← Back to Console OS
            </button>
          </div>
        </div>
      </main>
    );
  }

  if (!data) {
    return (
      <main className="console-main">
        <p>Loading Parent Companion Dashboard...</p>
      </main>
    );
  }

  const { household, providers, gpuAiCatalog, liveCloudProvisioning, catalog } = data;
  const pending = household.pendingApprovals.filter((a) => a.status === 'pending');
  const liveSessions = household.activeSessions.filter((s) => s.status === 'streaming' || s.status === 'hydrating');
  const spendPct = Math.min(
    100,
    household.monthlyBudgetCapUsd > 0 ? (household.monthlySpendUsd / household.monthlyBudgetCapUsd) * 100 : 100
  );
  const installedCount = household.installedApps?.length ?? 0;
  const activeAiId = household.aiProviders?.activeProvider ?? 'kid-safe-engine';
  const activeAiMeta = AI_PROVIDER_META[activeAiId];
  const cloudProvidersState: CloudProvidersState =
    data.cloudProviders ?? household.cloudProviders ?? createDefaultCloudProvidersState();
  const liveCloudCount = CLOUD_PROVIDER_IDS.filter((id) => cloudProvidersState.providers[id]?.liveMode).length;
  const kidProfiles = household.profiles.filter((p) => p.ageTier !== 'parent');
  const activeBranding =
    branding ?? data.branding ?? household.branding ?? createDefaultHouseholdBranding();

  const handleApproval = async (id: string, decision: 'approved' | 'denied', isInstall: boolean) => {
    const res = await pepperApi.resolveApproval(id, decision);
    if (decision === 'approved' && isInstall) {
      setNotice(
        res.installedApp
          ? `Approved & installed "${res.installedApp.title}" onto the Console Shelf!`
          : 'Install request approved and added to Console Shelf!'
      );
    } else {
      setNotice(`Request ${decision}!`);
    }
    await load();
  };

  const handleBudgetSave = async () => {
    await pepperApi.updateBudget({ monthlyBudgetCapUsd: Number(capInput) });
    setNotice('Monthly cloud GPU budget cap updated.');
    await load();
  };

  const toggleLiveMode = async () => {
    await pepperApi.updateBudget({ liveCloudProvisioning: !liveCloudProvisioning });
    setNotice(
      !liveCloudProvisioning
        ? 'Live Cloud Provisioning ENABLED (billable BYOK cloud VMs allowed within cap).'
        : 'Sandbox Mode ENABLED (all demos stay $0/hr).'
    );
    await load();
  };

  return (
    <main className="console-main" style={{ gap: 20 }}>
      <div className="section-header">
        <div>
          <span style={{ fontWeight: 800, fontSize: '0.8rem', color: 'var(--teal)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Parent Companion Portal • {activeBranding.consoleTitle}
          </span>
          <h1 className="section-title" style={{ fontSize: '1.82rem' }}>
            {household.name} — Controls, Cloud Streaming &amp; Family Studio
          </h1>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button
            className="btn btn-secondary"
            style={{ padding: '8px 14px', fontSize: '0.84rem' }}
            onClick={() => onOpenMiniBrowserModal('https://chatgpt.com')}
          >
            🌐 Pop-Out Mini Browser
          </button>
          <button id="back-to-console-btn" className="btn btn-primary" onClick={onBackToConsole}>
            ← Back to Console OS
          </button>
        </div>
      </div>

      {/* Organized 6-Tab Parent Navigation Bar (zero-wrap at 1280px, clean wrap below) */}
      <nav className="parent-nav-tabs" role="tablist" aria-label="Parent Portal Sections">
        <button
          id="parent-tab-overview"
          role="tab"
          aria-selected={activeTab === 'overview'}
          className={`parent-nav-tab ${activeTab === 'overview' ? 'active' : ''}`}
          onClick={() => setActiveTab('overview')}
        >
          <span>🛡️ Overview &amp; Approvals</span>
          {pending.length > 0 && <span className="nav-count-badge nav-count-amber">{pending.length}</span>}
        </button>

        <button
          id="parent-tab-ai"
          role="tab"
          aria-selected={activeTab === 'ai'}
          className={`parent-nav-tab ${activeTab === 'ai' ? 'active' : ''}`}
          onClick={() => setActiveTab('ai')}
        >
          <span>🧠 AI Accounts &amp; Keys</span>
          <span className="nav-count-badge" style={{ background: activeAiMeta.accentColor, color: '#fff' }}>
            {activeAiMeta.shortName}
          </span>
        </button>

        <button
          id="parent-tab-cloud"
          role="tab"
          aria-selected={activeTab === 'cloud'}
          className={`parent-nav-tab ${activeTab === 'cloud' ? 'active' : ''}`}
          onClick={() => setActiveTab('cloud')}
        >
          <span>☁️ Cloud &amp; Streaming</span>
          <span
            className={`nav-count-badge ${liveCloudCount > 0 ? 'nav-count-green' : ''}`}
          >
            {liveCloudCount > 0 ? `${liveCloudCount} Live` : 'Sandbox'}
          </span>
        </button>

        <button
          id="parent-tab-store"
          role="tab"
          aria-selected={activeTab === 'store'}
          className={`parent-nav-tab ${activeTab === 'store' ? 'active' : ''}`}
          onClick={() => setActiveTab('store')}
        >
          <span>📦 App &amp; Repo Store</span>
          <span className="nav-count-badge">{installedCount}</span>
        </button>

        <button
          id="parent-tab-family"
          role="tab"
          aria-selected={activeTab === 'family'}
          className={`parent-nav-tab ${activeTab === 'family' ? 'active' : ''}`}
          onClick={() => setActiveTab('family')}
        >
          <span>👨‍👩‍👧 Family &amp; Branding</span>
          <span className="nav-count-badge">{kidProfiles.length}</span>
        </button>

        <button
          id="parent-tab-browser"
          role="tab"
          aria-selected={activeTab === 'browser'}
          className={`parent-nav-tab ${activeTab === 'browser' ? 'active' : ''}`}
          onClick={() => setActiveTab('browser')}
        >
          <span>🌐 Mini Browser &amp; Vault</span>
          <span className="nav-count-badge">{household.vaultConfigured ? '🔒 Ready' : 'Setup'}</span>
        </button>
      </nav>

      {notice && (
        <div
          style={{
            padding: '12px 16px',
            borderRadius: 14,
            background: 'var(--leaf-soft)',
            border: '1px solid rgba(21,128,61,0.28)',
            color: 'var(--leaf)',
            fontWeight: 700,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center'
          }}
        >
          <span>{notice}</span>
          <button className="inline-link-btn" onClick={() => setNotice(null)}>Dismiss</button>
        </div>
      )}

      {/* TAB 1: Overview & Approvals */}
      {activeTab === 'overview' && (
        <div style={{ display: 'grid', gap: 20 }}>
          {/* Top KPI Strip */}
          <section className="stat-strip">
            <div className="stat-box">
              <div className="stat-label">Monthly Cloud VM Spend</div>
              <div className="stat-value">
                ${household.monthlySpendUsd.toFixed(2)}{' '}
                <span style={{ fontSize: '0.95rem', color: 'var(--ink-muted)' }}>/ ${household.monthlyBudgetCapUsd.toFixed(2)}</span>
              </div>
              <div className="progress-track">
                <div className={`progress-fill ${spendPct < 75 ? 'done' : ''}`} style={{ width: `${spendPct}%` }} />
              </div>
            </div>

            <div className="stat-box">
              <div className="stat-label">Pending Kid Requests</div>
              <div className="stat-value" style={{ color: pending.length > 0 ? 'var(--amber)' : 'var(--leaf)' }}>
                {pending.length}
              </div>
              <div style={{ fontSize: '0.82rem', color: 'var(--ink-secondary)' }}>Launch &amp; Install approvals below</div>
            </div>

            <div className="stat-box">
              <div className="stat-label">Active AI Brain</div>
              <div className="stat-value" style={{ fontSize: '1.35rem', color: activeAiMeta.accentColor }}>
                {activeAiMeta.shortName}
              </div>
              <button
                className="inline-link-btn"
                style={{ fontSize: '0.8rem', marginTop: 4 }}
                onClick={() => setActiveTab('ai')}
              >
                Configure ChatGPT / Gemini →
              </button>
            </div>

            <div className="stat-box">
              <div className="stat-label">Paired Thin Clients / VMs</div>
              <div className="stat-value">
                {household.devices.filter((d) => d.online).length}{' '}
                <span style={{ fontSize: '0.95rem', color: 'var(--ink-muted)' }}>• {liveSessions.length} active</span>
              </div>
              <div style={{ fontSize: '0.82rem', color: 'var(--ink-secondary)' }}>
                Pairing: <strong style={{ fontFamily: 'var(--font-mono)' }}>{household.pairingCode}</strong>
              </div>
            </div>
          </section>

          <div className="parent-grid">
            {/* 1-Tap App Launch & Install Approvals */}
            <section className="card-panel">
              <h2 className="section-title" style={{ fontSize: '1.3rem', marginBottom: 14 }}>
                Pending Kid Requests ({pending.length})
              </h2>
              {pending.length === 0 ? (
                <p style={{ color: 'var(--ink-secondary)', margin: 0 }}>
                  All caught up! No pending game launch or app install requests.
                </p>
              ) : (
                <div style={{ display: 'grid', gap: 12 }}>
                  {pending.map((item) => {
                    const isInstall = item.kind === 'install' || Boolean(item.installRequest);
                    return (
                      <div key={item.id} className="step-item">
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                          <span
                            className="ai-badge"
                            style={{
                              background: isInstall ? 'var(--pepper-soft)' : 'var(--sky-soft)',
                              color: isInstall ? 'var(--pepper)' : 'var(--sky)'
                            }}
                          >
                            {isInstall ? '📦 Install Request' : '🚀 Launch Request'}
                          </span>
                          <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.74rem', color: 'var(--ink-muted)' }}>
                            {item.computeTier}
                          </span>
                        </div>
                        <div style={{ fontWeight: 700 }}>
                          {item.kidName} {isInstall ? 'wants to install' : 'wants to play'} {item.appTitle}
                        </div>
                        <div style={{ fontSize: '0.84rem', color: 'var(--ink-secondary)', margin: '4px 0 8px' }}>
                          {item.requestedReason}
                        </div>
                        {isInstall && item.installRequest?.sourceRef && (
                          <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.76rem', color: 'var(--teal)', marginBottom: 10 }}>
                            Source: {item.installRequest.sourceType} → {item.installRequest.sourceRef}
                          </div>
                        )}
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button
                            id={`approve-${item.id}`}
                            className="btn btn-teal"
                            style={{ padding: '8px 14px', fontSize: '0.84rem' }}
                            onClick={() => void handleApproval(item.id, 'approved', isInstall)}
                          >
                            {isInstall ? 'Approve & Install' : 'Approve'}
                          </button>
                          <button
                            className="btn btn-secondary"
                            style={{ padding: '8px 14px', fontSize: '0.84rem' }}
                            onClick={() => void handleApproval(item.id, 'denied', isInstall)}
                          >
                            Deny
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Budget Cap & Provisioning Safety Switch */}
            <section className="card-panel">
              <h2 className="section-title" style={{ fontSize: '1.3rem', marginBottom: 14 }}>
                Cloud Budget Cap &amp; Safety Guard
              </h2>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 14 }}>
                <input
                  type="number"
                  min="0"
                  step="5"
                  value={capInput}
                  onChange={(e) => setCapInput(e.target.value)}
                  className="pepper-input"
                  style={{ minWidth: 110, maxWidth: 150 }}
                />
                <button className="btn btn-primary" onClick={() => void handleBudgetSave()}>
                  Save Monthly Cap ($)
                </button>
              </div>
              <p style={{ fontSize: '0.88rem', color: 'var(--ink-secondary)', margin: '0 0 14px' }}>
                When spend reaches the cap, active cloud VMs flush saves and auto-suspend while free Tier 0 Local apps stay playable.
              </p>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button className={liveCloudProvisioning ? 'btn btn-danger' : 'btn btn-secondary'} onClick={() => void toggleLiveMode()}>
                  {liveCloudProvisioning ? '⚡ Live BYOK Cloud VMs: ON (Click for Sandbox)' : '🛡️ Safe Sandbox Mode: ON ($0 Demos)'}
                </button>
                <button
                  type="button"
                  className="btn btn-teal"
                  style={{ padding: '9px 14px', fontSize: '0.84rem' }}
                  onClick={() => setActiveTab('cloud')}
                >
                  ☁️ Configure Cloud &amp; Homelab →
                </button>
              </div>
            </section>

            {/* Kid Profiles Quick Summary */}
            <section className="card-panel">
              <div className="section-header" style={{ marginBottom: 14 }}>
                <h2 className="section-title" style={{ fontSize: '1.3rem' }}>
                  Kid Profiles &amp; Playtime Limits
                </h2>
                <button
                  type="button"
                  className="inline-link-btn"
                  style={{ fontSize: '0.82rem' }}
                  onClick={() => setActiveTab('family')}
                >
                  Open Family &amp; Branding Studio →
                </button>
              </div>
              <div style={{ display: 'grid', gap: 12 }}>
                {kidProfiles.map((p) => (
                  <div key={p.id} className="step-item" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <div>
                      <div style={{ fontWeight: 700 }}>
                        {p.avatarEmoji} {p.name} (Age {p.age} • {p.ageTier})
                      </div>
                      <div style={{ fontSize: '0.82rem', color: 'var(--ink-secondary)' }}>
                        {p.usedMinutesToday} / {p.dailyLimitMinutes} min today •{' '}
                        {p.schedule?.enabled
                          ? `🌙 ${formatHour12(p.schedule.startHour)}–${formatHour12(p.schedule.endHour)}`
                          : `Bedtime ${formatHour12(p.bedtimeHour)}`}
                      </div>
                    </div>
                    <button
                      className="btn btn-secondary"
                      style={{ padding: '7px 12px', fontSize: '0.8rem' }}
                      onClick={async () => {
                        await pepperApi.updateProfileLimits(p.id, { dailyLimitMinutes: p.dailyLimitMinutes + 15 });
                        setNotice(`Added +15 bonus minutes for ${p.name}!`);
                        await load();
                      }}
                    >
                      +15m Bonus
                    </button>
                  </div>
                ))}
              </div>

              <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--border-subtle)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span style={{ fontSize: '0.82rem', color: 'var(--ink-secondary)' }}>
                  Customize avatars, 4-symbol PINs, quiet hours, pinned favorites, and console theme.
                </span>
                <button
                  type="button"
                  className="btn btn-teal"
                  style={{ padding: '8px 14px', fontSize: '0.83rem' }}
                  onClick={() => setActiveTab('family')}
                >
                  👨‍👩‍👧 Manage Profiles &amp; Branding →
                </button>
              </div>
            </section>

            {/* Active VM Sessions & Paired Devices */}
            <section className="card-panel">
              <h2 className="section-title" style={{ fontSize: '1.3rem', marginBottom: 14 }}>
                Live Cloud Sessions &amp; Paired Thin Clients
              </h2>
              {liveSessions.length > 0 && (
                <div style={{ display: 'grid', gap: 10, marginBottom: 16 }}>
                  {liveSessions.map((s) => (
                    <div key={s.id} className="step-item" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                      <div>
                        <div style={{ fontWeight: 700 }}>
                          {s.kidName} • {s.appTitle}
                        </div>
                        <div style={{ fontSize: '0.8rem', fontFamily: 'var(--font-mono)', color: 'var(--ink-secondary)' }}>
                          {s.providerId} ({s.providerInstanceId}) • ${s.accruedCostUsd.toFixed(4)}
                        </div>
                      </div>
                      <button
                        className="btn btn-danger"
                        style={{ padding: '7px 12px', fontSize: '0.8rem' }}
                        onClick={async () => {
                          await pepperApi.suspendSession(s.id);
                          setNotice(`Saved & suspended ${s.appTitle}.`);
                          await load();
                        }}
                      >
                        Suspend
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div style={{ display: 'grid', gap: 10 }}>
                {household.devices.map((d) => (
                  <div key={d.id} className="step-item">
                    <div style={{ fontWeight: 700 }}>
                      🟢 {d.name} <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.76rem', color: 'var(--teal)' }}>[{d.bootMode}]</span>
                    </div>
                    <div style={{ fontSize: '0.8rem', color: 'var(--ink-secondary)' }}>{d.hardwareSummary}</div>
                  </div>
                ))}
              </div>
              <button
                className="btn btn-secondary"
                style={{ marginTop: 12, fontSize: '0.84rem' }}
                onClick={async () => {
                  const res = await pepperApi.regeneratePairingCode();
                  setNotice(`New thin-client pairing code generated: ${res.pairingCode}`);
                  await load();
                }}
              >
                Rotate Pairing Code ({household.pairingCode})
              </button>
            </section>
          </div>

          {/* Pluggable Multi-Cloud Broker + Live GPU.ai Catalog */}
          <section className="card-panel">
            <div className="section-header" style={{ marginBottom: 14 }}>
              <h2 className="section-title" style={{ fontSize: '1.3rem' }}>
                Multi-Cloud + Homelab VM Broker (BYOK)
              </h2>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span className="status-chip">GPU.ai Catalog: {gpuAiCatalog.source}</span>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ padding: '6px 12px', fontSize: '0.8rem' }}
                  onClick={() => setActiveTab('cloud')}
                >
                  Configure Keys &amp; Test →
                </button>
              </div>
            </div>
            <table className="table-clean">
              <thead>
                <tr>
                  <th>Adapter</th>
                  <th>Guest OS</th>
                  <th>Est. Rate</th>
                  <th>Suspend/Resume</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {providers.map((prov) => (
                  <tr key={prov.id}>
                    <td>
                      <strong>{prov.name}</strong>
                      <div style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>{prov.description}</div>
                    </td>
                    <td style={{ textTransform: 'capitalize' }}>{prov.guestOs}</td>
                    <td style={{ fontFamily: 'var(--font-mono)' }}>{prov.estimatedHourlyRange}</td>
                    <td>{prov.supportsSuspendResume ? 'Yes' : 'Ephemeral + Cloud Saves'}</td>
                    <td>
                      <span className="status-chip">
                        {prov.configured ? (prov.mode === 'live' ? '⚡ Live Mode' : '🛡️ Key Ready (Sandbox)') : 'Configure in Cloud Tab'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {gpuAiCatalog.types.length > 0 && (
              <div style={{ marginTop: 16, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {gpuAiCatalog.types.slice(0, 6).map((t) => (
                  <span key={t.gpu_type} className="status-chip" style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}>
                    {t.gpu_type}
                    {t.vram_gb ? ` (${t.vram_gb}GB)` : ''}
                    {typeof t.min_price_per_hour === 'number' ? ` • $${t.min_price_per_hour.toFixed(2)}/hr` : ''}
                  </span>
                ))}
              </div>
            )}
          </section>

          {/* Kid-Safe AI Activity Log */}
          <section className="card-panel">
            <h2 className="section-title" style={{ fontSize: '1.3rem', marginBottom: 14 }}>
              Kid-Safe AI &amp; Session Activity Feed
            </h2>
            <div style={{ display: 'grid', gap: 8 }}>
              {household.activityLog.slice(0, 10).map((entry) => (
                <div
                  key={entry.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 12,
                    padding: '9px 12px',
                    borderRadius: 12,
                    background: entry.flagged ? 'var(--rose-soft)' : 'var(--bg-canvas)',
                    fontSize: '0.86rem'
                  }}
                >
                  <div>
                    <strong>{entry.kidName}</strong>: {entry.summary}
                  </div>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.74rem', color: 'var(--ink-muted)', flexShrink: 0 }}>
                    {new Date(entry.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: AI Accounts & Keys */}
      {activeTab === 'ai' && (
        <AiAccountsPanel
          mode="panel"
          onOpenMiniBrowser={handleOpenMiniBrowserTab}
          onAiStateChanged={handleAiPanelStateChanged}
        />
      )}

      {/* TAB 3: Cloud & Streaming */}
      {activeTab === 'cloud' && (
        <CloudProvidersPanel
          initialState={cloudProvidersState}
          onOpenMiniBrowser={handleOpenMiniBrowserTab}
          onStateChanged={handleCloudPanelStateChanged}
        />
      )}

      {/* TAB 4: App & Repo Store */}
      {activeTab === 'store' && (
        <StoreInstaller
          mode="panel"
          isParent={true}
          onCatalogChanged={load}
          onLaunchApp={(app) => {
            if (app.webAppUrl) {
              handleOpenMiniBrowserTab(app.webAppUrl);
            } else {
              onBackToConsole();
            }
          }}
        />
      )}

      {/* TAB 5: Family & Branding */}
      {activeTab === 'family' && (
        <FamilyBrandingPanel
          householdName={household.name}
          branding={activeBranding}
          profiles={household.profiles}
          catalog={catalog}
          onBrandingSaved={handleBrandingPanelSaved}
          onProfilesChanged={load}
        />
      )}

      {/* TAB 6: Mini Browser & Vault */}
      {activeTab === 'browser' && (
        <MiniBrowserModal
          mode="panel"
          initialUrl={browserUrl}
          onAiProviderUpdated={(nextState) => {
            if (nextState) onAiStateChanged?.(nextState);
            void load();
          }}
        />
      )}
    </main>
  );
}
