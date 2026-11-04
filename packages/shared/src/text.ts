/**
 * Names in SMS. A plain SMS (GSM-7) carries English letters only: a name in Bangla letters turns
 * the whole SMS into Unicode (70 characters per part) and the SafeMate Guard can't send it at all.
 * So she can choose a "name for SMS" in English letters.
 */
export const SMS_NAME_MAX = 24;
export const SMS_NAME_RE = /^[A-Za-z][A-Za-z .'-]{1,23}$/;

export function isSmsSafeName(name: string): boolean {
  return SMS_NAME_RE.test(name.trim());
}

/** Name used in SMS: her chosen SMS name, else her name if it fits in a plain SMS, else "". */
export function smsNameFor(name: string, smsName: string | null | undefined): string {
  if (smsName) return smsName;
  const n = name.trim().replace(/\s+/g, " ");
  if (!/^[A-Za-z .'-]+$/.test(n) || !/[A-Za-z].*[A-Za-z]/.test(n)) return "";
  if (n.length <= SMS_NAME_MAX) return n;
  let out = "";
  for (const w of n.split(" ")) {
    const next = out ? `${out} ${w}` : w;
    if (next.length > SMS_NAME_MAX) break;
    out = next;
  }
  return out || n.slice(0, SMS_NAME_MAX);
}
