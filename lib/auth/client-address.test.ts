import { test } from "node:test";
import assert from "node:assert/strict";
import { addressKey } from "./client-address";

test("yang dipakai entri terakhir X-Forwarded-For, port dan bentuk IPv6-nya gak ngaruh", () => {
  for (const sama of ["203.0.113.7", "203.0.113.7:40001", " 1.1.1.1 , 203.0.113.7", "::ffff:203.0.113.7", "[::ffff:203.0.113.7]:443"]) {
    assert.equal(addressKey(sama, null), "203.0.113.7", sama);
  }
  assert.notEqual(addressKey("203.0.113.8", null), "203.0.113.7");
  for (const ngawur of ["", "unknown", "203.0.113.7, ngarang", "1.2.3.4.5"]) assert.equal(addressKey(ngawur, null), "", ngawur);
});

test("satu blok IPv6 /64 = satu pengunjung, walau nolnya disingkat", () => {
  const blok = (a: string) => addressKey(a, null);
  for (const [a, b] of [
    ["2a01:4f8:1:2::1", "2a01:4f8:1:2:ffff::9"],
    ["2a01:4f8::1", "2a01:4f8::ffff:2"],
    ["2a01:4f8::1", "2a01:4f8:0:0:a:b:c:d"],
    ["2A01:4F8:1::1", "[2a01:04f8:1:0::2]:8443"],
  ]) {
    assert.equal(blok(a), blok(b), `${a} vs ${b}`);
  }
  assert.notEqual(blok("2a01:4f8:1:2::1"), blok("2a01:4f8:1:3::1"));
  assert.notEqual(blok("2001::5:6:7:8:9"), blok("2001::6:6:7:8:9")); // grup ke-4 beda
});

test("di belakang Cloudflare: alamat pengunjungnya dari CF-Connecting-IP, dari yang lain header itu diabaikan", () => {
  for (const edge of ["172.68.1.5", "104.23.9.9", "162.158.88.1", "2606:4700::6810:1", "2a06:98c0::1"]) {
    assert.equal(addressKey(edge, "198.51.100.7"), "198.51.100.7", edge);
    assert.equal(addressKey(`9.9.9.9, ${edge}`, "198.51.100.7"), "198.51.100.7", edge);
    assert.equal(addressKey(edge, null), addressKey(edge, "ngarang"), "tanpa header yang sah: alamat edge-nya");
  }
  for (const bukan of ["203.0.113.7", "2001:db8::1", "10.0.0.5"]) {
    assert.equal(addressKey(bukan, "198.51.100.7"), addressKey(bukan, null), bukan);
  }
});
