/**
 * Vibrate, if the browser allows it now. Before the first tap on a page (for example when the
 * app was opened from a home-screen shortcut) Chrome refuses and logs a warning, so skip it then.
 */
export function vibrate(pattern: number | number[]) {
  const ua = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
  if (ua && !ua.hasBeenActive) return;
  navigator.vibrate?.(pattern);
}
