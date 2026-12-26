"""職制ハブ マニュアルの組み立て。_src/*.body.html と style.css から leader.html / member.html / admin.html / onoff.html を作る。

使い方: python3 _src/build.py   （ig-shokusei-hub-manual/ で実行）
公開先: cpc.instyle.group/html/ig-shokusei-hub-manual/
"""
import re
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "_src"
BASE_URL = "https://cpc.instyle.group/html/ig-shokusei-hub-manual/"

PAGES = {
    "leader": {
        "title": "職制ハブ 使い方（職制長・上長向け） | INSTYLE GROUP",
        "description": "職制ハブの職制長・上長向けマニュアル。プロジェクトの作り方、タスクとオーダー、ログの承認、台帳と職制 PL の見方。",
    },
    "member": {
        "title": "職制ハブ 使い方（メンバー向け） | INSTYLE GROUP",
        "description": "職制ハブのメンバー向けマニュアル。ログイン、毎週のログの書き方、タスクの進め方、ホームと台帳の見方。",
    },
    "admin": {
        "title": "職制ハブ 使い方（管理者向け） | INSTYLE GROUP",
        "description": "職制ハブの管理者向けマニュアル。見え方の切り替えと代表の見え方、管理画面のタブごとの使い方、アーカイブと削除、人のページで入れるもの、入退社で管理者が決めること。",
    },
    "onoff": {
        "title": "職制ハブ 使い方（入退社・労務・総務向け） | INSTYLE GROUP",
        "description": "職制ハブの入退社マニュアル。今週やること、入社・退職の手順と職制ハブへの登録・アーカイブ、社員・アカウント・貸与物の台帳、現場の入社情報フォーム。",
    },
}

SCRIPT = """
<script>
  (function () {
    var links = document.querySelectorAll('.toc-list a[href^="#"]');
    var map = {};
    links.forEach(function (a) { map[a.getAttribute('href').slice(1)] = a; });
    var obs = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        links.forEach(function (a) { a.classList.remove('is-active'); a.removeAttribute('aria-current'); });
        var a = map[e.target.id];
        if (a) { a.classList.add('is-active'); a.setAttribute('aria-current', 'location'); }
      });
    }, { rootMargin: '-20% 0px -70% 0px' });
    document.querySelectorAll('section[id], header[id]').forEach(function (s) { obs.observe(s); });
    var toTop = document.querySelector('.to-top');
    window.addEventListener('scroll', function () { toTop.classList.toggle('show', window.scrollY > 600); }, { passive: true });
    toTop.addEventListener('click', function () { window.scrollTo({ top: 0, behavior: 'smooth' }); });
    var mq = window.matchMedia('(max-width: 960px)');
    var tocs = document.querySelectorAll('.toc-collapse');
    var syncToc = function () { tocs.forEach(function (d) { if (mq.matches) d.removeAttribute('open'); else d.setAttribute('open', ''); }); };
    syncToc();
    mq.addEventListener('change', syncToc);
    document.querySelectorAll('.toc-list a').forEach(function (a) {
      a.addEventListener('click', function () { if (!mq.matches) return; var d = a.closest('.toc-collapse'); if (d) d.removeAttribute('open'); });
    });
  })();
</script>
<script type="module">
  import { loadDefaultJapaneseParser } from 'https://esm.sh/budoux@0.7.0';
  const parser = loadDefaultJapaneseParser();
  document.querySelectorAll('.main :is(h1, h2, h3, h4, p, li, td, figcaption, .callout strong)').forEach((el) => {
    if (el.closest('pre, code, .ui, .btn')) return;
    if (el.querySelector('img, input, select, textarea, details')) return;
    el.innerHTML = parser.translateHTMLString(el.innerHTML);
  });
</script>
"""


def png_size(path: Path) -> tuple[int, int]:
    head = path.read_bytes()[:24]
    if head[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError(f"PNG ではありません: {path}")
    return struct.unpack(">II", head[16:24])


def add_image_sizes(body: str) -> str:
    """img に width/height を付ける（遅れて読み込まれる画像でアンカーの位置がずれないように）。画像が無ければ止める。"""
    def repl(m: re.Match) -> str:
        src = m.group(1)
        img = ROOT / src
        if not img.exists():
            raise FileNotFoundError(f"画像がありません: {src}")
        w, h = png_size(img)
        return f'<img src="{src}" width="{w}" height="{h}"'
    return re.sub(r'<img src="(img/[^"]+)"', repl, body)


def build(name: str) -> None:
    meta = PAGES[name]
    css = (SRC / "style.css").read_text(encoding="utf-8")
    body = (SRC / f"{name}.body.html").read_text(encoding="utf-8")
    # 複数枚で共通の章（考え方など）は _src/<file> に 1 つだけ置き、ここで差し込む
    body = re.sub(r"<!--INCLUDE ([a-z0-9-]+\.html)-->", lambda m: (SRC / m.group(1)).read_text(encoding="utf-8"), body)
    body = add_image_sizes(body)
    url = f"{BASE_URL}{name}.html"
    html = f"""<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>{meta['title']}</title>
<meta name="description" content="{meta['description']}">
<meta name="robots" content="noindex, nofollow">
<meta property="og:type" content="website">
<meta property="og:site_name" content="INSTYLE GROUP">
<meta property="og:title" content="{meta['title']}">
<meta property="og:description" content="{meta['description']}">
<meta property="og:url" content="{url}">
<meta property="og:image" content="https://app.instyle.group/ig-shokusei-hub/brand/ogp.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:locale" content="ja_JP">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="https://app.instyle.group/ig-shokusei-hub/brand/icon.png">
<link rel="apple-touch-icon" href="https://app.instyle.group/ig-shokusei-hub/brand/apple-icon.png">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/gen-interface-jp@0.5.0/all.css">
<style>
{css}
</style>
</head>
<body>
{body}
<button class="to-top" type="button" aria-label="ページの先頭へ">↑</button>
{SCRIPT}
</body>
</html>
"""
    (ROOT / f"{name}.html").write_text(html, encoding="utf-8")
    print(f"built {name}.html ({len(html):,} bytes)")


if __name__ == "__main__":
    for n in PAGES:
        if (SRC / f"{n}.body.html").exists():
            build(n)
