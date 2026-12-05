// Sun position (NOAA solar equations) and local-time helpers for the site's time zone.
const RAD = Math.PI / 180;

export function sunPosition(date, lat, lon) {
  const jd = date.getTime() / 86400000 + 2440587.5;
  const T = (jd - 2451545) / 36525;
  const L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const C = Math.sin(M * RAD) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * M * RAD) * (0.019993 - 0.000101 * T) + Math.sin(3 * M * RAD) * 0.000289;
  const omega = 125.04 - 1934.136 * T;
  const lambda = L0 + C - 0.00569 - 0.00478 * Math.sin(omega * RAD);
  const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const eps = eps0 + 0.00256 * Math.cos(omega * RAD);
  const decl = Math.asin(Math.sin(eps * RAD) * Math.sin(lambda * RAD));
  const y = Math.tan((eps * RAD) / 2) ** 2;
  const eqTime = (4 / RAD) * (y * Math.sin(2 * L0 * RAD) - 2 * e * Math.sin(M * RAD) + 4 * e * y * Math.sin(M * RAD) * Math.cos(2 * L0 * RAD) - 0.5 * y * y * Math.sin(4 * L0 * RAD) - 1.25 * e * e * Math.sin(2 * M * RAD));
  const utcMin = date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60;
  const tst = (((utcMin + eqTime + 4 * lon) % 1440) + 1440) % 1440;
  const ha = (tst / 4 - 180) * RAD, phi = lat * RAD;
  const cosZ = Math.min(1, Math.max(-1, Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(ha)));
  const elevation = 90 - Math.acos(cosZ) / RAD;
  const azimuth = ((Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(phi) - Math.tan(decl) * Math.cos(phi)) / RAD + 180) % 360 + 360) % 360;
  return { elevation, azimuth };
}

function parts(date, timeZone) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(date);
  const g = (t) => +p.find((x) => x.type === t).value;
  return { y: g('year'), mo: g('month'), d: g('day'), h: g('hour'), mi: g('minute'), s: g('second') };
}

// Local calendar day in the zone, and the conversion between minutes-of-that-day and real instants.
export function localDay(timeZone, now = new Date()) {
  const p = parts(now, timeZone);
  const offsetAt = (date) => {
    const q = parts(date, timeZone);
    return (Date.UTC(q.y, q.mo - 1, q.d, q.h, q.mi, q.s) - Math.floor(date.getTime() / 1000) * 1000) / 60000;
  };
  const midnightGuess = Date.UTC(p.y, p.mo - 1, p.d) - offsetAt(now) * 60000;
  return {
    iso: `${p.y}-${String(p.mo).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`,
    nowMinutes: p.h * 60 + p.mi + p.s / 60,
    toDate: (minutes) => {
      const guess = new Date(midnightGuess + minutes * 60000);
      const fix = offsetAt(guess) - offsetAt(now);
      return new Date(guess.getTime() - fix * 60000);
    },
  };
}

// Sunrise, sunset (upper limb at the horizon, -0.833°) and solar noon in minutes of the local day.
export function sunTimes(day, lat, lon) {
  let rise = null, set = null, noon = 0, best = -90, prev = null;
  for (let m = 0; m <= 1440; m += 2) {
    const el = sunPosition(day.toDate(m), lat, lon).elevation;
    if (el > best) { best = el; noon = m; }
    if (prev != null) {
      if (prev < -0.833 && el >= -0.833) rise = m;
      if (prev >= -0.833 && el < -0.833) set = m;
    }
    prev = el;
  }
  return { rise, set, noon };
}

export const hhmm = (m) => (m == null ? '—' : `${String(Math.floor((((m % 1440) + 1440) % 1440) / 60)).padStart(2, '0')}:${String(Math.floor(((m % 60) + 60) % 60)).padStart(2, '0')}`);
