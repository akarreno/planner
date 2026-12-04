// Draws the current screen from state. Sections and rows are keyed by id and only touched when
// something about them changed, so the line being edited keeps its focus and caret.
import { state, LATER, linesOf, activeDays, archivedDays, templates, dayOn } from './store.js';
import { segments, kind, clock, leadDate, headTitle, today, addDays, nowMinutes, clockLabel, afterMidnight, visibleText, findAll, NUMBERED } from './parse.js';
import { h, icon } from './ui.js';

export const main = document.getElementById('main');
// finding: the planner's search bar is open; query: what's typed there (or in the archive's search);
// editing: id of the line being typed in; sel: ids of the selected lines in select mode, else null.
export const ui = { screen: 'plan', query: '', finding: false, editing: null, sel: null };
// Archive sections of done lines from days still in the planner that are folded (on this device only).
export const archFold = new Set();
const $ = id => document.getElementById(id);
const TITLES = { tpl: 'Templates', arch: 'Archive' };
const sections = new Map();   // key → <section>
const extras = {};            // non-section elements, created once

// The planner has no top bar; Templates and Archive get one with a back button.
export function go(screen, query = '') {
  ui.sel = null;
  ui.screen = screen;
  ui.finding = false;
  const sub = screen !== 'plan';
  $('title').textContent = TITLES[screen] ?? '';
  $('bar').hidden = !sub;
  $('menu').hidden = $('find').hidden = sub;
  document.body.classList.toggle('sub', sub);
  search(query);
  scrollTo(0, 0);
}

// The search bar: always on the Archive screen, opened with the search button on the planner.
export function setFinding(on) {
  ui.sel = null;
  ui.finding = on;
  search('');
  if (on) $('q').focus();
}

export function search(query) {
  ui.query = query;
  const q = $('q'), bar = $('search');
  if (q.value !== query) q.value = query;
  bar.hidden = !(ui.screen === 'arch' || ui.finding);
  document.body.classList.toggle('finding', ui.finding);
  q.placeholder = ui.screen === 'arch' ? 'Search the archive' : 'Search planner';
  $('q-done').hidden = ui.screen !== 'plan';
  render();
}

export function scrollToDate(date) {
  const day = dayOn(date) ?? activeDays().find(d => d.date > date);
  sections.get(day?.id)?.scrollIntoView({ block: 'start' });
}

// Brings the "now" line to about a third of the way down the screen; without one, today's start.
export function scrollToNow() {
  const t = today(), sec = sections.get(dayOn(t)?.id);
  const mark = sec && !sec.classList.contains('folded') &&
    (sec.querySelector('.ln.nowb') ?? (sec.querySelector('.ls.nowend') && sec.querySelector('.ls > .ln:last-child')));
  if (mark) scrollTo(0, Math.max(0, mark.getBoundingClientRect().top + scrollY - innerHeight / 3));
  else scrollToDate(t);
}

// The main color: set on the page (html[data-accent]) and remembered in a small key, so the next
// start can use it before anything else is drawn (see the script in index.html).
export const ACCENTS = {
  indigo: ['Indigo', '#2b58d4'], blue: ['Blue', '#0a6cff'], teal: ['Teal', '#0e8a8c'], green: ['Green', '#1b8a49'],
  orange: ['Orange', '#cf6208'], pink: ['Pink', '#d0306a'], gray: ['Gray', '#5b6270'],
  mono: ['Black & white', 'linear-gradient(90deg, #16181d 50%, #fff 50%)'],
};
function applyAccent() {
  const a = ACCENTS[state.prefs.accent] ? state.prefs.accent : 'indigo', root = document.documentElement;
  if ((root.dataset.accent ?? 'indigo') === a) return;
  if (a === 'indigo') delete root.dataset.accent; else root.dataset.accent = a;
  try { localStorage.setItem('planner.accent', a); } catch { /* storage blocked */ }
}

export function render() {
  applyAccent();
  const t = today();
  const finding = ui.screen === 'plan' && ui.finding && ui.query.trim();
  const list = finding ? searchSections(t) : ui.screen === 'plan' ? planSections(t) : ui.screen === 'tpl' ? tplSections() : archiveSections();
  const fresh = ui.screen === 'plan' && !state.days.size && !state.lines.size;
  const want = fresh ? [welcome()] : list.map(paintSection);
  if (finding) {
    const n = list.reduce((sum, sec) => sum + sec.entries.length, 0);
    setText($('q-count'), n ? `${n} line${n === 1 ? '' : 's'}` : '');
    if (!n) want.push(extra('empty', 'p', 'No line has that text.'));
  } else setText($('q-count'), '');
  if (ui.screen === 'plan' && !fresh && !finding && want.length === 1) want.unshift(extra('empty', 'p', 'No days planned. Open the menu and use Fill days to add the coming week from your templates.'));
  if (ui.screen === 'arch' && !want.length) want.push(extra('empty', 'p', ui.query ? 'Nothing in the archive has that text.' : 'Lines you mark done and days you archive show up here.'));
  if (ui.screen === 'tpl') want.push(extras.newTpl ??= h('button', { className: 'act add-tpl', 'data-act': 'new-tpl' }, 'New template'));
  const keep = new Set(want);
  for (const [k, el] of sections) if (!keep.has(el)) sections.delete(k);
  place(main, want);
  document.body.classList.toggle('selecting', !!ui.sel);
  healEdit();
  $('selbar').hidden = !ui.sel;
  syncFold(list);
  showHits();
}

// A line that looks edited but isn't (focus was lost without a focusout) goes back to normal.
export function healEdit() {
  for (const r of main.querySelectorAll('.ln.ed')) {
    if (r.dataset.id === ui.editing && r.firstChild === document.activeElement) continue;
    if (r.dataset.id === ui.editing) ui.editing = null;
    r.classList.remove('ed');
    r.key = null;
    r.firstChild.contentEditable = 'false';
  }
}

// Marks the searched text in the lines on screen, without touching them (CSS Custom Highlight API).
function showHits() {
  if (!globalThis.Highlight || !CSS.highlights) return;
  const ranges = [];
  if (ui.query.trim() && (ui.finding || ui.screen === 'arch')) {
    for (const tx of main.querySelectorAll('.ln .tx')) {
      const nodes = [], walk = document.createTreeWalker(tx, NodeFilter.SHOW_TEXT);
      let text = '';
      for (let n; (n = walk.nextNode());) { nodes.push([n, text.length]); text += n.data; }
      const at = i => { const k = nodes.findLastIndex(([, start]) => start <= i); return [nodes[k][0], i - nodes[k][1]]; };
      for (const [a, b] of findAll(text, ui.query)) {
        const r = document.createRange(), [last, offset] = at(b - 1);   // the match's last character
        r.setStart(...at(a));
        r.setEnd(last, offset + 1);
        ranges.push(r);
      }
    }
  }
  CSS.highlights.set('find', new Highlight(...ranges));
}

// The collapse/expand button collapses everything if anything on screen is open, else expands everything.
function syncFold(list) {
  const btn = $('fold'), mode = list.some(sec => !sec.fold) ? 'collapse' : 'expand';
  btn.hidden = !list.length;
  if (btn.dataset.mode === mode) return;
  btn.dataset.mode = mode;
  btn.setAttribute('aria-label', mode === 'collapse' ? 'Collapse all' : 'Expand all');
  btn.replaceChildren(icon(mode === 'collapse' ? 'fold' : 'unfold'));
}

// First run: nothing here yet.
const welcome = () => extras.welcome ??= h('div', { className: 'welcome' },
  h('h2', {}, 'Bring your planner over'),
  h('p', {}, 'Paste your planner note from Notes to get your days and Later list, and your weekly template to use with Fill days. Or sign in to sync from the menu, if your planner is already on another device.'),
  h('button', { className: 'primary', 'data-act': 'import' }, 'Import planner note'),
  h('button', { className: 'act', 'data-act': 'import-tpl' }, 'Import weekly template'));

function extra(key, tag, text) {
  const el = extras[key] ??= h(tag, { className: key });
  if (el.textContent !== text) el.textContent = text;
  return el;
}

// Puts `want` into box in order, moving as few nodes as possible, and drops anything else.
function place(box, want) {
  let ref = box.firstChild;
  for (const el of want) el === ref ? (ref = ref.nextSibling) : box.insertBefore(el, ref);
  while (ref) { const next = ref.nextSibling; ref.remove(); ref = next; }
}

// ---- What each screen shows ----

const hidden = l => state.prefs.hideDone && l.done;
export const counts = l => (!!l.text.trim() || l.id === ui.editing) && !hidden(l);   // a line that shows and has something in it
// How many lines the screen shows among these (at least 1): hidden done sub-items go along uncounted.
export const shownCount = lines => Math.max(1, lines.filter(counts).length);

// Visible lines of a container: skips lines inside folded parents and, if chosen, done lines (all: keep
// done lines anyway, as the Archive does).
// kids: how many lines inside a line would show when it's open (so done ones don't count while hidden).
// Folding hides only when something inside would show; otherwise there'd be no way to open it.
function outline(list, all = false) {
  const gone = l => !all && hidden(l), shows = l => (!!l.text.trim() || l.id === ui.editing) && !gone(l);
  const out = [];
  let hideBelow = -1;
  for (let i = 0; i < list.length; i++) {
    const l = list[i];
    if (hideBelow >= 0) { if (l.ind > hideBelow) continue; hideBelow = -1; }
    let end = i + 1, kids = 0;
    for (; end < list.length && list[end].ind > l.ind; end++) if (shows(list[end])) kids++;
    if (l.fold && kids) hideBelow = l.ind;
    if (!gone(l)) out.push({ l, kids });
  }
  // Hidden lines can leave blank lines that separate nothing: show at most one in a row, none at the
  // ends, and none at the start or end of a list of sub-items.
  const blank = e => !e.kids && !e.l.text.trim() && e.l.id !== ui.editing;
  const shown = [];
  for (const e of out) if (!(blank(e) && (!shown.length || blank(shown.at(-1))))) shown.push(e);
  while (shown.length && blank(shown.at(-1))) shown.pop();
  return shown.filter((e, k) => !(blank(e) && e.l.ind > 0 && (shown[k - 1].l.ind < e.l.ind || !(shown[k + 1]?.l.ind >= e.l.ind))));
}

const countOf = c => linesOf(c).filter(counts).length;

// The "now" line sits just above the next timed line. Early-morning times after late ones
// (like "< 01:00 Sleep" after dinner) count as after midnight.
function nowMark(entries) {
  const now = nowMinutes();
  let prev = null;
  for (const { l } of entries) {
    const m = afterMidnight(prev, clock(l.text));
    if (m == null) continue;
    prev = m;
    if (m > now) return { at: l.id, label: clockLabel() };
  }
  return { at: null, label: clockLabel() };
}

// Later items that start with a date also show on that day; unfinished past ones show on today.
function datedLater(list, t) {
  const byDate = new Map();
  for (let i = 0; i < list.length; i++) {
    const l = list[i];
    if (l.ind) continue;
    const date = leadDate(l.text, t);
    if (!date) continue;
    const key = date < t && !l.done ? t : date;
    let j = i + 1;
    while (j < list.length && list[j].ind > 0) j++;
    byDate.set(key, [...(byDate.get(key) ?? []), ...outline(list.slice(i, j))]);
  }
  return byDate;
}

function planSections(t) {
  const later = linesOf(LATER), dated = datedLater(later, t), tomorrow = addDays(t, 1);
  return [
    ...activeDays().map(d => {
      const entries = outline(linesOf(d.id)), past = d.date < t;
      return {
        key: d.id, kind: 'day', title: headTitle(d.date), fold: d.fold, entries, count: countOf(d.id),
        chip: d.date === t ? 'Today' : d.date === tomorrow ? 'Tomorrow' : past ? 'Past' : '',
        pill: past && ['Archive', 'archive'], now: d.date === t && nowMark(entries), from: dated.get(d.date),
      };
    }),
    { key: LATER, kind: 'later', title: 'Later', fold: state.prefs.laterFold, entries: outline(later), count: countOf(LATER) },
  ];
}

const tplSections = () => templates().map(tp =>
  ({ key: tp.id, kind: 'tpl', title: tp.name, fold: tp.fold, entries: outline(linesOf(tp.id)), count: countOf(tp.id) }));

const hit = l => findAll(visibleText(l.text), ui.query).length > 0;

// The Archive, newest day first: archived days in full (done lines too, struck through), and the lines
// marked done on days still in the planner and in Later, which show here as soon as they're done.
function archiveSections() {
  const q = ui.query.trim(), t = today();
  const days = [...archivedDays(), ...activeDays()].sort((a, b) => b.date.localeCompare(a.date));
  const texted = lines => lines.filter(l => l.text.trim()).length;
  const section = (d, lines) => {
    if (!lines.length || (q && !lines.some(hit))) return [];
    if (d.arch) return [{ key: d.id, kind: 'arch', title: headTitle(d.date), fold: !q && d.fold, ro: true, pill: ['Restore', 'restore'], entries: outline(lines, true), count: texted(lines) }];
    const key = `done-${d.id}`;
    return [{ key, kind: 'done', title: d.title ?? headTitle(d.date), chip: d.date === t ? 'Today' : d.date ? 'In planner' : '', fold: !q && archFold.has(key), ro: true, entries: doneOnly(linesOf(d.id)), count: texted(lines) }];
  };
  return [
    ...days.flatMap(d => section(d, d.arch ? linesOf(d.id) : linesOf(d.id).filter(l => l.done))),
    ...section({ id: LATER, title: 'Later' }, linesOf(LATER).filter(l => l.done)),
  ];
}

// The done lines of a day or Later: a done line sits under the nearest done line it belongs to, or at
// the left edge when none of the lines it belongs to is done.
function doneOnly(list) {
  const above = [], out = [];   // above: the lines this one sits inside, as { ind, done, at (shown indent) }
  for (const l of list) {
    while (above.length && above.at(-1).ind >= l.ind) above.pop();
    const up = above.findLast(x => x.done), ind = up ? up.at + 1 : 0;
    above.push({ ind: l.ind, done: l.done, at: ind });
    if (l.done) out.push({ l: ind === l.ind ? l : { ...l, ind }, kids: 0 });
  }
  return out;
}

// Planner search: only the matching lines, under their day (or Later), then archived days. Done lines
// count too. Results can't be edited here: tapping one goes to it in the planner.
function searchSections(t) {
  const found = (key, kind, title, chip, lines) => {
    const entries = lines.filter(hit).map(l => ({ l, kids: 0 }));
    return entries.length ? [{ key, kind, title, chip, ro: true, entries, count: entries.length }] : [];
  };
  return [
    ...activeDays().flatMap(d => found(d.id, 'day', headTitle(d.date), d.date === t ? 'Today' : '', linesOf(d.id))),
    ...found(LATER, 'later', 'Later', '', linesOf(LATER)),
    ...archivedDays().flatMap(d => found(d.id, 'arch', headTitle(d.date), 'Archived', linesOf(d.id))),
  ];
}

// ---- Sections ----

function makeSection() {
  const el = h('section', { className: 'day' },
    h('div', { className: 'dh' },
      h('button', { className: 'dt', 'data-act': 'fold-sec' }, icon('chev'), h('h2'), h('span', { className: 'chip' }), h('span', { className: 'cnt' })),
      h('button', { className: 'pill' }),
      h('button', { className: 'ib sm', 'data-act': 'sec-menu', 'aria-label': 'Options' }, icon('more'))),
    h('div', { className: 'ls' }),
    h('div', { className: 'fl' }, h('div', { className: 'fl-h' }, 'From Later'), h('div', { className: 'mls' })),
    h('div', { className: 'end', 'data-act': 'append' }));
  el.rows = new Map();
  el.mirrors = new Map();
  return el;
}

const setText = (el, s) => { if (el.textContent !== s) el.textContent = s; };

function paintSection(s) {
  let el = sections.get(s.key);
  if (!el) sections.set(s.key, el = makeSection());
  el.dataset.c = s.key;
  el.dataset.kind = s.kind;
  const cl = el.classList;
  cl.toggle('folded', !!s.fold);
  cl.toggle('ro', !!s.ro);
  cl.toggle('today', s.chip === 'Today');
  cl.toggle('empty', !s.entries.length);
  const [head, ls, fl, end] = el.children, [dt, pill, menu] = head.children, [, title, chip, cnt] = dt.children;
  menu.hidden = s.kind === 'done';   // done lines from a planner day: that day's menu belongs to the planner
  setText(title, s.title);
  setText(chip, s.chip ?? '');
  chip.classList.toggle('past', s.chip === 'Past');
  setText(cnt, s.fold && s.count ? String(s.count) : '');
  setText(pill, s.pill ? s.pill[0] : '');
  pill.dataset.act = s.pill ? s.pill[1] : '';
  end.hidden = !!s.ro;
  fl.hidden = !s.from?.length;
  if (s.fold) return el;
  syncRows(ls, el.rows, s.entries, s.now);
  if (s.from?.length) syncRows(fl.lastChild, el.mirrors, s.from, null, true);
  const endNow = s.now && !s.now.at;
  ls.classList.toggle('nowend', !!endNow);
  if (endNow) ls.dataset.now = s.now.label; else delete ls.dataset.now;
  return el;
}

// ---- Rows ----

function syncRows(box, cache, entries, now, mirror) {
  const want = entries.map(e => {
    let row = cache.get(e.l.id);
    if (!row) cache.set(e.l.id, row = h('div', { className: 'ln' }, h('div', { className: 'tx' })));
    paintRow(row, e, now, mirror);
    return row;
  });
  if (cache.size > want.length) { const keep = new Set(want); for (const [id, row] of cache) if (!keep.has(row)) cache.delete(id); }
  place(box, want);
}

function paintRow(row, { l, kids }, now, mirror) {
  const k = kind(l.text), cl = row.classList, isNow = now?.at === l.id;
  row.dataset.id = l.id;
  cl.toggle('mir', !!mirror);
  cl.toggle('blank', k === 'blank');
  cl.toggle('head', k === 'head');
  cl.toggle('done', l.done);
  cl.toggle('bul', l.ind > 0 && k !== 'blank' && !NUMBERED.test(l.text));
  cl.toggle('par', kids > 0);
  cl.toggle('folded', kids > 0 && l.fold);
  cl.toggle('nowb', isNow);
  cl.toggle('sel', !!ui.sel?.has(l.id));
  if (isNow) row.dataset.now = now.label; else if (row.dataset.now) delete row.dataset.now;
  if (row.ind !== l.ind) { row.ind = l.ind; row.style.setProperty('--i', l.ind); }
  // The line being edited shows its raw text; everything else is redrawn only when its text changed.
  if (!cl.contains('ed') && row.key !== l.text) { row.key = l.text; paintText(row.firstChild, l.text); }
  const foldKey = kids ? `${kids}${l.fold ? '+' : '-'}` : '';
  if (row.foldKey !== foldKey) {
    row.foldKey = foldKey;
    row.querySelector('.fd')?.remove();
    if (kids) row.append(h('button', { className: 'fd', 'data-act': 'fold', 'aria-label': l.fold ? 'Expand' : 'Collapse' },
      l.fold ? h('span', {}, String(kids)) : null, icon('chev')));
  }
}

// Web links open in a new tab; app links (a note, a shortcut) open their app.
const link = (href, label) => href ? h('a', { href, target: /^https?:/i.test(href) ? '_blank' : null, rel: 'noopener' }, label) : label;

// Styled stretches get a span with a class per style (fb fi fu fs); highlights are <mark data-c="color">.
function paintText(tx, text) {
  const parts = [];
  for (const { k, s, label, href, f, hl } of segments(text)) {
    if (k === 'f') continue;
    let node = k === 'l' ? link(href, label) : k === 'u' ? link(s, s) : k ? h('span', { className: 's-' + k }, s) : s;
    if (f) node = h('span', { className: [...f].map(x => 'f' + x).join(' ') }, node);
    if (hl) node = h('mark', { 'data-c': hl }, node);
    parts.push(node);
  }
  tx.replaceChildren(...parts);
}
