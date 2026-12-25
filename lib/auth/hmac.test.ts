import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.SECRET_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "hmac-")), ".secret");

test("tanda tangan satu jenis cookie gak berlaku buat jenis lain", async () => {
  const { sign, verify } = await import("./hmac");
  const purposes = ["session", "pending-2fa", "page-access", "totp-enroll"] as const;
  const payload = "1.9999999999999";
  for (const from of purposes) {
    for (const to of purposes) {
      assert.equal(verify(to, payload, sign(from, payload)), from === to, `${from} -> ${to}`);
    }
  }
});
