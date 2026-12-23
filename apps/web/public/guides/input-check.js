/**
 * 「K」「A」と打ってもらい、出てきた文字から入力の状態を見分ける。
 * 打った文字はこのページの中だけで使い、どこにも送らない。
 */
const RESULTS = {
  ok: { title: "ローマ字入力は正常です", body: "「か」と出ていれば直っています。このままふだんどおり打てます。", anchor: null, good: true },
  kana: { title: "かな入力になっています", body: "Windowsは Alt を押しながら「カタカナ/ひらがな」キーを1回押すと、ローマ字入力に戻ります。", anchor: "#kana" },
  caps: { title: "Caps Lock がオンになっています", body: "Shift を押しながら「英数(Caps Lock)」キーを1回押すと、小文字に戻ります。", anchor: "#caps" },
  zenkaku: { title: "全角英数になっています", body: "画面右下の「Ａ」を右クリックして「ひらがな」を選ぶと戻ります。", anchor: "#zenkaku" },
  katakana: { title: "カタカナ入力になっています", body: "画面右下の「カ」を右クリックして「ひらがな」を選ぶと戻ります。", anchor: "#zenkaku" },
  off: { title: "日本語入力がオフになっています", body: "「半角/全角」キーを1回押すと、日本語で打てるようになります。英字を打つだけなら、このままで問題ありません。", anchor: "#zenkaku" },
  number: { title: "NumLock がオンになっています", body: "「NumLock(Num Lk)」キーを1回押してオフにしてください。Fn キーと一緒に押す機種もあります。", anchor: "#numbers" },
};

/** 見分けられたら RESULTS のキー、まだ文字が足りなければ "pending"、想定外なら "unknown" */
export function classifyTyped(value) {
  const text = value.trim();
  if (text === "") return "pending";
  if (/^[のち]/.test(text)) return "kana";
  if (/^[0-9０-９]/.test(text)) return "number";
  if (/^か/.test(text)) return "ok";
  if (/^(カ|ｶ)/.test(text)) return "katakana";
  if (/^[KＫ][AＡ]/.test(text)) return "caps";
  if (/^ｋａ/.test(text)) return "zenkaku";
  if (/^ka/.test(text)) return "off";
  if (/^[kKｋＫ]$/.test(text)) return "pending";
  return "unknown";
}

function setup() {
  const field = document.getElementById("input-check-field");
  const output = document.getElementById("input-check-result");
  if (!field || !output) return;
  field.closest(".input-check").hidden = false;

  const show = () => {
    const kind = classifyTyped(field.value);
    output.replaceChildren();
    output.dataset.state = kind;
    if (kind === "pending") return;
    const result = RESULTS[kind];
    const title = document.createElement("strong");
    const body = document.createElement("span");
    title.textContent = result ? result.title : "うまく見分けられませんでした";
    body.textContent = result ? result.body : "いったん消して、K と A を1回ずつ押してみてください。";
    output.append(title, body);
    if (result && result.anchor) {
      const link = document.createElement("a");
      link.href = result.anchor;
      link.textContent = "くわしい直し方";
      output.append(link);
    }
  };
  field.addEventListener("input", show);
  field.addEventListener("compositionend", show);
  document.getElementById("input-check-clear")?.addEventListener("click", () => {
    field.value = "";
    show();
    field.focus();
  });
}

if (typeof document !== "undefined") setup();
