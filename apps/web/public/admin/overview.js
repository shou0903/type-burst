/** 概要: 今日の動き・対応が必要な申込・直近30日の流れを1画面で見る。 */
import { BLUE, ago, breakdown, chart, dateTime, el, empty, num, panel, pct, shortDay, table } from "./ui.js";
import { labelOf, modeLabel } from "./labels.js";

const METRICS = [
  { key: "sessions", name: "訪問", unit: "回", hint: "サイトを開いた回数。同じ人が時間をおいて来ると別に数えます" },
  { key: "played", name: "遊んだ人", unit: "人", hint: "その日に1回以上遊び終えた人。記録を送らない設定の人は入りません" },
  { key: "newAnonymousIds", name: "はじめて来た人", unit: "人", hint: "その日にはじめて確認した匿名IDの数" },
  { key: "gameStarts", name: "ゲーム開始", unit: "回", hint: "ゲームを始めた回数" },
  { key: "gameFinishes", name: "ゲーム完了", unit: "回", hint: "最後まで遊んだ回数" },
];
let selected = "sessions";

/** 日ごとの数の並び(古い順)。まだ読めていなければ null */
function seriesOf(key, data) {
  if (key === "played") {
    return data.players ? data.players.daily.map((day) => ({ day: day.day, value: day.players })) : null;
  }
  const behavior = data.stats && data.stats.behavior;
  if (!behavior || !behavior.available) return null;
  return behavior.trend30.map((day) => ({ day: day.date, value: day[key] }));
}

const sum = (rows) => rows.reduce((total, row) => total + (row.value || 0), 0);

function tile(metric, rows, choose) {
  const body = [el("span.pd-tile-name", metric.name)];
  if (!rows || rows.every((row) => row.value === null)) {
    body.push(el("strong", "-"), el("span.pd-tile-sub", "まだ数字がありません"));
  } else {
    // 今日は途中なので、終わった日だけで直近7日とその前の7日を比べる
    const recent = sum(rows.slice(-8, -1));
    const before = sum(rows.slice(-15, -8));
    const ratio = before > 0 ? recent / before - 1 : null;
    const previous = `その前の7日 ${num(before)}${metric.unit}`;
    body.push(
      el("strong", [num(rows.at(-1).value), el("small", metric.unit)]),
      el("span.pd-tile-sub", `昨日 ${num(rows.at(-2).value)}${metric.unit}`),
      el("span.pd-tile-week", `昨日までの7日 ${num(recent)}${metric.unit}`),
      el("span.pd-tile-sub", previous),
      ratio !== null && el(`span.pd-change.${ratio >= 0 ? "is-up" : "is-down"}`, `${ratio >= 0 ? "▲ +" : "▼ "}${num(ratio * 100)}%`),
    );
  }
  return el("button.pd-tile", body, {
    type: "button", "data-metric": metric.key, "aria-pressed": String(selected === metric.key), onclick: choose,
  });
}

function inquiryNotice(data) {
  if (!data.inquiries) return null;
  const waiting = data.inquiries.inquiries.filter((item) => item.status === "new");
  if (waiting.length === 0) return el("p.pd-notice", "未対応の申込はありません。");
  const oldest = waiting.map((item) => item.receivedAt).sort()[0];
  return el("a.pd-notice.is-todo", [
    el("strong", `未対応の申込が${waiting.length}件あります`),
    el("span", `いちばん古い申込は${ago(oldest)}（${dateTime(oldest)}）に届きました。返信の目安は3営業日以内です。`),
  ], { href: "#inquiries/new" });
}

/** 訪問の数で見た段階ごとの残り方。行動の画面でも使う */
export function funnelList(stages) {
  const first = stages[0].sessions;
  return el("ol.pd-funnel", stages.map((stage, index) => {
    const bar = el("i");
    bar.style.width = `${first > 0 ? Math.min(100, (stage.sessions / first) * 100) : 0}%`;
    return el("li", [
      el("span", labelOf("funnel", stage.key)),
      el("strong", `${num(stage.sessions)}訪問`),
      el("span.pd-bar", bar, { "aria-hidden": "true" }),
      index > 0 && el("span.pd-funnel-rate", `前の段階の${pct(stage.rate)}`),
    ]);
  }));
}

export function retentionList(retention) {
  if (!retention || !retention.available) return empty("まだ計算できるだけの記録がありません。");
  return el("dl.pd-trio", [["翌日", retention.d1], ["7日後", retention.d7], ["30日後", retention.d30]].map(([label, value]) =>
    el("div", [el("dt", label), el("dd", pct(value, 1))])));
}

const notLoaded = () => empty("この記録はまだ読み込めていません。");

export function render(root, { data }) {
  const behavior = data.stats && data.stats.behavior;
  const range = behavior && behavior.available ? behavior.ranges.d30 : null;
  const more = (text, href) => ({ side: el("a", text, { href }) });

  const board = el("section.pd-board", null, { "aria-label": "今日の動き" });
  function drawBoard() {
    const metric = METRICS.find((item) => item.key === selected);
    const rows = seriesOf(selected, data);
    const title = `${metric.name}（直近30日）`;
    board.replaceChildren(
      el("div.pd-tiles", METRICS.map((item) => tile(item, seriesOf(item.key, data), () => {
        selected = item.key;
        drawBoard();
        board.querySelector(`[data-metric="${selected}"]`).focus();
      })), { role: "group", "aria-label": "下のグラフに出す数字" }),
      el("div.pd-board-chart", [
        el("h2", title),
        el("p.pd-note", `${metric.hint}。今日の分は途中なので薄い色です。`),
        rows
          ? chart({
              label: title, type: "bar", unit: metric.unit, height: 220, series: [{ name: metric.name, color: BLUE }],
              points: rows.map((row, index) => ({
                name: shortDay(row.day), tick: shortDay(row.day), values: [row.value], partial: index === rows.length - 1,
              })),
            })
          : notLoaded(),
      ]),
    );
  }
  drawBoard();

  root.replaceChildren(...[
    inquiryNotice(data),
    board,
    el("div.pd-grid", [
      panel("来た人がどこまで進んだか（30日）", range ? funnelList(range.funnel) : notLoaded(), more("行動を見る", "#behavior/30")),
      panel("どこから来たか（30日）", range
        ? breakdown(range.breakdowns.sources.slice(0, 6).map((row) => ({ label: labelOf("source", row.key), value: row.events })))
        : notLoaded(), more("行動を見る", "#behavior/30")),
      panel("最近のプレイ", data.players ? table([
        { label: "いつ", cell: (play) => ago(play.playedAt) },
        { label: "だれ", cell: (play) => el("span.pd-name", play.nickname || play.label) },
        { label: "モード", cell: (play) => modeLabel(play.mode, play.difficulty) },
        { label: "スコア", num: true, cell: (play) => num(play.score) },
      ], data.players.timeline.slice(0, 8), { label: "最近のプレイ", empty: "直近30日のプレイはありません。" }) : notLoaded(),
      more("すべて見る", "#players/recent")),
      panel("また来てくれた割合", retentionList(behavior && behavior.retention), {
        note: "はじめて来た人のうち、ちょうど翌日・7日後・30日後にも来た人の割合です。",
      }),
    ]),
  ].filter(Boolean));
}
