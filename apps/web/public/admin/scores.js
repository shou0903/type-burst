/** スコア: ランキングに登録されたサバイバルの記録と、デイリーチャレンジ。 */
import { BLUE, chart, dateTime, el, histogramPoints, num, panel, shortDay, stat, switcher, table } from "./ui.js";
import { DIFFICULTY, DIFFICULTY_ORDER, WEEKDAYS } from "./labels.js";

const people = [{ name: "人数", color: BLUE }];
const summaryText = (summary) => (summary ? `平均 ${num(summary.avg, 1)}、中央値 ${num(summary.median, 1)}、最大 ${num(summary.max)}` : "");

function distribution(title, buckets, options = {}) {
  return panel(title, chart({
    label: title, type: "bar", unit: "人", height: options.height, series: people, points: histogramPoints(buckets, options),
  }), { note: summaryText(options.summary) });
}

function survivalPanels(data, difficulty) {
  const stats = data.survival[difficulty];
  const activity = data.survivalActivity;
  const name = DIFFICULTY[difficulty];
  const of = (key) => data.survival[key];
  const sampleNote = "4つの難易度の合計。難易度ごとに上位500件まで。";
  return [
    panel("難易度の比較", table([
      { label: "難易度", cell: (key) => el("a", DIFFICULTY[key], { href: `#scores/${key}`, "aria-current": key === difficulty ? "true" : null }) },
      { label: "登録した人", num: true, cell: (key) => num(of(key).total) },
      { label: "スコアの中央値", num: true, cell: (key) => num(of(key).score?.median) },
      { label: "平均", num: true, cell: (key) => num(of(key).score?.avg) },
      { label: "最高", num: true, cell: (key) => num(of(key).score?.max) },
      { label: "最大連鎖", num: true, cell: (key) => num(of(key).maxChain?.max) },
      { label: "最高LEVEL", num: true, cell: (key) => num(of(key).level?.max) },
    ], DIFFICULTY_ORDER, { label: "難易度の比較" }), { wide: true, note: "1人につき、難易度ごとに自己ベスト1件です。" }),
    panel(`${name}のトップ10`, table([
      { label: "順位", cell: (_row, index) => index + 1 },
      { label: "名前", cell: (row) => el("span.pd-name", row.nickname) },
      { label: "スコア", num: true, cell: (row) => num(row.score) },
      { label: "連鎖", num: true, cell: (row) => num(row.maxChain) },
      { label: "LEVEL", num: true, cell: (row) => num(row.level) },
      { label: "登録", cell: (row) => dateTime(row.submittedAt) },
    ], stats.top, { label: `${name}のトップ10` })),
    distribution(`${name}のスコア`, stats.scoreHistogram, { unit: "点", summary: stats.score, height: 260 }),
    distribution(`${name}の最大連鎖`, stats.maxChainHistogram, { unit: "連鎖", summary: stats.maxChain }),
    distribution(`${name}の到達レベル`, stats.levelHistogram, { prefix: "LEVEL ", summary: stats.level }),
    panel("自己ベストが出た時間帯（日本時間）", chart({
      label: "自己ベストが出た時間帯", type: "bar", unit: "件", series: [{ name: "記録", color: BLUE }],
      points: activity.byHour.map((row) => ({ name: `${row.hour}時台`, tick: String(row.hour), values: [row.count] })),
    }), { note: sampleNote }),
    panel("自己ベストが出た曜日（日本時間）", chart({
      label: "自己ベストが出た曜日", type: "bar", unit: "件", series: [{ name: "記録", color: BLUE }],
      points: activity.byWeekday.map((row) => ({ name: `${WEEKDAYS[row.weekday]}曜日`, tick: WEEKDAYS[row.weekday], values: [row.count] })),
    }), { note: sampleNote }),
    panel("登録の多い名前", table([
      { label: "名前", cell: (row) => el("span.pd-name", row.nickname) },
      { label: "登録", num: true, cell: (row) => `${num(row.count)}件` },
      { label: "最高スコア", num: true, cell: (row) => num(row.bestScore) },
    ], activity.topNicknames, { label: "登録の多い名前" }), { wide: true, note: "4つの難易度を合わせて多い順に15件。同じ名前でも別の人のことがあります。" }),
  ];
}

function dailyPanels(data) {
  const { recentDays, recentTrend, todayStats } = data.daily;
  const days = [...recentDays].reverse();
  const trend = [...recentTrend].reverse();
  const line = (title, field, unit, digits) => panel(title, chart({
    label: title, type: "line", unit, digits, height: 170, series: [{ name: "平均", color: BLUE }],
    points: trend.map((day) => ({
      name: shortDay(day.date), tick: shortDay(day.date), values: [day[field]], note: `参加 ${num(day.participants)}人`,
    })),
  }));
  return [
    panel("参加した人（直近30日）", chart({
      label: "デイリーに参加した人（直近30日）", type: "bar", unit: "人", height: 200, series: [{ name: "参加した人", color: BLUE }],
      points: days.map((day, index) => ({
        name: shortDay(day.date), tick: shortDay(day.date), values: [day.participants], partial: index === days.length - 1,
      })),
    }), { wide: true, note: "今日の分は途中なので薄い色です。" }),
    panel("今日のトップ10", table([
      { label: "順位", cell: (_row, index) => index + 1 },
      { label: "名前", cell: (row) => el("span.pd-name", row.nickname) },
      { label: "スコア", num: true, cell: (row) => num(row.score) },
      { label: "KPM", num: true, cell: (row) => num(row.kpm) },
      { label: "正確率", num: true, cell: (row) => `${num(row.accuracy, 1)}%` },
    ], todayStats.top, { label: "今日のトップ10", empty: "今日の記録はまだありません。" })),
    distribution("今日のスコア", todayStats.scoreHistogram, { unit: "点", summary: todayStats.score }),
    distribution("今日の速さ", todayStats.kpmHistogram, { unit: " KPM", summary: todayStats.kpm }),
    distribution("今日の正確率", todayStats.accuracyHistogram, { unit: "%", decimal: true, summary: todayStats.accuracy }),
    line("平均スコア（直近14日）", "avgScore", "点", 0),
    line("平均KPM（直近14日）", "avgKpm", "", 0),
    line("平均の正確率（直近14日）", "avgAccuracy", "%", 1),
  ];
}

export function render(root, { data: all, sub }) {
  const data = all.stats;
  const isDaily = sub === "daily";
  const difficulty = DIFFICULTY_ORDER.includes(sub) ? sub : "normal";
  const total = DIFFICULTY_ORDER.reduce((sum, key) => sum + data.survival[key].total, 0);
  const today = data.daily.todayStats;

  root.replaceChildren(
    el("dl.pd-stats.pd-stats-top", [
      stat("サバイバルの登録", `${num(total)}件`, `名前は${num(data.survivalActivity.uniqueNicknameCount)}種類`),
      stat("今日のデイリー参加", `${num(today.participants)}人`),
      stat("今日のデイリー平均KPM", today.kpm ? num(today.kpm.avg) : "-"),
      stat("今日のデイリー平均正確率", today.accuracy ? `${num(today.accuracy.avg, 1)}%` : "-"),
      stat("作られた共有カード", `${num(data.shares.totalCreated)}枚`, "これまでの合計"),
    ]),
    switcher("スコアの見方", [
      ...DIFFICULTY_ORDER.map((key) => [`#scores/${key}`, `サバイバル ${DIFFICULTY[key]}`]),
      ["#scores/daily", "デイリー"],
    ], `#scores/${isDaily ? "daily" : difficulty}`),
    el("div.pd-grid", isDaily ? dailyPanels(data) : survivalPanels(data, difficulty)),
    el("details.pd-help", [
      el("summary", "この数字の数え方"),
      el("p", "ランキングに登録されたスコアだけを集計しています。登録しなかったプレイは入りません。分布は難易度ごとに上位500件までです。"),
    ]),
  );
}
