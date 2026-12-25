import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { isSecureRequest } from "./secure-cookie";
import { SESSION_COOKIE as COOKIE_NAME, buildSignedToken, readSignedToken } from "./signed-cookie";

const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 hari

// sessionVersion dikasih PEMANGGIL, dari baris user yang dipakai ngecek password-nya. Jangan dibaca
// ulang di sini: kalau password diganti persis di antara cek dan penerbitan, password lama malah
// dapet cookie versi baru.
export async function createSession(userId: number, sessionVersion: number) {
  const expires = Date.now() + SESSION_TTL_MS;
  const value = buildSignedToken("session", userId, sessionVersion, expires);

  const store = await cookies();
  store.set(COOKIE_NAME, value, {
    httpOnly: true,
    sameSite: "lax",
    secure: await isSecureRequest(),
    path: "/",
    expires: new Date(expires),
  });
}

export async function destroySession() {
  const store = await cookies();
  store.delete(COOKIE_NAME);
}

export async function getSession(): Promise<{ userId: number } | null> {
  const store = await cookies();
  const value = store.get(COOKIE_NAME)?.value;
  if (!value) return null;

  const parsed = readSignedToken("session", value);
  if (!parsed) return null;

  // Cookie yang tanda tangannya sah pun ditolak kalau sessionVersion-nya udah gak cocok
  // sama DB (password diganti/di-reset -> versi dinaikin -> semua cookie lama mati). Dibaca tiap
  // request, tapi cuma PK lookup di SQLite in-proc -> murah.
  const [user] = await db
    .select({ sessionVersion: users.sessionVersion })
    .from(users)
    .where(eq(users.id, parsed.id))
    .limit(1);
  if (!user || user.sessionVersion !== parsed.version) return null;

  return { userId: parsed.id };
}
