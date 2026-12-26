import { test } from "node:test";
import assert from "node:assert/strict";
import v8 from "node:v8";
import vm from "node:vm";
import { clearAttempts, isLockedOut, recordFailedAttempt } from "./unlock-rate-limit";

test("terkunci setelah 8 percobaan, per key, dan kebuka lagi kalau sukses", () => {
  for (let i = 0; i < 7; i++) recordFailedAttempt("login:a");
  assert.equal(isLockedOut("login:a"), false);
  recordFailedAttempt("login:a");
  assert.equal(isLockedOut("login:a"), true);
  assert.equal(isLockedOut("login:b"), false);
  clearAttempts("login:a");
  assert.equal(isLockedOut("login:a"), false);
});

test("per klien: yang nebak ngawur kekunci sendiri, alamat lain tetep bisa", () => {
  for (let i = 0; i < 8; i++) recordFailedAttempt("login:pemilik", true, "1.1.1.1");
  assert.equal(isLockedOut("login:pemilik", "1.1.1.1"), true);
  assert.equal(isLockedOut("login:lain", "1.1.1.1"), true, "ganti username gak ngasih jatah baru");
  assert.equal(isLockedOut("page:7", "1.1.1.1"), false, "jenis percobaan lain dihitung sendiri");
  assert.equal(isLockedOut("login:pemilik", "2.2.2.2"), false);
});

test("per klien: hitungan tiap halaman sendiri-sendiri", () => {
  for (let i = 0; i < 8; i++) recordFailedAttempt("page:4", true, "4.4.4.4");
  assert.equal(isLockedOut("page:4", "4.4.4.4"), true);
  assert.equal(isLockedOut("page:5", "4.4.4.4"), false, "salah di halaman 4 gak ngunci halaman 5");
  recordFailedAttempt("page:5", true, "4.4.4.4");
  clearAttempts("page:5", "4.4.4.4"); // berhasil buka halaman 5
  assert.equal(isLockedOut("page:4", "4.4.4.4"), true, "jatah nebak halaman 4 gak balik lagi");
});

test("tebakan dari banyak alamat tetep ada batasnya: akun 40, halaman 200, yang lain gak ikut kekunci", () => {
  for (const [target, lain, batas] of [
    ["login:target", "login:lain", 40],
    ["reauth:1", "reauth:2", 40],
    ["reset-request:target", "reset-request:lain", 40],
    ["page:20", "page:21", 200],
  ] as const) {
    for (let i = 1; i < batas; i++) recordFailedAttempt(target, true, `10.0.0.${i}`);
    assert.equal(isLockedOut(target, "9.9.9.9"), false, `${target} belum sampai ${batas}`);
    recordFailedAttempt(target, true, "10.0.1.1");
    assert.equal(isLockedOut(target, "9.9.9.9"), true, target);
    assert.equal(isLockedOut(lain, "9.9.9.9"), false, lain);
  }
});

test("sukses cuma nyabut hitungan klien itu, tebakan salah dari yang lain tetep kehitung", () => {
  for (let i = 0; i < 199; i++) recordFailedAttempt("page:8", true, `10.1.0.${i}`);
  for (let i = 0; i < 100; i++) {
    recordFailedAttempt("page:8", true, "3.3.3.3"); // pengunjung sah: dicatat dulu, dicabut sesudah sukses
    clearAttempts("page:8", "3.3.3.3");
  }
  assert.equal(isLockedOut("page:8", "3.3.3.3"), false);
  recordFailedAttempt("page:8", true, "10.1.0.199");
  assert.equal(isLockedOut("page:8", "3.3.3.3"), true);
});

test("banjir username ngarang gak ngereset hitungan akun/page yang beneran ada", () => {
  for (let i = 0; i < 8; i++) {
    recordFailedAttempt("page:1");
    recordFailedAttempt("login:ngarang", false);
  }
  for (let i = 0; i < 10_000; i++) recordFailedAttempt(`login:acak${i}`, false);
  assert.equal(isLockedOut("page:1"), true);
  assert.equal(isLockedOut("login:ngarang"), false); // batas MAX_KEYS tetap jalan
});

test("username raksasa gak ditahan di memori", () => {
  v8.setFlagsFromString("--expose-gc");
  const gc = vm.runInNewContext("gc") as () => void;
  gc();
  const before = process.memoryUsage().heapUsed;
  for (let i = 0; i < 20; i++) recordFailedAttempt(`login:${i}${"x".repeat(5_000_000)}`, false);
  gc();
  const grownMb = (process.memoryUsage().heapUsed - before) / 1e6;
  assert.ok(grownMb < 10, `memori naik ${grownMb.toFixed(0)}MB dari 100MB username`);
});
