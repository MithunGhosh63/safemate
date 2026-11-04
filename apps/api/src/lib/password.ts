import { hash, verify } from "@node-rs/argon2";

// argon2id with OWASP-recommended minimums (19 MiB memory, 2 iterations).
const OPTIONS = { memoryCost: 19456, timeCost: 2, parallelism: 1, outputLen: 32 } as const;

export function hashPassword(password: string): Promise<string> {
  // Argon2id is the library default algorithm.
  return hash(password, OPTIONS);
}

export async function verifyPassword(hashStr: string, password: string): Promise<boolean> {
  try {
    return await verify(hashStr, password);
  } catch {
    return false;
  }
}

/** Used when the account does not exist, so response time does not reveal which phones are registered. */
let dummyHash: Promise<string> | null = null;
export async function burnPasswordTime(password: string): Promise<void> {
  dummyHash ??= hashPassword("this-is-not-a-real-password");
  await verifyPassword(await dummyHash, password);
}
