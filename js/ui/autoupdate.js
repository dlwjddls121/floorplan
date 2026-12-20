// New versions go in by themselves (user 2026-12-20: "그 버튼을 안 눌러도 그냥 자동으로 업데이트 되도록 할 수 있어? …
// 무조건 최신 버전만 사용 가능한 거지"). io/swclient.js looks for a new version and downloads it; this decides when the app
// goes over to it, and reloads the page. Nothing that is being drawn, typed or saved is cut off, and without internet or on a
// slow line the app works on as it is.
//
// - Safe moments (main.js mayReload): the list with nothing open, typed or running; a household just left, once it is saved;
//   and a household left open for 10 minutes or more, when the app comes back to it and nothing was pressed yet.
// - While a version is downloading at such a moment the cover ('새 버전으로 바꾸는 중입니다 …') waits for it, 10 s at most.
//   After that the app is used as it is. That version is never waited for again; it goes in at the next safe moment once
//   it is there. A download that breaks off takes the cover away at once.
// - A version that is there: its worker is told to take over, and the page reloads when it has. When that does not come
//   within 5 s, the cover goes and the app is used as it is (a late take-over counts as one of another window).
// - Another window of the app went over: this one reloads at a safe moment of its own.
// - At most 3 such reloads of a window in 10 minutes: a server that sends now one version, now another cannot make the app
//   reload on and on.

export const UPDATE_TIMES = {
  download: 10 * 1000,       // the cover waits this long for a download
  takeOver: 5 * 1000,        // … for the new worker to take over
  reload: 10 * 1000,         // … for the page to be replaced
  away: 10 * 60 * 1000,      // a household open this long in the background: the app may reload when it comes back
  quiet: 2 * 1000,           // no cover this soon after a press or a key, unless the moment itself was one (look's moment)
  again: 1000,               // a version that waits for a safe moment looks again this often
  start: 500,                // the start of the app waits this long at most to hear whether a version is waiting
  countReloads: 10 * 60 * 1000,
};
export const MAX_RELOADS = 3;  // within countReloads

const SLOW_KEY = 'floorplan.slowVersion';     // localStorage: the version whose download outlasted the cover
const RELOADS_KEY = 'floorplan.autoReloads';  // sessionStorage: when this window reloaded itself
const HIDDEN_KEY = 'floorplan.hiddenAt';      // sessionStorage: since when this window is in the background

export class AutoUpdate {
  // ctx: { sw: { state() → { installing, waiting, changed }, version(worker) → string | null, switchOver(),
  //              onChange(fn) → off } (io/swclient.js),
  //        cover: the element over the whole app,
  //        mayReload({ returned, atStart }) → bool: nothing would be lost or cut off (returned: back after a long time
  //          away and nothing pressed since; atStart: before the household open in this tab is opened again),
  //        beforeReload(): keep what the next page needs,   reload(),
  //        get(area, key) → string | null,   set(area, key, value | null)   (area: 'localStorage' | 'sessionStorage'),
  //        times: some of UPDATE_TIMES (tests) }
  constructor(ctx) {
    this.ctx = ctx;
    this.times = { ...UPDATE_TIMES, ...(ctx.times || {}) };
    this.covered = null;             // null | 'download' | 'takeOver' | 'reload': what the cover waits for
    this.moment = '';                // the moment at which the app was covered
    this.coverTimer = 0;
    this.againTimer = 0;
    this.slow = new WeakSet();       // workers whose download outlasted the cover
    this.told = null;                // the waiting worker told to take over
    this.lastPress = -Infinity;
    this.returned = false;
    this.stopped = false;
    this._afterCover = null;
    const onPress = (e) => this._pressed(e);
    this._off = [
      ctx.sw.onChange(() => this.look()),
      listen(document, 'visibilitychange', () => this._seenOrHidden()),
      // On the window, in the capture phase: before every other listener of the app.
      listen(window, 'pointerdown', onPress, { capture: true, passive: true }),
      listen(window, 'wheel', onPress, { capture: true, passive: true }),
      listen(window, 'keydown', onPress, { capture: true }),
    ];
    if (document.visibilityState !== 'hidden') this._back();
    else if (!ctx.get('sessionStorage', HIDDEN_KEY)) ctx.set('sessionStorage', HIDDEN_KEY, String(Date.now()));
  }

  stop() {
    this.stopped = true;
    for (const off of this._off) if (typeof off === 'function') off();
    clearTimeout(this.againTimer);
    this._uncover();
  }

  // True while the new worker takes over. A request of the page in the few milliseconds in which the browser stops the old
  // worker starts that one again, and the new version then waits until it has been idle for 30 s (Chrome; seen 2026-12-20
  // with the output font, which is loaded ahead 2 s after the start: the app was covered for 5 s and nothing changed).
  // What the browser itself asks for after a page has loaded, its icon, is waited for in switchOver (io/swclient.js).
  get takingOver() { return this.covered === 'takeOver' || this.covered === 'reload'; }

  // Is there something to do now? Called at every step of a download, at the moments where it may be safe, and every
  // second while a version waits for one. moment: 'left' (a household), 'back' (to the app), 'start' — the press that
  // brought it about does not count as one in the middle of something.
  look(moment = '') {
    if (this.stopped) return;
    try {
      this._look(moment);
    } catch (err) {
      console.error('update failed', err);   // never keeps the app covered
      this._uncover();
    }
  }

  _look(moment) {
    if (this.covered === 'reload') return;
    clearTimeout(this.againTimer);
    const { installing, waiting, changed } = this.ctx.sw.state();
    if (this.covered === 'takeOver' && !changed) return;   // its own timer ends it
    if (!installing && !waiting && !changed) { this._uncover(); return; }   // nothing new, or the download broke off
    if (this.covered) moment = this.moment;
    if (!this._safe(moment)) {   // under the cover, too: a file dropped on it, a question that came up by itself
      this._uncover();
      this._lookAgain();
      return;
    }
    if (changed) { this._reload(); return; }
    if (installing && moment !== 'start' && !this._isSlow(installing)) { this._cover('download', moment); return; }
    if (waiting && waiting !== this.told) {
      this.told = waiting;
      this._cover('takeOver', moment);
      this.ctx.sw.switchOver();
      return;
    }
    this._uncover();   // a slow download goes on behind the app; a worker told to take over may still do it
  }

  // At the start, before the household that was open in this tab is opened again: a version that has been waiting goes in
  // first (nothing is open yet). known: a promise, settled when the app's registration is known. Resolves when the start
  // may go on — never while the page is being replaced.
  async atStart(known) {
    await Promise.race([known, new Promise((r) => setTimeout(r, this.times.start))]);
    const { waiting, changed } = this.ctx.sw.state();
    if (waiting || changed) this.look('start');
    if (this.covered === 'takeOver' || this.covered === 'reload') {
      await new Promise((resolve) => { this._afterCover = resolve; });
    }
  }

  // ---- internals ----

  _safe(moment) {
    if (this._reloads().length >= MAX_RELOADS) return false;
    if (!moment && !this.covered && Date.now() - this.lastPress < this.times.quiet) return false;
    return !!this.ctx.mayReload({ returned: this.returned, atStart: moment === 'start' });
  }

  _lookAgain() {
    clearTimeout(this.againTimer);
    this.againTimer = setTimeout(() => this.look(), this.times.again);
  }

  // Its download outlasted the cover before: in this window, or (by its version) before the app was closed.
  _isSlow(worker) {
    const version = this.ctx.sw.version(worker);
    return this.slow.has(worker) || (!!version && version === this.ctx.get('localStorage', SLOW_KEY));
  }

  _cover(what, moment = '') {
    if (this.covered === what) return;
    this.covered = what;
    this.moment = moment;
    clearTimeout(this.coverTimer);
    this.coverTimer = setTimeout(() => this._tooLong(), this.times[what]);
    const focus = document.activeElement;
    if (focus && focus !== document.body && typeof focus.blur === 'function') focus.blur();   // the on-screen keyboard
    this.ctx.cover.hidden = false;
  }

  _uncover() {
    this.covered = null;
    clearTimeout(this.coverTimer);
    this.ctx.cover.hidden = true;
    const go = this._afterCover;
    this._afterCover = null;
    if (go) go();
  }

  _tooLong() {
    const what = this.covered;
    const { installing } = this.ctx.sw.state();
    if (what === 'download' && installing) {
      this.slow.add(installing);
      const version = this.ctx.sw.version(installing);
      if (version) this.ctx.set('localStorage', SLOW_KEY, version);
    }
    this._uncover();
    this.look();
  }

  // The times this window reloaded itself lately.
  _reloads() {
    let times = null;
    try { times = JSON.parse(this.ctx.get('sessionStorage', RELOADS_KEY)); } catch (_) { /* not readable */ }
    const now = Date.now();
    return (Array.isArray(times) ? times : []).filter((t) => t <= now && now - t < this.times.countReloads);
  }

  _reload() {
    const times = [...this._reloads(), Date.now()];
    this.ctx.set('sessionStorage', RELOADS_KEY, JSON.stringify(times));
    if (this._reloads().length < times.length) {   // a browser that does not keep the count: no reload by itself
      this._uncover();
      return;
    }
    this._cover('reload');
    try { this.ctx.beforeReload(); } catch (err) { console.error(err); }
    this.ctx.reload();
  }

  _seenOrHidden() {
    if (document.visibilityState === 'hidden') {
      this.ctx.set('sessionStorage', HIDDEN_KEY, String(Date.now()));
      return;
    }
    this._back();
    this.look('back');
  }

  // Kept in sessionStorage: a tab the tablet dropped in the background and loads again when it is seen counts too.
  _back() {
    const since = Number(this.ctx.get('sessionStorage', HIDDEN_KEY)) || 0;
    this.ctx.set('sessionStorage', HIDDEN_KEY, null);
    if (since && Date.now() - since >= this.times.away) this.returned = true;
  }

  _pressed(e) {
    if (!this.covered) {
      this.lastPress = Date.now();
      this.returned = false;
      return;
    }
    // Nothing under the cover takes a key (the cover itself takes the presses); the browser's own keys still work.
    if (e.type !== 'keydown') return;
    e.stopImmediatePropagation();
    if (!e.ctrlKey && !e.metaKey && !e.altKey && !/^F\d/.test(e.key)) e.preventDefault();
  }
}

function listen(target, type, fn, opts) {
  target.addEventListener(type, fn, opts);
  return () => target.removeEventListener(type, fn, opts);
}
