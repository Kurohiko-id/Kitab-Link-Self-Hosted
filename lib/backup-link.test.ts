import { test } from "node:test";
import assert from "node:assert/strict";
import { restoreLinkRow, stripLink, isValidBackupLinks } from "./backup-link";
import type { BoardLink } from "@/lib/db/board";

test("stripLink membuang id, groupId, thumbnailPath, DAN imageButtonId", () => {
  const link = {
    id: 1, groupId: 2, title: "t", url: "u", thumbnailPath: "x.webp", imageButtonId: 9,
  } as unknown as BoardLink;
  const out = stripLink(link) as Record<string, unknown>;
  for (const key of ["id", "groupId", "thumbnailPath", "imageButtonId"]) assert.equal(key in out, false, key);
  assert.equal(out.title, "t");
});

test("stripLink mempertahankan styleOverride; restoreLinkRow menyanitasi & backup lama tanpa field tetap aman", () => {
  const link = { id: 1, groupId: null, title: "t", url: "u", thumbnailPath: null, imageButtonId: null, styleOverride: { fontSize: 20 } } as unknown as BoardLink;
  const stripped = stripLink(link);
  assert.deepEqual((stripped as Record<string, unknown>).styleOverride, { fontSize: 20 });

  const row = restoreLinkRow(stripped) as Record<string, unknown>;
  assert.equal(row.styleOverrideJson, '{"fontSize":20}');
  assert.equal("styleOverride" in row, false);

  const evil = restoreLinkRow({ title: "t", url: "u", styleOverride: { fontSize: 999, cardBackground: "url(x)", nope: 1 } } as never) as Record<string, unknown>;
  assert.equal(evil.styleOverrideJson, '{"fontSize":32}');

  const old = restoreLinkRow({ title: "t", url: "u" } as never) as Record<string, unknown>;
  assert.equal(old.styleOverrideJson, null);
});

test("restoreLinkRow: pilihan yang gak dikenal dibuang (jadi default kolom), yang valid utuh", () => {
  const columns = ["linkType", "displayStyle", "imageShadow", "iconPosition"];
  for (const bad of ["constructor", "__proto__", "zzz", "", null, 5, {}]) {
    const row = restoreLinkRow({ title: "t", url: "u", ...Object.fromEntries(columns.map((c) => [c, bad])) } as never);
    for (const c of columns) assert.equal(c in row, false, `${c}=${String(bad)}`);
  }
  const ok = { title: "t", url: "u", linkType: "copy", displayStyle: "image", imageShadow: "lg", iconPosition: "bottom" };
  assert.deepEqual(restoreLinkRow(ok as never), { ...ok, styleOverrideJson: null });
});

test("restoreLinkRow membuang id/foreign key/imageContentPath (anti racun sqlite_sequence)", () => {
  const evil = {
    title: "t", url: "u",
    id: 2 ** 60, pageId: 5, groupId: 9, orderIndex: 3,
    thumbnailPath: "x.webp", imageButtonId: 7, imageContentPath: "y.webp",
  };
  const row = restoreLinkRow(evil as never) as Record<string, unknown>;
  for (const key of ["id", "pageId", "groupId", "orderIndex", "thumbnailPath", "imageButtonId", "imageContentPath"]) {
    assert.equal(key in row, false, key);
  }
  assert.equal(row.title, "t");
  assert.equal(row.url, "u");
});

test("restoreLinkRow: imageRadius di-clamp ke integer 0..9999, non-number/non-finite dibuang", () => {
  const radius = (v: unknown) =>
    (restoreLinkRow({ title: "t", url: "u", imageRadius: v } as never) as Record<string, unknown>).imageRadius;
  assert.equal(radius(50000), 9999);
  assert.equal(radius(-5), 0);
  assert.equal(radius(12.7), 13);
  for (const bad of [NaN, Infinity, "20", null]) {
    assert.equal("imageRadius" in restoreLinkRow({ title: "t", url: "u", imageRadius: bad } as never), false, String(bad));
  }
});

test("isValidBackupLinks: bentuk benar lolos, bentuk ngaco ditolak (cegah data loss sebelum delete)", () => {
  assert.equal(isValidBackupLinks({ ungrouped: [{ title: "t", url: "u" }], groups: [{ name: "g", isVisible: true, links: [{ title: "a", url: "b" }] }] }), true);
  assert.equal(isValidBackupLinks({ ungrouped: [], groups: [] }), true);
  assert.equal(isValidBackupLinks(null), false);
  assert.equal(isValidBackupLinks({ groups: [] }), false); // ungrouped bukan array
  assert.equal(isValidBackupLinks({ ungrouped: [{ title: "t" }], groups: [] }), false); // url hilang
  assert.equal(isValidBackupLinks({ ungrouped: [], groups: [{ name: "g", links: [] }] }), false); // isVisible hilang
  assert.equal(isValidBackupLinks({ ungrouped: [], groups: [{ name: "g", isVisible: true, links: [{ title: "a" }] }] }), false); // link url hilang
});
