import fs from 'node:fs';
import path from 'node:path';

/**
 * THE APP STAYS USABLE WITH A SCREEN READER AND BIG FINGERS (owner,
 * 2026-12-02: "very accessible and easy", for the whole app).
 *
 * Read off the source rather than rendered, so every screen is covered,
 * including ones no other test opens:
 *
 *   · every Pressable / Pressy says what it is (accessibilityRole), unless
 *     it is deliberately hidden from screen readers (the stepper's − and +,
 *     which the stepper itself reads as one adjustable control);
 *   · every TextInput has a spoken name (accessibilityLabel) — a placeholder
 *     is not one, it disappears as soon as somebody types;
 *   · no style makes a tappable control shorter than 44 points by name
 *     (chip, button, action, item, row …);
 *   · text grows with the phone's text size up to at least 160%.
 */
const SRC = path.join(__dirname, '..', 'src');

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    return d.isDirectory() ? files(p) : p.endsWith('.tsx') ? [p] : [];
  });
}

/** The text of a JSX opening tag starting at `from`, braces and strings respected. */
function openingTag(src: string, from: number): string {
  let depth = 0;
  let quote: string | null = null;
  for (let i = from; i < src.length; i++) {
    const c = src[i];
    if (quote) { if (c === quote && src[i - 1] !== '\\') quote = null; continue; }
    if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
    if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '>' && depth === 0) return src.slice(from, i + 1);
  }
  return src.slice(from);
}

function lineOf(src: string, index: number): number {
  return src.slice(0, index).split('\n').length;
}

const ALL = files(SRC);

describe('accessibility rules, across every screen', () => {
  test('every pressable says what it is', () => {
    const missing: string[] = [];
    for (const f of ALL) {
      const src = fs.readFileSync(f, 'utf8');
      for (const m of src.matchAll(/<(Pressable|Pressy|AnimatedPressable)\b/g)) {
        const tag = openingTag(src, m.index ?? 0);
        if (/accessibilityRole=/.test(tag)) continue;
        if (/accessibilityElementsHidden|importantForAccessibility="no/.test(tag)) continue;
        // The Pressy component itself passes its props through.
        if (/\{\.\.\.rest\}/.test(tag)) continue;
        missing.push(`${path.relative(SRC, f)}:${lineOf(src, m.index ?? 0)}`);
      }
    }
    expect(missing).toEqual([]);
  });

  test('every text box has a spoken name', () => {
    const missing: string[] = [];
    for (const f of ALL) {
      const src = fs.readFileSync(f, 'utf8');
      for (const m of src.matchAll(/<TextInput\b/g)) {
        const tag = openingTag(src, m.index ?? 0);
        // The shared Field passes its label through.
        if (/accessibilityLabel/.test(tag)) continue;
        missing.push(`${path.relative(SRC, f)}:${lineOf(src, m.index ?? 0)}`);
      }
    }
    expect(missing).toEqual([]);
  });

  test('no control style is shorter than 44 points', () => {
    const CONTROL = /^\s*(\w*(chip|button|Button|btn|Btn|action|Action|option|item|Item|row|Row|host|promoLine|legendItem|more|tab|Tab|segment\w*|stepButton|iconButton|clear)\w*): \{([^}]*)\}/;
    const short: string[] = [];
    for (const f of ALL) {
      const lines = fs.readFileSync(f, 'utf8').split('\n');
      lines.forEach((line, i) => {
        const m = line.match(CONTROL);
        // Parts drawn INSIDE a control (a dot, a count, its label or icon) are not targets themselves.
        if (!m || /(Dot|Count|Text|Label|Icon|Value|Detail)$/.test(m[1])) return;
        const h = m[3].match(/\b(minHeight|height): (\d+)/);
        if (h && Number(h[2]) < 44 && !/position: 'absolute'/.test(m[3])) short.push(`${path.relative(SRC, f)}:${i + 1} ${m[1]} ${h[1]} ${h[2]}`);
      });
    }
    expect(short).toEqual([]);
  });

  test('text grows with the phone’s text size to at least 160%', () => {
    const text = fs.readFileSync(path.join(SRC, 'ui', 'Text.tsx'), 'utf8');
    const cap = Number(text.match(/maxFontSizeMultiplier=\{([\d.]+)\}/)?.[1]);
    expect(cap).toBeGreaterThanOrEqual(1.6);
  });
});
