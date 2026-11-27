// Pure redaction / re-hydration engine. No DOM, no network: unit-tested in Node.
import { detectWithRules, ENTITY_TYPES } from "./detectors.js";

// Priority when two spans of equal length overlap (higher wins).
const PRIORITY = {
  SECRET: 12, CARD: 11, IBAN: 10, SSN: 10, EMAIL: 9, PHONE: 8, IP: 8, ID: 7,
  DATE: 6, ADDRESS: 5, PERSON: 4, ORG: 3,
};

const NAME_STOPWORDS = new Set([
  "the", "and", "for", "you", "your", "our", "dear", "hello", "thanks", "thank", "regards",
  "best", "team", "support", "customer", "patient", "doctor", "manager", "mr", "mrs", "ms", "dr",
  "january", "february", "march", "april", "may", "june", "july", "august", "september",
  "october", "november", "december", "monday", "tuesday", "wednesday", "thursday", "friday",
  "saturday", "sunday", "will", "mark", "bill", "grant", "rose", "april", "hope",
]);

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** True for strings that already are a placeholder such as [PERSON_2]. */
export function isPlaceholder(s) {
  return /^\[[A-Z]+_\d+\]$/.test(String(s).trim());
}

/**
 * Locate model-reported entity strings (Gemini Nano returns verbatim text, not
 * offsets) inside `text`. Strings that do not occur in the text are dropped:
 * a hallucinated entity can never cause a wrong replacement.
 */
export function locateEntities(text, entities) {
  const spans = [];
  for (const e of entities || []) {
    const value = String(e?.text ?? "").trim();
    const type = String(e?.type ?? "").toUpperCase();
    if (value.length < 2 || !ENTITY_TYPES.includes(type) || isPlaceholder(value)) continue;
    if (NAME_STOPWORDS.has(value.toLowerCase())) continue;
    const boundaryStart = /^\w/.test(value) ? "\\b" : "";
    const boundaryEnd = /\w$/.test(value) ? "\\b" : "";
    const pattern = boundaryStart + escapeRegExp(value) + boundaryEnd;
    // Multi-word values and values with digits/symbols are matched
    // case-insensitively ("maria lopez"); single words stay case-sensitive so
    // a name like "Mark" does not swallow the verb "mark".
    const loose = /\s|[\d@]/.test(value);
    let found = false;
    for (const flags of loose ? ["gi"] : ["g", "gi"]) {
      const re = new RegExp(pattern, flags);
      let m;
      while ((m = re.exec(text)) !== null) {
        spans.push({ start: m.index, end: m.index + m[0].length, text: m[0], type, source: e.source ?? "nano" });
        found = true;
      }
      if (found) break;
    }
  }
  return spans;
}

/**
 * Also redact stand-alone first/last names of detected people ("Maria" after
 * "Maria Lopez"). Each alias maps to the same placeholder as the full name.
 */
export function expandNameAliases(text, spans) {
  const extra = [];
  const people = spans.filter((s) => s.type === "PERSON" && /\s/.test(s.text));
  for (const p of people) {
    for (const token of p.text.split(/\s+/)) {
      const clean = token.replace(/[^A-Za-z'-]/g, "");
      if (clean.length < 3 || !/^[A-Z]/.test(clean) || NAME_STOPWORDS.has(clean.toLowerCase())) continue;
      const re = new RegExp("\\b" + escapeRegExp(clean) + "\\b", "g");
      let m;
      while ((m = re.exec(text)) !== null) {
        extra.push({ start: m.index, end: m.index + clean.length, text: clean, type: "PERSON", source: p.source, aliasOf: p.text });
      }
    }
  }
  return spans.concat(extra);
}

/** Resolve overlaps: longer span wins, then higher type priority, then rules over model. */
export function resolveOverlaps(spans) {
  const sorted = [...spans].sort(
    (a, b) =>
      b.end - b.start - (a.end - a.start) ||
      (PRIORITY[b.type] ?? 0) - (PRIORITY[a.type] ?? 0) ||
      (a.source === "rules" ? -1 : 1),
  );
  const kept = [];
  for (const s of sorted) {
    if (s.end <= s.start) continue;
    if (kept.some((k) => s.start < k.end && k.start < s.end)) continue;
    kept.push(s);
  }
  return kept.sort((a, b) => a.start - b.start);
}

function canonical(value) {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Replace spans with stable placeholders. The same value always gets the same
 * placeholder, so the cloud model can still reason about "who did what".
 * Returns { redacted, mapping, spans } where mapping is
 * [{ placeholder, value, type, count }]. The mapping never leaves the browser.
 */
export function redact(text, inputSpans, { exclude = new Set() } = {}) {
  const spans = resolveOverlaps(inputSpans).filter((s) => !exclude.has(canonical(s.text)));
  const counters = {};
  const byValue = new Map();
  const mapping = [];
  const assign = (type, value) => {
    const key = type + "\u0000" + canonical(value);
    if (byValue.has(key)) return byValue.get(key);
    counters[type] = (counters[type] ?? 0) + 1;
    const entry = { placeholder: `[${type}_${counters[type]}]`, value, type, count: 0 };
    byValue.set(key, entry);
    mapping.push(entry);
    return entry;
  };
  // Full names first so aliases reuse the full-name placeholder.
  for (const s of [...spans].sort((a, b) => (a.aliasOf ? 1 : 0) - (b.aliasOf ? 1 : 0))) {
    if (s.aliasOf) {
      const full = byValue.get("PERSON\u0000" + canonical(s.aliasOf));
      if (full) {
        byValue.set("PERSON\u0000" + canonical(s.text), full);
        continue;
      }
    }
    assign(s.type, s.text);
  }
  let out = "";
  let cursor = 0;
  const placed = [];
  for (const s of spans) {
    const entry = byValue.get(s.type + "\u0000" + canonical(s.text)) ?? assign(s.type, s.text);
    entry.count++;
    out += text.slice(cursor, s.start);
    placed.push({ ...s, placeholder: entry.placeholder, outStart: out.length, outEnd: out.length + entry.placeholder.length });
    out += entry.placeholder;
    cursor = s.end;
  }
  out += text.slice(cursor);
  return { redacted: out, mapping, spans: placed };
}

/**
 * Put real values back into model output. Tolerates small formatting drift
 * from the model: "[PERSON_1]", "[ PERSON 1 ]", "[person-1]" and a bare
 * "PERSON_1" all resolve. Unknown placeholders are left untouched.
 */
export function rehydrate(text, mapping) {
  const index = new Map(mapping.map((m) => [m.placeholder.slice(1, -1).toUpperCase(), m.value]));
  const bracketed = /\[\s*([A-Za-z]+)[\s_-]?(\d+)\s*\]/g;
  let out = String(text).replace(bracketed, (whole, type, n) => {
    const v = index.get(`${type.toUpperCase()}_${n}`);
    return v ?? whole;
  });
  const bare = new RegExp("\\b(" + ENTITY_TYPES.join("|") + ")_(\\d+)\\b", "g");
  out = out.replace(bare, (whole, type, n) => index.get(`${type}_${n}`) ?? whole);
  return out;
}

/**
 * Leak guard: returns every reason the payload must NOT be sent.
 * 1. any original value (>= 3 chars) still present, case-insensitive;
 * 2. any structured identifier the rule engine can still find.
 */
export function leakCheck(payload, mapping) {
  const problems = [];
  for (const m of mapping) {
    if (m.value.length < 3) continue;
    const b1 = /^\w/.test(m.value) ? "\\b" : "";
    const b2 = /\w$/.test(m.value) ? "\\b" : "";
    if (new RegExp(b1 + escapeRegExp(m.value) + b2, "i").test(payload)) {
      problems.push({ kind: "original-value", type: m.type, placeholder: m.placeholder });
    }
  }
  const strict = new Set(["EMAIL", "CARD", "IBAN", "SSN", "SECRET", "PHONE", "IP"]);
  for (const s of detectWithRules(payload)) {
    if (strict.has(s.type) && !isPlaceholder(s.text)) problems.push({ kind: "residual-identifier", type: s.type });
  }
  return problems;
}

/** Full local pipeline: rules + model entities -> redaction result. */
export function buildRedaction(text, modelEntities = [], options = {}) {
  const ruleSpans = detectWithRules(text);
  const modelSpans = locateEntities(text, modelEntities);
  const all = expandNameAliases(text, ruleSpans.concat(modelSpans));
  const result = redact(text, all, options);
  const counts = {};
  for (const m of result.mapping) counts[m.type] = (counts[m.type] ?? 0) + 1;
  return {
    ...result,
    counts,
    stats: {
      rules: ruleSpans.length,
      model: modelSpans.length,
      charsIn: text.length,
      charsOut: result.redacted.length,
    },
    problems: leakCheck(result.redacted, result.mapping),
  };
}

/** Segments for the "what left your device" view. */
export function toSegments(text, spans) {
  const segs = [];
  let cursor = 0;
  for (const s of spans) {
    if (s.start > cursor) segs.push({ text: text.slice(cursor, s.start), redacted: false });
    segs.push({ text: text.slice(s.start, s.end), redacted: true, type: s.type, placeholder: s.placeholder, source: s.source });
    cursor = s.end;
  }
  if (cursor < text.length) segs.push({ text: text.slice(cursor), redacted: false });
  return segs;
}

/** Defensive parse of the on-device JSON answer. */
export function parseEntityJson(raw) {
  if (!raw) return [];
  let s = String(raw).trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) s = fence[1];
  const first = s.search(/[[{]/);
  if (first > 0) s = s.slice(first);
  try {
    const parsed = JSON.parse(s);
    const list = Array.isArray(parsed) ? parsed : parsed.entities;
    return Array.isArray(list) ? list.filter((e) => e && typeof e.text === "string") : [];
  } catch {
    return [];
  }
}
