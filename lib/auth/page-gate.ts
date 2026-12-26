import { hasPageAccess } from "./page-session";
import { getSession } from "./session";

// Halaman ber-password yang belum dibuka pengunjung ini. Pemiliknya sendiri gak pernah kekunci (klik
// link dari preview dashboard, contoh gambar OG di tab SEO).
export async function isLockedForVisitor(page: { id: number; userId: number; passwordHash: string | null }): Promise<boolean> {
  return Boolean(page.passwordHash) && !(await hasPageAccess(page.id)) && (await getSession())?.userId !== page.userId;
}
