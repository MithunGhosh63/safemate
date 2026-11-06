/**
 * SMS from her own phone: the web can't send an SMS by itself, but it can open the phone's
 * messaging app with the numbers and text filled in. She only has to press Send.
 *
 * Messages stay in plain English letters (GSM-7): a Bangla SMS fits only 70 characters per part.
 */

const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
export const isIos =
  /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && typeof document !== "undefined" && "ontouchend" in document);

/** iPhone opens only the first number of a group link, so "everyone at once" is offered on Android only. */
export const canSmsMany = !isIos;

/** `sms:` link that works on Android and iPhone ("?&body=" is understood by both). */
export function smsHref(phones: string[], body: string): string {
  return `sms:${phones.join(",")}?&body=${encodeURIComponent(body)}`;
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

/** Online: the contact's own live link, where they can also say "I'm coming". */
export function onlineSms(ownerName: string, watchUrl: string): string {
  return `SafeMate SOS: ${firstName(ownerName)} needs help. See where she is and tell her you're coming: ${watchUrl}`;
}

/** Offline: no live link exists yet, so the map position goes in the text. */
export function offlineSms(ownerName: string, loc?: { lat: number; lng: number; accuracy?: number }): string {
  const who = firstName(ownerName);
  if (!loc) return `SafeMate SOS: ${who} needs help. Her location is not available. Call her now.`;
  const acc = loc.accuracy ? ` (within ${Math.round(loc.accuracy)} m)` : "";
  return `SafeMate SOS: ${who} needs help. Location: https://maps.google.com/?q=${loc.lat.toFixed(5)},${loc.lng.toFixed(5)}${acc}. Call her or go to her.`;
}
