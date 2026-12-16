import test from 'node:test';
import assert from 'node:assert/strict';
import { ACCENT_THEMES, DEFAULT_ACCENT_THEME, normalizeAccentTheme } from '../src/lib/theme.js';

test('offers the six supported FlowDay themes in the requested order', () => {
  assert.deepEqual(ACCENT_THEMES.map(({ label }) => label), ['White', 'Maroon', 'Olive', 'Orange', 'Neon', 'Baby Pink']);
  assert.deepEqual(ACCENT_THEMES.map(({ id }) => id), ['white', 'maroon', 'olive', 'orange', 'neon', 'baby-pink']);
  assert.equal(new Set(ACCENT_THEMES.map(({ id }) => id)).size, 6);
});

test('defaults first-run, missing, and invalid theme settings to White', () => {
  assert.equal(DEFAULT_ACCENT_THEME, 'white');
  assert.equal(normalizeAccentTheme(), 'white');
  assert.equal(normalizeAccentTheme('not-a-theme'), 'white');
});

test('normalizes valid theme ids without accepting arbitrary values', () => {
  for (const theme of ACCENT_THEMES) {
    assert.equal(normalizeAccentTheme(theme.id.toUpperCase()), theme.id);
  }
  assert.equal(normalizeAccentTheme('Baby Pink'), 'white');
});
