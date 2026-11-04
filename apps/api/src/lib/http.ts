import type { FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message?: string,
    public fields?: Record<string, string>,
  ) {
    super(message ?? code);
  }
}

export const badRequest = (code = "bad_request", fields?: Record<string, string>) =>
  new HttpError(400, code, code, fields);
export const unauthorized = (code = "unauthorized") => new HttpError(401, code);
export const forbidden = (code = "forbidden") => new HttpError(403, code);
export const notFound = (code = "not_found") => new HttpError(404, code);
export const conflict = (code = "conflict") => new HttpError(409, code);
export const tooMany = (code = "too_many_requests") => new HttpError(429, code);

/** Validate input with zod; throws a 400 with per-field error codes. */
export function parse<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
  const r = schema.safeParse(data ?? {});
  if (r.success) return r.data;
  const fields: Record<string, string> = {};
  for (const issue of r.error.issues) {
    const key = issue.path.join(".") || "_";
    if (!fields[key]) fields[key] = issue.message;
  }
  throw badRequest("validation_failed", fields);
}

export function clientIp(req: FastifyRequest): string | null {
  return req.ip || null;
}

/**
 * CSRF defence for cookie-authenticated, state-changing requests.
 * Browsers cannot add custom headers to cross-site form posts without a CORS preflight,
 * and we never answer CORS preflights, so requiring this header blocks CSRF.
 */
export function requireCsrfHeader(req: FastifyRequest): void {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return;
  if (req.headers["x-safemate"] !== "1") throw forbidden("csrf_header_missing");
}

export function noStore(reply: FastifyReply): void {
  reply.header("Cache-Control", "no-store");
}
