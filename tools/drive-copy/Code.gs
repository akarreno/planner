// Planner live copy for Google Drive, as a Google Apps Script in your own Google account.
//
// Every minute it asks the planner's Firestore for records changed since its last look (a single read
// when nothing changed) and, if anything did, rewrites one Markdown file in your Drive: "Planner (live
// copy)". It touches nothing in the planner: it only reads. Its Drive access is limited to files it
// creates itself (the drive.file scope in appsscript.json): the copy, and "Planner (live copy) data",
// where it keeps the records it has seen so each minute only fetches what changed.
//
// Setup: put EMAIL and PASSWORD (your planner sign-in) in Project Settings → Script properties, then run
// setup() once. It signs in, keeps a sign-in token instead of the password (the password is deleted),
// starts the every-minute trigger, and saves the first copy. stop() ends it. (Helpers end in _ so the
// Run menu only offers setup, tick and stop.)

const PROJECT = 'planner-a66cf';
const API_KEY = 'AIzaSyCz31dUOuxKzmButjcWg4omV8hqxqcSe1M';   // the planner's public web key (or set API_KEY in Script properties)
const COPY_NAME = 'Planner (live copy)', DATA_NAME = 'Planner (live copy) data';
const MARGIN_MS = 60 * 1000;   // look a minute further back each time, in case a write landed just as we looked
// Endpoints; tests point these at the Firebase emulators.
const API = {
  auth: 'https://identitytoolkit.googleapis.com/v1',
  token: 'https://securetoken.googleapis.com/v1',
  firestore: 'https://firestore.googleapis.com/v1',
  drive: 'https://www.googleapis.com/drive/v3',
  upload: 'https://www.googleapis.com/upload/drive/v3',
};

const props_ = () => PropertiesService.getScriptProperties();
const key_ = () => props_().getProperty('API_KEY') || API_KEY;

// ---- Setup and stop ----

function setup() {
  const p = props_(), email = p.getProperty('EMAIL'), password = p.getProperty('PASSWORD');
  if (password) {
    const r = call_('post', `${API.auth}/accounts:signInWithPassword?key=${key_()}`, { email, password, returnSecureToken: true });
    p.setProperties({ REFRESH_TOKEN: r.refreshToken, UID: r.localId });
    CacheService.getScriptCache().put('idToken', r.idToken, 3000);
  } else if (!p.getProperty('REFRESH_TOKEN')) {
    throw new Error('Add EMAIL and PASSWORD in Project Settings → Script properties first, then run setup again.');
  }
  stop();
  ScriptApp.newTrigger('tick').timeBased().everyMinutes(1).create();
  p.deleteProperty('SINCE');      // a first run reads everything
  p.deleteProperty('SEEN');
  tick();
  p.deleteProperty('PASSWORD');   // everything worked: from here on the sign-in token is enough
  const file = p.getProperty('COPY_ID');
  Logger.log(`Done. "${COPY_NAME}" is in the Drive of ${driveAccount_()}: https://drive.google.com/file/d/${file}/view`);
  Logger.log('The password was removed from Script properties. The copy now updates every minute.');
}

function stop() {
  for (const t of ScriptApp.getProjectTriggers()) if (t.getHandlerFunction() === 'tick') ScriptApp.deleteTrigger(t);
}

// ---- Every minute ----

function tick() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;   // the previous run is still going
  try {
    const p = props_(), since = p.getProperty('SINCE'), seen = JSON.parse(p.getProperty('SEEN') || '{}');
    // The minute looked back over again brings changes already handled: only the others count.
    const changes = query_(since ? new Date(Date.parse(since) - MARGIN_MS).toISOString() : null).filter(c => seen[c.id] !== c.u);
    if (!changes.length && since && p.getProperty('COPY_ID')) return;
    const data = since ? readData_() : { recs: {} };
    let newest = since;
    for (const c of changes) {
      if (c.x) delete data.recs[c.id]; else data.recs[c.id] = c;
      if (!newest || Date.parse(c.u) > Date.parse(newest)) newest = c.u;
      seen[c.id] = c.u;
    }
    writeData_(data);
    writeCopy_(markdown_(data.recs, new Date()));
    p.setProperty('SINCE', newest || new Date(0).toISOString());
    // Keep only what the next look back can bring again.
    const cut = Date.parse(newest || 0) - MARGIN_MS;
    p.setProperty('SEEN', JSON.stringify(Object.fromEntries(Object.entries(seen).filter(([, u]) => Date.parse(u) > cut))));
  } finally {
    lock.releaseLock();
  }
}

// ---- Firestore ----

// The planner's sign-in, renewed from the stored token when the hour-long one runs out.
function idToken_() {
  const cache = CacheService.getScriptCache(), cached = cache.get('idToken');
  if (cached) return cached;
  const r = call_('post', `${API.token}/token?key=${key_()}`, { grant_type: 'refresh_token', refresh_token: props_().getProperty('REFRESH_TOKEN') }, null, 'form');
  cache.put('idToken', r.id_token, 3000);
  if (r.refresh_token) props_().setProperty('REFRESH_TOKEN', r.refresh_token);
  return r.id_token;
}

// Records written after `after` (an ISO time), or all of them; each as plain fields plus id, u and x.
function query_(after) {
  const structuredQuery = { from: [{ collectionId: 'items' }] };
  if (after) structuredQuery.where = { fieldFilter: { field: { fieldPath: 'u' }, op: 'GREATER_THAN', value: { timestampValue: after } } };
  const uid = props_().getProperty('UID');
  const rows = call_('post', `${API.firestore}/projects/${PROJECT}/databases/(default)/documents/users/${uid}:runQuery`, { structuredQuery }, idToken_());
  return rows.filter(r => r.document).map(r => fromDoc_(r.document));
}

function fromDoc_(d) {
  const rec = { id: d.name.split('/').pop() };
  for (const [k, v] of Object.entries(d.fields || {})) rec[k] = value_(v);
  return rec;
}

function value_(v) {
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(value_);
  if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, value_(x)]));
  return null;
}

// ---- The copy, in Markdown ----

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dayTitle_ = iso => { const [y, m, d] = iso.split('-').map(Number), w = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); return `${WEEKDAYS[w]} ${MONTHS[m - 1]} ${d}, ${y}`; };

// One line of the planner: its indent, a checkbox, and its text (highlight colors dropped, the rest as typed).
const lineText_ = l => `${'  '.repeat(l.ind || 0)}- [${l.done ? 'x' : ' '}] ${String(l.text || '').replace(/==\{(\w+)\}/g, '==')}`;

function markdown_(recs, now, tz = Session.getScriptTimeZone()) {
  const all = Object.values(recs), byC = {};
  for (const l of all) if (l.k === 'l') (byC[l.c] = byC[l.c] || []).push(l);
  for (const c in byC) byC[c].sort((a, b) => a.pos - b.pos);
  const body = c => (byC[c] || []).map(l => (String(l.text || '').trim() ? lineText_(l) : '')).join('\n').trim() || '_(empty)_';
  const today = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  const days = all.filter(r => r.k === 'd');
  const active = days.filter(d => !d.arch).sort((a, b) => a.date.localeCompare(b.date));
  const archived = days.filter(d => d.arch).sort((a, b) => b.date.localeCompare(a.date));
  const tpls = all.filter(r => r.k === 't').sort((a, b) => a.pos - b.pos);
  const out = [
    `# ${COPY_NAME}`, '',
    `Read-only copy of my weekly planner, updated ${Utilities.formatDate(now, tz, "EEE MMM d, yyyy 'at' HH:mm")} (${tz}).`,
    'Edits here are overwritten; change things in the planner app. [x] means done.', '',
    '## Planner', '',
  ];
  for (const d of active) out.push(`### ${dayTitle_(d.date)}${d.date === today ? ' (today)' : d.date < today ? ' (past)' : ''}`, '', body(d.id), '');
  if (!active.length) out.push('_(no days planned)_', '');
  out.push('## Later', '', body('later'), '');
  if (archived.length) {
    out.push('## Archive', '');
    for (const d of archived) out.push(`### ${dayTitle_(d.date)}`, '', body(d.id), '');
  }
  if (tpls.length) {
    out.push('## Weekly templates', '');
    for (const t of tpls) out.push(`### ${t.name}`, '', body(t.id), '');
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

// ---- Drive (only files this script made) ----

function readData_() {
  const id = props_().getProperty('DATA_ID');
  if (!id) return { recs: {} };
  const r = drive_('get', `${API.drive}/files/${id}?alt=media`);
  return r.code === 200 ? JSON.parse(r.text) : { recs: {} };
}

const writeData_ = data => save_('DATA_ID', DATA_NAME, 'application/json', JSON.stringify(data));

function writeCopy_(text) {
  const hash = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8));
  const p = props_();
  if (hash === p.getProperty('COPY_HASH') && p.getProperty('COPY_ID')) return;   // nothing new to show
  save_('COPY_ID', COPY_NAME, 'text/markdown', text);
  p.setProperty('COPY_HASH', hash);
}

// Replaces the content of the file whose id is kept under `prop`, or makes the file if it's gone.
function save_(prop, name, type, text) {
  const p = props_(), id = p.getProperty(prop);
  if (id) {
    const r = drive_('patch', `${API.upload}/files/${id}?uploadType=media`, text, type);
    if (r.code === 200) return;
    if (r.code !== 404) throw new Error(`Drive said ${r.code}: ${r.text}`);
  }
  const boundary = 'plannercopy' + Date.now();
  const payload = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, mimeType: type })}\r\n` +
    `--${boundary}\r\nContent-Type: ${type}; charset=UTF-8\r\n\r\n${text}\r\n--${boundary}--`;
  const r = drive_('post', `${API.upload}/files?uploadType=multipart&fields=id`, payload, `multipart/related; boundary=${boundary}`);
  if (r.code !== 200) throw new Error(`Drive said ${r.code}: ${r.text}`);
  p.setProperty(prop, JSON.parse(r.text).id);
}

function driveAccount_() {
  const r = drive_('get', `${API.drive}/about?fields=user(emailAddress)`);
  return r.code === 200 ? JSON.parse(r.text).user.emailAddress : 'your Google account';
}

// ---- HTTP ----

// A call to Drive with this script's own access (only files it made).
function drive_(method, url, payload, contentType) {
  const opts = { method, muteHttpExceptions: true, headers: { Authorization: `Bearer ${ScriptApp.getOAuthToken()}` } };
  if (payload != null) { opts.payload = payload; opts.contentType = contentType; }
  const r = UrlFetchApp.fetch(url, opts);
  return { code: r.getResponseCode(), text: r.getContentText() };
}

// A JSON (or form) call to Firebase; throws with a plain message on failure.
function call_(method, url, body, bearer, as) {
  const opts = { method, muteHttpExceptions: true, headers: { Referer: 'https://akarreno.github.io/' } };
  if (bearer) opts.headers.Authorization = `Bearer ${bearer}`;
  if (as === 'form') opts.payload = body; else { opts.payload = JSON.stringify(body); opts.contentType = 'application/json'; }
  const r = UrlFetchApp.fetch(url, opts), text = r.getContentText();
  if (r.getResponseCode() !== 200) {
    if (/API_KEY|referer|blocked/i.test(text)) throw new Error('The planner key refuses requests from Apps Script. Make a new key (see the setup guide) and put it in Script properties as API_KEY.');
    if (/INVALID_PASSWORD|INVALID_LOGIN|EMAIL_NOT_FOUND/i.test(text)) throw new Error('That email and password don’t match your planner account. Fix them in Script properties and run setup again.');
    if (/TOKEN_EXPIRED|INVALID_REFRESH_TOKEN|USER_DISABLED/i.test(text)) throw new Error('The planner sign-in expired (password changed?). Put EMAIL and PASSWORD back in Script properties and run setup again.');
    throw new Error(`Firebase said ${r.getResponseCode()}: ${text}`);
  }
  return JSON.parse(text);
}
