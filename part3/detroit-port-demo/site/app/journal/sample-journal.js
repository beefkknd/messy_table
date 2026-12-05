// SAMPLE DATA for the vehicle journal mock. Not an observation: the plate, carrier, container and times are invented,
// and every picture is a render of the app's 3D model from an estimated pole camera.
// Wording rule: cameras see movement, not decisions, so events use observational verbs only.

export const journal = {
  id: 'VJ-20261203-0042',
  port: 'Gordie Howe International Bridge, U.S. port of entry',
  place: 'Detroit, Michigan',
  direction: 'Inbound, Canada to United States',
  date: '2026-12-03',
  weekday: 'Thursday',
  tz: 'America/Detroit',
  tzNote: 'EST, UTC−05:00 · 24-hour clock',
  generatedAt: '2026-12-04 09:12:40',
  generatedBy: 'Vehicle journal service · mock build 0.1',
  viewedBy: 'Operator OP-0142 (sample)',
  track: 'Track T-0417 · 15 sightings on 10 cameras',
};

// how we know a field: camera read, operator entry, or not observed
export const SOURCES = {
  cam: { code: 'CAM', label: 'Read by camera' },
  opr: { code: 'OPR', label: 'Entered by operator' },
  none: { code: '—', label: 'Not observed' },
};

export const subject = {
  front: { still: 'plate', caption: 'Front · CAM-01 · 13:58:16' },
  rear: { still: 'trailer', caption: 'Rear · CAM-02 · 13:58:22' },
  fields: [
    { k: 'Licence plate', v: 'SMPL 4821', sub: 'Ontario (ON) · 3 reads', src: 'cam', conf: 0.94, big: true },
    { k: 'Vehicle class', v: 'Tractor with container trailer', sub: '5 axles', src: 'cam', conf: 0.96 },
    { k: 'Make as seen', v: 'Long-nose conventional', sub: 'badge not legible', src: 'cam', conf: 0.71 },
    { k: 'Colour', v: 'Navy tractor', sub: 'grey container', src: 'cam', conf: 0.9 },
    { k: 'Trailer plate', v: 'SMPL T77', sub: 'Ontario (ON)', src: 'cam', conf: 0.88 },
    { k: 'Container', v: 'ZZZU 482190 3', sub: 'ISO 6346', src: 'cam', conf: 0.91, container: 'ZZZU4821903' },
    { k: 'USDOT number', v: 'USDOT 9990421', sub: 'cab door', src: 'cam', conf: 0.82 },
    { k: 'Carrier as painted', v: 'Halden Ridge Freight', sub: 'fictional name, typed from the door image', src: 'opr' },
    { k: 'Hazmat placard', v: 'None seen', sub: 'front, rear and right side seen', src: 'cam', conf: 0.93 },
    { k: 'Driver', v: 'Not observed', sub: '', src: 'none' },
  ],
};

// zone order and colours of the time bar
export const ZONES = [
  { id: 'approach', name: 'Approach' },
  { id: 'queue', name: 'Queue' },
  { id: 'primary', name: 'Primary' },
  { id: 'secondary', name: 'Secondary' },
  { id: 'exit', name: 'Exit' },
];

// One row per event, in time order. `still` names the rendered picture and its map position; `zone` starts a zone.
export const events = [
  { t: '13:58:12', zone: 'approach', where: 'Bridge landing', event: 'Entered site from the bridge', cam: 'CAM-01', still: 'entered', src: 'Detection', conf: 0.97, note: 'First sighting on the U.S. side.' },
  { t: '13:58:16', where: 'Bridge landing', event: 'Front plate read: SMPL 4821 (ON)', cam: 'CAM-01', still: 'plate', src: 'Plate read', conf: 0.94 },
  { t: '13:58:22', where: 'Bridge landing', event: 'Trailer plate read: SMPL T77 (ON)', cam: 'CAM-02', still: 'trailer', src: 'Plate read', conf: 0.88 },
  { t: '13:58:25', where: 'Bridge landing', event: 'Container number read: ZZZU 482190 3', cam: 'CAM-02', still: 'container', src: 'Text read', conf: 0.91, note: 'Check digit passes.' },
  { t: '13:58:41', where: 'Commercial lane 9', event: 'Lane assigned: commercial lane 9', cam: 'CAM-03', still: 'lane9', src: 'Track', conf: 0.96, note: 'Entered the lane shown for trucks 7–9.' },
  { t: '13:58:52', until: '13:59:01', where: 'Lane 9 → lane 8', event: 'Changed lane from 9 to 8', cam: 'CAM-03', still: 'lanechange', src: 'Track', conf: 0.93, flag: 'Changed lanes inside the lane approach, after lane 9 was assigned.' },
  { t: '13:59:08', until: '14:01:34', zone: 'queue', where: 'Lane 8 queue', event: 'Joined queue, 3 vehicles ahead', cam: 'CAM-04', still: 'queue', src: 'Track', conf: 0.95, stop: true },
  { t: '14:01:34', until: '14:03:10', where: 'Lane 8 queue', event: 'Moved up, 1 vehicle ahead', cam: 'CAM-04', still: 'queue2', src: 'Track', conf: 0.92 },
  { t: '14:03:10', until: '14:05:46', zone: 'primary', where: 'Primary booth 8', event: 'Stopped at primary booth 8', cam: 'CAM-05', still: 'booth', src: 'Track', conf: 0.97, stop: true },
  { t: '14:05:46', where: 'Primary booth 8', event: 'Departed primary booth 8', cam: 'CAM-06', still: 'departed', src: 'Track', conf: 0.96 },
  { t: '14:06:24', zone: 'secondary', where: 'Primary exit', event: 'Directed to secondary bay A', cam: 'CAM-07', still: 'directed', src: 'Track', conf: 0.89, flag: 'Left the primary exit lane toward secondary bay A.', note: 'Turned off before the I-75 South exit lane.' },
  { t: '14:07:04', until: '14:07:40', where: 'Secondary bay A', event: 'Arrived at bay A, stopped', cam: 'CAM-07', still: 'bay', src: 'Track', conf: 0.94, stop: true, note: 'Last seen in bay A at 14:07:40.' },
  { gap: true, t: '14:07:40', until: '14:31:05', where: 'Secondary bay A', event: 'Not observed', note: 'No camera covers the floor of bay A.' },
  { t: '14:11:20', where: 'Secondary bay A', event: 'Portal scan recorded', at: 'bay', src: 'Entered by operator', opr: true, note: 'Large-scale X-ray (NII), entered by the bay A officer.' },
  { t: '14:26:45', where: 'Secondary bay A', event: '4 findings recorded', at: 'bay', src: 'Entered by operator', opr: true, inspect: true, flag: 'Four findings were entered for this visit; see Inspection findings.' },
  { t: '14:31:05', where: 'Secondary bay A', event: 'Departed bay A', cam: 'CAM-08', still: 'baydepart', src: 'Re-ID match', conf: 0.91, note: 'Matched by look and by plate re-read SMPL 4821 (0.90).' },
  { t: '14:32:05', zone: 'exit', where: 'Exit lane', event: 'Entered exit lane toward I-75 North', cam: 'CAM-09', still: 'exitlane', src: 'Track', conf: 0.93 },
  { t: '14:32:38', end: true, where: 'Exit gate', event: 'Passed exit toward I-75 North', cam: 'CAM-10', still: 'gate', src: 'Track', conf: 0.95, note: 'Last sighting; left camera coverage.' },
];

// Pole cameras (positions estimated, as in the app). `best` is the still used on the sightings strip.
export const cameras = [
  { id: 'CAM-01', name: 'Bridge landing, front', best: 'plate', match: 1.0, matchNote: 'reference' },
  { id: 'CAM-02', name: 'Bridge landing, rear', best: 'trailer', match: 0.97 },
  { id: 'CAM-03', name: 'Commercial lane approach', best: 'lanechange', match: 0.96 },
  { id: 'CAM-04', name: 'Commercial queue, lanes 7–9', best: 'queue2', match: 0.95 },
  { id: 'CAM-05', name: 'Primary booth line, lanes 7–9', best: 'booth', match: 0.94 },
  { id: 'CAM-06', name: 'Primary exit, lane 8', best: 'departed', match: 0.93 },
  { id: 'CAM-07', name: 'Secondary bay A, approach', best: 'bay', match: 0.92 },
  { id: 'CAM-08', name: 'Secondary bay A, exit', best: 'baydepart', match: 0.91 },
  { id: 'CAM-09', name: 'Exit lane, I-75 North', best: 'exitlane', match: 0.93 },
  { id: 'CAM-10', name: 'Exit gate', best: 'gate', match: 0.95 },
];

// ISO 6346: letters map to 10..38 skipping multiples of 11; weights 2^i; sum mod 11, then mod 10.
export function iso6346Check(code) {
  const s = code.replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z]{3}[UJZ]\d{7}$/.test(s)) return { valid: false, expected: null };
  const val = {};
  let n = 10;
  for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    if (n % 11 === 0) n++;
    val[c] = n++;
  }
  let sum = 0;
  for (let i = 0; i < 10; i++) sum += (/\d/.test(s[i]) ? +s[i] : val[s[i]]) * 2 ** i;
  const expected = (sum % 11) % 10;
  return { valid: expected === +s[10], expected };
}

// Inspection findings: entered by an operator (cameras see where a truck went, not what a scanner showed).
// Places come from truck-inspection.json sample_findings; wording is generic on purpose.
export const TOOL_NOTE = 'Tool names "Large-scale X-ray (NII)" and "Radiation portal monitor" are standard terms; other tool descriptions are sample wording, to be confirmed.';
export const findings = [
  { id: 1, part: 'trailer_pallet_05_l', title: 'Inconsistent with manifest', detail: 'Scan image of this pallet differs from the declared goods for the row.', tool: 'Large-scale X-ray (NII)', t: '14:12:05' },
  { id: 2, part: 'trailer_floor', title: 'Anomaly in scan image', detail: 'Front floor section reads denser than the rest of the floor.', tool: 'Large-scale X-ray (NII)', t: '14:12:05' },
  { id: 3, part: 'tractor_tank_right', title: 'Density reading out of range', detail: 'Reading taken on the outer face; follow-up noted.', tool: 'Handheld density reading', t: '14:19:30' },
  { id: 4, part: 'tractor_sleeper_bunk', title: 'Follow-up requested', detail: 'Area marked for a closer look by the bay A team.', tool: 'Canine team', t: '14:24:10' },
];
export const RECORDED_BY = 'Bay A officer, ID 0419 (sample)';

// Driver: an illustration of what could be shown if the client connects its own systems. Fictional person.
export const driver = {
  name: 'Alex Rivers',
  fields: [
    { k: 'Document type', v: 'Passport', sub: 'number •••• •••• 7313' },
    { k: 'Licence class', v: 'Class AZ, tractor-trailer', sub: 'Ontario · number ••••• •2207' },
    { k: 'Trusted-trader programme', v: 'Not enrolled', sub: '' },
    { k: 'Employer / carrier', v: 'Halden Ridge Freight', sub: 'fictional' },
  ],
  visits: [
    { date: '2026-12-03', plate: 'SMPL 4821', time: '34:26', secondary: true, id: 'VJ-20261203-0042', here: true },
    { date: '2026-11-26', plate: 'SMPL 4821', time: '11:08', secondary: false, id: 'VJ-20261126-0187' },
    { date: '2026-11-19', plate: 'SMPL 4821', time: '9:52', secondary: false, id: 'VJ-20261119-0093' },
    { date: '2026-11-12', plate: 'SMPL 5530', time: '41:17', secondary: true, id: 'VJ-20261112-0211' },
    { date: '2026-11-05', plate: 'SMPL 4821', time: '12:40', secondary: false, id: 'VJ-20261105-0066' },
    { date: '2026-10-29', plate: 'SMPL 4821', time: '10:15', secondary: false, id: 'VJ-20261029-0140' },
  ],
  notes: [
    { text: '2 of the last 6 visits here were directed to secondary inspection.', review: true },
    { text: '1 lane change after lane assignment, on this visit (row 6).', review: true },
  ],
};
