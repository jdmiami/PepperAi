import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CLOUD_PROVIDER_IDS,
  CLOUD_PROVIDER_META,
  createDefaultCloudProvidersState,
  type CloudProviderId,
  type CloudProviderMeta,
  type CloudProvidersState,
  type CloudProviderTestResult,
  type HarnessStatusSnapshot
} from '@pepperai/shared';
import { pepperApi } from '../api/client';

interface CloudProvidersPanelProps {
  initialState?: CloudProvidersState;
  onStateChanged?: (state: CloudProvidersState) => void;
  onOpenMiniBrowser?: (url: string) => void;
}

interface ProviderDraft {
  enabled: boolean;
  liveMode: boolean;
  credential: string;
  showCredential: boolean;
  endpoint: string;
  webrtcUrl: string;
  appName: string;
  region: string;
  gpuType: string;
  maxPricePerHourUsd: string;
}

const AUTO_TERMINATE_OPTIONS = [10, 15, 30, 60] as const;

const EXTRA_GPUAI_OPTIONS = [
  { id: 'rtx-4000-ada', label: 'NVIDIA RTX 4000 Ada (20 GB)', note: 'Efficient 1080p60 shaders & CAD' }
];

function getGpuOptionsForProvider(meta: CloudProviderMeta) {
  const base = meta.gpuOptions ?? [];
  if (meta.id !== 'gpuai') return base;
  const merged = [...base];
  for (const extra of EXTRA_GPUAI_OPTIONS) {
    if (!merged.some((opt) => opt.id === extra.id)) {
      merged.push(extra);
    }
  }
  return merged;
}

function buildDrafts(state: CloudProvidersState, metaList: CloudProviderMeta[]): Record<CloudProviderId, ProviderDraft> {
  const out = {} as Record<CloudProviderId, ProviderDraft>;
  for (const id of CLOUD_PROVIDER_IDS) {
    const meta = metaList.find((m) => m.id === id) ?? CLOUD_PROVIDER_META.find((m) => m.id === id)!;
    const status = state.providers[id];
    out[id] = {
      enabled: status?.enabled ?? true,
      liveMode: status?.liveMode ?? false,
      credential: '',
      showCredential: false,
      endpoint: status?.endpoint ?? meta.defaultEndpoint ?? '',
      webrtcUrl: status?.webrtcUrl ?? '',
      appName: status?.appName ?? meta.defaultAppName ?? '',
      region: status?.region ?? meta.defaultRegion ?? '',
      gpuType: status?.gpuType ?? meta.defaultGpuType ?? '',
      maxPricePerHourUsd:
        typeof status?.maxPricePerHourUsd === 'number'
          ? String(status.maxPricePerHourUsd)
          : typeof meta.defaultMaxPricePerHourUsd === 'number'
            ? String(meta.defaultMaxPricePerHourUsd)
            : ''
    };
  }
  return out;
}

const PROVIDER_DISPLAY_TITLE: Record<CloudProviderId, string> = {
  gpuai: 'GPU.ai Linux GPU',
  fly: 'Fly.io Linux CPU WebRTC',
  homelab: 'Home PC / Homelab Sunshine',
  'windows-gpu': 'Windows 11 GPU — TensorDock / AWS'
};

const PROVIDER_ICON: Record<CloudProviderId, string> = {
  gpuai: '⚡',
  fly: '🪶',
  homelab: '🏠',
  'windows-gpu': '🪟'
};

export function CloudProvidersPanel({
  initialState,
  onStateChanged,
  onOpenMiniBrowser
}: CloudProvidersPanelProps) {
  const [cloudState, setCloudState] = useState<CloudProvidersState>(
    () => initialState ?? createDefaultCloudProvidersState()
  );
  const [metaList, setMetaList] = useState<CloudProviderMeta[]>(CLOUD_PROVIDER_META);
  const [drafts, setDrafts] = useState<Record<CloudProviderId, ProviderDraft>>(() =>
    buildDrafts(initialState ?? createDefaultCloudProvidersState(), CLOUD_PROVIDER_META)
  );
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Partial<Record<CloudProviderId, CloudProviderTestResult>>>({});
  const [harness, setHarness] = useState<HarnessStatusSnapshot | null>(null);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  const onStateChangedRef = useRef(onStateChanged);
  onStateChangedRef.current = onStateChanged;

  const loadProviders = useCallback(async () => {
    try {
      const res = await pepperApi.fetchCloudProviders();
      setCloudState(res.state);
      const resolvedMeta = res.providers.length ? res.providers : CLOUD_PROVIDER_META;
      setMetaList(resolvedMeta);
      setDrafts((prev) => {
        const synced = buildDrafts(res.state, resolvedMeta);
        for (const id of CLOUD_PROVIDER_IDS) {
          if (prev[id]?.credential) {
            synced[id].credential = prev[id].credential;
            synced[id].showCredential = prev[id].showCredential;
          }
        }
        return synced;
      });
      onStateChangedRef.current?.(res.state);
    } catch (err) {
      setBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Unable to load Cloud & Streaming provider settings.'
      });
    }
  }, []);

  useEffect(() => {
    void loadProviders();
    void pepperApi.fetchHarnessStatus().then((snap) => setHarness(snap));
  }, [loadProviders]);

  const patchDraft = (id: CloudProviderId, patch: Partial<ProviderDraft>) => {
    setDrafts((prev) => ({
      ...prev,
      [id]: { ...prev[id], ...patch }
    }));
  };

  const applyState = (next: CloudProvidersState) => {
    setCloudState(next);
    onStateChangedRef.current?.(next);
  };

  const handleGlobalSettings = async (patch: { preferHomelabFirst?: boolean; autoTerminateMinutes?: number }) => {
    setBusyKey('global-settings');
    setBanner(null);
    try {
      const res = await pepperApi.updateCloudSettings(patch);
      applyState(res.state);
      setBanner({
        kind: 'ok',
        text:
          patch.preferHomelabFirst !== undefined
            ? patch.preferHomelabFirst
              ? 'Routing updated: Homelab / Home PC ($0/hr) is preferred before renting Cloud VMs.'
              : 'Routing updated: Sessions will route directly to configured Cloud VM providers.'
            : `Auto-terminate idle cloud VMs set to ${res.state.autoTerminateMinutes} minutes.`
      });
    } catch (err) {
      setBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to update global cloud routing settings.'
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveProvider = async (id: CloudProviderId, options?: { clearCredential?: boolean }) => {
    const draft = drafts[id];
    const meta = metaList.find((m) => m.id === id) ?? CLOUD_PROVIDER_META.find((m) => m.id === id)!;
    setBusyKey(`save-${id}`);
    setBanner(null);
    try {
      const parsedCap = draft.maxPricePerHourUsd.trim() ? Number(draft.maxPricePerHourUsd) : undefined;
      const res = await pepperApi.updateCloudProvider(id, {
        enabled: draft.enabled,
        liveMode: draft.liveMode,
        credential: options?.clearCredential ? undefined : draft.credential.trim() || undefined,
        clearCredential: options?.clearCredential,
        endpoint: draft.endpoint.trim(),
        webrtcUrl: meta.supportsWebRtcUrl ? draft.webrtcUrl.trim() : undefined,
        appName: meta.supportsAppName ? draft.appName.trim() : undefined,
        region: meta.supportsRegion ? draft.region.trim() : undefined,
        gpuType: meta.supportsGpuType ? draft.gpuType.trim() : undefined,
        maxPricePerHourUsd:
          typeof parsedCap === 'number' && Number.isFinite(parsedCap) && parsedCap >= 0 ? parsedCap : undefined
      });
      applyState(res.state);
      setDrafts((prev) => ({
        ...prev,
        [id]: {
          ...prev[id],
          enabled: res.provider.enabled,
          liveMode: res.provider.liveMode,
          credential: '',
          endpoint: res.provider.endpoint ?? prev[id].endpoint,
          webrtcUrl: res.provider.webrtcUrl ?? prev[id].webrtcUrl,
          appName: res.provider.appName ?? prev[id].appName,
          region: res.provider.region ?? prev[id].region,
          gpuType: res.provider.gpuType ?? prev[id].gpuType,
          maxPricePerHourUsd:
            typeof res.provider.maxPricePerHourUsd === 'number'
              ? String(res.provider.maxPricePerHourUsd)
              : prev[id].maxPricePerHourUsd
        }
      }));
      setBanner({
        kind: 'ok',
        text: options?.clearCredential
          ? `Cleared saved credential for ${PROVIDER_DISPLAY_TITLE[id]}.`
          : `${PROVIDER_DISPLAY_TITLE[id]} saved (${res.provider.liveMode ? (id === 'homelab' ? 'Live LAN Host' : 'Live Provisioning') : 'Safe Sandbox $0'}).`
      });
    } catch (err) {
      setBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : `Failed to save ${PROVIDER_DISPLAY_TITLE[id]}.`
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleTestProvider = async (id: CloudProviderId) => {
    setBusyKey(`test-${id}`);
    setBanner(null);
    try {
      const res = await pepperApi.testCloudProvider(id);
      setTestResults((prev) => ({ ...prev, [id]: res }));
      if (res.state) {
        applyState(res.state);
      } else if (res.provider) {
        applyState({
          ...cloudState,
          providers: { ...cloudState.providers, [id]: res.provider }
        });
      }
      setBanner({
        kind: res.ok ? 'ok' : 'warn',
        text: `${PROVIDER_DISPLAY_TITLE[id]} (${res.mode.toUpperCase()} • ${res.latencyMs}ms): ${res.message}`
      });
    } catch (err) {
      setBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : `Connection test failed for ${PROVIDER_DISPLAY_TITLE[id]}.`
      });
    } finally {
      setBusyKey(null);
    }
  };

  const liveCount = CLOUD_PROVIDER_IDS.filter((id) => cloudState.providers[id]?.liveMode).length;

  return (
    <div className="cloud-panel-wrap" id="cloud-providers-panel">
      {/* Global Routing & Cost Protection Bar */}
      <section className="cloud-global-bar" aria-label="Global Cloud Routing Controls">
        <div className="cloud-global-info">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span className="eyebrow-tag" style={{ color: '#5eead4' }}>
              Live Cloud &amp; Homelab Streaming Router
            </span>
            <span className={`cloud-mode-badge ${liveCount > 0 ? 'cloud-mode-live' : 'cloud-mode-sandbox'}`}>
              {liveCount > 0 ? `● ${liveCount} Provider${liveCount > 1 ? 's' : ''} in Live Mode` : '🛡️ All Providers in Safe Sandbox ($0)'}
            </span>
            {harness && (
              <span className="telemetry-pill" style={{ background: 'rgba(16,185,129,0.2)', color: '#86efac' }}>
                Thin Client: {harness.moonlightAvailable ? `Moonlight (${harness.moonlightBinary ?? 'ready'})` : 'WebRTC Ready'} •{' '}
                {harness.wireguardAvailable ? 'WireGuard OK' : 'No WG'}
              </span>
            )}
          </div>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.42rem', margin: '4px 0 2px' }}>
            Route Home PC ($0/hr) First, Rent Cloud GPUs Only When Needed
          </h2>
          <p style={{ margin: 0, fontSize: '0.84rem', color: '#cbd5e1' }}>
            Every cloud adapter starts in <strong>Safe Sandbox ($0)</strong> so kids never accidentally incur GPU spend until a parent explicitly flips Live Mode on.
          </p>
        </div>

        <div className="cloud-global-controls">
          <button
            id="toggle-prefer-homelab"
            type="button"
            className={`cloud-switch-card ${cloudState.preferHomelabFirst ? 'active' : ''}`}
            disabled={busyKey === 'global-settings'}
            onClick={() => void handleGlobalSettings({ preferHomelabFirst: !cloudState.preferHomelabFirst })}
            aria-pressed={cloudState.preferHomelabFirst}
          >
            <div style={{ textAlign: 'left' }}>
              <div style={{ fontWeight: 800, fontSize: '0.86rem' }}>Prefer Homelab PC First ($0/hr)</div>
              <div style={{ fontSize: '0.75rem', opacity: 0.8 }}>
                {cloudState.preferHomelabFirst
                  ? 'Active — routes to LAN Sunshine / Selkies before cloud'
                  : 'Off — routes directly to tier cloud providers'}
              </div>
            </div>
            <span className={`pill-toggle-track ${cloudState.preferHomelabFirst ? 'on' : ''}`}>
              <span className="pill-toggle-thumb" />
            </span>
          </button>

          <label className="cloud-idle-select-card">
            <span style={{ fontWeight: 800, fontSize: '0.8rem', color: '#cbd5e1' }}>
              Auto-Terminate Idle Cloud VMs
            </span>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
              {AUTO_TERMINATE_OPTIONS.map((mins) => (
                <button
                  key={mins}
                  id={`auto-terminate-${mins}`}
                  type="button"
                  disabled={busyKey === 'global-settings'}
                  className={`idle-min-chip ${cloudState.autoTerminateMinutes === mins ? 'active' : ''}`}
                  onClick={() => void handleGlobalSettings({ autoTerminateMinutes: mins })}
                >
                  {mins}m
                </button>
              ))}
            </div>
          </label>
        </div>
      </section>

      {banner && (
        <div
          id="cloud-panel-banner"
          className={`feedback-banner ${
            banner.kind === 'ok' ? 'feedback-ok' : banner.kind === 'warn' ? 'feedback-warn' : 'feedback-err'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" className="inline-link-btn" onClick={() => setBanner(null)}>
            Dismiss
          </button>
        </div>
      )}

      {/* 4 Provider Cards */}
      <div className="cloud-providers-grid">
        {CLOUD_PROVIDER_IDS.map((id) => {
          const meta = metaList.find((m) => m.id === id) ?? CLOUD_PROVIDER_META.find((m) => m.id === id)!;
          const status = cloudState.providers[id];
          const draft = drafts[id];
          const liveTest = testResults[id];
          const isSaving = busyKey === `save-${id}`;
          const isTesting = busyKey === `test-${id}`;
          const isHomelab = id === 'homelab';
          const gpuOptions = getGpuOptionsForProvider(meta);

          const hasUnsavedLiveToggle = draft.liveMode !== Boolean(status?.liveMode);
          const testLatency = liveTest?.latencyMs ?? status?.latencyMs;
          const testOk = liveTest ? liveTest.ok : status?.lastTestOk;
          const testReachable = liveTest ? liveTest.reachable : status?.lastTestOk;
          const testMessage = liveTest?.message ?? status?.lastTestMessage;
          const hasTestInfo = Boolean(liveTest || status?.lastTestedAt || testMessage);

          return (
            <article
              key={id}
              id={`cloud-card-${id}`}
              className={`cloud-provider-card ${draft.liveMode ? 'cloud-card-live' : ''}`}
              style={{ borderTopColor: meta.accentColor }}
            >
              {/* Card Header */}
              <div className="cloud-card-head">
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '1.25rem' }} aria-hidden="true">
                      {PROVIDER_ICON[id]}
                    </span>
                    <h3 className="tile-title" style={{ fontSize: '1.14rem' }}>
                      {PROVIDER_DISPLAY_TITLE[id]}
                    </h3>
                  </div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--ink-secondary)', marginTop: 3 }}>
                    {meta.role} • <strong style={{ fontFamily: 'var(--font-mono)' }}>{meta.estimatedHourlyRange}</strong>
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6, flexShrink: 0 }}>
                  <span className={`cloud-mode-badge ${draft.liveMode ? 'cloud-mode-live' : 'cloud-mode-sandbox'}`}>
                    {draft.liveMode
                      ? isHomelab
                        ? '● Live Real Host ($0)'
                        : '⚡ Live Provisioning'
                      : '🛡️ Safe Sandbox ($0)'}
                  </span>
                  <span className="ai-badge">{meta.badgeLabel}</span>
                </div>
              </div>

              <p style={{ margin: 0, fontSize: '0.83rem', color: 'var(--ink-secondary)', lineHeight: 1.44 }}>
                {meta.description}
              </p>

              {/* Safe Sandbox vs Live Provisioning Segmented Toggle */}
              <div className="cloud-safety-switch-box">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '0.78rem', fontWeight: 800, color: 'var(--ink-primary)' }}>
                    Provisioning Mode
                  </span>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.76rem', fontWeight: 700, color: 'var(--ink-secondary)', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={draft.enabled}
                      onChange={(e) => patchDraft(id, { enabled: e.target.checked })}
                    />
                    Adapter Enabled
                  </label>
                </div>

                <div className="mode-segment-group" role="group" aria-label={`${PROVIDER_DISPLAY_TITLE[id]} mode`}>
                  <button
                    id={`cloud-sandbox-btn-${id}`}
                    type="button"
                    className={`mode-segment-btn ${!draft.liveMode ? 'active-sandbox' : ''}`}
                    onClick={() => patchDraft(id, { liveMode: false })}
                  >
                    🛡️ Safe Sandbox ($0)
                  </button>
                  <button
                    id={`cloud-live-btn-${id}`}
                    type="button"
                    className={`mode-segment-btn ${draft.liveMode ? 'active-live' : ''}`}
                    onClick={() => patchDraft(id, { liveMode: true })}
                  >
                    {isHomelab ? '🏠 Live Real Host' : '⚡ Live Provisioning'}
                  </button>
                </div>

                {hasUnsavedLiveToggle && (
                  <div style={{ fontSize: '0.74rem', fontWeight: 700, color: 'var(--amber)' }}>
                    Mode changed — click &ldquo;Save Provider&rdquo; below to apply.
                  </div>
                )}
              </div>

              {/* Credential Field */}
              <div className="ai-subbox" style={{ display: 'grid', gap: 10 }}>
                <div className="field-label">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span>{meta.credentialLabel || 'API Credential'}</span>
                    {status?.configured && status.maskedCredential ? (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <span className="masked-pill">Saved: {status.maskedCredential}</span>
                        <button
                          id={`cloud-clear-cred-${id}`}
                          type="button"
                          className="inline-link-btn"
                          style={{ fontSize: '0.75rem', color: 'var(--rose)' }}
                          disabled={isSaving}
                          onClick={() => void handleSaveProvider(id, { clearCredential: true })}
                        >
                          Clear
                        </button>
                      </span>
                    ) : (
                      <span style={{ fontSize: '0.73rem', color: 'var(--ink-muted)' }}>
                        {meta.requiresCredential ? 'Not configured yet' : 'Optional'}
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      id={`cloud-credential-${id}`}
                      type={draft.showCredential ? 'text' : 'password'}
                      className="pepper-input"
                      style={{ minWidth: 0, padding: '8px 11px', fontSize: '0.84rem', fontFamily: 'var(--font-mono)' }}
                      value={draft.credential}
                      onChange={(e) => patchDraft(id, { credential: e.target.value })}
                      placeholder={
                        status?.configured
                          ? 'Enter new credential to rotate...'
                          : meta.credentialPlaceholder || 'Paste API key or token...'
                      }
                      autoComplete="off"
                    />
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: '7px 10px', fontSize: '0.82rem' }}
                      onClick={() => patchDraft(id, { showCredential: !draft.showCredential })}
                      title={draft.showCredential ? 'Hide credential' : 'Show credential'}
                    >
                      {draft.showCredential ? '🙈' : '👁'}
                    </button>
                  </div>
                </div>

                {/* Endpoint / Host / WebRTC URL */}
                <div className="cloud-fields-grid">
                  <label className="field-label">
                    <span>{isHomelab ? 'Sunshine Host IP / Hostname' : 'API Endpoint URL'}</span>
                    <input
                      id={`cloud-endpoint-${id}`}
                      type="text"
                      className="pepper-input"
                      style={{ minWidth: 0, padding: '8px 11px', fontSize: '0.83rem', fontFamily: 'var(--font-mono)' }}
                      value={draft.endpoint}
                      onChange={(e) => patchDraft(id, { endpoint: e.target.value })}
                      placeholder={isHomelab ? '192.168.1.50 or gaming-pc.local' : meta.defaultEndpoint || 'https://...'}
                    />
                  </label>

                  {meta.supportsWebRtcUrl && (
                    <label className="field-label">
                      <span>Selkies / WebRTC URL (Optional)</span>
                      <input
                        id={`cloud-webrtc-${id}`}
                        type="text"
                        className="pepper-input"
                        style={{ minWidth: 0, padding: '8px 11px', fontSize: '0.83rem', fontFamily: 'var(--font-mono)' }}
                        value={draft.webrtcUrl}
                        onChange={(e) => patchDraft(id, { webrtcUrl: e.target.value })}
                        placeholder="http://192.168.1.50:8080"
                      />
                    </label>
                  )}

                  {meta.supportsAppName && (
                    <label className="field-label">
                      <span>Fly App Name</span>
                      <input
                        id={`cloud-appname-${id}`}
                        type="text"
                        className="pepper-input"
                        style={{ minWidth: 0, padding: '8px 11px', fontSize: '0.83rem', fontFamily: 'var(--font-mono)' }}
                        value={draft.appName}
                        onChange={(e) => patchDraft(id, { appName: e.target.value })}
                        placeholder={meta.defaultAppName || 'pepperai-linux-cpu'}
                      />
                    </label>
                  )}

                  {meta.supportsRegion && (
                    <label className="field-label">
                      <span>Region</span>
                      {meta.regionOptions && meta.regionOptions.length > 0 ? (
                        <select
                          id={`cloud-region-${id}`}
                          className="pepper-input"
                          style={{ minWidth: 0, padding: '8px 10px', fontSize: '0.83rem' }}
                          value={draft.region}
                          onChange={(e) => patchDraft(id, { region: e.target.value })}
                        >
                          {meta.regionOptions.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          id={`cloud-region-${id}`}
                          type="text"
                          className="pepper-input"
                          style={{ minWidth: 0, padding: '8px 11px', fontSize: '0.83rem' }}
                          value={draft.region}
                          onChange={(e) => patchDraft(id, { region: e.target.value })}
                          placeholder="us-east-1"
                        />
                      )}
                    </label>
                  )}

                  {meta.supportsGpuType && (
                    <label className="field-label">
                      <span>GPU Model</span>
                      <select
                        id={`cloud-gpu-${id}`}
                        className="pepper-input"
                        style={{ minWidth: 0, padding: '8px 10px', fontSize: '0.83rem' }}
                        value={draft.gpuType}
                        onChange={(e) => patchDraft(id, { gpuType: e.target.value })}
                      >
                        {gpuOptions.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  {!isHomelab && (
                    <label className="field-label">
                      <span>Max Hourly Price Cap ($/hr)</span>
                      <input
                        id={`cloud-maxprice-${id}`}
                        type="number"
                        min="0"
                        max="10"
                        step="0.05"
                        className="pepper-input"
                        style={{ minWidth: 0, padding: '8px 11px', fontSize: '0.83rem', fontFamily: 'var(--font-mono)' }}
                        value={draft.maxPricePerHourUsd}
                        onChange={(e) => patchDraft(id, { maxPricePerHourUsd: e.target.value })}
                        placeholder="0.65"
                      />
                    </label>
                  )}
                </div>
              </div>

              {/* Connection Test Telemetry Box */}
              {hasTestInfo && (
                <div
                  id={`cloud-test-result-${id}`}
                  className={`cloud-test-box ${testOk ? 'ok' : 'warn'}`}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <strong>
                      {testOk
                        ? testReachable
                          ? '✓ Reachable & Ready'
                          : '✓ Sandbox Ready'
                        : '▲ Check Host / Key'}
                    </strong>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', fontFamily: 'var(--font-mono)', fontSize: '0.74rem' }}>
                      {typeof testLatency === 'number' && <span>{testLatency}ms</span>}
                      {liveTest?.mode && <span>• {liveTest.mode.toUpperCase()}</span>}
                    </div>
                  </div>
                  {testMessage && (
                    <div style={{ fontSize: '0.79rem', marginTop: 3, lineHeight: 1.38 }}>{testMessage}</div>
                  )}
                </div>
              )}

              {/* Card Footer Actions */}
              <div className="ai-card-footer">
                <button
                  id={`cloud-save-${id}`}
                  type="button"
                  className="btn btn-primary"
                  style={{ padding: '8px 14px', fontSize: '0.83rem' }}
                  disabled={isSaving || isTesting}
                  onClick={() => void handleSaveProvider(id)}
                >
                  {isSaving ? 'Saving...' : 'Save Provider'}
                </button>
                <button
                  id={`cloud-test-${id}`}
                  type="button"
                  className="btn btn-teal"
                  style={{ padding: '8px 14px', fontSize: '0.83rem' }}
                  disabled={isSaving || isTesting}
                  onClick={() => void handleTestProvider(id)}
                >
                  {isTesting ? 'Probing...' : 'Test Connection'}
                </button>
                {meta.portalUrl && (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    style={{ padding: '7px 10px', fontSize: '0.79rem', marginLeft: 'auto' }}
                    onClick={() => {
                      if (onOpenMiniBrowser) onOpenMiniBrowser(meta.portalUrl!);
                      else window.open(meta.portalUrl, '_blank', 'noopener,noreferrer');
                    }}
                  >
                    ↗ {meta.portalLabel || 'Open Portal'}
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
