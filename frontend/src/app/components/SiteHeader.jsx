'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '../hooks/useAuth';
import { useSavedCount } from '../hooks/useSavedEvents';
import { LogoutConfirmDialog } from './auth/LogoutConfirm';
import Logo from './brand/Logo';
import CartButton from './cart/CartButton';
// The rules about who is offered what. Out of this file so they can be tested
// without mounting a client component — see `lib/siteNav.js`.
import { navLinks, navCta } from '../lib/siteNav';

/**
 * The masthead.
 *
 * A CLIENT component, but it does not make any page dynamic: the pages around
 * it still render and cache on the server, and this hydrates and asks
 * `/auth/me` once. Reading the session in the layout instead would opt every
 * page out of static rendering — including the event pages, which are the ones
 * that must be cached and crawlable.
 *
 * While the answer is in flight the auth slot renders NOTHING rather than
 * guessing. Guessing "signed out" and correcting a moment later is a flicker
 * that every signed-in person sees on every page.
 */
/**
 * The gate is a device, not a person, and it runs full-screen on a tablet at a
 * door. A site nav on it is chrome someone can tap by accident mid-queue.
 *
 * The check is in a WRAPPER, above the component that calls `useAuth`, and that
 * is the point. Returning null after the hook still runs it — so the gate was
 * asking `/auth/me` on every load, getting a 401 it never used, and logging an
 * error to the console of a tablet that may have no signal at all. Hooks cannot
 * be skipped; components can.
 */
/**
 * The organizer dashboard, the admin console and — since this pass — the buyer's
 * account each have their own shell, with a sidebar pinned to the top of the
 * viewport. A sticky site header above one would sit on top of the sidebar's
 * brand and first items.
 *
 * `/account` IS NEW HERE, and it is the half of the buyer change that is easy to
 * miss: the account area was a plain `<main>` under this masthead, so adding the
 * shell without adding the prefix would have produced two navigations stacked on
 * each other — the site header over the sidebar's logo — on every buyer page.
 */
// `/app-view` (2026-12-01): pages the phone app shows in a web view, where
// the app's own header is the only one.
export const APP_SHELL_PREFIXES = ['/gate', '/organizer', '/admin', '/account', '/app-view'];

export function inAppShell(pathname) {
  return APP_SHELL_PREFIXES.some((p) => pathname === p || pathname?.startsWith(`${p}/`));
}

export default function SiteHeader() {
  const pathname = usePathname();
  if (inAppShell(pathname)) return null;
  return <SiteNav pathname={pathname} />;
}

function SiteNav({ pathname }) {
  const { signedIn, loading, user } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  /**
   * ONE DIALOG FOR BOTH SIGN-OUT BUTTONS, and it lives out here rather than
   * beside either of them.
   *
   * The phone panel is rendered only while `menuOpen`, so a dialog inside it
   * would be unmounted by the very thing that has to happen first — the menu
   * closing. Escape is the same trap from the other side: the handler below
   * closes the menu, which would take the confirmation with it.
   */
  const [logoutOpen, setLogoutOpen] = useState(false);

  /**
   * THE HEADER SITS ON THE HERO'S PHOTOGRAPH, on the one page that has one.
   *
   * Transparent while the hero is behind it, solid once the page has scrolled
   * past it. `.es-overhero[data-over="true"]` inverts the text ROLES rather
   * than setting a white `color` — the same reason `.es-band--ink` does, and
   * the same failure it avoids: setting `color` alone leaves every `text-muted`
   * child at slate-600 on a photograph.
   *
   * `useSyncExternalStore`, not `useState` + `useEffect`. Scroll position is an
   * external store, and this is the hook for reading one: there is no setState
   * to land in the wrong render, and it is what
   * `react-hooks/set-state-in-effect` exists to push a scroll listener
   * towards. The first attempt here did call setState inside the effect and
   * the linter refused it — correctly, because the synchronous initial call
   * produces a render React immediately discards.
   *
   * THE SERVER SNAPSHOT IS `false`, and that is the safety property. The
   * readable solid header is what renders on the server and before hydration,
   * so a JavaScript failure leaves a legible masthead rather than white text
   * on cream paper.
   */
  /* OFF since 2026-09-16. The homepage hero is white now, with no photograph
     behind the bar, and white type over it rendered the masthead as a lone
     logo mark with no wordmark and no menu. The machinery stays for the day
     a page has a photographic hero again; that page goes here. */
  const onHeroPage = false;
  /**
   * NOT WHILE THE MENU IS OPEN.
   *
   * The transparent state paints the bar's contents white for the
   * photograph behind them. Open the phone menu and the panel below is a
   * white surface — so the wordmark and the links above it were white on
   * white and simply vanished. Reported as "the logo is not visible in the
   * navbar", and it was: it was there, in white, on white.
   *
   * An open menu means the header is chrome over a panel, not over a
   * picture, whatever the scroll position says.
   */
  const overHero = useOverHero(onHeroPage) && !menuOpen;

  /**
   * Close the menu when the route changes.
   *
   * Without this, tapping a link navigates and leaves the panel sitting open
   * over the page that just loaded — the single most common bug in a
   * hand-rolled mobile nav, because in development the transition is instant
   * and it looks like the menu simply closed.
   *
   * ADJUSTED DURING RENDER, not in an effect, and the difference is visible to
   * the user. `useEffect(() => setMenuOpen(false), [pathname])` runs AFTER the
   * browser has painted, so the new page is drawn once with the old page's
   * menu still over it and then again without — a flash on every navigation,
   * on the slowest devices the ones most likely to see it. React re-runs this
   * component before committing anything, so nothing with the stale value ever
   * reaches the screen. It is also what `react-hooks/set-state-in-effect`
   * exists to push you towards.
   *
   * An onClick on each link would close it too, but only for a tap — it would
   * miss the back button, which is exactly how someone leaves a page they
   * opened from this menu.
   */
  const [lastPath, setLastPath] = useState(pathname);
  if (pathname !== lastPath) {
    setLastPath(pathname);
    setMenuOpen(false);
  }

  /**
   * Escape closes it.
   *
   * Bound only while the menu is open, so there is no listener on the window
   * for the 99% of the time it is shut. WCAG 2.1.2: a thing that traps
   * attention has to be dismissible from the keyboard.
   */
  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setMenuOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  /**
   * A tap anywhere outside the header closes it.
   *
   * Escape already did, and Escape is not a key anybody has on a phone —
   * which is where this menu exists. Without this the only way out was the
   * burger itself or navigating, so a mis-tap left the panel sitting over
   * the page.
   *
   * `pointerdown`, not `click`: it fires before focus moves and before a
   * scroll can start, so the panel is gone by the time the finger lifts.
   * Bound to the document and filtered by `closest('header')`, which is one
   * check rather than a ref on every element the header contains.
   */
  useEffect(() => {
    if (!menuOpen) return undefined;
    const onOutside = (e) => {
      if (!e.target.closest?.('header')) setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onOutside);
    return () => document.removeEventListener('pointerdown', onOutside);
  }, [menuOpen]);

  /**
   * HOW MANY EVENTS THIS BROWSER HAS SAVED — read here, used only when signed
   * out. See `navLinks` for why the link is one-sided.
   *
   * The hook is called unconditionally because hooks cannot be skipped, and it
   * is free to call: the store is already subscribed by every heart on the
   * page. Its server snapshot is `0`, so the masthead the server sends is the
   * one without a count and the number appears on hydration — the same
   * asymmetry `useSavedEvents` documents, and harmless in a label.
   */
  const savedCount = useSavedCount();

  const links = navLinks({ signedIn, loading, user, pathname, savedCount });
  const cta = navCta({ signedIn, loading, user });

  return (
    <header
      data-over={overHero ? 'true' : 'false'}
      // The background, the border and the blur are NOT utilities here. They
      // live in `.es-overhero` so the transparent state can win — a utility
      // sits in a later cascade layer and beat it. See globals.css.
      className="es-overhero sticky top-0 z-(--es-z-navbar) transition-colors duration-300"
    >
      {/* The first stop for a keyboard, as in the dashboard shell. Hidden until
          focused; see the target in app/layout.jsx. */}
      <a
        href="#site-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-(--es-z-max) es-btn es-btn--primary"
      >
        Skip to content
      </a>
      <div className="fx-gutter">
        <div className="fx-container fx-container--xl">
          <div className="fx-row fx-row--between h-16">
            <Link href="/" aria-label="Eventsli — home" className="fx-touch">
              <Logo />
            </Link>

            {/* ── Desktop ────────────────────────────────────────────
                One nav element, two renderings. The links come from the
                same `navLinks()` call, so the phone can never be offered a
                different set from the desktop — which is how "Find my
                tickets" goes missing on mobile and nobody notices for a
                month. */}
            {/* THREE LEVELS, where there was one.
                Every item here used to be the same muted 14px link — the
                destination someone is most likely to want (sign in, or the
                dashboard they are paying us for) was styled exactly like
                "Events", so the bar had no shape and the eye had nowhere to
                land. Now: plain links read as navigation, one button is the
                obvious next step, and the theme control is an icon that does
                not compete with either. */}
            <nav className="es-site-nav fx-hide-below-lg fx-row" aria-label="Main">
              {links.map((link) => (
                <NavLink key={link.href} link={link} pathname={pathname} />
              ))}
              {/* The ticket cart (2026-11-17): every page, so a buyer can get
                  back to what they hold from anywhere. */}
              <CartButton />
              {signedIn && (
                <button
                  type="button"
                  onClick={() => setLogoutOpen(true)}
                  className="es-btn es-btn--ghost es-btn--sm"
                >
                  Sign out
                </button>
              )}
              {cta && (
                <Link href={cta.href} className="es-btn es-btn--primary es-btn--sm whitespace-nowrap">
                  {cta.label}
                </Link>
              )}
            </nav>

            {/* THE THEME CONTROL WAS HERE and is gone with the theme itself —
                see globals.css. The wrapper stays because the burger needs a
                flex parent to sit in on a phone. */}
            <div className="fx-row lg:hidden">
            {/* On a phone the cart sits beside the menu, not inside it: a buyer
                checking what they hold should not have to open a panel. */}
            <CartButton />

            {/* ── The phone's button ─────────────────────────────────
                `aria-expanded` and `aria-controls` are not decoration: they
                are the only thing that tells a screen reader this button
                owns a panel and whether the panel is open. A bare button
                announces as "Menu, button" and gives no way to know that
                pressing it did anything. */}
            <button
              type="button"
              // `lg:hidden`, a utility, not `.fx-only-below-md`: that is a
              // component-layer rule earlier in the file than `.es-btn`, whose
              // `display: inline-flex` won — so the burger showed on desktops.
              className="es-btn es-btn--ghost fx-touch--icon lg:hidden"
              aria-expanded={menuOpen}
              aria-controls="site-menu"
              aria-label={menuOpen ? 'Close the menu' : 'Open the menu'}
              onClick={() => setMenuOpen((open) => !open)}
            >
              <Burger open={menuOpen} />
            </button>
            </div>
          </div>
        </div>
      </div>

      {/* ── The phone's panel ──────────────────────────────────────────
          Rendered only when open, rather than hidden with a class. A menu
          that is always in the DOM is always in the tab order unless every
          link inside it is also given `tabindex="-1"` and kept in sync —
          which is a second source of truth for the same state. Unmounting
          is one source. */}
      {menuOpen && (
        <nav
          id="site-menu"
          aria-label="Main"
          className="border-t border-border-base bg-surface lg:hidden"
        >
          <div className="fx-gutter">
            <ul className="fx-stack fx-stack--sm py-3">
              {links.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    className="fx-touch w-full text-ink"
                    aria-current={pathname === link.href ? 'page' : undefined}
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
              {signedIn && (
                <li>
                  <button
                    type="button"
                    // The menu closes FIRST. The panel it sits in unmounts on
                    // close, and the confirmation has to outlive that.
                    onClick={() => { setMenuOpen(false); setLogoutOpen(true); }}
                    className="fx-touch w-full text-left text-muted"
                  >
                    Sign out
                  </button>
                </li>
              )}
              {/* The same one action the desktop bar promotes, as a full-width
                  button at the end of the list rather than a fourth link — so
                  the phone and the desktop agree about what the next step is. */}
              {cta && (
                <li className="pt-1">
                  <Link href={cta.href} className="es-btn es-btn--primary w-full">
                    {cta.label}
                  </Link>
                </li>
              )}
            </ul>
          </div>
        </nav>
      )}

      {logoutOpen && <LogoutConfirmDialog onCancel={() => setLogoutOpen(false)} />}
    </header>
  );
}

/**
 * Whether the masthead is still over the hero's photograph.
 *
 * The threshold is deliberately short of the hero's full height. The header has
 * to become solid while there is still photograph behind it — switching exactly
 * at the boundary leaves the last few pixels of scroll with white text on the
 * pale top of the next band.
 */
function useOverHero(enabled) {
  return useSyncExternalStore(
    (onChange) => {
      if (!enabled) return () => {};
      // `passive`: this never calls preventDefault, and a non-passive scroll
      // listener blocks the compositor on every frame of every scroll.
      window.addEventListener('scroll', onChange, { passive: true });
      return () => window.removeEventListener('scroll', onChange);
    },
    /* AT THE TOP, and almost nowhere else.
       The threshold was 60% of the viewport, so on a phone the bar stayed
       transparent while the whole headline scrolled under it — white type
       over white type, which is what the overlap in the reported
       screenshots actually was. A header is only over the photograph
       while the page has not moved; the moment it has, it is over
       content and has to be a surface. */
    () => enabled && window.scrollY < 8,
    () => false,
  );
}

/**
 * One desktop link.
 *
 * `aria-current="page"` rather than only a colour. The active item has to be
 * identifiable by something other than a shade of grey, both for a screen
 * reader and for anyone who cannot separate `--es-text` from `--es-text-muted`
 * — which is a 2.4:1 difference between two greys, not a colour cue at all.
 */
function NavLink({ link, pathname }) {
  const active = pathname === link.href;
  return (
    <Link
      href={link.href}
      aria-current={active ? 'page' : undefined}
      // The concept's masthead: near-black, bold links, the current one
      // underlined in coral (`.es-navlink`, 2026-11-15).
      className="es-navlink fx-touch text-sm"
    >
      {link.label}
    </Link>
  );
}

/**
 * The burger, drawn rather than typed.
 *
 * A `☰` character is a font-dependent glyph that renders at a different weight
 * and baseline on every platform, and is read aloud by some screen readers as
 * "trigram for heaven". Two lines that cross into an ✕ cost the same and say
 * what they do — the button's `aria-label` carries the meaning either way.
 */
function Burger({ open }) {
  return (
    <span aria-hidden className="relative block h-4 w-5">
      <span
        className={`absolute left-0 block h-px w-5 bg-current transition-transform duration-200 ${
          open ? 'top-2 rotate-45' : 'top-1'
        }`}
      />
      <span
        className={`absolute left-0 block h-px w-5 bg-current transition-transform duration-200 ${
          open ? 'top-2 -rotate-45' : 'top-[11px]'
        }`}
      />
    </span>
  );
}
