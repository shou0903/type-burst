/*
 * プレイヤー別インサイト(D-130)。運営者専用。
 * - ログインは /api/admin/auth の HttpOnly Cookie セッション(D-131)。パスワードもトークンも保存しない。
 * - ニックネームは利用者の入力なので、DOMへは必ず textContent で入れる(innerHTMLは使わない)。
 */
(function () {
  "use strict";

  var CSRF_HEADERS = { "Content-Type": "application/json", "X-TB-CSRF": "1" };
  var DIFFICULTY = { easy: "かんたん", normal: "ふつう", hard: "むずかしい", god: "神" };
  var data = null;
  var openLabel = null;

  function $(id) { return document.getElementById(id); }

  function postAuth(payload) {
    return fetch("/api/admin/auth", {
      method: "POST",
      credentials: "same-origin",
      headers: CSRF_HEADERS,
      body: JSON.stringify(payload),
    });
  }

  function el(tag, text, className) {
    var node = document.createElement(tag);
    if (text !== undefined && text !== null) node.textContent = String(text);
    if (className) node.className = className;
    return node;
  }

  function fmtDateTime(iso) {
    if (!iso) return "-";
    return new Intl.DateTimeFormat("ja-JP", {
      timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
    }).format(new Date(iso));
  }
  function fmtAgo(iso) {
    if (!iso) return "";
    var diff = Date.now() - Date.parse(iso);
    var min = Math.round(diff / 60000);
    if (min < 1) return "たった今";
    if (min < 60) return min + "分前";
    var hour = Math.round(min / 60);
    if (hour < 48) return hour + "時間前";
    return Math.round(hour / 24) + "日前";
  }
  function fmtNum(n) { return Number(n || 0).toLocaleString("ja-JP"); }
  function fmtPct(n) { return n ? (n * 100).toFixed(1) + "%" : "-"; }
  function fmtDuration(ms) {
    var sec = Math.round((ms || 0) / 1000);
    if (sec < 60) return sec + "秒";
    var min = Math.floor(sec / 60);
    if (min < 60) return min + "分" + (sec % 60 ? (sec % 60) + "秒" : "");
    return Math.floor(min / 60) + "時間" + (min % 60) + "分";
  }
  function modeLabel(mode, difficulty) {
    if (mode === "daily") return "デイリー";
    return "サバイバル " + (DIFFICULTY[difficulty] || difficulty || "");
  }
  function favoriteLabel(key) {
    if (!key) return "-";
    if (key === "daily") return "デイリー";
    var parts = key.split(":");
    return modeLabel(parts[0], parts[1]);
  }
  function playerName(p) { return p.nickname ? p.nickname : "（名前なし）"; }

  async function load(initial) {
    $("refresh").disabled = true;
    try {
      var res = await fetch("/api/admin/players", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (res.status === 401) {
        showGate(initial === true ? "" : "ログインが切れました。もう一度ログインしてください。");
        return;
      }
      if (!res.ok) throw new Error("HTTP " + res.status);
      data = await res.json();
      $("gate").classList.add("hidden");
      $("app").classList.remove("hidden");
      render();
    } catch (e) {
      showGate("読み込めませんでした（" + (e && e.message ? e.message : "通信エラー") + "）。");
    } finally {
      $("refresh").disabled = false;
    }
  }

  function showGate(message) {
    $("app").classList.add("hidden");
    $("gate").classList.remove("hidden");
    $("gate-error").textContent = message;
    $("token").focus();
  }

  function render() {
    $("generated").textContent = "取得: " + fmtDateTime(data.generatedAt) + (data.summary.truncated ? "（人数が多いため一部だけ）" : "");
    renderKpis();
    renderBars($("daily-bars"), $("daily-labels"), data.daily.map(function (d) {
      return { value: d.players, sub: d.newPlayers, label: d.day.slice(8), title: d.day + "：遊んだ人 " + d.players + "人・うち初めて " + d.newPlayers + "人・プレイ " + d.plays + "回" };
    }), 5);
    var maxDay = data.daily.reduce(function (m, d) { return Math.max(m, d.players); }, 0);
    $("daily-max").textContent = "最大 " + maxDay + "人/日";
    renderBars($("hour-bars"), $("hour-labels"), data.hours.map(function (v, h) {
      return { value: v, sub: 0, label: h % 3 === 0 ? String(h) : "", title: h + "時台：" + v + "回" };
    }), 1);
    renderPlayers();
    renderTimeline();
  }

  function renderKpis() {
    var s = data.summary;
    var items = [
      ["記録のある人", s.players],
      ["24時間以内に遊んだ", s.active1d],
      ["7日以内に遊んだ", s.active7d],
      ["30日以内に遊んだ", s.active30d],
      ["30日のプレイ数", s.plays30d],
      ["30日の初プレイ", s.newPlayers30d],
      ["表示しない設定の人", s.optedOut],
    ];
    var root = $("kpis");
    root.replaceChildren();
    items.forEach(function (item) {
      var box = el("div", null, "kpi");
      box.appendChild(el("span", item[0], "faint"));
      box.appendChild(el("b", fmtNum(item[1])));
      root.appendChild(box);
    });
  }

  function renderBars(root, labels, rows, labelEvery) {
    root.replaceChildren();
    labels.replaceChildren();
    var max = rows.reduce(function (m, r) { return Math.max(m, r.value); }, 0) || 1;
    rows.forEach(function (r, i) {
      var bar = el("div", null, "bar");
      bar.title = r.title;
      var main = el("span");
      main.style.height = Math.round(((r.value - r.sub) / max) * 130) + "px";
      bar.appendChild(main);
      if (r.sub > 0) {
        var sub = el("span", null, "new");
        sub.style.height = Math.max(2, Math.round((r.sub / max) * 130)) + "px";
        bar.appendChild(sub);
      }
      root.appendChild(bar);
      labels.appendChild(el("span", i % labelEvery === 0 || labelEvery === 1 ? r.label : ""));
    });
  }

  function matches(query, p) {
    if (!query) return true;
    var q = query.toLowerCase();
    return (p.nickname || "").toLowerCase().indexOf(q) >= 0 || p.label.toLowerCase().indexOf(q) >= 0;
  }

  function lastMs(p) { return p.lastPlayedAt ? Date.parse(p.lastPlayedAt) : 0; }

  function renderPlayers() {
    var query = $("player-search").value.trim();
    var filter = $("player-filter").value;
    var sort = $("player-sort").value;
    var now = Date.now();
    var list = data.players.filter(function (p) {
      if (!matches(query, p)) return false;
      var age = now - lastMs(p);
      if (filter === "1d") return age <= 864e5;
      if (filter === "7d") return age <= 7 * 864e5;
      if (filter === "30d") return age <= 30 * 864e5;
      if (filter === "dormant") return age > 30 * 864e5;
      return true;
    });
    var sorters = {
      recent: function (a, b) { return lastMs(b) - lastMs(a); },
      games: function (a, b) { return b.totalGames - a.totalGames; },
      plays30d: function (a, b) { return b.plays30d - a.plays30d; },
      best: function (a, b) { return b.bestScore - a.bestScore; },
      first: function (a, b) { return Date.parse(b.firstPlayedAt || 0) - Date.parse(a.firstPlayedAt || 0); },
    };
    list.sort(sorters[sort] || sorters.recent);
    $("player-count").textContent = list.length + "人";

    var body = $("players");
    body.replaceChildren();
    list.forEach(function (p) {
      var tr = el("tr", null, "player-row");
      var who = el("td");
      who.appendChild(el("div", playerName(p)));
      var sub = el("div", p.label, "label");
      if (p.firstPlayIsKnown && p.firstPlayedAt && now - Date.parse(p.firstPlayedAt) <= 7 * 864e5) {
        sub.appendChild(document.createTextNode(" "));
        sub.appendChild(el("span", "新規", "tag new"));
      }
      who.appendChild(sub);
      tr.appendChild(who);
      var last = el("td", fmtDateTime(p.lastPlayedAt));
      last.appendChild(el("div", fmtAgo(p.lastPlayedAt), "faint"));
      tr.appendChild(last);
      tr.appendChild(el("td", p.firstPlayedAt ? fmtDateTime(p.firstPlayedAt) + (p.firstPlayIsKnown ? "" : " 以前") : "-"));
      [p.totalGames, p.plays7d, p.plays30d, p.activeDays30d, p.bestScore].forEach(function (v) { tr.appendChild(el("td", fmtNum(v), "num")); });
      tr.appendChild(el("td", p.bestKpm ? fmtNum(p.bestKpm) : "-", "num"));
      tr.appendChild(el("td", fmtPct(p.bestAccuracy), "num"));
      tr.appendChild(el("td", fmtDuration(p.totalPlaytimeMs), "num"));
      tr.appendChild(el("td", favoriteLabel(p.favoriteMode)));
      tr.appendChild(el("td", p.currentStreak + "日（最長" + p.bestStreak + "）", "num"));
      tr.appendChild(el("td", p.duelWins || p.duelLosses ? p.duelWins + "勝" + p.duelLosses + "敗" : "-", "num"));
      tr.addEventListener("click", function () {
        openLabel = openLabel === p.label ? null : p.label;
        renderPlayers();
      });
      body.appendChild(tr);

      if (openLabel === p.label) {
        var detail = el("tr", null, "detail-row");
        var cell = el("td");
        cell.colSpan = 14;
        if (p.recent.length === 0) {
          cell.appendChild(el("p", "保存されたプレイがありません。", "faint"));
        } else {
          var table = el("table");
          var head = el("tr");
          ["日時", "モード", "スコア", "KPM", "正確率", "連鎖", "時間"].forEach(function (h) { head.appendChild(el("th", h)); });
          table.appendChild(head);
          p.recent.forEach(function (r) {
            var row = el("tr");
            row.appendChild(el("td", fmtDateTime(r.playedAt)));
            row.appendChild(el("td", modeLabel(r.mode, r.difficulty)));
            row.appendChild(el("td", fmtNum(r.score), "num"));
            row.appendChild(el("td", fmtNum(r.kpm), "num"));
            row.appendChild(el("td", fmtPct(r.accuracy), "num"));
            row.appendChild(el("td", fmtNum(r.maxChain), "num"));
            row.appendChild(el("td", fmtDuration(r.survivedMs), "num"));
            table.appendChild(row);
          });
          cell.appendChild(table);
        }
        detail.appendChild(cell);
        body.appendChild(detail);
      }
    });
  }

  function renderTimeline() {
    var query = $("timeline-search").value.trim();
    var list = data.timeline.filter(function (t) { return matches(query, t); });
    $("timeline-count").textContent = list.length + "件";
    var body = $("timeline");
    body.replaceChildren();
    list.forEach(function (t) {
      var tr = el("tr");
      tr.appendChild(el("td", fmtDateTime(t.playedAt)));
      var who = el("td");
      who.appendChild(document.createTextNode(t.nickname || "（名前なし）"));
      who.appendChild(el("span", " " + t.label, "label"));
      tr.appendChild(who);
      tr.appendChild(el("td", modeLabel(t.mode, t.difficulty)));
      tr.appendChild(el("td", fmtNum(t.score), "num"));
      tr.appendChild(el("td", fmtNum(t.kpm), "num"));
      tr.appendChild(el("td", fmtPct(t.accuracy), "num"));
      tr.appendChild(el("td", fmtNum(t.maxChain), "num"));
      tr.appendChild(el("td", fmtDuration(t.survivedMs), "num"));
      body.appendChild(tr);
    });
  }

  $("login").addEventListener("submit", async function (event) {
    event.preventDefault();
    var credential = $("token").value;
    if (!credential) return;
    var button = $("login-submit");
    button.disabled = true;
    $("gate-error").textContent = "";
    try {
      var res = await postAuth({ action: "login", credential: credential });
      if (res.status === 401) { $("gate-error").textContent = "パスワードが違います。"; return; }
      if (res.status === 429) { $("gate-error").textContent = "試した回数が多すぎます。15分ほど待ってからもう一度どうぞ。"; return; }
      if (!res.ok) { $("gate-error").textContent = "ログインできませんでした（HTTP " + res.status + "）。"; return; }
      var result = await res.json().catch(function () { return {}; });
      $("token").value = "";
      $("setup-note").classList.toggle("hidden", !(result && result.passwordSet === false));
      await load();
    } catch (e) {
      $("gate-error").textContent = "通信できませんでした。";
    } finally {
      button.disabled = false;
    }
  });
  $("refresh").addEventListener("click", function () { load(); });
  $("logout").addEventListener("click", async function () {
    try { await postAuth({ action: "logout" }); } catch (e) { /* Cookie は期限で切れる */ }
    data = null;
    showGate("ログアウトしました。");
  });
  ["player-search", "player-filter", "player-sort"].forEach(function (id) {
    $(id).addEventListener("input", function () { if (data) renderPlayers(); });
  });
  $("timeline-search").addEventListener("input", function () { if (data) renderTimeline(); });

  load(true);
})();
