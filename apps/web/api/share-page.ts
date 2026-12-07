import type { VercelRequest, VercelResponse } from "@vercel/node";
import { SHARE_ID_PATTERN, escapeHtml, getRedis, shareMetaKey } from "./_shared/shareStore.js";
import {
  HOME_SHARE_TARGET,
  isChallengeShareTarget,
  isDailyShareTarget,
  normalizeShareTarget,
} from "../shareTarget.js";

/**
 * 共有リンク /r/<id> の実体(D-091)。
 *
 * 役割は2つ。
 * 1. SNSのクローラーにOGPを返し、記録入りのリンクカードを出させる
 * 2. 開いた人をその場でプレイへ送り込む(獲得導線の着地点)
 *
 * SPA側でルーティングしない理由: OGPはクローラーがJSを実行しない前提のため、
 * サーバーがHTMLの時点でmetaタグを埋めている必要がある。
 *
 * robotsはnoindex,follow。ユーザー生成の結果ページが大量に索引されると
 * 中身の薄いページばかりが並びサイト全体の評価を下げるため。
 */

const ORIGIN = "https://type-burst.com";

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const id = single(req.query.id);
  if (!SHARE_ID_PATTERN.test(id)) {
    res.redirect(302, "/");
    return;
  }

  let title = "TYPE BURST の記録";
  let description =
    "打ち切ったブロックが爆発する日本語タイピングゲーム。登録不要・完全無料でPCブラウザから遊べます。";
  let found = false;
  let targetPath: ReturnType<typeof normalizeShareTarget> = HOME_SHARE_TARGET;

  try {
    const meta = await getRedis().hgetall(shareMetaKey(id));
    if (meta && meta.title) {
      title = meta.title;
      description = meta.description ?? description;
      targetPath = normalizeShareTarget(meta.targetPath);
      found = true;
    }
  } catch {
    // Redis障害時も着地ページ自体は返す。共有リンクが死んだ体験にはしない。
  }

  const imageUrl = found ? `${ORIGIN}/api/share-image?id=${id}` : `${ORIGIN}/og-image-v4.png`;

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=300, s-maxage=3600");
  res.status(200).send(renderHtml({ id, title, description, imageUrl, found, targetPath }));
}

export function renderHtml(input: {
  id: string;
  title: string;
  description: string;
  imageUrl: string;
  found: boolean;
  targetPath: ReturnType<typeof normalizeShareTarget>;
}): string {
  const title = escapeHtml(input.title);
  const description = escapeHtml(input.description);
  const imageUrl = escapeHtml(input.imageUrl);
  const pageTitle = `${title}｜TYPE BURST`;
  const targetPath = escapeHtml(input.targetPath);
  const dailyTarget = isDailyShareTarget(input.targetPath);
  const challengeTarget = isChallengeShareTarget(input.targetPath);
  // ボタンの文言は、押した先で実際に起きることだけを書く。
  const ctaLabel = challengeTarget
    ? "同じ盤面で勝負する"
    : dailyTarget
      ? "今日の2分勝負に挑戦"
      : "TYPE BURSTで遊ぶ";
  const lede = challengeTarget
    ? "このリンクを開いた人は、記録を出した人とまったく同じ盤面から始まるサバイバルで勝負できます。スコアをこえたら勝ち。順位はこのリンクの中だけで競います。"
    : dailyTarget
      ? "今日のチャレンジは、全員が同じ盤面に挑む2分勝負です。登録なしで、すぐに順位に参加できます。"
      : "TYPE BURST は、日本語をローマ字で打ってブロックを消し、同じ色をつなげて連鎖させるタイピング×連鎖パズルです。";

  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="theme-color" content="#ECEEF1" />
<title>${escapeHtml(pageTitle)}</title>
<meta name="description" content="${description}" />
<meta name="robots" content="noindex,follow" />
<link rel="canonical" href="${ORIGIN}/r/${input.id}" />
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:ital,wght@0,700;1,800&family=Murecho:wght@500;700;900&display=swap" />

<meta property="og:type" content="article" />
<meta property="og:locale" content="ja_JP" />
<meta property="og:site_name" content="TYPE BURST" />
<meta property="og:title" content="${title}" />
<meta property="og:description" content="${description}" />
<meta property="og:url" content="${ORIGIN}/r/${input.id}" />
<meta property="og:image" content="${imageUrl}" />
<meta property="og:image:secure_url" content="${imageUrl}" />
<meta property="og:image:type" content="${input.found ? "image/jpeg" : "image/png"}" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:image:alt" content="${title}" />

<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${title}" />
<meta name="twitter:description" content="${description}" />
<meta name="twitter:image" content="${imageUrl}" />
<meta name="twitter:image:alt" content="${title}" />

<style>
*,*::before,*::after{box-sizing:border-box}
html,body{margin:0;padding:0}
body{
  min-height:100vh;background:#ECEEF1;color:#0B0D12;
  font-family:"Murecho","Yu Gothic UI","Hiragino Sans","Meiryo",system-ui,sans-serif;
  display:flex;flex-direction:column;align-items:center;padding:28px 20px 56px;
}
.rp-shell{width:100%;max-width:760px;display:flex;flex-direction:column;align-items:center;gap:24px}
.rp-brand{display:inline-flex;align-items:center;gap:12px;text-decoration:none;color:#0B0D12}
.rp-brand img{width:40px;height:40px;border-radius:8px;display:block}
.rp-brand span{font-family:"Barlow Condensed","Arial Narrow",Arial,sans-serif;font-style:italic;font-weight:800;font-size:30px;letter-spacing:.01em}
.rp-card{width:100%;background:#fff;line-height:0;box-shadow:inset 0 0 0 1px rgba(11,13,18,.12)}
.rp-card img{width:100%;height:auto;display:block}
.rp-kicker{margin:0;font-size:14px;font-weight:700;color:#1238E8}
.rp-headline{margin:-12px 0 0;text-align:center;font-size:clamp(21px,4.4vw,28px);line-height:1.5;font-weight:900}
.rp-lede{margin:0;text-align:center;color:#2A2E36;font-size:clamp(14px,3vw,16px);line-height:1.85;font-weight:500;max-width:36em}
.rp-cta{
  display:inline-flex;align-items:center;justify-content:center;gap:14px;
  min-width:min(380px,100%);padding:20px 40px;background:#C6F432;color:#0B0D12;
  font-size:clamp(17px,3.6vw,20px);font-weight:900;text-decoration:none;
  clip-path:polygon(0 0,100% 0,calc(100% - 14px) 100%,0 100%);
  transition:transform .15s ease;
}
.rp-cta:hover{transform:translateY(-2px)}
.rp-cta:focus-visible{outline:3px solid #1238E8;outline-offset:4px}
.rp-cta small{font-weight:700;font-size:.72em;color:#2A2E36}
.rp-features{list-style:none;margin:0;padding:0;display:grid;gap:8px;width:100%;grid-template-columns:repeat(auto-fit,minmax(160px,1fr))}
.rp-features li{display:flex;align-items:center;gap:10px;padding:12px 14px;background:#fff;font-size:14px;font-weight:700;color:#2A2E36}
.rp-features b{font-size:15px}
.rp-g1{color:#08875C}.rp-g2{color:#1E4BF0}.rp-g3{color:#C08E06}.rp-g4{color:#D8341C}
.rp-note{margin:0;text-align:center;color:#5B616E;font-size:13px;line-height:1.8;font-weight:500}
.rp-note a{color:#1238E8;font-weight:700}
@media (max-width:560px){body{padding:22px 16px 44px}.rp-shell{gap:20px}}
@media (prefers-reduced-motion:reduce){.rp-cta{transition:none}.rp-cta:hover{transform:none}}
</style>
</head>
<body>
<div class="rp-shell">
  <a class="rp-brand" href="/"><img src="/icon-512.png" alt="" width="40" height="40" /><span>TYPE BURST</span></a>

  <div class="rp-card">
    <img src="${imageUrl}" width="1200" height="630" alt="${title}" />
  </div>

  ${challengeTarget ? '<p class="rp-kicker">勝負リンク・同じ盤面で勝負</p>' : ""}
  <h1 class="rp-headline">${title}</h1>
  <p class="rp-lede">${lede}</p>

  <a class="rp-cta" href="${targetPath}">${ctaLabel}<small>無料・登録不要</small></a>

  <ul class="rp-features">
    <li><b class="rp-g1">◆</b>4段階の難易度</li>
    <li><b class="rp-g2">●</b>毎日のチャレンジ</li>
    <li><b class="rp-g3">★</b>苦手キーの分析</li>
    <li><b class="rp-g4">▲</b>スコアランキング</li>
  </ul>

  <p class="rp-note">
    プレイには物理キーボードが必要です。スマートフォンでご覧の場合は、PCでのアクセスをおすすめします。<br />
    <a href="/about.html">ゲームの詳しい紹介を見る</a>
  </p>
</div>
</body>
</html>`;
}

function single(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}
