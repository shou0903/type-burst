import { useEffect, useRef } from "react";
import { fingerForKey } from "../game/fingerGuide";

/**
 * 手元のキーボードの写し(D-151)。次に押すキーをライムで光らせ、押したキーは実際に沈む。
 * 画面から目を離さずにキーの場所を覚えられる。表示だけに使い、入力判定には関わらない。
 */
const ROWS: readonly string[] = ["qwertyuiop-", "asdfghjkl", "zxcvbnm"];

export function KeyboardGuide({ nextKey, typing = false }: { nextKey: string | null; typing?: boolean }): JSX.Element {
  const rootRef = useRef<HTMLDivElement>(null);
  const next = nextKey?.toLowerCase() ?? null;

  // HUDの更新は約10fpsなので、押した感じはReactを通さず直接つける
  useEffect(() => {
    const keyOf = (event: KeyboardEvent): HTMLElement | null =>
      /^[a-z-]$/i.test(event.key)
        ? rootRef.current?.querySelector<HTMLElement>(`[data-key="${event.key.toLowerCase()}"]`) ?? null
        : null;
    const down = (event: KeyboardEvent): void => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      keyOf(event)?.classList.add("is-down");
    };
    const up = (event: KeyboardEvent): void => keyOf(event)?.classList.remove("is-down");
    const release = (): void =>
      rootRef.current?.querySelectorAll(".is-down").forEach((key) => key.classList.remove("is-down"));
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", release);
    };
  }, []);

  return (
    <div className="kbd-guide">
      <div ref={rootRef} className="kbd-guide-keys" aria-hidden="true">
        {ROWS.map((row, index) => (
          <div key={row} className={`kbd-guide-row kbd-guide-row-${index}`}>
            {[...row].map((key) => (
              <span
                key={key}
                data-key={key}
                className={`kbd-guide-key${key === next ? " kbd-guide-next" : ""}${key === "f" || key === "j" ? " kbd-guide-home" : ""}`}
              >
                {key === "-" ? "ー" : key.toUpperCase()}
              </span>
            ))}
          </div>
        ))}
      </div>
      <p className="kbd-guide-finger">
        {next ? (
          <>
            次は <b>{next === "-" ? "ー" : next.toUpperCase()}</b> {fingerForKey(next) ?? ""}
          </>
        ) : (
          typing ? "言葉が1つに決まると、次のキーが光る" : "打ちはじめると、次のキーが光る"
        )}
      </p>
    </div>
  );
}
