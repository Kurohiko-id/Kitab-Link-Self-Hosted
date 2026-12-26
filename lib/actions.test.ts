import { form, sebagai, siapkanDb, type Toples } from "@/lib/testing/request";
import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { generate } from "otplib";

const pemilik: Toples = new Map();
const pengunjung: Toples = new Map();
let db: Awaited<ReturnType<typeof siapkanDb>>;
let s: typeof import("@/lib/db/schema");

before(async () => {
  db = await siapkanDb();
  s = await import("@/lib/db/schema");
});

const satu = async <T>(baris: Promise<T[]>) => (await baris)[0];

test("setup: dua submit barengan pakai token yang sama cuma jadi satu admin", async () => {
  const { setupFirstAdmin } = await import("@/app/setup/actions");
  const { getSetupToken } = await import("@/lib/auth/setup-token");
  const token = getSetupToken();
  const daftar = (toples: Toples, username: string) =>
    sebagai(toples, () => setupFirstAdmin("en", undefined, form({ username, password: "rahasia-123", token })));

  const toples: Toples[] = [new Map(), new Map(), new Map()];
  const hasil = await Promise.all(toples.map((t, i) => daftar(t, `admin${i}`)));
  assert.equal((await db.select().from(s.users)).length, 1);
  assert.equal(hasil.filter((h) => h === undefined).length, 1, "cuma satu yang masuk");
  assert.notEqual(getSetupToken(), token, "token lama gak berlaku lagi");
  for (const [k, v] of toples[hasil.indexOf(undefined)]) pemilik.set(k, v);
});

test("kode 2FA cuma laku sekali: dipakai ulang atau barengan ditolak, kode berikutnya diterima", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() }); // jangan sampai ganti langkah di tengah tes
  const { login, verifyTotpLoginAction } = await import("@/app/login/actions");
  const { startTotpEnrollment, confirmTotpEnrollment } = await import("@/app/dashboard/totp-actions");
  const { eq } = await import("drizzle-orm");
  const { username } = await satu(db.select().from(s.users));
  const now = Math.floor(Date.now() / 1000);
  const { secret } = (await sebagai(pemilik, startTotpEnrollment))!;
  const kode = (geser: number) => generate({ secret, epoch: now + geser });

  const daftar2fa = async (code: string) => sebagai(pemilik, () => confirmTotpEnrollment("en", undefined, form({ password: "rahasia-123", code })));
  assert.ok((await daftar2fa(await kode(-30)))?.backupCodes);

  const lewatPassword = async () => {
    const toples: Toples = new Map();
    await sebagai(toples, () => login("en", undefined, form({ username, password: "rahasia-123" })));
    return toples;
  };
  const masuk = async (code: string, toples?: Toples) => {
    toples ??= await lewatPassword();
    await sebagai(toples, () => verifyTotpLoginAction("en", undefined, form({ code })));
    return toples.has("kitab_session");
  };
  assert.equal(await masuk(await kode(-30)), false, "kode yang dipakai pas aktivasi");
  // Password-nya duluan, biar dua-duanya beneran sampai di pengecekan kode barengan.
  const [a, b, sekarang] = [await lewatPassword(), await lewatPassword(), await kode(0)];
  assert.deepEqual((await Promise.all([masuk(sekarang, a), masuk(sekarang, b)])).sort(), [false, true]);
  assert.equal(await masuk(await kode(0)), false, "dipakai ulang");
  assert.equal(await masuk(await kode(30)), true, "kode berikutnya");
  assert.equal(await masuk(await kode(-30)), false, "kode yang lebih lama");
  await db.update(s.users).set({ totpEnabled: false, totpSecret: null }).where(eq(s.users.id, 1));
});

test("id page/group/link milik user lain ditolak di webhook, feed, aturan otomatis, dan theme", async () => {
  const { createWebhookAction } = await import("@/app/dashboard/integrations-actions");
  const { createContentFeedAction } = await import("@/app/dashboard/content-feed-actions");
  const { createYoutubeLiveRule, createWeeklyScheduleRule } = await import("@/app/dashboard/automation-actions");
  const { saveThemeAction } = await import("@/app/dashboard/theme-actions");
  const { processScheduledRules } = await import("@/lib/scheduled-rules");
  const lain = await satu(db.insert(s.users).values({ username: "lain", passwordHash: "x" }).returning());
  const pageLain = await satu(db.insert(s.pages).values({ userId: lain.id, slug: "punya-lain" }).returning());
  const grupLain = await satu(db.insert(s.linkGroups).values({ pageId: pageLain.id, name: "G" }).returning());
  const linkLain = await satu(db.insert(s.links).values({ pageId: pageLain.id, title: "L", url: "https://a.test" }).returning());
  const grupku = await satu(db.insert(s.linkGroups).values({ pageId: 1, name: "G1" }).returning());
  const linkku = await satu(db.insert(s.links).values({ pageId: 1, title: "L1", url: "https://a.test" }).returning());
  const temaku = await satu(db.insert(s.themes).values({ userId: 1, name: "T", tokensJson: "{}" }).returning());
  const aku = <T>(f: () => Promise<T>) => sebagai(pemilik, f);

  const hook = (page: number | null, jenis: string) => aku(() => createWebhookAction(page, jenis as never, form({ targetUrl: "https://a.test/h" })));
  await assert.rejects(hook(pageLain.id, "test.ping"));
  await assert.rejects(hook(1, "ngarang"));
  await hook(1, "link.clicked");
  await hook(null, "link.clicked");
  assert.equal((await db.select().from(s.webhooks)).length, 2);

  // Alamatnya sengaja yang diblokir (gak ada request keluar): grup sendiri mentok di alamat, grup orang di grupnya.
  const feed = (id: number) =>
    aku(() => createContentFeedAction(1, undefined, form({ feedUrl: "http://169.254.169.254/rss", groupId: String(id) })));
  assert.match((await feed(grupLain.id))?.error ?? "", /grup wajib diisi/);
  assert.match((await feed(grupku.id))?.error ?? "", /^(?!.*grup wajib diisi)./);

  for (const target of [`group:${grupLain.id}`, `link:${linkLain.id}`, "group:999", "page:1", ""]) {
    await aku(() => createYoutubeLiveRule(1, form({ channelUrl: "@a", target })));
    await aku(() => createWeeklyScheduleRule(1, form({ days: "1", target })));
  }
  assert.equal((await db.select().from(s.scheduledRules)).length, 0);
  await aku(() => createWeeklyScheduleRule(1, form({ days: "1", target: `group:${grupku.id}` })));
  assert.equal((await db.select().from(s.scheduledRules)).length, 1);
  await db.delete(s.scheduledRules);

  await assert.rejects(aku(() => saveThemeAction(pageLain.id, temaku.id, form({ name: "x" }))));

  // Baris lama yang terlanjur nunjuk ke page lain juga gak boleh ngubah apa pun di sana.
  const config = JSON.stringify({ days: [0, 1, 2, 3, 4, 5, 6], mode: "hide_during", untilDate: null });
  for (const [targetType, targetId] of [["group", grupLain.id], ["group", grupku.id], ["link", linkLain.id], ["link", linkku.id]] as const) {
    await db.insert(s.scheduledRules).values({ pageId: 1, triggerType: "weekly_schedule", configJson: config, targetType, targetId });
  }
  await processScheduledRules();
  const grup = new Map((await db.select().from(s.linkGroups)).map((g) => [g.id, g.isVisible]));
  const link = new Map((await db.select().from(s.links)).map((l) => [l.id, l.isActive]));
  assert.deepEqual([grup.get(grupLain.id), grup.get(grupku.id), link.get(linkLain.id), link.get(linkku.id)], [true, false, true, false]);
});

test("theme impor yang nunjuk file orang: latarnya dihapus lewat editor, file aslinya tetap ada", async () => {
  const { importThemeAction, saveThemeAction } = await import("@/app/dashboard/theme-actions");
  const { saveImage } = await import("@/lib/images/storage");
  const { desc } = await import("drizzle-orm");
  const ada = (p: string) => fs.existsSync(path.join(process.env.UPLOAD_PATH!, p));
  const avatar = await saveImage(Buffer.from("x"), "profile-avatars");
  const latar = await saveImage(Buffer.from("x"), "theme-backgrounds");
  await db.insert(s.themes).values({ userId: 1, name: "Asli", tokensJson: JSON.stringify({ backgroundImage: latar }) });

  const hapusLatar = async (id: number) => sebagai(pemilik, () => saveThemeAction(1, id, form({ removeBackgroundImage: "1" })));
  for (const [backgroundImage, kebaca] of [[avatar, null], [latar, latar]] as const) {
    assert.deepEqual(await sebagai(pemilik, () => importThemeAction(1, form({ json: JSON.stringify({ backgroundImage }) }))), {});
    const impor = await satu(db.select().from(s.themes).orderBy(desc(s.themes.id)).limit(1));
    assert.equal(JSON.parse(impor.tokensJson).backgroundImage, kebaca);
    await hapusLatar(impor.id);
    assert.ok(ada(backgroundImage), backgroundImage);
  }

  const asli = (await db.select().from(s.themes)).find((t) => t.name === "Asli")!;
  await hapusLatar(asli.id);
  assert.equal(ada(latar), false, "gak ada yang makai lagi: baru dihapus");
});

test("metadata halaman ber-password: generik sampai dibuka, pemiliknya tetap lihat aslinya", async () => {
  const { buildPublicPageMetadata } = await import("@/lib/public-page-meta");
  const { unlockPage } = await import("@/app/[slug]/password-actions");
  const { hashPassword } = await import("@/lib/auth/password");
  const profil = { displayName: "NAMA RAHASIA", bio: "BIO RAHASIA", seoTitle: "SEO RAHASIA", faviconPath: "profile-favicons/a.png", ogImagePath: "profile-og-images/a.webp" };
  const page = await satu(
    db.insert(s.pages).values({ userId: 1, slug: "kunci", profileJson: JSON.stringify(profil), passwordHash: await hashPassword("halaman-111") }).returning(),
  );
  const meta = async (toples: Toples, p = page, jalur = "/kunci") =>
    JSON.stringify(await sebagai(toples, () => buildPublicPageMetadata(p, "https://a.test", jalur)));

  const terkunci = JSON.stringify({ title: "@kunci", robots: { index: false, follow: false } });
  assert.equal(await meta(pengunjung), terkunci);
  assert.ok(!(await meta(pengunjung, page, "/")).includes("kunci"), "slug gak bocor kalau halamannya tampil di /");
  assert.match(await meta(pemilik), /SEO RAHASIA/);
  await sebagai(pengunjung, () => unlockPage(page.id, "/kunci", "en", undefined, form({ password: "halaman-111" })));
  assert.match(await meta(pengunjung), /SEO RAHASIA.*profile-og-images/);
  assert.match(await meta(new Map(), { ...page, passwordHash: null }), /SEO RAHASIA/);
});
