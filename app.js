// Glimmer runtime: renders the screens designed on the canvas (screens.js) as a standalone web app.
// Each screen = { css, html, code }. The code defines `class Component extends DCLogic` with renderVals().
import { h, render, Component as PComponent } from './vendor/preact.mjs';
import { SCREENS, FIRST } from './screens.js';
import { tracker } from './tracker.js';

const HOLE = /\{\{\s*([\w.]+)\s*\}\}/g;
const ONLY_HOLE = /^\s*\{\{\s*([\w.]+)\s*\}\}\s*$/;
const BOOL_ATTRS = new Set(['muted', 'autoplay', 'playsinline', 'loop', 'controls', 'disabled', 'checked']);

function lookup(path, ctx) {
  if (path === 'true') return true;
  if (path === 'false') return false;
  let v = ctx;
  for (const k of path.split('.')) { if (v == null) return undefined; v = v[k]; }
  return v;
}
function interp(str, ctx) {
  const m = str.match(ONLY_HOLE);
  if (m) return lookup(m[1], ctx);
  return str.replace(HOLE, (_, p) => { const v = lookup(p, ctx); return v == null ? '' : String(v); });
}

// ---------- CSS scoping: each screen's helmet styles only apply inside that screen ----------
function scopeCss(css, name) {
  const pre = `[data-s="${name}"]`;
  let out = '', i = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    if (open < 0) break;
    const sel = css.slice(i, open).trim();
    let depth = 1, j = open + 1;
    while (j < css.length && depth) { if (css[j] === '{') depth++; else if (css[j] === '}') depth--; j++; }
    const body = css.slice(open, j);
    if (sel.startsWith('@')) out += sel + body + '\n';
    else {
      const s = sel.split(',').map(x => x.trim()).filter(Boolean).map(x => (x === 'body' || x === 'html') ? null : `${pre} ${x}`).filter(Boolean).join(',');
      if (s) out += s + body + '\n';
    }
    i = j;
  }
  return out;
}

// ---------- template compile ----------
function compileNode(node) {
  if (node.nodeType === 3) { const t = node.nodeValue; return HOLE.test(t) ? (HOLE.lastIndex = 0, { t: 'text', v: t, dyn: true }) : { t: 'text', v: t }; }
  if (node.nodeType !== 1) return null;
  const tag = node.tagName.toLowerCase();
  const kids = () => [...node.childNodes].map(compileNode).filter(Boolean);
  if (tag === 'sc-for') return { t: 'for', list: node.getAttribute('list'), as: node.getAttribute('as'), kids: kids() };
  if (tag === 'sc-if') return { t: 'if', val: node.getAttribute('value'), kids: kids() };
  if (tag === 'dc-import') return { t: 'import', name: node.getAttribute('name') };
  if (tag === 'style') return { t: 'style', css: node.textContent };
  const attrs = [...node.attributes].filter(a => !a.name.startsWith('hint-')).map(a => [a.name, a.value]);
  return { t: 'el', tag: node.namespaceURI === 'http://www.w3.org/2000/svg' ? node.tagName : tag, attrs, kids: kids() };
}

function renderNodes(list, ctx, app) { const out = []; for (const n of list) { const r = renderNode(n, ctx, app); if (Array.isArray(r)) out.push(...r); else if (r != null) out.push(r); } return out; }
function renderNode(n, ctx, app) {
  switch (n.t) {
    case 'text': return n.dyn ? interp(n.v, ctx) : n.v;
    case 'style': return h('style', null, n.css);
    case 'for': {
      const arr = interp(n.list, ctx) || [];
      return arr.map((item, i) => renderNodes(n.kids, Object.assign(Object.create(ctx), { [n.as]: item }), app)).flat();
    }
    case 'if': return interp(n.val, ctx) ? renderNodes(n.kids, ctx, app) : null;
    case 'import': return h(screenComponent(n.name), { app, embedded: true });
    case 'el': {
      const props = {};
      for (const [k, v] of n.attrs) {
        if (k === 'ref') { const f = interp(v, ctx); if (typeof f === 'function') props.ref = f; continue; }
        if (k.startsWith('on')) { const f = interp(v, ctx); if (typeof f === 'function') props[k] = f; continue; }
        if (BOOL_ATTRS.has(k)) { props[k] = true; continue; }
        if (k === 'href' && /\.dc\.html$/.test(v)) {
          const target = v.replace(/\.dc\.html$/, '');
          props.href = '#' + target;
          props.onclick = (e) => { e.preventDefault(); app.go(target); };
          continue;
        }
        props[k] = v.indexOf('{{') >= 0 ? interp(v, ctx) : v;
      }
      return h(n.tag, props, renderNodes(n.kids, ctx, app));
    }
  }
  return null;
}

// ---------- DCLogic base and screen components ----------
class DCLogic extends PComponent {
  constructor(p) { super(p); this.state = {}; }
  render() {
    const def = this.__def; const vals = this.renderVals ? this.renderVals() : {};
    return h('div', { 'data-s': def.name, style: 'display:contents' },
      h('style', null, def.scoped), renderNodes(def.tree, vals, this.props.app));
  }
}
const cache = {};
function screenComponent(name) {
  if (cache[name]) return cache[name];
  const s = SCREENS[name];
  if (!s) throw new Error('Unknown screen ' + name);
  const doc = new DOMParser().parseFromString('<body>' + s.html + '</body>', 'text/html');
  const tree = [...doc.body.childNodes].map(compileNode).filter(Boolean);
  const C = new Function('DCLogic', s.code + '\n;return Component;')(DCLogic);
  C.prototype.__def = { name, tree, scoped: scopeCss(s.css, name) };
  C.displayName = name;
  return (cache[name] = C);
}

// ---------- the app shell ----------
class App extends PComponent {
  constructor(p) {
    super(p);
    // A fresh load always begins at the opening screen; '?dev' keeps the #Screen jump for testing.
    let dev = false; try { dev = /[?&]dev\b/.test(location.search || ''); } catch (e) {}
    const start = dev ? (location.hash || '').slice(1) : '';
    this.state = { screen: SCREENS[start] ? start : FIRST, n: 0 };

    window.addEventListener('popstate', () => { const s = (location.hash || '').slice(1); if (SCREENS[s] && s !== this.state.screen) this.show(s, true); });
    tracker.enter(this.state.screen);
  }
  show(name, fromHistory) {
    tracker.leave(this.state.screen); tracker.enter(name);
    this.setState({ screen: name, n: this.state.n + 1 });
    if (!fromHistory) history.pushState(null, '', '#' + name);
  }
  go = (name) => { if (SCREENS[name]) this.show(name); };
  render() {
    const C = screenComponent(this.state.screen);
    return h(C, { app: this, key: this.state.screen + ':' + this.state.n });
  }
}

// fit the 390×844 design to the window
function fit() {
  const s = Math.min(window.innerWidth / 390, window.innerHeight / 844);
  document.documentElement.style.setProperty('--scale', String(Math.min(s, 1.25)));
}
window.addEventListener('resize', fit); fit();
render(h(App, null), document.getElementById('frame'));
