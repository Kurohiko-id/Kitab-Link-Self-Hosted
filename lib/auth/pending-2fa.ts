import { cookies } from "next/headers";
import { isSecureRequest } from "./secure-cookie";
import { buildSignedToken, readSignedToken } from "./signed-cookie";

const COOKIE_NAME = "kitab_2fa_pending";
const PENDING_TTL_MS = 1000 * 60 * 5; // 5 menit -- cukup buat buka app authenticator di HP

// Password udah cocok tapi TOTP belum diverifikasi -- state SEMENTARA ini dipisah dari
// session asli (lib/auth/session.ts) biar session penuh baru kebentuk SETELAH 2FA lolos,
// bukan lebih awal. Pola sama kayak lib/auth/page-session.ts (cookie signed terpisah).
// sessionVersion ikut dibawa: kalau password diganti sebelum kode 2FA dimasukin, state ini mati.
export async function grantPending2fa(userId: number, sessionVersion: number) {
  const expires = Date.now() + PENDING_TTL_MS;
  const value = buildSignedToken("pending-2fa", userId, sessionVersion, expires);

  const store = await cookies();
  store.set(COOKIE_NAME, value, {
    httpOnly: true,
    sameSite: "lax",
    secure: await isSecureRequest(),
    path: "/",
    expires: new Date(expires),
  });
}

export async function getPending2fa(): Promise<{ userId: number; sessionVersion: number } | null> {
  const store = await cookies();
  const parsed = readSignedToken("pending-2fa", store.get(COOKIE_NAME)?.value ?? "");
  return parsed && { userId: parsed.id, sessionVersion: parsed.version };
}

export async function clearPending2fa() {
  const store = await cookies();
  store.delete(COOKIE_NAME);
}
