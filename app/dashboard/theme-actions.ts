"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { pages, themes } from "@/lib/db/schema";
import { requireOwnedPage } from "@/lib/db/pages";
import { isThemeFileInUse, requireOwnedTheme, uniqueThemeName } from "@/lib/db/theme";
import { requireSession } from "@/lib/auth/require-session";
import { parseThemeTokens, type ThemeTokens } from "@/lib/theme";
import { buildThemeTokensFromForm } from "@/lib/theme-form";
import { logActivity } from "@/lib/db/activity-log";
import { convertBundleImages, isBundle, parseBundle } from "@/lib/theme-bundle";
import { deleteImage, saveFont, saveImage } from "@/lib/images/storage";
import { createImageButton, uniqueImageButtonLabel } from "@/lib/db/image-buttons";

// Klik preset di gallery -> langsung jadi entry baru di library user (gak pernah edit
// definisi preset itu sendiri), sekaligus diaktifkan buat page yang lagi dibuka.
export async function duplicateThemeAction(pageId: number, sourceTokens: ThemeTokens, sourceName: string) {
  const page = await requireOwnedPage(pageId);
  const name = await uniqueThemeName(page.userId, `${sourceName} (copy)`);
  const [created] = await db
    .insert(themes)
    .values({ userId: page.userId, name, tokensJson: JSON.stringify(sourceTokens) })
    .returning();
  await db.update(pages).set({ themeId: created.id }).where(eq(pages.id, pageId));
  logActivity(pageId, "theme_changed", created.name);
  revalidatePath("/dashboard");
  revalidatePath("/[slug]", "page");
  return created;
}

export async function setActiveThemeAction(pageId: number, themeId: number) {
  const page = await requireOwnedPage(pageId);
  const theme = await requireOwnedTheme(page.userId, themeId);
  await db.update(pages).set({ themeId }).where(eq(pages.id, pageId));
  logActivity(pageId, "theme_changed", theme.name);
  revalidatePath("/dashboard");
  revalidatePath("/[slug]", "page");
}

export async function saveThemeAction(pageId: number, themeId: number, formData: FormData) {
  const page = await requireOwnedPage(pageId);
  const existing = await requireOwnedTheme(page.userId, themeId);
  const current = parseThemeTokens(existing.tokensJson);

  const next = await buildThemeTokensFromForm(current, formData);
  const name = String(formData.get("name") ?? "").trim() || existing.name;

  await db.update(themes).set({ name, tokensJson: JSON.stringify(next) }).where(eq(themes.id, themeId));
  // Dihapus belakangan dan cuma kalau gak ada theme lain yang masih makai: hasil Duplicate berbagi
  // file yang sama, dan file theme dari orang lain bisa sengaja nyebut file milik theme kita.
  for (const key of ["backgroundImage", "customFontUrl"] as const) {
    const old = current[key];
    if (old && old !== next[key] && !(await isThemeFileInUse(old))) await deleteImage(old);
  }
  logActivity(pageId, "theme_edited", name);
  revalidatePath("/dashboard");
  revalidatePath("/[slug]", "page");
}

export async function deleteThemeLibraryAction(themeId: number) {
  const session = await requireSession();
  await requireOwnedTheme(session.userId, themeId);
  await db.delete(themes).where(eq(themes.id, themeId));
  revalidatePath("/dashboard");
  revalidatePath("/[slug]", "page");
}

export type ImportThemeResult =
  | { error: "empty" | "invalid_json" | "wrong_format" | "too_large" | "bad_asset" }
  | { error?: undefined };

export async function importThemeAction(pageId: number, formData: FormData): Promise<ImportThemeResult> {
  const page = await requireOwnedPage(pageId);

  let raw = String(formData.get("json") ?? "");
  const file = formData.get("file");
  if (file instanceof File && file.size > 0) {
    raw = await file.text();
  }
  if (!raw.trim()) return { error: "empty" };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { error: "invalid_json" };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return { error: "wrong_format" };

  let importedTokens: unknown = parsed;
  if (isBundle(parsed)) {
    const bundle = parseBundle(parsed);
    if ("error" in bundle) return { error: bundle.error };
    // Semua gambar dikonversi DULU; baru kalau semuanya valid ada yang ditulis.
    const converted = await convertBundleImages(bundle);
    if ("error" in converted) return { error: converted.error };
    const tokens: Record<string, unknown> = { ...bundle.tokens };
    if (converted.background) tokens.backgroundImage = await saveImage(converted.background, "theme-backgrounds");
    if (bundle.font) tokens.customFontUrl = await saveFont(bundle.font.data, bundle.font.ext);
    for (const button of converted.buttons) {
      const label = await uniqueImageButtonLabel(page.userId, button.label);
      await createImageButton(page.userId, label, button.webp);
    }
    importedTokens = tokens;
  }

  const next = parseThemeTokens(JSON.stringify(importedTokens));
  const name = await uniqueThemeName(page.userId, "Imported theme");
  const [created] = await db
    .insert(themes)
    .values({ userId: page.userId, name, tokensJson: JSON.stringify(next) })
    .returning();
  await db.update(pages).set({ themeId: created.id }).where(eq(pages.id, pageId));
  logActivity(pageId, "theme_changed", created.name);

  revalidatePath("/dashboard");
  revalidatePath("/[slug]", "page");
  return {};
}
