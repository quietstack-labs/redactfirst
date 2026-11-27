// Deterministic, local PII detectors.
//
// These run in the browser with zero network access. They catch the
// well-structured identifiers (emails, phones, cards, IBANs, ...) with
// checksums where possible, and act as the safety net when Gemini Nano is not
// available. Gemini Nano (on-device) adds the fuzzy entities: names,
// organisations, free-form addresses.
//
// Every detector returns spans: { start, end, text, type, source: "rules" }.

export const ENTITY_TYPES = [
  "PERSON",
  "ORG",
  "ADDRESS",
  "EMAIL",
  "PHONE",
  "ID",
  "CARD",
  "IBAN",
  "SSN",
  "IP",
  "DATE",
  "SECRET",
];

/** Luhn checksum for payment card numbers. */
export function luhnValid(digits) {
  const d = String(digits).replace(/\D/g, "");
  if (d.length < 13 || d.length > 19) return false;
  let sum = 0;
  let dbl = false;
  for (let i = d.length - 1; i >= 0; i--) {
    let n = d.charCodeAt(i) - 48;
    if (dbl) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

/** ISO 13616 mod-97 check for IBANs. */
export function ibanValid(raw) {
  const s = String(raw).replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  const rearranged = s.slice(4) + s.slice(0, 4);
  let rem = 0;
  for (const ch of rearranged) {
    const v = ch >= "A" && ch <= "Z" ? String(ch.charCodeAt(0) - 55) : ch;
    for (const c of v) rem = (rem * 10 + (c.charCodeAt(0) - 48)) % 97;
  }
  return rem === 1;
}

function ipv4Valid(s) {
  const parts = s.split(".");
  return parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255 && !(p.length > 1 && p[0] === "0"));
}

const STREET =
  "(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Lane|Ln|Drive|Dr|Court|Ct|Way|Place|Pl|Terrace|Parkway|Pkwy|Highway|Hwy|Square|Sq)";

// Each rule: type, regex (global), optional group index, optional validator.
const RULES = [
  { type: "EMAIL", re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g },
  {
    type: "SECRET",
    re: /\b(?:sk|pk|rk|api|key|token|ghp|gho|xox[abp])[-_][A-Za-z0-9_-]{16,}\b|\bAKIA[0-9A-Z]{16}\b/g,
  },
  {
    type: "SECRET",
    re: /\b(?:password|passcode|passwd|pwd|pin)\s*(?:is|=|:)\s*["']?([^\s"',;]{4,})/gi,
    group: 1,
  },
  { type: "IBAN", re: /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,4})?\b/g, validate: ibanValid },
  { type: "SSN", re: /\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g },
  { type: "CARD", re: /\b\d(?:[ -]?\d){12,18}\b/g, validate: luhnValid },
  { type: "IP", re: /\b\d{1,3}(?:\.\d{1,3}){3}\b/g, validate: ipv4Valid },
  {
    type: "PHONE",
    re: /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\b\d{2,4}[\s.-])\d{3,4}[\s.-]\d{3,4}\b/g,
    validate: (s) => {
      const n = s.replace(/\D/g, "").length;
      return n >= 9 && n <= 15;
    },
  },
  {
    type: "DATE",
    // Only dates that are introduced as a birth date: ordinary dates are not PII.
    re: /\b(?:DOB|D\.O\.B\.|date of birth|born(?: on)?|birthday)\s*[:\-]?\s*((?:\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4})|(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.? \d{1,2},? \d{4})|(?:\d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]* \d{4}))/gi,
    group: 1,
  },
  {
    type: "ID",
    re: /\b(?:account|acct|policy|member|patient|MRN|customer|passport|licen[cs]e|employee|claim|case|ticket|invoice|order)\s*(?:no\.?|number|num|id|#)?\s*(?:is\s+)?[:#]?\s*(?=[A-Z0-9-]*\d)([A-Z0-9][A-Z0-9-]{4,})\b/gi,
    group: 1,
  },
  {
    type: "ADDRESS",
    re: new RegExp(
      String.raw`\b\d{1,5}\s+(?:[A-Z][A-Za-z]+\.?\s){1,4}` +
        STREET +
        String.raw`\b\.?(?:,?\s+(?:Apt|Apartment|Suite|Ste|Unit|#)\.?\s*[A-Za-z0-9-]+)?`,
      "g",
    ),
  },
  {
    type: "PERSON",
    // Honorific + capitalised name: "Dr. Priya Raman", "Mrs Okafor".
    re: /\b(?:Mr|Mrs|Ms|Mx|Dr|Prof)\.?\s+([A-Z][a-z'-]+(?:\s+[A-Z][a-z'-]+){0,2})/g,
    group: 1,
  },
  {
    type: "PERSON",
    // Explicit field labels: "Name: Jordan Blake", "Patient: Ana Silva".
    re: /\b(?:name|patient|customer|client|employee|signed|from|attn)\s*:\s*([A-Z][a-z'-]+(?:\s+[A-Z][a-z'-]+){1,2})/gi,
    group: 1,
    caseSensitiveGroup: true,
  },
];

/** Run every rule over `text`. Returns spans sorted by start. */
export function detectWithRules(text) {
  const out = [];
  for (const rule of RULES) {
    rule.re.lastIndex = 0;
    let m;
    while ((m = rule.re.exec(text)) !== null) {
      if (m[0].length === 0) {
        rule.re.lastIndex++;
        continue;
      }
      const g = rule.group ?? 0;
      const value = m[g];
      if (!value) continue;
      if (rule.caseSensitiveGroup && !/^[A-Z]/.test(value)) continue;
      if (rule.validate && !rule.validate(value)) continue;
      // Captured groups are always the tail of the match in these rules.
      const start = m.index + (g === 0 ? 0 : m[0].lastIndexOf(value));
      out.push({ start, end: start + value.length, text: value, type: rule.type, source: "rules" });
    }
  }
  return out.sort((a, b) => a.start - b.start || b.end - a.end);
}
