import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function sha256(data: string | Buffer): Buffer {
  return createHash("sha256").update(data).digest();
}

export function sha256Hex(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

export function hmacSha256(key: Buffer | string, data: string | Buffer): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

export function safeEqual(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Keys derived from APP_SECRET, one per purpose, so a leak of one use cannot be replayed in another.
 */
export class Keys {
  readonly linkKey: Buffer;
  readonly encKey: Buffer;
  /** Key for the phone "blind index": lets us find a phone number without storing it in clear. */
  readonly indexKey: Buffer;
  /** Key for one-time SMS codes (stored only as an HMAC). */
  readonly codeKey: Buffer;
  /** Key for files stored encrypted (audio clips). */
  private readonly bytesKey: Buffer;

  /** Short public fingerprint of APP_SECRET, kept in the database to catch a wrong or changed key. */
  readonly keyId: string;
  /** The previous keys while APP_SECRET is being changed: old data and links still open. */
  readonly old: Keys | null;

  constructor(appSecret: string, oldSecret: string | null = null) {
    this.old = oldSecret && oldSecret !== appSecret ? new Keys(oldSecret) : null;
    const ikm = Buffer.from(appSecret, "utf8");
    this.linkKey = Buffer.from(hkdfSync("sha256", ikm, "safemate", "signed-links-v1", 32));
    this.encKey = Buffer.from(hkdfSync("sha256", ikm, "safemate", "secret-encryption-v1", 32));
    this.indexKey = Buffer.from(hkdfSync("sha256", ikm, "safemate", "phone-index-v1", 32));
    this.codeKey = Buffer.from(hkdfSync("sha256", ikm, "safemate", "sms-codes-v1", 32));
    this.bytesKey = Buffer.from(hkdfSync("sha256", ikm, "safemate", "file-encryption-v1", 32));
    this.keyId = hmacSha256(Buffer.from(hkdfSync("sha256", ikm, "safemate", "key-id-v1", 32)), "safemate")
      .subarray(0, 8)
      .toString("hex");
  }

  /**
   * AES-256-GCM. Output = iv(12) | tag(16) | ciphertext.
   * `aad` names what the value is, so a ciphertext copied into another column will not decrypt.
   */
  encrypt(plain: string, aad?: string): Buffer {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.encKey, iv);
    if (aad) cipher.setAAD(Buffer.from(aad, "utf8"));
    const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ct]);
  }

  /** AES-256-GCM for files (audio clips). `aad` ties the file to its row, e.g. "audio:<alert id>:<seq>". */
  sealBytes(data: Buffer, aad: string): Buffer {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.bytesKey, iv);
    cipher.setAAD(Buffer.from(aad, "utf8"));
    const ct = Buffer.concat([cipher.update(data), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ct]);
  }

  openBytes(blob: Buffer, aad: string): Buffer {
    try {
      return this.openBytesOwn(blob, aad);
    } catch (err) {
      if (this.old) return this.old.openBytes(blob, aad);
      throw err;
    }
  }

  private openBytesOwn(blob: Buffer, aad: string): Buffer {
    const decipher = createDecipheriv("aes-256-gcm", this.bytesKey, blob.subarray(0, 12));
    decipher.setAAD(Buffer.from(aad, "utf8"));
    decipher.setAuthTag(blob.subarray(12, 28));
    return Buffer.concat([decipher.update(blob.subarray(28)), decipher.final()]);
  }

  decrypt(blob: Buffer, aad?: string): string {
    try {
      return this.decryptOwn(blob, aad);
    } catch (err) {
      if (this.old) return this.old.decrypt(blob, aad);
      throw err;
    }
  }

  private decryptOwn(blob: Buffer, aad?: string): string {
    const iv = blob.subarray(0, 12);
    const tag = blob.subarray(12, 28);
    const ct = blob.subarray(28);
    const decipher = createDecipheriv("aes-256-gcm", this.encKey, iv);
    if (aad) decipher.setAAD(Buffer.from(aad, "utf8"));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
  }

  // Phone numbers are personal data: stored encrypted (phone_enc) plus a keyed index (phone_idx)
  // for "find this number". A stolen database or backup shows neither the numbers nor who knows whom.

  /** True when this value was encrypted with this key (not the previous one). */
  isOwn(blob: Buffer, aad?: string): boolean {
    try {
      this.decryptOwn(blob, aad);
      return true;
    } catch {
      return false;
    }
  }

  /** Index for lookups and uniqueness. Same number -> same value; useless without APP_SECRET. */
  phoneIdx(phone: string): Buffer {
    return hmacSha256(this.indexKey, `phone:${phone}`);
  }

  sealPhone(phone: string): { enc: Buffer; idx: Buffer } {
    return { enc: this.encrypt(phone, "phone"), idx: this.phoneIdx(phone) };
  }

  openPhone(enc: Buffer): string {
    return this.decrypt(enc, "phone");
  }

  /**
   * Signed link token: "<id>.<mac>" where mac = HMAC(linkKey, purpose:id:version).
   * Nothing secret is stored in the database; changing `version` invalidates old links.
   */
  signLink(purpose: string, id: string, version = 1): string {
    const mac = hmacSha256(this.linkKey, `${purpose}:${id}:${version}`).subarray(0, 18).toString("base64url");
    return `${uuidToB64(id)}.${mac}`;
  }

  /**
   * Returns the id if the token's signature is valid for the given purpose and version.
   * For versioned links, read the id with Keys.linkId(), look up its current version, then call this.
   */
  verifyLink(purpose: string, token: string, version = 1): string | null {
    const parts = token.split(".");
    // Exactly 24 characters (18 bytes): Node's base64 decoder ignores extra trailing characters,
    // which would let one link be written in several ways.
    if (parts.length !== 2 || !parts[0] || !parts[1] || !/^[A-Za-z0-9_-]{24}$/.test(parts[1])) return null;
    const id = b64ToUuid(parts[0]);
    if (!id) return null;
    const expected = hmacSha256(this.linkKey, `${purpose}:${id}:${version}`).subarray(0, 18);
    let given: Buffer;
    try {
      given = Buffer.from(parts[1], "base64url");
    } catch {
      return null;
    }
    if (safeEqual(given, expected)) return id;
    // Links sent before APP_SECRET changed keep working until APP_SECRET_OLD is removed.
    return this.old ? this.old.verifyLink(purpose, token, version) : null;
  }

  /** Parse only the id part, so the caller can look up a version before verifying. */
  static linkId(token: string): string | null {
    const first = token.split(".")[0];
    return first ? b64ToUuid(first) : null;
  }
}

function uuidToB64(id: string): string {
  return Buffer.from(id.replace(/-/g, ""), "hex").toString("base64url");
}

function b64ToUuid(b64: string): string | null {
  if (!/^[A-Za-z0-9_-]{22}$/.test(b64)) return null;
  const hex = Buffer.from(b64, "base64url").toString("hex");
  if (hex.length !== 32) return null;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
