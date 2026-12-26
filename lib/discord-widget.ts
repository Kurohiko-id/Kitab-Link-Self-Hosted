// Endpoint publik Discord (gak butuh bot token/OAuth) -- server pemilik cuma perlu
// nyalain "Enable Server Widget" di Server Settings > Widget miliknya sendiri. Kalau
// widget-nya dimatiin atau ID salah, endpoint ini balikin 403/404 -- ditangkep, gak nge-crash
// halaman publik (widget-nya diem aja, gak dirender, lihat components/discord-widget.tsx).
const WIDGET_ENDPOINT = (guildId: string) => `https://discord.com/api/guilds/${guildId}/widget.json`;

export type DiscordWidgetMember = { id: string; username: string; avatarUrl: string | null; status: string };
export type DiscordWidgetChannel = { id: string; name: string };
export type DiscordWidgetData = {
  name: string;
  instantInvite: string | null;
  presenceCount: number;
  members: DiscordWidgetMember[];
  channels: DiscordWidgetChannel[];
};

type RawWidgetMember = { id: string; username: string; avatar_url?: string | null; status?: string };
type RawWidgetChannel = { id: string; name: string };
type RawWidgetResponse = {
  name: string;
  instant_invite?: string | null;
  presence_count?: number;
  members?: RawWidgetMember[];
  channels?: RawWidgetChannel[];
};

// 1x retry -- widget yang barusan kesetting bener ("Lewat link") kadang keliatan "gak
// muncul" padahal bukan bug UI, cuma request KE Discord.com yang sesekali gagal/timeout
// dari server kita (bukan dari device pengunjung -- fetch-nya selalu di server, jadi HP vs
// PC gak ngaruh). Gak ada retry sebelumnya -> 1 hiccup = widget diem selamanya buat page view itu.
//
// null = widget-nya emang gak aktif, undefined = Discord-nya lagi gak bisa dihubungi.
const FETCH_TIMEOUT_MS = 5000;

async function fetchWidgetJson(guildId: string): Promise<RawWidgetResponse | null | undefined> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      // no-store: cache bawaan Next ngebuang `signal` pas nyegarin data lama, jadi Discord yang macet
      // ninggalin satu koneksi gantung per kunjungan. Cache-nya di bawah.
      const res = await fetch(WIDGET_ENDPOINT(guildId), { cache: "no-store", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (res.ok) return await res.json();
      // 404 = server-nya gak ada, 403 kode 50004 = widget-nya dimatiin. 403 lain (mis. server ini lagi
      // diblokir Discord) dihitung gangguan.
      if (res.status === 404 || (res.status === 403 && (await res.json()).code === 50004)) return null;
    } catch {
      // lanjut ke percobaan berikutnya (atau berhenti kalau ini percobaan terakhir)
    }
    if (attempt === 0) await new Promise((r) => setTimeout(r, 400));
  }
  return undefined;
}

// 60 detik -- data member/online count berubah tiap detik di Discord, tapi widget ini bukan chat
// realtime, cukup "hampir live" tanpa bikin tiap page view mukul API Discord. Yang gagal dicoba lagi
// sesudah 10 detik. Per server Discord cuma ada satu panggilan yang jalan bareng.
const FRESH_MS = 60_000;
const RETRY_MS = 10_000;
type CachedWidget = { json: RawWidgetResponse | null; freshUntil: number; loading: Promise<void> | null };
const cache = new Map<string, CachedWidget>();

async function cachedWidgetJson(guildId: string): Promise<RawWidgetResponse | null> {
  let widget = cache.get(guildId);
  if (!widget) cache.set(guildId, (widget = { json: null, freshUntil: 0, loading: null }));
  const entry = widget;
  if (!entry.loading && Date.now() >= entry.freshUntil) {
    entry.loading = fetchWidgetJson(guildId).then((json) => {
      if (json !== undefined) entry.json = json; // gagal: data terakhir tetap dipakai
      entry.freshUntil = Date.now() + (json ? FRESH_MS : RETRY_MS);
      entry.loading = null;
    });
  }
  // Yang udah punya data gak perlu nunggu, disegarin di belakang.
  if (!entry.json) await entry.loading;
  return entry.json;
}

export async function fetchDiscordWidgetData(guildId: string): Promise<DiscordWidgetData | null> {
  const json = await cachedWidgetJson(guildId);
  if (!json) return null;
  return {
    name: json.name,
    instantInvite: json.instant_invite ?? null,
    presenceCount: json.presence_count ?? json.members?.length ?? 0,
    members: (json.members ?? []).map((m) => ({
      id: m.id,
      username: m.username,
      avatarUrl: m.avatar_url ?? null,
      status: m.status ?? "online",
    })),
    channels: (json.channels ?? []).map((c) => ({ id: c.id, name: c.name })),
  };
}
