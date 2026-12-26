import { headers } from "next/headers";
import { BlockList, isIP } from "node:net";

// https://www.cloudflare.com/ips/ -- jarang banget berubah. Blok yang belum ada di sini cuma bikin yang
// kehitung alamat server Cloudflare-nya, bukan pengunjungnya.
const CLOUDFLARE = new BlockList();
for (const block of [
  "173.245.48.0/20",
  "103.21.244.0/22",
  "103.22.200.0/22",
  "103.31.4.0/22",
  "141.101.64.0/18",
  "108.162.192.0/18",
  "190.93.240.0/20",
  "188.114.96.0/20",
  "197.234.240.0/22",
  "198.41.128.0/17",
  "162.158.0.0/15",
  "104.16.0.0/13",
  "104.24.0.0/14",
  "172.64.0.0/13",
  "131.0.72.0/22",
  "2400:cb00::/32",
  "2606:4700::/32",
  "2803:f800::/32",
  "2405:b500::/32",
  "2405:8100::/32",
  "2a06:98c0::/29",
  "2c0f:f248::/32",
]) {
  const [net, prefix] = block.split("/");
  CLOUDFLARE.addSubnet(net, Number(prefix), net.includes(":") ? "ipv6" : "ipv4");
}

// "1.2.3.4:5678", "[2001:db8::1]:443", "::ffff:1.2.3.4" -> alamatnya doang. Bukan alamat IP -> "".
function bareAddress(raw: string): string {
  const ip = raw
    .trim()
    .replace(/^\[(.*)\](?::\d+)?$/, "$1")
    .replace(/^(\d+\.\d+\.\d+\.\d+):\d+$/, "$1")
    .replace(/^::ffff:(?=\d+\.)/i, "");
  return isIP(ip) ? ip : "";
}

// Satu pelanggan IPv6 dapet satu blok /64, jadi dihitung per blok, bukan per alamat.
function block64(ip: string): string {
  if (isIP(ip) !== 6) return ip;
  const [head, tail] = ip.split("::").map((part) => (part ? part.split(":") : []));
  const groups = tail ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail] : head;
  return groups.slice(0, 4).map((g) => Number.parseInt(g, 16).toString(16)).join(":");
}

// Alamat pengunjung, buat rate limit. Diambil dari entri TERAKHIR X-Forwarded-For: itu yang ditulis
// proxy terdekat, entri di depannya bisa dikarang pengirimnya. Tanpa proxy, isinya alamat koneksinya
// (lib/body-guard.ts). Kalau yang nyambung ke proxy itu server Cloudflare, alamat pengunjungnya ada di
// CF-Connecting-IP. Header itu juga bisa dikarang, jadi cuma dipercaya dari alamat Cloudflare.
export function addressKey(forwardedFor: string, cfConnectingIp: string | null): string {
  const last = bareAddress(forwardedFor.split(",").at(-1)!);
  const viaCloudflare = last !== "" && CLOUDFLARE.check(last, isIP(last) === 6 ? "ipv6" : "ipv4");
  return block64((viaCloudflare && bareAddress(cfConnectingIp ?? "")) || last);
}

export async function clientAddress(): Promise<string> {
  const h = await headers();
  return addressKey(h.get("x-forwarded-for") ?? "", h.get("cf-connecting-ip"));
}
