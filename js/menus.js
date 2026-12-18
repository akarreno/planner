// Sheets and undoable actions: menus, Fill days, Move to, import, copy, and the sync account.
import {
  state, LATER, accent, setAccent, tx, tidy, canUndo, canRedo, restoreCopy, update, add, remove, uid, setPref, linesOf, moveBlock, moveLines, removeLines, removeDay,
  fillDays, replacePlanner, copyLines, liveRows, addToPlanner, importTemplateList, activeDays, archivedDays, templates, dayOn, ensureDay,
} from './store.js';
import { dayTitle, shortDay, today, addDays, weekday, importNote, importTemplates, exportText, linesText, safeUrl, clock, shiftTime } from './parse.js';
import { go, scrollToDate, shownCount, ACCENTS } from './view.js';
import { undoLast, redoLast } from './edit.js';
import { startSelect } from './select.js';
import { unpack } from './backup.js';
import { h, sheet, choose, closeSheet, toast, pasteWithLinks } from './ui.js';

const undoable = (message, fn) => toast(message, tx(fn));
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const moved = lines => (shownCount(lines) === 1 ? 'Moved' : `Moved ${shownCount(lines)} lines`);

// ---- Lines ----

export function toggleDone(line) {
  const undo = tx(() => update(state.lines, line.id, { done: !line.done }));
  if (state.prefs.hideDone && !line.done) toast('Marked done', undo);
}

export const removeWithUndo = lines => undoable(shownCount(lines) > 1 ? `Deleted ${plural(shownCount(lines), 'line')}` : 'Deleted line', () => {
  removeLines(lines);
  new Set(lines.map(l => l.c)).forEach(c => tidy(c));
});

// Marks lines done, or not done when they all are already, as one undoable step.
export function setDone(lines) {
  const done = !lines.every(l => l.done);
  undoable(`Marked ${plural(shownCount(lines), 'line')} ${done ? 'done' : 'not done'}`, () => lines.forEach(l => update(state.lines, l.id, { done })));
}

// The next day for a line: the day after its own (today, for a line on a past day), or tomorrow
// for a Later line. Template lines have none.
function nextDay(l) {
  const t = today(), day = state.days.get(l.c);
  if (day) { const d = addDays(day.date, 1); return d < t ? t : d; }
  return l.c === LATER ? addDays(t, 1) : null;
}
const dayName = d => (d === today() ? 'Today' : d === addDays(today(), 1) ? 'Tomorrow' : dayTitle(d));

// How the next-day action reads for these lines ({ label, hint, date }), or null if some line has no next day.
export function nextAction(lines) {
  const dates = new Set(lines.map(nextDay));
  if (!dates.size || dates.has(null)) return null;
  if (dates.size > 1) return { label: 'Next day', hint: '', date: null };
  const [d] = dates;
  return { label: d === today() || d === addDays(today(), 1) ? dayName(d) : 'Next day', hint: shortDay(d), date: d };
}

// Moves each line to its next day, placed by its time, as one undoable step.
export function moveNext(lines) {
  const byDate = Map.groupBy(lines, nextDay);
  undoable(`${moved(lines)} to ${byDate.size > 1 ? 'the next day' : dayName([...byDate.keys()][0])}`, () => {
    for (const [date, group] of byDate) moveLines(group, ensureDay(date).id);
  });
}

// Move to: the next day as the big button, then today and the planned days ahead, Later, or any date.
// Timed lines land in time order. done runs once the lines have moved.
export function moveSheet(lines, done = () => {}) {
  const t = today(), next = nextAction(lines), from = new Set(lines.map(l => l.c));
  const here = from.size === 1 ? [...from][0] : null, hereDate = state.days.get(here)?.date;
  const to = (target, label) => { done(); undoable(`${moved(lines)} to ${label}`, () => moveLines(lines, target === LATER ? LATER : ensureDay(target).id)); };
  const dates = [...new Set([t, addDays(t, 1), ...activeDays().map(d => d.date).filter(d => d >= t)])].sort()
    .filter(d => d !== hereDate && d !== next?.date);
  const other = h('input', { type: 'date', id: 'move-date', 'aria-label': 'Another date', onchange: e => { if (e.target.value) { closeSheet(); to(e.target.value, dayTitle(e.target.value)); } } });
  choose('Move to', [
    next && { label: next.label, hint: next.hint, primary: true, run: () => { done(); moveNext(lines); } },
    ...dates.map(d => ({ label: d === t ? 'Today' : d === addDays(t, 1) ? 'Tomorrow' : shortDay(d), hint: d === t || d === addDays(t, 1) ? shortDay(d) : '', run: () => to(d, dayName(d)) })),
    here !== LATER && { label: 'Later', run: () => to(LATER, 'Later') },
  ], h('label', { className: 'field' }, 'Another date', other));
}

// Copy… for selected lines: as text for another app, or onto other days. done runs when one is chosen.
// Lines that are done aren't copied.
export function copySheet(lines, done = () => {}) {
  const rows = liveRows(lines).filter(r => r.text.trim());
  if (!rows.length) return toast('Nothing to copy: those lines are done.');
  const n = plural(rows.length, 'line');
  choose('Copy', [
    { label: 'Copy as text', hint: n, run: () => { done(); copy(linesText(rows)); } },
    { label: 'Copy to days…', hint: n, run: () => copyToDays(lines, rows.length, done) },
  ]);
}

// Time…: moves the times of the selected lines earlier or later (5, 10, 20, 30 min or 1 h), a step per tap,
// each its own undo; taps add up, so 5 + 10 makes 15.
// With "Also move everything after these", the timed lines after the last selected one in each day move too.
// Times past midnight wrap and stay on the same day. done runs when the sheet's Done is tapped.
export function timeSheet(lines, done = () => {}) {
  const ids = lines.map(l => l.id);
  const after = h('input', { type: 'checkbox', checked: state.prefs.shiftAfter, onchange: e => setPref('shiftAfter', e.target.checked) });
  const preview = h('p', { className: 'note' }), status = h('span', { className: 'hint' });
  const steps = [];   // undo for each tap, newest last (the toast would sit behind this sheet)
  const back = h('button', { className: 'done-btn', disabled: true, onclick: () => { steps.pop()?.(); back.disabled = !steps.length; status.textContent = 'Undone'; show(); } }, 'Undo');
  const affected = () => {
    const picked = ids.map(id => state.lines.get(id)).filter(Boolean), set = new Set(picked.map(l => l.id));
    if (after.checked) for (const c of new Set(picked.map(l => l.c))) {
      const list = linesOf(c), last = Math.max(...list.map((l, i) => (set.has(l.id) ? i : -1)));
      for (const l of list.slice(last + 1)) set.add(l.id);
    }
    return [...set].map(id => state.lines.get(id)).filter(Boolean);
  };
  const show = () => {
    const first = ids.map(id => state.lines.get(id)).find(l => l && clock(l.text) != null);
    preview.textContent = first ? `Now: ${first.text}` : 'None of the selected lines starts with a time.';
  };
  const amount = d => (Math.abs(d) >= 60 ? `${Math.abs(d) / 60} h` : `${Math.abs(d)} min`);
  const shift = d => {
    const timed = affected().filter(l => clock(l.text) != null);
    const untimed = ids.map(id => state.lines.get(id)).filter(l => l?.text.trim() && clock(l.text) == null).length;   // blank lines don't count
    if (!timed.length) { status.textContent = 'None of these lines starts with a time.'; return; }
    const note = untimed ? ` · ${plural(untimed, 'line')} without a time` : '';
    steps.push(tx(() => timed.forEach(l => update(state.lines, l.id, { text: shiftTime(l.text, d) }))));
    back.disabled = false;
    status.textContent = `Moved ${plural(timed.length, 'line')} ${amount(d)} ${d > 0 ? 'later' : 'earlier'}${note}`;
    show();
  };
  const row = steps => h('div', { className: 'shift-row' }, steps.map(d => h('button', { className: 'act shift', onclick: () => shift(d) }, `${d > 0 ? '+' : '−'}${Math.abs(d) >= 60 ? Math.abs(d) / 60 + 'h' : Math.abs(d)}`)));
  sheet('Move times',
    h('p', { className: 'field' }, 'Earlier'), row([-5, -10, -20, -30, -60]),
    h('p', { className: 'field' }, 'Later'), row([5, 10, 20, 30, 60]),
    h('label', { className: 'fill-row check' }, after, h('span', {}, 'Also move everything after these, that day')),
    preview,
    h('div', { className: 'shift-status' }, status, back),
    h('button', { className: 'primary', onclick: () => { closeSheet(); done(); } }, 'Done'));
  show();
}

// A list of the next two weeks with a checkbox each; the lines are added to every ticked day, placed by time.
function copyToDays(lines, count, done) {
  const t = today(), dates = Array.from({ length: 14 }, (_, k) => addDays(t, k));
  const boxes = dates.map(d => h('input', { type: 'checkbox', value: d, onchange: draw }));
  const go = h('button', { className: 'primary', disabled: true }, 'Copy');
  function draw() {
    const n = boxes.filter(b => b.checked).length;
    go.disabled = !n;
    go.textContent = n ? `Copy to ${plural(n, 'day')}` : 'Copy';
  }
  go.onclick = () => {
    const picked = boxes.filter(b => b.checked).map(b => b.value);
    closeSheet();
    done();
    undoable(`Copied ${plural(count, 'line')} to ${plural(picked.length, 'day')}`, () => picked.forEach(d => copyLines(lines, ensureDay(d).id)));
  };
  sheet('Copy to days', h('p', { className: 'note' }, `${plural(count, 'line')}, not done. Lines with a time go in time order; the rest at the start of the day.`),
    h('div', { className: 'fill-rows' }, dates.map((d, k) => h('label', { className: 'fill-row check' }, boxes[k], h('span', {}, shortDay(d)),
      h('span', { className: 'hint' }, d === t ? 'Today' : d === addDays(t, 1) ? 'Tomorrow' : dayOn(d) ? '' : 'Not planned yet')))), go);
}

// save(label, url) gets url null for "Remove link".
export function linkSheet({ label, url }, save) {
  const text = h('input', { id: 'link-text', value: label, placeholder: 'Text to show', autocomplete: 'off' });
  const addr = h('input', { id: 'link-url', value: url, inputMode: 'url', placeholder: 'https://… or an app link', autocapitalize: 'off', autocomplete: 'off' });
  const msg = h('p', { className: 'note err', hidden: true }, 'That isn’t an address. Paste a web address like https://… or an app link.');
  const submit = e => {
    e.preventDefault();
    const u = safeUrl(addr.value);
    if (!u) { msg.hidden = false; return; }
    closeSheet();
    save(text.value.trim(), u);
  };
  sheet(url ? 'Edit link' : 'Add link', h('form', { className: 'stack', onsubmit: submit },
    h('label', { className: 'field' }, 'Text', text), h('label', { className: 'field' }, 'Address', addr), msg,
    h('button', { className: 'primary', type: 'submit' }, 'Save'),
    url && h('button', { className: 'act danger', type: 'button', onclick: () => { closeSheet(); save(text.value.trim() || url, null); } }, 'Remove link')));
  (label ? addr : text).focus();
}

// ---- Days ----

export const archive = day => undoable(`Archived ${dayTitle(day.date)}`, () => update(state.days, day.id, { arch: true, fold: true }));

export function restore(day) {
  undoable(`Restored ${dayTitle(day.date)}`, () => {
    const existing = dayOn(day.date);
    if (!existing) return update(state.days, day.id, { arch: false, fold: false });
    const lines = linesOf(day.id);   // the date is planned again: merge into it
    if (lines.length) moveBlock(lines, existing.id, linesOf(existing.id).length);
    remove(state.days, day.id);
  });
}

export function dayMenu(day) {
  choose(dayTitle(day.date), [
    day.arch ? { label: 'Restore to planner', run: () => restore(day) } : { label: 'Archive day', run: () => archive(day) },
    { label: 'Copy as text', run: () => copy(exportText([{ title: dayTitle(day.date), lines: linesOf(day.id) }])) },
    { label: 'Delete day', danger: true, run: () => undoable(`Deleted ${dayTitle(day.date)}`, () => removeDay(day)) },
  ]);
}

export const laterMenu = () => choose('Later', [
  { label: 'Copy as text', run: () => copy(exportText([{ title: 'Later:', lines: linesOf(LATER) }])) },
]);

export function fillSheet() {
  const t = today(), days = activeDays(), tpls = templates();
  const start = h('input', { type: 'date', id: 'fill-start', value: days.length ? addDays(days.at(-1).date, 1) : t });
  const count = h('select', { id: 'fill-count' }, Array.from({ length: 14 }, (_, i) => h('option', { value: i + 1 }, plural(i + 1, 'day'))));
  count.value = '7';
  const rows = h('div', { className: 'fill-rows' });
  const addBtn = h('button', { className: 'primary' });
  const draw = () => {
    const from = start.value || t;
    rows.replaceChildren(...Array.from({ length: +count.value }, (_, k) => {
      const date = addDays(from, k), label = h('span', {}, shortDay(date));
      if (dayOn(date)) return h('div', { className: 'fill-row' }, label, h('span', { className: 'hint' }, 'Already planned'));
      const pick = h('select', { id: `fill-${date}`, 'data-date': date, 'aria-label': `Template for ${dayTitle(date)}` },
        tpls.map(tp => h('option', { value: tp.id }, tp.name)), h('option', { value: '' }, 'Blank day'));
      pick.value = tpls.find(tp => tp.name.toLowerCase() === weekday(date).toLowerCase())?.id ?? '';
      return h('div', { className: 'fill-row' }, label, pick);
    }));
    const n = rows.querySelectorAll('select').length;
    addBtn.textContent = n ? `Add ${plural(n, 'day')}` : 'Nothing to add';
    addBtn.disabled = !n;
  };
  start.onchange = count.onchange = draw;
  addBtn.onclick = () => {
    const plan = [...rows.querySelectorAll('select')].map(s => ({ date: s.dataset.date, tpl: s.value || null }));
    closeSheet();
    undoable(`Added ${plural(plan.length, 'day')}`, () => fillDays(plan));
    requestAnimationFrame(() => scrollToDate(plan[0].date));
  };
  draw();
  sheet('Fill days', h('div', { className: 'pair' }, h('label', { className: 'field' }, 'Start', start), h('label', { className: 'field' }, 'Days', count)), rows, addBtn);
}

// ---- Templates ----

function nameSheet(title, value, save) {
  const input = h('input', { id: 'tpl-name', value, placeholder: 'Template name', autocomplete: 'off' });
  const ok = () => { const name = input.value.trim(); if (name) { closeSheet(); save(name); } };
  input.onkeydown = e => { if (e.key === 'Enter') ok(); };
  sheet(title, h('label', { className: 'field' }, 'Name', input), h('button', { className: 'primary', onclick: ok }, 'Save'));
  input.focus();
}

export const newTemplate = () => nameSheet('New template', '', name =>
  undoable(`Added ${name}`, () => add(state.tpls, { id: uid(), name, pos: (templates().at(-1)?.pos ?? 0) + 1, fold: false })));

export const tplMenu = tp => choose(tp.name, [
  { label: 'Rename', run: () => nameSheet('Rename template', tp.name, name => update(state.tpls, tp.id, { name })) },
  { label: 'Copy as text', run: () => copy(exportText([{ title: tp.name, lines: linesOf(tp.id) }])) },
  { label: 'Delete template', danger: true, run: () => undoable(`Deleted ${tp.name}`, () => { removeLines(linesOf(tp.id)); remove(state.tpls, tp.id); }) },
]);

// ---- Sync account ----

// on: sync is set up here; fb: the Firebase connection, once loaded; user: { uid, email } or null;
// status: what sync last reported ({ pending, sending, first, offline, error }); backupError: the last
// failed daily backup, if any.
let account = { on: false, fb: null, user: null, status: null };

export function setAccount(next) {
  account = { status: null, backupError: null, ...next };
  const s = account.status, dot = document.getElementById('dot');
  dot.hidden = !s || !(s.error || (s.offline && s.pending));
  dot.classList.toggle('bad', !!s?.error);
}

function syncHint() {
  const { fb, user, status: s } = account;
  if (!fb) return 'Connecting…';
  if (!user) return 'Sign in';
  if (!s || s.first) return 'Connecting…';
  if (s.error) return 'Problem';
  if (s.pending) return s.offline ? `Offline, ${plural(s.pending, 'change')} waiting` : 'Sending…';
  return s.offline ? 'Offline' : 'Up to date';
}

function signInSheet() {
  const email = h('input', { id: 'sign-email', type: 'email', autocomplete: 'username', placeholder: 'Email', autocapitalize: 'off' });
  const password = h('input', { id: 'sign-password', type: 'password', autocomplete: 'current-password', placeholder: 'Password' });
  const msg = h('p', { className: 'note', hidden: true });
  const say = (text, bad) => { msg.textContent = text; msg.classList.toggle('err', bad); msg.hidden = false; };
  const submit = h('button', { className: 'primary', type: 'submit' }, 'Sign in');
  const form = h('form', { className: 'stack', onsubmit: async e => {
    e.preventDefault();
    submit.disabled = true;
    msg.hidden = true;
    try {
      await account.fb.signIn(email.value.trim(), password.value);
      closeSheet();
      toast('Signed in. Syncing…');
    } catch (err) {
      say(/invalid|wrong|not-found|credential/.test(err.code ?? '') ? 'That email and password don’t match an account.'
        : /network/.test(err.code ?? '') ? 'No connection. Try again when you’re online.' : err.message, true);
      submit.disabled = false;
    }
  } }, h('label', { className: 'field' }, 'Email', email), h('label', { className: 'field' }, 'Password', password), msg, submit,
  // New accounts start without a password the person knows: this email lets them choose one.
  h('button', { className: 'act', type: 'button', onclick: async () => {
    if (!email.value.trim()) return say('Type your email above first.', true);
    try {
      await account.fb.resetPassword(email.value.trim());
      say('If that email has an account, a link to set your password is on its way. Check spam too.', false);
    } catch (err) {
      say(/network/.test(err.code ?? '') ? 'No connection. Try again when you’re online.' : /invalid-email/.test(err.code ?? '') ? 'That email address isn’t valid.' : err.message, true);
    }
  } }, 'Set or reset password'));
  sheet('Sign in to sync', h('p', { className: 'note' }, 'Sign in on the device that has your planner first; other devices then load it.'), form);
  email.focus();
}

function accountSheet() {
  const { user, status: s } = account;
  choose('Sync', [
    { label: 'Sign out', danger: true, run: () => account.fb.signOut().then(() => toast('Signed out. The planner stays on this device.')) },
  ], h('p', { className: 'note' }, `Signed in as ${user.email}. ${syncHint()}.`), s?.error ? h('p', { className: 'note err' }, s.error) : null);
}

// ---- Backups ----

const backupProblem = e => e?.code === 'permission-denied'
  ? 'Backups need the updated Firestore rules. In Firebase → Firestore → Rules, paste the new rules and tap Publish.'
  : /offline|unavailable|network/i.test(e?.code ?? e?.message ?? '') ? 'Backups need a connection. Try again when you’re online.' : e?.message ?? String(e);

async function backupsSheet() {
  const api = account.fb.backend(account.user.uid).backups;
  sheet('Backups', h('p', { className: 'note' }, 'Loading…'));
  let dates;
  try { dates = await api.list(); } catch (e) { return sheet('Backups', h('p', { className: 'note err' }, backupProblem(e))); }
  const about = h('p', { className: 'note' }, 'A copy of your planner is saved each day you use the app while signed in, and the last 30 days are kept. Tap a day to go back to it.');
  const failed = account.backupError && h('p', { className: 'note err' }, `Today’s backup didn’t save: ${backupProblem(account.backupError)}`);
  if (!dates.length) return sheet('Backups', h('p', { className: 'note' }, 'No backups yet. The first one is saved the next time the app syncs.'), failed);
  choose('Backups', [...dates].reverse().map(d => ({ label: dayTitle(d), hint: d === today() ? 'Today' : '', run: () => restoreSheet(api, d) })), about, failed);
}

function restoreSheet(api, date) {
  const ok = h('button', { className: 'primary', onclick: async () => {
    ok.disabled = true;
    try {
      const copy = await unpack(await api.load(date));
      closeSheet();
      toast(`Planner restored to ${dayTitle(date)}`, restoreCopy(copy), 'Undo', 10_000);
    } catch (e) {
      closeSheet();
      toast(`Couldn’t restore: ${backupProblem(e)}`);
    }
  } }, 'Restore');
  sheet(`Restore ${dayTitle(date)}?`,
    h('p', { className: 'note' }, 'Your days, Later list, templates and archive go back to how they were in that backup, on all your devices. You can undo right after.'), ok);
}

// ---- App ----

// The main color of the app, on all your devices. Black & white and Gray use no color at all.
function colorSheet() {
  choose('Color', Object.entries(ACCENTS).map(([key, [label, swatch]]) =>
    ({ label, swatch, checked: accent() === key, run: () => setAccent(key) })));
}

export const mainMenu = () => choose('Planner', [
  canUndo() && { label: 'Undo last change', run: undoLast },
  canRedo() && { label: 'Redo', run: redoLast },
  { label: 'Select lines', run: startSelect },
  { label: 'Fill days…', run: fillSheet },
  { label: 'Templates', hint: String(templates().length), run: () => go('tpl') },
  { label: 'Archive', hint: String(archivedDays().length), run: () => go('arch') },
  { label: 'Show done lines', checked: !state.prefs.hideDone, run: () => setPref('hideDone', !state.prefs.hideDone) },
  { label: 'Color', hint: ACCENTS[accent()]?.[0] ?? 'Indigo', run: colorSheet },
  account.on && { label: 'Sync', hint: syncHint(), run: () => (!account.fb ? toast('Still connecting. Try again in a moment.') : account.user ? accountSheet() : signInSheet()) },
  account.user && { label: 'Backups', hint: account.backupError ? 'Problem' : '', run: backupsSheet },
  { label: 'Import planner note…', run: importSheet },
  { label: 'Import weekly template…', run: importTemplatesSheet },
  { label: 'Copy everything as text', run: () => copy(allText()) },
], account.on ? null : h('p', { className: 'note' }, 'Saved on this device only. Sync isn’t set up here.'));

const allText = () => exportText([
  ...activeDays().map(d => ({ title: dayTitle(d.date), lines: linesOf(d.id) })),
  { title: 'Later:', lines: linesOf(LATER) },
]);

// Import adds to the planner by default; replacing everything is the second, red button.
export function importSheet() {
  const text = h('textarea', { id: 'import-text', placeholder: 'Paste the note here', onpaste: pasteWithLinks });
  const addBtn = h('button', { className: 'primary', disabled: true }, 'Add to planner');
  const replaceBtn = h('button', { className: 'act danger', disabled: true }, 'Replace the whole planner');
  const parse = () => importNote(text.value, { base: today() });
  text.oninput = () => {
    const { days, later } = parse(), n = days.length || later.length;
    addBtn.disabled = replaceBtn.disabled = !n;
    addBtn.textContent = n ? `Add ${[days.length && plural(days.length, 'day'), later.length && 'Later lines'].filter(Boolean).join(' and ')}` : 'Add to planner';
  };
  addBtn.onclick = () => { const parsed = parse(); closeSheet(); undoable('Added to the planner', () => addToPlanner(parsed)); };
  replaceBtn.onclick = () => { const parsed = parse(); closeSheet(); undoable('Planner replaced', () => replacePlanner(parsed)); };
  sheet('Import planner note',
    h('p', { className: 'note' }, 'A line like “Thursday October 1” starts a day; lines before the first day go to today, and everything after “Later:” goes to Later. Adding puts the lines at the end of each day, creating days that don’t exist yet.'),
    text, addBtn, replaceBtn);
}

export function importTemplatesSheet() {
  const text = h('textarea', { id: 'import-tpl-text', placeholder: 'Paste the weekly template note here', onpaste: pasteWithLinks });
  const importBtn = h('button', { className: 'primary', disabled: true }, 'Import templates');
  text.oninput = () => {
    const n = importTemplates(text.value).length;
    importBtn.disabled = !n;
    importBtn.textContent = n ? `Import ${plural(n, 'template')}` : 'Import templates';
  };
  importBtn.onclick = () => { const list = importTemplates(text.value); closeSheet(); undoable(`Imported ${plural(list.length, 'template')}`, () => importTemplateList(list)); };
  sheet('Import weekly template',
    h('p', { className: 'note' }, 'A line with just a weekday name, like “Monday”, starts a template. A template with the same name is replaced; your other templates stay. Fill days picks the template named like each day.'),
    text, importBtn);
}

// Clipboard writes must start inside the tap that asked for them.
function copy(text) {
  const fallback = () => sheet('Copy text', h('textarea', { id: 'copy-text', readOnly: true, value: text, onfocus: e => e.target.select() }));
  if (!navigator.clipboard) return fallback();
  navigator.clipboard.writeText(text).then(() => toast('Copied'), fallback);
}
