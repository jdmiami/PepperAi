import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AI_PROVIDER_META,
  DEFAULT_MINI_BROWSER_BOOKMARKS,
  detectProviderFromApiKey,
  type AiProviderId,
  type AiProvidersState,
  type MiniBrowserBookmark,
  type VaultCredentialEntry,
  type VaultEntryKind
} from '@pepperai/shared';
import { pepperApi, type VaultStatusResponse } from '../api/client';

interface MiniBrowserModalProps {
  mode: 'modal' | 'panel';
  initialUrl?: string;
  onClose?: () => void;
  onAiProviderUpdated?: (state?: AiProvidersState) => void;
}

const KNOWN_EXTERNAL_AUTH_HOSTS = [
  'chatgpt.com',
  'chat.openai.com',
  'auth.openai.com',
  'platform.openai.com',
  'aistudio.google.com',
  'accounts.google.com',
  'console.anthropic.com',
  'github.com',
  'gpu.ai',
  'openrouter.ai'
];

function normalizeInputUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'pepper://vault';
  if (trimmed === 'pepper://vault' || trimmed.startsWith('pepper://')) return 'pepper://vault';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function hostMatchesExternalAuth(url: string, bookmarks: MiniBrowserBookmark[]): boolean {
  if (url === 'pepper://vault') return false;
  const bm = bookmarks.find((b) => b.url.replace(/\/+$/, '') === url.replace(/\/+$/, ''));
  if (bm) return Boolean(bm.requiresExternalAuthWindow);
  try {
    const parsed = new URL(url);
    return KNOWN_EXTERNAL_AUTH_HOSTS.some(
      (host) => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`)
    );
  } catch {
    return false;
  }
}

export function MiniBrowserModal({
  mode,
  initialUrl = 'https://chatgpt.com',
  onClose,
  onAiProviderUpdated
}: MiniBrowserModalProps) {
  const [bookmarks, setBookmarks] = useState<MiniBrowserBookmark[]>(DEFAULT_MINI_BROWSER_BOOKMARKS);
  const [nav, setNav] = useState<{ entries: string[]; idx: number }>(() => ({
    entries: [normalizeInputUrl(initialUrl)],
    idx: 0
  }));
  const [addressInput, setAddressInput] = useState(normalizeInputUrl(initialUrl));
  const [iframeReloadKey, setIframeReloadKey] = useState(0);
  const [forceInlineUrls, setForceInlineUrls] = useState<Record<string, boolean>>({});
  const [chromeToast, setChromeToast] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  // "+ Save Portal" bookmark creator state
  const [showAddBookmark, setShowAddBookmark] = useState(false);
  const [bmTitle, setBmTitle] = useState('');
  const [bmUrl, setBmUrl] = useState('');
  const [bmCategory, setBmCategory] = useState<MiniBrowserBookmark['category']>('custom');
  const [bmExternalAuth, setBmExternalAuth] = useState(false);

  // Bottom Smart Key Catcher Bar state
  const [pastedKey, setPastedKey] = useState('');
  const [savingCaughtKey, setSavingCaughtKey] = useState(false);

  // Parent Vault state (`pepper://vault`)
  const [vaultStatus, setVaultStatus] = useState<VaultStatusResponse>({
    configured: false,
    unlocked: false,
    entryCount: 0
  });
  const [vaultToken, setVaultToken] = useState<string | null>(null);
  const [vaultUserInput, setVaultUserInput] = useState('parent');
  const [vaultPassInput, setVaultPassInput] = useState('');
  const [vaultConfirmInput, setVaultConfirmInput] = useState('');
  const [vaultEntries, setVaultEntries] = useState<VaultCredentialEntry[]>([]);
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, string>>({});
  const [vaultBusy, setVaultBusy] = useState(false);
  const [vaultMsg, setVaultMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Vault Add Entry form
  const [showAddVaultEntry, setShowAddVaultEntry] = useState(false);
  const [entryLabel, setEntryLabel] = useState('');
  const [entryKind, setEntryKind] = useState<VaultEntryKind>('portal-login');
  const [entryPortalUrl, setEntryPortalUrl] = useState('');
  const [entryUsername, setEntryUsername] = useState('');
  const [entrySecret, setEntrySecret] = useState('');
  const [entryProvider, setEntryProvider] = useState<AiProviderId | ''>('');
  const [entryNotes, setEntryNotes] = useState('');

  const currentUrl = nav.entries[nav.idx] ?? 'pepper://vault';

  // Sync external initialUrl changes cleanly
  useEffect(() => {
    const normalized = normalizeInputUrl(initialUrl);
    setNav({ entries: [normalized], idx: 0 });
    setAddressInput(normalized);
  }, [initialUrl]);

  const loadBookmarks = useCallback(async () => {
    try {
      const res = await pepperApi.fetchMiniBrowserBookmarks();
      if (res.bookmarks.length > 0) setBookmarks(res.bookmarks);
    } catch {
      // Keep default bookmarks
    }
  }, []);

  const loadVaultStatus = useCallback(async (token?: string) => {
    try {
      const st = await pepperApi.fetchVaultStatus(token);
      setVaultStatus(st);
      if (st.username) setVaultUserInput(st.username);
    } catch {
      // ignore if offline
    }
  }, []);

  const loadVaultEntries = useCallback(async (token: string) => {
    try {
      const res = await pepperApi.fetchVaultEntries(token);
      setVaultEntries(res.entries);
    } catch (err) {
      setVaultMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Vault session expired — please unlock again.' });
      setVaultToken(null);
    }
  }, []);

  useEffect(() => {
    void loadBookmarks();
    void loadVaultStatus();
  }, [loadBookmarks, loadVaultStatus]);

  useEffect(() => {
    if (currentUrl === 'pepper://vault') {
      void loadVaultStatus(vaultToken ?? undefined);
      if (vaultToken) {
        void loadVaultEntries(vaultToken);
      }
    }
  }, [currentUrl, loadVaultEntries, loadVaultStatus, vaultToken]);

  useEffect(() => {
    if (mode !== 'modal' || !onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, onClose]);

  const navigateTo = useCallback((target: string) => {
    const nextUrl = normalizeInputUrl(target);
    setChromeToast(null);
    setNav((prev) => {
      const sliced = prev.entries.slice(0, prev.idx + 1);
      if (sliced[sliced.length - 1] === nextUrl) {
        return { entries: sliced, idx: sliced.length - 1 };
      }
      const nextEntries = [...sliced, nextUrl];
      return { entries: nextEntries, idx: nextEntries.length - 1 };
    });
    setAddressInput(nextUrl);
  }, []);

  const goBack = () => {
    setNav((prev) => {
      if (prev.idx <= 0) return prev;
      const nextIdx = prev.idx - 1;
      setAddressInput(prev.entries[nextIdx]);
      return { ...prev, idx: nextIdx };
    });
  };

  const goForward = () => {
    setNav((prev) => {
      if (prev.idx >= prev.entries.length - 1) return prev;
      const nextIdx = prev.idx + 1;
      setAddressInput(prev.entries[nextIdx]);
      return { ...prev, idx: nextIdx };
    });
  };

  const handleOpenSecureAuthWindow = async (urlToOpen = currentUrl) => {
    if (urlToOpen === 'pepper://vault') {
      setChromeToast({ kind: 'warn', text: 'PepperAi Key Vault runs locally inside this browser panel.' });
      return;
    }
    const result = await pepperApi.openHarnessMiniBrowser(urlToOpen);
    setChromeToast({
      kind: result.launched ? 'ok' : 'warn',
      text: result.note
    });
  };

  const handleMarkChatGptConnected = async () => {
    try {
      const res = await pepperApi.updateAiProvider('chatgpt-account', {
        accountConnected: true,
        setActive: true
      });
      onAiProviderUpdated?.(res.state);
      setChromeToast({
        kind: 'ok',
        text: 'Marked ChatGPT Subscription as Signed In & Active Brain!'
      });
    } catch (err) {
      setChromeToast({ kind: 'err', text: err instanceof Error ? err.message : 'Could not update ChatGPT status.' });
    }
  };

  const handleAddBookmark = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bmTitle.trim() || !bmUrl.trim()) return;
    try {
      const normalized = normalizeInputUrl(bmUrl);
      const res = await pepperApi.addMiniBrowserBookmark({
        title: bmTitle.trim(),
        url: normalized,
        category: bmCategory,
        description: `Custom portal saved by parent (${normalized})`,
        requiresExternalAuthWindow: bmExternalAuth
      });
      if (res.bookmarks) setBookmarks(res.bookmarks);
      else await loadBookmarks();
      setBmTitle('');
      setBmUrl('');
      setShowAddBookmark(false);
      setChromeToast({ kind: 'ok', text: `Saved "${bmTitle.trim()}" to your quick-access portals!` });
      navigateTo(normalized);
    } catch (err) {
      setChromeToast({ kind: 'err', text: err instanceof Error ? err.message : 'Could not save portal bookmark.' });
    }
  };

  const handleDeleteBookmark = async (id: string) => {
    try {
      const res = await pepperApi.deleteMiniBrowserBookmark(id);
      if (res.bookmarks) setBookmarks(res.bookmarks);
      else await loadBookmarks();
    } catch (err) {
      setChromeToast({ kind: 'err', text: err instanceof Error ? err.message : 'Could not remove bookmark.' });
    }
  };

  // Smart Key Catcher preview
  const liveDetectedProvider = useMemo(() => detectProviderFromApiKey(pastedKey), [pastedKey]);

  const handleCatchAndSaveKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pastedKey.trim() || savingCaughtKey) return;
    setSavingCaughtKey(true);
    setChromeToast(null);
    try {
      const res = await pepperApi.detectAndSaveApiKey(pastedKey.trim(), true, true);
      if (res.detectedProvider && res.saved) {
        const providerName = AI_PROVIDER_META[res.detectedProvider].name;
        setChromeToast({
          kind: 'ok',
          text: `Saved & activated ${providerName}${res.maskedKey ? ` (${res.maskedKey})` : ''}!`
        });
        setPastedKey('');
        onAiProviderUpdated?.(res.state);
      } else {
        setChromeToast({
          kind: 'warn',
          text: res.message || 'Unrecognized key prefix. Use AI Accounts tab for custom OpenAI-compatible endpoints.'
        });
      }
    } catch (err) {
      setChromeToast({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to save API key.' });
    } finally {
      setSavingCaughtKey(false);
    }
  };

  // Vault handlers
  const handleVaultSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vaultUserInput.trim() || vaultPassInput.length < 4) {
      setVaultMsg({ kind: 'err', text: 'Enter a username and a password (at least 4 characters).' });
      return;
    }
    if (vaultPassInput !== vaultConfirmInput) {
      setVaultMsg({ kind: 'err', text: 'Passwords do not match.' });
      return;
    }
    setVaultBusy(true);
    setVaultMsg(null);
    try {
      const auth = await pepperApi.setupVault(vaultUserInput.trim(), vaultPassInput);
      setVaultToken(auth.token);
      setVaultPassInput('');
      setVaultConfirmInput('');
      setVaultStatus({ configured: true, unlocked: true, username: auth.username, entryCount: 0 });
      setVaultMsg({ kind: 'ok', text: `Encrypted Parent Vault created & unlocked for ${auth.username}!` });
      await loadVaultEntries(auth.token);
    } catch (err) {
      setVaultMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Vault setup failed.' });
    } finally {
      setVaultBusy(false);
    }
  };

  const handleVaultUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vaultUserInput.trim() || !vaultPassInput) return;
    setVaultBusy(true);
    setVaultMsg(null);
    try {
      const auth = await pepperApi.unlockVault(vaultUserInput.trim(), vaultPassInput);
      setVaultToken(auth.token);
      setVaultPassInput('');
      setVaultStatus((prev) => ({ ...prev, configured: true, unlocked: true, username: auth.username }));
      setVaultMsg({ kind: 'ok', text: `Unlocked Vault as ${auth.username}.` });
      await loadVaultEntries(auth.token);
    } catch (err) {
      setVaultMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Invalid username or password.' });
    } finally {
      setVaultBusy(false);
    }
  };

  const handleAddVaultEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vaultToken || !entryLabel.trim() || !entrySecret.trim()) return;
    setVaultBusy(true);
    setVaultMsg(null);
    try {
      const res = await pepperApi.addVaultEntry(vaultToken, {
        label: entryLabel.trim(),
        kind: entryKind,
        portalUrl: entryPortalUrl.trim() ? normalizeInputUrl(entryPortalUrl) : undefined,
        username: entryUsername.trim() || undefined,
        secretValue: entrySecret.trim(),
        providerId: entryProvider || detectProviderFromApiKey(entrySecret) || undefined,
        notes: entryNotes.trim() || undefined
      });
      if (res.entries) setVaultEntries(res.entries);
      else await loadVaultEntries(vaultToken);
      setEntryLabel('');
      setEntryPortalUrl('');
      setEntryUsername('');
      setEntrySecret('');
      setEntryProvider('');
      setEntryNotes('');
      setShowAddVaultEntry(false);
      setVaultMsg({ kind: 'ok', text: 'Saved encrypted credential to Parent Vault (AES-256-GCM).' });
    } catch (err) {
      setVaultMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Could not save vault entry.' });
    } finally {
      setVaultBusy(false);
    }
  };

  const handleRevealToggle = async (entryId: string) => {
    if (!vaultToken) return;
    if (revealedSecrets[entryId]) {
      setRevealedSecrets((prev) => {
        const next = { ...prev };
        delete next[entryId];
        return next;
      });
      return;
    }
    try {
      const revealed = await pepperApi.revealVaultEntry(vaultToken, entryId);
      setRevealedSecrets((prev) => ({ ...prev, [entryId]: revealed.secret }));
    } catch (err) {
      setVaultMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Could not reveal secret.' });
    }
  };

  const handleApplyVaultKeyToPepper = async (entry: VaultCredentialEntry) => {
    if (!vaultToken) return;
    setVaultBusy(true);
    setVaultMsg(null);
    try {
      let secret = revealedSecrets[entry.id];
      if (!secret) {
        const revealed = await pepperApi.revealVaultEntry(vaultToken, entry.id);
        secret = revealed.secret;
      }
      const targetProvider = entry.providerId || detectProviderFromApiKey(secret);
      if (targetProvider && targetProvider !== 'kid-safe-engine') {
        const updated = await pepperApi.updateAiProvider(targetProvider, {
          apiKey: secret,
          setActive: true
        });
        onAiProviderUpdated?.(updated.state);
        setVaultMsg({
          kind: 'ok',
          text: `Applied "${entry.label}" to ${AI_PROVIDER_META[targetProvider].name} and set as Active Brain!`
        });
      } else {
        const detected = await pepperApi.detectAndSaveApiKey(secret, true, true);
        if (detected.detectedProvider && detected.saved) {
          onAiProviderUpdated?.(detected.state);
          setVaultMsg({
            kind: 'ok',
            text: `Applied key to ${AI_PROVIDER_META[detected.detectedProvider].name}!`
          });
        } else {
          setVaultMsg({
            kind: 'err',
            text: 'Could not auto-detect AI provider for this entry — edit or paste it in AI Accounts & Keys.'
          });
        }
      }
    } catch (err) {
      setVaultMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to apply key.' });
    } finally {
      setVaultBusy(false);
    }
  };

  const handleDeleteVaultEntry = async (id: string) => {
    if (!vaultToken) return;
    try {
      const res = await pepperApi.deleteVaultEntry(vaultToken, id);
      if (res.entries) setVaultEntries(res.entries);
      else await loadVaultEntries(vaultToken);
      setVaultMsg({ kind: 'ok', text: 'Deleted entry from Vault.' });
    } catch (err) {
      setVaultMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Could not delete entry.' });
    }
  };

  const isVaultView = currentUrl === 'pepper://vault';
  const requiresExternalAuth =
    !isVaultView &&
    hostMatchesExternalAuth(currentUrl, bookmarks) &&
    !forceInlineUrls[currentUrl];

  const activeBookmark = bookmarks.find(
    (b) => b.url.replace(/\/+$/, '') === currentUrl.replace(/\/+$/, '')
  );

  const shell = (
    <div
      className={mode === 'modal' ? 'minibrowser-shell minibrowser-modal' : 'minibrowser-shell minibrowser-embedded'}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Top Sleek Dark Chrome Navigation Bar */}
      <div className="minibrowser-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            className="chrome-icon-btn"
            onClick={goBack}
            disabled={nav.idx <= 0}
            title="Back"
            aria-label="Back"
          >
            ←
          </button>
          <button
            className="chrome-icon-btn"
            onClick={goForward}
            disabled={nav.idx >= nav.entries.length - 1}
            title="Forward"
            aria-label="Forward"
          >
            →
          </button>
          <button
            className="chrome-icon-btn"
            onClick={() => {
              if (isVaultView) void loadVaultStatus(vaultToken ?? undefined);
              else setIframeReloadKey((k) => k + 1);
            }}
            title="Reload"
            aria-label="Reload"
          >
            ↻
          </button>
        </div>

        <form
          className="minibrowser-url-form"
          onSubmit={(e) => {
            e.preventDefault();
            navigateTo(addressInput);
          }}
        >
          <span className="url-lock-badge">{isVaultView ? '🔐' : '🔒'}</span>
          <input
            id="minibrowser-url-input"
            className="minibrowser-url-input"
            value={addressInput}
            onChange={(e) => setAddressInput(e.target.value)}
            placeholder="https://chatgpt.com, https://your-portal.com, or pepper://vault"
          />
          <button type="submit" className="btn btn-primary" style={{ padding: '6px 13px', fontSize: '0.8rem' }}>
            Go
          </button>
        </form>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            id="open-secure-auth-window-btn"
            className="btn btn-teal"
            style={{ padding: '7px 12px', fontSize: '0.8rem', whiteSpace: 'nowrap' }}
            onClick={() => void handleOpenSecureAuthWindow()}
            disabled={isVaultView}
          >
            ↗ Open in Secure Auth Window
          </button>
          {mode === 'modal' && onClose && (
            <button
              id="close-minibrowser-btn"
              className="chrome-icon-btn"
              style={{ width: 34, fontWeight: 800 }}
              onClick={onClose}
              aria-label="Close Mini Browser"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Quick-Access Bookmark Strip */}
      <div className="minibrowser-bookmarks">
        <div className="bookmarks-scroll">
          {bookmarks.map((bm) => {
            const active = bm.url.replace(/\/+$/, '') === currentUrl.replace(/\/+$/, '');
            return (
              <div key={bm.id} className={`bookmark-pill ${active ? 'active' : ''}`}>
                <button
                  type="button"
                  className="bookmark-pill-btn"
                  onClick={() => navigateTo(bm.url)}
                  title={bm.description}
                >
                  <span>
                    {bm.category === 'vault'
                      ? '🔐'
                      : bm.category === 'ai-login'
                        ? '💬'
                        : bm.category === 'api-keys'
                          ? '🔑'
                          : bm.category === 'games'
                            ? '🐙'
                            : '🌐'}
                  </span>
                  <span>{bm.title.replace('Google AI Studio — ', '').replace(' Subscription Login', ' Login')}</span>
                </button>
                {bm.isCustom && (
                  <button
                    type="button"
                    className="bookmark-del-btn"
                    title="Remove custom bookmark"
                    onClick={() => void handleDeleteBookmark(bm.id)}
                  >
                    ×
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <button
          id="toggle-save-portal-btn"
          className="btn btn-secondary"
          style={{ padding: '5px 11px', fontSize: '0.78rem', whiteSpace: 'nowrap' }}
          onClick={() => {
            setShowAddBookmark((v) => !v);
            if (!bmUrl && !isVaultView) setBmUrl(currentUrl);
          }}
        >
          + Save Portal
        </button>
      </div>

      {/* Inline "+ Save Portal" Drawer */}
      {showAddBookmark && (
        <form className="save-portal-bar" onSubmit={(e) => void handleAddBookmark(e)}>
          <input
            id="save-portal-title-input"
            className="dark-input"
            placeholder="Portal name (e.g. My Keys Portal)"
            value={bmTitle}
            onChange={(e) => setBmTitle(e.target.value)}
            required
          />
          <input
            id="save-portal-url-input"
            className="dark-input"
            placeholder="https://my-keys-portal.example.com"
            value={bmUrl}
            onChange={(e) => setBmUrl(e.target.value)}
            required
          />
          <select
            className="dark-input"
            style={{ maxWidth: 150 }}
            value={bmCategory}
            onChange={(e) => setBmCategory(e.target.value as MiniBrowserBookmark['category'])}
          >
            <option value="custom">Custom Portal</option>
            <option value="api-keys">API Keys</option>
            <option value="ai-login">AI Login</option>
            <option value="games">Games / Repos</option>
          </select>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.78rem', color: '#e2e8f0', whiteSpace: 'nowrap' }}>
            <input
              type="checkbox"
              checked={bmExternalAuth}
              onChange={(e) => setBmExternalAuth(e.target.checked)}
            />
            External Auth Window
          </label>
          <button id="save-portal-submit-btn" type="submit" className="btn btn-primary" style={{ padding: '7px 14px', fontSize: '0.8rem' }}>
            Save
          </button>
        </form>
      )}

      {chromeToast && (
        <div className={`minibrowser-toast feedback-${chromeToast.kind}`}>
          <span>{chromeToast.text}</span>
          <button className="inline-link-btn" onClick={() => setChromeToast(null)}>Dismiss</button>
        </div>
      )}

      {/* SMART VIEWPORT */}
      <div className="minibrowser-viewport">
        {isVaultView ? (
          /* CASE 1: pepper://vault — Parent Username & Password Key Vault */
          <div className="vault-stage" id="pepper-vault-view">
            {vaultMsg && (
              <div className={`feedback-banner feedback-${vaultMsg.kind}`} style={{ marginBottom: 14 }}>
                {vaultMsg.text}
              </div>
            )}

            {!vaultStatus.configured ? (
              <form className="vault-auth-card" onSubmit={(e) => void handleVaultSetup(e)}>
                <div className="vault-icon-badge">🔐</div>
                <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.5rem', margin: '8px 0 4px' }}>
                  Create Parent Key &amp; Portal Vault
                </h3>
                <p style={{ margin: '0 0 16px', color: 'var(--ink-secondary)', fontSize: '0.88rem' }}>
                  Protect your personal portal logins, household passwords, and API keys with AES-256-GCM encryption on the PepperAi Control Plane.
                </p>
                <div style={{ display: 'grid', gap: 10, textAlign: 'left' }}>
                  <label className="field-label">
                    Parent Vault Username
                    <input
                      id="vault-setup-username"
                      className="pepper-input"
                      value={vaultUserInput}
                      onChange={(e) => setVaultUserInput(e.target.value)}
                      required
                    />
                  </label>
                  <label className="field-label">
                    Master Password
                    <input
                      id="vault-setup-password"
                      type="password"
                      className="pepper-input"
                      value={vaultPassInput}
                      onChange={(e) => setVaultPassInput(e.target.value)}
                      placeholder="Choose a strong parent password..."
                      required
                    />
                  </label>
                  <label className="field-label">
                    Confirm Master Password
                    <input
                      id="vault-setup-confirm"
                      type="password"
                      className="pepper-input"
                      value={vaultConfirmInput}
                      onChange={(e) => setVaultConfirmInput(e.target.value)}
                      placeholder="Re-enter password..."
                      required
                    />
                  </label>
                  <button id="vault-setup-submit" type="submit" className="btn btn-primary" disabled={vaultBusy}>
                    {vaultBusy ? 'Creating Encrypted Vault...' : '🔐 Create & Unlock Parent Vault'}
                  </button>
                </div>
              </form>
            ) : !vaultToken ? (
              <form className="vault-auth-card" onSubmit={(e) => void handleVaultUnlock(e)}>
                <div className="vault-icon-badge">🔒</div>
                <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.5rem', margin: '8px 0 4px' }}>
                  Unlock Parent Key Vault
                </h3>
                <p style={{ margin: '0 0 16px', color: 'var(--ink-secondary)', fontSize: '0.88rem' }}>
                  {vaultStatus.entryCount} encrypted {vaultStatus.entryCount === 1 ? 'credential' : 'credentials'} stored. Enter your parent username &amp; password to unlock.
                </p>
                <div style={{ display: 'grid', gap: 10, textAlign: 'left' }}>
                  <label className="field-label">
                    Username
                    <input
                      id="vault-unlock-username"
                      className="pepper-input"
                      value={vaultUserInput}
                      onChange={(e) => setVaultUserInput(e.target.value)}
                      required
                    />
                  </label>
                  <label className="field-label">
                    Password
                    <input
                      id="vault-unlock-password"
                      type="password"
                      className="pepper-input"
                      value={vaultPassInput}
                      onChange={(e) => setVaultPassInput(e.target.value)}
                      placeholder="Enter parent vault password..."
                      required
                    />
                  </label>
                  <button id="vault-unlock-submit" type="submit" className="btn btn-teal" disabled={vaultBusy}>
                    {vaultBusy ? 'Unlocking...' : '🔓 Unlock Vault'}
                  </button>
                </div>
              </form>
            ) : (
              /* Unlocked Vault Manager */
              <div style={{ display: 'grid', gap: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                  <div>
                    <span className="test-pill test-pill-ok">🔓 Vault Unlocked ({vaultStatus.username || vaultUserInput})</span>
                    <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.35rem', margin: '6px 0 0' }}>
                      Saved Portal Logins &amp; Encrypted API Keys ({vaultEntries.length})
                    </h3>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      id="vault-add-entry-toggle"
                      className="btn btn-primary"
                      style={{ padding: '8px 14px', fontSize: '0.84rem' }}
                      onClick={() => setShowAddVaultEntry((v) => !v)}
                    >
                      {showAddVaultEntry ? 'Cancel' : '+ Add Login / API Key'}
                    </button>
                    <button
                      className="btn btn-secondary"
                      style={{ padding: '8px 13px', fontSize: '0.84rem' }}
                      onClick={() => {
                        setVaultToken(null);
                        setRevealedSecrets({});
                      }}
                    >
                      🔒 Lock Vault
                    </button>
                  </div>
                </div>

                {showAddVaultEntry && (
                  <form className="card-panel" style={{ padding: 16, display: 'grid', gap: 10 }} onSubmit={(e) => void handleAddVaultEntry(e)}>
                    <div className="form-row-grid">
                      <label className="field-label">
                        Label
                        <input
                          id="vault-entry-label"
                          className="pepper-input"
                          style={{ padding: '8px 11px', fontSize: '0.86rem' }}
                          placeholder="e.g. Google Gemini API Key or My Portal"
                          value={entryLabel}
                          onChange={(e) => setEntryLabel(e.target.value)}
                          required
                        />
                      </label>
                      <label className="field-label">
                        Entry Type
                        <select
                          className="pepper-input"
                          style={{ padding: '8px 11px', fontSize: '0.86rem' }}
                          value={entryKind}
                          onChange={(e) => setEntryKind(e.target.value as VaultEntryKind)}
                        >
                          <option value="portal-login">Portal Login (URL + User + Pass)</option>
                          <option value="api-key">AI API Key</option>
                          <option value="note">Secure Note</option>
                        </select>
                      </label>
                      <label className="field-label">
                        Portal URL (optional)
                        <input
                          className="pepper-input"
                          style={{ padding: '8px 11px', fontSize: '0.86rem' }}
                          placeholder="https://aistudio.google.com/apikey"
                          value={entryPortalUrl}
                          onChange={(e) => setEntryPortalUrl(e.target.value)}
                        />
                      </label>
                      <label className="field-label">
                        Username / Email (optional)
                        <input
                          className="pepper-input"
                          style={{ padding: '8px 11px', fontSize: '0.86rem' }}
                          placeholder="parent@example.com"
                          value={entryUsername}
                          onChange={(e) => setEntryUsername(e.target.value)}
                        />
                      </label>
                      <label className="field-label">
                        Password or API Key
                        <input
                          id="vault-entry-secret"
                          type="password"
                          className="pepper-input"
                          style={{ padding: '8px 11px', fontSize: '0.86rem', fontFamily: 'var(--font-mono)' }}
                          placeholder="Paste password or AIza... / sk-..."
                          value={entrySecret}
                          onChange={(e) => setEntrySecret(e.target.value)}
                          required
                        />
                      </label>
                      <label className="field-label">
                        Link to AI Provider (optional)
                        <select
                          className="pepper-input"
                          style={{ padding: '8px 11px', fontSize: '0.86rem' }}
                          value={entryProvider}
                          onChange={(e) => setEntryProvider(e.target.value as AiProviderId | '')}
                        >
                          <option value="">Auto-detect from key</option>
                          <option value="gemini">Google Gemini</option>
                          <option value="openai">OpenAI API</option>
                          <option value="chatgpt-account">ChatGPT Account</option>
                          <option value="anthropic">Anthropic Claude</option>
                          <option value="gpuai">GPU.ai</option>
                          <option value="custom">Custom / OpenRouter</option>
                        </select>
                      </label>
                    </div>
                    <input
                      className="pepper-input"
                      style={{ padding: '8px 11px', fontSize: '0.84rem' }}
                      placeholder="Optional notes..."
                      value={entryNotes}
                      onChange={(e) => setEntryNotes(e.target.value)}
                    />
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <button id="vault-entry-save-btn" type="submit" className="btn btn-teal" disabled={vaultBusy}>
                        Save Encrypted Entry
                      </button>
                    </div>
                  </form>
                )}

                {vaultEntries.length === 0 ? (
                  <div className="card-panel" style={{ padding: 20, textAlign: 'center', color: 'var(--ink-secondary)' }}>
                    No entries saved yet. Click <strong>+ Add Login / API Key</strong> to store your personal portal credentials or AI API keys.
                  </div>
                ) : (
                  <div style={{ display: 'grid', gap: 10 }}>
                    {vaultEntries.map((entry) => {
                      const revealed = revealedSecrets[entry.id];
                      return (
                        <div key={entry.id} className="vault-entry-card">
                          <div style={{ flex: 1, minWidth: 220 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                              <strong>{entry.label}</strong>
                              <span className="ai-badge">{entry.kind}</span>
                              {entry.providerId && (
                                <span className="ai-badge" style={{ background: 'var(--teal-soft)', color: 'var(--teal)' }}>
                                  {AI_PROVIDER_META[entry.providerId]?.shortName ?? entry.providerId}
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize: '0.8rem', color: 'var(--ink-secondary)', marginTop: 4, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                              {entry.username && <span>User: <strong>{entry.username}</strong></span>}
                              {entry.portalUrl && <span style={{ fontFamily: 'var(--font-mono)' }}>{entry.portalUrl}</span>}
                            </div>
                            <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                              <code className="masked-pill" style={{ fontSize: '0.78rem' }}>
                                {revealed ?? entry.maskedSecret ?? '••••••••••'}
                              </code>
                              {revealed && (
                                <button
                                  className="inline-link-btn"
                                  onClick={() => {
                                    void navigator.clipboard?.writeText(revealed);
                                    setVaultMsg({ kind: 'ok', text: `Copied ${entry.label} to clipboard.` });
                                  }}
                                >
                                  Copy
                                </button>
                              )}
                            </div>
                          </div>

                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                            <button
                              className="btn btn-secondary"
                              style={{ padding: '6px 10px', fontSize: '0.78rem' }}
                              onClick={() => void handleRevealToggle(entry.id)}
                            >
                              {revealed ? '🙈 Hide' : '👁 Reveal'}
                            </button>
                            {entry.portalUrl && (
                              <button
                                className="btn btn-secondary"
                                style={{ padding: '6px 10px', fontSize: '0.78rem' }}
                                onClick={() => navigateTo(entry.portalUrl!)}
                              >
                                🌐 Open Portal
                              </button>
                            )}
                            <button
                              className="btn btn-teal"
                              style={{ padding: '6px 10px', fontSize: '0.78rem' }}
                              disabled={vaultBusy}
                              onClick={() => void handleApplyVaultKeyToPepper(entry)}
                            >
                              ⚡ Apply Key to Pepper AI
                            </button>
                            <button
                              className="btn btn-ghost"
                              style={{ padding: '6px 9px', fontSize: '0.78rem', color: 'var(--rose)' }}
                              onClick={() => void handleDeleteVaultEntry(entry.id)}
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : requiresExternalAuth ? (
          /* CASE 2: Strict OAuth / Login Portal Launch Card */
          <div className="secure-auth-card" id="secure-auth-portal-card">
            <div style={{ maxWidth: 640, margin: '0 auto', textAlign: 'center', display: 'grid', gap: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'center' }}>
                <span className="telemetry-pill" style={{ background: 'rgba(14,143,144,0.22)', color: '#5eead4', fontSize: '0.8rem' }}>
                  🔒 Protected Login Portal • Persistent Session Cookies
                </span>
              </div>
              <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.75rem', margin: 0, color: '#fff' }}>
                {activeBookmark?.title || currentUrl}
              </h3>
              <p style={{ margin: 0, color: '#cbd5e1', fontSize: '0.94rem', lineHeight: 1.5 }}>
                {activeBookmark?.description ||
                  'Modern login portals protect your username, password, and passkey cookies from embedded iframes. Launch this portal in a dedicated Secure Auth Window so you can sign in cleanly and keep your session active inside PepperAi!'}
              </p>

              <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.8rem', color: '#94a3b8' }}>
                {currentUrl}
              </div>

              <div style={{ display: 'flex', justifyContent: 'center', gap: 12, flexWrap: 'wrap', marginTop: 6 }}>
                <button
                  id="launch-secure-login-window-btn"
                  className="btn btn-primary"
                  style={{ padding: '13px 22px', fontSize: '0.96rem' }}
                  onClick={() => void handleOpenSecureAuthWindow(currentUrl)}
                >
                  🚀 Launch Secure Login Window
                </button>
                <button
                  id="try-inline-frame-btn"
                  className="btn btn-secondary"
                  style={{ padding: '12px 16px', fontSize: '0.86rem' }}
                  onClick={() =>
                    setForceInlineUrls((prev) => ({ ...prev, [currentUrl]: true }))
                  }
                >
                  Try Inline Frame Anyway
                </button>
              </div>

              {currentUrl.includes('chatgpt.com') && (
                <div className="auth-helper-strip">
                  <span>Already signed into ChatGPT in the popup?</span>
                  <button
                    className="btn btn-teal"
                    style={{ padding: '7px 14px', fontSize: '0.82rem', background: '#10A37F', boxShadow: '0 3px 0 #0b7a5e' }}
                    onClick={() => void handleMarkChatGptConnected()}
                  >
                    ✓ Mark ChatGPT Subscription Signed In
                  </button>
                </div>
              )}

              {activeBookmark?.category === 'api-keys' && (
                <div className="auth-helper-strip">
                  <span>
                    Once you copy your API key from the Secure Login Window, paste it right into the{' '}
                    <strong>Smart Key Catcher Bar</strong> below to save &amp; activate in 1 click!
                  </span>
                </div>
              )}
            </div>
          </div>
        ) : (
          /* CASE 3: Embeddable HTTPS / HTTP Custom Portal Iframe */
          <div className="minibrowser-iframe-wrap">
            <div className="iframe-fallback-strip">
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.76rem', color: '#cbd5e1', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                Inline Viewport: {currentUrl}
              </span>
              <button
                className="inline-link-btn"
                style={{ color: '#5eead4', whiteSpace: 'nowrap' }}
                onClick={() => void handleOpenSecureAuthWindow(currentUrl)}
              >
                Site blank or blocked embedding? Pop out to Secure Auth Window ↗
              </button>
            </div>
            <iframe
              key={`${currentUrl}-${iframeReloadKey}`}
              src={currentUrl}
              title={`PepperAi Mini Browser — ${currentUrl}`}
              className="minibrowser-iframe"
              sandbox="allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-same-origin allow-scripts"
            />
          </div>
        )}
      </div>

      {/* BOTTOM SMART KEY CATCHER BAR */}
      <form className="key-catcher-bar" onSubmit={(e) => void handleCatchAndSaveKey(e)}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap' }}>
          <span style={{ fontWeight: 800, fontSize: '0.82rem', color: '#fde047' }}>⚡ Smart Key Catcher</span>
          {liveDetectedProvider && (
            <span
              className="telemetry-pill"
              style={{
                background: AI_PROVIDER_META[liveDetectedProvider].accentColor,
                color: '#fff',
                fontWeight: 700
              }}
            >
              Detected: {AI_PROVIDER_META[liveDetectedProvider].shortName}
            </span>
          )}
        </div>
        <input
          id="smart-key-catcher-input"
          type="password"
          className="dark-input"
          style={{ flex: 1, minWidth: 220, fontFamily: 'var(--font-mono)' }}
          value={pastedKey}
          onChange={(e) => setPastedKey(e.target.value)}
          placeholder="Paste any copied API key (AIza... Gemini, sk-ant-... Claude, sk-... OpenAI, gpu_... GPU.ai)..."
        />
        <button
          id="smart-key-catcher-save-btn"
          type="submit"
          className="btn btn-primary"
          style={{ padding: '8px 16px', fontSize: '0.84rem', whiteSpace: 'nowrap' }}
          disabled={!pastedKey.trim() || savingCaughtKey}
        >
          {savingCaughtKey ? 'Saving...' : 'Save & Activate Key'}
        </button>
      </form>
    </div>
  );

  if (mode === 'modal') {
    return (
      <div className="console-modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="PepperAi Mini Browser and Key Vault">
        {shell}
      </div>
    );
  }

  return shell;
}
