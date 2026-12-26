import { test } from "node:test";
import assert from "node:assert/strict";
import { assertSafeUrl } from "./safe-url";

test("alamat metadata cloud (dalam bentuk tulisan apa pun) & skema non-http ditolak", () => {
  for (const url of [
    "http://169.254.169.254/latest/meta-data",
    "http://2852039166/", // 169.254.169.254 dalam desimal
    "http://169.254.169.254./",
    "http://[::ffff:169.254.169.254]/",
    "http://[fe80::1]/",
    "http://[fd00:ec2::254]/",
    "http://100.100.100.200/",
    "http://0.0.0.0/",
    "http://0.0.0.1/",
    "http://[::]/",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "bukan url",
  ]) {
    assert.throws(() => assertSafeUrl(url), url);
  }
});

test("localhost, LAN, IP publik, dan nama host lolos", () => {
  for (const url of ["http://127.0.0.1:5678/webhook", "http://192.168.1.5/", "https://1.1.1.1/", "https://contoh.test/x"]) {
    assert.equal(assertSafeUrl(url).href, url);
  }
});
