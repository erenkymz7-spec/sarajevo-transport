// Entry point: load the GTFS timetable, estimate vehicle positions from it,
// serve the API.
import { buildModel, readFeedFiles, unzipFeed } from './gtfs.js';
import { ScheduleFeed } from './schedule.js';
import { createApp } from './app.js';
import { fileURLToPath } from 'node:url';
import { createVoucherStore } from './vouchers.js';

const env = process.env;
const PORT = Number(env.PORT || 8080);
const GTFS_URL =
  env.GTFS_URL ||
  'https://gitlab.com/api/v4/projects/vekejsn%2Fgtfs-generators/packages/generic/sarajevo-gtfs/latest/sarajevo_gtfs.zip';

async function loadModel() {
  const t0 = Date.now();
  let files;
  if (env.GTFS_PATH) files = await readFeedFiles(env.GTFS_PATH);
  else {
    const res = await fetch(GTFS_URL, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`GTFS download failed: HTTP ${res.status}`);
    files = unzipFeed(Buffer.from(await res.arrayBuffer()));
  }
  const model = buildModel(files);
  console.log(
    `GTFS loaded in ${Date.now() - t0} ms: ${model.stops.size} stops, ${model.routes.size} routes, ${model.patterns.size} patterns, ${model.tripTimes.size} trips`,
  );
  return model;
}

let model = await loadModel();
const feed = new ScheduleFeed({ getModel: () => model, intervalMs: Number(env.ESTIMATE_INTERVAL_MS || 5_000) });
feed.start();

// Reload the timetable once a day.
setInterval(async () => {
  try {
    model = await loadModel();
  } catch (e) {
    console.error('GTFS reload failed, keeping the old data:', e.message);
  }
}, 24 * 3600_000).unref();

// DEMO top-up codes survive restarts in this file.
const vouchers = createVoucherStore({
  file: env.VOUCHERS_PATH || fileURLToPath(new URL('../data/demo-vouchers.json', import.meta.url)),
});

createApp({ getModel: () => model, feed, vouchers }).listen(PORT, () => {
  console.log(`API listening on http://localhost:${PORT}`);
  console.log('Vehicle positions: estimated from the timetable');
});
