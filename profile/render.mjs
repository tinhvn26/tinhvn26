// Draws every card into profile/cards/ and writes README.md.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const here = (path) => new URL(path, import.meta.url);

const THEMES = {
  light: {
    card: '#FFF5EE', border: '#F3D5C5', ink: '#24100A', muted: '#80604F', on: '#1A0A05',
    levels: ['#F5E4DA', '#FFCBB0', '#FF9466', '#F4511E', '#C22A08'],
    sides: ['#FF9466', '#F4511E', '#C22A08', '#7F1804'], // of a 3D block with level 1 to 4
    photo: ['#C22A08', '#F4511E', '#FF9466', '#FFCBB0'], // dark parts of the photo to light parts
  },
  dark: {
    card: '#150B07', border: '#331E15', ink: '#FFF5EE', muted: '#AE9285', on: '#1A0A05',
    levels: ['#26140D', '#6A1A0C', '#B82E0E', '#F4511E', '#FF8A5C'],
    sides: ['#3A0F07', '#6A1A0C', '#A3260B', '#E0410F'],
    photo: ['#47120A', '#B82E0E', '#F4511E', '#FF8A5C', '#FFD0B8'],
  },
};

// Each SVG holds both palettes as CSS variables. A browser gives an SVG image the colour scheme of the page
// around it, so cards follow GitHub's own light/dark setting, also when it differs from the device.
const PALETTE = {
  ...Object.fromEntries(['card', 'border', 'ink', 'muted', 'on'].map((name) => [name, `var(--${name})`])),
  levels: [0, 1, 2, 3, 4].map((i) => `var(--l${i})`),
  sides: [0, 1, 2, 3].map((i) => `var(--s${i})`),
  photo: [0, 1, 2, 3, 4, 5, 6].map((i) => `var(--p${i})`),
};
const variables = ({ levels, sides, photo, ...rest }) => 'svg{' + [
  ...Object.entries(rest), ...levels.map((v, i) => [`l${i}`, v]), ...sides.map((v, i) => [`s${i}`, v]), ...ramp(photo, 7).map((v, i) => [`p${i}`, v]),
].map(([name, value]) => `--${name}:${value}`).join(';') + '}';

const BEAT = 14; // seconds: small effects such as the glitch come back this often while a card is standing
const LOOP = 5 * BEAT; // a card builds, stands for about a minute and clears; whole beats, so the effects never run on an empty card
const CSS = `${variables(THEMES.light)}@media (prefers-color-scheme:dark){${variables(THEMES.dark)}}
.pop,.flip,.lit,.grow,.lock,.wipe{transform-box:fill-box;transform-origin:center}
.grow{transform-origin:bottom}.wipe{transform-origin:left}
.early,.pulse,.scan,.run,.flow,.rise,.wave,.ghostA,.ghostB{opacity:0}
.wave rect{width:27px;height:27px}
@media (prefers-reduced-motion:no-preference){
.pop,.flip,.lit,.grow,.lock,.wipe,.fade,.early,.pulse,.scan,.run{animation:${LOOP}s ease-in-out infinite}.pulse,.scan,.run{animation-duration:${BEAT}s}
.flow{animation:flow 4s linear var(--at) infinite}.rise{animation:rise 8s linear var(--at) infinite}.wave{animation:wave 7s ease-in-out var(--at) infinite}
@keyframes wave{0%,46%,100%{opacity:0}23%{opacity:1}}
@keyframes flow{0%{opacity:1;stroke-dashoffset:360}100%{opacity:1;stroke-dashoffset:0}}
@keyframes rise{12%{opacity:.9}100%{opacity:0;transform:translate(24px,-150px)}}
${['A', 'B'].map((side, i) => glitch(side, i ? -1 : 1)).join('\n')}
}`;

// Twice per beat, for a third of a second: slices jump sideways and the name gets two shadows.
function glitch(side, way) {
  const jumps = (still, jump) => [34, 58].map((at) => `${at}%{${jump(14 * way)}}${at + 0.8}%{${jump(-8 * way)}}${at + 1.6}%{${jump(5 * way)}}${at + 2.4}%{${still}}`).join('');
  return `@keyframes slip${side}{0%,100%{transform:none}${jumps('transform:none', (x) => `transform:translateX(${x}px)`)}}`
    + `@keyframes ghost${side}{0%,100%{opacity:0}${jumps('opacity:0', (x) => `opacity:.8;transform:translate(${x}px,${way * 3}px)`)}}`
    + `.slip${side}{animation:slip${side} ${BEAT}s step-end infinite}.ghost${side}{animation:ghost${side} ${BEAT}s step-end infinite}`;
}

// How things appear: [percent of a beat after their start, style]. They leave with the same move played backwards,
// last in, first out, from 76% to 96% of the last beat. Starts are part of the keyframes, not an animation-delay: with
// delays the first squares would come back before the last ones have left.
const MOVES = {
  pop: [[0, 'opacity:0;transform:scale(0)'], [2.5, 'opacity:1;transform:scale(1.15)'], [4, 'opacity:1;transform:none']],
  flip: [[0, 'opacity:0;transform:scaleX(0)'], [4, 'opacity:1;transform:none']],
  wipe: [[0, 'opacity:0;transform:scaleX(0)'], [3, 'opacity:1;transform:none']],
  lock: [[0, 'opacity:0;transform:scale(1.3)'], [3, 'opacity:1;transform:none']],
  lit: [[0, 'opacity:0;transform:scale(0)'], [1.5, 'opacity:1;transform:scale(1.7)'], [4, 'opacity:1;transform:none']],
  grow: [[0, 'opacity:0;transform:scaleY(0)'], [3.5, 'opacity:1;transform:scaleY(1.12)'], [5, 'opacity:1;transform:none']],
  fade: [[0, 'opacity:0'], [4, 'opacity:1']],
  early: [[0, 'opacity:0'], [2.5, 'opacity:1'], [13, 'opacity:1'], [17, 'opacity:0']],
  pulse: [[0, 'opacity:0'], [0.5, 'opacity:1'], [2, 'opacity:0']],
  scan: [[24, 'opacity:0;transform:none'], [25, 'opacity:1'], [32, 'opacity:1'], [33, 'opacity:0;transform:translateY(356px)']],
  run: [[0, 'opacity:0;stroke-dashoffset:100'], [1, 'opacity:1'], [17, 'opacity:1'], [18, 'opacity:0;stroke-dashoffset:0']],
};
// Browsers redraw everything with an animated "opacity" on a layer of its own in every frame, which made the
// cards stutter. See-through paint looks the same and needs no layers.
const seeThrough = (css) => css.replace(/(?<![-\w])opacity:([\d.]+)/g, 'fill-opacity:$1;stroke-opacity:$1');
const leavesByItself = (kind) => MOVES[kind].at(-1)[1].startsWith('opacity:0'); // "early", "pulse", "scan" and "run"
function keyframes(kind, step, lastStep) {
  const part = ['pulse', 'scan', 'run'].includes(kind) ? 1 : BEAT / LOOP; // those three come back every beat
  const frames = MOVES[kind].map(([percent, style]) => [[(percent + (step * 2) / BEAT) * part], style]);
  const [first, end] = [frames[0], frames.at(-1)];
  first[0].unshift(0);
  if (leavesByItself(kind)) end[0].push(100);
  else {
    const leave = 100 - (10 + (14 * step) / (lastStep || 1)) * part;
    end[0].push(leave);
    first[0].push(leave + 6 * part, 100);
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
const plate = (x, y, w, h, cut) => `M${r(x)} ${r(y)}h${r(w - cut)}l${r(cut)} ${r(cut)}v${r(h - cut)}h${r(cut - w)}l${r(-cut)} ${r(-cut)}z`; // two corners cut off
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
  static made = 0;
  seed = ++Card.made; // every card gets its own circuit, the same one on every render
  #body = '';
  #squares = new Map();
  moves = new Set();
  solids = []; // boxes around text and blocks, the circuit goes around them
  chars = { 400: '', 700: '' };

  constructor(w, h) {
    Object.assign(this, { w, h, ...PALETTE });
  }

  anim(kind, delay = 0) {
    const step = Math.round(delay * 50); // 20ms steps keep the stylesheet small
    this.moves.add(`${kind} ${step}`);
    return `class="${kind} d${step}"`;
  }

  // Every animation costs time in every frame, so squares that move alike become one group with one animation.
  drawSquares() {
    for (const [move, squares] of this.#squares) this.#body += `<g ${move}>${squares}</g>`;
    this.#squares.clear();
  }

  get body() { // whatever comes next goes on top of the squares so far
    this.drawSquares();
    return this.#body;
  }

  set body(value) {
    this.#body = value;
  }

  square(x, y, size, fill, kind = 'pop', delay = Math.round((x / this.w) * 6) / 10, extra = '') {
    this.solids.push([x - 8, y - 8, x + size + 8, y + size + 8]);
    const move = this.anim(kind, Math.round(delay / 0.06) * 0.06);
    this.#squares.set(move, `${this.#squares.get(move) ?? ''}<rect x="${r(x)}" y="${r(y)}" width="${r(size)}" height="${r(size)}" fill="${fill}"${extra}/>`);
  }

  plate(x, y, w, h, fill, cut = 12) {
    this.solids.push([x - 8, y - 8, x + w + 8, y + h + 8]);
    this.body += `<path fill="${fill}" d="${plate(x, y, w, h, cut)}"/>`;
  }

  brackets(x, y, w, h, arm, delay) {
    this.body += `<path ${this.anim('lock', delay)} fill="none" stroke="${this.levels[3]}" stroke-width="4" d="M${x} ${y + arm}V${y}h${arm}M${x + w - arm} ${y}h${arm}v${arm}M${x + w} ${y + h - arm}v${arm}h${-arm}M${x + arm} ${y + h}h${-arm}v${-arm}"/>`;
  }

  chevrons(x, y, delay) { // three small arrows: this card opens a link
    for (let n = 0; n < 3; n++) for (const [dx, dy] of [[0, 0], [5, 5], [10, 10], [5, 15], [0, 20]])
      this.square(x + n * 14 + dx * 0.8, y + dy, 5, this.levels[2 + n], 'pop', delay + n * 0.15);
  }

  text(x, y, s, { size = 18, fill = this.ink, bold = false, anchor, delay = 0 } = {}) {
    this.chars[bold ? 700 : 400] += s;
    const left = x - textWidth(s, size) * ({ middle: 0.5, end: 1 }[anchor] ?? 0);
    this.solids.push([left - 10, y - size - 6, left + textWidth(s, size) + 10, y + size * 0.3 + 8]);
    this.body += `<text ${this.anim('fade', delay)} x="${r(x)}" y="${r(y)}" font-size="${size}" fill="${fill}"${bold ? ' font-weight="700"' : ''}${anchor ? ` text-anchor="${anchor}"` : ''}>${esc(s)}</text>`;
  }

  heading(number, s, data) {
    const w = 66 + textWidth(s, 20) + 36;
    this.body += `<g class="slipA"><g ${this.anim('wipe')}><path fill="${this.levels[3]}" d="M1 1H${r(w)}l-22 42H1z"/>`;
    this.text(20, 29, number, { size: 20, fill: this.on });
    this.text(58, 29, s, { size: 20, bold: true, fill: this.on });
    this.body += '</g></g>';
    for (let i = 0; i < 3; i++) this.body += `<path ${this.anim('pop', 0.15 + i * 0.06)} fill="${this.levels[2 - i]}" d="M${r(w + 6 + i * 16)} 1h9l-22 42h-9z"/>`;
    if (data?.sample) {
      this.body += `<rect ${this.anim('fade')} x="${this.w - 150}" y="8" width="112" height="28" fill="none" stroke="${this.muted}"/>`;
      this.text(this.w - 94, 27, 'Sample data', { size: 16, fill: this.muted, anchor: 'middle' });
    }
  }

  icon(name, x, y, size, fill = this.ink) {
    const found = simpleIcons['si' + name[0].toUpperCase() + name.slice(1)];
    const lines = LINE_ICONS[name] ?? LINE_ICONS.fallback;
    this.body += `<g transform="translate(${r(x)} ${r(y)}) scale(${r(size / 24)})">${found
      ? `<path fill="${fill}" d="${found.path}"/>`
      : `<path fill="none" stroke="${fill}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="${lines}"/>`}</g>`;
  }

  // A circuit board that never pauses, so a card is not blank while its content comes and goes: a grid, traces
  // from the edges with current running through them, and sparks. It keeps clear of the content.
  // Only the big cards move: with a dozen cards redrawing at once, the page drops to a third of its frame rate.
  backdrop() {
    const { w, h, levels } = this;
    const rnd = random(this.seed);
    const between = (low, high) => low + Math.floor(rnd() * (high - low + 1));
    const at = (seconds) => `style="--at:-${between(0, seconds * 10) / 10}s"`;
    const moves = w * h > 300000;
    const CELL = 32;
    const [cols, rows] = [Math.floor(w / CELL), Math.floor(h / CELL)];
    const taken = new Set();
    const clear = (x, y) => !this.solids.some(([left, top, right, bottom]) => x > left && x < right && y > top && y < bottom);
    const halfway = (a, b) => `${(a[0] + b[0]) / 2},${(a[1] + b[1]) / 2}`; // where two diagonals would cross
    const open = (from, to) => to[0] > 0 && to[1] > 0 && to[0] <= cols && to[1] < rows && !taken.has(`${to}`) && !taken.has(halfway(from, to))
      && [0, 0.25, 0.5, 0.75, 1].every((t) => clear((from[0] + (to[0] - from[0]) * t) * CELL, (from[1] + (to[1] - from[1]) * t) * CELL));
    let traces = '';
    let nodes = '';
    let moving = '';
    let left = Math.max(2, Math.round((w * h) / 40000));
    for (let attempt = 0; attempt < 400 && left; attempt++) {
      const [dx, dy] = [[1, 0], [-1, 0], [0, 1], [0, -1]][between(0, 3)];
      const from = [dx ? (dx > 0 ? 0 : w / CELL) : between(1, cols), dy ? (dy > 0 ? 0 : h / CELL) : between(1, rows - 1)];
      const points = [from];
      let side = 0; // -1 and 1 are the diagonals
      for (let steps = between(5, 18); steps; steps--) {
        const at = points.at(-1);
        const ahead = (turn) => [(dx < 0 ? Math.ceil(at[0]) : at[0]) + (dx || turn), (dy < 0 ? Math.ceil(at[1]) : at[1]) + (dy || turn)];
        if (rnd() < 0.35) side = side ? 0 : between(0, 1) * 2 - 1;
        const next = [side, 0, 1, -1].map(ahead).find((to) => open(at, to));
        if (!next) break;
        points.push(next);
      }
      if (points.length < 4) continue;
      points.forEach((p, i) => taken.add(`${p}`).add(halfway(p, points[i - 1] ?? p)));
      const d = points.map(([x, y], i) => `${i ? 'L' : 'M'}${r(x * CELL)} ${r(y * CELL)}`).join('');
      const [x, y] = points.at(-1);
      traces += d;
      nodes += `M${x * CELL - 5} ${y * CELL - 5}h10v10h-10z`;
      if (moves) moving += `<path class="flow" ${at(4)} d="${d}" fill="none" stroke="${levels[3]}" stroke-width="3" stroke-dasharray="28 332"/>`;
      left--;
    }
    left = moves ? Math.round((w * h) / 50000) : 0;
    for (let attempt = 0; attempt < 200 && left; attempt++) {
      const [x, y, size] = [between(20, w - 50), between(Math.round(h * 0.4), h - 12), between(4, 7)];
      if (![0, 1, 2, 3, 4, 5, 6].every((n) => clear(x + n * 4, y - n * 25))) continue;
      left--;
      moving += `<rect class="rise" ${at(8)} x="${x}" y="${y}" width="${size}" height="${size}" fill="${levels[between(2, 3)]}"/>`;
    }
    // Soft waves of light roll out of the glowing corner: every grid square brightens and fades, the further away the later.
    const waves = Array.from({ length: moves ? 28 : 0 }, () => '');
    const [bendX, bendY] = [rnd() * 6, rnd() * 6]; // so the waves are not perfect circles
    for (let y = 0; waves.length && y < h; y += CELL) for (let x = 0; x < w; x += CELL) {
      if (w - x + y < 58 || x + h - y < 58) continue; // the cut corners
      const [col, row] = [x / CELL, y / CELL];
      const late = Math.hypot(cols - col, rows - row) / 20 + Math.sin(row / 2.6 + bendX) * 0.09 + Math.sin(col / 4.3 + bendY) * 0.12 + rnd() * 0.05;
      // Not behind text and blocks: hardly visible there, and every square costs frame rate.
      if (this.solids.some(([left, top, right, bottom]) => x + CELL > left && x < right && y + CELL > top && y < bottom)) continue;
      const strength = ['1C', '2A', '3A', '4C'][between(0, 3)];
      waves[Math.floor((late - Math.floor(late)) * 28)] += `<rect x="${x + 3}" y="${y + 3}" fill="${THEMES.light.levels[3]}${strength}"/>`; // the same orange in both themes
    }
    const wave = waves.map((squares, i) => `<g class="wave" style="--at:${r(i / 4 - 7)}s">${squares}</g>`).join('');
    return `<defs><pattern id="grid" width="${CELL}" height="${CELL}" patternUnits="userSpaceOnUse"><path d="M${CELL} 0H0V${CELL}" fill="none" stroke="${levels[0]}" stroke-width="2"/></pattern>`
      + `<radialGradient id="glow" cx="1" cy="1" r="1"><stop offset="0" stop-color="${levels[3]}" stop-opacity=".22"/><stop offset=".7" stop-color="${levels[3]}" stop-opacity="0"/></radialGradient></defs>`
      + `<g class="back"><path fill="url(#grid)" d="${this.frame}"/><path fill="url(#glow)" d="${this.frame}"/>${wave}`
      + `<path fill="none" stroke="${levels[1]}" stroke-width="2" d="${traces}"/><path fill="${this.card}" stroke="${levels[1]}" stroke-width="2" d="${nodes}"/>${moving}</g>`;
  }

  async svg(label, gap = 0) { // gap: empty space below the card
    const { w, h } = this;
    const cut = r(Math.min(28, h * 0.2));
    const frame = (this.frame = plate(1, 1, w - 2, h - 2, cut));
    const backdrop = this.backdrop();
    this.body += `<path ${this.anim('fade')} fill="none" stroke="${this.levels[3]}" stroke-width="5" d="M${w - 1 - cut} 1l${cut} ${cut}M${1 + cut} ${h - 1}l${-cut} ${-cut}"/>`
      + `<path ${this.anim('run')} fill="none" stroke="${this.levels[4]}" stroke-width="4" pathLength="100" stroke-dasharray="8 92" d="${frame}"/>`;
    const fonts = await Promise.all([400, 700].filter((w) => this.chars[w]).map((w) => font(w, this.chars[w])));
    const moves = [...this.moves].map((m) => m.split(' ')).sort(([a, i], [b, j]) => a.localeCompare(b) || i - j);
    const lastStep = Math.max(...moves.filter(([kind]) => !leavesByItself(kind)).map(([, step]) => step));
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${this.w} ${this.h + gap}" width="${this.w}" height="${this.h + gap}" role="img" aria-label="${esc(label)}">`
      + `<style>${fonts.join('')}text{font-family:JB,ui-monospace,monospace}${seeThrough(`${CSS}\n@media (prefers-reduced-motion:no-preference){${moves.map((m) => keyframes(...m, lastStep)).join('')}}`)}</style>`
      + `<path fill="${this.card}" stroke="${this.border}" stroke-width="2" d="${frame}"/>${backdrop}${this.body}</svg>\n`;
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

// Every card is drawn twice: for computers, and for phones with "phone" set. Phone cards are 480 wide with bigger
// text and everything below each other, because GitHub shrinks a card to about 300 pixels there.
const PHONE = 480;

// Only the face, like a hologram, in slices that slip during a glitch.
function hologram(c, cells, left) {
  for (const [n, slice] of ['slipA', 'slipB', 'still'].entries()) {
    c.body += `<g class="${slice}">`;
    for (let i = 0; i < N * N; i++) {
      const [x, y] = [i % N, Math.floor(i / N)];
      if (cells[i] !== null && Math.floor(y / 5) % 3 === n) c.square(left + x * 9, 72 + y * 9, 7.6, c.photo[cells[i]], 'pop', (x + y) * 0.022);
    }
    c.body += '</g>';
  }
  c.brackets(left - 16, 60, 392, 384, 44, 0.3);
  c.body += `<rect ${c.anim('scan')} x="${left - 8}" y="76" width="376" height="4" fill="${c.levels[4]}"/>`;
}

function nameBoard(c, name, left, top, width, height, dot) {
  const { on, cols: nameCols } = pixelName(name);
  const cols = Math.max(nameCols + 4, 27);
  const pitch = width / cols;
  const rows = Math.floor(height / pitch);
  const nameX = Math.floor((cols - nameCols) / 2);
  const nameY = Math.floor((rows - 7) / 2);
  const size = r(pitch * 0.86);
  const rnd = random(26);
  let shape = '';
  const lit = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const at = [left + x * pitch, top + y * pitch, size];
    const delay = 0.2 + (x / cols) * 0.7 + y * 0.03;
    const start = Math.floor(rnd() * 5);
    c.square(at[0] + size / 2 - dot / 2, at[1] + size / 2 - dot / 2, dot, c.levels[rnd() > 0.85 ? 2 : 1], 'pop', delay);
    if (start > 1) c.square(...at, c.levels[start], 'early', delay);
    if (!on.has(`${x - nameX},${y - nameY}`)) continue;
    lit.push([...at, c.levels[rnd() > 0.7 ? 4 : 3], 'pop', 1.5 + ((x - nameX) / nameCols) * 1.1]);
    shape += `M${r(at[0])} ${r(at[1])}h${size}v${size}h${-size}z`;
  }
  c.body += `<path class="ghostA" fill="${c.levels[1]}" d="${shape}"/><path class="ghostB" fill="${c.levels[2]}" d="${shape}"/>`;
  lit.forEach((args) => c.square(...args));
}

function header(config, cells, phone) {
  const c = phone ? new Card(PHONE, 884) : new Card(1280, 480);
  c.heading('01', 'PROFILE');
  c.text(c.w - 44, 29, `@${config.username}`, { fill: c.muted, anchor: 'end' });
  hologram(c, cells, phone ? 60 : 56);
  nameBoard(c, config.name, ...(phone ? [20, 470, 440, 180, 4] : [476, 72, 772, 260, 6]));

  if (phone) wrap(config.role, 22, 440, 2).forEach((line, i) => c.text(20, 684 + i * 30, line, { size: 22, bold: true, delay: 1.6 }));
  else c.text(476, 370, fit(config.role, 24, 772), { size: 24, bold: true, delay: 1.6 });
  [['BASE', config.location, 456], ['GITHUB ID', String(config.githubId), 300]].forEach(([label, value, width], i) => {
    const [x, y, w] = phone ? [20, 736 + i * 68, 440] : [476 + i * 472, 390, width];
    c.body += `<g ${c.anim('wipe', 1.8 + i * 0.2)}>`;
    c.plate(x, y, w, 58, c.levels[0]);
    c.text(x + 16, y + 22, label, { size: phone ? 16 : 14, bold: true, fill: c.levels[4] });
    c.text(x + 16, y + 46, fit(value, 18, w - 28));
    c.body += '</g>';
  });
  return c;
}

const HALF = 392; // height of the two text cards that share a row

function intro(config, phone) {
  const [w, edge, size, gap, top] = phone ? [PHONE, 20, 22, 40, 92] : [630, 32, 25, 50, 112];
  const lines = wrap(config.intro, size, w - edge * 2, phone ? 9 : 5);
  const c = new Card(w, phone ? top + lines.length * gap : HALF);
  c.heading('02', '$ whoami');
  let typed = 0; // word by word, like someone typing
  let x = edge;
  lines.forEach((line, i) => {
    x = edge;
    for (const word of line.split(' ')) {
      c.text(x, top + i * gap, word, { size, delay: 0.3 + typed++ * 0.08 });
      x += textWidth(word + ' ', size);
    }
  });
  c.square(x, top - 20 + (lines.length - 1) * gap, 22, c.levels[3], 'lit', 0.3 + typed * 0.08);
  return c;
}

function about({ about: commits }, phone) {
  const c = phone ? new Card(PHONE, 0) : new Card(630, HALF);
  const [left, right, size, gap] = phone ? [20, 460, 19, 28] : [32, 598, 17, 24];
  const x = left + (phone ? 38 : 44);
  c.heading('03', '$ git log --graph');
  let y = 92;
  commits.forEach(({ message, date }, i) => {
    const delay = 0.3 + i * 0.45;
    const lines = wrap(message, size, right - x, phone ? 3 : 2);
    const next = y + 36 + lines.length * gap;
    c.square(left, y - 14, 18, c.levels[i ? 3 : 4], 'pop', delay);
    if (i < commits.length - 1) for (let dot = y + 11; dot < next - 18; dot += 10) c.square(left + 6, dot, 6, c.levels[2], 'pop', delay + (dot - y) * 0.006);
    c.text(x, y, createHash('sha1').update(message).digest('hex').slice(0, 7), { size, fill: c.levels[4], delay });
    if (!i) c.text(x + (phone ? 90 : 84), y, '(HEAD -> main)', { size, bold: true, fill: c.levels[4], delay });
    c.text(right, y, date, { size, fill: c.muted, anchor: 'end', delay });
    lines.forEach((line, n) => c.text(x, y + gap + 1 + n * gap, line, { size, delay }));
    y = next;
  });
  if (phone) c.h = y - 6;
  return c;
}

// One panel per kind of tool, every logo on a raised block.
function stack({ stack: groups }, phone) {
  const c = new Card(phone ? PHONE : 1280, 0);
  const [left, block, cut, size, high] = phone ? [20, 66, 12, 17, 118] : [32, 88, 16, 18, 150];
  c.heading('04', 'STACK');
  const rows = []; // on computers small groups share a row of up to 8 tools
  for (const { group, tools } of groups) {
    const panel = { group, tools, cols: phone && tools.length > 4 ? Math.ceil(tools.length / 2) : tools.length };
    const row = rows.at(-1);
    if (!phone && row && [...row, panel].reduce((sum, { cols }) => sum + cols, 0) <= 8) row.push(panel);
    else rows.push([panel]);
  }
  let y = phone ? 62 : 68;
  let shown = 0;
  for (const row of rows) {
    const cell = (c.w - 2 * left - 16 * (row.length - 1)) / row.reduce((sum, { cols }) => sum + cols, 0);
    const h = 54 + Math.max(...row.map(({ tools, cols }) => Math.ceil(tools.length / cols))) * high;
    let x = left;
    for (const { group, tools, cols } of row) {
      const w = cols * cell;
      const delay = (i) => 0.4 + (shown + i) * 0.12;
      c.body += `<g ${c.anim('wipe', delay(-1))}>`;
      c.plate(x, y, w, h, c.levels[0], cut);
      c.body += `<path fill="${c.levels[2]}" d="M${r(x)} ${y}h${r(w - cut)}l${cut} ${cut}v${42 - cut}h${r(-w)}z"/>`;
      c.text(x + 16, y + 28, group.toUpperCase(), { size: 20, bold: true });
      c.body += '</g>';
      tools.forEach((tool, i) => c.square(x + w - 14 - (tools.length - i) * 18, y + 15, 12, c.levels[4], 'pop', delay(i)));
      tools.forEach(({ name, icon }, i) => {
        const middle = x + ((i % cols) + 0.5) * cell;
        const [bx, by] = [middle - block / 2 - 4, y + 60 + Math.floor(i / cols) * high];
        c.body += `<g ${c.anim('flip', delay(i))}><path fill="${c.sides[2]}" d="${plate(bx, by, block + 8, block + 8, cut + 8)}"/><path fill="${c.levels[3]}" d="${plate(bx, by, block, block, cut)}"/>`;
        c.icon(icon, bx + block * 0.16, by + block * 0.16, block * 0.68, c.on);
        c.text(middle, by + block + 8 + size + 8, fit(name, size, cell - 6), { size, bold: true, anchor: 'middle' });
        c.body += '</g>';
      });
      shown += tools.length;
      x += w + 16;
    }
    y += h + 16;
  }
  c.h = y + 8;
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

// Calls without a label are the same for every module that has them, so they share one line.
function sharedCalls(modules) {
  const names = Object.keys(modules);
  const callers = names.filter((name) => Object.values(modules[name].calls).includes(''));
  return { callers, called: [...new Set(callers.flatMap((name) => Object.keys(modules[name].calls).filter((n) => !modules[name].calls[n])))] };
}

// One order travels through: the page, the API, then the calls Orders really makes, in that order.
function travel(c, paths, page) {
  let time = 4;
  for (const step of [page, 'Orders', 'Orders>Catalog', 'Orders>Inventory', 'Inventory>Catalog']) {
    for (const [x, y] of paths[step]) c.square(x - 6, y - 6, 12, c.levels[4], 'pulse', (time += 0.025));
    time += 0.35;
  }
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
    c.body += `<g ${c.anim('wipe', delay)}>`;
    c.plate(x, y, w, 44, c.levels[1], 14);
    c.text(x + 16, y + 28, name, { bold: true });
    c.text(x + w - 16, y + 28, about, { size: 15, anchor: 'end' });
    c.body += '</g>';
  };

  c.text(32, 100, 'Next.js', { fill: c.muted, delay: 0.1 });
  clients.forEach((name, i) => {
    const x = 640 + (i - (clients.length - 1) / 2) * 280;
    c.body += `<g ${c.anim('pop', 0.1 + i * 0.1)}>`;
    c.plate(x - 100, 74, 200, 40, c.levels[0]);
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
    c.body += `<g ${c.anim('pop', delay)}><path fill="${c.levels[2]}" d="M${x} 242h170l16 16v22h-186z"/>`
      + `<path fill="${c.levels[0]}" d="M${x} 280h186v88h-170l-16-16z"/>`;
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
  const { callers, called } = sharedCalls(modules);
  callers.forEach((name, i) => arrow(c, [[SHARED[name], 376], [SHARED[name], 490]], 1.6 + i * 0.05, { ...line, head: false }));
  const ends = called.map((name) => SHARED[name]);
  arrow(c, [[SHARED[callers[0]], 490], [Math.max(...ends), 490]], 1.7, { ...line, head: false });
  ends.forEach((x) => arrow(c, [[x, 490], [x, 376]], 2.1, line));
  c.text(620, 513, shared, { size: 15, fill: c.muted, anchor: 'middle', delay: 2.1 });

  bar(32, 536, 640, 'SQLite', database, 2.2);
  bar(692, 536, 556, 'Workers', workers, 2.3);
  travel(c, paths, clients[0]);
}

// The same diagram from top to bottom. A module calls the one below it, or a later one through the lane on the right.
function tower(c, { clients, api, modules, shared, database, workers }, top) {
  const names = Object.keys(modules);
  const paths = {};
  const bar = (y, name, about, delay) => {
    const lines = wrap(about, 18, 408, 3);
    const h = 42 + lines.length * 25;
    c.body += `<g ${c.anim('wipe', delay)}>`;
    c.plate(20, y, 440, h, c.levels[1], 14);
    c.text(36, y + 28, name, { size: 20, bold: true });
    lines.forEach((line, n) => c.text(36, y + 54 + n * 25, line));
    c.body += '</g>';
    return y + h;
  };

  c.text(20, top, 'Next.js', { fill: c.muted, delay: 0.1 });
  const width = (440 - (clients.length - 1) * 10) / clients.length;
  clients.forEach((name, i) => {
    const x = 20 + i * (width + 10);
    c.body += `<g ${c.anim('pop', 0.1 + i * 0.1)}>`;
    c.plate(x, top + 14, width, 44, c.levels[0]);
    c.text(x + width / 2, top + 42, fit(name, 18, width), { bold: true, anchor: 'middle' });
    c.body += '</g>';
    paths[name] = arrow(c, [[x + width / 2, top + 66], [x + width / 2, top + 92]], 0.3 + i * 0.1);
  });
  const frame = bar(top + 100, 'NestJS API', api, 0.5) + 42;

  const { callers, called } = sharedCalls(modules);
  const ys = {};
  let y = frame + 18;
  names.forEach((name, i) => {
    if (i) y += 76 + (modules[names[i - 1]].calls[name] ? 50 : 16) + (name === called[0] ? 54 : 0);
    ys[name] = y;
  });
  const bottom = y + 76 + 18;
  c.solids.push([10, frame - 10, 470, bottom + 10]);
  c.body += `<path ${c.anim('fade', 0.6)} fill="none" stroke="${c.levels[1]}" stroke-width="2" d="${plate(20, frame, 440, bottom - frame, 14)}"/>`;
  paths.Orders = arrow(c, [[240, frame - 34], [240, frame - 8]], 0.7);

  names.forEach((name, i) => {
    const [at, delay] = [ys[name], 0.8 + i * 0.1];
    c.body += `<g ${c.anim('pop', delay)}><path fill="${c.levels[2]}" d="M64 ${at}h326l14 14v24h-340z"/><path fill="${c.levels[0]}" d="M64 ${at + 38}h340v38h-326l-14-14z"/>`;
    c.text(78, at + 26, name, { size: 20, bold: true });
    c.square(268, at + 14, 12, c.levels[4]);
    c.text(286, at + 25, 'own tables', { size: 17 });
    c.text(78, at + 63, fit(modules[name].about, 18, 316));
    c.body += '</g>';
    for (const [next, label] of Object.entries(modules[name].calls)) {
      if (!label) continue;
      const below = next === names[i + 1];
      const [start, end] = [at + 76, ys[next]];
      paths[`${name}>${next}`] = arrow(c, below ? [[110, start + 8], [110, end - 8]] : [[412, at + 56], [434, at + 56], [434, end + 38], [412, end + 38]], 1.4 + i * 0.1);
      c.text(below ? 134 : 420, start + 31, label, { anchor: below ? undefined : 'end', delay: 1.6 + i * 0.1 });
    }
  });

  const line = { fill: c.muted, pitch: 15 };
  callers.forEach((name, i) => arrow(c, [[55, ys[name] + 38], [40, ys[name] + 38]], 1.6 + i * 0.05, { ...line, head: false }));
  arrow(c, [[40, ys[callers[0]] + 38], [40, ys[called.at(-1)] + 38]], 1.7, { ...line, head: false });
  called.forEach((name) => arrow(c, [[40, ys[name] + 38], [58, ys[name] + 38]], 2.1, line));
  wrap(shared, 18, 330, 2).forEach((text, n) => c.text(64, ys[called[0]] - 40 + n * 24, text, { fill: c.muted, delay: 2.1 }));

  const end = bar(bar(bottom + 14, 'SQLite', database, 2.2) + 12, 'Workers', workers, 2.3);
  travel(c, paths, clients[0]);
  return end;
}

function race(c, { requests, stock }, left, y, width, size) {
  c.text(left, y, `${requests} requests at once, ${stock} items left`, { size, bold: true, delay: 0.5 });
  const pitch = width / requests;
  for (let i = 0; i < requests; i++) c.square(left + i * pitch + pitch / 2 - 6, y + 14 + pitch / 2 - 6, 6, c.levels[1]);
  c.drawSquares();
  for (let i = 0; i < requests; i++) {
    c.square(left + i * pitch, y + 14, pitch - 5, c.levels[i < stock ? 3 : 2], i < stock ? 'pop' : 'early', 0.7 + i * 0.05); // refused ones light up, then go out
  }
  const under = Math.round(y + 34 + pitch);
  c.text(left, under, `${stock} succeed`, { size: size - 2, delay: 2.6 });
  c.text(left + width - 5, under, `${requests - stock} refused, out of stock`, { size: size - 2, fill: c.muted, anchor: 'end', delay: 2.6 });
}

function featured(card, phone) {
  const { name, summary, tests } = card;
  const total = String(tests.unit + tests.endToEnd);
  const c = new Card(phone ? PHONE : 1280, 736);
  c.heading('05', name.toUpperCase());
  if (phone) {
    const lines = wrap(summary, 18, 440, 3);
    lines.forEach((line, i) => c.text(20, 76 + i * 25, line, { fill: c.muted }));
    let y = tower(c, card, 92 + lines.length * 25) + 44;
    race(c, card.race, 20, y, 445, 20);
    y += 142;
    c.text(20, y, total, { size: 44, bold: true, fill: c.levels[3], delay: 1 });
    c.text(20 + textWidth(total, 44) + 16, y, 'backend tests', { size: 20, bold: true, delay: 1 });
    c.text(20, y + 32, `${tests.unit} unit and integration`, { fill: c.muted, delay: 1.2 });
    c.text(20, y + 57, `${tests.endToEnd} end-to-end`, { fill: c.muted, delay: 1.2 });
    c.text(20, y + 106, 'The architecture is tested too', { size: 20, bold: true, delay: 1.5 });
    c.text(20, y + 134, 'Bypassing a contract fails a test.', { fill: c.muted, delay: 1.7 });
    c.h = Math.ceil(y + 166);
    return c;
  }
  c.text(1236, 29, summary, { fill: c.muted, anchor: 'end' });
  architecture(c, card);
  race(c, card.race, 32, 640, 388, 18);

  c.text(470, 676, total, { size: 44, bold: true, fill: c.levels[3], delay: 1 });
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

function decisions({ decisions: list, missing }, phone) {
  const parts = [['PROBLEM', 'problem'], ['DECISION', 'decision'], ['COST', 'cost']];
  const [size, gap] = phone ? [19, 28] : [17, 24];
  const w = phone ? 440 : (1216 - (list.length - 1) * 32) / list.length;
  const pitch = w / 8;
  const texts = list.map((d) => parts.map(([, key]) => wrap(d[key], size, w, phone ? 9 : 6)));
  const heights = texts.map((story) => parts.map((_, p) => Math.max(...(phone ? [story] : texts).map((t) => t[p].length)) * gap + 40)); // the same parts line up across the columns
  const c = new Card(phone ? PHONE : 1280, 0);
  c.heading('06', 'DESIGN DECISIONS');
  const summary = 'what each choice solves, and what it costs';
  if (phone) wrap(summary, 18, 440, 2).forEach((line, i) => c.text(20, 76 + i * 25, line, { fill: c.muted }));
  else c.text(1236, 29, summary, { fill: c.muted, anchor: 'end' });
  let top = phone ? 128 : 76;
  let y;
  list.forEach((d, i) => {
    const left = phone ? 20 : 32 + i * (w + 32);
    const start = 0.2 + i * 0.5;
    const cell = (x, y, level, animation, delay) => c.square(left + x * pitch, top + y * pitch, pitch - 6, c.levels[level], animation, delay);
    for (let n = 0; n < 40; n++) cell(n % 8, Math.floor(n / 8), 0, 'pop', start + (n % 8) * 0.03);
    c.drawSquares();
    for (const [x, y, level, animation, step] of SCENES[d.scene]) cell(x, y, level, animation, start + step * 0.1);
    const words = top + pitch * 5 + 28;
    const title = wrap(d.title, phone ? 22 : 20, w, 2);
    title.forEach((line, n) => c.text(left, words + n * (phone ? 29 : 27), line, { size: phone ? 22 : 20, bold: true, delay: start }));
    y = words + (phone ? 10 + title.length * 29 : 66);
    parts.forEach(([label], p) => {
      c.text(left, y, label, { size: phone ? 17 : 14, bold: true, fill: c.levels[4], delay: start + 0.2 + p * 0.1 });
      texts[i][p].forEach((line, n) => c.text(left, y + gap + n * gap, line, { size, delay: start + 0.2 + p * 0.1 }));
      y += heights[i][p];
    });
    if (phone) top = y + 14;
  });
  c.h = Math.ceil(y + (phone ? 114 : 40));
  const bottom = c.h - (phone ? 66 : 28);
  if (phone) c.text(20, bottom - 34, 'STILL MISSING', { size: 17, bold: true, fill: c.levels[4], delay: 1.8 });
  else c.text(48, bottom, 'STILL MISSING', { size: 16, bold: true, fill: c.levels[4], delay: 1.8 });
  let x = 204;
  missing.forEach((name, i) => {
    const [left, line] = phone ? [20 + (i % 2) * 226, bottom + Math.floor(i / 2) * 34] : [x, bottom];
    c.square(left, line - 17, 20, 'none', 'pop', 1.9 + i * 0.15, ` stroke="${c.muted}" stroke-width="2" stroke-dasharray="4 3"`);
    c.text(left + 30, line, name, { fill: c.muted, delay: 1.9 + i * 0.15 });
    x += 30 + textWidth(name, 18) + 32;
  });
  return c;
}

const statList = (d) => [['commits', d.commits], ['PRs', d.pullRequests], ['issues', d.issues], ['stars', d.stars], ['repos', d.repos]];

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

// The year from above, corner to corner: weeks run down to the right, the days of a week down to the left.
// On phones it is cut into two halves, one below the other.
const GROUND = {
  wide: { a: 19.6, left: 172, tallest: 118, perRow: 54 },
  phone: { a: 12.9, left: 110, tallest: 84, perRow: 27 },
};

function year(data, phone) {
  const c = new Card(phone ? PHONE : 1280, 0);
  const { a, left, tallest, perRow } = phone ? GROUND.phone : GROUND.wide;
  const { days } = data.calendar;
  const { longest, list } = streakFacts(data);
  c.heading('07', 'LAST 12 MONTHS', data);
  const about = 'One block a day. The taller, the more contributions.';
  if (phone) wrap(about, 18, 440, 2).forEach((line, i) => c.text(20, 76 + i * 25, line, { fill: c.muted }));
  else c.text(350, 28, about, { size: 16, fill: c.muted });

  const offset = new Date(`${days[0].date}T00:00:00Z`).getUTCDay();
  const most = Math.max(...days.map(({ count }) => count));
  const cells = days.map(({ date, count, level }, i) => {
    const [week, weekday] = [Math.floor((i + offset) / 7), (i + offset) % 7];
    const half = Math.floor(week / perRow);
    const h = count && r(Math.max(6, Math.sqrt(count / most) * tallest)); // a square root, so quiet days still show next to a very busy one
    return { i, date, count, level, week, weekday, half, h, x: left + (week % perRow - weekday) * a, y: 128 + half * 230 + (week % perRow + weekday) * a / 2 };
  });
  const peak = cells.findLast(({ count }) => count && count === most);
  const label = peak && `PEAK ${most} · ${day(peak.date)}`;
  const room = phone || !peak ? 0 : textWidth(label, 17) / 2;
  const labelX = peak && Math.max(24 + room, Math.min(peak.x, c.w - 24 - room));
  const roof = Math.min(...cells.filter(({ x, h }) => h && Math.abs(x - labelX) < room + a).map(({ y, h }) => y - h)); // the label stays above the days next to the peak
  // Tall days near the start of the year, or below the radar, need more room above them: then the year moves down.
  const above = (right) => (phone ? 114 : right > 890 ? 384 : 50);
  const down = Math.ceil(Math.max(0, ...cells.filter(({ h }) => h).map(({ x, y, h }) => above(x + a) - y + h), room && above(labelX + room) - roof + 58));
  for (const cell of cells) cell.y += down;

  const [ta, tb] = [r(a * 0.9), r(a * 0.45)]; // the rest is the gap between days
  const top = (x, y) => `M${r(x)} ${r(y)}l${ta} ${tb} ${-ta} ${tb} ${-ta} ${-tb}z`;
  const floor = new Map(); // days that appear together are one shape, which is much cheaper to draw
  for (const { date, week, weekday, x, y, h } of cells) {
    c.solids.push([x - a - 8, y - h - 14, x + a + 8, y + a + 8]);
    const move = c.anim('fade', Math.round(week * 0.3 + weekday / 3) * 0.06);
    floor.set(move, (floor.get(move) ?? '') + top(x, y));
    if (date.endsWith('-01')) c.text(Math.max(14, x - (7 - weekday) * a - 14), y + (7 - weekday) * a / 2 + 28, day(date, { day: undefined }), { size: phone ? 17 : 15, fill: c.muted, delay: week * 0.018 });
  }
  for (const [move, d] of floor) c.body += `<path ${move} fill="${c.levels[0]}" d="${d}"/>`;
  for (const { i, level, week, weekday, h, x, y: ground } of cells.filter((cell) => cell.h).sort((p, q) => p.half - q.half || p.week + p.weekday - q.week - q.weekday)) { // far to near, so near ones cover far ones
    const y = ground - h;
    c.body += `<g ${c.anim('grow', 0.4 + week * 0.02 + weekday * 0.02)}><path fill="${c.levels[level]}" d="M${r(x)} ${r(y)}l${ta} ${tb}v${h}l${-ta} ${tb} ${-ta} ${-tb}v${-h}z"/>`
      + `<path fill="${c.sides[level - 1]}" d="M${r(x - ta)} ${r(y + tb)}l${ta} ${tb}v${h}l${-ta} ${-tb}z"/>`
      + `<path fill="${c.sides[level - 1]}" fill-opacity=".5" d="M${r(x)} ${r(y + 2 * tb)}l${ta} ${-tb}v${h}l${-ta} ${tb}z"/></g>`;
    if (longest && i >= longest.start && i <= longest.end) {
      const delay = 1.7 + (i - longest.start) * Math.min(0.1, 1.2 / (longest.end - longest.start + 1));
      c.body += `<path ${c.anim('lit', delay)} fill="${c.levels[4]}" stroke="${c.ink}" stroke-width="1.5" stroke-linejoin="round" d="${top(x, y)}"/>`;
    }
  }
  if (room) {
    for (let y = peak.y - tallest - 14; y > down + roof - 36; y -= 8) c.square(peak.x - 2, y, 4, c.levels[4], 'pop', 2.4);
    c.text(labelX, down + roof - 42, label, { size: 17, bold: true, fill: c.levels[4], anchor: 'middle', delay: 2.4 });
  }

  // No room for the label between the two halves on phones, so the peak joins the list there.
  const facts = phone && peak ? [...list, { value: most.toLocaleString('en-US'), label: 'on the best day', dates: day(peak.date) }] : list;
  facts.forEach(({ value, label, dates }, i) => {
    const [x, y, size] = phone ? [20, down + 590 + i * 64, 28] : [[32, 400, 720][i], down + 772, 32];
    const delay = 0.4 + i * 0.4;
    c.text(x, y, value, { size, bold: true, fill: i ? c.ink : c.levels[4], delay });
    c.text(x + textWidth(value, size) + 12, y, label, { size: phone ? 20 : 18, delay });
    c.text(x, y + (phone ? 24 : 26), dates, { size: phone ? 18 : 16, fill: c.muted, delay });
  });
  if (phone) {
    const y = down + 590 + facts.length * 64;
    radar(c, data, 240, y + 170);
    languageRing(c, data, 118, y + 440, 15, [240, 460]);
    c.h = y + 564;
  } else {
    radar(c, data, 1040, 238);
    languageRing(c, data, 166, down + 586, 18.5, [330, 524]);
    c.h = down + 826;
  }
  return c;
}

// Every ring is ten times the one inside it.
function radar(c, data, middleX, middleY) {
  const R = 124;
  const list = statList(data);
  const rings = Math.max(4, Math.ceil(Math.log10(Math.max(1, ...list.map(([, n]) => n)))) + 1);
  const point = (i, part) => {
    const angle = (i / list.length) * 2 * Math.PI;
    return [r(middleX + Math.sin(angle) * R * part), r(middleY - Math.cos(angle) * R * part)];
  };
  const shape = (part) => `M${list.map((_, i) => point(i, part(i)).join(' ')).join('L')}z`;
  const reach = (i) => (list[i][1] ? (Math.log10(list[i][1]) + 1) / rings : 0);
  c.solids.push([middleX - R - 20, middleY - R - 20, middleX + R + 20, middleY + R]);
  for (let ring = 1; ring <= rings; ring++) c.body += `<path ${c.anim('lock', 0.3 + ring * 0.12)} fill="none" stroke="${c.levels[ring === rings ? 2 : 1]}" stroke-width="2" stroke-dasharray="${ring === rings ? 6 : 4} 6" d="${shape(() => ring / rings)}"/>`;
  c.body += `<path ${c.anim('fade', 0.4)} fill="none" stroke="${c.levels[1]}" stroke-width="2" d="${list.map((_, i) => `M${middleX} ${middleY}L${point(i, 1).join(' ')}`).join('')}"/>`;
  c.body += `<g ${c.anim('pop', 1.2)}><path fill="${c.levels[3]}" fill-opacity=".38" d="${shape(reach)}"/><path fill="none" stroke="${c.levels[3]}" stroke-width="4" stroke-linejoin="round" d="${shape(reach)}"/></g>`;
  list.forEach(([label, n], i) => {
    const [x, y] = point(i, reach(i));
    const [edgeX, edgeY] = point(i, 1);
    const delay = 0.6 + i * 0.12;
    c.square(x - 6, y - 6, 12, c.levels[4], 'pop', 1.5 + i * 0.1);
    const [textX, textY, anchor] = i ? [edgeX + (edgeX > middleX ? 16 : -16), edgeY + (edgeY > middleY ? 14 : -4), edgeX > middleX ? undefined : 'end'] : [middleX, edgeY - 34, 'middle'];
    c.text(textX, textY, n.toLocaleString('en-US'), { size: 24, bold: true, anchor, delay });
    c.text(textX, textY + 21, label, { size: 17, fill: c.muted, anchor, delay });
  });
  c.text(middleX, middleY + R, 'log scale', { size: 16, fill: c.muted, anchor: 'middle' });
}

// 100 squares, one per percent, clockwise from the top.
function languageRing(c, data, middleX, middleY, pitch, [left, right]) {
  const groups = languageSquares(data.languages);
  const colors = groups.flatMap((g) => Array(g.squares).fill(g.color ?? c.muted));
  const outline = ` stroke="${c.muted}" stroke-opacity=".45"`; // keeps very dark language colours visible
  const spots = [];
  for (let y = -6; y <= 6; y++) for (let x = -6; x <= 6; x++) if (x * x + y * y >= 13 && x * x + y * y <= 41) spots.push([x, y]); // exactly 100
  const turn = ([x, y]) => (Math.atan2(x, -y) + 2 * Math.PI) % (2 * Math.PI);
  spots.sort((p, q) => turn(p) - turn(q) || Math.hypot(...p) - Math.hypot(...q))
    .forEach(([x, y], i) => c.square(middleX + (x - 0.43) * pitch, middleY + (y - 0.43) * pitch, pitch * 0.86, colors[i] ?? c.levels[0], 'pop', 0.3 + i * 0.02, outline));
  groups.forEach((g, i) => {
    const y = middleY + 6 + (i - (groups.length - 1) / 2) * 31;
    const delay = 0.3 + i * 0.2;
    c.square(left, y - 14, 16, g.color ?? c.muted, 'pop', delay, outline);
    c.text(left + 26, y, fit(g.name, 18, right - left - 80), { delay });
    c.text(right, y, `${g.squares}%`, { fill: c.muted, anchor: 'end', delay });
  });
}

function projectsHeading(phone) {
  const c = new Card(phone ? PHONE : 1280, 45);
  const rnd = random(4);
  c.heading('08', 'PROJECTS');
  for (let i = 0; i < Math.floor((c.w - 310) / 25.4); i++) c.body += `<path ${c.anim('pop', 0.3 + i * 0.03)} fill="${c.levels[Math.floor(rnd() * 5)]}" d="M${276 + i * 25.4} 11h14l-12 23h-14z"/>`;
  return c;
}

function project(p, phone) {
  const lines = phone ? wrap(p.description, 19, 440, 4) : wrap(p.description, 18, 460, 3);
  const c = phone ? new Card(PHONE, 206 + lines.length * 28) : new Card(630, 232);
  const edge = phone ? 20 : 32;
  c.body += `<path ${c.anim('wipe')} fill="${c.levels[3]}" d="M1 1h${r(textWidth(p.name, 24) + 44)}l-10 9H1z"/>`;
  c.text(edge, 58, fit(p.name, 24, phone ? 330 : 470), { size: 24, bold: true });
  // A small mirrored pattern made from the repo name, like GitHub's default avatars.
  const hash = createHash('sha1').update(p.name).digest();
  for (let i = 0; i < 25; i++) {
    const x = i % 5;
    const y = Math.floor(i / 5);
    const byte = hash[y * 3 + Math.min(x, 4 - x)];
    c.square(c.w - 104 + x * 13, 42 + y * 13, 11, c.levels[byte % 2 ? 2 + (byte % 3) : 0], 'pop', 0.2 + (x + y) * 0.12);
  }
  c.brackets(c.w - 116, 30, 87, 87, 16, 1);
  lines.forEach((line, i) => c.text(edge, phone ? 148 + i * 28 : 96 + i * 27, line, { size: phone ? 19 : 18, fill: c.muted, delay: 0.3 + i * 0.15 }));
  const [languageY, tagY, tagSize] = phone ? [105, c.h - 54, 17] : [197, 177, 15];
  c.square(edge, languageY - 13, 14, p.languageColor, 'pop', 0.8, ` stroke="${c.muted}" stroke-opacity=".45"`);
  c.text(edge + 22, languageY, p.language, { size: phone ? 19 : 17, delay: 0.8 });
  let x = phone ? edge : 54 + textWidth(p.language, 17) + 20;
  p.tags.forEach((tag, i) => {
    const w = textWidth(tag, tagSize) + 24;
    if (x + w > c.w - 86) return console.warn(`No room for tag "${tag}" on ${p.name}`);
    c.body += `<g ${c.anim('pop', 1 + i * 0.15)}>`;
    c.plate(x, tagY, w, tagSize + 13, c.levels[0], 8);
    c.text(x + w / 2, tagY + tagSize + 4, tag, { size: tagSize, anchor: 'middle' });
    c.body += '</g>';
    x += w + 8;
  });
  c.chevrons(c.w - 74, tagY + 2, 1.4);
  return c;
}

function link(l, phone) {
  if (phone) { // three in a row, so the name goes under the icon
    const c = new Card(154, 116);
    c.body += `<g ${c.anim('wipe', 0.1)}><path fill="${c.levels[3]}" d="M1 1h128.8l23.2 23.2V60L1 72z"/>`;
    c.icon(l.icon, 59, 15, 36, c.on);
    c.body += '</g>';
    c.text(77, 99, fit(l.label, 19, 140), { size: 19, bold: true, anchor: 'middle', delay: 0.4 });
    return c;
  }
  const c = new Card(410, 84);
  c.body += `<g ${c.anim('wipe', 0.1)}><path fill="${c.levels[3]}" d="M1 1h94l-30 82H17.8L1 66.2z"/>`;
  c.icon(l.icon, 22, 25, 34, c.on);
  c.body += '</g>';
  c.text(112, 50, l.label, { size: 22, bold: true, delay: 0.4 });
  c.chevrons(336, 30, 0.6);
  return c;
}

function footer(phone) {
  const c = new Card(phone ? PHONE : 1280, 144);
  const [left, squares] = phone ? [22, 18] : [32, 50];
  c.heading('09', '$ git push origin main');
  for (let i = 0; i < squares; i++) c.square(left + 7 + i * 24.4, 77, 6, c.levels[1]);
  c.drawSquares();
  for (let i = 0; i < squares; i++) c.square(left + i * 24.4, 70, 20, c.levels[1 + Math.floor(i / (squares / 4))], 'pop', 0.4 + i * 0.04);
  c.text(left + 12, 122, 'Everything up-to-date', { size: 20, fill: c.muted, delay: 2.5 });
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
    header: [header, [config, cells], `${config.name}, ${config.role}, ${config.location}`],
    intro: [intro, [config], config.intro],
    about: [about, [config], `About me: ${config.about.map((a) => `${a.message} (${a.date})`).join('; ')}`],
    stack: [stack, [config], `Stack. ${config.stack.map(({ group, tools }) => `${group}: ${tools.map((t) => t.name).join(', ')}`).join('. ')}`],
    featured: [featured, [config.featured], `${config.featured.name}: ${config.featured.summary}. `
      + `${Object.entries(config.featured.modules).map(([name, { about, calls }]) => `${name} (${about}) calls ${Object.keys(calls).join(', ') || 'no other module'}`).join('; ')}. SQLite: ${config.featured.database}. Workers ${config.featured.workers}. `
      + `${config.featured.race.requests} requests at once for ${config.featured.race.stock} items: ${config.featured.race.stock} succeed. `
      + `${config.featured.tests.unit + config.featured.tests.endToEnd} backend tests.`],
    decisions: [decisions, [config.featured], `Design decisions. ${config.featured.decisions.map((d) => `${d.title}. Problem: ${d.problem} Decision: ${d.decision} Cost: ${d.cost}`).join(' ')} Still missing: ${config.featured.missing.join(', ')}.`],
    year: [year, [data], `Last 12 months${note}: ${streakFacts(data).list.map((f) => `${f.value} ${f.label} (${f.dates})`).join(', ')}. `
      + `In total: ${statList(data).map(([l, n]) => `${n} ${l}`).join(', ')}. Languages: ${languageSquares(data.languages).map((g) => `${g.name} ${g.squares}%`).join(', ')}`],
    projects: [projectsHeading, [], 'Projects'],
    ...Object.fromEntries(config.projects.map((p, i) => [fileName('project', p, i), [project, [p], `${p.name}: ${p.description} ${p.language}. ${p.tags.join(', ')}`]])),
    ...Object.fromEntries(config.links.map((l, i) => [fileName('link', l, i), [link, [l], l.label]])),
    footer: [footer, [], 'git push origin main: Everything up-to-date'],
  };

  await rm(here('cards/'), { recursive: true, force: true }); // drops cards that left the config
  await mkdir(here('cards/'), { recursive: true });
  // On phones the second card of a pair comes right below the first one.
  const firstOfPair = ['intro', ...config.projects.map((p, i) => fileName('project', p, i)).filter((_, i) => i % 2 === 0)];
  for (const phone of [false, true]) await Promise.all(Object.entries(cards).map(async ([name, [draw, args, label]]) =>
    writeFile(here(`cards/${phone ? 'phone-' : ''}${name}.svg`), await draw(...args, phone).svg(label, phone && firstOfPair.includes(name) ? 26 : 0))));

  // Below 1012 pixels GitHub's README is at most as wide as a phone card likes. Only the three link buttons stay in one row.
  const img = (name, width) => `<picture><source media="(max-width: 1011px)" srcset="profile/cards/phone-${name}.svg" width="${width === '32%' ? width : '100%'}">`
    + `<img src="profile/cards/${name}.svg" width="${width}" alt="${esc(cards[name][2])}"></picture>`;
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
    row(img('header', '100%')),
    row(img('intro', '49%'), img('about', '49%')),
    row(img('stack', '100%')),
    row(`<a href="${esc(config.featured.url)}">${img('featured', '100%')}</a>`),
    row(img('decisions', '100%')),
    row(img('year', '100%')),
    row(img('projects', '100%')),
    ...rows(linked(config.projects, 'project', '49%'), 2),
    ...rows(linked(config.links, 'link', '32%'), 3),
    row(img('footer', '100%')),
  ].join('\n\n') + '\n');
  console.log(`Wrote ${Object.keys(cards).length} cards, each for computers and phones, and README.md.`);
}

if (import.meta.main) await main();
