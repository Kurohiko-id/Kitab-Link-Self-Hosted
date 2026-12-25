import { sign, verify, type SignPurpose } from "./hmac";

// Codec cookie bertanda tangan yang dipakai bareng session.ts, page-session.ts & pending-2fa.ts.
// Format: `<id>.<version>.<expires>.<signature>` -- id = userId / pageId, version dari kolom
// DB (sessionVersion / accessVersion), expires = epoch ms. Dipisah dari file-file itu supaya:
//   1) parser-nya cuma SATU (dulu session & page punya split/verify kembar yang gampang beda),
//   2) bisa dites tanpa next/headers atau better-sqlite3 (cuma butuh hmac).
// Perbandingan version ke nilai DB dilakukan PEMANGGIL (butuh id dulu buat baca barisnya),
// jadi readSignedToken cuma balikin { id, version } yang udah lolos tanda tangan + expiry.

// Nama cookie sesi admin. Di sini (bukan session.ts) karena lib/body-guard.ts juga butuh, dan dia
// gak boleh ikut narik next/headers + DB.
export const SESSION_COOKIE = "kitab_session";

export function buildSignedToken(purpose: SignPurpose, id: number, version: number, expires: number): string {
  const payload = `${id}.${version}.${expires}`;
  return `${payload}.${sign(purpose, payload)}`;
}

export function readSignedToken(
  purpose: SignPurpose,
  value: string,
  now: number = Date.now(),
): { id: number; version: number } | null {
  const parts = value.split(".");
  if (parts.length !== 4) return null; // termasuk cookie format lama (3 ruas)
  const [idRaw, versionRaw, expiresRaw, signature] = parts;
  if (!verify(purpose, `${idRaw}.${versionRaw}.${expiresRaw}`, signature)) return null;
  const expires = Number(expiresRaw);
  if (!Number.isFinite(expires) || now > expires) return null;
  const id = Number(idRaw);
  const version = Number(versionRaw);
  if (!Number.isInteger(id) || !Number.isInteger(version)) return null;
  return { id, version };
}
