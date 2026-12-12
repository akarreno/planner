// Small DOM helpers: element builder, icons, bottom sheet, toast, and links from pasted rich text.
import { linkify } from './parse.js';

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const k in props) {
    const v = props[k];
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && !k.includes('-')) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter(x => x != null && x !== false && x !== ''));
  return el;
}

const PATHS = {
  chev: 'M9 6l6 6-6 6',
  back: 'M15 5l-7 7 7 7',
  more: 'M5.5 12h.01M12 12h.01M18.5 12h.01',
  fill: 'M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM4 9.5h16M8.5 3v4M15.5 3v4M12 12.5v5M9.5 15h5',
  outdent: 'M11 6h9M11 12h9M11 18h9M7.5 9L4.5 12l3 3',
  indent: 'M11 6h9M11 12h9M11 18h9M4.5 9l3 3-3 3',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
  move: 'M4 12h12M12 7l5 5-5 5M20 5v14',
  hide: 'M6 9.5l6 6 6-6',
  undo: 'M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  fold: 'M7 3.5l5 5 5-5M7 20.5l5-5 5 5',
  search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5L20 20',
  unfold: 'M7 8.5l5-5 5 5M7 15.5l5 5 5-5',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7.5V12l3 2',
  copy: 'M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1zM16 9V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3',
  redo: 'M15 14l5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13',
  next: 'M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM4 9.5h16M8.5 3v4M15.5 3v4M8.5 14.5h7M13 12l2.5 2.5L13 17',
  trash: 'M4.5 7h15M10 11v5.5M14 11v5.5M6.5 7l.8 11.2A2 2 0 0 0 9.3 20h5.4a2 2 0 0 0 2-1.8L17.5 7M9.5 7V4.5h5V7',
  link: 'M10.5 13.5a3.5 3.5 0 0 0 5 0l3-3a3.5 3.5 0 0 0-5-5l-1 1M13.5 10.5a3.5 3.5 0 0 0-5 0l-3 3a3.5 3.5 0 0 0 5 5l1-1',
  close: 'M6 6l12 12M18 6L6 18',
};

export function icon(name) {
  const t = document.createElement('template');
  t.innerHTML = `<svg class="ic i-${name}" viewBox="0 0 24 24" aria-hidden="true"><path d="${PATHS[name]}"/></svg>`;
  return t.content.firstChild;
}
// Static markup marks icon slots with data-icon="name".
export const fillIcons = root => root.querySelectorAll('[data-icon]').forEach(el => el.prepend(icon(el.dataset.icon)));

// ---- Bottom sheet ----

const dlg = document.getElementById('sheet');
dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });

export function sheet(title, ...body) {
  dlg.replaceChildren(
    h('div', { className: 'sh-h' }, h('h3', {}, title), h('button', { className: 'ib', 'aria-label': 'Close', onclick: () => dlg.close() }, icon('close'))),
    h('div', { className: 'sh-b' }, ...body));
  if (!dlg.open) dlg.showModal();
}
export const closeSheet = () => dlg.close();

// A sheet of actions: items are { label, run, primary?, danger?, checked?, hint?, swatch? (a CSS background for a dot) } or falsy (skipped).
export const choose = (title, items, ...extra) => sheet(title,
  ...items.filter(Boolean).map(it => h('button', { className: it.primary ? 'primary' : 'act' + (it.danger ? ' danger' : ''), onclick: () => { closeSheet(); it.run(); } },
    h('span', {}, it.swatch && Object.assign(h('i', { className: 'dot-c' }), { style: `background:${it.swatch}` }), it.label), it.checked ? icon('check') : it.hint ? h('span', { className: 'hint' }, it.hint) : null)),
  ...extra);

// ---- Toast ----

const toastEl = document.getElementById('toast');
let toastTimer = 0;

// A short message, optionally with one action button (Undo unless labelled otherwise).
// It rises in (see .toast in the stylesheet) and fades out a little faster than it came.
export function toast(message, action, label = 'Undo', ms = 5000) {
  toastEl.replaceChildren(h('span', {}, message), action && h('button', { onclick: () => { hideToast(); action(); } }, label));
  toastEl.classList.remove('out');
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, ms);
}

function hideToast() {
  toastEl.classList.add('out');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; toastEl.classList.remove('out'); }, 150);
}

// iOS Safari shows a button's :active (pressed) style only when the page listens for touches.
document.addEventListener('touchstart', () => {}, { passive: true });

// ---- Links in pasted rich text ----

// The links in copied HTML (Notes puts both HTML and plain text on the clipboard): [{ label, href }].
export function anchorsIn(html) {
  if (!html) return [];
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return [...doc.querySelectorAll('a[href]')].map(a => ({ label: a.textContent, href: a.getAttribute('href') }));
}

// For import boxes: pastes the plain text with Notes links written back in as [label](address).
export function pasteWithLinks(e) {
  const anchors = anchorsIn(e.clipboardData.getData('text/html'));
  if (!anchors.length) return;
  e.preventDefault();
  const box = e.target;
  box.setRangeText(linkify(e.clipboardData.getData('text/plain'), anchors), box.selectionStart, box.selectionEnd, 'end');
  box.dispatchEvent(new Event('input'));
}
