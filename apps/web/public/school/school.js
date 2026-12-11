/*
 * 学校・教室向けページの申込フォーム(D-132)。
 * - 送信先は /api/inquiry。独自ヘッダー X-TB-Form を付ける(別サイトからの送信を防ぐ)。
 * - ページを開いてからの時間(elapsedMs)と、人には見えない入力欄(website)で機械的な送信を見分ける。
 * - 入力内容は端末に保存しない。
 */
(function () {
  "use strict";

  var form = document.getElementById("apply-form");
  if (!form) return;
  var openedAt = Date.now();
  var submit = document.getElementById("apply-submit");
  var status = document.getElementById("form-status");
  var done = document.getElementById("apply-done");
  var params = new URLSearchParams(location.search);
  var source = (params.get("source") || "").slice(0, 60);
  var clickedFrom = "";

  var SUBMIT_LABEL = { classroom: "先行登録する", school: "相談を送る", other: "送信する" };
  var MESSAGES = {
    orgType: "区分を選んでください。",
    organization: "学校名・教室名を入れてください。",
    name: "お名前を入れてください。",
    email: "メールアドレスを正しく入れてください。",
    consent: "プライバシーポリシーへの同意が必要です。",
    students: "生徒数の目安を選び直してください。",
    devices: "端末を選び直してください。",
    message: "知りたいことは1,000字までにしてください。",
  };

  function selectedOrg() {
    var checked = form.querySelector('input[name="orgType"]:checked');
    return checked ? checked.value : "";
  }

  function updateSubmitLabel() {
    submit.textContent = SUBMIT_LABEL[selectedOrg()] || SUBMIT_LABEL.classroom;
  }

  // 「先行登録」「導入の相談」のリンクから来たら、区分を先に選んでおく
  document.querySelectorAll("a[data-org]").forEach(function (link) {
    link.addEventListener("click", function () {
      var org = link.getAttribute("data-org");
      var radio = form.querySelector('input[name="orgType"][value="' + org + '"]');
      if (radio && !selectedOrg()) radio.checked = true;
      clickedFrom = org;
      updateSubmitLabel();
      setError("orgType", "");
    });
  });
  // 記事から ?org=school などで来たら、その区分を選んでおく
  var orgParam = params.get("org");
  if (orgParam === "school" || orgParam === "classroom" || orgParam === "other") {
    var preset = form.querySelector('input[name="orgType"][value="' + orgParam + '"]');
    if (preset) {
      preset.checked = true;
      updateSubmitLabel();
    }
  }
  form.querySelectorAll('input[name="orgType"]').forEach(function (radio) {
    radio.addEventListener("change", function () {
      updateSubmitLabel();
      setError("orgType", "");
    });
  });

  function setError(field, message) {
    var slot = form.querySelector('[data-error-for="' + field + '"]');
    if (slot) slot.textContent = message;
    var inputs = field === "orgType" ? [] : form.querySelectorAll('[name="' + field + '"]');
    inputs.forEach(function (input) {
      if (message) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
    });
  }

  ["organization", "name", "email", "consent"].forEach(function (field) {
    var input = form.querySelector('[name="' + field + '"]');
    input.addEventListener(field === "consent" ? "change" : "input", function () { setError(field, ""); });
  });

  function collect() {
    var value = function (name) { return (form.elements.namedItem(name).value || "").trim(); };
    var devices = [];
    form.querySelectorAll('input[name="devices"]:checked').forEach(function (box) { devices.push(box.value); });
    return {
      orgType: selectedOrg(),
      organization: value("organization"),
      name: value("name"),
      email: value("email"),
      students: value("students"),
      devices: devices,
      message: form.elements.namedItem("message").value,
      consent: form.elements.namedItem("consent").checked,
      website: value("website"),
      elapsedMs: Date.now() - openedAt,
      source: [source, clickedFrom].filter(Boolean).join(":") || null,
    };
  }

  function validate(data) {
    var errors = [];
    if (!data.orgType) errors.push("orgType");
    if (!data.organization) errors.push("organization");
    if (!data.name) errors.push("name");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) errors.push("email");
    if (Array.from(data.message).length > 1000) errors.push("message");
    if (!data.consent) errors.push("consent");
    return errors;
  }

  function showErrors(fields) {
    Object.keys(MESSAGES).forEach(function (field) { setError(field, ""); });
    fields.forEach(function (field) { setError(field, MESSAGES[field] || "入力を確かめてください。"); });
    var first = fields[0];
    if (!first) return;
    var target = form.querySelector('[name="' + first + '"]');
    if (target) target.focus();
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    status.textContent = "";
    var data = collect();
    var errors = validate(data);
    if (errors.length) {
      showErrors(errors);
      status.textContent = "入力していない項目があります。";
      return;
    }
    submit.disabled = true;
    var label = submit.textContent;
    submit.textContent = "送信しています…";
    fetch("/api/inquiry", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-TB-Form": "1" },
      body: JSON.stringify(data),
    })
      .then(function (res) {
        if (res.ok) {
          form.hidden = true;
          done.hidden = false;
          done.focus();
          return;
        }
        if (res.status === 400) {
          return res.json().then(function (body) {
            showErrors((body && body.fields) || []);
            status.textContent = "入力を確かめてください。";
          });
        }
        if (res.status === 429) {
          status.textContent = "短い時間に何度も送信されました。1時間ほどあけるか、メールでお送りください。";
          return;
        }
        status.textContent = "送信できませんでした。時間をおいて試すか、メールでお送りください。";
      })
      .catch(function () {
        status.textContent = "通信できませんでした。接続を確かめて、もう一度送信してください。";
      })
      .then(function () {
        submit.disabled = false;
        submit.textContent = label;
      });
  });
})();
