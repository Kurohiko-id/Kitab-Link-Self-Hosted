import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Nilai dari file theme/backup orang lain. Env di-set sebelum import (storage.ts baca saat load).
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "import-safety-"));
process.env.UPLOAD_PATH = path.join(dir, "uploads");

test("parseThemeTokens membuang path yang bukan hasil upload", async () => {
  const { parseThemeTokens, getCustomFontFaceCSS } = await import("./theme");
  for (const bad of ["x)}</style><script>1</script>", "../.secret", "theme-fonts/../../x.ttf", "https://x.test/a.ttf", 5, {}]) {
    const tokens = parseThemeTokens(JSON.stringify({ fontFamily: "custom", customFontUrl: bad, backgroundImage: bad }));
    assert.equal(tokens.customFontUrl, null);
    assert.equal(tokens.backgroundImage, null);
    assert.equal(getCustomFontFaceCSS(tokens), null);
  }
  const font = "theme-fonts/3f0e8a52-1c1b-4d53-9d0e-8a8f3c0f7a11.woff2";
  const ok = parseThemeTokens(JSON.stringify({ fontFamily: "custom", customFontUrl: font }));
  assert.equal(ok.customFontUrl, font);
  assert.ok(getCustomFontFaceCSS(ok)?.includes(font));
});

test("escapeStyleTag: gak bisa nutup <style>, CSS biasa utuh", async () => {
  const { escapeStyleTag } = await import("./profile");
  assert.ok(!/<\/style/i.test(escapeStyleTag("a{}</STYLE ><script>1</script>")));
  const css = "@media (width < 600px) { a > b { color: red } }";
  assert.equal(escapeStyleTag(css), css);
});

test("deleteImage gak bisa keluar dari folder upload", async () => {
  const { deleteImage, resolveUploadPath, saveImage } = await import("./images/storage");
  const outside = path.join(dir, "kitab-link.db");
  fs.writeFileSync(outside, "x");
  const saved = await saveImage(Buffer.from("x"), "a");

  await deleteImage("../kitab-link.db");
  await deleteImage("a/../../kitab-link.db");
  assert.ok(fs.existsSync(outside));
  assert.throws(() => resolveUploadPath("../kitab-link.db"));
  assert.throws(() => resolveUploadPath("."));

  await deleteImage(saved);
  assert.equal(fs.existsSync(path.join(dir, "uploads", saved)), false);
});
