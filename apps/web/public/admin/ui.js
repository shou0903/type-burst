/**
 * 管理画面の共通部品。
 * ニックネームや申込の中身は外部の人が書いたものなので、文字は必ず textContent で入れる(innerHTML は使わない)。
 */

const SVG_NS = "http://www.w3.org/2000/svg";
export const BLUE = "#1238e8";
export const ORANGE = "#e07a00";
const PALE_BLUE = "#8fa3f5";

/** el("p.note", "文字") や el("div.row", [子, 子]) のように書く。props には属性か on〜 のイベントを渡す。 */
export function el(selector, content, props) {
  const [tag, ...classes] = selector.split(".");
  const node = document.createElement(tag || "div");
  if (classes.length) node.className = classes.join(" ");
  append(node, content);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  return node;
}

function append(node, content) {
  if (content === null || content === undefined || content === false) return;
  if (Array.isArray(content)) content.forEach((item) => append(node, item));
  else node.append(content instanceof Node ? content : String(content));
}

function svg(tag, attributes, text) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attributes || {})) node.setAttribute(key, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
}

// ---------- 書式 ----------

export function num(value, digits = 0) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "-";
  return Number(value).toLocaleString("ja-JP", { maximumFractionDigits: digits, minimumFractionDigits: digits });
}
/** 0〜1 の割合を%にする */
export function pct(ratio, digits = 0) {
  return ratio === null || ratio === undefined || !Number.isFinite(ratio) ? "-" : `${num(ratio * 100, digits)}%`;
}
export function dateTime(iso) {
  const time = Date.parse(iso || "");
  if (!Number.isFinite(time)) return "-";
  return new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(time);
}
export function ago(iso) {
  const time = Date.parse(iso || "");
  if (!Number.isFinite(time)) return "";
  const minutes = Math.round((Date.now() - time) / 60000);
  if (minutes < 1) return "たった今";
  if (minutes < 60) return `${minutes}分前`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}時間前` : `${Math.round(hours / 24)}日前`;
}
export function duration(ms) {
  const seconds = Math.round((ms || 0) / 1000);
  if (seconds < 60) return `${seconds}秒`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return seconds % 60 ? `${minutes}分${seconds % 60}秒` : `${minutes}分`;
  return `${Math.floor(minutes / 60)}時間${minutes % 60}分`;
}
/** "2026-12-17" → "12/17" */
export function shortDay(day) {
  const [, month, date] = String(day).split("-");
  return `${Number(month)}/${Number(date)}`;
}

// ---------- 枠 ----------

export function panel(title, children, options = {}) {
  return el(`section.pd-panel${options.wide ? ".pd-wide" : ""}`, [
    el("div.pd-panel-head", [el(`h${options.level || 2}`, title), options.side]),
    options.note && el("p.pd-note", options.note),
    children,
  ]);
}

/** 切り替えボタンの並び。行き先は #タブ/項目 なので、戻る操作でもブックマークでも同じ画面になる。 */
export function switcher(label, items, current) {
  return el("nav.pd-switch", items.map(([href, text]) =>
    el("a", text, { href, "aria-current": href === current ? "true" : null })), { "aria-label": label });
}

export function empty(text) {
  return el("p.pd-empty", text);
}

export function stat(label, value, sub) {
  return el("div.pd-stat", [el("dt", label), el("dd", value), sub && el("dd.pd-stat-sub", sub)]);
}

/**
 * 表。columns は { label, num, cell(row, index) }。cell は文字か要素を返す。
 */
export function table(columns, rows, options = {}) {
  if (rows.length === 0) return empty(options.empty || "まだ記録がありません。");
  return el("div.pd-table-wrap", el("table.pd-table", [
    el("thead", el("tr", columns.map((column) => el(column.num ? "th.num" : "th", column.label, { scope: "col" })))),
    el("tbody", rows.map((row, index) =>
      el("tr", columns.map((column) => el(column.num ? "td.num" : "td", column.cell(row, index)))))),
  ]), { tabindex: "0", role: "region", "aria-label": options.label || "表" });
}

/** 内訳。名前・棒・件数・割合を1行にまとめる。 */
export function breakdown(rows, options = {}) {
  if (rows.length === 0) return empty(options.empty || "この期間の記録はありません。");
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  const max = Math.max(1, ...rows.map((row) => row.value));
  return el("table.pd-breakdown", [
    el("thead.pd-sr", el("tr", ["項目", "件数", "割合"].map((text) => el("th", text, { scope: "col" })))),
    el("tbody", rows.map((row) => {
      const bar = el("i");
      bar.style.width = `${(row.value / max) * 100}%`;
      return el("tr", [
        el("th", [el("span", row.label), el("span.pd-bar", bar, { "aria-hidden": "true" })], { scope: "row" }),
        el("td.num", num(row.value)),
        el("td.num.pd-share", total > 0 ? pct(row.value / total) : "-"),
      ], { title: row.title });
    })),
  ]);
}

// ---------- グラフ ----------

function niceTicks(min, max, integer) {
  const span = max - min || 1;
  const rough = span / 3;
  const power = 10 ** Math.floor(Math.log10(rough));
  const unit = [1, 2, 2.5, 5, 10].find((step) => step * power >= rough) * power;
  const step = integer ? Math.max(1, Math.ceil(unit)) : unit;
  const ticks = [];
  for (let tick = Math.floor(min / step) * step; ; tick += step) {
    ticks.push(Math.round(tick * 1000) / 1000);
    if (tick >= max - step * 1e-6) break;
  }
  return ticks;
}

/**
 * 棒または折れ線のグラフ。
 * spec: {
 *   label 読み上げと表の見出し, type "bar" | "line", unit, height,
 *   series [{ name, color }], points [{ name, tick, values: [数 | null], partial, note }], digits
 * }
 * 棒は series を下から積む。partial の点(まだ終わっていない今日)は薄く描く。
 */
export function chart(spec) {
  const height = spec.height || 180;
  const digits = spec.digits || 0;
  const plot = el("div.pd-chart-plot", null, { tabindex: "0", role: "img", "aria-label": `${spec.label}。矢印キーで1件ずつ読めます` });
  const tip = el("div.pd-tip", null, { "aria-live": "polite" });
  plot.style.height = `${height}px`;
  const figure = el("figure.pd-chart", [
    spec.series.length > 1 && el("figcaption.pd-legend", spec.series.map((series) => {
      const mark = el("i");
      mark.style.background = series.color;
      return el("span", [mark, series.name]);
    })),
    plot,
    el("details.pd-chart-table", [
      el("summary", "数字を表で見る"),
      table(
        [{ label: "", cell: (point) => point.name }, ...spec.series.map((series, index) => ({
          label: series.name, num: true, cell: (point) => num(point.values[index], digits),
        }))],
        spec.points, { label: spec.label },
      ),
    ]),
  ]);

  let active = -1;
  let geometry = null;

  function draw() {
    const width = plot.clientWidth;
    if (!width) return;
    const totals = spec.points.map((point) => point.values.reduce((sum, value) => sum + (value || 0), 0));
    const known = spec.points.flatMap((point) => point.values.filter((value) => value !== null && value !== undefined));
    plot.replaceChildren();
    if (known.length === 0 || (spec.type === "bar" && Math.max(...totals) === 0)) {
      plot.append(empty("この期間の記録はありません。"));
      geometry = null;
      return;
    }
    const isLine = spec.type === "line";
    const low = isLine ? Math.min(...known) : 0;
    const high = isLine ? Math.max(...known) : Math.max(...totals);
    const ticks = niceTicks(low, high, digits === 0);
    const bottom = ticks[0];
    const top = ticks[ticks.length - 1] === bottom ? bottom + 1 : ticks[ticks.length - 1];
    const left = 12 + Math.max(...ticks.map((tick) => num(tick, 0).length)) * 7;
    const area = { left, right: 8, top: 10, bottom: 24 };
    const innerWidth = width - area.left - area.right;
    const innerHeight = height - area.top - area.bottom;
    const slot = innerWidth / spec.points.length;
    const x = (index) => area.left + slot * (index + 0.5);
    const y = (value) => area.top + innerHeight * (1 - (value - bottom) / (top - bottom));
    const root = svg("svg", { width, height, "aria-hidden": "true" });

    ticks.forEach((tick) => {
      root.append(
        svg("line", { x1: area.left, x2: width - area.right, y1: y(tick), y2: y(tick), class: tick === bottom ? "pd-base" : "pd-gridline" }),
        svg("text", { x: area.left - 6, y: y(tick) + 4, "text-anchor": "end" }, num(tick, Number.isInteger(tick) ? 0 : 1)),
      );
    });
    const longest = Math.max(...spec.points.map((point) => String(point.tick).length));
    const every = Math.max(1, Math.ceil((longest * 7 + 10) / slot));
    spec.points.forEach((point, index) => {
      if ((spec.points.length - 1 - index) % every !== 0) return;
      root.append(svg("text", { x: x(index), y: height - 6, "text-anchor": "middle" }, point.tick));
    });

    const cursor = svg("rect", { class: "pd-cursor", y: area.top, height: innerHeight, width: slot, visibility: "hidden" });
    root.prepend(cursor);

    if (isLine) {
      spec.series.forEach((series, seriesIndex) => {
        let path = "";
        let pen = false;
        spec.points.forEach((point, index) => {
          const value = point.values[seriesIndex];
          if (value === null || value === undefined) { pen = false; return; }
          path += `${pen ? "L" : "M"}${x(index)} ${y(value)}`;
          pen = true;
        });
        root.append(svg("path", { d: path, fill: "none", stroke: series.color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
        spec.points.forEach((point, index) => {
          const value = point.values[seriesIndex];
          if (value === null || value === undefined) return;
          root.append(svg("circle", { cx: x(index), cy: y(value), r: 4, fill: series.color, stroke: "#fff", "stroke-width": 2 }));
        });
      });
    } else {
      const barWidth = Math.min(24, Math.max(2, slot - 3));
      spec.points.forEach((point, index) => {
        let base = 0;
        const lastSeries = point.values.reduce((found, value, i) => (value > 0 ? i : found), -1);
        point.values.forEach((value, seriesIndex) => {
          if (!value) return;
          const gap = base > 0 ? 2 : 0;
          const barTop = y(base + value);
          const barHeight = Math.max(1.5, y(base) - barTop - gap);
          const radius = seriesIndex === lastSeries ? Math.min(3, barWidth / 2, barHeight) : 0;
          const x0 = x(index) - barWidth / 2;
          const x1 = x0 + barWidth;
          const y1 = barTop + barHeight;
          root.append(svg("path", {
            d: `M${x0} ${y1}V${barTop + radius}Q${x0} ${barTop} ${x0 + radius} ${barTop}H${x1 - radius}Q${x1} ${barTop} ${x1} ${barTop + radius}V${y1}Z`,
            fill: point.partial && seriesIndex === 0 ? PALE_BLUE : spec.series[seriesIndex].color,
          }));
          base += value;
        });
      });
    }
    plot.append(root, tip);
    geometry = { area, slot, width, x, cursor };
    show(active);
  }

  function show(index) {
    active = index;
    if (!geometry) return;
    const point = spec.points[index];
    tip.classList.toggle("is-on", Boolean(point));
    geometry.cursor.setAttribute("visibility", point ? "visible" : "hidden");
    if (!point) return;
    geometry.cursor.setAttribute("x", geometry.area.left + geometry.slot * index);
    tip.replaceChildren(
      el("b", point.name + (point.partial ? "（途中）" : "")),
      ...spec.series.map((series, i) => {
        const mark = el("i");
        mark.style.background = series.color;
        return el("span", [spec.series.length > 1 && mark, `${series.name} ${num(point.values[i], digits)}${spec.unit || ""}`]);
      }),
      ...(point.note ? [el("span", point.note)] : []),
    );
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.min(geometry.width - half - 2, Math.max(half + 2, geometry.x(index)))}px`;
  }

  plot.addEventListener("pointermove", (event) => {
    if (!geometry) return;
    const offset = event.clientX - plot.getBoundingClientRect().left - geometry.area.left;
    const index = Math.floor(offset / geometry.slot);
    show(index >= 0 && index < spec.points.length ? index : -1);
  });
  plot.addEventListener("pointerleave", () => show(-1));
  plot.addEventListener("blur", () => show(-1));
  plot.addEventListener("keydown", (event) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const last = spec.points.length - 1;
    show(active < 0 ? last : Math.min(last, Math.max(0, active + step)));
  });
  // タブが隠れている間は幅が0なので、見えて幅が決まったときに描く
  new ResizeObserver(draw).observe(plot);
  return figure;
}

/** APIのヒストグラムを chart の points にする。値が整数のときは、区間を整数の範囲に直して見せる。 */
export function histogramPoints(buckets, options = {}) {
  return (buckets || []).map((bucket, index, all) => {
    const isLast = index === all.length - 1;
    const from = options.decimal ? bucket.rangeStart : Math.ceil(bucket.rangeStart);
    const to = options.decimal ? bucket.rangeEnd : isLast ? Math.floor(bucket.rangeEnd) : Math.ceil(bucket.rangeEnd) - 1;
    const digits = options.decimal ? 1 : 0;
    const range = to <= from ? num(from, digits) : `${num(from, digits)}〜${num(to, digits)}`;
    return { name: `${options.prefix || ""}${range}${options.unit || ""}`, tick: num(from), values: [bucket.count] };
  });
}
