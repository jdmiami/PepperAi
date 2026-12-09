import { useCallback, useState } from 'react';
import type { ActiveSession, KidProfile, PepperMood } from '@pepperai/shared';
import { pepperApi, type CatalogItemWithPolicy } from '../api/client';
import { usePepperVoice } from '../hooks/useVoice';
import { PepperMascot } from './PepperMascot';

interface ConsoleHomeProps {
  profile: Omit<KidProfile, 'pin'>;
  catalog: CatalogItemWithPolicy[];
  onRefreshCatalog: () => Promise<void>;
  onStartSession: (session: ActiveSession) => void;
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
  'Help me practice math with Astro Rocket',
  'Code a game in Scratch & Python Lab',
  'Can I play Roblox Studio?'
];

export function ConsoleHome({ profile, catalog, onRefreshCatalog, onStartSession }: ConsoleHomeProps) {
  const [prompt, setPrompt] = useState('');
  const [pepperReply, setPepperReply] = useState(
    `Hey ${profile.name}! I'm Pepper. Tell me what you want to play, create, or learn—I'll transfer only the files we need and pick the smartest Local, Linux CPU, or Cloud GPU computer for you!`
  );
  const [mood, setMood] = useState<PepperMood>('happy');
  const [suggestions, setSuggestions] = useState<string[]>(DEFAULT_PROMPTS);
  const [filter, setFilter] = useState<'all' | 'play' | 'create' | 'learn' | 'explore'>('all');
  const [busy, setBusy] = useState(false);
  const [llmBadge, setLlmBadge] = useState<string>('kid-safe-engine');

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
        if (res.session) {
          onStartSession(res.session);
        } else if (res.approvalRequest) {
          await onRefreshCatalog();
        }
      } catch (err) {
        setPepperReply(err instanceof Error ? err.message : 'Oops! Pepper had a hiccup—try asking again!');
        setMood('curious');
      } finally {
        setBusy(false);
      }
    },
    [busy, onRefreshCatalog, onStartSession, profile.id]
  );

  const { listening, startListening, speak, voiceEnabled, setVoiceEnabled } = usePepperVoice((transcript) => {
    void submitPrompt(transcript);
  });

  const handleTileLaunch = async (item: CatalogItemWithPolicy) => {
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

  const visibleItems = filter === 'all' ? catalog : catalog.filter((c) => c.category === filter);

  return (
    <main className="console-main">
      {/* Pepper AI Companion Hero */}
      <section className="pepper-hero" aria-label="Pepper AI Companion">
        <PepperMascot mood={listening ? 'curious' : mood} size={116} speaking={listening || busy} />
        <div className="pepper-speech">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 800, fontSize: '0.82rem', color: 'var(--pepper)', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
              Pepper AI Harness • {llmBadge}
            </span>
            <button className="btn btn-ghost" style={{ padding: '6px 10px', fontSize: '0.82rem' }} onClick={() => setVoiceEnabled(!voiceEnabled)}>
              {voiceEnabled ? '🔊 Voice On' : '🔇 Voice Muted'}
            </button>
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
              placeholder={`Ask Pepper anything, ${profile.name}... (e.g. "Build a volcano in Minecraft!")`}
              disabled={busy}
            />
            <button type="button" className="btn btn-teal" onClick={startListening} disabled={busy}>
              {listening ? '🎙 Listening...' : '🎙 Push to Talk'}
            </button>
            <button id="pepper-send-btn" type="submit" className="btn btn-primary" disabled={busy || !prompt.trim()}>
              {busy ? 'Routing...' : 'Ask Pepper'}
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

      {/* Curated Kid-Friendly Console Tile Grid */}
      <section aria-label="Console Shelf">
        <div className="section-header" style={{ marginBottom: 16 }}>
          <h1 className="section-title">{profile.name}&apos;s Console Shelf</h1>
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
            return (
              <button
                key={item.id}
                id={`tile-${item.id}`}
                className="game-tile"
                onClick={() => void handleTileLaunch(item)}
                disabled={busy}
              >
                <div className="tile-artwork" style={{ background: item.accentColor }}>
                  <TileCoverArt appId={item.id} color={item.accentColor} />
                  <span className="tile-tier-badge">{item.badgeLabel}</span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.74rem', fontWeight: 700, opacity: 0.92 }}>
                    {item.requiredModules.length} RAM loading files • {item.streamProtocol}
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
                      <span className="approval-badge">Paused</span>
                    ) : (
                      <span style={{ color: 'var(--leaf)' }}>Ready to Play →</span>
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </main>
  );
}
