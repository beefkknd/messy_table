// The inspection truck on a page of its own: unpack sequence and X-ray scan, no journal around it.
import { findings, RECORDED_BY, TOOL_NOTE } from './sample-journal.js';
import { rows } from './model.js';
import { createInspection } from './inspect.js';
import { wireDisclaimers } from './disclaimer.js';

const fi = rows.findIndex((r) => r.inspect);
const inspection = createInspection(document.getElementById('inspection'), {
  findings, recordedBy: RECORDED_BY, toolNote: TOOL_NOTE,
  findingRow: () => ({ i: fi, n: rows[fi].n, t: rows[fi].t, event: rows[fi].event }),
  onRow: () => {},
});
wireDisclaimers?.();
inspection.ready.then(() => inspection.full(true));
