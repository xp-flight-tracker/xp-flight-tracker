'use strict';
// CI trigger: exercise current live network, briefing and map integration.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(require('node:path').join(__dirname, 'live-network.js'), 'utf8');
const api = require('./live-network.js');
let passed = 0;
async function test(name, fn) { await fn(); passed++; process.stdout.write(`✓ ${name}\n`); }
const vatsim = { pilots: [{ cid: 1, callsign: 'TEST1', latitude: 40, longitude: -74, altitude: 12000, groundspeed: 250, flight_plan: { departure: 'KJFK', arrival: 'KBOS' } }, { cid: 2, callsign: 'BAD', latitude: 91, longitude: 0 }], controllers: [{ cid: 3, callsign: 'KJFK_TWR', frequency: '119.1', facility: 4 }], atis: [{ cid: 4, callsign: 'KJFK_ATIS', frequency: '128.7', text_atis: ['Information A'] }] };
(async () => {
 await test('official VATSIM and IVAO endpoints', () => { assert.equal(api.ENDPOINTS.vatsimData, 'https://data.vatsim.net/v3/vatsim-data.json'); assert.equal(api.ENDPOINTS.vatsimTransceivers, 'https://data.vatsim.net/v3/transceivers-data.json'); assert.equal(api.ENDPOINTS.ivaoWhazzup, 'https://api.ivao.aero/v2/tracker/whazzup'); });
 await test('module parses and exposes browser global', () => { const sandbox = { globalThis: {}, setTimeout, clearTimeout, setInterval, clearInterval }; vm.runInNewContext(source, sandbox); assert.ok(sandbox.globalThis.XPFTLiveNetwork); });
 await test('rejects malformed VATSIM root payload', () => { assert.throws(() => api.normalizeVatsim({ pilots: {}, controllers: [], atis: [] }), /Invalid VATSIM/); });
 await test('normalizes valid pilots, controllers and ATIS while filtering bad coordinates', () => { const n = api.normalizeVatsim(vatsim); assert.equal(n.pilots.length, 1); assert.equal(n.pilots[0].callsign, 'TEST1'); assert.equal(n.controllers[0].frequency, '119.1'); assert.equal(n.atis[0].text, 'Information A'); assert.equal(n.pilots[0].departure, 'KJFK'); });
 await test('merges multiple valid transceiver antennas by callsign', () => { const n = api.normalizeVatsim(vatsim, [{ callsign: 'KJFK_TWR', transceivers: [{ latDeg: 40.6, lonDeg: -73.7, heightMslM: 103, frequency: 121900000 }, { latDeg: 40.7, lonDeg: -73.8 }, { latDeg: 100, lonDeg: 0 }] }]); assert.equal(n.controllers[0].antennas.length, 2); assert.ok(Math.abs(n.controllers[0].latitude - 40.65) < 1e-9); assert.equal(n.controllers[0].antennas[0].frequencyHz, 121900000); });
 await test('transceiver feed degrades safely and rejects malformed roots', () => { const n = api.normalizeVatsim(vatsim, null); assert.equal(n.controllers.length, 1); assert.equal(n.controllers[0].latitude, null); assert.throws(() => api.normalizeVatsim(vatsim, {}), /transceivers/); });
 await test('filters controllers by four-letter ICAO callsign prefix', () => { const items = [{ callsign: 'USSS_APP' }, { callsign: 'USSS_TWR' }, { callsign: 'ULLI_GND' }]; assert.deepEqual(Array.from(api.filterByIcao(items, 'USSS'), x => x.callsign), ['USSS_APP', 'USSS_TWR']); assert.deepEqual(api.filterByIcao(items, 'bad'), []); });
 await test('getAirportServices strictly separates airport ICAO prefixes and ATIS', () => {
   const data = { controllers: [{ callsign: 'USSS_TWR' }, { callsign: 'USSS-APP' }, { callsign: 'USSSX_CTR' }, { callsign: 'USSSX_TWR' }, { callsign: 'ULLI_GND' }], atis: [{ callsign: 'USSS_ATIS' }, { callsign: 'USSSX_ATIS' }] };
   const services = api.getAirportServices('USSS', data);
   assert.deepEqual(Array.from(services.controllers, x => x.callsign), ['USSS_TWR', 'USSS-APP']);
   assert.deepEqual(Array.from(services.atis, x => x.callsign), ['USSS_ATIS']);
   assert.deepEqual(api.getAirportServices('bad', data), { controllers: [], atis: [] });
 });
 await test('getPilotsWithinRadius uses nautical-mile haversine distance and validates inputs', () => {
   const pilots = [{ callsign: 'NEAR', latitude: 40.1, longitude: -74 }, { callsign: 'FAR', latitude: 42, longitude: -74 }, { callsign: 'INVALID', latitude: 91, longitude: 0 }];
   assert.deepEqual(Array.from(api.getPilotsWithinRadius(40, -74, 7, pilots), x => x.callsign), ['NEAR']);
   assert.throws(() => api.getPilotsWithinRadius(91, 0, 10, pilots), /coordinates/);
   assert.throws(() => api.getPilotsWithinRadius(40, 181, 10, pilots), /coordinates/);
   assert.throws(() => api.getPilotsWithinRadius(40, -74, -1, pilots), /Radius/);
 });
 await test('client selectors read current snapshot data', async () => {
   const payload = { ...vatsim, pilots: [...vatsim.pilots, { cid: 9, callsign: 'NEAR', latitude: 40.01, longitude: -74 }] };
   const client = api.createLiveNetwork({ fetch: async url => ({ ok: true, json: async () => url === api.ENDPOINTS.vatsimTransceivers ? [] : payload }) });
   client.setNetwork('VATSIM'); await new Promise(r => setTimeout(r, 0));
   assert.equal(client.getAirportServices('KJFK').controllers.length, 1);
   assert.equal(client.getAirportServices('KJFK').atis.length, 1);
   assert.equal(client.getPilotsWithinRadius(40, -74, 2).length, 2);
   client.stop();
 });
 await test('degraded status preserves primary VATSIM data when transceivers fail', async () => {
   const client = api.createLiveNetwork({ fetch: async url => {
     if (url === api.ENDPOINTS.vatsimTransceivers) throw new Error('transceiver CORS blocked');
     return { ok: true, json: async () => vatsim };
   } });
   client.setNetwork('VATSIM'); await new Promise(r => setTimeout(r, 0));
   const status = client.getStatus();
   assert.equal(status.pilots.length, 1);
   assert.equal(status.controllers.length, 1);
   assert.equal(status.error, null);
   assert.equal(status.degraded, true);
   assert.match(status.degradedReason, /transceiver CORS blocked/);
   client.stop();
 });
 await test('normal VATSIM status is not degraded', async () => {
   const client = api.createLiveNetwork({ fetch: async url => ({ ok: true, json: async () => url === api.ENDPOINTS.vatsimTransceivers ? [] : vatsim }) });
   client.setNetwork('VATSIM'); await new Promise(r => setTimeout(r, 0));
   assert.equal(client.getStatus().degraded, false);
   assert.equal(client.getStatus().degradedReason, null);
   client.stop();
 });
 await test('normalizes IVAO whazzup and filters invalid tracks', () => { const n = api.normalizeIvao({ clients: { pilots: [{ id: 1, callsign: 'IVAO1', lastTrack: { latitude: 10, longitude: 20 } }, { id: 2, callsign: 'BAD', lastTrack: { latitude: -100, longitude: 0 } }], atcs: [{ id: 3, callsign: 'USSS_TWR', frequency: '118.1' }] } }); assert.equal(n.pilots.length, 1); assert.equal(n.controllers[0].callsign, 'USSS_TWR'); });
 await test('rejects invalid IVAO structure and validates network modes', () => { assert.throws(() => api.normalizeIvao({ clients: {} }), /IVAO clients/); const client = api.createLiveNetwork({ fetch: async () => ({ ok: true, json: async () => vatsim }) }); assert.throws(() => client.setNetwork('OTHER'), /Network must/); assert.equal(client.getStatus().network, 'OFFLINE'); client.stop(); });
 await test('timeout is distinguished from manual cancellation', async () => { const client = api.createLiveNetwork({ timeoutMs: 5, fetch: (_url, init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))) }); client.setNetwork('VATSIM'); await new Promise(r => setTimeout(r, 20)); assert.match(client.getStatus().error || '', /timed out/i); client.stop(); });
 await test('switching networks invalidates an older in-flight response', async () => { let resolveOld; const client = api.createLiveNetwork({ fetch: url => url === api.ENDPOINTS.vatsimData ? new Promise(r => { resolveOld = () => r({ ok: true, json: async () => vatsim }); }) : Promise.resolve({ ok: true, json: async () => ({ clients: { pilots: [], atcs: [] } }) }) }); client.setNetwork('VATSIM'); await new Promise(r => setTimeout(r, 0)); client.setNetwork('IVAO'); await new Promise(r => setTimeout(r, 0)); if (resolveOld) resolveOld(); await new Promise(r => setTimeout(r, 0)); assert.equal(client.getStatus().network, 'IVAO'); client.stop(); });
 await test('stale status transitions and listeners do not recurse', async () => { const originalNow = Date.now; let now = originalNow(); const client = api.createLiveNetwork({ intervalMs: 10, fetch: async url => ({ ok: true, json: async () => url === api.ENDPOINTS.vatsimTransceivers ? [] : vatsim }) }); let calls = 0; const off = client.subscribe(() => { calls++; client.getStatus(); }); try { Date.now = () => now; client.setNetwork('VATSIM'); await new Promise(r => setTimeout(r, 25)); assert.equal(client.getStatus().stale, false); const before = calls; now += 25; assert.equal(client.getStatus().stale, true); assert.equal(calls, before + 1); } finally { off(); client.stop(); Date.now = originalNow; } });
 process.stdout.write(`\n${passed} tests passed\n`);
})().catch(error => { console.error(error); process.exitCode = 1; });
