import { clientAddress } from "@/lib/auth/client-address";
import { verifyPassword } from "@/lib/auth/password";
import { clearAttempts, isLockedOut, recordFailedAttempt } from "@/lib/auth/unlock-rate-limit";
import type { Dictionary } from "@/lib/i18n";

// Konfirmasi password sebelum aksi sensitif di dashboard. Dibatasi kayak login, soalnya yang mau
// dicegah justru orang yang megang sesinya tapi gak tau password-nya. Balikin pesan error, atau
// null kalau password-nya bener.
export async function reauthError(
  user: { id: number; passwordHash: string } | undefined,
  password: string,
  t: Dictionary,
  wrongPassword: string = t.settings.currentPasswordWrong,
): Promise<string | null> {
  if (!user) return wrongPassword;
  const key = `reauth:${user.id}`;
  const client = await clientAddress();
  if (isLockedOut(key, client)) return t.login.tooManyAttemptsError;
  recordFailedAttempt(key, true, client); // sebelum verifikasi, alasannya sama kayak di login()
  if (!(await verifyPassword(user.passwordHash, password))) return wrongPassword;
  clearAttempts(key, client);
  return null;
}
