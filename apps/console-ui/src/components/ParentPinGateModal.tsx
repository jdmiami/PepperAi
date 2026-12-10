import { useCallback, useEffect, useState } from 'react';
import type { PinSymbol } from '@pepperai/shared';
import { pepperApi } from '../api/client';

const SYMBOLS: Array<{ id: PinSymbol; glyph: string; label: string; keyHint: string; color: string }> = [
  { id: 'triangle', glyph: '▲', label: 'Triangle', keyHint: '1 / Y', color: '#15803D' },
  { id: 'circle', glyph: '●', label: 'Circle', keyHint: '2 / B', color: '#E94A22' },
  { id: 'square', glyph: '■', label: 'Square', keyHint: '3 / X', color: '#0284C7' },
  { id: 'star', glyph: '★', label: 'Star', keyHint: '4 / A', color: '#D97706' }
];

interface ParentPinGateModalProps {
  title: string;
  subtitle: string;
  parentProfileId?: string;
  onUnlocked: () => void;
  onClose: () => void;
}

export function ParentPinGateModal({
  title,
  subtitle,
  parentProfileId = 'parent-alex',
  onUnlocked,
  onClose
}: ParentPinGateModalProps) {
  const [pin, setPin] = useState<PinSymbol[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const pushSymbol = useCallback(
    async (sym: PinSymbol) => {
      if (submitting) return;
      setError(null);
      const next = [...pin, sym].slice(0, 4);
      setPin(next);

      if (next.length === 4) {
        setSubmitting(true);
        try {
          const res = await pepperApi.kidLogin(parentProfileId, next);
          if (res.authenticated) {
            onUnlocked();
          } else {
            setError('Parent PIN did not match. Try again.');
            setPin([]);
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Parent PIN did not match.');
          setPin([]);
        } finally {
          setSubmitting(false);
        }
      }
    },
    [onUnlocked, parentProfileId, pin, submitting]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '1') void pushSymbol('triangle');
      else if (e.key === '2') void pushSymbol('circle');
      else if (e.key === '3') void pushSymbol('square');
      else if (e.key === '4') void pushSymbol('star');
      else if (e.key === 'Backspace') setPin((p) => p.slice(0, -1));
      else if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, pushSymbol]);

  return (
    <div className="console-modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label={title}>
      <div className="pin-panel" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 460 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="status-chip" style={{ background: 'var(--teal-soft)', color: 'var(--teal)', borderColor: 'rgba(14,143,144,0.28)' }}>
            🔐 Parent Gate
          </span>
          <button className="btn btn-ghost" style={{ padding: '6px 10px' }} onClick={onClose}>
            ✕ Close
          </button>
        </div>

        <h2 style={{ fontFamily: 'var(--font-display)', margin: '2px 0 0', fontSize: '1.45rem' }}>{title}</h2>
        <p style={{ margin: 0, color: 'var(--ink-secondary)', fontSize: '0.88rem' }}>{subtitle}</p>

        <div className="pin-slots" aria-label="Parent PIN slots">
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
              id={`parent-gate-${sym.id}`}
              className="symbol-btn"
              onClick={() => void pushSymbol(sym.id)}
              disabled={submitting}
            >
              <span className="symbol-glyph" style={{ color: sym.color }}>
                {sym.glyph}
              </span>
              <span style={{ fontWeight: 700, fontSize: '0.8rem' }}>{sym.label}</span>
              <span className="symbol-key">{sym.keyHint}</span>
            </button>
          ))}
        </div>

        {error && <div style={{ color: 'var(--rose)', fontWeight: 700, fontSize: '0.88rem' }}>{error}</div>}

        <div
          style={{
            background: 'var(--bg-well)',
            borderRadius: 12,
            padding: '9px 12px',
            fontSize: '0.8rem',
            color: 'var(--ink-secondary)'
          }}
        >
          Demo Parent PIN: <strong style={{ fontFamily: 'var(--font-mono)' }}>▲ ● ■ ★ (keys 1-2-3-4)</strong>
        </div>
      </div>
    </div>
  );
}
