// Local preview: the README in light and dark at GitHub's README width (846px).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

async function page() {
  const readme = await read('README.md');
  const section = (theme) => `<section class="${theme}"><h2>${theme}</h2><article>${readme}</article></section>`;
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Profile README preview</title>
<style>
body{margin:0;display:flex;flex-wrap:wrap;font:16px/1.5 system-ui,sans-serif}
section{flex:1 1 894px;min-width:0;padding:24px;box-sizing:border-box}
h2{max-width:846px;margin:0 auto 16px;font-size:14px;text-transform:capitalize}
article{max-width:846px;margin:auto} p{margin:0 0 16px} img{max-width:100%;vertical-align:middle}
@media (max-width:1011px){article,h2{max-width:480px}}@media (max-width:767px){section{padding:24px 40px}}
.light{color-scheme:light;background:#fff;color:#1f2328}.dark{color-scheme:dark;background:#0d1117;color:#f0f6fc}
</style>${section('light')}${section('dark')}</html>`;
}

createServer(async (req, res) => {
  const card = /^\/profile\/cards\/[\w-]+\.svg$/.exec(req.url)?.[0];
  if (req.url !== '/' && !card) return res.writeHead(404).end('Not found');
  try {
    const body = card ? await read(card.slice(1)) : await page();
    res.writeHead(200, { 'content-type': card ? 'image/svg+xml' : 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(body);
  } catch {
    res.writeHead(404).end('Run "npm run render" first.');
  }
}).listen(4173, '127.0.0.1', () => console.log('Preview: http://localhost:4173'));
