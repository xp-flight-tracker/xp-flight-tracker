(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.XPFTLiveNetwork = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const ENDPOINTS = Object.freeze({
    vatsimData: 'https://data.vatsim.net/v3/vatsim-data.json',
    vatsimTransceivers: 'https://data.vatsim.net/v3/transceivers-data.json',
    ivaoWhazzup: 'https://api.ivao.aero/v2/tracker/whazzup'
  });
  const DEFAULT_INTERVAL = 20000;
  const DEFAULT_TIMEOUT = 12000;
  // Keep network selectors pure and independent from the map/briefing presentation.
  const validCoord = (lat, lon) => lat !== null && lat !== undefined && lat !== '' && lon !== null && lon !== undefined && lon !== '' && Number.isFinite(Number(lat)) && Number.isFinite(Number(lon)) && Number(lat) >= -90 && Number(lat) <= 90 && Number(lon) >= -180 && Number(lon) <= 180;
  const clean = value => typeof value === 'string' ? value.trim() : '';
  const numberOrNull = value => Number.isFinite(Number(value)) && value !== null && value !== '' ? Number(value) : null;
  const parseJson = async response => {
    if (!response || response.ok === false) throw new Error(`HTTP ${response ? response.status : 'unknown'}`);
    return response.json();
  };
  function normalizeVatsim(payload, transceiversPayload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !Array.isArray(payload.pilots) || !Array.isArray(payload.controllers) || !Array.isArray(payload.atis)) throw new TypeError('Invalid VATSIM data feed');
    const pilots = payload.pilots.filter(p => p && validCoord(p.latitude, p.longitude)).map(p => ({
      id: String(p.cid ?? p.callsign ?? ''), callsign: clean(p.callsign), name: clean(p.name), cid: p.cid ?? null,
      latitude: Number(p.latitude), longitude: Number(p.longitude), altitude: numberOrNull(p.altitude),
      groundspeed: numberOrNull(p.groundspeed), heading: numberOrNull(p.heading), departure: clean(p.flight_plan && p.flight_plan.departure), squawk: clean(p.flight_plan && p.flight_plan.squawk), route: clean(p.flight_plan && p.flight_plan.route),
      arrival: clean(p.flight_plan && p.flight_plan.arrival), aircraft: clean(p.flight_plan && p.flight_plan.aircraft), network: 'VATSIM', type: 'pilot'
    }));
    const controllers = payload.controllers.filter(c => c && clean(c.callsign)).map(c => ({
      id: String(c.cid ?? c.callsign), callsign: clean(c.callsign), name: clean(c.name), cid: c.cid ?? null,
      frequency: clean(c.frequency), facility: numberOrNull(c.facility), visualRange: numberOrNull(c.visual_range),
      latitude: null, longitude: null, network: 'VATSIM', type: 'controller'
    }));
    const antennaByCallsign = new Map();
    if (transceiversPayload !== undefined && transceiversPayload !== null) {
      if (!Array.isArray(transceiversPayload)) throw new TypeError('Invalid VATSIM transceivers feed');
      for (const item of transceiversPayload) {
        if (!item || !clean(item.callsign) || !Array.isArray(item.transceivers)) continue;
        const points = item.transceivers.filter(t => t && validCoord(t.latDeg, t.lonDeg)).map(t => ({
          latitude: Number(t.latDeg), longitude: Number(t.lonDeg), heightMslM: numberOrNull(t.heightMslM),
          heightAglM: numberOrNull(t.heightAglM), frequencyHz: numberOrNull(t.frequency)
        }));
        if (points.length) antennaByCallsign.set(clean(item.callsign), points);
      }
    }
    for (const controller of controllers) {
      const points = antennaByCallsign.get(controller.callsign) || [];
      if (points.length) {
        controller.antennas = points;
        controller.latitude = points.reduce((sum, point) => sum + point.latitude, 0) / points.length;
        controller.longitude = points.reduce((sum, point) => sum + point.longitude, 0) / points.length;
      }
    }
    const atis = payload.atis.filter(a => a && clean(a.callsign)).map(a => ({
      id: String(a.cid ?? a.callsign), callsign: clean(a.callsign), frequency: clean(a.frequency),
      text: Array.isArray(a.text_atis) ? a.text_atis.join(' ') : clean(a.text_atis), network: 'VATSIM', type: 'atis'
    }));
    return { pilots, controllers, atis, network: 'VATSIM', fetchedAt: Date.now() };
  }
  function normalizeIvao(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new TypeError('Invalid IVAO whazzup payload');
    const pilotsRaw = payload.clients && payload.clients.pilots;
    const controllersRaw = payload.clients && payload.clients.atcs;
    if (!Array.isArray(pilotsRaw) || !Array.isArray(controllersRaw)) throw new TypeError('Invalid IVAO clients structure');
    const pilots = pilotsRaw.filter(p => p && p.lastTrack && validCoord(p.lastTrack.latitude, p.lastTrack.longitude)).map(p => ({
      id: String(p.id ?? p.userId ?? p.callsign ?? ''), callsign: clean(p.callsign), name: clean(p.name), cid: p.id ?? p.userId ?? null,
      latitude: Number(p.lastTrack.latitude), longitude: Number(p.lastTrack.longitude), altitude: numberOrNull(p.lastTrack.altitude),
      groundspeed: numberOrNull(p.lastTrack.groundSpeed), heading: numberOrNull(p.lastTrack.heading),
      departure: clean(p.flightPlan && p.flightPlan.departureId), squawk: clean(p.lastTrack && p.lastTrack.transponder), arrival: clean(p.flightPlan && p.flightPlan.arrivalId),
      aircraft: clean(p.flightPlan && p.flightPlan.aircraftId), network: 'IVAO', type: 'pilot'
    }));
    const controllers = controllersRaw.filter(c => c && clean(c.callsign)).map(c => ({
      id: String(c.id ?? c.callsign), callsign: clean(c.callsign), name: clean(c.name), cid: c.id ?? null,
      frequency: clean(c.frequency), facility: numberOrNull(c.position), latitude: null, longitude: null, network: 'IVAO', type: 'controller'
    }));
    return { pilots, controllers, atis: [], network: 'IVAO', fetchedAt: Date.now() };
  }
  function filterByIcao(records, icao) {
    const code = clean(icao).toUpperCase();
    if (!/^[A-Z]{4}$/.test(code) || !Array.isArray(records)) return [];
    return records.filter(item => {
      const callsign = clean(item && item.callsign).toUpperCase();
      const airport = clean(item && (item.icao || item.airport)).toUpperCase();
      return airport === code || callsign.startsWith(`${code}_`) || callsign.startsWith(`${code}-`);
    });
  }
  function haversineNm(lat1, lon1, lat2, lon2) {
    const toRad = value => value * Math.PI / 180;
    const dLat = toRad(lat2 - lat1), dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 3440.065 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }
  function getAirportServices(icao, data) {
    const source = data || {};
    const controllers = filterByIcao(source.controllers || [], icao);
    const atis = filterByIcao(source.atis || [], icao);
    return { controllers, atis };
  }
  function getPilotsWithinRadius(lat, lon, radiusNm, pilots) {
    if (!validCoord(lat, lon)) throw new RangeError('Center coordinates must be valid latitude/longitude');
    const radius = Number(radiusNm);
    if (!Number.isFinite(radius) || radius < 0) throw new RangeError('Radius must be a non-negative number of nautical miles');
    if (!Array.isArray(pilots)) return [];
    return pilots.filter(p => p && validCoord(p.latitude, p.longitude) &&
      haversineNm(Number(lat), Number(lon), Number(p.latitude), Number(p.longitude)) <= radius);
  }
  function createLiveNetwork(options) {
    const opts = options || {};
    const fetchImpl = opts.fetch || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    const intervalMs = Number.isFinite(opts.intervalMs) ? opts.intervalMs : DEFAULT_INTERVAL;
    const timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : DEFAULT_TIMEOUT;
    const timers = opts.timers || { setInterval, clearInterval, setTimeout, clearTimeout };
    const doc = opts.document || (typeof document !== 'undefined' ? document : null);
    let network = 'OFFLINE', timer = null, inFlight = false, generation = 0, controller = null, listeners = new Set();
    let snapshot = { network, pilots: [], controllers: [], atis: [], fetchedAt: null, stale: true, error: null, degraded: false, degradedReason: null };
    let lastSuccess = 0;
    function emit() { const value = getStatus(false); for (const fn of [...listeners]) { try { fn(value); } catch (e) { /* listener isolation */ } } }
    function getStatus(sync = true) {
      const stale = !lastSuccess || Date.now() - lastSuccess > intervalMs * 2;
      if (sync && stale !== snapshot.stale) { snapshot = { ...snapshot, stale }; emit(); }
      return { ...snapshot, stale: !lastSuccess || Date.now() - lastSuccess > intervalMs * 2 };
    }
    function subscribe(fn) { if (typeof fn !== 'function') throw new TypeError('Listener must be a function'); listeners.add(fn); return () => listeners.delete(fn); }
    async function fetchWithTimeout(url, externalSignal) {
      if (!fetchImpl) throw new Error('Fetch is unavailable');
      const local = new AbortController();
      let timedOut = false;
      const onAbort = () => local.abort(externalSignal && externalSignal.reason);
      if (externalSignal) { if (externalSignal.aborted) onAbort(); else externalSignal.addEventListener('abort', onAbort, { once: true }); }
      const timeout = timers.setTimeout(() => { timedOut = true; local.abort(new Error('Request timed out')); }, timeoutMs);
      try { return await parseJson(await fetchImpl(url, { signal: local.signal })); }
      catch (error) { if (timedOut) { const e = new Error(`Request timed out: ${url}`); e.name = 'TimeoutError'; throw e; } throw error; }
      finally { timers.clearTimeout(timeout); if (externalSignal) externalSignal.removeEventListener('abort', onAbort); }
    }
    async function poll() {
      if (network === 'OFFLINE' || inFlight || (doc && doc.hidden)) return getStatus();
      if (controller) controller.abort(new Error('Superseded request'));
      controller = new AbortController(); const localController = controller; const run = ++generation; inFlight = true;
      try {
        let next;
        if (network === 'VATSIM') {
          const results = await Promise.allSettled([
            fetchWithTimeout(ENDPOINTS.vatsimData, localController.signal),
            fetchWithTimeout(ENDPOINTS.vatsimTransceivers, localController.signal)
          ]);
          if (results[0].status !== 'fulfilled') throw results[0].reason;
          next = normalizeVatsim(results[0].value, results[1].status === 'fulfilled' ? results[1].value : null);
          if (results[1].status === 'rejected') { next.transceiversError = String(results[1].reason && results[1].reason.message || results[1].reason); next.degraded = true; next.degradedReason = 'VATSIM transceivers unavailable: ' + next.transceiversError; }
        } else {
          next = normalizeIvao(await fetchWithTimeout(ENDPOINTS.ivaoWhazzup, localController.signal));
        }
        if (run !== generation || localController.signal.aborted) return getStatus();
        lastSuccess = Date.now(); snapshot = { ...next, stale: false, error: null, degraded: !!next.degraded, degradedReason: next.degradedReason || null }; emit();
      } catch (error) {
        if (run === generation && !(localController.signal.aborted && error && error.name !== 'TimeoutError')) {
          snapshot = { ...snapshot, network, stale: !lastSuccess || Date.now() - lastSuccess > intervalMs * 2, error: String(error && error.message || error) }; emit();
        }
      } finally { if (run === generation) { inFlight = false; controller = null; } }
      return getStatus();
    }
    function start() {
      if (timer || network === 'OFFLINE') return;
      if (doc) doc.addEventListener('visibilitychange', onVisibility);
      poll();
      timer = timers.setInterval(() => { if (!doc || !doc.hidden) poll(); }, intervalMs);
    }
    function stop() {
      if (timer) timers.clearInterval(timer);
      timer = null;
      if (doc) doc.removeEventListener('visibilitychange', onVisibility);
      generation++;
      if (controller) controller.abort(new Error('Manually cancelled'));
      controller = null; inFlight = false;
    }
    function onVisibility() { if (doc && !doc.hidden && network !== 'OFFLINE') poll(); }
    function setNetwork(value) {
      const next = String(value || 'OFFLINE').toUpperCase();
      if (!['OFFLINE', 'VATSIM', 'IVAO'].includes(next)) throw new RangeError('Network must be OFFLINE, VATSIM or IVAO');
      if (next === network) return getStatus();
      stop(); network = next; lastSuccess = 0;
      snapshot = { network, pilots: [], controllers: [], atis: [], fetchedAt: null, stale: true, error: null, degraded: false, degradedReason: null };
      emit();
      if (next !== 'OFFLINE') start();
      return getStatus();
    }
    return { start, stop, poll, pollNow: poll, setNetwork, subscribe, getStatus, getSnapshot: () => getStatus(), getAirportServices: icao => getAirportServices(icao, getStatus(false)), getPilotsWithinRadius: (lat, lon, radiusNm) => getPilotsWithinRadius(lat, lon, radiusNm, getStatus(false).pilots), endpoints: ENDPOINTS };
  }
  return { ENDPOINTS, DEFAULT_INTERVAL, DEFAULT_TIMEOUT, validCoord, filterByIcao, getAirportServices, getPilotsWithinRadius, haversineNm, normalizeVatsim, normalizeIvao, createLiveNetwork };
});
