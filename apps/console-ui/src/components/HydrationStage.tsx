import { useEffect, useState } from 'react';
import type { ActiveSession } from '@pepperai/shared';
import { pepperApi } from '../api/client';
import { PepperMascot } from './PepperMascot';

interface HydrationStageProps {
  session: ActiveSession;
  onSessionUpdate: (session: ActiveSession) => void;
  onEnterStream: (session: ActiveSession) => void;
  onCancel: () => void;
}

export function HydrationStage({ session, onSessionUpdate, onEnterStream, onCancel }: HydrationStageProps) {
  const [questionIdx, setQuestionIdx] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [score, setScore] = useState(0);

  useEffect(() => {
    const unsub = pepperApi.subscribeSession(session.id, (updated) => {
      onSessionUpdate(updated);
    });
    return unsub;
  }, [session.id, onSessionUpdate]);

  const currentQuestion = session.warmupQuestions[questionIdx % session.warmupQuestions.length];
  const isReady = session.status === 'streaming' || session.status === 'ready';

  return (
    <main className="console-main">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <span style={{ fontWeight: 800, fontSize: '0.82rem', color: 'var(--pepper)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            On-Demand Online Hydration
          </span>
          <h1 className="section-title" style={{ fontSize: '2rem' }}>
            Preparing {session.appTitle}
          </h1>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          {isReady && (
            <button id="enter-stream-btn" className="btn btn-primary" onClick={() => onEnterStream(session)}>
              Jump Into {session.appTitle} →
            </button>
          )}
          <button className="btn btn-secondary" onClick={onCancel}>
            Cancel &amp; Save
          </button>
        </div>
      </div>

      <div className="hydration-grid">
        {/* Left: Live Loading-File Transfer & Cloud VM Orchestration */}
        <section className="card-panel" aria-label="Hydration Progress">
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <PepperMascot mood={isReady ? 'excited' : 'downloading'} size={84} />
            <div>
              <h2 style={{ fontFamily: 'var(--font-display)', margin: 0, fontSize: '1.35rem' }}>
                {isReady
                  ? 'All loading files verified & stream locked on!'
                  : 'Transferring only the files you need into RAM...'}
              </h2>
              <p style={{ margin: '4px 0 0', color: 'var(--ink-secondary)', fontSize: '0.9rem' }}>
                Provider: <strong>{session.providerId.toUpperCase()}</strong> • Protocol:{' '}
                <strong style={{ fontFamily: 'var(--font-mono)' }}>{session.streamProtocol}</strong> • Est.{' '}
                <strong>{session.costPerHourUsd === 0 ? '$0.00/hr' : `$${session.costPerHourUsd.toFixed(2)}/hr`}</strong>
              </p>
            </div>
          </div>

          <div className="step-list">
            {session.hydrationSteps.map((step) => (
              <div key={step.id} className="step-item">
                <div className="step-top">
                  <span>
                    {step.status === 'done' ? '✓ ' : step.status === 'active' ? '▸ ' : '○ '}
                    {step.label}
                  </span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.8rem', color: step.status === 'done' ? 'var(--leaf)' : 'var(--pepper)' }}>
                    {step.progressPct}%
                  </span>
                </div>
                <div className="step-detail">{step.detail}</div>
                <div className="progress-track">
                  <div
                    className={`progress-fill ${step.status === 'done' ? 'done' : ''}`}
                    style={{ width: `${step.progressPct}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          <div
            style={{
              marginTop: 18,
              padding: '12px 14px',
              background: 'var(--bg-well)',
              borderRadius: 14,
              fontSize: '0.82rem',
              color: 'var(--ink-secondary)'
            }}
          >
            <strong>Thin-Client RAM Modules:</strong>{' '}
            {session.requiredModules.map((m) => `${m.id} (${m.sizeMb} MB)`).join(' • ')}
          </div>
        </section>

        {/* Right: Pepper Warm-Up Mini-Trivia While VM Boots */}
        <section className="card-panel" aria-label="Pepper Warm-Up Game">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontWeight: 800, fontSize: '0.8rem', color: 'var(--teal)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Pepper Warm-Up Mini-Game
            </span>
            <span className="status-chip">⭐ Score: {score}</span>
          </div>

          {currentQuestion && (
            <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.25rem', margin: 0, lineHeight: 1.35 }}>
                {currentQuestion.prompt}
              </h3>

              {currentQuestion.choices.map((choice, idx) => {
                const isSelected = picked === idx;
                const isCorrect = idx === currentQuestion.correctIndex;
                const cls =
                  picked === null
                    ? 'trivia-choice'
                    : isCorrect
                      ? 'trivia-choice correct'
                      : isSelected
                        ? 'trivia-choice wrong'
                        : 'trivia-choice';

                return (
                  <button
                    key={choice}
                    className={cls}
                    disabled={picked !== null}
                    onClick={() => {
                      setPicked(idx);
                      if (idx === currentQuestion.correctIndex) setScore((s) => s + 1);
                    }}
                  >
                    {choice}
                  </button>
                );
              })}

              {picked !== null && (
                <div
                  style={{
                    background: 'var(--teal-soft)',
                    borderRadius: 14,
                    padding: '12px 14px',
                    fontSize: '0.9rem',
                    color: 'var(--ink-primary)'
                  }}
                >
                  <strong>Pepper Fun Fact:</strong> {currentQuestion.funFact}
                  {session.warmupQuestions.length > 1 && (
                    <div style={{ marginTop: 10 }}>
                      <button
                        className="btn btn-secondary"
                        onClick={() => {
                          setQuestionIdx((q) => q + 1);
                          setPicked(null);
                        }}
                      >
                        Next Question →
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {isReady && (
            <div
              style={{
                marginTop: 20,
                padding: 16,
                borderRadius: 16,
                background: 'var(--leaf-soft)',
                border: '1.5px solid rgba(21,128,61,0.28)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10
              }}
            >
              <strong style={{ color: 'var(--leaf)' }}>Your stream is ready!</strong>
              <button className="btn btn-primary" onClick={() => onEnterStream(session)}>
                Launch {session.appTitle} Now →
              </button>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
