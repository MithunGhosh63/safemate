import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { buildApp } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { createCtx, type Ctx } from "../src/ctx.ts";
import { migrationHooks } from "../src/db/data-migrations.ts";
import { migrate } from "../src/db/migrator.ts";
import { Keys } from "../src/lib/crypto.ts";
import { createPool } from "../src/db/pool.ts";
import { signDeviceRequest } from "../src/services/devices.ts";
import { setupJobs } from "../src/worker.ts";

export const TEST_DB = process.env.TEST_DATABASE_URL ?? "postgres://safemate:safemate_dev@127.0.0.1:5432/safemate_test";

export interface TestEnv {
  app: FastifyInstance;
  ctx: Ctx;
  close: () => Promise<void>;
}

export async function setup(): Promise<TestEnv> {
  process.env.NODE_ENV = "test";
  const config = loadConfig({ databaseUrl: TEST_DB, appSecret: "test-secret-test-secret-test-secret-123", publicUrl: "https://safemate.test" });
  const db = createPool(TEST_DB);
  await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await migrate(db, { hooks: migrationHooks(new Keys(config.appSecret)) });
  const ctx = createCtx(config, db, () => {});
  const app = await buildApp(ctx);
  await ctx.realtime.start();
  setupJobs(ctx);
  return {
    app,
    ctx,
    close: async () => {
      await app.close();
      await ctx.realtime.stop();
      await db.end();
    },
  };
}

/** A tiny browser: keeps the session cookie and sends the CSRF header. */
export class Client {
  cookie = "";
  constructor(private app: FastifyInstance) {}

  async req(method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, body?: unknown, csrf = true) {
    const res = await this.app.inject({
      method,
      url,
      headers: {
        ...(this.cookie ? { cookie: this.cookie } : {}),
        ...(csrf ? { "x-safemate": "1" } : {}),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      payload: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const setCookie = res.headers["set-cookie"];
    const first = Array.isArray(setCookie) ? setCookie[0] : setCookie;
    if (first) this.cookie = first.split(";")[0]!;
    return res;
  }
  get = (url: string) => this.req("GET", url);
  post = (url: string, body: unknown = {}) => this.req("POST", url, body);
  patch = (url: string, body: unknown) => this.req("PATCH", url, body);
  put = (url: string, body: unknown) => this.req("PUT", url, body);
  del = (url: string, body?: unknown) => this.req("DELETE", url, body);
}

export const json = <T = any>(res: LightMyRequestResponse): T => res.json() as T;

/** Acts like the ESP32: signs every request with the device secret. */
export class DeviceClient {
  constructor(
    private app: FastifyInstance,
    public deviceId: string,
    private secret: string,
  ) {}

  async req(method: "GET" | "POST", path: string, body?: unknown, opts: { nowSec?: number; nonce?: string; secret?: string } = {}) {
    const url = `/api/device/v1${path}`;
    const text = body !== undefined ? JSON.stringify(body) : "";
    const headers = signDeviceRequest(opts.secret ?? this.secret, method, url, text, opts.nowSec, opts.nonce);
    return this.app.inject({
      method,
      url,
      headers: { ...headers, "x-sm-device": this.deviceId, ...(text ? { "content-type": "application/json" } : {}) },
      payload: text || undefined,
    });
  }
  get = (path: string) => this.req("GET", path);
  post = (path: string, body: unknown = {}) => this.req("POST", path, body);
}

export async function registerUser(app: FastifyInstance, phone = "01711000001", name = "Farha Islam") {
  const c = new Client(app);
  const res = await c.post("/api/auth/register", { name, phone, password: "correct horse 1", language: "en" });
  if (res.statusCode !== 201) throw new Error(`register failed: ${res.body}`);
  return c;
}

/** Push every pending job's run time into the past and run the worker once. */
export async function runDueJobs(env: TestEnv): Promise<number> {
  await env.ctx.db.query("UPDATE jobs SET run_at = now() - interval '1 second' WHERE done_at IS NULL AND kind <> 'cleanup'");
  return env.ctx.jobs.tick();
}
