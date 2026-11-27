// In-app defaults for every Firebase Remote Config parameter. The live values
// come from Remote Config (see remoteconfig.template.json); these defaults keep
// the app working offline or before the first fetch.

export const DETECT_PROMPT = `You are a privacy filter that runs entirely on the user's device.
Find every piece of personal or sensitive identifying information in the TEXT below.
Return each item exactly as it appears in the TEXT (verbatim, same spelling and case).
Types:
- PERSON: names of real people (full names, first names, surnames)
- ORG: names of companies, clinics, schools or other organisations tied to the people
- ADDRESS: street addresses, cities, postal codes
- EMAIL, PHONE
- ID: account, customer, patient, policy, invoice, order, employee or passport numbers
- CARD, IBAN, SSN, IP
- DATE: dates of birth only
- SECRET: passwords, API keys, tokens
Do NOT list job titles, product or plan names, medical conditions, medications, amounts or ordinary dates.
If nothing is found return {"entities": []}.

TEXT:
"""
{{text}}
"""`;

export const TASKS = {
  triage: {
    label: "Triage",
    hint: "category, urgency, sentiment",
    prompt: `Triage the message. Answer in exactly four lines:
Category: <billing | technical | account | medical | legal | HR | other>
Urgency: <low | medium | high> - <short reason>
Sentiment: <calm | frustrated | angry | worried>
Next step: <one sentence>`,
  },
  summary: {
    label: "Summary",
    hint: "3-5 bullets",
    prompt: `Summarize the message in 3 to 5 short bullet points for a busy colleague. Keep the facts, numbers and placeholders.`,
  },
  reply: {
    label: "Draft reply",
    hint: "empathetic, ready to send",
    prompt: `Draft a clear, empathetic reply to the sender of this message, ready to send. Address the sender by their placeholder name, confirm what will happen next and by when, and refer to accounts or invoices by their placeholders. Sign off as "The Support Team". No preamble.`,
  },
  actions: {
    label: "Action items",
    hint: "owners + deadlines",
    prompt: `Extract the concrete action items as a Markdown checklist. For each item give the owner (a placeholder or a role), the deadline if one is stated, and why it matters. Then list any risks or compliance concerns in one short section.`,
  },
};

export const CLOUD_GUARDRAIL = `The text below was redacted on the user's device before it reached you.
Tokens like [PERSON_1], [EMAIL_1] or [ID_2] stand for real values you cannot see.
Rules: keep every placeholder exactly as written (same brackets, type and number);
never invent, guess or ask for the real values; never add new personal details.`;

// Which inference mode each task uses. The redacted payload is safe to send to
// the cloud, so light tasks are hybrid (Nano first, Gemini in the cloud as a
// fallback) and heavy reasoning goes straight to the cloud.
export const TASK_ROUTING = {
  triage: "prefer_on_device",
  summary: "prefer_on_device",
  reply: "only_in_cloud",
  actions: "only_in_cloud",
};

export const RC_DEFAULTS = {
  cloud_model: "gemini-3.8-flash",
  fallback_cloud_model: "gemini-3.5-flash-lite",
  cloud_thinking_level: "LOW",
  detect_prompt: DETECT_PROMPT,
  task_prompts: JSON.stringify(Object.fromEntries(Object.entries(TASKS).map(([k, v]) => [k, v.prompt]))),
  task_routing: JSON.stringify(TASK_ROUTING),
  max_input_chars: 8000,
  history_enabled: true,
};

/** Build the cloud prompt from a redacted payload. */
export function buildTaskPrompt(taskPrompt, redacted) {
  return `${CLOUD_GUARDRAIL}\n\nTASK:\n${taskPrompt}\n\nREDACTED MESSAGE:\n"""\n${redacted}\n"""`;
}

export function buildDetectPrompt(template, text) {
  return String(template || DETECT_PROMPT).replace("{{text}}", text);
}

export function safeJson(raw, fallback) {
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" ? v : fallback;
  } catch {
    return fallback;
  }
}
