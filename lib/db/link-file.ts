import { eq } from "drizzle-orm";
import { db } from "./index";
import { links } from "./schema";
import { deleteImage } from "@/lib/images/storage";

// Hapus file upload milik link tipe "file". Panggil SESUDAH baris link-nya dihapus/diganti. Isinya bisa
// juga url eksternal, atau path karangan dari file backup orang lain ("link-files/../profile-avatars/..")
// -- yang dihapus cuma bentuk persis hasil upload. Dilewat kalau masih ada link lain yang makai: link
// hasil impor backup nunjuk ke file yang sama.
export async function deleteLinkFile(link: { linkType: string; url: string }): Promise<void> {
  if (link.linkType !== "file" || !/^link-files\/[a-z0-9-]+\.[a-z0-9]+$/i.test(link.url)) return;
  const [other] = await db.select({ id: links.id }).from(links).where(eq(links.url, link.url)).limit(1);
  if (!other) await deleteImage(link.url);
}
