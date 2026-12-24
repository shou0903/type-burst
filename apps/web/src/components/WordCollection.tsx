import { useMemo } from "react";
import { PHRASES } from "@type-burst/phrase-content";
import { TOTAL_WORDS, WORD_TIERS, loadWords, type WordGain } from "../wordCollection";

/** 結果画面: 今回はじめて打ち切った言葉 */
export function WordGainCard({ gain }: { gain: WordGain }): JSX.Element {
  const shown = gain.added.slice(-6).reverse();
  return (
    <section className="f-card words-card" aria-label="ことば図鑑">
      <div className="words-head">
        <h2>ことば図鑑</h2>
        <span>
          <b className="f-num">{gain.owned}</b> / {TOTAL_WORDS}
        </span>
      </div>
      <span className="words-track" aria-hidden="true">
        <span style={{ width: `${(gain.owned / TOTAL_WORDS) * 100}%` }} />
      </span>
      {gain.added.length > 0 ? (
        <>
          <p>今回はじめて打った言葉が{gain.added.length}個</p>
          <ul className="words-caps">
            {shown.map((text) => <li key={text}>{text}</li>)}
            {gain.added.length > shown.length && <li className="words-more">ほか{gain.added.length - shown.length}個</li>}
          </ul>
        </>
      ) : (
        <p>
          {gain.owned === 0
            ? "打ち切った言葉が、ここに集まっていきます。"
            : "今回は新しい言葉がありませんでした。難易度を変えると、まだ打っていない言葉に出会えます。"}
        </p>
      )}
    </section>
  );
}

/** 成長記録: これまでに打ち切った言葉の一覧 */
export function WordCollectionSection(): JSX.Element {
  const words = useMemo(loadWords, []);
  return (
    <section className="fa-section" aria-labelledby="fa-words-title">
      <div className="f-band fa-band">
        <h2 id="fa-words-title">ことば図鑑</h2>
        <span className="fa-band-note">
          打ち切ったことのある言葉 {words.size} / {TOTAL_WORDS}
        </span>
      </div>
      <div className="fa-section-body words-book">
        {WORD_TIERS.map(({ id, label }) => {
          const all = PHRASES.filter((p) => p.tier === id);
          const owned = all.filter((p) => words.has(p.id));
          return (
            <details key={id}>
              <summary>
                <b>{label}</b>
                <span className="words-track" aria-hidden="true">
                  <span style={{ width: `${(owned.length / Math.max(1, all.length)) * 100}%` }} />
                </span>
                <span className="f-num">{owned.length} / {all.length}</span>
              </summary>
              {owned.length > 0 ? (
                <ul className="words-caps">{owned.map((p) => <li key={p.id}>{p.displayText}</li>)}</ul>
              ) : (
                <p>まだありません。遊んで打ち切ると、ここに並びます。</p>
              )}
            </details>
          );
        })}
      </div>
    </section>
  );
}
