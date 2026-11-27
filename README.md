# RedactFirst

**Redact on your device. Reason in the cloud. Re-hydrate locally.**

RedactFirst is a privacy-first hybrid AI web app built on **Firebase AI Logic**. Paste a support
ticket, clinic note, invoice or HR email:

1. **On-device detection.** Gemini Nano runs inside Chrome (`InferenceMode.ONLY_ON_DEVICE`, with a JSON
   response schema) and finds names, organisations and addresses. A local rule engine with checksums
   (Luhn, IBAN mod-97, IPv4) adds emails, phones, cards, IBANs, SSNs, IDs, birth dates and secrets.
   Raw text has **no cloud fallback**: if Nano is missing, the rule engine is used instead.
2. **Cloud reasoning on placeholders only.** The text becomes `[PERSON_1]`, `[EMAIL_1]`, `[ID_1]` …
   A leak guard re-scans the payload and blocks sending if any original value is still in it.
   Light tasks (triage, summary) use `PREFER_ON_DEVICE`, so they run on Nano when available and on
   cloud Gemini otherwise. Heavy tasks (reply draft, action items) use `ONLY_IN_CLOUD`.
3. **Local re-hydration.** The answer comes back with placeholders and the browser puts the real
   values back (highlighted). The placeholder map lives only in the tab's memory.

- **Live demo:** https://quietstack-labs.github.io/redactfirst/ (best in Chrome desktop 139+ with Gemini Nano; works in any modern browser with the rule-engine fallback)
- **Demo video (2:44):** https://youtu.be/DBJ6S_gL8r8
- **License:** Apache-2.0

![Re-hydrated reply](docs/screenshots/05-reply-rehydrated.jpg)

## Why

Support agents, clinicians, HR and finance teams paste customer messages into AI assistants every
day. Those messages carry exactly the data that should not leave the company. On-device models are
private but small; cloud models are strong but see everything. RedactFirst uses each for what it is
good at: the on-device model guards the data, the cloud model does the heavy thinking on text that
no longer identifies anyone.

## Firebase products used

| Product | How RedactFirst uses it |
|---|---|
| **Firebase AI Logic** (Gemini Developer API) | Hybrid inference with three modes: `ONLY_ON_DEVICE` detector with `responseConstraint` schema, `PREFER_ON_DEVICE` light tasks, `ONLY_IN_CLOUD` heavy tasks. `inferenceSource` drives the ON-DEVICE / CLOUD badges and the privacy ledger. `initializeDeviceModel()` is called on the user's click. See [`src/ai.js`](src/ai.js). |
| **App Check** | reCAPTCHA (Google Cloud Fraud Defense) provider in production; debug provider on localhost. Enforced for AI Logic. See [`src/firebase.js`](src/firebase.js). |
| **Authentication** | Anonymous sign-in; the uid scopes the user's history. |
| **Cloud Firestore** | `users/{uid}/history` holds **redacted** inputs/outputs only. Rules: [`firestore.rules`](firestore.rules) (owner-only, field allow-list, size limits, server timestamp). |
| **Remote Config** | Cloud model, fallback model, thinking level, the on-device detection prompt, task prompts, task routing (which task uses which inference mode), input limit. Template: [`remoteconfig.template.json`](remoteconfig.template.json). |

## Architecture

![Architecture](docs/screenshots/architecture.png)

```
browser ──────────────────────────────────────────────────────────── cloud
 raw text ─► Gemini Nano (ONLY_ON_DEVICE) ┐
          └► rule engine (checksums)      ├► spans ─► redact ─► leak guard ─► payload ─► Gemini (ONLY_IN_CLOUD)
                                          ┘   placeholder map (memory only)        │       or Nano (PREFER_ON_DEVICE)
 re-hydrated answer ◄────────────────────────── rehydrate ◄─────────────────────────┘
```

- `src/core/detectors.js` deterministic detectors (pure JS)
- `src/core/engine.js` locate model entities, alias expansion, overlap resolution, stable
  placeholders, re-hydration tolerant to model formatting drift, leak guard
- `src/core/config.js` prompts and Remote Config defaults
- `src/ai.js` Firebase AI Logic models, timeout and fallback model
- `src/firebase.js` App Check, Auth, Firestore, Remote Config
- `src/main.js` UI

Resilience: a cloud call that does not answer within 30 s (for example a model under high demand)
is retried once on the lighter fallback model from Remote Config.

## Run locally

```bash
npm install
npm test          # 30 unit tests (node:test), no browser needed
npm run dev       # http://localhost:5173/redactfirst/
```

On localhost App Check uses the debug provider: open DevTools, copy the printed debug token and
register it in Firebase console > App Check > Apps > Manage debug tokens (or store a registered
token in `localStorage.rf_appcheck_debug_token`). Never commit a debug token.

To use your own Firebase project: replace `firebaseConfig` and the reCAPTCHA site key in
`src/firebase.js`, enable AI Logic (Gemini Developer API), Anonymous Auth, Firestore (publish
`firestore.rules`) and import `remoteconfig.template.json` in Remote Config.

### Enable Gemini Nano in Chrome

Chrome desktop 139+, then enable `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input` and
relaunch. The first on-device request (or the **Download Gemini Nano** button) downloads the model.
Without Nano the app still works: detection uses the rule engine and light tasks fall back to the
cloud on redacted text.

## Limits

- Detection is best-effort. Names that only Gemini Nano can recognise are missed when Nano is not
  available, and small models are not perfect: review the highlights, use **Redact selection** for
  anything missed. Medical conditions and amounts are intentionally kept (the cloud needs them).
- A first-name alias such as "Maria" re-hydrates to the full name "Maria Lopez".
- Demo samples are fictional. Do not paste real patient data into a public demo.

## Built during #BuildHybridAI 2026

All code, prompts, tests, the Firebase project and the video were created between 27 and 28
November 2026 for this hackathon; no pre-existing code was used besides open-source libraries
(Firebase JS SDK, Vite). Built with the help of an AI coding assistant (Claude Code). The demo
voice-over is synthetic (neural TTS).
