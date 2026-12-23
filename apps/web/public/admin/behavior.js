/** 行動: どこから来て、何を使い、どこでやめたか。今日・7日・30日を切り替えて見る。 */
import { BLUE, breakdown, chart, el, empty, num, panel, pct, shortDay, stat, switcher } from "./ui.js";
import { bandOrder, isBand, labelOf } from "./labels.js";
import { funnelList, retentionList } from "./overview.js";

/** [見出し, [[APIの名前, 見出し, 呼び名の種類], ...]] */
const GROUPS = [
  ["遊ぶ前", [
    ["sources", "どこから来たか", "source"],
    ["entryPages", "最初に開いたページ", "path"],
    ["screens", "開いた画面", "screen"],
    ["entryPoints", "ゲームを始めた場所", "entryPoint"],
    ["tutorialCompletions", "練習を最後まで終えた", "firstPlay"],
    ["mobileActions", "スマホの案内で押したもの", "action"],
  ]],
  ["遊び方", [
    ["modes", "モード", "mode"],
    ["difficulties", "難易度", "difficulty"],
    ["outcomes", "終わり方", "outcome"],
    ["features", "ゲーム中に起きたこと", "feature"],
  ]],
  ["成績の分布", [
    ["scoreBands", "スコア", "scoreBand"],
    ["kpmBands", "速さ（KPM）", "kpmBand"],
    ["accuracyBands", "正確率", "accuracyBand"],
    ["chainBands", "最大連鎖", "chainBand"],
    ["durationBands", "遊んだ時間", "durationBand"],
    ["levelBands", "到達レベル", "levelBand"],
  ]],
  ["遊んだ後", [
    ["resultActions", "結果画面で押したもの", "action"],
    ["shareActions", "共有", "action"],
    ["rankingActions", "ランキング", "action"],
    ["analysisActions", "分析画面", "action"],
  ]],
  ["練習ツール・設定・失敗", [
    ["tools", "使われた練習ツール", "tool"],
    ["toolActions", "練習ツールでの操作", "action"],
    ["settingChanges", "変えられた設定", "setting"],
    ["transferStatuses", "記録の引き継ぎ", "status"],
    ["failures", "うまくいかなかった場所", "surface"],
  ]],
];
const RANGES = [["today", "今日"], ["7", "7日"], ["30", "30日"]];

export function render(root, { data, sub }) {
  const behavior = data.stats.behavior;
  if (!behavior || !behavior.available) {
    root.replaceChildren(panel("行動の記録", empty("行動の記録を読み込めませんでした。「更新」を押すと、もう一度読み込みます。"), { wide: true }));
    return;
  }
  const [key, name] = RANGES.find(([value]) => value === sub) || RANGES[2];
  const isToday = key === "today";
  const range = isToday ? behavior.todayStats : behavior.ranges[`d${key}`];
  const breakdowns = isToday ? range : range.breakdowns;

  const rowsOf = (breakdownName, kind) => {
    const rows = breakdowns[breakdownName].map((row) => ({
      key: row.key,
      label: labelOf(kind, row.key),
      value: row.events,
      title: isToday ? `訪問 ${num(row.sessions)}・匿名ID ${num(row.anonymousIds)}` : null,
    }));
    return isBand(kind) ? rows.sort((a, b) => bandOrder(a.key) - bandOrder(b.key)) : rows;
  };

  const trend = (field, title, unit) => panel(title, chart({
    label: `${title}（直近30日）`, type: "bar", unit, height: 130, series: [{ name: title, color: BLUE }],
    points: behavior.trend30.map((day, index, all) => ({
      name: shortDay(day.date), tick: shortDay(day.date), values: [day[field]], partial: index === all.length - 1,
    })),
  }));

  root.replaceChildren(
    el("div.pd-range", [
      switcher("期間", RANGES.map(([value, text]) => [`#behavior/${value}`, text]), `#behavior/${key}`),
      el("p.pd-note", isToday ? "今日の0時（日本時間）からいままで。" : `今日を含む${name}の合計。訪問は、日ごとの数を足した延べ数です。`),
    ]),
    el("dl.pd-stats.pd-stats-top", [
      stat("訪問", `${num(range.sessions)}回`),
      isToday && stat("来た人（匿名ID）", `${num(range.anonymousIds)}人`, `うちはじめて ${num(range.newAnonymousIds)}人`),
      stat("ゲーム開始", `${num(range.gameStarts)}回`),
      stat("ゲーム完了", `${num(range.gameFinishes)}回`),
      stat("完了した割合", pct(range.completionRate), "完了 ÷ 開始"),
    ]),
    el("div.pd-grid", [
      panel("来た人がどこまで進んだか", funnelList(range.funnel), {
        note: "訪問の数で数えています。同じ訪問で何回遊んでも1と数えます。",
      }),
      panel("また来てくれた割合", retentionList(behavior.retention), {
        note: "はじめて来た人のうち、ちょうど翌日・7日後・30日後にも来た人の割合です。期間の切り替えに関係なく、直近120日で計算しています。",
      }),
    ]),
    ...GROUPS.map(([title, items]) => el("section.pd-group", [
      el("h2.pd-group-title", title),
      el(`div.pd-grid.pd-grid-${items.length === 4 ? 4 : 3}`, items.map(([breakdownName, label, kind]) => panel(label, breakdown(rowsOf(breakdownName, kind)), { level: 3 }))),
    ])),
    el("section.pd-group", [
      el("h2.pd-group-title", "日ごとの動き（直近30日）"),
      el("div.pd-grid", [
        trend("sessions", "訪問", "回"),
        trend("anonymousIds", "来た人（匿名ID）", "人"),
        trend("gameStarts", "ゲーム開始", "回"),
        trend("gameFinishes", "ゲーム完了", "回"),
      ]),
    ]),
    el("details.pd-help", [
      el("summary", "この数字の数え方"),
      el("p", "ページを開いた、ゲームを始めた、といった行動を匿名で数えています。内訳の件数は行動の回数で、人数ではありません。"),
      el("p", "打った文字・出た言葉・ニックネーム・正確なスコアや速さは送っていません。成績は範囲だけ、CPU対戦は勝ち負けだけを数えています。"),
      el("p", "ページごとの閲覧数と表示の速さは、Vercel の Web Analytics と Speed Insights で見られます。"),
    ]),
  );
}
