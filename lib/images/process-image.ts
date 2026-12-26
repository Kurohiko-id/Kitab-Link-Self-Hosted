import sharp from "sharp";

// animated=false (default) cuma ambil frame pertama GIF/WebP animasi; nyalain cuma buat
// tempat yang memang mau animasinya jalan (sekarang: background theme).
export async function processImage(input: Buffer, maxWidth: number, animated = false): Promise<Buffer> {
  return sharp(input, { animated })
    .resize({ width: maxWidth, withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer();
}

// Jumlah piksel (per frame) dari header-nya doang, gambarnya gak dibuka: file beberapa KB bisa ratusan
// megapiksel. Format selain empat ini ditolak, terutama SVG -- biayanya gak kebaca dari jumlah pikselnya.
export async function countPixels(input: Buffer): Promise<number> {
  const { format = "", width = 0, height = 0 } = await sharp(input).metadata();
  if (!["webp", "png", "jpeg", "gif"].includes(format)) throw new Error(`Format gambar tidak didukung: ${format}`);
  return width * height;
}

// Favicon SENGAJA keluar PNG (bukan webp kayak processImage) -- dukungan webp buat
// favicon masih inkonsisten di beberapa browser/OS, PNG paling aman di mana-mana.
export async function processFavicon(input: Buffer): Promise<Buffer> {
  return sharp(input)
    .resize({ width: 512, height: 512, fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
}
