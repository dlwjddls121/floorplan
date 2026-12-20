// Page-side helper for the service worker (sw.js): registration, the look for a new version, and the switch to it
// (plan §8-1).
//
// How a new version gets here (user 2026-12-20: "그 버튼을 안 눌러도 그냥 자동으로 업데이트 되도록"; up to 0.6.9.5 a
// strip with [지금 적용] asked first):
//   1. A new sw.js is looked for when the app opens, when it comes back to the foreground, and every hour.
//   2. It downloads its files and then WAITS; the running page keeps the old version, so nothing changes mid-drawing.
//      (It must go on waiting: the strip of 0.6.9.4 and 0.6.9.5 shows only while a version waits.)
//   3. ui/autoupdate.js hears of every step (onUpdateChange, updateState) and picks the moment; switchVersion() posts
//      'SKIP_WAITING' to the waiting worker.
//   4. The new worker takes control of every window of the app (updateState().changed), and each window reloads at a
//      safe moment of its own.
//   If no such moment comes, the new version is used the next time the app is opened after all its windows were closed.
//
// Usage (main.js):
//   registerServiceWorker('./sw.js');
//   new AutoUpdate({ sw: { state: updateState, version: versionOf, switchOver: switchVersion, onChange: onUpdateChange }, … });

// Resolved from this module's location (app/js/io/), so it works from any page of the app.
const APP_SCOPE = new URL('../../', import.meta.url).href;
const SW_URL = new URL('../../sw.js', import.meta.url).href;

// Coming back to the app (visibilitychange) checks again once this much has passed since the last check
// (review 2026-10-25: 30 min meant a version published while the tablet was away often went unnoticed
// on coming back; registration.update() for an unchanged sw.js, updateViaCache 'none', is one small
// request). Devtest step 9 says the same (devtest/index.html #t-update).
export const UPDATE_CHECK_MIN_INTERVAL_MS = 2 * 60 * 1000;
const UPDATE_CHECK_PERIOD_MS = 60 * 60 * 1000;

const listeners = new Set();
let watched = null;              // the app's registration
let listening = false;
let controlled = false;          // a worker controls this page (the first one to take it over is no update)
let changed = false;             // another version took over since this page was loaded
let running = null;              // the version that runs here, e.g. 'b91-2a780f2c' (null: not known)
let runningKnown = null;         // settles when it is
const versions = new WeakMap();  // a worker that brings a version → that version (null: it did not say)
let lastCheck = 0;

function supported() {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
}

function tell() {
  for (const fn of listeners) {
    try { fn(); } catch (err) { console.error('[swclient] update listener failed', err); }
  }
}

function listenForTakeOver() {
  if (listening) return;
  listening = true;
  const sw = navigator.serviceWorker;
  const askRunning = () => { runningKnown = getServiceWorkerVersion().then((v) => { running = v; }); };
  controlled = !!sw.controller;
  askRunning();
  sw.addEventListener('controllerchange', () => {
    if (!sw.controller) return;
    if (controlled) changed = true;
    else askRunning();
    controlled = true;
    tell();
  });
}

// A worker that brings a version: told of once its version is known (it answers while it downloads, too), and again at
// every step (installed: it waits now; redundant: the download failed, or a later version took its place).
async function follow(worker) {
  if (!worker) return;
  worker.addEventListener('statechange', tell);
  const [version] = await Promise.all([workerVersion(worker), runningKnown]);
  versions.set(worker, version);
  tell();
}

async function watch(registration) {
  if (!registration || watched === registration) return;
  watched = registration;
  registration.addEventListener('updatefound', () => follow(registration.installing));
  // Tablets keep the app in the background for days: check again whenever it comes back.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkForUpdate();
  });
  setInterval(() => checkForUpdate(), UPDATE_CHECK_PERIOD_MS);
  // Perhaps the browser or another window found one already.
  await Promise.all([follow(registration.installing), follow(registration.waiting)]);
}

// Registers the app's sw.js with the app root as scope (both resolved relative to this module, so it
// works under a GitHub Pages sub-path). Resolves with the registration, or null when service workers are
// not available (e.g. plain http on a non-localhost address), once updateState() is right. Never rejects.
export async function registerServiceWorker(url = SW_URL) {
  if (!supported()) return null;
  listenForTakeOver();
  try {
    const registration = await navigator.serviceWorker.register(url, { scope: APP_SCOPE, updateViaCache: 'none' });
    const known = watch(registration);
    // The app was just opened: look for a new version now (the browser's own look comes some seconds later,
    // when a household may be open already). Not on the very first visit, which has just fetched sw.js.
    if (registration.active) checkForUpdate({ force: true });
    await known;
    return registration;
  } catch (err) {
    console.warn('[swclient] service worker registration failed', err);
    return null;
  }
}

// Where a new version stands: { installing, waiting, changed } — the worker that is downloading one, the worker that
// has one and waits (or null), and whether another version took over this page, which then runs the old files until
// it is reloaded. A page without a worker of its own (the very first visit) has no older version: nothing is new there.
export function updateState() {
  const on = controlled && watched;
  return { installing: on ? news(watched.installing) : null, waiting: on ? news(watched.waiting) : null, changed };
}

// The worker, when it brings another version than the one that runs here, and no older one: right after a version is
// published the server may still hand out a copy of the last one, and the app would go back to it and forth again. (sw.js
// does not install an older version, but that of 0.6.9.5 and before did.) So a version that replaces another needs a
// higher number, also when it takes a change back (dev/build_sw_list.ps1, dev/publish_github.sh).
function news(worker) {
  if (!worker || !versions.has(worker)) return null;   // not known yet: tell() comes when it is
  const version = versions.get(worker);
  return version && (version === running || numberOf(version) < numberOf(running)) ? null : worker;
}

// 'b91-2a780f2c' → 91, NaN when it is not known
function numberOf(version) {
  const m = /^b(\d+)-/.exec(version || '');
  return m ? Number(m[1]) : NaN;
}

// The version a worker of updateState() brings. → string | null (it did not say)
export function versionOf(worker) {
  return versions.get(worker) || null;
}

// callback() at every step of an update (see updateState). Returns an unsubscribe function.
export function onUpdateChange(callback) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}

// The browser asks for the app's icon and manifest by itself, right after the page's load event (at the latest 0.05 s after
// it on a PC, 0.6 s at an eighth of its speed; measured 2026-12-20). A request in the few milliseconds in which it stops
// the old worker starts that one again, and the new version then waits until it has been idle for 30 s.
const SETTLED_MS = 1000;

// Tells the waiting version to take over, SETTLED_MS after the page's load event at the earliest; updateState().changed
// is true once it has. → bool: one was waiting
export function switchVersion() {
  const waiting = watched && watched.waiting;
  if (!waiting) return false;
  settled().then(() => waiting.postMessage({ type: 'SKIP_WAITING' }));
  return true;
}

async function settled() {
  if (document.readyState !== 'complete') await new Promise((r) => window.addEventListener('load', r, { once: true }));
  const [page] = performance.getEntriesByType('navigation');
  const loaded = (page && page.loadEventStart) || performance.now();
  const rest = loaded + SETTLED_MS - performance.now();
  if (rest > 0) await new Promise((r) => setTimeout(r, rest));
}

// Asks the browser to look for a new sw.js now (throttled). Resolves true if a check was made.
export async function checkForUpdate({ force = false } = {}) {
  if (!supported()) return false;
  const now = Date.now();
  if (!force && now - lastCheck < UPDATE_CHECK_MIN_INTERVAL_MS) return false;
  lastCheck = now;
  try {
    const registration = await navigator.serviceWorker.getRegistration(APP_SCOPE);
    if (!registration) return false;
    await registration.update();
    return true;
  } catch (err) {
    // Offline: just try again later.
    return false;
  }
}

// Asks a service worker for its cache version, e.g. 'b91-2a780f2c'. → string | null (no answer in time)
async function workerVersion(worker, timeoutMs = 1000) {
  if (!worker) return null;
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(null), timeoutMs);
    channel.port1.onmessage = (event) => {
      clearTimeout(timer);
      resolve((event.data && event.data.version) || null);
    };
    worker.postMessage({ type: 'GET_VERSION' }, [channel.port2]);
  });
}

// The version of the worker that serves this page. → string | null
export async function getServiceWorkerVersion(timeoutMs = 1000) {
  return supported() ? workerVersion(navigator.serviceWorker.controller, timeoutMs) : null;
}
