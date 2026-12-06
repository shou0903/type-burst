import { useCallback, useEffect, useRef, useState } from "react";
import {
  DAILY_RANKED_ATTEMPTS,
  dailyAttempts,
  dailyBestScore,
  dailyChallengeId,
  isDailyRankedAttempt,
  type DailyProgress,
} from "../daily";
import {
  fetchDailyLeaderboard,
  type DailyLeaderboardResponse,
} from "../dailyRanking";
import type { GameMode } from "../game/GameController";
import { trackBehaviorEvent } from "../behaviorTelemetry";

interface Props {
  progress: DailyProgress;
  onStart: (mode: GameMode) => void | Promise<void>;
  starting?: boolean;
}

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

export function DailyChallengeCard({ progress, onStart, starting = false }: Props): JSX.Element {
  const [challengeId, setChallengeId] = useState(dailyChallengeId);
  const attempts = dailyAttempts(progress, challengeId);
  const remaining = Math.max(0, DAILY_RANKED_ATTEMPTS - attempts);
  const best = dailyBestScore(progress, challengeId);
  const ranked = isDailyRankedAttempt(progress, challengeId);

  useEffect(() => {
    const refreshDate = (): void => setChallengeId(dailyChallengeId());
    const timer = window.setInterval(refreshDate, 60_000);
    window.addEventListener("focus", refreshDate);
    document.addEventListener("visibilitychange", refreshDate);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshDate);
      document.removeEventListener("visibilitychange", refreshDate);
    };
  }, []);

  return (
    <section className="fd-card" aria-labelledby="fd-title">
      <div className="fd-band">
        <div>
          <span className="fd-kicker">全員同じ盤面の2分間・毎日0時に更新</span>
          <h2 id="fd-title" className="fd-title">今日のチャレンジ</h2>
        </div>
        <span className="fd-date">{formatJapaneseDate(challengeId)}</span>
      </div>

      <div className="fd-grid">
        <div className="fd-main">
          <p className="fd-description">
            盤面は最初から満杯。ボム・プリズム・TYPE BURSTを使って全部消すと、
            次の満杯の盤面がすぐ始まります。2分間、止まらずスコアを伸ばそう。
          </p>
          <ul className="fd-rules">
            <li>制限時間は2:00。最高スコアを競います</li>
            <li>ランキング挑戦は1日3回まで</li>
            <li>4回目からは練習(ランキング外)</li>
          </ul>

          <div className="fd-stats">
            <DailyStat label="今日のベスト" value={best > 0 ? best.toLocaleString("en-US") : "未挑戦"} />
            <DailyStat label="ランキング挑戦の残り" value={ranked ? `${remaining} / 3回` : "0 / 3回"} />
          </div>

          <button
            type="button"
            className="f-btn fd-start"
            disabled={starting}
            onClick={() => onStart({ type: "daily", challengeId, ranked })}
          >
            <span>{starting ? "チャレンジを準備中…" : ranked ? "今日のランキングに挑戦" : "同じ盤面で練習"}</span>
            <span className="f-num">2:00</span>
          </button>
          <p className="fd-help">
            {ranked
              ? `ランキング対象は残り${remaining}回。練習は何度でもできます`
              : "今日のランキング枠は終わりました。練習のスコアは送信されません"}
          </p>
        </div>

        <DailyLeaderboardPreview challengeId={challengeId} />
      </div>

      <div className="fd-streak">
        <div className="fd-streak-row">
          <div>
            <span className="f-lab">毎日のプレイ記録</span>
            <b>
              <span className="f-num">{progress.currentStreak}</span>日連続
            </b>
            <small>最長 {progress.bestStreak}日</small>
          </div>
          <div className="fd-protect">
            <span className="f-lab">連続記録の保護</span>
            <b>
              <span className="f-num">{progress.freezes}</span>回分
            </b>
          </div>
        </div>
        <p className="fd-streak-note">
          1日1回プレイすると連続日数が伸びます。7日続けると、
          <strong>1日休んでも記録が途切れない保護</strong>を1回もらえ、必要な日に自動で使われます。
        </p>
        <details className="fd-calendar-details">
          <summary>プレイカレンダーを見る</summary>
          <DailyCalendar progress={progress} challengeId={challengeId} />
        </details>
      </div>
    </section>
  );
}

function DailyLeaderboardPreview({ challengeId }: { challengeId: string }): JSX.Element {
  const [ranking, setRanking] = useState<DailyLeaderboardResponse | null>(null);
  const [status, setStatus] = useState<"loading" | "done" | "error">("loading");
  const [expanded, setExpanded] = useState(false);
  const pendingActionRef = useRef<"open" | "retry">("open");
  const didInitialLoadRef = useRef(false);
  const requestIdRef = useRef(0);
  const lastLoadedAtRef = useRef(0);

  const load = useCallback((force = false): void => {
    const now = Date.now();
    // ホームを表示したままの過剰な再取得を避けつつ、タブ復帰時には
    // 他のプレイヤーの結果を取り込む。手動再試行は常に許可する。
    if (!force && now - lastLoadedAtRef.current < 15_000) return;
    lastLoadedAtRef.current = now;
    const requestId = ++requestIdRef.current;
    const action = pendingActionRef.current;
    const shouldTrack = action === "retry" || !didInitialLoadRef.current;
    if (shouldTrack) {
      trackBehaviorEvent("ranking_action", { surface: "daily", action, status: "started" });
      didInitialLoadRef.current = true;
      pendingActionRef.current = "open";
    }
    setStatus("loading");
    fetchDailyLeaderboard(challengeId)
      .then((response) => {
        if (requestId !== requestIdRef.current) return;
        setRanking(response);
        setStatus("done");
        if (shouldTrack) {
          trackBehaviorEvent("ranking_action", { surface: "daily", action, status: "success" });
        }
      })
      .catch(() => {
        if (requestId !== requestIdRef.current) return;
        setStatus("error");
        if (shouldTrack) {
          trackBehaviorEvent("ranking_action", { surface: "daily", action, status: "error" });
        }
      });
  }, [challengeId]);

  useEffect(() => {
    load(true);
    const refresh = (): void => {
      if (document.visibilityState === "visible") load();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    const timer = window.setInterval(refresh, 30_000);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);

  return (
    <aside className="fd-board" aria-live="polite">
      <div className="f-band fd-board-head">
        <span>今日のランキング</span>
        <span className="fd-board-total">{ranking ? `${ranking.total.toLocaleString("en-US")}件の記録` : "集計中"}</span>
      </div>

      {status === "loading" && (
        <div className="fd-board-note" role="status" aria-live="polite">
          ランキングを読み込んでいます…
        </div>
      )}
      {status === "error" && (
        <div className="fd-board-note" role="alert" aria-live="polite">
          <p>ランキングを取得できませんでした。</p>
          <button
            type="button"
            className="f-btn"
            onClick={() => {
              pendingActionRef.current = "retry";
              load(true);
            }}
          >
            再読み込み
          </button>
        </div>
      )}
      {status === "done" && ranking?.viewer && (
        <div className="fd-mine">
          <span className="f-lab">あなたの今日の順位</span>
          <div>
            <b>
              <span className="f-num">{ranking.viewer.rank}</span>位
            </b>
            <small>／ {ranking.viewer.total.toLocaleString("en-US")}件の記録</small>
          </div>
          <div className="fd-mine-details">
            <span>上位 {ranking.viewer.percentile.toFixed(1)}%</span>
            <span>
              {ranking.viewer.scoreToNext === null
                ? "現在1位"
                : `次の順位まであと ${ranking.viewer.scoreToNext.toLocaleString("en-US")}点`}
            </span>
          </div>
        </div>
      )}
      {status === "done" && ranking && !ranking.viewer && (
        <div className="fd-board-note">
          {ranking.total > 0
            ? "挑戦後、あなたの順位・上位割合・次の順位までの点差がここに表示されます。"
            : "まだ記録はありません。今日最初のランカーになろう！"}
        </div>
      )}

      {status === "done" && ranking && ranking.entries.length > 0 && (
        <ol className={`fd-list${expanded ? " is-expanded" : ""}`}>
          {ranking.entries.slice(0, expanded ? 100 : 5).map((entry) => (
            <li key={`${entry.rank}-${entry.nickname}`}>
              <span className={`fd-rank f-num${entry.rank === 1 ? " fd-rank-top" : ""}`}>{entry.rank}</span>
              <span className="fd-name">{entry.nickname}</span>
              <b className="f-num">{entry.score.toLocaleString("en-US")}</b>
            </li>
          ))}
        </ol>
      )}
      {status === "done" && ranking && ranking.entries.length > 5 && (
        <button
          type="button"
          className="f-link fd-expand"
          onClick={() => setExpanded((current) => !current)}
          aria-expanded={expanded}
        >
          {expanded
            ? "ランキングを閉じる"
            : `ランキングをもっと見る（上位100件中・全${ranking.total.toLocaleString()}件）`}
        </button>
      )}
    </aside>
  );
}

function DailyStat({ label, value }: { label: string; value: string }): JSX.Element {
  return (
    <div className="fd-stat">
      <span className="f-lab">{label}</span>
      <b>{value}</b>
    </div>
  );
}

function DailyCalendar({
  progress,
  challengeId,
}: {
  progress: DailyProgress;
  challengeId: string;
}): JSX.Element {
  const [yearPart, monthPart] = challengeId.split("-");
  const year = Number(yearPart ?? "1970");
  const month = Number(monthPart ?? "1");
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const cells: Array<number | null> = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, index) => index + 1),
  ];

  return (
    <div className="fd-calendar">
      <div className="fd-calendar-title">
        {year}年{month}月
      </div>
      <div className="fd-calendar-grid">
        {WEEKDAYS.map((weekday) => (
          <span className="fd-weekday" key={weekday}>{weekday}</span>
        ))}
        {cells.map((day, index) => {
          if (day === null) return <span key={`blank-${index}`} />;
          const date = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
          const played = progress.playedDates.includes(date);
          const protectedDay = progress.protectedDates.includes(date);
          const today = date === challengeId;
          return (
            <span
              key={date}
              className={`fd-day${played ? " played" : ""}${protectedDay ? " protected" : ""}${today ? " today" : ""}`}
              title={played ? "プレイ済み" : protectedDay ? "連続記録を保護した日" : ""}
              aria-label={`${day}日${played ? " プレイ済み" : protectedDay ? " 連続記録を保護" : ""}`}
            >
              {day}
            </span>
          );
        })}
      </div>
      <div className="fd-calendar-note">
        <span className="fd-key fd-key-played" aria-hidden="true" />プレイした日
        <span className="fd-key fd-key-protected" aria-hidden="true" />連続記録を保護した日
      </div>
    </div>
  );
}

function formatJapaneseDate(challengeId: string): string {
  const [, month, day] = challengeId.split("-");
  return `${Number(month)}月${Number(day)}日`;
}
