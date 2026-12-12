import { test } from 'node:test';
import assert from 'node:assert/strict';
import { segments, clock, leadDate, kind, parseLines, importNote, importTemplates, exportText, today, dayTitle, safeUrl, isUrl, linkText, linkAt, linkify, fitTime, withTime, hhmm, toggleStyle, stylesAt, visibleText, findAll } from '../js/parse.js';
import { NOTE, TEMPLATE, BASE as base } from './fixture.js';

const join = segs => segs.map(x => x.s).join('');
const pairs = segs => segs.map(x => [x.k, x.s]);

test('segments split the shorthand and join back to the exact line', () => {
  for (const line of ['≈ 15:30 Coffee (?)', '11:30 - 12:30 Meal Prep + Wash Dishes', '18:30 to 20:00 Run club',
    '< 22:30 Sleep', '— Shower + Get dressed', '> Dec 17: Dentist', 'w/ Link: https://example.com', '', '—']) {
    assert.equal(join(segments(line, base)), line);
  }
  assert.deepEqual(pairs(segments('≈ 15:30 Coffee (?)', base)), [['m', '≈ '], ['t', '15:30'], ['', ' Coffee '], ['q', '(?)']]);
  assert.deepEqual(pairs(segments('18:30 to 20:00 Run club', base))[0], ['t', '18:30 to 20:00']);
  assert.deepEqual(pairs(segments('— Nov 10: Review', base)).slice(0, 2), [['m', '— '], ['d', 'Nov 10']]);
  assert.deepEqual(pairs(segments('w/ Link: https://example.com', base)).at(-1), ['u', 'https://example.com']);
});

test('links: [label](address) shows the label and keeps only safe addresses', () => {
  const line = '— [Food diary](https://docs.google.com/spreadsheets/d/abc/edit?gid=0#gid=0) daily';
  const segs = segments(line, base);
  assert.equal(join(segs), line);
  assert.deepEqual(segs[1], { k: 'l', s: '[Food diary](https://docs.google.com/spreadsheets/d/abc/edit?gid=0#gid=0)', label: 'Food diary', href: 'https://docs.google.com/spreadsheets/d/abc/edit?gid=0#gid=0' });
  assert.equal(segments('[x](javascript:alert(1))', base).some(x => x.href), false);
  assert.equal(safeUrl('applenotes:note/ABC?ownerIdentifier=1'), 'applenotes:note/ABC?ownerIdentifier=1');
  assert.equal(safeUrl('www.example.com'), 'https://www.example.com');
  assert.equal(safeUrl('data:text/html,hi'), null);
  assert.equal(isUrl('https://example.com/a'), true);
  assert.equal(isUrl('applenotes:note/X'), true);
  assert.equal(isUrl('10:30 Gym'), false);
  assert.equal(isUrl('Note: bring it'), false);
  assert.equal(linkText('A [b]', 'https://e.com/x (1)'), '[A b](https://e.com/x%20%281%29)');
  assert.deepEqual(linkAt('— [A](https://e.com) b', 5), { start: 2, end: 20, label: 'A', url: 'https://e.com' });
  assert.equal(linkAt('— [A](https://e.com) b', 21), null);
});

test('linkify puts links copied from Notes back into the plain text', () => {
  const text = '— Food diary\n— Trip packing\n— Food diary again\n— https://example.com';
  const anchors = [
    { label: 'Food diary', href: 'https://docs.google.com/x' },
    { label: 'Trip packing', href: 'applenotes:note/ABC' },
    { label: 'https://example.com', href: 'https://example.com' },
    { label: 'bad', href: 'javascript:void(0)' },
  ];
  assert.equal(linkify(text, anchors), '— [Food diary](https://docs.google.com/x)\n— [Trip packing](applenotes:note/ABC)\n— Food diary again\n— https://example.com');
});

test('styles: bold, italic, underline and strikethrough, nested, with unpaired markers left as typed', () => {
  const styled = t => segments(t, base).filter(x => x.k !== 'f').map(x => [x.f ?? '', x.label ?? x.s]);
  for (const line of ['19:00 **Dinner** with *Ana*', '— ***both*** ~~gone~~', '5 * 3 a // b snake__case', '**open']) assert.equal(join(segments(line, base)), line);
  assert.deepEqual(styled('19:00 **Dinner** with *Ana* and __Marc__'), [['', '19:00'], ['', ' '], ['b', 'Dinner'], ['', ' with '], ['i', 'Ana'], ['', ' and '], ['u', 'Marc']]);
  assert.deepEqual(styled('— ***both*** ~~gone~~'), [['', '— '], ['bi', 'both'], ['', ' '], ['s', 'gone']]);
  assert.deepEqual(styled('— 5 * 3 a // b snake__case **open'), [['', '— '], ['', '5 * 3 a // b snake__case **open']]);
  assert.deepEqual(styled('**[Food diary](https://x.com)** daily'), [['b', 'Food diary'], ['', ' daily']]);
  assert.equal(clock('19:00 **Dinner**'), 1140);
  assert.deepEqual(stylesAt('— **Call** Ana', 6), { f: 'b', hl: undefined });
  assert.deepEqual(stylesAt('— **Call** Ana', 12), { f: '', hl: undefined });
});

test('highlights: selected words in one of five colors', () => {
  const styled = t => segments(t, base).filter(x => x.k !== 'f').map(x => [x.hl ?? '', x.f ?? '', x.s]);
  assert.deepEqual(styled('18:30 =={pink}Run club== now'), [['', '', '18:30'], ['', '', ' '], ['pink', '', 'Run club'], ['', '', ' now']]);
  assert.deepEqual(styled('— =={mint}**Go**== and ==plain=='), [['', '', '— '], ['mint', 'b', 'Go'], ['', '', ' and '], ['purple', '', 'plain']]);
  assert.deepEqual(styled('— a == b'), [['', '', '— '], ['', '', 'a == b']]);
  assert.deepEqual(toggleStyle('18:30 Run club', 0, 0, 'h', 'pink'), { text: '18:30 =={pink}Run club==', start: 14, end: 22 });
  assert.equal(toggleStyle('18:30 =={pink}Run club==', 16, 16, 'h', 'blue').text, '18:30 =={blue}Run club==');   // another color recolors
  assert.equal(toggleStyle('18:30 =={pink}Run club==', 16, 16, 'h', 'pink').text, '18:30 Run club');            // the same color removes
  assert.equal(toggleStyle('— Call Ana now', 7, 10, 'h', 'orange').text, '— Call =={orange}Ana== now');
  assert.deepEqual(stylesAt('— =={mint}Go== x', 11), { f: '', hl: 'mint' });
});

test('toggleStyle styles the selection, or the whole line after its time, and turns styles off again', () => {
  assert.deepEqual(toggleStyle('19:00 Dinner', 0, 0, 'b'), { text: '19:00 **Dinner**', start: 8, end: 14 });
  assert.deepEqual(toggleStyle('19:00 **Dinner**', 10, 10, 'b'), { text: '19:00 Dinner', start: 6, end: 12 });
  assert.deepEqual(toggleStyle('— Call Ana now', 7, 10, 'u'), { text: '— Call __Ana__ now', start: 9, end: 12 });
  assert.deepEqual(toggleStyle('— Call Ana now', 6, 11, 'i'), { text: '— Call *Ana* now', start: 8, end: 11 });   // spaces stay outside
  assert.deepEqual(toggleStyle('— Call **Ana** now', 10, 11, 'b'), { text: '— Call Ana now', start: 8, end: 9 });   // part of a bold stretch unbolds it all
  assert.equal(join(segments(toggleStyle('— **Ana**', 4, 7, 'i').text, base)), '— ***Ana***');
  assert.deepEqual(segments('— ***Ana***', base).filter(x => x.k === '').map(x => x.f), ['bi']);
  assert.equal(toggleStyle('19:00 ', 0, 0, 'b'), null);
});

test('search matches what is drawn, ignoring case and accents', () => {
  assert.equal(visibleText('— **[Food diary](https://x.com)** =={pink}daily=='), '— Food diary daily');
  assert.deepEqual(findAll('Hacer lista súper mañana', 'manana'), [[18, 24]]);
  assert.deepEqual(findAll('Gym, then GYM again', 'gym'), [[0, 3], [10, 13]]);
  assert.deepEqual(findAll('Café', 'cafe'), [[0, 4]]);
  assert.deepEqual(findAll('anything', '  '), []);
});

test('clock reads start times, ignoring markers', () => {
  assert.equal(clock('≈ 15:30 Coffee'), 930);
  assert.equal(clock('< 01:00 Sleep'), 60);
  assert.equal(clock('13:30 - 15:00 Gym'), 810);
  assert.equal(clock('— Shower'), null);
  assert.equal(clock('2027‑July‑10 — Eye Exam'), null);
});

test('leadDate finds dates at the start of a line in several spellings', () => {
  assert.equal(leadDate('Nov 6: Ask for card limit increase', base), '2026-11-06');
  assert.equal(leadDate('— Monday, November 10: Renew', base), '2026-11-10');
  assert.equal(leadDate('≈ Oct 26: Flu Shot', base), '2026-10-26');
  assert.equal(leadDate('> Dec 17: Dentist', base), '2026-12-17');
  assert.equal(leadDate('— Oct 14 - Social:', base), '2026-10-14');
  assert.equal(leadDate('— 2027‑July‑10 — Eye Exam', base), '2027-07-10');
  assert.equal(leadDate('— 15 Ene 2027: nothing', base), null);
  assert.equal(leadDate('— Jan 15: Taxes', base), '2027-01-15');   // far in the past → next year
  assert.equal(leadDate('— Decide this: link', base), null);
  assert.equal(leadDate('— Union Station 3', base), null);
  assert.equal(leadDate('10:45 Union Station', base), null);
});

test('fitTime suggests a time between the neighbours only when the moved time is out of order', () => {
  const m = s => s == null ? null : clock(s);
  const fit = (p, t, n) => { const r = fitTime(m(p), m(t), m(n)); return r == null ? null : hhmm(r); };
  assert.equal(fit('13:00', '15:30', '14:00'), '13:30');          // halfway, rounded to 5 minutes
  assert.equal(fit('13:25', '15:30', '13:30'), '13:27');          // neighbours close together: to the minute
  assert.equal(fit('12:00', '12:30', '13:00'), null);             // already fits
  assert.equal(fit('13:00', '13:00', '13:00'), null);
  assert.equal(fit('19:00', '09:00', '01:00'), '22:00');          // "< 01:00 Sleep" after dinner is after midnight
  assert.equal(fit('19:00', '00:30', '01:00'), null);
  assert.equal(fit('22:30', '07:00', null), '23:00');             // a morning time can't follow 22:30 on the same day
  assert.equal(fit(null, '15:30', '09:00'), '08:30');             // dropped above the first timed line
  assert.equal(fit('20:00', '00:30', null), null);                // after midnight
  assert.equal(fit('08:00', '07:00', null), '08:30');             // below the last timed line
});

test('withTime changes a line\'s time and keeps markers and range lengths', () => {
  assert.equal(withTime('≈ 15:30 Coffee (?)', 810), '≈ 13:30 Coffee (?)');
  assert.equal(withTime('< 22:30 Sleep', 1380), '< 23:00 Sleep');
  assert.equal(withTime('13:30 - 15:00 Gym', 600), '10:00 - 11:30 Gym');
  assert.equal(withTime('18:30 to 20:00 Run club', 1410), '23:30 to 01:00 Run club');
  assert.equal(withTime('— No time', 600), '— No time');
});

test('kind spots headers and blank lines', () => {
  assert.equal(kind('Projects:'), 'head');
  assert.equal(kind('@ Home:'), 'head');
  assert.equal(kind('   '), 'blank');
  assert.equal(kind('w/ Link: https://example.com'), '');
});

test('parseLines handles Notes bullets, typed dashes, nested numbering and header blocks', () => {
  assert.deepEqual(parseLines('19:00 Dinner\n\t⁃\tDishwasher\n- - Gym bag\n< 22:30 Sleep'),
    [{ text: '19:00 Dinner', ind: 0 }, { text: 'Dishwasher', ind: 1 }, { text: 'Gym bag', ind: 1 }, { text: '< 22:30 Sleep', ind: 0 }]);
  const list = parseLines('Work:\n\t1.\tA\n\t5.\tB\n\t1.\tB1\n\t6.\tC\n\t1.\tC1\n\t7.\tD\n\n11:30 Meal');
  assert.deepEqual(list.map(r => [r.text, r.ind]), [['Work:', 0], ['1. A', 1], ['5. B', 1], ['1. B1', 2], ['6. C', 1], ['1. C1', 2], ['7. D', 1], ['', 0], ['11:30 Meal', 0]]);
  assert.deepEqual(parseLines('On Plane:\n— Fill next week\n— Grocery list\n\n— After').map(r => r.ind), [0, 1, 1, 0, 0]);
});

test('importNote reads a whole planner note', () => {
  const { days, later } = importNote(NOTE, { base, first: base });
  assert.deepEqual(days.map(d => d.date), ['2026-09-30', '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-13']);
  assert.equal(days[0].lines[0].text, '— Stretch');
  assert.equal(dayTitle(days[1].date), 'Thursday October 1');
  const oct13 = days.at(-1).lines;
  const video = oct13.findIndex(l => l.text === '2. Video concept');
  assert.deepEqual([oct13[video].ind, oct13[video + 1].ind, oct13[video + 2].ind], [1, 2, 1]);
  assert.deepEqual(days.find(d => d.date === '2026-10-04').lines.slice(0, 1), [{ text: '—', ind: 0 }]);
  const plane = days.find(d => d.date === '2026-10-04').lines;
  assert.deepEqual(plane.slice(-3).map(l => l.ind), [0, 1, 1]);   // "On Plane:" with its two lines under it
  assert.equal(later[0].text, '— Clean up phone photos');
  const abroad = later.findIndex(l => l.text === '@ Abroad:');
  assert.deepEqual(later.slice(abroad, abroad + 3).map(l => l.ind), [0, 1, 1]);
  assert.equal(later.at(-1).text, 'w/ Link: https://example.com');
  assert.equal(later.at(-1).ind, 0);
});

test('importTemplates reads one template per weekday', () => {
  const t = importTemplates(TEMPLATE);
  assert.deepEqual(t.map(x => x.name), ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']);
  assert.equal(t[0].lines[0].text, '07:30 Gym');
  assert.equal(t[2].lines.find(l => l.text.startsWith('Pack')).ind, 1);
});

test('exportText round-trips through importNote', () => {
  const parsed = importNote(NOTE, { base, first: base });
  const text = exportText([...parsed.days.map(d => ({ title: dayTitle(d.date), lines: d.lines })), { title: 'Later:', lines: parsed.later }]);
  assert.deepEqual(importNote(text, { base }), parsed);
});

test('the day changes at midnight', () => {
  assert.equal(today(new Date(2026, 8, 30, 23, 59)), '2026-09-30');
  assert.equal(today(new Date(2026, 9, 1, 0, 0)), '2026-10-01');
});

test('shifting a line’s time moves both ends of a range, keeps markers, and wraps past midnight', async () => {
  const { shiftTime } = await import('../js/parse.js');
  assert.equal(shiftTime('12:20 Pre Entrenador', 30), '12:50 Pre Entrenador');
  assert.equal(shiftTime('13:00 - 14:40 Gym', 30), '13:30 - 15:10 Gym');
  assert.equal(shiftTime('≈ 15:30 Coffee (?)', -20), '≈ 15:10 Coffee (?)');
  assert.equal(shiftTime('< 01:00 Dormir', 60), '< 02:00 Dormir');
  assert.equal(shiftTime('23:30 Late call', 60), '00:30 Late call', 'past midnight, same day');
  assert.equal(shiftTime('23:00 - 04:00 ? Fly 3.0 ?', -120), '21:00 - 02:00 ? Fly 3.0 ?');
  assert.equal(shiftTime('00:10 Sleep', -20), '23:50 Sleep');
  assert.equal(shiftTime('— Complex 19: Thu Dec 17 + 1?', 30), '— Complex 19: Thu Dec 17 + 1?', 'no time at the start: unchanged');
  assert.equal(shiftTime('Call at 14:00', 30), 'Call at 14:00', 'only a time at the start moves');
});
