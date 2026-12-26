// Warna CSS apa pun jadi bentuk yang bisa ditambahin alpha buat gradient kanvas. fillStyle ngubah warna
// yang sah jadi "#rrggbb" (atau "rgba(...)" kalau udah transparan) dan ngabaiin yang ngawur, jadi yang
// kepakai `fallback`. Nempelin "cc" langsung ke warnanya cuma sah buat hex 6 digit -- "#fff", "teal", atau
// "rgb(...)" bikin addColorStop throw, dan itu matiin animasinya atau satu tab Theme sekalian.
export function canvasColor(ctx: CanvasRenderingContext2D, color: string | undefined, fallback: string, alpha = ""): string {
  ctx.fillStyle = fallback;
  if (color) ctx.fillStyle = color;
  const solid = String(ctx.fillStyle);
  return solid.startsWith("#") ? solid + alpha : solid;
}
