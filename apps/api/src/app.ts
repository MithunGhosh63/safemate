import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance } from "fastify";
import { existsSync } from "node:fs";
import path from "node:path";
import type { PublicConfig } from "@safemate/shared";
import type { Ctx } from "./ctx.ts";
import { HttpError, requireCsrfHeader } from "./lib/http.ts";
import { alertRoutes } from "./routes/alerts.ts";
import { authRoutes } from "./routes/auth.ts";
import { contactRoutes } from "./routes/contacts.ts";
import { deviceApiRoutes } from "./routes/device-api.ts";
import { deviceRoutes } from "./routes/devices.ts";
import { meRoutes } from "./routes/me.ts";
import { streamRoutes } from "./routes/stream.ts";
import { tripRoutes } from "./routes/trips.ts";
import { checkinRoutes } from "./routes/checkins.ts";
import { messageRoutes } from "./routes/messages.ts";
import { watchRoutes } from "./routes/watch.ts";
import { locateRoutes } from "./routes/locate.ts";
import { adminRoutes } from "./routes/admin.ts";
import { feedRoutes } from "./routes/feed.ts";
import { loadSession } from "./services/auth.ts";

declare module "fastify" {
  interface FastifyRequest {
    rawBody?: string;
  }
}

export async function buildApp(ctx: Ctx): Promise<FastifyInstance> {
  const { config } = ctx;
  const app = Fastify({
    logger:
      config.env === "test"
        ? false
        : {
            level: config.isProd ? "info" : "debug",
            // Never log tokens, cookies or signatures.
            redact: ["req.headers.cookie", "req.headers['x-sm-signature']", "res.headers['set-cookie']"],
            ...(config.isProd ? {} : { transport: { target: "pino-pretty", options: { singleLine: true } } }),
          },
    trustProxy: config.trustProxy,
    bodyLimit: 64 * 1024,
  });

  app.decorateRequest("user", null);

  // Keep the raw JSON text: device signatures are computed over the exact bytes sent.
  app.addContentTypeParser("application/json", { parseAs: "string" }, (req, body, done) => {
    const text = typeof body === "string" ? body : body.toString("utf8");
    req.rawBody = text;
    if (text.trim() === "") return done(null, {});
    try {
      done(null, JSON.parse(text));
    } catch {
      done(new HttpError(400, "invalid_json"), undefined);
    }
  });

  await app.register(cookie);
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "blob:", config.map.imgSrc],
        connectSrc: ["'self'"],
        fontSrc: ["'self'", "data:"],
        workerSrc: ["'self'"],
        manifestSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: config.isProd ? [] : null,
      },
    },
    // Links contain secret tokens: never leak them to other sites through the Referer header.
    referrerPolicy: { policy: "no-referrer" },
    crossOriginEmbedderPolicy: false,
    hsts: config.isProd ? { maxAge: 31536000, includeSubDomains: true } : false,
  });
  app.addHook("onSend", async (_req, reply) => {
    // Microphone: only for the opt-in sound recording during an alert, and only on this site.
    reply.header("Permissions-Policy", "geolocation=(self), camera=(), microphone=(self), payment=()");
  });

  await app.register(rateLimit, {
    global: true,
    max: 300,
    timeWindow: "1 minute",
    errorResponseBuilder: () => new HttpError(429, "too_many_requests"),
    // Only the API counts: the app's own files (scripts, fonts, icons) are cheap and cached, and
    // counting them would block people who share one address (mobile operators' NAT) far sooner.
    // Tests send many requests from one address; they opt in to limits with a header.
    allowList: (req: { url: string; headers: Record<string, unknown> }) =>
      !req.url.startsWith("/api/") || (config.env === "test" && req.headers["x-test-ratelimit"] !== "1"),
  });

  app.setErrorHandler((err: Error & { statusCode?: number; code?: string; validation?: unknown }, req, reply) => {
    if (err instanceof HttpError) {
      return reply.status(err.status).send({ error: err.code, ...(err.fields ? { fields: err.fields } : {}) });
    }
    if (err.code === "22P02") return reply.status(404).send({ error: "not_found" }); // malformed uuid in URL
    if (err.statusCode === 429) return reply.status(429).send({ error: "too_many_requests" });
    if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
      return reply.status(err.statusCode).send({ error: err.code?.toLowerCase() ?? "bad_request" });
    }
    req.log.error(err);
    return reply.status(500).send({ error: "internal_error" });
  });

  // ---- API ---------------------------------------------------------------
  await app.register(
    async (api) => {
      /**
       * For uptime monitors and Docker. 503 when the database can't be reached, or when
       * escalation jobs are running late (an alert that stops spreading is an outage here).
       */
      api.get("/health", async (_req, reply) => {
        const time = new Date().toISOString();
        try {
          const r = await Promise.race([
            ctx.db.query<{ late: number }>(
              `SELECT count(*)::int AS late FROM jobs
               WHERE done_at IS NULL AND run_at < now() - interval '2 minutes'`,
            ),
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 3000)),
          ]);
          const late = r.rows[0]!.late;
          if (late > 0) reply.code(503);
          return { ok: late === 0, db: "ok", jobsLate: late, time };
        } catch {
          reply.code(503);
          return { ok: false, db: "unreachable", time };
        }
      });
      api.get("/config", async (): Promise<PublicConfig> => ({
        tileUrl: config.map.tileUrl,
        tileAttribution: config.map.attribution,
        pushPublicKey: ctx.push.publicKey,
        smsEnabled: ctx.sms.enabled,
        supportEmail: config.supportEmail || null,
      }));

      // Browser routes: session cookie + CSRF header on writes.
      await api.register(async (web) => {
        web.addHook("onRequest", async (req) => {
          requireCsrfHeader(req);
          await loadSession(ctx, req);
        });
        await authRoutes(web, ctx);
        await meRoutes(web, ctx);
        await contactRoutes(web, ctx);
        await deviceRoutes(web, ctx);
        await alertRoutes(web, ctx);
        await feedRoutes(web, ctx);
        await tripRoutes(web, ctx);
        await checkinRoutes(web, ctx);
        await messageRoutes(web, ctx);
        await locateRoutes(web, ctx);
        await adminRoutes(web, ctx);
        await watchRoutes(web, ctx);
        await streamRoutes(web, ctx);
      });

      // Hardware routes: signed requests, no cookies.
      await api.register(async (device) => deviceApiRoutes(device, ctx), { prefix: "/device/v1" });

      api.setNotFoundHandler((_req, reply) => reply.status(404).send({ error: "not_found" }));
    },
    { prefix: "/api" },
  );

  // ---- Web app (production build) ----------------------------------------
  const webDist = config.webDist ? path.resolve(config.webDist) : null;
  if (webDist && existsSync(path.join(webDist, "index.html"))) {
    await app.register(fastifyStatic, {
      root: webDist,
      index: false,
      // dist has .br and .gz copies (tools/compress-dist.mjs): sent to browsers that accept them.
      preCompressed: true,
      setHeaders(res, filePath) {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.header("Cache-Control", "public, max-age=31536000, immutable");
        } else if (filePath.endsWith("sw.js")) {
          res.header("Cache-Control", "no-cache");
        }
      },
    });
    // Single-page app: every non-API path returns index.html.
    app.get("/", (_req, reply) => {
      reply.header("Cache-Control", "no-cache");
      return reply.sendFile("index.html");
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.method !== "GET" || req.url.startsWith("/api/")) return reply.status(404).send({ error: "not_found" });
      reply.header("Cache-Control", "no-cache");
      return reply.sendFile("index.html");
    });
  }

  return app;
}
