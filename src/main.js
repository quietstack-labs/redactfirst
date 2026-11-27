import { SAMPLES } from "./core/samples.js";
import { buildRedaction, toSegments } from "./core/engine.js";
import { TASKS, TASK_ROUTING, RC_DEFAULTS, safeJson } from "./core/config.js";
import { appCheckReady, ensureSignedIn, loadRemoteConfig, saveHistory, listHistory, deleteHistory } from "./firebase.js";
import { nanoAvailability, warmUpOnDevice, detectOnDevice, runTask, InferenceSource } from "./ai.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const state = {
  cfg: {
    cloudModel: RC_DEFAULTS.cloud_model,
    fallbackCloudModel: RC_DEFAULTS.fallback_cloud_model,
    thinkingLevel: RC_DEFAULTS.cloud_thinking_level,
    detectPrompt: RC_DEFAULTS.detect_prompt,
    prompts: Object.fromEntries(Object.entries(TASKS).map(([k, v]) => [k, v.prompt])),
    routing: { ...TASK_ROUTING },
    maxInputChars: RC_DEFAULTS.max_input_chars,
    historyEnabled: true,
    source: "defaults",
  },
  nano: "checking",
  user: null,
  text: "",
  modelEntities: [],
  manual: [],
  exclude: new Set(),
  detector: null,
  red: null,
  lastResult: null,
};

// ---------------------------------------------------------------- status chips
function chip(id, text, cls) {
  const el = $(id);
  el.textContent = text;
  el.className = "chip" + (cls ? " " + cls : "");
}

async function refreshNano() {
  state.nano = await nanoAvailability();
  const label = {
    available: ["Gemini Nano: on-device ready", "ok"],
    downloadable: ["Gemini Nano: downloadable", "warn"],
    downloading: ["Gemini Nano: downloading…", "warn"],
    unavailable: ["Gemini Nano: unavailable", "bad"],
    unsupported: ["Gemini Nano: not in this browser", "bad"],
  }[state.nano] ?? [`Gemini Nano: ${state.nano}`, "warn"];
  chip("chip-nano", ...label);
  const banner = $("nano-banner");
  if (state.nano === "available") {
    banner.hidden = true;
  } else {
    banner.hidden = false;
    $("btn-download").hidden = state.nano !== "downloadable";
    if (state.nano === "downloadable" || state.nano === "downloading") {
      $("nano-banner-title").textContent =
        state.nano === "downloading" ? "Gemini Nano is downloading in Chrome…" : "Gemini Nano can be downloaded to this device.";
      $("nano-banner-body").innerHTML =
        "Chrome downloads the on-device model once (a few minutes). Until it is ready, detection uses the local rule engine and <b>raw text still never leaves your device</b>. Light tasks use cloud Gemini on the redacted text.";
    }
  }
  renderTaskButtons();
  return state.nano;
}

async function boot() {
  renderSamples();
  renderTaskButtons();
  refreshNano();
  setInterval(() => {
    if (state.nano === "downloading" || state.nano === "downloadable") refreshNano();
  }, 5000);

  appCheckReady()
    .then((ok) => chip("chip-appcheck", ok ? "App Check: verified" : "App Check: no token", ok ? "ok" : "bad"))
    .catch((e) => {
      console.warn("App Check", e);
      chip("chip-appcheck", "App Check: failed", "bad");
    });

  loadRemoteConfig().then((rc) => {
    state.cfg = {
      ...state.cfg,
      cloudModel: rc.cloudModel,
      fallbackCloudModel: rc.fallbackCloudModel,
      thinkingLevel: rc.thinkingLevel,
      detectPrompt: rc.detectPrompt,
      prompts: { ...state.cfg.prompts, ...safeJson(rc.taskPrompts, {}) },
      routing: { ...state.cfg.routing, ...safeJson(rc.taskRouting, {}) },
      maxInputChars: rc.maxInputChars,
      historyEnabled: rc.historyEnabled,
      source: rc.source,
    };
    chip("chip-rc", `Remote Config: ${rc.source === "remote" ? "live" : rc.source} · ${rc.cloudModel}`, rc.source === "remote" ? "ok" : "warn");
    renderTaskButtons();
  });

  ensureSignedIn()
    .then((user) => {
      state.user = user;
      chip("chip-auth", `Auth: anonymous ${user.uid.slice(0, 6)}…`, "ok");
      refreshHistory();
    })
    .catch((e) => {
      console.warn("Auth", e);
      chip("chip-auth", "Auth: offline", "bad");
    });
}

// ---------------------------------------------------------------- step 1
function renderSamples() {
  const box = $("samples");
  for (const [key, s] of Object.entries(SAMPLES)) {
    const b = document.createElement("button");
    b.className = "btn chipbtn";
    b.textContent = s.label;
    b.onclick = () => {
      $("input").value = s.text;
      onInput();
    };
    box.appendChild(b);
  }
}

function onInput() {
  const n = $("input").value.length;
  $("input-count").textContent = `${n.toLocaleString()} characters` + (n > state.cfg.maxInputChars ? ` (max ${state.cfg.maxInputChars})` : "");
}
$("input").addEventListener("input", onInput);

$("btn-download").addEventListener("click", () => {
  // Needs a user gesture: Chrome only downloads the model on user activation.
  warmUpOnDevice((p) => chip("chip-nano", `Gemini Nano: downloading ${Math.round(p * 100)}%`, "warn"), state.cfg.fallbackCloudModel);
  setTimeout(refreshNano, 1500);
});

$("btn-redact").addEventListener("click", async () => {
  const text = $("input").value.trim();
  if (!text) return $("input").focus();
  if (text.length > state.cfg.maxInputChars) {
    alert(`Please keep the text under ${state.cfg.maxInputChars} characters (Remote Config: max_input_chars).`);
    return;
  }
  const btn = $("btn-redact");
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span>Detecting on this device…';
  // User gesture: let Chrome create / download the on-device model.
  if (state.nano !== "unsupported" && state.nano !== "unavailable") {
    warmUpOnDevice(null, state.cfg.fallbackCloudModel);
  }
  state.text = text;
  state.manual = [];
  state.exclude = new Set();
  state.modelEntities = [];
  state.lastResult = null;
  $("result").hidden = true;

  const t0 = performance.now();
  await refreshNano();
  if (state.nano === "available") {
    try {
      const r = await detectOnDevice(text, state.cfg.detectPrompt);
      state.modelEntities = r.entities;
      state.detector = { kind: "nano", ms: r.ms, label: `ON-DEVICE · Gemini Nano + rules · ${r.ms} ms` };
      ledger("local", "PII detection", `Gemini Nano (ONLY_ON_DEVICE), ${text.length.toLocaleString()} chars, 0 bytes sent`, r.ms);
    } catch (e) {
      console.warn("On-device detection failed; using rules only", e);
      state.detector = { kind: "rules", ms: Math.round(performance.now() - t0), label: "ON-DEVICE · rules only (Nano error)" };
      ledger("local", "PII detection", "Local rules (Nano failed, no cloud fallback by design)", state.detector.ms);
    }
  } else {
    const ms = Math.round(performance.now() - t0);
    state.detector = { kind: "rules", ms, label: `ON-DEVICE · local rules · ${ms} ms` };
    ledger("local", "PII detection", "Local rule engine (Gemini Nano not available; raw text never sent)", ms);
  }
  btn.disabled = false;
  btn.textContent = "Redact again";
  recompute();
  $("step-review").hidden = $("step-payload").hidden = $("step-tasks").hidden = false;
  $("step-review").scrollIntoView({ behavior: "smooth", block: "start" });
});

// ---------------------------------------------------------------- step 2 + 3
function recompute() {
  const entities = state.modelEntities.concat(state.manual);
  state.red = buildRedaction(state.text, entities, { exclude: state.exclude });
  renderReview();
  renderPayload();
}

function renderReview() {
  const { red } = state;
  const badge = $("detect-badge");
  badge.textContent = state.detector.label;
  badge.className = "badge " + (state.detector.kind === "nano" ? "local" : "warn");

  // Show kept (un-redacted) values too, so they can be toggled back.
  const keptSpans = buildRedaction(state.text, state.modelEntities.concat(state.manual)).spans.filter((s) =>
    state.exclude.has(s.text.toLowerCase().replace(/\s+/g, " ").trim()),
  );
  const all = red.spans.concat(keptSpans.map((s) => ({ ...s, kept: true }))).sort((a, b) => a.start - b.start);
  let html = "";
  let cursor = 0;
  for (const s of all) {
    if (s.start < cursor) continue;
    html += `<span data-start="${cursor}">${esc(state.text.slice(cursor, s.start))}</span>`;
    html += `<span class="pii t-${s.type}${s.kept ? " kept" : ""}" data-src="${s.source}" data-value="${esc(s.text)}" data-start="${s.start}" title="${s.kept ? "kept visible, click to redact" : `${s.placeholder} · ${s.type} · found by ${s.source === "nano" ? "Gemini Nano" : s.source === "manual" ? "you" : "rules"}; click to keep`}">${esc(s.text)}</span>`;
    cursor = s.end;
  }
  html += `<span data-start="${cursor}">${esc(state.text.slice(cursor))}</span>`;
  $("highlight").innerHTML = html;

  const counts = red.counts;
  $("legend").innerHTML =
    Object.entries(counts)
      .map(([t, n]) => `<span class="t-${t}">${t} × ${n}</span>`)
      .join("") || '<span class="muted">No personal data found.</span>';
}

$("highlight").addEventListener("click", (e) => {
  const el = e.target.closest(".pii");
  if (!el || window.getSelection().toString()) return;
  const key = el.dataset.value.toLowerCase().replace(/\s+/g, " ").trim();
  if (state.exclude.has(key)) state.exclude.delete(key);
  else state.exclude.add(key);
  recompute();
});

$("btn-manual").addEventListener("click", () => {
  const sel = window.getSelection();
  const value = sel.toString().trim();
  if (!value || !$("highlight").contains(sel.anchorNode)) {
    alert("Select some text in the review box first.");
    return;
  }
  state.manual.push({ text: value, type: $("manual-type").value, source: "manual" });
  sel.removeAllRanges();
  recompute();
});

function renderPayload() {
  const { red } = state;
  const segs = toSegments(state.text, red.spans);
  $("diff-original").innerHTML = segs
    .map((s) => (s.redacted ? `<span class="gone" title="stays on device">${esc(s.text)}</span>` : esc(s.text)))
    .join("");
  $("payload").innerHTML = esc(red.redacted).replace(/\[[A-Z]+_\d+\]/g, (m) => `<span class="ph">${m}</span>`);
  const guard = $("guard-badge");
  if (red.problems.length) {
    guard.textContent = `Leak guard: ${red.problems.length} problem(s), sending blocked`;
    guard.className = "badge bad";
  } else {
    guard.textContent = "Leak guard: 0 original values in payload";
    guard.className = "badge local";
  }
  const kept = red.stats.charsIn;
  $("payload-stats").innerHTML = `
    <span><b>${red.mapping.length}</b> unique values replaced (${red.spans.length} occurrences)</span>
    <span><b>${red.redacted.length.toLocaleString()}</b> chars eligible to leave the device</span>
    <span><b>${red.mapping.reduce((n, m) => n + m.value.length * m.count, 0).toLocaleString()}</b> chars of personal data kept local</span>
    <span>re-hydration map: <b>memory only</b></span>`;
  renderTaskButtons();
  void kept;
}

// ---------------------------------------------------------------- step 4
function routeLabel(mode) {
  if (mode === "prefer_on_device") return state.nano === "available" ? ["Nano on-device", "local"] : ["Cloud fallback", "cloud"];
  if (mode === "only_on_device") return ["Nano only", "local"];
  return ["Cloud Gemini", "cloud"];
}

function renderTaskButtons() {
  const box = $("tasks");
  box.innerHTML = "";
  for (const [key, t] of Object.entries(TASKS)) {
    const mode = state.cfg.routing[key] ?? "only_in_cloud";
    const [label, cls] = routeLabel(mode);
    const b = document.createElement("button");
    b.className = "task";
    b.dataset.task = key;
    b.disabled = !state.red || state.red.problems.length > 0;
    b.innerHTML = `<strong>${esc(t.label)}</strong><span>${esc(t.hint)}</span><em class="${cls}">${label}</em>`;
    b.onclick = () => runTaskUi(key, b);
    box.appendChild(b);
  }
}

async function runTaskUi(key, btn) {
  const { red } = state;
  if (!red || red.problems.length) return;
  const mode = state.cfg.routing[key] ?? "only_in_cloud";
  document.querySelectorAll(".task").forEach((b) => {
    b.disabled = true;
    b.classList.toggle("active", b === btn);
  });
  $("result").hidden = false;
  $("output-local").innerHTML = '<span class="muted"><span class="spinner"></span>Running on redacted text…</span>';
  $("output-cloud").textContent = "";
  $("task-badge").textContent = "";
  $("result-note").textContent = "";
  try {
    const r = await runTask({
      redacted: red.redacted,
      taskPrompt: state.cfg.prompts[key] ?? TASKS[key].prompt,
      mode,
      cloudModel: state.cfg.cloudModel,
      fallbackCloudModel: state.cfg.fallbackCloudModel,
      thinkingLevel: state.cfg.thinkingLevel,
    });
    const onDevice = r.inferenceSource === InferenceSource.ON_DEVICE;
    state.lastResult = { key, ...r };
    $("task-badge").textContent = onDevice ? `ON-DEVICE · Gemini Nano · ${r.ms} ms` : `CLOUD · ${r.model} · ${r.ms} ms`;
    $("task-badge").className = "badge " + (onDevice ? "local" : "cloud");
    $("output-local").innerHTML = rehydrateHtml(r.text, red.mapping);
    $("output-cloud").innerHTML =
      `<span class="muted">── prompt payload (${r.sentChars.toLocaleString()} chars) ──</span>\n` +
      esc(red.redacted).replace(/\[[A-Z]+_\d+\]/g, (m) => `<span class="ph">${m}</span>`) +
      `\n\n<span class="muted">── model output ──</span>\n` +
      esc(r.text).replace(/\[[A-Z]+_\d+\]/g, (m) => `<span class="ph">${m}</span>`);
    $("result-note").textContent =
      (onDevice ? "Ran on Gemini Nano: nothing left the device. " : `Sent ${r.sentChars.toLocaleString()} redacted chars via Firebase AI Logic. `) +
      "Highlighted values were restored locally." + (r.note ? ` (${r.note})` : "");
    ledger(
      onDevice ? "local" : "cloud",
      TASKS[key].label,
      onDevice
        ? `Gemini Nano (${mode.toUpperCase()}), 0 bytes sent`
        : `${r.model} (${mode.toUpperCase()}), ${r.sentChars.toLocaleString()} redacted chars sent, 0 raw values`,
      r.ms,
    );
    if (state.user && state.cfg.historyEnabled && $("save-history").checked) {
      saveHistory(state.user.uid, {
        task: key,
        redactedInput: red.redacted,
        redactedOutput: r.text,
        entityCounts: red.counts,
        detector: state.detector.kind === "nano" ? "nano+rules" : "rules",
        cloudModel: onDevice ? "gemini-nano" : r.model,
        inferenceSource: r.inferenceSource,
      })
        .then(refreshHistory)
        .catch((e) => console.warn("history save failed", e));
    }
  } catch (e) {
    console.error(e);
    $("output-local").innerHTML = `<span class="badge bad">Request failed</span> ${esc(e.message || e)}`;
    if (/app.?check/i.test(String(e.message))) {
      $("output-local").innerHTML += "<p class='muted small'>Firebase App Check rejected this browser. Reload the page; on localhost register your App Check debug token.</p>";
    }
  } finally {
    renderTaskButtons();
    document.querySelector(`.task[data-task="${key}"]`)?.classList.add("active");
  }
}

function rehydrateHtml(text, mapping) {
  const index = new Map(mapping.map((m) => [m.placeholder.slice(1, -1).toUpperCase(), m]));
  let html = esc(text).replace(/\[\s*([A-Za-z]+)[\s_-]?(\d+)\s*\]/g, (whole, type, n) => {
    const m = index.get(`${type.toUpperCase()}_${n}`);
    return m ? `<mark class="restored" title="${m.placeholder} restored on device">${esc(m.value)}</mark>` : whole;
  });
  return lightMarkdown(html);
}

// Minimal Markdown for model output (input is already HTML-escaped).
function lightMarkdown(html) {
  return html
    .split("\n")
    .map((line) =>
      line
        .replace(/^\s*#{1,6}\s+(.*)$/, '<strong class="mdh">$1</strong>')
        .replace(/^(\s*)[-*]\s+\[\s\]\s*/, "$1☐ ")
        .replace(/^(\s*)[-*]\s+\[[xX]\]\s*/, "$1☑ ")
        .replace(/^(\s*)[-*]\s+/, "$1• ")
        .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>"),
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
}

document.querySelectorAll(".tab").forEach((tab) =>
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t === tab));
    $("output-local").hidden = tab.dataset.view !== "local";
    $("output-cloud").hidden = tab.dataset.view !== "cloud";
  }),
);

$("btn-copy").addEventListener("click", () => {
  const visible = $("output-local").hidden ? $("output-cloud") : $("output-local");
  navigator.clipboard.writeText(visible.innerText);
});

// ---------------------------------------------------------------- ledger + history
const ledgerItems = [];
function ledger(where, step, detail, ms) {
  ledgerItems.unshift({ where, step, detail, ms, at: new Date() });
  $("ledger").innerHTML = ledgerItems
    .slice(0, 12)
    .map(
      (l) =>
        `<li><span class="where ${l.where}">${l.where === "local" ? "ON-DEVICE" : "CLOUD"}</span> · <b>${esc(l.step)}</b> · ${l.ms} ms<br><span class="muted">${esc(l.detail)}</span></li>`,
    )
    .join("");
}

async function refreshHistory() {
  if (!state.user) return;
  try {
    const items = await listHistory(state.user.uid);
    const ul = $("history");
    if (!items.length) {
      ul.innerHTML = '<li class="muted">Nothing saved yet.</li>';
      return;
    }
    ul.innerHTML = "";
    for (const h of items) {
      const li = document.createElement("li");
      const when = h.createdAt?.toDate ? h.createdAt.toDate().toLocaleString() : "just now";
      li.innerHTML = `<div class="meta"><span><b>${esc(TASKS[h.task]?.label ?? h.task)}</b> · ${esc(h.inferenceSource === "on_device" ? "on-device" : h.cloudModel)}</span><button class="x" title="Delete">✕</button></div>
        <div>${esc(String(h.redactedOutput).slice(0, 120))}…</div><div class="meta"><span>${esc(when)}</span></div>`;
      li.querySelector(".x").onclick = async (e) => {
        e.stopPropagation();
        await deleteHistory(state.user.uid, h.id);
        refreshHistory();
      };
      li.onclick = () => {
        $("step-tasks").hidden = false;
        $("result").hidden = false;
        $("task-badge").textContent = "FROM HISTORY · redacted only";
        $("task-badge").className = "badge warn";
        $("output-local").innerHTML = esc(h.redactedOutput).replace(/\[[A-Z]+_\d+\]/g, (m) => `<span class="ph">${m}</span>`);
        $("output-cloud").textContent = h.redactedInput;
        $("result-note").textContent = "History never stores real values, so saved results stay redacted. That is the point.";
        $("step-tasks").scrollIntoView({ behavior: "smooth" });
      };
      ul.appendChild(li);
    }
  } catch (e) {
    console.warn("history", e);
  }
}

boot();
