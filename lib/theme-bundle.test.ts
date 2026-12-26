import { test } from "node:test";
import assert from "node:assert/strict";
import { crc32 } from "node:zlib";
import sharp from "sharp";
import { buildBundle, parseBundle, isBundle, isSafeUploadPath, convertBundleImages, MAX_BUNDLE_ASSETS, MAX_BUNDLE_PIXELS, type LoadedAsset } from "./theme-bundle";
import { DEFAULT_THEME } from "./theme";

const img = (s: string): LoadedAsset => ({ kind: "image", ext: "webp", data: Buffer.from(s) });
const font: LoadedAsset = { kind: "font", ext: "ttf", data: Buffer.from("fontbytes") };

test("round-trip: tokens, background, font, dan image button + label kembali utuh", () => {
  const bundle = buildBundle({
    tokens: { ...DEFAULT_THEME, backgroundImage: "theme-backgrounds/x.webp", customFontUrl: "theme-fonts/y.ttf" },
    background: img("bg"),
    font,
    buttons: [{ label: "Promo", image: img("a") }, { label: "Banner", image: img("b") }],
  });
  const parsed = parseBundle(JSON.parse(JSON.stringify(bundle)));
  assert.ok(!("error" in parsed));
  assert.equal(parsed.background?.data.toString(), "bg");
  assert.equal(parsed.font?.ext, "ttf");
  assert.deepEqual(parsed.buttons.map((b) => [b.label, b.image.data.toString()]), [["Promo", "a"], ["Banner", "b"]]);
  assert.equal(parsed.tokens.backgroundImage, null);
  assert.equal(parsed.tokens.customFontUrl, null);
});

test("tanpa aset: tokens jadi null untuk background/font", () => {
  const bundle = buildBundle({ tokens: DEFAULT_THEME, background: null, font: null, buttons: [] });
  const parsed = parseBundle(JSON.parse(JSON.stringify(bundle)));
  assert.ok(!("error" in parsed) && parsed.buttons.length === 0 && parsed.background === null);
});

test("format lama / bukan bundle ditolak sebagai wrong_format", () => {
  assert.equal(isBundle({ fontFamily: "inter" }), false);
  assert.deepEqual(parseBundle({ fontFamily: "inter" }), { error: "wrong_format" });
});

test("ekstensi di luar whitelist, base64 rusak, kind salah -> bad_asset", () => {
  const base = { kitablink_theme: 2, tokens: {}, imageButtons: [{ label: "x", asset: "btn0" }] };
  const bad = (asset: unknown) => parseBundle({ ...base, assets: { btn0: asset } });
  assert.deepEqual(bad({ kind: "image", ext: "exe", b64: "AAAA" }), { error: "bad_asset" });
  assert.deepEqual(bad({ kind: "image", ext: "webp", b64: "!!notbase64!!" }), { error: "bad_asset" });
  assert.deepEqual(bad({ kind: "font", ext: "webp", b64: "AAAA" }), { error: "bad_asset" });
  assert.deepEqual(parseBundle({ ...base, assets: {} }), { error: "bad_asset" }); // referensi ke aset yang gak ada
});

test("terlalu banyak aset -> too_large", () => {
  const assets: Record<string, unknown> = {};
  for (let i = 0; i < MAX_BUNDLE_ASSETS + 2; i++) assets[`a${i}`] = { kind: "image", ext: "webp", b64: "AAAA" };
  const parse = () => parseBundle({ kitablink_theme: 2, tokens: {}, imageButtons: [], assets });
  assert.ok(!("error" in parse()), "100 tombol + latar + font hasil ekspor sendiri harus muat");
  assets.lebih = assets.a0;
  assert.deepEqual(parse(), { error: "too_large" });
});

test("convertBundleImages: byte sampah berlabel gambar -> bad_asset (bukan throw), gambar valid -> webp", async () => {
  const png = await sharp({ create: { width: 40, height: 20, channels: 3, background: "#00ff00" } }).png().toBuffer();
  const ok = await convertBundleImages({
    tokens: {},
    background: { kind: "image", ext: "png", data: png },
    font: null,
    buttons: [{ label: "A", image: { kind: "image", ext: "png", data: png } }],
  });
  assert.ok(!("error" in ok));
  assert.equal((await sharp(ok.background!).metadata()).format, "webp");
  assert.equal(ok.buttons[0].label, "A");

  const garbage: LoadedAsset = { kind: "image", ext: "webp", data: Buffer.from("bukan gambar") };
  assert.deepEqual(await convertBundleImages({ tokens: {}, background: null, font: null, buttons: [{ label: "X", image: garbage }] }), { error: "bad_asset" });
  assert.deepEqual(await convertBundleImages({ tokens: {}, background: garbage, font: null, buttons: [] }), { error: "bad_asset" });
});

test("convertBundleImages: aset yang sama cuma dikonversi sekali, gambar kegedean ditolak dari header-nya", async () => {
  const polos = (width: number, height: number) =>
    sharp({ create: { width, height, channels: 3, background: "#00ff00" } }).png().toBuffer();
  const latar = (data: Buffer) => ({ tokens: {}, background: { kind: "image", ext: "png", data } as LoadedAsset, font: null, buttons: [] });
  const tombol = (data: Buffer, jumlah: number) => {
    const image: LoadedAsset = { kind: "image", ext: "png", data };
    return { tokens: {}, background: null, font: null, buttons: Array.from({ length: jumlah }, (_, i) => ({ label: `T${i}`, image })) };
  };

  const ok = await convertBundleImages(tombol(await polos(1600, 900), 100));
  assert.ok(!("error" in ok));
  assert.equal(ok.buttons.length, 100);
  assert.equal(new Set(ok.buttons.map((b) => b.webp)).size, 1, "satu hasil konversi dipakai bareng");

  // PNG 1x1 yang header-nya ngaku 40 megapiksel. Kalau sampai dibuka, error-nya bad_asset.
  const ngaku = async (width: number, height: number) => {
    const png = await polos(1, 1);
    png.writeUInt32BE(width, 16);
    png.writeUInt32BE(height, 20);
    png.writeUInt32BE(crc32(png.subarray(12, 29)), 29);
    return png;
  };
  const raksasa = await ngaku(8000, 5000);
  assert.deepEqual(await convertBundleImages(tombol(raksasa, 1)), { error: "too_large" });
  assert.deepEqual(await convertBundleImages(latar(raksasa)), { error: "too_large" }, "gambar latar juga");

  assert.ok(!("error" in (await convertBundleImages(tombol(await polos(5400, 5000), 1)))), "27 MP masih boleh");
  // Totalnya kelewat: ditolak sebelum ada satu pun yang dibuka (kalau dibuka, error-nya bad_asset).
  const potongan = await ngaku(5400, 5000);
  const banyak = Array.from({ length: 20 }, (_, i) => ({ label: `B${i}`, image: { kind: "image", ext: "png", data: potongan } as LoadedAsset }));
  assert.deepEqual(await convertBundleImages({ ...latar(raksasa), background: null, buttons: banyak }), { error: "too_large" });
  assert.ok(MAX_BUNDLE_ASSETS * 1600 * 2844 <= MAX_BUNDLE_PIXELS, "100 tombol potret hasil ekspor sendiri harus muat");
});

test("convertBundleImages: isinya harus beneran webp/png/jpeg/gif, latar animasi tetap masuk", async () => {
  const aset = (data: Buffer): LoadedAsset => ({ kind: "image", ext: "png", data });
  const sebagaiLatar = (data: Buffer) => convertBundleImages({ tokens: {}, background: aset(data), font: null, buttons: [] });
  const sebagaiTombol = (data: Buffer) => convertBundleImages({ tokens: {}, background: null, font: null, buttons: [{ label: "x", image: aset(data) }] });
  const gambar = (background = "#00ff00") => sharp({ create: { width: 30, height: 20, channels: 3, background } });

  // SVG kecil bisa makan CPU berapa pun (filter bertumpuk), jumlah pikselnya gak bilang apa-apa.
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>');
  for (const data of [svg, await gambar().tiff().toBuffer(), await gambar().avif().toBuffer()]) {
    assert.deepEqual(await sebagaiLatar(data), { error: "bad_asset" });
    assert.deepEqual(await sebagaiTombol(data), { error: "bad_asset" });
  }
  for (const data of [await gambar().webp().toBuffer(), await gambar().png().toBuffer(), await gambar().jpeg().toBuffer(), await gambar().gif().toBuffer()]) {
    assert.ok(!("error" in (await sebagaiLatar(data))) && !("error" in (await sebagaiTombol(data))));
  }

  const frame = await Promise.all(["#f00", "#0f0", "#00f"].map((warna) => gambar(warna).png().toBuffer()));
  const hasil = await sebagaiLatar(await sharp(frame, { join: { animated: true } }).gif().toBuffer());
  assert.ok(!("error" in hasil));
  assert.equal((await sharp(hasil.background!).metadata()).pages, 3, "animasinya gak ilang");
});

test("isSafeUploadPath menolak traversal & path absolut", () => {
  assert.equal(isSafeUploadPath("theme-backgrounds/a.webp"), true);
  assert.equal(isSafeUploadPath("../data/kitab-link.db"), false);
  assert.equal(isSafeUploadPath("a/../../b"), false);
  assert.equal(isSafeUploadPath("/etc/passwd"), false);
  assert.equal(isSafeUploadPath("C:\\Windows\\x"), false);
  assert.equal(isSafeUploadPath(""), false);
});
