import {
  DeviceAlertInput,
  DeviceHeartbeatInput,
  DeviceLocationBatchInput,
  DeviceSmsAckInput,
  ResolveInput,
  bdPhone,
  smsNameFor,
} from "@safemate/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Ctx } from "../ctx.ts";
import { noStore, notFound, parse } from "../lib/http.ts";
import {
  acknowledge,
  addLocations,
  duressAlert,
  findAlertContactByPhone,
  getAlertRow,
  getDeviceAlertStatus,
  getOpenAlertId,
  markSmsSent,
  resolveAlert,
  startAlert,
} from "../services/alerts.ts";
import { authenticateDevice, type AuthedDevice } from "../services/devices.ts";

declare module "fastify" {
  interface FastifyRequest {
    device?: AuthedDevice;
  }
}

/**
 * API for the SafeMate Guard hardware (ESP32). Every request is signed with the device secret.
 * Full guide for the firmware team: docs/DEVICE_API.md
 */
export async function deviceApiRoutes(app: FastifyInstance, ctx: Ctx) {
  app.addHook("preHandler", async (req: FastifyRequest, reply) => {
    noStore(reply);
    req.device = await authenticateDevice(ctx, req);
    await ctx.db.query("UPDATE devices SET last_seen_at = now() WHERE id = $1", [req.device.id]);
  });

  const dev = (req: FastifyRequest) => req.device!;
  const ownAlert = async (req: FastifyRequest<{ Params: { id: string } }>) => {
    const a = await getAlertRow(ctx.db, req.params.id);
    if (!a || a.user_id !== dev(req).userId) throw notFound("alert_not_found");
    return a;
  };

  /**
   * Called on boot and every few minutes. Returns the contact list so the device can still
   * send SMS when there is no internet.
   */
  app.post("/heartbeat", async (req) => {
    const d = dev(req);
    const hb = parse(DeviceHeartbeatInput, req.body);
    await ctx.db.query(
      `UPDATE devices SET battery_pct = COALESCE($2, battery_pct), firmware = COALESCE($3, firmware), rssi = COALESCE($4, rssi)
       WHERE id = $1`,
      [d.id, hb.battery ?? null, hb.firmware ?? null, hb.rssi ?? null],
    );
    const user = (
      await ctx.db.query<{ name: string; sms_name: string | null; escalate_after_sec: number; initial_notify_count: number }>(
        "SELECT name, sms_name, escalate_after_sec, initial_notify_count FROM users WHERE id = $1",
        [d.userId],
      )
    ).rows[0]!;
    const contacts = await ctx.db.query<{ name: string; phone_enc: Buffer; priority: number }>(
      "SELECT name, phone_enc, priority FROM contacts WHERE user_id = $1 ORDER BY priority",
      [d.userId],
    );
    const openId = await getOpenAlertId(ctx.db, d.userId);
    return {
      serverTime: Math.floor(Date.now() / 1000),
      ownerName: user.name,
      /** her name in English letters for SMS ("" = none: the device uses a neutral label) */
      smsName: smsNameFor(user.name, user.sms_name),
      settings: { escalateAfterSec: user.escalate_after_sec, initialNotifyCount: user.initial_notify_count },
      contacts: contacts.rows.map((c) => ({ name: c.name, phone: ctx.keys.openPhone(c.phone_enc), priority: c.priority })),
      activeAlertId: openId,
    };
  });

  app.post("/alerts", async (req, reply) => {
    const d = dev(req);
    const input = parse(DeviceAlertInput, req.body);
    const source = input.trigger === "button" ? "device_button" : input.trigger === "motion" ? "device_motion" : "device_test";
    const r = await startAlert(ctx, {
      userId: d.userId,
      deviceId: d.id,
      source,
      clientRef: input.clientRef,
      location: input.location,
      battery: input.battery,
    });
    reply.code(r.created ? 201 : 200);
    const status = await getDeviceAlertStatus(ctx, r.alert.id, d.userId);
    return { alertId: r.alert.id, created: r.created, firstTier: r.firstTier, ...status };
  });

  /** Poll every 5–10 s during an alert: "is help coming?" and "who should I SMS now?" */
  app.get<{ Params: { id: string } }>("/alerts/:id", async (req) => {
    await ownAlert(req);
    return getDeviceAlertStatus(ctx, req.params.id, dev(req).userId);
  });

  app.post<{ Params: { id: string } }>("/alerts/:id/locations", async (req) => {
    await ownAlert(req);
    const body = parse(DeviceLocationBatchInput, req.body);
    await addLocations(ctx, req.params.id, body.locations, "device", body.battery);
    return getDeviceAlertStatus(ctx, req.params.id, dev(req).userId);
  });

  /** The device reports which numbers it has sent SMS to. */
  app.post<{ Params: { id: string } }>("/alerts/:id/sms-sent", async (req) => {
    await ownAlert(req);
    const { phones } = parse(z.object({ phones: z.array(bdPhone).min(1).max(10) }), req.body);
    await markSmsSent(ctx, req.params.id, phones);
    return getDeviceAlertStatus(ctx, req.params.id, dev(req).userId);
  });

  /** A contact replied "OK" to the device's SMS. */
  app.post<{ Params: { id: string } }>("/alerts/:id/sms-ack", async (req) => {
    await ownAlert(req);
    const { fromPhone } = parse(DeviceSmsAckInput, req.body);
    const acId = await findAlertContactByPhone(ctx, req.params.id, fromPhone);
    if (!acId) throw notFound("not_a_contact");
    await acknowledge(ctx, acId, "coming", "sms");
    return getDeviceAlertStatus(ctx, req.params.id, dev(req).userId);
  });

  /**
   * Cancelled under pressure: the secret cancel pattern on the Guard. Looks like a normal
   * cancel to anyone watching; the alert keeps going and every contact is warned.
   */
  app.post<{ Params: { id: string } }>("/alerts/:id/duress", async (req) => {
    const a = await ownAlert(req);
    if (a.status !== "resolved") await duressAlert(ctx, a.id);
    return getDeviceAlertStatus(ctx, req.params.id, dev(req).userId);
  });

  /** "I'm safe" from the device (hold cancel button 5 s). */
  app.post<{ Params: { id: string } }>("/alerts/:id/resolve", async (req) => {
    await ownAlert(req);
    const { reason } = parse(ResolveInput, req.body);
    await resolveAlert(ctx, req.params.id, reason, "device");
    return getDeviceAlertStatus(ctx, req.params.id, dev(req).userId);
  });
}
