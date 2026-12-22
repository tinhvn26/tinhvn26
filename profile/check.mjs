// Checks the number logic and every rendered card. Run after render.mjs.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { languageSquares, streaks } from './render.mjs';

const days = (counts) => counts.map((count) => ({ count }));
assert.deepEqual(streaks(days([1, 1, 0, 1, 1, 1, 0])), { longest: { start: 3, end: 5 }, current: { start: 3, end: 5 } });
assert.deepEqual(streaks(days([1, 1, 0, 0])), { longest: { start: 0, end: 1 }, current: null });
assert.deepEqual(streaks(days([0, 0])), { longest: null, current: null });

const many = Array.from({ length: 9 }, (_, i) => ({ name: `L${i}`, color: '#000', size: 9 - i }));
assert.equal(languageSquares(many).reduce((sum, g) => sum + g.squares, 0), 100);
assert.equal(languageSquares(many).at(-1).name, 'Other');
assert.deepEqual(languageSquares([]), []);

await assert.rejects(sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><g></svg>')).png().toBuffer(), 'broken SVG must be caught');

const dir = new URL('cards/', import.meta.url);
const files = (await readdir(dir)).filter((f) => f.endsWith('.svg'));
await Promise.all(files.map(async (file) => {
  const svg = await readFile(new URL(file, dir), 'utf8');
  await sharp(Buffer.from(svg)).png().toBuffer().catch((e) => assert.fail(`${file} is not valid: ${e.message}`));
  assert.doesNotMatch(svg, /<script|<image|<a[ >]|\son\w+=|NaN|undefined/, file);
  assert.doesNotMatch(svg.replace('xmlns="http://www.w3.org/2000/svg"', ''), /https?:|url\((?!#|data:)/, `${file} loads something from outside`);
  assert.match(svg, /font\/woff2;base64/, file);
  assert.match(svg, /prefers-reduced-motion/, file);
  assert.match(svg, /prefers-color-scheme:dark/, file);
  for (const [, name] of svg.matchAll(/var\((--\w+)\)/g)) assert.equal(svg.split(`${name}:#`).length, 3, `${file} needs ${name} in light and dark`);
  const loop = Number(/animation:pop (\d+)s/.exec(svg)[1]);
  const slowest = Math.max(...[...svg.matchAll(/animation-delay:([\d.]+)s/g)].map((m) => Number(m[1])));
  assert.ok(loop >= 10 && loop <= 14, `${file} loop is ${loop}s`);
  assert.ok(0.88 * loop - (slowest + 0.05 * loop) > loop / 2, `${file} is finished for less than half of its loop`);
}));

const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
const used = [...readme.matchAll(/profile\/cards\/([\w-]+\.svg)/g)].map((m) => m[1]);
assert.deepEqual([...new Set(used)].sort(), [...files].sort(), 'README and profile/cards/ must match');
assert.equal(readme.match(/<img /g).length, readme.match(/ alt="[^"]+"/g).length, 'every image needs alt text');
console.log(`OK: ${files.length} cards valid.`);
