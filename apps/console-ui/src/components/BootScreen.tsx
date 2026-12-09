import { useEffect, useState } from 'react';
import type { BootManifest } from '@pepperai/shared';
import { pepperApi, type DeviceHandshakeResponse } from '../api/client';
import { PepperMascot } from './PepperMascot';

interface BootScreenProps {
  onBootComplete: (manifest: BootManifest, handshake: DeviceHandshakeResponse) => void;
}

interface BootStep {
  tag: string;
  text: string;
  state: 'pending' | 'active' | 'done';
}

export function BootScreen({ onBootComplete }: BootScreenProps) {
  const [steps, setSteps] = useState<BootStep[]>([
    { tag: 'STAGE 0', text: 'Pepper Seed micro-kernel brought up Wi-Fi 6 / Ethernet link', state: 'active' },
    { tag: 'ONLINE', text: 'Probing PepperAi Control Plane & fetching signed boot manifest...', state: 'pending' },
    { tag: 'STAGE 1', text: 'Streaming Pepper AI Harness squashfs into tmpfs RAM (SHA-256)...', state: 'pending' },
    { tag: 'HANDSHAKE', text: 'Verifying household device pairing -> straight to login...', state: 'pending' }
  ]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function runBoot() {
      try {
        await new Promise((r) => setTimeout(r, 380));
        if (cancelled) return;
        setSteps((prev) =>
          prev.map((s, idx) =>
            idx === 0 ? { ...s, state: 'done' } : idx === 1 ? { ...s, state: 'active' } : s
          )
        );

        const manifest = await pepperApi.fetchBootManifest('dev-living-room');
        if (cancelled) return;

        setSteps((prev) =>
          prev.map((s, idx) =>
            idx === 1
              ? {
                  ...s,
                  text: `Online! Manifest v${manifest.version} (${manifest.stage0.pepperSeedVersion})`,
                  state: 'done'
                }
              : idx === 2
                ? {
                    ...s,
                    text: `Loaded Stage 1 Pepper AI Harness (${manifest.stage1.harnessSizeMb} MB) into RAM — SHA-256 verified`,
                    state: 'active'
                  }
                : s
          )
        );

        await new Promise((r) => setTimeout(r, 420));
        if (cancelled) return;

        setSteps((prev) =>
          prev.map((s, idx) =>
            idx === 2 ? { ...s, state: 'done' } : idx === 3 ? { ...s, state: 'active' } : s
          )
        );

        const handshake = await pepperApi.deviceHandshake('dev-living-room');
        if (cancelled) return;

        setSteps((prev) =>
          prev.map((s, idx) =>
            idx === 3
              ? {
                  ...s,
                  text: `Household recognized: ${handshake.household.name} — ready for kid login!`,
                  state: 'done'
                }
              : s
          )
        );

        await new Promise((r) => setTimeout(r, 450));
        if (!cancelled) onBootComplete(manifest, handshake);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to reach PepperAi Control Plane');
        }
      }
    }

    void runBoot();
    return () => {
      cancelled = true;
    };
  }, [onBootComplete]);

  return (
    <main className="boot-screen">
      <section className="boot-card" aria-label="PepperAi Thin-Client Boot">
        <div className="boot-header">
          <PepperMascot mood="downloading" size={86} />
          <div>
            <h1 className="boot-title">PepperAi Thin-Client Boot</h1>
            <p className="boot-subtitle">
              Zero local disk bloat — booting barely enough to connect online and load the Pepper AI Harness into RAM.
            </p>
          </div>
        </div>

        <div className="boot-log" role="status" aria-live="polite">
          {steps.map((step) => (
            <div key={step.tag} className={`boot-line ${step.state}`}>
              <span className="boot-tag">[{step.tag}]</span>
              <span>
                {step.state === 'done' ? '✓ ' : step.state === 'active' ? '▸ ' : '· '}
                {step.text}
              </span>
            </div>
          ))}
        </div>

        {error && (
          <div style={{ marginTop: 18, color: '#fda4af', fontWeight: 600 }}>
            Connection paused: {error}. Make sure the PepperAi Control Plane is running on port 4321.
          </div>
        )}
      </section>
    </main>
  );
}
