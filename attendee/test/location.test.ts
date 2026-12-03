import { approximatePosition, distanceText, positionIfAllowed, rounded } from '../src/lib/location';

jest.mock('expo-location', () => ({
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  hasServicesEnabledAsync: jest.fn(),
  getLastKnownPositionAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  Accuracy: { Balanced: 3 },
}));

const mockLoc = jest.requireMock<Record<string, jest.Mock>>('expo-location');

const at = { coords: { latitude: 30.04442, longitude: 31.235712 } };

beforeEach(() => {
  jest.resetAllMocks();
  mockLoc.getForegroundPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
  mockLoc.hasServicesEnabledAsync.mockResolvedValue(true);
  mockLoc.getLastKnownPositionAsync.mockResolvedValue(null);
  mockLoc.getCurrentPositionAsync.mockResolvedValue(at);
});

test('a position leaves the phone rounded to about a kilometre', () => {
  expect(rounded({ lat: 30.044420, lng: 31.235712 })).toEqual({ lat: 30.04, lng: 31.24 });
});

test('distances read the way people say them', () => {
  expect(distanceText(0.04)).toBe('100 m away');
  expect(distanceText(0.83)).toBe('800 m away');
  expect(distanceText(3.44)).toBe('3.4 km away');
  expect(distanceText(27.6)).toBe('28 km away');
  expect(distanceText(undefined)).toBe('');
});

// 2026-12-02: with the phone's location switch off, Home's automatic read
// popped Android's "Turn on device location" dialog every time — no way to say no.
test('an automatic read with the phone switch off asks nothing and reads nothing', async () => {
  mockLoc.hasServicesEnabledAsync.mockResolvedValue(false);
  expect(await positionIfAllowed()).toBeNull();
  expect(mockLoc.getCurrentPositionAsync).not.toHaveBeenCalled();
  expect(mockLoc.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
});

test('an automatic read never lets Android show its settings dialog', async () => {
  expect(await positionIfAllowed()).toEqual({ lat: 30.04, lng: 31.24 });
  expect(mockLoc.getCurrentPositionAsync).toHaveBeenCalledWith(expect.objectContaining({ mayShowUserSettingsDialog: false }));
});

test('an automatic read without permission never shows the system prompt', async () => {
  mockLoc.getForegroundPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });
  expect(await positionIfAllowed()).toBeNull();
  expect(mockLoc.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
});

test('after a tap, "No thanks" to turning the switch on is an answer: off', async () => {
  mockLoc.hasServicesEnabledAsync.mockResolvedValue(false);
  mockLoc.getCurrentPositionAsync.mockRejectedValue(new Error('settings unsatisfied'));
  expect(await approximatePosition()).toBe('off');
  expect(mockLoc.getCurrentPositionAsync).toHaveBeenCalledWith(expect.objectContaining({ mayShowUserSettingsDialog: true }));
});

test('after a tap, "Don\'t allow" is an answer: denied', async () => {
  mockLoc.getForegroundPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });
  mockLoc.requestForegroundPermissionsAsync.mockResolvedValue({ granted: false });
  expect(await approximatePosition()).toBe('denied');
  expect(mockLoc.getCurrentPositionAsync).not.toHaveBeenCalled();
});
