import type pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { Realtime, publish, type RealtimeEvent } from "../src/services/realtime.ts";
import { TEST_DB } from "./helpers.ts";
import { createPool } from "../src/db/pool.ts";

const db = createPool(TEST_DB);
afterAll(async () => {
  await db.end();
});

const waitFor = async (check: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 25));
  }
};

describe("live updates after a dead connection", () => {
  it("replaces a listening connection that stops answering, and events flow again", async () => {
    const rt = new Realtime(TEST_DB, 100, 150);
    await rt.start();
    const got: RealtimeEvent[] = [];
    rt.subscribe("user:u1", (ev) => got.push(ev));

    // Like after a laptop sleeps: the connection is still "open" but never answers.
    const internals = rt as unknown as { client: pg.Client };
    const dead = internals.client;
    dead.query = (() => new Promise(() => {})) as unknown as pg.Client["query"];

    await waitFor(() => internals.client !== null && internals.client !== dead);
    await publish(db, { alertId: "a1", userId: "u1", kind: "test" });
    await waitFor(() => got.length === 1);
    expect(got[0]!.kind).toBe("test");
    await rt.stop();
  });

  it("reconnects when the database drops the connection", async () => {
    const rt = new Realtime(TEST_DB, 60_000);
    await rt.start();
    const got: RealtimeEvent[] = [];
    rt.subscribe("user:u2", (ev) => got.push(ev));
    await db.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query LIKE 'LISTEN%' AND pid <> pg_backend_pid()");
    await new Promise((r) => setTimeout(r, 2500)); // reconnects after 2 s
    await publish(db, { alertId: "a2", userId: "u2", kind: "again" });
    await waitFor(() => got.length === 1);
    await rt.stop();
  });
});
