import { butuh, form, sebagai, siapkanDb, type Toples } from "@/lib/testing/request";
import { test, before } from "node:test";
import assert from "node:assert/strict";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function muat() {
  const { db } = await import("@/lib/db");
  const schema = await import("@/lib/db/schema");
  const session = await import("./session");
  return {
    db,
    ...schema,
    ...session,
    ...(await import("./page-session")),
    ...(await import("./password")),
    ...(await import("./totp")),
    ...(await import("./totp-crypto")),
    ...(await import("./unlock-rate-limit")),
    ...(await import("@/app/login/actions")),
    ...(await import("@/app/dashboard/settings-actions")),
    ...(await import("@/app/dashboard/page-actions")),
    ...(await import("@/app/dashboard/totp-actions")),
    ...(await import("@/app/[slug]/password-actions")),
  };
}
let m: Awaited<ReturnType<typeof muat>>;
const pemilik: Toples = new Map();
let password = "awal-12345";

const login = (toples: Toples, pw: string) =>
  sebagai(toples, () => m.login("en", undefined, form({ username: "admin", password: pw })));
const ganti = (toples: Toples, lama: string, baru: string) =>
  sebagai(toples, () => m.changePasswordAction("en", undefined, form({ currentPassword: lama, newPassword: baru })));
const masuk = async (toples: Toples) => Boolean(await sebagai(toples, () => m.getSession()));
const bukaHalaman = (toples: Toples) => sebagai(toples, () => m.hasPageAccess(1));
const unlock = (toples: Toples, pw: string) =>
  sebagai(toples, () => m.unlockPage(1, "/main", "en", undefined, form({ password: pw })));

before(async () => {
  await siapkanDb();
  m = await muat();
  await m.db.insert(m.users).values({ username: "admin", passwordHash: await m.hashPassword(password) });
  await m.db.insert(m.pages).values({ userId: 1, slug: "main" });
  await login(pemilik, password);
  assert.equal(await masuk(pemilik), true);
});

const JEDA = [0, 2, 5, 10, 15, 20];

test("login pakai password lama yang balapan sama ganti password gak dapet sesi yang selamat", async () => {
  for (const ms of JEDA) {
    const lama = password;
    password = `ganti-${ms}-12345`;
    const penyusup: Toples = new Map();
    const [hasil] = await Promise.all([ganti(pemilik, lama, password), sleep(ms).then(() => login(penyusup, lama))]);
    assert.deepEqual(hasil, { success: true });
    assert.equal(await masuk(penyusup), false, `${ms} ms`);
    assert.equal(await masuk(pemilik), true, "yang ganti password tetap login");
    m.clearAttempts("login:admin", "");
  }
});

test("dua ganti password barengan pakai password lama: cuma satu yang menang", async () => {
  const lain: Toples = new Map(pemilik);
  const hasil = await Promise.all([ganti(pemilik, password, "menang-a-123"), ganti(lain, password, "menang-b-123")]);
  assert.equal(hasil.filter((h) => h?.success).length, 1);
  assert.notEqual(await masuk(pemilik), await masuk(lain));
  const aWins = Boolean(hasil[0]?.success);
  password = aWins ? "menang-a-123" : "menang-b-123";
  if (!aWins) for (const [k, v] of lain) pemilik.set(k, v);
});

test("unlock halaman pakai password lama yang balapan sama ganti password halaman gak kebuka", async () => {
  const setPw = (pw: string) => sebagai(pemilik, () => m.setPagePassword(1, form({ password: pw })));
  let lama = "halaman-awal";
  await setPw(lama);
  for (const ms of JEDA) {
    const baru = `halaman-${ms}`;
    const tamu: Toples = new Map();
    await Promise.all([setPw(baru), sleep(ms).then(() => unlock(tamu, lama))]);
    assert.equal(await bukaHalaman(tamu), false, `${ms} ms`);
    m.clearAttempts("page:1", "");
    await unlock(tamu, baru);
    assert.equal(await bukaHalaman(tamu), true, "password baru tetap jalan");
    lama = baru;
  }
});

test("langkah 2FA dari password lama ditolak sesudah password diganti, yang normal tetap lolos", async () => {
  const { generate } = await import("otplib");
  const { eq } = await import("drizzle-orm");
  const secret = m.generateTotpSecret();
  await m.db.update(m.users).set({ totpEnabled: true, totpSecret: m.encryptTotpSecret(secret) }).where(eq(m.users.id, 1));
  const kode = async (toples: Toples) => {
    const code = await generate({ secret });
    return sebagai(toples, () => m.verifyTotpLoginAction("en", undefined, form({ code })));
  };

  const normal: Toples = new Map();
  assert.deepEqual(await login(normal, password), { needsTotp: true });
  assert.equal(await masuk(normal), false);
  await kode(normal);
  assert.equal(await masuk(normal), true);

  const telat: Toples = new Map();
  await login(telat, password);
  assert.deepEqual(await ganti(pemilik, password, "sesudah-2fa-123"), { success: true });
  assert.match((await kode(telat))?.error ?? "", /expired/, "ditolak karena versinya, bukan karena kodenya");
  assert.equal(await masuk(telat), false);
});

const dari = (ip: string): Toples => new Map([["@ip", ip]]);
const SALAH = "salah-12345";

test("login & halaman: 8 tebakan salah dari satu alamat gak ngunci alamat lain", async () => {
  const kunci = "halaman-uji";
  await sebagai(pemilik, () => m.setPagePassword(1, form({ password: kunci })));
  for (let i = 0; i < 8; i++) {
    // Entri depan X-Forwarded-For dikarang penyerang, yang dihitung cuma yang terakhir.
    await login(dari(`karangan-${i}, 1.1.1.1`), SALAH);
    await unlock(dari(`karangan-${i}, 1.1.1.1`), SALAH);
  }
  assert.match((await login(dari("1.1.1.1"), "sesudah-2fa-123"))?.error ?? "", /Too many/);
  assert.match((await unlock(dari("1.1.1.1"), kunci))?.error ?? "", /Too many/);

  assert.deepEqual(await login(dari("2.2.2.2"), "sesudah-2fa-123"), { needsTotp: true });
  const tamu = dari("2.2.2.2");
  await unlock(tamu, kunci);
  assert.equal(await bukaHalaman(tamu), true);
});

test("halaman rame: salah ketik puluhan orang gak nolak password yang bener, tebakannya tetep mentok di 200", async () => {
  await m.db.insert(m.pages).values({ userId: 1, slug: "sebelah" });
  for (const id of [1, 2]) await sebagai(pemilik, () => m.setPagePassword(id, form({ password: "halaman-rame" })));
  const bisaMasuk = async (ip: string, id = 1) => {
    const tamu = dari(ip);
    await sebagai(tamu, () => m.unlockPage(id, "/", "en", undefined, form({ password: "halaman-rame" })));
    return sebagai(tamu, () => m.hasPageAccess(id));
  };
  m.clearAttempts("page:1"); // sisa tes sebelumnya
  for (let i = 0; i < 199; i++) m.recordFailedAttempt("page:1", true, `10.0.0.${i}`);
  for (const ip of ["10.0.1.1", "10.0.1.2"]) assert.equal(await bisaMasuk(ip), true, "yang berhasil gak ngabisin jatah");
  m.recordFailedAttempt("page:1", true, "10.0.0.199");
  assert.equal(await bisaMasuk("10.0.1.3"), false);
  assert.equal(await bisaMasuk("10.0.1.3", 2), true, "halaman lain gak ikut kekunci");
  m.clearAttempts("page:1");
});

test("tebakan yang dikirim barengan tetep mentok di 8, login yang berhasil gak ngabisin jatah", async () => {
  const diproses = async (tebak: () => Promise<{ error?: string } | undefined>) =>
    (await Promise.all(Array.from({ length: 20 }, tebak))).filter((r) => !/Too many/.test(r?.error ?? "")).length;
  assert.equal(await diproses(() => login(dari("7.7.7.1"), SALAH)), 8);
  assert.equal(await diproses(() => unlock(dari("7.7.7.1"), SALAH)), 8);
  for (let i = 0; i < 9; i++) assert.deepEqual(await login(dari("7.7.7.2"), "sesudah-2fa-123"), { needsTotp: true });
});

test("minta reset password terus-terusan: cuma 8 token per alamat", async (t) => {
  const cetak = t.mock.method(console, "log", () => {});
  for (let i = 0; i < 12; i++) {
    await sebagai(dari("7.7.7.3"), () => m.requestPasswordReset("en", undefined, form({ username: "admin" })));
  }
  assert.equal(cetak.mock.callCount(), 8);
});

test("sesi kecolong gak bisa nebak password lewat aksi mana pun, pemiliknya dari alamat lain tetep bisa", async () => {
  const maling: Toples = new Map([...pemilik, ["@ip", "6.6.6.6"]]);
  const aksi = [
    () => m.changePasswordAction("en", undefined, form({ currentPassword: SALAH, newPassword: "punya-maling-1" })),
    () => m.disableTotpAction("en", undefined, form({ password: SALAH })),
    () => m.regenerateBackupCodesAction("en", undefined, form({ password: SALAH })),
    () => m.confirmTotpEnrollment("en", undefined, form({ password: SALAH, code: "000000" })),
    () => m.updateAccountAction("en", undefined, form({ username: "maling", currentPassword: SALAH })),
  ];
  for (let i = 0; i < 8; i++) assert.match((await sebagai(maling, aksi[i % aksi.length]))?.error ?? "", /password is/i);
  for (const a of aksi) assert.match((await sebagai(maling, a))?.error ?? "", /Too many/);
  // Tebakan ke-9 yang kebetulan bener pun ditolak.
  assert.match((await ganti(maling, "sesudah-2fa-123", "punya-maling-1"))?.error ?? "", /Too many/);
  assert.deepEqual(await ganti(pemilik, "sesudah-2fa-123", "milik-asli-123"), { success: true });
  assert.equal(await masuk(maling), false);
});

test("password halaman, kode sementara, dan password baru: 8-200 karakter, dicek di server", async () => {
  const { eq } = await import("drizzle-orm");
  const hash = async () => (await m.db.select().from(m.pages).where(eq(m.pages.id, 1)))[0].passwordHash;
  const awal = await hash();
  for (const password of ["1", "1234567", "x".repeat(201)]) {
    await assert.rejects(sebagai(pemilik, () => m.setPagePassword(1, form({ password }))));
  }
  assert.equal(await hash(), awal);

  const kode = (code: string, jam: number) => sebagai(pemilik, () => m.createTempAccessAction("en", 1, code, jam, ""));
  assert.match((await kode("1234567", 1))?.error ?? "", /8 characters/);
  assert.match((await kode("x".repeat(201), 1))?.error ?? "", /200/);
  assert.deepEqual(await kode("kode-tamu", Number.NaN), {});
  const [baris] = await m.db.select().from(m.pageAccessCodes);
  assert.ok(Math.abs(baris.expiresAt.getTime() - Date.now() - 3_600_000) < 5000, "durasi ngawur = 1 jam");

  assert.match((await ganti(pemilik, "milik-asli-123", "x".repeat(201)))?.error ?? "", /200/);
  await sebagai(pemilik, () => m.setPagePassword(1, form({ password: "" })));
  assert.equal(await hash(), null, "kosong = hapus password");
});

test("login pakai username yang gak ada: argon2 tetep jalan sekali, seberat username yang ada", async (t) => {
  // Dihitung, bukan diukur waktunya: waktunya goyang kalau komputernya lagi sibuk.
  const verify = t.mock.method(butuh("@node-rs/argon2"), "verify");
  const tebak = (username: string) =>
    sebagai(dari("198.51.100.77"), () => m.login("en", undefined, form({ username, password: SALAH })));
  assert.deepEqual(await tebak("gak-ada"), await tebak("admin"), "pesannya sama");
  const berat = verify.mock.calls.map((c: { arguments: unknown[] }) => String(c.arguments[0]).split("$", 4).join("$"));
  assert.equal(berat.length, 2);
  assert.match(berat[0], /^\$argon2id\$/);
  assert.equal(berat[0], berat[1]);
});
