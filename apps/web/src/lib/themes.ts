/**
 * Single source of truth for colours. `npm run themes` (scripts/gen-themes.mts) turns this into
 * src/styles/themes.generated.css and FAILS if any text/UI pair misses WCAG 2.2 AA contrast.
 */
export interface Palette {
  name: string; themeColor: string;
  bg: string; surface: string; surface2: string; line: string; lineStrong: string;
  ink: string; ink2: string; ink3: string;
  late: string; lateSoft: string; soon: string; soonSoft: string; go: string; goSoft: string;
  board: string; boardInk: string; boardLate: string;
}

const lightBase = { board: '#101B33', boardInk: '#F4F6FA', boardLate: '#FF8A75', late: '#B22710', lateSoft: '#FDE8E4', soon: '#8A4B00', soonSoft: '#FFF1D1', go: '#08684A', goSoft: '#DCF4EA' };
const darkBase = { late: '#FF8A75', lateSoft: '#3A1B1B', soon: '#F5B83D', soonSoft: '#38290C', go: '#3DD6A0', goSoft: '#0E3328', boardInk: '#F2F4FA', boardLate: '#FF8A75' };

export const LIGHT_BGS: Record<string, Palette> = {
  paper: { name: 'Paper', themeColor: '#FFFFFF', bg: '#FFFFFF', surface: '#FFFFFF', surface2: '#F2F4F7', line: '#E3E6EB', lineStrong: '#8A93A3', ink: '#111827', ink2: '#454F5F', ink3: '#5F6B7D', ...lightBase },
  mist: { name: 'Mist', themeColor: '#F4F6FA', bg: '#F4F6FA', surface: '#FFFFFF', surface2: '#E9EDF5', line: '#DCE2EE', lineStrong: '#7C879D', ink: '#0F1B33', ink2: '#3E4A63', ink3: '#586580', ...lightBase },
  sand: { name: 'Sand', themeColor: '#F6F1E7', bg: '#F6F1E7', surface: '#FFFCF5', surface2: '#EBE3D2', line: '#E0D6C0', lineStrong: '#8C7F66', ink: '#2B2417', ink2: '#54492F', ink3: '#6F6249', ...lightBase },
  mint: { name: 'Mint', themeColor: '#EEF6F2', bg: '#EEF6F2', surface: '#FFFFFF', surface2: '#DFEDE5', line: '#CCE1D6', lineStrong: '#74907F', ink: '#10261C', ink2: '#37533F', ink3: '#4F6D5D', ...lightBase },
};
export const DARK_BGS: Record<string, Palette> = {
  slate: { name: 'Slate', themeColor: '#0B1222', bg: '#0B1222', surface: '#121B30', surface2: '#1A2540', line: '#25314D', lineStrong: '#6C7BA0', ink: '#E8ECF6', ink2: '#A9B4CF', ink3: '#8794B3', board: '#070C18', ...darkBase },
  midnight: { name: 'Midnight', themeColor: '#070B16', bg: '#070B16', surface: '#0E1424', surface2: '#151D33', line: '#1E2945', lineStrong: '#62729A', ink: '#E6EAF5', ink2: '#A3AECB', ink3: '#8290B1', board: '#03060E', ...darkBase },
  black: { name: 'Black', themeColor: '#000000', bg: '#000000', surface: '#0F0F10', surface2: '#1A1A1C', line: '#2A2A2D', lineStrong: '#76767C', ink: '#F2F2F3', ink2: '#B8B8BD', ink3: '#97979E', board: '#141416', ...darkBase },
};

export interface Accent { name: string; light: { brand: string; onBrand: string }; dark: { brand: string; onBrand: string } }
export const ACCENTS: Record<string, Accent> = {
  indigo: { name: 'Indigo', light: { brand: '#3D4CF5', onBrand: '#FFFFFF' }, dark: { brand: '#9099FF', onBrand: '#0B1222' } },
  teal: { name: 'Teal', light: { brand: '#0D6B64', onBrand: '#FFFFFF' }, dark: { brand: '#3DDBC8', onBrand: '#06201C' } },
  rose: { name: 'Rose', light: { brand: '#BE123C', onBrand: '#FFFFFF' }, dark: { brand: '#FF8FA6', onBrand: '#2A0A12' } },
  orange: { name: 'Orange', light: { brand: '#AE3708', onBrand: '#FFFFFF' }, dark: { brand: '#FFA05C', onBrand: '#2A1202' } },
  green: { name: 'Green', light: { brand: '#136C34', onBrand: '#FFFFFF' }, dark: { brand: '#5BE08E', onBrand: '#06220F' } },
  violet: { name: 'Violet', light: { brand: '#6D28D9', onBrand: '#FFFFFF' }, dark: { brand: '#B49BFF', onBrand: '#14092B' } },
};

export type LightBg = keyof typeof LIGHT_BGS;
export type DarkBg = keyof typeof DARK_BGS;
export type Mode = 'light' | 'dark' | 'system';
export interface Appearance { mode: Mode; lightBg: string; darkBg: string; accent: string; highContrast: boolean }
export const DEFAULT_APPEARANCE: Appearance = { mode: 'light', lightBg: 'paper', darkBg: 'slate', accent: 'indigo', highContrast: false };
