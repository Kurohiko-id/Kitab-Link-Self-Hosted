import { form, sebagai, siapkanDb, type Toples } from "@/lib/testing/request";
import { test, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { unstable_getResponseFromNextConfig } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import nextConfig from "../next.config";

const pemilik: Toples = new Map();
const tamu: Toples = new Map();
const siapaPun: Toples = new Map();
const minta = (jalur: string) => new NextRequest(`https://situs.test${jalur}`);

before(async () => {
  const db = await siapkanDb();
  const s = await import("@/lib/db/schema");
  const { hashPassword } = await import("@/lib/auth/password");
  const { login } = await import("@/app/login/actions");
  const { unlockPage } = await import("@/app/[slug]/password-actions");
  await db.insert(s.users).values({ username: "admin", passwordHash: await hashPassword("rahasia-123") });
  await db.insert(s.pages).values([
    { userId: 1, slug: "umum", profileJson: JSON.stringify({ displayName: "NAMA UMUM", privacyPolicyContent: "ISI UMUM" }) },
    { userId: 1, slug: "kunci", passwordHash: await hashPassword("halaman-111"), profileJson: JSON.stringify({ displayName: "NAMA RAHASIA", privacyPolicyContent: "ISI PRIVASI" }) },
  ]);
  await db.insert(s.discordWidgets).values([1, 2].map((pageId) => ({ pageId, name: "w", guildId: `${pageId}`.repeat(8) })));
  await db.insert(s.links).values([1, 2].map((id) => ({ pageId: id, title: "w", url: JSON.stringify({ widgetId: id }), linkType: "discord_widget" as const })));
  await db.insert(s.links).values({ pageId: 2, title: "tautan", url: "https://tujuan.test/" });
  await sebagai(pemilik, () => login("en", undefined, form({ username: "admin", password: "rahasia-123" })));
  await sebagai(tamu, () => unlockPage(2, "/kunci", "en", undefined, form({ password: "halaman-111" })));
  const asli = globalThis.fetch; // next/og ngambil berkasnya sendiri lewat fetch juga
  mock.method(globalThis, "fetch", async (url: string | URL, opsi?: RequestInit) =>
    String(url).startsWith("https://discord.com/") ? Response.json({ name: "Server" }) : asli(url, opsi),
  );
});

after(() => mock.restoreAll());

test("header keamanan kepasang di semua alamat, dashboard/login/setup gak bisa ditempel di situs lain", async () => {
  const header = async (url: string) => (await unstable_getResponseFromNextConfig({ url: `https://situs.test${url}`, nextConfig })).headers;
  for (const url of ["/", "/umum", "/login", "/uploads/link-files/a.pdf", "/api/health", "/_next/static/x.js"]) {
    const h = await header(url);
    assert.equal(h.get("x-content-type-options"), "nosniff", url);
    assert.ok(h.get("referrer-policy") && h.get("permissions-policy"), url);
  }
  for (const url of ["/dashboard", "/dashboard/export", "/login", "/login/reset-password", "/setup"]) {
    assert.equal((await header(url)).get("x-frame-options"), "DENY", url);
  }
  for (const url of ["/", "/umum", "/login-saya"]) assert.equal((await header(url)).get("x-frame-options"), null, url);
  assert.equal(nextConfig.poweredByHeader, false);
});

test("CSP: skrip cuma boleh dari sini + nonce sekali pakai, dan cuma halaman admin yang nolak ditempel", async () => {
  const { proxy } = await import("../proxy");
  const csp = async (jalur: string) => (await proxy(minta(jalur))).headers.get("content-security-policy") ?? "";
  const aturan = (isi: string, nama: string) => isi.split("; ").find((a) => a.startsWith(`${nama} `));
  const [a, b] = [await csp("/umum"), await csp("/umum")];
  assert.match(aturan(a, "script-src")!, /^script-src 'self' 'nonce-[\w-]{20,}' https:\/\/static\.cloudflareinsights\.com$/);
  assert.notEqual(a, b, "nonce beda tiap request");
  // Next dan app/layout.tsx ngambil nonce-nya dari header REQUEST. Kalau gak ikut diterusin, semua skrip keblokir.
  const { headers } = await proxy(minta("/umum"));
  const kirim = headers.get("content-security-policy")!;
  assert.equal(headers.get("x-middleware-request-content-security-policy"), kirim);
  assert.ok(kirim.includes(`'nonce-${headers.get("x-middleware-request-x-nonce")}'`));
  assert.deepEqual([aturan(a, "object-src"), aturan(a, "base-uri"), aturan(a, "form-action")], ["object-src 'none'", "base-uri 'self'", "form-action 'self'"]);
  assert.equal(aturan(a, "frame-ancestors"), undefined);
  for (const jalur of ["/login", "/dashboard", "/setup"]) assert.equal(aturan(await csp(jalur), "frame-ancestors"), "frame-ancestors 'none'", jalur);
});

test("config widget Discord: cuma buat pemilik atau yang bisa buka halamannya", async () => {
  const { GET } = await import("@/app/api/discord-widget-config/route");
  const status = async (siapa: Toples, id: string) => (await sebagai(siapa, () => GET(minta(`/api/discord-widget-config?widgetId=${id}`))))!.status;
  assert.deepEqual([await status(siapaPun, "1"), await status(siapaPun, "2")], [200, 404]);
  assert.deepEqual([await status(tamu, "2"), await status(pemilik, "2")], [200, 200]);
  for (const id of ["", "0", "-1", "1.5", "1e0", "9".repeat(16)]) assert.equal(await status(pemilik, id), 400, id);
});

test("preview widget Discord (guildId bebas): wajib login", async () => {
  const { GET } = await import("@/app/api/discord-widget/route");
  const status = async (siapa: Toples, id: string) => (await sebagai(siapa, () => GET(minta(`/api/discord-widget?guildId=${id}`))))!.status;
  assert.deepEqual([await status(siapaPun, "123"), await status(tamu, "123"), await status(pemilik, "123")], [401, 401, 200]);
  for (const id of ["", "abc", "9".repeat(21)]) assert.equal(await status(pemilik, id), 400, id);
});

test("gambar share dan link halaman ber-password: generik / gak ada sampai halamannya dibuka", async () => {
  const og = await import("@/app/[slug]/og/route");
  const gambar = async (siapa: Toples, slug: string) => {
    const res = (await sebagai(siapa, () => og.GET(minta(`/${slug}/og`), { params: Promise.resolve({ slug }) })))!;
    return createHash("sha256").update(Buffer.from(await res.arrayBuffer())).digest("hex");
  };
  const generik = await gambar(siapaPun, "gak-ada");
  assert.equal(await gambar(siapaPun, "kunci"), generik);
  assert.notEqual(await gambar(tamu, "kunci"), generik);
  assert.notEqual(await gambar(pemilik, "kunci"), generik);

  const link = await import("@/app/r/[linkId]/route");
  const buka = async (siapa: Toples) => (await sebagai(siapa, () => link.GET(minta("/r/3"), { params: Promise.resolve({ linkId: "3" }) })))!.status;
  assert.deepEqual([await buka(siapaPun), await buka(tamu), await buka(pemilik)], [404, 302, 302]);
});

test("halaman privacy: isinya publik, nama pemiliknya baru muncul buat yang bisa buka halamannya", async () => {
  const { default: Privacy } = await import("@/app/[slug]/privacy/page");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const tampil = async (siapa: Toples, slug: string) =>
    renderToStaticMarkup((await sebagai(siapa, () => Privacy({ params: Promise.resolve({ slug }) })))!);
  const terkunci = await tampil(siapaPun, "kunci");
  assert.match(terkunci, /href="\/kunci"[^>]*>← @kunci<.*ISI PRIVASI/);
  assert.doesNotMatch(terkunci, /NAMA RAHASIA/);
  for (const siapa of [tamu, pemilik]) assert.match(await tampil(siapa, "kunci"), />← NAMA RAHASIA<.*ISI PRIVASI/);
  assert.match(await tampil(siapaPun, "umum"), />← NAMA UMUM<.*ISI UMUM/);
});

test("gambar share tetap jadi walau warna garis avatar-nya gak dikenal pembuat gambarnya", async () => {
  const { db } = await import("@/lib/db");
  const s = await import("@/lib/db/schema");
  const { saveImage } = await import("@/lib/images/storage");
  const { default: sharp } = await import("sharp");
  const og = await import("@/app/[slug]/og/route");
  const avatarPath = await saveImage(await sharp({ create: { width: 9, height: 9, channels: 3, background: "#f00" } }).webp().toBuffer(), "profile-avatars");
  const hasil = new Map<string, string>();
  for (const [i, cardBorder] of ["#444444", "#ff0000", "oklch(70% 0.1 200)", "var(--x)", "Red", "none", ""].entries()) {
    const [theme] = await db.insert(s.themes).values({ userId: 1, name: "t", tokensJson: JSON.stringify({ cardBorder }) }).returning();
    const slug = `garis-${i}`;
    await db.insert(s.pages).values({ userId: 1, slug, themeId: theme.id, profileJson: JSON.stringify({ displayName: "N", avatarPath }) });
    const res = (await sebagai(siapaPun, () => og.GET(minta(`/${slug}/og`), { params: Promise.resolve({ slug }) })))!;
    assert.equal(res.headers.get("content-type"), "image/png");
    const png = Buffer.from(await res.arrayBuffer());
    assert.equal((await sharp(png).metadata()).width, 1200, cardBorder);
    hasil.set(cardBorder, png.toString("base64"));
  }
  assert.notEqual(hasil.get("#444444"), hasil.get("#ff0000"), "garisnya beneran digambar");
  assert.equal(hasil.get("var(--x)"), hasil.get("Red"), "yang gak dikenal: tanpa garis");
});

test("password lebih dari 200 karakter gak pernah dihitung, sekalipun cocok", async () => {
  const { hashPassword, verifyPassword } = await import("@/lib/auth/password");
  const pas = "x".repeat(200);
  assert.equal(await verifyPassword(await hashPassword(pas), pas), true);
  assert.equal(await verifyPassword(await hashPassword(`${pas}x`), `${pas}x`), false);
});
