import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";

process.env.DATABASE_PATH = ":memory:";

let server: http.Server;
let base = "";
const dipanggil: string[] = [];

before(async () => {
  server = http.createServer((req, res) => {
    dipanggil.push(`${req.method} ${req.url}`);
    if (req.url === "/tanpa-head" && req.method === "HEAD") return res.writeHead(405).end();
    if (req.url === "/ke-metadata") return res.writeHead(302, { location: "http://169.254.169.254/latest" }).end();
    if (req.url === "/item") {
      res.writeHead(200, { "content-type": "application/rss+xml" });
      const item = (judul: string, link: string) => `<item><title>${judul}</title><guid>${judul}</guid>${link}</item>`;
      return res.end(
        `<rss version="2.0"><channel><title>F</title>${[
          item("sah", "<link>https://contoh.test/a</link>"),
          item("relatif", "<link>/b</link>"),
          item("metadata", "<link>http://169.254.169.254/latest</link>"),
          item("js", "<link>javascript:alert(1)</link>"),
          item("kosong", ""),
        ].join("")}</channel></rss>`,
      );
    }
    res.writeHead(req.url === "/hilang" ? 404 : 200).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

after(() => {
  server.closeAllConnections();
  server.close();
});

async function siapkan() {
  const { db } = await import("./db");
  const schema = await import("./db/schema");
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  await db.insert(schema.users).values({ username: "u", passwordHash: "x" }).onConflictDoNothing();
  const [page] = await db.insert(schema.pages).values({ userId: 1, slug: `p${Date.now()}` }).returning();
  return { db, page, ...schema };
}

test("cek link mati: yang sehat ok, yang 404 gagal, alamat metadata gak pernah dihubungi", async () => {
  const { db, page, links } = await siapkan();
  const { checkDeadLinks } = await import("./dead-links");
  const url = [`${base}/hidup`, `${base}/tanpa-head`, `${base}/hilang`, `${base}/ke-metadata`, "http://169.254.169.254/latest"];
  await db.insert(links).values(url.map((u) => ({ pageId: page.id, title: u, url: u })));

  const mulai = Date.now();
  await checkDeadLinks();
  assert.ok(Date.now() - mulai < 5000, "alamat terlarang harus ditolak langsung, bukan nunggu timeout");
  assert.deepEqual((await db.select().from(links)).map((l) => l.consecutiveFailures), [0, 0, 1, 1, 1]);
  assert.deepEqual(dipanggil, ["HEAD /hidup", "HEAD /tanpa-head", "GET /tanpa-head", "HEAD /hilang", "HEAD /ke-metadata"]);
  await db.delete(links);
});

test("item feed: link relatif diselesaiin, alamat terlarang / skema lain / tanpa link dilewat", async () => {
  const { db, page, links, linkGroups, contentFeeds } = await siapkan();
  const { processContentFeeds } = await import("./content-feeds");
  const [group] = await db.insert(linkGroups).values({ pageId: page.id, name: "G" }).returning();
  await db.insert(contentFeeds).values({ pageId: page.id, groupId: group.id, feedUrl: `${base}/item`, lastItemGuid: "lama" });
  await processContentFeeds();
  const hasil = (await db.select().from(links)).map((l) => [l.title, l.url]).sort();
  assert.deepEqual(hasil, [["relatif", `${base}/b`], ["sah", "https://contoh.test/a"]]);
});
