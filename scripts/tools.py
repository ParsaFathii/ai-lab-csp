#!/usr/bin/env python3
"""Project tools for the CSP Lab.

Subcommands:
  serve [--port N]     serve the project directory over HTTP
  cross                cross-validate the JS core against the Python reference
  record [--out DIR]   record real screenshots and a GIF with headless Chromium
  check                repository hygiene checks (used by CI; non-zero exit on failure)

Uses only the Python standard library; `record` additionally needs Playwright
with Chromium and ffmpeg.
"""

from __future__ import annotations

import argparse
import hashlib
import http.server
import json
import re
import socket
import subprocess
import sys
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
AUTHOR = "Parsa Fathi"
YEAR = "2026"

SECTIONS_FA = [
    "معرفی پروژه", "هدف آموزشی", "مفاهیم دانشگاهی پوشش‌داده‌شده", "اهداف یادگیری",
    "پیش‌نیازهای علمی", "توضیح شهودی مفهوم", "توضیح دقیق ریاضی و فرمول‌ها", "معرفی الگوریتم",
    "تشریح گام‌به‌گام عملکرد", "شبه‌کد", "پیچیدگی زمانی و فضایی", "معماری و ساختور پروژه",
    "تصاویر محیط برنامه", "GIFهای واقعی از عملکرد پروژه", "لینک اجرای آنلاین",
    "راهنمای استفاده از دموی آنلاین", "دستور نصب و اجرای محلی", "مثال‌های عملی",
    "آزمایش‌های پیشنهادی", "تمرین‌های دانشجویی", "سؤالات مفهومی", "پاسخ یا راهنمای حل تمرین‌ها",
    "خطاهای رایج و نکات مهم", "منابع علمی و مراجع", "راهنمای مشارکت در توسعه", "مجوز استفاده و Copyright",
]
SECTIONS_EN = [
    "Project Overview", "Educational Objective", "University Concepts Covered", "Learning Objectives",
    "Prerequisites", "Intuitive Explanation", "Mathematical Foundations", "The Algorithm",
    "Step-by-Step Walkthrough", "Pseudocode", "Time and Space Complexity",
    "Architecture and Project Structure", "Screenshots", "Recorded GIFs", "Live Demo",
    "Using the Online Demo", "Local Installation and Running", "Worked Examples",
    "Suggested Experiments", "Student Exercises", "Conceptual Questions", "Answers and Solution Hints",
    "Common Pitfalls and Key Points", "References", "Contributing", "License and Copyright",
]
PLACEHOLDERS = ["TODO", "XXX", "【", "____", "lorem ipsum", "TBD", "to be completed", "placeholder text", "<!-- WRITE"]
SECRET_PATTERNS = ["ghp_", "github_pat_", "sk-", "hf_", "AKIA", "-----BEGIN"]
TEXT_SUFFIXES = {".py", ".js", ".mjs", ".json", ".css", ".html", ".md", ".yml", ".yaml", ".txt", ".toml", ".cfg", ".gitignore", ""}
I18N_PREFIXES = ("m.", "prob.", "pz.", "stats.", "theory.", "pc.", "log.", "status.", "legend.")
DEMO_URL = "https://parsafathii.github.io/ai-lab-csp/"


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Server:
    """Tiny static file server for the project directory."""

    def __init__(self, directory: Path, port: int | None = None):
        self.port = port or free_port()

        def handler(*args, **kwargs):
            return http.server.SimpleHTTPRequestHandler(*args, directory=str(directory), **kwargs)

        self.httpd = http.server.ThreadingHTTPServer(("127.0.0.1", self.port), handler)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)

    def __enter__(self) -> "Server":
        self.thread.start()
        return self

    def __exit__(self, *exc) -> None:
        self.httpd.shutdown()


# ------------------------------------------------------------------ cross
def _js_scenario(scenario: dict) -> dict:
    code = (
        "import('./tests/js/extract_core.mjs').then(async (m) => {\n"
        "  const core = await m.loadCore('index.html');\n"
        f"  process.stdout.write(JSON.stringify(core.runScenario({json.dumps(scenario)})));\n"
        "});\n"
    )
    proc = subprocess.run(["node", "-e", code], cwd=ROOT, capture_output=True, text=True, check=False)
    if proc.returncode != 0:
        raise RuntimeError("node runner failed: " + proc.stderr[:500])
    return json.loads(proc.stdout)


def _norm_solution(sol) -> list | None:
    if sol is None:
        return None
    return sorted([k, v] for k, v in sol.items())


def cmd_cross(_args: argparse.Namespace) -> int:
    scenarios = json.loads((ROOT / "tests" / "js" / "scenarios.json").read_text(encoding="utf-8"))
    sys.path.insert(0, str(ROOT / "python"))
    from ai_lab_csp import run_scenario  # noqa: PLC0415

    methods = ("bt", "mrv", "fc", "mac", "ac3", "minconflicts")
    failures = 0
    total = 0
    print(f"{'scenario':14} {'method':12} {'solved':6} {'assign':>7} {'back':>7} {'checks':>9} {'prunes':>6} {'iters':>5} match")
    for name, scen in scenarios.items():
        if name.startswith("$") or not isinstance(scen, dict):
            continue
        for method in methods:
            s = {k: v for k, v in scen.items() if not k.startswith("$")}
            s["method"] = method
            py = run_scenario(s)
            js = _js_scenario(s)
            total += 1
            same = (py.get("solved") == js.get("solved") and py.get("capped") == js.get("capped")
                    and py.get("stats") == js.get("stats") and py.get("trace") == js.get("trace")
                    and _norm_solution(py.get("solution")) == _norm_solution(js.get("solution")))
            if not same:
                failures += 1
            st = py.get("stats", {})
            print(f"{name:14} {method:12} {str(py.get('solved')):6} {st.get('assignments', 0):>7} "
                  f"{st.get('backtracks', 0):>7} {st.get('checks', 0):>9} {st.get('prunes', 0):>6} "
                  f"{st.get('iterations', 0):>5} {'OK' if same else 'MISMATCH'}")
            if not same:
                print(f"    py={json.dumps(py, ensure_ascii=False)[:400]}")
                print(f"    js={json.dumps(js, ensure_ascii=False)[:400]}")
    print(f"\ncross-validation: {'PASS' if failures == 0 else 'FAIL'} — {total - failures}/{total} identical")
    return 0 if failures == 0 else 1


# ---------------------------------------------------------------- record
def _run(cmd: list[str]) -> None:
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if proc.returncode != 0:
        raise RuntimeError(f"command failed: {' '.join(cmd[:3])}…\n{proc.stderr[:500]}")


def cmd_record(args: argparse.Namespace) -> int:
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        print("FAIL: playwright is not installed")
        return 1
    out = ROOT / args.out
    out.mkdir(parents=True, exist_ok=True)

    with Server(ROOT) as srv:
        url = f"http://127.0.0.1:{srv.port}/index.html"
        with sync_playwright() as p:
            browser = p.chromium.launch()

            # ---- screenshots -------------------------------------------------
            ctx = browser.new_context(viewport={"width": 1366, "height": 820}, device_scale_factor=1)
            page = ctx.new_page()
            page.goto(url)
            page.wait_for_selector("canvas#stage", timeout=20000)
            page.wait_for_function(
                "document.fonts.ready.then(() => document.fonts.check('16px Vazirmatn'))", timeout=20000)
            page.wait_for_timeout(700)

            def shot(name: str) -> None:
                path = out / name
                page.screenshot(path=str(path), full_page=True)
                print(f"  {name} ({path.stat().st_size // 1024} KB)")

            # solve queens-8 with MAC once, so the hero shot shows the finished
            # board, the stat chips and the event log
            page.click("#btn-play")
            try:
                page.wait_for_function(
                    "() => document.getElementById('stage').dataset.done === '1'", timeout=30000)
            except Exception:
                pass
            page.wait_for_timeout(400)
            shot("screenshot-desktop-fa.png")
            page.click("#btn-compare")
            page.wait_for_timeout(800)
            shot("screenshot-desktop-fa-compare.png")
            page.click("#btn-lang")
            page.wait_for_timeout(500)
            shot("screenshot-desktop-en.png")
            page.click("#btn-lang")  # back to Persian
            page.wait_for_timeout(400)
            page.set_viewport_size({"width": 390, "height": 844})
            page.wait_for_timeout(600)
            shot("screenshot-mobile-fa.png")
            ctx.close()

            # ---- GIF: queens-8 solved by MAC at fast playback ----------------
            raw_dir = ROOT / ".video"
            raw_dir.mkdir(exist_ok=True)
            vctx = browser.new_context(
                viewport={"width": 1120, "height": 700},
                record_video_dir=str(raw_dir),
                record_video_size={"width": 900, "height": 560},
            )
            vpage = vctx.new_page()
            vpage.goto(url)
            vpage.wait_for_selector("canvas#stage", timeout=20000)
            vpage.wait_for_timeout(700)
            vpage.select_option("#f-method", "mac")
            vpage.select_option("#f-speed", "2")
            vpage.wait_for_timeout(300)
            vpage.click("#btn-play")
            try:
                vpage.wait_for_function(
                    "() => document.getElementById('stage').dataset.done === '1'",
                    timeout=60000)
            except Exception:
                pass  # keep whatever was recorded
            vpage.wait_for_timeout(1500)
            video = vpage.video
            vpage.wait_for_timeout(200)
            webm = Path(video.path())
            vctx.close()
            browser.close()

    gif = out / "demo.gif"
    _run(["ffmpeg", "-y", "-i", str(webm),
          "-vf", "fps=12,scale=900:-2:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer",
          "-loop", "0", str(gif)])
    webm.unlink(missing_ok=True)
    print(f"  demo.gif ({gif.stat().st_size // 1024} KB)")
    return 0


# ------------------------------------------------------------------ check
def _iter_text_files() -> list[Path]:
    files = []
    for path in ROOT.rglob("*"):
        if not path.is_file():
            continue
        rel = path.relative_to(ROOT).as_posix()
        if rel.startswith((".git/", ".video/", "node_modules/")):
            continue
        if path.suffix.lower() in TEXT_SUFFIXES or path.name in {".gitignore", ".editorconfig", "LICENSE"}:
            files.append(path)
    return files


def _frame_bytes(media: Path, frame: str) -> bytes:
    proc = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(media), "-vf", f"select={frame},scale=64:64,format=gray",
         "-frames:v", "1", "-f", "rawvideo", "-"],
        capture_output=True, check=False)
    return proc.stdout


def cmd_check(_args: argparse.Namespace) -> int:
    problems: list[str] = []

    def need(cond: bool, msg: str) -> None:
        if not cond:
            problems.append(msg)

    index = ROOT / "index.html"
    need(index.exists(), "index.html is missing (run scripts/build.py)")
    if index.exists():
        html = index.read_text(encoding="utf-8")
        need("Content-Security-Policy" in html and "default-src 'none'" in html, "CSP meta missing in index.html")
        need(not re.search(r"https?://", html), "index.html must not reference any external URL")
        need(not re.search(r"<(link|img|iframe)\b", html), "index.html must not use link/img/iframe tags")
        need(not re.search(r"\bfetch\s*\(", html), "index.html must not call fetch()")

    # i18n completeness
    meta = json.loads((ROOT / "src" / "meta.json").read_text(encoding="utf-8"))
    fa_keys, en_keys = set(meta["i18n"]["fa"]), set(meta["i18n"]["en"])
    need(fa_keys == en_keys, f"i18n key mismatch: fa-only={sorted(fa_keys - en_keys)}, en-only={sorted(en_keys - fa_keys)}")
    used = set()
    for js in (ROOT / "src").glob("*.js"):
        used |= set(re.findall(r"\bt\(\s*'([^']+)'", js.read_text(encoding="utf-8")))
    used = {u for u in used if not u.startswith(I18N_PREFIXES)}
    need(used <= fa_keys, f"i18n keys used but missing in fa: {sorted(used - fa_keys)}")
    need(used <= en_keys, f"i18n keys used but missing in en: {sorted(used - en_keys)}")

    # READMEs: 26 sections, in order
    for fname, sections in (("README.md", SECTIONS_FA), ("README.en.md", SECTIONS_EN)):
        path = ROOT / fname
        need(path.exists(), f"{fname} is missing")
        if not path.exists():
            continue
        text = path.read_text(encoding="utf-8")
        positions = []
        for i, name in enumerate(sections, 1):
            m = re.search(rf"^##\s*{i}[.\uFF0E]?\s*{re.escape(name)}\s*$", text, re.M)
            if not m:
                problems.append(f"{fname}: section {i} ({name}) missing or misnumbered")
            else:
                positions.append(m.start())
        need(positions == sorted(positions), f"{fname}: sections out of order")
        demo_link_pos = text.find(DEMO_URL)
        need(0 <= demo_link_pos < 4000, f"{fname}: live demo link not near the top")

    # placeholders / secrets (this checker holds the secret patterns itself,
    # so it is excluded from its own scan)
    for path in _iter_text_files():
        rel = path.relative_to(ROOT).as_posix()
        if rel == "scripts/tools.py":
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        for token in PLACEHOLDERS:
            if token in text:
                problems.append(f"{rel}: placeholder token {token!r}")
        for secret in SECRET_PATTERNS:
            if secret in text:
                problems.append(f"{rel}: possible secret ({secret}…)")

    # license
    lic = (ROOT / "LICENSE").read_text(encoding="utf-8") if (ROOT / "LICENSE").exists() else ""
    need(lic.startswith("MIT License"), "LICENSE must start with 'MIT License'")
    need(f"Copyright (c) {YEAR} {AUTHOR}" in lic, f"LICENSE must say 'Copyright (c) {YEAR} {AUTHOR}'")

    # media referenced in READMEs must exist and be reasonably sized
    for fname in ("README.md", "README.en.md"):
        path = ROOT / fname
        if not path.exists():
            continue
        for rel in re.findall(r"docs/media/[\w.\-]+", path.read_text(encoding="utf-8")):
            media = ROOT / rel
            need(media.exists(), f"{fname} references missing media {rel}")
            if media.exists():
                kb = media.stat().st_size // 1024
                if media.suffix == ".png":
                    need(kb <= 1536, f"{rel}: PNG too large ({kb} KB > 1536)")
                elif media.suffix == ".gif":
                    need(kb <= 6144, f"{rel}: GIF too large ({kb} KB > 6144)")
                    if media.exists() and kb <= 6144:
                        frames = [_frame_bytes(media, "eq(n\\,0)"), _frame_bytes(media, "eq(n\\,40)"),
                                  _frame_bytes(media, "eq(n\\,80)")]
                        hashs = [hashlib.md5(f).hexdigest() for f in frames if f]
                        need(len(hashs) >= 2 and len(set(hashs)) > 1, f"{rel}: GIF does not appear animated")
                        for f in frames:
                            if f:
                                need(max(f) - min(f) > 10, f"{rel}: GIF frame looks blank")

    # CI workflows
    for wf in ("ci.yml", "pages.yml"):
        need((ROOT / ".github" / "workflows" / wf).exists(), f".github/workflows/{wf} is missing")

    for p in problems:
        print("FAIL:", p)
    if not problems:
        print("repo check: PASS")
    return 0 if not problems else 1


# ------------------------------------------------------------------ main
def main() -> None:
    ap = argparse.ArgumentParser(description="CSP Lab project tools")
    sub = ap.add_subparsers(dest="cmd", required=True)
    serve_p = sub.add_parser("serve")
    serve_p.add_argument("--port", type=int, default=None)
    sub.add_parser("cross")
    rec_p = sub.add_parser("record")
    rec_p.add_argument("--out", default="docs/media")
    sub.add_parser("check")
    args = ap.parse_args()

    if args.cmd == "serve":
        port = args.port or free_port()
        print(f"serving {ROOT} on http://127.0.0.1:{port}/")
        http.server.ThreadingHTTPServer(("127.0.0.1", port), lambda *a, **kw: http.server.SimpleHTTPRequestHandler(
            *a, directory=str(ROOT), **kw)).serve_forever()
    elif args.cmd == "cross":
        sys.exit(cmd_cross(args))
    elif args.cmd == "record":
        sys.exit(cmd_record(args))
    elif args.cmd == "check":
        sys.exit(cmd_check(args))


if __name__ == "__main__":
    main()
