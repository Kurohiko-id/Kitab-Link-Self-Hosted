import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { pipeline } from "node:stream";
import { constants, createBrotliDecompress, createUnzip } from "node:zlib";
import { assertSafeUrl, safeLookup } from "@/lib/safe-url";

// Satu pintu buat semua request ke URL yang bisa ditentuin orang lain (feed, gambar, situs yang
// di-link, webhook). Pakai node:http, bukan fetch(): cuma di sini alamat hasil DNS bisa dicek di
// koneksinya sendiri (safeLookup). Tiap redirect dicek ulang, ukuran dan waktunya dibatasi.

export const DEFAULT_FETCH_TIMEOUT_MS = 8000;
const USER_AGENT = "Mozilla/5.0 (compatible; KitabLinkBot/1.0)";

export class ResponseTooLargeError extends Error {
  constructor(public readonly maxBytes: number) {
    super(`Response exceeds ${maxBytes} bytes`);
    this.name = "ResponseTooLargeError";
  }
}

type FetchOptions = {
  maxBytes: number; // 0 = cuma butuh status, isinya gak diunduh
  timeoutMs?: number;
  maxRedirects?: number;
  method?: "GET" | "HEAD" | "POST";
  headers?: Record<string, string>;
  body?: string;
};

function open(url: URL, { method = "GET", headers, body }: FetchOptions, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const options = {
      method,
      signal,
      lookup: safeLookup,
      headers: { "User-Agent": USER_AGENT, Accept: "*/*", "Accept-Encoding": "gzip, br", ...headers },
    };
    const req = (url.protocol === "https:" ? https : http).request(url, options, resolve).on("error", reject);
    // Jawaban 101 nutup koneksi tanpa "response" maupun "error". Tanpa ini nunggunya selamanya, dan cron
    // yang jalan satu-satu ikut berhenti.
    req.on("close", () => reject(new Error("Koneksi ditutup sebelum dijawab."))).end(body);
  });
}

// Lapis yang terakhir dipasang server dibuka duluan. Yang gak dikenal dibiarin apa adanya. Sengaja
// toleran ke gzip yang kepotong, sama kayak browser.
function decoded(res: IncomingMessage): NodeJS.ReadableStream {
  const layers = (res.headers["content-encoding"] ?? "").toLowerCase().split(",").reverse();
  if (layers.length > 5) throw new Error("Terlalu banyak lapis kompresi.");
  return layers.reduce<NodeJS.ReadableStream>((body, layer) => {
    if (/^\s*(?:(?:x-)?gzip|deflate)\s*$/.test(layer)) {
      return pipeline(body, createUnzip({ finishFlush: constants.Z_SYNC_FLUSH }), () => {});
    }
    return layer.trim() === "br" ? pipeline(body, createBrotliDecompress(), () => {}) : body;
  }, res);
}

// Lewat `maxBytes` = koneksi ditutup dan ResponseTooLargeError dilempar (BUKAN diam-diam dipotong).
// Yang dihitung ukuran sesudah didekompresi. Buffer kosong kalau statusnya bukan 2xx.
export async function fetchCapped(
  rawUrl: string,
  options: FetchOptions,
): Promise<{ ok: boolean; status: number; contentType: string; buffer: Buffer }> {
  const { maxBytes, timeoutMs = DEFAULT_FETCH_TIMEOUT_MS, maxRedirects = 20 } = options; // 20 = batasnya fetch()
  const signal = AbortSignal.timeout(timeoutMs);
  let url = assertSafeUrl(rawUrl);

  for (let hop = 0; ; hop++) {
    const res = await open(url, options, signal);
    const status = res.statusCode ?? 0;

    if (status >= 300 && status < 400 && res.headers.location) {
      res.destroy();
      if (hop === maxRedirects) throw new Error("Terlalu banyak redirect.");
      // Node baca header sebagai latin1, padahal ada server yang ngirim UTF-8 mentah ("/café").
      url = assertSafeUrl(new URL(Buffer.from(res.headers.location, "latin1").toString(), url));
      continue;
    }

    const ok = status >= 200 && status < 300;
    const contentType = res.headers["content-type"] ?? "";
    if (!ok || maxBytes === 0) {
      res.destroy();
      return { ok, status, contentType, buffer: Buffer.alloc(0) };
    }

    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of decoded(res) as AsyncIterable<Buffer>) {
      total += chunk.length;
      if (total > maxBytes) throw new ResponseTooLargeError(maxBytes); // keluar dari loop = koneksi ditutup
      chunks.push(chunk);
    }
    signal.throwIfAborted(); // tanpa Content-Length, isi yang kepotong waktu habis keliatan kayak selesai biasa
    return { ok, status, contentType, buffer: Buffer.concat(chunks) };
  }
}
