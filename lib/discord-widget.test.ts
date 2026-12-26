import { test, before, mock } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fetchDiscordWidgetData } from "./discord-widget";

process.env.DATABASE_PATH = ":memory:";

test("Discord lagi error: banyak pengunjung barengan cuma jadi satu percobaan (+1 ulangan)", async (t) => {
  t.after(() => mock.restoreAll());
  const palsu = mock.method(globalThis, "fetch", async () => new Response("", { status: 500 }));
  const hasil = await Promise.all(Array.from({ length: 50 }, () => fetchDiscordWidgetData("111")));
  assert.ok(hasil.every((h) => h === null));
  await fetchDiscordWidgetData("111"); // tepat sesudahnya: masih pakai hasil gagal tadi
  assert.equal(palsu.mock.callCount(), 2);
});

test("pernah sukses lalu Discord rusak: data terakhir tetap tampil, panggilan keluarnya tetap dibatasi", async (t) => {
  t.after(() => mock.restoreAll());
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  let jawab = async () => Response.json({ name: "Server" });
  const palsu = mock.method(globalThis, "fetch", (_url: unknown, opsi: RequestInit) => {
    assert.ok(opsi.signal instanceof AbortSignal, "selalu ada batas waktunya");
    assert.equal(opsi.cache, "no-store", "cache Next ngebuang batas waktunya pas nyegarin data lama");
    return jawab();
  });
  const nama = async () => (await fetchDiscordWidgetData("222"))?.name;
  const tenang = () => new Promise((r) => setTimeout(r, 450)); // jeda ulangan di fetchWidgetJson = 400 ms

  for (let i = 0; i < 20; i++) assert.equal(await nama(), "Server");
  assert.equal(palsu.mock.callCount(), 1, "60 detik pertama: satu panggilan");

  let jawabSekarang = () => {};
  jawab = () => new Promise((r) => (jawabSekarang = () => r(new Response("", { status: 500 }))));
  t.mock.timers.tick(61_000);
  const terlaluLama = new Promise((r) => setTimeout(r, 300, "nunggu Discord"));
  for (let i = 0; i < 20; i++) assert.equal(await Promise.race([nama(), terlaluLama]), "Server");
  jawab = async () => new Response("", { status: 500 });
  jawabSekarang();
  await tenang();
  for (let i = 0; i < 20; i++) assert.equal(await nama(), "Server");
  assert.equal(palsu.mock.callCount(), 3, "cuma satu percobaan (+1 ulangan) selama 10 detik");

  jawab = async () => Response.json({ name: "Server baru" });
  t.mock.timers.tick(11_000);
  await nama();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(await nama(), "Server baru");

  // 403 yang bukan soal widget-nya (server ini lagi diblokir): dihitung gangguan.
  jawab = async () => Response.json({ message: "Forbidden", code: 0 }, { status: 403 });
  t.mock.timers.tick(61_000);
  await nama();
  await tenang();
  assert.equal(await nama(), "Server baru");

  jawab = async () => Response.json({ message: "Widget Disabled", code: 50004 }, { status: 403 }); // dimatiin pemiliknya
  t.mock.timers.tick(61_000);
  await nama();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(await nama(), undefined, "daftar anggotanya gak boleh nongkrong terus");
});

let m: typeof import("./db/schema") & typeof import("./db/discord-widget") & { db: typeof import("./db").db };

before(async () => {
  m = { ...(await import("./db/schema")), ...(await import("./db/discord-widget")), db: (await import("./db")).db };
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  migrate(m.db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
});

test("getPagesShowingWidget: cuma halaman yang link widget-nya beneran kelihatan", async () => {
  await m.db.insert(m.users).values({ username: "u", passwordHash: "x" });
  const [buka, kunci] = await m.db
    .insert(m.pages)
    .values([{ userId: 1, slug: "buka" }, { userId: 1, slug: "kunci", passwordHash: "h" }])
    .returning();
  const [sembunyi] = await m.db.insert(m.linkGroups).values({ pageId: buka.id, name: "G", isVisible: false }).returning();
  const link = (pageId: number, widgetId: number, lain = {}) => ({
    pageId,
    title: "W",
    url: JSON.stringify({ widgetId }),
    linkType: "discord_widget" as const,
    ...lain,
  });
  await m.db.insert(m.links).values([
    link(buka.id, 1),
    link(kunci.id, 1),
    link(buka.id, 2, { isActive: false }),
    link(buka.id, 3, { groupId: sembunyi.id }),
    link(buka.id, 4, { linkType: "copy" }),
  ]);
  const halaman = async (id: number) => (await m.getPagesShowingWidget(id)).map((p) => p.id);
  assert.deepEqual(await halaman(1), [buka.id, kunci.id]);
  for (const id of [2, 3, 4, 5]) assert.deepEqual(await halaman(id), [], `widget ${id}`);
});
