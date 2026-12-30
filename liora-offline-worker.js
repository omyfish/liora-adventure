/* Liora Adventure: complete, version-consistent offline snapshots.
 * Pack filenames are immutable; only those referenced by the current
 * loader are downloaded. No game save/IndexedDB/localStorage is touched.
 */
'use strict';
const root = new URL(self.registration.scope);
const url = path => new URL(path, root).href;
const prefix = 'liora-offline-v1:' + root.pathname;
const stateName = prefix + ':state';
const chunksName = prefix + ':packs';
const stateKey = url('__offline_manifest__');
const indexURL = url('index.html');
const playtestURL = url('playtest-iris.html');
const fixed = [
  'index.audio.worklet.js', 'index.audio.position.worklet.js',
  'loading.ogg', 'music-indoors.ogg', 'music-outdoors.ogg',
  'music-night-room.ogg', 'music-night-home.ogg', 'music-night-outdoors.ogg',
  'music-carousel.ogg', 'playtest-iris.html',
  'liora-offline-worker.js', 'liora-offline.js', 'liora.webmanifest',
  'liora-winter-192.png', 'liora-winter-512.png'
];
const isPack = address => /\.pck(?:\.\d+)?$/.test(new URL(address).pathname);
const inScope = address => address.startsWith(root.href);
let preparation;
let readyState;

async function current() {
  if (readyState !== undefined) return readyState;
  const cache = await caches.open(stateName);
  try { readyState = await (await cache.match(stateKey))?.json() || null; }
  catch (_) { readyState = null; }
  return readyState;
}
async function commit(snapshot) {
  const cache = await caches.open(stateName);
  await cache.put(stateKey, new Response(JSON.stringify(snapshot), {headers:{'Content-Type':'application/json'}}));
  readyState = snapshot;
}
async function digest(html) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(html));
  return Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2,'0')).join('');
}
function required(html) {
  const paths = new Set(fixed);
  let sources = 0;
  for (const m of html.matchAll(/sources:\s*(\[[^\]]*\])/g)) {
    for (const item of JSON.parse(m[1])) { paths.add(item); ++sources; }
  }
  if (!sources || !html.includes('GODOT_CONFIG')) throw Error('Incomplete game loader');
  for (const m of html.matchAll(/(?:src|href)=["']([^"']+)["']/gi)) {
    if (/\.(?:js|png|webp|ico|webmanifest|css|ogg)(?:\?.*)?$/i.test(m[1])) paths.add(m[1]);
  }
  const assets = [...new Set([...paths].map(url).filter(inScope))];
  if (!assets.some(isPack) || !assets.some(x=>/\.wasm(?:\.gz)?$/.test(x))) throw Error('Missing game resources');
  return assets;
}
async function fullResponse(address, options={}) {
  const response = await fetch(address, options);
  if (!response.ok || response.status !== 200 || response.type === 'opaque') throw Error('Could not download ' + new URL(address).pathname.split('/').pop());
  return response;
}
async function snapshotComplete(snapshot) {
  if (!snapshot) return false;
  const cache = await caches.open(snapshot.cache);
  const chunks = await caches.open(chunksName);
  const index = await cache.match(indexURL);
  if (!index) return false;
  const checks = await Promise.all(snapshot.assets.map(x => (isPack(x)?chunks:cache).match(x)));
  return checks.every(Boolean);
}
async function prepare(notify) {
  let existing = await current();
  let page, html;
  try {
    page = await fullResponse(indexURL,{cache:'reload'});
    html = await page.clone().text();
  } catch (error) {
    if (await snapshotComplete(existing)) return {offline:true, version:existing.version};
    throw error;
  }
  const version = await digest(html);
  if (existing?.version === version && await snapshotComplete(existing)) return {offline:true,version};
  const assets = required(html);
  const cacheName = prefix + ':release:' + version;
  const staging = await caches.open(cacheName);
  const chunks = await caches.open(chunksName);
  let count = 0, cursor = 0;
  const errors = [];
  const report = () => notify({type:'progress',done:count,total:assets.length});
  report();
  // Keep running downloads bounded (important on low-memory tablets).
  async function download() {
    while (!errors.length && cursor < assets.length) {
      const address = assets[cursor++];
      try {
        const target = isPack(address) ? chunks : staging;
        if (!await target.match(address)) {
          const response = await fullResponse(address,{cache:isPack(address)?'force-cache':'no-cache'});
          await target.put(address, response);
        }
        count++; report();
      } catch (error) { errors.push(error); }
    }
  }
  await Promise.all(Array.from({length:5},download));
  if (errors.length) throw errors[0];
  // Never replace a usable offline release with a partial/mixed deployment.
  const latest = await fullResponse(indexURL,{cache:'reload'});
  if (await digest(await latest.text()) !== version) throw Error('The game updated during download. Please reopen it online.');
  await staging.put(indexURL,page);
  const snapshot = {cache:cacheName,version,assets};
  if (!await snapshotComplete(snapshot)) throw Error('Offline download incomplete');
  await commit(snapshot);
  // Remove only our obsolete release caches and unused immutable parts.
  // A prior usable release is preserved until the new one is complete.
  try {
    for (const name of await caches.keys()) {
      if (name.startsWith(prefix+':release:') && name!==cacheName) await caches.delete(name);
    }
    const needed = new Set(assets.filter(isPack));
    for (const request of await chunks.keys()) if (!needed.has(request.url)) await chunks.delete(request);
  } catch (_) { /* storage cleanup is best-effort */ }
  return {offline:true,version};
}
const listeners = new Set();
function startPreparation(port) {
  if (port) listeners.add(port);
  if (!preparation) {
    preparation = prepare(message => {
      for (const p of listeners) { try { p.postMessage(message); } catch (_) {} }
    }).then(result => ({type:'ready',...result}),error => ({type:'error',message:String(error.message||error)}))
      .then(result => {
        for(const p of listeners) { try {p.postMessage(result); p.close();}catch(_){} }
        listeners.clear(); preparation = null; return result;
      });
  }
  return preparation;
}
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('message',e=>{
  if (e.data?.type === 'prepare-offline' && e.ports[0]) e.waitUntil(startPreparation(e.ports[0]));
});
async function cachedResponse(request, snapshot) {
  const address = request.url;
  if (isPack(address)) return (await caches.open(chunksName)).match(address);
  if (!snapshot) return undefined;
  const cache = await caches.open(snapshot.cache);
  return await cache.match(address) || await cache.match(address,{ignoreSearch:true});
}
async function rangeResponse(response, header) {
  if (!header || !response) return response;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1]&&!match[2])) return new Response(null,{status:416});
  const body = await response.arrayBuffer(), size = body.byteLength;
  let start = match[1] ? Number(match[1]) : Math.max(0,size-Number(match[2]));
  let end = match[1] && match[2] ? Math.min(size-1,Number(match[2])) : size-1;
  if (!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>end||start>=size)
    return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+size}});
  const headers = new Headers(response.headers);
  headers.delete('Content-Encoding');
  headers.set('Content-Length',String(end-start+1));
  headers.set('Accept-Ranges','bytes');
  headers.set('Content-Range',`bytes ${start}-${end}/${size}`);
  return new Response(body.slice(start,end+1),{status:206,headers});
}
async function timedFetch(request, timeout=4000) {
  const controller = new AbortController();
  const timer = setTimeout(()=>controller.abort(),timeout);
  try { return await fetch(request,{signal:controller.signal}); }
  finally { clearTimeout(timer); }
}
self.addEventListener('fetch',event=>{
  const request = event.request;
  if (request.method !== 'GET' || !inScope(request.url)) return;
  const path = new URL(request.url).pathname;
  if (request.mode === 'navigate' && [root.pathname,new URL(indexURL).pathname,new URL(playtestURL).pathname].includes(path)) {
    event.respondWith((async()=>{
      try {
        const response = await timedFetch(request,3500);
        if (response.ok) return response;
      } catch (_) {}
      const snapshot=await current();
      const cache=snapshot && await caches.open(snapshot.cache);
      const saved=cache && await cache.match(path===new URL(playtestURL).pathname?playtestURL:indexURL);
      return saved || new Response('Liora needs one complete online download before offline play.',{status:503,headers:{'Content-Type':'text/plain;charset=utf-8'}});
    })());
    return;
  }
  // Only cache actual resources of this game, never saved data or other sites.
  if (!/\.(?:pck(?:\.\d+)?|wasm(?:\.gz)?|js|ogg|png|webp|ico|webmanifest|css|woff2?)$/.test(path)) return;
  event.respondWith((async()=>{
    const snapshot=await current();
    const cached=await cachedResponse(request,snapshot);
    // Immutable pack parts can use a durable cache, avoiding every repeated download.
    if (cached && isPack(request.url)) return rangeResponse(cached,request.headers.get('Range'));
    // Mutable assets are revalidated online. The complete prior release is used offline.
    try {
      const response=await timedFetch(request);
      if(response.ok || !cached) return response;
    } catch(error) { if(!cached) throw error; }
    return rangeResponse(cached,request.headers.get('Range'));
  })());
});
