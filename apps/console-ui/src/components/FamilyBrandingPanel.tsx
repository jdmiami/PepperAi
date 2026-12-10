import { useEffect, useState } from 'react';
import {
  BRANDING_THEME_PRESETS,
  createDefaultHouseholdBranding,
  createDefaultPlaytimeSchedule,
  type CatalogItem,
  type ComputeTier,
  type HouseholdBranding,
  type KidProfile,
  type PinSymbol,
  type PlaytimeSchedule
} from '@pepperai/shared';
import { pepperApi } from '../api/client';
import { applyHouseholdBrandingToRoot, formatHour12 } from '../utils/branding';

interface FamilyBrandingPanelProps {
  householdName: string;
  branding: HouseholdBranding;
  profiles: KidProfile[];
  catalog: CatalogItem[];
  onBrandingSaved: (branding: HouseholdBranding, householdName?: string) => void;
  onProfilesChanged: () => Promise<void>;
}

const AVATAR_EMOJIS = ['🚀', '🦄', '🐼', '🤖', '🐉', '🦊', '🦖', '🎨', '👾', '🦉', '🐬', '⚡'];

const AVATAR_COLORS = [
  '#FF6B35',
  '#0EA5A4',
  '#2563EB',
  '#7C3AED',
  '#E11D48',
  '#16A34A',
  '#D97706',
  '#0891B2'
];

const PIN_SYMBOLS: Array<{ id: PinSymbol; glyph: string; label: string; color: string }> = [
  { id: 'triangle', glyph: '▲', label: 'Triangle', color: '#15803D' },
  { id: 'circle', glyph: '●', label: 'Circle', color: '#E94A22' },
  { id: 'square', glyph: '■', label: 'Square', color: '#0284C7' },
  { id: 'star', glyph: '★', label: 'Star', color: '#D97706' }
];

const COMPUTE_TIER_OPTIONS: Array<{ id: ComputeTier; label: string; sub: string }> = [
  { id: 'tier0-local', label: 'Local RAM & Web', sub: '$0/hr instant apps' },
  { id: 'tier1-linux-cpu', label: 'Linux CPU Studio', sub: 'Scratch, VS Code, Godot' },
  { id: 'tier2-linux-gpu', label: 'Linux GPU Cloud', sub: 'Minecraft, Blender, Steam' },
  { id: 'tier2-windows-gpu', label: 'Windows 11 GPU', sub: 'Roblox & PC games' }
];

const ALL_COMPUTE_TIERS: ComputeTier[] = [
  'tier0-local',
  'tier1-linux-cpu',
  'tier2-linux-gpu',
  'tier2-windows-gpu'
];

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, h) => h);

interface ProfileDraft {
  mode: 'create' | 'edit';
  kidId?: string;
  name: string;
  age: number;
  ageTier: 'explorer' | 'builder' | 'teen';
  avatarEmoji: string;
  avatarColor: string;
  pin: PinSymbol[];
  pinModified: boolean;
  dailyLimitMinutes: number;
  allowedTiers: ComputeTier[];
  schedule: PlaytimeSchedule;
  pinnedAppIds: string[];
}

function makeCreateDraft(): ProfileDraft {
  return {
    mode: 'create',
    name: '',
    age: 8,
    ageTier: 'explorer',
    avatarEmoji: '🚀',
    avatarColor: '#FF6B35',
    pin: ['triangle', 'circle', 'square', 'star'],
    pinModified: true,
    dailyLimitMinutes: 90,
    allowedTiers: ['tier0-local', 'tier1-linux-cpu'],
    schedule: createDefaultPlaytimeSchedule('explorer'),
    pinnedAppIds: ['pixel-sketch', 'math-rocket']
  };
}

function makeEditDraft(profile: KidProfile): ProfileDraft {
  const safeTier: 'explorer' | 'builder' | 'teen' =
    profile.ageTier === 'builder' || profile.ageTier === 'teen' ? profile.ageTier : 'explorer';
  const existingPin = Array.isArray(profile.pin) && profile.pin.length === 4 ? [...profile.pin] : [];
  return {
    mode: 'edit',
    kidId: profile.id,
    name: profile.name,
    age: profile.age,
    ageTier: safeTier,
    avatarEmoji: profile.avatarEmoji || '🚀',
    avatarColor: profile.avatarColor || '#FF6B35',
    pin: existingPin,
    pinModified: false,
    dailyLimitMinutes: profile.dailyLimitMinutes || 90,
    allowedTiers:
      Array.isArray(profile.allowedTiers) && profile.allowedTiers.length > 0
        ? [...profile.allowedTiers]
        : [...ALL_COMPUTE_TIERS],
    schedule: profile.schedule
      ? { ...profile.schedule }
      : {
          ...createDefaultPlaytimeSchedule(safeTier),
          endHour: profile.bedtimeHour || 20
        },
    pinnedAppIds: Array.isArray(profile.pinnedAppIds) ? [...profile.pinnedAppIds] : []
  };
}

export function FamilyBrandingPanel({
  householdName,
  branding,
  profiles,
  catalog,
  onBrandingSaved,
  onProfilesChanged
}: FamilyBrandingPanelProps) {
  // Household branding form state
  const [nameInput, setNameInput] = useState(householdName);
  const [consoleTitle, setConsoleTitle] = useState(branding.consoleTitle);
  const [tagline, setTagline] = useState(branding.tagline);
  const [mascotName, setMascotName] = useState(branding.mascotName);
  const [welcomeMessage, setWelcomeMessage] = useState(branding.welcomeMessage);
  const [accentColor, setAccentColor] = useState(branding.accentColor);
  const [secondaryColor, setSecondaryColor] = useState(branding.secondaryColor);
  const [savingBranding, setSavingBranding] = useState(false);

  // Kid profiles state
  const [editor, setEditor] = useState<ProfileDraft | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setNameInput(householdName);
    setConsoleTitle(branding.consoleTitle);
    setTagline(branding.tagline);
    setMascotName(branding.mascotName);
    setWelcomeMessage(branding.welcomeMessage);
    setAccentColor(branding.accentColor);
    setSecondaryColor(branding.secondaryColor);
  }, [householdName, branding]);

  const kidProfiles = profiles.filter((p) => p.ageTier !== 'parent');
  const canDeleteKid = kidProfiles.length > 1;

  const handleSaveBranding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingBranding) return;
    setSavingBranding(true);
    setBanner(null);
    try {
      const res = await pepperApi.updateBranding({
        householdName: nameInput.trim() || householdName,
        consoleTitle: consoleTitle.trim() || 'PepperAi',
        tagline: tagline.trim() || 'Kid-Safe Cloud Console',
        mascotName: mascotName.trim() || 'Pepper',
        welcomeMessage:
          welcomeMessage.trim() || 'Pick your explorer profile to start creating, learning, and playing!',
        accentColor,
        secondaryColor
      });
      applyHouseholdBrandingToRoot(res.branding);
      onBrandingSaved(res.branding, res.householdName);
      setBanner({
        kind: 'ok',
        text: `Saved household branding! "${res.branding.consoleTitle}" and custom theme colors are live across the console.`
      });
    } catch (err) {
      setBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Unable to save household branding.'
      });
    } finally {
      setSavingBranding(false);
    }
  };

  const handleResetBrandingDefaults = () => {
    const def = createDefaultHouseholdBranding();
    setConsoleTitle(def.consoleTitle);
    setTagline(def.tagline);
    setMascotName(def.mascotName);
    setWelcomeMessage(def.welcomeMessage);
    setAccentColor(def.accentColor);
    setSecondaryColor(def.secondaryColor);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editor || savingProfile) return;
    const trimmedName = editor.name.trim();
    if (!trimmedName) {
      setBanner({ kind: 'warn', text: 'Please enter a name for the kid profile.' });
      return;
    }
    if (editor.mode === 'create' && editor.pin.length !== 4) {
      setBanner({ kind: 'warn', text: 'Please choose 4 gamepad symbols for the new profile PIN.' });
      return;
    }
    if (editor.mode === 'edit' && editor.pinModified && editor.pin.length > 0 && editor.pin.length !== 4) {
      setBanner({ kind: 'warn', text: 'Finish choosing all 4 PIN symbols, or click Clear to keep the existing PIN.' });
      return;
    }

    setSavingProfile(true);
    setBanner(null);
    try {
      const safeAge = Math.max(4, Math.min(17, Math.round(editor.age) || 8));
      const safeLimit = Math.max(15, Math.min(480, Math.round(editor.dailyLimitMinutes) || 90));
      const allowedTiers = editor.allowedTiers.length > 0 ? editor.allowedTiers : (['tier0-local'] as ComputeTier[]);

      if (editor.mode === 'create') {
        await pepperApi.addKidProfile({
          name: trimmedName,
          age: safeAge,
          ageTier: editor.ageTier,
          avatarEmoji: editor.avatarEmoji,
          avatarColor: editor.avatarColor,
          pin: editor.pin,
          pinSymbols: editor.pin,
          dailyLimitMinutes: safeLimit,
          bedtimeHour: editor.schedule.endHour,
          allowedTiers,
          schedule: editor.schedule,
          pinnedAppIds: editor.pinnedAppIds
        });
        setBanner({
          kind: 'ok',
          text: `Created kid profile "${trimmedName}" with custom gamepad PIN & ${editor.pinnedAppIds.length} pinned favorites!`
        });
      } else if (editor.kidId) {
        const shouldSendPin = editor.pinModified && editor.pin.length === 4;
        await pepperApi.updateKidProfile(editor.kidId, {
          name: trimmedName,
          age: safeAge,
          ageTier: editor.ageTier,
          avatarEmoji: editor.avatarEmoji,
          avatarColor: editor.avatarColor,
          ...(shouldSendPin ? { pin: editor.pin, pinSymbols: editor.pin } : {}),
          dailyLimitMinutes: safeLimit,
          bedtimeHour: editor.schedule.endHour,
          allowedTiers,
          schedule: editor.schedule,
          pinnedAppIds: editor.pinnedAppIds
        });
        setBanner({
          kind: 'ok',
          text: `Updated ${trimmedName}'s profile, schedule, and favorite apps!`
        });
      }

      setEditor(null);
      await onProfilesChanged();
    } catch (err) {
      setBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Unable to save kid profile.'
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleDeleteProfile = async (kid: KidProfile) => {
    if (!canDeleteKid || deletingId) return;
    setDeletingId(kid.id);
    setBanner(null);
    try {
      await pepperApi.deleteKidProfile(kid.id);
      if (editor?.kidId === kid.id) setEditor(null);
      setConfirmDeleteId(null);
      setBanner({ kind: 'ok', text: `Deleted profile "${kid.name}".` });
      await onProfilesChanged();
    } catch (err) {
      setBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : `Unable to delete ${kid.name}.`
      });
    } finally {
      setDeletingId(null);
    }
  };

  const toggleTierInDraft = (tier: ComputeTier) => {
    if (!editor) return;
    const exists = editor.allowedTiers.includes(tier);
    const next = exists
      ? editor.allowedTiers.filter((t) => t !== tier)
      : [...editor.allowedTiers, tier];
    setEditor({ ...editor, allowedTiers: next.length ? next : ['tier0-local'] });
  };

  const togglePinnedAppInDraft = (appId: string) => {
    if (!editor) return;
    const exists = editor.pinnedAppIds.includes(appId);
    setEditor({
      ...editor,
      pinnedAppIds: exists
        ? editor.pinnedAppIds.filter((id) => id !== appId)
        : [...editor.pinnedAppIds, appId]
    });
  };

  const pushPinSymbolInDraft = (sym: PinSymbol) => {
    if (!editor) return;
    const base = editor.pinModified ? editor.pin : [];
    const next = [...base, sym].slice(0, 4);
    setEditor({ ...editor, pin: next, pinModified: true });
  };

  const activePresetId = BRANDING_THEME_PRESETS.find(
    (p) =>
      p.accentColor.toLowerCase() === accentColor.toLowerCase() &&
      p.secondaryColor.toLowerCase() === secondaryColor.toLowerCase()
  )?.id;

  return (
    <div className="family-studio-wrap" id="family-branding-panel">
      {banner && (
        <div
          id="family-panel-banner"
          className={`feedback-banner ${
            banner.kind === 'ok' ? 'feedback-ok' : banner.kind === 'warn' ? 'feedback-warn' : 'feedback-err'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" className="inline-link-btn" onClick={() => setBanner(null)}>
            Dismiss
          </button>
        </div>
      )}

      {/* SECTION 1: Household Branding & Live Theme Studio */}
      <section className="card-panel" aria-label="Household Branding Customizer">
        <div className="section-header" style={{ marginBottom: 14 }}>
          <div>
            <span className="eyebrow-tag" style={{ color: 'var(--pepper)' }}>
              Household Branding Studio
            </span>
            <h2 className="section-title" style={{ fontSize: '1.38rem' }}>
              Personalize Console Title, Mascot &amp; Live Color Theme
            </h2>
          </div>

          {/* Live Brand Preview Pill */}
          <div className="brand-live-preview">
            <span
              className="brand-preview-mark"
              style={{ background: accentColor, boxShadow: `0 3px 0 ${secondaryColor}` }}
            >
              {(consoleTitle.trim()[0] || 'P').toUpperCase()}
            </span>
            <div>
              <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: '0.95rem', lineHeight: 1.1 }}>
                {consoleTitle || 'PepperAi'}
              </div>
              <div style={{ fontSize: '0.73rem', color: 'var(--ink-secondary)' }}>
                Mascot: <strong>{mascotName || 'Pepper'}</strong>
              </div>
            </div>
            <span className="brand-preview-chip" style={{ background: secondaryColor }}>
              Live Preview
            </span>
          </div>
        </div>

        <form onSubmit={(e) => void handleSaveBranding(e)} style={{ display: 'grid', gap: 16 }}>
          <div className="form-row-grid">
            <label className="field-label">
              <span>Household Name</span>
              <input
                id="branding-household-name"
                type="text"
                className="pepper-input"
                style={{ minWidth: 0, padding: '9px 12px', fontSize: '0.9rem' }}
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="e.g. Rivera Family"
              />
            </label>

            <label className="field-label">
              <span>Console Title (Topbar &amp; Login)</span>
              <input
                id="branding-console-title"
                type="text"
                className="pepper-input"
                style={{ minWidth: 0, padding: '9px 12px', fontSize: '0.9rem' }}
                value={consoleTitle}
                onChange={(e) => setConsoleTitle(e.target.value)}
                placeholder="PepperAi"
              />
            </label>

            <label className="field-label">
              <span>AI Mascot Name</span>
              <input
                id="branding-mascot-name"
                type="text"
                className="pepper-input"
                style={{ minWidth: 0, padding: '9px 12px', fontSize: '0.9rem' }}
                value={mascotName}
                onChange={(e) => setMascotName(e.target.value)}
                placeholder="Pepper"
              />
            </label>

            <label className="field-label">
              <span>Console Tagline</span>
              <input
                id="branding-tagline"
                type="text"
                className="pepper-input"
                style={{ minWidth: 0, padding: '9px 12px', fontSize: '0.9rem' }}
                value={tagline}
                onChange={(e) => setTagline(e.target.value)}
                placeholder="Kid-Safe Cloud Console"
              />
            </label>
          </div>

          <label className="field-label">
            <span>Login Screen Welcome Message</span>
            <input
              id="branding-welcome-message"
              type="text"
              className="pepper-input"
              style={{ minWidth: 0, padding: '9px 12px', fontSize: '0.9rem' }}
              value={welcomeMessage}
              onChange={(e) => setWelcomeMessage(e.target.value)}
              placeholder="Pick your explorer profile to start creating, learning, and playing!"
            />
          </label>

          {/* 5 Preset Palettes + Custom Hex Pickers */}
          <div>
            <div style={{ fontSize: '0.82rem', fontWeight: 800, color: 'var(--ink-secondary)', marginBottom: 8 }}>
              Theme Presets (Click to apply palette)
            </div>
            <div className="theme-presets-grid">
              {BRANDING_THEME_PRESETS.map((preset) => {
                const isSelected = activePresetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    id={`theme-preset-${preset.id}`}
                    type="button"
                    className={`theme-preset-card ${isSelected ? 'active' : ''}`}
                    onClick={() => {
                      setAccentColor(preset.accentColor);
                      setSecondaryColor(preset.secondaryColor);
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span className="preset-swatch-dot" style={{ background: preset.accentColor }} />
                      <span className="preset-swatch-dot" style={{ background: preset.secondaryColor }} />
                      <strong style={{ fontSize: '0.84rem' }}>{preset.name}</strong>
                    </div>
                    <span style={{ fontSize: '0.73rem', color: 'var(--ink-secondary)', lineHeight: 1.3 }}>
                      {preset.description}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="branding-color-row">
            <label className="color-picker-chip">
              <span>Primary Accent (<code>--pepper</code>)</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  id="branding-accent-picker"
                  type="color"
                  value={accentColor}
                  onChange={(e) => setAccentColor(e.target.value)}
                  className="native-color-input"
                />
                <input
                  type="text"
                  value={accentColor}
                  onChange={(e) => setAccentColor(e.target.value)}
                  className="pepper-input"
                  style={{ width: 108, minWidth: 108, padding: '6px 9px', fontSize: '0.82rem', fontFamily: 'var(--font-mono)' }}
                />
              </div>
            </label>

            <label className="color-picker-chip">
              <span>Secondary Accent (<code>--teal</code>)</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  id="branding-secondary-picker"
                  type="color"
                  value={secondaryColor}
                  onChange={(e) => setSecondaryColor(e.target.value)}
                  className="native-color-input"
                />
                <input
                  type="text"
                  value={secondaryColor}
                  onChange={(e) => setSecondaryColor(e.target.value)}
                  className="pepper-input"
                  style={{ width: 108, minWidth: 108, padding: '6px 9px', fontSize: '0.82rem', fontFamily: 'var(--font-mono)' }}
                />
              </div>
            </label>

            <div style={{ display: 'flex', gap: 10, marginLeft: 'auto', flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ padding: '8px 12px', fontSize: '0.82rem' }}
                onClick={handleResetBrandingDefaults}
              >
                Reset Defaults
              </button>
              <button
                id="save-branding-btn"
                type="submit"
                className="btn btn-primary"
                disabled={savingBranding}
              >
                {savingBranding ? 'Applying Theme...' : 'Save Branding & Theme'}
              </button>
            </div>
          </div>
        </form>
      </section>

      {/* SECTION 2: Kid Profiles Manager (Create, Edit, Schedule, Favorites & Delete) */}
      <section className="card-panel" aria-label="Kid Profiles Manager">
        <div className="section-header" style={{ marginBottom: 16 }}>
          <div>
            <span className="eyebrow-tag" style={{ color: 'var(--teal)' }}>
              Kid Profiles Studio ({kidProfiles.length} active)
            </span>
            <h2 className="section-title" style={{ fontSize: '1.38rem' }}>
              Avatars, Gamepad PINs, Quiet Hours &amp; Pinned Favorites
            </h2>
          </div>
          <button
            id="add-new-kid-btn"
            type="button"
            className="btn btn-teal"
            onClick={() => {
              setEditor(makeCreateDraft());
              setConfirmDeleteId(null);
            }}
          >
            + Add New Kid Profile
          </button>
        </div>

        {/* Rich Inline Profile Editor (Create or Edit) */}
        {editor && (
          <form
            id="kid-profile-editor"
            className="profile-editor-panel"
            onSubmit={(e) => void handleSaveProfile(e)}
          >
            <div className="section-header" style={{ marginBottom: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div
                  className="profile-mini-orb"
                  style={{ background: editor.avatarColor, width: 48, height: 48, fontSize: '1.65rem' }}
                >
                  {editor.avatarEmoji}
                </div>
                <div>
                  <span className="eyebrow-tag" style={{ color: 'var(--pepper)' }}>
                    {editor.mode === 'create' ? 'New Kid Profile' : `Editing ${editor.name || 'Profile'}`}
                  </span>
                  <h3 className="tile-title" style={{ fontSize: '1.2rem' }}>
                    {editor.mode === 'create' ? 'Create Explorer Profile' : 'Customize Profile, Schedule & Favorites'}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ padding: '7px 12px', fontSize: '0.82rem' }}
                onClick={() => setEditor(null)}
              >
                ✕ Cancel
              </button>
            </div>

            {/* Identity Row */}
            <div className="form-row-grid">
              <label className="field-label">
                <span>Kid Name</span>
                <input
                  id="kid-editor-name"
                  type="text"
                  className="pepper-input"
                  style={{ minWidth: 0, padding: '9px 12px', fontSize: '0.9rem' }}
                  value={editor.name}
                  onChange={(e) => setEditor({ ...editor, name: e.target.value })}
                  placeholder="e.g. Maya"
                  required
                />
              </label>

              <label className="field-label">
                <span>Age (4–17)</span>
                <input
                  id="kid-editor-age"
                  type="number"
                  min={4}
                  max={17}
                  className="pepper-input"
                  style={{ minWidth: 0, padding: '9px 12px', fontSize: '0.9rem' }}
                  value={editor.age}
                  onChange={(e) => {
                    const num = Math.max(4, Math.min(17, Number(e.target.value) || 8));
                    setEditor({ ...editor, age: num });
                  }}
                />
              </label>

              <label className="field-label">
                <span>Age &amp; Safety Tier</span>
                <select
                  id="kid-editor-tier"
                  className="pepper-input"
                  style={{ minWidth: 0, padding: '9px 11px', fontSize: '0.9rem' }}
                  value={editor.ageTier}
                  onChange={(e) =>
                    setEditor({ ...editor, ageTier: e.target.value as 'explorer' | 'builder' | 'teen' })
                  }
                >
                  <option value="explorer">Explorer (Ages 5–8 • Strictest guard)</option>
                  <option value="builder">Builder (Ages 9–12 • Creative + curated)</option>
                  <option value="teen">Teen (Ages 13+ • Full catalog w/ approvals)</option>
                </select>
              </label>

              <label className="field-label">
                <span>Daily Playtime Limit (Minutes)</span>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input
                    id="kid-editor-limit"
                    type="number"
                    min={15}
                    max={480}
                    step={15}
                    className="pepper-input"
                    style={{ minWidth: 0, padding: '9px 12px', fontSize: '0.9rem' }}
                    value={editor.dailyLimitMinutes}
                    onChange={(e) => setEditor({ ...editor, dailyLimitMinutes: Number(e.target.value) || 60 })}
                  />
                  {[60, 90, 120].map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`filter-tab ${editor.dailyLimitMinutes === m ? 'active' : ''}`}
                      style={{ padding: '6px 9px', fontSize: '0.75rem' }}
                      onClick={() => setEditor({ ...editor, dailyLimitMinutes: m })}
                    >
                      {m}m
                    </button>
                  ))}
                </div>
              </label>
            </div>

            {/* Avatar Emoji & Color Pickers */}
            <div className="editor-split-grid">
              <div className="ai-subbox">
                <div style={{ fontSize: '0.8rem', fontWeight: 800, color: 'var(--ink-secondary)', marginBottom: 8 }}>
                  Avatar Emoji
                </div>
                <div className="emoji-picker-grid">
                  {AVATAR_EMOJIS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      className={`emoji-choice-btn ${editor.avatarEmoji === emoji ? 'active' : ''}`}
                      onClick={() => setEditor({ ...editor, avatarEmoji: emoji })}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>

                <div style={{ fontSize: '0.8rem', fontWeight: 800, color: 'var(--ink-secondary)', margin: '12px 0 8px' }}>
                  Avatar Badge Color
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {AVATAR_COLORS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      aria-label={`Avatar color ${hex}`}
                      className={`avatar-color-dot ${editor.avatarColor === hex ? 'active' : ''}`}
                      style={{ background: hex }}
                      onClick={() => setEditor({ ...editor, avatarColor: hex })}
                    />
                  ))}
                </div>
              </div>

              {/* 4-Symbol Gamepad PIN Builder */}
              <div className="ai-subbox">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span style={{ fontSize: '0.8rem', fontWeight: 800, color: 'var(--ink-secondary)' }}>
                    4-Symbol Gamepad PIN
                  </span>
                  <button
                    type="button"
                    className="inline-link-btn"
                    style={{ fontSize: '0.76rem' }}
                    onClick={() => setEditor({ ...editor, pin: [], pinModified: true })}
                  >
                    Clear PIN
                  </button>
                </div>

                <div className="pin-builder-slots">
                  {[0, 1, 2, 3].map((idx) => {
                    const sym = editor.pin[idx];
                    const meta = PIN_SYMBOLS.find((s) => s.id === sym);
                    return (
                      <div key={idx} className={`pin-builder-slot ${sym ? 'filled' : ''}`}>
                        {meta ? (
                          <span style={{ color: meta.color }}>{meta.glyph}</span>
                        ) : (
                          <span style={{ color: 'var(--ink-muted)' }}>·</span>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="pin-builder-buttons">
                  {PIN_SYMBOLS.map((sym) => (
                    <button
                      key={sym.id}
                      id={`editor-pin-${sym.id}`}
                      type="button"
                      className="pin-builder-btn"
                      onClick={() => pushPinSymbolInDraft(sym.id)}
                    >
                      <span style={{ color: sym.color, fontSize: '1.15rem' }}>{sym.glyph}</span>
                      <span>{sym.label}</span>
                    </button>
                  ))}
                </div>

                <div style={{ fontSize: '0.74rem', color: 'var(--ink-muted)', marginTop: 6 }}>
                  {editor.mode === 'edit' && !editor.pinModified
                    ? 'Tap symbols above to replace the PIN, or leave unchanged to keep current PIN.'
                    : `${editor.pin.length} / 4 symbols selected`}
                </div>
              </div>
            </div>

            {/* Allowed Compute Tiers + Bedtime / Quiet Hours Schedule */}
            <div className="editor-split-grid">
              <div className="ai-subbox">
                <div style={{ fontSize: '0.8rem', fontWeight: 800, color: 'var(--ink-secondary)', marginBottom: 8 }}>
                  Allowed Compute Tiers
                </div>
                <div style={{ display: 'grid', gap: 8 }}>
                  {COMPUTE_TIER_OPTIONS.map((tier) => {
                    const checked = editor.allowedTiers.includes(tier.id);
                    return (
                      <label key={tier.id} className={`tier-check-row ${checked ? 'checked' : ''}`}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleTierInDraft(tier.id)}
                        />
                        <div>
                          <div style={{ fontWeight: 700, fontSize: '0.84rem' }}>{tier.label}</div>
                          <div style={{ fontSize: '0.74rem', color: 'var(--ink-secondary)' }}>{tier.sub}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="ai-subbox" style={{ display: 'grid', gap: 10, alignContent: 'start' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: '0.8rem', fontWeight: 800, color: 'var(--ink-secondary)' }}>
                    🌙 Bedtime / Quiet Hours Schedule
                  </span>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.8rem', fontWeight: 700, cursor: 'pointer' }}>
                    <input
                      id="kid-editor-schedule-enabled"
                      type="checkbox"
                      checked={editor.schedule.enabled}
                      onChange={(e) =>
                        setEditor({
                          ...editor,
                          schedule: { ...editor.schedule, enabled: e.target.checked }
                        })
                      }
                    />
                    Enabled
                  </label>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <label className="field-label">
                    <span>Playtime Opens</span>
                    <select
                      id="kid-editor-start-hour"
                      className="pepper-input"
                      style={{ minWidth: 0, padding: '8px 10px', fontSize: '0.83rem' }}
                      value={editor.schedule.startHour}
                      onChange={(e) =>
                        setEditor({
                          ...editor,
                          schedule: { ...editor.schedule, startHour: Number(e.target.value) }
                        })
                      }
                    >
                      {HOUR_OPTIONS.map((h) => (
                        <option key={h} value={h}>
                          {formatHour12(h)}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="field-label">
                    <span>Bedtime Lockout</span>
                    <select
                      id="kid-editor-end-hour"
                      className="pepper-input"
                      style={{ minWidth: 0, padding: '8px 10px', fontSize: '0.83rem' }}
                      value={editor.schedule.endHour}
                      onChange={(e) =>
                        setEditor({
                          ...editor,
                          schedule: { ...editor.schedule, endHour: Number(e.target.value) }
                        })
                      }
                    >
                      {HOUR_OPTIONS.map((idx) => {
                        const h = idx + 1;
                        return (
                          <option key={h} value={h}>
                            {h === 24 ? '12:00 AM (Midnight)' : formatHour12(h)}
                          </option>
                        );
                      })}
                    </select>
                  </label>
                </div>

                <label className="field-label">
                  <span>Weekend Bonus Minutes</span>
                  <input
                    id="kid-editor-weekend-bonus"
                    type="number"
                    min={0}
                    max={180}
                    step={15}
                    className="pepper-input"
                    style={{ minWidth: 0, padding: '8px 10px', fontSize: '0.84rem' }}
                    value={editor.schedule.weekendBonusMinutes}
                    onChange={(e) =>
                      setEditor({
                        ...editor,
                        schedule: { ...editor.schedule, weekendBonusMinutes: Math.max(0, Number(e.target.value) || 0) }
                      })
                    }
                  />
                </label>

                <div style={{ fontSize: '0.76rem', color: 'var(--ink-secondary)' }}>
                  {editor.schedule.enabled
                    ? `Active window: ${formatHour12(editor.schedule.startHour)} – ${formatHour12(editor.schedule.endHour)} (+${editor.schedule.weekendBonusMinutes}m Sat/Sun).`
                    : 'Quiet hours enforcement is off — only daily minutes limit applies.'}
                </div>
              </div>
            </div>

            {/* Pinned Favorite Apps Multi-Select Chips */}
            <div className="ai-subbox">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: '0.8rem', fontWeight: 800, color: 'var(--ink-secondary)' }}>
                  ★ Pinned Favorite Apps (Shown first on {editor.name || 'this kid'}&apos;s Console Shelf)
                </span>
                <span className="ai-badge">{editor.pinnedAppIds.length} pinned</span>
              </div>
              <div className="pinned-apps-chip-grid">
                {catalog.map((app) => {
                  const selected = editor.pinnedAppIds.includes(app.id);
                  return (
                    <button
                      key={app.id}
                      type="button"
                      className={`pinned-app-chip ${selected ? 'selected' : ''}`}
                      onClick={() => togglePinnedAppInDraft(app.id)}
                    >
                      <span>{selected ? '★' : '☆'}</span>
                      <span>{app.title}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setEditor(null)}>
                Cancel
              </button>
              <button
                id="kid-editor-save-btn"
                type="submit"
                className="btn btn-primary"
                disabled={savingProfile}
              >
                {savingProfile
                  ? 'Saving Profile...'
                  : editor.mode === 'create'
                    ? 'Create Kid Profile'
                    : 'Save Profile Changes'}
              </button>
            </div>
          </form>
        )}

        {/* Existing Kid Profile Cards Grid */}
        <div className="kid-profiles-grid">
          {kidProfiles.map((kid) => {
            const pinnedCount = kid.pinnedAppIds?.length ?? 0;
            const tiersCount = kid.allowedTiers?.length ?? ALL_COMPUTE_TIERS.length;
            const scheduleLabel = kid.schedule?.enabled
              ? `🌙 ${formatHour12(kid.schedule.startHour)} – ${formatHour12(kid.schedule.endHour)}`
              : `Bedtime ${formatHour12(kid.bedtimeHour)}`;

            return (
              <article key={kid.id} id={`kid-profile-card-${kid.id}`} className="kid-studio-card">
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div className="profile-mini-orb" style={{ background: kid.avatarColor || '#FF6B35' }}>
                    {kid.avatarEmoji}
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <strong style={{ fontFamily: 'var(--font-display)', fontSize: '1.18rem' }}>{kid.name}</strong>
                      <span className="ai-badge" style={{ textTransform: 'uppercase' }}>
                        {kid.ageTier}
                      </span>
                    </div>
                    <div style={{ fontSize: '0.81rem', color: 'var(--ink-secondary)' }}>
                      Age {kid.age} • {kid.usedMinutesToday} / {kid.dailyLimitMinutes} min today
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <span className="status-chip" style={{ padding: '4px 10px', fontSize: '0.75rem' }}>
                    {scheduleLabel}
                  </span>
                  <span className="status-chip" style={{ padding: '4px 10px', fontSize: '0.75rem' }}>
                    ★ {pinnedCount} pinned
                  </span>
                  <span className="status-chip" style={{ padding: '4px 10px', fontSize: '0.75rem' }}>
                    {tiersCount} tiers
                  </span>
                </div>

                {kid.pinnedAppIds && kid.pinnedAppIds.length > 0 && (
                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                    {kid.pinnedAppIds.slice(0, 4).map((appId) => {
                      const app = catalog.find((c) => c.id === appId);
                      return (
                        <span key={appId} className="pinned-mini-tag">
                          ★ {app?.title ?? appId}
                        </span>
                      );
                    })}
                  </div>
                )}

                <div className="ai-card-footer">
                  <button
                    id={`edit-kid-${kid.id}`}
                    type="button"
                    className="btn btn-secondary"
                    style={{ padding: '7px 13px', fontSize: '0.82rem' }}
                    onClick={() => {
                      setEditor(makeEditDraft(kid));
                      setConfirmDeleteId(null);
                    }}
                  >
                    ✏️ Edit
                  </button>

                  {confirmDeleteId === kid.id ? (
                    <div style={{ display: 'inline-flex', gap: 6, alignItems: 'center', marginLeft: 'auto' }}>
                      <button
                        id={`confirm-delete-kid-${kid.id}`}
                        type="button"
                        className="btn btn-danger"
                        style={{ padding: '7px 11px', fontSize: '0.79rem' }}
                        disabled={deletingId === kid.id}
                        onClick={() => void handleDeleteProfile(kid)}
                      >
                        {deletingId === kid.id ? 'Removing...' : 'Confirm Delete'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ padding: '6px 9px', fontSize: '0.78rem' }}
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      id={`delete-kid-${kid.id}`}
                      type="button"
                      className="btn btn-ghost"
                      style={{
                        padding: '7px 11px',
                        fontSize: '0.8rem',
                        marginLeft: 'auto',
                        color: canDeleteKid ? 'var(--rose)' : 'var(--ink-muted)',
                        opacity: canDeleteKid ? 1 : 0.5,
                        cursor: canDeleteKid ? 'pointer' : 'not-allowed'
                      }}
                      disabled={!canDeleteKid}
                      title={
                        canDeleteKid
                          ? `Delete ${kid.name}'s profile`
                          : 'Cannot delete the last remaining kid profile'
                      }
                      onClick={() => setConfirmDeleteId(kid.id)}
                    >
                      🗑 Delete
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
