import { describe, expect, it } from "vitest";
// @ts-expect-error 静的ページ用の素のJavaScriptなので型定義はない
import { classifyTyped } from "../public/guides/input-check.js";

describe("入力チェック(K と A を押した結果の見分け)", () => {
  it.each([
    ["か", "ok"],
    ["のち", "kana"],
    ["の", "kana"],
    ["KA", "caps"],
    ["ＫＡ", "caps"],
    ["ｋａ", "zenkaku"],
    ["カ", "katakana"],
    ["ka", "off"],
    ["2a", "number"],
    ["２あ", "number"],
  ])("%s → %s", (typed, expected) => {
    expect(classifyTyped(typed)).toBe(expected);
  });

  it("1文字目だけのときは判定を待つ", () => {
    for (const typed of ["", "k", "K", "ｋ"]) expect(classifyTyped(typed)).toBe("pending");
    expect(classifyTyped("さ")).toBe("unknown");
  });
});
