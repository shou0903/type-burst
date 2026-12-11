/*
 * 学校・教室向けページの申込一覧(D-132)。運営者専用。
 * - ログインは /api/admin/auth の HttpOnly Cookie セッション(D-131)。
 * - 申込の中身は外部の人が書いたものなので、DOMへは必ず textContent で入れる(innerHTMLは使わない)。
 */
(function () {
  "use strict";

  var CSRF_HEADERS = { "Content-Type": "application/json", "X-TB-CSRF": "1" };
  var ORG = { classroom: "塾・教室", school: "学校", other: "その他" };
  var STATUS = { new: "未対応", replied: "返信済み", closed: "完了" };
  var STUDENTS = { "1-10": "10人まで", "11-40": "11〜40人", "41-100": "41〜100人", "101+": "101人以上" };
  var DEVICES = { chromebook: "Chromebook", windows: "Windows", mac: "Mac", "ipad-keyboard": "iPad（キーボード付き）", other: "その他" };
  var items = [];

  function $(id) { return document.getElementById(id); }
  function el(tag, text, className) {
    var node = document.createElement(tag);
    if (text !== undefined && text !== null) node.textContent = String(text);
    if (className) node.className = className;
    return node;
  }
  function fmt(iso) {
    return new Intl.DateTimeFormat("ja-JP", {
      timeZone: "Asia/Tokyo", year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
    }).format(new Date(iso));
  }
  function postAuth(payload) {
    return fetch("/api/admin/auth", { method: "POST", credentials: "same-origin", headers: CSRF_HEADERS, body: JSON.stringify(payload) });
  }
  function postInquiry(payload) {
    return fetch("/api/inquiry", { method: "POST", credentials: "same-origin", headers: CSRF_HEADERS, body: JSON.stringify(payload) });
  }

  function showGate(message) {
    $("app").classList.add("hidden");
    $("gate").classList.remove("hidden");
    $("gate-error").textContent = message || "";
    $("token").focus();
  }

  async function load(initial) {
    $("refresh").disabled = true;
    try {
      var res = await fetch("/api/inquiry", { credentials: "same-origin", cache: "no-store" });
      if (res.status === 401) {
        showGate(initial === true ? "" : "ログインが切れました。もう一度ログインしてください。");
        return;
      }
      if (!res.ok) throw new Error("HTTP " + res.status);
      var data = await res.json();
      items = data.inquiries || [];
      $("generated").textContent = "取得：" + fmt(data.generatedAt);
      $("gate").classList.add("hidden");
      $("app").classList.remove("hidden");
      render();
    } catch (e) {
      showGate("読み込めませんでした（" + (e && e.message ? e.message : "通信エラー") + "）。");
    } finally {
      $("refresh").disabled = false;
    }
  }

  function kpi(label, value) {
    var box = el("div", null, "kpi");
    box.appendChild(el("span", label, "muted"));
    box.appendChild(el("b", value));
    return box;
  }

  function render() {
    var kpis = $("kpis");
    kpis.replaceChildren(
      kpi("申込の合計", items.length),
      kpi("塾・教室", items.filter(function (i) { return i.orgType === "classroom"; }).length),
      kpi("学校", items.filter(function (i) { return i.orgType === "school"; }).length),
      kpi("未対応", items.filter(function (i) { return i.status === "new"; }).length),
    );
    var filter = $("filter").value;
    var shown = items.filter(function (item) {
      if (filter === "new") return item.status === "new";
      if (filter === "open") return item.status !== "closed";
      return true;
    });
    var list = $("list");
    list.replaceChildren();
    if (shown.length === 0) {
      list.appendChild(el("p", items.length ? "この条件の申込はありません。" : "まだ申込はありません。", "panel empty"));
      return;
    }
    shown.forEach(function (item) { list.appendChild(card(item)); });
  }

  function card(item) {
    var panel = el("article", null, "panel");
    var head = el("div", null, "card-head");
    var title = el("h2");
    title.appendChild(el("span", ORG[item.orgType] || item.orgType, "tag" + (item.orgType === "classroom" ? " classroom" : "")));
    title.appendChild(el("span", STATUS[item.status] || item.status, "tag" + (item.status === "new" ? " new" : "")));
    title.appendChild(document.createTextNode(item.organization));
    head.appendChild(title);
    head.appendChild(el("span", fmt(item.receivedAt), "faint"));
    panel.appendChild(head);

    var meta = el("dl", null, "meta");
    function row(label, value) {
      meta.appendChild(el("dt", label));
      meta.appendChild(el("dd", value || "-"));
    }
    row("お名前", item.name);
    var mailRow = el("dd");
    var mail = el("a", item.email);
    mail.href = "mailto:" + encodeURIComponent(item.email).replace(/%40/g, "@");
    mailRow.appendChild(mail);
    meta.appendChild(el("dt", "メール"));
    meta.appendChild(mailRow);
    row("生徒数", STUDENTS[item.students] || "");
    row("端末", (item.devices || []).map(function (d) { return DEVICES[d] || d; }).join("、"));
    row("経路", item.source || "");
    panel.appendChild(meta);
    if (item.message) panel.appendChild(el("p", item.message, "message"));

    var actions = el("div", null, "actions");
    var select = el("select");
    select.setAttribute("aria-label", "対応状況");
    Object.keys(STATUS).forEach(function (key) {
      var option = el("option", STATUS[key]);
      option.value = key;
      if (key === item.status) option.selected = true;
      select.appendChild(option);
    });
    select.addEventListener("change", async function () {
      select.disabled = true;
      var res = await postInquiry({ action: "status", id: item.id, status: select.value });
      select.disabled = false;
      if (res.status === 401) return showGate("ログインが切れました。もう一度ログインしてください。");
      if (!res.ok) { alert("変更できませんでした（HTTP " + res.status + "）"); return; }
      item.status = select.value;
      render();
    });
    actions.appendChild(select);
    var del = el("button", "削除", "danger");
    del.type = "button";
    del.addEventListener("click", async function () {
      if (!confirm("「" + item.organization + "」の申込を削除します。元に戻せません。よろしいですか？")) return;
      var res = await postInquiry({ action: "delete", id: item.id });
      if (res.status === 401) return showGate("ログインが切れました。もう一度ログインしてください。");
      if (!res.ok) { alert("削除できませんでした（HTTP " + res.status + "）"); return; }
      items = items.filter(function (i) { return i.id !== item.id; });
      render();
    });
    actions.appendChild(del);
    panel.appendChild(actions);
    return panel;
  }

  $("login").addEventListener("submit", async function (event) {
    event.preventDefault();
    var credential = $("token").value;
    if (!credential) return;
    $("login-submit").disabled = true;
    $("gate-error").textContent = "";
    try {
      var res = await postAuth({ action: "login", credential: credential });
      if (res.status === 429) { $("gate-error").textContent = "試行回数が多すぎます。15分ほど待ってください。"; return; }
      if (!res.ok) { $("gate-error").textContent = "パスワードが違います。"; return; }
      $("token").value = "";
      await load(false);
    } catch (e) {
      $("gate-error").textContent = "通信できませんでした。";
    } finally {
      $("login-submit").disabled = false;
    }
  });
  $("refresh").addEventListener("click", function () { load(false); });
  $("filter").addEventListener("change", render);
  $("logout").addEventListener("click", async function () {
    await postAuth({ action: "logout" });
    showGate("ログアウトしました。");
  });

  load(true);
})();
