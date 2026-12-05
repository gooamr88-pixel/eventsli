/**
 * Every text box uses the brand cursor, and Android text has no extra font
 * padding (2026-12-04, owner's sign-in screenshot: "why words are terrible" —
 * a teal cursor and words sitting high in their boxes).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SRC = join(__dirname, '..', 'src');
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : p.endsWith('.tsx') ? [p] : [];
});

test('every visible <TextInput> takes the brand cursor colours', () => {
  const missing = files(SRC).flatMap((p) => {
    const s = readFileSync(p, 'utf8');
    return [...s.matchAll(/<TextInput\b([\s\S]{0,40})/g)]
      .filter((m) => !m[1].includes('inputColors'))
      // The verify screen's code box is invisible (the six drawn boxes show the digits).
      .filter(() => !p.endsWith('verify.tsx'))
      .map(() => p);
  });
  expect(missing).toEqual([]);
});

test('Android text has no extra font padding, and lines break balanced', () => {
  const s = readFileSync(join(SRC, 'ui', 'Text.tsx'), 'utf8');
  expect(s).toMatch(/includeFontPadding: false/);
  expect(s).toMatch(/textBreakStrategy="balanced"/);
  expect(readFileSync(join(SRC, 'ui', 'inputLook.ts'), 'utf8')).toMatch(/includeFontPadding: false, textAlignVertical: 'center'/);
});
