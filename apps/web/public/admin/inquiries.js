/** 申込: 学校・教室向けページのフォームに届いた申込(D-132)。 */
import { ago, dateTime, el, empty, panel, switcher } from "./ui.js";

const ORG = { classroom: "塾・教室", school: "学校", other: "その他" };
const STATUS = { new: "未対応", replied: "返信済み", closed: "完了" };
const STUDENTS = { "1-10": "10人まで", "11-40": "11〜40人", "41-100": "41〜100人", "101+": "101人以上" };
const DEVICES = { chromebook: "Chromebook", windows: "Windows", mac: "Mac", "ipad-keyboard": "iPad（キーボード付き）", other: "その他" };

function card(item, { post, changed }) {
  const message = el("p.pd-error", null, { role: "alert" });
  const actions = el("div.pd-actions");

  async function send(payload, apply) {
    const buttons = actions.querySelectorAll("button");
    buttons.forEach((button) => { button.disabled = true; });
    message.textContent = "";
    try {
      const response = await post(payload);
      if (response.status === 401) return;
      if (response.ok) {
        apply();
        changed();
        return;
      }
      message.textContent = `変更できませんでした（HTTP ${response.status}）。もう一度お試しください。`;
    } catch {
      message.textContent = "通信できませんでした。接続を確かめて、もう一度お試しください。";
    }
    buttons.forEach((button) => { button.disabled = false; });
  }

  function drawActions() {
    actions.replaceChildren(
      el("div.pd-switch", Object.entries(STATUS).map(([key, text]) => el("button", text, {
        type: "button",
        "aria-pressed": String(item.status === key),
        onclick: () => {
          if (item.status !== key) send({ action: "status", id: item.id, status: key }, () => { item.status = key; });
        },
      })), { role: "group", "aria-label": "対応状況" }),
      el("button.pd-btn.is-danger", "削除", { type: "button", onclick: confirmDelete }),
    );
  }

  function confirmDelete() {
    const cancel = el("button.pd-btn", "やめる", { type: "button", onclick: drawActions });
    actions.replaceChildren(
      el("strong", "この申込を削除します。元に戻せません。"),
      el("button.pd-btn.is-danger", "削除する", {
        type: "button", onclick: () => send({ action: "delete", id: item.id }, () => { item.deleted = true; }),
      }),
      cancel,
    );
    cancel.focus();
  }
  drawActions();

  const facts = [
    ["お名前", item.name],
    ["メール", el("a", item.email, { href: `mailto:${encodeURIComponent(item.email).replace(/%40/g, "@")}` })],
    ["生徒数", STUDENTS[item.students]],
    ["端末", (item.devices || []).map((device) => DEVICES[device] || device).join("、")],
    ["経路", item.source],
  ];
  return el(`article.pd-inquiry${item.status === "new" ? ".is-new" : ""}`, [
    el("header", [
      el("span.pd-tag", ORG[item.orgType] || item.orgType),
      el("h2", item.organization),
      el("span.pd-sub", `${dateTime(item.receivedAt)}（${ago(item.receivedAt)}）`),
    ]),
    el("dl.pd-facts", facts.map(([label, value]) => [el("dt", label), el("dd", value || "-")])),
    item.message && el("p.pd-message", item.message),
    actions,
    message,
  ]);
}

export function render(root, context) {
  const items = context.data.inquiries.inquiries;
  const filter = ["new", "replied", "closed", "all"].includes(context.sub) ? context.sub : "open";
  const shown = items.filter((item) => filter === "all" || (filter === "open" ? item.status !== "closed" : item.status === filter));
  const count = (status) => items.filter((item) => item.status === status).length;
  const changed = () => {
    context.data.inquiries.inquiries = items.filter((item) => !item.deleted);
    context.refreshView();
  };

  root.replaceChildren(
    switcher("申込の絞り込み", [
      ["#inquiries/open", `対応中 ${count("new") + count("replied")}`],
      ["#inquiries/new", `未対応 ${count("new")}`],
      ["#inquiries/replied", `返信済み ${count("replied")}`],
      ["#inquiries/closed", `完了 ${count("closed")}`],
      ["#inquiries/all", `すべて ${items.length}`],
    ], `#inquiries/${filter}`),
    el("p.pd-note", "返信は運営用のメール（contact@type-burst.com）から送ってください。申込は受付から1年で自動的に消えます。"),
    shown.length
      ? el("div.pd-inquiries", shown.map((item) => card(item, { post: context.postInquiry, changed })))
      : panel("申込", empty(items.length ? "この条件の申込はありません。" : "まだ申込はありません。"), { wide: true }),
  );
}
