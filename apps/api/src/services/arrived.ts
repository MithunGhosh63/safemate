import type { ArrivedResult } from "@safemate/shared";
import type { Ctx } from "../ctx.ts";
import { badRequest } from "../lib/http.ts";
import { inviteUrl } from "../routes/contacts.ts";

const dhakaTime = (t: Date) =>
  new Intl.DateTimeFormat("en-GB", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Dhaka" }).format(t);

/**
 * "I've arrived": one tap tells the people she chose that she got there safely (D57). By
 * notification; anyone without notifications comes back so her phone can offer an SMS.
 * The choice is remembered when she asks; the message itself is not stored.
 */
export async function sendArrived(ctx: Ctx, userId: string, to: string[], remember: boolean): Promise<ArrivedResult> {
  const user = (await ctx.db.query<{ name: string }>("SELECT name FROM users WHERE id = $1", [userId])).rows[0]!;
  const people = (
    await ctx.db.query<{ id: string; name: string; phone_enc: Buffer; invite_version: number }>(
      "SELECT id, name, phone_enc, invite_version FROM contacts WHERE user_id = $1 AND id = ANY($2::uuid[]) ORDER BY priority",
      [userId, to],
    )
  ).rows;
  if (!people.length) throw badRequest("no_contacts");
  if (remember) await ctx.db.query("UPDATE users SET arrived_to = $2 WHERE id = $1", [userId, people.map((p) => p.id)]);

  const time = dhakaTime(new Date());
  const result: ArrivedResult = { told: [], sms: [] };
  for (const p of people) {
    const n = await ctx.push
      .toContact(p.id, {
        title: `✅ ${user.name} reached safely`,
        body: `She let you know at ${time}. ${user.name} নিরাপদে পৌঁছেছে।`,
        url: inviteUrl(ctx, p.id, p.invite_version),
        tag: `arrived-${userId}`,
      })
      .catch(() => 0);
    if (n > 0) result.told.push(p.name);
    else result.sms.push({ name: p.name, phone: ctx.keys.openPhone(p.phone_enc) });
  }
  return result;
}
