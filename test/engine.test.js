import { test } from "node:test";
import assert from "node:assert/strict";
import { detectWithRules, luhnValid, ibanValid } from "../src/core/detectors.js";
import {
  buildRedaction,
  rehydrate,
  leakCheck,
  locateEntities,
  resolveOverlaps,
  redact,
  expandNameAliases,
  toSegments,
  parseEntityJson,
  isPlaceholder,
} from "../src/core/engine.js";
import { SAMPLES } from "../src/core/samples.js";

const types = (text) => detectWithRules(text).map((s) => s.type);

test("luhn accepts test card numbers and rejects typos", () => {
  assert.equal(luhnValid("4242 4242 4242 4242"), true);
  assert.equal(luhnValid("5555-5555-5555-4444"), true);
  assert.equal(luhnValid("4242 4242 4242 4241"), false);
  assert.equal(luhnValid("1234"), false);
});

test("iban mod-97 check", () => {
  assert.equal(ibanValid("GB82 WEST 1234 5698 7654 32"), true);
  assert.equal(ibanValid("GB82 WEST 1234 5698 7654 33"), false);
  assert.equal(ibanValid("DE89370400440532013000"), true);
});

test("rules detect email, phone, card, ssn, ip, iban", () => {
  const t = "Mail a.b@example.com, call +1 (503) 555-0182, card 4242 4242 4242 4242, SSN 512-44-9821, IP 203.0.113.42, IBAN DE89 3704 0044 0532 0130 00.";
  const found = types(t);
  for (const ty of ["EMAIL", "PHONE", "CARD", "SSN", "IP", "IBAN"]) assert.ok(found.includes(ty), `missing ${ty}: ${found}`);
});

test("card-like numbers failing Luhn are not cards", () => {
  assert.ok(!types("order 1234 5678 9012 3456 shipped").includes("CARD"));
});

test("invalid IPv4 octets are ignored", () => {
  assert.ok(!types("version 999.12.1.300").includes("IP"));
});

test("plain dates are kept, birth dates are redacted", () => {
  assert.ok(!types("Meeting on 03/12/2026 at noon").includes("DATE"));
  const s = detectWithRules("DOB: 07/14/1961").find((x) => x.type === "DATE");
  assert.equal(s.text, "07/14/1961");
});

test("contextual IDs: account, MRN, employee", () => {
  const spans = detectWithRules("My account number is ACC-55821947, MRN: 00451288, employee ID: EMP-30917");
  const ids = spans.filter((s) => s.type === "ID").map((s) => s.text);
  assert.deepEqual(ids, ["ACC-55821947", "00451288", "EMP-30917"]);
});

test("ID rule ignores words without digits", () => {
  assert.equal(detectWithRules("Your account status is ACTIVE").filter((s) => s.type === "ID").length, 0);
});

test("secrets: API keys and passwords", () => {
  const spans = detectWithRules("key sk-live_9fA2kQ7rT1xZ0bN4mC8vL3pW and password: hunter22!");
  const secrets = spans.filter((s) => s.type === "SECRET").map((s) => s.text);
  assert.ok(secrets.includes("sk-live_9fA2kQ7rT1xZ0bN4mC8vL3pW"));
  assert.ok(secrets.includes("hunter22!"));
});

test("street addresses and honorific names", () => {
  const spans = detectWithRules("Send to 1458 Willow Creek Drive, Apt 3B. Signed Dr. Priya Raman");
  assert.equal(spans.find((s) => s.type === "ADDRESS").text, "1458 Willow Creek Drive, Apt 3B");
  assert.equal(spans.find((s) => s.type === "PERSON").text, "Priya Raman");
});

test("span offsets point at the exact value", () => {
  const text = "Patient: Jonah Whitfield, MRN: 00451288";
  for (const s of detectWithRules(text)) assert.equal(text.slice(s.start, s.end), s.text);
});

test("locateEntities finds every occurrence and drops hallucinations", () => {
  const text = "Maria wrote to Acme. Later Maria called Acme again.";
  const spans = locateEntities(text, [
    { text: "Maria", type: "PERSON" },
    { text: "Acme", type: "ORG" },
    { text: "Bob Smith", type: "PERSON" },
  ]);
  assert.equal(spans.filter((s) => s.text === "Maria").length, 2);
  assert.equal(spans.filter((s) => s.text === "Acme").length, 2);
  assert.equal(spans.some((s) => s.text === "Bob Smith"), false);
});

test("locateEntities rejects unknown types, placeholders and stopwords", () => {
  const spans = locateEntities("Dear team, [PERSON_1] said hi", [
    { text: "team", type: "PERSON" },
    { text: "[PERSON_1]", type: "PERSON" },
    { text: "hi", type: "MOOD" },
  ]);
  assert.equal(spans.length, 0);
});

test("locateEntities respects word boundaries", () => {
  const spans = locateEntities("Ana bought a banana", [{ text: "Ana", type: "PERSON" }]);
  assert.equal(spans.length, 1);
  assert.equal(spans[0].start, 0);
});

test("overlaps: longest span wins", () => {
  const kept = resolveOverlaps([
    { start: 0, end: 5, text: "Maria", type: "PERSON", source: "nano" },
    { start: 0, end: 11, text: "Maria Lopez", type: "PERSON", source: "nano" },
  ]);
  assert.equal(kept.length, 1);
  assert.equal(kept[0].text, "Maria Lopez");
});

test("overlaps: equal length prefers stronger type", () => {
  const kept = resolveOverlaps([
    { start: 0, end: 8, text: "12345678", type: "ID", source: "nano" },
    { start: 0, end: 8, text: "12345678", type: "PHONE", source: "rules" },
  ]);
  assert.equal(kept[0].type, "PHONE");
});

test("same value gets the same placeholder", () => {
  const text = "Maria Lopez emailed. maria lopez called.";
  const r = redact(text, locateEntities(text, [{ text: "Maria Lopez", type: "PERSON" }]));
  assert.equal(r.redacted, "[PERSON_1] emailed. [PERSON_1] called.");
  assert.equal(r.mapping.length, 1);
  assert.equal(r.mapping[0].count, 2);
});

test("aliases (first name alone) reuse the full-name placeholder", () => {
  const text = "Maria Lopez was charged twice. Thanks, Maria";
  const spans = expandNameAliases(text, locateEntities(text, [{ text: "Maria Lopez", type: "PERSON" }]));
  const r = redact(text, spans);
  assert.equal(r.redacted, "[PERSON_1] was charged twice. Thanks, [PERSON_1]");
});

test("placeholders are numbered per type", () => {
  const text = "a@x.io b@y.io +1 503 555 0182";
  const r = buildRedaction(text);
  assert.match(r.redacted, /\[EMAIL_1\] \[EMAIL_2\] \[PHONE_1\]/);
});

test("exclude set keeps values the user un-redacted", () => {
  const text = "Contact a@x.io";
  const r = buildRedaction(text, [], { exclude: new Set(["a@x.io"]) });
  assert.equal(r.redacted, text);
});

test("rehydrate round-trips the redaction exactly when no aliases are involved", () => {
  const text = "Laura Chen (laura@x.io, +44 20 7946 0958) disputes invoice INV-2026-11873 for Northwind Traders.";
  const r = buildRedaction(text, [{ text: "Laura Chen", type: "PERSON" }, { text: "Northwind Traders", type: "ORG" }]);
  assert.equal(r.redacted, "[PERSON_1] ([EMAIL_1], [PHONE_1]) disputes invoice [ID_1] for [ORG_1].");
  assert.equal(rehydrate(r.redacted, r.mapping), text);
});

test("aliases re-hydrate to the full name (documented behaviour)", () => {
  const text = "Maria Lopez wrote in. Thanks, Maria";
  const r = buildRedaction(text, [{ text: "Maria Lopez", type: "PERSON" }]);
  assert.equal(rehydrate(r.redacted, r.mapping), "Maria Lopez wrote in. Thanks, Maria Lopez");
});

test("rehydrate tolerates formatting drift from the model", () => {
  const mapping = [{ placeholder: "[PERSON_1]", value: "Maria Lopez", type: "PERSON" }];
  assert.equal(rehydrate("Hi [ PERSON 1 ], hi [person-1], hi PERSON_1.", mapping), "Hi Maria Lopez, hi Maria Lopez, hi Maria Lopez.");
});

test("rehydrate leaves unknown placeholders alone", () => {
  assert.equal(rehydrate("Ask [PERSON_9]", [{ placeholder: "[PERSON_1]", value: "X", type: "PERSON" }]), "Ask [PERSON_9]");
});

test("leakCheck passes for redacted payloads of every sample", () => {
  for (const [name, s] of Object.entries(SAMPLES)) {
    const r = buildRedaction(s.text);
    assert.deepEqual(r.problems, [], `${name} leaked: ${JSON.stringify(r.problems)}`);
  }
});

test("leakCheck flags original values and residual identifiers", () => {
  const mapping = [{ placeholder: "[PERSON_1]", value: "Maria Lopez", type: "PERSON" }];
  const problems = leakCheck("Hello Maria Lopez, mail me at z@q.io", mapping);
  assert.ok(problems.some((p) => p.kind === "original-value"));
  assert.ok(problems.some((p) => p.kind === "residual-identifier" && p.type === "EMAIL"));
});

test("leakCheck is word-bounded (no false positive inside other words)", () => {
  const mapping = [{ placeholder: "[PERSON_1]", value: "Ana", type: "PERSON" }];
  assert.deepEqual(leakCheck("[PERSON_1] bought a banana", mapping), []);
});

test("toSegments rebuilds the original text", () => {
  const text = SAMPLES.medical.text;
  const r = buildRedaction(text);
  const segs = toSegments(text, r.spans);
  assert.equal(segs.map((s) => s.text).join(""), text);
  assert.ok(segs.filter((s) => s.redacted).every((s) => isPlaceholder(s.placeholder)));
});

test("parseEntityJson handles objects, arrays, fences and garbage", () => {
  assert.equal(parseEntityJson('{"entities":[{"text":"A","type":"PERSON"}]}').length, 1);
  assert.equal(parseEntityJson('[{"text":"A","type":"PERSON"}]').length, 1);
  assert.equal(parseEntityJson('```json\n{"entities":[{"text":"A","type":"ORG"}]}\n```').length, 1);
  assert.deepEqual(parseEntityJson("not json"), []);
  assert.deepEqual(parseEntityJson(""), []);
});

test("model + rules: no PII from the samples survives in the payload", () => {
  const nano = {
    ticket: [{ text: "Maria Lopez", type: "PERSON" }, { text: "Daniel Okafor", type: "PERSON" }, { text: "Portland", type: "ADDRESS" }],
    medical: [{ text: "Elena Whitfield", type: "PERSON" }, { text: "Riverside Family Clinic", type: "ORG" }, { text: "Salem", type: "ADDRESS" }],
    invoice: [{ text: "Laura Chen", type: "PERSON" }, { text: "Tomasz Nowak", type: "PERSON" }, { text: "Northwind Traders", type: "ORG" }, { text: "London", type: "ADDRESS" }],
    hr: [{ text: "Kevin Brandt", type: "PERSON" }, { text: "Sam", type: "PERSON" }, { text: "Ruth", type: "PERSON" }],
  };
  const mustVanish = {
    ticket: ["Maria", "Lopez", "Okafor", "4242 4242", "ACC-55821947", "maria.lopez", "Willow Creek", "555-0182", "203.0.113.42", "Portland"],
    medical: ["Jonah", "Whitfield", "07/14/1961", "00451288", "Harbor View", "Elena", "Raman", "555-0147"],
    invoice: ["Laura", "Chen", "Tomasz", "Nowak", "GB82", "sk-live", "Kingsway", "7946", "INV-2026-11873", "London"],
    hr: ["Kevin", "Brandt", "512-44-9821", "EMP-30917", "415-555-0199", "Ruth"],
  };
  for (const [name, s] of Object.entries(SAMPLES)) {
    const r = buildRedaction(s.text, nano[name]);
    for (const needle of mustVanish[name]) assert.ok(!r.redacted.includes(needle), `${name}: "${needle}" leaked`);
    assert.deepEqual(r.problems, []);
    const back = rehydrate(r.redacted, r.mapping);
    assert.ok(!/\[[A-Z]+_\d+\]/.test(back), `${name}: placeholder left after re-hydration`);
    for (const m of r.mapping) assert.ok(back.includes(m.value), `${name}: ${m.placeholder} not restored`);
  }
});
