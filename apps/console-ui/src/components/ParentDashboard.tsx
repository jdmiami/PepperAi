import { useCallback, useEffect, useState } from 'react';
import { pepperApi, type ParentOverviewResponse } from '../api/client';

interface ParentDashboardProps {
  onBackToConsole: () => void;
}

export function ParentDashboard({ onBackToConsole }: ParentDashboardProps) {
  const [data, setData] = useState<ParentOverviewResponse | null>(null);
  const [capInput, setCapInput] = useState('25');
  const [notice, setNotice] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLoadError(null);
      const overview = await pepperApi.fetchParentOverview();
      setData(overview);
      setCapInput(String(overview.household.monthlyBudgetCapUsd));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load Parent Companion Dashboard.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loadError) {
    return (
      <main className="console-main">
        <div className="card-panel" style={{ maxWidth: 560, margin: '24px auto', textAlign: 'center' }}>
          <h1 className="section-title">Couldn&apos;t load Parent Dashboard</h1>
          <p style={{ color: 'var(--ink-secondary)' }}>{loadError}</p>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: 16 }}>
            <button className="btn btn-primary" onClick={() => void load()}>
              Retry
            </button>
            <button className="btn btn-secondary" onClick={onBackToConsole}>
              ← Back to Console OS
            </button>
          </div>
        </div>
      </main>
    );
  }

  if (!data) {
    return (
      <main className="console-main">
        <p>Loading Parent Companion Dashboard...</p>
      </main>
    );
  }

  const { household, providers, gpuAiCatalog, liveCloudProvisioning } = data;
  const pending = household.pendingApprovals.filter((a) => a.status === 'pending');
  const liveSessions = household.activeSessions.filter((s) => s.status === 'streaming' || s.status === 'hydrating');
  const spendPct = Math.min(
    100,
    household.monthlyBudgetCapUsd > 0 ? (household.monthlySpendUsd / household.monthlyBudgetCapUsd) * 100 : 100
  );

  const handleApproval = async (id: string, decision: 'approved' | 'denied') => {
    await pepperApi.resolveApproval(id, decision);
    setNotice(`Request ${decision}!`);
    await load();
  };

  const handleBudgetSave = async () => {
    await pepperApi.updateBudget({ monthlyBudgetCapUsd: Number(capInput) });
    setNotice('Monthly cloud GPU budget cap updated.');
    await load();
  };

  const toggleLiveMode = async () => {
    await pepperApi.updateBudget({ liveCloudProvisioning: !liveCloudProvisioning });
    setNotice(
      !liveCloudProvisioning
        ? 'Live Cloud Provisioning ENABLED (billable BYOK cloud VMs allowed within cap).'
        : 'Sandbox Mode ENABLED (all demos stay $0/hr).'
    );
    await load();
  };

  return (
    <main className="console-main">
      <div className="section-header">
        <div>
          <span style={{ fontWeight: 800, fontSize: '0.8rem', color: 'var(--teal)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Parent Companion Portal
          </span>
          <h1 className="section-title" style={{ fontSize: '2rem' }}>
            {household.name} — Controls &amp; Cloud Budget
          </h1>
        </div>
        <button id="back-to-console-btn" className="btn btn-primary" onClick={onBackToConsole}>
          ← Back to Console OS
        </button>
      </div>

      {notice && (
        <div
          style={{
            padding: '12px 16px',
            borderRadius: 14,
            background: 'var(--leaf-soft)',
            border: '1px solid rgba(21,128,61,0.28)',
            color: 'var(--leaf)',
            fontWeight: 700
          }}
        >
          {notice}
        </div>
      )}

      {/* Top KPI Strip */}
      <section className="stat-strip">
        <div className="stat-box">
          <div className="stat-label">Monthly Cloud VM Spend</div>
          <div className="stat-value">
            ${household.monthlySpendUsd.toFixed(2)}{' '}
            <span style={{ fontSize: '0.95rem', color: 'var(--ink-muted)' }}>/ ${household.monthlyBudgetCapUsd.toFixed(2)}</span>
          </div>
          <div className="progress-track">
            <div className={`progress-fill ${spendPct < 75 ? 'done' : ''}`} style={{ width: `${spendPct}%` }} />
          </div>
        </div>

        <div className="stat-box">
          <div className="stat-label">Pending App Approvals</div>
          <div className="stat-value" style={{ color: pending.length > 0 ? 'var(--amber)' : 'var(--leaf)' }}>
            {pending.length}
          </div>
          <div style={{ fontSize: '0.82rem', color: 'var(--ink-secondary)' }}>1-tap approve or deny below</div>
        </div>

        <div className="stat-box">
          <div className="stat-label">Paired Thin Clients Online</div>
          <div className="stat-value">{household.devices.filter((d) => d.online).length}</div>
          <div style={{ fontSize: '0.82rem', color: 'var(--ink-secondary)' }}>
            Pairing Code: <strong style={{ fontFamily: 'var(--font-mono)' }}>{household.pairingCode}</strong>
          </div>
        </div>

        <div className="stat-box">
          <div className="stat-label">Active Cloud VMs</div>
          <div className="stat-value">{liveSessions.length}</div>
          <div style={{ fontSize: '0.82rem', color: 'var(--ink-secondary)' }}>Auto-suspends on idle or cap</div>
        </div>
      </section>

      <div className="parent-grid">
        {/* 1-Tap App Approvals */}
        <section className="card-panel">
          <h2 className="section-title" style={{ fontSize: '1.3rem', marginBottom: 14 }}>
            Pending Kid Requests ({pending.length})
          </h2>
          {pending.length === 0 ? (
            <p style={{ color: 'var(--ink-secondary)', margin: 0 }}>All caught up! No pending game or cloud VM requests.</p>
          ) : (
            <div style={{ display: 'grid', gap: 12 }}>
              {pending.map((item) => (
                <div key={item.id} className="step-item">
                  <div style={{ fontWeight: 700 }}>
                    {item.kidName} wants {item.appTitle}
                  </div>
                  <div style={{ fontSize: '0.84rem', color: 'var(--ink-secondary)', margin: '4px 0 10px' }}>
                    {item.requestedReason}
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      id={`approve-${item.id}`}
                      className="btn btn-teal"
                      style={{ padding: '8px 14px', fontSize: '0.84rem' }}
                      onClick={() => void handleApproval(item.id, 'approved')}
                    >
                      Approve
                    </button>
                    <button
                      className="btn btn-secondary"
                      style={{ padding: '8px 14px', fontSize: '0.84rem' }}
                      onClick={() => void handleApproval(item.id, 'denied')}
                    >
                      Deny
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Budget Cap & Provisioning Safety Switch */}
        <section className="card-panel">
          <h2 className="section-title" style={{ fontSize: '1.3rem', marginBottom: 14 }}>
            Cloud Budget Cap &amp; Safety Guard
          </h2>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 14 }}>
            <input
              type="number"
              min="0"
              step="5"
              value={capInput}
              onChange={(e) => setCapInput(e.target.value)}
              className="pepper-input"
              style={{ minWidth: 110, maxWidth: 150 }}
            />
            <button className="btn btn-primary" onClick={() => void handleBudgetSave()}>
              Save Monthly Cap ($)
            </button>
          </div>
          <p style={{ fontSize: '0.88rem', color: 'var(--ink-secondary)', margin: '0 0 14px' }}>
            When spend reaches the cap, active cloud VMs flush saves and auto-suspend while free Tier 0 Local apps stay playable.
          </p>
          <button className={liveCloudProvisioning ? 'btn btn-danger' : 'btn btn-secondary'} onClick={() => void toggleLiveMode()}>
            {liveCloudProvisioning ? '⚡ Live BYOK Cloud VMs: ON (Click for Sandbox)' : '🛡️ Safe Sandbox Mode: ON ($0 Demos)'}
          </button>
        </section>

        {/* Kid Profiles & Playtime Limits */}
        <section className="card-panel">
          <h2 className="section-title" style={{ fontSize: '1.3rem', marginBottom: 14 }}>
            Kid Profiles &amp; Playtime Limits
          </h2>
          <div style={{ display: 'grid', gap: 12 }}>
            {household.profiles
              .filter((p) => p.ageTier !== 'parent')
              .map((p) => (
                <div key={p.id} className="step-item" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                  <div>
                    <div style={{ fontWeight: 700 }}>
                      {p.avatarEmoji} {p.name} (Age {p.age} • {p.ageTier})
                    </div>
                    <div style={{ fontSize: '0.82rem', color: 'var(--ink-secondary)' }}>
                      {p.usedMinutesToday} / {p.dailyLimitMinutes} min today • Bedtime {p.bedtimeHour}:00
                    </div>
                  </div>
                  <button
                    className="btn btn-secondary"
                    style={{ padding: '7px 12px', fontSize: '0.8rem' }}
                    onClick={async () => {
                      await pepperApi.updateProfileLimits(p.id, { dailyLimitMinutes: p.dailyLimitMinutes + 15 });
                      setNotice(`Added +15 bonus minutes for ${p.name}!`);
                      await load();
                    }}
                  >
                    +15m Bonus
                  </button>
                </div>
              ))}
          </div>

          <AddKidInlineForm
            onCreated={async (name) => {
              setNotice(`Created profile for ${name}! Default PIN: ▲ ● ■ ★`);
              await load();
            }}
          />
        </section>

        {/* Active VM Sessions & Paired Devices */}
        <section className="card-panel">
          <h2 className="section-title" style={{ fontSize: '1.3rem', marginBottom: 14 }}>
            Live Cloud Sessions &amp; Paired Thin Clients
          </h2>
          {liveSessions.length > 0 && (
            <div style={{ display: 'grid', gap: 10, marginBottom: 16 }}>
              {liveSessions.map((s) => (
                <div key={s.id} className="step-item" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                  <div>
                    <div style={{ fontWeight: 700 }}>
                      {s.kidName} • {s.appTitle}
                    </div>
                    <div style={{ fontSize: '0.8rem', fontFamily: 'var(--font-mono)', color: 'var(--ink-secondary)' }}>
                      {s.providerId} ({s.providerInstanceId}) • ${s.accruedCostUsd.toFixed(4)}
                    </div>
                  </div>
                  <button
                    className="btn btn-danger"
                    style={{ padding: '7px 12px', fontSize: '0.8rem' }}
                    onClick={async () => {
                      await pepperApi.suspendSession(s.id);
                      setNotice(`Saved & suspended ${s.appTitle}.`);
                      await load();
                    }}
                  >
                    Suspend
                  </button>
                </div>
              ))}
            </div>
          )}

          <div style={{ display: 'grid', gap: 10 }}>
            {household.devices.map((d) => (
              <div key={d.id} className="step-item">
                <div style={{ fontWeight: 700 }}>
                  🟢 {d.name} <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.76rem', color: 'var(--teal)' }}>[{d.bootMode}]</span>
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--ink-secondary)' }}>{d.hardwareSummary}</div>
              </div>
            ))}
          </div>
          <button
            className="btn btn-secondary"
            style={{ marginTop: 12, fontSize: '0.84rem' }}
            onClick={async () => {
              const res = await pepperApi.regeneratePairingCode();
              setNotice(`New thin-client pairing code generated: ${res.pairingCode}`);
              await load();
            }}
          >
            Rotate Pairing Code ({household.pairingCode})
          </button>
        </section>
      </div>

      {/* Pluggable Multi-Cloud Broker + Live GPU.ai Catalog */}
      <section className="card-panel">
        <div className="section-header" style={{ marginBottom: 14 }}>
          <h2 className="section-title" style={{ fontSize: '1.3rem' }}>
            Multi-Cloud + Homelab VM Broker (BYOK)
          </h2>
          <span className="status-chip">GPU.ai Catalog: {gpuAiCatalog.source}</span>
        </div>
        <table className="table-clean">
          <thead>
            <tr>
              <th>Adapter</th>
              <th>Guest OS</th>
              <th>Est. Rate</th>
              <th>Suspend/Resume</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {providers.map((prov) => (
              <tr key={prov.id}>
                <td>
                  <strong>{prov.name}</strong>
                  <div style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>{prov.description}</div>
                </td>
                <td style={{ textTransform: 'capitalize' }}>{prov.guestOs}</td>
                <td style={{ fontFamily: 'var(--font-mono)' }}>{prov.estimatedHourlyRange}</td>
                <td>{prov.supportsSuspendResume ? 'Yes' : 'Ephemeral + Cloud Saves'}</td>
                <td>
                  <span className="status-chip">
                    {prov.configured ? (prov.mode === 'live' ? 'Live Key' : 'Key Ready (Sandbox)') : 'Add Key in .env'}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {gpuAiCatalog.types.length > 0 && (
          <div style={{ marginTop: 16, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {gpuAiCatalog.types.slice(0, 6).map((t) => (
              <span key={t.gpu_type} className="status-chip" style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}>
                {t.gpu_type}
                {t.vram_gb ? ` (${t.vram_gb}GB)` : ''}
                {typeof t.min_price_per_hour === 'number' ? ` • $${t.min_price_per_hour.toFixed(2)}/hr` : ''}
              </span>
            ))}
          </div>
        )}
      </section>

      {/* Kid-Safe AI Activity Log */}
      <section className="card-panel">
        <h2 className="section-title" style={{ fontSize: '1.3rem', marginBottom: 14 }}>
          Kid-Safe AI &amp; Session Activity Feed
        </h2>
        <div style={{ display: 'grid', gap: 8 }}>
          {household.activityLog.slice(0, 10).map((entry) => (
            <div
              key={entry.id}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                gap: 12,
                padding: '9px 12px',
                borderRadius: 12,
                background: entry.flagged ? 'var(--rose-soft)' : 'var(--bg-canvas)',
                fontSize: '0.86rem'
              }}
            >
              <div>
                <strong>{entry.kidName}</strong>: {entry.summary}
              </div>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.74rem', color: 'var(--ink-muted)', flexShrink: 0 }}>
                {new Date(entry.timestamp).toLocaleTimeString()}
              </span>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}

function AddKidInlineForm({ onCreated }: { onCreated: (name: string) => Promise<void> }) {
  const [name, setName] = useState('');
  const [age, setAge] = useState('8');
  const [emoji, setEmoji] = useState('🚀');
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || saving) return;
    setSaving(true);
    try {
      const numericAge = Math.max(4, Math.min(17, Number(age) || 8));
      const ageTier = numericAge <= 8 ? 'explorer' : numericAge <= 12 ? 'builder' : 'teen';
      await pepperApi.addKidProfile({
        name: name.trim(),
        age: numericAge,
        ageTier,
        avatarEmoji: emoji,
        pin: ['triangle', 'circle', 'square', 'star']
      });
      const createdName = name.trim();
      setName('');
      await onCreated(createdName);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void submit(e)}
      style={{
        marginTop: 14,
        paddingTop: 14,
        borderTop: '1px solid var(--border-subtle)',
        display: 'flex',
        gap: 8,
        flexWrap: 'wrap',
        alignItems: 'center'
      }}
    >
      <select
        aria-label="Avatar"
        value={emoji}
        onChange={(e) => setEmoji(e.target.value)}
        className="pepper-input"
        style={{ minWidth: 66, flex: '0 0 auto', padding: '9px 10px' }}
      >
        <option value="🚀">🚀</option>
        <option value="🦄">🦄</option>
        <option value="🐼">🐼</option>
        <option value="🤖">🤖</option>
        <option value="🐉">🐉</option>
      </select>
      <input
        className="pepper-input"
        style={{ minWidth: 130, padding: '9px 12px', fontSize: '0.88rem' }}
        placeholder="Add kid name..."
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <input
        type="number"
        min="4"
        max="17"
        className="pepper-input"
        style={{ width: 72, minWidth: 72, flex: '0 0 auto', padding: '9px 10px', fontSize: '0.88rem' }}
        value={age}
        onChange={(e) => setAge(e.target.value)}
        aria-label="Kid age"
      />
      <button className="btn btn-teal" style={{ padding: '9px 14px', fontSize: '0.84rem' }} type="submit" disabled={saving || !name.trim()}>
        + Add Kid
      </button>
    </form>
  );
}
