import * as L from './logic.js';

/* ---------- small helpers ---------- */
const $app = document.getElementById('app');
const $toast = document.getElementById('toast');
const SVG = 'http://www.w3.org/2000/svg';

// Builds elements. Everything the person types is added as text, never as HTML.
function h(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (cls.length) el.className = cls.join(' ');
  if (name === 'button') el.type = 'button';
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter((x) => x !== null && x !== undefined && x !== false).map((x) => (x instanceof Node ? x : String(x))));
  return el;
}
function s(tag, attrs, ...kids) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
  el.append(...kids); return el;
}
const PATHS = {
  close: 'M6 6l12 12M18 6L6 18', prev: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7',
  cog: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
};
const icon = (n) => { const i = s('svg', { viewBox: '0 0 24 24', class: 'i', 'aria-hidden': 'true' }, s('path', { d: PATHS[n] })); return i; };
const iconBtn = (n, label, fn, off) => h('button.icon', { 'aria-label': label, onclick: fn, disabled: off }, icon(n));
const nowLocal = () => L.toLocal(new Date());
const today = () => L.dayOf(nowLocal());
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const clean = (t) => t.replace(/[,\s]+/g, ' ').trim().slice(0, 40);

let toastTimer;
function toast(text, action, fn) {
  clearTimeout(toastTimer);
  $toast.replaceChildren(h('div', null, h('span', null, text), action && h('button', { onclick: () => { $toast.replaceChildren(); fn(); } }, action)));
  toastTimer = setTimeout(() => $toast.replaceChildren(), action ? 7000 : 3500);
}

/* ---------- storage on the phone ---------- */
let db; let rows = []; let conf = {};
const req = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function openDb() {
  const r = indexedDB.open('food-tracker', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('rows', { keyPath: 'id' }); r.result.createObjectStore('conf'); };
  db = await req(r);
  const t = db.transaction(['rows', 'conf']);
  [rows, conf] = await Promise.all([req(t.objectStore('rows').getAll()), req(t.objectStore('conf').get('main'))]);
  conf = conf || {};
}
function put(list) {
  return new Promise((ok, no) => {
    const t = db.transaction('rows', 'readwrite');
    for (const r of list) t.objectStore('rows').put(r);
    t.oncomplete = () => { const m = new Map(rows.map((r) => [r.id, r])); for (const r of list) m.set(r.id, r); rows = [...m.values()]; ok(); };
    t.onerror = t.onabort = () => no(t.error);
  });
}
const saveConf = () => new Promise((ok, no) => { const t = db.transaction('conf', 'readwrite'); t.objectStore('conf').put(conf, 'main'); t.oncomplete = ok; t.onerror = () => no(t.error); });
async function save(list) {
  const t = Date.now();
  await put(list.map((r) => ({ ...r, updated: Math.max(t, (r.updated || 0) + 1), pending: true })));
  sync();
}
const live = (type) => rows.filter((r) => !r.deleted && (!type || r.type === type));

/* ---------- sending to the Google Sheet ---------- */
let syncing = false; let again = false; let lastPull = 0;
export async function sync(opts = {}) {
  if (!conf.url || !conf.key) return { ok: false, error: 'setup' };
  if (syncing) { again = true; return { ok: false, error: 'busy' }; }
  syncing = true;
  let result = { ok: true };
  try {
    let first = true;
    for (;;) {
      const batch = rows.filter((r) => r.pending).slice(0, 100);
      const pull = first && (opts.pull || Date.now() - lastPull > 10 * L.MIN);
      if (!batch.length && !pull) break;
      const stop = new AbortController(); const timer = setTimeout(() => stop.abort(), 60000);
      let res;
      try {
        // Plain text avoids a permission check that Apps Script cannot answer.
        res = await fetch(conf.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, signal: stop.signal, credentials: 'omit',
          body: JSON.stringify({ key: conf.key, pull, changes: batch.map((r) => L.norm(r)) }) });
      } finally { clearTimeout(timer); }
      let j; try { j = await res.json(); } catch { throw new Error('reply'); }
      if (!j.ok) throw new Error(j.error || 'reply');
      const saved = new Set(j.saved || []);
      const sent = new Map(batch.map((r) => [r.id, r.updated]));
      if (batch.length && !batch.some((r) => saved.has(r.id))) throw new Error('reply');
      const done = rows.filter((r) => saved.has(r.id) && sent.get(r.id) === r.updated).map((r) => ({ ...r, pending: false }));
      if (done.length) await put(done);
      if (j.rows) {
        lastPull = Date.now();
        const good = j.rows.filter((r) => L.valid(r.type === 'symptom' ? r.start : r.time) && (!r.end || L.valid(r.end)));
        const changed = L.merge(rows, good);
        if (changed.length) { await put(changed); if (!view.form) render(); }
      }
      first = false;
    }
    conf.synced = Date.now(); conf.problem = '';
  } catch (e) {
    const m = String(e.message || e);
    result = { ok: false, error: m === 'key' ? 'key' : m === 'reply' ? 'reply' : (e.name === 'TypeError' || e.name === 'AbortError') ? 'net' : m };
    conf.problem = result.error;
  }
  syncing = false;
  await saveConf().catch(() => {});
  if (view.name === 'settings') paintStatus();
  if (again) { again = false; if (result.ok) sync(); }
  return result;
}
const PROBLEMS = {
  key: 'The Sheet refused the key. Copy it again from the Connect tab.',
  reply: 'That address did not answer like your Sheet script. Check that the web app is deployed with access set to "Anyone", and that the address ends in /exec.',
  net: 'Could not reach the Sheet. Your entries are safe on this phone and will be sent when you are back online.',
};
const problemText = (e) => PROBLEMS[e] || `The Sheet reported a problem: ${e}`;

/* ---------- lists ---------- */
const SYMPTOMS = ['Stomach pain', 'Bloated', 'Nausea', 'Heartburn', 'Diarrhoea', 'Constipation', 'Headache', 'Tired', 'Dizzy', 'Rash'];
const NO_FEEL = new Set(SYMPTOMS.filter((x) => !['Stomach pain', 'Headache'].includes(x)));
const FEEL = ['Burning', 'Cramping', 'Sharp', 'Dull'];
const TAGS = ['Beans', 'Fried', 'Spicy', 'Dairy', 'Wheat', 'Caffeine', 'Fizzy', 'Alcohol'];
const KINDS = {
  Medicine: ['What did you take?', ['Paracetamol', 'Ibuprofen', 'Antacid'], 'Add medicine'],
  Toilet: ['What was it like?', ['Normal', 'Hard', 'Loose', 'Watery', 'Black or bloody']],
  Sleep: ['How long did you sleep?', ['Under 5 hours', '5 to 7 hours', 'Over 7 hours']],
  Stress: ['How stressed are you?', ['Calm', 'A little', 'A lot']],
  Period: ['How is it today?', ['Started', 'Light', 'Medium', 'Heavy', 'Ended']],
};
const PARTS = [['Head', 'head'], ['Chest', 'chest'], ['Right arm', 'ra'], ['Left arm', 'la'], ['Right leg', 'rl'], ['Left leg', 'll']];
const BELLY = ['Upper right belly', 'Upper middle belly', 'Upper left belly', 'Right side of belly', 'Around the navel', 'Left side of belly', 'Lower right belly', 'Lower middle belly', 'Lower left belly'];
const ELSE = ['Back', 'Throat', 'Joints', 'Skin'];
// The standard list first, then anything the person has added before.
function known(base, used) { const c = {}; for (const u of used) if (u) c[u] = (c[u] || 0) + 1; const extra = Object.keys(c).filter((x) => !base.includes(x)).sort((a, b) => c[b] - c[a]); return [...base, ...extra]; }

/* ---------- shared pieces ---------- */
function chip(label, on, fn) { return h('button.chip', { 'aria-pressed': String(!!on), onclick: fn }, label); }
function adder(label, onAdd) {
  const box = h('div.chips');
  const start = () => {
    const input = h('input', { 'aria-label': label, placeholder: label, maxlength: 40, enterkeyhint: 'done', onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); done(); } } });
    const done = () => { const v = clean(input.value); if (v) onAdd(v.charAt(0).toUpperCase() + v.slice(1)); else box.replaceChildren(btn()); };
    box.className = 'add'; box.replaceChildren(input, h('button.btn.thin', { onclick: done }, 'Add')); input.focus();
  };
  const btn = () => { box.className = 'chips'; return chip(label, false, start); };
  box.append(btn()); return box;
}
const sec = (...k) => h('div.sec', null, ...k);
function head(title, small, ...btns) { return h('header.head', null, h('div', null, h('h1', { tabindex: -1 }, title), small && h('small', null, small)), h('div.icons', null, btns)); }
function field(label, value, set, extra = {}) { return h('label.f', null, label, h('input', { value, oninput: (e) => set(e.target.value), ...extra })); }
const timeField = (label, value, set) => h('label.f.s', null, label, h('input', { type: 'datetime-local', value, oninput: (e) => set(e.target.value.slice(0, 16)) }));
const notes = (d) => h('label.f', null, 'Note', h('textarea', { rows: 2, maxlength: 2000, value: d.notes || '', placeholder: 'Anything you want to remember', oninput: (e) => { d.notes = e.target.value; } }));

/* ---------- moving between screens ---------- */
let view = { name: 'today', day: today() };
const FORMS = ['food', 'symptom', 'body', 'other'];
function go(name, data = {}) {
  $toast.replaceChildren();
  view = { name, day: view.day, ...data, form: FORMS.includes(name) };
  const deep = !['today', 'patterns', 'doctor'].includes(name);
  if (deep && !history.state?.deep) history.pushState({ deep: true }, '');
  else if (!deep && history.state?.deep) { leaving = true; history.back(); }
  render(); scrollTo(0, 0);
  if (name === 'today') toNow();
  $app.querySelector('h1')?.focus({ preventScroll: true });
}
let leaving = false;
addEventListener('popstate', () => {
  if (leaving) { leaving = false; return; }
  if (view.name === 'body') { history.pushState({ deep: true }, ''); go('symptom', { d: view.d }); return; }
  if (view.form || view.name === 'settings') { view = { name: 'today', day: view.day }; render(); }
});
const SCREENS = {};
function render() { $app.replaceChildren(...SCREENS[view.name]().filter(Boolean)); }
// Redraw a form after a tap without losing the scroll position or keyboard focus.
function redraw() {
  const y = scrollY; const list = [...$app.querySelectorAll('button,input,textarea')]; const i = list.indexOf(document.activeElement);
  const label = i >= 0 && list[i].tagName === 'BUTTON' ? list[i].getAttribute('aria-label') || list[i].textContent : null;
  render(); scrollTo(0, y);
  if (label) [...$app.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') || b.textContent) === label)?.focus({ preventScroll: true });
}
const nav = (cur) => h('nav.nav', null, [['today', 'Today'], ['patterns', 'Patterns'], ['doctor', 'For doctor']].map(([k, t]) => h('button', { 'aria-current': k === cur ? 'page' : null, onclick: () => (k === 'today' ? go('today', { day: today() }) : go(k)) }, t)));
// New entries on an earlier day start at the current time on that day.
const startTime = () => (view.day === today() ? nowLocal() : `${view.day}T${nowLocal().slice(11)}`);
function toNow() { const n = $app.querySelector('.now'); if (n && view.day === today() && n.getBoundingClientRect().top > innerHeight - 170) n.scrollIntoView({ block: 'center' }); }
async function finish(list, text) {
  try { await save(list); } catch { toast('Could not save. Your phone may be out of storage.'); return; }
  const day = L.dayOf(list[0].time || list[0].start);
  go('today', { day }); toast(text);
}
function remove(row) {
  save([{ ...row, deleted: true }]).then(() => { go('today'); toast('Deleted', 'Undo', () => save([{ ...rows.find((r) => r.id === row.id), deleted: false }]).then(render)); });
}
const bad = (t) => (!L.valid(t) ? 'Choose a date and time.' : L.ms(t) > Date.now() + 5 * L.MIN ? 'That time is in the future.' : '');

/* ---------- today ---------- */
const PX = 46;
const leftText = (r) => (r.type === 'meal' ? r.food : r.kind === 'Medicine' ? r.detail : `${r.kind}: ${r.detail.toLowerCase()}`);
SCREENS.today = () => {
  const day = view.day; const T = today(); const now = Date.now(); const zero = L.ms(day + 'T00:00');
  const hr = (t) => (L.ms(t) - zero) / L.HOUR;
  const cards = [];
  for (const r of live()) {
    if (r.type === 'symptom') {
      const stop = L.endMs(r, now);
      const from = L.ms(r.start);
      const same = L.dayOf(r.start) === day;
      if (!same && !(from < zero && stop > zero)) continue;
      cards.push({ side: 'right', r, same, at: same ? hr(r.start) : 0, length: (Math.min(stop, zero + 24 * L.HOUR) - Math.max(from, zero)) / L.HOUR, minHeight: (r.symptom.length > 14 ? 46 : 28) + 16 * (r.where?.length ? 3 : 2) + 2 });
    } else if (L.dayOf(r.time) === day) cards.push({ side: 'left', r, at: hr(r.time), minHeight: leftText(r).length > 13 ? 64 : 46 });
  }
  const own = cards.filter((c) => c.same !== false);
  let first = Math.floor(Math.min(day === T ? Math.min(8, new Date().getHours()) : 8, ...own.map((c) => c.at)));
  const nowHr = (now - zero) / L.HOUR;
  for (const c of cards) if (c.same === false) { c.length = Math.max(0, c.length - first); c.at = first; }
  const placed = L.layout(cards, first, PX, 46);
  const low = Math.max(0, ...placed.map((c) => c.y + c.h));
  const last = Math.min(24, Math.ceil(Math.max(first + 11, day === T ? nowHr + 0.6 : 0, first + low / PX + 0.3)));
  const top = 14; const H = Math.max((last - first) * PX, low) + top + 20;
  const line = h('div.line'); line.style.height = H + 'px';
  const bg = s('svg', { class: 'bg', 'aria-hidden': 'true' }); line.append(bg);
  const nowY = (nowHr - first) * PX;
  for (let x = first + (first % 2); x <= last; x += 2) {
    const y = (x - first) * PX; if (day === T && Math.abs(y - nowY) < 14) continue;
    const e = h('div.hr', null, h('span', null, x === 24 ? '12 am' : `${x % 12 || 12} ${x < 12 ? 'am' : 'pm'}`)); e.style.top = top + y + 'px'; line.append(e);
  }
  if (day === T) { const e = h('div.hr.now', null, h('span', null, 'Now')); e.style.top = top + nowY + 'px'; line.append(e); }
  const links = [];
  for (const c of placed) {
    const r = c.r; let el;
    if (r.type === 'symptom') {
      const sv = Number(r.severity) || 0; const meal = c.same ? L.mealBefore(r, rows) : null;
      const where = r.where?.length ? r.where[0].replace(/ belly$/, '').toLowerCase() + (r.where.length > 1 ? ` +${r.where.length - 1}` : '') : '';
      el = h('button.ev.right' + (sv >= 6 ? '.h' : sv >= 4 ? '.m' : ''), { onclick: () => edit(r) }, h('b', null, r.symptom), h('small', null, sv ? `${sv} of 10` : 'Not rated'), where && h('small', null, where),
        h('small', null, !c.same ? 'from day before' : meal ? `${L.span(L.ms(r.start) - L.ms(meal.time))} later` : L.clock(r.start)));
      if (meal) links.push([placed.find((p) => p.r.id === meal.id), c]);
    } else el = h('button.ev.left' + (r.type === 'other' ? '.o' : ''), { onclick: () => edit(r) }, h('small', null, L.clock(r.time)), h('b', null, leftText(r)));
    el.style.top = top + c.y + 'px'; el.style.height = c.h + 'px'; line.append(el);
  }
  if (!cards.length) line.append(h('p.empty', null, day === T ? 'Nothing logged yet today. Add what you eat and how you feel, on good days too.' : 'Nothing logged on this day.'));
  requestAnimationFrame(() => {
    const w = line.clientWidth; const col = (w - 72) / 2; const left = 62 + col * 0.55; const right = 62 + col + 10;
    for (const [a, b] of links) if (a) {
      const y1 = top + a.y + a.h + 2; const y2 = top + b.y + 24;
      const d = y2 > y1 + 6 ? `M${left} ${y1} C${left} ${y2 - 4} ${left + 20} ${y2} ${right - 2} ${y2}` : `M${62 + col + 1} ${top + a.y + a.h / 2} L${right - 1} ${y2}`;
      bg.append(s('path', { d, fill: 'none', stroke: '#1C2B4A', 'stroke-width': 2, 'stroke-dasharray': '1 6', 'stroke-linecap': 'round' }));
    }
  });
  const open = day === T ? live('symptom').filter((r) => !r.end && now - L.ms(r.start) < 24 * L.HOUR).sort(L.byTime) : [];
  return [
    head(L.dayTitle(day, T), L.shortDate(day), iconBtn('cog', 'Settings', () => go('settings')), iconBtn('prev', 'Previous day', () => { view.day = L.addDays(day, -1); render(); scrollTo(0, 0); }), iconBtn('next', 'Next day', () => { view.day = L.addDays(day, 1); render(); toNow(); }, day >= T)),
    !conf.url && live().length > 2 && h('div.open', null, h('span', null, 'Entries are only on this phone. Connect your Google Sheet to back them up.'), h('button', { onclick: () => go('settings') }, 'Connect')),
    conf.url && ['key', 'reply'].includes(conf.problem) && h('div.open', null, h('span', null, 'New entries are not reaching your Google Sheet.'), h('button', { onclick: () => go('settings') }, 'Fix')),
    ...open.map((r) => h('div.open', null, h('span', null, h('b', null, r.symptom), ` since ${L.clock(r.start)}`), h('button', { onclick: async () => { await save([{ ...r, end: nowLocal() }]); render(); toast(`${r.symptom} ended`); } }, 'Ended now'))),
    h('div.cols', null, h('span'), h('span', null, 'Taken in'), h('span', null, 'Felt')), line,
    h('div.dock', null, h('div.three', null, h('button.btn.yellow', { onclick: () => newFood() }, 'Food'), h('button.btn.plum', { onclick: () => newSymptom() }, 'Symptom'), h('button.btn', { onclick: () => newOther() }, 'Other')), nav('today')),
  ];
};
function edit(r) {
  const c = structuredClone(r);
  if (r.type === 'meal') go('food', { d: c });
  else if (r.type === 'other') go('other', { d: c });
  else go('symptom', { d: { edit: c, start: c.start, end: c.end || '', notes: c.notes || '', list: [{ symptom: c.symptom, severity: c.severity, feel: c.feel || [], where: c.where || [] }] } });
}
const foot = (d, del, label, color, fn) => h('div.foot', null, del && h('button.btn.del', { onclick: () => remove(del) }, 'Delete'), h(`button.btn.${color}`, { onclick: fn }, label));
const errorLine = () => view.err && h('p.err', { role: 'alert' }, view.err);
function fail(text) { view.err = text; redraw(); $app.querySelector('.err')?.scrollIntoView({ block: 'center' }); }

/* ---------- food ---------- */
const newFood = () => go('food', { d: { type: 'meal', time: startTime(), food: '', portion: 'Medium', tags: [], notes: '' } });
SCREENS.food = () => {
  const d = view.d;
  const freq = {};
  for (const m of live('meal').sort(L.byTime)) { const k = m.food.toLowerCase(); freq[k] = { n: (freq[k]?.n || 0) + 1, m }; }
  const again = Object.values(freq).sort((a, b) => b.n - a.n || (a.m.time < b.m.time ? 1 : -1)).slice(0, 6).map((x) => x.m);
  const tags = known(TAGS, [...live('meal').flatMap((m) => m.tags || []), ...d.tags]);
  const flip = (t) => { d.tags = d.tags.includes(t) ? d.tags.filter((x) => x !== t) : [...d.tags, t]; redraw(); };
  return [
    head(d.id ? 'Edit food' : 'What did you eat?', null, iconBtn('close', 'Close', () => go('today'))),
    h('div.body.food', null,
      field('Food or drink', d.food, (v) => { d.food = v; }, { placeholder: 'Beans and fried plantain', maxlength: 200, autocapitalize: 'sentences' }),
      !d.id && again.length > 0 && sec(h('h2', null, 'Have it again'), h('div.chips', null, again.map((m) => chip(m.food, d.food === m.food, () => { Object.assign(d, { food: m.food, tags: [...(m.tags || [])], portion: m.portion || 'Medium' }); redraw(); })))),
      sec(h('h2', null, 'How much?'), h('div.chips', null, ['Small', 'Medium', 'Large'].map((x) => chip(x, d.portion === x, () => { d.portion = x; redraw(); })))),
      sec(h('h2', null, 'What was in it?'), h('div.chips', null, tags.map((t) => chip(t, d.tags.includes(t), () => flip(t)))), adder('Add tag', (v) => { if (!d.tags.includes(v)) d.tags.push(v); redraw(); })),
      sec(h('h2', null, 'When?'), timeField('Time', d.time, (v) => { d.time = v; })), notes(d), errorLine()),
    foot(d, d.id && d, 'Save food', 'yellow', () => {
      d.food = d.food.replace(/\s+/g, ' ').trim();
      if (!d.food) return fail('Type what you ate or drank.');
      if (bad(d.time)) return fail(bad(d.time));
      return finish([{ ...d, id: d.id || uid() }], 'Food saved');
    }),
  ];
};

/* ---------- symptom ---------- */
const newSymptom = () => go('symptom', { d: { start: startTime(), end: '', notes: '', list: [] } });
SCREENS.symptom = () => {
  const d = view.d; const has = (n) => d.list.find((x) => x.symptom === n);
  const names = known(SYMPTOMS, [...live('symptom').map((x) => x.symptom), ...d.list.map((x) => x.symptom)]);
  const toggle = (n) => {
    if (d.edit) { d.list[0].symptom = n; if (NO_FEEL.has(n)) d.list[0].feel = []; } else if (has(n)) d.list = d.list.filter((x) => x.symptom !== n);
    else d.list.push({ symptom: n, severity: 0, feel: [], where: [] });
    view.err = ''; redraw();
  };
  const many = d.list.length > 1;
  const marked = d.list.flatMap((x) => x.where);
  const urgent = d.list.some((x) => x.symptom === 'Stomach pain' && x.severity >= 8);
  return [
    head(d.edit ? 'Edit symptom' : 'What do you feel?', null, iconBtn('close', 'Close', () => go('today'))),
    h('div.body', null,
      h('div.sec', null, h('div.chips', null, names.map((n) => chip(n, has(n), () => toggle(n)))), adder('Add your own', (v) => { if (!has(v)) toggle(v); })),
      d.list.map((x) => [
        sec(h('div.row', null, h('h2', null, many ? `${x.symptom}: how bad?` : 'How bad is it?'), h('span.lvl', null, x.severity ? `${x.severity} of 10` : 'Tap a bar')),
          h('div.bars', null, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => h(`button.l${n}${n <= x.severity ? '.on' : ''}`, { 'aria-label': `${x.symptom} ${n} of 10`, 'aria-pressed': String(n === x.severity), onclick: () => { x.severity = n; view.err = ''; redraw(); } }, h('span'))))),
        !NO_FEEL.has(x.symptom) && sec(h('h2', null, many ? `What is the ${x.symptom.toLowerCase()} like?` : 'What is it like?'), h('div.chips', null, FEEL.map((f) => chip(f, x.feel.includes(f), () => { x.feel = x.feel.includes(f) ? x.feel.filter((y) => y !== f) : [...x.feel, f]; redraw(); })))),
      ]),
      urgent && h('p.warn', { role: 'alert' }, 'Severe or sudden belly pain needs medical care now, especially with a hard belly, fever, fainting or vomiting blood.'),
      sec(h('h2', null, 'When?'), timeField('Started', d.start, (v) => { d.start = v; }),
        d.end ? h('div.add', null, timeField('Ended', d.end, (v) => { d.end = v; }), h('button.btn.thin', { onclick: () => { d.end = ''; redraw(); } }, 'Still going')) : h('div.chips', null, chip('Still going', true, () => {}), chip('It has ended', false, () => { d.end = d.start > nowLocal() ? d.start : nowLocal(); redraw(); }))),
      d.list.length > 0 && h('button.card', { onclick: () => go('body', { d, who: 0 }) }, bodyIcon(), h('span', null, h('b', null, marked.length ? 'Change where it is' : 'Show where on your body'), marked.length ? marked.join(', ') : 'Optional'), icon('next')),
      notes(d), errorLine()),
    foot(d, d.edit, d.list.length > 1 ? `Save ${d.list.length} symptoms` : 'Save symptom', 'plum', () => {
      if (!d.list.length) return fail('Choose at least one symptom.');
      const miss = d.list.find((x) => !x.severity); if (miss) return fail(`Tap a bar to say how bad the ${miss.symptom.toLowerCase()} is.`);
      if (bad(d.start)) return fail(bad(d.start));
      if (d.end && (bad(d.end) || d.end < d.start)) return fail(bad(d.end) || 'The end is before the start.');
      const out = d.list.map((x) => ({ ...(d.edit || {}), type: 'symptom', id: d.edit?.id || uid(), ...x, start: d.start, end: d.end, notes: d.notes }));
      return finish(out, out.length > 1 ? `${out.length} symptoms saved` : 'Symptom saved');
    }),
  ];
};
function figure(big) {
  const g = s('g', { fill: '#FFFFFF', stroke: '#FFFFFF', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  g.append(s('ellipse', { cx: 82, cy: 44, rx: 22, ry: 26, stroke: 'none' }), s('path', { d: 'M82 66V90', 'stroke-width': 18 }), s('path', { d: 'M56 98Q82 88 108 98L103 156Q102 178 107 200L57 200Q62 178 61 156Z', 'stroke-width': 14 }),
    s('path', { d: 'M48 102L34 160L28 208M116 102L130 160L136 208', fill: 'none', 'stroke-width': 18 }), s('path', { d: 'M67 204L65 340M97 204L99 340', fill: 'none', 'stroke-width': 30 }));
  const out = s('svg', big ? { width: 350, height: 372, viewBox: '0 0 350 372', 'aria-hidden': 'true' } : { width: 34, height: 60, viewBox: '14 14 136 346', 'aria-hidden': 'true' }, g);
  if (big) out.append(s('path', { d: 'M106 152L172 84M106 182L172 282', stroke: '#1C2B4A', 'stroke-width': 1.5, 'stroke-dasharray': '1 5', 'stroke-linecap': 'round' }));
  else out.append(s('circle', { cx: 82, cy: 160, r: 20, fill: '#8A2A62' }));
  return out;
}
const bodyIcon = () => figure(false);
SCREENS.body = () => {
  const d = view.d; const x = d.list[view.who] || d.list[0]; const has = (n) => x.where.includes(n);
  const flip = (n) => () => { x.where = has(n) ? x.where.filter((y) => y !== n) : [...x.where, n]; redraw(); };
  const back = () => go('symptom', { d });
  if (!view.before) view.before = d.list.map((y) => [...y.where]);
  const undo = () => { d.list.forEach((y, i) => { y.where = view.before[i]; }); back(); };
  const pressed = (n, cls, ...k) => h(cls, { 'aria-label': n, 'aria-pressed': String(has(n)), onclick: flip(n) }, ...k);
  return [
    head('Where is it?', null, iconBtn('close', 'Back without marking', undo)),
    h('div.body', null,
      d.list.length > 1 && h('div.chips', null, d.list.map((y, i) => chip(y.symptom, y === x, () => { view.who = i; redraw(); }))),
      h('p', null, 'Tap every spot that applies.'),
      h('div.map', null, figure(true), PARTS.map(([n, c]) => pressed(n, `button.spot.s-${c}`, h('span'))),
        h('div.belly', null, h('b', null, 'Belly'), h('div.grid', null, BELLY.map((n) => pressed(n, 'button'))), h('div.row', null, h('span', null, 'Your right'), h('span', null, 'Your left')))),
      sec(h('h2', null, 'Somewhere else'), h('div.chips', null, ELSE.map((n) => chip(n, has(n), flip(n))))),
      h('p', { 'aria-live': 'polite' }, h('b', null, 'Marked: '), x.where.join(', ') || 'nothing yet')),
    h('div.foot', null, h('button.btn.thin', { onclick: undo }, 'Skip'), h('button.btn.plum', { onclick: back }, 'Use these spots')),
  ];
};

/* ---------- other ---------- */
const newOther = () => go('other', { d: { type: 'other', time: startTime(), kind: 'Medicine', detail: '', notes: '' } });
SCREENS.other = () => {
  const d = view.d; const [q, base, add] = KINDS[d.kind] || ['What was it?', []];
  const opts = known(base, [...live('other').filter((o) => o.kind === d.kind).map((o) => o.detail), d.detail]);
  return [
    head(d.id ? 'Edit entry' : 'What else happened?', null, iconBtn('close', 'Close', () => go('today'))),
    h('div.body.other', null,
      h('div.chips', null, Object.keys(KINDS).map((k) => chip(k, d.kind === k, () => { if (d.kind !== k) { d.kind = k; d.detail = ''; } view.err = ''; redraw(); }))),
      sec(h('h2', null, q), h('div.chips', null, opts.map((o) => chip(o, d.detail === o, () => { d.detail = o; view.err = ''; redraw(); }))), add && adder(add, (v) => { d.detail = v; redraw(); }),
        d.detail === 'Black or bloody' && h('p.warn', { role: 'alert' }, 'Get medical care now. Black or bloody stools can mean bleeding inside.')),
      sec(h('h2', null, 'When?'), timeField(d.kind === 'Sleep' ? 'Woke up' : 'Time', d.time, (v) => { d.time = v; })), notes(d), errorLine()),
    foot(d, d.id && d, 'Save', 'ink', () => {
      if (!d.detail) return fail('Choose one of the answers first.');
      if (bad(d.time)) return fail(bad(d.time));
      return finish([{ ...d, id: d.id || uid() }], `${d.kind} saved`);
    }),
  ];
};

/* ---------- patterns ---------- */
function bar(label, hits, total, usual) {
  const x = (n) => `${n * 100}%`;
  const svg = s('svg', { 'aria-hidden': 'true' }, s('rect', { x: 0, y: 4, width: x(hits / total), height: 18, rx: 5, fill: '#8A2A62' }), s('rect', { x: x(usual), y: 0, width: 2, height: 26, fill: '#1C2B4A' }));
  return h('div.pat', null, h('div.row', null, h('b', null, label), h('span', null, `${hits} of ${total}`)), h('div.track', null, svg));
}
const ranked = () => { const c = {}; for (const r of live('symptom')) c[r.symptom] = (c[r.symptom] || 0) + 1; return Object.keys(c).sort((a, b) => c[b] - c[a]); };
SCREENS.patterns = () => {
  const names = ranked(); const name = names.includes(view.sym) ? view.sym : names[0]; const hours = view.hours || 4;
  const shell = (...k) => [head('Patterns'), h('div.body', null, ...k), h('div.dock', null, nav('patterns'))];
  if (!name) return shell(h('p.big', null, 'Log your meals and symptoms for a week or two, and patterns will show up here.'), h('p', null, 'Log meals on good days too. Without them, every food looks guilty.'));
  const p = L.patterns(rows, name, hours, Date.now()); const dp = L.dayPatterns(rows, name); const enough = p.total >= 10 && p.episodes >= 3;
  return shell(
    h('div.chips', null, names.map((n) => chip(n, n === name, () => { view.sym = n; redraw(); }))),
    !enough ? [h('p.big', null, `Not enough entries yet to say anything about ${name.toLowerCase()}.`), h('p', null, `So far: ${p.total} of 10 meals and ${p.episodes} of 3 times you felt it. Log meals on good days too.`)] : [
      h('p.big', null, `${name} started within ${hours} hours of these meals`),
      h('div.chips', { role: 'group', 'aria-label': 'Hours after eating' }, [2, 4, 8].map((n) => chip(`${n} hours`, n === hours, () => { view.hours = n; redraw(); }))),
      p.tags.length ? p.tags.map((t) => bar(t.tag, t.hits, t.total, p.hits / p.total)) : h('p', null, 'No food tag has been used on 3 meals yet.'),
      h('p.key', null, h('i'), `Your usual rate, ${p.hits} of all ${p.total} meals`),
      p.few.length > 0 && h('p.mute', null, `Fewer than 3 meals so far: ${p.few.join(', ')}.`),
      dp.list.length > 0 && [h('p.big', null, `Days with ${name.toLowerCase()}`), dp.list.map((x) => bar(x.label, x.hits, x.total, dp.sick / dp.days)), h('p.key', null, h('i'), `Your usual rate, ${dp.sick} of ${dp.days} days logged`)],
      h('p.note', null, p.pair ? `This is a clue, not proof. You often have ${p.pair.a.toLowerCase()} and ${p.pair.b.toLowerCase()} together, so they are hard to tell apart here.` : 'This is a clue, not proof. Small numbers can mislead, so talk to a doctor before cutting out foods.'),
    ]);
};

/* ---------- for doctor ---------- */
SCREENS.doctor = () => {
  const days = view.range || 28; const to = today(); const from = L.addDays(to, 1 - days); const now = Date.now();
  const d = L.doctorSummary(rows, from, to, now); const list = (c) => c.map(([n, x]) => `${n} (${x})`).join(', ');
  const main = d.symptoms[0]; const inRange = rows.filter((r) => { const x = L.dayOf(r.time || r.start); return x >= from && x <= to; });
  const p = main && L.patterns(inRange, main.name, 4, now); const trig = p && p.total >= 10 && p.episodes >= 3 ? p.tags.filter((t) => t.hits / t.total > p.hits / p.total).slice(0, 4) : [];
  const facts = (x) => [['How often', `${x.times} ${x.times === 1 ? 'time' : 'times'}, on ${x.days} of ${d.logged} days logged`], ['How bad', x.average ? `Average ${x.average} of 10, worst ${x.worst}` : ''], ['Lasts', x.typical !== null ? `Usually about ${L.span(x.typical)}` : ''],
    ['After food', x.afterFood ? `${x.afterFood} of ${x.times} within 4 hours of eating, usually after ${L.span(x.gap)}` : ''], ['Time of day', list(x.when)], ['Feels', list(x.feel)], ['Where', list(x.where)]].filter((f) => f[1]);
  const extra = [d.bloody.length && ['Black or bloody stools', d.bloody.map(L.shortDate).join(', ')], trig.length && [`Foods before ${main.name.toLowerCase()} more often than usual`, `${trig.map((t) => `${t.tag} (${t.hits} of ${t.total} meals)`).join(', ')}. Usual rate: ${p.hits} of ${p.total} meals, within 4 hours of eating.`],
    d.medicines.length && ['Medicines taken', list(d.medicines)], d.toilet.length && ['Toilet', list(d.toilet)]].filter(Boolean);
  const period = `${L.shortDate(from)} to ${L.shortDate(to)} ${to.slice(0, 4)}`;
  const foot2 = 'Logged by the patient. Patterns are clues, not a diagnosis.';
  const text = () => [`Food and symptom summary, ${period}`, `${d.logged} days logged, ${d.meals} meals`, ...d.symptoms.map((x) => `\n${x.name}\n${facts(x).map((f) => `${f[0]}: ${f[1]}`).join('\n')}`), ...extra.map((e) => `\n${e[0]}\n${e[1]}`), `\n${foot2}`].join('\n');
  return [head('For doctor'), h('div.body', null,
    h('div.chips.noprint', { role: 'group', 'aria-label': 'Period covered' }, [[14, '2 weeks'], [28, '4 weeks'], [91, '3 months']].map(([n, t]) => chip(t, n === days, () => { view.range = n; redraw(); }))),
    !d.symptoms.length ? h('p.big', null, 'No symptoms logged in this period.') : h('div.sheet', null,
      h('div', null, h('p.big', null, 'Food and symptom summary'), h('p', null, period), h('p.mute', null, `${d.logged} days logged, ${d.meals} meals`)),
      d.symptoms.map((x) => h('section', null, h('h2', null, x.name), h('dl', null, facts(x).map(([a, b]) => [h('dt', null, a), h('dd', null, b)])))),
      extra.map((e) => h('section', null, h('h2', null, e[0]), h('p', null, e[1]))),
      d.notes.length > 0 && h('section', null, h('h2', null, 'Notes'), h('ul', null, d.notes.slice(-12).map((n) => h('li', null, `${L.shortDate(n.day)}, ${n.symptom}: ${n.text}`)))),
      h('p.mute', null, foot2)),
    d.symptoms.length > 0 && h('div.two.noprint', null, h('button.btn', { onclick: () => print() }, 'Print or PDF'),
      h('button.btn.ink', { onclick: async () => { try { if (navigator.share) await navigator.share({ title: 'Food and symptom summary', text: text() }); else { await navigator.clipboard.writeText(text()); toast('Copied'); } } catch (e) { if (e.name !== 'AbortError') toast('Could not share'); } } }, 'Share as text'))),
  h('div.dock', null, nav('doctor'))];
};

/* ---------- settings ---------- */
const statusText = () => {
  const n = rows.filter((r) => r.pending).length; const wait = n ? `${n} ${n === 1 ? 'entry is' : 'entries are'} waiting to be sent.` : 'Everything is in your Sheet.';
  if (!conf.url) return `Not connected. ${live().length} entries are on this phone only.`;
  if (syncing) return 'Sending to your Sheet…';
  return `${conf.problem ? problemText(conf.problem) + ' ' : ''}${wait}${conf.synced ? ` Last sent ${L.dayTitle(L.dayOf(L.toLocal(new Date(conf.synced))), today()).toLowerCase()} at ${L.clock(L.toLocal(new Date(conf.synced)))}.` : ''}`;
};
const paintStatus = () => { const e = document.getElementById('status'); if (e) e.textContent = statusText(); };
SCREENS.settings = () => {
  const v = { url: conf.url || '', key: conf.key || '' };
  const err = h('p.err', { role: 'alert' });
  const connect = async () => {
    err.textContent = '';
    const url = v.url.trim(); const key = v.key.trim();
    if (!/^https:\/\/script\.google\.com\/[\w./-]+\/exec$/.test(url)) { err.textContent = 'The address should start with https://script.google.com and end in /exec.'; return; }
    if (!key) { err.textContent = 'Paste the key from the Connect tab.'; return; }
    const old = { ...conf }; Object.assign(conf, { url, key });
    btn.disabled = true; btn.textContent = 'Checking…';
    let r; do { r = await sync({ pull: true }); if (r.error === 'busy') await new Promise((k) => setTimeout(k, 500)); } while (r.error === 'busy');
    btn.disabled = false; btn.textContent = 'Save and connect';
    if (!r.ok) { err.textContent = problemText(r.error); if (r.error !== 'net') { conf = { ...old, problem: old.problem || '' }; await saveConf(); } paintStatus(); return; }
    render(); toast('Connected to your Sheet');
  };
  const btn = h('button.btn.ink', { onclick: connect }, 'Save and connect');
  const download = () => {
    const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(live().map(L.norm), null, 1)], { type: 'application/json' })), download: `food-tracker-${today()}.json` });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  return [head('Settings', null, iconBtn('close', 'Close', () => go('today'))), h('div.body', null,
    sec(h('h2', null, 'Your Google Sheet'), h('p', { id: 'status' }, statusText()), conf.url && h('div', null, h('button.btn.thin', { onclick: async () => { const r = await sync({ pull: true }); if (r.ok) toast('Up to date'); paintStatus(); } }, 'Send now'))),
    field('Web app address', v.url, (x) => { v.url = x; }, { inputmode: 'url', autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false', placeholder: 'https://script.google.com/…/exec' }),
    field('Key', v.key, (x) => { v.key = x; }, { type: 'password', autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false', placeholder: 'From the Connect tab' }), err, h('div.row', null, btn),
    sec(h('h2', null, 'Backup'), h('p', null, 'Download a copy of your entries, or send them all again if you start a new Sheet.'),
      h('div.two', null, h('button.btn.thin', { onclick: download }, 'Download copy'), h('button.btn.thin', { disabled: !conf.url, onclick: async () => { await put(rows.map((r) => ({ ...r, pending: true }))); paintStatus(); const r = await sync(); toast(r.ok ? 'All entries sent' : problemText(r.error)); } }, 'Send all again'))),
    sec(h('h2', null, 'Get medical care now if you have'), h('p', null, 'Sudden or severe pain, a hard or very tender belly, vomiting blood, black or bloody stools, fainting, chest pain, or yellow skin or eyes.')))];
};

/* ---------- start ---------- */
async function start() {
  try { await openDb(); } catch { $app.replaceChildren(h('div.body', null, h('h1', null, 'Storage is blocked'), h('p', null, 'This app keeps your entries on your phone, and the browser is not allowing that. Open it in a normal Chrome window, not a private one.'))); return; }
  render(); toNow();
  const jump = () => { const n = location.hash.slice(1); if (!n) return; history.replaceState(history.state, '', location.pathname); if (n === 'food') newFood(); if (n === 'symptom') newSymptom(); };
  jump(); addEventListener('hashchange', jump);
  navigator.storage?.persist?.().catch(() => {});
  if ('serviceWorker' in navigator) {
    const had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').catch(() => {});
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) toast('A new version is ready', 'Restart', () => location.reload()); });
  }
  sync();
  addEventListener('online', () => sync());
  let seen = today();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    sync(); if (view.name === 'today') { if (view.day === seen) view.day = today(); render(); } seen = today();
  });
  setInterval(() => { if (view.name === 'today' && document.visibilityState === 'visible' && !$app.contains(document.activeElement)) { const y = scrollY; render(); scrollTo(0, y); } }, 60000);
}
start();
