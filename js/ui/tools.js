// Tool state machine for the plan canvas (dev/DESIGN.md §5; plan §2-5, §2-6).
//   wall    (벽)       stroke -> store.addStroke(points, { allowDiagonal, snapMM }); a clearly slanted stroke is
//                      a diagonal wall by itself (allowDiagonal 'auto'; Shift still makes every slanted piece
//                      diagonal, not advertised; the old pause at the end no longer does, 2026-10-20)
//   select  (선택)     tap selects; drag a corner moves it; drag a text (room name with its H, a
//                      window/door or fixture label, a dimension number in 치수선 보기) moves the text
//                      (plan §2-7; one undo step; a long press on a moved text offers [위치 되돌리기];
//                      a fixture's label inside the fixture only once the fixture is selected);
//                      drag a window/door or a fixture moves it; drag a wall (its band, not its ends) moves it
//                      sideways with the walls on its line (core/wallmove.js, user 2026-12-19), also from right
//                      beside a window/door or fixture that would reach for the press, when the drag goes across
//                      the wall (_wallBeside); where walls meet, the wall the drag goes across (_mostCrossed); drag
//                      elsewhere pans the view
//   room    (실 추가)  drag a rectangle -> ask 가로×세로 -> store.addRectRoom(...)
//   divider (구역 나누기) stroke -> store.addDivider(p, q, { snapMM }) (a dashed line, no wall)
//   window / door (창 / 문)  drag a ghost onto a wall, or tap a wall (openings-ui.js OpeningTool)
//   fixture (설비)     type chips + tap/drag to place (fixtures-ui.js FixtureTool, gets every gesture)
//   light   (조명)     a tap puts a light exactly there; a tap on a light selects it ([지우기]), a drag on it moves it,
//                      a drag elsewhere moves the view (lights-ui.js LightTool, gets every gesture, a tap on a room
//                      name too: no name field)
//   memo    (메모)     handwriting pen / eraser (memo-ui.js MemoTool, gets every gesture)
//   eraser  (지우개)   rub or tap what should go: a touched wall as its whole straight wall, each touched
//                      window / door / fixture / memo stroke / 구역 나누기 line; red preview while rubbing,
//                      one undo step (eraser-ui.js EraserTool, gets every gesture; no panels, no names)
// In EVERY tool a gesture with a pen's side button or eraser end held (g.erase, input.js; not reported by the
// Galaxy Tab S9 FE, and not mentioned on screen) is the 지우개's rub (the EraserTool gets it; the tool stays).
// In every tool except 설비, 조명, 메모 and 지우개 a tap opens the panel of what is under it: a room NAME (the room
// panel with its name field open), a light (selected: its bar with [지우기]; not in 창 / 문, whose own taps put or
// open a window / door), a window/door, a fixture, a wall (length panel) or a room (room panel), in that order; a
// tap on no light unselects the selected one. In 선택 a drag that starts on a light moves it. A window/door counts
// only on its symbol in the wall band (OpeningTool
// .tapOnSymbol), so a tap just inside the room next to it still opens the wall's length panel (in the
// 창 / 문 tools, and for drags, the wider reach stays). The length panel gets the tap point: the ▶ goes
// to the room on the tapped side (panel.openEdge { at }). A fixture standing against a wall (a sink) does
// not hide that wall either: a tap on the wall band or within WALL_FACE_PX of its face opens the wall's
// length panel, deeper in the fixture's panel (which has [벽 길이 ▶] too). In 선택 a tap opens a wall wherever one is
// drawn, however thick and however big it is seen (_edgeUnder). In 설비 and 메모 too, a TAP right on a room
// name opens its name field (the tool gets the gesture only once it moves past the tap distance, so
// drags and strokes that start on a name still place / write as usual).
// InputController reports gestures here; this module never touches pointer events itself.
import { HIT, formatMM, formatPlain } from './theme.js';
import { roundTo } from './panel.js';
import { OpeningTool } from './openings-ui.js';
import { wallThickness, finishBeside, wallsAt } from '../core/dims.js';
import { normalizeFixture, fixtureBounds, fixtureAt } from '../core/fixtures.js';
import { straightenStroke } from '../core/sketch.js';

export const TOOL_NAMES = ['wall', 'select', 'room', 'divider', 'window', 'door', 'fixture', 'light', 'memo', 'eraser'];

// No tool hint line over the plan (tablet test 2026-10-29: "위쪽 문구 삭제"); how each tool works is in
// 앱_사용방법.md. Nothing on screen mentions the S Pen side button any more: the Galaxy Tab S9 FE's Chrome
// never reports it (input.js), although the rub stays for pens that do.

const DRAG_SLOP_PX = 8;
// The tap distance of input.js (a tap is decided by movement only): a gesture that starts on a room
// name in 설비 / 메모 goes to that tool once it moves this far.
const TAP_SLOP_PX = { touch: 12, pen: 8, mouse: 5 };
const tapSlop = (g) => TAP_SLOP_PX[g.pointerType] || DRAG_SLOP_PX;
// A press this long on a moved text (no movement) offers to put it back (선택).
const LONG_PRESS_MS = 600;
// Room name hit boxes: the text itself (+2 px), or a near miss (+10 px) where no wall is.
const NAME_PAD_PX = { exact: 2, near: 10 };
const TAP_LIKE_PX = 20;   // a rejected wall stroke that moved less than this is handled as a tap
// A finger's tap may slide: a short wall stroke with an end in the open needs this much from a finger (the
// engine keeps one from 0.75 × the 18 px snap for the pen; core/graph.js shortStroke).
const SHORT_TOUCH_PX = TAP_LIKE_PX;
// A tap this close past a wall's face (finish included) is a tap on that wall even where a fixture stands
// against it (at most a third of the fixture's depth, so the fixture itself stays tappable).
const WALL_FACE_PX = 6;
// 선택, a drag on a wall: what takes hold of it. The wall band itself; beside it this far past its face, and for a
// thin wall (a far view) this far from its middle by the pointer; never more than this part of the way to the
// next wall, so that a drag in the open of a small room moves the view.
const WALL_GRAB_PX = { face: 4, touch: 11, pen: 7, mouse: 6, part: 1 / 4 };
// A wall dropped less than this across its line is where it was.
const WALL_STILL_PX = 3;
// Walls this near to one direction (the sine between them, as dims.js isStraightOn) are told apart by their place, not
// by the way of a drag.
const ONE_LINE_SIN = 0.3;
// What is said when a dragged wall was not moved (store.lastWallMove.why; 'still': nothing).
const WALL_ENDS_TEXT = '이 모양은 벽째로 옮길 수 없습니다. 벽 끝을 끌어 옮겨 주세요.';
const WALL_DRAG_TEXT = {
  corner: '숫자를 넣은 벽에 닿은 사선이라 옮기지 않았습니다. 그 숫자를 지우면 옮길 수 있습니다.',
  overlap: '그 자리로 옮기면 벽이 다른 벽과 겹치거나 없어집니다. 옮기지 않았습니다.',
  opening: '벽이 창이나 문의 폭보다 짧아져서 옮기지 않았습니다.',
  shape: WALL_ENDS_TEXT, solve: WALL_ENDS_TEXT,
};
// A dragged wall takes the typed numbers of its rooms along (store.lastWallMove.values); at most this many are named.
const WALL_NUMBERS = 3;
const NODE_HELD_TEXT = '숫자로 정해진 모서리라 옮겨지지 않았습니다. 벽을 끌거나 숫자를 고쳐 주세요.';
// 실 추가: a drag shorter than this on the screen (from corner to corner) is a tap or a slip of the hand,
// like a wall stroke under TAP_LIKE_PX. No size in mm is too small for a room (user 2026-12-15: there
// are very small rooms; before, a side under 300 mm was refused): zoomed in, a 50 mm room is dragged as it
// is, and any size can be typed in the panel that opens (also a side dragged flat).
const RECT_MIN_PX = TAP_LIKE_PX;
const AXIS_SNAP_DEG = 20;
// While a wall is drawn, the stroke so far is straightened again at most this often (ms) to show the
// diagonal colour and the '사선' pill when it would make a diagonal wall.
const DIAGONAL_PREVIEW_MS = 80;

export class ToolController {
  // ctx: { store(), view, panel, command(fn, label) -> bool, toast(msg, opts), requestRender(),
  //        onToolChange(name),
  //        openOpening(id, { at })  open the window/door panel (OpeningPanel.open; at = the tap point)
  //        openingPrefs             shared OpeningPrefs (the panel uses the same instance)
  //        fixtureTool, memoTool, eraserTool   FixtureTool / MemoTool / EraserTool (optional)
  //        lightTool                LightTool (optional; 조명, and a light tapped or dragged in the other tools)
  //        tapExtra(world) -> bool  optional: a tap the editor handles first (e.g. a dimension in 보기)
  //        roomNameAt(world) -> roomId | null   optional: the room whose name text is under the point
  //        labelAt(screen) -> hit | null        optional (선택): the movable text under a screen point,
  //                                             { key, kind, moved, ... } (main.js)
  //        labelMove(hit, dx, dy) -> move | null   the label move for a drag by (dx, dy) screen px
  //        onLabelLongPress(hit)                a long press on a moved text ([위치 되돌리기]) }
  constructor(ctx) {
    this.ctx = ctx;
    this.tool = 'wall';
    this.overlay = null;   // passed to renderOverlay()
    this.active = null;    // per-gesture state
    // While a text is dragged: { key, move } (core/labels.js applyLabelMove); the editor draws the
    // plan as the move would leave it.
    this.labelPreview = null;
    this.openings = new OpeningTool({
      store: ctx.store,
      view: ctx.view,
      command: ctx.command,
      toast: ctx.toast,
      requestRender: ctx.requestRender,
      openPanel: (id, opts) => (ctx.openOpening ? ctx.openOpening(id, opts) : undefined),
      prefs: ctx.openingPrefs,
    });
    // [벽 길이 ▶] in the fixture panel opens this length panel (the editor gives the 설비 tool none).
    const fp = ctx.fixtureTool && ctx.fixtureTool.panel;
    if (fp && !fp.openEdge && ctx.panel && typeof ctx.panel.openEdge === 'function') {
      fp.openEdge = (edgeId, prefer) => ctx.panel.openEdge(edgeId, prefer);
    }
  }

  // The controller that takes every gesture in the current tool (설비, 조명, 메모, 지우개), or null.
  _delegate() {
    if (this.tool === 'fixture') return this.ctx.fixtureTool || null;
    if (this.tool === 'light') return this.ctx.lightTool || null;
    if (this.tool === 'memo') return this.ctx.memoTool || null;
    if (this.tool === 'eraser') return this.ctx.eraserTool || null;
    return null;
  }

  setTool(name) {
    if (!TOOL_NAMES.includes(name)) return;
    this.cancel();
    const prev = this._delegate();
    this.tool = name;
    const next = this._delegate();
    if (prev && prev !== next && prev.deactivate) prev.deactivate();
    if (next && next.activate) next.activate();
    if (this.ctx.onToolChange) this.ctx.onToolChange(name);
    this.ctx.requestRender();
  }

  // Esc: drop the gesture or pending rectangle. Returns true if something was cancelled.
  cancel() {
    let done = false;
    this.labelPreview = null;
    if (this.active) {
      this.active = null;
      done = true;
    }
    if (this.overlay) {
      this.overlay = null;
      done = true;
    }
    if (this.openings.cancel()) done = true;
    if (this.ctx.fixtureTool && this.ctx.fixtureTool.cancel()) done = true;
    if (this.ctx.lightTool && this.ctx.lightTool.cancel()) done = true;
    if (this.ctx.memoTool && this.ctx.memoTool.cancel()) done = true;
    if (this.ctx.eraserTool && this.ctx.eraserTool.cancel()) done = true;
    if (this.ctx.panel.mode === 'rect') {
      this.ctx.panel.close();
      done = true;
    }
    this.ctx.requestRender();
    return done;
  }

  snapMM() {
    return clamp(HIT.snapPx / this.ctx.view.scale, 30, 600);
  }

  // ---- gesture handlers (from InputController) ---------------------------------------------

  onGestureStart(g) {
    if (this.ctx.panel.mode === 'rect') {
      // A new gesture while the size panel is open abandons the drawn rectangle.
      this.ctx.panel.close();
      this.overlay = null;
    }
    if (g.erase && this.ctx.eraserTool) {
      // S Pen side button (or eraser end) held: the 지우개's rub in any tool (red preview, erased on lift,
      // one undo step, its toast); the current tool stays.
      this.active = { kind: 'delegate', to: this.ctx.eraserTool, erase: true };
      this.ctx.eraserTool.onGestureStart(g);
      return undefined;
    }
    const d = this._delegate();
    if (d) {
      // Right on a room name (and not on a resize handle): wait — a tap renames the room, a drag or
      // stroke goes to the tool as usual once it moves past the tap distance. The 지우개 takes every
      // gesture at once: a name is never erased, and a tap there erases what is under it (the preview
      // shows it from the first point). So does the 조명 tool: a tap on a name puts a light there.
      const onHandle = d.handleAt && g.screen && g.screen.length && d.handleAt(g.screen[0]);
      const nameRoom = onHandle || this.tool === 'eraser' || this.tool === 'light' ? null : this._roomNameAt(g.points[0], NAME_PAD_PX.exact);
      if (nameRoom) {
        this.active = { kind: 'delegate', to: d, nameRoom, pending: true };
        return undefined;
      }
      this.active = { kind: 'delegate', to: d };
      d.onGestureStart(g);
      return undefined;
    }
    const start = g.points[0];
    const fx = this.ctx.fixtureTool;
    // A resize handle of the selected fixture (shown while its panel is open, whatever the tool)
    // wins over everything else: it may lie on a corner or a wall.
    if (fx && fx.handleAt && g.screen && g.screen.length && fx.handleAt(g.screen[0])) {
      fx.onGestureStart(g);
      this.active = { kind: 'delegate', to: fx };
      return undefined;
    }
    if (this.tool === 'window' || this.tool === 'door') {
      this.openings.onGestureStart(g, this.tool);
      // A tap on a room name renames the room instead (decided when the gesture ends).
      this.active = { kind: 'opening', nameRoom: this._roomNameAt(start, NAME_PAD_PX.exact) };
    } else if (this.tool === 'select') {
      const node = this._nodeNear(start);
      const label = node ? null : this._labelAt(g.screen && g.screen[0]);
      const lt = this.ctx.lightTool;
      if (node) {
        this.active = { kind: 'node', nodeId: node.id, dragging: false };
      } else if (label) {
        // A text (room name + H, window/door or fixture label, dimension number): a drag moves the
        // text only; a tap does what a tap does (a room name opens its name field).
        this.active = { kind: 'label', hit: label, dragging: false, move: null };
      } else if (lt && lt.hitTest(start)) {
        // A light (drawn over everything but the texts): a drag moves it, a tap selects it (lights-ui.js).
        lt.onGestureStart(g);
        this.active = { kind: 'delegate', to: lt };
      } else if (this.openings.tryStartDrag(g)) {
        // Corner drags keep priority; then a window or door under the pointer is dragged (a TAP is
        // decided by _tap, where a window/door counts only on its wall band). From the black wall beside it
        // (`wall`) the direction decides whose drag it is, as for a fixture below (_settleDrag).
        this.active = { kind: 'opening', drag: true, wall: this._wallBeside(start, g.pointerType) };
      } else if (fx && fx.hitTest(start)) {
        // A fixture is dragged like in the 설비 tool (a tap opens its panel).
        // A tap right on a room name drawn over the fixture still renames the room (as in the other
        // tools); a drag moves the fixture. A tap on the wall it stands against, or just past that wall's
        // face, is a tap on the wall (_tap).
        fx.onGestureStart(g);
        this.active = {
          kind: 'delegate', to: fx, nameRoom: this._roomNameAt(start, NAME_PAD_PX.exact),
          wallTap: !!this._wallFaceAt(start, fx.hitTest(start)), wall: this._wallBeside(start, g.pointerType),
        };
      } else {
        // A wall or 구역 나누기 선 is dragged sideways (a tap opens its length panel, _tap); anywhere else the drag
        // moves the view. Where walls meet, several may be meant (`walls`): the way of the drag tells (_mostCrossed).
        const walls = this._wallsNear(start, g.pointerType);
        this.active = walls.length ? { kind: 'wall', edgeId: walls[0], walls, dragging: false } : { kind: 'pan', nodeId: null, dragging: false };
      }
    } else if (this.tool === 'room') {
      this.active = { kind: 'rect' };
    } else {
      this.active = { kind: 'stroke' };
    }
    return undefined;
  }

  onGestureMove(g) {
    let a = this.active;
    if (!a) return;
    if (a.wall && g.maxMovePx >= tapSlop(g)) a = this._settleDrag(a, g);
    if (a.kind === 'delegate') {
      if (a.pending) {
        // Still a press on a room name: hand the gesture to the tool once it is a drag.
        if (g.maxMovePx < tapSlop(g)) return;
        a.pending = false;
        a.to.onGestureStart(g);
      }
      a.to.onGestureMove(g);
      return;
    }
    if (a.kind === 'opening') { this.openings.onGestureMove(g); return; }
    const moved = g.maxMovePx >= DRAG_SLOP_PX;
    if (a.kind === 'label') {
      if (moved && g.screen && g.screen.length) {
        a.dragging = true;
        const s0 = g.screen[0], s1 = g.screen[g.screen.length - 1];
        a.move = this.ctx.labelMove ? this.ctx.labelMove(a.hit, s1.x - s0.x, s1.y - s0.y) : null;
        this.labelPreview = a.move ? { key: a.hit.key, move: a.move } : null;
        this.ctx.requestRender();
      }
      return;
    }
    if (a.kind === 'stroke') {
      if (moved) this.overlay = { stroke: { points: g.points, held: this.tool === 'wall' && this._diagonalPreview(a, g) } };
    } else if (a.kind === 'rect') {
      if (moved) {
        const p = g.points[0], q = g.points[g.points.length - 1];
        const w = roundTo(Math.abs(q.x - p.x), 10), h = roundTo(Math.abs(q.y - p.y), 10);
        this.overlay = { rect: { a: p, b: q, label: `${formatMM(w)} × ${formatMM(h)}` } };
      }
    } else if (a.kind === 'pan') {
      const n = g.screen.length;
      if (n >= 2) {
        const s1 = g.screen[n - 1], s0 = a.lastScreen || g.screen[0];
        this.ctx.view.panBy(s1.x - s0.x, s1.y - s0.y);
        a.lastScreen = s1;
      }
    } else if (a.kind === 'node') {
      if (moved) {
        a.dragging = true;
        const at = g.points[g.points.length - 1];
        this.overlay = { ghost: { at, links: this._neighbours(a.nodeId) } };
      }
    } else if (a.kind === 'wall') {
      // From where the gesture is no tap any more (a tap opens the length panel).
      if (g.maxMovePx >= tapSlop(g)) {
        this._holdWall(a, g);
        const by = this._wallShift(a.edgeId, g);
        const wall = by && this.ctx.store().wallMovePreview(a.edgeId, by.dx, by.dy);
        this.overlay = wall ? { wall } : null;
      }
    }
    this.ctx.requestRender();
  }

  onGestureEnd(g) {
    let a = this.active;
    if (a && a.wall && !g.isTap) a = this._settleDrag(a, g);   // past the tap distance only where it was let go
    if (a && a.kind === 'wall' && !g.isTap) this._holdWall(a, g);
    this.active = null;
    if (!a) return;
    if (a.kind === 'delegate') {
      if (g.isTap && a.nameRoom) {
        if (!a.pending && a.to.onGestureCancel) a.to.onGestureCancel(g);
        this.ctx.panel.openRoom(a.nameRoom, { editName: true });
        this.ctx.requestRender();
        return;
      }
      if (g.isTap && a.wallTap) {
        if (!a.pending && a.to.onGestureCancel) a.to.onGestureCancel(g);
        this._tap(g.points[0]);
        this.ctx.requestRender();
        return;
      }
      if (a.pending) a.to.onGestureStart(g);
      a.to.onGestureEnd(g);
      this.ctx.requestRender();
      return;
    }
    if (a.kind === 'label') {
      this.labelPreview = null;
      if (a.dragging && !g.isTap) {
        const move = a.move;
        const store = this.ctx.store();
        if (move && typeof store.moveLabel === 'function') {
          const ok = this.ctx.command(() => store.moveLabel(move), '글자 옮기기');
          if (ok && !this._labelHintShown) {
            this._labelHintShown = true;
            this.ctx.toast('글자를 옮겼습니다. 옮긴 글자를 길게 누르면 원래 자리로 되돌릴 수 있습니다.', { ms: 4000 });
          }
        }
        this.ctx.requestRender();
        return;
      }
      // A long press on a moved text: put it back?
      const held = g.startTime != null && performance.now() - g.startTime >= LONG_PRESS_MS;
      if (held && a.hit.moved && this.ctx.onLabelLongPress) {
        this.ctx.onLabelLongPress(a.hit);
        this.ctx.requestRender();
        return;
      }
      this.overlay = null;
      this._tap(g.points[0]);
      this.ctx.requestRender();
      return;
    }
    if (a.kind === 'opening') {
      if (g.isTap && a.nameRoom && !this._nameHidesOpening(a.nameRoom, g.points[0])) {
        this.openings.onGestureCancel();
        this.ctx.panel.openRoom(a.nameRoom, { editName: true });
        this.ctx.requestRender();
        return;
      }
      if (g.isTap && a.drag) {
        // 선택: a tap near a window/door is a tap like in the other tools (inside the room → the wall).
        this.openings.onGestureCancel();
        this._tap(g.points[0]);
        this.ctx.requestRender();
        return;
      }
      // OpeningTool handles its own taps: on an opening → its panel; near a wall → place one there.
      this.openings.onGestureEnd(g);
      this.ctx.requestRender();
      return;
    }
    if (g.isTap) {
      this.overlay = null;
      this._tap(g.points[0]);
      this.ctx.requestRender();
      return;
    }
    if (a.kind === 'stroke') {
      this.overlay = null;
      if (this.tool === 'wall') this._finishWall(g);
      else this._finishDivider(g);
    } else if (a.kind === 'rect') {
      this._finishRect(g);
    } else if (a.kind === 'node') {
      this.overlay = null;
      if (a.dragging) {
        const at = g.points[g.points.length - 1];
        const store = this.ctx.store();
        const before = store.project;
        let moved = true;
        // A loose wall end dropped on a wall or corner joins it (#12) within the same 18 px the pen snaps.
        this.ctx.command(() => { moved = store.moveNode(a.nodeId, at.x, at.y, { snapMM: this.snapMM() }); }, '모서리 옮기기');
        if (!moved && store.lastMoveProblem) {
          this.ctx.toast('그 자리로 옮기면 벽이 다른 벽과 겹치거나 없어집니다. 옮기지 않았습니다.', { type: 'warn' });
        } else if (moved && nodeStayed(before, store.project, a.nodeId, at, this.ctx.view.scale)) {
          this.ctx.toast(NODE_HELD_TEXT, { type: 'warn', ms: 4000 });
        }
      }
    } else if (a.kind === 'wall') {
      this.overlay = null;
      if (a.dragging) this._dropWall(a.edgeId, g);
    }
    this.ctx.requestRender();
  }

  onGestureCancel(g) {
    const a = this.active;
    this.active = null;
    this.labelPreview = null;
    if (a && a.kind === 'delegate' && !a.pending && a.to.onGestureCancel) a.to.onGestureCancel(g);
    this.openings.onGestureCancel();
    if (this.ctx.panel.mode !== 'rect') this.overlay = null;
    this.ctx.requestRender();
  }

  // A press on the black wall beside a window, door or fixture (active.wall, _wallBeside): not known yet whose drag it
  // is. Their tool gets the moves as ever, but the editor draws no preview of it (main.js): it would be gone again
  // where the wall is the one that moves.
  get undecided() {
    return !!(this.active && this.active.wall);
  }

  // Such a press once it is no tap any more: across the wall it is a drag of the wall from here on, along it one of the
  // window, door or fixture. → the active gesture
  _settleDrag(a, g) {
    const edgeId = a.wall;
    a.wall = null;
    if (!this._goesAcross(edgeId, g)) return a;
    if (a.kind === 'delegate') a.to.onGestureCancel(g);
    else this.openings.onGestureCancel();
    this.active = { kind: 'wall', edgeId, dragging: true };
    return this.active;
  }

  // A press on walls that is no tap any more has hold of one of them from here on.
  _holdWall(a, g) {
    if (a.dragging) return;
    a.edgeId = this._mostCrossed(a.walls, g);
    a.dragging = true;
  }

  // ---- actions --------------------------------------------------------------------------------

  _tap(world) {
    const store = this.ctx.store();
    const panel = this.ctx.panel;
    if (this.ctx.tapExtra && this.ctx.tapExtra(world)) return;
    // The room's name text: the room panel with the name field open (on-screen keyboard). Right on
    // the letters it wins over everything; a near miss counts only when no wall is under the finger
    // (zoomed far out, names cover the walls of small rooms).
    const named = this._roomNameAt(world, NAME_PAD_PX.exact);
    const lt = this.ctx.lightTool;
    const light = lt ? lt.hitTest(world) : null;
    // A tap on no light unselects the selected one.
    if (lt && !light) lt.select(null);
    if (named && !this._nameHidesOpening(named, world)) {
      panel.openRoom(named, { editName: true });
      return;
    }
    // A light is drawn over the walls, windows / doors and fixtures: it wins over them.
    if (light) {
      lt.select(light.id);
      return;
    }
    // A window or door, then a fixture: they sit on or against walls, so they win over the wall —
    // a window/door only right on its symbol in the wall band, never from inside the room; a fixture
    // except on the wall band and just past the wall's face (_wallFaceAt), where the wall wins.
    if (this.openings.tapOnSymbol(world)) return;
    const fx = this.ctx.fixtureTool;
    const hit = fx && fx.hitTest(world);
    let edgeId = hit ? this._wallFaceAt(world, hit) : null;
    if (hit && !edgeId) {
      fx.openFixture(hit.id);
      return;
    }
    let roomId = null;
    try {
      edgeId = edgeId || this._edgeUnder(world);
      if (!edgeId) roomId = store.roomAt(world);
    } catch (err) {
      console.error(err);
    }
    const nearName = edgeId ? null : this._roomNameAt(world, NAME_PAD_PX.near);
    if (nearName) {
      panel.openRoom(nearName, { editName: true });
    } else if (edgeId) {
      // The ▶ goes to the room on the tapped side of the wall; the room being measured is kept only
      // for a tap right on the wall band (panel._fieldAt).
      const cur = panel.highlight.activeSide;
      panel.openEdge(edgeId, { at: { x: world.x, y: world.y }, roomId: cur ? cur.roomId : null });
    } else if (roomId) {
      panel.openRoom(roomId);
    } else if (panel.isOpen) {
      panel.close();
    } else if (this.ctx.closePanels) {
      this.ctx.closePanels();
    }
  }

  _finishWall(g) {
    const store = this.ctx.store();
    // Slanted strokes become diagonal walls by themselves ('auto'); Shift (PC, not in the hint) makes every
    // piece off the 20° snap diagonal. The pen held still at the end no longer does (fixer 2026-10-20: a
    // careful drawer's pause before lifting the pen turned the rounded corner of an L into a diagonal).
    const allowDiagonal = g.shiftKey ? true : 'auto';
    let result = null;
    // A short stroke (far zoom: 예시 세대 A's 550 mm 베란다1 step is 16–26 px) is kept by the engine; from a finger,
    // whose tap may slide, one with an end in the open only from SHORT_TOUCH_PX.
    const opts = { allowDiagonal, snapMM: this.snapMM() };
    if (g.pointerType === 'touch') opts.shortMin = SHORT_TOUCH_PX / this.ctx.view.scale;
    const ok = this.ctx.command(() => {
      result = store.addStroke(g.points, opts);
    }, '벽 그리기');
    if (ok && (!result || !result.edgeIds || !result.edgeIds.length)) {
      // A short wobble on a wall is a press, not a stroke: treat it as a tap (opens the length panel).
      if (g.maxMovePx < TAP_LIKE_PX) {
        this._tap(g.points[0]);
        return;
      }
      this.ctx.toast('선이 너무 짧아서 벽을 만들지 않았습니다.', { type: 'warn' });
    }
    if (this.ctx.panel.mode === 'edge' || this.ctx.panel.mode === 'thickness') this.ctx.panel.close();
  }

  // Would the wall stroke so far make a diagonal wall? (renderOverlay shows the diagonal colour and the
  // '사선' pill.) Shift: yes. Else the points are straightened as addStroke will ('auto'), at most every
  // DIAGONAL_PREVIEW_MS; the answer is kept on the gesture state `a` in between.
  _diagonalPreview(a, g) {
    if (g.shiftKey) return true;
    const now = performance.now();
    if (a.diagonalAt != null && now - a.diagonalAt < DIAGONAL_PREVIEW_MS && g.points.length - a.diagonalN < 12) return !!a.diagonal;
    a.diagonalAt = now;
    a.diagonalN = g.points.length;
    try {
      const segs = straightenStroke(g.points, { cornerTolerance: this.snapMM() / 2, allowDiagonal: 'auto' });
      a.diagonal = segs.some((sg) => sg.orient === 'd');
    } catch (err) {
      console.error(err);
      a.diagonal = false;
    }
    return a.diagonal;
  }

  // The wall goes where it was dropped, the typed numbers with it (one undo step; one line says which), or nothing is done
  // and one line says why.
  _dropWall(edgeId, g) {
    const by = this._wallShift(edgeId, g);
    if (!by || (by.dx === 0 && by.dy === 0)) return;
    const store = this.ctx.store();
    let moved = true;
    this.ctx.command(() => { moved = store.moveWall(edgeId, by.dx, by.dy); }, '벽 옮기기');
    const { why, values } = store.lastWallMove || {};
    if (!moved && WALL_DRAG_TEXT[why]) this.ctx.toast(WALL_DRAG_TEXT[why], { type: 'warn', ms: 4000 });
    else if (moved && values && values.length) this.ctx.toast(wallNumbersText(values), { type: 'ok', ms: 5000 });
  }

  _finishDivider(g) {
    const store = this.ctx.store();
    const p = g.points[0];
    let q = g.points[g.points.length - 1];
    const dx = q.x - p.x, dy = q.y - p.y;
    if (Math.hypot(dx, dy) * this.ctx.view.scale < 20) {
      this.ctx.toast('선이 너무 짧습니다.', { type: 'warn' });
      return;
    }
    // Snap to horizontal/vertical when close (the engine may snap too; doing it here is harmless).
    const ang = Math.abs(Math.atan2(dy, dx) * 180 / Math.PI);
    if (ang < AXIS_SNAP_DEG || ang > 180 - AXIS_SNAP_DEG) q = { x: q.x, y: p.y };
    else if (Math.abs(ang - 90) < AXIS_SNAP_DEG) q = { x: p.x, y: q.y };
    this.ctx.command(() => {
      store.addDivider(p, q, { snapMM: this.snapMM() });
    }, '구역 나누기');
    if (this.ctx.panel.mode === 'edge') this.ctx.panel.close();
  }

  _finishRect(g) {
    const p = g.points[0], q = g.points[g.points.length - 1];
    if (Math.hypot(q.x - p.x, q.y - p.y) * this.ctx.view.scale < RECT_MIN_PX) {
      this.overlay = null;
      this.ctx.toast('조금 더 크게 끌어 주세요. 끌고 나서 가로·세로를 숫자로 넣으면 작은 방도 그 크기로 만들어집니다.', { type: 'warn' });
      return;
    }
    const rect = { a: p, b: q };
    this.ctx.panel.openRect(rect, (rw, rh, typed = {}) => {
      this.overlay = null;
      // Keep the corner where the drag started; grow in the drag direction (the engine grows a typed size
      // away from that corner too).
      const sx = q.x >= p.x ? 1 : -1, sy = q.y >= p.y ? 1 : -1;
      const store = this.ctx.store();
      let result = null;
      // Sizes typed on the numpad are real inner measurements: the engine stores them (exactly as
      // typed) in the same undo step as the walls.
      const measure = { w: !!typed.w, h: !!typed.h };
      const ok = this.ctx.command(() => {
        result = store.addRectRoom(p.x, p.y, sx * rw, sy * rh, { snapMM: this.snapMM(), measure });
      }, '실 추가');
      this.ctx.requestRender();
      if (ok && result && result.roomId) this.ctx.panel.openRoom(result.roomId);
    }, () => {
      this.overlay = null;
      this.ctx.requestRender();
    });
  }

  // ---- hit helpers ----------------------------------------------------------------------------

  // The movable text under a screen point (ctx.labelAt), or null.
  _labelAt(screenPt) {
    if (!screenPt || typeof this.ctx.labelAt !== 'function') return null;
    try {
      return this.ctx.labelAt(screenPt) || null;
    } catch (err) {
      console.error(err);
      return null;
    }
  }

  // An unnamed room's gray placeholder name ('이름 없는 실 1') drawn across a window or door does not hide
  // it: a tap on the symbol opens the window/door (review 2026-10-25: 예시 세대 A o11 in 치수선 보기 opened the
  // room's name field). A real name keeps priority (the surveyor taps it to rename).
  _nameHidesOpening(roomId, world) {
    const store = this.ctx.store();
    const room = store && (store.project.rooms || []).find((r) => r.id === roomId);
    if (room && room.name) return false;
    return !!(world && this.openings.symbolAt(world));
  }

  _roomNameAt(world, padPx) {
    if (!world || typeof this.ctx.roomNameAt !== 'function') return null;
    try {
      return this.ctx.roomNameAt(world, padPx) || null;
    } catch (err) {
      console.error(err);
      return null;
    }
  }

  // The wall or 구역 나누기 선 a tap here opens: the nearest middle line within HIT.edgePx of a 150 mm wall's face. 선택: where
  // none is that near, the nearest of the walls drawn here (the rim of a thick wall seen big opened the room, or nothing
  // at all outside; 2026-12-20). → edge id | null
  _edgeUnder(world) {
    const near = this.ctx.store().edgeAt(world, HIT.edgePx / this.ctx.view.scale + 75);
    return near || (this.tool === 'select' && this._wallsOn(world)[0]) || null;
  }

  // The walls drawn at a point, the nearest first (dims.js wallsAt) → [edge id]
  _wallsOn(world) {
    const { project, derived } = this.ctx.store();
    try {
      return wallsAt(project, derived, world);
    } catch (err) {
      console.error(err);
      return [];
    }
  }

  // The wall a tap beside a fixture (or on one standing against it) opens: _wallFaceNear; 선택: also the nearest of the
  // walls drawn here (a thick wall's rim, the corner past a wall's end) where no window, door or fixture lies over
  // them. (Just past the end of a window _tap still opens the window.) → edgeId | null
  _wallFaceAt(world, fixture = null) {
    const near = this._wallFaceNear(world, fixture);
    if (near || this.tool !== 'select' || !world) return near;
    if (fixtureAt(this.ctx.store().project, world) || this.openings.symbolAt(world, { along: 0, across: 0 })) return null;
    return this._wallsOn(world)[0] || null;
  }

  // The wall under a tap on its band or within WALL_FACE_PX past its face (the finish of that side
  // included), on either side, between the wall's ends; null elsewhere. `fixture` (the one under the tap):
  // the strip is at most a third of its depth across the wall, and an in-wall one (벽 속에 넣기) keeps its
  // own box. A sink standing against the 예시 세대 A 방3 | 주방 wall took 12–16 of 21 taps meant for that wall's
  // length (a blind 2800 went into the sink's 가로). → edgeId | null
  _wallFaceNear(world, fixture = null) {
    const store = this.ctx.store();
    const k = this.ctx.view.scale;
    if (!world || !(k > 0)) return null;
    let edgeId = null;
    try {
      edgeId = store.edgeAt(world, HIT.edgePx / k + 75);
    } catch (err) {
      console.error(err);
      return null;
    }
    const { project, derived } = store;
    const e = edgeId && project.edges.find((x) => x.id === edgeId);
    const A = e && project.nodes.find((n) => n.id === e.a), B = e && project.nodes.find((n) => n.id === e.b);
    if (!A || !B) return null;
    const dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy);
    if (!(L > 0)) return null;
    const along = ((world.x - A.x) * dx + (world.y - A.y) * dy) / L;
    if (along < 0 || along > L) return null;
    // > 0: the left of a → b, as dims.finishBeside counts it.
    const across = ((world.x - A.x) * dy - (world.y - A.y) * dx) / L;
    let fin = { left: 0, right: 0 };
    try { fin = finishBeside(project, derived, edgeId) || fin; } catch (_) { /* no finish */ }
    const face = wallThickness(e, project, derived) / 2 + Math.max(0, (across >= 0 ? fin.left : fin.right) || 0);
    let strip = WALL_FACE_PX / k;
    const f = fixture ? normalizeFixture(fixture) : null;
    if (f) {
      const b = fixtureBounds(f);
      const h = Math.abs(dx) >= Math.abs(dy);
      strip = Math.min(strip, (h ? b.maxY - b.minY : b.maxX - b.minX) / 3);
      if (f.inWall && world.x >= b.minX && world.x <= b.maxX && world.y >= b.minY && world.y <= b.maxY) return null;
    }
    return Math.abs(across) <= face + strip ? edgeId : null;
  }

  // 선택: what a drag from here may take hold of: on the black every wall drawn here and the one a tap opens, which may be
  // a thinner one beside this place (the rim of a thick wall: its middle line is nearer); else the wall or 구역 나누기 선
  // within reach (_wallNear). → [edge id], the nearest first
  _wallsNear(world, pointerType) {
    const on = this._wallsOn(world);
    if (!on.length) {
      const id = this._wallNear(world, pointerType);
      return id ? [id] : [];
    }
    const store = this.ctx.store(), tapped = this._edgeUnder(world);
    const e = on.includes(tapped) ? null : store.project.edges.find((x) => x.id === tapped);
    return e && e.kind !== 'divider' ? [tapped, ...on] : on;
  }

  // 선택: the wall or 구역 나누기 선 a drag from here takes hold of (WALL_GRAB_PX) → edge id | null
  _wallNear(world, pointerType) {
    const { project, derived } = this.ctx.store();
    const k = this.ctx.view.scale;
    if (!world || !(k > 0)) return null;
    const nodes = new Map(project.nodes.map((n) => [n.id, n]));
    const least = (WALL_GRAB_PX[pointerType] || WALL_GRAB_PX.mouse) / k, past = WALL_GRAB_PX.face / k;
    let best = null;
    for (const e of project.edges || []) {
      const A = nodes.get(e.a), B = nodes.get(e.b);
      const dx = A && B ? B.x - A.x : 0, dy = A && B ? B.y - A.y : 0, L = Math.hypot(dx, dy);
      if (!(L > 0)) continue;
      const along = ((world.x - A.x) * dx + (world.y - A.y) * dy) / L;
      if (along < 0 || along > L) continue;
      // > 0: the left of a → b, as dims.finishBeside counts it.
      const across = ((world.x - A.x) * dy - (world.y - A.y) * dx) / L;
      let face = wallThickness(e, project, derived) / 2;
      const reach = () => Math.max(past, least - face);
      if (Math.abs(across) > face + reach() + 200) continue;   // 200: more than any finish layer
      const fin = finishBeside(project, derived, e.id);
      face += Math.max(0, (across >= 0 ? fin.left : fin.right) || 0);
      const out = Math.abs(across) - face;                     // past the band
      if (best && out >= best.out) continue;
      if (out > 0) {
        if (out > reach()) continue;
        const s = across >= 0 ? 1 : -1;
        const foot = { x: A.x + (dx * along) / L, y: A.y + (dy * along) / L };
        const free = this._openBeside(project, derived, nodes, e, foot, { x: (s * dy) / L, y: (-s * dx) / L }) - face;
        if (out > free * WALL_GRAB_PX.part) continue;
      }
      best = { id: e.id, out };
    }
    return best ? best.id : null;
  }

  // 선택: a press that a window, door or fixture reaches for (openings.tryStartDrag, fixtureTool.hitTest) although a
  // tap there opens the wall (_tap): the wall a drag across it moves. null where the drag is theirs whichever way it
  // goes: on the window or door itself, in a fixture's box (the strip along the wall's face too), past the wall's reach.
  // It is the wall the tap opens; where that one is not drawn here, the nearest that is, else the one within reach.
  _wallBeside(world, pointerType) {
    const store = this.ctx.store(), fx = this.ctx.fixtureTool;
    if (this.openings.symbolAt(world) || fixtureAt(store.project, world)) return null;
    const hit = fx && fx.hitTest(world);
    if (hit && !this._wallFaceAt(world, hit)) return null;
    const tapped = this._edgeUnder(world);
    if (!tapped) return null;
    const on = this._wallsOn(world);
    return on.length ? (on.includes(tapped) ? tapped : on[0]) : this._wallNear(world, pointerType);
  }

  // The way a drag set out: from the press to the first point where it was no tap any more (world mm)
  _wayOut(g) {
    const s0 = g.screen[0], slop = tapSlop(g);
    const i = g.screen.findIndex((s) => Math.hypot(s.x - s0.x, s.y - s0.y) >= slop);
    const p = g.points[0], q = g.points[i < 0 ? g.points.length - 1 : i];
    return { x: q.x - p.x, y: q.y - p.y };
  }

  // Did the drag set out across wall edgeId rather than along it? (At just 45° to the wall: along it.)
  _goesAcross(edgeId, g) {
    const n = this._acrossWall(edgeId), d = this._wayOut(g);
    return !!n && Math.abs(d.x * n.x + d.y * n.y) > Math.abs(d.x * n.y - d.y * n.x);
  }

  // Of the walls `ids` (_wallsNear) where the drag began (a corner, a T, a crossing), the one it set out across most; of
  // those on one line the first, which a tap opens. → edge id
  _mostCrossed(ids, g) {
    if (ids.length < 2) return ids[0];
    const d = this._wayOut(g);
    const n = ids.map((id) => this._acrossWall(id) || { x: 0, y: 0 });
    const by = n.map((v) => Math.abs(d.x * v.x + d.y * v.y));
    const most = n[by.indexOf(Math.max(...by))];
    return ids[n.findIndex((v) => (v.x || v.y) && Math.abs(v.x * most.y - v.y * most.x) < ONE_LINE_SIN)] || ids[0];
  }

  // The unit vector across wall edgeId | null (the wall is gone)
  _acrossWall(edgeId) {
    const { project } = this.ctx.store();
    const e = (project.edges || []).find((x) => x.id === edgeId);
    const A = e && project.nodes.find((n) => n.id === e.a), B = e && project.nodes.find((n) => n.id === e.b);
    if (!A || !B) return null;
    const L = Math.hypot(B.x - A.x, B.y - A.y) || 1;
    return { x: -(B.y - A.y) / L, y: (B.x - A.x) / L };
  }

  // From point `foot` of wall e straight across it along `n` (unit): how far (mm) to the face of the next wall.
  _openBeside(project, derived, nodes, e, foot, n) {
    let free = Infinity;
    for (const f of project.edges || []) {
      const P = nodes.get(f.a), Q = nodes.get(f.b);
      if (f === e || !P || !Q) continue;
      const ex = Q.x - P.x, ey = Q.y - P.y;
      const den = n.x * ey - n.y * ex;
      if (Math.abs(den) < 1e-9) continue;
      const t = ((P.x - foot.x) * ey - (P.y - foot.y) * ex) / den;       // along n
      const q = ((P.x - foot.x) * n.y - (P.y - foot.y) * n.x) / den;     // along f, 0..1
      if (t <= 1 || q < 0 || q > 1) continue;
      free = Math.min(free, t - wallThickness(f, project, derived) / 2);
    }
    return free;
  }

  // How far the drag takes wall edgeId: the finger's way across it, { dx, dy } mm (0, 0 within WALL_STILL_PX of
  // where it was) | null (the wall is gone)
  _wallShift(edgeId, g) {
    const n = this._acrossWall(edgeId);
    if (!n) return null;
    const p = g.points[0], q = g.points[g.points.length - 1];
    const off = (q.x - p.x) * n.x + (q.y - p.y) * n.y;
    return Math.abs(off) * this.ctx.view.scale < WALL_STILL_PX ? { dx: 0, dy: 0 } : { dx: off * n.x, dy: off * n.y };
  }

  _nodeNear(world) {
    const store = this.ctx.store();
    const max = HIT.nodePx / this.ctx.view.scale;
    let best = null, bestD = max;
    for (const n of store.project.nodes || []) {
      const d = Math.hypot(n.x - world.x, n.y - world.y);
      if (d <= bestD) { best = n; bestD = d; }
    }
    return best;
  }

  _neighbours(nodeId) {
    const store = this.ctx.store();
    const nodes = new Map(store.project.nodes.map((n) => [n.id, n]));
    const out = [];
    for (const e of store.project.edges || []) {
      if (e.a === nodeId && nodes.get(e.b)) out.push(nodes.get(e.b));
      else if (e.b === nodeId && nodes.get(e.a)) out.push(nodes.get(e.a));
    }
    return out;
  }
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

// Corner nodeId was dropped at `at`: did nothing move, because typed numbers hold it? (moveNode says true then too.) By
// the corners before and after, to a tenth of the way: walls may have got some mm thicker, and the whole plan may have
// shifted. → bool
function nodeStayed(before, after, nodeId, at, scale) {
  const was = new Map(before.nodes.map((n) => [n.id, n])), p = was.get(nodeId), q = after.nodes.find((n) => n.id === nodeId);
  const way = p ? Math.hypot(at.x - p.x, at.y - p.y) : 0;
  if (!q || way * scale < WALL_STILL_PX || after.nodes.length !== was.size || !(before.measures || []).some((m) => m.value > 0)) return false;
  return after.nodes.every((n) => { const o = was.get(n.id); return !!o && Math.hypot(n.x - o.x - (q.x - p.x), n.y - o.y - (q.y - p.y)) < way / 10; });
}

// The typed numbers a dragged wall took along ([{ was, now }]), each pair once, the largest change first.
function wallNumbersText(values) {
  const pairs = [...new Map(values.map((v) => [`${v.was} ${v.now}`, v])).values()].sort((p, q) => Math.abs(q.now - q.was) - Math.abs(p.now - p.was));
  const more = pairs.length - WALL_NUMBERS;
  const said = pairs.slice(0, WALL_NUMBERS).map((v) => `${formatPlain(v.was)} → ${formatPlain(v.now)}`).join(', ');
  return `숫자도 바뀌었습니다: ${said}${more > 0 ? ` 외 ${more}개` : ''} (되돌리기 ↶)`;
}
