// Draws every card into profile/cards/ and writes README.md.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const here = (path) => new URL(path, import.meta.url);

const THEMES = {
  light: {
    card: '#FFF5EE', border: '#F3D5C5', ink: '#24100A', muted: '#80604F',
    levels: ['#F5E4DA', '#FFCBB0', '#FF9466', '#F4511E', '#C22A08'],
    photo: ['#C22A08', '#F4511E', '#FF9466', '#FFCBB0'], // dark parts of the photo to light parts
  },
  dark: {
    card: '#150B07', border: '#331E15', ink: '#FFF5EE', muted: '#AE9285',
    levels: ['#26140D', '#6A1A0C', '#B82E0E', '#F4511E', '#FF8A5C'],
    photo: ['#47120A', '#B82E0E', '#F4511E', '#FF8A5C', '#FFD0B8'],
  },
};

// Each SVG holds both palettes as CSS variables. A browser gives an SVG image the colour scheme of the page
// around it, so cards follow GitHub's own light/dark setting, also when it differs from the device.
const PALETTE = {
  ...Object.fromEntries(['card', 'border', 'ink', 'muted'].map((name) => [name, `var(--${name})`])),
  levels: [0, 1, 2, 3, 4].map((i) => `var(--l${i})`),
  photo: [0, 1, 2, 3, 4, 5, 6].map((i) => `var(--p${i})`),
};
const variables = ({ levels, photo, ...rest }) => 'svg{' + [
  ...Object.entries(rest), ...levels.map((v, i) => [`l${i}`, v]), ...ramp(photo, 7).map((v, i) => [`p${i}`, v]),
].map(([name, value]) => `--${name}:${value}`).join(';') + '}';

const LOOP = 13; // seconds; squares clear at 88% of it, so every start delay stays under about 3s
const CSS = `${variables(THEMES.light)}@media (prefers-color-scheme:dark){${variables(THEMES.dark)}}
.pop,.flip,.drop,.lit{transform-box:fill-box;transform-origin:center}
.early,.sweep{opacity:0}
@media (prefers-reduced-motion:no-preference){
.pop,.flip,.drop,.lit,.fade,.early,.sweep{animation:pop ${LOOP}s ease-out infinite backwards}
.flip{animation-name:flip}.drop{animation-name:drop}.lit{animation-name:lit}
.fade{animation-name:fade}.early{animation-name:early}.sweep{animation-name:sweep}
@keyframes pop{0%{opacity:0;transform:scale(0)}2.5%{opacity:1;transform:scale(1.15)}4%,88%{opacity:1;transform:none}91%,100%{opacity:0;transform:scale(0)}}
@keyframes flip{0%{opacity:0;transform:scaleX(0)}4%,88%{opacity:1;transform:none}91%,100%{opacity:0;transform:scaleX(0)}}
@keyframes drop{0%{opacity:0;transform:translateY(-70px)}3%{opacity:1;transform:none}4%{transform:translateY(-4px)}5%,88%{opacity:1;transform:none}91%,100%{opacity:0;transform:none}}
@keyframes lit{0%{opacity:0;transform:scale(1)}1.5%{opacity:1;transform:scale(1.7)}4%,88%{opacity:1;transform:none}91%,100%{opacity:0;transform:none}}
@keyframes fade{0%{opacity:0}4%,88%{opacity:1}91%,100%{opacity:0}}
@keyframes early{0%{opacity:0}2.5%,13%{opacity:1}17%,100%{opacity:0}}
@keyframes sweep{0%,24%{opacity:0;transform:translateX(0)}26%{opacity:1}40%{opacity:1}42%,100%{opacity:0;transform:translateX(1100px)}}
}`;

// ---------- numbers ----------

export function streaks(days) {
  const runs = [];
  let run = null;
  for (const [i, { count }] of days.entries()) {
    if (!count) run = null;
    else if (run) run.end = i;
    else runs.push((run = { start: i, end: i }));
  }
  const size = (r) => r.end - r.start + 1;
  const last = runs.at(-1);
  return {
    longest: runs.reduce((best, r) => (!best || size(r) > size(best) ? r : best), null),
    // Today may still be empty, so a streak that reached yesterday is alive.
    current: last && last.end >= days.length - 2 ? last : null,
  };
}

// Splits 100 squares by size (largest remainder), keeping the biggest languages and one "Other".
export function languageSquares(languages, keep = 6) {
  const total = languages.reduce((sum, l) => sum + l.size, 0);
  if (!total) return [];
  const sorted = [...languages].sort((a, b) => b.size - a.size);
  const rest = sorted.slice(keep).reduce((sum, l) => sum + l.size, 0);
  const groups = [...sorted.slice(0, keep), ...(rest ? [{ name: 'Other', color: null, size: rest }] : [])]
    .map((l) => ({ ...l, exact: (l.size / total) * 100, squares: Math.floor((l.size / total) * 100) }));
  const left = 100 - groups.reduce((sum, g) => sum + g.squares, 0);
  [...groups].sort((a, b) => b.exact - b.squares - (a.exact - a.squares)).slice(0, left).forEach((g) => g.squares++);
  return groups.filter((g) => g.squares);
}

function random(seed) { // mulberry32: same seed, same card, so unchanged data makes no commit
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleData() {
  const rnd = random(7);
  const days = Array.from({ length: 365 }, (_, i) => {
    const count = (i > 200 && i < 214) || rnd() > 0.55 ? 1 + Math.floor(rnd() * 9) : 0;
    return { date: new Date(Date.UTC(2025, 0, 5 + i)).toISOString().slice(0, 10), count, level: Math.ceil(count / 2.5) };
  });
  return {
    sample: true, commits: 420, pullRequests: 36, issues: 12, stars: 8, repos: 15,
    languages: [['TypeScript', '#3178c6', 52], ['Python', '#3572A5', 24], ['CSS', '#663399', 14], ['HTML', '#e34c26', 10]]
      .map(([name, color, size]) => ({ name, color, size })),
    calendar: { total: days.reduce((sum, d) => sum + d.count, 0), days },
  };
}

// ---------- photo ----------

const N = 40;

// Returns 1600 cells: null for background, otherwise 0 (darkest) to 6 (lightest).
async function photoCells({ file, crop, background }) {
  const data = await sharp(await readFile(here(file))).rotate().extract(crop).resize(N, N).toColourspace('srgb').removeAlpha().raw().toBuffer();
  const px = (i) => data.subarray(i * 3, i * 3 + 3);
  const light = Array.from({ length: N * N }, (_, i) => 0.299 * px(i)[0] + 0.587 * px(i)[1] + 0.114 * px(i)[2]);
  const near = (i) => [i - 1, i + 1, i - N, i + N].filter((j) => j >= 0 && j < N * N && Math.abs((i % N) - (j % N)) < 2);
  const flood = (starts, ok) => {
    const seen = new Set(starts);
    for (const i of seen) for (const j of near(i)) if (ok(i, j)) seen.add(j); // a Set visits items added while looping
    return seen;
  };

  // Background: spreads from the top and side edges through similar colours, and stops at dark hair.
  const edges = [...Array(N).keys()].flatMap((k) => (k < 30 ? [k, k * N, k * N + N - 1] : [k])).filter((i) => light[i] > background.darkest);
  const back = flood(edges, (i, j) => light[j] > background.darkest
    && Math.hypot(px(i)[0] - px(j)[0], px(i)[1] - px(j)[1], px(i)[2] - px(j)[2]) < background.step);

  // Keep the largest remaining shape, which drops loose specks.
  let face = new Set();
  const done = new Set(back);
  for (let i = 0; i < N * N; i++) {
    if (done.has(i)) continue;
    const shape = flood([i], (_, j) => !back.has(j));
    shape.forEach((j) => done.add(j));
    if (shape.size > face.size) face = shape;
  }

  // Half equalised, half linear: enough contrast to read, still a natural face.
  const sorted = [...face].map((i) => light[i]).sort((a, b) => a - b);
  const lo = sorted[Math.floor(sorted.length * 0.03)];
  const hi = sorted[Math.floor(sorted.length * 0.97)];
  return light.map((l, i) => {
    if (!face.has(i)) return null;
    const rank = sorted.findIndex((v) => v >= l) / sorted.length;
    const linear = Math.min(1, Math.max(0, (l - lo) / (hi - lo || 1)));
    return Math.min(6, Math.floor(((rank + linear) / 2) * 7));
  });
}

function ramp(stops, steps) {
  const rgb = stops.map((s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16)));
  return Array.from({ length: steps }, (_, i) => {
    const at = (i / (steps - 1)) * (stops.length - 1);
    const k = Math.min(stops.length - 2, Math.floor(at));
    return '#' + rgb[k].map((v, c) => Math.round(v + (rgb[k + 1][c] - v) * (at - k)).toString(16).padStart(2, '0')).join('');
  });
}

// ---------- pixel font ----------

// 5x7 letters: one base-32 digit per row, its five bits are the squares.
const GLYPHS = Object.fromEntries(`A ehhvhhh B uhhuhhu C ehggghe D uhhhhhu E vgguggv F vgguggg G ehgnhhf H hhhvhhh I e44444e J 72222ic
K hikokih L ggggggv M hrllhhh N hhpljhh O ehhhhhe P uhhuggg Q ehhhlid R uhhukih S fgge11u T v444444 U hhhhhhe V hhhhha4 W hhhllla
X hha4ahh Y hhha444 Z v1248gv 0 ehjlphe 1 4c4444e 2 eh1248v 3 v2421he 4 26aiv22 5 vgu11he 6 68guhhe 7 v124888 8 ehhehhe 9 ehhf12c`
  .split(/\s+/).reduce((pairs, v, i) => (i % 2 ? pairs.at(-1).push(v) : pairs.push([v]), pairs), []));

function pixelName(name) {
  const letters = [...name.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'D').toUpperCase()];
  const bad = letters.find((c) => c !== ' ' && !GLYPHS[c]);
  if (bad || !letters.length || letters.length > 8) throw new Error(`config "name" must be 1 to 8 letters or digits, got "${name}"`);
  const on = new Set();
  letters.forEach((c, n) => [...(GLYPHS[c] ?? '0000000')].forEach((row, y) => {
    for (let x = 0; x < 5; x++) if (parseInt(row, 32) & (16 >> x)) on.add(`${n * 6 + x},${y}`);
  }));
  return { on, cols: letters.length * 6 - 1 };
}

// ---------- drawing ----------

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const r = (n) => +n.toFixed(2);
const textWidth = (s, size) => [...s].length * size * 0.6; // JetBrains Mono: every letter is 0.6em wide

function fit(s, size, width) {
  if (textWidth(s, size) <= width) return s;
  console.warn(`Too long, shortened: "${s}"`);
  return [...s].slice(0, Math.floor(width / (size * 0.6)) - 1).join('').trimEnd() + '…';
}

function wrap(s, size, width, lines) {
  const out = [''];
  for (const word of s.split(/\s+/)) {
    const next = out.at(-1) ? `${out.at(-1)} ${word}` : word;
    if (textWidth(next, size) <= width || !out.at(-1) || out.length === lines) out[out.length - 1] = next;
    else out.push(word);
  }
  return out.map((line) => fit(line, size, width));
}

const fontFiles = {};
const fontCache = {};
async function font(weight, chars) {
  const text = [...new Set(chars)].sort().join('');
  fontFiles[weight] ??= readFile(new URL(`fonts/webfonts/JetBrainsMonoNL-${weight === 700 ? 'Bold' : 'Regular'}.woff2`, import.meta.resolve('jetbrains-mono/package.json')));
  fontCache[weight + text] ??= subsetFont(await fontFiles[weight], text, { targetFormat: 'woff2' });
  return `@font-face{font-family:JB;font-weight:${weight};src:url(data:font/woff2;base64,${(await fontCache[weight + text]).toString('base64')}) format("woff2")}`;
}

class Card {
  body = '';
  delays = new Set();
  chars = { 400: '', 700: '' };

  constructor(w, h) {
    Object.assign(this, { w, h, ...PALETTE });
  }

  anim(kind, delay = 0) {
    const step = Math.round(delay * 50); // 20ms steps keep the stylesheet small
    this.delays.add(step);
    return `class="${kind} d${step}"`;
  }

  square(x, y, size, fill, kind, delay, extra = '') {
    this.body += `<rect ${kind ? this.anim(kind, delay) : ''} x="${r(x)}" y="${r(y)}" width="${r(size)}" height="${r(size)}" rx="${r(size * 0.2)}" fill="${fill}"${extra}/>`;
  }

  text(x, y, s, { size = 18, fill = this.ink, bold = false, anchor, delay = 0 } = {}) {
    this.chars[bold ? 700 : 400] += s;
    this.body += `<text ${this.anim('fade', delay)} x="${r(x)}" y="${r(y)}" font-size="${size}" fill="${fill}"${bold ? ' font-weight="700"' : ''}${anchor ? ` text-anchor="${anchor}"` : ''}>${esc(s)}</text>`;
  }

  heading(s, data) {
    this.text(32, 48, s, { size: 22, bold: true });
    if (data?.sample) {
      this.body += `<rect x="${this.w - 164}" y="26" width="132" height="30" rx="6" fill="none" stroke="${this.muted}"/>`;
      this.text(this.w - 98, 46, 'Sample data', { size: 15, fill: this.muted, anchor: 'middle' });
    }
  }

  icon(name, x, y, size) {
    const found = simpleIcons['si' + name[0].toUpperCase() + name.slice(1)];
    const lines = LINE_ICONS[name] ?? LINE_ICONS.fallback;
    this.body += `<g transform="translate(${r(x)} ${r(y)}) scale(${r(size / 24)})">${found
      ? `<path fill="${this.ink}" d="${found.path}"/>`
      : `<path fill="none" stroke="${this.ink}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="${lines}"/>`}</g>`;
  }

  async svg(label) {
    const fonts = await Promise.all([400, 700].filter((w) => this.chars[w]).map((w) => font(w, this.chars[w])));
    const delays = [...this.delays].sort((a, b) => a - b).map((d) => `.d${d}{animation-delay:${r(d / 50)}s}`).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${this.w} ${this.h}" width="${this.w}" height="${this.h}" role="img" aria-label="${esc(label)}">`
      + `<style>${fonts.join('')}text{font-family:JB,ui-monospace,monospace}${CSS}\n@media (prefers-reduced-motion:no-preference){${delays}}</style>`
      + `<rect x="1" y="1" width="${this.w - 2}" height="${this.h - 2}" rx="14" fill="${this.card}" stroke="${this.border}" stroke-width="2"/>${this.body}</svg>\n`;
  }
}

// Drawn by hand because simple-icons has no logo for them.
const LINE_ICONS = {
  csharp: 'M12 1.8 21 6.9v10.2l-9 5.1-9-5.1V6.9zM11 9.2a3.6 3.6 0 1 0 0 5.6M14.6 9.5v5M17 9.5v5M13.4 11h4.8M13.4 13h4.8',
  java: 'M5 10h12v5a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5zM17 11.5h1.5a2.5 2.5 0 0 1 0 5H17M4 22.5h14M9 2c-1.5 2 1.5 3 0 5M13 2c-1.5 2 1.5 3 0 5',
  atcoder: 'M7 3h10v7a5 5 0 0 1-10 0zM7 5H3v2a4 4 0 0 0 4 4M17 5h4v2a4 4 0 0 1-4 4M12 15v5M8 21h8',
  linkedin: 'M4 2h16a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM7 10.5V17M7 7v.01M11 17v-6.5M11 13.5a3 3 0 0 1 6 0V17',
  fallback: 'M8 6 2 12l6 6M16 6l6 6-6 6',
};

// ---------- cards ----------

function header(config, cells) {
  const c = new Card(1280, 420);
  cells.forEach((shade, i) => {
    const x = i % N;
    const y = Math.floor(i / N);
    c.square(36 + x * 9, 30 + y * 9, 7.6, shade === null ? c.levels[0] : c.photo[shade], 'pop', (x + y) * 0.022);
  });

  const { on, cols: nameCols } = pixelName(config.name);
  const left = 436;
  const cols = Math.max(nameCols + 4, 27);
  const pitch = 808 / cols;
  const rows = Math.floor(270 / pitch);
  const nameX = Math.floor((cols - nameCols) / 2);
  const nameY = Math.floor((rows - 7) / 2);
  const size = pitch * 0.84;
  const rnd = random(26);
  let clip = '';
  const lit = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const at = [left + x * pitch, 30 + y * pitch, size];
    const delay = 0.2 + (x / cols) * 0.7 + y * 0.03;
    const start = Math.floor(rnd() * 5);
    c.square(...at, c.levels[rnd() > 0.85 ? 1 : 0], 'pop', delay);
    if (start > 1) c.square(...at, c.levels[start], 'early', delay);
    if (!on.has(`${x - nameX},${y - nameY}`)) continue;
    lit.push([...at, c.levels[rnd() > 0.7 ? 4 : 3], 'pop', 1.5 + ((x - nameX) / nameCols) * 1.1]);
    clip += `<rect x="${r(at[0])}" y="${r(at[1])}" width="${r(size)}" height="${r(size)}" rx="${r(size * 0.2)}"/>`;
  }
  lit.forEach((args) => c.square(...args));
  c.body += `<clipPath id="name">${clip}</clipPath><linearGradient id="light"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".6"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>`
    + `<g clip-path="url(#name)"><rect class="sweep" x="${left - 220}" y="30" width="220" height="270" fill="url(#light)"/></g>`;

  c.text(left, 346, fit(config.role, 24, 808), { size: 24, bold: true, delay: 1.6 });
  c.square(left, 366, 14, c.levels[3], 'pop', 1.8);
  c.text(left + 26, 380, fit(config.location, 20, 780), { size: 20, fill: c.muted, delay: 1.8 });
  return c;
}

function about({ about: commits }) {
  const top = 100;
  const pitch = 56;
  const c = new Card(1280, top + (commits.length - 1) * pitch + 44);
  const when = (y) => 0.3 + ((y - top) / pitch) * 0.45;
  c.heading('$ git log --graph');
  for (let y = top + 16; y < top + (commits.length - 1) * pitch - 8; y += 10)
    if ((y - top) % pitch > 10 && (y - top) % pitch < pitch - 10) c.square(41, y - 3, 6, c.levels[2], 'pop', when(y));
  commits.forEach(({ message, date }, i) => {
    const y = top + i * pitch;
    const delay = when(y);
    c.square(35, y - 9, 18, c.levels[i ? 3 : 4], 'pop', delay);
    c.text(76, y + 7, createHash('sha1').update(message).digest('hex').slice(0, 7), { size: 20, fill: c.levels[4], delay });
    let x = 176;
    if (!i) {
      c.text(x, y + 7, '(HEAD -> main)', { size: 20, bold: true, fill: c.levels[4], delay });
      x += 14 * 12 + 16;
    }
    c.text(x, y + 7, fit(message, 20, 1248 - textWidth(date, 20) - 24 - x), { size: 20, delay });
    c.text(1248, y + 7, date, { size: 20, fill: c.muted, anchor: 'end', delay });
  });
  return c;
}

function stack({ stack: tools }) {
  const rows = Math.ceil(tools.length / 8);
  const c = new Card(1280, 76 + rows * 154 + 16);
  c.heading('Stack');
  tools.forEach(({ name, icon }, i) => {
    const x = 32 + (i % 8) * 154;
    const y = 76 + Math.floor(i / 8) * 154;
    c.body += `<g ${c.anim('flip', 0.2 + i * 0.13)}><rect x="${x}" y="${y}" width="138" height="138" rx="12" fill="${c.levels[0]}"/>`;
    c.icon(icon, x + 45, y + 28, 48);
    c.text(x + 69, y + 112, fit(name, 16, 130), { size: 16, anchor: 'middle' });
    c.body += '</g>';
  });
  return c;
}

const statList = (d) => [['commits', d.commits], ['PRs', d.pullRequests], ['issues', d.issues], ['stars', d.stars], ['repos', d.repos]];

function stats(data) {
  const c = new Card(630, 400);
  c.heading('Stats', data);
  c.text(114, 48, 'log scale', { size: 15, fill: c.muted });
  const list = statList(data);
  const scale = Math.log(Math.max(...list.map(([, n]) => n))) || 1;
  list.forEach(([label, n], i) => {
    const middle = 32 + (i + 0.5) * (566 / list.length);
    const rows = n > 0 ? Math.round(1 + (Math.log(n) / scale) * 7) : 1;
    for (let row = 0; row < rows; row++) for (let x = 0; x < 3; x++)
      c.square(middle - 37 + x * 26, 318 - row * 26, 22, c.levels[n > 0 ? 1 + Math.floor(row / 2) : 0], 'drop', 0.2 + i * 0.15 + row * 0.16 + x * 0.04);
    c.text(middle, 318 - (rows - 1) * 26 - 14, n.toLocaleString('en-US'), { size: 22, bold: true, anchor: 'middle', delay: 0.4 + i * 0.15 + rows * 0.16 });
    c.text(middle, 370, label, { size: 18, fill: c.muted, anchor: 'middle' });
  });
  return c;
}

function languages(data) {
  const c = new Card(630, 400);
  c.heading('Languages', data);
  const groups = languageSquares(data.languages);
  const squares = groups.flatMap((g) => Array(g.squares).fill(g.color ?? c.muted));
  for (let i = 0; i < 100; i++) // the thin outline keeps very dark language colours visible
    c.square(32 + (i % 10) * 28, 84 + Math.floor(i / 10) * 28, 24, squares[i] ?? c.levels[0], 'pop', 0.2 + i * 0.022, ` stroke="${c.muted}" stroke-opacity=".45"`);
  groups.forEach((g, i) => {
    const y = 104 + i * 40;
    const delay = 0.3 + i * 0.25;
    c.square(338, y - 14, 16, g.color ?? c.muted, 'pop', delay, ` stroke="${c.muted}" stroke-opacity=".45"`);
    c.text(364, y, fit(g.name, 18, 180), { delay });
    c.text(598, y, `${g.squares}%`, { fill: c.muted, anchor: 'end', delay });
  });
  return c;
}

const day = (date, options) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', ...options });
const plural = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;

function streakFacts({ calendar: { days, total } }) {
  const { longest, current } = streaks(days);
  const fact = (run, label) => ({
    value: plural(run ? run.end - run.start + 1 : 0), label,
    dates: run ? [...new Set([day(days[run.start].date), day(days[run.end].date)])].join(' – ') : 'none right now',
  });
  return {
    longest,
    list: [
      { value: total.toLocaleString('en-US'), label: 'contributions', dates: `${day(days[0].date, { year: 'numeric' })} – ${day(days.at(-1).date, { year: 'numeric' })}` },
      fact(current, 'current streak'),
      fact(longest, 'longest streak'),
    ],
  };
}

function streak(data) {
  const c = new Card(1280, 270);
  const { days } = data.calendar;
  const { longest, list } = streakFacts(data);
  c.heading('Last 12 months', data);
  const offset = new Date(`${days[0].date}T00:00:00Z`).getUTCDay();
  const spot = (i) => [32 + Math.floor((i + offset) / 7) * 16, 110 + ((i + offset) % 7) * 16, 13];
  days.forEach((d, i) => {
    const [x, y] = spot(i);
    c.square(x, y, 13, c.levels[d.level], 'pop', ((x - 32) / 16) * 0.018 + ((y - 110) / 16) * 0.02);
    if (d.date.endsWith('-01')) c.text(x, 98, day(d.date, { day: undefined }), { size: 14, fill: c.muted });
  });
  if (longest) {
    const length = longest.end - longest.start + 1;
    for (let i = longest.start; i <= longest.end; i++)
      c.square(...spot(i), c.levels[4], 'lit', 1.4 + (i - longest.start) * Math.min(0.12, 1.5 / length), ` stroke="${c.ink}" stroke-width="2"`);
  }
  list.forEach(({ value, label, dates }, i) => {
    const y = (data.sample ? 92 : 72) + i * 66;
    const delay = 0.4 + i * 0.4;
    c.text(936, y, value, { size: 28, bold: true, delay });
    c.text(936 + textWidth(value, 28) + 12, y, label, { delay });
    c.text(936, y + 24, dates, { size: 16, fill: c.muted, delay });
  });
  return c;
}

function projectsHeading() {
  const c = new Card(1280, 80);
  const rnd = random(4);
  c.heading('Projects');
  for (let i = 0; i < 40; i++) c.square(176 + i * 26.9, 30, 22, c.levels[Math.floor(rnd() * 5)], 'pop', 0.1 + i * 0.03);
  return c;
}

function project(p) {
  const c = new Card(630, 220);
  c.text(32, 54, fit(p.name, 24, 490), { size: 24, bold: true });
  // A small mirrored pattern made from the repo name, like GitHub's default avatars.
  const hash = createHash('sha1').update(p.name).digest();
  for (let i = 0; i < 25; i++) {
    const x = i % 5;
    const y = Math.floor(i / 5);
    const byte = hash[y * 3 + Math.min(x, 4 - x)];
    c.square(534 + x * 13, 30 + y * 13, 11, c.levels[byte % 2 ? 2 + (byte % 3) : 0], 'pop', 0.2 + (x + y) * 0.12);
  }
  wrap(p.description, 18, 490, 3).forEach((line, i) => c.text(32, 92 + i * 27, line, { fill: c.muted, delay: 0.3 + i * 0.15 }));
  c.square(32, 178, 14, p.languageColor, 'pop', 0.8, ` stroke="${c.muted}" stroke-opacity=".45"`);
  c.text(54, 191, p.language, { size: 17, delay: 0.8 });
  let x = 54 + textWidth(p.language, 17) + 20;
  p.tags.forEach((tag, i) => {
    const w = textWidth(tag, 15) + 20;
    if (x + w > 598) return console.warn(`No room for tag "${tag}" on ${p.name}`);
    c.body += `<g ${c.anim('pop', 1 + i * 0.15)}><rect x="${r(x)}" y="171" width="${r(w)}" height="28" rx="6" fill="${c.levels[0]}"/>`;
    c.text(x + w / 2, 190, tag, { size: 15, anchor: 'middle' });
    c.body += '</g>';
    x += w + 8;
  });
  return c;
}

function link(l) {
  const c = new Card(300, 84);
  const start = (300 - 28 - 14 - textWidth(l.label, 20)) / 2;
  for (let i = 0; i < 10; i++) c.square(20 + i * 26.4, 68, 6, c.levels[1 + (i % 4)], 'pop', 0.1 + i * 0.06);
  c.body += `<g ${c.anim('pop', 0.3)}>`;
  c.icon(l.icon, start, 24, 28);
  c.body += '</g>';
  c.text(start + 42, 45, l.label, { size: 20, bold: true, delay: 0.4 });
  return c;
}

function footer() {
  const c = new Card(1280, 150);
  c.text(32, 48, '$ git push origin main', { size: 20, bold: true });
  for (let i = 0; i < 50; i++) {
    c.square(32 + i * 24.4, 70, 20, c.levels[0]);
    c.square(32 + i * 24.4, 70, 20, c.levels[1 + Math.floor(i / 12.5)], 'pop', 0.4 + i * 0.04);
  }
  c.text(32, 124, 'Everything up-to-date', { size: 20, fill: c.muted, delay: 2.5 });
  return c;
}

// ---------- output ----------

// The name is part of the file name: browsers keep an image for minutes, so a changed button needs a new address.
const fileName = (prefix, item, i) => `${prefix}-${i + 1}-${(item.label ?? item.name).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

async function main() {
  const config = JSON.parse(await readFile(here('config.json'), 'utf8'));
  const data = await readFile(here('data/github.json'), 'utf8').then(JSON.parse, (e) => {
    if (e.code !== 'ENOENT') throw e;
    console.log('No profile/data/github.json, so the number cards use sample data.');
    return sampleData();
  });
  const cells = await photoCells(config.photo);
  const note = data.sample ? ' (sample data)' : '';
  const cards = {
    header: [header(config, cells), `${config.name}, ${config.role}, ${config.location}`],
    about: [about(config), `About me: ${config.about.map((a) => `${a.message} (${a.date})`).join('; ')}`],
    stack: [stack(config), `Stack: ${config.stack.map((s) => s.name).join(', ')}`],
    stats: [stats(data), `GitHub stats${note}: ${statList(data).map(([l, n]) => `${n} ${l}`).join(', ')}`],
    languages: [languages(data), `Languages${note}: ${languageSquares(data.languages).map((g) => `${g.name} ${g.squares}%`).join(', ')}`],
    streak: [streak(data), `Last 12 months${note}: ${streakFacts(data).list.map((f) => `${f.value} ${f.label} (${f.dates})`).join(', ')}`],
    projects: [projectsHeading(), 'Projects'],
    ...Object.fromEntries(config.projects.map((p, i) => [fileName('project', p, i), [project(p), `${p.name}: ${p.description} ${p.language}. ${p.tags.join(', ')}`]])),
    ...Object.fromEntries(config.links.map((l, i) => [fileName('link', l, i), [link(l), l.label]])),
    footer: [footer(), 'git push origin main: Everything up-to-date'],
  };

  await rm(here('cards/'), { recursive: true, force: true }); // drops cards that left the config
  await mkdir(here('cards/'), { recursive: true });
  await Promise.all(Object.entries(cards).map(async ([name, [card, label]]) =>
    writeFile(here(`cards/${name}.svg`), await card.svg(label))));

  const img = (name, width) => `<picture><img src="profile/cards/${name}.svg" width="${width}" alt="${esc(cards[name][1])}"></picture>`; // without <picture>, GitHub links the image to its own file
  const linked = (items, prefix, width) => items.map((item, i) => {
    const image = img(fileName(prefix, item, i), width);
    if (item.url) return `<a href="${esc(item.url)}">${image}</a>`;
    console.warn(`"${item.label ?? item.name}" has no url in config.json, so its card is not clickable.`);
    return image;
  });
  const row = (...images) => `<p align="center">\n${images.join('\n')}\n</p>`;
  const rows = (items, size) => items.flatMap((_, i) => (i % size ? [] : [row(...items.slice(i, i + size))]));
  await writeFile(here('../README.md'), [
    '<!-- Generated by profile/render.mjs. Edit profile/config.json instead. -->',
    ...['header', 'about', 'stack'].map((name) => row(img(name, '100%'))),
    row(img('stats', '49%'), img('languages', '49%')),
    row(img('streak', '100%')),
    row(img('projects', '100%')),
    ...rows(linked(config.projects, 'project', '49%'), 2),
    ...rows(linked(config.links, 'link', '23%'), 4),
    row(img('footer', '100%')),
  ].join('\n\n') + '\n');
  console.log(`Wrote ${Object.keys(cards).length} cards and README.md.`);
}

if (import.meta.main) await main();
