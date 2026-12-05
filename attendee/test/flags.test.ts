import { FLAG_SVGS } from '../src/ui/flagSvgs';

/** The app's flags (2026-12-05): the website's set, every one safe to draw. */
describe('flags', () => {
  it('has a flag for every country the filters may offer', () => {
    for (const code of ['AU', 'CA', 'US', 'GB', 'EG', 'AE', 'SA', 'JO', 'LB', 'IQ', 'SY', 'MA', 'DE', 'FR', 'TR']) {
      expect(FLAG_SVGS[code]).toMatch(/^<svg [^>]*viewBox="[\d. ]+"/);
    }
    expect(Object.keys(FLAG_SVGS).length).toBeGreaterThan(240);
  });

  it('holds only plain drawings: no scripts, links, pictures or styles', () => {
    for (const [code, svg] of Object.entries(FLAG_SVGS)) {
      expect(code).toMatch(/^[A-Z]{2}$/);
      expect(svg).not.toMatch(/<script|<image|href=|<style|class=/i);
    }
  });
});
