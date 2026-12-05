// Derived numbers for the journal (durations, zone totals, CSV), computed from the event rows so they cannot drift.
import { journal, events, ZONES } from './sample-journal.js';

export const toSec = (t) => {
  const [h, m, s] = t.split(':').map(Number);
  return h * 3600 + m * 60 + s;
};

export function fmtDur(sec) {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export function words(sec) {
  const m = Math.floor(sec / 60), s = sec % 60;
  return m ? `${m} min ${String(s).padStart(2, '0')} s` : `${s} s`;
}

// Rows with their number (gaps are not numbered) and duration in seconds when the row spans time.
export const rows = (() => {
  let n = 0;
  return events.map((e) => ({ ...e, n: e.gap ? null : ++n, dur: e.until ? toSec(e.until) - toSec(e.t) : null }));
})();

export const totals = (() => {
  const start = toSec(rows[0].t), end = toSec(rows[rows.length - 1].t);
  const starts = rows.filter((r) => r.zone).map((r) => ({ id: r.zone, s: toSec(r.t) }));
  const zones = ZONES.map((z) => {
    const i = starts.findIndex((x) => x.id === z.id);
    const s = starts[i].s, e = i + 1 < starts.length ? starts[i + 1].s : end;
    const unseen = rows.filter((r) => r.gap && toSec(r.t) >= s && toSec(r.t) < e).reduce((a, r) => a + r.dur, 0);
    return { ...z, start: s, sec: e - s, unseen };
  });
  const gaps = rows.filter((r) => r.gap);
  return {
    arrival: rows[0].t, departure: rows[rows.length - 1].t, sec: end - start, zones,
    stops: rows.filter((r) => r.stop).length, exceptions: rows.filter((r) => r.flag).length,
    gaps: gaps.length, unseen: gaps.reduce((a, r) => a + r.dur, 0),
  };
})();

function cell(v) {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function timelineCsv() {
  const head = ['journal_id', 'row', 'date', 'time_local', 'until_local', 'time_zone', 'zone_or_lane', 'event', 'duration_s', 'duration', 'camera', 'source', 'confidence', 'needs_review', 'note', 'data'];
  const lines = [head];
  for (const r of rows) {
    lines.push([journal.id, r.n ?? '', journal.date, r.t, r.until || '', journal.tz, r.where, r.event, r.dur ?? '', r.dur != null ? fmtDur(r.dur) : '',
      r.cam || '', r.src || 'not observed', r.conf != null ? r.conf.toFixed(2) : '', r.flag ? 'yes' : 'no', r.flag ? `${r.flag}${r.note ? ' ' + r.note : ''}` : r.note || '', 'SAMPLE']);
  }
  return lines.map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n';
}

export async function sha256(text) {
  if (!globalThis.crypto?.subtle) return null;
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
