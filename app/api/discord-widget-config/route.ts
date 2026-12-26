import { NextResponse, type NextRequest } from "next/server";
import { hasPageAccess } from "@/lib/auth/page-session";
import { getSession } from "@/lib/auth/session";
import { getDiscordWidgetById, getPagesShowingWidget } from "@/lib/db/discord-widget";
import { fetchDiscordWidgetData } from "@/lib/discord-widget";

// ID widget berurutan, jadi gampang ditebak. Yang boleh lihat: pemiliknya (preview di dashboard),
// atau pengunjung yang emang bisa buka halaman yang lagi nampilin widget itu.
async function canSeeWidget(widgetId: number, ownerId: number): Promise<boolean> {
  if ((await getSession())?.userId === ownerId) return true;
  for (const page of await getPagesShowingWidget(widgetId)) {
    if (!page.passwordHash || (await hasPageAccess(page.id))) return true;
  }
  return false;
}

// Dipanggil dari DiscordWidgetLinkCard (client component, linkType "discord_widget") --
// link cuma nyimpen `widgetId` (referensi LIVE, bukan snapshot), jadi tiap render butuh
// tarik config aslinya (guildId/style/toggle) dari DB dulu di sini (route handler = server
// context beneran, LinkCard sendiri gak bisa query DB langsung soalnya bisa ke-render dari
// preview dashboard yang client-side). Sekalian fetch data Discord-nya di sini juga (KECUALI
// style "iframe", gak butuh widget.json sama sekali) biar client cukup 1x fetch aja.
export async function GET(req: NextRequest) {
  const widgetIdRaw = req.nextUrl.searchParams.get("widgetId") ?? "";
  const widgetId = Number(widgetIdRaw);
  if (!/^[1-9]\d{0,14}$/.test(widgetIdRaw)) {
    return NextResponse.json({ error: "invalid widgetId" }, { status: 400 });
  }

  const widget = await getDiscordWidgetById(widgetId);
  // Widget kehapus, lagi dimatiin manual (isEnabled), ATAU gak boleh dilihat -- semuanya
  // "not found" di sini, biar DiscordWidgetLinkCard cukup ngecek res.ok lalu diem aja.
  if (!widget || !widget.isEnabled || !(await canSeeWidget(widget.id, widget.ownerId))) {
    return NextResponse.json({ error: "widget not found" }, { status: 404 });
  }

  const config = {
    guildId: widget.guildId,
    style: widget.style,
    title: widget.title,
    showMemberCount: widget.showMemberCount,
    showAvatars: widget.showAvatars,
    showVoiceChannels: widget.showVoiceChannels,
    showJoinButton: widget.showJoinButton,
    width: widget.width,
    height: widget.height,
  };

  if (widget.style === "iframe") {
    return NextResponse.json({ config, data: null });
  }

  const data = await fetchDiscordWidgetData(widget.guildId);
  return NextResponse.json({ config, data });
}
