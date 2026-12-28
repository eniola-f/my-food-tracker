// Pure functions: dates, wording and sums. No screen or storage code here.
export const MIN = 60000;
export const HOUR = 60 * MIN;
const p2 = (n) => String(n).padStart(2, '0');

// Times are stored as local wall-clock text, "2026-12-27T18:30".
export const toLocal = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`;
export const dayOf = (s) => (s || '').slice(0, 10);
export const ms = (s) => new Date(s).getTime();
export const valid = (s) => /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(s || '') && !Number.isNaN(ms(s));
export const addDays = (day, n) => { const d = new Date(day + 'T12:00'); d.setDate(d.getDate() + n); return dayOf(toLocal(d)); };

export function clock(s) {
  const d = new Date(s); const h = d.getHours();
  return `${h % 12 || 12}:${p2(d.getMinutes())} ${h < 12 ? 'am' : 'pm'}`;
}
export function shortDate(day) {
  return new Date(day + 'T12:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}
export function dayTitle(day, today) {
  if (day === today) return 'Today';
  if (day === addDays(today, -1)) return 'Yesterday';
  return new Date(day + 'T12:00').toLocaleDateString('en-GB', { weekday: 'long' });
}
export function span(millis) {
  const m = Math.max(0, Math.round(millis / MIN));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h >= 48) return `${Math.floor(h / 24)} days`;
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

const live = (rows, type) => rows.filter((r) => r.type === type && !r.deleted);
export const byTime = (a, b) => ((a.time || a.start) < (b.time || b.start) ? -1 : 1);

// A symptom nobody closed is treated as lasting 12 hours at most.
export const OPEN_LIMIT = 12 * HOUR;
export const endMs = (s, now) => (s.end ? ms(s.end) : Math.min(now, ms(s.start) + OPEN_LIMIT));

// The most recent food eaten in the 4 hours before a symptom began.
export function mealBefore(symptom, rows, hours = 4) {
  const t = ms(symptom.start);
  return live(rows, 'meal').filter((m) => ms(m.time) < t && t - ms(m.time) <= hours * HOUR).sort(byTime).pop() || null;
}

// How often a symptom starts within `hours` of eating, for all meals and for each tag.
// Left out: meals too recent to judge, and meals eaten while the symptom was already there.
export function patterns(rows, symptom, hours, now, minMeals = 3) {
  const eps = live(rows, 'symptom').filter((s) => s.symptom === symptom);
  const meals = [];
  for (const m of live(rows, 'meal')) {
    const t = ms(m.time);
    if (eps.some((s) => ms(s.start) <= t && endMs(s, now) > t)) continue;
    const hit = eps.some((s) => ms(s.start) > t && ms(s.start) - t <= hours * HOUR);
    if (!hit && t + hours * HOUR > now) continue;
    meals.push({ tags: m.tags || [], hit });
  }
  const tags = {};
  for (const m of meals) for (const g of m.tags) {
    const x = tags[g] || (tags[g] = { tag: g, hits: 0, total: 0 });
    x.total += 1; if (m.hit) x.hits += 1;
  }
  const all = Object.values(tags);
  const shown = all.filter((x) => x.total >= minMeals).sort((a, b) => b.hits / b.total - a.hits / a.total || b.total - a.total);
  const few = all.filter((x) => x.total < minMeals).map((x) => x.tag).sort();
  // Two foods usually eaten together cannot be told apart.
  let pair = null;
  if (shown.length > 1 && shown[0].hits) {
    const top = shown[0];
    for (const o of shown.slice(1)) {
      const both = meals.filter((m) => m.tags.includes(top.tag) && m.tags.includes(o.tag)).length;
      if (both >= 2 && both / top.total >= 0.5 && (!pair || both > pair.both)) pair = { a: top.tag, b: o.tag, both };
    }
  }
  return { episodes: eps.length, total: meals.length, hits: meals.filter((m) => m.hit).length, tags: shown, few, pair };
}

// Days with a sleep, stress or period entry, and how many of them had the symptom.
export function dayPatterns(rows, symptom, minDays = 3) {
  const days = new Set(rows.filter((r) => !r.deleted).map((r) => dayOf(r.time || r.start)));
  const sick = new Set(live(rows, 'symptom').filter((s) => s.symptom === symptom).map((s) => dayOf(s.start)));
  const g = {};
  for (const o of live(rows, 'other')) {
    if (!['Sleep', 'Stress', 'Period'].includes(o.kind) || !o.detail) continue;
    const k = `${o.kind}: ${o.detail.charAt(0).toLowerCase()}${o.detail.slice(1)}`;
    (g[k] || (g[k] = new Set())).add(dayOf(o.time));
  }
  const list = Object.entries(g).filter(([, d]) => d.size >= minDays)
    .map(([label, d]) => ({ label, total: d.size, hits: [...d].filter((x) => sick.has(x)).length }))
    .sort((a, b) => b.hits / b.total - a.hits / a.total);
  return { list, days: days.size, sick: sick.size };
}

const count = (list) => {
  const c = {}; for (const x of list) c[x] = (c[x] || 0) + 1;
  return Object.entries(c).sort((a, b) => b[1] - a[1]);
};

export function doctorSummary(rows, from, to, now) {
  const inR = rows.filter((r) => { const d = dayOf(r.time || r.start); return !r.deleted && d >= from && d <= to; });
  const sy = live(inR, 'symptom'); const names = count(sy.map((s) => s.symptom)).map((x) => x[0]);
  const parts = [['Night', 0, 6], ['Morning', 6, 12], ['Afternoon', 12, 18], ['Evening', 18, 24]];
  const symptoms = names.map((name) => {
    const e = sy.filter((s) => s.symptom === name);
    const sev = e.map((s) => Number(s.severity)).filter(Boolean);
    const durs = e.filter((s) => s.end).map((s) => ms(s.end) - ms(s.start)).sort((a, b) => a - b);
    const mid = durs.length ? (durs[(durs.length - 1) >> 1] + durs[durs.length >> 1]) / 2 : null;
    const after = e.map((s) => { const m = mealBefore(s, rows); return m ? ms(s.start) - ms(m.time) : null; }).filter((x) => x !== null).sort((a, b) => a - b);
    return {
      name, times: e.length, days: new Set(e.map((s) => dayOf(s.start))).size,
      average: sev.length ? Math.round((sev.reduce((a, b) => a + b, 0) / sev.length) * 10) / 10 : null,
      worst: sev.length ? Math.max(...sev) : null, typical: mid,
      afterFood: after.length, gap: after.length ? (after[(after.length - 1) >> 1] + after[after.length >> 1]) / 2 : null,
      feel: count(e.flatMap((s) => s.feel || [])), where: count(e.flatMap((s) => s.where || [])),
      when: parts.map(([n, a, b]) => [n, e.filter((s) => { const h = new Date(s.start).getHours(); return h >= a && h < b; }).length]).filter((x) => x[1]),
    };
  });
  const ot = live(inR, 'other');
  return {
    logged: new Set(inR.map((r) => dayOf(r.time || r.start))).size, meals: live(inR, 'meal').length, symptoms,
    medicines: count(ot.filter((o) => o.kind === 'Medicine').map((o) => o.detail)),
    toilet: count(ot.filter((o) => o.kind === 'Toilet').map((o) => o.detail)),
    bloody: ot.filter((o) => o.detail === 'Black or bloody').map((o) => dayOf(o.time)).sort(),
    notes: inR.filter((r) => r.type === 'symptom' && r.notes).sort(byTime).map((r) => ({ day: dayOf(r.start), symptom: r.symptom, text: r.notes })),
  };
}

// Vertical positions for one day. Cards keep their order and never overlap.
export function layout(cards, startHour, pxPerHour, minHeight) {
  const last = { left: -1e9, right: -1e9 };
  const sorted = [...cards].sort((a, b) => a.at - b.at);
  sorted.forEach((c, i) => {
    const natural = (c.at - startHour) * pxPerHour;
    c.y = Math.max(natural, last[c.side] + 5);
    const need = c.minHeight || minHeight;
    let h = Math.max(need, (c.length || 0) * pxPerHour);
    const next = sorted.slice(i + 1).find((n) => n.side === c.side);
    if (next) h = Math.max(need, Math.min(h, (next.at - startHour) * pxPerHour - c.y - 5));
    c.h = h; last[c.side] = c.y + h;
  });
  return sorted;
}

// Take in rows from the Sheet. Entries on this phone that have not been sent yet win.
export function merge(local, remote) {
  const map = new Map(local.map((r) => [r.id, r]));
  const changed = [];
  for (const r of remote) {
    const mine = map.get(r.id);
    if (mine && mine.pending) continue;
    const row = { ...r, pending: false };
    if (!mine || JSON.stringify(norm(mine)) !== JSON.stringify(norm(row))) changed.push(row);
  }
  return changed;
}
const FIELDS = ['id', 'type', 'time', 'start', 'end', 'food', 'portion', 'tags', 'symptom', 'severity', 'feel', 'where', 'kind', 'detail', 'notes', 'updated', 'deleted'];
export const norm = (r) => Object.fromEntries(FIELDS.filter((f) => r[f] !== undefined && r[f] !== '' && r[f] !== false && !(Array.isArray(r[f]) && !r[f].length)).map((f) => [f, r[f]]));
