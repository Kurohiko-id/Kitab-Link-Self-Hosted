import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

// Sama kayak hmac.test.ts: set SECRET_PATH ke file temp SEBELUM import modul yang manggil sign().
process.env.SECRET_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "body-guard-")), ".secret");

const MB = 1024 * 1024;
let server: http.Server;
let port = 0;
let diterusin = 0; // request yang nyampe ke handler (= bakal dibuffer Next)
let token: (purpose: "session" | "page-access", expires: number) => string;

before(async () => {
  const { installBodyGuard } = await import("./body-guard");
  const { buildSignedToken } = await import("./auth/signed-cookie");
  token = (purpose, expires) => buildSignedToken(purpose, 1, 0, expires);
  installBodyGuard();
  // Handler nunggu body selesai baru jawab jumlah byte-nya, kayak Next pas ada proxy.ts.
  server = http.createServer((req, res) => {
    diterusin++;
    if (req.url === "/alamat") return res.end(String(req.headers["x-forwarded-for"]));
    let n = 0;
    req.on("data", (d) => (n += d.length));
    req.on("error", () => {});
    req.on("end", () => res.end(String(n)));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as { port: number }).port;
});

after(() => {
  server.closeAllConnections();
  server.close();
});

// selesai=false: body sengaja digantung (kayak serangannya), jawabannya harus tetep dateng.
function post(headers: http.OutgoingHttpHeaders, body: Buffer, selesai = true) {
  return new Promise<{ status?: number; teks: string; pindah?: unknown }>((ok, no) => {
    const req = http.request({ port, host: "127.0.0.1", method: "POST", agent: false, headers }, (res) => {
      let teks = "";
      res.on("data", (d) => (teks += d));
      res.on("end", () => {
        const pindah = res.headers["x-action-redirect"];
        ok({ status: res.statusCode, teks, ...(pindah && { pindah }) });
        req.destroy();
      });
    });
    req.on("error", no);
    req.write(body);
    if (selesai) req.end();
  });
}

test("tanpa login: body gede ditolak dari header-nya, sebelum bodynya dikirim & sebelum nyampe Next", async () => {
  diterusin = 0;
  const { status, pindah } = await post({ "content-length": 19 * MB }, Buffer.alloc(10), false);
  assert.equal(status, 413);
  assert.equal(pindah, "/login;push"); // sesi habis pas nyimpen gambar: pindah ke login, bukan macet
  assert.equal(diterusin, 0);
});

test("cookie sesi sah: upload gede lewat utuh", async () => {
  const cookie = `lain=1; kitab_session=${token("session", Date.now() + 60_000)}`;
  assert.deepEqual(await post({ cookie, "content-length": MB }, Buffer.alloc(MB)), { status: 200, teks: String(MB) });
  assert.deepEqual(await post({ cookie, "transfer-encoding": "chunked" }, Buffer.alloc(MB)), { status: 200, teks: String(MB) });
});

test("cookie sesi kadaluwarsa / purpose lain / ngarang tetep dianggap belum login", async () => {
  for (const nilai of [token("session", Date.now() - 1), token("page-access", Date.now() + 60_000), "1.0.9999999999999.ab", "%"]) {
    const { status } = await post({ cookie: `kitab_session=${nilai}`, "content-length": MB }, Buffer.alloc(10), false);
    assert.equal(status, 413, nilai);
  }
});

test("form kecil tanpa login lewat, termasuk yang dikirim chunked sama proxy", async () => {
  assert.deepEqual(await post({ "content-length": 500 }, Buffer.alloc(500)), { status: 200, teks: "500" });
  assert.deepEqual(await post({ "transfer-encoding": "chunked" }, Buffer.alloc(500)), { status: 200, teks: "500" });
});

test("tanpa login, chunked: dijawab begitu lewat batas walau body gak pernah diselesaiin", async () => {
  const { status } = await post({ "transfer-encoding": "chunked" }, Buffer.alloc(100 * 1024), false);
  assert.equal(status, 413);
});

// Klien (atau proxy) yang masih ngirim pas ditolak: kalau koneksinya langsung diputus, dia dapet
// ECONNRESET dan 413-nya gak pernah kebaca. Balapan, makanya diulang.
test("413 selalu kebaca walau klien masih ngirim body", async () => {
  for (const ukuran of [{ "content-length": 5 * MB }, { "transfer-encoding": "chunked" }]) {
    for (let i = 0; i < 25; i++) {
      const { status } = await post(ukuran, Buffer.alloc(5 * MB));
      assert.equal(status, 413);
    }
  }
});

test("X-Forwarded-For cuma dipercaya dari proxy sendiri, bukan dari yang nyambung langsung", async () => {
  const kirim = async (asal: string | undefined) => {
    server.prependOnceListener("connection", (socket) => Object.defineProperty(socket, "remoteAddress", { value: asal }));
    const res = await new Promise<http.IncomingMessage>((ok) =>
      http.get({ port, host: "127.0.0.1", path: "/alamat", agent: false, headers: { "x-forwarded-for": "6.6.6.6" } }, ok),
    );
    let teks = "";
    for await (const d of res) teks += d;
    return teks;
  };
  for (const proxy of ["127.0.0.1", "::1", "172.18.0.3", "::ffff:172.18.0.3", "10.0.0.2", "100.64.1.1", "fd00::5"]) {
    assert.equal(await kirim(proxy), "6.6.6.6", proxy);
  }
  // undefined = koneksinya udah keburu diputus pengirimnya, alamatnya gak bisa dibaca lagi.
  for (const internet of ["203.0.113.5", "::ffff:203.0.113.5", "2001:db8::1", undefined]) {
    assert.equal(await kirim(internet), "undefined", internet); // Next yang ngisi dari alamat koneksinya
  }
});
