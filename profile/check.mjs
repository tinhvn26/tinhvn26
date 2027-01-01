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

const { featured } = JSON.parse(await readFile(new URL('config.json', import.meta.url), 'utf8'));
const modules = Object.keys(featured.modules);
modules.forEach((name, i) => Object.keys(featured.modules[name].calls).forEach((called) => assert.ok(modules.indexOf(called) > i, `calls only go to the right in the diagram, but ${name} calls ${called}`)));
// One shared line can only say "every caller calls every target".
const sharedCalls = modules.map((name) => Object.entries(featured.modules[name].calls).filter(([, label]) => !label).map(([called]) => called).join()).filter(Boolean);
assert.equal(new Set(sharedCalls).size, 1, 'calls without a label must be the same for every module that has them');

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
  for (const [, name] of svg.matchAll(/var\((--(?!at\b)\w+)\)/g)) assert.equal(svg.split(`${name}:#`).length, 3, `${file} needs ${name} in light and dark`);
  assert.match(svg, /<g class="back">/, `${file} has no circuit board`);
  if (file.startsWith('phone-')) for (const [, size] of svg.matchAll(/font-size="([\d.]+)"/g)) assert.ok(size >= 16, `${file} has text of ${size}, too small on a phone`);
  const loop = Number(/animation:(\d+)s/.exec(svg)?.[1]);
  assert.ok(loop >= 60 && loop <= 75, `${file} loop is ${loop}s`);
  assert.doesNotMatch(svg, /animation-delay/, `${file} must run on one timeline, or it restarts before it is empty`);
  assert.doesNotMatch(svg, /[{;]opacity:/, `${file} animates opacity, which makes the page stutter: use seeThrough`);
  for (const [, kind, step] of svg.matchAll(/class="(\w+) d(\d+)"/g)) assert.ok(svg.includes(`@keyframes ${kind}${step}{`), `${file} has no ${kind}${step}`);

  // Everything on top of the circuit board must move, or it stays behind when the card clears.
  const parents = [];
  const drawn = svg.replace(/^.*?<\/style><path [^>]*\/>/s, '').replace(/<g class="wave".*?<\/g>/g, '').replace(/<defs>.*?<\/defs><g class="back">.*?<\/g>/s, '');
  for (const [tag, close, name, attributes, empty] of drawn.matchAll(/<(\/?)(\w+)([^>]*?)(\/?)>/g)) {
    if (close) { parents.pop(); continue; }
    const moves = parents.at(-1) || attributes.includes(' class="');
    if (/rect|text|path/.test(name)) assert.ok(moves, `${file} never clears ${tag}`);
    if (!empty) parents.push(moves);
  }

  const parts = svg.match(/@keyframes (pop|flip|lit|grow|lock|wipe|fade)\d+/g);
  const times = [...svg.matchAll(/@keyframes (?:pop|flip|lit|grow|lock|wipe|fade)\d+\{0%,[\d.]+%,([\d.]+)%,100%\{fill-opacity:0.*?([\d.]+)%,([\d.]+)%\{fill-opacity:1/g)].map((m) => m.slice(1).map((percent) => (percent / 100) * loop)); // seconds
  assert.equal(times.length, parts.length, `${file} has a part that does not leave`);
  const [gone, built, leave] = [0, 1, 2].map((i) => times.map((t) => t[i]));
  assert.ok(Math.max(...gone) <= loop - 0.4, `${file} is not empty before it starts again`);
  assert.ok(Math.max(...leave) - Math.min(...leave) > 1.4, `${file} clears all at once`);
  assert.ok(Math.min(...leave) - Math.max(...built) > 55, `${file} must stand for about a minute before it clears`);
}));

const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
const used = [...readme.matchAll(/profile\/cards\/([\w-]+\.svg)/g)].map((m) => m[1]);
assert.deepEqual([...new Set(used)].sort(), [...files].sort(), 'README and profile/cards/ must match');
assert.equal(readme.match(/<img /g).length, readme.match(/ alt="[^"]+"/g).length, 'every image needs alt text');
console.log(`OK: ${files.length} cards valid.`);
