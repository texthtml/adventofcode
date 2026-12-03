// Advent of Code 2026 workbench: tiny HTTP API + static UI.
// No dependencies, Node >= 18.
//
// Layout of an exercise:
//   days/NN/solution.pl          the Prolog code (part1/2, part2/2)
//   days/NN/inputs/<name>.txt    inputs ("example", "input", anything else)
//   days/NN/day.json             { title, expected: { <name>: { part1, part2 } } }

'use strict';

const http = require('node:http');
const fs = require('node:fs/promises');
const fss = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const DAYS = path.join(ROOT, 'days');
const PUBLIC = path.join(ROOT, 'public');
const TEMPLATES = path.join(ROOT, 'templates');
const RUNNERS = path.join(__dirname, 'runners');
const BUILD_DIR = path.join(os.tmpdir(), 'aoc-build');
const PORT = Number(process.env.PORT || 8080);

// Solution languages: days/NN/solution.<ext>, templates/solution.<ext>,
// server/runners/run.<…>. `comment` is the line comment, `head` matches the
// definition of part N ({N}), also when commented out as in the templates
// (used to put the puzzle question above it). Also sent to the UI.
const LANGS = [
  { id: 'prolog', name: 'Prolog', ext: 'pl', monaco: 'prolog', comment: '%',
    head: '^\\s*(%\\s*)?part{N}\\(\\s*[A-Z_]' },
  { id: 'rust', name: 'Rust', ext: 'rs', monaco: 'rust', comment: '//',
    head: '^\\s*(//\\s*)?(pub\\s+)?fn\\s+part{N}\\b' },
  { id: 'javascript', name: 'JavaScript', ext: 'js', monaco: 'javascript', comment: '//',
    head: '^\\s*(//\\s*)?(export\\s+)?((async\\s+)?function\\s*\\*?\\s*|(const|let|var)\\s+)part{N}\\b' },
  { id: 'php', name: 'PHP', ext: 'php', monaco: 'php', comment: '//',
    head: '^\\s*(//\\s*)?function\\s+part{N}\\b' },
  { id: 'lua', name: 'Lua', ext: 'lua', monaco: 'lua', comment: '--',
    head: '^\\s*(--\\s*)?(local\\s+)?function\\s+([\\w.]+[.:])?part{N}\\b' },
  { id: 'bash', name: 'Bash', ext: 'sh', monaco: 'shell', comment: '#',
    head: '^\\s*(#\\s*)?(function\\s+)?part{N}\\s*(\\(\\s*\\))?\\s*\\{?\\s*$' },
];
// Language of the solution created with each new day; by default none is
// created, the language is picked in the UI.
const DEFAULT_LANG = process.env.AOC_DEFAULT_LANG || null;

const langById = (id) => {
  const lang = LANGS.find((l) => l.id === id);
  if (!lang) throw new HttpError(400, `unknown language ${id} (${LANGS.map((l) => l.id).join(', ')})`);
  return lang;
};
const solutionFile = (id, lang) => path.join(dayDir(id), `solution.${lang.ext}`);
const DEFAULT_TIMEOUT = Number(process.env.RUN_TIMEOUT_SECONDS || 60);
const MAX_OUTPUT = 256 * 1024;
const PARTS = ['part1', 'part2'];
const YEAR = Number(process.env.AOC_YEAR || 2026);
const DAY_COUNT = Number(process.env.AOC_DAYS || 12); // AoC 2026 has 12 days
// AOC_NOW (ISO date) fakes the time at startup (the clock then runs), for testing.
const CLOCK_SKEW = process.env.AOC_NOW ? Date.parse(process.env.AOC_NOW) - Date.now() : 0;
const now = () => Date.now() + CLOCK_SKEW;
const AOC_URL = (process.env.AOC_BASE_URL || 'https://adventofcode.com').replace(/\/$/, '');
// Session cookie: AOC_SESSION env var, or the gitignored .aoc-session file
// (written from the UI).
const SESSION_FILE = path.join(ROOT, '.aoc-session');
// AoC asks automated tools to identify themselves; set AOC_USER_AGENT to add contact info.
const USER_AGENT = process.env.AOC_USER_AGENT || 'aoc-workbench (self-hosted; fetches each puzzle/input once, when the UI is opened)';

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const dayId = (d) => {
  const n = Number(d);
  if (!Number.isInteger(n) || n < 1 || n > 25) throw new HttpError(400, 'day must be 1..25');
  return String(n).padStart(2, '0');
};
const inputName = (n) => {
  if (!NAME_RE.test(n || '')) throw new HttpError(400, 'input name must match ' + NAME_RE);
  return n;
};
const dayDir = (id) => path.join(DAYS, id);
const exists = (p) => fs.access(p).then(() => true, () => false);

async function readMeta(id) {
  try {
    return JSON.parse(await fs.readFile(path.join(dayDir(id), 'day.json'), 'utf8'));
  } catch {
    return { title: '', expected: {} };
  }
}
async function writeMeta(id, meta) {
  meta.expected ||= {};
  // drop empty expectations to keep the file tidy
  for (const [k, v] of Object.entries(meta.expected)) {
    for (const p of PARTS) if (v[p] === '' || v[p] == null) delete v[p];
    if (!Object.keys(v).length) delete meta.expected[k];
  }
  await fs.writeFile(path.join(dayDir(id), 'day.json'), JSON.stringify(meta, null, 2) + '\n');
}

async function listInputs(id) {
  const dir = path.join(dayDir(id), 'inputs');
  let files = [];
  try { files = await fs.readdir(dir); } catch { /* none */ }
  const names = files.filter((f) => f.endsWith('.txt')).map((f) => f.slice(0, -4));
  const rank = (n) => (n === 'example' ? 0 : n === 'input' ? 2 : 1);
  return names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

// Puzzles unlock at midnight US Eastern (EST, UTC-5 in December) = 05:00 UTC.
const unlockTime = (day) => Date.UTC(YEAR, 11, day, 5, 0, 0);

function unlockedDays(t = now()) {
  let n = 0;
  while (n < DAY_COUNT && t >= unlockTime(n + 1)) n++;
  return n;
}

// Create the unlocked days that don't exist yet (with puzzle text, input,
// example... see createDay). Serialized so concurrent requests don't race.
let ensuring = Promise.resolve([]);
function ensureDays() {
  ensuring = ensuring.catch(() => []).then(async () => {
    const created = [];
    for (let d = 1; d <= unlockedDays(); d++) {
      if (await exists(dayDir(dayId(d)))) continue;
      try {
        const day = await createDay(d);
        created.push({ day: d, title: day.title, warnings: day.warnings });
        console.log(`created day ${d}${day.warnings.length ? ` (${day.warnings.join('; ')})` : ''}`);
      } catch (e) {
        console.error(`could not create day ${d}:`, e.message);
      }
    }
    return created;
  });
  return ensuring;
}

async function calendar() {
  const created = await ensureDays();
  const unlocked = unlockedDays();
  return {
    days: await listDays(),
    created,
    total: DAY_COUNT,
    nextDay: unlocked < DAY_COUNT ? unlocked + 1 : null,
    nextUnlock: unlocked < DAY_COUNT ? new Date(unlockTime(unlocked + 1)).toISOString() : null,
    now: new Date(now()).toISOString(),
  };
}

// The title comes from the puzzle ("--- Day 1: Dusty Shed ---"). It is kept
// in day.json too, since puzzle.html is gitignored.
const titleFromPuzzle = (html) => {
  const t = (html || '').match(/<h2[^>]*>---\s*Day\s*\d+:\s*(.*?)\s*---<\/h2>/);
  return t ? decodeEntities(t[1]) : null;
};

async function syncTitle(id, meta) {
  const html = await fs.readFile(path.join(dayDir(id), 'puzzle.html'), 'utf8').catch(() => '');
  const title = titleFromPuzzle(html);
  if (title && title !== meta.title) {
    meta.title = title;
    await writeMeta(id, meta);
  }
  return meta.title || '';
}

async function listDays() {
  await fs.mkdir(DAYS, { recursive: true });
  const entries = (await fs.readdir(DAYS, { withFileTypes: true }))
    .filter((e) => e.isDirectory() && /^\d\d$/.test(e.name))
    .map((e) => e.name)
    .sort();
  return Promise.all(entries.map(async (id) => {
    const meta = await readMeta(id);
    // parts whose answer adventofcode.com accepted
    const stars = new Set((meta.submissions || []).filter((x) => x.result === 'correct').map((x) => x.part)).size;
    return { day: Number(id), id, title: await syncTitle(id, meta), stars, inputs: await listInputs(id) };
  }));
}

async function getDay(id) {
  if (!(await exists(dayDir(id)))) throw new HttpError(404, `day ${id} does not exist`);
  const meta = await readMeta(id);
  await syncTitle(id, meta);
  const solutions = await listSolutions(id);
  const inputs = await Promise.all((await listInputs(id)).map(async (name) => ({
    name,
    content: await fs.readFile(path.join(dayDir(id), 'inputs', name + '.txt'), 'utf8'),
    expected: meta.expected?.[name] || {},
  })));
  const puzzle = await fs.readFile(path.join(dayDir(id), 'puzzle.html'), 'utf8').catch(() => '');
  return {
    day: Number(id), id, title: meta.title || '', solutions, inputs, submissions: meta.submissions || [],
    puzzle, sections: parsePuzzle(puzzle),
  };
}

async function createDay(day) {
  const id = dayId(day);
  const dir = dayDir(id);
  if (await exists(dir)) throw new HttpError(409, `day ${id} already exists`);
  await fs.mkdir(path.join(dir, 'inputs'), { recursive: true });
  await fs.writeFile(path.join(dir, 'inputs', 'example.txt'), '');
  await fs.writeFile(path.join(dir, 'inputs', 'input.txt'), '');
  await writeMeta(id, { title: '', expected: {} });

  // Best effort: the puzzle text (public for part 1, also fills the title) and
  // the puzzle input (needs the session cookie). Failures are only warnings.
  const warnings = [];
  try {
    await fetchPuzzle(id);
  } catch (e) {
    warnings.push(`puzzle text not downloaded: ${e.message}`);
  }
  if (await getSession()) {
    try { await fetchInput(id, false); } catch (e) { warnings.push(`input not downloaded: ${e.message}`); }
  } else {
    warnings.push('input not downloaded: no session cookie set');
  }

  if (DEFAULT_LANG) await createSolution(id, DEFAULT_LANG);
  return { ...(await getDay(id)), warnings };
}

async function listSolutions(id) {
  const out = [];
  for (const lang of LANGS) {
    const code = await fs.readFile(solutionFile(id, lang), 'utf8').catch(() => null);
    if (code != null) out.push({ lang: lang.id, file: `solution.${lang.ext}`, code });
  }
  return out;
}

// New solution file from templates/solution.<ext>, with the questions of the
// parts already downloaded as comments.
async function createSolution(id, langId) {
  const lang = langById(langId);
  const file = solutionFile(id, lang);
  if (await exists(file)) throw new HttpError(409, `solution.${lang.ext} already exists`);
  const meta = await readMeta(id);
  const tpl = (await fs.readFile(path.join(TEMPLATES, `solution.${lang.ext}`), 'utf8'))
    .replaceAll('{{DAY}}', String(Number(id)))
    .replaceAll('{{TITLE}}', meta.title ? `: ${meta.title}` : '');
  const puzzle = await fs.readFile(path.join(dayDir(id), 'puzzle.html'), 'utf8').catch(() => '');
  const code = applyInsertions(tpl, questionInsertions(tpl, parsePuzzle(puzzle), lang));
  await fs.writeFile(file, code);
  return { lang: lang.id, file: `solution.${lang.ext}`, code };
}

// Runs a command with a timeout, capturing (capped) stdout/stderr.
function exec(cmd, args, { cwd, timeoutSec }) {
  return new Promise((resolve) => {
    const started = process.hrtime.bigint();
    const child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', timedOut = false;
    const cap = (str, chunk) => (str.length < MAX_OUTPUT ? str + chunk.toString() : str);
    child.stdout.on('data', (c) => { stdout = cap(stdout, c); });
    child.stderr.on('data', (c) => { stderr = cap(stderr, c); });
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutSec * 1000);
    let done = false;
    const finish = (code, signal, spawnError) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (stdout.length >= MAX_OUTPUT) stdout += '\n… (output truncated)';
      if (stderr.length >= MAX_OUTPUT) stderr += '\n… (output truncated)';
      if (spawnError) stderr += String(spawnError);
      const ms = Math.round(Number(process.hrtime.bigint() - started) / 1e6);
      resolve({ code, signal, stdout, stderr, timedOut, spawnError, ms });
    };
    child.on('error', (e) => finish(null, null, e));
    child.on('close', (code, signal) => finish(code, signal));
  });
}

// Rust: compile the harness (runners/run.rs) + solution with rustc -O, cached
// by content; the previous binary of the same solution is removed.
const rustBuilds = new Map();   // hash -> Promise<compile result>
const rustLastDir = new Map();  // solution file -> build dir
async function rustBinary(solFile) {
  const src = await fs.readFile(solFile, 'utf8');
  const harness = await fs.readFile(path.join(RUNNERS, 'run.rs'), 'utf8');
  const hash = crypto.createHash('sha256').update(`${solFile}\0${src}\0${harness}`).digest('hex').slice(0, 16);
  const dir = path.join(BUILD_DIR, `rust-${hash}`);
  const bin = path.join(dir, 'solution');
  if (await exists(bin)) return { bin, compile: null };
  if (!rustBuilds.has(hash)) {
    rustBuilds.set(hash, (async () => {
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, 'main.rs'), harness.replaceAll('{{SOLUTION}}', solFile));
      const r = await exec('rustc', ['--edition', '2021', '-O', '--color', 'never', '-o', `${bin}.tmp`, 'main.rs'],
        { cwd: dir, timeoutSec: 300 });
      if (r.code === 0) {
        await fs.rename(`${bin}.tmp`, bin);
        const prev = rustLastDir.get(solFile);
        if (prev && prev !== dir) fs.rm(prev, { recursive: true, force: true });
        rustLastDir.set(solFile, dir);
      }
      return r;
    })().finally(() => rustBuilds.delete(hash)));
  }
  const compile = await rustBuilds.get(hash);
  return { bin: compile.code === 0 ? bin : null, compile };
}

// Every runner takes (solution, input, part, answer file) and exits with
// 0 answer, 2 no answer, 3 part not defined, 4 error, 5 could not load.
async function runPart(id, name, part, timeoutSec, lang) {
  const sol = solutionFile(id, lang);
  const input = path.join(dayDir(id), 'inputs', name + '.txt');
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'aoc-'));
  const answerFile = path.join(tmp, 'answer');
  let prefix = '';
  let cmd, args;
  switch (lang.id) {
    case 'prolog': cmd = 'swipl'; args = [path.join(RUNNERS, 'run.pl'), '--', sol, input, part, answerFile]; break;
    case 'javascript': cmd = 'node'; args = [path.join(RUNNERS, 'run.mjs'), sol, input, part, answerFile]; break;
    case 'php':
      cmd = 'php';
      args = ['-d', 'display_errors=stderr', '-d', 'memory_limit=-1', path.join(RUNNERS, 'run.php'), sol, input, part, answerFile];
      break;
    case 'lua': cmd = 'lua5.4'; args = [path.join(RUNNERS, 'run.lua'), sol, input, part, answerFile]; break;
    case 'bash': cmd = 'bash'; args = [path.join(RUNNERS, 'run.sh'), sol, input, part, answerFile]; break;
    case 'rust': {
      const { bin, compile } = await rustBinary(sol);
      if (compile) prefix = `% compiled in ${(compile.ms / 1000).toFixed(1)} s\n${compile.stderr}`;
      if (!bin) {
        fs.rm(tmp, { recursive: true, force: true });
        return {
          part, status: compile.timedOut ? 'timeout' : 'load-error', exitCode: compile.code, signal: compile.signal,
          answer: null, stdout: compile.stdout, stderr: prefix, ms: compile.ms,
        };
      }
      cmd = bin; args = [input, part, answerFile];
      break;
    }
    default: throw new HttpError(400, `no runner for ${lang.id}`);
  }
  const r = await exec(cmd, args, { cwd: dayDir(id), timeoutSec });
  let answer = null;
  try { answer = await fs.readFile(answerFile, 'utf8'); } catch { /* no answer */ }
  fs.rm(tmp, { recursive: true, force: true });
  const status = r.spawnError ? 'error'
    : r.timedOut ? 'timeout'
    : r.code === 0 && answer != null ? 'ok'
    : r.code === 2 ? 'failed'
    : r.code === 3 ? 'undefined'
    : r.code === 5 ? 'load-error'
    : 'error';
  return { part, status, exitCode: r.code, signal: r.signal, answer, stdout: r.stdout, stderr: prefix + r.stderr, ms: r.ms };
}

async function run(id, body) {
  const name = inputName(body.input);
  if (!(await exists(path.join(dayDir(id), 'inputs', name + '.txt')))) {
    throw new HttpError(404, `input ${name} does not exist`);
  }
  const parts = body.part && body.part !== 'both' ? [body.part] : PARTS;
  for (const p of parts) if (!PARTS.includes(p)) throw new HttpError(400, 'bad part');
  const timeout = Math.min(Math.max(Number(body.timeout) || DEFAULT_TIMEOUT, 1), 3600);
  if (!body.lang) throw new HttpError(400, 'lang is required');
  const lang = langById(body.lang);
  if (!(await exists(solutionFile(id, lang)))) throw new HttpError(404, `solution.${lang.ext} does not exist`);
  const meta = await readMeta(id);
  const results = [];
  for (const p of parts) {
    const r = await runPart(id, name, p, timeout, lang);
    const expected = meta.expected?.[name]?.[p];
    r.expected = expected ?? null;
    r.match = expected == null || r.answer == null ? null : r.answer.trim() === String(expected).trim();
    results.push(r);
  }
  return { day: Number(id), input: name, lang: lang.id, results };
}

// ---------------------------------------------------------------- adventofcode.com

async function getSession() {
  if (process.env.AOC_SESSION) return process.env.AOC_SESSION.trim();
  try { return (await fs.readFile(SESSION_FILE, 'utf8')).trim(); } catch { return ''; }
}

async function setSession(value) {
  const v = String(value || '').trim().replace(/^session=/, '');
  if (!v) { await fs.rm(SESSION_FILE, { force: true }); return; }
  if (!/^[0-9a-f]{32,256}$/i.test(v)) throw new HttpError(400, 'that does not look like a session cookie (hex string)');
  await fs.writeFile(SESSION_FILE, v + '\n', { mode: 0o600 });
}

async function fetchInput(id, force) {
  const file = path.join(dayDir(id), 'inputs', 'input.txt');
  const current = await fs.readFile(file, 'utf8').catch(() => '');
  if (current.trim() && !force) {
    throw new HttpError(409, 'input already present (fetch again with force to overwrite)');
  }
  const session = await getSession();
  if (!session) throw new HttpError(400, 'no session cookie configured');
  const url = `${AOC_URL}/${YEAR}/day/${Number(id)}/input`;
  let res;
  try {
    res = await fetch(url, {
      headers: { cookie: `session=${session}`, 'user-agent': USER_AGENT },
      redirect: 'manual',
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    throw new HttpError(502, `could not reach adventofcode.com: ${e.message}`);
  }
  const text = await res.text();
  if (res.status === 404) throw new HttpError(404, `day ${Number(id)} is not unlocked yet`);
  if (res.status === 400 || res.status === 302 || res.status === 303 || /log in/i.test(text.slice(0, 200))) {
    throw new HttpError(401, 'adventofcode.com rejected the session cookie (expired or wrong?)');
  }
  if (res.status === 500) {
    // AoC answers 500 to a malformed/invalid session cookie
    throw new HttpError(401, 'adventofcode.com answered 500, which usually means the session cookie is invalid');
  }
  if (!res.ok) throw new HttpError(502, `adventofcode.com answered ${res.status}: ${text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 200)}`);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
  return { ok: true, content: text };
}

// Puzzle text: the <article class="day-desc"> blocks of the day page, stored
// in days/NN/puzzle.html (gitignored). Part 1 is public; part 2 only shows up
// with the session cookie once part 1 is solved. The page also lists the
// answers already accepted, which are imported as correct submissions.

const decodeEntities = (t) => t
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

async function getDayPage(id, session) {
  const url = `${AOC_URL}/${YEAR}/day/${Number(id)}`;
  const headers = { 'user-agent': USER_AGENT };
  if (session) headers.cookie = `session=${session}`;
  try {
    return await fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(20000) });
  } catch (e) {
    throw new HttpError(502, `could not reach adventofcode.com: ${e.message}`);
  }
}

// Splits each <article> of the puzzle into its pieces (best effort, AoC pages
// are regular but nothing marks where the story ends and the rules begin):
//   story        paragraphs before the rules (collapsed in the UI)
//   rules        the paragraphs leading to the example: walking back from it
//                while they contain <em>/<code> (plain prose = story), minus
//                the first one when there are several (it's still story)
//   example      text of the first <pre><code> block (the example input)
//   explanation  blocks between the example and the question (incl. the <pre>)
//   exampleAnswer the last <code><em>…</em></code> before the question
//   question     the last paragraph
const textOf = (html) => decodeEntities(html.replace(/<[^>]+>/g, ''));

function parsePuzzle(html) {
  const articles = (html || '').match(/<article[^>]*>[\s\S]*?<\/article>/g) || [];
  return articles.map((art, i) => {
    const blocks = (art.match(/<(h2|p|pre|ul|ol|table)\b[^>]*>[\s\S]*?<\/\1>/g) || []);
    const title = blocks[0]?.startsWith('<h2') ? textOf(blocks.shift()).replace(/^-+\s*|\s*-+$/g, '') : '';
    const qIdx = blocks.length - 1;
    const question = blocks[qIdx] || '';
    const body = blocks.slice(0, qIdx);
    const preIdx = body.findIndex((b) => b.startsWith('<pre'));
    const anchor = preIdx >= 0 ? preIdx : body.length;
    let rulesStart = anchor;
    while (rulesStart > 0 && /<em|<code/.test(body[rulesStart - 1])) rulesStart--;
    // the first of several rule paragraphs is usually still story (it sets the
    // scene with some emphasis); keep at least one paragraph of rules
    if (anchor - rulesStart >= 2) rulesStart++;
    // part 1 always has some rules: at least the paragraph introducing the example
    if (rulesStart === anchor && anchor > 0) rulesStart = anchor - 1;
    const example = preIdx >= 0 ? textOf(body[preIdx]).replace(/\n*$/, '\n') : null;
    const answers = [...body.join('').matchAll(/<code><em>([^<]*)<\/em><\/code>|<em><code>([^<]*)<\/code><\/em>/g)];
    const last = answers.at(-1);
    return {
      part: i + 1,
      title,
      story: body.slice(0, rulesStart),
      rules: body.slice(rulesStart, anchor),
      example,
      explanation: preIdx >= 0 ? body.slice(preIdx) : [],
      exampleAnswer: last ? decodeEntities(last[1] ?? last[2]).trim() : null,
      question,
    };
  });
}

// "<comment> Part N: <question>" comments to insert above the definition of
// part N in a solution (also above a commented-out one, as in the templates).
// Skipped when a "Part N:" comment already exists. Same logic in
// public/app.js (questionInsertions), with the LANGS sent by /api/settings.
function wrapText(text, width) {
  const out = [];
  let line = '';
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + w.length > width) { out.push(line); line = w; } else line = line ? `${line} ${w}` : w;
  }
  if (line) out.push(line);
  return out;
}

const escapeRe = (str) => str.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

function questionInsertions(code, sections, lang) {
  const lines = code.split('\n');
  const ins = [];
  const c = escapeRe(lang.comment);
  for (const sec of sections) {
    if (new RegExp(`^\\s*${c}\\s*Part ${sec.part}:`, 'm').test(code)) continue;
    const q = textOf(sec.question).replace(/\s+/g, ' ').trim();
    if (!q) continue;
    const text = wrapText(`Part ${sec.part}: ${q}`, 76).map((l) => `${lang.comment} ${l}`).join('\n') + '\n';
    const head = new RegExp(lang.head.replaceAll('{N}', String(sec.part)));
    const line = lines.findIndex((l) => head.test(l));
    ins.push({ line: line < 0 ? lines.length : line, text });
  }
  return ins;
}

function applyInsertions(code, ins) {
  const lines = code.split('\n');
  for (const { line, text } of [...ins].sort((a, b) => b.line - a.line)) {
    if (line >= lines.length) lines.push('', text.replace(/\n$/, ''));
    else lines.splice(line, 0, text.replace(/\n$/, ''));
  }
  return lines.join('\n');
}

// Fill example inputs / expected answers from the puzzle, never overwriting
// anything already set. Part 2 gets its own "example2" input only when its
// example differs from part 1's.
async function fillFromPuzzle(id) {
  const html = await fs.readFile(path.join(dayDir(id), 'puzzle.html'), 'utf8').catch(() => '');
  const sections = parsePuzzle(html);
  const meta = await readMeta(id);
  meta.expected ||= {};
  const filled = [];
  const inputFile = (n) => path.join(dayDir(id), 'inputs', n + '.txt');
  const readInput = (n) => fs.readFile(inputFile(n), 'utf8').catch(() => null);

  const p1Example = sections[0]?.example ?? null;
  for (const sec of sections) {
    const part = `part${sec.part}`;
    let target = 'example';
    if (sec.part === 2 && sec.example && p1Example && sec.example.trim() !== p1Example.trim()) target = 'example2';
    if (sec.example || sec.part === 1) {
      const current = await readInput(target);
      const ex = sec.example ?? (sec.part === 2 ? p1Example : null);
      if (ex && (current == null || !current.trim())) {
        await fs.writeFile(inputFile(target), ex);
        filled.push(`${target} input`);
      }
    }
    if (sec.exampleAnswer) {
      meta.expected[target] ||= {};
      if (!meta.expected[target][part]) {
        meta.expected[target][part] = sec.exampleAnswer;
        filled.push(`${target} ${part} = ${sec.exampleAnswer}`);
      }
    }
  }
  if (filled.length) await writeMeta(id, meta);
  return filled;
}

async function fetchPuzzle(id) {
  const session = await getSession();
  let res = await getDayPage(id, session);
  let sessionRejected = false;
  if (session && [400, 500, 302, 303].includes(res.status)) {
    sessionRejected = true; // still get the public part 1
    res = await getDayPage(id, null);
  }
  if (res.status === 404) throw new HttpError(404, `day ${Number(id)} is not unlocked yet`);
  if (!res.ok) throw new HttpError(502, `adventofcode.com answered ${res.status}`);
  const html = await res.text();
  const articles = html.match(/<article class="day-desc">[\s\S]*?<\/article>/g) || [];
  if (!articles.length) throw new HttpError(502, 'no puzzle text found on the page');

  const file = path.join(dayDir(id), 'puzzle.html');
  const previous = await fs.readFile(file, 'utf8').catch(() => '');
  const previousParts = (previous.match(/<article/g) || []).length;
  // never replace a stored part 2 with a part-1-only page (e.g. without session)
  if (articles.length >= previousParts) await fs.writeFile(file, articles.join('\n') + '\n');

  const meta = await readMeta(id);
  const title = titleFromPuzzle(articles[0]);
  let changed = false;
  if (title && title !== meta.title) { meta.title = title; changed = true; }
  const answers = [...html.matchAll(/Your puzzle answer was <code>([^<]*)<\/code>/g)].map((m) => decodeEntities(m[1]).trim());
  const imported = [];
  answers.slice(0, 2).forEach((answer, i) => {
    const part = PARTS[i];
    meta.submissions ||= [];
    if (meta.submissions.some((x) => x.part === part && x.result === 'correct')) return;
    meta.submissions.push({ part, answer, result: 'correct', at: new Date().toISOString(), message: 'imported from the puzzle page' });
    meta.expected ||= {};
    meta.expected.input = { ...(meta.expected.input || {}), [part]: answer };
    imported.push(part);
    changed = true;
  });
  if (changed) await writeMeta(id, meta);
  const filled = await fillFromPuzzle(id);
  return { parts: Math.max(articles.length, previousParts), imported, filled, sessionRejected };
}

// Answer submission. Every answer adventofcode.com evaluated is recorded in
// day.json ("submissions"), so an answer that is certainly wrong (already
// rejected, or outside a known too-high/too-low bound) is never sent again.

function parseAocArticle(html) {
  const m = html.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
  return (m ? m[1] : html)
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function classifyAnswerResponse(text) {
  if (/That's the right answer/i.test(text)) return { result: 'correct' };
  if (/That's not the right answer/i.test(text)) {
    const hint = /too high/i.test(text) ? 'too-high' : /too low/i.test(text) ? 'too-low' : null;
    return { result: 'wrong', hint };
  }
  if (/answer too recently/i.test(text)) return { result: 'wait' };
  if (/solving the right level/i.test(text)) return { result: 'wrong-level' };
  return { result: 'unknown' };
}

const isInt = (s) => /^-?\d+$/.test(s);

// Returns the recorded submission that proves `answer` wrong, if any.
function knownOutcome(subs, part, answer) {
  const mine = subs.filter((s) => s.part === part);
  const same = mine.find((s) => s.answer === answer);
  if (same) return { ...same, reason: 'already submitted' };
  if (isInt(answer)) {
    const a = BigInt(answer);
    for (const s of mine) {
      if (!isInt(s.answer)) continue;
      if (s.hint === 'too-high' && a >= BigInt(s.answer)) return { ...s, reason: `${s.answer} was already too high` };
      if (s.hint === 'too-low' && a <= BigInt(s.answer)) return { ...s, reason: `${s.answer} was already too low` };
    }
  }
  return null;
}

async function submitAnswer(id, body) {
  const part = body.part;
  if (!PARTS.includes(part)) throw new HttpError(400, 'bad part');
  const answer = String(body.answer ?? '').trim();
  if (!answer) throw new HttpError(400, 'empty answer');
  const meta = await readMeta(id);
  const subs = (meta.submissions ||= []);

  const solved = subs.find((s) => s.part === part && s.result === 'correct');
  if (solved) {
    return {
      result: solved.answer === answer ? 'correct' : 'already-solved',
      sent: false,
      message: solved.answer === answer
        ? `${answer} is the accepted answer for ${part}.`
        : `${part} is already solved, with ${solved.answer}.`,
    };
  }
  const known = knownOutcome(subs, part, answer);
  if (known) {
    return {
      result: known.result, hint: known.hint || null, sent: false,
      message: `Not sent: ${known.reason}.` + (known.message ? ` AoC said: ${known.message}` : ''),
    };
  }

  const session = await getSession();
  if (!session) throw new HttpError(400, 'no session cookie configured');
  const url = `${AOC_URL}/${YEAR}/day/${Number(id)}/answer`;
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        cookie: `session=${session}`,
        'user-agent': USER_AGENT,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ level: part === 'part1' ? '1' : '2', answer }).toString(),
      redirect: 'manual',
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    throw new HttpError(502, `could not reach adventofcode.com: ${e.message}`);
  }
  const html = await res.text();
  if (res.status === 404) throw new HttpError(404, `day ${Number(id)} is not unlocked yet`);
  if (res.status === 400 || res.status === 500 || res.status === 302 || res.status === 303) {
    throw new HttpError(401, `adventofcode.com answered ${res.status}, the session cookie is probably invalid`);
  }
  if (!res.ok) throw new HttpError(502, `adventofcode.com answered ${res.status}`);

  const message = parseAocArticle(html);
  const outcome = classifyAnswerResponse(message);
  // Only record answers AoC actually evaluated.
  if (outcome.result === 'correct' || outcome.result === 'wrong') {
    subs.push({ part, answer, result: outcome.result, ...(outcome.hint ? { hint: outcome.hint } : {}), at: new Date().toISOString(), message });
    if (outcome.result === 'correct') {
      meta.expected ||= {};
      meta.expected.input = { ...(meta.expected.input || {}), [part]: answer };
    }
    await writeMeta(id, meta);
  }
  return { ...outcome, sent: true, message };
}

// ---------------------------------------------------------------- HTTP

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json',
};

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 20 * 1024 * 1024) throw new HttpError(413, 'body too large');
    chunks.push(c);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'invalid JSON'); }
}

function send(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(body);
}

async function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath);
  if (rel === '/' || !path.extname(rel)) rel = '/index.html'; // SPA fallback
  const file = path.join(PUBLIC, path.normalize(rel));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, { error: 'forbidden' });
  try {
    const data = await fs.readFile(file);
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(data);
  } catch {
    send(res, 404, { error: 'not found' });
  }
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const seg = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const m = req.method;

  if (seg[0] !== 'api') return serveStatic(req, res, url.pathname);

  // /api/settings
  if (seg.length === 2 && seg[1] === 'settings') {
    if (m === 'GET') {
      return send(res, 200, {
        year: YEAR, session: !!(await getSession()), sessionFromEnv: !!process.env.AOC_SESSION,
        languages: LANGS, defaultLang: DEFAULT_LANG,
      });
    }
    if (m === 'PUT') {
      const b = await readBody(req);
      if ('session' in b) await setSession(b.session);
      return send(res, 200, { ok: true, session: !!(await getSession()) });
    }
  }
  // /api/days
  if (seg.length === 2 && seg[1] === 'days') {
    if (m === 'GET') return send(res, 200, await calendar());
  }
  if (seg[1] === 'days' && seg[2]) {
    const id = dayId(seg[2]);
    // /api/days/:day
    if (seg.length === 3) {
      if (m === 'GET') return send(res, 200, await getDay(id));
    }
    if (!(await exists(dayDir(id)))) throw new HttpError(404, `day ${id} does not exist`);
    // /api/days/:day/solutions/:lang  (PUT: save, POST: create from template)
    if (seg.length === 5 && seg[3] === 'solutions') {
      const lang = langById(seg[4]);
      if (m === 'PUT') {
        const b = await readBody(req);
        if (typeof b.code !== 'string') throw new HttpError(400, 'code must be a string');
        await fs.writeFile(solutionFile(id, lang), b.code);
        return send(res, 200, { ok: true });
      }
      if (m === 'POST') return send(res, 201, await createSolution(id, lang.id));
    }
    // /api/days/:day/submit
    if (seg.length === 4 && seg[3] === 'submit' && m === 'POST') {
      return send(res, 200, await submitAnswer(id, await readBody(req)));
    }
    // /api/days/:day/fetch-puzzle
    if (seg.length === 4 && seg[3] === 'fetch-puzzle' && m === 'POST') {
      const r = await fetchPuzzle(id);
      return send(res, 200, { ...r, day: await getDay(id) });
    }
    // /api/days/:day/fetch-input
    if (seg.length === 4 && seg[3] === 'fetch-input' && m === 'POST') {
      const b = await readBody(req);
      return send(res, 200, await fetchInput(id, !!b.force));
    }
    // /api/days/:day/run
    if (seg.length === 4 && seg[3] === 'run' && m === 'POST') {
      return send(res, 200, await run(id, await readBody(req)));
    }
    // /api/days/:day/inputs/:name
    if (seg.length === 5 && seg[3] === 'inputs') {
      const name = inputName(seg[4]);
      const file = path.join(dayDir(id), 'inputs', name + '.txt');
      if (m === 'PUT') {
        const b = await readBody(req);
        await fs.mkdir(path.dirname(file), { recursive: true });
        if (typeof b.content === 'string') await fs.writeFile(file, b.content);
        else if (!(await exists(file))) await fs.writeFile(file, '');
        // the official input's expected values only come from accepted submissions
        if (name !== 'input' && b.expected && typeof b.expected === 'object') {
          const meta = await readMeta(id);
          meta.expected ||= {};
          meta.expected[name] = {};
          for (const p of PARTS) {
            const v = b.expected[p];
            if (v != null && String(v).trim() !== '') meta.expected[name][p] = String(v).trim();
          }
          await writeMeta(id, meta);
        }
        return send(res, 200, { ok: true });
      }
      if (m === 'DELETE') {
        await fs.rm(file, { force: true });
        const meta = await readMeta(id);
        if (meta.expected) delete meta.expected[name];
        await writeMeta(id, meta);
        return send(res, 200, { ok: true });
      }
    }
  }
  throw new HttpError(404, 'no such route');
}

http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    const status = e.status || 500;
    if (status === 500) console.error(e);
    if (!res.headersSent) send(res, status, { error: e.message });
    else res.end();
  });
}).listen(PORT, () => console.log(`aoc workbench listening on :${PORT} (days in ${DAYS})`));
