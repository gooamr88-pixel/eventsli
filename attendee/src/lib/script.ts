/**
 * True for text with Arabic letters in it — an organizer's Arabic title, an
 * Arabic tip. No imports, so ui/Text can use it without pulling in storage.
 */
const ARABIC = /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/;

export function hasArabic(text: string | null | undefined): boolean {
  return Boolean(text) && ARABIC.test(text as string);
}
