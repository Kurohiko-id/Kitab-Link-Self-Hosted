import { NextResponse, type NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { pages } from "@/lib/db/schema";

// Next.js 16 ganti nama "middleware.ts" -> "proxy.ts" (export function "proxy", bukan
// "middleware" lagi) -- proxy defaultnya jalan di Node.js runtime (bukan Edge), jadi
// better-sqlite3 (native binding, sync) aman dipakai langsung di sini.

// Admin/auth cuma boleh diakses lewat host yang BUKAN custom domain page (biasanya domain
// utama/IP server) -- kalau salah satu custom domain kena kompromise/salah konfig DNS-nya,
// itu gak otomatis buka akses ke dashboard.
const ADMIN_PREFIXES = ["/dashboard", "/login", "/setup", "/api"];

function isAdminPath(pathname: string): boolean {
  return ADMIN_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

// Cuma 2 sub-path publik yang beneran butuh di-rewrite ke bentuk berslug -- sisanya
// (/uploads/*, /r/*, /_next/*, dll) udah jalan APA ADANYA tanpa perlu tau domain custom-nya,
// gak boleh ke-prefix slug (bakal 404 kalau dipaksa).
function resolveSlugPath(pathname: string, slug: string): string | null {
  if (pathname === "/") return `/${slug}`;
  if (pathname === "/privacy") return `/${slug}/privacy`;
  return null;
}

// Skrip inline cuma jalan kalau bawa nonce request ini, jadi skrip sisipan (XSS) diblokir browser.
// Gaya, gambar, dan font sengaja dibuka: atribut style dipakai di mana-mana, dan Custom CSS pemilik
// boleh nunjuk ke luar. frame-src juga: link tipe "embed" isinya URL bebas.
// upgrade-insecure-requests JANGAN ditambah: install tanpa HTTPS (IP:3000) jadi gak bisa muat apa pun.
function contentSecurityPolicy(nonce: string, pathname: string): string {
  const isDev = process.env.NODE_ENV === "development"; // React dev butuh eval, HMR butuh websocket
  return [
    "default-src 'self'",
    // cloudflareinsights: Cloudflare nyisipin skrip statistiknya sendiri ke situs yang lewat dia.
    `script-src 'self' 'nonce-${nonce}' https://static.cloudflareinsights.com${isDev ? " 'unsafe-eval'" : ""}`,
    `connect-src 'self' https://cloudflareinsights.com${isDev ? " ws:" : ""}`,
    "style-src * 'unsafe-inline'",
    "img-src * data: blob:",
    "font-src * data:",
    "frame-src *",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // Halaman publik boleh ditempel di situs lain. Login & dashboard enggak (clickjacking).
    ...(isAdminPath(pathname) ? ["frame-ancestors 'none'"] : []),
  ].join("; ");
}

export async function proxy(request: NextRequest) {
  const nonce = crypto.randomUUID();
  const csp = contentSecurityPolicy(nonce, request.nextUrl.pathname);
  // Next baca nonce-nya dari header request ini, terus masang sendiri ke semua skripnya.
  // x-nonce buat skrip kita sendiri di app/layout.tsx.
  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", csp);
  headers.set("x-nonce", nonce);

  const response = await route(request, { request: { headers } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

async function route(request: NextRequest, init: { request: { headers: Headers } }): Promise<NextResponse> {
  const host = request.headers.get("host")?.split(":")[0]?.toLowerCase() ?? "";
  if (!host) return NextResponse.next(init);

  const [page] = await db
    .select({ id: pages.id, slug: pages.slug, domainVerified: pages.domainVerified })
    .from(pages)
    .where(and(eq(pages.domainType, "custom_domain"), eq(pages.domainValue, host)))
    .limit(1);

  if (!page) return NextResponse.next(init);

  const { pathname } = request.nextUrl;
  if (isAdminPath(pathname)) {
    return new NextResponse("Not found", { status: 404 });
  }

  // Ke-hit sama sekali lewat host ini = bukti DNS + reverse proxy operator udah beneran
  // ngarah kesini -- tandain verified sekali doang (query berikutnya udah domainVerified
  // true, gak nulis ulang tiap request).
  if (!page.domainVerified) {
    await db.update(pages).set({ domainVerified: true }).where(eq(pages.id, page.id));
  }

  const rewritePath = resolveSlugPath(pathname, page.slug);
  if (!rewritePath) return NextResponse.next(init);

  const url = request.nextUrl.clone();
  url.pathname = rewritePath;
  return NextResponse.rewrite(url, init);
}

export const config = {
  // uploads/r dikeluarin juga -- resolveSlugPath gak pernah nge-rewrite path itu (selalu
  // NextResponse.next() apa adanya), jadi query SQLite di proxy buat path itu percuma dan
  // kepanggil tiap gambar/redirect link dimuat. Verifikasi domain (domainVerified) tetep
  // ke-trigger normal dari request root "/" yang emang selalu ada di kunjungan page asli.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|robots.txt|uploads/|r/).*)"],
};
