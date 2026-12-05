// Live border wait data from CBP (bwt.cbp.gov), refreshed every 5 minutes, with the saved snapshot as a clearly
// marked fallback. Empty fields stay null ("not reported"); nothing is filled in.
const FEED = 'https://bwt.cbp.gov/api/bwtnew';
const GRAPH = (port, iso) => `https://bwt.cbp.gov/api/bwtwaittimegraph/03${port}/${iso}`;
export const PORT = '380102';
export const COMPARE = [['380102', 'Gordie Howe Bridge'], ['380001', 'Ambassador Bridge'], ['380002', 'Windsor Tunnel']];

const num = (v) => (v === '' || v == null || !Number.isFinite(+v) ? null : +v);
const str = (v) => (v == null || String(v).trim() === '' ? null : String(v).trim());

async function getJson(url, ms = 10000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctl.signal, cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function lanes(group, key = 'standard_lanes') {
  const s = group?.[key] || {};
  return { max: num(group?.maximum_lanes), open: num(s.lanes_open), delay: num(s.delay_minutes), status: str(s.operational_status), updated: str(s.update_time) };
}

export function normalise(c) {
  return {
    port: String(c.port_number), name: str(c.crossing_name), status: str(c.port_status), date: str(c.date), time: str(c.time),
    trucks: lanes(c.commercial_vehicle_lanes), trucksFast: lanes(c.commercial_vehicle_lanes, 'FAST_lanes'),
    cars: lanes(c.passenger_vehicle_lanes), carsNexus: lanes(c.passenger_vehicle_lanes, 'NEXUS_SENTRI_lanes'),
  };
}

function hourly(json) {
  const row = Array.isArray(json) ? json[0] : json;
  const pick = (slots, prefix = 'standard_lane') =>
    (slots || []).map((s) => ({ hour: num(s.time), today: num(s[`${prefix}_today_wait`]), average: num(s[`${prefix}_average_wait`]) })).filter((s) => s.hour != null);
  return { trucks: pick(row?.commercial_time_slots?.commercial_slot), cars: pick(row?.private_time_slots?.private_slot ?? row?.passenger_time_slots?.passenger_slot) };
}

export function createLive({ snapshotUrl, dayIso, onUpdate }) {
  const state = { source: null, fetchedAt: null, crossings: new Map(), hourly: null, error: null };
  async function refresh() {
    try {
      const list = await getJson(FEED);
      if (!Array.isArray(list)) throw new Error('unexpected feed shape');
      state.crossings = new Map(list.filter((c) => COMPARE.some(([p]) => p === String(c.port_number))).map((c) => [String(c.port_number), normalise(c)]));
      state.source = 'live';
      state.fetchedAt = new Date();
      state.error = null;
    } catch (e) {
      state.error = e.message;
      try {
        const snap = await getJson(snapshotUrl);
        state.crossings = new Map((snap.crossings || []).map((c) => [String(c.port_number), normalise(c)]));
        state.source = 'saved';
        state.fetchedAt = snap.fetched ? new Date(snap.fetched) : null;
      } catch {
        state.source = 'none';
      }
    }
    try {
      state.hourly = hourly(await getJson(GRAPH(PORT, dayIso())));
    } catch {
      state.hourly = null;
    }
    onUpdate(state);
  }
  refresh();
  setInterval(refresh, 5 * 60 * 1000);
  return { state, refresh };
}
