/**
 * Food and symptom tracker: the script that lets the app read and write this Sheet.
 * @OnlyCurrentDoc
 *
 * Paste this into Extensions > Apps Script, run "setup" once, then deploy it as a
 * web app (Execute as: Me. Who has access: Anyone). Requests without the key on the
 * "Connect" tab are refused.
 */

var TABS = {
  meal: { name: 'Meals', cols: ['id', 'time', 'food', 'portion', 'tags', 'notes', 'updated', 'deleted'] },
  symptom: { name: 'Symptoms', cols: ['id', 'start', 'end', 'symptom', 'severity', 'feel', 'where', 'notes', 'updated', 'deleted'] },
  other: { name: 'Other', cols: ['id', 'time', 'kind', 'detail', 'notes', 'updated', 'deleted'] }
};
var LISTS = { tags: true, feel: true, where: true };
var TIMES = { time: true, start: true, end: true };

function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(TABS).forEach(function (type) { tab_(ss, type); });
  var props = PropertiesService.getScriptProperties();
  var key = props.getProperty('KEY');
  if (!key) {
    key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 40);
    props.setProperty('KEY', key);
  }
  var c = ss.getSheetByName('Connect') || ss.insertSheet('Connect');
  c.getRange('A1:B4').setNumberFormat('@');
  c.getRange('A1').setValue('Web app address');
  c.getRange('A2').setValue('Key');
  c.getRange('B2').setValue(key);
  c.getRange('A4').setValue('Paste the web app address into B1 after you deploy, then copy both into the app on your phone. Anyone with both can read your entries, so keep this Sheet private.');
  c.getRange('A1:A2').setFontWeight('bold');
  c.setColumnWidth(1, 160);
  c.setColumnWidth(2, 640);
}

/** Run this if the key may have been seen by someone else, then enter the new key in the app. */
function changeKey() {
  PropertiesService.getScriptProperties().deleteProperty('KEY');
  setup();
}

function tab_(ss, type) {
  var t = TABS[type];
  var sh = ss.getSheetByName(t.name);
  if (!sh) {
    sh = ss.insertSheet(t.name);
    sh.getRange(1, 1, sh.getMaxRows(), t.cols.length).setNumberFormat('@');
    if (type === 'symptom') sh.getRange(2, t.cols.indexOf('severity') + 1, sh.getMaxRows() - 1, 1).setNumberFormat('0');
    sh.getRange(1, 1, 1, t.cols.length).setValues([t.cols]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function doGet() {
  return json_({ ok: true, app: 'food-tracker' });
}

function doPost(e) {
  try {
    var body = JSON.parse(e.postData.contents);
    var key = PropertiesService.getScriptProperties().getProperty('KEY');
    if (!key || body.key !== key) return json_({ ok: false, error: 'key' });
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      var ss = SpreadsheetApp.getActiveSpreadsheet();
      var saved = write_(ss, body.changes || []);
      return json_({ ok: true, saved: saved, rows: body.pull ? read_(ss) : null });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

function write_(ss, changes) {
  var saved = [];
  Object.keys(TABS).forEach(function (type) {
    var mine = changes.filter(function (c) { return c && c.type === type && c.id; });
    if (!mine.length) return;
    var sh = tab_(ss, type);
    var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
    var idCol = head.indexOf('id'), upCol = head.indexOf('updated');
    TABS[type].cols.forEach(function (c) { if (head.indexOf(c) < 0) throw new Error('The "' + c + '" column is missing from the ' + TABS[type].name + ' tab'); });
    var n = sh.getLastRow() - 1;
    var old = n > 0 ? sh.getRange(2, 1, n, head.length).getDisplayValues() : [];
    var at = {};
    old.forEach(function (r, i) { if (r[idCol]) at[r[idCol]] = i; });
    var added = [], addedAt = {};
    mine.forEach(function (c) {
      var i = at[c.id];
      if (i !== undefined && Number(old[i][upCol]) >= Number(c.updated)) { saved.push(c.id); return; }
      var row = head.map(function (h) { return TABS[type].cols.indexOf(h) >= 0 ? cell_(h, c[h]) : ''; });
      if (i !== undefined) update_(sh, i + 2, head, row, TABS[type].cols);
      else if (addedAt[c.id] !== undefined) added[addedAt[c.id]] = row;
      else { addedAt[c.id] = added.length; added.push(row); }
      saved.push(c.id);
    });
    if (added.length) {
      var start = sh.getLastRow() + 1;
      var short = start + added.length - 1 - sh.getMaxRows();
      if (short > 0) sh.insertRowsAfter(sh.getMaxRows(), short + 200);
      sh.getRange(start, 1, added.length, head.length)
        .setNumberFormats(added.map(function () { return formats_(head); })).setValues(added);
    }
  });
  return saved;
}

/** Writes only the app's own columns, so any columns you add yourself are left alone. */
function update_(sh, rowNo, head, row, cols) {
  for (var a = 0; a < head.length; a++) {
    if (cols.indexOf(head[a]) < 0) continue;
    var b = a;
    while (b + 1 < head.length && cols.indexOf(head[b + 1]) >= 0) b++;
    sh.getRange(rowNo, a + 1, 1, b - a + 1).setNumberFormats([formats_(head.slice(a, b + 1))]).setValues([row.slice(a, b + 1)]);
    a = b;
  }
}

function formats_(head) {
  return head.map(function (h) { return h === 'severity' ? '0' : '@'; });
}

function cell_(name, v) {
  if (name === 'deleted') return v ? 'yes' : '';
  if (v === undefined || v === null) return '';
  if (LISTS[name]) v = [].concat(v).join(', ');
  if (TIMES[name]) v = String(v).replace('T', ' ');
  if (name === 'severity') return v === '' ? '' : Number(v);
  return safe_(String(v).slice(0, 5000));
}

/** Text that starts like a formula is stored as plain text. */
function safe_(v) {
  return /^[=+\-@]/.test(v) ? "'" + v : v;
}

function read_(ss) {
  var out = [];
  Object.keys(TABS).forEach(function (type) {
    var sh = tab_(ss, type);
    var n = sh.getLastRow() - 1;
    if (n < 1) return;
    var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
    sh.getRange(2, 1, n, head.length).getDisplayValues().forEach(function (r) {
      var o = { type: type };
      TABS[type].cols.forEach(function (c) {
        var k = head.indexOf(c), v = k < 0 ? '' : r[k].replace(/^'(?=[=+\-@])/, '');
        if (LISTS[c]) v = v ? v.split(',').map(function (x) { return x.trim(); }).filter(String) : [];
        else if (TIMES[c]) v = v.trim().replace(' ', 'T').slice(0, 16);
        else if (c === 'severity' || c === 'updated') v = Number(v) || 0;
        else if (c === 'deleted') v = /^(yes|true)$/i.test(v.trim());
        o[c] = v;
      });
      if (o.id) out.push(o);
    });
  });
  return out;
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
