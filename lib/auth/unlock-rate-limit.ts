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
//
// `client` (alamat pengunjung) bikin hitungannya dua: per klien (ketat), dan gabungan semua klien
// (longgar). Tanpa itu, 8 tebakan ngawur dari siapa pun ngunci pemiliknya juga.
// ponytail: penyerang dengan banyak alamat masih bisa nyampe batas gabungan dan ngunci semua orang
// 5 menit. Kalau kejadian, kecualiin browser yang pernah berhasil login (cookie perangkat).
const MAX_ATTEMPTS = 8;
const MAX_ATTEMPTS_ALL_CLIENTS = 40;
// Halaman ber-password dibuka banyak orang, jadi puluhan salah ketik dalam 5 menit itu wajar. Kalau
// batasnya sama kayak akun, halaman yang lagi rame nolak pengunjung yang password-nya bener.
const MAX_ATTEMPTS_ALL_VISITORS = 200;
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

function reached(rawKey: string, limit: number): boolean {
  const key = hashKey(rawKey);
  const entry = attempts.get(key);
  if (!entry) return false;
  if (Date.now() - entry.windowStart > WINDOW_MS) {
    attempts.delete(key);
    return false;
  }
  return entry.count >= limit;
}

// Login dihitung per JENIS, bukan per akun: ganti-ganti username gak ngasih jatah baru, padahal tiap
// tebakan (username ngarang sekalipun) makan satu hitungan argon2. Halaman & akun dihitung sendiri-sendiri:
// salah di satu halaman gak ngunci halaman lain, dan unlock satu halaman gak ngereset tebakan ke yang lain.
const perClient = (rawKey: string, client: string) => `${rawKey.startsWith("login:") ? "login" : rawKey}@${client}`;

export function isLockedOut(rawKey: string, client?: string): boolean {
  if (client === undefined) return reached(rawKey, MAX_ATTEMPTS);
  const allClients = rawKey.startsWith("page:") ? MAX_ATTEMPTS_ALL_VISITORS : MAX_ATTEMPTS_ALL_CLIENTS;
  return reached(perClient(rawKey, client), MAX_ATTEMPTS) || reached(rawKey, allClients);
}

// `known` = subjeknya beneran ada di DB (akun/page). Yang ini gak pernah digusur: kalau bisa,
// banjir username ngarang tinggal dipakai buat ngereset hitungan akun/page yang lagi ditebak.
export function recordFailedAttempt(rawKey: string, known = true, client?: string): void {
  if (client !== undefined) recordFailedAttempt(perClient(rawKey, client), known);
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

// Dipanggil sesudah sukses. Yang dicabut dari hitungan gabungan cuma sebanyak percobaan klien ini, jadi
// tebakan salah dari klien lain tetap kehitung (di login salah ketik username-nya ikut kecabut, maksimal 7).
export function clearAttempts(rawKey: string, client?: string): void {
  const key = hashKey(rawKey);
  if (client === undefined) {
    attempts.delete(key);
    return;
  }
  const mine = hashKey(perClient(rawKey, client));
  const shared = attempts.get(key);
  if (shared) shared.count = Math.max(0, shared.count - (attempts.get(mine)?.count ?? 0));
  attempts.delete(mine);
}
