import { and, eq, getTableColumns, isNull, or } from "drizzle-orm";
import { db } from "./index";
import { discordWidgets, linkGroups, links, pages } from "./schema";
import { parseDiscordWidgetId } from "@/lib/link-render";

export type DiscordWidgetRow = typeof discordWidgets.$inferSelect;

export async function getDiscordWidgetsForPage(pageId: number): Promise<DiscordWidgetRow[]> {
  return db.select().from(discordWidgets).where(eq(discordWidgets.pageId, pageId));
}

// Dipake buat render widget "inline" -- linkType discord_widget nyimpen id row ini di kolom
// url (lihat lib/link-render.ts parseDiscordWidgetId), dipanggil dari
// app/api/discord-widget-config/route.ts (route handler, bukan langsung dari LinkCard yang
// bisa ke-render client-side), yang juga ngecek siapa yang boleh lihat.
export async function getDiscordWidgetById(id: number): Promise<(DiscordWidgetRow & { ownerId: number }) | null> {
  const [row] = await db
    .select({ ...getTableColumns(discordWidgets), ownerId: pages.userId })
    .from(discordWidgets)
    .innerJoin(pages, eq(discordWidgets.pageId, pages.id))
    .where(eq(discordWidgets.id, id))
    .limit(1);
  return row ?? null;
}

// Halaman yang lagi NAMPILIN widget ini: link-nya aktif dan grupnya kelihatan (syaratnya sama
// kayak findVisibleLink). Bisa lebih dari satu, link hasil impor backup nunjuk widget yang sama.
export async function getPagesShowingWidget(widgetId: number): Promise<{ id: number; passwordHash: string | null }[]> {
  const rows = await db
    .select({ id: pages.id, passwordHash: pages.passwordHash, url: links.url })
    .from(links)
    .innerJoin(pages, eq(links.pageId, pages.id))
    .leftJoin(linkGroups, eq(links.groupId, linkGroups.id))
    .where(
      and(
        eq(links.linkType, "discord_widget"),
        eq(links.isActive, true),
        or(isNull(links.groupId), eq(linkGroups.isVisible, true)),
      ),
    );
  return rows.filter((row) => parseDiscordWidgetId(row.url) === widgetId);
}

// Dipake public-page-body.tsx -- widget mode "floating" dirender LANGSUNG di situ (posisi
// tetap layar), beda dari mode "inline" yang nunggu ketemu link bertipe discord_widget.
export async function getFloatingDiscordWidgetsForPage(pageId: number): Promise<DiscordWidgetRow[]> {
  return db
    .select()
    .from(discordWidgets)
    .where(
      and(eq(discordWidgets.pageId, pageId), eq(discordWidgets.placementMode, "floating"), eq(discordWidgets.isEnabled, true)),
    );
}
