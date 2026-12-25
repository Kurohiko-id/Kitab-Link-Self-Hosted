import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { fetchCapped, ResponseTooLargeError } from "./fetch-capped";

// Server lokal: /kecil balas 11 byte; /404 balas 404; /banjir ngalirin 64 KB terus-terusan
// (meniru feed/host jahat tanpa ujung). `terkirim` ngitung byte yang beneran ke-tulis supaya
// kita bisa buktiin abort menghentikan unduhan, bukan cuma menolak hasilnya.
let server: http.Server;
let base = "";
let terkirim = 0;

before(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/kecil") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("hello dunia");
      return;
    }
    if (req.url === "/404") {
      res.writeHead(404);
      res.end("x".repeat(100000));
      return;
    }
    // /banjir: alirin 64 KB tanpa henti (lanjut saat "drain") sampai klien menutup koneksi.
    res.writeHead(200, { "content-type": "text/html" }); // og-image cuma mau baca text/html
    const blok = Buffer.alloc(64 * 1024, 97);
    let henti = false;
    res.on("close", () => (henti = true));
    const pump = () => {
      while (!henti) {
        terkirim += blok.length;
        if (!res.write(blok)) {
          res.once("drain", pump); // backpressure: lanjut pas buffer kosong lagi
          return;
        }
      }
    };
    pump();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

after(() => server.close());

test("fetchCapped: body kecil kebaca utuh", async () => {
  const { res, buffer } = await fetchCapped(`${base}/kecil`, { maxBytes: 1024 });
  assert.equal(res.ok, true);
  assert.equal(buffer.toString(), "hello dunia");
});

test("fetchCapped: respons !ok balikin buffer kosong, gak baca body", async () => {
  const { res, buffer } = await fetchCapped(`${base}/404`, { maxBytes: 1024 });
  assert.equal(res.ok, false);
  assert.equal(buffer.length, 0);
});

test("fetchCapped: stream tak berujung dibatalkan di batas, bukan diunduh habis", async () => {
  const MAKS = 256 * 1024;
  terkirim = 0;
  const t0 = Date.now();
  await assert.rejects(fetchCapped(`${base}/banjir`, { maxBytes: MAKS, timeoutMs: 15000 }), ResponseTooLargeError);
  const durasi = Date.now() - t0;

  // Harus berhenti cepat (bukan nunggu timeout 15 dtk) -> abort beneran jalan.
  assert.ok(durasi < 5000, `terlalu lama: ${durasi}ms`);

  // Server berhenti ngirim tak lama setelah abort: beri jeda, lalu pastikan totalnya
  // gak terus naik tanpa batas (ketat: masih di orde batas, bukan ratusan MB).
  const setelahAbort = terkirim;
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(terkirim - setelahAbort <= 64 * 1024, `server masih ngirim setelah abort: +${terkirim - setelahAbort}`);
  assert.ok(terkirim < MAKS + 5 * 1024 * 1024, `terkirim kebanyakan sebelum abort: ${terkirim}`);
});

test("og:image & cek live YouTube: halaman tak berujung -> null, unduhan berhenti di batas", async () => {
  const { fetchOgImageBuffer } = await import("./images/og-image");
  const { checkYoutubeLive } = await import("./youtube-live");
  for (const unduh of [() => fetchOgImageBuffer(`${base}/banjir`), () => checkYoutubeLive(`${base}/live`)]) {
    terkirim = 0;
    assert.equal(await unduh(), null);
    assert.ok(terkirim < 10 * 1024 * 1024, `kebablasan: ${terkirim}`);
  }
});

test("fetchCapped: timeout membatalkan request yang menggantung", async () => {
  // /banjir gak pernah selesai; timeout kecil harus melempar (AbortError), bukan menggantung.
  await assert.rejects(fetchCapped(`${base}/banjir`, { maxBytes: 999 * 1024 * 1024, timeoutMs: 400 }));
});
