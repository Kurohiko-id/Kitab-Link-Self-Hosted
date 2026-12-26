import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Nilai dari file theme/backup orang lain. Env di-set sebelum import (storage.ts baca saat load).
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "import-safety-"));
process.env.UPLOAD_PATH = path.join(dir, "uploads");
process.env.DATABASE_PATH = ":memory:";

test("parseThemeTokens membuang path yang bukan hasil upload", async () => {
  const { parseThemeTokens, getCustomFontFaceCSS } = await import("./theme");
  const avatar = "profile-avatars/3f0e8a52-1c1b-4d53-9d0e-8a8f3c0f7a11.webp"; // folder lain: nanti ikut kehapus
  for (const bad of [avatar, "x)}</style><script>1</script>", "../.secret", "theme-fonts/../../x.ttf", "https://x.test/a.ttf", 5, {}]) {
    const tokens = parseThemeTokens(JSON.stringify({ fontFamily: "custom", customFontUrl: bad, backgroundImage: bad }));
    assert.equal(tokens.customFontUrl, null);
    assert.equal(tokens.backgroundImage, null);
    assert.equal(getCustomFontFaceCSS(tokens), null);
  }
  const font = "theme-fonts/3f0e8a52-1c1b-4d53-9d0e-8a8f3c0f7a11.woff2";
  const ok = parseThemeTokens(JSON.stringify({ fontFamily: "custom", customFontUrl: font, backgroundImage: font }));
  assert.equal(ok.customFontUrl, font);
  assert.equal(ok.backgroundImage, null); // font bukan gambar latar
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

  const ok = { backgroundColors: ["#111", "#222"], textureColors: ["#333"], textureDirection: "down", textureDensity: 100 };
  assert.deepEqual(parse({ ...ok, fontSize: "18px" }), { ...DEFAULT_THEME, ...ok, fontSize: 18 });
  const liar = parse({ fontSize: 900, containerWidth: -1, asing: "x" });
  assert.deepEqual([liar.fontSize, liar.containerWidth, "asing" in liar], [32, 320, false]);
});

test("semua preset bawaan lolos parseThemeTokens tanpa berubah", async () => {
  const { parseThemeTokens, THEME_PRESETS } = await import("./theme");
  for (const { id, tokens } of THEME_PRESETS) {
    assert.deepEqual(JSON.parse(JSON.stringify(parseThemeTokens(JSON.stringify(tokens)))), tokens, id);
  }
});

test("warna CSS yang sah diterima, yang nyelipin deklarasi atau url() dianggap kosong", async () => {
  const { parseThemeTokens, DEFAULT_THEME } = await import("./theme");
  const warna = (c: unknown) => parseThemeTokens(JSON.stringify({ cardBackground: c })).cardBackground;
  for (const ok of [
    "", // kolom warna yang dikosongkan = tanpa warna, bukan warna bawaan
    "#fff",
    "#FFFFFF80",
    "white",
    "transparent",
    "rgba(255, 255, 255, 0.45)",
    "hsl(200 50% 50% / 20%)",
    "oklch(70% 0.1 200)",
    "var(--aksen)",
    "var(--aksen, rgb(1, 2, 3))",
    "color-mix(in srgb, var(--a) 50%, #00f)",
    "light-dark(#fff, rgb(0 0 0 / 50%))",
    "rgb(calc(1 + 2 * 3) min(9, 5) 0)",
  ]) {
    assert.equal(warna(ok), ok);
  }
  for (const salinan of [" #ff0000; ", "#ff0000 !important", "#ff0000 /* merah */", "/* a */ #ff0000 ! important;"]) {
    assert.equal(warna(salinan), "#ff0000", salinan);
  }
  for (const bad of [
    "red;position:fixed",
    "url(//evil.test/x)",
    "red), url(//evil.test/x",
    "rgb(url(x))",
    "var(--x, url(//evil.test/x))",
    "color-mix(in srgb, image-set(x) 50%, red)",
    "evilrgb(1,2,3)",
    "rgb(1,2,3))",
    "rgb((1,2,3)",
    "rgb(1,2,3), 0 0 0 9999px red",
    "rgb(1,2,3;position:fixed)",
    "rgb(1,2,3/*)", // komentar yang gak ditutup nelen semua gaya sesudahnya
    'var(--x, "a")',
    "#12",
    `rgb(${" ".repeat(60)}1,2,3)`, // lebih dari 64 karakter
  ]) {
    assert.equal(warna(bad), "", bad);
  }
  for (const bad of [5, null, undefined, {}, ["red"]]) assert.equal(warna(bad), DEFAULT_THEME.cardBackground);
});

test("daftar warna: semua yang bisa diketik di editor tetap sama sesudah disimpan berkali-kali", async () => {
  const { parseThemeTokens, getPageBackgroundStyle, DEFAULT_THEME } = await import("./theme");
  const { buildThemeTokensFromForm } = await import("./theme-form");
  const simpan = async (isi: Record<string, string>, tersimpan?: string) => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ backgroundType: "gradient", ...isi })) f.append(k, v);
    return JSON.stringify(await buildThemeTokensFromForm(parseThemeTokens(tersimpan), f));
  };
  for (const [ketik, gradient] of [
    ["#ff0000, #0000ff"],
    ["red,blue", "red, blue"],
    ["#ff0000 0%, #0000ff 60%"],
    ["rgb(34, 193, 195), rgb(253, 187, 45)"],
    ["rgba(255,0,0,.5), hsl(20, 80%, 50%) 80%", "rgba(255,0,0,.5), hsl(20, 80%, 50%) 80%"],
    ["color-mix(in srgb, var(--a) 50%, #00f), #fff"],
    ["#fff 2em, 30%, red calc(50% - 10px) 90%"],
    ["#111, , #222,", "#111, #222"],
    ["#111; , #222 !important, #333 40Q /* a, (b\n */", "#111, #222, #333 40Q"],
    ["#111, 20px, #222 10dvmin"],
  ]) {
    let json = await simpan({ backgroundColors: ketik, textureColors: ketik });
    for (let i = 0; i < 2; i++) {
      const t = parseThemeTokens(json);
      assert.equal(getPageBackgroundStyle(t).backgroundImage, `linear-gradient(135deg, ${gradient ?? ketik})`);
      assert.equal(t.textureColors?.join(", "), gradient ?? ketik);
      // Buka editor lalu Simpan tanpa nyentuh warnanya.
      json = await simpan({ backgroundColors: t.backgroundColors.join(", "), textureColors: t.textureColors!.join(", ") }, json);
    }
  }

  // Bentuk yang terlanjur kesimpan di versi lama: dipecah di tiap koma, termasuk yang di dalam kurung.
  const lama = (backgroundColors: unknown) => parseThemeTokens(JSON.stringify({ backgroundColors })).backgroundColors;
  assert.deepEqual(lama(["rgb(34", "193", "195)", "#fff"]), ["rgb(34,193,195)", "#fff"]);
  assert.deepEqual(lama(["#fff", "red;position:fixed", "url(//evil.test/x)", "#000"]), ["#fff", "#000"], "yang ngawur dibuang, sisanya utuh");
  assert.deepEqual(lama(["url(//evil.test/x)"]), DEFAULT_THEME.backgroundColors);
  assert.deepEqual(lama([`rgb(${" ".repeat(90_000)}1,2,3)`]), DEFAULT_THEME.backgroundColors, "raksasa");
});

test("token jahat di semua field gak nyampe ke gaya halaman publik", async () => {
  const theme = await import("./theme");
  const jahat = "red; background:url(https://evil.test/x); position:fixed";
  const semua = Object.fromEntries([...Object.keys(theme.DEFAULT_THEME), "textureColors", "textureDirection"].map((k) => [k, jahat]));
  for (const backgroundType of theme.TOKEN_ENUMS.backgroundType) {
    for (const textureType of theme.TOKEN_ENUMS.textureType) {
      const t = theme.parseThemeTokens(
        JSON.stringify({ ...semua, backgroundType, textureType, backgroundColors: ["#fff", jahat], textureColors: [jahat] }),
      );
      const gaya = JSON.stringify([
        theme.getPageBackgroundStyle(t),
        theme.getTypographyStyle(t),
        theme.getCardStyle(t),
        theme.getAvatarStyle(t),
        theme.getSocialIconStyle(t),
        theme.getTextureOverlayStyle(t),
        theme.getTextureOverlayVars(t),
        theme.getCustomFontFaceCSS(t),
      ]);
      assert.ok(!/evil|position:fixed/.test(gaya), `${backgroundType}/${textureType}: ${gaya}`);
    }
  }
});

async function siapkanDb() {
  const { db } = await import("./db");
  const schema = await import("./db/schema");
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  await db.insert(schema.users).values({ id: 1, username: "u", passwordHash: "x" }).onConflictDoNothing();
  await db.insert(schema.pages).values({ id: 1, userId: 1, slug: "a" }).onConflictDoNothing();
  return { db, ...schema };
}

test("isThemeFileInUse: file yang masih dipakai theme lain (hasil Duplicate) ketahuan", async () => {
  const { db, themes } = await siapkanDb();
  const { isThemeFileInUse } = await import("./db/theme");
  const file = "theme-backgrounds/3f0e8a52-1c1b-4d53-9d0e-8a8f3c0f7a11.webp";
  await db.insert(themes).values({ userId: 1, name: "salinan", tokensJson: JSON.stringify({ backgroundImage: file }) });
  assert.equal(await isThemeFileInUse(file), true);
  assert.equal(await isThemeFileInUse("theme-backgrounds/lain.webp"), false);
});

test("deleteLinkFile: cuma file link sendiri yang dihapus, dan cuma kalau gak dipakai link lain", async () => {
  const { db, links } = await siapkanDb();
  const { deleteLinkFile } = await import("./db/link-file");
  const { saveFile, saveImage } = await import("./images/storage");
  const ada = (p: string) => fs.existsSync(path.join(dir, "uploads", p));

  const avatar = await saveImage(Buffer.from("x"), "profile-avatars");
  for (const url of [avatar, `link-files/../${avatar}`, "https://a.test/link-files/x.pdf"]) await deleteLinkFile({ linkType: "file", url });
  assert.ok(ada(avatar));

  const url = await saveFile(Buffer.from("x"), "link-files", "pdf");
  const [masih] = await db.insert(links).values({ pageId: 1, title: "impor", url, linkType: "file" }).returning();
  await deleteLinkFile({ linkType: "file", url });
  assert.ok(ada(url), "masih dipakai link lain");
  await db.delete(links);
  await deleteLinkFile({ linkType: "url", url });
  assert.ok(ada(url), "bukan link tipe file");
  await deleteLinkFile(masih);
  assert.equal(ada(url), false);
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
