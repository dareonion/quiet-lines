"""End-to-end: Chromium at an iPad viewport, against FastAPI and a static project site.

Covers the pilot's risks that Linux can check: the app renders, scripted traces complete
(including across a rotation), the parent gate needs the full hold, the recorder UI records and
keeps a take (Chromium's fake microphone), the service worker survives an offline cold relaunch,
and an update waits for Home (an open lesson keeps its release and progress, even offline) and
then serves the new clip's exact bytes. Real fingers, audible playback, Safari's Home Screen mode
and Guided Access stay on the device checklist.
"""

from __future__ import annotations

import hashlib
import json
import re
import shutil
import socket
import subprocess
import threading
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest
import uvicorn
from playwright.sync_api import expect

from toddler_ipad.server import create_app
from toddler_ipad.site import build_site

REPO = Path(__file__).resolve().parents[1]
pytestmark = pytest.mark.usefixtures("audio_tools")
both_hosts = pytest.mark.parametrize("server", ["fastapi", "static"], indirect=True)
static_host = pytest.mark.parametrize("server", ["static"], indirect=True)
LANDSCAPE = {"width": 1180, "height": 820}   # iPad Air, CSS px
PORTRAIT = {"width": 820, "height": 1180}


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture()
def server(tmp_path, voice_pack, request):
    app_dir = tmp_path / "app"
    shutil.copytree(REPO / "app", app_dir)
    if getattr(request, "param", "fastapi") == "static":
        root = tmp_path / "www"
        out = root / "sub"
        build_site(out, voice_pack, app_dir=app_dir)

        allow_audio = threading.Event()
        allow_audio.set()
        requests = []           # every path the browser asked the server for
        flight = {"now": 0, "max": 0, "delay": 0.0, "lock": threading.Lock()}   # downloads at once

        class StaticHandler(SimpleHTTPRequestHandler):
            def do_GET(self):
                requests.append(self.path)
                with flight["lock"]:
                    flight["now"] += 1
                    flight["max"] = max(flight["max"], flight["now"])
                try:
                    time.sleep(flight["delay"] if self.path.endswith(".m4a") else 0)
                    self._get()
                finally:
                    with flight["lock"]:
                        flight["now"] -= 1

            def _get(self):
                if self.path.endswith(".m4a") and not allow_audio.wait(20):
                    self.send_error(503)
                    return
                # The fixture can rebuild twice within HTTP-date's one-second resolution.
                if "If-Modified-Since" in self.headers:
                    del self.headers["If-Modified-Since"]
                super().do_GET()

            def log_message(self, *_):
                pass

        with ThreadingHTTPServer(("127.0.0.1", 0), partial(StaticHandler, directory=root)) as http:
            thread = threading.Thread(target=http.serve_forever, daemon=True)
            thread.start()
            try:
                base = f"http://localhost:{http.server_port}/sub"
                yield {"base": base, "app_dir": app_dir, "tmp": tmp_path, "out": out, "pack": voice_pack,
                       "allow_audio": allow_audio, "requests": requests, "flight": flight}
            finally:
                http.shutdown()
                thread.join()
        return
    data_dir = tmp_path / "data"
    port = _free_port()
    base = f"http://localhost:{port}"
    app = create_app(app_dir, data_dir, {base})
    # A long keep-alive: the tests' API client reuses its connection, and uvicorn's default 5 s
    # closes one that a slow test left idle just as the next request goes out ("socket hang up").
    srv = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning",
                                        timeout_keep_alive=120))
    th = threading.Thread(target=srv.run, daemon=True)
    th.start()
    for _ in range(100):
        if srv.started:
            break
        time.sleep(0.05)
    yield {"base": base, "app_dir": app_dir, "data_dir": data_dir, "tmp": tmp_path}
    srv.should_exit = True
    th.join(timeout=5)


@pytest.fixture()
def browser_ctx(server):
    """A persistent profile (so an offline cold relaunch is real) with a fake microphone."""
    from playwright.sync_api import sync_playwright

    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(
            str(server["tmp"] / "profile"),
            viewport=LANDSCAPE,
            device_scale_factor=2,
            has_touch=True,
            args=["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
        )
        yield ctx
        ctx.close()


@pytest.fixture()
def page(browser_ctx):
    pg = browser_ctx.pages[0] if browser_ctx.pages else browser_ctx.new_page()
    pg.on("pageerror", lambda e: pytest.fail(f"page error: {e}"))
    return pg


def _tone(path: Path, seconds: float = 0.6, freq: int = 440) -> Path:
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono:d=0.3",
         "-f", "lavfi", "-i", f"sine=frequency={freq}:sample_rate=48000:duration={seconds}",
         "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono:d=0.3",
         "-filter_complex", "[0][1][2]concat=n=3:v=0:a=1,volume=0.5", "-c:a", "aac", str(path)],
        check=True,
    )
    return path


def _record_and_keep(page, base: str, clip: str, audio: Path) -> str:
    """Upload a take and keep it through the HTTP API (the recorder UI has its own test)."""
    api = page.context.request
    r = api.post(
        f"{base}/api/clips/{clip}/takes",
        multipart={"speaker": "Test", "audio": {"name": "take.m4a", "mimeType": "audio/mp4", "buffer": audio.read_bytes()}},
        headers={"Origin": base},
    )
    assert r.status == 201, r.text()
    take = r.json()["take_id"]
    r = api.post(f"{base}/api/clips/{clip}/active", data={"take_id": take}, headers={"Origin": base})
    assert r.ok, r.text()
    return take


def _publish_clip(page, server, audio):
    key = "shape.line.en"
    if "out" in server:
        pack = server["pack"] / "en-jenny"
        digest = hashlib.sha256(audio.read_bytes()).hexdigest()
        shutil.copyfile(audio, pack / f"{key}.m4a")
        approvals = pack / "approved.json"
        approvals.write_text(json.dumps({**json.loads(approvals.read_bytes()), key: digest}))
        source_path = pack / "source.json"
        source = json.loads(source_path.read_bytes())
        source[key]["sha256"] = digest
        source_path.write_text(json.dumps(source))
        build_site(server["out"], server["pack"], app_dir=server["app_dir"])
        return digest
    take = _record_and_keep(page, server["base"], key, audio)
    processed = server["data_dir"] / f"recordings/processed/{key}/{take}.m4a"
    return hashlib.sha256(processed.read_bytes()).hexdigest()


def _ready(page):
    page.wait_for_function("document.documentElement.dataset.ready === '1'")


def _controlled(page, timeout: float = 20):
    """The worker controls the page AND the page was loaded from it. A first install that finishes
    while the app is on Home reloads it onto the worker (main.js), so poll across that reload."""
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        try:
            if page.evaluate("""window.pageController?.scriptURL === new URL("sw.js", location.href).href
                                && window.pageController === navigator.serviceWorker.controller
                                && document.documentElement.dataset.ready === '1'"""):
                return
        except Exception:
            pass   # mid-reload: the old document is gone
        time.sleep(0.1)
    raise AssertionError("the page never came under its service worker")


def _home(page, server):
    """Open Home on a fresh profile and wait out the first install, which reloads Home onto the worker
    (main.js): a tap made just then is lost with the old page. Under load that raced the tests' first
    taps (pickers, layout)."""
    page.goto(server["base"] + "/")
    _controlled(page)


def _wait_for_waiting_worker(page, seconds: float = 15) -> bool:
    # (wait_for_function treats a returned Promise as truthy, so poll inside the page instead.)
    return page.evaluate(
        """async (ms) => {
            const r = await navigator.serviceWorker.getRegistration();
            for (const end = Date.now() + ms; Date.now() < end; ) {
                if (r.waiting) return true;
                await new Promise((s) => setTimeout(s, 100));
            }
            return false;
        }""",
        int(seconds * 1000),
    )


def _fetch_in_page(page, url: str) -> dict:
    """Status and sha256 of a fetch made by the page (so it goes through the service worker)."""
    return page.evaluate(
        """async (url) => {
            const r = await fetch(url);
            const buf = await r.arrayBuffer();
            const d = await crypto.subtle.digest('SHA-256', buf);
            return {status: r.status, sha: Array.from(new Uint8Array(d), b => b.toString(16).padStart(2, '0')).join('')};
        }""",
        url,
    )


def _trace(page, start: float = 0.0, end: float = 1.0, reverse: bool = False, order=None):
    """Drag the mouse along each stroke of the open trace screen (or those in `order`), from
    fraction start to end."""
    strokes = page.evaluate("window.__trace.strokePts")
    box = page.locator(".trace-stage canvas").bounding_box()
    for pts in [strokes[i] for i in order] if order is not None else strokes:
        pts = pts[::-1] if reverse else pts
        pts = pts[int(start * (len(pts) - 1)): int(end * (len(pts) - 1)) + 1]
        page.mouse.move(box["x"] + pts[0][0], box["y"] + pts[0][1])
        page.mouse.down()
        for x, y in pts[:: max(1, len(pts) // 40)] + [pts[-1]]:
            page.mouse.move(box["x"] + x, box["y"] + y, steps=2)
        page.mouse.up()


def _covered_fraction(page) -> float:
    return page.evaluate(
        """(() => { const t = window.__trace; const cov = t.tracer.coverage()[0];
                    const n = t.strokePts[0].length;
                    return cov.ranges.reduce((m, [lo, hi]) => Math.max(m, (hi - lo + 1) / n), 0); })()"""
    )


def _open_trace(page, item: str = "shape.vline"):
    """From Home: Shapes, the vertical line's card, then its trace button."""
    page.locator('.tile[data-area="shapes"]').click()
    page.locator(f'.tile[data-item="{item}"]').click()
    page.locator('[data-act="trace"]').click()
    page.wait_for_function("window.__trace && window.__trace.strokePts")


def _offline_ready(page):
    """Controlled by a worker with nothing left installing (what the ✓ means in the Home Screen app)."""
    _controlled(page)
    _until(page, "navigator.serviceWorker.getRegistration().then(r => !r.installing)")
    assert page.evaluate("navigator.serviceWorker.getRegistration().then(r => !r.installing && !!r.active)")


@both_hosts
def test_home_renders_and_line_traces(server, page):
    _home(page, server)
    # Number play shows only when its clips can play: the hosted voices have them, a fresh
    # self-hosted copy has nothing recorded.
    assert page.locator(".tile[data-area]").count() == (6 if "out" in server else 5)
    _open_trace(page)
    _trace(page)
    assert page.evaluate("window.__trace.tracer.complete")
    page.locator('[data-act="restart"]').click()
    assert not page.evaluate("window.__trace.tracer.complete")
    _trace(page, reverse=True)  # easy mode: from the other end
    assert page.evaluate("window.__trace.tracer.complete")


def test_rotation_keeps_progress(server, page):
    _home(page, server)
    _open_trace(page)
    _trace(page, 0.0, 0.5)
    before = _covered_fraction(page)
    assert 0.4 < before < 0.6
    page.set_viewport_size(PORTRAIT)
    page.wait_for_timeout(200)
    assert abs(_covered_fraction(page) - before) < 0.05
    _trace(page, 0.45, 1.0)
    assert page.evaluate("window.__trace.tracer.complete")
    page.set_viewport_size(LANDSCAPE)
    page.wait_for_timeout(200)
    assert page.evaluate("window.__trace.tracer.complete")


# Turning the iPad can fire the window's resize event before the page has its new size, with no event once
# it settles (2026-11-30: a 20-piece puzzle turned back to landscape was dealt for the portrait height, its
# bottom row cut off and the row under it out of sight). These replay that order: an in-between size with
# the event, then the settled size without one.
_MID_TURN = """([sel, h]) => {
    document.querySelector(sel).style.flex = h ? `0 0 ${h}px` : '';
    if (h) window.dispatchEvent(new Event('resize'));
}"""


@pytest.mark.parametrize("screen", ["trace", "draw"])
def test_a_canvas_refits_when_its_size_settles_after_the_resize_event(server, page, screen):
    _home(page, server)
    if screen == "trace":
        _open_trace(page)
        sel, fits = ".trace-stage", "(() => { const r = __trace.canvas.getBoundingClientRect(); "\
            "return __trace.w === r.width && __trace.h === r.height; })()"
    else:
        page.evaluate("location.hash = '#/draw'")
        page.wait_for_selector(".draw-stage canvas")
        sel, fits = ".draw-stage", "(() => { const c = document.querySelector('.draw-stage canvas'), "\
            "r = c.getBoundingClientRect(); return c.height === Math.round(r.height * devicePixelRatio); })()"
    page.evaluate(_MID_TURN, [sel, LANDSCAPE["width"]])
    page.wait_for_function(fits)                       # fitted to the in-between size
    page.evaluate(_MID_TURN, [sel, 0])                 # settled, no event
    page.wait_for_function(fits, timeout=3000)


def test_a_puzzle_redeals_when_its_play_area_settles_after_the_resize_event(server, page):
    _home(page, server)
    photo = _add_photo(page)
    page.evaluate("s => localStorage.setItem('toddler.settings.v1', JSON.stringify(s))",
                  {"turn": "on", "pieces": 20, "join": "free"})
    page.evaluate(f"location.hash = '#/puzzle/{photo}'")
    page.wait_for_function("window.__puzzle?.ready()")
    dealt = sorted((round(p["x"]), round(p["y"])) for p in _pieces(page))
    inside = """() => {
        const s = document.querySelector('.puzzle-stage').getBoundingClientRect();
        return __puzzle.pieces().every(p => {
            const w = p.turn % 2 ? p.h : p.w, h = p.turn % 2 ? p.w : p.h;
            const cx = p.x + p.w / 2, cy = p.y + p.h / 2;
            return cx - w / 2 >= s.left - 0.5 && cx + w / 2 <= s.right + 0.5
                && cy - h / 2 >= s.top - 0.5 && cy + h / 2 <= s.bottom + 0.5;
        });
    }"""
    assert page.evaluate(inside)
    bottom = page.evaluate("document.querySelector('.puzzle-stage').getBoundingClientRect().bottom")
    page.evaluate(_MID_TURN, [".puzzle-stage", LANDSCAPE["width"] - 120])    # as tall as in portrait
    page.wait_for_function("b => __puzzle.pieces().some(p => p.y + Math.max(p.w, p.h) > b)", arg=bottom)
    page.evaluate(_MID_TURN, [".puzzle-stage", 0])
    page.wait_for_function(inside, timeout=3000)
    assert sorted((round(p["x"]), round(p["y"])) for p in _pieces(page)) == dealt   # the same deal's places


@both_hosts
def test_parent_gate_needs_the_full_hold(server, page):
    _home(page, server)
    gear = page.locator(".parent-corner")
    gear.click()                                    # a tap does nothing
    page.wait_for_timeout(300)
    assert page.locator(".parent").count() == 0
    box = gear.bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.down()
    page.wait_for_timeout(1500)
    page.mouse.up()                                 # let go early: still nothing
    page.wait_for_timeout(2000)
    assert page.locator(".parent").count() == 0
    page.mouse.down()
    page.wait_for_timeout(3300)
    page.mouse.up()
    page.wait_for_selector(".parent")
    parent = page.locator(".parent").inner_text()
    assert ("/record" in parent) == ("out" not in server)
    assert ("Computer-generated test tones." in parent) == ("out" in server)
    page.locator('.seg[data-setting="lang"] button[data-value="zh"]').click()
    assert page.evaluate("JSON.parse(localStorage.getItem('toddler.settings.v1')).lang") == "zh"
    page.locator('[data-act="done"]').click()
    page.wait_for_selector(".home")


def test_parent_area_is_grouped_and_done_stays_in_reach(server, page):
    """Cards by topic, in two columns on a landscape iPad; Done stays at the top while the page scrolls."""
    _home(page, server)
    _open_parent(page)
    cols = page.locator(".parent .pcol").evaluate_all("cs => cs.map((c) => c.getBoundingClientRect().left)")
    assert len(cols) == 2 and cols[1] > cols[0] + 300, cols
    titles = page.locator(".parent .pcard h2").all_inner_texts()
    assert titles[:4] == ["Your child", "Words to make", "Tracing", "Number play"] and "Puzzles" in titles, titles
    page.locator(".parent").evaluate("p => { p.scrollTop = p.scrollHeight; }")
    page.wait_for_timeout(100)
    done = page.locator('[data-act="done"]').bounding_box()
    assert 0 <= done["y"] < 100, done
    page.locator('[data-act="done"]').click()
    page.wait_for_selector(".home")
    for size in ({"width": 820, "height": 1180}, {"width": 1024, "height": 1366}):
        page.set_viewport_size(size)
        _open_parent(page)
        cols = page.locator(".parent .pcol").evaluate_all("cs => cs.map((c) => c.getBoundingClientRect().left)")
        assert cols[0] == cols[1], f"portrait {size}: one column"
        page.locator('[data-act="done"]').click()
        page.wait_for_selector(".home")


@pytest.mark.parametrize("action", ["keep", "discard"])
def test_recorder_review(server, page, action):
    key = "letter.b.en"
    kept = _record_and_keep(page, server["base"], key, _tone(server["tmp"] / "kept.m4a"))
    page.goto(server["base"] + "/recorder/")
    page.wait_for_selector(".clip")
    page.goto(server["base"] + "/record")
    page.wait_for_selector(".clip")
    page.locator("#speakers input").fill("Robin")
    row = page.locator(f'.clip[data-clip="{key}"]')
    row.locator("button.rec").click()
    row.locator("button.rec.on", has_text="Stop").wait_for()
    page.wait_for_timeout(1500)                     # the fake mic plays a beep
    row.locator("button.rec.on").click()
    row.locator("button.keep").wait_for(timeout=20000)
    page.reload()
    row.locator("button.listen").click()            # the processed take plays back
    row.get_by_role("button", name="Play kept").click()

    # A failed redo leaves both an upload to retry and the previous take to review.
    page.route(f"**/api/clips/{key}/takes", lambda route: route.abort())
    row.get_by_role("button", name="Record again").click()
    row.get_by_role("button", name="Stop").click()
    row.get_by_role("button", name="Try again").wait_for()
    row.locator(f"button.{action}").click()
    row.locator(".status.kept").wait_for(timeout=10000)
    expect(row.get_by_role("button", name="Try again")).to_have_count(0)
    page.reload()
    expect(row.get_by_role("button", name="Play kept")).to_be_visible()
    expect(row.locator("button.discard")).to_have_count(0)
    clips = page.context.request.get(server["base"] + "/api/clips").json()["clips"]
    entry = next(c for c in clips if c["id"] == key)
    assert entry["unkept"] is None
    assert entry["active"]["speaker"] == ("Robin" if action == "keep" else "Test")
    assert (entry["active"]["take_id"] == kept) == (action == "discard")


def test_recorder_retries_clip_list(server, page):
    page.route("**/api/clips", lambda route: route.fulfill(status=503, body="Unavailable"), times=1)
    page.goto(server["base"] + "/record")
    error = page.locator("#load-error")
    expect(error).to_contain_text("Could not load the clips")
    error.get_by_role("button", name="Try again").click()
    expect(page.locator(".clip").first).to_be_visible()
    expect(error).to_be_hidden()


@both_hosts
def test_offline_cold_relaunch(server):
    """Install, quit the whole browser, relaunch the same profile offline: the app still opens."""
    from playwright.sync_api import sync_playwright

    profile = str(server["tmp"] / "cold-profile")
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(profile, viewport=LANDSCAPE, has_touch=True)
        page = ctx.pages[0]
        digest = _publish_clip(page, server, _tone(server["tmp"] / "cold.m4a"))
        page.goto(server["base"] + "/")
        _ready(page)
        _offline_ready(page)
        assert "(browser tab)" in page.locator(".release-tag").inner_text()   # not the Home Screen app
        ctx.close()
        ctx = p.chromium.launch_persistent_context(profile, viewport=LANDSCAPE, has_touch=True, offline=True)
        page = ctx.pages[0]
        page.goto(server["base"] + "/")
        _ready(page)
        assert page.locator(".tile[data-area]").count() == (6 if "out" in server else 5)
        page.goto(server["base"] + "/#/card/char.shan1")
        _ready(page)
        assert page.locator(".card-glyph svg path").count() == 3   # 山, drawn from cached stroke data
        page.goto(server["base"] + "/#/card/shape.vline")
        page.evaluate("window.__plays = []")
        key = "en-jenny/shape.line.en" if "out" in server else "shape.line.en"
        with page.expect_response(lambda r: r.url.endswith(f"/audio/{key}.m4a")) as fetched:
            page.locator('.card-shape [data-act="say"]').click()
        assert fetched.value.from_service_worker
        assert _fetch_in_page(page, f"audio/{key}.m4a") == {"status": 200, "sha": digest}
        assert key in page.evaluate("window.__plays[0]")
        ctx.close()


def _open_parent(page):
    gear = page.locator(".parent-corner")
    gear.hover()
    page.mouse.down()
    try:
        page.wait_for_selector(".parent", timeout=10000)
    finally:
        page.mouse.up()


@static_host
def test_voice_selection_and_fallback_on_offline_cold_relaunch(server):
    from playwright.sync_api import sync_playwright

    base = server["base"] + "/"
    profile = str(server["tmp"] / "voices-profile")
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(profile, viewport=LANDSCAPE, has_touch=True)
        page = ctx.pages[0]
        page.goto(base)
        _offline_ready(page)
        page.goto(base + "#/card/num.3")
        page.evaluate("window.__plays = []")
        page.locator('[data-act="say"]').click()
        assert page.evaluate("window.__plays") == [["en-jenny/num.3.en", "zh-hsiaochen/num.3.zh"]]
        page.locator('[data-act="home"]').click()
        _open_parent(page)
        en = page.get_by_role("group", name="English voice")
        zh = page.get_by_role("group", name="中文 voice")
        assert en.get_by_role("button", name="Jenny").get_attribute("aria-pressed") == "true"
        assert zh.get_by_role("button", name="HsiaoChen").get_attribute("aria-pressed") == "true"
        notes = page.locator(".voice-note").all_inner_texts()   # the fallback words are named
        assert any("With YunJhe" in n and "一" in n and "HsiaoChen" in n for n in notes), notes
        zh.get_by_role("button", name="YunJhe").click()
        # This pack lacks the usual sample. The parent hears one of its own clips.
        assert page.evaluate("window.__plays.at(-1)") == ["zh-yunjhe/num.2.zh"]
        en.get_by_role("button", name="Guy").click()
        assert page.evaluate("window.__plays.at(-1)") == ["en-guy/num.1.en"]
        assert zh.get_by_role("button", name="YunJhe").get_attribute("aria-pressed") == "true"
        page.locator('[data-act="done"]').click()
        page.wait_for_selector(".home")
        page.locator('.tile[data-area="numbers"]').click()
        page.locator('.tile[data-item="num.3"]').click()
        page.locator('[data-act="say"]').click()
        assert page.evaluate("window.__plays.at(-1)") == ["en-guy/num.3.en", "zh-hsiaochen/num.3.zh"]
        ctx.close()

        ctx = p.chromium.launch_persistent_context(profile, viewport=LANDSCAPE, has_touch=True, offline=True)
        page = ctx.pages[0]
        page.goto(base)
        _ready(page)
        page.evaluate("window.__plays = []")
        for n, en_pack, zh_pack in [(3, "en-guy", "zh-hsiaochen"), (2, "en-jenny", "zh-yunjhe")]:
            page.goto(base + f"#/card/num.{n}")
            page.wait_for_function("n => document.querySelectorAll('.count-obj').length === n", arg=n)
            en_key, zh_key = f"{en_pack}/num.{n}.en", f"{zh_pack}/num.{n}.zh"
            with page.expect_response(lambda r: r.url.endswith(f"/audio/{en_key}.m4a")) as fetched:
                page.locator('[data-act="say"]').click()
            assert fetched.value.ok and fetched.value.from_service_worker
            expected = hashlib.sha256((server["pack"] / f"{en_key}.m4a").read_bytes()).hexdigest()
            assert _fetch_in_page(page, f"audio/{en_key}.m4a") == {"status": 200, "sha": expected}
            assert page.evaluate("window.__plays.at(-1)") == [en_key, zh_key]
        ctx.close()


@static_host
def test_language_with_only_one_pack_hides_its_voice_row(server, page):
    shutil.rmtree(server["pack"] / "en-guy")
    build_site(server["out"], server["pack"], app_dir=server["app_dir"])
    page.goto(server["base"] + "/")
    _offline_ready(page)
    _open_parent(page)
    assert page.get_by_text("English voice", exact=True).count() == 0
    assert page.get_by_role("group", name="中文 voice").get_by_role("button").count() == 2


@static_host
def test_an_update_downloads_only_the_files_that_changed(server, page):
    server["flight"]["delay"] = 0.05           # slow audio a little, so parallel downloads overlap
    page.goto(server["base"] + "/")
    _offline_ready(page)
    server["flight"]["delay"] = 0.0
    assert server["flight"]["max"] >= 3, "the first install downloaded one file at a time"
    old_release = _release_id(page)
    page.locator('.tile[data-area="draw"]').click()      # off Home, so the update waits
    css = server["app_dir"] / "app.css"
    css.write_text(css.read_text() + "\n/* release bump */\n")
    build_site(server["out"], server["pack"], app_dir=server["app_dir"])
    server["requests"].clear()
    page.evaluate("navigator.serviceWorker.getRegistration().then(r => r.update())")
    assert _wait_for_waiting_worker(page), "the new release never finished installing"
    fetched = {p.split("?")[0] for p in server["requests"]}
    assert "/sub/app.css" in fetched and "/sub/release.json" in fetched
    assert not [p for p in fetched if p.endswith(".m4a") or "/js/" in p], fetched   # unchanged: copied
    # The new release is complete: it takes over at Home and works offline, audio included.
    page.context.set_offline(True)
    page.evaluate("window.__oldDocument = true")
    page.locator('[data-act="home"]').click()            # Home: the new release takes over
    page.wait_for_function(
        "!window.__oldDocument && document.documentElement.dataset.ready === '1'", timeout=15000
    )
    release = page.evaluate("fetch('release.json').then(r => r.json())")
    assert release["id"] != old_release
    for key, clip in list(release["clips"].items())[:5]:  # copied clips are intact
        assert _fetch_in_page(page, f"audio/{key}.m4a") == {"status": 200, "sha": clip["sha256"]}


@pytest.mark.parametrize("code_change", [False, True], ids=["audio-only", "audio-and-code"])
@both_hosts
def test_update_waits_for_home_then_serves_new_clip(server, page, code_change):
    base = server["base"]
    _publish_clip(page, server, _tone(server["tmp"] / "a.m4a", 0.6, 440))

    page.goto(base + "/")
    _ready(page)
    _controlled(page)
    page.reload()
    _ready(page)
    old_release = _release_id(page)
    page.evaluate("caches.open('release-legacy').then(() => true)")

    # Open a lesson and trace half of it; then a new take and a code change land on the server.
    _open_trace(page)
    _trace(page, 0.0, 0.5)
    half = _covered_fraction(page)
    assert 0.4 < half < 0.6
    if code_change:
        css = server["app_dir"] / "app.css"
        css.write_text(css.read_text() + "\n/* release bump */\n")
    new_sha = _publish_clip(page, server, _tone(server["tmp"] / "b.m4a", 0.9, 330))
    page.evaluate("navigator.serviceWorker.getRegistration().then(r => r.update())")
    assert _wait_for_waiting_worker(page), "the new release never finished installing"

    # Still on the old release, progress intact, even offline; the lesson can be finished.
    page.context.set_offline(True)
    assert _release_id(page) == old_release
    assert abs(_covered_fraction(page) - half) < 0.02
    _trace(page, 0.45, 1.0)
    assert page.evaluate("window.__trace.tracer.complete")

    # Home: the waiting worker takes over and the page reloads onto the new release, offline.
    page.evaluate("window.__oldDocument = true")
    page.locator('[data-act="home"]').click()
    page.wait_for_function(
        "!window.__oldDocument && document.documentElement.dataset.ready === '1'", timeout=15000
    )
    release = page.evaluate("fetch('release.json').then(r => r.json())")
    assert release["id"] != old_release
    key = "en-jenny/shape.line.en" if "out" in server else "shape.line.en"
    got = _fetch_in_page(page, f"audio/{key}.m4a")
    assert got["status"] == 200
    assert got["sha"] == release["clips"][key]["sha256"]
    assert got["sha"] == new_sha
    assert page.evaluate("caches.has('release-legacy')") == ("out" in server)


# One test per glyph, so parallel workers share them out.
@pytest.mark.parametrize("item", ["shape.star", "shape.heart", "num.10", "letter.b", "letter.d", "char.kou3", "char.shui3"])
def test_representative_glyphs_trace_in_the_browser(server, page, item):
    """The surface + glyph layout in a real page (every glyph's data is covered fast by
    app/js/trace/glyphs.test.js): one of each kind, plus the shared-end and sharp-corner cases."""
    _home(page, server)
    page.evaluate(f"location.hash = '#/trace/{item}'")
    page.wait_for_function("window.__trace && document.querySelector('#app').dataset.screen === 'trace'")
    _trace(page)
    assert page.evaluate("window.__trace.tracer.complete"), f"could not complete: {item}"


@pytest.mark.parametrize("ease", ["easy", "normal"])
def test_shapes_trace_in_any_order_and_letters_in_order(server, page, ease):
    """Shapes have no handwriting order, in either mode: the cross's horizontal line can come
    first. A letter's strokes still go in order: T's bar first doesn't count, but its stem does."""
    _home(page, server)
    page.evaluate(f"localStorage.setItem('toddler.settings.v1', JSON.stringify({{ease: '{ease}'}}))")
    for item in ("shape.cross", "letter.t"):
        page.goto(server["base"] + f"/#/trace/{item}")
        _ready(page)
        page.wait_for_function(f"window.__trace && window.__trace.mode === '{ease}'")
        _trace(page, order=[1, 0])
        if item == "shape.cross":
            assert page.evaluate("window.__trace.tracer.complete"), ease
        else:
            assert not page.evaluate("window.__trace.tracer.complete"), ease
            assert page.evaluate("window.__trace.tracer.coverage()[0].done"), ease   # the stem counted
            _trace(page, order=[1])
            assert page.evaluate("window.__trace.tracer.complete"), ease


@both_hosts
def test_pickers_page_and_cards_open(server, page):
    _home(page, server)
    page.locator('.tile[data-area="letters"]').click()
    expect(page.locator(".item-tile")).to_have_count(9)      # 26 letters: pages of 9, 9, 8 (A–I first)
    expect(page.locator('[data-act="prev"]')).to_be_hidden()
    for _ in range(2):
        page.locator('[data-act="next"]').click()
    expect(page.locator(".item-tile")).to_have_count(8)      # S–Z
    expect(page.locator('[data-act="next"]')).to_be_hidden()
    page.locator('.tile[data-item="letter.z"]').click()
    page.wait_for_selector(".card-letter .card-emoji")
    page.locator('[data-act="back"]').click()
    page.wait_for_selector('.tile[data-item="letter.z"]')     # back to the same page



def _letter(name: str) -> dict:
    catalog = json.loads((Path(__file__).resolve().parents[1] / "app/content/catalog.json").read_bytes())
    return next(i for i in catalog["items"] if i["id"] == f"letter.{name}")


def _drawn(page, selector):
    """A drawn picture (app/js/art.js) is about emoji-sized and actually has shapes in it."""
    svg = page.locator(f"{selector} svg.art")
    box = svg.bounding_box()
    assert box and box["width"] > 60 and abs(box["width"] - box["height"]) < 1
    inner = svg.evaluate("s => { const b = s.getBBox(); return [b.width, b.height, s.querySelectorAll('path, rect').length]; }")
    assert inner[0] > 60 and inner[1] > 40 and inner[2] >= 3, inner


@static_host
def test_letter_card_shows_both_cases_words_and_traces_lowercase(server, page):
    _home(page, server)
    page.goto(server["base"] + "/#/card/letter.i")
    page.wait_for_selector(".card-letter .card-words")
    assert page.locator(".card-glyph svg").count() == 2                  # I and i in one tile
    words = _letter("i")["words"]
    expect(page.locator(".card-words .word-pic")).to_have_count(len(words))
    _drawn(page, '.card-words .word-pic[aria-label="igloo"]')            # drawn: no emoji for it
    page.evaluate("window.__plays = []")
    page.locator(".card-words .word-pic").nth(2).click()
    assert page.evaluate("window.__plays") == [[f"en-jenny/{words[2]['clip']}"]]
    page.locator('[data-act="trace-lower"]').click()
    page.wait_for_function("window.__trace && window.__trace.strokePts")
    assert page.evaluate("window.__trace.strokePts.length") == 2            # the stem, then the dot
    assert page.evaluate("window.__trace.strokePts[1].length") == 1
    _trace(page)                                                            # the dot is a tap
    assert page.evaluate("window.__trace.tracer.complete")
    page.locator('[data-act="back"]').click()
    page.locator('[data-act="trace"]').click()                              # and the capital
    page.wait_for_function("window.__trace && window.__trace.strokePts.length === 3")


@static_host
def test_quiz_asks_only_after_a_tap_and_marks_only_the_right_picture(server, page):
    page.add_init_script("window.__plays = []")                            # logged from the first render
    catalog = json.loads((Path(__file__).resolve().parents[1] / "app/content/catalog.json").read_bytes())
    clip_of = {w["word"]: w["clip"] for i in catalog["items"] for w in i.get("words", [])}
    _home(page, server)
    page.goto(server["base"] + "/#/quiz/letter.b")                          # straight to the address
    page.wait_for_selector(".quiz-pic")
    page.wait_for_timeout(300)
    assert page.evaluate("window.__plays") == []                            # silent: nobody tapped
    page.reload()                                                           # a cold load of it: silent too
    _ready(page)
    page.wait_for_selector(".quiz-pic")
    page.wait_for_timeout(300)
    assert page.evaluate("window.__plays") == []
    page.locator('[data-act="back"]').click()
    page.wait_for_selector(".card-letter")
    page.locator('[data-act="quiz"]').click()                               # the ear: asked on arrival
    page.wait_for_selector(".quiz-pic")
    assert page.evaluate("window.__plays") == [["en-jenny/quiz.b.en"]]
    expect(page.locator(".quiz-pic")).to_have_count(3)
    expect(page.locator(".quiz-pic[data-right]")).to_have_count(1)
    first_target = page.locator(".quiz-pic[data-right]").get_attribute("aria-label")
    wrong = page.locator(".quiz-pic:not([data-right])").first
    wrong_word = wrong.get_attribute("aria-label")
    wrong.click()
    assert page.evaluate("window.__plays.at(-1)") == [f"en-jenny/{clip_of[wrong_word]}"]   # just its word
    assert page.locator(".quiz-pic.found").count() == 0                     # no mark, no wrong sound
    right = page.locator(".quiz-pic[data-right]")
    right.click()
    expect(right).to_have_class(re.compile(r"\bfound\b"))
    assert page.evaluate("window.__plays.at(-1)") == [f"en-jenny/{clip_of[first_target]}", "en-jenny/sound.b.en"]
    page.locator('[data-act="ask"]').click()
    assert page.evaluate("window.__plays.at(-1)") == ["en-jenny/quiz.b.en"]
    page.locator('[data-act="back"]').click()                               # another visit: another word
    page.locator('[data-act="quiz"]').click()
    page.wait_for_selector(".quiz-pic")
    assert page.locator(".quiz-pic[data-right]").get_attribute("aria-label") != first_target
    page.locator('[data-act="next"]').click()
    # The screen renders (and asks) on hashchange, a moment after the address changes: wait for the ask.
    page.wait_for_function("location.hash === '#/quiz/letter.c' && window.__plays.at(-1)?.[0] === 'en-jenny/quiz.c.en'")
    assert page.evaluate("window.__plays.at(-1)") == ["en-jenny/quiz.c.en"]
    count = page.evaluate("window.__plays.length")
    page.go_back()                                                          # history: silent
    page.wait_for_function("location.hash === '#/quiz/letter.b'")
    page.wait_for_timeout(300)
    assert page.evaluate("window.__plays.length") == count
    page.goto(server["base"] + "/#/card/letter.i")                          # I asks with a short i:
    rights = []
    for _ in range(2):                                                      # the iguana, then the igloo
        page.wait_for_selector(".card-letter")
        page.locator('[data-act="quiz"]').click()
        page.wait_for_selector(".quiz-pic")
        assert page.evaluate("window.__plays.at(-1)") == ["en-jenny/quiz.i.en"]
        right = page.locator(".quiz-pic[data-right]")
        rights.append(right.get_attribute("aria-label"))
        if rights[-1] == "igloo":
            _drawn(page, ".quiz-pic[data-right]")
        else:
            assert right.locator("svg.art").count() == 0
        page.locator('[data-act="back"]').click()
    assert sorted(rights) == ["igloo", "iguana"]
    page.goto(server["base"] + "/#/card/letter.q")                          # the quilt, drawn too
    page.wait_for_selector(".card-letter")
    _drawn(page, '.card-words .word-pic[aria-label="quilt"]')


@pytest.mark.parametrize("server", ["fastapi"], indirect=True)
def test_quiz_waits_for_its_recordings(server, page):
    """A self-hosted copy plays only what was recorded: with nothing recorded, no quiz to open."""
    _home(page, server)
    page.goto(server["base"] + "/#/card/letter.b")
    page.wait_for_selector(".card-letter .card-words")
    assert page.locator('[data-act="quiz"]').count() == 0
    page.goto(server["base"] + "/#/quiz/letter.b")                          # a saved link: the card instead
    page.wait_for_function("location.hash === '#/card/letter.b'")
    page.wait_for_selector(".card-letter .card-words")

@pytest.mark.parametrize(
    "lang,expected",
    [
        ("en", [["num.1.en"], ["num.2.en"], ["num.3.en", "num.3.en"]]),
        ("zh", [["num.1.zh"], ["num.2.zh"], ["num.3.zh", "num.3.zh"]]),
        ("both", [["num.1.en", "num.1.zh"], ["num.2.en", "num.2.zh"], ["num.3.en", "num.3.zh", "num.3.en", "num.3.zh"]]),
    ],
)
@both_hosts
def test_counting_counts_each_object_once(server, page, lang, expected):
    _home(page, server)
    page.evaluate(f"localStorage.setItem('toddler.settings.v1', JSON.stringify({{lang: '{lang}'}}))")
    page.goto(server["base"] + "/#/card/num.3")
    _ready(page)
    page.evaluate("window.__plays = []")
    objs = page.locator(".count-obj")
    assert objs.count() == 3
    objs.nth(1).click()
    objs.nth(1).click()                                       # a second tap doesn't count again
    assert page.locator(".count-obj.counted").count() == 1
    objs.nth(0).click()
    objs.nth(2).click()
    assert page.locator(".count-obj.counted").count() == 3
    if "out" in server:
        # The last object says what was counted, "three ducks" / 三隻鴨子: the hosted voices have
        # every phrase. (The self-hosted copy here has no phrase recorded, so it says the number
        # again, as before.)
        langs = ["en", "zh"] if lang == "both" else [lang]
        expected = expected[:-1] + [[f"count.3.{lang_}" for lang_ in langs]]
        default = {"en": "en-jenny", "zh": "zh-hsiaochen"}
        expected = [[f"{default[key.rsplit('.', 1)[1]]}/{key}" for key in count] for count in expected]
    assert page.evaluate("window.__plays") == expected        # running count, then what was counted
    page.locator('[data-act="recount"]').click()              # count again: a fresh frame
    assert page.locator(".count-obj.counted").count() == 0
    page.goto(server["base"] + "/#/card/num.0")
    page.wait_for_selector(".card-number .ten-frame")
    assert page.locator(".count-obj").count() == 0
    assert page.locator('[data-act="recount"]').count() == 0   # nothing to count again


@both_hosts
def test_draw_leaves_ink_and_new_page_clears(server, page):
    _home(page, server)
    page.locator('.tile[data-area="draw"]').click()
    c = page.locator(".draw-stage canvas").bounding_box()
    page.mouse.move(c["x"] + 100, c["y"] + 100)
    page.mouse.down()
    for i in range(20):
        page.mouse.move(c["x"] + 100 + i * 10, c["y"] + 100 + i * 5)
    page.mouse.up()
    assert page.evaluate("window.__draw.strokes.length") == 1
    page.locator('[data-act="new"]').click()
    assert page.evaluate("window.__draw.strokes.length") == 0



# ---------- puzzles (photos kept on the device; generated here, never committed) ----------

_PHOTO = """async ([w, h]) => {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#c98b6b'); grad.addColorStop(1, '#6f8fad');
  g.fillStyle = grad; g.fillRect(0, 0, w, h);
  g.fillStyle = '#7f9f7b'; g.beginPath(); g.arc(w * 0.3, h * 0.4, h * 0.2, 0, 7); g.fill();
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}"""


def _photo(page, w: int = 1600, h: int = 1200) -> bytes:
    import base64
    return base64.b64decode(page.evaluate(_PHOTO, [w, h]))


def _turned(jpeg: bytes) -> bytes:
    """The same JPEG marked EXIF Orientation 6 (shown turned a quarter clockwise), as a camera does."""
    tiff = b"MM\x00\x2a\x00\x00\x00\x08" + b"\x00\x01" + b"\x01\x12\x00\x03\x00\x00\x00\x01\x00\x06\x00\x00" + bytes(4)
    exif = b"Exif\x00\x00" + tiff
    return jpeg[:2] + b"\xff\xe1" + (len(exif) + 2).to_bytes(2, "big") + exif + jpeg[2:]


def _add_photo(page, w: int = 1600, h: int = 1200) -> str:
    """Add a photo straight through photos.js (the parent screen is tested on its own). Its id."""
    return page.evaluate(_PHOTO.replace("return btoa(s);", """
  const m = await import('./js/photos.js');
  await m.loadPhotos();
  await m.addPhotos([new File([blob], 'photo.jpg', {type: 'image/jpeg'})]);
  return m.photoList().at(-1).id;"""), [w, h])


def _open_parent(page):
    box = page.locator(".parent-corner").bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.down()
    page.wait_for_timeout(3300)
    page.mouse.up()
    page.wait_for_selector(".parent")


def _pieces(page) -> list[dict]:
    return page.evaluate("window.__puzzle.pieces()")


def _photo_fills_tray(page) -> dict:
    """Finished: the whole photo has grown (300 ms) to fill the tray, 12 pt in from its nearer edges, centred,
    sharp at that size, and the pieces have given way to it. Returns the photo's box."""
    layer = "document.querySelector('.puzzle-layer')"
    look = page.evaluate(f"(s => [s.transitionProperty, s.transitionDuration, s.transitionTimingFunction])(getComputedStyle({layer}))")
    assert look == ["transform", "0.3s", "ease-out"]          # it grows, smoothly, in 300 ms
    page.wait_for_function(f"""{layer}.getAnimations().length === 0
        && [...document.querySelectorAll('.piece')].every(e => getComputedStyle(e).visibility === 'hidden')""")
    tray = page.locator(".puzzle-stage").bounding_box()
    photo = page.locator(".puzzle-board").bounding_box()
    board = page.evaluate("window.__puzzle.board()")
    assert photo["width"] / photo["height"] == pytest.approx(board["w"] / board["h"], rel=1e-3)   # its shape kept
    gap_x, gap_y = tray["width"] - photo["width"], tray["height"] - photo["height"]
    assert min(gap_x, gap_y) == pytest.approx(24, abs=1) and gap_x > 23 and gap_y > 23
    assert photo["x"] - tray["x"] == pytest.approx(gap_x / 2, abs=1)
    assert photo["y"] - tray["y"] == pytest.approx(gap_y / 2, abs=1)
    pixels = page.evaluate("document.querySelector('.puzzle-board canvas').width / devicePixelRatio")
    assert pixels == pytest.approx(photo["width"], abs=2)
    assert page.evaluate("getComputedStyle(document.querySelector('.puzzle-board canvas')).opacity") == "1"
    # The pieces grew with it, lined up: the corner pieces (flat outer edges) span the photo exactly.
    grid = page.evaluate("window.__puzzle.grid")
    first, last = page.evaluate(f"""['r0c0', 'r{grid["rows"] - 1}c{grid["cols"] - 1}'].map(id => {{
        const r = document.querySelector(`.piece[data-piece="${{id}}"]`).getBoundingClientRect();
        return {{x: r.x, y: r.y, right: r.right, bottom: r.bottom}};
    }})""")
    assert (first["x"], first["y"]) == pytest.approx((photo["x"], photo["y"]), abs=1)
    assert (last["right"], last["bottom"]) == pytest.approx((photo["x"] + photo["width"], photo["y"] + photo["height"]), abs=1)
    return photo


def _centre_of(p: dict) -> tuple[float, float]:
    return p["x"] + p["w"] / 2, p["y"] + p["h"] / 2


def _home_centre(p: dict, dx: float = 0, dy: float = 0) -> tuple[float, float]:
    return p["home"]["x"] + p["w"] / 2 + dx, p["home"]["y"] + p["h"] / 2 + dy


def test_puzzle_photos_are_added_and_removed_in_the_parent_area(server, page):
    _home(page, server)
    assert page.locator(".home .tile").count() == 5          # no photos yet: no puzzle tile
    landscape = _photo(page, 2400, 1800)
    _open_parent(page)
    page.locator('[data-role="file"]').set_input_files([
        {"name": "beach.jpg", "mimeType": "image/jpeg", "buffer": landscape},
        {"name": "IMG_0001.JPG", "mimeType": "image/jpeg", "buffer": _turned(landscape)},
        {"name": "IMG_0002.HEIC", "mimeType": "image/heic", "buffer": b"not a picture at all"},
    ])
    expect(page.locator('[data-role="photo-status"]')).to_have_text("Added 2 photos. 1 couldn't be read.")
    expect(page.locator(".parent .photo-item")).to_have_count(2)
    # Shrunk to a long side of 2048, and the camera's quarter turn applied: it came in upright.
    sizes = page.evaluate("import('./js/photos.js').then(m => m.photoList().map(p => [p.w, p.h]))")
    assert sorted(sizes) == [[1536, 2048], [2048, 1536]]
    page.locator('.seg[data-setting="pieces"] button[data-value="12"]').click()
    assert page.evaluate("JSON.parse(localStorage.getItem('toddler.settings.v1')).pieces") == 12
    page.locator('[data-act="done"]').click()
    expect(page.locator(".home .tile")).to_have_count(6)
    page.locator('.tile[data-area="puzzles"]').click()
    expect(page.locator(".photo-tile")).to_have_count(2)
    page.wait_for_function(
        "[...document.querySelectorAll('.photo-tile')].every(t => t.style.backgroundImage.startsWith('url('))")
    page.locator(".photo-tile").first.click()
    page.wait_for_function("window.__puzzle?.ready()")
    assert page.evaluate("window.__puzzle.grid") == {"cols": 4, "rows": 3}   # 12 pieces of a 4:3 photo
    page.reload()                                             # kept on the device
    page.wait_for_function("window.__puzzle?.ready()")
    first, second = page.evaluate("import('./js/photos.js').then(m => m.photoList().map(p => p.id))")

    page.evaluate("location.hash = '#/'")
    _open_parent(page)
    remove = page.locator(f'.photo-item[data-photo="{first}"] .photo-remove')
    remove.click()                                            # the first tap only asks
    expect(remove).to_have_text("Tap again to remove")
    expect(page.locator(".parent .photo-item")).to_have_count(2)
    remove.click()
    expect(page.locator(".parent .photo-item")).to_have_count(1)
    page.locator('[data-act="done"]').click()
    page.evaluate(f"location.hash = '#/puzzle/{first}'")      # a saved address of a removed photo
    page.wait_for_function("location.hash === '#/photos/0'")
    expect(page.locator(".photo-tile")).to_have_count(1)

    page.evaluate("location.hash = '#/'")
    _open_parent(page)
    last = page.locator(f'.photo-item[data-photo="{second}"] .photo-remove')
    last.click()
    page.evaluate("""() => {
        const done = document.querySelector('[data-act="done"]');
        window.__doneStates = [];
        new MutationObserver(() => window.__doneStates.push(done.disabled)).observe(done, {attributes: true});
    }""")
    last.click()
    expect(page.locator(".parent .photo-item")).to_have_count(0)
    # Done waited while the photo was being removed, so Home can't show a tile for it.
    assert page.evaluate("window.__doneStates") == [True, False]
    page.locator('[data-act="done"]').click()
    expect(page.locator(".home .tile")).to_have_count(5)
    page.evaluate("location.hash = '#/photos/0'")             # nothing to show: Home
    page.wait_for_function("location.hash === '#/' || location.hash === ''")


def test_a_puzzle_is_played_by_touch_to_the_end(server, page):
    page.add_init_script("window.__plays = []; window.__clicks = []")
    _home(page, server)
    photo = _add_photo(page)
    page.evaluate(f"location.hash = '#/puzzle/{photo}'")
    page.wait_for_function("window.__puzzle?.ready()")
    assert page.evaluate("window.__puzzle.grid") == {"cols": 3, "rows": 3}    # 9 by default
    restart = page.locator('[data-act="restart"]')
    expect(restart).to_be_hidden()                            # nothing to start over yet
    hand = _Hand(page)
    start = _pieces(page)
    board = page.evaluate("window.__puzzle.board()")
    assert not any(p["placed"] for p in start)

    # A drop on the board but far from its place stays exactly where it was dropped: no bounce.
    a = start[0]
    far = (board["x"] + board["w"] - a["w"] / 2 - 4, board["y"] + board["h"] - a["h"] / 2 - 4)
    if a["home"]["x"] > board["x"] + board["w"] / 3:
        far = (board["x"] + a["w"] / 2 + 4, far[1])
    piece_box = lambda: page.locator(f'.piece[data-piece="{a["id"]}"]').bounding_box()   # noqa: E731
    was = piece_box()
    hand.drag([(_centre_of(a), far)])
    moved = _pieces(page)[0]
    assert not moved["placed"]
    assert moved["x"] == pytest.approx(a["x"] + far[0] - _centre_of(a)[0], abs=1)
    assert moved["y"] == pytest.approx(a["y"] + far[1] - _centre_of(a)[1], abs=1)
    now_box = piece_box()                                     # and what's drawn moved with it
    assert now_box["x"] - was["x"] == pytest.approx(moved["x"] - a["x"], abs=1)
    assert now_box["y"] - was["y"] == pytest.approx(moved["y"] - a["y"], abs=1)
    # The piece shows the photo: its middle is opaque and the photo's colour, not the paper.
    r, g, b, alpha = page.evaluate(f"""() => {{
        const c = document.querySelector('.piece[data-piece="{a["id"]}"] canvas');
        return [...c.getContext('2d').getImageData(c.width / 2, c.height / 2, 1, 1).data];
    }}""")
    assert alpha == 255 and not (r > 230 and g > 225 and b > 215), (r, g, b)

    # A tap, with no drag, moves nothing and clicks nothing, even on a piece right beside its place
    # (put there by a drag the system cancelled, which doesn't snap).
    e = start[4]
    beside = _home_centre(e, 10, 6)
    hand.fingers("touchStart", [_centre_of(e)])
    hand.fingers("touchMove", [beside])
    page.wait_for_function(f"Math.abs(window.__puzzle.pieces()[4].x - {e['home']['x'] + 10}) < 1")
    hand.cdp.send("Input.dispatchTouchEvent", {"type": "touchCancel", "touchPoints": []})
    page.wait_for_timeout(100)
    near = _pieces(page)[4]
    assert not near["placed"] and near["x"] == pytest.approx(e["home"]["x"] + 10, abs=1)
    hand.fingers("touchStart", [beside])
    hand.fingers("touchMove", [(beside[0] + 3, beside[1] - 3)])   # a wobble, under the 8 px slop
    hand.fingers("touchEnd", [])
    page.wait_for_timeout(300)
    after = _pieces(page)[4]
    assert not after["placed"] and (after["x"], after["y"]) == (near["x"], near["y"])
    assert page.evaluate("window.__clicks") == []

    # Dragged up into the buttons, a piece stops whole at the tray's edge while still held, then
    # follows the finger back down.
    d = start[3]
    tray = page.locator(".puzzle-stage").bounding_box()
    d_box = lambda: page.locator(f'.piece[data-piece="{d["id"]}"]').bounding_box()   # noqa: E731
    x0, y0 = _centre_of(d)
    hand.fingers("touchStart", [(x0, y0)])
    for y in (y0 - 100, tray["y"] + 20, tray["y"] - 40, 5):
        hand.fingers("touchMove", [(x0, y)])
    # Touch moves arrive with animation frames: wait for the last one to be handled.
    page.wait_for_function(f"Math.abs(document.querySelector('.piece[data-piece=\"{d['id']}\"]').getBoundingClientRect().y - {tray['y']}) < 1")
    held = d_box()
    assert tray["x"] - 1 <= held["x"] and held["x"] + held["width"] <= tray["x"] + tray["width"] + 1
    hand.fingers("touchMove", [(x0, y0 - 10)])                 # back: under the finger as it was picked up
    page.wait_for_function(f"Math.abs(window.__puzzle.pieces()[3].y - {d['y'] - 10}) < 1")
    assert _pieces(page)[3]["x"] == pytest.approx(d["x"], abs=1)
    hand.fingers("touchEnd", [])

    # Two fingers, two pieces at once, each dropped a little off its place: both go in.
    b, c = start[1], start[2]
    hand.drag([(_centre_of(b), _home_centre(b, 12, -9)), (_centre_of(c), _home_centre(c, -10, 8))])
    page.wait_for_function("window.__clicks.length >= 2")    # each click lands 200 ms after its drop
    page.wait_for_timeout(100)
    now = _pieces(page)
    assert now[1]["placed"] and now[2]["placed"]
    assert len(page.evaluate("window.__clicks")) == 2         # one light click for each, none for the misses
    assert now[1]["x"] == pytest.approx(b["home"]["x"], abs=0.5) and now[2]["y"] == pytest.approx(c["home"]["y"], abs=0.5)
    expect(restart).to_be_visible()                           # once a piece is in

    # Rotation mid-puzzle: placed pieces stay placed; loose ones go around the board, not on it.
    wide = page.evaluate("window.__puzzle.board()")
    page.set_viewport_size(PORTRAIT)
    page.wait_for_function(f"(b => b.x !== {wide['x']} || b.y !== {wide['y']} || b.w !== {wide['w']})(window.__puzzle.board())")
    # (laid out again: under load that can take longer than a fixed wait)
    board = page.evaluate("window.__puzzle.board()")
    for p in _pieces(page):
        if p["placed"]:
            assert (p["x"], p["y"]) == (pytest.approx(p["home"]["x"], abs=0.5), pytest.approx(p["home"]["y"], abs=0.5))
        else:
            off = (p["x"] + p["w"] <= board["x"] + 0.5 or p["x"] >= board["x"] + board["w"] - 0.5
                   or p["y"] + p["h"] <= board["y"] + 0.5 or p["y"] >= board["y"] + board["h"] - 0.5)
            assert off, p
    assert sum(p["placed"] for p in _pieces(page)) == 2

    page.evaluate("""
        document.querySelector('.puzzle-layer').addEventListener('transitionrun', (e) => { window.__grew = e.propertyName; })""")
    for pid in [p["id"] for p in _pieces(page) if not p["placed"]]:
        p = next(q for q in _pieces(page) if q["id"] == pid)     # where it is now
        hand.drag([(_centre_of(p), _home_centre(p, 6, 5))])
    assert page.evaluate("window.__puzzle.done()")
    assert page.locator(".puzzle.done").count() == 1
    # The finished photo is whole: the board under the pieces shows it fully, seams gone (300 ms fades).
    page.wait_for_function("""getComputedStyle(document.querySelector('.puzzle-board canvas')).opacity === '1'
        && getComputedStyle(document.querySelector('.piece svg')).opacity === '0'""")
    assert page.evaluate("window.__grew") == "transform"     # it grew: a transition, not a jump
    assert page.evaluate("window.__plays") == []              # no sound anywhere in a puzzle
    _photo_fills_tray(page)
    expect(page.locator('.puzzle [data-act="home"]')).to_be_visible()
    expect(restart).to_be_visible()

    # Start over: everything back around the board, in a new arrangement.
    restart.click()
    page.wait_for_function("!document.querySelector('.puzzle.done') && !window.__puzzle.pieces().some(p => p.placed)")
    page.wait_for_timeout(200)                                # the fade back in
    again = _pieces(page)
    assert not any(p["placed"] for p in again) and page.locator(".puzzle.done").count() == 0
    expect(restart).to_be_hidden()
    frame, board = page.locator(".puzzle-board").bounding_box(), page.evaluate("window.__puzzle.board()")
    assert (frame["x"], frame["y"], frame["width"]) == pytest.approx((board["x"], board["y"], board["w"]), abs=0.5)
    assert set(page.evaluate("[...document.querySelectorAll('.piece')].map(e => getComputedStyle(e).visibility)")) == {"visible"}
    page.set_viewport_size(LANDSCAPE)
    page.wait_for_timeout(300)
    page.evaluate(f"location.hash = '#/photos/0'")
    page.evaluate(f"location.hash = '#/puzzle/{photo}'")      # a new visit: another arrangement
    page.wait_for_function("window.__puzzle?.ready()")
    assert [(p["x"], p["y"]) for p in _pieces(page)] != [(p["x"], p["y"]) for p in start]


@pytest.mark.parametrize("stall", ["open", "read"])
def test_photo_storage_that_never_answers_breaks_nothing(server, page, stall):
    # WebKit's IndexedDB has been known to hang, opening or reading: launch goes on without photos.
    page.add_init_script("indexedDB.open = () => ({})" if stall == "open"
                         else "IDBObjectStore.prototype.getAll = function () { return {}; }")
    _home(page, server)
    assert page.locator(".home .tile").count() == 5
    page.evaluate("location.hash = '#/photos/0'")
    page.wait_for_function("location.hash === '#/' || location.hash === ''")
    _open_parent(page)
    expect(page.locator('[data-role="photo-status"]')).to_contain_text("can't reach its storage", timeout=10000)



def test_a_stalled_removal_lets_go_of_done(server, page):
    """Done waits while a photo is removed, but storage that never answers doesn't trap the parent."""
    _home(page, server)
    _add_photo(page)
    page.evaluate("location.hash = '#/'")
    _open_parent(page)
    expect(page.locator(".parent .photo-item")).to_have_count(1)
    page.evaluate("""() => {
        const store = {delete: () => ({}), put: () => ({}), get: () => ({}), getAll: () => ({}), count: () => ({})};
        IDBDatabase.prototype.transaction = function () { return {objectStore: () => store, abort() {}}; };
    }""")
    remove = page.locator(".photo-remove")
    remove.click()
    remove.click()
    done = page.locator('[data-act="done"]')
    last_one = page.locator('[data-act="lastone"]')             # the other way out waits too
    expect(done).to_be_disabled()
    expect(last_one).to_be_disabled()
    expect(done).to_be_enabled(timeout=20000)                 # each try is abandoned after 4 s
    expect(last_one).to_be_enabled()
    expect(page.locator('[data-role="photo-status"]')).to_contain_text("couldn't be removed")


def _screen_is(page, name):
    page.wait_for_function("n => document.querySelector('#app').dataset.screen === n", arg=name)


def _set_last_one(page):
    """From Home: the parent hold, then Last one, which goes straight back to Home."""
    _open_parent(page)
    page.locator('[data-act="lastone"]').click()
    _screen_is(page, "home")
    expect(page.locator(".release-tag")).to_contain_text("last one")


def test_last_one_ends_on_a_moon_and_a_goodnight_screen(server, page):
    _home(page, server)
    _set_last_one(page)
    page.reload()                                             # an update takes over on Home by reloading
    _ready(page)
    _screen_is(page, "home")
    expect(page.locator(".release-tag")).to_contain_text("last one")
    assert page.locator(".tile[data-area]").count() >= 5      # Home as usual: he picks his last one
    _open_trace(page)                                         # Shapes (his pick), a card, its trace
    moon = page.locator('[data-act="home"]')
    expect(moon).to_have_attribute("aria-label", "Goodnight")
    expect(moon).to_have_class(re.compile(r"\bmoon\b"))
    expect(page.locator('[data-act="back"]')).to_be_visible()     # until it's finished, nothing else changes
    expect(page.locator('[data-act="restart"]')).to_be_visible()
    _trace(page)
    assert page.evaluate("window.__trace.tracer.complete")
    expect(page.locator(".trace.last-done")).to_have_count(1)
    expect(page.locator('[data-act="back"]')).not_to_be_visible()  # finished: only the moon is left
    expect(page.locator('[data-act="restart"]')).not_to_be_visible()
    expect(moon).to_be_visible()
    moon.click()
    _screen_is(page, "goodnight")
    assert page.evaluate("location.hash") == "#/"
    assert page.locator(CHILD_TARGETS).count() == 0          # nothing for him to tap
    expect(page.locator(".goodnight .parent-corner")).to_have_count(1)
    # Nothing he can reach leaves it: a reload, another address, the parent address without the hold,
    # a tap on the gear.
    page.reload()
    _ready(page)
    _screen_is(page, "goodnight")
    for h in ["#/draw", "#/area/letters/0", "#/parent"]:
        page.evaluate(f"location.hash = '{h}'")
        page.wait_for_function("location.hash === '#/' && document.querySelector('#app').dataset.screen === 'goodnight'")
    page.locator(".parent-corner").click()
    page.wait_for_timeout(300)
    _screen_is(page, "goodnight")
    # The parent hold ends it; Home and its buttons are as before.
    _open_parent(page)
    assert page.evaluate("sessionStorage.getItem('toddler.lastone.v1')") is None
    page.locator('[data-act="done"]').click()
    _screen_is(page, "home")
    expect(page.locator(".release-tag")).not_to_contain_text("last one")
    _open_trace(page)
    expect(page.locator('[data-act="home"]')).to_have_attribute("aria-label", "Home")
    _trace(page)
    expect(page.locator(".trace.last-done")).to_have_count(0)
    expect(page.locator('[data-act="restart"]')).to_be_visible()


def test_last_one_starts_only_at_a_home_tile_and_ends_only_at_the_moon(server, page):
    _home(page, server)
    _set_last_one(page)
    # An address that isn't a Home tile (history, a saved link) doesn't start it...
    page.evaluate("location.hash = '#/draw'")
    _screen_is(page, "draw")
    expect(page.locator('[data-act="home"]')).to_have_attribute("aria-label", "Home")
    page.locator('[data-act="home"]').click()
    _screen_is(page, "home")
    page.locator('.tile[data-area="draw"]').click()            # ...his tap on a tile does
    _screen_is(page, "draw")
    expect(page.locator('[data-act="home"]')).to_have_attribute("aria-label", "Goodnight")
    # Reaching Home some other way doesn't end it: only the moon does.
    page.evaluate("location.hash = '#/'")
    _screen_is(page, "home")
    page.locator('.tile[data-area="letters"]').click()
    _screen_is(page, "area")
    page.locator('[data-act="home"]').click()
    _screen_is(page, "goodnight")


def test_a_resting_hand_neither_starts_nor_ends_last_one(server, page):
    _home(page, server)
    _set_last_one(page)
    hand = _Hand(page)
    state = "sessionStorage.getItem('toddler.lastone.v1')"
    tile = _centre(page, '.tile[data-area="draw"]')
    hand.hover(tile[0] + 300, tile[1])                         # the Pencil hovering nearby (on screen)
    hand.tap(*tile)                                            # a hand on the tile: nothing
    page.wait_for_timeout(300)
    assert page.evaluate(state) == "armed"
    _screen_is(page, "home")
    page.wait_for_timeout(1600)                                # the Pencil was put down: a finger works
    hand.tap(*tile)
    _screen_is(page, "draw")
    assert page.evaluate(state) == "out"
    moon = _centre(page, '[data-act="home"]')
    hand.hover(moon[0] + 300, moon[1] + 300)
    hand.tap(*moon)                                            # a hand on the moon: nothing
    page.wait_for_timeout(300)
    assert page.evaluate(state) == "out"
    _screen_is(page, "draw")
    page.wait_for_timeout(1600)
    hand.tap(*moon)
    _screen_is(page, "goodnight")
    assert page.evaluate(state) == "asleep"


def test_last_one_after_a_puzzle_leaves_only_the_moon(server, page):
    _home(page, server)
    photo = _add_photo(page)
    page.evaluate("localStorage.setItem('toddler.settings.v1', JSON.stringify({pieces: 4}))")
    page.evaluate("location.hash = '#/area/letters/0'")         # Home again, with the Puzzles tile
    page.evaluate("location.hash = '#/'")
    _screen_is(page, "home")
    _set_last_one(page)
    page.locator('.tile[data-area="puzzles"]').click()
    page.locator(f'.photo-tile[data-photo="{photo}"]').click()
    page.wait_for_function("window.__puzzle?.ready()")
    expect(page.locator('[data-act="home"]')).to_have_attribute("aria-label", "Goodnight")
    hand = _Hand(page)
    for i in range(4):
        p = _pieces(page)[i]
        _drag_exposed(page, hand, p, p["home"]["x"], p["home"]["y"])
    assert page.evaluate("window.__puzzle.done()")
    expect(page.locator(".puzzle.last-done")).to_have_count(1)
    expect(page.locator('[data-act="back"]')).not_to_be_visible()
    expect(page.locator('[data-act="restart"]')).not_to_be_visible()
    _photo_fills_tray(page)                                     # the finished photo stays to look at
    page.locator('[data-act="home"]').click()
    _screen_is(page, "goodnight")


def _last_one(page):
    return page.evaluate("sessionStorage.getItem('toddler.lastone.v1')")


def _is_moon(page, moon=True):
    expect(page.locator('[data-act="home"]')).to_have_attribute("aria-label", "Goodnight" if moon else "Home")


def _open_puzzle(page, server, pieces: int = 4) -> str:
    """A puzzle opened from Home by his taps, no Last one set."""
    _home(page, server)
    photo = _add_photo(page)
    page.evaluate(f"localStorage.setItem('toddler.settings.v1', JSON.stringify({{pieces: {pieces}}}))")
    page.evaluate("location.hash = '#/area/letters/0'")         # Home again, with the Puzzles tile
    page.evaluate("location.hash = '#/'")
    _screen_is(page, "home")
    page.locator('.tile[data-area="puzzles"]').click()
    page.locator(f'.photo-tile[data-photo="{photo}"]').click()
    page.wait_for_function("window.__puzzle?.ready()")
    return photo


def _place_piece(page, hand, i):
    p = _pieces(page)[i]
    _drag_exposed(page, hand, p, p["home"]["x"], p["home"]["y"])


# The hold on Home, without its three seconds.
_SHORT_HOLD = """(() => { const real = window.setTimeout;
    window.setTimeout = (f, ms, ...rest) => real(f, ms === 3000 ? 30 : ms, ...rest); })()"""


def test_holding_home_mid_puzzle_makes_it_the_last_one_and_he_finishes_it(server, page):
    _open_puzzle(page, server)
    hand = _Hand(page)
    _place_piece(page, hand, 0)
    home = _centre(page, '[data-act="home"]')
    before = _pieces(page)
    hand.touch("touchStart", *home)
    page.wait_for_timeout(2500)
    _is_moon(page, False)                                       # not before the three seconds
    page.wait_for_function("document.querySelector('.round.moon')")
    assert _last_one(page) == "out"
    hand.touch("touchEnd")
    page.wait_for_timeout(400)
    _screen_is(page, "puzzle")                                  # his puzzle, just as it was
    assert _last_one(page) == "out" and _pieces(page) == before
    expect(page.locator('[data-act="back"]')).to_be_visible()
    # Safari can bring the page back from its back-forward cache: still the same puzzle, not a new deal.
    page.evaluate("window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted: true}))")
    assert _pieces(page) == before
    for i in range(1, 4):
        _place_piece(page, hand, i)
    assert page.evaluate("window.__puzzle.done()")
    expect(page.locator(".puzzle.last-done")).to_have_count(1)  # finished: only the moon is left
    expect(page.locator('[data-act="back"]')).not_to_be_visible()
    expect(page.locator('[data-act="restart"]')).not_to_be_visible()
    page.locator('[data-act="home"]').click()
    _screen_is(page, "goodnight")
    assert _last_one(page) == "asleep"


def test_a_hold_on_home_that_falls_short_or_slides_off_loses_nothing(server, page):
    """A parent who lets go early mustn't throw away what he was in the middle of. A mouse's lift always makes a
    click, so it stands for an iPad that makes one after a long press."""
    _open_puzzle(page, server)
    before = _pieces(page)
    x, y = _centre(page, '[data-act="home"]')
    page.mouse.move(x, y)
    page.mouse.down()
    page.wait_for_timeout(2300)
    page.mouse.up()                                             # short of the three seconds: nothing
    page.wait_for_timeout(300)
    _screen_is(page, "puzzle")
    page.mouse.down()
    page.mouse.move(x + 200, y + 10, steps=4)                   # off the button, and back
    page.mouse.move(x, y, steps=4)
    page.wait_for_timeout(3300)
    page.mouse.up()
    page.wait_for_timeout(300)
    _screen_is(page, "puzzle")
    _is_moon(page, False)
    assert _last_one(page) is None and _pieces(page) == before
    page.mouse.down()                                           # an unhurried tap still goes Home
    page.wait_for_timeout(700)
    page.mouse.up()
    _screen_is(page, "home")
    assert _last_one(page) is None


@static_host
def test_every_screen_with_a_home_button_can_be_made_the_last_one(server, page):
    page.add_init_script(_SPEECH)
    page.add_init_script(_SHORT_HOLD)
    _home(page, server)
    photo = _add_photo(page)
    page.evaluate("""async () => {
        localStorage.setItem('toddler.settings.v1', JSON.stringify({name: 'Kiki', find: 2}));
        const m = await import('./js/words.js');
        await m.addWord('Bo');
    }""")
    screens = ["area/letters/0", "area/hanzi/0", "card/letter.a", "card/num.14", "trace/letter.a", "quiz/letter.b", "play",
               "play/dots", "play/bowl", "play/pond", "play/compare", "play/bus", "match", "match/hear-pic", "match/char-pic",
               "match/hear-char", "draw", "photos/0", f"puzzle/{photo}", "words", "make/name", "find"]
    for screen in screens:
        page.evaluate("sessionStorage.clear()")
        page.evaluate("h => { location.hash = h; }", f"#/{screen}")
        page.wait_for_function("h => document.querySelector('#app').dataset.screen === h.split('/')[0]", arg=screen)
        _is_moon(page, False)                                   # one Home button, and it's the house
        # Near its edge, off the icon: the hold redraws the icon, and only a click on what's still there arrives.
        b = page.locator('[data-act="home"]').bounding_box()
        page.mouse.move(b["x"] + 8, b["y"] + b["height"] / 2)
        page.mouse.down()
        page.wait_for_function("document.querySelector('.round.moon')")
        page.mouse.up()                                         # the lift's click isn't a tap on the moon
        page.wait_for_timeout(50)
        assert _last_one(page) == "out", screen
        assert page.evaluate("location.hash") == f"#/{screen}"
        _is_moon(page)
        page.mouse.down()                                       # the next one is
        page.mouse.up()
        _screen_is(page, "goodnight")
        assert _last_one(page) == "asleep", screen


def test_a_finished_puzzle_made_the_last_one_leaves_him_one_more(server, page):
    page.add_init_script(_SHORT_HOLD)
    _open_puzzle(page, server)
    hand = _Hand(page)
    for i in range(4):
        _place_piece(page, hand, i)
    assert page.evaluate("window.__puzzle.done()")
    home = _centre(page, '[data-act="home"]')
    hand.touch("touchStart", *home)
    page.wait_for_function("document.querySelector('.round.moon')")
    hand.touch("touchEnd")
    for viewport in (LANDSCAPE, PORTRAIT, LANDSCAPE):           # turning the iPad doesn't finish it again
        page.set_viewport_size(viewport)
        page.wait_for_timeout(300)
        expect(page.locator('[data-act="back"]')).to_be_visible()
        expect(page.locator('[data-act="restart"]')).to_be_visible()
    hand.tap(*_centre(page, '[data-act="restart"]'))
    page.wait_for_function("!window.__puzzle.done()")
    page.wait_for_timeout(500)
    for i in range(4):
        _place_piece(page, hand, i)
    expect(page.locator(".puzzle.last-done")).to_have_count(1)
    _is_moon(page)


@pytest.mark.parametrize("pencil_first", [True, False])
def test_a_parent_can_hold_home_while_he_draws_with_the_pencil(server, page, pencil_first):
    """Every touch counts as a resting hand while the Pencil is in use (pen.js), a parent's finger included."""
    page.goto(server["base"] + "/#/draw")
    _ready(page)
    c = page.locator(".draw-stage canvas").bounding_box()
    home = _centre(page, '[data-act="home"]')
    hand = _Hand(page)
    if not pencil_first:
        hand.touch("touchStart", *home)
    hand.pen("mousePressed", c["x"] + 100, c["y"] + 100)
    if pencil_first:
        hand.touch("touchStart", *home)
    for i in range(1, 40):
        hand.pen("mouseMoved", c["x"] + 100 + i * 10, c["y"] + 100 + (i % 2) * 20)
        page.wait_for_timeout(90)
    page.wait_for_function("document.querySelector('.round.moon')")
    hand.touch("touchEnd")
    hand.pen("mouseReleased", c["x"] + 500, c["y"] + 100)
    page.wait_for_timeout(300)
    _screen_is(page, "draw")
    assert _last_one(page) == "out"
    assert page.evaluate("window.__draw.strokes.map((s) => s.pts.length > 30)") == [True]   # his line, whole


@static_host
def test_the_bus_can_be_waved_at_while_a_parent_holds_home(server, page):
    page.add_init_script("window.__plays = []")
    _home(page, server)
    page.evaluate("localStorage.setItem('toddler.settings.v1', JSON.stringify({lang: 'en'}))")
    page.evaluate("location.hash = '#/play/bus'")
    page.wait_for_selector(".bus-lane .bus-vehicle")
    hand, home, wave = _Hand(page), _centre(page, '[data-act="home"]'), _centre(page, ".bus-wave")
    hand.fingers("touchStart", [(700, 60)])                     # a finger resting elsewhere: one at a time, as before
    hand.fingers("touchStart", [(700, 60), wave])
    hand.fingers("touchEnd", [])
    assert page.evaluate("window.__plays") == []
    hand.fingers("touchStart", [home])
    hand.fingers("touchStart", [home, wave])
    page.wait_for_function("window.__plays.length === 1")       # his wave, under the parent's hold
    page.wait_for_function("document.querySelector('.round.moon')")
    hand.fingers("touchEnd", [])
    page.wait_for_timeout(300)
    _screen_is(page, "play")
    assert _last_one(page) == "out"


def test_free_puzzle_pieces_join_each_other_and_move_together(server, page):
    page.add_init_script("window.__plays = []; window.__clicks = []")
    _home(page, server)
    photo = _add_photo(page)
    _open_parent(page)
    page.locator('.seg[data-setting="join"] button[data-value="free"]').click()
    page.locator('[data-act="done"]').click()
    page.evaluate(f"location.hash = '#/puzzle/{photo}'")
    page.wait_for_function("window.__puzzle?.ready()")
    assert page.evaluate("window.__puzzle.free")
    assert page.evaluate("getComputedStyle(document.querySelector('.puzzle-board')).visibility") == "hidden"
    restart = page.locator('[data-act="restart"]')
    expect(restart).to_be_hidden()
    hand = _Hand(page)
    # r0c0 to the middle first (it stays wherever it's put: no frame), so its neighbour has room.
    first = next(p for p in _pieces(page) if p["id"] == "r0c0")
    hand.drag([(_centre_of(first), _home_centre(first, 20, 30))])
    page.wait_for_function(f"Math.abs(window.__puzzle.pieces()[0].x - {first['home']['x'] + 20}) < 1", timeout=3000)
    assert page.evaluate("window.__clicks") == []             # nothing to join yet: no click
    pieces = {p["id"]: p for p in _pieces(page)}
    a, b = pieces["r0c0"], pieces["r0c1"]                    # neighbours: b belongs right of a
    # Dropped a little off where it belongs next to a (wherever a is): it glides over and joins.
    target = (a["x"] + (b["home"]["x"] - a["home"]["x"]) + b["w"] / 2 + 14,
              a["y"] + (b["home"]["y"] - a["home"]["y"]) + b["h"] / 2 - 10)
    hand.drag([(_centre_of(b), target)])
    page.wait_for_timeout(300)
    now = {p["id"]: p for p in _pieces(page)}
    assert now["r0c0"]["group"] == now["r0c1"]["group"]
    assert now["r0c1"]["x"] - now["r0c0"]["x"] == pytest.approx(b["home"]["x"] - a["home"]["x"], abs=0.5)
    assert now["r0c1"]["y"] - now["r0c0"]["y"] == pytest.approx(b["home"]["y"] - a["home"]["y"], abs=0.5)
    assert now["r0c0"]["x"] == pytest.approx(a["x"], abs=0.5)  # a stayed; b came to it
    assert len(page.evaluate("window.__clicks")) == 1
    expect(restart).to_be_visible()
    # Dragging either one moves both, on screen, while the finger is still down.
    a2 = now["r0c0"]
    box = lambda pid: page.locator(f'.piece[data-piece="{pid}"]').bounding_box()   # noqa: E731
    was = {pid: box(pid) for pid in ("r0c0", "r0c1")}
    x0, y0 = _centre_of(a2)
    hand.fingers("touchStart", [(x0, y0)])
    for k in range(1, 6):
        hand.fingers("touchMove", [(x0 + 6 * k, y0 + 4 * k)])
    page.wait_for_function(f"Math.abs(document.querySelector('.piece[data-piece=\"r0c1\"]').getBoundingClientRect().x - {was['r0c1']['x'] + 30}) < 1")
    for pid in ("r0c0", "r0c1"):
        assert box(pid)["x"] - was[pid]["x"] == pytest.approx(30, abs=1)
        assert box(pid)["y"] - was[pid]["y"] == pytest.approx(20, abs=1)
    hand.fingers("touchEnd", [])
    clicks = len(page.evaluate("window.__clicks"))
    # Everything to where it belongs, off the frame's spot: each joins what's there; the photo is whole.
    for p in _pieces(page):
        cur = next(q for q in _pieces(page) if q["id"] == p["id"])
        hand.drag([(_centre_of(cur), _home_centre(cur, 25, 15))])
        page.wait_for_timeout(250)
    page.wait_for_function("window.__puzzle.done()")
    assert len({p["group"] for p in _pieces(page)}) == 1
    assert len(page.evaluate("window.__clicks")) > clicks
    assert page.evaluate("getComputedStyle(document.querySelector('.puzzle-board')).visibility") == "visible"
    page.wait_for_function("getComputedStyle(document.querySelector('.puzzle-board canvas')).opacity === '1'")

    wide = _photo_fills_tray(page)["width"]
    vp = page.viewport_size
    was = page.evaluate("window.__puzzle.board()")
    page.set_viewport_size({"width": vp["height"], "height": vp["width"]})   # rotated after it's done
    page.wait_for_function(f"window.__puzzle.board().w !== {was['w']}")     # laid out again
    assert _photo_fills_tray(page)["width"] != pytest.approx(wide, abs=2)   # a new size, still filling the tray
    assert page.evaluate("window.__plays") == []               # clicks only: no voice
    first = _pieces(page)[0]
    hand.drag([(_centre_of(first), (_centre_of(first)[0] + 80, _centre_of(first)[1]))])
    assert _pieces(page)[0]["x"] == pytest.approx(first["x"], abs=0.5)   # finished: it stays


def _turned_puzzle(page, server, *, free=False, parent=False, last_one=False):
    page.add_init_script("window.__clicks = []; window.__plays = []")
    _home(page, server)
    photo = _add_photo(page)
    if parent:
        _open_parent(page)
        row = page.locator('[data-setting="turn"]')
        expect(row.get_by_text("Off", exact=True)).to_have_attribute("aria-pressed", "true")
        row.get_by_text("On", exact=True).click()
        expect(row.get_by_text("On", exact=True)).to_have_attribute("aria-pressed", "true")
        page.locator('[data-setting="pieces"] [data-value="4"]').click()
        page.locator('[data-act="done"]').click()
    else:
        page.evaluate("s => localStorage.setItem('toddler.settings.v1', JSON.stringify(s))",
                      {"turn": "on", "pieces": 4, "join": "free" if free else "frame"})
    if last_one:                                              # he picked this puzzle on Last one
        page.evaluate("sessionStorage.setItem('toddler.lastone.v1', 'out')")
    page.evaluate(f"location.hash = '#/puzzle/{photo}'")
    page.wait_for_function("window.__puzzle?.ready()")
    return _Hand(page)


def _turn_to(page, hand, i, turn=0):
    p = _pieces(page)[i]
    for _ in range((turn - p["turn"]) % 4):
        hand.tap(*_centre_of(p))
        after = _pieces(page)[i]
        assert after["angle"] == p["angle"] + 90
        assert after["turn"] == (p["turn"] + 1) % 4
        p = after
    wrap = page.locator(f'.piece[data-piece="{p["id"]}"]')
    page.wait_for_function("""([id, turn]) => {
        const m = new DOMMatrixReadOnly(getComputedStyle(document.querySelector('[data-piece="' + id + '"]')).transform);
        return Math.abs(m.a - [1,0,-1,0][turn]) < 0.00001 && Math.abs(m.b - [0,1,0,-1][turn]) < 0.00001;
    }""", arg=[p["id"], turn])
    assert f'rotate({p["angle"]}deg)' in wrap.evaluate("e => e.style.transform")


def test_turned_puzzle_solved_in_the_frame(server, page):
    hand = _turned_puzzle(page, server, parent=True)
    pieces = _pieces(page)
    i = next(i for i, p in enumerate(pieces) if p["turn"])
    assert any(p["turn"] == 0 for p in pieces)
    hand.drag([(_centre_of(pieces[i]), _home_centre(pieces[i]))])
    near = _pieces(page)[i]
    assert _centre_of(near) == pytest.approx(_home_centre(near), abs=1)
    assert not near["placed"]
    _turn_to(page, hand, i)
    assert not _pieces(page)[i]["placed"]
    expect(page.locator('[data-act="restart"]')).to_be_hidden()
    assert page.evaluate("window.__clicks") == []
    for j in [i, *(k for k in range(len(pieces)) if k != i)]:
        _turn_to(page, hand, j)
        p = _pieces(page)[j]
        hand.drag([(_centre_of(p), _home_centre(p, 18, 4))])
        assert _pieces(page)[j]["placed"]
    page.wait_for_function("window.__clicks.length === 4")
    assert page.evaluate("window.__puzzle.done() && window.__plays.length === 0")


def test_turned_puzzle_rejects_non_taps_other_fingers_and_palms(server, page):
    hand = _turned_puzzle(page, server)
    p = _pieces(page)[0]
    x, y = _centre_of(p)
    hand.touch("touchStart", x, y)
    page.wait_for_timeout(530)
    hand.touch("touchEnd")
    hand.touch("touchStart", x, y)
    hand.touch("touchMove", x + 21, y)
    page.wait_for_function("x => Math.abs(window.__puzzle.pieces()[0].x - x) > 8", arg=p["x"])
    hand.touch("touchMove", x, y)
    hand.touch("touchEnd")
    assert _pieces(page)[0]["angle"] == p["angle"]

    # A held piece belongs to just one finger. Two quick contacts produce a single turn.
    hand.fingers("touchStart", [(x, y)])
    hand.fingers("touchStart", [(x, y), (x + 3, y + 2)])
    hand.fingers("touchEnd", [])
    assert _pieces(page)[0]["angle"] == p["angle"] + 90
    page.wait_for_timeout(250)
    p = _pieces(page)[0]
    x, y = _centre_of(p)
    hand.touch("touchStart", x, y)
    hand.cdp.send("Input.dispatchTouchEvent", {"type": "touchCancel", "touchPoints": []})
    assert _pieces(page)[0]["angle"] == p["angle"]

    # Release a real capture and deliver a small move before lifting.
    page.evaluate("document.querySelector('.puzzle-stage').addEventListener('pointerdown', e => window.__pid = e.pointerId, {once:true})")
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + 2, y)
    page.evaluate("document.querySelector('.puzzle-stage').releasePointerCapture(window.__pid)")
    page.mouse.move(x + 3, y)
    expect(page.locator(".piece.held")).to_have_count(0)
    page.mouse.up()
    assert _pieces(page)[0]["angle"] == p["angle"]

    hand.touch("touchStart", x, y)
    hand.touch("touchMove", x + 24, y)
    page.wait_for_function("x => Math.abs(window.__puzzle.pieces()[0].x - x) > 8", arg=p["x"])
    board = page.evaluate("window.__puzzle.board()")
    pen = board["x"] + board["w"] / 2, board["y"] + board["h"] / 2
    hand.pen("mousePressed", *pen)
    hand.touch("touchEnd")
    hand.pen("mouseReleased", *pen)
    after = _pieces(page)[0]
    assert _centre_of(after) == pytest.approx((x, y), abs=1)
    assert after["angle"] == p["angle"]
    assert page.evaluate("window.__clicks") == []


def _freeze_puzzle_motion(page, selector):
    # Sample the real CSS transition at a reproducible instant. The paused page clock
    # keeps the app's 250 ms class-cleanup timer from racing the next browser input.
    page.evaluate("""selector => document.querySelector('.puzzle-stage').addEventListener('pointerup', () => {
        const e = document.querySelector(selector);
        const animation = e.getAnimations().find(a => a.transitionProperty === 'transform');
        animation.pause();
        animation.currentTime = 68;  // close to 45 degrees on the 200 ms ease-out turn
    }, { once: true })""", selector)


def test_turned_puzzle_quick_second_tap_and_a_drag_by_a_moving_knob(server, page):
    page.clock.install(time="2026-01-01T00:00:00Z")
    _turned_puzzle(page, server)
    # Find an outermost knob sample on the actual SVG cut, in its own board coordinates.
    i, point = page.evaluate("""() => {
        const board = __puzzle.board(), pieces = __puzzle.pieces();
        let best = -Infinity, found;
        for (const [i, path] of [...document.querySelectorAll('.piece path')].entries()) {
            const p = pieces[i], hx = p.home.x - board.x, hy = p.home.y - board.y;
            const length = path.getTotalLength();
            for (let k = 0; k < 360; ++k) {
                const v = path.getPointAtLength(length * k / 360);
                const x = v.x * board.h - hx, y = v.y * board.h - hy;
                const outside = Math.max(-x, x - p.w, -y, y - p.h);
                if (outside > best) { best = outside; found = [i, [v.x, v.y]]; }
            }
        }
        if (best < 16) throw Error('expected a knob beyond the body');
        return found;
    }""")
    p = _pieces(page)[i]
    board = page.evaluate("window.__puzzle.board()")
    centre = board["x"] + board["w"] / 2, board["y"] + board["h"] / 2
    page.mouse.move(*_centre_of(p))
    page.mouse.down()
    page.mouse.move(*centre, steps=4)
    page.mouse.up()
    selector = f'.piece[data-piece="{p["id"]}"]'
    page.clock.pause_at("2026-01-01T00:10:00Z")
    for tap in (1, 2):
        _freeze_puzzle_motion(page, selector)
        page.mouse.click(*centre)
        current = _pieces(page)[i]
        assert current["angle"] == p["angle"] + tap * 90
        angle = page.locator(selector).evaluate("""e => {
            const m = new DOMMatrixReadOnly(getComputedStyle(e).transform);
            return Math.atan2(m.b, m.a) * 180 / Math.PI;
        }""")
        assert (current["angle"] - angle) % 360 == pytest.approx(45, abs=4)
    path = page.locator(selector + " path")

    def knob():
        return path.evaluate("""(path, [x,y]) => {
            const p = new DOMPoint(x,y).matrixTransform(path.getScreenCTM());
            return [p.x, p.y];
        }""", point)

    x, y = knob()
    page.mouse.move(x, y)
    page.mouse.down()
    assert page.locator(selector + ".held").count() == 1
    assert page.locator(selector + ".turning").count() == 0
    assert knob() == pytest.approx((x, y), abs=1)
    page.mouse.move(x + 30, y + 22)
    assert knob() == pytest.approx((x + 30, y + 22), abs=1)
    page.mouse.up()
    assert _pieces(page)[i]["angle"] == current["angle"]


def test_turned_puzzle_rotation_settles_motion_and_preserves_all_turns(server, page):
    page.set_viewport_size({"width": 1024, "height": 768})
    page.clock.install(time="2026-01-01T00:00:00Z")
    _home(page, server)
    photo = _add_photo(page, 1200, 1200)
    page.evaluate("import('./js/settings.js').then(m => m.saveSettings({turn: 'on', pieces: 12}))")
    page.evaluate(f"location.hash = '#/puzzle/{photo}'")
    page.wait_for_function("window.__puzzle?.ready()")
    pieces = _pieces(page)
    assert len(pieces) == 12
    i = next(i for i, p in enumerate(pieces) if p["turn"])
    p = pieces[i]
    board = page.evaluate("__puzzle.board()")
    cx, cy = board["x"] + board["w"] / 2, board["y"] + board["h"] / 2
    _drag_exposed(page, _Hand(page), p, cx - p["w"] / 2, cy - p["h"] / 2)
    page.clock.pause_at("2026-01-01T00:10:00Z")
    selector = f'.piece[data-piece="{p["id"]}"]'
    _freeze_puzzle_motion(page, selector)
    page.mouse.click(cx, cy)
    assert page.locator(selector + ".turning").count() == 1
    before = _pieces(page)
    page.set_viewport_size({"width": 768, "height": 1024})
    page.clock.run_for(32)
    expect(page.locator(".piece.turning, .piece.gliding, .piece.held")).to_have_count(0)
    after = _pieces(page)
    assert before[i]["w"] != after[i]["w"]
    assert [(p["turn"], p["angle"]) for p in before] == [
        (p["turn"], p["angle"]) for p in after]
    assert all(min(p["w"], p["h"]) >= 88 for p in after)


def test_free_puzzle_rejects_mixed_turns_and_a_gliding_group_can_be_grabbed(server, page):
    page.clock.install(time="2026-01-01T00:00:00Z")
    hand = _turned_puzzle(page, server, free=True)
    pieces = _pieces(page)
    i, j = next((i, j) for i, a in enumerate(pieces) for j, b in enumerate(pieces)
                if not a["turn"] and b["turn"]
                and abs(i // 2 - j // 2) + abs(i % 2 - j % 2) == 1)
    a, b = pieces[i], pieces[j]
    hand.drag([(_centre_of(a), _home_centre(a))])
    hand.drag([(_centre_of(b), _home_centre(b))])
    assert _pieces(page)[j]["group"] != _pieces(page)[i]["group"]
    _turn_to(page, hand, j)
    assert _pieces(page)[j]["group"] != _pieces(page)[i]["group"]
    assert page.evaluate("window.__clicks") == []

    # Drop towards its flat outer edge. Tap that moving edge while it is still
    # more than the 16-pt tolerance outside the model's settled outline.
    direction = 1 if j % 2 else -1
    selector = f'.piece[data-piece="{b["id"]}"]'
    page.clock.pause_at("2026-01-01T00:10:00Z")
    _freeze_puzzle_motion(page, selector)
    page.mouse.move(*_home_centre(b))
    page.mouse.down()
    page.mouse.move(*_home_centre(b, direction * 48), steps=3)
    page.locator(selector).bounding_box()  # commit the drop's starting transform before the glide
    page.mouse.up()
    box = page.locator(selector).bounding_box()
    x = box["x"] + (box["width"] - 1 if direction > 0 else 1)
    y = _home_centre(b)[1]
    assert direction * (x - _home_centre(b, direction * b["w"] / 2)[0]) > 16
    group = _pieces(page)
    assert group[i]["group"] == group[j]["group"]
    page.mouse.move(x, y)
    page.mouse.down()
    assert page.locator(".piece.held").count() == 2
    assert page.locator(".piece.gliding").count() == 0            # the glide stops where it's drawn
    held_at = page.locator(selector).bounding_box()
    page.clock.run_for(300)                                       # held still: nothing slides away
    assert page.locator(selector).bounding_box() == pytest.approx(held_at, abs=1)
    page.mouse.move(x + 20, y, steps=2)                           # and a drag carries it from there
    assert page.locator(selector).bounding_box()["x"] == pytest.approx(held_at["x"] + 20, abs=1.5)
    page.mouse.up()
    after = _pieces(page)
    assert after[i]["group"] == after[j]["group"]                 # still joined
    page.clock.run_for(300)
    assert len(page.evaluate("window.__clicks")) == 1             # the join's one click, no more


def test_sideways_neighbours_click_together_and_group_taps_finish_the_photo(server, page):
    hand = _turned_puzzle(page, server, free=True, last_one=True)
    board = page.evaluate("window.__puzzle.board()")
    cx, cy = board["x"] + board["w"] / 2, board["y"] + board["h"] / 2
    # Assemble away from the frame's usual spot, rotated 90 degrees about the photo centre.
    for i, piece in enumerate(_pieces(page)):
        _turn_to(page, hand, i, 1)
        hx, hy = _home_centre(piece)
        x, y = cx + 23 - (hy - cy), cy - 12 + (hx - cx)
        if i == 1:
            page.evaluate("""document.querySelector('.puzzle-stage').addEventListener('pointerup', () => {
                const e = document.querySelector('[data-piece="r0c1"]');
                window.__joinGlide = [e.classList.contains('gliding'), getComputedStyle(e).transitionDuration];
            }, {once: true})""")
        hand.drag([(_centre_of(_pieces(page)[i]), (x + (16 if i else 0), y))])
        joined = _pieces(page)
        assert len({p["group"] for p in joined[:i + 1]}) == 1
        assert _centre_of(joined[i]) == pytest.approx((x, y), abs=1)
        page.wait_for_function("n => window.__clicks.length === n", arg=i)
        if i == 1:
            assert page.evaluate("window.__joinGlide") == [True, "0.2s"]

    expect(page.locator(".puzzle-board")).to_be_hidden()
    assert not page.evaluate("window.__puzzle.done()")
    for turn in (2, 3, 0):
        before = _pieces(page)
        # Read the drawn pose in the pointerup event, before an accidental transition could finish.
        page.evaluate("""document.querySelector('.puzzle-stage').addEventListener('pointerup', () => {
            const b = __puzzle.board(), pieces = __puzzle.pieces();
            window.__drawnGroup = [...document.querySelectorAll('.piece')].map((el, i) => {
                const p = pieces[i], m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
                const centre = new DOMPoint((p.home.x + p.w/2 - b.x)/b.h, (p.home.y + p.h/2 - b.y)/b.h)
                    .matrixTransform(el.querySelector('path').getScreenCTM());
                return [centre.x, centre.y, m.a, m.b, el.matches('.turning, .gliding')];
            });
        }, {once: true})""")
        hand.tap(*_centre_of(before[1]))
        after = _pieces(page)
        drawn = page.evaluate("window.__drawnGroup")
        for p, q, (x, y, cos, sin, moving) in zip(before, after, drawn, strict=True):
            assert q["turn"] == turn and q["angle"] == p["angle"] + 90
            px, py = _centre_of(p)
            pivot_x, pivot_y = cx + 23, cy - 12
            assert _centre_of(q) == pytest.approx((pivot_x - (py - pivot_y), pivot_y + (px - pivot_x)), abs=1)
            assert (x, y) == pytest.approx(_centre_of(q), abs=1)
            assert (cos, sin) == pytest.approx(((1, 0), (0, 1), (-1, 0), (0, -1))[turn])
            assert not moving
        assert page.evaluate("window.__puzzle.done()") == (turn == 0)

    frame = page.locator(".puzzle.done .puzzle-board")
    expect(frame).to_be_visible()
    expect(frame.locator("canvas")).to_have_css("opacity", "1")
    expect(page.locator(".piece svg").first).to_have_css("opacity", "0")
    _photo_fills_tray(page)                                     # upright, then grown to fill the tray
    hand.tap(*_centre_of(after[0]))
    assert _pieces(page) == after
    assert len(page.evaluate("window.__clicks")) == 3
    # On Last one, the turn that finished it leaves only the moon, also once the iPad is turned and back.
    expect(page.locator(".puzzle.last-done")).to_have_count(1)
    for viewport in (None, PORTRAIT, LANDSCAPE):
        if viewport:
            before = page.evaluate("window.__puzzle.board()")
            page.set_viewport_size(viewport)
            page.wait_for_function("w => { const b = __puzzle.board(); return b.w !== w; }", arg=before["w"])
        expect(page.locator('[data-act="home"]')).to_have_attribute("aria-label", "Goodnight")
        expect(page.locator('[data-act="home"]')).to_be_visible()
        expect(page.locator('[data-act="back"]')).not_to_be_visible()
        expect(page.locator('[data-act="restart"]')).not_to_be_visible()


def _check_all_out(page, count):
    pieces = _pieces(page)
    assert len(pieces) == count
    assert all(min(p["w"], p["h"]) >= 88 for p in pieces)
    assert page.locator(".piece").evaluate_all(
        "els => els.map(e => getComputedStyle(e).visibility)") == ["visible"] * count
    return pieces


def _drag_exposed(page, hand, piece, x, y):
    """Pick ink visible in the real SVG outlines and carry that point with the body."""
    start = page.evaluate("""p => {
        const paths = [...document.querySelectorAll('.piece:not(.placed)')].map(el => ({
            path: el.querySelector('path'), id: el.dataset.piece, z: Number(el.style.zIndex),
            inverse: el.querySelector('path').getScreenCTM().inverse(),
        })).sort((a, b) => b.z - a.z);
        const own = paths.find(q => q.id === p.id).path.getBoundingClientRect();
        const context = document.createElement('canvas').getContext('2d');
        for (const q of paths) q.fill = new Path2D(q.path.getAttribute('d'));
        function top(x, y) {
            return paths.find(q => {
                const point = new DOMPoint(x, y).matrixTransform(q.inverse);
                return context.isPointInPath(q.fill, point.x, point.y);
            })?.id;
        }
        for (let row = 0; row < 16; row++) for (let col = 0; col < 16; col++) {
            const v = new DOMPoint(own.left + own.width * (col + 0.5) / 16,
                                   own.top + own.height * (row + 0.5) / 16);
            if ([[0,0], [2,0], [-2,0], [0,2], [0,-2]].every(([dx,dy]) => top(v.x+dx, v.y+dy) === p.id))
                return [v.x, v.y];
        }
        throw Error('no exposed point on ' + p.id);
    }""", piece)
    sx, sy = start
    hand.touch("touchStart", sx, sy)
    expect(page.locator(f'.piece.held[data-piece="{piece["id"]}"]')).to_have_count(1)
    hand.touch("touchMove", sx + x - piece["x"], sy + y - piece["y"])
    page.wait_for_function("""([id,x,y]) => {
        const p = __puzzle.pieces().find(p => p.id === id);
        return Math.abs(p.x-x) < 1 && Math.abs(p.y-y) < 1;
    }""", arg=[piece["id"], x, y])
    moved = next(p for p in _pieces(page) if p["id"] == piece["id"])
    assert (moved["x"], moved["y"]) == pytest.approx((x, y), abs=1)
    hand.touch("touchEnd")


def test_a_big_puzzle_shows_every_piece_and_solves_in_the_frame(server, page):
    page.add_init_script("window.__clicks = []")
    _home(page, server)
    photo = _add_photo(page)
    page.evaluate("localStorage.setItem('toddler.settings.v1', JSON.stringify({pieces: 16}))")
    page.evaluate(f"location.hash = '#/puzzle/{photo}'")
    page.wait_for_function("window.__puzzle?.ready()")
    assert page.evaluate("window.__puzzle.grid") == {"cols": 4, "rows": 4}
    hand = _Hand(page)
    for i, initial in enumerate(_check_all_out(page, 16)):
        p = _pieces(page)[i]
        _drag_exposed(page, hand, p, p["home"]["x"], p["home"]["y"])
        assert _pieces(page)[i]["placed"] and p["id"] == initial["id"]
        if i == 0:
            page.set_viewport_size(PORTRAIT)
            page.wait_for_function("w => __puzzle.pieces()[0].w !== w", arg=p["w"])
            assert _pieces(page)[0]["placed"]
    assert page.evaluate("window.__puzzle.done()")
    page.wait_for_function("window.__clicks.length === 16")
    _photo_fills_tray(page)


def test_a_big_wavy_puzzle_joins_to_the_end(server, page):
    _home(page, server)
    photo = _add_photo(page)
    _open_parent(page)
    for setting, value in (("pieces", "20"), ("join", "free"), ("edges", "wavy")):
        page.locator(f'.seg[data-setting="{setting}"] button[data-value="{value}"]').click()
    page.locator('[data-act="done"]').click()
    page.evaluate(f"location.hash = '#/puzzle/{photo}'")
    page.wait_for_function("window.__puzzle?.ready()")
    grid = page.evaluate("window.__puzzle.grid")
    assert grid["cols"] * grid["rows"] == 20
    # What's drawn is the seeded wavy cut of this photo, not the classic one.
    drawn, wavy, classic = page.evaluate("""async ([photo, cols, rows]) => {
        const [{ cut }, { photoList }] = await Promise.all([import('./js/jigsaw/cut.js'), import('./js/photos.js')]);
        const p = photoList().find((x) => x.id === photo), aspect = p.w / p.h, seed = `${photo}:${cols}x${rows}`;
        const drawn = document.querySelector('.piece[data-piece="r1c1"] svg path').getAttribute('d');
        const d = (style) => cut({ cols, rows, aspect, seed, style }).pieces.find((x) => x.id === 'r1c1').d;
        return [drawn, d('wavy'), d('classic')];
    }""", [photo, grid["cols"], grid["rows"]])
    assert drawn == wavy and drawn != classic
    hand = _Hand(page)
    # Build in grid order in the empty frame area. Each new piece has a neighbour there.
    for i, p in enumerate(_check_all_out(page, 20)):
        _drag_exposed(page, hand, p, p["home"]["x"], p["home"]["y"])
        now = _pieces(page)
        assert now[i]["group"] == now[0]["group"]
    assert page.evaluate("window.__puzzle.done()")
    assert len({p["group"] for p in _pieces(page)}) == 1
    _photo_fills_tray(page)


def test_an_empty_frame_when_the_picture_and_the_shapes_are_off(server, page):
    _home(page, server)
    photo = _add_photo(page)
    _open_parent(page)
    page.locator('.seg[data-setting="under"] button[data-value="off"]').click()
    page.locator('.seg[data-setting="lines"] button[data-value="hide"]').click()
    page.locator('[data-act="done"]').click()
    page.evaluate(f"location.hash = '#/puzzle/{photo}'")
    page.wait_for_function("window.__puzzle?.ready()")
    look = "[...document.querySelectorAll('.puzzle-board canvas, .puzzle-board svg')].map(e => getComputedStyle(e))"
    assert page.evaluate(f"{look}.map(s => [s.opacity, s.visibility])") == [["0", "visible"], ["1", "hidden"]]
    assert page.locator(".puzzle-board").bounding_box()["width"] > 300   # the frame itself still shows


@static_host
def test_a_puzzle_opens_offline(server, page):
    _home(page, server)
    photo = _add_photo(page)
    page.context.set_offline(True)
    page.reload()
    _ready(page)
    page.evaluate(f"location.hash = '#/puzzle/{photo}'")
    page.wait_for_function("window.__puzzle?.ready()")
    assert len(_pieces(page)) == 9

VIEWPORTS = [{"width": 820, "height": 1180}, {"width": 768, "height": 1024}, {"width": 744, "height": 1133},
             {"width": 1180, "height": 820}, {"width": 1024, "height": 768}, {"width": 1133, "height": 744}]
CHILD_TARGETS = (".round, .tile, .crayon, .count-obj, .card-glyph, .card-emoji, .quiz-pic, .berry, "
                 ".bear-and-sign button, .duck-control, .duck-pond, .compare-row, .make-letter, .bus-wave, "
                 ".bus-next, .bus-vehicle, .match-choice")


@static_host   # the hosted voices: the quiz button and pictures appear only when they can be heard
@pytest.mark.parametrize("vp", VIEWPORTS, ids=lambda v: f"{v['width']}x{v['height']}")
def test_child_targets_are_at_least_88pt_and_fit(server, page, vp):
    page.set_viewport_size(vp)
    _home(page, server)
    photo = _add_photo(page, 1200, 1600)                     # a portrait photo; its puzzle has 9 pieces
    # 12 strawberries, and the widest name there can be: 12 wide capitals, on two rows
    page.evaluate("localStorage.setItem('toddler.settings.v1', JSON.stringify({bowl: 10, name: 'MMMMMMWWWWWW'}))")
    # the longest word there can be, with a picture (the name above is longer still, at 12)
    word = page.evaluate(_PHOTO.replace("return btoa(s);", """
  const m = await import('./js/words.js');
  await m.loadWords();
  const id = await m.addWord('Watermelon');
  await m.setWordPicture(id, new File([blob], 'p.jpg', {type: 'image/jpeg'}));
  return id;"""), [1600, 1200])
    for h in ["#/", "#/area/letters/0", "#/area/numbers/0", "#/area/hanzi/0", "#/card/letter.n",
              "#/quiz/letter.b", "#/trace/letter.i/lower", "#/card/num.7", "#/card/letter.a", "#/card/char.shan1",
              "#/trace/char.shan1", "#/draw", "#/photos/0", f"#/puzzle/{photo}", "#/card/num.20",
              "#/area/numbers/1", "#/card/num.21", "#/card/num.30", "#/card/num.40", "#/area/numbers/3",
              "#/trace/num.38", "#/play", "#/play/dots", "#/play/bowl", "#/play/pond", "#/play/compare", "#/play/bus",
              "#/words", f"#/make/{word}", "#/make/name", "#/match", "#/match/hear-pic",
              "#/match/char-pic", "#/match/hear-char"]:
        page.evaluate(f"location.hash = '{h}'")
        page.wait_for_timeout(150)
        if h.startswith("#/puzzle/"):
            page.wait_for_function("window.__puzzle?.ready()")
            pieces = _pieces(page)
            assert pieces and all(p["w"] >= 88 and p["h"] >= 88 for p in pieces), pieces
            assert all(p["x"] >= 0 and p["y"] >= 0 and p["x"] + p["w"] <= vp["width"] + 0.5
                       and p["y"] + p["h"] <= vp["height"] + 0.5 for p in pieces), pieces
        boxes = page.evaluate(
            """(sel) => [...document.querySelectorAll(sel)]
                 .filter(e => !e.hidden && e.offsetParent !== null)
                 .map(e => { const r = e.getBoundingClientRect();
                             return {c: e.className, w: r.width, h: r.height, l: r.left, t: r.top,
                                     r: r.right, b: r.bottom}; })""",
            CHILD_TARGETS,
        )
        if h == "#/quiz/letter.b":
            assert sum("quiz-pic" in b["c"].split() for b in boxes) == 3, boxes   # measured, not hidden
        if h == "#/":
            assert sum("tile" in b["c"].split() for b in boxes) == 8, boxes       # Puzzles, Number play and Words to make
            gear = page.locator(".parent-corner").bounding_box()
            clash = [b for b in boxes if b["r"] > gear["x"] and b["l"] < gear["x"] + gear["width"]
                     and b["b"] > gear["y"] and b["t"] < gear["y"] + gear["height"]]
            assert not clash, f"tiles over the parent gear: {clash}"
        if h in ("#/card/num.21", "#/card/num.30", "#/card/num.40"):
            # every counter out at once, the numeral beside them, nothing on top of anything else
            n = int(h.rsplit(".", 1)[1])
            assert sum("count-obj" in b["c"].split() for b in boxes) == n, boxes
            card = [b for b in boxes if "count-obj" in b["c"].split() or "card-glyph" in b["c"].split()]
            for i, a in enumerate(card):
                for b in card[i + 1:]:
                    assert a["r"] <= b["l"] + 0.5 or b["r"] <= a["l"] + 0.5 or a["b"] <= b["t"] + 0.5 \
                        or b["b"] <= a["t"] + 0.5, (h, a, b)
        if h.startswith("#/play") or h.startswith("#/make") or h == "#/words":
            assert page.evaluate("location.hash") == h                         # not sent elsewhere
        if h == "#/words":
            assert sum("word-tile" in b["c"].split() for b in boxes) == 2, boxes
        if h.startswith("#/make"):
            assert sum("make-letter" in b["c"].split() for b in boxes) == (10 if h == f"#/make/{word}" else 12), boxes
        if h == "#/play/bowl":
            assert sum("berry" in b["c"].split() for b in boxes) == 12, boxes
        if h == "#/play/pond":
            assert sum("duck-control" in b["c"].split() for b in boxes) == 2, boxes
        if h == "#/play/dots":
            assert sum("dot-card" in b["c"].split() for b in boxes) == 6, boxes
        if h == "#/play":
            assert sum("tile" in b["c"].split() for b in boxes) == 5, boxes
        if h == "#/play/bus":
            assert [sum(c in b["c"].split() for b in boxes) for c in ("bus-wave", "bus-next", "bus-vehicle")] \
                == [1, 1, 1], boxes
        if h.startswith("#/match"):
            assert page.evaluate("location.hash") == h                         # not sent elsewhere
            assert sum(("match-choice" if h != "#/match" else "tile") in b["c"].split() for b in boxes) == \
                (3 if h == "#/match" else 2), boxes
        if h == "#/area/hanzi/0":
            assert sum("item-tile" in b["c"].split() for b in boxes) + page.locator('[data-act="match"]').count() <= 12
        if h == "#/play/compare":
            assert sum("compare-row" in b["c"].split() for b in boxes) == 2, boxes
            # a row of six would fit too: every column is reserved, so the widest row is this wide
            pics = page.locator(".compare-row span").evaluate_all(
                "els => els.map((e) => e.getBoundingClientRect().width)")
            assert pics and min(pics) >= 87.5, pics
        offscreen = [b for b in boxes if b["l"] < -0.5 or b["t"] < -0.5 or b["r"] > vp["width"] + 0.5
                     or b["b"] > vp["height"] + 0.5]
        assert not offscreen, f"{h}: off screen: {offscreen}"
        small = [b for b in boxes if b["w"] < 87.5 or b["h"] < 87.5]
        assert not small, f"{h}: under 88 pt: {small}"
        off = [b for b in boxes if b["r"] > vp["width"] + 0.5 or b["b"] > vp["height"] + 0.5]
        assert not off, f"{h}: off screen: {off}"

    page.evaluate("import('./js/settings.js').then(m => m.saveSettings({turn: 'on', pieces: 12}))")
    page.evaluate(f"location.hash = '#/puzzle/{photo}'")
    page.wait_for_function("window.__puzzle?.ready()")
    out = _check_all_out(page, 12)
    assert any(p["turn"] for p in out)
    assert all(min(p["w"], p["h"]) >= 88 for p in out)
    tray = page.locator(".puzzle-stage").bounding_box()
    for box in page.locator(".piece").evaluate_all(
            "els => els.map(e => e.getBoundingClientRect().toJSON())"):
        assert box["left"] >= tray["x"] and box["top"] >= tray["y"]
        assert box["right"] <= tray["x"] + tray["width"] and box["bottom"] <= tray["y"] + tray["height"]


def _pixel(page, x: float, y: float) -> list[int]:
    """RGBA of the trace/draw canvas at CSS px (x, y) relative to the canvas."""
    return page.evaluate(
        """([x, y]) => { const c = document.querySelector('#app canvas');
                         const dpr = c.width / c.getBoundingClientRect().width;
                         return Array.from(c.getContext('2d').getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data); }""",
        [x, y],
    )


def _close(rgb, hex_color, tol=30):
    want = [int(hex_color[i:i + 2], 16) for i in (1, 3, 5)]
    return all(abs(a - b) <= tol for a, b in zip(rgb[:3], want))


@pytest.mark.parametrize("clipped", [True, False], ids=["clipped", "clip-removed"])
def test_hanzi_progress_paints_inside_the_stroke_only(server, page, clipped):
    """Progress paint (a brush 2.2x the line width) is clipped to the stroke's outline. The outside
    probe sits within the unclipped brush, so removing the clip must make it fail (second case)."""
    page.goto(server["base"] + "/#/trace/char.shan1")
    _ready(page)
    page.wait_for_function("window.__trace && window.__trace.strokePts")
    if not clipped:
        page.evaluate("() => { window.__trace.layout.clipTo = (ctx) => ctx.save(); }")   # simulate the regression
    _trace(page, 0.0, 0.6)                                   # stroke 1 (the centre 丨), partly
    pts = page.evaluate("window.__trace.strokePts[0]")
    lw = page.evaluate("window.__trace.lineWidth")
    x, y = pts[len(pts) // 4]
    assert _close(_pixel(page, x, y), "#6f8fad"), "progress isn't painted on the stroke"
    outside = _close(_pixel(page, x + lw * 0.9, y), "#6f8fad")   # outside 山's 丨, inside the brush
    assert outside is (not clipped)


def test_draw_paints_to_the_lift_point(server, page):
    page.goto(server["base"] + "/#/draw")
    _ready(page)
    c = page.locator(".draw-stage canvas").bounding_box()
    pts = [(100 + i * 12, 100 + (i % 2) * 6) for i in range(20)]
    page.mouse.move(c["x"] + pts[0][0], c["y"] + pts[0][1])
    page.mouse.down()
    for x, y in pts[1:]:
        page.mouse.move(c["x"] + x, c["y"] + y)
    page.mouse.up()
    end = pts[-1]
    assert _pixel(page, end[0] - 1, end[1])[3] > 0, "the end of the stroke wasn't drawn"


class _Hand:
    """Real browser input through CDP: Apple Pencil-like pen events and finger/palm touches."""

    def __init__(self, page):
        self.cdp = page.context.new_cdp_session(page)

    def pen(self, kind, x, y, force=0.5):
        """force becomes the PointerEvent's pressure (0–1)."""
        down = kind != "mouseReleased"
        self.cdp.send("Input.dispatchMouseEvent", {
            "type": kind, "x": x, "y": y, "button": "left", "buttons": 1 if down else 0,
            "clickCount": 1, "pointerType": "pen", "force": force})

    def hover(self, x, y):
        self.cdp.send("Input.dispatchMouseEvent", {
            "type": "mouseMoved", "x": x, "y": y, "button": "none", "buttons": 0, "pointerType": "pen"})

    def pen_stroke(self, pts):
        self.pen("mousePressed", *pts[0])
        for x, y in pts[1:]:
            self.pen("mouseMoved", x, y)
        self.pen("mouseReleased", *pts[-1])

    def touch(self, kind, x=0, y=0):
        points = [] if kind == "touchEnd" else [{"x": x, "y": y, "id": 1}]
        self.cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": points})

    def tap(self, x, y):
        self.touch("touchStart", x, y)
        self.touch("touchEnd")

    def fingers(self, kind, points):
        """Several fingers at once: points [(x, y), ...], each keeping its id across calls."""
        touch_points = [{"x": x, "y": y, "id": i} for i, (x, y) in enumerate(points, start=1)]
        self.cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": touch_points})

    def drag(self, moves, steps: int = 8):
        """Fingers moving together in a straight line: moves [((x0, y0), (x1, y1)), ...], then lifted."""
        self.fingers("touchStart", [a for a, _ in moves])
        for i in range(1, steps + 1):
            self.fingers("touchMove", [(a[0] + (b[0] - a[0]) * i / steps, a[1] + (b[1] - a[1]) * i / steps)
                                       for a, b in moves])
        self.fingers("touchEnd", [])


def _centre(page, selector):
    b = page.locator(selector).bounding_box()
    return b["x"] + b["width"] / 2, b["y"] + b["height"] / 2


def test_draw_ignores_a_resting_hand_while_the_pencil_is_used(server, page):
    page.goto(server["base"] + "/#/draw")
    _ready(page)
    c = page.locator(".draw-stage canvas").bounding_box()
    hand = _Hand(page)
    count = lambda: page.evaluate("window.__draw.strokes.length")   # noqa: E731
    # The hand lands first: until the Pencil shows up it is just a finger, so it draws.
    hand.touch("touchStart", c["x"] + 400, c["y"] + 500)
    hand.touch("touchMove", c["x"] + 410, c["y"] + 505)
    assert count() == 1
    # The Pencil lands: the hand's mark goes, and its further movement draws nothing.
    assert _pixel(page, 405, 502)[3] > 0
    hand.pen("mousePressed", c["x"] + 100, c["y"] + 100)
    assert count() == 1 and page.evaluate("window.__draw.strokes[0].pts[0][0]") == pytest.approx(100, abs=1)
    assert _pixel(page, 405, 502)[3] == 0, "the hand's ink is still on the page"
    hand.touch("touchMove", c["x"] + 430, c["y"] + 520)
    for i in range(1, 15):
        hand.pen("mouseMoved", c["x"] + 100 + i * 10, c["y"] + 100)
    hand.pen("mouseReleased", c["x"] + 240, c["y"] + 100)
    hand.touch("touchEnd")
    assert count() == 1 and page.evaluate("window.__draw.strokes[0].pts.length") > 10
    # Between Pencil strokes a new touch is still the hand: no mark, and its tap on "new page" does nothing.
    hand.tap(c["x"] + 300, c["y"] + 400)
    hand.tap(*_centre(page, '[data-act="new"]'))
    page.wait_for_timeout(400)
    assert count() == 1
    # Once the Pencil has been put down, a finger draws and taps again.
    page.wait_for_timeout(1300)
    hand.tap(c["x"] + 300, c["y"] + 400)
    assert count() == 2
    hand.tap(*_centre(page, '[data-act="new"]'))
    page.wait_for_timeout(400)
    assert count() == 0


def test_pencil_tapping_a_crayon_also_lifts_the_hands_ink(server, page):
    page.goto(server["base"] + "/#/draw")
    _ready(page)
    c = page.locator(".draw-stage canvas").bounding_box()
    hand = _Hand(page)
    hand.touch("touchStart", c["x"] + 400, c["y"] + 500)
    hand.touch("touchMove", c["x"] + 410, c["y"] + 505)
    crayon = _centre(page, ".crayon:nth-child(3)")
    hand.pen("mousePressed", *crayon)
    hand.pen("mouseReleased", *crayon)
    assert page.locator(".crayon:nth-child(3)").get_attribute("aria-pressed") == "true"
    hand.touch("touchMove", c["x"] + 440, c["y"] + 530)
    hand.touch("touchEnd")
    assert page.evaluate("window.__draw.strokes.length") == 0
    assert _pixel(page, 405, 502)[3] == 0 and _pixel(page, 440, 530)[3] == 0


def test_a_resting_hand_does_not_open_the_parent_area(server, page):
    _home(page, server)
    hand = _Hand(page)
    gear = _centre(page, ".parent-corner")
    hand.hover(gear[0] - 300, gear[1] - 300)            # the Pencil hovering nearby (on screen)
    hand.touch("touchStart", *gear)
    page.wait_for_timeout(3400)
    assert page.locator(".parent").count() == 0
    hand.touch("touchEnd")
    page.wait_for_timeout(1600)                          # the Pencil was put down: a finger hold works
    hand.touch("touchStart", *gear)
    try:
        page.wait_for_selector(".parent", timeout=6000)
    finally:
        hand.touch("touchEnd")


@pytest.mark.parametrize(("press", "force"), [("even", 0.5), ("firm", 0.05)])
def test_trace_follows_the_pencil_not_a_hand_on_the_line(server, page, press, force):
    """With Firm, a light Pencil line is thin, and still completes the trace: pressure shapes only the ink."""
    _home(page, server)
    page.evaluate(f"localStorage.setItem('toddler.settings.v1', JSON.stringify({{press: '{press}'}}))")
    _open_trace(page)
    pts = page.evaluate("window.__trace.strokePts[0]")
    box = page.locator(".trace-stage canvas").bounding_box()
    at = lambda p: (box["x"] + p[0], box["y"] + p[1])                  # noqa: E731
    hand = _Hand(page)
    hand.touch("touchStart", *at(pts[len(pts) // 2]))                  # the hand rests on the line first
    assert page.evaluate("window.__trace.tracer.activePointer") is not None
    hand.pen("mousePressed", *at(pts[0]), force)
    assert page.evaluate("window.__trace.ink.size") == 1, "the hand's ink should be fading, not live"
    for p in pts[:: max(1, len(pts) // 40)] + [pts[-1]]:
        hand.pen("mouseMoved", *at(p), force)
        hand.touch("touchMove", *at(pts[len(pts) // 2]))
    widths = page.evaluate("[...window.__trace.ink.values()].find((t) => t.press).pts.map((p) => p[3])")
    expected = 12 if press == "even" else 3 + 13 * force / 0.5
    assert widths and all(w == pytest.approx(expected, abs=0.01) for w in widths), widths
    hand.pen("mouseReleased", *at(pts[-1]), force)
    hand.touch("touchEnd")
    assert page.evaluate("window.__trace.tracer.coverage()[0].done"), "the Pencil's trace didn't complete"


def _frame(page):
    page.evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))")


def _ink_across(page, x: float, y0: float, y1: float) -> list[int]:
    """Alpha of the trace canvas down the column at CSS x from y0 to y1, one value per device pixel."""
    return page.evaluate(
        """([x, y0, y1]) => { const c = document.querySelector('#app canvas');
                              const dpr = c.width / c.getBoundingClientRect().width;
                              const top = Math.round(y0 * dpr), n = Math.round((y1 - y0) * dpr);
                              const d = c.getContext('2d').getImageData(Math.round(x * dpr), top, 1, n).data;
                              return { dpr, a: Array.from({ length: n }, (_, i) => d[i * 4 + 3]) }; }""",
        [x, y0, y1],
    )


def _ink_width(page, x: float, y: float) -> float:
    """Width in CSS px of the ink crossing the column at x near height y (pixels at least half the ink's alpha)."""
    col = _ink_across(page, x, y - 20, y + 20)
    return sum(1 for a in col["a"] if a >= 70) / col["dpr"]


@pytest.mark.parametrize("press", ["even", "firm"])
def test_pencil_pressure_sets_the_tracing_ink(server, page, press):
    """Firm: a light Pencil touch draws a thin line, a firm press a bold one. Even: the same line either way.
    A finger always draws the even line. Ink drawn off the glyph's guide, held down while it is measured."""
    _home(page, server)
    page.evaluate(f"localStorage.setItem('toddler.settings.v1', JSON.stringify({{press: '{press}'}}))")
    _open_trace(page)
    box = page.locator(".trace-stage canvas").bounding_box()
    hand = _Hand(page)
    assert page.evaluate("window.__trace.ox") > 200, "the guide should leave room for ink on its left"
    widths = {}
    for force, y in ((0.1, 80), (0.5, 160)):
        hand.pen("mousePressed", box["x"] + 30, box["y"] + y, force)
        for i in range(1, 13):
            hand.pen("mouseMoved", box["x"] + 30 + i * 10, box["y"] + y, force)
        _frame(page)
        widths[force] = _ink_width(page, 90, y)
        hand.pen("mouseReleased", box["x"] + 150, box["y"] + y, force)
    page.wait_for_timeout(1600)                       # the Pencil put down: a finger works again (pen.js)
    hand.touch("touchStart", box["x"] + 30, box["y"] + 240)
    for i in range(1, 13):
        hand.touch("touchMove", box["x"] + 30 + i * 10, box["y"] + 240)
    _frame(page)
    finger = _ink_width(page, 90, 240)
    hand.touch("touchEnd")
    assert finger == pytest.approx(12, abs=2)
    if press == "even":
        assert widths[0.1] == pytest.approx(12, abs=2) and widths[0.5] == pytest.approx(12, abs=2), widths
    else:
        assert widths[0.1] == pytest.approx(3 + 13 * 0.1 / 0.5, abs=1.5) and widths[0.5] == pytest.approx(16, abs=2), widths


def test_a_pencil_line_that_changes_pressure_is_even_in_tone(server, page):
    """Drawn segment by segment, its overlapping round caps would show as darker beads at the joins;
    the ink's layer keeps one alpha along the line."""
    _home(page, server)
    page.evaluate("localStorage.setItem('toddler.settings.v1', JSON.stringify({press: 'firm'}))")
    _open_trace(page)
    box = page.locator(".trace-stage canvas").bounding_box()
    hand = _Hand(page)
    hand.pen("mousePressed", box["x"] + 30, box["y"] + 100, 0.1)
    for i in range(1, 41):
        hand.pen("mouseMoved", box["x"] + 30 + i * 4, box["y"] + 100, 0.1 + i * 0.01)
    _frame(page)
    assert page.evaluate("[...window.__trace.ink.values()][0].varies")
    # Drawn as it goes: every point is on the line's layer once, and the layer is freed after the fade.
    assert page.evaluate("""(() => { const t = [...window.__trace.ink.values()][0]; window.__layer = t.layer;
                                     return t.drawn === t.pts.length && t.layer.width > 0; })()""")
    # One more sample draws one more segment on the layer, not the whole line again.
    page.evaluate("""(() => { const p = CanvasRenderingContext2D.prototype; window.__layerDraws = 0;
        for (const name of ['stroke', 'fill']) { const f = p[name];
          p[name] = function (...a) { if (this.canvas === window.__layer) window.__layerDraws++; return f.apply(this, a); }; }
      })()""")
    hand.pen("mouseMoved", box["x"] + 30 + 41 * 4, box["y"] + 100, 0.5)
    _frame(page)
    assert page.evaluate("window.__layerDraws") == 1
    alphas = [_pixel(page, x, 100)[3] for x in range(40, 186, 3)]
    widths = [_ink_width(page, x, 100) for x in (50, 170)]
    hand.pen("mouseReleased", box["x"] + 190, box["y"] + 100, 0.5)
    # A press deepening in place: the dot grows to the full width.
    hand.pen("mousePressed", box["x"] + 100, box["y"] + 220, 0.1)
    hand.pen("mouseMoved", box["x"] + 100, box["y"] + 220, 0.5)
    _frame(page)
    dot = _ink_width(page, 100, 220)
    hand.pen("mouseReleased", box["x"] + 100, box["y"] + 220, 0.5)
    assert all(a == pytest.approx(0.55 * 255, abs=8) for a in alphas), alphas      # the ink's own alpha, even
    page.wait_for_function("window.__trace.fading.length === 0 && window.__layer.width === 0")
    assert widths[0] < widths[1], widths
    assert dot == pytest.approx(16, abs=2), dot


def test_the_parent_area_shows_how_hard_the_last_pencil_trace_pressed(server, page):
    _home(page, server)
    _open_parent(page)
    assert page.locator('[data-role="press"]').text_content() == ""
    page.locator('[data-setting="press"] [data-value="gentle"]').click()
    assert page.evaluate("JSON.parse(localStorage.getItem('toddler.settings.v1')).press") == "gentle"
    page.locator('[data-act="done"]').click()
    _open_trace(page)
    box = page.locator(".trace-stage canvas").bounding_box()
    hand = _Hand(page)
    forces = [0.2, 0.3, 0.3, 0.4, 0.45]
    hand.pen("mousePressed", box["x"] + 30, box["y"] + 100, forces[0])
    for i, f in enumerate(forces[1:], start=1):
        hand.pen("mouseMoved", box["x"] + 30 + i * 10, box["y"] + 100, f)
    hand.pen("mouseReleased", box["x"] + 80, box["y"] + 100, 0.45)
    page.locator('[data-act="home"]').click()
    page.wait_for_timeout(1600)                       # the Pencil put down: the gear hold works again
    _open_parent(page)
    text = page.locator('[data-role="press"]').text_content()
    assert "pressed about 0.30 (firmest 0.45)" in text, text
    assert "from 0.25" in text and "from 0.50" in text, text


def _gated_stroke(page, path, forces, land=None, lift=None):
    """One Pencil stroke along `path` (canvas points), force forces(t) at t in [0, 1); returns the live ink."""
    box = page.locator(".trace-stage canvas").bounding_box()
    at = lambda p: (box["x"] + p[0], box["y"] + p[1])   # noqa: E731
    hand = _Hand(page)
    hand.pen("mousePressed", *at(path[0]), forces(0) if land is None else land)
    for i, q in enumerate(path[1:], start=1):
        hand.pen("mouseMoved", *at(q), forces(i / len(path)))
    _frame(page)
    ink = page.evaluate("[...window.__trace.ink.values()][0].pts")
    hand.pen("mouseReleased", *at(lift or path[-1]), 0)
    return ink


def test_bold_line_only_counts_a_trace_only_where_the_pencil_presses_hard_enough(server, page):
    """A parent's opt-in exception to calm rule 6: the ink always appears, bold exactly where it counts.
    A light stretch earns nothing; pressing harder carries on in the same touch. Fingers count as usual."""
    _home(page, server)
    _open_parent(page)
    page.locator('[data-setting="press"] [data-value="firm"]').click()
    page.locator('[data-setting="gate"] [data-value="bold"]').click()
    assert page.evaluate("JSON.parse(localStorage.getItem('toddler.settings.v1')).gate") == "bold"
    page.locator('[data-act="done"]').click()
    _open_trace(page)                                   # the vertical line
    pts = page.evaluate("window.__trace.strokePts[0]")
    path = pts[:: max(1, len(pts) // 40)] + [pts[-1]]
    coverage = lambda: page.evaluate("window.__trace.tracer.coverage()[0]")   # noqa: E731
    frontier = lambda: max([b for _, b in coverage()["ranges"]], default=-1)   # noqa: E731
    restart = lambda: page.locator('[data-act="restart"]').click()   # noqa: E731

    seen = [p[3] for p in _gated_stroke(page, path, lambda t: 0.3)]
    assert seen and max(seen) <= 8, seen                           # a light line still draws, thin
    assert coverage()["ranges"] == [], coverage()                  # but counts for nothing
    seen = [p[3] for p in _gated_stroke(page, path, lambda t: 0.6 if t < 0.5 else 0.3)]   # lighter halfway
    assert 16 in seen and max(w for w in seen if w != 16) <= 8, seen   # bold exactly while it counts
    assert coverage()["ranges"][0][0] <= 2 and len(pts) * 0.35 <= frontier() <= len(pts) * 0.6, coverage()
    restart()
    half = path[: len(path) // 2]
    _gated_stroke(page, half, lambda t: 0.6, lift=path[-1])        # a lift far past the last firm sample
    assert frontier() <= len(pts) * 0.6, coverage()                # ...ends the trace where it counted
    restart()
    ink = _gated_stroke(page, path[:1] + path[8:], lambda t: 0.6, land=0.1)   # lands light, first firm far on
    first = next(i for i, p in enumerate(ink) if p[3] == 16)
    assert ink[first - 1][:2] == ink[first][:2] and ink[first - 1][3] <= 8, ink[: first + 1]   # thin way in
    assert coverage()["ranges"] == [], coverage()                  # that touch landed mid-line: nothing yet
    restart()
    _gated_stroke(page, path, lambda t: 0.6, land=0.1)             # lands light, firms up at once: counts
    assert coverage()["done"]
    # Fingers count as usual (once the Pencil has been put down: pen.js).
    restart()
    page.wait_for_timeout(1600)
    box = page.locator(".trace-stage canvas").bounding_box()
    hand = _Hand(page)
    hand.touch("touchStart", box["x"] + path[0][0], box["y"] + path[0][1])
    for q in path[1:]:
        hand.touch("touchMove", box["x"] + q[0], box["y"] + q[1])
    hand.touch("touchEnd")
    assert coverage()["done"]
    # The engine's usual allowance (progress up to 1.5x the distance moved) forgives a short light patch
    # in the middle; a long one stops the trace there. Starting light and pressing harder halfway earns
    # nothing: like a finger landing mid-line, the trace starts at the start dot. Both modes.
    for mode in ("easy", "normal"):
        page.evaluate(f"""(() => {{ const s = JSON.parse(localStorage.getItem('toddler.settings.v1'));
                          s.ease = '{mode}'; localStorage.setItem('toddler.settings.v1', JSON.stringify(s)); }})()""")
        page.locator('[data-act="home"]').click()
        _open_trace(page)
        for light, done, top in [((0.4, 0.64), True, None), ((0.3, 0.7), False, 0.35), ((0, 0.5), False, -1)]:
            restart()
            _gated_stroke(page, path, lambda t: 0.3 if light[0] <= t < light[1] else 0.6)
            assert coverage()["done"] == done, (mode, light, coverage())
            if top is not None:
                assert frontier() <= max(top * len(pts), top), (mode, light, coverage())


def test_bold_line_only_dots_need_a_fresh_firm_dab(server, page):
    """i's dot: a light dab doesn't count, nor does gliding light onto it and pressing in the same touch, even
    across a turn of the iPad; a dab that lands light and firms up where it is does."""
    _home(page, server)
    page.evaluate("localStorage.setItem('toddler.settings.v1', JSON.stringify({press: 'firm', gate: 'bold'}))")
    page.evaluate("location.hash = '#/trace/letter.i/lower'")
    page.wait_for_function("window.__trace && window.__trace.strokePts")
    stem, dot = page.evaluate("window.__trace.strokePts")
    assert len(dot) == 1
    stem_path = stem[:: max(1, len(stem) // 30)] + [stem[-1]]
    done = lambda: [s["done"] for s in page.evaluate("window.__trace.tracer.coverage()")]   # noqa: E731
    box = page.locator(".trace-stage canvas").bounding_box()
    at = lambda p: (box["x"] + p[0], box["y"] + p[1])   # noqa: E731
    hand = _Hand(page)
    for turn in (False, True):
        page.locator('[data-act="restart"]').click()
        _gated_stroke(page, stem_path, lambda t: 0.6)
        assert done() == [True, False]
        hand.pen("mousePressed", *at(dot[0]), 0.1)                 # a light dab
        hand.pen("mouseReleased", *at(dot[0]), 0)
        assert done() == [True, False]
        page.locator('[data-act="restart"]').click()
        hand.pen("mousePressed", *at(stem_path[0]), 0.6)          # the stem, then light onto the dot
        for q in stem_path[1:]:
            hand.pen("mouseMoved", *at(q), 0.6)
        hand.pen("mouseMoved", *at(dot[0]), 0.1)
        if turn:
            page.set_viewport_size({"width": 820, "height": 1180})
            page.wait_for_function("window.__trace.ink.size === 0")
            box = page.locator(".trace-stage canvas").bounding_box()
            stem, dot = page.evaluate("window.__trace.strokePts")
            stem_path = stem[:: max(1, len(stem) // 30)] + [stem[-1]]
            hand.pen("mouseMoved", *at(dot[0]), 0.1)
        hand.pen("mouseMoved", *at(dot[0]), 0.6)                   # pressing on it in the same touch
        hand.pen("mouseReleased", *at(dot[0]), 0)
        assert done() == [True, False], turn
        hand.pen("mousePressed", *at(dot[0]), 0.1)                 # a fresh dab, landing light, firming up
        hand.pen("mouseMoved", *at(dot[0]), 0.6)
        hand.pen("mouseReleased", *at(dot[0]), 0)
        assert done() == [True, True], turn
    page.set_viewport_size({"width": 1180, "height": 820})


def test_the_pencil_readout_keeps_readings_from_before_a_turn(server, page):
    """Turning the iPad mid-stroke rebuilds the trace and ends its live ink; the readings so far still count."""
    _home(page, server)
    _open_trace(page)
    box = page.locator(".trace-stage canvas").bounding_box()
    hand = _Hand(page)
    hand.pen("mousePressed", box["x"] + 30, box["y"] + 100, 0.1)
    hand.pen("mouseMoved", box["x"] + 40, box["y"] + 100, 0.1)
    page.set_viewport_size({"width": 820, "height": 1180})
    page.wait_for_function("window.__trace.ink.size === 0")      # the rebuild dropped the live line
    hand.pen("mouseMoved", box["x"] + 50, box["y"] + 100, 0.5)  # picked up again: this reading counts once
    hand.pen("mouseReleased", box["x"] + 50, box["y"] + 100, 0.5)
    page.locator('[data-act="home"]').click()
    page.wait_for_timeout(1600)
    _open_parent(page)
    text = page.locator('[data-role="press"]').text_content()
    assert "pressed about 0.10 (firmest 0.50)" in text, text     # [0.1, 0.1, 0.5]: twice would make it 0.30


@both_hosts
def test_every_item_opens_a_card_drawn_from_stroke_data(server, page):
    catalog = json.loads((REPO / "app/content/catalog.json").read_text())
    _home(page, server)
    bad = []
    for item in catalog["items"]:
        page.evaluate(f"location.hash = '#/card/{item['id']}'")
        page.wait_for_function(f"document.querySelector('#app').dataset.screen === 'card'")
        ok = page.evaluate(
            "() => !!document.querySelector('.card-glyph svg.glyph-svg path') && "
            "!document.querySelector('.card-glyph .glyph-text')"
        )
        if not ok or (item.get("trace") and page.locator('[data-act="trace"]').count() != 1):
            bad.append(item["id"])
    assert not bad, f"cards missing their glyph or trace button: {bad}"


def _release_id(page):
    return page.evaluate("fetch('release.json').then(r => r.json()).then(j => j.id)")


def _mixed_css(server):
    """Publish the new worker and manifest, then simulate an edge still serving the old CSS."""
    source = server["app_dir"] / "app.css"
    old = source.read_bytes()
    source.write_bytes(old + b"\n/* next version */\n")
    release = build_site(server["out"], server["pack"], app_dir=server["app_dir"])
    (server["out"] / "app.css").write_bytes(old)
    return release["id"]


@static_host
def test_mixed_update_retains_old_release_then_switches_at_home(server, page):
    base = server["base"] + "/"
    page.goto(base)
    _ready(page)
    _controlled(page)
    page.goto(base + "index.html#/draw")
    _ready(page)
    old = _release_id(page)
    new = _mixed_css(server)
    # Subscribe before asking for the update so a quick failed install cannot be missed.
    page.evaluate("""async () => {
        const reg = await navigator.serviceWorker.getRegistration();
        reg.addEventListener('updatefound', () => {
          const worker = reg.installing;
          worker.addEventListener('statechange', () => { window.installState = worker.state; });
        }, {once: true});
        await reg.update();
    }""")
    page.wait_for_function("window.installState === 'redundant'")
    assert not page.evaluate("id => caches.has('toddler:/sub/:release-' + id)", new)
    page.context.set_offline(True)
    page.reload()
    _ready(page)
    assert _release_id(page) == old and page.locator(".draw-stage canvas").count() == 1

    shutil.copyfile(server["app_dir"] / "app.css", server["out"] / "app.css")
    page.context.set_offline(False)
    page.evaluate("navigator.serviceWorker.getRegistration().then(r => r.update())")
    assert _wait_for_waiting_worker(page)
    assert _release_id(page) == old
    page.context.set_offline(True)
    page.locator('[data-act="home"]').click()
    page.wait_for_function("id => document.querySelector('.release-tag')?.textContent.startsWith(id)",
                           arg=new[:6])
    assert _release_id(page) == new


@static_host
def test_fresh_mixed_install_marks_only_verified_page(server, page):
    new = _mixed_css(server)
    page.add_init_script("""window.startedControlled = !!navigator.serviceWorker.controller;
        Object.defineProperty(navigator, 'standalone', {value: true});""")
    page.goto(server["base"] + "/")
    _ready(page)
    _until(page, """async () => (await import('./js/main.js')).swStatus().lastCheck === 'failed'""")
    assert not page.evaluate("!!navigator.serviceWorker.controller")
    assert "✓" not in page.locator(".release-tag").inner_text()
    page.wait_for_function("document.querySelector('.release-tag').textContent.endsWith('!')")   # stopped, not "…"
    # The complete release installs while the app is on Home: the page that wasn't loaded from the
    # worker reloads onto it at once (a parent waiting for the ✓ sees it), and only then shows ✓.
    page.evaluate("window.firstPage = true")
    shutil.copyfile(server["app_dir"] / "app.css", server["out"] / "app.css")
    page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    _controlled(page)
    page.wait_for_function("document.querySelector('.release-tag')?.textContent.includes('✓')")
    assert page.evaluate("!window.firstPage && window.startedControlled")
    assert _release_id(page) == new


@static_host
def test_home_reloads_when_claim_precedes_main(server, page):
    index = server["app_dir"] / "index.html"
    # Preserve the inline controller snapshot, then delay main's listener until after the claim.
    index.write_text(index.read_text().replace('<script type="module" src="js/main.js"></script>', """
        <script type="module">
          if (!window.pageController) {
            const sw = navigator.serviceWorker;
            const claim = new Promise(resolve => sw.addEventListener('controllerchange', resolve, {once: true}));
            await sw.register('sw.js');
            await claim;
            sessionStorage.setItem('claimedBeforeMain', 'yes');
          }
          await import('./js/main.js');
        </script>"""))
    build_site(server["out"], server["pack"], app_dir=server["app_dir"])
    page.add_init_script("Object.defineProperty(navigator, 'standalone', {value: true});")
    page.goto(server["base"] + "/")
    _controlled(page)
    assert page.evaluate("sessionStorage.getItem('claimedBeforeMain') === 'yes'")
    page.wait_for_function("document.querySelector('.release-tag')?.textContent.includes('✓')")


@static_host
def test_first_install_away_from_home_waits_for_home(server, page):
    """A first install that finishes during a lesson doesn't reload it; Home does, then shows ✓."""
    page.add_init_script("Object.defineProperty(navigator, 'standalone', {value: true});")
    server["allow_audio"].clear()
    try:
        page.goto(server["base"] + "/#/draw")
        _ready(page)
        assert page.evaluate("!navigator.serviceWorker.controller && !window.pageController")
        page.evaluate("""() => {
            window.firstPage = document;
            document.querySelector('[data-act="home"]').addEventListener('click', () => {
                sessionStorage.setItem('leftOriginalDrawing', 'yes');
            }, {capture: true, once: true});
        }""")
    finally:
        server["allow_audio"].set()
    page.wait_for_function("!!navigator.serviceWorker.controller", timeout=15000)
    _until(page, "import('./js/main.js').then(m => m.swStatus().switching)")
    assert page.evaluate("window.firstPage === document")          # the drawing wasn't interrupted
    page.locator('[data-act="home"]').click()
    _controlled(page)
    assert page.evaluate("!window.firstPage && sessionStorage.getItem('leftOriginalDrawing') === 'yes'")
    page.wait_for_function("document.querySelector('.release-tag')?.textContent.includes('✓')")


@static_host
def test_sibling_scopes_survive_update_and_cold_relaunch(server):
    from playwright.sync_api import sync_playwright

    root = server["out"].parent
    origin = server["base"].rsplit("/", 1)[0]
    app, pack = server["app_dir"], server["pack"]
    old = build_site(root / "a", pack, app_dir=app)["id"]
    assert build_site(root / "b", pack, app_dir=app)["id"] == old
    profile = str(server["tmp"] / "siblings")
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(profile, viewport=LANDSCAPE)
        page = ctx.pages[0]
        for scope in ("a", "b"):
            page.goto(f"{origin}/{scope}/")
            _ready(page)
            _controlled(page)
        page.evaluate("caches.open('release-another-project').then(() => true)")
        page.goto(origin + "/a/#/draw")
        _ready(page)
        css = app / "app.css"
        css.write_bytes(css.read_bytes() + b"\n/* changed only in a */\n")
        new = build_site(root / "a", pack, app_dir=app)["id"]
        page.evaluate("navigator.serviceWorker.getRegistration().then(r => r.update())")
        assert _wait_for_waiting_worker(page)
        page.locator('[data-act="home"]').click()
        page.wait_for_function("id => document.querySelector('.release-tag')?.textContent.startsWith(id)",
                               arg=new[:6])
        names = page.evaluate("caches.keys()")
        assert set(names) == {f"toddler:/a/:release-{new}", f"toddler:/b/:release-{old}", "release-another-project"}
        ctx.close()

        ctx = p.chromium.launch_persistent_context(profile, viewport=LANDSCAPE, offline=True)
        page = ctx.pages[0]
        for scope, expected in (("a", new), ("b", old)):
            page.goto(f"{origin}/{scope}/index.html")
            _ready(page)
            assert _release_id(page) == expected
            assert page.locator(".home .tile").count() == 6               # Number play: hosted voices
        ctx.close()


def _plays_en(page):
    return [[c.split("/", 1)[1] for c in seq] for seq in page.evaluate("window.__plays")]


@static_host
def test_teens_count_the_first_ten_then_say_the_total_and_ten_and_some_more(server, page):
    page.add_init_script("window.__plays = []")
    _home(page, server)
    page.evaluate("localStorage.setItem('toddler.settings.v1', JSON.stringify({lang: 'en'}))")
    page.goto(server["base"] + "/#/area/numbers/1")
    _ready(page)
    expect(page.locator(".item-tile")).to_have_count(10)          # 11–20 on the second page
    page.goto(server["base"] + "/#/card/num.14")
    _ready(page)
    page.evaluate("window.__plays = []")
    frames = page.locator(".ten-frame")
    expect(frames).to_have_count(2)
    first, second = frames.nth(0).locator(".count-obj"), frames.nth(1).locator(".count-obj")
    assert (first.count(), second.count()) == (10, 4)
    second.first.click(force=True)                                # the second ten waits: nothing
    assert page.evaluate("window.__plays") == [] and page.locator(".count-obj.counted").count() == 0
    for i in range(9):
        first.nth(i).click()
    assert all(second.nth(i).is_disabled() for i in range(4))   # still waiting after nine
    first.nth(9).click()
    expect(frames.nth(0)).to_have_class(re.compile(r"\bgroup-of-ten\b"))
    assert not any(second.nth(i).is_disabled() for i in range(4))
    for i in range(4):
        second.nth(i).click()
    plays = _plays_en(page)
    assert plays[:13] == [[f"num.{k}.en"] for k in range(1, 14)]
    assert plays[13] == ["count.14.en", "teen.14.en"]             # "fourteen cookies… ten and four more"
    count = page.evaluate("window.__plays.length")
    first.nth(3).click()                                          # done: any object says it all again
    assert page.evaluate("window.__plays.length") == count + 1
    assert _plays_en(page)[-1] == ["count.14.en", "teen.14.en"]


@static_host
def test_twenties_and_thirties_count_a_frame_at_a_time(server, page):
    page.add_init_script("window.__plays = []")
    _home(page, server)
    page.evaluate("localStorage.setItem('toddler.settings.v1', JSON.stringify({lang: 'both'}))")
    for p, first_item in ((2, "num.21"), (3, "num.31")):          # 21–30 and 31–40 on pages of their own
        page.goto(server["base"] + f"/#/area/numbers/{p}")
        _ready(page)
        expect(page.locator(".item-tile")).to_have_count(10)
        assert page.locator(".item-tile").first.get_attribute("data-item") == first_item
    page.goto(server["base"] + "/#/card/num.24")
    _ready(page)
    page.evaluate("window.__plays = []")
    frames = page.locator(".ten-frame")
    expect(frames).to_have_count(3)
    objs = [frames.nth(i).locator(".count-obj") for i in range(3)]
    assert [o.count() for o in objs] == [10, 10, 4]
    for later in (objs[1], objs[2]):                              # the later tens wait: nothing
        later.first.click(force=True)
    assert page.evaluate("window.__plays") == [] and page.locator(".count-obj.counted").count() == 0
    for i in range(10):
        objs[0].nth(i).click()
    expect(frames.nth(0)).to_have_class(re.compile(r"\bgroup-of-ten\b"))
    assert not any(objs[1].nth(i).is_disabled() for i in range(10))
    assert all(objs[2].nth(i).is_disabled() for i in range(4))   # the third waits for the second
    objs[2].first.click(force=True)
    assert page.locator(".count-obj.counted").count() == 10
    for i in range(10):
        objs[1].nth(i).click()
    expect(frames.nth(1)).to_have_class(re.compile(r"\bgroup-of-ten\b"))
    assert not any(objs[2].nth(i).is_disabled() for i in range(4))
    for i in range(4):
        objs[2].nth(i).click()
    plays = _plays_en(page)
    assert plays[:23] == [[f"num.{k}.en", f"num.{k}.zh"] for k in range(1, 24)]
    # "twenty-four pigs… twenty and four more", then 二十四隻豬…二十隻，再加四隻
    assert plays[23] == ["count.24.en", "teen.24.en", "count.24.zh", "teen.24.zh"]
    assert "group-of-ten" not in (frames.nth(2).get_attribute("class") or "")


@static_host
def test_forty_wakes_each_frame_in_turn_and_outlines_all_four_tens(server, page):
    page.add_init_script("window.__plays = []")
    _home(page, server)
    page.evaluate("localStorage.setItem('toddler.settings.v1', JSON.stringify({lang: 'en'}))")
    page.goto(server["base"] + "/#/area/numbers/3")               # 31–40
    _ready(page)
    page.locator('.tile[data-item="num.40"]').click()
    frames = page.locator(".ten-frame")
    expect(frames).to_have_count(4)
    objs = [frames.nth(i).locator(".count-obj") for i in range(4)]
    assert [o.count() for o in objs] == [10, 10, 10, 10]
    page.evaluate("window.__plays = []")
    for f in range(3):
        for i in range(10):
            assert all(objs[3].nth(k).is_disabled() for k in range(10)), (f, i)   # the fourth waits through 29
            objs[f].nth(i).click()
    assert not any(objs[3].nth(k).is_disabled() for k in range(10))           # and wakes at 30
    for i in range(10):
        objs[3].nth(i).click()
    for f in range(4):                                            # all four tens outlined, the last too
        expect(frames.nth(f)).to_have_class(re.compile(r"\bgroup-of-ten\b"))
    page.wait_for_timeout(250)                                    # the outline's 200 ms fade
    done = page.evaluate("getComputedStyle(document.body).getPropertyValue('--done').trim()")
    border = page.evaluate("color => { const probe = document.createElement('i'); probe.style.color = color;"
                           " document.body.append(probe); const c = getComputedStyle(probe).color; probe.remove();"
                           " return c; }", done)
    assert [frames.nth(f).evaluate("e => getComputedStyle(e).borderTopColor") for f in range(4)] == [border] * 4
    plays = _plays_en(page)
    assert plays[:39] == [[f"num.{k}.en"] for k in range(1, 40)]
    assert plays[39] == ["count.40.en", "teen.40.en"]             # "forty leaves… thirty and ten more"
    count = page.evaluate("window.__plays.length")
    objs[1].nth(4).click()                                        # done: any object says it again
    assert page.evaluate("window.__plays.length") == count + 1
    assert _plays_en(page)[-1] == ["count.40.en", "teen.40.en"]
    page.locator('[data-act="recount"]').click()                  # count again: the later tens wait again
    expect(page.locator(".count-obj.counted")).to_have_count(0)
    expect(page.locator(".group-of-ten")).to_have_count(0)
    assert page.locator(".ten-frame").nth(0).evaluate("e => getComputedStyle(e).borderTopColor") != border
    assert all(page.locator(".ten-frame").nth(f).locator(".count-obj").nth(0).is_disabled() for f in (1, 2, 3))
    page.locator('[data-act="trace"]').click()                    # trace 40, then back to its card and page
    page.wait_for_function("location.hash === '#/trace/num.40'")
    page.locator('[data-act="back"]').click()
    page.wait_for_function("location.hash === '#/card/num.40'")
    page.locator('[data-act="back"]').click()
    page.wait_for_function("location.hash === '#/area/numbers/3'")


@static_host
def test_ten_is_outlined_when_full_and_forty_scrolls_in_a_short_window(server, page):
    _home(page, server)
    page.goto(server["base"] + "/#/card/num.10")
    _ready(page)
    objs = page.locator(".count-obj")
    for i in range(9):
        objs.nth(i).click()
    assert "group-of-ten" not in (page.locator(".ten-frame").get_attribute("class") or "")
    objs.nth(9).click()                                           # a full ten is outlined, even on its own
    expect(page.locator(".ten-frame")).to_have_class(re.compile(r"\bgroup-of-ten\b"))
    # A Safari tab with its toolbars on the 768 × 1024 iPad: too short for four frames at 88 pt. The
    # card scrolls inside its body, so nothing covers the bar, and every counter can still be reached.
    page.set_viewport_size({"width": 768, "height": 900})
    page.goto(server["base"] + "/#/card/num.40")
    _ready(page)
    bar = page.locator(".bar").bounding_box()
    body = page.locator(".card-body")
    assert body.evaluate("e => e.scrollHeight > e.clientHeight")
    top = body.bounding_box()["y"]
    assert top >= bar["y"] + bar["height"] - 0.5
    first = page.locator(".count-obj").first.bounding_box()
    assert first["y"] >= top                                      # the first ten starts in view, not cut off
    for button in page.locator(".bar .round").all():              # the bar's buttons are on top, tappable
        b = button.bounding_box()
        hit = page.evaluate("([x, y]) => document.elementFromPoint(x, y)?.closest('.round')?.dataset.act",
                            [b["x"] + b["width"] / 2, b["y"] + b["height"] / 2])
        assert hit == button.get_attribute("data-act")
    # A finger swipe that starts on a counter scrolls the card and counts nothing; a tap then counts once.
    hand = _Hand(page)
    start = page.locator(".count-obj").nth(9).bounding_box()
    x, y = start["x"] + start["width"] / 2, start["y"] + start["height"] / 2
    hand.drag([((x, y), (x, y - 300))], steps=12)
    page.wait_for_timeout(300)
    scrolled = body.evaluate("e => e.scrollTop")
    assert scrolled > 50, scrolled
    assert page.locator(".count-obj.counted").count() == 0
    first = page.locator(".count-obj").first.bounding_box()
    hand.tap(first["x"] + first["width"] / 2, max(first["y"], top) + 20)
    expect(page.locator(".count-obj.counted")).to_have_count(1)
    body.evaluate("e => { e.scrollTop = e.scrollHeight; }")
    box = page.locator(".count-obj").last.bounding_box()
    assert box["y"] + box["height"] <= 900.5 and box["y"] >= top       # the last ten can be reached
    page.locator('[data-act="recount"]').click()                  # count again: back to the first ten
    assert body.evaluate("e => e.scrollTop") == 0
    assert page.locator(".count-obj").first.bounding_box()["y"] >= top


@static_host
def test_bears_bowl_asks_only_after_a_tap_and_fills_when_it_matches(server, page):
    page.add_init_script("window.__plays = []; window.__started = []")
    _home(page, server)
    page.evaluate("localStorage.setItem('toddler.settings.v1', JSON.stringify({lang: 'en', bowl: 3}))")
    page.goto(server["base"] + "/#/play/bowl")                    # straight to the address: silent
    _ready(page)
    page.wait_for_selector(".berry-supply .berry")
    page.wait_for_timeout(300)
    assert page.evaluate("window.__plays") == []
    expect(page.locator(".berry-supply .berry")).to_have_count(5)  # two more than the largest request
    page.goto(server["base"] + "/#/")
    _ready(page)
    page.locator('.tile[data-area="play"]').click()
    page.locator('.tile[data-activity="bowl"]').click()           # from the tile: Bear asks
    page.wait_for_selector(".berry-supply .berry")
    n = int(page.locator('[data-act="sign"]').text_content())
    assert 1 <= n <= 3
    assert _plays_en(page)[-1] == [f"bowl.ask.{n}.en"]
    for k in range(1, n + 1):
        page.locator(".berry-supply .berry").first.click()
        assert _plays_en(page)[-1] == [f"num.{k}.en"]              # the running count
    counting = lambda k: [f"num.{j}.en" for j in range(1, k + 1)]  # noqa: E731
    # Bear takes the bowl: he counts it aloud, marking each strawberry, and names the total. A match
    # fills the bowl as the total is said.
    page.locator('[data-act="bear"]').click()
    assert _plays_en(page)[-1] == counting(n) + [f"bowl.has.{n}.en"]
    expect(page.locator(".berry-bowl")).to_have_class(re.compile(r"\bfound\b"))
    expect(page.locator(".berry-bowl .berry.counted")).to_have_count(n)
    page.locator(".berry-bowl .berry").first.click()              # one back: no longer a match
    expect(page.locator(".berry-bowl")).not_to_have_class(re.compile(r"\bfound\b"))
    assert page.locator(".berry.counted").count() == 0            # a change clears Bear's count
    page.locator('[data-act="bear"]').click()                     # too few: he counts, then asks again
    assert _plays_en(page)[-1] == counting(n - 1) + [f"bowl.has.{n - 1}.en", f"bowl.ask.{n}.en"]
    page.locator(".berry-supply .berry").first.click()
    page.locator(".berry-supply .berry").first.click()            # one too many: the same
    before = page.evaluate("window.__started.length")
    page.locator('[data-act="bear"]').click()
    expected = counting(n + 1) + [f"bowl.has.{n + 1}.en", f"bowl.ask.{n}.en"]
    assert _plays_en(page)[-1] == expected
    # Marked one at a time as each number is said, not all at once, and the request really plays. (A
    # strawberry's own clip may start just before Bear's sequence, so only the tail is Bear's.)
    page.wait_for_function("document.querySelectorAll('.berry.counted').length === 1")
    page.wait_for_function(f"window.__started.slice({before}).some((id) => id.endsWith('bowl.ask.{n}.en'))")
    started = [s.split("/")[-1] for s in page.evaluate("window.__started")[before:]]
    assert started[-len(expected):] == expected
    assert page.locator(".berry-bowl .berry.counted").count() == n + 1 and page.locator(".berry-bowl.found").count() == 0
    page.locator(".berry-bowl .berry").first.click()              # back to the match
    page.locator('[data-act="bear"]').click()
    expect(page.locator(".berry-bowl")).to_have_class(re.compile(r"\bfound\b"))
    before = page.evaluate("window.__started.length")
    page.locator('[data-act="bear"]').click()                     # handed over again: counts afresh
    assert page.locator(".berry-bowl.found").count() == 0         # unfilled until the new total
    page.wait_for_function(f"window.__started.slice({before}).some((id) => id.endsWith('bowl.has.{n}.en'))")
    assert [s.split("/")[-1] for s in page.evaluate("window.__started")[before:]][-(n + 1):] == counting(n) + [f"bowl.has.{n}.en"]
    expect(page.locator(".berry-bowl")).to_have_class(re.compile(r"\bfound\b"))
    page.locator('[data-act="sign"]').click()                     # the sign repeats the request
    assert _plays_en(page)[-1] == [f"bowl.ask.{n}.en"]
    page.locator('[data-act="next"]').click()                     # a new round: an empty bowl
    m = int(page.locator('[data-act="sign"]').text_content())
    assert m != n and page.locator(".berry-bowl .berry").count() == 0
    assert _plays_en(page)[-1] == [f"bowl.ask.{m}.en"]


# The test tones last 0.3 s, too short to tap during. Here a clip can be held playing (looped until
# released), and a clip's download held back, so each tap lands at a known point.
_HOLD_AUDIO = """
window.__plays = []; window.__started = []; window.__cut = [];
window.__looping = false;
const start = AudioBufferSourceNode.prototype.start;
AudioBufferSourceNode.prototype.start = function (...args) {
  if (window.__looping && this.buffer && this.buffer.length > 1) { this.loop = true; window.__looped = this; }
  return start.apply(this, args);
};
window.__release = () => { window.__looping = false; if (window.__looped) window.__looped.loop = false; };
const fetchNow = window.fetch;
window.__gate = null;   // {part, waiting, open}: a download whose address contains part waits for open()
window.fetch = function (url, ...rest) {
  const gate = window.__gate;
  if (!gate || !String(url).includes(gate.part)) return fetchNow.call(window, url, ...rest);
  return new Promise((resolve) => { gate.waiting = true; gate.open = () => resolve(fetchNow.call(window, url, ...rest)); });
};
"""


@static_host
def test_bears_bowl_quiet_says_nothing_as_strawberries_go_in(server, page):
    """Quiet (asked for on 2026-12-11): taps say nothing and leave a question playing; Bear still checks."""
    page.add_init_script(_HOLD_AUDIO)
    _home(page, server)
    page.evaluate("localStorage.setItem('toddler.settings.v1', JSON.stringify({lang: 'en', bowl: 3}))")
    page.reload()
    _ready(page)
    _open_parent(page)                                            # Count aloud is the default
    quiet = page.locator('.seg[data-setting="berries"] button[data-value="quiet"]')
    expect(page.locator('.seg[data-setting="berries"] button[data-value="count"]')).to_have_attribute("aria-pressed", "true")
    quiet.click()
    expect(quiet).to_have_attribute("aria-pressed", "true")
    page.locator('[data-act="done"]').click()
    page.wait_for_selector('.tile[data-area="play"]')
    page.goto(server["base"] + "/#/play/bowl")                    # straight to the address: no question yet
    page.wait_for_selector(".berry-supply .berry")
    n = int(page.locator('[data-act="sign"]').text_content())
    counting = lambda k: [f"num.{j}.en" for j in range(1, k + 1)]  # noqa: E731
    started = lambda: [c.split("/")[-1] for c in page.evaluate("window.__started")]  # noqa: E731

    # One too few, all silent. Bear counts, says the total, then asks again. His question's download is
    # held back: a tap then (his count is over) leaves the question to play once it arrives.
    for _ in range(n - 1):
        page.locator(".berry-supply .berry").first.click()
    assert page.evaluate("window.__plays") == []
    page.evaluate(f"window.__gate = {{part: 'bowl.ask.{n}.en'}}")
    page.locator('[data-act="bear"]').click()
    assert _plays_en(page)[-1] == counting(n - 1) + [f"bowl.has.{n - 1}.en", f"bowl.ask.{n}.en"]
    page.wait_for_function("window.__gate.waiting === true")
    assert started()[-1] == f"bowl.has.{n - 1}.en"
    page.locator(".berry-supply .berry").first.click()            # now n in the bowl
    page.evaluate("window.__gate.open()")
    page.wait_for_function(f"window.__started.at(-1).endsWith('bowl.ask.{n}.en')")
    assert page.evaluate("window.__cut") == [] and len(page.evaluate("window.__plays")) == 1

    # A question held playing: a tap leaves it playing and says nothing.
    page.evaluate("window.__looping = true")
    before = len(started())
    page.locator('[data-act="ask"]').click()
    page.wait_for_function(f"window.__started.length === {before + 1}")
    assert started()[-1] == f"bowl.ask.{n}.en"
    cut = page.evaluate("window.__cut.length")                   # (the ear may have cut the last question)
    page.locator(".berry-supply .berry").first.click()            # n + 1 in the bowl (a tap acts at once)
    assert page.evaluate("window.__cut.length") == cut and len(page.evaluate("window.__plays")) == 2
    page.evaluate("window.__release()")

    # Bear's count held at "one": a tap stops it, clears his marks, and nothing else is said.
    page.evaluate("window.__looping = true")
    page.locator('[data-act="bear"]').click()
    page.wait_for_function("document.querySelectorAll('.berry.counted').length === 1")
    assert started()[-1] == "num.1.en"
    cut = page.evaluate("window.__cut.length")
    page.evaluate("window.__ended = false; window.__looped.addEventListener('ended', () => { window.__ended = true; })")
    page.locator(".berry-bowl .berry").last.click()               # back to n
    page.wait_for_function("window.__ended", timeout=5000)        # still looping: only a stop ends it
    assert page.evaluate(f"window.__cut.slice({cut})") == ["en-jenny/num.1.en"]
    page.evaluate("window.__release()")
    stopped = len(started())
    page.wait_for_timeout(600)                                    # (and his "two" never comes)
    assert len(started()) == stopped and page.locator(".berry.counted").count() == 0
    assert len(page.evaluate("window.__plays")) == 3

    # The match: Bear counts and the bowl fills, as with Count aloud.
    page.locator('[data-act="bear"]').click()
    assert _plays_en(page)[-1] == counting(n) + [f"bowl.has.{n}.en"]
    expect(page.locator(".berry-bowl")).to_have_class(re.compile(r"\bfound\b"))
    assert started()[-(n + 1):] == counting(n) + [f"bowl.has.{n}.en"]


@static_host
@pytest.mark.parametrize("berries", ["count", "quiet"])
def test_bears_bowl_after_a_match_waits_for_bears_check(server, page, berries):
    """After a match (asked for on 2026-12-11): › waits until Bear has counted the right number."""
    page.add_init_script(_HOLD_AUDIO)
    _home(page, server)
    page.evaluate(f"localStorage.setItem('toddler.settings.v1', JSON.stringify({{lang: 'en', bowl: 3, berries: '{berries}'}}))")
    page.reload()
    _ready(page)
    _open_parent(page)                                            # Any time is the default
    after = page.locator('.seg[data-setting="bowlnext"] button[data-value="match"]')
    expect(page.locator('.seg[data-setting="bowlnext"] button[data-value="any"]')).to_have_attribute("aria-pressed", "true")
    after.click()
    expect(after).to_have_attribute("aria-pressed", "true")
    page.locator('[data-act="done"]').click()
    page.locator('.tile[data-area="play"]').click()
    page.locator('.tile[data-activity="bowl"]').click()
    page.wait_for_selector(".berry-supply .berry")
    n = int(page.locator('[data-act="sign"]').text_content())
    nxt = page.locator('[data-act="next"]')
    assert nxt.is_disabled()
    assert page.evaluate("getComputedStyle(document.querySelector('[data-act=\"next\"]')).opacity") == "0.35"
    for _ in range(n):
        page.locator(".berry-supply .berry").first.click()
    assert nxt.is_disabled()                                      # the right number, but not yet checked

    def bear_held_on_one():
        page.evaluate("window.__looping = true")
        page.locator('[data-act="bear"]').click()
        page.wait_for_function("document.querySelectorAll('.berry.counted').length === 1")

    # Bear's count stopped by a change, at the right number or not: › still waits.
    bear_held_on_one()
    assert nxt.is_disabled()
    page.evaluate("window.__looping = false")
    page.locator(".berry-supply .berry").first.click()            # n + 1
    page.evaluate("window.__release()")
    assert nxt.is_disabled()
    page.locator(".berry-bowl .berry").last.click()               # back to n, unchecked
    assert nxt.is_disabled()
    # Held on "one", › waits; it comes on as he says the matching total.
    bear_held_on_one()
    assert nxt.is_disabled()
    page.evaluate("window.__release()")
    page.wait_for_function(f"window.__started.at(-1).endsWith('bowl.has.{n}.en')")
    assert nxt.is_enabled() and page.locator(".berry-bowl.found").count() == 1
    # The same bowl again: › stays on all through his count.
    bear_held_on_one()
    assert nxt.is_enabled()
    page.evaluate("window.__release()")
    page.wait_for_function(f"window.__started.at(-1).endsWith('bowl.has.{n}.en')")
    assert nxt.is_enabled()
    # Too few: he counts and asks again, and › waits; putting the last one back isn't enough.
    page.locator(".berry-bowl .berry").last.click()
    assert nxt.is_disabled()
    page.locator('[data-act="bear"]').click()
    page.wait_for_function(f"window.__started.at(-1).endsWith('bowl.ask.{n}.en')")
    assert nxt.is_disabled()
    page.locator(".berry-supply .berry").first.click()
    assert nxt.is_disabled()
    page.locator('[data-act="bear"]').click()
    expect(nxt).to_be_enabled()
    nxt.click()                                                   # a new request, and › waits for it
    m = int(page.locator('[data-act="sign"]').text_content())
    assert m != n and _plays_en(page)[-1] == [f"bowl.ask.{m}.en"]
    assert nxt.is_disabled()
    expect(page.locator('[data-act="back"]')).to_be_enabled()     # leaving is always open
    expect(page.locator('[data-act="home"]')).to_be_enabled()


@static_host
def test_a_held_sequence_waits_for_a_lift_that_can_play_it(server, page):
    """A tap whose audio can't start yet holds Bear's count for the next lift (within 6 s). If that lift
    still can't start audio, it stays held for the one after, instead of being dropped."""
    page.add_init_script("""
      window.__plays = []; window.__started = []; window.__stuck = false;
      const AC = window.AudioContext;
      const state = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'state').get;
      Object.defineProperty(BaseAudioContext.prototype, 'state', {
        configurable: true, get() { return window.__stuck ? 'suspended' : state.call(this); } });
      const resume = AC.prototype.resume;
      AC.prototype.resume = function () { return window.__stuck ? Promise.resolve() : resume.call(this); };
    """)
    _home(page, server)
    page.evaluate("localStorage.setItem('toddler.settings.v1', JSON.stringify({lang: 'en', bowl: 3}))")
    page.goto(server["base"] + "/#/play/bowl")
    _ready(page)
    page.wait_for_selector(".berry-supply .berry")
    page.locator(".berry-supply .berry").first.click()            # audio running: "one"
    page.wait_for_function("window.__started.length === 1")
    page.evaluate("window.__stuck = true")                        # as after backgrounding on the iPad
    page.locator('[data-act="bear"]').click()                     # held: nothing starts
    page.wait_for_timeout(1100)                                   # the resume counts as failed after 1 s
    sign = page.locator('[data-act="sign"]').bounding_box()
    gap = (sign["x"] + sign["width"] / 2, sign["y"] + sign["height"] + 6)   # bare paper under the sign
    page.mouse.click(*gap)                                        # a lift that still can't start audio
    assert page.evaluate("window.__started.length") == 1
    page.evaluate("window.__stuck = false")
    page.mouse.click(*gap)                                        # this one can: Bear counts
    n = int(page.locator('[data-act="sign"]').text_content())
    expected = ["num.1.en", "bowl.has.1.en"] + ([] if n == 1 else [f"bowl.ask.{n}.en"])
    page.wait_for_function(f"window.__started.length === {1 + len(expected)}")
    assert [c.split("/")[-1] for c in page.evaluate("window.__started")][1:] == expected


@static_host
def test_which_has_more_asks_after_a_tap_and_the_larger_row_fills(server, page):
    page.add_init_script("window.__plays = []")
    _home(page, server)
    page.evaluate("localStorage.setItem('toddler.settings.v1', JSON.stringify({lang: 'en'}))")
    page.goto(server["base"] + "/#/play/compare")                 # straight to the address: silent
    _ready(page)
    page.wait_for_selector(".compare-row span")
    page.wait_for_timeout(300)
    assert page.evaluate("window.__plays") == []
    page.goto(server["base"] + "/#/")
    _ready(page)
    page.locator('.tile[data-area="play"]').click()
    page.locator('.tile[data-activity="compare"]').click()        # from the tile: the question
    page.wait_for_selector(".compare-row span")
    assert _plays_en(page)[-1] == ["more.ask.en"]
    rows = page.locator(".compare-row")
    seen = set()
    for _ in range(3):
        counts = [rows.nth(i).locator("span").count() for i in (0, 1)]
        small, big = sorted(counts)
        assert small != big and big <= 6 and big >= 1.5 * small, counts
        seen.add((small, big))
        b, s = (0, 1) if counts[0] > counts[1] else (1, 0)
        # Lined up from the left: the rows' pictures share columns, so the extras have no partner.
        lefts = [rows.nth(i).locator("span").evaluate_all("els => els.map((e) => e.getBoundingClientRect().left)")
                 for i in (0, 1)]
        assert lefts[s] == pytest.approx(lefts[b][:small], abs=0.5), lefts
        rows.nth(s).click()                                       # the other row: its number, no mark
        assert _plays_en(page)[-1] == [f"num.{small}.en"]
        assert page.locator(".compare-row.found").count() == 0
        rows.nth(b).click()
        assert _plays_en(page)[-1] == [f"more.is.{big}.en"]
        expect(rows.nth(b)).to_have_class(re.compile(r"\bfound\b"))
        rows.nth(s).click()                                       # the green stays until the next round
        expect(rows.nth(b)).to_have_class(re.compile(r"\bfound\b"))
        page.locator('[data-act="ask"]').click()
        assert _plays_en(page)[-1] == ["more.ask.en"]
        before = page.evaluate("window.__plays.length")
        page.locator('[data-act="next"]').click()                 # new rows, and the question
        assert page.evaluate("window.__plays.length") == before + 1 and _plays_en(page)[-1] == ["more.ask.en"]
        assert page.locator(".compare-row.found").count() == 0
    assert len(seen) == 3                                         # no pair twice within a deck
    page.evaluate("localStorage.setItem('toddler.settings.v1', JSON.stringify({lang: 'both'}))")
    page.reload()
    _ready(page)
    page.wait_for_selector(".compare-row span")
    page.wait_for_timeout(300)
    assert page.evaluate("window.__plays") == []                  # a reload is silent
    counts = [rows.nth(i).locator("span").count() for i in (0, 1)]
    rows.nth(0 if counts[0] > counts[1] else 1).click()
    big = max(counts)
    assert [c.split("/")[-1] for c in page.evaluate("window.__plays.at(-1)")] == [f"more.is.{big}.en", f"more.is.{big}.zh"]
    # Split View: a row of six still fits, its pictures smaller, the row still a big target.
    page.set_viewport_size({"width": 507, "height": 820})
    for _ in range(12):
        if max(rows.nth(i).locator("span").count() for i in (0, 1)) == 6:
            break
        page.locator('[data-act="next"]').click()
    assert max(rows.nth(i).locator("span").count() for i in (0, 1)) == 6, "no row of six to measure"
    fit = page.evaluate("""[...document.querySelectorAll('.compare-row')].map((r) => {
        const b = r.getBoundingClientRect();
        return { row: [b.left, b.right, b.height], pics: [...r.children].map((p) => p.getBoundingClientRect().right) }; })""")
    for r in fit:
        assert r["row"][0] >= 0 and r["row"][1] <= 507 and r["row"][2] >= 88, fit
        assert all(x <= r["row"][1] for x in r["pics"]), fit


@static_host
def test_the_pond_says_one_more_and_one_fewer_down_to_zero(server, page):
    page.add_init_script("window.__plays = []")
    _home(page, server)
    page.evaluate("localStorage.setItem('toddler.settings.v1', JSON.stringify({lang: 'en'}))")
    page.goto(server["base"] + "/#/play/pond")
    _ready(page)
    page.wait_for_selector(".duck-pond")
    assert page.evaluate("window.__plays") == []
    start = page.locator(".duck-pond .present").count()
    assert 1 <= start <= 5
    amount = lambda k: "count.3.en" if k == 3 else f"ducks.{k}.en"   # noqa: E731  (three ducks: the 3 card's clip)
    page.locator('[data-act="more"]').click()
    assert _plays_en(page)[-1] == ["pond.more.en", amount(start + 1)]
    for k in range(start, -1, -1):
        page.locator('[data-act="fewer"]').click()
        assert _plays_en(page)[-1] == ["pond.fewer.en", amount(k)]
    expect(page.locator('[data-act="fewer"]')).to_be_disabled()   # none left to take out
    count = page.evaluate("window.__plays.length")
    page.locator(".duck-pond").click()
    assert _plays_en(page)[-1] == [amount(0)] and page.evaluate("window.__plays.length") == count + 1
    for k in range(1, 11):
        page.locator('[data-act="more"]').click()
    assert page.locator(".duck-pond .present").count() == 10
    expect(page.locator('[data-act="more"]')).to_be_disabled()
    page.evaluate("localStorage.setItem('toddler.settings.v1', JSON.stringify({lang: 'both'}))")
    page.reload()
    _ready(page)
    page.wait_for_selector(".duck-pond")
    k = page.locator(".duck-pond .present").count()
    page.locator('[data-act="fewer"]').click()                    # each language whole in turn
    assert _plays_en(page)[-1] == ["pond.fewer.en", amount(k - 1), "pond.fewer.zh", amount(k - 1)[:-3] + ".zh"]


def _bus(page):
    """The round: the route asked for (kept for the tests; nothing shows it), the road as drawn (its phase and buses, x
    from the lane's left), the board (every route's minutes, None for one out, and status; `eta` the running routes'
    minutes), the stop, and whether the bus button and › are faded."""
    return page.evaluate("""() => {
        const lane = document.querySelector('.bus-lane'), l = lane.getBoundingClientRect();
        const buses = [...lane.querySelectorAll('.bus-vehicle')].map((b) => { const r = b.getBoundingClientRect();
            return { route: b.dataset.route, leaving: b.classList.contains('leaving'), x: r.left - l.left, w: r.width,
                     at: b.classList.contains('at-stop'), open: b.classList.contains('open') }; });
        const stop = document.querySelector('.bus-stop');
        const board = stop.dataset.board.split(' ').map((r) => r.split(':'))
            .map(([k, m, s]) => [k, m === 'null' ? null : Number(m), s || null]);
        return { phase: lane.dataset.phase, lane: l.width, wanted: document.querySelector('.bus-body').dataset.wanted,
                 buses, bus: buses.find((b) => !b.leaving) ?? null,
                 board, eta: Object.fromEntries(board.filter(([, m]) => m !== null).map(([k, m]) => [k, m])),
                 stop: document.querySelector('.bus-body').dataset.stopId,
                 next_bus: document.querySelector('.bus-next')?.disabled ?? null,
                 next_round: document.querySelector('[data-act="next"]').disabled };
    }""")


def _tap(page, selector):
    """A finger tap on the part of the element in sight (a bus may be half off the road). Mouse input doesn't wait for a
    moving target to settle, and works with the page clock paused."""
    x, y = page.evaluate("""(sel) => {
        const e = document.querySelector(sel).getBoundingClientRect();
        const lane = e.width && document.querySelector(sel).closest('.bus-lane')?.getBoundingClientRect();
        const left = Math.max(e.left, lane ? lane.left : 0), right = Math.min(e.right, lane ? lane.right : innerWidth);
        return [(left + right) / 2, (e.top + e.bottom) / 2]; }""", selector)
    page.mouse.click(x, y)


def _plays(page):
    return page.evaluate("window.__plays.length")


_LED_BOARD = """async () => {
  const { ledText } = await import(new URL('js/led.js', document.baseURI));
  const s = document.querySelector('.bus-stop svg'), boards = s.querySelectorAll(':scope > svg');
  const leds = [...boards[0].querySelectorAll('[data-led]')].filter((l) => !l.closest('.board-marquee')).map((l) => {
    const r = l.getBoundingClientRect(), d = [...l.querySelectorAll('path')].map((p) => p.getAttribute('d')).join('');
    return { text: l.dataset.led, dots: (d.match(/a/g) || []).length / 2, want: ledText(l.dataset.led).dots.length,
             left: r.left, right: r.right, top: r.top };
  });
  const m = boards[0].getScreenCTM();                              // the board's dot size and origin on screen
  const rows = [...boards[0].querySelectorAll(':scope > g')].map((g) => g.transform.baseVal.consolidate().matrix.f);
  return { view: s.getAttribute('viewBox'), boards: boards.length, leds, rows,
           box: [m.a, m.d, m.e, m.f].map((n) => Math.round(n * 100) / 100) };
}"""
_LED_SIGNS = """async () => {
  const { ledText } = await import(new URL('js/led.js', document.baseURI));
  return [...document.querySelectorAll('.bus [data-led]')].filter((l) => !l.closest('.bus-stop')).map((l) => {
    const d = [...l.querySelectorAll('path')], n = d.map((p) => p.getAttribute('d')).join('');
    return { where: l.closest('.bus-vehicle')?.dataset.route ?? null, text: l.dataset.led,
             dots: (n.match(/a/g) || []).length / 2, want: ledText(l.dataset.led, { big: true }).dots.length,
             colours: d.map((p) => p.getAttribute('fill')) };
  });
}"""
_SIGN = """() => {
  const g = document.querySelector('.board-marquee > g'), t = document.querySelector('.bus-stop [data-arrive]');
  if (!g || !t) return null;
  const m = g.transform.baseVal.consolidate();
  return { lead: g.getAttribute('visibility'), x: m ? m.matrix.e : null, lit: t.getAttribute('visibility') !== 'hidden',
           row: t.transform.baseVal.consolidate().matrix.f / 20, marquees: document.querySelectorAll('.board-marquee').length };
}"""


def _sign(page):
    """The board's sign for the bus coming now: the lead-in's visibility and x (dots from the status column's left),
    whether 即將進站 is lit in its place, and its row."""
    s = page.evaluate(_SIGN)
    assert s and s["marquees"] == 1, s
    return s


_ROUTE_SIGN = {"zhongxiao": "✕忠孝幹線", "dunhua": "✕敦化幹線", "262-shuttle": "262區"}
_ROUTE_LABEL = {"zhongxiao": "忠孝幹線", "dunhua": "敦化幹線", "262-shuttle": "262區"}


def _board_drawn(page):
    """The arrival board as drawn: its sign's viewBox, and each row's route and status as LED text. Every sign's dots
    are its bitmap's (none blank or missing), routes share one left edge and statuses one right edge (fixed columns)."""
    d = page.evaluate(_LED_BOARD)
    names, status = d["leds"][0::2], d["leds"][1::2]
    assert d["boards"] == 1 and all(x["dots"] == x["want"] > 0 for x in d["leds"]), d
    assert max(x["left"] for x in names) - min(x["left"] for x in names) < 0.5, d
    assert max(x["right"] for x in status) - min(x["right"] for x in status) < 0.5, d
    assert d["rows"] == [20 * (i // 2) for i in range(len(d["leds"]))], d          # a row every 20 dots, from the top
    return (d["view"], tuple(d["box"])), [x["text"] for x in names], [x["text"] for x in status]


_BUS_LABELS = {"Home", "Back to Number play", "Hear which bus to wait for", "Wait for another bus", "The bus", "Wave to the driver",
               "Next bus", "Tap the card on the reader"}


def _signs_drawn(page, buses):
    """Each bus's LED sign as drawn: the route as its bus shows it (a trunk line with its emblem), every dot of its
    doubled bitmap, a number in one colour and a trunk line in its name's and the emblem's. No other sign but the
    board's (_board_drawn), and only these words and labels: the round's bus is heard, not shown (2026-12-27)."""
    signs = page.evaluate(_LED_SIGNS)
    assert [(s["where"], s["text"]) for s in signs] == [(b, _ROUTE_SIGN.get(b, b)) for b in buses], signs
    words = page.evaluate("""() => { const el = document.querySelector('.bus');
        return { text: el.innerText.trim(), titles: el.querySelectorAll('[title], title, desc, [alt]').length,
                 labels: [...new Set([...el.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label')))].sort() }; }""")
    assert words["text"] == "✋" and words["titles"] == 0 and set(words["labels"]) <= _BUS_LABELS, words
    for s in signs:
        assert s["dots"] == s["want"] > 0, s
        assert len(set(s["colours"])) == (3 if s["text"].startswith("✕") else 1), s


def _board_text(board):
    """What the board should say for _bus()'s rows: the bus at the stop, minutes, or a status."""
    status = {"notyet": "尚未發車", "last": "末班車已過", "none": "今日未營運"}
    return ([_ROUTE_LABEL.get(k, k) for k, _, _ in board],
            [status[s] if s else f"{m}分" if m else "即將進站" for _, m, s in board])


_STOP_ROUTES = {"a": ["204", "212", "262", "262-shuttle", "299", "605", "zhongxiao"],
                "b": ["254", "262", "262-shuttle", "630", "688", "707", "905", "913", "dunhua"],
                "c": ["279", "282", "288", "306", "307", "652", "668", "675"]}


def _paused_on_the_picker(page, server, settings):
    page.clock.install(time="2026-01-01T00:00:00Z")
    _home(page, server)
    page.evaluate(f"localStorage.setItem('toddler.settings.v1', JSON.stringify({settings}))")
    page.goto(server["base"] + "/#/play/bus")                     # straight to the address: silent and still
    _ready(page)
    page.wait_for_selector(".bus-lane")
    page.clock.pause_at("2026-01-01T00:10:00Z")
    board = _bus(page)["board"]
    page.clock.run_for(6000)                                      # no tap: nothing changes
    r = _bus(page)
    assert page.evaluate("window.__plays") == [] and r["board"] == board and r["next_round"], r
    assert [k for k, _, _ in board] == _STOP_ROUTES[r["stop"]]    # every route at the stop, at once
    page.clock.resume()
    page.goto(server["base"] + "/#/")
    _ready(page)
    page.locator('.tile[data-area="play"]').click()
    page.wait_for_selector('.tile[data-activity="bus"]')
    page.clock.pause_at("2026-01-01T00:20:00Z")
    return r


@static_host
def test_bus_stop_bus_button_drives_a_bus_off_and_the_next_up_before_it_works_again(server, page):
    """Bus button, the default (asked for on 2026-12-16): the bus there pulls away as the next drives up, and the
    button stays faded until that bus has stopped. › waits for the catch. The board lists every route at once."""
    page.add_init_script("window.__plays = []")
    r = _paused_on_the_picker(page, server, "{lang: 'en'}")
    assert r["phase"] == "wait" and r["bus"] and r["next_bus"] is False         # a bus standing by the stop
    _tap(page, '.tile[data-activity="bus"]')
    _until(page, "!!document.querySelector('.bus-lane')")                      # from the tile: the question
    r = _bus(page)
    assert _plays_en(page)[-1] == [f"bus.ask.{r['wanted']}.en"]
    assert r["phase"] == "wait" and r["next_round"] and r["next_bus"] is False
    assert [k for k, _, _ in r["board"]] == _STOP_ROUTES[r["stop"]]
    assert r["eta"][r["bus"]["route"]] == 0 and sorted(r["eta"].values()).count(0) == 1
    first_two = sorted(r["eta"], key=r["eta"].get)[:2]
    assert r["wanted"] in first_two                               # a visit's first round: first or second
    one = _board_drawn(page)                                      # each row: the route, and its minutes or status
    assert one[1:] == _board_text(r["board"]), (one, r["board"])
    s = _sign(page)                                               # opening the screen: 即將進站 lit, no lead-in
    assert s["lead"] == "hidden" and s["lit"] and r["board"][int(s["row"])][0] == r["bus"]["route"], s
    page.clock.run_for(10000)                                     # no paging: it changes only when a bus comes
    assert _board_drawn(page) == one and _bus(page)["board"] == r["board"]
    wait_x = r["lane"] - r["bus"]["w"] - 12 - page.evaluate("Math.min(96, innerWidth * 0.1)")
    assert r["bus"]["x"] == pytest.approx(wait_x, abs=1)
    seen_wanted, signs, blinked = 0, set(), False
    for _ in range(12):                                           # wave at every other bus, and let the wanted one go
        r = _bus(page)
        _signs_drawn(page, [r["bus"]["route"]])                   # only the bus there shows a route, not the one asked for
        signs.add(r["bus"]["route"])
        n = _plays(page)
        _tap(page, ".bus-vehicle")                                # a tap on the bus says its number
        assert _plays(page) == n + 1 and _plays_en(page)[-1] == [f"bus.num.{r['bus']['route']}.en"]
        if r["bus"]["route"] != r["wanted"]:
            _tap(page, ".bus-wave")                               # the wrong bus: its number, nothing else
            assert _plays(page) == n + 2 and _plays_en(page)[-1] == [f"bus.num.{r['bus']['route']}.en"]
            assert _bus(page)["phase"] == "wait"
        else:
            seen_wanted += 1
        before = _plays(page)
        _tap(page, ".bus-next")                                   # silent; the bus pulls away, the next drives up
        a = _bus(page)
        assert a["phase"] == "arrive" and a["next_bus"] and [b["leaving"] for b in a["buses"]] == [True, False]
        gap = min(m for k, m in r["eta"].items() if k != r["bus"]["route"])
        assert a["bus"]["route"] == min((m, k) for k, m in r["eta"].items() if k != r["bus"]["route"])[1]
        assert all(a["eta"][k] == m - gap for k, m in r["eta"].items() if k != r["bus"]["route"]), (r, a)
        _tap(page, ".bus-next")                                   # quick taps while it drives do nothing
        assert _bus(page)["buses"] == a["buses"] and _bus(page)["bus"]["route"] == a["bus"]["route"]
        s = _sign(page)                                           # the board: the new bus coming now is led in
        assert s["lead"] == "visible" and s["x"] == 80 and not s["lit"], s
        assert a["board"][int(s["row"])][0] == a["bus"]["route"], (s, a)
        xs, leaving, sx = [], [], []
        for _ in range(6):                                        # one leaves to the right, the other comes from the left
            page.clock.run_for(250)
            s = _bus(page)
            xs.append(s["bus"]["x"])
            leaving += [b["x"] for b in s["buses"] if b["leaving"]]
            sx.append(_sign(page)["x"])
        # right to left at 50 dots a second, a whole dot at a time: never ahead, behind by under a dot and a frame
        assert all(x == int(x) and -2 < 80 - (k + 1) * 12.5 - x <= 0 for k, x in enumerate(sx)), sx
        assert _plays(page) == before
        assert leaving and leaving == sorted(leaving) and leaving[0] > a["buses"][0]["x"], leaving
        seen = [x for x in xs if x > -a["bus"]["w"]]             # in sight, and still coming
        assert len(seen) >= 4 and all(x < y for x, y in zip(seen, seen[1:])) and seen[-1] < wait_x, xs
        page.clock.run_for(150)                                   # 1.65 s: nearly there, and the button still waits
        _tap(page, ".bus-next")
        assert _bus(page)["phase"] == "arrive" and _bus(page)["bus"]["route"] == a["bus"]["route"]
        page.clock.run_for(100)
        b = _bus(page)
        assert b["phase"] == "wait" and b["next_bus"] is False and len(b["buses"]) == 1
        assert b["bus"]["x"] == pytest.approx(wait_x, abs=1)
        if not blinked:                                           # once: out at the left, then three blinks, then lit
            blinked = True
            lits = []
            for _ in range(40):                                   # to 5.75 s from the tap
                page.clock.run_for(100)
                s = _sign(page)
                if s["lead"] == "hidden" and (not lits or lits[-1] != s["lit"]):
                    lits.append(s["lit"])
            assert lits == [False, True, False, True, False, True, False, True], lits
            page.clock.run_for(2000)
            s = _sign(page)
            assert s["lead"] == "hidden" and s["lit"], s
    assert seen_wanted >= 3                                       # a missed bus comes back, one or two buses later
    assert blinked and any(k.isdigit() for k in signs) and len(signs) >= 4, signs
    for _ in range(4):
        if _bus(page)["bus"]["route"] == _bus(page)["wanted"]:
            break
        _tap(page, ".bus-next")
        page.clock.run_for(1800)
    r = _bus(page)
    assert r["bus"]["route"] == r["wanted"] and r["phase"] == "wait"
    # A resting hand while the Pencil is about (pen.js) doesn't wave; past the guard's quiet time a finger does.
    hand = _Hand(page)
    hx, hy = page.evaluate("(() => { const r = document.querySelector('.bus-wave').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()")
    n = _plays(page)
    hand.hover(hx - 300, hy)
    hand.tap(hx, hy)
    assert _plays(page) == n and _bus(page)["phase"] == "wait"
    page.clock.run_for(1600)
    # Two fingers at once: the first waves (the bus stops for it), the second adds nothing, not even ending the stop.
    hand.fingers("touchStart", [(hx, hy)])
    hand.fingers("touchStart", [(hx, hy), (hx + 4, hy + 3)])
    assert _plays(page) == n + 1 and _plays_en(page)[-1] == [f"bus.here.{r['wanted']}.en"]
    assert _bus(page)["phase"] == "caught" and not _bus(page)["bus"]["at"]
    hand.fingers("touchEnd", [])
    page.clock.run_for(400)
    assert _plays(page) == n + 1 and _bus(page)["bus"]["at"]
    # A new round at the next stop, to catch the bus there by the ear's tap during its stop.
    _tap(page, '[data-act="next"]')
    for _ in range(12):
        if _bus(page)["bus"]["route"] == _bus(page)["wanted"]:
            break
        _tap(page, ".bus-next")
        page.clock.run_for(1800)
    r = _bus(page)
    assert r["bus"]["route"] == r["wanted"] and r["phase"] == "wait"
    # The wave: the bus pulls up to the stop and opens its door. A tap during that (the ear, in the same task) ends it
    # at once, the bus at the stop and the doors open.
    catch = page.evaluate("""() => {
        const body = document.querySelector('.bus-body');
        document.querySelector('.bus-wave').click();
        const during = document.querySelector('.bus-lane').dataset.phase;
        document.querySelector('[data-act="ask"]').click();
        const bus = document.querySelector('.bus-vehicle');
        return { during, after: body.getAnimations({subtree: true}).length,
                 gap: document.querySelector('.bus-lane').getBoundingClientRect().right - bus.getBoundingClientRect().right,
                 doors: [...bus.querySelectorAll('.door-l, .door-r')].map((d) => new DOMMatrix(getComputedStyle(d).transform).e) };
    }""")
    assert catch["during"] == "caught" and catch["after"] == 0, catch
    assert catch["gap"] == pytest.approx(12, abs=0.5) and catch["doors"] == [-11, 11], catch
    assert _plays_en(page)[-2:] == [[f"bus.here.{r['wanted']}.en"], [f"bus.ask.{r['wanted']}.en"]]
    r = _bus(page)
    assert r["phase"] == "caught" and r["bus"]["at"] and r["bus"]["open"] and r["next_bus"] and not r["next_round"]
    page.clock.run_for(6000)
    assert _bus(page)["board"] == r["board"]                      # still at the catch
    for target in (".bus-vehicle", ".bus-wave"):                  # both replay the line, the bus not moving again
        n = _plays(page)
        _tap(page, target)
        assert _plays(page) == n + 1 and _plays_en(page)[-1] == [f"bus.here.{r['wanted']}.en"]
    stop = r["stop"]
    _tap(page, '[data-act="next"]')                               # a new round at the next stop, and its question
    r = _bus(page)
    assert _plays_en(page)[-1] == [f"bus.ask.{r['wanted']}.en"] and r["stop"] != stop
    assert r["next_round"] and r["phase"] == "wait"
    n = _plays(page)
    _tap(page, '[data-act="next"]')                               # faded: quick taps don't change the round
    assert _plays(page) == n and _bus(page)["wanted"] == r["wanted"]
    # Every stop's board as drawn: every route at once, a trunk line last, and nothing changes while no bus comes.
    seen = [stop]                                                 # the first round's stop
    for _ in range(3):
        first = _board_drawn(page), _bus(page)
        stop = first[1]["stop"]
        seen.append(stop)
        assert first[0][1:] == _board_text(first[1]["board"]), first
        assert first[0][1] == [_ROUTE_LABEL.get(k, k) for k in _STOP_ROUTES[stop]], first
        page.clock.run_for(10000)
        assert _board_drawn(page) == first[0], first
        _tap(page, ".bus-wave")                                   # catch here (a tap, too), and on to the next stop
        page.clock.run_for(400)
        if _bus(page)["phase"] != "caught":
            for _ in range(12):
                _tap(page, ".bus-next")
                page.clock.run_for(1800)
                if _bus(page)["bus"]["route"] == _bus(page)["wanted"]:
                    break
            _tap(page, ".bus-wave")
            page.clock.run_for(400)
        _tap(page, '[data-act="next"]')
    # A every other round, B and C in turn between (the rotation carries on from earlier visits, wherever it is).
    assert "".join(seen) in "abac" * 3 and set(seen) == {"a", "b", "c"}, seen
    # Split View: every target 88 pt or more, and on screen.
    for vp in ({"width": 459, "height": 752}, {"width": 401, "height": 752}, {"width": 400, "height": 752},
               {"width": 320, "height": 768}):
        page.set_viewport_size(vp)
        page.clock.run_for(100)
        assert page.evaluate("document.querySelector('.bus-body').getAnimations({subtree: true}).length") == 0
        boxes = page.evaluate("""() => [...document.querySelectorAll('.bus .round, .bus-wave, .bus-next, .bus-vehicle')]
            .map((e) => { const b = e.getBoundingClientRect(); return [e.className, b.left, b.top, b.right, b.bottom]; })""")
        assert len(boxes) == 7, boxes
        for c, left, top, right, bottom in boxes:
            assert right - left >= 87.5 and bottom - top >= 87.5 and left >= 0 and top >= 0, (vp, c, left, top, right, bottom)
            assert right <= vp["width"] + 0.5 and bottom <= vp["height"] + 0.5, (vp, c, left, top, right, bottom)
        # The whole board on screen: every row inside its dark panel, nothing scrolled away.
        fit = page.evaluate("""() => { const panel = document.querySelector('.bus-stop .board-panel').getBoundingClientRect();
            const rows = [...document.querySelectorAll('.bus-stop [data-led]')].filter((l) => !l.closest('.board-marquee'))
                .map((l) => l.getBoundingClientRect());
            return { rows: rows.length, inside: rows.every((r) => r.left >= panel.left && r.right <= panel.right
                       && r.top >= panel.top && r.bottom <= panel.bottom && r.bottom <= innerHeight),
                     scrolls: document.scrollingElement.scrollHeight > innerHeight }; }""")
        assert fit == {"rows": 2 * len(_STOP_ROUTES[_bus(page)["stop"]]), "inside": True, "scrolls": False}, (vp, fit)
    page.set_viewport_size({"width": 1024, "height": 768})
    page.clock.resume()
    page.evaluate("localStorage.setItem('toddler.settings.v1', JSON.stringify({lang: 'both'}))")
    page.reload()
    _ready(page)
    page.wait_for_selector(".bus-vehicle")
    page.wait_for_timeout(300)
    assert page.evaluate("window.__plays") == []                  # a reload is silent
    page.locator(".bus-vehicle").click()
    bus = _bus(page)["bus"]["route"]
    assert [c.split("/")[-1] for c in page.evaluate("window.__plays.at(-1)")] == [f"bus.num.{bus}.en", f"bus.num.{bus}.zh"]


def _drive_to(page, p):
    """Run the clock until the bus crossing now is p of the way (0–1) across, to the nearest frame."""
    since = page.evaluate("+document.querySelector('.bus-lane').dataset.since")
    now = page.evaluate("performance.now()")
    page.clock.run_for(max(0, round(since + p * 2000 - now)))


@static_host
def test_bus_stop_buses_that_come_by_themselves_cross_and_stop_for_a_wave(server, page):
    """Come by themselves (the owner's choice, 2026-12-16): after the question buses cross on their own, slowing at the
    stop. A wave stops the wanted bus while it's coming or half in sight; later just says its number."""
    page.add_init_script(_HOLD_AUDIO)                             # a question can be held playing, then released
    page.add_init_script("window.__beeps = []")
    r = _paused_on_the_picker(page, server, "{lang: 'en', buses: 'own'}")
    assert r["phase"] == "still" and r["buses"] == [] and r["next_bus"] is None   # no bus button, nothing on the road
    page.evaluate("window.__looping = true")
    _tap(page, '.tile[data-activity="bus"]')
    _until(page, "!!document.querySelector('.bus-lane')")
    r = _bus(page)
    assert _plays_en(page)[-1] == [f"bus.ask.{r['wanted']}.en"] and r["phase"] == "still"
    n = _plays(page)
    _tap(page, ".bus-wave")                                       # the hand while the question plays: it will start them
    _tap(page, '[data-act="ask"]')                                # the ear, a newer question: only it starts them
    assert _plays(page) == n + 1 and _bus(page)["phase"] == "still"
    page.clock.run_for(1000)
    assert _bus(page)["phase"] == "still"
    page.evaluate("window.__release()")
    _until(page, "document.querySelector('.bus-lane').dataset.phase === 'pause'")   # once the question has ended
    page.clock.run_for(450)
    r = _bus(page)
    assert r["phase"] == "drive" and r["bus"]["x"] < 0 and r["eta"][r["bus"]["route"]] == 0
    _signs_drawn(page, [r["bus"]["route"]])                       # only the bus crossing shows a route
    assert r["wanted"] in sorted(r["eta"], key=r["eta"].get)[:2]  # a visit's first round: first or second
    xs = []
    for p in (0.2, 0.4, 0.55, 0.7, 0.9):
        _drive_to(page, p)
        xs.append(_bus(page)["bus"]["x"])
    w, lane = r["bus"]["w"], r["lane"]
    assert xs == sorted(xs) and xs[2] == pytest.approx(lane - w - 12, abs=4), xs    # slowest at the stop, then away
    assert xs[2] - xs[1] < xs[1] - xs[0] and xs[4] - xs[3] > xs[3] - xs[2], xs
    n = _plays(page)
    route = _bus(page)["bus"]["route"]
    _tap(page, ".bus-vehicle")                                    # a moving bus says its number and keeps going
    assert _plays(page) == n + 1 and _plays_en(page)[-1] == [f"bus.num.{route}.en"]
    _drive_to(page, 0.95)
    assert _bus(page)["bus"]["x"] > xs[4]
    s = _bus(page)
    assert [k for k, _, _ in s["board"]] == _STOP_ROUTES[s["stop"]]   # the whole board, whatever comes

    def until(cond, step=50):
        for _ in range(600):
            page.clock.run_for(step)
            s = _bus(page)
            if cond(s):
                return s
        raise AssertionError("never came")

    def hand():
        b = page.evaluate("(() => { const r = document.querySelector('.bus-wave').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()")
        page.mouse.move(*b)
        return b

    coming = lambda s: s["phase"] == "drive" and s["bus"]["x"] < -s["bus"]["w"] / 2    # noqa: E731  (just in sight)
    missed = False
    while True:
        s = until(lambda s: s["phase"] == "pause")
        next_route = min(s["eta"], key=s["eta"].get)
        if next_route != s["wanted"]:
            until(coming)
            _drive_to(page, 0.3)
            _tap(page, ".bus-wave")                               # another bus: its number
            assert _plays_en(page)[-1] == [f"bus.num.{next_route}.en"] and _bus(page)["phase"] == "drive"
        elif not missed:
            # A finger down on the empty road, lifted once the wanted bus is in sight: the hand waved at nothing.
            n = _plays(page)
            hand()
            page.mouse.down()
            until(lambda s: s["phase"] == "drive" and s["bus"]["x"] > -s["bus"]["w"] + 80)
            page.mouse.up()
            assert _plays(page) == n and _bus(page)["phase"] == "drive"
            _drive_to(page, 0.93)                                 # nearly gone: too late, it says its number
            assert _bus(page)["lane"] - _bus(page)["bus"]["x"] < s["bus"]["w"] / 2 if s["bus"] else True
            _tap(page, ".bus-wave")
            assert _plays_en(page)[-1] == [f"bus.num.{s['wanted']}.en"] and _bus(page)["phase"] == "drive"
            missed = True
        else:
            until(coming)
            n = _plays(page)
            _drive_to(page, 0.3)                                  # coming in: it goes on to the stop and stops
            _tap(page, ".bus-wave")
            assert _plays_en(page)[-1] == [f"bus.here.{s['wanted']}.en"] and _plays(page) == n + 1
            assert _bus(page)["phase"] == "caught" and not _bus(page)["next_round"]
            page.clock.run_for(600)
            c = _bus(page)
            assert c["bus"]["at"] and c["bus"]["open"]
            assert c["lane"] - c["bus"]["x"] - c["bus"]["w"] == pytest.approx(12, abs=0.5)
            break
    page.clock.run_for(8000)                                      # the road and the board stay as they are
    assert _bus(page)["buses"] == c["buses"] and _bus(page)["board"] == c["board"] and _bus(page)["phase"] == "caught"
    # › starts the next stop. There, the wanted bus waved at on its way out stops as the finger comes down, where it
    # is, more than a third in sight, and stays so through a slow lift and a turn of the iPad.
    page.evaluate("window.__looping = true")
    _tap(page, '[data-act="next"]')
    r = _bus(page)
    assert _plays_en(page)[-1] == [f"bus.ask.{r['wanted']}.en"] and r["phase"] == "still" and r["next_round"]
    page.evaluate("window.__release()")
    _until(page, "document.querySelector('.bus-lane').dataset.phase === 'pause'")
    while True:
        s = until(coming)
        if s["bus"]["route"] == s["wanted"]:
            break
    _drive_to(page, 0.68)
    x = _bus(page)["bus"]["x"]
    assert x > s["lane"] - s["bus"]["w"] - 12 and s["lane"] - x > s["bus"]["w"] / 2
    n = _plays(page)
    past = lambda v: (v["bus"]["x"] - (v["lane"] - v["bus"]["w"] - 12)) / v["bus"]["w"]   # noqa: E731  (bus widths)
    hand()
    page.mouse.down()
    assert _bus(page)["phase"] == "caught" and _plays_en(page)[-1] == [f"bus.here.{s['wanted']}.en"]
    page.clock.run_for(150)
    braking = past(_bus(page))
    page.set_viewport_size({"width": 459, "height": 752})        # Split View while it stops
    page.clock.run_for(1000)
    page.mouse.up()
    assert _plays(page) == n + 1                                  # the lift adds nothing
    assert page.evaluate("[window.__beeps.length, document.querySelector('.bus-fare').dataset.paid ?? null]") == [0, None]
    parked = []
    for vp in ({"width": 459, "height": 752}, {"width": 1024, "height": 768}):
        page.set_viewport_size(vp)
        page.clock.run_for(50)
        c = _bus(page)
        assert c["phase"] == "caught" and c["bus"]["at"] and c["bus"]["open"], c
        assert c["bus"]["x"] > c["lane"] - c["bus"]["w"] - 12 and c["lane"] - c["bus"]["x"] >= c["bus"]["w"] / 3 - 0.5, c
        parked.append(past(c))
    # The same share of a bus past the stop at both sizes, a little on from where it was braking, never back.
    assert parked[0] == pytest.approx(parked[1], abs=0.01) and braking <= parked[0] < braking + 0.06, (braking, parked)
    # In Split View, the wanted bus waved at as it's about to go (just over half in sight) stops no more than two
    # thirds of a bus past the stop, so a third of it still shows when the window widens.
    page.set_viewport_size({"width": 320, "height": 768})
    _tap(page, '[data-act="next"]')
    _until(page, "document.querySelector('.bus-lane').dataset.phase === 'pause'")
    while True:
        s = until(coming)
        if s["bus"]["route"] == s["wanted"]:
            break
    _drive_to(page, 0.55)
    while (lambda v: v["lane"] - v["bus"]["x"])(_bus(page)) > 0.56 * s["bus"]["w"]:
        page.clock.run_for(16)
    v = _bus(page)
    assert v["lane"] - v["bus"]["x"] >= v["bus"]["w"] / 2, v
    _tap(page, ".bus-wave")
    page.clock.run_for(400)
    for vp in ({"width": 320, "height": 768}, {"width": 459, "height": 752}, {"width": 1024, "height": 768}):
        page.set_viewport_size(vp)
        page.clock.run_for(50)
        c = _bus(page)
        assert c["phase"] == "caught" and c["bus"]["at"] and c["lane"] - c["bus"]["x"] >= c["bus"]["w"] / 3 - 0.5, (vp, c)
    assert past(c) == pytest.approx(2 / 3, abs=0.01), c         # braking would have taken it further
    # A new round, then nobody taps: buses keep coming for 45 s from the last tap; the one crossing then finishes,
    # and no other starts.
    page.evaluate("window.__looping = true")
    _tap(page, '[data-act="next"]')
    tapped = page.evaluate("performance.now()")
    page.clock.run_for(10000)                                     # a question that ends late isn't a tap
    page.evaluate("window.__release()")
    _until(page, "document.querySelector('.bus-lane').dataset.phase === 'pause'")
    until(lambda s: s["phase"] == "drive")
    p = until(lambda s: s["phase"] == "pause")                    # one has gone by: the next is led in on the board
    s = _sign(page)
    assert s["lead"] == "visible" and 76 <= s["x"] <= 80 and p["board"][int(s["row"])][1] == 0, (s, p)
    until(lambda s: s["phase"] == "still", step=100)
    stopped = page.evaluate("performance.now()") - tapped
    assert 45000 <= stopped <= 45000 + 2000 + 100, stopped
    r = _bus(page)
    assert r["buses"] == [], r
    page.clock.run_for(6000)                                      # a sign started by the last bus finishes, no more
    s = _sign(page)
    assert s["lead"] == "hidden" and s["lit"], s
    page.clock.run_for(10000)
    assert _bus(page) == r and _sign(page) == s                   # still: no bus, nothing changing
    n = _plays(page)
    _tap(page, ".bus-wave")                                       # a tap starts them again (asked this round: at once)
    assert _plays(page) == n and _bus(page)["phase"] == "pause"
    page.clock.run_for(600)
    assert _bus(page)["phase"] == "drive"
    # The background: the road goes still, and stays so on the way back until a tap.
    page.evaluate("""() => { Object.defineProperty(document, 'hidden', {value: true, configurable: true});
                             document.dispatchEvent(new Event('visibilitychange')); }""")
    assert _bus(page)["phase"] == "still" and _bus(page)["buses"] == []
    page.evaluate("""() => { Object.defineProperty(document, 'hidden', {value: false, configurable: true});
                             document.dispatchEvent(new Event('visibilitychange')); }""")
    page.clock.run_for(5000)
    assert _bus(page)["phase"] == "still" and _bus(page)["buses"] == []
    # A turn of the iPad mid-crossing: the bus keeps its place in the crossing, scaled to the new road.
    _tap(page, ".bus-wave")
    until(coming)
    _drive_to(page, 0.3)
    before = _bus(page)
    page.set_viewport_size({"width": 768, "height": 1024})
    page.clock.run_for(16)
    after = _bus(page)
    assert after["lane"] != before["lane"] and after["phase"] == "drive"
    share = lambda v: (v["bus"]["x"] + v["bus"]["w"]) / (v["lane"] - 12)   # noqa: E731
    assert share(after) == pytest.approx(share(before), abs=0.03), (before, after)
    # A reload: the hand asks the round's question first, and a question still playing when the screen goes starts
    # nothing.
    page.set_viewport_size({"width": 1024, "height": 768})
    page.clock.resume()
    page.reload()
    _ready(page)
    page.wait_for_selector(".bus-lane")
    page.focus(".bus-wave")
    page.keyboard.press("Space")                                  # before any touch: sound is held back
    wanted = _bus(page)["wanted"]
    assert _plays_en(page) == [[f"bus.ask.{wanted}.en"]]
    page.wait_for_timeout(1500)
    assert _bus(page)["phase"] == "still"                         # an unheard question doesn't start the road
    _tap(page, ".bus-wave")                                       # a tap does (the question was asked)
    _until(page, "document.querySelector('.bus-lane').dataset.phase !== 'still'")
    page.reload()
    _ready(page)
    page.wait_for_selector(".bus-lane")
    page.evaluate("window.__looping = true")
    _tap(page, ".bus-wave")
    wanted = _bus(page)["wanted"]
    assert _plays_en(page) == [[f"bus.ask.{wanted}.en"]] and _bus(page)["phase"] == "still"
    page.evaluate("window.__oldLane = document.querySelector('.bus-lane'); location.hash = '#/play'")
    page.wait_for_selector('.tile[data-activity="bus"]')
    page.evaluate("window.__release()")
    page.wait_for_timeout(1500)
    assert page.evaluate("window.__oldLane.dataset.phase") == "still" and page.evaluate("window.__oldLane.isConnected") is False


@static_host
@pytest.mark.parametrize("mode", ["button", "own"])
def test_bus_stop_fare_reader_after_the_catch(server, page, mode):
    """The fare reader (asked for on 2026-12-17): at the catch it shows, in the bus button's place or (buses on their
    own) before the hand, which stays put. One tap puts the card on it (a 200 ms glide) with one beep, cutting the
    catch's line, and lights it; › doesn't wait for it; another tap adds nothing; a new round brings a fresh one.
    Every target stays 88 pt, nothing scrolls."""
    page.add_init_script(_HOLD_AUDIO)                             # a clip can be held playing (the catch's line)
    page.add_init_script("window.__beeps = []")
    _paused_on_the_picker(page, server, "{lang: 'en'}" if mode == "button" else "{lang: 'en', buses: 'own'}")
    _tap(page, '.tile[data-activity="bus"]')
    _until(page, "!!document.querySelector('.bus-lane')")
    beeps = lambda: page.evaluate("window.__beeps.length")      # noqa: E731

    def reader():
        return page.evaluate("""() => {
            const box = (e) => { if (!e || getComputedStyle(e).display === 'none') return null;
                const b = e.getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; };
            const f = document.querySelector('.bus-fare'), card = getComputedStyle(f.querySelector('.fare-card'));
            return { box: box(f), next: box(document.querySelector('.bus-next')), wave: box(document.querySelector('.bus-wave')),
                     paid: f.dataset.paid ?? null, card: new DOMMatrix(card.transform).e,
                     glide: [card.transitionProperty, card.transitionDuration],
                     lit: getComputedStyle(f.querySelector('.fare-lit')).opacity, moving: f.getAnimations({subtree: true}).length };
        }""")

    def wanted_coming():
        """The round's bus, standing by the stop (bus button) or just coming in (on their own)."""
        if mode == "button":
            for _ in range(12):
                if _bus(page)["bus"]["route"] == _bus(page)["wanted"]:
                    break
                _tap(page, ".bus-next")
                page.clock.run_for(1800)
        else:
            _until(page, "['pause', 'drive'].includes(document.querySelector('.bus-lane').dataset.phase)")   # asked
            for _ in range(600):
                page.clock.run_for(50)
                r = _bus(page)
                if r["phase"] == "drive" and r["bus"]["route"] == r["wanted"]:
                    break
            _drive_to(page, 0.3)
        r = _bus(page)
        assert r["bus"]["route"] == r["wanted"] and r["phase"] in ("wait", "drive"), r
        return r["wanted"]

    before = reader()
    assert before["box"] is None and before["paid"] is None                       # no reader before the catch
    assert (before["next"] is not None) == (mode == "button")
    # By touch: the wave catches the bus, whose line is held playing; that tap pays nothing.
    wanted = wanted_coming()
    page.evaluate("window.__looping = true")
    _tap(page, ".bus-wave")
    page.clock.run_for(2000)
    _until(page, f"window.__started.some((c) => c.endsWith('bus.here.{wanted}.en'))")
    r = reader()
    assert _bus(page)["phase"] == "caught" and _bus(page)["bus"]["at"] and r["paid"] is None and beeps() == 0, r
    assert r["card"] == pytest.approx(25) and r["box"] is not None and not _bus(page)["next_round"]
    assert r["wave"] == pytest.approx(before["wave"], abs=0.5)                     # the hand stays put
    if mode == "button":
        assert r["next"] is None and r["box"] == pytest.approx(before["next"], abs=0.5)   # in the bus button's place
    n = _plays(page)
    box = page.locator(".bus-fare").bounding_box()
    page.touchscreen.tap(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)   # a finger: one beep, the line cut, no voice
    r = reader()
    assert beeps() == 1 and r["paid"] == "1" and r["lit"] == "1" and _plays(page) == n, r
    assert any(c.endswith(f"bus.here.{wanted}.en") for c in page.evaluate("window.__cut")), page.evaluate("window.__cut")
    assert r["glide"] == ["transform", "0.2s"], r                 # the card glides onto the pad
    page.evaluate("window.__release()")
    _tap(page, ".bus-fare")                                       # again: nothing more; the card is on the pad
    r = reader()
    assert beeps() == 1 and _plays(page) == n and r["moving"] == 0 and r["card"] == pytest.approx(70), r
    assert not _bus(page)["next_round"]                           # › never waited for the card
    _tap(page, '[data-act="next"]')                               # a new round: no reader until the catch, unpaid
    r = reader()
    assert r["box"] is None and r["paid"] is None, r
    assert (r["next"] is not None) == (mode == "button")
    # The wave and, in the same task, the reader (a click with no pointer, as a keyboard's): the bus is at the stop
    # with its doors open at once, and it pays.
    wanted_coming()
    c = page.evaluate("""() => {
        document.querySelector('.bus-wave').click();
        document.querySelector('.bus-fare').click();
        const bus = document.querySelector('.bus-vehicle'), lane = document.querySelector('.bus-lane');
        return { at: bus.classList.contains('at-stop'), open: bus.classList.contains('open'),
                 gap: lane.getBoundingClientRect().right - bus.getBoundingClientRect().right,
                 doors: [...bus.querySelectorAll('.door-l, .door-r')].map((d) => new DOMMatrix(getComputedStyle(d).transform).e),
                 moving: bus.getAnimations({subtree: true}).length }; }""")
    assert c["at"] and c["open"] and c["gap"] == pytest.approx(12, abs=0.5) and c["doors"] == [-11, 11], c
    assert c["moving"] == 0 and reader()["paid"] == "1" and beeps() == 2, c
    for vp in ({"width": 1024, "height": 768}, {"width": 768, "height": 1024}, {"width": 459, "height": 752},
               {"width": 400, "height": 752}, {"width": 320, "height": 768}):
        page.set_viewport_size(vp)
        page.clock.run_for(100)
        boxes = page.evaluate("""() => [...document.querySelectorAll('.bus .round, .bus-wave, .bus-fare, .bus-next, .bus-vehicle')]
            .filter((e) => getComputedStyle(e).display !== 'none')
            .map((e) => { const b = e.getBoundingClientRect(); return [e.className, b.left, b.top, b.right, b.bottom]; })""")
        assert len(boxes) == 7 and not any("bus-next" in b[0] for b in boxes), (vp, boxes)
        for k, left, top, right, bottom in boxes:
            assert right - left >= 87.5 and bottom - top >= 87.5 and left >= 0 and top >= 0, (vp, k, left, top, right, bottom)
            assert right <= vp["width"] + 0.5 and bottom <= vp["height"] + 0.5, (vp, k, left, top, right, bottom)
        fits = page.evaluate("""() => { const b = document.querySelector('.bus-body');
            return [b.scrollHeight <= b.clientHeight, b.scrollWidth <= b.clientWidth,
                    document.scrollingElement.scrollHeight <= innerHeight]; }""")
        assert fits == [True, True, True], (vp, fits)
    # Nothing shows which bus to wait for (2026-12-27), so the ear must say it: after a silent reload, with a first
    # try held back because sound isn't awake yet (a keyboard before any touch), a tap on the ear is heard.
    page.set_viewport_size({"width": 1024, "height": 768})
    page.clock.resume()
    page.reload()
    _ready(page)
    page.wait_for_selector(".bus-lane")
    ask = f"bus.ask.{_bus(page)['wanted']}.en"
    page.focus('[data-act="ask"]')
    page.keyboard.press("Space")
    page.wait_for_timeout(1000)
    assert _plays_en(page) == [[ask]] and page.evaluate("window.__started") == []
    _tap(page, '[data-act="ask"]')
    _until(page, f"window.__started.some((c) => c.endsWith('{ask}'))")
    if mode == "own":                                             # and, heard, it starts the buses
        _until(page, "document.querySelector('.bus-lane').dataset.phase !== 'still'")
    # That lift also woke the held question; with nothing held, the ear alone says it again.
    page.wait_for_timeout(500)
    n, heard = _plays(page), page.evaluate("window.__started.length")
    _tap(page, '[data-act="ask"]')
    _until(page, f"window.__started.length > {heard}")
    assert _plays(page) == n + 1 and page.evaluate("window.__started.at(-1)").endswith(ask)


@static_host
def test_dot_cards_say_their_number(server, page):
    page.add_init_script("window.__plays = []")
    _home(page, server)
    page.evaluate("localStorage.setItem('toddler.settings.v1', JSON.stringify({lang: 'en'}))")
    page.goto(server["base"] + "/#/play/dots")
    _ready(page)
    cards = page.locator(".dot-card")
    expect(cards).to_have_count(6)
    counts = sorted(c.locator("circle").count() for c in cards.all())
    assert sorted(set(counts)) == [1, 2, 3, 4, 5] and len(counts) == 6
    for c in cards.all():
        c.click()
        assert _plays_en(page)[-1] == [f"num.{c.locator('circle').count()}.en"]
    before = [c.inner_html() for c in cards.all()]
    page.locator('[data-act="next"]').click()
    assert [c.inner_html() for c in cards.all()] != before


@pytest.mark.parametrize("server", ["fastapi"], indirect=True)
def test_number_play_waits_for_its_recordings(server, page):
    """A self-hosted copy with nothing recorded has no Number play tile, and its addresses go Home."""
    _home(page, server)
    assert page.locator('.tile[data-area="play"]').count() == 0
    page.goto(server["base"] + "/#/play")
    page.wait_for_function("location.hash === '#/' || location.hash === ''")


# His name (asked for on 2026-12-09): a parent types it; it's made in Words to make (since 13 Dec).
@static_host
def test_his_name_from_the_parent_area_to_the_words_tile(server, page):
    """The name tile and its letters screen (9 to 13 Dec) are gone: his name is made in Words to make, and
    while it's the only entry the Words tile shows it."""
    _home(page, server)
    assert page.locator('.tile[data-area="words"]').count() == 0             # no name, no words: no tile
    _open_parent(page)
    field = page.locator('[data-role="name"]')
    field.press_sequentially("Sa m2!")                                       # only A–Z, as typed
    expect(field).to_have_value("Sam")
    field.press_sequentially("antha-Rose")
    expect(field).to_have_value("SamanthaRose")                              # 12 letters at most
    field.press("Backspace")
    expect(field).to_have_value("SamanthaRos")
    field.fill("MaryAnn")
    for _ in range(3):
        field.press("ArrowLeft")
    field.press_sequentially("-Jo")                                        # a dropped hyphen keeps the caret
    expect(field).to_have_value("MaryJoAnn")
    field.fill("")
    field.press_sequentially("Sam")
    page.locator('[data-act="done"]').click()
    _screen_is(page, "home")
    assert page.locator('.tile[data-area="name"]').count() == 0              # no name tile any more
    tile = page.locator('.tile[data-area="words"]')
    expect(tile).to_have_count(1)
    assert page.locator(".tile[data-area]").evaluate_all("bs => bs.at(-1).dataset.area") == "words"
    latin = json.loads((REPO / "app/content/glyphs/latin.json").read_bytes())["glyphs"]
    strokes = [d for ch in "Sam" for d in latin[ch]["strokes"]]
    drawn = lambda: tile.locator("svg.name-word path").evaluate_all("ps => ps.map(p => p.getAttribute('d'))")
    assert drawn() == strokes                                                # his name, in its own strokes
    page.reload()                                                            # kept, and drawn at launch
    _ready(page)
    assert drawn() == strokes
    tile.click()
    expect(page).to_have_url(re.compile(r"#/make/name$"))
    _screen_is(page, "make")
    page.evaluate("location.hash = '#/name'")                                # a saved name address
    page.wait_for_function("location.hash === '#/make/name'")
    _screen_is(page, "make")
    page.evaluate("import('./js/words.js').then(m => m.addWord('Mo'))")
    page.wait_for_function("document.querySelector('.make')")
    page.evaluate("location.hash = '#/'")
    _screen_is(page, "home")
    expect(tile.locator("svg.name-word")).to_have_count(0)                   # two entries: the usual icon
    expect(tile.locator("svg rect[stroke-dasharray]")).to_have_count(1)
    tile.click()
    _screen_is(page, "words")
    page.evaluate("""async () => {
        const m = await import('./js/words.js');
        await m.removeWord(m.wordList()[0].id);
        (await import('./js/settings.js')).saveSettings({name: ''});
        location.hash = '#/';
    }""")
    _screen_is(page, "home")
    expect(tile).to_have_count(0)
    page.evaluate("location.hash = '#/name'")                                # no name: Home
    page.wait_for_function("location.hash === '#/'")
    _screen_is(page, "home")


def test_the_words_tile_shows_the_name_only_while_the_list_is_current(server, page):
    """Another window's change not yet read: the Words tile shows its icon, and a tap opens the picker
    rather than jumping straight into the name."""
    _home(page, server)
    page.evaluate("import('./js/settings.js').then(m => m.saveSettings({name: 'Sam'}))")
    page.reload()
    _ready(page)
    tile = page.locator('.tile[data-area="words"]')
    expect(tile.locator("svg.name-word")).to_have_count(1)
    page.evaluate("""async () => { window.__words = await import('./js/words.js'); indexedDB.open = () => ({});
        new BroadcastChannel('quiet-lines-words').postMessage('changed'); }""")
    page.wait_for_function("!window.__words.wordsFresh()")
    page.evaluate("location.hash = '#/draw'")
    _screen_is(page, "draw")
    page.evaluate("location.hash = '#/'")
    _screen_is(page, "home")
    expect(tile.locator("svg.name-word")).to_have_count(0)
    tile.click()
    expect(page).to_have_url(re.compile(r"#/words$"))


@static_host   # the hosted voices: Number play shows, so Home has all eight tiles
@pytest.mark.parametrize("vp", [{"width": 320, "height": 700}, {"width": 459, "height": 752}],
                         ids=lambda v: f"{v['width']}x{v['height']}")
def test_home_in_a_narrow_window_keeps_88_pt_tiles_with_their_text_inside(server, page, vp):
    page.set_viewport_size(vp)
    _home(page, server)
    _add_photo(page, 1200, 1600)
    page.evaluate("""async () => {
        (await import('./js/settings.js')).saveSettings({name: 'Sam'});
        await (await import('./js/words.js')).addWord('Mo');
        location.hash = '#/draw';
    }""")
    _screen_is(page, "draw")
    page.evaluate("location.hash = '#/'")
    _screen_is(page, "home")
    tiles = page.locator(".home .tile")
    expect(tiles).to_have_count(8)
    for i in range(8):
        r = tiles.nth(i).bounding_box()
        assert r["width"] >= 88 and r["height"] >= 88, r
        assert r["x"] >= 0 and r["x"] + r["width"] <= vp["width"] + 0.5, r
        assert r["y"] >= 0 and r["y"] + r["height"] <= vp["height"] + 0.5, r
        text = tiles.nth(i).locator(".area-text")
        if text.count():
            t = text.bounding_box()
            assert r["x"] <= t["x"] and t["x"] + t["width"] <= r["x"] + r["width"], (r, t)
            assert r["y"] <= t["y"] and t["y"] + t["height"] <= r["y"] + r["height"], (r, t)


def test_six_home_tiles_fit_a_320_px_window(server, page):
    """A self-hosted copy with no recordings (no Number play), no photos and only a name: six tiles, which
    use the roomier layout; in a 320-px window they still fit, two columns, nothing off screen."""
    page.set_viewport_size({"width": 320, "height": 700})
    _home(page, server)
    page.evaluate("import('./js/settings.js').then(m => m.saveSettings({name: 'Sam'}))")
    page.reload()
    _ready(page)
    tiles = page.locator(".home .tile")
    expect(tiles).to_have_count(6)
    for i in range(6):
        r = tiles.nth(i).bounding_box()
        assert r["width"] >= 88 and r["x"] >= 0 and r["x"] + r["width"] <= 320.5, r
        assert r["y"] >= 0 and r["y"] + r["height"] <= 700.5, r


# The card's big letter: a consonant says its name then its sound, "B… b" (asked for on 2026-12-09).
@static_host
def test_a_consonant_card_says_its_name_then_its_sound(server, page):
    page.add_init_script("window.__plays = []; window.__started = []")
    _home(page, server)
    for letter, expected in [("b", ["letter.b.en", "sound.b.en"]), ("a", ["letter.a.en"]),
                             ("x", ["letter.x.en", "sound.x.en"]), ("y", ["letter.y.en", "sound.y.en"])]:
        page.goto(server["base"] + f"/#/card/letter.{letter}")
        page.wait_for_selector(".card-letter .card-glyph")
        page.evaluate("window.__started = []")
        page.locator(".card-glyph").click()
        want = [f"en-jenny/{c}" for c in expected]
        assert page.evaluate("window.__plays.at(-1)") == want
        page.wait_for_function("w => JSON.stringify(window.__started) === JSON.stringify(w)", arg=want, timeout=8000)


@pytest.mark.parametrize("server", ["fastapi"], indirect=True)
def test_a_self_hosted_card_says_the_sound_only_after_a_recorded_name(server, page):
    """A self-hosted copy plays only what was recorded: a sound recorded without the name stays unsaid."""
    page.add_init_script("window.__plays = []")
    _record_and_keep(page, server["base"], "sound.b.en", _tone(server["tmp"] / "b.m4a"))
    _home(page, server)
    page.goto(server["base"] + "/#/card/letter.b")
    page.wait_for_selector(".card-letter .card-glyph")
    assert page.evaluate("import('./js/audio.js').then(m => m.hasClip('sound.b.en'))")   # it is there
    page.locator(".card-glyph").click()
    assert page.evaluate("window.__plays.at(-1)") == ["letter.b.en"]          # the name only (unrecorded)


def _word_list(page):
    return page.evaluate("import('./js/words.js').then(m => m.wordList())")


def _add_word_row(page, text):
    page.locator('[data-act="add-word"]').click()
    row = page.locator(".word-row").last
    field = row.locator(".name-input")
    field.fill(text)
    field.press("Enter")
    expect(row).to_have_attribute("data-word", re.compile(r".+"))
    return row


def test_word_editor_picker_pictures_and_stale_links(server, page):
    page.add_init_script("window.__plays = []")
    _home(page, server)
    words = page.locator('.home [data-area="words"]')
    expect(words).to_have_count(0)
    _open_parent(page)
    mom = _add_word_row(page, "Mom")
    field = mom.locator(".name-input")
    field.fill("M2om-my!")
    expect(field).to_have_value("Mommy")
    assert _word_list(page)[0]["text"] == "Mom"
    field.press("Tab")
    _until(page, "async () => (await import('./js/words.js')).wordList()[0].rev === 2")
    field.fill("")
    field.press("Tab")
    expect(field).to_have_value("Mommy")
    mom.locator('[type="file"]').set_input_files({"name": "blocks.jpg", "mimeType": "image/jpeg",
                                                  "buffer": _photo(page, 640, 480)})
    expect(mom.locator('[data-act="clear-picture"]')).to_be_visible()
    word_id = mom.get_attribute("data-word")
    page.locator('[data-act="done"]').click()
    words.click()
    expect(page).to_have_url(re.compile(r"#/make/" + word_id + "$"))
    expect(page.locator('.make [data-act="back"]')).to_have_count(0)
    page.wait_for_function("document.querySelector('.make-picture')?.style.backgroundImage.includes('blob:')")
    page.locator('[data-act="home"]').click()
    _open_parent(page)
    _add_word_row(page, "Bo")
    page.locator('[data-role="name"]').fill("Kiki")
    page.locator('[data-act="done"]').click()
    words.click()
    picker = page.locator(".word-tile")
    expect(picker).to_have_count(3)
    assert picker.evaluate_all("bs => bs.map(b => b.ariaLabel)") == ["Kiki", "Mommy", "Bo"]
    assert all(picker.nth(i).locator("svg.name-word path").count() for i in range(3))
    page.wait_for_function("document.querySelector('.word-thumb')?.style.backgroundImage.includes('blob:')")
    picker.nth(1).click()
    page.locator('[data-act="back"]').click()
    _screen_is(page, "words")
    page.locator('[data-act="home"]').click()
    _open_parent(page)
    page.locator('[data-setting="wordpics"] [data-value="hide"]').click()
    page.locator('[data-act="done"]').click()
    words.click()
    expect(picker).to_have_count(3)
    expect(page.locator(".word-thumb")).to_have_count(0)
    picker.nth(1).click()
    page.wait_for_function("document.querySelector('.make-picture')?.style.backgroundImage.includes('blob:')")
    page.locator('[data-act="home"]').click()
    _open_parent(page)
    mom = page.locator(f'.word-row[data-word="{word_id}"]')
    mom.locator('[data-act="clear-picture"]').click()
    expect(mom.locator('[data-act="clear-picture"]')).to_be_hidden()
    mom.locator('[data-act="remove-word"]').click()
    expect(mom).to_have_count(0)
    page.locator('[data-role="name"]').fill("")
    page.locator('[data-act="done"]').click()
    for gone in [word_id, "name"]:
        page.evaluate("id => location.hash = '#/make/' + id", gone)
        expect(page).to_have_url(re.compile(r"#/words$"))
        expect(picker).to_have_count(1)
    assert page.evaluate("window.__plays") == []
    page.locator('[data-act="home"]').click()
    _open_parent(page)
    page.locator('[data-act="remove-word"]').click()
    page.locator('[data-act="done"]').click()
    _screen_is(page, "home")
    page.evaluate("location.hash = '#/make/name'")
    expect(page).to_have_url(re.compile(r"#/$"))
    expect(words).to_have_count(0)


def _place_letter(page, hand, index):
    tile = f'.make-letter[data-index="{index}"]'
    slot = page.locator(".make-place").nth(index).bounding_box()
    hand.drag([(_centre(page, tile), (slot["x"] + slot["width"] / 2 + 5, slot["y"] + slot["height"] / 2))])
    expect(page.locator(tile)).to_have_class(re.compile(r"\bplaced\b"))


@static_host
def test_make_word_by_touch_and_turn_with_one_letter_placed(server, page):
    page.add_init_script("window.__plays = []; window.__clicks = []")
    _home(page, server)
    _open_parent(page)
    _add_word_row(page, "Mommy")
    page.locator('[data-act="done"]').click()
    page.locator('[data-area="words"]').click()
    _screen_is(page, "make")
    assert page.evaluate("window.__plays") == []
    page.reload()
    _ready(page)
    hand = _Hand(page)
    restart = page.locator('[data-act="restart"]')
    expect(restart).to_be_hidden()
    first = '.make-letter[data-index="0"]'
    hand.tap(*_centre(page, first))
    expect(restart).to_be_hidden()
    assert page.evaluate("window.__plays") == [["en-jenny/letter.m.en"]]
    _place_letter(page, hand, 0)
    expect(restart).to_be_visible()
    page.set_viewport_size(PORTRAIT)
    page.wait_for_function("""() => {
        const s = document.querySelector('.make-stage').getBoundingClientRect();
        const block = el => el.getBoundingClientRect();
        const ts = [...document.querySelectorAll('.make-letter')].map(block);
        const p = block(document.querySelector('.make-place'));
        return innerWidth < innerHeight && Math.abs(p.x - ts[0].x) < 1 && Math.abs(p.y - ts[0].y) < 1
            && ts.every(t => t.left >= s.left && t.right <= s.right + .1 && t.bottom <= s.bottom + .1);
    }""")
    for index in range(1, 5):
        _place_letter(page, hand, index)
    expect(page.locator(".make.done")).to_be_visible()
    page.wait_for_function("window.__clicks.length === 5")
    assert page.evaluate("window.__plays") == [["en-jenny/letter.m.en"]]
    hand.tap(*_centre(page, '.make-letter[data-index="4"]'))
    assert page.evaluate("window.__plays.at(-1)") == ["en-jenny/letter.y.en"]
    restart.click()
    expect(page.locator(".make-letter.placed")).to_have_count(0)
    expect(restart).to_be_hidden()


def test_make_the_name_in_first_mode_and_end_last_one(server, page):
    page.add_init_script(_SPEECH)
    page.add_init_script("window.__plays = []; window.__clicks = []")
    _home(page, server)
    _open_parent(page)
    _add_word_row(page, "Bo")
    page.locator('[data-role="name"]').fill("Kiki")
    page.locator('[data-setting="place"] [data-value="first"]').click()
    page.locator('[data-setting="click"] [data-value="off"]').click()
    page.locator('[data-act="lastone"]').click()
    page.locator('[data-area="words"]').click()
    page.locator('.word-tile[data-word="name"]').click()
    expect(page).to_have_url(re.compile(r"#/make/name$"))
    expect(page.locator(".make-letter.placed")).to_have_count(3)
    expect(page.locator('[data-act="back"]')).to_be_visible()
    hand = _Hand(page)
    # A letter already in its place says its name on a tap, and a drag leaves it there.
    placed = '.make-letter[data-index="1"]'
    before = page.locator(placed).bounding_box()
    hand.tap(*_centre(page, placed))
    page.wait_for_function("window.__plays.length === 1")
    assert page.evaluate("window.__plays") == [["letter.i.en"]]
    x, y = _centre(page, placed)
    hand.drag([((x, y), (x + 150, y + 150))])
    assert page.locator(placed).bounding_box() == before
    expect(page.locator('[data-act="restart"]')).to_be_hidden()
    assert page.evaluate("window.__plays") == [["letter.i.en"]]               # the drag said nothing
    page.evaluate("window.__plays = []")
    expect(page.locator('[data-act="say"]')).to_be_visible()
    _place_letter(page, hand, 0)
    expect(page.locator(".make.last-done")).to_be_visible()
    assert page.evaluate("window.__spoken") == ["Kiki"]                     # said once, even in Last one
    controls = page.locator(".make button:visible:enabled")
    expect(controls).to_have_count(1)
    expect(controls).to_have_attribute("aria-label", "Goodnight")
    controls.click()
    _screen_is(page, "goodnight")
    assert page.evaluate("[window.__plays, window.__clicks]") == [[], []]


def test_word_storage_limit_revisions_and_related_bytes(server, page):
    """The limit holds across competing writes. Renaming preserves the picture and invalidates its take."""
    _home(page, server)
    _open_parent(page)
    row = _add_word_row(page, "Bo")
    file = row.locator('[type="file"]')
    file.set_input_files({"name": "bad.heic", "mimeType": "image/heic", "buffer": b"unreadable"})
    expect(page.locator('[data-role="word-status"]')).to_contain_text("couldn't be saved")
    assert not _word_list(page)[0]["pic"]
    file.set_input_files({"name": "blocks.jpg", "mimeType": "image/jpeg", "buffer": _photo(page, 960, 720)})
    expect(row.locator('[data-act="clear-picture"]')).to_be_visible()
    record = _word_list(page)[0]
    schema = page.evaluate("""async id => {
        const name = 'quiet-lines-words:' + new URL('./', location.href).pathname;
        const db = await new Promise(resolve => {
            const req = indexedDB.open(name);
            req.onsuccess = () => resolve(req.result);
        });
        const snapshot = async seed => {
            const tx = db.transaction(['words', 'pictures', 'takes'], 'readwrite');
            const thumb = tx.objectStore('pictures').get(id + ':thumb');
            const image = tx.objectStore('pictures').get(id + ':image'), take = tx.objectStore('takes').count();
            if (seed) tx.objectStore('takes').put({id, rev: 1});
            await new Promise((resolve, reject) => {tx.oncomplete = resolve; tx.onabort = reject;});
            return [thumb.result?.data instanceof ArrayBuffer, image.result?.data instanceof ArrayBuffer, take.result];
        };
        window.readWordStores = snapshot;
        return [db.version, [...db.objectStoreNames], await snapshot(true)];
    }""", record["id"])
    assert schema == [1, ["pictures", "takes", "words"], [True, True, 0]]
    row.locator(".name-input").fill("Boo")
    row.locator(".name-input").press("Enter")
    _until(page, "async () => (await import('./js/words.js')).wordList()[0].rev === 2")
    assert page.evaluate("readWordStores(true)") == [True, True, 0]
    row.locator('[data-act="remove-word"]').click()
    expect(row).to_have_count(0)
    assert page.evaluate("readWordStores(false)") == [False, False, 0]

    page.locator('[data-act="done"]').click()
    results = page.evaluate("""async () => {
        const m = await import('./js/words.js');
        const adds = await Promise.allSettled(Array.from({length: 12}, () => m.addWord('Kiki')));
        return [adds.filter(a => a.status === 'fulfilled').length, (await m.loadWords()).length];
    }""")
    assert results == [11, 11]
    _open_parent(page)
    expect(page.locator(".word-row")).to_have_count(11)
    expect(page.locator('[data-act="add-word"]')).to_be_hidden()
    page.locator('[data-role="name"]').fill("Bo")
    page.locator('[data-act="done"]').click()
    page.locator('[data-area="words"]').click()
    expect(page.locator(".word-tile")).to_have_count(12)


def test_word_address_waits_for_storage_before_redirecting(server, page):
    page.add_init_script("""window.__plays = [];
        const open = indexedDB.open.bind(indexedDB);
        indexedDB.open = (...args) => args[0].startsWith('quiet-lines-words:') && !window.readWords
            ? {} : open(...args);
    """)
    _home(page, server)
    page.evaluate("""() => {
        sessionStorage.setItem('toddler.lastone.v1', 'armed');
        location.hash = '#/make/missing';
    }""")
    _screen_is(page, "make")
    retry = page.locator('[data-act="retry"]')
    expect(retry).to_be_visible(timeout=10000)
    assert page.evaluate("location.hash") == "#/make/missing"
    page.evaluate("window.readWords = true")
    retry.click()
    _screen_is(page, "home")
    assert page.evaluate("[location.hash, sessionStorage.getItem('toddler.lastone.v1'), window.__plays]") == [
        "#/", "armed", []]


def test_name_only_word_accepts_two_fingers_and_puts_a_palm_back(server, page):
    page.add_init_script("window.__plays = []")
    _home(page, server)
    _open_parent(page)
    page.locator('[data-role="name"]').fill("Bo")
    page.locator('[data-act="done"]').click()
    page.locator('[data-area="words"]').click()
    expect(page).to_have_url(re.compile(r"#/make/name$"))
    expect(page.locator('[data-act="back"]')).to_have_count(0)
    page.go_back()
    _screen_is(page, "home")
    page.go_forward()
    _screen_is(page, "make")
    hand = _Hand(page)
    first = '.make-letter[data-index="0"]'
    start = _centre(page, first)
    end = (start[0], start[1] - 70)
    hand.touch("touchStart", *start)
    hand.touch("touchMove", *end)
    expect(page.locator('[data-act="restart"]')).to_be_visible()
    hand.pen("mousePressed", 8, 8)
    hand.pen("mouseReleased", 8, 8)
    hand.touch("touchEnd")
    assert _centre(page, first) == pytest.approx(start, abs=1)
    expect(page.locator('[data-act="restart"]')).to_be_hidden()
    page.wait_for_timeout(1600)  # past the palm guard's quiet period
    # An off-target drag beyond the stage stops whole at its edge and stays there.
    hand.drag([(start, (1, start[1]))])
    stage = page.locator(".make-stage").bounding_box()
    assert page.locator(first).bounding_box()["x"] == pytest.approx(stage["x"], abs=1)
    expect(page.locator(".make-letter.placed")).to_have_count(0)
    second = '.make-letter[data-index="1"]'
    hand.drag([(_centre(page, first), _centre(page, '.make-place[data-letter="B"]')),
               (_centre(page, second), _centre(page, '.make-place[data-letter="o"]'))])
    expect(page.locator(".make.done")).to_be_visible()
    assert page.evaluate("window.__plays") == []


def test_done_after_a_word_that_could_not_be_saved_warns_once_then_leaves(server, page):
    _home(page, server)
    _open_parent(page)
    row = _add_word_row(page, "Mom")
    # From here every storage open fails, as when iPadOS has dropped the database.
    page.evaluate("""() => { indexedDB.open = () => { const req = {};
        setTimeout(() => req.onerror?.(new Event('error'))); return req; }; }""")
    row.locator(".name-input").fill("Mommy")
    page.locator('[data-act="done"]').click()                 # commits the field first, then waits
    expect(page.locator('[data-role="word-status"]')).to_contain_text("tap Done again")
    expect(page.locator(".parent")).to_be_visible()           # the first Done stays and says so
    expect(page.locator('[data-role="word-status"]')).to_contain_text("tap Done again")
    row.locator(".name-input").fill("Mama")                    # a later change fails too:
    row.locator(".name-input").press("Enter")
    page.locator('[data-act="done"]').click()
    expect(page.locator('[data-role="word-status"]')).to_contain_text("tap Done again")
    page.wait_for_timeout(300)
    expect(page.locator(".parent")).to_be_visible()           # it is told about afresh
    page.locator('[data-act="done"]').click()
    expect(page.locator(".parent")).to_have_count(0)          # and the next Done leaves without them


def _background_and_back(page):
    """The app goes into the background and comes back: both properties the app reads, as iPadOS sets them."""
    page.evaluate("""() => {
        const set = (hidden) => {
            Object.defineProperty(document, 'hidden', {value: hidden, configurable: true});
            Object.defineProperty(document, 'visibilityState', {value: hidden ? 'hidden' : 'visible', configurable: true});
            document.dispatchEvent(new Event('visibilitychange'));
        };
        set(true); set(false); }""")


# A stand-in for the device's speech synthesis (Chromium's has no voices here): it keeps what was asked to
# be said, with which voice, and counts cancels. window.__voices, if set first, replaces its one voice.
_SPEECH = """(() => {
    window.__said = []; window.__spoken = []; window.__cancels = 0;
    class Synth extends EventTarget {
        constructor() { super(); this.current = null; this.pending = false; }
        get speaking() { return !!this.current; }
        getVoices() {
            return window.__voices ?? [{name: 'Samantha', lang: 'en-US', localService: true, default: true,
                                         voiceURI: 'com.apple.voice.compact.en-US.Samantha'}];
        }
        speak(u) {
            this.current = u; (window.__utterances ||= []).push(u);
            window.__said.push({text: u.text, voice: u.voice?.name, lang: u.lang});
            // window.__speechFails: the synthesizer reports it couldn't say this one
            if (window.__speechFails) setTimeout(() => { this.current = null; u.onerror?.({error: 'synthesis-failed'}); });
        }
        cancel() { window.__cancels++; this.current = null; }
    }
    Object.defineProperty(window, 'speechSynthesis', {value: new Synth(), configurable: true});
    window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
})()"""


def test_a_letter_held_as_the_app_goes_to_the_background_is_let_go(server, page):
    page.add_init_script("window.__plays = []")
    _home(page, server)
    page.evaluate("localStorage.setItem('toddler.settings.v1', JSON.stringify({name: 'Bo'}))")
    page.evaluate("location.hash = '#/make/name'")
    tile = '.make-letter[data-index="0"]'
    page.wait_for_selector(tile)
    start = page.locator(tile).bounding_box()
    hand = _Hand(page)
    x, y = _centre(page, tile)
    hand.fingers("touchStart", [(x, y)])
    hand.fingers("touchMove", [(x + 60, y - 40)])
    hand.fingers("touchMove", [(x + 120, y - 80)])
    # iPadOS can drop the lift of a touch that was down when the app went into the background.
    _background_and_back(page)
    assert page.locator(tile).bounding_box() == start          # the drag went back where it began
    expect(page.locator('[data-act="restart"]')).to_be_hidden() # and it doesn't count as a move
    hand.fingers("touchEnd", [])                               # its late lift does nothing
    assert page.locator(tile).bounding_box() == start
    assert page.evaluate("window.__plays") == []
    _place_letter(page, hand, 0)                               # and the letter can be picked up again


@static_host
def test_a_finished_word_is_said_once_in_the_ipads_own_voice(server, page):
    page.add_init_script(_SPEECH)
    page.add_init_script("window.__plays = []; window.__clicks = []")
    _home(page, server)
    _open_parent(page)
    expect(page.locator('[data-role="word-voice"]')).to_contain_text("own voice: Samantha")
    _add_word_row(page, "Mommy")
    page.locator('[data-act="done"]').click()
    page.locator('[data-area="words"]').click()
    _screen_is(page, "make")
    page.reload()                                              # nothing is said on arriving or a reload
    _ready(page)
    assert page.evaluate("[window.__spoken, window.__said]") == [[], []]
    hand = _Hand(page)
    speaker = '[data-act="say"]'
    expect(page.locator(speaker)).to_be_visible()
    hand.tap(*_centre(page, speaker))                          # the speaker says the word, at any time
    assert page.evaluate("window.__said") == [{"text": "Mommy", "voice": "Samantha", "lang": "en-US"}]
    hand.tap(*_centre(page, '.make-letter[data-index="0"]'))   # a letter's name cuts it short
    assert page.evaluate("[window.__cancels, window.__plays]") == [1, [["en-jenny/letter.m.en"]]]
    for index in range(4):
        _place_letter(page, hand, index)
    assert page.evaluate("window.__spoken") == ["Mommy"]       # placing a letter says nothing
    _place_letter(page, hand, 4)
    expect(page.locator(".make.done")).to_be_visible()
    assert page.evaluate("window.__spoken") == ["Mommy", "Mommy"]   # the finishing drop, once
    page.wait_for_function("window.__clicks.length === 5")      # its click still lands
    _background_and_back(page)                                  # going away stops the word
    assert page.evaluate("window.__cancels") == 2
    # Chromium's emulated touch drops every second tap's click on one button, so a click from here on.
    page.locator(speaker).click()
    page.locator('[data-act="restart"]').click()               # so does Start over
    assert page.evaluate("[window.__spoken.length, window.__cancels]") == [3, 3]
    page.locator(speaker).click()
    page.locator('[data-act="home"]').click()                  # and leaving
    _screen_is(page, "home")
    assert page.evaluate("[window.__spoken.length, window.__cancels]") == [4, 4]


def test_with_no_voice_on_the_device_a_word_is_made_in_silence(server, page):
    page.add_init_script("window.__voices = []")               # as an iPad can report before voiceschanged
    page.add_init_script(_SPEECH)
    _home(page, server)
    _open_parent(page)
    note = page.locator('[data-role="word-voice"]')
    expect(note).to_contain_text("no English voice on the device")
    page.evaluate("""() => { window.__voices = [{name: 'Daniel', lang: 'en-GB', localService: true}];
        speechSynthesis.dispatchEvent(new Event('voiceschanged')); }""")
    expect(note).to_contain_text("own voice: Daniel")            # the list filled in late
    page.evaluate("window.__voices = []")
    page.locator('[data-role="name"]').fill("Bo")
    page.locator('[data-act="done"]').click()
    page.locator('[data-area="words"]').click()
    _screen_is(page, "make")
    speaker = page.locator('[data-act="say"]')
    expect(speaker).to_be_hidden()
    hand = _Hand(page)
    _place_letter(page, hand, 0)
    _place_letter(page, hand, 1)
    expect(page.locator(".make.done")).to_be_visible()
    assert page.evaluate("[window.__spoken, window.__said]") == [[], []]
    # Remote voices only (desktop Chrome's): still none, as they would send the word away.
    page.evaluate("""() => { window.__voices = [{name: 'Google US English', lang: 'en-US', localService: false}];
        speechSynthesis.dispatchEvent(new Event('voiceschanged')); }""")
    expect(speaker).to_be_hidden()
    # A local voice arriving without an event shows the speaker at the next touch.
    page.evaluate("window.__voices = [{name: 'Daniel', lang: 'en-GB', localService: true}]")
    hand.tap(*_centre(page, '.make-letter[data-index="0"]'))
    expect(speaker).to_be_visible()
    # No speech synthesis at all: no speaker, and finishing says nothing and breaks nothing.
    page.evaluate("Object.defineProperty(window, 'speechSynthesis', {value: undefined, configurable: true})")
    page.locator('[data-act="restart"]').click()
    hand.tap(*_centre(page, '.make-letter[data-index="0"]'))
    expect(speaker).to_be_hidden()
    _place_letter(page, hand, 0)
    _place_letter(page, hand, 1)
    expect(page.locator(".make.done")).to_be_visible()
    assert page.evaluate("window.__spoken") == []


def _make_name(page, server, name):
    _home(page, server)
    page.evaluate(f"localStorage.setItem('toddler.settings.v1', JSON.stringify({{name: '{name}'}}))")
    page.evaluate("location.hash = '#/make/name'")
    page.wait_for_selector('.make-letter[data-index="0"]')


@static_host
def test_a_new_word_or_letter_replaces_the_word_being_said(server, page):
    page.add_init_script(_SPEECH)
    page.add_init_script(_HOLD_AUDIO)
    _make_name(page, server, "Bo")
    speaker = page.locator('[data-act="say"]')
    speaker.click()
    speaker.click()                                            # the second replaces the first
    assert page.evaluate("[window.__spoken, window.__cancels]") == [["Bo", "Bo"], 1]
    # The first one's late end can't touch the second: its handlers are gone.
    assert page.evaluate("window.__utterances[0].onend === null && window.__utterances[0].onerror === null")
    hand = _Hand(page)
    hand.tap(*_centre(page, '.make-letter[data-index="1"]'))  # a letter's name cuts the word
    assert page.evaluate("window.__cancels") == 2
    page.wait_for_function("window.__started.length === 1")
    # A letter still loading when the word is asked for never starts.
    page.evaluate("window.__gate = {part: 'letter.b.en'}")
    hand.tap(*_centre(page, '.make-letter[data-index="0"]'))
    page.wait_for_function("window.__gate.waiting")
    speaker.click()
    page.evaluate("window.__loaded = []; window.__gate.open()")
    page.wait_for_function("window.__loaded.includes('en-jenny/letter.b.en')")   # its turn has come and gone
    page.wait_for_timeout(100)
    assert page.evaluate("window.__started") == ["en-jenny/letter.o.en"]
    assert page.evaluate("window.__spoken") == ["Bo", "Bo", "Bo"]


@static_host
def test_with_no_voice_a_finished_word_leaves_a_letter_playing(server, page):
    page.add_init_script("window.__voices = []")
    page.add_init_script(_SPEECH)
    page.add_init_script(_HOLD_AUDIO)
    _make_name(page, server, "Bo")
    page.evaluate("window.__looping = true")                   # the letter's name keeps playing
    hand = _Hand(page)
    hand.tap(*_centre(page, '.make-letter[data-index="0"]'))
    page.wait_for_function("window.__started.length === 1")
    _place_letter(page, hand, 0)
    _place_letter(page, hand, 1)
    expect(page.locator(".make.done")).to_be_visible()
    assert page.evaluate("[window.__cut, window.__spoken]") == [[], []]   # nothing to say: nothing cut
    page.evaluate("window.__release()")


def test_the_make_bar_keeps_88_pt_buttons_in_a_narrow_window(server, page):
    page.add_init_script("window.__voices = []")               # the voice list arrives late, below
    page.add_init_script(_SPEECH)
    page.set_viewport_size({"width": 375, "height": 800})
    _home(page, server)
    page.evaluate("import('./js/words.js').then(m => m.addWord('Mo'))")
    _make_name(page, server, "Bo")
    expect(page.locator('[data-act="back"]')).to_be_visible()
    # Two letters fit both ways up (the turned window's bar is one row), so both are loose, as set.
    expect(page.locator(".make-letter.placed")).to_have_count(0)
    stage = page.locator(".make-stage").bounding_box()
    page.evaluate("""() => { window.__voices = [{name: 'Daniel', lang: 'en-GB', localService: true}];
        speechSynthesis.dispatchEvent(new Event('voiceschanged')); }""")
    expect(page.locator('[data-act="say"]')).to_be_visible()
    assert page.locator(".make-stage").bounding_box() == stage # the speaker had its room already
    hand = _Hand(page)
    x, y = _centre(page, '.make-letter[data-index="0"]')
    hand.drag([((x, y), (x + 30, y - 40))])                    # a move, not a placing
    expect(page.locator('[data-act="restart"]')).to_be_visible()
    assert page.locator(".make-stage").bounding_box() == stage # Start over had its room already
    for width in (375, 440, 464):                              # the groups never touch
        page.set_viewport_size({"width": width, "height": 800})
        page.wait_for_timeout(100)
        _bar_buttons_apart(page, width)


def _until(page, js, timeout=10000):
    """Poll a page expression, awaiting it, until it's true, in real time (timeout in ms). wait_for_function counts a
    returned promise as true at once, so an import(...) or async check there doesn't wait at all, and a paused page
    clock stops its frames."""
    deadline = time.monotonic() + timeout / 1000
    while not page.evaluate(js):
        assert time.monotonic() < deadline, js
        page.wait_for_timeout(50)


def _bar_buttons_apart(page, width):
    boxes = [page.locator(f'[data-act="{a}"]').bounding_box() for a in ("home", "back", "say", "restart")]
    left, right = boxes[1], boxes[2]
    if abs(left["y"] - right["y"]) < 1:                        # one row: a real gap between Back and the speaker
        assert right["x"] - (left["x"] + left["width"]) >= 24, boxes
    for i, a in enumerate(boxes):
        assert a["width"] >= 88 and a["height"] >= 88 and a["x"] >= 0 and a["x"] + a["width"] <= width, boxes
        for b in boxes[i + 1:]:
            assert a["x"] + a["width"] <= b["x"] or b["x"] + b["width"] <= a["x"] \
                or a["y"] + a["height"] <= b["y"] or b["y"] + b["height"] <= a["y"], boxes



@pytest.mark.parametrize("vp", [*VIEWPORTS, {"width": 459, "height": 752}],
                         ids=lambda v: f"{v['width']}x{v['height']}")
def test_copy_the_model_and_drag_with_spares(server, page, vp):
    page.set_viewport_size(vp)
    page.add_init_script(_SPEECH)
    page.add_init_script("window.__plays = []")
    _home(page, server)
    page.evaluate("""async () => {
        const {saveSettings} = await import('./js/settings.js');
        saveSettings({name: 'Watermelon', guide: 'above', spare: 2});
        location.hash = '#/make/name';
    }""")
    _screen_is(page, "make")
    # Each outer SVG group is one model line. Its letters must break at the same places as the boxes.
    rows = page.evaluate("""() => {
        const places = [...document.querySelectorAll('.make-place')];
        const ys = places.map(p => p.getBoundingClientRect().top);
        return [[...new Set(ys)].map(y => ys.filter(top => top === y).length),
            [...document.querySelectorAll('.make-model svg > g')].map(line => line.children.length)];
    }""")
    split = vp["width"] == 459
    if split:   # the model doesn't fit this window both ways up beside 88-pt letters: faint letters instead
        assert rows[1] == [] and sum(rows[0]) == 10
        expect(page.locator(".make-place svg").first).to_be_visible()
    else:
        assert rows[0] == rows[1] and sum(rows[0]) == 10
        expect(page.locator(".make-place svg").first).to_be_hidden()
    expect(page.locator(".make-letter.spare")).to_have_count(2)
    for box in page.locator(".make-letter").all():
        r = box.bounding_box()
        assert r["width"] >= 88 and r["height"] >= 88
        assert 0 <= r["x"] and r["x"] + r["width"] <= vp["width"] + .1
        assert 0 <= r["y"] and r["y"] + r["height"] <= vp["height"] + .1
    hand = _Hand(page)
    spare = '.make-letter[data-index="10"]'
    origin = _centre(page, spare)
    empty = _centre(page, '.make-place[data-letter="W"]')
    hand.drag([(origin, empty)])
    assert _centre(page, spare) == pytest.approx(empty, abs=1)
    expect(page.locator(spare)).not_to_have_class(re.compile(r"\bplaced\b"))
    hand.drag([(empty, origin)])
    loose = page.locator(".make-letter:not(.placed):not(.spare)")
    indexes = loose.evaluate_all("bs => bs.map(b => +b.dataset.index)")
    assert len(indexes) == (1 if split else 10)
    for index in indexes:
        _place_letter(page, hand, index)
    expect(page.locator(".make.done .placed")).to_have_count(10)
    expect(page.locator(".make-letter.spare.placed")).to_have_count(0)
    page.wait_for_function("""getComputedStyle(document.querySelector('.make.done .placed')).backgroundColor
        === 'rgb(223, 232, 220)'""")
    assert page.locator(spare).evaluate("b => getComputedStyle(b).backgroundColor") != "rgb(223, 232, 220)"
    assert page.evaluate("window.__spoken") == ["Watermelon"]
    hand.tap(*_centre(page, spare))
    ch = page.locator(spare).get_attribute("data-letter")
    assert page.evaluate("window.__plays") == [[f"letter.{ch}.en"]]


def test_hidden_word_restores_faint_letters_when_its_last_cue_goes(server, page):
    page.add_init_script(_SPEECH)
    _make_name(page, server, "Bo")
    page.evaluate("import('./js/settings.js').then(m => m.saveSettings({guide: 'hidden', spare: 1}))")
    # A setting changes only on a fresh deal, including Start over.
    expect(page.locator(".make-place svg").first).to_be_visible()
    _place_letter(page, _Hand(page), 0)
    page.locator('[data-act="restart"]').click()
    expect(page.locator(".make-letter.spare")).to_have_count(1)
    faint = page.locator(".make-place svg").first
    expect(faint).to_be_hidden()
    expect(page.locator(".make-model")).to_have_count(0)
    tile = page.locator('.make-letter[data-index="0"]')
    before = tile.bounding_box()
    page.evaluate("window.__voices = []; speechSynthesis.dispatchEvent(new Event('voiceschanged'))")
    expect(faint).to_be_visible()
    assert tile.bounding_box() == before
    page.evaluate("delete window.__voices")
    _background_and_back(page)
    expect(faint).to_be_hidden()
    assert tile.bounding_box() == before
    assert page.evaluate("window.__spoken") == []


@pytest.mark.parametrize("broken", [False, True], ids=["photo", "unreadable-photo"])
def test_hidden_word_uses_a_decoded_picture_as_its_cue(server, page, broken):
    page.add_init_script("window.__voices = []")
    page.add_init_script(_SPEECH)
    _home(page, server)
    _open_parent(page)
    row = _add_word_row(page, "Mommy")
    row.locator('[type="file"]').set_input_files({"name": "blocks.jpg", "mimeType": "image/jpeg",
                                                 "buffer": _photo(page, 640, 480)})
    expect(row.locator('[data-act="clear-picture"]')).to_be_visible()
    page.locator('[data-setting="guide"] [data-value="hidden"]').click()
    if broken:
        # The stored picture exists but its bytes can't be displayed.
        page.evaluate("""() => {
            const makeURL = URL.createObjectURL.bind(URL);
            URL.createObjectURL = b => makeURL(b.type === 'image/jpeg' ? new Blob(['broken'], {type: b.type}) : b);
            const NativeImage = window.Image;
            window.Image = function () {
                const image = new NativeImage();
                image.addEventListener('error', () => { window.pictureFailed = true; });
                return image;
            };
        }""")
    page.locator('[data-act="done"]').click()
    page.locator('[data-area="words"]').click()
    _screen_is(page, "make")
    expect(page.locator('[data-act="say"]')).to_be_hidden()
    if broken:
        page.wait_for_function("window.pictureFailed")
        expect(page.locator(".make-place svg").first).to_be_visible()
    else:
        expect(page.locator(".make-place svg").first).to_be_hidden()
    assert page.evaluate("window.__spoken") == []


@static_host
def test_last_one_disables_even_a_spare_held_during_the_finishing_drop(server, page):
    page.add_init_script(_SPEECH)
    page.add_init_script(_HOLD_AUDIO)
    _home(page, server)
    _open_parent(page)
    page.locator('[data-role="name"]').fill("Bo")
    page.locator('[data-setting="place"] [data-value="first"]').click()
    page.locator('[data-setting="spare"] [data-value="2"]').click()
    page.locator('[data-act="lastone"]').click()
    page.locator('[data-area="words"]').click()
    _screen_is(page, "make")
    expect(page.locator(".make-letter.placed")).to_have_count(1)
    hand = _Hand(page)
    spare = '.make-letter[data-index="2"]'
    ch = page.locator(spare).get_attribute("data-letter")
    hand.tap(*_centre(page, spare))
    page.wait_for_function("window.__started.length === 1")
    assert page.evaluate("window.__started") == [f"en-jenny/letter.{ch}.en"]
    # CDP touchEnd lifts every finger. Use a second pointer for the drop so the real touch
    # on the spare can stay down until after the word has been said.
    hand.touch("touchStart", *_centre(page, spare))
    page.mouse.move(*_centre(page, '.make-letter[data-index="0"]'))
    page.mouse.down()
    page.mouse.move(*_centre(page, '.make-place[data-letter="B"]'), steps=8)
    page.mouse.up()
    expect(page.locator(".make.last-done .make-letter:disabled")).to_have_count(4)
    hand.touch("touchEnd")
    assert page.evaluate("window.__spoken") == ["Bo"]
    assert page.evaluate("window.__plays") == [[f"en-jenny/letter.{ch}.en"]]
    expect(page.get_by_role("button", name="Goodnight")).to_be_visible()
    expect(page.locator('[data-act="say"]')).to_be_hidden()


def test_find_ear_needs_room_distinct_words_a_voice_and_the_parent_setting(server, page):
    page.add_init_script(_SPEECH)
    _home(page, server)
    _open_parent(page)
    _add_word_row(page, "Mo")
    page.locator('[data-role="name"]').fill("Bo")
    page.locator('[data-act="done"]').click()
    page.locator('[data-area="words"]').click()
    ear = page.locator('[data-act="find"]')
    expect(page.locator(".word-tile")).to_have_count(2)
    expect(ear).to_be_hidden()
    page.locator('[data-act="home"]').click()
    _open_parent(page)
    page.locator('[data-setting="find"] [data-value="2"]').click()
    page.locator('[data-role="name"]').fill("MO")
    page.locator('[data-act="done"]').click()
    page.locator('[data-area="words"]').click()
    expect(page.locator(".word-tile")).to_have_count(2)
    expect(ear).to_be_hidden()
    page.evaluate("import('./js/words.js').then(m => m.addWord('Mommy'))")
    expect(ear).to_be_visible()
    page.evaluate("window.__voices = []; speechSynthesis.dispatchEvent(new Event('voiceschanged'))")
    expect(ear).to_be_hidden()
    page.evaluate("delete window.__voices; speechSynthesis.dispatchEvent(new Event('voiceschanged'))")
    expect(ear).to_be_visible()
    page.evaluate("""async () => {
        const m = await import('./js/words.js');
        for (let i = 0; i < 9; i++) await m.addWord('Mo');
    }""")
    expect(ear).to_be_hidden()
    page.reload()
    _ready(page)
    expect(page.locator(".word-tile")).to_have_count(12)
    expect(ear).to_be_hidden()
    page.evaluate("import('./js/words.js').then(m => m.removeWord(m.wordList().at(-1).id))")
    expect(ear).to_be_hidden()   # the open page still has twelve tiles
    page.reload()
    _ready(page)
    expect(page.locator(".word-tile")).to_have_count(11)
    expect(ear).to_be_visible()
    assert page.evaluate("window.__spoken") == []


@static_host
def test_find_question_survives_navigation_with_a_waiting_update(server, page):
    page.add_init_script(_SPEECH)
    _home(page, server)
    _open_parent(page)
    for text in ["Mommy", "Mo"]:
        _add_word_row(page, text)
    page.locator('[data-role="name"]').fill("Bo")
    page.locator('[data-setting="find"] [data-value="3"]').click()
    page.locator('[data-act="done"]').click()
    page.locator('[data-area="words"]').click()
    _screen_is(page, "words")
    css = server["app_dir"] / "app.css"
    css.write_text(css.read_text() + "\n/* Find update */\n")
    build_site(server["out"], server["pack"], app_dir=server["app_dir"])
    page.evaluate("navigator.serviceWorker.getRegistration().then(r => r.update())")
    assert _wait_for_waiting_worker(page)
    # Record the actual event and screen at speak(), so deferred speech cannot pass this check.
    page.evaluate("""() => {
        const speak = speechSynthesis.speak.bind(speechSynthesis);
        speechSynthesis.speak = u => {
            window.spokeDuring = [window.event?.type, document.querySelector('#app').dataset.screen];
            speak(u);
        };
    }""")
    hand = _Hand(page)
    hand.tap(*_centre(page, '[data-act="find"]'))
    _screen_is(page, "find")
    assert page.evaluate("window.spokeDuring") == ["click", "words"]
    question = page.evaluate("speechSynthesis.current.text")
    assert page.evaluate("window.__spoken") == [question]
    target = re.fullmatch(r"Where's (Mommy|Mo|Bo)\?", question).group(1)
    buttons = page.locator(".find .word-tile")
    expect(buttons).to_have_count(3)
    expect(page.locator(".find .word-thumb")).to_have_count(0)
    labels = buttons.evaluate_all("bs => bs.map(b => b.ariaLabel)")
    other = next(text for text in labels if text != target)
    page.get_by_role("button", name=other, exact=True).click()
    assert page.evaluate("speechSynthesis.current.text") == other
    expect(page.locator(".found")).to_have_count(0)
    page.get_by_role("button", name=target, exact=True).click()
    assert page.evaluate("speechSynthesis.current.text") == target
    expect(page.locator(".found")).to_have_attribute("aria-label", target)
    page.locator('[data-act="say"]').click()
    assert page.evaluate("speechSynthesis.current.text") == question
    expect(page.locator(".found")).to_have_count(1)
    page.locator('[data-act="next"]').click()
    expect(page.locator(".found")).to_have_count(0)
    next_question = page.evaluate("speechSynthesis.current.text")
    assert next_question.startswith("Where's ") and next_question != question
    page.locator('[data-act="back"]').click()
    _screen_is(page, "words")
    assert page.evaluate("speechSynthesis.current") is None
    page.go_back()
    _screen_is(page, "find")
    assert page.evaluate("window.__spoken") == [question, other, target, question, next_question]
    assert page.evaluate("speechSynthesis.current") is None
    page.reload()
    _ready(page)
    _screen_is(page, "find")
    assert page.evaluate("window.__spoken") == []


def test_find_direct_visit_and_stale_round_after_another_window_edits(server, page):
    page.add_init_script(_SPEECH)
    _home(page, server)
    page.evaluate("""async () => {
        const {saveSettings} = await import('./js/settings.js');
        const m = await import('./js/words.js');
        saveSettings({name: 'Bo', find: 3});
        await m.addWord('Mo');
    }""")
    page.goto(server["base"] + "/index.html#/find")
    _ready(page)
    _screen_is(page, "find")
    expect(page.locator(".find .word-tile")).to_have_count(2)
    assert page.evaluate("window.__spoken") == []
    other = page.context.new_page()
    other.goto(server["base"] + "/#/words")
    _ready(other)
    other.evaluate("import('./js/words.js').then(m => m.renameWord(m.wordList()[0].id, 'Mommy'))")
    _until(page, "async () => (await import('./js/words.js')).wordList()[0].text === 'Mommy'")
    page.get_by_role("button", name="Mo", exact=True).click()
    expect(page.get_by_role("button", name="Mommy", exact=True)).to_be_visible()
    assert re.fullmatch(r"Where's (Mommy|Bo)\?", page.evaluate("speechSynthesis.current.text"))
    expect(page.locator(".found")).to_have_count(0)
    other.evaluate("import('./js/settings.js').then(m => m.saveSettings({name: ''}))")
    page.locator('[data-act="say"]').click()
    _screen_is(page, "words")
    expect(page.locator(".word-tile")).to_have_count(1)
    assert page.evaluate("speechSynthesis.current") is None
    other.close()
    page.evaluate("import('./js/words.js').then(m => m.removeWord(m.wordList()[0].id))")
    page.evaluate("location.hash = '#/find'")
    expect(page).to_have_url(re.compile(r"#/$"))
    assert page.evaluate("window.__spoken.length") == 1


def test_find_losing_the_voice_leaves_silently_and_the_moon_cuts_a_question(server, page):
    page.add_init_script(_SPEECH)
    _home(page, server)
    _open_parent(page)
    _add_word_row(page, "Mo")
    page.locator('[data-role="name"]').fill("Bo")
    page.locator('[data-setting="find"] [data-value="2"]').click()
    page.locator('[data-act="lastone"]').click()
    page.locator('[data-area="words"]').click()
    page.locator('[data-act="find"]').click()
    _screen_is(page, "find")
    page.evaluate("window.__voices = []")
    page.locator('[data-act="next"]').click()
    _screen_is(page, "words")
    assert page.evaluate("speechSynthesis.current") is None
    page.evaluate("delete window.__voices; speechSynthesis.dispatchEvent(new Event('voiceschanged'))")
    page.locator('[data-act="find"]').click()
    _screen_is(page, "find")
    target = re.fullmatch(r"Where's (Mo|Bo)\?", page.evaluate("speechSynthesis.current.text")).group(1)
    page.get_by_role("button", name=target, exact=True).click()
    expect(page.locator(".found")).to_be_visible()
    expect(page.locator('[data-act="next"]')).to_be_visible()
    page.locator('[data-act="say"]').click()
    page.get_by_role("button", name="Goodnight").click()
    _screen_is(page, "goodnight")
    assert page.evaluate("speechSynthesis.current") is None


def test_long_name_keeps_twelve_choices_and_still_says_the_finish(server, page):
    page.add_init_script(_SPEECH)
    _home(page, server)
    page.evaluate("""async () => {
        const {saveSettings} = await import('./js/settings.js');
        saveSettings({name: 'MMMMMMWWWWWW', place: 'first', spare: 2, guide: 'hidden'});
        location.hash = '#/make/name';
    }""")
    _screen_is(page, "make")
    expect(page.locator(".make-letter.placed")).to_have_count(11)
    expect(page.locator(".make-letter.spare")).to_have_count(0)
    expect(page.locator('[data-act="say"]')).to_be_hidden()
    expect(page.locator(".make-place svg").first).to_be_visible()  # no picture or tappable speaker
    _place_letter(page, _Hand(page), 0)
    expect(page.locator(".make.done .placed")).to_have_count(12)
    assert page.evaluate("window.__spoken") == ["MMMMMMWWWWWW"]


def test_a_finished_word_shows_whole_above_a_spare_left_on_it(server, page):
    page.add_init_script(_SPEECH)
    page.add_init_script("window.__plays = []")
    _make_name(page, server, "Bo")
    page.evaluate("import('./js/settings.js').then(m => m.saveSettings({name: 'Bo', place: 'first', spare: 1}))")
    page.locator('[data-act="restart"]').evaluate("b => b.click()")   # a fresh deal reads the settings
    expect(page.locator(".make-letter.spare")).to_have_count(1)
    hand = _Hand(page)
    o = _centre(page, '.make-place[data-letter="o"]')
    hand.drag([(_centre(page, ".make-letter.spare"), (o[0] + 10, o[1] + 10))])   # over the placed o
    _place_letter(page, hand, 0)
    expect(page.locator(".make.done")).to_be_visible()
    top = page.evaluate("([x, y]) => document.elementFromPoint(x, y).closest('.make-letter')?.dataset.letter", list(o))
    assert top == "o"
    # The spare glided back to the tray, clear of the word, and both still answer a tap.
    page.wait_for_timeout(300)
    spare, places = page.locator(".make-letter.spare").bounding_box(), page.locator(".make-place").all()
    for p in (q.bounding_box() for q in places):
        assert spare["y"] >= p["y"] + p["height"] or spare["x"] >= p["x"] + p["width"] or spare["x"] + spare["width"] <= p["x"]
    page.evaluate("window.__plays = []")
    hand.tap(*o)
    page.locator(".make-letter.spare").click()
    ch = page.locator(".make-letter.spare").get_attribute("data-letter")
    assert [p[-1] for p in page.evaluate("window.__plays")] == ["letter.o.en", f"letter.{ch}.en"]


def test_not_shown_gets_its_faint_letters_back_when_the_voice_fails(server, page):
    page.add_init_script(_SPEECH)
    _make_name(page, server, "Bo")
    page.evaluate("import('./js/settings.js').then(m => m.saveSettings({name: 'Bo', guide: 'hidden'}))")
    page.locator('[data-act="restart"]').evaluate("b => b.click()")
    expect(page.locator(".make-place svg").first).to_be_hidden()      # the speaker is the only cue
    page.evaluate("window.__speechFails = true")
    page.locator('[data-act="say"]').click()
    expect(page.locator(".make-place svg").first).to_be_visible()     # it couldn't say it: letters back
    page.evaluate("window.__speechFails = false")
    page.locator('[data-act="restart"]').evaluate("b => b.click()")  # a new deal tries the voice again
    expect(page.locator(".make-place svg").first).to_be_hidden()


def _find_setup(page, server, words, find=2, name=""):
    _home(page, server)
    page.evaluate("""async ([words, find, name]) => {
        const {saveSettings} = await import('./js/settings.js');
        const m = await import('./js/words.js');
        saveSettings({name, find});
        for (const w of words) await m.addWord(w);
    }""", [words, find, name])


def test_find_answers_nothing_while_another_windows_change_is_read(server, page):
    page.add_init_script(_SPEECH)
    _find_setup(page, server, ["Mo", "Bo"])
    page.evaluate("location.hash = '#/find'")
    _screen_is(page, "find")
    # This window's database reads hang (each times out after 3 s); another window renames Mo.
    page.evaluate("async () => { window.__words = await import('./js/words.js'); indexedDB.open = () => ({}); }")
    other = page.context.new_page()
    other.goto(server["base"] + "/#/words")
    _ready(other)
    other.evaluate("import('./js/words.js').then(m => m.renameWord(m.wordList()[0].id, 'Mommy'))")
    other.close()
    page.wait_for_function("!window.__words.wordsFresh()")   # (a promise would count as true at once)
    page.get_by_role("button", name="Mo", exact=True).click()
    page.locator('[data-act="next"]').click()
    assert page.evaluate("window.__spoken") == []                    # nothing said, nothing marked
    expect(page.locator(".found")).to_have_count(0)
    page.wait_for_timeout(3500)                                      # the reread timed out: still stale
    page.get_by_role("button", name="Mo", exact=True).click()
    assert page.evaluate("[window.__spoken, window.__words.wordsFresh()]") == [[], False]
    page.evaluate("delete indexedDB.open")                           # the database answers again
    page.locator('[data-act="say"]').click()                         # this tap starts a new reread, silently
    assert page.evaluate("window.__spoken") == []
    page.wait_for_function("window.__words.wordsFresh()")
    assert page.evaluate("window.__words.wordList().map(w => w.text)") == ["Mommy", "Bo"]
    page.locator('[data-act="say"]').click()                         # the round had Mo: a fresh one is asked
    expect(page.get_by_role("button", name="Mommy", exact=True)).to_be_visible()
    assert re.fullmatch(r"Where's (Mommy|Bo)\?", page.evaluate("window.__spoken[0]"))


def test_find_waits_for_voices_that_come_late_on_a_cold_load(server, page):
    page.add_init_script("window.__voices = []")
    page.add_init_script(_SPEECH)
    _find_setup(page, server, ["Mo", "Bo"])
    page.goto(server["base"] + "/index.html#/find")
    _ready(page)
    page.wait_for_timeout(300)
    expect(page).to_have_url(re.compile(r"#/find$"))                 # not sent away yet
    expect(page.locator('[data-act="home"]')).to_be_visible()
    expect(page.locator(".find .word-tile")).to_have_count(0)
    page.evaluate("""() => { window.__voices = [{name: 'Daniel', lang: 'en-GB', localService: true}];
        speechSynthesis.dispatchEvent(new Event('voiceschanged')); }""")
    expect(page.locator(".find .word-tile")).to_have_count(2)
    expect(page.locator('[data-act="say"]')).to_be_visible()
    assert page.evaluate("window.__spoken") == []                    # dealt silently
    # With no voice ever, it goes back to the words.
    page.evaluate("window.__voices = []")
    page.reload()
    _ready(page)
    expect(page).to_have_url(re.compile(r"#/words$"), timeout=4000)
    # Voices listed without a voiceschanged event: the wait's end finds them and deals silently.
    page.evaluate("location.hash = '#/find'")
    page.evaluate("window.__voices = [{name: 'Daniel', lang: 'en-GB', localService: true}]")
    expect(page.locator(".find .word-tile")).to_have_count(2, timeout=4000)
    expect(page).to_have_url(re.compile(r"#/find$"))
    # Home tapped while it waits: the wait's end leaves the child there.
    page.evaluate("window.__voices = []")
    page.reload()
    _ready(page)
    page.locator('[data-act="home"]').click()
    _screen_is(page, "home")
    page.wait_for_timeout(1800)
    expect(page).to_have_url(re.compile(r"#/$"))
    assert page.evaluate("window.__spoken") == []


def test_find_draws_every_choice_at_one_letter_size(server, page):
    page.add_init_script(_SPEECH)
    _find_setup(page, server, ["a", "at"])
    page.evaluate("location.hash = '#/find'")
    _screen_is(page, "find")
    heights = page.evaluate("""() => [...document.querySelectorAll('.find .word-tile')]
        .map(t => t.querySelector('path').getBoundingClientRect().height)""")
    assert len(heights) == 2 and abs(heights[0] - heights[1]) < 1, heights



def test_split_view_with_back_and_a_picture_fits_every_letter_without_scrolling(server, page):
    """459 × 752 with Back and the speaker: the bar wraps to two rows. Whatever the word's settings are cut
    back to, every letter starts on screen and the word can be made by touch."""
    page.set_viewport_size({"width": 459, "height": 752})
    page.add_init_script(_SPEECH)
    _home(page, server)
    page.evaluate("import('./js/settings.js').then(m => m.saveSettings({name: 'Bo', guide: 'above', spare: 2}))")
    _open_parent(page)
    row = _add_word_row(page, "Watermelon")
    row.locator('[type="file"]').set_input_files({"name": "melon.jpg", "mimeType": "image/jpeg",
                                                  "buffer": _photo(page, 640, 480)})
    expect(row.locator('[data-act="clear-picture"]')).to_be_visible()
    word_id = row.get_attribute("data-word")
    page.locator('[data-act="done"]').click()
    page.evaluate(f"location.hash = '#/make/{word_id}'")
    _screen_is(page, "make")
    page.wait_for_function("document.querySelector('.make-picture')?.style.backgroundImage.includes('blob:')")
    expect(page.locator('.make [data-act="back"]')).to_be_visible()
    assert page.evaluate("document.querySelector('.make-body').scrollHeight <= document.querySelector('.make-body').clientHeight + 1")
    for box in page.locator(".make-letter, .make-place").all():
        r = box.bounding_box()
        assert r["width"] >= 88 and 0 <= r["x"] and r["x"] + r["width"] <= 459.1
        assert 0 <= r["y"] and r["y"] + r["height"] <= 752.1
    hand = _Hand(page)
    for index in page.locator(".make-letter:not(.placed):not(.spare)").evaluate_all("bs => bs.map(b => +b.dataset.index)"):
        _place_letter(page, hand, index)
    expect(page.locator(".make.done")).to_be_visible()
    assert page.evaluate("window.__spoken") == ["Watermelon"]


# ---------- 中文 matching (app/js/match.js, app/js/screens/match.js) ----------

def _match_catalog():
    catalog = json.loads((REPO / "app/content/catalog.json").read_bytes())
    hanzi = [i for i in catalog["items"] if i["kind"] == "hanzi" and "ask" in i["clips"]]
    asked = {}
    for item in hanzi:
        asked[f"zh-hsiaochen/{item['clips']['ask']}"] = item
        if "askword" in item["clips"]:
            asked[f"zh-hsiaochen/{item['clips']['askword']}"] = item
    return hanzi, asked


def _shown(page, selector):
    """Each matching choice's computed opacity of its picture, halo and character (what the child sees)."""
    return page.locator(selector).evaluate_all("""cs => cs.map(c => ['.mn-pic', '.mn-halo', '.mn-ink']
        .map(g => Math.round(Number(getComputedStyle(c.querySelector(g)).opacity) * 100) / 100))""")


def _names(item):
    return [f"zh-hsiaochen/{item['clips'][k]}" for k in ("zh", "gloss") if k in item["clips"]]


@static_host
def test_matching_asks_only_after_a_tap_and_marks_only_the_right_choice(server, page):
    page.add_init_script("window.__plays = []")
    hanzi, asked = _match_catalog()
    _home(page, server)
    page.goto(server["base"] + "/#/match/hear-pic")                       # straight to the address: silent
    page.wait_for_selector(".match-choice")
    page.wait_for_timeout(300)
    assert page.evaluate("window.__plays") == []
    page.reload()                                                         # a cold load of it: silent too
    _ready(page)
    page.wait_for_selector(".match-choice")
    page.wait_for_timeout(300)
    assert page.evaluate("window.__plays") == []

    page.goto(server["base"] + "/#/area/hanzi/1")                         # the button, from the second page
    page.locator('[data-act="match"]').click()
    page.wait_for_selector(".match-tile")
    assert page.locator(".match-tile").evaluate_all("ts => ts.map(t => t.dataset.mode)") == \
        ["hear-pic", "char-pic", "hear-char"]                             # easiest first
    assert page.evaluate("window.__plays") == []                          # opening the games says nothing
    assert page.evaluate("location.hash") == "#/match/1"                  # the page rides in the address
    page.reload()                                                         # so Back still knows it after a reload
    _ready(page)
    page.wait_for_selector(".match-tile")
    page.locator('[data-act="back"]').click()                             # back to the page it came from
    page.wait_for_function("location.hash === '#/area/hanzi/1'")
    page.locator('[data-act="match"]').click()

    # Hear → picture: asked on arrival; pictures with their characters drawn in.
    page.locator('.match-tile[data-mode="hear-pic"]').click()
    page.wait_for_selector(".match-choice")
    plays = page.evaluate("window.__plays")
    assert len(plays) == 1 and len(plays[0]) == 1 and plays[0][0] in asked, plays
    target = asked[plays[0][0]]
    if "askword" in target["clips"]:                                      # 木 日 月 口: in the toddler's word
        assert plays[0][0].endswith(target["clips"]["askword"])
    choices = page.locator(".match-choice")
    expect(choices).to_have_count(2)                                      # two by default
    assert choices.evaluate_all("cs => cs.map(c => [c.dataset.pic, c.dataset.ink])") == [["on", "shown"]] * 2
    assert _shown(page, ".match-choice") == [[1, 0.7, 1]] * 2              # picture, halo, character
    right = page.locator(f'.match-choice[data-char="{target["text"]}"]')
    wrong = page.locator(f'.match-choice:not([data-char="{target["text"]}"])')
    other = next(i for i in hanzi if i["text"] == wrong.get_attribute("data-char"))
    wrong.click()
    assert page.evaluate("window.__plays.at(-1)") == _names(other)        # its name; no mark, no wrong sound
    assert page.locator(".match-choice.found").count() == 0
    right.click()
    expect(right).to_have_class(re.compile(r"\bfound\b"))
    assert page.evaluate("window.__plays.at(-1)") == _names(target)
    page.locator('[data-act="ask"]').click()                              # the speaker asks again
    assert page.evaluate("window.__plays.at(-1)") == plays[0]
    page.locator('[data-act="next"]').click()                             # a new round, asked; same address
    page.wait_for_function("window.__plays.length === 5")        # question, wrong, right, again, ›
    assert asked[page.evaluate("window.__plays.at(-1)[0]")]["text"] != target["text"]
    assert page.evaluate("location.hash") == "#/match/hear-pic/1"
    expect(page.locator(".match-choice.found")).to_have_count(0)
    count = page.evaluate("window.__plays.length")
    page.locator('[data-act="back"]').click()
    page.wait_for_function("location.hash === '#/match/1'")
    page.wait_for_selector(".match-tile")
    page.go_back()                                                        # history: silent
    page.wait_for_function("location.hash === '#/match/hear-pic/1'")
    page.wait_for_selector(".match-choice")
    page.wait_for_timeout(300)
    assert page.evaluate("window.__plays.length") == count

    # Character → picture: nothing said; the character at the top is a clue, not a button.
    page.evaluate("localStorage.setItem('toddler.settings.v1', JSON.stringify({matchink: 'hidden', match: 3}))")
    page.goto(server["base"] + "/#/match")
    page.wait_for_selector(".match-tile")
    page.locator('.match-tile[data-mode="char-pic"]').click()
    page.wait_for_selector(".match-choice")
    page.wait_for_timeout(300)
    assert page.evaluate("window.__plays.length") == count                # no question in the looking game
    expect(page.locator(".match-choice")).to_have_count(3)
    assert page.locator(".match-prompt button").count() == 0
    char = page.locator(".match-prompt").get_attribute("aria-label")
    assert page.locator(".match-choice").evaluate_all("cs => cs.map(c => c.dataset.ink)") == ["hidden"] * 3
    assert _shown(page, ".match-choice") == [[1, 0, 0]] * 3               # pictures only
    page.locator(".match-prompt").click()
    assert page.evaluate("window.__plays.length") == count
    right = page.locator(f'.match-choice[data-char="{char}"]')
    right.click()
    expect(right).to_have_class(re.compile(r"\bfound\b"))
    expect(right).to_have_attribute("data-ink", "shown")                  # its character darkens in
    page.wait_for_timeout(350)
    assert _shown(page, f'.match-choice[data-char="{char}"]') == [[1, 0.7, 1]]
    assert _shown(page, f'.match-choice:not([data-char="{char}"])') == [[1, 0, 0]] * 2
    item = next(i for i in hanzi if i["text"] == char)
    assert page.evaluate("window.__plays.at(-1)") == _names(item)
    page.locator('[data-act="next"]').click()                             # a new round, silently
    page.wait_for_timeout(200)
    assert page.evaluate("window.__plays.at(-1)") == _names(item)
    assert page.locator('[data-act="ask"]').count() == 0

    # Hear → character: the characters alone; the right one's picture comes with the answer.
    page.goto(server["base"] + "/#/match")
    page.wait_for_selector(".match-tile")
    page.locator('.match-tile[data-mode="hear-char"]').click()
    page.wait_for_selector(".match-choice")
    question = page.evaluate("window.__plays.at(-1)")
    target = asked[question[0]]
    assert question == [f"zh-hsiaochen/{target['clips']['ask']}"]       # by the character's own name
    assert page.locator(".match-choice").evaluate_all("cs => cs.map(c => c.dataset.pic)") == ["off"] * 3
    assert _shown(page, ".match-choice") == [[0, 0, 1]] * 3               # the characters alone
    right = page.locator(f'.match-choice[data-char="{target["text"]}"]')
    right.click()
    expect(right).to_have_attribute("data-pic", "on")
    expect(right).to_have_class(re.compile(r"\bfound\b"))
    page.wait_for_timeout(350)                                            # the picture fades in around it
    assert _shown(page, f'.match-choice[data-char="{target["text"]}"]') == [[1, 0.7, 1]]
    assert _shown(page, f'.match-choice:not([data-char="{target["text"]}"])') == [[0, 0, 1]] * 2


@static_host
def test_matching_rounds_keep_confusable_characters_apart(server, page):
    """Sound-alikes never share a spoken round; look-alikes and pictures that show the same thing never share any."""
    page.add_init_script("window.__plays = []")
    _home(page, server)
    page.evaluate("localStorage.setItem('toddler.settings.v1', JSON.stringify({match: 3}))")
    bad = {frozenset(p) for p in ["雨魚", "山三", "口日", "日月", "一二", "二三", "一三", "木水", "魚鳥", "水雨", "水魚"]}
    for mode in ("hear-pic", "char-pic", "hear-char"):
        page.goto(server["base"] + f"/#/match/{mode}")
        page.wait_for_selector(".match-choice")
        for _ in range(16):
            chars = page.locator(".match-choice").evaluate_all("cs => cs.map(c => c.dataset.char)")
            assert len(chars) == 3
            pairs = {frozenset((a, b)) for a in chars for b in chars if a != b}
            spoken_only = {frozenset("雨魚"), frozenset("山三")}
            assert not (pairs & (bad - (spoken_only if mode == "char-pic" else set()))), (mode, chars)
            page.locator('[data-act="next"]').click()


@pytest.mark.parametrize("server", ["fastapi"], indirect=True)
def test_matching_waits_for_its_recordings(server, page):
    """A self-hosted copy plays only what was recorded: with nothing recorded, no games to open."""
    _home(page, server)
    page.goto(server["base"] + "/#/area/hanzi/0")
    page.wait_for_selector(".picker-hanzi .item-tile")
    assert page.locator('[data-act="match"]').count() == 0
    page.goto(server["base"] + "/#/match/hear-pic")                       # a saved link: the characters instead
    page.wait_for_function("location.hash === '#/area/hanzi/0'")
    page.wait_for_selector(".picker-hanzi .item-tile")


@static_host
def test_matching_two_clip_answers_stop_when_the_round_or_screen_changes(server, page):
    """"木… 樹": a new round or leaving cuts the name, and the everyday word never follows it."""
    page.add_init_script(_HOLD_AUDIO)
    _home(page, server)
    page.goto(server["base"] + "/#/match/char-pic")                       # the looking game: rounds are silent
    page.wait_for_selector(".match-choice")
    hanzi, _ = _match_catalog()
    glossed = {i["text"]: i for i in hanzi if "gloss" in i["clips"]}
    for leave in ("next", "home"):
        for _ in range(20):                                               # a round with 木 日 月 or 口 in it
            chars = page.locator(".match-choice").evaluate_all("cs => cs.map(c => c.dataset.char)")
            if set(chars) & set(glossed):
                break
            page.locator('[data-act="next"]').click()
        item = glossed[next(c for c in chars if c in glossed)]
        name, gloss = (f"zh-hsiaochen/{item['clips'][k]}" for k in ("zh", "gloss"))
        choice = page.locator(f'.match-choice[data-char="{item["text"]}"]')
        if leave == "next":                                               # left alone, the everyday word follows
            choice.click()
            page.wait_for_function(f"window.__started.at(-1) === '{gloss}'")
            page.evaluate("window.__started = []; window.__cut = []")
        page.evaluate("window.__looping = true")                          # the name held playing
        choice.click()
        page.wait_for_function(f"window.__started.at(-1) === '{name}'")
        page.locator(f'[data-act="{leave}"]').click()
        page.wait_for_function(f"window.__cut.at(-1) === '{name}'")
        page.evaluate("window.__release()")
        page.wait_for_timeout(600)
        assert gloss not in page.evaluate("window.__started"), leave
        if leave == "next":
            assert page.evaluate("location.hash") == "#/match/char-pic"
        else:
            page.wait_for_selector(".home .tile")


@static_host
@pytest.mark.parametrize("vp", [{"width": 320, "height": 700}, {"width": 459, "height": 752}, {"width": 1180, "height": 600}],
                         ids=lambda v: f"{v['width']}x{v['height']}")
def test_matching_three_choices_keep_88pt_in_narrow_and_short_windows(server, page, vp):
    page.set_viewport_size(vp)
    _home(page, server)
    page.evaluate("localStorage.setItem('toddler.settings.v1', JSON.stringify({match: 3}))")
    for h in ["#/area/hanzi/0", "#/match", "#/match/hear-pic", "#/match/char-pic", "#/match/hear-char"]:
        page.evaluate(f"location.hash = '{h}'")
        page.wait_for_timeout(200)
        assert page.evaluate("location.hash") == h
        boxes = page.evaluate("""() => [...document.querySelectorAll('.item-tile, .tile, .round, .match-choice')]
            .filter(e => e.offsetParent !== null).map(e => { const r = e.getBoundingClientRect();
              return {c: e.className, w: r.width, h: r.height, l: r.left, r: r.right}; })""")
        if h.startswith("#/match/"):
            assert sum("match-choice" in b["c"].split() for b in boxes) == 3, (h, boxes)
        small = [b for b in boxes if b["w"] < 87.5 or b["h"] < 87.5]
        assert not small, f"{h}: under 88 pt: {small}"
        wide = [b for b in boxes if b["l"] < -0.5 or b["r"] > vp["width"] + 0.5]
        assert not wide, f"{h}: off the side: {wide}"
        # A short window scrolls the round (under the bar) rather than shrink it: the last choice can be reached.
        if h.startswith("#/match/"):
            page.locator(".match-choice").last.scroll_into_view_if_needed()
            box = page.locator(".match-choice").last.bounding_box()
            assert box["y"] + box["height"] <= vp["height"] + 0.5, (h, box)
