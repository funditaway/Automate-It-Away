#!/usr/bin/env node
require("./_env-guard");
// Action-reach check for the AIA desk. Node only, no browser, no jsdom, no new dependencies.
// Renders desk/create/drop/history in a small built-in DOM, runs the page scripts, applies the CSS
// cascade and a narrow vertical layout, then checks where Yes/Stop/Kill, Drop, Create "Draft it"
// and History search sit at 390x844 and 1280x800, plus tap counts.
// Exit 0 only when the failing rows equal the known-red list exactly and the TODO rows stay TODO.
// --mutants applies in-memory mutants; each must make the check FAIL.
"use strict";
const __origRequire = require;
const LATER = {};
const R = new Proxy({}, { get: (_, k) => __R[k], has: (_, k) => k in __R });
const CSS = new Proxy({}, { get: (_, k) => __CSS[k], has: (_, k) => k in __CSS });
const L = new Proxy({}, { get: (_, k) => LATER.L[k], has: (_, k) => k in LATER.L });
const CORE_SRC = String.raw`function tagList(arr) { return arr; }
const NODES = new WeakSet();
// ---- mini DOM start ----
const VOID_TAGS = new Set("area base br col embed hr img input keygen link meta param source track wbr".split(" "));
const RAW_TAGS = new Set("script style textarea title xmp noembed noframes noscript iframe".split(" "));
const CLOSES_P = new Set("address article aside blockquote center details dialog dir div dl fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr li dd dt main menu nav ol p pre section summary table ul".split(" "));
const HEAD_TAGS = new Set("base basefont bgsound link meta noframes script style template title noscript".split(" "));
const SPECIAL = new Set("address applet area article aside base basefont bgsound blockquote body br button caption center col colgroup dd details dir div dl dt embed fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6 head header hgroup hr html iframe img input keygen li link listing main marquee menu meta nav noembed noframes noscript object ol p param plaintext pre script section select source style summary table tbody td template textarea tfoot th thead title tr track ul wbr xmp".split(" "));
const SCOPE_STOP = new Set("applet caption html table td th marquee object template button".split(" "));
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", middot: "\u00b7", copy: "\u00a9", reg: "\u00ae", rarr: "\u2192", larr: "\u2190", uarr: "\u2191", darr: "\u2193", mdash: "\u2014", ndash: "\u2013", hellip: "\u2026", times: "\u00d7", bull: "\u2022", rsquo: "\u2019", lsquo: "\u2018", ldquo: "\u201c", rdquo: "\u201d", check: "\u2713" };
function decodeEntities(s) {
  if (s.indexOf("&") < 0) return s;
  return s.replace(/&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, function (m, e) {
    if (e[0] === "#") {
      const cp = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "\ufffd";
    }
    return Object.prototype.hasOwnProperty.call(ENTITIES, e) ? ENTITIES[e] : m;
  });
}
function escText(s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\u00a0/g, "&nbsp;"); }
function escAttr(s) { return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/\u00a0/g, "&nbsp;"); }

// Selectors: tag, *, #id, .class, [attr], [attr=v] (also ~= ^= $= *= |=), :not(), :first-child,
// :last-child, :only-child; combinators " ", ">", "+", "~"; comma lists. Anything else throws, so a
// selector this DOM cannot answer turns into a FAIL instead of a quiet zero.
const selCache = new Map();
function parseSelector(src) {
  if (selCache.has(src)) return selCache.get(src);
  const s = String(src);
  let i = 0;
  const bad = function () { throw new Error("selector not supported by check-header DOM: " + s); };
  const ws = function () { let had = false; while (i < s.length && /\s/.test(s[i])) { i++; had = true; } return had; };
  const ident = function () { const m = /^-?[_a-zA-Z0-9\u00a0-\uffff-]+/.exec(s.slice(i)); if (!m) bad(); i += m[0].length; return m[0]; };
  const compound = function () {
    const c = { tag: null, id: null, cls: [], attrs: [], pseudo: [] };
    let any = false;
    if (s[i] === "*") { i++; any = true; } else if (/[a-zA-Z]/.test(s[i] || "")) { c.tag = ident().toLowerCase(); any = true; }
    for (;;) {
      const ch = s[i];
      if (ch === "#") { i++; c.id = ident(); any = true; }
      else if (ch === ".") { i++; c.cls.push(ident()); any = true; }
      else if (ch === "[") {
        i++; ws();
        const name = ident().toLowerCase(); ws();
        let op = null, val = null;
        if (s[i] !== "]") {
          const m = /^([~^$*|]?=)/.exec(s.slice(i));
          if (!m) bad();
          op = m[1]; i += op.length; ws();
          if (s[i] === '"' || s[i] === "'") { const j = s.indexOf(s[i], i + 1); if (j < 0) bad(); val = s.slice(i + 1, j); i = j + 1; }
          else { const m2 = /^[^\]\s]+/.exec(s.slice(i)); if (!m2) bad(); val = m2[0]; i += val.length; }
          ws();
        }
        if (s[i] !== "]") bad();
        i++;
        c.attrs.push({ name: name, op: op, val: val });
        any = true;
      } else if (ch === ":") {
        i++;
        const name = ident().toLowerCase();
        let arg = null;
        if (s[i] === "(") {
          let depth = 1, j = i + 1;
          while (j < s.length && depth) { if (s[j] === "(") depth++; else if (s[j] === ")") depth--; j++; }
          if (depth) bad();
          arg = parseSelector(s.slice(i + 1, j - 1));
          i = j;
        }
        if (name === "not" ? !arg : (arg || ["first-child", "last-child", "only-child"].indexOf(name) < 0)) bad();
        c.pseudo.push({ name: name, arg: arg });
        any = true;
      } else break;
    }
    if (!any) bad();
    return c;
  };
  const list = [];
  let cur = [], comb = null;
  ws();
  for (;;) {
    cur.push({ comb: comb, c: compound() });
    const had = ws();
    if (i >= s.length) { list.push(cur); break; }
    if (s[i] === ",") { i++; ws(); list.push(cur); cur = []; comb = null; continue; }
    if (s[i] === ">" || s[i] === "+" || s[i] === "~") { comb = s[i]; i++; ws(); continue; }
    if (had) { comb = " "; continue; }
    bad();
  }
  selCache.set(src, list);
  return list;
}
// Every unsupported selector is written to the page's error list before it throws, so a
// try/catch in page code cannot turn it into a quiet zero: the render FAILs either way.
function selectorFor(node, sel) {
  try { return parseSelector(sel); }
  catch (e) {
    const d = node && node._doc ? node._doc() : null;
    if (d && d._errors) d._errors.push("unsupported selector (recorded even when page code catches it): " + (e && e.message));
    throw e;
  }
}
function classesOf(el) { return (el.getAttribute("class") || "").split(/\s+/).filter(Boolean); }
function prevEl(el) {
  const p = el.parentNode;
  if (!p) return null;
  const k = p.childNodes.indexOf(el);
  for (let j = k - 1; j >= 0; j--) if (p.childNodes[j].nodeType === 1) return p.childNodes[j];
  return null;
}
function matchCompound(el, c) {
  if (c.tag && el.localName !== c.tag) return false;
  if (c.id !== null && el.getAttribute("id") !== c.id) return false;
  if (c.cls.length) { const cl = classesOf(el); for (const k of c.cls) if (cl.indexOf(k) < 0) return false; }
  for (const a of c.attrs) {
    const v = el.getAttribute(a.name);
    if (v === null) return false;
    if (!a.op) continue;
    if (a.op === "=" && v !== a.val) return false;
    if (a.op === "~=" && v.split(/\s+/).indexOf(a.val) < 0) return false;
    if (a.op === "^=" && !(a.val && v.startsWith(a.val))) return false;
    if (a.op === "$=" && !(a.val && v.endsWith(a.val))) return false;
    if (a.op === "*=" && !(a.val && v.indexOf(a.val) >= 0)) return false;
    if (a.op === "|=" && !(v === a.val || v.startsWith(a.val + "-"))) return false;
  }
  for (const p of c.pseudo) {
    if (p.name === "not") { if (matchList(el, p.arg)) return false; continue; }
    const sibs = el.parentNode ? el.parentNode.childNodes.filter(function (n) { return n.nodeType === 1; }) : [el];
    if (p.name === "first-child" && sibs[0] !== el) return false;
    if (p.name === "last-child" && sibs[sibs.length - 1] !== el) return false;
    if (p.name === "only-child" && sibs.length !== 1) return false;
  }
  return true;
}
function matchComplex(el, parts, k) {
  if (!matchCompound(el, parts[k].c)) return false;
  if (k === 0) return true;
  const comb = parts[k].comb;
  if (comb === ">") { const p = el.parentElement; return !!p && matchComplex(p, parts, k - 1); }
  if (comb === " ") { for (let p = el.parentElement; p; p = p.parentElement) if (matchComplex(p, parts, k - 1)) return true; return false; }
  if (comb === "+") { const p = prevEl(el); return !!p && matchComplex(p, parts, k - 1); }
  for (let p = prevEl(el); p; p = prevEl(p)) if (matchComplex(p, parts, k - 1)) return true;
  return false;
}
function matchList(el, list) { return list.some(function (parts) { return matchComplex(el, parts, parts.length - 1); }); }
function descendants(node, out) {
  for (const c of node.childNodes) if (c.nodeType === 1) { out.push(c); descendants(c, out); }
  return out;
}

class DNode {
  constructor(doc) { this.ownerDocument = doc; this.parentNode = null; this.childNodes = []; this._ls = {}; NODES.add(this); }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
  get nextSibling() { const p = this.parentNode; return p ? p.childNodes[p.childNodes.indexOf(this) + 1] || null : null; }
  get previousSibling() { const p = this.parentNode; return p ? p.childNodes[p.childNodes.indexOf(this) - 1] || null : null; }
  get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }
  get children() { return tagList(this.childNodes.filter(function (n) { return n.nodeType === 1; }), "HTMLCollection"); }
  get firstElementChild() { return this.children[0] || null; }
  get lastElementChild() { const c = this.children; return c[c.length - 1] || null; }
  get nextElementSibling() { let n = this.nextSibling; while (n && n.nodeType !== 1) n = n.nextSibling; return n; }
  get previousElementSibling() { return prevEl(this); }
  get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n.nodeType === 9; }
  _doc() { return this.nodeType === 9 ? this : this.ownerDocument; }
  appendChild(n) { return this.insertBefore(n, null); }
  append() { for (const n of arguments) this.appendChild(typeof n === "string" ? this._doc().createTextNode(n) : n); }
  prepend() { const f = this.firstChild; for (const n of arguments) this.insertBefore(typeof n === "string" ? this._doc().createTextNode(n) : n, f); }
  insertBefore(n, ref) {
    if (!n || !NODES.has(n)) throw new TypeError("insertBefore: not a node");
    if (n.nodeType === 11) { for (const c of n.childNodes.slice()) this.insertBefore(c, ref); return n; }
    if (n.contains(this)) throw new Error("HierarchyRequestError");
    if (ref === undefined) ref = null;
    if (ref !== null && ref.parentNode !== this) throw new Error("NotFoundError: insertBefore reference is not a child");
    if (n.parentNode) n.parentNode._unlink(n);
    const at = ref === null ? this.childNodes.length : this.childNodes.indexOf(ref);
    this.childNodes.splice(at, 0, n);
    n.parentNode = this;
    this._doc()._mutated(this, [n], []);
    return n;
  }
  _unlink(n) { const k = this.childNodes.indexOf(n); if (k >= 0) this.childNodes.splice(k, 1); n.parentNode = null; this._doc()._mutated(this, [], [n]); }
  removeChild(n) { if (!n || n.parentNode !== this) throw new Error("NotFoundError: removeChild"); this._unlink(n); return n; }
  replaceChild(n, old) { this.insertBefore(n, old); return this.removeChild(old); }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; }
  hasChildNodes() { return this.childNodes.length > 0; }
  getRootNode() { let n = this; while (n.parentNode) n = n.parentNode; return n; }
  cloneNode(deep) {
    const d = this._doc();
    let c;
    if (this.nodeType === 1) { c = new DElement(d, this.localName); this._attrs.forEach(function (v, k) { c._attrs.set(k, v); }); if (deep && this.content) this.content.childNodes.forEach(function (k) { c.content.appendChild(k.cloneNode(true)); }); }
    else if (this.nodeType === 3 || this.nodeType === 8) c = new DText(d, this.data, this.nodeType);
    else if (this.nodeType === 11) c = new DFragment(d);
    else throw new Error("NotSupportedError: cloneNode of a document");
    if (deep) this.childNodes.forEach(function (k) { c.appendChild(k.cloneNode(true)); });
    return c;
  }
  get textContent() {
    if (this.nodeType === 3 || this.nodeType === 8) return this.data;
    let t = "";
    const walk = function (n) { for (const c of n.childNodes) { if (c.nodeType === 3) t += c.data; else if (c.nodeType === 1 || c.nodeType === 11) walk(c); } };
    walk(this);
    return t;
  }
  set textContent(v) {
    if (this.nodeType === 3 || this.nodeType === 8) { this.data = String(v); this._doc()._mutated(this); return; }
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = [];
    v = v === null || v === undefined ? "" : String(v);
    if (v !== "") this.appendChild(this._doc().createTextNode(v));
    else this._doc()._mutated(this);
  }
  querySelectorAll(sel) {
    const list = selectorFor(this, sel);
    return tagList(descendants(this, []).filter(function (el) { return matchList(el, list); }), "NodeList");
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  addEventListener(type, fn) { if (typeof fn !== "function" && !(fn && fn.handleEvent)) return; (this._ls[type] = this._ls[type] || []).push(fn); }
  removeEventListener(type, fn) { const l = this._ls[type]; if (l) { const k = l.indexOf(fn); if (k >= 0) l.splice(k, 1); } }
  dispatchEvent(ev) {
    if (!ev || typeof ev.type !== "string") throw new TypeError("dispatchEvent: not an Event");
    if (!ev.target) ev.target = this;
    ev.currentTarget = this;
    const d = this._doc();
    for (const fn of (this._ls[ev.type] || []).slice()) {
      try { typeof fn === "function" ? d._call(fn, this, [ev]) : d._call(fn.handleEvent, fn, [ev]); }
      catch (e) { d._errors.push(ev.type + " listener threw: " + (e && e.message)); }
    }
    // on<type> handler: a function property, or a handler attribute string compiled in the page.
    try {
      const own = Object.prototype.hasOwnProperty.call(this, "on" + ev.type) ? this["on" + ev.type] : null;
      if (typeof own === "function") d._call(own, this, [ev]);
      else if (this.nodeType === 1 && this.hasAttribute("on" + ev.type) && d._handler) d._call(d._handler(this.getAttribute("on" + ev.type), "on" + ev.type), this, [ev]);
    } catch (e) { d._errors.push("on" + ev.type + " handler threw: " + (e && e.message)); }
    const stopped = !!ev._stopped;
    if (ev.bubbles && !stopped && this.parentNode) this.parentNode.dispatchEvent(ev);
    return !ev.defaultPrevented;
  }
}
class DText extends DNode {
  constructor(doc, data, type) { super(doc); this.nodeType = type || 3; this.data = String(data); }
  get nodeName() { return this.nodeType === 3 ? "#text" : "#comment"; }
  get nodeValue() { return this.data; }
  set nodeValue(v) { this.data = String(v); }
}
const REFLECT = ["href", "src", "rel", "type", "title", "alt", "width", "height", "name", "content", "lang", "target", "role", "placeholder", "dir", "for", "media", "sizes", "charset"];
class DElement extends DNode {
  constructor(doc, name) {
    super(doc);
    this.nodeType = 1;
    this.localName = String(name).toLowerCase();
    this._attrs = new Map();
    this.style = new DStyle();
    this.dataset = new DDataset(this);
    if (this.localName === "template") Object.defineProperty(this, "content", { value: new DFragment(doc), writable: false, enumerable: true, configurable: false });
  }
  get tagName() { return this.localName.toUpperCase(); }
  get nodeName() { return this.tagName; }
  getAttribute(n) { n = String(n).toLowerCase(); return this._attrs.has(n) ? this._attrs.get(n) : null; }
  setAttribute(n, v) { this._attrs.set(String(n).toLowerCase(), String(v)); this._doc()._mutated(this); }
  hasAttribute(n) { return this._attrs.has(String(n).toLowerCase()); }
  removeAttribute(n) { this._attrs.delete(String(n).toLowerCase()); this._doc()._mutated(this); }
  toggleAttribute(n, force) { const has = this.hasAttribute(n); const on = force === undefined ? !has : !!force; if (on && !has) this.setAttribute(n, ""); if (!on && has) this.removeAttribute(n); return on; }
  getAttributeNames() { return Array.from(this._attrs.keys()); }
  get attributes() { return tagList(Array.from(this._attrs, function (p) { return { name: p[0], value: p[1] }; }), "NamedNodeMap"); }
  get id() { return this.getAttribute("id") || ""; }
  set id(v) { this.setAttribute("id", v); }
  get className() { return this.getAttribute("class") || ""; }
  set className(v) { this.setAttribute("class", v); }
  get classList() {
    const el = this;
    const set = function (arr) { el.setAttribute("class", arr.join(" ")); };
    return ({
      add: function () { const c = classesOf(el); for (const k of arguments) if (c.indexOf(String(k)) < 0) c.push(String(k)); set(c); },
      remove: function () { const drop = Array.prototype.map.call(arguments, String); if (el.hasAttribute("class")) set(classesOf(el).filter(function (k) { return drop.indexOf(k) < 0; })); },
      contains: function (k) { return classesOf(el).indexOf(String(k)) >= 0; },
      toggle: function (k, force) {
        const has = classesOf(el).indexOf(String(k)) >= 0;
        const on = force === undefined ? !has : !!force;
        if (on && !has) this.add(k);
        if (!on && has) this.remove(k);
        return on;
      },
      get length() { return classesOf(el).length; },
      item: function (n) { return classesOf(el)[n] || null; }
    });
  }
  get innerHTML() { return this.childNodes.map(serialize).join(""); }
  set innerHTML(v) {
    const host = this.localName === "template" ? this.content : this;
    for (const c of host.childNodes) c.parentNode = null;
    host.childNodes = [];
    parseHTML(this._doc(), String(v === null || v === undefined ? "" : v), host);
    this._doc()._mutated(this);
  }
  get outerHTML() { return serialize(this); }
  insertAdjacentElement(where, el) {
    const w = String(where).toLowerCase();
    if (w === "beforebegin") { if (!this.parentNode) return null; this.parentNode.insertBefore(el, this); }
    else if (w === "afterbegin") this.insertBefore(el, this.firstChild);
    else if (w === "beforeend") this.appendChild(el);
    else if (w === "afterend") { if (!this.parentNode) return null; this.parentNode.insertBefore(el, this.nextSibling); }
    else throw new Error("SyntaxError: insertAdjacentElement " + where);
    return el;
  }
  insertAdjacentHTML(where, html) {
    const frag = new DFragment(this._doc());
    parseHTML(this._doc(), String(html), frag);
    this.insertAdjacentElement(where, frag);
  }
  insertAdjacentText(where, text) { this.insertAdjacentElement(where, this._doc().createTextNode(text)); }
  matches(sel) { return matchList(this, selectorFor(this, sel)); }
  closest(sel) { const list = selectorFor(this, sel); for (let n = this; n && n.nodeType === 1; n = n.parentNode) if (matchList(n, list)) return n; return null; }
  getElementsByTagName(t) { return tagList(this.querySelectorAll(t), "HTMLCollection"); }
  getElementsByClassName(c) { return tagList(this.querySelectorAll(String(c).trim().split(/\s+/).map(function (k) { return "." + k; }).join("")), "HTMLCollection"); }
  click() { this.dispatchEvent(makeEvent("click", true)); }
  focus() {}
  blur() {}
  getBoundingClientRect() { return new DRect(0, 0, 0, 0, "DOMRect"); }
}
REFLECT.forEach(function (p) {
  const attr = p === "for" ? "for" : p;
  Object.defineProperty(DElement.prototype, p === "for" ? "htmlFor" : p, {
    get: function () { return this.getAttribute(attr) || ""; },
    set: function (v) { this.setAttribute(attr, v); }
  });
});
class DFragment extends DNode {
  constructor(doc) { super(doc); this.nodeType = 11; }
  get nodeName() { return "#document-fragment"; }
}
function serialize(n) {
  if (n.nodeType === 3) {
    const p = n.parentNode;
    return p && p.nodeType === 1 && /^(script|style|xmp|noembed|noframes|noscript|iframe)$/.test(p.localName) ? n.data : escText(n.data);
  }
  if (n.nodeType === 8) return "<!--" + n.data + "-->";
  if (n.nodeType === 11) return n.childNodes.map(serialize).join("");
  let s = "<" + n.localName;
  n._attrs.forEach(function (v, k) { s += " " + k + '="' + escAttr(v) + '"'; });
  s += ">";
  if (VOID_TAGS.has(n.localName)) return s;
  const kids = n.localName === "template" ? n.content.childNodes : n.childNodes;
  return s + kids.map(serialize).join("") + "</" + n.localName + ">";
}
class DDocument extends DNode {
  constructor() {
    super(null);
    this.nodeType = 9;
    this.readyState = "loading";
    this._observers = [];
    this._errors = [];
    this._call = function (fn, self, args) { return fn.apply(self, args); };
    this._handler = null;
    this._quiet = true;
    const html = this.createElement("html");
    html.appendChild(this.createElement("head"));
    html.appendChild(this.createElement("body"));
    this.appendChild(html);
    this._quiet = false;
  }
  get nodeName() { return "#document"; }
  get documentElement() { return this.children[0] || null; }
  get head() { const h = this.documentElement; return h ? h.children.filter(function (e) { return e.localName === "head"; })[0] || null : null; }
  get body() { const h = this.documentElement; return h ? h.children.filter(function (e) { return e.localName === "body"; })[0] || null : null; }
  get defaultView() { return this._win || null; }
  createElement(t) { return new DElement(this, t); }
  createElementNS(ns, t) { return new DElement(this, t); }
  createTextNode(t) { return new DText(this, t, 3); }
  createComment(t) { return new DText(this, t, 8); }
  createDocumentFragment() { return new DFragment(this); }
  getElementById(id) { id = String(id); return descendants(this, []).filter(function (e) { return e.getAttribute("id") === id; })[0] || null; }
  getElementsByTagName(t) { return tagList(this.querySelectorAll(t), "HTMLCollection"); }
  getElementsByClassName(c) { return tagList(this.querySelectorAll(String(c).trim().split(/\s+/).map(function (k) { return "." + k; }).join("")), "HTMLCollection"); }
  _mutated(target, added, removed) {
    if (this._quiet || !this._observers.length) return;
    for (const o of this._observers) {
      if (!o.root) continue;
      if (o.opts && o.opts.subtree ? !o.root.contains(target) : target !== o.root) continue;
      o.records.push({ type: "childList", target: target, addedNodes: tagList((added || []).slice(), "NodeList"), removedNodes: tagList((removed || []).slice(), "NodeList"), previousSibling: null, nextSibling: null, attributeName: null, attributeNamespace: null, oldValue: null });
      if (!o.queued) {
        o.queued = true;
        const doc = this;
        queueMicrotask(function () {
          o.queued = false;
          if (!o.root || !o.records.length) return;
          const recs = o.records; o.records = [];
          try { doc._call(o.cb, o.api, [recs, o.api]); } catch (e) { doc._errors.push("MutationObserver callback threw: " + (e && e.message)); }
        });
      }
    }
  }
}
// Parser: enough of the HTML tree builder for these pages (void and raw-text elements, implied
// html/head/body, implied </p> </li> </dt> </dd> </option> </td> </tr>, nested <a>, <tbody> under
// <table>, foreign svg self-closing, entities). Element-for-element parity with jsdom on every page and
// every rendered state was proved before this check stopped using jsdom.
function parseHTML(doc, html, fragHost) {
  doc._quiet = true;
  const stack = [];
  let bodyOpen = !!fragHost;
  const base = function () { return fragHost || (bodyOpen ? doc.body : doc.head); };
  const cur = function () { const t = stack.length ? stack[stack.length - 1] : base(); return t.localName === "template" ? t.content : t; };
  const inStack = function (name, stopAt) {
    for (let k = stack.length - 1; k >= 0; k--) {
      if (stack[k].localName === name) return k;
      if (stopAt && stopAt.has(stack[k].localName)) return -1;
    }
    return -1;
  };
  const popTo = function (k) { stack.length = k; };
  const foreign = function () { return stack.some(function (e) { return e.localName === "svg" || e.localName === "math"; }); };
  const addText = function (t) {
    if (!t) return;
    if (!bodyOpen && !stack.length) {
      if (/^[\t\n\f\r ]*$/.test(t)) { doc.head.appendChild(doc.createTextNode(t)); return; }
      bodyOpen = true;
    }
    const p = cur();
    const last = p.lastChild;
    if (last && last.nodeType === 3) last.data += t;
    else p.appendChild(doc.createTextNode(t));
  };
  let i = 0;
  const n = html.length;
  while (i < n) {
    const lt = html.indexOf("<", i);
    if (lt < 0) { addText(decodeEntities(html.slice(i))); break; }
    if (lt > i) addText(decodeEntities(html.slice(i, lt)));
    i = lt;
    if (html.startsWith("<!--", i)) {
      const e = html.indexOf("-->", i + 4);
      const data = html.slice(i + 4, e < 0 ? n : e);
      i = e < 0 ? n : e + 3;
      if (fragHost || bodyOpen || stack.length) cur().appendChild(doc.createComment(data));
      continue;
    }
    if (html[i + 1] === "!" || html[i + 1] === "?") { const e = html.indexOf(">", i); i = e < 0 ? n : e + 1; continue; }
    const end = html[i + 1] === "/";
    const m = /^<\/?([a-zA-Z][^\s\/>]*)/.exec(html.slice(i, i + 200));
    if (!m) { addText("<"); i += 1; continue; }
    const name = m[1].toLowerCase();
    i += m[0].length;
    const attrs = [];
    let selfClose = false;
    for (;;) {
      while (i < n && /[\s\/]/.test(html[i])) { if (html[i] === "/" && html[i + 1] === ">") { selfClose = true; } i++; }
      if (i >= n) break;
      if (html[i] === ">") { i++; break; }
      const am = /^[^\s\/>=][^\s\/>=]*/.exec(html.slice(i, i + 200));
      if (!am) { i++; continue; }
      const an = am[0].toLowerCase();
      i += am[0].length;
      while (i < n && /\s/.test(html[i])) i++;
      let av = "";
      if (html[i] === "=") {
        i++;
        while (i < n && /\s/.test(html[i])) i++;
        if (html[i] === '"' || html[i] === "'") { const q = html[i]; const e = html.indexOf(q, i + 1); av = html.slice(i + 1, e < 0 ? n : e); i = e < 0 ? n : e + 1; }
        else { const vm2 = /^[^\s>]*/.exec(html.slice(i)); av = vm2[0]; i += av.length; }
        av = decodeEntities(av);
      }
      attrs.push([an, av]);
    }
    if (end) {
      if (name === "head") { continue; }
      if (name === "body" || name === "html") { continue; }
      if (name === "p" && inStack("p", SCOPE_STOP) < 0) { cur().appendChild(doc.createElement("p")); continue; }
      const k = inStack(name, SPECIAL.has(name) ? null : SPECIAL);
      if (k >= 0) popTo(k);
      continue;
    }
    if (name === "html" || name === "head" || name === "body") {
      const target = name === "html" ? doc.documentElement : name === "head" ? doc.head : doc.body;
      if (!fragHost) attrs.forEach(function (a) { if (!target.hasAttribute(a[0])) target.setAttribute(a[0], a[1]); });
      if (name === "body" && !fragHost) { bodyOpen = true; stack.length = 0; }
      continue;
    }
    if (!bodyOpen && !stack.length && !HEAD_TAGS.has(name)) bodyOpen = true;
    if (!foreign()) {
      if (CLOSES_P.has(name)) { const k = inStack("p", SCOPE_STOP); if (k >= 0) popTo(k); }
      if (name === "li") { const k = inStack("li", new Set(["ul", "ol", "menu"])); if (k >= 0) popTo(k); }
      if (name === "dt" || name === "dd") { const k1 = inStack("dt", new Set(["dl"])), k2 = inStack("dd", new Set(["dl"])); const k = Math.max(k1, k2); if (k >= 0) popTo(k); }
      if (/^h[1-6]$/.test(name) && stack.length && /^h[1-6]$/.test(stack[stack.length - 1].localName)) stack.pop();
      if (name === "option" && stack.length && stack[stack.length - 1].localName === "option") stack.pop();
      if (name === "a") { const k = inStack("a", SCOPE_STOP); if (k >= 0) popTo(k); }
      if (name === "button") { const k = inStack("button", SCOPE_STOP); if (k >= 0) popTo(k); }
      if (name === "td" || name === "th") { const k = Math.max(inStack("td", new Set(["tr", "table"])), inStack("th", new Set(["tr", "table"]))); if (k >= 0) popTo(k); }
      if (name === "tr") {
        const k = inStack("tr", new Set(["table", "tbody", "thead", "tfoot"])); if (k >= 0) popTo(k);
        if (stack.length && stack[stack.length - 1].localName === "table") { const tb = doc.createElement("tbody"); cur().appendChild(tb); stack.push(tb); }
      }
      if (name === "tbody" || name === "thead" || name === "tfoot") { const k = Math.max(inStack("tbody", new Set(["table"])), inStack("thead", new Set(["table"])), inStack("tfoot", new Set(["table"]))); if (k >= 0) popTo(k); }
    }
    const el = doc.createElement(name);
    attrs.forEach(function (a) { if (!el._attrs.has(a[0])) el._attrs.set(a[0], a[1]); });
    cur().appendChild(el);
    if (RAW_TAGS.has(name)) {
      const re = new RegExp("</" + name + "(?=[\\s/>])", "i");
      const rest = html.slice(i);
      const mm = re.exec(rest);
      const txt = rest.slice(0, mm ? mm.index : rest.length);
      if (txt) el.appendChild(doc.createTextNode(name === "textarea" || name === "title" ? decodeEntities(txt) : txt));
      i += mm ? mm.index : rest.length;
      if (mm) { const e = html.indexOf(">", i); i = e < 0 ? n : e + 1; }
      continue;
    }
    if (VOID_TAGS.has(name)) continue;
    if (selfClose && (foreign() || name === "svg" || name === "math")) continue;
    stack.push(el);
  }
  doc._quiet = false;
}
class DStorage {
  constructor() { this._m = new Map(); }
  getItem(k) { k = String(k); return this._m.has(k) ? this._m.get(k) : null; }
  setItem(k, v) { this._m.set(String(k), String(v)); }
  removeItem(k) { this._m.delete(String(k)); }
  clear() { this._m.clear(); }
  key(n) { return Array.from(this._m.keys())[n] || null; }
  get length() { return this._m.size; }
}
// DOMRect / DOMRectReadOnly as in a browser: x, y, width, height, top, right, bottom, left as
// getters, and toJSON() giving a plain object with those eight keys in that order. toJSON's
// result reaches page code as a page-realm plain object (PAGE_PLAIN), never a stub object.
class DStyle {
  constructor() { this._s = Object.create(null); }
  setProperty(k, v) { if (v === "" || v == null) delete this._s[String(k)]; else this._s[String(k)] = String(v); }
  getPropertyValue(k) { return this._s[String(k)] || ""; }
  removeProperty(k) { const v = this._s[String(k)] || ""; delete this._s[String(k)]; return v; }
  get cssText() { const t = this._s; return Object.keys(t).map(function (n) { return n + ": " + t[n]; }).join("; "); }
  set cssText(v) {
    this._s = Object.create(null);
    String(v || "").split(";").forEach((d) => { const i = d.indexOf(":"); if (i > 0) this.setProperty(d.slice(0, i).trim(), d.slice(i + 1).trim()); });
  }
}
const STYLE_PROPS = "display position top bottom left right margin marginTop marginBottom marginLeft marginRight padding paddingTop paddingBottom paddingLeft paddingRight width height minHeight maxHeight order flex flexDirection flexWrap gap rowGap columnGap gridTemplateColumns gridTemplateRows gridArea visibility opacity zIndex overflow overflowY fontSize lineHeight textAlign whiteSpace transform border boxSizing".split(" ");
STYLE_PROPS.forEach(function (p) {
  const css = p.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
  Object.defineProperty(DStyle.prototype, p, { get: function () { return this._s[css] || ""; }, set: function (v) { this.setProperty(css, v == null ? "" : String(v)); }, configurable: true });
});
class DDataset {
  constructor(el) { return new Proxy(this, {
    get: function (t, k) { if (typeof k !== "string") return undefined; const a = el.getAttribute("data-" + k.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())); return a === null ? undefined : a; },
    set: function (t, k, v) { el.setAttribute("data-" + k.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase()), v); return true; },
    has: function (t, k) { return el.hasAttribute("data-" + String(k).replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())); }
  }); }
}
function evalMedia(query, env) {
  const parts = String(query).split(",");
  let any = false;
  for (let part of parts) {
    let s = part.trim().toLowerCase();
    if (!s) throw new Error("empty media query");
    let neg = false;
    let m = /^(not|only)\s+/.exec(s);
    if (m) { neg = m[1] === "not"; s = s.slice(m[0].length); }
    let typeOk = true, hadType = false;
    m = /^(all|screen|print)(?![-\w])\s*/.exec(s);
    if (m) {
      hadType = true; typeOk = m[1] !== "print"; s = s.slice(m[0].length);
      if (s) { if (!/^and\s+/.test(s)) throw new Error("bad media query: " + part); s = s.replace(/^and\s+/, ""); }
    } else if (m === null && /^(not|only)$/.test(s)) throw new Error("bad media query: " + part);
    if (!hadType && (neg || !s)) throw new Error("bad media query: " + part);
    let ok = typeOk;
    if (s) {
      for (const f of s.split(/\s+and\s+/)) {
        const fm = /^\(\s*([a-z-]+)\s*:\s*([^()]+?)\s*\)$/.exec(f.trim());
        if (!fm) throw new Error("bad media feature: " + f);
        ok = mediaFeature(fm[1], fm[2], env) && ok;
      }
    }
    if (neg ? !ok : ok) any = true;
  }
  return any;
}
function mediaFeature(name, val, env) {
  const len = function () {
    const m = /^(\d+(?:\.\d+)?)(px|em|rem)$/.exec(val);
    if (!m) throw new Error("bad media length: " + val);
    return Number(m[1]) * (m[2] === "px" ? 1 : 16);
  };
  if (name === "min-width") return env.w >= len();
  if (name === "max-width") return env.w <= len();
  if (name === "width") return env.w === len();
  if (name === "min-height") return env.h >= len();
  if (name === "max-height") return env.h <= len();
  if (name === "height") return env.h === len();
  if (name === "orientation") return val === (env.h >= env.w ? "portrait" : "landscape");
  if (name === "prefers-color-scheme") return val === env.scheme;
  if (name === "prefers-reduced-motion") return val === env.motion;
  throw new Error("media feature not modelled: " + name);
}
// Boolean reflected properties used by page scripts.
["hidden", "open", "disabled", "checked", "selected", "required", "readOnly"].forEach(function (p) {
  const attr = p === "readOnly" ? "readonly" : p;
  Object.defineProperty(DElement.prototype, p, {
    get: function () { return this.hasAttribute(attr); },
    set: function (v) { if (v) this.setAttribute(attr, ""); else this.removeAttribute(attr); },
    configurable: true
  });
});
Object.defineProperty(DElement.prototype, "value", {
  get: function () {
    if (this.localName === "textarea") return this._value !== undefined ? this._value : this.textContent;
    if (this._value !== undefined) return this._value;
    return this.getAttribute("value") || "";
  },
  set: function (v) { this._value = String(v); },
  configurable: true
});
DNode.prototype.replaceChildren = function () {
  for (const c of this.childNodes.slice()) this.removeChild(c);
  for (const n of arguments) this.appendChild(typeof n === "string" ? this._doc().createTextNode(n) : n);
};
`;
const __R = (() => { const module = { exports: {} };
"use strict";
// Page runner: parse the page, run its scripts in document order (inline and src, plus scripts
// that page code appends), with a stubbed fetch that answers like the local plan stub.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const core = CORE_SRC;
const vmctx = vm.createContext({});
vm.runInContext(core + "\n;globalThis.__core = { DDocument, DElement, DNode, DText, DStorage, DStyle, parseHTML, evalMedia, descendants };", vmctx, { filename: "dom-core.js" });
const C = vmctx.__core;

const ROOT = process.env.AF_SRC || path.join(__dirname, "..");
const OVERRIDES = {}; // rel -> content (mutants)

function readSrc(rel) {
  rel = rel.replace(/^\//, "").split("?")[0];
  if (Object.prototype.hasOwnProperty.call(OVERRIDES, rel)) return OVERRIDES[rel];
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

function makeEvent(type, bubbles, extra) {
  const e = { type: type, bubbles: !!bubbles, cancelable: true, defaultPrevented: false, target: null, currentTarget: null,
    preventDefault: function () { e.defaultPrevented = true; }, stopPropagation: function () { e._stopped = true; }, stopImmediatePropagation: function () { e._stopped = true; } };
  return Object.assign(e, extra || {});
}

async function settle(n) { for (let i = 0; i < (n || 30); i++) await new Promise((r) => setImmediate(r)); }

function fixtures(scen) {
  const desks = [
    { slug: "home", name: "Home", yours: "own", role: "owner" },
    { slug: "shop", name: "Shop", yours: "own", role: "owner" },
    { slug: "family", name: "Family", yours: "own", role: "owner" }
  ];
  const needs3 = [{ id: "open", label: "Open" }, { id: "yes", label: "Yes" }, { id: "stop", label: "Stop" }, { id: "kill", label: "Kill" }];
  function card(i, st, desk) {
    const base = { id: "c" + i, deskSlug: desk || "home", slug: desk || "home", title: "Card " + i + ": call the school about Friday pickup", kind: i % 3 === 0 ? "call" : i % 3 === 1 ? "task" : "form", from: "drop" };
    if (st === "needs") return Object.assign(base, { status: "waiting", decide: true, needs: needs3, needLine: "Ready. Yes or Stop stays with you.", draft: "Hi, Friday pickup moves to 3 pm. Is that ok?" });
    if (st === "running") return Object.assign(base, { status: "out", needs: [], needLine: "Running. Stop stays with you." });
    if (st === "drafted") return Object.assign(base, { status: "waiting", draft: "Draft here", needs: [{ id: "open", label: "Open" }], needLine: "Draft ready." });
    return base;
  }
  let jobs;
  if (scen === "empty") jobs = [];
  else if (scen === "cards12") { jobs = []; for (let i = 1; i <= 12; i++) jobs.push(card(i, i % 4 === 0 ? "running" : "needs", desks[i % 3].slug)); }
  else {
    jobs = [card(1, "needs"), card(2, "running"), card(3, "needs", "shop")];
    if (scen === "face") { jobs[0].faceInfo = { n: 48, h: "0123456789abcdef", run: true, share: "" }; jobs[2].faceInfo = { n: 48, h: "fedcba9876543210", run: false }; }
  }
  return { desks, jobs };
}

let envErrors = [];
const pendingIO = [];
async function renderPage(page, opts) {
  opts = opts || {};
  const vp = opts.vp || { w: 390, h: 844 };
  const env = { w: vp.w, h: vp.h, scheme: "light", motion: "no-preference" };
  const doc = new C.DDocument();
  const html = readSrc(page + ".html");
  C.parseHTML(doc, html, null);
  const errors = [];
  envErrors = errors;
  const timers = [];
  let nextId = 1;
  const fx = fixtures(opts.scen || "cards3");
  const apiCalls = [];
  const loaded = [];
  const pendingScripts = [];

  const winLs = {};
  const location = { pathname: "/" + (page === "desk" ? "desk" : page), search: "", hash: "", href: "http://localhost/" + page, origin: "http://localhost", protocol: "http:", host: "localhost", hostname: "localhost", reload: function () {}, assign: function () {}, replace: function () {} };
  const noop = function () {};
  const observerStub = function (cb) { return function () { this.cb = cb; this.observe = function (t) { if (t && t.localName !== "iframe") pendingIO.push([this.cb, t]); }; this.disconnect = noop; this.unobserve = noop; this.takeRecords = function () { return []; }; }; };
  const win = {
    document: doc,
    localStorage: new C.DStorage(),
    sessionStorage: new C.DStorage(),
    location: location,
    history: { pushState: noop, replaceState: noop, state: null, length: 1, back: noop },
    navigator: { userAgent: "aia-action-reach", language: "en-US", languages: ["en-US"], onLine: true, clipboard: { writeText: function () { return Promise.resolve(); } }, sendBeacon: function () { return true; } },
    screen: { width: env.w, height: env.h },
    innerWidth: env.w, innerHeight: env.h, outerWidth: env.w, outerHeight: env.h,
    devicePixelRatio: env.w < 600 ? 2 : 1,
    scrollY: 0, scrollX: 0, pageYOffset: 0,
    scrollTo: noop, scrollBy: noop, scroll: noop,
    console: { log: noop, info: noop, warn: noop, error: noop, debug: noop },
    matchMedia: function (q) {
      let matches = false;
      try { matches = C.evalMedia(q, env); } catch (e) { errors.push("matchMedia " + q + ": " + e.message); }
      return { matches: matches, media: String(q), onchange: null, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop, dispatchEvent: function () { return true; } };
    },
    getComputedStyle: function (el) { return computedFor(el); },
    MutationObserver: observerStub(), ResizeObserver: observerStub(), IntersectionObserver: function (cb) { return { observe: function (t) { if (t && t.localName !== "iframe") pendingIO.push([cb, t]); return; setTimeout(function () { try { cb([{ target: t, isIntersecting: true, intersectionRatio: 1 }]); } catch (e) { errors.push("IntersectionObserver cb threw: " + e.message); } }, 0); }, disconnect: noop, unobserve: noop, takeRecords: function () { return []; } }; },
    requestAnimationFrame: function (fn) { return addTimer(fn, 16); },
    cancelAnimationFrame: function (id) { clearTimer(id); },
    CustomEvent: function (type, init) { return makeEvent(type, init && init.bubbles, init && init.detail !== undefined ? { detail: init.detail } : {}); },
    Event: function (type, init) { return makeEvent(type, init && init.bubbles); },
    AbortController: AbortController,
    AbortSignal: AbortSignal,
    fetch: function (url, init) {
      const u = String(url && url.url ? url.url : url);
      apiCalls.push(((init && init.method) || "GET") + " " + u);
      let out = { ok: true };
      const p = u.replace(/^https?:\/\/[^/]+/, "");
      if (p.startsWith("/api/desks")) out = { ok: true, desks: fx.desks };
      else if (p.startsWith("/api/jobs")) out = { ok: true, jobs: fx.jobs, desks: fx.desks, count: fx.jobs.length };
      if (p.startsWith("/api/jobs") && /[?&]face=/.test(p)) { const h = (/[?&]h=([^&]*)/.exec(p) || [])[1] || ""; out = { ok: true, html: "<!doctype html><html><body><h1>Face</h1><p>Custom face content.</p></body></html>", h: decodeURIComponent(h), run: true, share: "" }; }
      else if (p.startsWith("/api/health")) out = { ok: true, store: { read: true } };
      const body = JSON.stringify(out);
      return Promise.resolve({ ok: true, status: 200, headers: { get: function () { return "application/json"; } },
        json: function () { return Promise.resolve(JSON.parse(body)); }, text: function () { return Promise.resolve(body); }, clone: function () { return this; } });
    },
    addEventListener: function (t, fn) { (winLs[t] = winLs[t] || []).push(fn); },
    removeEventListener: function (t, fn) { const l = winLs[t]; if (l) { const k = l.indexOf(fn); if (k >= 0) l.splice(k, 1); } },
    dispatchEvent: function (e) { (winLs[e.type] || []).slice().forEach(function (fn) { try { fn.call(win, e); } catch (x) { errors.push("window " + e.type + " listener threw: " + x.message); } }); return true; },
    URL: URL, URLSearchParams: URLSearchParams,
    performance: { now: function () { return 0; } },
    alert: noop, confirm: function () { return false; }, prompt: function () { return null; },
    CSS: { supports: function () { return true; }, escape: function (s) { return String(s); } },
  };
  function addTimer(fn, ms, args, every) { const id = nextId++; timers.push({ id, fn, args: args || [], every: every ? Math.max(1, ms) : 0 }); return id; }
  function clearTimer(id) { const k = timers.findIndex((t) => t.id === id); if (k >= 0) timers.splice(k, 1); }
  win.setTimeout = function (fn, ms) { return addTimer(fn, Number(ms) || 0, Array.prototype.slice.call(arguments, 2), false); };
  win.setInterval = function (fn, ms) { return addTimer(fn, Number(ms) || 0, Array.prototype.slice.call(arguments, 2), true); };
  win.clearTimeout = clearTimer; win.clearInterval = clearTimer;
  win.window = win; win.self = win; win.top = win; win.parent = win; win.globalThis = win;
  if (opts.signedIn !== false) {
    win.localStorage.setItem("aia_session", "s-test");
    win.localStorage.setItem("aia_ws", "home");
    win.localStorage.setItem("aia_role", "owner");
  }
  doc._win = win;

  // Stylesheet collection order: walk head/body for link/style; injected styles count where they sit.
  const sandbox = vm.createContext(win, { codeGeneration: { strings: true, wasm: false } });

  function computedFor(el) { return { getPropertyValue: function () { return ""; } }; }

  const ranScripts = new WeakSet();
  function runScriptEl(el) {
    if (ranScripts.has(el)) return;
    ranScripts.add(el);
    const type = (el.getAttribute("type") || "").toLowerCase();
    if (type && type !== "text/javascript" && type !== "application/javascript" && type !== "module") return;
    let src, name;
    if (el.getAttribute("type") === "application/ld+json") return;
    const s = el.getAttribute("src");
    if (s) {
      name = s.replace(/^\//, "").split("?")[0];
      if (/^https?:/.test(s)) return;
      try { src = readSrc(name); } catch (e) { errors.push("missing script " + s); return; }
    } else { src = el.textContent; name = page + ".html inline"; }
    loaded.push(name); if (process.env.DBG) console.error("run", name);
    try { vm.runInContext(src, sandbox, { filename: name, timeout: 5000 }); }
    catch (e) { errors.push("script " + name + " threw: " + (e && e.message)); }
  }

  // Track dynamically added scripts: hook insertBefore.
  const origInsert = C.DNode.prototype.insertBefore;
  const collect = [];
  // We'll scan after each script for new script elements.
  const scriptsDone = new Set();
  function allScripts() { return C.descendants(doc, []).filter((e) => e.localName === "script"); }

  async function runAll() {
    let guard = 0;
    for (;;) {
      const next = allScripts().find((e) => !ranScripts.has(e));
      if (!next || guard++ > 200) break;
      runScriptEl(next);
      await settle(20);
    }
  }
  await runAll();
  if (process.env.DBG) console.error("after runAll");
  await settle(50);
  if (process.env.DBG) console.error("after settle");
  doc.readyState = "interactive";
  doc.dispatchEvent(makeEvent("DOMContentLoaded", true));
  if (process.env.DBG) console.error("after DCL");
  await settle(50);
  doc.readyState = "complete";
  win.dispatchEvent(makeEvent("load", false));
  await settle(50);
  await runAll();
  // timers: run non-interval timers a few rounds
  for (let round = 0; round < 5; round++) {
    const due = timers.filter((t) => !t.every);
    timers.length = 0;
    for (const t of due) { try { if (typeof t.fn === "function") t.fn.apply(win, t.args); } catch (e) { errors.push("timer threw: " + e.message); } }
    await settle(30);
    await runAll();
  }
  if (typeof global.__AR_DOM_MUTANT === "function") { try { global.__AR_DOM_MUTANT(doc); } catch (e) { errors.push("dom mutant threw: " + e.message); } }
  return { doc, win, errors, loaded, apiCalls, env };
}

module.exports = { renderPage, OVERRIDES, C, readSrc, ROOT, pendingIO: () => pendingIO };

return module.exports; })();
const __CSS = (() => { const module = { exports: {} }; const require = (m) => ({ "./runner.js": __R, "./layout.js": LATER.L })[m] || __origRequire(m);
"use strict";
// CSS cascade for the action-reach layout: collect stylesheets in document order (link + @import,
// <style>, injected <style>), parse rules and @media, match selectors with the mini-DOM selector
// engine, resolve the cascade (specificity, !important, order), inline style attributes last.
const R = require("./runner.js");
const C = R.C;

function stripComments(s) { return s.replace(/\/\*[\s\S]*?\*\//g, ""); }

function splitTop(s, sep) {
  const out = []; let depth = 0, cur = "", q = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { cur += ch; if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
    if (ch === "(" || ch === "[") depth++;
    if (ch === ")" || ch === "]") depth--;
    if (ch === sep && depth === 0) { out.push(cur); cur = ""; continue; }
    cur += ch;
  }
  out.push(cur);
  return out;
}

// Parse a stylesheet into a flat list of rules {selectors:[...], decls:[[prop,val,important]], media:[...]}
function parseCss(text, media, rules, imports) {
  text = stripComments(text);
  let i = 0;
  const n = text.length;
  while (i < n) {
    while (i < n && /\s/.test(text[i])) i++;
    if (i >= n) break;
    if (text[i] === "@") {
      // read at-rule name
      const m = /^@([a-zA-Z-]+)/.exec(text.slice(i));
      const name = m ? m[1].toLowerCase() : "";
      // find block or ;
      let j = i, depth = 0, q = null;
      for (; j < n; j++) {
        const ch = text[j];
        if (q) { if (ch === q) q = null; continue; }
        if (ch === '"' || ch === "'") { q = ch; continue; }
        if (ch === "{") { if (depth === 0) break; }
        if (ch === ";") { if (depth === 0) break; }
      }
      if (text[j] === ";") {
        const stmt = text.slice(i, j);
        const im = /^@import\s+(?:url\()?\s*["']?([^"')\s]+)["']?\s*\)?/.exec(stmt);
        if (im && imports) imports.push(im[1]);
        i = j + 1; continue;
      }
      // block
      let k = j + 1, d = 1; q = null;
      for (; k < n && d; k++) {
        const ch = text[k];
        if (q) { if (ch === q) q = null; continue; }
        if (ch === '"' || ch === "'") { q = ch; continue; }
        if (ch === "{") d++;
        else if (ch === "}") d--;
      }
      const prelude = text.slice(i + 1 + name.length, j).trim();
      const body = text.slice(j + 1, k - 1);
      if (name === "media") parseCss(body, media.concat([prelude]), rules, imports);
      else if (name === "supports") parseCss(body, media, rules, imports);
      // keyframes, font-face, etc. skipped
      i = k; continue;
    }
    // style rule
    let j = i, q = null;
    for (; j < n; j++) {
      const ch = text[j];
      if (q) { if (ch === q) q = null; continue; }
      if (ch === '"' || ch === "'") { q = ch; continue; }
      if (ch === "{") break;
      if (ch === "}") break;
    }
    if (j >= n || text[j] === "}") { i = j + 1; continue; }
    const selText = text.slice(i, j).trim();
    let k = j + 1, d = 1; q = null;
    for (; k < n && d; k++) {
      const ch = text[k];
      if (q) { if (ch === q) q = null; continue; }
      if (ch === '"' || ch === "'") { q = ch; continue; }
      if (ch === "{") d++;
      else if (ch === "}") d--;
    }
    const body = text.slice(j + 1, k - 1);
    const decls = parseDecls(body);
    const selectors = splitTop(selText, ",").map((s) => s.trim()).filter(Boolean);
    rules.push({ selectors, decls, media: media.slice() });
    i = k;
  }
}

function parseDecls(body) {
  const out = [];
  splitTop(body, ";").forEach((d) => {
    const i = d.indexOf(":");
    if (i < 0) return;
    const prop = d.slice(0, i).trim().toLowerCase();
    let val = d.slice(i + 1).trim();
    let imp = false;
    if (/!important\s*$/i.test(val)) { imp = true; val = val.replace(/!important\s*$/i, "").trim(); }
    if (prop) out.push([prop, val, imp]);
  });
  return out;
}

// Collect stylesheets from the rendered document in tree order.
function collectSheets(doc, readSrc) {
  let rules = [];
  const sheets = [];
  const unsupported = [];
  function addCss(text, label) {
    const imports = [];
    parseCss(text, [], rules, imports);
    imports.forEach((href) => {
      const rel = href.replace(/^\//, "").split("?")[0];
      try { const t = readSrc(rel); sheets.push(rel); addCss(t, rel); } catch (e) { unsupported.push("missing css " + href); }
    });
  }
  function walk(node) {
    for (const c of node.childNodes) {
      if (c.nodeType !== 1) continue;
      if (c.localName === "link" && /stylesheet/i.test(c.getAttribute("rel") || "")) {
        const href = c.getAttribute("href") || "";
        if (!/^https?:/.test(href)) {
          const rel = href.replace(/^\//, "").split("?")[0];
          try { sheets.push(rel); addCss(readSrc(rel), rel); } catch (e) { unsupported.push("missing css " + href); }
        }
        continue;
      }
      if (c.localName === "style") { sheets.push("style#" + (c.id || "")); addCss(c.textContent, "style"); continue; }
      walk(c);
    }
  }
  walk(doc);
  rules.forEach((r, idx) => { r.order = idx; });
  rules = uaRules().concat(rules);
  return { rules, sheets, unsupported };
}

// selector support: rewrite :has()/:is()/:where() by evaluating them ourselves.
function stripPseudo(sel) { return sel; }

function specificity(sel) {
  let a = 0, b = 0, c = 0;
  const s = sel.replace(/\[[^\]]*\]/g, (m) => { b++; return ""; }).replace(/:(not|is|has|where)\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g, (m, fn, inner) => {
    if (fn === "where") return "";
    // :is()/:not()/:has() take the specificity of their most specific argument
    let best = [0, 0, 0];
    for (const alt of splitTop(inner, ",")) { const sp = specificity(alt.trim()); if (cmp(sp, best) > 0) best = sp; }
    a += best[0]; b += best[1]; c += best[2]; return ""; });
  a += (s.match(/#[\w-]+/g) || []).length;
  b += (s.match(/\.[\w-]+/g) || []).length;
  b += (s.match(/:(?!:)[a-z-]+(\([^)]*\))?/g) || []).length;
  c += (s.replace(/::?[a-z-]+(\([^)]*\))?/g, "").match(/(^|[\s>+~])[a-zA-Z][\w-]*/g) || []).length;
  return [a, b, c];
}

function splitCompoundTop(sel) { return sel; }

// Match a selector that may contain :has() — handle :has by splitting it out.
function matchesSel(el, sel, doc) {
  // handle :has(...) at any position: extract balanced
  const hasIdx = findPseudo(sel, ":has(");
  if (hasIdx >= 0) {
    // split selector into left part + :has(inner) + right part — only support :has attached to a compound
    const end = matchParen(sel, hasIdx + 4);
    const inner = sel.slice(hasIdx + 5, end);
    const left = sel.slice(0, hasIdx);
    const right = sel.slice(end + 1);
    if (right.trim()) {
      // e.g. body:has(#x) #y  -> match #y, then check ancestor chain
      // handle simple descendant combinator only
      const rsel = right.trim();
      if (!safeMatch(el, rsel)) return false;
      // find ancestor matching left:has
      for (let p = el.parentElement; p; p = p.parentElement) {
        if (matchesSel(p, left + ":has(" + inner + ")", doc)) return true;
      }
      return false;
    }
    if (!safeMatch(el, left || "*")) return false;
    // any descendant matching inner (or relative)
    const inners = splitTop(inner, ",");
    for (const inn of inners) {
      let t = inn.trim();
      let rel = " ";
      if (/^[>+~]/.test(t)) { rel = t[0]; t = t.slice(1).trim(); }
      const kids = rel === ">" ? el.children : descendantsOf(el);
      for (const k of kids) if (safeMatch(k, t)) return true;
    }
    return false;
  }
  const isIdx = findPseudo(sel, ":is(");
  if (isIdx >= 0 || findPseudo(sel, ":where(") >= 0) {
    const idx = isIdx >= 0 ? isIdx : findPseudo(sel, ":where(");
    const open = sel.indexOf("(", idx);
    const end = matchParen(sel, open);
    const inner = sel.slice(open + 1, end);
    return splitTop(inner, ",").some((alt) => matchesSel(el, sel.slice(0, idx) + alt.trim() + sel.slice(end + 1), doc));
  }
  return safeMatch(el, sel);
}
function descendantsOf(el) { const out = []; (function w(n) { for (const c of n.children) { out.push(c); w(c); } })(el); return out; }
function findPseudo(sel, p) {
  let q = null, depth = 0;
  for (let i = 0; i < sel.length; i++) {
    const ch = sel[i];
    if (q) { if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'") { q = ch; continue; }
    if (ch === "[") depth++;
    if (ch === "]") depth--;
    if (depth === 0 && sel.startsWith(p, i)) return i;
  }
  return -1;
}
function matchParen(sel, open) {
  let d = 0;
  for (let i = open; i < sel.length; i++) { if (sel[i] === "(") d++; else if (sel[i] === ")") { d--; if (!d) return i; } }
  return sel.length;
}
const badSel = new Set();
function safeMatch(el, sel) {
  sel = sel.trim();
  if (!sel) return false;
  // drop dynamic pseudo-classes that never match a static first paint
  if (/:(hover|focus|focus-visible|focus-within|active|visited|target|checked|disabled|placeholder-shown)\b/.test(sel)) return false;
  sel = sel.replace(/::?(before|after|placeholder|marker|first-line|first-letter|-webkit-scrollbar[\w-]*)\b(\([^)]*\))?/g, "\u0000");
  if (sel.indexOf("\u0000") >= 0) return false;
  try { return el.matches(sel); } catch (e) { badSel.add(sel); return false; }
}

function mediaMatches(media, env) {
  return media.every((m) => { try { return C.evalMedia(m, env); } catch (e) { return false; } });
}

const cache = new WeakMap();
function computed(el, sheet, env) {
  let m = cache.get(sheet);
  if (!m) { m = new WeakMap(); cache.set(sheet, m); }
  if (m.has(el)) return m.get(el);
  const matched = [];
  sheet.rules.forEach((r) => {
    if (!mediaMatches(r.media, env)) return;
    let best = null;
    for (const s of r.selectors) {
      if (matchesSel(el, s, null)) { const sp = specificity(s); if (!best || cmp(sp, best) > 0) best = sp; }
    }
    if (best) matched.push({ r, sp: best });
  });
  const props = {};
  const apply = (decls, sp, order, forceImp) => {
    expandDecls(decls).forEach(([p, v, imp]) => {
      const key = p;
      const cur = props[key];
      const rank = [imp || forceImp ? 1 : 0, order < 0 ? 0 : 1, sp[0], sp[1], sp[2], order]; // author origin beats UA
      if (!cur || cmpRank(rank, cur.rank) >= 0) props[key] = { v, rank };
    });
  };
  matched.forEach(({ r, sp }) => apply(r.decls, sp, r.order));
  const inline = el.getAttribute && el.getAttribute("style");
  if (inline) apply(parseDecls(inline), [1, 0, 0], 1e9);
  const out = {};
  Object.keys(props).forEach((k) => { out[k] = props[k].v; });
  m.set(el, out);
  return out;
}
function cmp(a, b) { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; }
function cmpRank(a, b) { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; }

module.exports = { splitTop, uaRules, parseCss, collectSheets, computed, matchesSel, specificity, badSel, parseDecls };

// Expand box shorthands (margin, padding, border-width, gap, inset) into longhands, keeping
// !important and source order. Later longhand/shorthand wins by cascade rank.
function expandBox(v) {
  const parts = splitTopWs(v);
  if (parts.length === 1) return [parts[0], parts[0], parts[0], parts[0]];
  if (parts.length === 2) return [parts[0], parts[1], parts[0], parts[1]];
  if (parts.length === 3) return [parts[0], parts[1], parts[2], parts[1]];
  return [parts[0], parts[1], parts[2], parts[3]];
}
function splitTopWs(s) {
  const out = []; let depth = 0, cur = "";
  for (const ch of String(s).trim()) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (/\s/.test(ch) && depth === 0) { if (cur) out.push(cur); cur = ""; continue; }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}
function expandDecls(decls) {
  const out = [];
  decls.forEach(([p, v, imp]) => {
    if (p === "margin" || p === "padding") {
      const [t, r, b, l] = expandBox(v);
      out.push([p + "-top", t, imp], [p + "-right", r, imp], [p + "-bottom", b, imp], [p + "-left", l, imp]);
    } else if (p === "margin-block" || p === "padding-block") {
      const base = p.split("-")[0];
      const parts = splitTopWs(v);
      out.push([base + "-top", parts[0], imp], [base + "-bottom", parts[1] || parts[0], imp]);
    } else if (p === "margin-inline" || p === "padding-inline") {
      const base = p.split("-")[0];
      const parts = splitTopWs(v);
      out.push([base + "-left", parts[0], imp], [base + "-right", parts[1] || parts[0], imp]);
    } else if (p === "gap") {
      const parts = splitTopWs(v);
      out.push(["row-gap", parts[0], imp], ["column-gap", parts[1] || parts[0], imp]);
    } else if (p === "border" || p === "border-top" || p === "border-bottom" || p === "border-left" || p === "border-right") {
      const parts = splitTopWs(v);
      let w = "3px";
      if (parts.some((x) => x === "none" || x === "hidden")) w = "0px";
      else { const wp = parts.find((x) => /^[\d.]+(px|em|rem)?$/.test(x) || /^(thin|medium|thick)$/.test(x)); if (wp) w = wp === "thin" ? "1px" : wp === "medium" ? "3px" : wp === "thick" ? "5px" : /^\d/.test(wp) && !/px|em|rem/.test(wp) ? wp + "px" : wp; }
      const sides = p === "border" ? ["top", "right", "bottom", "left"] : [p.split("-")[1]];
      sides.forEach((s) => out.push(["border-" + s + "-width", w, imp]));
      out.push([p, v, imp]);
    } else if (p === "border-width") {
      const [t, r, b, l] = expandBox(v);
      out.push(["border-top-width", t, imp], ["border-right-width", r, imp], ["border-bottom-width", b, imp], ["border-left-width", l, imp]);
    } else if (p === "inset") {
      const [t, r, b, l] = expandBox(v);
      out.push(["top", t, imp], ["right", r, imp], ["bottom", b, imp], ["left", l, imp]);
    } else if (p === "font") {
      const m = /^(?:(\d+|bold|normal)\s+)?([\d.]+(?:px|em|rem|%))(?:\s*\/\s*(\S+))?\s+(.+)$/.exec(v);
      if (m) { out.push(["font-size", m[2], imp]); if (m[3]) out.push(["line-height", m[3], imp]); if (m[1]) out.push(["font-weight", m[1], imp]); }
      out.push([p, v, imp]);
    } else out.push([p, v, imp]);
  });
  return out;
}
// UA stylesheet rules, prepended before author sheets.
function uaRules() { const rules = []; const L = require("./layout.js"); parseCss(L.UA, [], rules, null); rules.forEach((r, i) => { r.order = i - 100000; }); return rules; }

return module.exports; })();
LATER.L = (() => { const module = { exports: {} }; const require = (m) => ({ "./css.js": __CSS })[m] || __origRequire(m);
"use strict";
// Vertical flow layout for the action-reach check. Only what the pinned rows need:
// block flow with margin collapsing, flex rows/columns with gap and wrapping, the header grid
// (named areas), details/summary, replaced controls (inputs, textareas, selects), absolute/fixed
// elements out of flow, sticky bottom rows placed by their offset, and a text line-count model.
const CSS = require("./css.js");

const UA = `
html, body { display: block; }
head, style, script, link, meta, title, template { display: none; }
div, p, h1, h2, h3, h4, h5, h6, ul, ol, li, dl, dt, dd, section, article, aside, nav, header, footer, main, form, fieldset, details, blockquote, pre, figure, figcaption, address, hgroup { display: block; }
summary { display: list-item; }
body { margin: 8px; line-height: normal; }
p { margin-top: 1em; margin-bottom: 1em; }
h1 { font-size: 2em; margin-top: 0.67em; margin-bottom: 0.67em; font-weight: bold; }
h2 { font-size: 1.5em; margin-top: 0.83em; margin-bottom: 0.83em; font-weight: bold; }
h3 { font-size: 1.17em; margin-top: 1em; margin-bottom: 1em; font-weight: bold; }
ul, ol { margin-top: 1em; margin-bottom: 1em; padding-left: 40px; }
button, input, select, textarea { font-size: 13.333px; }
textarea { display: inline-block; }
input, select { display: inline-block; }
button { display: inline-block; }
a { display: inline; }
span, b, strong, i, em, small, label, code { display: inline; }
svg { display: inline; }
[hidden] { display: none; }
`;

function len(v, ctx) {
  // px length; ctx: {vw, vh, em (font-size of element), rem}
  if (v == null) return null;
  v = String(v).trim();
  if (v === "auto" || v === "none" || v === "") return null;
  v = v.replace(/env\([^()]*?(?:,\s*([^()]*))?\)/g, (m, fb) => (fb ? fb.trim() : "0px"));
  if (/^calc\(/.test(v)) {
    const inner = v.slice(5, -1);
    return calcExpr(inner, ctx);
  }
  if (/^min\(/.test(v) || /^max\(/.test(v) || /^clamp\(/.test(v)) {
    const fn = v.slice(0, v.indexOf("("));
    const inner = v.slice(v.indexOf("(") + 1, -1);
    const parts = CSS.splitTop ? CSS.splitTop(inner, ",") : inner.split(",");
    const vals = parts.map((p) => len(p, ctx)).filter((x) => x != null);
    if (!vals.length) return null;
    if (fn === "min") return Math.min(...vals);
    if (fn === "max") return Math.max(...vals);
    return Math.min(Math.max(vals[0], vals[1]), vals[2]);
  }
  const m = /^(-?[\d.]+)(px|em|rem|vw|vh|%)?$/.exec(v);
  if (!m) return null;
  const n = Number(m[1]);
  switch (m[2]) {
    case undefined: return n === 0 ? 0 : null;
    case "px": return n;
    case "em": return n * ctx.em;
    case "rem": return n * 16;
    case "vw": return n * ctx.vw / 100;
    case "vh": return n * ctx.vh / 100;
    case "%": return ctx.pct != null ? n * ctx.pct / 100 : null;
  }
  return null;
}
function calcExpr(s, ctx) {
  // tokenize + - * / with lengths
  const tokens = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) { i++; continue; }
    if ("+-*/".includes(ch) && !(ch === "-" && /[\d.]/.test(s[i + 1] || "") && (tokens.length === 0 || typeof tokens[tokens.length - 1] === "string"))) { tokens.push(ch); i++; continue; }
    if (ch === "(") { let d = 0, j = i; for (; j < s.length; j++) { if (s[j] === "(") d++; else if (s[j] === ")") { d--; if (!d) break; } } tokens.push(calcExpr(s.slice(i + 1, j), ctx)); i = j + 1; continue; }
    const m = /^-?[\d.]+(px|em|rem|vw|vh|%)?/.exec(s.slice(i));
    if (m) { const val = len(m[0], ctx); tokens.push(val == null ? 0 : val); i += m[0].length; continue; }
    const f = /^(calc|min|max|clamp)\(/.exec(s.slice(i));
    if (f) { let d = 0, j = i + f[0].length - 1; for (; j < s.length; j++) { if (s[j] === "(") d++; else if (s[j] === ")") { d--; if (!d) break; } } tokens.push(len(s.slice(i, j + 1), ctx)); i = j + 1; continue; }
    i++;
  }
  // * and /
  for (let k = 1; k < tokens.length - 1; k++) {
    if (tokens[k] === "*" || tokens[k] === "/") { const a = tokens[k - 1], b = tokens[k + 1]; tokens.splice(k - 1, 3, tokens[k] === "*" ? a * b : a / b); k -= 2; }
  }
  let acc = 0, op = "+";
  for (const t of tokens) {
    if (t === "+" || t === "-") { op = t; continue; }
    acc = op === "+" ? acc + t : acc - t;
  }
  return acc;
}

module.exports = { UA, len };

// ---------- computed style helpers ----------
const INLINE_TAGS = new Set("a span b strong i em small label code abbr time mark u s sub sup q cite kbd samp var bdi bdo".split(" "));
const REPLACED_CTRL = new Set("input textarea select button img svg video canvas iframe progress meter".split(" "));

function makeStyle(sheet, env) {
  const memo = new WeakMap();
  function cs(el) {
    if (memo.has(el)) return memo.get(el);
    const raw = CSS.computed(el, sheet, env);
    memo.set(el, raw);
    return raw;
  }
  function parentFont(el) {
    const p = el.parentElement;
    if (!p || p.nodeType !== 1) return 16;
    return fontSize(p);
  }
  const fmemo = new WeakMap();
  function fontSize(el) {
    if (el.nodeType !== 1) return parentFont(el);
    if (fmemo.has(el)) return fmemo.get(el);
    const pf = parentFont(el);
    const v = cs(el)["font-size"];
    let f = pf;
    if (v) {
      const kw = { "xx-small": 9, "x-small": 10, small: 13, medium: 16, large: 18, "x-large": 24, "xx-large": 32, smaller: pf / 1.2, larger: pf * 1.2 };
      if (kw[v] != null) f = kw[v];
      else { const l = len(v, { vw: env.w, vh: env.h, em: pf }); if (l != null) f = l; }
    }
    fmemo.set(el, f);
    return f;
  }
  function ctx(el, pct) { return { vw: env.w, vh: env.h, em: fontSize(el), pct: pct }; }
  function px(el, prop, pct) { const v = cs(el)[prop]; if (v == null) return null; return len(v, ctx(el, pct)); }
  function display(el) {
    if (el.nodeType !== 1) return "inline";
    if (el.hasAttribute("hidden") && !cs(el).display) return "none";
    let d = cs(el).display;
    if (el.hasAttribute("hidden")) {
      // [hidden] is UA display:none unless author overrides with !important; our cascade handles [hidden] in UA only,
      // so if author set display, author wins. Keep computed.
    }
    if (!d) d = "inline";
    return d;
  }
  return { cs, fontSize, px, display, ctx };
}

module.exports.makeStyle = makeStyle;

// ---------- layout ----------
// Each laid-out element gets L = { top, h, left, w, fixed, fixedTop, ... } in document coordinates.
// Collapsing margins are tracked as a pending {pos, neg} pair between block siblings.
const ZERO = () => ({ pos: 0, neg: 0 });
function addM(set, m) { if (m > 0) set.pos = Math.max(set.pos, m); else if (m < 0) set.neg = Math.min(set.neg, m); return set; }
function valM(set) { return set.pos + set.neg; }
function mergeM(a, b) { return { pos: Math.max(a.pos, b.pos), neg: Math.min(a.neg, b.neg) }; }

function makeLayout(sheet, env) {
  const S = makeStyle(sheet, env);
  const boxes = new Map();
  const notes = [];

  function isElement(n) { return n && n.nodeType === 1; }
  function disp(el) {
    if (el.nodeType === 1 && el.hasAttribute("hidden")) return "none"; // Chrome: [hidden] hides even with author display
    let d = S.cs(el).display;
    if (el.hasAttribute("hidden")) {
      // UA [hidden]{display:none}; author display overrides only if important. Check rank roughly:
      // our cascade already applies !important author over UA. If computed display is not none and author set it, keep.
      const uaHidden = true;
    }
    if (!d) {
      d = INLINE_TAGS.has(el.localName) ? "inline" : REPLACED_CTRL.has(el.localName) ? "inline-block" : "block";
      if (["head", "style", "script", "link", "meta", "title", "template"].includes(el.localName)) d = "none";
    }
    return d;
  }
  function hiddenByDetails(el) {
    const p = el.parentElement;
    if (p && p.localName === "details" && !p.hasAttribute("open")) {
      // only the first summary child is shown
      const firstSummary = p.children.find((c) => c.localName === "summary");
      return el !== firstSummary;
    }
    return false;
  }
  function visible(el) {
    const d = disp(el);
    if (d === "none" || d === "contents") return d === "contents";
    if (hiddenByDetails(el)) return false;
    return true;
  }
  function pos(el) { return S.cs(el).position || "static"; }
  function outOfFlow(el) { const p = pos(el); return p === "absolute" || p === "fixed"; }

  function px(el, prop, pct) { const v = S.px(el, prop, pct); return v == null ? 0 : v; }

  function edges(el, cbw) {
    const f = S.fontSize(el);
    const g = (p) => { const v = S.cs(el)[p]; if (v == null) return 0; const l = len(v, { vw: env.w, vh: env.h, em: f, pct: cbw }); return l == null ? 0 : l; };
    return {
      mt: g("margin-top"), mb: g("margin-bottom"), ml: g("margin-left"), mr: g("margin-right"),
      pt: g("padding-top"), pb: g("padding-bottom"), pl: g("padding-left"), pr: g("padding-right"),
      bt: g("border-top-width"), bb: g("border-bottom-width"), bl: g("border-left-width"), br: g("border-right-width"),
    };
  }

  function lineHeight(el) {
    const f = S.fontSize(el);
    const v = S.cs(el)["line-height"];
    if (v == null || v === "normal") return f * NORMAL_LH;
    if (/^[\d.]+$/.test(v.trim())) return Number(v) * f;
    if (/%$/.test(v.trim())) return Number(v) / 100 * f;
    const l = len(v, { vw: env.w, vh: env.h, em: f });
    return l == null ? f * NORMAL_LH : l;
  }

  // ---------- text ----------
  function textOf(el) { return el.textContent.replace(/\s+/g, " ").trim(); }
  function charW(ch, f, bold) {
    let w;
    if (ch === " ") w = 0.27;
    else if (/[iljI.,:;'!|]/.test(ch)) w = 0.28;
    else if (/[A-Z]/.test(ch)) w = 0.68;
    else if (/[0-9]/.test(ch)) w = 0.55;
    else if (/[mwMW]/.test(ch)) w = 0.82;
    else if (/[a-z]/.test(ch)) w = 0.53;
    else w = 0.5;
    return w * f * (bold ? 1.04 : 1);
  }
  function textWidth(t, f, bold, mono) { let w = 0; if (mono) return t.length * 0.602 * f; for (const ch of t) w += charW(ch, f, bold); return w; }
  function isMono(el) { const v = S.cs(el)["font-family"] || ""; return /mono/i.test(v) || (el.localName === "pre" && !v); }
  function isBold(el) { const v = S.cs(el)["font-weight"]; return v && (/bold/.test(v) || Number(v) >= 600); }

  // Count lines of text in width avail using greedy word wrap.
  function lineCount(text, avail, f, bold) {
    const words = text.split(" ").filter(Boolean);
    if (!words.length) return 0;
    let lines = 1, cur = 0;
    const sp = charW(" ", f, bold);
    for (const wd of words) {
      const ww = textWidth(wd, f, bold);
      if (cur === 0) { cur = ww; }
      else if (cur + sp + ww <= avail + 0.5) { cur += sp + ww; }
      else { lines++; cur = ww; }
    }
    return lines;
  }

  return { S, boxes, oof: [], disp, visible, edges, lineHeight, pos, outOfFlow, notes, textOf, lineCount, textWidth, isBold, isMono };
}

const NORMAL_LH = 1.375;
module.exports.makeLayout = makeLayout;
module.exports.NORMAL_LH = NORMAL_LH;

// Lay out an element whose border-box top is `top`. cbw = containing block content width.
// Returns { h, mtSet, mbSet, selfCollapsing } where mtSet/mbSet are the margin sets that collapse
// through this element (for block flow).
function layoutElement(LX, el, top, cbw, opts) {
  opts = opts || {};
  const S = LX.S;
  const e = LX.edges(el, cbw);
  const d = LX.disp(el);
  const cs = S.cs(el);
  // width
  let borderW;
  const wv = cs.width != null ? len(cs.width, S.ctx(el, cbw)) : null;
  const isInlineLevel = /inline/.test(d) && d !== "inline-block" && d !== "inline-flex" && d !== "inline-grid";
  if (wv != null && !opts.shrink) borderW = wv;
  else if (opts.shrink) borderW = shrinkWidth(LX, el, cbw, e);
  else borderW = cbw - e.ml - e.mr; // block fills containing block
  const maxw = cs["max-width"] != null ? len(cs["max-width"], S.ctx(el, cbw)) : null;
  if (maxw != null && borderW > maxw) borderW = maxw;
  const contentW = Math.max(0, borderW - e.pl - e.pr - e.bl - e.br);

  let contentH = 0;
  let flowInfo = null;
  const children = flowChildren(LX, el);
  const inner = { top: top + e.bt + e.pt, w: contentW, left: 0 };
  if (el.localName === "header" && /grid/.test(d)) {
    contentH = layoutHeaderGrid(LX, el, inner, contentW);
  } else if (/flex/.test(d)) {
    contentH = layoutFlex(LX, el, inner, contentW);
  } else if (/grid/.test(d)) {
    contentH = layoutGridGeneric(LX, el, inner, contentW);
  } else {
    flowInfo = layoutBlockFlow(LX, el, inner, contentW, e);
    contentH = flowInfo.h;
  }
  // explicit height
  let h;
  const hv = cs.height != null ? len(cs.height, S.ctx(el, null)) : null;
  if (hv != null && !/%$/.test(String(cs.height))) {
    h = hv; // border-box
  } else if ((el.localName === "select" || el.localName === "input") && contentH === 0 && (cs.height == null || cs.height === "auto")) {
    const f = S.fontSize(el);
    contentH = Math.max(LX.lineHeight(el), f * 1.2);
    h = contentH + e.pt + e.pb + e.bt + e.bb;
  } else if (el.localName === "textarea" && contentH === 0) {
    const rows = Math.max(1, Number(el.getAttribute("rows")) || 2);
    h = rows * LX.lineHeight(el) + e.pt + e.pb + e.bt + e.bb;
  } else {
    h = contentH + e.pt + e.pb + e.bt + e.bb;
  }
  const minh = cs["min-height"] != null ? len(cs["min-height"], S.ctx(el, null)) : null;
  if (minh != null && h < minh) h = minh;
  const maxh = cs["max-height"] != null ? len(cs["max-height"], S.ctx(el, null)) : null;
  if (maxh != null && h > maxh) h = maxh;
  const box = { el, top, h, w: borderW, e, d };
  if (flowInfo) Object.assign(box, { collapseTopThrough: flowInfo.collapseTopThrough, collapseBottomThrough: flowInfo.collapseBottomThrough, aboveInside: flowInfo.aboveInside, belowInside: flowInfo.belowInside });
  LX.boxes.set(el, box);
  return box;
}

const REPLACED = new Set(["select", "input", "img", "iframe"]);
function flowChildren(LX, el) {
  const out = [];
  if (el.nodeType === 1 && REPLACED.has(el.localName)) return out;
  for (const c of el.childNodes) {
    if (c.nodeType === 3) { if (c.data.trim()) out.push(c); continue; }
    if (!isEl(c)) continue;
    if (!LX.visible(c)) continue;
    if (LX.outOfFlow(c)) { LX.oof.push(c); continue; }
    out.push(c);
  }
  return out;
}
function isEl(n) { return n && n.nodeType === 1; }

// shrink-to-fit width (inline-block / flex items in a row)
function shrinkWidth(LX, el, cbw, e) {
  const cs = LX.S.cs(el);
  const wv = cs.width != null ? len(cs.width, LX.S.ctx(el, cbw)) : null;
  if (wv != null) return wv;
  // estimate from content
  const f = LX.S.fontSize(el);
  let inner = 0;
  const kids = el.children.filter((c) => LX.visible(c) && !LX.outOfFlow(c));
  const txt = el.childNodes.filter((n) => n.nodeType === 3).map((n) => n.data).join(" ").replace(/\s+/g, " ").trim();
  if (el.localName === "input" || el.localName === "textarea") inner = 150;
  else if (el.localName === "select") inner = 150;
  else {
    inner = LX.textWidth(txt, f, LX.isBold(el));
    const horiz = /flex/.test(LX.disp(el)) && !/column/.test(cs["flex-direction"] || "");
    let sum = 0, mx = 0;
    for (const k of kids) {
      const kw = shrinkWidth(LX, k, cbw, LX.edges(k, cbw));
      const ke = LX.edges(k, cbw);
      sum += kw + ke.ml + ke.mr; mx = Math.max(mx, kw + ke.ml + ke.mr);
    }
    inner += horiz ? sum + gapOf(LX, el, cbw, "column") * Math.max(0, kids.length - 1) : mx;
  }
  return inner + e.pl + e.pr + e.bl + e.br;
}
function gapOf(LX, el, cbw, which) {
  const v = LX.S.cs(el)[which === "row" ? "row-gap" : "column-gap"];
  if (v == null || v === "normal") return 0;
  const l = len(v, LX.S.ctx(el, cbw));
  return l == null ? 0 : l;
}


module.exports.flowChildren = flowChildren;

function establishesBFC(LX, el) {
  const cs = LX.S.cs(el);
  const d = LX.disp(el);
  if (/flex|grid/.test(d)) return true;
  if (el.localName === "html") return true;
  if (el.parentNode && el.parentNode.nodeType === 1 && /flex|grid/.test(LX.disp(el.parentNode))) return true; // flex/grid items are independent
  const ov = cs.overflow || cs["overflow-y"];
  if (ov && ov !== "visible") return true;
  const p = cs.position;
  if (p === "absolute" || p === "fixed") return true;
  if (/inline-block|flow-root/.test(d)) return true;
  return false;
}

function isInlineLevel(LX, el) {
  const d = LX.disp(el);
  if (d === "contents") return false;
  return d === "inline" || d === "inline-block" || d === "inline-flex" || d === "inline-grid";
}

// Inline run: line boxes with wrapping. Items: text words, inline spans (flattened), inline-block/-flex boxes.
// Each placed box gets .lineTop (offset from run top) and its vertical margins.
function inlineRunLayout(LX, container, run, contentW) {
  const f = LX.S.fontSize(container);
  const lh = LX.lineHeight(container);
  const lines = [{ h: 0, items: [] }];
  let curW = 0;
  let sawContent = false;
  const sp = LX.textWidth(" ", f, false);
  const newLine = () => { lines.push({ h: 0, items: [] }); curW = 0; };
  const addText = (t, node) => {
    const ff = LX.S.fontSize(node);
    const mono = LX.isMono(node);
    if (!t.trim()) { if (curW > 0) curW += sp; return; }
    for (const wd of t.trim().split(/\s+/)) {
      const ww = LX.textWidth(wd, ff, LX.isBold(node), mono);
      if (curW > 0 && curW + ww > contentW + 0.5) newLine();
      curW += ww + LX.textWidth(" ", ff, false, mono);
      const L = lines[lines.length - 1];
      L.h = Math.max(L.h, LX.lineHeight(node));
      sawContent = true;
    }
  };
  const visit = (nodes, parent) => {
    for (const n of nodes) {
      if (n.nodeType === 3) { addText(n.data.replace(/\s+/g, " "), parent); continue; }
      const d = LX.disp(n);
      if (d === "inline") { visit(flowChildren(LX, n), n); continue; }
      const box = layoutElement(LX, n, 0, contentW, { shrink: true });
      const e = box.e;
      const bw = box.w + e.ml + e.mr;
      if (curW > 0 && curW + bw > contentW + 0.5) newLine();
      curW += bw;
      const L = lines[lines.length - 1];
      L.items.push({ n, box, e });
      L.h = Math.max(L.h, box.h + e.mt + e.mb, lh);
      sawContent = true;
    }
  };
  visit(run, container);
  if (!sawContent) return { h: 0, lines: [] };
  let total = 0;
  for (const L of lines) {
    if (!L.h) L.h = lh;
    L.top = total;
    total += L.h;
    for (const it of L.items) {
      const old = it.box.top;
      it.box.top = 0; // resolved later by placeInlineRun via absolute run top
      it.box.lineTop = L.top + it.e.mt;
      it.box.runRel = true;
    }
  }
  return { h: total, lines };
}
function inlineRunHeight(LX, container, run, contentW) { return inlineRunLayout(LX, container, run, contentW).h; }

module.exports.layoutElement = layoutElement;

// Collapse margins between blocks in normal flow. Each in-flow block-level box B carries:
//  mt/mb (its own margins), above (set of margins adjoining its top border from inside: its own mt,
//  and if the top collapses through, the first child's adjoining set), below (similar at the bottom).
// Two adjacent boxes A then B: distance between A's bottom border and B's top border =
//  value(A.below ∪ B.above).
function blockItem(LX, c, contentW) {
  return { kind: "block", el: c };
}

function layoutBlockFlow(LX, el, inner, contentW, e) {
  const kids = flowChildren(LX, el);
  const cs = LX.S.cs(el);
  const bfc = establishesBFC(LX, el);
  const collapsesTop = e.bt === 0 && e.pt === 0 && !bfc;
  const collapsesBottom = e.bb === 0 && e.pb === 0 && !bfc && !(cs.height && !/%$/.test(cs.height) && cs.height !== "auto");
  // Build sequence of items: blocks and inline runs
  const items = [];
  let run = [];
  for (const c of kids) {
    if (c.nodeType === 3 || isInlineLevel(LX, c)) { run.push(c); continue; }
    if (run.length) { items.push({ kind: "inline", run }); run = []; }
    if (LX.disp(c) === "contents") {
      // hoist children
      for (const k of flowChildren(LX, c)) items.push({ kind: "block", el: k });
      continue;
    }
    items.push({ kind: "block", el: c });
  }
  if (run.length) items.push({ kind: "inline", run });

  // Lay out items to get their heights and collapse sets, with provisional top 0 offset.
  const laid = [];
  for (const it of items) {
    if (it.kind === "inline") {
      const rl = inlineRunLayout(LX, el, it.run, contentW);
      const h = rl.h;
      it.rl = rl;
      if (h <= 0) continue;
      laid.push({ kind: "inline", h, above: ZERO(), below: ZERO(), run: it.run, rl });
      continue;
    }
    const c = it.el;
    const ce = LX.edges(c, contentW);
    const box = layoutElement(LX, c, 0, contentW);
    let above = addM(ZERO(), ce.mt);
    let below = addM(ZERO(), ce.mb);
    if (box.collapseTopThrough) above = mergeM(above, box.aboveInside || ZERO());
    if (box.collapseBottomThrough) below = mergeM(below, box.belowInside || ZERO());
    if (box.selfCollapsing) { above = mergeM(above, below); below = mergeM(above, ZERO()); }
    laid.push({ kind: "block", h: box.h, above, below, box, el: c });
  }

  // Position
  let y = inner.top; // current border-bottom of previous
  let prevBelow = null; // adjoining set below previous border; null = container top
  let containerAbove = ZERO();
  let first = true;
  for (const it of laid) {
    if (first) {
      if (collapsesTop) containerAbove = mergeM(addM(ZERO(), e.mt), it.above);
      else y += valM(it.above);
      first = false;
    } else {
      y += valM(mergeM(prevBelow, it.above));
    }
    if (it.kind === "block") { const b = LX.boxes.get(it.el); const old = b.top; b.top = y; shiftSubtree(LX, it.el, y - old); }
    else if (it.run) placeInlineRun(LX, it.rl, y);
    y += it.h;
    prevBelow = it.below;
  }
  let contentH = y - inner.top;
  let containerBelow = addM(ZERO(), e.mb);
  if (laid.length) {
    if (collapsesBottom) containerBelow = mergeM(containerBelow, prevBelow);
    else contentH += valM(prevBelow);
  }
  if (!laid.length && collapsesTop && collapsesBottom) {
    containerAbove = addM(ZERO(), e.mt); containerBelow = addM(ZERO(), e.mb);
  }
  const selfCollapsing = collapsesTop && collapsesBottom && contentH === 0 && laid.length === 0;
  return { h: contentH, collapseTopThrough: collapsesTop, collapseBottomThrough: collapsesBottom, aboveInside: containerAbove, belowInside: containerBelow, selfCollapsing: false, empty: laid.length === 0 };
}

// Place inline-level boxes of an inline run on their line.
function placeInlineRun(LX, rl, y) {
  if (!rl) return;
  for (const L of rl.lines) {
    for (const it of L.items) {
      const old = it.box.top;
      it.box.top = y + it.box.lineTop;
      shiftSubtree(LX, it.n, it.box.top - old);
    }
  }
}

function shiftSubtree(LX, el, dy) {
  if (!dy) return;
  for (const c of el.childNodes) {
    if (!isEl(c)) continue;
    const b = LX.boxes.get(c);
    if (b) b.top += dy;
    shiftSubtree(LX, c, dy);
  }
}

// ---------- flex ----------
function flexDir(LX, el) { const v = LX.S.cs(el)["flex-direction"] || "row"; return v; }
function layoutFlex(LX, el, inner, contentW) {
  const cs = LX.S.cs(el);
  const dir = flexDir(LX, el);
  const column = /^column/.test(dir);
  const wrap = /wrap/.test(cs["flex-wrap"] || "") && !/nowrap/.test(cs["flex-wrap"] || "");
  const kids = flowChildren(LX, el).filter((c) => c.nodeType === 1 || c.data.trim());
  const items = [];
  for (const c of kids) {
    if (c.nodeType === 3) { items.push({ text: c }); continue; }
    if (LX.disp(c) === "contents") { for (const k of flowChildren(LX, c)) if (k.nodeType === 1) items.push({ el: k }); continue; }
    items.push({ el: c });
  }
  if (!column) {
    // row: lines
    const gapC = gapOf(LX, el, contentW, "column");
    const gapR = gapOf(LX, el, contentW, "row");
    const lines = [[]];
    let lineW = 0;
    for (const it of items) {
      let w, h, e;
      if (it.text) { w = LX.textWidth(it.text.data.trim(), LX.S.fontSize(el), false); h = LX.lineHeight(el); e = { mt: 0, mb: 0, ml: 0, mr: 0 }; }
      else {
        e = LX.edges(it.el, contentW);
        const box = layoutElement(LX, it.el, 0, contentW, { shrink: true });
        w = box.w; h = box.h;
        const cap = contentW - e.ml - e.mr;
        if (w > cap) { // flex item maxes out at the container; re-lay out at that width
          const b2 = layoutElement(LX, it.el, 0, cap, { shrink: false });
          w = b2.w; h = b2.h;
        }
      }
      const outer = w + e.ml + e.mr;
      if (wrap && lines[lines.length - 1].length && lineW + gapC + outer > contentW + 0.5) { lines.push([]); lineW = 0; }
      lines[lines.length - 1].push({ it, w, h, e, outer });
      lineW += (lines[lines.length - 1].length > 1 ? gapC : 0) + outer;
    }
    let y = inner.top;
    lines.forEach((line, li) => {
      if (li) y += gapR;
      const lh = Math.max(0, ...line.map((x) => x.h + x.e.mt + x.e.mb));
      line.forEach((x) => {
        if (x.it.el) { const b = LX.boxes.get(x.it.el); const old = b.top; b.top = y + x.e.mt; shiftSubtree(LX, x.it.el, b.top - old); }
      });
      y += lh;
    });
    return y - inner.top;
  }
  // column
  const gapR = gapOf(LX, el, contentW, "row");
  let y = inner.top;
  let n = 0;
  for (const it of items) {
    if (n) y += gapR;
    n++;
    if (it.text) { y += LX.lineHeight(el); continue; }
    const e = LX.edges(it.el, contentW);
    // stretch: block width unless width set
    const box = layoutElement(LX, it.el, 0, contentW - e.ml - e.mr);
    const old = box.top;
    box.top = y + e.mt;
    shiftSubtree(LX, it.el, box.top - old);
    y = box.top + box.h + e.mb;
  }
  return y - inner.top;
}

function layoutGridGeneric(LX, el, inner, contentW) {
  // auto-fit grid: repeat(auto-fit, minmax(min(100%, Npx), 1fr)) -> as many equal columns as fit.
  const cs = LX.S.cs(el);
  const gtc = cs["grid-template-columns"] || "";
  const m = /repeat\(\s*auto-fit\s*,\s*minmax\(\s*(?:min\(\s*100%\s*,\s*)?([\d.]+px)/.exec(gtc);
  const kids = flowChildren(LX, el).filter((c) => c.nodeType === 1);
  if (!m || !kids.length) {
    const e = LX.edges(el, contentW);
    return layoutBlockFlow(LX, el, inner, contentW, e).h;
  }
  const minW = parseFloat(m[1]);
  const gapC = gapOf(LX, el, contentW, "column");
  const gapR = gapOf(LX, el, contentW, "row");
  const cols = Math.max(1, Math.floor((contentW + gapC) / (minW + gapC)));
  const colW = (contentW - gapC * (cols - 1)) / cols;
  let y = inner.top;
  for (let i = 0; i < kids.length; i += cols) {
    const row = kids.slice(i, i + cols);
    let rh = 0;
    const laid = [];
    for (const c of row) {
      const e = LX.edges(c, colW);
      const box = layoutElement(LX, c, 0, colW - e.ml - e.mr);
      laid.push({ c, box, e });
      rh = Math.max(rh, box.h + e.mt + e.mb);
    }
    for (const p of laid) {
      const old = p.box.top;
      p.box.top = y + p.e.mt;
      shiftSubtree(LX, p.c, p.box.top - old);
      // stretch rows to row height
      if (!LX.S.cs(p.c).height) p.box.h = rh - p.e.mt - p.e.mb;
    }
    y += rh + (i + cols < kids.length ? gapR : 0);
  }
  return y - inner.top;
}

// Header grid: named areas, e.g. "brand tools" / "nav nav" (phone) or "brand nav tools" (desktop).
// Items with a named grid-area go to that area's row; items without go to implicit rows below,
// all sharing one implicit row (grid-auto-flow row, auto-placement).
function parseAreas(v) {
  if (!v) return [];
  const rows = [];
  const re = /"([^"]*)"/g; let m;
  while ((m = re.exec(v))) rows.push(m[1].trim().split(/\s+/));
  return rows;
}
function layoutHeaderGrid(LX, el, inner, contentW) {
  const cs = LX.S.cs(el);
  const areas = parseAreas(cs["grid-template-areas"]);
  const rowGap = gapOf(LX, el, contentW, "row");
  const kids = flowChildren(LX, el).filter((c) => c.nodeType === 1);
  const named = new Map(); // area name -> row index
  areas.forEach((r, i) => r.forEach((a) => { if (a !== ".") named.set(a, i); }));
  const rows = areas.map(() => []);
  const implicit = [];
  for (const c of kids) {
    const ga = (LX.S.cs(c)["grid-area"] || "").trim();
    const name = ga.split("/")[0].trim();
    if (name && named.has(name)) rows[named.get(name)].push(c);
    else implicit.push(c);
  }
  if (implicit.length) rows.push(implicit);
  let y = inner.top;
  let first = true;
  for (const r of rows) {
    if (!r.length) continue;
    if (!first) y += rowGap;
    first = false;
    let rh = 0;
    const placed = [];
    for (const c of r) {
      const e = LX.edges(c, contentW);
      const box = layoutElement(LX, c, 0, contentW, { shrink: false });
      placed.push({ c, box, e });
      rh = Math.max(rh, box.h + e.mt + e.mb);
    }
    // align center within row (align-items: center on header)
    const ai = LX.S.cs(el)["align-items"] || "stretch";
    for (const p of placed) {
      const outer = p.box.h + p.e.mt + p.e.mb;
      const off = ai === "center" ? (rh - outer) / 2 : 0;
      const old = p.box.top;
      p.box.top = y + off + p.e.mt;
      shiftSubtree(LX, p.c, p.box.top - old);
    }
    y += rh;
  }
  return y - inner.top;
}

// Post pass: fixed elements (viewport-anchored) and sticky bottom rows (scroll 0).
// Fixed: top = vh - bottom offset - height when bottom is set, else the top offset.
// Sticky with bottom: visual top = min(flow top, vh - bottom offset - height), limited by its container.
function placePositioned(LX, doc, env) {
  const S = LX.S;
  const px = (el, prop) => { const v = S.cs(el)[prop]; if (v == null || v === "auto") return null; return len(v, S.ctx(el, null)); };
  const seen = new Set();
  for (const el of LX.oof) {
    if (seen.has(el)) continue;
    seen.add(el);
    if (LX.pos(el) !== "fixed") continue;
    let p = el.parentNode, hiddenAnc = false;
    while (p && p.nodeType === 1) { if (!LX.visible(p) && p !== doc.documentElement) hiddenAnc = true; p = p.parentNode; }
    if (!LX.visible(el) || hiddenAnc) continue;
    const par = el.parentNode && el.parentNode.nodeType === 1 ? el.parentNode : doc.body;
    const pb = LX.boxes.get(par);
    const cbw = pb ? pb.w : env.w;
    const box = layoutElement(LX, el, 0, cbw);
    const bottom = px(el, "bottom");
    const top = px(el, "top");
    const old = box.top;
    if (bottom != null) box.top = env.h - bottom - box.h;
    else if (top != null) box.top = top;
    else box.top = 0;
    box.fixed = true;
    shiftSubtree(LX, el, box.top - old);
  }
  // sticky
  for (const el of doc.querySelectorAll("*")) {
    if (LX.pos(el) !== "sticky") continue;
    const box = LX.boxes.get(el);
    if (!box) continue;
    const bottom = px(el, "bottom");
    if (bottom == null) continue;
    const stick = env.h - bottom - box.h;
    if (box.top > stick) {
      const old = box.top;
      box.flowTop = old;
      box.top = stick;
      box.stuck = true;
      shiftSubtree(LX, el, box.top - old);
    }
  }
}
module.exports.placePositioned = placePositioned;

return module.exports; })();

// ======================= action-reach rows =======================
const TOL = 8;
const VPS = { phone: { w: 390, h: 844 }, desktop: { w: 1280, h: 800 } };
// Known-red baseline: rows that fail today on main and are pinned as failing.
// Queue: phone Yes/Stop/Kill sit at ~906, under the ~774 fold (stacked desk picker + sticky Refresh).
// Faces (Dig 1b): the face box sits after .queue-controls, so the face rows must PASS: Yes/Stop/Kill
// above and outside the face, at the same offset in the card as on plain cards.
const KNOWN_RED = [
  "Q phone Yes, 3 cards", "Q phone Stop, 3 cards", "Q phone Kill, 3 cards", "Q phone Yes, 12 cards"
];
const TODO_ROWS = ["Q phone #drop-go", "Q desktop #drop-go", "History phone search", "History desktop search"];
// Pinned positions for TODO rows (oracle values on main). A TODO row that comes into reach is a flip.
// Probe note (c): the History pins are the node model's own tops (1102.4 phone, 798.8 desktop), so the
// +/-8 tolerance is centred on what the check measures. Chrome shows 1109.2 / 804.6, within 8 of these.
// The old pins were the Chrome values (1109 / 805), which left only about 1.2px before a false alarm.
const TODO_PIN = { "Q desktop #drop-go": 1720, "History phone search": 1102.4, "History desktop search": 798.8 };

// Pinned Yes tops for the known-red Queue phone rows (Chrome oracle on main 7facca94). A known-red
// row that stays failing but moves by more than TOL is reported as a problem (RED-MOVED).
const RED_PIN = { "Q phone Yes, 3 cards": 906, "Q phone Stop, 3 cards": 906, "Q phone Kill, 3 cards": 906, "Q phone Yes, 12 cards": 906 };
// Pinned face rows (Dig 1b, face after .queue-controls): Yes top, and the face box top..bottom.
// Checked on every face row, passing or failing, so a face that grows or moves is reported.
const FACE_PIN = {
  "Face card with iframe, phone": [906.1, 958.1, 1420.6],
  "Face card without iframe, phone": [2287.8, 2339.8, 2380.3],
  "Face card with iframe, desktop": [504.2, 556.2, 966.7],
  "Face card without iframe, desktop": [1769.9, 1821.9, 1862.4]
};
// Faces are lazy: at scroll 0 only the first card's frame is mounted; after scrolling down the
// third card's frame mounts too. Pin which face cards carry an iframe at scroll 0 and at the bottom.
const FACE_IFRAMES_TOP = [true, false];
const FACE_IFRAMES_BOTTOM = [true, true];
// Drop-anything row position when it is hidden (the "Drop anything" link in #queue-desk-rail),
// phone, 3 cards: Chrome oracle 2227.
const DROP_GO_HIDDEN_PIN = { "Q phone #drop-go": 2227 };

let foldMissing = [];
const layoutCache = new Map();
async function layoutOf(pg, vn, scen) {
  const key = pg + "|" + vn + "|" + scen;
  const scrolled = /-scrolled$/.test(scen);
  if (scrolled) scen = scen.replace(/-scrolled$/, "");
  if (layoutCache.has(key)) return layoutCache.get(key);
  const env = Object.assign({ scheme: "light", motion: "no-preference" }, VPS[vn]);
  const r = await R.renderPage(pg, { vp: env, scen });
  const lay = async () => {
    const sheet = CSS.collectSheets(r.doc, R.readSrc);
    const LX = L.makeLayout(sheet, env);
    L.layoutElement(LX, r.doc.body, 0, env.w);
    L.placePositioned(LX, r.doc, env);
    return LX;
  };
  let LX = await lay();
  if (scrolled) {
    // After scrolling to the bottom every observed face is near the viewport.
    const pend2 = R.pendingIO ? R.pendingIO() : [];
    const had2 = r.doc.querySelectorAll("iframe").length;
    for (const [cb, t2] of pend2.splice(0)) { if (typeof cb === "function") { try { cb([{ target: t2, isIntersecting: true, intersectionRatio: 1 }]); } catch (e) {} } }
    await new Promise((res) => setTimeout(res, 30));
    if (r.doc.querySelectorAll("iframe").length !== had2) LX = await lay();
  }
  const pend = R.pendingIO ? R.pendingIO() : [];
  if (pend.length && !scrolled) {
    const had = r.doc.querySelectorAll("iframe").length;
    for (const [cb, t] of pend.splice(0)) {
      if (typeof cb !== "function") continue;
      const b = LX.boxes.get(t);
      const near = !!b && b.top < env.h + 600 && b.top + b.h > -600;
      try { cb([{ target: t, isIntersecting: near, intersectionRatio: near ? 1 : 0 }]); } catch (e) {}
    }
    await new Promise((res) => setTimeout(res, 30));
    if (r.doc.querySelectorAll("iframe").length !== had) LX = await lay();
  }
  const out = { r, LX, env };
  layoutCache.set(key, out);
  return out;
}
function boxOf(LX, el) { return el ? LX.boxes.get(el) : null; }
function shown(LX, el) {
  if (!el) return false;
  let p = el;
  while (p && p.nodeType === 1) { if (!LX.visible(p)) return false; p = p.parentNode; }
  const b = LX.boxes.get(el);
  return !!b && b.h > 0;
}
// Visible top of an element as painted at scroll 0 (sticky/fixed already placed), and whether it is
// inside the work area above the fixed bottom tab bar and not covered by a sticky bottom row.
function measure(LX, env, el, stickySel) {
  if (!shown(LX, el)) return null;
  const b = LX.boxes.get(el);
  const nav = env.w < 860 ? env.h - 70 : env.h;
  let limit = nav;
  if (stickySel) {
    const s = el.ownerDocument.querySelector(stickySel);
    const sb = s && shown(LX, s) ? LX.boxes.get(s) : null;
    if (sb && sb.top < limit && sb.top > env.h / 2) limit = sb.top;
  }
  // An action that is itself a tab in the fixed bottom tab bar (e.g. #nav-drop) is reachable.
  if (env.w < 860 && el.closest && el.closest("#desk-nav")) limit = env.h;
  const inFirst = b.top >= 0 && b.top + b.h <= limit + 0.5;
  return { top: b.top, bottom: b.top + b.h, limit, inFirst };
}
function firstVisible(LX, root, sel) {
  return root.querySelectorAll(sel).find((e) => shown(LX, e)) || null;
}
function fmt(m) { return m ? "top " + m.top.toFixed(1) + (m.inFirst ? " in first screen" : " not in first screen (limit " + m.limit.toFixed(0) + ")") : "not visible"; }

async function tapsFor(which) {
  const env = { w: 390, h: 844 };
  const r = await R.renderPage("desk", { vp: env, scen: "cards3" });
  const doc = r.doc;
  const click = (el) => el.dispatchEvent(r.win.Event("click", { bubbles: true }));
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((res) => setTimeout(res, 5)); };
  const before = r.apiCalls.length;
  const posts = () => r.apiCalls.slice(before).filter((c) => /^POST \/api\/jobs/.test(c)).length;
  const btn = doc.querySelector("[data-queue-" + which + "]");
  if (!btn) return { taps: -1, why: "no " + which + " button" };
  click(btn);
  await settle();
  if (posts() > 0) return { taps: 1 };
  const confirm = doc.querySelector("[data-queue-stop-confirm]");
  if (!confirm) return { taps: 1, why: "no post and no confirm sheet after first tap" , noSheet: true };
  click(confirm);
  await settle();
  if (posts() > 0) return { taps: 2 };
  return { taps: 3, why: "no post after confirm" };
}

async function runRows() {
  const rows = [];
  foldMissing = [];
  const add = (name, status, detail) => rows.push({ name, status, detail });
  const src = (f) => { try { return R.readSrc(f); } catch (e) { return ""; } };
  const ql = src("queue-login.js");
  const pc = src("phone-clear.css");

  // source rows
  const bc = ql.match(/function buildControls[\s\S]*?function buildState/);
  add("control order", bc && /q-yes[\s\S]*q-stop[\s\S]*q-kill/.test(bc[0]) ? "PASS" : "FAIL", "Yes then Stop then Kill in buildControls");
  add("taps-before-job", /queueState\(j\) === STATE_RUNNING \? null : buildControls\(j\);[\s\S]*if \(taps\) card\.appendChild\(taps\);[\s\S]*var job = buildJob/.test(ql) ? "PASS" : "FAIL", "Needs-you taps are appended before the job block");
  add("running-row", /queueState\(j\) === STATE_RUNNING \? null : buildControls/.test(ql) ? "PASS" : "FAIL", "Running card hides the taps row");
  add("stop-sheet", /function queueStopAsk/.test(ql) && /Stop\?/.test(ql) && /queueStopConfirm/.test(ql) ? "PASS" : "FAIL", "Stop/Kill go through the Stop? sheet");

  // rendered Queue, 3 cards
  const faceBefore = (LX, doc) => {
    const bad = [];
    for (const card of doc.querySelectorAll("#queue-all-cards article[data-queue-card]")) {
      const ctl = card.querySelector(".queue-controls");
      if (!ctl) continue;
      const kids = [...card.children];
      const ci = kids.indexOf(ctl.closest(".queue-job") && card.contains(ctl.closest(".queue-job")) ? ctl.closest(".queue-job") : ctl);
      for (let i = 0; i < ci; i++) {
        const k = kids[i];
        if ((k.hasAttribute && k.hasAttribute("data-queue-face")) || k.localName === "iframe" || (k.querySelector && k.querySelector("iframe,[data-queue-face]"))) bad.push(card.getAttribute("data-queue-card"));
      }
    }
    return bad;
  };
  const d3p = await layoutOf("desk", "phone", "cards3");
  const d3d = await layoutOf("desk", "desktop", "cards3");
  const plainBad = faceBefore(d3p.LX, d3p.r.doc).concat(faceBefore(d3d.LX, d3d.r.doc));
  add("face-above-taps", plainBad.length ? "FAIL" : "PASS", plainBad.length ? "face/iframe before .queue-controls on " + plainBad.join(",") : "plain cards: no face or iframe before .queue-controls");
  add("proxy-picker-column", /@media \(max-width:640px\)\{[^}]*#queue-desk-picker \.queue-picker-row,#queue-desk-buttons\{flex-direction:column/.test(ql) ? "PASS" : "FAIL", "phone picker is a column under 640px");
  add("proxy-sticky-refresh", /body\.has-desk-nav \.desk-actions-sticky,[\s\S]*?position:\s*sticky;[\s\S]*?bottom:\s*calc\(82px/.test(pc) ? "PASS" : "FAIL", "Refresh row sticky above the tab bar on phone");

  const gate = (name, m, expectIn) => {
    if (!m) { add(name, expectIn ? "FAIL" : "PASS", "not visible"); return; }
    add(name, m.inFirst === expectIn ? "PASS" : "FAIL", fmt(m));
    rows[rows.length - 1].top = m.top;
  };
  const p12 = await layoutOf("desk", "phone", "cards12");
  const pe = await layoutOf("desk", "phone", "empty");
  const q = (L, sel) => measure(L.LX, L.env, firstVisible(L.LX, L.r.doc, sel), "#desk-actions");
  // Probe note (a): a known-red fold row whose button is missing or not shown must be reported,
  // not left as an expected FAIL (RED_PIN is skipped when there is no top).
  // foldMissing is reset at the start of runRows
  const needButton = (name, L, sel) => {
    const el = firstVisible(L.LX, L.r.doc, sel);
    if (!el) foldMissing.push(name + ": " + sel + (L.r.doc.querySelector(sel) ? " is not shown" : " is missing"));
  };
  needButton("Q phone Yes, 3 cards", d3p, "[data-queue-yes]");
  needButton("Q phone Stop, 3 cards", d3p, "[data-queue-stop]");
  needButton("Q phone Kill, 3 cards", d3p, "[data-queue-kill]");
  needButton("Q phone Yes, 12 cards", p12, "[data-queue-yes]");
  gate("Q phone Yes, 3 cards", q(d3p, "[data-queue-yes]"), true);
  gate("Q phone Stop, 3 cards", q(d3p, "[data-queue-stop]"), true);
  gate("Q phone Kill, 3 cards", q(d3p, "[data-queue-kill]"), true);
  gate("Q phone Yes, 12 cards", q(p12, "[data-queue-yes]"), true);
  gate("Q desktop Yes, 3 cards", q(d3d, "[data-queue-yes]"), true);
  gate("Q desktop header Drop", measure(d3d.LX, d3d.env, d3d.r.doc.querySelector("#head-drop")), true);
  gate("Q phone bottom Drop (empty)", measure(pe.LX, pe.env, pe.r.doc.querySelector("#nav-drop")), true);

  // same spot across card types: within each needs-you card, Yes/Stop/Kill share one row, and the
  // row sits the same distance below the card top on every plain needs-you card.
  const sameSpot = [];
  for (const L of [d3p, d3d, p12]) {
    const offs = [];
    for (const card of L.r.doc.querySelectorAll("#queue-all-cards article[data-queue-card]")) {
      const yes = card.querySelector("[data-queue-yes]");
      if (!yes || !shown(L.LX, yes)) continue;
      const cb = boxOf(L.LX, card), yb = boxOf(L.LX, yes);
      const st = card.querySelector("[data-queue-stop]"), kl = card.querySelector("[data-queue-kill]");
      // A missing or hidden Stop/Kill is reported, not crashed on (Probe note d).
      if (!st || !shown(L.LX, st) || !boxOf(L.LX, st)) sameSpot.push("Stop missing or not shown");
      if (!kl || !shown(L.LX, kl) || !boxOf(L.LX, kl)) sameSpot.push("Kill missing or not shown");
      const same = (!st || !boxOf(L.LX, st) || Math.abs(boxOf(L.LX, st).top - yb.top) <= 1) && (!kl || !boxOf(L.LX, kl) || Math.abs(boxOf(L.LX, kl).top - yb.top) <= 1);
      if (!same) sameSpot.push("Yes/Stop/Kill not on one row");
      offs.push(yb.top - cb.top);
    }
    if (offs.length && Math.max(...offs) - Math.min(...offs) > TOL) sameSpot.push("offsets " + offs.map((x) => x.toFixed(0)).join("/"));
  }
  add("same-spot across card types", sameSpot.length ? "FAIL" : "PASS", sameSpot.length ? sameSpot.join("; ") : "Yes/Stop/Kill on one row, same offset in each plain needs-you card");

  // TODO rows
  const todo = (name, m, expectIn, LX, el) => {
    if (!m) {
      const hb = el && LX ? boxOf(LX, el) : null;
      const pin = DROP_GO_HIDDEN_PIN[name];
      if (pin != null && hb && Math.abs(hb.top - pin) > TOL) { add(name, "TODO-MOVED", "not visible, box top " + hb.top.toFixed(1) + " pinned " + pin); return; }
      add(name, "TODO", "not visible" + (hb && pin != null ? " (box top " + hb.top.toFixed(1) + ")" : "")); return;
    }
    if (m.inFirst) { add(name, "TODO-FLIP", fmt(m) + " now in reach"); return; }
    const pin = TODO_PIN[name];
    if (pin != null && Math.abs(m.top - pin) > TOL) { add(name, "TODO-MOVED", fmt(m) + " pinned " + pin); return; }
    add(name, "TODO", fmt(m));
  };
  // Probe note (b): DROP_GO_HIDDEN_PIN could never fire, because a display:none #drop-go has no box.
  // Instead: #drop-go must exist, stay hidden at 390 wide, and stay out of reach.
  {
    const name = "Q phone #drop-go";
    const el = d3p.r.doc.querySelector("#drop-go");
    const m = measure(d3p.LX, d3p.env, el, "#desk-actions");
    if (!el) add(name, "TODO-MOVED", "#drop-go is missing");
    else if (m && m.inFirst) add(name, "TODO-FLIP", fmt(m) + " now in reach");
    else if (m) add(name, "TODO-MOVED", fmt(m) + " is shown at 390 wide (pinned hidden)");
    else add(name, "TODO", "hidden at 390 wide and out of reach");
  }
  todo("Q desktop #drop-go", measure(d3d.LX, d3d.env, d3d.r.doc.querySelector("#drop-go")), true);

  const cp = await layoutOf("create", "phone", "cards3");
  const cd = await layoutOf("create", "desktop", "cards3");
  gate("Create phone Draft it", measure(cp.LX, cp.env, cp.r.doc.querySelector("#cs-draft")), true);
  gate("Create desktop Draft it", measure(cd.LX, cd.env, cd.r.doc.querySelector("#cs-draft")), true);
  const dp = await layoutOf("drop", "phone", "cards3");
  gate("Drop phone Next · Tell", measure(dp.LX, dp.env, dp.r.doc.querySelector("#drop-step-next")), true);
  const hp = await layoutOf("history", "phone", "cards3");
  const hd = await layoutOf("history", "desktop", "cards3");
  todo("History phone search", measure(hp.LX, hp.env, hp.r.doc.querySelector("#q")), true);
  todo("History desktop search", measure(hd.LX, hd.env, hd.r.doc.querySelector("#q")), true);

  // taps
  const ty = await tapsFor("yes"), ts = await tapsFor("stop"), tk = await tapsFor("kill");
  add("yes-taps", ty.taps === 1 ? "PASS" : "FAIL", "Yes posts on tap " + ty.taps + (ty.why ? " (" + ty.why + ")" : ""));
  add("stop-taps", ts.taps === 2 ? "PASS" : "FAIL", "Stop posts on tap " + ts.taps + (ts.why ? " (" + ts.why + ")" : ""));
  add("kill-taps", tk.taps === 2 ? "PASS" : "FAIL", "Kill posts on tap " + tk.taps + (tk.why ? " (" + tk.why + ")" : ""));

  // face cards
  for (const vn of ["phone", "desktop"]) {
    const F = await layoutOf("desk", vn, "face");
    const P = vn === "phone" ? d3p : d3d;
    const plainYes = firstVisible(P.LX, P.r.doc, "[data-queue-yes]");
    const plainCard = plainYes && plainYes.closest("article[data-queue-card]");
    const plainOff = plainYes && plainCard ? boxOf(P.LX, plainYes).top - boxOf(P.LX, plainCard).top : null;
    for (const [label, wantIframe] of [["with iframe", true], ["without iframe", false]]) {
      const name = "Face card " + label + ", " + vn;
      let found = null;
      for (const card of F.r.doc.querySelectorAll("#queue-all-cards article[data-queue-card]")) {
        const face = [...card.children].find((k) => k.hasAttribute && k.hasAttribute("data-queue-face"));
        if (!face) continue;
        const hasIf = !!face.querySelector("iframe");
        if (hasIf === wantIframe) { found = { card, face }; break; }
      }
      if (!found) { add(name, "FAIL", "no face card " + label + " rendered"); continue; }
      const yes = found.card.querySelector("[data-queue-yes]");
      const yb = boxOf(F.LX, yes), fb = boxOf(F.LX, found.face), cb = boxOf(F.LX, found.card);
      const kids = [...found.card.children];
      const ctlEl = yes && yes.closest(".queue-controls");
      const ctlTop = ctlEl && found.card.contains(ctlEl) ? ctlEl : ctlEl && ctlEl.closest(".queue-job");
      const ci = ctlTop ? kids.indexOf(ctlTop) : -1;
      // Anything face-like before .queue-controls counts: the face box, or a bare iframe/face put above it.
      let faceAbove = !!(yes && ci >= 0 && kids.indexOf(found.face) < ci);
      for (let i = 0; ci >= 0 && i < ci; i++) {
        const k = kids[i];
        if ((k.hasAttribute && k.hasAttribute("data-queue-face")) || k.localName === "iframe" || (k.querySelector && k.querySelector("iframe,[data-queue-face]"))) faceAbove = true;
      }
      const cb0 = boxOf(F.LX, ctlTop);
      const ctlBottom = cb0 ? cb0.top + cb0.h : null;
      // The face starts below the controls row (not beside or over it).
      const faceBelowCtl = fb && ctlBottom != null && fb.top >= ctlBottom - 0.5;
      const off = yb && cb ? yb.top - cb.top : null;
      const same = off != null && plainOff != null && Math.abs(off - plainOff) <= TOL;
      const aboveOutside = yb && fb && yb.top + yb.h <= fb.top + 0.5 && !!faceBelowCtl;
      const ok = !faceAbove && same && aboveOutside;
      var faceRec = { yes: yb ? yb.top : null, top: fb ? fb.top : null, bottom: fb ? fb.top + fb.h : null };
      add(name, ok ? "PASS" : "FAIL", "Yes " + (yb ? yb.top.toFixed(1) : "-") + ", face " + (fb ? fb.top.toFixed(1) + ".." + (fb.top + fb.h).toFixed(1) : "-") + ", offset in card " + (off != null ? off.toFixed(1) : "-") + " vs plain " + (plainOff != null ? plainOff.toFixed(1) : "-") + (faceAbove ? ", face is above .queue-controls" : "") + (faceBelowCtl ? "" : ", face does not start below .queue-controls"));
      rows[rows.length - 1].face = faceRec;
    }
  }
  return rows;
}
function faceIframes(LX, doc) {
  const out = [];
  for (const card of doc.querySelectorAll("#queue-all-cards article[data-queue-card]")) {
    const face = [...card.children].find((k) => k.hasAttribute && k.hasAttribute("data-queue-face"));
    if (face) out.push(!!face.querySelector("iframe"));
  }
  return out;
}

function verdict(rows) {
  const problems = [];
  const red = rows.filter((r) => r.status === "FAIL").map((r) => r.name).sort();
  const known = KNOWN_RED.slice().sort();
  for (const n of known) if (!red.includes(n)) problems.push("known-red row is no longer failing: " + n);
  for (const m of foldMissing) problems.push("known-red row button missing: " + m);
  for (const r of rows) {
    const fp = FACE_PIN[r.name];
    if (fp && r.face) {
      const got = [r.face.yes, r.face.top, r.face.bottom];
      if (got.some((v, i) => v == null || Math.abs(v - fp[i]) > TOL)) problems.push("face row moved: " + r.name + " Yes/face " + got.map((v) => v == null ? "-" : v.toFixed(1)).join("/") + " pinned " + fp.join("/"));
    }
  }
  for (const r of rows) {
    if (r.status !== "FAIL") continue;
    if (RED_PIN[r.name] != null && r.top != null && Math.abs(r.top - RED_PIN[r.name]) > TOL) problems.push("known-red row moved: " + r.name + " top " + r.top.toFixed(1) + " pinned " + RED_PIN[r.name]);
  }
  for (const n of red) if (!known.includes(n)) problems.push("new failing row: " + n);
  for (const r of rows) {
    if (TODO_ROWS.includes(r.name)) { if (r.status !== "TODO") problems.push("TODO row changed: " + r.name + " -> " + r.status + " (" + r.detail + ")"); }
    else if (r.status !== "PASS" && r.status !== "FAIL") problems.push("row not PASS/FAIL: " + r.name + " -> " + r.status);
  }
  for (const n of TODO_ROWS) if (!rows.some((r) => r.name === n)) problems.push("TODO row missing: " + n);
  return problems;
}
function printRows(rows, title) {
  console.log(title);
  for (const r of rows) console.log("  " + r.status.padEnd(10) + " " + r.name + ": " + r.detail);
  const c = (s) => rows.filter((r) => r.status === s).length;
  console.log("PASS " + c("PASS") + "  FAIL " + c("FAIL") + "  TODO " + rows.filter((r) => /^TODO/.test(r.status)).length);
}

// ======================= mutants =======================
// Each mutant changes the page sources in memory (R.OVERRIDES) or the rendered DOM, and must make
// the check FAIL. Nothing is written to disk.
const MUTANTS = [
  { name: "move an action down", apply: () => { styleMutant("#queue-all-cards .queue-controls{margin-top:400px!important}"); } },
  { name: "add a tap", apply: () => { jsMutant("queue-login.js", "if (yesBtn) { queueYes(yesBtn); return; }", "if (yesBtn) { queueStopAsk(yesBtn, \"data-queue-yes\"); return; }"); } },
  { name: "drop the Stop/Kill confirm", apply: () => { jsMutant("queue-login.js", "if (stopBtn) { queueStopAsk(stopBtn, \"data-queue-stop\"); return; }", "if (stopBtn) { queueYes(stopBtn); return; }"); jsMutant("queue-login.js", "if (killBtn) { queueStopAsk(killBtn, \"data-queue-kill\"); return; }", "if (killBtn) { queueYes(killBtn); return; }"); } },
  { name: "face/iframe above .queue-controls", apply: () => { global.__AR_DOM_MUTANT = (doc) => { for (const ctl of doc.querySelectorAll("#queue-all-cards article[data-queue-card] .queue-controls")) { const card = ctl.closest("article[data-queue-card]"); const f = doc.createElement("iframe"); f.className = "queue-face-frame"; f.style.height = "320px"; card.insertBefore(f, ctl.closest(".queue-job") || ctl); } }; } },
  { name: "control order swap", apply: () => { global.__AR_DOM_MUTANT = (doc) => { for (const ctl of doc.querySelectorAll(".queue-controls")) { const y = ctl.querySelector("[data-queue-yes]"); if (y) ctl.appendChild(y); } }; jsMutant("queue-login.js", `    if (c.yes) row.appendChild(controlButton("go q-yes", "data-queue-yes", id, desk, "Yes"));\n    if (c.stop) row.appendChild(controlButton("kill q-stop", "data-queue-stop", id, desk, "Stop"));\n    if (c.kill) row.appendChild(controlButton("kill q-kill", "data-queue-kill", id, desk, "Kill"));`, `    if (c.kill) row.appendChild(controlButton("kill q-kill", "data-queue-kill", id, desk, "Kill"));\n    if (c.stop) row.appendChild(controlButton("kill q-stop", "data-queue-stop", id, desk, "Stop"));\n    if (c.yes) row.appendChild(controlButton("go q-yes", "data-queue-yes", id, desk, "Yes"));`); } },
  { name: "known-red row going green", apply: () => { styleMutant("@media (max-width:640px){#queue-desk-picker,#queue-named{display:none!important}}"); } },
  { name: "phone Yes/Stop/Kill buttons removed", apply: () => { styleMutant("#queue-all-cards .queue-controls{display:none!important}"); } },
  { name: "phone Kill button removed", apply: () => { styleMutant("#queue-all-cards .queue-controls [data-queue-kill]{display:none!important}"); } },
  { name: "hidden phone #drop-go shown", apply: () => { const css = srcOf("ui-fix-rest.css"); const a = "body.has-desk-nav #drop-go {\n    display: none !important;\n  }"; if (!css.includes(a)) throw new Error("drop-go hide rule missing"); R.OVERRIDES["ui-fix-rest.css"] = css.replace(a, "body.has-desk-nav #drop-go {\n    display: inline-block !important;\n  }"); } },
  { name: "phone #drop-go removed", apply: () => { global.__AR_DOM_MUTANT = (doc) => { for (const el of doc.querySelectorAll("#drop-go")) el.remove(); } } },
  { name: "History search moved down 12px", apply: () => { styleMutant("history-stub-none{}"); R.OVERRIDES["history.html"] = srcOf("history.html").replace("</head>", "<style>#q{margin-top:12px!important}</style></head>"); } },
  { name: "face card Yes/Stop/Kill moved further down", apply: () => { styleMutant("#queue-all-cards .queue-face{padding-bottom:200px!important}"); } }
];
function srcOf(rel) { return R.OVERRIDES[rel] != null ? R.OVERRIDES[rel] : R.readSrc(rel); }
function jsMutant(rel, a, b) {
  const s = srcOf(rel);
  if (!s.includes(a)) throw new Error("mutant anchor missing in " + rel + ": " + a);
  R.OVERRIDES[rel] = s.replace(a, b);
}
function styleMutant(css) {
  const s = srcOf("desk.html");
  if (!s.includes("</head>")) throw new Error("no </head> in desk.html");
  R.OVERRIDES["desk.html"] = s.replace("</head>", "<style>" + css + "</style></head>");
}

// ======================= main =======================
async function main() {
  const t0 = Date.now();
  const mutants = process.argv.includes("--mutants");
  const rows = await runRows();
  printRows(rows, "Action-reach check (node only, no browser)");
  const problems = verdict(rows);
  console.log("known-red list (" + KNOWN_RED.length + "): " + KNOWN_RED.join("; "));
  console.log("TODO list (" + TODO_ROWS.length + "): " + TODO_ROWS.join("; "));
  if (!mutants) {
    if (problems.length) { problems.forEach((p) => console.log("  PROBLEM  " + p)); console.log("VERDICT: FAIL (" + ((Date.now() - t0) / 1000).toFixed(1) + "s)"); process.exit(1); }
    console.log("VERDICT: PASS, failing rows match the known-red list and TODO rows stay TODO (" + ((Date.now() - t0) / 1000).toFixed(1) + "s)");
    process.exit(0);
  }
  let bad = 0;
  if (problems.length) { console.log("baseline is not clean; mutants not meaningful"); bad++; }
  for (const mu of MUTANTS) {
    for (const k of Object.keys(R.OVERRIDES)) delete R.OVERRIDES[k];
    global.__AR_DOM_MUTANT = null;
    layoutCache.clear();
    if (R.pendingIO) R.pendingIO().splice(0);
    let res, probs, err = null;
    try {
      mu.apply();
      res = await runRows();
      probs = verdict(res);
    } catch (e) { err = e; probs = ["mutant run threw: " + e.message]; }
    const caught = probs.length > 0;
    if (!caught) bad++;
    console.log((caught ? "  MUTANT CAUGHT  " : "  MUTANT MISSED  ") + mu.name + (caught ? " -> " + probs.join(" | ") : ""));
    if (process.env.AF_MUTANT_ROWS && res) printRows(res, "rows under mutant: " + mu.name);
  }
  console.log(bad ? "MUTANTS: FAIL" : "MUTANTS: PASS, all " + MUTANTS.length + " mutants caught (" + ((Date.now() - t0) / 1000).toFixed(1) + "s)");
  process.exit(bad ? 1 : 0);
}
main().catch((e) => { console.error("check crashed: " + (e && e.stack || e)); process.exit(1); });
