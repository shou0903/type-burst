import { describe, expect, it } from "vitest";
import { DAILY_SHARE_TARGET, HOME_SHARE_TARGET, normalizeShareTarget } from "../../shareTarget";
import { renderHtml } from "../../api/share-page";

const base = {
  id: "Abcd2345Efgh",
  title: "デイリーチャレンジ 123,456点",
  description: "今日の共通盤面で勝負",
  imageUrl: "https://type-burst.com/og-image-v4.png",
  found: true,
};

describe("share result landing page", () => {
  it("sends daily-result visitors to today's common challenge", () => {
    const html = renderHtml({ ...base, targetPath: DAILY_SHARE_TARGET });

    expect(html).toContain('href="/?mode=daily&amp;source=share#play"');
    expect(html).toContain("今日の2分勝負に挑戦");
  });

  it("keeps legacy and non-daily shares pointed at home", () => {
    const html = renderHtml({ ...base, targetPath: HOME_SHARE_TARGET });

    expect(html).toContain('<a class="rp-cta" href="/">TYPE BURSTで遊ぶ');
    expect(html).not.toContain("mode=daily");
  });

  it("sends challenge-link visitors to the same board", () => {
    const html = renderHtml({ ...base, targetPath: normalizeShareTarget("/?challenge=abcdefghij&source=share#play") });

    expect(html).toContain('href="/?challenge=abcdefghij&amp;source=share#play"');
    expect(html).toContain("同じ盤面で勝負する");
  });
});
