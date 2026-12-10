import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AI_PROVIDER_META,
  createDefaultHouseholdBranding,
  isHourWithinPlaytimeSchedule,
  type ActiveSession,
  type AiProvidersState,
  type CatalogItem,
  type HouseholdBranding,
  type KidProfile,
  type PepperMood
} from '@pepperai/shared';
import { pepperApi, type CatalogItemWithPolicy } from '../api/client';
import { usePepperVoice } from '../hooks/useVoice';
import { formatHour12 } from '../utils/branding';
import { PepperMascot } from './PepperMascot';

interface ConsoleHomeProps {
  profile: Omit<KidProfile, 'pin'>;
  catalog: CatalogItemWithPolicy[];
  aiProviders: AiProvidersState;
  branding?: HouseholdBranding;
  onRefreshCatalog: () => Promise<void>;
  onStartSession: (session: ActiveSession) => void;
  onOpenStore: () => void;
  onOpenMiniBrowser: (url?: string) => void;
  onOpenAiHub: () => void;
}

function TileCoverArt({ appId, color }: { appId: string; color: string }) {
  return (
    <svg
      viewBox="0 0 280 132"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0.24, pointerEvents: 'none' }}
      aria-hidden="true"
    >
      <circle cx="242" cy="24" r="56" fill="#FFFFFF" />
      <circle cx="206" cy="112" r="38" fill="#171E2E" />
      {appId.includes('minecraft') && (
        <>
          <rect x="24" y="64" width="32" height="32" rx="4" fill="#FFFFFF" />
          <rect x="62" y="48" width="32" height="48" rx="4" fill="#FFFFFF" />
          <rect x="100" y="72" width="32" height="24" rx="4" fill="#FFFFFF" />
        </>
      )}
      {appId.includes('math') && (
        <path d="M 160 104 L 220 32 L 234 54 L 182 116 Z" fill="#FFFFFF" />
      )}
      {appId.includes('pixel') && (
        <>
          <rect x="28" y="66" width="18" height="18" fill="#FFFFFF" />
          <rect x="50" y="66" width="18" height="18" fill="#FDE047" />
          <rect x="72" y="66" width="18" height="18" fill="#FFFFFF" />
          <rect x="50" y="44" width="18" height="18" fill="#FFFFFF" />
        </>
      )}
      {!appId.includes('minecraft') && !appId.includes('math') && !appId.includes('pixel') && (
        <path d="M 18 98 Q 92 42 180 96 T 274 70" fill="none" stroke={color === '#FFFFFF' ? '#171E2E' : '#FFFFFF'} strokeWidth="10" strokeLinecap="round" />
      )}
    </svg>
  );
}

const DEFAULT_PROMPTS = [
  'Build a volcano in Minecraft!',
  'Let’s draw a spaceship in Pixel Sketch',
  'Install TurboWarp Scratch Studio',
  'Help me practice math with Astro Rocket',
  'Can I play Roblox Studio?'
];

function formatActiveBrainLabel(aiProviders: AiProvidersState): string {
  const activeId = aiProviders.activeProvider;
  const meta = AI_PROVIDER_META[activeId];
  const st = aiProviders.providers[activeId];
  if (activeId === 'chatgpt-account') {
    return st?.accountConnected ? 'ChatGPT Subscription' : 'ChatGPT Login';
  }
  if (activeId === 'kid-safe-engine') {
    return 'Built-in Kid-Safe';
  }
  const modelLabel = meta.models.find((m) => m.id === st?.model)?.label || st?.model || meta.shortName;
  return modelLabel;
}

export function ConsoleHome({
  profile,
  catalog,
  aiProviders,
  branding,
  onRefreshCatalog,
  onStartSession,
  onOpenStore,
  onOpenMiniBrowser,
  onOpenAiHub
}: ConsoleHomeProps) {
  const activeBranding = branding ?? createDefaultHouseholdBranding();
  const mascotName = activeBranding.mascotName || 'Pepper';

  const [prompt, setPrompt] = useState('');
  const [pepperReply, setPepperReply] = useState(
    `Hey ${profile.name}! I'm ${mascotName}. Ask me to play, build, learn, or even install new games and GitHub repos — I'll pick the smartest Local, Linux CPU, or Cloud GPU computer for you!`
  );
  const [mood, setMood] = useState<PepperMood>('happy');
  const [suggestions, setSuggestions] = useState<string[]>(DEFAULT_PROMPTS);
  const [filter, setFilter] = useState<'all' | 'play' | 'create' | 'learn' | 'explore'>('all');
  const [busy, setBusy] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [llmBadge, setLlmBadge] = useState<string>(aiProviders.activeProvider);

  useEffect(() => {
    setLlmBadge(aiProviders.activeProvider);
  }, [aiProviders.activeProvider]);

  useEffect(() => {
    setPepperReply(
      `Hey ${profile.name}! I'm ${mascotName}. Ask me to play, build, learn, or even install new games and GitHub repos — I'll pick the smartest Local, Linux CPU, or Cloud GPU computer for you!`
    );
  }, [mascotName, profile.id, profile.name]);

  const chatGptConnected =
    Boolean(aiProviders.providers['chatgpt-account']?.accountConnected) ||
    aiProviders.activeProvider === 'chatgpt-account';
  const activeBrainLabel = formatActiveBrainLabel(aiProviders);
  const activeMeta = AI_PROVIDER_META[aiProviders.activeProvider];

  const submitPrompt = useCallback(
    async (text: string) => {
      const cleaned = text.trim();
      if (!cleaned || busy) return;
      setBusy(true);
      setMood('thinking');
      setPrompt('');
      try {
        const res = await pepperApi.askPepper({ kidId: profile.id, prompt: cleaned, autoLaunch: true });
        setPepperReply(res.reply);
        setMood(res.mood);
        setLlmBadge(res.llmSource);
        if (res.suggestedFollowUps?.length) setSuggestions(res.suggestedFollowUps);
        speak(res.reply);
        if (res.installResult?.installed || res.approvalRequest || res.recommendedApp?.isCustomInstalled) {
          await onRefreshCatalog();
        }
        if (res.session) {
          onStartSession(res.session);
        }
      } catch (err) {
        setPepperReply(err instanceof Error ? err.message : `Oops! ${mascotName} had a hiccup—try asking again!`);
        setMood('curious');
      } finally {
        setBusy(false);
      }
    },
    [busy, mascotName, onRefreshCatalog, onStartSession, profile.id]
  );

  const { listening, startListening, speak, voiceEnabled, setVoiceEnabled } = usePepperVoice((transcript) => {
    void submitPrompt(transcript);
  });

  const handleTileLaunch = async (item: CatalogItem) => {
    if (busy) return;
    setBusy(true);
    setMood('downloading');
    try {
      const { session } = await pepperApi.launchApp(profile.id, item.id);
      const msg = `Let's go, ${profile.name}! Transferring your ${item.title} loading files into RAM right now!`;
      setPepperReply(msg);
      speak(msg);
      onStartSession(session);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to launch right now.';
      setPepperReply(message);
      setMood('gentle-guard');
      speak(message);
      await onRefreshCatalog();
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveInstalled = async (item: CatalogItem) => {
    if (removingId) return;
    setRemovingId(item.id);
    try {
      await pepperApi.uninstallStoreApp(item.id);
      setPepperReply(`Removed ${item.title} from your Console Shelf! You can reinstall it anytime from the App & Repo Store.`);
      await onRefreshCatalog();
    } catch (err) {
      setPepperReply(err instanceof Error ? err.message : `Couldn't remove ${item.title}.`);
    } finally {
      setRemovingId(null);
    }
  };

  const pinnedAppIds = profile.pinnedAppIds ?? [];
  const pinnedSet = useMemo(() => new Set(pinnedAppIds), [pinnedAppIds]);

  const visibleItems = useMemo(() => {
    const filtered = filter === 'all' ? catalog : catalog.filter((c) => c.category === filter);
    return [...filtered].sort((a, b) => {
      const aPinned = pinnedSet.has(a.id) ? 0 : 1;
      const bPinned = pinnedSet.has(b.id) ? 0 : 1;
      if (aPinned !== bPinned) return aPinned - bPinned;
      if (aPinned === 0) {
        return pinnedAppIds.indexOf(a.id) - pinnedAppIds.indexOf(b.id);
      }
      return 0;
    });
  }, [catalog, filter, pinnedAppIds, pinnedSet]);

  const pinnedVisibleCount = visibleItems.filter((item) => pinnedSet.has(item.id)).length;
  const schedule = profile.schedule;
  const isQuietHoursLocked =
    Boolean(schedule?.enabled) && !isHourWithinPlaytimeSchedule(schedule!, new Date().getHours());

  return (
    <main className="console-main">
      {/* AI Companion Hero */}
      <section className="pepper-hero" aria-label={`${mascotName} AI Companion`}>
        <PepperMascot mood={listening ? 'curious' : mood} size={116} speaking={listening || busy} />
        <div className="pepper-speech">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 800, fontSize: '0.82rem', color: 'var(--pepper)', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                {mascotName} AI Harness • {llmBadge}
              </span>
              <button
                id="home-ai-brain-pill"
                type="button"
                className="brain-status-pill"
                style={{ borderColor: activeMeta.accentColor }}
                onClick={onOpenAiHub}
                title="Switch AI brain or configure Gemini / ChatGPT / API keys"
              >
                <span className="brain-dot" style={{ background: activeMeta.accentColor }} />
                Brain: {activeBrainLabel}
              </button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {chatGptConnected && (
                <button
                  id="home-open-chatgpt-btn"
                  type="button"
                  className="btn btn-teal"
                  style={{ padding: '6px 12px', fontSize: '0.8rem', background: '#10A37F', boxShadow: '0 3px 0 #0b7a5e' }}
                  onClick={() => onOpenMiniBrowser('https://chatgpt.com')}
                >
                  💬 Open ChatGPT
                </button>
              )}
              <button
                id="home-minibrowser-btn"
                type="button"
                className="btn btn-secondary"
                style={{ padding: '6px 12px', fontSize: '0.8rem' }}
                onClick={() => onOpenMiniBrowser()}
              >
                🌐 Mini Browser &amp; Keys
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ padding: '6px 10px', fontSize: '0.82rem' }}
                onClick={() => setVoiceEnabled(!voiceEnabled)}
              >
                {voiceEnabled ? '🔊 Voice On' : '🔇 Voice Muted'}
              </button>
            </div>
          </div>

          <p className="pepper-bubble" id="pepper-reply-bubble">
            {pepperReply}
          </p>

          <form
            className="pepper-input-row"
            onSubmit={(e) => {
              e.preventDefault();
              void submitPrompt(prompt);
            }}
          >
            <input
              id="pepper-prompt-input"
              className="pepper-input"
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={`Ask ${mascotName} anything, ${profile.name}... (e.g. "Build a volcano in Minecraft!" or "Install godot")`}
              disabled={busy}
            />
            <button type="button" className="btn btn-teal" onClick={startListening} disabled={busy}>
              {listening ? '🎙 Listening...' : '🎙 Push to Talk'}
            </button>
            <button id="pepper-send-btn" type="submit" className="btn btn-primary" disabled={busy || !prompt.trim()}>
              {busy ? 'Routing...' : `Ask ${mascotName}`}
            </button>
          </form>

          <div className="quick-prompts">
            {suggestions.map((text) => (
              <button key={text} className="prompt-chip" onClick={() => void submitPrompt(text)} disabled={busy}>
                “{text}”
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Curated + Installed Console Tile Grid */}
      <section aria-label="Console Shelf">
        <div className="section-header" style={{ marginBottom: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h1 className="section-title">{profile.name}&apos;s Console Shelf</h1>
            <button
              id="home-install-apps-btn"
              className="btn btn-primary"
              style={{ padding: '8px 15px', fontSize: '0.86rem' }}
              onClick={onOpenStore}
            >
              📦 Install Apps &amp; Repos
            </button>
            {pinnedVisibleCount > 0 && (
              <span id="home-pinned-badge" className="pinned-header-badge">
                ★ Pinned Favorites ({pinnedVisibleCount})
              </span>
            )}
            {schedule?.enabled && (
              <span
                id="home-schedule-indicator"
                className={`schedule-status-pill ${isQuietHoursLocked ? 'locked' : 'open'}`}
              >
                🌙 {isQuietHoursLocked ? 'Quiet Hours Active' : 'Playtime'}: {formatHour12(schedule.startHour)} –{' '}
                {formatHour12(schedule.endHour)}
                {schedule.weekendBonusMinutes > 0 ? ` (+${schedule.weekendBonusMinutes}m wknd)` : ''}
              </span>
            )}
          </div>
          <div className="filter-tabs" role="tablist">
            {(['all', 'play', 'create', 'learn', 'explore'] as const).map((tab) => (
              <button
                key={tab}
                role="tab"
                aria-selected={filter === tab}
                className={`filter-tab ${filter === tab ? 'active' : ''}`}
                onClick={() => setFilter(tab)}
              >
                {tab === 'all' ? 'All Worlds' : tab.charAt(0).toUpperCase() + tab.slice(1)}
              </button>
            ))}
          </div>
        </div>

        <div className="catalog-grid">
          {visibleItems.map((item) => {
            const needsParent = !item.policy.allowed && item.policy.requiresParentApproval;
            const isPinned = pinnedSet.has(item.id);
            return (
              <div key={item.id} className="game-tile-wrap">
                <button
                  id={`tile-${item.id}`}
                  className={`game-tile ${isPinned ? 'game-tile-pinned' : ''}`}
                  onClick={() => void handleTileLaunch(item)}
                  disabled={busy}
                >
                  <div className="tile-artwork" style={{ background: item.accentColor }}>
                    <TileCoverArt appId={item.id} color={item.accentColor} />
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, position: 'relative', zIndex: 1, flexWrap: 'wrap' }}>
                      <span className="tile-tier-badge">{item.badgeLabel}</span>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        {isPinned && (
                          <span className="pinned-tile-pill">★ Pinned</span>
                        )}
                        {item.isCustomInstalled && (
                          <span className="installed-pill">Installed</span>
                        )}
                      </div>
                    </div>
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.74rem', fontWeight: 700, opacity: 0.92, position: 'relative', zIndex: 1 }}>
                      {item.webAppUrl
                        ? 'Instant Web App • Zero VM Cost'
                        : `${item.requiredModules.length} RAM loading files • ${item.streamProtocol}`}
                    </span>
                  </div>
                  <div className="tile-body">
                    <h2 className="tile-title">{item.title}</h2>
                    <p className="tile-tagline">{item.tagline}</p>
                    <div className="tile-footer">
                      <span>
                        {item.estimatedCostPerHourUsd === 0
                          ? '$0.00/hr Local'
                          : `~$${item.estimatedCostPerHourUsd.toFixed(2)}/hr Cloud`}
                      </span>
                      {needsParent ? (
                        <span className="approval-badge">Ask Parent</span>
                      ) : !item.policy.allowed ? (
                        <span className="approval-badge">
                          {item.policy.flaggedCategory === 'bedtime' ? 'Quiet Hours' : 'Paused'}
                        </span>
                      ) : (
                        <span style={{ color: 'var(--leaf)' }}>Ready to Play →</span>
                      )}
                    </div>
                  </div>
                </button>

                {item.isCustomInstalled && (
                  <button
                    type="button"
                    className="tile-remove-btn"
                    title={`Remove ${item.title}`}
                    disabled={removingId === item.id}
                    onClick={() => void handleRemoveInstalled(item)}
                  >
                    {removingId === item.id ? '…' : '×'}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </main>
  );
}
