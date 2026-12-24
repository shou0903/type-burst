import { useEffect, useMemo, useRef, useState } from "react";
import { TypingAutomaton } from "@type-burst/typing-engine";

/**
 * ホームで「はじめる」とローマ字で打つと、そのまま始まる(D-151)。
 * 最初の1語を打つこと自体が、このゲームの遊び方の説明になる。
 * 判定はゲームと同じ TypingAutomaton なので、hajimeru でも hazimeru でも通る。
 */
export function TypeToStart({ onComplete, onKey }: { onComplete: () => void; onKey: () => void }): JSX.Element {
  const automaton = useRef(new TypingAutomaton("はじめる"));
  const canonical = useMemo(() => new TypingAutomaton("はじめる").getCanonicalRomaji(), []);
  const [shown, setShown] = useState({ typed: "", rest: canonical });
  const callbacks = useRef({ onComplete, onKey });
  callbacks.current = { onComplete, onKey };

  useEffect(() => {
    const handler = (event: KeyboardEvent): void => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing || event.repeat) return;
      if (!/^[a-z]$/i.test(event.key)) return;
      // 入力欄で打っている文字は横取りしない
      if (event.target instanceof HTMLElement && event.target.closest("input, select, textarea, [contenteditable]")) return;
      const current = automaton.current;
      if (!current.feed(event.key.toLowerCase()).accepted) return;
      callbacks.current.onKey();
      if (current.isAccepted()) {
        automaton.current = new TypingAutomaton("はじめる");
        setShown({ typed: "", rest: canonical });
        callbacks.current.onComplete();
        return;
      }
      setShown({ typed: current.getTypedRomaji(), rest: current.getRemainingRomaji() });
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [canonical]);

  return (
    <p className="type-start">
      <span className="type-start-keys" aria-hidden="true">
        {[...shown.typed].map((ch, index) => (
          <kbd key={`t${index}`} className="is-typed">{ch.toUpperCase()}</kbd>
        ))}
        {[...shown.rest].map((ch, index) => (
          <kbd key={`r${index}`} className={index === 0 ? "is-next" : undefined}>{ch.toUpperCase()}</kbd>
        ))}
      </span>
      <span>「はじめる」と打っても始まる</span>
    </p>
  );
}
