import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const workerSource = await readFile(new URL('../workers/aip-pdf-proxy.js', import.meta.url), 'utf8');
const worker = (await import('data:text/javascript;base64,' + Buffer.from(workerSource).toString('base64'))).default;
const pdf = new Uint8Array([0x25,0x50,0x44,0x46,0x2d,0x31,0x2e,0x37,0x0a, ...Array.from({length:32},(_,i)=>i)]);

function request(url='https://proxy.example/?url=https%3A%2F%2Fwww.gcaa.gov.ae%2Fchart.pdf', headers={}, method='GET') {
  return new Request(url, {method, headers});
}
function mockFetch(handler) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  return () => { globalThis.fetch = original; };
}

test('OPTIONS returns CORS preflight without upstream request', async () => {
  const restore=mockFetch(()=>{throw new Error('unexpected fetch');});
  try {
    const response=await worker.fetch(request('https://proxy.example/',{},'OPTIONS'));
    assert.equal(response.status,204);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'),'*');
  } finally { restore(); }
});

test('rejects non-allowlisted hosts before fetching', async () => {
  const restore=mockFetch(()=>{throw new Error('unexpected fetch');});
  try {
    const response=await worker.fetch(request('https://proxy.example/?url=https%3A%2F%2Fevil.example%2Fx.pdf'));
    assert.equal(response.status,403);
  } finally { restore(); }
});

test('returns a validated PDF from an allowlisted official host', async () => {
  const restore=mockFetch(async (url,options) => {
    assert.equal(new URL(url).hostname,'www.gcaa.gov.ae');
    assert.equal(options.redirect,'manual');
    return new Response(pdf,{status:200,headers:{'Content-Type':'application/pdf','Content-Length':String(pdf.length)}});
  });
  try {
    const response=await worker.fetch(request());
    assert.equal(response.status,200);
    assert.equal(response.headers.get('Content-Type'),'application/pdf');
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()),pdf);
  } finally { restore(); }
});

test('rejects HTML payloads even when upstream status is 200', async () => {
  const restore=mockFetch(async()=>new Response('<html>login</html>',{status:200,headers:{'Content-Type':'text/html'} }));
  try {
    const response=await worker.fetch(request());
    assert.equal(response.status,415);
  } finally { restore(); }
});

test('rejects redirects to hosts outside the allowlist', async () => {
  const restore=mockFetch(async()=>new Response(null,{status:302,headers:{Location:'https://evil.example/steal.pdf'}}));
  try {
    const response=await worker.fetch(request());
    assert.equal(response.status,403);
  } finally { restore(); }
});

test('serves correct local byte ranges including suffix ranges', async () => {
  let upstreamRange=null;
  const restore=mockFetch(async (_url,options)=>{
    upstreamRange=options.headers.get('Range');
    return new Response(pdf,{status:200,headers:{'Content-Type':'application/pdf','Content-Length':String(pdf.length)}});
  });
  try {
    const first=await worker.fetch(request(undefined,{Range:'bytes=0-4'}));
    assert.equal(first.status,206);
    assert.equal(first.headers.get('Content-Range'),`bytes 0-4/${pdf.length}`);
    assert.deepEqual(new Uint8Array(await first.arrayBuffer()),pdf.slice(0,5));

    const middle=await worker.fetch(request(undefined,{Range:'bytes=10-19'}));
    assert.equal(middle.status,206);
    assert.equal(middle.headers.get('Content-Range'),`bytes 10-19/${pdf.length}`);
    assert.deepEqual(new Uint8Array(await middle.arrayBuffer()),pdf.slice(10,20));

    const suffix=await worker.fetch(request(undefined,{Range:'bytes=-5'}));
    assert.equal(suffix.status,206);
    assert.deepEqual(new Uint8Array(await suffix.arrayBuffer()),pdf.slice(-5));
    assert.equal(upstreamRange,null,'proxy must validate the full PDF before slicing');
  } finally { restore(); }
});

test('returns 416 for malformed and unsatisfiable ranges', async () => {
  const restore=mockFetch(async()=>new Response(pdf,{status:200,headers:{'Content-Type':'application/pdf'} }));
  try {
    assert.equal((await worker.fetch(request(undefined,{Range:'bytes=0-1,4-5'}))).status,416);
    const unsat=await worker.fetch(request(undefined,{Range:'bytes=999-1000'}));
    assert.equal(unsat.status,416);
    assert.equal(unsat.headers.get('Content-Range'),`bytes */${pdf.length}`);
  } finally { restore(); }
});

test('rejects oversized declared payloads', async () => {
  const restore=mockFetch(async()=>new Response(pdf,{status:200,headers:{'Content-Type':'application/pdf','Content-Length':String(26*1024*1024)} }));
  try {
    const response=await worker.fetch(request());
    assert.equal(response.status,413);
  } finally { restore(); }
});
