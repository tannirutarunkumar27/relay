import { ACCENTS, DARK_BGS, DEFAULT_APPEARANCE, LIGHT_BGS, type Appearance } from './themes';

export const STORAGE_KEY = 'relay.appearance';

export function loadAppearance(): Appearance {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<Appearance> | null;
    if (!raw) return { ...DEFAULT_APPEARANCE };
    return {
      mode: raw.mode === 'dark' || raw.mode === 'system' ? raw.mode : 'light',
      lightBg: raw.lightBg && raw.lightBg in LIGHT_BGS ? raw.lightBg : DEFAULT_APPEARANCE.lightBg,
      darkBg: raw.darkBg && raw.darkBg in DARK_BGS ? raw.darkBg : DEFAULT_APPEARANCE.darkBg,
      accent: raw.accent && raw.accent in ACCENTS ? raw.accent : DEFAULT_APPEARANCE.accent,
      highContrast: raw.highContrast === true,
    };
  } catch {
    return { ...DEFAULT_APPEARANCE };
  }
}

export const resolveTheme = (a: Appearance): 'light' | 'dark' =>
  a.mode === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : a.mode;

/** Applies attributes + browser-bar colour. Mirrors the inline script in index.html. */
export function applyAppearance(a: Appearance) {
  const theme = resolveTheme(a);
  const root = document.documentElement;
  const bg = theme === 'dark' ? a.darkBg : a.lightBg;
  root.dataset.theme = theme;
  root.dataset.bg = bg;
  root.dataset.accent = a.accent;
  if (a.highContrast) root.dataset.contrast = 'high'; else delete root.dataset.contrast;
  const palette = (theme === 'dark' ? DARK_BGS : LIGHT_BGS)[bg] ?? LIGHT_BGS.paper;
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', palette.themeColor));
}

export function saveAppearance(a: Appearance) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(a)); } catch { /* private mode */ }
  applyAppearance(a);
}
