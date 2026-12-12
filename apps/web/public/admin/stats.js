/**
 * 管理者統計ダッシュボード(D-094, D-095で拡張)のクライアントロジック。
 * 認証情報は保存せず、/api/admin/auth のログインで発行される HttpOnly Cookie セッションだけを使う(D-131)。
 */
(function () {
  "use strict";

  const DIFFICULTY_COLORS = { easy: "#5fe8b6", normal: "#6fc0ff", hard: "#ffdf70", god: "#ff8a70" };
  const DIFFICULTY_GLYPHS = { easy: "◆", normal: "●", hard: "★", god: "▲" };
  const DIFFICULTY_LABELS = { easy: "初級", normal: "中級", hard: "上級", god: "神級" };
  const DIFFICULTY_ORDER = ["easy", "normal", "hard", "god"];
  const WEEKDAY_LABELS = ["日", "月", "火", "水", "木", "金", "土"];

  const byId = (id) => document.getElementById(id);
  const gate = byId("pd-gate");
  const loginForm = byId("pd-login-form");
  const gateInput = byId("pd-token-input");
  const gateButton = byId("pd-token-submit");
  const gateError = byId("pd-gate-error");
  const dashboard = byId("pd-dashboard");
  const refreshButton = byId("pd-refresh");
  const logoutButton = byId("pd-logout");
  const exportButton = byId("pd-export");
  const passwordChangeButton = byId("pd-password-change");
  const passwordModal = byId("pd-password-modal");
  const passwordForm = byId("pd-password-form");
  const passwordCloseButton = byId("pd-password-close");
  const passwordCancelButton = byId("pd-password-cancel");
  const passwordSubmitButton = byId("pd-password-submit");
  const currentCredentialInput = byId("pd-current-credential");
  const newPasswordInput = byId("pd-new-password");
  const passwordConfirmInput = byId("pd-password-confirm");
  const passwordError = byId("pd-password-error");
  const passwordStatus = byId("pd-password-status");
  const generatedAtNode = byId("pd-generated-at");

  const CSRF_HEADERS = { "Content-Type": "application/json", "X-TB-CSRF": "1" };
  const LOGIN_LABEL = "ログイン";
  const LOGIN_BUSY_LABEL = "確認中…";
  const PASSWORD_SUBMIT_LABEL = "変更する";
  const PASSWORD_BUSY_LABEL = "変更中…";
  let loadInFlight = false;
  let loginInFlight = false;
  let logoutInFlight = false;
  let passwordChangeInFlight = false;
  let modalReturnFocus = null;

  function showGate(message) {
    dashboard.classList.add("pd-hidden");
    gate.classList.remove("pd-hidden");
    gateError.textContent = message || "";
    gateInput.focus();
  }

  function showDashboard() {
    gate.classList.add("pd-hidden");
    dashboard.classList.remove("pd-hidden");
  }

  function setButtonBusy(button, busy, busyLabel) {
    if (!button) return;
    if (busy) {
      if (!button.dataset.idleLabel) button.dataset.idleLabel = button.textContent || "";
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      if (busyLabel) button.textContent = busyLabel;
    } else {
      button.disabled = false;
      button.removeAttribute("aria-busy");
      if (button.dataset.idleLabel !== undefined) {
        button.textContent = button.dataset.idleLabel;
        delete button.dataset.idleLabel;
      }
    }
  }

  async function fetchStats() {
    const res = await fetch("/api/admin/stats", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (res.status === 401) {
      throw new Error("UNAUTHORIZED");
    }
    if (!res.ok) {
      throw new Error("HTTP_" + res.status);
    }
    return res.json();
  }

  async function load(options) {
    if (loadInFlight) return false;
    loadInFlight = true;
    try {
      const data = await fetchStats();
      showDashboard();
      render(data);
      return true;
    } catch (error) {
      if (error && error.message === "UNAUTHORIZED") {
        showGate(options && options.initial ? "" : "ログインが切れました。管理パスワードでログインしてください。");
        return;
      }
      showGate("統計の取得に失敗しました。しばらくしてから再度お試しください。");
    } finally {
      loadInFlight = false;
    }
    return false;
  }

  async function login(credential) {
    if (loginInFlight) return;
    loginInFlight = true;
    gateError.textContent = "";
    setButtonBusy(gateButton, true, LOGIN_BUSY_LABEL);
    try {
      const res = await fetch("/api/admin/auth", {
        method: "POST",
        credentials: "same-origin",
        headers: CSRF_HEADERS,
        body: JSON.stringify({ action: "login", credential }),
      });
      if (res.status === 401 || res.status === 403) {
        gateError.textContent = "管理パスワードまたは復旧トークンが正しくありません。";
        gateInput.focus();
        return;
      }
      if (res.status === 429) {
        gateError.textContent = "試行回数が多すぎます。しばらく待ってから再度お試しください。";
        return;
      }
      if (!res.ok) {
        gateError.textContent = "ログインに失敗しました。しばらくしてから再度お試しください。";
        return;
      }
      const result = await res.json().catch(() => ({}));
      gateInput.value = "";
      const loaded = await load();
      if (loaded && result && result.passwordSet === false) {
        // 初回は復旧トークンでログインしているので、そのまま管理パスワードを決めてもらう
        openPasswordModal();
        currentCredentialInput.value = credential;
        passwordStatus.textContent = "まだ管理パスワードが設定されていません。次回からはこのパスワードだけでログインできます。";
        window.setTimeout(() => newPasswordInput.focus(), 0);
      }
    } catch {
      gateError.textContent = "ログインに失敗しました。ネットワーク接続を確認してください。";
    } finally {
      loginInFlight = false;
      setButtonBusy(gateButton, false, LOGIN_LABEL);
    }
  }

  function clearPasswordMessages() {
    passwordError.textContent = "";
    passwordStatus.textContent = "";
  }

  function focusableModalElements() {
    return Array.from(
      passwordModal.querySelectorAll(
        "button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])",
      ),
    ).filter((element) => element.getAttribute("aria-hidden") !== "true");
  }

  function closePasswordModal() {
    if (passwordChangeInFlight) return;
    passwordModal.classList.add("pd-hidden");
    passwordModal.setAttribute("aria-hidden", "true");
    document.body.classList.remove("pd-modal-open");
    clearPasswordMessages();
    passwordForm.reset();
    const returnFocus = modalReturnFocus;
    modalReturnFocus = null;
    if (returnFocus && typeof returnFocus.focus === "function" && document.contains(returnFocus)) returnFocus.focus();
  }

  function openPasswordModal() {
    if (passwordModal.classList.contains("pd-hidden")) {
      modalReturnFocus = document.activeElement;
      clearPasswordMessages();
      passwordForm.reset();
      passwordModal.classList.remove("pd-hidden");
      passwordModal.setAttribute("aria-hidden", "false");
      document.body.classList.add("pd-modal-open");
      window.setTimeout(() => currentCredentialInput.focus(), 0);
    }
  }

  function handlePasswordModalKeydown(event) {
    if (passwordModal.classList.contains("pd-hidden")) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closePasswordModal();
      return;
    }
    if (event.key !== "Tab") return;
    const elements = focusableModalElements();
    if (elements.length === 0) {
      event.preventDefault();
      return;
    }
    const first = elements[0];
    const last = elements[elements.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function passwordValidationError(currentCredential, newPassword, confirmation) {
    if (!currentCredential) return "現在のパスワードまたは復旧トークンを入力してください。";
    if (!newPassword) return "新しい管理パスワードを入力してください。";
    if (newPassword.length < 12) return "新しい管理パスワードは12文字以上で設定してください。";
    if (!confirmation) return "確認用のパスワードを入力してください。";
    if (newPassword !== confirmation) return "新しい管理パスワードが一致しません。";
    return "";
  }

  async function changePassword(currentCredential, newPassword) {
    if (passwordChangeInFlight) return;
    passwordChangeInFlight = true;
    clearPasswordMessages();
    setButtonBusy(passwordSubmitButton, true, PASSWORD_BUSY_LABEL);
    try {
      const res = await fetch("/api/admin/auth", {
        method: "POST",
        credentials: "same-origin",
        headers: CSRF_HEADERS,
        body: JSON.stringify({ action: "password", currentCredential, newPassword }),
      });
      if (res.status === 401 || res.status === 403) {
        passwordError.textContent = "現在のパスワードまたは復旧トークンが正しくありません。";
        currentCredentialInput.focus();
        return;
      }
      if (res.status === 429) {
        passwordError.textContent = "試行回数が多すぎます。しばらく待ってから再度お試しください。";
        return;
      }
      if (res.status === 400) {
        passwordError.textContent = "新しい管理パスワードを確認してください（12文字以上）。";
        newPasswordInput.focus();
        return;
      }
      if (!res.ok) {
        passwordError.textContent = "パスワード変更に失敗しました。しばらくしてから再度お試しください。";
        return;
      }
      passwordForm.reset();
      passwordStatus.textContent = "管理パスワードを設定しました。次回からはこのパスワードでログインできます。";
      passwordCloseButton.focus();
    } catch {
      passwordError.textContent = "パスワード変更に失敗しました。ネットワーク接続を確認してください。";
    } finally {
      passwordChangeInFlight = false;
      setButtonBusy(passwordSubmitButton, false, PASSWORD_SUBMIT_LABEL);
    }
  }

  function format(value, digits) {
    if (value === null || value === undefined || Number.isNaN(value)) return "-";
    return Number(value).toLocaleString("ja-JP", {
      maximumFractionDigits: digits === undefined ? 0 : digits,
      minimumFractionDigits: digits === undefined ? 0 : digits,
    });
  }

  function formatDate(iso) {
    if (!iso) return "-";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString("ja-JP", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  }

  // ------------------------------------------------------------------
  // 行動データ(バックエンドの集計レスポンス)
  // ------------------------------------------------------------------

  const BEHAVIOR_SOURCE_LABELS = {
    direct: "直接訪問",
    "google-organic": "Google検索",
    "bing-organic": "Bing検索",
    "yahoo-organic": "Yahoo!検索",
    guide: "ガイド",
    social: "SNS",
    share: "共有リンク",
    newsletter: "ニュースレター",
    news: "ニュース掲載",
    other: "その他",
  };
  const BEHAVIOR_MODE_LABELS = {
    survival: "サバイバル",
    daily: "デイリー",
    duel: "CPU対戦",
    tutorial: "チュートリアル",
  };
  const BEHAVIOR_DIFFICULTY_LABELS = {
    easy: "初級",
    normal: "中級",
    hard: "上級",
    god: "神級",
  };
  const BEHAVIOR_ACTION_LABELS = {
    retry: "もう一戦",
    analysis: "分析を見る",
    title: "タイトルへ",
    share: "共有",
    open: "開く",
    line: "LINEで送る",
    copy_link: "リンクをコピー",
    copy_text: "テキストをコピー",
    save_image: "画像を保存",
    submit_success: "ランキング登録成功",
    submit_error: "ランキング登録失敗",
    skip: "スキップ",
    ranking: "ランキング",
    back: "戻る",
    copy: "コピー",
    nav: "ナビゲーション",
    start: "開始",
    complete: "完了",
    exit: "途中終了",
    run: "実行",
    lookup: "照会",
    practice: "候補練習完了",
    drill: "20秒ドリル完了",
    issue: "発行",
    restore: "復元",
    delete: "削除",
  };
  const BEHAVIOR_FUNNEL_LABELS = {
    content_entry: "流入・ページ到達",
    entry: "流入・ページ到達",
    screen_view: "画面表示",
    game_started: "ゲーム開始",
    game_start: "ゲーム開始",
    game_finished: "ゲーム完了",
    game_finish: "ゲーム完了",
    result_action: "結果画面の行動",
    tutorial_completed: "チュートリアル完了",
  };
  const BEHAVIOR_ENTRY_POINT_LABELS = {
    home: "ホーム",
    retry: "もう一戦",
    analysis: "分析画面",
    daily: "デイリー",
    tutorial: "チュートリアル",
    onboarding: "初回導線",
    share: "共有リンク",
  };
  const BEHAVIOR_OUTCOME_LABELS = {
    topout: "ゲームオーバー（積み上がり）",
    topped_out: "ゲームオーバー（積み上がり）",
    time_limit: "時間切れ",
    win: "勝利",
    loss: "敗北",
  };
  const BEHAVIOR_STATUS_LABELS = {
    started: "開始",
    success: "成功",
    error: "失敗",
    cancel: "キャンセル",
  };
  const BEHAVIOR_FEATURE_LABELS = {
    burst: "BURST",
    bomb: "ボム",
    prism: "プリズム",
    chain: "連鎖",
    fever: "FEVER",
    clutch: "CLUTCH CLEAR",
  };
  const BEHAVIOR_TOOL_LABELS = {
    speed: "タイピング速度測定",
    sentence: "文章タイピング練習",
    weak_key: "苦手キー練習",
    number_symbol: "数字・記号練習",
    input_method: "入力方式判定",
    workload: "作業時間換算",
    romaji: "ローマ字入力ラボ",
    japanese_input: "日本語入力の速度測定",
    home_position: "ホームポジション練習",
    kana_romaji: "ローマ字タイピング練習",
  };
  const BEHAVIOR_SETTING_LABELS = {
    sound: "サウンド",
    reduced_motion: "控えめな演出",
    high_contrast: "ハイコントラスト",
    font_scale: "文字サイズ",
    on: "オン",
    off: "オフ",
    standard: "標準",
    large: "大きめ",
    xlarge: "特大",
  };
  const BEHAVIOR_FAILURE_SURFACE_LABELS = {
    fetch: "データ取得",
    render: "画面表示",
    share: "共有",
    transfer: "引き継ぎ",
    ranking: "ランキング",
    analysis: "分析",
    game: "ゲーム",
    mobile: "モバイル導線",
    telemetry: "計測",
    other: "その他",
  };
  const BEHAVIOR_FAILURE_KIND_LABELS = {
    network: "ネットワーク",
    invalid_response: "不正な応答",
    timeout: "タイムアウト",
    unsupported: "非対応",
    blocked: "ブロック",
    unknown: "不明",
  };
  const BEHAVIOR_DETAIL_GROUPS = {
    performance: [
      { key: "entryPoints", aliases: ["entryPoints", "byEntryPoint", "entryPointBreakdown"], label: "入口", kind: "entryPoint" },
      { key: "outcomes", aliases: ["outcomes", "byOutcome", "outcomeBreakdown"], label: "ゲーム結果", kind: "outcome" },
      { key: "scoreBands", aliases: ["scoreBands", "byScoreBand", "scoreBandBreakdown"], label: "スコア帯", kind: "scoreBand" },
      { key: "kpmBands", aliases: ["kpmBands", "byKpmBand", "kpmBandBreakdown"], label: "KPM帯", kind: "kpmBand" },
      { key: "accuracyBands", aliases: ["accuracyBands", "byAccuracyBand", "accuracyBandBreakdown"], label: "正確率帯", kind: "accuracyBand" },
      { key: "chainBands", aliases: ["chainBands", "byChainBand", "chainBandBreakdown"], label: "連鎖帯", kind: "chainBand" },
      { key: "durationBands", aliases: ["durationBands", "byDurationBand", "durationBandBreakdown"], label: "プレイ時間帯", kind: "durationBand" },
      { key: "levelBands", aliases: ["levelBands", "byLevelBand", "levelBandBreakdown"], label: "到達レベル帯", kind: "levelBand" },
    ],
    operations: [
      { key: "features", aliases: ["features", "featureUsage", "byFeature"], label: "機能利用", kind: "feature" },
      { key: "shareActions", aliases: ["shareActions", "byShareAction"], label: "共有アクション", kind: "shareAction" },
      { key: "rankingActions", aliases: ["rankingActions", "byRankingAction"], label: "ランキングアクション", kind: "rankingAction" },
      { key: "analysisActions", aliases: ["analysisActions", "byAnalysisAction"], label: "分析アクション", kind: "analysisAction" },
      { key: "transferStatuses", aliases: ["transferStatuses", "byTransferStatus"], label: "引き継ぎ状態", kind: "transferStatus" },
      { key: "mobileActions", aliases: ["mobileActions", "byMobileAction"], label: "モバイル導線", kind: "mobileAction" },
      { key: "settingChanges", aliases: ["settingChanges", "settingsChanges", "bySettingChange"], label: "設定変更", kind: "settingChange" },
      { key: "tools", aliases: ["tools", "toolUsage", "byTool"], label: "練習ツール利用", kind: "tool" },
      { key: "toolActions", aliases: ["toolActions", "byToolAction"], label: "練習ツール操作", kind: "toolAction" },
      { key: "failures", aliases: ["failures", "flowFailures", "byFailure"], label: "失敗", kind: "failure" },
    ],
  };

  function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function numberValue(value) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "") {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
    if (isRecord(value)) {
      for (const key of ["value", "count", "total", "unique", "rate", "ratio", "percentage"]) {
        const nested = numberValue(value[key]);
        if (nested !== null) return nested;
      }
    }
    return null;
  }

  function valueFrom(source, keys) {
    if (!isRecord(source)) return null;
    for (const key of keys) {
      const value = numberValue(source[key]);
      if (value !== null) return value;
    }
    return null;
  }

  function firstRecord(...values) {
    return values.find((value) => isRecord(value)) || null;
  }

  function firstArray(...values) {
    return values.find((value) => Array.isArray(value)) || [];
  }

  /** 配列・辞書のどちらで返ってきても、表示用の行にそろえる。 */
  function toRows(value) {
    if (Array.isArray(value)) return value.filter((row) => isRecord(row));
    if (!isRecord(value)) return [];
    return Object.entries(value).map(([key, row]) => {
      if (isRecord(row)) return { key, ...row };
      return { key, count: row };
    });
  }

  function rowKey(row, fallback) {
    if (!isRecord(row)) return fallback || "-";
    const value = row.key ?? row.name ?? row.label ?? row.source ?? row.mode ?? row.difficulty ?? row.action ?? row.actionName ?? row.stage ?? row.entryPoint ?? row.outcome ?? row.feature ?? row.status ?? row.setting ?? row.band ?? row.bucket ?? row.surface ?? row.value;
    return value === null || value === undefined || value === "" ? fallback || "-" : String(value);
  }

  function rowMetric(row, keys) {
    return valueFrom(row, keys);
  }

  function formatPercent(value) {
    const numeric = numberValue(value);
    if (numeric === null) return "-";
    const percent = numeric >= 0 && numeric <= 1 ? numeric * 100 : numeric;
    return format(percent, 1) + "%";
  }

  function clampPercent(value) {
    const numeric = numberValue(value);
    if (numeric === null) return 0;
    const percent = numeric >= 0 && numeric <= 1 ? numeric * 100 : numeric;
    return Math.max(0, Math.min(100, percent));
  }

  function behaviorToday(behavior) {
    return Object.assign(
      {},
      ...[
        behavior,
        behavior.counts,
        behavior.metrics,
        behavior.kpis,
        behavior.todayStats,
        behavior.todayKpis,
        behavior.today && behavior.today.counts,
        behavior.today && behavior.today.metrics,
        behavior.today && behavior.today.eventCounts,
        behavior.today,
      ].filter((value) => isRecord(value)),
    );
  }

  function behaviorMetric(behavior, today, todayKeys, rootKeys, eventKeys) {
    return valueFrom(today, todayKeys) ?? valueFrom(today.eventCounts, eventKeys || []) ?? valueFrom(behavior, rootKeys || todayKeys);
  }

  function todayEventMetric(today, keys) {
    return valueFrom(today, keys) ?? valueFrom(today.eventCounts, keys);
  }

  function behaviorCollections(behavior, today, aliases) {
    const values = [];
    for (const alias of aliases) {
      values.push(today[alias], behavior[alias], behavior.breakdowns && behavior.breakdowns[alias], behavior.breakdown && behavior.breakdown[alias]);
    }
    return values.find((value) => Array.isArray(value) || isRecord(value)) || null;
  }

  function normalizeTrend(behavior) {
    const daily = firstRecord(behavior.daily, behavior.history) || {};
    const collection = firstArray(
      behavior.trend30,
      behavior.trend,
      behavior.recentTrend,
      behavior.dailyTrend,
      behavior.history,
      daily.trend30,
      daily.trend,
      daily.recentDays,
    );
    const rawCollection = collection.length > 0 ? collection : behavior.trend30 || behavior.trend || behavior.recentTrend || daily.trend30 || daily.trend || daily.recentDays;
    const rows = Array.isArray(rawCollection) ? rawCollection : toRows(rawCollection);
    return rows
      .filter((row) => isRecord(row))
      .slice(-30)
      .map((row) => ({
        date: String(row.date ?? row.day ?? row.at ?? ""),
        sessions: rowMetric(row, ["sessions", "sessionCount", "uniqueSessions"]),
        players: rowMetric(row, ["anonymousIds", "anonymousIdCount", "uniqueAnonymousIds", "players", "playerCount", "uniquePlayers"]),
        newPlayers: rowMetric(row, ["newIds", "newAnonymousIds", "newPlayers", "newPlayerCount"]),
        starts: rowMetric(row, ["gameStarts", "gameStartCount", "starts", "startCount"]),
        finishes: rowMetric(row, ["gameFinishes", "gameFinishCount", "finishes", "finishCount"]),
      }));
  }

  function behaviorLabel(kind, value) {
    const maps = {
      source: BEHAVIOR_SOURCE_LABELS,
      mode: BEHAVIOR_MODE_LABELS,
      difficulty: BEHAVIOR_DIFFICULTY_LABELS,
      action: BEHAVIOR_ACTION_LABELS,
      funnel: BEHAVIOR_FUNNEL_LABELS,
      entryPoint: BEHAVIOR_ENTRY_POINT_LABELS,
      outcome: BEHAVIOR_OUTCOME_LABELS,
      feature: BEHAVIOR_FEATURE_LABELS,
      shareAction: BEHAVIOR_ACTION_LABELS,
      rankingAction: BEHAVIOR_ACTION_LABELS,
      analysisAction: BEHAVIOR_ACTION_LABELS,
      mobileAction: BEHAVIOR_ACTION_LABELS,
      transferStatus: BEHAVIOR_STATUS_LABELS,
      settingChange: BEHAVIOR_SETTING_LABELS,
      tool: BEHAVIOR_TOOL_LABELS,
      toolAction: BEHAVIOR_ACTION_LABELS,
      failureSurface: BEHAVIOR_FAILURE_SURFACE_LABELS,
      failureKind: BEHAVIOR_FAILURE_KIND_LABELS,
    };
    const mapped = maps[kind] && maps[kind][value];
    if (mapped) return mapped;
    const band = (unit) => {
      if (value === "unknown") return "不明";
      if (value.indexOf("under-") === 0) return value.slice(6).replace("s", "") + unit + "未満";
      if (value.endsWith("+")) return value.slice(0, -1).replace("s", "") + unit + "以上";
      return value.replace(/s/g, "").replace("-", "〜") + unit;
    };
    if (kind === "scoreBand") return band("点");
    if (kind === "kpmBand") return band(" KPM");
    if (kind === "accuracyBand") return band("%");
    if (kind === "chainBand") return band("連鎖");
    if (kind === "durationBand") return band("秒");
    if (kind === "levelBand") return "LEVEL " + band("");
    return value;
  }

  function drawBehaviorTrendChart(canvas, points) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(1, rect.width || canvas.clientWidth || 640);
    const height = Math.max(1, rect.height || canvas.clientHeight || 240);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const series = [
      { key: "sessions", label: "セッション", color: "#6fc0ff" },
      { key: "players", label: "匿名ID", color: "#5fe8b6" },
      { key: "starts", label: "ゲーム開始", color: "#ffdf70" },
      { key: "finishes", label: "ゲーム完了", color: "#ff8a70" },
    ].filter((item) => points.some((point) => numberValue(point[item.key]) !== null));

    if (points.length === 0 || series.length === 0) {
      return false;
    }

    const padding = { top: 18, right: 14, bottom: 30, left: 42 };
    const plotWidth = Math.max(1, width - padding.left - padding.right);
    const plotHeight = Math.max(1, height - padding.top - padding.bottom);
    const values = [];
    points.forEach((point) => {
      series.forEach((item) => {
        const value = numberValue(point[item.key]);
        if (value !== null) values.push(value);
      });
    });
    const maxValue = Math.max(1, ...values);
    const stepX = points.length > 1 ? plotWidth / (points.length - 1) : 0;
    const xAt = (index) => padding.left + index * stepX;
    const yAt = (value) => padding.top + plotHeight - (value / maxValue) * plotHeight;

    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.lineWidth = 1;
    ctx.font = "10px sans-serif";
    ctx.fillStyle = "#8a93ad";
    ctx.textAlign = "right";
    for (let i = 0; i <= 3; i += 1) {
      const ratio = i / 3;
      const y = padding.top + ratio * plotHeight;
      ctx.beginPath();
      ctx.moveTo(padding.left, y);
      ctx.lineTo(width - padding.right, y);
      ctx.stroke();
      ctx.fillText(format(Math.round(maxValue * (1 - ratio))), padding.left - 8, y + 3);
    }

    ctx.textAlign = "center";
    const labelStep = Math.max(1, Math.ceil(points.length / 7));
    points.forEach((point, index) => {
      if (index % labelStep !== 0 && index !== points.length - 1) return;
      const date = String(point.date || "");
      const label = date.length >= 10 ? date.slice(5, 10) : date.slice(0, 10);
      if (label) ctx.fillText(label, xAt(index), height - 9);
    });

    series.forEach((item) => {
      ctx.beginPath();
      let started = false;
      points.forEach((point, index) => {
        const value = numberValue(point[item.key]);
        if (value === null) {
          started = false;
          return;
        }
        const x = xAt(index);
        const y = yAt(value);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      });
      ctx.strokeStyle = item.color;
      ctx.lineWidth = 2;
      ctx.stroke();

      points.forEach((point, index) => {
        const value = numberValue(point[item.key]);
        if (value === null) return;
        ctx.beginPath();
        ctx.arc(xAt(index), yAt(value), 2.5, 0, Math.PI * 2);
        ctx.fillStyle = item.color;
        ctx.fill();
      });
    });
    ctx.textAlign = "left";
    return true;
  }

  function renderBehaviorLegend(points) {
    const legend = byId("pd-behavior-trend-legend");
    legend.replaceChildren();
    const series = [
      { key: "sessions", label: "セッション", color: "#6fc0ff" },
      { key: "players", label: "匿名ID", color: "#5fe8b6" },
      { key: "starts", label: "ゲーム開始", color: "#ffdf70" },
      { key: "finishes", label: "ゲーム完了", color: "#ff8a70" },
    ];
    series.forEach((item) => {
      if (!points.some((point) => numberValue(point[item.key]) !== null)) return;
      const entry = document.createElement("span");
      entry.className = "pd-behavior-legend-item";
      entry.setAttribute("role", "listitem");
      const swatch = document.createElement("i");
      swatch.className = "pd-behavior-legend-swatch";
      swatch.style.backgroundColor = item.color;
      swatch.setAttribute("aria-hidden", "true");
      entry.appendChild(swatch);
      const label = document.createElement("span");
      label.textContent = item.label;
      entry.appendChild(label);
      legend.appendChild(entry);
    });
  }

  function normalizeFunnel(behavior, today) {
    const collection =
      behaviorCollections(behavior, today, ["funnel", "todayFunnel", "conversionFunnel"]) ||
      behaviorCollections(behavior, today, ["stages"]);
    let rows = toRows(collection);
    if (rows.length === 0) {
      const fallback = [
        ["content_entry", todayEventMetric(today, ["contentEntries", "entries", "entryCount", "contentEntryCount", "content_entry"])],
        ["game_started", todayEventMetric(today, ["gameStarts", "gameStartCount", "starts", "startCount", "game_start", "game_started"])],
        ["game_finished", todayEventMetric(today, ["gameFinishes", "gameFinishCount", "finishes", "finishCount", "game_finish", "game_finished"])],
      ];
      rows = fallback.filter(([, count]) => count !== null).map(([key, count]) => ({ key, count }));
    }
    return rows.slice(0, 12).map((row) => ({
      key: rowKey(row),
      events: rowMetric(row, ["events", "eventCount", "count", "total"]),
      sessions: rowMetric(row, ["sessions", "sessionCount", "uniqueSessions"]),
      players: rowMetric(row, ["anonymousIds", "anonymousIdCount", "uniqueAnonymousIds", "players", "playerCount", "uniquePlayers"]),
      rate: rowMetric(row, ["rate", "conversionRate", "completionRate", "ratio"]),
    }));
  }

  function appendMetric(label, value, suffix) {
    const span = document.createElement("span");
    span.className = "pd-behavior-metric";
    const name = document.createElement("span");
    name.textContent = label;
    span.appendChild(name);
    const number = document.createElement("strong");
    number.textContent = value === null ? "-" : suffix === "%" ? formatPercent(value) : format(value) + (suffix || "");
    span.appendChild(number);
    return span;
  }

  function renderBehaviorFunnel(behavior, today) {
    const list = byId("pd-behavior-funnel");
    const empty = byId("pd-behavior-funnel-empty");
    list.replaceChildren();
    const rows = normalizeFunnel(behavior, today);
    empty.classList.toggle("pd-hidden", rows.length > 0);
    if (rows.length === 0) return;
    const firstCount = rows.find((row) => row.events !== null)?.events;
    rows.forEach((row) => {
      const item = document.createElement("div");
      item.className = "pd-funnel-row";
      item.setAttribute("role", "listitem");
      const top = document.createElement("div");
      top.className = "pd-funnel-row-head";
      const label = document.createElement("span");
      label.textContent = behaviorLabel("funnel", row.key);
      top.appendChild(label);
      const count = document.createElement("strong");
      count.textContent = row.events === null ? "-" : "イベント " + format(row.events) + "件";
      top.appendChild(count);
      item.appendChild(top);
      const bar = document.createElement("div");
      bar.className = "pd-funnel-bar";
      const fill = document.createElement("i");
      const rate = row.rate !== null ? clampPercent(row.rate) : firstCount && row.events !== null ? (row.events / firstCount) * 100 : 0;
      fill.style.width = Math.max(0, Math.min(100, rate)) + "%";
      fill.setAttribute("aria-hidden", "true");
      bar.appendChild(fill);
      item.appendChild(bar);
      const metrics = document.createElement("div");
      metrics.className = "pd-behavior-row-metrics";
      metrics.appendChild(appendMetric("転換率", row.rate === null && firstCount && row.events !== null ? (row.events / firstCount) * 100 : row.rate, "%"));
      if (row.sessions !== null) metrics.appendChild(appendMetric("セッション", row.sessions));
      if (row.players !== null) metrics.appendChild(appendMetric("匿名ID", row.players));
      item.appendChild(metrics);
      list.appendChild(item);
    });
  }

  function normalizeBreakdownRows(collection) {
    return toRows(collection)
      .slice(0, 20)
      .map((row) => ({
        raw: row,
        key: rowKey(row),
        events: rowMetric(row, ["events", "eventCount", "count", "total"]),
        sessions: rowMetric(row, ["sessions", "sessionCount", "uniqueSessions"]),
      players: rowMetric(row, ["anonymousIds", "anonymousIdCount", "uniqueAnonymousIds", "players", "playerCount", "uniquePlayers"]),
        share: rowMetric(row, ["share", "rate", "ratio", "percentage"]),
      }));
  }

  function renderBehaviorBreakdown(containerId, emptyId, collection, kind) {
    const list = byId(containerId);
    const empty = byId(emptyId);
    list.replaceChildren();
    const rows = normalizeBreakdownRows(collection);
    empty.classList.toggle("pd-hidden", rows.length > 0);
    if (rows.length === 0) return;
    const maxEvents = Math.max(1, ...rows.map((row) => row.events || 0));
    rows.forEach((row) => {
      const item = document.createElement("div");
      item.className = "pd-behavior-list-row";
      item.setAttribute("role", "listitem");
      const head = document.createElement("div");
      head.className = "pd-behavior-list-head";
      const label = document.createElement("span");
      label.textContent = behaviorLabel(kind, row.key);
      head.appendChild(label);
      const eventTotal = document.createElement("strong");
      eventTotal.textContent = row.events === null ? "-" : format(row.events) + "件";
      head.appendChild(eventTotal);
      item.appendChild(head);
      const meter = document.createElement("div");
      meter.className = "pd-behavior-list-meter";
      const fill = document.createElement("i");
      fill.style.width = Math.max(0, Math.min(100, ((row.events || 0) / maxEvents) * 100)) + "%";
      fill.setAttribute("aria-hidden", "true");
      meter.appendChild(fill);
      item.appendChild(meter);
      const metrics = document.createElement("div");
      metrics.className = "pd-behavior-row-metrics";
      metrics.appendChild(appendMetric("イベント", row.events));
      metrics.appendChild(appendMetric("セッション", row.sessions));
      metrics.appendChild(appendMetric("匿名ID", row.players));
      if (row.share !== null) metrics.appendChild(appendMetric("構成比", row.share, "%"));
      item.appendChild(metrics);
      list.appendChild(item);
    });
  }

  function detailRowLabel(row, kind) {
    if (!isRecord(row)) return "-";
    const raw = isRecord(row.raw) ? row.raw : row;
    if (kind === "settingChange") {
      const setting = raw.setting ?? raw.name;
      const value = raw.value ?? raw.option;
      if (setting && value) return behaviorLabel("settingChange", String(setting)) + "：" + behaviorLabel("settingChange", String(value));
      if (setting) return behaviorLabel("settingChange", String(setting));
    }
    if (kind === "failure") {
      const surface = raw.surface ?? raw.area;
      const failureKind = raw.kind ?? raw.failureKind ?? raw.reason;
      if (surface && failureKind) {
        return behaviorLabel("failureSurface", String(surface)) + " / " + behaviorLabel("failureKind", String(failureKind));
      }
      if (surface) return behaviorLabel("failureSurface", String(surface));
      if (failureKind) return behaviorLabel("failureKind", String(failureKind));
    }
    return behaviorLabel(kind, rowKey(row));
  }

  function renderBehaviorDetailCard(definition, collection) {
    const card = document.createElement("div");
    card.className = "pd-behavior-detail-card";
    const head = document.createElement("div");
    head.className = "pd-behavior-detail-card-head";
    const title = document.createElement("h4");
    title.textContent = definition.label;
    head.appendChild(title);
    const note = document.createElement("span");
    note.textContent = definition.note || "イベント・セッション・匿名ID";
    head.appendChild(note);
    card.appendChild(head);

    const rows = normalizeBreakdownRows(collection);
    if (rows.length === 0) {
      const empty = document.createElement("p");
      empty.className = "pd-behavior-detail-empty";
      empty.textContent = "データがありません";
      card.appendChild(empty);
      return card;
    }

    const list = document.createElement("div");
    list.className = "pd-behavior-detail-list";
    list.setAttribute("role", "list");
    list.setAttribute("aria-label", definition.label + "の集計");
    const maxEvents = Math.max(1, ...rows.map((row) => row.events || 0));
    rows.forEach((row) => {
      const item = document.createElement("div");
      item.className = "pd-behavior-detail-row";
      item.setAttribute("role", "listitem");
      const top = document.createElement("div");
      top.className = "pd-behavior-list-head";
      const label = document.createElement("span");
      label.textContent = detailRowLabel(row, definition.kind);
      top.appendChild(label);
      const eventTotal = document.createElement("strong");
      eventTotal.textContent = row.events === null ? "-" : format(row.events) + "件";
      top.appendChild(eventTotal);
      item.appendChild(top);
      const meter = document.createElement("div");
      meter.className = "pd-behavior-list-meter";
      const fill = document.createElement("i");
      fill.style.width = Math.max(0, Math.min(100, ((row.events || 0) / maxEvents) * 100)) + "%";
      fill.setAttribute("aria-hidden", "true");
      meter.appendChild(fill);
      item.appendChild(meter);
      const metrics = document.createElement("div");
      metrics.className = "pd-behavior-row-metrics";
      metrics.appendChild(appendMetric("イベント", row.events));
      metrics.appendChild(appendMetric("セッション", row.sessions));
      metrics.appendChild(appendMetric("匿名ID", row.players));
      if (row.share !== null) metrics.appendChild(appendMetric("構成比", row.share, "%"));
      item.appendChild(metrics);
      list.appendChild(item);
    });
    card.appendChild(list);
    return card;
  }

  function renderBehaviorDetailGroup(behavior, today, groupKey, gridId, emptyId) {
    const grid = byId(gridId);
    const empty = byId(emptyId);
    grid.replaceChildren();
    let rendered = 0;
    BEHAVIOR_DETAIL_GROUPS[groupKey].forEach((definition) => {
      const collection = behaviorCollections(behavior, today, definition.aliases);
      if (!Array.isArray(collection) && !isRecord(collection)) return;
      rendered += 1;
      grid.appendChild(renderBehaviorDetailCard(definition, collection));
    });
    empty.classList.toggle("pd-hidden", rendered > 0);
  }

  function renderBehaviorDetails(behavior, today) {
    renderBehaviorDetailGroup(behavior, today, "performance", "pd-behavior-performance-grid", "pd-behavior-performance-empty");
    renderBehaviorDetailGroup(behavior, today, "operations", "pd-behavior-operations-grid", "pd-behavior-operations-empty");
  }

  function renderBehaviorRetention(behavior) {
    const unavailable = byId("pd-behavior-retention-unavailable");
    const valuesNode = byId("pd-behavior-retention-values");
    const note = byId("pd-behavior-retention-note");
    const retention = firstRecord(behavior.retention, behavior.repeat, behavior.repeatRate, behavior.retentionRates) || {};
    const rates = Array.isArray(behavior.retention) ? behavior.retention : Array.isArray(behavior.retentionRates) ? behavior.retentionRates : [];
    const hasHashSecret = retention.hashSecretConfigured !== false && behavior.hashSecretConfigured !== false;
    const hasAnyRate =
      ["d1", "d7", "d30"].some((key) => valueFrom(retention, [key, key + "Rate", key + "Retention"]) !== null) ||
      rates.some((row) => isRecord(row) && [1, 7, 30].includes(Number(row.day ?? row.days)) && numberValue(row) !== null);
    const explicitlyUnavailable = retention.available === false || retention.enabled === false;
    const available = hasHashSecret && !explicitlyUnavailable && (retention.available === true || retention.enabled === true || hasAnyRate);

    if (!available) {
      unavailable.textContent = hasHashSecret
        ? "利用不可：匿名プレイヤーID単位の継続計測データがまだありません。"
        : "利用不可：匿名プレイヤーIDのハッシュ秘密情報が設定されていません。";
      unavailable.classList.remove("pd-hidden");
      valuesNode.classList.add("pd-hidden");
      note.textContent = "匿名プレイヤーID単位。個人を特定する情報は使用していません。";
      return;
    }

    unavailable.classList.add("pd-hidden");
    valuesNode.classList.remove("pd-hidden");
    const rateFor = (day, aliases) =>
      valueFrom(retention, aliases) ??
      numberValue(rates.find((row) => isRecord(row) && Number(row.day ?? row.days) === day));
    const d1 = rateFor(1, ["d1", "d1Rate", "d1Retention"]);
    const d7 = rateFor(7, ["d7", "d7Rate", "d7Retention"]);
    const d30 = rateFor(30, ["d30", "d30Rate", "d30Retention"]);
    byId("pd-behavior-retention-d1").textContent = formatPercent(d1);
    byId("pd-behavior-retention-d7").textContent = formatPercent(d7);
    byId("pd-behavior-retention-d30").textContent = formatPercent(d30);
    note.textContent = "匿名プレイヤーID単位。個人を特定する情報は使用していません。";
  }

  function renderBehavior(data) {
    const empty = byId("pd-behavior-empty");
    const content = byId("pd-behavior-content");
    const behavior = isRecord(data && data.behavior) ? data.behavior : null;
    if (!behavior || behavior.available === false) {
      empty.textContent = "行動データはまだ利用できません。計測APIの集計結果が返ると、ここに表示されます。";
      empty.classList.remove("pd-hidden");
      content.classList.add("pd-hidden");
      return;
    }

    empty.classList.add("pd-hidden");
    content.classList.remove("pd-hidden");
    const today = behaviorToday(behavior);
    const sessions = behaviorMetric(behavior, today, ["sessions", "sessionCount", "uniqueSessions"], ["todaySessions", "todaySessionCount"]);
    const players = behaviorMetric(
      behavior,
      today,
      ["anonymousIds", "anonymousIdCount", "uniqueAnonymousIds", "players", "playerCount", "uniquePlayers"],
      ["todayAnonymousIds", "todayAnonymousIdCount", "todayUniqueAnonymousIds", "todayPlayers"],
    );
    const newPlayers = behaviorMetric(
      behavior,
      today,
      ["newIds", "newAnonymousIds", "newPlayers", "newPlayerCount"],
      ["todayNewIds", "todayNewAnonymousIds", "todayNewPlayers"],
    );
    const starts = behaviorMetric(
      behavior,
      today,
      ["gameStarts", "gameStartCount", "starts", "startCount"],
      ["todayGameStarts", "todayGameStartCount", "todayStarts"],
      ["game_start", "game_started", "gameStart"],
    );
    const finishes = behaviorMetric(
      behavior,
      today,
      ["gameFinishes", "gameFinishCount", "finishes", "finishCount"],
      ["todayGameFinishes", "todayGameFinishCount", "todayFinishes"],
      ["game_finish", "game_finished", "gameFinish"],
    );
    const completion = valueFrom(today, ["completionRate", "completion", "finishRate"]) ?? valueFrom(behavior, ["todayCompletionRate"]);

    byId("pd-behavior-kpi-sessions").textContent = sessions === null ? "-" : format(sessions);
    byId("pd-behavior-kpi-players").textContent = players === null ? "-" : format(players);
    byId("pd-behavior-kpi-new-players").textContent = newPlayers === null ? "-" : format(newPlayers);
    byId("pd-behavior-kpi-starts").textContent = starts === null ? "-" : format(starts);
    byId("pd-behavior-kpi-finishes").textContent = finishes === null ? "-" : format(finishes);
    byId("pd-behavior-kpi-completion").textContent =
      completion !== null ? formatPercent(completion) : starts && starts > 0 && finishes !== null ? formatPercent(finishes / starts) : "-";

    const trend = normalizeTrend(behavior);
    const trendCanvas = byId("pd-chart-behavior-trend");
    const trendAvailable = drawBehaviorTrendChart(trendCanvas, trend);
    byId("pd-behavior-trend-empty").classList.toggle("pd-hidden", trendAvailable);
    byId("pd-behavior-trend-period").textContent = trend.length > 0 ? trend[0].date.slice(0, 10) + " 〜 " + trend[trend.length - 1].date.slice(0, 10) : "-";
    renderBehaviorLegend(trend);

    renderBehaviorFunnel(behavior, today);
    renderBehaviorBreakdown(
      "pd-behavior-source-list",
      "pd-behavior-source-empty",
      behaviorCollections(behavior, today, ["sources", "bySource", "sourceBreakdown", "contentSources"]),
      "source",
    );
    renderBehaviorBreakdown(
      "pd-behavior-mode-list",
      "pd-behavior-mode-empty",
      behaviorCollections(behavior, today, ["modes", "byMode", "modeBreakdown"]),
      "mode",
    );
    renderBehaviorBreakdown(
      "pd-behavior-difficulty-list",
      "pd-behavior-difficulty-empty",
      behaviorCollections(behavior, today, ["difficulties", "byDifficulty", "difficultyBreakdown"]),
      "difficulty",
    );
    renderBehaviorBreakdown(
      "pd-behavior-result-action-list",
      "pd-behavior-result-action-empty",
      behaviorCollections(behavior, today, ["resultActions", "resultAction", "byResultAction", "actions"]),
      "action",
    );
    renderBehaviorDetails(behavior, today);
    renderBehaviorRetention(behavior);
  }

  // ------------------------------------------------------------------
  // Canvas描画: 棒グラフ(ヒストグラム・トレンド・活動パターン共通)
  // ------------------------------------------------------------------

  /**
   * 棒グラフを描画する。tooltipEl を渡すと、マウスホバーで最も近い棒の値を表示する。
   * レイアウト計算(padding・barWidth)はツールチップ側の当たり判定と共有するため、
   * この関数の中に閉じ込めている。
   */
  function drawBarChart(canvas, bars, options) {
    const opts = options || {};
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const height = Math.max(1, rect.height || 180);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    if (!bars || bars.length === 0) {
      ctx.fillStyle = "#8a93ad";
      ctx.font = "13px sans-serif";
      ctx.fillText("データがありません", 8, height / 2);
      detachTooltip(canvas);
      return;
    }

    const padding = { top: 10, right: 8, bottom: opts.showLabels === false ? 8 : 24, left: 8 };
    const plotWidth = width - padding.left - padding.right;
    const plotHeight = height - padding.top - padding.bottom;
    const maxValue = Math.max(1, ...bars.map((b) => b.value));
    const gap = opts.gap === undefined ? 4 : opts.gap;
    const barWidth = Math.max(1, plotWidth / bars.length - gap);

    ctx.font = "10px sans-serif";
    bars.forEach((bar, i) => {
      const x = padding.left + i * (barWidth + gap);
      const barHeight = (bar.value / maxValue) * plotHeight;
      const y = padding.top + plotHeight - barHeight;
      ctx.fillStyle = bar.color || opts.color || "#6fc0ff";
      ctx.fillRect(x, y, barWidth, barHeight);

      if (bar.label && opts.showLabels !== false) {
        ctx.fillStyle = "#8a93ad";
        ctx.textAlign = "center";
        ctx.fillText(bar.label, x + barWidth / 2, height - 8);
      }
    });
    ctx.textAlign = "left";

    if (opts.tooltipEl) {
      attachBarTooltip(canvas, opts.tooltipEl, bars, padding, barWidth, gap, opts.tooltipFormat);
    } else {
      detachTooltip(canvas);
    }
  }

  const tooltipHandlers = new WeakMap();

  function detachTooltip(canvas) {
    const existing = tooltipHandlers.get(canvas);
    if (existing) {
      canvas.removeEventListener("mousemove", existing.move);
      canvas.removeEventListener("mouseleave", existing.leave);
      tooltipHandlers.delete(canvas);
    }
  }

  function attachBarTooltip(canvas, tooltipEl, bars, padding, barWidth, gap, formatFn) {
    detachTooltip(canvas);
    const move = (event) => {
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const index = Math.floor((x - padding.left) / (barWidth + gap));
      const bar = bars[index];
      if (!bar) {
        tooltipEl.classList.remove("is-visible");
        return;
      }
      tooltipEl.textContent = formatFn ? formatFn(bar) : bar.label + ": " + bar.value;
      tooltipEl.style.left = x + "px";
      tooltipEl.style.top = event.clientY - rect.top + "px";
      tooltipEl.classList.add("is-visible");
    };
    const leave = () => tooltipEl.classList.remove("is-visible");
    canvas.addEventListener("mousemove", move);
    canvas.addEventListener("mouseleave", leave);
    tooltipHandlers.set(canvas, { move, leave });
  }

  function histogramToBars(hist, color) {
    if (!hist || hist.length === 0) return [];
    return hist.map((bucket) => ({
      value: bucket.count,
      color,
      label: Math.round(bucket.rangeStart).toString(),
      rangeStart: bucket.rangeStart,
      rangeEnd: bucket.rangeEnd,
    }));
  }

  // ------------------------------------------------------------------
  // Canvas描画: 折れ線(14日間の平均推移)
  // ------------------------------------------------------------------

  function drawLineChart(canvas, points, color) {
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const height = Math.max(1, rect.height || 180);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const valid = points.filter((p) => p.value !== null && p.value !== undefined);
    if (valid.length === 0) {
      ctx.fillStyle = "#8a93ad";
      ctx.font = "13px sans-serif";
      ctx.fillText("データがありません", 8, height / 2);
      return;
    }

    const padding = { top: 12, right: 10, bottom: 20, left: 10 };
    const plotWidth = width - padding.left - padding.right;
    const plotHeight = height - padding.top - padding.bottom;
    const values = valid.map((p) => p.value);
    const maxValue = Math.max(...values);
    const minValue = Math.min(0, Math.min(...values));
    const span = Math.max(1, maxValue - minValue);
    const stepX = points.length > 1 ? plotWidth / (points.length - 1) : 0;

    const xAt = (i) => padding.left + i * stepX;
    const yAt = (v) => padding.top + plotHeight - ((v - minValue) / span) * plotHeight;

    // 塗りつぶし(グラデーション)
    ctx.beginPath();
    let started = false;
    points.forEach((p, i) => {
      if (p.value === null || p.value === undefined) return;
      const x = xAt(i);
      const y = yAt(p.value);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    });
    const gradient = ctx.createLinearGradient(0, padding.top, 0, height - padding.bottom);
    gradient.addColorStop(0, hexWithAlpha(color, 0.28));
    gradient.addColorStop(1, hexWithAlpha(color, 0));
    const lastValidIndex = [...points].reverse().findIndex((p) => p.value !== null && p.value !== undefined);
    const firstValidIndex = points.findIndex((p) => p.value !== null && p.value !== undefined);
    if (firstValidIndex >= 0 && lastValidIndex >= 0) {
      ctx.lineTo(xAt(points.length - 1 - lastValidIndex), height - padding.bottom);
      ctx.lineTo(xAt(firstValidIndex), height - padding.bottom);
      ctx.closePath();
      ctx.fillStyle = gradient;
      ctx.fill();
    }

    // 線
    ctx.beginPath();
    started = false;
    points.forEach((p, i) => {
      if (p.value === null || p.value === undefined) return;
      const x = xAt(i);
      const y = yAt(p.value);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    });
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();

    // 点
    points.forEach((p, i) => {
      if (p.value === null || p.value === undefined) return;
      ctx.beginPath();
      ctx.arc(xAt(i), yAt(p.value), 2.5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    });
  }

  function hexWithAlpha(hex, alpha) {
    const value = hex.replace("#", "");
    const r = parseInt(value.slice(0, 2), 16);
    const g = parseInt(value.slice(2, 4), 16);
    const b = parseInt(value.slice(4, 6), 16);
    return "rgba(" + r + "," + g + "," + b + "," + alpha + ")";
  }

  // ------------------------------------------------------------------
  // テーブル
  // ------------------------------------------------------------------

  function renderTable(container, rows, columns, emptyText) {
    container.innerHTML = "";
    if (!rows || rows.length === 0) {
      const empty = document.createElement("p");
      empty.className = "pd-empty";
      empty.textContent = emptyText || "データがありません";
      container.appendChild(empty);
      return;
    }
    const table = document.createElement("table");
    table.className = "pd-table";
    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");
    for (const col of columns) {
      const th = document.createElement("th");
      th.textContent = col.label;
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    const rankClass = (i) => (i === 0 ? "pd-rank-1" : i === 1 ? "pd-rank-2" : i === 2 ? "pd-rank-3" : "");

    const tbody = document.createElement("tbody");
    rows.forEach((row, index) => {
      const tr = document.createElement("tr");
      columns.forEach((col, colIndex) => {
        const td = document.createElement("td");
        td.textContent = col.render ? col.render(row, index) : row[col.key];
        if (colIndex === 0) {
          const cls = rankClass(index);
          if (cls) td.className = cls;
        }
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    container.appendChild(table);
  }

  // ------------------------------------------------------------------
  // 描画本体
  // ------------------------------------------------------------------

  let latestData = null;
  let activeDifficulty = "normal";

  function render(data) {
    latestData = data;
    generatedAtNode.textContent = "生成: " + formatDate(data.generatedAt);

    renderTopKpi(data);
    renderBehavior(data);
    renderDifficultyOverview(data);
    renderDailySection(data);
    renderSurvivalTab(activeDifficulty);
    renderActivitySection(data);
  }

  function renderTopKpi(data) {
    byId("pd-kpi-shares").textContent = format(data.shares.totalCreated);

    const totalAll = DIFFICULTY_ORDER.reduce((sum, d) => sum + (data.survival[d].total || 0), 0);
    byId("pd-kpi-survival-total-all").textContent = format(totalAll);
    byId("pd-kpi-nickname-count").textContent =
      "ユニークニックネーム " + format(data.survivalActivity.uniqueNicknameCount) + "（サンプル内）";

    byId("pd-kpi-daily-participants").textContent = format(data.daily.todayStats.participants);
    byId("pd-kpi-daily-kpm").textContent = data.daily.todayStats.kpm ? format(data.daily.todayStats.kpm.avg, 0) : "-";
    byId("pd-kpi-daily-accuracy").textContent = data.daily.todayStats.accuracy
      ? format(data.daily.todayStats.accuracy.avg, 1) + "%"
      : "-";
  }

  function renderDifficultyOverview(data) {
    const grid = byId("pd-difficulty-grid");
    grid.innerHTML = "";
    for (const difficulty of DIFFICULTY_ORDER) {
      const stat = data.survival[difficulty];
      const color = DIFFICULTY_COLORS[difficulty];

      const card = document.createElement("div");
      card.className = "pd-difficulty-card" + (difficulty === activeDifficulty ? " is-active" : "");
      card.style.setProperty("--pd-diff-color", color);
      card.dataset.difficulty = difficulty;

      const head = document.createElement("div");
      head.className = "pd-difficulty-head";
      head.textContent = DIFFICULTY_GLYPHS[difficulty] + " " + DIFFICULTY_LABELS[difficulty];
      card.appendChild(head);

      const total = document.createElement("div");
      total.className = "pd-difficulty-total";
      total.textContent = format(stat.total);
      card.appendChild(total);

      const chartBox = document.createElement("div");
      chartBox.className = "pd-difficulty-mini-chart";
      const canvas = document.createElement("canvas");
      chartBox.appendChild(canvas);
      card.appendChild(chartBox);

      const stats = document.createElement("div");
      stats.className = "pd-difficulty-stats";
      const medianScore = stat.score ? format(stat.score.median) : "-";
      const maxChain = stat.maxChain ? format(stat.maxChain.max) : "-";
      stats.innerHTML =
        "<span>中央値 <strong>" + medianScore + "</strong></span>" +
        "<span>最大連鎖 <strong>" + maxChain + "</strong></span>";
      card.appendChild(stats);

      card.addEventListener("click", () => {
        activeDifficulty = difficulty;
        renderDifficultyOverview(latestData);
        renderSurvivalTab(difficulty);
      });

      grid.appendChild(card);
      // DOMに挿入された後でないと getBoundingClientRect が正しく取れない
      drawBarChart(canvas, histogramToBars(stat.scoreHistogram, color), { showLabels: false, gap: 2 });
    }
  }

  function renderDailySection(data) {
    const daily = data.daily;

    // 直近30日間の参加者数
    const trendBars = daily.recentDays
      .slice()
      .reverse()
      .map((d) => ({ value: d.participants, color: "#6fc0ff", label: d.date.slice(5), date: d.date }));
    drawBarChart(byId("pd-chart-daily-trend"), trendBars, {
      tooltipEl: byId("pd-tooltip-daily-trend"),
      tooltipFormat: (bar) => bar.date + "： " + bar.value + "人",
    });

    // 直近14日間の平均推移(折れ線)
    const trend = daily.recentTrend.slice().reverse();
    drawLineChart(
      byId("pd-chart-trend-score"),
      trend.map((t) => ({ value: t.avgScore, label: t.date })),
      "#ff8a70",
    );
    drawLineChart(
      byId("pd-chart-trend-kpm"),
      trend.map((t) => ({ value: t.avgKpm, label: t.date })),
      "#6fc0ff",
    );
    drawLineChart(
      byId("pd-chart-trend-accuracy"),
      trend.map((t) => ({ value: t.avgAccuracy, label: t.date })),
      "#5fe8b6",
    );

    // 本日の分布
    drawBarChart(byId("pd-chart-daily-score"), histogramToBars(daily.todayStats.scoreHistogram, "#ff8a70"));
    drawBarChart(byId("pd-chart-daily-kpm"), histogramToBars(daily.todayStats.kpmHistogram, "#6fc0ff"));
    drawBarChart(byId("pd-chart-daily-accuracy"), histogramToBars(daily.todayStats.accuracyHistogram, "#5fe8b6"));

    renderTable(
      byId("pd-table-daily-top"),
      daily.todayStats.top,
      [
        { label: "順位", render: (_row, i) => String(i + 1) },
        { label: "ニックネーム", key: "nickname" },
        { label: "スコア", render: (row) => format(row.score) },
        { label: "KPM", render: (row) => format(row.kpm) },
        { label: "正確率", render: (row) => format(row.accuracy, 1) + "%" },
      ],
      "本日の記録はまだありません",
    );
  }

  function renderSurvivalTab(difficulty) {
    activeDifficulty = difficulty;
    const data = latestData;
    if (!data) return;
    const stat = data.survival[difficulty];
    const color = DIFFICULTY_COLORS[difficulty];

    document.querySelectorAll(".pd-tab").forEach((tab) => {
      tab.classList.toggle("is-active", tab.dataset.difficulty === difficulty);
    });
    document.querySelectorAll(".pd-difficulty-card").forEach((card) => {
      card.classList.toggle("is-active", card.dataset.difficulty === difficulty);
    });
    byId("pd-survival-detail-glyph").textContent = DIFFICULTY_GLYPHS[difficulty];

    drawBarChart(byId("pd-chart-survival-score"), histogramToBars(stat.scoreHistogram, color), {
      tooltipEl: byId("pd-tooltip-survival-score"),
      tooltipFormat: (bar) => format(bar.rangeStart) + "〜" + format(bar.rangeEnd) + "： " + bar.value + "件",
    });
    drawBarChart(byId("pd-chart-survival-chain"), histogramToBars(stat.maxChainHistogram, color));
    drawBarChart(byId("pd-chart-survival-level"), histogramToBars(stat.levelHistogram, color));

    renderTable(
      byId("pd-table-survival-top"),
      stat.top,
      [
        { label: "順位", render: (_row, i) => String(i + 1) },
        { label: "ニックネーム", key: "nickname" },
        { label: "スコア", render: (row) => format(row.score) },
        { label: "最大連鎖", key: "maxChain" },
        { label: "LEVEL", key: "level" },
        { label: "送信日時", render: (row) => formatDate(row.submittedAt) },
      ],
      "まだ記録がありません",
    );

    const chainSummary = stat.maxChain;
    const levelSummary = stat.level;
    byId("pd-survival-chain-summary").textContent = chainSummary
      ? "最大連鎖: 平均 " + format(chainSummary.avg, 1) + " / 中央値 " + format(chainSummary.median, 1) + " / 最大 " + format(chainSummary.max)
      : "最大連鎖: データなし";
    byId("pd-survival-level-summary").textContent = levelSummary
      ? "到達LEVEL: 平均 " + format(levelSummary.avg, 1) + " / 中央値 " + format(levelSummary.median, 1) + " / 最大 " + format(levelSummary.max)
      : "到達LEVEL: データなし";
  }

  function renderActivitySection(data) {
    const activity = data.survivalActivity;

    const hourBars = activity.byHour.map((h) => ({ value: h.count, color: "#6fc0ff", label: String(h.hour) }));
    drawBarChart(byId("pd-chart-activity-hour"), hourBars, { gap: 2 });

    const weekdayBars = activity.byWeekday.map((w) => ({
      value: w.count,
      color: "#ffdf70",
      label: WEEKDAY_LABELS[w.weekday],
    }));
    drawBarChart(byId("pd-chart-activity-weekday"), weekdayBars, { gap: 6 });

    const list = byId("pd-nickname-list");
    list.innerHTML = "";
    if (activity.topNicknames.length === 0) {
      const li = document.createElement("li");
      li.textContent = "データがありません";
      list.appendChild(li);
    }
    activity.topNicknames.forEach((entry) => {
      const li = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = entry.nickname;
      const count = document.createElement("span");
      count.className = "pd-nickname-count";
      count.textContent = entry.count + "回";
      li.appendChild(name);
      li.appendChild(count);
      list.appendChild(li);
    });
  }

  function exportJson() {
    if (!latestData) return;
    const blob = new Blob([JSON.stringify(latestData, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "type-burst-stats-" + latestData.generatedAt.slice(0, 10) + ".json";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  // ------------------------------------------------------------------
  // イベント配線
  // ------------------------------------------------------------------

  async function logout() {
    if (logoutInFlight) return;
    logoutInFlight = true;
    setButtonBusy(logoutButton, true, "ログアウト中…");
    try {
      await fetch("/api/admin/auth", {
        method: "POST",
        credentials: "same-origin",
        headers: CSRF_HEADERS,
        body: JSON.stringify({ action: "logout" }),
      });
    } catch {
      // 通信できなくても画面は閉じる。Cookie は期限で切れる
    } finally {
      logoutInFlight = false;
      setButtonBusy(logoutButton, false);
      latestData = null;
      gateInput.value = "";
      showGate("ログアウトしました。");
    }
  }

  loginForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const credential = gateInput.value;
    if (!credential) {
      gateError.textContent = "管理パスワードを入力してください。";
      return;
    }
    login(credential);
  });

  refreshButton.addEventListener("click", () => {
    load();
  });

  logoutButton.addEventListener("click", logout);

  passwordChangeButton.addEventListener("click", openPasswordModal);
  passwordCloseButton.addEventListener("click", closePasswordModal);
  passwordCancelButton.addEventListener("click", closePasswordModal);
  passwordModal.addEventListener("click", (event) => {
    if (event.target && event.target.dataset && event.target.dataset.modalClose === "true") closePasswordModal();
  });
  document.addEventListener("keydown", handlePasswordModalKeydown);
  passwordForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const currentCredential = currentCredentialInput.value;
    const newPassword = newPasswordInput.value;
    const confirmation = passwordConfirmInput.value;
    const problem = passwordValidationError(currentCredential, newPassword, confirmation);
    if (problem) {
      clearPasswordMessages();
      passwordError.textContent = problem;
      return;
    }
    changePassword(currentCredential, newPassword);
  });

  exportButton.addEventListener("click", exportJson);

  document.querySelectorAll(".pd-tab").forEach((tab) => {
    tab.addEventListener("click", () => renderSurvivalTab(tab.dataset.difficulty));
  });

  let resizeTimer = null;
  window.addEventListener("resize", () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      if (latestData) render(latestData);
    }, 150);
  });

  load({ initial: true });
})();
