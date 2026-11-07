import { DeviceCreateInput } from "@safemate/shared";
import type { FastifyInstance } from "fastify";
import type { Ctx } from "../ctx.ts";
import { clientIp, noStore, notFound, parse } from "../lib/http.ts";
import { requireUser, securityEvent } from "../services/auth.ts";
import { createDevice, listDevices } from "../services/devices.ts";

export async function deviceRoutes(app: FastifyInstance, ctx: Ctx) {
  app.get("/devices", async (req) => {
    const user = requireUser(req);
    return { devices: await listDevices(ctx.db, user.id), apiBase: `${ctx.config.publicUrl}/api/device/v1` };
  });

  /** Creates a device. The secret is returned only this once; it must be put into the firmware. */
  app.post("/devices", async (req, reply) => {
    const user = requireUser(req);
    const { name } = parse(DeviceCreateInput, req.body);
    const creds = await createDevice(ctx, user.id, name);
    await securityEvent(ctx.db, user.id, "device_created", clientIp(req), { deviceId: creds.deviceId });
    noStore(reply);
    reply.code(201);
    return { ...creds, apiBase: `${ctx.config.publicUrl}/api/device/v1` };
  });

  /** Revoke: the device can no longer sign in. Past alerts keep their history. */
  app.delete<{ Params: { id: string } }>("/devices/:id", async (req) => {
    const user = requireUser(req);
    const r = await ctx.db.query("UPDATE devices SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL", [
      req.params.id,
      user.id,
    ]);
    if (r.rowCount === 0) throw notFound();
    await securityEvent(ctx.db, user.id, "device_revoked", clientIp(req), { deviceId: req.params.id });
    return { devices: await listDevices(ctx.db, user.id) };
  });
}
