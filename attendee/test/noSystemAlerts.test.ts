import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

/**
 * Every confirm and notice uses the app's own dialog (ui/Dialog.tsx,
 * showDialog from lib/dialog). Android draws the system Alert in the PHONE's
 * theme — on the owner's phone a handwriting font and teal capitals — so it
 * never looks like Eventsli (2026-12-02: "very bad").
 */
const SRC = join(__dirname, '..', 'src');
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : [];
});

test('no screen uses the phone’s system alert', () => {
  const offenders = files(SRC).filter((p) => /\bAlert\.(alert|prompt)\(/.test(readFileSync(p, 'utf8')));
  expect(offenders).toEqual([]);
});
