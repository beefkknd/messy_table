// A small card about one simulated vehicle: what it is, where it is in the process, how long it has waited.
const TYPES = {
  sedan: 'Sedan', hatchback: 'Hatchback', estate: 'Estate car', suv: 'SUV', 'suv-large': 'Full-size SUV', minivan: 'Minivan', pickup: 'Pickup truck',
  van: 'Van', 'van-small': 'Small van', coach: 'Coach (bus)', 'police-suv': 'Police SUV',
  'tractor-long-nose': 'Tractor (long nose, sleeper)', 'tractor-long-nose-daycab': 'Tractor (long nose, day cab)',
  'tractor-coe-daycab': 'Tractor (cab-over, day cab)', 'tractor-coe-sleeper': 'Tractor (cab-over, sleeper)',
  'rigid-box': 'Box truck', 'rigid-tipper': 'Tipper truck',
  'trailer-box': 'box trailer', 'trailer-container': 'container trailer', 'trailer-curtain': 'curtain-side trailer', 'trailer-flatbed-coils': 'flatbed trailer (steel coils)', 'trailer-tanker': 'tanker trailer',
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const mmss = (t) => (t == null || !Number.isFinite(t) ? '—' : `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`);

export function createVehicleCard(el, { traffic, site, onFollow, onClose }) {
  const lanes = new Map(site.lanes.map((l) => [l.id, l]));
  let v = null, timer = null;

  function row(k, val) {
    return `<dt>${k}</dt><dd>${val}</dd>`;
  }

  function render() {
    if (!v) return;
    const now = traffic.time;
    const lane = lanes.get(v.route.lane_id);
    const group = v.group === 'commercial' ? 'Commercial' : 'Passenger';
    const type = v.trailer ? `${TYPES[v.type]} + ${TYPES[v.trailer] || v.trailer}` : TYPES[v.type] || v.type;
    const queued = v.queueStart != null ? (v.boothStart ?? now) - v.queueStart : null;
    const booth = v.boothStart != null ? (v.boothEnd ?? now) - v.boothStart : null;
    const mph = v.dead ? 0 : v.v * 2.23694;
    el.innerHTML = `<header><h6>Vehicle <span class="chip sim">Simulated</span></h6><button class="x" title="Close">✕</button></header>
      <b class="vid">SIM-${String(v.id).padStart(5, '0')}</b>
      <dl>${row('Type', esc(type))}${row('Lane', `${group} lane ${esc(lane?.number ?? v.route.lane_id)}`)}${row('Booth', esc(v.route.booth_id))}
      ${row('State', `<span class="state s-${traffic.phase(v).replace(' ', '-')}">${v.dead ? 'left the port' : traffic.phase(v)}</span>`)}
      ${row('Speed', `${mph.toFixed(0)} mph <small>${(v.v * 3.6).toFixed(0)} km/h</small>`)}
      ${row('Since entry', mmss(now - v.born))}${row('Waited in queue', mmss(queued))}${row('At the booth', mmss(booth))}
      ${row('Exit', esc(v.route.exit || '—'))}</dl>
      <div class="row"><button class="primary follow">${onFollow.following?.() === v ? 'Following' : 'Follow this vehicle'}</button></div>`;
    el.querySelector('.x').onclick = () => close();
    el.querySelector('.follow').onclick = () => onFollow(v);
  }

  function close() {
    v = null;
    el.hidden = true;
    clearInterval(timer);
    onClose();
  }

  return {
    get vehicle() {
      return v;
    },
    show(vehicle) {
      v = vehicle;
      el.hidden = false;
      render();
      clearInterval(timer);
      timer = setInterval(render, 300);
    },
    close,
  };
}
