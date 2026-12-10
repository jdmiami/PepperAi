import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ActiveSession,
  HarnessStatusSnapshot,
  HarnessStreamLaunchPayload,
  HarnessStreamLaunchResult,
  HouseholdBranding,
  KidProfile
} from '@pepperai/shared';
import { pepperApi } from '../api/client';
import { useConsoleGamepad } from '../hooks/useGamepad';
import { PepperMascot } from './PepperMascot';

interface StreamViewportProps {
  profile: Omit<KidProfile, 'pin'>;
  session: ActiveSession;
  branding?: HouseholdBranding;
  onExitSession: (mode: 'suspended' | 'ended') => Promise<void>;
}

const PALETTE = ['#E94A22', '#F59E0B', '#22C55E', '#0EA5A4', '#38BDF8', '#F43F5E', '#FFFFFF', '#1E293B'];

function buildCliPreview(
  payload: HarnessStreamLaunchPayload | null,
  session: ActiveSession,
  harness: HarnessStatusSnapshot | null
): string {
  const host = payload?.host || session.streamEndpoint?.host || '10.66.0.1';
  const appTitle = payload?.appTitle || session.appTitle;
  const fps = payload?.fps ?? session.streamEndpoint?.fpsTarget ?? 60;
  const res = payload?.resolution || session.streamEndpoint?.resolution || '1280x720';
  const bitrate = payload?.bitrateKbps ?? 12000;
  const rawCodec = (payload?.codec ?? 'h264').toLowerCase();
  const codecQt = rawCodec === 'hevc' || rawCodec === 'h265' ? 'HEVC' : 'H.264';
  const codecEmbedded = rawCodec === 'hevc' || rawCodec === 'h265' ? 'hevc' : 'h264';
  const binary = harness?.moonlightBinary || 'moonlight-qt';
  if (binary === 'moonlight-embedded') {
    const resFlag = res.startsWith('1920') ? '-1080' : '-720';
    return `LIBVA_DRIVER_NAME=radeonsi SDL_VIDEODRIVER=wayland ${binary} stream ${resFlag} -fps ${fps} -bitrate ${bitrate} -codec ${codecEmbedded} -app "${appTitle}" ${host}`;
  }
  return `LIBVA_DRIVER_NAME=radeonsi SDL_VIDEODRIVER=wayland ${binary} stream --video-codec ${codecQt} --video-decoder hardware --fps ${fps} --resolution ${res} --bitrate ${bitrate} ${host} "${appTitle}"`;
}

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
        <button
          className="btn btn-secondary"
          style={{ padding: '6px 12px', fontSize: '0.82rem' }}
          onClick={() => setCells(Array(256).fill('#1E293B'))}
        >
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

export function StreamViewport({ profile, session, branding, onExitSession }: StreamViewportProps) {
  const mascotName = branding?.mascotName || 'Pepper';
  const [guideOpen, setGuideOpen] = useState(false);
  const [guideInput, setGuideInput] = useState('');
  const [guideReply, setGuideReply] = useState(
    `Hey ${profile.name}! Need a tip in ${session.appTitle}, or ready to Save & Sleep your cloud VM?`
  );
  const [asking, setAsking] = useState(false);
  const [lastControllerEvent, setLastControllerEvent] = useState('Gamepad / Keyboard stream bridge ready');
  const [webAppKey, setWebAppKey] = useState(0);
  const [webrtcKey, setWebrtcKey] = useState(0);
  const [webrtcExpanded, setWebrtcExpanded] = useState(false);
  const [popoutNote, setPopoutNote] = useState<string | null>(null);

  // v0.3 Thin-Client Native Moonlight + WireGuard & Live WebRTC state
  const [harnessStatus, setHarnessStatus] = useState<HarnessStatusSnapshot | null>(null);
  const [launchPayload, setLaunchPayload] = useState<HarnessStreamLaunchPayload | null>(null);
  const [nativeLaunchResult, setNativeLaunchResult] = useState<HarnessStreamLaunchResult | null>(null);
  const [nativeBusy, setNativeBusy] = useState<'launch' | 'stop' | null>(null);
  const [nativeNote, setNativeNote] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const webrtcContainerRef = useRef<HTMLDivElement | null>(null);

  const isLocalSandbox = session.appId === 'pixel-sketch' || session.appId === 'math-rocket';
  const isWebApp = Boolean(session.webAppUrl);
  const isCloudOrStreamSession =
    !isLocalSandbox &&
    !isWebApp &&
    (session.streamProtocol === 'moonlight-wireguard' || session.streamProtocol === 'webrtc-selkies');

  useEffect(() => {
    if (!isCloudOrStreamSession) return;
    let cancelled = false;
    void (async () => {
      const [statusSnap, payloadRes] = await Promise.all([
        pepperApi.fetchHarnessStatus(),
        pepperApi.fetchSessionLaunchPayload(session.id).catch(() => null)
      ]);
      if (cancelled) return;
      setHarnessStatus(statusSnap);
      if (payloadRes) setLaunchPayload(payloadRes);
    })();
    return () => {
      cancelled = true;
    };
  }, [isCloudOrStreamSession, session.id]);

  const toggleGuide = useCallback(() => setGuideOpen((o) => !o), []);

  useConsoleGamepad({
    onGuide: toggleGuide,
    onDirection: (dir) => {
      if (!guideOpen) {
        setLastControllerEvent(`Sent input packet → D-PAD ${dir.toUpperCase()} (${session.streamEndpoint?.latencyMs ?? 16}ms)`);
      }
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

  const handlePopoutUrl = async (url: string) => {
    const res = await pepperApi.openHarnessMiniBrowser(url);
    setPopoutNote(res.note);
  };

  const handleToggleWebrtcFullscreen = async () => {
    const el = webrtcContainerRef.current;
    if (el && typeof document !== 'undefined') {
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
          setWebrtcExpanded(false);
          return;
        }
        if (el.requestFullscreen) {
          await el.requestFullscreen();
          setWebrtcExpanded(true);
          return;
        }
      } catch {
        // Fallback to expanded cinema frame
      }
    }
    setWebrtcExpanded((prev) => !prev);
  };

  const handleLaunchNativeMoonlight = async () => {
    if (nativeBusy) return;
    setNativeBusy('launch');
    setNativeNote(null);
    try {
      const payloadToSend: HarnessStreamLaunchPayload = launchPayload ?? {
        sessionId: session.id,
        protocol: session.streamProtocol,
        host: session.streamEndpoint?.host || '10.66.0.1',
        port: session.streamEndpoint?.port ?? 47989,
        appTitle: session.appTitle,
        sunshinePin: session.streamEndpoint?.sunshinePin,
        wgConfigB64: session.streamEndpoint?.wireguardConfigB64,
        codec: 'h264',
        fps: session.streamEndpoint?.fpsTarget ?? 60,
        resolution: session.streamEndpoint?.resolution || '1280x720',
        bitrateKbps: 12000,
        hwaccel: 'vaapi',
        liveStreamUrl: session.streamEndpoint?.url
      };
      const result = await pepperApi.launchNativeHarnessStream(payloadToSend);
      if (result) {
        setNativeLaunchResult(result);
        setNativeNote(result.note);
        const refreshed = await pepperApi.fetchHarnessStatus();
        if (refreshed) setHarnessStatus(refreshed);
      } else {
        setNativeNote(
          'Browser Preview Mode: local thin-client daemon (127.0.0.1:4322) not detected. Run the Moonlight CLI preview below on a PepperAi thin client or paired device.'
        );
      }
    } finally {
      setNativeBusy(null);
    }
  };

  const handleStopNativeStream = async () => {
    if (nativeBusy) return;
    setNativeBusy('stop');
    setNativeNote(null);
    try {
      const result = await pepperApi.stopNativeHarnessStream();
      if (result) {
        setNativeLaunchResult(null);
        setNativeNote(
          result.note ||
            (result.wireguardDeactivated
              ? 'Stopped native Moonlight stream and tore down ephemeral WireGuard tunnel.'
              : 'Stopped native stream.')
        );
        const refreshed = await pepperApi.fetchHarnessStatus();
        if (refreshed) setHarnessStatus(refreshed);
      } else {
        setNativeNote('No active thin-client harness daemon detected on 127.0.0.1:4322.');
      }
    } finally {
      setNativeBusy(null);
    }
  };

  const handleCopyCli = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      // Clipboard unavailable in headless browser
    }
  };

  const remainingMin = Math.max(0, profile.dailyLimitMinutes - profile.usedMinutesToday);
  const liveWebRtcUrl =
    session.streamProtocol === 'webrtc-selkies'
      ? launchPayload?.liveStreamUrl ||
        (session.streamEndpoint?.mode === 'live' ? session.streamEndpoint.url : undefined)
      : undefined;
  const isMoonlightSession = !isLocalSandbox && !isWebApp && session.streamProtocol === 'moonlight-wireguard';

  const effectiveCodec = (launchPayload?.codec ?? 'h264').toUpperCase() === 'H264' ? 'H.264' : 'HEVC';
  const effectiveFps = launchPayload?.fps ?? session.streamEndpoint?.fpsTarget ?? 60;
  const effectiveResolution = launchPayload?.resolution ?? session.streamEndpoint?.resolution ?? '1280x720';
  const effectiveHwaccel =
    (launchPayload?.hwaccel ?? 'vaapi').toLowerCase() === 'vaapi'
      ? 'VA-API'
      : (launchPayload?.hwaccel ?? 'auto').toUpperCase();
  const hasWgConfig = Boolean(launchPayload?.wgConfigB64 || session.streamEndpoint?.wireguardConfigB64);
  const wgActive = Boolean(harnessStatus?.activeStream?.wireguardActive || nativeLaunchResult?.wireguardActive);
  const sunshinePin = launchPayload?.sunshinePin || session.streamEndpoint?.sunshinePin;
  const cliCommand =
    nativeLaunchResult?.commandPreview ||
    harnessStatus?.activeStream?.commandPreview ||
    buildCliPreview(launchPayload, session, harnessStatus);
  const isThinClientLowRam = !harnessStatus || harnessStatus.memoryTotalMb <= 4500;
  const nativeStreamRunning = Boolean(harnessStatus?.activeStream || nativeLaunchResult?.launchedNative);

  const handleExitWithCleanup = (mode: 'suspended' | 'ended') => {
    if (harnessStatus !== null || nativeStreamRunning) {
      void pepperApi.stopNativeHarnessStream();
    }
    void onExitSession(mode);
  };

  return (
    <div className="cinema-shell">
      <header className="cinema-hud">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <strong>{session.appTitle}</strong>
          <div className="telemetry-pills">
            <span className="telemetry-pill">{isWebApp ? 'tier0-web-app' : session.streamProtocol}</span>
            <span className="telemetry-pill">{effectiveFps} FPS</span>
            <span className="telemetry-pill">{session.streamEndpoint?.latencyMs ?? 16}ms</span>
            <span className="telemetry-pill">{session.providerId.toUpperCase()}</span>
            <span className="telemetry-pill">
              {session.costPerHourUsd === 0 ? '$0.00/hr' : `$${session.costPerHourUsd.toFixed(2)}/hr`}
            </span>
            <span className="telemetry-pill">{remainingMin}m left</span>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button id="guide-overlay-btn" className="btn btn-primary" onClick={toggleGuide}>
            {mascotName} Guide (G)
          </button>
          <button
            id="save-sleep-btn"
            className="btn btn-secondary"
            onClick={() => handleExitWithCleanup('suspended')}
          >
            Save &amp; Sleep VM
          </button>
        </div>
      </header>

      <main className="cinema-stage">
        <div
          className="sandbox-frame"
          style={
            isWebApp || liveWebRtcUrl
              ? { width: webrtcExpanded ? 'min(1260px, 100%)' : 'min(1200px, 100%)', padding: 16 }
              : undefined
          }
        >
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
                    onClick={() => void handlePopoutUrl(session.webAppUrl!)}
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
          ) : liveWebRtcUrl ? (
            /* Live Interactive WebRTC / Selkies Stream Viewport (Fly.io or Homelab) */
            <div ref={webrtcContainerRef} style={{ display: 'grid', gap: 12 }} id="live-webrtc-viewport">
              <div className="webrtc-live-bar">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <span className="telemetry-pill" style={{ background: 'rgba(16, 185, 129, 0.24)', color: '#86efac', fontWeight: 700 }}>
                    ● LIVE WEBRTC STREAM • {session.providerId.toUpperCase()}
                  </span>
                  <span className="telemetry-pill">
                    {effectiveResolution} @ {effectiveFps}fps
                  </span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.77rem', color: '#94a3b8' }}>
                    {liveWebRtcUrl}
                  </span>
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    id="webrtc-reconnect-btn"
                    type="button"
                    className="btn btn-secondary"
                    style={{ padding: '6px 12px', fontSize: '0.8rem' }}
                    onClick={() => setWebrtcKey((k) => k + 1)}
                  >
                    ↻ Reconnect
                  </button>
                  <button
                    id="webrtc-fullscreen-btn"
                    type="button"
                    className="btn btn-secondary"
                    style={{ padding: '6px 12px', fontSize: '0.8rem' }}
                    onClick={() => void handleToggleWebrtcFullscreen()}
                  >
                    {webrtcExpanded ? '⤡ Exit Fullscreen' : '⤢ Fullscreen'}
                  </button>
                  <button
                    id="webrtc-popout-btn"
                    type="button"
                    className="btn btn-teal"
                    style={{ padding: '6px 13px', fontSize: '0.8rem' }}
                    onClick={() => void handlePopoutUrl(liveWebRtcUrl)}
                  >
                    ↗ Pop Out
                  </button>
                </div>
              </div>

              {popoutNote && (
                <div style={{ fontSize: '0.8rem', color: '#5eead4', fontFamily: 'var(--font-mono)' }}>
                  {popoutNote}
                </div>
              )}

              <iframe
                key={webrtcKey}
                src={liveWebRtcUrl}
                title={`${session.appTitle} Live WebRTC Stream`}
                style={{
                  width: '100%',
                  height: webrtcExpanded ? 'min(640px, 78vh)' : 'min(540px, 68vh)',
                  border: '1px solid rgba(255,255,255,0.14)',
                  borderRadius: 16,
                  background: '#050811'
                }}
                allow="autoplay; fullscreen; gamepad; microphone; camera; clipboard-read; clipboard-write"
              />
            </div>
          ) : (
            <div style={{ display: 'grid', gap: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 14 }}>
                <div>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem', color: '#38bdf8' }}>
                    LIVE CLOUD STREAM VIEWPORT • {(session.streamEndpoint?.mode ?? 'interactive-sandbox').toUpperCase()}
                  </span>
                  <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.7rem', margin: '4px 0 0' }}>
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
                  ● Streaming {effectiveResolution} @ {effectiveFps}fps
                </span>
              </div>

              {/* Native Hardware Moonlight + Ephemeral WireGuard Bar */}
              {isMoonlightSession && (
                <section className="moonlight-native-bar" id="native-moonlight-bar" aria-label="Native Hardware Moonlight & WireGuard">
                  <div className="moonlight-bar-top">
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span className="telemetry-pill" style={{ background: 'rgba(14, 165, 164, 0.25)', color: '#5eead4', fontWeight: 700 }}>
                          🎮 NATIVE HARDWARE MOONLIGHT + WIREGUARD
                        </span>
                        <span className="telemetry-pill" style={{ background: 'rgba(56, 189, 248, 0.18)', color: '#bae6fd' }}>
                          {effectiveCodec} • {effectiveFps}fps • {effectiveHwaccel} {effectiveResolution}
                          {isThinClientLowRam ? ' (4GB Lenovo 80TJ Profile)' : ''}
                        </span>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: '0.81rem', color: '#cbd5e1' }}>
                        <span>
                          <strong>WireGuard Tunnel:</strong>{' '}
                          <span style={{ color: wgActive ? '#86efac' : hasWgConfig ? '#fde047' : '#94a3b8' }}>
                            {wgActive
                              ? '● Active Ephemeral Tunnel'
                              : hasWgConfig
                                ? '◐ Ephemeral Curve25519 Config Ready'
                                : '○ LAN Direct / Sandbox'}
                          </span>
                        </span>
                        <span>•</span>
                        <span>
                          <strong>Thin-Client Daemon:</strong>{' '}
                          {harnessStatus ? (
                            <span style={{ color: harnessStatus.moonlightAvailable ? '#86efac' : '#fde047' }}>
                              {harnessStatus.moonlightAvailable
                                ? `● Ready (${harnessStatus.moonlightBinary ?? 'moonlight'})`
                                : '● Online (Moonlight binary not installed)'}
                            </span>
                          ) : (
                            <span style={{ color: '#94a3b8' }}>Browser Preview Mode</span>
                          )}
                        </span>
                        {sunshinePin && (
                          <>
                            <span>•</span>
                            <span
                              id="moonlight-pairing-pin"
                              style={{
                                fontFamily: 'var(--font-mono)',
                                background: 'rgba(245, 158, 11, 0.22)',
                                color: '#fde68a',
                                padding: '2px 8px',
                                borderRadius: 6,
                                fontWeight: 700
                              }}
                            >
                              Pairing PIN: {sunshinePin}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        id="launch-native-moonlight-btn"
                        type="button"
                        className="btn btn-teal"
                        style={{ padding: '9px 15px', fontSize: '0.84rem' }}
                        disabled={nativeBusy !== null}
                        onClick={() => void handleLaunchNativeMoonlight()}
                      >
                        {nativeBusy === 'launch' ? 'Launching...' : '🚀 Launch Native Moonlight'}
                      </button>
                      <button
                        id="stop-native-moonlight-btn"
                        type="button"
                        className={nativeStreamRunning ? 'btn btn-danger' : 'btn btn-secondary'}
                        style={{ padding: '9px 14px', fontSize: '0.84rem' }}
                        disabled={nativeBusy !== null}
                        onClick={() => void handleStopNativeStream()}
                      >
                        {nativeBusy === 'stop' ? 'Stopping...' : '⏹ Stop Stream & Tunnel'}
                      </button>
                    </div>
                  </div>

                  {nativeNote && (
                    <div
                      id="moonlight-status-note"
                      style={{
                        padding: '8px 12px',
                        borderRadius: 10,
                        background: nativeLaunchResult?.launchedNative
                          ? 'rgba(34, 197, 94, 0.16)'
                          : 'rgba(56, 189, 248, 0.14)',
                        border: nativeLaunchResult?.launchedNative
                          ? '1px solid rgba(34, 197, 94, 0.35)'
                          : '1px solid rgba(56, 189, 248, 0.28)',
                        color: nativeLaunchResult?.launchedNative ? '#86efac' : '#bae6fd',
                        fontSize: '0.8rem',
                        fontWeight: 600
                      }}
                    >
                      {nativeNote}
                    </div>
                  )}

                  {/* Exact CLI Command Preview (ideal for Browser Preview / Debugging) */}
                  <div className="moonlight-cli-preview">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                      <span style={{ fontSize: '0.73rem', fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                        {harnessStatus?.moonlightAvailable
                          ? 'Hardware Moonlight Command (VA-API Wayland)'
                          : 'Browser Preview — Exact Thin-Client Moonlight CLI Command'}
                      </span>
                      <button
                        type="button"
                        className="inline-link-btn"
                        style={{ fontSize: '0.74rem', color: '#5eead4' }}
                        onClick={() => void handleCopyCli(cliCommand)}
                      >
                        {copiedCmd ? '✓ Copied' : 'Copy Command'}
                      </button>
                    </div>
                    <code
                      id="moonlight-cli-cmd"
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: '0.76rem',
                        color: '#e2e8f0',
                        overflowWrap: 'anywhere',
                        display: 'block',
                        lineHeight: 1.45
                      }}
                    >
                      $ {cliCommand}
                    </code>
                  </div>
                </section>
              )}

              <div
                style={{
                  background: '#0d1320',
                  borderRadius: 18,
                  padding: 18,
                  border: '1px solid rgba(255,255,255,0.08)',
                  display: 'grid',
                  gap: 9,
                  fontFamily: 'var(--font-mono)',
                  fontSize: '0.81rem',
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
                  {session.streamEndpoint?.url || `${launchPayload?.host || session.streamEndpoint?.host}:${launchPayload?.port || session.streamEndpoint?.port} (${session.streamEndpoint?.wireguardPeer || 'direct'})`}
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

      {/* Guide-Button (G) Slide-Over AI Overlay */}
      {guideOpen && (
        <div className="guide-backdrop" onClick={toggleGuide}>
          <aside className="guide-drawer" onClick={(e) => e.stopPropagation()} aria-label={`${mascotName} In-Game Guide Overlay`}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <PepperMascot mood="gaming" size={58} />
                <div>
                  <h2 style={{ fontFamily: 'var(--font-display)', margin: 0, fontSize: '1.35rem' }}>
                    {mascotName} Guide
                  </h2>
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
                placeholder={`Ask ${mascotName} for a hint or idea...`}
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
              <button
                className="btn btn-teal"
                onClick={() => handleExitWithCleanup('suspended')}
              >
                Save Worlds &amp; Suspend Cloud VM
              </button>
              <button
                className="btn btn-danger"
                onClick={() => handleExitWithCleanup('ended')}
              >
                End Session &amp; Return Home
              </button>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
