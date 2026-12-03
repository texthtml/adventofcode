'use strict';

// ------------------------------------------------------------------ helpers
const $ = (sel) => document.querySelector(sel);
const pad = (n) => String(n).padStart(2, '0');

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `${res.status} ${res.statusText}`);
  return data;
}

function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  document.body.append(el);
  setTimeout(() => el.remove(), 4000);
}

function debounce(fn, ms) {
  let t;
  const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  d.flush = (...a) => { clearTimeout(t); return fn(...a); };
  return d;
}

// ------------------------------------------------------------------ state
const state = {
  days: [],
  day: null,            // full day object from the API
  input: null,          // selected input name
  lang: null,           // language of the solution shown / run
  inputDirty: false,
  status: {},           // `${day}/${input}` -> 'pass' | 'fail'
};
let editor = null;

// ------------------------------------------------------------------ Monaco
const monacoReady = new Promise((resolve) => {
  require.config({ paths: { vs: 'https://cdn.jsdelivr.net/npm/monaco-editor@0.52.2/min/vs' } });
  require(['vs/editor/editor.main'], () => {
    registerProlog(monaco);
    editor = monaco.editor.create($('#editor'), {
      language: 'prolog',
      theme: 'aoc',
      automaticLayout: true,
      fontSize: 14,
      minimap: { enabled: false },
      tabSize: 4,
      insertSpaces: true,
      scrollBeyondLastLine: false,
      renderWhitespace: 'boundary',
      bracketPairColorization: { enabled: true },
    });
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => flushCode());
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => run());
    resolve();
  });
});

function registerProlog(monaco) {
  monaco.languages.register({ id: 'prolog', extensions: ['.pl', '.pro'] });
  monaco.languages.setLanguageConfiguration('prolog', {
    comments: { lineComment: '%', blockComment: ['/*', '*/'] },
    brackets: [['(', ')'], ['[', ']'], ['{', '}']],
    autoClosingPairs: [
      { open: '(', close: ')' }, { open: '[', close: ']' }, { open: '{', close: '}' },
      { open: '"', close: '"', notIn: ['string'] }, { open: "'", close: "'", notIn: ['string', 'comment'] },
      { open: '`', close: '`', notIn: ['string'] }, { open: '/*', close: ' */' },
    ],
    surroundingPairs: [
      { open: '(', close: ')' }, { open: '[', close: ']' }, { open: '{', close: '}' },
      { open: '"', close: '"' }, { open: "'", close: "'" },
    ],
    indentationRules: {
      increaseIndentPattern: /(:-|-->|\(|\[|->|;)\s*(%.*)?$/,
      decreaseIndentPattern: /^\s*[)\]]/,
    },
    onEnterRules: [
      { beforeText: /\.\s*(%.*)?$/, action: { indentAction: monaco.languages.IndentAction.Outdent } },
    ],
  });
  const builtins = [
    'is', 'mod', 'rem', 'div', 'xor', 'abs', 'sign', 'min', 'max', 'msb', 'gcd',
    'true', 'fail', 'false', 'call', 'not', 'findall', 'bagof', 'setof', 'aggregate_all', 'forall',
    'length', 'append', 'member', 'memberchk', 'nth0', 'nth1', 'last', 'reverse', 'msort', 'sort', 'predsort',
    'sum_list', 'sumlist', 'max_list', 'min_list', 'numlist', 'exclude', 'include', 'partition',
    'maplist', 'foldl', 'between', 'succ', 'plus', 'nb_getval', 'b_getval', 'nb_setval', 'b_setval',
    'format', 'writeln', 'print', 'write', 'nl', 'print_message', 'portray_clause',
    'atom_codes', 'atom_chars', 'char_code', 'atom_length', 'atom_number', 'number_codes', 'atom_string',
    'number_string', 'string_chars', 'string_codes', 'string_to_atom', 'string_concat', 'split_string',
    'sub_atom', 'sub_string', 'string_length', 'atomic_list_concat', 'term_to_atom', 'string_code',
    'assert', 'asserta', 'assertz', 'retract', 'retractall', 'abolish', 'tabling', 'table',
    'phrase', 'once', 'ignore', 'catch', 'throw', 'copy_term', 'functor', 'arg', 'tab',
    'list_to_assoc', 'put_assoc', 'get_assoc', 'assoc_to_list', 'assoc_to_keys', 'assoc_to_values', 'empty_assoc',
    'pairs_keys_values', 'pairs_keys', 'pairs_values', 'transpose', 'clumped', 'max_member', 'min_member',
    'list_to_set', 'sumlist', 'subtract', 'intersection', 'union', 'select', 'selectchk', 'exclude', 'permutation',
    'lines', 'blocks', 'ints', 'nats', 'words', 'split', 'grid', 'grid_cells', 'sum', 'product',
    'use_module', 'module', 'dynamic', 'discontiguous', 'initialization',
  ];
  monaco.languages.setMonarchTokensProvider('prolog', {
    builtins,
    tokenizer: {
      root: [
        [/%.*$/, 'comment'],
        [/\/\*/, 'comment', '@comment'],
        [/^:-/, 'keyword.directive'],
        [/0'(\\.|.)/, 'number'],
        [/0x[0-9a-fA-F_]+|0o[0-7_]+|0b[01_]+/, 'number'],
        [/\d[\d_]*(\.\d+)?([eE][+-]?\d+)?/, 'number'],
        [/[A-Z_][A-Za-z0-9_]*/, 'variable'],
        [/[a-z][A-Za-z0-9_]*(?=\s*\()/, { cases: { '@builtins': 'predefined', '@default': 'entity.name.function' } }],
        [/[a-z][A-Za-z0-9_]*/, { cases: { '@builtins': 'predefined', '@default': 'atom' } }],
        [/"/, 'string', '@dstring'],
        [/'/, 'string.quoted', '@sstring'],
        [/`/, 'string', '@bstring'],
        [/:-|-->|->|\*->|\\\+|=\.\.|==|\\==|=:=|=\\=|\\=|@[<>]=?|[<>]=?|=<|#=|#\\=|#<|#>|#=<|#>=|\bis\b/, 'keyword.operator'],
        [/!/, 'keyword.cut'],
        [/[()[\]{}]/, '@brackets'],
        [/[+\-*/\\^<>=~:.?@#&$|,;]+/, 'operator'],
      ],
      comment: [
        [/[^*/]+/, 'comment'],
        [/\*\//, 'comment', '@pop'],
        [/[*/]/, 'comment'],
      ],
      dstring: [[/[^\\"]+/, 'string'], [/\\./, 'string.escape'], [/"/, 'string', '@pop']],
      sstring: [[/[^\\']+/, 'string.quoted'], [/\\./, 'string.escape'], [/''/, 'string.escape'], [/'/, 'string.quoted', '@pop']],
      bstring: [[/[^\\`]+/, 'string'], [/\\./, 'string.escape'], [/`/, 'string', '@pop']],
    },
  });
  monaco.editor.defineTheme('aoc', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'variable', foreground: '9CDCFE' },
      { token: 'atom', foreground: 'D7BA7D' },
      { token: 'entity.name.function', foreground: 'DCDCAA' },
      { token: 'predefined', foreground: '4FC1FF' },
      { token: 'keyword.directive', foreground: 'C586C0', fontStyle: 'bold' },
      { token: 'keyword.operator', foreground: 'C586C0' },
      { token: 'keyword.cut', foreground: 'FF6666', fontStyle: 'bold' },
      { token: 'string.quoted', foreground: 'D7BA7D' },
    ],
    colors: { 'editor.background': '#0f0f23' },
  });
}

// ------------------------------------------------------------------ sidebar
// Days are created by the server as they unlock; the sidebar shows a countdown
// to the next one and reloads the list when it unlocks.
const calendar = { nextDay: null, nextUnlock: null, clockOffset: 0 };

async function loadDays() {
  const cal = await api('GET', '/api/days');
  state.days = cal.days;
  calendar.nextDay = cal.nextDay;
  calendar.nextUnlock = cal.nextUnlock ? Date.parse(cal.nextUnlock) : null;
  calendar.clockOffset = Date.parse(cal.now) - Date.now(); // server time (AOC_NOW) vs browser
  for (const c of cal.created || []) {
    toast(`Day ${c.day}${c.title ? ` — ${c.title}` : ''} is ready` +
      (c.warnings?.length ? ` (${c.warnings.join(' · ')})` : ''), 'info');
  }
  renderDays();
  return cal;
}

function fmtCountdown(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${pad(m)}m`;
  if (m >= 5) return `${m}m`;
  return `${m}:${pad(s % 60)}`;
}

function renderDays() {
  const nav = $('#days');
  const links = state.days.map((d) => {
    const a = document.createElement('a');
    a.href = `#/day/${d.day}`;
    a.className = state.day?.day === d.day ? 'active' : '';
    const n = document.createElement('span');
    n.className = 'n';
    n.textContent = pad(d.day);
    const t = document.createElement('span');
    t.textContent = d.title || '';
    t.className = 't';
    const stars = mk('span', `stars s${d.stars || 0}`,
      mk('span', d.stars >= 1 ? 'on' : '', d.stars >= 1 ? '★' : '☆'),
      mk('span', d.stars >= 2 ? 'on' : '', d.stars >= 2 ? '★' : '☆'));
    stars.title = d.stars === 2 ? 'both parts solved' : d.stars === 1 ? 'part 1 solved' : 'not solved yet';
    a.append(n, t, stars);
    return a;
  });
  if (calendar.nextDay) {
    const div = document.createElement('div');
    div.className = 'locked';
    div.title = `unlocks ${new Date(calendar.nextUnlock).toLocaleString()}`;
    div.innerHTML = '<span class="n"></span> <span class="countdown"></span>';
    div.querySelector('.n').textContent = pad(calendar.nextDay);
    links.push(div);
  }
  nav.replaceChildren(...links);
  tickCountdown();
}

let unlocking = false;
async function tickCountdown() {
  if (!calendar.nextUnlock) return;
  const left = calendar.nextUnlock - (Date.now() + calendar.clockOffset);
  const text = `🔒 ${fmtCountdown(left)}`;
  const el = $('#days .countdown');
  if (el) el.textContent = text;
  if (!state.days.length) $('#empty p').textContent = `Day 1 unlocks in ${fmtCountdown(left)}.`;
  if (left <= 0 && !unlocking) {
    unlocking = true;
    try {
      // the day page may lag a few seconds behind the unlock time
      await new Promise((r) => setTimeout(r, 3000));
      const before = state.days.length;
      await loadDays();
      if (!state.day && state.days.length > before) location.hash = `#/day/${state.days.at(-1).day}`;
    } catch (err) {
      toast(err.message);
    } finally {
      unlocking = false;
    }
  }
}
setInterval(tickCountdown, 1000);

// ------------------------------------------------------------------ day view
async function openDay(day, wantedInput) {
  await flushAll();
  try {
    state.day = await api('GET', `/api/days/${day}`);
  } catch (err) {
    toast(err.message);
    state.day = null;
  }
  renderDays();
  $('#empty').hidden = !!state.day;
  $('#workspace').hidden = !state.day;
  if (!state.day) return;

  const d = state.day;
  renderTitle();
  $('#aoc-link').href = `https://adventofcode.com/2026/day/${d.day}`;
  document.title = `Day ${pad(d.day)} · AoC 2026`;

  await monacoReady;
  await settingsReady;
  for (const sol of d.solutions) ensureModel(sol);
  const langs = d.solutions.map((x) => x.lang);
  const remembered = localStorage.getItem(`aoc.lang.${d.day}`);
  state.lang = [remembered, state.lang].find((l) => langs.includes(l)) ?? langs[0] ?? null;
  setView(savedView());
  renderPuzzle();

  // Input from the URL (#/day/N/name), else the one last selected for this day
  // (localStorage), else the one selected on the previous day, else the first.
  const has = (n) => n && d.inputs.some((i) => i.name === n);
  const rememberedInput = localStorage.getItem(`aoc.input.${d.day}`);
  selectInput([wantedInput, rememberedInput, state.input].find(has) ?? d.inputs[0]?.name ?? null);
  $('#results').replaceChildren();
}

function renderTitle() {
  const d = state.day;
  const h = $('#day-title');
  h.innerHTML = '';
  const n = document.createElement('span');
  n.className = 'n';
  n.textContent = `Day ${pad(d.day)}`;
  h.append(n, document.createTextNode(d.title ? ` — ${d.title}` : ''));
}

// ---- solutions: one Monaco model per solution file, saved on its own
const langOf = (id) => settings.languages.find((l) => l.id === id);
const TAB_SIZE = { javascript: 2, lua: 2, bash: 2 };
const modelUri = (dayId, file) => monaco.Uri.parse(`file:///days/${dayId}/${file}`);
const dirty = new Set();          // `${day}/${lang}` with unsaved changes
const savers = new Map();         // `${day}/${lang}` -> debounced save
const watched = new WeakSet();    // models with a change listener
let applyingServerCode = false;

function solutionModel(lang = state.lang, day = state.day) {
  const sol = day?.solutions.find((x) => x.lang === lang);
  return sol && monaco.editor.getModel(modelUri(day.id, sol.file));
}

function ensureModel(sol) {
  const day = state.day.day;
  const lang = langOf(sol.lang);
  const uri = modelUri(state.day.id, sol.file);
  let model = monaco.editor.getModel(uri);
  if (!model) {
    model = monaco.editor.createModel(sol.code, lang?.monaco || 'plaintext', uri);
    model.updateOptions({ tabSize: TAB_SIZE[sol.lang] || 4, insertSpaces: true });
  } else if (!dirty.has(`${day}/${sol.lang}`) && model.getValue() !== sol.code) {
    applyingServerCode = true;
    model.setValue(sol.code);
    applyingServerCode = false;
  }
  if (!watched.has(model)) {
    watched.add(model);
    model.onDidChangeContent(() => {
      if (applyingServerCode) return;
      const key = `${day}/${sol.lang}`;
      dirty.add(key);
      if (!savers.has(key)) savers.set(key, debounce(() => saveSolution(day, sol.lang, model), 800));
      savers.get(key)();
      setSaveState();
    });
  }
  return model;
}

async function saveSolution(day, lang, model) {
  const key = `${day}/${lang}`;
  if (!dirty.has(key)) return;
  dirty.delete(key);
  setSaveState('saving');
  try {
    await api('PUT', `/api/days/${day}/solutions/${lang}`, { code: model.getValue() });
    const sol = state.day?.day === day && state.day.solutions.find((x) => x.lang === lang);
    if (sol) sol.code = model.getValue();
  } catch (err) {
    dirty.add(key);
    toast('save failed: ' + err.message);
  }
  setSaveState();
}

async function flushCode() {
  await Promise.all([...savers.values()].map((s) => s.flush()));
}

function setSaveState(saving) {
  const sol = state.day?.solutions.find((x) => x.lang === state.lang);
  $('#save-state').textContent = !sol ? ''
    : saving === 'saving' ? 'saving…'
    : dirty.has(`${state.day.day}/${sol.lang}`) ? `● ${sol.file} unsaved` : `${sol.file} saved`;
}

// ------------------------------------------------------------------ inputs
function currentInput() {
  return state.day?.inputs.find((i) => i.name === state.input) || null;
}

function renderTabs() {
  const tabs = $('#input-tabs');
  const buttons = state.day.inputs.map((inp) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = inp.name;
    b.className = inp.name === state.input ? 'active' : '';
    const st = state.status[`${state.day.day}/${inp.name}`];
    const hasExp = inp.expected.part1 || inp.expected.part2;
    if (st || hasExp) {
      const dot = document.createElement('span');
      dot.className = `dot ${st || ''}`;
      dot.textContent = '●';
      dot.title = st === 'pass' ? 'passing' : st === 'fail' ? 'failing' : 'has expected values';
      b.append(dot);
    }
    if (!inp.content.trim()) b.style.opacity = 0.6;
    b.addEventListener('click', () => selectInput(inp.name));
    return b;
  });
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'add';
  add.textContent = '+ input';
  add.title = 'add a named input (e.g. example2, edge-case)';
  add.addEventListener('click', addInput);
  tabs.replaceChildren(...buttons, add);
  renderRunInputs();
}

async function selectInput(name) {
  await saveInput.flush();
  state.input = name;
  if (name && state.day) {
    localStorage.setItem(`aoc.input.${state.day.day}`, name);
    // keep the URL in sync without adding a history entry per tab click
    const hash = `#/day/${state.day.day}/${encodeURIComponent(name)}`;
    if (location.hash !== hash) history.replaceState(null, '', hash);
  }
  renderTabs();
  const inp = currentInput();
  $('#input-panel').hidden = !inp;
  if (!inp) return;
  $('#input-content').value = inp.content;
  $('#exp1').value = inp.expected.part1 ?? '';
  $('#exp2').value = inp.expected.part2 ?? '';
  // the official input's expected values are the answers adventofcode.com accepted
  const official = inp.name === 'input';
  for (const f of ['#exp1', '#exp2']) {
    $(f).readOnly = official;
    $(f).placeholder = official ? 'set when adventofcode.com accepts an answer' : '—';
    $(f).title = official ? 'answers accepted by adventofcode.com (read-only)' : '';
  }
  $('#delete-input').hidden = inp.name === 'example' || inp.name === 'input';
  $('#fetch-input').hidden = inp.name !== 'input';
  $('#input-content').placeholder = inp.name === 'input'
    ? 'paste your puzzle input here…'
    : `paste the "${inp.name}" input here…`;
  updateInputState();
}

function updateInputState() {
  const inp = currentInput();
  if (!inp) return;
  const lines = inp.content ? inp.content.replace(/\n$/, '').split('\n').length : 0;
  $('#input-state').textContent = (state.inputDirty ? '● unsaved · ' : '') +
    `${lines} line${lines === 1 ? '' : 's'}, ${inp.content.length} chars`;
}

const saveInput = debounce(async () => {
  const inp = currentInput();
  if (!state.day || !inp || !state.inputDirty) return;
  state.inputDirty = false;
  try {
    await api('PUT', `/api/days/${state.day.day}/inputs/${encodeURIComponent(inp.name)}`, {
      content: inp.content, expected: inp.expected,
    });
  } catch (err) {
    state.inputDirty = true;
    toast('save failed: ' + err.message);
  }
  updateInputState();
}, 600);

function onInputEdited() {
  const inp = currentInput();
  if (!inp) return;
  inp.content = $('#input-content').value;
  if (inp.name !== 'input') inp.expected = { part1: $('#exp1').value.trim(), part2: $('#exp2').value.trim() };
  state.inputDirty = true;
  updateInputState();
  saveInput();
}
$('#input-content').addEventListener('input', onInputEdited);
$('#exp1').addEventListener('input', () => { onInputEdited(); renderTabs(); });
$('#exp2').addEventListener('input', () => { onInputEdited(); renderTabs(); });
$('#input-content').addEventListener('keydown', (e) => {
  if (e.key === 'Tab') { // allow tabs in inputs
    e.preventDefault();
    const t = e.target;
    t.setRangeText('\t', t.selectionStart, t.selectionEnd, 'end');
    onInputEdited();
  }
});

async function addInput() {
  const name = prompt('Name for the new input (letters, digits, - and _)', 'example2');
  if (!name) return;
  if (state.day.inputs.some((i) => i.name === name)) return selectInput(name);
  try {
    await api('PUT', `/api/days/${state.day.day}/inputs/${encodeURIComponent(name)}`, { content: '' });
  } catch (err) { return toast(err.message); }
  state.day.inputs.push({ name, content: '', expected: {} });
  const rank = (n) => (n === 'example' ? 0 : n === 'input' ? 2 : 1);
  state.day.inputs.sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
  selectInput(name);
  $('#input-content').focus();
}

$('#delete-input').addEventListener('click', async () => {
  const inp = currentInput();
  if (!inp || !confirm(`Delete input "${inp.name}"?`)) return;
  state.inputDirty = false;
  await api('DELETE', `/api/days/${state.day.day}/inputs/${encodeURIComponent(inp.name)}`);
  state.day.inputs = state.day.inputs.filter((i) => i !== inp);
  selectInput(state.day.inputs[0]?.name ?? null);
});

// ------------------------------------------------------------------ adventofcode.com
const settings = { session: false, languages: [], defaultLang: null };

async function loadSettings() {
  Object.assign(settings, await api('GET', '/api/settings'));
  const b = $('#session-btn');
  b.className = settings.session ? 'set' : 'unset';
  b.textContent = settings.session ? '🔑 AoC session ✓' : '🔑 set AoC session';
  if (state.day) renderPuzzle(); // "Continue to Part Two" depends on the session
}

async function editSession() {
  if (settings.sessionFromEnv) return toast('The session comes from the AOC_SESSION env var; change it there.');
  const v = prompt(
    'adventofcode.com "session" cookie value\n' +
    '(browser devtools → Application/Storage → Cookies → adventofcode.com).\n' +
    'Leave empty to remove it.', '');
  if (v == null) return false;
  try {
    await api('PUT', '/api/settings', { session: v });
  } catch (err) { toast(err.message); return false; }
  await loadSettings();
  return true;
}
$('#session-btn').addEventListener('click', editSession);
const settingsReady = loadSettings().catch((err) => toast(err.message));

$('#fetch-input').addEventListener('click', async () => {
  const inp = currentInput();
  if (!inp || inp.name !== 'input') return;
  if (!settings.session && !(await editSession())) return;
  await saveInput.flush();
  let force = false;
  if (inp.content.trim()) {
    if (!confirm('Replace the current input with the one from adventofcode.com?')) return;
    force = true;
  }
  const btn = $('#fetch-input');
  btn.disabled = true;
  btn.textContent = '⬇ fetching…';
  try {
    const res = await api('POST', `/api/days/${state.day.day}/fetch-input`, { force });
    inp.content = res.content;
    if (state.input === 'input') $('#input-content').value = res.content;
    updateInputState();
    renderTabs();
  } catch (err) {
    toast(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '⬇ fetch from AoC';
  }
});

async function flushAll() {
  await flushCode();
  await saveInput.flush();
}

// ------------------------------------------------------------------ running
function setRunning(on) {
  document.querySelectorAll('#run-bar button').forEach((b) => { b.disabled = on; });
}

function resultCard(input, r) {
  const el = $('#tpl-result').content.firstElementChild.cloneNode(true);
  const badge = el.querySelector('.badge');
  let cls = r.status;
  let label = r.status;
  if (r.status === 'ok' && r.match === true) { cls = 'pass'; label = 'pass'; }
  else if (r.status === 'ok' && r.match === false) { cls = 'fail'; label = 'wrong'; }
  else if (r.status === 'undefined') label = 'not defined';
  else if (r.status === 'load-error') label = 'load error';
  badge.className = `badge ${cls}`;
  badge.textContent = label;
  el.querySelector('.what').textContent = `${input} · ${r.part.replace('part', 'part ')}`;
  if (r.lang && state.day?.solutions.length > 1) {
    el.querySelector('.what').after(mk('span', 'lang', langOf(r.lang)?.name || r.lang));
  }
  el.querySelector('.answer').textContent = r.answer ?? '';
  if (r.expected != null && r.match === false) {
    el.querySelector('.vs').textContent = `expected ${r.expected}`;
  }
  el.querySelector('.time').textContent = r.ms != null ? fmtMs(r.ms) : '';
  if (input === 'input' && r.status === 'ok' && r.answer) setupSubmit(el, r);
  const copy = el.querySelector('.copy');
  copy.hidden = r.answer == null;
  copy.addEventListener('click', () => navigator.clipboard.writeText(r.answer));
  const out = el.querySelector('.out');
  out.querySelector('pre').textContent = r.stdout || '';
  out.hidden = !r.stdout;
  rememberPanel(out, 'out', false);
  const err = el.querySelector('.err');
  // runners append a timing line (and rust a compile line): only show stderr when it says more
  const stderr = (r.stderr || '')
    .replace(/\n?% part\d: [\d.]+ s( cpu)?\s*$/, '')
    .replace(/^% compiled in [\d.]+ s\n?/, '')
    .trim();
  err.querySelector('pre').textContent = stderr;
  err.hidden = !stderr;
  rememberPanel(err, 'err', r.status !== 'ok');
  return el;
}

// ------------------------------------------------------------------ puzzle text
const puzzleParts = () => (state.day?.puzzle?.match(/<article/g) || []).length;
const partSolved = (part) => (state.day?.submissions || []).some((x) => x.part === part && x.result === 'correct');

// Left pane tabs: one per solution file, "+" to add a language, puzzle.
// The view (code / puzzle) is remembered per day; a day opened for the first
// time shows its puzzle.
const savedView = () => (state.day && localStorage.getItem(`aoc.view.${state.day.day}`)) || 'puzzle';

function setView(view, lang) {
  if (lang) {
    state.lang = lang;
    if (state.day) localStorage.setItem(`aoc.lang.${state.day.day}`, lang);
  }
  if (state.day) localStorage.setItem(`aoc.view.${state.day.day}`, view);
  const model = state.day && window.monaco ? solutionModel() : null;
  if (model && editor.getModel() !== model) editor.setModel(model);
  renderViewTabs(view);
  $('#puzzle').hidden = view !== 'puzzle';
  $('#editor').classList.toggle('away', view === 'puzzle' || !model);
  // no solution yet: pick a language
  const start = $('#start-pane');
  start.hidden = view !== 'code' || !!state.day?.solutions.length;
  if (!start.hidden) start.replaceChildren(mk('p', '', 'No solution for this day yet.'), languagePicker());
  if (view === 'code') editor?.focus();
  setSaveState();
  const sol = state.day?.solutions.find((x) => x.lang === state.lang);
  $('#run').textContent = sol ? `▶ Run ${sol.file}` : '▶ Run';
}

function renderViewTabs(view = savedView()) {
  const day = state.day;
  if (!day) return;
  $('#solution-tabs').replaceChildren(...day.solutions.map((sol) => {
    const b = mk('button', view === 'code' && sol.lang === state.lang ? 'active' : '', sol.file);
    b.type = 'button';
    b.title = langOf(sol.lang)?.name || sol.lang;
    b.addEventListener('click', () => setView('code', sol.lang));
    return b;
  }));
  document.querySelector('#view-tabs [data-view=puzzle]').classList.toggle('active', view === 'puzzle');
  const missing = settings.languages.filter((l) => !day.solutions.some((x) => x.lang === l.id));
  const add = $('#add-lang');
  add.hidden = !missing.length;
  add.replaceChildren(new Option('+', ''), ...missing.map((l) => new Option(l.name, l.id)));
  add.value = '';
}

async function addSolution(lang) {
  if (!lang || !state.day) return;
  try {
    const sol = await api('POST', `/api/days/${state.day.day}/solutions/${lang}`);
    const order = settings.languages.map((l) => l.id);
    state.day.solutions.push(sol);
    state.day.solutions.sort((a, b) => order.indexOf(a.lang) - order.indexOf(b.lang));
    ensureModel(sol);
    setView('code', lang);
    renderPuzzle(); // drops the "start solving in" picker
  } catch (err) { toast(err.message); }
}

// "Start solving in: Prolog · Rust · …" for a day without any solution.
function languagePicker() {
  return mk('div', 'lang-picker', mk('span', 'muted', 'Start solving in:'), ...settings.languages.map((l) => {
    const b = mk('button', '', l.name);
    b.type = 'button';
    b.title = `create solution.${l.ext}`;
    b.addEventListener('click', () => addSolution(l.id));
    return b;
  }));
}

$('#add-lang').addEventListener('change', (e) => {
  const lang = e.target.value;
  e.target.value = '';
  addSolution(lang);
});
document.querySelector('#view-tabs [data-view=puzzle]').addEventListener('click', () => setView('puzzle'));

// AoC HTML -> safe DOM: allow-listed tags/attributes only, links made absolute.
const PUZZLE_TAGS = new Set(['ARTICLE', 'H2', 'P', 'EM', 'CODE', 'PRE', 'A', 'UL', 'OL', 'LI', 'SPAN', 'BR', 'B', 'I', 'STRONG', 'SUP', 'SUB', 'DEL', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH']);
function sanitizePuzzle(html) {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  const clean = (node) => {
    const out = document.createDocumentFragment();
    for (const c of node.childNodes) {
      if (c.nodeType === Node.TEXT_NODE) { out.append(c.textContent); continue; }
      if (c.nodeType !== Node.ELEMENT_NODE) continue;
      if (!PUZZLE_TAGS.has(c.tagName)) { if (!['SCRIPT', 'STYLE'].includes(c.tagName)) out.append(clean(c)); continue; }
      const el = document.createElement(c.tagName);
      for (const attr of ['title', 'class', 'id']) if (c.hasAttribute(attr)) el.setAttribute(attr, c.getAttribute(attr));
      if (c.tagName === 'A' && c.getAttribute('href')) {
        const href = new URL(c.getAttribute('href'), `https://adventofcode.com/2026/day/${state.day.day}`);
        if (href.protocol === 'https:' || href.protocol === 'http:') {
          el.href = href.href;
          el.target = '_blank';
          el.rel = 'noopener';
        }
      }
      el.append(clean(c));
      out.append(el);
    }
    return out;
  };
  return clean(doc.body.firstChild);
}

function renderPuzzle() {
  const d = state.day;
  const parts = puzzleParts();
  $('#puzzle-parts').textContent = parts ? `${parts}/2` : '';
  const body = $('#puzzle-body');
  body.replaceChildren(...(d.sections || []).map(renderPuzzlePart));

  const actions = $('#puzzle-actions');
  actions.replaceChildren();
  const button = (label, cls, fn) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (cls) b.className = cls;
    b.addEventListener('click', fn);
    actions.append(b);
    return b;
  };
  if (!parts) {
    const note = document.createElement('span');
    note.className = 'empty-note';
    note.textContent = 'No puzzle text yet.';
    actions.append(note);
    button('⬇ download puzzle', 'cta', (e) => downloadPuzzle(e.target));
  } else if (parts < 2 && partSolved('part1') && settings.session) {
    button('⬇ Continue to Part Two', 'cta', (e) => downloadPuzzle(e.target, true));
  } else {
    button('↻ download again', '', (e) => downloadPuzzle(e.target));
  }
  $('#puzzle-start').replaceChildren(...(d.solutions.length ? [] : [languagePicker()]));
}

// <details> whose open/closed state is remembered in localStorage
function persistentDetails(key, defaultOpen, summary) {
  const det = document.createElement('details');
  const saved = localStorage.getItem(key);
  det.open = saved == null ? defaultOpen : saved === 'open';
  const sum = document.createElement('summary');
  sum.append(...[].concat(summary));
  det.append(sum);
  sum.addEventListener('click', () => localStorage.setItem(key, det.open ? 'closed' : 'open'));
  return det;
}

const mk = (tag, cls, ...children) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.append(...children);
  return e;
};

// Which input holds the example of a part (mirrors the server's fillFromPuzzle).
function exampleInputFor(sec) {
  const p1 = state.day.sections?.[0]?.example;
  return sec.part === 2 && sec.example && p1 && sec.example.trim() !== p1.trim() ? 'example2' : 'example';
}

function chip(label, title, onClick) {
  const b = mk('button', 'chip', label);
  b.type = 'button';
  b.title = title;
  b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); onClick(); });
  return b;
}

function renderPuzzlePart(sec) {
  const part = mk('section', 'puzzle-part');
  const h2 = mk('h2', '', `--- ${sec.title} ---`);
  if (sec.part === 2) h2.id = 'part2';
  part.append(h2);

  if (sec.story.length) {
    const story = persistentDetails('aoc.puzzle.story', false, 'Story');
    story.className = 'story';
    story.append(sanitizePuzzle(sec.story.join('')));
    part.append(story);
  }
  if (sec.rules.length) part.append(mk('div', 'rules', sanitizePuzzle(sec.rules.join(''))));

  const target = exampleInputFor(sec);
  const goTo = () => selectInput(target);
  const chips = [];
  if (sec.example) {
    const lines = sec.example.replace(/\n$/, '').split('\n').length;
    chips.push(chip(`📋 ${target} input (${lines} line${lines === 1 ? '' : 's'})`, `open the "${target}" input`, goTo));
  }
  if (sec.exampleAnswer) {
    chips.push(chip(`✓ ${target} part ${sec.part} = ${sec.exampleAnswer}`, `expected answer of "${target}" for part ${sec.part}`, goTo));
  }
  if (sec.explanation.length) {
    const ex = persistentDetails('aoc.puzzle.example', true, ['Example', ...chips]);
    ex.className = 'example';
    ex.append(sanitizePuzzle(sec.explanation.join('')));
    part.append(ex);
  } else if (chips.length) {
    part.append(mk('div', 'chips', ...chips));
  }

  part.append(mk('div', 'question', sanitizePuzzle(sec.question)));

  const sub = (state.day.submissions || []).find((x) => x.part === `part${sec.part}` && x.result === 'correct');
  if (sub) part.append(mk('p', 'answer-line', '★ Your puzzle answer was ', mk('code', '', sub.answer), '.'));
  return part;
}

// "% Part N: <question>" above partN/2 (same logic as server.js questionInsertions)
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
    const q = new DOMParser().parseFromString(sec.question, 'text/html').body.textContent.replace(/\s+/g, ' ').trim();
    if (!q) continue;
    const text = wrapText(`Part ${sec.part}: ${q}`, 76).map((l) => `${lang.comment} ${l}`).join('\n') + '\n';
    const head = new RegExp(lang.head.replaceAll('{N}', String(sec.part)));
    const line = lines.findIndex((l) => head.test(l));
    ins.push({ line: line < 0 ? lines.length : line, text });
  }
  return ins;
}

// Insert the question comments into every solution of the day (undoable,
// autosaved like typing).
function addQuestionComments() {
  if (!window.monaco || !state.day?.sections?.length) return;
  for (const sol of state.day.solutions) {
    const model = solutionModel(sol.lang);
    const lang = langOf(sol.lang);
    if (!model || !lang) continue;
    const ins = questionInsertions(model.getValue(), state.day.sections, lang);
    if (!ins.length) continue;
    const last = model.getLineCount();
    model.pushStackElement();
    model.pushEditOperations([], ins.map(({ line, text }) => (line >= last
      ? { range: new monaco.Range(last, model.getLineMaxColumn(last), last, model.getLineMaxColumn(last)), text: '\n\n' + text.replace(/\n$/, '') }
      : { range: new monaco.Range(line + 1, 1, line + 1, 1), text })), () => null);
    model.pushStackElement();
  }
}

async function downloadPuzzle(btn, toPart2 = false) {
  const label = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = '⬇ downloading…'; }
  try {
    const res = await api('POST', `/api/days/${state.day.day}/fetch-puzzle`);
    const d = res.day;
    // take the puzzle-related fields only (keep unsaved code/input edits)
    Object.assign(state.day, { puzzle: d.puzzle, sections: d.sections, title: d.title, submissions: d.submissions });
    // merge what the server filled in (example inputs / expected answers)
    // without dropping local edits
    for (const fresh of d.inputs) {
      const inp = state.day.inputs.find((i) => i.name === fresh.name);
      if (!inp) { state.day.inputs.push(fresh); continue; }
      if (!inp.content.trim() && fresh.content) inp.content = fresh.content;
      const local = Object.fromEntries(Object.entries(inp.expected).filter(([, v]) => v));
      inp.expected = inp.name === 'input' ? fresh.expected : { ...fresh.expected, ...local };
    }
    const rank = (n) => (n === 'example' ? 0 : n === 'input' ? 2 : 1);
    state.day.inputs.sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
    if (state.input) await selectInput(state.input); // refresh the fields
    if (res.filled?.length) toast(`from the puzzle: ${res.filled.join(', ')}`, 'info');
    addQuestionComments();
    renderTitle();
    renderPuzzle();
    renderTabs();
    loadDays();
    if (res.imported?.length) toast(`answers already accepted on adventofcode.com imported for ${res.imported.join(' & ')}`, 'info');
    if (res.sessionRejected) toast('the session cookie was rejected, only the public part was downloaded');
    if (toPart2 && res.parts < 2) toast('part two is not available yet (is part one solved?)');
    if (puzzleParts() >= 2) document.querySelectorAll('#results .submit-msg .cta').forEach((b) => b.remove());
    setView('puzzle');
    const target = toPart2 ? $('#puzzle-body #part2') : null;
    if (target) target.scrollIntoView({ block: 'start' });
  } catch (err) {
    toast(err.message);
  } finally {
    if (btn?.isConnected) { btn.disabled = false; btn.textContent = label; }
  }
}

// ------------------------------------------------------------------ submitting
const HINT = { 'too-high': ' (too high)', 'too-low': ' (too low)' };

// AoC replies contain links rendered as "[Share on …]", "[Return to …]",
// "[Continue to Part Two]": once flattened to text they are just noise.
function tidyAocMessage(text) {
  return text
    .replace(/\s*You can \[Share[^\]]*\][^.]*\./gi, '')
    .replace(/\s*\[[^\]]*\]/g, '')
    .replace(/\s+([.,;!?])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function setupSubmit(el, r) {
  const btn = el.querySelector('.submit');
  const msg = el.querySelector('.submit-msg');
  const answer = r.answer.trim();
  const subs = state.day.submissions || [];
  const show = (text, kind) => { msg.textContent = text; msg.className = `submit-msg ${kind}`; msg.hidden = false; };

  const solved = subs.find((s) => s.part === r.part && s.result === 'correct');
  const same = subs.find((s) => s.part === r.part && s.answer === answer);
  if (solved) {
    // the reply AoC gave when it was accepted (not for answers imported from the page)
    const reply = solved.message && solved.message !== 'imported from the puzzle page'
      ? tidyAocMessage(solved.message) : 'accepted by adventofcode.com';
    show(solved.answer === answer ? `★ ${reply}` : `already solved with ${solved.answer}`,
      solved.answer === answer ? 'correct' : 'info');
    addContinueButton(msg, r.part);
    return;
  }
  if (same) {
    show(`already rejected by adventofcode.com${HINT[same.hint] || ''}`, 'wrong');
    const badge = el.querySelector('.badge');
    badge.className = 'badge fail';
    badge.textContent = 'wrong';
    return;
  }
  btn.hidden = false;
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.textContent = '⇪ submitting…';
    try {
      const res = await api('POST', `/api/days/${state.day.day}/submit`, { part: r.part, answer });
      if (res.sent && (res.result === 'correct' || res.result === 'wrong')) {
        state.day.submissions = [...subs, { part: r.part, answer, result: res.result, hint: res.hint, message: res.message }];
      }
      const kind = res.result === 'correct' ? 'correct' : res.result === 'wrong' ? 'wrong' : 'info';
      show((res.result === 'correct' ? '★ ' : '') + tidyAocMessage(res.message), kind);
      if (res.result === 'correct' || res.result === 'wrong') {
        btn.hidden = true;
        onSubmitted(el, r, answer, res.result === 'correct');
      }
      if (res.result === 'correct') addContinueButton(msg, r.part);
    } catch (err) {
      show(err.message, 'wrong');
    } finally {
      btn.disabled = false;
      btn.textContent = '⇪ Submit';
    }
  });
}

// After part 1 is accepted: a button fetching the part 2 text (needs the session).
function addContinueButton(msg, part) {
  if (part !== 'part1' || puzzleParts() >= 2 || !settings.session) return;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'cta';
  b.textContent = 'Continue to Part Two';
  b.addEventListener('click', () => downloadPuzzle(b, true));
  msg.append(b);
}

// Reflect an accepted/rejected answer on the card, the tab and the expected fields.
function onSubmitted(el, r, answer, correct) {
  const badge = el.querySelector('.badge');
  badge.className = `badge ${correct ? 'pass' : 'fail'}`;
  badge.textContent = correct ? 'pass' : 'wrong';
  const inp = state.day.inputs.find((i) => i.name === 'input');
  if (correct && inp) {
    inp.expected = { ...inp.expected, [r.part]: answer };
    if (state.input === 'input') $(r.part === 'part1' ? '#exp1' : '#exp2').value = answer;
  }
  renderPuzzle();
  if (correct) loadDays().catch(() => {}); // refresh the stars in the sidebar
  if (inp) {
    const key = `${state.day.day}/input`;
    state.status[key] = correct && state.status[key] !== 'fail' ? 'pass' : 'fail';
    renderTabs();
  }
}

// Open/closed state of the output & stderr panels, persisted in localStorage.
// Until you toggle one yourself: output closed, stderr open only on failure.
function rememberPanel(details, kind, fallback) {
  const key = `aoc.panel.${kind}`;
  const saved = localStorage.getItem(key);
  details.open = saved == null ? fallback : saved === 'open';
  // Save only on user clicks (not on programmatic changes), and apply to the
  // other cards on screen so they stay consistent.
  details.querySelector('summary').addEventListener('click', () => {
    const open = !details.open; // click toggles after this handler
    localStorage.setItem(key, open ? 'open' : 'closed');
    document.querySelectorAll(`#results details.${kind}`).forEach((d) => {
      if (d !== details) d.open = open;
    });
  });
}

// Turn the errors/warnings of a run into squiggles in that solution's model.
function showDiagnostics(results, langId) {
  const lang = langOf(langId);
  const model = window.monaco && solutionModel(langId);
  if (!lang || !model) return;
  const byLine = new Map();
  const add = (severity, line, col, message) => {
    if (!line || line > model.getLineCount() || byLine.has(line)) return;
    byLine.set(line, {
      severity: severity === 'warning' ? monaco.MarkerSeverity.Warning : monaco.MarkerSeverity.Error,
      message: message || 'error',
      startLineNumber: line, startColumn: col || 1,
      endLineNumber: line, endColumn: col ? col + 1 : model.getLineMaxColumn(line),
    });
  };
  for (const r of results) {
    if (r.status === 'undefined') continue; // e.g. rust todo!(): not an error worth a squiggle
    const lines = (r.stderr || '').split('\n');
    if (lang.id === 'prolog') {
      // ERROR: [Thread main] /…/solution.pl:12:4: Syntax error: …  (+ continuation lines)
      for (let i = 0; i < lines.length; i++) {
        const m = lines[i].match(/^(ERROR|Warning):\s*(?:\[Thread [^\]]+\]\s*)?\S*solution\.pl:(\d+):(?:(\d+):)?\s*(.*)$/);
        if (!m) continue;
        let msg = m[4];
        while (i + 1 < lines.length && /^(ERROR|Warning):\s{2,}/.test(lines[i + 1])) {
          msg += (msg ? ' ' : '') + lines[++i].replace(/^(ERROR|Warning):\s+/, '');
        }
        add(m[1] === 'ERROR' ? 'error' : 'warning', Number(m[2]), m[3] ? Number(m[3]) + 1 : null, msg);
      }
      continue;
    }
    // Other languages: find "solution.<ext>" locations (file:L[:C], file(L),
    // "on line L", ": line L") and the message around them.
    const loc = new RegExp(`solution\\.${lang.ext}(?::(\\d+)(?::(\\d+))?|\\((\\d+)\\)| on line (\\d+)|: line (\\d+))`);
    const errorLine = lines.find((l) => /^\s*(\w*(Error|Exception)\b|PHP )/.test(l));
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(loc);
      if (!m) continue;
      const line = Number(m[1] || m[3] || m[4] || m[5]);
      const col = m[2] ? Number(m[2]) : null;
      const rest = lines[i].slice(m.index + m[0].length).replace(/^[:\s]+/, '');
      const above = lines.slice(0, i).reverse().find((l) => /^(error|warning)(\[\w+\])?:/i.test(l));
      let msg, severity = 'error';
      if (/^\s*-->/.test(lines[i]) && above) {                // rustc
        msg = above;
        if (/^warning/i.test(above)) severity = 'warning';
      } else if (/panicked at/.test(lines[i])) {              // rust panic: message on next line
        msg = lines[i + 1] || 'panic';
      } else if (/[a-z]{2}/i.test(rest) && !/^(in |`)/.test(rest)) { // lua, bash: message after location
        msg = rest;
      } else {                                                // js, php
        msg = errorLine || lines[i];
      }
      add(severity, line, col, msg.trim());
    }
  }
  monaco.editor.setModelMarkers(model, 'run', [...byLine.values()]);
}

function fmtMs(ms) {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(2)} s`;
}

function recordStatus(input, results) {
  const checked = results.filter((r) => r.match != null || (r.expected != null));
  if (!checked.length) return;
  state.status[`${state.day.day}/${input}`] = checked.every((r) => r.match === true) ? 'pass' : 'fail';
}

// ---- run panel: which inputs (checkboxes, saved per day) and which part
// (saved globally), one Run button / Ctrl+Enter.
const runKey = () => `aoc.run.${state.day.day}`;
const runPart = () => localStorage.getItem('aoc.lastPart') || 'both';

function runSelection() {
  const names = state.day.inputs.map((i) => i.name);
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(runKey())); } catch { /* none */ }
  const sel = Array.isArray(saved) ? saved.filter((n) => names.includes(n)) : [state.input ?? names[0]];
  return new Set(sel.filter(Boolean));
}

function setRunSelection(names) {
  localStorage.setItem(runKey(), JSON.stringify([...names]));
  renderRunInputs();
}

function renderRunInputs() {
  if (!state.day) return;
  const sel = runSelection();
  $('#run-inputs').replaceChildren(...state.day.inputs.map((inp) => {
    const label = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = sel.has(inp.name);
    cb.addEventListener('change', () => {
      const now = runSelection();
      if (cb.checked) now.add(inp.name); else now.delete(inp.name);
      setRunSelection(now);
    });
    label.append(cb, inp.name);
    const st = state.status[`${state.day.day}/${inp.name}`];
    if (st) label.append(mk('span', `dot ${st}`, '●'));
    if (!inp.content.trim()) { label.style.opacity = 0.6; label.title = 'empty input'; }
    return label;
  }));
}

document.querySelectorAll('#run-bar [data-select]').forEach((b) => b.addEventListener('click', () => {
  if (!state.day) return;
  const inputs = state.day.inputs;
  const pick = b.dataset.select === 'all' ? inputs
    : b.dataset.select === 'expected' ? inputs.filter((i) => i.expected.part1 || i.expected.part2)
    : [];
  setRunSelection(pick.map((i) => i.name));
}));

function renderRunPart() {
  document.querySelectorAll('#run-part button').forEach((b) => b.classList.toggle('active', b.dataset.part === runPart()));
}
document.querySelectorAll('#run-part button').forEach((b) => b.addEventListener('click', () => {
  localStorage.setItem('aoc.lastPart', b.dataset.part);
  renderRunPart();
}));
renderRunPart();

// Placeholder card for one (input, part) run: "queued", then "running" with a
// live timer against the timeout, then replaced by the result card.
function pendingCard(name, part, timeoutSec) {
  const badge = mk('span', 'badge queued', 'queued');
  const time = mk('span', 'time muted', '');
  const card = mk('div', 'result pending', mk('div', 'result-head', badge,
    mk('strong', 'what', `${name} · ${part.replace('part', 'part ')}`), time));
  let timer = null;
  return {
    card,
    start() {
      const t0 = performance.now();
      badge.className = 'badge running';
      badge.textContent = 'running';
      card.classList.add('active');
      const tick = () => { time.textContent = `${((performance.now() - t0) / 1000).toFixed(1)} s / ${timeoutSec} s`; };
      tick();
      timer = setInterval(tick, 100);
    },
    stop() { clearInterval(timer); },
  };
}

async function run() {
  if (!state.day) return;
  const sel = runSelection();
  const targets = state.day.inputs.filter((i) => sel.has(i.name));
  if (!targets.length) return toast('Select at least one input to run.');
  const lang = state.lang;
  if (!lang) return toast('This day has no solution yet: add one with + next to the tabs.');
  const choice = runPart();
  const parts = choice === 'both' ? ['part1', 'part2'] : [choice];
  const timeout = Number($('#timeout').value) || 60;
  await flushAll();
  setRunning(true);
  const results = $('#results');
  const jobs = targets.flatMap((inp) => parts.map((part) => ({ inp, part, ...pendingCard(inp.name, part, timeout) })));
  results.replaceChildren(...jobs.map((j) => j.card));
  results.scrollTop = 0;
  results.scrollIntoView({ block: 'nearest' });
  const all = [];
  const perInput = new Map();
  try {
    for (const job of jobs) {
      job.start();
      job.card.scrollIntoView({ block: 'nearest' });
      let res;
      try {
        res = await api('POST', `/api/days/${state.day.day}/run`, { input: job.inp.name, part: job.part, timeout, lang });
      } finally {
        job.stop();
      }
      const done = perInput.get(job.inp.name) || [];
      done.push(...res.results);
      perInput.set(job.inp.name, done);
      recordStatus(job.inp.name, done);
      all.push(...res.results);
      showDiagnostics(all, lang);
      job.card.replaceWith(...res.results.map((r) => resultCard(job.inp.name, { ...r, lang })));
      renderTabs();
    }
  } catch (err) {
    jobs.forEach((j) => j.card.isConnected && j.card.remove());
    toast(err.message);
  } finally {
    setRunning(false);
  }
}
$('#run').addEventListener('click', run);

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && state.day) {
    e.preventDefault();
    run();
  }
  if ((e.ctrlKey || e.metaKey) && e.key === 's') {
    e.preventDefault();
    flushAll();
  }
});
window.addEventListener('beforeunload', (e) => {
  if (dirty.size || state.inputDirty) { flushAll(); e.preventDefault(); }
});

// ------------------------------------------------------------------ resizable split
(() => {
  const gutter = $('#gutter');
  const side = $('#side-pane');
  const saved = localStorage.getItem('aoc.sideWidth');
  if (saved) side.style.flexBasis = saved;
  gutter.addEventListener('pointerdown', (e) => {
    gutter.setPointerCapture(e.pointerId);
    gutter.classList.add('dragging');
    const move = (ev) => {
      const rect = $('#split').getBoundingClientRect();
      const pct = Math.min(80, Math.max(20, ((rect.right - ev.clientX) / rect.width) * 100));
      side.style.flexBasis = `${pct}%`;
    };
    const up = () => {
      gutter.classList.remove('dragging');
      gutter.removeEventListener('pointermove', move);
      localStorage.setItem('aoc.sideWidth', side.style.flexBasis);
    };
    gutter.addEventListener('pointermove', move);
    gutter.addEventListener('pointerup', up, { once: true });
  });
})();

// ------------------------------------------------------------------ routing
async function route() {
  const m = location.hash.match(/^#\/day\/(\d+)(?:\/([^/]+))?/);
  if (m) {
    const day = Number(m[1]);
    const input = m[2] ? decodeURIComponent(m[2]) : null;
    // same day, other input: just switch tabs
    if (state.day?.day === day && input && state.day.inputs.some((i) => i.name === input)) {
      if (input !== state.input) await selectInput(input);
    } else {
      await openDay(day, input);
    }
  } else {
    state.day = null;
    renderDays();
    $('#empty').hidden = false;
    $('#workspace').hidden = true;
  }
}
window.addEventListener('hashchange', route);

loadDays().then(() => {
  if (!location.hash && state.days.length) {
    location.hash = `#/day/${state.days[state.days.length - 1].day}`;
  } else route();
}).catch((err) => toast(err.message));
