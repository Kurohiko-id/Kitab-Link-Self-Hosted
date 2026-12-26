import { fetchCapped } from "@/lib/fetch-capped";
import { extractYoutubeId } from "@/lib/link-render";

// Tag-nya diambil dulu satu-satu dengan panjang terbatas, baru dilihat isinya. Satu pola panjang langsung ke
// seluruh halaman bisa ngebekuin server berjam-jam kalau isinya "<meta " berulang.
const META_TAG = /<meta\b[^<>]{0,4000}>/gi;

function findOgImage(html: string): string | undefined {
  for (const [tag] of html.matchAll(META_TAG)) {
    const url = /[\s"'/]property=["']og:image["']/i.test(tag) && /[\s"'/]content=["']([^"']+)["']/i.exec(tag)?.[1];
    if (url) return url;
  }
}

const FETCH_TIMEOUT_MS = 5000;
// Situs yang di-link = pihak luar, ukurannya wajib dibatasi (lihat lib/fetch-capped.ts).
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_PAGE_BYTES = 5 * 1024 * 1024;

async function fetchImageBuffer(imageUrl: string): Promise<Buffer | null> {
  try {
    const res = await fetchCapped(imageUrl, { maxBytes: MAX_IMAGE_BYTES, timeoutMs: FETCH_TIMEOUT_MS });
    return res.ok && res.contentType.startsWith("image/") ? res.buffer : null;
  } catch {
    return null;
  }
}

// YouTube nge-deteksi request non-browser (User-Agent generik) dan balikin halaman
// stripped-down TANPA meta og:image sama sekali -- scraping HTML gak reliable buat
// YouTube. Untungnya YouTube punya CDN thumbnail publik yang gak butuh scraping sama
// sekali (sama kayak yang dipake facade embed, lihat components/youtube-facade.tsx).
// maxresdefault gak selalu ada (video lama/resolusi rendah) -> fallback ke hqdefault
// yang dijamin selalu ada buat video valid manapun.
async function fetchYoutubeThumbnail(videoId: string): Promise<Buffer | null> {
  for (const quality of ["maxresdefault", "hqdefault"]) {
    const buffer = await fetchImageBuffer(`https://img.youtube.com/vi/${videoId}/${quality}.jpg`);
    if (buffer) return buffer;
  }
  return null;
}

// Dipanggil pas admin pilih display_style "rich" tanpa thumbnail manual (otomatis),
// ATAU manual lewat tab "Auto" di link-form-modal.tsx -- hasilnya di-cache permanen ke
// links.thumbnailPath.
export async function fetchOgImageBuffer(pageUrl: string): Promise<Buffer | null> {
  const youtubeId = extractYoutubeId(pageUrl);
  if (youtubeId) {
    const thumb = await fetchYoutubeThumbnail(youtubeId);
    if (thumb) return thumb;
  }

  try {
    const res = await fetchCapped(pageUrl, {
      maxBytes: MAX_PAGE_BYTES,
      timeoutMs: FETCH_TIMEOUT_MS,
      headers: {
        // Header selengkap mungkin (bukan cuma User-Agent) -- beberapa situs nge-serve
        // halaman stripped-down (tanpa meta tag) buat request yang keliatan "bukan browser
        // asli" (mis. gak ada Accept/Accept-Language), lihat catatan YouTube di atas.
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
    if (!res.ok || !res.contentType.includes("text/html")) return null;

    const html = res.buffer.toString("utf8");
    const imageUrl = findOgImage(html);
    return imageUrl ? await fetchImageBuffer(new URL(imageUrl, pageUrl).toString()) : null;
  } catch {
    return null;
  }
}
