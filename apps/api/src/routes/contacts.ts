import { ContactInput, ContactOrderInput, ContactUpdateInput, smsNameFor, type Contact } from "@safemate/shared";
import type { FastifyInstance } from "fastify";
import type { Ctx } from "../ctx.ts";
import type { Keys } from "../lib/crypto.ts";
import { tx } from "../db/pool.ts";
import { HttpError, badRequest, conflict, notFound, parse } from "../lib/http.ts";
import { requireUser } from "../services/auth.ts";
import { sealName } from "../lib/names.ts";

export const MAX_CONTACTS = 10;

interface ContactRow {
  id: string;
  user_id: string;
  name: string;
  phone_enc: Buffer;
  relation: string;
  priority: number;
  invite_version: number;
  accepted_at: string | null;
  phone_check: "ok" | "wrong" | null;
  created_at: string;
  push_count: number;
}

const SELECT = `SELECT c.*, (SELECT count(*)::int FROM push_subscriptions p WHERE p.contact_id = c.id) AS push_count
                FROM contacts c`;

function toContact(r: ContactRow, keys: Keys): Contact {
  return {
    id: r.id,
    name: r.name,
    phone: keys.openPhone(r.phone_enc),
    relation: r.relation,
    priority: r.priority,
    pushEnabled: r.push_count > 0,
    acceptedAt: r.accepted_at,
    phoneCheck: r.phone_check,
    createdAt: r.created_at,
  };
}

export function inviteUrl(ctx: Ctx, contactId: string, version: number): string {
  return `${ctx.config.publicUrl}/c/${ctx.keys.signLink("invite", contactId, version)}`;
}

export async function contactRoutes(app: FastifyInstance, ctx: Ctx) {
  const list = async (userId: string) =>
    (await ctx.db.query<ContactRow>(`${SELECT} WHERE c.user_id = $1 ORDER BY c.priority`, [userId])).rows.map((r) =>
      toContact(r, ctx.keys),
    );

  app.get("/contacts", async (req) => {
    const user = requireUser(req);
    return { contacts: await list(user.id) };
  });

  app.post("/contacts", async (req, reply) => {
    const user = requireUser(req);
    const input = parse(ContactInput, req.body);
    const phone = ctx.keys.sealPhone(input.phone);
    const me = await ctx.db.query<{ phone_idx: Buffer }>("SELECT phone_idx FROM users WHERE id = $1", [user.id]);
    if (me.rows[0]?.phone_idx.equals(phone.idx)) throw badRequest("cannot_add_self", { phone: "cannot_add_self" });
    const id = await tx(ctx.db, async (c) => {
      await c.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [user.id]); // serialise priority numbers
      const n = (await c.query<{ n: number }>("SELECT count(*)::int AS n FROM contacts WHERE user_id = $1", [user.id])).rows[0]!.n;
      if (n >= MAX_CONTACTS) throw new HttpError(409, "contact_limit");
      try {
        const r = await c.query<{ id: string }>(
          "INSERT INTO contacts(user_id, name, phone_enc, phone_idx, relation, priority) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
          [user.id, sealName(input.name), phone.enc, phone.idx, input.relation, n + 1],
        );
        return r.rows[0]!.id;
      } catch (err) {
        if ((err as { code?: string }).code === "23505") throw conflict("contact_exists");
        throw err;
      }
    });
    reply.code(201);
    const contacts = await list(user.id);
    return { contact: contacts.find((x) => x.id === id), contacts };
  });

  app.patch<{ Params: { id: string } }>("/contacts/:id", async (req) => {
    const user = requireUser(req);
    const input = parse(ContactUpdateInput, req.body);
    const phone = input.phone ? ctx.keys.sealPhone(input.phone) : null;
    try {
      const r = await ctx.db.query(
        `UPDATE contacts SET name = COALESCE($3, name), phone_enc = COALESCE($4, phone_enc), phone_idx = COALESCE($5, phone_idx),
           relation = COALESCE($6, relation),
           -- a new number has not been confirmed by them
           phone_check = CASE WHEN $5::bytea IS NULL OR $5::bytea = phone_idx THEN phone_check END,
           phone_checked_at = CASE WHEN $5::bytea IS NULL OR $5::bytea = phone_idx THEN phone_checked_at END
         WHERE id = $1 AND user_id = $2`,
        [req.params.id, user.id, sealName(input.name), phone?.enc ?? null, phone?.idx ?? null, input.relation ?? null],
      );
      if (r.rowCount === 0) throw notFound();
    } catch (err) {
      if ((err as { code?: string }).code === "23505") throw conflict("contact_exists");
      if ((err as { code?: string }).code === "22P02") throw notFound();
      throw err;
    }
    return { contacts: await list(user.id) };
  });

  app.delete<{ Params: { id: string } }>("/contacts/:id", async (req) => {
    const user = requireUser(req);
    await tx(ctx.db, async (c) => {
      const r = await c
        .query<{ priority: number }>("DELETE FROM contacts WHERE id = $1 AND user_id = $2 RETURNING priority", [
          req.params.id,
          user.id,
        ])
        .catch((err) => {
          if ((err as { code?: string }).code === "22P02") throw notFound();
          throw err;
        });
      if (!r.rows[0]) throw notFound();
      await c.query("UPDATE contacts SET priority = priority - 1 WHERE user_id = $1 AND priority > $2", [user.id, r.rows[0].priority]);
    });
    return { contacts: await list(user.id) };
  });

  /** Set the alert order: ids[0] is alerted first. */
  app.put("/contacts/order", async (req) => {
    const user = requireUser(req);
    const { ids } = parse(ContactOrderInput, req.body);
    await tx(ctx.db, async (c) => {
      const current = (await c.query<{ id: string }>("SELECT id FROM contacts WHERE user_id = $1", [user.id])).rows.map((r) => r.id);
      if (current.length !== ids.length || !ids.every((id) => current.includes(id)) || new Set(ids).size !== ids.length) {
        throw badRequest("order_must_list_all_contacts");
      }
      // Two steps avoid clashes while renumbering.
      await c.query("UPDATE contacts SET priority = priority + 1000 WHERE user_id = $1", [user.id]);
      for (let i = 0; i < ids.length; i++) {
        await c.query("UPDATE contacts SET priority = $3 WHERE id = $1 AND user_id = $2", [ids[i], user.id, i + 1]);
      }
    });
    return { contacts: await list(user.id) };
  });

  /** The link the owner shares with a contact so they can turn on notifications. */
  app.get<{ Params: { id: string } }>("/contacts/:id/invite", async (req) => {
    const user = requireUser(req);
    const r = await ctx.db
      .query<{ invite_version: number }>("SELECT invite_version FROM contacts WHERE id = $1 AND user_id = $2", [
        req.params.id,
        user.id,
      ])
      .catch(() => ({ rows: [] as { invite_version: number }[] }));
    if (!r.rows[0]) throw notFound();
    return { url: inviteUrl(ctx, req.params.id, r.rows[0].invite_version) };
  });

  /** Invalidate the old invite link and remove the contact's notification subscriptions. */
  app.post<{ Params: { id: string } }>("/contacts/:id/invite/reset", async (req) => {
    const user = requireUser(req);
    const r = await ctx.db
      .query<{ invite_version: number }>(
        `UPDATE contacts SET invite_version = invite_version + 1, accepted_at = NULL
         WHERE id = $1 AND user_id = $2 RETURNING invite_version`,
        [req.params.id, user.id],
      )
      .catch(() => ({ rows: [] as { invite_version: number }[] }));
    if (!r.rows[0]) throw notFound();
    await ctx.db.query("DELETE FROM push_subscriptions WHERE contact_id = $1", [req.params.id]);
    return { url: inviteUrl(ctx, req.params.id, r.rows[0].invite_version) };
  });

  /** The server texts the invite link (when SMS is set up). At most once a day per contact. */
  app.post<{ Params: { id: string } }>(
    "/contacts/:id/invite/sms",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req) => {
      const user = requireUser(req);
      if (!ctx.sms.enabled) throw new HttpError(503, "sms_unavailable");
      const c = (
        await ctx.db
          .query<{ phone_enc: Buffer; invite_version: number; recent: boolean; owner_name: string; sms_name: string | null }>(
            `SELECT c.phone_enc, c.invite_version, (c.invite_sms_at > now() - interval '1 day') AS recent,
                    u.name AS owner_name, u.sms_name
             FROM contacts c JOIN users u ON u.id = c.user_id WHERE c.id = $1 AND c.user_id = $2`,
            [req.params.id, user.id],
          )
          .catch(() => ({ rows: [] }))
      ).rows[0];
      if (!c) throw notFound();
      if (c.recent) throw new HttpError(429, "invite_sms_recent");
      const who = smsNameFor(c.owner_name, c.sms_name) || c.owner_name;
      const text =
        `${who} added you as a trusted person on SafeMate. If she is ever in danger, you will get an alert. ` +
        `Turn on alerts: ${inviteUrl(ctx, req.params.id, c.invite_version)}`;
      if (!(await ctx.sms.send(ctx.keys.openPhone(c.phone_enc), text, "invite"))) throw new HttpError(502, "sms_failed");
      await ctx.db.query("UPDATE contacts SET invite_sms_at = now() WHERE id = $1", [req.params.id]);
      return { ok: true };
    },
  );
}
