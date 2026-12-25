import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth/session";
import { hasPageAccess } from "@/lib/auth/page-session";
import { recordLinkClick } from "@/lib/db/analytics";
import { getReferrerHost, getDeviceType, getCountryFromHeaders } from "@/lib/analytics-capture";
import { getLinkHref } from "@/lib/link-render";
import { getBaseUrl } from "@/lib/public-page-meta";
import { findVisibleLink, type PublicLink } from "@/lib/db/board";

// Semua klik link di halaman publik lewat sini dulu (bukan langsung ke URL asli) ->
// satu tempat buat nyatet analytics klik sebelum redirect ke tujuan sebenarnya. Ini
// alasan LinkCard nunjuk ke sini, bukan langsung ke href final (lihat lib/link-render.ts).
export async function GET(req: NextRequest, { params }: { params: Promise<{ linkId: string }> }) {
  const { linkId } = await params;
  const id = Number(linkId);
  if (!Number.isFinite(id)) {
    return new NextResponse("Not found", { status: 404 });
  }

  const row = await findVisibleLink(id);
  if (!row) {
    return new NextResponse("Not found", { status: 404 });
  }
  const { link, page } = row;

  // ID link berurutan -> tanpa ini tujuan link di page ber-password bisa ditelusuri dari luar.
  // Pemiliknya sendiri boleh (klik dari preview dashboard).
  if (page.passwordHash && !(await hasPageAccess(page.id)) && (await getSession())?.userId !== page.userId) {
    return new NextResponse("Not found", { status: 404 });
  }

  recordLinkClick(link.pageId, link.id, {
    referrer: getReferrerHost(req.headers.get("referer")),
    deviceType: getDeviceType(req.headers.get("user-agent")),
    country: getCountryFromHeaders(req.headers),
  });

  const publicLink: PublicLink = {
    id: link.id,
    title: link.title,
    url: link.url,
    description: link.description,
    thumbnailPath: link.thumbnailPath,
    styleOverride: null, // cuma buat hitung href, gaya gak dipakai di sini
    imageHideBorder: link.imageHideBorder,
    imageHideBackground: link.imageHideBackground,
    imageShowTitle: link.imageShowTitle,
    imageShowContent: link.imageShowContent,
    imageContentPath: link.imageContentPath,
    imageRadius: link.imageRadius,
    imageShadow: link.imageShadow,
    displayStyle: link.displayStyle,
    icon: link.icon,
    linkType: link.linkType,
    featured: link.featured,
    utmSource: link.utmSource,
    utmMedium: link.utmMedium,
    utmCampaign: link.utmCampaign,
    iconPosition: link.iconPosition,
  };
  const { href } = getLinkHref(publicLink);
  // href bisa relatif ("/uploads/...") buat file upload sendiri -> resolve ke absolute.
  // getBaseUrl() (bukan req.url) -- di belakang reverse proxy (Caddy), req.url standalone
  // server bisa balik ke HOSTNAME/PORT container sendiri (0.0.0.0:3000) alih-alih domain
  // asli, sama kayak bug yang udah diperbaiki di app/dashboard/preview/[token]/route.ts.
  const base = await getBaseUrl();
  // url link bisa kosong/ngaco (mis. dari file backup yang di-import) -> new URL throw.
  // Jangan sampai 500; tolak dengan 404 aja (link itu emang gak bisa diklik).
  let target: URL;
  try {
    target = new URL(href, base);
  } catch {
    return new NextResponse("Not found", { status: 404 });
  }
  return NextResponse.redirect(target, { status: 302 });
}
