import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AI_PROVIDER_LIST,
  AI_PROVIDER_META,
  createDefaultAiProvidersState,
  type AiProviderId,
  type AiProvidersState
} from '@pepperai/shared';
import { pepperApi, type TestAiProviderResponse } from '../api/client';

interface AiAccountsPanelProps {
  mode?: 'panel' | 'modal';
  onOpenMiniBrowser: (url: string) => void;
  onAiStateChanged?: (state: AiProvidersState) => void;
  onClose?: () => void;
}

interface ProviderDraft {
  apiKey: string;
  model: string;
  baseUrl: string;
  accountEmail: string;
  showKey: boolean;
  showBridge: boolean;
}

const OTHER_PROVIDER_ORDER: AiProviderId[] = [
  'openai',
  'gpuai',
  'anthropic',
  'custom',
  'kid-safe-engine'
];

const CUSTOM_PRESETS = [
  { label: 'Ollama (Local)', baseUrl: 'http://localhost:11434/v1', model: 'llama3.2' },
  { label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini' },
  { label: 'LM Studio', baseUrl: 'http://localhost:1234/v1', model: 'local-model' }
];

function buildInitialDrafts(state: AiProvidersState): Record<AiProviderId, ProviderDraft> {
  const out = {} as Record<AiProviderId, ProviderDraft>;
  for (const meta of AI_PROVIDER_LIST) {
    const status = state.providers[meta.id];
    out[meta.id] = {
      apiKey: '',
      model: status?.model || meta.defaultModel,
      baseUrl: status?.baseUrl || meta.defaultBaseUrl || '',
      accountEmail: status?.accountEmail || '',
      showKey: false,
      showBridge: false
    };
  }
  return out;
}

export function AiAccountsPanel({
  mode = 'panel',
  onOpenMiniBrowser,
  onAiStateChanged,
  onClose
}: AiAccountsPanelProps) {
  const [aiState, setAiState] = useState<AiProvidersState>(() => createDefaultAiProvidersState());
  const [drafts, setDrafts] = useState<Record<AiProviderId, ProviderDraft>>(() =>
    buildInitialDrafts(createDefaultAiProvidersState())
  );
  const [busyProvider, setBusyProvider] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Partial<Record<AiProviderId, TestAiProviderResponse>>>({});
  const [banner, setBanner] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  const onAiStateChangedRef = useRef(onAiStateChanged);
  onAiStateChangedRef.current = onAiStateChanged;

  const loadProviders = useCallback(async () => {
    try {
      const res = await pepperApi.fetchAiProviders();
      setAiState(res.state);
      setDrafts((prev) => {
        const next = { ...prev };
        for (const meta of AI_PROVIDER_LIST) {
          const st = res.state.providers[meta.id];
          next[meta.id] = {
            ...next[meta.id],
            model: st?.model || meta.defaultModel,
            baseUrl: st?.baseUrl || meta.defaultBaseUrl || '',
            accountEmail: st?.accountEmail || next[meta.id]?.accountEmail || ''
          };
        }
        return next;
      });
      onAiStateChangedRef.current?.(res.state);
    } catch {
      // Keep default state gracefully
    }
  }, []);

  useEffect(() => {
    void loadProviders();
  }, [loadProviders]);

  useEffect(() => {
    if (mode !== 'modal' || !onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, onClose]);

  const patchDraft = (providerId: AiProviderId, patch: Partial<ProviderDraft>) => {
    setDrafts((prev) => ({
      ...prev,
      [providerId]: { ...prev[providerId], ...patch }
    }));
  };

  const applyStateUpdate = (nextState: AiProvidersState) => {
    setAiState(nextState);
    onAiStateChangedRef.current?.(nextState);
  };

  const handleSaveProvider = async (
    providerId: AiProviderId,
    options?: { setActive?: boolean; clearApiKey?: boolean; accountConnected?: boolean }
  ) => {
    const draft = drafts[providerId];
    setBusyProvider(providerId);
    setBanner(null);
    try {
      const payload = {
        apiKey: draft.apiKey.trim() || undefined,
        clearApiKey: options?.clearApiKey,
        model: draft.model.trim() || AI_PROVIDER_META[providerId].defaultModel,
        baseUrl: draft.baseUrl.trim() || undefined,
        accountConnected: options?.accountConnected,
        accountEmail: draft.accountEmail.trim() || undefined,
        setActive: options?.setActive
      };
      const res = await pepperApi.updateAiProvider(providerId, payload);
      applyStateUpdate(res.state);
      patchDraft(providerId, { apiKey: '' });
      const meta = AI_PROVIDER_META[providerId];
      setBanner({
        kind: 'ok',
        text: options?.clearApiKey
          ? `Cleared saved key for ${meta.name}.`
          : options?.setActive
            ? `${meta.name} saved and activated as Pepper's active AI brain!`
            : `Updated ${meta.name} settings.`
      });
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to update AI provider.' });
    } finally {
      setBusyProvider(null);
    }
  };

  const handleActivate = async (providerId: AiProviderId) => {
    setBusyProvider(providerId);
    setBanner(null);
    try {
      const res = await pepperApi.setActiveAiProvider(providerId);
      applyStateUpdate(res.state);
      setBanner({ kind: 'ok', text: `Switched Pepper's active AI brain to ${AI_PROVIDER_META[providerId].name}!` });
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Could not switch AI provider.' });
    } finally {
      setBusyProvider(null);
    }
  };

  const handleTest = async (providerId: AiProviderId) => {
    setBusyProvider(`test-${providerId}`);
    setBanner(null);
    try {
      const res = await pepperApi.testAiProvider(providerId);
      setTestResults((prev) => ({ ...prev, [providerId]: res }));
      if (res.state) {
        applyStateUpdate(res.state);
      } else if (res.status) {
        const merged: AiProvidersState = {
          ...aiState,
          providers: { ...aiState.providers, [providerId]: res.status }
        };
        applyStateUpdate(merged);
      }
      setBanner({
        kind: res.ok ? 'ok' : 'warn',
        text: `${AI_PROVIDER_META[providerId].shortName}: ${res.message}${res.latencyMs ? ` (${res.latencyMs}ms)` : ''}`
      });
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Connection test failed.' });
    } finally {
      setBusyProvider(null);
    }
  };

  const activeMeta = AI_PROVIDER_META[aiState.activeProvider];
  const activeStatus = aiState.providers[aiState.activeProvider];
  const chatGptMeta = AI_PROVIDER_META['chatgpt-account'];
  const chatGptStatus = aiState.providers['chatgpt-account'];
  const chatGptDraft = drafts['chatgpt-account'];
  const geminiMeta = AI_PROVIDER_META.gemini;
  const geminiStatus = aiState.providers.gemini;
  const geminiDraft = drafts.gemini;

  const renderTestBadge = (providerId: AiProviderId) => {
    const live = testResults[providerId];
    const st = aiState.providers[providerId];
    if (live) {
      return (
        <span className={`test-pill ${live.ok ? 'test-pill-ok' : 'test-pill-warn'}`}>
          {live.ok ? '● Connected' : '▲ Check Config'} • {live.latencyMs}ms
        </span>
      );
    }
    if (st?.lastTestedAt) {
      return (
        <span className={`test-pill ${st.lastTestOk ? 'test-pill-ok' : 'test-pill-warn'}`}>
          {st.lastTestOk ? '● Verified' : '▲ Needs Attention'}
        </span>
      );
    }
    return null;
  };

  const content = (
    <div
      className={mode === 'modal' ? 'console-modal-card console-modal-wide' : 'ai-hub-wrap'}
      onClick={(e) => e.stopPropagation()}
    >
      {mode === 'modal' && (
        <div className="modal-header-bar">
          <div>
            <span className="eyebrow-tag" style={{ color: 'var(--teal)' }}>Multi-AI Brain &amp; Accounts Hub</span>
            <h2 className="section-title" style={{ fontSize: '1.55rem' }}>Connect ChatGPT, Gemini, Claude &amp; Local AI</h2>
          </div>
          {onClose && (
            <button id="close-ai-modal-btn" className="btn btn-secondary" style={{ padding: '7px 14px' }} onClick={onClose}>
              ✕ Close
            </button>
          )}
        </div>
      )}

      {/* Active AI Brain Hero Banner */}
      <section className="active-ai-banner" style={{ borderColor: activeMeta.accentColor }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <div className="active-ai-orb" style={{ background: activeMeta.accentColor }}>
            🧠
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: '0.74rem', fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#94a3b8' }}>
                Active Pepper AI Brain
              </span>
              <span className="telemetry-pill" style={{ background: 'rgba(34,197,94,0.2)', color: '#86efac' }}>
                ● {activeStatus?.accountConnected ? 'Subscription Signed In' : activeStatus?.configured ? 'Ready' : 'Fallback Active'}
              </span>
              {activeStatus?.maskedKey && (
                <span className="telemetry-pill" style={{ fontFamily: 'var(--font-mono)' }}>
                  Key: {activeStatus.maskedKey}
                </span>
              )}
            </div>
            <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.45rem', margin: '4px 0 2px', color: '#fff' }}>
              {activeMeta.name}{' '}
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.86rem', color: '#cbd5e1', fontWeight: 600 }}>
                ({activeStatus?.model || activeMeta.defaultModel})
              </span>
            </h3>
            <p style={{ margin: 0, fontSize: '0.84rem', color: '#cbd5e1' }}>
              All API keys stay encrypted on the Control Plane (<code>0600</code> permissions) — never leaked to the browser.
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button
            className="btn btn-secondary"
            style={{ padding: '8px 14px', fontSize: '0.84rem' }}
            disabled={busyProvider === `test-${aiState.activeProvider}`}
            onClick={() => void handleTest(aiState.activeProvider)}
          >
            {busyProvider === `test-${aiState.activeProvider}` ? 'Testing...' : '⚡ Test Active Brain'}
          </button>
          <button
            id="ai-hub-open-vault-btn"
            className="btn btn-teal"
            style={{ padding: '8px 14px', fontSize: '0.84rem' }}
            onClick={() => onOpenMiniBrowser('pepper://vault')}
          >
            🌐 Mini Browser &amp; Key Vault
          </button>
        </div>
      </section>

      {banner && <div className={`feedback-banner feedback-${banner.kind}`}>{banner.text}</div>}

      {/* FEATURED ROW: ChatGPT Subscription Account + Google Gemini */}
      <div className="ai-featured-grid">
        {/* 1. ChatGPT Subscription Account Card (Featured) */}
        <article
          id="ai-card-chatgpt-account"
          className={`ai-provider-card ai-featured-card ${aiState.activeProvider === 'chatgpt-account' ? 'ai-card-active' : ''}`}
          style={{ borderTopColor: chatGptMeta.accentColor }}
        >
          <div className="ai-card-head">
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span className="ai-badge" style={{ background: '#ecfdf5', color: '#047857' }}>
                  ★ Featured • {chatGptMeta.badgeLabel}
                </span>
                {aiState.activeProvider === 'chatgpt-account' && (
                  <span className="ai-active-pill">Active Brain</span>
                )}
                {chatGptStatus.accountConnected && (
                  <span className="test-pill test-pill-ok">✓ Signed In</span>
                )}
              </div>
              <h3 className="tile-title" style={{ marginTop: 8 }}>{chatGptMeta.name}</h3>
            </div>
            {renderTestBadge('chatgpt-account')}
          </div>

          <p className="tile-tagline" style={{ fontSize: '0.86rem' }}>
            Sign into your existing <strong>ChatGPT Plus, Pro, Team, or Free</strong> subscription right inside PepperAi&apos;s built-in Mini Browser — persistent session cookies keep you logged in with zero extra API billing!
          </p>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              id="chatgpt-login-minibrowser-btn"
              className="btn btn-teal"
              style={{ background: '#10A37F', boxShadow: '0 4px 0 #0b7a5e', fontSize: '0.86rem', flex: 1 }}
              onClick={() => onOpenMiniBrowser('https://chatgpt.com')}
            >
              🔑 Log in with ChatGPT Account (Mini Browser)
            </button>
            <button
              id="chatgpt-sidekick-btn"
              className="btn btn-secondary"
              style={{ fontSize: '0.84rem', padding: '9px 13px' }}
              onClick={() => void pepperApi.openHarnessMiniBrowser('https://chatgpt.com')}
            >
              💬 Open ChatGPT Sidekick
            </button>
          </div>

          <div className="ai-subbox">
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontWeight: 700, fontSize: '0.86rem', cursor: 'pointer' }}>
              <input
                id="chatgpt-connected-toggle"
                type="checkbox"
                checked={Boolean(chatGptStatus.accountConnected)}
                onChange={(e) =>
                  void handleSaveProvider('chatgpt-account', {
                    accountConnected: e.target.checked,
                    setActive: e.target.checked
                  })
                }
              />
              Mark ChatGPT Subscription Signed In
            </label>
            <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
              <input
                className="pepper-input"
                style={{ padding: '8px 12px', fontSize: '0.84rem', minWidth: 180 }}
                type="email"
                placeholder="Optional account email (e.g. parent@gmail.com)"
                value={chatGptDraft.accountEmail}
                onChange={(e) => patchDraft('chatgpt-account', { accountEmail: e.target.value })}
              />
              <button
                className="btn btn-secondary"
                style={{ padding: '8px 13px', fontSize: '0.82rem' }}
                disabled={busyProvider === 'chatgpt-account'}
                onClick={() =>
                  void handleSaveProvider('chatgpt-account', {
                    accountConnected: true,
                    setActive: true
                  })
                }
              >
                Save &amp; Use ChatGPT
              </button>
            </div>
          </div>

          {/* Optional API / Local Codex Bridge */}
          <div>
            <button
              type="button"
              className="inline-link-btn"
              onClick={() => patchDraft('chatgpt-account', { showBridge: !chatGptDraft.showBridge })}
            >
              {chatGptDraft.showBridge ? '▾ Hide' : '▸ Optional:'} Automated Voice Routing (OpenAI API / Local Codex Bridge)
            </button>
            {chatGptDraft.showBridge && (
              <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
                <input
                  className="pepper-input"
                  style={{ padding: '8px 12px', fontSize: '0.84rem' }}
                  type="password"
                  placeholder={chatGptStatus.maskedKey ? `Saved: ${chatGptStatus.maskedKey}` : 'Optional OpenAI / Bridge token (sk-...)'}
                  value={chatGptDraft.apiKey}
                  onChange={(e) => patchDraft('chatgpt-account', { apiKey: e.target.value })}
                />
                <input
                  className="pepper-input"
                  style={{ padding: '8px 12px', fontSize: '0.84rem', fontFamily: 'var(--font-mono)' }}
                  placeholder="Optional local Codex bridge URL (e.g. http://localhost:8787/v1)"
                  value={chatGptDraft.baseUrl}
                  onChange={(e) => patchDraft('chatgpt-account', { baseUrl: e.target.value })}
                />
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    className="btn btn-secondary"
                    style={{ padding: '7px 12px', fontSize: '0.8rem' }}
                    onClick={() => void handleSaveProvider('chatgpt-account', { accountConnected: true })}
                  >
                    Save Bridge Settings
                  </button>
                  {chatGptStatus.maskedKey && (
                    <button
                      className="btn btn-ghost"
                      style={{ padding: '7px 10px', fontSize: '0.8rem', color: 'var(--rose)' }}
                      onClick={() => void handleSaveProvider('chatgpt-account', { clearApiKey: true })}
                    >
                      Clear Token
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="ai-card-footer">
            <button
              className={aiState.activeProvider === 'chatgpt-account' ? 'btn btn-secondary' : 'btn btn-primary'}
              style={{ padding: '8px 14px', fontSize: '0.82rem' }}
              disabled={busyProvider === 'chatgpt-account'}
              onClick={() => void handleActivate('chatgpt-account')}
            >
              {aiState.activeProvider === 'chatgpt-account' ? '✓ Active Brain' : 'Use as Active Brain'}
            </button>
            <button
              className="btn btn-secondary"
              style={{ padding: '8px 12px', fontSize: '0.82rem' }}
              disabled={busyProvider === 'test-chatgpt-account'}
              onClick={() => void handleTest('chatgpt-account')}
            >
              {busyProvider === 'test-chatgpt-account' ? 'Testing...' : 'Test Connection'}
            </button>
          </div>
        </article>

        {/* 2. Google Gemini Card (Featured) */}
        <article
          id="ai-card-gemini"
          className={`ai-provider-card ai-featured-card ${aiState.activeProvider === 'gemini' ? 'ai-card-active' : ''}`}
          style={{ borderTopColor: geminiMeta.accentColor }}
        >
          <div className="ai-card-head">
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span className="ai-badge" style={{ background: '#eff6ff', color: '#1d4ed8' }}>
                  ★ Featured • {geminiMeta.badgeLabel}
                </span>
                {aiState.activeProvider === 'gemini' && (
                  <span className="ai-active-pill">Active Brain</span>
                )}
                {geminiStatus.configured && (
                  <span className="test-pill test-pill-ok">Key Saved</span>
                )}
              </div>
              <h3 className="tile-title" style={{ marginTop: 8 }}>{geminiMeta.name}</h3>
            </div>
            {renderTestBadge('gemini')}
          </div>

          <p className="tile-tagline" style={{ fontSize: '0.86rem' }}>{geminiMeta.description}</p>

          <div style={{ display: 'grid', gap: 10 }}>
            <label className="field-label">
              <span>
                Gemini API Key {geminiStatus.maskedKey && <code className="masked-pill">{geminiStatus.maskedKey}</code>}
              </span>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  id="gemini-api-key-input"
                  className="pepper-input"
                  style={{ padding: '9px 12px', fontSize: '0.88rem', minWidth: 0, fontFamily: 'var(--font-mono)' }}
                  type={geminiDraft.showKey ? 'text' : 'password'}
                  placeholder={geminiStatus.maskedKey ? 'Enter new AIza... key to replace' : 'Paste AIza... Gemini API key'}
                  value={geminiDraft.apiKey}
                  onChange={(e) => patchDraft('gemini', { apiKey: e.target.value })}
                />
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ padding: '8px 11px', fontSize: '0.82rem' }}
                  onClick={() => patchDraft('gemini', { showKey: !geminiDraft.showKey })}
                  title="Show or hide key"
                >
                  {geminiDraft.showKey ? '🙈' : '👁'}
                </button>
                {geminiStatus.configured && (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    style={{ padding: '8px 10px', fontSize: '0.8rem', color: 'var(--rose)' }}
                    onClick={() => void handleSaveProvider('gemini', { clearApiKey: true })}
                  >
                    Clear
                  </button>
                )}
              </div>
            </label>

            <label className="field-label">
              Gemini Model
              <select
                id="gemini-model-select"
                className="pepper-input"
                style={{ padding: '9px 12px', fontSize: '0.88rem' }}
                value={geminiDraft.model}
                onChange={(e) => patchDraft('gemini', { model: e.target.value })}
              >
                {geminiMeta.models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}{m.note ? ` — ${m.note}` : ''}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="ai-card-footer">
            <button
              id="gemini-save-activate-btn"
              className="btn btn-primary"
              style={{ background: '#2563EB', boxShadow: '0 4px 0 #1d4ed8', padding: '8px 14px', fontSize: '0.84rem' }}
              disabled={busyProvider === 'gemini'}
              onClick={() => void handleSaveProvider('gemini', { setActive: true })}
            >
              {busyProvider === 'gemini' ? 'Saving...' : 'Save & Activate Gemini'}
            </button>
            <button
              id="gemini-test-btn"
              className="btn btn-secondary"
              style={{ padding: '8px 12px', fontSize: '0.82rem' }}
              disabled={busyProvider === 'test-gemini'}
              onClick={() => void handleTest('gemini')}
            >
              {busyProvider === 'test-gemini' ? 'Testing...' : 'Test Connection'}
            </button>
            <button
              id="gemini-get-key-btn"
              className="btn btn-ghost"
              style={{ padding: '8px 10px', fontSize: '0.8rem', color: '#2563EB' }}
              onClick={() => onOpenMiniBrowser('https://aistudio.google.com/apikey')}
            >
              🔑 Get Gemini API Key (Mini Browser)
            </button>
          </div>
        </article>
      </div>

      {/* ALL OTHER PROVIDERS GRID */}
      <div>
        <h3 className="section-title" style={{ fontSize: '1.2rem', marginBottom: 12 }}>
          All Other AI Brains &amp; Local Endpoints
        </h3>
        <div className="ai-others-grid">
          {OTHER_PROVIDER_ORDER.map((pid) => {
            const meta = AI_PROVIDER_META[pid];
            const status = aiState.providers[pid];
            const draft = drafts[pid];
            const isActive = aiState.activeProvider === pid;
            const isBuiltin = meta.authMode === 'builtin';
            const isCustom = pid === 'custom';

            return (
              <article
                key={pid}
                id={`ai-card-${pid}`}
                className={`ai-provider-card ${isActive ? 'ai-card-active' : ''}`}
                style={{ borderTopColor: meta.accentColor }}
              >
                <div className="ai-card-head">
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span className="ai-badge">{meta.badgeLabel}</span>
                      {isActive && <span className="ai-active-pill">Active</span>}
                      {status.configured && !isBuiltin && (
                        <span className="test-pill test-pill-ok">Configured</span>
                      )}
                    </div>
                    <h4 className="tile-title" style={{ fontSize: '1.1rem', marginTop: 6 }}>{meta.name}</h4>
                  </div>
                  {renderTestBadge(pid)}
                </div>

                <p className="tile-tagline" style={{ fontSize: '0.82rem' }}>{meta.description}</p>

                {!isBuiltin && (
                  <div style={{ display: 'grid', gap: 8 }}>
                    <label className="field-label" style={{ fontSize: '0.78rem' }}>
                      <span>
                        API Key {status.maskedKey && <code className="masked-pill">{status.maskedKey}</code>}
                      </span>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input
                          className="pepper-input"
                          style={{ padding: '7px 10px', fontSize: '0.82rem', minWidth: 0, fontFamily: 'var(--font-mono)' }}
                          type={draft.showKey ? 'text' : 'password'}
                          placeholder={status.maskedKey ? 'Replace saved key...' : meta.keyPrefixHint || 'Paste API key'}
                          value={draft.apiKey}
                          onChange={(e) => patchDraft(pid, { apiKey: e.target.value })}
                        />
                        <button
                          type="button"
                          className="btn btn-secondary"
                          style={{ padding: '6px 9px', fontSize: '0.78rem' }}
                          onClick={() => patchDraft(pid, { showKey: !draft.showKey })}
                        >
                          {draft.showKey ? '🙈' : '👁'}
                        </button>
                        {status.configured && status.maskedKey && (
                          <button
                            type="button"
                            className="btn btn-ghost"
                            style={{ padding: '6px 8px', fontSize: '0.76rem', color: 'var(--rose)' }}
                            onClick={() => void handleSaveProvider(pid, { clearApiKey: true })}
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    </label>

                    {isCustom && (
                      <>
                        <label className="field-label" style={{ fontSize: '0.78rem' }}>
                          Base URL (OpenAI-Compatible)
                          <input
                            className="pepper-input"
                            style={{ padding: '7px 10px', fontSize: '0.8rem', fontFamily: 'var(--font-mono)' }}
                            value={draft.baseUrl}
                            onChange={(e) => patchDraft('custom', { baseUrl: e.target.value })}
                            placeholder="http://localhost:11434/v1"
                          />
                        </label>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {CUSTOM_PRESETS.map((preset) => (
                            <button
                              key={preset.label}
                              type="button"
                              className="prompt-chip"
                              style={{ padding: '4px 9px', fontSize: '0.74rem' }}
                              onClick={() =>
                                patchDraft('custom', { baseUrl: preset.baseUrl, model: preset.model })
                              }
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>
                      </>
                    )}

                    <label className="field-label" style={{ fontSize: '0.78rem' }}>
                      Model
                      {isCustom ? (
                        <input
                          className="pepper-input"
                          style={{ padding: '7px 10px', fontSize: '0.82rem', fontFamily: 'var(--font-mono)' }}
                          value={draft.model}
                          onChange={(e) => patchDraft('custom', { model: e.target.value })}
                          placeholder="llama3.2 or openai/gpt-4o-mini"
                        />
                      ) : (
                        <select
                          className="pepper-input"
                          style={{ padding: '7px 10px', fontSize: '0.82rem' }}
                          value={draft.model}
                          onChange={(e) => patchDraft(pid, { model: e.target.value })}
                        >
                          {meta.models.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.label}{m.note ? ` (${m.note})` : ''}
                            </option>
                          ))}
                        </select>
                      )}
                    </label>
                  </div>
                )}

                <div className="ai-card-footer">
                  {isBuiltin ? (
                    <button
                      className={isActive ? 'btn btn-secondary' : 'btn btn-primary'}
                      style={{ padding: '7px 12px', fontSize: '0.8rem' }}
                      disabled={busyProvider === pid}
                      onClick={() => void handleActivate(pid)}
                    >
                      {isActive ? '✓ Active Brain' : 'Use as Active Brain'}
                    </button>
                  ) : (
                    <button
                      className={isActive ? 'btn btn-secondary' : 'btn btn-teal'}
                      style={{ padding: '7px 12px', fontSize: '0.8rem' }}
                      disabled={busyProvider === pid}
                      onClick={() => void handleSaveProvider(pid, { setActive: true })}
                    >
                      {busyProvider === pid
                        ? 'Saving...'
                        : draft.apiKey.trim()
                          ? 'Save & Activate'
                          : isActive
                            ? 'Save Model'
                            : 'Use as Active Brain'}
                    </button>
                  )}

                  <button
                    className="btn btn-secondary"
                    style={{ padding: '7px 10px', fontSize: '0.78rem' }}
                    disabled={busyProvider === `test-${pid}`}
                    onClick={() => void handleTest(pid)}
                  >
                    {busyProvider === `test-${pid}` ? '...' : 'Test'}
                  </button>

                  {meta.portalUrl && (
                    <button
                      className="btn btn-ghost"
                      style={{ padding: '7px 8px', fontSize: '0.76rem' }}
                      onClick={() => onOpenMiniBrowser(meta.portalUrl!)}
                    >
                      🔑 Get Key
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );

  if (mode === 'modal') {
    return (
      <div className="console-modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="AI Accounts and Keys">
        {content}
      </div>
    );
  }

  return content;
}
