import crypto from "node:crypto";
import { getMasterSecret } from "@/lib/auth/master-secret";

// Semua cookie ditandatangani pakai master secret yang sama dan format payload-nya mirip
// ("<id>.<expires>"). Tujuan WAJIB ikut ditandatangani -- tanpa ini cookie 2FA-pending atau
// cookie password halaman bisa dipindah ke kitab_session dan lolos sebagai sesi admin.
export type SignPurpose = "session" | "pending-2fa" | "page-access" | "totp-enroll";

export function sign(purpose: SignPurpose, payload: string): string {
  return crypto.createHmac("sha256", getMasterSecret()).update(`${purpose}:${payload}`).digest("hex");
}

export function verify(purpose: SignPurpose, payload: string, signature: string): boolean {
  const expected = sign(purpose, payload);
  const sigBuf = Buffer.from(signature);
  const expectedBuf = Buffer.from(expected);
  return sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(sigBuf, expectedBuf);
}
