"""Record the live demo scenes from a Chrome with Gemini Nano enabled.

Chrome must run with --remote-debugging-port=9333 (see SUBMIT.md). Frames are
captured with the DevTools protocol while the scripted actions run, so the
footage is the real app talking to Firebase AI Logic, not a mock-up.
"""
import asyncio, json, os, sys, time
from playwright.async_api import async_playwright

URL = "https://quietstack-labs.github.io/redactfirst/"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "work", "frames")


class Recorder:
    def __init__(self, page):
        self.page = page
        self.scene = None
        self.running = False
        self.index = []

    async def loop(self):
        while self.running:
            if self.scene:
                t = time.time()
                path = os.path.join(OUT, self.scene, f"{len(self.index[-1][1]):05d}.jpg")
                try:
                    await self.page.screenshot(path=path, type="jpeg", quality=88)
                    self.index[-1][1].append((t, path))
                except Exception as e:  # noqa
                    print("frame error", e)
            await asyncio.sleep(0.12)

    def start(self, scene):
        os.makedirs(os.path.join(OUT, scene), exist_ok=True)
        self.index.append((scene, []))
        self.scene = scene

    def stop(self):
        self.scene = None


async def main(only=None):
    async with async_playwright() as p:
        browser = await p.chromium.connect_over_cdp("http://127.0.0.1:9333")
        ctx = browser.contexts[0]
        page = ctx.pages[0]
        await page.set_viewport_size({"width": 1600, "height": 900})
        cdp = await ctx.new_cdp_session(page)

        async def js(expr):
            r = await cdp.send("Runtime.evaluate", {"expression": expr, "userGesture": True, "awaitPromise": True})
            return r.get("result", {}).get("value")

        async def wait_js(expr, timeout=240):
            for _ in range(int(timeout / 0.4)):
                if await js(expr):
                    return True
                await asyncio.sleep(0.4)
            raise TimeoutError(expr)

        async def scroll_to(sel, block="start"):
            await js(f"document.querySelector('{sel}').scrollIntoView({{behavior:'smooth', block:'{block}'}})")
            await asyncio.sleep(1.2)

        rec = Recorder(page)
        rec.running = True
        grab = asyncio.create_task(rec.loop())

        await page.goto(URL, wait_until="load")
        await js("window.scrollTo(0,0)")
        # s02: overview
        rec.start("s02_overview")
        await wait_js("document.querySelector('#chip-rc').textContent.includes('live') && document.querySelector('#chip-auth').textContent.includes('anonymous')")
        await asyncio.sleep(5)
        await js("document.querySelector('.chips').animate([{outline:'3px solid #059669', outlineOffset:'6px', borderRadius:'12px'},{outline:'3px solid transparent', outlineOffset:'6px'}],{duration:2500})")
        await asyncio.sleep(4)
        rec.stop()

        # s03: load sample + detect on device
        rec.start("s03_detect")
        await js("[...document.querySelectorAll('#samples button')].find(b=>b.textContent==='Clinic note').click()")
        await asyncio.sleep(2.5)
        await js("document.querySelector('#btn-redact').click()")
        await wait_js("!document.querySelector('#step-review').hidden", 120)
        await asyncio.sleep(0.5)
        await scroll_to("#step-review")
        await asyncio.sleep(3)
        rec.stop()

        # s04: review / toggle
        rec.start("s04_review")
        await asyncio.sleep(2)
        # Manual redaction of anything the model missed (e.g. the clinic name).
        await js("""(() => {
          const target = 'Riverside Family Clinic';
          const hl = document.querySelector('#highlight');
          if ([...hl.querySelectorAll('.pii')].some(e => e.textContent.includes('Riverside'))) return 'already';
          const walker = document.createTreeWalker(hl, NodeFilter.SHOW_TEXT);
          let n; while ((n = walker.nextNode())) { const i = n.data.indexOf(target); if (i >= 0) {
            const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + target.length);
            const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); return 'selected'; } }
          return 'missing';
        })()""")
        await asyncio.sleep(1.5)
        await js("document.querySelector('#manual-type').value='ORG'")
        await asyncio.sleep(0.8)
        await js("getSelection().toString() && document.querySelector('#btn-manual').click()")
        await asyncio.sleep(2.2)
        await js("document.querySelectorAll('#highlight .pii')[3].click()")
        await asyncio.sleep(2.2)
        await js("document.querySelectorAll('#highlight .pii.kept')[0]?.click()")
        await asyncio.sleep(2.5)
        rec.stop()

        # s05: payload
        rec.start("s05_payload")
        await scroll_to("#step-payload")
        await asyncio.sleep(4)
        await js("document.querySelector('#guard-badge').animate([{transform:'scale(1)'},{transform:'scale(1.15)'},{transform:'scale(1)'}],{duration:1200})")
        await asyncio.sleep(4)
        rec.stop()

        # s06: triage (Nano, prefer_on_device)
        rec.start("s06_triage")
        await scroll_to("#step-tasks")
        await js("document.querySelector('.task[data-task=triage]').click()")
        await wait_js("!document.querySelector('#output-local .spinner') && document.querySelector('#task-badge').textContent.length>0", 120)
        await asyncio.sleep(4)
        rec.stop()

        # s07: reply (cloud)
        rec.start("s07_reply")
        await js("document.querySelector('.task[data-task=reply]').click()")
        await wait_js("!document.querySelector('#output-local .spinner') && document.querySelector('#task-badge').textContent.length>0", 120)
        await asyncio.sleep(0.5)
        await scroll_to("#result", "start")
        await asyncio.sleep(5)
        await js("document.querySelector('.tab[data-view=cloud]').click()")
        await asyncio.sleep(4)
        await js("document.querySelector('#output-cloud').scrollIntoView({behavior:'smooth', block:'end'})")
        await asyncio.sleep(3)
        await js("document.querySelector('.tab[data-view=local]').click()")
        await asyncio.sleep(1.5)
        rec.stop()

        # s08: ledger + history
        rec.start("s08_ledger")
        await js("window.scrollTo({top: 0, behavior: 'smooth'})")
        await asyncio.sleep(1.5)
        await js("document.querySelector('.side').scrollIntoView({behavior:'smooth', block:'start'})")
        await asyncio.sleep(2)
        await js("document.querySelector('#ledger').animate([{background:'rgba(5,150,105,.18)'},{background:'transparent'}],{duration:2500})")
        await asyncio.sleep(4)
        await js("document.querySelector('#history').animate([{background:'rgba(29,78,216,.15)'},{background:'transparent'}],{duration:2500})")
        await asyncio.sleep(4)
        rec.stop()

        rec.running = False
        await grab
        with open(os.path.join(OUT, "index.json"), "w") as f:
            json.dump(rec.index, f)
        for scene, frames in rec.index:
            print(scene, len(frames), round(frames[-1][0] - frames[0][0], 1) if frames else 0)


asyncio.run(main())
