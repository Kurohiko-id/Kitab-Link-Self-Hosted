import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

test("analytics dijumlah di SQL: total, chart, ranking, breakdown, dan batas periode", async () => {
  process.env.DATABASE_PATH = ":memory:";
  const { db } = await import("./index");
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  const { users, pages, links, analyticsEvents } = await import("./schema");
  const { getCrossPageAnalytics, getPageAnalytics } = await import("./analytics");

  const [user] = await db.insert(users).values({ username: "u", passwordHash: "x" }).returning();
  const [a, b] = await db
    .insert(pages)
    .values([{ userId: user.id, slug: "a" }, { userId: user.id, slug: "b" }])
    .returning();
  const [link] = await db.insert(links).values({ pageId: a.id, title: "L", url: "https://a.test" }).returning();

  const lalu = (hari: number) => new Date(Date.now() - hari * 24 * 60 * 60 * 1000);
  const lihat = { eventType: "page_view" as const, deviceType: "mobile" as const };
  await db.insert(analyticsEvents).values([
    { ...lihat, pageId: a.id, referrer: "instagram.com", createdAt: lalu(0) },
    { ...lihat, pageId: a.id, referrer: "instagram.com", createdAt: lalu(0) },
    { ...lihat, pageId: a.id, deviceType: null, createdAt: lalu(3) }, // tanpa referrer & device
    { ...lihat, pageId: b.id, country: "ID", createdAt: lalu(40) }, // di luar minggu, masih setahun
    { ...lihat, pageId: a.id, createdAt: lalu(400) }, // di luar semua periode
    { eventType: "link_click", pageId: a.id, linkId: link.id, createdAt: lalu(0) },
    { eventType: "link_click", pageId: a.id, linkId: link.id, createdAt: lalu(3) },
  ]);

  const r = await getCrossPageAnalytics(user.id, "week", "week");
  assert.deepEqual([r.totalViews, r.totalClicks], [4, 2]); // total = setahun, bukan seminggu
  const jumlah = (k: "views" | "clicks") => r.chartSeries.reduce((n, p) => n + p[k], 0);
  assert.deepEqual([r.chartSeries.length, jumlah("views"), jumlah("clicks")], [7, 3, 2]);
  assert.deepEqual(r.topLinks.map((l) => [l.title, l.clicks]), [["L", 2]]);
  assert.deepEqual(r.topPages, [{ pageId: a.id, pageSlug: "a", views: 3, clicks: 2 }]);
  assert.deepEqual(r.referrers, [{ label: "instagram.com", count: 2 }, { label: "Direct", count: 1 }]);
  assert.deepEqual(r.devices, [{ label: "mobile", count: 2 }, { label: "Unknown", count: 1 }]);

  const setahun = await getPageAnalytics(b.id, "b", "year", "year");
  assert.deepEqual([setahun.totalViews, setahun.countries], [1, [{ label: "ID", count: 1 }]]);
  assert.equal(setahun.chartSeries.reduce((n, p) => n + p.views, 0), 1);
});
