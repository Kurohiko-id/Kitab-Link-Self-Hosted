import { test, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns";
import http from "node:http";
import { brotliCompressSync, deflateSync, gzipSync } from "node:zlib";
import { fetchCapped, ResponseTooLargeError } from "./fetch-capped";

// /banjir ngalirin 64 KB terus-terusan (meniru feed/host jahat tanpa ujung). `terkirim` ngitung byte
// yang beneran ke-tulis, buat mastiin unduhannya berhenti, bukan cuma hasilnya yang ditolak.
let server: http.Server;
let base = "";
let terkirim = 0;
let diterima = "";
let halaman = "";

const JALUR: Record<string, (req: http.IncomingMessage, res: http.ServerResponse) => void> = {
  "/kecil": (_req, res) => res.writeHead(200, { "content-type": "text/plain" }).end("hello dunia"),
  "/og": (_req, res) => res.writeHead(200, { "content-type": "text/html" }).end(halaman),
  "/gambar.png": (_req, res) => res.writeHead(200, { "content-type": "image/png" }).end("isi gambar"),
  "/404": (_req, res) => res.writeHead(404).end("x".repeat(100_000)),
  "/gzip": (_req, res) => res.writeHead(200, { "content-encoding": "gzip" }).end(gzipSync("isi gzip")),
  "/br": (_req, res) => res.writeHead(200, { "content-encoding": "br" }).end(brotliCompressSync("isi br")),
  "/bom": (_req, res) => res.writeHead(200, { "content-encoding": "gzip" }).end(gzipSync(Buffer.alloc(50_000_000))),
  "/GZIP": (_req, res) => res.writeHead(200, { "content-encoding": "GZIP" }).end(gzipSync("isi GZIP")),
  "/x-gzip": (_req, res) => res.writeHead(200, { "content-encoding": "x-gzip" }).end(gzipSync("isi x-gzip")),
  "/deflate": (_req, res) => res.writeHead(200, { "content-encoding": "deflate" }).end(deflateSync("isi deflate")),
  "/dobel": (_req, res) => res.writeHead(200, { "content-encoding": "gzip, gzip" }).end(gzipSync(gzipSync("isi dobel"))),
  "/campur": (_req, res) => res.writeHead(200, { "content-encoding": "gzip, br" }).end(brotliCompressSync(gzipSync("isi campur"))),
  "/ganti-protokol": (_req, res) => void res.socket!.write("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: x\r\n\r\n"),
  "/tumpuk": (_req, res) => res.writeHead(200, { "content-encoding": Array(500).fill("gzip").join() }).end("x"),
  "/caf%C3%A9": (_req, res) => res.writeHead(200).end("isi café"),
  // Location berisi UTF-8 mentah, bukan %C3%A9.
  "/ke-utf8": (_req, res) => res.writeHead(302, { location: Buffer.from("/café").toString("latin1") }).end(),
  "/putus": (_req, res) => {
    res.socket!.write("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\nsetengah"); // sisanya gak pernah datang
  },
  "/pindah": (_req, res) => res.writeHead(302, { location: "/kecil" }).end(),
  "/muter": (_req, res) => res.writeHead(302, { location: "/muter" }).end(),
  "/ke-metadata": (_req, res) => res.writeHead(302, { location: "http://169.254.169.254/latest" }).end(),
  "/ke-file": (_req, res) => res.writeHead(302, { location: "file:///etc/passwd" }).end(),
  "/terima": (req, res) => {
    req.on("data", (d) => (diterima += d));
    req.on("end", () => res.writeHead(204).end());
  },
};

before(async () => {
  server = http.createServer((req, res) => {
    const sisa = /^\/loncat\/(\d+)$/.exec(req.url ?? "")?.[1];
    if (sisa) return res.writeHead(302, { location: sisa === "1" ? "/kecil" : `/loncat/${Number(sisa) - 1}` }).end();
    const jalur = JALUR[req.url ?? ""];
    if (jalur) return jalur(req, res);
    res.writeHead(200, { "content-type": "text/html" }); // og-image cuma mau baca text/html
    const blok = Buffer.alloc(64 * 1024, 97);
    let henti = false;
    res.on("close", () => (henti = true));
    const pump = () => {
      while (!henti) {
        terkirim += blok.length;
        if (!res.write(blok)) {
          res.once("drain", pump);
          return;
        }
      }
    };
    pump();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

after(() => {
  server.closeAllConnections();
  server.close();
});

const isi = async (jalur: string) => (await fetchCapped(base + jalur, { maxBytes: 1024 })).buffer.toString();

test("body kebaca utuh, termasuk yang dikompresi dan lewat redirect", async () => {
  const res = await fetchCapped(`${base}/kecil`, { maxBytes: 1024 });
  assert.deepEqual([res.ok, res.status, res.contentType], [true, 200, "text/plain"]);
  assert.equal(await isi("/kecil"), "hello dunia");
  assert.equal(await isi("/gzip"), "isi gzip");
  assert.equal(await isi("/br"), "isi br");
  assert.equal(await isi("/pindah"), "hello dunia");
});

test("situs yang jawabannya gak rapi tetep kebaca, sama kayak fetch() biasa", async () => {
  assert.equal(await isi("/GZIP"), "isi GZIP");
  assert.equal(await isi("/x-gzip"), "isi x-gzip");
  assert.equal(await isi("/deflate"), "isi deflate");
  assert.equal(await isi("/dobel"), "isi dobel");
  assert.equal(await isi("/campur"), "isi campur");
  assert.equal(await isi("/ke-utf8"), "isi café");
  assert.equal(await isi("/loncat/20"), "hello dunia");
  await assert.rejects(isi("/loncat/21"), /redirect/);
  await assert.rejects(isi("/tumpuk"), /kompresi/);
});

test("waktu habis di tengah isi: gagal, bukan sukses dengan isi kepotong", async () => {
  await assert.rejects(fetchCapped(`${base}/putus`, { maxBytes: 1024, timeoutMs: 300 }), { name: "TimeoutError" });
});

test("jawaban 101: langsung gagal, bukan ngegantung selamanya (cron-nya jalan satu-satu)", async () => {
  const kelamaan = new Promise((r) => setTimeout(r, 1500, "gantung"));
  await assert.rejects(Promise.race([fetchCapped(`${base}/ganti-protokol`, { maxBytes: 0, timeoutMs: 500 }), kelamaan]));
});

test("status bukan 2xx: buffer kosong, gak dilempar", async () => {
  const res = await fetchCapped(`${base}/404`, { maxBytes: 1024 });
  assert.deepEqual([res.ok, res.status, res.buffer.length], [false, 404, 0]);
});

test("stream tak berujung & bom gzip berhenti di batas, bukan diunduh habis", async () => {
  terkirim = 0;
  const mulai = Date.now();
  await assert.rejects(fetchCapped(`${base}/banjir`, { maxBytes: 256 * 1024, timeoutMs: 15_000 }), ResponseTooLargeError);
  await assert.rejects(fetchCapped(`${base}/bom`, { maxBytes: 256 * 1024 }), ResponseTooLargeError);
  assert.ok(Date.now() - mulai < 5000);

  const setelah = terkirim;
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(terkirim - setelah <= 64 * 1024, `server masih ngirim sesudah ditolak: +${terkirim - setelah}`);
  assert.ok(terkirim < 6 * 1024 * 1024, `terkirim kebanyakan: ${terkirim}`);
});

test("maxBytes 0: cuma ngambil status, isinya gak diunduh", async () => {
  terkirim = 0;
  assert.equal((await fetchCapped(`${base}/banjir`, { maxBytes: 0 })).status, 200);
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(terkirim < 6 * 1024 * 1024, `kebablasan: ${terkirim}`);
});

test("timeout ngebatalin unduhan yang gak selesai-selesai", async () => {
  const mulai = Date.now();
  await assert.rejects(fetchCapped(`${base}/banjir`, { maxBytes: Infinity, timeoutMs: 400 }));
  assert.ok(Date.now() - mulai < 3000);
});

test("redirect ke alamat terlarang, skema lain, atau yang muter terus ditolak", async () => {
  await assert.rejects(isi("/ke-metadata"), /tidak diizinkan/);
  await assert.rejects(isi("/ke-file"), /Skema/);
  await assert.rejects(isi("/muter"), /redirect/);
  await assert.rejects(fetchCapped(`${base}/pindah`, { maxBytes: 0, maxRedirects: 0 }), /redirect/);
});

test("nama host yang DNS-nya nunjuk ke alamat terlarang ditolak pas nyambung", async () => {
  const jawab = [{ address: "169.254.169.254", family: 4 }];
  const palsu = mock.method(dns, "lookup", (_host: string, o: dns.LookupOptions, cb: (...a: unknown[]) => void) =>
    o.all ? cb(null, jawab) : cb(null, jawab[0].address, 4),
  );
  try {
    await assert.rejects(fetchCapped("http://rebind.test/", { maxBytes: 1024 }), /tidak diizinkan/);
    assert.equal(palsu.mock.callCount(), 1);
  } finally {
    palsu.mock.restore();
  }
});

test("POST ngirim body-nya", async () => {
  diterima = "";
  const res = await fetchCapped(`${base}/terima`, { method: "POST", body: '{"a":"é"}', maxBytes: 0 });
  assert.deepEqual([res.status, diterima], [204, '{"a":"é"}']);
});

test("og:image dari halaman tak berujung -> null, unduhan berhenti di batas", async () => {
  const { fetchOgImageBuffer } = await import("./images/og-image");
  terkirim = 0;
  assert.equal(await fetchOgImageBuffer(`${base}/banjir`), null);
  assert.ok(terkirim < 10 * 1024 * 1024, `kebablasan: ${terkirim}`);
});

test("og:image kebaca dari bentuk tag yang umum, halaman berisi pola jahat gak bikin prosesnya beku", async () => {
  const { fetchOgImageBuffer } = await import("./images/og-image");
  const cari = async (html: string) => {
    halaman = html;
    return (await fetchOgImageBuffer(`${base}/og`))?.toString();
  };
  const lain = '<meta charset="utf-8"><meta property="og:title" content="a > b"><meta name="x" content="y">';
  for (const tag of [
    '<meta property="og:image" content="/gambar.png">',
    "<META data-rh='true' content='/gambar.png' property='og:image'/>",
    '<meta\n  property="og:image"\n  content="/gambar.png"\n>',
    '<meta content="/gambar.png"property="og:image">',
    '<meta property="og:image" data-content="/lain.png" content="/gambar.png">',
    '<meta/property="og:image"/content="/gambar.png">',
    '<meta data-property="og:image" content="/lain.png"><meta property="og:image" content="/gambar.png">',
  ]) {
    assert.equal(await cari(`<html><head>${lain}${tag}</head></html>`), "isi gambar", tag);
  }
  assert.equal(await cari(`${lain}<meta property="og:image:width" content="/gambar.png">`), undefined);

  for (const pola of ["<meta ", '<meta property="og:image" ', "<meta content='", "<"]) {
    const mulai = Date.now();
    assert.equal(await cari(pola.repeat(1_000_000 / pola.length)), undefined);
    assert.ok(Date.now() - mulai < 3000, `${pola}: ${Date.now() - mulai} ms`);
  }
});
