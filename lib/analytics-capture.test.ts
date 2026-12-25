import { test } from "node:test";
import assert from "node:assert/strict";
import { getCampaignSource, getCountryFromHeaders, getReferrerHost } from "./analytics-capture";

test("getCampaignSource: di-cap 64 char, di-trim, array ambil elemen pertama, kosong -> null", () => {
  assert.equal(getCampaignSource({ utm_source: "x".repeat(200) })?.length, 64);
  assert.equal(getCampaignSource({ ref: "  instagram  " }), "instagram");
  assert.equal(getCampaignSource({ utm_source: ["ig", "tiktok"] }), "ig");
  assert.equal(getCampaignSource({ utm_source: "   " }), null);
  assert.equal(getCampaignSource({}), null);
});

test("getCountryFromHeaders: cuma 2 huruf yang lolos (di-uppercase), sisanya null", () => {
  assert.equal(getCountryFromHeaders(new Headers({ "cf-ipcountry": "id" })), "ID");
  assert.equal(getCountryFromHeaders(new Headers({ "x-vercel-ip-country": "US" })), "US");
  assert.equal(getCountryFromHeaders(new Headers({ "cf-ipcountry": "x".repeat(5000) })), null); // spoof panjang
  assert.equal(getCountryFromHeaders(new Headers({ "cf-ipcountry": "USA" })), null); // 3 huruf
  assert.equal(getCountryFromHeaders(new Headers({ "cf-ipcountry": "1!" })), null); // non-alfabet
  assert.equal(getCountryFromHeaders(new Headers()), null);
});

test("getReferrerHost: hostname tanpa www, di-cap 255, URL invalid -> null", () => {
  assert.equal(getReferrerHost("https://www.instagram.com/x?y=1"), "instagram.com");
  assert.equal(getReferrerHost("bukan-url"), null);
  assert.equal(getReferrerHost(null), null);
});
