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

test("parseThemeTokens: nilai salah tipe atau raksasa jatuh ke default", async () => {
  const { parseThemeTokens, getTextureOverlayVars, DEFAULT_THEME } = await import("./theme");
  const parse = (t: unknown) => parseThemeTokens(JSON.stringify(t));
  for (const bad of [null, "#fff", 5, {}, [], [null], { length: 3 }]) {
    assert.deepEqual(parse({ backgroundColors: bad }).backgroundColors, DEFAULT_THEME.backgroundColors);
    assert.equal(parse({ textureColors: bad }).textureColors, undefined);
  }
  assert.doesNotThrow(() => getTextureOverlayVars(parse({ textureType: "particle", textureDirection: "zzz" })));
  assert.equal(parse({ buttonShadow: "constructor" }).buttonShadow, DEFAULT_THEME.buttonShadow);
  assert.equal(parse({ textureDensity: 1e9 }).textureDensity, 150);
  assert.equal(parse({ textureDensity: -5 }).textureDensity, undefined);
  assert.equal(parse({ backgroundColors: Array(50_000).fill("#fff") }), DEFAULT_THEME);

  const ok = { backgroundColors: ["#111", "#222"], textureColors: ["#333"], textureDirection: "down", textureDensity: 100, fontSize: "18px" };
  assert.deepEqual(parse(ok), { ...DEFAULT_THEME, ...ok });
});

test("parseBundle: satu gambar ditunjuk ribuan kali ditolak", async () => {
  const { parseBundle, MAX_BUNDLE_ASSETS } = await import("./theme-bundle");
  const imageButtons = Array(MAX_BUNDLE_ASSETS + 1).fill({ label: "x", asset: "a" });
  const assets = { a: { kind: "image", ext: "webp", b64: "AAAA" } };
  assert.deepEqual(parseBundle({ kitablink_theme: 2, tokens: {}, imageButtons, assets }), { error: "too_large" });
});

test("parseProfileData: field salah tipe jatuh ke default, yang benar utuh", async () => {
  const { parseProfileData, DEFAULT_PROFILE } = await import("./profile");
  for (const key of Object.keys(DEFAULT_PROFILE)) {
    for (const bad of [null, 5, {}, ["x", { y: 1 }], { length: 3 }]) {
      assert.deepEqual(parseProfileData(JSON.stringify({ [key]: bad })), DEFAULT_PROFILE, key);
    }
  }
  for (const bad of ["null", "5", "[]", '"x"', "{rusak"]) assert.deepEqual(parseProfileData(bad), DEFAULT_PROFILE);

  const ok = { bio: "halo", avatarPath: "a.webp", noIndex: true, watermarkEnabled: false };
  assert.deepEqual(parseProfileData(JSON.stringify(ok)), { ...DEFAULT_PROFILE, ...ok });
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
