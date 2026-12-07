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

// The page's default site; only it may fall back to the dev stub (which is a Gordie Howe stand-in).
export const DEFAULT_SITE = 'gordie-howe';
const OLD_DEFAULTS = { 'gordie-howe': { cbp_port: '380102', features: { journal: true, cameras: true } } };

export class SiteNotFound extends Error {}

// meta.cbp_port and meta.features arrived after Gordie Howe's first files; until a site's file has them, Gordie Howe
// keeps what it always had and any other site gets no port and no sample features.
function withDefaults(meta) {
  const old = OLD_DEFAULTS[meta.id] || { cbp_port: null, features: { journal: false, cameras: false } };
  const f = meta.features || old.features;
  return { ...meta, cbp_port: meta.cbp_port != null ? String(meta.cbp_port) : old.cbp_port, features: { journal: !!f.journal, cameras: !!f.cameras } };
}

export async function loadSite(siteId) {
  const warnings = [];
  const warn = (m) => {
    warnings.push(m);
    console.warn(m);
  };
  if (!/^[a-z0-9-]{1,64}$/.test(siteId)) throw new SiteNotFound(`No site called "${siteId}".`);
  const real = `../data/${siteId}/`;
  const canStub = siteId === DEFAULT_SITE;
  const site = await firstOf(canStub ? [`${real}site.json`, './dev-stub/site.json'] : [`${real}site.json`]).catch((e) => {
    throw new SiteNotFound(`No data for the site "${siteId}" (${e.message}).`);
  });
  const places = await firstOf(canStub ? [`${real}places.json`, './dev-stub/places.json'] : [`${real}places.json`]).catch(() => ({ url: null, json: [] }));
  const stub = site.url.includes('dev-stub') || (places.url || '').includes('dev-stub');
  if (stub) warn('Using the development stub data (site/app/dev-stub); the real site files were not found.');
  const checked = checkSite(site.json, warn);
  checked.meta = withDefaults(checked.meta);
  return { site: checked, places: checkPlaces(places.json, warn), stub, sources: { site: site.url, places: places.url }, warnings };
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
