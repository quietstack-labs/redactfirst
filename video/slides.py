"""Render title / architecture / end slides to PNG (1600x900) via the debug Chrome."""
import asyncio, os
from playwright.async_api import async_playwright
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "work", "images")
CSS = """
*{box-sizing:border-box}body{margin:0;width:1600px;height:900px;font-family:Inter,'Segoe UI',system-ui,sans-serif;background:#0b0f14;color:#e5e7eb;display:flex;flex-direction:column;justify-content:center;padding:90px 110px}
h1{font-size:76px;margin:0 0 18px;letter-spacing:-.02em;line-height:1.05}h1 span{color:#34d399}
p{font-size:30px;color:#9ca3af;margin:0 0 14px;line-height:1.4}
.logo{display:flex;align-items:center;gap:18px;margin-bottom:46px;font-size:26px;color:#9ca3af}
.logo b{display:grid;align-content:center;gap:7px;width:64px;height:64px;border-radius:16px;background:#111827;padding:0 13px;border:1px solid #243041}
.logo i{display:block;height:9px;border-radius:5px;background:#34d399}.logo i+i{width:60%;background:#f9fafb}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:24px;margin-top:30px}
.box{border:1px solid #243041;border-radius:18px;padding:26px;background:#121821}
.box h3{margin:0 0 8px;font-size:28px}.box div{font-size:21px;color:#9ca3af;line-height:1.45}
.l h3{color:#34d399}.c h3{color:#93c5fd}.h h3{color:#fbbf24}
.pills{display:flex;gap:14px;flex-wrap:wrap;margin-top:34px}.pills span{font-size:22px;padding:10px 18px;border-radius:999px;background:#1e293b;color:#e5e7eb}
code{font-family:Consolas,monospace;color:#93c5fd}
"""
LOGO = '<div class="logo"><b><i></i><i></i></b>RedactFirst &middot; QuietStack Labs</div>'
SLIDES = {
 "s01_title": LOGO + """<h1>Your AI assistant should never<br>see your <span>customers' data.</span></h1>
 <p>Support tickets, clinic notes, invoices and HR emails are full of names, account numbers, cards and health details.</p>
 <p>RedactFirst: <b style="color:#e5e7eb">redact on-device, reason in the cloud, re-hydrate locally.</b></p>
 <div class="pills"><span>Firebase AI Logic hybrid inference</span><span>Gemini Nano in Chrome</span><span>Cloud Gemini</span></div>""",
 "s10_arch": """<h1 style="font-size:58px">One SDK, <span>three inference modes</span></h1>
 <div class="grid">
  <div class="box l"><h3>1 &middot; Detect</h3><div><code>ONLY_ON_DEVICE</code><br>Gemini Nano + JSON schema finds PII. Local rules with Luhn / IBAN checks. <b>No cloud fallback for raw text.</b></div></div>
  <div class="box h"><h3>2 &middot; Light tasks</h3><div><code>PREFER_ON_DEVICE</code><br>Triage and summary run on Nano when present, otherwise cloud Gemini &mdash; on redacted text only.</div></div>
  <div class="box c"><h3>3 &middot; Heavy reasoning</h3><div><code>ONLY_IN_CLOUD</code><br>Reply drafts and action items. Placeholders in, placeholders out, values restored in the browser.</div></div>
 </div>
 <div class="pills"><span>App Check (reCAPTCHA / Fraud Defense)</span><span>Anonymous Auth</span><span>Firestore: redacted history + owner-only rules</span><span>Remote Config: models, prompts, routing</span><span>30 s timeout &rarr; lighter model</span></div>""",
 "s11_end": LOGO + """<h1>Redact on your device.<br>Reason in the cloud. <span>Re-hydrate locally.</span></h1>
 <p>30 unit tests for detection, redaction, leak guard and re-hydration &middot; Apache-2.0</p>
 <div class="pills"><span>quietstack-labs.github.io/redactfirst</span><span>github.com/quietstack-labs/redactfirst</span></div>""",
}
async def main():
    async with async_playwright() as p:
        b = await p.chromium.connect_over_cdp("http://127.0.0.1:9333")
        pg = await b.contexts[0].new_page()
        await pg.set_viewport_size({"width": 1600, "height": 900})
        for k, body in SLIDES.items():
            await pg.set_content(f"<html><head><style>{CSS}</style></head><body>{body}</body></html>")
            await pg.wait_for_timeout(400)
            await pg.screenshot(path=os.path.join(OUT, k + ".png"))
        await pg.close()
asyncio.run(main())
