import { beforeEach, describe, expect, it, vi } from "vitest";
import { PHRASES } from "@type-burst/phrase-content";
import { collectWords, loadWords } from "./wordCollection";

describe("ことば図鑑", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    });
  });

  it("新しい言葉だけを増やし、知らない言葉は無視する", () => {
    const [a, b] = [PHRASES[0]!.displayText, PHRASES[1]!.displayText];
    expect(collectWords([a, a, "出題にない言葉"])).toEqual({ added: [a], owned: 1 });
    expect(collectWords([a, b])).toEqual({ added: [b], owned: 2 });
    expect(loadWords().size).toBe(2);
  });

  it("壊れた保存データでも空から始められる", () => {
    localStorage.setItem("typeblast.words.v1", "{壊れた");
    expect(loadWords().size).toBe(0);
  });
});
