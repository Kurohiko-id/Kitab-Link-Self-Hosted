// Fetch yang MEMBATASI ukuran respons dan beneran membatalkan unduhan saat lewat batas.
// Bedanya sama rss-parser `parseURL`: library itu cuma `reject` pas timeout TAPI gak pernah
// `req.destroy()` -- socketnya tetep nerima byte di latar (`xml += chunk`) sampai heap habis.
// Di sini begitu akumulasi lewat `maxBytes`, controller.abort() menutup koneksi undici-nya.
//
// Catatan: ini BELUM nge-guard redirect/DNS-rebinding (lihat lib/safe-url.ts).
// Caller tetap wajib panggil assertSafeUrl(url) sebelum fetch kalau URL-nya bisa dikendalikan
// pihak luar. Helper ini fokus ke satu hal: batas ukuran + timeout yang benar-benar abort.

export const DEFAULT_FETCH_TIMEOUT_MS = 8000;

export class ResponseTooLargeError extends Error {
  constructor(public readonly maxBytes: number) {
    super(`Response exceeds ${maxBytes} bytes`);
    this.name = "ResponseTooLargeError";
  }
}

// Baca body respons sampai maksimal `maxBytes`; kalau server ngirim lebih, koneksi dibatalkan
// dan ResponseTooLargeError dilempar (BUKAN diam-diam dipotong). `res` dikembalikan supaya
// caller bisa cek `res.ok`/content-type sendiri. Body kosong untuk !ok / tanpa body.
export async function fetchCapped(
  url: string,
  opts: { maxBytes: number; timeoutMs?: number; headers?: Record<string, string> },
): Promise<{ res: Response; buffer: Buffer }> {
  const { maxBytes, timeoutMs = DEFAULT_FETCH_TIMEOUT_MS, headers } = opts;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers, redirect: "follow" });
    if (!res.ok || !res.body) {
      controller.abort();
      return { res, buffer: Buffer.alloc(0) };
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxBytes) {
        controller.abort(); // tutup socket undici -> unduhan beneran berhenti
        throw new ResponseTooLargeError(maxBytes);
      }
      chunks.push(value);
    }
    return { res, buffer: Buffer.concat(chunks) };
  } finally {
    clearTimeout(timer);
  }
}
