# SUBMIT.md: #BuildHybridAI 2026 checklist (RedactFirst)

Deadline: **30 Nov 2026 14:00 PT** (= 1 Dec 07:00 KST). Target: submit by 30 Nov 06:00 PT.
Devpost: https://firebasehybridaihackathon.devpost.com/ · Platform: **Web (Chrome)**

## Status (28 Nov 2026)

| Item | Status |
|---|---|
| Repo (public, Apache-2.0) | https://github.com/quietstack-labs/redactfirst |
| Live demo (GitHub Pages, Actions deploy after tests) | https://quietstack-labs.github.io/redactfirst/ (HTTP 200) |
| Unit tests | `npm test`: **30/30 pass** |
| Firebase project | `redactfirst-c3dd6`, Spark (free) plan, web app "RedactFirst Web" |
| AI Logic | Gemini Developer API enabled, AI monitoring on. Verified live: Nano detection (ONLY_ON_DEVICE), Nano triage/summary (PREFER_ON_DEVICE), cloud reply/actions (ONLY_IN_CLOUD) |
| App Check | Fraud Defense (reCAPTCHA) key for `quietstack-labs.github.io`, registered; chip shows "verified" on the live site. Enforced for AI Logic (auto-enforced by setup) |
| Auth | Anonymous enabled; `quietstack-labs.github.io` added to authorized domains |
| Firestore | `(default)`, nam5, production mode, `firestore.rules` published (owner-only history) |
| Remote Config | Template version 3 published from `remoteconfig.template.json` (live cloud model `gemini-3.5-flash-lite`, fallback `gemini-3.1-flash-lite`; code default is `gemini-3.8-flash`, which was overloaded during testing) |
| Video | `video/demo.mp4` (2:44, 1080p, TTS voice-over + burned captions), **Public**: https://youtu.be/DBJ6S_gL8r8 |
| Devpost | see bottom of this file |

## Demo environment notes

- Gemini Nano footage was recorded in a separate Chrome 158 profile launched with
  `--user-data-dir=C:\Users\albor\ego\redactfirst\chrome-nano-profile --remote-debugging-port=9333
  --enable-features=PromptAPIForGeminiNano,OptimizationGuideOnDeviceModel:BypassPerfRequirement/true`
  (RTX 2070 SUPER). The owner's normal Chrome profile was not touched.
- Video pipeline: `video/narration.json` → edge-tts (en-US-AndrewNeural) → `video/record.py`
  (CDP frame capture of the live site) + `video/slides.py` → `video/build.py` (ffmpeg, captions).
- No secrets in the repo. The Firebase web config and reCAPTCHA **site** key are public by design.
  The reCAPTCHA secret key was never copied anywhere.

## Devpost field map

Use DEVPOST.md: name, elevator pitch, story sections, built-with, links, video URL, platform
**Web (Chrome)**, "what was built during the period", AI disclosure, testing instructions.

## Devpost result

- 28 Nov 2026: **registered** for #BuildHybridAI on the existing Devpost account (solo).
- **BLOCKED at "Create project"**: Devpost shows a reCAPTCHA image challenge. Per policy the bot does
  not solve CAPTCHAs. Ego Lite task space 71 was handed off to the owner.

### Human step needed (about 5 minutes)

1. In Ego Lite, open the handed-off tab (https://devpost.com/submit-to/31808-buildhybridai-2026/manage/submissions)
   and solve the reCAPTCHA, then click **Create project**.
2. Either fill the form yourself from DEVPOST.md, or tell the bot "Devpost captcha solved" and it will
   fill every field, pick **Web (Chrome)**, attach `docs/screenshots/05-reply-rehydrated.jpg` as the
   thumbnail, and submit.
3. Confirm the project page shows **Submitted** (not Draft) before 30 Nov 14:00 PT.
