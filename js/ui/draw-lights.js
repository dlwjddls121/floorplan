// Drawing the lights (조명, core/lights.js): the ⊗ symbol, white inside so no line under it shows through. On screen
// it keeps one size at every zoom (as the room-name text); on paper one size at every print scale (about the room
// name's height). Its shape and size are LIGHT_STYLE in core/lights.js.
//
//   lightPx(opts)                      → { d, line } canvas px of the symbol for these draw opts (screen / paper)
//   lightWorldDiameter(opts)           → the symbol's diameter in world mm for these draw opts
//   drawLightSymbol(ctx, c, d, line)   one symbol centred at canvas point c
//   drawLights(ctx, project, derived, opts)   every light; opts.options.excludeId: one left out (while dragged)
//
// opts as the other draw functions: { toPx, pxPerMM, paper: null | { pxPerPaperMM, scale }, options }.
import { LIGHT_STYLE, lightsOf } from '../core/lights.js';

export function lightPx(opts) {
  const k = opts && opts.paper && opts.paper.pxPerPaperMM;
  if (k > 0) return { d: LIGHT_STYLE.paperMM * k, line: LIGHT_STYLE.paperLineMM * k };
  return { d: LIGHT_STYLE.screenPx, line: LIGHT_STYLE.screenLinePx };
}

export function lightWorldDiameter(opts) {
  const pxPerMM = opts && opts.pxPerMM > 0 ? opts.pxPerMM : 0;
  return pxPerMM ? lightPx(opts).d / pxPerMM : 0;
}

// One ⊗ of diameter d (canvas px) and line width `line` at canvas point c. style: { color, fill } (default
// LIGHT_STYLE's).
export function drawLightSymbol(ctx, c, d, line, style = {}) {
  const r = d / 2;
  if (!(r > 0) || !c) return;
  ctx.save();
  ctx.beginPath();
  ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
  ctx.fillStyle = style.fill || LIGHT_STYLE.fill;
  ctx.fill();
  ctx.lineWidth = line;
  ctx.strokeStyle = style.color || LIGHT_STYLE.color;
  ctx.setLineDash(style.dash || []);
  ctx.stroke();
  if (LIGHT_STYLE.cross) {
    const a = (r * (LIGHT_STYLE.crossShare > 0 ? LIGHT_STYLE.crossShare : 1)) / Math.SQRT2;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(c.x - a, c.y - a);
    ctx.lineTo(c.x + a, c.y + a);
    ctx.moveTo(c.x + a, c.y - a);
    ctx.lineTo(c.x - a, c.y + a);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawLights(ctx, project, derived, opts = {}) {
  const list = lightsOf(project);
  if (!list.length || !opts || typeof opts.toPx !== 'function') return;
  const o = opts.options || {};
  const { d, line } = lightPx(opts);
  for (const L of list) {
    if (o.excludeId && L.id === o.excludeId) continue;
    try {
      drawLightSymbol(ctx, opts.toPx({ x: L.x, y: L.y }), d, line);
    } catch (err) {
      console.error('light draw failed', L.id, err);
    }
  }
}
