// PixxelSpool intro: an animated tour of the principle, shown as a card in the setup wizard.
// Pure SVG with a tiny cancellable tween engine, no library. Texts go through L() like the rest of the app.
// mountIntro(host) builds the player into host and returns a function that stops it.
function mountIntro(host, opts = {}) {

const NS = "http://www.w3.org/2000/svg", PB = "PLA Basic ", S12 = "S-1-2", S31 = "S-3-1";   // kept outside L() so they are not taken as texts
// what PixxelSpool runs on (pi, mac, windows, haapp, docker …): texts and pictures talk about that one only
const KIND = () => (typeof hostKind === "function" ? hostKind() : "") || "";
host.classList.add("ps-intro");
host.innerHTML = `<nav class="pi-bars" aria-label="${esc(L("Chapters"))}"></nav>
  <div class="pi-stage"><i class="pi-aura" aria-hidden="true"></i><svg viewBox="0 0 400 260" role="img" aria-label="${esc(L("Animated tour of PixxelSpool"))}"></svg>
    <div class="pi-end" hidden><span class="pi-check"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.5l4 4 8-9"/></svg></span><b>${esc(L("That's it!"))}</b></div></div>
  <p class="pi-cap" aria-live="polite"></p>
  <div class="pi-ctl">
    <button type="button" data-c="replay" title="${esc(L("Start over"))}" aria-label="${esc(L("Start over"))}"><svg viewBox="0 0 24 24"><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4v4.5H9"/></svg></button>
    <button type="button" data-c="prev" title="${esc(L("One step back"))}" aria-label="${esc(L("One step back"))}"><svg viewBox="0 0 24 24"><path d="M14.5 6l-6 6 6 6"/></svg></button>
    <button type="button" data-c="pause" class="big" title="${esc(L("Pause"))}" aria-label="${esc(L("Pause"))}" aria-pressed="false"><svg viewBox="0 0 24 24"><path class="ico-pause" d="M9 6.5v11M15 6.5v11"/><path class="ico-play" d="M8.5 6.2v11.6L18 12z"/><path class="ico-again" d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4v4.5H9"/></svg></button>
    <button type="button" data-c="next" title="${esc(L("One step forward"))}" aria-label="${esc(L("One step forward"))}"><svg viewBox="0 0 24 24"><path d="M9.5 6l6 6-6 6"/></svg></button>
    <button type="button" data-c="slow" class="txt" title="${esc(L("Double speed"))}" aria-label="${esc(L("Double speed"))}" aria-pressed="false">2×</button>
  </div>`;
const root = host.querySelector("svg"), $c = (c) => host.querySelector(`[data-c="${c}"]`);
const CALM = document.documentElement.classList.contains("calm");
let sv = root;
const el = (tag, attrs = {}, parent = sv) => {
  const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); parent.append(e);
  if (tag === "rect" && (attrs.class === "pi-glass" || attrs.class === "pi-cab")) {   // glass: a sheen from above and a lit edge
    const { x = 0, y = 0, width, height, rx = 0 } = attrs, geo = { x, y, width, height, rx };
    const s = document.createElementNS(NS, "rect"); for (const k in geo) s.setAttribute(k, geo[k]);
    s.setAttribute("fill", "url(#pi-gSheen)"); s.setAttribute("stroke", "url(#pi-gEdge)"); s.setAttribute("stroke-width", ".9"); s.setAttribute("pointer-events", "none");
    parent.append(s);
  }
  return e;
};
const txt = (s, attrs, parent) => { const t = el("text", attrs, parent); t.textContent = s; return t; };

// ---------------------------------------------------------------- animation core (cancellable)
const STOP = Symbol("stop");
const BASE = 1.8;        // normal speed: a bit over half the original pace (three quarters was still too fast)
let gen = 0, SLOW = BASE, PAUSED = false, pausedAt = 0, lost = 0;
let FF = 0, stepNo = 0;                                 // fast-forward until caption number FF
const frame1 = () => new Promise((r) => requestAnimationFrame(r));
const now = () => (PAUSED ? pausedAt : performance.now()) - lost;
const E = {
  io: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  out: (t) => 1 - Math.pow(1 - t, 3),
  spring: (t) => 1 - Math.cos(t * Math.PI * 2.2) * Math.exp(-5.5 * t),
  lin: (t) => t,
};
function tween(o, to, dur, { e = E.io, delay = 0, arc = 0, set = null } = {}) {
  const my = gen; dur *= SLOW; delay *= SLOW; if (CALM) { dur = 1; delay = 0; }
  if (FF) { for (const p in to) o[p] = to[p]; (set || o.draw)(o); return Promise.resolve(); }
  return new Promise((res, rej) => {
    const from = {}; for (const k in to) from[k] = o[k];
    const t0 = now() + delay;
    const step = () => {
      if (my !== gen) return rej(STOP);
      const t = Math.min(1, Math.max(0, (now() - t0) / dur)), k = e(t);
      for (const p in to) o[p] = from[p] + (to[p] - from[p]) * k;
      if (arc) o.y -= arc * 4 * t * (1 - t);
      (set || o.draw)(o);
      if (t < 1) requestAnimationFrame(step); else res();
    };
    requestAnimationFrame(step);
  });
}
const wait = (ms) => {
  if (FF) return Promise.resolve();
  const my = gen, end = now() + (CALM ? Math.min(ms, 1200) : ms * SLOW);
  return new Promise((res, rej) => { const tick = () => (my !== gen ? rej(STOP) : now() >= end ? res() : requestAnimationFrame(tick)); tick(); });
};
const go = (p) => p.catch(() => {});                  // fire and forget
const val = (v, set) => ({ v, draw: set });            // animated number with a setter
const fade = (node, to, dur = 400, delay = 0) => { const o = val(+(node.getAttribute("opacity") ?? 1), (q) => node.setAttribute("opacity", q.v)); return tween(o, { v: to }, dur, { delay }); };

// ---------------------------------------------------------------- shared look
const SP = [
  { c: "#e5483e", n: L("Red"), no: "10200", l: "PLA Basic" }, { c: "#2f6fdb", n: L("Blue"), no: "10601", l: "PLA Basic" },
  { c: "#f4c430", n: L("Yellow"), no: "10400", l: "PLA Basic" }, { c: "#3fae5a", n: L("Green"), no: "10501", l: "PLA Basic" },
  { c: "#f3f3ef", n: L("Jade White"), no: "10100", l: "PLA Basic" }, { c: "#222225", n: L("Black"), no: "11101", l: "PLA Matte" },
  { c: "#ff7a1a", n: L("Orange"), no: "10300", l: "PLA Basic" }, { c: "#8b4fd8", n: L("Purple"), no: "10700", l: "PLA Basic" },
  { c: "#18a7b5", n: L("Cyan"), no: "10603", l: "PETG HF" }, { c: "#f06292", n: L("Pink"), no: "10203", l: "PLA Basic" },
  { c: "#8fd3b6", n: L("Mint"), no: "Sunlu", l: "PLA+" },
];
const lum = (hex) => { const n = parseInt(hex.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; };
// mix a colour towards white (k > 0) or black (k < 0)
const tint = (hex, k) => { const n = parseInt(hex.slice(1), 16), to = k > 0 ? 255 : 0, a = Math.abs(k);
  return "#" + [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v + (to - v) * a).toString(16).padStart(2, "0")).join(""); };
let D = null;                                            // the <defs> of the current picture
const stops = (g, list) => list.forEach(([o, c, a = 1]) => el("stop", { offset: o, "stop-color": c, "stop-opacity": a }, g));
// per colour: a lit gradient for tiles (top left lighter) and a round one for the front of a spool
function shade(c, kind) {
  const id = `pi-${kind}${c.slice(1)}`;
  if (!D.querySelector("#" + id)) {
    if (kind === "t") stops(el("linearGradient", { id, x1: "0", y1: "0", x2: ".55", y2: "1" }, D), [["0", tint(c, .2)], [".55", c], ["1", tint(c, -.16)]]);
    else stops(el("radialGradient", { id, cx: "36%", cy: "30%", r: "78%" }, D), [["0", tint(c, .3)], [".5", c], ["1", tint(c, -.3)]]);
  }
  return `url(#${id})`;
}
function defs() {
  const d = D = el("defs");
  // cylinder shading for a lying spool
  stops(el("linearGradient", { id: "pi-gSide", x1: "0", x2: "0", y1: "0", y2: "1" }, d), [["0", "#fff", ".34"], [".35", "#fff", ".06"], [".7", "#000", ".05"], ["1", "#000", ".32"]]);
  stops(el("linearGradient", { id: "pi-gFlange", x1: "0", x2: ".7", y1: "0", y2: "1" }, d), [["0", "#62626a"], [".5", "#2c2c31"], ["1", "#141417"]]);
  stops(el("radialGradient", { id: "pi-gHub", cx: "40%", cy: "35%", r: "70%" }, d), [["0", "#55555c"], ["1", "#19191c"]]);
  // glass: a soft sheen from above and an edge that is lit at the top
  stops(el("linearGradient", { id: "pi-gSheen", x1: "0", x2: "0", y1: "0", y2: "1" }, d), [["0", "#fff", ".16"], [".42", "#fff", ".03"], ["1", "#fff", "0"]]);
  stops(el("linearGradient", { id: "pi-gEdge", x1: "0", x2: "0", y1: "0", y2: "1" }, d), [["0", "#fff", ".55"], [".3", "#fff", ".12"], ["1", "#fff", ".05"]]);
  stops(el("linearGradient", { id: "pi-gTile", x1: "0", x2: "0", y1: "0", y2: "1" }, d), [["0", "#fff", ".32"], [".38", "#fff", ".04"], ["1", "#fff", "0"]]);
  stops(el("linearGradient", { id: "pi-gPad", x1: "0", x2: "0", y1: "0", y2: "1" }, d), [["0", "#4a4a52"], ["1", "#151518"]]);
  const sh = el("filter", { id: "pi-fShadow", x: "-40%", y: "-40%", width: "180%", height: "190%" }, d);
  el("feDropShadow", { dx: "0", dy: "2.2", stdDeviation: "2.2", "flood-color": "#000", "flood-opacity": ".28" }, sh);
  const sh2 = el("filter", { id: "pi-fCard", x: "-20%", y: "-20%", width: "140%", height: "150%" }, d);
  el("feDropShadow", { dx: "0", dy: "6", stdDeviation: "8", "flood-color": "#000", "flood-opacity": ".16" }, sh2);
  const bl = el("filter", { id: "pi-fBlur", x: "-60%", y: "-60%", width: "220%", height: "220%" }, d);
  el("feGaussianBlur", { stdDeviation: "4" }, bl);
}
// a spool: upright front view and lying side view, crossfaded by "flat"
function spool(i, x, y, { flat = 0, rot = 0, s = 1, parent = sv } = {}) {
  const c = SP[i].c, g = el("g", { filter: "url(#pi-fShadow)" }, parent);
  const up = el("g", {}, g);
  el("circle", { r: 18, fill: "url(#pi-gFlange)" }, up);
  el("circle", { r: 17.6, fill: "none", stroke: "#fff", "stroke-opacity": ".2", "stroke-width": ".7" }, up);
  el("circle", { r: 15.6, fill: shade(c, "r") }, up);
  [14.6, 13.5, 12.4, 11.3, 10.2, 9.1].forEach((r, k) => el("circle", { r, fill: "none", stroke: k % 2 ? "#fff" : "#000", "stroke-opacity": k % 2 ? ".07" : ".08", "stroke-width": ".55" }, up));
  el("path", { d: "M-12.2 -7.4A14.2 14.2 0 0 1 4.6 -13.4", fill: "none", stroke: "#fff", "stroke-opacity": ".55", "stroke-width": "1.6", "stroke-linecap": "round" }, up);
  el("circle", { r: 7.6, fill: "url(#pi-gHub)" }, up);
  el("circle", { r: 7.3, fill: "none", stroke: "#fff", "stroke-opacity": ".16", "stroke-width": ".6" }, up);
  [0, 60, 120].forEach((a) => el("rect", { x: -0.7, y: -7.2, width: 1.4, height: 14.4, rx: .7, fill: "#6a6a72", transform: `rotate(${a})` }, up));
  el("circle", { r: 3.1, class: "pi-hole" }, up);
  const side = el("g", {}, g);
  el("rect", { x: -17.5, y: -4.2, width: 35, height: 8.4, fill: c }, side);
  el("rect", { x: -17.5, y: -4.2, width: 35, height: 8.4, fill: "url(#pi-gSide)" }, side);
  [-12, -6, 0, 6, 12].forEach((lx) => el("line", { x1: lx, x2: lx, y1: -4.2, y2: 4.2, stroke: "#000", "stroke-opacity": ".07", "stroke-width": ".5" }, side));
  el("rect", { x: -20, y: -6.2, width: 40, height: 2.4, rx: 1.2, fill: "url(#pi-gFlange)" }, side);
  el("rect", { x: -20, y: 3.8, width: 40, height: 2.4, rx: 1.2, fill: "url(#pi-gFlange)" }, side);
  el("rect", { x: -19.4, y: -6.1, width: 38.8, height: .7, rx: .35, fill: "#fff", "fill-opacity": ".28" }, side);
  const o = { g, up, side, x, y, flat, rot, s, o: 1, i };
  o.draw = (q) => {
    q.g.setAttribute("transform", `translate(${q.x} ${q.y}) rotate(${q.rot}) scale(${q.s})`);
    q.g.setAttribute("opacity", q.o);
    q.up.setAttribute("opacity", Math.max(0, 1 - q.flat * 1.7));
    q.up.setAttribute("transform", `scale(1 ${1 - 0.72 * q.flat})`);
    q.side.setAttribute("opacity", Math.max(0, q.flat * 1.7 - 0.7));
    q.side.setAttribute("transform", `scale(1 ${0.35 + 0.65 * q.flat})`);
  };
  o.draw(o);
  return o;
}
const DISC = 12.4;   // height of a lying spool
const UP = 18.6;     // center height of an upright spool standing on a shelf
// a tile exactly like the storage grid in PixxelSpool: spool color, slot, Bambu number, line, color name
function tile(i, x, y, w, h, slot, { parent = sv, badge = "" } = {}) {
  const g = el("g", { transform: `translate(${x} ${y})` }, parent);
  if (i == null) {
    el("rect", { class: "pi-empty", x: .5, y: .5, width: w - 1, height: h - 1, rx: 8 }, g);
    txt(slot, { x: 5, y: 9, "font-size": 5.6, class: "pi-t-quiet" }, g);
    return { g, x, y, w, h };
  }
  const sp = SP[i], dark = lum(sp.c) > 0.62, ink = dark ? "#111" : "#fff";
  const bg = el("rect", { x: 0, y: 0, width: w, height: h, rx: 8, fill: shade(sp.c, "t"), filter: "url(#pi-fShadow)" }, g);
  el("rect", { x: 0, y: 0, width: w, height: h, rx: 8, fill: "url(#pi-gTile)", stroke: "url(#pi-gEdge)", "stroke-width": ".8" }, g);
  const t = el("g", { fill: ink }, g);
  txt(slot, { x: 5, y: 9, "font-size": 5.4, opacity: .7 }, t);
  txt(sp.no, { x: 5, y: 17.5, "font-size": 7.2, "font-weight": 700 }, t);
  txt(sp.l, { x: 5, y: h - 12, "font-size": 4.8, "font-weight": 700, opacity: .75 }, t);
  txt(sp.n, { x: 5, y: h - 5, "font-size": 6.2 }, t);
  el("circle", { cx: w - 6, cy: 6.5, r: 1.9, fill: ink, opacity: .35 }, g);
  return { g, x, y, w, h, bg, t };
}
// NFC reader pad with the PixxelSpool light
function reader(x, y, parent = sv) {
  const g = el("g", { transform: `translate(${x} ${y})` }, parent);
  el("rect", { x: -28, y: -6, width: 56, height: 9, rx: 4.5, fill: "url(#pi-gPad)", filter: "url(#pi-fShadow)" }, g);
  el("rect", { x: -27, y: -5.6, width: 54, height: 8.2, rx: 4.1, fill: "url(#pi-gSheen)", stroke: "url(#pi-gEdge)", "stroke-width": ".6" }, g);
  const led = el("g", { opacity: .5 }, g);
  el("rect", { x: -11, y: -7.2, width: 22, height: 4, rx: 2, fill: "var(--pi-accent)", filter: "url(#pi-fBlur)" }, led);
  el("rect", { x: -8, y: -6, width: 16, height: 1.6, rx: .8, fill: "var(--pi-accent)" }, led);
  return { g, x, y, led };
}
// it runs beside other steps: when the chapter is left before it ends, its stop must not count as an unhandled error
function scanPulse(rd, k = 1) { const p = scanRun(rd, k); p.catch(() => {}); return p; }
async function scanRun(rd, k = 1) {
  const rings = [0, 1, 2].map(() => el("circle", { class: "pi-ring", cx: rd.x, cy: rd.y - 18, r: 8, opacity: 0 }));
  go(fade(rd.led, 1, 120 * k));
  const ps = rings.map((r, j) => { const o = val(8, (q) => { r.setAttribute("r", q.v); r.setAttribute("opacity", Math.max(0, 1 - (q.v - 8) / 26)); }); return tween(o, { v: 34 }, 640 * k, { delay: j * 110 * k, e: E.out }); });
  const ck = el("g", { opacity: 0, transform: `translate(${rd.x + 34} ${rd.y - 30})` });
  el("circle", { r: 8, fill: "var(--pi-good)" }, ck);
  el("path", { d: "M-3.6 .4l2.4 2.4L3.8 -2.8", fill: "none", stroke: "#fff", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round" }, ck);
  const cs = val(0, (q) => { ck.setAttribute("opacity", Math.min(1, q.v)); ck.setAttribute("transform", `translate(${rd.x + 34} ${rd.y - 30}) scale(${q.v})`); });
  go(tween(cs, { v: 1 }, 380 * k, { delay: 150 * k, e: E.spring }));
  await Promise.all(ps);
  go(fade(rd.led, .5, 300)); go(fade(ck, 0, 250 * k));
  rings.forEach((r) => r.remove());
}
async function glowAt(x, y, w, h, k = 1) {
  const g = el("g", { opacity: 0 });
  el("rect", { class: "pi-glow", x: x - 2, y: y - 2, width: w + 4, height: h + 4, rx: 10, filter: "url(#pi-fBlur)", opacity: .7 }, g);
  el("rect", { class: "pi-glow", x, y, width: w, height: h, rx: 8, opacity: .35 }, g);
  el("rect", { x: x + .5, y: y + .5, width: w - 1, height: h - 1, rx: 7.5, fill: "none", stroke: "var(--pi-accent)", "stroke-width": 1.2 }, g);
  await fade(g, 1, 240 * k);
  return g;
}
const label = (s, x, y, attrs = {}, parent = sv) => txt(s, { x, y, "font-size": 7, class: "pi-t-quiet", "text-anchor": "middle", ...attrs }, parent);

// ---------------------------------------------------------------- captions and chapters
const cap = host.querySelector(".pi-cap");
// keep the caption as tall as the longest one at this width, so the controls below never jump
const CAPS = [...new Set([...String(mountIntro).matchAll(/say\((?:\{[^}]*\}|[^;]*?)\)/gs)]
  .flatMap((m) => [...m[0].matchAll(/L\("((?:[^"\\]|\\.)*)"\)/g)].map((x) => JSON.parse(`"${x[1]}"`))))];
let capW = 0;
function capFit() {
  const w = cap.clientWidth; if (!w || w === capW) return; capW = w;
  const p = document.createElement("p"); p.className = "pi-cap";
  p.style.cssText = `position:absolute;visibility:hidden;left:-9999px;width:${w}px;min-height:0;transition:none`;
  host.append(p);
  let h = 0; for (const k of CAPS) { p.innerHTML = L(k); h = Math.max(h, p.offsetHeight); }
  p.remove(); cap.style.minHeight = h ? h + "px" : "";
  stageFit();
}
// in the setup assistant the step never scrolls: the picture gets smaller when the space is short (keeps its proportions)
const box = host.closest("#wizbody");
function stageFit() {
  if (!box) return;
  const bs = getComputedStyle(box), avail = box.clientHeight - parseFloat(bs.paddingTop) - parseFloat(bs.paddingBottom);
  const kids = [...host.children], gap = parseFloat(getComputedStyle(host).rowGap) || 0;
  const others = kids.filter((k) => !k.classList.contains("pi-stage")).reduce((a, k) => a + k.offsetHeight, 0) + gap * (kids.length - 1);
  const st = host.querySelector(".pi-stage"), pad = st.offsetHeight - root.getBoundingClientRect().height;   // the stage's own frame
  const h = Math.max(120, Math.floor(avail - others - pad - 2));
  const w = Math.min(430, Math.floor(h * 400 / 260));
  if (root.style.maxWidth !== w + "px") root.style.maxWidth = w + "px";
}
const capRO = typeof ResizeObserver === "function" ? new ResizeObserver(() => { capFit(); stageFit(); }) : null;
capRO?.observe(cap); if (box) capRO?.observe(box); requestAnimationFrame(capFit);
async function say(html) {
  capFit(); stepNo++; progress();
  if (FF && stepNo >= FF) { FF = 0; cap.innerHTML = html; return; }
  if (FF) { cap.innerHTML = html; return; }
  cap.classList.add("out"); await wait(240); cap.innerHTML = html; cap.classList.remove("out");
  // long captions: time to read before the picture moves on (the order caption started too fast)
  const words = cap.textContent.trim().split(/\s+/).length;
  if (words > 10) await wait((words - 10) * 160);
}
function fresh() {
  root.textContent = ""; sv = root; defs();
  sv = el("g");                       // world group (can slide)
  return sv;
}

// 1 ------------------------------------------------------------ sorting in
const CAB = { x: 196, y: 16, w: 190, h: 218 }, COLS = [221, 266, 311, 356], SHELF = [92, 160, 228];
const CABA = { ...CAB, x: CAB.x - 410 };            // the second cabinet, out of view after the swipe
const TW = 41, TH = 60;
const slotName = (r, c) => `S-${r + 1}-${c + 1}`;
// the five spools that get sorted in, and where they go: as PixxelSpool does it, by line and in color order
// (PLA Basic white, red, yellow on top, PLA Matte below, PETG at the bottom)
const SORT = [4, 0, 2, 5, 8];
const TARGET = [[0, 0], [0, 1], [0, 2], [1, 0], [2, 0]];
function cabinet(C, parent = sv) {
  const g = el("g", {}, parent);
  el("rect", { class: "pi-cab", x: C.x, y: C.y, width: C.w, height: C.h, rx: 12, filter: "url(#pi-fCard)" }, g);
  SHELF.forEach((y) => el("line", { class: "pi-shelf", x1: C.x + 6, x2: C.x + C.w - 6, y1: y + 1.2, y2: y + 1.2 }, g));
  return g;
}
async function chSort() {
  fresh();
  // camera: start zoomed out on both cabinets, then swipe onto one
  const cam = { s: 0.633, tx: 145.5, ty: 50.9 };
  cam.draw = (q) => sv.setAttribute("transform", `translate(${q.tx} ${q.ty}) scale(${q.s})`);
  cam.draw(cam);
  const cabA = cabinet(CABA), cab = cabinet(CAB);
  const floor = el("line", { class: "pi-lineS", x1: -14, x2: 186, y1: 228.8, y2: 228.8, "stroke-width": 1.2, "stroke-linecap": "round" });
  const MESSY = [
    [-180, 228 - DISC / 2, 1, 0], [-100, 160 - UP, 0, -8],
    [236, 92 - DISC / 2, 1, 0], [238, 92 - DISC * 1.5, 1, -3], [346, 228 - UP, 0, 12],
  ];
  // many more spools, all over the place; they stay behind in the other cabinet
  const aside = el("g");
  const EXA = [[-182, 92 - UP, 0, -6, 5], [-140, 92 - DISC / 2, 1, 0, 6], [-139, 92 - DISC * 1.5, 1, 3, 9], [-98, 92 - UP, 0, 10, 8], [-56, 92 - DISC / 2, 1, 0, 7],
    [-182, 160 - UP, 0, -4, 3], [-140, 160 - DISC / 2, 1, 0, 2], [-141, 160 - DISC * 1.5, 1, -3, 4], [-54, 160 - UP, 0, 8, 6],
    [-138, 228 - UP, 0, -10, 9], [-98, 228 - DISC / 2, 1, 0, 5], [-97, 228 - DISC * 1.5, 1, 2, 1], [-56, 228 - UP, 0, 6, 0]];
  EXA.forEach(([x, y, f, r, i]) => spool(i, x, y, { flat: f, rot: r, parent: aside }));
  const EXB = [[300, 92 - UP, 0, 9, 7], [348, 92 - UP, 0, -6, 8], [236, 160 - UP, 0, -4, 6], [302, 160 - DISC / 2, 1, 0, 9], [270, 228 - DISC / 2, 1, 0, 5]];
  const DEST = [[-140, 92 - DISC * 2.5, 1, -2], [-56, 92 - DISC * 1.5, 1, 2], [-56, 92 - DISC * 2.5, 1, -1], [-140, 160 - DISC * 2.5, 1, 2], [-98, 228 - DISC * 2.5, 1, -2]];
  const exb = EXB.map(([x, y, f, r, i]) => spool(i, x, y, { flat: f, rot: r, parent: aside }));
  const sps = MESSY.map(([x, y, f, r], i) => spool(SORT[i], x, y, { flat: f, rot: r }));
  await say(L("Lots of spools, all over the place. <b>Can you still keep track?</b>"));
  await wait(1000);
  await Promise.all(sps.map((s, k) => tween(s, { rot: s.rot + (k % 2 ? 4 : -4) }, 240, { delay: k * 40 }).then(() => tween(s, { rot: MESSY[k][3] }, 300, { e: E.spring }))));
  await wait(700);
  await say(L("This is where <b>PixxelSpool</b> comes in."));
  const order = [1, 4, 0, 3, 2];
  go(Promise.all(exb.map((e, k) => tween(e, { x: DEST[k][0], y: DEST[k][1], flat: DEST[k][2], rot: DEST[k][3] }, 900, { delay: 200 + k * 140, arc: 50 }))));
  await Promise.all(order.map((idx, k) => { const s = sps[idx]; sv.append(s.g); return tween(s, { x: 52 + (k % 2 ? 1.2 : -1.2), y: 228 - DISC / 2 - k * DISC, rot: 0, flat: 1 }, 720, { delay: k * 150, arc: 40 }); }));
  await wait(500);
  // swipe onto one cabinet
  go(fade(cabA, 0, 900)); go(fade(aside, 0, 900));
  await tween(cam, { s: 1, tx: 0, ty: 0 }, 1400, { e: E.io });
  const rd = reader(128, 229);
  rd.g.setAttribute("opacity", 0);
  // the reader is explained before it is used (it fades in with this line)
  go(fade(rd.g, 1, 400));
  await say(L("To identify the spools, PixxelSpool uses an <b>NFC reader</b>."));
  await wait(2200);
  await say(L("Hold a spool to it: <b>PixxelSpool recognizes it and shows you its place.</b>"));
  for (let k = order.length - 1; k >= 0; k--) {
    const idx = order[k], s = sps[idx], [r, c] = TARGET[idx], f = k >= order.length - 2 ? 1 : 0.38;   // from the third spool on it goes faster
    sv.append(s.g);
    await tween(s, { x: rd.x, y: rd.y - 6 - DISC / 2 - .5 }, 480 * f, { arc: 16 });
    const pulse = scanPulse(rd, f);
    await wait(260 * f);
    const g = await glowAt(COLS[c] - TW / 2, SHELF[r] - TH, TW, TH - 2, f);
    await pulse;
    await tween(s, { x: COLS[c], y: SHELF[r] - UP, flat: 0 }, 640 * f, { arc: 30 });
    go(fade(g, 0, 300).then(() => g.remove()));
    await tween(s, { s: 1.06 }, 110, { e: E.out }); await tween(s, { s: 1 }, 220, { e: E.spring });
    if (f === 1) await wait(160);
  }
  await wait(600);
  await say(L("This is your storage in PixxelSpool: <b>clear and always up to date.</b>"));
  // the spool dissolves, the real tile appears in its place
  const tiles = [];
  [0, 1, 2].forEach((r) => COLS.forEach((x, c) => {
    const i = TARGET.findIndex(([tr, tc]) => tr === r && tc === c);
    const t = tile(i < 0 ? null : SORT[i], x - TW / 2, SHELF[r] - TH, TW, TH - 2, slotName(r, c));
    t.g.setAttribute("opacity", 0); tiles.push({ t, i, r, c });
  }));
  await Promise.all(sps.map((s, k) => tween(s, { s: 0.5, o: 0 }, 520, { delay: k * 60, e: E.io })));
  await Promise.all(tiles.map(({ t }, k) => {
    const o = val(0, (q) => { t.g.setAttribute("opacity", q.v); t.g.setAttribute("transform", `translate(${t.x + TW / 2 * (1 - (0.85 + 0.15 * q.v))} ${t.y + TH / 2 * (1 - (0.85 + 0.15 * q.v))}) scale(${0.85 + 0.15 * q.v})`); });
    return tween(o, { v: 1 }, 520, { delay: k * 35, e: E.spring });
  }));
  go(fade(cab, 0, 600)); go(fade(rd.g, 0, 400)); go(fade(floor, 0, 400));
  const w = val(0, (q) => sv.setAttribute("transform", `translate(${q.v} 0)`));
  await tween(w, { v: 200 - (CAB.x + CAB.w / 2) }, 900, { delay: 200 });
  await wait(2600);
}

// 2 ------------------------------------------------------------ AMS
async function chAms() {
  fresh();
  const tiles = {};
  [0, 1, 2].forEach((r) => COLS.forEach((x, c) => {
    const i = TARGET.findIndex(([tr, tc]) => tr === r && tc === c);
    tiles[`${r}${c}`] = tile(i < 0 ? null : SORT[i], x - TW / 2, SHELF[r] - TH, TW, TH - 2, slotName(r, c));
  }));
  // AMS unit
  const ams = el("g", { transform: "translate(18 40)" });
  el("rect", { x: 0, y: 0, width: 156, height: 72, rx: 12, fill: "var(--pi-dev)", filter: "url(#pi-fCard)" }, ams);
  el("rect", { x: 6, y: 6, width: 144, height: 48, rx: 8, fill: "var(--pi-dev2)" }, ams);
  txt("AMS", { x: 12, y: 66, "font-size": 6.5, "font-weight": 700, fill: "#9a9aa0", "letter-spacing": ".08em" }, ams);
  const AMSX = [18 + 24, 18 + 60, 18 + 96, 18 + 132], AMSY = 40 + 30;
  [0, 1, 2].forEach((k) => spool([1, 7, 9][k], AMSX[[0, 2, 3][k]], AMSY, { parent: sv, flat: 1, rot: 90 }));
  await say(L("When a spool goes into the AMS, PixxelSpool checks it out automatically: <b>its slot stays reserved for it.</b>"));
  await wait(700);
  // the red spool (S-1-2) leaves its tile and goes into AMS slot 2
  const t = tiles["01"], s = spool(0, t.x + TW / 2, t.y + TH / 2 - 2, { s: .5 });
  s.o = 0; s.draw(s);
  await tween(s, { s: 1, o: 1 }, 380, { e: E.spring });
  go(fade(t.g, 0, 300));
  const empty = tile(null, t.x, t.y, TW, TH - 2, S12); empty.g.setAttribute("opacity", 0);
  const badge = el("g", { opacity: 0, transform: `translate(${t.x + 5} ${t.y + 22})` });
  el("rect", { width: 31, height: 11, rx: 5.5, fill: "var(--pi-accent)" }, badge);
  txt(L("in the AMS"), { x: 15.5, y: 7.6, "font-size": 5.6, "font-weight": 600, fill: "#fff", "text-anchor": "middle" }, badge);
  // reserved: the slot keeps a dashed outline in the spool's color
  el("rect", { x: -3, y: -20, width: TW - 4, height: TH - 6, rx: 7, fill: "none", stroke: SP[0].c, "stroke-width": 1.4, "stroke-dasharray": "3 2.4" }, badge);
  go(fade(empty.g, 1, 300));
  await tween(s, { x: AMSX[1], y: AMSY, flat: 1, rot: 90 }, 900, { arc: 50 });
  await fade(badge, 1, 300);
  await wait(1600);
  // no scan needed: PixxelSpool sees the spool leave the AMS and lights up its slot
  await say(L("Out of the AMS again? <b>PixxelSpool notices and shows you its slot right away.</b>"));
  await wait(500);
  await tween(s, { x: AMSX[1], y: AMSY + 40, rot: 0 }, 500, { e: E.spring });
  const g = await glowAt(t.x, t.y, TW, TH - 2);
  go(fade(badge, 0, 200));
  await tween(s, { x: t.x + TW / 2, y: t.y + TH / 2 - 2, flat: 0 }, 750, { arc: 30 });
  go(fade(g, 0, 300)); go(fade(empty.g, 0, 200));
  await tween(s, { s: .5, o: 0 }, 380);
  t.g.setAttribute("opacity", 1);
  const o = val(0, (q) => t.g.setAttribute("transform", `translate(${t.x + TW / 2 * (1 - (0.85 + 0.15 * q.v))} ${t.y + TH / 2 * (1 - (0.85 + 0.15 * q.v))}) scale(${0.85 + 0.15 * q.v})`));
  await tween(o, { v: 1 }, 520, { e: E.spring });
  await wait(1400);
  // the option: the slot is free right away, the spool gets a free slot when it comes back
  await say(L("If you like, the slot is <b>free right away</b>: another spool can use it. When the spool comes out of the AMS, PixxelSpool suggests a free slot for it."));
  const sw = el("g", { opacity: 0, transform: "translate(18 126)" });
  el("rect", { class: "pi-glass", width: 156, height: 26, rx: 9 }, sw);
  txt(L("Spools in the AMS give their slot free"), { x: 9, y: 15.6, "font-size": 5.6, "font-weight": 600, class: "pi-t-ink" }, sw);
  const track = el("rect", { x: 126, y: 7, width: 22, height: 12, rx: 6, fill: "var(--pi-fill)" }, sw);
  const knob = el("circle", { cx: 132, cy: 13, r: 4.6, fill: "#fff", filter: "url(#pi-fShadow)" }, sw);
  await fade(sw, 1, 300);
  track.setAttribute("fill", "var(--pi-good)");
  await tween(val(132, (q) => knob.setAttribute("cx", q.v)), { v: 142 }, 300, { e: E.spring });
  await wait(300);
  const pop = (tl) => tween(val(0, (q) => { tl.g.setAttribute("opacity", Math.min(1, q.v)); tl.g.setAttribute("transform", `translate(${tl.x + TW / 2 * (1 - q.v)} ${tl.y + TH / 2 * (1 - q.v)}) scale(${q.v})`); }), { v: 1 }, 520, { e: E.spring });
  const s2 = spool(0, t.x + TW / 2, t.y + TH / 2 - 2, { s: .5 });
  s2.o = 0; s2.draw(s2);
  await tween(s2, { s: 1, o: 1 }, 380, { e: E.spring });
  go(fade(t.g, 0, 300));
  const free = tile(null, t.x, t.y, TW, TH - 2, S12); free.g.setAttribute("opacity", 0); go(fade(free.g, 1, 300));
  await tween(s2, { x: AMSX[1], y: AMSY, flat: 1, rot: 90 }, 900, { arc: 50 });
  await wait(300);
  // another spool takes the free slot
  const other = spool(6, 200, 290);
  await tween(other, { x: t.x + TW / 2, y: t.y + TH / 2 - 2 }, 900, { arc: 40 });
  const ot = tile(6, t.x, t.y, TW, TH - 2, S12); ot.g.setAttribute("opacity", 0);
  go(tween(other, { s: .5, o: 0 }, 380)); go(fade(free.g, 0, 200));
  await pop(ot);
  await wait(700);
  // out of the AMS: PixxelSpool suggests a free slot
  const f = tiles["03"];
  await tween(s2, { x: AMSX[1], y: AMSY + 40, rot: 0 }, 500, { e: E.spring });
  const g2 = await glowAt(f.x, f.y, TW, TH - 2);
  await tween(s2, { x: f.x + TW / 2, y: f.y + TH / 2 - 2, flat: 0 }, 750, { arc: 30 });
  go(fade(g2, 0, 300)); go(fade(f.g, 0, 200));
  await tween(s2, { s: .5, o: 0 }, 380);
  const rt = tile(0, f.x, f.y, TW, TH - 2, slotName(0, 3)); rt.g.setAttribute("opacity", 0);
  await pop(rt);
  await wait(2200);
}

// 3 ------------------------------------------------------------ set up storage, reserve
// the cabinet of the same workshop as in the storage film: count levels and slots, then the reserve and the second spool
async function chSetup() {
  const R = shop(); R.open = openCard(R, "cab", 0); R.open.set([]);
  await say(L("You set up your storage yourself: <b>levels and slots per level.</b>"));
  await hop(R.gcab); R.focus("cab"); await R.to("cab", 1100); await fade(R.P, 1, 350);
  const marks = [];
  R.open.on(0);
  for (let r = 0; r < 4; r++) { marks.push(count(String(r + 1), 8, WS.cab.boards[r] - 20, .9)); R.open.set(Array(r + 1).fill(0)); await wait(300); }
  await wait(400); R.open.on(1);
  for (let k = 0; k < 6; k++) { marks.push(count(String(k + 1), WS.cab.px(k), WS.cab.boards[0] - 28, .8)); R.open.set(Array(4).fill(k + 1)); await wait(190); }
  await wait(1300);
  // levels with their own number of slots; a single slot becomes a dry box
  await say(L("Every level can have <b>its own number of slots</b>, and a single slot can become a <b>dry box</b>."));
  marks.forEach((g) => go(fade(g, 0, 300)));
  await hop(R.toolbox); for (const n of [5, 4, 3]) { R.open.set([6, 6, 6, n]); await wait(260); }
  await wait(600); R.open.on(-1);
  const dx = WS.cab.px(5), dy = WS.cab.boards[2] - 9.2, dry = el("g", { opacity: 0 }, R.gcab);
  el("rect", { x: dx - 10.4, y: dy - 12.4, width: 20.8, height: 21.6, rx: 3.4, fill: "#4c8dff", "fill-opacity": .2, stroke: "#4c8dff", "stroke-width": 1.4 }, dry); el("rect", { x: dx - 11.6, y: dy - 14.6, width: 23.2, height: 4, rx: 1.7, fill: "#4c8dff" }, dry);
  go(popIn(dry, dx, dy, 480)); const c = R.open.pic.querySelector('[data-s="25"]'); c?.setAttribute("stroke", "#4c8dff"); c?.setAttribute("stroke-width", 1.6); c?.removeAttribute("stroke-dasharray"); c?.setAttribute("fill", "#4c8dff"); c?.setAttribute("fill-opacity", .45);
  await wait(2000);
  await say(L("Spools without a fixed slot go in <b>the reserve</b>, for example a crate: stock, whatever no longer fits, or the second spool of a color."));
  await fade(R.open.g, 0, 280); R.tiles.cab = listTile(R, "cab"); R.addY = 73; R.tiles.add = listTile(R, "add");
  for (const k of ["cab", "add"]) { R.tiles[k].g.setAttribute("opacity", 0); go(fade(R.tiles[k].g, 1, 350)); }
  R.focus(null); await R.to("room", 1000); const st = await spareIn(R);
  await say(L("When a spool runs empty, <b>PixxelSpool suggests the spare from the reserve.</b>"));
  await spareOut(R, st);
  await say(L("Rather keep them together? Switch on <b>“Several spools of one color”</b> for a storage, and the second one gets the slot next to the first."));
  await sameColor(R);
}

// 5 ------------------------------------------------------------ colors (the catalog), shopping list
const CH_C = ["#ffffff", "#f3f3ef", "#e5483e", "#ff7a1a", "#f4c430", "#3fae5a", "#18a7b5", "#2f6fdb", "#8b4fd8", "#f06292", "#9a9aa0", "#222225", "#7a4b2a", "#c7e86a", "#0e5c99"];
const CH_OWN = [2, 6, 7, 11];
async function chColors() {
  fresh();
  const cg = el("g", { transform: "translate(70 36)" });
  el("rect", { class: "pi-glass", width: 260, height: 180, rx: 16, filter: "url(#pi-fCard)" }, cg);
  txt(`${L("Colors")} · PLA Basic`, { x: 16, y: 22, "font-size": 8.5, "font-weight": 700, class: "pi-t-ink" }, cg);
  // the shopping list in the corner, with its counter
  const sl = el("g", { transform: "translate(168 10)" }, cg);
  el("rect", { class: "pi-fillbg", width: 80, height: 18, rx: 9 }, sl);
  txt(L("Shopping list"), { x: 9, y: 12, "font-size": 6.2, "font-weight": 600, class: "pi-t-ink" }, sl);
  el("circle", { cx: 70, cy: 9, r: 6, fill: "var(--pi-accent)" }, sl);
  const cnt = txt("2", { x: 70, y: 11.4, "font-size": 6.4, "font-weight": 700, fill: "#fff", "text-anchor": "middle" }, sl);
  const chips = CH_C.map((c, k) => {
    const x = 36 + (k % 5) * 47, y = 62 + Math.floor(k / 5) * 46;
    el("circle", { cx: x, cy: y, r: 14, fill: c, stroke: "#000", "stroke-opacity": ".12", "stroke-width": ".6" }, cg);
    return { x: 70 + x, y: 36 + y, own: CH_OWN.includes(k) };
  });
  const dots = chips.filter((ch) => ch.own).map((ch) => el("circle", { cx: ch.x + 10, cy: ch.y - 10, r: 3.6, fill: "var(--pi-good)", stroke: "var(--pi-card-solid)", "stroke-width": 1.2, opacity: 0 }));
  await say(L("Under Colors you find every Bambu Lab color <b>and see which ones you already have.</b>"));
  for (const d of dots) { await fade(d, 1, 220); await wait(120); }
  await wait(1600);
  await say(L("Missing a color? <b>One tap puts it on the shopping list.</b>"));
  // the purple one is missing: a tap, the plus flies to the shopping list
  const m = chips[8];
  const ring = el("circle", { cx: m.x, cy: m.y, r: 20, fill: "none", stroke: "var(--pi-accent)", "stroke-width": 2, opacity: 0 });
  await tween(val(22, (q) => { ring.setAttribute("r", q.v); ring.setAttribute("opacity", 1); }), { v: 18 }, 380, { e: E.spring });
  const plus = el("g");
  el("circle", { r: 6, fill: "var(--pi-accent)" }, plus);
  txt("+", { y: 3, "font-size": 9, "font-weight": 700, fill: "#fff", "text-anchor": "middle" }, plus);
  const P = { x: m.x + 11, y: m.y - 11, s: 0 };
  P.draw = (q) => plus.setAttribute("transform", `translate(${q.x} ${q.y}) scale(${q.s})`); P.draw(P);
  await tween(P, { s: 1 }, 300, { e: E.spring });
  await wait(400);
  await tween(P, { x: 70 + 168 + 70, y: 36 + 10 + 9, s: .6 }, 700, { arc: 30 });
  plus.remove(); go(fade(ring, 0, 300));
  cnt.textContent = "3";
  await tween(val(1.5, (q) => cnt.setAttribute("font-size", 6.4 * q.v)), { v: 1 }, 400, { e: E.spring });
  await wait(2200);
}

// 5a ----------------------------------------------------------- recording an order, the real price per spool
async function chOrder() {
  fresh();
  // the shopping list on the left, with the button to record the order
  const Lc = el("g", { transform: "translate(16 34)" }), Lall = [Lc];
  el("rect", { class: "pi-glass", width: 170, height: 196, rx: 16, filter: "url(#pi-fCard)" }, Lc);
  txt(L("Shopping list"), { x: 14, y: 22, "font-size": 9, "font-weight": 700, class: "pi-t-ink" }, Lc);
  const rows = [0, 5, 4].map((i, k) => {
    const g = el("g", { transform: `translate(30 ${70 + k * 30})` });
    el("rect", { class: "pi-fillbg", width: 142, height: 24, rx: 8 }, g);
    el("circle", { cx: 13, cy: 12, r: 6, fill: SP[i].c, stroke: "#000", "stroke-opacity": ".12", "stroke-width": .6 }, g);
    txt(`${SP[i].l} ${SP[i].n}`, { x: 25, y: 15, "font-size": 6.8, "font-weight": 600, class: "pi-t-ink" }, g);
    return { g, k };
  });
  const btn = el("g", { transform: "translate(30 176)" }); Lall.push(btn);
  const btnBg = el("rect", { width: 142, height: 24, rx: 12, fill: "var(--pi-fill)" }, btn);
  const btnT = txt(L("Record an order"), { x: 71, y: 15.4, "font-size": 7, "font-weight": 700, class: "pi-t-ink", "text-anchor": "middle" }, btn);
  // the parcel on the right
  const P = el("g", { opacity: 0, transform: "translate(250 70)" });
  el("rect", { x: 0, y: 18, width: 90, height: 66, rx: 6, fill: "#c99a5b", filter: "url(#pi-fCard)" }, P);
  const lid = el("rect", { x: -4, y: 10, width: 98, height: 14, rx: 4, fill: "#d9ad70" }, P);
  el("rect", { x: 40, y: 10, width: 10, height: 74, fill: "#e9d2a6", opacity: .8 }, P);
  const onWay = pill(45, 0, L("on the way"), "var(--pi-accent)", P);
  const okChip = el("g", { opacity: 0, transform: "translate(214 176)" });
  el("rect", { width: 170, height: 24, rx: 9, fill: "color-mix(in srgb, var(--pi-good) 14%, transparent)" }, okChip);
  el("circle", { cx: 13, cy: 12, r: 6, fill: "var(--pi-good)" }, okChip);
  el("path", { d: "M10.4 12.2l1.8 1.8 3.6-3.8", fill: "none", stroke: "#fff", "stroke-width": 1.6, "stroke-linecap": "round", "stroke-linejoin": "round" }, okChip);
  txt(L("Enough free slots in storage"), { x: 25, y: 14.6, "font-size": 6.4, "font-weight": 600, class: "pi-t-ink" }, okChip);
  await say(L("Ordered? <b>Record the order</b> right from the shopping list, with shipping and credits. PixxelSpool tells you right away whether there are enough free slots."));
  await wait(600);
  btnBg.setAttribute("fill", "var(--pi-accent)"); btnT.removeAttribute("class"); btnT.setAttribute("fill", "#fff");
  await wait(250);
  await fade(P, 1, 400);
  await Promise.all(rows.map((r) => tween(val(0, (q) => { r.g.setAttribute("opacity", 1 - q.v); r.g.setAttribute("transform", `translate(${30 + 230 * q.v} ${70 + r.k * 30 + (40 - r.k * 30) * q.v}) scale(${1 - .6 * q.v})`); }), { v: 1 }, 800, { delay: r.k * 150, e: E.io })));
  btnBg.setAttribute("fill", "var(--pi-fill)"); btnT.setAttribute("class", "pi-t-ink"); btnT.removeAttribute("fill");
  await fade(onWay, 1, 300);
  await fade(okChip, 1, 300);
  await wait(1800);
  // the parcel arrives: a spool on the reader gets the price it really cost
  await say(L("When the parcel arrives, hold the spools to the reader: PixxelSpool enters <b>the real price per spool</b>, shipping and credits included."));
  go(fade(okChip, 0, 300)); go(fade(onWay, 0, 300)); Lall.forEach((g) => go(fade(g, 0, 400)));
  const rd = reader(295, 229); rd.g.setAttribute("opacity", 0); go(fade(rd.g, 1, 300));
  await tween(val(10, (q) => lid.setAttribute("y", q.v)), { v: -6 }, 400, { e: E.out });
  const sp = spool(0, 295, 100, { s: .6 }); sp.o = 0; sp.draw(sp);
  await tween(sp, { o: 1, s: 1, y: 60 }, 500, { e: E.out });
  await tween(sp, { x: 150, y: 140 }, 700, { arc: 30 });
  await tween(sp, { x: rd.x, y: rd.y - 6 - DISC / 2 - .5, flat: 1 }, 900, { arc: 40 });
  const pulse = scanPulse(rd); await wait(300);
  const money = (v) => v.toLocaleString(LANG, { minimumFractionDigits: 2 }) + " " + (typeof CUR === "function" ? CUR() : "€");
  const tagP = pill(rd.x, rd.y - 32, money(14.87), "var(--pi-good)");
  await fade(tagP, 1, 300); await pulse;
  // the price card: list price, its share of shipping and credits
  const pc = el("g", { opacity: 0, transform: "translate(40 64)" });
  el("rect", { class: "pi-glass", width: 180, height: 130, rx: 16, filter: "url(#pi-fCard)" }, pc);
  el("circle", { cx: 22, cy: 24, r: 8, fill: SP[0].c, stroke: "#000", "stroke-opacity": ".12", "stroke-width": .6 }, pc);
  txt(PB + L("Red"), { x: 36, y: 27, "font-size": 8, "font-weight": 700, class: "pi-t-ink" }, pc);
  const lines = [[L("Price"), money(15.99)], [L("Shipping"), "+ " + money(1.2)], [L("Credits"), "− " + money(2.32)]].map(([k, v], j) => {
    const g = el("g", { opacity: 0, transform: `translate(14 ${52 + j * 18})` }, pc);
    txt(k, { x: 0, y: 3, "font-size": 7, class: "pi-t-quiet" }, g);
    txt(v, { x: 152, y: 3, "font-size": 7, "font-weight": 600, class: "pi-t-ink", "text-anchor": "end" }, g);
    return g;
  });
  el("line", { class: "pi-lineS", x1: 14, x2: 166, y1: 102, y2: 102, "stroke-width": .8 }, pc);
  const tot = el("g", { opacity: 0, transform: "translate(14 117)" }, pc);
  txt(L("Price"), { x: 0, y: 0, "font-size": 8, "font-weight": 700, class: "pi-t-ink" }, tot);
  txt(money(14.87), { x: 152, y: 0, "font-size": 9, "font-weight": 700, fill: "var(--pi-good)", "text-anchor": "end" }, tot);
  await fade(pc, 1, 400);
  for (const g of lines) { await fade(g, 1, 250); await wait(250); }
  await fade(tot, 1, 300);
  await wait(2600);
}

// 5b ----------------------------------------------------------- color from picture (under Print)
async function chPicture() {
  fresh();
  // the photo: a vase and a plant, drawn softly
  const ph = el("g", { transform: "translate(16 26)" });
  const clip = el("clipPath", { id: "pi-phc" }, ph); el("rect", { width: 170, height: 196, rx: 14 }, clip);
  const pg = el("g", { "clip-path": "url(#pi-phc)" }, ph);
  el("rect", { width: 170, height: 196, fill: "#e9e3da" }, pg);
  el("rect", { y: 140, width: 170, height: 56, fill: "#cdbfae" }, pg);
  el("ellipse", { cx: 120, cy: 60, rx: 60, ry: 50, fill: "#f6efe4" }, pg);
  el("path", { d: "M70 150 C55 120 60 90 78 80 L102 80 C120 90 125 120 110 150 Z", fill: "#18a7b5" }, pg);
  el("path", { d: "M78 80 L102 80 L99 70 L81 70 Z", fill: "#14909c" }, pg);
  el("path", { d: "M74 140 C64 118 68 96 80 88", fill: "none", stroke: "#fff", "stroke-opacity": ".35", "stroke-width": 3, "stroke-linecap": "round" }, pg);
  [[-30, "#3fae5a"], [-8, "#4cbf68"], [16, "#36a050"], [36, "#4cbf68"]].forEach(([a, c]) => el("ellipse", { cx: 90, cy: 45, rx: 7, ry: 24, fill: c, transform: `rotate(${a} 90 70)` }, pg));
  el("rect", { x: 128, y: 120, width: 26, height: 30, rx: 4, fill: "#f4c430" }, pg);
  el("rect", { width: 170, height: 196, rx: 14, fill: "none", stroke: "#000", "stroke-opacity": ".08" }, ph);
  // the colors on the right
  const cg = el("g", { transform: "translate(206 26)" });
  el("rect", { class: "pi-glass", width: 178, height: 196, rx: 14, filter: "url(#pi-fCard)" }, cg);
  txt(L("Color from picture"), { x: 12, y: 18, "font-size": 7.5, "font-weight": 700, class: "pi-t-ink" }, cg);
  const chips = CH_C.map((c, k) => { const x = 22 + (k % 5) * 33, y = 42 + Math.floor(k / 5) * 34; el("circle", { cx: x, cy: y, r: 11, fill: c, stroke: "#000", "stroke-opacity": ".12", "stroke-width": ".6" }, cg); return { x: 206 + x, y: 26 + y }; });
  await say(L("Under Print you find Color from picture: tap a photo, <b>PixxelSpool finds the matching spool.</b>"));
  // picker moves onto the vase
  const pk = el("g");
  el("circle", { r: 9, fill: "none", stroke: "#fff", "stroke-width": 2.4, filter: "url(#pi-fShadow)" }, pk);
  el("circle", { r: 2, fill: "#fff" }, pk);
  const p = val(0, () => {}); const P = { x: 150, y: 190 };
  p.draw = (q) => pk.setAttribute("transform", `translate(${P.x + (100 - P.x) * q.v} ${P.y + (140 - P.y) * q.v})`); p.draw(p);
  await tween(p, { v: 1 }, 1100, { e: E.io });
  const sw = el("g", { transform: "translate(100 140)" });
  const swc = el("circle", { r: 0, fill: "#18a7b5", stroke: "#fff", "stroke-width": 2, filter: "url(#pi-fShadow)" }, sw);
  await tween(val(0, (q) => swc.setAttribute("r", q.v)), { v: 13 }, 420, { e: E.spring });
  // the match among the colors
  const m = chips[6], ring = el("circle", { cx: m.x, cy: m.y, r: 11, fill: "none", stroke: "var(--pi-accent)", "stroke-width": 2, opacity: 0 });
  const line = el("path", { d: `M113 140 C 160 140, 170 ${m.y}, ${m.x - 14} ${m.y}`, fill: "none", stroke: "var(--pi-accent)", "stroke-width": 1.4, "stroke-dasharray": 160, "stroke-dashoffset": 160, "stroke-linecap": "round" });
  await tween(val(160, (q) => line.setAttribute("stroke-dashoffset", q.v)), { v: 0 }, 700);
  const rr = val(18, (q) => { ring.setAttribute("r", q.v); ring.setAttribute("opacity", 1); });
  await tween(rr, { v: 14 }, 400, { e: E.spring });
  const info = el("g", { opacity: 0, transform: "translate(218 170)" });
  el("rect", { class: "pi-fillbg", width: 154, height: 30, rx: 9 }, info);
  el("circle", { cx: 14, cy: 15, r: 7, fill: "#18a7b5" }, info);
  txt(L("{0} · {1} % match", PB + L("Cyan"), 97), { x: 26, y: 13, "font-size": 6.6, "font-weight": 600, class: "pi-t-ink" }, info);
  txt(L("In storage at {0}", S31), { x: 26, y: 22, "font-size": 5.8, class: "pi-t-quiet" }, info);
  await fade(info, 1, 380);
  await wait(2600);
}

// 6 ------------------------------------------------------------ printer live
async function chPrinter() {
  fresh();
  const c = el("g", { transform: "translate(22 22)" });
  el("rect", { class: "pi-glass", width: 356, height: 216, rx: 18, filter: "url(#pi-fCard)" }, c);
  // printer drawing with a part growing layer by layer
  const pr = el("g", { transform: "translate(18 20)" }, c);
  el("rect", { width: 112, height: 120, rx: 12, fill: "var(--pi-dev)" }, pr);
  el("rect", { x: 8, y: 8, width: 96, height: 92, rx: 6, fill: "#3a3a40" }, pr);
  el("rect", { x: 18, y: 84, width: 76, height: 5, rx: 1.5, fill: "#5a5a62" }, pr);
  const part = el("rect", { x: 42, y: 84, width: 28, height: 0, rx: 2, fill: "#18a7b5" }, pr);
  const head = el("rect", { x: 46, y: 30, width: 20, height: 9, rx: 2.5, fill: "#d8d8de" }, pr);
  el("rect", { x: 8, y: 104, width: 96, height: 9, rx: 3, fill: "#1c1c20" }, pr);
  const live = el("g", { transform: "translate(150 32)" }, c);
  const dot = el("circle", { cx: 4, cy: -2.5, r: 3, fill: "var(--pi-good)" }, live);
  txt("Live · H2C", { x: 11, y: 0, "font-size": 7, "font-weight": 600, class: "pi-t-quiet" }, live);
  txt("Vase.3mf", { x: 150, y: 50, "font-size": 11, "font-weight": 700, class: "pi-t-ink" }, c);
  const pct = txt("0 %", { x: 336, y: 50, "font-size": 11, "font-weight": 700, class: "pi-t-ink", "text-anchor": "end" }, c);
  el("rect", { x: 150, y: 58, width: 186, height: 6, rx: 3, class: "pi-fillbg" }, c);
  const bar = el("rect", { x: 150, y: 58, width: 0, height: 6, rx: 3, fill: "var(--pi-accent)" }, c);
  const eta = txt(L("{0} min left", 112), { x: 150, y: 76, "font-size": 6.6, class: "pi-t-quiet" }, c);
  // AMS row with remaining amounts
  txt("AMS 1", { x: 150, y: 100, "font-size": 6.5, "font-weight": 700, class: "pi-t-quiet" }, c);
  const AM = [[8, 0.82], [1, 0.4], [4, 0.95], [5, 0.22]];
  const bars = AM.map(([i, r], k) => {
    const x = 150 + k * 48;
    spool(i, x + 13, 126, { parent: c, s: .62 });
    el("rect", { x, y: 144, width: 40, height: 4, rx: 2, class: "pi-fillbg" }, c);
    const b = el("rect", { x, y: 144, width: 40 * r, height: 4, rx: 2, fill: r < .3 ? "var(--pi-warn)" : "var(--pi-good)" }, c);
    const t = txt(`${Math.round(r * 100)} %`, { x, y: 157, "font-size": 5.8, class: "pi-t-quiet" }, c);
    return { b, r, x, t };
  });
  const ok = el("g", { opacity: 0, transform: "translate(150 172)" }, c);
  el("rect", { width: 186, height: 26, rx: 9, fill: "color-mix(in srgb, var(--pi-good) 14%, transparent)" }, ok);
  el("circle", { cx: 13, cy: 13, r: 6, fill: "var(--pi-good)" }, ok);
  el("path", { d: "M10.4 13.2l1.8 1.8 3.6-3.8", fill: "none", stroke: "#fff", "stroke-width": 1.6, "stroke-linecap": "round", "stroke-linejoin": "round" }, ok);
  txt(L("Enough filament: {0} g needed, {1} g in the AMS", 112, 820), { x: 25, y: 15.6, "font-size": 6.4, "font-weight": 600, class: "pi-t-ink" }, ok);
  await say(L("Bambu Lab printers report live <b>progress, AMS slots and remaining filament.</b>"));
  go((async () => { while (true) { await frame1(); await fade(dot, .25, 600); await fade(dot, 1, 600); } })());
  await fade(ok, 1, 400, 600);
  const prog = val(0, (q) => {
    bar.setAttribute("width", 186 * q.v); pct.textContent = `${Math.round(q.v * 100)} %`;
    part.setAttribute("height", 46 * q.v); part.setAttribute("y", 84 - 46 * q.v);
    head.setAttribute("y", 30 + (1 - q.v) * 10); head.setAttribute("x", 46 + Math.sin(q.v * 60) * 10);
    eta.textContent = L("{0} min left", Math.max(0, Math.round(112 * (1 - q.v))));
    // the print uses 112 g of the 1 kg spool: about 11 % less by its end
    const left = bars[0].r - 0.11 * q.v;
    bars[0].b.setAttribute("width", 40 * left); bars[0].t.textContent = `${Math.round(left * 100)} %`;
  });
  await tween(prog, { v: .64 }, 4200, { e: E.lin });
  await say(L("Before a print, PixxelSpool checks <b>whether there is enough filament.</b>"));
  await tween(prog, { v: .72 }, 2400, { e: E.lin });
}

// 7 ------------------------------------------------------------ statistics
async function chStats() {
  fresh();
  const K = [[L("Spools"), 42, ""], [L("Filament"), 31.5, " kg"], [L("Stock value"), 598, " " + (typeof CUR === "function" ? CUR() : "€")]];
  const ks = K.map(([lab, v, u], k) => {
    const g = el("g", { transform: `translate(${22 + k * 122} 20)` });
    el("rect", { class: "pi-glass", width: 112, height: 54, rx: 14, filter: "url(#pi-fCard)" }, g);
    txt(lab, { x: 12, y: 17, "font-size": 6.8, class: "pi-t-quiet" }, g);
    const t = txt("0" + u, { x: 12, y: 40, "font-size": 16, "font-weight": 700, class: "pi-t-ink" }, g);
    return { t, v, u };
  });
  const ch = el("g", { transform: "translate(22 86)" });
  el("rect", { class: "pi-glass", width: 356, height: 150, rx: 16, filter: "url(#pi-fCard)" }, ch);
  txt(L("Usage per month"), { x: 14, y: 20, "font-size": 8, "font-weight": 700, class: "pi-t-ink" }, ch);
  const M = [5, 6, 7, 8, 9, 10].map((m) => new Date(2026, m, 1).toLocaleString(LANG, { month: "short" }).replace(".", "")), V = [0.42, 0.58, 0.36, 0.71, 0.88, 0.64];
  const bs = M.map((m, k) => {
    const x = 30 + k * 54;
    txt(m, { x: x + 15, y: 140, "font-size": 6.2, class: "pi-t-quiet", "text-anchor": "middle" }, ch);
    return { r: el("rect", { x, y: 128, width: 30, height: 0, rx: 5, fill: k === 5 ? "var(--pi-accent)" : "color-mix(in srgb, var(--pi-accent) 35%, transparent)" }, ch), v: V[k] };
  });
  await say(L("The statistics show you automatically <b>usage, costs and stock value.</b>"));
  go(Promise.all(ks.map((k, j) => tween(val(0, (q) => { k.t.textContent = (k.v % 1 ? q.v.toLocaleString(LANG, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : Math.round(q.v).toLocaleString(LANG)) + k.u; }), { v: k.v }, 1200, { delay: j * 120, e: E.out }))));
  await Promise.all(bs.map((b, k) => tween(val(0, (q) => { b.r.setAttribute("height", 96 * q.v); b.r.setAttribute("y", 128 - 96 * q.v); }), { v: b.v }, 900, { delay: 200 + k * 90, e: E.spring })));
  await wait(3200);
}

// 4 ------------------------------------------------------------ own brands with NFC stickers
async function chBrands() {
  fresh();
  el("line", { class: "pi-lineS", x1: 20, x2: 380, y1: 228.8, y2: 228.8, "stroke-width": 1.2, "stroke-linecap": "round" });
  const rd = reader(250, 229);
  const s = spool(10, 104, 128, { s: 1.9 });
  s.o = 0; s.s = 1.5; s.draw(s);
  await say(L("Spools from other brands? <b>An NFC sticker is all it takes.</b>"));
  await tween(s, { o: 1, s: 1.9 }, 520, { e: E.spring });
  // sticker flies onto the flange
  const st = el("g");
  // the round PixxelSpool sticker (same design as the printable sticker sheet)
  el("circle", { r: 7.4, fill: "#fff", filter: "url(#pi-fShadow)" }, st);
  el("image", { href: "static/logo-round.svg", x: -7.4, y: -7.4, width: 14.8, height: 14.8 }, st);
  const P = { x: 330, y: 40, s: .6, r: -30 };
  P.draw = (q) => st.setAttribute("transform", `translate(${q.x} ${q.y}) rotate(${q.r}) scale(${q.s})`); P.draw(P);
  await wait(500);
  await tween(P, { x: 104 + 22, y: 128 - 22, s: 1.2, r: 0 }, 900, { arc: 40 });
  await tween(P, { s: .95 }, 260, { e: E.spring });
  st.remove();
  const local = el("g", { transform: "translate(11 -11) scale(.75)" }, s.up); local.append(...st.childNodes);
  await wait(500);
  await say(L("Set it up once: <b>brand, line, color and empty weight.</b>"));
  const form = el("g", { opacity: 0, transform: "translate(212 34)" });
  el("rect", { class: "pi-glass", width: 170, height: 118, rx: 14, filter: "url(#pi-fCard)" }, form);
  txt(L("Own brand"), { x: 12, y: 19, "font-size": 8.5, "font-weight": 700, class: "pi-t-ink" }, form);
  const rows = [[L("Brand"), "Sunlu"], [L("Line"), "PLA+"], [L("Color"), L("Mint")], [L("Empty weight"), "165 g"]].map(([k, v], j) => {
    const g = el("g", { opacity: 0, transform: `translate(12 ${36 + j * 20})` }, form);
    el("line", { class: "pi-lineS", x1: 0, x2: 146, y1: -8, y2: -8, "stroke-width": .6 }, g);
    txt(k, { x: 0, y: 3, "font-size": 7, class: "pi-t-quiet" }, g);
    if (j === 2) el("circle", { cx: 118, cy: .6, r: 3.6, fill: SP[10].c }, g);
    txt(v, { x: 146, y: 3, "font-size": 7, "font-weight": 600, class: "pi-t-ink", "text-anchor": "end" }, g);
    return g;
  });
  await fade(form, 1, 380);
  for (const r of rows) { await fade(r, 1, 260); await wait(260); }
  await wait(900);
  await say(L("From then on PixxelSpool recognizes it <b>like any Bambu spool.</b>"));
  go(fade(form, 0, 400));
  await tween(s, { x: rd.x, y: rd.y - 6 - DISC / 2 - .5, s: 1, flat: 1 }, 900, { arc: 30 });
  const pulse = scanPulse(rd); await wait(300);
  const t = tile(10, 296, 40, TW, TH - 2, "S-1-4");
  const o = val(0, (q) => { t.g.setAttribute("opacity", Math.min(1, q.v)); t.g.setAttribute("transform", `translate(${296 + TW / 2 * (1 - q.v)} ${40 + TH / 2 * (1 - q.v)}) scale(${q.v})`); });
  await tween(o, { v: 1 }, 520, { e: E.spring }); await pulse;
  await wait(2200);
}

// 7 ------------------------------------------------------------ low filament and the shopping list
async function chRestock() {
  fresh();
  const L1 = el("g", { transform: "translate(16 58)" });
  el("rect", { class: "pi-glass", width: 170, height: 176, rx: 16, filter: "url(#pi-fCard)" }, L1);
  const s = spool(0, 101, 116, { s: 1.7 });
  const fil = s.up.children[1], hl = s.up.children[5], rings = [2, 3, 4].map((k) => s.up.children[k]);
  txt(PB + L("Red"), { x: 101, y: 186, "font-size": 8, "font-weight": 700, class: "pi-t-ink", "text-anchor": "middle" });
  txt(S12, { x: 101, y: 196, "font-size": 6.2, class: "pi-t-quiet", "text-anchor": "middle" });
  el("rect", { x: 36, y: 206, width: 130, height: 5, rx: 2.5, class: "pi-fillbg" });
  const bar = el("rect", { x: 36, y: 206, width: 130 * .42, height: 5, rx: 2.5, fill: "var(--pi-good)" });
  const gr = txt("420 g", { x: 166, y: 222, "font-size": 6.6, "font-weight": 600, class: "pi-t-quiet", "text-anchor": "end" });
  // shopping list
  const R = el("g", { transform: "translate(206 58)" });
  el("rect", { class: "pi-glass", width: 178, height: 176, rx: 16, filter: "url(#pi-fCard)" }, R);
  txt(L("Shopping list"), { x: 14, y: 22, "font-size": 9, "font-weight": 700, class: "pi-t-ink" }, R);
  el("circle", { cx: 160, cy: 19, r: 7, fill: "var(--pi-accent)" }, R);
  const cnt = txt("2", { x: 160, y: 21.6, "font-size": 7, "font-weight": 700, fill: "#fff", "text-anchor": "middle" }, R);
  const row = (i, y, sub) => {
    const g = el("g", { transform: `translate(220 ${y})` });
    el("rect", { class: "pi-fillbg", width: 150, height: 24, rx: 8 }, g);
    el("circle", { cx: 13, cy: 12, r: 6, fill: SP[i].c, stroke: "#000", "stroke-opacity": ".12", "stroke-width": .6 }, g);
    txt(`${SP[i].l} ${SP[i].n}`, { x: 25, y: 11, "font-size": 6.8, "font-weight": 600, class: "pi-t-ink" }, g);
    txt(sub, { x: 25, y: 19, "font-size": 5.6, class: "pi-t-quiet" }, g);
    return g;
  };
  const old = [row(5, 92, `Bambu 11101 · ${L("noted")}`), row(4, 120, `Bambu 10100 · ${L("noted")}`)];
  await say(L("When a spool runs low, <b>PixxelSpool lets you know.</b>"));
  await wait(500);
  const k = val(0, (q) => {
    const r = .42 - .32 * q.v;
    bar.setAttribute("width", 130 * r); bar.setAttribute("fill", r < .2 ? "var(--pi-warn)" : "var(--pi-good)");
    gr.textContent = `${Math.round(1000 * r / 10) * 10} g`;
    fil.setAttribute("r", 15.6 - 5.4 * q.v); hl.setAttribute("r", 15.6 - 5.4 * q.v);
    rings.forEach((c, j) => c.setAttribute("opacity", 15.6 - 5.4 * q.v > [13.4, 11.2, 9.4][j] ? 1 : 0));
  });
  await tween(k, { v: 1 }, 2400, { e: E.io });
  // notification banner
  const bn = el("g");
  el("rect", { class: "pi-glass", width: 300, height: 38, rx: 13, filter: "url(#pi-fCard)" }, bn);
  el("rect", { x: 9, y: 8, width: 22, height: 22, rx: 6, fill: "var(--pi-accent)" }, bn);
  el("path", { d: "M20 12.5c-3 0-4.6 2.2-4.6 4.8v3.3l-1.4 2h12l-1.4-2v-3.3c0-2.6-1.6-4.8-4.6-4.8zM18.3 24a1.8 1.8 0 0 0 3.4 0", fill: "#fff" }, bn);
  txt(L("Low filament"), { x: 39, y: 17, "font-size": 7.4, "font-weight": 700, class: "pi-t-ink" }, bn);
  txt(L("{0} on {1}: {2} g left", PB + L("Red"), S12, 100), { x: 39, y: 28, "font-size": 6.6, class: "pi-t-quiet" }, bn);
  txt(L("now"), { x: 290, y: 17, "font-size": 5.8, class: "pi-t-quiet", "text-anchor": "end" }, bn);
  const B = { y: -50 }; B.draw = (q) => bn.setAttribute("transform", `translate(50 ${q.y})`); B.draw(B);
  await tween(B, { y: 8 }, 700, { e: E.spring });
  await wait(1600);
  await say(L("The color goes straight onto the shopping list, <b>so you never run out.</b>"));
  go(tween(B, { y: -50 }, 500, { e: E.io }));
  await Promise.all(old.map((g, j) => tween(val(0, (q) => g.setAttribute("transform", `translate(220 ${[92, 120][j] + 28 * q.v})`)), { v: 1 }, 500, { e: E.io })));
  const nr = row(0, 92, `Bambu 10200 · ${L("running low")}`);
  const N = val(0, (q) => { nr.setAttribute("opacity", Math.min(1, q.v * 1.4)); nr.setAttribute("transform", `translate(${120 + 100 * q.v} ${150 - 58 * q.v}) scale(${.7 + .3 * q.v})`); });
  await tween(N, { v: 1 }, 800, { e: E.io });
  cnt.textContent = "3";
  await tween(val(1.4, (q) => cnt.setAttribute("font-size", 7 * q.v)), { v: 1 }, 400, { e: E.spring });
  await wait(2400);
}

// 9 ------------------------------------------------------------ storage climate via Home Assistant
async function chClimate() {
  fresh();
  const C = { x: 22, y: 40, w: 150, h: 190 };
  el("rect", { class: "pi-cab", x: C.x, y: C.y, width: C.w, height: C.h, rx: 12, filter: "url(#pi-fCard)" });
  [110, 170, 228].forEach((y) => el("line", { class: "pi-shelf", x1: C.x + 6, x2: C.x + C.w - 6, y1: y + 1.2, y2: y + 1.2 }));
  const sps = [[48, 110 - UP, 0, 1], [92, 110 - UP, 0, 3], [136, 110 - UP, 0, 7], [50, 170 - UP, 0, 8], [94, 170 - UP, 0, 9], [52, 228 - UP, 0, 2], [96, 228 - UP, 0, 5]].map(([x, y, f, i]) => spool(i, x, y, { flat: f }));
  // sensor on the cabinet wall
  const sen = el("g", { transform: "translate(136 136)" });
  el("rect", { x: -9, y: -11, width: 18, height: 22, rx: 4, fill: "#fff", stroke: "#000", "stroke-opacity": ".15", "stroke-width": .6, filter: "url(#pi-fShadow)" }, sen);
  el("circle", { cx: 0, cy: -4, r: 3.2, fill: "none", stroke: "#18a7b5", "stroke-width": 1.2 }, sen);
  txt("%", { x: 0, y: 7.5, "font-size": 5.6, "font-weight": 700, fill: "#333", "text-anchor": "middle" }, sen);
  sps[4].g.remove();                                 // make room for the sensor
  // card with the gauge
  const K = el("g", { transform: "translate(196 40)" });
  el("rect", { class: "pi-glass", width: 188, height: 190, rx: 16, filter: "url(#pi-fCard)" }, K);
  txt(L("Humidity in storage"), { x: 14, y: 21, "font-size": 8.5, "font-weight": 700, class: "pi-t-ink" }, K);
  txt(L("via Home Assistant"), { x: 14, y: 31, "font-size": 6.2, class: "pi-t-quiet" }, K);
  const R = 40, CIRC = 2 * Math.PI * R;
  el("circle", { cx: 94, cy: 94, r: R, fill: "none", stroke: "var(--pi-fill)", "stroke-width": 9 }, K);
  const arc = el("circle", { cx: 94, cy: 94, r: R, fill: "none", stroke: "var(--pi-good)", "stroke-width": 9, "stroke-linecap": "round", "stroke-dasharray": CIRC, transform: "rotate(-90 94 94)" }, K);
  const hv = txt("0 %", { x: 94, y: 98, "font-size": 15, "font-weight": 700, class: "pi-t-ink", "text-anchor": "middle" }, K);
  txt("21 °C", { x: 94, y: 110, "font-size": 6.6, class: "pi-t-quiet", "text-anchor": "middle" }, K);
  const chip = el("g", { transform: "translate(14 152)" }, K);
  const chipBg = el("rect", { width: 160, height: 24, rx: 9, fill: "color-mix(in srgb, var(--pi-good) 14%, transparent)" }, chip);
  const chipT = txt(L("All good"), { x: 80, y: 15.2, "font-size": 6.8, "font-weight": 600, class: "pi-t-ink", "text-anchor": "middle" }, chip);
  const col = (v) => (v < 45 ? "var(--pi-good)" : v < 52 ? "var(--pi-warn)" : "#ff453a");
  const H = val(0, (q) => { arc.setAttribute("stroke-dashoffset", CIRC * (1 - q.v / 100)); arc.setAttribute("stroke", col(q.v)); hv.textContent = `${Math.round(q.v)} %`; });
  H.draw(H);
  // data waves from the sensor to the card
  const wv = [0, 1, 2].map(() => el("path", { d: "M148 136 Q 172 120 196 128", fill: "none", stroke: "var(--pi-accent)", "stroke-width": 1.2, "stroke-dasharray": "2 60", "stroke-linecap": "round", opacity: .8 }));
  go((async () => { const f = val(0, (q) => wv.forEach((p, j) => p.setAttribute("stroke-dashoffset", -((q.v + j * 20) % 62)))); while (true) { await frame1(); f.v = 0; await tween(f, { v: 62 }, 1400, { e: E.lin }); } })());
  await say(KIND() === "haapp" ? L("And because PixxelSpool runs in Home Assistant, you see <b>humidity and temperature in your storage.</b>")
    : L("With Home Assistant you see <b>humidity and temperature in your storage.</b>"));
  await tween(H, { v: 38 }, 1200, { e: E.out });
  await wait(1400);
  await tween(H, { v: 56 }, 2200, { e: E.io });
  chipBg.setAttribute("fill", "color-mix(in srgb, #ff453a 14%, transparent)"); chipT.textContent = L("Too damp: check the desiccant");
  await say(L("If it gets too damp, <b>PixxelSpool warns you.</b>"));
  await wait(2000);
  await say(L("And spools that have been open for a long time? <b>You get a reminder to dry them.</b>"));
  const s = sps[2], pill = el("g", { opacity: 0, transform: `translate(${s.x - 19} ${s.y - 34})` });
  el("rect", { width: 38, height: 11, rx: 5.5, fill: "var(--pi-warn)" }, pill);
  txt(L("dry it"), { x: 19, y: 7.6, "font-size": 5.8, "font-weight": 600, fill: "#fff", "text-anchor": "middle" }, pill);
  await tween(s, { s: 1.12 }, 260, { e: E.out }); go(tween(s, { s: 1 }, 400, { e: E.spring }));
  await fade(pill, 1, 300);
  await wait(2400);
}

// ------------------------------------------------------------- materials per storage and the reserve
function tag(x, y, s, parent = sv) {
  const g = el("g", { transform: `translate(${x} ${y})` }, parent);
  txt(s, { x: 0, y: 0, "font-size": 7, "font-weight": 700, class: "pi-t-ink", "text-anchor": "middle" }, g);
  return g;
}
function pill(x, y, s, color, parent = sv) {
  const g = el("g", { transform: `translate(${x} ${y})`, opacity: 0 }, parent), w = Math.max(26, s.length * 4.2 + 10);
  el("rect", { x: -w / 2, y: -6, width: w, height: 12, rx: 6, fill: color }, g);
  txt(s, { x: 0, y: 2.2, "font-size": 6, "font-weight": 700, fill: "#fff", "text-anchor": "middle" }, g);
  return g;
}
// the same workshop and the same list as in the storage film, so both tell one story
async function chMats() {
  const R = shop({ list: ALL }); R.P.setAttribute("opacity", 0); R.cam.r = 420; R.cam.draw(R.cam);
  await say(L("You have several storages? For each one you say <b>what goes in</b>: PLA in the cabinet, PETG in the dry boxes, everything on the rod."));
  for (const k of ["cab", "rod", "box"]) { const b = R.badge[k]; await popIn(b.g, b.x, b.y, 460); await wait(120); }
  await wait(700); await R.to("room", 1000); await fade(R.P, 1, 350); await wait(300);
  await matTags(R, [["cab", "PLA", PLAC], ["box", "PETG", PETGC], ["rod", L("Everything"), "#6b7078"]]);
  await wait(1300);
  await say(L("Put a new PETG spool on the reader, and PixxelSpool shows you <b>the free slot in the right storage.</b>"));
  await petgIn(R);
}

// ------------------------------------------------------------- drying: open, in a can, on a dry place
async function chDry() {
  fresh();
  const A = { x: 18, y: 60, w: 200, h: 118 }, D = { x: 240, y: 60, w: 142, h: 118 };
  el("rect", { class: "pi-cab", x: A.x, y: A.y, width: A.w, height: A.h, rx: 12, filter: "url(#pi-fCard)" });
  el("line", { class: "pi-shelf", x1: A.x + 6, x2: A.x + A.w - 6, y1: 170, y2: 170 });
  spool(0, 68, 170 - UP); spool(8, 158, 170 - UP);
  // a can around the right spool: glass with a lid
  const can = el("g", { opacity: 0 });
  el("rect", { class: "pi-glass", x: 134, y: 124, width: 48, height: 46, rx: 7, opacity: .75 }, can);
  el("rect", { x: 132, y: 119, width: 52, height: 7, rx: 3.5, fill: "var(--pi-quiet)", opacity: .7 }, can);
  const weeks = (n) => Lp(n, "{0} week", "{0} weeks");
  const pOpen = pill(68, 112, weeks(4), "var(--pi-warn)"), pCan = pill(158, 106, L("never"), "var(--pi-good)");
  await say(L("An opened spool takes up moisture: PixxelSpool suggests drying it after <b>4 weeks</b>, for example."));
  await fade(pOpen, 1, 300);
  await wait(1600);
  await say(L("In a <b>can with desiccant</b> drying never becomes due."));
  await fade(can, 1, 400); await fade(pCan, 1, 300);
  await wait(1600);
  await say(L("On a <b>dry place</b> it takes twice as long."));
  const gD = el("g", { opacity: 0 });
  el("rect", { class: "pi-cab", x: D.x, y: D.y, width: D.w, height: D.h, rx: 12, filter: "url(#pi-fCard)" }, gD);
  el("line", { class: "pi-shelf", x1: D.x + 6, x2: D.x + D.w - 6, y1: 170, y2: 170 }, gD);
  tag(D.x + D.w / 2, D.y - 8, L("Dry place"), gD);
  spool(2, D.x + 70, 170 - UP, { parent: gD });
  const pD = pill(D.x + 70, 112, weeks(8), "#4c8dff", gD);
  await fade(gD, 1, 400); await fade(pD, 1, 300);
  await wait(2200);
}

// 11 ----------------------------------------------------------- runs at home, works on every device
function devLayout(kind, S) {
  const D = {
    pc:   { S: [100, 58, 208, 128], bez: 5, rx: 7, side: 36, tab: 0, stand: 1, isl: 0, cols: 4, rows: 2, list: 0 },
    pad:  { S: [126, 66, 156, 112], bez: 8, rx: 15, side: 0, tab: 0, stand: 0, isl: 0, cols: 4, rows: 2, list: 0 },
    phone: { S: [178, 56, 52, 128], bez: 4, rx: 11, side: 0, tab: 12, stand: 0, isl: 1, cols: 1, rows: 6, list: 1 },
  }[kind];
  const [x, y, w, h] = S || D.S, pad = 5, top = D.isl ? 14 : 12;
  const ax = x + D.side + pad, ay = y + top + pad, aw = w - D.side - 2 * pad, ah = h - top - D.tab - 2 * pad;
  const gp = D.list ? 3 : 4, cw = (aw - (D.cols - 1) * gp) / D.cols, ch = D.list ? 12 : (ah - (D.rows - 1) * gp) / D.rows;
  const items = [];
  for (let i = 0; i < 8; i++) {
    const c = i % D.cols, r = Math.floor(i / D.cols), on = r < D.rows;
    items.push({ x: ax + c * (cw + gp), y: ay + Math.min(r, D.rows - 1) * (ch + gp) + (on ? 0 : 8), w: cw, h: ch, v: on ? 1 : 0 });
  }
  return { x, y, w, h, top, bez: D.bez, rx: D.rx, side: D.side, tab: D.tab, stand: D.stand, isl: D.isl, L: D.list, items };
}
const mix = (a, b, t) => typeof a === "number" ? a + (b - a) * t : Array.isArray(a) ? a.map((v, i) => mix(v, b[i], t)) : Object.fromEntries(Object.keys(a).map((k) => [k, mix(a[k], b[k], t)]));
const set = (n, a) => { for (const k in a) n.setAttribute(k, a[k]); };
// the PixxelSpool screen in a device; returns a function that lays it out for a layout state
function makeUI(parent) {
  const top = el("rect", { class: "pi-fillbg" }, parent), logo = el("circle", { r: 2.4, fill: "var(--pi-accent)" }, parent);
  const brand = txt("PixxelSpool", { "font-size": 5, "font-weight": 700, class: "pi-t-ink" }, parent);
  const side = el("rect", { class: "pi-fillbg" }, parent);
  const sideL = [0, 1, 2, 3].map((k) => el("rect", { height: 2.4, rx: 1.2, fill: k ? "var(--pi-quiet)" : "var(--pi-accent)", opacity: k ? .45 : 1 }, parent));
  const tab = el("rect", { class: "pi-fillbg" }, parent);
  const tabD = [0, 1, 2, 3].map((k) => el("circle", { r: 1.7, fill: k ? "var(--pi-quiet)" : "var(--pi-accent)" }, parent));
  const IT = [0, 1, 2, 3, 4, 6, 8, 9].map((i) => {
    const g = el("g", {}, parent), ink = lum(SP[i].c) > 0.62 ? "#111" : "#fff";
    const o = { g, row: el("rect", { class: "pi-fillbg" }, g), sw: el("rect", { fill: SP[i].c, stroke: "#000", "stroke-opacity": ".08", "stroke-width": ".5" }, g) };
    o.gl = [el("rect", { fill: ink }, g), el("rect", { fill: ink }, g)];
    o.ll = [el("rect", { fill: "var(--pi-ink)" }, g), el("rect", { fill: "var(--pi-quiet)" }, g)];
    return o;
  });
  const isl = el("rect", { fill: "#000", rx: 2.4 }, parent);
  return (st) => {
    const { x, y, w, h, L } = st;
    set(top, { x, y, width: w, height: st.top }); set(logo, { cx: x + 7, cy: y + st.top - 6 }); set(brand, { x: x + 12, y: y + st.top - 4.2, opacity: 1 - st.isl });
    set(side, { x, y: y + st.top, width: st.side, height: h - st.top, opacity: st.side / 36 });
    sideL.forEach((r, k) => set(r, { x: x + 5, y: y + 20 + k * 8, width: Math.max(0, st.side - 12) * (k ? .8 : 1) }));
    set(tab, { x, y: y + h - st.tab, width: w, height: st.tab, opacity: st.tab / 12 });
    tabD.forEach((d, k) => set(d, { cx: x + w * (k + .5) / 4, cy: y + h - st.tab / 2, opacity: (st.tab / 12) * (k ? .5 : 1) }));
    set(isl, { x: x + w / 2 - 8, y: y + 2.4, width: 16, height: 4.8, opacity: st.isl });
    IT.forEach((o, k) => {
      const it = st.items[k];
      set(o.g, { opacity: it.v });
      set(o.row, { x: it.x, y: it.y, width: it.w, height: it.h, rx: 3, opacity: L });
      set(o.sw, { x: it.x + 2 * L, y: it.y + 2 * L, width: it.w + (it.h - 4 - it.w) * L, height: it.h - 4 * L, rx: 3 - L });
      set(o.gl[0], { x: it.x + 3, y: it.y + 4, width: it.w * .45, height: 2.4, rx: 1, opacity: (1 - L) * .85 });
      set(o.gl[1], { x: it.x + 3, y: it.y + it.h - 5.5, width: it.w * .6, height: 2, rx: 1, opacity: (1 - L) * .6 });
      set(o.ll[0], { x: it.x + it.h + 1, y: it.y + 3, width: it.w * .5, height: 2.2, rx: 1, opacity: L * .7 });
      set(o.ll[1], { x: it.x + it.h + 1, y: it.y + it.h - 5, width: it.w * .3, height: 1.8, rx: .9, opacity: L * .6 });
    });
  };
}
async function chDevices() {
  fresh();
  // host: Raspberry Pi, Mac or Windows PC; where the app knows what it runs on, only that (Home Assistant: a house)
  const k = KIND(), one = { pi: "pi", mac: "pc", windows: "pc", desktop: "pc", haapp: "ha", docker: "server" }[k] || "";
  const host = el("g", { opacity: 0 });
  el("rect", { class: "pi-glass", x: 8, y: 54, width: 74, height: 132, rx: 14, filter: "url(#pi-fCard)" }, host);
  if (one) {
    const g = el("g", { transform: "translate(45 112)" }, host), lab = { pi: "Raspberry Pi", pc: k === "mac" ? "Mac" : k === "windows" ? L("Windows PC") : L("Mac or PC"), ha: "Home Assistant", server: L("Server") }[one];
    if (one === "pi") {
      const b = el("g", { transform: "translate(-23 -22)" }, g);
      el("rect", { width: 46, height: 30, rx: 3, fill: "#2e9a5a" }, b); el("rect", { x: 16, y: 9, width: 13, height: 13, rx: 1.5, fill: "#26262a" }, b);
      el("rect", { x: 4, y: 2.5, width: 38, height: 2.4, rx: 1, fill: "#e8c547", opacity: .85 }, b); el("rect", { x: 34, y: 19, width: 12, height: 9, rx: 1, fill: "#c9c9cf" }, b);
    } else if (one === "ha") {
      el("path", { d: "M-20 2 L0 -20 L20 2 V22 H-20 Z", fill: "#18bcf2" }, g);
      el("circle", { cx: 0, cy: 6, r: 5, fill: "none", stroke: "#fff", "stroke-width": 2 }, g);
    } else if (one === "server") {
      [-18, -4, 10].forEach((y) => { el("rect", { x: -20, y, width: 40, height: 11, rx: 2, fill: "#3a3a40" }, g); el("circle", { cx: 14, cy: y + 5.5, r: 1.6, fill: "var(--pi-accent)" }, g); });
    } else {
      el("rect", { x: -13, y: -22, width: 26, height: 34, rx: 3.5, fill: "#3a3a40" }, g); el("rect", { x: -9, y: -17, width: 18, height: 2, rx: 1, fill: "#5a5a62" }, g);
      el("rect", { x: -9, y: -12.5, width: 18, height: 2, rx: 1, fill: "#5a5a62" }, g); el("circle", { cx: 0, cy: 4, r: 2.4, fill: "var(--pi-accent)" }, g);
    }
    txt(lab, { x: 45, y: 152, "font-size": 6.4, "font-weight": 600, class: "pi-t-ink", "text-anchor": "middle" }, host);
  }
  const pi = el("g", { transform: "translate(22 68)", ...(one ? { display: "none" } : {}) }, host);
  el("rect", { width: 46, height: 30, rx: 3, fill: "#2e9a5a" }, pi);
  el("rect", { x: 16, y: 9, width: 13, height: 13, rx: 1.5, fill: "#26262a" }, pi);
  el("rect", { x: 4, y: 2.5, width: 38, height: 2.4, rx: 1, fill: "#e8c547", opacity: .85 }, pi);
  el("rect", { x: 34, y: 19, width: 12, height: 9, rx: 1, fill: "#c9c9cf" }, pi);
  el("rect", { x: 4, y: 20, width: 8, height: 7, rx: 1, fill: "#c9c9cf" }, pi);
  const both = el("g", one ? { display: "none" } : {}, host);
  txt("Raspberry Pi", { x: 45, y: 110, "font-size": 6.4, "font-weight": 600, class: "pi-t-ink", "text-anchor": "middle" }, both);
  txt(L("or"), { x: 45, y: 123, "font-size": 6, class: "pi-t-quiet", "text-anchor": "middle" }, both);
  const pc = el("g", { transform: "translate(32 130)" }, both);
  el("rect", { width: 26, height: 34, rx: 3.5, fill: "#3a3a40" }, pc);
  el("rect", { x: 4, y: 5, width: 18, height: 2, rx: 1, fill: "#5a5a62" }, pc);
  el("rect", { x: 4, y: 9.5, width: 18, height: 2, rx: 1, fill: "#5a5a62" }, pc);
  el("circle", { cx: 13, cy: 26, r: 2.4, fill: "var(--pi-accent)" }, pc);
  txt(L("Mac or PC"), { x: 45, y: 178, "font-size": 6.4, "font-weight": 600, class: "pi-t-ink", "text-anchor": "middle" }, both);
  // connection from host to device, with data flowing
  const link = el("path", { fill: "none", stroke: "var(--pi-accent)", "stroke-width": 1.4, "stroke-dasharray": "1.5 4", "stroke-linecap": "round", opacity: 0 });
  const linkTo = (ex, ey) => link.setAttribute("d", `M84 120 C ${(84 + ex) / 2} 120, ${(84 + ex) / 2} ${ey}, ${ex} ${ey}`);
  // the device that changes shape: PC, tablet, phone
  const dev = el("g", { opacity: 0 });
  const stand = el("g", {}, dev);
  const neck = el("rect", { fill: "#2c2c30" }, stand), foot = el("rect", { rx: 2.5, fill: "#3a3a40" }, stand);
  const frame = el("rect", { fill: "#1d1d1f", stroke: "var(--pi-line)", "stroke-width": .8, filter: "url(#pi-fCard)" }, dev);
  const screen = el("rect", { fill: "var(--pi-card-solid)" }, dev);
  const clipR = el("rect", {}, el("clipPath", { id: "pi-scr" }, dev));
  const ui = makeUI(el("g", { "clip-path": "url(#pi-scr)" }, dev));
  const drawDev = (st) => {
    const { x, y, w, h, bez: b } = st;
    set(frame, { x: x - b, y: y - b, width: w + 2 * b, height: h + 2 * b, rx: st.rx });
    set(screen, { x, y, width: w, height: h, rx: Math.max(1.5, st.rx - b) });
    set(clipR, { x, y, width: w, height: h, rx: Math.max(1.5, st.rx - b) });
    set(stand, { opacity: st.stand });
    set(neck, { x: x + w / 2 - 9, y: y + h + b, width: 18, height: 16 });
    set(foot, { x: x + w / 2 - 34, y: y + h + b + 15, width: 68, height: 5 });
    ui(st); linkTo(x - b - 2, y + h / 2);
  };
  const LA = { pc: devLayout("pc"), pad: devLayout("pad"), phone: devLayout("phone") };
  let st = LA.pc; drawDev(st);
  const morph = (to, dur) => tween(val(0, (q) => drawDev(mix(st, to, q.v))), { v: 1 }, dur, { e: E.io }).then(() => { st = to; });
  await say({ pi: L("PixxelSpool runs at your home: <b>on your Raspberry Pi.</b>"), mac: L("PixxelSpool runs at your home: <b>on your Mac.</b>"),
    windows: L("PixxelSpool runs at your home: <b>on your Windows PC.</b>"), haapp: L("PixxelSpool runs at your home: <b>right in your Home Assistant.</b>"),
    docker: L("PixxelSpool runs at your home: <b>on your server.</b>") }[k] || L("PixxelSpool runs at your home: <b>on a Raspberry Pi, a Mac or a Windows PC.</b>"));
  const hp = val(0, (q) => { host.setAttribute("opacity", Math.min(1, q.v)); host.setAttribute("transform", `translate(45 120) scale(${.9 + .1 * q.v}) translate(-45 -120)`); });
  await tween(hp, { v: 1 }, 520, { e: E.spring });
  await wait(1300);
  await say(k === "haapp" ? L("You open it in Home Assistant, <b>on your PC, tablet and phone.</b> The interface adapts to every device.")
    : L("You use it in the browser, <b>on your PC, tablet and phone.</b> The interface adapts to every device."));
  go(fade(link, 1, 400));
  go((async () => { const f = val(0, (q) => link.setAttribute("stroke-dashoffset", -q.v)); while (true) { await frame1(); f.v = 0; await tween(f, { v: 11 }, 700, { e: E.lin }); } })());
  const dp = val(0, (q) => { dev.setAttribute("opacity", Math.min(1, q.v)); dev.setAttribute("transform", `translate(204 122) scale(${.94 + .06 * q.v}) translate(-204 -122)`); });
  await tween(dp, { v: 1 }, 600, { e: E.spring });
  await wait(1200);
  await morph(LA.pad, 1100); await wait(1000);
  await morph(LA.phone, 1100); await wait(3000);
}

// ================================================================ storage film: shown in the setup assistant's step "Storage"
// One workshop from start to end: left the real places, the camera goes to each; right the list of storages
// as the editor shows it, it grows by one tile per place. So it is plain that several storages stand side by side.
const WS = {
  cab: { x: 18, y: 34, w: 130, boards: [84, 132, 180, 228], px: (k) => 34.5 + k * 19.4, rows: [[4, 2, 6, 0, 9, 7], [1, 10, 3, 5, 2, 9], [7, 6, 4, 1, 3, 10], [5, 10, 6]] },
  rod: { y: 66, px: (k) => 183 + k * 19, sp: [3, 1, 2, 7, 9, 6, 4, 10] },
  box: { x: 172, w: 92, ys: [150, 192], px: (k) => 185 + k * 22, rows: [[5, 6, 1, 4], [2, 7, 3]] },
  crate: { x: 280, y: 202, w: 46, h: 28 }, rd: { x: 365, y: 196 },
};
// where the camera stands: the whole room, the room beside the list, or close to one place (left of the list)
const VIEW = { full: [1, 0, 0], room: [.655, 1, 42], cab: [1.2, 32, -29], rod: [1.42, -223, 34], box: [1.85, -270, -222], low: [1.12, -182, -62] };
// texts that must fit a width: smaller when they are longer (other languages)
const fitTo = (t, w) => { const l = t.getComputedTextLength?.() || 0; if (l > w) t.setAttribute("font-size", (+t.getAttribute("font-size") * w / l).toFixed(2)); return t; };
const NM = () => ({ cab: L("Cabinet"), rod: L("Rod"), box: L("Dry boxes") });
const CODE = () => `${NM().cab[0].toUpperCase()}-2-3`;
// a free slot in the room: a dashed spool
function freeSlot(x, y, parent) {
  const g = el("g", {}, parent);
  el("circle", { cx: x, cy: y, r: 8.4, fill: "var(--pi-ink)", "fill-opacity": .07, stroke: "var(--pi-ink)", "stroke-opacity": .55, "stroke-width": 1.1, "stroke-dasharray": "3 2.3", "stroke-linecap": "round" }, g);
  el("circle", { cx: x, cy: y, r: 2.6, fill: "none", stroke: "var(--pi-ink)", "stroke-opacity": .4, "stroke-width": .9 }, g);
  return g;
}
// builds the room; "view" and "list" are the state the chapter before has left, so every chapter can also start on its own
function shop({ view = "full", list = null, badges = false, petg = false } = {}) {
  fresh();
  const top = sv, lm = el("linearGradient", { id: "pi-gCut", x1: "0", x2: "1" }, D); stops(lm, [["0", "#fff"], [".972", "#fff"], ["1", "#fff", "0"]]);
  const mk = el("mask", { id: "pi-mCut", maskUnits: "userSpaceOnUse", x: 0, y: 0, width: 400, height: 260 }, D), cut = el("rect", { y: 0, width: 560, height: 260, fill: "url(#pi-gCut)" }, mk);
  const W = el("g", {}, el("g", { mask: "url(#pi-mCut)" }, top)), P = el("g", { opacity: list ? 1 : 0 }, top);
  sv = W;                                                  // scans, glows and spools belong to the room
  const R = { W, P, sp: {}, badge: {}, tiles: {} };
  const right = (v) => cut.setAttribute("x", v - 560);
  R.cam = { s: 1, tx: 0, ty: 0, r: list ? 266 : 420, draw: (q) => { W.setAttribute("transform", `translate(${q.tx} ${q.ty}) scale(${q.s})`); right(q.r); } };
  [R.cam.s, R.cam.tx, R.cam.ty] = VIEW[view]; R.cam.draw(R.cam);
  R.to = (v, dur = 1300) => { const [s, tx, ty] = VIEW[v]; return tween(R.cam, { s, tx, ty, r: v === "full" ? 420 : 266 }, dur); };
  const dims = () => ({ cab: R.gcab, rod: R.grod, box: R.gbox, crate: R.gcrate, desk: R.gdesk });
  R.focus = (k, now) => { for (const [n, g] of Object.entries(dims())) { const to = !k || k.includes(n) ? 1 : .13; if (now) g.setAttribute("opacity", to); else go(fade(g, to, 700)); } };
  // floor and wall
  el("line", { class: "pi-lineS", x1: -200, x2: 600, y1: 230.6, y2: 230.6, "stroke-width": 1.4 });
  // the cabinet: 4 levels, the toolbox takes half of the lowest
  const C = WS.cab, g1 = R.gcab = el("g");
  el("rect", { class: "pi-cab", x: C.x, y: C.y, width: C.w, height: 196, rx: 8, filter: "url(#pi-fCard)" }, g1);
  el("rect", { x: C.x, y: C.y, width: C.w, height: 196, rx: 8, fill: "none", stroke: "var(--pi-shelf)", "stroke-width": 2.6 }, g1);
  C.boards.slice(0, 3).forEach((y) => el("line", { class: "pi-shelf", x1: C.x + 2, x2: C.x + C.w - 2, y1: y + 1, y2: y + 1 }, g1));
  const tb = R.toolbox = el("g", {}, g1);
  el("path", { d: "M106 205v-5a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v5", fill: "none", stroke: "#77777f", "stroke-width": 3 }, tb);
  el("rect", { x: 91, y: 204, width: 49, height: 24, rx: 3, fill: "#c9483c", filter: "url(#pi-fShadow)" }, tb); el("rect", { x: 91, y: 204, width: 49, height: 8, rx: 3, fill: "#a8362c" }, tb);
  el("rect", { x: 111, y: 209, width: 9, height: 6, rx: 1.4, fill: "#e9e2d2" }, tb);
  C.rows.forEach((row, r) => row.forEach((i, k) => (R.sp[`c${r}${k}`] = spool(i, C.px(k), C.boards[r] - 9.2, { s: .5, parent: g1 }))));
  // the rod on the wall: its spools are seen from the edge
  const rod = R.grod = el("g"), Y = WS.rod.y;
  [166, 330].forEach((x) => { el("rect", { x: x - 2.5, y: Y - 12, width: 5, height: 24, rx: 2, fill: "#8b8b92" }, rod); });
  el("rect", { x: 166, y: Y - 1.6, width: 164, height: 3.2, rx: 1.6, fill: "#a4a4ab" }, rod);
  WS.rod.sp.forEach((i, k) => {
    const e = el("g", { transform: `translate(${WS.rod.px(k)} ${Y})`, filter: "url(#pi-fShadow)" }, rod);
    el("rect", { x: -5.4, y: -15, width: 10.8, height: 30, fill: SP[i].c }, e); [-5, 0, 5].forEach((x) => el("line", { x1: x, x2: x, y1: -15, y2: 15, stroke: "#000", "stroke-opacity": ".1", "stroke-width": .6 }, e));
    [-7.4, 5].forEach((x) => el("rect", { x, y: -17.5, width: 2.4, height: 35, rx: 1.2, fill: "#4a4a52", stroke: "#8b8b92", "stroke-width": .5 }, e));
  });
  // two dry boxes, one on the other, with lid and a drop
  const bx = R.gbox = el("g"), B = WS.box;
  B.ys.forEach((y, r) => {
    el("rect", { x: B.x, y: y + 4, width: B.w, height: 34, rx: 4, fill: "#4c8dff", "fill-opacity": .13, stroke: "#4c8dff", "stroke-opacity": .65, "stroke-width": 1.3, filter: "url(#pi-fShadow)" }, bx);
    el("rect", { x: B.x - 2, y, width: B.w + 4, height: 6, rx: 2.4, fill: "#4c8dff" }, bx);
    B.rows[r].concat(petg && r ? [8] : []).forEach((i, k) => (R.sp[`b${r}${k}`] = spool(i, B.px(k), y + 37 - 9.6, { s: .5, parent: bx })));
  });
  // the free slot is drawn too: 4 fit in each box, also while only 3 are in
  if (!petg) R.free = freeSlot(B.px(3), B.ys[1] + 37 - 9.6, bx);
  // desk with the reader, and the crate that becomes the reserve
  R.gdesk = el("g"); el("path", { d: "M338 206v24M392 206v24", stroke: "#8a6a48", "stroke-width": 3.4, "stroke-linecap": "round" }, R.gdesk); el("rect", { x: 332, y: 199, width: 66, height: 6, rx: 2, fill: "#b48a5c" }, R.gdesk);
  R.rd = reader(WS.rd.x, WS.rd.y, R.gdesk);
  const cr = WS.crate; R.behind = el("g"); R.gcrate = el("g");
  el("rect", { x: cr.x, y: cr.y, width: cr.w, height: cr.h, rx: 2.5, fill: "#c89a63", stroke: "#7a5228", "stroke-opacity": .5, filter: "url(#pi-fShadow)" }, R.gcrate);
  [9.4, 18.6].forEach((d) => el("line", { x1: cr.x, x2: cr.x + cr.w, y1: cr.y + d, y2: cr.y + d, stroke: "#7a5228", "stroke-opacity": .55, "stroke-width": 1 }, R.gcrate));
  // a number and a name at every place
  const n = NM(), bad = (k, num, x, y) => { const g = el("g", { opacity: badges ? 1 : 0 }), w = n[k].length * 5.5 + 27; R.badge[k] = { g, x, y };
    el("rect", { x: x - w / 2, y: y - 9, width: w, height: 18, rx: 9, fill: "var(--pi-accent)", filter: "url(#pi-fShadow)" }, g);
    el("circle", { cx: x - w / 2 + 9, cy: y, r: 6.4, fill: "#fff" }, g); txt(num, { x: x - w / 2 + 9, y: y + 3.1, "font-size": 8.8, "font-weight": 800, fill: "var(--pi-accent)", "text-anchor": "middle" }, g);
    txt(n[k], { x: x - w / 2 + 19, y: y + 3.2, "font-size": 9, "font-weight": 700, fill: "#fff" }, g); };
  bad("cab", "1", 83, 20); bad("rod", "2", 248, 34); bad("box", "3", 218, 134);
  // the list on the right
  el("rect", { x: 270, y: 8, width: 124, height: 244, rx: 14, fill: "var(--pi-card-solid)", filter: "url(#pi-fCard)" }, P);
  txt(L("Your storages"), { x: 280, y: 25, "font-size": 9.4, "font-weight": 750, class: "pi-t-ink" }, P);
  if (list) list.forEach((k) => (k === "open" ? (R.open = openCard(R, "cab", 0)) : R.tiles[k] = listTile(R, k)));
  if (R.open && view === "cab") { R.open.set([6, 6, 6, 3], true); R.focus("cab", true); }
  return R;
}
// a storage as the editor draws it: frame, boards and round slots; counts = slots per level
function mini(kind, counts, x, y, w, h, parent, cols = null) {
  const g = el("g", {}, parent), n = counts.length; if (!n) return g;
  const P0 = Math.max(...counts, kind === "box" ? 4 : kind === "rod" ? 8 : 6), r = Math.min((w - 8) / P0 / 2 - .5, (h - 4) / n / 2 - 2), st = 2 * r + 1, rh = 2 * r + 4, bw = P0 * st + 5, x0 = x + (w - bw) / 2, y0 = y + (h - n * rh) / 2;
  const line = { fill: "none", stroke: "var(--pi-quiet)", "stroke-opacity": .75, "stroke-width": 1.2, "stroke-linecap": "round" };
  if (kind === "cab") el("rect", { x: x0, y: y0, width: bw, height: n * rh, rx: 3, ...line }, g);
  counts.forEach((c, q) => {
    const b = y0 + (q + 1) * rh;
    if (kind === "cab" && q < n - 1) el("path", { d: `M${x0} ${b}h${bw}`, ...line }, g);
    if (kind === "rod") el("path", { d: `M${x0 - 2} ${b - rh / 2}h${bw + 4}M${x0 - 2} ${b - rh / 2 - 4}v8M${x0 + bw + 2} ${b - rh / 2 - 4}v8`, ...line }, g);
    if (kind === "box") { el("rect", { x: x0, y: b - rh + 1, width: bw, height: rh - 2, rx: 2, ...line }, g); el("path", { d: `M${x0} ${b - rh + 1}h${bw}`, ...line, "stroke-width": 2.2 }, g); }
    for (let k = 0; k < c; k++) {
      const cx = x0 + 3 + r + k * st, cy = kind === "cab" ? b - r - 1.3 : b - rh / 2 + (kind === "box" ? .5 : 0), i = cols?.[q]?.[k];
      if (i == null) el("circle", { cx, cy, r: r - .3, fill: "var(--pi-fill)", stroke: "var(--pi-quiet)", "stroke-width": .7, "stroke-dasharray": "1.8 1.4", "data-s": `${q}${k}` }, g);
      else { el("circle", { cx, cy, r, fill: SP[i].c, stroke: "var(--pi-quiet)", "stroke-width": .35, "data-s": `${q}${k}` }, g); el("circle", { cx, cy, r: r * .36, fill: "#2b2b2f" }, g); }
    }
  });
  return g;
}
const ROWS = { cab: () => WS.cab.rows, rod: () => [WS.rod.sp], box: () => WS.box.rows.map((r, k) => (k ? [...r, null] : r)) };
const TILEY = { cab: 32, rod: 73, box: 114, add: 155, res: 203 };
function listTile(R, k) {
  const y = R.addY && k === "add" ? R.addY : TILEY[k], g = el("g", {}, R.P), w = 108, x = 278;
  if (k === "add") {
    el("rect", { x, y, width: w, height: 38, rx: 9, fill: "var(--pi-accent)", "fill-opacity": .1, stroke: "var(--pi-accent)", "stroke-width": 1.2, "stroke-dasharray": "4 3" }, g);
    el("circle", { cx: x + 17, cy: y + 19, r: 9.5, fill: "var(--pi-accent)" }, g); el("path", { d: `M${x + 12.6} ${y + 19}h8.8M${x + 17} ${y + 14.6}v8.8`, stroke: "#fff", "stroke-width": 1.8, "stroke-linecap": "round" }, g);
    const t = L("Add another storage").split(" "), mid = Math.ceil(t.length / 2), ls = t.join(" ").length > 15 ? [t.slice(0, mid).join(" "), t.slice(mid).join(" ")] : [t.join(" ")];
    ls.forEach((s, q) => fitTo(txt(s, { x: x + 32, y: y + 22 + (q - (ls.length - 1) / 2) * 9.5, "font-size": 8.6, "font-weight": 700, fill: "var(--pi-accent)" }, g), 72));
    return { g, x, y, w, h: 38 };
  }
  el("rect", { x, y, width: w, height: 38, rx: 9, class: "pi-fillbg" }, g);
  if (k === "res") { el("rect", { x: x + 11, y: y + 17, width: 28, height: 14, rx: 2, fill: "#c89a63" }, g); el("path", { d: `M${x + 11} ${y + 21.7}h28M${x + 11} ${y + 26.4}h28`, stroke: "#7a5228", "stroke-opacity": .5, "stroke-width": .8 }, g); }
  else mini(k, ROWS[k]().map((r) => r.length), x + 5, y + 3, 40, 32, g, ROWS[k]());
  fitTo(txt(k === "res" ? L("Reserve") : NM()[k], { x: x + 50, y: y + 16, "font-size": 8.4, "font-weight": 700, class: "pi-t-ink" }, g), 54);
  const sub = txt(k === "res" ? L("Crate") : L("{0} slots", { cab: 21, rod: 8, box: 8 }[k]), { x: x + 50, y: y + 28, "font-size": 7.6, class: "pi-t-quiet" }, g);
  return { g, x, y, w, h: 38, sub };
}
// the open card: the picture large, below it the two numbers
function openCard(R, kind, y0) {
  const y = y0 || 32, w = 108, x = 278, g = el("g", {}, R.P), ph = kind === "cab" ? 88 : kind === "rod" ? 32 : 58;
  el("rect", { x, y, width: w, height: ph + 66, rx: 11, class: "pi-fillbg" }, g);
  txt(NM()[kind], { x: x + 8, y: y + 15, "font-size": 9, "font-weight": 750, class: "pi-t-ink" }, g);
  let pic = null;
  const nums = [{ cab: L("Levels"), rod: L("Rods"), box: L("Boxes") }[kind], L("Spools side by side")].map((s, q) => {
    const yy = y + ph + 24 + q * 20, long = s.length > 14;
    (long ? [s.slice(0, s.lastIndexOf(" ")), s.slice(s.lastIndexOf(" ") + 1)] : [s]).forEach((t, j, a) => fitTo(txt(t, { x: x + 8, y: yy + 11 + (j - (a.length - 1) / 2) * 7.6, "font-size": 7.4, class: "pi-t-quiet" }, g), 51));
    const bg = el("rect", { x: x + w - 44, y: yy, width: 38, height: 16, rx: 8, fill: "var(--pi-card-solid)", stroke: "var(--pi-line)", "stroke-width": .7 }, g);
    ["−", "+"].forEach((t, j) => txt(t, { x: x + w - 36 + j * 22, y: yy + 11, "font-size": 8.5, class: "pi-t-quiet", "text-anchor": "middle" }, g));
    const t = txt("", { x: x + w - 25, y: yy + 11.4, "font-size": 9.4, "font-weight": 800, class: "pi-t-ink", "text-anchor": "middle" }, g);
    return { t, bg };
  });
  const card = { g, nums, set(counts, cols) { pic?.remove(); pic = mini(kind, counts, x + 5, y + 20, w - 10, ph, g, cols ? ROWS[kind]() : null); nums[0].t.textContent = counts.length || ""; nums[1].t.textContent = Math.max(0, ...counts) || ""; card.pic = pic; },
    on(q) { nums.forEach((n, j) => { n.bg.setAttribute("stroke", j === q ? "var(--pi-accent)" : "var(--pi-line)"); n.bg.setAttribute("stroke-width", j === q ? 1.6 : .7); }); } };
  return card;
}
const popIn = (g, x, y, dur = 420, delay = 0) => tween(val(0, (q) => { g.setAttribute("opacity", Math.min(1, q.v * 1.4)); g.setAttribute("transform", `translate(${x * (1 - q.v)} ${y * (1 - q.v)}) scale(${q.v})`); }), { v: 1 }, dur, { e: E.spring, delay });
// a small counting number in the room
function count(n, x, y, s = 1) {
  const g = el("g", { opacity: 0 }); el("circle", { cx: x, cy: y, r: 6.6 * s, fill: "var(--pi-accent)" }, g);
  txt(n, { x, y: y + 3.1 * s, "font-size": 9 * s, "font-weight": 800, fill: "#fff", "text-anchor": "middle" }, g); go(popIn(g, x, y, 320)); return g;
}
async function tap(R, x, y) {
  const c = el("circle", { cx: x, cy: y, r: 7, fill: "var(--pi-ink)", opacity: 0 }, R.P), r = el("circle", { cx: x, cy: y, r: 7, fill: "none", stroke: "var(--pi-accent)", "stroke-width": 2, opacity: 0 }, R.P);
  await fade(c, .35, 260); await wait(200);
  await tween(val(7, (q) => { r.setAttribute("r", q.v); r.setAttribute("opacity", 1 - (q.v - 7) / 22); }), { v: 29 }, 480, { e: E.out });
  await fade(c, 0, 160); c.remove(); r.remove();
}
const hop = (g) => tween(val(0, (q) => g.setAttribute("transform", `translate(0 ${-5 * Math.sin(q.v * Math.PI)})`)), { v: 1 }, 480, { e: E.lin });

async function stPlaces() {
  const R = shop();
  await say(L("Maybe it looks like this at your place: <b>a cabinet, a rod on the wall and two dry boxes.</b>"));
  await hop(R.gcab); await hop(R.grod); await hop(R.gbox);
  await wait(700);
  await say(L("For PixxelSpool each of these places is <b>a storage of its own</b>. You add as many as you have."));
  for (const k of ["cab", "rod", "box"]) { const b = R.badge[k]; await popIn(b.g, b.x, b.y, 520); await wait(160); }
  await wait(1200);
}
async function stCab() {
  const R = shop({ badges: true });
  R.open = openCard(R, "cab", 0); R.open.set([]);
  await say(L("Start with one, for example the cabinet. <b>Count its levels:</b> 4."));
  go(fade(R.badge.rod.g, 0, 500)); go(fade(R.badge.box.g, 0, 500)); go(fade(R.badge.cab.g, 0, 500));
  R.focus("cab"); await R.to("cab", 1100); await fade(R.P, 1, 350);
  R.open.on(0);
  const lv = [];
  for (let r = 0; r < 4; r++) { lv.push(count(String(r + 1), 8, WS.cab.boards[r] - 20, .9)); R.open.set(Array(r + 1).fill(0)); await wait(330); }
  await wait(700);
  await say(L("Then <b>how many spools fit side by side</b> on one level: 6."));
  R.open.on(1);
  const ct = [];
  for (let k = 0; k < 6; k++) { ct.push(count(String(k + 1), WS.cab.px(k), WS.cab.boards[0] - 28, .8)); R.open.set(Array(4).fill(k + 1)); await wait(210); }
  await wait(700);
  await say(L("The toolbox takes up space at the bottom? Then this level simply has <b>only 3 slots.</b>"));
  ct.forEach((g) => go(fade(g, 0, 300)));
  const red = el("rect", { x: 86, y: 188, width: 58, height: 41, rx: 6, fill: "none", stroke: "var(--pi-accent)", "stroke-width": 1.8, opacity: 0 });
  await Promise.all([hop(R.toolbox), fade(red, 1, 300)]);
  for (const n of [5, 4, 3]) { R.open.set([6, 6, 6, n]); await wait(300); }
  await wait(900); go(fade(red, 0, 300)); lv.forEach((g) => go(fade(g, 0, 300)));
  await say(L("Now every slot has an address. <b>C‑2‑3</b> means: cabinet, level 2, slot 3."));
  R.open.on(-1);
  const x = WS.cab.px(2), y = WS.cab.boards[1];
  const a = count("2", 8, y - 20, .9); await wait(500);
  const cs = [0, 1, 2].map((k) => count(String(k + 1), WS.cab.px(k), y - 28, .8)); await wait(500);
  const ring = el("circle", { cx: x, cy: y - 9.2, r: 11, fill: "none", stroke: "var(--pi-accent)", "stroke-width": 2, opacity: 0 }); await fade(ring, 1, 250);
  const t = el("g", { opacity: 0 }); el("rect", { x: x + 12, y: y - 17, width: 42, height: 16, rx: 5, fill: "var(--pi-accent)", filter: "url(#pi-fShadow)" }, t);
  txt(CODE(), { x: x + 33, y: y - 5.6, "font-size": 10, "font-weight": 800, fill: "#fff", "text-anchor": "middle" }, t); go(fade(t, 1, 300));
  const s = R.open.pic.querySelector('[data-s="12"]'); s?.setAttribute("stroke", "var(--pi-accent)"); s?.removeAttribute("stroke-dasharray"); s?.setAttribute("fill", "var(--pi-accent)");
  await wait(1900);
  [a, ring, t, ...cs].forEach((g) => go(fade(g, 0, 300))); R.open.set([6, 6, 6, 3], true); await wait(500);
}
async function stMore() {
  const R = shop({ view: "cab", list: ["open"] });
  await say(L("The cabinet is done. The rod is your <b>next storage</b>: tap “Add another storage”."));
  await fade(R.open.g, 0, 280); R.tiles.cab = listTile(R, "cab"); R.tiles.cab.g.setAttribute("opacity", 0);
  R.addY = 73; let add = listTile(R, "add"); add.g.setAttribute("opacity", 0);
  go(fade(R.tiles.cab.g, 1, 350)); await fade(add.g, 1, 350); await wait(500);
  await tap(R, add.x + 60, add.y + 20); go(fade(add.g, 0, 200));
  let o = openCard(R, "rod", 73); o.set([1]); o.g.setAttribute("opacity", 0); go(fade(o.g, 1, 350));
  R.focus("rod"); await R.to("rod", 1100); o.on(1);
  let ct = [];
  for (let k = 0; k < 8; k++) { ct.push(count(String(k + 1), WS.rod.px(k), WS.rod.y - 28, .8)); o.set([k + 1]); await wait(130); }
  await wait(1000);
  await say(L("And the boxes are the third one: <b>2 boxes, each with room for 4 spools.</b>"));
  ct.forEach((g) => go(fade(g, 0, 250)));
  await fade(o.g, 0, 250); R.tiles.rod = listTile(R, "rod"); R.addY = 114; add = listTile(R, "add"); R.tiles.rod.g.setAttribute("opacity", 0); add.g.setAttribute("opacity", 0);
  go(fade(R.tiles.rod.g, 1, 300)); await fade(add.g, 1, 300); await tap(R, add.x + 60, add.y + 20); go(fade(add.g, 0, 200));
  o = openCard(R, "box", 114); o.set([]); o.g.setAttribute("opacity", 0); go(fade(o.g, 1, 350));
  R.focus("box"); await R.to("box", 1100); o.on(0); ct = [];
  for (let r = 0; r < 2; r++) { ct.push(count(String(r + 1), WS.box.x - 9, WS.box.ys[r] + 20, .8)); o.set(Array(r + 1).fill(0)); await wait(450); }
  o.on(1);
  for (let k = 0; k < 4; k++) { ct.push(count(String(k + 1), WS.box.px(k), WS.box.ys[0] + 13, .62)); o.set([k + 1, k + 1]); await wait(220); }
  await wait(900);
  await say(L("Cabinet, rod and boxes now stand <b>side by side in your list.</b>"));
  ct.forEach((g) => go(fade(g, 0, 250)));
  await fade(o.g, 0, 250); R.tiles.box = listTile(R, "box"); R.addY = 0; add = listTile(R, "add"); R.tiles.box.g.setAttribute("opacity", 0); add.g.setAttribute("opacity", 0);
  go(fade(R.tiles.box.g, 1, 300)); go(fade(add.g, 1, 300));
  R.focus(null); await R.to("room"); ["cab", "rod", "box"].forEach((k, j) => go(popIn(R.badge[k].g, R.badge[k].x, R.badge[k].y, 420, j * 160)));
  await wait(1500);
}
const ALL = ["cab", "rod", "box", "add"];
function matPill(R, k, s, color) {
  const t = R.tiles[k], g = el("g", { opacity: 0 }, R.P), w = s.length * 4.6 + 9, y = t.y + 23; t.sub.setAttribute("opacity", 0);
  const x1 = t.x + 50; el("rect", { x: x1, y: y - 2, width: w, height: 12, rx: 6, fill: color }, g); txt(s, { x: x1 + w / 2, y: y + 6.8, "font-size": 7.4, "font-weight": 750, fill: "#fff", "text-anchor": "middle" }, g);
  return g;
}
const PLAC = "#d9822b", PETGC = "#2f6fdb";
// the number at a place turns into the material that goes in, and the list says the same
async function matTags(R, list) {
  for (const [k] of list) go(fade(R.badge[k].g, 0, 300));
  await wait(400);
  for (const [k, s, c] of list) {
    const { x, y } = R.badge[k], w = Math.max(48, s.length * 7.4 + 16), b = el("g", { opacity: 0 });
    el("rect", { x: x - w / 2, y: y - 10, width: w, height: 20, rx: 10, fill: c, filter: "url(#pi-fShadow)" }, b); fitTo(txt(s, { x, y: y + 4.4, "font-size": 12.5, "font-weight": 800, fill: "#fff", "text-anchor": "middle" }, b), w - 12);
    go(fade(matPill(R, k, s, c), 1, 300)); await popIn(b, x, y, 460); await wait(500);
  }
}
// a new PETG spool: reader, the free slot in the dry box lights up, the spool goes there
async function petgIn(R) {
  R.focus(["box", "crate", "desk"]); await R.to("low", 1100);
  const s = spool(8, 365, 120, { s: .62 }); s.o = 0; s.draw(s);
  const lb = el("g", { opacity: 0 }); txt("PETG", { x: 365, y: 100, "font-size": 12, "font-weight": 800, class: "pi-t-ink", "text-anchor": "middle" }, lb);
  go(fade(lb, 1, 300)); await tween(s, { o: 1 }, 300); await wait(600); go(fade(lb, 0, 300));
  await tween(s, { y: WS.rd.y - 10, flat: 1, s: .5 }, 700); const p = scanPulse(R.rd); await wait(350);
  const bx = WS.box.px(3), by = WS.box.ys[1] + 27.4, gl = await glowAt(bx - 11, by - 12, 22, 23); await p; await wait(900);
  await tween(s, { x: bx, y: by, flat: 0 }, 1100, { arc: 46 }); R.free?.remove(); go(fade(gl, 0, 400));
  await wait(1000); R.focus(null); await R.to("room", 1000);
}
async function stWhat() {
  const R = shop({ view: "room", list: ALL, badges: true });
  await say(L("For each storage you say <b>what goes in</b>, for example PLA in the cabinet and PETG in the dry boxes."));
  go(fade(R.badge.rod.g, 0, 300)); await matTags(R, [["cab", "PLA", PLAC], ["box", "PETG", PETGC]]);
  await wait(700);
  await say(L("Put a new PETG spool on the reader, and PixxelSpool shows you <b>the free slot in the right storage.</b>"));
  await petgIn(R);
}
const ringAt = (x, y) => el("circle", { cx: x, cy: y, r: 13, fill: "none", stroke: "var(--pi-accent)", "stroke-width": 2.6, opacity: 0 });
// a second red spool: on the reader, then into the crate, which shows up in the list as the reserve
async function spareIn(R) {
  const red = R.sp.c03, s = spool(0, 365, 120, { s: .62 }); s.o = 0; s.draw(s); const r1 = ringAt(red.x, red.y);
  await tween(s, { o: 1 }, 300); await fade(r1, 1, 300); await wait(800); R.focus(["box", "crate", "desk"]); await R.to("low", 1000);
  await tween(s, { y: WS.rd.y - 10, flat: 1, s: .5 }, 600); await scanPulse(R.rd);
  const cx = WS.crate.x + 23; R.tiles.res = listTile(R, "res"); R.tiles.res.g.setAttribute("opacity", 0); go(fade(R.tiles.res.g, 1, 400));
  R.behind.append(s.g); await tween(s, { x: cx, y: WS.crate.y - 1, flat: 0 }, 900, { arc: 40 }); go(fade(r1, 0, 300));
  await wait(900); R.focus(null); go(R.to("room", 1000));
  return s;
}
// the first one is used up: the one from the crate takes its place
async function spareOut(R, s) {
  const red = R.sp.c03, cx = WS.crate.x + 23;
  await tween(red, { s: .2, o: 0 }, 1100); await wait(300);
  const r2 = ringAt(cx, WS.crate.y - 1); await fade(r2, 1, 300); await wait(900);
  go(fade(r2, 0, 300)); R.gcab.append(s.g); await tween(s, { x: red.x, y: red.y }, 1200, { arc: 50 });
  await wait(1400);
}
// the switch per storage: the second spool of a color gets the slot next to the first instead of the reserve
async function sameColor(R) {
  const red = R.sp.c03;
  const pink = R.sp.c04, fs = freeSlot(pink.x, pink.y, R.gcab); fs.setAttribute("opacity", 0); R.gcab.append(pink.g);
  go(tween(pink, { s: .2, o: 0 }, 700)); go(fade(fs, 1, 700)); go(fade(R.tiles.add.g, 0, 300)); go(fade(R.tiles.res.g, .35, 300)); R.focus("cab"); await R.to("cab", 1100);
  const sw = el("g", { opacity: 0 }, R.P), x = 278, y = R.tiles.add.y, words = L("Several spools of one color").split(" "), mid = Math.ceil(words.length / 2);
  el("rect", { x, y, width: 108, height: 38, rx: 9, class: "pi-fillbg" }, sw);
  [words.slice(0, mid).join(" "), words.slice(mid).join(" ")].forEach((t, q) => fitTo(txt(t, { x: x + 9, y: y + 17 + q * 9.6, "font-size": 8, "font-weight": 650, class: "pi-t-ink" }, sw), 64));
  const track = el("rect", { x: x + 78, y: y + 12.5, width: 23, height: 13, rx: 6.5, fill: "var(--pi-fill)", stroke: "var(--pi-quiet)", "stroke-opacity": .5, "stroke-width": .6 }, sw), knob = el("circle", { cx: x + 84.5, cy: y + 19, r: 5, fill: "#fff", filter: "url(#pi-fShadow)" }, sw);
  await fade(sw, 1, 350); await wait(300); await tap(R, x + 89, y + 19);
  track.setAttribute("fill", "var(--pi-good)"); await tween(val(x + 84.5, (q) => knob.setAttribute("cx", q.v)), { v: x + 94.5 }, 300, { e: E.spring });
  await wait(400);
  const s2 = spool(0, 235, 150, { s: .5, parent: R.gcab }); await tween(s2, { x: pink.x, y: pink.y }, 1200, { arc: 40 }); fs.remove();
  const both = el("rect", { x: red.x - 11.5, y: red.y - 11.5, width: pink.x - red.x + 23, height: 23, rx: 11.5, fill: "none", stroke: "var(--pi-accent)", "stroke-width": 2, opacity: 0 }); await fade(both, 1, 300);
  await wait(1900); go(fade(both, 0, 300)); R.focus(null); await R.to("room", 1000);
}
async function stSpare() {
  const R = shop({ view: "room", list: ALL, petg: true });
  go(fade(matPill(R, "cab", "PLA", PLAC), 1, 1)); go(fade(matPill(R, "box", "PETG", PETGC), 1, 1));
  await say(L("Spools without a fixed slot go in <b>the reserve</b>, for example a crate: stock, whatever no longer fits, or the second spool of a color."));
  const s = await spareIn(R);
  await say(L("Is the first one used up? PixxelSpool tells you: <b>the next one is in the crate.</b>"));
  await spareOut(R, s);
  await say(L("Rather keep them together? Switch on <b>“Several spools of one color”</b> for a storage, and the second one gets the slot next to the first."));
  await sameColor(R);
}

// ---------------------------------------------------------------- player
// a chapter: its name (tooltip only) and one or more scenes played one after another
const CH = opts.film === "storage" ? [[L("Your storages"), stPlaces], [L("Cabinet"), stCab], [L("More storages"), stMore], [L("Materials"), stWhat], [L("Reserve"), stSpare]] : [[L("Sort"), chSort], [L("AMS"), chAms], [L("Storage"), chSetup], [L("Materials"), chMats],
  [L("Colors"), chColors, chRestock, chOrder], [L("Picture"), chPicture], [L("Printer"), chPrinter], [L("Drying"), chDry, chClimate],
  [L("Brands"), chBrands], [L("Statistics"), chStats], [L("Devices"), chDevices]];
const barsEl = host.querySelector(".pi-bars");
barsEl.innerHTML = CH.map(([n], k) => `<button type="button" data-k="${k}" title="${esc(n)}" aria-label="${esc(L("Chapter {0}: {1}", k + 1, n))}"><i><b style="--k:${k};--n:${CH.length}"></b></i></button>`).join("");
const btns = [...barsEl.querySelectorAll("button")];
let cur = 0, ended = false;
const endEl = host.querySelector(".pi-end");
// the end: a check over the last picture, the big button becomes "watch again", and the page around may react (wizard: "Next" lights up)
async function theEnd() {
  const my = gen;
  endEl.hidden = false; endEl.parentNode.classList.add("done"); endEl.classList.remove("on"); void endEl.offsetWidth; endEl.classList.add("on");
  host.dispatchEvent(new CustomEvent("pi-end", { bubbles: true }));
  try { await say(opts.film === "storage" ? L("Start with your first storage. More follow with <b>“Add another storage”</b>.") : L("Now let's set everything up together.")); } catch (e) { if (e !== STOP) throw e; return; }   // before the pause: waits stand still while paused
  if (my !== gen) return;
  ended = true; setPause(true); pauseB.classList.add("ended"); pauseB.title = L("Watch again"); pauseB.setAttribute("aria-label", pauseB.title);
}
const STEPS = CH.map(([, ...fs]) => fs.reduce((n, f) => n + (f.toString().match(/\bsay\(/g) || []).length, 0));
function progress() {
  btns.forEach((b, j) => { b.classList.toggle("on", j === cur); b.querySelector("b").style.width = j < cur ? "100%" : j > cur ? "0" : Math.min(100, stepNo / STEPS[cur] * 100) + "%"; });
}
// run chapter k; with "to" it jumps straight to that caption of the chapter
async function run(k, to = 0) {
  ended = false; endEl.hidden = true; endEl.parentNode.classList.remove("done"); pauseB.classList.remove("ended");
  if (PAUSED) setPause(false);
  const my = ++gen; cur = k; stepNo = 0; FF = to > 1 ? to : 0; progress();
  try { for (const f of CH[k].slice(1)) await f(); } catch (e) { if (e !== STOP) throw e; return; }
  if (my !== gen) return;
  FF = 0; stepNo = STEPS[k]; progress();
  if (k + 1 < CH.length) return run(k + 1);
  theEnd();        // it stops here, the big button starts it again from the beginning
}
const back = () => (stepNo > 1 ? run(cur, stepNo - 1) : cur > 0 ? run(cur - 1, STEPS[cur - 1]) : run(0));
const fwd = () => (stepNo < STEPS[cur] ? run(cur, stepNo + 1) : run((cur + 1) % CH.length));
btns.forEach((b) => (b.onclick = () => run(+b.dataset.k)));
const pauseB = $c("pause"), slowB = $c("slow");
function setPause(p) {
  if (p === PAUSED) return;
  if (p) pausedAt = performance.now(); else lost += performance.now() - pausedAt;
  PAUSED = p; pauseB.classList.toggle("paused", p); pauseB.setAttribute("aria-pressed", p); pauseB.classList.remove("ended");
  pauseB.title = L(p ? "Resume" : "Pause"); pauseB.setAttribute("aria-label", pauseB.title);
}
pauseB.onclick = () => (ended ? run(0) : setPause(!PAUSED));
slowB.onclick = () => { SLOW = SLOW === BASE ? BASE / 2 : BASE;     // 2×: SLOW stretches every step, half of it is twice as fast
  slowB.setAttribute("aria-pressed", SLOW !== BASE); };
$c("replay").onclick = () => run(0);
$c("next").onclick = fwd;
$c("prev").onclick = back;
run(0);
return () => { gen++; capRO?.disconnect(); host.innerHTML = ""; };       // stop: every running tween sees the new generation and ends
}
