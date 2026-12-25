import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { SESSION_COOKIE, readSignedToken } from "@/lib/auth/signed-cookie";

// Karena ada proxy.ts, Next nahan SELURUH body di memori (sampai proxyClientMaxBodySize,
// 20mb) di path mana pun, SEBELUM kode app sempet ngecek login. 45 koneksi anonim yang bodynya
// gak diselesaiin = ~1 GB RAM. Angka 20mb-nya gak bisa diturunin (upload file link & import theme
// emang segitu), dan batas per-path di reverse proxy gak nolong: POST anonim ke /dashboard juga
// dibuffer. Jadi disaring di sini: body gede cuma buat request yang cookie sesinya sah.
//
// Yang wajar dikirim tanpa login cuma form kecil (login, setup, reset, unlock page) + JSON API token.
export const MAX_ANON_BODY_BYTES = 64 * 1024;

// Cuma tanda tangan + kadaluwarsa, sengaja gak cek sessionVersion ke DB: ini nyaring ukuran,
// bukan otorisasi -- yang itu tetep getSession().
function hasSessionCookie(req: IncomingMessage): boolean {
  const prefix = `${SESSION_COOKIE}=`;
  return (req.headers.cookie ?? "")
    .split(/;\s*/)
    .some((c) => c.startsWith(prefix) && readSignedToken("session", c.slice(prefix.length)) !== null);
}

const TOO_LARGE = "Request body too large. Sign in again, then retry.";

function reject(res: ServerResponse) {
  // Koneksinya jangan langsung diputus: klien/proxy yang masih ngirim bakal kena ECONNRESET dan
  // jawaban ini gak pernah kebaca. Sisa bodynya dibaca lalu dibuang (gak numpuk di memori), dan
  // kalau berhenti ngirim, koneksinya ditutup keepAliveTimeout (sekitar 6 detik).
  res.shouldKeepAlive = true;
  // x-action-redirect = cara Next sendiri ngirim redirect() dari server action. Tanpa ini, nyimpen
  // gambar pas sesinya udah habis bikin tombolnya macet, bukan pindah ke halaman login.
  res.writeHead(413, {
    "Content-Type": "text/plain",
    "Content-Length": TOO_LARGE.length,
    "x-action-redirect": "/login;push",
  });
  res.end(TOO_LARGE);
}

// false = udah dijawab 413 di sini, jangan diterusin ke Next.
function allowBody(req: IncomingMessage, res: ServerResponse): boolean {
  const chunked = req.headers["transfer-encoding"] !== undefined;
  const length = Number(req.headers["content-length"] ?? 0);
  if ((!chunked && length <= MAX_ANON_BODY_BYTES) || hasSessionCookie(req)) return true;
  if (!chunked) {
    reject(res);
    return false;
  }

  // Chunked gak ngumumin ukurannya, jadi dihitung sambil lewat. Gak boleh ditolak mentah-mentah:
  // proxy kayak Cloudflare Tunnel bisa ngirim form login biasa sebagai chunked.
  let seen = 0;
  const push = req.push;
  req.push = function (chunk, encoding) {
    seen += chunk?.length ?? 0;
    if (seen <= MAX_ANON_BODY_BYTES) return push.call(this, chunk, encoding);
    if (!res.headersSent) reject(res);
    // Body-nya habis, tapi Next masih nunggu sisanya (gak pernah diterusin). Nutup koneksi = dia berhenti.
    if (chunk === null) req.socket.destroySoon();
    return true;
  };
  return true;
}

// Server http-nya dibikin Next sendiri dan gak ada hook resmi sebelum body dibuffer, jadi nempel
// di Server.prototype.emit (cara yang sama dipakai instrumentasi http OpenTelemetry).
export function installBodyGuard(): void {
  const emit = http.Server.prototype.emit;
  http.Server.prototype.emit = function (this: http.Server, event: string | symbol, ...args: unknown[]): boolean {
    if (event === "request" && !allowBody(args[0] as IncomingMessage, args[1] as ServerResponse)) return true;
    return Reflect.apply(emit, this, [event, ...args]);
  };
}
