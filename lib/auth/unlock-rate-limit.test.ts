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
