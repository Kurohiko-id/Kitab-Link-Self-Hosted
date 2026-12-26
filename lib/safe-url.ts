import dns from "node:dns";
import { BlockList, isIP, type LookupFunction } from "node:net";

// Alamat yang gak boleh dihubungi server: link-local (tempat metadata cloud kayak 169.254.169.254),
// "unspecified", dan dua alamat metadata di luar itu (Alibaba, AWS IPv6). localhost/LAN SENGAJA
// dibolehin: webhook ke n8n/Home Assistant di mesin yang sama itu pemakaian sah self-hosted.
const BLOCKED = new BlockList();
BLOCKED.addSubnet("0.0.0.0", 8);
BLOCKED.addSubnet("169.254.0.0", 16);
BLOCKED.addAddress("100.100.100.200");
BLOCKED.addAddress("::", "ipv6");
BLOCKED.addSubnet("fe80::", 10, "ipv6");
BLOCKED.addAddress("fd00:ec2::254", "ipv6");

function assertAllowedIp(ip: string): void {
  if (BLOCKED.check(ip, isIP(ip) === 6 ? "ipv6" : "ipv4")) throw new Error("Alamat URL tidak diizinkan.");
}

// Ngecek skema + alamat IP yang ditulis langsung. Nama host dicek belakangan sama safeLookup.
export function assertSafeUrl(raw: string | URL): URL {
  const url = new URL(raw);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Skema URL harus http/https.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) assertAllowedIp(host);
  return url;
}

// Dipasang di koneksinya sendiri (opsi `lookup` node:http). Kalau DNS-nya dicek terpisah sebelum
// nyambung, jawaban yang dipakai nyambung bisa beda dari yang dicek (DNS rebinding).
export const safeLookup: LookupFunction = (host, options, callback) => {
  dns.lookup(host, options, (err, address, family) => {
    try {
      if (!err) for (const a of [address].flat()) assertAllowedIp(typeof a === "string" ? a : a.address);
    } catch (blocked) {
      return callback(blocked as Error, "");
    }
    callback(err, address, family);
  });
};
