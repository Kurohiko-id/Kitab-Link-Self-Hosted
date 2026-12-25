import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

process.env.DATABASE_PATH = ":memory:";

const JUDUL = "Café déjà vu";
const xml = (enc: string) =>
  `<?xml version="1.0" encoding="${enc}"?><rss version="2.0"><channel><title>${JUDUL}</title></channel></rss>`;
const utf16be = (s: string) => Buffer.from(s, "utf16le").swap16();

const FEED: Record<string, { type: string; body: Buffer }> = {
  "/utf8": { type: "application/rss+xml", body: Buffer.from(xml("utf-8")) },
  "/utf8-bom": { type: "application/rss+xml", body: Buffer.from("\uFEFF" + xml("utf-8")) },
  "/latin1": { type: "application/rss+xml; charset=ISO-8859-1", body: Buffer.from(xml("ISO-8859-1"), "latin1") },
  "/latin1-kutip": { type: 'text/xml; charset="iso-8859-1"', body: Buffer.from(xml("ISO-8859-1"), "latin1") },
  "/utf16le": { type: "application/rss+xml; charset=utf-16le", body: Buffer.from(xml("utf-16"), "utf16le") },
  "/utf16le-tanpa-strip": { type: "application/rss+xml; charset=utf16le", body: Buffer.from(xml("utf-16"), "utf16le") },
  "/utf16be": { type: "application/rss+xml; charset=utf-16be", body: utf16be(xml("utf-16")) },
  "/utf16le-bom": { type: "application/rss+xml", body: Buffer.from("\uFEFF" + xml("utf-16"), "utf16le") },
  "/utf16be-bom": { type: "application/rss+xml", body: utf16be("\uFEFF" + xml("utf-16")) },
  "/charset-ngarang": { type: "application/rss+xml; charset=ngarang", body: Buffer.from(xml("utf-8")) },
};

let server: http.Server;
let base = "";

before(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/pindah") return res.writeHead(302, { location: "/utf8" }).end();
    // Semua feed di sini sekalian cuma ngelayanin klien yang minta RSS.
    if (!req.headers.accept?.includes("application/rss+xml")) return res.writeHead(406).end();
    const feed = FEED[req.url ?? ""];
    if (!feed) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": feed.type }).end(feed.body);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

after(() => {
  server.closeAllConnections();
  server.close();
});

test("judul feed kebaca benar di semua encoding, lewat redirect, dan di server yang mewajibkan Accept RSS", async () => {
  const { validateFeedUrl } = await import("./content-feeds");
  for (const jalur of [...Object.keys(FEED), "/pindah"]) {
    assert.deepEqual(await validateFeedUrl(base + jalur), { ok: true, title: JUDUL }, jalur);
  }
  assert.deepEqual(await validateFeedUrl(`${base}/gak-ada`), { ok: false });
});
