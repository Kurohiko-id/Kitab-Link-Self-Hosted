"use server";

import { and, eq, gt, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { pageAccessCodes, pages } from "@/lib/db/schema";
import { requireOwnedPage } from "@/lib/db/pages";
import { grantPageAccess } from "@/lib/auth/page-session";
import { isLockedOut, recordFailedAttempt, clearAttempts } from "@/lib/auth/unlock-rate-limit";
import { clientAddress } from "@/lib/auth/client-address";
import { hashPassword, verifyPassword, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "@/lib/auth/password";
import { getPublicDictionary, type PublicLocale } from "@/lib/public-i18n";
import { getDictionary, type Locale } from "@/lib/i18n";

export type UnlockState = { error?: string } | undefined;

// redirectTo dilempar dari pemanggil (bukan selalu "/${slug}") -- kalau page ini lagi
// ditampilin di domain root (lihat lib/public-page-meta.ts), redirect balik harus ke "/"
// biar slug-nya tetep gak muncul di URL, bukan ke-lempar ke "/${slug}". `locale` dari browser
// PENGUNJUNG (lihat PasswordForm) -- pesan error ini sengaja bukan hardcoded Indonesia,
// halaman password-gate ini dilihat pengunjung, bukan cuma page owner.
export async function unlockPage(
  pageId: number,
  redirectTo: string,
  locale: PublicLocale,
  _prevState: UnlockState,
  formData: FormData,
): Promise<UnlockState> {
  const pt = getPublicDictionary(locale);
  // Argumen server action datang mentah dari client, tipe TypeScript gak dijamin. Tanpa cek
  // ini "01"/"1.0" lolos: SQLite nyamain semuanya ke id 1, tapi key rate limit-nya beda-beda.
  if (!Number.isInteger(pageId)) return { error: pt.wrongPasswordError };
  const [page] = await db.select().from(pages).where(eq(pages.id, pageId)).limit(1);
  if (!page) return { error: pt.wrongPasswordError };

  const rlKey = `page:${pageId}`;
  const client = await clientAddress();
  if (isLockedOut(rlKey, client)) {
    return { error: pt.tooManyAttemptsError };
  }
  // Dicatat SEBELUM verifikasi (dihapus kalau sukses) -- argon2 itu async, jadi kalau dicatat
  // sesudahnya, banyak request barengan lolos semua sebelum hitungannya sempat naik.
  recordFailedAttempt(rlKey, true, client);

  const password = String(formData.get("password") ?? "");

  let matched = false;
  // Kalau akses dikasih lewat kode sementara, cookie-nya gak boleh hidup lebih lama dari
  // kode itu -- null = lewat password utama (cookie dapet TTL penuh 30 hari).
  let codeExpiresAt: Date | null = null;
  if (page.passwordHash) {
    matched = await verifyPassword(page.passwordHash, password);
  }

  if (!matched && password) {
    // Password utama gak cocok -> coba cocokin ke kode akses sementara yang masih aktif
    // (belum lewat expiresAt). Linear compare, wajar buat jumlah kode yang kecil.
    const activeCodes = await db
      .select()
      .from(pageAccessCodes)
      .where(and(eq(pageAccessCodes.pageId, pageId), gt(pageAccessCodes.expiresAt, new Date())));
    for (const code of activeCodes) {
      if (await verifyPassword(code.codeHash, password)) {
        matched = true;
        codeExpiresAt = code.expiresAt;
        break;
      }
    }
  }

  if (!matched) {
    return { error: pt.wrongPasswordError };
  }

  clearAttempts(rlKey, client);
  await grantPageAccess(pageId, page.accessVersion, codeExpiresAt?.getTime());
  redirect(redirectTo);
}

const MAX_DURATION_HOURS = 24 * 30; // 30 hari, batas atas biar gak kepake sebagai password permanen kedua

// Dipanggil dari dashboard (admin), bukan visitor -- pakai lib/i18n.ts (dashboard, bilingual
// lewat toggle) BUKAN lib/public-i18n.ts (browser pengunjung), beda sumber locale-nya.
export async function createTempAccessAction(locale: Locale, pageId: number, code: string, durationHours: number, label: string) {
  const t = getDictionary(locale);
  await requireOwnedPage(pageId);
  const trimmed = code.trim();
  if (trimmed.length < MIN_PASSWORD_LENGTH) return { error: t.settings.tempAccessCodeTooShort };
  if (trimmed.length > MAX_PASSWORD_LENGTH) return { error: t.resetPassword.passwordTooLong };

  const hours = Math.min(MAX_DURATION_HOURS, Math.max(1, Math.round(durationHours) || 1));
  const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000);
  const codeHash = await hashPassword(trimmed);

  await db.insert(pageAccessCodes).values({
    pageId,
    codeHash,
    label: label.trim() || null,
    expiresAt,
  });

  revalidatePath("/dashboard");
  return {};
}

export async function revokeTempAccessAction(pageId: number, codeId: number) {
  await requireOwnedPage(pageId);
  await db.delete(pageAccessCodes).where(and(eq(pageAccessCodes.id, codeId), eq(pageAccessCodes.pageId, pageId)));
  // Hapus kode aja gak cukup -- visitor yang udah unlock pakai kode itu masih pegang
  // cookie kitab_page_<id> yang sah sampai TTL habis. Naikin accessVersion = kill switch:
  // semua cookie page ini mati (kasar, tapi revoke emang niatnya ngusir; yang sah unlock ulang).
  await db.update(pages).set({ accessVersion: sql`${pages.accessVersion} + 1` }).where(eq(pages.id, pageId));
  revalidatePath("/dashboard");
}
