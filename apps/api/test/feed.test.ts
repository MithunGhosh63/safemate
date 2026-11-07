import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, json, registerUser, setup, type TestEnv } from "./helpers.ts";

let env: TestEnv;
let admin: Client;
beforeAll(async () => {
  env = await setup();
  admin = await registerUser(env.app, "01711600001", "Admin");
  env.ctx.config.adminPhones = ["01711600001"];
});
afterAll(async () => {
  await env.close();
});

const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");
const story = {
  category: "transport",
  body: "A man kept pushing against me on the bus, I shouted and he got off.",
  area: "Mirpur 10",
  happened: "week",
};
const upload = (c: Client, url: string) =>
  env.app.inject({ method: "POST", url, payload: PNG, headers: { "content-type": "image/png", cookie: c.cookie, "x-safemate": "1" } });

describe("feed", () => {
  it("a post waits for the admin, then everyone sees it without knowing who wrote it", async () => {
    const writer = await registerUser(env.app, "01711600011", "Nusrat");
    const reader = await registerUser(env.app, "01711600012", "Sadia");

    // no phone numbers, in any form
    for (const body of ["Call him on 01712 345 678 if you see him", "তার নম্বর ০১৭১২৩৪৫৬৭৮, সাবধান থাকবেন সবাই"]) {
      const r = await writer.post("/api/feed/posts", { ...story, body });
      expect(r.statusCode).toBe(400);
      expect(json(r).error).toBe("feed_personal_info");
    }

    const r = await writer.post("/api/feed/posts", story);
    expect(r.statusCode).toBe(201);
    const post = json(r).post;
    expect(post).toMatchObject({ status: "pending", own: true, photo: false, area: "Mirpur 10" });
    expect((await upload(writer, `/api/feed/posts/${post.id}/photo`)).statusCode).toBe(200);

    // nobody else sees it yet, and nothing is stored in plain text
    expect(json(await reader.get("/api/feed")).posts).toEqual([]);
    expect((await reader.get(`/api/feed/posts/${post.id}`)).statusCode).toBe(404);
    expect((await reader.get(`/api/feed/posts/${post.id}/photo`)).statusCode).toBe(404);
    const plain = await env.ctx.db.query(
      "SELECT count(*)::int AS n FROM feed_posts WHERE id = $1 AND (body NOT LIKE 'enc1:%' OR area NOT LIKE 'enc1:%')",
      [post.id],
    );
    expect(plain.rows[0].n).toBe(0);

    // only an admin can review; the admin page shows no author
    expect((await reader.get("/api/admin/feed")).statusCode).toBe(404);
    expect((await reader.post(`/api/admin/feed/posts/${post.id}/approve`)).statusCode).toBe(404);
    const queue = json(await admin.get("/api/admin/feed")).feed;
    expect(queue.pending.map((p: { id: string }) => p.id)).toContain(post.id);
    expect(JSON.stringify(queue)).not.toContain("Nusrat");
    expect((await admin.get(`/api/feed/posts/${post.id}/photo`)).statusCode).toBe(200);
    expect((await admin.post(`/api/admin/feed/posts/${post.id}/approve`)).statusCode).toBe(200);

    const feed = json(await reader.get("/api/feed")).posts;
    expect(feed).toHaveLength(1);
    expect(feed[0]).toMatchObject({ id: post.id, status: "published", own: false, photo: true, body: story.body });
    expect(JSON.stringify(feed)).not.toContain("Nusrat");
    expect((await reader.get(`/api/feed/posts/${post.id}/photo`)).statusCode).toBe(200);
    expect(json(await writer.get("/api/feed")).posts[0].own).toBe(true);
    expect(json(await reader.get("/api/feed?category=online")).posts).toEqual([]);
  });

  it("reactions, comments (at once), and the writer's replies are marked", async () => {
    const writer = await registerUser(env.app, "01711600021", "Writer");
    const reader = await registerUser(env.app, "01711600022", "Reader");
    const id = json(await writer.post("/api/feed/posts", { ...story, category: "street" })).post.id;
    await admin.post(`/api/admin/feed/posts/${id}/approve`);

    let p = json(await reader.post(`/api/feed/posts/${id}/react`, { kind: "support", on: true })).post;
    expect(p.reactions.support).toBe(1);
    expect(p.mine).toEqual(["support"]);
    await reader.post(`/api/feed/posts/${id}/react`, { kind: "support", on: true }); // twice counts once
    p = json(await reader.post(`/api/feed/posts/${id}/react`, { kind: "brave", on: true })).post;
    expect(p.reactions).toEqual({ support: 1, metoo: 0, brave: 1 });
    p = json(await reader.post(`/api/feed/posts/${id}/react`, { kind: "support", on: false })).post;
    expect(p.reactions.support).toBe(0);

    expect((await reader.post(`/api/feed/posts/${id}/comments`, { body: "You were brave. You are not alone." })).statusCode).toBe(201);
    expect(json(await reader.post(`/api/feed/posts/${id}/comments`, { body: "call 01712345678" })).error).toBe("feed_personal_info");
    await writer.post(`/api/feed/posts/${id}/comments`, { body: "Thank you all" });
    const view = json(await reader.get(`/api/feed/posts/${id}`));
    expect(view.post.comments).toBe(2);
    expect(view.comments.map((c: { body: string; own: boolean; byAuthor: boolean }) => [c.body, c.own, c.byAuthor])).toEqual([
      ["You were brave. You are not alone.", true, false],
      ["Thank you all", false, true],
    ]);
    // only her own comment can be deleted by her
    expect((await reader.post(`/api/feed/comments/${view.comments[1].id}/delete`)).statusCode).toBe(404);
    expect((await reader.post(`/api/feed/comments/${view.comments[0].id}/delete`)).statusCode).toBe(200);
    expect((await reader.get(`/api/feed/posts/not-a-uuid`)).statusCode).toBe(404);
  });

  it("three reports hide a comment or a post until the admin restores or removes it", async () => {
    const writer = await registerUser(env.app, "01711600031", "W");
    const id = json(await writer.post("/api/feed/posts", story)).post.id;
    await admin.post(`/api/admin/feed/posts/${id}/approve`);
    const troll = await registerUser(env.app, "01711600032", "T");
    const cid = json(await troll.post(`/api/feed/posts/${id}/comments`, { body: "Why were you on the bus at night?" })).comment.id;

    const people = [];
    for (let i = 3; i <= 6; i++) people.push(await registerUser(env.app, `0171160003${i}`, `R${i}`));
    // the same person twice counts once; the writer can't report herself
    await people[0]!.post("/api/feed/report", { commentId: cid });
    await people[0]!.post("/api/feed/report", { commentId: cid });
    await troll.post("/api/feed/report", { commentId: cid });
    expect(json(await writer.get(`/api/feed/posts/${id}`)).comments).toHaveLength(1);
    await people[1]!.post("/api/feed/report", { commentId: cid });
    await people[2]!.post("/api/feed/report", { commentId: cid });
    expect(json(await writer.get(`/api/feed/posts/${id}`)).comments).toHaveLength(0);

    const queue = json(await admin.get("/api/admin/feed")).feed;
    expect(queue.hiddenComments.find((c: { id: string }) => c.id === cid)).toMatchObject({ reports: 3 });
    expect((await admin.post(`/api/admin/feed/comments/${cid}/remove`)).statusCode).toBe(200);

    for (const p of people.slice(0, 3)) await p.post("/api/feed/report", { postId: id });
    expect(json(await troll.get("/api/feed")).posts.some((p: { id: string }) => p.id === id)).toBe(false);
    expect(json(await writer.get("/api/feed/mine")).posts[0]).toMatchObject({ id, status: "hidden" });
    expect((await admin.post(`/api/admin/feed/posts/${id}/restore`)).statusCode).toBe(200);
    expect(json(await troll.get("/api/feed")).posts.some((p: { id: string }) => p.id === id)).toBe(true);
  });

  it("a turned-down post shows her why; she can delete her own; limits stop flooding", async () => {
    const writer = await registerUser(env.app, "01711600041", "W2");
    const id = json(await writer.post("/api/feed/posts", story)).post.id;
    expect((await admin.post(`/api/admin/feed/posts/${id}/reject`, { reason: "face" })).statusCode).toBe(200);
    expect(json(await writer.get("/api/feed/mine")).posts[0]).toMatchObject({ status: "rejected", rejectReason: "face" });
    expect((await writer.post(`/api/feed/posts/${id}/delete`)).statusCode).toBe(200);
    expect(json(await writer.get("/api/feed/mine")).posts).toEqual([]);

    for (let i = 0; i < 3; i++) expect((await writer.post("/api/feed/posts", story)).statusCode).toBe(201);
    expect(json(await writer.post("/api/feed/posts", story)).error).toBe("feed_too_many_pending");
  });
});
