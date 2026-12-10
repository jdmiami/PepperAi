import { useEffect, useState } from 'react';
import {
  createDefaultHouseholdBranding,
  type HouseholdBranding,
  type KidProfile,
  type PinSymbol
} from '@pepperai/shared';
import { pepperApi, type CatalogItemWithPolicy, type DeviceHandshakeResponse } from '../api/client';
import { formatHour12 } from '../utils/branding';
import { PepperMascot } from './PepperMascot';

const SYMBOLS: Array<{ id: PinSymbol; glyph: string; label: string; keyHint: string; color: string }> = [
  { id: 'triangle', glyph: '▲', label: 'Triangle', keyHint: 'Key 1 / Y', color: '#15803D' },
  { id: 'circle', glyph: '●', label: 'Circle', keyHint: 'Key 2 / B', color: '#E94A22' },
  { id: 'square', glyph: '■', label: 'Square', keyHint: 'Key 3 / X', color: '#0284C7' },
  { id: 'star', glyph: '★', label: 'Star', keyHint: 'Key 4 / A', color: '#D97706' }
];

const DEMO_PIN_HINTS: Record<string, string> = {
  'kid-maya': '▲ ▲ ● ●  (keys 1-1-2-2)',
  'kid-leo': '● ■ ★ ▲  (keys 2-3-4-1)',
  'parent-alex': '▲ ● ■ ★  (keys 1-2-3-4)'
};

interface LoginScreenProps {
  handshake: DeviceHandshakeResponse;
  branding?: HouseholdBranding;
  onLoggedIn: (profile: Omit<KidProfile, 'pin'>, catalog: CatalogItemWithPolicy[]) => void;
  onOpenParentDashboard: () => void;
  onOpenMiniBrowser: (url?: string) => void;
}

export function LoginScreen({
  handshake,
  branding,
  onLoggedIn,
  onOpenParentDashboard,
  onOpenMiniBrowser
}: LoginScreenProps) {
  const activeBranding =
    branding ?? handshake.branding ?? handshake.household.branding ?? createDefaultHouseholdBranding();
  const [selected, setSelected] = useState<Omit<KidProfile, 'pin'> | null>(null);
  const [pin, setPin] = useState<PinSymbol[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const pushSymbol = async (sym: PinSymbol) => {
    if (!selected || submitting) return;
    setError(null);
    const next = [...pin, sym].slice(0, 4);
    setPin(next);

    if (next.length === 4) {
      setSubmitting(true);
      try {
        const res = await pepperApi.kidLogin(selected.id, next);
        if (res.profile.ageTier === 'parent') {
          onOpenParentDashboard();
        } else {
          onLoggedIn(res.profile, res.catalog);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'PIN did not match');
        setPin([]);
      } finally {
        setSubmitting(false);
      }
    }
  };

  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '1') void pushSymbol('triangle');
      else if (e.key === '2') void pushSymbol('circle');
      else if (e.key === '3') void pushSymbol('square');
      else if (e.key === '4') void pushSymbol('star');
      else if (e.key === 'Backspace') setPin((p) => p.slice(0, -1));
      else if (e.key === 'Escape') {
        setSelected(null);
        setPin([]);
        setError(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const demoHint = selected ? DEMO_PIN_HINTS[selected.id] : undefined;

  return (
    <section className="login-stage" aria-label="Household Login">
      <div className="login-hero">
        <PepperMascot mood={selected ? 'excited' : 'happy'} size={selected ? 68 : 96} />
        <span className="eyebrow-tag" style={{ color: 'var(--teal)' }}>
          {activeBranding.consoleTitle} • {activeBranding.tagline}
        </span>
        <h1>Welcome home, {handshake.household.name}!</h1>
        {!selected && (
          <p>
            {activeBranding.welcomeMessage}{' '}
            <span style={{ color: 'var(--ink-muted)' }}>
              ({handshake.device.name} • {activeBranding.mascotName} ready)
            </span>
          </p>
        )}
      </div>

      {!selected ? (
        <>
          <div className="avatar-grid">
            {handshake.profiles.map((profile) => (
              <button
                key={profile.id}
                id={`login-avatar-${profile.id}`}
                className="avatar-card"
                onClick={() => {
                  setSelected(profile);
                  setPin([]);
                  setError(null);
                }}
              >
                <div className="avatar-orb" style={{ background: profile.avatarColor }}>
                  <span>{profile.avatarEmoji}</span>
                </div>
                <div className="avatar-name">{profile.name}</div>
                <div className="avatar-meta">
                  {profile.ageTier === 'parent'
                    ? 'Parent Companion & Budget Controls'
                    : `Age ${profile.age} • ${profile.ageTier.toUpperCase()} • ${Math.max(
                        0,
                        profile.dailyLimitMinutes - profile.usedMinutesToday
                      )}m left today`}
                </div>
                {profile.ageTier !== 'parent' && profile.schedule?.enabled && (
                  <div className="schedule-mini-pill">
                    🌙 {formatHour12(profile.schedule.startHour)} – {formatHour12(profile.schedule.endHour)}
                  </div>
                )}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center', marginTop: 4 }}>
            <button
              id="login-minibrowser-btn"
              className="btn btn-secondary"
              style={{ padding: '9px 16px', fontSize: '0.86rem' }}
              onClick={() => onOpenMiniBrowser('https://chatgpt.com')}
            >
              🌐 Mini Browser &amp; Keys (Parent Gate)
            </button>
          </div>
        </>
      ) : (
        <div className="pin-panel">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <button
              className="btn btn-ghost"
              onClick={() => {
                setSelected(null);
                setPin([]);
                setError(null);
              }}
            >
              ← Switch Player
            </button>
            <span className="status-chip">
              {selected.avatarEmoji} {selected.name}
            </span>
          </div>

          <h2 style={{ fontFamily: 'var(--font-display)', margin: '4px 0 0', fontSize: '1.5rem' }}>
            Enter your 4-Symbol Console PIN
          </h2>

          <div className="pin-slots" aria-label="Entered PIN symbols">
            {[0, 1, 2, 3].map((idx) => {
              const sym = pin[idx];
              const meta = SYMBOLS.find((s) => s.id === sym);
              return (
                <div key={idx} className={`pin-slot ${sym ? 'filled' : ''}`}>
                  {meta ? meta.glyph : '·'}
                </div>
              );
            })}
          </div>

          <div className="symbol-pad">
            {SYMBOLS.map((sym) => (
              <button
                key={sym.id}
                id={`pin-symbol-${sym.id}`}
                className="symbol-btn"
                onClick={() => void pushSymbol(sym.id)}
                disabled={submitting}
              >
                <span className="symbol-glyph" style={{ color: sym.color }}>
                  {sym.glyph}
                </span>
                <span style={{ fontWeight: 700, fontSize: '0.84rem' }}>{sym.label}</span>
                <span className="symbol-key">{sym.keyHint}</span>
              </button>
            ))}
          </div>

          {error && (
            <div style={{ color: 'var(--rose)', fontWeight: 700, fontSize: '0.92rem' }}>{error}</div>
          )}

          <div
            style={{
              background: 'var(--bg-well)',
              borderRadius: 12,
              padding: '10px 14px',
              fontSize: '0.82rem',
              color: 'var(--ink-secondary)'
            }}
          >
            {demoHint ? (
              <>
                Demo PIN for {selected.name}:{' '}
                <strong style={{ fontFamily: 'var(--font-mono)' }}>{demoHint}</strong>
              </>
            ) : (
              <>Tap your 4-symbol gamepad PIN (or use keys 1–4) set in Family &amp; Branding.</>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
