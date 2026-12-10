import type { HouseholdBranding } from '@pepperai/shared';

function parseHexRgb(hex: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const num = parseInt(match[1], 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function toHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return `#${clamp(r).toString(16).padStart(2, '0')}${clamp(g).toString(16).padStart(2, '0')}${clamp(b).toString(16).padStart(2, '0')}`;
}

export function darkenHex(hex: string, factor = 0.78, fallback = '#c73714'): string {
  const rgb = parseHexRgb(hex);
  if (!rgb) return fallback;
  return toHex(rgb[0] * factor, rgb[1] * factor, rgb[2] * factor);
}

export function softTintHex(hex: string, weight = 0.1, fallback = '#fff0eb'): string {
  const rgb = parseHexRgb(hex);
  if (!rgb) return fallback;
  return toHex(
    rgb[0] * weight + 255 * (1 - weight),
    rgb[1] * weight + 255 * (1 - weight),
    rgb[2] * weight + 255 * (1 - weight)
  );
}

export function hexAlpha(hex: string, alpha: number, fallback: string): string {
  const rgb = parseHexRgb(hex);
  if (!rgb) return fallback;
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

/**
 * Applies HouseholdBranding custom colors live to the document root CSS custom properties
 * so every button, badge, focus accent, and ambient gradient reflects the household theme.
 */
export function applyHouseholdBrandingToRoot(branding: HouseholdBranding): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const accent = /^#[0-9a-f]{6}$/i.test(branding.accentColor) ? branding.accentColor : '#FF6B35';
  const secondary = /^#[0-9a-f]{6}$/i.test(branding.secondaryColor) ? branding.secondaryColor : '#0EA5A4';

  root.style.setProperty('--pepper', accent);
  root.style.setProperty('--pepper-deep', darkenHex(accent, 0.78, '#c73714'));
  root.style.setProperty('--pepper-soft', softTintHex(accent, 0.1, '#fff0eb'));
  root.style.setProperty('--pepper-glow', hexAlpha(accent, 0.09, 'rgba(233, 74, 34, 0.08)'));

  root.style.setProperty('--teal', secondary);
  root.style.setProperty('--teal-deep', darkenHex(secondary, 0.76, '#0a6e6f'));
  root.style.setProperty('--teal-soft', softTintHex(secondary, 0.1, '#ecfeff'));
  root.style.setProperty('--teal-glow', hexAlpha(secondary, 0.09, 'rgba(14, 143, 144, 0.08)'));

  if (branding.consoleTitle) {
    document.title = branding.tagline
      ? `${branding.consoleTitle} — ${branding.tagline}`
      : branding.consoleTitle;
  }
}

export function formatHour12(hour: number): string {
  const normalized = ((Math.floor(hour) % 24) + 24) % 24;
  if (normalized === 0) return '12:00 AM';
  if (normalized === 12) return '12:00 PM';
  return normalized < 12 ? `${normalized}:00 AM` : `${normalized - 12}:00 PM`;
}
