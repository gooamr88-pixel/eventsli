import { coverUploadUrl, setCover } from '@/api/endpoints';

import { coverType } from './listing';

/**
 * The photo for an event posted from the app (2026-12-05).
 *
 * expo-image-picker is a NATIVE module, added with this feature. Updates reach
 * phones over the air for the same app version (app.json runtimeVersion
 * "appVersion"), so this code can land on a build that has no picker inside —
 * where importing it throws. It is required lazily and guarded: without it,
 * `photoPickerAvailable()` is false and the flow says to add the photo on the
 * website instead. The next store build carries the module.
 */
type PickerModule = typeof import('expo-image-picker');

let picker: PickerModule | null | undefined;
function load(): PickerModule | null {
  if (picker !== undefined) return picker;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    picker = require('expo-image-picker') as PickerModule;
  } catch {
    picker = null;
  }
  return picker;
}

export function photoPickerAvailable(): boolean {
  return load() !== null;
}

export type PickedPhoto = { uri: string; mimeType: string; fileSize: number | null; width: number; height: number };

/** The photo library (no camera), cropped to the 4:5 poster every card shows. Null when cancelled. */
export async function pickPhoto(): Promise<PickedPhoto | null> {
  const p = load();
  if (!p) return null;
  const result = await p.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [4, 5],
    quality: 0.85,
  });
  if (result.canceled || !result.assets?.length) return null;
  const a = result.assets[0];
  return { uri: a.uri, mimeType: coverType(a.mimeType), fileSize: a.fileSize ?? null, width: a.width, height: a.height };
}

/** The website's three steps: a signed upload, the bytes, then "use it". */
export async function uploadCover(token: string, eventId: string, photo: PickedPhoto): Promise<void> {
  const signed = await coverUploadUrl(token, eventId, photo.mimeType);
  if (photo.fileSize && signed.maxBytes && photo.fileSize > signed.maxBytes) {
    throw new Error(`That photo is too large. Choose one under ${Math.round(signed.maxBytes / 1024 / 1024)} MB.`);
  }
  const bytes = await (await fetch(photo.uri)).blob();
  if (signed.maxBytes && bytes.size > signed.maxBytes) {
    throw new Error(`That photo is too large. Choose one under ${Math.round(signed.maxBytes / 1024 / 1024)} MB.`);
  }
  const put = await fetch(signed.uploadUrl, { method: 'PUT', headers: { 'Content-Type': photo.mimeType }, body: bytes });
  if (!put.ok) throw new Error('The photo did not upload. Check your connection and try again.');
  await setCover(token, eventId, signed.path);
}
