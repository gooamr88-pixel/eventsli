import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

import { fonts, type } from '../src/ui/theme';

/**
 * One family, Inter, everywhere (2026-12-02, owner: "fonts are bad" — two
 * families looked mixed, headings too heavy, text too small).
 */
const SRC = join(__dirname, '..', 'src');
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : [];
});
const all = files(SRC).map((p) => ({ p, s: readFileSync(p, 'utf8') }));

test('every face the theme names is Inter and is loaded at launch', () => {
  const layout = readFileSync(join(SRC, 'app', '_layout.tsx'), 'utf8');
  for (const [key, name] of Object.entries(fonts)) {
    if (key === 'mono') continue;
    expect(name).toMatch(/^Inter_/);
    expect(layout).toContain(`@expo-google-fonts/inter/${name.replace('Inter_', '')}`);
  }
});

test('no screen names a font by string — always through theme `fonts`', () => {
  const offenders = all
    .filter(({ p }) => !p.endsWith(join('ui', 'theme.ts')))
    .filter(({ s }) => /fontFamily:\s*['"]|DMSans_|Urbanist_/.test(s))
    .map(({ p }) => p);
  expect(offenders).toEqual([]);
});

test('headings are Bold, never ExtraBold or Black', () => {
  for (const v of ['title', 'section', 'heading', 'screenTitle', 'display', 'hero'] as const) {
    expect(type[v].fontFamily).toBe('Inter_700Bold');
  }
});

test('reading sizes stay big enough to read', () => {
  expect(type.body.fontSize).toBeGreaterThanOrEqual(16);
  expect(type.small.fontSize).toBeGreaterThanOrEqual(15);
  expect(type.caption.fontSize).toBeGreaterThanOrEqual(13);
  const tiny = all.flatMap(({ p, s }) => [...s.matchAll(/fontSize:\s*(\d+)/g)]
    .filter((m) => Number(m[1]) < 11).map((m) => `${p}: ${m[0]}`));
  expect(tiny).toEqual([]);
});

test('a section heading stands well above the text under it', () => {
  expect(type.section.fontSize).toBeGreaterThanOrEqual(type.body.fontSize + 6);
  expect(type.section.fontSize).toBeGreaterThan(type.title.fontSize);
});
