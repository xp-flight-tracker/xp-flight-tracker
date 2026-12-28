// XP Flight Tracker — restricted AIP PDF proxy for Cloudflare Workers.
// Deploy as a Worker; configure its HTTPS URL in XPFT_AIP_PROXY_URL.
// This is intentionally a fixed-host proxy, not a general-purpose URL fetcher.

const ALLOWED_HOSTS = new Set([
  'gcaa.gov.ae',
  'www.gcaa.gov.ae',
  'caica.ru',
  'www.caica.ru',
  'aip.caica.ru',
  'www.aip.caica.ru',
  'aeronav.faa.gov',
  'ead.eurocontrol.int',
  'www.ead.eurocontrol.int',
  'aurora.nats.co.uk',
  'www.aurora.nats.co.uk'
]);

const MAX_BYTES = 25 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const UPSTREAM_TIMEOUT_MS = 12000;
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d];

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Range',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Type, Content-Range, Accept-Ranges',
    'Vary': 'Origin'
  };
}

function errorResponse(status, message) {
  return new Response(message, { status, headers: corsHeaders() });
}

function validateUrl(value) {
  let url;
  try { url = new URL(value); } catch { return null; }
  // HTTPS only; reject credentials, non-standard ports, IP literals and unlisted hosts.
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  if (url.port && url.port !== '443') return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!ALLOWED_HOSTS.has(host)) return null;
  url.hash = '';
  return url;
}

async function fetchValidated(url, method, range) {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    let response;
    try {
      const headers = new Headers({
        'Accept': 'application/pdf,application/octet-stream;q=0.9,*/*;q=0.1',
        'User-Agent': 'XP-Flight-Tracker-AIP-Viewer/1.0'
      });
      if (range) headers.set('Range', range);
      response = await fetch(current.toString(), {
        method, headers, redirect: 'manual', signal: controller.signal
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('Location');
        if (response.body) await response.body.cancel();
        clearTimeout(timer);
        if (!location) return { error: [502, 'Redirect without Location'] };
        const next = validateUrl(new URL(location, current).toString());
        if (!next) return { error: [403, 'Redirect target is not allowlisted HTTPS'] };
        current = next;
        continue;
      }
      return { response, controller, timer, finalUrl: current };
    } catch (error) {
      clearTimeout(timer);
      return { error: [error && error.name === 'AbortError' ? 504 : 502,
        error && error.name === 'AbortError' ? 'Upstream timeout' : 'Upstream fetch failed'] };
    }
  }
  return { error: [508, 'Too many redirects'] };
}

async function readBounded(body, controller) {
  if (!body) return { error: [502, 'Empty upstream response'] };
  const reader = body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      size += value.byteLength;
      if (size > MAX_BYTES) {
        await reader.cancel('PDF exceeds 25 MB');
        return { error: [413, 'PDF exceeds 25 MB limit'] };
      }
      chunks.push(value);
    }
  } catch (error) {
    if (controller) controller.abort();
    return { error: [error && error.name === 'AbortError' ? 504 : 502,
      error && error.name === 'AbortError' ? 'Upstream body timeout' : 'Upstream stream failed'] };
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return { bytes };
}

function hasPdfMagic(bytes) {
  return bytes && bytes.length >= 5 && PDF_MAGIC.every((byte, i) => bytes[i] === byte);
}

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders() });
    if (!['GET', 'HEAD'].includes(request.method)) return errorResponse(405, 'Method Not Allowed');

    const target = validateUrl(new URL(request.url).searchParams.get('url') || '');
    if (!target) return errorResponse(403, 'Invalid URL or host is not allowlisted');

    const range = request.headers.get('Range');
    // A single byte range only. Reject multi-range requests to keep validation predictable.
    if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) return errorResponse(416, 'Only one byte range is supported');

    // Fetch and validate the complete PDF once. Apply Range locally afterwards so
    // the %PDF- signature is always checked against byte zero and Content-Range is exact.
    const fetched = await fetchValidated(target, request.method, null);
    if (fetched.error) return errorResponse(fetched.error[0], fetched.error[1]);

    const { response, controller, timer } = fetched;
    if (response.status !== 200) {
      clearTimeout(timer);
      if (response.body) await response.body.cancel();
      return errorResponse(response.status, 'Upstream HTTP ' + response.status);
    }

    const contentType = (response.headers.get('Content-Type') || '').toLowerCase();
    if (contentType.includes('text/html') || contentType.includes('application/json')) {
      clearTimeout(timer);
      if (response.body) await response.body.cancel();
      return errorResponse(415, 'Upstream returned HTML/JSON instead of a PDF');
    }

    const declaredLength = Number(response.headers.get('Content-Length') || 0);
    if (declaredLength > MAX_BYTES) {
      clearTimeout(timer);
      if (response.body) await response.body.cancel();
      return errorResponse(413, 'Declared Content-Length exceeds 25 MB');
    }

    if (request.method === 'HEAD') {
      clearTimeout(timer);
      const headers = new Headers(corsHeaders());
      headers.set('Content-Type', 'application/pdf');
      if (declaredLength) headers.set('Content-Length', String(declaredLength));
      const cr = response.headers.get('Content-Range');
      if (cr) headers.set('Content-Range', cr);
      headers.set('Accept-Ranges', 'bytes');
      return new Response(null, { status: response.status, headers });
    }

    // Keep the upstream abort timer active while the body is consumed.
    const timerGuard = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    const result = await readBounded(response.body, controller);
    clearTimeout(timer);
    clearTimeout(timerGuard);
    if (result.error) return errorResponse(result.error[0], result.error[1]);

    if (!hasPdfMagic(result.bytes)) return errorResponse(415, 'Upstream payload does not start with %PDF-');
    if (!result.bytes.length) return errorResponse(502, 'Empty PDF response');

    let output = result.bytes;
    let status = 200;
    const headers = new Headers(corsHeaders());
    headers.set('Content-Type', 'application/pdf');
    headers.set('Cache-Control', 'public, max-age=3600');
    headers.set('Accept-Ranges', 'bytes');
    if (range) {
      const match = range.match(/^bytes=(\d*)-(\d*)$/);
      const total = result.bytes.byteLength;
      let start, end;
      if (match[1] === '') {
        const suffix = Number(match[2]);
        if (!Number.isSafeInteger(suffix) || suffix <= 0) {
          headers.set('Content-Range', 'bytes */' + total);
          return new Response(null, { status: 416, headers });
        }
        start = Math.max(0, total - suffix);
        end = total - 1;
      } else {
        start = Number(match[1]);
        end = match[2] === '' ? total - 1 : Number(match[2]);
        end = Math.min(end, total - 1);
      }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= total || start > end) {
        headers.set('Content-Range', 'bytes */' + total);
        return new Response(null, { status: 416, headers });
      }
      output = result.bytes.slice(start, end + 1);
      status = 206;
      headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + total);
    }
    headers.set('Content-Length', String(output.byteLength));
    return new Response(output, { status, headers });
  }
};
