import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

globalThis.window = globalThis;
const source = await readFile(new URL('../landing-analysis.js', import.meta.url), 'utf8');
await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
const analysis = globalThis.XPFTLandingAnalysis;

test('captures native X-Plane AGL and raw vertical speed through touchdown', () => {
  const originalNow = Date.now;
  const originalSetTimeout = globalThis.setTimeout;
  const timers = [];
  let now = 100000;
  Date.now = () => now;
  globalThis.setTimeout = (fn, delay) => { timers.push({fn,delay}); return timers.length; };
  try {
    analysis.ingest({agl:1500,vs:-450,rawVs:-470,on_ground:false},'webapi_8086');
    now += 1000;
    analysis.ingest({agl:900,vs:-500,rawVs:-520,on_ground:false},'webapi_8086');
    now += 1000;
    const id = analysis.ingest({agl:0,vs:-380,rawVs:-410,on_ground:true},'webapi_8086');
    assert.match(id,/^td_/);
    now += 1000;
    analysis.ingest({agl:0,vs:0,rawVs:0,on_ground:true},'webapi_8086');
    assert.equal(timers.length,1);
    assert.equal(timers[0].delay,3000);

    let profile=null;
    analysis.onProfileReady(id,value=>{profile=value;});
    assert.equal(profile,null,'profile must wait for the post-touchdown window');
    timers[0].fn();
    assert.ok(profile,'profile callback must fire after the capture window');
    assert.equal(profile.points[0].agl,1500);
    assert.equal(profile.points.some(point=>point.agl===0),true);
    assert.equal(profile.points.some(point=>point.vs===-410),true);
    assert.ok(Object.isFrozen(profile));
    assert.ok(Object.isFrozen(profile.points));
  } finally {
    Date.now = originalNow;
    globalThis.setTimeout = originalSetTimeout;
  }
});

test('does not invent AGL for the legacy bridge source', () => {
  const mapped = analysis.SOURCE_MAPPINGS.bridge_49092.agl({agl:1234});
  assert.equal(mapped,null,'legacy bridge has no verified AGL dataref');
});
