import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import path from "node:path";

process.env.DATABASE_PATH = ":memory:";

let server: http.Server;
let base = "";
const diterima: { url?: string; headers: http.IncomingHttpHeaders; body: string }[] = [];

before(async () => {
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      diterima.push({ url: req.url, headers: req.headers, body });
      if (req.url === "/pindah") return res.writeHead(307, { location: "/tujuan" }).end();
      res.writeHead(req.url === "/rusak" ? 500 : 204).end();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

after(() => {
  server.closeAllConnections();
  server.close();
});

test("webhook: payload + tanda tangan nyampe; redirect, error, dan alamat terlarang dijadwal ulang", async () => {
  const { db } = await import("./db");
  const { users, pages, webhooks, webhookQueue } = await import("./db/schema");
  const { enqueueWebhookEvent, processWebhookQueue } = await import("./webhooks");
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  await db.insert(users).values({ username: "u", passwordHash: "x" });
  await db.insert(pages).values({ userId: 1, slug: "a" });
  const tujuan = [`${base}/ok`, `${base}/pindah`, `${base}/rusak`, "http://169.254.169.254/latest"];
  for (const [i, targetUrl] of tujuan.entries()) {
    await db.insert(webhooks).values({ userId: 1, pageId: 1, eventType: "subscriber.new", targetUrl, secret: "rahasia" });
    await enqueueWebhookEvent(i + 1, { halo: "dunia é" });
  }

  await processWebhookQueue();
  const hasil = await db.select().from(webhookQueue);
  assert.deepEqual(hasil.map((r) => [r.status, r.attempts]), [["sent", 0], ["pending", 1], ["pending", 1], ["pending", 1]]);
  assert.deepEqual(diterima.map((d) => d.url), ["/ok", "/pindah", "/rusak"], "redirect gak diikutin");
  assert.equal(diterima[0].body, '{"halo":"dunia é"}');
  assert.equal(diterima[0].headers["content-type"], "application/json");
  assert.equal(
    diterima[0].headers["x-kitablink-signature"],
    crypto.createHmac("sha256", "rahasia").update(diterima[0].body).digest("hex"),
  );
});
