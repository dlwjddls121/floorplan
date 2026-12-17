// 조명 tool (user 2026-12-18: "조명은 이제 그냥 클릭만 하면은 그 자리에 조그만하게 조명 생기는 걸로").
//
//   A tap puts a light exactly where it was (no type, no number, no snapping): one undo step. A tap on a light
//   selects it instead (no second light on top of it): it is drawn with a blue ring and the floating bar offers
//   [지우기]; Delete on a PC does the same. A drag that starts on a light moves it (one undo step). A drag anywhere
//   else moves the view: it never puts a light. Two fingers pan / zoom and a palm under the S Pen is ignored: input.js
//   cancels the one-finger gesture, so nothing is put. tools.js gives this tool every gesture, a tap on a room's
//   name too (a light goes there; the name field does not open).
//   In 벽, 선택, 실 추가 and 구역 나누기 a tap on a light selects it, and in 선택 a drag on it moves it (tools.js); in 창 / 문,
//   설비 and 메모 a tap there stays that tool's own.
//   The 지우개 erases lights one by one (core/erase.js).
//
// ctx = { store(), view, command(fn, label, opts) → bool, toast(msg, opts), requestRender(),
//         overlayHost: element over the canvas for the bar (e.g. #canvasWrap),
//         onBar(): the bar was shown or hidden (the editor places the floating bars and the toasts),
//         beforeSelect(): a light is about to be selected (the editor closes the bottom panels) }
import { el } from './panel.js';
import { LIGHT_STYLE, lightAt, lightsOf } from '../core/lights.js';
import { drawLightSymbol, lightPx } from './draw-lights.js';

// Movement (screen px) before a press becomes a drag (of the light under it, else of the view): the same as
// input.js's tap distance, so what is still a tap never moves anything and what moves is never a tap.
const TAP_SLOP_PX = { touch: 12, pen: 8, mouse: 5 };
const slopOf = (g) => TAP_SLOP_PX[g.pointerType] || 8;

export class LightTool {
  constructor(ctx) {
    this.ctx = ctx;
    // During a gesture: { kind: 'move', id, offset, at (world, while dragged) } | { kind: 'place', last, panned }
    this.active = null;
    this.selectedId = null;
    this.bar = null;
  }

  activate() {}

  deactivate() {
    this.cancel();
  }

  // Drops the gesture and the selection (Esc, Android back, another tool). → true when something was dropped
  cancel() {
    const had = !!this.active || !!this.selectedId;
    this.active = null;
    this.select(null);
    if (had) this.ctx.requestRender();
    return had;
  }

  // The light being dragged (the plan leaves it out; the overlay draws it where it goes), or null.
  get movingId() {
    const a = this.active;
    return a && a.kind === 'move' && a.at ? a.id : null;
  }

  // The light under a world point: its symbol + LIGHT_STYLE.hitPadPx on screen (two lights side by side stay
  // apart once zoomed in). → light | null
  hitTest(world) {
    const store = this.ctx.store && this.ctx.store();
    if (!store || !world) return null;
    const k = this.ctx.view && this.ctx.view.scale > 0 ? this.ctx.view.scale : 1;
    return lightAt(store.project, world, (LIGHT_STYLE.screenPx / 2 + LIGHT_STYLE.hitPadPx) / k);
  }

  // The selected light as it stands, or null.
  get selected() {
    if (!this.selectedId) return null;
    const store = this.ctx.store && this.ctx.store();
    return (store && lightsOf(store.project).find((L) => L.id === this.selectedId)) || null;
  }

  // Selects a light (null: none) and shows or hides its bar.
  select(id) {
    const next = id || null;
    if (next === this.selectedId && (!next || (this.bar && !this.bar.hidden))) return;
    if (next && typeof this.ctx.beforeSelect === 'function') this.ctx.beforeSelect();
    this.selectedId = next;
    this._renderBar();
    this.ctx.requestRender();
  }

  // A selected light that is gone (↶, the 지우개) is no longer selected.
  sync() {
    if (this.selectedId && !this.selected) this.select(null);
  }

  // [지우기] / Delete: the selected light goes (one undo step). → bool
  deleteSelected() {
    const L = this.selected;
    if (!L) return false;
    const store = this.ctx.store();
    let ok = false;
    this.ctx.command(() => { ok = store.deleteLights([L.id]); }, '조명 지우기');
    if (ok) {
      this.select(null);
      this.ctx.toast('조명을 지웠습니다. 잘못 지웠으면 ↶를 누르세요.', { type: 'ok' });
    }
    this.ctx.requestRender();
    return ok;
  }

  _renderBar() {
    const show = !!this.selectedId;
    if (!show) {
      if (this.bar && !this.bar.hidden) {
        this.bar.hidden = true;
        if (typeof this.ctx.onBar === 'function') this.ctx.onBar();
      }
      return;
    }
    if (!this.bar) this.bar = el('div', { class: 'light-bar', role: 'toolbar', 'aria-label': '조명' });
    this.bar.replaceChildren(
      el('span', { class: 'light-bar-label' }, '조명'),
      el('button', { type: 'button', class: 'btn btn-small btn-danger', onclick: () => this.deleteSelected() }, '지우기'),
      el('button', { type: 'button', class: 'btn btn-small', 'aria-label': '선택 해제', onclick: () => this.select(null) }, '✕ 닫기'));
    if (this.ctx.overlayHost && !this.bar.isConnected) this.ctx.overlayHost.append(this.bar);
    this.bar.hidden = false;
    if (typeof this.ctx.onBar === 'function') this.ctx.onBar();
  }

  // ---- gestures (same interface as ToolController) ------------------------------------------

  onGestureStart(g) {
    const p = g.points[0];
    const hit = this.hitTest(p);
    this.active = hit
      ? { kind: 'move', id: hit.id, offset: { x: hit.x - p.x, y: hit.y - p.y }, at: null }
      : { kind: 'place', last: null, panned: false };
  }

  onGestureMove(g) {
    const a = this.active;
    if (!a || g.maxMovePx < slopOf(g)) return;
    if (a.kind === 'move') {
      const last = g.points[g.points.length - 1];
      a.at = { x: last.x + a.offset.x, y: last.y + a.offset.y };
      this.ctx.requestRender();
      return;
    }
    // A drag on empty paper moves the view (never a light).
    const n = g.screen ? g.screen.length : 0;
    if (n >= 2 && this.ctx.view && typeof this.ctx.view.panBy === 'function') {
      const s1 = g.screen[n - 1], s0 = a.last || g.screen[0];
      this.ctx.view.panBy(s1.x - s0.x, s1.y - s0.y);
      a.last = s1;
      a.panned = true;
      this.ctx.requestRender();
    }
  }

  onGestureEnd(g) {
    const a = this.active;
    this.active = null;
    if (!a) return;
    const store = this.ctx.store();
    if (a.kind === 'move') {
      if (g.isTap || g.maxMovePx < slopOf(g)) {
        this.select(a.id);
      } else {
        const last = g.points[g.points.length - 1];
        this.ctx.command(() => store.moveLight(a.id, last.x + a.offset.x, last.y + a.offset.y), '조명 옮기기');
      }
    } else if (g.isTap && !a.panned) {
      const p = g.points[0];
      this.select(null);
      this.ctx.command(() => store.addLight(p.x, p.y), '조명 놓기');
    }
    this.ctx.requestRender();
  }

  onGestureCancel() {
    if (this.active) {
      this.active = null;
      this.ctx.requestRender();
    }
  }

  // The selected light's ring and the light being dragged (screen, over the plan). opts: { toPx, pxPerMM }
  drawOverlay(ctx, opts) {
    this.sync();
    const { d, line } = lightPx({ paper: null });
    const ring = (c) => {
      ctx.save();
      ctx.strokeStyle = LIGHT_STYLE.selected;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(c.x, c.y, d / 2 + 4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    };
    const a = this.active;
    if (a && a.kind === 'move' && a.at) {
      const c = opts.toPx(a.at);
      drawLightSymbol(ctx, c, d, line);
      ring(c);
      return;
    }
    const L = this.selected;
    if (L) ring(opts.toPx(L));
  }
}
