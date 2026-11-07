/**
 * Bangladesh mobile numbers.
 * Accepts 01XXXXXXXXX, 8801XXXXXXXXX or +8801XXXXXXXXX (spaces and dashes allowed)
 * and normalises to E.164: +8801XXXXXXXXX. Valid operator prefixes are 013–019.
 */
const BD_MOBILE = /^(?:\+?88)?(01[3-9]\d{8})$/;

export function normalizeBdPhone(input: string): string | null {
  const cleaned = input.replace(/[\s-]/g, "");
  const m = BD_MOBILE.exec(cleaned);
  return m ? `+88${m[1]}` : null;
}

export function isBdPhone(input: string): boolean {
  return normalizeBdPhone(input) !== null;
}

/** +8801712345678 -> 01712-345678 (for display) */
export function formatBdPhone(e164: string): string {
  const local = e164.startsWith("+88") ? e164.slice(3) : e164;
  return local.length === 11 ? `${local.slice(0, 5)}-${local.slice(5)}` : local;
}

const BANGLA_DIGITS = "০১২৩৪৫৬৭৮৯";
/** A Bangladeshi mobile number anywhere in a text, also with Bangla digits, spaces, dots or dashes. */
const PHONE_IN_TEXT = /(?:\+?\s*8\s*8[\s.-]*)?0[\s.-]*1[\s.-]*[3-9](?:[\s.-]*\d){8}/;

/** Feed posts and comments must not carry anyone's phone number (theirs or someone else's). */
export function hasPhoneNumber(text: string): boolean {
  const ascii = text.replace(/[০-৯]/g, (d) => String(BANGLA_DIGITS.indexOf(d)));
  return PHONE_IN_TEXT.test(ascii);
}
