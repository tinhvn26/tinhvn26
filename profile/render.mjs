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
    sides: ['#FF9466', '#F4511E', '#C22A08', '#7F1804'], // of a 3D block with level 1 to 4
    photo: ['#C22A08', '#F4511E', '#FF9466', '#FFCBB0'], // dark parts of the photo to light parts
  },
  dark: {
    card: '#150B07', border: '#331E15', ink: '#FFF5EE', muted: '#AE9285',
    levels: ['#26140D', '#6A1A0C', '#B82E0E', '#F4511E', '#FF8A5C'],
    sides: ['#3A0F07', '#6A1A0C', '#A3260B', '#E0410F'],
    photo: ['#47120A', '#B82E0E', '#F4511E', '#FF8A5C', '#FFD0B8'],
  },
};

// Each SVG holds both palettes as CSS variables. A browser gives an SVG image the colour scheme of the page
// around it, so cards follow GitHub's own light/dark setting, also when it differs from the device.
const PALETTE = {
  ...Object.fromEntries(['card', 'border', 'ink', 'muted'].map((name) => [name, `var(--${name})`])),
  levels: [0, 1, 2, 3, 4].map((i) => `var(--l${i})`),
  sides: [0, 1, 2, 3].map((i) => `var(--s${i})`),
  photo: [0, 1, 2, 3, 4, 5, 6].map((i) => `var(--p${i})`),
};
const variables = ({ levels, sides, photo, ...rest }) => 'svg{' + [
  ...Object.entries(rest), ...levels.map((v, i) => [`l${i}`, v]), ...sides.map((v, i) => [`s${i}`, v]), ...ramp(photo, 7).map((v, i) => [`p${i}`, v]),
].map(([name, value]) => `--${name}:${value}`).join(';') + '}';

const LOOP = 14; // seconds
const CSS = `${variables(THEMES.light)}@media (prefers-color-scheme:dark){${variables(THEMES.dark)}}
.pop,.flip,.drop,.lit,.grow{transform-box:fill-box;transform-origin:center}
.grow{transform-origin:bottom}
.early,.sweep,.pulse{opacity:0}
@media (prefers-reduced-motion:no-preference){
.pop,.flip,.drop,.lit,.grow,.fade,.early,.sweep,.pulse{animation:${LOOP}s ease-in-out infinite}
}`;

// How things appear: [percent of the loop after their start, style]. They leave with the same move played backwards,
// last in, first out, from 76% to 96% of the loop. Starts are part of the keyframes, not an animation-delay: with
// delays the first squares would come back before the last ones have left.
const MOVES = {
  pop: [[0, 'opacity:0;transform:scale(0)'], [2.5, 'opacity:1;transform:scale(1.15)'], [4, 'opacity:1;transform:none']],
  flip: [[0, 'opacity:0;transform:scaleX(0)'], [4, 'opacity:1;transform:none']],
  drop: [[0, 'opacity:0;transform:translateY(-70px)'], [3, 'opacity:1;transform:none'], [4, 'opacity:1;transform:translateY(-4px)'], [5, 'opacity:1;transform:none']],
  lit: [[0, 'opacity:0;transform:scale(0)'], [1.5, 'opacity:1;transform:scale(1.7)'], [4, 'opacity:1;transform:none']],
  grow: [[0, 'opacity:0;transform:scaleY(0)'], [3.5, 'opacity:1;transform:scaleY(1.12)'], [5, 'opacity:1;transform:none']],
  fade: [[0, 'opacity:0'], [4, 'opacity:1']],
  early: [[0, 'opacity:0'], [2.5, 'opacity:1'], [13, 'opacity:1'], [17, 'opacity:0']],
  pulse: [[0, 'opacity:0'], [0.5, 'opacity:1'], [2, 'opacity:0']],
  sweep: [[24, 'opacity:0;transform:none'], [26, 'opacity:1'], [40, 'opacity:1'], [42, 'opacity:0;transform:translateX(1100px)']],
};
const leavesByItself = (kind) => MOVES[kind].at(-1)[1].startsWith('opacity:0'); // "early", "pulse" and "sweep"
function keyframes(kind, step, lastStep) {
  const frames = MOVES[kind].map(([percent, style]) => [[percent + (step * 2) / LOOP], style]);
  const [first, end] = [frames[0], frames.at(-1)];
  first[0].unshift(0);
  if (leavesByItself(kind)) end[0].push(100);
  else {
    const leave = 76 + 14 * (1 - step / (lastStep || 1));
    end[0].push(leave);
    first[0].push(leave + 6, 100);
  }
  const css = frames.map(([percents, style]) => `${percents.map((p) => `${r(p)}%`).join()}{${style}}`).join('');
  return `@keyframes ${kind}${step}{${css}}.${kind}.d${step}{animation-name:${kind}${step}}`;
}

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
  moves = new Set();
  chars = { 400: '', 700: '' };

  constructor(w, h) {
    Object.assign(this, { w, h, ...PALETTE });
  }

  anim(kind, delay = 0) {
    const step = Math.round(delay * 50); // 20ms steps keep the stylesheet small
    this.moves.add(`${kind} ${step}`);
    return `class="${kind} d${step}"`;
  }

  square(x, y, size, fill, kind = 'pop', delay = Math.round((x / this.w) * 6) / 10, extra = '') {
    this.body += `<rect ${this.anim(kind, delay)} x="${r(x)}" y="${r(y)}" width="${r(size)}" height="${r(size)}" rx="${r(size * 0.2)}" fill="${fill}"${extra}/>`;
  }

  text(x, y, s, { size = 18, fill = this.ink, bold = false, anchor, delay = 0 } = {}) {
    this.chars[bold ? 700 : 400] += s;
    this.body += `<text ${this.anim('fade', delay)} x="${r(x)}" y="${r(y)}" font-size="${size}" fill="${fill}"${bold ? ' font-weight="700"' : ''}${anchor ? ` text-anchor="${anchor}"` : ''}>${esc(s)}</text>`;
  }

  heading(s, data) {
    this.text(32, 48, s, { size: 22, bold: true });
    if (data?.sample) {
      this.body += `<rect ${this.anim('fade')} x="${this.w - 164}" y="26" width="132" height="30" rx="6" fill="none" stroke="${this.muted}"/>`;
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
    const moves = [...this.moves].map((m) => m.split(' ')).sort(([a, i], [b, j]) => a.localeCompare(b) || i - j);
    const lastStep = Math.max(...moves.filter(([kind]) => !leavesByItself(kind)).map(([, step]) => step));
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${this.w} ${this.h}" width="${this.w}" height="${this.h}" role="img" aria-label="${esc(label)}">`
      + `<style>${fonts.join('')}text{font-family:JB,ui-monospace,monospace}${CSS}\n@media (prefers-reduced-motion:no-preference){${moves.map((m) => keyframes(...m, lastStep)).join('')}}</style>`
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
    + `<g clip-path="url(#name)"><rect ${c.anim('sweep')} x="${left - 220}" y="30" width="220" height="270" fill="url(#light)"/></g>`;

  c.text(left, 346, fit(config.role, 24, 808), { size: 24, bold: true, delay: 1.6 });
  c.square(left, 366, 14, c.levels[3], 'pop', 1.8);
  c.text(left + 26, 380, fit(config.location, 20, 780), { size: 20, fill: c.muted, delay: 1.8 });
  return c;
}

function intro(config) {
  const c = new Card(1280, 146);
  c.text(32, 48, '$ whoami', { size: 20, bold: true });
  let typed = 0; // word by word, like someone typing
  let x = 32;
  const lines = wrap(config.intro, 20, 1216, 2);
  lines.forEach((line, i) => {
    x = 32;
    for (const word of line.split(' ')) {
      c.text(x, 86 + i * 32, word, { size: 20, delay: 0.3 + typed++ * 0.08 });
      x += textWidth(word + ' ', 20);
    }
  });
  c.square(x, 70 + (lines.length - 1) * 32, 18, c.levels[3], 'lit', 0.3 + typed * 0.08);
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

// A dotted line of small squares along right-angled points, ending in an arrowhead unless it is a plain line.
function arrow(c, points, delay, { fill = c.levels[3], pitch = 9, head = true } = {}) {
  const dots = [];
  let shaft;
  points.slice(1).forEach(([toX, toY], i) => {
    const [x, y] = points[i];
    const length = Math.abs(toX - x) + Math.abs(toY - y);
    const [dx, dy] = [Math.sign(toX - x), Math.sign(toY - y)];
    const last = head && i === points.length - 2;
    for (let d = 0; d < length - (last ? 12 : 0); d += pitch) dots.push([x + dx * d, y + dy * d]);
    shaft = dots.length;
    if (last) for (const [back, side] of [[14, -14], [14, 14], [7, -7], [7, 7], [7, 0], [0, 0]]) dots.push([toX - dx * back + dy * side, toY - dy * back + dx * side]);
  });
  const step = Math.min(0.02, 0.8 / dots.length); // long lines draw as fast as short ones
  dots.forEach(([x, y], i) => c.square(x - 3, y - 3, 6, fill, 'pop', delay + i * step));
  return dots.slice(0, shaft);
}

// Where the labelled calls leave and enter: [x out, lane, x in].
const ROUTES = {
  'Orders>Inventory': [170, 408, 276],
  'Orders>Catalog': [98, 446, 510],
  'Inventory>Catalog': [386, 408, 460],
  'Catalog>Media': [600, 408, 690],
  'Shops>Identity': [990, 408, 1110],
};
const SHARED = { Orders: 62, Inventory: 331, Catalog: 552, Media: 743, Shops: 900, Identity: 1190 }; // calls without a label share one line

function architecture(c, { clients, api, modules, shared, database, workers }) {
  const names = Object.keys(modules);
  const paths = {};
  const bar = (x, y, w, name, about, delay) => {
    c.body += `<g ${c.anim('pop', delay)}><rect x="${x}" y="${y}" width="${w}" height="44" rx="10" fill="${c.levels[1]}"/>`;
    c.text(x + 16, y + 28, name, { bold: true });
    c.text(x + w - 16, y + 28, about, { size: 15, anchor: 'end' });
    c.body += '</g>';
  };

  c.text(32, 100, 'Next.js', { fill: c.muted, delay: 0.1 });
  clients.forEach((name, i) => {
    const x = 640 + (i - (clients.length - 1) / 2) * 280;
    c.body += `<g ${c.anim('pop', 0.1 + i * 0.1)}><rect x="${x - 100}" y="74" width="200" height="40" rx="10" fill="${c.levels[0]}"/>`;
    c.text(x, 100, name, { bold: true, anchor: 'middle' });
    c.body += '</g>';
    paths[name] = arrow(c, [[x, 122], [x, 148]], 0.3 + i * 0.1);
  });
  bar(32, 156, 1216, 'NestJS API', api, 0.5);

  names.forEach((name, i) => {
    const x = 32 + i * 206;
    const { about, calls } = modules[name];
    const delay = 0.8 + i * 0.1;
    paths[name] = arrow(c, [[x + 93, 208], [x + 93, 234]], delay - 0.1);
    c.body += `<g ${c.anim('pop', delay)}><rect x="${x}" y="242" width="186" height="126" rx="10" fill="${c.levels[0]}"/>`
      + `<path d="M${x} 280v-28a10 10 0 0 1 10-10h166a10 10 0 0 1 10 10v28z" fill="${c.levels[2]}"/>`;
    c.text(x + 93, 268, name, { bold: true, anchor: 'middle' });
    wrap(about, 15, 160, 2).forEach((line, n) => c.text(x + 93, 304 + n * 21, line, { size: 15, anchor: 'middle' }));
    c.square(x + 48, 343, 11, c.levels[3]);
    c.text(x + 66, 354, 'own tables', { size: 14, fill: c.muted });
    c.body += '</g>';
    for (const [called, label] of Object.entries(calls)) {
      if (!label) continue;
      const route = ROUTES[`${name}>${called}`];
      if (!route) throw new Error(`Add a route for ${name} calling ${called} to ROUTES.`);
      const [out, lane, into] = route;
      paths[`${name}>${called}`] = arrow(c, [[out, 376], [out, lane], [into, lane], [into, 376]], 1.4 + i * 0.1);
      c.text((name === 'Orders' && called === 'Catalog' ? 214 : (out + into) / 2), lane + 21, label, { size: 15, anchor: 'middle', delay: 1.6 + i * 0.1 }); // left of the line that crosses here
    }
  });

  const line = { fill: c.muted, pitch: 15 };
  const callers = names.filter((name) => Object.values(modules[name].calls).includes(''));
  const called = [...new Set(callers.flatMap((name) => Object.keys(modules[name].calls).filter((n) => !modules[name].calls[n])))];
  callers.forEach((name, i) => arrow(c, [[SHARED[name], 376], [SHARED[name], 490]], 1.6 + i * 0.05, { ...line, head: false }));
  const ends = called.map((name) => SHARED[name]);
  arrow(c, [[SHARED[callers[0]], 490], [Math.max(...ends), 490]], 1.7, { ...line, head: false });
  ends.forEach((x) => arrow(c, [[x, 490], [x, 376]], 2.1, line));
  c.text(620, 513, shared, { size: 15, fill: c.muted, anchor: 'middle', delay: 2.1 });

  bar(32, 536, 640, 'SQLite', database, 2.2);
  bar(692, 536, 556, 'Workers', workers, 2.3);

  // One order travels through: the page, the API, then the calls Orders really makes, in that order.
  let time = 4;
  for (const step of [clients[0], 'Orders', 'Orders>Catalog', 'Orders>Inventory', 'Inventory>Catalog']) {
    for (const [x, y] of paths[step]) c.square(x - 6, y - 6, 12, c.levels[4], 'pulse', (time += 0.025));
    time += 0.35;
  }
}

function featured(card) {
  const { name, summary, race, tests } = card;
  const c = new Card(1280, 736);
  c.heading(name);
  c.text(1248, 48, summary, { fill: c.muted, anchor: 'end' });
  architecture(c, card);

  c.text(32, 640, `${race.requests} requests at once, ${race.stock} items left`, { bold: true, delay: 0.5 });
  const pitch = 388 / race.requests;
  for (let i = 0; i < race.requests; i++) {
    c.square(32 + i * pitch, 654, pitch - 5, c.levels[0]);
    c.square(32 + i * pitch, 654, pitch - 5, c.levels[i < race.stock ? 3 : 2], i < race.stock ? 'pop' : 'early', 0.7 + i * 0.05); // refused ones light up, then go out
  }
  c.text(32, 706, `${race.stock} succeed`, { size: 16, delay: 2.6 });
  c.text(415, 706, `${race.requests - race.stock} refused, out of stock`, { size: 16, fill: c.muted, anchor: 'end', delay: 2.6 });

  const total = String(tests.unit + tests.endToEnd);
  c.text(470, 676, total, { size: 44, bold: true, delay: 1 });
  c.text(470 + textWidth(total, 44) + 16, 676, 'backend tests', { bold: true, delay: 1 });
  c.text(470, 706, `${tests.unit} unit and integration, ${tests.endToEnd} end-to-end`, { size: 16, fill: c.muted, delay: 1.2 });

  c.text(896, 676, 'The architecture is tested too', { bold: true, delay: 1.5 });
  c.text(896, 706, 'Bypassing a contract fails a test.', { size: 16, fill: c.muted, delay: 1.7 });
  return c;
}

// Small stories on an 8 by 5 grid: [column, row, level, animation, step]. "early" squares light up and go out again.
const path = (row, animation, start) => [0, 1, 2, 3, 4].map((x) => [x, row, x < 2 ? 1 : 2, animation, start + x]);
const block = (left) => Array.from({ length: 15 }, (_, i) => [left + (i % 3), Math.floor(i / 3), i % 3 === 1 && i > 2 && i < 12 ? 1 : 2, 'pop', i % 3 + Math.floor(i / 3)]);
const SCENES = {
  // Two buyers, one item: the first gets it, the second is turned away.
  race: [...path(1, 'pop', 0), [4, 2, 2, 'pop', 5], [5, 2, 3, 'pop', 6], [6, 2, 3, 'pop', 7], [7, 2, 4, 'lit', 8], ...path(3, 'early', 1), [0, 3, 1, 'pop', 1]],
  // The same request twice: both arrive at one order.
  repeat: [...path(1, 'pop', 0), [4, 2, 2, 'pop', 5], [5, 2, 3, 'pop', 6], [6, 2, 3, 'pop', 7], [7, 2, 4, 'lit', 8], ...path(3, 'pop', 6), [7, 2, 4, 'lit', 13]],
  // Two modules: the contract is the only bridge, a shortcut does not last.
  border: [...block(0), ...block(5), [3, 2, 4, 'lit', 7], [4, 2, 4, 'lit', 8], [3, 4, 3, 'early', 9], [4, 4, 3, 'early', 10]],
};

function decisions({ decisions: list, missing }) {
  const c = new Card(1280, 154 + list.length * 214);
  c.heading('Design decisions');
  c.text(1248, 48, 'what each choice solves, and what it costs', { fill: c.muted, anchor: 'end' });
  list.forEach((d, i) => {
    const top = 84 + i * 214;
    const start = 0.2 + i * 0.5;
    for (let n = 0; n < 40; n++) c.square(32 + (n % 8) * 34, top + Math.floor(n / 8) * 34, 29, c.levels[0]);
    for (const [x, y, level, animation, step] of SCENES[d.scene]) c.square(32 + x * 34, top + y * 34, 29, c.levels[level], animation, start + step * 0.1);
    c.text(344, top + 18, d.title, { size: 20, bold: true, delay: start });
    let y = top + 50;
    for (const [label, text] of [['Problem', d.problem], ['Decision', d.decision], ['Cost', d.cost]]) {
      c.text(344, y, label, { fill: c.muted, delay: start + 0.2 });
      for (const line of wrap(text, 18, 796, 2)) {
        c.text(452, y, line, { delay: start + 0.2 });
        y += 26;
      }
      y += 4;
    }
  });
  const bottom = c.h - 30;
  c.text(32, bottom, 'Still missing', { bold: true, delay: 1.8 });
  let x = 204;
  missing.forEach((name, i) => {
    c.square(x, bottom - 17, 20, c.levels[0], 'pop', 1.9 + i * 0.15, ` stroke="${c.muted}" stroke-dasharray="4 3"`);
    c.text(x + 30, bottom, name, { fill: c.muted, delay: 1.9 + i * 0.15 });
    x += 30 + textWidth(name, 18) + 32;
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

// The year seen from above: weeks run to the right and away, the days of a week come towards you.
const WEEK = [21, -4.5];
const DAY = [10, 9.5];
const TALLEST = 105;

function streak(data) {
  const c = new Card(1280, 512);
  const { days } = data.calendar;
  const { longest, list } = streakFacts(data);
  c.heading('Last 12 months', data);
  c.text(32, 78, 'One block a day. The taller, the more contributions.', { size: 16, fill: c.muted });
  const offset = new Date(`${days[0].date}T00:00:00Z`).getUTCDay();
  const at = (week, weekday) => [32 + week * WEEK[0] + weekday * DAY[0], 400 + week * WEEK[1] + weekday * DAY[1]];
  const [w, d] = [WEEK, DAY].map((side) => side.map((n) => r(n * 0.86))); // the rest is the gap between days
  const top = (x, y) => `M${r(x)} ${r(y)}l${w} ${d} ${-w[0]} ${-w[1]}z`;
  const cells = days.map((entry, i) => ({ ...entry, i, week: Math.floor((i + offset) / 7), weekday: (i + offset) % 7 }));
  for (const { date, week, weekday } of cells) {
    c.body += `<path ${c.anim('pop', week * 0.018 + weekday * 0.02)} fill="${c.levels[0]}" d="${top(...at(week, weekday))}"/>`;
    if (date.endsWith('-01')) {
      const [x, y] = at(week, 7);
      c.text(x, y + 18, day(date, { day: undefined }), { size: 14, fill: c.muted, delay: week * 0.018 });
    }
  }
  const most = Math.max(...days.map(({ count }) => count));
  const blocks = cells.filter(({ count }) => count).sort((a, b) => b.week - a.week || a.weekday - b.weekday); // far to near, so near ones cover far ones
  for (const { i, count, level, week, weekday } of blocks) {
    const h = r(Math.max(4, (count / most) * TALLEST));
    const [x, ground] = at(week, weekday);
    const y = ground - h;
    c.body += `<g ${c.anim('grow', 0.4 + week * 0.02 + weekday * 0.02)}><path fill="${c.levels[level]}" d="M${r(x)} ${r(y)}l${w} ${d}v${h}l${-w[0]} ${-w[1]} ${-d[0]} ${-d[1]}z"/>`
      + `<path fill="${c.sides[level - 1]}" fill-opacity=".5" d="M${r(x + d[0])} ${r(y + d[1])}l${w}v${h}l${-w[0]} ${-w[1]}z"/>`
      + `<path fill="${c.sides[level - 1]}" d="M${r(x)} ${r(y)}l${d}v${h}l${-d[0]} ${-d[1]}z"/></g>`;
    if (longest && i >= longest.start && i <= longest.end) {
      const delay = 1.7 + (i - longest.start) * Math.min(0.1, 1.2 / (longest.end - longest.start + 1));
      c.body += `<path ${c.anim('lit', delay)} fill="${c.levels[4]}" stroke="${c.ink}" stroke-width="1.5" stroke-linejoin="round" d="${top(x, y)}"/>`;
    }
  }
  list.forEach(({ value, label, dates }, i) => {
    const x = [350, 648, 952][i];
    const delay = 0.4 + i * 0.4;
    c.text(x, 464, value, { size: 28, bold: true, delay });
    c.text(x + textWidth(value, 28) + 12, 464, label, { delay });
    c.text(x, 488, dates, { size: 16, fill: c.muted, delay });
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
    intro: [intro(config), config.intro],
    about: [about(config), `About me: ${config.about.map((a) => `${a.message} (${a.date})`).join('; ')}`],
    stack: [stack(config), `Stack: ${config.stack.map((s) => s.name).join(', ')}`],
    featured: [featured(config.featured), `${config.featured.name}: ${config.featured.summary}. `
      + `${Object.entries(config.featured.modules).map(([name, { about, calls }]) => `${name} (${about}) calls ${Object.keys(calls).join(', ') || 'no other module'}`).join('; ')}. SQLite: ${config.featured.database}. Workers ${config.featured.workers}. `
      + `${config.featured.race.requests} requests at once for ${config.featured.race.stock} items: ${config.featured.race.stock} succeed. `
      + `${config.featured.tests.unit + config.featured.tests.endToEnd} backend tests.`],
    decisions: [decisions(config.featured), `Design decisions. ${config.featured.decisions.map((d) => `${d.title}. Problem: ${d.problem} Decision: ${d.decision} Cost: ${d.cost}`).join(' ')} Still missing: ${config.featured.missing.join(', ')}.`],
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
    ...['header', 'intro', 'about', 'stack'].map((name) => row(img(name, '100%'))),
    row(`<a href="${esc(config.featured.url)}">${img('featured', '100%')}</a>`),
    row(img('decisions', '100%')),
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
