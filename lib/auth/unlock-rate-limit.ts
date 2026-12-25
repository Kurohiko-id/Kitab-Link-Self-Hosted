import { createHash } from "node:crypto";

// Rate limit percobaan password/TOTP -- in-memory per proses, sengaja gak butuh tabel/Redis
// (skala project ini kecil, lihat CLAUDE.md). Key-nya string berprefix ("page:5", "login:x@y.com",
// "totp:12") biar namespace beda-beda gak collide walau nilai mentahnya sama.
// ponytail: reset kalau server restart, cukup buat nahan brute-force kasar di 1 proses
// yang sama, upgrade ke store persisten kalau nanti jalan multi-instance.
//
// Soal ukuran Map: username di "login:" itu input bebas. Pertumbuhannya dibatasi dua lapis:
// cleanupExpired() nyapu entry basi tiap recordFailedAttempt (jadi ukuran ~ jumlah key unik dalam
// WINDOW_MS terakhir, bukan seumur hidup proses), dan MAX_KEYS jadi batas keras kalau ada banjir
// username ngarang dalam 1 window.
const MAX_ATTEMPTS = 8;
const WINDOW_MS = 5 * 60 * 1000; // 5 menit
const MAX_KEYS = 10_000;

const attempts = new Map<string, { count: number; windowStart: number; known: boolean }>();

// Username di dalam key bisa sepanjang batas body request (20MB). Yang disimpan hash-nya, bukan
// teksnya -- kalau teksnya, puluhan login gagal aja udah ngabisin RAM sampai server mati.
function hashKey(rawKey: string): string {
  return createHash("sha256").update(rawKey).digest("base64");
}

function cleanupExpired(): void {
  const now = Date.now();
  for (const [key, entry] of attempts) {
    if (now - entry.windowStart > WINDOW_MS) attempts.delete(key);
  }
}

export function isLockedOut(rawKey: string): boolean {
  const key = hashKey(rawKey);
  const entry = attempts.get(key);
  if (!entry) return false;
  if (Date.now() - entry.windowStart > WINDOW_MS) {
    attempts.delete(key);
    return false;
  }
  return entry.count >= MAX_ATTEMPTS;
}

// `known` = subjeknya beneran ada di DB (akun/page). Yang ini gak pernah digusur: kalau bisa,
// banjir username ngarang tinggal dipakai buat ngereset hitungan akun/page yang lagi ditebak.
export function recordFailedAttempt(rawKey: string, known = true): void {
  const key = hashKey(rawKey);
  cleanupExpired();
  const entry = attempts.get(key);
  if (!entry || Date.now() - entry.windowStart > WINDOW_MS) {
    // Map iterasi urut insert, jadi yang kena duluan = yang paling lama. Cuma evict buat key baru.
    if (!entry && attempts.size >= MAX_KEYS) {
      for (const [oldKey, old] of attempts) {
        if (old.known) continue;
        attempts.delete(oldKey);
        break;
      }
    }
    attempts.set(key, { count: 1, windowStart: Date.now(), known });
    return;
  }
  entry.count += 1;
}

export function clearAttempts(rawKey: string): void {
  attempts.delete(hashKey(rawKey));
}
