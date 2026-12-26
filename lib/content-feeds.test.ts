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
let isi = "";

before(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/pindah") return res.writeHead(302, { location: "/utf8" }).end();
    // Semua feed di sini sekalian cuma ngelayanin klien yang minta RSS.
    if (!req.headers.accept?.includes("application/rss+xml")) return res.writeHead(406).end();
    const feed = FEED[req.url ?? ""];
    if (req.url === "/isi") return res.writeHead(200, { "content-type": "application/rss+xml" }).end(isi);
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

const rss = (deskripsi: string) =>
  `<rss version="2.0"><channel><title>F</title><item><title>t</title><link>https://a.test/</link><description><![CDATA[${deskripsi}]]></description></item></channel></rss>`;

test("feed yang isinya pola jahat gak bikin prosesnya beku", async () => {
  const { validateFeedUrl } = await import("./content-feeds");
  for (const pola of ["<", "<p", "a<br", "</", "<!--", "< ", "<p>\n", "x<p>"]) {
    isi = rss(pola.repeat(1_000_000 / pola.length)); // 1 MB. Dulu 100 KB aja udah belasan detik.
    const mulai = Date.now();
    assert.equal((await validateFeedUrl(`${base}/isi`)).ok, true);
    assert.ok(Date.now() - mulai < 3000, `${JSON.stringify(pola)}: ${Date.now() - mulai} ms`);
  }
});

test("deskripsi item: tag HTML-nya kebuang, tulisannya utuh", async () => {
  const { feedParser } = await import("./content-feeds");
  const cuplikan = async (html: string) => (await feedParser.parseString(rss(html))).items[0].contentSnippet;
  assert.equal(await cuplikan("<p>Halo <b>dunia</b></p><p>baris dua<br/>tiga</p>"), "Halo dunia\nbaris dua\ntiga");
  // Baris kosongnya keliatan di kartu (whitespace-pre-line), jadi gak boleh nambah dari tag-nya.
  assert.equal(await cuplikan("<h2>Judul</h2>\n<p>Isi</p>\n\n  <div><ul><li>a</li><li>b</li></ul></div>"), "Judul\nIsi\na\nb");
  assert.equal(await cuplikan("teks polos\n\ndua paragraf"), "teks polos\n\ndua paragraf");
  assert.equal(await cuplikan("5 < 6 dan 7 > 3, &lt;3 &amp; teman"), "5 < 6 dan 7 > 3, <3 & teman");
  assert.equal(await cuplikan('<img src="x.jpg" alt="a">Judul <a href="https://a.test/?a=1&b=2">tautan</a>.'), "Judul tautan.");
  assert.equal(await cuplikan(`<img src="data:image/png;base64,${"A".repeat(300_000)}">sesudah gambar besar`), "sesudah gambar besar");
  assert.equal(await cuplikan("satu<pre>dua</pre>tiga<picture><img src='x'></picture>empat"), "satu\ndua\ntiga\nempat");
  assert.equal(await cuplikan("<b>kalau</b> x<y lanjut aja"), "kalau x<y lanjut aja");
  assert.equal(await cuplikan("polos"), "polos");
});
