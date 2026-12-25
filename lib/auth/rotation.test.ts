import { test, before } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

// Server action aslinya dipanggil langsung. Yang dipalsuin cuma cookie & cache Next, karena dua itu
// butuh request beneran. Tiap `sebagai(...)` = satu browser dengan toples cookie sendiri.
process.env.SECRET_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "rotation-")), ".secret");
process.env.DATABASE_PATH = ":memory:";

type Toples = Map<string, string>;
const browser = new AsyncLocalStorage<Toples>();
const butuh = createRequire(path.join(process.cwd(), "package.json"));
const palsu = (nama: string, exports: unknown) => {
  const id = butuh.resolve(nama);
  butuh.cache[id] = { id, filename: id, loaded: true, exports } as NodeJS.Module;
};
palsu("next/headers", {
  headers: async () => new Headers(),
  cookies: async () => {
    const toples = browser.getStore()!;
    return {
      get: (n: string) => (toples.has(n) ? { name: n, value: toples.get(n)! } : undefined),
      set: (n: string, v: string) => void toples.set(n, v),
      delete: (n: string) => void toples.delete(n),
    };
  },
});
palsu("next/cache", { revalidatePath: () => {} });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const form = (isi: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(isi)) f.append(k, v);
  return f;
};
// redirect() Next = throw, di sini dianggap sukses biasa.
const sebagai = <T>(toples: Toples, aksi: () => Promise<T>) =>
  browser.run(toples, async () => {
    try {
      return await aksi();
    } catch (e) {
      if (String((e as { digest?: string }).digest).startsWith("NEXT_REDIRECT")) return undefined;
      throw e;
    }
  });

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
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  m = await muat();
  migrate(m.db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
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
    m.clearAttempts("login:admin");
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
    m.clearAttempts("page:1");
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
  assert.ok((await kode(telat))?.error);
  assert.equal(await masuk(telat), false);
});
