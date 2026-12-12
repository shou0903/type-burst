const byId = (id) => document.getElementById(id);

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function format(value, digits = 0) {
  return Number(value).toLocaleString("ja-JP", {
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  });
}

function setupConverter() {
  const form = byId("converter-form");
  if (!form) return;
  const source = byId("converter-source");
  const value = byId("converter-value");
  const result = byId("converter-result");
  const headline = byId("converter-headline");
  const detail = byId("converter-detail");

  const calculate = () => {
    const input = Number(value.value);
    if (!Number.isFinite(input) || input < 0) {
      result.hidden = true;
      return;
    }
    const kpm = source.value === "wpm" ? input * 5 : source.value === "kph" ? input / 60 : input;
    const wpm = kpm / 5;
    const kph = kpm * 60;
    headline.textContent = source.value === "kpm" ? `${format(wpm, 1)} WPM` : `${format(kpm, 1)} KPM`;
    detail.textContent = `${format(kpm, 1)} KPM ≒ ${format(wpm, 1)} WPM ≒ ${format(kph, 0)} KPH（1語＝5打鍵の一般的な換算）`;
    result.hidden = false;
  };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    calculate();
  });
  source.addEventListener("change", calculate);
  value.addEventListener("input", calculate);
  calculate();
}

function setupAccuracy() {
  const form = byId("accuracy-form");
  if (!form) return;
  const correct = byId("accuracy-correct");
  const misses = byId("accuracy-misses");
  const result = byId("accuracy-result");
  const headline = byId("accuracy-headline");
  const detail = byId("accuracy-detail");

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const correctCount = Math.max(0, Number(correct.value));
    const missCount = Math.max(0, Number(misses.value));
    const total = correctCount + missCount;
    if (!Number.isFinite(total) || total <= 0) {
      result.hidden = true;
      return;
    }
    const accuracy = (correctCount / total) * 100;
    let diagnosis = "まずは速度を抑え、正確な指運びを作る段階です。";
    if (accuracy >= 98) diagnosis = "高い正確性です。正確率を保ったまま少しずつ速度を上げられます。";
    else if (accuracy >= 95) diagnosis = "安定しています。繰り返すミスのキーを1つだけ直すと伸びやすい状態です。";
    else if (accuracy >= 90) diagnosis = "急ぎすぎの可能性があります。5〜10％だけ速度を落として再測定しましょう。";
    headline.textContent = `${format(accuracy, 1)}%`;
    detail.textContent = `${total.toLocaleString()}打鍵中 ${missCount.toLocaleString()}ミス(ミスタイプ率 ${format(100 - accuracy, 1)}%)。${diagnosis}`;
    result.hidden = false;
  });
}

function setupAllowance() {
  const form = byId("allowance-form");
  if (!form) return;
  const total = byId("allowance-total");
  const target = byId("allowance-target");
  const result = byId("allowance-result");
  const headline = byId("allowance-headline");
  const detail = byId("allowance-detail");

  const calculate = () => {
    const totalCount = Math.floor(Number(total.value));
    const targetRate = Number(target.value);
    if (!Number.isFinite(totalCount) || totalCount <= 0 || !Number.isFinite(targetRate)) {
      result.hidden = true;
      return;
    }
    // 300×5% が 14.999… にならないよう、わずかに足してから切り捨てる
    const allowed = Math.floor((totalCount * (100 - targetRate)) / 100 + 1e-9);
    const rateAt = (missCount) => ((totalCount - missCount) / totalCount) * 100;
    headline.textContent = `${allowed.toLocaleString()}回まで`;
    detail.textContent = `${totalCount.toLocaleString()}打のうちミス${allowed.toLocaleString()}回なら正確率${format(rateAt(allowed), 1)}%で、目標の${targetRate}%を保てます。${(allowed + 1).toLocaleString()}回目のミスで${format(rateAt(allowed + 1), 1)}%に下がります。`;
    result.hidden = false;
  };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    calculate();
  });
  total.addEventListener("input", calculate);
  target.addEventListener("change", calculate);
  calculate();
}

function setupRomajiSearch() {
  const input = byId("romaji-search");
  if (!input) return;
  const rows = [...document.querySelectorAll(".romaji-table tbody tr")];
  const count = byId("romaji-count");
  const filter = () => {
    const query = input.value.trim().toLowerCase();
    let visible = 0;
    for (const row of rows) {
      const matched = row.textContent.toLowerCase().includes(query);
      row.hidden = !matched;
      if (matched) visible += 1;
    }
    count.textContent = `${visible}件を表示`;
  };
  input.addEventListener("input", filter);
  filter();
}

setupConverter();
setupAccuracy();
setupAllowance();
setupRomajiSearch();
