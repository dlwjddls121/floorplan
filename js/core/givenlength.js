// The length that the values typed in a room already give to a side without one, for the length panel's
// [3858 넣기] button (ui/panel.js; dev/DESIGN.md §7.32): the value of the side across the room, or in an
// L-shaped room the sum or difference of the values that lead from one end of the side to the other.
//
// The button stores the number as if the surveyor had measured it, so only what was typed counts. A typed
// value of an h / v side is the distance between the inner faces of the walls at its two ends; a side has a
// given length when such distances join its own two end faces. Nothing assumed is ever part of it: not the
// thickness of a wall (the two ends are faces of wall lines, never the two sides of one wall), not a value
// the app computed (a part of a measured side, derived.computedMeasures), not the drawing.
import { measureSideKey } from './rooms.js';
import { innerLengthOf, thicknessPriors } from './solver.js';

// The plan has to show the given length too: as close as a value's own drawn length may miss it without a
// word (model.js RESIDUAL_TOLERANCE_MM). The solver bends the assumed thicknesses a little to fit the sketch.
const DRAWN_MM = 5;

// Values the app asks to check again say nothing about another side. A value marked 확인필요 neither.
const DOUBT = new Set(['outlier', 'outlierPair', 'residual', 'twoSide', 'loop', 'absorbed']);

function doubtedMeasures(derived) {
  const out = new Set();
  for (const w of derived.warnings || []) {
    if (!DOUBT.has(w.type) || w.soft) continue;
    if (w.measureId) out.add(w.measureId);
    for (const id of w.measureIds || []) out.add(id);
  }
  return out;
}

// The rooms that are one space with this one: joined by 구역 나누기 선, which are no walls (as the 'unmeasured'
// warnings take them, model.js computeWarnings). → derived rooms, the room itself first
function spaceOf(project, rooms, own) {
  const dividers = new Set(project.edges.filter((e) => e.kind === 'divider').map((e) => e.id));
  const borders = (dr) => dr.sides.flatMap((s) => s.edgeIds).filter((id) => dividers.has(id));
  const space = [own];
  for (let k = 0; k < space.length; k++) {
    const mine = new Set(borders(space[k]));
    if (!mine.size) continue;
    for (const dr of rooms) {
      if (!space.includes(dr) && borders(dr).some((id) => mine.has(id))) space.push(dr);
    }
  }
  return space;
}

// → the length in mm (a whole number), or null when the typed values do not give it: the room has a diagonal
// wall, a wall thickness or a computed value would be part of it, or the values contradict each other.
export function givenLength(project, derived, roomId, sideKey) {
  const rooms = (derived && derived.rooms) || [];
  const own = rooms.find((dr) => dr.roomId === roomId);
  const index = own ? own.sides.findIndex((s) => s.key === sideKey) : -1;
  if (index < 0 || !derived.solve) return null;
  const side = own.sides[index];
  if (side.allDivider || own.sides.some((s) => s.orient === 'd')) return null;
  const axis = side.orient === 'h' ? 'x' : 'y';
  const nodes = new Map(project.nodes.map((n) => [n.id, n]));
  const edges = new Map(project.edges.map((e) => [e.id, e]));

  // The wall lines across the side's direction: nodes joined by walls (or dividers) along one line.
  const line = new Map(project.nodes.map((n) => [n.id, n.id]));
  const lineOf = (id) => { let r = id; while (line.get(r) !== r) r = line.get(r); return r; };
  for (const e of project.edges) {
    if (e.orient !== 'd' && e.orient !== side.orient) line.set(lineOf(e.a), lineOf(e.b));
  }
  // The face that side `i` of a room ends at: the line of the wall across it, the side of that line and the
  // wall's measured or assumed thickness (an outer and an inner wall in one line, assumed 150 and 100 thick,
  // are two faces). → a name | null (a diagonal)
  const priors = thicknessPriors(project, rooms);
  const faceAt = (dr, i, atEnd) => {
    const s = dr.sides[i], n = dr.sides.length;
    const across = dr.sides[(i + (atEnd ? 1 : n - 1)) % n];
    if (across.orient === 'd' || across.orient === s.orient) return null;
    const wall = edges.get(across.edgeIds[atEnd ? 0 : across.edgeIds.length - 1]);
    const depth = wall.kind === 'divider' ? 0 : Math.sign(across.inwardNormal[axis]) * (priors.get(wall.id) || 0);
    return `${lineOf(atEnd ? s.to : s.from)} ${depth}`;
  };

  // What was typed: face b lies `mm` further along the axis than face a.
  const doubted = doubtedMeasures(derived);
  const typed = new Map();
  for (const m of project.measures || []) {
    if (m.value > 0 && !m.check && !doubted.has(m.id)) typed.set(`${m.room}|${measureSideKey(m)}`, m);
  }
  const steps = [];
  const addStep = (first, last, value) => {
    const a = faceAt(first.dr, first.i, false), b = faceAt(last.dr, last.i, true);
    if (a && b) steps.push({ a, b, mm: first.dr.sides[first.i].dir[axis] > 0 ? value : -value });
  };
  const space = spaceOf(project, rooms, own);
  for (const dr of space) {
    dr.sides.forEach((s, i) => {
      const m = s.orient === side.orient && typed.get(`${dr.roomId}|${s.key}`);
      if (m) addStep({ dr, i }, { dr, i }, m.value);
    });
  }
  // A value measured along a whole side that 구역 나누기 선 cut into parts (derived.spans).
  for (const sp of derived.spans || []) {
    if (sp.byWall || sp.orient !== side.orient || !typed.has(`${sp.roomId}|${sp.key}`)) continue;
    const [first, last] = [sp.parts[0], sp.parts[sp.parts.length - 1]]
      .map((p) => ({ dr: space.find((dr) => dr.roomId === p.roomId), i: p.sideIndex }));
    if (first.dr && last.dr) addStep(first, last, sp.value);
  }

  // From the face at one end of the side to the face at its other end.
  const from = faceAt(own, index, false), to = faceAt(own, index, true);
  if (!from || !to) return null;
  const at = new Map([[from, 0]]);
  for (const queue = [from]; queue.length;) {
    const f = queue.shift();
    for (const { a, b, mm } of steps) {
      if (a !== f && b !== f) continue;
      const next = a === f ? b : a, pos = at.get(f) + (a === f ? mm : -mm);
      if (!at.has(next)) { at.set(next, pos); queue.push(next); }
      else if (Math.abs(at.get(next) - pos) >= 0.5) return null;
    }
  }
  if (!at.has(to)) return null;
  const length = side.dir[axis] > 0 ? at.get(to) : -at.get(to);
  const drawn = innerLengthOf(own.sides, index, roomId, edges, nodes, derived.solve.thickness, derived.solve.finish);
  return length > 0 && Number.isInteger(length) && Math.abs(drawn - length) <= DRAWN_MM ? length : null;
}
