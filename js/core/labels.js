// Label placement (stage C; plan §1-2 "실명", "창호 라벨", "설비"). Pure functions, no DOM.
//
//   placeLabels(project, derived, opts) → [label]
//     label = { key, kind: 'room' | 'opening' | 'fixture', refId, x, y (world centre), rot (degrees:
//               0, -90 = reads bottom→top, 90 = reads top→bottom), lines: [{ text, size, color, weight }],
//               lineHeight (factor of size), w, h (unrotated block size, world mm), box (world AABB) }
//
// Sizes are given in "font units" (pt on paper, CSS px on screen) and converted with opts.worldPerUnit
// (world mm per font unit). Text widths come from opts.measure(text, size, weight) → font units; the
// default is a deterministic estimate, so the print layout can be computed without a canvas.
//
// Text of openings and fixtures comes from the other stage-B packages. They are reached through
// `labelHooks`, which the integrator fills (a missing package must not break the drawing):
//   labelHooks.labelOf        = openings.js labelOf(opening) → string ('' = no label)
//   labelHooks.fixtureLabel   = fixtures.js fixtureLabel(fixture) → string
//   labelHooks.openingAnchor  = (opening, project, derived) → { point, dir, edgeId, width, isDoor, roomId?,
//                               sliding?, swing? } (optional; the default below reads common field names)
//                               sliding: a sliding door (미서기문, 3연동 도어: no swing);
//                               swing (hinged doors, as draw-openings.js draws it): { normal (unit, the
//                               side the door opens into), hinge (mm along dir from the opening's centre,
//                               −width/2 or +width/2), radius (mm), offset (mm from the wall's centre line
//                               to the hinge, toward normal) } | null. A door with neither is a hinged
//                               door of unknown swing: its swing is kept clear of on both sides.
//   labelHooks.fixtureBox     = (fixture, project, derived) → { center, w, h } (optional; default below)
//
// Placement rules:
//  - Room name (black) in the middle of the room's largest open part (roomNamePoint: the centre of the
//    largest rectangle inside the room; a strip's middle along and across it, not the engine's label point,
//    which in a strip lies at one end: user 2026-10-25, 예시 세대 A 베란다1), 'H: 2280' (blue) below it. A name
//    that does not fit the room's width shrinks down to 70 %, then wraps onto two lines ('화장실' / '2', as
//    in the 예시 세대 A drawing). A name that would cover every spot of one of its room's window / door labels
//    over their openings (openingLabelSpots) moves off them where it can: across its room's largest open
//    part, then a little along it, then smaller (nameSpotClear). On paper it may lie over a door's swing
//    (the rule for texts over lines, below); the screen keeps it off the swings (ui/render.js).
//    Places as near as each other are taken in a fixed order, so a value typed in another room never
//    moves a name to another place (checker 2026-10-25, NAME_SPOT_TIE_PAPER_MM).
//    Spaces marked 실 아님 use the smaller fixture size, no H, and turn vertical in tall narrow spaces.
//    Unnamed rooms get no label on paper.
//  - Opening labels (blue) are ATTACHED to their opening (user 2026-10-24: "바로 붙어 있어야 알아보잖아";
//    see openingLabelFit for the exact rule): every candidate spot has its near edge about 1.2 paper mm
//    beyond the face of the wall on its side (a finish layer drawn there counts as wall), on the side a
//    hinged door opens into too: there the label lies over its own door's swing (arc and open leaf), a
//    thin line (user 2026-10-31: '문 위로 겹치게 하는것도 괜찮아. 벽이랑 겹치는거만 아니면'), and after that
//    spot also 1.2 mm beyond the swing, as the 예시 세대 A drawing writes 'ABS도어 800*2000' just outside its arc
//    (there only, until then: with no room there, A1 turned wrote the 화장실1 door's label over '목문
//    700*2000'; 치수선 없이 takes it where the wall's own value holds the face, ui/render.js).
//    (Before 2026-10-24 every door tried the width of the door beyond the wall first, on whichever side
//    came first: a 미서기문 1800 label floated 1800 mm into the room.) Sides: inside a room, the larger
//    real room first, then the other side, then outside an exterior wall. On horizontal walls the label
//    is one line; on vertical walls it turns and splits into '재질종류' / 'W*H' (left half of the plan
//    reads bottom→top, right half top→bottom, like the dimension chains). Candidate positions are tried
//    in order and the first one that hits no wall, no placed label, no dimension number and no fixture
//    (the other doors' swings do not count) wins: inside over the opening (centred, then shifted by ¼ /
//    ½ of its width) at full size, then at 85 %, then beside the opening past its end, then outside an exterior wall
//    at full size and at 85 % (the 예시 세대 A drawing puts the 화장실1 window label there, between the wall
//    and the dimension chain; on a diagonal wall outside comes before past the end). In a crowded spot
//    where none of these is clear (recheck 2026-10-25, 예시 세대 A turned: the small 베란다1 jog window), the
//    print slides the label along its wall to the nearest clear attached spot, also written the other way
//    ('AL단창' / '1000*1050' on two lines beside a horizontal wall) and at 70 %, and a room name moves
//    elsewhere in its room (smaller if need be) to make room for it
//    (placeOpening crowdedSpot, makeRoomFor); where nothing is clear, those spots over a fixture's outline
//    band only (texts over lines, below; round 4) before the least overlap. Then the
//    least-overlap candidate — always one of these attached spots, never a spot further into the room.
//    The finish layers printed as wall count as wall (paper, round 4).
//    On paper, when such a fallback is written across another label, the labels are placed again with
//    the ones that fell back first, and the arrangement with fewer labels across another is kept
//    (placeOpenings; final check 2026-10-25).
//    In that fallback a wall counts like a dimension number (4×: blue text on a black wall is lost), a
//    fixture's outline little and its middle like a wall (the rule for texts over lines, below).
//    A spot that reads as ANOTHER opening's label (its centre over an opening in a parallel wall, right
//    at that wall's face, nearer to that opening than to its own: past its end, over the next door; or,
//    paper, over another door's swing nearer to that door: round 4) is taken only when there is no other
//    spot at all (checker 2026-10-24).
//    The editor's screen (opts.screen) keeps its spots from before the rules for texts over lines: on the
//    side a door opens into, beyond its swing (user 2026-11-01; ui/render.js).
//  - Fixture labels (black) at the fixture's centre (or in the part not taken by a symbol given as
//    box.avoid), turned in tall narrow fixtures, shrunk to fit (down to 70 %). A white halo only
//    where lines can cross the text (toilet / basin / bath symbols); 싱크대, 옷장 and 신발장 have a
//    plain gray fill (no diagonal, no basin since 2026-10-17), so their text needs none.
//    Plain boxes (fixtures.js isPlainBox: 싱크대, 옷장, 신발장, 보일러, 기타) have a second, inner outline
//    (user 2026-10-25; ui/draw-fixtures.js): with opts.fixtureInner { gap, line } (world mm) their
//    label keeps inside that inner line — the box shrunk by fixtureInnerTextInset on every side (the
//    line, half of it as clearance, and a quarter gap of white: 1.18 paper mm), the text shrunk
//    (down to 70 %) to fit along and across it. Where it would not fit even so, or the inner box is
//    under 2 × gap, the inner line is not drawn (fixtureInnerLineShown; the drawing uses the same rule)
//    and the label fits the outline as before.
//  - 실 아님 names sit in the middle of the space (gray fill, no diagonal; no halo).
//  - Fixtures are obstacles (2026-10-17, plan §1-2): a room name (with its H) that would sit on a
//    fixture, column or stair moves to the nearest free spot inside the room (findFreeSpot); window /
//    door labels take a spot clear of the fixtures first (columns: never); a fixture label keeps
//    to the part of its box not covered by another fixture. Columns are solid black: no text on them.
//    Lights (조명, core/lights.js, user 2026-12-18) are obstacles the same way, by their symbol's box at its
//    printed size (labelFixtureBoxes): a room name on one moves aside, the other labels keep off it where they can,
//    a fixture label keeps to the part of its box no light covers; its whole symbol is a middle (fixtureCore).
//  - Texts over lines on paper (user 2026-10-31, the same rule as 치수선 없이 in ui/render.js): a name
//    (with its H) and a window / door label may lie over thin lines — a door's swing (arc and open leaf)
//    and a fixture's outline — but never over a thick wall, another text, or a fixture's middle
//    (fixtureCore: its box FIXTURE_CORE_INSET_MM paper mm in from the outline, where a number reads as
//    the fixture's size). Swings are no obstacle; a spot clear of the whole fixture is still taken first,
//    and where none is clear the outline costs little, the middle and the fixture's own label (placed
//    last, but known in advance) as much as a wall or a text.
//  - Manual offsets (moved by hand, plan §2-7): project.labelOffsets[key] = { dx, dy } in PAPER mm (key
//    'room:<id>', 'opening:<id>', 'fixture:<id>'); converted with opts.worldPerPaperMM (= the print
//    scale; the screen uses the same automatic print scale, so screen and paper agree). A moved label
//    sits at its BASE point + the offset, without any avoidance: base = the room's label point, the
//    opening's centre on its wall line, the fixture's centre. (Before 2026-10-17 an opening / fixture
//    offset was added to the automatic spot; no UI wrote such offsets then.)
//    labelBase(project, derived, key) gives that base; installLabelCommands adds the store commands.
//    When values reshape the plan, followMovedLabels (registered by ui/wiring.js as a derive hook)
//    re-writes the offsets so that each moved text keeps its place on the plan (review 예시 세대 A #22).
//  - Diagonal walls (request 2026-10-19): a room with a diagonal side (a triangle, a cut corner, a bay)
//    puts its name block where the whole block lies inside the room, clear of the walls by half the
//    thickest wall + about 1 paper mm (the label point of a triangle is near its middle, but a block
//    as wide as the room there pokes through the slanted wall): nearest to the label point, then 85 %,
//    70 %, then wrapped onto two lines. It also keeps clear of opts.nameObstacles (paper: the
//    dimensions of diagonal sides written inside the rooms). Window / door labels count the diagonal
//    walls by their real outline (polygonBoxArea). A window / door label ON a diagonal wall (user 2026-11-08)
//    is written along that wall, as the number of the diagonal side (read left to right: dims.js
//    uprightAngle), right beside it, on two lines along the wall where one is too long for a free spot.
//    Such a label's rot is neither 0 nor a quarter turn; besides its upright bounding box (box) it carries
//    its turned rectangle (shape: [corners], parts: small upright boxes along it), and whatever hits or weighs
//    it goes by those (a bounding box at 45° covers far more than the text).
//  - opts.withCandidates (screen): every opening / fixture label also carries `cands`, its candidate
//    spots in order of preference, so the screen can pick the first one clear of the other texts
//    (ui/render.js; level of detail). opts.extraDepth (world mm, a number or a list) adds window / door
//    spots that much further from the wall (beyond the per-side values the editor shows in the rooms):
//    over the opening only, inside a room only, after every attached spot, flagged attached: false and
//    stack: { n, face, near } (ui/render.js takes one only where a value of that wall was really written
//    between it and the wall; the least-overlap fallback never takes them). Each candidate carries
//    `attached`; one that reads as another opening's label (see above) comes last, flagged misleading.
//    The label carries dir (its wall's direction) next to base (its opening's centre).

import { pointInPolygon, polygonCentroid } from './geom.js';
import { wallPolygons, finishPolygons, planOuterBounds, wallThickness, boxOf, polygonBoxArea, innerCorners, finishBeside, uprightAngle, rotatedRect, rotatedRectParts } from './dims.js';
import { hasGrayFill, normalizeFixture, fixtureBounds, isColumn, isStair, isPlainBox } from './fixtures.js';
import { lightObstacles, LIGHT_STYLE } from './lights.js';

export const labelHooks = { labelOf: null, fixtureLabel: null, openingAnchor: null, fixtureBox: null };

export const LABEL_COLORS = { name: '#000000', height: '#0070C0', opening: '#0070C0', fixture: '#000000' };
const LINE_HEIGHT = 1.2;
const MIN_NAME_SCALE = 0.7;

// ---- fixture text in its box ---------------------------------------------------------------------

// How a fixture label fits a box w × h (any one unit: world mm, canvas px): tw = the text's width and
// em = its font size, both at full size. Turned (rot -90, reads bottom→top) in a tall narrow box when
// it does not fit across; shrunk to fit along it, down to MIN_NAME_SCALE. inner: the box is the inside
// of a plain box's inner line — the letters must also fit across it (shrunk for that too), and `fits`
// says whether the text at k lies inside. → { rot, k, fits }
export function fixtureTextFit(tw, em, w, h, inner = false) {
  let rot = 0, avail = w, cross = h;
  if (tw > w * 0.95 && h > w) { rot = -90; avail = h; cross = w; }
  let k = tw > avail * 0.95 ? Math.max(MIN_NAME_SCALE, (avail * 0.95) / tw) : 1;
  if (!inner) return { rot, k, fits: tw * k <= avail * 0.95 + 1e-9 };
  if (em > 0 && em * k > cross * 0.95) k = Math.max(MIN_NAME_SCALE, Math.min(k, (cross * 0.95) / em));
  const fits = w > 0 && h > 0 && tw * k <= avail * 0.95 + 1e-9 && em * k <= cross * 0.95 + 1e-9;
  return { rot, k, fits };
}

// How far inside a plain box's outline its label keeps when the inner line (gap inside the outline,
// `line` wide) is drawn: past the inner line by half its width plus another half (clearance) and a
// quarter gap of white, so the letters never touch it (paper: 0.8 + 0.18 + 0.2 = 1.18 mm).
export function fixtureInnerTextInset(gap, line) {
  return gap * 1.25 + Math.max(0, line || 0);
}

// Is the inner outline of a plain box drawn (user 2026-10-25: "다른것까지 한줄 더 그어줘")? Box w × h,
// the inner line `gap` inside the outline and `line` wide, the label tw wide at font size em (tw 0: no
// label), all in one unit. Not when the inner box would be under 2 × gap (too small at this scale), nor
// when the label would not fit inside the inner line (box shrunk by fixtureInnerTextInset) even at
// 70 %: then the fixture keeps its plain outline and the label fits it as before. The drawing
// (ui/draw-fixtures.js) and the label placement (placeLabels opts.fixtureInner) both decide by this. → bool
export function fixtureInnerLineShown(w, h, gap, line, tw = 0, em = 0) {
  if (!(gap > 0) || !(w > 0) || !(h > 0)) return false;
  if (Math.min(w, h) - 2 * gap < 2 * gap) return false;
  if (!(tw > 0)) return true;
  const inset = fixtureInnerTextInset(gap, line);
  return fixtureTextFit(tw, em, w - 2 * inset, h - 2 * inset, true).fits;
}

// Deterministic width estimate in font units (em fractions of a typical Korean UI font).
export function estimateTextWidth(text, size, weight = 'normal') {
  let em = 0;
  for (const ch of String(text || '')) {
    const c = ch.codePointAt(0);
    if ((c >= 0xac00 && c <= 0xd7a3) || (c >= 0x3130 && c <= 0x318f) || (c >= 0x4e00 && c <= 0x9fff) || c === 0x203b) em += 0.92;
    else if (ch >= '0' && ch <= '9') em += 0.56;
    else if (ch >= 'A' && ch <= 'Z') em += 0.64;
    else if (ch >= 'a' && ch <= 'z') em += 0.52;
    else if (ch === ' ') em += 0.28;
    else em += 0.5;
  }
  return em * size * (weight === 'bold' ? 1.04 : 1);
}

// '화장실2' → ['화장실', '2']; '다용도실' → ['다용', '도실'].
export function wrapName(name) {
  const s = String(name || '');
  const m = /^(.*?\D)(\d+)$/.exec(s);
  if (m && m[1].trim()) return [m[1].trim(), m[2]];
  const sp = s.indexOf(' ');
  if (sp > 0) return [s.slice(0, sp), s.slice(sp + 1)];
  const half = Math.ceil(s.length / 2);
  return [s.slice(0, half), s.slice(half)].filter(Boolean);
}

// 'PVC이중창 600*650' → ['PVC이중창', '600*650'] (split before the size).
export function splitOpeningLabel(text) {
  const s = String(text || '').trim();
  const m = /^(.*\S)\s+(\S*\d+\s*[*x×]\s*\d+\S*)$/.exec(s);
  if (m) return [m[1], m[2]];
  const sp = s.lastIndexOf(' ');
  return sp > 0 ? [s.slice(0, sp), s.slice(sp + 1)] : [s];
}

// ---- defaults for the hooks ----------------------------------------------------------------------

function num(v) { return typeof v === 'number' && isFinite(v) ? v : null; }

// Reads { edge|edgeId|wall, t (0..1, centre) | at|center|offset (mm from edge.a, centre), width|w,
// kind, doorType, swing: { side: 'left' | 'right', hinge: 'start' | 'end' } } (the openings.js record:
// 'left' is the side on the left walking a → b on screen, the normal (dir.y, −dir.x); a door without a
// swing opens to the left from the 'start' end, as draw-openings.js draws it). The hinge sits a
// quarter of the wall's thickness off its centre line (draw-openings.js bandRatio 0.5).
export function defaultOpeningAnchor(o, project, derived = null) {
  if (!o) return null;
  const edgeId = o.edge || o.edgeId || o.wall;
  const e = (project.edges || []).find((x) => x.id === edgeId);
  if (!e) return null;
  const A = (project.nodes || []).find((n) => n.id === e.a), B = (project.nodes || []).find((n) => n.id === e.b);
  if (!A || !B) return null;
  const L = Math.hypot(B.x - A.x, B.y - A.y);
  if (!(L > 0)) return null;
  const dir = { x: (B.x - A.x) / L, y: (B.y - A.y) / L };
  let s = null;
  if (num(o.t) != null) s = o.t * L;
  else for (const k of ['at', 'center', 'offset', 'pos']) if (num(o[k]) != null) { s = o[k]; break; }
  if (s == null) s = L / 2;
  const width = num(o.width) ?? num(o.w) ?? (o.size && num(o.size.w)) ?? 900;
  const kind = String(o.kind || o.type || o.category || '');
  const isDoor = /door|문/.test(kind);
  const sliding = isDoor && /미서기|연동|slid/i.test(String(o.doorType || o.type || ''));
  let swing = null;
  if (isDoor && !sliding) {
    const sw = o.swing || {};
    const sgn = sw.side === 'right' ? -1 : 1;
    const t = wallThickness(e, project, derived) || 100;
    swing = {
      normal: { x: dir.y * sgn, y: -dir.x * sgn }, hinge: sw.hinge === 'end' ? width / 2 : -width / 2,
      radius: width, offset: t / 4,
    };
  }
  return {
    point: { x: A.x + dir.x * s, y: A.y + dir.y * s }, dir, edgeId, width,
    isDoor, sliding, swing, roomId: o.labelRoom || o.room || null,
  };
}

// Reads { center:{x,y} | cx,cy | x,y (top-left) , w|width, h|depth|height } or { points }.
export function defaultFixtureBox(f) {
  if (!f) return null;
  if (Array.isArray(f.points) && f.points.length >= 3) {
    const b = boxOf(f.points);
    return { center: { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 }, w: b.maxX - b.minX, h: b.maxY - b.minY };
  }
  const w = num(f.w) ?? num(f.width) ?? null;
  const h = num(f.h) ?? num(f.depth) ?? num(f.height) ?? null;
  if (w == null || h == null) return null;
  if (f.center && num(f.center.x) != null) return { center: { x: f.center.x, y: f.center.y }, w, h };
  if (num(f.cx) != null && num(f.cy) != null) return { center: { x: f.cx, y: f.cy }, w, h };
  if (num(f.x) != null && num(f.y) != null) return { center: { x: f.x + w / 2, y: f.y + h / 2 }, w, h };
  return null;
}

function safeCall(fn, ...args) {
  if (typeof fn !== 'function') return null;
  try { return fn(...args); } catch (err) { console.error('[labels] hook failed', err); return null; }
}

// ---- geometry helpers ----------------------------------------------------------------------------

// Free extent of a polygon through point p along one axis ('x': horizontal scan). → [lo, hi] | null
export function scanExtent(points, p, axis) {
  const along = axis, across = axis === 'x' ? 'y' : 'x';
  const xs = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    if ((a[across] - p[across]) * (b[across] - p[across]) < 0) {
      const t = (p[across] - a[across]) / (b[across] - a[across]);
      xs.push(a[along] + t * (b[along] - a[along]));
    }
  }
  xs.sort((u, v) => u - v);
  for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i] <= p[along] && p[along] <= xs[i + 1]) return [xs[i], xs[i + 1]];
  return null;
}

// A label's rot (degrees) when it is written along a diagonal wall: neither 0 nor a quarter turn.
const turnedRot = (rot) => !!rot && Math.abs(Math.abs(rot) - 90) > 1e-6;
// The turned rectangle of such a label, as the number of a diagonal side (ui/render.js valueCandAlong):
// { shape: [its 4 corners], parts: small upright boxes along it }.
const turnedShape = (x, y, rot, w, h) => {
  const a = (rot * Math.PI) / 180;
  return { shape: [rotatedRect({ x, y }, a, w, h)], parts: rotatedRectParts({ x, y }, a, w, h) };
};

// The same rectangle as a grid of small upright boxes (about `step` world mm each), for the costs on paper: right
// beside a diagonal wall even the pieces of `parts` would lie on the wall.
const turnedBits = (x, y, rot, w, h, step) => {
  const a = (rot * Math.PI) / 180, ux = Math.cos(a), uy = Math.sin(a);
  const n = Math.max(1, Math.ceil(w / step)), m = Math.max(1, Math.ceil(h / step)), pw = w / n, ph = h / m;
  const hw = (pw * Math.abs(ux) + ph * Math.abs(uy)) / 2, hh = (pw * Math.abs(uy) + ph * Math.abs(ux)) / 2;
  const out = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < m; j++) {
      const s = -w / 2 + (i + 0.5) * pw, t = -h / 2 + (j + 0.5) * ph;
      const cx = x + ux * s - uy * t, cy = y + uy * s + ux * t;
      out.push({ minX: cx - hw, minY: cy - hh, maxX: cx + hw, maxY: cy + hh });
    }
  }
  return out;
};

function aabb(cx, cy, w, h, rot) {
  if (turnedRot(rot)) {
    const a = (rot * Math.PI) / 180, ca = Math.abs(Math.cos(a)), sa = Math.abs(Math.sin(a));
    const hw = (w * ca + h * sa) / 2, hh = (w * sa + h * ca) / 2;
    return { minX: cx - hw, minY: cy - hh, maxX: cx + hw, maxY: cy + hh };
  }
  const vertical = rot === 90 || rot === -90;
  const bw = vertical ? h : w, bh = vertical ? w : h;
  return { minX: cx - bw / 2, minY: cy - bh / 2, maxX: cx + bw / 2, maxY: cy + bh / 2 };
}

// What a placed label covers: its turned rectangle's pieces, or its box.
const boxesOf = (l) => l.parts || [l.box];
// How much two placed labels overlap, each by what it covers (world mm²).
const labelsOverlap = (a, b) => boxesOf(a).reduce((s, p) => s + boxesOf(b).reduce((t, q) => t + overlapArea(p, q), 0), 0);
// How much a box (grown by pad) lies on a window / door label's spot (openingLabelSpots: one along a diagonal wall by its
// parts), and those spots as plain boxes for the sliding and the grid of nameSpotClear.
const spotOverlap = (box, s, pad = 0) => (s.parts ? s.parts.reduce((t, q) => t + overlapArea(box, q, pad), 0) : overlapArea(box, s, pad));
const spotBoxes = (groups) => groups.flat().flatMap((s) => s.parts || [s]);

function hits(a, b, pad = 0) {
  return a.minX < b.maxX + pad && a.maxX > b.minX - pad && a.minY < b.maxY + pad && a.maxY > b.minY - pad;
}

// True when segment a–b passes through box (Liang–Barsky clipping).
export function segmentHitsBox(a, b, box) {
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  const edges = [[-dx, a.x - box.minX], [dx, box.maxX - a.x], [-dy, a.y - box.minY], [dy, box.maxY - a.y]];
  for (const [p, q] of edges) {
    if (p === 0) { if (q < 0) return false; continue; }
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
  }
  return t0 <= t1;
}

// Length of segment a–b inside box (Liang–Barsky clipping). → mm
export function segmentLengthInBox(a, b, box) {
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  const edges = [[-dx, a.x - box.minX], [dx, box.maxX - a.x], [-dy, a.y - box.minY], [dy, box.maxY - a.y]];
  for (const [p, q] of edges) {
    if (p === 0) { if (q < 0) return 0; continue; }
    const r = q / p;
    if (p < 0) { if (r > t1) return 0; if (r > t0) t0 = r; } else { if (r < t0) return 0; if (r < t1) t1 = r; }
  }
  return t0 < t1 ? (t1 - t0) * Math.hypot(dx, dy) : 0;
}

// Thin drawn lines a window / door label keeps off when a clear attached spot exists (review 2026-10-25:
// the dashed 구역 나누기 선 ran between '2' and '000' of '목문 800*2000', dimension extension lines crossed
// 'PVC이중창 600*650'): counted as this wide (paper mm), at weight 1 (walls and numbers count 4), so the
// least-overlap fallback still works.
const THIN_LINE_PAPER_MM = 0.3;

// Area (mm²) of the intersection of two boxes, b grown by pad.
export function overlapArea(a, b, pad = 0) {
  const w = Math.min(a.maxX, b.maxX + pad) - Math.max(a.minX, b.minX - pad);
  const h = Math.min(a.maxY, b.maxY + pad) - Math.max(a.minY, b.minY - pad);
  return w > 0 && h > 0 ? w * h : 0;
}

export function boxesHit(a, b, pad = 0) {
  return hits(a, b, pad);
}

export function labelBox(cx, cy, w, h, rot) {
  return aabb(cx, cy, w, h, rot);
}

// World boxes of every fixture (설비, 기둥, 계단): obstacles for the labels.
// → [{ minX, minY, maxX, maxY, id, column, stair }]
export function fixtureObstacles(project) {
  const out = [];
  for (const raw of (project && project.fixtures) || []) {
    let f = null, b = null;
    try {
      f = normalizeFixture(raw);
      b = f ? fixtureBounds(f) : null;
    } catch (_) { f = null; }
    if (!f || !b || !isFinite(b.minX) || !isFinite(b.maxY)) continue;
    out.push({ minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY, id: f.id, column: isColumn(f), stair: isStair(f) });
  }
  return out;
}

// A fixture's middle (texts over lines, see the header): its box FIXTURE_CORE_INSET_MM paper mm in from the
// outline on every side, but at least the middle FIXTURE_CORE_MIN of its width and of its depth (a 세면대
// 5 mm wide on paper keeps its middle 2 mm). A text may cross the outline band, never this box: a number
// there reads as the fixture's size. f: a world box (fixtureObstacles); → { minX, minY, maxX, maxY, id }
export const FIXTURE_CORE_INSET_MM = 2.5;
const FIXTURE_CORE_MIN = 0.4;
export function fixtureCore(f, worldPerPaperMM) {
  // A light's symbol is small and all of it reads (core/lights.js): its whole box.
  if (f && f.light) return { minX: f.minX, minY: f.minY, maxX: f.maxX, maxY: f.maxY, id: f.id, light: true };
  const g = FIXTURE_CORE_INSET_MM * (worldPerPaperMM > 0 ? worldPerPaperMM : 60);
  const w = f.maxX - f.minX, h = f.maxY - f.minY, cx = (f.minX + f.maxX) / 2, cy = (f.minY + f.maxY) / 2;
  const hx = Math.max(w / 2 - g, (FIXTURE_CORE_MIN * w) / 2), hy = Math.max(h / 2 - g, (FIXTURE_CORE_MIN * h) / 2);
  return { minX: cx - hx, minY: cy - hy, maxX: cx + hx, maxY: cy + hy, id: f.id };
}
// The text obstacles of the fixtures and the lights: the fixtures' boxes (fixtureObstacles) and the lights' symbols at
// their size on paper at worldPerPaperMM world mm per paper mm (core/lights.js LIGHT_STYLE.paperMM). Without lights,
// exactly fixtureObstacles. → [box]
export function labelFixtureBoxes(project, worldPerPaperMM) {
  const boxes = fixtureObstacles(project);
  const wppm = worldPerPaperMM > 0 ? worldPerPaperMM : 60;
  const lights = lightObstacles(project, LIGHT_STYLE.paperMM * wppm);
  return lights.length ? boxes.concat(lights) : boxes;
}

// Where nothing clear is found, what a text pays per mm² over a fixture's outline band, against 1 (a room
// name) or 4 (a window / door label) for its middle.
const FIXTURE_OUTLINE_COST = 0.25;

// Weighted overlap of a box with obstacle boxes; a column (solid black) counts 100 times, an obstacle with
// a `weight` that many times.
// Weighted overlaps (world mm²) within this are the same: a label right at a wall face, a value or another
// label touches it by construction (0 or a sliver), and spots placed symmetrically about an opening cover
// the same wall area; the solve's rounding (some 1e-4 mm; a household solved again when it is opened, here
// or on another device, rounds differently) decided between them, and a door label jumped by a quarter of
// its door's width between the device it was drawn on and every device that opened its file (round-trip
// check 2026-10-24). The earlier spot in the order of preference wins a tie. 1 mm² is a 1000 mm label
// edge 0.001 mm deep.
const LABEL_COST_EPS = 1;
// The same for lengths (world mm) where a label spot is judged against another opening (placeOpening
// misleads): a spot shifted by half its opening's width lies exactly at the end of the neighbouring window
// of the same width, and the rounding of the solve decided whether it was "over" that window (review
// 2026-10-25: 'AL미닫이창 1200' 287 mm away on the device that drew it and on every device that opened the
// file). Within this much it is not over the other opening, nor nearer to it.
const LABEL_TIE_MM = 0.01;
// Crowded window / door labels (placeOpening crowdedSpot): the step (paper mm) of the slide along the wall,
// and the smallest size (of the 8.8 pt), as for room names.
const CROWDED_STEP_MM = 0.25;
// (Round 5, survey S4: the window / door labels' spots weighed (calls) and the obstacle boxes each was weighed against
// (terms) out of all of them (all); a print's labels weigh each spot against the boxes near it only. Tests read it.)
export const costStats = { calls: 0, terms: 0, all: 0 };
const MIN_OPENING_SCALE = 0.7;
// Paper under 1:100 and at a scale picked by hand smaller than [자동]'s (opts.tinyOpenings, printlayout.js paperSmallTexts;
// question 5, 1안): a window / door label with no spot clear of the walls and the other texts down to 70 % may be smaller
// still, these sizes in turn (of the 8.8 pt), where that makes it clear; with none such the least overlap as before.
export const OPENING_TINY_SCALES = [0.6, 0.5];
// Paper: how many times the window / door labels are placed again with those that fell back first
// (placeLabels placeOpenings).
const OPENING_REPLACE_PASSES = 3;
// Paper: a finish layer at least this thick (paper mm) is a wall to the window / door labels (as ui/render.js
// PAPER_LABEL_FINISH_MM for 치수선 없이); a thinner one is no more than the wall's face line.
const LABEL_FINISH_PAPER_MM = 0.1;

// An obstacle with `points` (a door's swing, doorSwingShapes) counts by its real outline, not its box.
// limit: the sum stops once it is past it (a caller asking only whether the box is clear).
function obstacleCost(box, obstacles, pad = 0, limit = Infinity) {
  let s = 0;
  for (const ob of obstacles) {
    let a = overlapArea(box, ob, pad);
    if (a > 0 && Array.isArray(ob.points)) {
      a = polygonBoxArea(ob.points, { minX: box.minX - pad, minY: box.minY - pad, maxX: box.maxX + pad, maxY: box.maxY + pad });
    }
    if (a > 0) s += (ob.weight > 0 ? ob.weight : ob.column ? 100 : 1) * a;
    if (s > limit) break;
  }
  return s;
}

// The spot nearest to `start` where a w × h box (world mm, already turned) lies inside the polygon
// (kept `margin` mm from its outline) and clear of the obstacle boxes (grown by `pad`). Grid rings of
// `step` mm around the start, up to maxRing rings. When nothing is clear, the inside spot with the least
// weighted overlap (columns count most), else the start. → { x, y, cost }
// opts.centre (paper room names, placeLabels fitSlantedName): each grid point is also tried moved to the
// middle of the polygon's free width and of its free height through it. In a strip the box only just
// fits across, the grid stepped over the one line where it fits (recheck 2026-10-25: 예시 세대 A turned, the
// '베란다1' name left its 950 mm strip for the corner where its small window's label belongs).
// opts.clearOnly: the caller takes a clear spot only, so a blocked one is left as soon as it is known to be blocked
// (0.6.9.5, 1:200: the names making room for the window / door labels of a big household were half of its time). With
// no clear spot the cost is past LABEL_COST_EPS as before, the point not the one of the least overlap.
const POLY_CROSSINGS = new WeakMap(); // polygon → Map(axis + line → sorted crossings), see findFreeSpot
export function findFreeSpot(poly, w, h, start, obstacles, opts = {}) {
  const margin = opts.margin > 0 ? opts.margin : 0;
  const pad = opts.pad > 0 ? opts.pad : 0;
  const step = opts.step > 0 ? opts.step : Math.max(h / 2, 1);
  const hw = w / 2 + margin, hh = h / 2 + margin;
  // The polygon's box: a spot whose box leaves it is not inside, and no ring beyond it holds one
  // (final review 2026-10-28: a crowded 1:150 tried all 24 rings of 3 candidates around small rooms).
  let pb = null;
  if (poly && poly.length) {
    pb = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (const q of poly) { pb.minX = Math.min(pb.minX, q.x); pb.minY = Math.min(pb.minY, q.y); pb.maxX = Math.max(pb.maxX, q.x); pb.maxY = Math.max(pb.maxY, q.y); }
  }
  const reachRings = pb ? Math.ceil(Math.max(start.x - pb.minX, pb.maxX - start.x, start.y - pb.minY, pb.maxY - start.y) / step) + 1 : Infinity;
  const maxRing = Math.min(opts.maxRing > 0 ? opts.maxRing : 24, Math.max(0, reachRings));
  const leaves = (c) => !!pb && (c.x - hw < pb.minX || c.x + hw > pb.maxX || c.y - hh < pb.minY || c.y + hh > pb.maxY);
  const inside = (c) => !poly || (!leaves(c)
    && [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]].every(([sx, sy]) => pointInPolygon({ x: c.x + sx * hw, y: c.y + sy * hh }, poly)));
  const costAt = (c, obs = obstacles, limit = Infinity) => obstacleCost({ minX: c.x - w / 2, minY: c.y - h / 2, maxX: c.x + w / 2, maxY: c.y + h / 2 }, obs, pad, limit);
  // The obstacles that reach into the polygon's box: no other touches a spot inside it (each would add 0).
  const near = pb ? obstacles.filter((ob) => ob.maxX + pad >= pb.minX && ob.minX - pad <= pb.maxX && ob.maxY + pad >= pb.minY && ob.minY - pad <= pb.maxY) : obstacles;
  let best = null;
  const consider = (c) => {
    if (opts.clearOnly) return !leaves(c) && costAt(c, near, LABEL_COST_EPS) <= LABEL_COST_EPS && inside(c);
    if (!inside(c)) return false;
    const cost = costAt(c, near);
    const d = Math.hypot(c.x - start.x, c.y - start.y);
    if (!best || cost < best.cost - LABEL_COST_EPS || (Math.abs(cost - best.cost) <= LABEL_COST_EPS && d < best.d)) best = { x: c.x, y: c.y, cost, d };
    return cost <= LABEL_COST_EPS;
  };
  // The polygon's crossings along each grid row / column, once (the grid repeats them: final review
  // 2026-10-28, a crowded 1:150 spent most of its 0.5–1.3 s scanning the same lines again).
  // (Kept as the pairs a line runs inside between; a grid row / column k of this search looks its line up once.)
  let crossings = POLY_CROSSINGS.get(poly);
  if (!crossings && poly) { crossings = new Map(); POLY_CROSSINGS.set(poly, crossings); }
  const rows = { x: new Map(), y: new Map() };
  const pairsOn = (c, axis) => {
    const across = axis === 'x' ? 'y' : 'x';
    const key = axis + c[across];
    let pairs = crossings.get(key);
    if (!pairs) {
      const xs = [];
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        if ((a[across] - c[across]) * (b[across] - c[across]) < 0) {
          const t = (c[across] - a[across]) / (b[across] - a[across]);
          xs.push(a[axis] + t * (b[axis] - a[axis]));
        }
      }
      xs.sort((u, v) => u - v);
      pairs = [];
      for (let i = 0; i + 1 < xs.length; i += 2) pairs.push([xs[i], xs[i + 1]]);
      crossings.set(key, pairs);
    }
    return pairs;
  };
  const scan = (c, axis, k) => {
    let pairs = rows[axis].get(k);
    if (!pairs) { pairs = pairsOn(c, axis); rows[axis].set(k, pairs); }
    for (const q of pairs) if (q[0] <= c[axis] && c[axis] <= q[1]) return q;
    return null;
  };
  // (blocked, clearOnly: the pairs whose middle is known to be blocked; it is the same point for the whole row / column.)
  const blocked = new Set();
  const centred = (c, i, j) => {
    if (!opts.centre || !poly) return [c];
    if (pb && (c.x < pb.minX || c.x > pb.maxX || c.y < pb.minY || c.y > pb.maxY)) return [c];
    const out = [c];
    const ex = scan(c, 'x', j), ey = scan(c, 'y', i);
    if (ex && !blocked.has(ex)) out.push({ x: (ex[0] + ex[1]) / 2, y: c.y, of: ex });
    if (ey && !blocked.has(ey)) out.push({ x: c.x, y: (ey[0] + ey[1]) / 2, of: ey });
    return out;
  };
  // Ring 0 is the start itself. Without opts.centre the first ring with a clear point gives the spot;
  // with it, a moved point can lie anywhere along its line, so the nearest clear point so far is taken
  // once no later ring can hold a nearer one (ring r + 1 lies at least (r + 1) × step away).
  let found1 = null;
  for (let r = 0; r <= maxRing; r++) {
    let found = null, foundD = Infinity;
    for (let i = -r; i <= r; i++) {
      for (let j = -r; j <= r; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue;
        for (const c of centred({ x: start.x + i * step, y: start.y + j * step }, i, j)) {
          if (consider(c)) {
            const d = Math.hypot(c.x - start.x, c.y - start.y);
            if (d < foundD - LABEL_TIE_MM) { found = c; foundD = d; }
          } else if (opts.clearOnly && c.of) blocked.add(c.of);
        }
      }
    }
    if (!opts.centre) {
      if (found) return { x: found.x, y: found.y, cost: 0 };
      continue;
    }
    if (found && (!found1 || foundD < found1.d - LABEL_TIE_MM)) found1 = { x: found.x, y: found.y, d: foundD };
    if (found1 && found1.d <= (r + 1) * step + LABEL_TIE_MM) return { x: found1.x, y: found1.y, cost: 0 };
  }
  if (found1) return { x: found1.x, y: found1.y, cost: 0 };
  // (clearOnly, the start clear of the obstacles but not inside: the whole search says whether any spot is inside.)
  if (opts.clearOnly && costAt(start) <= LABEL_COST_EPS) return findFreeSpot(poly, w, h, start, obstacles, { ...opts, clearOnly: false });
  return best ? { x: best.x, y: best.y, cost: best.cost } : { x: start.x, y: start.y, cost: costAt(start) };
}

// The room's inner faces as a polygon (the inner corners of its sides, where the solver measures to).
// → [{x, y}] | null
export function roomInnerPolygon(dr, project, derived) {
  const sides = (dr && dr.sides) || [];
  if (sides.length < 3) return null;
  const pts = [];
  for (let i = 0; i < sides.length; i++) {
    const ic = innerCorners(dr, i, project, derived);
    if (!ic || !isFinite(ic.A.x) || !isFinite(ic.A.y)) return null;
    pts.push(ic.A);
  }
  return pts;
}

// True when a w × h box centred at c (world mm), grown by margin, lies inside the polygon (its corners
// and centre; enough for the convex rooms with diagonal sides, as findFreeSpot).
export function boxInPolygon(poly, c, w, h, margin = 0) {
  const hw = w / 2 + margin, hh = h / 2 + margin;
  return [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]].every(([sx, sy]) => pointInPolygon({ x: c.x + sx * hw, y: c.y + sy * hh }, poly));
}

// ---- window / door labels: attached to their opening ------------------------------------------------
//
// ATTACHED (user 2026-10-24) — a window / door label box B (world AABB) is attached to its opening when
//   - B lies on one side n of the wall (the side of its centre), and its near edge (the corner of B
//     nearest the wall, measured along n from the wall's centre line) is at least the FACE of that
//     side and at most `tol` beyond it, or (the side a hinged door opens into) at least the reach of its
//     SWING over B and at most `tol` beyond that; and
//   - B's extent along the wall overlaps the opening's [−W/2, W/2] (from its centre), or ends within
//     `tol` of one of its ends (a label beside the opening, past its end).
// FACE of side n: half the wall's thickness plus the finish layer drawn on that side; a label there on the
// side a door opens into lies over the door's swing (user 2026-10-31). SWING of that side over B's extent
// along the wall [a0, a1]: the reach of the quarter disc of radius W around the hinge, which sits `offset`
// off the centre line: offset + √(W² − d²), d = the distance along the wall from the hinge to the nearest
// point of [a0, a1] over the disc (the open leaf is its edge at d = 0); a label over the hinge keeps W +
// offset from the centre line, one beside the free jamb less.
// tol = ATTACH_TOL_MM paper mm (world: × the print scale; the screen uses 1:60). The automatic spots are
// LABEL_GAP_MM beyond the face, then (the side a door opens into) beyond the swing. Labels moved by hand
// are not automatic and are not judged.
// STACKED — only where the per-side values are written inside the rooms at the walls (the editor, 치수선
// 없이: opts.extraDepth): when no attached spot is free, a label may sit over the opening right beyond
// that wall's value (face + depth + LABEL_GAP_MM, the first depth with a value really between: ui/render.js
// valueBehind), never past its ends, never outside. Before it, a value that alone takes an attached spot
// moves along its wall (render.js displaceValue). When nothing is free, the least-overlapping ATTACHED
// spot is taken, not a stacked one.
export const ATTACH_TOL_MM = 2;
export const LABEL_GAP_MM = 1.2;

// Unit vector, or null.
function unitOf(v) {
  const L = v ? Math.hypot(v.x, v.y) : 0;
  return L > 1e-9 ? { x: v.x / L, y: v.y / L } : null;
}

// The swing of a hinged door from its anchor: { normal (null = side unknown: both), hinge (null =
// unknown: the whole opening), radius, offset, lo, hi (its extent along the wall from the centre) }.
function swingOfAnchor(anchor, t) {
  if (!anchor || !anchor.isDoor || anchor.sliding) return null;
  const W = anchor.width || 0;
  const s = anchor.swing;
  const radius = s && s.radius > 0 ? s.radius : W;
  const offset = s && isFinite(s.offset) ? s.offset : t / 4;
  const hinge = s && isFinite(s.hinge) ? s.hinge : null;
  const normal = s ? unitOf(s.normal) : null;
  let lo = -W / 2, hi = W / 2;
  if (hinge != null) {
    const towards = hinge <= 0 ? 1 : -1;     // from the hinge toward the other jamb
    lo = Math.min(hinge, hinge + towards * radius);
    hi = Math.max(hinge, hinge + towards * radius);
  }
  return { normal, hinge, radius, offset, lo, hi };
}

// Geometry of an opening for its label: { anchor, edge, t, W, face(n), beyond(n, a0, a1), clearance(n, a0, a1),
// swing } (see the rule above; n a unit normal of the wall, a0..a1 mm along anchor.dir from the centre; beyond:
// the reach of the swing on side n over a0..a1, null where it does not pass the face; clearance: the screen's
// near edge, beyond the swing wherever the label lies over it, else the face (placeLabels opts.screen); swing:
// for doorSwingShapes).
export function openingLabelGeometry(o, project, derived) {
  if (!o || !project) return null;
  const anchor = safeCall(labelHooks.openingAnchor, o, project, derived) || defaultOpeningAnchor(o, project, derived);
  if (!anchor || !anchor.point || !anchor.dir) return null;
  const edge = (project.edges || []).find((e) => e.id === anchor.edgeId) || null;
  const t = edge ? wallThickness(edge, project, derived) : 150;
  const W = anchor.width || 0;
  // A finish layer (drawn as wall) on either side: finishBeside keys them by the edge's own left
  // (dir.y, −dir.x) walking a → b.
  let fin = { left: 0, right: 0 }, eLeft = null;
  if (edge) {
    try { fin = finishBeside(project, derived, edge.id) || fin; } catch (_) { /* none */ }
    const A = (project.nodes || []).find((n) => n.id === edge.a), B = (project.nodes || []).find((n) => n.id === edge.b);
    if (A && B) eLeft = { x: B.y - A.y, y: -(B.x - A.x) };
  }
  const face = (n) => {
    if (!eLeft) return t / 2;
    const f = n.x * eLeft.x + n.y * eLeft.y > 0 ? fin.left : fin.right;
    return t / 2 + (f > 0 ? f : 0);
  };
  const swing = swingOfAnchor(anchor, t);
  const beyond = (n, a0, a1) => {
    if (!swing || (swing.normal && n.x * swing.normal.x + n.y * swing.normal.y <= 0.5)) return null;
    const lo = Math.max(a0, swing.lo), hi = Math.min(a1, swing.hi);
    if (lo > hi) return null;
    const d = swing.hinge == null ? 0 : Math.abs(Math.min(hi, Math.max(lo, swing.hinge)) - swing.hinge);
    if (d > swing.radius) return null;
    const c = swing.offset + Math.sqrt(swing.radius * swing.radius - d * d);
    return c > face(n) ? c : null;
  };
  const clearance = (n, a0, a1) => {
    const c = beyond(n, a0, a1);
    return c != null ? c : face(n);
  };
  return { anchor, edge, t, W, face, beyond, clearance, swing };
}

// How a label box (world AABB) sits against its opening (see ATTACHED above). opts: { worldPerPaperMM
// (default 60), tol (world mm; default ATTACH_TOL_MM paper mm), corners (a label written along a diagonal wall:
// the 4 corners of its turned rectangle, used instead of the box's) }. → { attached, gap (mm of the near edge
// beyond the wall face, or beyond the swing for a label attached there; < 0: on the wall), alongGap (mm past
// the opening's nearer end; 0 = over it), normal, swingSide (true: the side the door opens into), overSwing
// (true: at the face on that side, over the swing) } | null
export function openingLabelFit(project, derived, o, box, opts = {}) {
  return labelFitOf(openingLabelGeometry(o, project, derived), box, opts);
}

// openingLabelFit for an opening's geometry already at hand (openingLabelGeometry). → fit | null
function labelFitOf(g, box, opts = {}) {
  if (!g || !box) return null;
  const wppm = opts.worldPerPaperMM > 0 ? opts.worldPerPaperMM : 60;
  const tol = opts.tol > 0 ? opts.tol : ATTACH_TOL_MM * wppm;
  const P = g.anchor.point, dir = g.anchor.dir;
  const nL = { x: -dir.y, y: dir.x };
  const corners = opts.corners ? opts.corners.map((q) => [q.x, q.y]) : [[box.minX, box.minY], [box.maxX, box.minY], [box.maxX, box.maxY], [box.minX, box.maxY]];
  const along = corners.map(([x, y]) => (x - P.x) * dir.x + (y - P.y) * dir.y);
  const across = corners.map(([x, y]) => (x - P.x) * nL.x + (y - P.y) * nL.y);
  const a0 = Math.min(...along), a1 = Math.max(...along);
  const c0 = Math.min(...across), c1 = Math.max(...across);
  const sgn = c0 + c1 >= 0 ? 1 : -1;
  const normal = { x: nL.x * sgn, y: nL.y * sgn };
  const near = sgn > 0 ? c0 : -c1;
  const face = g.face(normal);
  const swingReach = g.beyond(normal, a0, a1);
  const atFace = near - face <= tol;
  const gap = atFace || swingReach == null ? near - face : near - swingReach;
  const alongGap = Math.max(0, a0 - g.W / 2, -g.W / 2 - a1);
  const swingSide = !!(g.swing && (!g.swing.normal || normal.x * g.swing.normal.x + normal.y * g.swing.normal.y > 0.5));
  const attached = gap >= -1 && gap <= tol && alongGap <= tol;
  const overSwing = attached && atFace && swingReach != null;
  // STACKED (screen and 치수선 없이, opts.valueBand = the per-side value band in world mm): over the
  // opening, clear of the wall, its near edge within `tol` beyond face + valueBand — the wall's own
  // measured value written between it and the wall.
  const band = opts.valueBand > 0 ? opts.valueBand : 0;
  const stacked = !attached && band > 0 && near - face >= -1 && alongGap <= 1 && near - (face + band) <= tol;
  return { attached, stacked, gap, alongGap, normal, swingSide, overSwing, near, face };
}

// The swing of every hinged door (a quarter disc around its hinge, as draw-openings.js draws it), for
// the other window / door labels to keep clear of. → [{ id, points: [{x, y}], minX, minY, maxX, maxY }]
export function doorSwingShapes(project, derived) {
  const out = [];
  for (const o of (project && project.openings) || []) {
    if (!o || o.kind !== 'door') continue;
    const g = openingLabelGeometry(o, project, derived);
    const sw = g && g.swing;
    if (!sw || !sw.normal || sw.hinge == null) continue;
    const { point: P, dir } = g.anchor;
    const at = (s, k) => ({ x: P.x + dir.x * s + sw.normal.x * k, y: P.y + dir.y * s + sw.normal.y * k });
    const towards = sw.hinge <= 0 ? 1 : -1;
    const points = [at(sw.hinge, sw.offset)];
    for (let i = 0; i <= 8; i++) {
      const a = (Math.PI / 2) * (i / 8);
      points.push(at(sw.hinge + Math.cos(a) * sw.radius * towards, sw.offset + Math.sin(a) * sw.radius));
    }
    out.push({ id: o.id, points, ...boxOf(points) });
  }
  return out;
}

// ---- manual offsets ------------------------------------------------------------------------------

// The point a moved label is measured from (world mm): see the header. → { x, y } | null
export function labelBase(project, derived, key) {
  if (!project || !key) return null;
  const [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
  if (kind === 'room') {
    const dr = derived && Array.isArray(derived.rooms) ? derived.rooms.find((r) => r.roomId === id) : null;
    return dr ? roomBasePoint(dr) : null;
  }
  if (kind === 'opening') {
    const o = (project.openings || []).find((x) => x.id === id);
    if (!o) return null;
    const a = safeCall(labelHooks.openingAnchor, o, project, derived) || defaultOpeningAnchor(o, project);
    return a && a.point ? { x: a.point.x, y: a.point.y } : null;
  }
  if (kind === 'fixture') {
    const f = (project.fixtures || []).find((x) => x.id === id);
    const b = f ? (safeCall(labelHooks.fixtureBox, f, project, derived) || defaultFixtureBox(f)) : null;
    return b && b.center ? { x: b.center.x, y: b.center.y } : null;
  }
  return null;
}

// Where a room's name block is anchored: the engine's label point; 실 아님 spaces (a tall closet) the
// middle of their box when it lies inside (the pole of a long narrow shape can sit anywhere along it).
export function roomBasePoint(dr) {
  if (!dr || !dr.labelPoint) return null;
  let p = dr.labelPoint;
  if (dr.room && dr.room.notRoom && dr.face && Array.isArray(dr.face.points) && dr.face.points.length >= 3) {
    const bb = boxOf(dr.face.points);
    const mid = { x: (bb.minX + bb.maxX) / 2, y: (bb.minY + bb.maxY) / 2 };
    if (pointInPolygon(mid, dr.face.points)) p = mid;
  }
  return { x: p.x, y: p.y };
}

// ---- where a room's name starts out ---------------------------------------------------------------
//
// The middle of a room's largest open part (world mm): where its name block (name + H) is placed when
// it was not moved by hand, on paper (placeLabels) and on the screen and in 치수선 없이 (ui/render.js);
// from there the usual fitting keeps it inside the room, off the walls and the fixtures.
// The engine's label point (geom.js poleOfInaccessibility, the point deepest inside the room) is not
// that point in a strip: every point of a strip's middle line is as deep, and the search keeps the first
// one it meets, half the strip's width from one end wall. A long 베란다 had its name squeezed against its
// end wall with the whole strip free beside it (user 2026-10-25, 예시 세대 A 베란다1 on the print and the screen;
// the same end of a 거실's long body). The largest open part is the largest axis-parallel rectangle inside
// the room's outline (its walls' centre lines; a room standing inside it and a wall reaching into it
// cut it), among those at least OPEN_PART_DEPTH as deep as the deepest one: a narrow corridor or a
// thin band across two parts never takes the name from a room's body. Its centre: the middle of a strip
// along and across it, the centre of a rectangular room (its label point as before), the middle of an
// L-shaped room's larger part. Turned 90° the same part is chosen (areas and depths do not change).
// Equal parts: the deeper, the wider (the name is written across), the one nearer the room's centroid.
// A room with a diagonal side whose largest rectangle holds under OPEN_PART_SHARE of its area (a
// triangle: the rectangle is the half at its right angle) keeps the label point (the incentre).
// The point a moved name is measured from stays the label point (roomBasePoint, labelBase), so names
// moved by hand stay where they were put. 실 아님 spaces: roomBasePoint (the middle of their box).
// derived (optional): for the rooms standing inside this one. → { x, y } | null
const OPEN_PART_DEPTH = 0.5;
const OPEN_PART_SHARE = 2 / 3;
// nameSpotClear: places this close are equally near (world mm: 0.5 paper mm at 1:60). The callers pass
// NAME_SPOT_TIE_PAPER_MM at their scale (the screen: 2 px).
export const NAME_SPOT_TIE_PAPER_MM = 0.5;
export const NAME_SPOT_TIE_MM = 30;
// On the screen, a name over more than this much of a door's swing (paper mm²) is moved off it where its room
// has a place (ui/render.js; on paper a name may lie over a swing); a corner of the text box over the arc's
// edge is not worth a name pushed into a corner of its room.
export const NAME_SWING_MIN_PAPER_MM2 = 2;
const namePoints = new WeakMap();
const openParts = new WeakMap();
export function roomNamePoint(dr, derived = null) {
  const base = roomBasePoint(dr);
  if (!base || !dr.face || !Array.isArray(dr.face.points) || dr.face.points.length < 3) return base;
  let at = namePoints.get(dr);
  if (at === undefined) {
    let rect = null;
    try {
      const pts = dr.face.points;
      const size = Math.abs(dr.area || 0);
      // Rooms standing inside this one (as model.js nestedFaces): smaller, their label point inside.
      const holes = derived && Array.isArray(derived.rooms)
        ? derived.rooms.filter((r) => r !== dr && r.face && Array.isArray(r.face.points) && r.face.points.length >= 3 && r.labelPoint
          && Math.abs(r.area || 0) < size && pointInPolygon(r.labelPoint, pts)).map((r) => r.face.points)
        : [];
      rect = largestOpenRect(pts, holes);
      // A room with a diagonal side whose largest rectangle is not its body (under OPEN_PART_SHARE of
      // it: a triangle, where it is the corner half): the deepest point (a triangle's incentre) is.
      const slanted = pts.some((q, i) => {
        const n = pts[(i + 1) % pts.length];
        return Math.abs(n.x - q.x) > OPEN_MERGE_MM && Math.abs(n.y - q.y) > OPEN_MERGE_MM;
      });
      if (rect && slanted && (rect.x1 - rect.x0) * (rect.y1 - rect.y0) < OPEN_PART_SHARE * size) rect = null;
    } catch (_) { rect = null; }
    at = rect ? { x: (rect.x0 + rect.x1) / 2, y: (rect.y0 + rect.y1) / 2 } : null;
    namePoints.set(dr, at);
    openParts.set(dr, rect);
  }
  if (dr.room && dr.room.notRoom) return base;
  return at ? { x: at.x, y: at.y } : base;
}

// The largest open part of a polygon (see roomNamePoint): the axis-parallel rectangle inside it (outside
// the holes, not crossed by any of their edges, nor by an edge reaching into it) with the largest area
// among those at least OPEN_PART_DEPTH as deep (shorter side) as the deepest one. Searched on the grid of
// the outline's x and y values (exact for upright walls); a diagonal side adds OPEN_DIAG_STEPS values
// along it and blocks the grid cells it crosses, so the rectangle keeps inside it. → { x0, y0, x1, y1 } | null
const OPEN_DIAG_STEPS = 16;
const OPEN_MERGE_MM = 0.5;
// Areas (mm²) and lengths (mm) within these are the same: the solve's rounding never decides (a file opened
// on another device, review 2026-10-24).
const OPEN_AREA_TIE = 100;
const OPEN_LEN_TIE = 1;
export function largestOpenRect(points, holes = []) {
  const rings = [points].concat((holes || []).filter((h) => Array.isArray(h) && h.length >= 3));
  const xs0 = [], ys0 = [];
  const diag = [], upright = [];
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      if (!isFinite(a.x) || !isFinite(a.y)) return null;
      xs0.push(a.x); ys0.push(a.y);
      const dx = b.x - a.x, dy = b.y - a.y;
      if (Math.abs(dx) > OPEN_MERGE_MM && Math.abs(dy) > OPEN_MERGE_MM) {
        diag.push([a, b]);
        for (let k = 1; k < OPEN_DIAG_STEPS; k++) { xs0.push(a.x + (dx * k) / OPEN_DIAG_STEPS); ys0.push(a.y + (dy * k) / OPEN_DIAG_STEPS); }
      } else if (Math.abs(dx) > OPEN_MERGE_MM || Math.abs(dy) > OPEN_MERGE_MM) upright.push([a, b]);
    }
  }
  const merged = (vals) => {
    vals.sort((u, v) => u - v);
    const out = [];
    for (const v of vals) if (!out.length || v - out[out.length - 1] > OPEN_MERGE_MM) out.push(v);
    return out;
  };
  const xs = merged(xs0), ys = merged(ys0);
  const nx = xs.length - 1, ny = ys.length - 1;
  if (nx < 1 || ny < 1) return null;
  const hs = rings.slice(1);
  // Open cells: inside the outline, outside the holes, not crossed by a diagonal side.
  const open = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const c = { x: (xs[i] + xs[i + 1]) / 2, y: (ys[j] + ys[j + 1]) / 2 };
      open[j * nx + i] = pointInPolygon(c, points) && !hs.some((h) => pointInPolygon(c, h)) ? 1 : 0;
    }
  }
  for (const [a, b] of diag) {
    for (let j = 0; j < ny; j++) {
      if (Math.max(a.y, b.y) <= ys[j] || Math.min(a.y, b.y) >= ys[j + 1]) continue;
      for (let i = 0; i < nx; i++) {
        if (!open[j * nx + i] || Math.max(a.x, b.x) <= xs[i] || Math.min(a.x, b.x) >= xs[i + 1]) continue;
        const box = { minX: xs[i] + 0.01, minY: ys[j] + 0.01, maxX: xs[i + 1] - 0.01, maxY: ys[j + 1] - 0.01 };
        if (segmentLengthInBox(a, b, box) > 0.01) open[j * nx + i] = 0;
      }
    }
  }
  // Upright edges on a grid line between two open cells (a wall reaching into the room): the line is
  // closed there. vBar[j * (nx + 1) + i]: the line x = xs[i] in row j; hBar[j * nx + i]: y = ys[j] in column i.
  const vBar = new Uint8Array((nx + 1) * ny), hBar = new Uint8Array(nx * (ny + 1));
  const indexOf = (vals, v) => {
    for (let k = 0; k < vals.length; k++) if (Math.abs(vals[k] - v) <= OPEN_MERGE_MM + 1e-9) return k;
    return -1;
  };
  for (const [a, b] of upright) {
    if (Math.abs(b.x - a.x) <= OPEN_MERGE_MM) {
      const i = indexOf(xs, (a.x + b.x) / 2);
      const lo = Math.min(a.y, b.y) - OPEN_MERGE_MM, hi = Math.max(a.y, b.y) + OPEN_MERGE_MM;
      if (i > 0 && i < nx) for (let j = 0; j < ny; j++) if (ys[j] >= lo && ys[j + 1] <= hi) vBar[j * (nx + 1) + i] = 1;
    } else {
      const j = indexOf(ys, (a.y + b.y) / 2);
      const lo = Math.min(a.x, b.x) - OPEN_MERGE_MM, hi = Math.max(a.x, b.x) + OPEN_MERGE_MM;
      if (j > 0 && j < ny) for (let i = 0; i < nx; i++) if (xs[i] >= lo && xs[i + 1] <= hi) hBar[j * nx + i] = 1;
    }
  }
  // Every rectangle that cannot grow sideways: for each band of rows j0..j1, the runs of columns open over
  // the whole band (no closed line inside it).
  const rects = [];
  const colOk = new Uint8Array(nx), lineOk = new Uint8Array(nx + 1);
  for (let j0 = 0; j0 < ny; j0++) {
    colOk.fill(1); lineOk.fill(1);
    for (let j1 = j0; j1 < ny; j1++) {
      let any = false;
      for (let i = 0; i < nx; i++) {
        if (!open[j1 * nx + i] || (j1 > j0 && hBar[j1 * nx + i])) colOk[i] = 0;
        if (colOk[i]) any = true;
      }
      if (!any) break;
      for (let i = 0; i <= nx; i++) if (vBar[j1 * (nx + 1) + i]) lineOk[i] = 0;
      for (let i = 0; i < nx;) {
        if (!colOk[i]) { i++; continue; }
        const i0 = i;
        while (i + 1 < nx && colOk[i + 1] && lineOk[i + 1]) i++;
        rects.push({ x0: xs[i0], x1: xs[i + 1], y0: ys[j0], y1: ys[j1 + 1] });
        i++;
      }
    }
  }
  if (!rects.length) return null;
  const depthOf = (r) => Math.min(r.x1 - r.x0, r.y1 - r.y0);
  const deepest = Math.max(...rects.map(depthOf));
  const c = polygonCentroid(points);
  const far = (r) => Math.hypot((r.x0 + r.x1) / 2 - c.x, (r.y0 + r.y1) / 2 - c.y);
  let best = null;
  for (const r of rects) {
    if (depthOf(r) < OPEN_PART_DEPTH * deepest - OPEN_LEN_TIE) continue;
    r.area = (r.x1 - r.x0) * (r.y1 - r.y0);
    if (!best) { best = r; continue; }
    const d = r.area - best.area;
    if (d > OPEN_AREA_TIE) { best = r; continue; }
    if (d < -OPEN_AREA_TIE) continue;
    const dd = depthOf(r) - depthOf(best);
    if (dd > OPEN_LEN_TIE) { best = r; continue; }
    if (dd < -OPEN_LEN_TIE) continue;
    const wide = (q) => (q.x1 - q.x0) >= (q.y1 - q.y0) - OPEN_LEN_TIE;
    if (wide(r) !== wide(best)) { if (wide(r)) best = r; continue; }
    if (far(r) < far(best) - OPEN_LEN_TIE) best = r;
  }
  return best ? { x0: best.x0, y0: best.y0, x1: best.x1, y1: best.y1 } : null;
}

// The room's largest open part (largestOpenRect of its outline, cached with roomNamePoint's). → rect | null
export function roomOpenPart(dr, derived = null) {
  if (!dr || !dr.face || !Array.isArray(dr.face.points) || dr.face.points.length < 3) return null;
  if (!openParts.has(dr)) roomNamePoint(dr, derived);
  return openParts.get(dr) || null;
}

// Where a room's name block (bw × bh world mm, as drawn) goes near `start` when it may not stay there:
// the nearest spot inside `poly` (margin from its outline) clear of the obstacles (world boxes, grown by
// pad; one with `points`, a door's swing, by that outline) and leaving each group free (groups: the spots
// of one window / door label, openingLabelSpots; at least one of them clear of the name): moved first
// straight across the room's largest open part (opts.part: the short way of a strip, so the name keeps
// the middle of the strip's length), then along it, then the nearest grid spot (findFreeSpot). Along a
// line the free places are intervals, ended by an obstacle, a label spot, the outline or a corner of it:
// those ends are tried, nearest first.
// opts.tries: [{ obstacles, groups, pad, margin }] tried in order at each of those three steps (a wider
// gap from the labels first, so the name and a label do not read as one block, then the plain one);
// default one try of (obstacles, opts.groups, opts.pad, opts.margin). opts.moves: which steps, in order
// (default ['across', 'along', 'grid']); opts.alongReach: the farthest an 'along' move goes from start,
// as a share of the open part's length. opts.tie (world mm, default NAME_SPOT_TIE_MM): two places whose
// distances from start differ by less than this are as near, and the one with the smaller coordinate
// (above / left) is tried first. A name centred over a window label had a place just above it and one
// just below, equally near; the solve's rounding chose, so typing a value in another room moved the
// '베란다' name from above its window label to below it and back (checker 2026-10-25, 치수선 없이).
// → { x, y } | null (no clear spot)
export function nameSpotClear(poly, start, bw, bh, obstacles, opts = {}) {
  if (!poly || !start) return null;
  const part = opts.part || null;
  const tie = opts.tie > 0 ? opts.tie : NAME_SPOT_TIE_MM;
  const tries = (Array.isArray(opts.tries) && opts.tries.length ? opts.tries : [{}]).map((t) => ({
    obstacles: Array.isArray(t.obstacles) ? t.obstacles : obstacles || [],
    groups: (Array.isArray(t.groups) ? t.groups : opts.groups || []).filter((g) => Array.isArray(g) && g.length),
    pad: t.pad > 0 ? t.pad : (opts.pad > 0 ? opts.pad : 0),
    margin: t.margin > 0 ? t.margin : (opts.margin > 0 ? opts.margin : 0),
  }));
  const fits = (c, t) => {
    if (!boxInPolygon(poly, c, bw, bh, t.margin)) return false;
    const box = { minX: c.x - bw / 2, minY: c.y - bh / 2, maxX: c.x + bw / 2, maxY: c.y + bh / 2 };
    if (obstacleCost(box, t.obstacles, t.pad) > LABEL_COST_EPS) return false;
    return t.groups.every((g) => g.some((s) => spotOverlap(box, s, t.pad) <= LABEL_COST_EPS));
  };
  for (const t of tries) if (fits(start, t)) return { x: start.x, y: start.y };
  const slide = (axis, t, reach = Infinity) => {
    const other = axis === 'y' ? 'x' : 'y';
    const half = (axis === 'y' ? bh : bw) / 2, halfO = (axis === 'y' ? bw : bh) / 2;
    const [lo, hi] = axis === 'y' ? ['minY', 'maxY'] : ['minX', 'maxX'];
    const [loO, hiO] = axis === 'y' ? ['minX', 'maxX'] : ['minY', 'maxY'];
    const e = 0.01;
    const vals = [];
    for (const ob of t.obstacles.concat(spotBoxes(t.groups))) {
      if (ob[hiO] + t.pad <= start[other] - halfO || ob[loO] - t.pad >= start[other] + halfO) continue;
      vals.push(ob[lo] - t.pad - half - e, ob[hi] + t.pad + half + e);
    }
    for (const q of poly) vals.push(q[axis] - t.margin - half - e, q[axis] + t.margin + half + e);
    vals.sort((a, b) => {
      const d = Math.abs(a - start[axis]) - Math.abs(b - start[axis]);
      return Math.abs(d) <= tie ? a - b : d;
    });
    for (const v of vals) {
      if (Math.abs(v - start[axis]) > reach) break;
      const c = axis === 'y' ? { x: start.x, y: v } : { x: v, y: start.y };
      if (fits(c, t)) return c;
    }
    return null;
  };
  const acrossY = !part || part.x1 - part.x0 >= part.y1 - part.y0;
  const moves = Array.isArray(opts.moves) ? opts.moves : ['across', 'along', 'grid'];
  for (const move of moves) {
    if (move === 'grid') {
      for (const t of tries) {
        // The grid knows plain obstacles: every label's spots count there (then the check above).
        const g = findFreeSpot(poly, bw, bh, start, t.obstacles.concat(spotBoxes(t.groups)), { margin: t.margin, pad: t.pad, step: opts.step, centre: true, clearOnly: true });
        if (g.cost <= LABEL_COST_EPS && fits(g, t)) return { x: g.x, y: g.y };
      }
      continue;
    }
    const axis = (move === 'across') === acrossY ? 'y' : 'x';
    // Along: no further from the middle than opts.alongReach of the open part's length (a name is not
    // pushed to an end of its strip again).
    const reach = move === 'along' && part && opts.alongReach > 0
      ? opts.alongReach * (axis === 'x' ? part.x1 - part.x0 : part.y1 - part.y0) : Infinity;
    for (const t of tries) {
      const s = slide(axis, t, reach);
      if (s) return s;
    }
  }
  return null;
}

// Sides to try for an opening label, best room first, each with the room polygon and id (null = outside):
// the room the opening is written into (anchor.roomId), else the larger real room.
function normalOrder(anchor, derivedData) {
  const n1 = { x: -anchor.dir.y, y: anchor.dir.x }, n2 = { x: anchor.dir.y, y: -anchor.dir.x };
  const probe = 200;
  const roomAt = (n) => {
    const q = { x: anchor.point.x + n.x * probe, y: anchor.point.y + n.y * probe };
    let best = null;
    for (const dr of derivedData.rooms) {
      if (dr.face && pointInPolygon(q, dr.face.points) && (!best || dr.area < best.area)) best = dr;
    }
    return best;
  };
  const sides = [{ ...n1, dr: roomAt(n1) }, { ...n2, dr: roomAt(n2) }];
  const score = (s) => {
    if (!s.dr) return -1;
    if (anchor.roomId && s.dr.roomId === anchor.roomId) return 1e12;
    return (s.dr.room && s.dr.room.notRoom ? 0 : 1e9) + (s.dr.area || 0) / 1e3;
  };
  sides.sort((p, q) => score(q) - score(p));
  return sides.map((s) => ({ x: s.x, y: s.y, poly: s.dr ? s.dr.face.points : null, roomId: s.dr ? s.dr.roomId : null }));
}

// The spots over its opening of every window / door label written inside a room (placeLabels
// placeOpening's first candidates: full size, on the side it is written first, centred over the opening,
// then shifted by a quarter / half of its width; only those inside the room's inner faces), for that
// room's name to leave at least one of them free where it can (user 2026-10-25: centred in its strip,
// the '베란다1' name covered every spot of the 'AL단창 2520*1050' label, which went past the end of its
// window). Labels moved by hand are left out. opts: as placeLabels (fonts.opening, worldPerUnit,
// worldPerPaperMM, measure, screen: the screen's spots, beyond a door's swing as placeLabels opts.screen).
// → [{ id, roomId, spots: [{ minX, minY, maxX, maxY }] }] (world mm)
export function openingLabelSpots(project, derived, opts = {}) {
  const out = [];
  if (!project || !derived || !Array.isArray(derived.rooms)) return out;
  const size = (opts.fonts && opts.fonts.opening) || 8.8;
  const wpu = opts.worldPerUnit > 0 ? opts.worldPerUnit : 1;
  const wppm = opts.worldPerPaperMM > 0 ? opts.worldPerPaperMM : 60;
  const measure = typeof opts.measure === 'function' ? opts.measure : estimateTextWidth;
  const offsets = project.labelOffsets || {};
  const gap = LABEL_GAP_MM * wppm;
  const inner = new Map();   // roomId → its inner faces (roomInnerPolygon) or outline
  for (const o of project.openings || []) {
    if (!o || offsets[`opening:${o.id}`]) continue;
    const text = String(safeCall(labelHooks.labelOf, o) || '').trim();
    if (!text) continue;
    const geo = openingLabelGeometry(o, project, derived);
    if (!geo) continue;
    const { anchor } = geo;
    const n = normalOrder(anchor, derived)[0];
    if (!n || !n.poly || !n.roomId) continue;
    // As placeOpening: one line along a horizontal wall; turned on two lines along a vertical one; along a
    // diagonal wall, one line turned with it.
    const horizontal = Math.abs(anchor.dir.x) >= Math.abs(anchor.dir.y);
    const slanted = Math.abs(anchor.dir.x) > 1e-3 && Math.abs(anchor.dir.y) > 1e-3;
    const parts = horizontal || slanted ? [text] : splitOpeningLabel(text);
    const w = Math.max(...parts.map((t) => measure(t, size, 'normal'))) * wpu;
    const h = parts.length * size * LINE_HEIGHT * wpu;
    const bw = horizontal ? w : h, bh = horizontal ? h : w;
    const acrossHalf = slanted ? h / 2 : (Math.abs(n.x) * bw + Math.abs(n.y) * bh) / 2;
    const alongHalf = slanted ? w / 2 : (Math.abs(anchor.dir.x) * bw + Math.abs(anchor.dir.y) * bh) / 2;
    if (!inner.has(n.roomId)) {
      const dr = derived.rooms.find((r) => r.roomId === n.roomId);
      let poly = null;
      try { poly = dr ? roomInnerPolygon(dr, project, derived) : null; } catch (_) { poly = null; }
      inner.set(n.roomId, poly || (dr && dr.face && dr.face.points) || null);
    }
    const poly = inner.get(n.roomId);
    if (!poly) continue;
    const W = anchor.width || 0;
    const spots = [];
    for (const s of [0, W / 4, -W / 4, W / 2, -W / 2]) {
      if (s !== 0 && Math.abs(s) < 1) continue;
      const d = (opts.screen ? geo.clearance(n, s - alongHalf, s + alongHalf) : geo.face(n)) + gap + acrossHalf;
      const c = { x: anchor.point.x + n.x * d + anchor.dir.x * s, y: anchor.point.y + n.y * d + anchor.dir.y * s };
      // Only spots inside the room's inner faces: one across a wall is not where the label goes (the
      // turned label of the 430 mm 베란다1 step window is longer than its wall).
      if (slanted) {
        const rot = (uprightAngle(anchor.dir) * 180) / Math.PI, t = turnedShape(c.x, c.y, rot, w, h);
        if (t.shape[0].concat(c).every((q) => pointInPolygon(q, poly))) spots.push({ ...aabb(c.x, c.y, w, h, rot), parts: t.parts });
      } else if (boxInPolygon(poly, c, bw, bh, 0)) spots.push({ minX: c.x - bw / 2, minY: c.y - bh / 2, maxX: c.x + bw / 2, maxY: c.y + bh / 2 });
    }
    if (spots.length) out.push({ id: o.id, roomId: n.roomId, spots });
  }
  return out;
}

// The spots (openingLabelSpots) of the labels written inside room roomId, each grown by pad. → [[box]] (a spot
// written along a diagonal wall with its parts, grown too)
export function labelSpotGroups(list, roomId, pad = 0) {
  const grown = (s) => ({ minX: s.minX - pad, minY: s.minY - pad, maxX: s.maxX + pad, maxY: s.maxY + pad });
  return (list || []).filter((l) => l.roomId === roomId)
    .map((l) => l.spots.map((s) => (s.parts ? { ...grown(s), parts: s.parts.map(grown) } : grown(s))));
}

// Does a name box take every spot of some label (groups, labelSpotGroups) or lie on an obstacle (a door's
// swing, by its outline)? → bool
export function nameTakesLabelSpots(box, avoid) {
  if (!avoid) return false;
  if (obstacleCost(box, avoid.obstacles || []) > LABEL_COST_EPS) return true;
  return (avoid.groups || []).some((g) => g.every((s) => spotOverlap(box, s) > LABEL_COST_EPS));
}

// A project with one label moved (or reset), as the command stores it; also used for the live preview
// of a drag. move = { key: 'room:<id>' | 'opening:<id>' | 'fixture:<id>' | 'dim:<key>' | null,
//   offset: { dx, dy } (paper mm) | null (back to automatic) | undefined (unchanged),
//   dimRow: { measureId, row: integer >= 0 | null } (a dimension moved to another row) | undefined }
// → the new project, or null when nothing changes.
export function applyLabelMove(project, move) {
  if (!project || !move) return null;
  let next = project;
  if (move.key && move.offset !== undefined) {
    const cur = project.labelOffsets || {};
    if (move.offset === null) {
      if (move.key in cur) {
        const lo = { ...cur };
        delete lo[move.key];
        next = { ...next, labelOffsets: lo };
      }
    } else {
      const dx = Math.round((Number(move.offset.dx) || 0) * 100) / 100;
      const dy = Math.round((Number(move.offset.dy) || 0) * 100) / 100;
      const old = cur[move.key];
      if (!old || old.dx !== dx || old.dy !== dy) next = { ...next, labelOffsets: { ...cur, [move.key]: { dx, dy } } };
    }
  }
  if (move.dimRow && move.dimRow.measureId) {
    const id = move.dimRow.measureId;
    const list = (project.dimOverrides || []).filter((o) => o && o.measureId !== id);
    const old = (project.dimOverrides || []).find((o) => o && o.measureId === id) || null;
    const row = move.dimRow.row;
    const entry = { ...(old || {}), measureId: id };
    if (row == null) delete entry.row;
    else if (Number.isInteger(row) && row >= 0) entry.row = row;
    const empty = Object.keys(entry).length === 1;
    const same = old ? JSON.stringify(old) === JSON.stringify(entry) : empty;
    if (!same) next = { ...next, dimOverrides: empty ? list : [...list, entry] };
  }
  return next === project ? null : next;
}

// Store commands (one undo step each, no re-derive: only the layout of the text changes):
//   store.moveLabel(move)        see applyLabelMove (a dimension's row and its offset in one step)
//   store.resetLabel(key, measureId?)   the label back to its automatic place (and the dimension to its
//                                       automatic row)
// → true when something changed.
export function installLabelCommands(DocStore) {
  const proto = DocStore.prototype;
  if (proto.moveLabel) return;
  proto.moveLabel = function moveLabel(move) {
    return this._commit('moveLabel', (p) => applyLabelMove(p, move), { rederive: false, detail: { key: move && move.key } });
  };
  proto.resetLabel = function resetLabel(key, measureId = null) {
    return this.moveLabel({ key, offset: null, dimRow: measureId ? { measureId, row: null } : undefined });
  };
}

// Texts moved by hand keep their place when a re-derive reshapes the plan (review 예시 세대 A #22: a room name
// moved on the sketch, before the values, sat 0.6 m away from that spot after them). Offsets are paper
// mm at the automatic print scale from the text's base point, and both change with the values: the
// sketch prints at 1:75 / 1:50 / 1:150, the measured plan at 1:60, and the room's label point moves
// with its shape. So
//   - a room name keeps its relative place in its room's follow box (follow.room, fixtures.js
//     planFollower): the spot it was moved to is kept as a placement anchor (review 예시 세대 A round 2),
//       labelOffsets['room:<id>'].pin = { u, v, dx, dy }
//     (u, v) = that spot in the room's box, taken in the plan as it was when the name was moved there;
//     dx, dy = the offset the anchor belongs to (a later move writes a new offset and so leaves it
//     behind; a file reopened without it gets one the same way). Each re-derive puts the spot at (u, v)
//     of the room's box in the NEW plan and writes the offset as that spot seen from the new label point
//     at the new scale, so the result depends only on the final plan, not on the order of the values;
//   - a window / door or fixture text keeps its distance from its object in world mm (its base point
//     moves with the object; the offset only follows the change of print scale, as for 도면 돌리기);
//   - the title (a page position) and dimension offsets (along their line) are left alone.
// A room whose corners the edit changed is followed once by the scale only, and its anchor dropped.
// prev / next: the states before and after ({ project, derived }); scale0 / scale1: their automatic
// print scales (world mm per paper mm); follow: planFollower(prev → next) | null.
// → the next project with the offsets moved, or null when nothing changes
export function followMovedLabels(prev, next, scale0, scale1, follow) {
  const offs = next && next.project && next.project.labelOffsets;
  if (!offs || !(scale0 > 0) || !(scale1 > 0)) return null;
  const out = {};
  let changed = false;
  for (const [key, v] of Object.entries(offs)) {
    out[key] = v;
    if (!v || key === 'title' || key.startsWith('dim:')) continue;
    const dx = Number(v.dx) || 0, dy = Number(v.dy) || 0;
    let nd = null, pin = null;
    const room = key.startsWith('room:');
    if (room && follow && prev && prev.project) {
      const m = follow.room(key.slice(5));
      const b1 = labelBase(next.project, next.derived, key);
      if (m && b1) {
        pin = roomLabelPin(v);
        if (!pin) {
          const b0 = labelBase(prev.project, prev.derived, key);
          const w0 = m.box0.maxX - m.box0.minX, h0 = m.box0.maxY - m.box0.minY;
          if (b0 && w0 > 1 && h0 > 1) {
            pin = { u: (b0.x + dx * scale0 - m.box0.minX) / w0, v: (b0.y + dy * scale0 - m.box0.minY) / h0 };
          }
        }
        if (pin) {
          const at = { x: m.box1.minX + pin.u * (m.box1.maxX - m.box1.minX), y: m.box1.minY + pin.v * (m.box1.maxY - m.box1.minY) };
          nd = { dx: (at.x - b1.x) / scale1, dy: (at.y - b1.y) / scale1 };
        }
      }
    }
    if (!nd && Math.abs(scale0 - scale1) > 1e-9) nd = { dx: (dx * scale0) / scale1, dy: (dy * scale0) / scale1 };
    if (!nd) {
      if (room && v.pin != null && !pin) { out[key] = withoutPin(v); changed = true; }
      continue;
    }
    const r = { ...v, dx: Math.round(nd.dx * 100) / 100, dy: Math.round(nd.dy * 100) / 100 };
    if (r.dx === Number(v.dx) && r.dy === Number(v.dy)) {
      // Not moved: an anchor taken just now is not stored yet; one that no longer applies goes.
      if (room && v.pin != null && !pin) { out[key] = withoutPin(v); changed = true; }
      continue;
    }
    if (pin) r.pin = { u: pin.u, v: pin.v, dx: r.dx, dy: r.dy };
    else delete r.pin;
    out[key] = r;
    changed = true;
  }
  return changed ? { ...next.project, labelOffsets: out } : null;
}

// The anchor of a moved room name while it belongs to the offset as it is. → { u, v } | null
export function roomLabelPin(v) {
  const p = v && v.pin;
  if (!p || typeof p !== 'object' || ![p.u, p.v, p.dx, p.dy].every((x) => typeof x === 'number' && isFinite(x))) return null;
  return p.dx === Number(v.dx) && p.dy === Number(v.dy) ? { u: p.u, v: p.v } : null;
}

function withoutPin(v) {
  const r = { ...v };
  delete r.pin;
  return r;
}

// 도면 돌리기 (ui/wiring.js rotate follower): a room name moved by hand stays at its turned WORLD spot
// (old label point + offset × old scale, turned with the plan) and its offset is written again from the
// new label point at the new scale. The label point of an L-shaped room can jump about 1 m when the
// plan turns (예시 세대 A 거실), so turning the offset vector alone moved the name, out of the room once.
// before / after: the states ({ project, derived }) before and after the turn (after.project holds the
// offsets as rotate.js turned them, and their turned anchors); scale0 / scale1: their automatic print
// scales; point: the turn of a world point. → the after project with those offsets, or null
export function turnMovedRoomLabels(before, after, scale0, scale1, point) {
  const offs0 = (before && before.project && before.project.labelOffsets) || {};
  const offs1 = after && after.project && after.project.labelOffsets;
  if (!offs1 || !(scale0 > 0) || !(scale1 > 0) || typeof point !== 'function') return null;
  const out = { ...offs1 };
  let changed = false;
  for (const [key, v0] of Object.entries(offs0)) {
    if (!key.startsWith('room:') || !v0 || !out[key]) continue;
    const b0 = labelBase(before.project, before.derived, key), b1 = labelBase(after.project, after.derived, key);
    if (!b0 || !b1) continue;
    const w = point({ x: b0.x + (Number(v0.dx) || 0) * scale0, y: b0.y + (Number(v0.dy) || 0) * scale0 });
    const v1 = out[key];
    const r = { ...v1, dx: Math.round(((w.x - b1.x) / scale1) * 100) / 100, dy: Math.round(((w.y - b1.y) / scale1) * 100) / 100 };
    // The anchor rotate.js turned with the plan still belongs to this name (now at its new offset).
    const pin = roomLabelPin(v1);
    if (pin) r.pin = { u: pin.u, v: pin.v, dx: r.dx, dy: r.dy };
    else delete r.pin;
    if (JSON.stringify(r) === JSON.stringify(v1)) continue;
    out[key] = r;
    changed = true;
  }
  return changed ? { ...after.project, labelOffsets: out } : null;
}

// True when the label (or the dimension) was moved by hand.
export function isLabelMoved(project, key, measureId = null) {
  if (!project) return false;
  if (key && project.labelOffsets && project.labelOffsets[key]) return true;
  if (measureId) {
    const o = (project.dimOverrides || []).find((x) => x && x.measureId === measureId);
    if (o && Number.isInteger(o.row)) return true;
  }
  return false;
}

// ---- placement -----------------------------------------------------------------------------------

// opts: { fonts: { name, height, opening, fixture } (font units), worldPerUnit, worldPerPaperMM,
//         measure(text, size, weight) → font units, include: { rooms, openings, fixtures },
//         obstacles: [{ minX, minY, maxX, maxY }] world boxes opening labels avoid (dimensions),
//         fixtureBoxes: obstacle boxes of the fixtures and the lights (default labelFixtureBoxes(project,
//         worldPerPaperMM): the lights at their printed size),
//         offsetWorldPerPaperMM: world mm per paper mm for the manual offsets (paper: the automatic
//         print scale, also when the user picked another one; default worldPerPaperMM),
//         nameObstacles: world boxes the names of rooms with a diagonal side keep clear of,
//         fixtureInner: { gap, line } world mm of the plain boxes' inner outline (null: none; the
//         label keeps inside that line where it is drawn, see fixtureInnerLineShown),
//         thinLines: world segments [[p, q]] (or [{ a, b }]) of thin drawn lines the opening labels
//         keep off where they can, e.g. the dimension extension lines (the 구역 나누기 선 always count),
//         withCandidates, extraDepth: screen only (see the header); screen: the editor's own window / door
//         spots (below) }
// Paper mm a room's name block keeps from the room's inner faces when it has to be fitted (rooms with a
// diagonal side always; other rooms when the block does not fit where it stands).
const ROOM_NAME_WALL_CLEAR_MM = 0.8;
// How far a room name moves along its room's largest open part (from its middle, as a share of the
// part's length) to leave a window / door label a spot over its opening (placeRoom, nameSpotClear).
const NAME_ALONG_REACH = 0.25;

export function placeLabels(project, derived, opts = {}) {
  if (!project || !derived || !Array.isArray(derived.rooms)) return [];
  const fonts = { name: 12.3, height: 8.8, opening: 8.8, fixture: 8.8, ...(opts.fonts || {}) };
  const wpu = opts.worldPerUnit > 0 ? opts.worldPerUnit : 1;
  const wppm = opts.worldPerPaperMM > 0 ? opts.worldPerPaperMM : 60;
  // Offsets are paper mm at the AUTOMATIC print scale (what the screen uses), so a label moved on the
  // screen lands on the same spot of the plan at a scale chosen by hand too.
  const offScale = opts.offsetWorldPerPaperMM > 0 ? opts.offsetWorldPerPaperMM : wppm;
  const measure = typeof opts.measure === 'function' ? opts.measure : estimateTextWidth;
  const include = { rooms: true, openings: true, fixtures: true, ...(opts.include || {}) };
  const offsets = project.labelOffsets || {};
  const walls = wallPolygons(project, derived);
  const bounds = planOuterBounds(project, derived, walls);
  const wallBoxes = walls.filter((w) => w.orient !== 'd').map((w) => w.box);
  // Diagonal walls by their outline (their bounding box would cover the rooms beside them).
  const diagWalls = walls.filter((w) => w.orient === 'd').map((w) => w.points);
  // Paper: the finish layers are printed black with their walls (ui/output.js), so a window / door label keeps off
  // them as off a wall, those at least LABEL_FINISH_PAPER_MM thick as 치수선 없이 does (ui/render.js; round 4: 예시 세대 A
  // turned, '목문 800*2000' lay on the 화장실's tile layer, 4.4 mm²; C4 turned, '방화문 900*2100' 0.6 mm²). Their own
  // wall's layer is in their face already (openingLabelGeometry). Not on the screen (its rules before round 3).
  if (!opts.screen && include.openings) {
    let fins = [];
    try { fins = finishPolygons(project, derived); } catch (_) { fins = []; }
    for (const f of fins) {
      const pts = f && f.points;
      if (!Array.isArray(pts) || pts.length < 4) continue;
      const [a, b, , d] = pts;
      const depth = Math.abs((b.x - a.x) * (d.y - a.y) - (b.y - a.y) * (d.x - a.x)) / (Math.hypot(b.x - a.x, b.y - a.y) || 1);
      if (!(depth >= LABEL_FINISH_PAPER_MM * wppm)) continue;
      const bb = boxOf(pts);
      const upright = pts.every((q) => [bb.minX, bb.maxX].some((x) => Math.abs(q.x - x) < 0.5) && [bb.minY, bb.maxY].some((y) => Math.abs(q.y - y) < 0.5));
      if (upright) wallBoxes.push(bb); else diagWalls.push(pts);
    }
  }
  const nameObstacles = Array.isArray(opts.nameObstacles) ? opts.nameObstacles.filter(Boolean) : [];
  // Boxes (world mm) the labels should keep clear of, e.g. the printed dimension numbers and lines.
  const obstacles = Array.isArray(opts.obstacles) ? opts.obstacles.filter(Boolean) : [];
  // Fixtures, columns and stairs: no text on them (columns are solid black); lights the same (labelFixtureBoxes).
  const fixtureBoxes = Array.isArray(opts.fixtureBoxes) ? opts.fixtureBoxes : labelFixtureBoxes(project, wppm);
  // Thin lines (THIN_LINE_PAPER_MM): every 구역 나누기 선, and opts.thinLines (world segments [[p, q]] or
  // [{ a, b }]: the dimension extension lines on paper, ui/output.js).
  const nodeAt = new Map((project.nodes || []).map((nd) => [nd.id, nd]));
  const asSeg = (s) => (Array.isArray(s) ? s : s && [s.a, s.b]);
  const thinLines = (project.edges || []).filter((e) => e.kind === 'divider').map((e) => [nodeAt.get(e.a), nodeAt.get(e.b)])
    .concat((Array.isArray(opts.thinLines) ? opts.thinLines : []).map(asSeg))
    .filter((s) => s && s[0] && s[1] && isFinite(s[0].x) && isFinite(s[0].y) && isFinite(s[1].x) && isFinite(s[1].y));
  const thinHalf = (THIN_LINE_PAPER_MM / 2) * wppm;
  const thinCost = (box) => {
    if (!thinLines.length) return 0;
    const g = { minX: box.minX - thinHalf, minY: box.minY - thinHalf, maxX: box.maxX + thinHalf, maxY: box.maxY + thinHalf };
    return thinLines.reduce((s, [a, b]) => s + segmentLengthInBox(a, b, g) * 2 * thinHalf, 0);
  };
  // Every opening's label geometry: a label must not sit where it reads as ANOTHER opening's (checker
  // 2026-10-24: past the end of a 다용도실 door its label lay over the 화장실 door next to it).
  const geos = include.openings
    ? (project.openings || []).map((o) => ({ id: o.id, g: openingLabelGeometry(o, project, derived) })).filter((x) => x.g)
    : [];
  const withCands = !!opts.withCandidates;
  // The editor's screen (ui/render.js, not 치수선 없이) keeps its window / door spots as they were before the rules
  // for texts over lines (user 2026-11-01: the screen keeps its rules; round 4: on the screen the door labels at the
  // wall face lay over their own swings on the per-side values' line, 'PVC이중창 1500*1200 현관문 900*2100' and
  // '방화문 900*2100 5275' read as one text, and the room names gave up their H for those spots): on the side a
  // hinged door opens into every spot lies beyond the swing wherever the label lies over it (clearance), a stacked
  // spot only where it reaches past the swing.
  const screen = !!opts.screen;
  // The swings of the hinged doors, for the screen only (label.avoid: ui/render.js keeps a window / door
  // label off the other doors' arcs there where it can); on paper a text may lie over a swing.
  const swings = include.openings && withCands ? doorSwingShapes(project, derived) : [];
  // Paper and 치수선 없이: the same swings, for a label that would read as another door's (placeOpening misleads).
  let paperSwings = null;
  const swingsOf = () => {
    if (!paperSwings) paperSwings = !include.openings || screen ? [] : withCands ? swings : doorSwingShapes(project, derived);
    return paperSwings;
  };
  const fixtureInner = opts.fixtureInner && opts.fixtureInner.gap > 0 ? opts.fixtureInner : null;
  // Extra distances from the wall for window / door spots (screen): a number or a list.
  const depths = [0].concat((Array.isArray(opts.extraDepth) ? opts.extraDepth : [opts.extraDepth]).filter((v) => v > 0));
  const placed = [];
  const roomFits = new Map();
  let spotList = null;   // openingLabelSpots, when a room name first needs them (nameAvoid)
  const width = (text, size, weight) => measure(text, size, weight) * wpu; // → world mm
  const block = (lines) => ({
    w: Math.max(0, ...lines.map((l) => width(l.text, l.size, l.weight))),
    h: lines.reduce((s, l) => s + l.size * LINE_HEIGHT * wpu, 0),
  });
  // A label moved by hand sits at its base point + the offset (paper mm × print scale). → label
  const settle = (label) => {
    const off = offsets[label.key];
    if (off) {
      const base = label.base || { x: label.x, y: label.y };
      label.x = base.x + (Number(off.dx) || 0) * offScale;
      label.y = base.y + (Number(off.dy) || 0) * offScale;
      label.moved = true;
    }
    label.box = aabb(label.x, label.y, label.w, label.h, label.rot);
    if (withCands && (label.moved || !label.cands)) {
      label.cands = [{ x: label.x, y: label.y, rot: label.rot, lines: label.lines, w: label.w, h: label.h, box: label.box, ...(turnedRot(label.rot) ? turnedShape(label.x, label.y, label.rot, label.w, label.h) : null) }];
    }
    if (turnedRot(label.rot)) Object.assign(label, turnedShape(label.x, label.y, label.rot, label.w, label.h));
    return label;
  };
  const finish = (label) => {
    placed.push(settle(label));
    return label;
  };
  const cand = (x, y, rot, lines, b, attached, extra = null) => {
    const c = { x, y, rot, lines, w: b.w, h: b.h, box: aabb(x, y, b.w, b.h, rot) };
    if (turnedRot(rot)) Object.assign(c, turnedShape(x, y, rot, b.w, b.h));
    if (attached !== undefined) c.attached = attached;
    if (extra) Object.assign(c, extra);
    return c;
  };

  // Texts over lines (see the header): a fixture's middle (fixtureCore) and its own label are kept clear of
  // like a wall or another text, its outline only a little; the labels go last, but each depends on its
  // fixture alone, so where they will be is known now.
  const cores = fixtureBoxes.filter((f) => !f.column).map((f) => fixtureCore(f, wppm));
  const fixtureTexts = include.fixtures ? (project.fixtures || []).map(fixtureLabel).filter(Boolean) : [];
  // For a room name where nothing is clear (findFreeSpot's least overlap): the middle and the label as much
  // as a dimension number (1×), the outline FIXTURE_OUTLINE_COST, a column as before (100×).
  const nameFixtures = fixtureBoxes.map((f) => (f.column ? f : { ...f, weight: FIXTURE_OUTLINE_COST })).concat(cores, fixtureTexts.map((l) => l.box));
  // For a window / door label (placeOpening's least overlap): a column 50×, the outline FIXTURE_OUTLINE_COST,
  // the middle 4× (as a wall), the fixture's label 2× (as another label, grown by pad as those).
  // lines = false (crowded spots over thin lines, placeOpening crowdedSpot): a fixture's outline band costs nothing.
  const fixtureCost = (box, pad = 0, lines = true) => fixtureBoxes.reduce((s, ob) => s + (ob.column ? 50 : lines ? FIXTURE_OUTLINE_COST : 0) * overlapArea(box, ob), 0)
    + cores.reduce((s, ob) => s + 4 * overlapArea(box, ob), 0)
    + fixtureTexts.reduce((s, l) => s + 2 * overlapArea(box, l.box, pad), 0);

  // A light in one room never moves another room's name (user 2026-12-18): a name keeps off the lights in its own
  // room (the smallest room around the light's middle) and in no room, not those of the other rooms. Without lights
  // the lists are the same arrays.
  const lightRoomOf = new Map();
  if (fixtureBoxes.some((f) => f.light)) {
    const byArea = derived.rooms.filter((x) => x && x.face && Array.isArray(x.face.points)).sort((a, b) => Math.abs(a.area || 0) - Math.abs(b.area || 0));
    for (const f of fixtureBoxes) {
      if (!f.light) continue;
      const c = { x: (f.minX + f.maxX) / 2, y: (f.minY + f.maxY) / 2 };
      const r = byArea.find((x) => pointInPolygon(c, x.face.points));
      lightRoomOf.set(f.id, r ? r.roomId : null);
    }
  }
  const otherRoomsLight = (f, dr) => !!f.light && lightRoomOf.get(f.id) != null && lightRoomOf.get(f.id) !== dr.roomId;
  const forRoom = (list, dr) => (lightRoomOf.size && list.some((f) => otherRoomsLight(f, dr)) ? list.filter((f) => !otherRoomsLight(f, dr)) : list);

  if (include.rooms) for (const dr of derived.rooms) placeRoom(dr);
  if (include.openings) placeOpenings((project.openings || []).filter(Boolean));
  placed.push(...fixtureTexts);
  return placed;

  // Window / door labels, each taking its first clear spot in the project's order. On paper, a label that
  // finds none and is written across another label (the least-overlap fallback) may have lost its spot
  // to an earlier one that had another (final check 2026-10-25: once a room name made room, an earlier
  // 'AL이중창 1175*1700' took the spot inside 다용도실 and '미서기문 1475*2100' was written across it,
  // where before the window had stood clear outside). Then the labels are placed again with those first
  // (the latest ones first), up to OPENING_REPLACE_PASSES times while some still fall back, and the
  // arrangement with the fewest labels written across another label (then the least overlap of
  // anything) is kept; the first one on a tie. The screen picks among the candidates itself (ui/render.js).
  function placeOpenings(list) {
    const n0 = placed.length;
    const names = () => placed.slice(0, n0).map((l) => ({ l, s: { x: l.x, y: l.y, lines: l.lines, w: l.w, h: l.h, box: l.box, cands: l.cands } }));
    const before = withCands ? null : names();
    let fell = [];
    for (const o of list) placeOpening(o, withCands ? null : fell);
    if (withCands || !fell.length) return;
    const keep = () => ({ labels: placed.slice(n0), names: names(), score: arrangementScore(n0) });
    let best = keep(), ahead = [];
    for (let pass = 0; pass < OPENING_REPLACE_PASSES && fell.length; pass++) {
      ahead = fell.concat(ahead.filter((id) => !fell.includes(id)));
      placed.length = n0;
      for (const { l, s } of before) Object.assign(l, s);
      const first = new Set(ahead);
      const order = ahead.map((id) => list.find((x) => x.id === id)).filter(Boolean).concat(list.filter((x) => !first.has(x.id)));
      fell = [];
      for (const o of order) placeOpening(o, fell);
      const now = keep();
      if (now.score.across < best.score.across || (now.score.across === best.score.across && now.score.cost < best.score.cost - LABEL_COST_EPS)) best = now;
      if (!best.score.across) break;
    }
    const at = new Map(list.map((o, i) => [o.id, i]));
    placed.length = n0;
    for (const { l, s } of best.names) Object.assign(l, s);
    placed.push(...best.labels.slice().sort((a, b) => at.get(a.refId) - at.get(b.refId)));
  }

  // The window / door labels placed after placed[n0]: how many are written across another label, and
  // what they overlap in all (weighted as placeOpening's least-overlap fallback). → { across, cost }
  function arrangementScore(n0) {
    let across = 0, cost = 0;
    for (const l of placed.slice(n0)) {
      if (l.kind !== 'opening') continue;
      const texts = placed.reduce((s, x) => s + (x === l ? 0 : labelsOverlap(l, x)), 0);
      if (texts > LABEL_COST_EPS) across++;
      cost += 2 * texts + boxesOf(l).reduce((s, q) => s + openingClutter(q), 0);
    }
    return { across, cost };
  }

  // What a window / door label box overlaps besides the other labels: walls (4×), dimension numbers (4×),
  // fixtures (fixtureCost), as placeOpening counts it.
  function openingClutter(box) {
    return wallBoxes.reduce((s, w) => s + 4 * overlapArea(box, w), 0)
      + diagWalls.reduce((s, w) => s + 4 * polygonBoxArea(w, box), 0)
      + obstacles.reduce((s, ob) => s + 4 * overlapArea(box, ob), 0)
      + fixtureCost(box);
  }

  function placeRoom(dr) {
    const room = dr.room;
    if (!room || !room.name || !dr.labelPoint || !dr.face) return;
    const notRoom = !!room.notRoom;
    const key = `room:${dr.roomId}`;
    // The fixtures and lights this name keeps off (not the lights of the other rooms).
    const roomFixtures = forRoom(fixtureBoxes, dr);
    // base: the point a name moved by hand is measured from (the label point); p: where the name starts
    // out, the middle of the room's largest open part (roomNamePoint; user 2026-10-25: '베란다1' sat
    // against the end wall of its long strip).
    const base = roomBasePoint(dr);
    const p = offsets[key] ? base : (roomNamePoint(dr, derived) || base);
    const margin = 2 * 80 + 1 * wppm; // inner wall faces plus about 1 paper mm
    // A scan exactly through a corner can miss; retry a hair off it.
    const scan = (axis) => scanExtent(dr.face.points, p, axis)
      || scanExtent(dr.face.points, { x: p.x + 0.37, y: p.y + 0.37 }, axis);
    const ex = scan('x'), ey = scan('y');
    const availW = ex ? ex[1] - ex[0] - margin : Infinity;
    const availH = ey ? ey[1] - ey[0] - margin : Infinity;
    const baseSize = notRoom ? fonts.fixture : fonts.name;
    const color = LABEL_COLORS.name;
    let rot = 0;
    let avail = availW;
    const nameW = width(room.name, baseSize);
    // 실 아님 spaces: turn when that fits better (옷장 700 wide, 3570 tall).
    // A tall narrow space reads vertically even when the name would just squeeze in across it (the
    // available width counts thin walls only; next to a thick wall a "just fitting" name touches it).
    if (notRoom && availH > availW && (nameW > availW || (availH > 2 * availW && nameW > 0.6 * availW))) {
      rot = -90;
      avail = availH;
    }
    let names = [room.name];
    let size = baseSize;
    if (nameW > avail) {
      const k = Math.max(MIN_NAME_SCALE, avail / nameW);
      size = baseSize * k;
      if (nameW * k > avail) {
        names = wrapName(room.name);
        const wMax = Math.max(...names.map((t) => width(t, baseSize)));
        size = baseSize * Math.max(MIN_NAME_SCALE, Math.min(1, avail / wMax));
      }
    }
    const lines = names.map((text) => ({ text, size, color, weight: 'normal' }));
    if (!notRoom && room.height != null && room.height !== '' && isFinite(Number(room.height))) {
      const hText = `H: ${Math.round(Number(room.height))}`;
      const hw = width(hText, fonts.height);
      const hs = hw > avail ? fonts.height * Math.max(MIN_NAME_SCALE, avail / hw) : fonts.height;
      lines.push({ text: hText, size: hs, color: LABEL_COLORS.height, weight: 'normal' });
    }
    let b = block(lines);
    // What makeRoomFor needs to place this name again (the lines before any fitting).
    roomFits.set(key, { dr, room, notRoom, rot, baseSize, color, lines0: lines.slice(), p });
    // On a fixture, column or stair: the nearest free spot inside the room (a moved name stays put).
    let at = p;
    const slanted = (dr.sides || []).some((sd) => sd.orient === 'd');
    // The spots of this room's window / door labels over their openings: the name leaves one spot of each
    // label free where it finds a clear spot of the same size (nameAvoid).
    const avoid = offsets[key] ? [] : nameAvoid(dr);
    let cleared = false;   // moved off them (below): already inside the room off its walls
    if (slanted && !offsets[key]) {
      // A room with a diagonal side: the whole block inside, off the walls (see the header); at full size
      // off each label's first spot first.
      const extra = spotBoxes(avoid.map((g) => [g[0]]));
      const fit = (avoid.length && fitSlantedName(dr, room, notRoom, rot, baseSize, color, lines, p, { extra, clearOnly: true, fullOnly: true }))
        || fitSlantedName(dr, room, notRoom, rot, baseSize, color, lines, p);
      if (fit) { at = fit.at; lines.splice(0, lines.length, ...fit.lines); b = block(lines); }
    } else if (!offsets[key] && roomFixtures.length) {
      const box0 = aabb(p.x, p.y, b.w, b.h, rot);
      if (roomFixtures.some((ob) => hits(box0, ob))) {
        const bw = box0.maxX - box0.minX, bh = box0.maxY - box0.minY;
        at = findFreeSpot(dr.face.points, bw, bh, p, forRoom(nameFixtures, dr), { margin: 80, step: Math.max(bh / 3, 0.5 * wppm) });
        // Over a fixture's label even so (a text over a text): smaller or wrapped where that is clear (off the
        // first spot of each of the room's window / door labels where it can; A2's 드레스룸 between two 옷장s,
        // its name over both '옷장 1500', and A4's 보일러실 over the '보일러').
        if (obstacleCost(aabb(at.x, at.y, b.w, b.h, rot), fixtureTexts.map((l) => l.box)) > LABEL_COST_EPS) {
          const fit = (avoid.length && fitSlantedName(dr, room, notRoom, rot, baseSize, color, lines, p, { extra: spotBoxes(avoid.map((g) => [g[0]])), clearOnly: true }))
            || fitSlantedName(dr, room, notRoom, rot, baseSize, color, lines, p, { clearOnly: true });
          if (fit) { at = fit.at; lines.splice(0, lines.length, ...fit.lines); b = block(lines); }
        }
      }
    }
    // Still over a light of this room (a small room, no spot clear of it at this size): smaller or wrapped where that
    // is clear (the light and the name should both read; core/lights.js), off the first spot of each of the room's
    // window / door labels where it can; then closer to the walls, then with H as small as the name, down to 60 %, as
    // a narrow strip's name (a 1500 × 1800 화장실 at 1:100 with its light in the middle: above it at 60 %). None: it
    // stays as before.
    const ownLights = roomFixtures.filter((f) => f.light);
    if (!offsets[key] && ownLights.length && obstacleCost(aabb(at.x, at.y, b.w, b.h, rot), ownLights) > LABEL_COST_EPS) {
      const extra = avoid.length ? spotBoxes(avoid.map((g) => [g[0]])) : null;
      let fit = null;
      for (const o of [{}, { margin: 0.2 }, { margin: 0.2, tight: true }]) {
        fit = (extra && fitSlantedName(dr, room, notRoom, rot, baseSize, color, lines, p, { ...o, extra, clearOnly: true }))
          || fitSlantedName(dr, room, notRoom, rot, baseSize, color, lines, p, { ...o, clearOnly: true });
        if (fit) break;
      }
      if (fit) { at = fit.at; lines.splice(0, lines.length, ...fit.lines); b = block(lines); cleared = true; }
    }
    // A rectangular room's block that takes every spot of a label: the nearest spot that does not,
    // inside the room's inner faces off the walls, clear of the fixtures. First the same
    // size moved across the room's largest open part (in a strip the name keeps the middle of its length),
    // LABEL_GAP_MM from the label spots where it can (a name 0.5 mm above a window label in a 950 베란다
    // read as one block with it), then 0.5 mm, then 0.2 mm from the walls; then moved along it, no
    // further than NAME_ALONG_REACH from the middle and never closer than 0.8 mm to a wall (the name is
    // not squeezed against an end wall again); then smaller (85 %, 70 %, H at 85 % / 80 %) across, as a
    // name making room for a label (makeRoomFor; 예시 세대 A at 1:75: '베란다1' at 70 % in the middle of its strip
    // above 'AL단창 2520*1050', not squeezed against the 방1 wall). None: it stays (the labels find other
    // spots, as before). (A door's swing no longer moves it: until 2026-10-31 a name on one went along the
    // room as far as it took, then anywhere in it.)
    if (!slanted && avoid.length) {
      const box1 = aabb(at.x, at.y, b.w, b.h, rot);
      if (nameTakesLabelSpots(box1, { groups: avoid })) {
        const poly = roomInnerPolygon(dr, project, derived);
        const keep = roomFixtures.concat(nameObstacles);
        const wide = nameAvoid(dr, LABEL_GAP_MM * wppm), near = avoid;
        const m = ROOM_NAME_WALL_CLEAR_MM * wppm, m2 = 0.2 * wppm;
        const part = roomOpenPart(dr, derived);
        const tryAt = (ls, moves, tries, reach = NAME_ALONG_REACH) => {
          const bb = block(ls);
          const bx = aabb(at.x, at.y, bb.w, bb.h, rot);
          const bw = bx.maxX - bx.minX, bh = bx.maxY - bx.minY;
          return nameSpotClear(poly, at, bw, bh, keep, {
            part, moves, alongReach: reach, tie: NAME_SPOT_TIE_PAPER_MM * wppm,
            tries: tries.map(([groups, margin]) => ({ groups, margin })),
          });
        };
        let c = poly && (tryAt(lines, ['across'], [[wide, m], [wide, m2], [near, m], [near, m2]])
          || tryAt(lines, ['along'], [[wide, m], [near, m]]));
        if (poly && !c && !notRoom) {
          const hLine = lines.find((l) => l.color === LABEL_COLORS.height && /^H: /.test(l.text)) || null;
          for (const k of [0.85, MIN_NAME_SCALE]) {
            const ls = lines.filter((l) => l !== hLine).map((l) => ({ ...l, size: Math.min(l.size, baseSize * k) }));
            if (hLine) ls.push({ ...hLine, size: Math.min(hLine.size, fonts.height * Math.max(0.8, k)) });
            c = tryAt(ls, ['across'], [[near, m], [near, m2]]);
            if (c) { lines.splice(0, lines.length, ...ls); b = block(lines); break; }
          }
        }
        if (c) { at = c; cleared = true; }
      }
    }
    // A rectangular room the block does not fit in where it stands (a narrow 베란다 / 다용도실 strip, or the
    // end of a long room where its label point lies): placed as a room with a diagonal side, inside its
    // inner faces off the walls, smaller or wrapped when needed (review 2026-10-25: on paper the 'ㅂ' of
    // '베란다1' stood on its wall at 1:75, a 1 m strip's 'H: 2300' on the wall below at 1:100).
    if (!slanted && !offsets[key] && !cleared) {
      const poly = roomInnerPolygon(dr, project, derived);
      const box1 = aabb(at.x, at.y, b.w, b.h, rot);
      const bw = box1.maxX - box1.minX, bh = box1.maxY - box1.minY;
      if (poly && !boxInPolygon(poly, at, bw, bh, ROOM_NAME_WALL_CLEAR_MM * wppm)) {
        // Then a narrow strip (a 900 베란다 at 1:100): closer to the faces, then H at the name's size too.
        const fit = fitSlantedName(dr, room, notRoom, rot, baseSize, color, lines, at)
          || fitSlantedName(dr, room, notRoom, rot, baseSize, color, lines, at, { margin: 0.2 })
          || fitSlantedName(dr, room, notRoom, rot, baseSize, color, lines, at, { margin: 0.2, tight: true });
        if (fit) { at = fit.at; lines.splice(0, lines.length, ...fit.lines); b = block(lines); }
      }
    }
    // 실 아님 spaces have a plain gray fill (draw-fixtures.js drawNotRoomSpaces; no diagonal any more):
    // the name stays in the middle and needs no halo.
    finish({ key, kind: 'room', refId: dr.roomId, x: at.x, y: at.y, base, rot, lines, lineHeight: LINE_HEIGHT, w: b.w, h: b.h, halo: false });
  }

  // Name block (+ H) of a room with a diagonal side: the first size / wrap whose block fits inside the
  // room clear of the walls, fixtures and nameObstacles, nearest p (where the name starts out:
  // roomNamePoint, the middle of the room's largest open part). → { at, lines, cost } |
  // null. opt (rooms without a diagonal side, as a fallback): margin (paper mm from the faces), tight (H as
  // small as the name, down to 60 %), smallest (55 % / 50 %, H at 60 %: makeRoomFor only); extra: more
  // boxes to keep clear of (a window / door label the name makes room for, see placeOpening); clearOnly:
  // null unless a size fits clear of everything; fullOnly: the name at full size on one line only.
  // The search also tries each spot moved to the middle of the room's free width / height (findFreeSpot
  // opts.centre): in a strip the block only just fits across, the grid stepped over the one line where it
  // fits (recheck 2026-10-25: 예시 세대 A turned, the '베란다1' name went 2.8 m from its label point at the top
  // of its 950 mm strip to the corner where its small window's label belongs).
  function fitSlantedName(dr, room, notRoom, rot, baseSize, color, lines0, p, opt = {}) {
    // The room inside its walls (each side's own wall and finish), about 1 paper mm in from them.
    const poly = roomInnerPolygon(dr, project, derived);
    if (!poly) return null;
    const margin = (opt.margin != null ? opt.margin : ROOM_NAME_WALL_CLEAR_MM) * wppm;
    const obst = forRoom(nameFixtures, dr).concat(nameObstacles, Array.isArray(opt.extra) ? opt.extra : []);
    const lightsHere = [...new Map(obst.filter((o) => o.light).map((o) => [o.id, o])).values()];
    const hLine = lines0.find((l) => l.color === LABEL_COLORS.height && /^H: /.test(l.text)) || null;
    const nameSets = [[room.name]];
    const wrapped = wrapName(room.name);
    if (wrapped.length > 1) nameSets.push(wrapped);
    const variants = [];
    for (const names of nameSets) {
      if (opt.fullOnly && names !== nameSets[0]) continue;
      for (const k of opt.smallest ? [0.55, 0.5] : opt.tight ? [MIN_NAME_SCALE, 0.6] : opt.fullOnly ? [1] : [1, 0.85, MIN_NAME_SCALE]) {
        const ls = names.map((text) => ({ text, size: baseSize * k, color, weight: 'normal' }));
        if (hLine) ls.push({ ...hLine, size: fonts.height * (opt.smallest ? 0.6 : opt.tight ? k : Math.max(0.8, k)) });
        variants.push(ls);
      }
    }
    let best = null;
    for (const ls of variants) {
      const bb = block(ls);
      const box0 = aabb(p.x, p.y, bb.w, bb.h, rot);
      const bw = box0.maxX - box0.minX, bh = box0.maxY - box0.minY;
      let spot = findFreeSpot(poly, bw, bh, p, obst, { margin, step: Math.max(bh / 3, 0.5 * wppm), centre: true, clearOnly: !!opt.clearOnly });
      if (spot.cost > LABEL_COST_EPS && lightsHere.length) {
        const s2 = besideLights(poly, bw, bh, p, lightsHere, obst, margin);
        if (s2) spot = { x: s2.x, y: s2.y, cost: 0 };
      }
      if (!boxInPolygon(poly, spot, bw, bh, margin)) continue;
      if (spot.cost <= LABEL_COST_EPS) return { at: { x: spot.x, y: spot.y }, lines: ls, cost: 0 };
      if (!best || spot.cost < best.cost - LABEL_COST_EPS) best = { at: { x: spot.x, y: spot.y }, lines: ls, cost: spot.cost };
    }
    return opt.clearOnly ? null : best;
  }

  // The spots right beside a room's lights (above and below each, lined up with p or the light and kept inside
  // the room across; left and right of it the same), 0.2 paper mm off it: findFreeSpot's grid (a third of the
  // block's height) steps over the narrow band between a light and a wall, where a small room's name just fits (a
  // 1500 × 1800 화장실 at 1:100 with its light in the middle: above it at 60 %, the band 0.6 paper mm taller than
  // the block). → the clear one nearest p inside poly (margin), or null
  function besideLights(poly, bw, bh, p, lightsHere, obst, margin) {
    const gap = 0.2 * wppm;
    const across = (c, axis, half) => {
      const ex = scanExtent(poly, c, axis);
      if (!ex) return c;
      const lo = ex[0] + margin + half, hi = ex[1] - margin - half;
      return lo > hi ? c : { ...c, [axis]: Math.min(hi, Math.max(lo, c[axis])) };
    };
    let best = null;
    for (const L of lightsHere) {
      const cx = (L.minX + L.maxX) / 2, cy = (L.minY + L.maxY) / 2;
      const cands = [];
      for (const y of [L.minY - gap - bh / 2, L.maxY + gap + bh / 2]) for (const x of [p.x, cx]) cands.push(across({ x, y }, 'x', bw / 2));
      for (const x of [L.minX - gap - bw / 2, L.maxX + gap + bw / 2]) for (const y of [p.y, cy]) cands.push(across({ x, y }, 'y', bh / 2));
      for (const c of cands) {
        if (!boxInPolygon(poly, c, bw, bh, margin)) continue;
        if (obstacleCost({ minX: c.x - bw / 2, minY: c.y - bh / 2, maxX: c.x + bw / 2, maxY: c.y + bh / 2 }, obst) > LABEL_COST_EPS) continue;
        const d = Math.hypot(c.x - p.x, c.y - p.y);
        if (!best || d < best.d - LABEL_TIE_MM) best = { x: c.x, y: c.y, d };
      }
    }
    return best;
  }

  // What a room's name leaves free where it can (placeRoom): one spot at least of each window / door
  // label written inside this room (openingLabelSpots, grown by `pad`: at least the 0.5 paper mm a label
  // keeps from a name). Only when the window / door labels are written. → [[box]] (labelSpotGroups)
  function nameAvoid(dr, pad = 0.5 * wppm) {
    if (!include.openings) return [];
    if (!spotList) spotList = openingLabelSpots(project, derived, { fonts, worldPerUnit: wpu, worldPerPaperMM: wppm, measure });
    return labelSpotGroups(spotList, dr.roomId, pad);
  }

  // A room name makes room for a window / door label (placeOpening, crowded spots): the block placed
  // again as a name that does not fit where it stands (fitSlantedName: off the walls, then closer to
  // them, then smaller; last at 55 % / 50 % with H at 60 %, which only a name making room gets), clear
  // of `extra` too (a door's swing may run through it, a thin line: until 2026-10-31 a name kept clear of
  // every swing here). Names moved by hand never move. → true when moved
  function makeRoomFor(label, extra) {
    const info = roomFits.get(label.key);
    if (!info || label.moved) return false;
    const { dr, room, notRoom, rot, baseSize, color, lines0, p } = info;
    const fit = fitSlantedName(dr, room, notRoom, rot, baseSize, color, lines0, p, { extra, clearOnly: true })
      || fitSlantedName(dr, room, notRoom, rot, baseSize, color, lines0, p, { extra, clearOnly: true, margin: 0.2 })
      || fitSlantedName(dr, room, notRoom, rot, baseSize, color, lines0, p, { extra, clearOnly: true, margin: 0.2, tight: true })
      || fitSlantedName(dr, room, notRoom, rot, baseSize, color, lines0, p, { extra, clearOnly: true, margin: 0.2, smallest: true });
    if (!fit) return false;
    const b = block(fit.lines);
    Object.assign(label, { x: fit.at.x, y: fit.at.y, lines: fit.lines, w: b.w, h: b.h, box: aabb(fit.at.x, fit.at.y, b.w, b.h, label.rot) });
    if (label.cands) label.cands = [{ x: label.x, y: label.y, rot: label.rot, lines: label.lines, w: label.w, h: label.h, box: label.box }];
    return true;
  }

  function placeOpening(o, fell = null) {
    const text = String(safeCall(labelHooks.labelOf, o) || '').trim();
    if (!text) return;
    const geo = openingLabelGeometry(o, project, derived);
    if (!geo) return;
    const { anchor } = geo;
    const horizontal = Math.abs(anchor.dir.x) >= Math.abs(anchor.dir.y);
    const midX = bounds ? (bounds.minX + bounds.maxX) / 2 : anchor.point.x;
    // On a diagonal wall the label is written along it, as the number of that side (read left to right).
    const slanted = Math.abs(anchor.dir.x) > 1e-3 && Math.abs(anchor.dir.y) > 1e-3;
    const rot = slanted ? (uprightAngle(anchor.dir) * 180) / Math.PI : horizontal ? 0 : (anchor.point.x < midX ? -90 : 90);
    const key = `opening:${o.id}`;
    const gap = LABEL_GAP_MM * wppm;           // about 1.2 paper mm beyond the wall face
    const mkLines = (parts, scale) => parts.map((s) => ({ text: s, size: fonts.opening * scale, color: LABEL_COLORS.opening, weight: 'normal' }));
    const normals = normalOrder(anchor, derived);
    // The spot of a label block (rot, b) on side n, shifted s mm along the wall: its near edge `gap`
    // beyond the face of that side (over the door's swing on the side it opens into), or with `pastSwing`
    // beyond the swing over the label's extent along the wall (null where it does not reach past the face).
    // depth > 0 (screen and 치수선 없이: STACKED beyond the per-side value written at the wall face): `gap`
    // beyond face + depth. A label across its wall counts its box; one along a diagonal wall its own length and height.
    const spotAt = (n, s, rotC, b, depth, pastSwing = false) => {
      const bw0 = rotC ? b.h : b.w, bh0 = rotC ? b.w : b.h;
      const acrossHalf = turnedRot(rotC) ? b.h / 2 : (Math.abs(n.x) * bw0 + Math.abs(n.y) * bh0) / 2;
      const alongHalf = turnedRot(rotC) ? b.w / 2 : (Math.abs(anchor.dir.x) * bw0 + Math.abs(anchor.dir.y) * bh0) / 2;
      let c;
      if (screen) {
        // The screen (opts.screen): beyond the swing wherever it lies over it; stacked only past the swing.
        c = geo.clearance(n, s - alongHalf, s + alongHalf);
        if (depth > 0) {
          const stacked = geo.face(n) + depth;
          if (stacked <= c + 1) return null;
          c = stacked;
        }
      } else {
        c = pastSwing ? geo.beyond(n, s - alongHalf, s + alongHalf) : geo.face(n) + depth;
      }
      if (c == null) return null;
      const d = c + gap + acrossHalf;
      return { x: anchor.point.x + n.x * d + anchor.dir.x * s, y: anchor.point.y + n.y * d + anchor.dir.y * s, near: c + gap };
    };
    // Candidates of one size: { x, y, poly, rot, lines, b, attached, stack? }. reach 'near': the
    // label's centre stays over its opening (centred, then shifted by a quarter / half of the
    // opening's width); 'far': the label beside the opening, past its end (only when nothing over the
    // opening is clear). depth > 0 (stacked beyond the per-side values): 'near' only, inside a room
    // only (no values are written outside), attached: false, with stack: { n, face, near } (the side,
    // its wall face and the label's near edge, mm from the wall's centre line) so that ui/render.js
    // can take it only where a value of that wall really lies between.
    const tryAt = (scale, reach = 'near', depth = 0) => {
      const cands = [];
      if (depth > 0 && reach !== 'near') return cands;
      const lines = mkLines(horizontal || slanted ? [text] : splitOpeningLabel(text), scale);
      const b = block(lines);
      const W = anchor.width || 0;
      // 'far': the label's extent along the wall starts `gap` past the opening's end.
      const bw0 = rot ? b.h : b.w, bh0 = rot ? b.w : b.h;
      const alongHalf = slanted ? b.w / 2 : (Math.abs(anchor.dir.x) * bw0 + Math.abs(anchor.dir.y) * bh0) / 2;
      const shifts = reach === 'near'
        ? [0, W / 4, -W / 4, W / 2, -W / 2].filter((s, i) => i === 0 || Math.abs(s) >= 1)
        : [alongHalf + W / 2 + gap, -(alongHalf + W / 2 + gap)];
      const push = (at, n, rotC, ls, bb, pastSwing = false) => {
        if (!at) return;
        const c = { x: at.x, y: at.y, poly: n.poly, rot: rotC, lines: ls, b: bb, attached: depth === 0 };
        if (depth > 0) c.stack = { n: { x: n.x, y: n.y }, face: geo.face(n), near: at.near };
        // (Beyond the door's swing, a swing's reach from the door: ui/render.js takes such a spot at 70 % only after
        // the spots at the wall face; round 5.)
        if (pastSwing) c.pastSwing = true;
        cands.push(c);
      };
      for (const n of normals) {
        if (depth > 0 && !n.poly) continue;
        for (const s of shifts) push(spotAt(n, s, rot, b, depth), n, rot, lines, b);
        // The side a door opens into: also beyond its swing, after the spots over it (the screen's spots are
        // beyond it already).
        if (depth === 0 && !screen) for (const s of shifts) push(spotAt(n, s, rot, b, 0, true), n, rot, lines, b, true);
        // A vertical wall shorter than the turned label (예시 세대 A A34 on the 430 mm step): one horizontal
        // line beside the wall instead.
        if (!horizontal && !slanted && reach === 'near') {
          const l1 = mkLines([text], scale);
          const b1 = block(l1);
          push(spotAt(n, 0, 0, b1, depth), n, 0, l1, b1);
        }
        // Along a diagonal wall too short or too crowded for the one line: on two lines, still along it.
        if (slanted && reach === 'near') {
          const l2 = mkLines(splitOpeningLabel(text), scale);
          if (l2.length > 1) {
            const b2 = block(l2);
            for (const s of shifts) push(spotAt(n, s, rot, b2, depth), n, rot, l2, b2);
          }
        }
      }
      return cands;
    };
    // A diagonal wall (a cut corner, a bay side) is short and meets the next wall at an angle: past its
    // ends a label sits in that corner and reads as the next wall's, so right outside it at its face comes
    // first there. Outside also at 85 % (checker 2026-10-24: a small 화장실 window between its wall and
    // the dimension chain, as the 예시 세대 A drawing writes 'PVC이중창 600*650'), then at 70 % on either side before
    // any spot past its ends (a label along its wall stays at its opening).
    const tiers = slanted
      ? [[1, true, 'near'], [0.85, true, 'near'], [1, false, 'near'], [0.85, false, 'near'], [MIN_OPENING_SCALE, true, 'near'], [MIN_OPENING_SCALE, false, 'near'], [1, true, 'far'], [0.85, true, 'far'], [1, false, 'far'], [0.85, false, 'far']]
      : [[1, true, 'near'], [0.85, true, 'near'], [1, true, 'far'], [0.85, true, 'far'], [1, false, 'near'], [0.85, false, 'near'], [1, false, 'far'], [0.85, false, 'far']];
    // A spot that reads as ANOTHER opening's label: that opening in a wall parallel to this one's
    // (the same wall line, or across a narrow room), the label's centre over it (along its wall), the
    // box right at that wall's face (attached to it), and nearer to it than to its own. Taken only
    // when there is no other spot at all. (Openings in a perpendicular wall do not count: the 예시 세대 A
    // A34 label is written on one line beside its 430 step, over the end of the A35 window.)
    const tolW = ATTACH_TOL_MM * wppm;
    const segDist = (c, a) => {
      const W = a.width || 0;
      const u = Math.max(-W / 2, Math.min(W / 2, (c.x - a.point.x) * a.dir.x + (c.y - a.point.y) * a.dir.y));
      return Math.hypot(c.x - (a.point.x + a.dir.x * u), c.y - (a.point.y + a.dir.y * u));
    };
    // Only the openings in parallel walls near enough for a spot of this label to lie over them (the
    // label at full size, its reach past the opening's end, the walls and the tolerance).
    const reach0 = (anchor.width || 0) / 2 + Math.max(block(mkLines([text], 1)).w, block(mkLines(splitOpeningLabel(text), 1)).h) + 2 * gap + tolW;
    const rivals = geos.filter(({ id, g }) => id !== o.id
      && Math.abs(g.anchor.dir.x * anchor.dir.y - g.anchor.dir.y * anchor.dir.x) <= 0.2
      && Math.hypot(g.anchor.point.x - anchor.point.x, g.anchor.point.y - anchor.point.y) < reach0 + (g.anchor.width || 0) / 2 + geo.t + g.t + 2 * reach0);
    // The crowded spots (crowdedSpot) can be written across their wall: there a spot also must not read as
    // the label of an opening in a wall along which the label reads (its longer side), its centre over
    // that opening or right at its end, right at it by the attached rule itself (openingLabelFit, also
    // beyond a door's swing), and nearer to it than to its own.
    const crossRivals = geos.filter(({ id, g }) => id !== o.id && !rivals.some((r) => r.id === id)
      && Math.hypot(g.anchor.point.x - anchor.point.x, g.anchor.point.y - anchor.point.y) < reach0 + (g.anchor.width || 0) / 2 + geo.t + g.t + 2 * reach0);
    const misleadsAcross = (box) => {
      const readsH = box.maxX - box.minX > box.maxY - box.minY;
      const c = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };
      let own = null;
      for (const { g } of rivals.concat(crossRivals)) {
        const a2 = g.anchor;
        if ((Math.abs(a2.dir.x) > Math.abs(a2.dir.y)) !== readsH) continue;
        // Centred right at its end counts as over it too (between two windows it reads as either's).
        const u = (c.x - a2.point.x) * a2.dir.x + (c.y - a2.point.y) * a2.dir.y;
        if (!(Math.abs(u) <= (a2.width || 0) / 2 + LABEL_TIE_MM)) continue;
        const fit = labelFitOf(g, box, { worldPerPaperMM: wppm });
        if (!fit || !fit.attached) continue;
        if (own == null) own = segDist(c, anchor);
        if (segDist(c, a2) < own - LABEL_TIE_MM) return true;
      }
      return false;
    };
    // How much of an opening's extent along its wall a box lies over (world mm). turned: a spot written along a
    // diagonal wall (turnedShape), by its own corners.
    const overOpening = (box, a, turned = null) => {
      const W = a.width || 0;
      const cs = (turned ? turned.shape[0].map((q) => [q.x, q.y]) : [[box.minX, box.minY], [box.maxX, box.minY], [box.maxX, box.maxY], [box.minX, box.maxY]])
        .map(([x, y]) => (x - a.point.x) * a.dir.x + (y - a.point.y) * a.dir.y);
      return Math.max(0, Math.min(W / 2, Math.max(...cs)) - Math.max(-W / 2, Math.min(...cs)));
    };
    // A spot reads as another opening's when it lies more over that opening (along its wall, at its face)
    // than over its own: by its centre, or by its extent (final review 2026-10-28: D3's 'AL단창 500*600'
    // slid past its own window's end over the 화장실 window beside it; A1 turned, the 화장실1 door's label
    // lay over the whole 안방 door on the same wall). The screen and 치수선 없이 choose among the
    // candidates themselves (ui/render.js, beside the per-side values): there such a spot is flagged
    // misleading and comes last (round 2, 2026-10-31: the extent rule was paper-only, and 치수선 없이 still
    // wrote 'AL단창 500*600' under the 화장실 window).
    // The box's centre over its own opening (along its wall).
    const overOwn = (c) => Math.abs((c.x - anchor.point.x) * anchor.dir.x + (c.y - anchor.point.y) * anchor.dir.y) <= (anchor.width || 0) / 2;
    // A spot over ANOTHER door's swing (its arc and open leaf, more than NAME_SWING_MIN_PAPER_MM2), its centre nearer to
    // that door than to its own, reads as that door's label: the same wall line or not (round 4, C4: 'AL단창 900*900'
    // turned above its window's end in the 세탁실, over the 목문's swing; C3: the 방2 door's label written across beside
    // its wall in the 거실, over the 중정 door's swing right above that door's own label; the parallel rivals below
    // never saw them). A window has no swing (예시 세대 A A34 written beside its 430 step over the end of A35
    // stays). Paper and 치수선 없이: there a label may lie over another door's swing (rule 3); the screen keeps off the
    // swings anyway (ui/render.js).
    const swingMin = NAME_SWING_MIN_PAPER_MM2 * wppm * wppm;
    const overOtherSwing = (box, turned = null) => {
      const c = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };
      // (Centred over its own opening along its wall and written along it, it reads as its own: E3's '방화문
      // 900*2100' right under its arc, over the end of the 현관's ABS도어 swing. Written across its wall, one line beside
      // a vertical wall, it reaches far into the room: C3's 방2 door label right above the 중정 door's own label.)
      const readsAlong = !!turned || Math.abs(anchor.dir.x) * (box.maxX - box.minX) + Math.abs(anchor.dir.y) * (box.maxY - box.minY)
        >= Math.abs(anchor.dir.y) * (box.maxX - box.minX) + Math.abs(anchor.dir.x) * (box.maxY - box.minY);
      if (readsAlong && overOwn(c)) return false;
      // 치수선 없이 (the values placed first choose among the spots, ui/render.js): only the label written across its
      // wall (C3), so that fewer spots go last there (round 3 widened them once; B3 turned at 1:75 then wrote its
      // diagonal door's label over a value).
      if (withCands && readsAlong) return false;
      let own = null;
      for (const sw of swingsOf()) {
        if (sw.id === o.id || !hits(box, sw) || (turned ? turned.parts : [box]).reduce((s, q) => s + polygonBoxArea(sw.points, q), 0) <= swingMin) continue;
        const g2 = geos.find((x) => x.id === sw.id);
        if (!g2) continue;
        if (own == null) own = segDist(c, anchor);
        if (segDist(c, g2.g.anchor) < own - LABEL_TIE_MM) return true;
      }
      return false;
    };
    // turned: a spot written along a diagonal wall (turnedShape), measured by its own rectangle.
    const misleads = (box, turned = null) => {
      if (overOtherSwing(box, turned)) return true;
      if (!rivals.length) return false;
      const extent = (u) => {
        const cs = turned.shape[0].map((q) => q.x * u.x + q.y * u.y);
        return Math.max(...cs) - Math.min(...cs);
      };
      const c = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };
      let own = null, ownOver = null;
      for (const { g } of rivals) {
        const a2 = g.anchor, W2 = a2.width || 0;
        const u = (c.x - a2.point.x) * a2.dir.x + (c.y - a2.point.y) * a2.dir.y;
        const over2 = overOpening(box, a2, turned);
        const centred = Math.abs(u) < W2 / 2 - LABEL_TIE_MM;
        if (!centred && !(over2 > LABEL_TIE_MM)) continue;
        const nL = { x: -a2.dir.y, y: a2.dir.x };
        const v = (c.x - a2.point.x) * nL.x + (c.y - a2.point.y) * nL.y;
        const half = turned ? extent(nL) / 2 : (Math.abs(nL.x) * (box.maxX - box.minX) + Math.abs(nL.y) * (box.maxY - box.minY)) / 2;
        if (Math.abs(v) - half > g.face(v >= 0 ? nL : { x: -nL.x, y: -nL.y }) + tolW - LABEL_TIE_MM) continue;
        if (centred) {
          if (own == null) own = segDist(c, anchor);
          if (segDist(c, a2) < own - LABEL_TIE_MM) return true;
        }
        if (ownOver == null) ownOver = overOpening(box, anchor, turned);
        // Over at least half of that opening, or half of the label's own length along the wall.
        const len = turned ? extent(a2.dir) : Math.abs(a2.dir.x) * (box.maxX - box.minX) + Math.abs(a2.dir.y) * (box.maxY - box.minY);
        // (Screen / 치수선 없이: only a spot slid past its own opening's end, as D3's; a spot centred over its own
        // opening stays an ordinary candidate there, where ui/render.js decides among them beside the values.)
        if (over2 > ownOver + LABEL_TIE_MM && over2 >= Math.min(W2, len) / 2 && (!withCands || !overOwn(c))) return true;
      }
      return false;
    };
    // Screen: every usable spot in order of preference: every attached spot (each tier right at the
    // wall or the swing), then the spots over the opening beyond the per-side values, then (flagged
    // misleading) the spots that read as another opening's.
    let cands = null;
    if (withCands) {
      cands = [];
      const late = [];
      for (const depth of depths) {
        for (const [scale, inside, reach] of tiers) {
          for (const c of tryAt(scale, reach, depth)) {
            if (!!c.poly !== inside) continue;
            if (c.poly && !pointInPolygon(c, c.poly)) continue;
            const k = cand(c.x, c.y, c.rot, c.lines, c.b, c.attached, c.stack ? { stack: c.stack } : c.pastSwing ? { pastSwing: true } : null);
            if (misleads(k.box, k.shape ? k : null)) { k.misleading = true; late.push(k); } else cands.push(k);
          }
        }
      }
      cands.push(...late);
    }
    // The other doors' swings, for the screen (ui/render.js keeps the label off them there where it can;
    // none on paper).
    const avoid = swings.filter((sw) => sw.id !== o.id);
    const place = (c) => finish({
      key, kind: 'opening', refId: o.id, x: c.x, y: c.y, base: { x: anchor.point.x, y: anchor.point.y },
      dir: { x: anchor.dir.x, y: anchor.dir.y },
      span: anchor.width || 0, rot: c.rot, lines: c.lines, lineHeight: LINE_HEIGHT, w: c.b.w, h: c.b.h, cands,
      attached: c.attached !== false, avoid: avoid.map((sw) => ({ minX: sw.minX, minY: sw.minY, maxX: sw.maxX, maxY: sw.maxY, poly: sw.points })),
    });
    // Moved by hand: the first spot's size and turn, at the base point + the offset.
    if (offsets[key]) {
      const c0 = tryAt(1)[0];
      if (c0) place(c0);
      return;
    }
    // Inside a room over the opening at full size, then at 85 %, then beside the opening (past its
    // end), then outside an exterior wall (as the 예시 세대 A drawing does for the small 화장실1 window). When
    // every candidate hits something, the one that covers the least wall, label and dimension area wins
    // (dimension numbers count most: they must stay legible). A wall counts like a dimension number
    // (blue text on a black wall cannot be read; checker 2026-10-24: it counted 1× and a label crossed
    // a wall rather than touch a dimension line). Fixture boxes count like the dimension numbers; a
    // column (solid black) far more; another door's swing like a wall did. Every candidate is
    // attached (see openingLabelFit), so this fallback is too. A spot that reads as another opening's
    // label (misleads) is never taken while there is any other.
    // A spot over the opening that only grazes another label's 0.5 mm clearance (keeping 0.15 mm) is
    // still preferred to a spot past the opening's end, where the label reads as the neighbour's.
    // Thin lines (a 구역 나누기 선, dimension extension lines: thinCost) only move a label along its wall:
    // the first spot clear of everything else is kept unless a spot of the same size, side and turn
    // further along the wall (the next shifts) is clear of them too (review 2026-10-25), so a label
    // never turns, shrinks or changes side for a dashed line (예시 세대 A A40 reads top → bottom as drawn).
    // Among spots that overlap something, they decide a tie.
    let best = null, nearOk = null, misled = null, pending = null;
    // A spot clear of everything but thin lines that no shift along the wall could avoid: on paper the
    // lines stop at the label, as drafting does (ui/draw-labels.js knockout; recheck 2026-10-25: extension
    // lines and the dashed 구역 나누기 선 ran through 'PVC이중창 600*650', '목문 800*2000', 'AL단창 2520*1050').
    const placeClear = (c) => {
      const l = place(c);
      if (l && !l.moved && boxesOf(l).reduce((s, q) => s + thinNear(q), 0) > LABEL_COST_EPS) l.knockout = true;
    };
    // CROWDED spots (recheck 2026-10-25: 예시 세대 A turned, the label 'AL단창 1000*1050' of the small window in
    // the 550 mm jog of 베란다1 lay on the frames of the two long windows beside it; every spot above hit
    // a wall, a window frame or the 베란다1 name). When no spot above is clear, the label slides along
    // its wall to the nearest spot clear of everything — walls and so the other openings' frames, labels,
    // numbers, fixtures — keeping LABEL_GAP_MM from them along the wall as well (the end
    // of a frame never touches a letter); it stays attached: first with its centre over the opening, then
    // further, up to just past the opening's end. Forms: as it is at 100 % and 85 %, then written the
    // other way (a horizontal wall: 'AL단창' / '1000*1050' on two lines; a vertical wall: one line
    // across) at 100 % and 85 %; the same at 70 % only after those. At 100 / 85 %, then at 70 %:
    //   a. inside the rooms (both sides of an inner wall, the larger room first);
    //   b. outside an exterior wall (between the wall and the chain, as the 예시 세대 A drawing writes a small
    //      화장실 window's label);
    //   c. inside where only room names are in the way, if each of those names finds another place in its
    //      room (makeRoomFor) clear of every window / door label placed so far and out of the band where
    //      this label could stand: a name may go anywhere in its room, smaller or wrapped; a window / door
    //      label has to stay at its opening, and a name making room comes before a smaller label
    //      (예시 세대 A turned at 1:60: 'AL단창 / 1000*1050' at full size below its window, not at 70 % outside).
    // Texts over lines (rule 4, user 2026-10-31): where no spot at 100 / 85 % is clear of everything, those over a
    // fixture's outline band (never its middle, fixtureCore, nor its label) come before the 70 % ones, and the
    // 70 % ones over an outline after the clear ones, as 치수선 없이 tries its passes (ui/render.js
    // PAPER_LABEL_STEPS; round 4: A1's '목문 700*2000' lay 4.3 mm² on a wall and 3.1 mm² on the 욕조's middle at
    // 85 % where '목문' / '700*2000' fits right under its door over the 싱크대's outline; D2's 'ABS도어 600*2000'
    // 6.3 mm² on a wall since 0.6.8).
    // Thin lines only choose among the shifts of one form (a label is never turned or shrunk for them);
    // a spot over one gets the knockout. Nothing clear: the least-overlap spot below, as before.
    // → candidate | null
    const crowdedSpot = () => {
      const W = anchor.width || 0;
      const parts1 = horizontal ? [text] : splitOpeningLabel(text);
      const parts2 = horizontal ? splitOpeningLabel(text) : [text];
      const other = !horizontal || parts2.length > 1;
      const formsAt = (scales) => scales.map((k) => [parts1, rot, k]).concat(other ? scales.map((k) => [parts2, 0, k]) : []);
      const big = formsAt([1, 0.85]), small = formsAt([MIN_OPENING_SCALE]);
      const tiny = opts.tinyOpenings && !screen ? OPENING_TINY_SCALES.map((k) => formsAt([k])) : [];
      const gx = Math.abs(anchor.dir.x) * gap, gy = Math.abs(anchor.dir.y) * gap;
      const grown = (box) => ({ minX: box.minX - gx, minY: box.minY - gy, maxX: box.maxX + gx, maxY: box.maxY + gy });
      const pad = 0.5 * wppm;
      const step = CROWDED_STEP_MM * wppm;
      // The nearest clear shift of one form on side n, thin-line free first: near, the centre over the
      // opening (|shift| ≤ W/2); far, beyond that up to just past the opening's end. → candidate | null
      const slide = (n, [parts, rotC, scale], yieldingNames, far, overLines = false) => {
        const lines = mkLines(parts, scale);
        const b = block(lines);
        const bw0 = rotC ? b.h : b.w, bh0 = rotC ? b.w : b.h;
        const sEnd = (Math.abs(anchor.dir.x) * bw0 + Math.abs(anchor.dir.y) * bh0) / 2 + W / 2 + gap;
        const lo = far ? W / 2 : -1, hi = far ? sEnd : W / 2;
        // (Round 5, S4: what the spots of this slide can touch at all: the box swept by them, grown by the gaps.)
        const ends = [spotAt(n, -hi, rotC, b, 0), spotAt(n, hi, rotC, b, 0)].map((at) => aabb(at.x, at.y, b.w, b.h, rotC));
        const g2 = 2 * gap + pad + 1;
        const sweep = { minX: Math.min(ends[0].minX, ends[1].minX) - g2, minY: Math.min(ends[0].minY, ends[1].minY) - g2, maxX: Math.max(ends[0].maxX, ends[1].maxX) + g2, maxY: Math.max(ends[0].maxY, ends[1].maxY) + g2 };
        const costHere = sweepCost(sweep);
        let kept = null;
        for (let i = 0; i <= Math.ceil(hi / step); i++) {
          const d = Math.min(hi, i * step);
          if (!(d > lo)) continue;
          for (const sg of d > 0 ? [1, -1] : [1]) {
            const at = spotAt(n, sg * d, rotC, b, 0);
            if (n.poly && !pointInPolygon(at, n.poly)) continue;
            const box = aabb(at.x, at.y, b.w, b.h, rotC);
            // (Over lines: the fixtures' middles and labels by the label's own box; the middle lies 2.5 paper mm in from
            // the outline already, the gap along the wall is the walls', frames' and other labels'.)
            // (Its cost first: most spots of a crowded label are blocked, and misleads is the slower test; round 5, S4.)
            if (costHere(grown(box), pad, yieldingNames, !overLines, overLines ? box : null) > LABEL_COST_EPS || misleads(box) || misleadsAcross(box)) continue;
            const c = { x: at.x, y: at.y, poly: n.poly, rot: rotC, lines, b, attached: true, box };
            if (thinNear(box) <= LABEL_COST_EPS) return c;
            if (!kept) kept = c;
          }
        }
        return kept;
      };
      // The first clear spot of these forms on these sides, near then far (overLines: over fixture outlines too;
      // fars: which of them).
      const first = (forms, sides, yieldingNames, accept = () => true, overLines = false, fars = [false, true]) => {
        for (const far of fars) {
          for (const form of forms) {
            for (const n of sides) {
              const c = slide(n, form, yieldingNames, far, overLines);
              if (c && accept(c, n)) return c;
            }
          }
        }
        return null;
      };
      // The opening itself (along its wall, through the wall), for the names that make room.
      const P = anchor.point, nL = { x: -anchor.dir.y, y: anchor.dir.x };
      const opening = boxOf([-1, 1].flatMap((a) => [-1, 1].map((k) => ({
        x: P.x + (anchor.dir.x * a * W) / 2 + (nL.x * k * geo.t) / 2, y: P.y + (anchor.dir.y * a * W) / 2 + (nL.y * k * geo.t) / 2,
      }))));
      const padded = (box, d) => ({ minX: box.minX - d, minY: box.minY - d, maxX: box.maxX + d, maxY: box.maxY + d });
      // The room names in the way of spot c make room (all of them, or none moves). → bool
      const makeRoom = (c, n) => {
        const inWay = placed.filter((l) => yieldingName(l) && overlapArea(grown(c.box), l.box, pad) > 0);
        // The name keeps the label gap from the label it makes room for (they must not read as one
        // block), the usual 0.5 mm from the other window / door labels, and it does not move next to
        // that opening instead: it keeps out of the band where the label could stand (the opening
        // grown along its wall by the label's length, across it by the label's depth, and the gap).
        const bw = c.box.maxX - c.box.minX, bh = c.box.maxY - c.box.minY;
        const ax = Math.abs(n.x), ay = Math.abs(n.y);
        const across = ax * bw + ay * bh + gap, along = ax * bh + ay * bw + gap;
        const zone = {
          minX: opening.minX - ax * across - ay * along, maxX: opening.maxX + ax * across + ay * along,
          minY: opening.minY - ay * across - ax * along, maxY: opening.maxY + ay * across + ax * along,
        };
        const keep = [padded(c.box, gap), zone, ...placed.filter((l) => l.kind === 'opening').flatMap((l) => boxesOf(l).map((q) => padded(q, pad)))];
        const was = inWay.map((l) => ({ l, s: { x: l.x, y: l.y, lines: l.lines, w: l.w, h: l.h, box: l.box, cands: l.cands } }));
        if (inWay.every((l) => makeRoomFor(l, keep))) return true;
        for (const { l, s } of was) Object.assign(l, s);
        return false;
      };
      const inside = normals.filter((n) => n.poly), outside = normals.filter((n) => !n.poly);
      // (Over lines at 100 / 85 % only with the centre over the opening before the 70 % ones; past its end after them:
      // C1's 'PVC단창 1200*900' stays at 70 % right beside its window, not at full size under the 싱크대 past its end.)
      const any = () => true, NEAR = [false], FAR = [true];
      return first(big, inside, false) || first(big, outside, false) || first(big, inside, true, makeRoom)
        || first(big, inside, false, any, true, NEAR) || first(big, outside, false, any, true, NEAR) || first(big, inside, true, makeRoom, true, NEAR)
        || first(small, inside, false) || first(small, outside, false) || first(small, inside, true, makeRoom)
        || first(big, inside, false, any, true, FAR) || first(big, outside, false, any, true, FAR) || first(big, inside, true, makeRoom, true, FAR)
        || first(small, inside, false, any, true) || first(small, outside, false, any, true) || first(small, inside, true, makeRoom, true)
        || tiny.reduce((c, f) => c || first(f, inside, false) || first(f, outside, false)
          || first(f, inside, false, any, true) || first(f, outside, false, any, true), null);
    };
    // yieldingNames: the room names that may make room (not counted; see crowdedSpot).
    const yieldingName = (l) => l.kind === 'room' && !l.moved && roomFits.has(l.key);
    // fbox: the box the fixtures are weighed by (default box).
    // (Round 5, survey S4: the walls, other obstacles, fixtures, fixture labels and thin lines that can reach a spot of this
    // label at all, worked out once: every spot of it lies within `reach` of the opening (along its wall up to past its
    // end, across beyond its door's swing, with the label's own extent and the gaps), so the others add nothing to any
    // cost. The costs, and so the spots, are the same (each sum keeps its order); D1 at 1:150 weighs thousands of spots.)
    let nearR = null;
    const nearOf = () => {
      if (nearR) return nearR;
      const ext = Math.max(...[[text], splitOpeningLabel(text)].map((ps) => { const bb = block(mkLines(ps, 1)); return Math.max(bb.w, bb.h); }));
      const Wd = anchor.width || 0;
      const reach = 2 * Wd + 3 * ext + 4 * gap + 2 * (geo.t || 0) + 2 * Math.max(0, ...normals.map((n) => geo.face(n) || 0)) + 4 * wppm;
      const P0 = anchor.point;
      const R = { minX: P0.x - reach, minY: P0.y - reach, maxX: P0.x + reach, maxY: P0.y + reach };
      const inR = (bx) => !!bx && bx.maxX >= R.minX && bx.minX <= R.maxX && bx.maxY >= R.minY && bx.minY <= R.maxY;
      nearR = {
        walls: wallBoxes.filter(inR), diag: diagWalls.filter((pts) => inR(boxOf(pts))), obstacles: obstacles.filter(inR),
        fixtures: fixtureBoxes.filter(inR), cores: cores.filter(inR), texts: fixtureTexts.filter((l) => inR(l.box)),
        thin: thinLines.filter(([a, q]) => inR({ minX: Math.min(a.x, q.x), minY: Math.min(a.y, q.y), maxX: Math.max(a.x, q.x), maxY: Math.max(a.y, q.y) })),
        // (The texts placed so far: a room name that makes room for this label moves only from a spot in the way, inside
        // R, and the list does not grow while this label is placed.)
        placed: placed.filter((l) => inR(l.box)), n: placed.length,
      };
      return nearR;
    };
    const costWith = (L, PL) => (box, pad, yieldingNames = false, lines = true, fbox = null) => {
      const fb = fbox || box;
      costStats.calls++;
      costStats.terms += L.walls.length + L.diag.length + L.obstacles.length + L.fixtures.length + L.cores.length + L.texts.length;
      costStats.all += wallBoxes.length + diagWalls.length + obstacles.length + fixtureBoxes.length + cores.length + fixtureTexts.length;
      return L.walls.reduce((s, w) => s + 4 * overlapArea(box, w), 0)
        + L.diag.reduce((s, w) => s + 4 * polygonBoxArea(w, box), 0)
        + PL().reduce((s, l) => s + (yieldingNames && yieldingName(l) ? 0 : 2 * boxesOf(l).reduce((t, q) => t + overlapArea(box, q, pad), 0)), 0)
        + L.obstacles.reduce((s, ob) => s + 4 * overlapArea(box, ob, pad), 0)
        + (L.fixtures.reduce((s, ob) => s + (ob.column ? 50 : lines ? FIXTURE_OUTLINE_COST : 0) * overlapArea(fb, ob), 0)
          + L.cores.reduce((s, ob) => s + 4 * overlapArea(fb, ob), 0)
          + L.texts.reduce((s, l) => s + 2 * overlapArea(fb, l.box, pad), 0));
    };
    const costOf = (...a) => { const L = nearOf(); return costWith(L, () => (placed.length === L.n ? L.placed : placed))(...a); };
    // The same for spots inside box `sw` only (crowdedSpot's slides): the lists cut to it once. (A room name making
    // room moves out of the way, and the label being placed is not in the list yet.)
    const sweepCost = (sw) => {
      const L = nearOf();
      const inS = (bx) => !!bx && bx.maxX >= sw.minX && bx.minX <= sw.maxX && bx.maxY >= sw.minY && bx.minY <= sw.maxY;
      const S = {
        walls: L.walls.filter(inS), diag: L.diag.filter((pts) => inS(boxOf(pts))), obstacles: L.obstacles.filter(inS),
        fixtures: L.fixtures.filter(inS), cores: L.cores.filter(inS), texts: L.texts.filter((l) => inS(l.box)),
      };
      const n0 = placed.length, P0 = placed.filter((l) => inS(l.box));
      return costWith(S, () => (placed.length === n0 ? P0 : placed));
    };
    const thinNear = (box) => {
      const L = nearOf();
      if (!L.thin.length) return 0;
      const g = { minX: box.minX - thinHalf, minY: box.minY - thinHalf, maxX: box.maxX + thinHalf, maxY: box.maxY + thinHalf };
      return L.thin.reduce((s, [a, q]) => s + segmentLengthInBox(a, q, g) * 2 * thinHalf, 0);
    };
    for (const [scale, inside, reach] of tiers) {
      if (pending) { placeClear(pending); return; }
      if ((reach === 'far' || !inside) && nearOk) { place(nearOk); return; }
      for (const c of tryAt(scale, reach)) {
        if (!!c.poly !== inside) continue;
        if (c.poly && !pointInPolygon(c, c.poly)) continue;
        if (pending && (c.poly !== pending.poly || c.rot !== pending.rot || c.lines.length !== pending.lines.length)) { placeClear(pending); return; }
        const box = aabb(c.x, c.y, c.b.w, c.b.h, c.rot);
        if (misleads(box, slanted ? turnedShape(c.x, c.y, c.rot, c.b.w, c.b.h) : null)) { if (!misled) misled = c; continue; }
        // A label along a diagonal wall is weighed by the small boxes it is made of, not by its bounding box.
        const bits = slanted ? turnedBits(c.x, c.y, c.rot, c.b.w, c.b.h, 1.2 * wppm) : [box];
        const costP = (pad) => bits.reduce((sum, q) => sum + costOf(q, pad), 0);
        const thinP = () => bits.reduce((sum, q) => sum + thinNear(q), 0);
        const cost = costP(0.5 * wppm);
        if (cost <= LABEL_COST_EPS) {
          if (thinP() <= LABEL_COST_EPS) { place(c); return; }
          if (!pending) pending = c;
          continue;
        }
        if (pending) continue;
        if (!nearOk && reach === 'near' && inside && costP(0.15 * wppm) <= LABEL_COST_EPS) nearOk = c;
        const thin = thinP();
        if (!best || cost < best.cost - LABEL_COST_EPS || (cost <= best.cost + LABEL_COST_EPS && thin < best.thin - LABEL_COST_EPS)) best = { cost, thin, c };
      }
    }
    if (pending) { placeClear(pending); return; }
    if (nearOk) { place(nearOk); return; }
    // The print only (the screen picks among `cands` itself, ui/render.js). Not along a diagonal wall: such a label has
    // its 70 % spots and two lines among the tiers above, and stays over its own opening.
    if (!withCands && !slanted) {
      const crowd = crowdedSpot();
      if (crowd) { placeClear(crowd); return; }
    }
    // fell (paper, placeOpenings): the openings whose fallback is written across another label.
    const fellBack = (l) => {
      if (fell && l && placed.some((x) => x !== l && labelsOverlap(l, x) > LABEL_COST_EPS)) fell.push(o.id);
    };
    // Written over a room name (and its H): the name makes room when it finds another clear place in its
    // room, as for a crowded spot (round 2, 2026-10-31, B3: the label of the door on the diagonal lay over
    // the 드레스룸's 'H: 2300' and read '…700*2000H: 2300').
    if (best && !withCands) {
      const box = aabb(best.c.x, best.c.y, best.c.b.w, best.c.b.h, best.c.rot);
      const pad = 0.5 * wppm;
      const pieces = slanted ? turnedShape(best.c.x, best.c.y, best.c.rot, best.c.b.w, best.c.b.h).parts : [box];
      const inWay = placed.filter((l) => yieldingName(l) && pieces.some((q) => overlapArea(q, l.box, pad) > 0));
      if (inWay.length) {
        const padded = (b, d) => ({ minX: b.minX - d, minY: b.minY - d, maxX: b.maxX + d, maxY: b.maxY + d });
        const keep = [...pieces.map((q) => padded(q, gap)), ...placed.filter((l) => l.kind === 'opening').flatMap((l) => boxesOf(l).map((q) => padded(q, pad)))];
        const was = inWay.map((l) => ({ l, s: { x: l.x, y: l.y, lines: l.lines, w: l.w, h: l.h, box: l.box, cands: l.cands } }));
        if (!inWay.every((l) => makeRoomFor(l, keep))) for (const { l, s } of was) Object.assign(l, s);
      }
    }
    if (best) { fellBack(place(best.c)); return; }
    if (misled) { fellBack(place(misled)); return; }
    const all = tryAt(1);
    if (all.length) fellBack(place(all[0]));
  }

  // A fixture's label (placed after the rooms and openings, see fixtureTexts). → label | null
  function fixtureLabel(f) {
    const text = String(safeCall(labelHooks.fixtureLabel, f) || '').trim();
    if (!text) return null;
    // Other fixtures (a column in a 옷장) are avoided like the symbols inside the box.
    const area = fixtureTextArea(f, project, derived, fixtureBoxes);
    if (!area) return null;
    const { full } = area;
    let box = area.box;
    const tw = width(text, fonts.fixture);
    // A plain box with its inner line drawn: the text keeps inside that line (user 2026-10-25). The
    // drawing decides by the same rule (fixtureInnerLineDrawn), also for the part of the box another
    // fixture leaves free (checker 2026-10-25: a 수납장 with a 보일러 over its end had its label pushed
    // across the inner line).
    const em = fonts.fixture * wpu;
    const inner = !!fixtureInner && isPlainBox(f) && fixtureInnerLineDrawn(area, fixtureInner.gap, fixtureInner.line, tw, em);
    if (inner) {
      const inset = fixtureInnerTextInset(fixtureInner.gap, fixtureInner.line);
      box = { ...box, w: Math.max(0, box.w - 2 * inset), h: Math.max(0, box.h - 2 * inset) };
    }
    const fit = fixtureTextFit(tw, em, box.w, box.h, inner);
    let { rot, k } = fit;
    let lines = [{ text, size: fonts.fixture * k, color: LABEL_COLORS.fixture, weight: 'normal' }];
    // Too long even at 70 % (final review 2026-10-28, C1: '신발장 600' in an 8 × 4.7 mm box spilled onto
    // the wall and a door frame): the name over the size on two lines, else the name alone, else the name
    // as small as it has to be (at least half size). Never across the wall.
    if (!fit.fits) {
      const m = /^(.*\S)\s+(\d[\d*×x]*)$/.exec(text);
      const tries = m ? [[m[1], m[2]]] : [];
      let done = false;
      for (const parts of tries) {
        const twp = Math.max(...parts.map((t) => width(t, fonts.fixture)));
        const f2 = fixtureTextFit(twp, em * (parts.length > 1 ? LINE_HEIGHT * parts.length : 1), box.w, box.h, true);
        if (!f2.fits) continue;
        rot = f2.rot; k = f2.k;
        lines = parts.map((t) => ({ text: t, size: fonts.fixture * k, color: LABEL_COLORS.fixture, weight: 'normal' }));
        done = true;
        break;
      }
      // The measured size is a typed value printed nowhere else (round 3, 2026-11-01: C1's 신발장 600, C3's
      // 신발장 1000 and D1's 옷장 1200 printed as the name alone in every output, although the size fits
      // their boxes at 55–60 %): before the name alone, the name over the size and 'name size' on one line,
      // across or turned along the box, as large as fits between half and 70 % size.
      if (!done && m) {
        let best = null;
        for (const parts of [[m[1], m[2]], [text]]) {
          const twp = Math.max(...parts.map((t) => width(t, fonts.fixture)));
          const tall = em * LINE_HEIGHT * parts.length;   // the whole block inside the box
          for (const [r, along, across] of [[0, box.w, box.h], [-90, box.h, box.w]]) {
            const kk = Math.min(MIN_NAME_SCALE, twp > 0 ? (along * 0.95) / twp : Infinity, tall > 0 ? (across * 0.95) / tall : Infinity);
            if (kk >= 0.5 && (!best || kk > best.k + 1e-9)) best = { k: kk, r, parts };
          }
        }
        if (best) {
          rot = best.r; k = best.k;
          lines = best.parts.map((t) => ({ text: t, size: fonts.fixture * k, color: LABEL_COLORS.fixture, weight: 'normal' }));
          done = true;
        }
      }
      if (!done && m) {
        // (before the name alone at 70 %: tried after the size-keeping forms above)
        const nameOnly = m[1];
        const twn0 = width(nameOnly, fonts.fixture);
        const f3 = fixtureTextFit(twn0, em, box.w, box.h, true);
        if (f3.fits) {
          rot = f3.rot; k = f3.k;
          lines = [{ text: nameOnly, size: fonts.fixture * k, color: LABEL_COLORS.fixture, weight: 'normal' }];
          done = true;
        }
      }
      if (!done && m) {
        const twn = width(m[1], fonts.fixture);
        const avail = (rot ? box.h : box.w) * 0.95;
        k = Math.max(0.5, Math.min(MIN_NAME_SCALE, avail / twn));
        lines = [{ text: m[1], size: fonts.fixture * k, color: LABEL_COLORS.fixture, weight: 'normal' }];
      } else if (!done && !withCands) {
        // A name without a size (세면대, 보일러) as small as it has to be too, along the box's longer way
        // (round 2, 2026-10-31: it stopped at 70 % and spilled 0.8–1.8 mm past the box, C3 / D1). On paper;
        // the screen and 치수선 없이 have their own smaller spots in the box (ui/render.js).
        const best = [[0, box.w, box.h], [-90, box.h, box.w]]
          .map(([r, along, across]) => ({ r, kk: Math.min((along * 0.95) / tw, em > 0 ? (across * 0.95) / em : Infinity) }))
          .sort((p, q) => q.kk - p.kk)[0];
        rot = best.r;
        k = Math.max(0.5, Math.min(k, best.kk));
        lines = [{ text, size: fonts.fixture * k, color: LABEL_COLORS.fixture, weight: 'normal' }];
      }
    }
    const b = block(lines);
    // halo: drawn with a white outline, so a line of the symbol under it never strikes through it;
    // not on the plain gray boxes (싱크대, 옷장, 신발장), where no line crosses the text.
    const halo = !hasGrayFill(f);
    let cands = null;
    if (withCands) {
      // Screen: in the box, smaller, then just outside the box's front (a small fixture far out).
      // (A label on two lines, the name over its size, keeps both lines in these spots, the name alone
      // only after them: round 2 finisher, 2026-10-31, C4 치수선 없이: '세탁기 700' came out as '세탁기'
      // once a room name stood beside its box, the smaller spot holding only the first line.)
      cands = [cand(box.center.x, box.center.y, rot, lines, b)];
      const small = lines.map((ln) => ({ ...ln, size: ln.size * 0.8 }));
      cands.push(cand(box.center.x, box.center.y, rot, small, block(small)));
      if (lines.length > 1) {
        const name = [{ ...lines[0], size: lines[0].size * 0.8 }];
        cands.push(cand(box.center.x, box.center.y, rot, name, block(name)));
      }
      // (the whole label, its size too, as in 0.6.8: round 3, 2026-11-01)
      const flat = [{ ...lines[0], text, size: fonts.fixture }];
      const bf = block(flat);
      const front = frontOf(f);
      const reach = Math.abs(front.x) * (full.w / 2 + bf.w / 2) + Math.abs(front.y) * (full.h / 2 + bf.h / 2) + 0.4 * bf.h;
      cands.push(cand(full.center.x + front.x * reach, full.center.y + front.y * reach, 0, flat, bf));
    }
    return settle({
      key: `fixture:${f.id}`, kind: 'fixture', refId: f.id, x: box.center.x, y: box.center.y,
      base: { x: full.center.x, y: full.center.y }, rot, lines, lineHeight: LINE_HEIGHT, w: b.w, h: b.h, halo, cands,
    });
  }
}

// The part of a fixture box (along its long axis) outside the boxes given as box.avoid (symbols drawn
// in it, other fixtures over it): the larger free stretch. → { center, w, h }
function freePartOf(box) {
  const long = box.w >= box.h ? 'x' : 'y';
  const size = long === 'x' ? box.w : box.h;
  let lo = box.center[long] - size / 2, hi = box.center[long] + size / 2;
  for (const a of box.avoid || []) {
    const alo = long === 'x' ? a.minX : a.minY, ahi = long === 'x' ? a.maxX : a.maxY;
    if (ahi <= lo || alo >= hi) continue;
    if (alo - lo >= hi - ahi) hi = Math.max(lo, alo); else lo = Math.min(hi, ahi);
  }
  if (!(hi - lo > 0.25 * size)) return box; // the symbol fills the box: keep the centre
  const center = { ...box.center, [long]: (lo + hi) / 2 };
  return long === 'x' ? { center, w: hi - lo, h: box.h } : { center, w: box.w, h: hi - lo };
}

// Where the label of fixture f goes (world mm): `full`, its whole box (labelHooks.fixtureBox, else read
// from the record), and `box`, the part of it no other fixture covers (fixtureBoxes: fixtureObstacles of
// the project; a column standing in a 옷장). placeLabels and the drawing of the inner outline
// (ui/draw-fixtures.js) both use it. → { full, box } | null
export function fixtureTextArea(f, project, derived, fixtureBoxes = null) {
  let full = safeCall(labelHooks.fixtureBox, f, project, derived) || defaultFixtureBox(f);
  if (!full || !full.center) {
    const n = normalizeFixture(f);
    const b = n ? fixtureBounds(n) : null;
    if (!b) return null;
    full = { center: { x: n.x, y: n.y }, w: b.maxX - b.minX, h: b.maxY - b.minY, avoid: [] };
  }
  const own = { minX: full.center.x - full.w / 2, minY: full.center.y - full.h / 2, maxX: full.center.x + full.w / 2, maxY: full.center.y + full.h / 2 };
  const id = f && f.id;
  const others = (fixtureBoxes || fixtureObstacles(project)).filter((ob) => ob.id !== id && overlapArea(own, ob) > 0);
  const box = freePartOf(others.length ? { ...full, avoid: [...(full.avoid || []), ...others] } : full);
  return { full, box };
}

// Is the inner outline of a plain box drawn, its label area being `area` (fixtureTextArea)? As
// fixtureInnerLineShown for the whole box, and the label (tw wide at size em; 0: none) must also fit
// inside the line in the part of the box other fixtures leave free (else the label would be pushed
// across the line: the fixture keeps its plain outline, its label as in 0.6.5). gap / line / tw / em in
// world mm. → bool
export function fixtureInnerLineDrawn(area, gap, line, tw = 0, em = 0) {
  if (!area || !area.full) return false;
  const { full, box } = area;
  if (!fixtureInnerLineShown(full.w, full.h, gap, line, tw, em)) return false;
  if (!(tw > 0) || !box) return true;
  const inset = fixtureInnerTextInset(gap, line);
  return fixtureTextFit(tw, em, box.w - 2 * inset, box.h - 2 * inset, true).fits;
}

// Unit vector toward a fixture's front (away from the wall its back stands against).
function frontOf(f) {
  const rot = ((Math.round(Number(f && f.rot) || 0) % 360) + 360) % 360;
  if (rot === 90) return { x: -1, y: 0 };
  if (rot === 180) return { x: 0, y: -1 };
  if (rot === 270) return { x: 1, y: 0 };
  return { x: 0, y: 1 };
}
