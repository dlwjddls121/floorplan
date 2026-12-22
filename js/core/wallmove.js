// 벽 끌어 옮기기 (user 2026-12-19: "벽을 클릭해서 드래그하면 드래그 위치대로 벽 이동하는 기능", DESIGN.md §7.32): the
// engine of the 선택 tool's wall drag. Pure functions + a DocStore mixin; the gesture itself is ui/tools.js.
//
//   wallRun(project, edgeId)                         the walls that move together with one wall
//   planWallMove(project, edgeId, dx, dy, derived)   where every corner of that run goes, and what it passes
//   movedWalls(project, plan, derived)               the walls before and after it (the preview draws them)
//   DocStore.prototype.wallMovePreview(id, dx, dy)   → movedWalls of a drag | null
//   DocStore.prototype.moveWall(id, dx, dy)          the move: ONE undo step (lastWallMove.values: the typed numbers it
//                                                    changed, [{ id, was, now }]), or nothing at all (→ false, and
//                                                    lastWallMove.why says why)
//
// What moves. An h / v wall goes straight sideways with every wall joined to it on its line (as a dragged
// corner takes them along, graph.moveNode); a diagonal wall goes sideways parallel to itself, the whole
// straight wall. Nothing else moves: every end of the run slides along the wall it stands on, which gets
// longer or shorter there (trackOf):
//   - on a wall running through it, or at the end of one wall: along that wall's line, also past its end;
//   - a diagonal at a corner of two other walls (a rectangle cut from corner to corner, the diagonal drawn
//     most) leaves the corner along the wall on the side it goes to: the corner and its walls stay;
//   - past a wall that joins the same line from the other side, and (a diagonal) round a corner of the room.
// A typed value whose side gets longer or shorter gets its new inner length with the move (user 2026-12-21: "묻지 말고
// 벽을 끌면은 그냥 자동으로 끌어지게 해줘"; numbersAt), and an h / v wall that changes one goes in steps of STEP_MM. After the
// move the wall IS where it was dropped and every other corner exactly where it was, also for the next solve: the
// drawn proportions (the sketch vectors, the solver's weakest rows) of the changed walls are written so that the
// solve gives these very corners (moving a corner re-draws them at the new lengths, and a value next to it then
// changes the scale of the whole plan; here the scale stays). Only where a diagonal at the end of a typed side
// turned, the corners follow the whole numbers, by some mm (_wallAt, solvedPlace).
import { findFaces, edgeFaces, findPlanarityProblem, idCounters } from './graph.js';
import { measureSideKey } from './rooms.js';
import { carryMerged } from './erase.js';
import { edgeFrame } from './openings.js';
import { wallThickness, wallOutline, finishPolygons } from './dims.js';
import { OPENING_JAMB_MM, innerLengthBetween, thicknessPriors, scaleRatios } from './solver.js';

// A step over a T or a corner on the way is made from this far before it to this far past it, so that the
// windows, fixtures and lights on the walls there follow each small step by their own rules.
const EVENT_MM = 1;
// The wall is never dropped nearer than this to a T or corner it can pass (a wall piece of no length).
const GAP_MM = 2;
// An end slides along a wall only when that wall meets the moved wall at 3° or more.
const MIN_SIN = 0.05;
// Two directions this close are one line (sine).
const ON_LINE = 0.02;
// Two diagonal pieces are one straight wall when drawn in one line within 1° (solver.straightDiagonalJoints).
const SKETCH_STRAIGHT = Math.sin(Math.PI / 180);
// The corners of a straight diagonal wall lie on its line within this (mm); else values bent it.
const RUN_LINE_MM = 1;
// A typed side that gets longer or shorter by more than this gets a new number (mm).
const TIE_MM = 0.1;
// A side that keeps its length but ends at a diagonal that turns: its inner length changes a little there. Up to this
// (mm; the checks say nothing up to it either, model.js RESIDUAL_TOLERANCE_MM) its number stays and the drawing follows it.
const JOINT_MM = 5;
// An h / v wall that changes a typed number goes in steps of this (mm), so that last digits and sums stay
// (3858 → 3978; 3600 | 2700 → 3700 | 2600).
const STEP_MM = 10;
// A window or door may be wider than its wall by this (mm; checks-full.js OPENING_TOL).
const OPENING_TOL = 5;
// Typed values whose drawn lengths are further off than before by more than this (mm): the drawing did not follow them.
const LOOSE_MM = 0.6;
// Corners that follow the numbers go no further than this (mm): the walls may get as much thicker or thinner (values that
// contradicted each other before, a wall that is an outer wall now), but no wall goes elsewhere.
const WENT_MM = 50;
// After the move the plan's own solve must give the corners back within this (mm); nearer than FINE_MM it is
// not corrected any more, and after ROUNDS corrections not either.
const SOLVE_MM = 1;
const FINE_MM = 0.05;
const ROUNDS = 5;

const isNum = (v) => typeof v === 'number' && isFinite(v);
const dot = (p, q) => p.x * q.x + p.y * q.y;
const cross = (p, q) => p.x * q.y - p.y * q.x;
const far = (e, id) => (e.a === id ? e.b : e.a);

// ---- the wall graph around a node ------------------------------------------------------------------

function indexOf(doc) {
  const nodes = new Map((doc.nodes || []).map((n) => [n.id, n]));
  const edges = new Map();
  const at = new Map((doc.nodes || []).map((n) => [n.id, []]));
  for (const e of doc.edges || []) {
    if (!nodes.has(e.a) || !nodes.has(e.b) || e.a === e.b) continue;
    edges.set(e.id, e);
    at.get(e.a).push(e);
    at.get(e.b).push(e);
  }
  return { nodes, edges, at };
}

// Unit vector of wall e away from corner id (an h / v wall exactly along its axis; a wall of no length as
// drawn), with its length L.
function away(ix, e, id) {
  const A = ix.nodes.get(id), B = ix.nodes.get(far(e, id));
  let x = B.x - A.x, y = B.y - A.y;
  if (e.orient === 'h') y = 0; else if (e.orient === 'v') x = 0;
  const L = Math.hypot(x, y);
  if (L > 1e-6) return { x: x / L, y: y / L, L };
  const k = e.a === id ? 1 : -1;
  x = k * ((e.sketch && e.sketch.dx) || 0); y = k * ((e.sketch && e.sketch.dy) || 0);
  if (e.orient === 'h') y = 0; else if (e.orient === 'v') x = 0;
  const M = Math.hypot(x, y) || 1;
  return { x: x / M, y: y / M, L: 0 };
}

// Do walls e and f run on in one line through corner id?
function straightOn(ix, e, f, id) {
  if (e.orient !== f.orient) return false;
  const u = away(ix, e, id), v = away(ix, f, id);
  if (dot(u, v) >= 0) return false;
  if (e.orient !== 'd') return true;
  if (Math.abs(cross(u, v)) > ON_LINE) return false;
  const s = (w) => (w.a === id ? { x: w.sketch.dx, y: w.sketch.dy } : { x: -w.sketch.dx, y: -w.sketch.dy });
  if (!e.sketch || !f.sketch) return true;
  const p = s(e), q = s(f), lp = Math.hypot(p.x, p.y), lq = Math.hypot(q.x, q.y);
  if (!(lp > 1e-9 && lq > 1e-9)) return true;
  return Math.abs(cross(p, q)) / (lp * lq) <= SKETCH_STRAIGHT && dot(p, q) < 0;
}

// The walls that move together with wall edgeId: for an h / v wall every wall and 구역 나누기 line joined to
// it along its line (they share their y, or x, in the solve), for a diagonal the whole straight wall.
// → { orient, edgeIds: Set, nodeIds (in order along u), u (unit, along the run), n (unit, across it),
//     bent (a diagonal whose corners are not on one line) } | null
export function wallRun(project, edgeId, ix = indexOf(project)) {
  const e0 = ix.edges.get(edgeId);
  if (!e0) return null;
  const edgeIds = new Set([e0.id]);
  const nodes = new Set([e0.a, e0.b]);
  const queue = [e0.a, e0.b];
  const from = new Map([[e0.a, e0], [e0.b, e0]]);
  while (queue.length) {
    const id = queue.pop();
    for (const e of ix.at.get(id)) {
      if (edgeIds.has(e.id) || e.orient !== e0.orient) continue;
      if (e0.orient === 'd' && (e.kind !== e0.kind || !straightOn(ix, from.get(id), e, id))) continue;
      edgeIds.add(e.id);
      const o = far(e, id);
      if (!nodes.has(o)) { nodes.add(o); from.set(o, e); queue.push(o); }
    }
  }
  const P = (id) => ix.nodes.get(id);
  let u;
  if (e0.orient === 'h') u = { x: 1, y: 0 };
  else if (e0.orient === 'v') u = { x: 0, y: 1 };
  else {
    const w = away(ix, e0, e0.a);
    const t = (id) => P(id).x * w.x + P(id).y * w.y;
    const ends = [...nodes].sort((p, q) => t(p) - t(q));
    const A = P(ends[0]), B = P(ends[ends.length - 1]);
    const L = Math.hypot(B.x - A.x, B.y - A.y);
    if (!(L > 1e-6)) return null;
    u = { x: (B.x - A.x) / L, y: (B.y - A.y) / L };
  }
  const n = { x: -u.y, y: u.x };
  const along = (id) => P(id).x * u.x + P(id).y * u.y;
  const nodeIds = [...nodes].sort((p, q) => along(p) - along(q));
  const O = P(nodeIds[0]);
  const bent = e0.orient === 'd' && nodeIds.some((id) => Math.abs((P(id).x - O.x) * n.x + (P(id).y - O.y) * n.y) > RUN_LINE_MM);
  return { orient: e0.orient, edgeIds, nodeIds, u, n, bent };
}

// ---- where the ends go --------------------------------------------------------------------------------

// The way of one corner of the run while the run goes sideways along nh (unit). Distances s are the run's
// own (mm across it). ctx: { limit (how far to look), stands(edgeId) (a window or door stands on it),
// node() / edge() (new ids) }.
// → { id, segs: [{ s, x, y, vx, vy }] (place and speed from s on), events: [...] (what it passes, in order),
//     blocked: s | Infinity, why: 'overlap' | 'shape' | null, shape: true when the run cannot go at all }
// Events (applied by applyEvent):
//   leave  { node, as, edge, piece, run }            the run's end leaves corner `node` along wall `edge`: a new
//                                                    corner `as` splits it, `piece` is the wall between them
//   pass   { node, over, front, back, next, piece }  node slides past corner `over` of its line
//   turn   { node, over, front, back, onto, piece }  node leaves its line at corner `over` for wall `onto`
function trackOf(ix, run, id, nh, ctx) {
  const P0 = ix.nodes.get(id);
  const here = ix.at.get(id);
  const own = here.filter((e) => run.edgeIds.has(e.id));
  const others = here.filter((e) => !run.edgeIds.has(e.id));
  const t = { id, corner: null, segs: [], events: [], blocked: Infinity, why: null, shape: false };
  const drift = () => { t.segs.push({ s: 0, x: P0.x, y: P0.y, vx: nh.x, vy: nh.y }); return t; };
  if (!others.length) return drift();

  const oneLine = (list) => list.length === 1 || (list.length === 2 && straightOn(ix, list[0], list[1], id));
  let line = null;
  const aside = []; // other walls at this corner that only follow it with this end (they swing)
  if (run.orient !== 'd') {
    const axis = run.orient === 'h' ? 'v' : 'h';
    line = others.filter((e) => e.orient === axis);
    if (line.length) aside.push(...others.filter((e) => e.orient !== axis));
    else if (oneLine(others)) line = others;
    else return drift();
  } else if (oneLine(others)) {
    line = others;
  }

  let d = null, front = null, back = null;
  if (line) {
    for (const e of line) {
      const w = away(ix, e, id);
      if (dot(w, nh) > 0) { front = { id: e.id, kind: e.kind, far: far(e, id) }; d = w; } else back = { id: e.id, kind: e.kind };
    }
    if (!front) { const w = away(ix, line[0], id); d = { x: -w.x, y: -w.y }; }
  } else {
    // A diagonal at a corner of other walls: along the first wall on the side it goes to.
    if (own.length !== 1) { t.shape = true; return t; }
    const u = away(ix, own[0], id);
    let best = null;
    for (const e of others) {
      const w = away(ix, e, id);
      if (dot(w, nh) <= MIN_SIN) continue;
      const c = dot(u, w);
      if (!best || c > best.c) best = { e, w, c };
    }
    if (!best) { t.shape = true; return t; }
    t.corner = id;
    t.id = ctx.node();
    const piece = ctx.edge();
    t.events.push({ type: 'leave', s: 0, node: id, as: t.id, edge: best.e.id, piece, run: own[0].id });
    d = best.w;
    front = { id: best.e.id, kind: best.e.kind, far: far(best.e, id) };
    back = { id: piece, kind: best.e.kind };
  }
  if (Math.abs(dot(d, nh)) < MIN_SIN) { t.shape = true; return t; }

  const sideOf = (w) => { const c = cross(d, w); return Math.abs(c) < ON_LINE ? 0 : Math.sign(c); };
  let sides = new Set([...own, ...aside].map((e) => sideOf(away(ix, e, id))));
  let x = P0.x, y = P0.y, s = 0;
  for (let guard = 0; guard < 1000; guard++) {
    const rate = dot(d, nh);
    t.segs.push({ s, x, y, vx: d.x / rate, vy: d.y / rate });
    if (!front) return t;
    const V = ix.nodes.get(front.far);
    const sv = s + ((V.x - x) * d.x + (V.y - y) * d.y) * rate;
    if (sv > ctx.limit) return t;
    const stop = (why) => { t.blocked = sv; t.why = why; return t; };
    if (ctx.stands(front.id)) return stop('overlap');
    // What meets at that corner: the line going on, and walls to its sides.
    const frontEdge = ix.edges.get(front.id);
    let on = null, hit = false;
    const beside = [];
    let blocked = false;
    for (const e of ix.at.get(V.id)) {
      if (e.id === front.id) continue;
      if (run.edgeIds.has(e.id)) { blocked = true; break; }
      if (straightOn(ix, frontEdge, e, V.id)) { on = e; continue; }
      const w = away(ix, e, V.id), k = sideOf(w);
      beside.push({ e, w, k });
      if (k === 0 || sides.has(k) || sides.has(0)) hit = true;
    }
    if (blocked) return stop('overlap');
    if (!hit) {
      if (back && back.kind !== front.kind) return stop('shape');
      const piece = on ? ctx.edge() : front.id;
      t.events.push({ type: 'pass', s: sv, node: t.id, over: V.id, front: front.id, back: back && back.id, next: on && on.id, piece });
      back = { id: piece, kind: on ? on.kind : front.kind };
      front = on ? { id: on.id, kind: on.kind, far: far(on, V.id) } : null;
    } else {
      // Round the corner: a diagonal's end goes on along the next wall of the room it goes into.
      if (run.orient !== 'd' || own.length !== 1 || sides.size !== 1 || sides.has(0) || !back || beside.some((b) => b.k === 0)) return stop('overlap');
      if (back.kind !== front.kind) return stop('shape');
      const k = [...sides][0];
      let best = null;
      for (const b of beside) {
        if (b.k !== k) continue;
        const c = -dot(d, b.w);
        if (!best || c > best.c) best = { ...b, c };
      }
      if (!best || dot(best.w, nh) <= MIN_SIN) return stop('overlap');
      const piece = ctx.edge();
      t.events.push({ type: 'turn', s: sv, node: t.id, over: V.id, front: front.id, back: back.id, onto: best.e.id, piece });
      d = best.w;
      front = { id: best.e.id, kind: best.e.kind, far: far(best.e, V.id) };
      back = { id: piece, kind: best.e.kind };
      sides = new Set([sideOf(away(ix, own[0], id))]);
    }
    x = V.x; y = V.y; s = sv;
  }
  return t;
}

function placeAt(track, s) {
  let seg = track.segs[0];
  for (const q of track.segs) if (q.s <= s) seg = q;
  return { x: seg.x + seg.vx * (s - seg.s), y: seg.y + seg.vy * (s - seg.s) };
}

// A drag of wall edgeId by (dx, dy) mm: only its part across the wall counts. With derived the typed values count too:
// where one changes, an h / v wall goes to the whole step (STEP_MM) nearest to the pointer. The preview and the drop
// both plan here, so the blue wall is where the wall lands.
// → { run, nh, s (mm across the wall, kept GAP_MM off a corner it can pass), tracks, events (in order),
//     why: null | 'still' (not moved) | 'shape' (a shape it cannot do) | 'overlap' (onto another wall) } | null
export function planWallMove(project, edgeId, dx, dy, derived = null) {
  const ix = indexOf(project);
  const run = wallRun(project, edgeId, ix);
  if (!run) return null;
  const off = dx * run.n.x + dy * run.n.y;
  const nh = off < 0 ? { x: -run.n.x, y: -run.n.y } : run.n;
  const plan = { edgeId, run, nh, s: Math.abs(off), tracks: [], events: [], why: null };
  if (!(plan.s > 1e-6)) { plan.why = 'still'; return plan; }
  if (run.bent) { plan.why = 'shape'; return plan; }
  const standing = new Set((project.openings || []).map((o) => o && o.edge));
  const ctx = { limit: plan.s + 20 * GAP_MM, stands: (id) => standing.has(id), ...idCounters(project) };
  for (const id of run.nodeIds) plan.tracks.push(trackOf(ix, run, id, nh, ctx));
  if (plan.tracks.some((t) => t.shape)) { plan.why = 'shape'; return plan; }

  let stop = Infinity, why = null;
  for (const t of plan.tracks) if (t.blocked < stop) { stop = t.blocked; why = t.why; }
  const marks = [].concat(...plan.tracks.map((t) => t.events.map((ev) => ev.s)));
  const near = (v) => marks.find((m) => Math.abs(v - m) < GAP_MM - 1e-6);
  const clear = (dir) => {
    let v = plan.s;
    for (let k = 0; k < 20; k++) {
      const m = near(v);
      if (m === undefined) return v;
      v = m + dir * GAP_MM;
    }
    return NaN;
  };
  if (near(plan.s) !== undefined) {
    const dir = plan.s >= near(plan.s) ? 1 : -1;
    const v = [clear(dir), clear(-dir)].find((c) => c > 1e-6 && c < stop - 1);
    if (v !== undefined) plan.s = v;
  }
  if (plan.s > stop - 1) plan.why = why || 'overlap';
  if (!plan.why && run.orient !== 'd' && derived && numbersAt(project, derived, plan, plan.s).some((q) => q.changes)) {
    const free = (v) => v < stop - 1 && v < ctx.limit - GAP_MM && near(v) === undefined;
    plan.s = nearestStep(Math.abs(off), free);
    if (!plan.s) plan.why = 'still';
  }
  plan.events = [].concat(...plan.tracks.map((t) => t.events)).filter((ev) => ev.s < plan.s).sort((p, q) => p.s - q.s);
  return plan;
}

// The whole step (STEP_MM) nearest to s that is free, 0 when no other is nearer.
function nearestStep(s, free) {
  const k = Math.round(s / STEP_MM);
  for (let i = 0; i <= k; i++) {
    const two = [k - i, k + i].map((q) => q * STEP_MM).sort((p, q) => Math.abs(p - s) - Math.abs(q - s));
    for (const v of two) if (v === 0 || free(v)) return v;
  }
  return 0;
}

// ---- carrying it out ---------------------------------------------------------------------------------

// A working copy of the walls for one move. res: what every wall lacks of its drawn length at the scale of
// the solve (a → b, mm): the pull of the solver's sketch rows. A wall that only gets longer keeps it, so the
// solve's balance stays as it was.
function openWork(project, scale) {
  const w = { scale, nodes: new Map(), edges: new Map(), res: new Map(), changed: new Set(), splits: [], removed: [] };
  for (const n of project.nodes || []) w.nodes.set(n.id, { ...n });
  for (const e of project.edges || []) {
    const A = w.nodes.get(e.a), B = w.nodes.get(e.b);
    w.edges.set(e.id, { ...e });
    const sk = e.sketch && isNum(e.sketch.dx) && isNum(e.sketch.dy) ? e.sketch : null;
    w.res.set(e.id, A && B && sk ? { x: B.x - A.x - scale * sk.dx, y: B.y - A.y - scale * sk.dy } : { x: 0, y: 0 });
  }
  return w;
}

const ZERO = { x: 0, y: 0 };
// The residual of edge e away from corner id; an h / v wall has one along its line only.
function resFrom(w, e, id) {
  const r = w.res.get(e.id) || ZERO, k = e.a === id ? 1 : -1;
  return { x: e.orient === 'v' ? 0 : k * r.x, y: e.orient === 'h' ? 0 : k * r.y };
}
function setResFrom(w, e, id, r) {
  const k = e.a === id ? 1 : -1;
  w.res.set(e.id, { x: e.orient === 'v' ? 0 : k * r.x, y: e.orient === 'h' ? 0 : k * r.y });
}
function swapEnd(e, from, to) { if (e.a === from) e.a = to; else e.b = to; }

// The edges Map with `piece` right after edge `id` (the order addSegment's splits give).
function insertAfter(w, id, piece) {
  const out = new Map();
  for (const [k, e] of w.edges) { out.set(k, e); if (k === id) out.set(piece.id, piece); }
  w.edges = out;
}

// One event of a track on the working copy (the corners are placed afterwards). The residuals of the new
// pieces keep every corner's pull as it was: the pull a corner loses with a wall it takes back with the piece.
function applyEvent(w, ev) {
  if (ev.type === 'leave') {
    const E = w.edges.get(ev.edge), R = w.edges.get(ev.run);
    const rE = resFrom(w, E, ev.node), rR = resFrom(w, R, ev.node);
    const N = w.nodes.get(ev.node);
    w.nodes.set(ev.as, { id: ev.as, x: N.x, y: N.y });
    const piece = { ...E, id: ev.piece, sketch: { ...E.sketch } };
    swapEnd(piece, far(E, ev.node), ev.as);
    swapEnd(E, ev.node, ev.as);
    swapEnd(R, ev.node, ev.as);
    insertAfter(w, E.id, piece);
    setResFrom(w, piece, ev.node, { x: rE.x + rR.x, y: rE.y + rR.y });
    w.splits.push({ from: E.id, to: piece.id });
    for (const id of [E.id, R.id, piece.id]) w.changed.add(id);
    return;
  }
  const f = w.edges.get(ev.front), b = ev.back ? w.edges.get(ev.back) : null;
  if (ev.type === 'pass') {
    const g = ev.next ? w.edges.get(ev.next) : null;
    const rf = resFrom(w, f, ev.node);
    const rb = b ? resFrom(w, b, far(b, ev.node)) : ZERO;
    const rg = g ? resFrom(w, g, ev.over) : ZERO;
    const r = { x: rb.x - rf.x + rg.x, y: rb.y - rf.y + rg.y };
    if (b) swapEnd(b, ev.node, ev.over);
    if (g) {
      const piece = { ...g, id: ev.piece, sketch: { ...g.sketch } };
      swapEnd(piece, far(g, ev.over), ev.node);
      swapEnd(g, ev.over, ev.node);
      insertAfter(w, g.id, piece);
      w.edges.delete(f.id);
      w.res.delete(f.id);
      setResFrom(w, piece, ev.over, r);
      w.splits.push({ from: g.id, to: piece.id });
      w.removed.push(f.id);
      for (const id of [g.id, piece.id]) w.changed.add(id);
    } else {
      setResFrom(w, f, ev.over, r);
      w.changed.add(f.id);
    }
    if (b) w.changed.add(b.id);
    return;
  }
  // turn
  const E = w.edges.get(ev.onto);
  const R = [...w.edges.values()].find((e) => (e.a === ev.node || e.b === ev.node) && e.id !== f.id && e.id !== b.id);
  const rE = resFrom(w, E, ev.over), rR = R ? resFrom(w, R, ev.node) : ZERO;
  swapEnd(b, ev.node, ev.over);
  w.edges.delete(f.id);
  w.res.delete(f.id);
  w.removed.push(f.id);
  const piece = { ...E, id: ev.piece, sketch: { ...E.sketch } };
  swapEnd(piece, far(E, ev.over), ev.node);
  swapEnd(E, ev.over, ev.node);
  insertAfter(w, E.id, piece);
  setResFrom(w, piece, ev.over, { x: rE.x + rR.x, y: rE.y + rR.y });
  w.splits.push({ from: E.id, to: piece.id });
  for (const id of [b.id, E.id, piece.id]) w.changed.add(id);
}

function placeRun(w, plan, s) {
  for (const t of plan.tracks) {
    const n = w.nodes.get(t.id);
    if (!n) continue;
    const p = placeAt(t, s);
    n.x = p.x; n.y = p.y;
  }
}

// The walls whose length or ends the move changes.
function touchedBy(w, plan) {
  const moved = new Set(plan.tracks.map((t) => t.id));
  const out = new Set();
  for (const e of w.edges.values()) if (moved.has(e.a) || moved.has(e.b) || w.changed.has(e.id)) out.add(e.id);
  return out;
}

// The walls of the working copy as a doc's nodes / edges; the touched walls get the drawn proportions that
// go with their new length and the residual in res. → { nodes, edges }
function wallsOf(w, touched, res) {
  const edges = [];
  for (const e of w.edges.values()) {
    if (!touched.has(e.id)) { edges.push({ ...e }); continue; }
    const A = w.nodes.get(e.a), B = w.nodes.get(e.b), r = res.get(e.id) || ZERO;
    edges.push({ ...e, sketch: { dx: (B.x - A.x - r.x) / w.scale, dy: (B.y - A.y - r.y) / w.scale } });
  }
  return { nodes: [...w.nodes.values()].map((n) => ({ ...n })), edges };
}

// ---- the balance of the solve ------------------------------------------------------------------------
// The corners are free only against each other: corners joined by walls across an axis move as one line, lines
// held together by a typed value as one cluster, and the corners inside a straight diagonal wall with its two
// ends. Each such free part stays where the plan has it while the pulls on it (the residuals of its walls,
// openWork) add up as before. Keeping every residual does that, except where a wall ends up shorter than what
// it lacks, where the drawn length along a typed side would change (the scale), where the corners along a
// straight diagonal go to other places on it, or where a wall was held at its shortest before: there the
// touched walls take other residuals, as near as can be, with the same sums (settle).

// The straight diagonal walls of two or more pieces with a touched piece. → [[{ e, from, to }, ...] in order]
function chainsOf(w, touched) {
  const ix = { nodes: w.nodes, edges: w.edges, at: new Map([...w.nodes.keys()].map((id) => [id, []])) };
  for (const e of w.edges.values()) { ix.at.get(e.a).push(e); ix.at.get(e.b).push(e); }
  const seen = new Set(), out = [];
  const next = (e, id) => ix.at.get(id).find((f) => f !== e && f.orient === 'd' && f.kind !== 'divider' && onOneLine(ix, e, f, id));
  for (const id of touched) {
    const e0 = w.edges.get(id);
    if (!e0 || e0.orient !== 'd' || e0.kind === 'divider' || seen.has(id)) continue;
    const list = [{ e: e0, from: e0.a, to: e0.b }];
    seen.add(id);
    for (let end = list[0]; ;) { const f = next(end.e, end.to); if (!f || seen.has(f.id)) break; seen.add(f.id); end = { e: f, from: end.to, to: far(f, end.to) }; list.push(end); }
    for (let end = list[0]; ;) { const f = next(end.e, end.from); if (!f || seen.has(f.id)) break; seen.add(f.id); end = { e: f, from: far(f, end.from), to: end.from }; list.unshift(end); }
    if (list.length > 1) out.push(list);
  }
  return out;
}

// Two diagonal pieces in one line at corner id: by their places and by the directions they were drawn in
// (either way round: a piece passed over has turned).
function onOneLine(ix, e, f, id) {
  const u = away(ix, e, id), v = away(ix, f, id);
  if (dot(u, v) >= 0 || Math.abs(cross(u, v)) > ON_LINE) return false;
  const p = e.sketch, q = f.sketch;
  if (!p || !q) return true;
  const lp = Math.hypot(p.dx, p.dy), lq = Math.hypot(q.dx, q.dy);
  return !(lp > 1e-9 && lq > 1e-9) || Math.abs(p.dx * q.dy - p.dy * q.dx) / (lp * lq) <= SKETCH_STRAIGHT;
}

const bump = (map, key, v) => map.set(key, (map.get(key) || 0) + v);

// What moves as one on each axis of the working copy. typed: typedEnds; chains: chainsOf.
// → [{ axis, across, along, line(nodeId), parts(nodeId) → [[cluster, weight], ...] }]
function framesOf(w, typed, chains) {
  return [['x', 'v', 'h'], ['y', 'h', 'v']].map(([axis, across, along]) => {
    const union = (ids) => {
      const up = new Map(ids.map((id) => [id, id]));
      const find = (id) => { let r = id; while (up.get(r) !== r) r = up.get(r); return r; };
      return { find, join: (a, b) => up.set(find(a), find(b)) };
    };
    const lines = union([...w.nodes.keys()]);
    for (const e of w.edges.values()) if (e.orient === across) lines.join(e.a, e.b);
    const line = lines.find;
    const tied = union([...w.nodes.keys()]);
    for (const id of w.nodes.keys()) tied.join(id, line(id));
    for (const v of typed) if (v.orient === along && w.nodes.has(v.from) && w.nodes.has(v.to)) tied.join(v.from, v.to);
    const hung = new Map(); // a cluster inside a straight diagonal: [end corner, end corner, how far along]
    for (const chain of chains) {
      const P = chain[0].from, Q = chain[chain.length - 1].to, p = w.nodes.get(P), q = w.nodes.get(Q);
      const L = Math.hypot(q.x - p.x, q.y - p.y);
      for (const { to } of chain.slice(0, -1)) {
        const m = w.nodes.get(to), c = tied.find(to);
        if (!(L > 1e-6) || c === tied.find(P) || c === tied.find(Q) || hung.has(c)) continue;
        hung.set(c, [P, Q, Math.hypot(m.x - p.x, m.y - p.y) / L]);
      }
    }
    const parts = (id, depth = 0) => {
      const c = tied.find(id), h = hung.get(c);
      if (!h || depth > 8) return [[c, 1]];
      const out = new Map();
      for (const [k, v] of parts(h[0], depth + 1)) bump(out, k, v * (1 - h[2]));
      for (const [k, v] of parts(h[1], depth + 1)) bump(out, k, v * h[2]);
      return [...out];
    };
    return { axis, across, along, line, parts, hung: (id) => hung.has(tied.find(id)) };
  });
}

// The walls from corner `from` to corner `to` of a side, in order. → [{ e, k }] (k: ±1, e runs that way) | null
function pathOf(w, v) {
  const out = [];
  let id = v.from;
  const P = w.nodes.get(v.from), Q = w.nodes.get(v.to);
  const c = v.orient === 'h' ? 'x' : 'y', dir = Math.sign(Q[c] - P[c]);
  for (let guard = 0; id !== v.to && guard < 1000; guard++) {
    const here = w.nodes.get(id)[c];
    let hit = null;
    for (const e of w.edges.values()) {
      if (e.orient !== v.orient || (e.a !== id && e.b !== id)) continue;
      if (Math.sign(w.nodes.get(far(e, id))[c] - here) === dir) { hit = e; break; }
    }
    if (!hit) return null;
    out.push({ e: hit, k: hit.a === id ? 1 : -1 });
    id = far(hit, id);
  }
  return id === v.to ? out : null;
}

// The residuals of the walls in `touched`. first: the walls before the move (openWork); moved: the walls the move
// changes (others in `touched` only help out, and change as little as can be); extra: pulls to add, per axis a Map
// cluster → mm (correction). → Map edgeId → residual
function settle(first, w, touched, moved, typed, chains, frames, extra) {
  const res = new Map(w.res);
  const inChain = new Map();
  for (const chain of chains) for (const p of chain) inChain.set(p.e.id, chain);
  for (const f of frames) {
    const { axis, line, parts } = f;
    const at = (id) => w.nodes.get(id)[axis];
    // The unknowns: one residual for a wall, one for a whole straight diagonal (shared by length).
    const vars = [];
    const varOf = new Map(); // edge id → [index, coefficient (a → b)]
    const add = (pieces) => {
      const L = pieces.reduce((s, p) => s + at(p.to) - at(p.from), 0), l = Math.abs(L), k = Math.sign(L) || 1;
      const short = Math.min(...pieces.map((p) => Math.abs(at(p.to) - at(p.from))));
      let r0 = 0;
      for (const p of pieces) r0 += k * (p.e.a === p.from ? 1 : -1) * (w.res.get(p.e.id) || ZERO)[axis];
      const i = vars.length;
      // A wall keeps a drawn length the right way round, and the solver keeps it at least 50 mm, or half as long as
      // drawn. (A wall that does not get another length on this axis may stay as it is.)
      const same = pieces.every(({ e }) => {
        const p = first.edges.get(e.id);
        return p && p.a === e.a && p.b === e.b && Math.abs(at(e.b) - at(e.a) - first.nodes.get(p.b)[axis] + first.nodes.get(p.a)[axis]) < 1e-9;
      });
      const hi = pieces.length > 1 ? 0.98 * l : l - Math.min(1, l / 2), lo = short < 50 ? -0.98 * l : -Infinity;
      vars.push({ r0, hi: same ? Math.max(hi, r0) : hi, lo: same ? Math.min(lo, r0) : lo, w: pieces.some(({ e }) => moved.has(e.id)) ? 1e-4 : 1e-2 });
      for (const p of pieces) {
        const part = l > 1e-9 ? (at(p.to) - at(p.from)) / L : 0;
        varOf.set(p.e.id, [i, (p.e.a === p.from ? 1 : -1) * k * (pieces.length > 1 ? part : 1)]);
      }
    };
    for (const chain of chains) if (line(chain[0].from) !== line(chain[chain.length - 1].to)) add(chain);
    for (const id of touched) {
      const e = w.edges.get(id);
      if (e && !inChain.has(id) && e.orient !== f.across && line(e.a) !== line(e.b)) add([{ e, from: e.a, to: e.b }]);
    }
    if (!vars.length) continue;
    // The drawn length along a typed side stays, or changes as its number does (v.k): the scale is value / drawn length.
    const sums = [];
    for (const v of typed) {
      if (v.orient !== f.along) continue;
      const path = pathOf(w, v), was = path && path.some(({ e }) => varOf.has(e.id)) ? pathOf(first, v) : null;
      if (!was) continue;
      const K = Math.sign(at(v.to) - at(v.from)) || 1;
      const drawn = (g, list) => list.reduce((s, { e, k }) => s + K * k * (g.nodes.get(e.b)[axis] - g.nodes.get(e.a)[axis] - (g.res.get(e.id) || ZERO)[axis]), 0);
      const row = { c: new Map(), rhs: 0, w: 100 };
      for (const { e, k } of path) if (varOf.has(e.id)) { const [i, c] = varOf.get(e.id); bump(row.c, i, K * k * c); }
      row.rhs = drawn(w, path) - (v.k || 1) * drawn(first, was); // what the touched walls have to lack more than they do
      sums.push(row);
    }
    const asItIs = vars.every((v) => v.r0 <= v.hi && v.r0 >= v.lo)
      && sums.every((row) => Math.abs(row.rhs) < 1e-6)
      && [...varOf].every(([id, [i, c]]) => Math.abs(c * vars[i].r0 - (w.res.get(id) || ZERO)[axis]) < 1e-6)
      && !(extra && extra[axis].size);
    if (asItIs) continue;

    const rows = [];
    const lines = new Map(), clusters = new Map();
    const rowAt = (map, key, weight) => { if (!map.has(key)) { const row = { c: new Map(), rhs: 0, w: weight }; map.set(key, row); rows.push(row); } return map.get(key); };
    for (const [id, [i, c]] of varOf) {
      const e = w.edges.get(id), r = (w.res.get(id) || ZERO)[axis];
      for (const [node, s] of [[e.a, 1], [e.b, -1]]) {
        if (!f.hung(node)) { const row = rowAt(lines, line(node), 1); bump(row.c, i, s * c); row.rhs += s * r; }
        for (const [cl, part] of parts(node)) { const row = rowAt(clusters, cl, 1e4); bump(row.c, i, s * c * part); row.rhs += s * r * part; }
      }
    }
    if (extra) for (const [cl, v] of extra[axis]) if (clusters.has(cl)) clusters.get(cl).rhs += v;
    for (const row of sums) { let rhs = row.rhs; for (const [i, c] of row.c) rhs += c * vars[i].r0; rows.push({ ...row, rhs }); }
    vars.forEach((v, i) => rows.push({ c: new Map([[i, 1]]), rhs: v.r0, w: v.w }));
    const value = vars.map(() => null);
    for (let round = 0; round <= vars.length; round++) {
      const free = vars.map((_, i) => i).filter((i) => value[i] === null);
      const x = leastSquares(rows, free, value);
      const out = free.map((i, k) => ({ i, v: x[k] })).filter(({ i, v }) => v < vars[i].lo - 1e-9 || v > vars[i].hi + 1e-9);
      if (!out.length) { free.forEach((i, k) => { value[i] = x[k]; }); break; }
      for (const { i, v } of out) value[i] = v < vars[i].lo ? vars[i].lo : vars[i].hi;
    }
    for (const [id, [i, c]] of varOf) res.set(id, { ...(res.get(id) || ZERO), [axis]: c * value[i] });
  }
  return res;
}

// The unknowns `free` of weighted rows [{ c: Map index → coefficient, rhs, w }], the others as in `value`. → [x]
function leastSquares(rows, free, value) {
  const n = free.length, at = new Map(free.map((i, k) => [i, k]));
  const N = Array.from({ length: n }, () => new Float64Array(n + 1));
  for (const row of rows) {
    let rhs = row.rhs;
    const c = [];
    for (const [i, v] of row.c) if (at.has(i)) c.push([at.get(i), v]); else rhs -= v * value[i];
    for (const [p, cp] of c) {
      for (const [q, cq] of c) N[p][q] += row.w * cp * cq;
      N[p][n] += row.w * cp * rhs;
    }
  }
  for (let k = 0; k < n; k++) {
    let p = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(N[i][k]) > Math.abs(N[p][k])) p = i;
    [N[k], N[p]] = [N[p], N[k]];
    if (Math.abs(N[k][k]) < 1e-12) continue;
    for (let i = 0; i < n; i++) {
      const g = i === k ? 0 : N[i][k] / N[k][k];
      if (g) for (let j = k; j <= n; j++) N[i][j] -= g * N[k][j];
    }
  }
  return N.map((row, k) => (Math.abs(row[k]) < 1e-12 ? 0 : row[n] / row[k]));
}

// A wall the solver holds longer than drawn (a typed window or door on it, its shortest length) and the move makes
// longer or passes over: nothing holds it afterwards, so its own residual takes over what it was held with. (The pulls
// on the corners that move as one add up to nothing; what lacks there is that.) On a typed side only a little: the drawn
// length goes with the number there. w: the walls before the move, end: after it. → w.res changed
function takeOver(w, end, derived, typed, touched) {
  const held = new Set(['openingFits', 'gaps'].flatMap((list) => (derived.solve[list] || []).map((q) => q.edgeId)).filter((id) => touched.has(id)));
  if (!held.size) return;
  const onTyped = new Set(typed.flatMap((v) => (v.orient !== 'd' && pathOf(w, v)) || []).map(({ e }) => e.id));
  for (const f of framesOf(w, typed, chainsOf(w, touched))) {
    const long = (g, e) => g.nodes.get(e.b)[f.axis] - g.nodes.get(e.a)[f.axis];
    const list = [...held].map((id) => w.edges.get(id)).filter((e) => {
      if (e.orient === f.across || f.line(e.a) === f.line(e.b)) return false;
      const then = end.edges.get(e.id), was = long(w, e);
      return !then || Math.sign(was) * long(end, then) > Math.abs(was) + TIE_MM || was * long(end, then) < 0;
    });
    if (!list.length) continue;
    const rows = new Map();
    for (const e of w.edges.values()) {
      if (e.orient === f.across || f.line(e.a) === f.line(e.b)) continue;
      const i = list.indexOf(e), r = (w.res.get(e.id) || ZERO)[f.axis];
      for (const [id, s] of [[e.a, 1], [e.b, -1]]) for (const [cl, part] of f.parts(id)) {
        if (!rows.has(cl)) rows.set(cl, { c: new Map(), rhs: 0, w: 1 });
        rows.get(cl).rhs -= s * r * part;
        if (i >= 0) bump(rows.get(cl).c, i, s * part);
      }
    }
    const more = leastSquares([...rows.values()].filter((row) => row.c.size), list.map((_, i) => i), list.map(() => null));
    list.forEach((e, i) => {
      const r = w.res.get(e.id) || ZERO, q = r[f.axis] + more[i];
      if (!onTyped.has(e.id) || Math.abs(q) < Math.abs(long(w, e)) / 2) w.res.set(e.id, { ...r, [f.axis]: q });
    });
  }
}

// The pulls missing where the plan's own solve (r: a derived step with .free, corner → place) is not where the plan
// is, added to extra. A touched wall the solver still held longer than drawn there (a typed window or door on it,
// its shortest length) does not need that where the plan is: its free parts balance without it.
function correction(w, frames, r, extra, touched) {
  const out = { x: new Map(extra ? extra.x : []), y: new Map(extra ? extra.y : []) };
  const held = [];
  for (const list of ['openingFits', 'gaps']) for (const f of r.derived.solve[list] || []) if (touched.has(f.edgeId)) held.push(w.edges.get(f.edgeId));
  const sketch = new Map(r.project.edges.map((e) => [e.id, e.sketch]));
  for (const f of frames) {
    const at = (id) => (r.free.get(id) || w.nodes.get(id))[f.axis];
    const clear = new Set();
    for (const e of held) if (e && e.orient !== f.across) for (const id of [e.a, e.b]) for (const [cl] of f.parts(id)) clear.add(cl);
    for (const e of w.edges.values()) {
      if (e.orient === f.across || f.line(e.a) === f.line(e.b)) continue;
      const L = w.nodes.get(e.b)[f.axis] - w.nodes.get(e.a)[f.axis];
      const gap = L - (at(e.b) - at(e.a)); // what it lacks more here than there
      const all = L - r.derived.solve.scale * sketch.get(e.id)[f.axis === 'x' ? 'dx' : 'dy'];
      for (const [cl, part] of f.parts(e.a)) bump(out[f.axis], cl, -(clear.has(cl) ? all : gap) * part);
      for (const [cl, part] of f.parts(e.b)) bump(out[f.axis], cl, (clear.has(cl) ? all : gap) * part);
    }
  }
  return out;
}

// The walls for the preview of a drag, as they are and as the plan would leave them. With derived also their
// outlines (dims.wallOutline).
// → { from, to       the walls that move, now and then
//     was, links     the walls at their ends, now and then (longer, shorter or turned)
//     stay           the other walls
//     finish         outlines of the finish layers on the walls that move, now }
// each wall { id, kind, a, b, points (its outline; null for a 구역 나누기 선 or without derived) }; one of `was` with
// same: true has a wall on its whole line afterwards too, one of `links` had one there before. A plan that cannot be
// carried out (why 'still' / 'shape') has `to` and `links` empty.
export function movedWalls(project, plan, derived = null) {
  const ix = indexOf(project);
  const run = plan.run.edgeIds;
  const list = (edges, at, root) => {
    const items = [], byNode = new Map();
    for (const e of edges) {
      const it = { edge: e, a: at(e.a), b: at(e.b), t: derived && e.kind !== 'divider' ? wallThickness(root(e), project, derived) : 0 };
      items.push(it);
      for (const id of [e.a, e.b]) { if (!byNode.has(id)) byNode.set(id, []); byNode.get(id).push(it); }
    }
    return new Map(items.map((it) => [it.edge.id, {
      id: it.edge.id, kind: it.edge.kind, a: { x: it.a.x, y: it.a.y }, b: { x: it.b.x, y: it.b.y },
      points: it.t > 0 ? wallOutline(it, byNode) : null,
    }]));
  };
  const now = list(ix.edges.values(), (id) => ix.nodes.get(id), (e) => e);
  const from = [...run].map((id) => now.get(id));
  const finish = derived ? finishPolygons(project, derived).filter((f) => f.edgeIds.some((id) => run.has(id))).map((f) => f.points) : [];
  const out = { from, to: [], was: [], links: [], stay: [], finish };
  if (plan.why === 'still' || plan.why === 'shape') {
    for (const [id, wall] of now) if (!run.has(id)) out.stay.push(wall);
    return out;
  }
  const w = openWork(project, 1);
  for (const ev of plan.events) applyEvent(w, ev);
  placeRun(w, plan, plan.s);
  const source = new Map(w.splits.map((sp) => [sp.to, sp.from]));
  const root = (e) => { let id = e.id; while (source.has(id)) id = source.get(id); return ix.edges.get(id) || e; };
  const touched = touchedBy(w, plan);
  for (const wall of list(w.edges.values(), (id) => w.nodes.get(id), root).values()) {
    (run.has(wall.id) ? out.to : touched.has(wall.id) ? out.links : out.stay).push(wall);
  }
  for (const [id, wall] of now) if (!run.has(id) && (touched.has(id) || !w.edges.has(id))) out.was.push(wall);
  for (const wall of out.was) wall.same = onLineOf(wall, out.links.concat(out.stay));
  for (const wall of out.links) wall.same = onLineOf(wall, out.was.concat(out.stay));
  return out;
}

// Does the whole line of `wall` lie on lines of the walls in `list` (of its kind)?
function onLineOf(wall, list) {
  const dx = wall.b.x - wall.a.x, dy = wall.b.y - wall.a.y, L = Math.hypot(dx, dy);
  if (!(L > 1e-6)) return true;
  const u = { x: dx / L, y: dy / L };
  const parts = [];
  for (const o of list) {
    if (o.kind !== wall.kind) continue;
    const at = [o.a, o.b].map((p) => ({ s: (p.x - wall.a.x) * u.x + (p.y - wall.a.y) * u.y, t: (p.y - wall.a.y) * u.x - (p.x - wall.a.x) * u.y }));
    if (Math.abs(at[0].t) < 0.5 && Math.abs(at[1].t) < 0.5) parts.push([Math.min(at[0].s, at[1].s), Math.max(at[0].s, at[1].s)]);
  }
  parts.sort((p, q) => p[0] - q[0]);
  let end = 0;
  for (const [lo, hi] of parts) { if (lo > end + 0.5) break; end = Math.max(end, hi); }
  return end >= L - 0.5;
}

// The steps of a move: straight to the drop, or in small steps over the corners and Ts on the way.
// → [{ s, events }]
function stagesOf(plan) {
  const groups = [];
  for (const ev of plan.events) {
    const g = groups[groups.length - 1];
    if (g && ev.s - g.hi <= 2 * EVENT_MM) { g.hi = ev.s; g.events.push(ev); } else groups.push({ lo: ev.s, hi: ev.s, events: [ev] });
  }
  const out = [];
  let s = 0;
  for (const g of groups) {
    if (g.lo - EVENT_MM > s + 1e-6) out.push({ s: g.lo - EVENT_MM, events: [] });
    s = Math.min(plan.s, g.hi + EVENT_MM);
    out.push({ s, events: g.events });
  }
  if (plan.s > s + 1e-6) out.push({ s: plan.s, events: [] });
  return out;
}

// ---- may it? -----------------------------------------------------------------------------------------

// The typed values by their two end corners. → [{ m, from, to, orient, roomA, roomB, first, last }] (a span: the rooms
// of its first and last part; first / last: { sides, i, roomId }, as solver.innerLengthBetween takes them)
function typedEnds(project, derived) {
  const rooms = new Map((derived.rooms || []).map((dr) => [dr.roomId, dr]));
  const spans = new Map((derived.spans || []).map((sp) => [sp.measureId, sp]));
  const out = [];
  for (const m of project.measures || []) {
    if (!m || !(isNum(m.value) && m.value > 0)) continue;
    const sp = spans.get(m.id);
    if (sp) {
      const [first, last] = [sp.parts[0], sp.parts[sp.parts.length - 1]].map((p) => ({ sides: rooms.get(p.roomId).sides, i: p.sideIndex, roomId: p.roomId }));
      out.push({ m, from: sp.from, to: sp.to, orient: sp.orient, roomA: first.roomId, roomB: last.roomId, first, last });
      continue;
    }
    const dr = rooms.get(m.room);
    const i = dr ? dr.sides.findIndex((sd) => sd.key === measureSideKey(m)) : -1;
    if (i < 0) continue;
    const side = dr.sides[i], end = { sides: dr.sides, i, roomId: m.room };
    out.push({ m, from: side.from, to: side.to, orient: side.orient, roomA: m.room, roomB: m.room, first: end, last: end });
  }
  return out;
}

// What the move does to the typed values when the run has gone s: the inner lengths with its corners there, all walls
// as thick as now. Only the values with a side or a neighbour side at a corner that goes.
// → [{ v (typedEnds), by (mm longer), long (mm longer between the middle lines), changes (its number does: its side gets
//      longer or shorter, or its joint at a diagonal changes by more than JOINT_MM), now (its number then, whole mm), then }]
function numbersAt(project, derived, plan, s) {
  const ix = indexOf(project), to = new Map();
  for (const t of plan.tracks) if (!t.corner) to.set(t.id, placeAt(t, s));
  const then = { get: (id) => to.get(id) || ix.nodes.get(id) };
  const { thickness, finish } = derived.solve;
  const out = [];
  for (const v of typedEnds(project, derived)) {
    const { first, last } = v, n = first.sides.length, m = last.sides.length;
    if (![v.from, v.to, first.sides[(first.i - 1 + n) % n].from, last.sides[(last.i + 1) % m].to].some((id) => to.has(id))) continue;
    const by = innerLengthBetween(first, last, ix.edges, then, thickness, finish) - innerLengthBetween(first, last, ix.edges, ix.nodes, thickness, finish);
    if (!isNum(by)) continue;
    const long = centreOf(v, then) - centreOf(v, ix.nodes);
    const changes = Math.abs(long) > TIE_MM || Math.abs(by) > JOINT_MM;
    out.push({ v, by, long, changes, now: changes ? Math.round(v.m.value + by) : v.m.value, then });
  }
  return out;
}

// How the drawn length along each typed side of `ends` (numbersAt) has to change: as the side itself, so that its walls
// pull as they did; but the median of value / drawn length is the scale of the plan (solver.scaleRatios), so a value
// in the middle keeps its ratio, and none crosses the middle. → Map measure id → factor
function drawnFactors(project, derived, ends, scale) {
  const ix = indexOf(project), priors = thicknessPriors(project, derived.rooms);
  const spans = new Map((derived.spans || []).map((sp) => [sp.measureId, sp.parts.map((p) => ({ roomId: p.roomId, i: p.sideIndex }))]));
  const ratios = scaleRatios(project, derived.rooms, priors, spans);
  const order = [...ratios.values()].sort((p, q) => p - q), lo = order[(order.length - 1) >> 1], hi = order[order.length >> 1];
  const out = new Map();
  for (const { v, long, now, then } of ends) {
    const ratio = ratios.get(v.m.id);
    if (!ratio) continue;
    const centre = (value, at) => value - (innerLengthBetween(v.first, v.last, ix.edges, at, priors, null) - centreOf(v, at));
    const drawn = centre(v.m.value, ix.nodes) / ratio, is = centre(now, then), as = is / (drawn + long / scale);
    const want = ratio === lo || ratio === hi ? ratio : ratio > hi ? Math.max(as, hi) : Math.min(as, lo);
    const k = is / want / drawn;
    if (k > 0 && isFinite(k)) out.set(v.m.id, k);
  }
  return out;
}
// The length of a typed side between the middle lines, its corners at `at`.
function centreOf(v, at) {
  const A = at.get(v.from), B = at.get(v.to);
  return v.orient === 'h' ? Math.abs(B.x - A.x) : v.orient === 'v' ? Math.abs(B.y - A.y) : Math.hypot(B.x - A.x, B.y - A.y);
}

// The rooms on the two sides of wall edgeId. → Set of room ids
function roomsBeside(derived, edgeId) {
  const pair = derived.edgeFaces && derived.edgeFaces.get(edgeId);
  const byFace = new Map((derived.rooms || []).map((dr) => [dr.faceIndex, dr.roomId]));
  return new Set((pair || []).filter((i) => i != null).map((i) => byFace.get(i)).filter((id) => id != null));
}

// The typed values of the sides that end at a corner a diagonal of the run leaves, in the rooms beside it: those rooms have
// other corners there afterwards. → Set of measure ids
function leavesTyped(project, derived, plan) {
  const ix = indexOf(project);
  const corners = []; // { node, rooms }
  for (const t of plan.tracks) {
    if (t.corner) {
      const R = t.events.find((ev) => ev.type === 'leave').run;
      corners.push({ node: t.corner, rooms: roomsBeside(derived, R) });
    }
    for (const ev of t.events) {
      if (ev.type !== 'turn' || ev.s >= plan.s) continue;
      const own = [...plan.run.edgeIds].find((id) => { const e = ix.edges.get(id); return e.a === (t.corner || t.id) || e.b === (t.corner || t.id); });
      if (own) corners.push({ node: ev.over, rooms: roomsBeside(derived, own) });
    }
  }
  if (!corners.length) return new Set();
  return new Set(typedEnds(project, derived).filter((v) => corners.some((c) => (v.from === c.node && c.rooms.has(v.roomA)) || (v.to === c.node && c.rooms.has(v.roomB)))).map((v) => v.m.id));
}

// Does the dropped run cross or cover another wall, or turn a wall of its own round? clashes(nodeMap, edges,
// thick) is the drawing checks' rule (model.js wallClashes). → bool
function lands(project, derived, plan, w, touched, clashes) {
  const ix = indexOf(project);
  // The run keeps its corners in their order.
  for (const id of plan.run.edgeIds) {
    const e0 = ix.edges.get(id), e = w.edges.get(id);
    if (!e) return false;
    const A0 = ix.nodes.get(e0.a), B0 = ix.nodes.get(e0.b), A = w.nodes.get(e.a), B = w.nodes.get(e.b);
    if (!(((B0.x - A0.x) * (B.x - A.x) + (B0.y - A0.y) * (B.y - A.y)) > 0)) return false;
  }
  const doc = { nodes: [...w.nodes.values()], edges: [...w.edges.values()] };
  if (findPlanarityProblem(doc, { onlyEdges: touched })) return false;
  // Wall bodies lying over each other that did not before.
  const thickness = (derived.solve && derived.solve.thickness) || new Map();
  const sourceOf = new Map(w.splits.map((sp) => [sp.to, sp.from]));
  const root = (id) => { let k = id; for (let i = 0; i < 100 && sourceOf.has(k); i++) k = sourceOf.get(k); return k; };
  const thick = (e) => thickness.get(root(e.id)) || 0;
  const was = clashes(ix.nodes, project.edges, thick);
  for (const ids of clashes(w.nodes, doc.edges, thick).values()) {
    if (!touched.has(ids[0]) && !touched.has(ids[1])) continue;
    if (!was.has([root(ids[0]), root(ids[1])].sort().join('|'))) return false;
  }
  return true;
}

// Once a value gives the plan its scale, the solver keeps a wall long enough for a window or door of typed width
// (solver.js, 'opening' rows): a wall made shorter than that would not stay. before / after: { project, derived }.
// asListed (a move that changes numbers; they hold a wall that is just as long as its window or door): only what the
// check list would call wider than its wall afterwards and not before (checks-full.js openingWide), or what the solver
// does keep longer afterwards.
function opensFit(before, after, asListed = false) {
  if (!(before.project.measures || []).some((m) => m && isNum(m.value) && m.value > 0)) return true;
  const over = (st, o) => {
    const f = edgeFrame(st.project, st.derived, o.edge);
    return f ? (f.run ? f.run.hi - f.run.lo : f.hi - f.lo) - o.width : 0;
  };
  const was = new Map((before.project.openings || []).map((o) => [o.id, o]));
  const kept = new Set((after.derived.solve.openingFits || []).map((q) => q.openingId));
  for (const o of after.project.openings || []) {
    if (!(isNum(o.width) && o.width > 0) || !was.has(o.id)) continue;
    const now = over(after, o), then = over(before, was.get(o.id));
    if (asListed && now < -OPENING_TOL && then >= -OPENING_TOL) return false;
    if ((asListed ? kept.has(o.id) && now < 2 * OPENING_JAMB_MM - JOINT_MM : now < 2 * OPENING_JAMB_MM - 0.5) && now < then - 0.5) return false;
  }
  return true;
}

// The faces and rooms of a step. sameGraph (no event was applied): the faces of the state before, on the new
// corners. Else the faces found there; each is the room that every wall with its old id has on that side.
// → { faces, faceRoom } | null (a room would come, go or turn inside out)
function facesAfter(prev, doc, sameGraph) {
  const { derived, project } = prev;
  const roomOf = new Map((derived.rooms || []).map((dr) => [dr.faceIndex, dr.roomId]));
  const P = new Map(doc.nodes.map((n) => [n.id, n]));
  if (sameGraph) {
    if (signature(findFaces(project)) !== signature(findFaces(doc))) return null;
    const faces = (derived.faces || []).map((f) => ({ nodeIds: f.nodeIds, edgeIds: f.edgeIds, points: f.nodeIds.map((id) => ({ x: P.get(id).x, y: P.get(id).y })), area: f.area }));
    return { faces, faceRoom: faces.map((_, i) => roomOf.get(i)) };
  }
  const faces = findFaces(doc);
  const now = edgeFaces(doc, faces);
  const faceRoom = new Array(faces.length).fill(undefined);
  for (const e of doc.edges) {
    const was = derived.edgeFaces.get(e.id);
    if (!was) continue;
    const at = now.get(e.id);
    for (const k of [0, 1]) {
      const room = was[k] == null ? null : roomOf.get(was[k]);
      if (at[k] == null) { if (room !== null) return null; continue; }
      if (room == null) return null;
      if (faceRoom[at[k]] !== undefined && faceRoom[at[k]] !== room) return null;
      faceRoom[at[k]] = room;
    }
  }
  if (faceRoom.some((r) => r === undefined) || new Set(faceRoom).size !== faceRoom.length) return null;
  if (faceRoom.length !== (project.rooms || []).length) return null;
  return { faces, faceRoom };
}

// The faces as corner cycles, whatever corner each was found from.
function signature(faces) {
  return faces.map((f) => {
    const ids = f.nodeIds;
    let best = null;
    for (let k = 0; k < ids.length; k++) {
      const s = ids.slice(k).concat(ids.slice(0, k)).join(',');
      if (best === null || s < best) best = s;
    }
    return best || '';
  }).sort().join('|');
}

// A side marked 확인필요 without a value is kept by its two corners: when a diagonal leaves one of them, the
// sides of its rooms that go to the new corner take their marks along (a side with a value: _wallOff). → measures
function renameCorners(measures, derived, plan, events) {
  let out = measures;
  const track = new Map(plan.tracks.map((t) => [t.id, t]));
  for (const ev of events) {
    if (ev.type !== 'leave') continue;
    const t = track.get(ev.as);
    if (!t) continue;
    const beside = roomsBeside(derived, ev.run);
    const rooms = new Map((derived.rooms || []).map((dr) => [dr.roomId, dr]));
    out = out.map((m) => {
      if (!m || !beside.has(m.room) || (m.from !== ev.node && m.to !== ev.node)) return m;
      const dr = rooms.get(m.room);
      const side = dr && dr.sides.find((sd) => sd.key === measureSideKey(m));
      if (!side || !(side.edgeIds.includes(ev.edge) || side.edgeIds.includes(ev.run))) return m;
      return { ...m, from: m.from === ev.node ? ev.as : m.from, to: m.to === ev.node ? ev.as : m.to };
    });
  }
  return out;
}

// ---- store command -----------------------------------------------------------------------------------

// The measures with other numbers (Map id → value); the others as they are in `typed` (before the move). A number
// typed as a sum becomes one number; 확인필요 and the rest stay on it.
function withNumbers(measures, typed, numbers) {
  const was = new Map((typed || []).map((m) => [m.id, m]));
  return (measures || []).map((m) => {
    if (numbers.has(m.id)) return { ...m, value: numbers.get(m.id), parts: [numbers.get(m.id)] };
    const o = was.get(m.id);
    return o && o.value !== m.value ? { ...m, value: o.value, parts: o.parts } : m;
  });
}

// helpers (model.js): { clashes: wallClashes, withSplits }
export function installWallMove(DocStore, helpers) {
  const P = DocStore.prototype;

  P.wallMovePreview = function wallMovePreview(edgeId, dx, dy) {
    const plan = planWallMove(this.project, edgeId, dx, dy, this.derived);
    return plan ? movedWalls(this.project, plan, this.derived) : null;
  };

  P.moveWall = function moveWall(edgeId, dx, dy) {
    this.lastWallMove = null;
    const before = this._state;
    const refuse = (why, more) => { this.lastWallMove = { why, ...more }; return false; };
    const plan = planWallMove(before.project, edgeId, dx, dy, before.derived);
    if (!plan) return false;
    if (plan.why) return refuse(plan.why);
    const left = leavesTyped(before.project, before.derived, plan);

    // The typed values that change with it. (A number under 1 mm: the room is gone there.)
    let ends = numbersAt(before.project, before.derived, plan, plan.s);
    if (ends.some((q) => !(q.now >= 1))) return refuse('overlap');
    let r = left.size ? this._wallOff(before, plan, left, helpers) : this._wallAt(before, plan, ends, helpers);
    const beside = (q) => q.loose + q.went;
    const take = (list) => {
      const q = this._wallAt(before, plan, list, helpers);
      const better = !q.why && beside(q) < beside(r);
      if (better) { r = q; ends = list; }
      return better;
    };
    // A diagonal turned at a side whose number stays, and other typed values fix those corners: the drawing cannot follow
    // it (or only by moving other corners as far). Then the number changes, also for less than JOINT_MM.
    if (!r.why && !left.size && (r.loose > LOOSE_MM || r.went > JOINT_MM) && ends.some((q) => !q.changes && Math.abs(q.by) > 0.5)) {
      take(ends.map((q) => (q.changes ? q : { ...q, changes: true, now: Math.round(q.v.m.value + q.by) })));
    }
    // Typed values that contradict each other a little share that out anew where a diagonal turned: the numbers that change
    // are read off the drawing again.
    for (let round = 0; round < 3 && !r.why && !left.size && beside(r) > LOOSE_MM; round++) {
      const list = ends.map((q) => (q.changes ? { ...q, now: q.now + Math.round(r.further.get(q.v.m.id) || 0) } : q));
      if (list.every((q, i) => q.now === ends[i].now) || !take(list)) break;
    }
    if (!r.why && r.went > WENT_MM) r = { why: 'solve', off: r.went };
    if (r.why) return refuse(r.why, r.off ? { off: r.off } : null);
    this._commitState('moveWall', { project: r.project, derived: r.derived }, { dropped: r.dropped, detached: r.detached, detail: { edgeId } });
    const now = new Map((r.project.measures || []).map((m) => [m.id, m.value]));
    const values = (before.project.measures || []).filter((m) => now.has(m.id) && now.get(m.id) !== m.value).map((m) => ({ id: m.id, was: m.value, now: now.get(m.id) }));
    this.lastWallMove = { why: null, off: r.off, values };
    return true;
  };

  // A diagonal that leaves corners where typed sides end (left: the ids of their values): first as without those numbers
  // (their sides are kept like marks, renameCorners), then each gets the number its side has now, and the corners follow the
  // whole numbers (by less than 1 mm). Where another corner would go by more than 2 × JOINT_MM (values that contradict each
  // other), it is refused as before, 'corner'. → as _wallAt
  P._wallOff = function _wallOff(before, plan, left, helpers) {
    const { project, derived } = before, was = new Map((project.measures || []).map((m) => [m.id, m]));
    const change = (list, as) => list.map((m) => (left.has(m.id) ? { ...m, ...as(m.id) } : m));
    const bare = { ...before, project: { ...project, measures: change(project.measures, () => ({ value: null, parts: [], check: true })) } };
    const r = this._wallAt(bare, plan, numbersAt(bare.project, derived, plan, plan.s), helpers, true);
    if (r.why) return r;
    const lengths = (st) => {
      const ix = indexOf(st.project), { thickness, finish } = st.derived.solve;
      return new Map(typedEnds({ ...st.project, measures: change(st.project.measures, () => ({ value: 1 })) }, st.derived)
        .map((v) => [v.m.id, innerLengthBetween(v.first, v.last, ix.edges, ix.nodes, thickness, finish)]));
    };
    const from = lengths(before), to = lengths(r);
    const numbers = new Map([...left].map((id) => [id, Math.round(was.get(id).value + to.get(id) - from.get(id))]));
    if ([...numbers.values()].some((v) => !(v >= 1))) return { why: 'corner' };
    const measures = change(r.project.measures, (id) => ({ value: numbers.get(id), parts: numbers.get(id) === was.get(id).value ? was.get(id).parts : [numbers.get(id)], check: was.get(id).check }));
    // Where the drawing does not agree with the numbers (a room that was not drawn in proportion), it is drawn anew, each wall
    // as long as it is now: without these numbers nothing held it, and with them the scale is another.
    const at = new Map(r.project.nodes.map((n) => [n.id, n])), scale = derived.solve.scale > 0 ? derived.solve.scale : 1;
    const redrawn = r.project.edges.map((e) => ({ ...e, sketch: { dx: (at.get(e.b).x - at.get(e.a).x) / scale, dy: (at.get(e.b).y - at.get(e.a).y) / scale } }));
    let best = null;
    for (const edges of [r.project.edges, redrawn]) {
      let next = null, nodes = r.project.nodes;
      for (let round = 0; round < 3 * ROUNDS && !(next && next.off <= FINE_MM); round++) {
        const doc = { ...r.project, nodes, edges, measures }, given = facesAfter(r, doc, true), q = given ? this._deriveSlide(doc, r, given) : null;
        if (!q || q.project.measures.length !== project.measures.length) { next = null; break; }
        next = { ...q, off: solveOff(q) };
        nodes = solvedPlace(next, plan);
      }
      if (!next || next.off > SOLVE_MM) continue;
      const went = r.went + Math.max(0, ...next.project.nodes.map((n) => Math.hypot(n.x - at.get(n.id).x, n.y - at.get(n.id).y)));
      if (!best || went < best.went) best = { ...next, went };
      if (best.went <= 1) break;
    }
    if (!best || best.went > 2 * JOINT_MM) return { why: 'corner', off: best ? best.went : r.off };
    return opensFit(before, best, true) ? { ...best, loose: 0, further: new Map() } : { why: 'opening' };
  };

  // The plan with the run where `plan` puts it and the typed values of `ends` (numbersAt) as they are then. Nothing is
  // committed. → { project, derived, dropped, detached, off (mm the plan's own solve is beside its corners),
  //   further (measure id → mm its drawn length is longer than its number, more than before), loose (the most of those),
  //   went (mm a corner is beside the plan) } | { why, off? }. asListed: how windows and doors are judged (opensFit)
  P._wallAt = function _wallAt(before, plan, ends, helpers, asListed = ends.some((q) => q.changes)) {
    const values = before.project.measures || [];
    const renumbers = ends.some((q) => q.changes);
    const sol = before.derived.solve || {};
    const scale = sol.scale > 0 ? sol.scale : before.project.sketchScale > 0 ? before.project.sketchScale : 1;
    // Where it ends, before anything is worked out.
    const end = openWork(before.project, scale);
    for (const ev of plan.events) applyEvent(end, ev);
    placeRun(end, plan, plan.s);
    if (!lands(before.project, before.derived, plan, end, touchedBy(end, plan), helpers.clashes)) return { why: 'overlap' };

    const w = openWork(before.project, scale);
    if (renumbers) takeOver(w, end, before.derived, typedEnds(before.project, before.derived), touchedBy(w, plan));
    let state = before;
    const stages = stagesOf(plan);
    for (let i = 0; i < stages.length; i++) {
      const { s, events } = stages[i];
      const last = i === stages.length - 1;
      w.splits = []; w.removed = [];
      for (const ev of events) applyEvent(w, ev);
      placeRun(w, plan, s);
      const numbers = new Map((last ? ends : numbersAt(before.project, before.derived, plan, s)).filter((q) => q.now !== q.v.m.value).map((q) => [q.v.m.id, q.now]));
      const step = (walls) => {
        let doc = { ...state.project, nodes: walls.nodes, edges: walls.edges };
        if (renumbers) doc.measures = withNumbers(doc.measures, values, numbers);
        if (events.length) {
          doc.measures = renameCorners(doc.measures || [], state.derived, plan, events);
          doc = helpers.withSplits(carryMerged(state.project, doc, w.removed), w.splits, null);
        }
        const given = facesAfter(state, doc, !events.length);
        const r = given ? this._deriveSlide(doc, state, given) : null;
        return r ? { ...r, edges: walls.edges, off: solveOff(r) } : null;
      };
      const touched = touchedBy(w, plan);
      if (!last) {
        state = step(wallsOf(w, touched, w.res));
        if (!state) return { why: 'overlap' };
        continue;
      }
      const grows = renumbers ? drawnFactors(before.project, before.derived, ends, scale) : new Map();
      const typed = typedEnds(before.project, before.derived).map((v) => ({ ...v, k: grows.get(v.m.id) || 1 }));
      const first = openWork(before.project, scale);
      const all = new Set(w.edges.keys());
      // How much further (or less) a typed value is from its drawn length than before.
      const was = sol.measureResiduals || new Map();
      const further = (r) => new Map([...(r.derived.solve.measureResiduals || [])].filter(([id]) => was.has(id)).map(([id, q]) => [id, q - was.get(id)]));
      const loose = (r) => Math.max(0, ...[...further(r).values()].map(Math.abs));
      let next = null, base = null;
      // First the walls the move changes, then, if that is not enough, the others with them.
      for (const set of [touched, all]) {
        const chains = chainsOf(w, set);
        const drawn = new Set(set);
        for (const chain of chains) for (const p of chain) drawn.add(p.e.id);
        const frames = framesOf(w, typed, chains);
        let extra = null, best = null;
        for (let round = 0; round < ROUNDS; round++) {
          const r = step(wallsOf(w, drawn, settle(first, w, drawn, touched, typed, chains, frames, extra)));
          if (!r) return { why: 'overlap' };
          if (!next && !best && !asListed && !opensFit(before, r)) return { why: 'opening' };
          const better = !best || r.off < best.off;
          if (better) best = r;
          if (r.off <= FINE_MM || !better) break;
          extra = correction(w, frames, r, extra, touched);
        }
        if (!next || best.off < next.off - (renumbers ? SOLVE_MM : 0)) next = best;
        if ((loose(next) > SOLVE_MM && !renumbers) || next.off <= SOLVE_MM) break;
        if (base === null) base = solveOff(this._deriveSlide(before.project, before, facesAfter(before, before.project, true)));
        if (next.off <= base + SOLVE_MM) break;
      }
      if (asListed && !opensFit(before, next, true)) return { why: 'opening' };
      const there = next.project.nodes;
      if (loose(next) > (renumbers ? FINE_MM : SOLVE_MM)) {
        // A typed value does not hold with every corner where the plan puts it (whole numbers, or a joint at a diagonal
        // that turned): the corners go where the solve has them, so that nothing is left over for the next move.
        for (let round = 0; round < 3 * ROUNDS && next.off > FINE_MM; round++) {
          next = step({ nodes: solvedPlace(next, plan), edges: next.edges });
          if (!next) return { why: 'overlap' };
        }
      }
      if (next.off > SOLVE_MM && next.off > base + SOLVE_MM) return { why: opensFit(before, next) ? 'solve' : 'opening', off: next.off };
      const at = new Map(there.map((n) => [n.id, n]));
      const went = Math.max(0, ...next.project.nodes.map((n) => Math.hypot(n.x - at.get(n.id).x, n.y - at.get(n.id).y)));
      state = { ...next, loose: loose(next), further: further(next), went };
    }
    return state;
  };
}

// The corners as the plan's own solve has them (r: a derived step with .free), without the solve's common shift: most
// corners that are not of the run stay where they are. → nodes
function solvedPlace(r, plan) {
  const run = new Set(plan.tracks.map((t) => t.id)), by = [];
  for (const n of r.project.nodes) { const q = r.free.get(n.id); if (q && !run.has(n.id)) by.push({ x: q.x - n.x, y: q.y - n.y }); }
  const mid = (axis) => { const l = by.map((d) => d[axis]).sort((p, q) => p - q); return l.length ? l[l.length >> 1] : 0; };
  const dx = mid('x'), dy = mid('y');
  return r.project.nodes.map((n) => { const q = r.free.get(n.id); return q ? { ...n, x: q.x - dx, y: q.y - dy } : { ...n }; });
}

// How far the plan's own solve is from the corners it keeps (mm; a common shift does not count).
function solveOff(r) {
  let dx = 0, dy = 0, k = 0;
  const list = [];
  for (const n of r.project.nodes) {
    const q = r.free && r.free.get(n.id);
    if (!q) continue;
    dx += q.x - n.x; dy += q.y - n.y; k++;
    list.push([n, q]);
  }
  if (!k) return 0;
  dx /= k; dy /= k;
  let worst = 0;
  for (const [n, q] of list) worst = Math.max(worst, Math.abs(q.x - n.x - dx), Math.abs(q.y - n.y - dy));
  return worst;
}

export const WALL_MOVE = Object.freeze({ EVENT_MM, GAP_MM, SOLVE_MM });
