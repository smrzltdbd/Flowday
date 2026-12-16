export const DEFAULT_ACCENT_THEME = 'white';

export const ACCENT_THEMES = Object.freeze([
  { id: 'white', label: 'White', swatch: '#FFFFFF' },
  { id: 'maroon', label: 'Maroon', swatch: '#A72F52' },
  { id: 'olive', label: 'Olive', swatch: '#637425' },
  { id: 'orange', label: 'Orange', swatch: '#B7521B' },
  { id: 'neon', label: 'Neon', swatch: '#B9FF41' },
  { id: 'baby-pink', label: 'Baby Pink', swatch: '#F4A8C1' },
]);

const themeIds = new Set(ACCENT_THEMES.map((theme) => theme.id));

export function normalizeAccentTheme(value) {
  const theme = String(value || '').trim().toLowerCase();
  return themeIds.has(theme) ? theme : DEFAULT_ACCENT_THEME;
}
