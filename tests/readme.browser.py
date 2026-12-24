"""Offline README layout regression. Requires Playwright and TypeScript on NODE_PATH."""
import os
import pathlib
import subprocess
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]
RENDER = """
const {load} = require('./tests/testHarness.cjs')
const r = load('components/GitHubReadmeWebView.tsx')
const body = r.rewriteGitHubReadmeHtml(require('fs').readFileSync(0,'utf8'), 'owner/repo', 'main')
process.stdout.write(r.buildGitHubReadmeDocument(body, undefined, '', process.argv[1] === 'scroll'))
"""
BODY = '''<article class="markdown-body"><div align="center">
<div class="markdown-heading"><h1 dir="auto">Example</h1><a class="anchor" href="#example"></a></div>
<p><a href="README.en.md">English</a></p>
<a href="a.png"><img src="a.png" width="32%"></a>
<a href="b.png"><img src="b.png" width="32%"></a>
<a href="c.png"><img src="c.png" width="32%"></a>
<br><a href="d.png"><img src="d.png" width="96%"></a>
</div><div class="markdown-heading"><h2>Platforms</h2><a class="anchor" href="#platforms"></a></div>
<p align="center"><img src="logo.png" width="72"></p><img src="banner.png" width="100%"></article>'''


def render(mode):
    return subprocess.check_output(['node', '-e', RENDER, mode], input=BODY, text=True, cwd=ROOT)


def check(page, doc):
    page.set_content(doc)
    page.evaluate('''() => {
      window.events=[];
      window.webkit={messageHandlers:Object.fromEntries(['copyAnchor','openLink','openImage'].map(k=>
        [k,{postMessage:v=>events.push([k,v])}]))};
    }''')
    for width in (288, 343, 402, 768, 370):
        page.set_viewport_size({'width':width, 'height':900})
        images = page.locator('img').evaluate_all('(imgs) => imgs.map(i=>i.getBoundingClientRect().toJSON())')
        a, b, c, wide, logo, banner = images
        assert a['y'] == b['y'] == c['y'] and wide['y'] >= c['bottom'], images
        assert a['right'] <= b['left'] and b['right'] <= c['left']
        for image, factor in zip(images, (.32, .32, .32, .96, None, 1)):
            assert abs(image['width'] - (banner['width'] * factor if factor else 72)) < 1
            assert image['height'] > 0 and image['right'] <= width
        delta = page.locator('h1').evaluate('''h => {
          const range = document.createRange(); range.selectNodeContents(h);
          const r = range.getBoundingClientRect(); return r.x+r.width/2-innerWidth/2;
        }''')
        assert abs(delta) < 1, delta
        assert page.locator('h2').bounding_box()['x'] == banner['x']
        assert page.locator('h1').evaluate('h=>getComputedStyle(h).fontSize') == '32px'
        assert page.locator('a.anchor').first.bounding_box()['x'] >= 0
    for count, selector in enumerate(('a.anchor', 'p a', 'img'), 1):
        rect = page.locator(selector).first.bounding_box()
        page.touchscreen.tap(rect['x'] + rect['width']/2, rect['y'] + rect['height']/2)
        page.wait_for_function('n => window.events?.length >= n', arg=count, timeout=3000)
    assert page.evaluate('events') == [
        ['copyAnchor','example'], ['openLink','https://github.com/owner/repo/blob/main/README.en.md'],
        ['openImage','https://raw.githubusercontent.com/owner/repo/main/a.png']]


docs = [render(mode) for mode in ('embedded', 'scroll')]
with sync_playwright() as pw:
    for engine in (pw.webkit, pw.chromium):
        browser = engine.launch(executable_path=os.getenv(engine.name.upper() + '_EXECUTABLE'))
        for color in ('light', 'dark'):
            for doc in docs:
                # WebKit retains the previous CSP nonce across set_content on the same page.
                page = browser.new_page(is_mobile=True, has_touch=True, device_scale_factor=3, color_scheme=color)
                page.route('**/*', lambda route: route.fulfill(content_type='image/svg+xml',
                           body='<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"/>'))
                check(page, doc)
                page.close()
        print('PASS', engine.name, browser.version, 'README gallery, headings and taps in both modes')
        browser.close()
