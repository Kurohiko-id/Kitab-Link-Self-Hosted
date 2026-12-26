// Buat ngetes server action aslinya di luar Next. Import file ini PALING ATAS: env-nya dibaca pas modul
// lain dimuat, jadi sisanya wajib `await import(...)` di dalam test.
//
// Yang dipalsuin cuma cookie, header, dan cache Next, karena itu butuh request beneran. Tiap
// `sebagai(...)` = satu browser dengan toples cookie sendiri, dan "@ip" di toplesnya jadi X-Forwarded-For.
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "action-test-"));
process.env.SECRET_PATH = path.join(dir, ".secret");
process.env.UPLOAD_PATH = path.join(dir, "uploads");
process.env.DATABASE_PATH = ":memory:";
Object.assign(globalThis, { AsyncLocalStorage }); // biasanya dipasang server Next, dibutuhin next/og dan route handler

export type Toples = Map<string, string>;
const browser = new AsyncLocalStorage<Toples>();
export const butuh = createRequire(path.join(process.cwd(), "package.json"));
const palsu = (nama: string, exports: unknown) => {
  const id = butuh.resolve(nama);
  butuh.cache[id] = { id, filename: id, loaded: true, exports } as NodeJS.Module;
};
palsu("next/headers", {
  headers: async () => new Headers({ "x-forwarded-for": browser.getStore()?.get("@ip") ?? "" }),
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

export const form = (isi: Record<string, string>): FormData => {
  const f = new FormData();
  for (const [k, v] of Object.entries(isi)) f.append(k, v);
  return f;
};

// redirect() Next = throw, di sini dianggap sukses biasa.
export const sebagai = <T>(toples: Toples, aksi: () => Promise<T>) =>
  browser.run(toples, async () => {
    try {
      return await aksi();
    } catch (e) {
      if (String((e as { digest?: string }).digest).startsWith("NEXT_REDIRECT")) return undefined;
      throw e;
    }
  });

export async function siapkanDb() {
  const { db } = await import("@/lib/db");
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  return db;
}
