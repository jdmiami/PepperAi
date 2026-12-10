import { useCallback, useState } from 'react';
import type { ActiveSession, KidProfile } from '@pepperai/shared';
import { pepperApi } from '../api/client';
import { useConsoleGamepad } from '../hooks/useGamepad';
import { PepperMascot } from './PepperMascot';

interface StreamViewportProps {
  profile: Omit<KidProfile, 'pin'>;
  session: ActiveSession;
  onExitSession: (mode: 'suspended' | 'ended') => Promise<void>;
}

const PALETTE = ['#E94A22', '#F59E0B', '#22C55E', '#0EA5A4', '#38BDF8', '#F43F5E', '#FFFFFF', '#1E293B'];

function PixelSketchSandbox() {
  const [color, setColor] = useState(PALETTE[0]);
  const [cells, setCells] = useState<string[]>(() => Array(256).fill('#1E293B'));

  const paint = (idx: number) => {
    setCells((prev) => {
      const next = [...prev];
      next[idx] = color;
      return next;
    });
  };

  return (
    <div style={{ textAlign: 'center' }}>
      <h2 style={{ fontFamily: 'var(--font-display)', margin: '0 0 8px' }}>Pepper Pixel Sketch (Tier 0 Local RAM)</h2>
      <p style={{ color: '#94a3b8', margin: '0 0 16px', fontSize: '0.9rem' }}>
        Running 100% inside thin-client RAM ($0.00/hr). Click tiles to paint your hero sprite!
      </p>
      <div className="swatch-row">
        {PALETTE.map((c) => (
          <button
            key={c}
            className={`swatch-btn ${color === c ? 'active' : ''}`}
            style={{ background: c }}
            onClick={() => setColor(c)}
            aria-label={`Color ${c}`}
          />
        ))}
        <button className="btn btn-secondary" style={{ padding: '6px 12px', fontSize: '0.82rem' }} onClick={() => setCells(Array(256).fill('#1E293B'))}>
          Clear Canvas
        </button>
      </div>
      <div className="pixel-board">
        {cells.map((bg, i) => (
          <button
            key={i}
            className="pixel-cell"
            style={{ background: bg }}
            onClick={() => paint(i)}
            aria-label={`Pixel ${i}`}
          />
        ))}
      </div>
    </div>
  );
}

function MathRocketSandbox() {
  const [a, setA] = useState(6);
  const [b, setB] = useState(4);
  const [streak, setStreak] = useState(0);
  const [feedback, setFeedback] = useState('Solve to fire the turbo boosters!');

  const answer = a * b;
  const options = [answer, answer + 3, Math.max(2, answer - 2)].sort((x, y) => x - y);

  const pick = (val: number) => {
    if (val === answer) {
      setStreak((s) => s + 1);
      setFeedback('Direct hit! Boosters engaged! 🚀');
      setA(Math.floor(2 + Math.random() * 8));
      setB(Math.floor(2 + Math.random() * 8));
    } else {
      setStreak(0);
      setFeedback(`Almost! Try ${a} groups of ${b}.`);
    }
  };

  return (
    <div style={{ textAlign: 'center', maxWidth: 520, margin: '0 auto' }}>
      <h2 style={{ fontFamily: 'var(--font-display)', margin: '0 0 6px' }}>Astro Math Rocket (Tier 0 Local RAM)</h2>
      <p style={{ color: '#94a3b8', margin: '0 0 20px' }}>Streak: ⭐ {streak} — {feedback}</p>
      <div style={{ fontFamily: 'var(--font-display)', fontSize: '3.2rem', margin: '18px 0 24px', color: '#fde047' }}>
        {a} × {b} = ?
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 14 }}>
        {options.map((opt) => (
          <button key={opt} className="btn btn-primary" style={{ fontSize: '1.4rem', padding: '18px 12px' }} onClick={() => pick(opt)}>
            {opt}
          </button>
        ))}
      </div>
    </div>
  );
}

export function StreamViewport({ profile, session, onExitSession }: StreamViewportProps) {
  const [guideOpen, setGuideOpen] = useState(false);
  const [guideInput, setGuideInput] = useState('');
  const [guideReply, setGuideReply] = useState(
    `Hey ${profile.name}! Need a tip in ${session.appTitle}, or ready to Save & Sleep your cloud VM?`
  );
  const [asking, setAsking] = useState(false);
  const [lastControllerEvent, setLastControllerEvent] = useState('Gamepad / Keyboard stream bridge ready');
  const [webAppKey, setWebAppKey] = useState(0);
  const [popoutNote, setPopoutNote] = useState<string | null>(null);

  const toggleGuide = useCallback(() => setGuideOpen((o) => !o), []);

  useConsoleGamepad({
    onGuide: toggleGuide,
    onDirection: (dir) => {
      if (!guideOpen) setLastControllerEvent(`Sent input packet → D-PAD ${dir.toUpperCase()} (${session.streamEndpoint?.latencyMs ?? 16}ms)`);
    }
  });

  const askGuide = async () => {
    if (!guideInput.trim() || asking) return;
    setAsking(true);
    try {
      const res = await pepperApi.askPepper({
        kidId: profile.id,
        prompt: guideInput,
        inGameContext: session.appTitle
      });
      setGuideReply(res.reply);
      setGuideInput('');
    } finally {
      setAsking(false);
    }
  };

  const handlePopoutWebApp = async (url: string) => {
    const res = await pepperApi.openHarnessMiniBrowser(url);
    setPopoutNote(res.note);
  };

  const remainingMin = Math.max(0, profile.dailyLimitMinutes - profile.usedMinutesToday);
  const isWebApp = Boolean(session.webAppUrl);

  return (
    <div className="cinema-shell">
      <header className="cinema-hud">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <strong>{session.appTitle}</strong>
          <div className="telemetry-pills">
            <span className="telemetry-pill">{isWebApp ? 'tier0-web-app' : session.streamProtocol}</span>
            <span className="telemetry-pill">{session.streamEndpoint?.fpsTarget ?? 60} FPS</span>
            <span className="telemetry-pill">{session.streamEndpoint?.latencyMs ?? 16}ms</span>
            <span className="telemetry-pill">{session.providerId.toUpperCase()}</span>
            <span className="telemetry-pill">
              {session.costPerHourUsd === 0 ? '$0.00/hr' : `$${session.costPerHourUsd.toFixed(2)}/hr`}
            </span>
            <span className="telemetry-pill">{remainingMin}m left</span>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 10 }}>
          <button id="guide-overlay-btn" className="btn btn-primary" onClick={toggleGuide}>
            Pepper Guide (G)
          </button>
          <button id="save-sleep-btn" className="btn btn-secondary" onClick={() => void onExitSession('suspended')}>
            Save &amp; Sleep VM
          </button>
        </div>
      </header>

      <main className="cinema-stage">
        <div className="sandbox-frame" style={isWebApp ? { width: 'min(1200px, 100%)', padding: 16 } : undefined}>
          {session.appId === 'pixel-sketch' ? (
            <PixelSketchSandbox />
          ) : session.appId === 'math-rocket' ? (
            <MathRocketSandbox />
          ) : session.webAppUrl ? (
            /* Tier 0 Instant Playable Web / WASM App Viewport */
            <div style={{ display: 'grid', gap: 12 }} id="webapp-stream-viewport">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <span className="telemetry-pill" style={{ background: 'rgba(34, 197, 94, 0.2)', color: '#86efac' }}>
                    ● Instant Web / WASM App ($0.00/hr)
                  </span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem', color: '#94a3b8' }}>
                    {session.webAppUrl}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    className="btn btn-secondary"
                    style={{ padding: '6px 12px', fontSize: '0.8rem' }}
                    onClick={() => setWebAppKey((k) => k + 1)}
                  >
                    ↻ Reload
                  </button>
                  <button
                    id="webapp-popout-btn"
                    className="btn btn-teal"
                    style={{ padding: '6px 13px', fontSize: '0.8rem' }}
                    onClick={() => void handlePopoutWebApp(session.webAppUrl!)}
                  >
                    ↗ Pop Out Window
                  </button>
                </div>
              </div>

              {popoutNote && (
                <div style={{ fontSize: '0.8rem', color: '#5eead4', fontFamily: 'var(--font-mono)' }}>
                  {popoutNote}
                </div>
              )}

              <iframe
                key={webAppKey}
                src={session.webAppUrl}
                title={session.appTitle}
                style={{
                  width: '100%',
                  height: 'min(560px, 70vh)',
                  border: '1px solid rgba(255,255,255,0.12)',
                  borderRadius: 16,
                  background: '#ffffff'
                }}
                allow="autoplay; fullscreen; gamepad; microphone; clipboard-read; clipboard-write"
                sandbox="allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-same-origin allow-scripts"
              />
            </div>
          ) : session.streamEndpoint?.mode === 'live' && session.streamEndpoint.url ? (
            <div style={{ textAlign: 'center' }}>
              <iframe
                src={session.streamEndpoint.url}
                title={session.appTitle}
                style={{ width: '100%', height: 520, border: 'none', borderRadius: 16, background: '#000' }}
                allow="autoplay; fullscreen; gamepad; microphone"
              />
            </div>
          ) : (
            <div style={{ display: 'grid', gap: 18 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 14 }}>
                <div>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem', color: '#38bdf8' }}>
                    LIVE CLOUD STREAM VIEWPORT • {session.streamEndpoint?.mode.toUpperCase()}
                  </span>
                  <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.75rem', margin: '4px 0 0' }}>
                    {session.appTitle} — Connected to {session.providerInstanceId}
                  </h2>
                </div>
                <span
                  style={{
                    padding: '7px 14px',
                    borderRadius: 999,
                    background: 'rgba(34, 197, 94, 0.18)',
                    color: '#86efac',
                    fontWeight: 700,
                    fontSize: '0.84rem'
                  }}
                >
                  ● Streaming {session.streamEndpoint?.resolution} @ {session.streamEndpoint?.fpsTarget}fps
                </span>
              </div>

              <div
                style={{
                  background: '#0d1320',
                  borderRadius: 18,
                  padding: 20,
                  border: '1px solid rgba(255,255,255,0.08)',
                  display: 'grid',
                  gap: 10,
                  fontFamily: 'var(--font-mono)',
                  fontSize: '0.82rem',
                  color: '#cbd5e1'
                }}
              >
                <div>
                  <strong style={{ color: '#f97316' }}>[GUEST OS]</strong>{' '}
                  {session.guestOs === 'windows'
                    ? 'Windows 11 GPU Gaming VM (Sunshine NVENC + ViGEmBus + WireGuard)'
                    : session.computeTier === 'tier2-linux-gpu'
                      ? 'Linux GPU Node via GPU.ai (Vulkan + Sunshine / Moonlight)'
                      : 'Linux CPU MicroVM (Selkies-GStreamer WebRTC)'}
                </div>
                <div>
                  <strong style={{ color: '#22c55e' }}>[CLOUD SAVES]</strong> Mounted {session.saveManifest.storageUri} ({session.saveManifest.sizeMb} MB, delta sync active)
                </div>
                <div>
                  <strong style={{ color: '#38bdf8' }}>[ENDPOINT]</strong>{' '}
                  {session.streamEndpoint?.url || `${session.streamEndpoint?.host}:${session.streamEndpoint?.port} (${session.streamEndpoint?.wireguardPeer})`}
                </div>
                <div>
                  <strong style={{ color: '#fde047' }}>[INPUT BRIDGE]</strong> {lastControllerEvent}
                </div>
              </div>

              {/* Live VM Install Recipe Card for GitHub / Steam / Flatpak / APT / Winget apps */}
              {session.installRecipe && (
                <div className="vm-recipe-card" id="stream-install-recipe-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span className="telemetry-pill" style={{ background: 'rgba(233,74,34,0.25)', color: '#fdba74', fontWeight: 700 }}>
                        📦 VM INSTALL RECIPE • {session.installRecipe.sourceType.toUpperCase()}
                      </span>
                      {session.installRecipe.detectedStack && (
                        <span className="telemetry-pill" style={{ background: 'rgba(16,185,129,0.2)', color: '#6ee7b7' }}>
                          Stack: {session.installRecipe.detectedStack}
                        </span>
                      )}
                    </div>
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.76rem', color: '#94a3b8' }}>
                      Persisted in /workspace/apps
                    </span>
                  </div>

                  <div style={{ fontSize: '0.84rem', color: '#e2e8f0', marginBottom: 10 }}>
                    <strong>Source:</strong>{' '}
                    {session.installRecipe.repoUrl ? (
                      <a
                        href={session.installRecipe.repoUrl}
                        target="_blank"
                        rel="noreferrer"
                        style={{ color: '#38bdf8', fontFamily: 'var(--font-mono)' }}
                      >
                        {session.installRecipe.repoUrl}
                      </a>
                    ) : (
                      <code style={{ color: '#38bdf8' }}>{session.installRecipe.sourceRef}</code>
                    )}
                  </div>

                  <div className="code-recipe-box" style={{ marginTop: 0 }}>
                    {session.installRecipe.installCommands.map((cmd, idx) => (
                      <div key={idx} className="code-line">
                        <span style={{ color: '#f97316' }}>$</span> {cmd}
                      </div>
                    ))}
                    {session.installRecipe.launchCommand && (
                      <div className="code-line" style={{ color: '#86efac', marginTop: 4 }}>
                        <span style={{ color: '#22c55e' }}>▶</span> {session.installRecipe.launchCommand}
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                {(['A / Jump', 'B / Action', 'X / Build', 'Y / Inventory'] as const).map((btn) => (
                  <button
                    key={btn}
                    className="btn btn-secondary"
                    onClick={() =>
                      setLastControllerEvent(`Sent gamepad frame → [${btn}] to ${session.providerInstanceId} (${session.streamEndpoint?.latencyMs}ms)`)
                    }
                  >
                    🎮 Test {btn}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Guide-Button (G) Slide-Over Pepper AI Overlay */}
      {guideOpen && (
        <div className="guide-backdrop" onClick={toggleGuide}>
          <aside className="guide-drawer" onClick={(e) => e.stopPropagation()} aria-label="Pepper In-Game Guide Overlay">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <PepperMascot mood="gaming" size={58} />
                <div>
                  <h2 style={{ fontFamily: 'var(--font-display)', margin: 0, fontSize: '1.35rem' }}>Pepper Guide</h2>
                  <span style={{ fontSize: '0.82rem', color: 'var(--ink-secondary)' }}>In-Session Companion</span>
                </div>
              </div>
              <button className="btn btn-ghost" onClick={toggleGuide}>
                ✕ Close
              </button>
            </div>

            <div style={{ background: 'var(--bg-surface)', borderRadius: 18, padding: 16, border: '1px solid var(--border-subtle)' }}>
              <p style={{ margin: 0, fontWeight: 600, lineHeight: 1.45 }}>{guideReply}</p>
            </div>

            <form
              style={{ display: 'flex', gap: 8 }}
              onSubmit={(e) => {
                e.preventDefault();
                void askGuide();
              }}
            >
              <input
                className="pepper-input"
                style={{ minWidth: 0 }}
                value={guideInput}
                onChange={(e) => setGuideInput(e.target.value)}
                placeholder="Ask Pepper for a hint or idea..."
              />
              <button className="btn btn-primary" type="submit" disabled={asking}>
                Ask
              </button>
            </form>

            <div style={{ background: 'var(--bg-well)', borderRadius: 16, padding: 16, fontSize: '0.86rem', display: 'grid', gap: 6 }}>
              <div><strong>Session:</strong> {session.appTitle}</div>
              <div><strong>Cloud Saves:</strong> Auto-syncing every 5 min</div>
              <div><strong>Remaining Playtime:</strong> {remainingMin} minutes</div>
              <div><strong>Accrued Cost:</strong> ${session.accruedCostUsd.toFixed(4)}</div>
            </div>

            <div style={{ marginTop: 'auto', display: 'grid', gap: 10 }}>
              <button className="btn btn-teal" onClick={() => void onExitSession('suspended')}>
                Save Worlds &amp; Suspend Cloud VM
              </button>
              <button className="btn btn-danger" onClick={() => void onExitSession('ended')}>
                End Session &amp; Return Home
              </button>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
