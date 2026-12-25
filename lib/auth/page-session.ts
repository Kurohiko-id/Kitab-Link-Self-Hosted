import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { pages } from "@/lib/db/schema";
import { isSecureRequest } from "./secure-cookie";
import { buildSignedToken, readSignedToken } from "./signed-cookie";

const ACCESS_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 hari

function cookieName(pageId: number) {
  return `kitab_page_${pageId}`;
}

// Session terpisah dari akun (bukan HMAC pemilik page) — dipakai visitor yang berhasil masukin
// password page yang di-protect. maxExpiresMs (opsional): batas atas kadaluwarsa cookie, dipakai
// kalau akses dikasih lewat KODE SEMENTARA -- cookie gak boleh hidup lebih lama dari kodenya
// kalau nggak kode 1 jam malah jadi akses 30 hari cuma dari sekali unlock. accessVersion dari baris
// page yang dipakai ngecek password-nya, alasannya sama kayak createSession.
export async function grantPageAccess(pageId: number, accessVersion: number, maxExpiresMs?: number) {
  const expires = Math.min(Date.now() + ACCESS_TTL_MS, maxExpiresMs ?? Infinity);
  const value = buildSignedToken("page-access", pageId, accessVersion, expires);

  const store = await cookies();
  store.set(cookieName(pageId), value, {
    httpOnly: true,
    sameSite: "lax",
    secure: await isSecureRequest(),
    path: "/",
    expires: new Date(expires),
  });
}

export async function hasPageAccess(pageId: number): Promise<boolean> {
  const store = await cookies();
  const value = store.get(cookieName(pageId))?.value;
  if (!value) return false;

  const parsed = readSignedToken("page-access", value);
  if (!parsed || parsed.id !== pageId) return false;

  // Cookie ditolak kalau accessVersion udah gak cocok DB (password page diganti / kode
  // akses sementara dicabut -> versi dinaikin -> semua cookie page ini mati).
  const [page] = await db
    .select({ accessVersion: pages.accessVersion })
    .from(pages)
    .where(eq(pages.id, pageId))
    .limit(1);
  if (!page || page.accessVersion !== parsed.version) return false;

  return true;
}
