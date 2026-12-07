// The dashboard frame: LIVE tiles from CBP on the left, SIMULATED tiles from the running traffic at the bottom.
// The two groups are drawn and labelled separately and never share a tile.
import { COMPARE } from './live.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const NR = '<span class="nr">not reported</span>';
const show = (v, unit = '') => (v == null ? NR : `${v}${unit}`);

function delayText(l) {
  if (l.delay == null && !l.status) return NR;
  if (l.delay === 0 || /no delay/i.test(l.status || '')) return 'no delay';
  return l.delay != null ? `${l.delay} min` : esc(l.status);
}

function laneTile(title, l, fallbackMax) {
  const max = l.max ?? fallbackMax;
  const pct = l.open != null && max ? Math.round((100 * l.open) / max) : 0;
  return `<div class="tile"><h6>${title}</h6><div class="big">${l.open == null ? NR : `${l.open}<small> of ${show(max)} open</small>`}</div>
    <div class="meter"><i style="width:${pct}%"></i></div><div class="sub">Delay: <b>${delayText(l)}</b></div></div>`;
}

function hourlyChart(h, nowHour) {
  if (!h || (!h.cars.length && !h.trucks.length)) return `<div class="chart empty">Hourly waits ${NR}</div>`;
  const W = 260, H = 92, pad = 16;
  const all = [...h.cars, ...h.trucks].flatMap((s) => [s.today, s.average]).filter((v) => v != null);
  const top = Math.max(15, ...all);
  const x = (hr) => pad + (hr / 23) * (W - pad - 4);
  const y = (v) => H - 14 - (v / top) * (H - 26);
  const bars = (list, cls, dx) => list.filter((s) => s.today != null && s.hour <= nowHour).map((s) => `<rect class="${cls}" x="${x(s.hour) + dx}" y="${y(s.today)}" width="3.4" height="${Math.max(0.5, H - 14 - y(s.today))}"/>`).join('');
  const avg = (list, cls) => `<polyline class="${cls}" points="${list.filter((s) => s.average != null).map((s) => `${x(s.hour) + 1.7},${y(s.average)}`).join(' ')}"/>`;
  const ticks = [0, 6, 12, 18, 23].map((hr) => `<text x="${x(hr)}" y="${H - 2}">${hr}</text>`).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Wait by hour today">
    <text class="axis" x="2" y="10">${top} min</text><line class="base" x1="${pad}" x2="${W - 4}" y1="${H - 14}" y2="${H - 14}"/>
    ${bars(h.cars, 'car', -1.8)}${bars(h.trucks, 'truck', 1.8)}${avg(h.cars, 'avg-car')}${avg(h.trucks, 'avg-truck')}${ticks}</svg>
    <div class="legend"><i class="car"></i>Cars today <i class="truck"></i>Trucks today <i class="avg"></i>Average</div>`;
}

export function renderLive(el, state, { port, nowHour, linked, sim = true, lanes = {} }) {
  const c = port ? state.crossings.get(port) : null;
  const tag = state.source === 'live' ? '<span class="chip live">Live · border patrol feed</span>' : state.source === 'saved' ? '<span class="chip saved">Saved reading</span>' : '<span class="chip off">No data</span>';
  const when = state.source === 'saved' && state.fetchedAt ? `Saved ${state.fetchedAt.toLocaleString('en-US', { timeZone: 'America/Detroit', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : '';
  const updated = c?.cars.updated || c?.trucks.updated;
  el.innerHTML = `<header class="grouphead"><h5>Live border status</h5>${tag}<button class="panel-x" type="button" data-close="left" aria-label="Close the live panel" title="Close">✕</button></header>
    ${!c ? `<div class="tile">${NR}</div>` : `
    <div class="tile status ${c.status && /open/i.test(c.status) ? 'ok' : 'warn'}"><h6>Port status</h6><div class="big">${show(esc(c.status))}</div>
      <div class="sub">Feed update: <b>${updated ? esc(updated) : NR}</b>${when ? `<br>${esc(when)}` : ''}</div></div>
    <div class="pair">${laneTile('Truck lanes', c.trucks, lanes.commercial || null)}${laneTile('Car lanes', c.cars, lanes.passenger || null)}</div>`}
    <div class="tile"><h6>Wait by hour today (minutes)</h6>${hourlyChart(state.hourly, nowHour)}</div>
    <div class="tile"><h6>Detroit crossings</h6><table class="cmp"><tr><th></th><th>Cars</th><th>Trucks</th></tr>
      ${COMPARE.map(([p, name]) => {
        const x = state.crossings.get(p);
        const cell = (l) => (l ? `${l.open == null ? '–' : l.open}/${l.max ?? '–'} · ${delayText(l)}` : NR);
        return `<tr class="${p === port ? 'me' : ''}"><td>${esc(name)}</td><td>${x ? cell(x.cars) : NR}</td><td>${x ? cell(x.trucks) : NR}</td></tr>`;
      }).join('')}</table><div class="sub">lanes open / maximum · delay</div></div>
    ${sim ? `<div class="note">${linked ? 'Linked: the simulation opens as many booths as the feed reports open.' : 'Simulation runs all booths open.'}</div>` : ''}
    <div class="src">Source: public border wait times feed</div>`;
}

export function createSimStats(el, traffic, site) {
  const lanes = site.lanes.map((l) => ({ id: l.id, group: l.group, number: l.number }));
  const done = [];
  traffic.on('cleared', (v) => done.push({ t: traffic.time, group: v.group, wait: v.boothEnd - (v.queueStart ?? v.boothStart), lane: v.route.lane_id }));
  const fmt = (s) => (s == null ? '—' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`);
  return {
    render(closed) {
      const now = traffic.time, win = Math.min(1800, Math.max(60, now));
      while (done.length && done[0].t < now - 1800) done.shift();
      const recent = done.filter((d) => d.t >= now - win);
      const per = (g) => Math.round((recent.filter((d) => d.group === g).length * 3600) / win);
      const waits = (g) => recent.filter((d) => d.group === g).map((d) => d.wait);
      const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
      const st = traffic.stats();
      const q = new Map(lanes.map((l) => [l.id, 0]));
      for (const v of traffic.vehicles) if (v.state !== 'cleared' && v.queueStart != null) q.set(v.route.lane_id, (q.get(v.route.lane_id) || 0) + 1);
      const busiest = [...q.entries()].sort((a, b) => b[1] - a[1])[0];
      const bl = lanes.find((l) => l.id === busiest?.[0]);
      const maxQ = Math.max(4, ...q.values());
      const strip = lanes.map((l) => {
        const n = q.get(l.id) || 0, shut = closed?.has(l.id);
        return `<i class="${l.group}${shut ? ' shut' : ''}" title="${l.group} lane ${l.number}: ${shut ? 'closed' : `${n} queued`}" style="height:${shut ? 100 : 6 + (94 * n) / maxQ}%"></i>`;
      }).join('');
      el.innerHTML = `<header class="grouphead"><h5>Simulated traffic</h5><span class="chip sim">Simulated</span><button class="panel-x" type="button" data-close="bottom" aria-label="Close the stats" title="Close">✕</button></header>
        <div class="tiles">
          <div class="tile"><h6>On site</h6><div class="big">${st.passenger + st.commercial}</div><div class="sub">${st.passenger} cars · ${st.commercial} trucks</div></div>
          <div class="tile"><h6>Through / hour</h6><div class="big">${per('passenger')}<small> / </small>${per('commercial')}</div><div class="sub">cars / trucks · last ${Math.round(win / 60)} sim min</div></div>
          <div class="tile"><h6>Car wait</h6><div class="big">${fmt(avg(waits('passenger')))}<small> avg</small></div><div class="sub">longest ${fmt(waits('passenger').length ? Math.max(...waits('passenger')) : null)}</div></div>
          <div class="tile"><h6>Truck wait</h6><div class="big">${fmt(avg(waits('commercial')))}<small> avg</small></div><div class="sub">longest ${fmt(waits('commercial').length ? Math.max(...waits('commercial')) : null)}</div></div>
          <div class="tile wide"><h6>Queue per lane <span class="muted">· busiest: ${bl && busiest[1] ? `${bl.group === 'commercial' ? 'truck' : 'car'} lane ${bl.number} (${busiest[1]})` : 'none'}</span></h6><div class="strip">${strip}</div>
            <div class="sub"><i class="k passenger"></i>car lanes <i class="k commercial"></i>truck lanes <i class="k shut"></i>closed</div></div>
        </div>`;
    },
  };
}
