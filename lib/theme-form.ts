import { FONT_LIBRARY, FONT_UPLOAD_EXTENSIONS } from "@/lib/font-library";
import { splitColors, TOKEN_ENUMS, type BackgroundType, type ThemeTokens } from "@/lib/theme";
import { processImage } from "@/lib/images/process-image";
import { saveFont, saveImage } from "@/lib/images/storage";

const MAX_BACKGROUND_WIDTH = 1600;
const MAX_FONT_UPLOAD_BYTES = 5 * 1024 * 1024;

function pickEnum<T extends string>(valid: T[], raw: FormDataEntryValue | null, fallback: T): T {
  const value = String(raw ?? fallback);
  return (valid as string[]).includes(value) ? (value as T) : fallback;
}

// Parsing form theme-editor murni (gak butuh session/DB) -> dipisah dari saveThemeAction
// biar bisa dites langsung tanpa perlu request context Next (cookies()). File lama yang diganti
// dihapus sama pemanggilnya, sesudah theme-nya tersimpan.
export async function buildThemeTokensFromForm(current: ThemeTokens, formData: FormData): Promise<ThemeTokens> {
  const removeBackgroundImage = formData.get("removeBackgroundImage") === "1";
  let backgroundImage = removeBackgroundImage ? null : current.backgroundImage;

  const bgFile = formData.get("backgroundImage");
  if (bgFile instanceof File && bgFile.size > 0 && bgFile.type.startsWith("image/")) {
    const buffer = Buffer.from(await bgFile.arrayBuffer());
    const webp = await processImage(buffer, MAX_BACKGROUND_WIDTH, true);
    backgroundImage = await saveImage(webp, "theme-backgrounds");
  }

  const backgroundColors = splitColors(String(formData.get("backgroundColors") ?? ""));

  const backgroundTypeRaw = String(formData.get("backgroundType") ?? current.backgroundType);
  const backgroundType = TOKEN_ENUMS.backgroundType.includes(backgroundTypeRaw as BackgroundType)
    ? (backgroundTypeRaw as BackgroundType)
    : current.backgroundType;

  const removeCustomFont = formData.get("removeCustomFont") === "1";
  let customFontUrl = removeCustomFont ? null : current.customFontUrl;

  const fontFile = formData.get("customFont");
  if (fontFile instanceof File && fontFile.size > 0) {
    const ext = fontFile.name.split(".").pop()?.toLowerCase() ?? "";
    if (FONT_UPLOAD_EXTENSIONS.includes(ext) && fontFile.size <= MAX_FONT_UPLOAD_BYTES) {
      const buffer = Buffer.from(await fontFile.arrayBuffer());
      customFontUrl = await saveFont(buffer, ext);
    }
  }

  const fontFamilyRaw = String(formData.get("fontFamily") ?? current.fontFamily);
  const isValidFontFamily = fontFamilyRaw === "custom" || FONT_LIBRARY.some((f) => f.key === fontFamilyRaw);
  const fontFamily = isValidFontFamily ? fontFamilyRaw : current.fontFamily;

  const fontSizeRaw = Number(formData.get("fontSize"));
  const fontSize = Number.isFinite(fontSizeRaw) ? Math.min(32, Math.max(10, fontSizeRaw)) : current.fontSize;

  const fontWeightRaw = Number(formData.get("fontWeight"));
  const fontWeight = Number.isFinite(fontWeightRaw) ? Math.min(900, Math.max(100, fontWeightRaw)) : current.fontWeight;

  const letterSpacingRaw = Number(formData.get("letterSpacing"));
  const letterSpacing = Number.isFinite(letterSpacingRaw)
    ? Math.min(0.5, Math.max(-0.1, letterSpacingRaw))
    : current.letterSpacing;

  const buttonSurface = pickEnum(TOKEN_ENUMS.buttonSurface, formData.get("buttonSurface"), current.buttonSurface);
  const buttonShadow = pickEnum(TOKEN_ENUMS.buttonShadow, formData.get("buttonShadow"), current.buttonShadow);
  const buttonHover = pickEnum(TOKEN_ENUMS.buttonHover, formData.get("buttonHover"), current.buttonHover);
  const pageEntrance = pickEnum(TOKEN_ENUMS.pageEntrance, formData.get("pageEntrance"), current.pageEntrance);
  const buttonAlign = pickEnum(TOKEN_ENUMS.buttonAlign, formData.get("buttonAlign"), current.buttonAlign);

  const buttonBorderRadiusRaw = Number(formData.get("buttonBorderRadius"));
  const buttonBorderRadius = Number.isFinite(buttonBorderRadiusRaw)
    ? Math.min(9999, Math.max(0, buttonBorderRadiusRaw))
    : current.buttonBorderRadius;

  const buttonBorderWidthRaw = Number(formData.get("buttonBorderWidth"));
  const buttonBorderWidth = Number.isFinite(buttonBorderWidthRaw)
    ? Math.min(12, Math.max(0, buttonBorderWidthRaw))
    : current.buttonBorderWidth;

  const profileAvatarShape = pickEnum(TOKEN_ENUMS.profileAvatarShape, formData.get("profileAvatarShape"), current.profileAvatarShape);
  const profileBorderStyle = pickEnum(
    TOKEN_ENUMS.profileBorderStyle,
    formData.get("profileBorderStyle"),
    current.profileBorderStyle,
  );
  const profileShadow = pickEnum(TOKEN_ENUMS.profileShadow, formData.get("profileShadow"), current.profileShadow);
  const linkIconPosition = pickEnum(
    TOKEN_ENUMS.linkIconPosition,
    formData.get("linkIconPosition"),
    current.linkIconPosition,
  );
  const profileShowBanner = formData.get("profileShowBanner") === "1";
  const profileAvatarFloat = formData.get("profileAvatarFloat") === "1";
  const textShadow = formData.get("textShadow") === "1";
  const textBackdrop = formData.get("textBackdrop") === "1";

  const profileBorderWidthRaw = Number(formData.get("profileBorderWidth"));
  const profileBorderWidth = Number.isFinite(profileBorderWidthRaw)
    ? Math.min(12, Math.max(0, profileBorderWidthRaw))
    : current.profileBorderWidth;

  const textureType = pickEnum(TOKEN_ENUMS.textureType, formData.get("textureType"), current.textureType);
  const textureOpacityRaw = Number(formData.get("textureOpacity"));
  const textureOpacity = Number.isFinite(textureOpacityRaw)
    ? Math.min(1, Math.max(0, textureOpacityRaw))
    : current.textureOpacity;

  // Cuma relevan pas textureType "particle" -- lihat getTextureOverlayVars di lib/theme.ts.
  const textureColorsRaw = formData.get("textureColors");
  const textureColors = textureColorsRaw === null ? current.textureColors : splitColors(String(textureColorsRaw));
  const textureDirection = pickEnum(
    TOKEN_ENUMS.textureDirection,
    formData.get("textureDirection"),
    current.textureDirection ?? "up",
  );
  const textureDensityRaw = Number(formData.get("textureDensity"));
  const textureDensity = Number.isFinite(textureDensityRaw)
    ? Math.min(150, Math.max(6, textureDensityRaw))
    : current.textureDensity;

  const groupLabelAlign = pickEnum(TOKEN_ENUMS.groupLabelAlign, formData.get("groupLabelAlign"), current.groupLabelAlign);
  const groupLabelStyle = pickEnum(TOKEN_ENUMS.groupLabelStyle, formData.get("groupLabelStyle"), current.groupLabelStyle);
  const groupWrapBackground = formData.get("groupWrapBackground") === "1";

  const socialIconShape = pickEnum(TOKEN_ENUMS.socialIconShape, formData.get("socialIconShape"), current.socialIconShape);
  const socialIconSurface = pickEnum(
    TOKEN_ENUMS.socialIconSurface,
    formData.get("socialIconSurface"),
    current.socialIconSurface,
  );
  const socialIconRadiusRaw = Number(formData.get("socialIconRadius"));
  const socialIconRadius = Number.isFinite(socialIconRadiusRaw)
    ? Math.min(9999, Math.max(0, socialIconRadiusRaw))
    : current.socialIconRadius;

  const containerWidthRaw = Number(formData.get("containerWidth"));
  const containerWidth = Number.isFinite(containerWidthRaw)
    ? Math.min(720, Math.max(320, containerWidthRaw))
    : current.containerWidth;

  return {
    backgroundType,
    backgroundColors: backgroundColors.length > 0 ? backgroundColors : current.backgroundColors,
    backgroundImage,
    text: String(formData.get("text") ?? current.text),
    textMuted: String(formData.get("textMuted") ?? current.textMuted),
    cardBackground: String(formData.get("cardBackground") ?? current.cardBackground),
    cardBorder: String(formData.get("cardBorder") ?? current.cardBorder),
    buttonText: String(formData.get("buttonText") ?? current.buttonText),
    fontFamily,
    fontSize,
    fontWeight,
    letterSpacing,
    customFontUrl,
    buttonSurface,
    buttonBorderRadius,
    buttonBorderWidth,
    buttonShadow,
    buttonHover,
    pageEntrance,
    buttonAlign,
    profileAvatarShape,
    profileBorderStyle,
    profileBorderWidth,
    profileShadow,
    profileShowBanner,
    profileAvatarFloat,
    textShadow,
    textBackdrop,
    linkIconPosition,
    textureType,
    textureOpacity,
    textureColors,
    textureDirection,
    textureDensity,
    groupLabelAlign,
    groupLabelStyle,
    groupWrapBackground,
    socialIconShape,
    socialIconRadius,
    socialIconSurface,
    containerWidth,
  };
}
