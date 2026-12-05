// Loads one site's data files (site/data/<id>/), falling back to the dev stub while the real files are missing.
const LISTS = ['roads', 'lanes', 'booths', 'buildings', 'areas', 'rails', 'poles', 'routes'];
const GROUPS = ['food', 'shop', 'fuel', 'fitness', 'school', 'health', 'worship', 'park', 'lodging', 'culture', 'service', 'industry', 'transport', 'civic'];

async function getJson(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

async function firstOf(urls) {
  const errors = [];
  for (const url of urls) {
    try {
      return { url, json: await getJson(url) };
    } catch (e) {
      errors.push(e.message);
    }
  }
  throw new Error(errors.join('; '));
}

const isPts = (a) => Array.isArray(a) && a.length >= 2 && a.every((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));

function checkSite(site, warn) {
  if (!site || !site.meta || !site.meta.origin || !Number.isFinite(site.meta.origin.lat)) throw new Error('site.json has no meta.origin');
  const out = { ...site };
  for (const key of LISTS) {
    if (!Array.isArray(site[key])) {
      warn(`site.json: "${key}" missing, treated as empty`);
      out[key] = [];
    }
  }
  const keep = (key, ok) => {
    const good = out[key].filter(ok);
    if (good.length < out[key].length) warn(`site.json: dropped ${out[key].length - good.length} malformed ${key}`);
    out[key] = good;
  };
  keep('roads', (r) => isPts(r.points));
  keep('lanes', (l) => isPts(l.centre));
  keep('booths', (b) => Number.isFinite(b.x) && Number.isFinite(b.y));
  keep('buildings', (b) => isPts(b.outline) && b.outline.length >= 3);
  keep('areas', (a) => isPts(a.outline) && a.outline.length >= 3);
  keep('rails', (r) => isPts(r.points));
  keep('poles', (p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  keep('routes', (r) => isPts(r.path) && ['passenger', 'commercial'].includes(r.group));
  return out;
}

function checkPlaces(places, warn) {
  if (!Array.isArray(places)) {
    warn('places.json is not a list');
    return [];
  }
  const good = places.filter((p) => p && p.name && Number.isFinite(p.x) && Number.isFinite(p.y));
  if (good.length < places.length) warn(`places.json: dropped ${places.length - good.length} malformed places`);
  return good.map((p) => ({ ...p, group: GROUPS.includes(p.group) ? p.group : 'service', distance_m: Number.isFinite(p.distance_m) ? p.distance_m : Math.hypot(p.x, p.y) }));
}

export async function loadSite(siteId) {
  const warnings = [];
  const warn = (m) => {
    warnings.push(m);
    console.warn(m);
  };
  const real = `../data/${siteId}/`;
  const site = await firstOf([`${real}site.json`, './dev-stub/site.json']);
  const places = await firstOf([`${real}places.json`, './dev-stub/places.json']).catch(() => ({ url: null, json: [] }));
  const stub = site.url.includes('dev-stub') || (places.url || '').includes('dev-stub');
  if (stub) warn('Using the development stub data (site/app/dev-stub); the real site files were not found.');
  return { site: checkSite(site.json, warn), places: checkPlaces(places.json, warn), stub, sources: { site: site.url, places: places.url }, warnings };
}

export async function loadManifest(url) {
  try {
    return await getJson(url);
  } catch (e) {
    console.info(`No manifest at ${url} (${e.message})`);
    return null;
  }
}

export { GROUPS };
