#!/usr/bin/env python3
"""Assemble the single self-contained index.html of the CSP Lab.

Inlines: styles.css, meta.json (as LAB_META), core.js (as #lab-core), ui.js and
the Vazirmatn variable font (base64 woff2). Output is deterministic.

Font resolution order:
  1. assets/fonts/Vazirmatn[wght].woff2   (local cache, git-ignored)
  2. download once from the official Vazirmatn repository (SIL OFL 1.1),
     cache it in assets/fonts/ for offline rebuilds.
The OFL license text lives in assets/fonts/OFL.txt.

Usage: python3 -I build.py
"""
from __future__ import annotations

import base64
import json
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets" / "fonts"
FONT_NAME = "Vazirmatn[wght].woff2"
FONT_URL = "https://raw.githubusercontent.com/rastikerdar/vazirmatn/master/fonts/webfonts/" + FONT_NAME.replace("[", "%5B").replace("]", "%5D")

HTML = """<!DOCTYPE html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'">
<meta name="description" content="{DESCRIPTION}">
<meta name="author" content="Parsa Fathi">
<meta name="color-scheme" content="light dark">
<title>{TITLE}</title>
<style>
@font-face {{
  font-family: "Vazirmatn";
  src: url(data:font/woff2;base64,{FONT_B64}) format("woff2-variations");
  font-weight: 100 900;
  font-display: swap;
}}
{CSS}
</style>
</head>
<body>
<div id="app" class="app"></div>
<script id="lab-meta" type="application/json">
{META}
</script>
<script>
window.LAB_META = JSON.parse(document.getElementById('lab-meta').textContent);
</script>
<script id="lab-core">
{CORE}
</script>
<script id="lab-ui">
{UI}
</script>
<script>
document.addEventListener('DOMContentLoaded', function () {{ window.LabUI.mount(document.getElementById('app')); }});
</script>
</body>
</html>
"""


def get_font() -> bytes:
    local = ASSETS / FONT_NAME
    if local.exists() and local.stat().st_size > 10000:
        return local.read_bytes()
    ASSETS.mkdir(parents=True, exist_ok=True)
    print(f"font not cached; downloading {FONT_URL}")
    req = urllib.request.Request(FONT_URL, headers={"User-Agent": "ai-lab-csp-build"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        data = resp.read()
    if len(data) < 10000:
        raise SystemExit("downloaded font looks wrong (too small)")
    local.write_bytes(data)
    print(f"cached {local} ({len(data) // 1024} KB)")
    return data


def main() -> None:
    src = ROOT / "src"
    meta = json.loads((src / "meta.json").read_text(encoding="utf-8"))
    css = (src / "styles.css").read_text(encoding="utf-8")
    core = (src / "core.js").read_text(encoding="utf-8")
    ui = (src / "ui.js").read_text(encoding="utf-8")
    font_b64 = base64.b64encode(get_font()).decode("ascii")

    html = HTML.format(
        DESCRIPTION=meta["i18n"]["fa"]["subtitle"],
        TITLE=meta["i18n"]["fa"]["title"] + " — " + meta["i18n"]["fa"]["concept"],
        FONT_B64=font_b64,
        CSS=css,
        META=json.dumps(meta, ensure_ascii=False, indent=1),
        CORE=core,
        UI=ui,
    )
    out = ROOT / "index.html"
    out.write_text(html, encoding="utf-8")
    print(f"built {out} ({out.stat().st_size / 1024:.0f} KB)")


if __name__ == "__main__":
    if len(sys.argv) > 1:
        raise SystemExit("usage: python3 -I build.py")
    main()
