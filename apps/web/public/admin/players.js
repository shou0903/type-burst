/** プレイヤー: だれが・いつ・どれくらい遊んだか(D-130)。 */
import { BLUE, ORANGE, ago, chart, dateTime, duration, el, empty, num, panel, pct, shortDay, stat, switcher, table } from "./ui.js";
import { favoriteLabel, modeLabel } from "./labels.js";

const DAY = 864e5;
const PAGE = 50;
const FILTERS = [
  ["all", "すべて"], ["1d", "24時間以内に遊んだ"], ["7d", "7日以内に遊んだ"], ["30d", "30日以内に遊んだ"], ["dormant", "30日以上遊んでいない"],
];
const SORTS = [
  ["recent", "最近遊んだ順"], ["plays30d", "30日のプレイ数順"], ["games", "総プレイ数順"], ["best", "ベストスコア順"], ["first", "始めたのが新しい順"],
];
const state = { query: "", filter: "all", sort: "recent", open: null, shown: PAGE, recentQuery: "", recentShown: PAGE };

const last = (player) => (player.lastPlayedAt ? Date.parse(player.lastPlayedAt) : 0);
const first = (player) => (player.firstPlayedAt ? Date.parse(player.firstPlayedAt) : 0);
const SORTERS = {
  recent: (a, b) => last(b) - last(a),
  plays30d: (a, b) => b.plays30d - a.plays30d,
  games: (a, b) => b.totalGames - a.totalGames,
  best: (a, b) => b.bestScore - a.bestScore,
  first: (a, b) => first(b) - first(a),
};

function matches(query, item) {
  const text = query.trim().toLowerCase();
  return !text || (item.nickname || "").toLowerCase().includes(text) || item.label.toLowerCase().includes(text);
}
function passes(filter, player) {
  if (filter === "all") return true;
  const age = Date.now() - last(player);
  return filter === "dormant" ? age > 30 * DAY : age <= Number.parseInt(filter, 10) * DAY;
}
const isNew = (player) => player.firstPlayIsKnown && Date.now() - first(player) <= 7 * DAY;
const nameOf = (item) => item.nickname || "名前なし";

function select(label, options, value, onchange) {
  return el("select", options.map(([key, text]) => el("option", text, { value: key, selected: key === value })), { "aria-label": label, onchange });
}
function moreButton(rest, unit, onclick) {
  if (rest <= 0) return null;
  return el("button.pd-btn.pd-more", `さらに${num(Math.min(PAGE, rest))}${unit}を表示（残り${num(rest)}${unit}）`, { type: "button", onclick });
}

const playColumns = [
  { label: "日時", cell: (play) => dateTime(play.playedAt) },
  { label: "モード", cell: (play) => modeLabel(play.mode, play.difficulty) },
  { label: "スコア", num: true, cell: (play) => num(play.score) },
  { label: "KPM", num: true, cell: (play) => num(play.kpm) },
  { label: "正確率", num: true, cell: (play) => pct(play.accuracy, 1) },
  { label: "連鎖", num: true, cell: (play) => num(play.maxChain) },
  { label: "時間", num: true, cell: (play) => duration(play.survivedMs) },
];

function detail(player) {
  const duels = player.duelWins + player.duelLosses;
  return el("div.pd-detail", [
    el("dl.pd-stats", [
      stat("はじめてのプレイ", player.firstPlayedAt ? dateTime(player.firstPlayedAt) : "-", player.firstPlayIsKnown ? "" : "実際はこれより前"),
      stat("遊んだ時間の合計", duration(player.totalPlaytimeMs)),
      stat("最高の正確率", player.bestAccuracy ? pct(player.bestAccuracy, 1) : "-"),
      stat("直近7日のプレイ", `${num(player.plays7d)}回`),
      stat("デイリーの連続", `${num(player.currentStreak)}日`, `最長 ${num(player.bestStreak)}日`),
      stat("CPU対戦", duels ? `${num(player.duelWins)}勝${num(player.duelLosses)}敗` : "まだ"),
    ]),
    el("h3", `直近のプレイ（${player.recent.length}件）`),
    table(playColumns, player.recent, { label: `${nameOf(player)}の直近のプレイ`, empty: "保存されたプレイはありません。" }),
  ]);
}

const HEADS = [
  ["プレイヤー"], ["最後のプレイ"], ["30日のプレイ", true], ["遊んだ日数", true], ["総プレイ", true], ["ベスト", true], ["最高KPM", true], ["よく遊ぶモード"],
];

function listPanel(data) {
  const body = el("div");
  const count = el("span.pd-count", null, { role: "status" });

  function draw() {
    const rows = data.players.filter((player) => matches(state.query, player) && passes(state.filter, player)).sort(SORTERS[state.sort]);
    count.textContent = `${num(rows.length)}人`;
    if (rows.length === 0) {
      body.replaceChildren(empty(data.players.length ? "この条件に合う人はいません。" : "まだ記録のある人はいません。"));
      return;
    }
    const tbody = el("tbody");
    for (const player of rows.slice(0, state.shown)) {
      const open = state.open === player.label;
      const toggle = el("button.pd-row-toggle", [
        el("span.pd-name", nameOf(player)),
        isNew(player) && el("span.pd-tag", "新しい人"),
        el("span.pd-code", player.label),
      ], {
        type: "button", "aria-expanded": String(open), "data-player": player.label,
        onclick: () => {
          state.open = open ? null : player.label;
          draw();
          body.querySelector(`[data-player="${CSS.escape(player.label)}"]`)?.focus();
        },
      });
      tbody.append(el(open ? "tr.is-open" : "tr", [
        el("td", toggle),
        el("td", player.lastPlayedAt ? [ago(player.lastPlayedAt), el("span.pd-sub", dateTime(player.lastPlayedAt))] : "-"),
        ...[player.plays30d, player.activeDays30d, player.totalGames, player.bestScore].map((value) => el("td.num", num(value))),
        el("td.num", player.bestKpm ? num(player.bestKpm) : "-"),
        el("td", favoriteLabel(player.favoriteMode)),
      ]));
      if (open) tbody.append(el("tr.pd-detail-row", el("td", detail(player), { colspan: HEADS.length })));
    }
    body.replaceChildren(...[
      el("div.pd-table-wrap", el("table.pd-table", [
        el("thead", el("tr", HEADS.map(([text, isNumber]) => el(isNumber ? "th.num" : "th", text, { scope: "col" })))),
        tbody,
      ])),
      moreButton(rows.length - state.shown, "人", () => { state.shown += PAGE; draw(); }),
    ].filter(Boolean));
  }

  const change = (key) => (event) => {
    state[key] = event.target.value;
    state.shown = PAGE;
    draw();
  };
  draw();
  return panel("プレイヤー一覧", [
    el("div.pd-toolbar", [
      el("input", null, { type: "search", placeholder: "名前か P- の番号で探す", "aria-label": "プレイヤーを探す", value: state.query, oninput: change("query") }),
      select("絞り込み", FILTERS, state.filter, change("filter")),
      select("並び順", SORTS, state.sort, change("sort")),
      count,
    ]),
    body,
  ], { wide: true, note: "名前を押すと、くわしい成績と直近30件のプレイが開きます。" });
}

function recentPanel(data, go) {
  const body = el("div");
  const count = el("span.pd-count", null, { role: "status" });
  const who = {
    label: "プレイヤー",
    cell: (play) => el("button.pd-row-toggle", [el("span.pd-name", nameOf(play)), el("span.pd-code", play.label)], {
      type: "button", title: "この人の成績を見る",
      onclick: () => {
        Object.assign(state, { query: play.label, filter: "all", open: play.label, shown: PAGE });
        go("players", "list");
      },
    }),
  };
  function draw() {
    const rows = data.timeline.filter((play) => matches(state.recentQuery, play));
    count.textContent = `${num(rows.length)}件`;
    body.replaceChildren(...[
      table([playColumns[0], who, ...playColumns.slice(1)], rows.slice(0, state.recentShown), {
        label: "最近のプレイ", empty: data.timeline.length ? "この条件に合うプレイはありません。" : "直近30日のプレイはありません。",
      }),
      moreButton(rows.length - state.recentShown, "件", () => { state.recentShown += PAGE; draw(); }),
    ].filter(Boolean));
  }
  draw();
  return panel("最近のプレイ（直近30日）", [
    el("div.pd-toolbar", [
      el("input", null, {
        type: "search", placeholder: "名前か P- の番号で探す", "aria-label": "プレイを探す", value: state.recentQuery,
        oninput: (event) => {
          state.recentQuery = event.target.value;
          state.recentShown = PAGE;
          draw();
        },
      }),
      count,
    ]),
    body,
  ], { wide: true, note: "名前を押すと、その人の成績が開きます。" });
}

function activityPanels(data) {
  return [
    panel("日ごとに遊んだ人（直近30日）", chart({
      label: "日ごとに遊んだ人（直近30日）", type: "bar", unit: "人", height: 220,
      series: [{ name: "前にも遊んだ人", color: BLUE }, { name: "はじめて遊んだ人", color: ORANGE }],
      points: data.daily.map((day, index) => ({
        name: shortDay(day.day), tick: shortDay(day.day), partial: index === data.daily.length - 1,
        values: [Math.max(0, day.players - day.newPlayers), day.newPlayers], note: `プレイ ${num(day.plays)}回`,
      })),
    }), { wide: true, note: "今日の分は途中なので薄い色です。" }),
    panel("遊ばれている時間帯（直近30日・日本時間）", chart({
      label: "遊ばれている時間帯", type: "bar", unit: "回", series: [{ name: "プレイ", color: BLUE }],
      points: data.hours.map((value, hour) => ({ name: `${hour}時台`, tick: String(hour), values: [value] })),
    }), { wide: true }),
  ];
}

export function render(root, { data: all, sub, go }) {
  const data = all.players;
  const { summary } = data;
  const tab = sub === "recent" || sub === "activity" ? sub : "list";

  root.replaceChildren(
    el("dl.pd-stats.pd-stats-top", [
      stat("24時間以内に遊んだ人", `${num(summary.active1d)}人`),
      stat("7日以内に遊んだ人", `${num(summary.active7d)}人`),
      stat("30日以内に遊んだ人", `${num(summary.active30d)}人`),
      stat("30日以内に始めた人", `${num(summary.newPlayers30d)}人`),
      stat("30日のプレイ数", `${num(summary.plays30d)}回`),
      stat("記録のある人の合計", `${num(summary.players)}人`, summary.truncated ? "人数が多いため一部だけ" : ""),
    ]),
    switcher("プレイヤーの見方", [
      ["#players/list", "一覧"], ["#players/recent", "最近のプレイ"], ["#players/activity", "日別・時間帯"],
    ], `#players/${tab}`),
    el("div.pd-grid", tab === "recent" ? recentPanel(data, go) : tab === "activity" ? activityPanels(data) : listPanel(data)),
    el("details.pd-help", [
      el("summary", "この数字の数え方"),
      el("p", "記録の引き継ぎのためにサーバーへ保存しているプレイ記録（最後の保存から1年）を読んでいます。プレイヤーは匿名IDから作った P- の番号で区別し、匿名IDそのものは表示しません。名前は本人が入れた場合だけ出ます。"),
      el("p", "端末に残る直近の結果は1人60件までなので、よく遊ぶ人の古いプレイは、最近のプレイや日別の数に入りません。CPU対戦は勝敗の数だけです。保存は遊び終えたとき（30秒に1回まで）なので、最後の数プレイは次に遊ぶまで反映されないことがあります。"),
      el("p", `「匿名の利用状況計測に協力する」をオフにした人は一覧に出さず、人数だけ数えます（いま${num(summary.optedOut)}人）。`),
    ]),
  );
}
