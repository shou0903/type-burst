/** 管理画面で使う日本語の呼び名。値の一覧は src/telemetryContract.ts と合わせる。 */

export const DIFFICULTY = { easy: "初級", normal: "中級", hard: "上級", god: "神級" };
export const DIFFICULTY_ORDER = ["easy", "normal", "hard", "god"];
export const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

const ACTION = {
  retry: "もう一戦", analysis: "分析を見る", title: "タイトルへ", share: "共有", open: "開く", x: "Xに投稿", line: "LINEで送る",
  copy_link: "リンクをコピー", copy_text: "文章をコピー", save_image: "画像を保存", submit_success: "登録できた", submit_error: "登録に失敗",
  skip: "登録しない", ranking: "ランキングを見る", back: "戻る", copy: "コピー", nav: "ほかのページへ", start: "開始", complete: "完了",
  exit: "途中でやめた", run: "実行", lookup: "照会", practice: "候補の練習を完了", drill: "20秒ドリルを完了", issue: "発行",
  restore: "復元", delete: "削除", difficulty_easy: "初級に切り替え", difficulty_normal: "中級に切り替え",
  difficulty_hard: "上級に切り替え", difficulty_god: "神級に切り替え",
};

const MAPS = {
  source: {
    direct: "直接・不明", "google-organic": "Google検索", "bing-organic": "Bing検索", "yahoo-organic": "Yahoo!検索", guide: "サイト内の記事", tool: "サイト内の練習ツール",
    social: "SNS", share: "共有リンク", newsletter: "メールマガジン", news: "ニュース掲載", other: "その他",
  },
  path: { home: "トップ", about: "ゲーム紹介", guide: "練習ガイド", tool: "練習ツール", romaji: "ローマ字入力ラボ", other: "その他" },
  screen: {
    home: "トップ（遊べる画面）", mobile_handoff: "スマホの案内（遊べない）", narrow_window: "幅の狭いパソコン（遊べない）", game: "ゲーム",
    result: "結果", analysis: "分析", ranking: "ランキング",
  },
  firstPlay: { true: "はじめての人", false: "遊んだことのある人" },
  mode: { survival: "サバイバル", daily: "デイリー", duel: "CPU対戦", tutorial: "チュートリアル" },
  difficulty: DIFFICULTY,
  action: ACTION,
  funnel: { content_entry: "サイトに来た", game_start: "ゲームを始めた", game_finish: "最後まで遊んだ" },
  entryPoint: {
    home: "ホーム", retry: "もう一戦", analysis: "分析画面", daily: "デイリー", tutorial: "チュートリアル", onboarding: "はじめての案内",
    share: "共有リンク", challenge: "勝負リンク",
  },
  outcome: { topout: "積み上がって終了", topped_out: "積み上がって終了", time_limit: "時間切れ", win: "勝ち", loss: "負け" },
  status: { started: "開始", success: "成功", error: "失敗", cancel: "キャンセル" },
  feature: { burst: "BURST", bomb: "ボム", prism: "プリズム", chain: "連鎖", fever: "FEVER", clutch: "CLUTCH CLEAR" },
  tool: {
    speed: "タイピング速度測定", sentence: "文章タイピング練習", weak_key: "苦手キー練習", number_symbol: "数字・記号練習",
    input_method: "入力方式の判定", workload: "作業時間の換算", romaji: "ローマ字入力ラボ", japanese_input: "日本語入力の速度測定",
    home_position: "ホームポジション練習", kana_romaji: "ローマ字タイピング練習",
  },
  setting: { sound: "サウンド", reduced_motion: "控えめな演出", high_contrast: "ハイコントラスト", font_scale: "文字サイズ" },
  surface: {
    fetch: "データ取得", render: "画面表示", share: "共有", transfer: "引き継ぎ", ranking: "ランキング", analysis: "分析", game: "ゲーム",
    mobile: "スマホの案内", telemetry: "計測", other: "その他",
  },
};

const BAND_UNITS = { scoreBand: "点", kpmBand: " KPM", accuracyBand: "%", chainBand: "連鎖", durationBand: "秒", levelBand: "" };

function bandLabel(kind, value) {
  if (value === "unknown") return "不明";
  const unit = BAND_UNITS[kind];
  const number = (text) => Number(text.replace("s", "")).toLocaleString("ja-JP");
  const prefix = kind === "levelBand" ? "LEVEL " : "";
  if (value.startsWith("under-")) return `${prefix}${number(value.slice(6))}${unit}未満`;
  if (value.endsWith("+")) return `${prefix}${number(value.slice(0, -1))}${unit}以上`;
  const [from, to] = value.split("-");
  return prefix + (to === undefined ? number(from) : `${number(from)}〜${number(to)}`) + unit;
}

export function isBand(kind) {
  return kind in BAND_UNITS;
}

/** 点数帯などを小さい順に並べるための値。「不明」は最後にする。 */
export function bandOrder(value) {
  if (value === "unknown") return Number.POSITIVE_INFINITY;
  if (value.startsWith("under-")) return -1;
  return Number.parseInt(value, 10);
}

export function labelOf(kind, value) {
  if (isBand(kind)) return bandLabel(kind, value);
  const map = MAPS[kind];
  return map && Object.hasOwn(map, value) ? map[value] : value;
}

export function modeLabel(mode, difficulty) {
  if (mode === "daily") return "デイリー";
  return `サバイバル ${labelOf("difficulty", difficulty || "")}`.trim();
}

export function favoriteLabel(key) {
  if (!key) return "-";
  const [mode, difficulty] = key.split(":");
  return modeLabel(mode, difficulty);
}
