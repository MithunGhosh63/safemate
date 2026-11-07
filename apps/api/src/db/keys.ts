import type { Keys } from "../lib/crypto.ts";
import type { Db } from "./pool.ts";
import { tx } from "./pool.ts";
import { sealAllNames } from "../lib/names.ts";
import { photoAad, plateAad } from "../services/photos.ts";
import { feedPhotoAad } from "../services/feed.ts";

/**
 * Runs at start-up, after the migrations. Makes sure APP_SECRET is the key the data was written
 * with, and moves the data to a new key when APP_SECRET changed and the previous one is given
 * in APP_SECRET_OLD:
 *  - phone numbers (her own, her people's, and the copies kept with each alert): re-encrypted
 *    and re-indexed, so log in and lookups keep working;
 *  - device secrets: re-encrypted, so devices keep working without being added again;
 *  - sound clips: re-encrypted;
 *  - one-time SMS codes and recent failed logins: dropped (they can't be moved; people simply
 *    ask for a new code).
 * Everything happens in one transaction: on any error nothing changes and the server stops.
 * A wrong APP_SECRET stops the server too, before anything is written with it.
 */
export async function ensureKeys(db: Db, keys: Keys, log: (msg: string) => void = console.log): Promise<void> {
  await tx(db, async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(727002)");
    const stored = (await c.query<{ value: string }>("SELECT value FROM app_meta WHERE key = 'key_id'")).rows[0]?.value;

    if (stored === keys.keyId) return;

    if (!stored) {
      // First start with this check: prove the key opens the data that is already there.
      const sample = (await c.query<{ phone_enc: Buffer }>("SELECT phone_enc FROM users LIMIT 1")).rows[0];
      if (sample) {
        if (!keys.isOwn(sample.phone_enc, "phone")) {
          if (!keys.old) throw new Error(WRONG_KEY);
          keys.old.openPhone(sample.phone_enc); // throws if the old key doesn't fit either
          await moveData(c, keys, log);
        }
      }
      await c.query("INSERT INTO app_meta(key, value) VALUES ('key_id', $1)", [keys.keyId]);
      return;
    }

    if (keys.old && stored === keys.old.keyId) {
      await moveData(c, keys, log);
      await c.query("UPDATE app_meta SET value = $1 WHERE key = 'key_id'", [keys.keyId]);
      return;
    }
    throw new Error(WRONG_KEY);
  });
}

const WRONG_KEY =
  "APP_SECRET does not match this database. If you changed it on purpose, put the previous key in APP_SECRET_OLD and start again.";

type Q = { query: Db["query"] };

async function moveData(c: Q, keys: Keys, log: (msg: string) => void): Promise<void> {
  const old = keys.old!;
  const counts: Record<string, number> = {};

  const phones = async (table: string, idCol: string, encCol: string, idxCol: string) => {
    const rows = (await c.query<{ id: string; enc: Buffer }>(`SELECT ${idCol} AS id, ${encCol} AS enc FROM ${table}`)).rows;
    for (const r of rows) {
      const { enc, idx } = keys.sealPhone(old.openPhone(r.enc));
      await c.query(`UPDATE ${table} SET ${encCol} = $2, ${idxCol} = $3 WHERE ${idCol} = $1`, [r.id, enc, idx]);
    }
    counts[table] = rows.length;
  };
  await phones("users", "id", "phone_enc", "phone_idx");
  await phones("contacts", "id", "phone_enc", "phone_idx");
  await phones("alert_contacts", "id", "contact_phone_enc", "contact_phone_idx");

  const devices = (await c.query<{ id: string; secret_enc: Buffer }>("SELECT id, secret_enc FROM devices")).rows;
  for (const d of devices) {
    await c.query("UPDATE devices SET secret_enc = $2 WHERE id = $1", [d.id, keys.encrypt(old.decrypt(d.secret_enc))]);
  }
  counts.devices = devices.length;

  const clips = (
    await c.query<{ id: string; alert_id: string; seq: number; data: Buffer }>("SELECT id, alert_id, seq, data FROM alert_audio")
  ).rows;
  for (const a of clips) {
    const aad = `audio:${a.alert_id}:${a.seq}`;
    await c.query("UPDATE alert_audio SET data = $2 WHERE id = $1", [a.id, keys.sealBytes(old.openBytes(a.data, aad), aad)]);
  }
  counts.sound_clips = clips.length;

  const photos = (await c.query<{ id: string; alert_id: string; data: Buffer }>("SELECT id, alert_id, data FROM alert_photos")).rows;
  for (const p of photos) {
    const aad = photoAad(p.alert_id, p.id);
    await c.query("UPDATE alert_photos SET data = $2 WHERE id = $1", [p.id, keys.sealBytes(old.openBytes(p.data, aad), aad)]);
  }
  counts.photos = photos.length;

  const plates = (
    await c.query<{ id: string; vehicle_photo: Buffer }>("SELECT id, vehicle_photo FROM trips WHERE vehicle_photo IS NOT NULL")
  ).rows;
  for (const t of plates) {
    const aad = plateAad(t.id);
    await c.query("UPDATE trips SET vehicle_photo = $2 WHERE id = $1", [
      t.id,
      keys.sealBytes(old.openBytes(t.vehicle_photo, aad), aad),
    ]);
  }
  counts.plate_photos = plates.length;

  const feedPhotos = (await c.query<{ id: string; photo: Buffer }>("SELECT id, photo FROM feed_posts WHERE photo IS NOT NULL")).rows;
  for (const f of feedPhotos) {
    const aad = feedPhotoAad(f.id);
    await c.query("UPDATE feed_posts SET photo = $2 WHERE id = $1", [f.id, keys.sealBytes(old.openBytes(f.photo, aad), aad)]);
  }
  counts.feed_photos = feedPhotos.length;

  // Names arrive opened (the database client does it, with the previous key as fallback).
  counts.names = await sealAllNames(c, keys);

  counts.sms_codes_dropped = (await c.query("DELETE FROM phone_codes")).rowCount ?? 0;
  await c.query("DELETE FROM login_failures");
  log(
    `[keys] moved data to the new APP_SECRET: ${Object.entries(counts)
      .map(([k, v]) => `${k} ${v}`)
      .join(", ")}`,
  );
}
