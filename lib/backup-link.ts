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

// Baris siap insert dari BackupLink: styleOverride (objek) diganti kolom JSON tersanitasi.
// Backup lama (sebelum fitur ini) gak punya field-nya -> undefined -> null. Nilai dari file
// orang lain TIDAK dipercaya: selalu lewat sanitizeLinkOverride. Kolom pilihan juga dicek di sini
// (SQLite gak ngecek): "constructor" sebagai linkType bikin halaman publik & tab Links error.
export function restoreLinkRow(link: BackupLink): Omit<BackupLink, "styleOverride"> & { styleOverrideJson: string | null } {
  const { styleOverride, ...rest } = link;
  for (const key of ["linkType", "displayStyle", "imageShadow", "iconPosition"] as const) {
    if (!links[key].enumValues.some((value) => value === rest[key])) delete (rest as Partial<BackupLink>)[key]; // -> default kolom
  }
  return { ...rest, styleOverrideJson: serializeLinkOverride(styleOverride) };
}
