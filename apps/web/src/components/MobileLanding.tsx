import { useEffect, useRef, useState } from "react";
import { AttractBoard } from "./AttractBoard";
import { MobileRankingPreview } from "./MobileRankingPreview";
import { currentAttribution, trackBehaviorEvent, trackBehaviorEventOnce } from "../behaviorTelemetry";
import { captureContentAttribution } from "../seoAttribution";
import "./MobileLanding.css";

type CopyState = "idle" | "copied" | "error";

/** スマホでは遊べないため、読んで役に立つページへつなぐ(検索エンジンもスマホ表示でリンクをたどる) */
const MOBILE_READS: ReadonlyArray<{ href: string; title: string; note: string }> = [
  { href: "/guides/romaji-chart.html", title: "ローマ字表(新しいつづり方・印刷用)", note: "2025年改定に対応。A4で印刷できます" },
  { href: "/guides/romaji-worksheet.html", title: "ローマ字練習プリント", note: "小学生向け・答えつきで無料印刷" },
  { href: "/guides/romaji-n-input.html", title: "「ん」のローマ字は n？nn？", note: "書くときと打つときの違い" },
  { href: "/guides/romaji-spelling-revision.html", title: "ローマ字のつづり方が変わった", note: "2025年の改定で何が変わったか" },
  { href: "/guides/keyboard-symbols.html", title: "キーボードの記号の打ち方一覧", note: "読み方と出し方、ずれるときの直し方" },
  { href: "/guides/typing-chars-per-minute.html", title: "タイピングは1分間に何文字で速い？", note: "検定の合格ラインと学生の平均" },
  { href: "/guides/student-typing-average.html", title: "小学生・中学生のタイピング平均", note: "文部科学省の最新調査から" },
  { href: "/guides/typing-battle-with-friends.html", title: "友達とタイピングで対戦する方法", note: "同じ問題でスコア勝負" },
  { href: "/guides/blind-touch-practice.html", title: "ブラインドタッチの練習法", note: "手元を見ずに打てるまでの手順" },
];

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const handler = (): void => setReduced(mq.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);
  return reduced;
}

/** navigator.clipboard が使えない環境向けのフォールバック(古いWebView等) */
function legacyCopy(text: string): boolean {
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

/** 幅が足りないだけのパソコンか。スマホ・タブレットには「画面を広げる」案内を出さない */
function isNarrowPcWindow(): boolean {
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)) return false;
  return window.matchMedia("(hover: hover) and (pointer: fine)").matches;
}

/**
 * TikTok等からのモバイル流入向けランディングページ(D-057)。
 * ゲーム自体はPC専用(物理キーボード前提)のため、モバイル訪問者を
 * そのまま案内なしで弾いていた従来の`narrow-guard`(SmallScreenGuard.tsx)を
 * 置き換える。目的はモバイルでの離脱を防ぎ、後日PCで遊んでもらうこと。
 */
export function MobileLanding(): JSX.Element {
  const [narrowPc] = useState(isNarrowPcWindow);
  const reducedMotion = usePrefersReducedMotion();
  const [copyState, setCopyState] = useState<CopyState>("idle");
  const [rankingOpen, setRankingOpen] = useState(false);
  const screenTrackedRef = useRef(false);
  const shareSupported = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const handoffAvailability: "native_share" | "copy_only" = shareSupported
    ? "native_share"
    : "copy_only";

  useEffect(() => {
    captureContentAttribution();
    const attribution = currentAttribution();
    trackBehaviorEventOnce(
      `content-entry:${attribution.source}:${attribution.path}`,
      "content_entry",
      attribution,
    );
    if (!screenTrackedRef.current) {
      screenTrackedRef.current = true;
      trackBehaviorEvent("screen_view", {
        screen: narrowPc ? "narrow_window" : "mobile_handoff",
        context: "home",
      });
    }
  }, []);

  useEffect(() => {
    if (copyState === "idle") return;
    const id = window.setTimeout(() => setCopyState("idle"), 2200);
    return () => window.clearTimeout(id);
  }, [copyState]);

  const handleCopy = async (): Promise<void> => {
    const url = window.location.href;
    trackBehaviorEvent("mobile_handoff", {
      action: "copy",
      availability: handoffAvailability,
      status: "started",
    });
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setCopyState("copied");
        trackBehaviorEvent("mobile_handoff", {
          action: "copy",
          availability: handoffAvailability,
          status: "success",
        });
      } else if (legacyCopy(url)) {
        setCopyState("copied");
        trackBehaviorEvent("mobile_handoff", {
          action: "copy",
          availability: handoffAvailability,
          status: "success",
        });
      } else {
        setCopyState("error");
        trackBehaviorEvent("mobile_handoff", {
          action: "copy",
          availability: handoffAvailability,
          status: "error",
        });
      }
    } catch {
      const copied = legacyCopy(url);
      setCopyState(copied ? "copied" : "error");
      trackBehaviorEvent("mobile_handoff", {
        action: "copy",
        availability: handoffAvailability,
        status: copied ? "success" : "error",
      });
    }
  };

  const handleShare = async (): Promise<void> => {
    trackBehaviorEvent("mobile_handoff", {
      action: "share",
      availability: "native_share",
      status: "started",
    });
    try {
      await navigator.share({
        title: "TYPE BURST",
        text: "日本語を打ってブロックを爆破する連鎖パズル「TYPE BURST」。PCで無料・登録不要で遊べます。",
        url: window.location.href,
      });
      trackBehaviorEvent("mobile_handoff", {
        action: "share",
        availability: "native_share",
        status: "success",
      });
    } catch (error) {
      // ユーザーによる共有キャンセルは失敗扱いにせず、改善指標上は別状態にする。
      const cancelled =
        typeof DOMException !== "undefined" &&
        error instanceof DOMException &&
        error.name === "AbortError";
      trackBehaviorEvent("mobile_handoff", {
        action: "share",
        availability: "native_share",
        status: cancelled ? "cancel" : "error",
      });
    }
  };

  const copyLabel =
    copyState === "copied" ? "コピーしました!" : copyState === "error" ? "コピーできませんでした" : "URLをコピー";
  const primaryActionLabel = shareSupported ? "自分に送る（LINEなど）" : copyLabel;
  const primaryAction = shareSupported ? handleShare : handleCopy;

  return (
    <div className="fm">
      <header className="fm-head">
        <img src="/icon-512.png" alt="" width={32} height={32} />
        <span className="fm-wordmark">TYPE BURST</span>
      </header>

      <div className="fm-hero">
        <p className="f-lab">日本語タイピング × 連鎖パズル</p>
        <h1 className="fm-h1">
          <span className="fm-h1-brand">TYPE BURST（タイプバースト）</span>
          <span className="fm-h1-copy">
            打って消す。
            <br />
            つなげて競う。
          </span>
        </h1>
        <p className="fm-hook">
          速さだけでなく<strong>「どこを消すか」</strong>で勝負するタイピングゲーム。
        </p>
      </div>

      {narrowPc && (
        <section className="fm-handoff" aria-labelledby="narrow-window-title">
          <h2 id="narrow-window-title" className="fm-handoff-title">
            画面を広げると、このまま遊べます
          </h2>
          <p className="fm-handoff-reason">
            ブラウザのウィンドウを大きくしてください。広げても変わらないときは、Ctrl（Macは⌘）を押しながら「−」を押すと、表示が小さくなって遊べる画面に切り替わります。
          </p>
        </section>
      )}

      <nav className="fm-nav" aria-label="サイト内メニュー">
        <a href="/about.html" onClick={() => trackBehaviorEvent("mobile_handoff", { action: "nav", availability: handoffAvailability, status: "success" })}>ゲーム紹介</a>
        <a href="/guides" onClick={() => trackBehaviorEvent("mobile_handoff", { action: "nav", availability: handoffAvailability, status: "success" })}>練習ガイド</a>
        <a href="/tools" onClick={() => trackBehaviorEvent("mobile_handoff", { action: "nav", availability: handoffAvailability, status: "success" })}>無料ツール</a>
      </nav>

      <div className="fm-feed">
        <div className="fm-feed-band">
          <span className="fm-feed-chip">自動プレイ</span>
          <b>実際のゲーム画面</b>
        </div>
        <div className="fm-feed-frame f-corners">
          <AttractBoard reducedMotion={reducedMotion} />
        </div>
      </div>

      <ul className="fm-facts">
        <li>完全無料</li>
        <li>登録不要</li>
        <li>ブラウザですぐ遊べる</li>
      </ul>

      {!narrowPc && <section className="fm-handoff" aria-labelledby="mobile-handoff-title">
        <p className="fm-handoff-kicker">スマホでは観るだけ。遊ぶのはPCで。</p>
        <h2 id="mobile-handoff-title" className="fm-handoff-title">
          この続きはPCで遊ぼう
        </h2>
        <p className="fm-handoff-reason">
          PCで開くだけ。無料・登録不要ですぐ遊べます。
          <strong>忘れないよう、今のうちに自分へ送っておこう。</strong>
        </p>
        <button type="button" className="f-btn-primary fm-cta" onClick={primaryAction}>
          {primaryActionLabel}
        </button>
        {shareSupported && (
          <button type="button" className="f-link fm-copy-link" onClick={handleCopy}>
            {copyLabel}
          </button>
        )}
        <p className="fm-copy-status" aria-live="polite">
          {copyState === "copied"
            ? "URLをコピーしました。PCへ送れば準備完了です。"
            : copyState === "error"
              ? "コピーできませんでした。共有ボタンから送ってください。"
              : "物理キーボードで連鎖を決める、本格タイピングゲームです。"}
        </p>
      </section>}

      <MobileRankingPreview expanded={rankingOpen} />
      <button
        type="button"
        className="f-btn fm-ranking-toggle"
        onClick={() => {
          const nextOpen = !rankingOpen;
          trackBehaviorEvent("mobile_handoff", {
            action: "ranking",
            availability: handoffAvailability,
            status: nextOpen ? "started" : "success",
          });
          setRankingOpen(nextOpen);
        }}
        aria-expanded={rankingOpen}
      >
        {rankingOpen ? "上位3件だけ表示する" : "ランキングを上位10件まで見る"}
      </button>

      <section className="fm-about" aria-labelledby="mobile-about-title">
        <h2 id="mobile-about-title">TYPE BURSTはこんなゲーム</h2>
        <p>
          画面に並んだ日本語のブロックをローマ字で打つと、ブロックが爆発します。同じ色がつながるとまとめて消えるので、
          速く打つだけでなく、どこから消せば連鎖が起きるかを考えるパズルタイピングです。
        </p>
        <p>
          難易度は単語だけの初級から長文だけの神級まで4段階。CPU対戦、毎日同じ問題で競う2分間の「今日のTYPE BURST」、
          友達と同じ盤面でスコアを競う勝負リンクもあります。無料・登録不要で、PCのブラウザとキーボードがあればすぐ遊べます。
        </p>
      </section>

      <nav className="fm-reads" aria-labelledby="mobile-reads-title">
        <h2 id="mobile-reads-title">スマホでも読める練習ガイド</h2>
        <ul>
          {MOBILE_READS.map((item) => (
            <li key={item.href}>
              <a
                href={item.href}
                onClick={() => trackBehaviorEvent("mobile_handoff", { action: "nav", availability: handoffAvailability, status: "success" })}
              >
                <b>{item.title}</b>
                <span>{item.note}</span>
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <footer className="fm-footer">
        <a href="/about.html">TYPE BURST（タイプバースト）とは</a>
        <a href="/guides">練習ガイド</a>
        <a href="/tools">無料タイピング測定</a>
        <a href="/guides/editorial-policy.html">記事制作方針</a>
        <a href="/school">学校・教室向け</a>
        <a href="/contact.html">お問い合わせ</a>
        <a href="/press.html">報道関係者向け</a>
        <a href="/terms.html" target="_blank" rel="noreferrer">
          利用規約
        </a>
        <a href="/privacy.html" target="_blank" rel="noreferrer">
          プライバシーポリシー
        </a>
      </footer>
    </div>
  );
}
