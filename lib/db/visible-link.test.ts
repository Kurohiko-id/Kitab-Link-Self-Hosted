import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "visible-link-"));
process.env.DATABASE_PATH = path.join(dir, "test.db");

test("findVisibleLink: link nonaktif dan link di grup tersembunyi dianggap gak ada", async () => {
  const { db } = await import("./index");
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const { users, pages, links, linkGroups } = await import("./schema");
  const { findVisibleLink } = await import("./board");
  migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });

  const [user] = await db.insert(users).values({ username: "t", passwordHash: "x" }).returning();
  const [page] = await db.insert(pages).values({ userId: user.id, slug: "a", passwordHash: "h" }).returning();
  const [shown] = await db.insert(linkGroups).values({ pageId: page.id, name: "s" }).returning();
  const [hidden] = await db.insert(linkGroups).values({ pageId: page.id, name: "h", isVisible: false }).returning();
  const add = async (groupId: number | null, isActive: boolean) =>
    (await db.insert(links).values({ pageId: page.id, groupId, isActive, title: "x", url: "https://x.test" }).returning())[0].id;

  assert.equal((await findVisibleLink(await add(null, true)))?.page.passwordHash, "h");
  assert.ok(await findVisibleLink(await add(shown.id, true)));
  assert.equal(await findVisibleLink(await add(null, false)), undefined);
  assert.equal(await findVisibleLink(await add(hidden.id, true)), undefined);
  assert.equal(await findVisibleLink(await add(hidden.id, false)), undefined);
});
