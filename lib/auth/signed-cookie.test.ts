import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Master secret di-load dari file SECRET_PATH (lihat lib/auth/master-secret.ts). Set ke file
// temp SEBELUM import modul yang manggil sign(), sama pola kayak hmac.test.ts.
process.env.SECRET_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "signed-cookie-")), ".secret");

test("round-trip: token sah + belum kadaluwarsa -> balikin { id, version } utuh buat dicek pemanggil", async () => {
  const { buildSignedToken, readSignedToken } = await import("./signed-cookie");
  const future = Date.now() + 60_000;
  assert.deepEqual(readSignedToken("session", buildSignedToken("session", 7, 3, future)), { id: 7, version: 3 });
  assert.deepEqual(readSignedToken("page-access", buildSignedToken("page-access", 42, 0, future)), { id: 42, version: 0 });
});

test("tanda tangan purpose lain ditolak (cookie page gak bisa dipindah jadi session)", async () => {
  const { buildSignedToken, readSignedToken } = await import("./signed-cookie");
  const token = buildSignedToken("page-access", 1, 0, Date.now() + 60_000);
  assert.equal(readSignedToken("session", token), null);
});

test("kadaluwarsa -> null", async () => {
  const { buildSignedToken, readSignedToken } = await import("./signed-cookie");
  const token = buildSignedToken("session", 1, 0, Date.now() - 1);
  assert.equal(readSignedToken("session", token), null);
});

test("tanda tangan dirusak / format lama 3-ruas / sampah -> null", async () => {
  const { buildSignedToken, readSignedToken } = await import("./signed-cookie");
  const token = buildSignedToken("session", 1, 0, Date.now() + 60_000);
  // sig diutak-atik. Huruf terakhirnya bisa aja emang udah "0", jadi jangan selalu diganti "0".
  assert.equal(readSignedToken("session", token.slice(0, -1) + (token.endsWith("0") ? "1" : "0")), null);
  assert.equal(readSignedToken("session", "1.9999999999999.deadbeef"), null); // format lama (userId.expires.sig)
  assert.equal(readSignedToken("session", ""), null);
  assert.equal(readSignedToken("session", "a.b.c.d"), null);
  assert.equal(readSignedToken("session", `${token}.ekor`), null); // token sah + ekor
});

test("version beda tetap lolos parse (perbandingan ke DB urusan pemanggil)", async () => {
  const { buildSignedToken, readSignedToken } = await import("./signed-cookie");
  // Cookie versi 2 masih valid secara tanda tangan; getSession/hasPageAccess yang nolak kalau
  // DB udah di versi lain. Di sini cukup pastikan version-nya kebaca apa adanya.
  assert.equal(readSignedToken("session", buildSignedToken("session", 5, 2, Date.now() + 60_000))?.version, 2);
});
