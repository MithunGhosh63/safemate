import type { Keys } from "../lib/crypto.ts";
import { sealAllNames } from "../lib/names.ts";
import type { MigrationHook } from "./migrator.ts";

/**
 * Code steps of migrations that SQL alone can't do. They need APP_SECRET, so the server,
 * the migrate command and the tests all pass them to migrate().
 */
export function migrationHooks(keys: Keys): Record<string, MigrationHook> {
  return {
    "003_encrypt_phones.sql": async (c) => {
      const seal = async (table: string, idCol: string, plainCol: string, encCol: string, idxCol: string) => {
        const rows = await c.query<{ id: string; phone: string }>(`SELECT ${idCol} AS id, ${plainCol} AS phone FROM ${table}`);
        for (const r of rows.rows) {
          const { enc, idx } = keys.sealPhone(r.phone);
          await c.query(`UPDATE ${table} SET ${encCol} = $2, ${idxCol} = $3 WHERE ${idCol} = $1`, [r.id, enc, idx]);
        }
      };
      await seal("users", "id", "phone", "phone_enc", "phone_idx");
      await seal("contacts", "id", "phone", "phone_enc", "phone_idx");
      await seal("alert_contacts", "id", "contact_phone", "contact_phone_enc", "contact_phone_idx");
    },
    "019_encrypt_names.sql": async (c) => {
      await sealAllNames(c, keys);
    },
  };
}
