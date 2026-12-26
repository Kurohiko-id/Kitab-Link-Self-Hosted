import { test } from "node:test";
import assert from "node:assert/strict";
import { buildAnalyticsCsv } from "./analytics-export";
import type { CrossPageAnalytics } from "./db/analytics";

test("teks dari pengunjung gak bisa jadi rumus di Excel/Sheets, angka & teks biasa utuh", () => {
  const referrers = ['=HYPERLINK("https://evil.test","klik")', "+1", "-1", "@SUM(1)", "\t=1", "\r=1", "instagram.com", 'a"b,c', "a\rb"];
  const csv = buildAnalyticsCsv(
    {
      totalViews: 5,
      totalClicks: 0,
      chartSeries: [{ label: "12-25", views: 5, clicks: 0 }],
      topLinks: [{ title: "=cmd()", pageSlug: "a", clicks: 1 }],
      topPages: [],
      referrers: referrers.map((label) => ({ label, count: 3 })),
      devices: [],
      countries: [],
    } as unknown as CrossPageAnalytics,
    "all pages",
  );
  const baris = csv.slice(csv.indexOf("Referrer,Views\n") + 15).split("\n");
  assert.deepEqual(baris.slice(0, 5), [`"'=HYPERLINK(""https://evil.test"",""klik"")",3`, "'+1,3", "'-1,3", "'@SUM(1),3", `"'\t=1",3`]);
  assert.deepEqual(baris.slice(5, 9), [`"'\r=1",3`, "instagram.com,3", `"a""b,c",3`, `"a\rb",3`]);
  assert.ok(csv.includes("\n'=cmd(),/a,1\n"));
  assert.ok(csv.includes("\nTotal Views,5\n") && csv.includes("\n12-25,5,0\n"));
});

// Excel berbahasa Indonesia mecah CSV di ";", bukan di ",". Tanda kutip cuma berlaku di awal sel.
function pecah(baris: string, pemisah: string): string[] {
  const sel = [""];
  let kutip = false;
  for (let i = 0; i < baris.length; i++) {
    const c = baris[i];
    if (kutip && c === '"' && baris[i + 1] === '"') sel[sel.length - 1] += baris[++i];
    else if (c === '"' && (kutip || sel.at(-1) === "")) kutip = !kutip;
    else if (c === pemisah && !kutip) sel.push("");
    else sel[sel.length - 1] += c;
  }
  return sel;
}

test("rumus sesudah ; atau tab juga gak jadi sel sendiri, apa pun pemisah yang dipakai Excel-nya", () => {
  const label = ["x;=1+1", "x;=cmd|' /C calc'!A0", "ig\t=1+1", 'a";=1+1', "=1;=1", "biasa;saja"];
  const csv = buildAnalyticsCsv(
    {
      totalViews: 0,
      totalClicks: 0,
      chartSeries: [],
      topLinks: [],
      topPages: [],
      referrers: label.map((l) => ({ label: l, count: 3 })),
      devices: [],
      countries: [],
    } as unknown as CrossPageAnalytics,
    "all pages",
  );
  const baris = csv.slice(csv.indexOf("Referrer,Views\n") + 15).split("\n").slice(0, label.length);
  for (const [i, b] of baris.entries()) {
    for (const pemisah of [",", ";", "\t"]) {
      for (const sel of pecah(b, pemisah)) assert.doesNotMatch(sel, /^[=+\-@]/, `${b} dipecah di ${JSON.stringify(pemisah)}`);
    }
    assert.equal(pecah(b, ",")[0].replace(/^'/, ""), label[i], "isinya utuh");
  }
});
