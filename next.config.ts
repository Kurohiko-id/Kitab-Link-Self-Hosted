import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Docker runner stage cuma butuh copy .next/standalone -- gak perlu bawa node_modules
  // penuh atau source TS-nya.
  output: "standalone",
  poweredByHeader: false,

  // Content-Security-Policy ada di proxy.ts (butuh nonce per request). HSTS sengaja gak di sini:
  // itu berlaku buat semua port di host yang sama, jadi bisa matiin layanan http lain punya pemilik
  // server. Dipasang di reverse proxy-nya, lihat install.sh.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
      { source: "/(dashboard|login|setup)/:path*", headers: [{ key: "X-Frame-Options", value: "DENY" }] },
    ];
  },

  // Next.js dev server nge-block request ke aset "/_next/*" (termasuk JS chunk buat
  // hydration komponen client) kalau originnya bukan "localhost" atau hostname yang
  // di-allowlist -- makanya buka lewat IP LAN (dari HP pas testing) bikin HTML/CSS ke-load
  // normal tapi SEMUA komponen "use client" (termasuk widget Discord mode inline) gagal
  // hydrate diem-diem, useEffect-nya gak pernah jalan. Cuma efek dev mode, gak ngaruh ke
  // production (next start / Docker).
  allowedDevOrigins: ["192.168.1.151"],

  // Default Next.js buat body Server Action cuma 1MB -- foto profil/banner asli (dari HP)
  // gampang lebih gede dari itu, request-nya ditolak duluan sebelum sempet ke validasi
  // ukuran kita sendiri (MAX_OG_IMAGE_BYTES dst di settings-actions.ts, sampai 5MB).
  // 8MB kasih headroom buat overhead multipart + upload avatar&banner bareng di 1 form.
  // 20MB karena import theme v2 membawa aset base64 (batas aset 15MB + overhead).
  experimental: {
    serverActions: {
      bodySizeLimit: "20mb",
    },

    // Karena ada proxy.ts, Next nge-buffer body request di memori dan MOTONG di 10MB
    // (default) -- upload di atas itu (mis. GIF background 11MB) bikin Server Action gagal
    // "Unexpected end of form" walau bodySizeLimit di atas udah 20mb. Samain 20mb.
    // Buffer ini kejadian SEBELUM app ngecek login, jadi yang belum login disaring
    // duluan di lib/body-guard.ts (dipasang dari instrumentation.ts).
    proxyClientMaxBodySize: "20mb",

    // Default-nya Next.js nyalain beberapa compile worker PARALEL sebanyak jumlah CPU
    // core yang KEBACA (bukan yang dijatah container) -- di VPS kecil yang jalanin
    // banyak container bareng, tiap worker itu proses Node terpisah (NODE_OPTIONS heap
    // cap di Dockerfile cuma ngiket 1 proses, bukan totalnya), jadi `next build` bisa
    // nyedot RAM jauh lebih banyak dari yang keiket, bikin container tetangga starve.
    // cpus:1 maksa build serial (1 worker doang) -- lebih lambat, tapi puncak RAM-nya
    // predictable & keiket.
    cpus: 1,
  },

  // Migration files (.sql + meta/_journal.json) dibaca via fs.readFileSync di runtime
  // (instrumentation.ts), BUKAN di-import kayak modul JS -- file tracing standalone
  // Next.js gak otomatis nangkep ini, jadi harus dipaksa ikut biar gak ketinggalan
  // pas di-deploy (drizzle-kit sendiri devDependency, gak kebawa ke production install).
  outputFileTracingIncludes: {
    "/": ["./drizzle/**/*"],
  },
};

export default nextConfig;
