/**
 * 管理画面の入口(D-148)。ログイン・データの読み込み・画面の切り替えを受け持つ。
 * - ログインは /api/admin/auth の HttpOnly Cookie セッション(D-131)。パスワードもトークンも保存しない。
 * - 3つのAPIを別々に読むので、1つが失敗してもほかの画面は使える。
 */
import { dateTime, el, empty, panel } from "./ui.js";
import * as overview from "./overview.js";
import * as players from "./players.js";
import * as behavior from "./behavior.js";
import * as scores from "./scores.js";
import * as inquiries from "./inquiries.js";

const CSRF_HEADERS = { "Content-Type": "application/json", "X-TB-CSRF": "1" };
const SOURCES = { stats: "/api/admin/stats", players: "/api/admin/players", inquiries: "/api/inquiry" };
const ALL_SOURCES = Object.keys(SOURCES);
/** needs はその画面に必ず要るデータ。概要だけは読めた分から出す */
const VIEWS = {
  overview: { title: "概要", view: overview, needs: null },
  players: { title: "プレイヤー", view: players, needs: "players" },
  behavior: { title: "行動", view: behavior, needs: "stats" },
  scores: { title: "スコア", view: scores, needs: "stats" },
  inquiries: { title: "申込", view: inquiries, needs: "inquiries" },
};
const EXPIRED = "ログインが切れました。もう一度ログインしてください。";

const $ = (id) => document.getElementById(id);
const data = { stats: null, players: null, inquiries: null };
const errors = {};
/** 読み直しやログアウトより前に始めた通信の結果を捨てるための、データごとの番号 */
const versions = { stats: 0, players: 0, inquiries: 0 };
let loading = 0;

const post = (url, payload) => fetch(url, {
  method: "POST", credentials: "same-origin", headers: CSRF_HEADERS, body: JSON.stringify(payload),
});

// ---------- 画面の切り替え(#タブ/項目) ----------

function route() {
  const [name, sub = ""] = location.hash.slice(1).split("/");
  return Object.hasOwn(VIEWS, name) ? { name, sub } : { name: "overview", sub: "" };
}

function go(name, sub) {
  location.hash = `#${name}/${sub}`;
}

function reloadButton(sources) {
  return el("button.pd-btn", "もう一度読み込む", { type: "button", onclick: () => load(sources) });
}

function placeholder(sources) {
  const failed = sources.filter((source) => errors[source]);
  if (failed.length === sources.length) {
    return panel("読み込めませんでした", [el("p", errors[failed[0]]), el("div", reloadButton(failed))], { wide: true });
  }
  return panel("読み込み中", empty("記録を集計しています。数秒かかることがあります。"), { wide: true });
}

/** 申込のタブに未対応の件数を出す */
function drawTodo() {
  const todo = data.inquiries ? data.inquiries.inquiries.filter((item) => item.status === "new").length : 0;
  $("todo").hidden = todo === 0;
  $("todo").textContent = todo;
  $("todo").setAttribute("aria-label", `未対応 ${todo}件`);
}

function draw() {
  const { name, sub } = route();
  const { title, view, needs } = VIEWS[name];
  const root = $("view");
  document.title = `${title} - TYPE BURST 管理画面`;
  $("view-title").textContent = title;
  document.querySelectorAll("#tabs a").forEach((link) => {
    if (link.hash === `#${name}`) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });

  drawTodo();
  const wanted = needs ? [needs] : ALL_SOURCES;
  if (wanted.every((source) => !data[source])) {
    root.replaceChildren(placeholder(wanted));
    return;
  }
  view.render(root, { data, sub, go, postInquiry, refreshView: draw });
  const failed = wanted.filter((source) => errors[source]);
  if (failed.length) {
    root.prepend(el("p.pd-notice.is-warn", [
      el("strong", data[failed[0]] ? "新しい記録を読み込めませんでした。前の記録を出しています。" : "一部の記録を読み込めませんでした。"),
      reloadButton(failed),
    ]));
  }
}

window.addEventListener("hashchange", () => {
  if ($("app").hidden) return;
  const pressed = $("view").contains(document.activeElement) ? document.activeElement.getAttribute("href") : null;
  draw();
  // 画面の中の切り替えを押すと作り直されるので、同じ項目へフォーカスを戻す。ほかの画面へ移ったら上から見せる
  const same = pressed && $("view").querySelector(`a[href="${CSS.escape(pressed)}"]`);
  if (same) same.focus();
  else window.scrollTo(0, 0);
});

// ---------- 読み込み ----------

async function load(sources = ALL_SOURCES) {
  const mine = Object.fromEntries(sources.map((source) => [source, (versions[source] += 1)]));
  const isCurrent = (source) => mine[source] === versions[source];
  loading += 1;
  $("refresh").disabled = true;
  $("updated").textContent = "読み込み中…";
  sources.forEach((source) => { delete errors[source]; });
  if (ALL_SOURCES.every((source) => !data[source])) draw();

  await Promise.all(sources.map(async (source) => {
    let body = null;
    let problem = "";
    try {
      const response = await fetch(SOURCES[source], { credentials: "same-origin", cache: "no-store" });
      if (response.status === 401) {
        if (isCurrent(source)) showGate(EXPIRED);
        return;
      }
      if (!response.ok) problem = `サーバーがエラーを返しました（HTTP ${response.status}）。`;
      else body = await response.json();
    } catch {
      problem = "通信できませんでした。接続を確かめてください。";
    }
    if (!isCurrent(source)) return;
    if (problem) errors[source] = problem;
    else data[source] = body;
    const { needs } = VIEWS[route().name];
    if (!needs || needs === source) draw();
    else drawTodo();
  }));

  loading -= 1;
  if (loading > 0) return;
  $("refresh").disabled = false;
  const oldest = Object.values(data).filter(Boolean).map((item) => item.generatedAt).sort()[0];
  $("updated").textContent = oldest ? `${dateTime(oldest)} 時点` : "";
}

async function postInquiry(payload) {
  const response = await post("/api/inquiry", payload);
  if (response.status === 401) showGate(EXPIRED);
  return response;
}

// ---------- ログイン ----------

function showGate(message = "") {
  ALL_SOURCES.forEach((source) => {
    versions[source] += 1;
    data[source] = null;
    delete errors[source];
  });
  $("view").replaceChildren();
  closePasswordDialog();
  $("menu").open = false;
  $("app").hidden = true;
  $("gate").hidden = false;
  $("gate-message").textContent = message;
  document.title = "ログイン - TYPE BURST 管理画面";
  $("credential").focus();
}

function showApp() {
  $("gate").hidden = true;
  $("app").hidden = false;
  load();
}

$("login").addEventListener("submit", async (event) => {
  event.preventDefault();
  const credential = $("credential").value;
  if (!credential) {
    $("gate-message").textContent = "パスワードを入力してください。";
    return;
  }
  $("login-submit").disabled = true;
  $("gate-message").textContent = "";
  try {
    const response = await post("/api/admin/auth", { action: "login", credential });
    if (!response.ok) {
      $("gate-message").textContent = authProblem(response.status, "パスワードが違います。", "ログインできませんでした");
      return;
    }
    const result = await response.json().catch(() => ({}));
    $("credential").value = "";
    showApp();
    // 初回は管理用トークンで入っているので、そのままパスワードを決めてもらう
    if (result.passwordSet === false) openPasswordDialog(credential);
  } catch {
    $("gate-message").textContent = "通信できませんでした。接続を確かめてください。";
  } finally {
    $("login-submit").disabled = false;
  }
});

function authProblem(status, wrong, failed) {
  if (status === 401 || status === 403) return wrong;
  if (status === 429) return "試した回数が多すぎます。15分ほど待ってからお試しください。";
  return `${failed}（HTTP ${status}）。`;
}

$("logout").addEventListener("click", async () => {
  let message = "画面は閉じましたが、ログアウトを完了できませんでした。もう一度ログインして、ログアウトし直してください。";
  try {
    const response = await post("/api/admin/auth", { action: "logout" });
    if (response.ok) message = "ログアウトしました。";
  } catch {
    // 通信できないときも画面は閉じる。上の文で伝える
  }
  showGate(message);
});

// ---------- パスワードの変更 ----------

function openPasswordDialog(credential = "") {
  $("password-form").reset();
  $("password-error").textContent = "";
  $("password-title").textContent = credential ? "管理パスワードを決める" : "管理パスワードを変更";
  $("password-intro").textContent = credential
    ? "管理パスワードがまだありません。ここで決めると、次からはそのパスワードで入れます。"
    : "変更すると、ほかの端末のログインは切れます。";
  $("password-current").value = credential;
  $("password-dialog").showModal();
  $(credential ? "password-new" : "password-current").focus();
}

function closePasswordDialog() {
  $("password-form").reset();
  if ($("password-dialog").open) $("password-dialog").close();
}

$("password-open").addEventListener("click", () => {
  $("menu").open = false;
  openPasswordDialog();
});
$("password-cancel").addEventListener("click", closePasswordDialog);
// Esc で閉じたときも、入力したパスワードを残さない
$("password-dialog").addEventListener("close", () => $("password-form").reset());
$("password-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const currentCredential = $("password-current").value;
  const newPassword = $("password-new").value;
  let problem = "";
  if (!currentCredential) problem = "いまのパスワードを入力してください。";
  else if ([...newPassword].length < 12) problem = "新しいパスワードは12文字以上にしてください。";
  else if (newPassword !== $("password-confirm").value) problem = "新しいパスワードと確認用が違います。";
  $("password-error").textContent = problem;
  if (problem) return;

  $("password-submit").disabled = true;
  try {
    const response = await post("/api/admin/auth", { action: "password", currentCredential, newPassword });
    if (response.ok) {
      closePasswordDialog();
      $("toast").textContent = "管理パスワードを保存しました。";
      setTimeout(() => { $("toast").textContent = ""; }, 6000);
    } else if (response.status === 400) {
      $("password-error").textContent = "新しいパスワードは12〜256文字にしてください。";
    } else {
      $("password-error").textContent = authProblem(response.status, "いまのパスワードが違います。", "変更できませんでした");
    }
  } catch {
    $("password-error").textContent = "通信できませんでした。接続を確かめてください。";
  } finally {
    $("password-submit").disabled = false;
  }
});

// ---------- そのほか ----------

$("refresh").addEventListener("click", () => load());
$("export").addEventListener("click", () => {
  $("menu").open = false;
  if (!data.stats) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(data.stats, null, 2)], { type: "application/json" }));
  el("a", "", { href: url, download: `type-burst-stats-${data.stats.generatedAt.slice(0, 10)}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
});
$("menu").addEventListener("toggle", () => { $("export").disabled = !data.stats; });
document.addEventListener("click", (event) => {
  if ($("menu").open && !$("menu").contains(event.target)) $("menu").open = false;
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !$("menu").open) return;
  $("menu").open = false;
  $("menu").querySelector("summary").focus();
});

try {
  const response = await fetch("/api/admin/auth", { credentials: "same-origin", cache: "no-store" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  if ((await response.json()).authenticated) showApp();
  else showGate();
} catch {
  showGate("ログインしているか確かめられませんでした。接続を確かめて、ログインしてください。");
}
