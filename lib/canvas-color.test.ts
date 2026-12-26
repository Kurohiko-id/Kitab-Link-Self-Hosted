import { test } from "node:test";
import assert from "node:assert/strict";
import { canvasColor } from "./canvas-color";

// Tiruan fillStyle: warna yang sah dibaca balik sebagai "#rrggbb" / "rgba(...)", yang ngawur diabaiin.
const SAH: Record<string, string> = { "#fff": "#ffffff", teal: "#008080", "rgba(1,2,3,.5)": "rgba(1, 2, 3, 0.5)", "#67b5bf": "#67b5bf", "#000000": "#000000" };
function kanvas(): CanvasRenderingContext2D {
  let isi = "#000000";
  return {
    get fillStyle() {
      return isi;
    },
    set fillStyle(warna: string) {
      isi = SAH[warna] ?? isi;
    },
  } as CanvasRenderingContext2D;
}

test("warna apa pun jadi bentuk yang boleh dikasih alpha, yang ngawur jadi cadangannya", () => {
  const cc = (warna: string | undefined) => canvasColor(kanvas(), warna, "#67b5bf", "cc");
  assert.deepEqual([cc("#fff"), cc("teal"), cc("rgba(1,2,3,.5)")], ["#ffffffcc", "#008080cc", "rgba(1, 2, 3, 0.5)"]);
  assert.deepEqual([cc("biruu"), cc(""), cc(undefined)], ["#67b5bfcc", "#67b5bfcc", "#67b5bfcc"]);
});
