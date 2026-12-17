// 조명 (user 2026-12-18: "도면에 조명 위치 표시하는 것도 넣자. 조명은 이제 그냥 클릭만 하면은 그 자리에 조그만하게
// 조명 생기는 걸로"): a small ⊗ exactly where the plan was tapped. No type, no size to type, no snapping.
//
// Data: project.lights = [{ id: 'lt1', x, y (world mm, the symbol's centre), pin? }]. A household that never had a
// light has no `lights` field at all, and the last light erased takes the field away again: its file, its screen and
// its prints stay exactly as before lights existed (FILE_FORMAT_VERSION stays 1; an older app keeps the field as it
// is, model.js validateProject keeps unknown keys).
//   pin = { roomId (null: the whole plan), u, v (0..1, its place in the frame's box), x, y (where the light stood
//           when the pin was taken) }: the placement anchor of fixtures.js / memo.js. A light put on the rough sketch
//           keeps its relative place in its room as the typed values reshape the plan; outside every room, in the box
//           of the plan's corners. A pin belongs to the light while x, y are where the light stands; a light moved by
//           hand drops it, and the next re-derive takes a new one from the plan as it was.
//
// LIGHT_STYLE holds the symbol's shape and size in ONE place (the user may change them later): about the room-name
// text's height on paper at every print scale, and a fixed size on screen at every zoom (as the room-name text).
// Lights are text obstacles like the fixtures (core/labels.js lightObstacles / labelFixtureBoxes): room names step
// aside, window / door and fixture labels keep off them where they can; a text moved by hand stays where it was put.
//
//   lightsOf(project)                 the valid lights (validLights) of a household
//   lightAt(project, p, r)            the light whose symbol is within r of p (nearest; the one drawn last on a tie)
//   lightsAlong(project, path, r)     ids of the lights within r of a path (world points)
//   lightObstacles(project, d)        world boxes of the symbols at diameter d (world mm)
//   followLights / lightsDeriveHook   the lights follow the plan (DocStore.deriveHooks)
//   installLights(DocStore)           addLight, moveLight, deleteLights (one undo step each, no re-derive)
import { nextId } from './graph.js';
import { planFollower, anchorFrameAt, anchorBox, anchorStable } from './fixtures.js';

// Shape and size of the light symbol (⊗: a circle with an X, white inside so no line under it shows through).
export const LIGHT_STYLE = {
  paperMM: 3.8,          // diameter on paper, at every print scale (about the room name's height: 12.3 pt)
  paperLineMM: 0.25,     // line width on paper
  screenPx: 16,          // diameter on screen, at every zoom (as the room-name text, 15 px)
  screenLinePx: 1.5,     // line width on screen
  color: '#111111',      // the lines
  fill: '#FFFFFF',       // inside the circle
  cross: true,           // the X inside (false: a plain circle)
  crossShare: 1,         // how far the X reaches: 1 = to the circle
  hitPadPx: 3,           // a tap this far past the symbol's edge still takes it (two lights side by side stay apart)
  selected: '#1E6FD9',   // the ring around a selected light (screen)
};

export const LIGHT_ID_PREFIX = 'lt';

const isNum = (v) => typeof v === 'number' && isFinite(v);
const round1 = (v) => Math.round(v * 10) / 10;

// A light's anchor from a file or a record, checked. → pin | null
function cleanLightPin(p) {
  if (!p || typeof p !== 'object') return null;
  if (!(p.roomId === null || (typeof p.roomId === 'string' && p.roomId))) return null;
  if (![p.u, p.v, p.x, p.y].every(isNum)) return null;
  return { roomId: p.roomId, u: p.u, v: p.v, x: p.x, y: p.y };
}

// The lights of a list from a file or a record: entries with an id and a finite centre; a broken pin is dropped.
// → [light] (a new array; entries that need no change are the same objects)
export function validLights(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const L of list) {
    if (!L || typeof L !== 'object' || typeof L.id !== 'string' || !L.id || seen.has(L.id)) continue;
    if (!isNum(L.x) || !isNum(L.y)) continue;
    seen.add(L.id);
    if (L.pin == null) { out.push(L); continue; }
    const pin = cleanLightPin(L.pin);
    if (pin) { out.push(L); continue; }
    const { pin: _drop, ...rest } = L;
    out.push(rest);
  }
  return out;
}

export function lightsOf(project) {
  return validLights(project && project.lights);
}

export function hasLights(project) {
  return !!(project && Array.isArray(project.lights) && project.lights.length);
}

// The light whose centre is within r (world mm) of p: the nearest; of two as near, the one drawn last (on top).
// → light | null
export function lightAt(project, p, r) {
  if (!p || !isNum(p.x) || !isNum(p.y) || !(r > 0)) return null;
  let best = null, bd = Infinity;
  for (const L of lightsOf(project)) {
    const d = Math.hypot(L.x - p.x, L.y - p.y);
    if (d <= r && d <= bd) { best = L; bd = d; }
  }
  return best;
}

function segDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const L2 = dx * dx + dy * dy;
  const t = L2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

// Ids of the lights within r of a path (world points; one point: a tap). → [id]
export function lightsAlong(project, path, r) {
  const pts = (path || []).filter((q) => q && isNum(q.x) && isNum(q.y));
  if (!pts.length || !(r >= 0)) return [];
  const out = [];
  for (const L of lightsOf(project)) {
    let d = Math.hypot(L.x - pts[0].x, L.y - pts[0].y);
    for (let i = 1; i < pts.length && d > r; i++) d = Math.min(d, segDist(L, pts[i - 1], pts[i]));
    if (d <= r) out.push(L.id);
  }
  return out;
}

// World boxes of the light symbols at diameter d (world mm): obstacles of the texts, as the fixtures' boxes
// (core/labels.js). → [{ minX, minY, maxX, maxY, id, light: true }]
export function lightObstacles(project, d) {
  if (!(d > 0)) return [];
  const h = d / 2;
  return lightsOf(project).map((L) => ({ minX: L.x - h, minY: L.y - h, maxX: L.x + h, maxY: L.y + h, id: L.id, light: true }));
}

// ---- following the plan --------------------------------------------------------------------------

// The anchor of a light standing at p in this plan. → pin | null (nothing drawn)
function lightPinAt(project, derived, p) {
  const fr = anchorFrameAt(project, derived, p);
  if (!fr) return null;
  const bw = fr.box.maxX - fr.box.minX, bh = fr.box.maxY - fr.box.minY;
  if (!(bw > 1 && bh > 1)) return null;
  return { roomId: fr.roomId, u: (p.x - fr.box.minX) / bw, v: (p.y - fr.box.minY) / bh, x: p.x, y: p.y };
}

const inSync = (pin, L) => Math.abs(pin.x - L.x) <= 1e-3 && Math.abs(pin.y - L.y) <= 1e-3;

// The anchor still gives the light's place in the plan before the edit (its frame there, within 0.5 mm). Not when
// another version changed the plan and left the light where it stood (0.6.9.3 keeps a file's lights but does not
// move them): then the light is anchored afresh where it stands, and an edit elsewhere never makes it catch up.
function pinHolds(pin, L, project, derived) {
  const b = anchorBox(project, derived, pin.roomId);
  if (!b || !(b.maxX - b.minX > 1 && b.maxY - b.minY > 1)) return false;
  return Math.abs(b.minX + pin.u * (b.maxX - b.minX) - L.x) <= 0.5 && Math.abs(b.minY + pin.v * (b.maxY - b.minY) - L.y) <= 0.5;
}

// The lights after a re-derive that took the plan from (prevProject, prevDerived) to (nextProject, nextDerived),
// as the free fixtures follow it (fixtures.js followFreeFixture): placed by their anchor while its frame (the room
// with the same corners, or the plan with the same corners) is the same; else moved once with the incremental
// follower (fixtures.js planFollower), and the anchor no longer applies. An anchor is stored only when the light
// moves. → the list (the same array when nothing moved)
export function followLights(lights, prevProject, prevDerived, nextProject, nextDerived) {
  if (!Array.isArray(lights) || !lights.length || !prevProject || !prevDerived || !nextProject || !nextDerived) return lights;
  let follow;
  const follower = () => {
    if (follow === undefined) follow = planFollower(prevProject, prevDerived, nextProject, nextDerived);
    return follow;
  };
  const frames = new Map();
  const frameBox = (roomId) => {
    const k = roomId == null ? '' : roomId;
    if (!frames.has(k)) {
      const stable = anchorStable(roomId, prevProject, prevDerived, nextProject, nextDerived);
      frames.set(k, stable ? anchorBox(nextProject, nextDerived, roomId) : null);
    }
    return frames.get(k);
  };
  const out = lights.slice();
  let changed = false;
  lights.forEach((L, i) => {
    if (!L || typeof L !== 'object' || !isNum(L.x) || !isNum(L.y)) return;
    const own = cleanLightPin(L.pin);
    const pin = own && inSync(own, L) && pinHolds(own, L, prevProject, prevDerived) ? own : lightPinAt(prevProject, prevDerived, { x: L.x, y: L.y });
    const box = pin ? frameBox(pin.roomId) : null;
    if (box && box.maxX - box.minX > 1 && box.maxY - box.minY > 1) {
      const x = round1(box.minX + pin.u * (box.maxX - box.minX)), y = round1(box.minY + pin.v * (box.maxY - box.minY));
      if (Math.abs(x - L.x) < 0.05 && Math.abs(y - L.y) < 0.05) return;
      out[i] = { ...L, x, y, pin: { ...pin, x, y } };
      changed = true;
      return;
    }
    // The edit changed the room it is anchored in (or the plan's corners), or there is nothing to anchor in.
    const f = follower();
    const m = f ? f.at({ x: L.x, y: L.y }) : null;
    const q = m ? m.map({ x: L.x, y: L.y }) : { x: L.x, y: L.y };
    const moved = Math.abs(q.x - L.x) >= 0.05 || Math.abs(q.y - L.y) >= 0.05;
    if (!moved && L.pin == null) return;
    const next = moved ? { ...L, x: round1(q.x), y: round1(q.y) } : { ...L };
    delete next.pin;
    out[i] = next;
    changed = true;
  });
  return changed ? out : lights;
}

// DocStore derive hook (installLights registers it). A fresh re-derive (도면 돌리기, no prevDerived) has turned the
// lights and their anchors already (core/rotate.js).
export function lightsDeriveHook(prevProject, nextProject, nextDerived, prevDerived = null) {
  if (!prevDerived || !hasLights(nextProject)) return nextProject;
  const lights = followLights(nextProject.lights, prevProject, prevDerived, nextProject, nextDerived);
  return lights === nextProject.lights ? nextProject : { ...nextProject, lights };
}

// ---- store mixin ---------------------------------------------------------------------------------

// The project with this list of lights: none → no `lights` field (as a household that never had one).
function withLights(p, list) {
  if (list.length) return { ...p, lights: list };
  const { lights: _gone, ...rest } = p;
  return rest;
}

// Adds addLight, moveLight, deleteLights to DocStore.prototype (one undo step each, no re-derive: lights do not
// change the walls). If DocStore.deriveHooks (an array) exists, lightsDeriveHook is registered there (once).
export function installLights(DocStore) {
  const proto = DocStore.prototype;
  if (Array.isArray(DocStore.deriveHooks) && !DocStore.deriveHooks.includes(lightsDeriveHook)) {
    DocStore.deriveHooks.push(lightsDeriveHook);
  }

  // A light at (x, y) world mm, exactly there. → light id | null
  proto.addLight = function addLight(x, y) {
    if (!isNum(x) || !isNum(y)) return null;
    let id = null;
    const detail = { lightId: null };
    const ok = this._commit('addLight', (p) => {
      const list = Array.isArray(p.lights) ? p.lights : [];
      id = nextId(LIGHT_ID_PREFIX, list);
      detail.lightId = id;
      return { ...p, lights: [...list, { id, x: round1(x), y: round1(y) }] };
    }, { rederive: false, detail });
    return ok ? id : null;
  };

  // The light to (x, y) world mm; its anchor is taken again from the plan by the next re-derive. → bool
  proto.moveLight = function moveLight(id, x, y) {
    if (!isNum(x) || !isNum(y)) return false;
    return this._commit('moveLight', (p) => {
      const list = Array.isArray(p.lights) ? p.lights : [];
      const i = list.findIndex((L) => L && L.id === id);
      if (i < 0) return null;
      const nx = round1(x), ny = round1(y);
      if (list[i].x === nx && list[i].y === ny) return null;
      const next = { ...list[i], x: nx, y: ny };
      delete next.pin;
      const lights = list.slice();
      lights[i] = next;
      return { ...p, lights };
    }, { rederive: false, detail: { lightId: id } });
  };

  // id or [ids], as one undo step (an eraser gesture, [지우기]). → bool
  proto.deleteLights = function deleteLights(ids) {
    const set = new Set(Array.isArray(ids) ? ids : [ids]);
    return this._commit('deleteLights', (p) => {
      const list = Array.isArray(p.lights) ? p.lights : [];
      const rest = list.filter((L) => !(L && set.has(L.id)));
      return rest.length === list.length ? null : withLights(p, rest);
    }, { rederive: false, detail: { lightIds: [...set] } });
  };
}
