// Glimmer tracker: overt answers + covert behaviour, collected only after the user consents.
// Overt  = everything the screens save under localStorage 'glimmer' (answers, ratings, choices).
// Covert = time on each screen, time to first action, clicks, drags, drag distance,
//          how many times each answer was changed, going back, time with the tab hidden,
//          and which images were looked at in the fan and for how long.
import { CONFIG } from './config.js';

const KEY = 'glimmer';
const now = () => Math.round(performance.now());
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
const ORDER = ['Main', 'Intro2', 'Age', 'Gender', 'Recall', 'When', 'Sleep', 'BeforeSleep', 'Event', 'Morning', 'Body', 'Senses', 'Emotion', 'Color', 'Light', 'Tower', 'Constellation', 'Interpretation', 'Calm', 'Rise', 'Space', 'Map', 'Insights', 'End'];
const EMO_LIGHT = { 'פחד': 'חושך', 'זעם': 'יום', 'אבל': 'עמום', 'משחק': 'יום בהיר', 'אכפתיות': 'חמים ורך', 'חיפוש': 'אור צבעוני', 'שלווה': 'זוהר', 'בושה': 'מסנוור', 'בלבול': 'יום' };

function send(table, row, keepalive) {
  if (!CONFIG.url || !CONFIG.key) { console.log('[demo] would save to', table, row); return Promise.resolve(); }
  return fetch(CONFIG.url.replace(/\/$/, '') + '/rest/v1/' + table, {
    method: 'POST', keepalive: !!keepalive,
    headers: { apikey: CONFIG.key, Authorization: 'Bearer ' + CONFIG.key, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify(row)
  }).then(r => { if (!r.ok) r.text().then(t => console.warn('save failed', table, r.status, t)); }).catch(e => console.warn('save error', table, e));
}

class Tracker {
  constructor() {
    this.sid = null; this.on = false; this.t0 = now(); this.seq = 0; this.cur = null;
    this.maxIdx = 0; this.changes = {}; this.lastChange = {}; this.tower = { seen: {}, cur: null, since: 0, moves: 0, rankOf: {} };
    this.finished = false;
    this.hookStorage(); this.hookInput();
    document.addEventListener('visibilitychange', () => {
      if (!this.cur) return;
      if (document.hidden) this.cur.hiddenAt = now();
      else if (this.cur.hiddenAt) { this.cur.hidden += now() - this.cur.hiddenAt; this.cur.hiddenAt = 0; }
    });
    window.addEventListener('pagehide', () => { if (this.on && !this.finished && this.reachedResults) this.finish(false); });
    window.__track = (ev, p) => this.event(ev, p);
    window.__consent = (a, b) => this.consent(a, b);
  }
  // called from the first screen when both boxes are ticked
  consent(adult, agreed) {
    if (!(adult && agreed) || this.on) return;
    this.on = true; this.sid = uuid(); this.t0 = this.cur ? this.cur.t : now();
    this.ready = send('participants', {
      id: this.sid, consent: true, is_adult: true,
      device: /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ? 'mobile' : 'desktop',
      touch: ('ontouchstart' in window) || navigator.maxTouchPoints > 0,
      screen_w: screen.width, screen_h: screen.height, lang: navigator.language,
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone, local_hour: new Date().getHours(),
      user_agent: navigator.userAgent.slice(0, 300)
    });
  }
  hookStorage() {
    const self = this, orig = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (this === window.localStorage && k === KEY) self.diff(v);
      return orig.apply(this, arguments);
    };
  }
  diff(next) {
    let a = {}, b = {};
    try { a = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { }
    try { b = JSON.parse(next || '{}'); } catch (e) { }
    if (!this.cur) return;
    for (const k of Object.keys(b)) {
      if (k === 'imgsPicked') continue;              // internal flag, not an answer
      if (!(k in a)) continue;                       // first time a value is set is not a change
      if (JSON.stringify(a[k]) === JSON.stringify(b[k])) continue;
      const t = now(), last = this.lastChange[k] || 0;
      this.lastChange[k] = t;
      if (t - last < 700) continue;                  // one continuous drag counts as one change
      this.changes[k] = (this.changes[k] || 0) + 1;
      this.cur.changes++; this.cur.changed[k] = (this.cur.changed[k] || 0) + 1;
    }
  }
  hookInput() {
    let down = null;
    const first = () => { if (this.cur && this.cur.first == null) this.cur.first = now() - this.cur.t; };
    document.addEventListener('pointerdown', e => { first(); down = { x: e.clientX, y: e.clientY, d: 0, lx: e.clientX, ly: e.clientY }; }, true);
    document.addEventListener('pointermove', e => {
      if (!down || !this.cur) return;
      const dx = e.clientX - down.lx, dy = e.clientY - down.ly; down.d += Math.hypot(dx, dy); down.lx = e.clientX; down.ly = e.clientY;
    }, true);
    document.addEventListener('pointerup', () => {
      if (!down || !this.cur) { down = null; return; }
      if (down.d > 12) { this.cur.drags++; this.cur.dragPx += Math.round(down.d); } else this.cur.clicks++;
      down = null;
    }, true);
    document.addEventListener('input', () => { first(); if (this.cur) this.cur.typing++; }, true);
    document.addEventListener('wheel', () => { first(); if (this.cur) this.cur.wheel++; }, { capture: true, passive: true });
  }
  event(ev, p) {
    if (ev === 'subscreen') { if (this.cur && this.cur.screen !== p) { this.leave(this.cur.screen); this.enter(p); } return; }
    if (ev === 'tower_center') {
      const t = now(), T = this.tower;
      if (T.cur != null) T.seen[T.cur] = (T.seen[T.cur] || 0) + (t - T.since);
      if (T.cur !== p.r) T.moves++;
      if (p.r != null) T.rankOf[p.r] = p.rank;
      T.cur = p.r; T.since = t;
    }
  }
  enter(name) {
    const idx = ORDER.indexOf(name);
    this.cur = { screen: name, t: now(), first: null, clicks: 0, drags: 0, dragPx: 0, typing: 0, wheel: 0, changes: 0, changed: {}, hidden: 0, hiddenAt: 0, back: idx >= 0 && idx < this.maxIdx };
    if (idx > this.maxIdx) this.maxIdx = idx;
    if (name === 'Space' || name === 'Map') this.reachedResults = true;
    if (name === 'End' && this.on && !this.finished) this.finish(true);
  }
  leave(name) {
    const c = this.cur; if (!c) return; name = c.screen;
    if (c.hiddenAt) { c.hidden += now() - c.hiddenAt; c.hiddenAt = 0; }
    if (name === 'Tower') this.event('tower_center', { r: null });
    this.cur = null;
    if (!this.on) return;
    const visit = {
      participant_id: this.sid, seq: ++this.seq, screen: name, went_back: c.back,
      enter_ms: c.t - this.t0, dwell_ms: now() - c.t - c.hidden, first_action_ms: c.first,
      clicks: c.clicks, drags: c.drags, drag_px: c.dragPx, typing: c.typing, wheel: c.wheel,
      changes: Math.max(0, ...Object.values(c.changed)), changed: c.changed, hidden_ms: c.hidden
    };
    (this.ready || Promise.resolve()).then(() => send('screen_visits', visit));
    this.decisions = (this.decisions || 0) + Math.max(0, ...Object.values(c.changed).filter(n => n > 0).map(n => n));
  }
  summary(g) {
    const sug = {
      emotion_suggested: g.sugEmo || null, emotion_accepted: !!g.sugEmo && g.emo === g.sugEmo,
      light_suggested: EMO_LIGHT[g.emo] || null, light_accepted: !!g.light && g.light === EMO_LIGHT[g.emo],
      tower_first_choice_rank: (g.imgs && g.imgs.length && this.tower.rankOf[g.imgs[0]] != null) ? this.tower.rankOf[g.imgs[0]] : null
    };
    const seen = Object.entries(this.tower.seen).filter(([r]) => r !== 'null').sort((a, b) => b[1] - a[1]);
    return Object.assign(sug, {
      total_ms: now() - this.t0, total_changes: this.decisions || 0,
      changes_by_field: this.changes, tower_images_viewed: seen.length, tower_moves: this.tower.moves,
      tower_dwell: Object.fromEntries(seen.slice(0, 15).map(([r, ms]) => [r, ms])),
      screens_visited: this.seq
    });
  }
  finish(completed) {
    if (!this.on) return;
    this.finished = completed;
    let g = {}; try { g = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { }
    const overt = Object.fromEntries(Object.entries(g).filter(([k]) => !k.startsWith('_') && !/State$|^bodyM$/.test(k)));
    const row = { participant_id: this.sid, completed, overt, covert: this.summary(g) };
    (this.ready || Promise.resolve()).then(() => send('results', row, true));
  }
}
export const tracker = new Tracker();

// Aggregate stats for the end-of-journey report (anon may call glimmer_stats: totals only, no rows).
window.__getStats = function () {
  if (!CONFIG.url || !CONFIG.key) return Promise.resolve(null);
  return fetch(CONFIG.url.replace(/\/$/, '') + '/rest/v1/rpc/glimmer_stats', {
    method: 'POST',
    headers: { apikey: CONFIG.key, Authorization: 'Bearer ' + CONFIG.key, 'Content-Type': 'application/json' },
    body: '{}'
  }).then(r => r.ok ? r.json() : null).catch(() => null);
};
