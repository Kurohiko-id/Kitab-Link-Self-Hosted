import type { BoardLink } from "@/lib/db/board";
import { links } from "@/lib/db/schema";
import { serializeLinkOverride } from "@/lib/link-style";

// imageButtonId SENGAJA dibuang juga: id itu cuma valid di library user/instance asalnya,
// kalau ikut ke backup lalu di-import ke page lain dia nunjuk image button milik orang
// lain (atau id yang gak ada). Gambarnya memang gak ikut backup (sama kayak thumbnailPath).
export type BackupLink = Omit<BoardLink, "id" | "groupId" | "thumbnailPath" | "imageButtonId">;

export function stripLink(link: BoardLink): BackupLink {
  const rest: Partial<BoardLink> = { ...link };
  delete rest.id;
  delete rest.groupId;
  delete rest.thumbnailPath;
  delete rest.imageButtonId;
  return rest as BackupLink;
}

// Kolom yang BOLEH masuk dari file backup. Apa pun di luar daftar ini (id, pageId, groupId,
// orderIndex, thumbnailPath, imageButtonId, schedule*, lastCheck*, dsb) DIBUANG -- bukan cuma
// biar rapi, tapi karena `id` raksasa dari file meracuni sqlite_sequence permanen (presisi
// Number JS habis di atas 2^53, link baru tabrakan id), dan kolom lain bisa nunjuk resource
// milik instance asalnya.
const STRING_NULLABLE = ["description", "icon", "utmSource", "utmMedium", "utmCampaign"] as const;
const BOOLEAN_FIELDS = [
  "isActive",
  "featured",
  "imageHideBorder",
  "imageHideBackground",
  "imageShowTitle",
  "imageShowContent",
] as const;
const ENUM_FIELDS = ["linkType", "displayStyle", "imageShadow", "iconPosition"] as const;

type LinkInsert = typeof links.$inferInsert;
type RestoredLink = Partial<LinkInsert> & { title: string; url: string; styleOverrideJson: string | null };

// Baris siap insert dari BackupLink, dibangun kolom-per-kolom (whitelist), BUKAN spread mentah.
// Nilai dari file orang lain TIDAK dipercaya: tipe di-coerce, enum dicek (SQLite gak ngecek),
// styleOverride selalu lewat serializeLinkOverride, imageRadius di-clamp ke integer wajar, dan
// imageContentPath SENGAJA di-null-kan (file gambarnya gak ikut backup).
export function restoreLinkRow(link: BackupLink): RestoredLink {
  const src = link as unknown as Record<string, unknown>;
  const row: RestoredLink = {
    title: typeof src.title === "string" ? src.title : "",
    url: typeof src.url === "string" ? src.url : "",
    styleOverrideJson: serializeLinkOverride(src.styleOverride),
  };

  const set = row as Record<string, unknown>;
  for (const key of STRING_NULLABLE) if (typeof src[key] === "string") set[key] = src[key];
  for (const key of BOOLEAN_FIELDS) if (typeof src[key] === "boolean") set[key] = src[key];
  for (const key of ENUM_FIELDS) {
    if (links[key].enumValues.some((value) => value === src[key])) set[key] = src[key];
  }
  if (typeof src.imageRadius === "number" && Number.isFinite(src.imageRadius)) {
    row.imageRadius = Math.min(9999, Math.max(0, Math.round(src.imageRadius)));
  }
  return row;
}

// Validasi bentuk bagian `links` dari file backup SEBELUM apa pun dihapus. `title`/`url` WAJIB
// string (notNull di schema) -- tanpa cek ini, bentuk ngaco bikin insert gagal SETELAH delete
// jalan -> seluruh link & grup hilang permanen (data loss), bukan sekadar import gagal.
function isValidBackupLinkItem(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const link = value as Record<string, unknown>;
  return typeof link.title === "string" && typeof link.url === "string";
}

export function isValidBackupLinks(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const parts = value as Record<string, unknown>;
  if (!Array.isArray(parts.ungrouped) || !parts.ungrouped.every(isValidBackupLinkItem)) return false;
  if (!Array.isArray(parts.groups)) return false;
  return parts.groups.every((group) => {
    if (!group || typeof group !== "object") return false;
    const g = group as Record<string, unknown>;
    return (
      typeof g.name === "string" &&
      typeof g.isVisible === "boolean" &&
      Array.isArray(g.links) &&
      g.links.every(isValidBackupLinkItem)
    );
  });
}
