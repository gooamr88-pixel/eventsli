import * as Location from 'expo-location';

/**
 * "Near me", with as little location as will do.
 *
 * The phone is asked only when the person taps a "Turn on location" or "Near
 * me" button — never by surprise at launch — and "no" is always an answer:
 * Home's card has a "Not now" that hides it for good. Reads the app makes by
 * itself (`positionIfAllowed`) never show anything: with the phone's location
 * switch off, Android's "Turn on device location" dialog used to pop up every
 * time Home opened, with no way to make it stop (2026-12-02). Once they have said yes, Home
 * uses it by itself (Near You), refreshed when the app comes back to the
 * front; there is no tracking in the background (the app does not hold that
 * permission at all — app.json blocks it).
 *
 * Balanced accuracy (a few hundred metres) is plenty to sort venues, and the
 * position is rounded to about a kilometre before it leaves the phone
 * (`rounded`). /public/events/near neither stores nor logs it.
 */
export type Position = { lat: number; lng: number };

/** Whether location may be read, without asking. */
export async function locationStatus(): Promise<'granted' | 'ask' | 'denied'> {
  try {
    const p = await Location.getForegroundPermissionsAsync();
    if (p.granted) return 'granted';
    return p.canAskAgain ? 'ask' : 'denied';
  } catch {
    return 'denied';
  }
}

/** Whether the phone's own location switch is on (apart from the app's permission). */
export async function servicesOn(): Promise<boolean> {
  try {
    return await Location.hasServicesEnabledAsync();
  } catch {
    return false;
  }
}

/** `tapped`: the person asked, so Android may offer to turn the switch on. */
async function fix(tapped: boolean): Promise<Position | null> {
  const last = await Location.getLastKnownPositionAsync({ maxAge: 30 * 60_000 });
  const f = last ?? await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced, mayShowUserSettingsDialog: tapped });
  return rounded({ lat: f.coords.latitude, lng: f.coords.longitude });
}

/**
 * The position if location is allowed AND the phone's switch is on. Shows
 * nothing, ever: no permission prompt, no "turn on device location" dialog.
 */
export async function positionIfAllowed(): Promise<Position | null> {
  try {
    if ((await locationStatus()) !== 'granted' || !(await servicesOn())) return null;
    return await fix(false);
  } catch {
    return null;
  }
}

/**
 * After a tap: asks if it may (the system prompt), then reads the position.
 *   'denied'  the person said no to the app;
 *   'off'     the phone's location switch is off and stayed off (on Android
 *             they answered "No thanks" to turning it on).
 */
export async function approximatePosition(): Promise<Position | 'denied' | 'off' | null> {
  try {
    const current = await Location.getForegroundPermissionsAsync();
    let granted = current.granted;
    if (!granted && current.canAskAgain) granted = (await Location.requestForegroundPermissionsAsync()).granted;
    if (!granted) return 'denied';
    try {
      return await fix(true);
    } catch {
      return (await servicesOn()) ? null : 'off';
    }
  } catch {
    return null;
  }
}

/** Two decimals — about a kilometre: enough to sort venues, not enough to find a door. */
export function rounded(p: Position): Position {
  return { lat: Math.round(p.lat * 100) / 100, lng: Math.round(p.lng * 100) / 100 };
}

/** "800 m away", "3.4 km away", "27 km away". */
export function distanceText(km: number | null | undefined): string {
  if (km === null || km === undefined || !Number.isFinite(km)) return '';
  if (km < 1) return `${Math.max(100, Math.round((km * 1000) / 100) * 100)} m away`;
  return `${km < 10 ? km.toFixed(1) : Math.round(km)} km away`;
}
