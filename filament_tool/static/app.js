// PixxelSpool web UI – a single page without a build step or framework.
//
// Data comes from the REST API in main.py; /api/events (server-sent events) triggers a refresh when something
// changes. Every view is plain HTML rendered from template strings (always escape user data with esc()).
// User-facing texts are written in English and translated via L()/T()/tr() with the dictionaries in
// filament_tool/locales/*.json; run tools/i18n.py after adding or changing texts.
"use strict";
// iOS zooms in when a field with small text is tapped, and keeps an old zoom when the screen changes size
// (folding, rotating). Fixed bars (tab bar, sheets, header) then drift while scrolling. maximum-scale=1 stops that
// zoom (in the home-screen app also two-finger zoom, which suits an app). Only on iOS.
if (/iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)) {
  const vp = document.querySelector('meta[name="viewport"]');
  if (vp && !/maximum-scale/.test(vp.content)) vp.content += ", maximum-scale=1";
  // after every change of size hand WebKit the viewport again: it measures anew and drops a zoom left over
  // (the stuck viewport after folding an iPhone Duo is not cured by this, see pinFixed below)
  if (vp) {
    const base = vp.content;
    let t, seen = "";
    const anew = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        const v = window.visualViewport, now = `${innerWidth}x${innerHeight}:${screen.width}x${screen.height}`;
        const off = v && Math.abs(v.scale - 1) > 0.01;      // an old zoom left over
        // not while typing: the keyboard changes the visible height, a new layout would close it
        if ((now === seen && !off) || document.activeElement?.matches?.("input, textarea, select, [contenteditable]")) return;
        seen = now;
        vp.content = base + ", initial-scale=1.0";       // a different text: WebKit lays the page out again
        requestAnimationFrame(() => { vp.content = base; window.scrollTo(window.scrollX, window.scrollY); });
      }, 250);
    };
    addEventListener("resize", anew);
    window.visualViewport?.addEventListener("resize", anew);
    screen.orientation?.addEventListener?.("change", anew);
    addEventListener("pageshow", anew);
  }
}
const $ = (s) => document.querySelector(s);
// iPhone Duo opened on the outer display, unfolded and folded again (home-screen app): WebKit comes out of the second
// change of size with a visible area of height 0 (visualViewport.height 0) and keeps it until the app is resized
// again. The layout viewport then no longer follows the scroll position: everything fixed (tab bar, sheets, dialogs,
// menus, toasts) and the sticky header scroll away with the page. WebKit ignores a new viewport meta in that state.
// A fixed probe at the top shows how far the layout viewport lags behind the scroll position; while it lags, every
// fixed element is moved down by that much (--pinlag) and so is the header's sticky top. Healthy: the probe stays at 0.
(function pinFixed() {
  const probe = document.createElement("i"), root = document.documentElement;
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText = "position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none";
  document.body.append(probe);
  let lag = 0, pinned = [], found = 0, stale = true, raf = 0;
  const fixedOnes = () => {                // the outermost fixed elements (one inside them moves along anyway)
    const out = [];
    for (const el of document.body.getElementsByTagName("*")) {
      if (el === probe || out.some((o) => o.contains(el))) continue;
      if (getComputedStyle(el).position === "fixed") out.push(el);
    }
    return out;
  };
  const update = () => {
    raf = 0;
    const v = window.visualViewport;
    const now = v && Math.abs(v.scale - 1) > 0.01 ? 0 : Math.round(-probe.getBoundingClientRect().top);   // not while zoomed in
    if (!now && !lag) return;
    if (now && (stale || performance.now() - found > 1000)) {   // dialogs, sheets and menus come and go
      const next = fixedOnes();
      for (const el of pinned) if (!next.includes(el)) el.style.translate = "";
      for (const el of next) el.style.translate = "0 var(--pinlag, 0px)";
      pinned = next; found = performance.now(); stale = false;
    }
    lag = now;
    root.style.setProperty("--pinlag", `${lag}px`);
    if (!lag) { for (const el of pinned) el.style.translate = ""; pinned = []; stale = true; root.style.removeProperty("--pinlag"); }
  };
  const soon = () => { if (!raf) raf = requestAnimationFrame(update); };
  addEventListener("scroll", update, { passive: true });      // at once, not a frame later: the bar should not wobble
  addEventListener("resize", soon);
  window.visualViewport?.addEventListener("resize", soon);
  window.visualViewport?.addEventListener("scroll", soon);
  new MutationObserver(() => { stale = true; soon(); }).observe(document.body, { childList: true, attributes: true, attributeFilter: ["class"] });
})();
// escape text for use inside HTML
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
// ------------------------------------------------------------ i18n (English is the source text, de/es come from filament_tool/locales/*.json)
const LANG = window.PS_LANG || "en", DICT = window.PS_DICT || {};
// the languages to choose from (welcome and Options), each in its own language
const LANG_NAMES = [["de", "Deutsch"], ["en", "English"], ["es", "Español"], ["fr", "Français"], ["nl", "Nederlands"]];
document.documentElement.lang = LANG;
const LOCALE = { de: "de-DE", en: "en-GB", es: "es-ES", fr: "fr-FR", nl: "nl-NL" }[LANG] || "en-GB";
const fmt = (s, a) => String(s).replace(/\{(\d)\}/g, (m, i) => (a[i] ?? m));
// L(englishText, …values): translated text with {0} {1} … replaced
const L = (s, ...a) => unitText(fmt(DICT[s] || s, a));
// Lp(n, singular, plural): singular/plural, e.g. "{0} spool" / "{0} spools"
const Lp = (n, one, many, ...a) => L(n === 1 ? one : many, n, ...a);
// tr(text): translate text from the server (errors, status, history) – exact match or via a {0} pattern
let PATS = null;
function tr(s, depth = 0) { return depth ? tr0(s, depth) : unitText(tr0(s, depth)); }
function tr0(s, depth = 0) {
  if (s == null || LANG === "en" || s === "") return s;
  s = String(s);
  if (DICT[s]) return DICT[s];
  if (depth > 2) return s;
  if (!PATS) PATS = Object.keys(DICT).filter((k) => DICT[k] && /\{\d\}/.test(k) && k.replace(/\{\d\}/g, "").trim().length > 2).map((k) => {
    const idx = [], re = k.split(/(\{\d\})/).map((part) => {
      const m = part.match(/^\{(\d)\}$/);
      if (m) { idx.push(+m[1]); return "(.+?)"; }
      return part.replace(/[.*+?^$()|[\]\\{}]/g, "\\$&");
    }).join("");
    return [new RegExp("^" + re + "$", "s"), k, idx];
  }).sort((a, b) => b[1].replace(/\{\d\}/g, "").length - a[1].replace(/\{\d\}/g, "").length);   // the most specific first: "Slot {0} is occupied" before "Slot {0}"
  for (const [re, k, idx] of PATS) {
    const m = s.match(re);
    if (m) { const a = []; idx.forEach((n, j) => (a[n] = tr(m[j + 1], depth + 1))); return fmt(DICT[k], a); }
  }
  // several messages joined with " · ": translate each one
  return s.includes(" · ") ? s.split(" · ").map((x) => tr(x, depth + 1)).join(" · ") : s;
}
// translate the static texts of index.html (text nodes and placeholder/title/aria-label)
function translateStatic(root) {
  if (LANG === "en") return;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => n.parentNode.closest("script,style,code") ? 2 : 1 });
  for (let n; (n = w.nextNode());) {
    const t = n.nodeValue.trim();
    if (t && DICT[t]) n.nodeValue = n.nodeValue.replace(t, DICT[t]);
  }
  root.querySelectorAll("[placeholder],[title],[aria-label]").forEach((e) => {
    for (const a of ["placeholder", "title", "aria-label"]) { const v = e.getAttribute(a); if (v && DICT[v]) e.setAttribute(a, DICT[v]); }
  });
}
translateStatic(document.body);

const I18N = {
  en: { title: "PixxelSpool", tabStorage: "Storage", tabCatalog: "Colors", viewCompact: "Compact", viewDetail: "Detail", viewList: "List", amsSummary: (n) => L("{0} used", n), extTitle: (n) => L("External spools ({0})", n),
    overflowTitle: "Reserve", history: "History", search: "Search", searchLong: "Color, number, line, slot …",
    onlyOwnedLines: "Only lines I own",
    stats: (s) => L("Slots {0}/{1} used · {2} in reserve · {3} in use · {4} not scanned yet", s.cabinet_used, s.cabinet_slots, s.overflow, s.in_use, s.unscanned),
    stored: "in storage", in_use: "in use", empty: "empty", cabinet: "Fixed slot", overflow: "Reserve", refill: "Refill",
    unscanned: "not scanned yet", known: "known spool", linkedNote: "newly linked", slot: "Storage slot",
    take: "Take out", ret: "Put back", restore: "Store again", move: "Move", markEmpty: "Empty", cancel: "Cancel",
    idleTitle: "Place a spool on the reader", tagUnderLogo: "On Bambu Lab spools the NFC tag usually sits under the logo, hold that spot against the reader.",
    serial: "Serial no.", variant: "Variant", weight: "Weight", produced: "Produced", nozzle: "Nozzle", bed: "Bed", drying: "Drying",
    newSpool: "New spool", proposeCab: "Suggested slot", proposeOverflow: "Color already in storage → reserve",
    storeHere: "Store here", otherSlot: "Other slot", pickNew: "Tap a slot for the new spool",
    pickMove: (n) => L("Tap a new place for {0} (occupied place: swap)", n), movedTo: (x) => L("Moved to {0}", x), storedIn: (x) => L("Stored in {0}", x),
    taken: "Taken out", putBack: "Stored", emptied: "Spool marked as empty.",
    successor: (x) => L("There is another spool of this in the reserve ({0}).", x), promote: (x) => L("Move it up to {0}", x), promoted: "Moved up.",
    freed: (x) => L("Slot {0} is free now.", x), linked: "Linked to your stock. Is it somewhere else? Then use “Move”.",
    unknownColor: "I don't know this color yet. Which filament is it? I'll remember it for all future spools.",
    fromStock: "From your stock", allOthers: "All others", alreadyMapped: "already assigned", assign: "Assign",
    orNew: "… or create a new filament", colorName: "Color name", bambuNo: "Bambu number", create: "Create",
    needName: "Please enter a color name", nothing: "Nothing found", notOwned: "not in stock",
    colorsOf: (o, t) => L("{0} of {1} colors", o, t), complete: "complete", missing: "missing", spools: (n) => Lp(n, "{0} spool", "{0} spools"),
    ha: { off: "HA off", connected: "HA connected", error: "HA error" },
    inAms: (x) => L("in AMS: {0}", x), toReturn: "to put back", remain: (n) => L("{0} % left", n),
    amsTitle: "AMS", amsEmpty: "empty", amsHome: "Storage slot", amsUnknown: "not in storage – scan it once", amsNoTag: "without Bambu tag",
    returnsTitle: (n) => Lp(n, "{0} spool taken out of the AMS, please put it back:", "{0} spools taken out of the AMS, please put them back:"),
    lowRemain: "According to the AMS the spool is almost empty. When it's empty, tap “Empty”.",
    reader: { ready: "Reader ready", simulated: "Simulation", disconnected: "Reader disconnected", missing: "No reader", starting: "Reader starting …" },
    tabTools: "Options", sysTitle: "Raspberry Pi", sysIntro: "Always shut down here before unplugging and wait until the green LED on the Pi is off. A backup is made first.", sysReboot: "Restart", sysPoweroff: "Shut down", sysConfirmPoweroff: "Shut down the Pi now? PixxelSpool will only be reachable again after replugging it.", sysConfirmReboot: "Restart the Pi now? This takes about a minute.", sysDone: "Working …", close: "Close",
    batchTitle: "Bulk inventory", batchStart: "Start bulk inventory", batchFinish: "Done – show slots", batchCancel: "Cancel",
    batchIntro: "Scan all new spools one after the other. Then PixxelSpool shows in the storage where they go: only into free slots, or with the whole storage in a new order. To put them away, hold any spool to the reader and PixxelSpool shows its slot. In the storage: Arrange › Store many spools.",
    batchRunning: (n) => Lp(n, "Bulk inventory running · {0} spool scanned · place the next spool", "Bulk inventory running · {0} spools scanned · place the next spool"),
    batchTip: "Bambu Lab spools can also be scanned in their box.", batchLogo: "On Bambu Lab spools the NFC tag usually sits under the logo.",
    batchDup: "This spool is already on the list.", batchDone: (n) => L("{0} spools processed. Here's where they go:", n),
    bNew: "new", bSpare: "spare spool → reserve", bLinked: "from stock", bKnown: "already registered", bUnknown: "unknown color – scan individually", bDuplicate: "already in storage – no reserve", bPrint: "Print",
    resetTitle: "Reset storage", resetBtn: "Remove all spools",
    resetIntro: "Removes all spools from storage. Color catalog, assignments and slots are kept. A database backup is made first.",
    resetType: "Type RESET to confirm", resetDone: (n, f) => L("{0} spools removed. Backup: {1}", n, f),
    shelf: (c, n) => { const r = resOf(c), mine = r?.cab && cabOf(r.cab) ? (SET().reserves || []).filter((x) => x.cab === r.cab) : [];
      return mine.length > 1 ? `${esc(cabName(r.cab))} · ${esc(r.name)}${r.areas > 1 ? " " + n : ""}` : L("{0} · reserve {1}", esc(cabName(mine.length ? r.cab : c)), n); }, tabReorg: "Reorganize", reorgIntro: "These spools are not where they belong: outside the block of their line, or in a storage that does not suit the material (e.g. PETG in a storage meant for PLA). Spools you put on a slot yourself are not listed. Work through the list from the top and tap “Done” after each move. Greyed-out steps become possible once an earlier step has freed the slot.",
    done: "Done", noRoom: "no free slot", reorgEmpty: "Everything is in the right place.",
    offline: "Lost connection to the server", received: "Received", opened: "Opened", notOpened: "unopened",
    ago: (n) => n <= 0 ? L("today") : n < 60 ? Lp(n, "{0} day ago", "{0} days ago") : n < 730 ? L("{0} months ago", Math.round(n / 30.4)) : L("{0} years ago", (n / 365).toLocaleString(NUMLOC(), { maximumFractionDigits: 1 })),
    change: "change" },
};
// T(key): text from the table above, translated
const T = (k, ...a) => { const v = I18N.en[k] ?? k; return typeof v === "function" ? v(...a) : L(v); };
const cname = (o) => (LANG === "de" ? o.name_de : o.name_en) || o.color_name || "";
const STATUS = new Proxy({}, { get: (_, k) => T(k) });

let overview = null;   // data from /api/overview
let insights = null, dryOpen = false, shopOpen = false, usageOpen = true, ordOpen = false, ordOpenIds = [], ordEdit = new Set();
const SET = () => overview?.settings || { cabinets: [], low_remain_pct: 5 };
// "Reduce motion" (Options › Appearance, per device) or the system's setting: the class "calm" on <html> stops
// animations, transitions and the moving glass (style.css at the end; set before the first paint in index.html)
const SYS_CALM = matchMedia("(prefers-reduced-motion: reduce)");
const calmOn = () => document.documentElement.classList.contains("calm");
function applyCalm() {
  let on = SYS_CALM.matches;
  try { on = on || localStorage.getItem("calm") === "1"; } catch (e) {}
  document.documentElement.classList.toggle("calm", on);
  // the chosen spool (only for this device): its tile pulses (on unless switched off), the others are dimmed (off unless
  // switched on)
  let pulse = true, dim = false;
  try { pulse = localStorage.getItem("hlPulse") !== "0"; dim = localStorage.getItem("hlDim") === "1"; } catch (e) {}
  document.documentElement.classList.toggle("nopulse", !pulse);
  document.documentElement.classList.toggle("nodim", !dim);
  // with "Reduce motion" nothing pulses: that switch is greyed out and cannot be switched
  const p = document.getElementById("hlpulse");
  if (p) { p.disabled = on; p.checked = !on && pulse; p.closest(".optrow")?.classList.toggle("off", on); p.closest(".tgl")?.classList.toggle("off", on); }
}
SYS_CALM.addEventListener?.("change", applyCalm);
// element.animate() (sheets, lens, notes, intro …) ends at once while calm; whoever waits for .finished goes on
{
  const anim = Element.prototype.animate;
  Element.prototype.animate = function (k, o) {
    if (calmOn()) o = typeof o === "number" || o == null ? 1 : { ...o, duration: 1, delay: 0, endDelay: 0, iterations: 1 };
    return anim.call(this, k, o);
  };
}
// letters in slot codes: reserve prefix, back row, front row (German Ü/H/V, English RE/B/F, Spanish RE/T/D, French RE/A/D,
// Dutch RE/A/V)
const LET = () => SET().slot_letters || { res: "Ü", back: "H", front: "V" };
const LET_SETS = { de: { res: "Ü", back: "H", front: "V" }, en: { res: "RE", back: "B", front: "F" }, es: { res: "RE", back: "T", front: "D" },
  fr: { res: "RE", back: "A", front: "D" }, nl: { res: "RE", back: "A", front: "V" } };
// each letter can be picked on its own under Options › Set up storage (same list as settings.SLOT_CHOICES)
const LET_CHOICES = { res: ["Ü", "R", "RE", "RS"], back: ["H", "B", "T", "R", "A"], front: ["V", "F", "D"] };
const letSample = (l) => `${l.res}-S1 · S-1-3${l.back}`;
const letGerman = () => LET().res === "Ü" && LET().back === "H";
// currency: € $ £ CHF as buttons, any other symbol in a field. Catalog prices (Bambu Lab shop) are euros: with
// another currency they are not shown and not used, only the user's own prices count
const CURS = ["€", "$", "£", "CHF"];
// the currency symbol is free text: never let it carry markup into the many places that show prices
const CUR = () => String(SET().currency || "€").replace(/[<>&"'`\\]/g, "") || "€";
const euroOnly = () => !["€", "EUR"].includes(CUR().toUpperCase()) || STORE() !== "eu";   // the server counts "EUR" as euro too; catalog prices are the EU store's
const STORES = ["us", "ca", "eu", "uk", "au", "jp", "kr", "asia", "mx"];
const STORE = () => STORES.includes(SET().store) ? SET().store : "eu";
function curPick(cur) {
  const other = !CURS.includes(cur);
  return `<div class="curpick"><div class="seg on-always">${CURS.map((c) => `<button type="button" data-cur="${esc(c)}" class="${c === cur ? "on" : ""}">${esc(c)}</button>`).join("")}<button type="button" data-cur="" class="${other ? "on" : ""}">${L("Other")}</button></div>` +
    `<input class="curother${other ? "" : " off"}" maxlength="4" value="${other ? esc(cur) : ""}" placeholder="${esc(L("e.g. kr"))}" aria-label="${esc(L("Currency symbol"))}"></div>`;
}
const curVal = (box) => box.querySelector("[data-cur].on")?.dataset.cur || box.querySelector(".curother").value.trim() || "";
function curBind(box, onChange) {
  const inp = box.querySelector(".curother");
  box.querySelectorAll("[data-cur]").forEach((b) => (b.onclick = () => {
    box.querySelectorAll("[data-cur]").forEach((x) => x.classList.toggle("on", x === b));
    inp.classList.toggle("off", !!b.dataset.cur);
    if (!b.dataset.cur) { inp.focus(); if (!inp.value.trim()) return; }
    onChange?.(curVal(box));
  }));
  inp.onchange = () => { if (curVal(box)) onChange?.(curVal(box)); };
}
// ------------------------------------------------------------ country, Bambu Lab store and units
// the country suggests store, currency, date, time, decimal mark, paper and °C/°F; each can be changed on its own.
// The weight stays g/kg everywhere unless chosen (Bambu sells "1 kg" in the US too, slicers count in grams)
const EURO_C = "AT BE CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK".split(" ");
const EU_STORE = [...EURO_C, ..."BG CZ DK HU PL RO SE CH LI NO IS".split(" ")];
const COUNTRY_CUR = { GB: "£", US: "$", CA: "CA$", AU: "AU$", NZ: "NZ$", JP: "¥", KR: "₩", MX: "MX$", CH: "CHF", LI: "CHF", SE: "kr", NO: "kr", DK: "kr", IS: "kr",
  PL: "zł", CZ: "Kč", HU: "Ft", RO: "lei", BG: "лв", BR: "R$", IN: "₹", CN: "¥", TR: "₺", ZA: "R", IL: "₪", UA: "₴" };
const COUNTRIES = [...EU_STORE, ..."GB US CA AU NZ JP KR MX SG HK TW TH MY PH ID VN IN CN AE SA IL TR ZA BR AR CL CO UA".split(" ")];
const COUNTRY_TOP = "DE AT CH US GB FR ES IT NL CA AU".split(" ");
const STORE_NAMES = () => ({ us: L("United States"), ca: L("Canada"), eu: L("Europe"), uk: L("United Kingdom"), au: L("Australia"),
  jp: L("Japan"), kr: L("Korea"), asia: L("Asia"), mx: L("Mexico") });
const inList = (list, c) => list.split(" ").includes(c);
function countryDefaults(c) {
  return {
    store: EU_STORE.includes(c) ? "eu" : { US: "us", CA: "ca", GB: "uk", AU: "au", NZ: "au", JP: "jp", KR: "kr", MX: "mx" }[c] || "asia",
    currency: EURO_C.includes(c) ? "€" : COUNTRY_CUR[c] || "$",
    date_fmt: inList("US PH", c) ? "mdy/" : inList("DE AT CH LI CZ SK PL NO DK FI TR HR SI EE LV RO BG IS UA", c) ? "dmy." : inList("JP KR CN TW SE LT HU CA", c) ? "ymd-" : c === "NL" ? "dmy-" : "dmy/",
    time_fmt: inList("US CA AU NZ GB IN PH MX", c) ? "12" : "24",
    decimal: inList("US CA GB IE AU NZ JP KR CN TW HK SG MY TH PH IN MX IL", c) ? "." : ",",
    paper: inList("US CA MX PH CL CO", c) ? "letter" : "a4",
    temp_unit: c === "US" ? "f" : "c" };
}
const cName = (c) => { try { return new Intl.DisplayNames([LANG], { type: "region" }).of(c) || c; } catch (e) { return c; } };
// a first guess: Home Assistant's country (if connected), the browser's region, the currency, the language
function countryGuess(ha) {
  if (ha?.country && COUNTRIES.includes(ha.country)) return ha.country;
  const r = ((navigator.languages || [])[0] || navigator.language || "").split("-")[1]?.toUpperCase();
  if (r && COUNTRIES.includes(r)) return r;
  return { "£": "GB", CHF: "CH", $: "US" }[SET().currency] || { de: "DE", es: "ES", fr: "FR", nl: "NL" }[LANG] || "GB";
}
async function regionHint() { try { return await api("api/ha/region"); } catch (e) { return {}; } }
// the values a country suggests, Home Assistant's currency and °C/°F on top (its unit system is what the user set there)
function regionFor(c, ha) {
  const d = countryDefaults(c);
  if (ha?.country === c) { if (ha.currency) d.currency = { EUR: "€", USD: "$", GBP: "£", CHF: "CHF" }[ha.currency] || COUNTRY_CUR[c] || ha.currency; if (ha.temp) d.temp_unit = ha.temp; }
  return d;
}
function regionHtml() {
  const s = SET(), c = s.country || "", names = STORE_NAMES();
  const now = regNow(), seg = (k, items) => `<div class="seg on-always" role="group">${items.map(([v, t]) => `<button type="button" data-rk="${k}" data-rv="${esc(v)}" class="${String(now[k]) === v ? "on" : ""}">${t}</button>`).join("")}</div>`;
  const byName = (l) => l.map((k) => [k, cName(k)]).sort((a, b) => a[1].localeCompare(b[1], LOCALE));
  const copt = ([k, n]) => `<option value="${k}"${k === c ? " selected" : ""}>${esc(n)}</option>`;
  const dsamp = (f) => ({ "dmy.": "31.12.2026", "dmy/": "31/12/2026", "dmy-": "31-12-2026", "mdy/": "12/31/2026", "ymd-": "2026-12-31" }[f]);
  return `<div class="optrow"><span>${L("Country")}</span><select data-rsel="country" aria-label="${esc(L("Country"))}">${c ? "" : `<option value="" selected>–</option>`}
      <optgroup label="${esc(L("Frequent"))}">${byName(COUNTRY_TOP).map(copt).join("")}</optgroup>
      <optgroup label="${esc(L("All countries"))}">${byName(COUNTRIES.filter((k) => !COUNTRY_TOP.includes(k))).map(copt).join("")}</optgroup></select></div>
    <div class="optrow"><span>${L("Currency")}<small class="ohint regcurh">${esc(regCurHint())}</small></span><div class="regcur">${curPick(CUR())}</div></div>
    <div class="optrow"><span>${L("Bambu Lab store")}<small class="ohint">${L("Shop links and the QR codes on color labels lead there.")}</small></span><select data-rsel="store" aria-label="${esc(L("Bambu Lab store"))}">${STORES.map((k) =>
      `<option value="${k}"${k === STORE() ? " selected" : ""}>${esc(names[k])}</option>`).join("")}</select></div>
    <h4 class="reghead">${L("Units")}</h4>
    <div class="optrow"><span>${L("Weight")}</span>${seg("weight_unit", [["g", "g / kg"], ["oz", "oz / lb"]])}</div>
    <div class="optrow"><span>${L("Temperature")}</span>${seg("temp_unit", [["c", "°C"], ["f", "°F"]])}</div>
    <div class="optrow"><span>${L("Label paper")}</span>${seg("paper", [["a4", "A4"], ["letter", "US Letter"]])}</div>
    <h4 class="reghead">${L("Date and numbers")}</h4>
    <div class="optrow"><span>${L("Date format")}</span><select data-rsel="date_fmt" aria-label="${esc(L("Date format"))}">${["dmy.", "dmy/", "dmy-", "mdy/", "ymd-"].map((f) =>
      `<option value="${f}"${f === DATE_FMT() ? " selected" : ""}>${dsamp(f)}</option>`).join("")}</select></div>
    <div class="optrow"><span>${L("Time")}</span>${seg("time_fmt", [["24", "24 h"], ["12", "12 h"]])}</div>
    <div class="optrow"><span>${L("Decimal mark")}</span>${seg("decimal", [[",", "12.345,67"], [".", "12,345.67"]])}</div>`;
}
const regCurHint = () => euroOnly() ? L("Catalog prices are only there for the EU store in euro: your own prices count.") : L("Catalog prices are those of the EU store.");
// what is chosen now, by setting
const regNow = () => ({ country: SET().country || "", store: STORE(), weight_unit: WUNIT(), temp_unit: TUNIT(), paper: SET().paper === "letter" ? "letter" : "a4",
  date_fmt: DATE_FMT(), time_fmt: HOUR12() ? "12" : "24", decimal: DEC() });
// draws the form into box and saves each change at once; after() redraws what shows units (Options: the whole app).
// The form is built once, then only its values change: built again the glass switches lost their glide half-way
function drawRegion(box, after) {
  if (!box) return;
  box._after = after;
  if (box._lang === LANG && box.firstElementChild) return syncRegion(box);
  box._lang = LANG; box.innerHTML = regionHtml();
  const save = async (patch) => {
    try { overview.settings = await api("api/settings", { method: "PUT", body: patch }); if ("currency" in patch) await refresh(); }
    catch (e) { toast(tr(e.message)); }
    syncRegion(box); box._after?.();
  };
  box.querySelector('[data-rsel="country"]').onchange = async (e) => { const c = e.target.value; save({ country: c, ...regionFor(c, await regionHint()) }); };
  box.querySelectorAll('[data-rsel]:not([data-rsel="country"])').forEach((x) => (x.onchange = () => save({ [x.dataset.rsel]: x.value })));
  box.querySelectorAll("[data-rk]").forEach((b) => (b.onclick = () => {
    b.parentElement.querySelectorAll("[data-rk]").forEach((x) => x.classList.toggle("on", x === b));      // at once, not only when it is saved
    save({ [b.dataset.rk]: b.dataset.rv });
  }));
  curBind(box.querySelector(".regcur"), (c) => c && c !== CUR() && save({ currency: c }));
}
// the saved values into the form; what another setting changed (a new country) glides over too
function syncRegion(box) {
  const now = regNow(), glide = (b) => { const g = b.parentElement; if (b.classList.contains("on")) return; g.querySelectorAll(":scope > button").forEach((x) => x.classList.toggle("on", x === b)); placeSegKnob(g, b, true); };
  box.querySelectorAll("[data-rk]").forEach((b) => { if (String(now[b.dataset.rk]) === b.dataset.rv) glide(b); });
  box.querySelectorAll("[data-rsel]").forEach((x) => { if (x !== document.activeElement || x.value !== now[x.dataset.rsel]) x.value = now[x.dataset.rsel]; });
  const cur = CUR(), inp = box.querySelector(".curother"), known = CURS.includes(cur);
  if (inp !== document.activeElement) {
    glide([...box.querySelectorAll("[data-cur]")].find((b) => b.dataset.cur === (known ? cur : "")));
    inp.classList.toggle("off", known); inp.value = known ? "" : cur;
  }
  const h = box.querySelector(".regcurh"), t = regCurHint(); if (h.textContent !== t) h.textContent = t;
}
// change the letters of the slot codes (spools and history move along; printed labels keep the old codes).
// Asks first only when existing codes change: reserves with a new prefix, back rows with a new letter
async function setLetters(n, asked = false) {
  const o = LET();
  if (n.res === o.res && n.back === o.back && n.front === o.front) return true;
  const moves = !!SET().setup_done && ((n.res !== o.res && (SET().reserves || []).length > 0) || (n.back !== o.back && CABS().some((c) => c.depth === 2)));
  if (moves && !asked && !await ask(L("All slot codes get the new letters, e.g. {0}. Spools and history move along, a backup is made first. Labels you have printed still show the old codes: print them again afterwards.", letSample(n)),
    { title: L("Change slot codes?"), ok: L("Change") })) return false;
  try {
    const r = await api("api/slot_letters", { method: "POST", body: { letters: { res: n.res, back: n.back, front: n.front } } });
    await refresh(); drawCabEditor(); drawResEditor();
    toast(moves ? L("Slot codes changed ({0})", r.renamed) : L("Saved")); return true;
  } catch (e) { toast(tr(e.message)); return false; }
}
// under Set up storage (also in the assistant): how spools in the AMS and containers are handled
function drawStoreOpts() {
  const box = $("#storeopts"); if (!box || box.contains(document.activeElement)) return;
  const s = SET();
  box.innerHTML = `<h4>${L("Spools in the AMS")}</h4>
    <label class="tgl cerow"><span class="cerowt"><span>${withI(L("Spools in the AMS give their slot free"), ihelp(L("Example: 20 slots, 24 spools. While 4 spools are in the AMS, 4 others use their slots. When a spool comes out of the AMS, PixxelSpool suggests a free slot, or the reserve."), "amsfree"))}</span><small>${esc(L("Why? If you have fewer slots than spools: while a spool is in the AMS, another one can use its slot. When it comes out, PixxelSpool suggests a free slot (if all are taken, the reserve). Without it each spool keeps its slot."))}</small></span>
      <input type="checkbox" role="switch" id="amsfrees" ${s.ams_frees ? "checked" : ""}><span class="tglui" aria-hidden="true"></span></label>`;
  $("#amsfrees").onchange = async (e) => {
    await saveSettings({ ams_frees: e.target.checked });
    const n = overview.settings?.slots_freed;        // counts at once for the spools that are in the AMS already
    if (n) toast(n === 1 ? L("Saved. 1 slot is free now.") : L("Saved. {0} slots are free now.", n));
  };
  box.insertAdjacentHTML("beforeend", `<h4>${L("Order in the storage")}</h4>
    <label class="cerow"><span class="cerowt">${L("Colors within a line")}<small>${L("For new spools and when tidying up. By color: white, then yellow, orange, red … blue, green, then grey to black. By number: as the Bambu number on the label.")}</small></span>
      <select id="colororder"><option value="hue"${s.color_order !== "number" ? " selected" : ""}>${L("By color")}</option><option value="number"${s.color_order === "number" ? " selected" : ""}>${L("By Bambu number")}</option></select></label>`);
  $("#colororder").onchange = (e) => saveSettings({ color_order: e.target.value });
  drawConts();
}
// A–E: cans, dry boxes and vacuum bags. Saved right away (no "Apply" like the storages: they change no slot).
let contsDraft = null;
function drawConts() {
  const box = $("#contsbox") || $("#storeopts")?.appendChild(Object.assign(document.createElement("div"), { id: "contsbox" }));
  // not while someone types; a button keeps the focus after a click (Chrome), there it has to be drawn again
  if (!box || (box.contains(document.activeElement) && document.activeElement.matches("input:not([type=checkbox]), select"))) return;
  const list = contsDraft || CONTS(), plan = insights?.containers || {};
  const used = Object.fromEntries((plan.list || []).map((c) => [c.id, c.used]));
  const name = (sp) => `${esc(sp.line)} ${esc(cname(sp))}${sp.slot_id ? ` <span class="sub">${esc(sp.slot_id)}</span>` : ""}`;
  box.innerHTML = `<h4>${withI(L("Cans and boxes"), ihelp(L("An opened spool takes up moisture from the air and has to be dried at some point. In a closed can or box that takes longer. With desiccant (e.g. silica gel) or in a vacuum bag it stays dry. Enter here what you have, then PixxelSpool tells you which opened spools should go in first."), "cans"))}</h4>
    <p class="sub">${esc(L("Do you use cans, dry boxes or vacuum bags? Then PixxelSpool knows which spools stay dry and which should go in."))}</p>
    ${list.map((c, i) => `<div class="cabedit contedit" data-ci="${i}">
      <div class="cehead"><span class="cetitle"><b>${contIco(c)}${esc(contName(c))}</b><span class="sub">${c.name ? esc(contKind(c.kind)) + " · " : ""}${esc(c.count > 1 ? L("{0} × {1} spools", c.count, c.per) : Lp(c.per, "{0} spool", "{0} spools"))}${used[c.id] != null ? " · " + esc(L("{0} of {1} used", used[c.id], c.count * c.per)) : ""}</span></span>${ceDel(`data-cdel="${i}"`)}</div>
      <div class="cegrid">
        <label>${L("Kind")}${ceSeg("kind", c.kind, [["can", L("Can")], ["box", L("Dry box")], ["vacuum", L("Vacuum bag")]])}</label>
        <label>${L("Name")}<input data-cf="name" value="${esc(c.name || "")}" maxlength="24" placeholder="${esc(contKind(c.kind))}"></label>
        <label>${L("How many")}${ceStep('data-cf="count"', c.count || 1, 1, 99)}</label>
        <label>${L("Spools in each")}${ceStep('data-cf="per"', c.per || 1, 1, 20)}</label>
      </div>
      ${c.kind === "vacuum" ? "" : `<div class="celist">${ceRow('data-cf="desiccant"', c.desiccant, L("With desiccant"), L("Silica gel or the like: drying never becomes due. Without it, it takes twice as long."))}</div>
      ${c.desiccant ? `<div class="cegrid"><label>${L("Remind me to check the desiccant")}<select data-cf="check_weeks">${[0, 2, 4, 8, 12].map((w) => `<option value="${w}"${+c.check_weeks === w ? " selected" : ""}>${w ? esc(Lp(w, "every {0} week", "every {0} weeks")) : esc(L("never"))}</option>`).join("")}</select></label>
        ${c.id ? `<label>${L("Last checked")}<span class="contchk">${c.checked_at ? esc(fmtDay(parseDay(c.checked_at))) : "–"} <button type="button" class="small" data-cchk="${esc(c.id)}">${L("Checked today")}</button></span></label>` : ""}</div>` : ""}`}
    </div>`).join("")}
    <div class="actions contadd">${[["can", L("Add a can")], ["box", L("Add a dry box")], ["vacuum", L("Add a vacuum bag")]].map(([k, t]) =>
      `<button type="button" data-cadd="${k}">${contIco({ kind: k })}${esc(t)}</button>`).join("")}</div>
    ${list.length ? "" : `<p class="sub">${esc(L("You can add several, of different kinds."))}</p>`}
    ${(plan.put || []).length ? `<div class="contplan"><b>${L("Should go in first")}</b><span class="sub">${esc(L("Opened spools that suffer most from moisture and are rarely used. If one is already in there, tap “Lies inside”."))}</span>
      ${plan.put.map((sp) => `<div class="controw"><span>${name(sp)}</span><button type="button" class="small" data-cput="${sp.id}">${L("Lies inside")}</button></div>`).join("")}${plan.put.length > 1 ? `<div class="actions"><button type="button" class="small" id="contall">${L("All lie inside")}</button></div>` : ""}</div>` : ""}
    ${(plan.swap || []).length ? `<div class="contplan"><b>${L("Better swap")}</b><span class="sub">${esc(L("All full: the first one needs it more than the second one inside."))}</span>
      ${plan.swap.map((w) => `<div class="controw"><span>${name(w.in)} ⇄ ${name(w.out)}</span><button type="button" class="small" data-cswap="${w.in.id}:${w.out.id}">${L("Swap")}</button></div>`).join("")}</div>` : ""}`;
  ceSteppers(box);
  const save = async (d) => {
    contsDraft = d;
    try { overview.settings = await api("api/settings", { method: "PUT", body: { containers: d } }); contsDraft = null; insights = await api("api/insights").catch(() => insights); }
    catch (e) { toast(e.message); }
    drawConts();
  };
  const cur = () => JSON.parse(JSON.stringify(contsDraft || CONTS()));
  box.querySelectorAll("[data-ci] [data-seg]").forEach((b) => (b.onclick = () => {
    const d = cur(), i = +b.closest("[data-ci]").dataset.ci; d[i][b.dataset.seg] = b.dataset.v; save(d);
  }));
  box.querySelectorAll("[data-cf]").forEach((el) => (el.onchange = () => {
    const d = cur(), i = +el.closest("[data-ci]").dataset.ci, f = el.dataset.cf;
    d[i][f] = el.type === "checkbox" ? el.checked : f === "name" ? el.value : +el.value; save(d);
  }));
  box.querySelectorAll("[data-cdel]").forEach((b) => (b.onclick = () => { const d = cur(); d.splice(+b.dataset.cdel, 1); save(d); }));
  box.querySelectorAll("[data-cadd]").forEach((b) => (b.onclick = () =>
    save([...cur(), { kind: b.dataset.cadd, name: "", count: 1, per: 1, desiccant: b.dataset.cadd !== "vacuum", check_weeks: 0 }])));
  box.querySelectorAll("[data-cchk]").forEach((b) => (b.onclick = async () => {
    await api(`api/containers/${b.dataset.cchk}/checked`, { method: "POST" }).catch((e) => toast(e.message));
    overview.settings = await api("api/settings"); drawConts(); toast(L("Saved"));
  }));
  // note that these spools lie in a can or box, filling one after the other
  const putIn = async (ids) => {
    const room = (plan.list || []).filter((c) => c.kind !== "vacuum").map((c) => ({ id: c.id, n: c.capacity - c.used }));
    box.querySelectorAll("[data-cput], #contall").forEach((b) => (b.disabled = true));
    try {
      for (const id of ids) {
        const c = room.find((x) => x.n > 0); if (!c) break;
        await api(`api/spools/${id}/container`, { method: "POST", body: { container: c.id } }); c.n--;
      }
      toast(L("Saved"));
    } catch (e) { toast(tr(e.message)); }
    insights = await api("api/insights").catch(() => insights); drawConts();
  };
  box.querySelectorAll("[data-cput]").forEach((b) => (b.onclick = () => putIn([+b.dataset.cput])));
  $("#contall")?.addEventListener("click", () => putIn(plan.put.map((sp) => sp.id)));
  box.querySelectorAll("[data-cswap]").forEach((b) => (b.onclick = async () => {
    const [a, o] = b.dataset.cswap.split(":"), cid = (await api(`api/spools/${o}`)).container;
    await api(`api/spools/${o}/container`, { method: "POST", body: { container: "" } });
    await api(`api/spools/${a}/container`, { method: "POST", body: { container: cid } });
    insights = await api("api/insights"); drawConts(); toast(L("Saved"));
  }));
}
// the letters in the slot codes under Set up storage: one row per letter that is in use, with an example of this storage
function drawLetEdit() {
  const box = $("#letedit"); if (!box || box.contains(document.activeElement)) return;
  const l = LET(), cabs = cabDraft || CABS(), codes = cabs.map((c) => String(c.code || "").toUpperCase());
  const deep = cabs.find((c) => c.depth === 2 && +c.rows > 0 && +c.per_row > 0), res = (resDraft || SET().reserves || [])[0];
  const off = (k, v) => (k === "res" && codes.includes(v)) || (k === "back" && v === l.front) || (k === "front" && v === l.back);
  const row = (k, label, eg) => `<label class="cerow letrow"><span class="cerowt"><span>${label}</span><small>${esc(L("e.g. {0}", eg).replaceAll("-", "\u2011"))}</small></span><select data-let="${k}">${LET_CHOICES[k].map((v) =>
    `<option value="${esc(v)}"${v === l[k] ? " selected" : ""}${v !== l[k] && off(k, v) ? " disabled" : ""}>${esc(v)}</option>`).join("")}</select></label>`;
  box.hidden = !deep && !res; if (box.hidden) { box.innerHTML = ""; return; }
  box.innerHTML = `<h4>${L("Letters in slot codes")}</h4><div class="celist">${res ? row("res", L("Reserve"), `${l.res}-${res.code || "S"}1`) : ""}${
    deep ? row("back", L("Back row"), cabCode(deep, 1, SLOT_BACK + 1)) + row("front", L("Front row"), rowLab(deep, 1) + l.front) : ""}</div>`;
  box.querySelectorAll("[data-let]").forEach((s) => (s.onchange = async () => {
    const k = s.dataset.let;
    if (!await setLetters({ ...LET(), [k]: s.value })) s.value = LET()[k];
    s.blur(); drawLetEdit();
  }));
}
const CABS = () => SET().cabinets || [];
const cabOf = (key) => CABS().find((c) => c.key === key);
// #174: reserves without storage unit have names of their own too
const resOf = (key) => (SET().reserves || []).find((r) => r.key === key);
const cabName = (key) => cabOf(key)?.name ?? resOf(key)?.name ?? key;
const cabTitle = (key) => { const c = cabOf(key); return c ? c.name + (c.label ? " · " + c.label : "") : resOf(key)?.name ?? key; };
function rowLab(c, r) {
  if (c?.numbering !== "alpha") return String(r);
  let s = ""; for (let n = r; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s;
}
let panel = null;      // { kind, ... } what the side panel shows
let pick = null;       // { label, onPick(slotId) } while the user picks a slot
// #128/#131: one place per color in the storage. The storage slot that already holds sp's color (not counting the
// spools in the target slot), or null
// a storage with "several spools of one color" takes every spool of a color
const multiSlot = (sl) => !!sl && sl.kind === "cabinet" && CABS().some((c) => c.key === sl.cabinet && c.multi);
// slots kept for a color or a line (slot.lock from the overview)
const LOCK_ICO = `<svg class="lockico" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10V8a5 5 0 0 1 10 0v2h.5A2.5 2.5 0 0 1 20 12.5v6a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 18.5v-6A2.5 2.5 0 0 1 6.5 10zm2 0h6V8a3 3 0 0 0-6 0z"/></svg>`;
// locked for a whole line: the same lock, hollow (filled = for exactly one color)
const LOCK_LINE_ICO = `<svg class="lockico line" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><path d="M8 11V8a4 4 0 0 1 8 0v3"/><rect x="5" y="11" width="14" height="10" rx="2.2"/></svg>`;
const lockIco = (k) => k && !k.product ? LOCK_LINE_ICO : LOCK_ICO;
const slotById = (id) => overview?.slots.find((x) => x.id === id);
const lockName = (k) => k.product ? `${k.product.line} ${cname(k.product)}` : k.line || "";
const lockFits = (k, sp) => !k || (k.product ? k.product.id === sp.product_id : k.line_id === sp.line_id);
// a spool goes onto a slot kept for something else: "unlock" (freed first) or null (cancelled)
async function askLock(sl, sp, defer = false) {
  // locked means locked: only the color or line it is kept for goes there; the way out is to unlock it
  const v = await ask(L("{0} is locked for {1}.", sl.id, lockName(sl.lock)) + " " + (sl.lock.product ? L("Only this color goes there.") : L("Only spools of {0} go there.", sl.lock.line || "")),
    { title: L("Slot is locked"), ok: L("Unlock and put it there"), cls: "stack" });
  // defer (Move mode): the lock is only lifted with "Apply", so "Discard" keeps it
  if (v) { if (!defer) await api("api/slots/lock", { method: "POST", body: { slots: [sl.id], for: null } }); delete sl.lock; return "unlock"; }
  return null;
}
// a spool on the slot locked for its color stays there: true once the lock is lifted, false = cancelled
// a lock from the storage option "fixed slots" (auto) just goes along, as before
async function askKept(sl, sp, defer = false) {
  if (!(sl?.kind === "cabinet" && !sl.lock?.auto && sl.lock?.product?.id === sp.product_id)) return true;
  if (!await ask(L("{0} is locked for {1}. The spool stays where it is.", sl.id, `${sp.line} ${cname(sp)}`), { title: L("Slot is locked"), ok: L("Unlock and move"), cls: "stack" })) return false;
  if (defer) return "unlock";
  await api("api/slots/lock", { method: "POST", body: { slots: [sl.id], for: null } }); delete sl.lock; return true;
}
// true = go on (with force), false = go on as usual, null = cancelled. other: the spool there, for a swap: a lock for
// its own color goes along with it
async function lockOk(slotId, sp, other = null, defer = null) {
  const sl = slotById(slotId); if (!sl?.lock || lockFits(sl.lock, sp)) return false;
  // the other color's lock goes along to the slot of sp, unless that one stays locked for a line or a third color (server: swap_spools)
  // (a lock from the option "lock" only goes into a storage with that option)
  const home = slotById(sp.slot_id), own = home?.lock;
  if (other && sp.in_cabinet && sl.lock.product?.id === other.product_id && (!own || [sp.product_id, other.product_id].includes(own.product?.id))
      && (!sl.lock.auto || CABS().find((c) => c.key === home?.cabinet)?.lock)) return false;
  const v = await askLock(sl, sp, !!defer); if (v === "unlock" && defer) defer.push(slotId);
  return v === null ? null : v === "force";
}
// lock the slots of these spools: for the color, for the line, or unlock them
async function lockDialog(spools) {
  const s = spools[0], one = spools.length === 1, locks = spools.map((x) => slotById(x.slot_id)?.lock), any = locks.some(Boolean), k = one ? locks[0] : null;
  const v = await ask(one ? L("What may go onto {0} from now on? The slot waits for it, even when this spool is empty.", s.slot_id)
    : L("What may go onto these {0} slots from now on? They wait for it, even when the spools are empty.", spools.length),
    // not locked yet: both ways look the same; locked: the current one is marked (filled lock = one color, hollow = the line)
    { title: L(one ? "Lock slot" : "Lock slots"), cls: "stack", choices: [
      { label: one ? L("Only {0}", `${s.line} ${cname(s)}`) : L("Only the same color each"), value: "color", on: !!k?.product, ico: LOCK_ICO },
      { label: one ? L("Every color of {0}", s.line) : L("Every color of the same line"), value: "line", on: !!(k && !k.product), ico: LOCK_LINE_ICO },
      ...(any ? [{ label: L("Unlock"), value: "off", danger: true }] : [])] });
  if (!v) return false;
  const what = v === "color" ? "color" : v === "line" ? "line" : null;
  await api("api/slots/lock", { method: "POST", body: { slots: spools.map((x) => x.slot_id), for: what } });
  await refresh();
  toast(what ? Lp(spools.length, "{0} slot locked", "{0} slots locked") : Lp(spools.length, "{0} slot unlocked", "{0} slots unlocked"));
  return true;
}
// an empty locked slot was tapped: what it waits for
async function lockedSlot(sl) {
  const k = sl.lock, p = k.product, listed = p && (insights?.shopping?.noted || []).find((x) => x.id === p.id);
  const reserve = p && overview.slots.filter((x) => x.kind !== "cabinet").flatMap((x) => x.spools).find((x) => x.product_id === p.id && x.status === "stored");
  const v = await ask(`<div class="lockwhat">${p ? sw(p) : LOCK_LINE_ICO}<b>${esc(p ? lockName(k) : L("Every color of {0}", k.line))}</b></div>
    <p class="sub">${esc(reserve ? L("There is a spool of it in the reserve ({0}).", reserve.slot_id) : listed ? L(listed.state === "ordered" ? "A spool of it is on the way." : "It is on your shopping list.") : L("The slot waits for the next spool of it."))}</p>`,
    { block: true, cls: "simple stack", title: L("{0} is locked", sl.id), ok: reserve ? L("Move it here") : L("Got it"), noCancel: !reserve, cancel: L("Got it"),
      extra: [...(p && !listed && !reserve ? [{ label: L("Put on the shopping list"), value: "shop" }] : []), { label: L("Unlock the slot"), value: "off" }] });
  try {
    if (v === "off") { await api("api/slots/lock", { method: "POST", body: { slots: [sl.id], for: null } }); await refresh(); toast(Lp(1, "{0} slot unlocked", "{0} slots unlocked")); }
    else if (v === "shop") { insights = await api("api/shoplist", { method: "POST", body: { product_id: p.id, on: true } }); drawInsights(); toast(L("On the shopping list")); }
    else if (v === true && reserve) { showSpool(await api(`api/spools/${reserve.id}/move`, { method: "POST", body: { slot_id: sl.id } })); toast(T("movedTo", sl.id)); }
  } catch (e) { toast(tr(e.message)); }
}
function colorClash(sp, slotId, otherId) {
  const to = overview?.slots.find((x) => x.id === slotId);
  if (!to || to.kind !== "cabinet" || multiSlot(to)) return null;
  const hs = overview.slots.filter((x) => x.kind === "cabinet" && x.id !== slotId)
    .find((x) => x.spools.some((o) => o.product_id === sp.product_id && o.id !== sp.id && o.id !== otherId));
  const holder = hs?.spools.find((o) => o.product_id === sp.product_id);
  return holder ? { hs, holder } : null;
}
// "here" (the other spool goes to the reserve), "swap" or null (cancelled)
function askColorClash(sp, c, slotId) {
  return ask(L("A spool of {0} is already on {1}. Each color has one place in the storage, more spools go in the reserve.", `${sp.line} ${cname(sp)}`, c.hs.id), {
    title: L("Color already in the storage"), ok: L("Put it here, {0} goes to the reserve", c.hs.id),
    extra: c.hs.id === slotId ? [] : [{ label: L("Swap with {0}", c.hs.id), value: "swap" }] }).then((v) => (v === "swap" ? "swap" : v ? "here" : null));
}

async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { "Content-Type": "application/json" }, ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.login) { showLogin(); return new Promise(() => {}); }   // signed out: stop here, the page reloads after sign-in
  if (!res.ok) throw new Error(tr(data.error || data.detail || res.statusText));
  return data;
}
// ------------------------------------------------------------ app password: sign-in screen
const PI_RESET = "cd ~/pixxelspool && .venv/bin/python -m filament_tool.auth reset";
// where PixxelSpool runs ("pi", "windows", "mac", "desktop"): from the overview, or from /api/auth before signing in
let authHost = "";
const hostKind = () => overview?.host?.kind || authHost;
// how to remove a forgotten password without the recovery code: only the way that fits this platform
function resetHelp() {
  const k = hostKind();
  const pi = `<p class="sub">${L("On the Raspberry Pi, enter this in the terminal. It removes the password, your data stays as it is:")}</p><code>${esc(PI_RESET)}</code>`;
  const win = `<p class="sub">${L("Windows app: right-click the PixxelSpool icon next to the clock › “Reset password”.")}</p>`;
  const mac = `<p class="sub">${L("Mac app: click the PixxelSpool icon in the menu bar › “Reset password”.")}</p>`;
  const ha = `<p class="sub">${L("Home Assistant app: in Home Assistant open Settings › Apps › PixxelSpool › Configuration, switch on “Reset password” and restart the app. The password is removed, your data stays as it is.")}</p>`;
  return k === "pi" ? pi : k === "windows" ? win : k === "mac" ? mac : k === "haapp" ? ha : pi + win + mac;
}
// ------------------------------------------------------------ passkeys (WebAuthn): browsers allow them only on HTTPS or localhost
const passkeyOK = () => window.isSecureContext && !!window.PublicKeyCredential && !!navigator.credentials;
const b64u = {
  dec: (s) => { s = String(s).replace(/-/g, "+").replace(/_/g, "/"); return Uint8Array.from(atob(s + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0)).buffer; },
  enc: (buf) => { let t = ""; new Uint8Array(buf).forEach((b) => { t += String.fromCharCode(b); }); return btoa(t).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); },
};
function pkError(e) {   // the browser's own errors are technical: say it in plain words
  if (e?.name === "NotAllowedError" || e?.name === "AbortError") return new Error(L("Passkey cancelled or not allowed."));
  if (e?.name === "InvalidStateError") return new Error(L("This device already has a passkey for PixxelSpool."));
  if (e?.name === "SecurityError") return new Error(L("Passkeys only work on the secure HTTPS address."));
  return e instanceof Error ? e : new Error(String(e));
}
async function pkCreate(o) {   // options from the server (JSON) -> new passkey -> JSON for the server
  const pk = { ...o, challenge: b64u.dec(o.challenge), user: { ...o.user, id: b64u.dec(o.user.id) },
    excludeCredentials: (o.excludeCredentials || []).map((c) => ({ ...c, id: b64u.dec(c.id) })) };
  let c; try { c = await navigator.credentials.create({ publicKey: pk }); } catch (e) { throw pkError(e); }
  return { id: c.id, rawId: b64u.enc(c.rawId), type: c.type, authenticatorAttachment: c.authenticatorAttachment || undefined,
    clientExtensionResults: c.getClientExtensionResults?.() || {},
    response: { clientDataJSON: b64u.enc(c.response.clientDataJSON), attestationObject: b64u.enc(c.response.attestationObject),
      transports: c.response.getTransports?.() || [] } };
}
async function pkGet(o) {
  const pk = { ...o, challenge: b64u.dec(o.challenge), allowCredentials: (o.allowCredentials || []).map((c) => ({ ...c, id: b64u.dec(c.id) })) };
  let c; try { c = await navigator.credentials.get({ publicKey: pk }); } catch (e) { throw pkError(e); }
  return { id: c.id, rawId: b64u.enc(c.rawId), type: c.type, authenticatorAttachment: c.authenticatorAttachment || undefined,
    clientExtensionResults: c.getClientExtensionResults?.() || {},
    response: { clientDataJSON: b64u.enc(c.response.clientDataJSON), authenticatorData: b64u.enc(c.response.authenticatorData),
      signature: b64u.enc(c.response.signature), userHandle: c.response.userHandle ? b64u.enc(c.response.userHandle) : undefined } };
}
async function jpost(url, body) {   // fetch without the sign-in handling of api() (used on the sign-in screen)
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(tr(d.error || r.statusText));
  return d;
}
function pkDeviceName() {   // a first guess for the passkey's name, the user can change it
  const ua = navigator.userAgent;
  return /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? "iPad"
    : /Android/.test(ua) ? "Android" : /Macintosh/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "Passkey";
}
function showLogin(recover = false) {
  let el = $("#login");
  if (el && !recover && el.dataset.mode) return;   // already shown: a background request must not throw the user out of "Forgot password?"
  if (!el) { el = document.createElement("div"); el.id = "login"; el.className = "login"; document.body.append(el); }
  document.body.classList.add("locked"); document.body.classList.remove("booting");
  el.dataset.mode = recover ? "recover" : "login";
  el.innerHTML = `<form class="logincard" autocomplete="on">
      <div class="lgbrand"><img class="logo" src="static/logo.svg?v=5" alt="">
        <h1><span class="wordmark" translate="no">Pi<span class="xx"><span>x</span><span>x</span></span>elSpool</span></h1></div>
      ${recover ? `<p class="sub">${L("Enter the recovery code you wrote down when you set the password, and choose a new password.")}</p>
        <label class="lgfield"><span>${L("Recovery code")}</span><input id="lgcode" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>
        <label class="lgfield"><span>${L("New password")}</span><input id="lgpw" type="password" autocomplete="new-password"></label>
        <button class="primary" type="submit">${L("Set new password")}</button>
        <details class="lgpi"><summary>${L("No code at hand?")}</summary>
          <div id="lgreset">${resetHelp()}</div></details>
        <button type="button" class="linkbtn" id="lgback">${L("Back to sign-in")}</button>`
      : `<p class="sub">${L("Please enter the password.")}</p>
        <input id="lgpw" type="password" autocomplete="current-password" aria-label="${esc(L("Password"))}">
        <label class="check"><input type="checkbox" id="lgkeep" checked> ${L("Stay signed in on this device")}</label>
        <button class="primary" type="submit">${L("Sign in")}</button>
        <div id="lgpk" hidden></div>
        <button type="button" class="linkbtn" id="lgforgot">${L("Forgot password?")}</button>`}
      <p class="msg err" id="lgmsg" hidden></p>
    </form>`;
  const f = el.querySelector("form"), msg = $("#lgmsg");
  setTimeout(() => (recover ? $("#lgcode") : $("#lgpw")).focus(), 50);
  if (recover && !hostKind()) fetch("api/auth").then((r) => r.json()).then((d) => {   // signed out: no overview yet
    authHost = d.host || ""; const box = $("#lgreset"); if (box && authHost) box.innerHTML = resetHelp();
  }).catch(() => {});
  if (!recover) fetch("api/auth").then((r) => r.json()).then((d) => {   // passkey button only when some are saved
    authHost = d.host || authHost;
    if (d.sidebar) {    // #194: no cookie in Home Assistant's sidebar, PixxelSpool remembers the HA user instead
      const keep = $("#lgkeep")?.closest("label");
      if (keep) keep.outerHTML = `<p class="sub">${L("In Home Assistant you sign in here only once: PixxelSpool then remembers your Home Assistant user.")}</p>`;
    }
    const box = $("#lgpk"); if (!box || !d.passkeys || !d.passkey_lib) return;
    box.hidden = false;
    if (!passkeyOK()) { box.innerHTML = `<p class="sub">${authHost === "haapp" ? L("Passkeys only work on a secure HTTPS address. Here, please use the password.") : L("Passkeys only work on the secure HTTPS address (e.g. via Tailscale). Here, please use the password.")}</p>`; return; }
    box.innerHTML = `<button type="button" class="lgpkbtn" id="lgpkbtn">${L("Sign in with passkey")}</button>`;
    $("#lgpkbtn").onclick = async () => {
      msg.hidden = true; const b = $("#lgpkbtn"); b.disabled = true;
      try {
        const o = await jpost("api/auth/passkey/options");
        const credential = await pkGet(o.options);
        await jpost("api/auth/passkey/login", { ticket: o.ticket, credential, remember: $("#lgkeep")?.checked !== false });
        location.reload();
      } catch (err) { msg.textContent = err.message; msg.hidden = false; b.disabled = false; }
    };
  }).catch(() => {});
  const brand = el.querySelector(".lgbrand"), hop = () => { brand.classList.remove("hop"); void brand.offsetWidth; brand.classList.add("hop"); };
  if (!recover) setTimeout(hop, 350);                 // the two x greet once, and again on every tap or click on the logo
  brand.addEventListener("click", hop);
  $("#lgforgot")?.addEventListener("click", () => showLogin(true));
  $("#lgback")?.addEventListener("click", () => { el.dataset.mode = ""; showLogin(false); });
  f.onsubmit = async (e) => {
    e.preventDefault(); msg.hidden = true;
    const btn = f.querySelector("button[type=submit]"); btn.disabled = true;
    try {
      const url = recover ? "api/auth/recover" : "api/auth/login";
      const body = recover ? { code: $("#lgcode").value, password: $("#lgpw").value } : { password: $("#lgpw").value, remember: $("#lgkeep")?.checked !== false };
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(tr(d.error || r.statusText));
      if (recover && d.code) await showRecoveryCode(d.code);
      location.reload();
    } catch (err) { msg.textContent = err.message; msg.hidden = false; btn.disabled = false; $("#lgpw").select(); }
  };
}
// the recovery code is shown exactly once: copy it, write it down, print it
function showRecoveryCode(code) {
  return ask(`<div class="cabhelp"><p>${L("If you ever forget the password, this code lets you set a new one. It is shown only now – write it down or print it and keep it somewhere safe.")}</p>
      <div class="rcode" translate="no">${esc(code)}</div>
      <p class="sub">${L(hostKind() === "pi" ? "Without the code, the password can only be removed on the Raspberry Pi itself (terminal)."
        : hostKind() === "windows" ? "Without the code, the password can only be removed in the Windows app (PixxelSpool icon next to the clock)."
        : hostKind() === "mac" ? "Without the code, the password can only be removed in the Mac app (PixxelSpool icon in the menu bar)."
        : hostKind() === "haapp" ? "Without the code, the password can only be removed in Home Assistant (Settings › Apps › PixxelSpool › Configuration › “Reset password”)."
        : "Without the code, the password can only be removed on the Pi itself (terminal) or in the Windows or Mac app.")}</p></div>`,
    { title: L("Your recovery code"), block: true, noCancel: true, ok: L("I've written it down"),
      extra: [{ label: L("Copy"), value: "copy" }, { label: L("Print"), value: "print" }] }).then((v) => {
    if (v === "copy") { copyText(code); return showRecoveryCode(code); }
    if (v === "print") {
      const w = window.open("", "_blank");
      if (w) { w.document.write(`<title>PixxelSpool</title><body style="font-family:system-ui;padding:40px"><h2>PixxelSpool – ${esc(L("Your recovery code"))}</h2><p style="font:700 28px ui-monospace,monospace;letter-spacing:.08em">${esc(code)}</p><p>${esc(new Date().toLocaleDateString(LOCALE))}</p></body>`); w.document.close(); w.print(); }
      return showRecoveryCode(code);
    }
  });
}
// ⓘ: a short explanation on tap (#182, options). text is already translated; sketch = key in SKETCHES (a small picture)
// a label with its ⓘ: the last word and the ⓘ stay on one line, it never wraps alone
const withI = (label, btn) => { const i = label.lastIndexOf(" "); return `${label.slice(0, i + 1)}<span class="ihn">${label.slice(i + 1)}${btn}</span>`; };
// not a real button: it also stands inside buttons (e.g. a segment) and inside labels. There a click on the row goes to the
// first button or field in it, so with a button here the switch in that row could not be turned on
const ihelp = (text, sketch = "") => `<span role="button" tabindex="0" class="ihelp" aria-label="${esc(L("Explanation"))}" data-ihelp="${esc(text)}"${sketch ? ` data-sketch="${esc(sketch)}"` : ""}>ⓘ</span>`;
document.addEventListener("keydown", (e) => {
  if ((e.key === "Enter" || e.key === " ") && e.target.matches?.("span.ihelp")) { e.preventDefault(); e.stopPropagation(); e.target.click(); }
}, true);
// labels around a stepper, a segment or a small button: a click on the words must not press the first button in there
// (minus, the first choice); it goes to the field if there is one
document.addEventListener("click", (e) => {
  const l = e.target.closest?.("label"); if (!l || l.control?.tagName !== "BUTTON" || e.target.closest("button, a, input, select, textarea")) return;
  e.preventDefault(); l.querySelector("input:not([type=checkbox]), select, textarea")?.focus();
});
// small sketches in the style of the tour: a spool is a coloured circle with a hub, storages are rounded boxes
const skSp = (x, y, c, r = 9) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/><circle cx="${x}" cy="${y}" r="${r * .65}" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="1"/><circle cx="${x}" cy="${y}" r="${r * .34}" fill="var(--card)"/>`;
const skBox = (x, y, w, h, t = "", dash = false) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="currentColor" fill-opacity="${dash ? 0 : .05}" stroke="currentColor" stroke-opacity=".35" stroke-width="1.4"${dash ? ' stroke-dasharray="4 3"' : ""}/>` +
  (t ? `<text x="${x + w / 2}" y="${y - 4}" font-size="8.5" font-weight="700" text-anchor="middle" fill="currentColor">${esc(t)}</text>` : "");
const skHole = (x, y) => `<circle cx="${x}" cy="${y}" r="9" fill="none" stroke="currentColor" stroke-opacity=".4" stroke-dasharray="3 2"/>`;      // a free slot
const skArrow = (x1, y1, x2, y2) => `<path d="M${x1} ${y1} Q ${(x1 + x2) / 2} ${Math.min(y1, y2) - 16} ${x2} ${y2}" fill="none" stroke="var(--accent)" stroke-width="1.6" stroke-linecap="round" marker-end="url(#skA)"/>`;
const SK_DEFS = `<defs><marker id="skA" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L8 4L0 8z" fill="var(--accent)"/></marker></defs>`;
const sk = (body, h = 86) => `<svg viewBox="0 0 300 ${h}" aria-hidden="true">${SK_DEFS}${body}</svg>`;
const SKD = {       // a spool lying open under drops, or in a closed can (with a bag of desiccant)
  sp: (x, y, c) => `<circle cx="${x}" cy="${y}" r="10.5" fill="${c}"/><circle cx="${x}" cy="${y}" r="6.6" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="1.2"/><circle cx="${x}" cy="${y}" r="3.6" fill="var(--card)"/>`,
  drop: (x, y) => `<path d="M${x} ${y}c1.9 2.5 3 4 3 5.5a3 3 0 0 1-6 0c0-1.5 1.1-3 3-5.5z" fill="var(--accent)"/>`,
  open: (c) => `<path d="M7 38.5h30" stroke="currentColor" stroke-opacity=".4" stroke-width="2" stroke-linecap="round"/>${SKD.sp(22, 27, c)}${SKD.drop(7, 11)}${SKD.drop(20, 3)}${SKD.drop(36, 9)}`,
  can: (c, bag) => `<rect x="6" y="12" width="32" height="28" rx="6" fill="currentColor" fill-opacity=".07" stroke="currentColor" stroke-opacity=".45" stroke-width="1.6"/><rect x="3.5" y="6.5" width="37" height="6.5" rx="3.2" fill="currentColor" fill-opacity=".45"/>${SKD.sp(22, 27, c)}${
    bag ? `<rect x="25" y="28" width="11.5" height="10.5" rx="2.2" fill="#fff" stroke="var(--card)" stroke-width="1.4"/>${[[28.4, 31.6], [33, 31.6], [30.7, 34.9]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.2" fill="#2f6fdb"/>`).join("")}` : ""}`,
};
const skDry = (rows) => { const w = +SET().dry_weeks_dry || 4;
  return `<div class="skdry"><div class="skdh">${esc(L("Example PETG: drying is due after"))}</div>${rows.map(([cls, pic, name, x, pct]) => `<div class="skdr ${cls}"><svg viewBox="0 0 44 44" aria-hidden="true">${pic}</svg>
      <div><span class="skdn"><b>${esc(name)}</b><span>${esc(x ? L("{0} weeks", w * x) : L("never due"))}</span></span><i class="skdb"><i style="width:${pct}%"></i></i></div></div>`).join("")}</div>`; };
const SKETCHES = {
  get mats() { return sk(skBox(8, 16, 112, 62, L("Everything")) + skSp(36, 48, "#e5483e") + skSp(64, 48, "#f4c430") + skSp(92, 48, "#3fae5a") +
    skBox(180, 16, 112, 62, "PETG · TPU") + skHole(208, 48) + skSp(236, 48, "#18a7b5") + skSp(264, 48, "#8b4fd8") + skSp(150, 48, "#18a7b5") + `<path d="M163 48h29" fill="none" stroke="var(--accent)" stroke-width="1.6" stroke-linecap="round" marker-end="url(#skA)"/>`); },
  get reserve() { return sk(skBox(8, 16, 150, 62, L("Storage")) + skSp(38, 48, "#2f6fdb") + skSp(68, 48, "#e5483e") + skSp(98, 48, "#f4c430") +
    skBox(186, 16, 106, 62, L("Reserve"), true) + `<rect x="206" y="52" width="40" height="9" rx="3" fill="#2f6fdb"/><rect x="206" y="40" width="40" height="9" rx="3" fill="#2f6fdb" opacity=".7"/>` + skArrow(42, 35, 226, 36)); },
  get amsfree() { return sk(skBox(8, 34, 160, 46) + `<text x="12" y="29" font-size="8.5" font-weight="700" fill="currentColor">${esc(L("Storage"))}</text>` + `<rect x="200" y="6" width="92" height="30" rx="7" fill="currentColor" fill-opacity=".08" stroke="currentColor" stroke-opacity=".45"/><text x="268" y="25" font-size="9" font-weight="700" text-anchor="middle" fill="currentColor">AMS</text>` +
    skHole(40, 58) + skArrow(50, 48, 208, 22) + skSp(222, 21, "#e5483e", 8) + skSp(132, 58, "#8b4fd8") + `<path d="M120 66 Q 86 80 52 66" fill="none" stroke="var(--accent)" stroke-width="1.6" marker-end="url(#skA)"/>`); },
  // the same storage twice: with the line across it, and its two parts next to each other
  get line() {
    const row = (x, y, d, r, cs) => cs.map((c, k) => skSp(x + k * d, y, c, r)).join(""), A = ["#e5483e", "#f4c430", "#3fae5a"], B = ["#2f6fdb", "#f06292", "#e5483e"], P = ["#18a7b5", "#8b4fd8"];
    const t = (x, y, v, mid = false) => `<text x="${x}" y="${y}" font-size="9" font-weight="700" fill="currentColor"${mid ? ' text-anchor="middle"' : ""}>${v}</text>`;
    const shelf = (x, y, w) => `<path d="M${x} ${y}h${w}" stroke="currentColor" stroke-opacity=".25" stroke-width="1.2"/>`;
    const cap = (x, v) => `<text x="${x}" y="100" font-size="9" text-anchor="middle" fill="currentColor" fill-opacity=".7">${esc(v)}</text>`;
    return sk(skBox(6, 14, 92, 70) + row(26, 26, 26, 7.5, A) + shelf(6, 37.5, 92) + row(26, 48.5, 26, 7.5, B) + row(26, 73, 26, 7.5, P) +
      `<path d="M2 61h100" stroke="var(--accent)" stroke-width="2.4" stroke-linecap="round"/>` + t(106, 41, "PLA") + t(106, 76, "PETG") + cap(52, L("One storage")) +
      skBox(156, 14, 64, 47) + row(170, 26, 18, 6.5, A) + shelf(156, 37.5, 64) + row(170, 48.5, 18, 6.5, B) + skBox(232, 14, 64, 23.5) + row(246, 26, 18, 6.5, P) +
      `<path d="M226 10v55" stroke="var(--accent)" stroke-width="2.4" stroke-linecap="round"/>` + t(188, 76, "PLA", true) + t(264, 76, "PETG", true) + cap(226, L("On a wide screen")), 106);
  },
  // bars on one scale: how long an opened spool lasts until it should be dried (the weeks are the user's own setting)
  get dry() { return skDry([["open", SKD.open("#e5483e"), L("Open"), 1, 50], ["dry", SKD.can("#18a7b5"), L("Dry place"), 2, 100]]); },
  get cans() { return skDry([["open", SKD.open("#e5483e"), L("Lies open"), 1, 25], ["dry", SKD.can("#f4a020"), L("In a can or box"), 2, 50], ["never", SKD.can("#18a7b5", true), L("With desiccant inside"), 0, 100]]); },
};
const IHELP_FILL = {};                          // explanations with something to choose in them: name -> HTML (data-fill at the ⓘ)
let ihelpAt = null;                              // the ⓘ the open explanation belongs to
function ihelpClose() { $("#ihelpPop")?.remove(); ihelpAt = null; }
// the name of what is explained: the text the ⓘ stands behind
function ihelpTitle(b) {
  const c = (b.closest(".ihn") || b).parentElement?.cloneNode(true); if (!c) return "";
  c.querySelectorAll("button, .ihelp, .sub, small, svg, input, select").forEach((x) => x.remove());
  const t = c.textContent.replace(/\s+/g, " ").trim(); return t.length > 1 && t.length < 60 ? t : "";
}
// a touch or click anywhere else closes what is open. On pointerdown: Safari on the iPhone sends no click for a tap on an empty area
addEventListener("pointerdown", (e) => {
  const t = e.target.closest ? e.target : document.body;
  if (!t.closest("#ihelpPop, .ihelp")) ihelpClose();
  if (!t.closest("#stats")) $("#stats")?.classList.remove("open");
  if (!t.closest("#bell")) $("#bell")?.classList.remove("open");
  document.querySelectorAll(".moremenu > .menu[data-on]").forEach((m) => { if (!m.parentElement.contains(t)) menuShow(m, false); });
  if (!t.closest(".phpt")) document.querySelectorAll(".phtip:not([hidden])").forEach((x) => { x.hidden = true; x.parentElement.querySelectorAll(".phpt.on").forEach((g) => g.classList.remove("on")); });
}, { capture: true, passive: true });
document.addEventListener("click", (e) => {
  const b = e.target.closest?.(".ihelp"), open = $("#ihelpPop");
  if (open && (!e.target.closest?.("#ihelpPop") || e.target.closest("[data-ihx]"))) { ihelpClose(); if (e.target.closest("[data-ihx]")) { e.preventDefault(); e.stopPropagation(); return; } }
  if (!b) return;
  e.preventDefault(); e.stopPropagation();      // inside a label or a tappable row: only the explanation opens
  if (open && open.dataset.for === b.dataset.ihelp) return;   // second tap closes it
  const p = document.createElement("div"); p.id = "ihelpPop"; p.className = "ihelppop"; p.dataset.for = b.dataset.ihelp; p.setAttribute("role", "note"); ihelpAt = b;
  p.innerHTML = `<div class="ihhead"><b>${esc(ihelpTitle(b) || L("Explanation"))}</b><button type="button" class="sheetx" data-ihx aria-label="${esc(L("Close"))}">×</button></div>${b.dataset.sketch && SKETCHES[b.dataset.sketch] ? `<div class="ihsk">${SKETCHES[b.dataset.sketch]}</div>` : ""}${b.dataset.fill ? `<div class="ihfill">${IHELP_FILL[b.dataset.fill](b)}</div>` : `<p>${esc(b.dataset.ihelp)}</p>`}`;
  document.body.append(p); ihelpPlace();
}, true);
function ihelpPlace() {
  const p = $("#ihelpPop"), b = ihelpAt; if (!p || !b) return;
  const r = b.getBoundingClientRect(), w = Math.min(340, innerWidth - 16);
  p.style.width = w + "px"; p.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + "px";
  const below = r.bottom + 6, h = p.offsetHeight;
  p.style.top = (below + h > innerHeight - 8 && r.top - h - 6 > 8 ? r.top - h - 6 : below) + scrollY + "px";
}
document.addEventListener("keydown", (e) => { if (e.key === "Escape") ihelpClose(); });
// Esc ends the sort mode (like "Cancel") and selecting spools, not while a dialog or an explanation is open, nor while tidying up
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.target.closest?.("input, textarea, select")) return;
  if (document.querySelector(".dlgwrap, #ihelpPop, #stats.open, #bell.open")) return;
  if (selMode) { e.preventDefault(); selMode = false; sel.clear(); pick = null; markPick(); markSel(); return; }
  if (!SORT.on || tidyMode() === 3) return;
  e.preventDefault(); sortEnd(false);
}, true);
// also when the list or window around the ⓘ scrolls, not only the page
addEventListener("scroll", (e) => { if (ihelpAt && (e.target === document || !ihelpAt.isConnected || e.target.contains(ihelpAt))) ihelpClose(); }, { capture: true, passive: true });

function toast(text, action = null, ms = 0) {   // action: { label, run } adds a button (e.g. "Undo") and keeps it longer; ms: how long
  const t = $("#toast"); t.textContent = text; t.hidden = false;
  if (action) {
    const b = Object.assign(document.createElement("button"), { className: "toastact", textContent: action.label });
    b.onclick = () => { t.hidden = true; clearTimeout(toast.t); action.run(); };
    t.append(b);
  }
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms || (action ? 10000 : 2600));
}
function textOn(hex) {
  if (!hex) return "";
  const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? "#111" : "#fff";
}
// only real colour values go into style="" (they come from tags, the printer and the catalog)
const cssCol = (c) => /^(#[0-9a-f]{3,8}|[a-z]{3,20}|rgba?\([\d\s.,%]+\))$/i.test(c = String(c ?? "").trim()) ? c : "transparent";
function swBg(o) {
  let cols = [];
  try { cols = JSON.parse(o.colors || "[]"); } catch (e) {}
  if (Array.isArray(cols) && cols.length > 1) return `background:linear-gradient(135deg, ${cols.map(cssCol).join(", ")})`;
  return o.hex ? `background:${cssCol(o.hex)}` : "";
}
const sw = (o, cls = "") => `<span class="swatch ${cls}${o && typeof o === "object" && o.is_refill ? " refill" : ""}" style="${typeof o === "string" ? `background:${cssCol(o)}` : o ? swBg(o) : ""}"></span>`;
const title = (o) => `${esc(o.line)} ${esc(cname(o))}`;

// ------------------------------------------------------------ dates and age
function parseDay(v) {           // "2024_08_04_22_41" or "2026-11-13"
  if (!v) return null;
  const m = String(v).match(/^(\d{4})[_-](\d{2})[_-](\d{2})/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
}
// ------------------------------------------------------------ country and units (Options › Language, country and units)
// stored is always grams and °C; only what is shown and typed in follows the options
const REG = () => { try { return overview?.settings || {}; } catch (e) { return {}; } };   // also before the first load
const WUNIT = () => REG().weight_unit === "oz" ? "oz" : "g";
const TUNIT = () => REG().temp_unit === "f" ? "f" : "c";
const DEC = () => { const d = REG().decimal; return d === "," || d === "." ? d : LANG === "en" ? "." : ","; };
// locale for numbers: its decimal mark is the chosen one (words like month names keep LOCALE)
const NUMLOC = () => DEC() === "," ? ({ es: "es-ES", fr: "fr-FR", nl: "nl-NL" }[LANG] || "de-DE") : "en-GB";
const OZ = 28.349523125;
const nfix = (v, d) => Number(v).toLocaleString(NUMLOC(), { minimumFractionDigits: d, maximumFractionDigits: d });
// a weight: grams as they are ("850 g"), with oz/lb in ounces under a pound, else pounds
function fmtW(g) {
  g = +g || 0;
  if (WUNIT() !== "oz") return `${Math.round(g)} g`;
  const o = g / OZ; return o >= 16 ? nfix(o / 16, 2) + " lb" : nfix(o, !o ? 0 : o < 1 ? 2 : o < 10 ? 1 : 0) + " oz";
}
// a temperature from °C; with a range "190–230 °C"
const tconv = (c) => TUNIT() === "f" ? Math.round(+c * 9 / 5 + 32) : c;
const fmtT = (c, c2) => c == null || c === "" ? "–" : `${tconv(c)}${c2 != null && c2 !== "" ? "–" + tconv(c2) : ""} ${TUNIT() === "f" ? "°F" : "°C"}`;
const fmtT1 = (c) => c == null ? "–" : fmt1(TUNIT() === "f" ? c * 9 / 5 + 32 : c) + "\u00a0" + (TUNIT() === "f" ? "°F" : "°C");   // one decimal (climate)
const TSYM = () => TUNIT() === "f" ? "°F" : "°C";
// inputs: shown in the chosen unit, read back to grams or °C
const inW = (g) => g == null || g === "" ? "" : WUNIT() === "oz" ? +(g / OZ).toFixed(1) : g;
const outW = (v) => v === "" || v == null || !isFinite(+String(v).replace(",", ".")) ? null : WUNIT() === "oz" ? Math.round(+String(v).replace(",", ".") * OZ * 10) / 10 : +String(v).replace(",", ".");
const inT = (c) => c == null || c === "" ? "" : tconv(c);
const outT = (v) => v === "" || v == null || !isFinite(+v) ? null : TUNIT() === "f" ? Math.round((+v - 32) * 5 / 9) : +v;
const WSYM = () => WUNIT() === "oz" ? "oz" : "g";
// texts with grams or °C (from L(), the server, the history) in the chosen units: "850 g" -> "1.87 lb", "55 °C" -> "131 °F"
function unitText(t) {
  if (typeof t !== "string") return t;
  const r = REG(), oz = r.weight_unit === "oz", f = r.temp_unit === "f";
  if (!oz && !f) return t;
  const n = (x) => +String(x).replace(",", ".");
  if (oz) t = t.replace(/(\d+(?:[.,]\d+)?)[ \u00a0]?(kg|g)\b/g, (m, v, u) => fmtW(n(v) * (u === "kg" ? 1000 : 1)));
  if (f) t = t.replace(/(\d+(?:[.,]\d+)?)(?:[ \u00a0]?[–-][ \u00a0]?(\d+(?:[.,]\d+)?))?[ \u00a0]?°C/g, (m, a, b) => fmtT(n(a), b != null ? n(b) : null));
  return t;
}
// date and time format from the options (auto: by language)
const DATE_FMT = () => { const f = SET().date_fmt; return f && f !== "auto" ? f : LANG === "de" ? "dmy." : LANG === "nl" ? "dmy-" : "dmy/"; };
const HOUR12 = () => { const f = String(SET().time_fmt || "auto"); return f === "auto" ? LANG === "en" : f === "12"; };
function fmtDay(d) {
  const p2 = (n) => String(n).padStart(2, "0"), D = p2(d.getDate()), M = p2(d.getMonth() + 1), Y = d.getFullYear();
  return { "dmy.": `${D}.${M}.${Y}`, "dmy/": `${D}/${M}/${Y}`, "dmy-": `${D}-${M}-${Y}`, "mdy/": `${M}/${D}/${Y}`, "ymd-": `${Y}-${M}-${D}` }[DATE_FMT()];
}
// without the year ("09.12.", "12/09") and a month of a chart ("12/26", "26-12")
function fmtDayShort(d) {
  const p2 = (n) => String(n).padStart(2, "0"), D = p2(d.getDate()), M = p2(d.getMonth() + 1);
  return { "dmy.": `${D}.${M}.`, "dmy/": `${D}/${M}`, "dmy-": `${D}-${M}`, "mdy/": `${M}/${D}`, "ymd-": `${M}-${D}` }[DATE_FMT()];
}
function fmtMonth(ym) {
  const Y = String(ym).slice(2, 4), M = String(ym).slice(5, 7);
  return { "dmy.": `${M}.${Y}`, "ymd-": `${Y}-${M}` }[DATE_FMT()] || `${M}/${Y}`;
}
// text in the chosen format -> "YYYY-MM-DD" (or "" when it cannot be read)
function parseFmtDay(t) {
  const n = String(t || "").match(/\d+/g); if (!n || n.length < 3) return "";
  const f = DATE_FMT(), [y, m, d] = f === "ymd-" ? [n[0], n[1], n[2]] : f === "mdy/" ? [n[2], n[0], n[1]] : [n[2], n[1], n[0]];
  const Y = y.length === 2 ? 2000 + +y : +y, dt = new Date(Y, +m - 1, +d);
  return dt.getFullYear() === Y && dt.getMonth() === +m - 1 && dt.getDate() === +d ? `${Y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : "";
}
// weights: grams up to 999 g, from 1000 g on in kilograms with two decimals ("1,00 kg")
const gkg = (g) => { g = +g || 0; return WUNIT() === "oz" ? fmtW(g) : Math.round(g) < 1000 ? `${Math.round(g)} g` : nfix(g / 1000, 2) + " kg"; };
const fmtTime = (d) => d.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit", hour12: HOUR12() });
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function daysSince(d) { const t = new Date(); t.setHours(0, 0, 0, 0); return Math.round((t - d) / 864e5); }
// a small pencil instead of the word "change" after a value: keeps the row on one line
// in a list where other rows have a pencil, a row without one keeps its room, so the values stand flush
const PEN_PAD = `<span class="penpad" aria-hidden="true"></span>`;
const penBtn = (attr) => `<button type="button" class="penbtn" ${attr} aria-label="${esc(T("change"))}" title="${esc(T("change"))}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17z"/><path d="m14.5 7.5 3 3"/></svg></button>`;
// rows marked "fit" stay on one line: where the column is too narrow the text gets a little smaller (down to 12 px),
// and if that is not enough, "· 14 days ago" steps aside (it stays in the tooltip); date and pencil always show
function fitRows(root) {
  root.querySelectorAll("dd.fit").forEach((dd) => {
    dd.style.fontSize = ""; dd.classList.remove("short"); dd.removeAttribute("title");
    const over = () => dd.scrollWidth > dd.clientWidth + 1;
    const shrink = () => { let fs = parseFloat(getComputedStyle(dd).fontSize); while (over() && fs > 12) { fs -= 0.5; dd.style.fontSize = `${fs}px`; } };
    shrink();
    if (over() && dd.querySelector(".ago")) {   // without "· 14 days ago" it fits at full size again
      dd.title = dd.textContent.trim(); dd.classList.add("short"); dd.style.fontSize = ""; shrink();
    }
  });
}
addEventListener("resize", () => fitRows(document.querySelector("#panel") || document.body));
// ------------------------------------------------------------ one detail view for spools, colors and prints
// the same layout everywhere: a head (swatch, name, "…" menu for the rare steps), one main action, two tiles
// and the values as a list. A row or tile with "attr" can be tapped (pencil = change it, › = go there).
const PEN_ICO = `<svg class="pen" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17z"/><path d="m14.5 7.5 3 3"/></svg>`;
const CHEV = `<span class="chev" aria-hidden="true">›</span>`;
function moreMenu(items) {
  items = items.filter(Boolean);
  return items.length ? `<span class="moremenu"><button type="button" class="morebtn" aria-haspopup="menu" aria-label="${esc(L("More"))}" title="${esc(L("More"))}">•••</button><div class="menu" role="menu" hidden>${items.join("")}</div></span>` : "";
}
// "more" only where there is no main action: then the "…" menu sits in the head
const detHead = (icon, name, sub, more = []) => `<div class="dhead">${icon}<div class="dname"><h3>${name}</h3>${sub ? `<div class="sub">${sub}</div>` : ""}</div>${moreMenu(more)}</div>`;
// the main action (at most two buttons) with the "…" menu right next to it
const detMain = (main, more = []) => `<div class="dmain">${main.filter(Boolean).join("")}${moreMenu(more)}</div>`;
function detTile(label, value, { foot = "", attr = "", cls = "", mark = "", tip = "" } = {}) {
  const tag = attr ? "button" : "div";
  // tip: a short note on hover or tap (as the spool number)
  return `<${tag} class="dtile${cls ? " " + cls : ""}"${attr ? ` type="button" ${attr}` : ""}${tip ? ` tabindex="0" data-tip="${esc(tip)}"` : ""}><span class="dlab">${label}${mark === "pen" ? PEN_ICO : mark === "chev" ? CHEV : ""}</span><b>${value}</b>${foot ? `<span class="dfoot">${foot}</span>` : ""}</${tag}>`;
}
const detTiles = (...t) => `<div class="dtiles">${t.filter(Boolean).join("")}</div>`;
const detRow = (label, value, { attr = "", mark = "", fit = false, cls = "" } = {}) =>
  `<div class="drow${attr ? " tap" : ""}${cls ? " " + cls : ""}"${attr ? ` role="button" tabindex="0" ${attr}` : ""}><dt>${label}</dt><dd${fit ? ' class="fit"' : ""}>${value}${mark === "pen" ? PEN_ICO : mark === "chev" ? CHEV : ""}</dd></div>`;
const detList = (rows, cls = "") => { rows = rows.filter(Boolean); return rows.length ? `<dl class="dlist${cls ? " " + cls : ""}">${rows.join("")}</dl>` : ""; };
// a tappable row reacts to Enter and Space like a button
document.addEventListener("keydown", (e) => {
  if ((e.key === "Enter" || e.key === " ") && e.target.matches?.(".drow.tap, [data-age]")) { e.preventDefault(); e.target.click(); }
});
// dates in the card: either the date or "… days ago"; a tap on one switches all of them (remembered on this device)
const ageAgo = () => pref("dateMode", "date") === "ago";
function ageVal(v) {
  const d = parseDay(v); if (!d) return "–";
  const date = fmtDay(d), ago = T("ago", daysSince(d)), [shown, other] = ageAgo() ? [ago, date] : [date, ago];
  return `<span class="dage" data-age role="button" tabindex="0" title="${esc(other)}" aria-label="${esc(`${shown} (${other})`)}">${esc(shown)}</span>`;
}
// B/F: cans, boxes and vacuum bags (Options › Set up storage) and the drying clock of a spool
const CONTS = () => SET().containers || [];
const contKind = (k) => L(k === "vacuum" ? "Vacuum bag" : k === "box" ? "Dry box" : "Can");
// small pictures: a can (cylinder), a dry box (box with a drop) and a vacuum bag (pouch with its seal)
const CONT_SVG = { can: '<ellipse cx="12" cy="6" rx="6.5" ry="2.5"/><path d="M5.5 6v12c0 1.4 2.9 2.5 6.5 2.5s6.5-1.1 6.5-2.5V6"/>',
  box: '<rect x="3.5" y="9" width="17" height="11" rx="2"/><path d="M2.5 5.5h19v3.5h-19z"/><path d="M12 11.8c-1.5 1.9-2.2 3-2.2 3.9a2.2 2.2 0 0 0 4.4 0c0-.9-.7-2-2.2-3.9z"/>',
  vacuum: '<path d="M5.5 3.5h13l-1.2 17h-10.6z"/><path d="M5.8 7.5h12.4"/><path d="M9.5 12.5l2.5 2 2.5-2"/>' };
const contIco = (c) => c ? `<svg class="contico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${CONT_SVG[c.kind] || CONT_SVG.can}</svg>` : "";
const contOf = (sp) => sp.container ? CONTS().find((x) => x.id === sp.container) : null;
const contName = (c) => c ? (c.name || contKind(c.kind)) : L("open");
const DRY_WHY = { open: "counts normally", humid: "counts normally (humidity above the limit)", dry_place: "counts half as fast (dry place)",
  container: "counts half as fast (in a container without desiccant)", sensor: "paused (humidity below the limit)",
  desiccant: "paused (in a container with desiccant)", vacuum: "paused (vacuum-sealed)", dryer: "paused (in the dryer)" };
const dryRows = (s) => {
  if (s.status === "empty") return [];
  const c = CONTS().find((x) => x.id === s.container), d = s.dry_clock;
  return [
    CONTS().length || s.container ? detRow(L("Lies in"), contIco(c) + esc(contName(c)) + penBtn('data-act="container"'), { fit: true }) : "",
    d && d.days != null && SET().dry_on !== false ? detRow(L("Until drying"), `<span>${esc(L("{0} of {1} days", Math.floor(d.days), d.limit))}${d.why === "open" ? "" : `<small class="sub drywhy">${esc(L(DRY_WHY[d.why] || "counts normally"))}</small>`}</span>`) : "",
  ];
};
const ageRows = (s) => [
  detRow(T("produced"), ageVal(s.production) + PEN_PAD, { fit: true }),
  detRow(T("received"), ageVal(s.received_at) + penBtn('data-edit="received_at"'), { fit: true }),
  detRow(T("opened"), (s.opened_at ? ageVal(s.opened_at) : T("notOpened")) + penBtn('data-edit="opened_at"'), { fit: true }),
  s.last_used ? detRow(L("Last used"), ageVal(s.last_used) + PEN_PAD, { fit: true }) : "",
];
function dateEditBox(s) {
  return `${panel.dateEdit ? `<div class="dateedit"><b>${L(panel.dateEdit.field === "opened_at" ? "Opened on" : "Received on")}</b>
      <div class="datein"><input id="datepick" inputmode="numeric" autocomplete="off" value="${esc(panel.dateEdit.value ? fmtDay(parseDay(panel.dateEdit.value)) : "")}" placeholder="${esc(fmtDay(new Date(2026, 11, 31)).replace("2026", L("YYYY")).replace("12", L("MM")).replace("31", L("DD")))}">
        <button class="small calbtn" id="calbtn" aria-label="${esc(L("Calendar"))}" title="${esc(L("Calendar"))}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg></button>
        <input type="date" id="datenative" tabindex="-1" aria-hidden="true" value="${esc(panel.dateEdit.value)}" max="${isoDay(new Date())}"></div>
      <div class="actions"><button class="small" id="datetoday">${L("Today")}</button>${panel.dateEdit.field === "opened_at" && s.opened_at ? `<button class="small" id="dateclear">${L("Unopened")}</button>` : ""}
      <button class="small" id="datecancel">${L("Cancel")}</button><button class="small primary" id="datesave">${L("Save")}</button></div></div>` : ""}`;
}

// ------------------------------------------------------------ language
function applyLang() {
  document.querySelectorAll("[data-t]").forEach((e) => (e.textContent = T(e.dataset.t)));
  document.querySelectorAll("[data-lang]").forEach((b) => b.classList.toggle("on", b.dataset.lang === LANG));
  if ($("#langsel")) $("#langsel").value = LANG;     // five languages no longer fit side by side on a phone: a list
  requestAnimationFrame(() => moveTabKnob(false));
  $("#q").placeholder = T(document.activeElement === $("#q") ? "searchLong" : "search");
  document.title = T("title");
}
// the language applies to all devices (settings.json); reload the page afterwards
async function setLang(l) {
  if (l === LANG) return;
  try {
    await api("api/settings", { method: "PUT", body: { lang: l } });
    if (wiz.open) try { sessionStorage.setItem("wizStep", String(wiz.i)); } catch (e) {}   // reopen it after the reload
    location.reload();
  } catch (e) { toast(e.message); }
}
document.querySelectorAll("[data-lang]").forEach((b) => (b.onclick = () => setLang(b.dataset.lang)));
if ($("#langsel")) $("#langsel").onchange = (e) => setLang(e.target.value);
// the language the browser brought along is already selected, so nobody taps it: store it, or the server would go on
// in English (notifications, labels, release notes)
async function keepLang() {
  if (!overview?.settings || SET().lang) return;
  try { overview.settings = await api("api/settings", { method: "PUT", body: { lang: LANG } }); } catch (e) { /* asked again next time */ }
}

// ------------------------------------------------------------ views
let view = "storage", catalogData = null;
const pref = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch (e) { return d; } };
shopOpen = pref("shopFold", "0") === "1";   // shopping list: folded unless opened on this device
ordOpen = pref("ordFold", "0") === "1";     // #69/#73: "Running orders" too, and each order in it
try { ordOpenIds = JSON.parse(pref("ordOpenIds", "[]")) || []; } catch { ordOpenIds = []; }
const setPref = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
let amsOpen = pref("amsOpen", "0") === "1", logOpen = pref("logOpen", "0") === "1", cabMode = pref("cabMode", "compact");
// phones: an iOS-style tab bar with the main views at the bottom; the others are under "More" (the menu).
// Liquid Glass as in iOS 26: a floating glass capsule with a sliding lens behind the active tab and "More" as
// its own round glass button; scrolling down shrinks the capsule to the active tab, scrolling up brings it back
const TABBAR = ["storage", "printerview", "print", "catalog"];
(() => {
  const bar = document.createElement("nav"); bar.id = "tabbar"; bar.className = "tabbar";
  const cap = document.createElement("div"); cap.className = "tabcap";
  cap.innerHTML = '<span class="tabknob2" aria-hidden="true"></span>';
  for (const v of TABBAR) {
    const src = document.querySelector(`#nav [data-view="${v}"]`); if (!src) continue;
    const b = src.cloneNode(true); b.classList.remove("phoneonly"); b.querySelectorAll("[id]").forEach((x) => x.removeAttribute("id")); cap.append(b);
  }
  bar.append(cap);
  bar.insertAdjacentHTML("beforeend", `<button id="tabmore" type="button" aria-expanded="false"><svg class="ico dots" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="19" cy="12" r="1.9"/></svg><svg class="ico xmark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg><span>More</span></button>`);
  // the shrunk capsule: a tap only brings it back (no view change)
  cap.addEventListener("click", (e) => { if (document.body.classList.contains("tabmin")) { e.stopPropagation(); e.preventDefault(); tabMin(false); } }, true);
  document.body.append(bar);
})();
const tabbarOn = () => matchMedia("(max-width: 700px)").matches && !document.body.classList.contains("rail");
function syncTabbar() {
  for (const b of document.querySelectorAll("#tabbar [data-view]")) {
    const s = document.querySelector(`#nav [data-view="${b.dataset.view}"]`);
    if (s) { b.hidden = s.hidden; b.querySelector("span").textContent = s.querySelector("span").textContent; }
  }
  $("#tabbar .tabcap")?.style.setProperty("--tabn", document.querySelectorAll("#tabbar .tabcap:not(.lenscopy) > button:not([hidden])").length || 1);
  const m = $("#tabmore"); if (m) { m.querySelector("span").textContent = L("More"); m.setAttribute("aria-label", L("More")); m.classList.toggle("on", !TABBAR.includes(view)); }
  if (!TABBAR.includes(view)) tabMin(false);
  requestAnimationFrame(() => moveBarKnob(true));
}
// Liquid Glass lens (as the iOS 26 tab bar): while the selection moves it lifts into a clear glass lens above the
// tabs. The lens holds a copy of the row that its own scale magnifies, a blur hides the real tabs behind it, a
// coloured fringe and a bright rim stand in for the refraction (SVG refraction in backdrop-filter is Chrome only,
// Safari ignores it). On the way the drop stretches like gel, at the target it sinks back into the plain highlight.
const LENS_UP = 1.28;
const lensMotion = () => !calmOn();
// the copy of the row, three times: one per colour channel (red, green, blue), added back together. Each channel is
// magnified a little more than the one before (as glass bends blue more than red): in the middle of the lens they
// meet, towards its rim they drift apart into colour fringes
const LENS_CH = ["r", "g", "b"];
document.body.insertAdjacentHTML("beforeend", `<svg class="lensdefs" width="0" height="0" aria-hidden="true" focusable="false"><defs>${LENS_CH.map((ch, i) => {
  const keep = (j) => (j === i ? 1 : 0), m = (light) => [0, 1, 2].map((j) => `${[0, 1, 2].map((x) => (x === j ? keep(j) : 0)).join(" ")} 0 ${light && j !== i ? 1 : 0}`).join("  ") + "  0 0 0 1 0";
  // dark: only this channel (added with "screen"); light: the others full (multiplied together)
  return `<filter id="lch-${ch}" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="${m(false)}"/></filter>`
    + `<filter id="lcm-${ch}" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="${m(true)}"/></filter>`;
}).join("")}</defs></svg>`);
// Two zones, as in a real convex lens: the middle magnifies (the lens' own scale), towards the rim the content is
// squeezed and bent and the colours split strongly (the rim ring holds a smaller copy, its channels spread wide)
function lensCopy(knob, host) {
  let c = knob.querySelector(":scope > .lensbox");
  if (!c) { c = document.createElement("div"); c.className = "lensbox"; c.setAttribute("aria-hidden", "true"); c.inert = true; knob.append(c); }
  const cls = [...host.classList].filter((x) => x !== "slide").join(" ") + " lenscopy";   // the host's layout (tabs / tabcap)
  const btns = [...host.children].filter((n) => n.tagName === "BUTTON");
  const zone = (name) => {
    const z = document.createElement("div"); z.className = name;
    const mv = document.createElement("div"); mv.className = "lensmove";
    mv.append(...LENS_CH.map((ch) => {
      const l = document.createElement("div"); l.className = `${cls} ch-${ch}`;
      l.append(...btns.map((n) => { const b = n.cloneNode(true); b.removeAttribute("id"); Object.keys(b.dataset).forEach((x) => delete b.dataset[x]); b.querySelectorAll("[id]").forEach((x) => x.removeAttribute("id")); b.tabIndex = -1; return b; }));
      Object.assign(l.style, { width: host.clientWidth + "px", height: host.clientHeight + "px" });
      return l;
    }));
    z.append(mv); return z;
  };
  c.replaceChildren(zone("lensin"), zone("lensring"));
  return c;
}
// keep the copies under the lens where the real tabs are (the lens moves, the copies move the other way) and spread
// the colour channels around the lens' middle: a little in the middle, a lot in the rim; more the higher it is lifted
function lensFollow(knob, c) {
  const cs = getComputedStyle(knob), x = parseFloat(cs.left) || 0, y = parseFloat(cs.top) || 0;
  let k = 1; try { k = new DOMMatrix(cs.transform).a || 1; } catch (e) {}
  const lift = Math.max(0, k - 1), o = `${x + parseFloat(cs.width) / 2}px ${y + parseFloat(cs.height) / 2}px`;
  c.querySelectorAll(":scope > div").forEach((z) => {
    const ring = z.classList.contains("lensring"), mv = z.firstElementChild;
    mv.style.transform = `translate(${-x}px, ${-y}px)`;
    // rim: squeezed to about 0.8 of the real size (whatever the lens' scale), channels 7 % apart at full lift.
    // A flat lens (the wide rows of the options list) shows the labels exactly where they are, only the colours drift
    // apart a few pixels towards the rim (magnified or squeezed, the wide rows looked doubled and bold)
    const flat = knob._flat, w = parseFloat(cs.width) || 100;
    const base = flat ? 1 / k : ring ? 1 - lift * 0.9 / k : 1;
    const d = flat ? (ring ? 7 : 2) / w * Math.min(1, lift / 0.04) : lift * (ring ? 0.26 : 0.05);
    mv.querySelectorAll(":scope > .lenscopy").forEach((l, i) => { l.style.transformOrigin = o; l.style.setProperty("transform", `scale(${base * (1 + d * (i - 1))})`, "important"); });   // (the rail pins its transform with !important)
  });
}
// the real labels are left out where the lens covers them: their blur behind the glass is not strong enough in the small
// switches, they showed as a second, pale text beside the magnified one
function lensHide(knob, host, on = true) {
  if (!knob.classList.contains("segknob") || knob._flat) return;
  const cs = on && getComputedStyle(knob), w = parseFloat(cs.width) || 0, y = parseFloat(cs.top) || 0, h = parseFloat(cs.height) || 0;
  let k = 1; if (on) try { k = new DOMMatrix(cs.transform).a || 1; } catch (e) {}
  const mid = (parseFloat(cs.left) || 0) + w / 2, x0 = mid - w * k / 2 + 3, x1 = mid + w * k / 2 - 3;
  for (const b of host.children) {
    if (b.tagName !== "BUTTON") continue;
    const l = x0 - b.offsetLeft, r = x1 - b.offsetLeft, hit = on && r > 0 && l < b.offsetWidth && b.offsetTop < y + h && b.offsetTop + b.offsetHeight > y;
    const m = hit ? `linear-gradient(90deg, #000 ${l}px, transparent ${l + 3}px, transparent ${r - 3}px, #000 ${r}px)` : "";
    b.style.webkitMaskImage = m; b.style.maskImage = m;
  }
}
function lensRide(knob, host, anim) {
  const c = lensCopy(knob, host), id = (knob._ride = (knob._ride || 0) + 1);
  knob.classList.add("lift");
  const tick = () => { if (knob._ride !== id) return; lensFollow(knob, c); lensHide(knob, host); requestAnimationFrame(tick); };
  tick();
  anim.finished.catch(() => {}).then(() => { if (knob._ride === id) { knob._ride++; lensHide(knob, host, false); knob.classList.remove("lift"); setTimeout(() => { if (!knob.classList.contains("lift")) c.remove(); }, 320); } });
}
// keyframes: lift in place, glide over with a stretch along the way, overshoot a little, sink back.
// rects with left/width (and top/height for the top bar and the rail); the stretch goes along the longer move
function lensFrames(from, to, lifted = false, up = LENS_UP) {   // up: how high the lens lifts (its scale)
  const keys = Object.keys(to), vert = "top" in to && Math.abs(to.top - from.top) > Math.abs(to.left - from.left);
  const at = (t, grow) => {
    const f = {};
    for (const [pos, size] of [["left", "width"], ["top", "height"]]) {
      if (!(pos in to)) continue;
      const g = (pos === "top") === vert ? grow : 1, c0 = from[pos] + from[size] / 2, c1 = to[pos] + to[size] / 2;
      const w = (from[size] + (to[size] - from[size]) * Math.min(t, 1)) * g, c = c0 + (c1 - c0) * t;
      f[pos] = c - w / 2 + "px"; f[size] = w + "px";
    }
    return f;
  };
  const sc = (x, y = x) => `scale(${vert ? y : x}, ${vert ? x : y})`;
  return [
    { ...at(0, 1), transform: lifted ? sc(up) : "scale(1)" },
    { ...at(0.05, 1), transform: sc(up), offset: 0.12, easing: "cubic-bezier(.4,0,.6,1)" },
    { ...at(0.72, 1.26), transform: sc(1 + (up - 1) * 0.89, 1 + (up - 1) * 0.57), offset: 0.46, easing: "cubic-bezier(.25,0,.35,1)" },
    { ...at(1.02, 1.03), transform: sc(1 + (up - 1) * 0.64), offset: 0.68, easing: "cubic-bezier(.25,.1,.25,1)" },
    // landing: the lens sinks back in one soft curve (it snapped back in the last few frames before)
    { ...at(1, 1), transform: "scale(1)" },
  ].map((f) => Object.fromEntries(Object.entries(f).filter(([k]) => keys.includes(k) || k === "transform" || k === "offset" || k === "easing")));
}
// the lens behind the active tab of the capsule: slides over like a drop of water
let barKnobAt = null;
function moveBarKnob(animate = false) {
  const cap = $("#tabbar .tabcap"), k = cap?.querySelector(".tabknob2"), b = cap?.querySelector(":scope > button.on:not([hidden])");
  if (!k) return;
  k.classList.toggle("none", !b);
  if (!b) { barKnobAt = null; return; }
  if (!b.offsetWidth) return;   // the bar is not shown (wide screen)
  const to = { left: b.offsetLeft, width: b.offsetWidth };
  const lifted = k.classList.contains("drag");
  // letting go after a drag: the lift of the drag (a CSS transition) must not fight the landing below, it made
  // the lens jump in size for a moment
  if (lifted) { k.style.transition = "none"; k.classList.remove("drag"); void k.offsetWidth; k.style.transition = ""; }
  if (animate && barKnobAt && (lifted || barKnobAt.left !== to.left || barKnobAt.width !== to.width) && lensMotion()) {
    k.getAnimations().forEach((a) => a.cancel());
    lensRide(k, cap, k.animate(lensFrames(barKnobAt, to, lifted), { duration: 440 }));
  }
  Object.assign(k.style, { left: to.left + "px", width: to.width + "px" });
  barKnobAt = to;
}
// scrolling down shrinks the bar, scrolling up (or reaching the top) brings it back
function tabMin(on) {
  const b = document.body.classList;
  if (on && (!TABBAR.includes(view) || b.contains("navopen"))) on = false;
  if (b.contains("tabmin") === on) return;
  const cap = $("#tabbar .tabcap"), t = cap?.querySelector(":scope > button.on:not([hidden])");
  // how far the active tab glides to sit in the middle of the small capsule (62px, 1px border)
  if (on && t) cap.style.setProperty("--tabminx", -(t.offsetLeft + t.offsetWidth / 2 + 1 - 31) + "px");
  b.toggle("tabmin", on);
  setTimeout(() => moveBarKnob(false), 380);
}
{ let lastY = scrollY, acc = 0, fingerY = null, fingerDir = 0;
  // on a phone the page only moves up "by itself" when it springs back at its end or Safari's toolbar comes and goes;
  // the bar comes back only when the finger itself pulled the page down (the momentum after it counts too)
  addEventListener("touchstart", (e) => { fingerY = e.touches[0]?.clientY ?? null; fingerDir = 0; }, { passive: true });
  addEventListener("touchmove", (e) => {
    const y = e.touches[0]?.clientY; if (y == null || fingerY == null) return;
    if (Math.abs(y - fingerY) > 6) { fingerDir = y < fingerY ? 1 : -1; fingerY = y; }   // 1: finger pushes up = scrolling down
  }, { passive: true });
  addEventListener("scroll", () => {
    // iPhone: at the end of the page it overshoots and springs back (and the toolbar changes the height); that
    // spring is no scrolling up, so only the clamped position counts and the last bit at the bottom is ignored
    const max = Math.max(0, document.documentElement.scrollHeight - innerHeight);
    const y = Math.min(Math.max(scrollY, 0), max), d = y - lastY; lastY = y;
    if (!tabbarOn()) { acc = 0; return tabMin(false); }   // wide (turned, unfolded): never left small for later
    if (y > 60 && y >= max - 80 && d < 0) return;
    if (y < 60) { acc = 0; return tabMin(false); }   // at the top (also after a tap on the status bar) it is always back
    if (d < 0 && fingerDir > 0) return;   // moving up although the finger pushed down: a spring back, not a scroll
    acc = Math.sign(d) === Math.sign(acc) ? acc + d : d;   // a little way in one direction, not every twitch
    if (acc > 24) tabMin(true); else if (acc < -24) tabMin(false);
  }, { passive: true });
  // turned or folded: at the top or without the bar it is whole again (no scroll may come to bring it back)
  addEventListener("resize", () => { if (!tabbarOn() || scrollY < 60) { acc = 0; tabMin(false); } moveBarKnob(false); });
  if (window.ResizeObserver) new ResizeObserver(() => moveBarKnob(false)).observe($("#tabbar .tabcap"));
}
// also planned moves in the sort mode of the storage.
// leaving "Set up storage" with changes that are not applied yet: ask. Caught before the click does anything, then repeated
const cabOpenEdits = () => !wiz.open && view === "tools" && !!(cabDraft || resDraft);
const sortOpenEdits = () => view === "storage" && SORT.on && !SORT.target && sortMoved().length > 0;
let leaveOk = false;
document.addEventListener("click", async (e) => {
  if (leaveOk || !(sortOpenEdits() || cabOpenEdits()) || e.target.closest(".dlgwrap")) return;
  const t = e.target.closest(`button[data-view]:not([data-view="${view}"]), #optnav button:not(.on), a[href]:not([target="_blank"]):not([href^="#"])`); if (!t) return;
  e.preventDefault(); e.stopImmediatePropagation();
  leaveAsk(() => t.click());
}, true);
// also every other way to another view (dragging along the tab bar, a jump from a note, a scan): showView asks the same
async function leaveAsk(go) {
  if (leaveAsk.busy) return;
  const sorting = sortOpenEdits();
  leaveAsk.busy = true;
  let v;
  try { v = await ask(sorting ? L("You have moved spools in the storage, but not applied it yet.") : L("Your changes to the storage are not applied yet."), { title: L("Apply changes?"), ok: L("Apply"), cancel: L("Keep editing"), cls: "stack", extra: [{ label: L("Discard changes"), value: "drop", danger: true }] }); } finally { leaveAsk.busy = false; }
  if (!v) return;
  if (sorting) await sortEnd(v === true);
  else if (v === "drop") $("#cabreset").click();
  else if (!await applyCabs()) return;           // e.g. slots that still hold spools: the message says what to do
  leaveOk = true; try { go(); } finally { leaveOk = false; }
}
addEventListener("beforeunload", (e) => { if (!leaveOk && (cabOpenEdits() || sortOpenEdits())) { e.preventDefault(); e.returnValue = ""; } });
document.querySelectorAll("button[data-view]").forEach((b) => (b.onclick = () => showView(b.dataset.view)));
// press and drag along the capsule: the lens lifts under the finger and follows it, letting go picks the tab below
{ const cap = $("#tabbar .tabcap"), k = cap.querySelector(".tabknob2");
  let d = null, eat = false;
  const end = (e, pick) => {
    if (!d) return; const was = d; d = null;
    if (!was.live) return;
    eat = true; setTimeout(() => (eat = false), 400);   // the click that follows the drag selects nothing
    const tab = pick && [...cap.querySelectorAll(":scope > button:not([hidden])")].find((b) => { const r = b.getBoundingClientRect(); return e.clientX >= r.left && e.clientX < r.right; });
    if (tab && tab.dataset.view !== view) showView(tab.dataset.view); else moveBarKnob(true);
  };
  cap.addEventListener("pointerdown", (e) => {
    if (e.button || document.body.classList.contains("tabmin") || !lensMotion() || !cap.querySelector(":scope > button.on:not([hidden])")) return;
    d = { x0: e.clientX, id: e.pointerId, live: false };
  });
  cap.addEventListener("pointermove", (e) => {
    if (!d || e.pointerId !== d.id) return;
    if (!d.live) {
      if (e.pointerType === "mouse" && !e.buttons) { d = null; return; }   // released outside the bar: no drag on a later hover
      if (Math.abs(e.clientX - d.x0) < 8) return;
      d.live = true; try { cap.setPointerCapture(e.pointerId); } catch (err) {}
      k.getAnimations().forEach((a) => a.cancel()); k._ride = (k._ride || 0) + 1;
      d.copy = lensCopy(k, cap); k.classList.add("lift", "drag");
      const dd = d, tick = () => { if (d !== dd) return; lensFollow(k, dd.copy); requestAnimationFrame(tick); }; tick();
    }
    const r = cap.getBoundingClientRect(), w = k.offsetWidth;
    const left = Math.max(4, Math.min(cap.clientWidth - 4 - w, e.clientX - r.left - cap.clientLeft - w / 2));
    k.style.left = left + "px"; barKnobAt = { left, width: w }; lensFollow(k, d.copy);
  });
  cap.addEventListener("pointerup", (e) => end(e, true));
  cap.addEventListener("pointercancel", (e) => end(e, false));
  cap.addEventListener("click", (e) => { if (eat) { e.stopPropagation(); e.preventDefault(); } }, true);
}
function openNav() { tabMin(false); document.body.classList.add("navopen"); $("#navdim").hidden = false; $("#tabmore")?.setAttribute("aria-expanded", "true"); }
function closeNav() { document.body.classList.remove("navopen"); $("#navdim").hidden = true; $("#tabmore")?.setAttribute("aria-expanded", "false"); }
$("#burger").onclick = () => (document.body.classList.contains("navopen") ? closeNav() : openNav());
$("#navdim").onclick = closeNav;
$("#tabmore").onclick = () => (document.body.classList.contains("navopen") ? closeNav() : openNav());
// sliding glass knob behind the active tab (top bar, tab row and rail; the drawer menu keeps its plain highlight)
const tabKnob = Object.assign(document.createElement("span"), { className: "tabknob", ariaHidden: "true" });
$("#nav").prepend(tabKnob);
let knobAt = null;
function moveTabKnob(animate = false) {
  const nav = $("#nav"), b = nav.querySelector(":scope > button.on");
  const drawer = tabbarOn();
  if (!b || drawer || !b.offsetWidth) { nav.classList.remove("slide"); knobAt = null; return; }
  nav.classList.add("slide");   // positioned first, so the offsets are measured inside the nav
  const to = { left: b.offsetLeft, top: b.offsetTop, width: b.offsetWidth, height: b.offsetHeight };
  const still = !animate || !knobAt || calmOn();
  if (!still) {
    // liquid glass: the highlight lifts into a lens, glides over (stretching like gel) and sinks back
    tabKnob.getAnimations().forEach((a) => a.cancel());
    lensRide(tabKnob, nav, tabKnob.animate(lensFrames(knobAt, to), { duration: 440 }));
  }
  Object.assign(tabKnob.style, { left: to.left + "px", top: to.top + "px", width: to.width + "px", height: to.height + "px" });
  knobAt = to;
}
// header height as a CSS variable (the selection bar sticks right under it; the header wraps on narrow screens)
const headRO = window.ResizeObserver && new ResizeObserver(() => document.documentElement.style.setProperty("--headh", $("header").offsetHeight + "px"));
headRO?.observe($("header"));
// touch screens with two columns (Duo unfolded, iPad): the left column scrolls with the page instead of on its own;
// once its end is in view it stays there (sticky with a negative top), a short column stays right under the header
{ const touchCols = matchMedia("(pointer: coarse) and (min-width: 761px)");
  const sideTop = () => {
    const side = $(".side"); if (!side || !touchCols.matches) return;
    const head = $("header").offsetHeight + 12;
    document.documentElement.style.setProperty("--sidetop", Math.min(head, innerHeight - side.offsetHeight - 6) + "px");
  };
  const sideRO = window.ResizeObserver && new ResizeObserver(sideTop);
  sideRO?.observe($(".side")); sideRO?.observe($("header"));
  addEventListener("resize", sideTop); touchCols.addEventListener?.("change", sideTop); }
// the left column scrolls on its own (computer, no bar): its edges fade where more follows, so it does not look cut off
{ const side = $(".side");
  const edges = () => {
    const rest = side.scrollHeight - side.clientHeight - side.scrollTop;
    side.classList.toggle("fadeb", rest > 2); side.classList.toggle("fadet", side.scrollTop > 2); };
  side.addEventListener("scroll", edges, { passive: true }); addEventListener("resize", edges);
  new MutationObserver(edges).observe(side, { childList: true, subtree: true });
  if (window.ResizeObserver) new ResizeObserver(edges).observe(side); }
// top bar: how narrow it has to be so that everything stays in one row (the steps are in style.css, data-fit)
function fitHeader() {
  const h = $("header"), bell = $("#bell"), b = document.body.classList, was = h.dataset.fit || "0";
  if (innerWidth <= 700 || b.contains("rail") || b.contains("railicons")) { delete h.dataset.fit; return; }
  const end = h.getBoundingClientRect().right - parseFloat(getComputedStyle(h).paddingRight) + 1;
  let n = 0;
  for (; n < 5; n++) { h.dataset.fit = n; if (bell.getBoundingClientRect().right <= end) break; }
  if (n > 4) h.dataset.fit = n = 4;
  if (String(n) === was) return;
  $("#nav").querySelectorAll("button[data-view]").forEach((x) => { if (n === 4) x.title = x.textContent.trim(); else x.removeAttribute("title"); });
  moveTabKnob(false); sizeSearch();
}
addEventListener("resize", fitHeader);
if (window.ResizeObserver) { const r = new ResizeObserver(fitHeader); r.observe($("#nav")); r.observe($("#stats")); r.observe($("header")); }
document.fonts?.ready.then(fitHeader);
let knobT; addEventListener("resize", () => { clearTimeout(knobT); knobT = setTimeout(() => moveTabKnob(false), 160); });
// the tabs can change size without a window resize (labels shown or hidden in the rail, Safari toolbars): the
// highlight then stayed at the old size and position
if (window.ResizeObserver) new ResizeObserver(() => { clearTimeout(knobT); knobT = setTimeout(() => moveTabKnob(false), 60); }).observe($("#nav"));
document.fonts?.ready.then(() => moveTabKnob(false));
addEventListener("load", () => setTimeout(() => moveTabKnob(false), 300));
// the same sliding knob for every segmented switch (24 h / 7 Tage, theme, language, ...) and the options list
// a chip row that scrolls sideways (phone): the chosen chip is pulled into view, without moving the page
function chipInView(g) {
  const on = g?.querySelector(":scope > button.on"); if (!on || g.scrollWidth <= g.clientWidth) return;
  const l = on.offsetLeft - 24, r = on.offsetLeft + on.offsetWidth + 24 - g.clientWidth;
  if (l < g.scrollLeft) g.scrollTo({ left: Math.max(0, l), behavior: lensMotion() ? "smooth" : "auto" });
  else if (r > g.scrollLeft) g.scrollTo({ left: r, behavior: lensMotion() ? "smooth" : "auto" });
}
// a row of chips wider than its place (catalog filter on a phone): the side where more chips wait fades out, so the
// row reads as one to swipe (the last chips lay unseen to the right, the visible one was cut off hard)
function chipFade(g) {
  const max = g.scrollWidth - g.clientWidth;
  g.classList.toggle("fade-l", max > 1 && g.scrollLeft > 1);
  g.classList.toggle("fade-r", max > 1 && g.scrollLeft < max - 1);
}
document.addEventListener("scroll", (e) => { if (e.target.classList?.contains("seg-chips")) chipFade(e.target); }, { capture: true, passive: true });
if (window.ResizeObserver) { const ro = new ResizeObserver((es) => es.forEach((x) => chipFade(x.target))); document.querySelectorAll(".seg-chips").forEach((g) => ro.observe(g)); }
// not the copy of a row inside the lens itself: it got a second knob of its own, a pale pill under the glass
const KNOB_GROUPS = [".seg", "#optnav", ".seg-chips", ".rangeseg"].map((x) => x + ":not(.lenscopy)").join(", "), knobMem = new Map();
function knobRect(b) { return { left: b.offsetLeft, top: b.offsetTop, width: b.offsetWidth, height: b.offsetHeight }; }
function slideKnob(k, from, to) {   // liquid move: stretch over both positions, then settle
  if (!from || calmOn()) return;
  if (from.left === to.left && from.top === to.top && from.width === to.width) return;
  const mid = { left: Math.min(from.left, to.left), top: Math.min(from.top, to.top),
    width: Math.max(from.left + from.width, to.left + to.width) - Math.min(from.left, to.left),
    height: Math.max(from.top + from.height, to.top + to.height) - Math.min(from.top, to.top) };
  const px = (r, sq) => ({ left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px", transform: `scale(${sq})` });
  return k.animate([px(from, 1), { ...px(mid, 0.94), offset: 0.45 }, px(to, 1)], { duration: 460, easing: "cubic-bezier(.3,1.25,.5,1)" });
}
// only touch the class when it really changes: even a class that is already there counts as a change for the
// MutationObserver below, which then measured every switch again in every frame (an endless loop that cost smooth scrolling)
const slideCls = (g, on) => { if (g.classList.contains("slide") !== on) g.classList.toggle("slide", on); };
// a switch that its page builds again while the knob glides (saved, then drawn anew) has no name of its own: it is found
// again by its labels and its place among the switches with the same labels
function segSig(g) {
  const t = (x) => [...x.querySelectorAll(":scope > button")].map((b) => b.textContent).join("|"), me = t(g);
  return "~" + me + "#" + [...document.querySelectorAll(KNOB_GROUPS)].filter((x) => t(x) === me).indexOf(g);
}
function placeSegKnob(g, b, animate) {
  // tapped, but not yet saved: the knob stays at the tapped button and is not pulled back to the old one meanwhile
  const want = g._want?.isConnected && performance.now() < g._wantT ? g._want : null;
  b = b || want || g.querySelector(":scope > button.on");
  let k = g.querySelector(":scope > .segknob");
  if (!b || !b.offsetWidth) { slideCls(g, false); if (k) k._at = null; return; }
  const key = g.id || (g.classList.contains("climrange") ? "climrange" : "");   // switches that get redrawn
  if (!k) {   // a redrawn switch (e.g. the climate range) continues the slide from where the old one was
    k = Object.assign(document.createElement("span"), { className: "segknob", ariaHidden: "true" }); g.prepend(k);
    const m = knobMem.get(key || segSig(g)), ago = m ? performance.now() - m.t : 1e9;
    k._at = m?.at || null;
    if (m?.from && ago < 460) {    // the old switch was mid-slide: finish that slide here
      slideCls(g, true); const to = knobRect(b);
      Object.assign(k.style, { left: to.left + "px", top: to.top + "px", width: to.width + "px", height: to.height + "px" });
      const a = lensMotion() ? k.animate(lensFrames(m.from, to), { duration: 440 }) : null;
      if (a) { a.currentTime = Math.min(ago, 439); lensRide(k, g, a); }
      k._at = to; if (key) knobMem.set(key, { ...m, at: to }); return;
    }
  }
  slideCls(g, true);   // positioned first: the offsets below must be measured inside the switch itself
  const to = knobRect(b);
  const moved = animate && k._at && (k._at.left !== to.left || k._at.top !== to.top);
  // the glass switches and the options list: the knob lifts into a drop of glass and glides over (as in the tab bar)
  if (moved && lensMotion()) {
    // the options list on the computer stands upright in a narrow panel: there the lens lifts only a few pixels (at the
    // full lift it stuck out of the panel at both sides) and stays flat (see lensFollow)
    k._flat = g.id === "optnav" && getComputedStyle(g).flexDirection === "column";
    const up = k._flat ? 1 + Math.min(LENS_UP - 1, 12 / to.width) : LENS_UP;
    k.getAnimations().forEach((a) => a.cancel()); lensRide(k, g, k.animate(lensFrames(k._at, to, false, up), { duration: 440 }));
  }
  else if (animate) slideKnob(k, k._at, to);
  Object.assign(k.style, { left: to.left + "px", top: to.top + "px", width: to.width + "px", height: to.height + "px" });
  if (!key && moved) knobMem.set(segSig(g), { at: to, from: k._at, t: performance.now() });
  if (key) knobMem.set(key, moved ? { at: to, from: k._at, t: performance.now() } : { ...(knobMem.get(key) || {}), at: to });
  k._at = to;
}
document.addEventListener("click", (e) => {   // start the slide right away, before the view redraws
  const b = e.target.closest("button"), g = b?.parentElement;
  if (!g || !g.matches(KNOB_GROUPS)) return;
  g._want = b; g._wantT = performance.now() + 900; setTimeout(syncSegKnobs, 950);      // not chosen after all: back to the old one
  placeSegKnob(g, b, true);
}, true);
let segRaf = 0;
function syncSegKnobs() { segRaf = 0; document.querySelectorAll(KNOB_GROUPS).forEach((g) => placeSegKnob(g, null, false)); }
new MutationObserver(() => { if (!segRaf) segRaf = requestAnimationFrame(syncSegKnobs); })
  .observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "hidden"] });
addEventListener("resize", () => { if (!segRaf) segRaf = requestAnimationFrame(syncSegKnobs); });
function showView(v) {
  if (v === "shop") v = "catalog";   // the shopping list lives in the catalog since 1.0.0-alpha.6
  if (v !== view && !leaveOk && (cabOpenEdits() || sortOpenEdits())) { moveTabKnob(true); leaveAsk(() => showView(v)); return; }
  view = v;
  if (v !== "catalog") closeListDlg(true);
  document.body.dataset.view = v;
  document.querySelectorAll("button[data-view]").forEach((b) => b.classList.toggle("on", b.dataset.view === v));
  moveTabKnob(true); syncTabbar();
  for (const id of ["storage", "printerview", "print", "catalog", "statsview", "reorg", "tools"]) $("#" + id).hidden = v !== id;
  placePrinter();
  closeNav(); window.scrollTo(0, 0);
  if (v === "catalog") loadCatalog();
  if (v === "reorg") drawReorg();
  if (v === "tools") { resetOpts(); loadRemote(); loadUpdate(); loadBrands(); loadPrices(); loadOrders(); drawBulk(); loadOffsite(); loadPush(); loadBambuCfg(); loadArchive(); }
  if (v === "statsview") loadStatsView();
  drawBatch();
}
async function loadCatalog() { catalogData = await api("api/catalog"); drawCatalog(); }
function drawCatalog() {
  if (!catalogData) return;
  // #81: one status filter (all / in stock / missing / on the list / on the way / below minimum), material, search
  const onlyOwned = $("#onlyowned").checked, cst = catFilter.state, mat = catFilter.mat, q = catFilter.q.trim().toLowerCase();
  const showDisc = !!SET().show_discontinued; $("#showdisc").checked = showDisc;
  const mats = [...new Set(catalogData.map((l) => catMat(l.line)))].sort();
  const ms = $("#catmat"), mh = `<option value="">${esc(L("All materials"))}</option>` + mats.map((m) => `<option value="${esc(m)}"${m === mat ? " selected" : ""}>${esc(m)}</option>`).join("");
  if (ms._html !== mh) { ms._html = mh; ms.innerHTML = mh; }
  document.querySelectorAll("#catstate [data-cst]").forEach((b) => { b.classList.toggle("on", b.dataset.cst === cst); b.setAttribute("aria-checked", b.dataset.cst === cst); });
  chipInView($("#catstate"));
  const hit = (p, l) => {
    const st = catState(p.id);
    if (cst === "stock" && !p.owned) return false;
    if (cst === "missing" && (p.owned || p.discontinued)) return false;
    if (cst === "list" && !["list", "cart"].includes(st)) return false;
    if (cst === "way" && !["ordered", "shipped"].includes(st)) return false;
    if (cst === "below" && !isBelow(p)) return false;
    if (q && !`${l.line} ${cname(p)} ${p.name_en || ""} ${p.bambu_no || ""}`.toLowerCase().includes(q)) return false;
    return true;
  };
  let shown = 0;
  const lines = catalogData.filter((l) => (!onlyOwned || l.owned || q || cst === "list" || cst === "way") && (!mat || catMat(l.line) === mat));
  $("#catlines").innerHTML = lines.map((l) => {
    // discontinued colours: hidden unless switched on (or you still have a spool of them)
    const prods = l.products.filter((p) => (!p.discontinued || showDisc || p.owned) && hit(p, l));
    shown += prods.length;
    if (!prods.length) return "";
    // #70: the bar shows the colors in stock, on the way (ordered, shipped) and on the shopping list
    const act = l.products.filter((p) => !p.discontinued && !p.owned), stOf = (p) => catState(p.id);
    const way = act.filter((p) => ["ordered", "shipped"].includes(stOf(p))).length, lst = act.filter((p) => ["list", "cart"].includes(stOf(p))).length;
    const pc = (n) => (100 * n / Math.max(1, l.total)).toFixed(2) + "%";
    const leg = [[l.owned, "b-stock", L("in stock")], [way, "b-way", L("on the way")], [lst, "b-list", L("on the list")],
      [l.total - l.owned - way - lst, "b-rest", L("missing")]].filter((x) => x[0] > 0);
    return `<div class="catline"><h3>${esc(l.line)}${l.info ? ` <button class="small linfo" data-linfo="${esc(l.line)}" title="${esc(L("About {0}", l.line))}" aria-label="${esc(L("About {0}", l.line))}">i</button>` : ""} <span class="sub">${T("colorsOf", l.owned, l.total)}${l.complete ? " · ✓ " + T("complete") : ""}</span></h3>
      <div class="bar segbar" title="${esc(leg.map((x) => x[0] + " " + x[2]).join(" · "))}"><i class="b-stock" style="width:${pc(l.owned)}"></i><i class="b-way" style="width:${pc(way)}"></i><i class="b-list" style="width:${pc(lst)}"></i></div>
      ${way || lst ? `<div class="barleg">${leg.map((x) => `<span class="${x[1]}"><i></i>${x[0]} ${esc(x[2])}</span>`).join("")}</div>` : ""}
      <div class="colors">${prods.map((p) => `<div class="color ${p.owned ? "" : "missing"}${p.discontinued ? " disc" : ""}${isBelow(p) ? " below" : ""}${catState(p.id) ? " s-" + catState(p.id) : ""}" data-cat="${p.id}" data-slot-ref="${esc(p.cabinet_slot ?? "")}">
        ${sw(p)}<span class="cname">${esc(cname(p))}<br><span class="sub">${esc(p.bambu_no ?? "")}</span>${soldIcon(p)}${p.discontinued ? `<br><span class="discmark" title="${esc(L("Bambu Lab no longer sells this color"))}">${L("no longer available")}</span>` : ""}</span>
        <span class="meta">${p.owned ? `<b>${esc(p.cabinet_slot ?? "")}</b><br>${wantOf(p) ? minCount(p) : T("spools", p.owned)}` : wantOf(p) ? minCount(p) : p.discontinued || isNoted(p.id) ? "" : T("missing")}${isNoted(p.id) ? `${p.owned || wantOf(p) ? "<br>" : ""}<span class="notedmark">${notedLabel(p.id)}</span>` : ""}</span></div>`).join("")}</div></div>`;
  }).join("") || `<p class="sub catempty">${L("No colors match this filter.")}</p>`;
  $("#catcount").textContent = cst || q ? Lp(shown, "{0} color", "{0} colors") : "";
}
// #81: catalog filters, remembered on this device
const catMat = (line) => (/^Support/i.test(line) ? "Support" : String(line).split(/[\s-]/)[0]);
let catFilter = { state: "", mat: "", q: "" };
try { catFilter = { ...catFilter, ...JSON.parse(pref("catFilter", "{}")), q: "" }; } catch (e) {}
const saveCatFilter = () => setPref("catFilter", JSON.stringify({ state: catFilter.state, mat: catFilter.mat }));
document.querySelectorAll("#catstate [data-cst]").forEach((b) => (b.onclick = () => { catFilter.state = b.dataset.cst; saveCatFilter(); drawCatalog(); }));
$("#catmat").onchange = () => { catFilter.mat = $("#catmat").value; saveCatFilter(); drawCatalog(); };
$("#catq").oninput = () => { catFilter.q = $("#catq").value; drawCatalog(); };
$("#onlyowned").onchange = drawCatalog;
$("#hmsquiet").onchange = async () => { await saveSettings({ hms_quiet: $("#hmsquiet").checked }); };
// advanced control: switched on only after the user knows what LAN-only mode costs
$("#lanctl").onchange = async () => {
  const on = $("#lanctl").checked;
  if (on && !await askConfirm(`${esc(L("This only works when your printer runs in LAN-only mode with developer mode (on the printer: Settings › LAN only, then developer mode). In this mode you can no longer control the printer with the Bambu Handy app or through the cloud. Bambu Studio and PixxelSpool keep working in your network. For that, add the printer in Bambu Studio with its IP address and access code (the printer shows both)."))}</p>
    <p class="liab">${esc(L("PixxelSpool then sends commands straight to your printer: temperatures, fans, axes, loading and unloading. Bambu does not officially support this. Use at your own risk; we accept no liability for damage to the printer, accessories or prints."))}`,
    { html: true, title: L("Turn on advanced control?"), ok: L("Turn on") })) { $("#lanctl").checked = false; return; }
  await saveSettings({ lan_control: on }); await loadPrinter();
};
// advanced control on: each printer with what it allows, read from its own status (nothing is sent)
function drawLanPrinters() {
  const box = $("#lanprn"); if (!box) return;
  const ps = printerData?.printers || [];
  box.hidden = SET().lan_control !== true || !ps.length;
  if (box.hidden) return;
  const st = (p) => !p.connected ? ["off", L("Not connected")] : p.locked ? ["warn", L("Developer mode off")] : ["ok", L("Can be controlled")];
  box.innerHTML = ps.map((p) => { const [k, t] = st(p); return `<div class="optrow"><span>${esc(p.printer_name || p.model || p.id)}${k === "warn" ? `<small class="ohint">${esc(L("To control it, on the printer: Settings › LAN only, then developer mode."))}</small>` : ""}</span><span class="lanst ${k}">${esc(t)}</span></div>`; }).join("");
}
$("#exthide").onchange = async () => { await saveSettings({ show_ext: !$("#exthide").checked }); drawAms(); drawPrinter(); };
$("#jobdoneh").onchange = async () => { await saveSettings({ job_done_h: +$("#jobdoneh").value }); };
$("#arcon").onchange = async () => { await saveSettings({ archive: $("#arcon").checked }); };
$("#arcgb").onchange = async () => {
  // ARC-1: less room deletes the files printed longest ago right away: say which, and only after a yes
  const gb = +$("#arcgb").value, was = +(SET().archive_gb ?? 5);
  if (gb < was) {
    let d = null; try { d = await api("api/archive"); } catch (e) {}
    const fs = (d?.files || []).slice().sort((a, b) => { const x = String(a.used || a.added || ""), y = String(b.used || b.added || ""); return x < y ? -1 : x > y ? 1 : a.sha < b.sha ? -1 : 1; });
    let total = fs.reduce((n, f) => n + (f.size || 0), 0); const gone = [];
    for (const f of fs) { if (total <= gb * 2 ** 30) break; gone.push(f); total -= f.size || 0; }
    if (gone.length) {
      const names = gone.slice(0, 8).map((f) => fileStem(f.name)).join(", ") + (gone.length > 8 ? ", …" : "");
      if (!await askConfirm(`${L("This deletes {0} for good ({1}), the ones printed longest ago:", Lp(gone.length, "{0} file", "{0} files"), fmtSize(gone.reduce((n, f) => n + (f.size || 0), 0)))} ${names}`,
        { title: L("Less room for print files?"), ok: L("Delete"), danger: true })) { $("#arcgb").value = String(was); return; }
    }
  }
  await saveSettings({ archive_gb: gb }); setTimeout(loadArchive, 1500);
};
$("#arcbak").onchange = async () => { await saveSettings({ archive_backup: $("#arcbak").checked }); };
document.querySelectorAll("[data-amsview]").forEach((b) => (b.onclick = async () => { await saveSettings({ ams_view: b.dataset.amsview }); drawAms(); }));
$("#fitwarn").onchange = async () => { await saveSettings({ fit_warn: $("#fitwarn").checked }); };
$("#askempty").onchange = async () => { await saveSettings({ ask_empty: $("#askempty").checked }); };
$("#spacewarn").onchange = async () => { await saveSettings({ space_warn: $("#spacewarn").checked }); };
$("#calmset").onchange = () => { setPref("calm", $("#calmset").checked ? "1" : "0"); applyCalm(); };
$("#hlpulse").onchange = () => { setPref("hlPulse", $("#hlpulse").checked ? "1" : "0"); applyCalm(); };
$("#hldim").onchange = () => { setPref("hlDim", $("#hldim").checked ? "1" : "0"); applyCalm(); };
$("#showreach").onchange = async () => { await saveSettings({ show_reach: $("#showreach").checked }); if (panel) render(); drawInsights(); };
$("#showdisc").onchange = async () => { await saveSettings({ show_discontinued: $("#showdisc").checked }); drawCatalog(); };
// minimum stock in the catalog: own minimum of the color, else the default for every color you have (or had)
const wantOf = (p) => minStock(p.id) || (p.ever ? +(SET().min_stock_all || 0) : 0);
const isBelow = (p) => wantOf(p) > 0 && p.owned < wantOf(p);
const minCount = (p) => `<span class="minc${isBelow(p) ? " low" : ""}" title="${esc(L("{0} of {1} in stock", p.owned, wantOf(p)))}">${p.owned} / ${wantOf(p)}</span>`;
// tapping a color: a card with stock and minimum (changed right there), your spools (tap = show in storage), shop and list
let catSheet = null;
function drawCatSheet() {
  catSheet?.el.querySelector(".dlg")?.classList.add("detsheet");
  return drawCatSheetNew();
}
// the color card: head, "+N to the shopping list" (or the list entry), stock and minimum as tiles, your spools as a list
function drawCatSheetNew() {
  const c = catSheet; if (!c || c.info) return;
  const p = catalogData?.flatMap((l) => l.products).find((x) => x.id === c.pid) || c.p; c.p = p;
  const sps = spoolsOf(p.id), want = wantOf(p), own = minStock(p.id), below = isBelow(p);
  const nt = openOf(p.id), need = needOf(p), ordN = orderedOf(p.id), li = lineOf(p)?.info;
  const where = (s) => s.ams_slot ? amsWhere(s) : s.slot_id ?? "–";
  const more = [li ? `<button data-cs="lineinfo">${esc(L("About {0}", p.line))}</button>` : ""];
  const main = nt || p.discontinued ? [] : [`<button class="primary" data-cs="add">${esc(L("+{0} to the shopping list", need))}</button>`];
  const shopRow = p.discontinued ? "" : `<a class="drow tap" href="${shopUrl(p)}" target="_blank" rel="noopener"><dt>${L("Shop")}</dt><dd>${esc(p.brand || "Bambu Lab")}${CHEV}</dd></a>`;
  c.el.querySelector(".dlg").innerHTML = `<button class="sheetx" data-cs="close" aria-label="${esc(L("Close"))}">×</button>
    ${detHead(sw(p, "lg"), esc(cname(p)), `${esc(p.line)}${p.bambu_no ? " · " + esc(p.bambu_no) : ""}`, main.length ? [] : more)}
    ${p.discontinued ? `<p class="sub discmark">${L("Bambu Lab no longer sells this color.")}</p>` : p.sold_as ? `<p class="sub soldnote">${soldIcon(p)} ${esc(soldText(p))}</p>` : ""}
    ${main.length ? detMain(main, more) : ""}
    ${nt ? `<div class="csnoted"><span class="grow">${L("On your shopping list")}</span>
      ${refillBtn(nt, 'data-cs="refill"')}${stateSel(nt, "data-csstate")}
      <span class="qty"><button class="small" data-cs="q-" aria-label="${esc(nt.qty > 1 ? L("One less") : L("Remove from shopping list"))}">${nt.qty > 1 ? "−" : "×"}</button><b>${nt.qty}</b><button class="small" data-cs="q+" aria-label="${esc(L("One more"))}">+</button></span></div>` : ""}
    ${detTiles(detTile(L("In stock"), `${p.owned}${want ? ` <small>/ ${want}</small>` : ""}`, { cls: below ? "low" : "", foot: ordN ? esc(Lp(ordN, "{0} spool ordered", "{0} spools ordered")) : "" }),
      `<div class="dtile"><span class="dlab">${L("Minimum stock")}</span><span class="qty"><button class="small" data-cs="min-" ${want ? "" : "disabled"} aria-label="${esc(L("One less"))}">−</button><b>${want || "–"}</b><button class="small" data-cs="min+" aria-label="${esc(L("One more"))}">+</button></span>${want && !own ? `<span class="dfoot">${L("default for all colors")}</span>` : ""}</div>`)}
    ${sps.length ? detList(sps.map((s) => detRow(`${sw(s)}<span>${esc(where(s))}${s.in_cabinet || s.ams_slot ? "" : ` <span class="sub">· ${L("reserve")}</span>`}</span>`,
        `${spoolPct(s) != null ? `${spoolPct(s)} %` : ""}${s.is_refill ? `<span class="sub">${T("refill")}</span>` : ""}`, { mark: "chev", attr: `data-cs="show" data-id="${s.id}" title="${esc(L("Show in storage"))}"` })))
      : `<p class="sub">${L(p.owned ? "In use or in the AMS." : "Not in your storage.")}</p>`}
    ${detList([li?.uvp != null && !euroOnly() ? detRow(L("Price"), esc(li.uvp_refill != null ? L("RRP {0}, refill {1}", eur(li.uvp), eur(li.uvp_refill)) : L("RRP {0}", eur(li.uvp)))) : "", shopRow])}
    <p class="sub csmail"><a class="catmail" href="mailto:contact@pixxelhoff.com" data-pid="${p.id}">${L("Something wrong with this color? Let us know")}</a></p>`;
}
async function catSheetAct(b) {
  const c = catSheet, p = c.p, a = b.dataset.cs, nt = openOf(p.id);
  const shop = async (body) => { insights = await api("api/shoplist", { method: "POST", body: { product_id: p.id, ...body } }); drawInsights(); drawCatalog(); };
  try {
    if (a === "close") return closeCatSheet();
    if (a === "lineinfo") return openLineInfo(p.line);
    if (a === "show") { const id = +b.dataset.id; closeCatSheet(); showView("storage"); return showSpool(await api(`api/spools/${id}`)); }
    if (a === "min+" || a === "min-") {
      const n = Math.max(0, Math.min(99, wantOf(p) + (a === "min+" ? 1 : -1)));
      insights = await api("api/minstock", { method: "POST", body: { product_id: p.id, n } }); await refresh();
    }
    if (a === "add") await shop({ on: true, qty: needOf(p) });
    if (a === "refill") await shop({ refill: !nt?.refill });
    if (a === "state") { await shop({ state: b.value }); if (b.value === "ordered") spaceInfo(); }
    if (a === "q+" || a === "q-") { const q = (nt?.qty || 1) + (a === "q+" ? 1 : -1); await shop(q < 1 ? { on: false } : { on: true, qty: Math.min(99, q) }); }
  } catch (e) { toast(tr(e.message)); }
  drawCatSheet();
}
function closeCatSheet() {
  const c = catSheet; if (!c) return; catSheet = null;
  document.removeEventListener("keydown", c.key, true);
  c.el.classList.remove("in"); setTimeout(() => c.el.remove(), 180); c.prev?.focus?.();
}
// beta.15: what Bambu Lab sells (as of the store check in bambu_katalog.json): only as refill / only with a spool
const asOfText = (ym) => { const [y, m] = String(ym || "").split("-").map(Number); return y && m ? String(m).padStart(2, "0") + (LANG === "de" ? "." : "/") + y : ""; };
const lineOf = (p) => catalogData?.find((l) => l.line === p.line);
const soldText = (p) => {
  const d = asOfText(lineOf(p)?.info?.as_of);
  if (p.sold_as === "refill") return d ? L("Bambu Lab sells this color only as a refill (as of {0}).", d) : L("Bambu Lab sells this color only as a refill.");
  if (p.sold_as === "spool") return d ? L("Bambu Lab sells this color only with a spool (as of {0}).", d) : L("Bambu Lab sells this color only with a spool.");
  return "";
};
const SPOOL_SVG = `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg>`;
const NOSPOOL_SVG = `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="8" cy="8" r="2" fill="currentColor"/><path d="M2.5 13.5 13.5 2.5" stroke="currentColor" stroke-width="1.8"/></svg>`;
const soldIcon = (p) => p.discontinued || !p.sold_as ? "" : `<span class="soldicon ${p.sold_as}" title="${esc(soldText(p))}" aria-label="${esc(soldText(p))}" role="img">${p.sold_as === "refill" ? NOSPOOL_SVG : SPOOL_SVG}</span>`;
// beta.15: line info (i): RRP, features and notes in the same order and wording for every line; warnings in red
function lineNotes(i) {
  const n = [], ok = (t) => n.push([t, false]), warn = (t) => n.push([t, true]);
  const tol = (x) => (+x).toLocaleString(NUMLOC(), { minimumFractionDigits: 2 });
  if (i.dia === "285") ok(L("Diameter: 2.85 mm ± {0} mm", tol(0.05)));
  else ok(i.dia ? L("Diameter: 1.75 mm ± {0} mm", tol(i.dia)) : L("Diameter: 1.75 mm"));
  if (i.weight === "05") ok(L("Only as a 0.5 kg spool"));
  if (i.weight === "05_1") ok(L("As a 0.5 kg and a 1 kg spool"));
  if (i.only === "h3c") warn(L("Only for the Bambu Lab H3C and P3C"));
  if (i.only === "x1e") warn(L("Only for the X1E and H2 series"));
  if (i.ams === "all") ok(L("Works with all AMS units"));
  if (i.ams === "nolite" || i.ams === "glow") ok(i.ams === "glow" ? L("Works with AMS 2 Pro, AMS HT and AMS, but wears them faster") : L("Works with AMS 2 Pro, AMS HT and AMS"));
  if (i.ams === "limited") warn(L("External spool recommended, works only to a limited extent in AMS, AMS 2 Pro and AMS HT"));
  if (i.ams === "nolite" || i.ams === "glow" || i.ams === "limited") warn(L("Not for the AMS lite"));
  if (i.ams === "ht") warn(L("Only for the AMS HT, not for AMS 2 Pro, AMS or AMS lite"));
  if (i.ams === "external" || i.ams === "external_all") warn(L("External spool only, not for any AMS"));
  if (i.n02 === "no") warn(L("Not for the 0.2 mm nozzle"));
  if (i.n02 === "norec") warn(L("0.2 mm nozzle not recommended"));
  if ((i.extra || []).includes("n06")) ok(L("0.6 mm nozzle recommended"));
  if (i.steel === "hard") warn(L("Needs a hardened steel nozzle, not for stainless steel"));
  if (i.steel === "norec") warn(L("Stainless steel nozzle not recommended, use a hardened one"));
  if (i.encl) warn(L("Needs an enclosed printer"));
  if (i.only === "support") warn(L("Only for supports, not for whole models"));
  if (i.only === "support_if") warn(L("Only for support interfaces, not for whole models"));
  if (i.dry === "must") warn(L("Dry before use"));
  if (i.dry === "rec") ok(L("Drying before use recommended"));
  const ex = i.extra || [];
  if (ex.includes("clean")) warn(L("Clean the build plate before printing"));
  if (ex.includes("wall40")) warn(L("Slow the outer wall down to 40 mm/s"));
  if (ex.includes("wall50")) ok(L("Outer wall at 50 mm/s for the best shine"));
  if (ex.includes("tips")) ok(L("Read Bambu Lab's printing tips before printing"));
  if (ex.includes("cardboard")) ok(L("Comes on a cardboard spool"));
  if (ex.includes("pacf")) ok(L("Improved version of PA-CF (PA-CF is discontinued)"));
  if (ex.includes("asacf")) warn(L("Currently not available: the 1 kg spool is being discontinued, a new size will follow"));
  return n;
}
const eur = (v) => v.toLocaleString(LOCALE, { style: "currency", currency: "EUR" });   // store prices are in euro
function openLineInfo(name) {
  const l = catalogData?.find((x) => x.line === name), i = l?.info; if (!i) return;
  closeCatSheet();
  const feat = (i.feat || []).map((f) => f[LANG] || f.en), notes = lineNotes(i), d = asOfText(i.as_of);
  const nRef = l.products.filter((p) => !p.discontinued && p.sold_as === "refill").length, nSp = l.products.filter((p) => !p.discontinued && p.sold_as === "spool").length;
  const wrap = document.createElement("div"); wrap.className = "dlgwrap";
  wrap.innerHTML = `<div class="dlg catsheet lineinfo" role="dialog" aria-modal="true" aria-label="${esc(name)}">
    <button class="sheetx" data-cs="close" aria-label="${esc(L("Close"))}">×</button>
    <div class="cshead"><div><b>${esc(name)}</b><span class="sub">${euroOnly() ? "" : i.uvp != null ? esc(i.uvp_refill != null ? L("RRP {0}, refill {1}", eur(i.uvp), eur(i.uvp_refill)) : L("RRP {0}", eur(i.uvp))) : esc(L("No RRP listed"))}</span></div></div>
    <ul class="linotes">${feat.map((t) => `<li>${esc(t)}</li>`).join("")}${notes.map(([t, w]) => `<li class="${w ? "warn" : "tech"}">${esc(t)}</li>`).join("")}</ul>
    ${nRef || nSp ? `<p class="sub">${nSp ? `${SPOOL_SVG.replace("<svg", '<svg class="soldicon spool"')} ${esc(Lp(nSp, "{0} color only with a spool", "{0} colors only with a spool"))}` : ""}${nRef && nSp ? "<br>" : ""}${nRef ? `${NOSPOOL_SVG.replace("<svg", '<svg class="soldicon refill"')} ${esc(Lp(nRef, "{0} color only as a refill", "{0} colors only as a refill"))}` : ""}</p>` : ""}
    <p class="sub">${esc(d ? L("As listed in the Bambu Lab store, {0}.", d) : L("As listed in the Bambu Lab store."))}</p></div>`;
  document.body.append(wrap);
  const key = (e) => { if ([...document.querySelectorAll(".dlgwrap")].pop() !== wrap) return;   // a question on top of it gets the keys
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeCatSheet(); } };
  catSheet = { el: wrap, key, prev: document.activeElement, info: true };
  document.addEventListener("keydown", key, true);
  wrap.onclick = (e) => { if (e.target === wrap || e.target.closest("[data-cs=close]")) closeCatSheet(); };
  requestAnimationFrame(() => wrap.classList.add("in"));
  wrap.querySelector(".sheetx")?.focus();
}
$("#catlines").addEventListener("click", (e) => {
  const ib = e.target.closest("[data-linfo]");
  if (ib) return openLineInfo(ib.dataset.linfo);
  const el = e.target.closest("[data-cat]");
  if (!el) return;
  const pid = +el.dataset.cat, p = catalogData.flatMap((l) => l.products).find((x) => x.id === pid);
  if (p) openCatSheet(pid, p);
});
function openCatSheet(pid, p) {
  closeCatSheet();
  const wrap = document.createElement("div"); wrap.className = "dlgwrap";
  wrap.innerHTML = `<div class="dlg catsheet" role="dialog" aria-modal="true"></div>`;
  document.body.append(wrap);
  const key = (e) => { if ([...document.querySelectorAll(".dlgwrap")].pop() !== wrap) return;   // a question on top of it gets the keys
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeCatSheet(); }
    else if (e.key === "Enter" && e.target.closest?.("li[data-cs=show]")) catSheetAct(e.target.closest("[data-cs]")); };
  catSheet = { pid, p, el: wrap, key, prev: document.activeElement };
  document.addEventListener("keydown", key, true);
  wrap.onclick = (e) => { if (e.target === wrap) return closeCatSheet(); const b = e.target.closest("[data-cs]"); if (b && !b.disabled) catSheetAct(b); };
  wrap.onchange = (e) => { const sel = e.target.closest("[data-csstate]"); if (sel) { sel.dataset.cs = "state"; catSheetAct(sel); } };
  drawCatSheet();
  requestAnimationFrame(() => wrap.classList.add("in"));
  wrap.querySelector(".sheetx")?.focus();
}

let reorgData = [];
async function loadReorg() {
  reorgData = await api("api/reorg");
  $("#reorgcount").textContent = reorgData.length || "";
  document.querySelectorAll('button[data-view="reorg"]').forEach((b) => (b.hidden = !reorgData.length));   // only the button: <body> has data-view too
  if (view === "reorg") { if (reorgData.length) drawReorg(); else { showView("storage"); toast(T("reorgEmpty")); } }
  drawSortBar();
}
function drawReorg() {
  $("#reorglist").innerHTML = reorgData.length ? reorgData.map((st, i) => `<li class="${st.ready ? "" : "wait"}">
    ${sw(st.spool)}<span>${title(st.spool)}<br><span class="sub">${esc(st.spool.bambu_no ?? "")}</span></span>
    <span class="path">${esc(st.from)} → ${esc(st.to ?? T("noRoom"))}</span>
    ${st.ready ? `<button class="primary" data-step="${i}">${T("done")}</button>` : ""}</li>`).join("")
    : `<li>${T("reorgEmpty")}</li>`;
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-tidystep]"); if (b) { b.disabled = true; tidyDo(+b.dataset.tidystep); return; }
  if (e.target.closest("[data-tidyend]")) tidyEnd();
  if (e.target.closest("[data-tidyredo]")) { TIDY = null; TIDY_OPEN = false; TIDY_LIST = false; tidySave(); SORT.on = false; tidyStart(SORT.cab || ""); }
  if (e.target.closest("[data-tidyopen]")) tidyOpen();
  if (e.target.closest("[data-tidyclose]")) { TIDY_OPEN = false; TIDY_LIST = false; drawStorage(); drawSortBar(); }
  if (e.target.closest("[data-tlist]")) { TIDY_LIST = !TIDY_LIST; drawSortBar(); }
  const nv = e.target.closest("[data-tnav]"); if (nv) tidyNav(+nv.dataset.tnav);
  const li = e.target.closest("[data-tpick]"); if (li && !e.target.closest("button")) { TIDY.cur = +li.dataset.tpick; TIDY.focus = null; TIDY_LIST = false; tidySave(); drawStorage(); drawSortBar(); tidyShow(); }
});
$("#reorglist").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-step]");
  if (!b) return;
  const st = reorgData[Number(b.dataset.step)];
  try { await api(`api/spools/${st.spool.id}/move`, { method: "POST", body: { slot_id: st.to } }); toast(T("movedTo", st.to)); }
  catch (err) { toast(err.message); }
});

// ------------------------------------------------------------ bulk inventory, reset
let batch = { active: false, items: [] };
function batchLabel(r) {
  const o = r.product || r.spool;
  return o ? `${sw(o)}<span>${title(o)} <span class="sub">${esc(o.bambu_no ?? "")}</span></span>` : `<span>${esc(r.tag?.detailed_type ?? "?")}</span>`;
}
const manyKind = (r, spare) => (spare ? T("bSpare") : { new: T("bNew"), linked: T("bLinked"), known: T("bKnown"), unmapped: T("bUnknown"), duplicate: T("bDuplicate") }[r.kind] || "");
// Arrange › Store many spools, in the storage: 1 scan them (the server keeps the list, also over a restart), 2 preview:
// only into free slots or the whole storage in a new order (the new spools are in the reserve by then), 3 put them away:
// hold any spool to the reader and PixxelSpool shows its slot (tidying up, "empty first"), 4 where everything went
function drawBatch() {
  const bar = $("#batchbar"), away = !!batch.active && view !== "storage";      // on another page: a bar back to it
  bar.hidden = !away; document.body.classList.toggle("batching", away);
  if (away) bar.innerHTML = `<span class="grow">${esc(Lp(batch.items.length, "Storing many spools · {0} spool scanned", "Storing many spools · {0} spools scanned"))}</span>
    <button type="button" data-bopen style="background:#fff;color:var(--accent);font-weight:600">${L("Show")}</button>`;
  if (overview) drawSortBar();
}
// step 1, the card at the bottom: how many, the last ones; the whole list to take one off again
function manyCard() {
  const items = batch.items || [], n = items.length, gap = readerGap(), seen = new Set();
  const noRes = !overview?.slots.some((x) => x.kind === "overflow"), inCab = new Set((overview?.slots || []).filter((x) => x.kind === "cabinet").flatMap((x) => x.spools).map((x) => x.product_id));
  const rows = items.map((r, i) => {
    const pid = r.product?.id ?? r.spool?.product_id, spare = r.kind === "new" && (seen.has(pid) || !r.proposal?.in_cabinet);
    // no place: "already in storage" only when its color is there (or scanned before), else no free slot
    const what = r.kind === "known" && r.spool?.status === "empty" ? L("marked as empty")
      : (r.kind === "duplicate" && !seen.has(pid) && !inCab.has(pid)) || (spare && noRes) ? L("no free slot – no reserve") : manyKind(r, spare);
    if (pid) seen.add(pid);
    return `<li>${batchLabel(r)}<span class="tag badge">${esc(what)}</span>${batch.uids?.[i] ? `<button type="button" class="small iconbtn" data-bremove="${esc(batch.uids[i])}" title="${esc(L("Take off the list"))}" aria-label="${esc(L("Take off the list"))}">×</button>` : ""}</li>`;
  }).reverse();      // all of them, the newest on top; a long list scrolls
  return `<div class="tcard"><span class="tname"><b>${esc(n ? Lp(n, "{0} spool scanned", "{0} spools scanned") : L("Place the first spool on the reader"))}</b>
      <span class="sub">${esc(L("Place the spools on the reader one after the other. The list is kept, also over a restart."))}</span>
      ${gap ? `<span class="sub bgap">${esc(gap.text)} <button type="button" class="small" data-gap>${esc(gap.go)}</button></span>` : ""}</span></div>
    ${n ? `<ul class="batchlist bulklist">${rows.join("")}</ul>` : ""}`;
}
async function manyStart() {
  if (TIDY) { toast(L("First put away the spools of the last tidy-up.")); return tidyOpen(); }
  if (SORT.on) { if (!SORT.target && sortMoved().length) return toast(L("Apply or discard your changes first.")); await sortEnd(false); }
  try { batch = await api("api/batch/start", { method: "POST" }); } catch (e) { return toast(tr(e.message)); }
  panel = null; render(); if (view !== "storage") showView("storage"); drawBatch();
}
async function manyCancel() {
  const n = batch.items.length;
  if (n && !(await ask(Lp(n, "{0} scanned spool is not stored yet. It is dropped.", "{0} scanned spools are not stored yet. They are dropped."),
    { title: L("Cancel bulk inventory?"), ok: L("Discard"), cancel: L("Keep scanning"), danger: true }))) return;
  try { batch = await api("api/batch/cancel", { method: "POST" }); } catch (e) { return toast(tr(e.message)); }
  drawBatch();
}
// new spools in the result list can be marked as refill right away (only corrects the entry, empty spools stay as they are)
const batchRefill = (sp) => `<label class="tgl" title="${esc(L("Refill: filament without its own spool"))}"><input type="checkbox" role="switch" data-brefill="${sp.id}" ${sp.is_refill ? "checked" : ""}><span class="tglui" aria-hidden="true"></span>${T("refill")}</label>`;
document.addEventListener("change", async (e) => {
  const id = e.target.dataset?.brefill; if (!id) return;
  const on = e.target.checked;
  document.querySelectorAll(`[data-brefill="${id}"]`).forEach((c) => (c.checked = on));   // the list and the popup show the same spool
  try { await api(`api/spools/${id}`, { method: "PATCH", body: { is_refill: on ? 1 : 0 } }); refresh(); }
  catch (err) { toast(tr(err.message)); document.querySelectorAll(`[data-brefill="${id}"]`).forEach((c) => (c.checked = !on)); }
});
// step 1 → 2: the scanned spools are stored, the new ones in the reserve for now (colors on their way: from the order?)
async function manyNext() {
  let from = false;
  // spools without a place (no free slot, no reserve) are not stored: say so before
  const dup = batch.items.filter((r) => r.kind === "duplicate");
  if (dup.length && !(await ask(`<p>${esc(Lp(dup.length, "This spool has no place and is not stored (no free slot, no reserve):", "These spools have no place and are not stored (no free slot, no reserve):"))}</p>
      <ul class="batchlist">${dup.map((r) => `<li>${batchLabel(r)}</li>`).join("")}</ul>`, { block: true, cls: "stack", title: L("Not everything can be stored"), ok: L("Go on"), cancel: L("Back") }))) return;
  // spools marked as empty were scanned: store them again?
  const emp = batch.items.filter((r) => r.kind === "known" && r.spool?.status === "empty");
  let restore = [];
  if (emp.length) {
    const a = await ask(`<p>${esc(Lp(emp.length, "This spool is marked as empty:", "These spools are marked as empty:"))}</p>
      <ul class="batchlist">${emp.map((r) => `<li>${batchLabel(r)}</li>`).join("")}</ul><p>${esc(Lp(emp.length, "Store it again?", "Store them again?"))}</p>`,
      { block: true, cls: "stack", title: L("Marked as empty"), ok: L("Store again"), cancel: L("Back"), extra: [{ label: Lp(emp.length, "Leave it empty", "Leave them empty"), value: "empty" }] });
    if (a !== true && a !== "empty") return;
    if (a === true) restore = emp.map((r) => r.tag?.tray_uid).filter(Boolean);
  }
  if (!insights) { try { insights = await api("api/insights"); } catch (e) { /* no question */ } }
  const ord = [...new Map(batch.items.filter((r) => r.kind === "new" || r.kind === "linked").map((r) => [r.product?.id ?? r.spool?.product_id, r])).keys()]
    .map((id) => ordersOf(id)[0]).filter(Boolean);
  if (ord.length) {
    const a = await ask(`<p>${esc(L("You have ordered these colors and scanned spools of them now:"))}</p><ul class="batchlist">${ord.map((o) => `<li>${sw(o)}<span>${title(o)}</span></li>`).join("")}</ul>
      <p>${esc(L("Did these spools come with the order?"))}</p><p class="sub">${esc(L("If so, PixxelSpool ticks them off in the order and takes over the price."))}</p>`,
      { block: true, cls: "stack", title: L("From your order?"), ok: L("Yes, from the order"), cancel: L("Not now"), extra: [{ label: L("No, I had them before"), value: "had" }] });
    if (a !== true && a !== "had") return;
    from = a === true;
  }
  let r; try { r = await api("api/batch/finish", { method: "POST", body: { reserve: true, from_order: from, restore } }); } catch (e) { toast(tr(e.message)); return; }
  const info = { items: r.items, ids: r.items.filter((x) => x.action === "new" && x.spool).map((x) => x.spool.id), from };
  // spools of the stock scanned now (linked, stored again): they get their slot with the new ones, but are never discarded;
  // the tags of the new ones: an id given anew to another spool later is not taken for one of them
  info.linked = r.items.filter((x) => (x.action === "linked" || x.action === "restored") && x.spool).map((x) => x.spool.id);
  info.uids = Object.fromEntries(r.items.filter((x) => x.action === "new" && x.spool).map((x) => [x.spool.id, x.spool.tray_uid]));
  batch = { active: false, items: [] };
  if ((info.ids.length || r.items.some((x) => x.action === "restored")) && r.reserve) {
    // straight to the preview (no bar in between): where the spools are now, the new ones in the reserve
    Object.assign(SORT, { on: true, ops: [], noRes: false, cab: "", target: {}, batch: info,
      start: new Map([...overview.slots.flatMap((sl) => sl.spools.map((x) => [x.id, sl.id])), ...r.items.filter((x) => x.spool?.slot_id).map((x) => [x.spool.id, x.spool.slot_id])]) });
    drawBatch(); return manyPlan("gaps");
  }
  await refresh(); drawBatch();
  if (!info.ids.length) return manyDone(info);
  manyPutAway(info);
}
// the preview survives a reload: what was scanned, the way, the settings and the spools placed by hand
const manySave = () => setPref("manyprev", SORT.batch ? JSON.stringify({ ...SORT.batch, how: SORT.how, pin: SORT.pin || {}, hold: SORT.hold || [] }) : "");
const manyForget = () => setPref("manyprev", "");
async function manyResume() {
  let m; try { m = JSON.parse(pref("manyprev", "") || "null"); } catch (e) { m = null; }
  if (!m?.ids) return;
  // over: put away another way meanwhile, or something else runs now (a spool with the same id but another tag is not one of them)
  const res = new Map(overview.slots.filter((x) => x.kind !== "cabinet").flatMap((x) => x.spools).map((x) => [x.id, x]));
  const ids = m.ids.filter((id) => res.has(id) && (!m.uids?.[id] || res.get(id).tray_uid === m.uids[id])), linked = (m.linked || []).filter((id) => res.has(id));
  if (!ids.length || TIDY || batch.active || SORT.on) return manyForget();
  Object.assign(SORT, { on: true, ops: [], noRes: false, cab: "", target: {}, plan: null, batch: { items: m.items, ids, linked, uids: m.uids, from: m.from, mode: m.mode === "all" ? "all" : "gaps" },
    start: new Map(overview.slots.flatMap((sl) => sl.spools.map((x) => [x.id, sl.id]))), pin: m.pin || {}, hold: m.hold || [], sel: null, before: false });
  if (view !== "storage") showView("storage");
  await tidySuggest("", SORT.batch.mode === "gaps" ? gapsHow(manyScanned()) : m.how || null);
  if (!SORT.plan) await manyPlan(SORT.batch.mode);     // a hand-placed slot is no longer free: start the way anew
}
// step 2 "Later": the new spools are in the reserve by now (in the data); they stay there, or the scans are discarded
// the new spools still in the reserve, in the data (the storage shows the preview): SORT.start
// the scanned spools still in the reserve (new ones, those of the stock linked now, those stored again)
const manyWaiting = () => manyScanned().filter((id) => { const sl = slotById(SORT.start.get(id)); return sl && sl.kind !== "cabinet"; });
async function manyLater() {
  const ids = manyWaiting(), n = ids.length;
  if (!n) return sortEnd(false);
  // discarded: the whole list is undone (server), as if never scanned
  const its = SORT.batch?.items || [], cnt = (a) => its.filter((x) => x.action === a && x.spool).length;
  const nNew = cnt("new"), nLinked = cnt("linked"), nBack = cnt("restored");
  const undo = [nNew && Lp(nNew, "{0} new spool is removed again.", "{0} new spools are removed again."),
    nLinked && Lp(nLinked, "{0} spool of your stock loses the tag it got now.", "{0} spools of your stock lose the tag they got now."),
    nBack && Lp(nBack, "{0} spool is marked as empty again.", "{0} spools are marked as empty again.")].filter(Boolean);
  const v = await ask(`<p>${esc(Lp(n, "{0} scanned spool is in the reserve now, not on its slot yet.", "{0} scanned spools are in the reserve now, not on their slots yet."))}</p>
    <p class="sub">${esc(L("Discarded, everything goes back as if never scanned:"))}</p><ul class="sub">${undo.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>`,
    { block: true, cls: "stack", title: L("Put them away later?"), ok: L("Keep in the reserve"), cancel: L("Back to the preview"),
      extra: [{ label: L("Discard the scans"), value: "discard", danger: true }] });
  if (v === true) return sortEnd(false);        // says where they wait
  if (v !== "discard" || !SORT.batch) return;
  let r; try { r = await api("api/batch/discard", { method: "POST" }); } catch (err) { return toast(tr(err.message)); }
  let k = r.ok ? r.deleted + r.unlinked + r.emptied : 0;
  if (!r.ok) {        // a list stored before this existed: only its new spools (an id given anew to another spool meanwhile is not touched)
    const uids = SORT.batch.uids || {}, gone = (SORT.batch.ids || []).filter((id) => { const sp = allSpools().find((x) => x.id === id); return sp && (!uids[id] || sp.tray_uid === uids[id]); });
    if (gone.length) try { await api("api/spools/bulk", { method: "POST", body: { ids: gone, action: "delete" } }); } catch (err) { return toast(tr(err.message)); }
    k = gone.length;
  }
  SORT.batch = null; manyForget(); await sortEnd(false);
  toast(Lp(k, "{0} scanned spool discarded", "{0} scanned spools discarded"));
}
// only into free slots: the server follows the order the storage has now; the way set for tidying up counts when equal
const gapsHow = (ids) => ({ gaps: true, only: ids, by: TIDY_HOW.by || "color", groups: TIDY_HOW.groups || [] });
// the spools scanned now that wait in the reserve: the new ones and those of the stock linked now (an older one first)
const manyScanned = () => [...(SORT.batch?.ids || []), ...(SORT.batch?.linked || [])];
// step 2: only into free slots (the storage stays as it is) or the whole storage in a new order, as in Reorder
async function manyPlan(mode) {
  if (!SORT.batch) return;
  SORT.batch.mode = mode; SORT.batch.custom = false; SORT.pin = {}; SORT.hold = []; SORT.sel = null; SORT.before = false;
  if (mode === "gaps") return tidySuggest("", gapsHow(manyScanned()));
  // order anew: in the way the storage is ordered now (the gear changes it), not the way set when it was last tidied up
  let w = null;
  try { w = await api(`api/tidy/way?by=${encodeURIComponent(TIDY_HOW.by || "color")}&groups=${encodeURIComponent((TIDY_HOW.groups || []).join(","))}`); } catch (e) { /* the remembered way */ }
  // asis: the server also keeps per storage its own way, the gaps between the blocks and blocks on levels of their own
  await tidySuggest("", w ? { by: w.by, groups: w.groups || [], gap: +TIDY_HOW.gap || 0, rows: null, hue: w.hue ?? null, keep: false, res: !SORT.noRes, orders: TIDY_HOW.orders !== false, asis: true } : null);
}
// no reserve: the new spools have their slots already, putting them away only ticks them off
function manyPutAway(info) {
  const fin = info.ids.map((id) => { const sl = slotOf(id), sp = allSpools().find((x) => x.id === id); return sl && sp && { id, to: sl.id, sp: tidySp(sp), ams: false, park: null, out: false }; }).filter(Boolean);
  if (!fin.length) return manyDone(info);
  TIDY = { steps: [], done: [], mode: "empty", phase: "in", fin, placed: [], batch: info }; tidySave(); tidyOpen();
}
// step 4: where everything went, as a list to print
async function manyDone(info) {
  await refresh();
  const lbl = { new: T("bNew"), linked: T("bLinked"), known: T("bKnown"), unknown: T("bUnknown"), duplicate: T("bDuplicate"), restored: L("stored again") };
  const inCab = new Set(overview.slots.filter((x) => x.kind === "cabinet").flatMap((x) => x.spools).map((x) => x.product_id));
  const what = (x) => x.action === "duplicate" && !inCab.has(x.product?.id) ? L("no free slot – no reserve")
    : x.action === "known" && x.spool?.status === "empty" ? L("marked as empty") : lbl[x.action] || "";
  const idx = new Map(overview.slots.map((sl, i) => [sl.id, i])), at = (x) => (x.spool ? slotOf(x.spool.id) : null);
  const name = (sl) => (!sl ? "–" : sl.kind === "cabinet" ? sl.id : T("shelf", sl.cabinet, sl.row));
  const rows = [...info.items].sort((a, b) => (idx.get(at(a)?.id) ?? 1e9) - (idx.get(at(b)?.id) ?? 1e9)).map((x) => `<li><span class="where2">${esc(name(at(x)))}</span>
      ${x.spool ? batchLabel({ spool: x.spool }) : batchLabel({ product: x.product, tag: x.tag })}<span class="tag badge">${esc(what(x))}</span>${x.action === "new" && x.spool ? batchRefill(x.spool) : ""}</li>`);
  const n = info.ids.length, list = `<ul class="batchlist">${rows.join("")}</ul>`;
  const head = `<p>${esc(n ? Lp(n, "{0} new spool is stored.", "{0} new spools are stored.") : L("No new spool to store."))}${info.from && n ? " " + esc(L("Those from your order are ticked off there, with their price.")) : ""}</p>`;
  while ((await ask(head + list, { block: true, noCancel: true, title: L("Where the spools go"), ok: L("Done"), extra: [{ label: L("Print list"), value: "print" }] })) === "print")
    printList(L("Where the spools go"), list);
}
// print only this list (not the page behind it)
function printList(head, html) {
  $("#printonly")?.remove();
  const box = document.createElement("div"); box.id = "printonly"; box.innerHTML = `<h2>${esc(head)}</h2>${html}`;
  document.body.append(box); document.body.classList.add("printonly");
  addEventListener("afterprint", () => { box.remove(); document.body.classList.remove("printonly"); }, { once: true });
  window.print();
}
$("#batchstart").onclick = () => manyStart();
document.addEventListener("click", async (e) => {
  if (e.target.closest("#bulkmode")) return manyStart();
  if (e.target.closest("[data-bopen]")) { showView("storage"); return; }
  if (e.target.closest("[data-bcancel]")) return manyCancel();
  if (e.target.closest("[data-bnext]")) { e.target.closest("button").disabled = true; return manyNext().finally(() => drawSortBar()); }
  if (e.target.closest("#sortbar [data-gap]")) return openOpt("readertool");
  const rm = e.target.closest("[data-bremove]");
  if (rm) {
    const top = rm.closest(".bulklist")?.scrollTop || 0;      // the list stays where it was scrolled to
    try { batch = await api("api/batch/remove", { method: "POST", body: { uid: rm.dataset.bremove } }); } catch (err) { return toast(tr(err.message)); }
    drawBatch(); const l = $("#sortbar .bulklist"); if (l) l.scrollTop = top; return;
  }
  const md = e.target.closest("[data-bmode]"); if (md && SORT.batch && SORT.batch.mode !== md.dataset.bmode) return manyPlan(md.dataset.bmode);
  if (e.target.closest("[data-bdone]")) { if (manyWaiting().length) return manyLater(); const b = SORT.batch; SORT.batch = null; manyForget(); await sortEnd(false); return manyDone(b); }
});
$("#resetword").addEventListener("input", (e) => ($("#resetbtn").disabled = e.target.value.trim() !== "RESET"));
$("#factorybtn").onclick = async () => {
  const ok = await ask(`<p><b>${esc(L("Everything is deleted: storage, history, statistics, print archive, settings, printer, Home Assistant, password and push."))}</b></p>
    <p>${esc(L("No new backup is made. The automatic backups and the logs stay. We recommend downloading a backup first under Options › Backup."))}</p>
    <p>${esc(L("Type RESET to confirm."))}</p>`, { block: true, warn: true, red: true, wait: 10, title: L("Reset PixxelSpool?"), ok: L("Delete everything"),
    input: { placeholder: "RESET" }, extra: [{ label: L("Back up first"), value: "backup" }] });
  if (ok === "backup") return openOpt("backuptool");
  if (ok == null) return;
  if (ok.trim().toUpperCase() !== "RESET") { toast(L("Please type {0} to confirm", "RESET")); return; }
  try {
    const r = await api("api/factory-reset", { method: "POST", body: { confirm: "RESET" } });
    if (r.restart) await waitRestart();
    else ask(L("Restart PixxelSpool now to finish the reset."), { noCancel: true, title: L("Reset PixxelSpool?") });
  } catch (e) { toast(tr(e.message)); }
};
$("#resetbtn").onclick = async () => {
  try {
    const r = await api("api/reset", { method: "POST", body: { confirm: $("#resetword").value.trim() } });
    $("#resetword").value = ""; $("#resetbtn").disabled = true; panel = null; render();
    toast(T("resetDone", r.removed, r.backup));
  } catch (e) { toast(e.message); }
};

setTimeout(() => document.body.classList.remove("booting"), 4000);   // never stay hidden (server unreachable)
// ------------------------------------------------------------ storage view
// OPT-2/DRU-10: an open spool card follows changes made elsewhere (another device, the AMS, a restored backup); not
// while something is being typed into it. A spool that is gone closes the card.
async function syncPanelSpool() {
  const p = panel; if (p?.kind !== "spool" || !p.spool?.id) return;
  let r; try { r = await fetch(`api/spools/${p.spool.id}`, { cache: "no-store" }); } catch (e) { return; }
  if (panel !== p) return;
  const s = await r.json().catch(() => null); if (!s || panel !== p) return;
  if (!r.ok) { if (s.error === "Spool not found") { panel = null; render(); highlight(null); } return; }
  const keys = ["slot_id", "status", "ams_slot", "printer_id", "price", "remain_pct", "updated_at", "opened_at", "received_at", "note", "container", "ams_auto", "is_refill"];
  if (keys.every((k) => JSON.stringify(s[k] ?? null) === JSON.stringify(p.spool[k] ?? null))) return;
  const el = $("#panel"), typing = el?.contains(document.activeElement) && document.activeElement.matches("input, textarea, select");
  if (p.dateEdit || p.priceEdit || typing) return;
  p.spool = { ...p.spool, ...s }; render();
}
async function refresh() {
  overview = await api("api/overview");
  if (SORT.on && !SORT.before) sortReplay();   // planned sort changes stay visible while new data comes in
  applyLang(); fillSettings();
  drawJob(); checkFit();
  drawProject(); if (imgPts.length) drawImgPick(); if (tmf) drawTmf();
  api("api/insights").then((i) => { insights = i; drawInsights(); drawProject(); }).catch(() => {});
  loadPrinter(); loadClimate(); drawClimWarn();
  if (haSensors === null && overview.ha?.status === "connected") loadSensors();
  setBell(overview.notices);
  drawStorage(); drawStats(); drawReturns(); drawToday(); drawAms(); setReader(overview.reader); setHa(overview.ha); drawLog(); loadReorg(); wizSync();
  if (view === "catalog") loadCatalog();
  syncPanelSpool();
  if ($("#usedtool")?.classList.contains("open")) loadUsedUp();   // a spool put back leaves the used-up list right away
  let resume = null;
  try { resume = sessionStorage.getItem("wizStep"); sessionStorage.removeItem("wizStep"); } catch (e) {}
  if ((resume !== null || overview.settings?.setup_done === false) && !wiz.open) openWizard(+resume || 0);
  document.body.classList.remove("booting");   // shown only now, so a first start goes straight to the wizard
  if (!refresh.done) { refresh.done = true; openSlotHash(); loadUpdate(); if (!wiz.open) { await keepLang(); whatsNew(); } }   // version and last update check for the status menu
  setTimeout(askNewAmsSpools, 1200);
  setTimeout(askRefillAms, 1600);
}
// after an update: show the changes once on every device (the first visit only remembers the version)
async function whatsNew() {
  const seen = pref("seenVersion", "");
  let r;
  if (SET().setup_done && !(SET().tips_seen || []).includes("up12")) {   // used before 1.2: one guided welcome instead of the long list
    try { setPref("seenVersion", (await api("api/whatsnew")).version); } catch (e) { return; }
    await welcome12(); return;
  }
  try { r = await api(`api/whatsnew?since=${encodeURIComponent(seen)}`); } catch (e) { return; }
  if (seen === r.version) return;
  setPref("seenVersion", r.version);
  if (!seen) return;   // new here: nothing to tell about earlier versions
  if (r.notes) await ask(`<div class="upnotesbody whatsnew">${mdNotes(r.notes)}</div>`,
    { block: true, title: L("New in PixxelSpool {0}", r.version), ok: L("Got it"), noCancel: true });
}
// ------------------------------------------------------------ welcome to 1.2, once per installation that was used before
// 1 what was taken over (and that this is an early version), 2 Home Assistant and the new storage, 3 what to check and the
// rest, 4 the setup assistant once more. Rows: [icon, title, text, where "Show" leads]
function upStorage() {      // one block: everything that changed around the storage belongs together
  const cabs = CABS(), dry = cabs.some((c) => c.dry), mats = (c) => c.mats?.length ? matShort(c.mats) : L("Everything");
  const li = ([ico, t, x]) => `<li>${icon(ico)}<span><b>${esc(t)}</b><small>${esc(x)}</small></span></li>`;
  return `<section class="upcard upbig"><div class="uppics">${cabs.slice(0, 2).map(cabPic).join("")}</div>
    <h4>${esc(L("Your storage, redesigned from the ground up"))}</h4><p>${esc(L("Setting up, sorting and drying now work hand in hand. Your slots have stayed as they were."))}</p>
    <ul>${[["shelf", L("Set up in pictures"), L("Levels with different numbers of slots, boxes, gaps and reserves.")],
      ["spool", L("Every material in its place"), dry ? L("“Dry zone” is now “What goes in here?”. Taken over from you: {0}.", cabs.map((c) => `${c.name}: ${mats(c)}`).join(SEP)) : L("For each storage you choose which materials go in.")],
      ["grid", L("Keep order"), L("“Sort” suggests an order and guides you spool by spool. Locked slots wait for their color.")],
      ["drop", L("Store dry"), L("Cans, dry boxes and vacuum bags, and a hint when a spool should be dried.")],
      ["layers", L("More spools than slots"), L("Rarely used colors go to the reserve, and spools in the AMS can give their slot free.")]].map(li).join("")}</ul>
    <button class="small" data-upgo="layouttool">${L("Go to the storage")}</button></section>`;
}
const upHa = () => `<section class="upcard upha"><span class="upico">${icon("home")}</span><div class="grow"><h4>${esc(L("New: PixxelSpool for Home Assistant"))}</h4>
    <p>${esc(hostKind() === "haapp" ? L("You already use it here. How to move from another device, for example a Raspberry Pi, is shown here.")
      : L("It runs right in your Home Assistant, opens in the sidebar and is part of its backups. You can bring all your data along."))}</p>
    <button class="small primary" data-uphamove>${L("Show how to move")}</button></div></section>`;
function upCheck(d) {
  const s = SET(), out = [];
  if (d.credits) out.push(["cash", L("Compare your credits"), L("As at Bambu Lab, earned credits now only count 14 days after the delivery."), "ordertool"]);
  if (d.region) out.push(["globe", L("Country and units"), [cName(s.country), CUR(), WUNIT() === "oz" ? "oz/lb" : "g/kg", TSYM(), fmtDay(new Date(2026, 11, 31))].join(SEP), "langtool"]);
  if (LANG !== "de" && LET_SETS[LANG] && letGerman() && ((s.reserves || []).length || CABS().some((c) => c.depth === 2)))
    out.push(["grid", L("Slot codes"), L("Yours use German letters (Ü, H, V). You can change them to: {0}.", letSample(LET_SETS[LANG])), "layouttool"]);
  if (pref("siderail", "") === "" && railWanted()) out.push(["layout", L("The menu at the edge is off"), L("You can switch it on again under Options › App."), "viewtool"]);
  return out;
}
const upNews = () => [
  (overview.printers || []).some((p) => /A1|P1/i.test(p.name + " " + (p.model || ""))) ? ["printer", L("Camera support for A1 and P1"), L("You now see the picture of these printers in PixxelSpool too."), "bambutool"] : null,
  ["truck", L("Edit orders"), L("Correct prices, shipping and credits later. The price per spool is worked out again."), "ordertool"],
  overview.ha?.status === "connected" ? ["home", L("Messages through Home Assistant"), L("Print finished, errors or a spool almost empty, right on your phone."), "pushtool"] : null,
  ["bell", L("More notices in the bell"), L("New: minimum stock, humidity in the AMS, reader battery and room air. Each one can be switched off."), "warntool"],
  hostKind() === "haapp" ? null : ["phone", L("On your phone, also away from home"), L("A guided way with a QR code and, if you like, Tailscale."), "remotetool"],
].filter(Boolean);
// alpha and beta versions say what they are; the finished version says nothing
function upEarly(v) {
  if (!/-/.test(v || "")) return "";
  const beta = /^1\.2\.\d+-(beta|rc)/.test(v);
  return `<section class="upcard upearly"><span class="upico">${icon("alert")}</span><div class="grow"><h4>${esc(beta ? L("This is a beta version") : L("This is an alpha version"))}</h4>
    <p>${esc(L("Bugs from 1.1 beta.4 are fixed. With this many new features, new ones may have crept in. If you notice something, please report it."))}</p>
    <a class="btn small bugbtn" href="${esc($(".bugbtn")?.href || "")}" target="_blank" rel="noopener">${L("Report a bug")}</a></div></section>`;
}
// moving to the Home Assistant app, step by step (welcome and Options › Backup). Resolves true when the backup section was opened
const HA_REPO = "https://github.com/pixxelhoff/pixxelspool-ha";
async function haMove() {
  const here = hostKind() === "haapp";
  const step = (n, t, x, more = "", done = false) => `<li class="${done ? "done" : "now"}"><span class="bhn">${done ? "✓" : n}</span><div><b>${esc(t)}</b><p class="sub">${esc(x)}</p>${more}</div></li>`;
  const shown = ask(`<p>${esc(L("Spools, storages, prints and settings move with one backup file."))}</p>
    <ol class="phsteps hamove">
    ${step(1, L("Does it fit?"), L("You need Home Assistant OS (with “Apps” in its settings). The wireless NFC reader works there, a reader on a USB cable only when it is plugged into the server."), "", here)}
    ${step(2, L("Download a backup"), (here ? L("On the old device, under Options › Backup.") : L("Here, under Options › Backup.")) + " " + L("Switch on “Include credentials” and choose a password, then the printer connection comes along too."))}
    ${step(3, L("Install the app in Home Assistant"), L("Add the repository to the app store, install PixxelSpool and start it."), here ? "" : `<div class="actions"><a class="btn small" href="https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=${encodeURIComponent(HA_REPO)}" target="_blank" rel="noopener">${L("Add the repository")}</a></div><pre class="cmd">${HA_REPO}</pre>`, here)}
    ${step(4, L("Bring in your backup"), here ? L("Here under Options › Backup › Restore. It replaces what is in this PixxelSpool now.") : L("Open PixxelSpool in the sidebar of Home Assistant and tap “Restore from a backup” on the first page."))}
    ${step(5, L("Finish up"), L("Switch off the old PixxelSpool so that two don't run side by side. The address is a new one: pair the wireless reader again, print QR labels again and set the app password again."))}
    </ol>`, { title: L("Move to Home Assistant"), block: true, cls: "hadlg", noCancel: true, ok: L("Got it"), extra: [{ label: L("Open Backup"), value: "backup" }] });
  document.querySelector(".hadlg").scrollTop = 0;       // the focus on the button below had scrolled it down
  if (await shown !== "backup") return false;
  openOpt("backuptool"); return true;
}
async function welcome12(again = false) {
  let d;
  try { d = await api("api/upgrade"); } catch (e) { return; }
  d.region = again || !SET().country;      // new in 1.2: filled in from the browser (or Home Assistant), shown in step 2
  const done = SET().tips_seen || [], guess = SET().country ? "" : countryGuess(await regionHint());
  if (!done.includes("up12") || guess) {
    try { overview.settings = await api("api/settings", { method: "PUT", body: { tips_seen: [...new Set([...done, "up12", "region1"])], ...(guess ? { country: guess, store: regionFor(guess).store } : {}) } }); } catch (e) { return; }
  }
  const row = ([ico, title, text, go]) => `<li><span class="upico">${icon(ico)}</span><span class="grow"><b>${esc(title)}</b><small>${esc(text)}</small></span><button class="small" data-upgo="${esc(go)}" aria-label="${esc(L("Show"))}: ${esc(title)}">${L("Show")}</button></li>`;
  const tile = (n, text) => n ? `<div><b>${credNum(n)}</b><span>${esc(text.replace(/^\s*\S+\s/, ""))}</span></div>` : "";
  const check = upCheck(d);
  const pages = [
    [L("Welcome to PixxelSpool 1.2"), `<p>${esc(L("All your data has been taken over."))}</p>
      <div class="uptiles">${tile(d.spools, Lp(d.spools, "{0} spool", "{0} spools"))}${tile(d.storages, Lp(d.storages, "{0} storage", "{0} storages"))}${tile(d.reserves, Lp(d.reserves, "{0} reserve", "{0} reserves"))}${tile(d.prints, Lp(d.prints, "{0} print", "{0} prints"))}${tile(d.orders, Lp(d.orders, "{0} order", "{0} orders"))}</div>
      ${d.backup ? `<p class="sub upsafe">${icon("save")}<span>${esc(L("Your old state was backed up first ({0}). You find it under Options › Backup.", bkWhen(d.backup)))}</span></p>` : ""}${upEarly(d.version)}`],
    [L("The big news"), upHa() + upStorage()],
    [L("Also good to know"), `${check.length ? `<h4 class="uphead">${L("Please check once")}</h4><ul class="uplist">${check.map(row).join("")}</ul>` : ""}
      <h4 class="uphead">${L("Also new")}</h4><ul class="uplist">${upNews().map(row).join("")}</ul>`],
    [L("Our tip to finish"), `<section class="upcard upwiz"><span class="upico">${icon("check")}</span><div class="grow"><h4>${esc(L("Go through the setup assistant once"))}</h4>
      <p>${esc(L("Your data is already filled in. You see everything new in order and only change what you like. You can stop at any time."))}</p>
      <button class="primary" data-upwiz>${L("Start the assistant")}</button></div></section>
      <p class="sub">${esc(L("You find this overview again under Options › About."))}</p>`]];
  return new Promise((resolve) => {
    let n = 0;
    const wrap = document.createElement("div"); wrap.className = "dlgwrap";
    wrap.innerHTML = `<div class="dlg updlg" role="dialog" aria-modal="true" aria-labelledby="uptitle"><h3 id="uptitle" tabindex="-1"></h3><div class="upbody"></div>
      <div class="actions"><span class="updots" aria-hidden="true">${pages.map(() => "<i></i>").join("")}</span><span class="grow"></span><button data-upback></button><button class="primary" data-upnext></button></div></div>`;
    const q = (s) => wrap.querySelector(s);
    const draw = (focus) => {
      q("#uptitle").textContent = pages[n][0]; q(".upbody").innerHTML = pages[n][1]; q(".dlg").scrollTop = 0;
      q("[data-upback]").textContent = n ? L("Back") : L("Skip"); q("[data-upnext]").textContent = n === pages.length - 1 ? L("Finished") : L("Next");
      q("[data-upnext]").classList.toggle("primary", n < pages.length - 1);
      wrap.querySelectorAll(".updots i").forEach((x, i) => x.classList.toggle("on", i === n));
      if (focus) q("[data-upnext]").focus();
    };
    const close = (went) => { document.removeEventListener("keydown", key, true); wrap.classList.remove("in"); setTimeout(() => wrap.remove(), 180); resolve(!!went); };
    const key = (e) => { if (e.key === "Escape" && !wrap.nextElementSibling?.matches(".dlgwrap")) { e.preventDefault(); e.stopPropagation(); close(); } };   // not while the steps for Home Assistant are open above it
    document.addEventListener("keydown", key, true);
    wrap.onclick = (e) => {
      if (e.target.closest("[data-uphamove]")) return haMove().then((went) => { if (went) { close(true); upReturn(n); } });
      if (e.target.closest("[data-upwiz]")) { close(true); return openWizard(); }
      const go = e.target.closest("[data-upgo]")?.dataset.upgo;
      if (go) { close(true); upReturn(n); return go.startsWith("view:") ? showView(go.slice(5)) : openOpt(go); }
      if (e.target.closest("[data-upnext]")) { if (n < pages.length - 1) { n++; draw(true); } else close(); }
      if (e.target.closest("[data-upback]")) { if (n) { n--; draw(true); } else close(); }
    };
    if (typeof again === "number") n = again;
    document.body.append(wrap); draw(true);
    requestAnimationFrame(() => wrap.classList.add("in"));
  });
}
// "Show" leads somewhere else: a small button brings the overview back
function upReturn(n) {
  $("#upreturn")?.remove();
  document.body.insertAdjacentHTML("beforeend", `<div id="upreturn"><button class="small primary" data-upre>${L("Back to the overview")}</button><button class="small" data-upx aria-label="${esc(L("Close"))}">✕</button></div>`);
  $("#upreturn").onclick = (e) => { if (!e.target.closest("button")) return; $("#upreturn").remove(); if (e.target.closest("[data-upre]")) welcome12(n); };
}
// ------------------------------------------------------------ donations: one-time note after two hours of use, always in Options › About
const DONATE = window.PS_DONATE || {};
function donateBody(once) {
  const links = [DONATE.github && `<a class="btn primary" href="https://github.com/sponsors/${encodeURIComponent(DONATE.github)}" target="_blank" rel="noopener">${icon("heart")}${L("GitHub Sponsors")}</a>`,
    DONATE.kofi && `<a class="btn" href="https://ko-fi.com/${encodeURIComponent(DONATE.kofi)}" target="_blank" rel="noopener">${icon("cup")}Ko-fi</a>`].filter(Boolean);
  const goal = (ico, name, text, now) => `<li class="${now ? "now" : ""}"><span class="dnico">${icon(ico)}</span>
    <div><div class="dnname"><b>${name}</b>${now ? `<span class="goalnow">${L("first goal")}</span>` : ""}</div><span class="sub">${text}</span></div></li>`;
  return `<div class="donate">
    <div class="dnhero"><div class="dnlogo"><img src="static/icon-180.png" alt=""><span class="dnheart">${icon("heart")}</span></div>
      <h3>${L("Support PixxelSpool")}</h3>
      <p>${L("PixxelSpool is free and stays free. I build it in my spare time as a hobby project.")}</p></div>
    <p class="dnlead">${L("If it makes your life with filament easier, I would be glad about a small donation. Every cent goes completely into the project, for these goals:")}</p>
    <ol class="dngoals">
      ${goal("lock", L("Apple developer license"), L("99 € a year, so the Mac app opens without a security warning and apps for iPhone and iPad (iOS and iPadOS) become possible."), true)}
      ${goal("printer", L("Bambu Lab A1 mini"), L("About 200–250 €. A second printer with AMS lite, to test PixxelSpool on it and make it work well there."))}
      ${goal("globe", L("A printer from another brand"), L("About 300–400 €. To test PixxelSpool with a printer that is not from Bambu Lab and make it work there too."))}
    </ol>
    ${links.length ? `<div class="links">${links.join("")}</div>` : ""}
    ${once ? `<p class="sub donatenote">${L("Thank you for using PixxelSpool! You can find this note any time under Options › About.")}</p>` : ""}
  </div>`;
}
const showDonate = (once = false) => {
  const r = ask(donateBody(once), { block: true, cls: "donatedlg", noCancel: true, ok: once ? L("Not now") : L("Close") });
  requestAnimationFrame(() => document.querySelector(".donatedlg")?.scrollTo(0, 0));   // the focused button below must not scroll the head away
  return r;
};
// counts minutes while the app is open and visible; stops for good once the note was shown (on any device)
const useTimer = setInterval(async () => {
  const st = overview?.settings;
  if (!st) return;
  if (st.donate_done) return clearInterval(useTimer);
  let wizOpen = false; try { wizOpen = wiz.open; } catch (e) {}
  if (document.visibilityState !== "visible" || !st.setup_done || wizOpen || document.body.classList.contains("locked")) return;
  try {
    const r = await api("api/usage", { method: "POST", body: { minutes: 1, ready: !document.querySelector(".dlgwrap") } });
    if (r.done) { st.donate_done = true; clearInterval(useTimer); }
    if (r.show) showDonate(true);
  } catch (e) { /* offline: try again next minute */ }
}, 60000);
// scanned label: #slot=L-1-03 opens that slot, #spool=12 that spool, #color=5 that color's card (#130)
// the card of one color (from a label, a spool or a print): stock, minimum, your spools, shopping list
async function openColor(pid) {
  try {
    if (!catalogData) catalogData = await api("api/catalog");
    let p = catalogData.flatMap((l) => l.products).find((x) => x.id === pid);
    if (!p) {   // other brands are not in the Colors view: build the card from the product list
      const q = (await api("api/products")).find((x) => x.id === pid);
      if (q) p = { ...q, owned: spoolsOf(pid).length, ever: spoolsOf(pid).length > 0 };
    }
    if (!p) return toast(L("This color doesn't exist any more."));
    openCatSheet(pid, p);
  } catch (e) { toast(tr(e.message)); }
}
function showDryList() {   // #191: the list "Drying recommended" in the storage view, opened
  showView("storage"); dryOpen = true; if (insights) drawInsights();
  setTimeout(() => $("#drynote")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
}
async function openSlotHash() {
  if (location.hash === "#dry" && overview) { history.replaceState(null, "", location.pathname + location.search); return showDryList(); }
  const co = location.hash.match(/^#color=(\d+)$/);
  if (co && overview) {
    history.replaceState(null, "", location.pathname + location.search);
    showView("catalog");
    return openColor(+co[1]);
  }
  const sp = location.hash.match(/^#spool=(\d+)$/);
  if (sp && overview) {
    history.replaceState(null, "", location.pathname + location.search);
    showView("storage");
    try { showSpool(await api(`api/spools/${sp[1]}`)); } catch (e) { toast(L("This spool doesn't exist any more.")); }
    return;
  }
  const m = location.hash.match(/^#slot=(.+)$/);
  if (!m || !overview) return;
  const id = decodeURIComponent(m[1]), sl = overview.slots.find((x) => x.id === id);
  history.replaceState(null, "", location.pathname + location.search);
  if (!sl) return toast(L("Slot {0} doesn't exist", id));
  showView("storage");
  if (sl.spools.length) showSpool(sl.spools[0], null, sl.spools.length > 1 ? L("There are {1} spools on {0}.", esc(id), sl.spools.length) : "");
  else { highlight(id); toast(L("Slot {0} is free", id)); }
}
window.addEventListener("hashchange", openSlotHash);
// remaining filament: red at or below the "low" threshold from the options, amber up to twice that, else green
const remainCls = (p) => { const low = +(SET().low_remain_pct ?? 5) || 5; return p <= low ? "rbad" : p <= Math.max(20, low * 2) ? "rwarn" : "rok"; };
// "not set up" = nothing configured yet (switched off on purpose still counts as set up): show no status for it
const notSetUp = (x) => !x || (x.status === "off" && (!x.detail || /not set up/.test(x.detail)));
const hasPrinter = () => (overview?.printers || []).some((p) => !notSetUp(p));
function drawStats() {
  const s = overview.stats;
  // desktop: "Status" button with a popup (reader, HA, stock numbers); the dot shows whether everything runs
  const st = $("#stats"), rd = $("#reader"), ha = $("#ha");
  const bb = overview?.bambu || {};
  const pr = { className: bb.status === "connected" ? "ok" : bb.status === "error" ? "bad" : "",
    textContent: L(bb.status === "connected" ? "Printer connected locally" : bb.status === "error" ? "Printer: error" : "Printer off"),
    title: bb.status !== "connected" && bb.detail ? tr(bb.detail) : "" };
  const rs = remoteSt;   // remote access (Tailscale), only when installed
  const rm = !rs || !rs.installed ? null : rs.state === "Running"
    ? { className: "ok", textContent: L("Remote access on") + (rs.https ? " · HTTPS" : ""), title: rs.host || "" }
    : rs.state === "error" ? { className: "bad", textContent: L("Remote access: error"), title: rs.detail ? tr(rs.detail) : "" }
    : { className: "", textContent: L("Remote access off"), title: "" };
  // #126: reader on a cable and wireless readers each get their own line; a line only when there is something to say
  const rdr = overview?.reader || {}, wr = overview?.wreaders || {};
  const wired = { className: { ready: "ok", disconnected: "bad", missing: "bad" }[rdr.status] || "", textContent: rdr.status === "ready" ? L("ready") : rdr.status === "disconnected" ? L("disconnected") : L(I18N.en.reader[rdr.status] || rdr.status || ""), title: tr(rdr.detail || "") };   // short words: the line already says which reader
  const haOnly = hostKind() === "haapp";      // Home Assistant app: the wireless reader is the usual way, a USB reader on the server an extra
  const showWired = haOnly ? !["missing", "starting"].includes(rdr.status) : (!wr.paired || rdr.status !== "missing");     // only wireless readers: no red "no reader" line
  const wbat = wr.battery != null ? ` · ${wr.charging ? "⚡" : ""}${wr.battery} %` : "";
  const wmiss = wr.nfc_missing || [];   // firmware 0.5.2: awake, but its NFC module does not answer (loose contact)
  const wrl = !wr.paired ? (haOnly ? { className: "", textContent: L("not set up") } : null) : wmiss.length ? { className: "bad", textContent: L("NFC module not found") + wbat, title: wmiss.join(", ") + " · " + L("Check the wires to the NFC module (PN532). The reader keeps looking for it.") }
    : wr.nfc_shaky?.length ? { className: "warn", textContent: L("Loose contact") + wbat, title: wr.nfc_shaky.join(", ") + " · " + L("The wires to the NFC module (PN532) have a loose contact.") }
    : wr.online ? { className: "ok", textContent: L("ready") + wbat }
    : wr.asleep ? { className: "warn", textContent: L("asleep") + wbat } : { className: "bad", textContent: L("disconnected") };
  // the dot counts the readers together: one ready reader is enough (green), an asleep one is orange, red only when none works
  const rank = { ok: 2, warn: 1 }, readers = [showWired ? wired : null, wrl].filter(Boolean);
  const bestReader = readers.reduce((a, b) => (!a || (rank[b.className] || 0) > (rank[a.className] || 0) ? b : a), null);
  const lines = [bestReader, pr.className && hasPrinter() ? pr : null].filter(Boolean);
  const bad = lines.some((x) => x.className === "bad") || ha.classList.contains("bad");
  const ok = !bad && lines.every((x) => x.className === "ok");
  const warn = !bad && !ok && lines.some((x) => x.className === "warn");
  // occupancy: the bar stays green (a full storage is nothing bad), only the number turns amber from 70 % and red from 90 %
  const pct = s.cabinet_slots ? Math.round(100 * s.cabinet_used / s.cabinet_slots) : 0;
  const lvl = pct >= 90 ? "bad" : pct >= 70 ? "warn" : "ok";
  const ord = orderedNeed(), ordPct = s.cabinet_slots ? Math.min(100 - Math.min(100, pct), 100 * ord / s.cabinet_slots) : 0;    // hatched: ordered colors that will need a slot
  const capBar = (cls = "") => `<span class="capbar ok ${cls}" title="${esc(L("{0} of {1} slots in use", s.cabinet_used, s.cabinet_slots) + (ord ? " · " + Lp(ord, "{0} ordered color still needs a slot", "{0} ordered colors still need a slot") : ""))}"><i style="width:${Math.min(100, pct)}%"></i>${ordPct > 0 ? `<i class="ord" style="width:${ordPct.toFixed(1)}%"></i>` : ""}</span>`;
  const conn = (label, el, text) => { const c = (el.className || "").replace("pill", "").trim();
    return `<li class="conn"><i class="dot ${c}"></i><span class="grow">${esc(label)}</span><span class="sub" title="${esc(el.title || "")}">${esc(text ?? el.textContent.replace(/^HA\s*/, ""))}</span></li>`; };
  const onOff = (el) => L(el.className === "ok" ? "connected" : el.className === "bad" ? "Error" : "off");
  const nums = [[s.spools, L("Spools")], [s.overflow, L("reserve")], [s.in_ams || 0, L("in the AMS")], [SET().empty_spools ?? 0, L("empty spools")]];
  const body = `<div class="capsec"><div class="caprow"><b>${L("Storage")}</b><span class="sub">${L("{0} of {1} slots", s.cabinet_used, s.cabinet_slots)} · <b class="cap-${lvl}">${pct} %</b></span></div>${capBar("big")}${s.cabinet_locked ? `<p class="sub caplock">${LOCK_ICO}${esc(Lp(s.cabinet_locked, "{0} empty slot is locked", "{0} empty slots are locked"))}</p>` : ""}
      <div class="capnums">${nums.map(([n, t]) => `<span><b>${n}</b><span class="sub">${esc(t)}</span></span>`).join("")}</div>
      ${s.unscanned ? `<p class="sub"><a href="#" class="statlink" data-unscanned>${esc(Lp(s.unscanned, "{0} spool not scanned yet", "{0} spools not scanned yet"))} ›</a></p>` : ""}</div>
    <ul class="conns">${hasPrinter() ? conn(L("Printer"), pr, onOff(pr)) : ""}${showWired ? conn(L("Reader on a cable"), wired) : ""}${wrl ? conn(L("NFC wireless reader"), wrl) : ""}${notSetUp(overview.ha) ? "" : conn("Home Assistant", ha)}${rm ? conn(L("Remote access"), rm, L(rm.className === "ok" ? "on" : rm.className === "bad" ? "Error" : "off") + (rs.https && rm.className === "ok" ? " · HTTPS" : "")) : ""}</ul>${verRow()}`;
  const wasOpen = st.classList.contains("open");
  st.innerHTML = `<button class="statsfold" aria-expanded="${wasOpen}"><i class="dot ${bad ? "bad" : ok ? "ok" : warn ? "warn" : ""}"></i>${L("Status")} <span class="chev">›</span></button>
    <div class="statsbody">${body}</div>`;
  st.querySelector(".statsfold").onclick = (e) => { e.stopPropagation(); $("#bell").classList.remove("open"); st.classList.toggle("open"); e.currentTarget.setAttribute("aria-expanded", st.classList.contains("open")); fitPop(st.querySelector(".statsbody")); };   // one menu at a time
  // "More" menu: status at the top, always open (the main views moved to the tab bar, so there is room)
  $("#navstatus").innerHTML = `<div class="navhead"><b>${L("Status")}</b></div>${body}`;
}
// status menu: running version, result of the last update check and a round arrow to check now
const RELOAD_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/></svg>`;
let verChecking = false;
function verRow() {
  if (!updSt) return "";
  const c = overview?.host?.kind === "haapp" ? null : updSt.check;   // Home Assistant app: HA brings the updates
  const what = verChecking ? L("Checking for updates …") : !c ? "" : c.available ? `<a href="#" class="statlink" data-goupd>${esc(L("Update {0} available", c.latest))}</a>`
    : c.error ? L("Check not possible") : L("up to date");
  return `<div class="verrow"><span class="grow"><a class="verlink" translate="no" href="${esc(document.querySelector('a.btn[href^="https://github.com/"]')?.getAttribute("href") || "https://github.com")}" target="_blank" rel="noopener">PixxelSpool ${esc(updSt.current)}</a>${what ? ` · ${what}` : ""}</span>
    ${overview?.host?.kind === "haapp" ? "" : `<button class="verchk${verChecking ? " spin" : ""}" data-vercheck title="${esc(L("Check for updates"))}" aria-label="${esc(L("Check for updates"))}">${RELOAD_SVG}</button>`}</div>`;
}
// "n spools not scanned yet" (status, Arrange menu): these stand out in the storage, all others fade, until "Hide";
// a spool scanned meanwhile drops out by itself. Only one spool: its card opens.
let UNSCAN = false;
const unscannedOf = () => [...overview.slots.flatMap((sl) => sl.spools.map((sp) => ({ sp, sl }))), ...(overview.loose || []).map((sp) => ({ sp }))].filter(({ sp }) => !sp.tray_uid);
const unscanLabel = (n) => Lp(n, "{0} spool not scanned yet", "{0} spools not scanned yet");
function markUnscanned() {
  const ids = new Set(overview ? unscannedOf().map(({ sp }) => sp.id) : []);
  if (UNSCAN && !ids.size) { UNSCAN = false; toast(L("All spools are scanned.")); }
  if (UNSCAN && tidyMode()) UNSCAN = false;      // off while arranging: there the storage shows the new order
  document.body.classList.toggle("unscanview", UNSCAN);
  document.querySelectorAll("#storage [data-spool]").forEach((e) => e.classList.toggle("us", UNSCAN && ids.has(+e.dataset.spool)));
  const b = $("#unscanview");
  if (b) { b.hidden = !ids.size; b.textContent = L("Highlight unscanned spools"); b.setAttribute("aria-checked", UNSCAN); b.classList.toggle("on", UNSCAN); }
  const bar = $("#unscanbar");
  if (UNSCAN) { bar.innerHTML = `<b>${esc(unscanLabel(ids.size))}</b><button type="button" data-unscanoff>${esc(L("Hide"))}</button>`; if (bar.hidden) fadeShow(bar); }
  else if (!bar.hidden) fadeHide(bar);
}
function unscanOn(on) {
  UNSCAN = on;
  if (on && document.body.classList.contains("lockview")) { document.body.classList.remove("lockview"); markLocks(); }   // one highlight at a time
  if (!on) return markUnscanned();
  if (view !== "storage") showView("storage");
  const list = unscannedOf();
  let unfold = false;      // folded cabinets / reserve shelves holding one of them open up
  list.forEach(({ sl }) => { if (!sl) return; const k = sl.kind === "overflow" ? "overflow" : sl.cabinet; if (cabClosed.delete(k)) unfold = true; });
  if (unfold) setPref("cabClosed", JSON.stringify([...cabClosed]));
  drawStorage();
  list.flatMap(({ sp }) => [...document.querySelectorAll(`#storage [data-spool="${sp.id}"]`)]).find((el) => el.offsetParent)?.scrollIntoView({ behavior: "smooth", block: "center" });
}
async function showUnscanned() {
  $("#stats").classList.remove("open"); closeNav();
  const list = unscannedOf();
  if (!list.length) return;
  if (list.length === 1) { if (view !== "storage") showView("storage"); return showSpool(await api(`api/spools/${list[0].sp.id}`)); }
  if (tidyMode()) return toast(unscanLabel(list.length));
  unscanOn(true);
}
document.addEventListener("click", async (e) => {
  if (e.target.closest("[data-unscanned]")) { e.preventDefault(); e.stopPropagation(); return showUnscanned(); }
  if (e.target.closest("#unscanview")) { if (tidyMode()) return; return unscanOn(!UNSCAN); }
  if (e.target.closest("[data-unscanoff]")) return unscanOn(false);
  if (e.target.closest("[data-goupd]")) { e.preventDefault(); $("#stats").classList.remove("open"); closeNav(); showView("tools"); openOpt("updatetool"); return; }
  if (!e.target.closest("[data-vercheck]") || verChecking) return;
  e.stopPropagation();
  verChecking = true; drawStats();
  const t0 = Date.now();
  try { updSt = await api("api/update", { method: "POST", body: { action: "check" } }); }
  catch (err) { updSt = { ...updSt, check: { error: err.message } }; }
  await new Promise((r) => setTimeout(r, Math.max(0, 700 - (Date.now() - t0))));   // let the arrow turn at least once
  verChecking = false; drawStats(); drawUpdate(); drawOptSums();
}, true);
document.addEventListener("click", (e) => {
  if (!e.target.closest("#stats")) $("#stats").classList.remove("open");
  if (!e.target.closest("#bell")) $("#bell").classList.remove("open");
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { $("#stats").classList.remove("open"); $("#bell").classList.remove("open"); if (document.body.classList.contains("navopen")) { closeNav(); $("#tabmore")?.focus(); } } });

// ------------------------------------------------------------ notifications (bell)
const bell = { unread: 0, last: null, items: [] };
const NICON = { ok: "✓", bad: "!", warn: "!", info: "i" };
function setBell(n) {
  if (!n) return;
  const first = bell.last === null;
  if (!first && n.last > bell.last && n.unread > bell.unread) { beep("note"); loadBell(true); }
  bell.unread = n.unread; bell.last = n.last;
  const b = $("#bell .badge");
  b.hidden = !n.unread; b.textContent = n.unread > 9 ? "9+" : n.unread;
  $("#bell").classList.toggle("has", !!n.unread);
  if ($("#bell").classList.contains("open")) loadBell();
}
function ago(ts) {
  const d = new Date(ts.replace(" ", "T")), m = Math.round((Date.now() - d) / 60000);
  if (m < 1) return L("just now");
  if (m < 60) return L("{0} min ago", m);
  if (m < 60 * 24) return L("{0} h ago", Math.round(m / 60));
  return fmtDayShort(d) + " " + fmtTime(d);
}
const ntext = (n) => L(n.title, ...(n.args || []).map((a) => (typeof a === "string" ? tr(a) : a)));
async function loadBell(toastNew = false) {
  try { const r = await api("api/notices"); bell.items = r.items; } catch (e) { return; }
  // not when the same text shows already (with its own button, e.g. "Undo" after an automatic assignment)
  const n = bell.items[0], shown = $("#toast");
  if (toastNew && n && !n.read && (shown.hidden || !shown.textContent.startsWith(ntext(n)))) toast(ntext(n));
  drawBell();
}
const CALM = { get matches() { return calmOn(); } };
// Many switches sit in parts that are drawn anew right after a tap (delivery bar, storage editor, lists): the new
// switch would stand at its end at once. It starts where the old one was and slides over.
let tglLast = null;
const tglKey = (i) => i.id || [...i.attributes].filter((a) => a.name.startsWith("data-")).map((a) => a.name + "=" + a.value).join(" ");
document.addEventListener("change", (e) => {
  const i = e.target;
  if (i.matches?.(".tgl input")) tglLast = { k: tglKey(i), on: i.checked, el: i, t: performance.now() };
}, true);
new MutationObserver((muts) => {
  if (!tglLast || performance.now() - tglLast.t > 800) return;
  for (const m of muts) for (const n of m.addedNodes) {
    if (n.nodeType !== 1) continue;
    for (const i of n.matches(".tgl input") ? [n] : n.querySelectorAll(".tgl input")) {
      if (i === tglLast.el || i.checked !== tglLast.on || tglKey(i) !== tglLast.k) continue;
      const ui = i.nextElementSibling; if (!ui?.classList.contains("tglui")) continue;
      ui.classList.add(i.checked ? "was-off" : "was-on"); void ui.offsetWidth;
      requestAnimationFrame(() => requestAnimationFrame(() => ui.classList.remove("was-off", "was-on")));
      tglLast = null; return;
    }
  }
}).observe(document.body, { childList: true, subtree: true });
// slide a notification out to the side, then close the gap it leaves
function noteOut(li, delay = 0, dir = 1) {
  $("#bell .bellbody")._html = "";   // the list changes by hand: the next draw must not be skipped
  if (CALM.matches || !li.animate) { li.remove(); return Promise.resolve(); }
  const h = li.offsetHeight, x = `${dir * 110}%`;
  li.style.pointerEvents = "none";
  return li.animate([
    { transform: li.style.transform || "translateX(0)", opacity: 1, height: `${h}px` },
    { transform: `translateX(${x})`, opacity: 0, height: `${h}px`, offset: 0.55 },
    { transform: `translateX(${x})`, opacity: 0, height: "0px", paddingTop: "0px", paddingBottom: "0px", marginBottom: "0px" },
  ], { duration: 380, delay, easing: "cubic-bezier(.4,0,.2,1)", fill: "forwards" }).finished.then(() => li.remove());
}
async function delNote(li, dir = 1) {
  const id = +li.dataset.nid;
  bell.items = bell.items.filter((n) => n.id !== id);
  const gone = noteOut(li, 0, dir);
  try { setBell(await api(`api/notices/${id}`, { method: "DELETE" })); } catch (err) { toast(err.message); loadBell(); return; }
  await gone;
  if (!bell.items.length) drawBell();
}
function drawBell() {
  const body = $("#bell .bellbody");
  const html = `<div class="bellhead"><b>${L("Notifications")}</b>${bell.items.length ? `<span class="sub bellcount">${bell.items.length}</span><button class="small" id="bellclear">${L("Clear all")}</button>` : ""}</div>` +
    (bell.items.length ? `<ul>${bell.items.map((n, i) => `<li class="${n.read ? "" : "new"} ${n.link ? "go" : ""} lvl-${esc(n.level)}" data-link="${esc(n.link)}" data-nid="${n.id}" style="--i:${Math.min(i, 8)}">
      <i class="nico ${esc(n.level)}">${NICON[n.level] || "i"}</i><span class="grow">${esc(ntext(n))}<span class="sub">${ago(n.ts)}</span></span>
      <button class="ndel" data-ndel="${n.id}" title="${esc(L("Delete"))}" aria-label="${esc(L("Delete"))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></li>`).join("")}</ul>`
      : `<div class="bellempty"><span class="bellok" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span><b>${L("All caught up")}</b>
         <p class="sub">${L("No notifications. Finished prints, printer errors, low filament, humid storage and spools running low show up here.")}</p></div>`);
  // unchanged (the usual case right after opening): keep it, so the menu's opening animation is not cut by a redraw
  if (body._html === html) return;
  body._html = html; body.innerHTML = html;
  const c = $("#bellclear");
  if (c) c.onclick = async (e) => {
    e.stopPropagation(); c.disabled = true;
    const lis = [...body.querySelectorAll("li[data-nid]")];
    const gone = Promise.all(lis.map((li, i) => noteOut(li, Math.min(i, 10) * 45)));
    try { setBell(await api("api/notices", { method: "DELETE" })); } catch (err) { toast(err.message); loadBell(); return; }
    await gone; bell.items = []; drawBell();
  };
  body.querySelectorAll("[data-ndel]").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); delNote(b.closest("li")); }));
  // phones: swipe a notification sideways to delete it
  body.querySelectorAll("li[data-nid]").forEach((li) => {
    let x0 = null, y0 = 0, dx = 0;
    li.addEventListener("touchstart", (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; li.style.transition = "none"; }, { passive: true });
    li.addEventListener("touchmove", (e) => {
      if (x0 === null) return;
      dx = e.touches[0].clientX - x0;
      if (Math.abs(e.touches[0].clientY - y0) > Math.abs(dx)) { x0 = null; li.style.transform = ""; return; }   // scrolling
      li.style.transform = `translateX(${dx}px)`; li.style.opacity = String(Math.max(0.3, 1 - Math.abs(dx) / 260));
    }, { passive: true });
    li.addEventListener("touchend", () => {
      if (x0 === null) return; x0 = null; li.style.transition = "";
      if (Math.abs(dx) > 90) { li.dataset.swiped = "1"; delNote(li, dx > 0 ? 1 : -1); }
      else { li.style.transform = ""; li.style.opacity = ""; }
    });
  });
  body.querySelectorAll("li[data-link]").forEach((li) => (li.onclick = async () => {
    if (li.dataset.swiped) return;
    const link = li.dataset.link || "", i = link.indexOf(":"), k = link.slice(0, i), v = link.slice(i + 1);
    if (!k) return;
    if (k === "url") { window.open(v, "_blank", "noopener"); return; }
    $("#bell").classList.remove("open");
    if (k === "spool") { showView("storage"); try { showSpool(await api(`api/spools/${v}`)); } catch (e) { toast(e.message); } }
    if (k === "view") showView(v);
    if (k === "opt") openOpt(v);
    if (k === "dry") showDryList();
    if (k === "shop") { showView("catalog"); drawInsights(); openListDlg("shopping"); }
  }));
}
// "Report a bug": the GitHub form with version, platform, browser and printer models filled in (no names or addresses)
async function bugInfo() {
  let d = {}; try { d = await api("api/diag"); } catch (err) {}
  const plat = { pi: "Raspberry Pi", windows: "Windows app / Windows-App", mac: "Mac app / Mac-App" }[d.platform] || "Other / Andere";
  const ua = navigator.userAgent, br = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  const dev = [`${br}${os ? " (" + os + ")" : ""}`, ...(d.printers || []).map((m) => "Bambu Lab " + m), d.reader ? "Reader: " + d.reader : ""].filter(Boolean).join(", ");
  return { d, plat, dev };
}
// #75: catalog errors by e-mail (a color is missing, no longer sold, wrong name or color), with the color filled in
document.addEventListener("click", async (e) => {
  const a = e.target.closest("a.catmail"); if (!a) return;
  e.preventDefault();
  const p = a.dataset.pid ? catalogData?.flatMap((l) => l.products).find((x) => x.id === +a.dataset.pid) : null;
  let d = {}; try { d = await api("api/diag"); } catch (err) {}
  const what = p ? [`${L("Line")}: ${p.line}`, `${L("Color")}: ${cname(p)}${p.name_en && p.name_en !== cname(p) ? " / " + p.name_en : ""}`, `${L("Bambu Lab number")}: ${p.bambu_no ?? "–"}`,
    `${L("Color code")}: ${(() => { let c = []; try { c = JSON.parse(p.colors || "[]"); } catch (err) {} return (c.length ? c : [p.hex]).filter(Boolean).join(", ") || "–"; })()}`, `${L("Shown as")}: ${p.discontinued ? L("no longer available") : L("available")}`]
    : [`${L("Line")}: `, `${L("Color")}: `, `${L("Bambu Lab number")}: `];
  const body = [L("What is wrong? (please tick)"), `[ ] ${L("The color is missing in the catalog")}`, `[ ] ${L("Bambu Lab no longer sells it / it is not in the shop")}`,
    `[ ] ${L("It is back in the shop")}`, `[ ] ${L("Wrong name or translation")}`, `[ ] ${L("Wrong color shown")}`, `[ ] ${L("Something else")}`, "",
    ...what, "", L("Details (a link to the shop page helps):"), "", "", "———", `${L("Version")}: ${d.version || "?"}`, `${L("Language")}: ${LOCALE}`].join("\n");
  const subj = p ? L("PixxelSpool catalog: {0}", `${p.line} ${cname(p)} ${p.bambu_no ?? ""}`.trim()) : L("PixxelSpool catalog: correction");
  location.href = `mailto:contact@pixxelhoff.com?subject=${encodeURIComponent(subj)}&body=${encodeURIComponent(body)}`;
});
document.addEventListener("click", async (e) => {
  const a = e.target.closest("a.bugbtn"); if (!a) return;
  e.preventDefault();
  const w = window.open("about:blank", "_blank");     // opened right away: Safari blocks windows opened after an await
  const { d, plat, dev } = await bugInfo();
  const u = new URL(a.href);
  u.searchParams.set("version", d.version || "");
  u.searchParams.set("platform", plat);
  u.searchParams.set("device", dev);
  if (w) w.location = u.toString(); else location.href = u.toString();
});
// keep a dropdown inside the screen: it hangs from the right edge of its button, which is not always at the screen edge
function fitPop(el) {
  if (!el) return;
  el.style.right = "";
  // measured without the opening animation's scale (the menus spring out of their button)
  el.style.transform = "none"; const r = el.getBoundingClientRect(), pad = 12; el.style.transform = "";
  if (!r.width) return;
  const vw = document.documentElement.clientWidth;
  let shift = 0;
  if (r.left < pad) shift = r.left - pad;                       // too far left: move right
  else if (r.right > vw - pad) shift = r.right - (vw - pad);    // too far right: move left
  if (shift) el.style.right = `${parseFloat(getComputedStyle(el).right) + shift}px`;
}
window.addEventListener("resize", () => { if ($("#bell").classList.contains("open")) fitPop($("#bell .bellbody")); });
$("#bell .bellbtn").onclick = async (e) => {
  e.stopPropagation();
  const el = $("#bell"), open = !el.classList.contains("open");
  el.classList.toggle("open", open);
  if (open) $("#stats").classList.remove("open");      // one menu at a time
  if (!open) return;
  const bb = el.querySelector(".bellbody");
  fitPop(bb); bb.classList.add("fresh"); clearTimeout(bb.freshT); bb.freshT = setTimeout(() => bb.classList.remove("fresh"), 700);
  await loadBell();
  fitPop(el.querySelector(".bellbody"));
  if (bell.unread) setTimeout(async () => { setBell(await api("api/notices/read", { method: "POST", body: {} })); }, 1500);
};
function setHa(h) {
  const el = $("#ha"); if (!h) return;
  el.hidden = notSetUp(h);      // no Home Assistant set up: nothing to show in the header
  el.textContent = L(I18N.en.ha[h.status] || "HA");
  el.className = `pill ${{ connected: "ok", error: "bad" }[h.status] || ""}`; el.title = tr(h.detail || "");
  $("#haclim")?.classList.toggle("off", h.status !== "connected");   // the wizard shows the sensors only once HA is connected
  if (overview) drawStats();
}
let lastJobAlert = "";
// warnings that are already there when the app opens (or comes back to the front) show their note, but without a sound
let quietUntil = Date.now() + 10000;
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") quietUntil = Date.now() + 10000; });
const alertBeep = () => { if (Date.now() > quietUntil) beep("note"); };
// remaining filament vs. what a print needs: icon + word
const enoughMarks = () => ({ ok: ["✓", L("enough")], tight: ["⚠︎", L("tight")], short: ["✕", L("not enough")], unknown: ["?", L("remaining unknown")] });

// Filament check per printer job. In the storage view it is only shown when no printer card shows it
// (the card has a compact version); the print view always shows it.
function drawJob() {
  const jobs = (overview?.jobs || []).filter((j) => j.rows?.length), el = $("#jobnote"), jp = $("#jobprint");
  if (!jobs.length && !hasPrinter()) {      // no printer set up: the filament check has nothing to show
    jp.hidden = el.hidden = true; jp.innerHTML = ""; lastJobAlert = ""; return;
  }
  jp.hidden = false; jp.classList.remove("idle");
  // nothing to check: a small status tile instead of a card
  const idle = (t, sub) => { jp.classList.add("idle"); jp.innerHTML = `${icon("printer")}<span class="grow"><b>${t}</b><span class="sub">${sub}</span></span>`; };
  // the print state is in the printer cards (/api/printer); overview.printers only knows the connection
  // printers that print without amounts (print file not readable), also next to another printer's check (#193)
  const withAmounts = new Set(jobs.filter((j) => j.active).map((j) => j.printer));
  const running = (printerData?.printers || []).filter((p) => PACTIVE.includes(p.state) && !withAmounts.has(p.id));
  if (running.length && !withAmounts.size) {     // prints run, but the amounts from their print files are missing (file not readable on the printer)
    jp.innerHTML = running.length === 1
      ? `<h3>${esc(L("Print running: {0}", running[0].name || L("Print job")))}</h3><p class="sub">${L("PixxelSpool could not read the filament amounts of this print from the printer, so it can't check whether the filament in the AMS is enough.")}</p>`
      : `<h3>${esc(L("{0} prints running", running.length))}</h3><ul class="jobrun">${running.map((p) => `<li><b>${esc(p.printer_name || "")}</b> ${esc(p.name || L("Print job"))}</li>`).join("")}</ul>
        <p class="sub">${L("PixxelSpool could not read the filament amounts of these prints from the printers, so it can't check whether the filament in the AMS is enough.")}</p>`;
    jp.classList.remove("warn"); el.hidden = true; lastJobAlert = ""; return;
  }
  if (!jobs.length) {
    idle(L("No print job"), L("As soon as a print is running, you'll see here whether the filament in the AMS is enough."));
    jp.classList.remove("warn"); el.hidden = true; lastJobAlert = ""; return;
  }
  const ST = enoughMarks();
  const isBad = (r) => r.state === "tight" || r.state === "short";
  // only show while printing, or afterwards if something was short
  const shown = jobs.filter((j) => j.active || j.rows.some(isBad));
  if (!shown.length) { el.hidden = true; jp.classList.remove("warn"); idle(L("No print right now"), L("There was enough filament for the last print.")); lastJobAlert = ""; return; }
  const block = (j) => {
    const rest = j.remaining_min != null && j.active ? " · " + L("{0} left", fmtMin(j.remaining_min)) : "";
    const layer = j.active && j.layers ? " · " + L("Layer {0}/{1}", Math.round(j.layer || 0), Math.round(j.layers)) : "";
    const who = j.printer_name ? `${esc(j.printer_name)}: ` : "";
    const nm = j.name ? `<span class="jobname" role="button" tabindex="0" data-file="${esc(j.file || "")}" data-project="${esc(j.project || "")}" title="${esc(L("Tap to rename"))}">${esc(j.name)}</span>` : L("Print running");
    const head = who + (j.active ? `${nm}${j.progress != null ? ` · ${Math.round(j.progress)} %` : ""}${rest}${layer}` : L("Last print"));
    return `<div class="jobblock"><b>${head}</b><div class="sub">${L("Filament-Check")}</div><ul class="shop">${j.rows.map((r) => {
      const sp = r.spool;
      const what = sp ? title(sp) : esc(r.label || "?");
      const spare = r.spare ? `<br><span class="sub">${L("Spare:")} <b>${esc(r.spare.slot_id ?? "–")}</b>${r.spare.in_cabinet ? "" : " (" + L("reserve") + ")"}</span>`
        : isBad(r) && sp ? `<br><span class="sub">${L("No spare spool in storage")}</span>` : "";
      return `<li class="job-${r.state}" ${r.spare ? `data-spool="${r.spare.id}"` : ""}><span class="jobst">${ST[r.state][0]}</span>
        <span class="grow"><b>${esc(tr(r.slot))}</b> · ${what}<br><span class="sub">${L("needs {0} g", Math.round(r.need_g))}${r.have_g != null ? " · " + L("approx. {0} g left", r.have_g) : ""} · ${ST[r.state][1]}${r.backup?.length ? " · " + L("then {0}", backupNames(r)) : ""}</span>${spare}</span></li>`;
    }).join("")}</ul></div>`;
  };
  const warn = shown.some((j) => j.rows.some(isBad));
  // with a direct printer connection the check is shown compactly in the printer card
  el.hidden = !!printersShown().length;
  el.classList.toggle("warn", warn);
  const unknown = (p) => `<div class="jobblock"><b>${esc(p.printer_name ? `${p.printer_name}: ` : "")}${esc(p.name || L("Print running"))}${p.progress != null ? ` · ${Math.round(p.progress)} %` : ""}</b>
    <div class="sub">${L("Amounts unknown: the print file could not be read from the printer.")}</div></div>`;
  el.innerHTML = jp.innerHTML = shown.map(block).join("") + running.map(unknown).join("");
  jp.classList.toggle("warn", warn);
  [el, jp].forEach((c) => c.querySelectorAll("li[data-spool]").forEach((li) => (li.onclick = async () => showSpool(await api(`api/spools/${li.dataset.spool}`)))));
  const sig = shown.filter((j) => j.active).flatMap((j) => j.rows.filter(isBad).map((r) => j.printer + r.slot + r.state)).join();
  if (sig && sig !== lastJobAlert) { alertBeep(); toast(L("Filament is running low – see Storage")); }
  lastJobAlert = sig;
}
// "in AMS: AMS 1 · Slot 2", but just "External spool" for the external holder
const amsBadge = (sp) => /^AMS /.test(sp.ams_slot || "") ? T("inAms", amsWhere(sp)) : amsWhere(sp);
// DRU-5: an AMS slot with the printer's name in front when there are several printers (printer_name is empty with one)
const trayWhere = (t) => (t?.printer_name ? `${t.printer_name} · ` : "") + tr(t?.name);
function amsWhere(sp) {
  if (!sp?.ams_slot) return "";
  const ps = overview?.printers || [], p = ps.length > 1 && ps.find((x) => x.id === sp.printer_id);
  return p ? `${p.name} · ${tr(sp.ams_slot)}` : tr(sp.ams_slot);
}
// external holder without a tag: the printer only reports the selected profile, not a real spool
const isExt = (t) => !/^AMS /.test(t.name);
// a spool assigned by hand is there; an AMS slot the AMS reports as occupied (no material set) is not empty
const isEmptyTray = (t) => !t.tray_uuid && !t.spool && (isExt(t) || (t.occupied !== true && (t.state === "Empty" || t.type === "Empty" || !t.type)));
// external spools belong to the printer: shown in its card when that printer has one
const extInCard = (t) => isExt(t) && printersShown().some((p) => p.id === t.printer && p.connected);
// one AMS or external-holder row (AMS card and printer card)
function amsItem(t, short = false) {
  const empty = isEmptyTray(t);
  const col = t.color && !/^#?0{6}00$/i.test(t.color) ? t.color.slice(0, 7) : null;
  // a known spool shows its stored amount (smoothed, and counted along where the AMS can't measure), others what the AMS says
  const sp = t.spool, pct = empty ? null : sp && sp.status !== "empty" && sp.remain_pct != null ? shownPct(sp)
    : !sp?.ams_bound && typeof t.remain === "number" && t.remain >= 0 ? t.remain : null;
  const setOnPrinter = isExt(t) && t.type && t.type !== "Empty" ? `<div class="sub">${esc(L("Set on the printer: {0}", t.type))}</div>` : "";
  const what = empty ? (isExt(t) ? `<span title="${esc(L("The printer can't tell whether a spool hangs here."))}">${esc(L("no spool assigned"))}</span>${setOnPrinter}` : T("amsEmpty"))
    : sp ? `${title(sp)}<div class="sub">${sp.ams_bound ? esc(sp.ams_auto ? L("assigned by PixxelSpool") : L("assigned by hand")) : esc(sp.bambu_no ?? "")} · ${T("amsHome")} ${esc(sp.slot_id ?? "–")}</div>`
    : t.match ? `${esc(t.match.line)} ${esc(cname(t.match))}<div class="sub">${esc(t.match.has_seed ? L("Unscanned spool on {0}", t.match.seed_slot ?? "–") : L("New spool, not in storage yet"))}</div>`
    : `${esc(t.state || t.type || L("Unknown spool"))}<div class="sub">${t.tray_uuid ? T("amsUnknown") : T("amsNoTag")}</div>`;
  // #111: the printer keeps reporting the last used slot after a print: only mark it while a print runs
  const busy = PACTIVE.includes((printerData?.printers || []).find((p) => p.id === t.printer)?.state);
  return `<li class="${empty ? "empty" : ""} ${t.active && busy ? "active" : ""}" ${sp ? `data-spool="${sp.id}"` : ""}>
    <span class="slotname">${esc(short ? tr(t.name).split(" · ").pop() : tr(t.name))}${!empty && t.fit?.length ? ` <button class="fitwarn${t.fit.some((i) => i.level === "no") ? " no" : ""}" data-fitinfo="${esc(t.entity)}" data-printer="${esc(t.printer || "")}" title="${esc(L("Does not suit the nozzle or the printer"))}" aria-label="${esc(L("Does not suit the nozzle or the printer"))}">⚠</button>` : ""}${!short && t.own_power && / · Slot 1$/.test(t.name) ? ` <span class="pwr" title="${esc(L("This AMS has its own power supply"))}" aria-label="${esc(L("This AMS has its own power supply"))}">⚡</span>` : ""}</span>${empty ? "" : sp ? sw(sp) : sw(col)}
    <span class="what">${what}${pct != null ? `<div class="bar ${remainCls(pct)}"><i style="width:${pct}%"></i></div>` : ""}${!sp && t.assignable
      ? `<button class="small assignbtn" data-assign="${esc(t.entity)}" data-printer="${esc(t.printer || "")}" title="${esc(L("Tell PixxelSpool which of your spools this is"))}">${L("Assign spool")}</button>` : ""}</span>
    ${pct != null ? `<span class="pct">${pct} %</span>` : ""}
    ${lanCtl(t.printer) && !busy && ((!isExt(t) && !empty) || sp?.ams_bound) ? `<button class="slotctl" data-slotctl="${esc(t.entity)}" data-printer="${esc(t.printer || "")}" title="${esc(L("Printer"))}" aria-label="${esc(L("Printer"))}"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg></button>` : ""}
    ${sp && pct === 0 ? `<i class="lbreak"></i><button class="danger small" data-emptyspool="${sp.id}">${L("Empty – remove?")}</button>` : ""}
    ${!sp && t.tray_uuid ? `<i class="lbreak"></i><button class="primary small" data-adopt="${esc(t.entity)}" data-printer="${esc(t.printer || "")}">${t.match?.has_seed ? L("Link") : L("Add to storage")}</button>` : ""}
    </li>`;
}
// humidity limit for an AMS by the loaded material: nylon/PC/TPU/PVA 20 %, PETG/ABS/ASA 30 %, PLA and others 40 %;
// an own limit from the options wins
function amsHumLimit(ams) {
  const need = (t) => { const m = `${t.type || ""} ${t.spool?.line || ""}`.toUpperCase();
    return /\b(PA|PAHT|PA6|PA12|PC|TPU|PVA|PPA)/.test(m) ? 20 : /\b(PETG|PET|ABS|ASA|HIPS)/.test(m) ? 30 : 50; };
  return SET().ams_hum_max > 0 ? SET().ams_hum_max : Math.min(50, ...ams.filter((t) => !isEmptyTray(t)).map(need));
}
// "AMS 2 · Slot 1" -> "AMS 2"
const unitOf = (t) => String(t.name || "").split(" · ")[0];
// humidity colored by what the loaded material needs: nylon/PC/TPU/PVA 20 %, PETG/ABS/ASA 30 %, PLA and others 40 %
// (an AMS lite has no humidity sensor: nothing shown)
function amsHum(ts) {
  const hu = ts.find((t) => t.humidity != null); if (!hu) return "";
  const limit = amsHumLimit(ts), cls = hu.humidity <= limit ? "hum-ok" : hu.humidity <= limit + 10 ? "hum-warn" : "hum-bad";
  return `<span class="amshum ${cls}" title="${esc(L("{0} % humidity", Math.round(hu.humidity)) + " · " + L("Target for the loaded material: at most {0} %", limit))}"><svg viewBox="0 0 24 24" aria-hidden="true">${ICONS.drop}</svg>${Math.round(hu.humidity)}&nbsp;%</span>${hu.ams_temp != null ? `<span class="amstemp sub">${fmtT(Math.round(hu.ams_temp))}</span>` : ""}`;
}
// #112: Filament Track Switch: which slot sits in each of its two inputs and which nozzle it feeds
// each AMS unit (AMS 1, AMS HT …) in its own frame: a head with its humidity, folded a row of color dots;
// folds on its own, remembered per printer and unit (unset: open in an open card and the AMS card, folded in a folded card)
let amsUnitOpen = {};
try { amsUnitOpen = JSON.parse(pref("amsUnits", "{}")) || {}; } catch (e) {}
function amsUnits(ts, dflt) {
  return [...new Set(ts.map(unitOf))].map((u) => {
    const us = ts.filter((t) => unitOf(t) === u), key = `${us[0].printer}|${u}`, open = amsUnitOpen[key] ?? dflt;
    const used = us.filter((t) => !isEmptyTray(t)).length;
    // the AMS dries: rising heat waves, what and how long on hover or tap
    const dr = us.find((t) => t.drying)?.drying, canDry = lanCtl(us[0].printer) && us.some((t) => t.can_dry);
    const dry = !dr && canDry ? `<button type="button" class="amsdry off" data-amsdry="${esc(key)}" title="${esc(L("Dry"))}" aria-label="${esc(L("Dry"))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 20c-2-3 2-5 0-8s2-5 0-8"/><path d="M12 20c-2-3 2-5 0-8s2-5 0-8"/><path d="M17 20c-2-3 2-5 0-8s2-5 0-8"/></svg></button>`
      : dr ? `<span class="amsdry" tabindex="0" ${canDry ? `data-amsdry="${esc(key)}" role="button"` : 'role="img"'} aria-label="${esc(L("Drying"))}" data-tip="${esc([L("Drying"), dr.temp ? Math.round(tconv(dr.temp)) + "°" : "", dr.filament, L("{0} left", fmtMin(dr.min))].filter(Boolean).join(" · "))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 20c-2-3 2-5 0-8s2-5 0-8"/><path d="M12 20c-2-3 2-5 0-8s2-5 0-8"/><path d="M17 20c-2-3 2-5 0-8s2-5 0-8"/></svg></span>` : "";
    const dot = (t) => isEmptyTray(t) ? '<span class="swatch none"></span>' : t.spool ? sw(t.spool)
      : t.color && !/^#?0{6}00$/i.test(t.color) ? sw(t.color.slice(0, 7)) : '<span class="swatch unknown"></span>';
    return `<div class="amsunit ${open ? "open" : ""}" data-unit="${esc(key)}">
      <div class="amsuh" role="button" tabindex="0" aria-expanded="${open}"><b>${esc(tr(u))}</b>${amsHum(us)}${dry}<span class="amsgap"></span><span class="amsdots" aria-hidden="true">${us.map(dot).join("")}</span><span class="sub amsn">${T("amsSummary", used)}</span><span class="chev">›</span></div>
      <ul>${us.map((t) => amsItem(t, true)).join("")}</ul></div>`;
  }).join("");
}
// Options › Printer and devices › "Show the AMS": in the printer card (standard) or in its own card as before
const amsInPrinter = () => SET().ams_view !== "card";
// external holders can be hidden (option): most with an AMS never use them; one with a spool assigned shows anyway
// advanced control (option, printers in LAN-only mode with developer mode): not for a printer that refused it
const lanCtl = (pid) => SET().lan_control === true && !(printerData?.printers || []).find((p) => p.id === pid)?.locked;
const extShown = (t) => !isExt(t) || SET().show_ext !== false || !!t.spool;
const amsInCard = (t) => !isExt(t) && amsInPrinter() && printersShown().some((p) => p.id === t.printer && p.connected);
function pams(p, cardOpen) {
  const ts = (overview?.ams || []).filter((t) => !isExt(t) && t.printer === p.id);
  if (!p.connected || !amsInPrinter() || !ts.length) return "";
  return `<div class="ams open pext pextnew pams">${amsUnits(ts, cardOpen)}</div>`;
}
document.addEventListener("click", (e) => {
  const h = e.target.closest(".amsuh"); if (!h || e.target.closest(".amsdry")) return;   // a tap on the drying icon shows its note
  const u = h.parentElement, open = !u.classList.contains("open");
  amsUnitOpen[u.dataset.unit] = open; setPref("amsUnits", JSON.stringify(amsUnitOpen));
  h.setAttribute("aria-expanded", open);
  foldTo(u, open);
});
document.addEventListener("keydown", (e) => {
  if ((e.key === "Enter" || e.key === " ") && e.target.classList?.contains("amsuh")) { e.preventDefault(); e.target.click(); }
});
let amsSig = "";
function drawAms() {
  // the AMS in the printer cards: redraw them when the AMS changed (the cards themselves refresh with the printer)
  const sig = JSON.stringify(overview.ams || []) + SET().ams_view + SET().show_ext + SET().lan_control + (printerData?.printers || []).map((p) => (p.locked ? 1 : 0)).join("");
  if (sig !== amsSig) { amsSig = sig; if (printerData) drawPrinter(); }
  const list = (overview.ams || []).filter((t) => !extInCard(t) && !amsInCard(t) && extShown(t)), el = $("#ams");
  el.hidden = !list.length;
  if (!list.length) { el.innerHTML = ""; return; }
  const isEmpty = isEmptyTray, item = amsItem;
  const loaded = list.filter((t) => !isEmpty(t)).length;
  // several printers: a heading per printer
  const groups = [...new Set(list.map((t) => t.printer))];
  const byPrinter = (fn) => groups.length > 1
    ? groups.map((g) => { const ts = list.filter((t) => t.printer === g); const r = fn(ts); return r ? `<li class="amsprinter">${esc(ts[0].printer_name || "")}</li>${r}` : ""; }).join("")
    : fn(list);
  const ams = list.filter((t) => !isExt(t)), ext = list.filter(isExt);
  const extUsed = ext.some((t) => !isEmpty(t));
  el.classList.toggle("open", amsOpen || view === "printerview");
  // several printers: each in its own tinted block with its picture and name, so they don't run into each other
  const units = groups.map((g) => { const ts = ams.filter((t) => t.printer === g); if (!ts.length) return "";
    const body = amsUnits(ts, true);
    if (groups.length < 2) return body;
    const p = (printerData?.printers || []).find((x) => x.id === g);
    return `<div class="amspgrp"><div class="amsprinter">${printerPic(p)}<b>${esc(ts[0].printer_name || "")}</b><span class="sub">${T("amsSummary", ts.filter((t) => !isEmpty(t)).length)}</span></div>${body}</div>`; }).join("");
  el.innerHTML = `<h3 class="fold" id="amsfold">${T("amsTitle")} <span class="sub foldsum">${T("amsSummary", loaded)}</span><span class="chev">›</span></h3><div class="foldbody">` + units +
    (ext.length ? `<ul class="amsext"><li class="extrow"><details class="extfold" ${extUsed ? "open" : ""}><summary>${T("extTitle", ext.length)}</summary><ul>${byPrinter((ts) => ts.filter(isExt).map(item).join(""))}</ul></details></li></ul>` : "") +
    `</div>`;
  $("#amsfold").onclick = () => { amsOpen = !amsOpen; setPref("amsOpen", amsOpen ? "1" : "0"); foldTo(el, amsOpen); };
}
// advanced control of a slot (as in Bambu Studio): load, unload, read the tag again, tell the printer which spool
// was assigned by hand; the slot refreshes by itself once the printer reports it
const ctl = (pid, action, body = {}) => api("api/printer/ctl", { method: "POST", body: { printer: pid, action, ...body } });
async function amsSlotMenu(b) {
  const t = (overview?.ams || []).find((x) => x.entity === b.dataset.slotctl && x.printer === b.dataset.printer); if (!t) return;
  const pr = (printerData?.printers || []).find((p) => p.id === t.printer), busy = PACTIVE.includes(pr?.state), ams = !isExt(t) && !busy;
  // with a Filament Track Switch the printer asks which nozzle to feed
  const load = !ams || t.loaded ? [] : pr?.switch ? [["Nozzle L", 1], ["Nozzle R", 0]].map(([n, x]) => ({ label: L("Load into {0}", tr(n)), value: `load:${x}` }))
    : [{ label: L("Load"), value: "load" }];
  const choices = [...load, ams && t.loaded && { label: L("Unload"), value: "unload" },
    ams && { label: L("Read again"), value: "reread" }, t.spool?.ams_bound && { label: L("Send to the printer"), value: "slot_info" }].filter(Boolean);
  const v = await ask(t.spool ? `${t.spool.line} ${cname(t.spool)}` : t.type || tr(t.name), { title: tr(t.name), cls: "stack", choices });
  if (!v) return;
  try {
    if (v === "reread") await api("api/printer/reread", { method: "POST", body: { printer: t.printer, entity: t.entity } });
    const [act, ext] = v.split(":");     // "load:1": into nozzle 1
    if (act !== "reread") await ctl(t.printer, act, { entity: t.entity, ...(ext != null ? { extruder: +ext } : {}) });
    toast(L({ reread: "The AMS reads the slot again.", load: "The printer loads the filament.", unload: "The printer unloads the filament.", slot_info: "Sent to the printer." }[act]));
  } catch (err) { toast(tr(err.message)); await loadPrinter(); }   // refused for good: the buttons go away
}
// drying in an AMS 2 Pro or AMS HT: start with the values for the loaded material (Bambu Lab's), or stop
async function dryDialog(key) {
  const [pid, u] = key.split("|");
  const us = (overview?.ams || []).filter((t) => t.printer === pid && unitOf(t) === u && !isExt(t));
  const gid = +String(us[0]?.entity || "").split(":")[1], ams = gid >= 128 ? gid : Math.floor(gid / 4), ht = gid >= 128;
  const dr = us.find((t) => t.drying)?.drying;
  if (dr) {
    if (await ask([dr.temp ? fmtT(Math.round(dr.temp)) : "", dr.filament, L("{0} left", fmtMin(dr.min))].filter(Boolean).join(" · "), { title: L("Drying"), ok: L("Stop drying"), danger: true, cancel: L("Close") })) {
      try { await ctl(pid, "dry_stop", { ams }); toast(L("The AMS stops drying.")); } catch (err) { toast(tr(err.message)); }
    }
    return;
  }
  const pre = (printerData?.printers || []).find((p) => p.id === pid)?.ctl?.dry || {}, mats = Object.keys(pre);
  const mat = us.map((t) => `${t.spool?.line || ""} ${t.type || ""}`.toUpperCase().split(/[\s-]+/).find((w) => mats.includes(w))).filter(Boolean)
    .sort((a, b) => pre[b][ht ? 1 : 0] - pre[a][ht ? 1 : 0])[0] || "PLA";     // the most heat-hungry loaded material wins
  const val = (m) => ({ temp: pre[m]?.[ht ? 1 : 0] ?? 45, hours: pre[m]?.[ht ? 3 : 2] ?? 8 });
  const done = ask(`<div class="ctldlg drydlg"><label class="ctlrow"><span>${esc(L("Material"))}</span><select data-drymat>${mats.map((m) => `<option${m === mat ? " selected" : ""}>${esc(m)}</option>`).join("")}</select></label>
    <label class="ctlrow"><span>${esc(L("Temperature"))}</span><span class="ctlin"><input type="number" inputmode="numeric" data-drytemp min="${inT(35)}" max="${inT(ht ? 85 : 65)}" value="${inT(val(mat).temp)}">${TSYM()}</span></label>
    <label class="ctlrow"><span>${esc(L("Duration"))}</span><span class="ctlin"><input type="number" inputmode="numeric" data-dryhours min="1" max="24" value="${val(mat).hours}">h</span></label></div>`,
    { block: true, title: L("Dry {0}", tr(u)), ok: L("Start drying") });
  const w = [...document.querySelectorAll(".drydlg")].pop();
  w.querySelector("[data-drymat]").onchange = (e) => { w.querySelector("[data-drytemp]").value = inT(val(e.target.value).temp); w.querySelector("[data-dryhours]").value = val(e.target.value).hours; };
  if (!await done) return;
  const hrs = +w.querySelector("[data-dryhours]").value;
  if (!(hrs >= 1 && hrs <= 24)) return toast(L("Please enter 1 to 24 hours"));     // DRU-6: the field allows more
  try {
    await ctl(pid, "dry", { ams, filament: w.querySelector("[data-drymat]").value, temp: outT(w.querySelector("[data-drytemp]").value), hours: hrs });
    toast(L("The AMS starts drying."));
  } catch (err) { toast(tr(err.message)); }
}
// the printer's control (temperatures, fans, air duct; when it doesn't print also the X/Y axes and the extruder)
const CTL_ICO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></svg>';
function openCtl(pid) {
  const p = (printerData?.printers || []).find((x) => x.id === pid), c = p?.ctl; if (!c) return;
  const active = PACTIVE.includes(p.state), max = { nozzle: 350, bed: 120, chamber: 65 };
  // tiles like the printer card: the temperature big, the target below with − and + (or typed in)
  const heat = c.heat.filter((h) => h.cur != null).map((h) => `<div class="dtile ctltile${h.tar > 0 ? " heating" : ""}"><span class="dlab">${esc(tr(h.label))}</span><b>${Math.round(tconv(h.cur))}°</b>
    <span class="ctlstep"><button type="button" data-tstep="-5" aria-label="−5">−</button><input type="number" inputmode="numeric" min="0" max="${inT(max[h.part])}" step="5" value="${h.tar > 0 ? inT(h.tar) : ""}" placeholder="${esc(L("Off"))}" data-ctltemp="${h.part}" data-nozzle="${h.nozzle ?? 0}" aria-label="${esc(tr(h.label))}"><button type="button" data-tstep="5" aria-label="+5">+</button></span></div>`).join("");
  const air = c.air_modes.length ? `<div class="ctlseg">${c.air_modes.map((m) => `<button type="button" data-ctlair="${m.id}" class="${m.id === c.air_mode ? "on" : ""}">${esc(tr(m.name))}</button>`).join("")}</div>` : "";
  const fans = c.fans.map((f) => `<label class="dtile ctltile"><span class="dlab">${esc({ 1: L("Part cooling fan"), 2: L("Auxiliary fan"), 3: L("Chamber fan") }[f.id] || f.name)}</span><b><output>${f.pct}</output> %</b>
    <input type="range" min="0" max="100" step="10" value="${f.pct}" style="--v:${f.pct}%" data-ctlfan="${f.id}"></label>`).join("");
  // X and Y on a round pad as in Bambu Studio: inner ring 1 mm, outer ring 10 mm, Home in the middle
  const jb = (ax, s, rot, pos) => `<button type="button" class="j${pos}" data-pmove="${s}" data-axis="${ax}" data-printer="${esc(p.id)}" ${p.home_z ? "" : "disabled"} title="${ax} ${s > 0 ? "+" : "−"}${Math.abs(s)} mm" aria-label="${ax} ${s > 0 ? "+" : "−"}${Math.abs(s)} mm"><svg viewBox="0 0 24 24" aria-hidden="true" style="transform:rotate(${rot}deg)"><path d="${MOVE_ICO[Math.abs(s) === 10 ? "up2" : "up"]}"/></svg></button>`;
  const zb = (s, ico) => `<button type="button" data-pmove="${s}" data-axis="Z" data-printer="${esc(p.id)}" ${p.home_z ? "" : "disabled"} title="${esc(L(s < 0 ? "Up {0} mm" : "Down {0} mm", Math.abs(s)))}" aria-label="${esc(L(s < 0 ? "Up {0} mm" : "Down {0} mm", Math.abs(s)))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${MOVE_ICO[ico]}"/></svg><small>${Math.abs(s)}</small></button>`;
  const bed = `<div class="zcol"><span class="dlab">${esc(L(p.slinger ? "Z axis" : "Bed"))}</span>${zb(-10, "up2")}${zb(-1, "up")}${zb(1, "dn")}${zb(10, "dn2")}</div>`;
  const axes = active ? "" : `<div class="ctlmove"><div class="jog">${jb("Y", 10, 0, "t2")}${jb("Y", 1, 0, "t1")}${jb("Y", -1, 180, "b1")}${jb("Y", -10, 180, "b2")}${jb("X", -10, -90, "l2")}${jb("X", -1, -90, "l1")}${jb("X", 1, 90, "r1")}${jb("X", 10, 90, "r2")}
    <button type="button" class="jhome${p.home_z ? "" : " need"}" data-phome="${esc(p.id)}" title="${esc(L("Home all axes"))}" aria-label="${esc(L("Home all axes"))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11l8-7 8 7M6 9.5V20h12V9.5"/></svg></button></div>${bed}</div>`
    + (p.home_z ? "" : `<p class="sub ctlnote">${esc(L("Press Home first so the printer knows where its axes are."))}</p>`);
  const ext = active ? "" : c.heat.filter((h) => h.part === "nozzle").map((h) => {
    const cold = (h.cur ?? 0) < 170, b = (v, ico, t) => `<button type="button" data-ctlext="${v}" data-nozzle="${h.nozzle}" ${cold ? "disabled" : ""} title="${esc(t)}" aria-label="${esc(t)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${MOVE_ICO[ico]}"/></svg>10 mm</button>`;
    return `<div class="dtile ctltile"><span class="dlab">${esc(tr(h.label))}</span>${cold ? `<small class="sub">${esc(L("at least {0}", fmtT(170)))}</small>` : ""}<span class="ctlpair">${b(-10, "up", L("Retract 10 mm"))}${b(10, "dn", L("Extrude 10 mm"))}</span></div>`;
  }).join("");
  const sec = (t, h, cls = "") => h ? `<h4 class="ctlh">${esc(t)}</h4>${cls ? `<div class="${cls}">${h}</div>` : h}` : "";
  // the live picture on top, the moves right below it: what the printer does is in sight
  const camOn = (SET().camera || "off") !== "off" && p.connected;
  const done = ask(`<div class="ctldlg" data-printer="${esc(p.id)}">${camOn ? `<div class="ctlcam"><img alt="">${p.light ? `<button type="button" class="ctllight${p.light === "on" ? " on" : ""}" title="${esc(L(p.light === "on" ? "Turn light off" : "Turn light on"))}" aria-pressed="${p.light === "on"}">${LIGHT_SVG}</button>` : ""}</div>` : ""}${sec(L("Axes"), axes)}${sec(L("Temperatures"), heat, "ctltiles temps")}${sec(L("Fans"), air + (fans ? `<div class="ctltiles">${fans}</div>` : ""))}${sec(L("Extruder"), ext, "ctltiles")}</div>`,
    { block: true, noCancel: true, cls: "ctlwide", title: `${L("Control")} · ${p.printer_name || p.model || ""}`, ok: L("Done") });
  const img = [...document.querySelectorAll(".ctlwide .ctlcam img")].pop(); if (!img) return;
  cam.dlg = true; syncCam();   // the card's picture pauses: one stream is enough
  let ac = null, open = true;
  const play = () => {   // as the card's picture: Home Assistant's sidebar reads the stream itself; new every 9 minutes (the server ends it after 10)
    if (!open) return;
    ac?.abort(); ac = new AbortController();
    const src = `api/camera/stream?printer=${encodeURIComponent(p.id)}&t=${Date.now()}`;
    if (INGRESS) camRead(img, src, ac.signal).catch(() => {}); else img.src = src;
  };
  img.onload = () => img.parentElement.classList.add("live");
  const lb = img.parentElement.querySelector(".ctllight");   // a dark chamber shows nothing: the light right on the picture
  if (lb) lb.onclick = async () => {
    const on = !lb.classList.contains("on"); lb.disabled = true;
    try { await api("api/printer/light", { method: "POST", body: { on, printer: p.id } }); lb.classList.toggle("on", on); lb.setAttribute("aria-pressed", on); lb.title = L(on ? "Turn light off" : "Turn light on"); p.light = on ? "on" : "off"; drawPrinter(); }
    catch (err) { toast(tr(err.message)); }
    lb.disabled = false;
  };
  img.onerror = () => setTimeout(play, 3000);
  const again = setInterval(play, 540000); play();
  done.then(() => { open = false; clearInterval(again); ac?.abort(); img.src = "data:,"; cam.dlg = false; syncCam(); });
}
// while printing: pause or resume, cancel, the speed level
const PRINT_ICO = { pause: "M8 5v14M16 5v14", resume: "M7 4.5v15l12-7.5z", stop: "M6 6h12v12H6z" };
function pprint(p) {
  if (!lanCtl(p.id) || !p.ctl) return "";
  const go = p.state === "pause" ? "resume" : "pause", b = (a, t) => `<button type="button" data-pctl="${a}" data-printer="${esc(p.id)}" title="${esc(t)}" aria-label="${esc(t)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${PRINT_ICO[a]}"/></svg></button>`;
  return `<div class="pctl"><span class="pctlbtns">${b(go, L(go === "pause" ? "Pause" : "Resume"))}${b("stop", L("Cancel print"))}</span><span class="grow"></span>
    <select class="pspeed" data-pspeed data-printer="${esc(p.id)}" aria-label="${esc(L("Speed"))}">${[[1, "Silent"], [2, "Standard"], [3, "Sport"], [4, "Turbo"]].map(([n, s]) => `<option value="${n}"${p.ctl.speed === n ? " selected" : ""}>${esc(tr(s))}</option>`).join("")}</select></div>`;
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-slotctl], [data-amsdry], [data-pctlmore], [data-pctl], [data-ctlair], [data-ctlext]"); if (!b || b.disabled) return;
  e.stopPropagation(); e.preventDefault();
  if (b.dataset.slotctl) return amsSlotMenu(b);
  if (b.dataset.amsdry) return dryDialog(b.dataset.amsdry);
  if (b.dataset.pctlmore) return openCtl(b.dataset.pctlmore);
  const pid = b.dataset.printer || b.closest("[data-printer]")?.dataset.printer;
  try {
    if (b.dataset.pctl === "stop") {
      if (!await ask(L("The print stops and cannot be continued."), { title: L("Cancel print?"), ok: L("Cancel print"), danger: true, cancel: L("Keep printing") })) return;
    }
    b.disabled = true;
    if (b.dataset.pctl) await ctl(pid, b.dataset.pctl);
    else if (b.dataset.ctlair) { await ctl(pid, "airduct", { mode: +b.dataset.ctlair }); b.parentElement.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); }
    else await ctl(pid, "extrude", { nozzle: +b.dataset.nozzle, value: +b.dataset.ctlext });
  } catch (err) { toast(tr(err.message)); }
  b.disabled = false;
}, true);
document.addEventListener("change", async (e) => {
  const el = e.target.closest("[data-ctltemp], [data-ctlfan], [data-pspeed]"); if (!el) return;
  const pid = el.dataset.printer || el.closest("[data-printer]")?.dataset.printer;
  try {
    if (el.dataset.ctltemp) await ctl(pid, "temp", { part: el.dataset.ctltemp, nozzle: +el.dataset.nozzle, value: outT(el.value) ?? 0 });
    else if (el.dataset.ctlfan) await ctl(pid, "fan", { fan: +el.dataset.ctlfan, value: +el.value });
    else await ctl(pid, "speed", { level: +el.value });
    toast(L("Sent to the printer."));
  } catch (err) { toast(tr(err.message)); }
});
document.addEventListener("input", (e) => {
  const r = e.target.closest("[data-ctlfan]"); if (!r) return;
  r.style.setProperty("--v", r.value + "%"); r.closest(".ctltile").querySelector("output").textContent = r.value;
});
// − and + next to a target temperature: sent once the taps stop for a moment
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-tstep]"); if (!b) return;
  const i = b.parentElement.querySelector("input");
  const v = Math.max(0, Math.min(+i.max, (Math.round((+i.value || 0) / 5) * 5) + +b.dataset.tstep));
  i.value = v || "";   // 0 shows "Off"
  b.closest(".ctltile").classList.toggle("heating", v > 0);
  clearTimeout(i._t); i._t = setTimeout(() => i.dispatchEvent(new Event("change", { bubbles: true })), 700);
});
// buttons in AMS rows, also inside the printer card (capture: before the row's own click opens the spool)
document.addEventListener("click", async (e) => {
  const em = e.target.closest("[data-emptyspool]"), ad = e.target.closest("[data-adopt]"), as = e.target.closest("[data-assign]");
  const fi = e.target.closest("[data-fitinfo]");
  if (fi) {
    e.stopPropagation();
    const t = (overview?.ams || []).find((x) => x.entity === fi.dataset.fitinfo && (!fi.dataset.printer || x.printer === fi.dataset.printer));
    if (t?.fit?.length) ask(`<p>${esc(L("{0} does not suit the nozzle or the printer:", [t.spool?.line || t.match?.line, t.spool ? cname(t.spool) : t.match ? cname(t.match) : ""].filter(Boolean).join(" ") || tr(t.name)))}</p>
      <ul class="fitlist">${t.fit.map((i) => `<li><span class="${i.level === "no" ? "fitno" : "fitrec"}">${esc(L(FIT_TEXT[i.code]?.[i.level] || i.code))}</span></li>`).join("")}</ul>`,
      { block: true, warn: true, noCancel: true, title: tr(t.name) });
  } else if (as) {
    e.stopPropagation(); as.disabled = true;
    const t = (overview?.ams || []).find((x) => x.entity === as.dataset.assign && (!as.dataset.printer || x.printer === as.dataset.printer));
    if (!(await assignTray(t || { entity: as.dataset.assign, printer: as.dataset.printer }))) as.disabled = false;
  } else if (em) {
    e.stopPropagation();
    const sp = (overview?.ams || []).find((t) => t.spool && String(t.spool.id) === em.dataset.emptyspool)?.spool;
    if (sp) spoolAction(sp, "empty", true);      // no question: the message offers "Undo"
  } else if (ad) {
    e.stopPropagation(); ad.disabled = true;
    const t = (overview?.ams || []).find((x) => x.entity === ad.dataset.adopt && (!ad.dataset.printer || x.printer === ad.dataset.printer));
    if (!(await adoptTray(t || { entity: ad.dataset.adopt, printer: ad.dataset.printer }))) ad.disabled = false;
  }
}, true);
// take over a Bambu spool the AMS has read: links an unscanned spool of that color or adds a new one;
// a color the catalog doesn't know is chosen from a list. Resolves true when done.
async function adoptTray(t, productId = null, fromOrder = undefined) {
  if (!productId && t.tray_uuid && t.match === null) return pickAmsColor(t);   // color not in the catalog: choose it
  const pid = productId || t.match?.product_id;
  if (fromOrder === undefined && pid && await openOrder(pid)) {
    fromOrder = await askFromOrder(t, pid); if (fromOrder === null) return false;
  }
  const from = fromOrder || null;       // the order it came with
  try {
    const sp = await api("api/ams/adopt", { method: "POST", body: { entity: t.entity, printer: t.printer || "", product_id: productId, from_order: from ? true : fromOrder, order: from?.order } });
    if (from && deliv && (from.order || "") === deliv.order) delivWhere(pid, sp.slot_id);
    amsAsked.add(t.tray_uuid);
    await refresh();
    showSpool(sp, null, sp.linked
      ? L("Linked with your spool on slot <b>{0}</b>. From now on PixxelSpool recognizes it in the AMS.", esc(sp.slot_id ?? "–"))
      : L("Added to storage. Its slot: <b>{0}</b>. It stays free while the spool is in the AMS; when you take the spool out, put it there.", esc(sp.slot_id ?? "–")));
    beep(true); return true;
  } catch (err) {
    toast(tr(err.message)); beep(false); return false;
  }
}
// the open orders a spool of this color is missing from, oldest first (a delivery being scanned before all others)
const ordersOf = (pid) => (insights?.shopping?.noted || []).filter((x) => x.id === pid && x.state === "ordered")
  .sort((a, b) => (deliv ? (b.order === deliv.order) - (a.order === deliv.order) : 0) || (a.order || "").localeCompare(b.order || ""));
async function openOrder(pid) {
  if (!insights) { try { insights = await api("api/insights"); } catch (e) { return null; } }
  return ordersOf(pid)[0] || null;
}
const orderDay = (o) => { const d = o.order_date || (/^m(\d{4})(\d\d)(\d\d)/.exec(o.order) || []).slice(1).join("-"); return d ? dateShort(d) : ""; };
// a spool of a color that is on its way: did it come with that order? Resolves the order (its entry on the shopping
// list), false (had it before) or null (not now). With several open orders there is a button for each.
async function askWhichOrder(pid, o = {}) {
  const list = ordersOf(pid);
  if (!list.length) return false;       // BES-1: no open order of this color (any more)
  const day = orderDay(list[0]), many = list.length > 1;
  // orders of the same day: told apart by their total like in the list, else by the time
  const twice = (f) => new Set(list.map(f)).size < list.length;
  const sum = (x) => orderDay(x) + (x.order_total != null ? ` · ${money(x.order_total)}` : ""), time = (x) => (/^m?\d{8}(\d\d)(\d\d)/.exec(x.order) || []).slice(1).join(":");
  const when = (x) => (!twice(orderDay) ? orderDay(x) : !twice(sum) ? sum(x) : [orderDay(x), time(x)].filter(Boolean).join(", ")) || "–";
  const name = (x) => L("Order of {0}", when(x));
  const r = await ask(`${o.intro || ""}<p>${many ? L("You ordered this color more than once. Which order did the spool come with?")
      : day ? L("You ordered this color on {0}. Did the spool come with that order?", esc(day)) : L("You have ordered this color. Did the spool come with that order?")}</p>
    <p class="sub">${esc(many ? L("PixxelSpool ticks it off there and takes over the price.") : L("If so, PixxelSpool ticks it off in the order and takes over the price."))}${o.no ? " " + o.no : ""}</p>`,
    { block: true, cls: "stack", title: o.title || L("From your order?"), ok: many ? name(list[0]) : L("Yes, from the order"), cancel: L("Not now"),
      extra: [...list.slice(1).map((x, i) => ({ label: name(x), value: i + 1 })), { label: L("No, I had it before"), value: "had" }] });
  return r === true ? list[0] : r === "had" ? false : r ? list[r] : null;
}
// unpacked early: the AMS found a spool of a color that is on its way
async function askFromOrder(t, pid) {
  const o = await openOrder(pid), m = t.match;
  return askWhichOrder(pid, { title: L("New spool detected"),
    intro: `<p>${L("The AMS has read a Bambu Lab spool in <b>{0}</b>: {1}.", esc(trayWhere(t)), `<b>${esc(o.line)} ${esc(cname(o))}</b>`)}</p>`,
    no: m?.has_seed ? esc(L("If not, it is linked with your unscanned spool on slot {0}.", m.seed_slot ?? "–")) : "" });
}
// a spool without a Bambu tag sits in the AMS. The user picks which stored spool it is; from then on
// it counts as in the AMS (until the slot is empty) and finished prints use it up. Resolves true when done.
async function assignTray(t) {
  let r;
  try { r = await api(`api/ams/assign?entity=${encodeURIComponent(t.entity)}&printer=${encodeURIComponent(t.printer || "")}`); }
  catch (err) { toast(tr(err.message)); return false; }
  const list = r.spools || [], col = (t.color || "").slice(0, 7);
  if (!list.length) { toast(L("No spool in storage to choose from. Add the spool first.")); return false; }
  const pct = (c) => c.remain_pct != null ? ` · ${Math.round(c.remain_pct)} %` : "";
  const opt = (c) => `<option value="${c.id}">${esc(c.line)} · ${esc(cname(c))} · ${esc(c.slot_id ?? "–")}${pct(c)}${c.status === "in_use" ? " · " + esc(L("taken out")) : ""}</option>`;
  const grp = (label, xs) => xs.length ? `<optgroup label="${esc(label)}">${xs.map(opt).join("")}</optgroup>` : "";
  // refilled during a print: the AMS reads the chip only after the print; the reserve (oldest first) is the likely one
  const res = r.printing ? list.filter((c) => c.reserve) : [], rest = list.filter((c) => !res.includes(c));
  const same = rest.filter((c) => c.same && !c.chip), other = rest.filter((c) => !c.same && !c.chip), chip = rest.filter((c) => c.chip);
  const html = `<p><span class="amscol" style="background:${esc(col)}"></span>${r.printing
      ? L("<b>{0}</b> was filled during the print. The AMS reads the chip only afterwards: which spool did you put in?", esc(trayWhere(t)))
      : L("In <b>{0}</b> is a spool without a Bambu tag ({1}). Which of your spools is it?", esc(trayWhere(t)), esc(t.type || "?"))}</p>
    <div class="field"><select id="assignpick">${grp(L("From the reserve (oldest first)"), res)}${grp(L("Same material"), same)}${grp(T("allOthers"), other)}${grp(L("With Bambu tag"), chip)}</select></div>
    ${r.printing ? `<p class="sub">${esc(L("Once the AMS has read the chip, PixxelSpool corrects a wrong choice by itself."))}</p>` : ""}
    <p class="sub">${esc(L("PixxelSpool then counts it as in the AMS until the slot is empty, and subtracts what finished prints use. Its storage slot stays free for it."))}</p>
    ${isExt(t) ? `<p class="sub">${esc(L("The printer can't tell when a spool is taken off the external holder. When you change it, put it back in PixxelSpool."))}</p>` : ""}
    <p class="sub">${esc(L("The AMS can't measure spools without a tag, so the remaining amount is an estimate from the print files. Weigh the spool now and then."))}</p>`;
  const ok = await ask(html, { block: true, html: true, title: L("Assign spool"), ok: L("Assign") });
  const sel = document.getElementById("assignpick");
  if (!ok || !sel) return false;
  try {
    const sp = await api("api/ams/assign", { method: "POST", body: { entity: t.entity, printer: t.printer || "", spool_id: Number(sel.value) } });
    await refresh();
    showSpool(sp, null, L("Assigned to <b>{0}</b>. When the slot is empty again, PixxelSpool reminds you to put it back on <b>{1}</b>.", esc(tr(t.name)), esc(sp.slot_id ?? "–")));
    beep(true); return true;
  } catch (err) { toast(tr(err.message)); beep(false); return false; }
}
async function pickAmsColor(t) {
  let r;
  try { r = await api(`api/ams/candidates?entity=${encodeURIComponent(t.entity)}&printer=${encodeURIComponent(t.printer || "")}`); }
  catch (err) { toast(tr(err.message)); return false; }
  const col = (t.color || "").slice(0, 7), list = r.candidates || [];
  if (!list.length) { toast(L("No colors in the catalog yet")); return false; }
  const opt = (c) => `<option value="${c.id}">${esc(c.line)} · ${esc(c.bambu_no ?? "–")} · ${esc(cname(c))}</option>`;
  const same = list.filter((c) => c.same), other = list.filter((c) => !c.same);
  const html = `<p><span class="amscol" style="background:${esc(col)}"></span>${esc(L("PixxelSpool doesn't know this color ({0}, {1}) yet. Which one is it?", t.label || t.type || "?", col))}</p>
    <div class="field"><select id="amspick">${same.length ? `<optgroup label="${esc(L("Similar colors"))}">${same.map(opt).join("")}</optgroup>` : ""}
    ${other.length ? `<optgroup label="${esc(T("allOthers"))}">${other.map(opt).join("")}</optgroup>` : ""}</select></div>`;
  const pickP = ask(html, { block: true, title: L("Choose color"), ok: L("Add to storage") });
  const ok = await pickP, sel = document.getElementById("amspick");
  if (!ok || !sel) return false;
  return adoptTray(t, Number(sel.value));
}
// dialog "new spool detected" once per Bambu tag the AMS reports and storage doesn't know yet
const amsAsked = new Set();
let amsAsking = false;
// a question waits while another window is open, during the tour after the wizard and until the hint that follows it
// (a new install sees its screen first, then the questions about the spools the AMS found)
const busyForAsk = () => !!document.querySelector(".dlgwrap, .wnwrap, #tour") || document.body.classList.contains("hintdue");
async function askNewAmsSpools() {
  if (amsAsking || document.body.classList.contains("wizopen") || document.body.classList.contains("locked")) return;
  if (busyForAsk()) { setTimeout(askNewAmsSpools, 3000); return; }   // another dialog first
  let wizOpen = false; try { wizOpen = wiz.open; } catch (e) {}
  if (wizOpen || overview?.settings?.setup_done === false) return;
  let skipped = [];
  try { skipped = JSON.parse(sessionStorage.getItem("amsSkipped") || "[]"); } catch (e) {}
  const t = (overview?.ams || []).find((x) => x.tray_uuid && !x.spool && !amsAsked.has(x.tray_uuid) && !skipped.includes(x.tray_uuid));
  if (!t) return;
  amsAsking = true; amsAsked.add(t.tray_uuid);
  try {
    const m = t.match;
    const skip = () => { skipped.push(t.tray_uuid); try { sessionStorage.setItem("amsSkipped", JSON.stringify(skipped)); } catch (e) {} };
    if (m && await openOrder(m.product_id)) {
      const from = await askFromOrder(t, m.product_id);
      if (from === null) skip(); else await adoptTray(t, null, from);
      return;
    }
    const slot = esc(trayWhere(t)), col = (t.color || "").slice(0, 7);
    const what = m ? `<b>${esc(m.line)} ${esc(cname(m))}</b>` : `<b>${esc(t.label || t.type || "?")}</b> (${esc(col)})`;
    const text = `<p>${L("The AMS has read a Bambu Lab spool in <b>{0}</b>: {1}.", slot, what)}</p>
      <p class="sub">${m?.has_seed ? L("You already have an unscanned spool of this color on slot <b>{0}</b>. PixxelSpool links the two, nothing is added twice.", esc(m.seed_slot ?? "–"))
        : L("PixxelSpool adds it to storage and gives it a slot. When you take it out of the AMS, PixxelSpool tells you where it goes.")}</p>`;
    const ok = await ask(text, { block: true, title: L("New spool detected"), ok: m?.has_seed ? L("Link") : L("Add to storage"), cancel: L("Not now") });
    if (ok) await adoptTray(t);
    else skip();
  } finally { amsAsking = false; setTimeout(askNewAmsSpools, 400); }   // several new spools: one after the other
}
// a refill turned up in the AMS: it sits on a spool now. Ask once whether that spool came from the stock of empty spools.
let refillAsking = false;
async function askRefillAms() {
  if (refillAsking || amsAsking || document.body.classList.contains("wizopen") || document.body.classList.contains("locked")) return;
  if (busyForAsk()) { setTimeout(askRefillAms, 3000); return; }
  // any refill in the AMS (also one marked as refill while it was already there) is asked about once
  const sp = allSpools().find((x) => (x.refill_ask || x.is_refill) && x.ams_slot);
  if (!sp) return;
  refillAsking = true;
  try {
    const c = +(SET().empty_spools ?? 0);
    const used = await ask(`<p>${L("The refill {0} is now in <b>{1}</b>.", `<b>${esc(sp.line)} ${esc(cname(sp))}</b>`, esc(amsWhere(sp)))}</p>
      <p>${L("Did you put it onto an empty spool from your stock?")}</p>` +
      (c ? `<span class="dlgnote">${esc(L("Empty spools for refills: {0} → {1}", c, c - 1))}</span>` : ""),
      { html: true, block: true, title: L("Refill detected in the AMS"), ok: L("Yes, an empty spool"), cancel: L("No") });
    await api(`api/spools/${sp.id}/refill-on-spool`, { method: "POST", body: { used_empty_spool: !!used && c > 0 } });
    await refresh();
  } catch (e) { toast(e.message); } finally { refillAsking = false; }
}
// beta.2: "Today" bar on top of the storage: what needs doing, each chip leads there
// #173: hints of the "Today" bar, each can be switched off in Options › Appearance (the last ones are off by default)
const SEP = " · ";
const TODAY_HINTS = [["prints", "Prints today", true], ["used", "Filament used today", true], ["humid", "Humidity too high (storage, AMS)", true],
  ["gone", "Spools empty according to the AMS", true], ["returns", "Spools to put back", true], ["low", "Colors almost used up", true],
  ["dry", "Spools to dry", true], ["list", "Shopping list", true], ["orders", "Spools on the way", true], ["reader", "Reader battery low", true],
  ["rupdate", "Reader firmware update available", true],
  ["running", "Print running", false], ["fit", "Filament does not suit the nozzle or the printer", false], ["hms", "Printer messages", false],
  ["bulk", "Volume discount: spools to the next step", false], ["idle", "Spools unused for half a year", false],
  ["air", "Room air: CO₂ or fine dust too high", true], ["room", "Room air: current values", false]];
const todayOn = (id) => (SET().today || {})[id] ?? TODAY_HINTS.find((h) => h[0] === id)?.[2] ?? true;
// in Options the hints are grouped by what they are about, each with a switch
const TODAY_GROUPS = [["Prints and printers", ["prints", "used", "running", "hms", "fit"]], ["Storage", ["humid", "gone", "returns", "dry", "idle"]],
  ["Shopping", ["low", "list", "orders", "bulk"]], ["Reader", ["reader", "rupdate"]], ["Room air", ["air", "room"]]];
const unprefix = (t, g) => (t.startsWith(g + ": ") ? t.slice(g.length + 2).replace(/^./, (c) => c.toUpperCase()) : t);   // "Room air: …" under "Room air"
function drawTodayOpts() {
  const box = $("#todayopts"); if (!box) return;
  const lab = Object.fromEntries(TODAY_HINTS.map(([id, label]) => [id, label]));
  const left = TODAY_HINTS.map((h) => h[0]).filter((id) => !TODAY_GROUPS.some((g) => g[1].includes(id)));   // a new hint without a group
  const groups = left.length ? [...TODAY_GROUPS, ["More", left]] : TODAY_GROUPS;
  box.innerHTML = groups.map(([g, ids]) => `<div class="tdygrp"><h4>${esc(L(g))}</h4>${ids.map((id) =>
    `<label class="tgl tdyrow"><span>${esc(unprefix(L(lab[id]), L(g)))}</span><input type="checkbox" role="switch" data-tdy="${id}" ${todayOn(id) ? "checked" : ""}><span class="tglui" aria-hidden="true"></span></label>`).join("")}</div>`).join("");
  box.querySelectorAll("[data-tdy]").forEach((c) => (c.onchange = () => saveSettings({ today: { ...(SET().today || {}), [c.dataset.tdy]: c.checked } }).then(() => { drawToday(); drawClimWarn(); })));
}
const TODAY_ICO = { print: "printer", warn: "alert", air: "drop", low: "spool", undo: "refresh", dry: "heat", cart: "list", truck: "truck", upd: "download" };
function drawToday() {
  const el = $("#today"); if (!el || !overview) return;
  const all = allSpools(), ret = all.filter((sp) => sp.needs_return && !usedUp(sp)).length, gone = all.filter(usedUp).length;
  const ord = insights?.shopping ? (insights.shopping.noted || []).filter((p) => p.state === "ordered").reduce((n, p) => n + Math.max(0, p.qty || 0), 0) : 0;
  const sh = insights?.shopping, low = sh ? sh.low.length + (sh.below_min || []).length : 0;
  const list = sh ? (sh.noted || []).filter((p) => p.state !== "ordered").length + (sh.below_min || []).length : 0, dry = insights?.drying?.length || 0;
  const pt = overview.prints_today || 0, ut = overview.used_today || {};
  const usedTxt = [gText(ut.grams || 0), ut.cost != null ? money(ut.cost) : ""].filter(Boolean).join(SEP);
  const on = todayOn;
  // #173: humidity too high in a storage or an AMS
  const cl = overview?.ha?.climate || {};
  const humid = on("humid") ? [
    ...CABS().filter((c) => cl[c.key]?.hum != null && cl[c.key].hum >= cl[c.key].max_hum)
      .map((c) => [`humid:${c.key}`, "warn", esc(L("{0}: {1} % humidity", cabTitle(c.key), fmt1(cl[c.key].hum)))]),
    ...[...new Set((overview.ams || []).filter((t) => !isExt(t) && t.humidity != null).map(unitOf))].map((u) => {
      const ts = (overview.ams || []).filter((t) => !isExt(t) && unitOf(t) === u), h = ts.find((t) => t.humidity != null)?.humidity;
      return h != null && h > amsHumLimit(ts) ? ["humid:ams", "warn", L("{0}: {1} % humidity", tr(u), Math.round(h))] : null;
    })].filter(Boolean) : [];
  const jobs = on("running") ? (overview.jobs || []).filter((j) => j.active) : [];
  const fit = on("fit") ? (overview.ams || []).filter((t) => t.fit?.length && !isEmptyTray(t)).length : 0;
  const msgs = on("hms") ? (printerData?.printers || []).reduce((n, p) => n + (p.messages?.length || 0), 0) : 0;
  const bulk = on("bulk") ? bulkHint((sh?.noted || []).filter((p) => p.state !== "ordered")).replace(/<[^>]+>/g, "") : "";
  const idle = on("idle") ? overview.idle_spools || 0 : 0;
  const room = overview?.ha?.room || {}, rbad = roomBad(room);
  const chips = [
    // prints and filament used today share one chip ("2 prints today · 114 g · 1,20 €")
    (on("prints") && pt || on("used") && ut.grams > 0) && ["prints", "print", [
      on("prints") && pt ? Lp(pt, "{0} print today", "{0} prints today") : "",
      on("used") && ut.grams > 0 ? (on("prints") && pt ? usedTxt : L("{0} today", usedTxt)) : ""].filter(Boolean).join(SEP)],
    ...humid,
    on("air") && rbad.length && ["room", "warn", esc(L("{0} – air the room", roomText(room, rbad)))],
    on("room") && !(on("air") && rbad.length) && Object.keys(room).length > 2 && ["room", "air", esc(L("Room: {0}", roomText(room)))],
    ...jobs.map((j) => ["printer", "print", j.remaining_min != null ? L("Print running · {0} left", fmtMin(j.remaining_min)) : L("Print running")]),
    fit && ["printer", "warn", Lp(fit, "{0} spool does not suit the nozzle or the printer", "{0} spools do not suit the nozzle or the printer")],
    msgs && ["printer", "warn", Lp(msgs, "{0} printer message", "{0} printer messages")],
    on("gone") && gone && ["gone", "low", Lp(gone, "{0} spool is empty according to the AMS", "{0} spools are empty according to the AMS")],
    on("returns") && ret && ["returns", "undo", Lp(ret, "{0} spool to put back", "{0} spools to put back")],
    on("low") && low && ["shop", "low", Lp(low, "{0} color almost used up", "{0} colors almost used up")],
    on("dry") && dry && ["dry", "dry", Lp(dry, "{0} spool to dry", "{0} spools to dry")],
    on("list") && list && ["shop", "cart", Lp(list, "{0} item on the shopping list", "{0} items on the shopping list")],
    bulk && ["shop", "cart", bulk],
    on("orders") && ord && ["orders", "truck", Lp(ord, "{0} spool on the way", "{0} spools on the way")],
    idle && ["idle", "low", Lp(idle, "{0} spool unused for half a year", "{0} spools unused for half a year")],
    ...(on("reader") ? overview.wreaders?.low || [] : []).map((w) => ["wreader", "low", esc(L("Reader battery low: {0} ({1} %)", w.name, w.battery))]),
    on("rupdate") && overview.wreaders?.fw_update?.length && ["wreader", "upd", overview.wreaders.fw_update.length === 1
      ? esc(L("Reader update available: {0}", overview.wreaders.fw_update[0]))
      : Lp(overview.wreaders.fw_update.length, "{0} reader update available", "{0} reader updates available")],
  ].filter(Boolean);
  el.innerHTML = chips.length ? `<b>${L("Today")}</b>` + chips.map(([go, ic, t]) => `<button class="tchip t-${ic}" data-today="${go}">${icon(TODAY_ICO[ic])}<span>${t}</span></button>`).join("") : "";
  el.hidden = !chips.length;
}
$("#today").addEventListener("click", (e) => {
  const b = e.target.closest("[data-today]"); if (!b) return;
  const go = b.dataset.today;
  if (go === "prints") { statTab = "prints"; setPref("statTab", statTab); showView("statsview"); applyStatTab(); window.scrollTo(0, 0); }
  if (go === "returns") $("#returns").scrollIntoView({ behavior: "smooth", block: "center" });
  if (go.startsWith("humid:")) { const k = go.slice(6);
    if (k === "ams") {
      if (!amsInPrinter() || $("#ams").getClientRects().length) { amsOpen = true; drawAms(); $("#ams")?.scrollIntoView({ behavior: "smooth", block: "start" }); }
      else if (!$("#printer").getClientRects().length) showView("printerview");
      else $("#printer").scrollIntoView({ behavior: "smooth", block: "start" }); }
    else { cabClosed.delete(k); drawStorage(); document.getElementById(`cab-${k}`)?.scrollIntoView({ behavior: "smooth", block: "start" }); } }
  if (go === "printer") showView("printerview");
  if (go === "room") { climOpen = true; setPref("climOpen", "1"); loadClimate().then(() => $("#climate")?.scrollIntoView({ behavior: "smooth", block: "start" })); }
  if (go === "idle") { cabMode = "list"; listSort = "date"; listDesc = false; drawStorage(); }
  if (go === "gone") { const sp = allSpools().filter(usedUp); if (sp.length === 1) api(`api/spools/${sp[0].id}`).then(showSpool); else $("#returns").scrollIntoView({ behavior: "smooth", block: "center" }); }
  if (go === "wreader") { openOpt("readertool"); setTimeout(() => $("#wreaders")?.scrollIntoView({ behavior: "smooth", block: "start" }), 200); }
  if (go === "orders") { showView("catalog"); drawInsights(); openListDlg("orders"); }
  if (go === "dry") { dryOpen = true; drawInsights(); $("#drynote").scrollIntoView({ behavior: "smooth", block: "center" }); }
  if (go === "shop") { showView("catalog"); drawInsights(); openListDlg("shopping"); }
});
function drawReturns() {
  const list = allSpools().filter((sp) => sp.needs_return);
  const el = $("#returns"); el.hidden = !list.length;
  el.innerHTML = `<b>${T("returnsTitle", list.length)}</b> ` + list.map((sp) =>
    `<span class="chip" data-spool="${sp.id}">${sw(sp)}${title(sp)} → <b>${usedUp(sp) ? esc(L("empty?")) : esc(sp.slot_id ?? "–")}</b></span>`).join("");
}
// #85: taken out of the AMS and the AMS last reported 0 % -> most likely used up, not to be put back
function usedUp(sp) { return sp.status === "in_use" && sp.remain_pct === 0; }
function matTag(line) {
  return line ? `<span class="mat">${esc(line)}</span>` : "";
}
// beta.2: on a computer (mouse) spools can be sorted by dragging, but only after "Sort" is switched on. Moves (free slot)
// and swaps (taken slot) are only planned and shown; nothing changes until "Apply" (#23: too easy to move by accident)
const DRAG = matchMedia("(hover: hover) and (pointer: fine)");
const SORT = { on: false, ops: [], start: new Map() };
let dragId = null;
function sortApplyOp(op) {   // planned change on the local copy of the slots (also replayed after every refresh)
  const sl = overview.slots, from = sl.find((x) => x.spools.some((s) => s.id === op.id)), to = sl.find((x) => x.id === op.slot);
  if (!from || !to || from === to) return;
  const sp = from.spools.find((s) => s.id === op.id);
  const a = from.lock, b = to.lock, own = (k, x) => k?.product && k.product.id === x?.product_id;
  if (from.kind === "cabinet" && to.kind === "cabinet") {     // a lock for its color goes along (server: _carry_locks)
    const ot = op.kind === "swap" ? to.spools.find((s) => s.id === op.other) : null, ga = own(a, sp) && (!b || own(b, ot)), gb = own(b, ot) && (!a || own(a, sp));
    if (ga || gb) { to.lock = ga ? a : undefined; from.lock = gb ? b : undefined; }
  }
  if (op.kind === "swap") {
    const ot = to.spools.find((s) => s.id === op.other); if (!ot) return;
    from.spools = from.spools.map((s) => (s === sp ? ot : s)); to.spools = to.spools.map((s) => (s === ot ? sp : s));
    ot.slot_id = from.id;
  } else {
    from.spools = from.spools.filter((s) => s !== sp); to.spools = [...to.spools, sp];
  }
  sp.slot_id = to.id;
}
const sortReplay = () => { if (SORT.target) tidyApplyLocal(SORT.target); SORT.ops.forEach(sortApplyOp); };
// the order PixxelSpool suggests (spool id -> slot) shown on the local copy of the slots, like planned drags
function tidyApplyLocal(target) {
  const where = new Map(overview.slots.flatMap((sl) => sl.spools.map((sp) => [sp.id, [sl, sp]])));
  const moving = [];
  for (const [id, to] of Object.entries(target)) {
    const e = where.get(+id); if (!e || e[0].id === to) continue;
    e[0].spools = e[0].spools.filter((x) => x !== e[1]); moving.push([e[1], to]);
  }
  for (const [sp, to] of moving) { const t = overview.slots.find((x) => x.id === to); if (t) { t.spools = [...t.spools, sp]; sp.slot_id = to; } }
}
// #55: the count and the marks show the net result: a spool moved there and back again is no change
// "Before" only shows the storage as it is: the moves of the plan stay (counted from the last "After")
const sortMoved = () => SORT.before && SORT.movedAfter ? SORT.movedAfter : (SORT.movedAfter = overview.slots.flatMap((sl) => sl.spools.filter((s) => SORT.start.has(s.id) && SORT.start.get(s.id) !== sl.id)
  .map((s) => ({ id: s.id, slot: sl.id, from: SORT.start.get(s.id) }))));
function sortSummary() {        // "2 spools swapped, 1 spool moved"
  const m = sortMoved(), sw = m.filter((a) => m.some((b) => b.from === a.slot && b.slot === a.from)).length, mv = m.length - sw;
  return [sw ? Lp(sw, "{0} spool swapped", "{0} spools swapped") : "", mv ? Lp(mv, "{0} spool moved", "{0} spools moved") : ""].filter(Boolean).join(", ");
}
const sortTouched = () => new Set(sortMoved().flatMap((m) => [m.slot, m.from]));
const GEAR_SVG = '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/></svg></svg>';
// "Arrange" in the storage head: suggest a new order, or move spools by hand
function ordMenu(off) {
  const m = $("#ordmenu"); if (!m) return;
  m.hidden = off;
  if (!m.firstChild) m.innerHTML = `<button type="button" class="morebtn small" aria-haspopup="menu">${L("Arrange")} ▾</button><div class="menu" role="menu" hidden>
    <button type="button" id="tidymode" role="menuitem">${L("Reorder")}<small>${L("PixxelSpool suggests a new order for the storage")}</small></button>
    <button type="button" id="bulkmode" role="menuitem">${L("Store many spools")}<small>${L("Scan new spools, PixxelSpool finds their slots")}</small></button>
    <button type="button" id="sortmode" role="menuitem">${L("Move")}</button>
    <button type="button" id="lockview" role="menuitemcheckbox" aria-checked="false">${L("Highlight locked slots")}</button>
    <button type="button" id="unscanview" role="menuitemcheckbox" aria-checked="false" hidden></button></div>`;
}
// Arrange › Show locked slots: the locked ones stand out, all others fade (until switched off again)
function markLocks() {
  if (document.body.classList.contains("lockview") && tidyMode()) document.body.classList.remove("lockview");     // off while arranging: there the storage shows the new order
  const on = document.body.classList.contains("lockview");
  document.querySelectorAll("#cabs .slot[data-slot]").forEach((e) => e.classList.toggle("lk", on && !!slotById(e.dataset.slot)?.lock));
  const b = $("#lockview"); if (b) { b.setAttribute("aria-checked", on); b.classList.toggle("on", on); }
}
// one mode for arranging, the storage stays the work surface: 2 = preview, 3 = moving the spools, "move" = by hand
// 1 = scanning many spools (Store many spools)
const tidyMode = () => (batch.active && view === "storage" ? 1 : SORT.on ? (SORT.target ? 2 : "move") : TIDY && TIDY_OPEN ? 3 : 0);
let TIDY_OPEN = false, TIDY_LIST = false;
function tidySteps(cur) {
  // storing many spools: the same steps, the first is scanning (step 1 of "Reorder" is choosing the order)
  const bulk = (cur === 1 && tidyMode() === 1) || !!SORT.batch || !!TIDY?.batch;
  const st = bulk ? [[1, L("Scan")], [2, L("Preview")], [3, L("Put them away")]] : [[1, L("Arrangement")], [2, L("Preview")], [3, L("Move the spools")]];
  return `<ol class="tsteps" aria-label="${esc(L("Step {0} of {1}", cur, 3))}">${st.map(([k, t]) => {
    const inner = `<i>${k < cur ? "✓" : k}</i><span>${esc(t)}</span>`;
    return `<li class="${k === cur ? "on" : k < cur ? "done" : ""}"${k === cur ? ' aria-current="step"' : ""}>${k === 1 && cur === 2 && !bulk ? `<button type="button" data-thset title="${esc(L("Settings"))}">${inner}</button>` : inner}</li>`;
  }).join("")}</ol>`;
}
// a bar that is no longer needed fades out instead of vanishing at once (then: when it is gone)
// a bar in the page flow (not a floating one) also folds away / opens: the content below glides instead of jumping
const inFlow = (el) => !/fixed|absolute/.test(getComputedStyle(el).position);
function foldAnim(el, open) {
  const cs = getComputedStyle(el), h = el.offsetHeight, full = { height: h + "px", paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom, marginBottom: cs.marginBottom },
    none = { height: "0px", paddingTop: "0px", paddingBottom: "0px", marginBottom: "0px" };
  el.style.overflow = "hidden";
  const a = el.animate(open ? [none, full] : [full, none], { duration: 280, easing: "cubic-bezier(.2,.8,.3,1)", fill: open ? "none" : "forwards" });
  if (open) a.finished.then(() => (el.style.overflow = ""), () => {});
  return a;
}
function fadeHide(el, then) {
  if (el.hidden || el.classList.contains("fadeout")) return;
  el.classList.add("fadeout");
  el._fold?.cancel(); el._fold = !calmOn() && el.offsetHeight && inFlow(el) ? foldAnim(el, false) : null;
  clearTimeout(el._fade); el._fade = setTimeout(() => { el.hidden = true; el.classList.remove("fadeout"); el._fold?.cancel(); el._fold = null; el.style.overflow = ""; then?.(); }, 280);
}
function fadeShow(el) {
  const was = el.hidden || el.classList.contains("fadeout");
  clearTimeout(el._fade); el._fold?.cancel(); el._fold = null; el.style.overflow = "";
  el.classList.remove("fadeout"); el.hidden = false;
  // measured once the caller has filled it (same task, before the next frame)
  if (was && !calmOn()) queueMicrotask(() => { if (!el.hidden && el.offsetHeight && inFlow(el)) el._fold = foldAnim(el, true); });
}
// a bar that changes while it is shown: parts that stay are kept (a switch keeps its gliding knob), new parts fade in,
// and the bar grows or shrinks to its new size instead of jumping
function barSet(bar, html) {
  if (bar._html === html && bar.childElementCount) return;
  bar._html = html;
  const t = document.createElement("div"); t.innerHTML = html;
  const live = !calmOn() && !bar.hidden && !bar.classList.contains("fadeout") && bar.offsetHeight > 0;
  if (!live || !bar.childElementCount) { bar.replaceChildren(...t.childNodes); return; }
  const r0 = bar.getBoundingClientRect(), old = [...bar.children], labels = (g) => [...g.querySelectorAll(":scope > button")].map((b) => b.textContent).join("|");
  const fresh = [];
  const out = [...t.children].map((n, i) => {
    const o = old[i];
    if (o && o.outerHTML === n.outerHTML) return o;
    if (o && o.matches(".seg") && n.matches(".seg") && labels(o) === labels(n)) {     // the same switch: only the chosen button changes
      const ob = o.querySelectorAll(":scope > button"), nb = n.querySelectorAll(":scope > button");
      ob.forEach((b, j) => { if (b.className !== nb[j].className) b.className = nb[j].className; });
      return o;
    }
    fresh.push(n); return n;
  });
  bar.replaceChildren(...out);
  const r1 = bar.getBoundingClientRect();
  // in the flow above the storage the page follows instead of the bar growing slowly
  if (!keepPlace(bar, r1.height - r0.height) && (Math.abs(r1.height - r0.height) > 1 || Math.abs(r1.width - r0.width) > 1)) {
    bar.style.overflow = "hidden";
    bar.animate([{ height: r0.height + "px", width: r0.width + "px" }, { height: r1.height + "px", width: r1.width + "px" }], { duration: 300, easing: "cubic-bezier(.2,.8,.3,1)" })
      .finished.then(() => (bar.style.overflow = ""), () => {});
  }
  fresh.forEach((n) => n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: "ease" }));
}
// a bar in the flow above the storage (Select, Move: sticky) that changes its height pushes the spools down or pulls
// them up under the finger, the next tap hit another spool: the page scrolls by as much instead. True if it did.
function keepPlace(bar, d) {
  if (Math.abs(d) <= 1 || bar.hidden || getComputedStyle(bar).position !== "sticky") return false;
  window.scrollBy({ top: d, behavior: "instant" });
  return true;
}
// arranging (preview, moving the spools) hides the head and the boxes above the storage: the storage stays where it is
// on the screen, the page scrolls by what came or went above it, and what comes back fades in
function arrangeTo(on) {
  if (document.body.classList.contains("arranging") === on) return;
  const ref = $("#cabs"), y0 = view === "storage" && ref?.offsetHeight ? ref.getBoundingClientRect().top : null;
  document.body.classList.toggle("arranging", on);
  if (y0 != null) { const d = ref.getBoundingClientRect().top - y0; if (Math.abs(d) > 1) window.scrollBy({ top: d, behavior: "instant" }); }
  if (!on && !calmOn()) document.querySelectorAll("header, #tabbar, #today, #returns, #jobnote, #drynote, #ordmenu, #selmode")
    .forEach((e) => e.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 320, easing: "ease" }));
}
function drawModeBar() {
  const m = tidyMode();
  // moving spools by hand works like "Select": one bar above the storage, the page stays as it is; the preview and
  // moving the spools of tidying up are a work surface of their own (head bar, bar at the bottom)
  const surface = !!m && m !== "move";
  arrangeTo(surface); document.body.classList.toggle("moving", m === "move");
  let bar = $("#modebar");
  if (!bar) {
    bar = document.createElement("div"); bar.id = "modebar"; bar.className = "modebar"; document.body.append(bar);
    // a long button text in two lines makes the bar higher than the head it stands for: the page moves down by as much (--modeh in style.css)
    if (window.ResizeObserver) new ResizeObserver(() => document.documentElement.style.setProperty("--modeh", `${bar.offsetHeight}px`)).observe(bar);
  }
  const n = sortMoved().length;
  const btn = ([k, t, cls = ""]) => `<button type="button" class="${cls}" ${k}>${esc(t)}</button>`;
  if (!surface) fadeHide(bar, () => { bar.innerHTML = ""; bar._html = ""; });
  else { const bulk = !!SORT.batch; fadeShow(bar); barSet(bar, `<span class="ml">${btn(m === 3 ? ["data-tidyend", TIDY?.batch ? L("Stop putting away") : L("Stop tidying"), "link"] : m === 1 ? ["data-bcancel", L("Cancel"), "link"] : ["data-sortx", bulk ? L("Later") : L("Cancel"), "link"])}</span>
    <span class="mm">${m === "move" ? `<b>${esc(L("Move"))}</b>` : tidySteps(m)}</span>
    <span class="mr">${m === 1 ? (batch.items.length ? btn(["data-bnext", L("Next"), "primary"]) : "")
      : btn(m === 3 ? ["data-tidyclose", L("Later"), "link"]
      : m === 2 ? (n ? ["data-tidygo", bulk ? L("Put them away") : L("Move the spools"), "primary"] : bulk ? ["data-bdone", L("Done"), "link strong"] : ["data-sortx", L("Done"), "link strong"])
      : n ? ["data-sortok", L("Apply"), "primary"] : ["data-sortx", L("Done"), "link strong"])}</span>`); }
  // tidying up was left for later: a small pill brings you back
  let pill = $("#tidypill");
  if (!pill) { pill = document.createElement("button"); pill.type = "button"; pill.id = "tidypill"; pill.className = "tidypill"; pill.dataset.tidyopen = ""; document.body.append(pill); }
  if (!TIDY || TIDY_OPEN || SORT.on) fadeHide(pill, barRoom); else { fadeShow(pill); barRoom(); }
  if (TIDY && !TIDY_OPEN && !SORT.on) pill.innerHTML = `<span class="dot"></span><b>${esc(TIDY.batch ? L("Put them away") : L("Move the spools"))}</b><span>${esc(TIDY.mode === "empty" ? L("{0} of {1} put away", TIDY.placed.length, TIDY.fin.length) : L("{0} of {1} done", TIDY.done.length, TIDY.steps.length))}</span><span class="chev">›</span>`;
}
function drawSortBar() {
  document.body.classList.toggle("sorting", SORT.on);
  drawModeBar();
  const m = tidyMode();
  const bar = $("#sortbar"); if (!bar) return;
  document.body.classList.toggle("tidyprev", m === 2 && !SORT.before);
  if (!m) { fadeHide(bar, () => { bar.innerHTML = ""; bar._html = ""; bar.classList.remove("preview", "work"); }); return; }
  fadeShow(bar);
  // from the preview to moving the spools: the bar changes its look, its new content fades in
  if (bar.classList.contains("work") !== (m === 3 || m === 1)) bar._html = "";
  bar.classList.toggle("preview", m === 2); bar.classList.toggle("work", m === 3 || m === 1);
  if (m === 1) { barSet(bar, manyCard()); return; }
  if (m === 3) { barSet(bar, tidyCard()); return; }
  const n = sortMoved().length;
  const selSp = SORT.sel != null && overview.slots.flatMap((x) => x.spools).find((x) => x.id === SORT.sel);
  if (m === "move") {      // the same bar as "Select": what to do (or what changed) on the left, the buttons on the right
    barSet(bar, `<b>${n ? esc(sortSummary())
      : selSp ? `${esc(cname(selSp))} ${esc(L("selected: tap the slot where it should go."))}`
      : esc(DRAG.matches ? L("Drag a spool onto its new slot. A spool there swaps.") : L("Tap a spool, then the slot where it should go. A spool there swaps."))}</b>
      <span class="selacts">${n ? `<button type="button" data-sortx>${L("Discard")}</button><button type="button" class="on" data-sortok>${L("Apply")}</button>`
        : `<button type="button" class="on" data-sortx>${L("Done")}</button>`}</span>`);
    return;
  }
  // placed by you: only what the plan really follows (a slot that is not free, or "only into free slots" with an older spool, is not)
  const fixedN = Object.entries(SORT.pin || {}).filter(([k, v]) => SORT.target?.[k] === v).length + (SORT.hold || []).length, tightNames = (SORT.tight || []).join(", ");
  // storing many spools: how many new ones go to a slot, how many of the storage move along, how many more come from the
  // reserve, how many new ones stay in the reserve
  const bulk = SORT.batch, moving = new Set(sortMoved().map((x) => x.id)), newN = bulk ? bulk.ids.filter((id) => moving.has(id)).length : 0;
  const fromRes = bulk ? [...moving].filter((id) => !bulk.ids.includes(id) && slotById(SORT.start.get(id))?.kind !== "cabinet").length : 0;
  const along = bulk ? moving.size - newN - fromRes : 0, stay = bulk ? bulk.ids.length - newN : 0, gapsMode = bulk?.mode === "gaps";
  const notes = [
    selSp ? `<b>${esc(cname(selSp))}</b> ${esc(L("selected: tap the slot where it should go."))}` : "",
    !selSp && !SORT.before && fixedN ? esc(Lp(fixedN, "{0} spool placed by you.", "{0} spools placed by you.")) : "",
    SORT.tight?.length && !SORT.step1 ? esc((SORT.how?.by || "line") === "line" ? L("{0}: not enough levels for one line each, lines share levels there.", tightNames)
      : L("{0}: not enough levels for one block each, blocks share levels there.", tightNames)) : "",
    SORT.res && !SORT.step1 && !bulk ? esc(Lp(SORT.res, "{0} of them comes from the reserve.", "{0} of them come from the reserve.")) : "",
    bulk && stay ? esc(Lp(stay, "{0} new spool stays in the reserve.", "{0} new spools stay in the reserve.")) : "",
    // spools from the reserve the plan has no free slot for (the dialog offered to sort them in)
    !bulk && SORT.left && !SORT.before ? esc(Lp(SORT.left, "{0} spool stays in the reserve: there is no free slot for it.", "{0} spools stay in the reserve: there is no free slot for them.")) : "",
    !bulk && SORT.leftOrd && !SORT.before ? esc(Lp(SORT.leftOrd, "{0} ordered color finds no free slot yet.", "{0} ordered colors find no free slot yet.")) : "",
  ].filter(Boolean);
  const head = bulk ? (newN || along || fromRes ? [newN ? Lp(newN, "{0} new spool goes to its slot.", "{0} new spools go to their slots.") : "",
    along ? Lp(along, "{0} spool of the storage moves along.", "{0} spools of the storage move along.") : "",
    fromRes ? Lp(fromRes, "{0} more spool comes from the reserve.", "{0} more spools come from the reserve.") : ""].filter(Boolean).join(" ") : L("Everything is already in order."))
    : n ? Lp(n, "{0} spool moves.", "{0} spools move.") : L("Everything is already in order.");
  barSet(bar, `${bulk ? `<div class="bmode"><span class="seg on-always" role="group"><button type="button" data-bmode="gaps" class="${gapsMode ? "on" : ""}">${L("Only into free slots")}</button><button type="button" data-bmode="all" class="${gapsMode ? "" : "on"}">${L("Order anew")}</button></span>
      <span class="sub">${esc(gapsMode ? L("The storage stays as it is, the new spools have a frame.") : bulk.custom ? L("The whole storage in order, sorted the way you chose.") : L("The whole storage in order, sorted as it is now."))}</span></div>` : ""}
    ${notes.length ? `<div class="gnotes sub">${notes.join("<br>")}</div>` : ""}
    <span class="seg on-always tbab" role="group"><button type="button" data-thab="1" class="${SORT.before ? "on" : ""}">${L("Before")}</button><button type="button" data-thab="0" class="${SORT.before ? "" : "on"}">${L("After")}</button></span>
    <span class="grow"><b>${esc(head)}</b>
      <span class="sub">${esc(SORT.before ? L("This is how it looks now.") : L("Not quite right? Tap a spool, then the slot where it should go."))}</span></span>
    ${selSp ? tidySelBtn(selSp) : ""}
    ${gapsMode ? "" : `<button type="button" class="small iconbtn" data-thset title="${esc(L("Settings"))}" aria-label="${esc(L("Settings"))}">${GEAR_SVG}</button>`}`);
}
async function sortEnd(apply) {
  if (SORT.batch) { SORT.batch = null; manyForget(); toast(L("The new spools wait in the reserve. Arrange › Reorder puts them in their slots.")); }
  const ops = sortMoved().length ? SORT.ops : [], n = sortMoved().length, said = sortSummary(); SORT.on = false; SORT.ops = []; SORT.target = null;
  SORT.how = null; SORT.pin = {}; SORT.hold = []; SORT.sel = null; SORT.before = false; SORT.step1 = false;
  if (apply && ops.length) {
    // the grid already shows the new order: it stays as it is while the changes are saved one by one, else the
    // spools would be seen wandering step by step
    let failed = false; FROZEN = true; drawSortBar();
    document.querySelectorAll("#storage .slot.sorted, #storage .slot.picked").forEach((t) => t.classList.remove("sorted", "picked"));
    for (const [i, op] of ops.entries()) {
      try {     // a lock is lifted together with the move: when the move fails, it stays
        const un = op.unlock ? { unlock: op.unlock } : {};
        if (op.kind === "swap") await api(`api/spools/${op.id}/swapwith`, { method: "POST", body: { other: op.other, force: !!op.force, ...un } });
        else await api(`api/spools/${op.id}/move`, { method: "POST", body: { slot_id: op.slot, manual: true, force: !!op.force, ...un } });
      } catch (err) {
        toast(`${tr(err.message)} ${Lp(ops.length - i, "{0} change was not saved.", "{0} changes were not saved.")}`); failed = true; break;
      }
    }
    FROZEN = false;
    if (!failed && n) toast(said);
  }
  drawSortBar(); await refresh();
}
document.addEventListener("click", (e) => {
  if (e.target.closest("#lockview")) {
    const n = overview.slots.filter((x) => x.lock).length, on = !document.body.classList.contains("lockview");
    if (on && !n) { toast(L("No slot is locked.")); return; }
    if (on && UNSCAN) unscanOn(false);      // one highlight at a time
    document.body.classList.toggle("lockview", on); markLocks();
    if (on) toast(Lp(n, "{0} slot is locked", "{0} slots are locked"), { label: L("Hide"), run: () => { document.body.classList.remove("lockview"); markLocks(); } });
    return;
  }
  if (e.target.closest("#sortmode")) {
    if (SORT.on) { sortEnd(false); return; }
    if (TIDY) return tidyOpen();
    SORT.on = true; SORT.ops = []; SORT.start = new Map(overview.slots.flatMap((sl) => sl.spools.map((s) => [s.id, sl.id])));
    drawSortBar(); drawStorage(); return;
  }
  if (e.target.closest("[data-sortx]")) { if (SORT.batch) manyLater(); else sortEnd(false); }
  if (e.target.closest("[data-sortok]")) sortEnd(true);
  if (e.target.closest("[data-tidy], #tidymode")) { if (SORT.on && !SORT.target && sortMoved().length) return toast(L("Apply or discard your changes first."));
    if (TIDY) return tidyOpen(); tidyStart(); }
  if (e.target.closest("[data-tidygo]")) tidyGo();
  if (e.target.closest("[data-thset]")) tidyStart(SORT.cab || "");
  if (e.target.closest("[data-thhold]")) tidyHoldSel();
  if (e.target.closest("[data-thlock]")) tidyLockSel();
  // "Before" / "After": the storage crossfades from one to the other (drawStorage), the knob glides
  const ab = e.target.closest("[data-thab]"); if (ab && SORT.before !== (ab.dataset.thab === "1")) { SORT.before = ab.dataset.thab === "1"; SORT.sel = null; refresh().then(drawSortBar); }
});
document.addEventListener("change", (e) => {
  if (e.target.closest("[data-tidycab]")) SORT.cab = e.target.value;
  if (e.target.closest("[data-tidyres]")) { SORT.noRes = !e.target.checked; tidySuggest(SORT.cab || ""); }
});
// new spools were scanned into the reserve: put the whole storage in order with them, every spool is moved only once
async function sortIn() {
  panel = null; render(); if (view !== "storage") showView("storage");
  SORT.on = true; SORT.ops = []; SORT.noRes = false; SORT.cab = ""; SORT.how = null;
  SORT.start = new Map(overview.slots.flatMap((sl) => sl.spools.map((s) => [s.id, sl.id])));
  await tidySuggest("");
}

// ------------------------------------------------------------ tidy up: lines together, colors in order
// The suggestion comes from the server (fewest moves); it is shown on the grid first, then carried out step by step
// in "Reorganize". The steps stay fixed (also over a reload) so a spool parked for a moment finds its way back.
let TIDY = (() => { try { return JSON.parse(pref("tidy", "") || "null"); } catch (e) { return null; } })();
const tidySave = () => setPref("tidy", TIDY ? JSON.stringify(TIDY) : "");
// how to order (step 1 of tidying up): by line or by color, looks as blocks, a free slot after each block, each
// block from a new level, color strip or Bambu number. by/groups/gap are remembered, rows and hue start from the
// storage's settings every time.
let TIDY_HOW = (() => { try { return JSON.parse(pref("tidyHow", "") || "{}") || {}; } catch (e) { return {}; } })();
const tidyLooks = () => [["clear", L("Translucent")], ["silk", L("Silk")], ["sparkle", L("Galaxy & glitter")], ["metal", L("Metal")], ["multi", L("Multi-color")], ["glow", L("Glow")], ["wood", L("Wood & marble")]];
function lookOf(sp) {      // the same as _look in logic.py
  const own = sp.look_p || sp.look_l;      // other brands: set for the color or its line ("plain" = none)
  if (own === "plain") return "";
  if (own && tidyLooks().some((x) => x[0] === own)) return own;
  const line = sp.line || "", name = sp.name_en || sp.color_name || "", low = (line + " " + name).toLowerCase();
  if (/translucent|transparent|\bclear\b/.test(low)) return "clear";
  if ((sp.kind || "single") !== "single" || /multi-color|gradient|dynamic/.test(low)) return "multi";
  if (low.includes("silk")) return "silk";
  if (/sparkle|galaxy|glitter/.test(low)) return "sparkle";
  if (/metal/i.test(line)) return "metal";
  if (low.includes("glow")) return "glow";
  if (/wood|marble/.test(low)) return "wood";
  return "";
}
// the order of tidying up as on the server (logic._hue_key, _spool_key, _tidy_key): the pictures in "Suggest order" show it
const T_METAL = /\b(gold|golden|silver|bronze|copper|brass|titan|titanium|chrome|aluminium|aluminum|steel)\b/i, T_PALE = /\b(beige|ivory|bone|cream|elfenbein|knochen)/i, T_PINK = /(pink|rosa|rose|magenta|fuchsia|plum|pflaume)/i;
const pyRound = (x) => { const f = Math.floor(x), d = x - f; return d > 0.5 ? f + 1 : d < 0.5 ? f : f % 2 === 0 ? f : f + 1; };      // Python's round()
function tidyHue(hex, name = "") {
  const h = String(hex || "").replace(/^#/, "").slice(0, 6);
  if (!/^[0-9a-f]{6}$/i.test(h)) return [7, 0, 0];
  const n = parseInt(h, 16), r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, val = mx, sat = mx ? d / mx : 0, light = (mx + mn) / 2;
  const rc = (mx - r) / d, gc = (mx - g) / d, bc = (mx - b) / d, hh = d ? (mx === r ? bc - gc : mx === g ? 2 + rc - bc : 4 + gc - rc) / 6 : 0;   // as colorsys
  const deg = (hh - Math.floor(hh)) * 360;       // Python's % 1.0
  const m = name && name.match(T_METAL);
  if (m) { const i = ["gold", "silver", "bronze", "copper"].findIndex((x) => m[1].toLowerCase().startsWith(x.slice(0, 4))); return [6, i < 0 ? 4 : i, -light]; }
  if (name && T_PALE.test(name)) return [0, 0, -light];
  if (sat < 0.15 || (sat < 0.3 && val < 0.7 && !(deg >= 10 && deg <= 60))) {
    const warm = sat >= 0.04 && deg >= 15 && deg <= 70;
    if (sat < 0.15 && (val > 0.93 || (warm && val > 0.75))) return [0, 0, -light];
    return light < 0.3 ? [1, 0, light] : [2, 0, light];
  }
  if (deg >= 10 && deg <= 50 && (val < 0.72 || (sat < 0.35 && val < 0.9))) return [5, 0, -light];
  let pos = deg >= 335 ? deg - 360 : deg;
  if ((name && T_PINK.test(name)) || (deg >= 285 && pos > 0)) pos = 360 + (deg < 335 ? deg : deg - 335 + 300) / 10;
  return [3, pyRound(pos / 10), -light];
}
// the color family of a hue key, for the pictures: which families are shown first when there is no room for all
const tidyFam = (k) => k[0] === 0 ? "white" : k[0] === 1 ? "black" : k[0] === 2 ? "grey" : k[0] === 5 ? "brown" : k[0] === 6 ? "metal" : k[0] === 7 ? "other"
  : k[1] <= 1 ? "red" : k[1] <= 4 ? "orange" : k[1] <= 7 ? "yellow" : k[1] <= 16 ? "green" : k[1] <= 25 ? "blue" : k[1] <= 35 ? "purple" : "pink";
const FAM_FIRST = ["white", "red", "yellow", "green", "blue", "purple", "orange", "pink", "black", "grey", "brown", "metal", "other"];
const famName = (f) => ({ white: L("White"), black: L("Black"), grey: L("Grey"), brown: L("Brown"), metal: L("Metal"), other: L("Other"), red: L("Red"), orange: L("Orange"),
  yellow: L("Yellow"), green: L("Green"), blue: L("Blue"), purple: L("Purple"), pink: L("Pink") })[f] || "";
// a few colors of a sorted list for a picture: the runs of one family in their order, up to k runs (white and the
// rainbow first), d colors of each; so the picture shows the order over all colors, not only the first ones
// by Bambu number the families are Bambu Lab's: the third digit (1 white/grey/black, 2 red/pink, 3 orange ... 8 brown)
const BAMBU_FAM = { 1: "white", 2: "red", 3: "orange", 4: "yellow", 5: "green", 6: "blue", 7: "purple", 8: "brown" };
const famOfX = (x, hue) => !hue && x.bambu_no ? BAMBU_FAM[String(x.bambu_no)[2]] || "other" : tidyFam(tidyHue(x.hex, x.name_en || ""));
function famPick(xs, k, d, hue) {
  const runs = [];
  for (const x of xs) { const f = famOfX(x, hue), last = runs[runs.length - 1]; if (last && last.f === f) last.c.push(x); else runs.push({ f, c: [x] }); }
  const once = new Set(), first = runs.map((r, i) => [FAM_FIRST.indexOf(r.f), i, r.f]).filter((x) => !once.has(x[2]) && once.add(x[2]));    // one run of each family
  const keep = new Set(first.sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, k).map((x) => x[1]));
  const out = runs.map((r, i) => ({ f: r.f, i, c: r.c.slice(0, d) })).filter((r) => keep.has(r.i));
  return { runs: out, more: out.reduce((n, r) => n + r.c.length, 0) < xs.length };
}
const cmpKey = (a, b) => {
  if (!Array.isArray(a)) return a < b ? -1 : a > b ? 1 : 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) { const c = cmpKey(a[i], b[i]); if (c) return c; }
  return a.length - b.length;
};
const tidyMat = (line) => {     // db.material: the first word that is a material
  for (const w of String(line || "").split(/\s+/)) { const m = w.toUpperCase().match(/^(PLA|PETG|PET|TPU|TPE|ABS|ASA|HIPS|PAHT|PA\d*|PC|PPA|PPS|PVA|BVOH|SUPPORT|OTHER|SONSTIGES)(?![A-Z])/); if (m) return m[1]; }
  return "";
};
function tidyKeys(lineOrder) {
  const sortKey = (line, no) => { const i = lineOrder.indexOf(line), rank = i < 0 ? lineOrder.length : i; return [rank, i < 0 ? String(line || "").toLowerCase() : "", String(no || "~")]; };
  const mats = [...new Set(lineOrder.map(tidyMat))];
  return {
    line: (x, hue) => {      // _spool_key
      const k = sortKey(x.line, x.bambu_no), h = tidyHue(x.hex, x.name_en || "");
      return !hue && !x.bambu_no ? [...k, h, x.product_id || 0] : [k[0], k[1], ...(hue ? [h] : []), k[2], x.product_id || 0];
    },
    color: (x, hue, groups, mix = false) => {     // _tidy_key with by = "color" (mix: by = "mix", the materials mixed)
      const mat = tidyMat(x.line) || x.line, lk = lookOf(x), look = groups.has(lk) ? lk : "", h = tidyHue(x.hex, x.name_en || "");
      const col = hue ? h : x.bambu_no ? [0, String(x.bambu_no).slice(2), String(x.bambu_no)] : [1, h];
      return [mix ? [0, ""] : [mats.includes(mat) ? mats.indexOf(mat) : mats.length, mat], look ? tidyLooks().findIndex((t) => t[0] === look) + 1 : 0, col, sortKey(x.line, x.bambu_no), x.product_id || 0];
    },
  };
}
// width of a frame name in the tidy pictures (10.5 px, semibold)
let thCtx = null;
function thTextW(t) {
  if (!t) return 0;
  if (!thCtx) { thCtx = document.createElement("canvas").getContext("2d"); thCtx.font = `600 10.5px ${getComputedStyle(document.body).fontFamily}`; }
  return thCtx.measureText(t).width;
}
// example colors for the pictures when the storage holds none yet
const TIDY_DEMO = [["PLA Basic", 10100, "#FFFFFF", "Jade White"], ["PLA Basic", 10101, "#000000", "Black"], ["PLA Basic", 10103, "#8E9089", "Gray"], ["PLA Basic", 10200, "#C12E1F", "Red"],
  ["PLA Basic", 10201, "#F7E6DE", "Beige"], ["PLA Basic", 10300, "#FF6A13", "Orange"], ["PLA Basic", 10400, "#F4EE2A", "Yellow"], ["PLA Basic", 10501, "#00AE42", "Bambu Green"],
  ["PLA Basic", 10601, "#0A2989", "Blue"], ["PLA Basic", 10700, "#5E43B7", "Purple"], ["PLA Matte", 11100, "#FFFFFF", "Ivory White"], ["PLA Matte", 11101, "#000000", "Charcoal"],
  ["PLA Matte", 11200, "#DE4343", "Scarlet Red"], ["PLA Matte", 11500, "#61C680", "Grass Green"], ["PLA Matte", 11600, "#0078BF", "Marine Blue"], ["PLA Silk+", 13201, "#F7ADA6", "Rose Gold"],
  ["PLA Silk+", 13507, "#96DCB9", "Mint"], ["PLA Silk+", 13604, "#008BDA", "Blue"]].map(([line, no, hex, name], i) => ({ line, bambu_no: String(no), hex, name_en: name, color_name: name, product_id: -1 - i, kind: "single" }));
const tidyQuery = (cab, h, fresh = false) => `api/tidy?cab=${encodeURIComponent(cab || "")}${h.gaps ? "&gaps=1" : ""}${h.only?.length ? "&only=" + h.only.join(",") : ""}${h.keep ? "&keep=1" : ""}${h.res ? "&reserve=1" : ""}&by=${h.by || "line"}`
  + `&groups=${(h.groups || []).join(",")}&gap=${+h.gap || 0}&rows=${h.rows == null ? "" : h.rows ? 1 : 0}&hue=${h.hue == null ? "" : h.hue ? 1 : 0}`
  + `${h.orders ? "&orders=1" : ""}&pin=${encodeURIComponent(JSON.stringify(fresh ? {} : SORT.pin || {}))}&hold=${fresh ? "" : (SORT.hold || []).join(",")}`
  + `${!h.gaps && SORT.batch ? "&prefer=" + manyScanned().join(",") : ""}${h.asis ? "&asis=1" : ""}`;     // storing many spools: the scanned ones come in first
async function tidySuggest(cab, h = SORT.how) {
  try {
    if (!h) {       // without step 1 (new spools from the reserve): the remembered way, the storage's settings
      h = { by: TIDY_HOW.by || "color", groups: TIDY_HOW.groups || [], gap: +TIDY_HOW.gap || 0, rows: null, hue: null, keep: false, res: !SORT.noRes, orders: TIDY_HOW.orders !== false };
      SORT.pin = {}; SORT.hold = []; SORT.step1 = false;
    }
    const r = await api(tidyQuery(cab, h));
    SORT.how = h; SORT.ops = []; SORT.target = r.target; SORT.plan = r.steps; SORT.cab = cab; SORT.tight = r.tight || []; SORT.waiting = r.waiting || 0; SORT.res = r.reserve || 0; SORT.left = r.left || 0; SORT.leftOrd = r.left_orders || 0;
    SORT.ordered = r.ordered || {}; SORT.before = false;
    if (SORT.batch) manySave();
    await refresh(); drawSortBar();
  } catch (err) { toast(tr(err.message)); }
}
// step 1: how should the storage be ordered?
async function tidyStart(cab = SORT.cab || "") {
  const cabs = CABS().filter((c) => overview.slots.some((x) => x.kind === "cabinet" && x.cabinet === c.key && x.spools.length));
  const inCab = (k) => overview.slots.filter((x) => x.kind === "cabinet" && (!k || x.cabinet === k)).flatMap((x) => x.spools);
  let waiting = 0, onOrder = 0, waitHome = {}, lineOrder = [];
  try { const r0 = await api(tidyQuery(cab, { by: "line" })); waiting = r0.waiting || 0; onOrder = r0.on_order || 0; waitHome = r0.waiting_home || {}; lineOrder = r0.line_order || []; } catch (e) {}
  // one storage: only the spools from the reserve that go there (waiting_home: where each would go)
  const waitN = () => (st.cab ? Object.values(waitHome).filter((k) => k === st.cab).length : waiting);
  const rowsOf = (k) => (k ? cabs.filter((c) => c.key === k) : cabs).some((c) => c.line_rows);
  const base = SORT.batch && SORT.how && !SORT.how.gaps ? SORT.how : TIDY_HOW;     // storing many spools: the way shown in the preview
  const st = { cab, by: base.by || "color", groups: new Set(base.groups || []), gap: +TIDY_HOW.gap || 0, gapN: Math.max(1, +TIDY_HOW.gapN || +TIDY_HOW.gap || 1), tight: [], rows: rowsOf(cab),
    hue: base.hue != null ? !!base.hue : SET().color_order !== "number", keep: false, res: waiting > 0 && !SORT.noRes, orders: TIDY_HOW.orders !== false };
  const tgl = (k, on, label, sub = "", off = false, help = "", extra = "") => `<label class="tgl${off ? " off" : ""}"><input type="checkbox" role="switch" data-th="${k}"${on ? " checked" : ""}${off ? " disabled" : ""}><span class="tglui" aria-hidden="true"></span><span>${help ? withI(esc(label), ihelp(help)) : esc(label)}${sub ? `<br><span class="sub${sub.startsWith("!!") ? " warntxt" : ""}">${sub[0] === "!" ? `<span class="warnmark" aria-hidden="true">!</span>${esc(sub.replace(/^!!?/, ""))}` : esc(sub)}</span>` : ""}</span>${extra}</label>`;
  // small pictures of the two ways: framed groups with a name, the dots inside carry B / M (Basic, Matte)
  const grp = (name, cols) => `<span class="thgrp"><small>${esc(name) || "&nbsp;"}</small><span>${cols.map(([c, t]) => `<i style="background:${c}${t ? `;color:${textOn(c)}` : ""}">${t || ""}</i>`).join("")}</span></span>`;
  const dots = (...g) => `<span class="thdots" aria-hidden="true">${g.join("")}</span>`;
  const keys = tidyKeys(lineOrder), MORE = `<span class="thmore">…</span>`;
  // the two pictures show the order with the settings below: color order, blocks of their own, a free slot, a new level
  const pics = (spools) => {
    const seen = new Set(), items = [];
    for (const x of spools) { const k = x.product_id ?? `${x.line}|${x.hex}`; if (!seen.has(k)) { seen.add(k); items.push(x); } }
    if (!items.length) items.push(...TIDY_DEMO);
    const sorted = (f) => items.map((x) => [f(x), x]).sort((a, b) => cmpKey(a[0], b[0])).map((r) => r[1]);
    // line by line: the first three lines, each with its colors
    const lines = [];
    for (const x of sorted((x) => keys.line(x, st.hue))) {
      let l = lines.find((g) => g.name === x.line);
      if (!l) { if (lines.length === 3) continue; lines.push(l = { name: x.line, c: [] }); }
      l.c.push(x);
    }
    // the pictures as small storage levels of w slots, laid out as the storage does it: "new level" → a block starts on a
    // new level and the rest of the level stays empty, "free slot" → one after each block; a long block goes on below
    const levels = (blocks, w, max) => {
      const rows = [[]]; let col = 0, full = false;
      const put = (c) => { if (full) return; if (col === w) { if (rows.length === max) { full = true; return; } rows.push([]); col = 0; } rows[rows.length - 1].push(c); col++; };
      blocks.forEach((b, bi) => {
        if (st.rows && col) while (col < w) { rows[rows.length - 1].push({ rest: true }); col++; }
        b.cells.forEach((c, i) => {
          // a named frame (line, color family) does not start in the last slot or two of a level: there its name would
          // stand far from where it begins. It goes on below, the level ends shorter
          const g = c.g ?? c.fam, prev = b.cells[i - 1];
          if (col && (!prev || (prev.g ?? prev.fam) !== g)) {
            let n = 0; while (b.cells[i + n] && (b.cells[i + n].g ?? b.cells[i + n].fam) === g) n++;
            const need = Math.min(n, Math.max(2, Math.ceil((thTextW(c.fam) + 6) / 20)));
            if (w - col < need) { if (rows.length === max) full = true; else { rows.push([]); col = 0; } }
          }
          put({ ...c, b: bi });
        });
        if (b.more) put({ more: true }); for (let g = 0; g < st.gap; g++) put({ free: true });
      });
      if (st.rows && !full) while (col < w) { rows[rows.length - 1].push({ rest: true }); col++; }
      // the pieces of each level; a block split over two levels carries its name where it begins
      const pieces = rows.map((r) => {
        const out = []; let seg = null;
        for (const c of r) {
          if (c.rest || c.free || c.more) { seg = null; out.push(c); continue; }
          if (!seg || seg.b !== c.b || seg.g !== (c.g ?? c.fam)) out.push(seg = { b: c.b, g: c.g ?? c.fam, fam: c.fam, cells: [] });
          seg.cells.push(c);
        }
        return out;
      });
      const named = new Map();
      pieces.flat().filter((x) => x.cells).forEach((x) => { const k = `${x.b}|${x.g}`; if (!named.has(k)) named.set(k, x); });
      // a name wider than its colors widens the frame (no "Sch…"); the empty slots right after it make room for that
      return pieces.map((r) => { let skip = 0;
        return `<span class="throw">${r.map((x) => {
          if (x.rest && skip) { skip--; return ""; }
          if (!x.cells) return x.more ? MORE : `<i class="${x.free ? "thfree" : "threst"}"></i>`;
          const name = named.get(`${x.b}|${x.g}`) === x ? x.fam : "";
          skip = Math.max(0, Math.ceil((thTextW(name) - (x.cells.length * 20 - 3)) / 20));
          return grp(name, x.cells.map((c) => [c.hex || "#888888", c.t]));
        }).join("")}</span>`; }).join("");
    };
    const left = levels(lines.map((l) => { const p = famPick(l.c, 7, 1, st.hue); return { cells: p.runs.flatMap((r) => r.c.map((x) => ({ hex: x.hex, fam: l.name }))), more: p.more }; }), 10, 3);
    // by color: the first material (mix: all materials together), its plain colors in their families, then the looks
    // chosen as blocks of their own
    const colorPic = (mix) => {
      const byCol = sorted((x) => keys.color(x, st.hue, st.groups, mix)), mat0 = tidyMat(byCol[0].line) || byCol[0].line;
      const inMat = mix ? byCol : byCol.filter((x) => (tidyMat(x.line) || x.line) === mat0);
      const own = tidyLooks().filter(([k]) => st.groups.has(k)).map(([k, t]) => [t, inMat.filter((x) => lookOf(x) === k)]).filter((b) => b[1].length).slice(0, 2);
      let plain = inMat.filter((x) => !st.groups.has(lookOf(x)));
      if (mix) {   // all mixed: the colors of the three most common lines are example enough (a short legend)
        const n = new Map(); plain.forEach((x) => n.set(x.line, (n.get(x.line) || 0) + 1));
        const top = new Set([...n].sort((a, b) => b[1] - a[1]).slice(0, 3).map((x) => x[0]));
        plain = plain.filter((x) => top.has(x.line));
      }
      const manyMats = new Set(inMat.map((x) => tidyMat(x.line) || x.line)).size > 1;
      const letters = new Map(), letter = (line) => {        // B Basic, M Matte, S Silk+ ... one letter per line (several materials: "B PETG Basic")
        if (!letters.has(line)) {
          const w = String(line || "").split(/\s+/), at = w.findIndex((x) => tidyMat(x)), rest = (at >= 0 ? w.slice(at + 1) : w.slice(1)).join(" ") || w[0] || "?";
          const used = [...letters.values()].map((x) => x[0]);
          let t = rest[0].toUpperCase(); if (used.includes(t)) t = rest[0].toUpperCase() + (rest[1] || "").toLowerCase();
          letters.set(line, [t, manyMats ? line : rest]);
        }
        return letters.get(line)[0];
      };
      // the plain colors: two of each family (white and the rainbow first), each family framed with its name
      const pp = famPick(plain, own.length ? 6 : 9, 2, st.hue);
      const pic = levels([
        ...(plain.length ? [{ cells: pp.runs.flatMap((r) => r.c.map((x) => ({ hex: x.hex, t: letter(x.line), fam: famName(r.f), g: r.i }))), more: pp.more }] : []),
        ...own.map(([t, xs]) => ({ cells: xs.slice(0, 4).map((x) => ({ hex: x.hex, t: letter(x.line), fam: t })), more: xs.length > 4 }))], 8, 3);
      return `<span class="thpic">${dots(pic)}<span class="thleg" aria-hidden="true">${[...letters.values()].map(([t, n]) => `<i>${esc(t)}</i> ${esc(n)}`).join(" ")}</span></span>`;
    };
    return { left: `<span class="thpic">${dots(left)}</span>`, right: colorPic(false), mix: colorPic(true) };
  };
  const live = () => {
    // the lines and materials really in the chosen storage, in their order there, for the two cards
    const lines = new Map(), mats = [];
    for (const x of inCab(st.cab)) {
      if (!lines.has(x.line)) lines.set(x.line, []);
      const h = (x.hex || "").slice(0, 7); if (h && lines.get(x.line).length < 7 && !lines.get(x.line).includes(h)) lines.get(x.line).push(h);
      const m = matOf(x.line); if (m && !mats.includes(m)) mats.push(m);
    }
    // in the order they get after tidying up (as on the server): known lines first, others by name; materials likewise
    const rank = (l) => { const i = lineOrder.indexOf(l); return i < 0 ? `${String(lineOrder.length).padStart(4, "0")}${l.toLowerCase()}` : String(i).padStart(4, "0"); };
    const matList = [...new Set(lineOrder.map(matOf))], mrank = (m) => { const i = matList.indexOf(m); return i < 0 ? `${String(matList.length).padStart(4, "0")}${m}` : String(i).padStart(4, "0"); };
    const byRank = (f) => (a, b) => (f(a) < f(b) ? -1 : f(a) > f(b) ? 1 : 0);
    return { lines: [...lines].sort(byRank((x) => rank(x[0]))).slice(0, 3), mats: mats.sort(byRank(mrank)).slice(0, 3), all: [...lines.keys()].sort(byRank(rank)) };
  };
  // "first all PLA Basic, then all PLA Matte" (examples when the storage is still empty)
  const TH_EG_LINES = ["PLA Basic", "PLA Matte"], TH_EG_MATS = ["PLA", "PETG"];
  const firstThen = (xs) => xs.map((x, i) => i ? L("then all {0}", x) : L("first all {0}", x)).join(", ");
  const draw = () => {
    const lv = live();
    // the examples in the texts from the chosen storage: its materials (the ones it takes), the lines of its first material;
    // a storage with one material only: "all mixed" gives the same as "per material" there and is left out
    const exMat = (l) => tidyMat(l) || matOf(l), cabSel = st.cab ? CABS().find((c) => c.key === st.cab) : null;
    const takes = (cabSel?.mats || []).filter((m) => m !== "SUP" && m !== "OTHER");
    const here = [...new Set(lv.all.map(exMat))].filter((m) => !["OTHER", "SUP", "SUPPORT", "SONSTIGES"].includes(m));
    const single = !cabSel ? "" : cabSel.mats?.length === 1 ? cabSel.mats[0] : !cabSel.mats?.length && here.length === 1 ? here[0] : "";
    if (single && st.by === "mix") st.by = "color";
    const exMats = [...new Set([...here, ...takes])].slice(0, 3);
    for (const m of ["PLA", "PETG", "ABS"]) if (exMats.length < 2 && !exMats.includes(m)) exMats.push(m);
    const m0 = here[0] || single || "PLA", short = (l) => l.split(/\s+/).filter((w) => !tidyMat(w)).join(" ") || l;
    const lines0 = [...new Set(lv.all.filter((l) => exMat(l) === m0).map(short))].slice(0, 2);
    const tightNames = st.tight.join(", ");
    // the looks counted: what is in the storage, and what comes in from the reserve when that is switched on
    const spools = [...inCab(st.cab), ...(st.res ? allSpools().filter((x) => waitHome[x.id] && (!st.cab || waitHome[x.id] === st.cab)) : [])], looks = tidyLooks().map(([k, t]) => [k, t, spools.filter((x) => lookOf(x) === k).length]).filter((x) => x[2]);
    // blocks per storage (as the server forms them): with only one, "new level" and "free slot" change nothing
    const home = new Map(overview.slots.filter((x) => x.kind === "cabinet").flatMap((x) => x.spools.map((y) => [y.id, x.cabinet])));
    const blkOf = (x) => st.by === "line" ? x.line : `${st.by === "mix" ? "" : tidyMat(x.line) || x.line}|${st.groups.has(lookOf(x)) ? lookOf(x) : ""}`;
    const blks = {};
    for (const x of spools) (blks[home.get(x.id) || waitHome[x.id] || ""] ||= new Set()).add(blkOf(x));
    const oneBlk = spools.length > 0 && Object.values(blks).every((b) => b.size < 2);
    // locked slots (by you, not the storage option) stay as they are
    const nLocked = overview.slots.filter((x) => x.kind === "cabinet" && x.lock && !x.lock.auto && (!st.cab || x.cabinet === st.cab)).length;
    const pic = pics(spools);
    // "By Bambu number": spools of other brands have none (they go by color family, see the note under "Colors")
    const noNum = spools.filter((x) => !x.bambu_no).length;
    return `<div class="tidyset">${tidySteps(1)}
      <h4>${L("Order by")}</h4>
      <div class="thcards">
        <button type="button" class="thcard${st.by === "line" ? " on" : ""}" data-thby="line">${pic.left}
          <b>${L("Line by line")}</b><span class="sub">${esc(st.hue ? L("Each line stays on its own, one after the other: {0} … Within a line the colors stand as a rainbow.", firstThen(lv.lines.length ? lv.lines.map((x) => x[0]) : TH_EG_LINES))
            : L("Each line stays on its own, one after the other: {0} … Within a line the colors stand by Bambu number.", firstThen(lv.lines.length ? lv.lines.map((x) => x[0]) : TH_EG_LINES)))}</span></button>
        <button type="button" class="thcard${st.by === "color" ? " on" : ""}" data-thby="color">${pic.right}
          <b>${L("By color, per material")}</b><span class="sub">${esc(single
            ? (lines0.length > 1 ? L("Mixes the lines: {0} Red and {1} Red stand together. Only the color counts.", ...lines0) : L("Mixes the lines: the same colors of all lines stand together. Only the color counts."))
            : lines0.length > 1 ? L("Stays with the material but mixes the lines: {1} Red and {2} Red stand together. Materials are not mixed: {0} …", firstThen(lv.mats.length ? lv.mats : TH_EG_MATS), ...lines0)
            : L("Stays with the material but mixes the lines: Basic Red, Matte Red and Silk Red stand together. Materials are not mixed: {0} …", firstThen(lv.mats.length ? lv.mats : TH_EG_MATS)))}</span></button>
        ${single ? `<p class="thnote">${esc((cabSel.mats?.length === 1 ? L("{0} only takes {1}: “{2}” gives the same here as “{3}”.", cabName(st.cab), single, L("By color, all mixed"), L("By color, per material"))
          : L("Only {1} lies in {0}: “{2}” gives the same here as “{3}”.", cabName(st.cab), single, L("By color, all mixed"), L("By color, per material"))))}</p>`
        : `<button type="button" class="thcard wide${st.by === "mix" ? " on" : ""}" data-thby="mix">${pic.mix}
          <b>${L("By color, all mixed")}</b><span class="sub">${esc(exMats.length > 2 ? L("Mixes everything, lines and materials: {0} Red, {1} Red and {2} Red stand together. Only the color counts.", ...exMats)
            : L("Mixes everything, lines and materials: {0} Red and {1} Red stand together. Only the color counts.", ...exMats))}</span></button>`}
      </div>
      ${cabs.length > 1 ? `<h4>${L("Which storage?")}</h4><div class="seg on-always thcab" role="group">${[["", L("All storages")], ...cabs.map((c) => [c.key, cabName(c.key)])].map(([k, t]) =>
        `<button type="button" data-thcab="${esc(k)}" class="${st.cab === k ? "on" : ""}">${esc(t)}</button>`).join("")}</div>` : ""}
      ${(() => { const fxNames = (l) => l.map((c) => cabName(c.key)).join(" & "), fx = cabs.filter((c) => c.lock && (!st.cab || c.key === st.cab)); return fx.length   // "fixed slots": every spool there keeps its slot
        ? `<p class="sub">${esc(L("{0} has fixed slots: the spools there keep their slot, only free slots get filled.", fxNames(fx)))}</p>` : ""; })()}
      ${st.by !== "line" && looks.length ? `<h4>${withI(L("As a block of their own"), ihelp(st.by === "mix" ? L("Example with Translucent chosen: first all plain colors from white to purple, whatever the material, then all Translucent colors from white to purple. Not chosen: PLA Translucent Red stands with the reds, next to PLA Red and PETG Red. Choose the looks you look for as a group in the storage.")
        : L("Example with Translucent chosen: first all plain PLA colors from white to purple, then all PLA Translucent colors from white to purple. Not chosen: Translucent Red stands with the reds, next to Basic Red and Matte Red. Choose the looks you look for as a group in the storage.")))}</h4><p class="sub">${L("Chosen looks, e.g. Translucent, don't stand between the plain colors but together as a block of their own behind them, there too by color. Others stand with their color.")}</p>
        <div class="thlooks">${looks.map(([k, t, n]) => `<button type="button" class="chipbtn${st.groups.has(k) ? " on" : ""}" data-thlook="${k}" aria-pressed="${st.groups.has(k)}">${st.groups.has(k) ? "✓ " : ""}${esc(t)} <span class="sub">${n}</span></button>`).join("")}</div>` : ""}
      <h4>${L("Colors")}</h4><div class="seg on-always" role="group">
        <button type="button" data-thhue="1" class="${st.hue ? "on" : ""}">${L("By color family")} 🌈</button><button type="button" data-thhue="0" class="${st.hue ? "" : "on"}">${L("By Bambu number")}</button></div>
      ${!st.hue && noNum ? `<p class="sub">${esc(st.by === "line"
        ? Lp(noNum, "{0} spool without a Bambu number (other brand): in its line it stands by color family.", "{0} spools without a Bambu number (other brands): in their line they stand by color family.")
        : Lp(noNum, "{0} spool without a Bambu number (other brand): it stands behind the Bambu colors, there by color family.", "{0} spools without a Bambu number (other brands): they stand behind the Bambu colors, there by color family."))}</p>` : ""}
      <h4>${L("Room")}</h4>
      ${tgl("rows", st.rows, st.by !== "line" ? L("Each block starts on a new level") : L("Each line starts on a new level"),
        oneBlk ? (st.by === "line" ? L("Only one line here, nothing to separate.") : looks.length ? L("Only one block here. Choose a look above as a block of its own.") : L("Only one block here, nothing to separate."))
          : st.rows && st.tight.length ? "!!" + (st.by === "line" ? L("{0}: not enough levels for one line each, lines share levels there.", tightNames)
            : L("{0}: not enough levels for one block each, blocks share levels there.", tightNames))
          : st.rows !== rowsOf(st.cab) ? "!" + L("Differs from the storage's setting: only for this time.") : L("As set in the storage."), oneBlk,
        st.by !== "line" ? L("Each block starts at the left of a new level; the rest of the level before stays empty. Blocks are easier to find, but it needs more slots.")
          : L("Each line starts at the left of a new level; the rest of the level before stays empty. Lines are easier to find, but it needs more slots."))}
      ${waitN() ? tgl("res", st.res, Lp(waitN(), "Sort in {0} spool from the reserve", "Sort in {0} spools from the reserve"), L("Colors that have no place in the storage yet."), false,
        L("Spools from the reserve get a slot in the storage, in their place by color. Off: they stay in the reserve and only the storage is sorted.")) : ""}
      ${onOrder ? tgl("orders", st.orders, Lp(onOrder, "Keep a slot for {0} ordered color", "Keep slots for {0} ordered colors"), L("Colors on the way that have no place yet: their slot stays free."), false,
        L("Ordered colors get their slot kept free now, so they go straight in when they arrive. Off: the suggestion leaves them out.")) : ""}
      ${tgl("gap", st.gap > 0, st.by !== "line" ? L("Free slots after each block") : L("Free slots after each line"), L("Room for the next new color."), oneBlk,
        st.by !== "line" ? L("After each block, this many slots stay empty. New colors then fit in right there, without moving the spools behind it.")
          : L("After each line, this many slots stay empty. New colors of that line then fit in right there, without moving the spools behind it."),
        st.gap > 0 && !oneBlk ? `<span class="tglnum"><button type="button" class="small" data-thgap="-1" aria-label="${esc(L("Fewer"))}"${st.gap <= 1 ? " disabled" : ""}>−</button><b>${st.gap}</b><button type="button" class="small" data-thgap="1" aria-label="${esc(L("More"))}"${st.gap >= 5 ? " disabled" : ""}>+</button></span>` : "")}
      ${nLocked ? `<p class="sub">${withI(esc(Lp(nLocked, "{0} locked slot stays as it is.", "{0} locked slots stay as they are.")), ihelp(L("Should a spool keep its slot when tidying up? Lock its slot: tap the spool, then “…” › Lock slot. In the preview you can also select it and tap “Lock slot”.")))}</p>` : ""}
    </div>`;
  };
  const on = (e) => {
    const box = e.target.closest(".tidyset"); if (!box) return;
    const b = e.target.closest("[data-thcab],[data-thby],[data-thlook],[data-thhue],[data-thgap],[data-th]"); if (!b) return;
    if (b.dataset.thgap) { e.preventDefault(); st.gap = st.gapN = Math.max(1, Math.min(5, st.gap + +b.dataset.thgap)); }
    else if (b.dataset.thcab != null) { st.cab = b.dataset.thcab; if (!st.rowsSet) st.rows = rowsOf(st.cab); }
    else if (b.dataset.thby) st.by = b.dataset.thby;
    else if (b.dataset.thlook) st.groups.has(b.dataset.thlook) ? st.groups.delete(b.dataset.thlook) : st.groups.add(b.dataset.thlook);
    else if (b.dataset.thhue) st.hue = b.dataset.thhue === "1";
    else if (e.type === "change") { const k = b.dataset.th; st[k] = k === "gap" ? (b.checked ? st.gapN : 0) : b.checked; if (k === "rows") st.rowsSet = true; else if (k !== "res" && k !== "gap") return; }
    else return;
    box.outerHTML = draw(); checkTight();
  };
  // with "each line on a new level": does every storage have enough levels? (asks the server as for the preview)
  let tightReq = 0;
  const checkTight = async () => {
    const n = ++tightReq;
    let t = [];
    if (st.rows) try { t = (await api(tidyQuery(st.cab, { by: st.by, groups: [...st.groups], gap: st.gap, rows: true, hue: st.hue, res: st.res, orders: st.orders && onOrder > 0 }, true))).tight || []; } catch (e) { return; }
    if (n !== tightReq || t.join() === st.tight.join()) return;
    st.tight = t; const box = document.querySelector(".tidyset"); if (box) box.outerHTML = draw();
  };
  document.addEventListener("click", on); document.addEventListener("change", on);
  checkTight();
  const ok = await ask(draw(), { block: true, cls: "tidydlg", title: L("Suggest order"), ok: L("Show preview") });
  document.removeEventListener("click", on); document.removeEventListener("change", on);
  if (!ok) return false;
  TIDY_HOW = { by: st.by, groups: [...st.groups], gap: st.gap, gapN: st.gapN, orders: st.orders }; setPref("tidyHow", JSON.stringify(TIDY_HOW));
  SORT.noRes = !st.res; SORT.pin = {}; SORT.hold = []; SORT.sel = null; SORT.step1 = true;
  if (SORT.batch) SORT.batch.custom = true;     // storing many spools: no longer the order the storage has now
  if (!SORT.on) { SORT.on = true; SORT.start = new Map(overview.slots.flatMap((sl) => sl.spools.map((x) => [x.id, sl.id]))); }
  if (view !== "storage") showView("storage");
  await tidySuggest(st.cab, { by: st.by, groups: [...st.groups], gap: st.gap, rows: st.rowsSet ? st.rows : null, hue: st.hue, keep: false, res: st.res, orders: st.orders && onOrder > 0 });
  return true;
}
// step 2, the preview: tap a spool, then the slot where it should go (a spool there swaps); "Keep here" holds it
async function tidyPinTo(id, slot) {
  const here = overview.slots.find((x) => x.spools.some((s) => s.id === id)), to = overview.slots.find((x) => x.id === slot);
  if (!here || !to || here === to || to.kind !== "cabinet") return;
  const other = to.spools[0], o = slotOpt(CABS().find((c) => c.key === to.cabinet) || {}, to.row, to.pos) || {};
  const ho = here.kind === "cabinet" ? slotOpt(CABS().find((c) => c.key === here.cabinet) || {}, here.row, here.pos) || {} : {};
  if (here.lock || ho.dry || ho.mats?.length) { toast(L("{0} stays as it is: a dry box or a kept slot.", here.id)); SORT.sel = null; drawStorage(); drawSortBar(); return; }
  const cabTo = CABS().find((c) => c.key === to.cabinet) || {}, sp = here.spools.find((x) => x.id === id);
  if (SORT.cab && to.cabinet !== SORT.cab || (cabTo.mats?.length && sp && !cabTo.mats.includes(matOf(sp.line)))) {
    toast(L("{0} does not go there: this storage is not part of it or does not take this material.", cname(sp || {}))); SORT.sel = null; drawStorage(); drawSortBar(); return;
  }
  if (to.lock || o.dry || o.mats?.length || (other && (SORT.hold || []).includes(other.id))) {
    toast(L("{0} stays as it is: a dry box or a kept slot.", slot)); SORT.sel = null; drawStorage(); drawSortBar(); return;
  }
  // storing many spools, only into free slots: only a scanned spool moves, and only onto a free slot
  const scanned = SORT.batch?.mode === "gaps" ? manyScanned() : null;
  if (scanned && (!scanned.includes(id) || (other && !scanned.includes(other.id)))) {
    toast(!scanned.includes(id) ? L("Only into free slots: the spools of the storage stay where they are.") : L("{0} is taken. Only into free slots: choose a free slot.", slot));
    SORT.sel = null; drawStorage(); drawSortBar(); return;
  }
  SORT.pin = Object.fromEntries(Object.entries(SORT.pin || {}).filter(([k, v]) => v !== slot && v !== here.id && +k !== id && +k !== other?.id));
  SORT.pin[id] = slot;
  if (other) SORT.pin[other.id] = here.kind === "cabinet" ? here.id : SORT.start.get(other.id);
  SORT.hold = (SORT.hold || []).filter((x) => x !== id && x !== other?.id);
  SORT.sel = null; await tidySuggest(SORT.cab || "");
}
// the button for the spool selected in the preview: placed by you -> let it move again; on a storage slot -> lock that
// slot (a locked slot stays as it is, also next time); from the reserve -> leave it there this time
function tidySelBtn(sp) {
  const from = SORT.start?.get(sp.id), fromSl = from && slotById(from);
  if (SORT.pin?.[sp.id] || (SORT.hold || []).includes(sp.id)) return `<button class="small" data-thhold>${L("Let it move again")}</button>`;
  if (fromSl?.kind === "cabinet") return fromSl.lock ? "" : `<button class="small" data-thlock>${LOCK_ICO}${L("Lock slot")}</button>`;
  return `<button class="small" data-thhold>${L("Leave it in the reserve")}</button>`;
}
async function tidyLockSel() {
  const id = SORT.sel, from = id != null && SORT.start?.get(id); if (!from) return;
  try { await api("api/slots/lock", { method: "POST", body: { slots: [from], for: "color" } }); } catch (e) { return toast(tr(e.message)); }
  const sp = allSpools().find((x) => x.id === id);
  toast(L("{0} is now locked for {1}: the spool stays there.", from, sp ? `${sp.line} ${cname(sp)}` : ""));
  SORT.sel = null; await refresh(); await tidySuggest(SORT.cab || "");
}
async function tidyHoldSel() {
  const id = SORT.sel; if (id == null) return;
  const has = (SORT.hold || []).includes(id) || SORT.pin?.[id];
  SORT.hold = (SORT.hold || []).filter((x) => x !== id); if (SORT.pin) delete SORT.pin[id];
  if (!has) SORT.hold.push(id);
  SORT.sel = null; await tidySuggest(SORT.cab || "");
}
document.addEventListener("click", (e) => {
  if (!SORT.on || SORT.before) return;
  const t = e.target.closest(SORT.target ? "#storage .slot[data-slot], #storage .shelf .chip[data-spool]" : "#storage .slot[data-slot], #storage .shelf .chip[data-spool], #storage .shelf[data-slot]"); if (!t) return;
  const id = t.dataset.spool ? +t.dataset.spool : null;
  // preview: in the reserve only a spool you left there can be picked (to let it move again)
  if (SORT.target && t.classList.contains("chip") && !(SORT.hold || []).includes(id)) return;
  if (SORT.target && t.classList.contains("chip") && SORT.sel != null && SORT.sel !== id) return;
  if (!SORT.target && SORT.sel == null && id == null) return;
  e.stopPropagation(); e.preventDefault();
  if (SORT.sel != null && SORT.sel !== id) {
    const sel = SORT.sel; SORT.sel = null;
    if (SORT.target) tidyPinTo(sel, t.dataset.slot);
    else sortDropOn(t.classList.contains("chip") ? t.closest(".shelf[data-slot]") : t, sel);
    return;
  }
  SORT.sel = SORT.sel === id ? null : id; drawStorage(); drawSortBar();
}, true);
// the steps of the server's plan as the page keeps them
const tidySp = (s) => ({ id: s.id, line: s.line, color_name: s.color_name, name_en: s.name_en, name_de: s.name_de, hex: s.hex, colors: s.colors, swatch: s.swatch, kind: s.kind, bambu_no: s.bambu_no });
const tidyStepsOf = (plan) => (plan || []).map((st) => ({ id: st.spool.id, from: st.from, to: st.to, hold: !!st.hold, park: st.park || null, ams: !!st.ams, sp: tidySp(st.spool) }));
// done: the message, and for a run that took the spools back another one
function tidyFinished() {
  const back = TIDY?.undo, bulk = TIDY?.batch; TIDY = null; TIDY_OPEN = TIDY_LIST = false;
  if (bulk) { setTimeout(() => manyDone(bulk)); return; }      // after the caller has saved
  toast(back ? L("Everything is back where it was.") : L("Storage tidied up."));
}
async function tidyGo() {
  const steps = tidyStepsOf(SORT.plan);
  // how to work: in the filled storage (along the list, spools in each other's way held in the hand) or first take out
  // all spools that move and put them back one by one (on the reader PixxelSpool shows the slot); recommended when many move
  const ids = [...new Set(steps.map((s) => s.id))], bulk = SORT.batch;
  let mode = "live";
  // storing many spools and only new ones move (from the reserve): the pile is out already, scanning shows each slot
  if (bulk && ids.length && ids.every((id) => slotById(SORT.start.get(id))?.kind !== "cabinet")) mode = "empty";
  else if (ids.length && !overview.slots.some((x) => x.kind === "overflow")) mode = "live";      // no reserve to empty into
  else if (ids.length) {
    const all = overview.slots.filter((x) => x.kind === "cabinet" && (!SORT.cab || x.cabinet === SORT.cab)).reduce((n, x) => n + x.spools.length, 0);
    const many = ids.length > 30 || ids.length * 3 > all;
    const v = await ask(Lp(ids.length, "{0} spool moves.", "{0} spools move."), { title: L("How do you want to tidy up?"), cls: "stack", choices: [
      { label: L("In the filled storage"), value: "live", rec: !many,
        sub: L("You work through the list from the top. Spools that are in each other's way you hold in your hand for a moment. Good for few changes.") },
      { label: L("Empty first, then scan"), value: "empty", rec: many,
        sub: L("You take out all spools that move. Then you hold one after the other to the reader and PixxelSpool shows its slot. The order does not matter. Good for many changes.") }] });
    if (!v) return;
    mode = v;
  }
  TIDY = steps.length ? { steps, done: [] } : null;
  // where each spool was before (its first step starts there): to take them back if tidying up is stopped
  if (TIDY) { TIDY.orig = {}; for (const st of steps) if (!(st.id in TIDY.orig)) TIDY.orig[st.id] = st.from; }
  // spools put into their storage by hand: that stays so while they only move within it (Reorganize leaves them there)
  if (TIDY) { TIDY.man = {}; for (const id of ids) { const sp = allSpools().find((x) => x.id === id), sl = slotOf(id); if (sp?.manual_place && sl?.kind === "cabinet") TIDY.man[id] = sl.cabinet; } }
  if (TIDY && mode === "empty") {
    // per spool: its slot at the end (its last move), whether it comes out of the storage first (out), in the AMS (ams)
    const fin = ids.map((id) => {
      const mine = steps.filter((s) => s.id === id), last = [...mine].reverse().find((s) => !s.hold), ams = mine.some((s) => s.ams);
      return last && { id, to: last.to, sp: last.sp, ams, park: mine.find((s) => s.hold)?.park || null,
        out: !ams && overview.slots.find((x) => x.id === mine[0].from)?.kind === "cabinet" };
    }).filter(Boolean);
    Object.assign(TIDY, { mode: "empty", phase: "out", fin, placed: [] });
    // new spools that stay in the reserve are in the pile too: scanned, they show the reserve
    if (bulk) for (const id of bulk.ids) {
      const sl = slotOf(id), sp = allSpools().find((x) => x.id === id);
      if (sl && sp && !fin.some((x) => x.id === id)) fin.push({ id, to: sl.id, sp: tidySp(sp), ams: false, park: null, out: false });
    }
  }
  if (TIDY && bulk) TIDY.batch = { items: bulk.items, ids: bulk.ids, from: bulk.from };
  // spools in the AMS are out of the storage already: their first step ("take it out") is done by itself
  if (TIDY && TIDY.mode !== "empty") steps.forEach((st, i) => { if (st.ams && st.hold) { TIDY.done.push(i); TIDY.held = [...(TIDY.held || []), st.id]; } });
  tidySave();
  SORT.on = false; SORT.ops = []; SORT.target = null; SORT.how = null; SORT.pin = {}; SORT.hold = []; SORT.sel = null; SORT.batch = null; drawSortBar();
  if (bulk) manyForget();
  if (!TIDY && bulk) return manyDone(bulk);
  TIDY_OPEN = !!TIDY; TIDY_LIST = false; await refresh(); if (TIDY) { drawStorage(); drawSortBar(); tidyShow(); }
  if (TIDY?.mode === "empty" && !TIDY.fin.some((x) => x.out)) await tidyOut();      // nothing to take out (from the reserve, the AMS)
}
const slotOf = (id) => overview?.slots.find((sl) => sl.spools.some((x) => x.id === id));
// a move of tidying up: "put there by hand" kept when the spool stays in its storage (see TIDY.man)
const tidyMv = (id, slot) => { const sl = slotById(slot), c = TIDY?.man?.[id]; return { slot_id: slot, ...(c && sl?.kind === "cabinet" && sl.cabinet === c ? { manual: true } : {}) }; };
// the next open step of a spool, and whether it can be done now (spool where the step starts, target free)
function tidyStepOf(id) {
  if (!TIDY || TIDY.mode === "empty") return -1;
  return TIDY.steps.findIndex((st, i) => st.id === id && !TIDY.done.includes(i));
}
// a ring (each spool waits for the next one's slot): one spool comes out and is held in the hand ("hold" step);
// in the data it stays on its slot until a spool goes there, then it is parked in the reserve (st.park)
const tidyHeld = () => TIDY?.held || [];
function tidyReady(i) {
  const st = TIDY.steps[i]; if (!st || TIDY.done.includes(i) || tidyStepOf(st.id) !== i) return false;
  if (st.hold) return slotOf(st.id)?.id === st.from;
  const to = overview.slots.find((x) => x.id === st.to);
  const here = st.from === "hand" ? tidyHeld().includes(st.id) : slotOf(st.id)?.id === st.from;
  return here && (!to || to.kind !== "cabinet" || to.spools.every((x) => tidyHeld().includes(x.id)));
}
const tidyPlace = (x, st) => (x === "hand" ? (st?.ams ? L("in the AMS") : L("in the hand")) : x);
async function tidyDo(i) {
  const st = TIDY?.steps[i]; if (!st) return;
  if (st.hold) {
    TIDY.held = [...tidyHeld(), st.id]; TIDY.done.push(i); tidySave();
    if (TIDY.focus === st.id) TIDY.focus = null;
    toast(L("Hold it for a moment, it comes back shortly.")); drawStorage(); drawSortBar(); tidyShow(); return;
  }
  try {
    const to = overview.slots.find((x) => x.id === st.to), lift = [];
    for (const h of to?.kind === "cabinet" ? to.spools.filter((x) => tidyHeld().includes(x.id)) : []) {
      const park = TIDY.steps.find((x) => x.hold && x.id === h.id)?.park;     // in the data the held spool leaves its slot now
      if (park) await api(`api/spools/${h.id}/move`, { method: "POST", body: { slot_id: park } });
      else lift.push({ id: h.id, hold: true });       // no reserve or free slot: in the hand, without a slot in the data
    }
    if (lift.length) await api("api/spools/moves", { method: "POST", body: { moves: [...lift, { id: st.id, ...tidyMv(st.id, st.to) }] } });
    else await api(`api/spools/${st.id}/move`, { method: "POST", body: tidyMv(st.id, st.to) });
  } catch (err) { toast(tr(err.message)); return; }
  TIDY.held = tidyHeld().filter((x) => x !== st.id);
  TIDY.done.push(i); if (TIDY.focus === st.id) TIDY.focus = null;
  if (TIDY.done.length >= TIDY.steps.length) { tidyFinished(); if (panel?.kind === "spool") panel = null; }
  else toast(T("movedTo", st.to));
  tidySave(); await refresh(); if (TIDY_OPEN) tidyShow();
  if (panel?.kind === "spool" && panel.spool.id === st.id) { panel.spool = { ...panel.spool, slot_id: st.to }; render(); }
}
async function tidyEnd() {
  const emptied = TIDY?.mode === "empty" && TIDY.phase === "in", busy = TIDY && (TIDY.mode === "empty" ? emptied : TIDY.done.length < TIDY.steps.length);
  if (busy) {
    // not done yet: stop and keep what is done, or take the spools back to where they were (step by step, as before)
    const keep = emptied ? L("The spools already put away stay where they are, the others stay in the reserve.") : L("The spools already moved stay where they are, the rest stays as it is.");
    const undo = TIDY.orig && !TIDY.undo;
    const v = await ask("", { title: L("Stop tidying?"), cls: "stack", cancel: L("Go on"), choices: [
      ...(undo ? [{ label: L("Undo the changes"), value: "undo", sub: L("PixxelSpool shows you step by step where the spools moved so far go back.") }] : []),
      { label: L("Stop, keep as it is"), value: "stop", sub: keep }] });
    if (!v) return;
    if (v === "undo") return tidyBack();
    const hand = tidyHeld();
    for (const id of hand) {      // held without a slot in the data: back to where it was, else its new slot, else a free one
      const h = TIDY.steps.find((x) => x.hold && x.id === id);
      const parked = h?.park && slotOf(id)?.id === h.park;     // parked in the reserve: there, unless its slot is free
      if (!h || !(parked || (overview.loose || []).some((x) => x.id === id))) continue;
      const free = overview.slots.filter((x) => x.kind === "cabinet" && !x.spools.length).map((x) => x.id);
      const to = [...TIDY.steps].reverse().find((x) => x.id === id && !x.hold)?.to;
      let err = null;
      for (const slot of [...new Set([h.from, to, ...(parked ? [] : free)].filter((x) => x && free.includes(x)))]) {
        try { await api(`api/spools/${id}/move`, { method: "POST", body: { slot_id: slot } }); err = null; await refresh(); break; } catch (e) { err = e; }
      }
      if (err) toast(tr(err.message));
    }
    // the spools still in the hand: where they belong now
    const rows = hand.map((id) => { const sp = allSpools().find((x) => x.id === id), sl = slotOf(id);
      return sp && `<li>${sw(sp)}<span>${title(sp)}</span><span class="where2">${esc(sl ? tidyTo(sl.id) : "–")}</span></li>`; }).filter(Boolean);
    if (rows.length) await ask(`<p>${esc(Lp(rows.length, "Put the spool in your hand here:", "Put the spools in your hand here:"))}</p><ul class="batchlist">${rows.join("")}</ul>`,
      { title: Lp(rows.length, "Spool in your hand", "Spools in your hand"), block: true, cls: "stack", noCancel: true, ok: L("OK") });
  }
  TIDY = null; TIDY_OPEN = false; TIDY_LIST = false; tidySave(); drawStorage(); drawSortBar(); refresh();
}
// take the spools moved so far back to their old slots: a new run of steps, worked through like tidying up
async function tidyBack() {
  const orig = TIDY.orig;
  let r; try { r = await api("api/tidy/back", { method: "POST", body: { target: orig } }); } catch (err) { toast(tr(err.message)); return; }
  const steps = tidyStepsOf(r.steps);
  TIDY = steps.length ? { steps, done: [], undo: true, orig, man: TIDY.man } : null;
  if (TIDY) steps.forEach((st, i) => { if (st.ams && st.hold) { TIDY.done.push(i); TIDY.held = [...(TIDY.held || []), st.id]; } });
  TIDY_OPEN = !!TIDY; TIDY_LIST = false; tidySave(); await refresh(); drawStorage(); drawSortBar();
  if (TIDY) tidyShow(); else toast(L("Everything is back where it was."));
}
// step 3 in the storage: one step at a time in the card at the bottom, its spool and target marked in the grid
function tidyOpenSteps() { return TIDY ? TIDY.steps.map((st, i) => i).filter((i) => !TIDY.done.includes(i)) : []; }
function tidyCur() {
  const open = tidyOpenSteps(); if (!open.length) return -1;
  const f = TIDY.focus != null ? tidyStepOf(TIDY.focus) : -1; if (f >= 0) return f;
  if (TIDY.cur != null && open.includes(TIDY.cur)) return TIDY.cur;
  return open.find((i) => tidyReady(i)) ?? open[0];
}
function tidyNav(d) {
  const open = tidyOpenSteps(), k = open.indexOf(tidyCur()); if (!open.length) return;
  TIDY.cur = open[(k + d + open.length) % open.length]; TIDY.focus = null; tidySave(); drawStorage(); drawSortBar(); tidyShow();
}
function tidyOpen() { TIDY_OPEN = true; TIDY_LIST = false; panel = null; render(); if (view !== "storage") showView("storage"); drawStorage(); drawSortBar(); tidyShow(); }
function markTidy() {
  document.querySelectorAll("#storage .tfrom, #storage .tto, #storage .tout, #storage .tstay").forEach((t) => t.classList.remove("tfrom", "tto", "tout", "tstay"));
  if (tidyMode() !== 3) return;
  const at = (x) => x && x !== "hand" ? document.querySelector(`#storage .slot[data-slot="${CSS.escape(x)}"]`) : null;
  // spools that are where they belong already (they stay, or are done) are grey
  const left = TIDY.mode === "empty" ? new Set(TIDY.fin.filter((x) => !TIDY.placed.includes(x.id)).map((x) => x.id)) : null;
  document.querySelectorAll("#storage .slot[data-spool]").forEach((t) => { if (left ? !left.has(+t.dataset.spool) : tidyStepOf(+t.dataset.spool) < 0) t.classList.add("tstay"); });
  if (TIDY.mode === "empty") {
    if (TIDY.phase === "out") TIDY.fin.forEach((x) => x.out && at(slotOf(x.id)?.id)?.classList.add("tout"));
    else at(TIDY.fin.find((x) => x.id === TIDY.focus && left.has(x.id))?.to)?.classList.add("tto");
    return;
  }
  const st = TIDY.steps[tidyCur()]; if (!st) return;
  at(slotOf(st.id)?.id)?.classList.add("tfrom");
  if (!st.hold) at(st.to)?.classList.add("tto");
}
function tidyShow() {       // the spool to take, in view above the card
  const t = $("#storage .slot.tfrom") || $("#storage .slot.tto") || $("#storage .slot.tout"); if (!t) return;
  const r = t.getBoundingClientRect(), bottom = innerHeight - ($("#sortbar")?.offsetHeight || 0) - 30;
  const top = Math.max(parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--headh")) || 64, $("#modebar")?.offsetHeight || 0) + 10;   // the head bar may be in two lines
  // into the middle of the room above the card (the card with the list of places is tall)
  if (r.top < top || r.bottom > bottom) scrollBy({ top: r.top + r.height / 2 - (top + Math.max(top, bottom)) / 2, behavior: CALM.matches ? "auto" : "smooth" });
}
// a reserve by its name, a storage slot by its code
const tidyTo = (id) => { const sl = slotById(id); return sl && sl.kind !== "cabinet" ? T("shelf", sl.cabinet, sl.row) : id; };
// emptied first: take out the marked spools ("Emptied"), then put them back one by one; a scanned spool shows its slot
function tidyCardEmpty() {
  const f = TIDY.fin, left = f.filter((x) => !TIDY.placed.includes(x.id)), d = f.length - left.length;
  if (TIDY.phase === "out") {
    const n = f.filter((x) => x.out).length;
    return `<div class="tcard"><span class="tname"><b>${esc(Lp(n, "Take out {0} spool", "Take out {0} spools"))}</b><span class="sub">${esc(L("They are marked in the storage. The grey ones stay where they are."))}</span></span>
      <button class="primary" data-tidyout>${L("Emptied")}</button></div>`;
  }
  const cur = left.find((x) => x.id === TIDY.focus);
  const prog = `<div class="tnav"><span class="tprog"><span class="dbar"><i style="width:${Math.round(d / f.length * 100)}%"></i></span><span class="sub">${esc(L("{0} of {1} put away", d, f.length))}</span></span>`;
  const row = (x) => `<li data-tfocus="${x.id}" class="${x.id === TIDY.focus ? "cur" : ""}">${sw(x.sp)}<span>${title(x.sp)}<br><span class="sub">${esc(x.sp.bambu_no ?? "")}${x.out || TIDY.batch ? "" : " · " + esc(L("from the reserve"))}</span></span>
        <span class="path">→ ${esc(tidyTo(x.to))}</span><button class="primary small" data-tidyput="${x.id}" aria-label="${esc(L("Put away"))}"><span class="bl">${L("Put away")}</span><span class="bk" aria-hidden="true">✓</span></button></li>`;
  // storing many spools: the list of places right away, the reader only when it is not clear which spool is which
  // (a spool held to the reader or tapped: on top, large, with its slot)
  if (TIDY.batch) return `${cur ? `<div class="tcard">${sw(cur.sp)}<span class="tname"><b>${title(cur.sp)}</b><span class="sub">${esc(cur.sp.bambu_no ?? "")}</span></span>
      <span class="tpath"><span class="arr">→</span><b>${esc(tidyTo(cur.to))}</b></span><button class="primary" data-tidyput="${cur.id}">${L("Put away")}</button></div>`
    : `<div class="tcard"><span class="tname"><b>${esc(Lp(left.length, "{0} spool to put away", "{0} spools to put away"))}</b>
      <span class="sub">${esc(L("Or hold a spool to the reader, then PixxelSpool shows its slot."))}</span></span></div>`}
    ${left.length > (cur ? 1 : 0) ? `<div class="tlist bulkin"><ol class="reorg tidylist">${left.filter((x) => x !== cur).map(row).join("")}</ol></div>` : ""}
    ${prog}<button type="button" class="small" data-tidyall>${L("All done")}</button></div>`;
  const card = cur ? `<div class="tcard">${sw(cur.sp)}<span class="tname"><b>${title(cur.sp)}</b><span class="sub">${esc(cur.sp.bambu_no ?? "")}</span></span>
      <span class="tpath"><span class="arr">→</span><b>${esc(tidyTo(cur.to))}</b></span><button class="primary" data-tidyput="${cur.id}">${L("Put away")}</button></div>`
    : `<div class="tcard"><span class="tname"><span class="sub">${esc(L("Hold a spool to the reader or pick it in the list."))}</span></span></div>`;
  const list = TIDY_LIST ? `<div class="tlist"><p class="sub">${esc(L("Still out: tap one to see its slot."))}</p>
      <div class="actions"><button class="small" data-tidyall>${L("All done")}</button></div>
      <ol class="reorg tidylist">${left.map(row).join("")}</ol></div>` : "";
  return `${list}${card}
    ${prog}<button type="button" class="small${TIDY_LIST ? " on" : ""}" data-tlist aria-expanded="${TIDY_LIST}">${L("List")}</button></div>`;
}
// the marked spools are out: in the data they go to the reserve in one go; spools in the AMS get their new slot right away
async function tidyOut() {
  const f = TIDY.fin, moves = [...f.filter((x) => x.out).map((x) => ({ id: x.id, reserve: true })),
    ...f.filter((x) => x.ams && x.park && slotOf(x.id)?.kind === "cabinet").map((x) => ({ id: x.id, slot_id: x.park })),
    ...f.filter((x) => x.ams).map((x) => ({ id: x.id, ...tidyMv(x.id, x.to) }))];
  try { if (moves.length) await api("api/spools/moves", { method: "POST", body: { moves } }); } catch (err) { toast(tr(err.message)); return; }
  TIDY.phase = "in"; TIDY.placed = f.filter((x) => x.ams).map((x) => x.id); TIDY.focus = null;
  if (TIDY.placed.length >= f.length) { tidyFinished(); }
  tidySave(); await refresh(); drawStorage(); drawSortBar();
}
// one spool is in its slot (quiet: when the next one is scanned)
async function tidyPut(id, quiet = false) {
  const f = TIDY?.fin?.find((x) => x.id === id); if (!f || TIDY.placed.includes(id)) return;
  if (slotOf(id)?.id !== f.to) try { await api(`api/spools/${id}/move`, { method: "POST", body: tidyMv(id, f.to) }); } catch (err) { toast(tr(err.message)); return; }
  TIDY.placed.push(id); if (TIDY.focus === id) TIDY.focus = null;
  if (TIDY.placed.length >= TIDY.fin.length) { tidyFinished(); }
  else if (!quiet) toast(T("movedTo", f.to));
  tidySave();
}
// a spool on the reader: the one shown before is in its slot by now, this one shows where it goes
async function tidyScanEmpty(sp) {
  if (view !== "storage") showView("storage");
  if (TIDY.phase === "out") { toast(L("First take out the marked spools, then press “Emptied”.")); return; }
  if (!TIDY.fin.some((x) => x.id === sp.id && !TIDY.placed.includes(x.id))) { toast(L("{0} stays where it is.", cname(sp))); return; }
  if (TIDY.focus != null && TIDY.focus !== sp.id) await tidyPut(TIDY.focus, true);
  if (TIDY) { TIDY.focus = sp.id; tidySave(); }
  await refresh(); drawStorage(); drawSortBar(); tidyShow(); tidyRowShow();
}
const tidyRowShow = () => { const l = $("#sortbar .tlist.bulkin"); if (l) l.scrollTop = 0; };      // the list from the top again after a scan
document.addEventListener("click", async (e) => {
  if (!TIDY || TIDY.mode !== "empty") return;
  if (e.target.closest("[data-tidyout]")) { e.target.closest("button").disabled = true; tidyOut(); return; }
  const b = e.target.closest("[data-tidyput]");
  if (b) { b.disabled = true; await tidyPut(+b.dataset.tidyput); await refresh(); drawStorage(); drawSortBar(); return; }
  const li = e.target.closest("[data-tfocus]");
  if (li) { const top = $("#sortbar .tlist.bulkin")?.scrollTop; TIDY.focus = +li.dataset.tfocus; TIDY_LIST = false; tidySave(); drawStorage(); drawSortBar(); tidyShow();
    const l = $("#sortbar .tlist.bulkin"); if (l && top != null) l.scrollTop = top; }     // the list stays where it was
});
function tidyCard() {
  if (TIDY.mode === "empty") return tidyCardEmpty();
  const n = TIDY.steps.length, d = TIDY.done.length, open = tidyOpenSteps(), ci = tidyCur(), st = TIDY.steps[ci];
  const lost = open.length && !open.some((i) => tidyReady(i));
  const card = st ? `<div class="tcard">${sw(st.sp)}<span class="tname"><b>${title(st.sp)}</b><span class="sub">${esc(st.sp.bambu_no ?? "")}</span></span>
      <span class="tpath">${st.hold ? `<span class="sub">${esc(L("take it out and hold it for a moment"))}</span>`
        : `<span>${esc(tidyPlace(st.from, st))}</span><span class="arr">→</span><b>${esc(tidyPlace(st.to, st))}</b>`}</span>
      ${tidyReady(ci) ? `<button class="primary" data-tidystep="${ci}">${T("done")}</button>` : `<span class="sub twait">${esc(L("First the step before it in the list."))}</span>`}</div>` : "";
  const list = TIDY_LIST ? `<div class="tlist">
      <p class="sub">${esc(L("Take a spool out and hold it to the reader: PixxelSpool shows where it goes. Or work through the list from the top."))}</p>
      <div class="actions"><button class="small" data-tidyall>${L("All done")}</button><button class="small${lost ? " primary" : ""}" data-tidyredo>${L("Work out again")}</button></div>
      <ol class="reorg tidylist">${open.map((i) => { const x = TIDY.steps[i]; return `<li data-tpick="${i}" class="${tidyReady(i) ? "" : "wait"}${i === ci ? " cur" : ""}">
        ${sw(x.sp)}<span>${title(x.sp)}<br><span class="sub">${esc(x.sp.bambu_no ?? "")}${x.hold ? " · " + esc(L("take it out and hold it for a moment")) : ""}</span></span>
        <span class="path">${esc(tidyPlace(x.from, x))} → ${esc(tidyPlace(x.to, x))}</span>
        ${tidyReady(i) ? `<button class="primary small" data-tidystep="${i}">${T("done")}</button>` : ""}</li>`; }).join("")}</ol></div>` : "";
  return `${list}${lost ? `<div class="msg">${esc(L("Something was moved in between. Let PixxelSpool work out the rest again."))} <button class="small primary" data-tidyredo>${L("Work out again")}</button></div>` : ""}
    ${card}
    <div class="tnav"><button type="button" class="small iconbtn" data-tnav="-1" aria-label="${esc(L("Back"))}">‹</button>
      <span class="tprog"><span class="dbar"><i style="width:${Math.round(d / n * 100)}%"></i></span><span class="sub">${esc(L("{0} of {1} done", d, n))}</span></span>
      <button type="button" class="small iconbtn" data-tnav="1" aria-label="${esc(L("Next"))}">›</button>
      <button type="button" class="small${TIDY_LIST ? " on" : ""}" data-tlist aria-expanded="${TIDY_LIST}">${L("List")}</button></div>`;
}
// everything was put away in one go (a big clean-up: all spools out, then filled along the list): all steps at once
async function tidyAll() {
  if (TIDY.mode === "empty") {
    const left = TIDY.fin.filter((x) => !TIDY.placed.includes(x.id));
    if (TIDY.phase !== "in" || !left.length || !await ask(L("Have you put all spools where the list says? PixxelSpool then notes the new places."),
      { title: L("Everything done?"), ok: L("Yes, all done"), cancel: L("Not yet") })) return;
    const moves = left.filter((x) => slotOf(x.id)?.id !== x.to).map((x) => ({ id: x.id, ...tidyMv(x.id, x.to) })), bad = [];
    try { if (moves.length) await api("api/spools/moves", { method: "POST", body: { moves } }); }
    catch (err) {
      // one could not be noted (its slot taken meanwhile on another device, say): the others one by one, it stays in the reserve
      for (const m of moves) {
        try { await api(`api/spools/${m.id}/move`, { method: "POST", body: { slot_id: m.slot_id, manual: !!m.manual } }); } catch (e) { bad.push([left.find((x) => x.id === m.id), tr(e.message)]); }
      }
    }
    if (bad.length) await ask(`<p>${esc(Lp(bad.length, "This spool could not be noted on its slot, in the data it stays in the reserve:", "These spools could not be noted on their slots, in the data they stay in the reserve:"))}</p>
      <ul class="batchlist">${bad.map(([x, why]) => `<li>${sw(x.sp)}<span>${title(x.sp)}<br><span class="sub">${esc(why)}</span></span></li>`).join("")}</ul>
      <p class="sub">${esc(Lp(bad.length, "Put it into the reserve, or move it to a free slot afterwards.", "Put them into the reserve, or move them to a free slot afterwards."))}</p>`, { block: true, noCancel: true, title: L("Not everything noted"), ok: L("OK") });
    tidyFinished();
    tidySave(); await refresh(); return;
  }
  const open = TIDY.steps.map((st, i) => [st, i]).filter(([, i]) => !TIDY.done.includes(i));
  if (!open.length || !await ask(L("Have you put all spools where the list says? PixxelSpool then notes the new places."),
    { title: L("Everything done?"), ok: L("Yes, all done"), cancel: L("Not yet") })) return;
  // all moves in one request, in the order of the list (the server makes all or none)
  const moves = [];
  for (const id of new Set(tidyHeld())) {        // held in the hand, in the data still on its old slot
    const h = TIDY.steps.find((x) => x.hold && x.id === id); if (h && slotOf(id)?.id === h.from) moves.push(h.park ? { id, slot_id: h.park } : { id, hold: true });
  }
  for (const [st] of open) { if (!st.hold) moves.push({ id: st.id, ...tidyMv(st.id, st.to) }); else moves.push(st.park ? { id: st.id, slot_id: st.park } : { id: st.id, hold: true }); }
  try {
    const r = moves.length ? await api("api/spools/moves", { method: "POST", body: { moves } }) : null;
    tidyFinished();
    if (r?.skipped) toast(Lp(r.skipped, "{0} spool was used up or removed meanwhile, it stays out.", "{0} spools were used up or removed meanwhile, they stay out."));
  } catch (err) { toast(tr(err.message)); }
  tidySave(); await refresh();
}
document.addEventListener("click", (e) => { if (e.target.closest("[data-tidyall]") && TIDY) tidyAll(); });
document.addEventListener("dragstart", (e) => {
  // #137: spools in the reserve can be dragged onto a storage slot too
  const el = e.target.closest?.(".slot[data-spool][draggable], .shelf .chip[data-spool][draggable]"); if (!el || !SORT.on || SORT.target) return;
  dragId = +el.dataset.spool; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(dragId));
  el.classList.add("dragging"); document.body.classList.add("dnd");
});
document.addEventListener("dragend", () => { dragId = null; document.body.classList.remove("dnd");
  document.querySelectorAll(".dragging, .dropok").forEach((x) => x.classList.remove("dragging", "dropok")); });
document.addEventListener("dragover", (e) => {
  if (dragId == null) return;
  const t = e.target.closest?.(".slot[data-slot], .shelf[data-slot]"); document.querySelectorAll(".dropok").forEach((x) => x !== t && x.classList.remove("dropok"));
  if (!t || +t.dataset.spool === dragId) return;
  if (t.classList.contains("shelf") && overview.slots.find((x) => x.id === t.dataset.slot)?.spools.some((s) => s.id === dragId)) return;
  e.preventDefault(); e.dataTransfer.dropEffect = "move"; t.classList.add("dropok");
});
document.addEventListener("drop", (e) => {
  const t = e.target.closest?.(".slot[data-slot], .shelf[data-slot]"); if (dragId == null || !t || !SORT.on) return;
  e.preventDefault(); sortDropOn(t, dragId);
});
// touch screens: hold a spool for a moment, then drag it onto its new slot (tapping spool, then slot works as well)
{
  let tid = null, timer = null, x0 = 0, y0 = 0, ghost = null, src = null, eatClick = 0;
  const target = (x, y) => document.elementFromPoint(x, y)?.closest?.(".slot[data-slot], .shelf[data-slot]");
  const stop = () => { clearTimeout(timer); timer = null; ghost?.remove(); ghost = null; src?.classList.remove("dragging"); src = null; tid = null;
    document.body.classList.remove("dnd"); document.querySelectorAll(".dropok").forEach((x) => x.classList.remove("dropok")); };
  document.addEventListener("touchstart", (e) => {
    if (DRAG.matches || !SORT.on || SORT.target || SORT.before || e.touches.length !== 1) return;
    const el = e.target.closest?.(".slot[data-spool], .shelf .chip[data-spool]"); if (!el) return;
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; src = el; tid = +el.dataset.spool;
    timer = setTimeout(() => {     // held long enough: the spool lifts off and follows the finger
      timer = null; const r = el.getBoundingClientRect();
      ghost = el.cloneNode(true); ghost.classList.add("tghost"); ghost.removeAttribute("data-slot"); ghost.removeAttribute("data-spool");
      Object.assign(ghost.style, { width: r.width + "px", height: r.height + "px", left: x0 - r.width / 2 + "px", top: y0 - r.height / 2 + "px" });
      el.parentElement.append(ghost); el.classList.add("dragging");      // in its grid, so the tile looks the same document.body.classList.add("dnd"); navigator.vibrate?.(10);
    }, 350);
  }, { passive: true });
  document.addEventListener("touchmove", (e) => {
    if (tid == null) return;
    const t0 = e.touches[0];
    if (!ghost) { if (Math.hypot(t0.clientX - x0, t0.clientY - y0) > 10) stop(); return; }     // moved early: it is a scroll
    e.preventDefault();
    ghost.style.left = t0.clientX - ghost.offsetWidth / 2 + "px"; ghost.style.top = t0.clientY - ghost.offsetHeight / 2 + "px";
    const t = target(t0.clientX, t0.clientY);
    document.querySelectorAll(".dropok").forEach((x) => x !== t && x.classList.remove("dropok"));
    if (t && +t.dataset.spool !== tid) t.classList.add("dropok");
  }, { passive: false });
  document.addEventListener("touchend", (e) => {
    if (tid == null) return;
    if (!ghost) { stop(); return; }           // a short tap: the tap flow (select, then slot) takes it
    const t1 = e.changedTouches[0], t = target(t1.clientX, t1.clientY), id = tid;
    stop(); eatClick = Date.now();
    if (t && +t.dataset.spool !== id) sortDropOn(t, id);
  });
  document.addEventListener("touchcancel", () => tid != null && stop());
  // the click that follows a drag must not also select the spool
  document.addEventListener("click", (e) => { if (Date.now() - eatClick < 500) { e.stopPropagation(); e.preventDefault(); eatClick = 0; } }, true);
}
// "Move": a spool dragged (mouse) or tapped and then its new slot tapped (touch) goes there; a spool there swaps
async function sortDropOn(t, id) {
  const other = t.dataset.spool ? +t.dataset.spool : null, slot = t.dataset.slot;
  if (other === id) return;
  const fromSl = overview.slots.find((x) => x.spools.some((s) => s.id === id)), from = fromSl?.id;
  const ops = [{ kind: other ? "swap" : "move", id, other, slot, from }];
  // #128: only one spool per color in the storage: a second one from the reserve asks what to do instead of failing later
  const toSl = overview.slots.find((x) => x.id === slot), sp = fromSl?.spools.find((s) => s.id === id);
  const otherSp = other ? toSl?.spools.find((s) => s.id === other) : null;
  // between storages: a storage with one spool per color takes it only while no other spool of it lies in a storage
  // (the server refuses it at "Apply", see color_blocks) – said right away
  if (fromSl?.kind === "cabinet") {
    const dup = (x, to) => x && to?.kind === "cabinet" && !multiSlot(to)
      && overview.slots.find((y) => y.kind === "cabinet" && y.spools.some((s) => s.product_id === x.product_id && s.id !== id && s.id !== other));
    const hit = dup(sp, toSl) || dup(otherSp, fromSl);
    if (hit) { toast(tr(`This filament is already in the cabinet (${hit.id}). Further spools belong on the shelves.`)); return; }
  }
  // a spool on a slot locked for its color stays there; the way out is to unlock the slot (locked means locked)
  const un = [];       // locks to lift, only with "Apply"
  const kept = [[fromSl, sp], [toSl, otherSp]].filter(([sl, x]) => x && sl?.kind === "cabinet" && !sl.lock?.auto && sl.lock?.product?.id === x.product_id);
  if (kept.length) {
    const nm = ([, x]) => `${x.line} ${cname(x)}`, two = kept.length === 2;
    const v = await ask(two ? L("{0} and {1} are locked: for {2} and {3}. The spools stay where they are.", kept[0][0].id, kept[1][0].id, nm(kept[0]), nm(kept[1]))
        : L("{0} is locked for {1}. The spool stays where it is.", kept[0][0].id, nm(kept[0])),
      { title: L(two ? "Slots are locked" : "Slot is locked"), ok: L(two ? "Unlock both and swap" : "Unlock and move"), cls: "stack" });
    if (!v) return;
    kept.forEach(([sl]) => { un.push(sl.id); delete sl.lock; });
  }
  // swapped: the other spool lands on the slot this one leaves, which may be locked for something else
  if (otherSp && fromSl?.kind === "cabinet" && fromSl.lock && !kept.some(([sl]) => sl === fromSl) && !lockFits(fromSl.lock, otherSp)) {
    const f = await askLock(fromSl, otherSp, true); if (f === null) return;
    un.push(fromSl.id);
  }
  if (toSl?.lock && sp && !kept.some(([sl]) => sl === toSl)) {
    const f = await lockOk(slot, { ...sp, in_cabinet: fromSl.kind === "cabinet" }, other ? toSl.spools.find((s) => s.id === other) : null, un);
    if (f === null) return;
    ops[0].force = ops[0].force || f;
  }
  if (sp && toSl?.kind === "cabinet" && fromSl.kind !== "cabinet" && !multiSlot(toSl)) {
    const hs = overview.slots.filter((x) => x.kind === "cabinet").find((x) => x.spools.some((s) => s.product_id === sp.product_id && s.id !== id && s.id !== other));
    const holder = hs?.spools.find((s) => s.product_id === sp.product_id);
    if (holder) {
      const name = `${sp.line} ${cname(sp)}`;
      const v = await ask(L("A spool of {0} is already on {1}. Each color has one place in the storage, more spools go in the reserve.", name, hs.id), {
        title: L("Color already in the storage"), ok: L("Put it here, {0} goes to the reserve", hs.id),
        extra: hs.id === slot ? [] : [{ label: L("Swap with {0}", hs.id), value: "swap" }] });
      if (!v) return;
      ops.length = 0;
      if (v === "swap") ops.push({ kind: "swap", id, other: holder.id, slot: hs.id, from });
      else {
        ops.push({ kind: "move", id: holder.id, other: null, slot: from, from: hs.id });
        ops.push({ kind: other ? "swap" : "move", id, other, slot, from });
      }
    }
  }
  if (un.length) ops[0].unlock = un;
  ops.forEach((op) => { SORT.ops.push(op); sortApplyOp(op); });
  if (!sortMoved().length) SORT.ops = [];   // everything is back where it was
  drawStorage(); drawSortBar();
}
function slotHtml(sl) {
  const sp = sl.spools[0];
  const k = sl.lock, locked = k && !(k.auto && sp && lockFits(k, sp));      // a storage with fixed slots: the lock only shows on empty ones
  if (!sp && k) {
    const hex = k.product?.hex;
    return `<div class="slot free locked${SORT.on && sortTouched().has(sl.id) ? " sorted" : ""}" data-slot="${sl.id}" data-locked${hex ? ` style="--lk:${esc(hex.slice(0, 7))}"` : ""} role="button" tabindex="0"
      title="${esc(L("{0} is locked for {1}.", sl.id, lockName(k)))}">${lockIco(k)}<span class="id">${sl.id}</span><span class="nm">${esc(k.product ? cname(k.product) : k.line || "")}</span></div>`;
  }
  const ord = !sp && SORT.on && SORT.target && !SORT.before && SORT.ordered?.[sl.id];
  if (!sp && SORT.on && SORT.target && !SORT.before && SORT.ordered?.[sl.id]) return `<div class="slot free ordered" data-slot="${sl.id}"${ord?.hex ? ` style="--oc:${esc(ord.hex.slice(0, 7))}"` : ""} title="${esc(L("Kept free for a color on the way") + ": " + ord.line + " " + cname(ord))}"><span class="id">${sl.id}</span><span class="no">${esc(ord.bambu_no ?? "")}</span><span class="nm">${esc(cname(ord))} · ${esc(L("ordered"))}</span></div>`;
  if (!sp) return `<div class="slot free${SORT.on && sortTouched().has(sl.id) ? " sorted" : ""}" data-slot="${sl.id}"><span class="id">${sl.id}</span><span class="nm"></span></div>`;
  const cls = ["slot", SORT.on && sortTouched().has(sl.id) ? "sorted" : "", SORT.sel === sp.id ? "picked" : "",
    SORT.target && ((SORT.hold || []).includes(sp.id) || SORT.pin?.[sp.id]) ? "pinned" : "", sp.status === "in_use" ? "inuse" : "", sp.tray_uid ? "" : "unscanned",
locked ? "haslock" : "", contOf(sp) ? "hascont" : "", sp.ams_slot ? "ams" : "", sp.needs_return ? "toreturn" : "", sp.is_refill ? "refill" : ""].join(" ");
  const style = sp.hex ? `${swBg(sp)};color:${textOn(sp.hex)}` : "";
  // a spool on the external holder is marked "Ext." instead of "AMS"
  return `<div class="${cls}" style="${style}" data-slot="${sl.id}" data-spool="${sp.id}"${SORT.on && DRAG.matches ? ' draggable="true"' : ""}${sp.ams_slot ? ` data-ams="${/^AMS /.test(sp.ams_slot) ? "AMS" : esc(L("Ext."))}"` : ""}
    title="${title(sp)} (${esc(sp.bambu_no ?? "–")}) · ${STATUS[sp.status]}${sp.ams_slot ? " · " + esc(amsBadge(sp)) : ""}${sp.needs_return ? " · " + T("toReturn") : ""}${sp.is_refill ? " · " + L("Refill (no spool)") : ""}${k ? " · " + esc(L("locked for {0}", lockName(k))) : ""}${contOf(sp) ? " · " + esc(L("lies in {0}", contName(contOf(sp)))) : ""}">
    ${sp.is_refill ? `<span class="hatch"></span>` : ""}${locked ? lockIco(k) : ""}${contIco(contOf(sp))}<span class="id">${sl.id}</span><span class="no">${esc(sp.bambu_no ?? "")}</span>
    ${matTag(sp.line)}<span class="nm">${esc(cname(sp))}</span></div>`;
}
// collapsed cabinets (and the shelf with the spare spools), remembered per device
let cabClosed; try { cabClosed = new Set(JSON.parse(pref("cabClosed", "[]"))); } catch (e) { cabClosed = new Set(); }
const cabCount = (key) => overview.slots.filter((s) => s.kind === "cabinet" && s.cabinet === key).reduce((n, s) => n + s.spools.length, 0);
const foldBits = (key, n) => `<span class="foldn">${cabClosed.has(key) ? esc(Lp(n, "{0} spool", "{0} spools")) : ""}</span><span class="chev">›</span>`;
const NARROW_STORAGE = matchMedia("(max-width: 700px)");
const detailWide = () => /iPhone|iPod/.test(navigator.userAgent) || /Android.*Mobile/.test(navigator.userAgent);
NARROW_STORAGE.addEventListener?.("change", () => overview && drawStorage());
// #177: storage with a front and a back row per level: which rows the grid shows (remembered per storage and device)
const SLOT_BACK = 100;
const isBack = (slotId) => { const b = LET().back; return !!slotId && slotId.endsWith(b) && /\d/.test(slotId.at(-b.length - 1) || ""); };
const frontOf = (slotId) => isBack(slotId) ? slotId.slice(0, -LET().back.length) : null;
const depthView = (key) => pref("depth-" + key, "both");
const depthSeg = (c) => c.depth === 2 ? `<span class="seg on-always depthseg" data-depth="${esc(c.key)}">${[["front", L("Front row")], ["back", L("Back row")], ["both", L("Both rows")]].map(([v, t]) =>
  `<button data-dv="${v}" class="${depthView(c.key) === v ? "on" : ""}">${t}</button>`).join("")}</span>` : "";
document.addEventListener("click", (e) => {
  const b = e.target.closest(".depthseg [data-dv]"); if (!b) return;
  e.stopPropagation(); setPref("depth-" + b.closest(".depthseg").dataset.depth, b.dataset.dv); drawStorage();
}, true);
// the slot grid of one storage (also used for the preview in "Set up storage"); dv: which rows of a two-row storage
// #177: two rows per level: the back row above the front row (as seen from the front), or only one of them
function cabGrid(c, slots, dv, attrs = "") {
  const rows = Array.from({ length: +c.rows || 0 }, (_, k) => k + 1);
  const wide = c.per_row > 6, half = Math.ceil(c.per_row / 2);
  // option "beside": upper and lower part side by side, each with a heading; fitCabs stacks them again when too narrow
  const beside = c.lower_beside && c.lower_from > 1 && c.lower_from <= c.rows;
  const zone = (a, b, cls = "") => `<div class="zonesep${cls}">${esc(L(c.unit === "level" ? "Level" : c.unit === "box" ? "Box" : "Rod"))} ${rowLab(c, a)}${b > a ? "–" + rowLab(c, b) : ""}</div>`;
  const line = (r, back, low) => {
    // every position of the widest level: a removed slot or a shorter level leaves an empty space
    const by = new Map(slots.filter((s) => s.row === r && (s.pos > SLOT_BACK) === back).map((s) => [back ? s.pos - SLOT_BACK : s.pos, s]));
    const ss = Array.from({ length: c.per_row }, (_, k) => by.get(k + 1) || null);
    const so = (x) => slotOpt(c, r, x.pos);
    const lab = rowLab(c, r) + (back ? LET().back : c.depth === 2 && dv === "both" ? LET().front : "");
    const tip = `${L(c.unit === "level" ? "Level" : c.unit === "box" ? "Box" : "Rod")} ${rowLab(c, r)}${c.depth === 2 ? " · " + L(back ? "back" : "front") : ""}`;
    return `<div class="rowlabel${low ? " lower" : ""}${back ? " backlab" : c.depth === 2 && dv === "both" ? " frontlab" : ""}" title="${esc(tip)}">${lab}</div>` +
      ss.map((s, i) => (wide && i === half ? `<div class="rowlabel split"></div>` : "") + (!s ? `<div class="slotgap" aria-hidden="true"></div>` :
        slotHtml(s).replace('class="', `class="${low ? "lower " : ""}${back ? "back " : c.depth === 2 && dv === "both" ? "front " : ""}${so(s).dry ? "drybox " : ""}`)
          .replace('<span class="id">', so(s).dry ? `${DROP_ICO}<span class="id">` : '<span class="id">')
          .replace('<span class="nm"></span>', so(s).mats?.length ? `<span class="nm">${esc(so(s).mats.map(matName).join(", "))}</span>` : '<span class="nm"></span>'))).join("");
  };
  const rowsHtml = (rs) => rs.map((r) => {
    const low = c.lower_from && r >= c.lower_from;
    return (!beside && c.lower_from && r === c.lower_from && r > 1 ? zone(r, c.rows) : "") +
      (dv !== "front" ? line(r, true, low) : "") + (dv !== "back" ? line(r, false, low) : "");
  }).join("");
  const gridCls = `grid ${wide ? "cabwide" : "cabnarrow"}`, gridSt = `style="--cols:${c.per_row};--half:${half}"`;
  return beside
    ? `<div ${attrs} class="cabbeside" ${gridSt}>` +
      `<div class="${gridCls}" ${gridSt}>${zone(1, c.lower_from - 1, " uphead")}${rowsHtml(rows.filter((r) => r < c.lower_from))}</div>` +
      `<div class="${gridCls}" ${gridSt}>${zone(c.lower_from, c.rows)}${rowsHtml(rows.filter((r) => r >= c.lower_from))}</div></div>`
    : `<div ${attrs} class="${gridCls}" ${gridSt}>${rowsHtml(rows)}</div>`;
}
var FROZEN = false;     // var: drawStorage can run before this line
// a copy of how it looked lies over the redrawn element and fades out: a crossfade without view transitions (those
// snapshot the glass bars, which lost their blur and jumped back at the end)
function ghostFade(el) {
  if (calmOn() || view !== "storage" || !el.offsetHeight || el.nextElementSibling?.classList.contains("ghostfade")) return;
  const g = el.cloneNode(true);
  // it keeps the id for the styles; it comes after the real one, so lookups by id still find the real one
  g.classList.add("ghostfade"); g.setAttribute("aria-hidden", "true"); g.inert = true;
  Object.assign(g.style, { position: "absolute", left: el.offsetLeft + "px", top: el.offsetTop + "px", width: el.offsetWidth + "px", margin: 0, pointerEvents: "none" });
  el.after(g);
  requestAnimationFrame(() => g.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 420, easing: "ease" }).finished.then(() => g.remove(), () => g.remove()));
  setTimeout(() => g.remove(), 1200);     // a page in the background runs no animations: never leave the copy lying there
}
function drawStorage() {
  if (FROZEN) return;
  document.body.classList.toggle("cabdetail", cabMode === "detail");
  // wide screens have no compact/detail difference: there the switch is just cabinet view / list
  // phones in landscape (iPhone Duo unfolded) also get compact/detail: wide cabinets have small tiles there too
  const narrow = NARROW_STORAGE.matches || detailWide(), shown = !narrow && cabMode === "detail" ? "compact" : cabMode;
  document.body.classList.toggle("detailable", narrow && !NARROW_STORAGE.matches);
  // the phone option in Options › Darstellung always shows the real compact/detail choice, also on a wide screen
  const grid = cabMode === "list" ? pref("cabGrid", "compact") : cabMode;
  document.querySelectorAll("[data-mode]").forEach((b) => b.classList.toggle("on", b.dataset.mode === (b.closest("#viewtool") ? grid : shown)));
  document.querySelectorAll('[data-mode="compact"]').forEach((cb) => { if (!cb.closest("#viewtool")) cb.textContent = narrow ? T("viewCompact") : L("Grid"); });
  const asList = cabMode === "list" && !pick;          // choosing a slot needs the cabinet grid
  $("#spoollist").hidden = !asList;
  $("#cabmode").hidden = false; $("#selmode").hidden = false;
  ordMenu(asList || !CABS().length);   // every device: the order suggestion works without a mouse, dragging only with one
  $("#today").hidden = !$("#today .tchip");
  $("#cabs").hidden = asList;
  $("#ovhead").hidden = asList;
  const cabs = CABS();
  // phones: one "View" menu instead of the grid/list and front/back switches (they need a row of their own there)
  const viewMenu = (c) => `<span class="moremenu viewmenu"><button type="button" class="morebtn small" aria-haspopup="menu">${L("View")} ▾</button><div class="menu" role="menu" hidden>
    <div class="cabmode">${[["compact", narrow ? T("viewCompact") : L("Grid")], ...(c.per_row > 6 ? [["detail", T("viewDetail")]] : []), ["list", T("viewList")]].map(([m, t]) =>
      `<button data-mode="${m}" class="${shown === m ? "on" : ""}">${esc(t)}</button>`).join("")}</div>
    ${c.depth === 2 && shown !== "list" ? `<div class="depthseg" data-depth="${esc(c.key)}">${[["front", L("Front row")], ["back", L("Back row")], ["both", L("Both rows")]].map(([v, t]) =>
      `<button data-dv="${v}" class="${depthView(c.key) === v ? "on" : ""}">${t}</button>`).join("")}</div>` : ""}</div></span>`;
  $("#depth0")?.remove(); $("#view0")?.remove();
  if (asList) {
    $("#overflow").hidden = true;
    // phones: "View" next to "Select" in the list too, else there is no way back to the grid there
    if (cabs[0]) $("#selmode").insertAdjacentHTML("afterend", viewMenu(cabs[0]).replace('class="moremenu', 'id="view0" class="moremenu'));
    drawSpoolList();
    markPick(); markSel();
    return;
  }
  $("#cabtitle0").innerHTML = cabs[0] ? esc(cabTitle(cabs[0].key)) + climChip(cabs[0].key) + foldBits(cabs[0].key, cabCount(cabs[0].key)) : "";
  if (cabs[0] && !cabClosed.has(cabs[0].key) && cabs[0].depth === 2) $("#selmode").insertAdjacentHTML("beforebegin", depthSeg(cabs[0]).replace('class="seg', 'id="depth0" class="seg'));
  if (cabs[0] && !cabClosed.has(cabs[0].key)) $("#selmode").insertAdjacentHTML("afterend", viewMenu(cabs[0]).replace('class="moremenu', 'id="view0" class="moremenu'));
  $("#cabtitle0").className = "cabfold" + (cabs[0] && !cabClosed.has(cabs[0].key) ? " open" : "");
  if (cabs[0]) $("#cabtitle0").dataset.fold = cabs[0].key;
  // another stage of arranging (preview, before / after, moving, done): the old storage fades out over the new one
  const vkey = String(tidyMode()) + (SORT.before ? "b" : "");
  if ($("#cabs")._vkey != null && $("#cabs")._vkey !== vkey) ghostFade($("#cabs"));
  $("#cabs")._vkey = vkey;
  $("#cabs").innerHTML = cabs.map((c, ci) => {
    const slots = overview.slots.filter((s) => s.kind === "cabinet" && s.cabinet === c.key);
    const shut = cabClosed.has(c.key), wide = c.per_row > 6;
    // every cabinet gets the same view switch (it changes all cabinets at once)
    // grid/list switch only next to open cabinets
    return (ci ? `<div class="cabhead"><h2 class="cabfold${shut ? "" : " open"}" data-fold="${esc(c.key)}">${esc(cabTitle(c.key))}${climChip(c.key)}${foldBits(c.key, cabCount(c.key))}</h2><span class="cabtools">${shut ? "" : depthSeg(c) + `<button class="small selbtn">${L("Select")}</button>` + viewMenu(c) + $("#cabmode").outerHTML.replace(' id="cabmode"', "").replace(/ hidden(="")?/, "").replace(" nodetail", "").replace('cabmode"', wide ? 'cabmode"' : 'cabmode nodetail"')}</span></div>` : "") +
      cabGrid(c, slots, c.depth === 2 ? depthView(c.key) : "front", `id="cab-${esc(c.key)}" ${shut ? "hidden" : ""}`);
  }).join("");
  $("#overflow").innerHTML = overview.slots.filter((s) => s.kind === "overflow").map((sl) =>
    `<div class="shelf" data-slot="${sl.id}"><b><span>${T("shelf", sl.cabinet, sl.row)}</span><span class="sub">${T("spools", sl.spools.length)}</span></b>` +
    sl.spools.map((sp) => `<div class="chip${SORT.on && SORT.start.has(sp.id) && SORT.start.get(sp.id) !== sl.id ? " sorted" : ""}${SORT.sel === sp.id ? " picked" : ""}" data-spool="${sp.id}"${SORT.on && DRAG.matches ? ' draggable="true"' : ""}>${sw(sp)}${title(sp)}
      <span class="sub">${esc(sp.bambu_no ?? "")}${sp.is_refill ? " · " + T("refill") : ""}</span></div>`).join("") +
    `</div>`).join("");
  const ovN = overview.slots.filter((s) => s.kind === "overflow").reduce((n, s) => n + s.spools.length, 0);
  $("#overflow").hidden = cabClosed.has("overflow");
  $("#overflown").textContent = cabClosed.has("overflow") ? Lp(ovN, "{0} spool", "{0} spools") : "";
  document.querySelector('[data-fold="overflow"]').classList.toggle("open", !cabClosed.has("overflow"));
  // the switch above the first cabinet only while it is open; "Select" while any cabinet or the reserve is open
  $("#cabmode").hidden = !cabs[0] || cabClosed.has(cabs[0].key);
  // cabinets with up to 6 slots per row look the same in compact and detail: there the switch is just grid / list
  $("#cabmode").classList.toggle("nodetail", !!cabs[0] && cabs[0].per_row <= 6);
  document.querySelectorAll(".cabmode.nodetail").forEach((m) => {
    const b = m.querySelector('[data-mode="compact"]'); b.textContent = L("Grid"); b.classList.toggle("on", cabMode !== "list");
  });
  // "Select" next to every open cabinet and the open reserve, so nobody has to scroll up for it
  $("#selmode").hidden = !cabs[0] || cabClosed.has(cabs[0].key);
  $("#ovhead .selbtn").hidden = cabClosed.has("overflow");
  markPick(); markSel();
  if (panel?.kind === "spool") highlight(panel.spool.slot_id, false, panel.spool.id);
  fitCabs(); markBlocks(); markTidy(); markLocks(); markUnscanned();
}
// the preview of tidying up: where each block (a line, or a material with its look) starts and ends: every tile of a
// block gets a frame in the block's color (six colors taking turns), its name is in the tooltip.
// Storing many spools only into free slots orders nothing: there just the new spools get a frame.
function markBlocks() {
  const on = SORT.on && SORT.target && !SORT.before, gaps = on && SORT.batch?.mode === "gaps";
  document.querySelectorAll("#storage .slot.blk").forEach((t) => { t.classList.remove("blk"); t.removeAttribute("data-b"); });
  document.querySelectorAll("#overflow .chip.nw").forEach((t) => t.classList.remove("nw"));
  document.body.classList.toggle("newonly", !!gaps && SORT.sel == null);      // the rest fades; while placing a spool by hand all slots show
  if (!on) return;
  if (gaps) {
    const ids = new Set(SORT.batch.ids || []), bySlot = new Map(overview.slots.map((x) => [x.id, x]));
    document.querySelectorAll("#storage .slot[data-slot]").forEach((t) => {
      const sp = bySlot.get(t.dataset.slot)?.spools?.[0];
      if (sp && ids.has(sp.id)) { t.classList.add("blk"); t.dataset.b = "new"; }
    });
    document.querySelectorAll("#overflow .chip[data-spool]").forEach((t) => t.classList.toggle("nw", ids.has(+t.dataset.spool)));   // spares staying in the reserve
    return;
  }
  const looks = Object.fromEntries(tidyLooks()), byColor = SORT.how?.by === "color" || SORT.how?.by === "mix", mix = SORT.how?.by === "mix", groups = new Set(SORT.how?.groups || []);
  const keyOf = (sp) => {
    if (!byColor) return [sp.line, (sp.line || "").replace(/^(PLA|PETG|ABS|ASA|TPU)[\s-]+(?=\S)/, "") || sp.line];
    const mat = mix ? "" : (sp.line || "").split(/[\s-]/)[0], lk = lookOf(sp), g = groups.has(lk) ? lk : "";
    return [mat + "|" + g, g ? looks[g] : mat || L("Colors")];
  };
  const bySlot = new Map(overview.slots.map((x) => [x.id, x]));
  let cab = null, last = null, n = 0;
  document.querySelectorAll("#storage .slot[data-slot]").forEach((t) => {
    const sl = bySlot.get(t.dataset.slot); if (!sl || sl.kind !== "cabinet") return;
    if (sl.cabinet !== cab) { cab = sl.cabinet; last = null; n = 0; }
    const sp = sl.spools[0]; if (!sp) return;
    const [k, label] = keyOf(sp);
    if (k !== last) { n++; last = k; }
    t.classList.add("blk"); t.dataset.b = n % 6; t.title = label + " · " + t.title;
  });
}
// wide screens with little room for the cabinet (iPhone Duo unfolded in landscape, camera column beside it):
// when a slot gets too narrow for the detail text, that cabinet switches to the compact tiles (color and number)
function fitCabs() {
  // side by side only while every slot stays at least 84 px wide (the full-size slot is 104 px), else stacked as usual
  document.querySelectorAll("#cabs .cabbeside").forEach((b) => {
    const w = b.clientWidth; if (!w) return;
    const cols = +getComputedStyle(b).getPropertyValue("--cols") || 1;
    b.classList.toggle("stack", NARROW_STORAGE.matches || ((w - 28) / 2 - 28 - 5 * cols) / cols < 84);
  });
  if (NARROW_STORAGE.matches) document.querySelectorAll("#cabs .grid.tight").forEach((g) => g.classList.remove("tight"));
  else document.querySelectorAll("#cabs .grid").forEach((g) => {
    const w = g.clientWidth; if (!w) return;
    const cols = +getComputedStyle(g).getPropertyValue("--cols") || 1;
    g.classList.toggle("tight", (w - 28) / cols < 64);
  });
  // the tiles' height is calculated from the width of the grid (style.css): Safari does not update it by itself
  document.querySelectorAll("#cabs .grid").forEach((g) => { const w = g.clientWidth; if (w) g.style.setProperty("--gw", w + "px"); });
  fitNums();
}
// compact tiles on small phones (iPhone Duo folded): when a spool number no longer fits its tile,
// that cabinet shows the colors only instead of cut-off numbers
function fitNums() {
  const detail = document.body.classList.contains("cabdetail");
  document.querySelectorAll("#cabs .grid").forEach((g) => {
    g.classList.remove("nonum");
    if (detail || g.hidden) return;
    for (const n of g.querySelectorAll(".slot .no")) if (n.offsetWidth && n.scrollWidth > n.clientWidth + 1) { g.classList.add("nonum"); break; }
  });
}
if (window.ResizeObserver) new ResizeObserver(() => fitCabs()).observe($("#cabs"));
// ------------------------------------------------------------ list view: every spool in stock with its remaining filament
let listSort = pref("listSort", "name"), listDesc = pref("listDesc", "0") === "1";
const LIST_SORTS = [["name", "Name"], ["rest", "Remaining"], ["place", "Place"], ["date", "Date"], ["color", "Color"], ["opened", "Opened"], ["price", "Price"]];
// filters: materials (any of them) plus flags (all of them)
let listFilter = (() => { try { const f = JSON.parse(pref("listFilter", "{}")); return { mat: f.mat || [], flags: f.flags || [] }; } catch (e) { return { mat: [], flags: [] }; } })();
const LIST_FLAGS = [["opened", "Opened", (sp) => !!sp.opened_at], ["unopened", "Unopened", (sp) => !sp.opened_at], ["ams", "In AMS", (sp) => !!sp.ams_slot], ["refill", "Refills", (sp) => !!sp.is_refill]];
// date of a spool for the list: when it arrived, else when it was added to PixxelSpool
const spoolDay = (sp) => String(sp.received_at || sp.created_at || "").slice(0, 10);
const spoolMat = (sp) => String(sp.line || "").split(" ")[0] || "–";
const spoolPrice = (sp) => sp.price ?? sp.line_price ?? null;
// colour order: by hue around the colour wheel, greys/black/white after the colours (dark to light)
function hueKey(hex) {
  const m = String(hex || "").match(/^#?([0-9a-f]{6})/i); if (!m) return 9e9;
  const n = parseInt(m[1], 16), r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (d < 0.08) return 1000 + l;
  const h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return h * 60 + l / 10;
}
// remaining filament in percent; null when the spool was opened and nothing was weighed or reported yet
// a spool that was already used (opened, in the AMS or weighed) never shows 100 %, so it is told apart from a new one
const shownPct = (sp) => sp.remain_pct == null ? null
  : Math.round(sp.remain_pct) >= 100 && (sp.opened_at || sp.ams_slot || sp.measured_at) ? 99 : Math.max(0, Math.min(100, Math.round(sp.remain_pct)));
const spoolPct = (sp) => (sp.remain_pct != null ? shownPct(sp) : sp.opened_at || sp.ams_slot ? null : 100);
function drawSpoolList() {
  const all = allSpools().map((sp) => ({ sp, pct: spoolPct(sp), g: gramsLeft(sp),
    name: `${sp.line} ${cname(sp)}`, place: amsWhere(sp) || sp.slot_id || "–", day: spoolDay(sp), mat: spoolMat(sp), price: spoolPrice(sp) }));
  const mats = [...new Set(all.map((r) => r.mat))].sort((a, b) => a.localeCompare(b, LANG));
  listFilter.mat = listFilter.mat.filter((m) => mats.includes(m));
  const flags = LIST_FLAGS.filter(([k, , f]) => all.some((r) => f(r.sp)) || listFilter.flags.includes(k));
  const rows = all.filter((r) => (!listFilter.mat.length || listFilter.mat.includes(r.mat)) &&
    listFilter.flags.every((k) => (LIST_FLAGS.find((x) => x[0] === k)?.[2] || (() => true))(r.sp)));
  const byName = (a, b) => a.name.localeCompare(b.name, LANG);
  const cmp = { name: (a, b) => byName(a, b) || a.place.localeCompare(b.place, LANG, { numeric: true }),
    place: (a, b) => a.place.localeCompare(b.place, LANG, { numeric: true }),
    rest: (a, b) => (a.pct ?? 101) - (b.pct ?? 101) || byName(a, b),
    date: (a, b) => a.day.localeCompare(b.day) || a.sp.id - b.sp.id,
    color: (a, b) => hueKey(a.sp.hex) - hueKey(b.sp.hex) || byName(a, b),
    opened: (a, b) => String(a.sp.opened_at || "").localeCompare(String(b.sp.opened_at || "")) || byName(a, b),
    price: (a, b) => (a.price ?? 0) - (b.price ?? 0) || byName(a, b) }[listSort] || (() => 0);
  rows.sort((a, b) => (listDesc ? -1 : 1) * cmp(a, b));
  // unknown values always at the end
  const unknown = { rest: (r) => r.pct == null, opened: (r) => !r.sp.opened_at, price: (r) => r.price == null }[listSort];
  if (unknown) rows.sort((a, b) => unknown(a) - unknown(b));
  $("#cabtitle0").className = "";
  $("#cabtitle0").innerHTML = esc(L("All spools")) + ` <span class="foldn">${rows.length < all.length ? `${rows.length} / ${all.length}` : rows.length}</span>`;
  const arrow = listDesc ? "↓" : "↑";
  const chip = (attr, k, lab, on) => `<button class="lchip${on ? " on" : ""}" ${attr}="${esc(k)}" aria-pressed="${on}">${esc(lab)}</button>`;
  const filt = (mats.length > 1 ? mats.map((m) => chip("data-lmat", m, m, listFilter.mat.includes(m))).join("") : "") +
    flags.map(([k, lab]) => chip("data-lflag", k, L(lab), listFilter.flags.includes(k))).join("") +
    (listFilter.mat.length || listFilter.flags.length ? `<button class="lchip clear" data-lclear>${L("All")}</button>` : "");
  const when = (v) => (parseDay(v) ? fmtDay(parseDay(v)) : "–");
  const ext = (sp, day, mat, price) => `<span class="lx lmat">${esc(mat)}</span><span class="lx ldate">${when(day)}</span>` +
    `<span class="lx lopen">${sp.dried_at ? `<span title="${esc(L("Dried"))}">♨ ${when(sp.dried_at)}</span>` : sp.opened_at ? when(sp.opened_at) : `<span class="sub">${esc(T("notOpened"))}</span>`}</span>` +
    `<span class="lx lprice">${price != null ? esc(money(price)) : "–"}</span>`;
  const sortScroll = $("#listsort")?.scrollLeft || 0;   // the sort bar starts at its beginning; a redraw keeps where the user scrolled to
  $("#spoollist").innerHTML = `<div class="listbar"><span class="sub">${L("Sort")}</span><div class="seg" id="listsort">${LIST_SORTS.map(([k, lab]) =>
      `<button data-lsort="${k}" class="${k === listSort ? "on" : ""}">${L(lab)}${k === listSort ? ` <span class="ldir">${arrow}</span>` : ""}</button>`).join("")}</div></div>
    ${filt ? `<div class="lfilter"><span class="sub">${L("Filter")}</span>${filt}</div>` : ""}
    <div class="lhead"><span></span><span>${L("Spool")}</span><span class="lx">${L("Material")}</span><span class="lx">${T("received")}</span><span class="lx">${L("Opened")}</span><span class="lx">${L("Price")}</span><span>${L("Place")}</span><span>${L("Remaining")}</span></div>
    <ul class="lrows">${rows.map(({ sp, pct, g, place, day, mat, price }) => `<li class="lrow${sp.is_refill ? " refill" : ""}" data-spool="${sp.id}" data-lslot="${esc(sp.slot_id ?? "")}">${sw(sp)}
      <span class="lname"><b>${esc(sp.line)}</b> ${esc(cname(sp))}<span class="sub">${esc(sp.bambu_no ?? "")}${sp.is_refill ? " · " + T("refill") : ""}${sp.status === "in_use" ? " · " + T("in_use") : ""}${contOf(sp) ? ` · <span class="lcont">${contIco(contOf(sp))}${esc(contName(contOf(sp)))}</span>` : ""}<span class="lxs">${
        listSort === "date" && parseDay(day) ? " · " + fmtDay(parseDay(day)) : listSort === "opened" && sp.opened_at ? " · " + L("opened {0}", when(sp.opened_at)) : listSort === "price" && price != null ? " · " + esc(money(price)) : ""}</span></span></span>
      ${ext(sp, day, mat, price)}
      <span class="lplace">${esc(place)}</span>
      <span class="lrest">${pct != null ? `<span class="bar ${remainCls(pct)}"><i style="width:${pct}%"></i></span><span class="sub">${pct} %${g != null ? ` · ~${fmtW(g)}` : ""}</span>`
        : `<span class="bar unk"><i></i></span><span class="sub">${L("remaining unknown")}</span>`}</span></li>`).join("") ||
      `<li class="sub lempty">${L(all.length ? "No spool matches the filter." : "No spools in stock.")}</li>`}</ul>`;
  $("#spoollist").querySelectorAll("[data-lsort]").forEach((b) => (b.onclick = () => {
    const k = b.dataset.lsort;
    if (k === listSort) listDesc = !listDesc; else { listSort = k; listDesc = k === "date"; }   // dates: newest first
    setPref("listSort", listSort); setPref("listDesc", listDesc ? "1" : "0"); drawSpoolList(); markSel();
  }));
  const saveFilter = () => { setPref("listFilter", JSON.stringify(listFilter)); drawSpoolList(); markSel(); };
  const flip = (arr, k) => (arr.includes(k) ? arr.filter((x) => x !== k) : [...arr, k]);
  $("#spoollist").querySelectorAll("[data-lmat]").forEach((b) => (b.onclick = () => { listFilter.mat = flip(listFilter.mat, b.dataset.lmat); saveFilter(); }));
  $("#spoollist").querySelectorAll("[data-lflag]").forEach((b) => (b.onclick = () => {
    const k = b.dataset.lflag, other = { opened: "unopened", unopened: "opened" }[k];   // opened and unopened exclude each other
    listFilter.flags = flip(listFilter.flags, k).filter((x) => x !== other); saveFilter();
  }));
  const c = $("#spoollist [data-lclear]"); if (c) c.onclick = () => { listFilter = { mat: [], flags: [] }; saveFilter(); };
  if ($("#listsort")) $("#listsort").scrollLeft = sortScroll;
  if (panel?.kind === "spool") $("#spoollist").querySelector(`[data-spool="${panel.spool.id}"]`)?.classList.add("hl");
  markUnscanned();
}
document.addEventListener("click", (e) => {
  const h = e.target.closest("#storage .cabfold"); if (!h || e.target.closest("button, a, .climchip")) return;
  const k = h.dataset.fold; if (!k) return;
  cabClosed.has(k) ? cabClosed.delete(k) : cabClosed.add(k);
  setPref("cabClosed", JSON.stringify([...cabClosed])); drawStorage();
});
// ------------------------------------------------------------ multi-select in the storage view
let selMode = false;
const sel = new Set();
function markSel() {
  document.querySelectorAll("#storage .sel").forEach((e) => e.classList.remove("sel"));
  document.body.classList.toggle("selecting", selMode);
  document.querySelectorAll("#storage .selbtn").forEach((b) => { b.classList.toggle("on", selMode); b.textContent = selMode ? L("Cancel") : L("Select"); });
  const bar = $("#selbar");
  if (!selMode) { fadeHide(bar); return; }
  fadeShow(bar);
  for (const id of sel) document.querySelectorAll(`#storage [data-spool="${id}"]`).forEach((e) => e.classList.add("sel"));
  const n = sel.size, h0 = bar.offsetHeight;
  bar.innerHTML = `<b>${n ? Lp(n, "{0} spool selected", "{0} spools selected") : L("Tap spools to select them")}</b>
    <span class="selacts">${n ? `<button data-bulk="price">${L("Price")}</button><button data-bulk="dried">${L("Dried")}</button>
      <button data-bulk="lock">${L("Lock slot")}</button>${CONTS().length ? `<button data-bulk="container">${L("Lies in …")}</button>` : ""}<button data-bulk="reserve">${L("To reserve")}</button><button data-bulk="empty">${L("Empty")}</button>
      <button class="danger" data-bulk="delete">${L("Delete")}</button>` : ""}
      <button data-bulk="cab">${L("Select all")}</button><button class="selbtn on">${L("Cancel")}</button></span>`;
  if (h0) keepPlace(bar, bar.offsetHeight - h0);
  bar.querySelectorAll("[data-bulk]").forEach((b) => (b.onclick = () => bulkAct(b.dataset.bulk)));
}
async function bulkAct(act) {
  if (act === "cab") { overview.slots.forEach((sl) => sl.spools.forEach((sp) => sel.add(String(sp.id)))); return markSel(); }
  if (act === "container") {      // several spools into a can, box or bag at once (or back to open)
    const ids = [...sel].map(Number);
    const v = await ask(L("Where do the {0} lie? Their storage slots stay the same.", Lp(ids.length, "{0} spool", "{0} spools")), { title: L("Lies in"),
      choices: [...CONTS().map((c) => ({ label: contName(c), value: c.id, ico: contIco(c) })), { label: L("Open"), value: "" }] });
    if (v === false || v === null) return;
    let done = 0;
    for (const id of ids) { try { await api(`api/spools/${id}/container`, { method: "POST", body: { container: v } }); done++; } catch (e) { toast(tr(e.message)); break; } }
    if (done) toast(`${Lp(done, "{0} spool", "{0} spools")} → ${v ? contName(CONTS().find((c) => c.id === v)) : L("Open")}`);
    sel.clear(); selMode = false; await refresh(); return markSel();
  }
  if (act === "lock") {
    const sp = overview.slots.filter((x) => x.kind === "cabinet").flatMap((x) => x.spools).filter((x) => sel.has(String(x.id)));
    if (!sp.length) return toast(L("Only spools with a slot of their own can be locked, not those in the reserve."));
    try { if (await lockDialog(sp)) { sel.clear(); selMode = false; } } catch (e) { toast(tr(e.message)); }
    return markSel();
  }
  const n = sel.size, body = { ids: [...sel].map(Number), action: act };
  if (act === "price") {
    const v = await ask(L("Price per spool for {0} (empty = remove price):", Lp(n, "{0} spool", "{0} spools")), { input: { inputmode: "decimal", money: true, suffix: CUR() }, ok: L("Save") });
    if (v === null) return;
    body.price = v.trim();
  }
  // locked slots stay kept for their color or line, the others become free
  const nLocked = act === "empty" ? overview.slots.filter((x) => x.kind === "cabinet" && x.lock && x.spools.some((sp) => sel.has(String(sp.id)))).length : 0;
  if (act === "empty" && !await askConfirm(esc(L("Mark {0} as empty? Their slots become free.", Lp(n, "{0} spool", "{0} spools")))
      + (nLocked ? " " + esc(Lp(nLocked, "{0} locked slot stays kept for its color or line.", "{0} locked slots stay kept for their color or line.")) : "")
      + emptyHint(allSpools().filter((x) => sel.has(String(x.id)) && countsEmpty(x)).length), { ok: L("Empty"), danger: true, html: true })) return;
  if (act === "delete" && !await askConfirm(L("Delete {0}? They are gone from PixxelSpool for good. For used-up spools “Empty” is the better choice, their history stays. A backup is made first.", Lp(n, "{0} spool", "{0} spools")), { ok: L("Delete"), danger: true })) return;
  try {
    const r = await api("api/spools/bulk", { method: "POST", body });
    const undo = r.undo_token ? { label: L("Undo"), run: async () => {
      try { const u = await api("api/spools/bulk/undo", { method: "POST", body: { token: r.undo_token } });
            toast(L("Undone: {0}", Lp(u.done, "{0} spool", "{0} spools")) + (u.skipped.length ? " · " + L("{0} skipped ({1})", u.skipped.length, tr(u.skipped[0].error)) : ""));
            await refresh(); markSel(); }
      catch (e) { toast(tr(e.message)); } } } : null;
    toast(L("Done: {0}", Lp(r.done, "{0} spool", "{0} spools")) + (r.skipped.length ? " · " + L("{0} skipped ({1})", r.skipped.length, tr(r.skipped[0].error)) : ""), undo);
    if (act !== "price" && act !== "dried") sel.clear();
    await refresh();
  } catch (e) { toast(tr(e.message)); }
  markSel();
}
document.addEventListener("click", (e) => { if (!e.target.closest("#storage .selbtn")) return;
  selMode = !selMode; if (!selMode) sel.clear(); pick = null; markPick(); markSel(); });
function highlight(slotId, scroll = true, spoolId = null) {
  document.querySelectorAll(".hl").forEach((e) => e.classList.remove("hl"));
  if (!slotId && spoolId == null) return;
  // #177: the slot is in a row the grid does not show right now: show both rows
  if (slotId && $("#spoollist").hidden && !document.querySelector(`[data-slot="${CSS.escape(slotId)}"]`)) {
    const c = CABS().find((x) => x.depth === 2 && overview?.slots.some((s) => s.id === slotId && s.cabinet === x.key));
    if (c && depthView(c.key) !== "both") { setPref("depth-" + c.key, "both"); drawStorage(); }
  }
  const list = !$("#spoollist").hidden;   // list view: mark the spool's row instead of the slot in the grid
  const el = list ? (spoolId != null && $("#spoollist").querySelector(`[data-spool="${spoolId}"]`)) || (slotId && $("#spoollist").querySelector(`[data-lslot="${CSS.escape(slotId)}"]`))
    : slotId && document.querySelector(`[data-slot="${CSS.escape(slotId)}"]`);
  // a tile already in view stays where it is (tapping one did not move the page each time); the sheet on a phone covers the
  // lower half, there it is always brought to the middle
  const inView = (r) => r.top >= (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--headh")) || 64) && r.bottom <= innerHeight - 8;
  if (el) { el.classList.add("hl"); if (scroll && view === "storage" && (sheetMode($("#panel")) || !inView(el.getBoundingClientRect()))) el.scrollIntoView({ behavior: "smooth", block: "center" }); }
  // shelves hold several spools: mark the spool itself, not only the shelf
  if (!list && spoolId != null) $("#overflow").querySelector(`.chip[data-spool="${spoolId}"]`)?.classList.add("hl");
}
function markPick() {
  document.querySelectorAll(".target, .swaptarget").forEach((e) => e.classList.remove("target", "swaptarget"));   // #136: the orange swap marks too
  if (!pick) fadeHide($("#pickhint")); else fadeShow($("#pickhint"));
  document.body.classList.toggle("picking", !!pick);   // phones: the spool card steps aside so the slots can be tapped
  if (cabMode === "list" && $("#spoollist").hidden === !pick) return drawStorage();   // grid while picking a slot, list again after
  if (!pick) return;
  $("#pickhint").innerHTML = `<b>${esc(pick.label)}</b><button id="pickcancel">${T("cancel")}</button>`;
  $("#pickcancel").onclick = () => { pick = null; markPick(); };
  document.querySelectorAll(".slot.free, .shelf").forEach((e) => e.classList.add("target"));
  // moving a spool: occupied rod slots can be picked too, to swap the two spools
  if (pick.swapFor) document.querySelectorAll("#cabs .slot:not(.free)").forEach((e) => { if (e.dataset.slot !== pick.swapFor.slot_id) e.classList.add("target", "swaptarget"); });
}
// history actions are stored as codes; these are their (English source) texts for the interface
const ACTION_LABEL = { stored: "stored", taken_out: "taken out", put_back: "put back", empty: "empty", moved: "moved",
  swapped: "swapped", to_reserve: "to reserve", to_live: "to live stock", to_ams: "into AMS", from_ams: "out of AMS", linked: "linked",
  assigned: "assignment", dried: "dried", weighed: "weighed", deleted: "deleted", tag_released: "Tag removed",
  refill_on: "Refill on", refill_off: "Refill off", reset: "reset", import: "import", opened: "opened", container: "Lies in", dryer: "Dryer" };
// history: one card per entry with the spool's color, what happened (colored tag) and where, grouped by day
const ACTION_KIND = { stored: "in", put_back: "in", to_live: "in", import: "in", taken_out: "out", to_ams: "ams", from_ams: "ams",
  empty: "bad", deleted: "bad", reset: "bad", tag_released: "bad", moved: "move", swapped: "move", to_reserve: "move", assigned: "move",
  weighed: "info", dried: "info", linked: "info", refill_on: "info", refill_off: "info", opened: "out", container: "info", dryer: "info" };
// STA-9/OPT-6: what an entry says, in the user's language (the server writes internal words: hand, None, can, stopped)
const logLabel = (e) => L(e.action === "container" && e.detail === "open" ? "Lies open" : ACTION_LABEL[e.action] || e.action);
function logDetail(e) {
  const d = e.detail || "";
  if (e.action === "container") return d === "open" ? "" : ["can", "box", "vacuum"].includes(d) ? contKind(d) : d;
  if (e.action === "dryer") return d === "stopped" ? L("taken out") : d;
  return d ? tr(d).replace(/\s*->\s*/g, " → ").replace(/(^|→ )(None|hand)(?= →|$)/g, (m, a) => a + L("in the hand")) : "";
}
const ACTION_ICO = { in: '<path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/>', out: '<path d="M12 15V4"/><path d="m7 9 5-5 5 5"/><path d="M5 20h14"/>',
  ams: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M9 5v14M15 5v14"/>', bad: '<path d="M5 7h14"/><path d="M9 7V5h6v2"/><path d="M7 7l1 12h8l1-12"/>',
  move: '<path d="M5 9h13"/><path d="m15 5 4 4-4 4"/><path d="M19 15H6"/><path d="m9 19-4-4 4-4"/>', info: '<circle cx="12" cy="12" r="8"/><path d="M12 11v5"/><path d="M12 8h.01"/>' };
function logDay(ts) {
  const d = new Date(ts.replace(" ", "T")), t = new Date(); t.setHours(0, 0, 0, 0);
  const days = Math.round((t - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  return days === 0 ? L("Today") : days === 1 ? L("Yesterday") : d.toLocaleDateString(LOCALE, { weekday: "short" }) + " " + fmtDayShort(d);
}
// a big rearrangement (tidying up, sorting): at least this many moves, each within 3 minutes of the next, are one entry
const LOG_BATCH = 5, LOG_MOVES = new Set(["moved", "swapped", "to_reserve", "to_live"]);
let logBatches = [];
async function drawLog() {
  const all = await api("api/events/recent"), items = [], at = (e) => new Date(e.ts.replace(" ", "T")).getTime();
  for (let i = 0; i < all.length;) {
    let j = i;
    if (LOG_MOVES.has(all[i].action)) while (j + 1 < all.length && LOG_MOVES.has(all[j + 1].action) && at(all[j]) - at(all[j + 1]) <= 180000) j++;
    if (j - i + 1 >= LOG_BATCH) { items.push({ batch: all.slice(i, j + 1), ts: all[i].ts }); i = j + 1; } else items.push(all[i++]);
  }
  const ev = items.slice(0, +(SET().log_rows ?? 5) || 5);
  logBatches = ev.filter((e) => e.batch).map((e) => e.batch);
  // one card per day; a row is one line (wraps on a phone), a wide screen shows several columns
  const days = [];
  ev.forEach((e) => { const d = logDay(e.ts); if (days.at(-1)?.d !== d) days.push({ d, ev: [] }); days.at(-1).ev.push(e); });
  const row = (e) => {
    if (e.batch) {      // the rearrangement: how many moved, from when to when; a tap lists them
      const b = e.batch, t0 = fmtTime(new Date(b.at(-1).ts.replace(" ", "T"))), t1 = fmtTime(new Date(b[0].ts.replace(" ", "T")));
      return `<li class="logrow logbatch" data-logbatch="${logBatches.indexOf(b)}"><span class="logsw logico k-move"><svg viewBox="0 0 24 24" aria-hidden="true">${ACTION_ICO.move}</svg></span>
        <span class="logtxt"><span class="logname">${esc(L("Storage rearranged"))}</span><span class="logsub"><span class="logact k-move">${esc(Lp(new Set(b.map((x) => x.spool_id)).size, "{0} spool moved", "{0} spools moved"))}</span></span></span>
        <time class="logtime">${esc(t0 === t1 ? t1 : `${t0}–${t1}`)}</time></li>`;
    }
    const kind = ACTION_KIND[e.action] || "info";
    const detail = logDetail(e);
    const name = e.color_name ? `${esc(e.line)} ${esc(cname(e))}` : esc(detail || "–");
    const dot = e.color_name ? sw(e, "logsw") : `<span class="logsw logico k-${kind}"><svg viewBox="0 0 24 24" aria-hidden="true">${ACTION_ICO[kind]}</svg></span>`;
    return `<li class="logrow"${e.spool_id && e.color_name ? ` data-logspool="${e.spool_id}"` : ""}>${dot}<span class="logtxt"><span class="logname">${name}</span>
      <span class="logsub"><span class="logact k-${kind}">${esc(logLabel(e))}</span>${e.color_name && detail ? `<span class="logdet">${esc(detail)}</span>` : ""}</span></span>
      <time class="logtime">${esc(fmtTime(new Date(e.ts.replace(" ", "T"))))}</time></li>`;
  };
  $("#log").innerHTML = days.map((g) => `<li class="logday">${esc(g.d)}</li><li class="loggrp"><ul>${g.ev.map(row).join("")}</ul></li>`).join("")
    || `<li class="logday">${esc(L("no data yet"))}</li>`;
  $("#log").querySelectorAll("[data-logspool]").forEach((li) => (li.onclick = async () => {
    try { showSpool(await api(`api/spools/${li.dataset.logspool}`)); } catch (err) { toast(err.message); }
  }));
  $("#log").querySelectorAll("[data-logbatch]").forEach((li) => (li.onclick = () => logBatchShow(logBatches[+li.dataset.logbatch])));
}
// the moves of a rearrangement in the order they were made; a tap on one shows its spool
async function logBatchShow(b) {
  if (!b) return;
  const list = [...b].reverse();
  const html = `<ul class="logbatchlist">${list.map((e) => `<li${e.spool_id && e.color_name ? ` data-lbspool="${e.spool_id}"` : ""}>${e.color_name ? sw(e) : ""}<span class="grow"><span><b>${esc(e.line || "")}</b> ${esc(e.color_name ? cname(e) : "")}</span>
    <span class="sub">${esc(logLabel(e))}${logDetail(e) ? " · " + esc(logDetail(e)) : ""}</span></span>
    <time>${esc(fmtTime(new Date(e.ts.replace(" ", "T"))))}</time></li>`).join("")}</ul>`;
  const open = (ev) => { const li = ev.target.closest?.(".logbatchlist [data-lbspool]"); if (!li) return;
    document.querySelector(".dlgwrap [data-cancel], .dlgwrap .actions button")?.click();
    api(`api/spools/${li.dataset.lbspool}`).then(showSpool, (err) => toast(err.message)); };
  document.addEventListener("click", open);
  await ask(html, { block: true, title: `${L("Storage rearranged")} · ${Lp(new Set(b.map((x) => x.spool_id)).size, "{0} spool moved", "{0} spools moved")}`, ok: L("Close"), noCancel: true });
  document.removeEventListener("click", open);
}

// ------------------------------------------------------------ side panel
// refill (spool without its own reel) as a switch
const refillSwitch = (on) => `<label class="tgl" title="${esc(L("Refill: filament without its own spool"))}"><input type="checkbox" role="switch" id="refill" ${on ? "checked" : ""}><span class="tglui" aria-hidden="true"></span>${T("refill")}</label>`;
// release notes (CHANGELOG excerpt) as simple formatted text: version and section headings, bullets, bold, code
function mdNotes(md) {
  const inl = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\n/g, "<br>");
  const out = []; let li = null, inList = false;
  // a long list (a big release) shows the titles, a tap opens the text
  const long = String(md || "").length > 3000;
  const item = (t) => { const m = long && t.match(/^\*\*(.+?):?\*\*:?\s*(\S[\s\S]*)$/); return m ? `<li class="fold"><details><summary>${inl(m[1])}</summary>${inl(m[2])}</details></li>` : `<li>${inl(t)}</li>`; };
  const flush = () => { if (li != null) { out.push(item(li)); li = null; } };
  const close = () => { flush(); if (inList) { out.push("</ul>"); inList = false; } };
  for (const raw of String(md || "").split("\n")) {
    const line = raw.trimEnd();
    if (li != null && /^\s+-\s+/.test(line)) { li += "\n" + line.replace(/^\s+-\s+/, "• "); continue; }     // a point below a point stays with it
    if (/^\s*-\s+/.test(line)) { flush(); if (!inList) { out.push("<ul>"); inList = true; } li = line.replace(/^\s*-\s+/, ""); continue; }
    if (li != null && /^\s+\S/.test(line)) { li += " " + line.trim(); continue; }
    close();
    if (/^##\s/.test(line)) out.push(`<h4>${inl(line.replace(/^##\s+/, "").replace(/[[\]]/g, ""))}</h4>`);
    else if (/^###\s/.test(line)) out.push(`<h5>${inl(line.replace(/^###\s+/, ""))}</h5>`);
    else if (line.trim()) out.push(`<p>${inl(line)}</p>`);
  }
  close();
  return out.join("");
}
// ------------------------------------------------------------ own dialogs instead of the browser's confirm()/prompt()
// ask(text, {ok, cancel, danger, title, input: {value, placeholder, suffix, inputmode}, extra: [{label, value}]})
// resolves with true/false, or with the typed text / null when there is an input, or with an extra button's value
// choices: [{label, value, on}] instead of OK: one of several, what applies now (on) is highlighted, "Cancel" apart below
// line under an "empty" question: the empty reel goes to the counter of empty spools (for refills)
// an empty spool that counts for refills: a spool (not a loose refill), Bambu or an other brand whose spools take refills
const countsEmpty = (s) => (!s.is_refill || !!s.ams_slot) && (!s.brand || !!s.count_empty);
// "Mark as empty" for one spool asks first, unless switched off there ("Don't ask again") or in Options › Used-up spools
const NOASK = `<label class="noask"><input type="checkbox" id="noask"> ${L("Don't ask again")}</label>`;
async function askEmpty(text, o) {
  const ok = await askConfirm(text, o);
  if (ok && document.querySelector("#noask")?.checked) { await saveSettings({ ask_empty: false }); toast(L("Won't ask again. You can switch it back on in Options › Used-up spools.")); }
  return ok;
}
const emptyHint = (n = 1) => { if (!n) return ""; const c = +(SET().empty_spools ?? 0); return `<span class="dlgnote">${esc(L("Empty spools for refills: {0} → {1}", c, c + n))}</span>`; };
// Filament check at print start: a filament that does not suit the nozzle or the printer (data per Bambu Lab line).
// Shown once per print; "Don't show again" switches it off (Options › Printer).
// the same wording as the line notes in the catalog (i)
const FIT_TEXT = {
  n02: { no: "Not for the 0.2 mm nozzle", norec: "0.2 mm nozzle not recommended" },
  steel: { no: "Needs a hardened steel nozzle, not for stainless steel", norec: "Stainless steel nozzle not recommended, use a hardened one" },
  encl: { no: "Needs an enclosed printer" },
  ams: { no: "External spool only, not for any AMS" },
  ht: { no: "Only for the AMS HT, not for AMS 2 Pro, AMS or AMS lite" },
  lite: { no: "Not for the AMS lite" },
};
let fitAsking = false;
async function checkFit() {
  if (fitAsking || SET().fit_warn === false) return;
  let seen = []; try { seen = JSON.parse(localStorage.getItem("fitSeen") || "[]"); } catch (e) {}
  const j = (overview?.jobs || []).find((x) => x.active && x.fit?.length && !seen.includes(`${x.printer}|${x.task || x.name}`));
  if (!j) return;
  localStorage.setItem("fitSeen", JSON.stringify([...seen, `${j.printer}|${j.task || j.name}`].slice(-30)));
  const rows = j.fit.map((f) => `<li><span class="sw" style="background:${esc(f.hex || "#ccc")}"></span><div><b>${esc([f.line, f.color].filter(Boolean).join(" "))}</b>
    <span class="sub">${esc(tr(f.slot))}</span><br>${f.issues.map((i) => `<span class="${i.level === "no" ? "fitno" : "fitrec"}">${esc(L(FIT_TEXT[i.code]?.[i.level] || i.code))}</span>`).join(" · ")}</div></li>`).join("");
  fitAsking = true;
  const off = await noteOnce(`<p>${esc(L("The print {0} uses filament that does not suit the nozzle or the printer:", j.name || L("Print job")))}</p><ul class="fitlist">${rows}</ul>`,
    { title: L("Check the filament"), warn: true });
  fitAsking = false;
  if (off) { await saveSettings({ fit_warn: false }); toast(L("Switched off. You can switch it on again in Options › Printer.")); }
}
// one-time notes: the text, "Don't show again" and OK, the same everywhere; resolves true when "Don't show again" was ticked
async function noteOnce(html, { title, warn } = {}) {
  const t = ask(`${html}<label class="chk noagain"><input type="checkbox"><span>${esc(L("Don't show again"))}</span></label>`,
    { block: true, noCancel: true, title, warn, ok: L("OK") });
  const box = [...document.querySelectorAll(".dlgwrap .noagain input")].pop();
  await t;
  return !!box?.checked;
}
// beta.18: after an order: is there a slot in the storage for every new color on the way? (more spools of a color
// that already has a slot go to the reserve and need none)
// ordered colors that have no spool in a storage slot yet: each will need a slot of its own
function orderedNeed() {
  if (!overview?.slots) return 0;
  const placed = new Set(overview.slots.flatMap((sl) => sl.spools).filter((sp) => sp.in_cabinet).map((sp) => sp.product_id));
  for (const sl of overview.slots) if (sl.lock?.product && !sl.spools.length) placed.add(sl.lock.product.id);     // its slot waits for it
  return new Set((insights?.shopping?.noted || []).filter((p) => p.state === "ordered" && !placed.has(p.id)).map((p) => p.id)).size;
}

async function spaceInfo() {
  const s = overview?.stats;
  if (SET().space_warn === false || !s?.cabinet_slots) return;
  const need = orderedNeed();
  const free = Math.max(0, s.cabinet_slots - s.cabinet_used - (s.cabinet_locked || 0));
  if (need <= free) return;
  const off = await noteOnce(`<p>${esc(Lp(need, "{0} new color is on the way, it needs its own slot in the storage.", "{0} new colors are on the way, each needs its own slot in the storage."))}
    ${esc(free ? Lp(free, "Only {0} slot is free.", "Only {0} slots are free.") : L("No slot is free."))}</p>
    <p class="sub">${esc(L("Colors without a slot go to the reserve until you make room."))}</p>`, { title: L("Not enough room in the storage"), warn: true });
  if (off) { await saveSettings({ space_warn: false }); toast(L("Switched off. You can switch it on again in Options › Shopping.")); }
}

function ask(text, o = {}) {
  return new Promise((resolve) => {
    const prev = document.activeElement;
    const wrap = document.createElement("div"); wrap.className = "dlgwrap";
    const inp = o.input ? `<div class="dlgin"><input id="dlginput" type="${o.input.type || "text"}" ${o.input.inputmode ? `inputmode="${o.input.inputmode}"` : ""}${o.input.money ? " data-money" : ""} value="${esc(o.input.value ?? "")}" placeholder="${esc(o.input.placeholder ?? "")}" autocomplete="${o.input.type === "password" ? "current-password" : "off"}">${o.input.suffix ? `<span>${esc(o.input.suffix)}</span>` : ""}</div>` : "";
    const warnIco = o.warn ? `<span class="dlgwarn" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.3 3.9 1.8 18.5A2 2 0 0 0 3.5 21.5h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4.5"/><path d="M12 17.5h.01"/></svg></span>` : "";
    wrap.innerHTML = `<div class="dlg askdlg${o.block ? "" : " simple"}${o.cls ? " " + o.cls : ""}${o.warn ? " warn" : ""}${o.red ? " red" : ""}" role="dialog" aria-modal="true">${warnIco}${o.title ? `<h3>${esc(o.title)}</h3>` : ""}${o.block ? text : `<p>${o.html ? text : esc(text)}</p>`}${inp}${o.choices ? `<div class="dlgpick">${o.choices.map((x, i) => `<button data-dp="${i}" aria-pressed="${!!x.on}"${x.on || x.danger ? ` class="${x.on ? "on" : "danger"}"` : ""}>${x.ico || ""}${x.sub || x.rec ? `<span class="dpt">${x.rec ? `<span class="dprec">${esc(L("recommended"))}</span>` : ""}<b>${esc(x.label)}</b>${x.sub ? `<small>${esc(x.sub)}</small>` : ""}</span>` : esc(x.label)}</button>`).join("")}</div>` : ""}
      <div class="actions">${(o.extra || []).map((x, i) => x.hidden ? "" : `<button data-dx="${i}"${x.danger ? ' class="danger"' : ""}>${esc(x.label)}</button>`).join("")}<span class="grow"></span>
      ${o.noCancel ? "" : `<button data-dc>${esc(o.cancel || L("Cancel"))}</button>`}${o.choices ? "" : `<button data-dok class="${o.danger || o.red ? "danger solid" : o.warn ? "warnbtn" : "primary"}">${esc(o.ok || L("OK"))}</button>`}</div></div>`;
    document.body.append(wrap);
    requestAnimationFrame(() => wrap.classList.add("in"));
    const field = wrap.querySelector("#dlginput"), okBtn = wrap.querySelector("[data-dok]");
    let wait = o.wait | 0, waitT = null;     // o.wait: the OK button can only be pressed after this many seconds
    if (wait > 0) {
      const tick = () => { okBtn.disabled = wait > 0; okBtn.textContent = (o.ok || L("OK")) + (wait > 0 ? ` (${wait})` : ""); if (wait-- > 0) waitT = setTimeout(tick, 1000); };
      tick();
    }
    // a long dialog opens at its top: the button at the bottom gets the focus without scrolling there
    (field || (wait > 0 ? wrap.querySelector("[data-dc]") : okBtn) || okBtn || wrap.querySelector(".dlgpick .on, .dlgpick button")).focus({ preventScroll: !field }); field?.select();
    const done = (v) => { clearTimeout(waitT); document.removeEventListener("keydown", key, true); wrap.classList.remove("in"); setTimeout(() => wrap.remove(), 180); prev?.focus?.({ preventScroll: true }); resolve(v); };
    const okv = () => (o.input ? field.value : true), nov = o.input ? null : false;
    // o.before: run on OK while the dialog stays open (the button waits); the dialog closes only when it gives true
    const submit = async () => {
      if (okBtn.disabled) return;
      if (!o.before) return done(okv());
      okBtn.disabled = true; okBtn.classList.add("busy"); let ok = false;
      try { ok = await o.before(); } catch (e) {}
      okBtn.classList.remove("busy"); okBtn.disabled = false;
      if (ok) done(okv());
    };
    const key = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(nov); } else if (e.key === "Enter" && (field || document.activeElement === wrap.querySelector("[data-dok]"))) { e.preventDefault(); submit(); } };
    document.addEventListener("keydown", key, true);
    wrap.onclick = (e) => {
      if (e.target === wrap || e.target.closest("[data-dc]")) return done(nov);
      if (e.target.closest("[data-dok]")) return submit();
      const p = e.target.closest("[data-dp]"); if (p) return done(o.choices[+p.dataset.dp].value);
      const x = e.target.closest("[data-dx]"); if (x) done(o.extra[+x.dataset.dx].value);
    };
  });
}
const askConfirm = (text, o) => ask(text, o);
// iOS hands a swipe on a sheet or dialog that has nothing to scroll on to the page behind it. Vertical swipes
// there stay where they are: a part that can scroll still scrolls (overscroll-behavior keeps it from passing on),
// everything else does nothing. The page above a spool sheet still scrolls. The same goes for the open menu (☰ / More).
{
  let x0 = 0, y0 = 0;
  const canScroll = (n, stop) => {
    for (; n && n !== stop; n = n.parentElement) {
      if (n.scrollHeight > n.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(n).overflowY)) return true;
    }
    return false;
  };
  document.addEventListener("touchstart", (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
  document.addEventListener("touchmove", (e) => {
    if (e.touches.length > 1) return;
    const t = e.target, b = document.body.classList;
    if (t.closest?.("#tabbar")) return e.preventDefault();   // a swipe on the tab bar scrolled the page behind it
    const box = t.closest?.(".dlgwrap, .swzoom, #wizard") || (b.contains("sheet") && t.closest?.("aside#panel")) || (b.contains("navopen") && t.closest?.("#nav, #navdim"));
    if (!box || getComputedStyle(box).position !== "fixed") return;
    const dx = e.touches[0].clientX - x0, dy = e.touches[0].clientY - y0;
    if (Math.abs(dy) <= Math.abs(dx)) return;   // sideways: rows of chips and the like scroll as before
    if (!canScroll(t, box.parentElement)) e.preventDefault();
  }, { passive: false });
  // mouse wheel / trackpad in a dialog (also the colour zoom and the setup wizard): a box that can still scroll that way scrolls, the page behind never does
  // (it took over once the box reached its end, e.g. at the end of the changelog)
  document.addEventListener("wheel", (e) => {
    const box = e.target.closest?.(".dlgwrap, .swzoom, #wizard");
    if (!box || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    for (let n = e.target; n && n !== box.parentElement; n = n.parentElement) {
      if (n.scrollHeight > n.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(n).overflowY)
          && (e.deltaY > 0 ? n.scrollTop + n.clientHeight < n.scrollHeight - 1 : n.scrollTop > 0)) return;
    }
    e.preventDefault();
  }, { passive: false });
}
// 1.1: the spool card comes and goes with a movement. Phones: the sheet glides up from the bottom and back down
// (a gap keeps the place of the small panel, so the page does not jump). Wider screens: the panel takes its new size
// at once and only its content fades (animating the height made every glass card below re-blur each frame and stutter
// in WebKit). Redraws of an open card (refresh, edits) stay still.
function render() {
  const el = $("#panel");
  if (el._leave) { if (!panel) return; el._leave(); }   // a card is leaving: let it, unless a new one opens
  const had = !!el._card, calm = CALM.matches || !el.getClientRects().length;
  if (had && !panel && !calm) return leaveCard(el);
  const r0 = el.getBoundingClientRect(), cs0 = getComputedStyle(el), inFlow = cs0.position !== "fixed";
  // another spool (scanned, or tapped) while a card is open: its content fades in instead of jumping
  const key = panel ? [panel.kind, panel.spool?.id, panel.product?.id, panel.tag?.tray_uid].join("|") : "", swap = had && panel && el._key !== key && !calm;
  // the old card stays as a copy on top and fades out, the new one fades in: only opacity, which the graphics chip does
  // on its own (growing the glass card with the page measured anew in every frame was too slow)
  const ghost = swap ? Object.assign(document.createElement("div"), { className: "panelghost", inert: true }) : null;
  if (ghost) ghost.append(...[...el.children].filter((x) => !x.matches(".sheetclose")).map((x) => x.cloneNode(true)));
  const top0 = el.scrollTop;
  paint(); el._card = !!panel; el._key = key;
  if (!had && panel && inFlow && sheetMode(el)) holdPlace(el, r0.height, cs0);
  if (!had && panel && !calm) enterCard(el);
  else if (swap) {
    ghost.style.cssText = `position:absolute;inset:0;overflow:hidden;padding:${cs0.padding};pointer-events:none;z-index:2`;
    if (getComputedStyle(el).position === "static") ghost.style.cssText = "display:none";
    el.append(ghost); ghost.scrollTop = top0;
    ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: "ease-out", fill: "forwards" }).finished.then(() => ghost.remove(), () => ghost.remove());
    setTimeout(() => ghost.remove(), 500);      // also when the page runs no animations (in the background)
    [...el.children].filter((x) => x !== ghost && !x.matches(".sheetclose")).forEach((x) =>
      x.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: 40, easing: "ease-out", fill: "backwards" }));
  }
}
const sheetMode = (el) => getComputedStyle(el).position === "fixed";
// the small panel became the sheet: an empty block of its size stays where it was (removed when the sheet closes)
function holdPlace(el, h, cs) {
  const gap = document.createElement("div"); gap.className = "panelgap"; gap.setAttribute("aria-hidden", "true");
  Object.assign(gap.style, { height: h + "px", marginTop: cs.marginTop, marginBottom: cs.marginBottom });
  el.after(gap);
}
function enterCard(el) {
  if (sheetMode(el)) { el.animate([{ transform: "translateY(105%)" }, { transform: "none" }], { duration: 440, easing: "cubic-bezier(.32,.72,0,1)" }); return; }
  const parts = [...el.children].filter((x) => !x.matches(".sheetclose"));
  parts.forEach((x) => x.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 220, easing: "cubic-bezier(.2,.8,.3,1)" }));
}
function leaveCard(el) {
  el._card = false; el.style.pointerEvents = "none";
  const sheet = sheetMode(el), anims = [];
  let live = true;
  const done = (now) => {
    if (!live) return; live = false; el._leave = null;
    anims.forEach((a) => a.cancel()); el.style.pointerEvents = "";
    if (now) return;                                   // a new card takes over (render goes on)
    paint();
    if (!sheet) [...el.children].forEach((x) => x.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: "ease-out" }));
  };
  el._leave = () => done(true);
  if (sheet) anims.push(el.animate([{ transform: "none" }, { transform: "translateY(105%)" }], { duration: 280, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards" }));
  else [...el.children].forEach((x) => anims.push(x.animate([{ opacity: 1 }, { opacity: 0, transform: "translateY(-4px)" }], { duration: 120, easing: "ease-in", fill: "forwards" })));
  const end = () => done(false);
  anims[0] ? (anims[0].onfinish = end) : end();
  setTimeout(end, 450);   // never stay half gone (a hidden tab fires onfinish late)
}
function paint() {
  const p = panel, el = $("#panel");
  document.body.classList.toggle("sheet", !!p);
  if (!p) document.querySelectorAll(".panelgap").forEach((g) => g.remove());
  if (deliv) drawDelivery();      // a scanned spool of the delivery shows up there before it is stored
  if (!p) {
    el.innerHTML = `<div class="idle"><span class="big" aria-hidden="true">◎</span><h3>${T("idleTitle")}</h3></div>`;
    return;
  }
  if (p.kind === "spool") { renderSpool(el, p); fitRows(el); }
  else if (p.kind === "new") renderNew(el, p);
  else if (p.kind === "unmapped") renderUnmapped(el, p);
  else if (p.kind === "plain") renderPlain(el, p);
  // on phones the panel is a bottom sheet, closed with ×
  el.insertAdjacentHTML("afterbegin", `<button class="sheetclose" aria-label="${T("close")}">×</button>`);
  el.querySelector(".sheetclose").onclick = () => { panel = null; render(); highlight(null); };
  if (matchMedia("(max-width: 700px)").matches) el.scrollTop = 0;
}
addEventListener("keydown", (e) => {   // Esc closes the spool card like the ×
  if (e.key !== "Escape" || !panel || tour || document.body.classList.contains("wizopen") || e.target.closest?.("input, textarea, select")) return;
  panel = null; render(); highlight(null);
});
async function systemAction(action) {
  if (!await askConfirm(T(action === "poweroff" ? "sysConfirmPoweroff" : "sysConfirmReboot"), { ok: action === "poweroff" ? T("sysPoweroff") : T("sysReboot"), danger: action === "poweroff" })) return;
  try { await api("api/system", { method: "POST", body: { action } }); toast(T("sysDone")); }
  catch (e) { toast(e.message); }
}
$("#sysreboot").onclick = () => systemAction("reboot");
// after a restart: wait until PixxelSpool answers again, then reload (a fixed wait is too short in Home Assistant)
async function waitRestart() {
  toast(L("PixxelSpool is restarting …"));
  const t0 = Date.now();
  await new Promise((r) => setTimeout(r, 4000));
  while (Date.now() - t0 < 120000) {
    try { const r = await fetch("api/overview", { cache: "no-store" }); if (r.ok) { location.reload(); return; } } catch (e) {}
    await new Promise((r) => setTimeout(r, 2000));
  }
  toast(hostKind() === "haapp" ? L("PixxelSpool is not responding. If it does not come back, start it in Home Assistant under Settings › Apps › PixxelSpool.")
    : L("PixxelSpool is not responding. Please reload the page."));
}
$("#sysrestart").onclick = async () => {
  if (!await askConfirm(L("Restart PixxelSpool now? The page will be unavailable for about 20 seconds."), { ok: L("Restart") })) return;
  try { await api("api/system", { method: "POST", body: { action: "restart" } }); } catch (e) { toast(e.message); return; }
  await waitRestart();
};
$("#syspoweroff").onclick = () => systemAction("poweroff");
// Pi-only controls (power buttons, PN532 wiring help, Tailscale setup) are hidden in the Windows app
function drawHost() {
  const h = overview?.host || {};
  if (!h.kind) return;
  $("#sysreboot").hidden = $("#syspoweroff").hidden = !h.power;
  $("#sysrestart").hidden = !h.restart;
  if (h.kind === "haapp") $("#wreaders").after($("#amsreads"));      // no reader on a cable there: the wireless one comes first
  document.querySelectorAll('[data-rmode="pn532"]').forEach((b) => (b.hidden = !h.pn532));
  document.querySelectorAll(".pi-only").forEach((el) => (el.hidden = h.kind !== "pi"));
  if (h.kind === "haapp") try { const f = window.frameElement; if (f?.title) { f.setAttribute("aria-label", f.title); f.removeAttribute("title"); } } catch (e) {}      // Home Assistant's tooltip over the whole page
  document.body.dataset.host = h.kind;
  const t = $("#systool .otitle");
  if (t && h.kind !== "pi") { t.textContent = L("PixxelSpool"); delete t.dataset.t; }
  const intro = $("#systool .foldbody > p.sub");
  if (intro && h.kind !== "pi") delete intro.dataset.t;
  if (intro && h.kind !== "pi") intro.textContent = L("A restart helps when the reader or the printer stops responding.");
  // Home Assistant app: no Tailscale (HA has its own remote access); hostoff keeps the options search from showing it
  if (h.remote === false) { $("#remotetool").classList.add("hostoff"); $("#remotetool").hidden = true; }
  document.querySelectorAll("#updatetool .noha").forEach((el) => (el.hidden = h.kind === "haapp"));
  const upd = $("#updintro");
  if (upd && h.self_update === false) upd.textContent = h.kind === "haapp"
    ? L("New versions come through Home Assistant: Settings › Apps › PixxelSpool. Your data stays unchanged.")
    : h.kind === "docker"
    ? L("New versions come as a new Docker image. PixxelSpool tells you about them; your data in the volume stays unchanged.")
    : L("New versions come straight from GitHub. PixxelSpool tells you about them and links to the download; install it over the old version. Your data stays unchanged.");
}
function tagDetails(t) {
  if (!t) return "";
  return `<dl><dt>${T("variant")}</dt><dd>${esc(t.variant_id)} / ${esc(t.material_id)}</dd>
    <dt>${T("weight")}</dt><dd>${fmtW(t.weight_g)} · ${esc(t.length_m)} m</dd>
    <dt>${T("nozzle")}</dt><dd>${fmtT(t.hotend_min_c, t.hotend_max_c)}${t.bed_temp_c ? ` · ${T("bed")} ${fmtT(t.bed_temp_c)}` : ""}</dd>
    <dt>${T("drying")}</dt><dd>${fmtT(t.drying_temp_c)}, ${esc(t.drying_time_h)} h</dd></dl>${serialFold(t.tray_uid)}`;
}
function serialFold(uid) {
  return uid ? `<details class="serial"><summary>${T("serial")}</summary><code>${esc(uid)}</code></details>` : "";
}
const money = (v) => v == null ? "–" : Number(v).toLocaleString(NUMLOC(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "\u00a0" + CUR();
// dates in the format from the options; a plain day ("2026-12-09") is that day here, not midnight UTC
const toDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? parseDay(v) : new Date(String(v).replace(" ", "T"));
const dateShort = (v) => v ? fmtDay(toDate(v)) : "";
// STA-11: with the year when it is not this year (a print of last December is not the coming one)
const dateTimeShort = (v) => { if (!v) return ""; const d = toDate(v); return (d.getFullYear() === new Date().getFullYear() ? fmtDayShort(d) : fmtDay(d)) + " " + fmtTime(d); };
// "lasts about …": filament left of this color (all spools) divided by the usage per day of the recent prints
function reachText(pid) {
  if (SET().show_reach === false) return "";   // switched off in Options › Shopping
  const rate = insights?.usage?.rate?.[pid]; if (!rate) return "";
  const left = spoolsOf(pid).reduce((a, sp) => a + (gramsLeft(sp) ?? 0), 0); if (!left) return "";
  const d = left / rate;
  return d < 1.5 ? L("less than 2 days") : d < 14 ? Lp(Math.round(d), "about {0} day", "about {0} days")
    : d < 60 ? Lp(Math.round(d / 7), "about {0} week", "about {0} weeks") : d < 730 ? Lp(Math.round(d / 30), "about {0} month", "about {0} months") : L("more than 2 years");
}
// remaining filament: grams of the full weight and percent; weighed = filament only (scale reading minus the
// empty spool), used for the grams while the percent still matches
function restOf(s) {
  const full = s.weight_g || s.net_g || 1000, pct = spoolPct(s);   // an unopened spool counts as full
  const wnet = s.measured_g != null ? Math.max(0, s.measured_g - (s.spool_g ?? SET().spool_g_default ?? 250)) : null;
  const g = pct == null ? null : wnet != null && pct === Math.max(0, Math.min(100, Math.round(wnet * 100 / full))) ? wnet : Math.round(full * pct / 100);
  return { full, pct, wnet, g };
}
function priceEditBox(s) {
  return panel?.priceEdit ? `<div class="dateedit"><b>${L("Price of this spool")}</b>
      <div class="pricefield"><input id="pricein" inputmode="decimal" data-money value="${esc(panel.priceEdit.value)}" placeholder="${esc(s.line_price != null ? L("Line: {0}", money(s.line_price)) : L("e.g. 19.99"))}" autocomplete="off"><span class="cur">${esc(CUR())}</span></div>
      ${s.price != null && s.order_id && !s.price_own ? `<p class="sub">${esc(L("Taken from your order {0}.", s.order_id))}</p>`
        : s.price == null && s.line_price != null ? `<p class="sub">${esc(L("Shown so far: the list price of {0}.", s.line))}</p>` : ""}
      ${s.price != null ? `<button class="linkbtn" id="priceline">${L("Use the line price")}</button>` : ""}
      <div class="actions"><button class="small" id="pricecancel">${L("Cancel")}</button><button class="small primary" id="pricesave1">${L("Save")}</button></div></div>` : "";
}
const spoolNote = (s) => (s.note && s.note !== "manuell erfasst" ? s.note : "");
function factRows(s) {
  const price = s.price ?? s.line_price, r = restOf(s);
  const reach = s.status !== "empty" ? reachText(s.product_id) : "";
  return [
    reach ? detRow(L("Lasts"), `<span>${esc(reach)} <span class="sub" title="${esc(L("All spools of this color, at your usage of the last {0} days", insights.usage.rate_days))}">(${esc(L("this color"))})</span></span>`) : "",
    s.measured_at && r.wnet != null ? detRow(L("Weighed"), `<span>${fmtW(r.wnet)} · ${ageVal(s.measured_at)}</span>`) : "",
    detRow(L("Price"), price != null ? money(price) + (s.price == null ? ` <span class="sub" title="${esc(L("Price of the line, set for all its colors. Tap to enter what this spool cost."))}">(${L("list price")})</span>` : "") : `<span class="sub">${L("not set")}</span>`, { fit: true, mark: "pen", attr: 'data-act="price"' }),
    detRow(L("Minimum stock"), minStock(s.product_id) ? esc(Lp(minStock(s.product_id), "{0} spool", "{0} spools")) : `<span class="sub">${L("none")}</span>`, { fit: true, mark: "pen", attr: 'data-act="minstock"' }),
    // OPT-3: the note (e.g. storage place, batch and comment from an import); "manuell erfasst" was an old fixed text
    detRow(L("Note"), spoolNote(s) ? `<span class="spnote">${esc(spoolNote(s))}</span>` : `<span class="sub">${L("none")}</span>`, { mark: "pen", attr: 'data-act="note"' }),
  ];
}
// what the Bambu tag says (or the brand of other spools), and the way to all spools of this color
function infoRows(s, t) {
  const n = spoolsOf(s.product_id).length, uid = t?.tray_uid || s.tray_uid;   // the serial folds out as the last row
  return [
    s.brand ? detRow(L("Brand"), `${esc(s.brand)}${s.sku ? ` · ${esc(s.sku)}` : ""}`) : "",
    t ? detRow(T("variant"), `${esc(t.variant_id)} / ${esc(t.material_id)}`) : "",
    t ? detRow(T("weight"), `${fmtW(t.weight_g)} · ${esc(t.length_m)} m`) : s.tray_uid && (s.weight_g || s.net_g) ? detRow(T("weight"), `${fmtW(s.weight_g || s.net_g)}`) : "",
    t ? detRow(T("nozzle"), `${fmtT(t.hotend_min_c, t.hotend_max_c)}${t.bed_temp_c ? ` · ${T("bed")} ${fmtT(t.bed_temp_c)}` : ""}`) : "",
    t ? detRow(T("drying"), `${fmtT(t.drying_temp_c)}, ${esc(t.drying_time_h)} h`) : s.dry_temp ? detRow(L("Drying"), `${fmtT(s.dry_temp)}${s.dry_hours ? ", " + esc(s.dry_hours) + " h" : ""}`) : "",
    detRow(L("This color"), n ? esc(Lp(n, "{0} spool", "{0} spools")) : "", { mark: "chev", attr: 'data-act="color"' }),
    uid ? `<details class="drow dserial"><summary><span class="dlab">${T("serial")}</span>${CHEV}</summary><code>${String(uid).match(/.{1,8}/g).map((g) => `<span>${esc(g)}</span>`).join("")}</code></details>` : "",
  ];
}
// #177: a spool in the back row with another spool in front of it
function hiddenNote(s) {
  if (s.status === "empty" || s.ams_slot || !isBack(s.slot_id)) return "";
  const f = frontOf(s.slot_id), sp = overview?.slots.find((x) => x.id === f)?.spools[0];
  return `<div class="msg backnote">${sp ? L("Back row, behind {0}: take {1} out first.", esc(`${sp.line} ${cname(sp)}`), esc(f)) : esc(L("Back row, the slot in front ({0}) is free.", f))}</div>`;
}
// "…" menus: open on their button, close on a tap outside or on one of their entries
document.addEventListener("click", (e) => {
  const b = e.target.closest(".morebtn");
  document.querySelectorAll(".moremenu > .menu[data-on]").forEach((m) => { if (m.parentElement !== b?.parentElement) menuShow(m, false); });
  if (b) menuShow(b.nextElementSibling, !b.nextElementSibling.dataset.on);
  else if (e.target.closest(".moremenu > .menu > *")) menuShow(e.target.closest(".menu"), false);
});
// the menu springs out of its button and shrinks back into it (like the bell and the tab bar's More);
// the origin stays inside the menu, Safari draws glass that grows from outside its box in the wrong place
function menuShow(m, on) {
  const b = m.previousElementSibling;
  m._anim?.cancel(); m._anim = null;
  b?.setAttribute("aria-expanded", on);
  if (on) { m.dataset.on = "1"; m.hidden = false; placeMenu(m); } else delete m.dataset.on;
  if (m.hidden || !m.isConnected || CALM.matches) { m.hidden = !on; return; }
  const r = m.getBoundingClientRect(), hb = b.getBoundingClientRect();
  m.style.transformOrigin = `${Math.max(0, Math.min(r.width, hb.left + hb.width / 2 - r.left))}px ${m.classList.contains("up") ? r.height : 0}px`;
  const shut = { opacity: 0, transform: "translateY(" + (m.classList.contains("up") ? 6 : -6) + "px) scale(.45)" }, open = { opacity: 1, transform: "none" };
  if (on) m._anim = m.animate([shut, open], { duration: 420, easing: "cubic-bezier(.3,1.25,.5,1)" });
  else {
    const a = m._anim = m.animate([open, shut], { duration: 160, easing: "cubic-bezier(.4,0,.9,.6)", fill: "forwards" });
    a.onfinish = () => { if (m._anim !== a) return; m.hidden = true; a.cancel(); m._anim = null; };
  }
}
// a menu opens below its button, flush right. Where its card or the window cuts it off (e.g. a "…" button near the
// left edge of the spool card in the side column, which scrolls and clips), it moves sideways until it fits,
// and opens above the button if there is no room below
function placeMenu(m) {
  m.classList.remove("up"); m.style.left = m.style.right = "";
  let box = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  for (let n = m.parentElement.parentElement; n && n !== document.body; n = n.parentElement) {
    if (getComputedStyle(n).overflow !== "visible") {
      const r = n.getBoundingClientRect();
      box = { left: Math.max(box.left, r.left), top: Math.max(box.top, r.top), right: Math.min(box.right, r.right), bottom: Math.min(box.bottom, r.bottom) };
    }
  }
  const host = m.parentElement.getBoundingClientRect(), r = m.getBoundingClientRect();
  const left = Math.max(box.left + 4, Math.min(r.left, box.right - 4 - r.width));
  if (Math.round(left) !== Math.round(r.left)) { m.style.left = `${left - host.left}px`; m.style.right = "auto"; }
  if (r.bottom > box.bottom - 4 && host.top - box.top > r.height + 10) m.classList.add("up");
}
// a row with a single switch: a tap on its text flips the switch too (the switch alone is a small target)
document.addEventListener("click", (e) => {
  const row = e.target.closest?.(".optrow"); if (!row || e.target.closest("button, a, input, select, textarea, label, summary")) return;
  const ctl = row.querySelectorAll("button, a, input, select, textarea"), sw = row.querySelector(":scope > .tgl > input[type=checkbox]");
  if (sw && ctl.length === 1 && !sw.disabled) sw.click();
});
// one layout for spools, colors and prints (the classic view of beta.19 is gone since 1.1)
try { localStorage.removeItem("detailView"); } catch (e) { /* private mode */ }
function renderSpool(el, p) {
  const s = p.spool, empty = s.status === "empty", used = usedUp(s), r = restOf(s);
  const badges = [
    s.status === "in_use" && !s.ams_slot ? `<span class="badge warn">${STATUS.in_use}</span>` : "",
    s.is_refill ? `<span class="badge">${T("refill")}</span>` : "",
    s.tray_uid || empty ? "" : `<span class="badge warn">${T("unscanned")}</span>`,
    s.needs_return && !used ? `<span class="badge warn">${T("toReturn")}</span>` : "",
    p.note ? `<span class="badge info">${esc(T(p.note))}</span>` : "",
  ].join("");
  // one main step as a big button (at most a second one next to it), everything else in the "…" menu as in iOS
  let sib = !s.in_cabinet && !empty && overview?.slots.flatMap((x) => x.spools)
    .find((o) => o.product_id === s.product_id && o.in_cabinet && o.id !== s.id);
  // in a storage with several spools per color it gets a free slot next to it instead of swapping
  const sibSl = sib && overview.slots.find((x) => x.id === sib.slot_id);
  if (sibSl && multiSlot(sibSl) && overview.slots.some((x) => x.kind === "cabinet" && x.cabinet === sibSl.cabinet && !x.spools.some((o) => o.in_cabinet))) sib = null;
  const live = !empty && !s.in_cabinet && s.slot_id ? `<button data-act="live" title="${sib ? L("Swaps with the spool on {0}", esc(sib.slot_id)) : L("Gets a free fixed slot")}">${L("To live stock")}${sib ? `<small>${L("swap with {0}", esc(sib.slot_id))}</small>` : ""}</button>` : "";
  // a refill that was never opened and is not in the AMS cannot be used up
  const canEmpty = !empty && !used && !(s.is_refill && !s.ams_slot && !s.opened_at);
  const markEmpty = canEmpty ? `<button class="danger" data-act="empty">${L("Mark as empty")}</button>` : "";
  const markEmptyShort = canEmpty ? `<button class="danger" data-act="empty" title="${esc(L("Mark as empty"))}">${T("markEmpty")}</button>` : "";   // next to the main button: just "Empty"
  const move = `<button data-act="move" title="${esc(L("Choose a new slot for the spool."))}">${T("move")}</button>`;
  // what "Put back" does, shown when the pointer rests on it
  const retTip = esc(s.slot_id && s.in_cabinet ? L("Out of the AMS: the spool goes back to its slot {0}.", s.slot_id) : L("Out of the AMS: the spool gets a free slot in the storage."));
  let moveMain = false;
  const main = [], more = [];
  // #85: the AMS says it is empty -> checking it out is the main step, putting it back stays possible
  if (used) { main.push(`<button class="primary danger" data-act="empty" title="${esc(L("Marks the spool as used up; it no longer counts in the stock."))}">${L("Empty – remove")}</button>`, `<button data-act="return" title="${retTip}">${T("ret")}</button>`); more.push(move); }
  else if (s.status === "in_use") { main.push(`<button class="primary" data-act="return" title="${retTip}">${T("ret")}</button>`, markEmptyShort); more.push(move, live); }
  else if (empty) main.push(`<button class="primary" data-act="return" title="${esc(L("Marked as empty by mistake: the spool comes back into the storage and gets a free slot."))}">${T("restore")}</button>`);
  else { main.push(move.replace("<button", '<button class="primary"'), live); more.push(markEmpty); moveMain = true; }
  const lock = !empty && s.in_cabinet ? slotById(s.slot_id)?.lock : null;
  if (!empty && s.in_cabinet) more.push(`<button data-act="lock" title="${esc(L("Keeps the slot for this color, even when the spool is empty"))}">${L(lock ? "Change slot lock" : "Lock slot")}</button>`);
  if (!empty && s.in_cabinet && overview.slots.some((x) => x.kind === "overflow")) more.push(`<button data-act="reserve" title="${L("Moves to the reserve, frees the fixed slot")}">${L("Move to reserve")}</button>`);
  if (!empty && s.opened_at && !s.dryer_until && SET().dry_on !== false) more.push(`<button data-act="dryer" title="${esc(L("PixxelSpool keeps the time and marks the spool as dried when it is over"))}">${L("Dry now")}</button>`);
  if (!empty && !s.is_refill) more.push(`<button data-act="weigh" title="${L("Weigh the spool to find out what's left")}">${L("Weigh")}</button>`);
  if (!s.tray_uid && !empty) more.push(`<button data-act="linktag" title="${L("Stick an NFC sticker on the spool and link it here")}">${L("Add tag")}</button>`);
  if (!empty) more.push(`<a class="btn" href="labels?mode=spools&spool=${s.id}">${L("Print label")}</a>`);
  more.push(`<button data-act="card">${L("Share profile card")}</button>`);
  if (s.ams_bound && s.ams_slot) more.push(`<button data-act="unassign" title="${esc(L("Assigned to the wrong AMS slot? This undoes it."))}">${L("Undo AMS assignment")}</button>`);
  if (String(s.tray_uid || "").startsWith("NFC-")) more.push(`<button data-act="unlinktag">${L("Remove sticker tag")}</button>`);
  if (s.status === "stored") more.push(`<button data-act="take" title="${L("Only needed if the spool doesn't go into the AMS")}">${L("Take out without AMS")}</button>`);
  more.push(`<button class="danger" data-act="delete" title="${esc(L("Removes the spool for good, without counting an empty spool"))}">${L("Delete spool")}</button>`);
  const other = LANG === "de" ? s.name_en : s.name_de;
  // tiles: where it belongs (tap = move) and what is left (tap = weigh)
  const placeFoot = s.ams_slot ? esc(amsBadge(s)) : empty ? "" : s.in_cabinet ? T("cabinet") : s.slot_id ? T("overflow") : "";
  const tPlace = detTile(L("Place"), empty ? T("empty") : (lock ? lockIco(lock) : "") + esc(s.slot_id ?? "–"), { foot: lock && !s.ams_slot ? `<span title="${esc(L("locked for {0}", lockName(lock)))}">${esc(L("Locked"))}</span>` : placeFoot, ...(empty || moveMain ? {} : { attr: 'data-act="move"', mark: "pen" }), cls: "dplace" });
  const canWeigh = !empty && !s.is_refill;
  const tRest = detTile(L("Remaining"), empty ? fmtW(0) : r.g != null ? `<span class="restnow ${remainCls(r.pct)}">${gkg(r.g)}</span>` : "–",
    { foot: empty ? "" : r.pct != null ? `<span title="${esc(L("Full spool: {0}", gkg(r.full)))}">${r.pct} %</span><span class="dbar"><i class="${remainCls(r.pct)}" style="width:${r.pct}%"></i></span>` : esc(L("unknown")),
      ...(canWeigh ? { attr: 'data-act="weigh"', mark: "pen" } : {}) });
  el.innerHTML = `${detHead(`<button class="swbtn" data-swzoom aria-label="${esc(L("Show colour large"))}">${sw(s, "lg")}</button>`, title(s),
      `<span class="spno" tabindex="0" data-tip="${esc(L("Number of this spool in PixxelSpool: tells spools of the same color apart. Also on the spool label."))}">#${s.id}</span> · ${s.brand ? esc(s.brand) + (s.sku ? " " + esc(s.sku) : "") : "Bambu " + esc(s.bambu_no ?? "–")}${other && other !== cname(s) ? ` · ${esc(other)}` : ""}`)}
    ${badges ? `<div class="dbadges">${badges}</div>` : ""}
    ${used ? `<div class="msg">${L("According to the AMS the spool is empty.")} ${L("Not empty after all? Weigh it or put it back.")}</div>`
      : !empty && s.remain_pct != null && s.remain_pct <= SET().low_remain_pct ? `<div class="msg">${T("lowRemain")}</div>` : ""}
    ${s.dryer_until ? `<div class="msg">${esc(L("In the dryer until {0}.", dateTimeShort(s.dryer_until)))} <div class="actions"><button data-act="dryerstop">${L("Take out now")}</button></div></div>`
      : (insights?.drying || []).some((d) => d.id === s.id) ? `<div class="msg">${L("Open for {0} days – drying recommended.", insights.drying.find((d) => d.id === s.id).open_days)} <div class="actions"><button data-act="dryer">${L("Dry now")}</button><button data-act="dried">${L("Dried")}</button></div></div>` : ""}
    ${hiddenNote(s)}
    ${p.msg ? `<div class="msg">${typeof p.msg === "function" ? p.msg() : p.msg}</div>` : ""}
    ${p.note === "linkedNote" && p.tag && !s.in_cabinet && slotById(s.slot_id)?.kind === "overflow"
      ? `<div class="actions"><button data-act="notmine">${L("No, it's a new spool")}</button></div>` : ""}
    ${tidyStepOf(s.id) >= 0 ? `<div class="msg tidymsg">${TIDY.steps[tidyStepOf(s.id)].hold ? esc(L("Tidy up: take it out and hold it for a moment, it comes back shortly."))
      : L("Tidy up: goes to {0}", `<b>${esc(TIDY.steps[tidyStepOf(s.id)].to)}</b>`)}${
      tidyReady(tidyStepOf(s.id)) ? `<div class="actions"><button class="primary" data-tidystep="${tidyStepOf(s.id)}">${T("done")}</button></div>`
        : `<span class="sub"> · ${esc(L("that slot has to be free first (see Reorganize)"))}</span>`}</div>` : ""}
    ${detMain(main, more)}
    ${detTiles(tPlace, tRest)}
    ${detList(ageRows(s))}${dateEditBox(s)}
    ${detList(dryRows(s))}
    ${detList(factRows(s))}${priceEditBox(s)}
    ${s.opened_at && !s.is_refill ? "" : `<div class="dlist"><div class="drow tglrow">${refillSwitch(s.is_refill)}</div></div>`}
    ${detList(infoRows(s, p.tag))}`;
  highlight(s.slot_id, true, s.id);
  document.querySelectorAll(".tidyto").forEach((x) => x.classList.remove("tidyto"));
  if (tidyStepOf(s.id) >= 0 && !TIDY.steps[tidyStepOf(s.id)].hold) document.querySelector(`.slot[data-slot="${CSS.escape(TIDY.steps[tidyStepOf(s.id)].to)}"]`)?.classList.add("tidyto");
  bindSpool(el, p);
  el.querySelector("[data-tidystep]")?.addEventListener("click", (e) => { e.currentTarget.disabled = true; tidyDo(+e.currentTarget.dataset.tidystep); });
}
function bindSpool(el, p) {
  const s = p.spool;
  el.querySelectorAll("[data-age]").forEach((a) => (a.onclick = (ev) => {
    ev.stopPropagation(); setPref("dateMode", ageAgo() ? "date" : "ago");
    const y = el.scrollTop, i = [...el.querySelectorAll("[data-age]")].indexOf(a);   // same place, same date focused
    render(); el.scrollTop = y; el.querySelectorAll("[data-age]")[i]?.focus({ preventScroll: true });
  }));
  el.querySelectorAll("[data-act]").forEach((b) => (b.onclick = () => spoolAction(s, b.dataset.act)));
  if ($("#refill")) $("#refill").onchange = async (e) => {
    const on = e.target.checked, body = { is_refill: on ? 1 : 0 };
    // marking a spool as refill only corrects the entry. Only the way back (the refill now sits on
    // an empty spool from the stock) uses up an empty spool, and only if the user says so.
    const c = +(SET().empty_spools ?? 0);
    if (!on && c > 0) {
      body.used_empty_spool = await ask(L("Did you put this refill onto an empty spool from your stock?") +
        `<span class="dlgnote">${esc(L("Empty spools for refills: {0} → {1}", c, c - 1))}</span>`,
        { html: true, title: L("Refill"), ok: L("Yes, an empty spool"), cancel: L("No") });
    }
    panel.spool = await api(`api/spools/${s.id}`, { method: "PATCH", body });
    if (body.used_empty_spool) refresh();
    const p0 = panel; setTimeout(() => { if (panel === p0) render(); }, 260);   // after the switch animation: "Wiegen" only without refill
  };
  el.querySelectorAll("[data-edit]").forEach((a) => (a.onclick = (ev) => {
    ev.preventDefault();
    const field = a.dataset.edit;
    panel.dateEdit = { field, value: s[field] ? String(s[field]).slice(0, 10) : isoDay(new Date()) }; panel.priceEdit = null;
    render();
  }));
  if (panel.dateEdit) {
    const inp = $("#datepick"), nat = $("#datenative"), field = panel.dateEdit.field;
    // typed in the chosen format; the calendar button opens the browser's own date picker
    inp.oninput = () => { panel.dateEdit.value = parseFmtDay(inp.value); inp.classList.toggle("bad", !!inp.value.trim() && !panel.dateEdit.value); };
    nat.onchange = () => { if (nat.value) { panel.dateEdit.value = nat.value; inp.value = fmtDay(parseDay(nat.value)); inp.classList.remove("bad"); } };
    $("#calbtn").onclick = () => { try { nat.showPicker(); } catch (e) { nat.focus(); nat.click(); } };
    inp.onkeydown = (e) => { if (e.key === "Enter") $("#datesave").click(); };
    const save = async (v) => {
      try { panel.spool = await api(`api/spools/${s.id}`, { method: "PATCH", body: { [field]: v } }); panel.dateEdit = null; render(); toast(L("Saved")); }
      catch (e) { toast(e.message); }
    };
    $("#datesave").onclick = () => panel.dateEdit.value && panel.dateEdit.value <= isoDay(new Date()) ? save(panel.dateEdit.value)
      : toast(inp.value.trim() ? L("Date not recognised, please enter it like this: {0}", inp.placeholder) : L("Please choose a date"));
    $("#datetoday").onclick = () => save(isoDay(new Date()));
    if ($("#dateclear")) $("#dateclear").onclick = () => save(null);
    $("#datecancel").onclick = () => { panel.dateEdit = null; render(); };
  }
  if (panel.priceEdit) {
    const inp = $("#pricein");
    inp.oninput = () => { panel.priceEdit.value = inp.value; };
    const save = async (v) => {
      try { panel.spool = await api(`api/spools/${s.id}/price`, { method: "POST", body: { price: v } }); panel.priceEdit = null; render(); toast(L("Saved")); }
      catch (e) { toast(tr(e.message)); }
    };
    $("#pricesave1").onclick = () => save(inp.value.trim());
    inp.onkeydown = (e) => { if (e.key === "Enter") save(inp.value.trim()); else if (e.key === "Escape") { panel.priceEdit = null; render(); } };
    if ($("#priceline")) $("#priceline").onclick = () => save("");
    $("#pricecancel").onclick = () => { panel.priceEdit = null; render(); };
  }
  if (p.after) p.after();
}
async function spoolAction(s, act, sure = false) {
  // beta.2: marking empty happens right away; the message offers "Undo" for a few seconds instead of asking first
  try {
    if (act === "card") return shareCard(s);
    if (act === "color") return openColor(s.product_id);
    if (act === "lock") { if (await lockDialog([s])) showSpool(await api(`api/spools/${s.id}`)); return; }
    if (act === "minstock") { if (await askMinStock(s.product_id, `${s.line} ${cname(s)}`)) render(); return; }
    if (act === "note") {      // OPT-3
      const v = await ask(L("Note for this spool, e.g. where it lies or its batch:"), { title: L("Note"), input: { value: spoolNote(s), placeholder: L("Note") } });
      if (v == null || v === false) return;
      showSpool(await api(`api/spools/${s.id}`, { method: "PATCH", body: { note: v.trim() || null } })); toast(L("Saved")); return;
    }
    if (act === "container") {
      const cur = s.container || "";
      const v = await ask(L("Where does the spool lie? Its storage slot stays the same."), { title: L("Lies in"),
        choices: [...CONTS().map((c) => ({ label: contName(c), value: c.id, ico: contIco(c) })), { label: L("Open"), value: "" }].map((x) => ({ ...x, on: x.value === cur })) });
      if (v === false || v === cur) return;
      const id = v;
      showSpool(await api(`api/spools/${s.id}/container`, { method: "POST", body: { container: id } }));
      toast(L("Saved")); return;
    }
    if (act === "dryer") {
      const h = await ask(L("How many hours does the spool stay in the dryer?"), { title: L("Dry now"), ok: L("Start"),
        input: { type: "text", inputmode: "decimal", value: String(s.dry_hours || 8), suffix: "h" } });
      if (h === null || h === false) return;
      showSpool(await api(`api/spools/${s.id}/dryer`, { method: "POST", body: { hours: h } }));
      toast(L("PixxelSpool tells you when it is done.")); return;
    }
    if (act === "dryerstop") {
      showSpool(await api(`api/spools/${s.id}/dryer`, { method: "POST", body: { hours: 0 } })); return;
    }
    if (act === "delete") {
      if (!await askConfirm(esc(L("Delete {0} permanently?", `${s.line} ${cname(s)}`)) +
        `<span class="dlgnote">${esc(L("Meant for spools added by mistake or given away. Unlike “Empty”, the counter of empty spools does not change and the spool disappears from storage and statistics. A backup is made first."))}</span>`,
        { ok: L("Delete"), danger: true, html: true, title: L("Delete spool") })) return;
      await api(`api/spools/${s.id}`, { method: "DELETE" });
      panel = null; render(); highlight(null); await refresh(); toast(L("Spool deleted"));
      return;
    }
    if (act === "move") {
      const lift = s.in_cabinet ? await askKept(slotById(s.slot_id), s, true) : true;
      if (!lift) return;
      pick = { label: T("pickMove", `${s.line} ${cname(s)}`), swapFor: s, unlocked: lift === "unlock" ? s.slot_id : null, onPick: async (slot, force) => {
        if (lift === "unlock") await api("api/slots/lock", { method: "POST", body: { slots: [s.slot_id], for: null } });
        showSpool(await api(`api/spools/${s.id}/move`, { method: "POST", body: { slot_id: slot, manual: true, force: !!force } }));
        toast(T("movedTo", slot)); } };
      if (view !== "storage") showView("storage");
      return markPick();
    }
    if (act === "weigh") {
      const tare = s.spool_g ?? SET().spool_g_default ?? 250, net = s.weight_g || s.net_g || 1000;
      const noTare = !!s.brand && s.spool_g == null;   // other brands: the empty weight is only known if the user entered it
      // "With spool" (weighed, the empty spool weight is subtracted) or "Filament only" (what is left, e.g. from the slicer)
      let mode = pref("weighMode", "gross");
      const pr = ask(`<span class="seg on-always wmode" role="group"><button type="button" data-wm="gross">${L("With spool")}</button><button type="button" data-wm="net">${L("Filament only")}</button></span>
        <span class="wm-gross">${esc(L("Put the spool on the scale and enter the weight."))}<span class="dlgnote">${esc(L("The empty spool weight is subtracted: {0} g. Full spool: {1} g of filament.", tare, net))}</span>
        ${noTare ? `<span class="dlgnote warnnote">${esc(L("No empty spool weight is set for {0}, so {1} g is assumed. The result can be off by quite a bit.", s.line, tare))}</span>` : ""}</span>
        <span class="wm-net">${esc(L("Enter how much filament is left, e.g. as the slicer shows it."))}<span class="dlgnote">${esc(L("Full spool: {0} g of filament.", net))}</span></span>`,
        { title: `${s.line} ${cname(s)}`, html: true, ok: L("Apply"), input: { type: "number", inputmode: "numeric", placeholder: WUNIT() === "oz" ? "22.6" : L("e.g. 640"), suffix: WSYM() },
          extra: noTare ? [{ label: L("Enter empty spool weight"), value: { tare: true } }] : [] });
      const dlg = document.body.lastElementChild, show = () => {
        dlg.querySelectorAll("[data-wm]").forEach((b) => b.classList.toggle("on", b.dataset.wm === mode));
        dlg.querySelector(".wm-gross").hidden = mode !== "gross"; dlg.querySelector(".wm-net").hidden = mode !== "net";
        const f = dlg.querySelector("#dlginput"); f.placeholder = mode === "net" ? (WUNIT() === "oz" ? "10.5" : L("e.g. 300")) : (WUNIT() === "oz" ? "22.6" : L("e.g. 640")); f.focus();
        const tb = dlg.querySelector("[data-dx]"); if (tb) tb.hidden = mode !== "gross";
      };
      dlg.querySelectorAll("[data-wm]").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); mode = b.dataset.wm; setPref("weighMode", mode); show(); }));
      show();
      const v = await pr;
      if (v?.tare) { editBrandLine(s.line_id); return; }
      if (v == null || !String(v).trim()) return;
      // OPT-8: less than the empty spool weighs: most likely what is left (e.g. from the slicer), not the scale's value
      if (mode === "gross" && outW(v) != null && outW(v) < tare) {
        if (!await ask(L("That is less than the empty spool weighs ({0}). Did you mean “Filament only”?", fmtW(tare)), { title: L("Weigh"), ok: L("Use as filament only") })) return;
        mode = "net";
      }
      const r = await api(`api/spools/${s.id}/weigh`, { method: "POST", body: mode === "net" ? { net_g: outW(v) ?? "" } : { gross_g: outW(v) ?? "" } });
      await refresh(); showSpool(r.spool, null, () => esc(L("Weighed: {0} g left ({1} %).", r.rest_g, r.pct)));
      return;
    }
    if (act === "price") {
      // inline box like the date editor (no browser prompt)
      panel.dateEdit = null;
      panel.priceEdit = { value: s.price != null ? Number(s.price).toFixed(2).replace(".", LANG === "en" ? "." : ",") : "" };
      render(); $("#pricein")?.focus();
      return;
    }
    if (act === "linktag") {
      await api(`api/spools/${s.id}/linktag`, { method: "POST", body: {} });
      const msg = () => `<span class="upbusy"><span class="spin"></span> ${L("Now place the sticker on the reader …")}</span><div class="actions"><button id="linkcancel">${L("Cancel")}</button></div>`;
      const after = () => { const b = $("#linkcancel"); if (b) b.onclick = async () => { await api("api/linktag/cancel", { method: "POST" }); showSpool(s); }; };
      panel = { kind: "spool", spool: s, msg, after }; render();
      clearTimeout(spoolAction.t);
      spoolAction.t = setTimeout(() => { if (panel?.kind === "spool" && panel.spool.id === s.id && panel.msg === msg) { panel.msg = L("No sticker detected. Please try again."); render(); } }, 90000);
      return;
    }
    if (act === "unassign") {
      const r = await api(`api/spools/${s.id}/unassign`, { method: "POST" });
      await refresh(); showSpool(r.spool, null, () => esc(L("Assignment undone.")));
      return;
    }
    if (act === "notmine") {      // linked with the unscanned spool in the reserve, but it is a new one: that one keeps no tag
      const r = await api(`api/spools/${s.id}/notmine`, { method: "POST", body: { tag: panel.tag } });
      await refresh(); showSpool(r, null, () => esc(L("Stored as a new spool on {0}.", tr(r.slot_id || "–"))));
      return;
    }
    if (act === "unlinktag") {
      if (!await askConfirm(L("Remove the sticker tag from this spool? The sticker can then be used for another spool."), { ok: L("Unlink") })) return;
      const r = await api(`api/spools/${s.id}/unlinktag`, { method: "POST" });
      await refresh(); showSpool(r.spool, null, () => esc(L("Tag removed.")));
      return;
    }
    // what "empty" does, before it happens (it can be undone right after, in the message at the bottom)
    if (act === "empty" && SET().ask_empty !== false && !await askEmpty(`<p>${esc(L("The spool then counts as used up:"))}</p><ul class="dlglist">
        ${s.in_cabinet && s.slot_id ? `<li>${esc((() => {
          const lk = overview.slots.find((x) => x.id === s.slot_id)?.lock;      // a locked slot stays kept for its color or line
          return !lk ? L("Its slot {0} becomes free for another spool.", s.slot_id)
            : lk.product ? L("Its slot {0} stays kept for this color: the next spool of it goes there again.", s.slot_id)
            : L("Its slot {0} stays kept for {1}: only spools of this line go there.", s.slot_id, lk.line || s.line);
        })())}</li>` : ""}
        <li>${esc(L("It no longer counts as stock."))}</li>
        <li>${esc(L("Last spool of this color or below the minimum stock? Then it is on the shopping list."))}</li>
        <li>${esc(L("It stays in the statistics and the history."))}</li></ul>${emptyHint(countsEmpty(s) ? 1 : 0)}${NOASK}`,
      { title: L("Mark {0} as empty?", `${s.line} ${cname(s)}`), ok: L("Empty"), danger: true, html: true })) return;
    if (act.startsWith("swapwith:")) {
      const [, oid, force] = act.split(":");
      const res = await api(`api/spools/${s.id}/swapwith`, { method: "POST", body: { other: +oid, force: !!force } });
      // a reserve by its name (tidyTo), not its code
      await refresh(); showSpool(res.spool, null, L("Swapped: this spool now belongs on <b>{0}</b>, the other one on <b>{1}</b>.", esc(tidyTo(res.spool.slot_id)), esc(tidyTo(res.other.slot_id))));
      return;
    }
    const res = await api(`api/spools/${s.id}/${act}`, { method: "POST" });
    if (act === "reserve") { await refresh(); showSpool(res.spool, null, L("To reserve: put the spool on <b>{0}</b>. Slot <b>{1}</b> is now free.", esc(tidyTo(res.spool.slot_id)), esc(res.freed))); return; }
    if (act === "live") { await refresh(); showSpool(res.spool, null, L("To live stock: hang the spool on <b>{0}</b>.", esc(tidyTo(res.spool.slot_id))) + (res.other ? " " + L("The spool that was there goes to <b>{0}</b>.", esc(tidyTo(res.other.slot_id))) : "")); return; }
    if (act === "swap") { await refresh(); showSpool(res.spool, null, L("Swapped: this spool now belongs on <b>{0}</b>, the other one on <b>{1}</b>.", esc(tidyTo(res.spool.slot_id)), esc(tidyTo(res.other.slot_id)))); return; }
    if (act === "empty") {
      // its storage slot, or its reserve: undo puts it back there, not onto a storage slot it had left (AMS)
      const before = s.slot_id && (s.in_cabinet || slotById(s.slot_id)?.kind !== "cabinet") ? s.slot_id : null;
      toast(L("{0} marked as empty", `${s.line} ${cname(s)}`), { label: L("Undo"), run: async () => {
        try {
          // back onto its old slot if that is still free (a reserve always takes it), otherwise PixxelSpool proposes one (like "Put back")
          const sl = before && overview.slots.find((x) => x.id === before);
          const sp = sl && (sl.kind !== "cabinet" || !sl.spools.length)
            ? await api(`api/spools/${s.id}/move`, { method: "POST", body: { slot_id: before } })
            : await api(`api/spools/${s.id}/return`, { method: "POST" });
          await refresh(); showSpool(sp); toast(L("Undone"));
        } catch (e) { toast(tr(e.message)); }
      } });
      const msg = () => T("emptied") + " " + (res.successor
        ? `${esc(T("successor", res.successor.slot_id))}<div class="actions"><button class="primary" id="promote">${esc(T("promote", res.freed_slot))}</button></div>`
        : res.freed_slot ? esc(T("freed", res.freed_slot)) : "");
      const after = () => {
        const b = $("#promote");
        if (b) b.onclick = async () => showSpool(
          await api(`api/spools/${res.successor.id}/move`, { method: "POST", body: { slot_id: res.freed_slot } }), null, T("promoted"));
      };
      panel = { kind: "spool", spool: res.spool, msg, after }; render();
      return;
    }
    showSpool(res); toast(act === "take" ? T("taken") : act === "dried" ? L("Marked as dried") : T("putBack"));
  } catch (e) { toast(e.message); }
}
function showSpool(spool, tag = null, msg = "", note = "") { panel = { kind: "spool", spool, tag, msg, note }; render(); revealPanel(); }
// the spool info sits at the top of the left column: bring it into view when the column was scrolled down
// (Mac: the column scrolls on its own; touch with two columns: it moves with the page)
function revealPanel() {
  const el = $("#panel"), side = el?.closest(".side");
  if (!side || !el.getClientRects().length) return;
  const behavior = CALM.matches ? "auto" : "smooth";
  if (/auto|scroll/.test(getComputedStyle(side).overflowY) && side.scrollHeight > side.clientHeight) { if (side.scrollTop > 0) side.scrollTo({ top: 0, behavior }); return; }
  const top = el.getBoundingClientRect().top, head = $("header")?.getBoundingClientRect().bottom || 0;
  if (top < head) window.scrollBy({ top: top - head - 8, behavior });
}

const lastTyped = {};   // last price typed per line (for several spools of one delivery in a row)
function renderNew(el, p) {
  const pr = p.product, t = p.tag;
  // delivery scan with "all into the reserve" (idea by mohoel): the spare place instead of a free rod
  const toRes = !!(deliv?.reserve && p.in_cabinet && p.reserve_id), slot = toRes ? p.reserve_id : p.slot_id;
  const ord = ordersOf(pr.id)[0];        // #64: price from the order (#69: the one being scanned, else the oldest)
  el.innerHTML = `<div class="head">${sw(pr.hex || pr.colors ? pr : "#" + t.color_rgba.slice(0, 6), "lg")}<div>
    <h3>${title(pr)}</h3><div class="sub">${T("newSpool")} · ${pr.brand ? esc(pr.brand) : "Bambu " + esc(pr.bambu_no ?? "–")}</div></div></div>
    <div class="sub">${p.in_cabinet && !toRes ? T("proposeCab") : p.full ? (p.blocked ? L("The free slots are kept for other colors or materials → reserve") : L("Storage full → reserve")) : T("proposeOverflow")}</div>
    <div class="where">${esc(slot)}</div>
    ${p.swap && !toRes ? `<div class="msg swapmsg">${L("Storage full: {0} ({1}) goes into the reserve {2}, {3} becomes free.", `<b>${esc(p.swap.name)}</b>`,
      esc(Lp(Math.floor(p.swap.days / 30), "{0} month not used", "{0} months not used")), `<b>${esc(p.swap.reserve_id)}</b>`, `<b>${esc(p.swap.slot_id)}</b>`)}</div>` : ""}
    ${p.older && p.in_cabinet && !toRes ? `<div class="msg">${L("An older spool of this color waits in the reserve ({0}). Better put that one on {1} and this new one into the reserve.", `<b>${esc(tr(p.older))}</b>`, `<b>${esc(p.slot_id)}</b>`)}</div>` : ""}
    <div class="spoolopts">${refillSwitch(!!ord?.refill)}</div>
    <label class="pricein"><span class="sub">${L("Price (optional)")}</span><input id="newprice" inputmode="decimal" data-money value="${esc(ord?.price != null ? priceStr(ord.price) : lastTyped[pr.line] || "")}" placeholder="${esc(p.lastPrice != null ? L("last {0}", priceStr(p.lastPrice)) : "–")}"> ${esc(CUR())}</label>
    ${ord?.price != null ? `<p class="sub">${L("Price from your order (shipping and credits included).")}</p>` : ""}
    <div class="actions"><button class="primary" id="store">${T("storeHere")}</button>
      ${p.in_cabinet && p.reserve_id && !toRes ? `<button id="toreserve">${L("To reserve")}</button>` : ""}<button id="other">${T("otherSlot")}</button></div>
    ${p.msg ? `<div class="msg err">${esc(p.msg)}</div>` : ""}${tagDetails(t)}`;
  highlight(slot);
  if (p.lastPrice === undefined) api(`api/prices/last/${pr.id}`).then((r) => { if (panel === p) { p.lastPrice = r.price; const i = $("#newprice"); if (i && r.price != null) i.placeholder = L("last {0}", priceStr(r.price)); } }).catch(() => {});
  const doStore = async (slotId, manual = false, force = false) => {
    // #180: a color of an open order, scanned outside the delivery scan: a spare you had before, or from the order?
    let notOrdered = false, from = ord;
    // BES-1: the order may have been finished or deleted meanwhile (on another device): look again
    if (ord) insights = await api("api/insights").catch(() => insights);
    if (ord && !ordersOf(pr.id).length) from = null;
    else if (ord && !deliv) {
      from = await askWhichOrder(pr.id, { intro: `<p><b>${esc(pr.line)} ${esc(cname(pr))}</b></p>`,
        no: p.seed_slot ? esc(L("If not, it is linked with your unscanned spool on slot {0}.", p.seed_slot)) : "" });
      if (from === null) return;
      notOrdered = !from;
    }
    try {
      let price = ($("#newprice")?.value || "").trim();
      let refill = !!$("#refill")?.checked;
      if (from !== ord) {          // price and refill were only filled in from another order
        if (ord.price != null && price === priceStr(ord.price)) price = "";
        if (refill === !!ord.refill) refill = !!(from && from.refill);
      }
      if (price) lastTyped[pr.line] = price; else delete lastTyped[pr.line];
      const s = await api("api/spools", { method: "POST",
        body: { tag: t, product_id: pr.id, slot_id: slotId, is_refill: refill, price, manual, force, not_ordered: notOrdered, order: from ? from.order || "" : undefined, link: notOrdered && !!p.seed_slot,
          swap: p.swap && slotId === p.swap.slot_id ? p.swap : null } });
      // delivery scan: remember where each spool went, the bar lists it
      if (s.linked) return showSpool(s, t, () => esc(T("linked")), "linkedNote");
      if (deliv && (from?.order || "") === deliv.order) delivWhere(pr.id, s.slot_id || slotId);
      delivStored(s, t); toast(T("storedIn", s.slot_id || slotId));
    } catch (e) { panel.msg = e.message; render(); }
  };
  $("#store").onclick = () => doStore(slot);
  if ($("#toreserve")) $("#toreserve").onclick = () => doStore(p.reserve_id);
  $("#other").onclick = () => { pick = { label: T("pickNew"), product: { ...pr, product_id: pr.id }, onPick: (sid, force) => doStore(sid, sid !== slot, force) }; if (view !== "storage") showView("storage"); markPick(); };
}

// retrofitted sticker tag (NTAG): link it to a spool without a tag
function renderPlain(el, p) {
  const q = (p.q || "").toLowerCase();
  const list = (p.unlinked || []).filter((s) => !q || `${s.line} ${cname(s)} ${s.bambu_no ?? ""} ${s.slot_id ?? ""}`.toLowerCase().includes(q));
  el.innerHTML = `<div class="head"><span class="nfcbadge">NFC</span><div><h3>${L("New sticker tag")}</h3>
    <div class="sub">${L("ID {0}", esc(p.tag.uid))}</div></div></div>
    ${p.msg ? `<div class="msg err">${esc(p.msg)}</div>` : ""}
    ${(p.unlinked || []).length ? `<p>${L("Which spool gets this tag?")}</p>
      <input id="plainq" type="search" placeholder="${esc(L("Search …"))}" value="${esc(p.q || "")}">
      <ul class="plainlist">${list.map((s) => `<li data-id="${s.id}">${sw(s)}<span class="grow">${title(s)}<span class="sub">${esc(s.slot_id ?? "–")}${s.bambu_no ? " · " + esc(s.bambu_no) : ""}</span></span><span class="chev">›</span></li>`).join("") || `<li class="sub">${L("Nothing found")}</li>`}</ul>`
      : `<p class="sub">${L("All spools in storage already have a tag.")}</p>`}
    <p class="sub">${L("Spool missing? Create it under Options → Add spool manually, then place the sticker again.")}</p>`;
  highlight(null);
  const qi = $("#plainq");
  if (qi) qi.oninput = () => { p.q = qi.value; const pos = qi.selectionStart; renderPlain(el, p); const n = $("#plainq"); n.focus(); n.setSelectionRange(pos, pos); };
  el.querySelectorAll(".plainlist li[data-id]").forEach((li) => (li.onclick = async () => {
    try {
      const r = await api(`api/spools/${li.dataset.id}/linktag`, { method: "POST", body: { tag: p.tag } });
      await refresh(); showSpool(r.spool, null, () => esc(L("Tag linked. From now on, just place it on the reader to find this spool.")));
    } catch (e) { p.msg = e.message; renderPlain(el, p); }
  }));
}
function renderUnmapped(el, p) {
  const t = p.tag, hex = "#" + t.color_rgba.slice(0, 6);
  const same = p.candidates.filter((c) => c.line === t.detailed_type);
  const opts = (list) => list.map((c) => `<option value="${c.id}">${esc(c.bambu_no ?? "–")} · ${esc(cname(c))}` +
    `${c.mapped ? ` (${T("alreadyMapped")})` : ""}</option>`).join("");
  el.innerHTML = `<div class="head">${sw(hex, "lg")}<div><h3>${esc(t.detailed_type)}</h3>
    <div class="sub">${hex} · ${T("variant")} ${esc(t.variant_id)}</div></div></div>
    <p>${T("unknownColor")}</p>
    <div class="field">${T("fromStock")}<select id="prod">
      ${same.length ? `<optgroup label="${esc(t.detailed_type)}">${opts(same)}</optgroup>` : ""}
      <optgroup label="${T("allOthers")}">${opts(p.candidates.filter((c) => c.line !== t.detailed_type))}</optgroup>
    </select></div>
    <div class="actions"><button class="primary" id="map">${T("assign")}</button></div>
    <div class="field">${T("orNew")}</div>
    <div class="field">${T("colorName")}<input id="np-name"></div>
    <div class="field">${T("bambuNo")}<input id="np-no" inputmode="numeric"></div>
    <div class="actions"><button id="create">${T("create")}</button></div>
    ${p.msg ? `<div class="msg err">${esc(p.msg)}</div>` : ""}${tagDetails(t)}`;
  highlight(null);
  const send = async (body) => {
    try { handleScan(await api("api/map", { method: "POST", body: { tag: t, ...body } })); }
    catch (e) { panel.msg = e.message; render(); }
  };
  $("#map").onclick = () => send({ product_id: Number($("#prod").value) });
  $("#create").onclick = () => {
    const name = $("#np-name").value.trim();
    if (!name) return toast(T("needName"));
    send({ new_product: { line: t.detailed_type, color_name: name, bambu_no: $("#np-no").value.trim() } });
  };
}

// "Store automatically" in the delivery bar: one spool after the other, each gets its slot when it is its turn
let autoQ = Promise.resolve();
const autoDone = new Map();      // chip -> when it was stored: both sides of a spool scanned quickly are one spool
async function autoStore(tag, product) {
  const s = await api("api/spools", { method: "POST", body: { tag, product_id: product.id, auto: deliv?.reserve ? "reserve" : "slot", prefer: deliv?.order || "" } });
  autoDone.set(tag.tray_uid, Date.now());
  if (deliv) {
    if (deliv.missed) deliv.missed = deliv.missed.filter((m) => m.tag.tray_uid !== tag.tray_uid);
    if ((s.order_id || "") === deliv.order && !deliv.where?.[product.id]?.includes(s.slot_id)) delivWhere(product.id, s.slot_id);
    setPref("deliv", JSON.stringify(deliv));
  }
  insights = await api("api/insights").catch(() => insights);
  delivStored(s, tag);
}
// a spool was stored: its card. Phones stay on the delivery bar, the sheet would cover the storage after every spool
let delivLast = null;
function delivStored(s, tag) {
  if (deliv) delivLast = { id: s.id, slot: s.slot_id, name: cname(s), hex: s.hex, colors: s.colors };
  if (deliv && sheetMode($("#panel"))) { panel = null; render(); highlight(s.slot_id); drawDelivery(); } else showSpool(s, tag);
}
const delivMissing = (pid) => (insights?.shopping?.noted || []).some((x) => x.id === pid && x.state === "ordered" && (x.order || "") === deliv?.order);
// the next spool was scanned before this one was stored: it must not get lost without a word
function missedNew(tag) {
  const p = panel; if (p?.kind !== "new" || p.tag.tray_uid === tag?.tray_uid) return;
  if (!deliv) return toast(L("{0} was not stored. Scan the spool again.", cname(p.product)));
  deliv.missed = [...(deliv.missed || []).filter((m) => m.tag.tray_uid !== p.tag.tray_uid), { tag: p.tag, product: { id: p.product.id, line: p.product.line, name_de: p.product.name_de, name_en: p.product.name_en, color_name: p.product.color_name } }];
  setPref("deliv", JSON.stringify(deliv)); beep(false);
}

function handleScan(r) {
  if (r.kind === "new" && deliv?.auto && !r.proposal.swap) {      // a spool that has to make room first is a question for the user
    const at = Date.now();
    autoQ = autoQ.then(async () => {
      if (autoDone.get(r.tag.tray_uid) >= at) return;        // stored while this scan was waiting
      if (!deliv?.auto || !delivMissing(r.product.id)) return showScan(r);       // not (or no longer) missing from this delivery
      missedNew(r.tag);
      try { await autoStore(r.tag, r.product); } catch (e) { showScan(r); panel.msg = tr(e.message); render(); }
    });
    return;
  }
  showScan(r);
}
function showScan(r) {
  missedNew(r.tag);
  if (deliv?.missed?.length && r.tag) { deliv.missed = deliv.missed.filter((m) => m.tag.tray_uid !== r.tag.tray_uid); setPref("deliv", JSON.stringify(deliv)); }
  pick = null; markPick();
  // tidying up: a scanned spool stays in the list, its step comes to the top with where it goes
  if (TIDY && TIDY_OPEN && (r.kind === "known" || r.kind === "linked") && r.spool) {
    if (TIDY.mode === "empty") { tidyScanEmpty(r.spool); return; }
    const i = tidyStepOf(r.spool.id);
    TIDY.focus = i >= 0 ? r.spool.id : null; tidySave();
    if (i < 0) toast(L("{0} stays where it is.", cname(r.spool)));
    if (view !== "storage") showView("storage");
    drawStorage(); drawSortBar(); tidyShow(); return;
  }
  if (view !== "storage") showView("storage");
  if (r.kind === "known") showSpool(r.spool, r.tag, "", "known");
  else if (r.kind === "linked") showSpool(r.spool, r.tag, () => esc(T("linked")), "linkedNote");
  else if (r.kind === "new") { panel = { kind: "new", tag: r.tag, product: r.product, ...r.proposal }; render(); }
  else if (r.kind === "duplicate") { panel = null; render(); ask(tr(r.msg), { title: title(r.product), noCancel: true, warn: true }); }
  else if (r.kind === "unmapped") { panel = { kind: "unmapped", tag: r.tag, candidates: r.candidates }; render(); }
  else if (r.kind === "plain") { panel = { kind: "plain", tag: r.tag, unlinked: r.unlinked, msg: r.msg ? tr(r.msg) : "" }; render(); }
}

// ------------------------------------------------------------ clicks, search, live updates
document.addEventListener("click", async (e) => {
  const target = e.target.closest("[data-slot], [data-spool]");
  if (!target || !target.closest("#storage, #ams, .pext")) return;
  if (selMode && target.closest("#storage")) {
    const sid = e.target.closest("[data-spool]")?.dataset.spool;
    if (sid) { sel.has(sid) ? sel.delete(sid) : sel.add(sid); markSel(); }
    return;
  }
  if (pick) {
    const slotEl = e.target.closest("[data-slot]");
    if (!slotEl) return;
    const p = pick, sid = slotEl.dataset.slot;
    const other = p.swapFor && slotEl.matches(".slot:not(.free)") && overview.slots.find((x) => x.id === sid)?.spools.find((o) => o.in_cabinet);
    // #131: "Move" a spool from the reserve onto a storage slot while its color already has a place there: ask, as in
    // sort mode (#128), instead of failing with "already in the storage"
    const clash = p.swapFor && !p.swapFor.in_cabinet && colorClash(p.swapFor, sid, other?.id);
    // the spool there sits on the slot locked for its color: it stays unless the lock is lifted
    if (other && p.swapFor && other.id !== p.swapFor.id && !await askKept(slotById(sid), other)) return;
    // a slot locked for something else: ask first (cancelled = stays in pick mode)
    const who = p.swapFor || p.product; let force = who && other?.id !== p.swapFor?.id ? await lockOk(sid, who, other) : false;
    if (force === null) return;
    if (!force && other && other.id !== p.swapFor.id && p.swapFor.slot_id && p.unlocked !== p.swapFor.slot_id) { force = await lockOk(p.swapFor.slot_id, other, p.swapFor.in_cabinet && other.in_cabinet ? p.swapFor : null); if (force === null) return; }
    const fx = force ? ":force" : "";
    if (clash) {
      const a = p.swapFor, v = await askColorClash(a, clash, sid);
      if (!v) return;      // stays in pick mode
      pick = null; markPick();
      try {
        if (v === "swap") await spoolAction(a, "swapwith:" + clash.holder.id);
        else {
          await api(`api/spools/${clash.holder.id}/reserve`, { method: "POST" });
          if (other) await spoolAction(a, "swapwith:" + other.id + fx);
          else await p.onPick(sid, force);
        }
      } catch (err) { toast(tr(err.message)); }
      await refresh();
      return;
    }
    if (other && other.id !== p.swapFor.id) {
      const a = p.swapFor;
      if (!await askConfirm(L("Swap {0} ({1}) and {2} ({3})?", `${a.line} ${cname(a)}`, a.slot_id || "–", `${other.line} ${cname(other)}`, sid),
        { title: L("Place is taken"), ok: L("Swap") })) return;      // stays in pick mode: another slot can be chosen
      pick = null; markPick();
      try { await spoolAction(a, "swapwith:" + other.id + fx); } catch (err) { toast(tr(err.message)); }
      return;
    }
    pick = null; markPick();
    try { await p.onPick(sid, force); } catch (err) { toast(err.message); }
    return;
  }
  const spoolId = e.target.closest("[data-spool]")?.dataset.spool;
  if (spoolId) return showSpool(await api(`api/spools/${spoolId}`));
  const lk = e.target.closest("#storage [data-locked]"), lsl = lk && !SORT.on && slotById(lk.dataset.slot);
  if (lsl?.lock) lockedSlot(lsl);
});
document.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.matches?.("[data-locked]")) { e.preventDefault(); e.target.click(); } });

let searchT;
$("#q").addEventListener("input", () => {
  clearTimeout(searchT);
  searchT = setTimeout(async () => {
    const q = $("#q").value, ul = $("#results");
    if (!q.trim()) { ul.hidden = true; highlight(null); return; }
    const res = await api(`api/search?q=${encodeURIComponent(q)}`);
    const own = res.spools.map((s) => `<li data-id="${s.id}">${sw(s)}<span>${title(s)}
      <span class="sub">${esc(s.bambu_no ?? "")}${s.status === "in_use" ? " · " + T("in_use") : ""}</span></span>
      <span class="loc">${esc(s.slot_id ?? "–")}</span></li>`);
    const miss = res.missing.map((p) => `<li class="miss">${sw(p)}<span>${title(p)}
      <span class="sub">${esc(p.bambu_no ?? "")}</span></span><span class="loc sub">${T("notOwned")}</span></li>`);
    ul.innerHTML = own.concat(miss).join("") || `<li class="sub">${T("nothing")}</li>`;
    ul.hidden = false;
    // only one hit: jump to its slot; several: the user picks one from the list
    if (res.spools.length === 1) highlight(res.spools[0].slot_id, true, res.spools[0].id); else highlight(null);
  }, 150);
});
$("#results").addEventListener("click", async (e) => {
  const li = e.target.closest("li[data-id]");
  if (!li) return;
  $("#results").hidden = true;
  if (view !== "storage") showView("storage");
  showSpool(await api(`api/spools/${li.dataset.id}`));
});
// short placeholder at rest, the full hint while the field has focus
$("#q").addEventListener("focus", () => { $("#q").placeholder = T("searchLong"); sizeSearch(); });
// medium widths: the opened field covers exactly the bar next to it (magnifier up to the end of the tabs)
function sizeSearch() {
  const s = $(".search"), n = $("#nav"), w = n.getBoundingClientRect().right - s.getBoundingClientRect().left;
  if (w > 200) s.style.setProperty("--grp", Math.round(w) + "px");
}
addEventListener("resize", () => sizeSearch());
$("#q").addEventListener("blur", () => { $("#q").placeholder = T("search"); });
// clearing the search (× button or Esc): empty field, no results, no highlighted slot, field closed
function clearSearch() {
  clearTimeout(searchT); $("#q").value = ""; $("#results").hidden = true; $("#qclear").hidden = true; highlight(null); $("#q").blur();
}
$("#q").addEventListener("keydown", (e) => { if (e.key === "Escape") clearSearch(); });
$("#q").addEventListener("input", () => { $("#qclear").hidden = !$("#q").value; });
$("#qclear").addEventListener("pointerdown", (e) => e.preventDefault());   // keep the focus until the click (the field would collapse first)
$("#qclear").onclick = clearSearch;
// Cmd/Ctrl+K or "/" opens the search from anywhere ("/" only when not typing in a field)
const typing = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); $("#q").focus(); return; }
  if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !typing(document.activeElement) && !document.querySelector(".dlgwrap")) {
    e.preventDefault(); $("#q").focus();
  }
});
// arrow keys move through the search results, Enter opens the marked one
$("#q").addEventListener("keydown", (e) => {
  const ul = $("#results"); if (ul.hidden || !["ArrowDown", "ArrowUp", "Enter"].includes(e.key)) return;
  const items = [...ul.querySelectorAll("li[data-id], li.miss")]; if (!items.length) return;
  let i = items.findIndex((li) => li.classList.contains("kbd"));
  if (e.key === "Enter") { if (i >= 0 && items[i].dataset.id) { e.preventDefault(); items[i].click(); } return; }
  e.preventDefault();
  i = e.key === "ArrowDown" ? (i + 1) % items.length : (i <= 0 ? items.length - 1 : i - 1);
  items.forEach((li, k) => li.classList.toggle("kbd", k === i));
  items[i].scrollIntoView({ block: "nearest" });
});

// nothing can be scanned right now: what is missing, and the button to it (Options › NFC reader). null when a reader is ready
function readerGap() {
  const r = overview?.reader, w = overview?.wreaders;
  if (!r || r.status === "ready" || w?.online) return null;
  return w?.paired ? { text: L(w.asleep ? "The wireless reader is asleep. Press its button to wake it." : "The wireless reader is offline."), go: L("Show") }
    : { text: L("No NFC reader is connected."), go: L("Set up") };
}
let gapWas = null;
function setReader(r) {
  const el = $("#reader"), cls = hostKind() === "haapp" && ["missing", "starting"].includes(r.status) ? "" : { ready: "ok", disconnected: "bad", missing: "bad" }[r.status] || "";
  el.textContent = L(I18N.en.reader[r.status] || r.status); el.className = `pill ${cls}`; el.title = tr(r.detail || "");
  const wr = overview?.wreaders;
  const bat = wr?.battery != null ? L("Battery {0} %", wr.battery) + (wr.charging ? " · " + L("charging") : "") + (wr.battery_old ? " · " + L("last known value") : "") : "";
  if (wr?.online) {        // a wireless reader is awake: say so, also when a reader on a cable is ready
    if (r.status === "ready") { el.textContent = L("Readers ready"); el.title = [tr(r.detail || ""), L("Wireless reader ready"), bat].filter(Boolean).join(" · "); }
    else { el.textContent = L("Wireless reader ready"); el.title = bat; }
    el.className = "pill ok";
    const miss = wr.nfc_missing || [];   // firmware 0.5.2: awake, but its NFC module does not answer
    if (miss.length) {
      const hint = [miss.join(", ") + ": " + L("NFC module not found"), L("Check the wires to the NFC module (PN532). The reader keeps looking for it.")].join(" · ");
      if (r.status !== "ready" && miss.length >= wr.online) { el.textContent = L("Wireless reader: NFC module not found"); el.className = "pill bad"; el.title = [hint, bat].filter(Boolean).join(" · "); }
      else el.title = [el.title, hint].filter(Boolean).join(" · ");
    } else if (wr.nfc_shaky?.length) {     // firmware 0.5.4: it answers, but with dropouts
      const hint = wr.nfc_shaky.join(", ") + ": " + L("The wires to the NFC module (PN532) have a loose contact.");
      if (r.status !== "ready" && wr.nfc_shaky.length >= wr.online) { el.textContent = L("Wireless reader: loose contact"); el.className = "pill warn"; el.title = [hint, bat].filter(Boolean).join(" · "); }
      else el.title = [el.title, hint].filter(Boolean).join(" · ");
    }
  } else if (wr?.paired && r.status !== "ready") {   // #126: only wireless readers and they sleep: not an error
    el.textContent = L(wr.asleep ? "Wireless reader asleep" : "Wireless reader offline"); el.title = bat;
    el.className = `pill ${wr.asleep ? "warn" : "bad"}`;
  } else if (bat) el.title = [el.title, bat].filter(Boolean).join(" · ");
  // #104: the battery of the wireless reader right in the status (greyed out: last known value while it sleeps)
  if (wr?.battery != null) el.insertAdjacentHTML("beforeend", ` <span class="pbat ${wr.battery_old ? "old" : ""} ${wr.battery <= 20 && !wr.charging ? "low" : ""}">· ${wr.charging ? "⚡" : ""}${wr.battery} %</span>`);
  if (overview) { overview.reader = { ...overview.reader, ...r }; drawReaderTool(); drawStats(); wizSync(); }
  const gap = readerGap()?.text || "";
  if (gap !== gapWas) { gapWas = gap; if (batch.active) drawBatch(); }
  if (deliv) drawDelivery();
}

function connectLive() {
  const es = new EventSource("api/events");
  es.onmessage = async (m) => {
    const msg = JSON.parse(m.data);
    if (msg.type === "reader") setReader(msg);
    if (msg.type === "wreaders") { if (overview) overview.wreaders = msg; setReader(overview?.reader || {}); drawWreaders(); drawToday(); }
    if (msg.type === "scan") { beep(true); await refresh(); handleScan(msg.result); }
    if (msg.type === "readerror") { beep(false); if (readerTest.on) showTestScan(null, msg.detail); }
    if (msg.type === "testscan") { beep(true); showTestScan(msg.tag); }
    if (msg.type === "toast") { beep(false); toast(tr(msg.text)); }
    // a spool scanned just before went into an AMS slot without a Bambu tag: assigned there by itself
    if (msg.type === "autoassign") {
      toast(L("{0} assigned to {1}.", `${msg.spool.line} ${cname(msg.spool)}`, (msg.printer_name ? `${msg.printer_name} · ` : "") + tr(msg.slot)),   // DRU-5
        { label: L("Undo"), run: async () => {
          try { await api(`api/spools/${msg.spool.id}/unassign`, { method: "POST" }); } catch (e) { toast(tr(e.message)); }   // DRU-3: say why
          await refresh(); } }, 30000);
    }
    if (msg.type === "changed") await refresh();
    if (msg.type === "notices") setBell(msg);
    if (msg.type === "audit") {
      if (msg.last && JSON.stringify(msg.last) !== JSON.stringify(audit.last)) beep(msg.last.kind === "ok");
      // a new scan: a "next slot" still waiting is dropped (the scan decides, the server goes on by itself if it belongs there)
      if (msg.last && JSON.stringify(msg.last) !== JSON.stringify(audit.last)) { auditAuto = true; clearTimeout(auditNext); }
      audit = msg; drawAudit();
    }
    if (msg.type === "batch") {
      const before = batch?.items?.length ?? 0, after = msg.items?.length ?? 0;
      if (msg.active && msg.dup) beep(false); else if (msg.active && after > before) beep(true);
      const fresh = msg.active && !batch?.active;
      batch = msg;
      // started on another device: a preview open here ends (the storage shows the real slots again, the new spools
      // of a bulk inventory wait in the reserve)
      if (fresh && SORT.on && (SORT.target || !sortMoved().length)) await sortEnd(false);
      drawBatch(); if (msg.dup) toast(T("batchDup"));
    }
  };
  es.onerror = () => setReader({ status: "disconnected", detail: T("offline") });
  // connected again (server restart, update): the stock check may have changed while this page heard nothing
  es.onopen = async () => {
    const was = audit.active;
    try { audit = await api("api/audit"); } catch (e) { return; }
    if (was && !audit.active && auditReport) auditReport = false;
    if (was && !audit.active) toast(L("The stock check was ended."));
    drawAudit();
  };
}

$("#logfold").onclick = () => { logOpen = !logOpen; setPref("logOpen", logOpen ? "1" : "0"); foldTo($("#logwrap"), logOpen); };
$("#logwrap").classList.toggle("open", logOpen);
document.addEventListener("click", (e) => { const b = e.target.closest(".cabmode [data-mode], #viewtool [data-mode]"); if (b) {
  // "Grid" next to a small cabinet keeps the compact/detail choice of the wide cabinets
  cabMode = b.dataset.mode === "compact" && b.closest(".nodetail") ? (cabMode === "list" ? pref("cabGrid", "compact") : cabMode) : b.dataset.mode; setPref("cabMode", cabMode); if (cabMode !== "list") setPref("cabGrid", cabMode); drawStorage();
  if (panel?.kind === "spool") highlight(panel.spool.slot_id, true, panel.spool.id); } });   // the chosen spool stays chosen, scrolled into view
// ------------------------------------------------------------ scan sound
// played as an <audio> WAV so iOS plays it even with the mute switch on and after locking.
// Small synth: each note is a soft sine with a few partials, a 3 ms attack, an exponential decay and a light echo.
function toneWav(notes, { len, gain = 0.9, echo = 0.12, echoGain = 0.22 }) {
  const rate = 44100, n = Math.ceil(rate * len), buf = new Float32Array(n);
  for (const { f, t, d, decay = 9, parts = [[1, 1]], glide = 0, drive = 0, amp = 1 } of notes) {
    const s0 = Math.floor(t * rate), m = Math.floor(d * rate);
    let ph = 0;
    for (let i = 0; i < m && s0 + i < n; i++) {
      const x = i / rate, env = Math.min(1, x / 0.003) * Math.exp(-x * decay) * Math.min(1, (m - i) / (rate * 0.02));
      ph += 2 * Math.PI * f * (1 + glide * Math.exp(-x * 60)) / rate;     // a tiny pitch drop at the start: a soft "tap"
      let v = 0; for (const [k, a] of parts) v += a * Math.sin(ph * k);
      if (drive) v = Math.tanh(v * (1 + drive)) / Math.tanh(1 + drive);    // a little warmth, so small speakers carry low notes
      buf[s0 + i] += amp * env * v;
    }
  }
  const e = Math.floor(echo * rate);
  if (echoGain) for (let i = n - 1; i >= e; i--) buf[i] += buf[i - e] * echoGain;
  const peak = Math.max(...buf.map(Math.abs)) || 1, data = new DataView(new ArrayBuffer(44 + n * 2));
  const str = (o, t) => [...t].forEach((c, i) => data.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); data.setUint32(4, 36 + n * 2, true); str(8, "WAVEfmt "); data.setUint32(16, 16, true);
  data.setUint16(20, 1, true); data.setUint16(22, 1, true); data.setUint32(24, rate, true); data.setUint32(28, rate * 2, true);
  data.setUint16(32, 2, true); data.setUint16(34, 16, true); str(36, "data"); data.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) data.setInt16(44 + i * 2, Math.max(-1, Math.min(1, buf[i] / peak * gain)) * 32767, true);
  return URL.createObjectURL(new Blob([data], { type: "audio/wav" }));
}
const BELL = [[1, 1], [2, 0.18], [3.01, 0.06]];   // bright, glassy
const MARIMBA = [[1, 1], [3.93, 0.22], [9.9, 0.04]];   // warm, wooden
const SOUND = {
  // read ok: two quick rising notes, D6 – A6, like a modern "done"
  ok: () => toneWav([{ f: 1175, t: 0, d: 0.22, decay: 16, parts: BELL, glide: 0.02 }, { f: 1760, t: 0.07, d: 0.45, decay: 9, parts: BELL, glide: 0.02 }], { len: 0.62 }),
  // error: two short, round falling notes, no buzz
  err: () => toneWav([{ f: 466, t: 0, d: 0.16, decay: 14, parts: [[1, 1], [2, 0.35], [3, 0.12]], drive: 0.8 },
    { f: 349, t: 0.13, d: 0.32, decay: 10, parts: [[1, 1], [2, 0.35], [3, 0.12]], drive: 0.8 }], { len: 0.55, gain: 0.85, echoGain: 0 }),
  // notification: a warm wooden double knock on one note (A5), lower and rounder than "ok", neither rising nor falling
  note: () => toneWav([{ f: 880, t: 0, d: 0.4, decay: 11, parts: MARIMBA }, { f: 880, t: 0.17, d: 0.5, decay: 9, amp: 0.8, parts: MARIMBA }],
    { len: 0.85, gain: 0.8, echo: 0.21, echoGain: 0.18 }),
};
const sounds = { ok: new Audio(SOUND.ok()), err: new Audio(SOUND.err()), note: new Audio(SOUND.note()) };
Object.values(sounds).forEach((a) => { a.preload = "auto"; a.setAttribute("playsinline", ""); });
try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch (e) {}
let audioUnlocked = false;
function unlockAudio() {   // iOS only allows sound after a touch – play it muted once
  if (audioUnlocked) return;
  audioUnlocked = true;
  for (const a of Object.values(sounds)) {
    a.muted = true;
    a.play().then(() => { a.pause(); a.currentTime = 0; a.muted = false; }).catch(() => { a.muted = false; audioUnlocked = false; });
  }
}
["pointerdown", "touchend", "click", "keydown"].forEach((ev) => document.addEventListener(ev, unlockAudio, { passive: true }));
function beep(ok, force = false) {
  if (!force && pref("sound", "on") !== "on") return Promise.resolve();
  const a = sounds[ok === "note" ? "note" : ok ? "ok" : "err"];   // true, false or "note"
  try { a.pause(); a.currentTime = 0; a.volume = 1; a.muted = false; return a.play(); } catch (e) { return Promise.reject(e); }
}
$("#soundtest").onclick = () => {
  beep(true, true).then(() => { $("#soundinfo").textContent = L("Sound played. Heard nothing? Check your device's volume and whether it is muted."); })
    .catch((e) => { $("#soundinfo").textContent = L("The browser blocks the sound:") + " " + (e && (e.name + " " + e.message)); });
};
document.querySelectorAll("[data-sound]").forEach((b) => (b.onclick = () => {
  setPref("sound", b.dataset.sound); unlockAudio(); markSound(); if (b.dataset.sound === "on") setTimeout(() => beep(true), 50);
}));
function markSound() { document.querySelectorAll("[data-sound]").forEach((b) => b.classList.toggle("on", b.dataset.sound === pref("sound", "on"))); }
markSound();

// ------------------------------------------------------------ shopping list, drying, usage
// (for href="…": escaped; a shop link typed in by hand without http(s) gets https://, never another scheme)
const shopUrl = (p) => esc(p.brand
  ? (p.shop_url ? (/^https?:\/\//i.test(p.shop_url) ? p.shop_url : "https://" + p.shop_url.replace(/^[a-z][\w+.-]*:\/*/i, ""))
    : "https://www.google.com/search?q=" + encodeURIComponent(`${p.line} ${p.color_name || ""} filament`))
  : `https://${STORE()}.store.bambulab.com/search?q=` + encodeURIComponent(`${p.line} ${p.name_en || p.color_name || ""}`));
// #58/#62: status of a listed color (only a note for you) and "buy as refill"
const SHOP_STATES = () => [["", L("Noted")], ["cart", L("In cart")], ["ordered", L("Ordered")], ["soldout", L("Out of stock")]];
const stateSel = (p, attr) => `<select class="stsel st-${p.state || "open"}" ${attr}="${p.id}" aria-label="${esc(L("Status"))}" title="${esc(L("Status"))}">${
  SHOP_STATES().map(([v, l]) => `<option value="${v}"${(p.state || "") === v ? " selected" : ""}>${esc(v === "ordered" && p.parcel ? L("Shipped") : l)}</option>`).join("")}</select>`;   // #121: in a parcel = shipped
// beta.15: only with a spool -> no refill button; only as a refill -> always on
const refillBtn = (p, attr) => p.sold_as === "spool" ? "" : p.sold_as === "refill" ? `<button class="small rfl on" disabled aria-pressed="true" title="${esc(L("Bambu Lab sells this color only as a refill."))}">✓ ${L("Refill")}</button>` : `<button class="small rfl${p.refill ? " on" : ""}" ${attr} aria-pressed="${p.refill ? "true" : "false"}" title="${esc(L("Buy as refill (no spool)"))}">${p.refill ? "✓ " : ""}${L("Refill")}</button>`;
// #69: a color can be on the list once not ordered yet and once per order; openOf is the one not ordered yet
const openOf = (pid) => insights?.shopping?.noted?.find((x) => x.id === pid && x.state !== "ordered");
const orderedOf = (pid) => (insights?.shopping?.noted || []).filter((x) => x.id === pid && x.state === "ordered").reduce((a, x) => a + (x.qty || 1), 0);
// "+N to the shopping list": what is still missing to the minimum, spools already ordered count as there (as for "below minimum"); at least one
const needOf = (p) => Math.max(1, wantOf(p) - p.owned - orderedOf(p.id));
// #70: one status per color for the catalog: shipped > ordered > in cart > on the list > out of stock
function catState(pid) {
  const es = (insights?.shopping?.noted || []).filter((x) => x.id === pid);
  if (!es.length) return "";
  if (es.some((x) => x.state === "ordered" && x.parcel)) return "shipped";
  if (es.some((x) => x.state === "ordered")) return "ordered";
  const o = es.find((x) => x.state !== "ordered");
  return o.state === "cart" ? "cart" : o.state === "soldout" ? "soldout" : "list";
}
const notedLabel = (pid) => ({ shipped: L("shipped"), ordered: L("ordered"), cart: L("in cart"), soldout: L("out of stock") })[catState(pid)] || L("on the list");
const chipP = (p, extra = "", unnote = false, note = false) => `<li${unnote ? ` data-k="${p.id}${p.state === "ordered" ? "-" + esc(p.order || "") : ""}"` : ""}${unnote && p.state ? ` class="st-${p.state}"` : ""}${unnote && p.state === "ordered" ? ` data-o="${esc(p.order || "")}"` : ""}>${sw(p)}<span class="grow">${esc(p.line)} ${esc(cname(p))} <span class="sub">${esc(p.bambu_no ?? "")}${extra}</span></span>
  ${p.discontinued ? `<span class="discmark" title="${esc(L("Bambu Lab no longer sells this color"))}">${L("no longer available")}</span>` : `<a class="btn small" href="${shopUrl(p)}" target="_blank" rel="noopener">${L("Shop")}</a>`}${unnote ? refillBtn(p, `data-refill="${p.id}"`) + stateSel(p, "data-state") : ""}${unnote ? `<span class="qty" role="group" aria-label="${esc(L("Number of spools"))}"><button class="small" data-qty="${p.id}" data-d="-1" title="${esc(p.qty > 1 ? L("One less") : L("Remove from shopping list"))}" aria-label="${esc(p.qty > 1 ? L("One less") : L("Remove from shopping list"))}">${p.qty > 1 ? "−" : "×"}</button><b>${p.qty || 1}</b><button class="small" data-qty="${p.id}" data-d="1" title="${esc(L("One more"))}" aria-label="${esc(L("One more"))}">+</button></span>` : ""}${note ? `<button class="small" data-note="${p.id}" title="${esc(L("Add to shopping list"))}" aria-label="${esc(L("Add to shopping list"))}">+</button>` : ""}</li>`;
// FLIP: remember where keyed rows are before a redraw, then let them glide from there to their new place;
// the row that travels furthest is lifted above the others, new rows fade in
function flipKeep(root, sel) { const m = new Map(); root?.querySelectorAll(sel).forEach((el) => m.set(el.dataset.k, el.getBoundingClientRect())); return m; }
function flipPlay(root, sel, before) {
  if (CALM.matches || !before.size || !root) return;
  const moves = [];
  root.querySelectorAll(sel).forEach((el) => {
    const a = before.get(el.dataset.k);
    if (!a) return el.animate([{ opacity: 0, transform: "scale(.97)" }, { opacity: 1, transform: "none" }], { duration: 320, easing: "ease-out" });
    const b = el.getBoundingClientRect(), dx = a.left - b.left, dy = a.top - b.top;
    if (Math.abs(dx) >= 1 || Math.abs(dy) >= 1) moves.push({ el, dx, dy });
  });
  const far = moves.reduce((m, x) => (!m || Math.abs(x.dy) > Math.abs(m.dy) ? x : m), null);
  for (const { el, dx, dy } of moves) {
    const lift = el === far.el && Math.abs(dy) > el.offsetHeight * 1.2;
    if (lift) { el.classList.add("fliplift"); setTimeout(() => el.classList.remove("fliplift"), 560); }
    el.animate(lift ? [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: `translate(${dx / 2}px, ${dy / 2}px) scale(1.025)`, offset: .45 }, { transform: "none" }]
      : [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: lift ? 560 : 420, easing: "cubic-bezier(.25,.8,.25,1)" });
  }
}
const isNoted = (pid) => !!insights?.shopping?.noted?.some((p) => p.id === pid);
async function setNoted(pid, on) {
  try { insights = await api("api/shoplist", { method: "POST", body: { product_id: pid, on } }); drawInsights(); drawCatalog();
        toast(L(on ? "Added to the shopping list" : "Removed from the shopping list")); }
  catch (e) { toast(e.message); }
}
// minimum stock per color (Options › shopping list): below it the color goes on the shopping list
const minStock = (pid) => +(SET().min_stock?.[String(pid)] || 0);
async function askMinStock(pid, name) {
  const cur = minStock(pid);
  const v = await ask(L("How many spools of {0} do you always want to have? Below that number the color goes on the shopping list. 0 = only when the last spool is used up.", name),
    { input: { inputmode: "numeric", value: String(cur) }, ok: L("Save"), title: L("Minimum stock") });
  if (v === null) return false;
  const n = parseInt(String(v).trim() || "0", 10);
  if (isNaN(n) || n < 0 || n > 99) { toast(L("Please enter a number from 0 to 99.")); return false; }
  try { insights = await api("api/minstock", { method: "POST", body: { product_id: pid, n } }); await refresh(); toast(L("Saved")); return true; }
  catch (e) { toast(e.message); return false; }
}
// folds glide open and shut instead of jumping: the box's height follows, the new content fades in.
// While it shrinks the content stays; a fold tapped again mid-way first jumps to the end of the last glide.
// beta.1: no height animation any more. Animating the height moves every glass card below the fold on each
// frame, and WebKit (the Mac app, Safari) has to blur them again each time: the fold stuttered. Now the box
// takes its new size at once; opening fades the new content in (fadeInParts), closing first fades the
// content out (parts) and then collapses.
function slideHeight(el, h0, h1, done, parts = []) {
  el._foldEnd?.();
  const list = parts.filter((x) => x?.animate);
  if (h1 >= h0 - 2 || CALM.matches || !el.isConnected || !list.length) { done?.(); return; }
  const anims = list.map((x) => x.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(-4px)" }],
    { duration: 140, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards" }));
  const end = () => { if (el._foldEnd !== end) return; el._foldEnd = null; done?.(); anims.forEach((x) => x.cancel()); };
  el._foldEnd = end; anims[0].onfinish = end;
}
function fadeInParts(parts) {
  if (CALM.matches) return;
  parts.forEach((x, i) => x?.animate?.([{ opacity: 0, transform: "translateY(-6px)" }, { opacity: 1, transform: "none" }],
    { duration: 300, delay: 40 + i * 30, easing: "cubic-bezier(.2,.8,.3,1)", fill: "backwards" }));
}
// a box that shows its body with a class (AMS, climate, shopping list, options …)
function foldTo(box, open, cls = "open") {
  if (!box) return;
  box._foldEnd?.();
  if (box.classList.contains(cls) === open) return;
  if (CALM.matches || !box.getClientRects().length) { box.classList.toggle(cls, open); return; }
  const h0 = box.getBoundingClientRect().height;
  box.classList.toggle(cls, open);
  const h1 = box.getBoundingClientRect().height;
  if (!open) box.classList.add(cls);
  const parts = [...box.querySelectorAll(":scope > .foldbody, :scope > ul, :scope > #log")];
  slideHeight(box, h0, h1, () => { if (!open) box.classList.remove(cls); }, parts);
  if (open) fadeInParts(parts);
}
// <details> the same way (hotend rack, external spools, serial number, help texts …)
document.addEventListener("click", (e) => {
  const sm = e.target.closest("summary"), d = sm?.parentElement;
  if (!d || d.tagName !== "DETAILS" || d.querySelector(":scope > summary") !== sm || CALM.matches) return;
  const ctl = e.target.closest("a, button, input, select, label");
  if (ctl && sm.contains(ctl)) return;
  e.preventDefault();
  d._foldEnd?.();
  const h0 = d.getBoundingClientRect().height, open = !d.open;
  d.open = open;
  const h1 = d.getBoundingClientRect().height;
  if (!open) d.open = true;
  const parts = [...d.children].filter((x) => x !== sm);
  slideHeight(d, h0, h1, () => { if (!open) d.open = false; }, parts);
  if (open) fadeInParts(parts);
});
function foldHead(id, title, sum, open) {
  return `<h3 class="fold" id="${id}">${title} <span class="sub foldsum">${sum}</span><span class="chev">›</span></h3>`;
}
// #172: Bambu Lab volume discount (Options › Shopping): steps from n spools, counted per line or over all lines
const bulkCfg = () => ({ on: false, per: "line", tiers: [], skip: [], add: [], ...(SET().bulk || {}) });
// lines with the shop's volume discount (as listed in the store), changed by hand with skip/add
const bulkLine = (line, c = bulkCfg()) => (insights?.shopping?.bulk_lines || []).includes(line) ? !c.skip.includes(line) : (c.add || []).includes(line);
const bulkOn = (line, brand) => { const c = bulkCfg(); return c.on && !brand && !!line && bulkLine(line, c); };
// the shop counts all discounted spools of an order together, lines may be mixed
const bulkKey = () => "*";
const bulkRate = (n) => bulkCfg().tiers.reduce((r, t) => n >= t.n ? t.pct : r, 0);
const bulkNext = (n) => bulkCfg().tiers.find((t) => t.n > n) || null;
const nIn = (i, n) => `<input data-bn="${i}" type="number" min="1" max="999" inputmode="numeric" value="${n}">`;
function drawBulk(draft) {
  const box = $("#bulkbox"); if (!box) return;
  const c = draft || JSON.parse(JSON.stringify(bulkCfg()));
  const lines = [...new Set((products || []).filter((p) => !p.brand && !p.discontinued).map((p) => p.line))].sort();
  box.innerHTML = `<div class="optrow"><label class="chk"><input type="checkbox" id="bulkOn" ${c.on ? "checked" : ""}> ${L("Volume discount is on")}</label></div>
    <div class="bulktiers">${c.tiers.map((t, i) => `<span class="inline">${L("from {0} spools", nIn(i, t.n))} <input data-bp="${i}" inputmode="decimal" value="${String(t.pct).replace(".", ",")}"> % <button class="small" data-bdel="${i}" aria-label="${esc(L("Remove"))}">×</button></span>`).join("")}
      <button class="small" id="bulkAdd">+ ${L("Step")}</button></div>
    <details class="bulklines"><summary>${L("Lines with discount")} <span class="sub">${esc(L("{0} of {1}", lines.filter((l) => bulkLine(l, c)).length, lines.length))}</span></summary>
      <p class="sub">${L("Not every line is part of a sale. Ticked: the lines with volume discount in the Bambu Lab store.")}</p>
      <div class="bulkgrid">${lines.map((l) => `<label class="chk"><input type="checkbox" data-bl="${esc(l)}" ${bulkLine(l, c) ? "checked" : ""}> ${esc(l)}</label>`).join("")}</div></details>
    <div class="actions"><button class="small" id="bulkReset">${L("Current Bambu Lab steps")}</button><span class="grow"></span><button class="primary" id="bulkSave">${L("Save")}</button></div>`;
  const read = () => ({ on: $("#bulkOn").checked, per: "all",
    tiers: c.tiers.map((t, i) => ({ n: parseInt(box.querySelector(`[data-bn="${i}"]`).value, 10) || 0, pct: parseFloat(String(box.querySelector(`[data-bp="${i}"]`).value).replace(",", ".")) || 0 })),
    ...bulkPick() });
  const bulkPick = () => { const std = insights?.shopping?.bulk_lines || [], bl = [...box.querySelectorAll("[data-bl]")];
    return { skip: bl.filter((x) => !x.checked && std.includes(x.dataset.bl)).map((x) => x.dataset.bl), add: bl.filter((x) => x.checked && !std.includes(x.dataset.bl)).map((x) => x.dataset.bl) }; };
  $("#bulkAdd").onclick = () => { const d = read(); const last = d.tiers[d.tiers.length - 1]; d.tiers.push({ n: (last?.n || 0) + 2, pct: Math.min(99, (last?.pct || 0) + 5) }); drawBulk(d); };
  box.querySelectorAll("[data-bdel]").forEach((b) => (b.onclick = () => { const d = read(); d.tiers.splice(+b.dataset.bdel, 1); drawBulk(d); }));
  $("#bulkReset").onclick = () => drawBulk({ ...read(), tiers: [{ n: 4, pct: 25 }, { n: 6, pct: 35 }, { n: 10, pct: 43 }, { n: 14, pct: 47 }] });
  $("#bulkSave").onclick = async () => { await saveSettings({ bulk: read() }); drawBulk(); drawInsights(); };
}
// shopping list: how many spools are missing for the next step (counts what is noted and not ordered yet)
function bulkHint(list) {
  if (!bulkCfg().on) return "";
  const cnt = {};
  for (const p of list) if (p.state !== "ordered" && p.state !== "soldout" && bulkOn(p.line, p.brand)) cnt[bulkKey(p.line)] = (cnt[bulkKey(p.line)] || 0) + (p.qty || 1);
  const pctT = (x) => String(x).replace(".", ",");
  const out = Object.entries(cnt).map(([k, n]) => ({ k, n, now: bulkRate(n), next: bulkNext(n) })).filter((x) => x.next || x.now)
    .sort((a, b) => (a.next ? a.next.n - a.n : 99) - (b.next ? b.next.n - b.n : 99)).slice(0, 3)
    .map((x) => { const who = x.k === "*" ? "" : x.k + ": ";
      return esc(who + (x.next ? L("{0} more for {1} % off", x.next.n - x.n, pctT(x.next.pct)) + (x.now ? " " + L("(now {0} %)", pctT(x.now)) : "") : L("{0} % off", pctT(x.now)))); });
  return out.length ? `<span class="sub bulkhint">${out.join(" · ")}</span>` : "";
}
// #64: record a shop order: which listed colors, how many, shop price per spool, shipping and Bambu Lab credits.
// Shipping and credits are shared out by price; the result is filled in when the new spools are scanned.
function orderDialog() {
  const all = (insights?.shopping?.noted || []).filter((p) => p.state !== "ordered" && p.state !== "soldout");
  if (!all.length) return;
  const inCart = all.some((p) => p.state === "cart");
  const num = (v) => { const n = parseFloat(String(v || "").replace(",", ".")); return isFinite(n) ? n : 0; };
  const wrap = document.createElement("div"); wrap.className = "dlgwrap";
  wrap.innerHTML = `<div class="dlg orderdlg" role="dialog" aria-modal="true"><h3>${L("Record an order")}</h3>
    <p class="sub">${L("What you just ordered at Bambu Lab. The price per spool, with shipping and credits shared out, is filled in when you scan the new spools.")}</p>
    <ul class="shop orditems">${all.map((p) => `<li data-oi="${p.id}" data-line="${esc(p.line)}" data-uvp="${p.uvp ?? ""}" data-uvpr="${p.uvp_refill ?? ""}" data-brand="${p.brand ? 1 : ""}">
      <label class="ordchk"><input type="checkbox" ${!inCart || p.state === "cart" ? "checked" : ""}>${sw(p)}<span class="grow">${esc(p.line)} ${esc(cname(p))}<span class="sub"> ${esc(p.bambu_no ?? "")}</span></span></label>
      <span class="ordf"><button class="small rfl${p.refill ? " on" : ""}" data-orf aria-pressed="${p.refill ? "true" : "false"}"${p.sold_as === "spool" ? " hidden" : p.sold_as === "refill" ? " disabled" : ""}>${p.refill ? "✓ " : ""}${L("Refill")}</button>
      <input class="oq" inputmode="numeric" value="${p.qty || 1}" aria-label="${esc(L("Number of spools"))}"><span class="sub">${esc(L("pcs."))}</span>
      <input class="op" inputmode="decimal" data-money data-auto="1" data-unit="${p.price_hint ?? ""}" data-unitr="${p.price_hint_refill ?? ""}" value="${esc(((u) => u != null ? priceStr(u * (p.qty || 1)) : "")(p.refill && p.price_hint_refill != null ? p.price_hint_refill : p.price_hint))}" placeholder="–" aria-label="${esc(L("Price for this line"))}"><span class="sub">${esc(CUR())}</span><span class="obulk" hidden></span></span>
      <span class="ordgrip" title="${esc(L("Hold and drag to sort like your order"))}" aria-hidden="true"><svg viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg></span></li>`).join("")}</ul>
    <p class="sub ordhint">${L("Enter the price per line as in the Bambu Lab cart (for 2 spools the price of both, with volume discount).")}</p>
    <div class="ordgrid">
      <label><span class="sub">${L("Shipping")}</span><span class="inline"><input id="oShip" inputmode="decimal" data-money value="0,00"> ${esc(CUR())}</span></label>
      <label><span class="sub">${L("Credits used")}</span><input id="oUsed" inputmode="numeric" value="0"></label>
      <label><span class="sub">${L("Credits earned")}</span><input id="oEarn" inputmode="numeric" value="0"></label>
    </div>
    <div class="ordsum" id="oSum"></div>
    <div class="actions"><span class="grow"></span><button data-ox>${L("Cancel")}</button><button class="primary" data-ook>${L("Save order")}</button></div></div>`;
  document.body.append(wrap);
  requestAnimationFrame(() => wrap.classList.add("in"));
  const rows = () => [...wrap.querySelectorAll("[data-oi]")].map((li) => ({ li, id: +li.dataset.oi, on: li.querySelector("input[type=checkbox]").checked,
    qty: Math.max(1, Math.min(99, parseInt(li.querySelector(".oq").value, 10) || 1)), total: li.querySelector(".op").value.trim(),
    refill: li.querySelector("[data-orf]").classList.contains("on") }));
  // #172: volume discount: prices nobody typed are the list price minus the step reached (per line or over all lines)
  const applyBulk = () => {
    const c = bulkCfg(), rs = rows(), cnt = {};
    for (const x of rs) if (x.on && bulkOn(x.li.dataset.line, x.li.dataset.brand)) cnt[bulkKey(x.li.dataset.line)] = (cnt[bulkKey(x.li.dataset.line)] || 0) + x.qty;
    for (const x of rs) {
      const tag = x.li.querySelector(".obulk"), on = x.on && bulkOn(x.li.dataset.line, x.li.dataset.brand);
      const pct = on ? bulkRate(cnt[bulkKey(x.li.dataset.line)] || 0) : 0;
      tag.hidden = !pct; tag.textContent = pct ? `−${String(pct).replace(".", ",")} %` : "";
      // refills have their own list price (3 € less at Bambu Lab)
      const op = x.li.querySelector(".op"), uvp = parseFloat(x.refill ? x.li.dataset.uvpr : x.li.dataset.uvp);
      if (!op.dataset.auto) continue;
      if (c.on && on && uvp > 0) op.value = priceStr(uvp * x.qty * (1 - pct / 100));
      else if ((x.refill && op.dataset.unitr !== "" ? op.dataset.unitr : op.dataset.unit) !== "") op.value = priceStr(+(x.refill && op.dataset.unitr !== "" ? op.dataset.unitr : op.dataset.unit) * x.qty);
    }
  };
  const sum = () => {
    applyBulk();
    const r = rows().filter((x) => x.on), sub = r.reduce((a, x) => a + num(x.total), 0), ship = num($("#oShip").value), used = credInt($("#oUsed").value);
    const earn = credInt($("#oEarn").value), cr = +SET().credits || 0, n = r.reduce((a, x) => a + x.qty, 0);
    $("#oSum").innerHTML = `<span>${L("Subtotal")}</span><b>${money(sub)}</b><span>${L("Shipping")}</span><b>${money(ship)}</b>
      <span>${L("Credits")}</span><b>${used ? "−" : ""}${money(used / 100)}</b><span class="tot">${L("Total")}</span><b class="tot">${money(Math.max(0, sub + ship - used / 100))}</b>
      <span class="sub span2">${esc(Lp(n, "{0} spool", "{0} spools"))} · ${L("credits afterwards: {0}", Math.max(0, cr - used).toLocaleString(NUMLOC()))}${earn ? " · " + esc(L("+{0} 14 days after delivery", earn.toLocaleString(NUMLOC()))) : ""}</span>`;
    wrap.querySelector("[data-ook]").disabled = !r.length;
  };
  const close = () => { document.removeEventListener("keydown", key, true); wrap.classList.remove("in"); setTimeout(() => wrap.remove(), 180); };
  const key = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } };
  document.addEventListener("keydown", key, true);
  wrap.oninput = (e) => {
    // a price nobody typed follows the number of spools; once typed, it stays as typed
    if (e.target.matches(".op")) delete e.target.dataset.auto;
    if (e.target.matches(".oq")) { const op = e.target.closest("li").querySelector(".op");
      if (op.dataset.auto && op.dataset.unit !== "") op.value = priceStr(+op.dataset.unit * (parseInt(e.target.value, 10) || 1)); }
    sum();
  };
  wrap.onchange = sum;
  // #68: sort the lines like the order in the shop: hold the grip at the end of a line and drag (mouse, touch, pen)
  const ul = wrap.querySelector(".orditems");
  ul.addEventListener("pointerdown", (e) => {
    const grip = e.target.closest(".ordgrip"); if (!grip) return;
    e.preventDefault();
    const li = grip.closest("li"); li.classList.add("dragging");    // no pointer capture: moving the line in the DOM would drop it
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      const sibs = [...ul.children].filter((x) => x !== li);
      const after = sibs.find((x) => { const r = x.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; });
      if (after) { if (li.nextElementSibling !== after) ul.insertBefore(li, after); } else if (ul.lastElementChild !== li) ul.append(li);
      const box = wrap.querySelector(".dlg"), r = box.getBoundingClientRect();     // scroll the dialog near its edges
      if (ev.clientY < r.top + 40) box.scrollTop -= 12; else if (ev.clientY > r.bottom - 40) box.scrollTop += 12;
    };
    const up = (ev) => { if (ev.pointerId !== e.pointerId) return; li.classList.remove("dragging");
      // keep the order for next time (and in the shopping list)
      api("api/shoplist/order", { method: "POST", body: { ids: [...ul.children].map((x) => +x.dataset.oi) } }).then((r) => { insights = r; drawInsights(); }).catch(() => {}); removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", up); };
    addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", up);
  });
  wrap.onclick = async (e) => {
    if (e.target === wrap || e.target.closest("[data-ox]")) return close();
    const rf = e.target.closest("[data-orf]");
    if (rf) { const on = !rf.classList.contains("on"); rf.classList.toggle("on", on); rf.setAttribute("aria-pressed", on); rf.textContent = (on ? "✓ " : "") + L("Refill"); sum(); return; }
    if (!e.target.closest("[data-ook]")) return;
    const items = rows().filter((x) => x.on).map(({ id, qty, total, refill }) => ({ id, qty, total, refill }));
    if (parseFloat($("#oUsed").value.replace(",", ".")) > 0) await creditsInfo();
    try {
      const res = await api("api/orders", { method: "POST", body: { items, shipping: $("#oShip").value.trim(), credits_used: $("#oUsed").value.trim(), credits_earned: $("#oEarn").value.trim() } });
      insights = res; close(); await refresh(); toast(L("Order saved: {0}", money(res.order.total))); spaceInfo();
    } catch (err) { toast(tr(err.message)); }
  };
  sum();
}
// credits used in an order: once explain how they lower the price of each spool (until "don't show again")
async function creditsInfo() {
  if (pref("creditsInfoOff", "") === "1") return;
  const off = await noteOnce(`<p>${esc(L("Bambu Lab takes the credits off the total of the order. PixxelSpool shares this discount out over all spools by their price, so each spool gets the price you really paid."))}</p>
    <p class="sub">${esc(L("Example: credits worth {0} on goods worth {1} make every spool 25 % cheaper. A refill for {2} then costs {3}.", money(30), money(120), money(9), money(6.75)))}</p>`,
    { title: L("How credits are counted") });
  if (off) setPref("creditsInfoOff", "1");
}
// #71: parcels: carrier, tracking number (link to the carrier's tracking page) and which spools are in it
const CARRIER_NAMES = { dhl: "DHL", dpd: "DPD", ups: "UPS", gls: "GLS", hermes: "Hermes", fedex: "FedEx", post_at: "Österreichische Post" };
const CARRIER_URLS = { dhl: "https://www.dhl.de/de/privatkunden/pakete-empfangen/verfolgen.html?piececode=", dpd: "https://tracking.dpd.de/status/de_DE/parcel/",
  ups: "https://www.ups.com/track?tracknum=", gls: "https://gls-group.com/DE/de/paketverfolgung?match=", hermes: "https://www.myhermes.de/empfangen/sendungsverfolgung/sendungsinformation#",
  fedex: "https://www.fedex.com/fedextrack/?trknbr=", post_at: "https://www.post.at/s/sendungsdetails?snr=" };
const trackUrl = (pa) => pa?.tracking && CARRIER_URLS[pa.carrier] ? CARRIER_URLS[pa.carrier] + encodeURIComponent(pa.tracking) : "";
function parcelDialog(order, id) {
  const all = (insights?.shopping?.noted || []).filter((x) => x.state === "ordered" && (x.order || "") === order && (!x.parcel || x.parcel.id === id));
  if (!all.length) return;
  const pa = id ? all.find((x) => x.parcel?.id === id)?.parcel : null;
  const wrap = document.createElement("div"); wrap.className = "dlgwrap";
  wrap.innerHTML = `<div class="dlg parceldlg" role="dialog" aria-modal="true"><h3>${L(id ? "Edit parcel" : "Add a parcel")}</h3>
    <p class="sub">${L("Bambu Lab often ships an order in several parcels. Tick the spools in this parcel.")}</p>
    ${all.length > 1 ? `<div class="pselall"><button class="linkbtn" data-pall></button></div>` : ""}
    <ul class="shop">${all.map((p) => `<li><label class="ordchk"><input type="checkbox" data-pi="${p.id}" ${!id || p.parcel?.id === id ? "checked" : ""}>${sw(p)}<span class="grow">${esc(p.line)} ${esc(cname(p))}<span class="sub"> ${esc(p.bambu_no ?? "")} · ${esc(Lp(p.qty || 1, "{0} spool", "{0} spools"))}</span></span></label></li>`).join("")}</ul>
    <div class="ordgrid pargrid">
      <label class="field"><span class="sub">${L("Carrier")}</span><select id="pCar"><option value="">–</option>${Object.entries(CARRIER_NAMES).map(([k, v]) => `<option value="${k}" ${pa?.carrier === k ? "selected" : ""}>${esc(v)}</option>`).join("")}<option value="other" ${pa?.carrier === "other" ? "selected" : ""}>${L("Other")}</option></select></label>
      <label class="field"><span class="sub">${L("Tracking number")}</span><input id="pTrk" autocomplete="off" spellcheck="false" value="${esc(pa?.tracking || "")}" placeholder="${esc(L("optional"))}"></label>
    </div>
    <div class="actions">${id ? `<button data-pdel>${L("Remove parcel")}</button>` : ""}<span class="grow"></span><button data-px>${L("Cancel")}</button><button class="primary" data-pok>${L("Save")}</button></div></div>`;
  document.body.append(wrap);
  requestAnimationFrame(() => wrap.classList.add("in"));
  const close = () => { document.removeEventListener("keydown", key, true); wrap.classList.remove("in"); setTimeout(() => wrap.remove(), 180); };
  const key = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } };
  document.addEventListener("keydown", key, true);
  const save = async (ids) => {
    try { insights = await api("api/parcels", { method: "POST", body: { order, id: id || null, ids, carrier: $("#pCar").value, tracking: $("#pTrk").value.trim() } });
      close(); drawInsights(); drawCatalog(); }
    catch (err) { toast(tr(err.message)); }
  };
  // #114: one button ticks or unticks all spools ("Select none" while all are ticked)
  const sync = () => {
    wrap.querySelector("[data-pok]").disabled = !wrap.querySelector("[data-pi]:checked");
    const b = wrap.querySelector("[data-pall]");
    if (b) b.textContent = wrap.querySelector("[data-pi]:not(:checked)") ? L("Select all") : L("Select none");
  };
  wrap.onchange = sync;
  sync();
  wrap.onclick = (e) => {
    if (e.target === wrap || e.target.closest("[data-px]")) return close();
    if (e.target.closest("[data-pall]")) { const on = !!wrap.querySelector("[data-pi]:not(:checked)"); wrap.querySelectorAll("[data-pi]").forEach((x) => (x.checked = on)); return sync(); }
    if (e.target.closest("[data-pdel]")) return save([]);
    if (e.target.closest("[data-pok]")) return save([...wrap.querySelectorAll("[data-pi]:checked")].map((x) => +x.dataset.pi));
  };
  setTimeout(() => (id ? $("#pTrk") : $("#pCar")).focus(), 50);
}
// #76: scan a delivery: a bar at the bottom ticks off the spools of an order (or one parcel of it) as they are scanned.
// The spools of an order count down by themselves when scanned; the bar remembers what was expected when it started.
let deliv = null;
try { deliv = JSON.parse(pref("deliv", "null")); } catch (e) { deliv = null; }
function delivWhere(id, slot) { deliv.where = deliv.where || {}; (deliv.where[id] = deliv.where[id] || []).push(slot); setPref("deliv", JSON.stringify(deliv)); }
function startDelivery(order, parcel, pname) {
  const its = (insights?.shopping?.noted || []).filter((x) => x.state === "ordered" && (x.order || "") === order && (!parcel || x.parcel?.id === parcel));
  if (!its.length) return;
  // what came in before (e.g. unpacked early and put into the AMS) is in the list too, already ticked, with its slot
  const came = (insights.shopping.arrived || []).filter((x) => (x.order || "") === order && (!parcel || x.parcel?.id === parcel));
  const before = (id) => came.filter((x) => x.id === id).reduce((a, x) => a + (x.qty || 1), 0);
  its.push(...came.filter((x) => !its.some((y) => y.id === x.id)).map((x) => ({ ...x, qty: 0 })));
  delivLast = null;
  deliv = { order, parcel: parcel || "", title: pname || L("Delivery"), auto: pref("delivAuto", "0") === "1",
    items: its.map((x) => ({ id: x.id, line: x.line, cn: cname(x), name: `${x.line} ${cname(x)}`, hex: x.hex, colors: x.colors, want: (x.qty ?? 1) + before(x.id), refill: !!x.refill, price: x.price })), seen: {} };
  deliv.seen = Object.fromEntries(deliv.items.map((it) => [it.id, before(it.id)]));
  deliv.where = Object.fromEntries(came.filter((x) => x.slots?.some(Boolean)).map((x) => [x.id, x.slots.filter(Boolean)]));
  setPref("deliv", JSON.stringify(deliv)); drawDelivery();
}
// the bars fixed at the bottom (delivery, the "Move the spools" pill) cover the end of the page: main gets as much
// room below as the highest of them reaches (--barh in style.css), so the last heading can still be scrolled above them
const barRoom = (() => {
  const seen = new Set();
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => fit()) : null;
  const room = (el) => (!el || el.hidden || el.classList.contains("out") || !el.offsetHeight || getComputedStyle(el).position !== "fixed" ? 0
    : el.offsetHeight + (parseFloat(getComputedStyle(el).bottom) || 0));
  function fit() {
    const db = $("#delivbar"), pill = $("#tidypill"), root = document.documentElement;
    for (const el of [db, pill]) if (el && ro && !seen.has(el)) { ro.observe(el); seen.add(el); }
    for (const el of seen) if (!el.isConnected) { ro?.unobserve(el); seen.delete(el); }
    const d = room(db);
    root.style.setProperty("--delivh", `${Math.ceil(d)}px`);     // the tidy pill stands above the delivery bar
    root.style.setProperty("--barh", `${Math.ceil(Math.max(d, room(pill)))}px`);
  }
  addEventListener("resize", () => fit());
  return fit;
})();
function drawDelivery() {
  let bar = $("#delivbar");
  if (deliv && !overview) return;      // a reader event came before the first data (it threw at overview.slots)
  // its order was deleted (here or on another device): the bar closes instead of counting every spool as in
  // (not for colors marked as ordered by hand: their order "m…" was never recorded)
  if (deliv?.order && !deliv.order.startsWith("m") && Array.isArray(overview?.settings?.orders) && !overview.settings.orders.some((o) => o.id === deliv.order)) {
    deliv = null; setPref("deliv", "null"); toast(L("The order of this delivery was deleted."));
  }
  // it slides in when it opens and out when it closes
  if (!deliv) {
    document.body.classList.remove("hasdeliv", "delivwait");
    if (bar && !bar.classList.contains("out")) { bar.id = ""; bar.classList.add("out"); setTimeout(() => { bar.remove(); barRoom(); }, 280); }
    return;
  }
  if (!bar) { bar = document.createElement("div"); bar.id = "delivbar"; bar.className = "delivbar in"; document.body.append(bar); setTimeout(() => bar.classList.remove("in"), 450); }
  document.body.classList.add("hasdeliv");
  const left = (it) => (insights?.shopping?.noted || []).filter((x) => x.id === it.id && x.state === "ordered" && (x.order || "") === deliv.order).reduce((a, x) => a + (x.qty || 1), 0);
  const rows = deliv.items.map((it) => ({ ...it, got: Math.max(0, Math.min(it.want, it.want - left(it))) }));
  // #80: what came in since the last look is highlighted
  const was = deliv.seen || {}, fresh = rows.filter((r) => r.got > (was[r.id] || 0));
  deliv.seen = Object.fromEntries(rows.map((r) => [r.id, r.got]));
  if (fresh.length) { deliv.last = fresh[fresh.length - 1].id; setPref("deliv", JSON.stringify(deliv)); }
  const got = rows.reduce((a, r) => a + r.got, 0), all = rows.reduce((a, r) => a + r.want, 0), done = got >= all;
  const lines = [...new Set(rows.map((r) => r.line || ""))];
  const nameOf = (r) => r.cn || r.name;
  const placed = (r) => deliv.where?.[r.id]?.length ? deliv.where[r.id] : null;     // slots the spools of this color went to
  const last = rows.find((r) => r.id === deliv.last);
  // BES-11: only spools of a color without a place in the storage; a spare of a color that has one is where it belongs
  const homed = new Set(overview.slots.filter((sl) => sl.kind === "cabinet").flatMap((sl) => sl.spools.map((s) => s.product_id)));
  const inRes = overview.slots.some((sl) => sl.kind !== "cabinet" && sl.spools.some((s) => s.order_id === deliv.order && !homed.has(s.product_id)));
  const gap = done ? null : readerGap(), missed = deliv.missed || [];
  // a spool of this delivery that was just scanned but not stored yet: marked, counted once it is stored
  const wait = panel?.kind === "new" ? rows.find((r) => r.id === panel.product?.id && r.got < r.want) : null;
  document.body.classList.toggle("delivwait", !!wait);     // phones: the bar has the store buttons, the sheet stays hidden
  bar.classList.toggle("min", !!deliv.min); bar.classList.toggle("done", done);
  const ring = `<svg class="dbring" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15.5"/><circle class="v" cx="18" cy="18" r="15.5" stroke-dasharray="${(97.4 * got / Math.max(1, all)).toFixed(1)} 97.4"/></svg>`;
  setHtml(bar, `<div class="dbhead" data-dbmin role="button" tabindex="0" aria-expanded="${!deliv.min}">
      <span class="dbcount">${ring}<b>${got}</b><span>/${all}</span></span>
      <span class="dbtitle"><b>${esc(deliv.title)}</b><span class="sub">${done ? esc(L("All spools of this delivery are in. Nice!")) : wait ? esc(L("Recognized – store it, then scan the next one")) : gap && deliv.min ? esc(gap.text) : last ? `✓ ${esc(L("Just scanned: {0}", nameOf(last)))}` : esc(L("Hold the new spools to the reader one after the other."))}</span></span>
      <span class="chev">›</span></div>
    ${missed.length ? `<div class="dbstore dbmiss"><span class="grow"><b>${esc(Lp(missed.length, "{0} spool was not stored yet:", "{0} spools were not stored yet:"))}</b> ${esc(missed.map((m) => cname(m.product)).join(", "))}</span>
      <button class="small" data-dbdrop>${L("Discard")}</button><button class="small primary" data-dbmissed>${L("Store")}</button></div>` : ""}
    ${gap && !wait ? `<div class="dbstore dbgap"><span class="grow">${esc(gap.text)}</span><button class="small" data-gap>${esc(gap.go)}</button></div>` : ""}
    ${!wait && deliv.auto && delivLast ? `<div class="dbstore dbin"><span class="dbsw">${sw(delivLast)}</span><span class="grow"><b>${esc(delivLast.name)}</b> → <b class="dbslot">${esc(delivLast.slot || "–")}</b></span>
      <button class="small" data-dbmove>${T("otherSlot")}</button></div>` : ""}
    ${wait ? `<div class="dbstore"><span class="dbsw">${sw(wait)}</span><span class="grow"><b>${esc(nameOf(wait))}</b>${lines.length > 1 ? ` <span class="sub">${esc(wait.line)}</span>` : ""} → <b class="dbslot">${esc((deliv.reserve && panel.in_cabinet && panel.reserve_id) || panel.slot_id || "–")}</b></span>
      <button class="small" data-dbother>${T("otherSlot")}</button>${panel.in_cabinet && panel.reserve_id && !deliv.reserve ? `<button class="small" data-dbres>${L("To reserve")}</button>` : ""}<button class="small primary" data-dbstore>${T("storeHere")}</button></div>` : ""}
    ${wait && panel.msg ? `<div class="dbstore dbmsg"><span class="grow msg err">${esc(panel.msg)}</span></div>` : ""}
    ${wait && panel.swap && !deliv.reserve ? `<div class="dbstore dbswap"><span class="grow sub">${L("Storage full: {0} ({1}) goes into the reserve {2}, {3} becomes free.", `<b>${esc(panel.swap.name)}</b>`,
      esc(Lp(Math.floor(panel.swap.days / 30), "{0} month not used", "{0} months not used")), `<b>${esc(panel.swap.reserve_id)}</b>`, `<b>${esc(panel.swap.slot_id)}</b>`)}</span></div>` : ""}
    <div class="dbbody">
      ${lines.length === 1 ? `<p class="sub dbline">${esc(lines[0])}${done ? "" : " · " + esc(L("price and refill come from the order"))}</p>` : ""}
      <div class="dbgrid">${rows.sort((a, b) => (a.got >= a.want) - (b.got >= b.want)).map((r) => `<div class="dbt${r.got >= r.want ? " ok" : ""}${r === wait ? " wait" : r.id === deliv.last ? " last" : ""}${placed(r) ? " placed" : ""}" title="${esc(r.name)}"${placed(r) ? ` data-dbgo="${esc(placed(r).at(-1))}"` : ""}>
        <span class="dbsw">${sw(r)}${r.got >= r.want ? `<i>✓</i>` : r === wait ? `<i>…</i>` : ""}</span><span class="dbn">${esc(nameOf(r))}${((t) => (t ? `<small>${t}</small>` : ""))([placed(r) ? `<b class="dbat">→ ${placed(r).map(esc).join(", ")}</b>` : "", r.refill ? L("Refill") : "", lines.length > 1 ? esc(r.line) : ""].filter(Boolean).join(" · "))}</span>${r.want > 1 ? `<b>${r.got}/${r.want}</b>` : ""}</div>`).join("")}</div>
      ${done ? (inRes ? `<p class="sub dbhint">${esc(L("The spools in the reserve have no place in the storage yet. PixxelSpool can put everything in order in one go, and each spool is moved only once."))}</p>` : "")
        : deliv.reserve ? `<p class="sub dbhint">${esc(L("Leave the spools in the box: they count as reserve for now. When all deliveries are scanned, PixxelSpool sorts them in together with your storage."))}</p>` : ""}
      <div class="actions">${done ? "" : `<label class="tgl" title="${esc(L("Every scanned spool of this delivery goes to the suggested slot right away, without a tap"))}"><input type="checkbox" role="switch" data-dbauto ${deliv.auto ? "checked" : ""}><span class="tglui" aria-hidden="true"></span>${L("Store automatically")}</label><label class="tgl" title="${esc(L("Every spool scanned now goes to the reserve first. Afterwards PixxelSpool sorts them in together with your storage."))}"><input type="checkbox" role="switch" data-dbres-all ${deliv.reserve ? "checked" : ""}><span class="tglui" aria-hidden="true"></span>${L("Sort in later")}</label>`}<span class="grow"></span>${done && inRes ? `<button class="small primary" data-dbsort>${L("Suggest order")}</button>` : ""}<button class="small${done && !inRes ? " primary" : ""}" data-dbx>${L(done ? "Done" : "Stop scanning")}</button></div>
    </div>`);
  barRoom();
  const on = (q, f) => { const b = bar.querySelector(q); if (b) b.onclick = f; };
  on("[data-gap]", () => openOpt("readertool"));
  on("[data-dbsort]", () => { deliv = null; setPref("deliv", "null"); drawDelivery(); sortIn(); });
  on("[data-dbmove]", async () => { try { showSpool(await api(`api/spools/${delivLast.id}`)); $("#panel [data-act=move]")?.click(); } catch (e) { toast(tr(e.message)); } });
  on("[data-dbdrop]", () => { delete deliv.missed; setPref("deliv", JSON.stringify(deliv)); drawDelivery(); });
  on("[data-dbmissed]", (e) => {
    e.target.disabled = true;
    autoQ = autoQ.then(async () => {
      const wasNew = panel?.kind === "new" ? panel : null;
      for (const m of [...(deliv?.missed || [])]) try { await autoStore(m.tag, m.product); } catch (err) { toast(tr(err.message)); break; }
      if (wasNew) {         // the spool scanned last still waits for its own tap; BES-2: its slot may be taken now
        try { Object.assign(wasNew, await api(`api/propose/${wasNew.product.id}`), { msg: "" }); } catch (err) { wasNew.msg = tr(err.message); }
        panel = wasNew; render();
      }
      drawDelivery();
    });
  });
  const au = bar.querySelector("[data-dbauto]");
  if (au) au.onchange = () => {
    deliv.auto = au.checked; setPref("delivAuto", au.checked ? "1" : "0"); setPref("deliv", JSON.stringify(deliv));
    if (au.checked && wait && !panel.swap) { const p = panel; autoQ = autoQ.then(async () => { try { await autoStore(p.tag, p.product); } catch (e) { toast(tr(e.message)); } }); }
    drawDelivery();
  };
  bar.querySelector("[data-dbx]").onclick = async () => {
    if (deliv.missed?.length && !(await ask(Lp(deliv.missed.length, "{0} scanned spool is not stored yet. It is dropped.", "{0} scanned spools are not stored yet. They are dropped."),
      { title: L("Stop scanning?"), ok: L("Discard"), cancel: L("Keep scanning"), danger: true }))) return;
    deliv = null; setPref("deliv", "null"); drawDelivery(); };
  // store right from the bar: the same as the buttons of the new spool on the left (price and refill from there)
  const st = bar.querySelector("[data-dbstore]"), ot = bar.querySelector("[data-dbother]");
  if (st) st.onclick = () => $("#store")?.click();
  if (ot) ot.onclick = () => $("#other")?.click();
  const rs = bar.querySelector("[data-dbres]"), ra = bar.querySelector("[data-dbres-all]");
  if (rs) rs.onclick = () => $("#toreserve")?.click();
  if (ra) ra.onchange = () => { deliv.reserve = ra.checked; setPref("deliv", JSON.stringify(deliv)); if (panel?.kind === "new") render(); drawDelivery(); };
  bar.querySelectorAll("[data-dbgo]").forEach((t) => (t.onclick = () => { if (view !== "storage") showView("storage"); highlight(t.dataset.dbgo); }));
  const h = bar.querySelector("[data-dbmin]");
  h.onclick = () => { deliv.min = !deliv.min; setPref("deliv", JSON.stringify(deliv)); drawDelivery(); };
  h.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); h.onclick(); } };
}
// #79: the shopping list as text, to copy or send to someone who orders for you
function shareList() {
  const sh = insights?.shopping || {}, open = (sh.noted || []).filter((p) => p.state !== "ordered" && p.state !== "soldout");
  const lines = [...open.map((p) => ({ p, n: p.qty || 1 })), ...(sh.below_min || []).filter((p) => !open.some((x) => x.id === p.id)).map((p) => ({ p, n: p.need || 1 }))];
  const txt = [L("Shopping list ({0})", dateShort(new Date().toISOString().slice(0, 10))), "",
    ...lines.map(({ p, n }) => `${n}× ${p.line} ${cname(p)}${p.bambu_no ? " (" + p.bambu_no + ")" : ""}${p.refill ? " – " + L("Refill") : ""}`), "",
    L("{0} spools in total", lines.reduce((a, x) => a + x.n, 0))].join("\n");
  const wrap = document.createElement("div"); wrap.className = "dlgwrap";
  wrap.innerHTML = `<div class="dlg sharedlg" role="dialog" aria-modal="true"><h3>${L("Share list")}</h3>
    <textarea readonly rows="${Math.min(16, lines.length + 4)}">${esc(txt)}</textarea>
    <div class="actions"><span class="grow"></span><button data-sx>${L("Close")}</button>${navigator.share ? `<button data-sshare>${L("Share")}</button>` : ""}<button class="primary" data-scopy>${L("Copy")}</button></div></div>`;
  document.body.append(wrap);
  requestAnimationFrame(() => wrap.classList.add("in"));
  const ta = wrap.querySelector("textarea");
  const close = () => { document.removeEventListener("keydown", key, true); wrap.classList.remove("in"); setTimeout(() => wrap.remove(), 180); };
  const key = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } };
  document.addEventListener("keydown", key, true);
  wrap.onclick = async (e) => {
    if (e.target === wrap || e.target.closest("[data-sx]")) return close();
    if (e.target.closest("[data-sshare]")) { try { await navigator.share({ text: txt }); } catch (err) {} return; }
    if (e.target.closest("[data-scopy]")) {
      // the clipboard API only works over https; on the local network the old way still copies
      let ok = false;
      try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(txt); ok = true; } } catch (err) {}
      if (!ok) { ta.focus(); ta.select(); try { ok = document.execCommand("copy"); } catch (err) {} }
      toast(L(ok ? "Copied" : "Select the text and copy it")); if (ok) close();
    }
  };
  setTimeout(() => { ta.focus(); ta.select(); }, 50);
}
// #69: "Ordered, on the way": folded (count in the heading), grouped by order
// beta.19: shopping list and running orders as two buttons at the top of the Colors view; each opens its card
// in a window (a sheet from the bottom on phones) instead of a long fold on the page. The card itself is moved
// into the window, so everything that redraws it (drawInsights) keeps working while it is open.
let listDlg = null;
function drawCatBtns(nList, hasList, ordered) {
  const box = $("#catbtns"); if (!box) return;
  const nOrd = ordered.reduce((a, p) => a + (p.qty || 1), 0);
  const btn = (k, ico, t, sub) => `<button type="button" class="catbtn" data-listdlg="${k}">${ico}<span class="grow"><b>${esc(t)}</b><span class="sub">${esc(sub)}</span></span>${CHEV}</button>`;
  setHtml(box, btn("shopping", icon("list"), L("Shopping list"), hasList ? Lp(nList, "{0} spool", "{0} spools") : L("list is empty"))
    + (ordered.length ? btn("orders", icon("truck"), L("Running orders"), Lp(nOrd, "{0} spool on the way", "{0} spools on the way")) : ""));
  box.querySelectorAll("[data-listdlg]").forEach((b) => (b.onclick = () => openListDlg(b.dataset.listdlg)));
}
function openListDlg(which) {
  closeListDlg(true);
  const el = $("#" + which); if (!el || el.hidden) return;
  if (which === "shopping") shopOpen = true; else if (which === "orders") ordOpen = true;   // always open in the window (not remembered)
  else if (which === "imgpick") { imgOpen = true; drawImgPick(); }
  else if (which === "arctool") loadArchive();
  el.classList.add("open");
  const wrap = document.createElement("div"); wrap.className = "dlgwrap";
  wrap.innerHTML = `<div class="dlg detsheet listdlg" role="dialog" aria-modal="true"><button class="sheetx" aria-label="${esc(L("Close"))}">×</button></div>`;
  const ph = document.createComment(which); el.before(ph);
  wrap.querySelector(".dlg").append(el);
  wrap.querySelector(".dlg").setAttribute("aria-label", el.querySelector("h3")?.firstChild?.textContent.trim() || "");
  document.body.append(wrap);
  listDlg = { which, el, ph, wrap, prev: document.activeElement };
  wrap.onclick = (e) => {
    if (e.target === wrap || e.target.closest(".sheetx")) return closeListDlg();
    // steps that continue elsewhere: scanning a delivery, a slot in the storage
    if (e.target.closest("[data-dscan], [data-arrgo]")) closeListDlg();
  };
  // Escape on the document: a redraw of the card (e.g. after + or −) takes the focus out of the window
  listDlg.key = (e) => { if (e.key === "Escape" && [...document.querySelectorAll(".dlgwrap")].pop() === wrap) { e.preventDefault(); e.stopPropagation(); closeListDlg(); } };   // only as the top window
  document.addEventListener("keydown", listDlg.key, true);
  requestAnimationFrame(() => wrap.classList.add("in"));
  wrap.querySelector(".sheetx").focus();
}
let listDlgOut = null;   // a window still fading out: its card goes back to the page when it is gone
function closeListDlg(now = false) {
  const back = () => { const o = listDlgOut; if (!o) return; listDlgOut = null; clearTimeout(o.t); o.d.ph.replaceWith(o.d.el); o.d.wrap.remove(); };
  if (now) back();
  const d = listDlg; if (!d) return; listDlg = null;
  document.removeEventListener("keydown", d.key, true);
  back(); listDlgOut = { d, t: 0 };
  if (now) back(); else { d.wrap.classList.remove("in"); listDlgOut.t = setTimeout(back, 180); }
  if (d.prev?.isConnected) d.prev.focus?.({ preventScroll: true });
}
function ordSection(ordered) {
  const n = ordered.reduce((a, p) => a + (p.qty || 1), 0), groups = [];
  for (const p of ordered) { const g = groups.find((x) => x.id === (p.order || "")); if (g) g.items.push(p); else groups.push({ id: p.order || "", items: [p] }); }
  groups.sort((a, b) => b.id.localeCompare(a.id));   // #115: newest first
  // spools of a running order that already came in stay in it (ticked) until the whole order is in
  for (const p of insights?.shopping?.arrived || []) { const g = groups.find((x) => x.id === (p.order || "")); if (g) g.items.push(p); }
  const open = (list) => list.filter((x) => !x.arrived), nArr = (list) => list.filter((x) => x.arrived).reduce((a, x) => a + (x.qty || 1), 0);
  const day = (id) => { const m = /(\d{4})(\d\d)(\d\d)/.exec(id); return m ? dateShort(`${m[1]}-${m[2]}-${m[3]}`) : ""; };
  const head = (g) => { const p = g.items[0], k = g.items.reduce((a, x) => a + (x.qty || 1), 0), d = p.order_date ? dateShort(p.order_date) : day(g.id);
    const t = p.order_date ? L("Order of {0}", d) : d ? L("Marked as ordered on {0}", d) : L("Marked as ordered");
    return `<div class="ordgrp"><b>${esc(t)}</b><span class="sub"> · ${esc(Lp(k, "{0} spool", "{0} spools"))}${p.order_total != null ? " · " + money(p.order_total) : ""}</span>
      <span class="grow"></span>${g.items.some((x) => !x.parcel) ? `<button class="small" data-parcel="" data-pord="${esc(g.id)}">${L("Add a parcel")}</button>` : ""}</div>`; };
  // #115: slim rows (count, color, price); shop, refill, status and quantity only after "Edit"
  const arrRow = (p) => `<li class="arrived">${sw(p)}<b class="oqty">${p.qty || 1}×</b><span class="grow">${esc(p.line)} ${esc(cname(p))} <span class="sub">${esc(p.bambu_no ?? "")}${p.refill ? " · " + L("Refill") : ""}${p.price != null ? " · " + L("{0} per spool", money(p.price)) : ""}</span></span>${(p.slots || []).filter(Boolean).length ? `<button class="small arrat" data-arrgo="${esc(p.slots.filter(Boolean)[0])}" title="${esc(L("Arrived"))}"><span class="arrok">✓</span> ${p.slots.filter(Boolean).map(esc).join(", ")}</button>` : `<span class="arrok">✓ ${L("Arrived")}</span>`}</li>`;
  const rows = (list) => `<ul class="shop ordrows">${open(list).map((p) => chipP(p, (p.refill ? " · " + L("Refill") : "") + (p.price != null ? " · " + L("{0} per spool", money(p.price)) : ""), true)
    .replace(/<span class="grow">/, `<b class="oqty">${p.qty || 1}×</b><span class="grow">`)).join("")}${list.filter((x) => x.arrived).map(arrRow).join("")}</ul>`;
  // to look at: the spools grouped by line, the price once per line when it is the same, small tiles per color
  const tiles = (list) => {
    const lines = [];
    for (const p of [...open(list), ...list.filter((x) => x.arrived)]) { const l = lines.find((x) => x.line === p.line); if (l) l.its.push(p); else lines.push({ line: p.line, its: [p] }); }
    return lines.map(({ line, its }) => {
      const k = its.reduce((a, x) => a + (x.qty || 1), 0), pr = [...new Set(its.map((x) => x.price ?? null))], one = pr.length === 1 ? pr[0] : null;
      return `<div class="oline"><div class="olhead"><b>${esc(line)}</b><span class="sub">${esc(Lp(k, "{0} spool", "{0} spools"))}${one != null ? " · " + esc(L("{0} per spool", money(one))) : ""}</span></div>
        <ul class="otiles">${its.map((p) => { const at = (p.slots || []).filter(Boolean);
          return `<li class="${p.arrived ? "arrived" : ""}">${sw(p)}<span class="otn"><b>${esc(cname(p))}</b><small>${esc(p.bambu_no ?? "")}${p.refill ? ` · <span class="orf">${L("Refill")}</span>` : ""}${one == null && p.price != null ? " · " + money(p.price) : ""}</small></span>` +
            `${(p.qty || 1) > 1 ? `<span class="oqn">${p.qty}×</span>` : ""}${p.arrived ? (at.length ? `<button class="small arrat" data-arrgo="${esc(at[0])}" title="${esc(L("Arrived"))}">✓ ${at.map(esc).join(", ")}</button>` : `<span class="arrok" title="${esc(L("Arrived"))}">✓</span>`) : ""}</li>`; }).join("")}</ul></div>`;
    }).join("");
  };
  let editing = false;     // set per order while its body is drawn
  const items = (list) => editing ? rows(list) : tiles(list);
  // #71: an order can come in several parcels: each with carrier and tracking number, then what is not shipped yet
  const body = (g) => {
    editing = ordEdit.has(g.id);
    const pids = [...new Set(g.items.filter((x) => x.parcel).map((x) => x.parcel.id))];
    // one parcel with everything in it: "Scan delivery" above does the same, the parcel needs no button of its own
    const solo = pids.length === 1 && !open(g.items).some((x) => !x.parcel);
    const loose = g.items.filter((x) => x.arrived && !x.parcel);     // arrived, parcel not known
    const arrBox = loose.length ? `<div class="parcel came"><span class="grow"><b>${L("Arrived")}</b></span></div>` + items(loose) : "";
    if (!pids.length) return items(g.items.filter((x) => !(x.arrived && !x.parcel))) + arrBox;
    return pids.map((id, i) => { const pa = g.items.find((x) => x.parcel?.id === id).parcel, its = g.items.filter((x) => x.parcel?.id === id);
      const url = trackUrl(pa), k = its.reduce((a, x) => a + (x.qty || 1), 0), came = !open(its).length;
      const cn = CARRIER_NAMES[pa.carrier] || "";
      return `<div class="parcel${came ? " came" : ""}"><span class="pico" aria-hidden="true">📦</span><span class="grow"><b>${esc(L("Parcel {0}", i + 1))}${cn ? ` · ${esc(cn)}` : ""}</b>
        <span class="sub">${esc(Lp(k, "{0} spool", "{0} spools"))} · ${esc(came ? L("arrived") : L("shipped {0}", dateShort(pa.date)))}${pa.tracking ? ` · ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(pa.tracking)}</a>` : `<span class="track">${esc(pa.tracking)}</span>`}` : ""}</span></span>
        ${came ? "" : `${solo ? "" : `<button class="small" data-dscan="${esc(id)}" data-pord="${esc(g.id)}" data-pname="${esc(L("Parcel {0}", i + 1))}">${L("Scan")}</button>`}<button class="small pedit" data-parcel="${esc(id)}" data-pord="${esc(g.id)}" title="${esc(L("Edit parcel"))}" aria-label="${esc(L("Edit parcel"))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 19.5l1-4L15.8 5.2a1.9 1.9 0 0 1 2.7 0l.3.3a1.9 1.9 0 0 1 0 2.7L8.5 18.5z"/><path d="M13.8 7.2l3 3"/></svg></button>`}</div>` + items(its); }).join("") + arrBox +
      (open(g.items).some((x) => !x.parcel) ? `<div class="parcel notyet"><span class="grow"><b>${L("Not shipped yet")}</b></span></div>` + items(open(g.items).filter((x) => !x.parcel)) : "");
  };
  // #73: a card of its own; every order folds on its own (folded unless opened on this device)
  const fold = (g) => { const k = g.items.reduce((a, x) => a + (x.qty || 1), 0), sh = g.items.filter((x) => x.parcel || x.arrived).reduce((a, x) => a + (x.qty || 1), 0), p = open(g.items)[0] || g.items[0], na = nArr(g.items);
    const d = p.order_date ? dateShort(p.order_date) : day(g.id), t = p.order_date ? L("Order of {0}", d) : d ? L("Marked as ordered on {0}", d) : L("Marked as ordered");
    // #115: only the newest order is open unless opened or closed on this device ("!id" = closed)
    const on = ordOpenIds.includes(g.id) || (g === groups[0] && !ordOpenIds.includes("!" + g.id));
    const np = new Set(g.items.filter((x) => x.parcel).map((x) => x.parcel.id)).size;
    // the state at a glance: arrived, shipped, ordered
    const st = na ? ["ok", L("{0} of {1} arrived", na, k)] : sh >= k ? ["ship", L("Shipped")] : sh ? ["ship", L("{0} of {1} shipped", sh, k)] : ["", L("Ordered")];
    return `<div class="ordbox${on ? " open" : ""}${ordEdit.has(g.id) ? " edit" : ""}"><h4 class="fold" data-ogt="${esc(g.id)}"><span class="otitle"><span>${esc(t)}</span><span class="sub">${esc(Lp(k, "{0} spool", "{0} spools"))}${p.order_total != null ? " · " + money(p.order_total) : ""}${np > 1 ? " · " + esc(Lp(np, "{0} parcel", "{0} parcels")) : ""}</span></span><span class="ostat ${st[0]}">${esc(st[1])}</span><span class="chev">›</span></h4>
      <div class="foldbody"><div class="ordgrp"><button class="small${sh ? " primary" : ""}" data-dscan="" data-pord="${esc(g.id)}" data-pname="${esc(t)}">${L("Scan delivery")}</button>${open(g.items).some((x) => !x.parcel) ? `<button class="small" data-parcel="" data-pord="${esc(g.id)}">${L("Add a parcel")}</button>` : ""}<span class="grow"></span><button class="small" data-oedit="${esc(g.id)}" aria-pressed="${ordEdit.has(g.id)}">${L(ordEdit.has(g.id) ? "Done" : "Edit")}</button></div>${body(g)}</div></div>`; };
  const shipped = ordered.filter((x) => x.parcel).reduce((a, x) => a + (x.qty || 1), 0);
  return foldHead("ordfold", L("Running orders"), esc(Lp(n, "{0} spool", "{0} spools")) + (groups.length > 1 ? " · " + esc(Lp(groups.length, "{0} order", "{0} orders")) : "") + (shipped ? " · " + esc(L("{0} shipped", shipped)) : "")) +
    `<div class="foldbody"><p class="sub">${L("Spools that came in stay here with a tick until the whole order is in.")}</p>${groups.map(fold).join("")}</div>`;
}
// #59: live updates (printer, scale) redraw often; replacing unchanged content would swallow clicks (Shop link)
function setHtml(el, html) { if (el._html !== html) { el._html = html; el.innerHTML = html; } }
function drawInsights() {
  if (!insights) return;
  drawToday(); if (overview) drawStats();
  const ot = $("#statsbox .ordtool");     // BES-8: the running orders of the statistics follow scans and changes
  if (ot) { const h = ordOverview(); if (!h) ot.remove(); else { ot.outerHTML = h; $("#statsbox .ordtool")?.classList.toggle("svoff", statTab !== "overview"); bindOrdOv($("#statsbox")); } }
  if ($("#contsbox")) drawConts();      // the suggestions for cans come with the insights
  // drying (storage view)
  const dry = insights.drying, dn = $("#drynote");
  dn.hidden = !dry.length;
  dn.classList.toggle("open", dryOpen);
  setHtml(dn, foldHead("dryfold", L("Drying recommended"), T("spools", dry.length)) +
    `<div class="foldbody">` + dry.map((sp) => `<span class="chip" data-spool="${sp.id}">${sw(sp)}${title(sp)} · ${L("open for {0} days", sp.open_days)}</span>`).join("") + `</div>`);
  $("#dryfold").onclick = () => { dryOpen = !dryOpen; foldTo(dn, dryOpen); };
  // shopping list (colors view)
  const sh = insights.shopping, noted = sh.noted || [], below = sh.below_min || [], n = noted.length + below.length + sh.low.length + sh.used_up.length, se = $("#shopping");
  const onList = noted.filter((p) => p.state !== "ordered").length + below.length;   // #73: orders have a card of their own
  // #66: the heading counts spools, not entries: noted ones (not "out of stock") plus what is missing below the minimum
  const spoolsOnList = noted.filter((p) => p.state !== "soldout" && p.state !== "ordered").reduce((a, p) => a + (p.qty || 1), 0) + below.reduce((a, p) => a + (p.need || 0), 0);
  // out of stock goes to the end of the list (stable sort keeps the rest in order)
  const open = noted.filter((p) => p.state !== "ordered").sort((a, b) => (a.state === "soldout") - (b.state === "soldout")), ordered = noted.filter((p) => p.state === "ordered");
  // #63: spool balance: every refill (in storage, on the list, in the cart, ordered) needs an empty spool
  const rq = (f) => noted.filter((p) => p.refill && f(p.state || "")).reduce((a, p) => a + (p.qty || 1), 0);
  const empt = +(SET().empty_spools ?? 0), rStock = sh.refills_stored || 0, rList = rq((s) => s === ""), rCart = rq((s) => s === "cart"), rOrd = rq((s) => s === "ordered");
  const rNeed = rStock + rList + rCart + rOrd, short = rNeed - empt;
  // #63/#65: one line: what is missing (big) and the sum behind it; terms that are 0 are left out
  const terms = [[rStock, L("in storage")], [rList, L("noted")], [rCart, L("in cart")], [rOrd, L("ordered")]].filter((t) => t[0] > 0);
  const balance = !rNeed ? `<p class="sub">${esc(Lp(empt, "{0} empty spool available for refills.", "{0} empty spools available for refills."))}</p>`
    : `<div class="spoolbal${short > 0 ? " short" : " ok"}">
    <div class="sbres"><b>${short > 0 ? short : "✓"}</b><span>${short > 0 ? esc(Lp(short, "empty spool missing", "empty spools missing")) : esc(L("enough empty spools"))}</span></div>
    <div class="sbcalc"><div class="sbeq">${terms.map((t) => `<span><b>${t[0]}</b> ${esc(t[1])}</span>`).join("<i>+</i>")}${terms.length > 1 ? `<i>=</i><span class="sum"><b>${rNeed}</b> ${esc(L("refills"))}</span>` : ` <span>${esc(L("refills"))}</span>`}</div>
      <div class="sub">${short > 0 ? esc(L("They need {0} empty spools, you have {1}.", rNeed, empt))
        : esc(L("They need {0} empty spools, you have {1}: {2} left over.", rNeed, empt, -short))}</div></div></div>`;   // the count in the heading: colors put on the list and below their minimum, not the suggestions
  se.classList.toggle("open", shopOpen);
  setHtml(se, foldHead("shopfold", L("Shopping list"), onList ? Lp(spoolsOnList, "{0} spool", "{0} spools") : L("list is empty")) + `<div class="foldbody">` +
    balance +
    (open.some((p) => p.state !== "soldout") || below.length ? `<div class="ordbar">${open.some((p) => p.state !== "soldout") ? `<button class="small primary" data-order>${L("Record an order")}</button>` : ""}<button class="small" data-share>${L("Share list")}</button>
      <span class="sub">${L("Bambu Lab credits: {0} ({1})", (+SET().credits || 0).toLocaleString(NUMLOC()), money((+SET().credits || 0) / 100))}${credPending() ? " · " + esc(L("+{0} pending", credPending().toLocaleString(NUMLOC()))) : ""}</span>${bulkHint(open)}</div>` : "") +
    (open.length ? `<h4>${L("Noted by you")}</h4><ul class="shop">${open.map((p) => chipP(p, "", true)).join("")}</ul>` : "") +
    (below.length ? `<h4>${L("Below your minimum stock")}</h4><ul class="shop">${below.map((p) => chipP(p, " · " + L("{0} of {1} in stock", p.have, p.want) + (p.noted ? " · " + L("{0} noted", p.noted) : "")).replace(/<\/li>$/,
      `<button class="small" data-need="${p.id}" data-n="${p.need}" title="${esc(L("Put {0} on the shopping list", p.need))}" aria-label="${esc(L("Put {0} on the shopping list", p.need))}">+${p.need}</button></li>`)).join("")}</ul>` : "") +
    (sh.low.length ? `<h4>${L("Almost empty, no spare spool")}</h4><ul class="shop">${sh.low.map((p) => chipP(p, " · " + L("{0} % remaining", p.remain_pct) + (reachText(p.product_id) ? " · " + L("lasts {0}", reachText(p.product_id)) : ""))).join("")}</ul>` : "") +

    (sh.used_up.length ? `<h4>${L("Used up")}</h4><ul class="shop">${sh.used_up.map((p) => chipP(p)).join("")}</ul>` : "") +
    (n ? "" : `<p class="sub">${L("The list is empty. Tap a color in the catalog to add it.")}</p>`) + `</div>`);
  $("#shopfold").onclick = () => { shopOpen = !shopOpen; setPref("shopFold", shopOpen ? "1" : "0"); foldTo(se, shopOpen); };
  // #73: running orders (card below the shopping list)
  const oe = $("#orders");
  oe.hidden = !ordered.length; oe.classList.toggle("open", ordOpen);
  setHtml(oe, ordered.length ? ordSection(ordered) : "");
  drawCatBtns(spoolsOnList, onList, ordered);
  if (listDlg?.which === "orders" && oe.hidden) closeListDlg();   // the last order came in
  // the list is empty now (e.g. everything was just recorded as an order): an empty window has nothing to offer
  if (listDlg?.which === "shopping" && !open.length && !below.length && !sh.low.length && !sh.used_up.length) closeListDlg();
  const both = (q) => [...se.querySelectorAll(q), ...oe.querySelectorAll(q)];
  oe.querySelectorAll("[data-parcel]").forEach((b) => (b.onclick = () => parcelDialog(b.dataset.pord, b.dataset.parcel)));
  oe.querySelectorAll("[data-dscan]").forEach((b) => (b.onclick = () => startDelivery(b.dataset.pord, b.dataset.dscan, b.dataset.pname)));
  oe.querySelectorAll("[data-arrgo]").forEach((b) => (b.onclick = () => { showView("storage"); highlight(b.dataset.arrgo); }));
  drawDelivery();
  const of = $("#ordfold"); if (of) of.onclick = () => { ordOpen = !ordOpen; setPref("ordFold", ordOpen ? "1" : "0"); foldTo(oe, ordOpen); };
  oe.querySelectorAll("[data-oedit]").forEach((b) => (b.onclick = () => { const id = b.dataset.oedit; ordEdit.has(id) ? ordEdit.delete(id) : ordEdit.add(id); oe._html = ""; drawInsights(); }));
  oe.querySelectorAll("[data-ogt]").forEach((h) => (h.onclick = () => {
    const id = h.dataset.ogt, on = !h.parentElement.classList.contains("open");
    ordOpenIds = [...ordOpenIds.filter((x) => x !== id && x !== "!" + id), on ? id : "!" + id].slice(-20);
    setPref("ordOpenIds", JSON.stringify(ordOpenIds)); h.parentElement.classList.toggle("open", on);
  }));
  se.querySelectorAll("[data-note]").forEach((b) => (b.onclick = () => setNoted(+b.dataset.note, true)));
  // #58/#62: status (noted / in cart / ordered / not available) and refill of a listed color
  // #69: an ordered entry is addressed with its order (data-o on its line)
  const ordOf = (el) => { const o = el.closest("li")?.dataset.o; return o === undefined ? {} : { order: o }; };
  const entryOf = (pid, el) => { const o = el.closest("li")?.dataset.o; return noted.find((x) => x.id === pid && (o === undefined ? x.state !== "ordered" : x.state === "ordered" && (x.order || "") === o)); };
  const entry = async (pid, body, el) => {
    try {
      insights = await api("api/shoplist", { method: "POST", body: { product_id: pid, ...body, ...(el ? ordOf(el) : {}) } });
      const sh = $("#shopping"), before = flipKeep(sh, "ul.shop li[data-k]");   // e.g. "out of stock" glides to the end
      drawInsights(); drawCatalog(); flipPlay($("#shopping"), "ul.shop li[data-k]", before);
    }
    catch (e) { toast(tr(e.message)); }
  };
  const ob = se.querySelector("[data-order]"); if (ob) ob.onclick = () => orderDialog();
  const sb = se.querySelector("[data-share]"); if (sb) sb.onclick = () => shareList();
  both("[data-state]").forEach((sel) => (sel.onchange = async () => { await entry(+sel.dataset.state, { state: sel.value }, sel); if (sel.value === "ordered") spaceInfo(); }));
  both("[data-refill]").forEach((b) => (b.onclick = () => entry(+b.dataset.refill, { refill: !entryOf(+b.dataset.refill, b)?.refill }, b)));
  // #56: below the minimum: put the missing number on the list in one go (on top of what is already noted)
  se.querySelectorAll("[data-need]").forEach((b) => (b.onclick = async () => {
    const pid = +b.dataset.need, have = openOf(pid)?.qty || 0;
    try { insights = await api("api/shoplist", { method: "POST", body: { product_id: pid, on: true, qty: Math.min(99, have + +b.dataset.n) } }); drawInsights(); drawCatalog(); }
    catch (e) { toast(tr(e.message)); }
  }));
  both("[data-qty]").forEach((b) => (b.onclick = async () => {
    const pid = +b.dataset.qty, cur = entryOf(pid, b)?.qty || 1, n = cur + +b.dataset.d;
    if (n < 1 && b.closest("li")?.dataset.o === undefined) return setNoted(pid, false);
    entry(pid, n < 1 ? { on: false } : { on: true, qty: Math.min(99, n) }, b);
  }));
  // usage (colors view)
  const u = insights.usage, ue = $("#usage"), max = Math.max(1, ...u.months.map((m) => m.grams));
  const total30 = u.grams30 ?? u.top30.reduce((a, p) => a + p.grams, 0);     // STA-3: all prints, also those without a spool
  ue.classList.toggle("open", usageOpen);
  setHtml(ue, foldHead("usagefold", L("Usage"), u.since ? L("{0} in 30 days", gkg(total30)) : L("no data yet")) + `<div class="foldbody">` +
    (u.since ? `${statsData?.prints_total?.count ? "" : `<div class="months">${u.months.map((m) => `<div class="mbar"><i style="height:${(100 * m.grams / max).toFixed(0)}%"></i><b>${m.grams ? gkg(m.grams) : ""}</b><span>${fmtMonth(m.month)}</span></div>`).join("")}</div>`}
      <h4>${L("Most used (30 days)")}</h4><ul class="shop">${u.top30.map((p) => `<li>${sw(p)}<span class="grow">${esc(p.line)} ${esc(cname(p))}</span><b>${gkg(p.grams)}</b></li>`).join("") || `<li class="sub">–</li>`}</ul>
      <p class="sub">${L("Calculated from the recorded prints since {0}, all printers.", esc(parseDay(u.since) ? fmtDay(parseDay(u.since)) : u.since.slice(0, 10)))}</p>`
      : `<p class="sub">${L("Recorded from your prints from now on.")}</p>`) + `</div>`);
  $("#usagefold").onclick = () => { usageOpen = !usageOpen; foldTo(ue, usageOpen); };
}

// ------------------------------------------------------------ options
function applyTheme() {
  const t = pref("theme", "system");
  if (t === "system") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
  document.querySelectorAll("[data-theme-opt]").forEach((b) => b.classList.toggle("on", b.dataset.themeOpt === t));
}
// crossfade between light and dark instead of a hard switch (browsers without view transitions just switch)
function switchTheme(fn) {
  if (!document.startViewTransition || calmOn()) return fn();
  document.startViewTransition(fn);
}
document.querySelectorAll("[data-theme-opt]").forEach((b) => (b.onclick = () => switchTheme(() => { setPref("theme", b.dataset.themeOpt); applyTheme(); })));
applyTheme();
// Navigation layout (rail on "auto"), after Apple's HIG:
//  - iPhone Duo unfolded in landscape and phones in landscape (701px+): vertical controls at the side (rail)
//  - iPad and other tablets: rail at the right in landscape, tab bar at the top in portrait
//  - phones in portrait (also the iPhone Duo, folded and unfolded): tab bar at the bottom
// The rail is off unless it is chosen in the options ("auto" or "on"). PCs never get it automatically.
const UA = navigator.userAgent;
const RAIL_AUTO = ["(horizontal-viewport-segments: 2)", "(orientation: landscape)", "(max-height: 560px)"].map((q) => matchMedia(q));
const TOUCH_DEVICE = navigator.maxTouchPoints > 0 && !/Windows|CrOS|Linux x86_64/.test(UA) && /iPad|iPhone|Android|Macintosh/.test(UA);
const PHONE = /iPhone|iPod/.test(UA) || /Android.*Mobile/.test(UA);
function railWanted() {
  if (RAIL_AUTO[0].matches) return true;
  return TOUCH_DEVICE && RAIL_AUTO[1].matches && (!PHONE || innerWidth >= 701);
}
function applyRail() {
  const p = pref("siderail", pref("navrail", "") === "on" ? "on" : "off");   // off unless chosen; "navrail": up to 1.1 "auto" was the default
  const on = p === "on" || (p === "auto" && railWanted());
  document.body.classList.toggle("rail", on);
  document.body.classList.toggle("railicons", on && (TOUCH_DEVICE || PHONE || RAIL_AUTO[2].matches || innerWidth < 701));
  if (on) document.body.classList.remove("navopen");
  document.querySelectorAll("#nav [data-view]").forEach((b) => (b.title = b.querySelector("span")?.textContent.trim() || ""));
  document.querySelectorAll("[data-rail-opt]").forEach((b) => b.classList.toggle("on", b.dataset.railOpt === p));
  requestAnimationFrame(() => moveTabKnob(false));
}
RAIL_AUTO.forEach((m) => m.addEventListener?.("change", applyRail));
let railT; addEventListener("resize", () => { clearTimeout(railT); railT = setTimeout(applyRail, 150); });
document.querySelectorAll("[data-rail-opt]").forEach((b) => (b.onclick = () => { setPref("siderail", b.dataset.railOpt); applyRail(); }));
applyRail();
$("#phoneopen") && ($("#phoneopen").onclick = () => phoneTip(true));
$("#hamovebtn").onclick = haMove;
$("#upopen") && ($("#upopen").onclick = () => welcome12(true));
function fillSettings() {
  const st = SET(), set = (id, v) => { const e = $(id); if (e && document.activeElement !== e) e.value = v; };
  if (!cabDraft && !$("#cabeditor").contains(document.activeElement)) drawCabEditor();
  document.querySelectorAll("[data-cam]").forEach((b) => b.classList.toggle("on", b.dataset.cam === (st.camera || "off")));
  drawTodayOpts();
  $("#hmsquiet").checked = !!st.hms_quiet; $("#exthide").checked = st.show_ext === false; $("#lanctl").checked = st.lan_control === true; set("#jobdoneh", String(st.job_done_h ?? 12));
  $("#arcon").checked = st.archive !== false; set("#arcgb", String(st.archive_gb ?? 5)); $("#arcbak").checked = !!st.archive_backup; $("#arcbakrow").hidden = hostKind() !== "haapp"; document.querySelectorAll("[data-amsview]").forEach((b) => b.classList.toggle("on", b.dataset.amsview === (st.ams_view === "card" ? "card" : "printer"))); $("#fitwarn").checked = st.fit_warn !== false; $("#askempty").checked = st.ask_empty !== false; $("#showreach").checked = st.show_reach !== false;
  $("#calmset").checked = pref("calm", "0") === "1";
  $("#hlpulse").checked = pref("hlPulse", "1") !== "0" && !$("#hlpulse").disabled; $("#hldim").checked = pref("hlDim", "0") === "1";
  drawStoreOpts();
  drawRegion($("#regionbox"), () => { render(); drawPrinter?.(); toast(L("Saved")); });
  document.querySelectorAll(".cursym").forEach((e) => (e.textContent = CUR()));
  drawLetEdit();
  if (pushHa && pushHa.on !== (st.ha_on !== false) && pushHa.why !== "not set up") loadPushHa();
  $("#haon").checked = st.ha_on !== false;
  let wizOpen = false; try { wizOpen = wiz.open; } catch (e) { /* wizard not set up yet */ }
  $("#haFields").hidden = $("#haclim").hidden = st.ha_on === false && !wizOpen;   // switched off: no input fields (the wizard has no switch)
  $("#upcheck").checked = st.update_check !== false;
  document.querySelectorAll("[data-upch]").forEach((b) => b.classList.toggle("on", b.dataset.upch === (st.update_channel || "off")));
  $("#logdet").checked = !!st.log_detail;
  $("#upauto").checked = st.auto_security !== false;
  if (!$("#haclim").contains(document.activeElement)) drawClimateCfg();
  $("#spoolcount").textContent = st.empty_spools ?? 0; drawReaderTool(); drawBambuInfo(); drawOptSums(); drawHost();
  set("#setTight", st.tight_pct ?? 15); set("#setMinAll", st.min_stock_all ?? 0); set("#setAmsHum", st.ams_hum_max ?? 0); set("#setReturn", st.return_min ?? 0);
  set("#setDryDry", st.dry_weeks_dry); set("#setDryOther", st.dry_weeks_other);
  $("#dryon").checked = st.dry_on !== false;
  $("#minnotice").checked = st.min_notice !== false; $("#roomnotice").checked = st.room_notice !== false; $("#amshumon").checked = st.ams_hum_on !== false;
  $("#amshumrow").hidden = st.ams_hum_on === false; set("#setReaderLow", st.reader_low_pct ?? 20);
  $("#dryfields").hidden = st.dry_on === false;
  set("#setScanPause", (st.scan_pause_ms ?? 500) / 1000);
  set("#setLogRows", st.log_rows ?? 5);
  set("#setLow", st.low_remain_pct); set("#setKeep", st.backup_keep_days); set("#setPoll", st.ha_poll_seconds);
  const ha = overview?.ha || {};
  // nothing to report as long as Home Assistant is not set up
  // Home Assistant app: connected through the Supervisor, a status line only when something is wrong
  $("#haInfo").textContent = ha.detail === "not set up (optional)" || (haCfg?.managed && ha.status === "connected") ? "" : L("Status: {0}", L(ha.status ?? "–")) + (ha.detail ? " · " + tr(ha.detail) : "");
}
async function saveSettings(patch) {
  try { overview.settings = await api("api/settings", { method: "PUT", body: patch }); applyLang(); drawStorage(); fillSettings(); toast(L("Saved")); }
  catch (e) { toast(e.message); fillSettings(); }   // switches that flipped before the save show the stored value again
}
// ------------------------------------------------------------ cabinet layout editor
// pieces of the editor cards: delete icon, +/- stepper, two-way segment, switch row, slot code chips
const CE_TRASH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 7h15M9.5 7V4.8h5V7M6.5 7l.9 12.2h9.2L17.5 7M10.2 10.8v5.2M13.8 10.8v5.2"/></svg>';
const ceDel = (attr, off) => `<button type="button" class="ceicon" ${attr}${off ? " disabled" : ""} title="${esc(L("Delete"))}" aria-label="${esc(L("Delete"))}">${CE_TRASH}</button>`;
const ceStep = (attr, v, min, max, ph = "") => `<span class="cestep"><button type="button" data-step="-1" aria-label="${esc(L("Decrease"))}">−</button>` +
  `<input ${attr} type="number" min="${min}" max="${max}" inputmode="numeric" value="${v ?? ""}" placeholder="${esc(ph)}"><button type="button" data-step="1" aria-label="${esc(L("Increase"))}">+</button></span>`;
const ceSeg = (f, cur, opts) => `<div class="seg on-always ceseg" role="group">${opts.map(([v, t, tip]) =>
  `<button type="button" data-seg="${f}" data-v="${v}" class="${String(cur) === String(v) ? "on" : ""}"${tip ? ` title="${esc(tip)}"` : ""}>${t}</button>`).join("")}</div>`;
const ceRow = (attr, on, title, hint) => `<label class="tgl cerow"><span class="cerowt">${title}${hint ? `<small>${hint}</small>` : ""}</span>` +
  `<input type="checkbox" role="switch" ${attr} ${on ? "checked" : ""}><span class="tglui" aria-hidden="true"></span></label>`;
// the slot codes of a storage or reserve as a short example under the field for its code
const ceSample = (...codes) => ceSample0(...codes.map((x) => x && x.replaceAll("-", "\u2011")));      // a code never breaks at its hyphens
const ceSample0 = (a, b, back) => back ? L("e.g. {0} to {1}, back {2}", a, b || a, back) : b && b !== a ? L("e.g. {0} to {1}", a, b) : L("e.g. {0}", a);
// the +/- buttons change the field and then act like typing into it
function ceSteppers(box) {
  box.querySelectorAll(".cestep [data-step]").forEach((b) => (b.onclick = () => {
    const i = b.parentNode.querySelector("input"), v = Math.min(+i.max, Math.max(+i.min, (+i.value || 0) + +b.dataset.step));
    if (String(v) === i.value) return;
    i.value = v; i.dispatchEvent(new Event("change"));
  }));
}
// slots of one level (rod, box): its own number, else "slots per level"; the options of one slot (off, gap, dry, mats).
// A back slot has its own options when they are stored ("row-<100 + position>"), else those of the front slot before it
const lvSlots = (c, r) => (c.levels?.length >= r ? +c.levels[r - 1] : +c.per_row) || 0;
const slotOpt = (c, r, p) => { const o = c.slot_opts || {}; return (p > SLOT_BACK && `${r}-${p}` in o ? o[`${r}-${p}`] : o[`${r}-${p % SLOT_BACK}`]) || {}; };
const slotSides = (c, p) => c.depth === 2 ? [p, SLOT_BACK + p] : [p];
// a column of the storage nobody uses: removed in the front and (with two rows) in the back
const colOff = (c, r, p, f = "off") => slotSides(c, p).every((q) => slotOpt(c, r, q)[f]);
// the number of a slot: a place taken up by something else (gap) is not counted, 1 2 3 [crate] 4 5 6 (as db.slot_number)
function slotNum(c, r, p) {
  p %= SLOT_BACK; let n = p;
  for (let q = 1; q < p; q++) if (colOff(c, r, q, "gap")) n--;
  return n;
}
const cabCode = (c, r, p) => `${c.code || "?"}-${rowLab(c, r)}-${c.per_row >= 10 ? String(slotNum(c, r, p)).padStart(2, "0") : slotNum(c, r, p)}${p > SLOT_BACK ? LET().back : ""}`;
// every usable slot of a storage as [row, position], the front ones first
function cabSlots(c) {
  const out = [];
  for (const back of c.depth === 2 ? [0, SLOT_BACK] : [0]) for (let r = 1; r <= +c.rows; r++) for (let p = 1; p <= lvSlots(c, r); p++) if (!slotOpt(c, r, back + p).off) out.push([r, back + p]);
  return out;
}
const cabSlotCount = (c) => cabSlots(c).length;
// ---- the storages as pictures (the view counts, not buttons and fields)
// the colours of the spools in a storage, "row-position" -> colour
const cabOcc = (c) => new Map((overview?.slots || []).filter((s) => c.key && s.cabinet === c.key && s.kind === "cabinet" && s.spools.length).map((s) => [`${s.row}-${s.pos}`, cssCol(s.spools[0].hex)]));
// a storage drawn small: shelf boards, rods or boxes with round spools; without levels yet a faint example
function cabPic(c) {
  const unit = c.unit || "rod", some = +c.rows > 0 && +c.per_row > 0, W = 200, H = 108, f = (n) => n.toFixed(1);
  const x = some ? c : { ...c, rows: unit === "rod" ? 1 : unit === "box" ? 2 : 3, per_row: unit === "box" ? 4 : 5, levels: [], slot_opts: {} };
  const R = Math.min(+x.rows, 8), P = Math.min(14, Math.max(...Array.from({ length: R }, (_, k) => lvSlots(x, k + 1)))), occ = some ? cabOcc(c) : new Map(), deep = c.depth === 2 && unit !== "box";
  const r = Math.min(13, (W - 26) / P / 2 - .8, (H - 14) / R / (deep ? 2.9 : 2.3) - .8), st = 2 * r + 1.8, rh = Math.min((H - 10) / R, st * (deep ? 1.5 : 1) + 7);
  const w = P * st + 10, x0 = (W - w) / 2, y0 = (H - R * rh) / 2;
  const disc = (cx, cy, hex, back) => `<g${back ? ' opacity=".5"' : ""}><circle class="${hex ? "cpon" : "cpfree"}" cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}"${hex ? ` style="fill:${hex}"` : ""}/>${hex ? `<circle class="cphub" cx="${f(cx)}" cy="${f(cy)}" r="${f(r * .36)}"/>` : ""}</g>`;
  let out = unit === "level" ? `<rect class="cpbody" x="${f(x0)}" y="${f(y0)}" width="${f(w)}" height="${f(R * rh)}" rx="5"/>` : "";
  for (let k = 1; k <= R; k++) {
    const y = y0 + k * rh, cy = unit === "rod" ? y - rh / 2 : y - r - 1.6;
    if (unit === "level" && k < R) out += `<path class="cpline" d="M${f(x0)} ${f(y)}h${f(w)}"/>`;
    if (unit === "rod") out += `<path class="cpline" d="M${f(x0 - 4)} ${f(cy)}h${f(w + 8)}"/><path class="cpline" d="M${f(x0 - 4)} ${f(cy - 5)}v10M${f(x0 + w + 4)} ${f(cy - 5)}v10"/>`;
    if (unit === "box") out += `<rect class="cpbody" x="${f(x0)}" y="${f(y - rh + 2)}" width="${f(w)}" height="${f(rh - 3)}" rx="4"/><path class="cpline" d="M${f(x0 + 3)} ${f(y - rh + 2)}h${f(w - 6)}"/>`;
    for (let q = 1; q <= Math.min(P, lvSlots(x, k)); q++) {
      const cx = x0 + 5 + (q - .5) * st;
      if (deep && !slotOpt(x, k, SLOT_BACK + q).off) out += disc(cx + r * .3, cy - r * .85, occ.get(`${k}-${SLOT_BACK + q}`), true);
      if (!slotOpt(x, k, q).off) out += disc(cx, cy, occ.get(`${k}-${q}`));
    }
  }
  return `<svg class="cabpict${some ? "" : " ghost"}" viewBox="0 0 ${W} ${H}" aria-hidden="true">${out}</svg>`;
}
// a reserve drawn small: crates, the spools in them look over the edge
function resPic(r) {
  const sp = (overview?.slots || []).filter((s) => r.key && s.kind === "overflow" && s.cabinet === r.key).flatMap((s) => s.spools).slice(0, 12), n = Math.min(3, +r.areas || 1), w = n === 1 ? 92 : 56;
  let out = "";
  for (let k = 0; k < n; k++) {
    const x = 100 - (n * w + (n - 1) * 8) / 2 + k * (w + 8), mine = sp.filter((_, i) => i % n === k).slice(0, n === 1 ? 5 : 3), d = n === 1 ? 15 : 14;
    mine.forEach((q, i) => { const cx = x + w / 2 + (i - (mine.length - 1) / 2) * d; out += `<circle class="cpon" cx="${cx}" cy="50" r="13" style="fill:${cssCol(q.hex)}"/><circle class="cphub" cx="${cx}" cy="50" r="4.6"/>`; });
    if (!mine.length) for (let i = 0; i < (n === 1 ? 4 : 2); i++) out += `<circle class="cpfree" cx="${x + w / 2 + (i - (n === 1 ? 1.5 : .5)) * 21}" cy="50" r="12"/>`;
    out += `<rect class="cpcrate" x="${x}" y="50" width="${w}" height="40" rx="5"/><path class="cpline" d="M${x} 63.5h${w}M${x} 76.5h${w}"/>`;
  }
  return `<svg class="cabpict${sp.length ? "" : " nospool"}" viewBox="0 0 200 108" aria-hidden="true">${out}</svg>`;
}
// which card is open ("c0" = first storage, "r1" = second reserve): one at a time. All closed is the overview,
// so it is plain that a cabinet, boxes and reserves stand side by side.
let cedOpen = null;
const cedEach = new Set();      // storages whose levels are set one by one (also when they are still equal)
const cedMore = new Set();      // cards with "More settings" unfolded
// The tiles always stay where they are, the open card stands below them (with two storages everything jumped
// around). "on" marks the tile whose card is open.
function cedToggle(id) { const was = cedOpen; cedOpen = cedOpen === id ? null : id; drawCabEditor(); cedOpen ? cedShow() : requestAnimationFrame(() => document.querySelector(`.cedtile[data-ced="${was}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" })); }
const cedTile = (id, pic, name, sub, todo) => `<button type="button" class="cedtile${todo ? " todo" : ""}${cedOpen === id ? " on" : ""}" data-ced="${id}" aria-expanded="${cedOpen === id}">${pic}<b>${esc(name)}</b><span class="sub">${sub}</span></button>`;
const cedAdd = (id, title, sub) => `<button type="button" class="cedtile cedadd" id="${id}"><span class="cedplus" aria-hidden="true">+</span><b>${title}</b><span class="sub">${sub}</span></button>`;
const cedHead = (id, name, sub, del) => `<div class="cehead"><button type="button" class="cedclose" data-ced="${id}" aria-expanded="true"><span class="cetitle"><b>${esc(name)}</b><span class="sub">${sub}</span></span><svg class="cedchev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg></button>${del}</div>`;
const cedFold = (id, sum, body) => `<details class="cedmore" data-more="${id}"${cedMore.has(id) ? " open" : ""}><summary><span>${L("More settings")}</span>${sum ? `<small>${esc(sum)}</small>` : ""}</summary><div>${body}</div></details>`;
// the code of a new storage or reserve comes from its name: the first letter no other code starts with
function autoCode(name, others) {
  const taken = new Set(others.map((c) => String(c || "")[0]).filter(Boolean)), res = LET().res;
  return [...String(name || "").toUpperCase().replace(/[^A-ZÄÖ]/g, ""), ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].find((x) => !taken.has(x) && x !== res) || "";
}
// a name nobody uses yet: "Cabinet", "Cabinet 2" …
const freeName = (base, list) => { const has = new Set(list.map((x) => (x.name || "").trim().toLowerCase())); let n = base; for (let k = 2; has.has(n.toLowerCase()); k++) n = `${base} ${k}`; return n; };
function cedBind(box) {
  box.querySelectorAll("[data-ced]:not(.cabedit)").forEach((b) => (b.onclick = () => cedToggle(b.dataset.ced)));
  box.querySelectorAll("[data-more]").forEach((d) => (d.ontoggle = () => (d.open ? cedMore.add(d.dataset.more) : cedMore.delete(d.dataset.more))));
}
let cabDraft = null;   // working copy while there are unapplied changes
let resDraft = null;   // #174: the same for the reserves without storage unit
function resEdits() { return resDraft || JSON.parse(JSON.stringify(SET().reserves || [])); }
// beta.18: every reserve is an entry of its own: it belongs to a storage (e.g. a spare compartment in the cabinet)
// or stands on its own (e.g. a box in the basement)
// While a redraw replaces the fields, an edited field that still has the focus fires its change event; redrawing
// inside that throws "Failed to set innerHTML … blur handler" (Safari keeps the focus when a button is clicked).
// Such a nested redraw is done right after the current one instead.
function oneDraw(state, fn) {
  if (state.busy) { state.again = true; return; }
  state.busy = true;
  try { fn(); } finally { state.busy = false; }
  if (state.again) { state.again = false; oneDraw(state, fn); }
}
// "What goes in here?": everything, or material groups (a storage that names a material is filled first);
// "Dry place": the drying clock runs half as fast there (stops with a humidity sensor below the limit)
const MAT_GROUPS = ["PLA", "PETG", "TPU", "ABS", "PA", "SUP", "OTHER"];
const MAT_SENS = MAT_GROUPS.filter((g) => g !== "PLA");
const matName = (g) => ({ ABS: "ABS/ASA", PA: L("PA/PC & technical"), SUP: L("Support/PVA"), OTHER: L("Other") }[g] || g);
// short enough for a tile: "everything except PLA", "PETG, TPU", "PETG, TPU +2"
const matShort = (m) => MAT_SENS.length === m.length && !m.includes("PLA") ? L("everything except PLA") : m.length > 3 ? m.slice(0, 2).map(matName).join(", ") + " +" + (m.length - 2) : m.map(matName).join(", ");
// "What goes in here?": first everything or only some, the material chips only for "only some" (one tap on
// "Moisture-sensitive" lit up six chips at once, that was a fright). Open "only some" with nothing picked yet is kept in matOnly.
const matOnly = new Set();
function ceMats(attr, mats, title, note = "") {
  const m = mats || [], all = !m.length, open = !all || matOnly.has(attr);
  const missing = MAT_SENS.filter((g) => !m.includes(g));
  return `<div class="cesec">${withI(title, ihelp(L("PixxelSpool puts a spool first into a storage that names its material, then into one that takes everything, then into the reserve. Example: a closed box for PETG and TPU, an open shelf for everything else."), "mats"))}</div>${note ? `<p class="sub cesecnote">${note}</p>` : ""}
    <div class="cematsbox" ${attr}><div class="seg on-always ceseg matseg" role="group"><button type="button" data-mat="*" class="${open ? "" : "on"}">${L("Everything")}</button><button type="button" data-mat="+" class="${open ? "on" : ""}">${L("Only some materials")}</button></div>
    ${open ? `<div class="cemats">${MAT_GROUPS.map((g) => `<button type="button" data-mat="${g}" class="mchip${m.includes(g) ? " on" : ""}" aria-pressed="${m.includes(g)}">${m.includes(g) ? "✓ " : ""}${esc(matName(g))}</button>`).join("")}</div>
${missing.length && m.length + missing.length < MAT_GROUPS.length ? `<div class="matquick"><button type="button" data-mat="~">${icon("drop")}${esc(L("All moisture-sensitive ones"))}</button><span class="sub">${esc(L("everything except PLA"))}</span></div>` : ""}` : ""}</div>`;
}
function matToggle(mats, v, key) {
  if (v === "*") { matOnly.delete(key); return []; }
  if (v === "+") { matOnly.add(key); return [...(mats || [])]; }
  const m = new Set(mats || []);
  if (v === "~") MAT_SENS.forEach((g) => m.add(g)); else m.has(v) ? m.delete(v) : m.add(v);
  if (m.size === MAT_GROUPS.length) { matOnly.delete(key); return []; }     // all of them is the same as everything
  matOnly.add(key);
  return MAT_GROUPS.filter((g) => m.has(g));
}
const dryRow = (attr, on) => ceRow(attr, on, "<span>" + withI(L("Is this place dry?"), ihelp(L("PixxelSpool counts how long an opened spool takes up moisture and then suggests drying it. With a humidity sensor below the limit the counting pauses.\n\nUnopened spools are left out: counting starts when you mark a spool as opened or it goes into the AMS for the first time."), "dry")) + "</span>", L("Closed, with desiccant or a dehumidifier: opened spools have to be dried only after twice the time, with a humidity sensor below the limit not at all. Unopened spools never count."));
// Safari moves the page up when the open card is replaced (the page is short for a moment). The place on the page stays:
// the editors keep their height meanwhile and the scroll position is set again. A control that was tapped keeps its
// place on the screen, also while the picture above it grows.
const CED_ATTR = ["data-step", "data-cbn", "data-d", "data-mat", "data-seg", "data-v", "data-f", "data-rf", "data-shape", "data-each", "data-cbt"];
function cedSig(el) {
  const card = el?.closest?.(".cabedit"); if (!card) return "";
  const own = CED_ATTR.filter((a) => el.hasAttribute(a)).map((a) => `[${a}="${CSS.escape(el.getAttribute(a))}"]`).join("");
  const f = el.hasAttribute("data-step") && el.parentNode.querySelector("input"), fa = f && ["data-f", "data-rf"].find((a) => f.hasAttribute(a));
  return own && `.cabedit[data-ced="${card.dataset.ced}"] ${fa ? `.cestep:has([${fa}="${f.getAttribute(fa)}"]) ` : ""}${own}`;
}
let cedTap = null, cedKeep = false;      // the control tapped last
document.addEventListener("click", (e) => { cedTap = e.target.closest?.(".cabedit") ? e.target.closest("button, input, select") : null; }, true);
function keepView(fn) {
  if (cedKeep) return fn();
  cedKeep = true;
  const eds = [$("#cabeditor"), $("#reseditor")].filter(Boolean), sc = wiz.open ? $("#wizbody") : document.scrollingElement, y = sc?.scrollTop;
  const el = cedTap?.isConnected ? cedTap : null, sig = cedSig(el), top = el?.getBoundingClientRect().top, focused = el && document.activeElement === el;
  const before = cabSnap();
  eds.forEach((e) => (e.style.minHeight = e.offsetHeight + "px"));
  try { fn(); } finally {
    eds.forEach((e) => (e.style.minHeight = "")); cedKeep = false;
    if (sc) sc.scrollTop = y;
    const ms = cabFlip(before), now = sig && $(sig);
    if (now && focused && now.matches("button, input[type=checkbox]")) now.focus({ preventScroll: true });
    if (now && sc) {
      const hold = () => { const d = now.isConnected ? now.getBoundingClientRect().top - top : 0; if (Math.abs(d) > .5) sc.scrollTop += d; };
      hold();
      if (ms) { const t0 = performance.now(), tick = () => { if (!now.isConnected) return; hold(); if (performance.now() - t0 < ms + 40) requestAnimationFrame(tick); }; requestAnimationFrame(tick); }
    }
  }
}
function drawResEditor() { oneDraw(drawResEditor, () => keepView(drawResEditorNow)); }
function drawResEditorNow() {
  $("#cabreset").hidden = !cabDraft && !resDraft;     // "Discard" only while there are changes
  $("#cabapply").disabled = !cabDraft && !resDraft;
  const box = $("#reseditor"); if (!box) return;
  const list = resEdits(), cabs = cabEdits().filter(cabRef);
  const occ = (key) => (overview?.slots || []).filter((s) => s.kind === "overflow" && s.cabinet === key).reduce((n, s) => n + s.spools.length, 0);
  let card = "";
  const tiles = list.map((r, i) => {
    const id = "r" + i, at = r.cab && cabs.find((c) => cabRef(c) === r.cab), n = occ(r.key);
    const sub = `${esc(at ? L("in {0}", cabCall(at)) : L("place of its own"))}${+r.areas > 1 ? " · " + esc(Lp(+r.areas, "{0} reserve area", "{0} reserve areas")) : ""}${n ? " · " + esc(Lp(n, "{0} spool", "{0} spools")) : ""}`;
    const tile = cedTile(id, resPic(r), r.name || L("New reserve"), sub); if (cedOpen !== id) return tile;
    const more = [r.dry ? L("dry") : "", r.rare ? L("rarely used colors") : ""].filter(Boolean).join(" · ");
    card = `<div class="cabedit resedit" data-ri="${i}" data-ced="${id}">
      ${cedHead(id, r.name || L("New reserve"), sub, ceDel(`data-rdel="${i}"`))}
      <div class="cedbody"><div class="cedview">${resPic(r)}</div>
      <div class="cedside">
        <label>${L("Name")}<input data-rf="name" value="${esc(r.name || "")}" maxlength="24" placeholder="${L("e.g. Box in the basement")}"></label>
        <label>${L("Where is it?")}<select data-rf="cab"><option value="">${L("Own place")}</option>${cabs.map((c) => `<option value="${esc(cabRef(c))}" ${r.cab === cabRef(c) ? "selected" : ""}>${esc(L("in {0}", cabCall(c)))}</option>`).join("")}</select></label>
        <label>${L("How many crates or compartments?")}${ceStep('data-rf="areas"', r.areas || 1, 1, 99)}</label>
      </div></div>
      ${ceMats(`data-rmats="${i}"`, r.mats, L("What goes into this reserve?"))}
      ${cedFold(id, more, `<div class="celist">${dryRow('data-rf="dry"', r.dry)}${ceRow('data-rf="rare"', r.rare, L("Move rarely used colors here?"), L("When the storage is full and a new color comes, a color not printed for some months (3 unless you set otherwise) moves here and frees its slot. Printed again, it gets a free slot in storage. This includes unopened spools: for them the time counts from their arrival."))}</div>
        <div class="cegrid">${r.rare ? `<label>${L("Rarely used after (months)")}${ceStep('data-rf="rare_months"', r.rare_months || 3, 1, 12)}</label>` : ""}
        <label>${L("Code for slot codes")}<input data-rf="code" value="${esc(r.code || "")}" maxlength="3" autocapitalize="characters" placeholder="${L("e.g. K")}"><small class="cehint">${esc(ceSample(`${LET().res}-${r.code || "?"}1`, (+r.areas || 1) > 1 ? `${LET().res}-${r.code || "?"}${+r.areas}` : ""))}</small></label></div>`)}
      <div class="cedfoot"><button type="button" data-ced="${id}">${L("Collapse")}</button></div></div>`;
    return tile;
  }).join("");
  box.innerHTML = `<h4>${withI(L("Reserves"), ihelp(L("A place without fixed slots. This goes in there:\n• further spools of a color that already has its slot\n• new spools when the storage is full\n• colors you rarely use, if you switch that on\n• everything you put there yourself, e.g. stock or opened leftovers\nWhen a spool on its slot is used up, PixxelSpool suggests the one from the reserve."), "reserve"))}</h4>
    <p class="sub">${L("For every spool without a fixed slot: stock, doubles, or when the storage is full. Just put them in.")}</p>
    <div class="cedgrid">${tiles}${cedAdd("resadd", L("Add reserve"), L("e.g. a crate in the corner or a box in the basement"))}${card}</div>`;
  cedBind(box);
  $("#resadd").onclick = () => addRes();
  ceSteppers(box);
  box.querySelectorAll("[data-rf]").forEach((el) => (el.onchange = () => {
    const d = resEdits(), i = +el.closest("[data-ri]").dataset.ri, f = el.dataset.rf;
    const own = !SET().reserves?.some((x) => x.key === d[i].key && x.code === d[i].code), rest = d.filter((_, k) => k !== i).map((x) => x.code);
    if (f === "name" && own && d[i].code === autoCode(d[i].name, rest)) d[i].code = autoCode(el.value, rest);      // a new one: the code follows the name
    d[i][f] = el.type === "checkbox" ? el.checked : f === "areas" ? +el.value || 1 : f === "rare_months" ? Math.min(12, Math.max(1, +el.value || 3)) : f === "code" ? el.value.toUpperCase().trim() : el.value;
    // a reserve in a storage takes over its dry place and materials (can be changed afterwards)
    if (f === "cab" && el.value) { const c = cabEdits().find((x) => cabRef(x) === el.value); if (c) { d[i].dry = !!c.dry; d[i].mats = [...(c.mats || [])]; } }
    resDraft = d; drawResEditor(); notApplied();
  }));
  box.querySelectorAll("[data-rmats] [data-mat]").forEach((b) => (b.onclick = () => {
    const d = resEdits(), i = +b.closest("[data-rmats]").dataset.rmats;
    d[i].mats = matToggle(d[i].mats, b.dataset.mat, `data-rmats="${i}"`); resDraft = d; drawResEditor(); notApplied();
  }));
  box.querySelectorAll("[data-rdel]").forEach((b) => (b.onclick = () => {
    const d = resEdits(); d.splice(+b.dataset.rdel, 1); resDraft = d; cedOpen = null; drawResEditor(); notApplied();
  }));
}
// reserves that belong to a storage
// a new storage has no key before it is saved: until then "tmp" stands for it, the server puts the real key in its place
const cabRef = (c) => c.key || c.tmp || "";
const cabCall = (c) => c.name?.trim() || c.code || L("New storage");
const resIn = (key, list = resEdits()) => key ? list.filter((r) => r.cab === key) : [];
function cabEdits() { return cabDraft || JSON.parse(JSON.stringify(CABS())); }
function spoolsIn(key) { return (overview?.slots || []).filter((s) => s.cabinet === key).reduce((n, s) => n + s.spools.length, 0); }
function occupiedIn(key) { return (overview?.slots || []).filter((s) => s.cabinet === key && s.spools.length).length; }
// in the setup assistant "Next" saves, so there is no "not applied yet" note there
function notApplied() { drawLetEdit(); $("#cabapply").disabled = $("#cabreset").hidden = !cabDraft && !resDraft; $("#cabmsg").innerHTML = wiz.open ? "" : `<p class="sub">${L("Not applied yet. Your spools stay assigned, a backup is made first.")}</p>`; }
// setup assistant on a new installation: the storage form starts empty instead of showing the default storage
function blankCabDraft() {
  const c = CABS();
  if (SET().setup_done || c.length !== 1 || (overview?.stats?.spools ?? 0) > 0) return;
  const d = c[0];
  if (d.code !== "S" || d.name !== "1" || d.rows !== 3 || d.per_row !== 6) return;
  cabDraft = [{ ...d, unit: "level", name: "", code: "", label: "", rows: "", per_row: "" }];
  // the reserve of that default storage goes too: a reserve is only there when the user adds one
  const r = SET().reserves || [];
  if (r.length === 1 && r[0].cab === d.key && r[0].code === d.code) resDraft = [];
}
const cabFilled = (c) => c.name?.trim() && c.code?.trim() && +c.rows > 0 && +c.per_row > 0;
// required fields still empty: a pop-up names them per storage, the fields are marked and the first one gets the focus
async function cabMissingAsk() {
  const need = [["name", "Name"], ["code", "Code for slot codes"], ["rows", null]];
  const lab = (c, f) => f === "rows" ? L("Choose whether it is a cabinet, a rod or boxes") : L(need.find((x) => x[0] === f)[1]);
  const empty = (c, f) => f === "rows" ? !(+c.rows > 0 && +c.per_row > 0) : !String(c[f] ?? "").trim();
  const list = cabEdits(), lines = [];
  list.forEach((c, i) => {
    const miss = empty(c, "rows") ? ["rows"] : need.map(([f]) => f).filter((f) => empty(c, f));      // name and code come with the shape
    if (!miss.length) return;
    lines.push(`<li><b>${esc(c.name?.trim() || L("Storage {0}", i + 1))}:</b> ${miss.map((f) => esc(lab(c, f))).join(", ")}</li>`);
  });
  await ask(`<p>${esc(L("A few details are still missing:"))}</p><ul class="missinglist">${lines.join("")}</ul>`,
    { block: true, noCancel: true, title: L("Not complete yet"), ok: L("Fill in") });
  const bad = list.findIndex((c) => need.some(([f]) => empty(c, f)));
  if (bad < 0) return;
  cedOpen = "c" + bad; drawCabEditor();
  need.filter(([f]) => empty(list[bad], f)).forEach(([f]) => $("#cabeditor").querySelector(f === "rows" ? ".cedshapes" : `[data-f="${f}"]`)?.classList.add("missing"));
  if (empty(list[bad], "code")) { const m = $("#cabeditor").querySelector(".cedmore"); if (m) m.open = true; }
  const first = $("#cabeditor").querySelector(".missing");
  if (first) { first.scrollIntoView({ block: "center", behavior: "smooth" }); first.focus({ preventScroll: true }); }
}
function drawCabEditor() { oneDraw(drawCabEditor, () => keepView(drawCabEditorNow)); }
function drawCabEditorNow() {
  drawResEditor();
  const list = cabEdits();
  let card = "";
  const tiles = list.map((c, i) => {
    const id = "c" + i, unit = c.unit || "rod", lvl = unit === "level", box = unit === "box", some = +c.rows > 0 && +c.per_row > 0;
    const occ = c.key ? occupiedIn(c.key) : 0, res = resIn(cabRef(c));
    const what = [c.mats?.length ? matShort(c.mats) : "", occ ? L("{0} used", occ) : ""], list1 = (x) => esc(x.filter(Boolean).join(" · "));
    const tile = cedTile(id, cabPic(c), c.name || L("New storage"), some ? list1([box ? Lp(+c.rows, "{0} box", "{0} boxes") : "", Lp(cabSlotCount(c), "{0} slot", "{0} slots"), ...what]) : esc(L("Tap to set it up")), !some);
    if (cedOpen !== id) return tile;
    const sub = list1(what);
    const head = cedHead(id, c.name || L("New storage"), some ? sub : "", list.length < 2 ? "" : ceDel(`data-cedel="${i}"`));
    const shape = (u, name) => `<button type="button" data-shape="${u}" class="${some && unit === u ? "on" : ""}" aria-pressed="${some && unit === u}">${cabPic({ unit: u })}<span>${name}</span></button>`;
    const shapes = `<div class="cedshapes" role="group">${shape("level", L("Cabinet or shelf"))}${shape("rod", L("Rod"))}${shape("box", L("Boxes"))}</div>`;
    // a new storage: first only the one question
    if (!some) { card = `<div class="cabedit" data-i="${i}" data-ced="${id}">${head}<h5 class="cedq">${L("Where do you store your spools?")}</h5>${shapes}</div>`; return tile; }
    const codes = cabSlots(c).filter(([, p]) => p < SLOT_BACK).map(([r, p]) => cabCode(c, r, p)), sample = ceSample(codes[0] || cabCode(c, 1, 1), codes.at(-1), c.depth === 2 ? cabCode(c, 1, SLOT_BACK + 1) : "");
    const each = cedEach.has(id) || !!c.levels?.length;
    const more = [c.depth === 2 ? L("2 rows") : "", c.dry ? L("dry") : "", c.multi ? L("several spools of one color") : "", c.lock ? L("fixed slots") : ""].filter(Boolean).join(" · ");
    card = `<div class="cabedit" data-i="${i}" data-ced="${id}">${head}
      <div class="cedbody"><div class="cedview">${cabBuild(c, each)}</div>
      <div class="cedside">
        <label>${L("Name")}<input data-f="name" value="${esc(c.name)}" maxlength="24" placeholder="${L("e.g. Cabinet")}"></label>
        ${shapes}
        <label>${L(box ? "How many boxes?" : lvl ? "How many levels?" : "How many rods?")}${ceStep('data-f="rows"', c.rows, 1, 26)}</label>
        ${each ? "" : `<label>${L(box ? "How many spools fit in one box?" : lvl ? "How many spools fit side by side on a level?" : "How many spools fit on a rod?")}${ceStep('data-f="per_row"', c.per_row, 1, 40)}</label>`}
        <button type="button" class="linkbtn" data-each>${L(each ? "The same number everywhere" : "Not the same number everywhere?")}</button>
      </div></div>
      ${ceMats(`data-cmats="${i}"`, c.mats, L("What goes into this storage?"), L("Applies to all slots. To set a single slot differently, tap it in the picture."))}
      ${cedFold(id, more, `<div class="celist">${box ? "" : ceRow('data-f="depth"', c.depth === 2, L("Do spools stand in two rows, one behind the other?"), L("Every slot then gets a back slot. New spools go to the front first."))}${dryRow('data-f="dry"', c.dry)}${ceRow('data-f="multi"', c.multi, L("Store several spools of the same color here?"), L("Otherwise further spools go in the reserve."))}${ceRow('data-f="lock"', c.lock, L("Does every color keep its slot here?"), L("The slot stays free for its color, even when the spool is empty. New colors get a slot of their own as long as there is room."))}${ceRow('data-f="line_rows"', c.line_rows, L(box ? "Start each line in a new box?" : unit === "rod" ? "Start each line on a new rod?" : "Start each line on a new level?"), L("E.g. PLA Basic on level 1, PLA Matte from level 2 on, even if level 1 still has room. Used for new spools and when tidying up."))}${c.lower_from ? ceRow('data-f="lower_beside"', c.lower_beside, L("Show the lower part on the right"), L("Only when the screen is wide enough.")) : ""}</div>
        <div class="cegrid">
          <label>${L("Code for slot codes")}<input data-f="code" value="${esc(c.code)}" maxlength="3" autocapitalize="characters" placeholder="${L("e.g. S")}"><small class="cehint">${esc(sample)}</small></label>
          <label>${L("Purpose / label")}<input data-f="label" value="${esc(c.label || "")}" maxlength="24" placeholder="${L("e.g. PLA")}"></label>
          <label>${L("Numbering")}${ceSeg("numbering", c.numbering === "alpha" ? "alpha" : "num", [["num", "1, 2, 3"], ["alpha", "A, B, C"]])}</label>
          ${+c.rows > 1 ? `<label><span>${withI(L(lvl ? "Divider above level" : box ? "Divider above box" : "Divider above rod"), ihelp(L("Splits the storage into an upper and a lower part, for example when other materials lie at the bottom. On wide screens the lower part can stand beside it on the right."), "line"))}</span><select data-f="lower_from"><option value="0">${L("no divider")}</option>${Array.from({ length: Math.max(0, c.rows - 1) }, (_, k) => k + 2).map((r) => `<option value="${r}" ${c.lower_from === r ? "selected" : ""}>${rowLab(c, r)}</option>`).join("")}</select></label>` : ""}
        </div>`)}
      <div class="cedfoot"><button type="button" data-ced="${id}">${L("Collapse")}</button></div></div>`;
    return tile;
  }).join("");
  const ready = list.filter((c) => +c.rows > 0 && +c.per_row > 0), total = ready.reduce((n, c) => n + cabSlotCount(c), 0);
  $("#cabeditor").innerHTML = `<h4 class="cedtitle">${L("Your storages")}${ready.length ? `<span class="cedtotal">${ready.length > 1 ? esc(Lp(ready.length, "{0} storage unit", "{0} storage units")) + " · " : ""}<b data-count="${total}">${esc(Lp(total, "{0} slot", "{0} slots"))}</b></span>` : ""}</h4>
    <p class="sub">${L("Each place is a storage of its own: a cabinet, a rod on the wall, a stack of boxes.")}</p>
    <div class="cedgrid">${tiles}${cedAdd("cabadd", L("Add another storage"), L("e.g. a rod on the wall or a few boxes"))}${card}</div>`;
  cedBind($("#cabeditor"));
  $("#cabadd").onclick = () => addCab();
  $("#cabeditor").querySelectorAll("[data-shape]").forEach((b) => (b.onclick = () => {
    const i = +b.closest(".cabedit").dataset.i, d = cabEdits(), c = d[i], u = b.dataset.shape;
    if (b.classList.contains("on")) return;
    const names = { level: L("Cabinet"), rod: L("Rod"), box: L("Boxes") }, some = +c.rows > 0 && +c.per_row > 0, rest = d.filter((_, k) => k !== i);
    const set = { unit: u };
    if (!some) Object.assign(set, { rows: { level: 3, rod: 1, box: 2 }[u], per_row: { level: 6, rod: 8, box: 4 }[u], levels: [], slot_opts: {} });      // something to see right away, the two numbers fit it to the real one
    if (u === "box") set.depth = 1;
    if (!c.name?.trim() || Object.values(names).some((n) => new RegExp(`^${n}( \\d+)?$`).test(c.name)) && (!c.key || !SET().setup_done)) set.name = freeName(names[u], rest);
    cabSet(i, set);
  }));
  $("#cabeditor").querySelectorAll("[data-each]").forEach((b) => (b.onclick = () => {
    const card = b.closest(".cabedit"), id = card.dataset.ced, c = cabEdits()[+card.dataset.i];
    if (cedEach.has(id) || c.levels?.length) { cedEach.delete(id); if (c.levels?.length) return cabSet(+card.dataset.i, "per_row", c.per_row); } else cedEach.add(id);
    drawCabEditor();
  }));
  const ed = $("#cabeditor");
  ceSteppers(ed);
  ed.querySelectorAll("[data-cmats] [data-mat]").forEach((b) => (b.onclick = () => {
    const i = +b.closest("[data-cmats]").dataset.cmats; cabSet(i, "mats", matToggle(cabEdits()[i].mats, b.dataset.mat, `data-cmats="${i}"`));
  }));
  ed.querySelectorAll("[data-seg]").forEach((b) => (b.onclick = (e) => {
    if (e.target.closest(".ihelp")) return;      // the ⓘ in "Boxes" only explains
    if (b.classList.contains("on")) return;
    cabSet(+b.closest(".cabedit").dataset.i, b.dataset.seg, b.dataset.seg === "depth" ? +b.dataset.v : b.dataset.v);
  }));
  ed.querySelectorAll("[data-f]").forEach((el) => (el.onchange = () => {
    const f = el.dataset.f;
    cabSet(+el.closest(".cabedit").dataset.i, f, f === "depth" ? (el.checked ? 2 : 1) : el.type === "checkbox" ? el.checked : el.type === "number" && el.value === "" ? "" : el.type === "number" || f === "lower_from" || f === "depth" ? +el.value : f === "code" ? el.value.toUpperCase().trim() : el.value);
  }));
  // the plan of the slots: − / + per level, a further level, a slot's own options
  ed.querySelectorAll("[data-cbn]").forEach((b) => (b.onclick = () => {
    const i = +b.closest(".cabedit").dataset.i, c = cabEdits()[i], r = +b.dataset.cbn;
    const lv = Array.from({ length: +c.rows }, (_, k) => lvSlots(c, k + 1));
    lv[r - 1] = Math.max(1, Math.min(40, lv[r - 1] + +b.dataset.d));
    cabSet(i, { levels: lv });
  }));
  ed.querySelectorAll("[data-cbv]").forEach((inp) => (inp.onchange = () => {
    const i = +inp.closest(".cabedit").dataset.i, c = cabEdits()[i], r = +inp.dataset.cbv;
    const lv = Array.from({ length: +c.rows }, (_, k) => lvSlots(c, k + 1));
    lv[r - 1] = Math.max(1, Math.min(40, Math.round(+inp.value) || lv[r - 1]));
    cabSet(i, { levels: lv });
  }));
  ed.querySelectorAll("[data-cbt]").forEach((b) => (b.onclick = async (e) => {
    const i = +b.closest(".cabedit").dataset.i, o = await slotMenu(cabEdits()[i], b.dataset.cbt, !!e.target.closest(".cvback"));
    if (o) cabSet(i, o);
  }));
  function cabSet(i, f, v) {
    const d = cabEdits(), before = { ...d[i] };
    if (typeof f === "object") Object.assign(d[i], f); else d[i][f] = v;
    if (f === "rows") { d[i].rows = Math.max(1, Math.min(26, +v || 1)); if (d[i].lower_from > d[i].rows) d[i].lower_from = 0; }
    if (f === "per_row") { d[i].per_row = Math.max(1, Math.min(40, +v || 1)); d[i].levels = []; }      // "slots per level" sets every level
    cabNorm(d[i]);
    // a new storage: its code follows the name (an applied one keeps it, its labels may be printed)
    const rest = d.filter((_, k) => k !== i).map((x) => x.code);
    if (!d[i].code || (d[i].name !== before.name && (!before.key || !SET().setup_done) && before.code === autoCode(before.name, rest))) d[i].code = autoCode(d[i].name, rest);
    // its reserves follow a new code or name while they still carry the old one (e.g. in the setup assistant)
    if ((d[i].code !== before.code || d[i].name !== before.name) && resIn(cabRef(before)).length) {
      const r = resEdits();
      resIn(cabRef(before), r).forEach((x) => {
        if (x.code === before.code) x.code = d[i].code;
        if ( x.name === `Reserve ${before.name}`) x.name = `Reserve ${d[i].name}`.slice(0, 24);
      });
      resDraft = r;
    }
    cabDraft = d; drawCabEditor(); notApplied();
  }
  $("#cabeditor").querySelectorAll("[data-cedel]").forEach((b) => (b.onclick = () => {
    const d = cabEdits(), c = d[+b.dataset.cedel];
    const n = c.key ? spoolsIn(c.key) : 0;
    if (n) { alert(L("“{0}” still holds {1} spools. Move them to another slot or check them out first, then the storage can be deleted.", c.name || c.code, n)); return; }
    // its reserves stay, with a place of their own
    if (resIn(cabRef(c)).length) { const r = resEdits(); resIn(cabRef(c), r).forEach((x) => (x.cab = "")); resDraft = r; }
    d.splice(+b.dataset.cedel, 1); cabDraft = d; cedOpen = null; cedEach.clear(); cedMore.clear(); drawCabEditor(); notApplied();
  }));
}
// levels and slot options stay consistent: as many levels as "rows", options only for slots that exist
function cabNorm(c) {
  const R = +c.rows || 0;
  if (c.levels?.length) {
    const lv = c.levels.slice(0, R); while (lv.length < R) lv.push(lv.at(-1) ?? +c.per_row);
    if (new Set(lv).size === 1) { c.per_row = lv[0]; c.levels = []; } else { c.levels = lv; c.per_row = Math.max(...lv); }
  }
  if (c.slot_opts) {
    c.slot_opts = { ...c.slot_opts };
    for (const k of Object.keys(c.slot_opts)) { const [r, p] = k.split("-").map(Number); if (r > R || p % SLOT_BACK > lvSlots(c, r) || (p > SLOT_BACK && c.depth !== 2)) delete c.slot_opts[k]; }
  }
}
// the storage drawn large: boards, rods or boxes with its slots. Taken slots show their spool, a tap on a slot opens
// its options. With "each" every level has − and + of its own beside it. Removed slots are one grey block; then the
// slots show their numbers. data-k names every part, so that cabFlip can move it to its new place.
function cabBuild(c, each) {
  const u = c.unit || "rod", unit = u === "box" ? "Box" : u === "level" ? "Level" : "Rod", R = +c.rows || 0, occ = cabOcc(c), deep = c.depth === 2 && u !== "box";
  const P = Math.max(1, ...Array.from({ length: R }, (_, k) => lvSlots(c, k + 1))), cols = Math.min(P, P > 12 && P % 2 === 0 && P <= 24 ? P / 2 : 12);
  const nums = Object.values(c.slot_opts || {}).some((o) => o.off);
  const tipOf = (r, p) => { const o = slotOpt(c, r, p); return [o.off ? L("removed") : cabCode(c, r, p), !o.off && o.dry ? L("Dry box") : "", !o.off && o.mats?.length ? o.mats.map(matName).join(", ") : ""].filter(Boolean).join(" · "); };
  const cls = (o, hex) => `${o.off ? " off" : ""}${o.dry && !o.off ? " dry" : ""}${o.mats?.length && !o.off ? " mats" : ""}${hex && !o.off ? " on" : ""}`;
  const bg = (k) => `<i class="cvbg" data-k="${k}"></i>`;
  const rows = Array.from({ length: R }, (_, k) => k + 1).map((r) => {
    const n = lvSlots(c, r); let slots = "";
    for (let p = 1; p <= n; p++) {
      if (colOff(c, r, p)) {      // neighbours in the same line of the picture become one block
        const a = p; while (p < n && p % cols && colOff(c, r, p + 1)) p++;
        const t = esc(Lp(p - a + 1, "{0} slot removed", "{0} slots removed"));
        slots += `<button type="button" class="cvgap" data-k="g${r}-${a}" data-cbt="${r}-${a}" style="grid-column:span ${p - a + 1}" title="${t}" aria-label="${t}"></button>`;
        continue;
      }
      const o = slotOpt(c, r, p), b = deep ? slotOpt(c, r, SLOT_BACK + p) : {}, hex = occ.get(`${r}-${p}`), bhex = occ.get(`${r}-${SLOT_BACK + p}`), tip = tipOf(r, p), btip = deep ? tipOf(r, SLOT_BACK + p) : "";
      slots += `<button type="button" class="cvs${cls(o, hex)}" data-k="s${r}-${p}" data-cbt="${r}-${p}" title="${esc(tip)}" aria-label="${esc(tip + (btip ? ", " + btip : ""))}"${hex ? ` style="--c:${hex}"` : ""}>` +
        `${deep ? `<i class="cvback${cls(b, bhex)}" title="${esc(btip)}"${bhex ? ` style="--c:${bhex}"` : ""}>${b.dry && !b.off ? DROP_ICO : ""}</i>` : ""}<i class="cvdisc"></i>${o.dry && !o.off ? DROP_ICO : ""}` +
        `${o.off ? "" : o.mats?.length ? `<small>${esc(o.mats.length > 1 ? o.mats[0] + "+" : o.mats[0])}</small>` : nums ? `<small class="cvnum">${slotNum(c, r, p)}</small>` : ""}</button>`;
    }
    const lab = rowLab(c, r), aria = esc(L(unit) + " " + lab);
    return `<div class="cvrow${+c.lower_from === r ? " split" : ""}">${u === "level" && r > 1 ? `<i class="cvbg cvline" data-k="d${r}"></i>` : ""}${+c.lower_from === r ? `<i class="cvsplit" data-k="split"></i>` : ""}<span class="cvlab" data-k="l${r}" title="${aria}">${esc(lab)}</span><div class="cvslots" style="--n:${cols}">${u === "level" ? "" : bg(u + r)}${slots}</div>${each ? `<span class="cbstep" data-k="n${r}"><button type="button" data-cbn="${r}" data-d="-1" ${n <= 1 ? "disabled" : ""} aria-label="${esc(L("Fewer slots"))} ${aria}">−</button>` +
      `<input type="number" inputmode="numeric" min="1" max="40" value="${n}" data-cbv="${r}" aria-label="${aria}"><button type="button" data-cbn="${r}" data-d="1" ${n >= 40 ? "disabled" : ""} aria-label="${esc(L("More slots"))} ${aria}">+</button></span>` : ""}</div>`;
  }).join("");
  const count = cabSlotCount(c), levels = u === "box" ? Lp(R, "{0} box", "{0} boxes") : u === "level" ? Lp(R, "{0} level", "{0} levels") : Lp(R, "{0} rod", "{0} rods");
  return `<div class="cabview ${u}${each ? " each" : ""}${deep ? " deep" : ""}"><div class="cvframe">${u === "level" ? bg("level") : ""}${rows}</div></div>
    <p class="cvcount">${esc(levels)} · <b data-count="${count}">${esc(Lp(count, "{0} slot", "{0} slots"))}</b></p>
    <p class="sub cvhint">${esc(L(deep ? "Tap a slot in front or behind to remove it, make it a dry box or keep it for one material." : "Tap a slot to remove it, make it a dry box or keep it for one material."))}</p>`;
}
// where every part of the open picture stands (cabSnap, before a redraw), and from there to its new place (cabFlip):
// new slots pop up, removed ones shrink away, the frame grows or shrinks along. Returns how long that takes.
function cabSnap() {
  const card = $("#cabeditor .cabedit"), view = card?.querySelector(".cabview"); if (!view) return null;
  const o = view.getBoundingClientRect(), parts = new Map();
  view.querySelectorAll("[data-k]").forEach((el) => { const r = el.getBoundingClientRect(); parts.set(el.dataset.k, { el, x: r.left - o.left + view.scrollLeft, y: r.top - o.top, w: r.width, h: r.height }); });
  return { id: card.dataset.ced, cls: view.className, h: o.height, left: view.scrollLeft, parts, counts: [...$("#cabeditor").querySelectorAll("[data-count]")].map((b) => b.dataset.count) };
}
function cabFlip(old) {
  if (!old) return 0;
  const card = $("#cabeditor .cabedit"), view = card?.querySelector(".cabview");
  if (!view || card.dataset.ced !== old.id) return 0;
  view.scrollLeft = old.left;
  if (document.documentElement.classList.contains("calm") || !view.animate || view.querySelectorAll("[data-k]").length > 500) return 0;
  const O = { duration: 340, easing: "cubic-bezier(.22,.8,.3,1)" }, now = cabSnap(), unit = (c) => c.match(/\b(level|rod|box)\b/)?.[0], same = unit(old.cls) === unit(now.cls);
  let moved = false;
  for (const [k, n] of now.parts) {
    const a = old.parts.get(k), isBg = n.el.matches(".cvbg, .cvsplit"), isSlot = n.el.matches(".cvs, .cvgap");
    if (!a || (isBg && !same)) { moved = true; n.el.animate(isSlot ? [{ opacity: 0, transform: "scale(.3)" }, { opacity: 1, transform: "none" }] : [{ opacity: 0 }, { opacity: 1 }], O); continue; }
    const dx = a.x - n.x, dy = a.y - n.y;
    if (Math.abs(dx) < .5 && Math.abs(dy) < .5 && Math.abs(a.w - n.w) < .5 && Math.abs(a.h - n.h) < .5) continue;
    moved = true;
    if (isBg) { const l = n.el.offsetLeft, t = n.el.offsetTop; n.el.animate([{ left: l + dx + "px", top: t + dy + "px", width: a.w + "px", height: a.h + "px" }, { left: l + "px", top: t + "px", width: n.w + "px", height: n.h + "px" }], O); }
    else n.el.animate([{ transformOrigin: "0 0", transform: `translate(${dx}px,${dy}px)${isSlot ? ` scale(${a.w / n.w},${a.h / n.h})` : ""}` }, { transformOrigin: "0 0", transform: "none" }], O);
  }
  for (const [k, a] of old.parts) {
    if (now.parts.has(k)) continue;
    moved = true;
    const g = a.el, isBg = g.matches(".cvbg, .cvsplit"), isSlot = g.matches(".cvs, .cvgap");
    if (isBg && !same) continue;
    g.removeAttribute("data-k"); g.removeAttribute("data-cbt"); g.setAttribute("aria-hidden", "true"); g.tabIndex = -1; g.classList.add("cvghost");
    Object.assign(g.style, { left: a.x + "px", top: a.y + "px", width: a.w + "px", height: a.h + "px" });
    isBg ? view.prepend(g) : view.append(g);
    g.animate(isSlot ? [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(.3)" }] : [{ opacity: 1 }, { opacity: 0 }], { ...O, duration: 240, fill: "forwards" }).onfinish = () => g.remove();
  }
  if (Math.abs(old.h - now.h) > .5) {
    view.classList.add("moving");
    const an = view.animate([{ height: old.h + "px" }, { height: now.h + "px" }], O); an.onfinish = an.oncancel = () => view.classList.remove("moving");
  }
  // the number of slots: a short nudge when it changed
  [...$("#cabeditor").querySelectorAll("[data-count]")].forEach((b, i) => { if (old.counts[i] !== undefined && old.counts[i] !== b.dataset.count) b.animate([{ transform: "scale(1.28)", color: "var(--accent)" }, { transform: "none" }], { duration: 420, easing: "ease-out" }); });
  return moved ? O.duration : 0;
}
const DROP_ICO = '<svg class="dropico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3c3.5 4.5 6 7.6 6 11a6 6 0 0 1-12 0c0-3.4 2.5-6.5 6-11z"/></svg>';
// The window of one slot (with two rows: of the front and of the back slot): dry box, only some materials, remove it or
// several side by side. On removed slots: use them again, count on behind them or not. Resolves with what changes in
// the storage, or null.
async function slotMenu(c, key, back) {
  const r = +key.split("-")[0], N = lvSlots(c, r), deep = c.depth === 2, D = deep ? [0, SLOT_BACK] : [0], applied = !!c.key && !!SET().setup_done;
  let p = +key.split("-")[1], side = back && deep ? 1 : 0, n = 1, both = false;
  const at = (q, d) => ({ ...slotOpt(c, r, d + q) }), gone = colOff(c, r, p);
  if (gone) { while (p > 1 && colOff(c, r, p - 1)) p--; while (p + n <= N && colOff(c, r, p + n)) n++; both = true; }
  const o = D.map((d) => at(p, d)), later = (q) => { for (let x = q + 1; x <= N; x++) if (!colOff(c, r, x)) return true; return false; };
  let count = gone && colOff(c, r, p, "gap");
  const off = () => !!o[side].off;
  // as many as stand side by side in the same state
  const max = () => { let k = 1; while (p + k <= N && (both && !off() ? !colOff(c, r, p + k) : !!slotOpt(c, r, D[side] + p + k).off === off())) k++; return k; };
  const chips = () => `<button type="button" data-mat="*" class="mchip${!o[side].mats?.length ? " on" : ""}">${L("Everything")}</button>` +
    MAT_GROUPS.map((g) => `<button type="button" data-mat="${g}" class="mchip${o[side].mats?.includes(g) ? " on" : ""}">${esc(matName(g))}</button>`).join("");
  const title = () => gone ? L("Removed slots") : off() ? L("Removed slot") : L("Slot {0}", cabCode(c, r, D[side] + p));
  const label = () => off() ? (n > 1 ? L("Use {0} slots again", n) : L("Use the slot again")) : n > 1 ? L("Remove {0} slots", n) : L("Remove slot");
  const body = () => `${deep && !gone ? `<div class="seg on-always ceseg sideseg" role="group">${[L("Front"), L("Behind")].map((t, i) => `<button type="button" data-side="${i}" class="${side === i ? "on" : ""}">${t}</button>`).join("")}</div>` : ""}
    ${off() ? `<p class="sub">${esc(L(gone ? "Something else stands here, or the place stays empty." : "This slot is removed."))}${gone && applied && count && later(p + n - 1) ? " " + esc(L("When you use the slots again, the ones behind them get new numbers.")) : ""}</p>` :
    `<div class="celist">${ceRow('data-so="dry"', o[side].dry, L("Is this slot a dry box?"), L("Closed, with desiccant: drying becomes due here only after twice the time."))}</div>
    <div class="cesec">${L("What goes in here?")}</div><div class="cemats">${chips()}</div>
    <div class="cesec">${L("Does something else stand here, e.g. a crate?")}</div>`}
    ${gone ? (later(p + n - 1) ? `<div class="celist">${ceRow('data-so="count"', count, L("Count on behind the gap?"), esc(gapLine(c, r, p, n, true)) + "<br>" + esc(L("Otherwise: {0}", gapLine(c, r, p, n, false))))}</div>` : "") :
    `<div class="celist"><div class="cerow slotn"><span class="cerowt">${L(off() ? "How many slots side by side come back?" : "How many slots side by side go?")}</span>${ceStep('data-so="n"', n, 1, max())}</div>${deep && !off() ? ceRow('data-so="both"', both, L(side ? "Also the ones in front?" : "Also the ones behind?"), "") : ""}</div>`}`;
  const pr = ask(`<div class="slotmenu">${body()}</div>`, { block: true, noCancel: true, title: title(), ok: L("Done"), cls: "slotdlg", extra: [{ label: label(), value: "off", danger: !off() }] });
  const dlg = [...document.querySelectorAll(".slotdlg")].at(-1), box = dlg?.querySelector(".slotmenu");
  const bind = () => {
    box.querySelectorAll("[data-mat]").forEach((b) => (b.onclick = () => { o[side].mats = b.dataset.mat === "*" ? [] : matToggle(o[side].mats, b.dataset.mat); draw(); }));
    box.querySelectorAll("[data-side]").forEach((b) => (b.onclick = () => { side = +b.dataset.side; n = 1; both = false; draw(); }));
    const on = (k, f) => { const e = box.querySelector(`[data-so="${k}"]`); if (e) e.onchange = () => f(e); };
    on("dry", (e) => (o[side].dry = e.checked)); on("count", (e) => (count = e.checked));
    on("both", (e) => { both = e.checked; n = Math.min(n, max()); draw(); });
    on("n", (e) => { n = Math.min(max(), Math.max(1, Math.round(+e.value) || 1)); draw(); });
    ceSteppers(box);
  };
  const draw = () => {
    box.innerHTML = body(); dlg.querySelector("h3").textContent = title();
    const b = dlg.querySelector('[data-dx="0"]'); b.textContent = label(); b.classList.toggle("danger", !off()); bind();
  };
  if (box) bind();
  const v = await pr;
  if (v !== "off" && v !== true) return null;
  // front and back of every column, changed and then written again: a back slot only where it differs from the front
  const cols = Array.from({ length: N + 1 }, (_, q) => D.map((d) => at(q, d))), out = { ...(c.slot_opts || {}) }, set = { slot_opts: out };
  cols[p] = o;
  const was = Array.from({ length: N + 1 }, (_, q) => q > 0 && colOff(c, r, q)), remove = !off();
  if (v === "off") for (let q = p; q < p + n; q++) (both ? D.map((_, i) => i) : [side]).forEach((i) => { if (remove) cols[q][i].off = true; else { delete cols[q][i].off; delete cols[q][i].gap; } });
  const full = (q) => cols[q].every((x) => x.off), fresh = []; for (let q = 1; q <= N; q++) if (full(q) && !was[q]) fresh.push(q);
  if (fresh.length) {
    let go = true;      // a storage in use: new numbers only when wanted (asked once)
    if (applied && Array.from({ length: N }, (_, k) => k + 1).some((q) => q > fresh[0] && !full(q))) {
      if (c.gap_ask === undefined) c.gap_ask = await gapAsk(c, r, fresh[0], fresh.length);
      go = c.gap_ask; set.gap_ask = go;
    }
    fresh.forEach((q) => cols[q].forEach((x) => { if (go) x.gap = true; else delete x.gap; }));
  } else if (gone && v === true) for (let q = p; q < p + n; q++) cols[q].forEach((x) => { if (count) x.gap = true; else delete x.gap; });
  const clean = (x) => ({ ...(x.off ? { off: true } : {}), ...(x.off && x.gap ? { gap: true } : {}), ...(x.dry ? { dry: true } : {}), ...(x.mats?.length ? { mats: x.mats } : {}) });
  for (let q = 1; q <= N; q++) {
    const [f, b] = cols[q].map(clean), fk = `${r}-${q}`, bk = `${r}-${SLOT_BACK + q}`;
    if (Object.keys(f).length) out[fk] = f; else delete out[fk];
    if (b && JSON.stringify(b) !== JSON.stringify(f)) out[bk] = b; else delete out[bk];
  }
  return set;
}
// the numbers of a level with a gap of n slots from position p on: "1 2 3 ▢ 4 5 6" counted on, or "1 2 3 ▢ 7 8 9"
function gapLine(c, r, p, n, on) {
  const x = { ...c, depth: 1, slot_opts: {} }, N = lvSlots(c, r);
  for (let q = 1; q <= N; q++) if (q >= p && q < p + n) x.slot_opts[`${r}-${q}`] = on ? { off: true, gap: true } : { off: true }; else if (colOff(c, r, q)) x.slot_opts[`${r}-${q}`] = colOff(c, r, q, "gap") ? { off: true, gap: true } : { off: true };
  const out = []; for (let q = 1; q <= N; q++) { const o = slotOpt(x, r, q); if (!o.off) out.push(slotNum(x, r, q)); else if (out.at(-1) !== "▢") out.push("▢"); }
  return out.join(" ");
}
// removing slots of a storage in use: new numbers behind the gap, or keep them
const gapAsk = (c, r, p, n) => ask(`<p>${esc(L("Which numbers should the slots behind the gap have?"))}</p>
  <div class="gapask"><div><b>${esc(L("Count on"))}</b><code>${esc(gapLine(c, r, p, n, true))}</code><small>${esc(L("The spools move along by themselves. Print the labels of this level again."))}</small></div>
  <div><b>${esc(L("Keep the numbers"))}</b><code>${esc(gapLine(c, r, p, n, false))}</code><small>${esc(L("The labels stay right, some numbers are missing."))}</small></div></div>`,
  { block: true, title: L("Numbers behind the gap"), ok: L("Count on"), cancel: L("Keep the numbers") });
// "?" next to the storage intro: what a storage is, with two drawn examples
const HELP_COLORS = ["#e5484d", "#f5a524", "#f2d544", "#46a758", "#12a594", "#3e82f7", "#8e4ec6", "#e93d82", "#8d6e63", "#f4f4f2", "#2b2b2b", "#9aa0a6"];
// spools seen from the front as they stand on a shelf or hang on a rod: edge on, the filament between two flanges
function helpSpool(x, y, w, h, i, id) {
  const fw = Math.max(1.4, w * 0.13), fh = h * 0.84;
  return `<g class="hsp"><rect class="fil" x="${(x + fw - 0.5).toFixed(2)}" y="${(y - fh / 2).toFixed(2)}" width="${(w - 2 * fw + 1).toFixed(2)}" height="${fh.toFixed(2)}" fill="${HELP_COLORS[i % HELP_COLORS.length]}"/>` +
    `<rect class="cyl" x="${(x + fw - 0.5).toFixed(2)}" y="${(y - fh / 2).toFixed(2)}" width="${(w - 2 * fw + 1).toFixed(2)}" height="${fh.toFixed(2)}" fill="url(#${id})"/>` +
    `<rect class="fl" x="${x}" y="${(y - h / 2).toFixed(2)}" width="${fw.toFixed(2)}" height="${h}" rx="${(fw / 2).toFixed(2)}"/>` +
    `<rect class="fl" x="${(x + w - fw).toFixed(2)}" y="${(y - h / 2).toFixed(2)}" width="${fw.toFixed(2)}" height="${h}" rx="${(fw / 2).toFixed(2)}"/></g>`;
}
// light from above: the round filament body is lighter at the top, darker at the bottom
const helpDefs = (id, dir = "v") => `<defs><linearGradient id="${id}" x1="0" y1="0" x2="${dir === "h" ? 1 : 0}" y2="${dir === "h" ? 0 : 1}">
  <stop offset="0" stop-color="#fff" stop-opacity=".38"/><stop offset=".35" stop-color="#fff" stop-opacity=".06"/>
  <stop offset=".7" stop-color="#000" stop-opacity=".06"/><stop offset="1" stop-color="#000" stop-opacity=".3"/></linearGradient></defs>`;
function cabHelpPic(kind) {
  if (kind === "depth") {      // #177: one level from above, a back and a front row (each spool a narrow strip)
    let out = helpDefs("hcyl-d", "h") + `<rect class="body" x="66" y="4" width="186" height="68" rx="7"/>`;
    for (let k = 0; k < 7; k++) {
      const x = 78 + k * 24.5;
      out += `<g opacity=".5"><rect class="fil" x="${x}" y="10" width="15" height="25" rx="2" fill="${HELP_COLORS[(k * 7 + 3) % 12]}"/><rect class="cyl" x="${x}" y="10" width="15" height="25" rx="2" fill="url(#hcyl-d)"/></g>` +
        `<rect class="fil" x="${x}" y="41" width="15" height="25" rx="2" fill="${HELP_COLORS[(k * 7 + 1) % 12]}"/><rect class="cyl" x="${x}" y="41" width="15" height="25" rx="2" fill="url(#hcyl-d)"/>`;
    }
    out += `<text class="dimt" x="32" y="26">${esc(L("back"))}</text><text class="dimt" x="32" y="57">${esc(L("front"))}</text>`;
    return `<svg class="cabpic" viewBox="0 0 260 76" aria-hidden="true">${out}</svg>`;
  }
  if (kind === "rod") {        // a rod on the wall, seen from the front: two brackets, the spools threaded on it side by side
    let out = helpDefs("hcyl-r") + `<path class="rod" d="M12 41h236"/>` +
      `<rect class="bracket" x="15" y="6" width="7" height="44" rx="3.5"/><rect class="bracket" x="238" y="6" width="7" height="44" rx="3.5"/>`;
    for (let i = 0; i < 8; i++) out += helpSpool(33 + i * 24.6, 41, 21, 64, i * 5 + 2, "hcyl-r");
    out += `<path class="dim" d="M33 82v4h195v-4"/><text class="dimt" x="130.5" y="99">8</text>`;
    return `<svg class="cabpic" viewBox="0 0 260 104" aria-hidden="true">${out}</svg>`;
  }
  const X = 30, W = 222, CW = W / 3, RH = 38, Y = 6;
  let out = helpDefs("hcyl-g") + `<rect class="body" x="${X}" y="${Y}" width="${W}" height="${RH * 3}" rx="6"/>`;
  for (let r = 1; r < 3; r++) out += `<path class="board" d="M${X} ${Y + r * RH}h${W}"/>`;
  for (let c = 1; c < 3; c++) out += `<path class="board" d="M${X + c * CW} ${Y}v${RH * 3}"/>`;
  for (let r = 0; r < 3; r++) {
    out += `<circle class="lvl" cx="13" cy="${Y + r * RH + RH / 2}" r="9"/><text class="lvlt" x="13" y="${Y + r * RH + RH / 2 + 3.6}">${r + 1}</text>`;
    for (let c = 0; c < 3; c++) for (let k = 0; k < 4; k++)     // standing on the board: the bottom of the compartment
      out += helpSpool(X + c * CW + 8 + k * 15.2, Y + (r + 1) * RH - 15.5, 13, 29, (r * 5 + c * 4 + k) * 7, "hcyl-g");
  }
  out += `<rect class="hl" x="${X - 3}" y="${Y - 3}" width="${W + 6}" height="${RH + 6}" rx="8"/>` +
    `<rect class="hlpill" x="${X + W + 7}" y="${Y + RH / 2 - 9}" width="26" height="18" rx="9"/><text class="hlt" x="${X + W + 20}" y="${Y + RH / 2 + 4}">12</text>` +
    `<path class="dim" d="M${X + 6} ${Y + RH * 3 + 7}v4h${CW - 12}v-4"/><text class="dimt" x="${X + CW / 2}" y="${Y + RH * 3 + 24}">4</text>`;
  return `<svg class="cabpic" viewBox="0 0 290 150" aria-hidden="true">${out}</svg>`;
}
// "?" in storage setup: first the short film with examples; "All details" opens the long text with every switch
async function storageFilm() {
  const p = ask(`<div class="stfilm"></div>`, { title: L("Setting up storage"), block: true, noCancel: true, ok: L("Got it"), cls: "helpdlg filmdlg",
    extra: [{ label: L("All details"), value: "more" }] });
  const host = [...document.querySelectorAll(".stfilm")].at(-1);
  const stop = mountIntro(host, { film: "storage" });
  const v = await p; stop();
  if (v === "more") cabHelpText();
}
$("#cabhelp").onclick = (e) => { e.stopPropagation(); storageFilm(); };
function cabHelpText() {
  const card = (pic, title, text) => `<section class="hcard"><div class="hstage">${pic}</div><h4>${title}</h4><p class="sub">${text}</p></section>`;
  const row = (ico, title, text) => `<div class="hrow"><span class="hico" aria-hidden="true"><svg viewBox="0 0 24 24">${ico}</svg></span><div><h4>${title}</h4><p class="sub">${text}</p></div></div>`;
  ask(`<div class="cabhelp">
    <p class="hlead">${L("A storage is any place where your spools have a fixed spot – a cabinet, a shelf unit, a rod on the wall or a stack of boxes. You choose the name.")}</p>
    <p class="hlead">${L("First choose what it is: a <b>cabinet</b>, a <b>rod</b> or <b>boxes</b>. Then enter how many levels it has and how many spools fit side by side. The picture grows along.")}</p>
    ${card(cabHelpPic("grid"), L("Example: shelf unit with 3 × 3 compartments"), L("4 spools fit in each compartment, so one level holds 3 × 4 = 12. Set up: <b>3 levels</b> with <b>12 slots</b> each."))}
    ${card(cabHelpPic("rod"), L("Example: a rod on the wall"), L("Set up: <b>1 rod</b> with as many spools as fit on it, here <b>8</b>."))}
    ${card(cabHelpPic("depth"), L("Two rows one behind the other"), L("If spools stand in two rows on one level, turn on the question about <b>two rows</b> under “More settings”. The back slots end in {0}, e.g. {1}. New spools go to the front first, to the back only when the front is full. Above the storage you switch between front, back and both.", esc(LET().back), esc(`S-1-3${LET().back}`)))}
    <div class="hrows">
      ${row('<rect x="3" y="5" width="8" height="6" rx="1.5"/><rect x="13" y="5" width="8" height="6" rx="1.5"/><rect x="3" y="13" width="8" height="6" rx="1.5"/><rect x="13" y="13" width="8" height="6" rx="1.5"/>', L("Boxes"), L("With “Boxes” every box is a place of its own with a code and a label. You enter how many boxes there are and how many spools fit in one."))}
      ${row('<path d="M4 7h16M4 12h10M4 17h7"/><circle cx="18" cy="16" r="3"/>', L("What goes in here?"), L("Choose which materials belong in a storage, e.g. PLA on the open shelf, PETG and TPU in the closed box. New spools are then proposed for the right storage. “Everything” takes all materials."))}
      ${row('<rect x="3" y="5" width="5" height="6" rx="1.3"/><rect x="10" y="5" width="5" height="6" rx="1.3"/><rect x="17" y="5" width="4" height="6" rx="1.3" stroke-dasharray="2 1.6"/><rect x="3" y="13" width="5" height="6" rx="1.3"/><rect x="10" y="13" width="5" height="6" rx="1.3"/>', L("Slots"), L("Not the same number everywhere? Then each level gets its own − and + in the picture. Tap a slot to make it a dry box, keep it for certain materials or remove it, also several side by side where a crate stands. With two rows the front and the back slot are set one by one."))}
      ${row('<path d="M12 3c3.5 4.5 6 7.6 6 11a6 6 0 0 1-12 0c0-3.4 2.5-6.5 6-11z"/><path d="M4 4l16 16"/>', L("Dry place"), L("Closed, with desiccant or a dehumidifier: here it takes twice as long until PixxelSpool suggests drying an opened spool."))}
      ${row('<circle cx="7" cy="12" r="4"/><circle cx="17" cy="12" r="4"/><path d="M7 12h.01M17 12h.01"/>', L("Several spools of one color"), L("When switched on, a further spool of a color gets a slot next to it in this storage. Otherwise each color has one slot and further spools of it go in the reserve. You set this for each storage."))}
      ${row('<path d="M4 6h16M4 18h16"/><path d="M3 12h18" stroke-dasharray="3 2.5"/>', L("Divider"), L("A divider splits a storage into an upper and a lower part, e.g. when the lower rods hold other materials. On a wide screen the lower part can stand on the right beside the upper part."))}
      ${row('<path d="M4 8l8-4 8 4v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M4 8h16M10 12h4"/>', L("Reserve"), L("Reserves have no fixed slots and no order. They take further spools of a color that already has its slot, new spools when the storage is full, and everything you put there yourself, e.g. stock. Add them below the storages with “Add reserve”: one that belongs to a storage (a spare compartment in the cabinet) or one with a place of its own (e.g. a box in the basement).") + " " + L("With “Move rarely used colors here?” a reserve also makes room when the storage is full: a color not printed for some months (3 unless you set otherwise) moves there, and comes back when you print it again."))}
    </div>
  </div>`, { title: L("Setting up storage"), block: true, noCancel: true, ok: L("Got it"), cls: "helpdlg" });
}
function addRes() {
  const d = resEdits(), name = freeName(L("Reserve"), d);
  d.push({ key: "", code: autoCode(name, d.map((x) => x.code)), name, areas: 1, dry: false, mats: [], cab: "" });
  resDraft = d; cedOpen = "r" + (d.length - 1); drawCabEditor(); notApplied(); cedShow();
}
function addCab() {
  const d = cabEdits();   // a new storage first asks what it is
  d.push({ key: "", tmp: "new" + Date.now(), code: "", name: "", label: "", unit: "level", rows: "", per_row: "", numbering: "num", dry: false, mats: [], lower_from: 0, lower_beside: false, depth: 1, multi: false });
  cabDraft = d; cedOpen = "c" + (d.length - 1); drawCabEditor(); notApplied(); cedShow();
}
// scrolls only when hardly anything of the open card is on the screen, and never so far that its tile is gone
function cedShow() {
  requestAnimationFrame(() => {
    const card = document.querySelector(`.cabedit[data-ced="${cedOpen}"]`), tile = document.querySelector(`.cedtile[data-ced="${cedOpen}"]`); if (!card || !tile) return;
    const sc = wiz.open ? $("#wizbody") : document.scrollingElement, b = wiz.open ? sc.getBoundingClientRect() : { top: ($("header")?.getBoundingClientRect().bottom || 0), bottom: innerHeight };
    const want = card.getBoundingClientRect().top - (b.bottom - Math.min(420, (b.bottom - b.top) * .7)), most = tile.getBoundingClientRect().top - b.top - 12;
    const by = Math.min(want, most); if (by > 0 || most < 0) sc.scrollBy({ top: most < 0 ? most : by, behavior: CALM.matches ? "auto" : "smooth" });
  });
}
// credentials go into a backup file only together with a password (the server insists on it too): the password switch
// is then on and fixed
const bkLock = (on) => { $("#bklock").checked = on; $("#bkpwrow").hidden = !on; if (on) $("#bkpw").focus(); };
$("#bkha").onchange = () => { const on = $("#bkha").checked; $("#bklock").disabled = on; if (on && !$("#bklock").checked) bkLock(true); };
// Restore: pick one of the automatic backups on the Pi (nightly, before updates, before risky actions) or a file
const bkLabel = (b) => ({ nightly: () => L("Daily backup"), "before-update": () => L("Before the update to {0}", b.detail),
  "before-restore": () => L("Before restoring a backup"), "before-layout-change": () => L("Before changing the storage"),
  "before-delete": () => L("Before deleting a spool"), "before-audit": () => L("Before the stock check"), "before-batch": () => L("Before storing many spools"),
  "before-reset": () => L("Before resetting the storage"), "before-tidy": () => L("Before tidying up"),
  "before-import": () => L("Before the import"), "before-batch-discard": () => L("Before discarding the scans") }[b.kind] || (() => L("Automatic backup")))();   // OPT-12
const bkWhen = (t) => { const d = new Date(t); return `${dateShort(t)} · ${fmtTime(d)}`; };
// after a restore: reload everything; started from the setup wizard, the wizard is done then
async function afterRestore() {
  cabDraft = null; panel = null; render(); await refresh();     // OPT-2: an open card showed the state before
  if (wiz.open) { showView("storage"); closeWizard(true); } else drawCabEditor();
  toast(L("Backup restored"));
  if (SET().setup_done && !(SET().tips_seen || []).includes("up12")) welcome12();   // a backup from before 1.2
}
async function restoreAuto(b) {
  if (!await askConfirm(L("Restore the backup from {0}? All spools and settings will be replaced by that state. The current state is backed up first.", bkWhen(b.time)), { ok: L("Restore"), danger: true })) return;
  try { await api("api/backups/restore", { method: "POST", body: { name: b.name } }); await afterRestore(); }
  catch (e) { toast(tr(e.message)); }
}
$("#bkrestore").onclick = async () => {
  let list = [];
  try { list = await api("api/backups"); } catch (e) { /* only the file choice then */ }
  let chosen = null;
  const items = list.map((b, i) => `<li><button class="bkitem" data-bk="${i}"><span class="bkico">${icon(b.kind === "nightly" ? "save" : b.kind === "before-update" ? "download" : "refresh")}</span>
      <span class="grow"><b>${esc(bkWhen(b.time))}</b><span class="sub">${esc(bkLabel(b))}</span></span><span class="chev">›</span></button></li>`).join("");
  const p = ask(`<div class="cabhelp bkpick">
      <p class="sub">${L("Automatic backups made by PixxelSpool, newest first. Or choose a backup file you downloaded.")}</p>
      ${list.length ? `<ul class="bklist">${items}</ul>` : `<p class="sub">${L("No automatic backups yet.")}</p>`}
    </div>`, { title: L("Restore backup"), block: true, ok: L("Choose file …") });
  document.querySelectorAll(".bklist [data-bk]").forEach((btn) => (btn.onclick = () => { chosen = list[+btn.dataset.bk]; btn.closest(".dlgwrap").querySelector("[data-dc]").click(); }));
  const r = await p;
  if (chosen) restoreAuto(chosen); else if (r) $("#bkfile").click();
};
// password-protected backup file: the download is made by the server and saved from here
$("#bklock").onchange = () => bkLock($("#bklock").checked);
$("#bkdl").addEventListener("click", async (e) => {
  if (!$("#bklock").checked) return;
  e.preventDefault();
  try {
    const res = await fetch("api/backup/download", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ha: $("#bkha").checked, password: $("#bkpw").value }) });
    if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(tr(d.error || res.statusText)); }
    const name = (res.headers.get("Content-Disposition") || "").match(/filename="([^"]+)"/)?.[1] || "PixxelSpool.pspbackup";
    const url = URL.createObjectURL(await res.blob());
    Object.assign(document.createElement("a"), { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    toast(L("Backup saved. Without the password it can't be restored."));
  } catch (err) { toast(err.message); $("#bkpw").focus(); }
});
$("#bkfile").onchange = async () => {
  const f = $("#bkfile").files[0]; $("#bkfile").value = ""; if (!f) return;
  if (!await askConfirm(L("Restore “{0}”? All spools and settings will be replaced by the state from the backup. PixxelSpool backs up the current state first.", f.name), { ok: L("Restore"), danger: true })) return;
  try {
    const send = (pw) => fetch("api/backup/restore", { method: "POST", body: f,
      headers: { "Content-Type": "application/octet-stream", ...(pw ? { "X-Backup-Password": encodeURIComponent(pw) } : {}) } });
    let res = await send(""), data = await res.json().catch(() => ({}));
    if (data.need_password) {
      const pw = await ask(L("This backup is protected with a password. Please enter it."), { title: L("Password"), ok: L("Restore"), input: { value: "", type: "password" } });
      if (!pw) return;
      res = await send(pw); data = await res.json().catch(() => ({}));
    }
    if (!res.ok) throw new Error(tr(data.error || data.detail || res.statusText));
    await afterRestore();
  } catch (e) { toast(e.message); }
};
$("#cabreset").onclick = () => { cabDraft = null; resDraft = null; drawCabEditor(); drawLetEdit(); $("#cabmsg").innerHTML = ""; };
// what saving the storage does beyond the obvious (the server's dry run): one question that lists it, none when nothing
async function cabChangeAsk(chk) {
  const li = [], ren = chk.renamed || [], sep = ", ";
  if (ren.length && SET().setup_done) li.push(Lp(ren.length, "{0} slot code changes, e.g. {1}. Labels you have printed show the old code: print them again afterwards.",
    "{0} slot codes change, e.g. {1}. Labels you have printed show the old codes: print them again afterwards.", ren.slice(0, 2).map(([a, b]) => `${tr(a)} → ${tr(b)}`).join(sep)));
  if ((chk.kept || []).length) li.push(L("These slots kept free for a color go away: {0}", chk.kept.map((x) => `${tr(x.slot)} (${x.what})`).join(sep)));
  const dups = {};
  (chk.dups || []).forEach((x) => (dups[x.cab] ||= []).push(`${x.what} (${x.n}×)`));
  Object.entries(dups).forEach(([cab, w]) => li.push(L("“{0}” then takes one spool per color, but holds several of {1}. Tidying up puts the further ones into the reserve.", cab, w.join(sep))));
  (chk.mats || []).forEach((x) => li.push(Lp(x.n, "“{1}”: {0} spool is of a material it no longer takes. It stays there until you move it.",
    "“{1}”: {0} spools are of a material it no longer takes. They stay there until you move them.", x.cab)));
  if (TIDY && (ren.length || chk.removed)) li.push(L("Tidying up is not finished yet. Its plan still uses the old slots and is discarded."));
  if (!li.length) return true;
  return !!await ask(`<ul class="missinglist">${li.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`, { title: L("Apply changes?"), ok: L("Apply") });
}
async function applyCabs(quiet) {   // true when the layout was saved; quiet: in the setup wizard, no toast
  if (cabDraft && !cabDraft.every(cabFilled)) { await cabMissingAsk(); return false; }     // as in the setup wizard
  const b = $("#cabapply"); b.disabled = true; let ok = false;
  try {
    const body = { cabinets: cabEdits(), reserves: resEdits() };
    const chk = await api("api/layout", { method: "POST", body: { ...body, check: true } });
    if (chk.ok && !await cabChangeAsk(chk)) { b.disabled = !cabDraft && !resDraft; return false; }
    const res = chk.ok ? await api("api/layout", { method: "POST", body }) : chk;
    // a tidy-up plan made before keeps the old slot codes: it goes
    if (res.ok && TIDY && (res.renamed || res.removed)) { TIDY = null; TIDY_OPEN = TIDY_LIST = false; tidySave(); }
    if (!res.ok) {
      $("#cabmsg").innerHTML = `<div class="msg">${L("<b>Not possible yet:</b> these slots still hold spools and would be removed. Please move or remove these spools first:")}
        <ul>${res.blockers.map((x) => `<li><b>${esc(tr(x.slot))}</b> · ${esc(x.what)}</li>`).join("")}</ul></div>`;
      beep(false);
    } else {
      cabDraft = null; resDraft = null; await refresh(); drawCabEditor();
      // after "Next" in the setup assistant nobody has asked for this report, it would still stand in the options later
      const note = quiet ? "" : `<p class="sub">${L("Applied: {0} slots renamed, {1} new, {2} removed. Backup: {3}", res.renamed, res.added, res.removed, esc(res.backup))}</p>`;
      $("#cabmsg").innerHTML = note; if (note) { clearTimeout(applyCabs.t); const el = $("#cabmsg").firstChild; applyCabs.t = setTimeout(() => el.remove(), 20000); }
      if (!quiet) toast(L("Storage updated"));
      ok = true;
    }
  } catch (e) { toast(e.message); }
  b.disabled = !cabDraft && !resDraft;
  return ok;
}
$("#cabapply").onclick = () => applyCabs();
// Options › Alerts: every change counts right away
[["setLow", "low_remain_pct"], ["setTight", "tight_pct"], ["setAmsHum", "ams_hum_max"], ["setReturn", "return_min"], ["setReaderLow", "reader_low_pct"],
  ["setDryDry", "dry_weeks_dry"], ["setDryOther", "dry_weeks_other"]].forEach(([id, key]) => ($("#" + id).onchange = (e) => { if (e.target.value !== "") saveSettings({ [key]: e.target.value }).then(() => refresh()); }));
[["minnotice", "min_notice"], ["amshumon", "ams_hum_on"], ["roomnotice", "room_notice"]].forEach(([id, key]) => ($("#" + id).onchange = (e) => saveSettings({ [key]: e.target.checked })));
$("#saveMin").onclick = () => saveSettings({ min_stock_all: $("#setMinAll").value }).then(() => refresh());   // #83: own card under Shopping
$("#setKeep").onchange = () => saveSettings({ backup_keep_days: $("#setKeep").value });
document.querySelectorAll("[data-spooldelta]").forEach((b) => (b.onclick = () => saveSettings({ empty_spools_delta: +b.dataset.spooldelta })));
// ------------------------------------------------------------ shareable spool card
const DEFAULTS = [  // typical values when the spool has no tag data yet
  [/^TPU/, { n: "220–240", b: 35, d: "70 °C · 8 h" }], [/^PETG|^PET/, { n: "230–260", b: 70, d: "65 °C · 8 h" }],
  [/^ABS|^ASA/, { n: "240–270", b: 90, d: "80 °C · 8 h" }], [/^Support/, { n: "190–220", b: 55, d: "55 °C · 8 h" }],
  [/^PLA/, { n: "190–230", b: 55, d: "55 °C · 8 h" }]];
function cardData(s) {
  let t = null; try { t = s.tag_json ? JSON.parse(s.tag_json) : null; } catch (e) {}
  const d = (DEFAULTS.find(([re]) => re.test(s.line)) || [null, null])[1];
  // many Bambu tags carry 0 for the bed temperature: then the usual value of the material instead of "0 °C"
  if (t) return { nozzle: `${fmtT(t.hotend_min_c, t.hotend_max_c)}`, bed: t.bed_temp_c ? `${fmtT(t.bed_temp_c)}` : d ? fmtT(d.b) : "–", dry: `${fmtT(t.drying_temp_c)} · ${esc(t.drying_time_h)} h`, approx: false };
  return d ? { nozzle: unitText(`${d.n} °C`), bed: fmtT(d.b), dry: unitText(d.d), approx: true } : { nozzle: "–", bed: "–", dry: "–", approx: true };
}
// the profile card of a spool as a picture (shown large from the colour dot, shared from "More")
function cardCanvas(s) {
  const W = 1080, H = 1350, c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d"), dark = "#1d1d1b", quiet = "#6b6a65";
  g.fillStyle = "#f6f5f2"; g.fillRect(0, 0, W, H);
  let cols = []; try { cols = JSON.parse(s.colors || "[]"); } catch (e) {}
  if (!cols.length) cols = [s.hex || "#cccccc"];
  // color area at the top
  const top = 560;
  cols.forEach((col, i) => { g.fillStyle = col.slice(0, 7); g.fillRect(i * W / cols.length, 0, W / cols.length + 1, top); });
  g.fillStyle = "rgba(255,255,255,.92)"; g.beginPath(); g.arc(W / 2, top, 150, 0, Math.PI * 2); g.fill();
  g.fillStyle = dark; g.beginPath(); g.arc(W / 2, top, 46, 0, Math.PI * 2); g.fill();
  g.textAlign = "center"; g.fillStyle = dark;
  g.font = "600 44px -apple-system, Helvetica, sans-serif"; g.fillText(s.line, W / 2, top + 230);
  g.font = "700 84px -apple-system, Helvetica, sans-serif"; g.fillText(cname(s), W / 2, top + 330);
  g.font = "500 40px -apple-system, Helvetica, sans-serif"; g.fillStyle = quiet;
  g.fillText([s.bambu_no, (s.hex || "").toUpperCase()].filter(Boolean).join("  ·  "), W / 2, top + 395);
  const d = cardData(s), rows = [[L("Nozzle"), d.nozzle], [L("Bed"), d.bed], [L("Drying"), d.dry],
    [L("Remaining"), gramsLeft(s) != null ? fmtW(gramsLeft(s)) : "–"]];   // weight, not percent (OPT-14: oz/lb if set)
  rows.forEach(([k, v], i) => {
    const x = 90 + (i % 2) * 470, y = top + 490 + Math.floor(i / 2) * 110;
    g.textAlign = "left"; g.fillStyle = quiet; g.font = "500 34px -apple-system, Helvetica, sans-serif"; g.fillText(k, x, y);
    g.fillStyle = dark; g.font = "700 46px -apple-system, Helvetica, sans-serif"; g.fillText(v, x, y + 52);
  });
  g.textAlign = "center"; g.fillStyle = quiet; g.font = "400 28px -apple-system, Helvetica, sans-serif";
  g.fillText("PixxelSpool by pixxelhoff", W / 2, H - 40);
  return c;
}
function shareCard(s) {
  const c = cardCanvas(s), url = c.toDataURL("image/png"), bin = atob(url.split(",")[1]), arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  const name = `${s.line} ${cname(s)}`.replace(/[^\w\-äöüÄÖÜß ]+/g, "").trim().replace(/ +/g, "-") + ".png";
  const file = new File([arr], name, { type: "image/png" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    navigator.share({ files: [file], title: `${s.line} ${cname(s)}` }).catch(() => {});
  } else {
    const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  }
}

// ------------------------------------------------------------ project planner
let project = []; try { project = JSON.parse(pref("project", "[]")); } catch (e) {}
function spoolsOf(pid) { return allSpools().filter((s) => s.product_id === pid); }
// #167: Bambu lines that do not suit the printer (3MF: the printer and nozzles of the file; project: the connected printers)
const fitCache = new Map();
function fitFor(key, body, redraw) {
  if (fitCache.has(key)) return fitCache.get(key) || {};
  fitCache.set(key, null);
  api("api/fit", { method: "POST", body }).then((r) => { fitCache.set(key, r || {}); redraw(); }).catch(() => fitCache.set(key, {}));
  return {};
}
const fitHint = (issues) => issues?.length ? `<div class="fithint">⚠︎ ${issues.map((i) => `<span class="${i.level === "no" ? "fitno" : "fitrec"}">${esc(L(FIT_TEXT[i.code]?.[i.level] || i.code))}</span>`).join(" · ")}</div>` : "";
// 1.1: the print page shows "Plan a project", "Check 3MF" and "Color from picture" as buttons; each card opens in a window
function drawPrintBtns() {
  const box = $("#printbtns"); if (!box) return;
  const n = project.length, pts = imgPts.length, f = $("#tmfname")?.textContent.trim();
  // on a wide screen the buttons are tall tiles; below the text what is inside (colors, pictures), or while empty a
  // field to drop the file on (shown there only)
  const pbtn = (k, ico, t, sub, peek = "") => `<button type="button" class="catbtn" data-listdlg="${k}">${icon(ico)}<span class="grow"><b>${esc(t)}</b><span class="sub">${esc(sub)}</span></span>${CHEV}${peek ? `<span class="peek pk-${k}" aria-hidden="true">${peek}</span>` : ""}</button>`;
  const dot = (c) => `<i style="background:${c}"></i>`;
  const field = (ico, desk, touch) => `<span class="pdrop">${icon(ico)}<span class="t-desk">${esc(desk)}</span><span class="t-touch">${esc(touch)}</span></span>`;
  const projDots = project.map((id) => products?.find((p) => p.id === id)).filter((p) => p?.hex).slice(0, 12).map((p) => dot(esc(p.hex))).join("");
  const tmfDots = (tmf?.filaments || []).filter((x) => x.used && /^#?[0-9a-f]{6}/i.test(x.hex || "")).slice(0, 12).map((x) => dot(esc("#" + x.hex.replace("#", "").slice(0, 6)))).join("");
  const imgDots = imgPts.slice(0, 12).map((p) => dot(`rgb(${p.rgb.map((v) => +v || 0).join(",")})`)).join("");
  if (!arcData && !drawPrintBtns.arc) { drawPrintBtns.arc = true; loadArchive(); }      // for the count and the pictures on the tile
  const arcThumbs = (arcData?.files || []).slice(0, 4).map((x) => `<img src="api/archive/${esc(x.sha)}/thumb" loading="lazy" alt="">`).join("");
  setHtml(box, pbtn("project", "layers", L("Plan a project"), n && $("#projsum").textContent || L("Put together the colors for a print"),
      projDots || field("plus", L("Pick colors"), L("Pick colors")))
    + pbtn("tmf", "file", L("Check 3MF"), tmf && f ? f : L("File from Bambu Studio"), tmf ? tmfDots : field("download", L("Drop a 3MF file here"), L("Choose 3MF file")))
    + pbtn("imgpick", "drop", L("Color from picture"), pts ? Lp(pts, "{0} point", "{0} points") : L("Find a color in a photo"),
      imgEl ? `<img class="pkpic" src="${esc(imgEl.src)}" alt=""><span class="pkdots">${imgDots}</span>` : field("download", L("Drop a photo here"), L("Choose picture")))
    + pbtn("arctool", "save", L("Print archive"), arcData?.files?.length ? Lp(arcData.files.length, "{0} file", "{0} files") : L("Print again, download"), arcThumbs));
  box.querySelectorAll("[data-listdlg]").forEach((b) => (b.onclick = () => openListDlg(b.dataset.listdlg)));
  box.querySelectorAll(".peek img").forEach((i) => (i.onerror = () => i.remove()));
  // drop a file on "Check 3MF" or "Color from picture": the window opens and loads it right away
  const take = { tmf: (file) => tmfOpen(file), imgpick: (file) => imgLoad(file) };
  box.querySelectorAll('[data-listdlg="tmf"], [data-listdlg="imgpick"]').forEach((b) => {
    const files = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
    b.ondragover = (e) => { if (!files(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; b.classList.add("dropping"); };
    b.ondragleave = (e) => { if (!b.contains(e.relatedTarget)) b.classList.remove("dropping"); };
    b.ondrop = (e) => {
      b.classList.remove("dropping"); const file = e.dataTransfer?.files?.[0]; if (!file) return;
      e.preventDefault(); openListDlg(b.dataset.listdlg); take[b.dataset.listdlg](file);
    };
  });
}
function drawProject() {
  $("#projclear").closest(".actions").hidden = !project.length;   // nothing to clear
  if (!products) return;
  const items = project.map((id) => products.find((p) => p.id === id)).filter(Boolean);
  const pLines = [...new Set(items.filter((p) => !p.brand).map((p) => p.line))];
  const pFit = pLines.length ? fitFor(`proj|${(printerData?.printers || []).map((p) => p.id).join()}|${pLines.join("|")}`, { lines: pLines }, drawProject) : {};
  const have = items.filter((p) => spoolsOf(p.id).length).length;
  $("#projsum").textContent = items.length ? L("{0}/{1} available", have, items.length) : "";
  drawPrintBtns();
  $("#projlist").innerHTML = items.map((p) => {
    const sps = spoolsOf(p.id), main = sps.find((s) => s.ams_slot) || sps.find((s) => s.in_cabinet) || sps[0];
    const where = !main ? `<span class="bad">${L("missing")}</span>` :
      main.ams_slot ? `<b>${esc(amsWhere(main))}</b>` : `<b>${esc(main.slot_id ?? "–")}</b>${main.in_cabinet ? "" : " (" + L("reserve") + ")"}`;
    const rest = main && gramsLeft(main) != null ? ` · ${gramsLeft(main)} g` : "";   // grams, not percent
    const more = sps.length > 1 ? " · " + T("spools", sps.length) : "";
    return `<li ${main ? `data-spool="${main.id}"` : ""}>${sw(p)}<span class="grow">${esc(p.line)} ${esc(cname(p))} <span class="sub">${esc(p.bambu_no ?? "")}</span><br><span class="sub">${where}${rest}${more}</span>${p.brand ? "" : fitHint(pFit[p.line])}</span>
      ${main ? "" : `<a class="btn small" href="${shopUrl(p)}" target="_blank" rel="noopener">${L("Shop")}</a>` + (openOf(p.id)
        ? `<button class="small" data-projnote="${p.id}" data-on="0" title="${esc(L("Remove from shopping list"))}">✓ ${L("On the list")}</button>`
        : `<button class="small" data-projnote="${p.id}" data-on="1" title="${esc(L("Add to shopping list"))}">${L("To shopping list")}</button>`)}
      <button class="small" data-projdel="${p.id}" aria-label="${L("Remove")}">×</button></li>`;
  }).join("") || `<li class="sub">${L("No colors chosen yet.")}</li>`;
  $("#projlist").querySelectorAll("[data-projdel]").forEach((b) => (b.onclick = (e) => {
    e.stopPropagation(); project = project.filter((x) => x !== +b.dataset.projdel); setPref("project", JSON.stringify(project)); drawProject(); }));
  $("#projlist").querySelectorAll("[data-projnote]").forEach((b) => (b.onclick = async (e) => {
    e.stopPropagation(); await setNoted(+b.dataset.projnote, b.dataset.on === "1"); drawProject(); }));
  $("#projlist").querySelectorAll("li[data-spool]").forEach((li) => (li.onclick = async () => showSpool(await api(`api/spools/${li.dataset.spool}`))));
}
$("#projclear").onclick = () => { project = []; setPref("project", "[]"); drawProject(); };
$("#projq").oninput = () => {
  const q = $("#projq").value.trim().toLowerCase(), r = $("#projres");
  if (!q || !products) { r.hidden = true; return; }
  const hits = products.filter((p) => `${p.line} ${p.name_de} ${p.name_en} ${p.bambu_no}`.toLowerCase().includes(q)).slice(0, 12);
  r.hidden = !hits.length;
  r.innerHTML = hits.map((p) => `<li data-addp="${p.id}">${sw(p)}<span>${esc(p.line)} ${esc(cname(p))}</span><span class="loc">${spoolsOf(p.id).length ? "✓" : L("missing")}</span></li>`).join("");
  r.querySelectorAll("[data-addp]").forEach((li) => (li.onclick = () => {
    const id = +li.dataset.addp; if (!project.includes(id)) project.push(id);
    setPref("project", JSON.stringify(project)); $("#projq").value = ""; r.hidden = true; drawProject(); }));
};

// ------------------------------------------------------------ guided stock check
let audit = { active: false, order: [], idx: 0, seen: {}, unknown: 0, last: null };
let auditReport = false;
// every spool in stock, also the ones without a slot (in the AMS with "give their slot free")
const allSpools = () => [...(overview?.slots || []).flatMap((x) => x.spools), ...(overview?.loose || [])];
// a reserve spool found on a storage slot while the same filament already has its own storage slot: it can't be booked there
function auditBlocked(sp, to) {
  const slot = (overview?.slots || []).find((x) => x.id === to);
  if (!slot || slot.kind !== "cabinet" || multiSlot(slot)) return null;
  return allSpools().find((x) => x.id !== sp.id && x.product_id === sp.product_id && x.in_cabinet && x.slot_id !== to) || null;
}
// the spool PixxelSpool has on that storage slot (booking the found one there swaps the two)
const auditHolder = (id, to) => (overview?.slots || []).find((x) => x.id === to)?.spools.find((x) => x.in_cabinet && x.id !== id) || null;
// ... and it was found right there: the slot is taken for real, the other spool goes back to its own slot
function auditTaken(id, to) {
  const h = auditHolder(id, to), st = h && audit.seen[h.id];
  return st && st.kind !== "missing" && st.found_at === to ? h : null;
}
function auditMisplaced(sp, at, short) {
  const twin = auditBlocked(sp, at), taken = !twin && auditTaken(sp.id, at);
  if (taken) return short ? `<span class="sub">${L("back to {0}", esc(sp.slot_id ?? "–"))}</span>`
    : `<div class="msg">${L("{0} belongs on <b>{1}</b> according to PixxelSpool, but is here on <b>{2}</b>.", title(sp), esc(sp.slot_id ?? "–"), esc(at))}
        ${L("{0} was found on <b>{1}</b> as well, so put this spool back on <b>{2}</b>.", title(taken), esc(at), esc(sp.slot_id ?? "–"))}</div>`;
  // a storage spool (its color has a second slot in a storage with several spools per color): back to its own slot
  if (twin && sp.in_cabinet) return short ? `<span class="sub">${L("back to {0}", esc(sp.slot_id ?? "–"))}</span>`
    : `<div class="msg">${L("{0} belongs on <b>{1}</b> according to PixxelSpool, but is here on <b>{2}</b>.", title(sp), esc(sp.slot_id ?? "–"), esc(at))}
        ${L("The same filament has another slot on <b>{0}</b>, so it can't be booked here. Put it back on <b>{1}</b>.", esc(twin.slot_id), esc(sp.slot_id ?? "–"))}</div>`;
  if (twin) return short ? `<span class="sub">${L("back to the reserve")}</span>`
    : `<div class="msg">${L("{0} is a reserve spool and belongs in the reserve (<b>{1}</b>). The same filament already has its slot on <b>{2}</b>, so put this spool back in the reserve.", title(sp), esc(sp.slot_id ?? "–"), esc(twin.slot_id))}</div>`;
  return short ? `<button class="small" data-arebook="${sp.id}">${L("Book to {0}", esc(at))}</button>`
    : `<div class="msg">${L("{0} belongs on <b>{1}</b> according to PixxelSpool, but is here on <b>{2}</b>.", title(sp), esc(sp.slot_id ?? "–"), esc(at))}
        <div class="actions"><button class="small" data-arebook="${sp.id}">${L("Book here ({0})", esc(at))}</button></div></div>`;
}
// taken out for printing (e.g. on the external holder): not on its slot, but not missing either
const auditOut = (sp) => !sp.ams_slot && sp.status === "in_use";
function auditSpool(sp, here) {
  const st = audit.seen[sp.id];
  const mark = sp.ams_slot ? `<span class="badge info">${L("in AMS {0}", esc(amsWhere(sp)))}</span>`
    : auditOut(sp) && !st ? `<span class="badge info">${esc(L("taken out"))}</span>`
    : st?.kind === "missing" ? `<span class="badge bad">${L("missing")}</span>`
    : st ? `<span class="badge ok">✓ ${st.kind === "misplaced" ? L("found on {0}", esc(st.found_at ?? "")) : L("here")}</span>` : "";
  const btn = sp.ams_slot ? "" : st ? `<button class="small" data-aundo="${sp.id}">${L("Undo")}</button>`
    : `<button class="small" data-aok="${sp.id}" data-at="${esc(here ?? "")}">${L("Lies here")}</button><button class="small" data-amiss="${sp.id}">${L("Missing")}</button>`;
  return `<li>${sw(sp)}<span class="grow">${title(sp)} <span class="sub">${esc(sp.bambu_no ?? "")}${sp.tray_uid ? "" : " · " + L("no chip")}</span><br>${mark}</span><span class="abtns">${btn}</span></li>`;
}
// what the last scan found, with what can be done about it
function auditLastHtml(last) {
  return !last ? ""
    : last.kind === "unknown" ? `<div class="msg">${L("PixxelSpool doesn't know this tag yet. Scan the spool normally once the check is done: PixxelSpool then links the tag to its spool or stores it as a new one.")}</div>`
    : last.kind === "ok" ? `<div class="msg okmsg">✓ ${L("{0} is in the right place.", title(last.spool))}</div>`
    // on its slot, but booked as taken out or in the AMS: put back here
    : last.kind === "out" ? `<div class="msg">${last.spool.ams_slot ? L("{0} lies here, but PixxelSpool has it in AMS {1}.", title(last.spool), esc(amsWhere(last.spool)))
        : L("{0} lies here, but PixxelSpool has it as taken out.", title(last.spool))}
        <div class="actions"><button class="small" data-aput="${last.spool.id}">${T("ret")}</button></div></div>`
    // marked as empty by mistake: store it again
    : last.kind === "empty" ? `<div class="msg">${L("{0} lies here, but is marked as empty.", title(last.spool))}
        <div class="actions"><button class="small" data-arestore="${last.spool.id}">${T("restore")}</button></div></div>`
    // an unknown tag, and an unscanned spool of its color is booked on another slot: that one? (asked once)
    : last.kind === "guess" ? `<div class="msg">${title(last.spool)}: ${L("Is this the spool from {0}?", `<b>${esc(last.spool.slot_id ?? "–")}</b>`)}
        <div class="actions"><button class="small primary" data-aguess="1">${L("Yes")}</button><button class="small" data-aguess="0">${L("No")}</button></div></div>`
    // scanned in the round of the free slots: book it on the slot it lies on
    : last.kind === "free" ? `<div class="msg">${L("{0} found. Tap the slot it lies on to book it there.", title(last.spool))}
        <div class="actions"><button class="small" data-aelse="${last.spool.id}">${L("Choose slot")}</button></div></div>`
    : auditMisplaced(last.spool, last.found_at);
}
// the end of the walk: spools on free slots (the walk only goes to slots with a spool), scanned one after the other
function drawAuditFree() {
  const found = allSpools().filter((x) => audit.seen[x.id]?.kind === "free");
  $("#auditbox").innerHTML = `<div class="auditnow">
    <div class="auditprog"><b>${L("Spools on free slots")}</b><span class="sub">${L("{0} checked", Object.keys(audit.seen).length)}${audit.unknown ? " · " + L("{0} unknown", audit.unknown) : ""}</span></div>
    <p class="sub">${L("Place each spool that lies on a free slot on the reader, then tap the slot it lies on.")}</p>
    ${found.length ? `<ul class="shop audititems">${found.map((sp) => `<li>${sw(sp)}<span class="grow">${title(sp)}<br><span class="sub">${L("should be on {0}", `<b>${esc(sp.slot_id ?? "–")}</b>`)}</span></span>
      <span class="abtns"><button class="small" data-aelse="${sp.id}">${L("Choose slot")}</button></span></li>`).join("")}</ul>` : ""}
    ${auditLastHtml(audit.last?.kind === "free" ? null : audit.last)}
    <div class="actions"><button class="primary" id="afreedone">${L("Done")}</button><span class="grow"></span><button id="astop">${L("Cancel")}</button></div></div>`;
  bindAudit();
}
let auditAuto = false;   // set by a scan or a button on the current slot: when the slot is then complete, go on by itself
let auditNext = null;    // the timer for that
function drawAudit() {
  const box = $("#auditbox");
  $("#auditstart").hidden = audit.active;
  document.body.classList.toggle("auditing", !!audit.active);
  if (!audit.active) { if (!auditReport) box.innerHTML = ""; return; }
  const sps = allSpools();
  if (auditReport) return drawAuditReport();
  if (audit.free === "on") return drawAuditFree();
  if (!audit.order.length) {   // nothing stored yet: nothing to walk through
    box.innerHTML = `<div class="auditnow"><p class="sub">${L("There are no spools in storage yet, so there is nothing to check.")}</p>
      <div class="actions"><button id="astop">${L("Close")}</button></div></div>`;
    bindAudit(); return;
  }
  const here = audit.order[audit.idx], n = audit.order.length, lastSlot = audit.idx >= n - 1;
  const exp = sps.filter((x) => x.slot_id === here);
  const open = exp.filter((x) => !x.ams_slot && !auditOut(x) && !audit.seen[x.id]);
  const last = audit.last;
  const what = exp.length === 1 ? L("the spool") : L("the spools");
  const hint = open.length ? L("Place {0} from <b>{1}</b> on the reader or tap “Lies here”. If a spool is not there, tap “Missing”.", what, esc(here ?? "–"))
    : exp.length ? (lastSlot ? L("All slots checked.") : L("Slot done, next slot …")) : L("Nothing should be here.");
  const lastHtml = auditLastHtml(last);
  const done = Object.keys(audit.seen).length;
  const fwd = lastSlot ? `<button class="primary" id="areport">${L("Evaluate")}</button>`
    : open.length ? `<button id="askip">${L("Skip")}</button>` : `<button class="primary" id="anext">${L("Next")}</button>`;
  box.innerHTML = `<div class="auditnow">
    <div class="auditprog"><b>${L("Slot {0} of {1}: {2}", audit.idx + 1, n, esc(here ?? "–"))}</b><span class="sub">${L("{0} checked", done)}${audit.unknown ? " · " + L("{0} unknown", audit.unknown) : ""}</span></div>
    <div class="bar"><i style="width:${n ? Math.round((audit.idx + (open.length ? 0 : 1)) / n * 100) : 0}%"></i></div>
    <ul class="shop audititems">${exp.map((sp) => auditSpool(sp, here)).join("") || `<li class="sub">${L("Nothing should be here.")}</li>`}</ul>
    <p class="sub">${hint}</p>
    ${lastHtml}
    <div class="actions">
      <button id="aprev" ${audit.idx ? "" : "disabled"}>${L("Back")}</button>
      ${fwd}
      <span class="grow"></span>
      ${lastSlot ? "" : `<button id="areport">${L("Evaluate now")}</button>`}
      <button id="astop">${L("Cancel")}</button>
    </div></div>`;
  bindAudit();
  // slot complete after a scan or a button: on to the next one by itself (not when only looking back)
  if (auditAuto && !open.length && exp.length && !lastSlot && (!last || last.kind === "ok")) {
    auditAuto = false;
    const at = audit.idx;
    clearTimeout(auditNext);
    auditNext = setTimeout(async () => { if (audit.active && !auditReport && audit.idx === at) { audit = await api("api/audit/goto", { method: "POST", body: { idx: at + 1 } }); drawAudit(); } }, 900);
  }
  auditAuto = false;
}
// the result so far: what was not found, what lies in the wrong place, how many are right
function auditResult() {
  const sps = allSpools();
  const skipped = new Set(audit.skipped || []);
  // checked: every slot left behind on the way (also after going back), the furthest one once the end is reached or
  // something was found or confirmed there
  const far = Math.max(audit.reached ?? 0, audit.idx), front = audit.order[far];
  const touched = far >= audit.order.length - 1 || Object.entries(audit.seen).some(([id, st]) =>
    st.found_at === front || (st.kind === "missing" && sps.some((x) => x.id === +id && x.slot_id === front)));
  const upto = far + (touched ? 1 : 0), visited = new Set(audit.order.slice(0, upto).filter((x) => !skipped.has(x)));
  // not found: marked "Missing", or not seen on a slot that was checked (not skipped)
  const missing = sps.filter((x) => !x.ams_slot && (audit.seen[x.id]?.kind === "missing" || (visited.has(x.slot_id) && !auditOut(x) && !audit.seen[x.id])));
  const mis = sps.filter((x) => (audit.seen[x.id]?.kind === "misplaced" && audit.seen[x.id].found_at !== x.slot_id) || audit.seen[x.id]?.kind === "free");
  // found, but booked as taken out (in use, in the AMS): "Book as put back"
  const outs = sps.filter((x) => audit.seen[x.id] && audit.seen[x.id].kind !== "missing" && (x.status === "in_use" || x.ams_slot));
  const ok = sps.filter((x) => audit.seen[x.id] && audit.seen[x.id].kind !== "missing" && !mis.includes(x)).length;
  const unchecked = [...skipped].filter((sl) => sps.some((x) => x.slot_id === sl && !x.ams_slot && !auditOut(x) && !audit.seen[x.id])).length;
  return { missing, mis, ok, unchecked, upto, outs };
}
function drawAuditReport() {
  const { missing, mis, ok, unchecked, upto, outs } = auditResult();
  $("#auditbox").innerHTML = `<div class="auditnow">
    <div class="auditsum">
      <span class="${ok ? "ok" : ""}"><b>${ok}</b>${L("correct")}</span>
      <span class="${mis.length ? "warn" : ""}"><b>${mis.length}</b>${L("in the wrong place")}</span>
      <span class="${missing.length ? "bad" : ""}"><b>${missing.length}</b>${L("not found")}</span>
      ${unchecked ? `<span><b>${unchecked}</b>${L("skipped")}</span>` : ""}
      ${audit.unknown ? `<span><b>${audit.unknown}</b>${L("unknown tags")}</span>` : ""}</div>
    ${upto && upto < audit.order.length ? `<p class="sub">${L("Checked up to slot {0} ({1} of {2}).", esc(audit.order[upto - 1]), upto, audit.order.length)}</p>` : ""}
    ${mis.length ? `<h4>${L("In the wrong place")}</h4><ul class="shop">${mis.map((sp) => audit.seen[sp.id].kind === "free"
      ? `<li>${sw(sp)}<span class="grow">${title(sp)}<br><span class="sub">${L("belongs on {0} · lies on a free slot", `<b>${esc(sp.slot_id ?? "–")}</b>`)}</span></span>
      <button class="small" data-aelse="${sp.id}">${L("Choose slot")}</button></li>`
      : `<li>${sw(sp)}<span class="grow">${title(sp)}<br><span class="sub">${L("belongs on {0} · lies on {1}", `<b>${esc(sp.slot_id)}</b>`, `<b>${esc(audit.seen[sp.id].found_at)}</b>`)}</span></span>
      ${auditMisplaced(sp, audit.seen[sp.id].found_at, true)}</li>`).join("")}</ul>` : ""}
    ${outs.length ? `<h4>${L("Found, but booked as taken out")}</h4><ul class="shop">${outs.map((sp) => `<li>${sw(sp)}<span class="grow">${title(sp)}<br><span class="sub">${sp.ams_slot ? L("in AMS {0}", esc(amsWhere(sp))) : esc(L("taken out"))}</span></span>
      <button class="small" data-aputr="${sp.id}">${L("Book as put back")}</button></li>`).join("")}</ul>
      ${outs.length > 1 ? `<div class="actions"><button class="small" id="aputall">${L("Book all as put back")}</button></div>` : ""}` : ""}
    ${missing.length ? `<h4>${L("Not found")}</h4><ul class="shop">${missing.map((sp) => `<li>${sw(sp)}<span class="grow">${title(sp)}<br><span class="sub">${L("should be on {0}", `<b>${esc(sp.slot_id)}</b>`)}</span></span>
      <span class="abtns"><button class="small" data-aok="${sp.id}" data-at="${esc(sp.slot_id)}">${L("Found it")}</button>
      <button class="small" data-aelse="${sp.id}" title="${esc(L("It lies on another slot: tap that slot in the storage."))}">${L("Elsewhere …")}</button>
      <button class="small danger" data-aempty="${sp.id}">${L("Mark as empty")}</button>
      <button class="small danger" data-adel="${sp.id}" title="${esc(L("Lost or given away: the counter of empty spools stays as it is."))}">${L("Delete")}</button></span></li>`).join("")}</ul>` : ""}
    ${!mis.length && !missing.length ? `<p>${L("Everything matches.")} 👍</p>` : ""}
    <div class="actions"><button id="aback">${L("Continue checking")}</button><button class="primary" id="astop">${L("Finish check")}</button></div></div>`;
  bindAudit();
}
function bindAudit() {
  const q = (sel, fn) => $("#auditbox").querySelectorAll(sel).forEach((b) => (b.onclick = () => fn(b)));
  const go = async (idx) => { audit = await api("api/audit/goto", { method: "POST", body: { idx } }); drawAudit(); };
  q("#aprev", () => go(audit.idx - 1));
  q("#anext", () => go(audit.idx + 1));
  q("#askip", async () => { audit = await api("api/audit/goto", { method: "POST", body: { idx: audit.idx + 1, skip: true } }); drawAudit(); });
  q("#areport", async () => {
    // at the end of the walk, once: spools on free slots are never walked to, so ask for them
    if (audit.idx >= audit.order.length - 1 && !audit.free) {
      const v = await ask(L("Are there spools lying on free slots? Scan them now."), { title: L("Spools on free slots?"), ok: L("Scan them"), cancel: L("Skip") });
      try { audit = await api("api/audit/free", { method: "POST", body: { on: v === true } }); } catch (e) { return toast(e.message); }
      if (v === true) return drawAudit();
    }
    auditReport = true; drawAudit();
  });
  q("#afreedone", async () => {
    try { audit = await api("api/audit/free", { method: "POST", body: { on: false } }); } catch (e) { return toast(e.message); }
    auditReport = true; drawAudit();
  });
  q("[data-aguess]", async (b) => {
    auditAuto = b.dataset.aguess === "1";
    try { audit = await api("api/audit/guess", { method: "POST", body: { yes: b.dataset.aguess === "1" } }); await refresh(); drawAudit(); }
    catch (e) { toast(e.message); audit = await api("api/audit").catch(() => audit); drawAudit(); }
  });
  // found, but booked as taken out: back in its place (as "Put back" on the spool card)
  const putBack = async (ids) => {
    try { for (const id of ids) await api(`api/spools/${id}/return`, { method: "POST" }); } catch (e) { toast(e.message || String(e)); }
    await refresh(); drawAudit();
  };
  q("[data-aputr]", (b) => putBack([+b.dataset.aputr]));
  q("#aputall", () => putBack(auditResult().outs.map((x) => x.id)));
  q("#aback", () => { auditReport = false; drawAudit(); });
  q("#astop", async () => {
    // the progress and the open findings are gone afterwards: ask first
    const r = auditReport ? auditResult() : null, open = r ? r.missing.length + r.mis.length : 0, n = Object.keys(audit.seen).length;
    if (r ? open && !(await ask(Lp(open, "{0} spool was not found or is in the wrong place. PixxelSpool keeps it as it is.", "{0} spools were not found or are in the wrong place. PixxelSpool keeps them as they are."),
      { title: L("Finish check?"), ok: L("Finish check"), cancel: L("Back") }))
      : n && !(await ask(Lp(n, "{0} spool is checked already. The result is dropped.", "{0} spools are checked already. The result is dropped."),
        { title: L("Cancel stock check?"), ok: L("Discard"), cancel: L("Continue checking"), danger: true }))) return;
    auditReport = false; audit = await api("api/audit/stop", { method: "POST" }); drawAudit();
  });
  q("[data-aok]", async (b) => { auditAuto = !auditReport; audit = await api("api/audit/confirm", { method: "POST", body: { spool_id: +b.dataset.aok, found_at: b.dataset.at } }); drawAudit(); });
  q("[data-amiss]", async (b) => { auditAuto = true; audit = await api("api/audit/confirm", { method: "POST", body: { spool_id: +b.dataset.amiss, missing: true } }); drawAudit(); });
  q("[data-aundo]", async (b) => { audit = await api("api/audit/confirm", { method: "POST", body: { spool_id: +b.dataset.aundo, undo: true } }); drawAudit(); });
  q("[data-arebook]", async (b) => {
    const id = +b.dataset.arebook, to = audit.seen[id]?.found_at, sp = allSpools().find((x) => x.id === id);
    // the slot may still belong to another spool (e.g. one that is in the AMS right now): then both swap places
    const holder = auditHolder(id, to), hs = holder && audit.seen[holder.id];
    if (auditTaken(id, to)) return drawAudit();     // found there meanwhile: the message says what to do
    // not found there: it would be booked onto this spool's place unseen, so ask, and it stays "not found"
    const lost = holder && !holder.ams_slot && !auditOut(holder) && (!hs || hs.kind === "missing");
    if (lost && !(await ask(L("{0} is booked on {1}, but was not found there. Swap the two? {0} is then booked on {2} and stays on the list of spools not found.",
      `${holder.line} ${cname(holder)}`, to, sp?.slot_id ?? "–"), { title: L("Place is taken"), ok: L("Swap") }))) return;
    // a slot locked for another filament: ask to unlock it (as moving by hand does) instead of failing
    if (sp && await lockOk(to, sp, holder) === null) return;
    if (sp && holder && sp.slot_id && await lockOk(sp.slot_id, holder, sp.in_cabinet && holder.in_cabinet ? sp : null) === null) return;
    try {
      let msg = L("Booked to {0}", to);
      if (holder) {
        const r = await api(`api/spools/${id}/swapwith`, { method: "POST", body: { other: holder.id } });
        msg = L("Booked to {0}. {1} now belongs on {2}.", to, `${r.other.line} ${cname(r.other)}`, r.other.slot_id);
        if (lost) await api("api/audit/confirm", { method: "POST", body: { spool_id: holder.id, missing: true } });
      } else await api(`api/spools/${id}/move`, { method: "POST", body: { slot_id: to } });
      await api("api/audit/confirm", { method: "POST", body: { spool_id: id, found_at: to } });
      toast(msg); await refresh(); audit = await api("api/audit"); drawAudit();
    } catch (e) { toast(e.message || String(e)); }
  });
  q("[data-aput]", async (b) => {
    const id = +b.dataset.aput;
    try {
      const sp = await api(`api/spools/${id}/return`, { method: "POST" });
      auditAuto = true; await refresh();
      audit = await api("api/audit/confirm", { method: "POST", body: { spool_id: id, found_at: sp.slot_id } }); drawAudit();
    } catch (e) { toast(e.message || String(e)); }
  });
  q("[data-arestore]", async (b) => {
    const id = +b.dataset.arestore, at = audit.last?.found_at, sl = slotById(at);
    try {
      // into the reserve where it lies, else PixxelSpool gives it a slot (as "Store again" does)
      const sp = sl && sl.kind !== "cabinet" ? await api(`api/spools/${id}/move`, { method: "POST", body: { slot_id: at } })
        : await api(`api/spools/${id}/return`, { method: "POST" });
      toast(L("Booked to {0}", sp.slot_id)); await refresh();
      audit = await api("api/audit/confirm", { method: "POST", body: { spool_id: id, found_at: sp.slot_id } }); drawAudit();
    } catch (e) { toast(e.message || String(e)); }
  });
  // not found where it should be, but on a slot the walk never comes to (a free one): pick that slot in the storage
  q("[data-aelse]", (b) => {
    const sp = allSpools().find((x) => x.id === +b.dataset.aelse); if (!sp) return;
    pick = { label: L("Tap the slot where {0} lies", `${sp.line} ${cname(sp)}`), product: sp, onPick: async (slot, force) => {
      await api(`api/spools/${sp.id}/move`, { method: "POST", body: { slot_id: slot, manual: true, force: !!force } });
      audit = await api("api/audit/confirm", { method: "POST", body: { spool_id: sp.id, found_at: slot } });
      toast(L("Booked to {0}", slot)); await refresh(); openOpt("audittool"); drawAudit(); } };
    showView("storage"); markPick();
  });
  // gone for good (lost, given away): delete it, the counter of empty spools stays
  q("[data-adel]", async (b) => {
    const sp = allSpools().find((x) => x.id === +b.dataset.adel); if (!sp) return;
    if (!await askConfirm(esc(L("Delete {0} permanently?", `${sp.line} ${cname(sp)}`)) +
      `<span class="dlgnote">${esc(L("Meant for spools added by mistake or given away. Unlike “Empty”, the counter of empty spools does not change and the spool disappears from storage and statistics. A backup is made first."))}</span>`,
      { ok: L("Delete"), danger: true, html: true, title: L("Delete spool") })) return;
    try { await api(`api/spools/${sp.id}`, { method: "DELETE" }); await refresh(); drawAudit(); toast(L("Spool deleted")); } catch (e) { toast(e.message || String(e)); }
  });
  q("[data-aempty]", async (b) => {
    const sp0 = allSpools().find((x) => x.id === +b.dataset.aempty);
    if (SET().ask_empty !== false && !await askEmpty(esc(L("Mark spool as empty?")) + emptyHint(sp0 && countsEmpty(sp0) ? 1 : 0) + NOASK, { ok: L("Empty"), danger: true, html: true })) return;
    try { await api(`api/spools/${b.dataset.aempty}/empty`, { method: "POST" }); await refresh(); drawAudit(); } catch (e) { toast(e.message || String(e)); }
  });
}
$("#auditstart").onclick = async () => {
  // in the middle of tidying up, the scans would go to the check instead: first finish that (as for the bulk inventory)
  if (TIDY) { toast(L("First put away the spools of the last tidy-up.")); return tidyOpen(); }
  if (SORT.on) { if (!SORT.target && sortMoved().length) return toast(L("Apply or discard your changes first.")); await sortEnd(false); }
  // the stock check ends a running bulk inventory: its scanned spools would be lost, so ask (as "Cancel" there does)
  const n = batch.active ? batch.items.length : 0;
  if (n && !(await ask(Lp(n, "{0} scanned spool is not stored yet. It is dropped.", "{0} scanned spools are not stored yet. They are dropped."),
    { title: L("Cancel bulk inventory?"), ok: L("Discard"), cancel: L("Keep scanning"), danger: true }))) return;
  auditReport = false;
  // already running (started on another page): the page joins it instead
  try { audit = await api("api/audit/start", { method: "POST", body: { drop_batch: n > 0 } }); }
  catch (e) { toast(e.message); audit = await api("api/audit").catch(() => audit); }
  drawAudit();
};
api("api/audit").then((a) => { audit = a; drawAudit(); }).catch(() => {});

// ------------------------------------------------------------ color from photo
let imgOpen = pref("imgFold", "0") === "1", imgMat = pref("imgMat", "all");
let imgEl = null, imgPts = [];
function hex2rgb(h) { h = (h || "").replace("#", ""); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); }
function rgb2lab([r, g, b]) {
  const f = (c) => { c /= 255; return c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92; };
  const R = f(r), G = f(g), B = f(b);
  let x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047, y = R * 0.2126 + G * 0.7152 + B * 0.0722, z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const t = (v) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
  x = t(x); y = t(y); z = t(z);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
function dE00(l1, l2) { // CIEDE2000
  const [L1, a1, b1] = l1, [L2, a2, b2] = l2, rad = Math.PI / 180;
  const C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2), Cm = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7)));
  const a1p = a1 * (1 + G), a2p = a2 * (1 + G), C1p = Math.hypot(a1p, b1), C2p = Math.hypot(a2p, b2);
  const h = (b, a) => { const v = Math.atan2(b, a) / rad; return v < 0 ? v + 360 : v; };
  const h1p = h(b1, a1p), h2p = h(b2, a2p), dLp = L2 - L1, dCp = C2p - C1p;
  let dhp = C1p * C2p === 0 ? 0 : h2p - h1p; if (dhp > 180) dhp -= 360; else if (dhp < -180) dhp += 360;
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * rad);
  const Lm = (L1 + L2) / 2, Cmp = (C1p + C2p) / 2;
  let hm = h1p + h2p; if (C1p * C2p !== 0) hm = Math.abs(h1p - h2p) > 180 ? (h1p + h2p + (h1p + h2p < 360 ? 360 : -360)) / 2 : (h1p + h2p) / 2;
  const T = 1 - 0.17 * Math.cos((hm - 30) * rad) + 0.24 * Math.cos(2 * hm * rad) + 0.32 * Math.cos((3 * hm + 6) * rad) - 0.2 * Math.cos((4 * hm - 63) * rad);
  const Sl = 1 + (0.015 * (Lm - 50) ** 2) / Math.sqrt(20 + (Lm - 50) ** 2), Sc = 1 + 0.045 * Cmp, Sh = 1 + 0.015 * Cmp * T;
  const Rt = -2 * Math.sqrt(Cmp ** 7 / (Cmp ** 7 + 25 ** 7)) * Math.sin(60 * Math.exp(-(((hm - 275) / 25) ** 2)) * rad);
  return Math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh));
}
const matOf = (line) => {
  const m = ((line || "").match(/(?:^|\s)(Support|TPU|PETG|PET|ABS|ASA|PLA)(?![a-z])/i) || [])[1]?.toUpperCase();
  return m === "SUPPORT" ? "SUP" : m === "PET" ? "PETG" : m === "ASA" ? "ABS" : m || "OTHER";
};
function bestMatches(rgb, n = 4) {
  const lab = rgb2lab(rgb), owned = $("#imgowned").checked;
  return (products || []).filter((p) => p.hex && /^#?[0-9a-f]{6}/i.test(p.hex) && matOf(p.line) !== "SUP"
      && (imgMat === "all" || matOf(p.line) === imgMat) && (!owned || spoolsOf(p.id).length))
    .map((p) => ({ p, d: dE00(lab, rgb2lab(hex2rgb(p.hex))) })).sort((a, b) => a.d - b.d).slice(0, n);
}
const dEText = (d) => L(d < 2 ? "almost identical" : d < 5 ? "very similar" : d < 10 ? "similar" : "rough");
function drawImgPick() {
  $("#imgpick").classList.toggle("open", imgOpen);
  $("#imgmat").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.mat === imgMat));
  $("#imgsum").textContent = imgPts.length ? Lp(imgPts.length, "{0} point", "{0} points") : "";
  drawPrintBtns();
  $("#imgclear").hidden = !imgPts.length;
  $("#imgremove").hidden = !imgEl;
  const cv = $("#imgcv");
  if (imgEl) {
    const ctx = cv.getContext("2d");
    ctx.clearRect(0, 0, cv.width, cv.height);   // pictures with a transparent background would keep old markers otherwise
    ctx.drawImage(imgEl, 0, 0, cv.width, cv.height);
    const s = cv.width / 400;
    imgPts.forEach((pt, i) => {
      const x = pt.x * cv.width, y = pt.y * cv.height;
      ctx.lineWidth = 3 * s; ctx.strokeStyle = "#fff"; ctx.fillStyle = `rgb(${pt.rgb})`;
      ctx.beginPath(); ctx.arc(x, y, 11 * s, 0, 7); ctx.fill(); ctx.stroke();
      ctx.lineWidth = 1.2 * s; ctx.strokeStyle = "#000"; ctx.beginPath(); ctx.arc(x, y, 12.5 * s, 0, 7); ctx.stroke();
      ctx.font = `700 ${12 * s}px system-ui`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      const lum = pt.rgb[0] * 0.3 + pt.rgb[1] * 0.59 + pt.rgb[2] * 0.11; ctx.fillStyle = lum > 140 ? "#000" : "#fff";
      ctx.fillText(String(i + 1), x, y + 0.5);
    });
  }
  $("#imgpoints").innerHTML = imgPts.map((pt, i) => {
    const hx = "#" + pt.rgb.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
    const m = bestMatches(pt.rgb);
    return `<li><div class="imghead"><b>${i + 1}</b>${sw(hx)}<span class="sub">${hx}</span><button class="small" data-imgdel="${i}" aria-label="${L("Remove point")}">×</button></div>
      <ul class="shop">${m.map(({ p, d }) => { const sps = spoolsOf(p.id), sp = sps.find((s) => s.in_cabinet) || sps[0];
        return `<li ${sp ? `data-spool="${sp.id}"` : ""}>${sw(p)}<span class="grow">${esc(p.line)} ${esc(cname(p))} <span class="sub">${esc(p.bambu_no ?? "")}</span><br>
          <span class="sub">${dEText(d)} (ΔE ${d.toFixed(1)}) · ${sp ? L("in storage: <b>{0}</b>", esc(amsWhere(sp) || sp.slot_id || "–")) + refillHtml(refillInfo(sps)) : L("not in storage")}</span></span>
          ${sp ? "" : `<a class="btn small" href="${shopUrl(p)}" target="_blank" rel="noopener">${L("Shop")}</a>`}</li>`; }).join("") || `<li class="sub">${L("No matching color with this filter.")}</li>`}</ul></li>`;
  }).join("");
  $("#imgpoints").querySelectorAll("[data-imgdel]").forEach((b) => (b.onclick = () => { imgPts.splice(+b.dataset.imgdel, 1); drawImgPick(); }));
  $("#imgpoints").querySelectorAll("li[data-spool]").forEach((li) => (li.onclick = async () => showSpool(await api(`api/spools/${li.dataset.spool}`))));
}
$("#imgfold").onclick = () => { imgOpen = !imgOpen; setPref("imgFold", imgOpen ? "1" : "0"); drawImgPick(); };
$("#imgmat").querySelectorAll("button").forEach((b) => (b.onclick = () => { imgMat = b.dataset.mat; setPref("imgMat", imgMat); drawImgPick(); }));
$("#imgowned").onchange = drawImgPick;
$("#imgclear").onclick = () => { imgPts = []; drawImgPick(); };
$("#imgremove").onclick = () => {
  imgEl = null; imgPts = []; $("#imgfile").value = ""; $("#imgwrap").hidden = true;
  const cv = $("#imgcv"); cv.width = cv.height = 0; drawImgPick();
};
$("#imgfile").onchange = () => { const f = $("#imgfile").files[0]; $("#imgfile").value = ""; if (f) imgLoad(f); };    // ARC-8: the same file again works too
let imgUrl = null;
function imgLoad(f) {
  if (!/^image\//.test(f.type || "")) return toast(L("Please choose a picture."));
  const url = URL.createObjectURL(f), im = new Image();
  im.onload = () => {
    const max = 1600, k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
    const cv = $("#imgcv"); cv.width = Math.round(im.naturalWidth * k); cv.height = Math.round(im.naturalHeight * k);
    if (imgUrl) URL.revokeObjectURL(imgUrl);
    imgUrl = url; imgEl = im; imgPts = []; $("#imgwrap").hidden = false; drawImgPick();
  };
  // ARC-8: a picture the browser cannot open (HEIC outside Safari, a damaged file) says so instead of nothing
  im.onerror = () => { URL.revokeObjectURL(url); toast(L("This picture cannot be opened here. Please use a JPG or PNG."), null, 6000); };
  im.src = url;
}
// ARC-7: a file dropped into the open window of "Check 3MF" or "Color from picture" is taken there as well
[["#tmf", (f) => tmfOpen(f)], ["#imgpick", (f) => imgLoad(f)]].forEach(([sel, take]) => {
  const el = $(sel); if (!el) return;
  el.addEventListener("dragover", (e) => { if (![...(e.dataTransfer?.types || [])].includes("Files")) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; });
  el.addEventListener("drop", (e) => { const f = e.dataTransfer?.files?.[0]; if (!f) return; e.preventDefault(); e.stopPropagation(); take(f); });
});
// a file dropped anywhere else does nothing: the browser would leave the app to show or download it
document.addEventListener("dragover", (e) => {
  if (e.defaultPrevented || dragId != null || ![...(e.dataTransfer?.types || [])].includes("Files") || e.target.closest?.("input[type=file]")) return;
  e.preventDefault(); e.dataTransfer.dropEffect = "none";
});
document.addEventListener("drop", (e) => { if (!e.defaultPrevented && dragId == null && e.dataTransfer?.files?.length && !e.target.closest?.("input[type=file]")) e.preventDefault(); });
$("#imgcv").onclick = (e) => {
  if (!imgEl) return;
  const cv = $("#imgcv"), r = cv.getBoundingClientRect();
  // the canvas is scaled with object-fit: contain: a tall picture sits centered with empty bands beside it,
  // so the click is measured against the drawn picture, not the whole element
  const k = Math.min(r.width / cv.width, r.height / cv.height), cw = cv.width * k, ch = cv.height * k;
  const x = (e.clientX - r.left - (r.width - cw) / 2) / cw, y = (e.clientY - r.top - (r.height - ch) / 2) / ch;
  if (x < 0 || x > 1 || y < 0 || y > 1) return;
  // average over a small area of the original image (without markers)
  const tmp = document.createElement("canvas"); tmp.width = cv.width; tmp.height = cv.height;
  const tc = tmp.getContext("2d"); tc.drawImage(imgEl, 0, 0, cv.width, cv.height);
  const rad = Math.max(2, Math.round(cv.width / 200)), px = Math.round(x * cv.width), py = Math.round(y * cv.height);
  const d = tc.getImageData(Math.max(0, px - rad), Math.max(0, py - rad), rad * 2 + 1, rad * 2 + 1).data;
  const sum = [0, 0, 0]; let n = 0;
  for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 128) continue; sum[0] += d[i]; sum[1] += d[i + 1]; sum[2] += d[i + 2]; n++; }
  if (!n) return;
  imgPts.push({ x, y, rgb: sum.map((v) => Math.round(v / n)) }); drawImgPick();
};

// ------------------------------------------------------------ 3MF check
let tmf = null;
const FULL_G = 1000;
function gramsLeft(sp) { const full = sp.weight_g || sp.net_g || FULL_G; return sp.remain_pct != null ? Math.round(full * shownPct(sp) / 100) : sp.opened_at || sp.ams_slot ? null : full; }
// A refill comes without a spool of its own. If every stock spool of a colour is such a loose refill (not in the AMS),
// say so, and warn when no empty spool is left to put it on. Returns {text, blocked}.
function refillInfo(sps) {
  if (!sps.length || !sps.every((s) => s.is_refill && !s.ams_slot)) return { text: "", blocked: false };
  const free = SET().empty_spools ?? 0;
  return free ? { text: L("refill only, no spool"), blocked: false } : { text: L("refill only, no empty spool left"), blocked: true };
}
const refillHtml = (ri) => (ri.text ? ` · <span class="${ri.blocked ? "warnc" : ""}">${ri.blocked ? "⚠︎ " : ""}${ri.text}</span>` : "");
function tmfMatch(f) {
  const lab = rgb2lab(hex2rgb(f.hex)), mat = matOf(f.profile.replace(/^Bambu\s+/i, "") || f.type) ;
  const cands = (products || []).filter((p) => p.hex && /^#?[0-9a-f]{6}/i.test(p.hex))
    .map((p) => ({ p, d: dE00(lab, rgb2lab(hex2rgb(p.hex))) }));
  const same = cands.filter((c) => f.filament_id && c.p.material_id === f.filament_id).sort((a, b) => a.d - b.d);
  const exact = same.length && same[0].d < 3 ? same[0].p : null;
  // the file only has a colour code (the designer picked an own colour): name the closest colour of that line
  const near = !exact && same.length ? same[0] : null;
  const own = exact ? spoolsOf(exact.id) : [];
  // only real look-alikes: beyond ΔE 20 (e.g. black for white) it is a different color, not an alternative
  const alts = cands.filter((c) => c.p !== exact && c.d < 20 && matOf(c.p.line) === (mat === "OTHER" ? matOf(f.type) : mat) && spoolsOf(c.p.id).length)
    .sort((a, b) => a.d - b.d).slice(0, 3);
  return { exact, near, own, alts };
}
// price per gram for a 3MF filament: own spools first, then the line price, then the price set in the slicer
function tmfPrice(f, m) {
  const sp = m.own.find((x) => spoolPrice(x) != null);
  if (sp) return { pg: spoolPrice(sp) / (sp.weight_g || sp.net_g || FULL_G), src: "stock" };
  const p = m.exact || m.near?.p;
  if (p?.line_price != null) return { pg: p.line_price / (p.net_g || FULL_G), src: "line" };
  if (f.cost_kg) return { pg: f.cost_kg / 1000, src: "file" };
  return null;
}
const gText = (g) => (g > 0 && g < 1 ? L("under 1 g") : fmtW(g));   // tiny parts (a logo inlay) must not read "0 g"
// One line per filament, a summary on top. Hex codes and the estimate explanation stay out of sight (title / ⓘ),
// only the single best replacement is shown, further ones fold out.
function drawTmf() {
  const out = $("#tmfout");
  $("#tmfremove").hidden = !tmf; drawPrintBtns();
  if (!tmf) { out.innerHTML = out._tmfHtml = ""; return; }
  const used = tmf.filaments.filter((f) => f.used);
  let total = 0, totalG = 0, costKnown = true, inStock = 0;
  const tLines = [...new Set(used.map((f) => { const m = tmfMatch(f); return (m.exact || m.near?.p)?.line; }).filter(Boolean))];
  const tFit = tLines.length ? fitFor(`tmf|${tmf.printer}|${JSON.stringify(tmf.nozzles || [])}|${tLines.join("|")}`, { lines: tLines, printer: tmf.printer, nozzles: tmf.nozzles || [] }, drawTmf) : {};
  const srcs = new Set();
  const rows = used.map((f) => {
    const need = f.exact_g ?? f.est_g, m = tmfMatch(f);
    const have = m.own.reduce((s, sp) => s + (gramsLeft(sp) ?? 0), 0), unknown = m.own.some((sp) => gramsLeft(sp) == null);
    const ri = refillInfo(m.own), ok = m.own.length && (have >= need * 1.1 || unknown) && !ri.blocked;
    if (ok) inStock++;
    const status = !m.own.length ? `<span class="bad">${L("not in storage")}</span>` : ri.blocked ? `<span class="warnc">⚠︎ ${ri.text}</span>` : ok ? `<span class="okc">✓ ${L("in storage")}</span>` : `<span class="warnc">⚠︎ ${L("may not be enough")}</span>`;
    const sp0 = m.own.find((sp) => sp.ams_slot) || m.own[0];
    const where = sp0 ? ` · <span class="tmfwhere" data-spool="${sp0.id}">${esc(amsWhere(sp0) || sp0.slot_id || "–")}${gramsLeft(sp0) != null ? ` (~${fmtW(gramsLeft(sp0))})` : ""}</span>${m.own.length > 1 ? ` <span class="sub">+${m.own.length - 1}</span>` : ""}` : "";
    const chip = ({ p, d }) => { const sp = spoolsOf(p.id)[0];
      return `<span class="altchip" data-spool="${sp.id}" title="${esc(dEText(d))}">${sw(p)} ${esc(cname(p))} · ${esc(amsWhere(sp) || sp.slot_id || "–")}</span>`; };
    const alt = !ok && m.alts.length ? `<div class="tmfalt"><span class="sub">${L("Replacement:")}</span> ${chip(m.alts[0])}${m.alts.length > 1
      ? `<details class="tmfmore"><summary>${L("{0} more", m.alts.length - 1)}</summary>${m.alts.slice(1).map(chip).join(" ")}</details>` : ""}</div>` : "";
    const pr = need > 0 ? tmfPrice(f, m) : null, cost = pr ? need * pr.pg : null;
    if (need > 0) { totalG += need; if (cost != null) { total += cost; srcs.add(pr.src); } else costKnown = false; }
    const name = m.exact ? `${esc(m.exact.line)} <span class="tmfcol">${esc(cname(m.exact))}</span>`
      : m.near ? `${esc(m.near.p.line)} <span class="tmfcol">${L("own colour")}</span> <span class="sub">≈ ${esc(cname(m.near.p))}</span>`
      : `${esc(f.profile || f.type)} <span class="tmfcol">${L("own colour")}</span>`;
    const amount = f.support && !(need > 0) ? L("supports only") : `${tmf.sliced || need < 1 ? "" : "~"}${gText(need)}${f.support ? " " + L("+ supports") : ""}`;
    const shop = !m.own.length && (m.exact || m.near) && !(m.exact || m.near.p).discontinued ? ` <a class="btn small tmfshop" href="${shopUrl(m.exact || m.near.p)}" target="_blank" rel="noopener">${L("Shop")}</a>` : "";
    return `<li><span class="tmfidx">${f.idx}</span><span title="${esc(f.hex)}">${sw(f.hex)}</span><span class="grow"><span class="tmfname">${name}</span>
      <span class="sub tmfline">${status}${where}${ri.blocked ? "" : refillHtml(ri)}${shop}</span>${fitHint(tFit[(m.exact || m.near?.p)?.line])}${alt}</span>
      <span class="tmfamt">${amount}</span>
      <span class="tmfcost">${cost != null ? `${need < 1 || !tmf.sliced ? "~" : ""}${esc(money(cost))}` : need > 0 ? `<span class="sub">–</span>` : ""}</span></li>`;
  });
  const srcTxt = [...srcs].map((x) => L({ stock: "spool prices", line: "line prices", file: "prices from the file" }[x])).join(", ");
  const est = tmf.sliced ? "" : "~";
  const info = tmf.sliced ? `<span class="sub">${L("exact amounts from the sliced file")}</span>`
    : `<details class="tmfinfo"><summary>${L("Amounts estimated")} ⓘ</summary><p>${L("from {0} cm³ model volume, {1} walls, {2} % infill and {3} mm layer height. It is usually within a few percent of the “Model” value in Bambu Studio.", tmf.total_volume_cm3, tmf.settings.walls, tmf.settings.infill_pct, tmf.settings.layer_height)}
      ${L("Not included: supports, brim and purge.")}${tmf.multicolor ? " " + L("Multi-colour prints often add 20–40 % for the prime tower and purging.") : ""}${tmf.painted ? " " + L("The file contains painted areas: their colours are listed, the amounts are a rough estimate from the painted surface.") : ""}</p>
      <p><b>${L("Exact values: slice in Bambu Studio, then File › Export › Export plate sliced file, and load the .gcode.3mf here.")}</b></p></details>`;
  const allIn = used.length && inStock === used.length;
  let html = used.length ? `<div class="tmfhead">
      <div class="tmfbig"><b>${est}${gText(totalG)}</b>${srcs.size ? `<b>${tmf.sliced && costKnown ? "" : "~"}${esc(money(total))}</b>` : ""}</div>
      <div class="tmfsum"><span class="${allIn ? "okc" : "warnc"}">${allIn ? "✓ " : ""}${L("{0} of {1} colours in storage", inStock, used.length)}</span>${tmf.printer ? ` <span class="sub">· ${esc(tmf.printer)}</span>` : ""}</div>
      <div class="tmfsum">${info}${srcs.size ? `<span class="sub" title="${esc(srcTxt)}">${!costKnown ? L("not every filament has a price") : ""}</span>` : `<span class="sub">${L("No prices known yet")}</span>`}</div>
    </div>
    <ul class="shop tmflist">${rows.join("")}</ul>` : `<p class="sub">${L("No printable objects found.")}</p>`;
  html += `<details class="tmfobj"><summary>${Lp(tmf.objects.length, "{0} object", "{0} objects")}</summary><ul>${tmf.objects.map((o, i) => `<li>${esc(o.name || L("Object {0}", o.oid ?? i + 1))}${o.filament ? ` · Filament ${(o.paint_filaments?.length > 1 ? o.paint_filaments : [o.filament]).join(", ")}` : ""}${o.volume_cm3 != null ? ` · ${o.volume_cm3 > 0 && o.volume_cm3 < 0.1 ? "< 0.1" : o.volume_cm3} cm³` : ""}${o.est_g != null ? ` · ${o.est_g < 1 ? "" : "~"}${gText(o.est_g)}` : ""}</li>`).join("")}</ul></details>`;
  // live updates (printer, scale) call this often: redrawing unchanged content would swallow clicks (Shop link) and close open details
  if (html === out._tmfHtml) return;
  out.innerHTML = out._tmfHtml = html;
  out.querySelectorAll("[data-spool]").forEach((el) => (el.onclick = async () => showSpool(await api(`api/spools/${el.dataset.spool}`))));
}
// Analyse a 3MF on the server: upload with progress, then the analysis runs as a job with progress.
// onProg(phase, fraction) with phase "upload" or "analyze"; ctl.cancel() stops it (the promise then rejects with ctl.cancelled set).
function analyze3mf(file, onProg = () => {}, ctl = {}) {
  return new Promise((resolve, reject) => {
    let jid = null, timer = null;
    const xhr = new XMLHttpRequest();
    const fail = (msg) => { clearTimeout(timer); reject(new Error(tr(msg))); };
    ctl.cancel = () => {
      ctl.cancelled = true; xhr.abort(); clearTimeout(timer);
      if (jid) fetch(`api/3mf/jobs/${jid}`, { method: "DELETE" }).catch(() => {});
      reject(new Error(L("Cancelled")));
    };
    const poll = async () => {
      if (ctl.cancelled) return;
      try {
        const j = await api(`api/3mf/jobs/${jid}`);
        if (ctl.cancelled) return;
        if (j.done) return j.error ? fail(j.error) : resolve(j.result);
        onProg("analyze", j.progress);
      } catch (e) { return fail(e.message); }
      timer = setTimeout(poll, 400);
    };
    xhr.open("POST", "api/3mf/jobs");
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProg("upload", e.loaded / e.total);
    xhr.onerror = () => !ctl.cancelled && fail(L("Upload failed"));
    xhr.onload = () => {
      let d = {}; try { d = JSON.parse(xhr.responseText); } catch (e) { /* not JSON */ }
      if (xhr.status === 401 && d.login) { showLogin(); return; }
      if (xhr.status >= 300) return fail(d.error || d.detail || xhr.statusText);
      jid = d.id; onProg("analyze", 0); poll();
    };
    onProg("upload", 0);
    xhr.send(file);
  });
}
// only .3mf files; iOS greys out unknown types, so it keeps the broad list and the name is checked instead
if (!(/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1))) $("#tmffile").accept = ".3mf,model/3mf";
$("#tmfremove").onclick = () => { tmf = null; $("#tmfname").textContent = ""; drawTmf(); };
let tmfCtl = null;
$("#tmffile").onchange = () => { const f = $("#tmffile").files[0]; $("#tmffile").value = ""; if (f) tmfOpen(f); };
async function tmfOpen(f) {
  if (!/\.3mf$/i.test(f.name)) return toast(L("Please choose a .3mf file (from Bambu Studio or Orca Slicer)."));
  const old = tmfCtl; old?.cancel?.();
  const ctl = tmfCtl = {}, nameEl = $("#tmfname");
  // the previous result stays until the new one is there, and comes back after Cancel or an error
  ctl.prev = old ? old.prev : { tmf, name: nameEl.textContent };
  nameEl.innerHTML = `<span class="tmfprog"><span class="tmfptxt"></span><progress max="1" value="0"></progress><button class="small" type="button">${L("Cancel")}</button></span>`;
  const txt = nameEl.querySelector(".tmfptxt"), bar = nameEl.querySelector("progress");
  nameEl.querySelector("button").onclick = () => ctl.cancel?.();
  try {
    const data = await analyze3mf(f, (ph, x) => {
      bar.value = x;
      txt.textContent = ph === "upload" ? L("Uploading {0} … {1} %", f.name, Math.round(x * 100)) : L("Analyzing {0} … {1} %", f.name, Math.round(x * 100));
    }, ctl);
    if (tmfCtl !== ctl) return;
    tmf = data; nameEl.textContent = f.name; drawTmf();
  } catch (e) {
    if (tmfCtl !== ctl) return;
    tmf = ctl.prev?.tmf || null; nameEl.textContent = tmf ? ctl.prev.name : ""; drawTmf();
    if (!ctl.cancelled) toast(e.message);
  }
  tmfCtl = null;
}

let products = null, manLines = [];
const BAMBU_BRAND = "Bambu Lab";
async function loadProducts() {
  products = await api("api/products");
  try { manLines = (await api("api/brands")).lines; } catch (e) { manLines = []; }
  const brands = [...new Set(manLines.map((l) => l.brand))].sort();
  const cur = $("#manBrand").value;
  $("#manBrand").innerHTML = [BAMBU_BRAND, ...brands].map((b) => `<option>${esc(b)}</option>`).join("");
  if ([BAMBU_BRAND, ...brands].includes(cur)) $("#manBrand").value = cur;
  $("#manBrandRow").hidden = $("#manBrand").hidden = !brands.length;     // only needed once other brands exist
  fillManLines(); drawProject(); drawImgPick();
}
function fillManLines() {
  const b = $("#manBrand").value, cur = $("#manLine").value;
  const lines = b === BAMBU_BRAND ? [...new Set(products.filter((p) => !p.brand).map((p) => p.line))].sort()
    : manLines.filter((l) => l.brand === b).map((l) => l.name).sort();
  $("#manLine").innerHTML = lines.map((l) => `<option>${esc(l)}</option>`).join("");
  if (lines.includes(cur)) $("#manLine").value = cur;
  fillManColors();
}
function fillManColors() {
  const l = $("#manLine").value, list = products.filter((p) => p.line === l);
  $("#manColor").innerHTML = list.length
    ? list.map((p) => `<option value="${p.id}">${esc(cname(p))}${p.bambu_no ? " · " + esc(p.bambu_no) : ""}</option>`).join("")
    : `<option value="">${esc(L("No colors yet – add them under Other brands"))}</option>`;
  manPrefill();
}
$("#manBrand").onchange = fillManLines;
$("#manLine").onchange = fillManColors;
$("#manColor").onchange = manPrefill;
async function manPrefill() {
  // the line's standard price (Statistics) as suggestion; a price the user typed is kept
  const inp = $("#manPrice"), pid = $("#manColor").value;
  if (!pid || (inp.value.trim() && inp.dataset.auto !== inp.value)) return;
  try { const r = await api(`api/prices/last/${pid}?standard=1`); inp.value = r.price != null ? priceStr(r.price) : ""; inp.dataset.auto = inp.value; }
  catch (e) { /* no suggestion */ }
}
$("#manAdd").onclick = async () => {
  if (!$("#manColor").value) return toast(L("Please choose a color"));
  const pid = Number($("#manColor").value), inp = $("#manPrice");
  let from, price = inp.value.trim();
  if (await openOrder(pid)) {
    from = await askWhichOrder(pid); if (from === null) return;
    if (from && from.price != null && price === inp.dataset.auto) price = "";      // the standard price was only a suggestion
  }
  try {
    const sp = await api("api/spools/manual", { method: "POST", body: { product_id: $("#manColor").value, reserve: $("#manWhere").value === "reserve", price,
      from_order: from === undefined ? undefined : !!from, order: from ? from.order || "" : undefined } });
    await refresh(); showView("storage");
    showSpool(sp, null, L("Added manually. Slot: <b>{0}</b>. Just scan it later and the tag will be linked.", esc(sp.slot_id)));
  } catch (e) { ask(e.message, { title: L("Spool not added"), noCancel: true, warn: true }); }
};
// ------------------------------------------------------------ import from Spoolman: load, preview, take over
let smData = null;   // { token, source, rows } from /api/spoolman/fetch or /api/spoolman/file
const smPick = {};   // sid -> "product:<id>" | "custom" | "skip" (what the user chose in the preview)
try { $("#smUrl").value = localStorage.getItem("spoolmanUrl") || ""; } catch (e) {}
async function smLoaded(p, busy) {
  const out = $("#smout");
  out.innerHTML = `<p class="sub">${L("Reading spools …")}</p>`;
  busy.disabled = true;
  try {
    smData = await p;
    Object.keys(smPick).forEach((k) => delete smPick[k]);
    smData.rows.forEach((r) => { smPick[r.sid] = r.default_skip ? "skip" : r.choice; });
    drawSpoolman();
  } catch (e) { smData = null; out.innerHTML = `<p class="bad">${esc(e.message)}</p>`; }
  busy.disabled = false;
}
$("#smLoad").onclick = () => {
  const url = $("#smUrl").value.trim();
  if (!url) return toast(L("Please enter the Spoolman address"));
  try { localStorage.setItem("spoolmanUrl", url); } catch (e) {}
  smLoaded(api("api/spoolman/fetch", { method: "POST", body: { url } }), $("#smLoad"));
};
$("#smBackup").onclick = () => openOpt("backuptool");      // a backup of PixxelSpool itself is restored, not imported
$("#smFile").onchange = (ev) => {
  const f = ev.target.files[0]; ev.target.value = "";
  if (!f) return;
  smLoaded(f.arrayBuffer().then(async (buf) => {
    const res = await fetch("api/spoolman/file", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: buf });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(tr(d.error || d.detail || res.statusText));
    return d;
  }), $("#smLoad"));
};
function smState(r) {   // what the row will do: ok | check | own | exists | skip
  const c = smPick[r.sid];
  if (r.exists) return "exists";
  if (c === "skip") return "skip";
  if (c === "custom") return "own";
  return r.conf === "sure" && c === r.choice ? "ok" : "check";
}
function drawSpoolman() {
  const out = $("#smout");
  if (!smData) { out.innerHTML = ""; return; }
  const rows = smData.rows, opt = (o) => `${esc(o.line)} · ${esc(cname(o))}${o.bambu_no ? ` (${esc(o.bambu_no)})` : ""}`;
  const count = { ok: 0, check: 0, own: 0, exists: 0, skip: 0 };
  rows.forEach((r) => count[smState(r)]++);
  const take = count.ok + count.check + count.own;
  const li = rows.map((r) => {
    const st = smState(r), c = smPick[r.sid];
    const badge = { ok: `<span class="okc">✓ ${L("catalog color")}</span>`, check: `<span class="warnc">⚠︎ ${L("please check")}</span>`,
      own: `<span class="badge info">${r.custom_new ? L("new own color") : L("own color")}</span>`,
      exists: `<span class="sub">${L("already in storage")}</span>`, skip: `<span class="sub">${L("not taken over")}</span>` }[st];
    const own = `${L("Own color:")} ${esc(r.custom.line)} · ${esc(r.custom.color)}`;
    const sel = r.exists ? "" : `<select class="smsel" data-sid="${r.sid}">
      ${r.options.map((o) => `<option value="product:${o.id}"${c === "product:" + o.id ? " selected" : ""}>${opt(o)}</option>`).join("")}
      <option value="custom"${c === "custom" ? " selected" : ""}>${own}</option>
      <option value="skip"${c === "skip" ? " selected" : ""}>${L("Don't take over")}</option></select>`;
    const facts = [r.remain_g != null ? `${L("{0} g left", r.remain_g)}${r.remain_pct != null ? ` (${r.remain_pct} %)` : ""}` : "",
      r.price != null ? money(r.price) : "", r.location ? `${L("Location")}: ${esc(r.location)}` : "",
      r.tag ? L("NFC tag") : "", r.archived ? L("archived") : ""].filter(Boolean).join(" · ");
    return `<li class="sm-${st}"><span title="${esc(r.hex || "")}">${sw(r.hex || "#cccccc")}</span><span class="grow">
      <span class="tmfname">${esc([r.vendor, (r.name || "").toLowerCase().startsWith((r.material || "").toLowerCase()) ? "" : r.material].filter(Boolean).join(" "))} <span class="tmfcol">${esc(r.name || "–")}</span> <span class="sub">#${r.sid}</span></span>
      <span class="sub tmfline">${badge}${facts ? " · " + facts : ""}</span>${sel}</span></li>`;
  }).join("");
  out.innerHTML = `<div class="tmfhead"><div class="tmfsum"><b>${Lp(rows.length, "{0} spool found", "{0} spools found")}</b></div>
      <div class="tmfsum sub">${esc(smData.source === "file" ? L("from the file") : smData.source)}</div>
      <div class="tmfsum sub"><span>${[count.ok && L("{0} ready", count.ok), count.check && `<span class="warnc">${L("{0} to check", count.check)}</span>`, count.own && L("{0} as own color", count.own),
        count.exists && L("{0} already in storage", count.exists), count.skip && L("{0} not taken over", count.skip)].filter(Boolean).join(" · ")}</span></div></div>
    <ul class="shop tmflist smlist">${li}</ul>
    <div class="optgrid manual"><span class="sub">${L("Where")}</span><select id="smWhere"><option value="auto">${L("Automatic (rod, if the color isn't hanging yet)")}</option><option value="reserve">${L("Reserve (shelf)")}</option></select></div>
    <p class="sub">${L("Archived spools are taken over as used up. The Spoolman location, lot number and extra fields go into the note. Bambu Lab spools get their tag when you scan them the first time.")}</p>
    <div class="actions"><button class="primary" id="smGo"${take ? "" : " disabled"}>${Lp(take, "Take over {0} spool", "Take over {0} spools")}</button><button id="smCancel">${L("Cancel")}</button></div>`;
  out.querySelectorAll(".smsel").forEach((s) => (s.onchange = () => { smPick[s.dataset.sid] = s.value; drawSpoolman(); }));
  $("#smCancel").onclick = () => { smData = null; drawSpoolman(); };
  $("#smGo").onclick = smCommit;
}
async function smCommit() {
  const choices = {};
  smData.rows.forEach((r) => { if (!r.exists) choices[r.sid] = smPick[r.sid]; });
  const n = Object.values(choices).filter((c) => c !== "skip").length;
  if (!n) return;
  if (!(await ask(Lp(n, "Take over {0} spool from Spoolman? A backup is made before.", "Take over {0} spools from Spoolman? A backup is made before."), { title: L("Import from Spoolman") }))) return;
  const b = $("#smGo"); b.disabled = true;
  try {
    const res = await api("api/spoolman/commit", { method: "POST", body: { token: smData.token, choices, where: $("#smWhere").value,
      labels: { location: L("Location"), lot: L("Lot") } } });
    smData = null;
    $("#smout").innerHTML = `<p class="okc">✓ ${Lp(res.added, "{0} spool taken over", "{0} spools taken over")}</p>${res.noplace ? `<p class="warnc">${Lp(res.noplace, "{0} spool found no free place: give it a slot in storage.", "{0} spools found no free place: give them a slot in storage.")}</p>` : ""}`;
    await refresh();
    toast(Lp(res.added, "{0} spool taken over", "{0} spools taken over"));
  } catch (e) { b.disabled = false; ask(e.message, { title: L("Import from Spoolman"), noCancel: true, warn: true }); }
}
loadProducts().catch(() => {});
$("#dryon").onchange = () => saveSettings({ dry_on: $("#dryon").checked }).then(() => refresh());
let haCfg = null;
async function loadHaCfg() {
  try { const c = haCfg = await api("api/ha/config"); if (document.activeElement !== $("#haUrl")) $("#haUrl").value = c.url;
    $("#haToken").placeholder = L(c.has_token ? "saved ✓ – enter a new one to change it" : "no token saved yet");
    $("#haConn").hidden = !!c.managed;   // Home Assistant app: connected through the Supervisor, nothing to explain
  } catch (e) {}
  loadPushHa();
}
async function connectHa() {
  const b = $("#saveHaCfg"); b.disabled = true; b.textContent = L("Checking …");
  let ok = false;
  try { await api("api/ha/config", { method: "PUT", body: { url: $("#haUrl").value, token: $("#haToken").value } });
        $("#haToken").value = ""; toast(L("Connected and saved")); loadHaCfg(); setTimeout(loadSensors, 3000); ok = true;
        if (wiz.open && SET().ha_on === false) await saveSettings({ ha_on: true });   // the wizard has no on/off switch
        await refresh();
  } catch (e) { toast(e.message); }
  b.disabled = false; b.textContent = L("Test connection and save");
  return ok;
}
$("#saveHaCfg").onclick = () => connectHa();
["#haUrl", "#haToken"].forEach((id) => $(id).addEventListener("input", () => wizSync()));
loadHaCfg();
// sensors and limits count right away
$("#haclim").addEventListener("change", (e) => {
  if (!e.target.matches("select, input")) return;
  climLimits();
  saveSettings({ ha_poll_seconds: $("#setPoll").value || 30, climate: readClimateCfg(), room: readRoomCfg() }).then(() => setTimeout(refresh, 1500));
});
$("#haSync").onclick = async () => {
  const b = $("#haSync"); b.disabled = true; b.textContent = L("Syncing …");
  try {
    const h = await api("api/ha/sync", { method: "POST" });
    toast(h.status === "connected" ? L("Home Assistant synced") : L("Status: {0}", L({ off: "off", error: "Error", connected: "connected" }[h.status] || h.status)) + (h.detail ? " · " + tr(h.detail) : ""));
    await loadSensors(); refresh();
  } catch (e) { toast(e.message); }
  b.disabled = false; b.textContent = L("Sync now");
};
$("#haon").onchange = async () => {
  const on = $("#haon").checked;
  if (on === (SET().ha_on !== false)) return;
  if (!on && !haCfg?.managed && (haCfg?.url || haCfg?.has_token)) {
    const r = await askKeepData(L("Home Assistant"), L("Address, token and the sensor assignments of your storage units are still saved."));
    if (r === null) { $("#haon").checked = true; return; }
    if (r === "delete") {
      try { await api("api/ha/config", { method: "DELETE" }); overview.settings = await api("api/settings"); await loadHaCfg(); fillSettings(); toast(L("Data deleted")); }
      catch (e) { toast(tr(e.message)); }
      return setTimeout(refresh, 800);
    }
  }
  saveSettings({ ha_on: on }).then(() => setTimeout(refresh, 1500));
};
// a feature with saved data is switched off: keep the data (switch it on again later) or delete it.
// Resolves "keep", "delete" or null (cancelled).
async function askKeepData(name, what) {
  const r = await ask(esc(L("Keep the data of {0}?", name)) + `<span class="dlgnote">${esc(what)} ${esc(L("If you keep them, you only have to switch it on again later."))}</span>`,
    { html: true, warn: true, title: L("Turn off {0}", name), ok: L("Keep data"), extra: [{ label: L("Delete data"), value: "delete" }] });
  return r === true ? "keep" : r === "delete" ? "delete" : null;
}

// ------------------------------------------------------------ cabinet climate (Home Assistant sensors)
let haSensors = null, climData = null, climDays = +pref("climDays", "7"), climOpen = pref("climOpen", "1") === "1";
async function loadSensors() { try { haSensors = await api("api/ha/sensors"); } catch (e) { haSensors = []; } drawClimateCfg(); }
function drawClimateCfg() {
  const box = $("#climatecfg"); if (!box || !overview) return;
  drawRoomCfg();
  const cfg = SET().climate || {}, list = haSensors || [], no = $("#haNoSens");
  // sensors that were renamed or removed in Home Assistant: nothing comes from them any more
  const used = [...Object.values(cfg).flatMap((v) => [v?.temp, v?.hum]), ...ROOM_KINDS.map(([k]) => (SET().room || {})[k])].filter(Boolean);
  const gone = list.length ? used.filter((e) => !list.some((x) => x.entity === e)).length : 0;
  no.hidden = !!list.length && !gone; $("#haMore").hidden = !list.length; no.classList.toggle("msg", !!gone);
  no.textContent = gone ? L("{0} of your sensors no longer exist in Home Assistant under their old name. Please pick them again.", gone)
    : list.length || haSensors === null ? "" : L("No sensors found. Is Home Assistant connected?");
  if (!list.length) { box.innerHTML = ""; return; }
  box.innerHTML = CABS().map((c) => { const v = cfg[c.key] || {};
    return `<section class="climrow" data-cab="${esc(c.key)}"><h4>${esc(cabTitle(c.key))}</h4><div class="optcard">
      ${haPick('data-k="temp"', L("Temperature"), "temperature", v.temp)}${haPick('data-k="hum"', L("Humidity"), "humidity", v.hum)}
      ${haLimit('data-k="ok_hum"', L("Green range up to"), v.ok_hum ?? (v.max_hum ?? 50) - 10, 5, 94, "%", "hum")}${haLimit('data-k="max_hum"', L("Warn above"), v.max_hum ?? 50, 10, 95, "%", "hum")}</div></section>`; }).join("");
  climLimits();
}
// one sensor to pick, and one limit that only shows while its sensor is picked (data-for)
const haPick = (attr, label, kind, cur) => `<label class="optrow hapick"><span>${esc(label)}</span><select ${attr}><option value="">${L("none")}</option>` + (haSensors || []).filter((x) => x.kind === kind).map((x) =>
  `<option value="${esc(x.entity)}" ${x.entity === cur ? "selected" : ""}>${esc(x.name)} (${esc(x.state)} ${esc(x.unit)})</option>`).join("") +
  (cur && !(haSensors || []).some((x) => x.kind === kind && x.entity === cur) ? `<option value="${esc(cur)}" selected>${esc(L("not found"))}: ${esc(cur)}</option>` : "") + `</select></label>`;
const haLimit = (attr, label, v, min, max, unit, of, step = 1) => `<label class="optrow" data-for="${of}"><span>${esc(label)}</span><span><input ${attr} type="number" min="${min}" max="${max}" step="${step}" inputmode="numeric" value="${v}"> ${unit}</span></label>`;
function climLimits() {
  document.querySelectorAll("#haclim [data-for]").forEach((r) => {
    const s = r.closest(".optcard").querySelector(`[data-k="${r.dataset.for}"], [data-r="${r.dataset.for}"]`); r.hidden = !s?.value; });
}
// #175: room air (not tied to a storage unit)
const ROOM_KINDS = [["temp", "Temperature", "temperature"], ["hum", "Humidity", "humidity"], ["co2", "CO₂", "co2"], ["pm25", "Fine dust (PM2.5)", "pm25"], ["air", "Air quality", "air"]];
function drawRoomCfg() {
  const box = $("#roomcfg"); if (!box) return;
  const v = SET().room || {};
  box.innerHTML = ROOM_KINDS.map(([k, label, kind]) => haPick(`data-r="${k}"`, L(label), kind, v[k])
    + (k === "co2" ? haLimit('data-r="co2_max"', L("CO₂ warn above"), v.co2_max ?? 1000, 400, 5000, "ppm", "co2", 50)
      : k === "pm25" ? haLimit('data-r="pm25_max"', L("Fine dust warn above"), v.pm25_max ?? 25, 1, 500, "µg/m³", "pm25") : "")).join("");
}
function readRoomCfg() {
  const g = (k) => $(`#roomcfg [data-r="${k}"]`)?.value ?? "";
  if (!$("#roomcfg [data-r]")) return SET().room || {};
  return { ...Object.fromEntries(ROOM_KINDS.map(([k]) => [k, g(k)])), co2_max: +g("co2_max") || 1000, pm25_max: +g("pm25_max") || 25 };
}
// air quality as Home Assistant reports it (Matter sensors: good … extremely_poor); other texts stay as they are
const AIR_TEXT = { excellent: () => L("excellent"), good: () => L("good"), fair: () => L("fair"), moderate: () => L("moderate"),
  poor: () => L("poor"), very_poor: () => L("very poor"), extremely_poor: () => L("extremely poor"), unhealthy: () => L("unhealthy") };
const airText = (s) => AIR_TEXT[String(s).toLowerCase()]?.() || s;
// color of the air quality: good green, fair/moderate yellow, poor and worse red (other texts stay grey)
const airCls = (s) => ({ excellent: "rok", good: "rok", fair: "rwarn", moderate: "rwarn", poor: "rbad", very_poor: "rbad", extremely_poor: "rbad", unhealthy: "rbad" })[String(s).toLowerCase()] || "";
// room values as short text; warn: only the values above their limit
const roomBad = (r) => [r?.co2 != null && r.co2 > r.co2_max && "co2", r?.pm25 != null && r.pm25 > r.pm25_max && "pm25"].filter(Boolean);
function roomText(r, only) {
  const fmt0 = (v) => Number(v).toLocaleString(NUMLOC(), { maximumFractionDigits: 0 });
  return [!only && r.temp != null && fmtT1(r.temp), !only && r.hum != null && fmt1(r.hum) + " %",
    r.co2 != null && (!only || only.includes("co2")) && L("CO₂ {0} ppm", fmt0(r.co2)),
    r.pm25 != null && (!only || only.includes("pm25")) && L("PM2.5 {0} µg/m³", fmt1(r.pm25)),
    !only && r.air && L("Air: {0}", airText(r.air))].filter(Boolean).join(SEP);
}
function readClimateCfg() {
  const out = {};
  document.querySelectorAll("#climatecfg .climrow").forEach((r) => {
    const g = (k) => r.querySelector(`[data-k="${k}"]`).value;
    if (g("temp") || g("hum")) out[r.dataset.cab] = { temp: g("temp"), hum: g("hum"), max_hum: +g("max_hum") || 50, ok_hum: +g("ok_hum") || undefined };
  });
  return out;
}
const fmt1 = (v) => v == null ? "–" : Number(v).toLocaleString(NUMLOC(), { maximumFractionDigits: 1 });
function climChip(key) {
  const c = overview?.ha?.climate?.[key];
  if (!c) return "";
  const warn = c.hum != null && c.hum >= c.max_hum;
  return ` <span class="climchip ${warn ? "warn" : ""}">${c.temp != null ? fmtT1(c.temp) : ""}${c.temp != null && c.hum != null ? " · " : ""}${c.hum != null ? fmt1(c.hum) + " %" : ""}</span>`;
}
let lastClimWarn = "";
// humidity too high in a storage: a beep and a short message when it starts (the hint itself is a chip under "Today")
function drawClimWarn() {
  const cl = overview?.ha?.climate || {};
  const bad = CABS().filter((c) => cl[c.key]?.hum != null && cl[c.key].hum >= cl[c.key].max_hum);
  const sig = bad.map((c) => c.key).join();
  if (sig && sig !== lastClimWarn) { alertBeep(); toast(L("Humidity in storage too high")); }
  lastClimWarn = sig;
}
async function loadClimate() {
  const el = $("#climate");
  if (!overview?.ha?.climate || (!Object.keys(SET().climate || {}).length && !Object.keys(overview?.ha?.room || {}).length)) { el.hidden = true; return; }
  try { climData = await api(`api/climate?days=${climDays}`); } catch (e) { return; }
  drawClimate();
}
// monotone cubic path through points sorted by x (Fritsch–Carlson tangents)
function monoPath(P) {
  const n = P.length; if (n < 3) return P.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join("");
  const d = [], m = [];
  for (let i = 0; i < n - 1; i++) d.push((P[i + 1][1] - P[i][1]) / ((P[i + 1][0] - P[i][0]) || 1));
  m.push(d[0]);
  for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
  m.push(d[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], h = a * a + b * b;
    if (h > 9) { const t = 3 / Math.sqrt(h); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  let out = `M${P[0][0].toFixed(1)},${P[0][1].toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const dx = (P[i + 1][0] - P[i][0]) / 3;
    out += `C${(P[i][0] + dx).toFixed(1)},${(P[i][1] + m[i] * dx).toFixed(1)} ${(P[i + 1][0] - dx).toFixed(1)},${(P[i + 1][1] - m[i + 1] * dx).toFixed(1)} ${P[i + 1][0].toFixed(1)},${P[i + 1][1].toFixed(1)}`;
  }
  return out;
}
function climSvg(c, W = 600) {
  const pts = c.series.filter((p) => p[2] != null);
  if (pts.length < 2) {
    // older readings exist, but none in the chosen range: the sensor stopped reporting (not "too few readings")
    if (c.last && !c.series.length) return `<p class="sub">${L("No readings in this period. Last stored value: {0}. Check the sensor in Home Assistant.", esc(dateTimeShort(c.last)))}</p>`;
    return `<p class="sub">${L("Not enough readings yet. PixxelSpool stores a value every 10 minutes.")}</p>`;
  }
  const H = Math.round(Math.min(150, Math.max(110, W / 3))), pl = 30, pr = 8, pt = 8, pb = 20;
  const t0 = pts[0][0], t1 = pts[pts.length - 1][0] || t0 + 1;
  const ok = Math.min(c.ok_hum ?? c.max_hum - 10, c.max_hum - 1);
  const hs = pts.map((p) => p[2]), lo = Math.max(0, Math.floor(Math.min(...hs, ok) / 10) * 10 - 5), hi = Math.min(100, Math.ceil(Math.max(...hs, c.max_hum) / 10) * 10 + 5);
  const x = (t) => pl + (W - pl - pr) * (t - t0) / (t1 - t0 || 1), y = (v) => pt + (H - pt - pb) * (1 - (v - lo) / (hi - lo || 1));
  // smooth: short moving average against the 1 % sensor steps, then a monotone cubic curve (no overshoot)
  const win = Math.max(1, Math.round(pts.length / 30));
  const sm = pts.map((p, i) => { const a = pts.slice(Math.max(0, i - win), i + win + 1); return [x(p[0]), y(a.reduce((n, q) => n + q[2], 0) / a.length)]; });
  const line = monoPath(sm);
  // color along the humidity: green up to the green range from the options, yellow up to the warning limit, red above it
  const gid = "cg" + Math.random().toString(36).slice(2, 8), off = (v) => Math.max(0, Math.min(1, (y(v) - pt) / (H - pt - pb)));
  const grad = `<defs><linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="0" y1="${pt}" x2="0" y2="${H - pb}">
    <stop offset="${off(c.max_hum + 3)}" style="stop-color:var(--bad)"/><stop offset="${off(c.max_hum)}" style="stop-color:var(--warn)"/>
    <stop offset="${off((ok + c.max_hum) / 2)}" style="stop-color:var(--warn)"/><stop offset="${off(ok)}" style="stop-color:var(--good)"/></linearGradient></defs>`;
  const grid = [lo, Math.round((lo + hi) / 2), hi].map((v) => `<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" class="cg"/><text x="${pl - 4}" y="${y(v) + 4}" class="ct" text-anchor="end">${v}</text>`).join("");
  const days = [], step = climDays <= 1 ? 6 * 3600 : 86400 * Math.ceil(climDays / 7);
  for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) {
    const d = new Date(t * 1000);   // timestamps are local time stored as if UTC
    const lab = climDays <= 1 ? `${String(d.getUTCHours()).padStart(2, "0")}:00` : `${d.getUTCDate()}.${d.getUTCMonth() + 1}.`;
    // #140: a label that does not fit between the axis numbers and the right edge is left out (it ran into the "25" of the axis)
    const xt = x(t), half = lab.length * 3.3;
    if (xt - half < pl - 2 || xt + half > W) continue;
    days.push(`<text x="${xt}" y="${H - 4}" class="ct" text-anchor="middle">${lab}</text>`);
  }
  return `<svg class="climsvg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(L("Humidity"))}">${grad}${grid}${days.join("")}
    <rect x="${pl}" width="${W - pl - pr}" y="${y(ok)}" height="${Math.max(0, H - pb - y(ok))}" class="cok"/>
    <line x1="${pl}" x2="${W - pr}" y1="${y(c.max_hum)}" y2="${y(c.max_hum)}" class="cmax"/>
    <path d="${line}" class="cline" style="stroke:url(#${gid})"/></svg>`;
}
function drawClimate() {
  const el = $("#climate"), d = climData;
  const room = d?.room || {}, hasRoom = Object.keys(room).length > 2;
  if (!d || (!d.cabinets.length && !hasRoom)) { el.hidden = true; return; }
  el.hidden = false; el.classList.toggle("open", climOpen);
  const W = Math.max(240, Math.round((el.clientWidth || 640) - 34));   // drawn at its real width so labels keep their size
  const rb = roomBad(room);
  const sum = [...d.cabinets.map((c) => c.now ? `${esc(c.name)} ${c.now.hum != null ? fmt1(c.now.hum) + " %" : fmtT1(c.now.temp)}` : ""),
    hasRoom && rb.length ? esc(roomText(room, rb)) : ""].filter(Boolean).map((x) => `<span class="nw">${x}</span>`).join(" · ");   // wraps between them
  // #175: the room: current values only (no chart)
  const roomRow = hasRoom ? `<div class="climcab climroom"><div class="climhead"><span class="cname">${L("Room")}</span><span class="climnow">${[
    room.co2 != null && `<b class="${room.co2 > room.co2_max ? "rbad" : "rok"}">${esc(roomText({ co2: room.co2 }, ["co2"]))}</b>`,
    room.pm25 != null && `<b class="${room.pm25 > room.pm25_max ? "rbad" : "rok"}">${esc(roomText({ pm25: room.pm25 }, ["pm25"]))}</b>`,
    // humidity and temperature stay together on one line, like for the storage areas below
    (room.hum != null || room.temp != null) && `<span class="climpair">${room.hum != null ? `<span>${fmt1(room.hum)} %</span>` : ""}${room.temp != null ? `<span>${fmtT1(room.temp)}</span>` : ""}</span>`,
    room.air && `<b class="${airCls(room.air)}">${esc(L("Air: {0}", airText(room.air)))}</b>`].filter(Boolean).join("")}</span></div></div>` : "";
  el.innerHTML = foldHead("climfold", L("Climate"), sum) + `<div class="foldbody">
    <div class="seg on-always climrange" ${d.cabinets.length ? "" : "hidden"}>${[[1, "24 h"], [7, L("7 days")], [30, L("30 days")]].map(([v, t]) => `<button data-cd="${v}" class="${v === climDays ? "on" : ""}">${t}</button>`).join("")}</div>
    ${roomRow}${d.cabinets.map((c) => { const h = c.now?.hum, cls = h == null ? "" : h > c.max_hum ? "rbad" : h > (c.ok_hum ?? c.max_hum - 10) ? "rwarn" : "rok";
      return `<div class="climcab"><div class="climhead" title="${esc(L("limit {0} %", c.max_hum))}"><span class="cname">${esc(c.name)}</span>` +
        `<span class="climnow">${h != null ? `<b class="${cls}">${fmt1(h)} %</b>` : ""}${c.now?.temp != null ? `<span>${fmtT1(c.now.temp)}</span>` : ""}${c.now ? "" : "–"}</span></div>${climSvg(c, W)}</div>`; }).join("")}</div>`;
  $("#climfold").onclick = () => { climOpen = !climOpen; setPref("climOpen", climOpen ? "1" : "0"); foldTo(el, climOpen); };
  el.querySelectorAll("[data-cd]").forEach((b) => (b.onclick = () => { climDays = +b.dataset.cd; setPref("climDays", String(climDays)); loadClimate(); }));
}
setInterval(() => { if (!document.hidden && view === "storage") loadClimate(); }, 600000);
let climT, climW = 0; addEventListener("resize", () => { clearTimeout(climT); climT = setTimeout(() => {
  const w = $("#climate").clientWidth; if (climData && w && Math.abs(w - climW) > 20) { climW = w; drawClimate(); } }, 200); });

// ------------------------------------------------------------ printer card (direct connection)
const PRINTER_SVG = `<svg class="printerpic" viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <rect x="8" y="6" width="48" height="52" rx="4"/><path d="M8 14h48"/><rect x="13" y="18" width="38" height="30" rx="2"/>
  <path d="M16 24h32"/><rect x="27" y="22" width="10" height="7" rx="1.2"/><path d="M32 29v3"/>
  <path d="M18 43h28"/><path d="M26 43v-4h12v4"/><circle cx="14" cy="53" r="1.4"/><path d="M20 53h12"/></svg>`;
let printerData = null, rackOpen = pref("rackOpen", "0") === "1", extOpen = pref("extOpen", "");
const LIGHT_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6"/><path d="M10 21h4"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1.1 2V16h5v-.2c.1-.8.5-1.5 1.1-2A6 6 0 0 0 12 3z"/></svg>`;
async function loadPrinter() {
  try { printerData = await api("api/printer"); } catch (e) { printerData = null; }
  drawPrinter(); wizSync(); drawLanPrinters();
  if (overview) { drawAms(); drawJob(); }   // external spools move between AMS card and printer card; the job card needs the print state
}
// AMS slots with the same filament that take over when this one runs out (filament backup)
const backupNames = (r, short) => (r.backup || []).map((x) => esc(short ? x.replace(/^AMS 1 · /, "") : x)).join(", ");
function pcheck(pid) {
  const j = (overview?.jobs || []).find((x) => x.printer === pid);
  if (!j || !j.rows?.length || !j.active) return "";
  const ST = enoughMarks();
  return `<ul class="pcheck">${j.rows.map((r) => {
    const sp = r.spool, bad = r.state === "tight" || r.state === "short";
    const spare = bad ? (r.spare ? ` · ${L("Spare:")} <b>${esc(r.spare.slot_id ?? "–")}</b>` : sp ? " · " + L("no spare spool") : "") : "";
    const backup = r.backup?.length ? " · " + L("then {0}", backupNames(r, true)) : "";
    return `<li class="job-${r.state}" ${r.spare ? `data-spool="${r.spare.id}"` : ""}><span class="jobst">${ST[r.state][0]}</span>
      ${sp ? sw(sp) : ""}<span class="grow">${esc(r.slot.replace("AMS 1 · ", ""))} · ${ST[r.state][1]} <span class="sub">(${fmtW(r.need_g)}${r.have_g != null ? " " + L("of approx. {0} g", r.have_g) : ""})</span>${backup}${spare}</span></li>`;
  }).join("")}</ul>`;
}
function fmtMin(m) { return m == null ? "" : m >= 60 ? `${Math.floor(m / 60)} h ${Math.round(m % 60)} min` : `${Math.round(m)} min`; }
// camera image: its own element so the 10-second redraw does not interrupt the stream
// shown whenever the printer card is unfolded, unless closed with its × (remembered on this device until opened again)
const camOff = () => pref("camOff", "") === "1";
const cam = { want: false, t: null, since: 0, open: !camOff(), pid: "", big: false, box: null, dlg: false };
function syncCam() {
  const box = $("#pcam"); if (!box) return;
  const img = box.querySelector("img");
  const p = shownPrinter();
  const avail = (SET().camera || "off") !== "off" && !!p?.connected && !$("#printer").hidden && $("#printer").getClientRects().length > 0;   // not in a hidden view
  const want = avail && cam.open && !document.hidden && !cam.dlg;   // the control window shows its own picture meanwhile
  const tg = $("#pcamtoggle");
  if (tg) { tg.hidden = !avail; tg.classList.toggle("open", cam.open); tg.title = L(cam.open ? "Hide camera" : "Show camera"); tg.setAttribute("aria-expanded", cam.open); }
  box.hidden = !want;
  if (!want && cam.big) camBig(false);
  if (want && (!cam.want || cam.pid !== p.id || Date.now() - cam.since > 540000)) {   // reconnect after 9 minutes (the server ends the stream after 10)
    box.classList.remove("live"); cam.since = Date.now(); cam.pid = p.id;
    camPlay(img, camSrc(p.id));
    // DRU-4: a stream that ends without any picture gives no error event in every browser: check after 25 s
    clearTimeout(cam.wd); cam.wd = setTimeout(() => { if (cam.want && !box.classList.contains("live")) img.onerror(); }, 25000);
  } else if (!want && cam.want) {
    camPlay(img, "data:,"); box.classList.remove("live");
  }
  cam.want = want;
}
// Home Assistant's sidebar (ingress) cuts "; boundary=frame" off the stream's content type, and no browser shows such a
// stream in an <img>. There the page reads the stream itself (raw: Safari doesn't give scripts a multipart answer);
// each part says how long its picture is.
const INGRESS = location.pathname.startsWith("/api/hassio_ingress/");
let camAbort = null;
function camPlay(img, src) {
  camAbort?.abort(); camAbort = null;
  if (!INGRESS || src.startsWith("data:")) { img.src = src; return; }
  const ac = camAbort = new AbortController();
  camRead(img, src, ac.signal).catch(() => {}).then(() => { if (camAbort === ac) { camAbort = null; img.onerror(); } });   // ended or failed: reconnects like a broken <img>
}
async function camRead(img, src, signal) {
  const res = await fetch(src + "&raw=1", { signal }); if (!res.ok || !res.body) return;
  const rd = res.body.getReader(), dec = new TextDecoder("latin1");
  let buf = new Uint8Array(0), next = null, busy = false;
  const show = () => {   // one picture at a time; what arrives meanwhile is skipped except for the newest
    if (busy || !next || signal.aborted) return;
    const url = URL.createObjectURL(next), done = () => { URL.revokeObjectURL(url); busy = false; show(); };
    busy = true; next = null;
    img.addEventListener("load", done, { once: true }); img.src = url;
  };
  for (;;) {
    const { done, value } = await rd.read(); if (done) return;
    const all = new Uint8Array(buf.length + value.length); all.set(buf); all.set(value, buf.length); buf = all;
    for (;;) {
      const head = dec.decode(buf.subarray(0, 300)), end = head.indexOf("\r\n\r\n"), n = +(head.match(/Content-Length: (\d+)/i)?.[1] || 0);
      if (end < 0 && buf.length > 300 || end >= 0 && !n) return;   // not our stream
      if (end < 0 || buf.length < end + 4 + n) break;
      next = new Blob([buf.slice(end + 4, end + 4 + n)], { type: "image/jpeg" });
      buf = buf.slice(end + 4 + n + 2); show();
    }
  }
}
// the large window asks for the printer's full resolution, the small preview for 640 px
const camSrc = (pid) => `api/camera/stream?printer=${encodeURIComponent(pid)}${cam.big ? "&hd=1" : ""}&t=${Date.now()}`;
function camHd() {
  const img = $("#pcam img");
  if (img && cam.want) { cam.since = Date.now(); camPlay(img, camSrc(cam.pid)); }
}
function camToggle() {
  const b = document.createElement("button"); b.id = "pcamtoggle"; b.className = "pcamtoggle fold"; b.hidden = true;
  b.innerHTML = `<span class="camlab"><svg class="camico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="6" width="13" height="12" rx="2.5"/><path d="m15.5 10.5 5-3.2v9.4l-5-3.2"/><circle cx="6.5" cy="10" r="1.1" fill="currentColor" stroke="none"/></svg>${L("Camera")}</span> <span class="chev">›</span><span class="camx" aria-hidden="true">×</span>`;
  b.onclick = () => {
    const slot = b.closest(".pcamslot"), box = $("#pcam");
    slot?._foldEnd?.();   // a glide still running ends first (a tap while it shrinks opens it again)
    setPref("camOff", cam.open ? "1" : "");   // × closes it for good, › brings it back
    if (!slot || !box || box.parentElement !== slot) { cam.open = !cam.open; return syncCam(); }
    const h0 = slot.getBoundingClientRect().height;
    if (cam.open && !box.hidden) {   // shrinks with the picture still in it, then the stream stops
      box.hidden = true; const h1 = slot.getBoundingClientRect().height; box.hidden = false;
      b.classList.remove("open");
      return slideHeight(slot, h0, h1, () => { cam.open = false; syncCam(); }, [box]);
    }
    cam.open = true; syncCam();
    slideHeight(slot, h0, slot.getBoundingClientRect().height); fadeInParts([box]);
  };
  return b;
}
function camBox() {
  const box = document.createElement("div"); box.id = "pcam"; box.className = "pcam"; box.hidden = true;
  box.innerHTML = `<img alt=""><span class="sub">${L("Camera connecting …")}</span>`;
  const img = box.querySelector("img");
  img.onload = () => { box.classList.add("live"); const lab = box.querySelector("span.sub"); if (lab) lab.textContent = L("Camera connecting …"); };
  img.onerror = () => { if (!cam.want) return; box.classList.remove("live"); clearTimeout(cam.t);
    // DRU-4: the stream ended without a picture: say why (the server knows), then try again
    const lab = box.querySelector("span.sub");
    api(`api/camera?printer=${encodeURIComponent(cam.pid)}`).then((c) => {
      const why = c.status === "error" ? c.detail : c.status !== "on" && c.last_error;
      if (lab && cam.want && why) lab.textContent = L("Camera not reachable: {0}", tr(why));
    }).catch(() => {});
    cam.t = setTimeout(() => { cam.want = false; syncCam(); }, 5000); };
  box.onclick = () => camBig(true);
  cam.box = box;   // the one camera node: found again after the large window (which held it) is removed
  return box;
}
// tap on the camera: the same picture in a large dialog with an X (the stream keeps running, the node just moves)
function camBig(on) {
  const box = $("#pcam"), cur = $("#camdlg");
  if (!on) {
    if (!cur) return;
    cam.big = false; cur.classList.remove("in"); camHd();
    setTimeout(() => { cur.remove(); if (printerData) drawPrinter(); }, 180);
    return;
  }
  if (cur || !box || !box.classList.contains("live")) return;
  cam.big = true; camHd();
  const p = shownPrinter();
  const wrap = document.createElement("div"); wrap.className = "dlgwrap camwrap"; wrap.id = "camdlg";
  wrap.innerHTML = `<div class="dlg camdlg" role="dialog" aria-modal="true"><div class="camhead"><h3>${esc(L("Camera"))}${p ? ` <span class="sub">${esc(p.printer_name || ("Bambu Lab " + (p.model || "")))}</span>` : ""}</h3>
    <button class="camx" aria-label="${esc(L("Close"))}" title="${esc(L("Close"))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div><div class="camhold"></div></div>`;
  wrap.querySelector(".camhold").append(box);
  wrap.onclick = (e) => { if (e.target === wrap || e.target.closest(".camx")) camBig(false); };
  document.body.append(wrap);
  requestAnimationFrame(() => wrap.classList.add("in"));
  wrap.querySelector(".camx").focus();
}
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && cam.big) camBig(false); });
document.addEventListener("visibilitychange", () => syncCam());
setInterval(syncCam, 30000);
// Several printers: one tile per printer, printing ones first; the opened one shows the full card.
let pOpen = pref("pOpen", "");
// a single printer: collapsible too; open by default on large screens (iPad, Mac), closed on phones
const SMALL_SCREEN = matchMedia("(max-width: 700px), (max-height: 500px)").matches;
let pSingleOpen = pref("pSingleOpen", SMALL_SCREEN ? "0" : "1") === "1";
const PACTIVE = ["running", "prepare", "pause", "slicing"];
function printersShown() {
  const all = printerData?.printers || [];
  const list = all.length > 1 ? all : all.filter((p) => p.connected);
  const rank = (p) => (p.connected ? 0 : 2) + (PACTIVE.includes(p.state) ? 0 : 1);
  return [...list].sort((a, b) => rank(a) - rank(b));
}
function shownPrinter() {
  const list = printersShown().filter((p) => p.connected);
  if (view === "printerview") return list.find((p) => p.id === pOpen) || list[0] || null;   // its own page: always unfolded
  return list.length === 1 ? (pSingleOpen ? list[0] : null) : list.find((p) => p.id === pOpen) || null;
}
// #110: the worst printer message decides the colour; quiet codes (no text, only a note) don't count
const loudMsgs = (p) => (p.messages || []).filter((m) => !m.quiet);
const msgCls = (p) => { const ls = loudMsgs(p).map((m) => m.level); return ls.includes("bad") ? "bad" : ls.includes("warn") ? "warn" : ls.length ? "info" : ""; };
// a finished or failed print that is hidden (its × or after "Show finished prints") no longer colours the card
function pcls(p) { return (p.state === "failed" && !p.job_done_old) || msgCls(p) === "bad" ? "bad" : p.state === "pause" || msgCls(p) === "warn" ? "warn" : p.state === "running" ? "ok" : ""; }
function pfull(p) {
  const active = PACTIVE.includes(p.state);
  const areas = { "Motion system": L("Motion system"), "Mainboard / network": L("Mainboard / network"), AMS: "AMS", Toolhead: L("Toolhead"),
    Camera: L("Camera"), "AMS lite": "AMS lite", "AMS HT": "AMS HT", "Hotend rack": L("Hotend rack"), "Air filter": L("Air filter") };
  const area = (m) => m.area ? ` (${esc(areas[m.area] || m.area)})` : "";
  const msgs = (p.messages || []).length ? `<ul class="pmsgs">${p.messages.map((m) => m.quiet
    ? `<li class="quiet"><span class="grow sub">${L("Note without description")}${area(m)} · ${esc(m.code)}</span></li>`
    : `<li class="${esc(m.level)}"><i class="nico ${esc(m.level)}">${NICON[m.level] || "!"}</i>
      <span class="grow">${m.text ? esc(m.text) : L("Bambu Lab has no description for this code. Check the printer or the wiki.") + area(m)}<span class="sub">${esc(m.code)} · <a href="${esc(m.url)}" target="_blank" rel="noopener">${L("Look it up in the Bambu wiki")}</a></span></span></li>`).join("")}</ul>` : "";
  // which hotend sits on the nozzle: "from Rack 5"; its rack slot: "empty · on Nozzle R"
  const noz = (n) => n.empty ? `<li class="empty"><span class="rpos">${esc(tr(n.where))}</span><span class="sub">${L("empty")}${n.on ? " · " + esc(L("on {0}", tr(n.on))) : ""}</span></li>`
    : `<li><span class="rpos">${esc(tr(n.where))}${n.from ? `<span class="sub">${esc(L("from {0}", n.from))}</span>` : ""}</span><b>${n.diameter != null ? n.diameter.toFixed(1) : "?"} mm</b>
      <span class="sub">${esc([n.flow, n.material].filter(Boolean).map((x) => tr(x)).join(" · "))}</span>
      <span class="rfil">${n.color ? sw(n.color) : ""}<span class="sub">${esc(n.filament || "–")}</span></span>
      <span class="rh">${n.hours != null ? n.hours + " h" : "–"}</span></li>`;
  const rack = (p.rack || []).length ? `<details class="rack" ${rackOpen ? "open" : ""}><summary>${L("Hotend-Rack")} <span class="sub">${L("{0} of {1} used", p.rack.filter((n) => !n.empty).length, p.rack.length)}</span></summary>
      <ul>${p.rack.map(noz).join("")}</ul></details>` : "";
  const showJob = active || ((p.state === "finish" || p.state === "failed") && !p.job_done_old);
  // the job's name, the same tiles as the folded card, temperatures as small tiles, folds as lists
  const meta = active ? [p.layers ? L("Layer {0}/{1}", Math.round(p.layer || 0), Math.round(p.layers)) : "", tr(p.speed)].filter(Boolean).join(" · ")
    : L(p.state === "finish" ? "Print finished" : "Print cancelled");
  const tv = (t) => `${Math.round(tconv(t.cur))}°${t.tar ? `<small>/${Math.round(tconv(t.tar))}°</small>` : ""}`;
  // a nozzle's tile: its diameter and kind below the temperature, the filament and running time on hover or tap
  const nozOf = (t) => (p.mounted || []).find((n) => n.where === t.label);
  // short, and broken only between the parts: "0.4 mm · hardened"
  const nozFoot = (n) => n ? [n.diameter != null ? `${n.diameter.toFixed(1)} mm` : "", { "hardened steel": L("hardened"), "stainless steel": L("stainless") }[n.material] ?? tr(n.material || ""),
    n.flow === "High Flow" ? n.flow : ""].filter(Boolean).map((x) => `<span class="nw">${esc(x)}</span>`).join(" · ") : "";
  const nozTip = (n) => n ? [n.filament || "", n.hours != null ? L("{0} h running time", n.hours) : ""].filter(Boolean).join(" · ") : "";
  const tiles = [...(p.temps || []).filter((t) => t.cur != null).map((t) => detTile(esc(tr(t.label)), tv(t), { foot: nozFoot(nozOf(t)), tip: nozTip(nozOf(t)) })), p.air ? detTile(L("Air"), esc(tr(p.air))) : "", addonTile(p)].filter(Boolean);
  return `${showJob ? `<div class="pjob pjobnew"><div class="pjobhead"><b class="grow jobname" role="button" tabindex="0" data-file="${esc(p.file || "")}" data-project="${esc(p.project || "")}" title="${esc(L("Tap to rename"))}">${esc(p.name || L("Print job"))}${p.project ? ` <span class="pprojtag">${esc(p.project)}</span>` : ""}</b>${meta ? `<span class="sub">${esc(meta)}</span>` : ""}${active ? "" : `<button type="button" class="pjobhide" data-jobhide="${esc(p.id)}" aria-label="${esc(L("Hide until the next print"))}" title="${esc(L("Hide until the next print"))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg></button>`}</div>
    ${active ? jobTiles(p) : ""}</div>` : ""}
    ${msgs}${pcheck(p.id)}${tiles.length ? `<div class="dtiles ptiles">${tiles.join("")}</div>` : ""}${active ? pprint(p) : ""}${lanCtl(p.id) && p.ctl ? `<button type="button" class="pctlmore" data-pctlmore="${esc(p.id)}">${CTL_ICO}<span>${esc(L("Control"))}</span><span class="chev">›</span></button>` : ""}${rack.replace('<details class="rack"', '<details class="rack dfold"')}${pext(p)}${pams(p, true)}`;
}
// add-ons as small icons in a tile: an AMS on its own power supply, the Filament Track Switch; a short note on hover or tap
const ADDON_ICO = {
  power: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>',
  switch: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m18 14 4 4-4 4M18 2l4 4-4 4M2 18h2c1.5 0 2.7-.7 3.5-1.9l6-8.2C14.3 6.7 15.5 6 17 6h5M2 6h2c1.5 0 2.7.7 3.5 1.9M22 18h-5c-1.5 0-2.7-.7-3.5-1.9l-.5-.7"/></svg>',
};
function addonTile(p) {
  const pw = [...new Set((overview?.ams || []).filter((t) => t.printer === p.id && t.own_power).map(unitOf))].map((u) => tr(u)).join(", ");
  const side = { right: L("right"), left: L("left") };
  const ico = (k, tip) => `<span class="addon ${k}" tabindex="0" role="img" aria-label="${esc(tip)}" data-tip="${esc(tip)}">${ADDON_ICO[k]}</span>`;
  const icons = [pw ? ico("power", L("{0}: own power supply", pw)) : "",
    p.switch ? ico("switch", ["Track Switch", ...p.switch.lanes.map((l, i) => `${i + 1}: ${l.slot ? tr(l.slot) + (l.nozzle ? " → " + side[l.nozzle] : "") : L("empty")}`)].join(" · ")) : ""].filter(Boolean);
  return icons.length ? detTile(L("Add-ons"), `<span class="addons">${icons.join("")}</span>`, { cls: "addontile" }) : "";
}
// advanced control window (LAN-only mode with developer mode): moves by 10 and 1 mm and Home, as in Bambu Studio;
// "Z" is the bed, an A1 moves its gantry instead. Moving needs homed axes first.
const MOVE_ICO = { up: "M6 15l6-6 6 6", up2: "M6 13l6-6 6 6M6 19l6-6 6 6", dn: "M6 9l6 6 6-6", dn2: "M6 5l6 6 6-6M6 11l6 6 6-6" };
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-pmove], [data-phome]"); if (!b || b.disabled) return;
  e.stopPropagation();
  b.disabled = true;
  try {
    if (b.dataset.phome) { await api("api/printer/home", { method: "POST", body: { printer: b.dataset.phome } }); toast(L("The printer homes its axes.")); }
    else await api("api/printer/move", { method: "POST", body: { printer: b.dataset.printer, axis: b.dataset.axis || "Z", step: Number(b.dataset.pmove) } });
  } catch (err) { toast(tr(err.message)); await loadPrinter(); }
  b.disabled = false;
}, true);
function pext(p) {
  const ext = (overview?.ams || []).filter((t) => isExt(t) && t.printer === p.id && extShown(t));
  // #119: folds like the hotend rack; most with an AMS never use the external holder (open by default only when a spool is assigned)
  const used = ext.filter((t) => t.spool).length, open = extOpen === "" ? used > 0 : extOpen === "1";
  return ext.length ? `<div class="ams open pext pextnew"><details class="pextd dfold" data-o="${open ? 1 : 0}" ${open ? "open" : ""}><summary>${L("External spools")} <span class="sub">${L("{0} of {1} used", used, ext.length)}</span></summary><ul>${ext.map(amsItem).join("")}</ul></details></div>` : "";
}
// the new design: progress and finishing time as two tiles (folded card and open card alike)
function jobTiles(p) {
  const pct = p.progress != null ? Math.max(0, Math.min(100, Math.round(p.progress))) : null, m = p.remaining_min;
  let end = "–", foot = "";
  if (m != null) {
    const d = new Date(Date.now() + m * 60000), tom = new Date(); tom.setDate(tom.getDate() + 1);
    end = fmtTime(d);
    const day = d.toDateString() === new Date().toDateString() ? "" : d.toDateString() === tom.toDateString() ? L("tomorrow") : fmtDay(d);
    foot = [day, L("{0} left", fmtMin(m))].filter(Boolean).map(esc).join(" · ");
  }
  return detTiles(detTile(L("Progress"), pct != null ? `${pct} %` : "–", { foot: pct != null ? `<span class="dbar"><i style="width:${pct}%"></i></span>` : "" }),
    detTile(L("Ends"), end, { foot }));
}
function pmini(p) {
  if (!p.connected) return `<div class="sub">${esc(tr(p.status === "off" ? (p.detail || "off") : p.status === "error" ? "Error" : "not connected"))}</div>`;
  if (!PACTIVE.includes(p.state)) return "";
  const j = (overview?.jobs || []).find((x) => x.printer === p.id && x.active);
  const bad = j ? j.rows.filter((r) => r.state === "tight" || r.state === "short").length : 0;
  return `<div class="pmini pminitiles">${jobTiles(p)}${bad ? `<p class="sub pminiwarn">⚠︎ ${L("Filament running low")}</p>` : ""}</div>`;
}
// #169: the printer's own picture (Options › Printer) or the drawn standard printer
const printerPic = (p) => p?.image ? `<img class="printerpic own" src="api/printer/${encodeURIComponent(p.id)}/image?v=${p.image}" alt="" aria-hidden="true">` : PRINTER_SVG;
// scale a chosen picture down to card size in the browser: at most PIMG_MAX px on the long side, WebP where the browser can write it
const PIMG_MAX = 160;
async function shrinkPicture(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
    const f = Math.min(1, PIMG_MAX / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.naturalWidth * f)); c.height = Math.max(1, Math.round(img.naturalHeight * f));
    const g = c.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((ok) => c.toBlob(ok, "image/webp", 0.86));
    return blob && blob.type === "image/webp" ? blob : await new Promise((ok) => c.toBlob(ok, "image/png"));
  } finally { URL.revokeObjectURL(url); }
}
async function pickPrinterPic(p) {
  const inp = document.createElement("input"); inp.type = "file"; inp.accept = "image/*";
  inp.onchange = async () => {
    const f = inp.files?.[0]; if (!f) return;
    let blob;
    try { blob = await shrinkPicture(f); } catch (e) { return toast(L("Please choose a picture (PNG, JPEG or WebP)")); }
    const r = await fetch(`api/printer/${encodeURIComponent(p.id)}/image`, { method: "PUT", body: blob, headers: { "Content-Type": blob.type } });
    if (!r.ok) { let m = ""; try { const d = await r.json(); m = d.error || d.detail; } catch (e) {} return toast(tr(m) || L("Could not save")); }
    await loadBambuCfg(); loadPrinter(); toast(L("Picture saved"));
  };
  inp.click();
}
function drawPrinter() {
  const el = $("#printer"), list = printersShown(), multi = (printerData?.printers || []).length > 1;
  el.hidden = !list.length;
  const nb = document.querySelector('#nav [data-view="printerview"]'); if (nb) { nb.hidden = el.hidden; syncTabbar(); }
  // keep the camera nodes alive across redraws (moving them does not interrupt the stream)
  const tg = $("#pcamtoggle") || camToggle(), big = cam.big && $("#camdlg");
  const box = big ? document.createElement("div") : $("#pcam") || cam.box || camBox();   // the large camera dialog keeps the real one
  tg.remove(); box.remove();
  if (el.hidden) { el.innerHTML = ""; el.append(tg); if (!big) el.append(box); else camBig(false); return syncCam(); }
  const open = shownPrinter();
  el.classList.toggle("multi", multi);
  el.innerHTML = list.map((p) => {
    const isOpen = open && p.id === open.id;
    const title = multi ? esc(p.printer_name) + (p.model && p.model !== p.printer_name ? ` <span class="sub">${esc(p.model)}</span>` : "") : `Bambu Lab ${esc(p.model || L("Printer"))}`;
    const doneOld = p.job_done_old && (p.state === "finish" || p.state === "failed");   // hidden: the printer is just ready
    const pill = p.connected ? `<span class="pill ${pcls(p)}">${esc(doneOld ? L("Ready") : tr(p.state_text))}</span>${loudMsgs(p).length ? ` <span class="pill ${msgCls(p)}">${Lp(loudMsgs(p).length, "{0} message", "{0} messages")}</span>` : ""}` : "";
    const light = p.connected && p.light && (isOpen || !multi) && !PACTIVE.includes(p.state) ?   // hidden while printing: no accidental switch-off mid-print
       `<button class="plight ${p.light === "on" ? "on" : ""}" data-light="${esc(p.id)}" title="${esc(L(p.light === "on" ? "Turn light off" : "Turn light on"))}" aria-pressed="${p.light === "on"}">${LIGHT_SVG}<span class="vh">${L("Lamp")}</span></button>` : "";
    return `<div class="pcard ${isOpen ? "open" : ""} ${p.connected ? "" : "off"}" data-pid="${esc(p.id)}">
      <div class="phead ${p.connected ? "fold" : ""}">${printerPic(p)}<div class="grow"><b>${title}</b><div>${pill}</div></div>${light}${p.connected ? `<span class="chev">›</span>` : ""}</div>
      ${isOpen ? `<div class="pcamslot"></div><div class="pinfo">${pfull(p)}</div>` : pmini(p) + pams(p, false)}</div>`;
  }).join("");
  const slot = el.querySelector(".pcard.open .pcamslot");
  if (!big) { if (slot) slot.append(tg, box); else el.append(tg, box); } else if (slot) slot.append(tg); else el.append(tg);
  el.querySelectorAll(".phead.fold").forEach((h) => (h.onclick = (e) => {
    if (e.target.closest("[data-light]")) return;
    const id = h.parentElement.dataset.pid, opening = !h.parentElement.classList.contains("open");
    if (multi) { pOpen = pOpen === id ? "" : id; setPref("pOpen", pOpen); }
    else { pSingleOpen = !pSingleOpen; setPref("pSingleOpen", pSingleOpen ? "1" : "0"); }
    if (opening) cam.open = !camOff();   // an unfolded card shows the camera, unless it was closed with its ×
    // the cards take their new height, the unfolded one fades its content in
    const before = new Map([...el.querySelectorAll(".pcard")].map((c) => [c.dataset.pid, c.getBoundingClientRect().height]));
    // the light button goes with the open card: it fades out on the card that folds and in on the one that opens
    const lamps = new Map([...el.querySelectorAll(".pcard")].map((c) => {
      const lb = c.querySelector(":scope > .phead > .plight"), hr = c.querySelector(":scope > .phead").getBoundingClientRect(), r = lb?.getBoundingClientRect();
      return [c.dataset.pid, lb && { node: lb, left: r.left - hr.left, top: r.top - hr.top }];
    }));
    drawPrinter();
    el.querySelectorAll(".pcard").forEach((c) => {
      const h0 = before.get(c.dataset.pid); if (h0 == null) return;
      slideHeight(c, h0, c.getBoundingClientRect().height);
      if (opening && c.dataset.pid === id) fadeInParts([...c.querySelectorAll(":scope > .pcamslot, :scope > .pinfo")]);
      if (CALM.matches) return;
      const was = lamps.get(c.dataset.pid), now = c.querySelector(":scope > .phead > .plight"), head = c.querySelector(":scope > .phead");
      const pop = [{ opacity: 0, transform: "scale(.6)" }, { opacity: 1, transform: "none" }];
      if (now && !was) now.animate(pop, { duration: 260, delay: 60, easing: "cubic-bezier(.2,.8,.3,1)", fill: "backwards" });
      else if (was && !now && head) {      // gone already: a copy at its old place fades out
        const ghost = was.node; ghost.disabled = true; ghost.removeAttribute("data-light"); ghost.setAttribute("aria-hidden", "true");
        Object.assign(ghost.style, { position: "absolute", left: was.left + "px", top: was.top + "px", margin: 0, pointerEvents: "none" });
        head.append(ghost);
        ghost.animate(pop.slice().reverse(), { duration: 200, easing: "ease-in", fill: "forwards" }).onfinish = () => ghost.remove();
      }
    });
  }));
  // the tiles of a folded card open it, like its head
  el.querySelectorAll(".pminitiles").forEach((t) => (t.onclick = () => t.closest(".pcard")?.querySelector(".phead.fold")?.click()));
  el.querySelectorAll("[data-light]").forEach((lb) => (lb.onclick = async (e) => {
    e.stopPropagation();
    const p = list.find((x) => x.id === lb.dataset.light), on = p.light !== "on"; lb.disabled = true;
    try { await api("api/printer/light", { method: "POST", body: { on, printer: p.id } }); p.light = on ? "on" : "off"; drawPrinter(); setTimeout(loadPrinter, 2500); }
    catch (err) { toast(err.message); lb.disabled = false; }
  }));
  el.querySelectorAll(".pcheck li[data-spool]").forEach((li) => (li.onclick = async () => showSpool(await api(`api/spools/${li.dataset.spool}`))));
  // the × on a finished or failed print: hidden until the next print starts (the server remembers it)
  el.querySelectorAll("[data-jobhide]").forEach((b) => (b.onclick = async (e) => {
    e.stopPropagation(); b.disabled = true;
    try { await api(`api/printer/${encodeURIComponent(b.dataset.jobhide)}/job_done/hide`, { method: "POST" }); await loadPrinter(); }
    catch (err) { toast(tr(err.message)); b.disabled = false; }
  }));
  const d = el.querySelector("details.rack");
  if (d) d.ontoggle = () => { rackOpen = d.open; setPref("rackOpen", rackOpen ? "1" : "0"); };
  el.querySelectorAll("details.pextd").forEach((x) => (x.ontoggle = () => { if (x.open !== (x.dataset.o === "1")) { x.dataset.o = x.open ? 1 : 0; extOpen = x.open ? "1" : "0"; setPref("extOpen", extOpen); } }));
  fitJobNames();
  syncCam();
}
setInterval(() => { if (!document.hidden && (view === "storage" || view === "printerview")) loadPrinter(); }, 10000);
// phones: the printer card has its own page in the menu instead of sitting in the storage view
// there everything is unfolded (card, camera, AMS); the camera stops again when the page is left
function placePrinter() {
  const el = $("#printer"), ams = $("#ams"), page = $("#printerview");
  if (view === "printerview") {
    if (el.parentElement !== page) { page.append(el, ams); cam.open = !camOff(); }
  } else if (el.parentElement === page) $("#panel").after(el, ams);   // the camera stops by itself while its card is out of sight
  if (printerData) drawPrinter();
  if (overview) drawAms();
}
// wide (turned, unfolded) the printer sits in the storage view; narrow again, its own page comes back if nothing else was opened meanwhile
let printerBack = null;
NARROW_STORAGE.addEventListener?.("change", (e) => {
  if (!e.matches && view === "printerview") { printerBack = scrollY; showView("storage"); }
  else if (e.matches && printerBack != null && view === "storage") { const y = printerBack; printerBack = null; showView("printerview"); requestAnimationFrame(() => window.scrollTo(0, y)); }
  else printerBack = null;
  placeClimate();
});
// phones: the climate card sits below the cabinets instead of above them
function placeClimate() {
  const c = $("#climate");
  if (NARROW_STORAGE.matches) { if (c.parentElement !== $("#storage")) $("#logwrap").before(c); }
  else if (c.parentElement !== $(".side")) $(".side").append(c);
}
placeClimate();
loadPrinter();

// ------------------------------------------------------------ options: categories, search, collapsible sections
// Simple 24px stroke icons (drawn for PixxelSpool), used in the options navigation and section titles.
const ICONS = {
  phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M10.5 18.5h3"/>',
  box: '<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/>',
  printer: '<rect x="3.5" y="3" width="17" height="18" rx="2.5"/><rect x="6.5" y="6" width="11" height="10" rx="1"/><path d="M10.5 6v2.2l1.5 1.3 1.5-1.3V6"/><path d="M8.5 14h7"/><path d="M7.5 18.5h3"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  server: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/>',
  plus: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
  tag: '<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z"/><circle cx="8" cy="8" r="1.5"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  check: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 13l2 2 4-4"/>',
  spool: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/>',
  nfc: '<path d="M6 8a6 6 0 0 0 0 8M9.5 10a2.5 2.5 0 0 0 0 4M18 8a6 6 0 0 1 0 8M14.5 10a2.5 2.5 0 0 1 0 4"/>',
  home: '<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 21h4"/>',
  layout: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M12 9v12"/>',
  alert: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  drop: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  save: '<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v5h7V3M8 21v-7h8v7"/>',
  cloud: '<path d="M7 18a5 5 0 1 1 1-9.9A6 6 0 0 1 19 10a4 4 0 0 1-1 8z"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14-5L4 8M4 4v4h4M4 13a8 8 0 0 0 14 5l2-2M20 20v-4h-4"/>',
  file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>',
  power: '<path d="M12 3v9"/><path d="M6.5 7a8 8 0 1 0 11 0"/>',
  scale: '<path d="M12 4v16M5 20h14M4 8h16"/><path d="m4 8-2 6a3 3 0 0 0 4 0zM20 8l-2 6a3 3 0 0 0 4 0z"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14"/>',
  code: '<path d="m8 8-4 4 4 4M16 8l4 4-4 4M14 5l-4 14"/>',
  wrench: '<path d="M14.6 6.6a1 1 0 0 0 0 1.4l1.4 1.4a1 1 0 0 0 1.4 0l3.4-3.4a5.6 5.6 0 0 1-7.4 7.4l-6.5 6.5a2 2 0 0 1-2.8-2.8l6.5-6.5a5.6 5.6 0 0 1 7.4-7.4z"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
  bug: '<rect x="7" y="7" width="10" height="13" rx="5"/><path d="M12 7V4M9 4l1 3M15 4l-1 3M3 12h4M17 12h4M4 18l3-2M20 18l-3-2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  cash: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M6 12h.01M18 12h.01"/>',
  truck: '<path d="M2 6h12v10H2z"/><path d="M14 9h4l3 3.5V16h-7"/><circle cx="6" cy="17.5" r="2"/><circle cx="17" cy="17.5" r="2"/>',
  scan: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M7 12h10"/>',
  shelf: '<path d="M4 3v18M20 3v18M4 11h16M4 20h16"/><circle cx="9" cy="8" r="2.2"/><circle cx="15" cy="8" r="2.2"/><circle cx="12" cy="17" r="2.2"/>',
  contrast: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" stroke="none"/>',
  heat: '<path d="M7 20c-2-3 2-5 0-8s2-5 0-8M12 20c-2-3 2-5 0-8s2-5 0-8M17 20c-2-3 2-5 0-8s2-5 0-8"/>',
  nas: '<rect x="4" y="3" width="16" height="12" rx="2"/><path d="M8 7h8M8 11h3M12 15v3M5 21h14M12 18v3"/>',
  terminal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3M12 15h5"/>',
  download: '<path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/>',
  lock: '<rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5M12 14.5v2.5"/>',
  heart: '<path d="M12 20s-7.5-4.6-9.2-9.4A4.9 4.9 0 0 1 12 6.3a4.9 4.9 0 0 1 9.2 4.3C19.5 15.4 12 20 12 20z"/>',
  cup: '<path d="M4 9h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M17 10.5h1.5a2.5 2.5 0 0 1 0 5H17M8 3.5v2.5M12 3.5v2.5"/>',
  store: '<path d="M3 10 12 4l9 6"/><path d="M5 9.5V20h14V9.5"/><path d="M9 20v-5h6v5"/>',
};
const icon = (k) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[k] || ICONS.info}</svg>`;
const TOOL_ICONS = {
  manualtool: "plus", spoolmantool: "download", brandtool: "tag", pricetool: "cash", ordertool: "truck", bulktool: "cash", mintool: "alert", batchtool: "scan", audittool: "check", spoolstool: "spool",
  bambutool: "printer", readertool: "nfc", hatool: "home", remotetool: "globe", pushtool: "bell",
  layouttool: "grid", warntool: "alert", viewtool: "contrast", todaytool: "eye", scantool: "scan", langtool: "globe", helptool: "info",
  backuptool: "save", offsitetool: "nas", authtool: "lock", updatetool: "download", logtool: "terminal", systool: "power", resettool: "trash",
  abouttool: "info", legaltool: "scale", usedtool: "trash",
};
$("#donatebtn")?.addEventListener("click", () => showDonate(false));
document.querySelectorAll("#tools [data-ico]").forEach((el) => { if (el.classList.contains("ico")) el.innerHTML = icon(el.dataset.ico); });
document.querySelectorAll("#tools .optcat > .tool").forEach((tool) => {
  const h = tool.querySelector(":scope > h3");
  if (!h || tool.parentElement.querySelectorAll(":scope > .tool").length === 1) return;   // alone in its category: always open
  if (tool.classList.contains("nofold")) {   // always open, but with the same icon in the title
    h.classList.add("otitlerow");
    const t = document.createElement("span"); t.className = "otitle";
    while (h.firstChild) t.append(h.firstChild);
    h.append(t); h.insertAdjacentHTML("afterbegin", `<span class="oico">${icon(TOOL_ICONS[tool.id])}</span>`);
    if (h.dataset.t) { t.dataset.t = h.dataset.t; delete h.dataset.t; }
    return;
  }
  const body = document.createElement("div"); body.className = "foldbody";
  while (h.nextSibling) body.append(h.nextSibling);
  tool.append(body);
  tool.classList.add("foldbox", "optfold");
  h.classList.add("fold");
  const title = document.createElement("span"); title.className = "otitle";
  while (h.firstChild) title.append(h.firstChild);
  h.insertAdjacentHTML("afterbegin", `<span class="oico">${icon(TOOL_ICONS[tool.id])}</span>`);
  h.append(title);
  h.insertAdjacentHTML("beforeend", `<span class="sub foldsum"></span><span class="chev">›</span>`);
  // a "?" of the section sits in its header next to the chevron: there it stays put while the content folds
  const help = body.querySelector(":scope > .cornerq"); if (help) h.lastElementChild.before(help);
  // keep data-t on the title so translation still applies
  if (h.dataset.t) { title.dataset.t = h.dataset.t; delete h.dataset.t; }
  h.onclick = () => { const on = !tool.classList.contains("open"); foldTo(tool, on);
    if (on && tool.id === "logtool") loadLogs();
    if (on && tool.id === "usedtool") loadUsedUp();
    if (on && tool.id === "systool") { loadSystem(); loadCache(); } };
});
let optCat = "stock";
function drawOptNav() {
  $("#optnav").innerHTML = [...document.querySelectorAll("#tools .optcat")].map((c) =>
    `<button data-cat="${c.dataset.cat}" class="${c.dataset.cat === optCat ? "on" : ""}">${icon(c.dataset.ico)}<span>${esc(c.querySelector("h2").textContent)}</span></button>`).join("");
  $("#optnav").querySelectorAll("button").forEach((b) => (b.onclick = () => { optCat = b.dataset.cat; $("#optq").value = ""; filterOpts(); window.scrollTo(0, 0); }));
}
// Search: matches section titles, descriptions, labels and button texts across all categories.
function filterOpts() {
  const q = $("#optq").value.trim().toLowerCase();
  document.body.classList.toggle("optsearching", !!q);
  let hits = 0;
  document.querySelectorAll("#tools .optcat").forEach((c) => {
    let any = false;
    c.querySelectorAll(":scope > .tool").forEach((t) => {
      const hit = !t.classList.contains("hostoff") && (!q || t.textContent.toLowerCase().includes(q) || [...t.querySelectorAll("[placeholder]")].some((i) => i.placeholder.toLowerCase().includes(q)));
      t.hidden = !hit; any = any || hit; if (hit && q) hits++;
    });
    c.hidden = q ? !any : c.dataset.cat !== optCat;
  });
  $("#optnone").hidden = !q || hits > 0;
  // a single hit opens right away
  if (q && hits === 1) document.querySelector("#tools .optcat:not([hidden]) > .tool:not([hidden])")?.classList.add("open");
  $("#optnav").querySelectorAll("button").forEach((b) => b.classList.toggle("on", !q && b.dataset.cat === optCat));
  // phones: keep the active chip visible in the scrolling row
  chipInView($("#optnav"));
}
$("#optq").oninput = filterOpts;
$("#optq").onkeydown = (e) => { if (e.key === "Escape") { $("#optq").value = ""; filterOpts(); } };
// entering Options: every section starts collapsed, search cleared
function resetOpts() {
  document.querySelectorAll("#tools .tool.optfold").forEach((t) => t.classList.remove("open"));
  $("#optq").value = ""; drawOptNav(); filterOpts();
}
// jump to one section (e.g. from a notification): its category, opened and scrolled into view
function openOpt(id) {
  const t = document.getElementById(id);
  if (!t) return;
  showView("tools");
  optCat = t.closest(".optcat")?.dataset.cat || optCat; drawOptNav(); filterOpts();
  (t.closest(".tool") || t).classList.add("open"); t.scrollIntoView({ block: "start" });      // also a part of a section, e.g. the network backup
  if (id === "logtool") loadLogs();
  if (id === "systool") { loadSystem(); loadCache(); }
}
resetOpts();

// ------------------------------------------------------------ app password (Options › System)
var authSt = null;   // var: drawOptSums() may run before this line
async function loadAuth() { try { authSt = await api("api/auth"); } catch (e) { return; } drawAuth(); drawOptSums(); drawRemote(); }
function drawAuth() {
  const box = $("#authbox"); if (!box || !authSt) return;
  const pw = (id, ph, ac = "new-password") => `<input id="${id}" type="password" autocomplete="${ac}" placeholder="${esc(ph)}">`;
  const sb = !!authSt.sidebar;     // opened in Home Assistant's sidebar: signed in by HA, no cookie (no sign-out, no passkeys)
  box.innerHTML = authSt.enabled
    ? `<div class="optrow"><span>${L("Password")}</span><b>${L("On")}</b></div>
       ${sb ? `<p class="sub">${L("Opened in Home Assistant: each Home Assistant user signs in here once, then PixxelSpool remembers them. Changing or turning off the password asks for the current one; if you forgot it, switch on “Reset password” in the app's configuration in Home Assistant.")}</p>` : ""}
       <div class="actions"><button id="auCode">${L("New recovery code")}</button>
         ${sb ? "" : `<button id="auOut">${L("Sign out")}</button>`}<button class="danger" id="auOff">${L("Turn off")}</button></div>
       <details class="auchange"><summary>${L("Change password")}</summary>
         <div class="authform">${pw("auCur", L("Current password"), "current-password")}${pw("auNew", L("New password"))}</div>
         <div class="actions"><button class="primary" id="auChange">${L("Change password")}</button></div></details>
       <div id="pkbox" class="pkbox"></div>`
    : `<div class="authform">${pw("auNew", L("New password (at least 6 characters)"))}${pw("auNew2", L("Repeat password"))}</div>
       <div class="actions"><button class="primary" id="auOn">${L("Turn on password")}</button></div>
       ${authSt.host === "haapp" ? "" : `<p class="sub">${L("Once the password is on, you can also sign in with a passkey (fingerprint, face or device PIN). Only works with Tailscale switched on and PixxelSpool opened over https.")}</p>`}`;
  if (authSt.enabled && !sb) loadPasskeys();
  const post = (url, body) => api(url, { method: "POST", body });
  const cur = () => $("#auCur")?.value || "";
  if ($("#auOn")) $("#auOn").onclick = async () => {
    if ($("#auNew").value !== $("#auNew2").value) return toast(L("The two passwords are not the same"));
    try { const r = await post("api/auth/password", { password: $("#auNew").value }); await showRecoveryCode(r.code); loadAuth(); toast(L("Password is on")); }
    catch (e) { toast(e.message); }
  };
  if ($("#auChange")) $("#auChange").onclick = async () => {
    try { const r = await post("api/auth/password", { current: cur(), password: $("#auNew").value }); await showRecoveryCode(r.code); loadAuth(); toast(L("Password changed")); }
    catch (e) { toast(e.message); }
  };
  if ($("#auCode")) $("#auCode").onclick = async () => {
    const current = await askCurrentPw(L("New recovery code"), L("The old code stops working. Please enter your current password."));
    if (current == null) return;
    try { const r = await post("api/auth/recovery-code", { current }); await showRecoveryCode(r.code); } catch (e) { toast(e.message); }
  };
  if ($("#auOut")) $("#auOut").onclick = async () => { await post("api/auth/logout", {}).catch(() => {}); location.reload(); };
  if ($("#auOff")) $("#auOff").onclick = async () => {
    const current = await askCurrentPw(L("Turn off password"), L("Turn off the password? Then anyone in your network can open PixxelSpool again.") + " " + L("Passkeys are removed too."), { ok: L("Turn off"), danger: true });
    if (current == null) return;
    try { await post("api/auth/off", { current }); loadAuth(); toast(L("Password is off")); } catch (e) { toast(e.message); }
  };
}
// asks for the current password right where it is needed (null = cancelled)
async function askCurrentPw(title, text, o = {}) {
  const v = await ask(text, { title, input: { type: "password", placeholder: L("Current password") }, ok: o.ok || L("OK"), danger: o.danger });
  if (v == null) return null;
  if (!v) { toast(L("Please enter your current password.")); return null; }
  return v;
}
loadAuth();

// passkeys in Options › System › Password (only while the password is on)
async function loadPasskeys() {
  const box = $("#pkbox"); if (!box) return;
  let d; try { d = await api("api/auth/passkeys"); } catch (e) { d = null; }
  const list = d?.passkeys || [], here = d?.rp_id || location.hostname;
  const https = remoteSt?.https && remoteSt.url;
  const why = !authSt.passkey_lib ? L("Passkeys are not available: a package is missing. Please run the update again.")
    : !passkeyOK() ? (authSt.host === "haapp" ? L("Passkeys need a secure address (HTTPS); the browser does not allow them on this address.")
      : L("Passkeys need a secure address (HTTPS). Open PixxelSpool via the Tailscale HTTPS address to add or use one – on this address the browser does not allow them.")) : "";
  box.innerHTML = `<h4>${L("Passkeys")}</h4>
    <p class="sub">${L("Sign in with fingerprint, face or the device PIN instead of the password. The password and the recovery code keep working. A passkey only works on the address it was added on.")}</p>
    ${list.length ? `<ul class="pklist">${list.map((p) => `<li data-pk="${p.id}"><div><b>${esc(p.name || "Passkey")}</b>
        <span class="sub">${esc(L("added {0}", ago(p.created)))}${p.last_used ? " · " + esc(L("last used {0}", ago(p.last_used))) : ""}${p.rp_id !== here ? ` · <span translate="no">${esc(p.rp_id)}</span>` : ""}</span></div>
        <span class="grow"></span><button class="linkbtn" data-pkren>${L("Rename")}</button><button class="linkbtn" data-pkdel>${L("Remove")}</button></li>`).join("")}</ul>` : ""}
    ${why ? `<p class="sub pkwhy">${esc(why)}${!passkeyOK() && https ? ` <a href="${esc(https)}" translate="no">${esc(https.replace(/^https:\/\//, ""))}</a>` : ""}</p>`
      : `<div class="actions"><button id="pkAdd">${L("Add passkey")}</button></div>`}`;
  $("#pkAdd")?.addEventListener("click", async () => {
    const current = await askCurrentPw(L("Add passkey"), L("Please enter your current password. After that your device asks for fingerprint, face or PIN."));
    if (current == null) return;
    const b = $("#pkAdd"); b.disabled = true;
    try {
      const o = await api("api/auth/passkeys/options", { method: "POST", body: { current } });
      const credential = await pkCreate(o.options);
      const name = await ask(L("Name for this passkey, e.g. the device it is on:"), { title: L("Passkey added"), input: { value: pkDeviceName() }, noCancel: true });
      await api("api/auth/passkeys", { method: "POST", body: { ticket: o.ticket, credential, name: name || pkDeviceName() } });
      toast(L("Passkey added")); loadAuth();
    } catch (e) { toast(e.message); b.disabled = false; }
  });
  box.querySelectorAll("[data-pkdel]").forEach((btn) => btn.onclick = async () => {
    const li = btn.closest("li"), name = li.querySelector("b").textContent;
    if (!await askConfirm(L("Remove the passkey “{0}”? You can then no longer sign in with it; the password keeps working.", name), { ok: L("Remove"), danger: true })) return;
    try { await api(`api/auth/passkeys/${li.dataset.pk}`, { method: "DELETE" }); toast(L("Passkey removed")); loadAuth(); } catch (e) { toast(e.message); }
  });
  box.querySelectorAll("[data-pkren]").forEach((btn) => btn.onclick = async () => {
    const li = btn.closest("li"), name = await ask(L("New name for the passkey:"), { input: { value: li.querySelector("b").textContent } });
    if (name == null || !name.trim()) return;
    try { await api(`api/auth/passkeys/${li.dataset.pk}`, { method: "PATCH", body: { name } }); loadPasskeys(); } catch (e) { toast(e.message); }
  });
}

// ------------------------------------------------------------ log viewer
let logLvl = "";
async function loadLogs() {
  const box = $("#logbox");
  let j;
  try { j = await api(`api/logs?level=${logLvl}&q=${encodeURIComponent($("#logq").value.trim())}&limit=400`); }
  catch (e) { box.innerHTML = `<p class="sub">${esc(e.message)}</p>`; return; }
  const t = (ts) => new Date(ts * 1000).toLocaleString(LANG, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: HOUR12() });
  box.innerHTML = j.lines.length ? j.lines.map((l) => `<div class="logline ${l.level.toLowerCase()}"><span class="lts">${t(l.ts)}</span><span class="llv">${esc(l.level)}</span><span class="lnm">${esc(l.name)}</span><span class="lmsg">${esc(l.msg)}</span></div>`).join("")
    : `<p class="sub">${L("No entries.")}</p>`;
  document.querySelectorAll("#loglvl button").forEach((b) => b.classList.toggle("on", b.dataset.lvl === logLvl));
}
document.querySelectorAll("#loglvl button").forEach((b) => (b.onclick = () => { logLvl = b.dataset.lvl; loadLogs(); }));
$("#logreload").onclick = loadLogs;
$("#logdet").onchange = () => saveSettings({ log_detail: $("#logdet").checked }).then(loadLogs);
$("#logq").oninput = () => { clearTimeout(loadLogs.t); loadLogs.t = setTimeout(loadLogs, 250); };

// ------------------------------------------------------------ remote access (Tailscale)
let remoteSt = null;
let remoteBusy = false;
async function loadRemote() { if (remoteBusy) return; try { remoteSt = await api("api/remote"); } catch (e) { remoteSt = { installed: true, state: "error", detail: e.message }; } drawRemote(); drawOptSums(); if (overview) drawStats();  if (authSt?.enabled && !passkeyOK()) loadPasskeys(); }
// for the status menu: on start and then every 2 minutes
async function pollRemote() { try { remoteSt = await api("api/remote"); } catch (e) { return; } if (overview) drawStats(); }
pollRemote(); setInterval(pollRemote, 120000);
async function remoteAct(action, btn) {
  if (action === "logout" && !await askConfirm(L("Sign out of remote access? You will have to sign in again afterwards."), { ok: L("Sign out"), danger: true })) return;
  if (btn) { btn.disabled = true; btn.textContent = L("One moment …"); }
  remoteBusy = true; wiz.phoneErr = "";
  try { remoteSt = await api("api/remote", { method: "POST", body: { action } }); } catch (e) { wiz.phoneErr = tr(e.message); if (!$("#wizphone")) toast(tr(e.message)); } finally { remoteBusy = false; }
  if ($("#wizphone")) $("#wizphone").dataset.sig = "";
  drawRemote(); drawOptSums();
}
// Docker: Tailscale runs on the server itself, PixxelSpool in its container can neither install nor ask it
const extLink = (u, t) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)}</a>`;
const TS_DL = extLink("https://tailscale.com/download", "tailscale.com/download"), TS_STORES = extLink("https://apps.apple.com/app/tailscale/id1470499037", "App Store") + " · " + extLink("https://play.google.com/store/apps/details?id=com.tailscale.ipn", "Google Play");
const dockerTs = () => `<p class="sub">${L("With Docker, Tailscale runs on the server itself, not in the container. Run this once on the server:")}</p>
  <pre class="cmd">curl -fsSL https://tailscale.com/install.sh | sh\nsudo tailscale up\nsudo tailscale serve --bg ${+location.port || 8000}</pre>
  <p class="sub">${L("The last command shows the address for your phone. It ends in .ts.net.")} ${L("On a NAS, Mac or Windows: {0}", TS_DL)}</p>`;
const waitLine = (t) => `<p class="sub waitline"><span class="waitdot" aria-hidden="true"></span>${t}</p>`;
const allowHttps = (r) => `<p class="sub">${L("Tailscale asks once whether your account may use HTTPS. Open the page, confirm there and come back:")}</p>
  <div class="actions"><a class="btn primary" href="${esc(r.https_auth)}" target="_blank" rel="noopener">${L("Allow HTTPS")}</a></div>${waitLine(L("This page updates by itself."))}`;
function drawRemote() {
  drawWizPhone();
  const box = $("#remotebox"), r = remoteSt; if (!box || !r) return;
  const btn = (a, t, cls = "") => `<button class="${cls}" data-ra="${a}">${L(t)}</button>`;
  const sw = (on) => `<div class="optrow"><span>${L("Remote access")}</span><label class="tgl"><input type="checkbox" role="switch" data-rasw ${on ? "checked" : ""} aria-label="${esc(L("Remote access"))}"><span class="tglui" aria-hidden="true"></span></label></div>`;
  let h = "";
  if (!r.installed) {
    h = overview?.host?.kind === "docker" ? dockerTs() : overview?.host?.kind === "windows"
      ? `<p class="sub">${L("For access on the go, install Tailscale for Windows and sign in, then reload this page.")}</p><div class="actions"><a class="btn" href="https://tailscale.com/download/windows" target="_blank" rel="noopener">${L("Download Tailscale")}</a></div>`
      : overview?.host?.kind === "mac"
      ? `<p class="sub">${L("For access on the go, install Tailscale for Mac and sign in, then reload this page.")}</p><div class="actions"><a class="btn" href="https://tailscale.com/download/mac" target="_blank" rel="noopener">${L("Download Tailscale")}</a></div>`
      : `<p class="sub">${L("Tailscale is not installed on this Pi yet. Run this once on the Pi in the PixxelSpool folder:")}</p><pre class="cmd">./install.sh --remote</pre>`;
  } else if (r.state === "Running") {
    // reachable from every device in the tailnet: a password is strongly recommended
    const nopw = authSt && !authSt.enabled ? `<div class="pwhint"><p class="uperr">${L("Recommended: set a password. Every device in your Tailscale network (and everyone you share it with) can open PixxelSpool.")}</p><div class="actions"><button class="small" data-pwgo>${L("Set password")}</button></div></div>` : "";
    h = sw(true) + `<p class="sub">${L("Connected as {0}", esc(r.host || r.ip))}</p>` + nopw +
      (r.https ? `<p>${L("Address for on the go:")}<br><a href="${esc(r.url)}" target="_blank" rel="noopener"><b>${esc(r.url)}</b></a></p>
        <div class="rqr">${r.qr || ""}</div><p class="sub">${L("Scan it with the iPhone camera, open it and save it as an app via “Share → Add to Home Screen”.")}</p>
        <div class="actions">${btn("https_off", "Turn off HTTPS address")}${btn("logout", "Sign out", "danger")}</div>`
      : r.https_auth ? allowHttps(r) : `<p class="sub">${L("No HTTPS address yet. You need it for the home screen app and for push notifications.")}</p>
        <p class="sub">${L("Allow it once in your Tailscale account first: under DNS, turn on “MagicDNS” and “HTTPS Certificates”.")} <a href="https://login.tailscale.com/admin/dns" target="_blank" rel="noopener">login.tailscale.com/admin/dns</a></p>
        <div class="actions">${btn("https_on", "Turn on HTTPS address", "primary")}${btn("logout", "Sign out", "danger")}</div>`);
  } else if (r.state === "Stopped") {
    h = sw(false) + `<p class="sub">${L("Switched off. The sign-in is kept.")}</p>`;
  } else if (r.state === "error") {
    h = `<p class="sub">${L("Status: {0}", L("Error"))} · ${esc(tr(r.detail || ""))}</p><div class="actions">${btn("reload", "Check again")}</div>`;
  } else if (r.auth_url) {
    h = `<p>${L("Now sign in to Tailscale, on this device or via QR code on your phone:")}<br><a href="${esc(r.auth_url)}" target="_blank" rel="noopener"><b>${L("Open sign-in link")}</b></a></p>
      <div class="rqr">${r.qr || ""}</div><p class="sub">${L("This page updates by itself after you sign in.")}</p>`;
  } else {
    h = `<p class="sub">${L("Not set up yet. You need a free Tailscale account; you can sign in with Google, Apple, GitHub or Microsoft.")}</p>
      <div class="actions">${btn("login", "Set up", "primary")}</div>`;
  }
  box.innerHTML = h;
  box.querySelector("[data-pwgo]")?.addEventListener("click", () => openOpt("authtool"));
  box.querySelector("[data-rasw]")?.addEventListener("change", (e) => { e.target.disabled = true; remoteAct(e.target.checked ? "on" : "off"); });
  box.querySelectorAll("[data-ra]").forEach((b) => (b.onclick = () => {
    const a = b.dataset.ra;
    if (a === "reload") return loadRemote();
    if ((a === "on" && r.state === "Running") || (a === "off" && r.state === "Stopped")) return;
    remoteAct(a, b);
  }));
  clearTimeout(drawRemote.t);
  if (r.installed && (r.state !== "Running" && r.auth_url || r.https_auth) && view === "tools" && !wiz.open) drawRemote.t = setTimeout(loadRemote, 4000);   // wait for the sign-in
}
// ------------------------------------------------------------ custom brands
let brandData = null, brandEdit = null, colorEdit = null;   // colorEdit: color being changed { id, line_id, ... }
const hexOk = (v) => /^#?[0-9a-fA-F]{6}$/.test(String(v).trim());
const hexNorm = (v) => "#" + String(v).trim().replace(/^#/, "").toUpperCase();
// the look of an other-brand line or color: automatic, plain, or one of the tidy-up looks
const lookOpts = (cur, auto, pre = "") => [["", auto], ["plain", L("Plain / matte")], ...tidyLooks()].map(([k, t]) => `<option value="${k}"${(cur || "") === k ? " selected" : ""}>${esc(pre + t)}</option>`).join("");
const lookName = (k) => k === "plain" ? L("Plain / matte") : (tidyLooks().find((x) => x[0] === k) || [])[1] || "";
const countSub = (on) => on ? L("Empty spools of this line count for “Empty spools for refills”.") : L("Cardboard spools and spools no refill fits on don't count.");
function colorRow(ln) {
  // one row per line to add a color, or to change the color picked above (color picker and HEX field stay in sync)
  const c = colorEdit?.line_id === ln.id ? colorEdit : null, hex = c?.hex || "#888888";
  return `<div class="inline addcolor${c ? " editing" : ""}"><input data-cname="${ln.id}" placeholder="${esc(L("Color name"))}" value="${esc(c?.color_name || "")}">
    <input type="color" data-chex="${ln.id}" value="${esc(hex.toLowerCase())}" aria-label="${esc(L("Color"))}"><input class="hexin" data-chext="${ln.id}" value="${esc(hex.toUpperCase())}" maxlength="7" autocapitalize="characters" spellcheck="false" aria-label="HEX">
    <input data-csku="${ln.id}" placeholder="${esc(L("Item no. (optional)"))}" value="${esc(c?.sku || "")}">
    <select data-clook="${ln.id}" aria-label="${esc(L("Finish"))}" title="${esc(L("Finish"))}">${lookOpts(c?.look, L("Like the line"), L("Finish") + ": ")}</select>
    ${c ? `<button class="small primary" data-cadd="${ln.id}">${L("Save color")}</button><button class="small" data-ccancel>${L("Cancel")}</button>` : `<button class="small" data-cadd="${ln.id}">+ ${L("Color")}</button>`}</div>`;
}
async function loadBrands() { try { brandData = await api("api/brands"); } catch (e) { return; } drawBrands(); }
async function editBrandLine(lineId) {
  // jump to Options › Other brands with the line's form open (e.g. to enter the empty spool weight)
  panel = null; render(); highlight(null);
  openOpt("brandtool");
  if (!brandData) await loadBrands();
  const ln = brandData?.lines.find((x) => x.id == lineId);
  if (ln) { $(`[data-bedit="${ln.id}"]`)?.click(); }
  setTimeout(() => { const f = $("#bfSpool") || $("#brandtool"); f?.scrollIntoView({ block: "center", behavior: "smooth" }); f?.focus?.({ preventScroll: true }); }, 120);
}
// How own spools get an NFC sticker, in the order that works (shown after the first own line and via the help link)
function brandTagHelp() {
  ask(`<div class="cabhelp brandhelp">
    <p>${L("Spools from other brands usually have no tag PixxelSpool can read. With a cheap NFC sticker (NTAG213/215) they work just like Bambu spools: place them on the reader and PixxelSpool knows which spool it is.")}</p>
    <ol class="steps">
      <li>${L("<b>Add colors:</b> add the colors you have to the line you just created.")}</li>
      <li>${L("<b>Add the spool:</b> under “Add spool manually” choose brand, line and color. The spool gets its slot.")}</li>
      <li>${L("<b>Stick on a sticker:</b> put an NFC sticker on the spool, e.g. on the side.")}</li>
      <li>${L("<b>Link it:</b> place the sticker on the reader and pick the spool from the list. Or open the spool and tap “Add tag”.")}</li>
    </ol>
    <p class="sub">${L("From then on it's like a Bambu spool: place it on the reader to store it, take it out or see its details. Without a sticker, spools are simply managed by hand.")}</p>
  </div>`, { title: L("Own spools with NFC stickers"), block: true, noCancel: true, ok: L("Got it") });
}
function drawBrands() {
  const box = $("#brandbox"), d = brandData; if (!box || !d) return;
  const f = brandEdit;
  const form = f ? `<div class="brandform">
      <div class="optgrid">
        <span class="sub">${L("Brand")}</span><input id="bfBrand" value="${esc(f.brand || "")}" placeholder="${esc(L("e.g. Sunlu, eSun, Polymaker …"))}">
        <span class="sub">${L("Material")}</span><select id="bfMat">${d.materials.map((m) => `<option ${m === f.material ? "selected" : ""}>${esc(m)}</option>`).join("")}</select>
        <span class="sub">${L("Suffix (optional)")}</span><input id="bfExtra" value="${esc(f.extra || "")}" placeholder="${esc(L("e.g. Silk, Matte, HS"))}">
        <span class="sub" title="${esc(L("For tidying up by color: which colors stand together as a block"))}">${L("Finish")}</span><select id="bfLook">${lookOpts(f.look, L("From the name"))}</select>
        <span class="sub">${L("Filament per spool")}</span><span class="inline"><input id="bfNet" type="number" inputmode="decimal" step="any" value="${inW(f.net_g ?? 1000)}"> ${WSYM()}</span>
        <span class="sub">${L("Empty spool weight")}</span><span class="inline"><input id="bfSpool" type="number" inputmode="decimal" step="any" value="${inW(f.spool_g)}" placeholder="${esc(WUNIT() === "oz" ? "6.3" : L("e.g. 180"))}"> ${WSYM()}</span>
        <span class="sub" title="${esc(L("Recommended retail price per spool"))}">${L("MSRP")}</span><span class="inline"><input id="bfPrice" inputmode="decimal" data-money value="${esc(priceStr(f.price))}" placeholder="19,99"> ${esc(CUR())}</span>
        <span class="sub">${L("Drying")}</span><span class="inline"><input id="bfDryT" type="number" inputmode="numeric" value="${inT(f.dry_temp)}" placeholder="${TUNIT() === "f" ? 131 : 55}"> ${TSYM()} <input id="bfDryH" type="number" inputmode="numeric" value="${f.dry_hours ?? ""}" placeholder="8"> h</span>
        <span class="sub">${L("Shop link (optional)")}</span><input id="bfShop" value="${esc(f.shop_url || "")}" placeholder="https://…">
      </div>
      <div class="optrow"><span>${L("Count empty spools")}<small class="ohint" id="bfCountSub">${esc(countSub(!!f.count_empty))}</small></span><label class="tgl"><input type="checkbox" role="switch" id="bfCount"${f.count_empty ? " checked" : ""} aria-label="${esc(L("Count empty spools"))}"><span class="tglui" aria-hidden="true"></span></label></div>
      <div class="actions"><button class="primary" id="bfSave">${L("Save")}</button><button id="bfCancel">${L("Cancel")}</button></div></div>` : "";
  const lines = d.lines.map((ln) => `<div class="brandline" data-line="${ln.id}">
      <div class="optrow"><b class="grow">${esc(ln.name)}</b><span class="inline"><button class="small" data-bedit="${ln.id}">${L("Edit")}</button><button class="small danger" data-bdel="${ln.id}">×</button></span></div>
      <p class="sub">${[ln.net_g ? `${fmtW(ln.net_g)}` : "", ln.look ? lookName(ln.look) : "", ln.spool_g != null ? L("spool {0} g", ln.spool_g) : "", ln.price != null ? L("MSRP {0}", money(ln.price)) : "", ln.dry_temp ? `${L("Drying")} ${fmtT(ln.dry_temp)}${ln.dry_hours ? "/" + ln.dry_hours + " h" : ""}` : ""].filter(Boolean).join(" · ")}</p>
      <div class="bcolors">${ln.colors.map((c) => `<span class="chip${colorEdit?.id === c.id ? " editing" : ""}"><button class="chipedit" data-cedit="${c.id}" data-cline="${ln.id}" title="${esc(L("Edit color"))}">${sw(c)}${esc(c.color_name)}${c.sku ? ` <span class="sub">${esc(c.sku)}</span>` : ""}${c.look ? ` <span class="sub">${esc(lookName(c.look))}</span>` : ""}</button>${c.spools ? ` <span class="sub">· ${c.spools}</span>` : ` <button class="xbtn" data-cdel="${c.id}" title="${esc(L("Delete color"))}">×</button>`}</span>`).join("")}</div>
      ${colorRow(ln)}
    </div>`).join("");
  box.innerHTML = (d.lines.length ? lines : `<p class="sub">${L("No other brands yet.")}</p>`) + form +
    (f ? "" : `<div class="actions"><button id="bfNew">+ ${L("Add line")}</button><button class="small" id="bfHelp">${L("How do NFC stickers work?")}</button></div>`);
  const bh = $("#bfHelp"); if (bh) bh.onclick = brandTagHelp;
  const nb = $("#bfNew"); if (nb) nb.onclick = () => { brandEdit = { net_g: 1000, material: "PLA" }; drawBrands(); $("#bfBrand").focus(); };
  if (f) {
    $("#bfCount").onchange = (e) => { $("#bfCountSub").textContent = countSub(e.target.checked); };
    $("#bfCancel").onclick = () => { brandEdit = null; drawBrands(); };
    $("#bfSave").onclick = async () => {
      const body = { id: f.id, brand: $("#bfBrand").value, material: $("#bfMat").value, extra: $("#bfExtra").value, net_g: outW($("#bfNet").value) ?? "",
        spool_g: outW($("#bfSpool").value) ?? "", price: $("#bfPrice").value, dry_temp: outT($("#bfDryT").value) ?? "", dry_hours: $("#bfDryH").value, shop_url: $("#bfShop").value,
        look: $("#bfLook").value, count_empty: $("#bfCount").checked };
      const first = !f.id && !d.lines.length;   // the very first own line: explain stickers once
      try { await api("api/brands/line", { method: "POST", body }); brandEdit = null; await loadBrands(); loadProducts(); toast(L("Saved")); if (first) brandTagHelp(); }
      catch (e) { toast(tr(e.message)); }
    };
  }
  box.querySelectorAll("[data-bedit]").forEach((b) => (b.onclick = () => {
    const ln = d.lines.find((x) => x.id == b.dataset.bedit);
    const rest = ln.name.slice(ln.brand.length).trim(), mat = d.materials.filter((m) => rest === m || rest.startsWith(m + " ")).sort((a, z) => z.length - a.length)[0] || "Other";
    brandEdit = { ...ln, material: mat, extra: rest.slice(mat.length).trim() }; drawBrands();
  }));
  box.querySelectorAll("[data-bdel]").forEach((b) => (b.onclick = async () => {
    if (!await askConfirm(L("Delete the line with all its colors?"), { ok: L("Delete"), danger: true })) return;
    try { await api(`api/brands/line/${b.dataset.bdel}`, { method: "DELETE" }); await loadBrands(); loadProducts(); } catch (e) { toast(tr(e.message)); }
  }));
  box.querySelectorAll("[data-chex]").forEach((pk) => {
    const txt = box.querySelector(`[data-chext="${pk.dataset.chex}"]`);
    pk.oninput = () => { txt.value = pk.value.toUpperCase(); txt.classList.remove("bad"); };
    txt.oninput = () => { const ok = hexOk(txt.value); txt.classList.toggle("bad", !!txt.value.trim() && !ok); if (ok) pk.value = hexNorm(txt.value).toLowerCase(); };
  });
  box.querySelectorAll("[data-cedit]").forEach((b) => (b.onclick = () => {
    const ln = d.lines.find((x) => x.id == b.dataset.cline), c = ln?.colors.find((x) => x.id == b.dataset.cedit); if (!c) return;
    colorEdit = colorEdit?.id === c.id ? null : { ...c, line_id: ln.id }; drawBrands();
    box.querySelector(`[data-cname="${ln.id}"]`)?.focus();
  }));
  box.querySelectorAll("[data-ccancel]").forEach((b) => (b.onclick = () => { colorEdit = null; drawBrands(); }));
  box.querySelectorAll("[data-cadd]").forEach((b) => (b.onclick = async () => {
    const id = b.dataset.cadd, name = box.querySelector(`[data-cname="${id}"]`).value, hx = box.querySelector(`[data-chext="${id}"]`).value;
    if (!hexOk(hx)) return toast(L("Please enter the color as HEX, e.g. #1A2B3C"));
    const body = { name, hex: hexNorm(hx), sku: box.querySelector(`[data-csku="${id}"]`).value, look: box.querySelector(`[data-clook="${id}"]`).value };
    if (colorEdit?.line_id == id) body.id = colorEdit.id; else body.line_id = Number(id);
    try { await api("api/brands/color", { method: "POST", body }); colorEdit = null; await loadBrands(); loadProducts(); toast(L("Saved")); }
    catch (e) { toast(tr(e.message)); }
  }));
  box.querySelectorAll("[data-cdel]").forEach((b) => (b.onclick = async () => {
    try { await api(`api/brands/color/${b.dataset.cdel}`, { method: "DELETE" }); await loadBrands(); loadProducts(); } catch (e) { toast(tr(e.message)); }
  }));
}

// ------------------------------------------------------------ statistics
let statsData = null, priceRows = null, delivRows = null, delivAll = false;
const priceStr = (v) => v != null && v !== "" && isFinite(Number(v)) ? Number(v).toFixed(2).replace(".", DEC()) : (v ?? "");
// price fields: a whole number like "9" becomes "9,00" when the field is left (inputs marked with data-money)
document.addEventListener("focusout", (e) => {
  const i = e.target;
  if (!(i instanceof HTMLInputElement) || !i.hasAttribute("data-money")) return;
  const t = i.value.trim().replace(/[^\d,.\-]/g, "");     // any currency symbol or space goes
  if (!/^\d+([.,]\d{0,2})?$/.test(t)) return;
  const f = priceStr(Number(t.replace(",", ".")));
  if (f !== i.value) { i.value = f; i.dispatchEvent(new Event("input", { bubbles: true })); }
});
// two printers: usage, cost and prints of one printer (remembered on this device; "" = all)
let statPrinter = pref("statPrinter", "");
const printerQ = (pre = "&") => statPrinter ? `${pre}printer=${encodeURIComponent(statPrinter)}` : "";
async function loadStatsView() {
  drawRange(); loadSpending();
  const q = rangeQuery();
  try { statsData = await api("api/stats" + q + printerQ(q ? "&" : "?")); } catch (e) { toast(e.message); return; }
  if (statPrinter && !(statsData.printers || []).includes(statPrinter)) { statPrinter = ""; setPref("statPrinter", ""); return loadStatsView(); }
  drawStatsView();
}
function printerChips() {
  const ps = statsData?.printers || []; if (ps.length < 2) return "";
  return `<div class="statprn"><span class="seg on-always" role="radiogroup" aria-label="${esc(L("Printer"))}">${["", ...ps].map((p) => `<button type="button" class="${statPrinter === p ? "on" : ""}" role="radio" aria-checked="${statPrinter === p}" data-statprn="${esc(p)}">${esc(p || L("All printers"))}</button>`).join("")}</span>
    ${statPrinter ? `<span class="sub">${L("Usage, cost and prints of this printer. Stock and spending are for all.")}</span>` : ""}</div>`;
}
// #77: spending: per month by the day received, per line with the price per kg, credits saved
let spendOpen = pref("spendFold", "1") === "1";
async function loadSpending() {
  const el = $("#spending"); if (!el) return;
  let d; try { d = await api("api/spending" + rangeQuery()); } catch (e) { return; }
  el.hidden = !d.lines.length && !d.orders && statRange.p === "12m";
  el.classList.toggle("open", spendOpen);
  const m12 = d.months.reduce((a, m) => a + (m.total || 0), 0), sp = d.months.reduce((a, m) => a + m.spools, 0);
  el.innerHTML = foldHead("spendfold", withI(L("Spending"), ihelp(L("Spending: what you paid for spools received in the chosen time (by the day they arrived), also for spools that are empty by now. Example: 12 spools this year for 230 €, even if 4 are used up."))), d.months.length ? (statRange.p === "12m" ? L("{0} in 12 months", money(m12)) : money(m12)) : L("no data yet")) + `<div class="foldbody">
    ${d.months.length ? bars(d.months, "total", (v) => money(v).replace(/[,.]\d\d(?=\D*$)/, "")) : ""}
    <div class="spendsum"><span><b>${money(m12)}</b><span class="sub">${esc(Lp(sp, "{0} spool", "{0} spools"))}</span></span>
      ${sp ? `<span><b>${money(m12 / sp)}</b><span class="sub">${L("per spool on average")}</span></span>` : ""}
      ${d.credits_used ? `<span><b>${money(d.credits_used / 100)}</b><span class="sub">${L("saved with credits")}</span></span>` : ""}
      ${d.shipping ? `<span><b>${money(d.shipping)}</b><span class="sub">${L("shipping")}</span></span>` : ""}</div>
    ${d.lines.length ? `<h4>${L("Per line")}</h4><ul class="shop spendlines">${d.lines.map((l) => `<li><span class="grow">${esc(l.line)} <span class="sub">· ${esc(Lp(l.spools, "{0} spool", "{0} spools"))}${l.refills ? " · " + esc(L("{0} refills", l.refills)) : ""}</span></span><span class="sub">${esc(WUNIT() === "oz" ? L("{0}/lb", money(l.per_kg * 0.45359237)) : L("{0}/kg", money(l.per_kg)))}</span><b>${money(l.total)}</b></li>`).join("")}</ul>` : ""}
    <p class="sub">${L("From the price paid per spool (Options › Prices per delivery, or filled in from a recorded order).")}${d.unpriced ? " " + esc(Lp(d.unpriced, "{0} spool has no price yet.", "{0} spools have no price yet.")) : ""}${d.credits_earned ? " " + esc(L("Credits earned: {0}.", d.credits_earned.toLocaleString(NUMLOC()))) : ""}</p></div>`;
  $("#spendfold").onclick = () => { spendOpen = !spendOpen; setPref("spendFold", spendOpen ? "1" : "0"); foldTo(el, spendOpen); };
}
function bars(rows, key, fmtv, pick = false) {
  const max = Math.max(1, ...rows.map((m) => m[key] || 0));
  return `<div class="months${pick ? " pick" : ""}">${rows.map((m) => `<div class="mbar"${pick && m.prints ? ` data-month="${m.month}" role="button" tabindex="0"` : ""}><i style="height:${(100 * (m[key] || 0) / max).toFixed(0)}%"></i><b>${m[key] ? fmtv(m[key], m) : ""}</b><span>${fmtMonth(m.month)}</span></div>`).join("")}</div>`;
}
function drawStatsView() {
  const d = statsData, box = $("#statsbox"); if (!d || !box) return;
  const st = d.stock, pt = d.prints_total, kg = gkg;
  const costM = d.this_month || { grams: 0, cost: null }, pa = d.prints_all || pt;
  // STA-7: prints without a price (a spool without one) make a cost sum a minimum
  const noPrice = (n) => Lp(n, "{0} print without a price", "{0} prints without a price");
  const atLeast = (x, v) => x?.unpriced ? `<span title="${esc(noPrice(x.unpriced))}">≥ ${v}</span>` : v;
  const unpricedM = (d.months || []).reduce((a, m) => a + (m.unpriced || 0), 0);
  // #82: sections per tab (data-sv); the tab bar above shows one at a time
  box.innerHTML = `${printerChips()}<div class="kpis" data-sv="overview">
      <div class="kpi"><span class="sub">${L("Spools in stock")}</span><b>${st.spools}</b></div>
      <div class="kpi"><span class="sub">${L("Filament in stock")}</span><b>${kg(st.grams)}</b></div>
      <div class="kpi"><span class="sub">${withI(L("Stock value"), ihelp(L("Stock value: what the filament still in stock is worth, from the price of each spool times what is left on it. Empty spools don't count. Example: a 20 € spool with 250 g left counts 5 €.")))}</span><b>${st.priced ? money(st.value) : "–"}</b>${st.priced < st.spools ? `<span class="sub">${L("{0} of {1} spools with a price", st.priced, st.spools)}</span>` : ""}</div>
      <div class="kpi"><span class="sub">${L("Usage last 30 days")}</span><b>${gkg(costM.grams)}</b>${costM.cost ? `<span class="sub">${atLeast(costM, money(costM.cost))}</span>` : ""}</div>
      <div class="kpi"><span class="sub">${L("Prints recorded")}</span><b>${pa.count}</b>${pa.cost != null ? `<span class="sub">${atLeast(pa, money(pa.cost))}</span>` : ""}</div>
    </div>
    ${ovCards(d)}
    ${ordOverview()}
    ${pt.count || d.range?.custom ? `<div class="tool" data-sv="usage"><h3>${L("Usage per month")} <span class="sub">${L("from recorded prints")}</span></h3>${bars(d.months, "grams", gkg, true)}<p class="sub">${L("Tap a month to see its prints and remove a wrong value.")}</p></div>` : ""}
    <div class="tool" data-sv="money"><h3>${withI(L("Cost of the filament used"), ihelp(L("Cost of the filament used: what the filament of your prints cost, from the grams used times the spool price.")))}</h3>${bars(d.months, "cost", (v, m) => (m?.unpriced ? "≥ " : "") + Math.round(v) + " " + CUR(), true)}
      <p class="sub">${L("Filament used times the spool price.")}${unpricedM ? " " + esc(noPrice(unpricedM)) + "." : ""}</p></div>
    ${(d.price_history || []).length ? `<div class="tool" id="pricehist" data-sv="money"><h3>${L("Price history")}</h3>
      <div class="phhead"><select id="phline" aria-label="${esc(L("Line"))}">${d.price_history.map((h, i) => `<option value="${i}" ${i === phSel ? "selected" : ""}>${esc(h.line)}</option>`).join("")}</select>
      <span class="sub">${L("Paid per spool, by delivery day.")}</span></div><div id="phchart"></div></div>` : ""}
    ${d.by_printer.length ? `<div class="tool" data-sv="prints"><h3>${L("By printer")}</h3><ul class="shop">${d.by_printer.map((b) => `<li><span class="grow">${esc(b.printer)}<span class="sub">${Lp(b.count, "{0} print", "{0} prints")}</span></span><b>${kg(b.grams)}</b><span class="pcost">${b.cost != null ? atLeast(b, money(b.cost)) : "–"}</span></li>`).join("")}</ul></div>` : ""}
    ${(d.projects || []).length ? `<div class="tool" data-sv="prints"><h3>${L("Projects")}</h3><p class="sub">${L("Prints you put into a project (open a print below), added up.")}</p>
      <ul class="shop projects">${d.projects.map((x) => `<li><span class="grow">${esc(x.name)}<span class="sub">${Lp(x.count, "{0} print", "{0} prints")} · ${esc(dateShort(x.first))}${x.first.slice(0, 10) !== x.last.slice(0, 10) ? " – " + esc(dateShort(x.last)) : ""}</span></span><b>${gkg(x.grams)}</b><span class="pcost">${x.cost != null ? money(x.cost) : "–"}</span></li>`).join("")}</ul></div>` : ""}
    <div class="tool" data-sv="prints"><h3>${L("Recent prints")}</h3>${d.prints.length ? `<p class="sub costnote">${L("Costs are estimates from the information available (filament used and spool prices). Electricity, purge waste (flushing) and the prime tower are not included.")}</p>` : ""}${d.prints.length ? `<ul class="shop prints">${d.prints.map((p) => printLi(p, d.by_printer.length)).join("")}</ul>`
      : `<p class="sub">${L("From now on every finished print is recorded with usage and cost (needs the direct printer connection).")}</p>`}${d.trash ? `<p class="ptrash"><button type="button" data-ptrash>${esc(L("Deleted ({0})", d.trash))}</button></p>` : ""}</div>`;
  const tb = box.querySelector("[data-ptrash]"); if (tb) tb.onclick = printTrash;
  box.querySelectorAll("[data-statprn]").forEach((b) => (b.onclick = () => { statPrinter = b.dataset.statprn; setPref("statPrinter", statPrinter); loadStatsView(); }));
  box.querySelectorAll(".months.pick [data-month]").forEach((b) => (b.onclick = b.onkeydown = (e) => {
    if (e.type === "keydown" && e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault(); monthPrints(b.dataset.month);
  }));
  bindPrintRows(box);
  if ($("#phline")) { $("#phline").onchange = () => { phSel = +$("#phline").value; drawPriceChart(); }; drawPriceChart(); }
  bindOrdOv(box);
  applyStatTab();
  drawInsights();      // the usage card leaves out its own month chart once prints are recorded
}
// overview charts: the stock by material and by color as rings, how the spools stand, how long the filament lasts
// a ring of parts [{v, col, tip}] with a small gap between them (none in a ring of many thin parts); "" when empty
function ringSvg(parts, size = 172, w = 24, gap = 2, edge = false) {
  const tot = parts.reduce((a, p) => a + p.v, 0); if (!tot) return "";
  const r = (size - w) / 2, c = size / 2, C = 2 * Math.PI * r;
  let at = 0;
  const segs = parts.map((p) => {
    const len = C * p.v / tot, g = parts.length > 1 ? Math.min(gap, len / 3) : 0;
    const seg = `<circle r="${r.toFixed(1)}" cx="${c}" cy="${c}" fill="none" stroke="${p.col}" stroke-width="${w}" stroke-dasharray="${Math.max(.01, len - g).toFixed(2)} ${C.toFixed(2)}" stroke-dashoffset="${(-at).toFixed(2)}"><title>${esc(p.tip)}</title></circle>`;
    at += len; return seg;
  }).join("");
  // edge: a fine line inside and outside, so white parts stand out on a light card and black ones on a dark card
  const rim = edge ? [r - w / 2, r + w / 2].map((x) => `<circle class="ringedge" r="${x.toFixed(1)}" cx="${c}" cy="${c}" fill="none"/>`).join("") : "";
  return `<svg class="ring" viewBox="0 0 ${size} ${size}" aria-hidden="true"><circle class="ringtrack" r="${r.toFixed(1)}" cx="${c}" cy="${c}" fill="none" stroke-width="${w}"/><g transform="rotate(-90 ${c} ${c})">${segs}</g>${rim}</svg>`;
}
// each material keeps its color (series 1–7, checked for color vision deficiency); more than six parts: the smallest
// go together as "Other materials" in grey
const MAT_SLOT = [["PLA", 1], ["PETG", 2], ["TPU", 3], ["ABS", 4], ["ASA", 5], ["PA", 6], ["PC", 7]];
function matParts(mats) {
  const taken = new Set(), slot = (m) => {
    const k = String(m).toUpperCase(), hit = MAT_SLOT.find(([p]) => k === p || k.startsWith(p));
    let n = hit && !taken.has(hit[1]) ? hit[1] : [1, 2, 3, 4, 5, 6, 7].find((x) => !taken.has(x) && !MAT_SLOT.some(([p, i]) => i === x && mats.some((o) => String(o.material).toUpperCase().startsWith(p))));
    if (!n) n = [1, 2, 3, 4, 5, 6, 7].find((x) => !taken.has(x));
    taken.add(n); return n;
  };
  const keep = mats.length > 6 ? mats.slice(0, 5) : mats, rest = mats.slice(keep.length);
  const parts = keep.map((m) => ({ ...m, col: `var(--s${slot(m.material)})` }));
  if (rest.length) parts.push({ material: L("Other materials"), names: rest.map((m) => m.material).join(", "), col: "var(--s0)",
    grams: rest.reduce((a, m) => a + m.grams, 0), spools: rest.reduce((a, m) => a + m.spools, 0) });
  return parts;
}
const pctOf = (v, tot) => { const x = 100 * v / (tot || 1); return (x > 0 && x < 1 ? "<1" : Math.round(x)) + " %"; };
function ovCards(d) {
  const st = d.stock; if (!st.spools) return `<div class="tool" data-sv="overview"><p class="sub">${L("No spools in stock.")}</p></div>`;
  // material
  const mp = matParts(st.materials), tot = st.grams;
  const mat = `<div class="tool ovcard" data-sv="overview"><h3>${L("Stock by material")}</h3><div class="ringrow"><div class="ringbox">${ringSvg(mp.map((m) =>
      ({ v: m.grams, col: m.col, tip: `${m.material}: ${gkg(m.grams)} · ${Lp(m.spools, "{0} spool", "{0} spools")}` })))}
      <div class="ringmid"><b>${gkg(tot)}</b><span>${L("in stock")}</span></div></div>
    <ul class="ringlegend">${mp.map((m) => `<li><i style="background:${m.col}"></i><span class="grow">${esc(m.material)}${m.names ? `<span class="sub">${esc(m.names)}</span>` : ""}</span><b>${gkg(m.grams)}</b><span class="sub">${pctOf(m.grams, tot)}</span></li>`).join("")}</ul></div></div>`;
  // colors: every spool a slice in its own color, by hue (white, grey and black at the end), sized by what is left
  const cs = (st.colors || []).filter((c) => /^#?[0-9a-f]{6}/i.test(c.hex || "")).map((c) => ({ ...c, hex: "#" + String(c.hex).replace("#", "").slice(0, 6) }))
    .sort((a, b) => hueKey(a.hex) - hueKey(b.hex));
  const fams = {};
  for (const c of cs) { const f = tidyFam(tidyHue(c.hex, c.name_en || "")); (fams[f] = fams[f] || { f, n: 0, hex: c.hex, g: 0 }).n++; fams[f].g += c.g || 0; }
  const famList = Object.values(fams).sort((a, b) => b.n - a.n || famName(a.f).localeCompare(famName(b.f))), distinct = new Set(cs.map((c) => c.hex.toLowerCase())).size;
  // STA-13: at most 7 rows; beyond that the smallest families are one row, so the legend still adds up to 100 %
  const famRest = famList.length > 7 ? famList.slice(6) : [];
  const famLegend = [...famList.slice(0, famRest.length ? 6 : 7).map((f) => ({ hex: f.hex, name: famName(f.f), n: f.n })),
    ...(famRest.length ? [{ hex: "var(--s0)", name: L("Other colors"), title: famRest.map((f) => famName(f.f)).join(", "), n: famRest.reduce((a, f) => a + f.n, 0) }] : [])];
  // spools of the very same color are one slice (no stripes of gaps through a run of black)
  const runs = [];
  for (const c of cs) {
    const r = runs[runs.length - 1], g = Math.max(c.g || 0, 60), nm = cname(c) || c.hex;
    if (r && r.hex.toLowerCase() === c.hex.toLowerCase()) { r.v += g; r.n++; if (!r.names.includes(nm)) r.names.push(nm); } else runs.push({ hex: c.hex, v: g, n: 1, names: [nm] });
  }
  const col = `<div class="tool ovcard" data-sv="overview"><h3>${L("Colors in stock")}</h3><div class="ringrow"><div class="ringbox">${ringSvg(runs.map((r) =>
      ({ v: r.v, col: r.hex, tip: `${r.names.slice(0, 3).join(", ")}${r.names.length > 3 ? " …" : ""} · ${Lp(r.n, "{0} spool", "{0} spools")}` })), 172, 24, 0, true)}
      <div class="ringmid"><b>${distinct}</b><span>${L("Colors")}</span></div></div>
    <ul class="ringlegend fams">${famLegend.map((f) => `<li><i style="background:${f.hex}"></i><span class="grow"${f.title ? ` title="${esc(f.title)}"` : ""}>${esc(f.name)}</span><b>${f.n}</b><span class="sub">${pctOf(f.n, cs.length)}</span></li>`).join("")}</ul></div></div>`;
  // how the spools stand: a row per state against all spools
  const s = st.state || {}, rows = [[L("In storage"), s.stored], [L("In the AMS"), s.in_use], [L("Opened"), s.opened], [L("Refills"), s.refill]];
  const stt = `<div class="tool ovcard" data-sv="overview"><h3>${L("Your spools")} <span class="sub">${esc(Lp(st.spools, "{0} spool", "{0} spools"))}</span></h3>
    <ul class="meters">${rows.map(([t, n]) => `<li><span>${esc(t)}</span><span class="mb"><i style="width:${(100 * (n || 0) / st.spools).toFixed(1)}%"></i></span><b>${n || 0}</b><span class="sub">${pctOf(n || 0, st.spools)}</span></li>`).join("")}</ul></div>`;
  // how long it lasts, with the usage of the last months
  const r = st.reach_months, last = st.months6 || (d.months || []).slice(-6), yrs = r == null ? "" : (r / 12).toFixed(1).replace(".", DEC());
  // STA-15: prints recorded, but too little in the last 90 days for an estimate
  const reach = r == null ? `<p class="sub">${(d.prints_all?.count || 0) > 0 ? esc(L("Too little usage in the last 90 days for an estimate (less than {0}).", gkg(50))) : L("Shows up once prints are recorded.")}</p>`
    : `<div class="reachbig">${esc(r >= 24 ? L("about {0} years", yrs) : L("about {0} months", Math.max(1, Math.round(r))))}</div>
      <p class="sub">${esc(L("{0} per month on average, from the prints of the last 90 days.", gkg(st.per_month)))}</p>${last.some((m) => m.grams) ? bars(last, "grams", gkg) : ""}`;
  const rch = `<div class="tool ovcard" data-sv="overview"><h3>${L("How long your filament lasts")}</h3>${reach}</div>`;
  return `<div class="ovgrid" data-sv="overview">${mat}${col}${stt}${rch}</div>`;
}
// #87: running orders in the statistics overview: spools on the way and one row per order (tap = open it)
function ordGroups() {
  const gs = [];
  for (const p of (insights?.shopping?.noted || []).filter((x) => x.state === "ordered")) {
    const g = gs.find((x) => x.id === (p.order || "")); if (g) g.items.push(p); else gs.push({ id: p.order || "", items: [p] });
  }
  return gs.sort((a, b) => a.id.localeCompare(b.id));
}
function bindOrdOv(root) {
  root.querySelectorAll("[data-goord]").forEach((b) => (b.onclick = () => {
    const id = b.dataset.goord; if (!ordOpenIds.includes(id)) { ordOpenIds = [...ordOpenIds.filter((x) => x !== "!" + id), id]; setPref("ordOpenIds", JSON.stringify(ordOpenIds)); }
    showView("catalog"); drawInsights(); openListDlg("orders");
  }));
}
function ordOverview() {
  const gs = ordGroups(); if (!gs.length) return "";
  // BES-8: the value of the spools still on the way (price paid per spool), not the total of the whole order
  const openVal = (g) => g.items.every((x) => x.price != null) ? g.items.reduce((a, x) => a + (x.qty || 1) * x.price, 0) : null;
  const row = (g) => { const p = g.items[0], k = g.items.reduce((a, x) => a + (x.qty || 1), 0), sh = g.items.filter((x) => x.parcel).reduce((a, x) => a + (x.qty || 1), 0);
    const m = /(\d{4})(\d\d)(\d\d)/.exec(g.id), d = p.order_date ? dateShort(p.order_date) : m ? dateShort(`${m[1]}-${m[2]}-${m[3]}`) : "";
    const t = p.order_date ? L("Order of {0}", d) : d ? L("Marked as ordered on {0}", d) : L("Marked as ordered");
    return `<li role="button" tabindex="0" data-goord="${esc(g.id)}"><span class="ordsw">${g.items.slice(0, 8).map((x) => sw(x)).join("")}</span><span class="grow"><b>${esc(t)}</b>
      <span class="sub">${esc(Lp(k, "{0} spool", "{0} spools"))}${openVal(g) != null ? " · " + money(openVal(g)) : ""} · ${sh ? esc(sh >= k ? L("all shipped") : L("{0} shipped", sh)) : esc(L("not shipped yet"))}</span></span><span class="chev">›</span></li>`; };
  const n = gs.reduce((a, g) => a + g.items.reduce((b, x) => b + (x.qty || 1), 0), 0), val = gs.reduce((a, g) => a + (openVal(g) || 0), 0);
  return `<div class="tool ordtool" data-sv="overview"><h3>${L("Running orders")} <span class="sub">${esc(Lp(n, "{0} spool on the way", "{0} spools on the way"))}${val ? " · " + money(val) : ""}</span></h3><ul class="shop ordov">${gs.map(row).join("")}</ul></div>`;
}
// #86: time range of the statistics (not for the overview, which shows the stock now); remembered on this device
let statRange = (() => { try { return JSON.parse(pref("statRange", "") || "null") || { p: "12m" }; } catch (e) { return { p: "12m" }; } })();
function rangeQuery() {
  const now = new Date(), r = statRange;
  const from = r.p === "month" ? isoDay(new Date(now.getFullYear(), now.getMonth(), 1))
    : r.p === "3m" ? isoDay(new Date(now.getFullYear(), now.getMonth() - 2, 1))
    : r.p === "year" ? `${now.getFullYear()}-01-01` : r.p === "all" ? "2000-01-01" : r.p === "custom" ? r.from || "" : "";
  const to = r.p === "custom" ? r.to || "" : "";
  return from || to ? `?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}` : "";
}
function drawRange() {
  const el = $("#statrange"); if (!el) return;
  // 1.1: a glass segmented control with short labels (the long one as tooltip); the drop glides to the chosen range.
  // The buttons stay (a redraw would end the glide), only the date row is drawn again
  const opts = [["month", L("Month"), L("This month")], ["3m", L("3 mo."), L("3 months")], ["12m", L("12 mo."), L("12 months")], ["year", L("Year"), L("This year")], ["all", L("All"), L("All")], ["custom", icon("calendar"), L("Period…")]];
  const r = statRange, today = isoDay(new Date());
  if (!el.querySelector(".rangeseg")) {
    setHtml(el, `<div class="rangeseg" role="radiogroup" aria-label="${esc(L("Period"))}">${opts.map(([k, t, full]) => `<button role="radio" data-rg="${k}" title="${esc(full)}"${k === "custom" ? ` aria-label="${esc(full)}"` : ""}>${k === "custom" ? t : esc(t)}</button>`).join("")}</div><div class="rangecustom" hidden></div>`);
    el.querySelectorAll("[data-rg]").forEach((b) => (b.onclick = () => {
      statRange = { ...statRange, p: b.dataset.rg };
      if (b.dataset.rg === "custom" && !statRange.from) { const d = new Date(); d.setMonth(d.getMonth() - 1); statRange.from = isoDay(d); statRange.to = isoDay(new Date()); }
      setPref("statRange", JSON.stringify(statRange)); drawRange(); loadStatsView();
    }));
  }
  el.querySelectorAll("[data-rg]").forEach((b) => { b.classList.toggle("on", r.p === b.dataset.rg); b.setAttribute("aria-checked", r.p === b.dataset.rg); });
  const cu = el.querySelector(".rangecustom");
  cu.hidden = r.p !== "custom";
  setHtml(cu, r.p === "custom" ? `<label>${L("from")} <input type="date" id="rgfrom" value="${esc(r.from || "")}" max="${today}"></label>
      <label>${L("to")} <input type="date" id="rgto" value="${esc(r.to || today)}" max="${today}"></label><button class="small primary" id="rgok">${L("Apply")}</button>` : "");
  if ($("#rgok")) $("#rgok").onclick = () => { statRange = { p: "custom", from: $("#rgfrom").value, to: $("#rgto").value }; setPref("statRange", JSON.stringify(statRange)); loadStatsView(); };
}
// #82: statistics in tabs (remembered on this device)
let statTab = pref("statTab", "overview");
if (statTab === "stock") statTab = "overview";
function applyStatTab() {
  document.querySelectorAll("#stattabs [data-st]").forEach((b) => { b.classList.toggle("on", b.dataset.st === statTab); b.setAttribute("aria-selected", b.dataset.st === statTab); });
  document.querySelectorAll("#statsview [data-sv]").forEach((el) => el.classList.toggle("svoff", el.dataset.sv !== statTab));
  if ($("#statrange")) $("#statrange").hidden = statTab === "overview";
  document.querySelectorAll("#statsbox .months").forEach((m) => (m.scrollLeft = m.scrollWidth));     // STA-14: phones start at the latest month
  if (statTab === "money" && $("#phchart") && Math.abs($("#phchart").clientWidth - phW) > 8) drawPriceChart();
}
document.querySelectorAll("#stattabs [data-st]").forEach((b) => (b.onclick = () => { statTab = b.dataset.st; setPref("statTab", statTab); applyStatTab(); window.scrollTo(0, 0); }));
applyStatTab();
// price history of one line: one line through the delivery prices, the line price as a dashed reference
let phSel = 0, phW = 0, phT;
addEventListener("resize", () => { clearTimeout(phT); phT = setTimeout(() => { const w = $("#phchart")?.clientWidth; if (w && Math.abs(w - phW) > 8) drawPriceChart(); }, 150); });
function drawPriceChart() {
  const h = statsData?.price_history?.[phSel] || statsData?.price_history?.[0], el = $("#phchart"); if (!h || !el) return;
  // F13: spools and refills are two lines, so a cheaper refill does not look like a price drop
  const series = [{ key: "spool", name: L("Spool"), pts: h.points || [] }, { key: "refill", name: L("Refill"), pts: h.refill_points || [] }].filter((s) => s.pts.length);
  // drawn at its real width (a fixed viewBox stretched the text and dots on wide screens)
  const all = series.flatMap((s) => s.pts), W = Math.max(280, Math.round(el.clientWidth || 640)), H = 200, pl = 48, pr = 12, pt = 12, pb = 28;
  const t = (d) => new Date(d + "T12:00").getTime(), days = all.map((p) => t(p.day)), t0 = Math.min(...days), t1 = Math.max(...days);
  const vals = all.map((p) => p.price).concat(h.line_price != null ? [h.line_price] : []);
  let lo = Math.min(...vals), hi = Math.max(...vals); const pad = Math.max(1, (hi - lo) * 0.15); lo = Math.max(0, Math.floor(lo - pad)); hi = Math.ceil(hi + pad);
  const x = (d) => pl + (t1 === t0 ? (W - pl - pr) / 2 : (t(d) - t0) / (t1 - t0) * (W - pl - pr)), y = (v) => pt + (hi - v) / (hi - lo || 1) * (H - pt - pb);
  const ticks = [lo, (lo + hi) / 2, hi];
  const cur = CUR();
  const first = all.reduce((a, p) => (t(p.day) < t(a.day) ? p : a)), last = all.reduce((a, p) => (t(p.day) > t(a.day) ? p : a));
  const rows = series.flatMap((s) => s.pts.map((p) => ({ ...p, kind: s.name }))).sort((a, b) => t(a.day) - t(b.day));
  phW = W;
  el.innerHTML = `${series.length > 1 ? `<div class="phlegend">${series.map((s) => `<span class="ph-${s.key}"><i></i>${esc(s.name)}</span>`).join("")}</div>` : ""}<svg class="phsvg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(L("Price history"))} ${esc(h.line)}">
    ${ticks.map((v) => `<line class="phgrid" x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}"/><text class="phax" x="${pl - 6}" y="${y(v) + 4}" text-anchor="end">${Math.round(v)} ${esc(cur)}</text>`).join("")}
    ${h.line_price != null ? `<line class="phref" x1="${pl}" x2="${W - pr}" y1="${y(h.line_price)}" y2="${y(h.line_price)}"/><text class="phax" x="${W - pr}" y="${y(h.line_price) - 5}" text-anchor="end">${esc(L("Line price"))} ${esc(money(h.line_price))}</text>` : ""}
    ${series.map((s, si) => `<g class="ph-${s.key}">${s.pts.length > 1 ? `<polyline class="phline" points="${s.pts.map((p) => `${x(p.day)},${y(p.price)}`).join(" ")}"/>` : ""}
      ${s.pts.map((p, i) => `<g class="phpt" data-s="${si}" data-i="${i}"><circle class="phhit" cx="${x(p.day)}" cy="${y(p.price)}" r="14"/><circle class="phdot" cx="${x(p.day)}" cy="${y(p.price)}" r="4.5"/></g>`).join("")}</g>`).join("")}
    <text class="phax" x="${pl}" y="${H - 8}">${esc(dateShort(first.day))}</text><text class="phax" x="${W - pr}" y="${H - 8}" text-anchor="end">${esc(dateShort(last.day))}</text>
  </svg><div class="phtip" hidden></div>
  <details class="phtable"><summary>${L("As a table")}</summary><table><tr><th>${L("Delivery")}</th>${series.length > 1 ? `<th></th>` : ""}<th>${L("Spools")}</th><th>${L("Price")}</th></tr>${rows.map((p) => `<tr><td>${esc(dateShort(p.day))}</td>${series.length > 1 ? `<td>${esc(p.kind)}</td>` : ""}<td>${p.spools}</td><td>${esc(money(p.price))}</td></tr>`).join("")}</table></details>`;
  const tip = el.querySelector(".phtip"), svg = el.querySelector("svg");
  el.querySelectorAll(".phpt").forEach((g) => {
    const show = () => {
      const s = series[+g.dataset.s], p = s.pts[+g.dataset.i], r = svg.getBoundingClientRect(), k = r.width / W;
      tip.innerHTML = `<b>${esc(money(p.price))}</b>${series.length > 1 ? ` · ${esc(s.name)}` : ""}<br><span class="sub">${esc(dateShort(p.day))} · ${esc(Lp(p.spools, "{0} spool", "{0} spools"))}</span>`;
      tip.hidden = false; tip.style.left = `${x(p.day) * k}px`; tip.style.top = `${y(p.price) * k}px`;
      el.querySelectorAll(".phpt").forEach((o) => o.classList.toggle("on", o === g));
    };
    g.addEventListener("pointerenter", show); g.addEventListener("click", show);
    g.addEventListener("pointerleave", () => { tip.hidden = true; g.classList.remove("on"); });
  });
}
// print archive (archive.py): the files of recorded prints, to print them again or open them in Bambu Studio
let arcData = null;
const fileStem = (n) => String(n || "").replace(/(\.gcode)?\.3mf$/i, "");
const fmtSize = (b) => b >= 2 ** 30 ? L("{0} GB", (b / 2 ** 30).toLocaleString(LOCALE, { maximumFractionDigits: 1 }))
  : b >= 2 ** 20 ? L("{0} MB", Math.round(b / 2 ** 20).toLocaleString(LOCALE)) : L("{0} KB", Math.max(1, Math.round((b || 0) / 2 ** 10)).toLocaleString(LOCALE));
async function loadArchive() {
  try { arcData = await api("api/archive"); } catch (e) { arcData = null; }
  drawArchive(); drawPrintBtns();
  if ($("#arcuse")) $("#arcuse").textContent = arcData ? L("{0} of {1} used", fmtSize(arcData.bytes), fmtSize(arcData.limit)) : "";
}
function drawArchive() {
  const box = $("#arclist"); if (!box) return;
  const d = arcData, fs = d?.files || [];
  box.innerHTML = fs.map((f) => {
    const pl = f.plates || [];
    const sub = [String(f.model || "").replace(/^Bambu Lab /, ""), pl.length > 1 ? Lp(pl.length, "{0} plate", "{0} plates") : pl[0] ? gkg(pl[0].grams) : "",
      f.prints ? Lp(f.prints, "printed once", "printed {0} times") : "", dateShort(f.last || f.used)].filter(Boolean).map(esc).join(" · ");
    return `<li class="prow" data-arc="${esc(f.sha)}" tabindex="0"><img class="pthumb" src="api/archive/${esc(f.sha)}/thumb" loading="lazy" alt=""><span class="grow">${esc(fileStem(f.name))}<span class="sub">${sub}</span></span>${CHEV}</li>`;
  }).join("") || `<li class="sub">${esc(d?.on === false ? L("Keeping print files is off (Options › Printer).") : L("No print files yet: PixxelSpool keeps the file of every print from now on."))}</li>`;
  $("#arcnote").textContent = d && fs.length ? `${Lp(d.count, "{0} file", "{0} files")} · ${L("{0} of {1} used", fmtSize(d.bytes), fmtSize(d.limit))}` : "";
  $("#arcclear").closest(".actions").hidden = !fs.length;
  // ARC-11: a file without a plate picture gets the empty frame of the print rows, not a broken image
  box.querySelectorAll("img.pthumb").forEach((i) => (i.onerror = () => i.replaceWith(Object.assign(document.createElement("span"), { className: "pthumb none" }))));
  box.querySelectorAll("[data-arc]").forEach((li) => (li.onclick = li.onkeydown = (e) => {
    if (e.type === "keydown" && e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault(); printAgain(li.dataset.arc);
  }));
}
async function emptyArchive() {
  if (!await askConfirm(L("Remove all print files from the archive? Your prints and their pictures stay."), { ok: L("Empty archive"), danger: true })) return;
  try { await api("api/archive", { method: "DELETE" }); } catch (e) { toast(tr(e.message)); return; }
  toast(L("Archive emptied")); loadArchive(); loadCache();
}
$("#arcclear").onclick = emptyArchive;
// Options › System › Disk space: the 3D previews and the print files, how many and how big, each to delete
async function loadCache() {
  let d; try { d = await api("api/cache"); } catch (e) { return; }
  const use = (x) => x.count ? `${Lp(x.count, "{0} file", "{0} files")} · ${fmtSize(x.bytes).replace(" ", "\u00a0")}` : L("Empty");
  $("#cache3d").textContent = use(d.previews); $("#cache3dclear").disabled = !d.previews.count;
  $("#cachearc").textContent = use(d.archive); $("#cachearcclear").disabled = !d.archive.count;
}
$("#cache3dclear").onclick = async () => {
  if (!await askConfirm(L("Delete the 3D previews? They are made again when you open a print in 3D."), { ok: L("Delete") })) return;
  try { await api("api/cache/previews", { method: "DELETE" }); } catch (e) { toast(tr(e.message)); return; }
  toast(L("3D previews deleted")); loadCache();
};
$("#cachearcclear").onclick = emptyArchive;
function downloadArchived(sha) {
  const a = document.createElement("a"); a.href = `api/archive/${sha}/file`; a.download = ""; document.body.appendChild(a); a.click(); a.remove();
}
// "Print again": printer (only those that can print it now), plate, a slot for each filament (suggested: same
// material, closest color), bed leveling and timelapse; the build plate has to be empty
// 3D preview of a print (toolpath.py): every extruded path a thin box, drawn with WebGL2 (one instance per segment).
// Dragging turns it, pinching or the wheel zooms, two fingers or the right mouse button move it, a double click
// resets the view; the slider shows the print up to a layer. viewer3d(box) → { load(url), dispose() }.
function viewer3d(box) {
  box.innerHTML = `<div class="v3d"><canvas tabindex="0" role="img" aria-label="${esc(L("3D view: drag to turn, scroll or pinch to zoom."))}"></canvas><p class="v3dmsg sub"></p></div>
    <div class="v3dbar" hidden><input type="range" min="1" step="1" aria-label="${esc(L("Layer"))}"><span class="sub"></span></div>`;
  const cv = box.querySelector("canvas"), msg = box.querySelector(".v3dmsg"), bar = box.querySelector(".v3dbar"), rng = bar.querySelector("input"), lab = bar.querySelector("span");
  // while loading: a small print head lays down layer after layer
  const LOAD = `<span class="v3dload" aria-hidden="true"><span class="v3dplate"></span><span class="v3dstack">${"<i></i>".repeat(7)}</span>
    <b><svg viewBox="0 0 14 17"><rect x="1" y="0" width="12" height="7.5" rx="2.2" fill="currentColor"/><rect x="4" y="7" width="6" height="3" fill="currentColor" opacity=".8"/><path d="M4.3 10h5.4l-1.9 6.2H6.2z" fill="currentColor"/></svg></b></span>`;
  const say = (t, busy) => { msg.innerHTML = t ? `${busy ? LOAD : ""}<span>${esc(t)}</span>` : ""; msg.hidden = !t; };
  const gl = cv.getContext("webgl2", { antialias: true });
  if (!gl) { say(L("This browser cannot show the 3D view.")); return { load() {}, dispose() {} }; }
  const shader = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const program = (vs, fs) => {
    const p = gl.createProgram(); gl.attachShader(p, shader(gl.VERTEX_SHADER, vs)); gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  };
  // corner of the box: along (0 start, 1 end), side (-1/1), up (0 bottom, 1 top), face (0 top, 1 side, 2 bottom, 3 end)
  const P = program(`#version 300 es
    layout(location=0) in vec4 c; layout(location=1) in vec4 s; layout(location=2) in vec2 zl; layout(location=3) in vec4 m;
    uniform mat4 mvp; uniform mat3 rot; uniform vec2 org; uniform vec3 cols[32];
    out vec3 col; out vec3 nrm;
    void main() {
      vec2 a = s.xy * .01 + org, b = s.zw * .01 + org, d = b - a;
      float l = length(d); d = l > 1e-5 ? d / l : vec2(1., 0.);
      vec2 n = vec2(-d.y, d.x);
      float w = max(m.x, 10.) * .01, h = max(m.y, 4.) * .01;
      vec2 p = mix(a - d * w * .5, b + d * w * .5, c.x) + n * c.y * w * .5;
      vec3 N = c.w < .5 ? vec3(0., 0., 1.) : c.w < 1.5 ? vec3(n * c.y, 0.) : c.w < 2.5 ? vec3(0., 0., -1.) : vec3(d * (c.x * 2. - 1.), 0.);
      nrm = rot * N; col = cols[int(min(m.z, 31.))];
      gl_Position = mvp * vec4(p, zl.x * .01 - h + c.z * h, 1.);
    }`, `#version 300 es
    precision mediump float; in vec3 col; in vec3 nrm; out vec4 o;
    void main() {
      vec3 N = normalize(nrm), L = normalize(vec3(-.35, .55, .75));
      float dif = max(dot(N, L), 0.), spec = pow(max(dot(reflect(-L, N), vec3(0., 0., 1.)), 0.), 24.);
      o = vec4((.08 + .92 * col) * (.32 + .68 * dif) + .12 * spec, 1.);
    }`);
  const G = program(`#version 300 es
    layout(location=0) in vec3 p; uniform mat4 mvp; void main() { gl_Position = mvp * vec4(p, 1.); }`, `#version 300 es
    precision mediump float; uniform vec4 k; out vec4 o; void main() { o = k; }`);
  const u = (p, n) => gl.getUniformLocation(p, n);
  const uP = { mvp: u(P, "mvp"), rot: u(P, "rot"), org: u(P, "org"), cols: u(P, "cols") }, uG = { mvp: u(G, "mvp"), k: u(G, "k") };
  const T = [], I = [];
  const face = (w, pts) => { const b = T.length / 4; pts.forEach((q) => T.push(q[0], q[1], q[2], w)); I.push(b, b + 1, b + 2, b, b + 2, b + 3); };
  face(0, [[0, -1, 1], [1, -1, 1], [1, 1, 1], [0, 1, 1]]);
  face(1, [[0, -1, 0], [1, -1, 0], [1, -1, 1], [0, -1, 1]]);
  face(1, [[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]]);
  face(2, [[0, -1, 0], [1, -1, 0], [1, 1, 0], [0, 1, 0]]);
  face(3, [[0, -1, 0], [0, 1, 0], [0, 1, 1], [0, -1, 1]]);
  face(3, [[1, -1, 0], [1, 1, 0], [1, 1, 1], [1, -1, 1]]);
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(T), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint8Array(I), gl.STATIC_DRAW);
  const segs = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, segs);
  [[1, 4, gl.UNSIGNED_SHORT, 0], [2, 2, gl.UNSIGNED_SHORT, 8], [3, 4, gl.UNSIGNED_BYTE, 12]].forEach(([loc, n, type, off]) => {
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, n, type, false, 16, off); gl.vertexAttribDivisor(loc, 1);
  });
  const gvao = gl.createVertexArray(), grid = gl.createBuffer(); gl.bindVertexArray(gvao);
  gl.bindBuffer(gl.ARRAY_BUFFER, grid); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };
  const mul = (a, b) => { const o = []; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k]; o[i * 4 + j] = s; } return o; };
  const FOV = 0.6;
  let head = null, upto = 0, gridN = 0, cols = new Float32Array(96), raf = 0, token = 0, dead = false;
  const cam = { t: [0, 0, 0], d: 100, yaw: -2.1, pitch: 0.55, r: 50 };
  const reset = () => {
    const b = head?.box; if (!b) return;
    cam.t = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2];
    cam.r = Math.max(5, Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) / 2);
    cam.d = cam.r / Math.sin(FOV / 2) * 1.05; cam.yaw = -2.1; cam.pitch = 0.55;
  };
  const view = () => {
    const cp = Math.cos(cam.pitch), e = [cam.t[0] + cam.d * cp * Math.cos(cam.yaw), cam.t[1] + cam.d * cp * Math.sin(cam.yaw), cam.t[2] + cam.d * Math.sin(cam.pitch)];
    const z = unit(sub(e, cam.t)), x = unit(cross([0, 0, 1], z)), y = cross(z, x);
    return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1];
  };
  const render = () => {
    raf = 0; if (dead) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2), w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
    if (!w || !h) return;
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!head?.count) return;
    const v = view(), n = cam.d * 0.02, f = cam.d + cam.r * 6, t = 1 / Math.tan(FOV / 2);
    const mvp = mul([t * h / w, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0], v);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(G); gl.uniformMatrix4fv(uG.mvp, false, mvp);
    const ink = getComputedStyle(box).color.match(/\d+(\.\d+)?/g)?.map(Number) || [128, 128, 128];
    gl.uniform4f(uG.k, ink[0] / 255, ink[1] / 255, ink[2] / 255, 0.16);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(gvao); gl.drawArrays(gl.LINES, 0, gridN); gl.disable(gl.BLEND);
    gl.useProgram(P); gl.uniformMatrix4fv(uP.mvp, false, mvp);
    gl.uniformMatrix3fv(uP.rot, false, [v[0], v[1], v[2], v[4], v[5], v[6], v[8], v[9], v[10]]);
    gl.uniform2f(uP.org, head.origin[0], head.origin[1]); gl.uniform3fv(uP.cols, cols);
    gl.bindVertexArray(vao); gl.drawElementsInstanced(gl.TRIANGLES, 36, gl.UNSIGNED_BYTE, 0, upto);
    gl.bindVertexArray(null);
  };
  const draw = () => { if (!raf && !dead) raf = requestAnimationFrame(render); };
  const showLayer = (k) => {
    const ls = head.layers; k = Math.max(1, Math.min(ls.length, k)); rng.value = k; upto = ls[k - 1] || 0;
    const z = head.z?.[k - 1];
    lab.textContent = L("Layer {0}/{1}", k, ls.length) + (z != null ? ` · ${nfix(z, 2)} mm` : "");
    draw();
  };
  rng.oninput = () => showLayer(+rng.value);
  const ro = new ResizeObserver(draw); ro.observe(cv);
  // turning, zooming and moving: pointers on the canvas, wheel, keys
  const pts = new Map();
  const pan = (dx, dy) => {
    const v = view(), s = cam.d * 2 * Math.tan(FOV / 2) / (cv.clientHeight || 1);
    for (let i = 0; i < 3; i++) cam.t[i] += (-dx * v[i * 4] + dy * v[i * 4 + 1]) * s;
  };
  const zoom = (k) => { cam.d = Math.max(cam.r * 0.05, Math.min(cam.r * 12, cam.d * k)); };
  cv.onpointerdown = (e) => { cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY, pan: e.button === 2 || e.shiftKey || e.ctrlKey || e.metaKey }); };
  cv.onpointermove = (e) => {
    const p = pts.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (pts.size === 1) {
      if (p.pan) pan(dx, dy); else { cam.yaw -= dx * 0.008; cam.pitch = Math.max(-1.5, Math.min(1.5, cam.pitch + dy * 0.008)); }
    } else {
      const o = [...pts].find(([id]) => id !== e.pointerId)[1];
      const d0 = Math.hypot(p.x - o.x, p.y - o.y), d1 = Math.hypot(e.clientX - o.x, e.clientY - o.y);
      if (d0 > 0 && d1 > 0) zoom(d0 / d1);
      pan(dx / 2, dy / 2);
    }
    p.x = e.clientX; p.y = e.clientY; draw();
  };
  cv.onpointerup = cv.onpointercancel = (e) => pts.delete(e.pointerId);
  cv.oncontextmenu = (e) => e.preventDefault();
  cv.ondblclick = () => { reset(); draw(); };
  cv.addEventListener("wheel", (e) => { e.preventDefault(); zoom(Math.exp(e.deltaY * (e.deltaMode ? 0.12 : 0.0035))); draw(); }, { passive: false });
  cv.onkeydown = (e) => {
    const k = { ArrowLeft: () => (cam.yaw += 0.15), ArrowRight: () => (cam.yaw -= 0.15), ArrowUp: () => (cam.pitch = Math.min(1.5, cam.pitch + 0.15)),
      ArrowDown: () => (cam.pitch = Math.max(-1.5, cam.pitch - 0.15)), "+": () => zoom(0.75), "=": () => zoom(0.75), "-": () => zoom(1.33), 0: reset }[e.key];
    if (k) { e.preventDefault(); e.stopPropagation(); k(); draw(); }
  };
  async function load(url) {
    const my = ++token; head = null; bar.hidden = true; say(L("Loading the 3D view …"), true); draw();
    const slow = setTimeout(() => { if (my === token && !head) msg.insertAdjacentHTML("beforeend", `<small class="v3dslow">${esc(L("Big prints take a moment the first time."))}</small>`); }, 5000);
    try {
      const gz = typeof DecompressionStream === "function";
      const res = await fetch(url + (url.includes("?") ? "&" : "?") + (gz ? "gz=1" : "gz=0"));
      if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(tr(d.error || d.detail || "") || L("The 3D view could not be loaded.")); }
      const buf = gz ? await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer() : await res.arrayBuffer();
      if (my !== token || dead) return;
      const hl = new DataView(buf).getUint32(0, true), hd = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl)));
      if (!hd.count) { say(L("No paths found in this print file.")); return; }
      gl.bindBuffer(gl.ARRAY_BUFFER, segs); gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(buf, 4 + hl), gl.STATIC_DRAW);
      cols = new Float32Array(96).fill(0.6);
      (hd.colors || []).slice(0, 32).forEach((c, i) => { const m = /^#?([0-9a-f]{6})/i.exec(c || ""); if (m) for (let j = 0; j < 3; j++) cols[i * 3 + j] = parseInt(m[1].slice(j * 2, j * 2 + 2), 16) / 255; });
      // the grid under the print: every 10 mm, a little past it
      const b = hd.box, g = [], x0 = Math.floor((b[0] - 10) / 10) * 10, x1 = Math.ceil((b[3] + 10) / 10) * 10, y0 = Math.floor((b[1] - 10) / 10) * 10, y1 = Math.ceil((b[4] + 10) / 10) * 10;
      for (let x = x0; x <= x1; x += 10) g.push(x, y0, -0.05, x, y1, -0.05);
      for (let y = y0; y <= y1; y += 10) g.push(x0, y, -0.05, x1, y, -0.05);
      gl.bindBuffer(gl.ARRAY_BUFFER, grid); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(g), gl.STATIC_DRAW); gridN = g.length / 3;
      head = hd; reset(); say("");
      rng.max = hd.layers.length; bar.hidden = hd.layers.length < 2; showLayer(hd.layers.length);
    } catch (e) { if (my === token && !dead) say(e.message || L("The 3D view could not be loaded.")); }
    finally { clearTimeout(slow); }
  }
  return { load, dispose() { dead = true; token++; ro.disconnect(); gl.getExtension("WEBGL_lose_context")?.loseContext(); } };
}
// the picture of a print with the "3D" switch: the print turns in 3D instead (viewer3d). st keeps the switch and the
// viewer while a card is drawn again; bind3d again with another url (plate) loads that one
const shot3d = (alt, src) => `<div class="pshot">${src ? `<img data-shotimg src="${src}" alt="${esc(alt)}">` : ""}<div class="v3dhost" hidden></div>
  <button class="v3dbtn" data-v3d aria-pressed="false" aria-label="${esc(L("Show in 3D"))}">3D</button></div>`;
function bind3d(shot, st, url) {
  const host = shot.querySelector(".v3dhost"), btn = shot.querySelector("[data-v3d]");
  if (st.v3dEl && st.v3dEl !== host) host.replaceWith(st.v3dEl);
  const show = () => {
    const h = st.v3dEl || host;
    shot.classList.toggle("is3d", !!st.d3); btn.setAttribute("aria-pressed", String(!!st.d3)); h.hidden = !st.d3;
    if (!st.d3) return;
    if (!st.v3d) { st.v3d = viewer3d(h); st.v3dEl = h; }
    if (st.v3dUrl !== url) { st.v3dUrl = url; st.v3d.load(url); }
  };
  btn.onclick = (e) => { e.stopPropagation(); st.d3 = !st.d3; show(); };
  show();
}
async function printAgain(sha, pre = {}) {
  let plan; try { plan = await api(`api/archive/${sha}/plan`); } catch (e) { toast(tr(e.message)); return; }
  const can = plan.printers.filter((p) => !p.why), plates = plan.plates || [];
  const st = { printer: (can.find((p) => p.name === pre.printer) || can[0])?.id || "", plate: plates.some((x) => x.plate === pre.plate) ? pre.plate : plates[0]?.plate,
    slots: {}, level: true, lapse: false, empty: false };
  const name = fileStem(plan.name);
  let closed = false;
  const pr = ask(`<div class="reprint">${shot3d(name, "")}<div data-rpbody></div><p class="sub dnote" data-rpmsg role="status" hidden></p></div>`,
    { block: true, title: name, ok: L("Start print"), cls: "reprintdlg", extra: [{ label: L("Download"), value: "dl" }, { label: L("Remove"), value: "rm", danger: true }], before: () => send() });
  const dlg = [...document.querySelectorAll(".reprintdlg")].pop(), body = dlg.querySelector("[data-rpbody]"), okBtn = dlg.querySelector("[data-dok]");
  const pl = () => plates.find((x) => x.plate === st.plate), prn = () => plan.printers.find((x) => x.id === st.printer);
  const ready = () => { okBtn.disabled = st.busy || !prn() || !st.empty || (pl()?.filaments || []).some((fe) => st.slots[fe.id] === "" || st.slots[fe.id] == null); };
  const slotOf = (p, gid) => p?.slots.find((x) => String(x.gid) === String(gid));
  // ARC-2: the same material as the server takes it (archive._same_type): PLA fits PLA Matte, PLA Matte not PLA Silk
  const sameType = (a, b) => { const x = String(a || "").toUpperCase().replace(/-/g, " ").split(/\s+/).filter(Boolean), y = String(b || "").toUpperCase().replace(/-/g, " ").split(/\s+/).filter(Boolean);
    return !!(x.length && y.length && x[0] === y[0] && (x.length === 1 || y.length === 1 || x.join(" ") === y.join(" "))); };
  const msg = dlg.querySelector("[data-rpmsg]"), say = (t, err) => { msg.textContent = t || ""; msg.hidden = !t; msg.className = err ? "msg err" : "sub dnote"; msg.setAttribute("role", err ? "alert" : "status"); };
  // ARC-3: sent while the dialog stays open; a failure stays in it with everything chosen, for another try
  const send = async () => {
    const p = prn(), fils = pl()?.filaments || [], other = [], twice = new Map();
    for (const fe of fils) {
      const s = slotOf(p, st.slots[fe.id]); if (!s) continue;
      if (!sameType(fe.type, s.type)) other.push(`${fe.type} → ${tr(s.name)} (${s.type})`);
      twice.set(s.gid, [...(twice.get(s.gid) || []), fe]);
    }
    const shared = [...twice].filter(([, fs]) => new Set(fs.map((fe) => fe.color)).size > 1).map(([gid]) => tr(slotOf(p, gid).name));
    if (other.length || shared.length) {
      const sep = ", ", oth = other.join(sep), shr = shared.join(sep);
      const t = [other.length ? L("Another material than the print file asks for: {0}.", oth) : "",
        shared.length ? L("Several colors print from one slot: {0}.", shr) : ""].filter(Boolean).join(" ");
      if (!await askConfirm(t, { title: L("Start the print anyway?"), ok: L("Start print"), warn: true })) return false;
    }
    st.busy = true; say(L("Sending the file to the printer …"));
    try {
      await api(`api/archive/${sha}/print`, { method: "POST", body: { printer: st.printer, plate: st.plate, slots: st.slots, bed_leveling: st.level, timelapse: st.lapse, force: other.length > 0 } });
    } catch (e) {
      st.busy = false; say(tr(e.message), true); ready();
      if (closed) toast(tr(e.message), null, 10000);
      return false;
    }
    st.busy = false; say("");
    if (closed) { toast(L("Print started")); loadArchive(); }
    return true;
  };
  const slotSw = (p, gid) => { const s = p.slots.find((x) => String(x.gid) === String(gid)); return s ? sw(s.color) : sw("transparent", "none"); };
  // the picture, or the print in 3D, of the chosen plate
  const shot = dlg.querySelector(".pshot");
  shot.insertAdjacentHTML("afterbegin", `<img data-shotimg alt="${esc(name)}">`);
  { const im = shot.querySelector("[data-shotimg]"); im.onerror = () => { im.hidden = true; }; im.onload = () => { im.hidden = false; }; }      // ARC-11
  const draw = () => {
    const p = prn(), plate = pl(), pick = (p?.pick || {})[st.plate] || {};
    shot.querySelector("[data-shotimg]").src = `api/archive/${sha}/thumb?plate=${st.plate}&big=1`;
    bind3d(shot, st, `api/archive/${sha}/toolpath?plate=${st.plate}`);
    for (const fe of plate?.filaments || []) if (!(fe.id in st.slots)) st.slots[fe.id] = pick[fe.id] ?? "";
    // ARC-4: the reason of the printer the file was sliced for, not of the first one
    const fit = plan.printers.find((x) => x.why !== "Sliced for another printer model") || plan.printers[0];
    const why = !plan.printers.length ? L("No printer is set up.") : !p ? tr(fit.why) : "";
    body.innerHTML = `<p class="sub">${esc([String(plan.model || "").replace(/^Bambu Lab /, ""), plate ? gkg(plate.grams) : "", plate?.minutes ? fmtMin(plate.minutes) : ""].filter(Boolean).join(" · "))}</p>
      ${plan.printers.length > 1 ? `<div class="optrow"><span>${L("Printer")}</span><select data-rp="printer">${plan.printers.map((x) => `<option value="${esc(x.id)}"${x.why ? " disabled" : ""}${x.id === (st.printer || fit.id) ? " selected" : ""}>${esc(x.name)}${x.why ? " – " + esc(tr(x.why)) : ""}</option>`).join("")}</select></div>` : ""}
      ${plates.length > 1 ? `<div class="optrow"><span>${L("Plate")}</span><select data-rp="plate">${plates.map((x) => `<option value="${x.plate}"${x.plate === st.plate ? " selected" : ""}>${esc(L("Plate {0}", x.plate))} · ${esc(gkg(x.grams))}</option>`).join("")}</select></div>` : ""}
      ${!why && plan.model && !p.model ? `<p class="sub dnote">${esc(L("PixxelSpool does not know the model of this printer: check that the file was sliced for it."))}</p>` : ""}
      ${why ? `<p class="sub dnote">${esc(why)}</p>` : `<h4 class="rsec">${L("Filaments")}</h4>
      ${(plate?.filaments || []).map((fe) => `<div class="optrow rpfil">${sw(fe.color)}<span class="rpname">${esc(fe.type)} <span class="sub">${esc(gkg(fe.grams))}</span></span><span data-rpsw="${fe.id}">${slotSw(p, st.slots[fe.id])}</span>
        <select data-rpslot="${fe.id}" aria-label="${esc(L("Slot"))}"><option value="">${L("Choose slot")}</option>${p.slots.map((s) => `<option value="${s.gid}"${String(st.slots[fe.id]) === String(s.gid) ? " selected" : ""}>${esc(tr(s.name))} · ${esc(s.label || s.type)}${!sameType(fe.type, s.type) ? " – " + esc(L("other material")) : ""}</option>`).join("")}</select></div>`).join("")}
      <div class="optrow"><span>${L("Bed leveling")}</span><label class="tgl"><input type="checkbox" role="switch" data-rp="level"${st.level ? " checked" : ""} aria-label="${esc(L("Bed leveling"))}"><span class="tglui" aria-hidden="true"></span></label></div>
      <div class="optrow"><span>${L("Timelapse")}</span><label class="tgl"><input type="checkbox" role="switch" data-rp="lapse"${st.lapse ? " checked" : ""} aria-label="${esc(L("Timelapse"))}"><span class="tglui" aria-hidden="true"></span></label></div>
      <label class="check"><input type="checkbox" data-rp="empty"${st.empty ? " checked" : ""}> ${L("The build plate is empty")}</label>`}`;
    ready();
  };
  body.onchange = (e) => {
    const t = e.target, k = t.dataset.rp;
    if (k === "printer") { st.printer = t.value; st.slots = {}; return draw(); }
    if (k === "plate") { st.plate = +t.value; st.slots = {}; return draw(); }
    if (k === "level") st.level = t.checked; else if (k === "lapse") st.lapse = t.checked; else if (k === "empty") st.empty = t.checked;
    else if (t.dataset.rpslot) { st.slots[t.dataset.rpslot] = t.value === "" ? "" : +t.value; body.querySelector(`[data-rpsw="${t.dataset.rpslot}"]`).innerHTML = slotSw(prn(), t.value); }
    ready();
  };
  draw();
  const v = await pr; closed = true;
  st.v3d?.dispose();
  if (v === "dl") return downloadArchived(sha);
  if (v === "rm") {
    if (!await askConfirm(L("Remove “{0}” from the archive? The print and its picture stay in the statistics.", name), { ok: L("Remove"), danger: true })) return;
    try { await api(`api/archive/${sha}`, { method: "DELETE" }); } catch (e) { toast(tr(e.message)); return; }
    toast(L("Removed")); loadArchive(); if (printSheet?.p.archive === sha) { printSheet.p.archive = null; drawPrintSheet(); }
    return;
  }
  if (v !== true) return;
  toast(L("Print started")); loadArchive();
}
// one recorded print; a click opens the filaments it used with grams and cost (detail rows from stats.py)
// the plate picture from the print file (stats.save_thumb); without one an empty frame keeps the rows aligned
const printThumb = (p) => p.thumb ? `<img class="pthumb" src="api/prints/${p.id}/thumb" loading="lazy" alt="">` : `<span class="pthumb none" aria-hidden="true"></span>`;
const printLi = (p, withPrinter) => `<li data-print="${p.id}" class="prow" tabindex="0" aria-expanded="false">${printThumb(p)}<span class="grow">${esc(p.name || L("Print job"))}<span class="sub">${esc(dateShort(p.ts))}${withPrinter && p.printer ? " · " + esc(p.printer) : ""}${p.state === "failed" ? " · " + L("cancelled") : ""}${p.project ? ` · <span class="pprojtag">${esc(p.project)}</span>` : ""}</span></span>`
  + `<b${!p.grams ? ` title="${esc(L("No amounts were read from the print file"))}"` : ""}>${p.grams ? gkg(p.grams) : "–"}</b><span class="pcost">${p.cost != null ? money(p.cost) : "–"}</span>${CHEV}</li>`;   // the card has rename and remove
function bindPrintRows(box, list) {
  box.querySelectorAll("ul.prints li.prow").forEach((li) => (li.onclick = li.onkeydown = (e) => {
    if (e.target.closest("button")) return;
    if (e.type === "keydown" && e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    const p = (list || statsData?.prints || []).find((x) => x.id === +li.dataset.print); if (!p) return;
    openPrintSheet(p, list, li);
  }));
}
// the new print card: head with the printer, "Add amounts" / "Change amounts", usage and cost as tiles,
// project and the filaments as a list (tap = that spool); rename and remove in the "…" menu
const PRINTER_ICO = `<span class="dicon"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="2.5"/><path d="M7 8h10M9 8v4h6V8M7 17h10"/></svg></span>`;
let printSheet = null;
// the picture of the printer that printed it (as in the printer card); prints without a name belong to the first printer
function printIcon(p) {
  const ps = printerData?.printers || [], pr = ps.find((x) => x.printer_name === p.printer) || (!p.printer || ps.length === 1 ? ps[0] : null);
  return pr ? `<span class="dicon dpic">${printerPic(pr)}</span>` : PRINTER_ICO;
}
function openPrintSheet(p, list, li) {
  closePrintSheet();
  const wrap = document.createElement("div"); wrap.className = "dlgwrap";
  wrap.innerHTML = `<div class="dlg detsheet printsheet" role="dialog" aria-modal="true"></div>`;
  document.body.append(wrap);
  printSheet = { p, list, li, el: wrap, prev: document.activeElement };
  wrap.onclick = (e) => { if (e.target === wrap) return closePrintSheet(); const b = e.target.closest("[data-ps]"); if (b && !b.disabled) printSheetAct(b); };
  wrap.onkeydown = (e) => { if (e.key === "Enter" && e.target.matches("[data-pproj]")) printSheetAct(e.target); };
  // Escape on the document: redrawing the sheet (rename, save) takes the focus out of it
  printSheet.key = (e) => { if (e.key === "Escape" && !e.target.closest?.(".ueditor") && [...document.querySelectorAll(".dlgwrap")].pop() === wrap) { e.preventDefault(); e.stopPropagation(); closePrintSheet(); } };
  document.addEventListener("keydown", printSheet.key, true);
  drawPrintSheet();
  requestAnimationFrame(() => wrap.classList.add("in"));
  wrap.querySelector(".sheetx")?.focus();
}
function closePrintSheet() {
  const ps = printSheet; if (!ps) return; printSheet = null;
  document.removeEventListener("keydown", ps.key, true);
  ps.v3d?.dispose();
  ps.el.classList.remove("in"); setTimeout(() => ps.el.remove(), 180);
  if (ps.prev?.isConnected) ps.prev.focus?.();
}
function drawPrintSheet() {
  const ps = printSheet; if (!ps) return;
  const p = ps.p, rows = (p.detail || []).filter((x) => x.grams > 0);
  const names = [...new Set((statsData?.projects || []).map((x) => x.name))];
  const more = [`<button data-ps="rename">${L("Rename")}</button>`, p.archive ? `<button data-ps="download">${L("Download print file")}</button>` : "",
    `<button class="danger" data-ps="delete">${L("Remove print")}</button>`].filter(Boolean);
  const main = [`<button class="${rows.length || p.archive ? "" : "primary"}" data-ps="usage">${rows.length ? L("Change amounts") : L("Add amounts")}</button>`,
    p.archive ? `<button class="primary" data-ps="again">${L("Print again")}</button>` : ""];
  const fil = rows.map((x) => detRow(`${x.line ? sw(x) : sw("transparent", "none")}<span>${x.line ? `${esc(x.line)} ${esc(cname(x))}` : esc(L("Unknown spool"))}${x.slot ? `<span class="sub">${esc(tr(x.slot))}</span>` : ""}</span>`,
    `${gkg(x.grams)}<span class="sub">${x.cost != null ? money(x.cost) : esc(L("no price"))}</span>`, x.spool_id && x.line ? { mark: "chev", attr: `data-ps="spool" data-id="${x.spool_id}" title="${esc(L("Show in storage"))}"` } : {}));
  ps.el.querySelector(".dlg").innerHTML = `<button class="sheetx" data-ps="close" aria-label="${esc(L("Close"))}">×</button>
    ${detHead(printIcon(p), esc(p.name || L("Print job")), [p.printer, dateTimeShort(p.ts)].filter(Boolean).map(esc).join(" · "))}
    ${detMain(main, more)}
    <div class="psbody">${p.archive ? shot3d(p.name || L("Print job"), p.thumb ? `api/prints/${p.id}/thumb?big=1` : `api/archive/${p.archive}/thumb?plate=${p.plate || 0}&big=1`)
      : p.thumb ? `<div class="pshot"><img src="api/prints/${p.id}/thumb?big=1" alt="${esc(p.name || L("Print job"))}"></div>` : ""}
    <div class="psinfo"><div class="psedit"></div>
    ${detTiles(detTile(L("Usage"), p.grams ? gkg(p.grams) : "–"),
      detTile(L("Costs"), p.cost != null ? money(p.cost) : "–", { foot: p.cost == null && p.grams ? esc(L("no price")) : "" }))}
    ${detList([
      detRow(L("Status"), p.state === "failed" ? `<span class="badge warn">${L("cancelled")}</span>` : `<span class="badge ok">${L("Finished")}</span>`),
      `<div class="drow pprojrow"><dt>${L("Project")}</dt><dd><input data-pproj list="projnames" value="${esc(p.project || "")}" placeholder="${esc(L("e.g. Gift for Sam"))}" maxlength="80" autocomplete="off" aria-label="${esc(L("Project"))}">
        <datalist id="projnames">${names.map((n) => `<option value="${esc(n)}">`).join("")}</datalist><button class="small" data-ps="project">${L("Save")}</button></dd></div>`,
    ])}
    ${rows.length ? `${p.note === "hand" ? `<p class="sub dnote">${L("Amounts entered by hand.")}</p>` : p.note === "copy" ? `<p class="sub dnote">${L("The print file could not be read: amounts taken from an earlier print of the same file.")}</p>` : ""}${detList(fil)}`
      : `<p class="sub dnote">${esc(p.grams ? L("The amount is not split among the spools.") : L("No amounts were read from the print file, so usage and cost are unknown."))}</p>`}</div></div>`;
  if (p.archive) bind3d(ps.el.querySelector(".pshot"), ps, `api/archive/${p.archive}/toolpath?plate=${p.plate || 0}`);
}
// after a change: the print as stored now (amounts, cost), and the row in the list behind the card
async function reloadPrint() {
  const ps = printSheet; if (!ps) return;
  try {
    const fresh = (await api(`api/prints?month=${String(ps.p.ts).slice(0, 7)}${printerQ()}`)).find((x) => x.id === ps.p.id);
    if (fresh) Object.assign(ps.p, fresh);
  } catch (e) {}
  const b = ps.li?.querySelector(":scope > b"), c = ps.li?.querySelector(":scope > .pcost");
  if (b) b.textContent = ps.p.grams ? gkg(ps.p.grams) : "–";
  if (c) c.textContent = ps.p.cost != null ? money(ps.p.cost) : "–";
  drawPrintSheet();
}
async function printSheetAct(b) {
  const ps = printSheet; if (!ps) return;
  const p = ps.p, a = b.dataset.ps || (b.matches("[data-pproj]") ? "project" : "");
  if (a === "close") return closePrintSheet();
  if (a === "again") return printAgain(p.archive, { printer: p.printer, plate: p.plate });
  if (a === "download") return downloadArchived(p.archive);
  if (a === "usage") {
    // while the editor is open its own Save is the only one: the big button and "…" would hide it
    const top = ps.el.querySelector(".dmain"); top.hidden = true;
    return usageEditor(ps.el.querySelector(".psedit"), p, ps.list, async () => { await reloadPrint(); loadStatsView(); }, () => { top.hidden = false; });
  }
  if (a === "rename") {
    if (!await savePrintName(p)) return;
    const t = ps.li?.querySelector(".grow"); if (t?.firstChild) t.firstChild.textContent = p.name || L("Print job");
    loadStatsView(); return drawPrintSheet();
  }
  if (a === "delete") {
    if (!await removePrint(p)) return;
    ps.li?.remove(); const i = ps.list?.indexOf(p); if (i >= 0) ps.list.splice(i, 1);
    closePrintSheet(); loadStatsView();
    return;
  }
  if (a === "project") {
    const inp = ps.el.querySelector("[data-pproj]"), v = inp.value.trim();
    try { await api(`api/prints/${p.id}`, { method: "PATCH", body: { project: v } }); } catch (err) { toast(tr(err.message)); return; }
    p.project = v || null; toast(L("Saved")); loadStatsView();
    return;
  }
  if (a === "spool") {
    let sp; try { sp = await api(`api/spools/${+b.dataset.id}`); } catch (err) { toast(tr(err.message)); return; }
    closePrintSheet(); document.querySelectorAll(".dlgwrap").forEach((w) => w.remove());
    showView("storage"); showSpool(sp);
  }
}
// F12: a print whose file could not be read gets its amounts by hand, or from the exported .gcode.3mf
function usageEditor(det, p, list, done, cancelled) {
  const spools = allSpools().filter((s) => s.status !== "empty" || (p.detail || []).some((d) => d.spool_id === s.id))
    .sort((a, b) => (b.ams_slot ? 1 : 0) - (a.ams_slot ? 1 : 0) || title(a).localeCompare(title(b)));
  const opt = (sel) => `<option value="">${esc(L("Choose spool …"))}</option>` + spools.map((s) => `<option value="${s.id}"${s.id === sel ? " selected" : ""}>${esc(title(s))}${s.ams_slot ? " · " + esc(amsWhere(s)) : s.slot_id ? " · " + esc(s.slot_id) : ""}</option>`).join("");
  const row = (sid, g) => `<div class="urow"><select>${opt(sid)}</select><input type="number" min="0" step="0.1" inputmode="decimal" value="${g == null ? "" : inW(Math.round(g * 10) / 10)}" placeholder="${WSYM()}" aria-label="${esc(L("Grams"))}"><span>${WSYM()}</span><button class="small" data-urm aria-label="${esc(L("Remove"))}">×</button></div>`;
  const start = (p.detail || []).filter((d) => d.grams > 0);
  const box = document.createElement("div"); box.className = "ueditor";
  box.innerHTML = `<p class="sub">${L("Which spools did this print use, and how many grams? Bambu Studio shows the grams after slicing; or load the exported .gcode.3mf.")}</p>
    <div class="urows">${(start.length ? start : [{}]).map((d) => row(d.spool_id, d.grams)).join("")}</div>
    <div class="row"><button class="small" data-uadd>+ ${L("Filament")}</button><label class="btn small">${L("From .gcode.3mf")}<input type="file" accept=".3mf" hidden data-ufile></label></div>
    <div class="row uend"><button data-ucancel>${L("Cancel")}</button><button class="primary" data-usave>${L("Save")}</button></div>`;
  det.querySelector(".ueditor")?.remove(); det.appendChild(box);
  const rowsEl = box.querySelector(".urows");
  box.onclick = async (e) => {
    if (e.target.closest("[data-urm]")) { e.target.closest(".urow").remove(); if (!rowsEl.children.length) rowsEl.insertAdjacentHTML("beforeend", row()); }
    if (e.target.closest("[data-uadd]")) rowsEl.insertAdjacentHTML("beforeend", row());
    if (e.target.closest("[data-ucancel]")) { box.remove(); cancelled?.(); }
    if (e.target.closest("[data-usave]")) {
      const rows = [...rowsEl.querySelectorAll(".urow")].map((r) => ({ spool_id: r.querySelector("select").value || null, grams: outW(r.querySelector("input").value) || 0 })).filter((r) => r.grams > 0);
      if (rows.some((r) => !r.spool_id) && !await askConfirm(L("Some amounts have no spool: they count for the grams, but without a price."))) return;
      try { await api(`api/prints/${p.id}/usage`, { method: "PUT", body: { rows } }); } catch (err) { toast(tr(err.message)); return; }
      toast(L("Saved")); if (done) { box.remove(); return done(); }
      if (list) box.remove(); loadStatsView();
    }
  };
  box.querySelector("[data-ufile]").onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    let data;
    toast(L("Analyzing {0} …", f.name));
    try { data = await analyze3mf(f); } catch (err) { toast(err.message); return; }
    if (!products) await loadProducts().catch(() => {});
    const used = (data.filaments || []).filter((x) => x.used && (x.exact_g || x.est_g) > 0);
    if (!used.length) { toast(L("No filament amounts in this file.")); return; }
    if (!data.sliced) toast(L("This file is not sliced: the amounts are an estimate."));
    rowsEl.innerHTML = used.map((x) => {
      const m = tmfMatch(x), sp = m.own.find((s) => s.ams_slot) || m.own[0];
      return row(sp?.id, Math.round((x.exact_g || x.est_g) * 10) / 10);
    }).join("");
  };
}
// rename a recorded print: the job name from the printer does not always fit
// asks for the new name and stores it; true if it changed
async function savePrintName(p) {
  const name = await ask(L("New name for this print:"), { title: L("Rename print"), ok: L("Save"), input: { value: p.name || "", placeholder: L("Print job") } });
  if (name == null || name.trim() === (p.name || "")) return false;
  try { await api(`api/prints/${p.id}`, { method: "PATCH", body: { name: name.trim() } }); } catch (e) { toast(tr(e.message)); return false; }
  p.name = name.trim(); return true;
}
// remove a single recorded print from the statistics (a wrong value, a test print ...)
// asks first, then removes the print from the statistics; true if it is gone
async function removePrint(p) {
  if (!await askConfirm(L("Remove “{0}” ({1}, {2}) from the statistics? Usage and cost of this print no longer count. Your spools stay as they are.",
    p.name || L("Print job"), dateShort(p.ts), gkg(p.grams)), { ok: L("Delete"), danger: true, title: L("Remove print") })) return false;
  try { await api(`api/prints/${p.id}`, { method: "DELETE" }); } catch (e) { toast(e.message); return false; }
  const list = printSheet?.list, at = list ? list.indexOf(p) : -1;
  toast(L("Print removed from the statistics"), { label: L("Undo"), run: async () => {
    try { await api(`api/prints/${p.id}/restore`, { method: "POST" }); } catch (e) { toast(tr(e.message)); return; }
    if (at >= 0) list.splice(at, 0, p);
    document.querySelector(".monthdlg")?.parentElement.redraw?.(); loadStatsView();
  } });
  return true;
}
// prints removed in the last 30 days, each with "Restore" (for when the "Undo" note was missed)
async function printTrash() {
  let list; try { list = await api("api/prints/trash"); } catch (e) { toast(tr(e.message)); return; }
  const wrap = document.createElement("div"); wrap.className = "dlgwrap";
  const rows = () => list.map((p) => `<li><span class="grow">${esc(p.name || L("Print job"))}<span class="sub">${esc(dateShort(p.ts))}${p.printer ? " · " + esc(p.printer) : ""} · ${esc(L("deleted {0}", dateShort(p.deleted)))}</span></span>`
    + `<b>${p.grams ? gkg(p.grams) : "–"}</b><button type="button" data-prestore="${p.id}">${esc(L("Restore"))}</button></li>`).join("");
  wrap.innerHTML = `<div class="dlg monthdlg ptrashdlg" role="dialog" aria-modal="true"><h3>${esc(L("Deleted prints"))}</h3><p class="sub">${esc(L("Deleted prints stay here for 30 days."))}</p>
    <ul class="shop prints">${rows()}</ul><div class="actions"><span class="grow"></span><button class="primary" data-dok>${esc(L("Close"))}</button></div></div>`;
  const close = () => { wrap.classList.remove("in"); setTimeout(() => wrap.remove(), 180); };
  wrap.onclick = async (e) => {
    const b = e.target.closest("[data-prestore]");
    if (b) {
      b.disabled = true;
      try { await api(`api/prints/${b.dataset.prestore}/restore`, { method: "POST" }); } catch (err) { b.disabled = false; toast(tr(err.message)); return; }
      list = list.filter((p) => p.id !== +b.dataset.prestore); toast(L("Print restored")); loadStatsView();
      if (!list.length) return close();
      wrap.querySelector("ul.prints").innerHTML = rows(); return;
    }
    if (e.target === wrap || e.target.closest("[data-dok]")) close();
  };
  wrap.onkeydown = (e) => { if (e.key === "Escape") close(); };
  document.body.append(wrap);
  requestAnimationFrame(() => wrap.classList.add("in"));
  wrap.querySelector("[data-dok]").focus();
}
// all prints of one month (tap on a bar); a tap on one opens its card (rename, remove)
async function monthPrints(month) {
  let list; try { list = await api(`api/prints?month=${month}${printerQ()}`); } catch (e) { toast(e.message); return; }
  const d = new Date(+month.slice(0, 4), +month.slice(5) - 1, 1);
  const wrap = document.createElement("div"); wrap.className = "dlgwrap";
  const rows = () => list.map((p) => printLi(p)).join("")
    || `<li class="sub">${esc(L("No prints recorded"))}</li>`;
  wrap.innerHTML = `<div class="dlg monthdlg" role="dialog" aria-modal="true"><h3>${esc(d.toLocaleDateString(LOCALE, { month: "long", year: "numeric" }))}</h3>
    <ul class="shop prints">${rows()}</ul><div class="actions"><span class="grow"></span><button class="primary" data-dok>${esc(L("Close"))}</button></div></div>`;
  const close = () => { wrap.classList.remove("in"); setTimeout(() => wrap.remove(), 180); };
  const bind = () => bindPrintRows(wrap, list);
  wrap.redraw = () => { wrap.querySelector("ul.prints").innerHTML = rows(); bind(); };   // a removed print came back (Undo)
  wrap.onclick = (e) => { if (e.target === wrap || e.target.closest("[data-dok]")) close(); };
  wrap.onkeydown = (e) => { if (e.key === "Escape") close(); };
  document.body.append(wrap); bind();
  requestAnimationFrame(() => wrap.classList.add("in"));
  wrap.querySelector("[data-dok]").focus();
}
// ------------------------------------------------------------ prices (Options › Manage stock)
const delivEdit = {};   // unsaved delivery prices: "day|line_id" -> text
const dkey = (r) => `${r.day}|${r.line_id}|${r.refill ? 1 : 0}`;
const todayIso = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const credNum = (n) => (+n || 0).toLocaleString(NUMLOC());
const credInt = (v) => parseInt(String(v || "").replace(/[.,'’\s]/g, ""), 10) || 0;     // BES-7: "1.000" credits are 1000
// a dialog with a few number and date fields (dlg.otherord); resolves their values by id, null when cancelled
async function fieldsAsk(title, intro, fields, o = {}) {
  let v = null;
  const vals = () => Object.fromEntries(fields.map((f) => [f.id, $("#" + f.id)?.value ?? ""]));
  const p = ask(`<p class="sub">${esc(intro)}</p><div class="ordgrid otherord">${fields.map((f) => `<label class="${f.wide ? "span2" : ""}"><span class="sub">${esc(f.label)}</span>
    <input id="${f.id}" ${f.type === "date" ? `type="date" max="${todayIso()}"` : 'inputmode="numeric"'} value="${esc(f.value)}"></label>`).join("")}</div>${o.note ? `<p class="sub">${esc(o.note)}</p>` : ""}`,
    { block: true, title, ok: o.ok || L("Save") });
  requestAnimationFrame(() => { $("#" + fields[0].id)?.select(); document.querySelectorAll(".otherord input").forEach((i) => (i.oninput = i.onchange = () => (v = vals()))); v = vals(); });
  return (await p) ? v : null;
}
async function otherOrderDialog() {
  const v = await fieldsAsk(L("Add credits"), L("Credits from a Bambu Lab order without filament, e.g. nozzles or a build plate."), [
    { id: "xoEarn", label: L("Credits earned"), value: "0" }, { id: "xoUsed", label: L("Credits used"), value: "0" },
    { id: "xoArr", label: L("Arrived on (empty = still on the way)"), value: todayIso(), type: "date", wide: true }],
    { note: L("The credits earned are added 14 days later.") });
  if (!v) return;
  try { await api("api/orders/other", { method: "POST", body: { credits_used: v.xoUsed, credits_earned: v.xoEarn, arrived: v.xoArr } }); await refresh(); loadOrders(); toast(L("Saved")); }
  catch (e) { toast(tr(e.message)); }
}
// take over the numbers of Bambu Lab's credits page
async function credReconcile(d) {
  const v = await fieldsAsk(L("Compare with Bambu Lab"), L("Enter the numbers from the credits page in the Bambu Lab shop. PixxelSpool works out which orders are still pending there."), [
    { id: "crAv", label: L("Available"), value: d.credits }, { id: "crPe", label: L("Pending"), value: d.pending_sum },
    { id: "crRe", label: L("Redeemed in total"), value: d.redeemed, wide: true }], { ok: L("Apply") });
  if (!v) return;
  try {
    const r = await api("api/credits", { method: "POST", body: { available: v.crAv.replace(/[.\s]/g, ""), pending: v.crPe.replace(/[.\s]/g, ""), redeemed: v.crRe.replace(/[.\s]/g, "") } });
    await refresh(); loadOrders(); drawInsights();
    if (r.missing > 0) await ask(L("{0} pending credits belong to no order recorded here. Enter them with “Add credits”, then they are added by themselves after 14 days.", credNum(r.missing)), { title: L("Numbers applied"), info: true, ok: L("OK") });
    else toast(L("Saved"));
  } catch (e) { toast(tr(e.message)); }
}
// #170: credits earned with orders, not booked yet (Bambu Lab adds them 14 days after delivery)
const credPending = () => (SET().orders || []).filter((o) => o.credits_booked === false).reduce((a, o) => a + (+o.credits_earned || 0), 0);
// #64: orders and Bambu Lab credits (Options › Shopping and prices)
let ordAll = false;
const ordRows = new Set();
// correct a recorded order: day, price of each line, shipping, credits; the price per spool is shared out again
function editOrderDialog(o, balance) {
  const other = o.kind === "other", items = o.items || [];
  const num = (v) => { const n = parseFloat(String(v || "").replace(",", ".")); return isFinite(n) ? n : 0; };
  const wrap = document.createElement("div"); wrap.className = "dlgwrap";
  wrap.innerHTML = `<div class="dlg orderdlg" role="dialog" aria-modal="true"><h3>${L("Edit order")}</h3>
    <label class="ordline"><span>${L("Ordered on")}</span><input type="date" id="eDay" max="${todayIso()}" value="${esc(o.date || "")}"></label>
    ${items.length ? `<ul class="shop orditems">${items.map((i) => `<li><span class="grow">${esc(`${i.qty}× ${i.name}`)}${i.refill ? `<span class="sub"> ${L("Refill")}</span>` : ""}</span>
      <span class="ordf"><input class="op" inputmode="decimal" data-money value="${esc(priceStr(i.total))}" placeholder="–" aria-label="${esc(L("Price for this line"))}"><span class="sub">${esc(CUR())}</span></span></li>`).join("")}</ul>
    <p class="sub ordhint">${L("Enter the price per line as in the Bambu Lab cart (for 2 spools the price of both, with volume discount).")}</p>` : ""}
    <div class="ordgrid">
      ${other ? "" : `<label><span class="sub">${L("Shipping")}</span><span class="inline"><input id="eShip" inputmode="decimal" data-money value="${esc(priceStr(o.shipping || 0))}"> ${esc(CUR())}</span></label>`}
      <label><span class="sub">${L("Credits used")}</span><input id="eUsed" inputmode="numeric" value="${+o.credits_used || 0}"></label>
      <label><span class="sub">${L("Credits earned")}</span><input id="eEarn" inputmode="numeric" value="${+o.credits_earned || 0}"></label>
    </div>
    <div class="ordsum" id="eSum"></div>
    ${other ? "" : `<p class="sub">${L("The price per spool is worked out again, also for spools that have arrived. Prices you entered by hand stay.")}</p>`}
    <div class="actions"><span class="grow"></span><button data-ox>${L("Cancel")}</button><button class="primary" data-ook>${L("Save")}</button></div></div>`;
  document.body.append(wrap);
  requestAnimationFrame(() => wrap.classList.add("in"));
  const q = (s) => wrap.querySelector(s), whole = (s) => credInt(q(s).value);
  const sum = () => {
    const sub = [...wrap.querySelectorAll(".op")].reduce((a, x) => a + num(x.value), 0), ship = num(q("#eShip")?.value), used = whole("#eUsed"), was = +o.credits_earned || 0;
    const have = balance + (o.credits_taken != null ? +o.credits_taken : +o.credits_used || 0), after = Math.max(0, have - Math.min(have, used) + (was && o.credits_booked !== false ? whole("#eEarn") - was : 0));
    q("#eSum").innerHTML = `${other ? "" : `<span>${L("Subtotal")}</span><b>${money(sub)}</b><span>${L("Shipping")}</span><b>${money(ship)}</b>
      <span>${L("Credits")}</span><b>${used ? "−" : ""}${money(used / 100)}</b><span class="tot">${L("Total")}</span><b class="tot">${money(Math.max(0, sub + ship - used / 100))}</b>`}
      <span class="sub span2">${esc(L("credits afterwards: {0}", credNum(after)))}</span>`;
  };
  const close = () => { document.removeEventListener("keydown", key, true); wrap.classList.remove("in"); setTimeout(() => wrap.remove(), 180); };
  const key = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } };
  document.addEventListener("keydown", key, true);
  wrap.oninput = wrap.onchange = sum;
  wrap.onclick = async (e) => {
    if (e.target === wrap || e.target.closest("[data-ox]")) return close();
    const ok = e.target.closest("[data-ook]"); if (!ok || ok.disabled) return;
    ok.disabled = true;
    try {
      const r = await api(`api/orders/${encodeURIComponent(o.id)}`, { method: "PATCH", body: { date: q("#eDay").value, credits_used: q("#eUsed").value.trim(), credits_earned: q("#eEarn").value.trim(),
        ...(other ? {} : { shipping: q("#eShip").value.trim(), totals: [...wrap.querySelectorAll(".op")].map((x) => x.value.trim()) }) } });
      close(); await refresh(); insights = await api("api/insights").catch(() => insights); drawInsights(); loadOrders();
      toast([L("Saved"), r.spools ? Lp(r.spools, "{0} spool has a new price", "{0} spools have a new price") : "", r.kept ? Lp(r.kept, "{0} keeps its own price", "{0} keep their own price") : ""].filter(Boolean).join(" · "));
    } catch (err) { ok.disabled = false; toast(tr(err.message)); }
  };
  sum();
}
async function loadOrders() {
  const box = $("#orderbox"), cb = $("#creditbox"); if (!box) return;
  $("#spacewarn").checked = SET().space_warn !== false;
  let d; try { d = await api("api/orders"); } catch (e) { return; }
  // pending credits, those of one day together
  const due = new Map();
  (d.pending || []).forEach((x) => { const g = due.get(x.due || "") || { n: 0, sum: 0 }; g.n++; g.sum += x.credits; due.set(x.due || "", g); });
  const rows = [...due].sort((a, b) => (a[0] || "9999").localeCompare(b[0] || "9999"));
  const stat = (v, label, sub) => `<div><b>${credNum(v)}</b><span>${esc(label)}</span><small>${esc(sub)}</small></div>`;
  cb.innerHTML = `<div class="optcard">
      <div class="crstats">${stat(d.credits, L("Available"), money(d.credits / 100))}${stat(d.pending_sum, L("Pending"), money(d.pending_sum / 100))}${stat(d.redeemed, L("Redeemed"), money(d.redeemed / 100))}</div>
      ${rows.map(([day, g]) => `<div class="optrow"><span>+${credNum(g.sum)}<small class="ohint">${esc(Lp(g.n, "{0} order", "{0} orders"))}</small></span><span class="sub">${esc(day ? L("expected on {0}", dateShort(day)) : L("14 days after delivery"))}</span></div>`).join("")}
      ${d.early ? `<div class="crnote">${esc(L("{0} of the available credits come from recent orders. Bambu Lab probably still lists them as pending: compare the numbers once.", credNum(d.early)))}</div>` : ""}
      <div class="optfoot"><button class="small${d.early ? " primary" : ""}" id="credCmp">${L("Compare with Bambu Lab")}</button><button class="small" id="otherAdd">+ ${L("Add credits")}</button></div>
    </div><p class="sub">${L("100 credits = 1 {0}. What you earn with an order is added 14 days after delivery.", CUR())}</p>`;
  const state = (o) => o.credits_booked === false ? (o.credits_due ? L("expected on {0}", dateShort(o.credits_due)) : L("14 days after delivery")) : L("credited");
  const arrived = (o) => { if (!o.credits_due) return ""; const t = new Date(o.credits_due + "T12:00:00"); t.setDate(t.getDate() - 14); return t.toISOString().slice(0, 10); };
  const line = (a, b) => `<div class="ordline"><span>${esc(a)}</span><span>${b}</span></div>`;
  const row = (o) => {
    const other = o.kind === "other", n = (o.items || []).reduce((a, i) => a + i.qty, 0), earned = +o.credits_earned || 0, used = +o.credits_used || 0;
    const cr = [used ? "−" + credNum(used) : "", earned ? "+" + credNum(earned) : ""].filter(Boolean).join(" / ");
    return `<details class="ordrow" data-oid="${esc(o.id)}"${ordRows.has(o.id) ? " open" : ""}><summary><span><b>${esc(dateShort(o.date))}</b><small class="ohint">${esc(other ? L("Without filament") : Lp(n, "{0} spool", "{0} spools"))}${cr ? " · " + esc(L("{0} credits", cr)) : ""}</small></span>${other ? "" : `<b>${money(o.total)}</b>`}${CHEV}</summary>
      <div class="ordbody">
      ${(o.items || []).map((i) => line(`${i.qty}× ${i.name}${i.refill ? " (" + L("Refill") + ")" : ""}`, i.total != null ? money(i.total) : "")).join("")}
      ${o.shipping ? line(L("Shipping"), money(o.shipping)) : ""}
      ${used ? line(L("Credits used"), `−${credNum(used)} (−${money(used / 100)})`) : ""}
      ${earned ? line(L("Credits earned"), `+${credNum(earned)} · ${esc(state(o))}`) : ""}
      ${earned ? `<label class="ordline"><span>${L("Arrived on")}</span><input type="date" data-oday="${esc(o.id)}" min="${esc(o.date || "")}" max="${todayIso()}" value="${arrived(o)}"></label>` : ""}
      <div class="actions"><button class="small" data-oedit="${esc(o.id)}">${L("Edit")}</button>${other ? "" : `<button class="small" data-again="${esc(o.id)}">${L("Order again")}</button>`}<span class="grow"></span><button class="small danger" data-odel="${esc(o.id)}">${L("Delete")}</button></div></div></details>`;
  };
  const list = ordAll ? d.orders : d.orders.slice(0, 6);
  box.innerHTML = `<div class="optcard">${list.map(row).join("") || `<p class="sub crnote">${L("No orders yet. Record one from the shopping list in the catalog.")}</p>`}
    ${d.orders.length > list.length ? `<div class="optfoot"><button class="small" id="ordMore">${L("Show all ({0})", d.orders.length)}</button></div>` : ""}</div>`;
  if ($("#ordMore")) $("#ordMore").onclick = () => { ordAll = true; loadOrders(); };
  box.querySelectorAll(".ordrow").forEach((x) => x.addEventListener("toggle", () => x.open ? ordRows.add(x.dataset.oid) : ordRows.delete(x.dataset.oid)));
  $("#credCmp").onclick = () => credReconcile(d);
  $("#otherAdd").onclick = () => otherOrderDialog();
  box.querySelectorAll("[data-oday]").forEach((b) => (b.onchange = async () => {
    if (!b.value) return;
    try { await api(`api/orders/${encodeURIComponent(b.dataset.oday)}/arrived`, { method: "POST", body: { day: b.value } }); await refresh(); toast(L("Saved")); } catch (e) { toast(tr(e.message)); }
    loadOrders();
  }));
  box.querySelectorAll("[data-odel]").forEach((b) => (b.onclick = async () => {
    const o = d.orders.find((x) => x.id === b.dataset.odel); if (!o) return;
    const n = (insights?.shopping?.noted || []).filter((p) => p.state === "ordered" && p.order === o.id).reduce((a, p) => a + p.qty, 0);
    const parts = [L("Delete this order? The credits balance goes back as before."), o.kind === "other" ? "" : L("Spools that have arrived stay in the stock with their price."),
      n ? Lp(n, "{0} spool is still on the way. Should it go back on the shopping list?", "{0} spools are still on the way. Should they go back on the shopping list?") : ""].filter(Boolean);
    const v = await ask(parts.map((x) => `<p>${esc(x)}</p>`).join(""), { block: true, title: L("Delete order"), danger: true,
      ...(n ? { ok: L("Delete, back on the list"), extra: [{ label: L("Delete everything"), value: "all", danger: true }], cls: "ordel" } : { ok: L("Delete") }) });
    if (!v) return;
    try { await api(`api/orders/${encodeURIComponent(o.id)}${n && v !== "all" ? "?keep=true" : ""}`, { method: "DELETE" }); await refresh(); insights = await api("api/insights").catch(() => insights); drawInsights(); loadOrders(); toast(L("Order deleted")); } catch (e) { toast(tr(e.message)); }
  }));
  box.querySelectorAll("[data-oedit]").forEach((b) => (b.onclick = () => { const o = d.orders.find((x) => x.id === b.dataset.oedit); if (o) editOrderDialog(o, d.credits); }));
  // #78: an old order back on the shopping list
  box.querySelectorAll("[data-again]").forEach((b) => (b.onclick = async () => {
    try { const r = await api(`api/orders/${encodeURIComponent(b.dataset.again)}/again`, { method: "POST", body: {} }); insights = r; drawInsights(); drawCatalog();
      toast(Lp(r.added, "{0} spool put on the shopping list", "{0} spools put on the shopping list")); }
    catch (e) { toast(tr(e.message)); }
  }));
}
async function loadPrices() {
  try { [priceRows, delivRows] = await Promise.all([api("api/prices"), api("api/deliveries")]); } catch (e) { return; }
  drawPrices(); drawOptSums();
}
function drawPrices() {
  const pb = $("#pricebox"), db = $("#delivbox"); if (!pb || !db || !priceRows) return;
  const cur = esc(CUR());
  pb.innerHTML = priceRows.length ? `<div class="optgrid prices">${priceRows.map((r) => `<span>${esc(r.name)} <span class="sub">${Lp(r.spools, "{0} spool", "{0} spools")}${r.paid ? " · " + L("paid avg. {0}", money(r.avg_paid)) : ""}</span></span><span class="inline"><input data-price="${r.id}" inputmode="decimal" data-money value="${priceStr(r.price)}" placeholder="–"> ${cur}</span>`).join("")}</div>
      <div class="actions"><button class="primary" id="pricesave">${L("Save prices")}</button></div>` : `<p class="sub">${L("Lines appear here as soon as you have spools of them.")}</p>`;
  db.innerHTML = (delivRows || []).length ? `<div class="optgrid prices">${delivRows.slice(0, delivAll ? 999 : 8).map((r, i) => `<span>${esc(dateShort(r.day))} · ${esc(r.line)} <span class="sub">${Lp(r.spools, "{0} spool", "{0} spools")}${r.mixed ? " · " + L("different prices") : ""}</span> <button class="small rfbtn${r.refill ? " on" : ""}" data-delrf="${i}" aria-pressed="${r.refill}" title="${esc(L("Bought as refills (without spool)? Refills are compared separately in the price history."))}">${L("Refill")}</button></span><span class="inline"><input data-deliv="${i}" inputmode="decimal" data-money value="${esc(delivEdit[dkey(r)] ?? priceStr(r.price))}" placeholder="${r.mixed ? "…" : r.line_price != null ? esc(priceStr(r.line_price)) : "–"}"> ${cur}</span>`).join("")}</div>
      <div class="actions"><button class="primary" id="delivsave" ${Object.keys(delivEdit).length ? "" : "disabled"}>${L("Save prices")}</button>${delivRows.length > 8 ? `<button class="small" id="delivall">${delivAll ? L("Show less") : L("Show all {0}", delivRows.length)}</button>` : ""}</div>`
    : `<p class="sub">${L("No spools with a received date yet.")}</p>`;
  const da = $("#delivall"); if (da) da.onclick = () => { delivAll = !delivAll; drawPrices(); };
  db.querySelectorAll("[data-delrf]").forEach((b) => (b.onclick = async () => {
    const r = delivRows[Number(b.dataset.delrf)];
    try { await api("api/deliveries", { method: "PUT", body: { day: r.day, line_id: r.line_id, refill: r.refill, set_refill: !r.refill } }); }
    catch (e) { toast(tr(e.message)); return; }
    toast(r.refill ? L("Marked as spools") : L("Marked as refills"));
    [delivRows, priceRows] = await Promise.all([api("api/deliveries"), api("api/prices")]); drawPrices();
  }));
  // edits are kept until "Save prices" (also across "Show all"), nothing is saved on leaving the field
  db.querySelectorAll("[data-deliv]").forEach((inp) => (inp.oninput = () => {
    const r = delivRows[Number(inp.dataset.deliv)], k = dkey(r);
    if (inp.value.trim() === priceStr(r.price)) delete delivEdit[k]; else delivEdit[k] = inp.value;
    $("#delivsave").disabled = !Object.keys(delivEdit).length;
  }));
  const dsv = $("#delivsave");
  if (dsv) dsv.onclick = async () => {
    dsv.disabled = true;
    let n = 0;
    try {
      for (const [k, price] of Object.entries(delivEdit)) {
        const r = delivRows.find((x) => dkey(x) === k);
        if (!r) { delete delivEdit[k]; continue; }
        const res = await api("api/deliveries", { method: "PUT", body: { day: r.day, line_id: r.line_id, refill: r.refill, price: price.trim() } });
        n += res.updated; delete delivEdit[k];
      }
      toast(L("Price saved for {0}", Lp(n, "{0} spool", "{0} spools")));
    } catch (e) { toast(tr(e.message)); }
    [delivRows, priceRows] = await Promise.all([api("api/deliveries"), api("api/prices")]); drawPrices(); drawOptSums();
  };
  const ps = $("#pricesave");
  if (ps) ps.onclick = async () => {
    const items = [...pb.querySelectorAll("[data-price]")].map((i) => ({ id: Number(i.dataset.price), price: i.value.trim() }));
    try { priceRows = await api("api/prices", { method: "PUT", body: { items } }); drawPrices(); drawOptSums(); toast(L("Saved")); }
    catch (e) { toast(tr(e.message)); }
  };
}

// ------------------------------------------------------------ push notifications
let pushSt = null, pushHa = null, pushMine = null;   // pushMine: this device's subscription endpoint or null
const PUSH_KINDS = [["print", "Print finished, cancelled, paused"], ["printer", "Printer errors"], ["job", "Not enough filament for the print"],
  ["stock", "Spool almost empty"], ["newspool", "New Bambu Lab spool in the AMS"], ["removed", "Spool taken out of the AMS (with its storage slot)"], ["climate", "Humidity in storage or AMS"], ["dry", "Spools to dry"], ["minstock", "Color below the minimum stock"], ["room", "Room air too bad"], ["reader", "Reader battery low"], ["backup", "Network backup failed"], ["update", "New version"]];
// the same in groups, as the options show them
const PUSH_GROUPS = [["Prints", ["print", "printer", "job"]], ["Filament", ["stock", "minstock", "newspool", "removed", "dry"]], ["Humidity and room air", ["climate", "room"]], ["PixxelSpool", ["reader", "backup", "update"]]];
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
async function loadPush() {
  try { pushSt = await api("api/push"); } catch (e) { return; }
  pushMine = null;
  try {
    const reg = "serviceWorker" in navigator && await navigator.serviceWorker.getRegistration("./");
    const sub = reg && reg.pushManager && await reg.pushManager.getSubscription();
    if (sub) pushMine = sub.endpoint;
  } catch (e) { /* no push support in this browser */ }
  drawPush(); drawOptSums();
  loadPushHa();
}
// asks Home Assistant, can take a moment; again whenever it is switched on or off or connected in the options
async function loadPushHa() {
  if (!pushSt) return;
  try { pushHa = await api("api/push/ha"); drawPush(); drawOptSums(); } catch (e) { /* stays as it was */ }
}
// messages through the Home Assistant app: shown once Home Assistant is connected
function pushHaBox() {
  const h = pushHa;
  if (!h || (h.why === "not set up" && !h.phones.length)) return "";
  const rows = h.phones.map((p) => `<div class="optrow"><span>${esc(p.name)}${!p.on ? "" : `<small class="ohint">${
      !p.known ? L("Home Assistant doesn't know this phone any more") : p.error ? esc(tr(p.error)) : p.last_ok ? L("last delivered {0}", dateShort(p.last_ok)) : ""}</small>`}</span>
      <span class="inline">${p.on && h.on ? `<button class="small" data-hatest="${esc(p.id)}">${L("Test")}</button>` : ""}<label class="tgl"><input type="checkbox" role="switch" data-haphone="${esc(p.id)}" aria-label="${esc(p.name)}" ${p.on ? "checked" : ""} ${h.on || p.on ? "" : "disabled"}><span class="tglui" aria-hidden="true"></span></label></span></div>`).join("");
  const note = !h.on ? L("Home Assistant is switched off in PixxelSpool, so nothing is sent this way. Switch it on under Printer and devices › Home Assistant.")
    : h.why ? esc(tr(h.why)) : !h.phones.length ? L("Home Assistant doesn't know a phone yet. Install the Home Assistant app on your phone, sign in and allow notifications.")
    : pushSt.devices.length && h.phones.some((p) => p.on) ? L("Is one of these phones also under “Registered devices”? Then messages arrive twice on it.") : "";
  return `<section class="wide"><h4>${L("Through the Home Assistant app")}</h4><div class="optcard">${rows}${note ? `<p class="sub crnote">${note}</p>` : ""}</div>
    <p class="sub">${L("The Home Assistant app on your phone shows the messages, no HTTPS address needed. They go through Home Assistant's push service and are not end-to-end encrypted.")}</p></section>`;
}
const pushDevs = () => pushSt.devices.length + (pushHa ? pushHa.phones.filter((p) => p.on).length : pushSt.ha_phones || 0);
function pushBlocker() {
  if (!window.isSecureContext) {
    const url = remoteSt?.https && remoteSt.url;
    if (hostKind() === "haapp") return L("Push only works via an HTTPS address.");
    return L("Push only works via the HTTPS address.") + (url ? ` <a href="${esc(url)}">${esc(url)}</a>` : " " + L("Enable the HTTPS address under Remote access first."));
  }
  if (isIOS() && !isStandalone()) return L("On an iPhone: first add this page via “Share › Add to Home Screen” and open PixxelSpool from there.");
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return L("This browser does not support push notifications.");
  if (typeof Notification !== "undefined" && Notification.permission === "denied") return L("Notifications are blocked for PixxelSpool. Please allow them in your phone or browser settings.");
  return "";
}
function drawPush() {
  const box = $("#pushbox"), st = pushSt; if (!box || !st) return;
  const block = pushBlocker();
  const devs = st.devices.map((d) => `<div class="optrow"><span>${esc(d.name || L("Device"))}<small class="ohint">${L("since {0}", dateShort(d.created))}${d.error ? " · " + esc(d.error) : d.last_ok ? " · " + L("last delivered {0}", dateShort(d.last_ok)) : ""}</small></span>
      <span class="inline"><button class="small" data-ptest="${d.id}">${L("Test")}</button><button class="small danger" data-pdel="${d.id}">${L("Remove")}</button></span></div>`).join("");
  const kinds = PUSH_KINDS.filter(([k]) => k !== "dry" || SET().dry_on !== false);
  const ha = pushHaBox(), haWay = !!(ha && pushHa.on && pushHa.phones.length);   // with the other way there, the obstacle is only a note
  box.innerHTML = `${block && !haWay ? `<div class="msg">${block}</div>` : ""}<div class="optgroups">${ha}
    <section class="wide"><h4>${L("Registered devices")}</h4><div class="optcard">
      ${block ? "" : `<div class="optrow"><span>${L("On this device")}</span><label class="tgl"><input type="checkbox" role="switch" id="pushhere" aria-label="${esc(L("On this device"))}" ${pushMine ? "checked" : ""}><span class="tglui" aria-hidden="true"></span></label></div>`}
      ${devs || (block ? `<p class="sub crnote">${L("No device registered yet.")}${haWay ? " " + block : ""}</p>` : "")}</div></section>
    ${PUSH_GROUPS.map(([g, ks]) => `<section><h4>${esc(L(g))}</h4><div class="optcard">${kinds.filter(([k]) => ks.includes(k)).map(([k, t]) =>
      `<div class="optrow"><span>${esc(L(t))}</span><label class="tgl"><input type="checkbox" role="switch" data-pkind="${k}" aria-label="${esc(L(t))}" ${st.kinds.includes(k) ? "checked" : ""}><span class="tglui" aria-hidden="true"></span></label></div>`).join("")}</div></section>`).join("")}</div>`;
  const here = $("#pushhere"); if (here) here.onchange = () => here.checked ? pushEnable() : pushDisable();
  box.querySelectorAll("[data-ptest]").forEach((b) => (b.onclick = async () => {
    try { pushSt = await api("api/push/test", { method: "POST", body: { id: b.dataset.ptest } }); toast(L("Test message sent")); }
    catch (e) { toast(tr(e.message)); await loadPush(); return; }
    drawPush();
  }));
  box.querySelectorAll("[data-pdel]").forEach((b) => (b.onclick = async () => {
    pushSt = await api("api/push/unsubscribe", { method: "POST", body: { id: b.dataset.pdel } }); loadPush();
  }));
  box.querySelectorAll("[data-haphone]").forEach((c) => (c.onchange = async () => {
    const id = c.dataset.haphone, on = c.checked; c.disabled = true;
    try {
      pushHa = await api("api/push/ha", { method: "PUT", body: { id, on, origin: location.origin } });
      if (on) { pushHa = await api("api/push/ha/test", { method: "POST", body: { id } }); toast(L("Push turned on. A test message is on its way.")); }
      else toast(L("Saved"));
    } catch (e) { toast(tr(e.message)); }
    loadPush();
  }));
  box.querySelectorAll("[data-hatest]").forEach((b) => (b.onclick = async () => {
    b.disabled = true;
    try { pushHa = await api("api/push/ha/test", { method: "POST", body: { id: b.dataset.hatest } }); toast(L("Test message sent")); drawPush(); }
    catch (e) { toast(tr(e.message)); loadPush(); }
  }));
  box.querySelectorAll("[data-pkind]").forEach((c) => (c.onchange = async () => {
    const kinds = [...box.querySelectorAll("[data-pkind]")].filter((x) => x.checked).map((x) => x.dataset.pkind);
    try { pushSt = await api("api/push/kinds", { method: "PUT", body: { kinds } }); toast(L("Saved")); } catch (e) { toast(tr(e.message)); }
  }));
}
function deviceName() {
  const ua = navigator.userAgent;
  const dev = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) || isIOS() ? "iPad" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : "Browser";
  const br = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) && !/Edg/.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  return dev + (br && !(isIOS() && isStandalone()) ? " · " + br : "");
}
async function pushEnable() {
  try {
    if ((await Notification.requestPermission()) !== "granted") { toast(L("Notifications were not allowed")); return drawPush(); }
    const reg = await navigator.serviceWorker.register("sw.js", { scope: "./" });
    await navigator.serviceWorker.ready;
    const key = Uint8Array.from(atob(pushSt.key.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - pushSt.key.length % 4) % 4)), (c) => c.charCodeAt(0));
    let sub = await reg.pushManager.getSubscription();
    if (sub && sub.options?.applicationServerKey && new Uint8Array(sub.options.applicationServerKey).toString() !== key.toString()) { await sub.unsubscribe(); sub = null; }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const res = await api("api/push/subscribe", { method: "POST", body: { subscription: sub.toJSON(), name: deviceName() } });
    pushSt = await api("api/push/test", { method: "POST", body: { id: res.id } }).catch(() => res);
    toast(L("Push turned on. A test message is on its way."));
  } catch (e) { toast(L("Could not turn on push: {0}", e.message || String(e))); }
  loadPush();
}
async function pushDisable() {
  try {
    const reg = await navigator.serviceWorker.getRegistration("./");
    const sub = reg && await reg.pushManager.getSubscription();
    if (sub) { await api("api/push/unsubscribe", { method: "POST", body: { endpoint: sub.endpoint } }); await sub.unsubscribe(); }
  } catch (e) { toast(e.message); }
  loadPush();
}

// ------------------------------------------------------------ network backup
let offData = null, offEdit = false;      // offEdit: the fields are open (first setup or "Change")
async function loadOffsite() { try { offData = await api("api/offsite"); } catch (e) { return; } drawOffsite(); drawOptSums(); }
function drawOffsite() {
  const box = $("#offsitebox"), o = offData; if (!box || !o) return;
  const typ = o.type || "smb", last = o.last || {}, set = !!o.host;
  let on = set ? !!o.on : offEdit;
  const open = on && (offEdit || !set), opt = (v, t) => `<option value="${v}" ${typ === v ? "selected" : ""}>${t}</option>`;
  const row = (label, field, cls = "") => `<label class="offrow ${cls}"><span>${label}</span>${field}</label>`;
  const place = [o.host, o.type === "smb" || !o.type ? o.share : "", o.path].filter(Boolean).join(" / ");
  box.innerHTML = `<div class="optrow"><span>${L("Also on the network")}<small class="ohint">${on && set ? esc(place) : L("Every night on a share as well, e.g. a NAS or a router with a USB drive")}</small></span><label class="tgl"><input type="checkbox" role="switch" data-ofon ${on ? "checked" : ""} aria-label="${esc(L("Also on the network"))}"><span class="tglui" aria-hidden="true"></span></label></div>
    ${on && set && !open ? `<div class="optrow"><span class="${last.ts && !last.ok ? "uperr" : ""}">${!last.ts ? L("No backup there yet") : last.ok ? L("Last backup: {0}", esc(dateShort(last.ts)) + " " + esc(String(last.ts).slice(11, 16))) : L("Last attempt failed: {0}", esc(tr(last.error || "")))}</span>
      <span class="inline"><button class="small" id="ofRun">${L("Back up now")}</button><button class="small" id="ofEdit">${L("Change")}</button></span></div>` : ""}
    <div id="ofFields" ${open ? "" : "hidden"}>
      ${row(L("Type"), `<select id="ofType">${opt("smb", L("Network share (SMB)"))}${opt("ftp", "FTP")}${opt("ftps", "FTPS")}</select>`)}
      ${row(L("Server"), `<input id="ofHost" value="${esc(o.host)}" placeholder="${esc(L("e.g. fritz.box or 192.168.1.10"))}">`)}
      ${row(L("Share"), `<input id="ofShare" value="${esc(o.share)}" placeholder="${esc(L("e.g. FRITZ.NAS or backup"))}">`, "smbonly")}
      ${row(L("Folder (optional)"), `<input id="ofPath" value="${esc(o.path)}" placeholder="pixxelspool">`)}
      ${row(L("User"), `<input id="ofUser" value="${esc(o.user)}" autocomplete="off">`)}
      ${row(L("Password"), `<input id="ofPass" type="password" autocomplete="new-password" placeholder="${esc(o.has_password ? L("unchanged") : "")}">`)}
      <p class="uperr" id="ofFtpWarn" hidden>${L("FTP sends the password and the backup unencrypted through the network. Better use FTPS or a network share (SMB).")}</p>
      <div class="optrow"><span>${L("Keep")}</span><span><input id="ofKeep" type="number" inputmode="numeric" min="1" max="365" value="${o.keep || 14}"> ${L("backups")}</span></div>
      <div class="optrow"><span>${L("Protect the backups with a password")}<small class="ohint">${L("Without this password the backups can't be restored.")}</small></span><label class="tgl"><input type="checkbox" role="switch" id="ofLock" ${o.encrypt ? "checked" : ""} aria-label="${esc(L("Protect the backups with a password"))}"><span class="tglui" aria-hidden="true"></span></label></div>
      <div class="authform" id="ofLockRow" ${o.encrypt ? "" : "hidden"}><input id="ofLockPw" type="password" autocomplete="new-password" placeholder="${esc(o.has_enc_password ? L("unchanged") : L("Password for the backups (at least 6 characters)"))}"></div>
      <div class="optfoot">${set ? `<button class="danger" id="ofDel">${L("Remove")}</button><span class="grow"></span><button id="ofCancel">${L("Cancel")}</button>` : ""}<button class="primary" id="ofSave">${L("Save")}</button></div></div>`;
  const smb = () => { box.querySelectorAll(".smbonly").forEach((e) => (e.hidden = $("#ofType").value !== "smb")); $("#ofFtpWarn").hidden = $("#ofType").value !== "ftp"; };
  smb(); $("#ofType").onchange = smb;
  $("#ofLock").onchange = () => { $("#ofLockRow").hidden = !$("#ofLock").checked; if ($("#ofLock").checked && !o.has_enc_password) $("#ofLockPw").focus(); };
  const body = () => ({ type: $("#ofType").value, host: $("#ofHost").value, share: $("#ofShare").value, path: $("#ofPath").value,
    user: $("#ofUser").value, password: $("#ofPass").value, keep: $("#ofKeep").value, on,
    encrypt: $("#ofLock").checked, enc_password: $("#ofLockPw").value });
  const store = async (msg = L("Saved")) => { try { offData = await api("api/offsite", { method: "PUT", body: body() }); offEdit = false; drawOffsite(); drawOptSums(); toast(msg); } catch (e) { toast(tr(e.message)); on = !!o.on; ofSw.checked = on; } };
  const ofSw = box.querySelector("[data-ofon]");
  ofSw.onchange = async () => {
    const want = ofSw.checked; if (want === on) return;
    if (!o.host) { offEdit = want; return drawOffsite(); }
    if (want) { on = true; return store(); }     // a saved setup goes back on right away
    const r = await askKeepData(L("Network backup"), L("Server, user and password of the network backup are still saved."));
    if (r === "keep") { on = false; return store(); }
    if (r === "delete") {
      try { offData = await api("api/offsite", { method: "DELETE" }); toast(L("Data deleted")); } catch (e) { toast(tr(e.message)); }
      offEdit = false; drawOffsite(); drawOptSums();
    } else ofSw.checked = true;   // cancelled
  };
  $("#ofSave").onclick = () => store();
  if ($("#ofEdit")) $("#ofEdit").onclick = () => { offEdit = true; drawOffsite(); };
  if ($("#ofCancel")) $("#ofCancel").onclick = () => { offEdit = false; drawOffsite(); };
  const run = $("#ofRun");
  if (run) run.onclick = async () => {
    run.disabled = true; run.textContent = L("One moment …");
    try { const r = await api("api/offsite/run", { method: "POST" }); offData = r; drawOffsite(); toast(r.result.ok ? L("Backup uploaded") : tr(r.result.error)); }
    catch (e) { toast(tr(e.message)); run.disabled = false; }
  };
  const del = $("#ofDel");
  if (del) del.onclick = async () => { if (!await askConfirm(L("Remove the network backup? The files on the server stay."), { ok: L("Remove"), danger: true })) return; offData = await api("api/offsite", { method: "DELETE" }); offEdit = false; drawOffsite(); drawOptSums(); };
}

// ------------------------------------------------------------ Updates (GitHub)
let updSt = null;
$("#upcheck").onchange = () => saveSettings({ update_check: $("#upcheck").checked });
$("#upauto").onchange = () => saveSettings({ auto_security: $("#upauto").checked });
document.querySelectorAll("[data-upch]").forEach((b) => (b.onclick = async () => { await saveSettings({ update_channel: b.dataset.upch }); try { updSt = await api("api/update", { method: "POST", body: { action: "check" } }); } catch (err) { /* shown by the next check */ } drawUpdate(); drawStats(); }));
async function loadUpdate() { try { updSt = await api("api/update"); } catch (e) { updSt = null; } drawUpdate(); drawOptSums(); if (overview) drawStats(); }
async function updateAct(body, btn) {
  if (btn) { btn.disabled = true; btn.textContent = L("One moment …"); }
  try { updSt = await api("api/update", { method: "POST", body }); } catch (e) { toast(tr(e.message)); }
  drawUpdate(); drawOptSums();
}
async function waitForRestart(version) {
  const t0 = Date.now();
  await new Promise((r) => setTimeout(r, 4000));
  while (Date.now() - t0 < 180000) {
    try {
      const r = await fetch("api/update", { cache: "no-store" });
      if (r.ok) { const d = await r.json(); if (!version || d.current === version) { location.reload(); return; } }
    } catch (e) {}
    await new Promise((r) => setTimeout(r, 2000));
  }
  toast(L("PixxelSpool is not responding. Please reload the page."));
}
// Options › Raspberry Pi: live values, system version, automatic security updates, advice for a new major version
let sysSt = null;
async function loadSystem() {
  const box = $("#sysinfo"); if (!box || overview?.host?.kind !== "pi") return;
  try { sysSt = await api("api/system"); } catch (e) { return; }
  drawSystem();
  clearTimeout(loadSystem.t);
  if (view === "tools" && $("#systool")?.classList.contains("open") && !document.hidden) loadSystem.t = setTimeout(loadSystem, 5000);
}
function drawSystem() {
  const box = $("#sysinfo"), s = sysSt; if (!box || !s || !s.pi) return;
  const st = s.stats || {}, gb = (b) => (b / 1073741824).toLocaleString(NUMLOC(), { maximumFractionDigits: 1 }) + " GB";
  const mb = (b) => Math.round(b / 1048576).toLocaleString(NUMLOC()) + " MB";
  const when = (ts) => { const d = new Date(ts * 1000); return fmtDay(d) + " " + fmtTime(d); };
  const row = (k, v, cls = "") => `<div class="optrow"><span>${L(k)}</span><span class="sysval ${cls}">${v}</span></div>`;
  const bar = (pct) => `<span class="sysbar"><i style="width:${Math.max(0, Math.min(100, pct))}%"></i></span>`;
  let h = "";
  if (st.cpu != null) h += row("CPU", `${bar(st.cpu)} ${Math.round(st.cpu)} %`, st.cpu > 85 ? "warnv" : "");
  if (st.mem_total) { const p = 100 * st.mem_used / st.mem_total; h += row("Memory", `${bar(p)} ${mb(st.mem_used)} / ${mb(st.mem_total)}`, p > 90 ? "warnv" : ""); }
  if (st.temp != null) h += row("Temperature", fmtT1(st.temp), st.temp >= 80 ? "badv" : st.temp >= 70 ? "warnv" : "");
  if (st.disk_total) { const p = 100 * st.disk_used / st.disk_total; h += row("Storage space", `${bar(p)} ${gb(st.disk_used)} / ${gb(st.disk_total)}`, p > 90 ? "warnv" : ""); }
  if (st.power) h += row("Power supply", L(st.power === "ok" ? "OK" : st.power === "now" ? "Too little voltage right now" : "Too little voltage since the last start"), st.power === "ok" ? "" : "badv");
  if (st.boot) h += row({ pi: "Last restart of the Pi", haapp: "Last restart of the Home Assistant server", mac: "Last restart of the Mac", windows: "Last restart of the PC" }[hostKind()] || "Last restart of the server", when(st.boot));
  if (s.started) h += row("PixxelSpool running since", when(s.started));
  h += row("System", `${esc(s.name || "?")} · Python ${esc(s.python || "?")}`);
  if (s.auto_updates !== null && s.auto_updates !== undefined)
    h += row("Automatic system security updates", L(s.auto_updates ? "On" : "Off"), s.auto_updates ? "goodv" : "");
  if (s.auto_updates === false)
    h += `<div class="oscmd"><p class="sub">${L("To turn them on, run this command in a terminal on the Pi. Only security patches are installed, the Pi never restarts by itself:")}</p>` +
      `<pre class="cmd">${esc(s.command)}</pre><div class="actions"><button class="small" data-copy>${L("Copy")}</button></div></div>`;
  if (s.setup_done < s.setup_level)
    h += `<p class="uperr">${L("Please refresh the setup once: run ./install.sh again in the PixxelSpool folder on the Pi.")}</p>`;
  h += `<p class="sub">${L("A new major version of Raspberry Pi OS? It is best to set the Pi up fresh and restore your backup; upgrading the running system is more likely to cause trouble. If you upgrade anyway, run ./install.sh again in the PixxelSpool folder afterwards.")}</p>`;
  box.innerHTML = h;
  box.querySelector("[data-copy]")?.addEventListener("click", () => copyText(box.querySelector(".oscmd pre").textContent));
}
function copyText(text) {
  const done = () => toast(L("Copied"));
  // the clipboard API needs https (and in Home Assistant's frame it may be refused): plain http in the home network
  // still copies the old way, through a hidden field
  const old = () => {
    const ta = document.createElement("textarea");
    ta.value = text; ta.readOnly = true; ta.style.cssText = "position:fixed;top:0;left:0;opacity:0";
    document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
    let ok = false; try { ok = document.execCommand("copy"); } catch (e) { /* the text stays selectable */ }
    ta.remove(); if (ok) done();
  };
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).then(done, old);
  old();
}
function drawUpdate() {
  const box = $("#updatebox"), u = updSt; if (!box) return;
  if (!u) { box.innerHTML = `<p class="sub">${L("Status: {0}", L("Error"))}</p>`; return; }
  if (overview?.host?.kind === "haapp") { box.innerHTML = `<div class="optrow uprow"><span>${L("Installed")} <b>${esc(u.current)}</b></span></div>`; return; }
  const c = u.check, j = u.job || {};
  const idle = !j.running && !j.done;
  // installed version with the check button on the same row; the result goes right below it
  let h = `<div class="optrow uprow"><span>${L("Installed")} <b>${esc(u.current)}</b></span>${idle ? `<button class="small" data-ua="check">${L("Check for updates")}</button>` : ""}</div>`;
  if (j.running) {
    h += `<p class="upbusy"><span class="spin"></span> ${L("Updating to {0}: {1}", esc(j.target || ""), L(j.phase || ""))}</p><p class="sub">${L("Please keep this page open. PixxelSpool restarts afterwards.")}</p>`;
  } else if (j.done) {
    h += u.service ? `<p class="upbusy"><span class="spin"></span> ${L("Update to {0} done. PixxelSpool is restarting, back in a moment …", esc(j.version || ""))}</p>`
      : `<p>${L("Update to {0} done. Please restart PixxelSpool.", esc(j.version || ""))}</p>`;
  } else {
    if (j.error) h += `<p class="uperr">${L("Update failed: {0}", esc(tr(j.error)))}</p><p class="sub">${L("Nothing was changed.")}</p>`;
    if (c && c.error) h += `<p class="sub">${esc(tr(c.error))}</p>`;
    else if (c && c.available) {
      h += `<div class="optrow"><span>${L("New on GitHub")}</span><span>${c.security ? `<span class="upsec">${L("Security update")}</span> ` : ""}<b class="upnew">${esc(c.latest)}</b></span></div>` +
        (c.notes ? `<details class="upnotes" open><summary>${L("What's new?")}</summary><div class="upnotesbody">${mdNotes(c.notes)}</div></details>` : "");
    } else if (c) h += `<p class="sub">${L("You have the latest version.")} · ${L("checked {0}", dateTimeShort(new Date(c.ts * 1000).toISOString()))}</p>`;
    if (c && c.available && (u.self_update !== false || c.download))
      h += `<div class="actions">` + (u.self_update !== false ? `<button class="primary" data-ua="install">${L("Install update to {0}", esc(c.latest))}</button>` : "") +
        // Windows / Mac app: download the new installer or disk image instead
        (c.download ? `<a class="btn primary" href="${esc(c.download)}" target="_blank" rel="noopener">${overview?.host?.kind === "mac" ? L("Download version {0}", esc(c.latest)) : L("Download installer for {0}", esc(c.latest))}</a>` : "") + `</div>`;
    // Docker: the image is replaced from outside
    if (c && c.available && overview?.host?.kind === "docker")
      h += `<p class="sub">${L("Update in the folder with your docker-compose.yml:")}</p><code class="cmd">docker compose pull && docker compose up -d</code>`;
    if (u.self_update !== false && u.rollback && u.rollback.length)
      h += `<div class="optrow"><span>${L("Go back to an earlier version")}</span><span class="inline"><select id="uprb">${u.rollback.map((v) => `<option>${esc(v)}</option>`).join("")}</select><button class="small" data-ua="rollback">${L("Back")}</button></span></div>`;
  }
  box.innerHTML = h;
  box.querySelectorAll("[data-ua]").forEach((b) => (b.onclick = async () => {
    const a = b.dataset.ua;
    if (a === "install" && !await askConfirm(L("Install the update to {0} now? PixxelSpool will be unavailable for about half a minute.", c.latest), { ok: L("Install") })) return;
    if (a === "rollback") {
      const v = $("#uprb").value;
      const old = /^v?(0|1\.[01])\./.test(v) ? " " + L("Older than 1.2: further spools of a color that have a slot go to the reserve, and boxes become levels.") : "";
      if (!await askConfirm(L("Go back to {0}? The database stays as it is and is backed up first.", v) + old, { ok: L("Back") })) return;
      return updateAct({ action: "rollback", version: v }, b);
    }
    updateAct({ action: a }, b);
  }));
  clearTimeout(drawUpdate.t);
  if (j.running && view === "tools") drawUpdate.t = setTimeout(loadUpdate, 1500);
  if (j.done && u.service && !drawUpdate.waiting) { drawUpdate.waiting = true; waitForRestart(j.version); }
}
// Options › Used-up spools: spools marked as empty, newest first; tapping one opens it (with "Put back")
// used-up spools by month (earlier years: by year), newest open; a search field once there are many
const usedOpen = new Map();
let usedQ = "";
async function loadUsedUp() {
  const box = $("#usedbox"); if (!box) return;
  let list; try { list = await api("api/usedup"); } catch (e) { box.innerHTML = `<p class="sub">${esc(e.message)}</p>`; return; }
  if (!list.length) { box.innerHTML = `<p class="sub">${L("No used-up spools yet.")}</p>`; return; }
  const year = new Date().getFullYear();
  const when = (s) => parseDay(s.emptied_at || s.updated_at), name = (s) => `${s.line} ${cname(s)} ${s.bambu_no ?? s.brand ?? ""}`;
  box.innerHTML = `${list.length > 10 ? `<input type="search" id="usedq" placeholder="${esc(L("Search color or number"))}" value="${esc(usedQ)}" autocomplete="off">` : ""}<div class="optcard" id="usedcard"></div>`;
  const draw = () => {
    const q = usedQ.trim().toLowerCase(), hits = q ? list.filter((s) => name(s).toLowerCase().includes(q)) : list, groups = new Map();
    hits.forEach((s) => { const d = when(s), ok = d && !isNaN(d), k = !ok ? L("Unknown") : d.getFullYear() < year ? String(d.getFullYear()) : d.toLocaleDateString(NUMLOC(), { month: "long", year: "numeric" });
      groups.set(k, [...(groups.get(k) || []), s]); });
    $("#usedcard").innerHTML = [...groups].map(([k, g], i) => `<details class="ordrow" data-ug="${esc(k)}"${q || (usedOpen.get(k) ?? i === 0) ? " open" : ""}><summary><span><b>${esc(k)}</b></span><span class="sub">${esc(Lp(g.length, "{0} spool", "{0} spools"))}</span>${CHEV}</summary>
      <div>${g.map((s) => `<button type="button" class="usedrow" data-used="${s.id}">${sw(s)}<span>${title(s)}<small class="ohint">${esc(s.bambu_no ?? s.brand ?? "")}${when(s) ? " · " + L("empty since {0}", esc(fmtDay(when(s)))) : ""}</small></span>${CHEV}</button>`).join("")}</div></details>`).join("")
      || `<p class="sub crnote">${L("No matches")}</p>`;
    if (!q) $("#usedcard").querySelectorAll("[data-ug]").forEach((d) => d.addEventListener("toggle", () => usedOpen.set(d.dataset.ug, d.open)));
    $("#usedcard").querySelectorAll("[data-used]").forEach((b) => (b.onclick = async () => {
      try { showSpool(await api(`api/spools/${b.dataset.used}`)); } catch (e) { toast(e.message); }
    }));
  };
  draw();
  if ($("#usedq")) $("#usedq").oninput = (e) => { usedQ = e.target.value; draw(); }; else usedQ = "";
}
function optSum(sel, text) { const el = document.querySelector(`${sel} .foldsum`); if (el) el.textContent = text || ""; }
function drawOptSums() {
  const st = SET(), r = overview?.reader || {}, bb = overview?.bambu || {}, ha = overview?.ha || {};
  const off = (x) => x.detail === "ausgeschaltet";
  const ps = overview?.printers || [];
  optSum("#bambutool", ps.length > 1 ? L("{0} printers · {1} connected", ps.length, ps.filter((p) => p.status === "connected").length)
    : L(bb.status === "connected" ? "connected" : bb.status === "error" ? "Error" : off(bb) ? "switched off" : "not set up"));
  const wr = overview?.wreaders || {};
  optSum("#readertool", hostKind() === "haapp" ? L(r.status === "ready" && !wr.online ? "ready" : !wr.paired ? "not set up" : wr.nfc_missing?.length ? "NFC module not found" : wr.nfc_shaky?.length ? "Loose contact" : wr.online ? "ready" : wr.asleep ? "asleep" : "disconnected") : `${RMODE[st.reader || "auto"]} · ${L(r.status === "ready" ? "ready" : r.status === "starting" ? "starting" : "not found")}`);
  optSum("#hatool", L(ha.status === "connected" ? "connected" : ha.status === "error" ? "Error" : off(ha) ? "switched off" : "off"));
  optSum("#remotetool", !remoteSt ? "" : !remoteSt.installed ? L("not installed") : remoteSt.state === "Running" ? (remoteSt.https ? L("on") + " · HTTPS" : L("on")) : remoteSt.state === "Stopped" ? L("off") : L("not set up"));
  optSum("#authtool", !authSt ? "" : L(authSt.enabled ? "on" : "off"));
  optSum("#pushtool", !pushSt ? "" : pushDevs() ? Lp(pushDevs(), "{0} device", "{0} devices") : L("off"));
  if (priceRows) optSum("#pricetool", Lp(priceRows.length, "{0} line", "{0} lines"));
  optSum("#ordertool", L("{0} credits", (+st.credits || 0).toLocaleString(NUMLOC())));
  const bulkFrom = String(st.bulk?.tiers?.[0]?.pct ?? "–").replace(".", ",");
  optSum("#bulktool", st.bulk?.on ? L("on · from {0} %", bulkFrom) : L("off"));
  if (delivRows) optSum("#delivtool", delivRows.length ? Lp(delivRows.length, "{0} delivery", "{0} deliveries") : "");
  optSum("#backuptool", !offData?.host || !offData.on ? "" : offData.last?.ok === false ? L("Network backup: {0}", L("Error")) : L("Network backup: {0}", (offData.type || "").toUpperCase()));
  optSum("#brandtool", brandData ? Lp(brandData.lines.length, "{0} line", "{0} lines") : "");
  optSum("#updatetool", !updSt ? "" : updSt.job?.running ? L("running …") : updSt.check?.available && overview?.host?.kind !== "haapp" ? L("{0} available", updSt.check.latest) : updSt.current);
  optSum("#layouttool", Lp((st.cabinets || []).length, "{0} storage unit", "{0} storage units"));
  optSum("#spoolstool", `${st.empty_spools ?? 0}`);
}

// ------------------------------------------------------------ direct printer connection (Bambu Lab MQTT)
const BBSTATE = { connected: "✓ connected", error: "Error", off: "not set up" };
// Printers: list with on/off, edit and remove; the form adds a new one or edits one (bbEdit = "new" or id).
let bbCfg = { printers: [] }, bbEdit = null;
async function loadBambuCfg() {
  try { bbCfg = await api("api/bambu/config"); } catch (e) { return; }
  drawBambuCfg();
}
function bbStatus(p) {
  const st = p.state || {};
  return !p.on ? L("switched off") : L(BBSTATE[st.status] || st.status || "–") + (st.detail && st.status === "error" ? " · " + tr(st.detail) : "");
}
const bbOpen = new Set();       // printers unfolded in the options
function drawBambuCfg() {
  const ps = bbCfg.printers || [];
  if (!ps.length && !bbEdit) bbEdit = "new";
  $("#bbList").innerHTML = ps.map((p) => `<li data-pid="${esc(p.id)}"><details class="ordrow"${bbOpen.has(p.id) ? " open" : ""}><summary><span class="bbpic">${printerPic(p)}</span><span><b>${esc(p.name)}</b>${p.model && p.model !== p.name ? ` <span class="sub">${esc(p.model)}</span>` : ""}
      <small class="ohint">${esc(bbStatus(p))} · ${esc(p.ip)}</small></span>${CHEV}</summary>
      <div class="ordbody"><label class="ordline tgl"><span>${L("Use this printer")}</span><input type="checkbox" role="switch" data-bbon ${p.on ? "checked" : ""}><span class="tglui" aria-hidden="true"></span></label>
      <div class="actions"><button class="small" data-bbedit>${L("Edit")}</button><button class="small" data-bbpic>${L("Change picture")}</button>${p.image ? `<button class="small" data-bbstd>${L("Standard picture")}</button>` : ""}<button class="small danger" data-bbdel>${L("Remove")}</button></div></div></details></li>`).join("");
  $("#bbList").hidden = !ps.length;
  $("#bbList").querySelectorAll("li").forEach((li) => {
    const p = ps.find((x) => x.id === li.dataset.pid);
    li.querySelector("details").addEventListener("toggle", (e) => e.target.open ? bbOpen.add(p.id) : bbOpen.delete(p.id));
    li.querySelector("[data-bbon]").onchange = async (e) => {
      try { bbCfg = await api(`api/bambu/printers/${encodeURIComponent(p.id)}/on`, { method: "POST", body: { on: e.target.checked } }); } catch (err) { toast(tr(err.message)); }
      setTimeout(loadBambuCfg, 1500); drawBambuCfg(); setTimeout(refresh, 1500);
    };
    li.querySelector("[data-bbpic]").onclick = () => pickPrinterPic(p);
    const std = li.querySelector("[data-bbstd]");
    if (std) std.onclick = async () => { await api(`api/printer/${encodeURIComponent(p.id)}/image`, { method: "DELETE" }); await loadBambuCfg(); loadPrinter(); };
    li.querySelector("[data-bbedit]").onclick = () => { bbEdit = p.id; $("#bbOut").innerHTML = ""; drawBambuCfg(); fillBbForm(p); };
    li.querySelector("[data-bbdel]").onclick = async () => {
      if (!await askConfirm(L("Remove printer “{0}”? Spools in its AMS are marked to be put back.", p.name), { ok: L("Remove"), danger: true })) return;
      bbCfg = await api(`api/bambu/config?printer=${encodeURIComponent(p.id)}`, { method: "DELETE" });
      if (bbEdit === p.id) bbEdit = null;
      drawBambuCfg(); refresh(); loadPrinter(); toast(L("Removed"));
    };
  });
  $("#bbForm").hidden = !bbEdit;
  $("#bbAddRow").hidden = !!bbEdit;
  $("#bbCancel").hidden = !ps.length;
  $("#bbFormTitle").textContent = bbEdit === "new" ? (ps.length ? L("Add another printer") : L("Set up printer")) : L("Edit printer");
}
// where the printer shows the three values. The menus differ: touch display (H2, X1, X2D, P2S …), the small display of
// the P1 and the one of the A1 (wiki.bambulab.com: find-sn, enable-lan-mode). The serial number tells the model.
const BB_FAM = { touch: "H2 · X1 · P2S", p1: "P1P · P1S", a1: "A1 · A1 mini" };
const bbFamOf = (sn) => { const s = String(sn || "").trim().slice(0, 3).toUpperCase(); return /^01[PS]$/.test(s) ? "p1" : /^(030|039|26A)$/.test(s) ? "a1" : /^(00M|00W|03W|094|31B|093|239|32X|331|20P|22E)$/.test(s) ? "touch" : ""; };
let bbFam = "";
// the ⓘ at the IP address, access code and serial number: first the model, then the way through its menu (data-bb: net or sn)
IHELP_FILL.bb = (b) => {
  const way = (...p) => p.map((x) => `<b>${x}</b>`).join(`<i aria-hidden="true">›</i>`), set = L("Settings"), k = b.dataset.bb;
  const hex = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8 20 7.4v9.2l-8 4.6-8-4.6V7.4z"/><circle cx="12" cy="12" r="3.2"/></svg>`;
  const W = {
    touch: { net: way(hex, set, L("LAN Only")), sn: way(hex, set, L("Device and Serial Number")), note: L("Also for X2D, H3C and P3C. On an X1 with older firmware: {0} › “Network” and “General”.", hex) },
    p1: { net: way(hex, "WLAN"), sn: way(hex, L("Device")), note: k === "sn" ? L("With older firmware the serial number is at the very bottom of the settings.") : "" },
    a1: { net: way(set, L("LAN Only Mode")), sn: way(set, L("Device")), note: L("Scroll down in the settings. Also for the A2L.") } }[bbFam];
  return `<div class="bbwhere"><span class="bbwq">${L("Which printer do you have?")}</span>
    <div class="seg on-always" role="group">${Object.entries(BB_FAM).map(([f, v]) => `<button type="button" data-bbfam="${f}" class="${f === bbFam ? "on" : ""}" aria-pressed="${f === bbFam}">${v}</button>`).join("")}</div>
    ${W ? `<span class="bbwq bbon">${L("On the printer’s display:")}</span><div class="bbway">${W[k]}</div>${W.note ? `<p class="sub">${W.note}</p>` : ""}
      ${k === "net" ? `<p class="sub">${L("Only read the values there. The “LAN Only” switch can normally stay off: switched on, it disconnects the printer from Bambu Handy and the cloud.")}</p>` : ""}`
    : `<p class="sub">${L("Then you see here where its display shows the value.")}</p>`}</div>`;
};
document.addEventListener("click", (e) => {
  const b = e.target.closest("#ihelpPop [data-bbfam]"); if (!b || !ihelpAt) return;
  bbFam = b.dataset.bbfam; $("#ihelpPop .ihfill").innerHTML = IHELP_FILL.bb(ihelpAt); ihelpPlace();
});
$("#bbSerial").addEventListener("input", (e) => { bbFam = bbFamOf(e.target.value) || bbFam; });
function fillBbForm(p) {
  bbFam = bbFamOf(p?.serial);
  $("#bbName").value = p?.name || ""; $("#bbIp").value = p?.ip || ""; $("#bbSerial").value = p?.serial || ""; $("#bbCode").value = "";
  $("#bbCode").placeholder = L(p?.has_code ? "saved ✓ – enter a new one to change it" : "8 characters from the printer display");
}
// refresh the list when a printer's connection state changed (overview updates come often)
let bbSig = "";
function drawBambuInfo() {
  const sig = JSON.stringify((overview?.printers || []).map((p) => [p.id, p.status, p.detail]));
  if (sig === bbSig) return;
  bbSig = sig;
  if (view === "tools" || document.body.classList.contains("wizopen")) loadBambuCfg();
}
$("#bbAdd").onclick = () => { bbEdit = "new"; $("#bbOut").innerHTML = ""; fillBbForm(null); drawBambuCfg(); $("#bbName").focus(); };
$("#bbCancel").onclick = () => { bbEdit = null; drawBambuCfg(); };
$("#bbSave").onclick = async () => {
  const b = $("#bbSave"); b.disabled = true; b.textContent = L("Connecting …"); $("#bbOut").innerHTML = "";
  try {
    const r = await api("api/bambu/config", { method: "PUT", body: { id: bbEdit === "new" ? null : bbEdit, name: $("#bbName").value,
      ip: $("#bbIp").value, serial: $("#bbSerial").value, code: $("#bbCode").value } });
    $("#bbCode").value = ""; toast(L("Printer connected"));
    const s = r.summary || {}, j = s.job || {};
    $("#bbOut").innerHTML = `<p class="sub">✓ ${L("Connected. {0} AMS with {1} slots", s.ams_units || 0, s.trays || 0)}${s.nozzle ? ` · ${L("Nozzle")} ${esc(s.nozzle)}` : ""}${j.state ? ` · ${L("Status: {0}", esc(j.state))}` : ""}${j.name ? ` · ${esc(j.name)}` : ""}</p>`;
    bbEdit = null; bbCfg = { printers: r.printers }; drawBambuCfg(); setTimeout(loadBambuCfg, 2000); setTimeout(loadPrinter, 2500);
  } catch (e) { $("#bbOut").innerHTML = `<p class="sub"><b>${L("Not connected:")}</b> ${esc(e.message)}</p>`; }
  b.disabled = false; b.textContent = L("Test connection and save");
};
fillBbForm(null);
loadBambuCfg();

// ------------------------------------------------------------ NFC reader
const RMODE = new Proxy({ auto: "Automatic", usb: "USB reader", pn532: "PN532 via I2C" }, { get: (o, k) => L(o[k] ?? k) });
const readerTest = { on: false, t: null };
const TESTED_READERS = /ACR122|ACR1252|PN532/i;   // readers confirmed to work (PN532 via USB and I2C); add more after real tests
function drawReaderTool() {
  const mode = SET().reader || "auto", r = overview?.reader || {};
  document.querySelectorAll("[data-rmode]").forEach((b) => b.classList.toggle("on", b.dataset.rmode === mode));
  const st = L({ ready: "✓ ready", disconnected: "not found", missing: "not available", starting: "starting …", simulated: "Simulation" }[r.status] || r.status || "–");
  const kind = r.kind === "usb" ? L("USB reader") : r.kind === "pn532" ? "PN532" : "";
  // the detail usually names the reader already ("PN532 v1.6 (I2C)"): then the kind is not repeated
  // the port ("(USB, /dev/cu.usbserial-110)") means nothing to the user: only the reader and its firmware
  // the I2C hint ("/dev/i2c-1 missing") is about the Raspberry Pi only: elsewhere it would confuse
  const det = r.detail && !(/i2c/i.test(r.detail) && hostKind() !== "pi") ? tr(r.detail).replace(/\s*\((?:USB|UART)\b[^)]*\)/g, "") : "", what = det && kind && det.toLowerCase().includes(kind.toLowerCase()) ? det : [kind, det].filter(Boolean).join(" · ");
  $("#readerinfo").textContent = L("Selected: {0}. Status: {1}", RMODE[mode], st) + (what ? " · " + what : "");
  if (r.status === "ready" && r.detail) {          // found reader: green if tested with PixxelSpool, yellow if not yet
    const ok = TESTED_READERS.test(r.detail);
    $("#readerinfo").insertAdjacentHTML("beforeend", ` <span class="rtag ${ok ? "ok" : "warn"}">${L(ok ? "tested" : "untested")}</span>`);
  }
  if (hostKind() === "haapp") {      // USB reader on the Home Assistant server: no reader types there, nothing plugged in is no error
    $("#srvinfo").innerHTML = esc(L("Status: {0}", r.status === "missing" ? L("not found") : st) + (what ? " · " + what : ""))
      + (r.status === "ready" && r.detail ? ` <span class="rtag ${TESTED_READERS.test(r.detail) ? "ok" : "warn"}">${L(TESTED_READERS.test(r.detail) ? "tested" : "untested")}</span>` : "");
    drawSrvPorts();
  }
}
// PN532 boards on the Home Assistant server: only the port chosen here is opened (radio sticks are left out by the server)
let srvPortsAt = 0;
async function drawSrvPorts(force) {
  if (!force && Date.now() - srvPortsAt < 5000) return;
  srvPortsAt = Date.now();
  let d; try { d = await api("api/reader/ports"); } catch (e) { return; }
  const sel = $("#srvport"), cur = d.current || "", curName = cur.split("/").pop();
  const opts = [`<option value="">${esc(L("not used"))}</option>`, ...d.ports.map((p) => `<option value="${esc(p.path)}">${esc(p.name)}</option>`)];
  if (cur && !d.ports.some((p) => p.path === cur)) opts.push(`<option value="${esc(cur)}">${esc(L("{0} (not found)", curName))}</option>`);
  const html = opts.join("");
  if (sel.dataset.h !== html) { sel.innerHTML = html; sel.dataset.h = html; }
  sel.value = cur;
  $("#srvhint").textContent = d.radio_sticks ? Lp(d.radio_sticks, "{0} Zigbee or Thread stick is not listed.", "{0} Zigbee or Thread sticks are not listed.") : "";
}
$("#srvport").onchange = async () => { await saveSettings({ pn532_port: $("#srvport").value }); drawSrvPorts(true); };
// wireless readers (ESP32 + PN532 over Wi-Fi): list, pairing code, rename, remove
let wrCodeT = null;
// the wiring test came with firmware 0.5.4
const wrTest = (fw) => { const v = (String(fw).match(/\d+/g) || []).slice(0, 3).map(Number); return (v[0] || 0) * 1e6 + (v[1] || 0) * 1e3 + (v[2] || 0) >= 5004; };
async function drawWreaders() {
  let d; try { d = await api("api/wreader"); } catch (e) { return; }
  const when = (ts) => ago(new Date(ts * 1000).toISOString());
  $("#wrWiring").href = `${d.installer}#lang=${LANG}`;      // the page starts with the configurator (parts), wiring below
  const sleepOpt = (r) => d.sleep_choices.map((m) => `<option value="${m}" ${r.sleep_min === m ? "selected" : ""}>${m ? esc(L("after {0} min", m)) : esc(L("never"))}</option>`).join("");
  const listHtml = d.readers.length ? `<ul class="pklist wrlist">${d.readers.map((r) => `<li data-wr="${esc(r.id)}"><div class="grow"><b>${esc(r.name)}</b>
      <span class="sub">${r.online ? `<span class="rtag ok">${L("online")}</span>${r.nfc_missing ? ` <span class="rtag bad" title="${esc(L("Check the wires to the NFC module (PN532). The reader keeps looking for it."))}">${L("NFC module not found")}</span>` : r.nfc_shaky ? ` <span class="rtag warn">${L("Loose contact")}</span>` : ""}` : r.asleep ? L("asleep") : L("disconnected")}${r.battery != null ? ` · <span class="pbat ${r.battery_old ? "old" : ""} ${r.battery <= 20 && !r.charging ? "low" : ""}" ${r.battery_old ? `title="${esc(L("last known value"))}"` : ""}>${esc(L("Battery {0} %", r.battery))}</span>` : ""}${r.charging ? " · " + L("charging") : ""}${r.no_battery ? " · " + L("on a power supply") : ""}${!r.online && r.last_seen ? " · " + esc(L("last seen {0}", when(r.last_seen))) : ""}${r.fw ? ` · <span translate="no">v${esc(r.fw)}</span>` : ""}</span>
      ${(r.nfc_missing || r.nfc_shaky) ? `<span class="sub wrfw bad">${esc(r.nfc_missing ? L("Check the wires to the NFC module (PN532). The reader keeps looking for it.") : L("The wires to the NFC module (PN532) have a loose contact."))}${r.ip && wrTest(r.fw) ? ` ${esc(L("To find the wire, press “Wiring test” on the reader’s page and move one wire after the other: it beeps at every dropout."))} <a href="http://${esc(r.ip)}/" target="_blank" rel="noopener">${L("Open reader page")}</a>` : ""}</span>` : ""}
      ${r.update_phase === "waiting" ? `<span class="sub wrfw">${esc(L("Update ordered: the reader picks it up at its next check-in (within 30 s, or press its button)."))}</span>`
        : r.update_phase ? `<span class="sub wrfw">${esc(L("The reader is installing the new firmware (started {0}). It restarts by itself, this takes about a minute.", when(r.update_since)))}</span>`
        : r.update_result === "ok" && !r.fw_update ? `<span class="sub wrfw ok">✓ ${esc(L("Firmware updated to v{0}.", r.fw))}</span>`
        : r.update_result === "failed" && r.fw_update && r.fw_ota ? `<span class="sub wrfw bad">${esc(L("The update did not arrive: the reader still runs v{0}.", r.fw))} <button class="small" data-wrota>${L("Try again")}</button></span>`
        : r.fw_update && r.fw_ota ? `<span class="sub wrfw">${esc(L("New firmware {0} available.", d.fw_latest))} <button class="small" data-wrota>${L("Update over Wi-Fi")}</button>${r.online || !r.asleep ? "" : ` ${esc(L("(press its button first)"))}`}</span>`
        : r.fw_update ? `<span class="sub wrfw">${esc(L("New firmware {0} available: install it again with “Install reader firmware”.", d.fw_latest))}</span>` : ""}
      <label class="wrsleep sub">${L("Sleep")} <select data-wrsleep>${sleepOpt(r)}</select></label></div>
      <span class="moremenu"><button type="button" class="morebtn small" aria-haspopup="menu" aria-label="${esc(L("More"))}" title="${esc(L("More"))}">•••</button><div class="menu" role="menu" hidden>
        ${r.ip ? `<a class="btn" role="menuitem" href="http://${esc(r.ip)}/" target="_blank" rel="noopener">${L("Open reader page")}${r.online || !r.asleep ? "" : `<small>${esc(L("The reader is asleep: press its button first, then its page opens."))}</small>`}</a>` : ""}
        <button type="button" role="menuitem" data-wrren>${L("Rename")}</button><button type="button" role="menuitem" class="danger" data-wrdel>${L("Remove")}</button></div></span></li>`).join("")}</ul>` : "";
  // only redraw what changed: live messages call this often, a redraw would close an open menu (see #50/#59)
  const listChanged = $("#wrList").dataset.h !== listHtml;
  if (listChanged) { $("#wrList").innerHTML = listHtml; $("#wrList").dataset.h = listHtml; }
  const box = $("#wrCode"), on = d.code_active && wrCodeShown;
  box.hidden = !on; $("#wrPair").hidden = on;
  if (on && !box.querySelector(`[data-code="${wrCodeShown}"]`)) {
    box.innerHTML = `<div class="wrcodebox" data-code="${esc(wrCodeShown)}"><span class="sub">${L("Pairing code:")}</span> <b class="wrcode" translate="no">${esc(wrCodeShown)}</b> <button type="button" class="small" data-wrcopy>${L("Copy")}</button>
      <ol class="sub wrsteps"><li>${L("Open the reader's own page in the browser (the installer and your router show its address).")}</li>
        <li>${L("Enter the PixxelSpool address:")} ${d.addresses.map((a) => `<code translate="no">${esc(a)}</code>`).join(` <span class="sub">${L("or")}</span> `)}</li>
        <li>${L("Then enter this code. A rising melody means paired.")}</li></ol>
      <p class="sub">${L("The code is valid for 10 minutes.")}</p><div class="actions"><button id="wrCancel">${L("Cancel")}</button></div></div>`;
    box.querySelector("[data-wrcopy]").onclick = () => copyText(wrCodeShown);
    $("#wrCancel").onclick = async () => { wrCodeShown = ""; await api("api/wreader/code", { method: "POST", body: { cancel: true } }).catch(() => {}); drawWreaders(); };
  } else if (!on) {
    if (wrCodeShown && d.code_burned) toast(L("The pairing code was entered wrong too often and no longer works. Make a new one."));   // SIC-5
    wrCodeShown = ""; box.innerHTML = "";
  }
  if (!listChanged) return;
  $("#wrList").querySelectorAll("[data-wrsleep]").forEach((sel) => sel.onchange = async () => {
    try { await api(`api/wreader/${sel.closest("li").dataset.wr}`, { method: "PATCH", body: { sleep_min: +sel.value } }); } catch (e) { toast(e.message); }
    drawWreaders();
  });
  $("#wrList").querySelectorAll("[data-wrdel]").forEach((btn) => btn.onclick = async () => {
    const li = btn.closest("li"), name = li.querySelector("b").textContent;
    if (!await askConfirm(L("Remove the wireless reader “{0}”? To use it again, pair it again.", name), { ok: L("Remove"), danger: true })) return;
    try { await api(`api/wreader/${li.dataset.wr}`, { method: "DELETE" }); drawWreaders(); } catch (e) { toast(e.message); }
  });
  // #129: the reader fetches the new firmware itself with its next hello
  $("#wrList").querySelectorAll("[data-wrota]").forEach((btn) => btn.onclick = async () => {
    btn.disabled = true;
    try { await api(`api/wreader/${btn.closest("li").dataset.wr}/update`, { method: "POST" }); drawWreaders(); }
    catch (e) { btn.disabled = false; toast(tr(e.message)); }
  });
  $("#wrList").querySelectorAll("[data-wrren]").forEach((btn) => btn.onclick = async () => {
    const li = btn.closest("li"), name = await ask(L("New name for the reader:"), { input: { value: li.querySelector("b").textContent } });
    if (name == null || !name.trim()) return;
    try { await api(`api/wreader/${li.dataset.wr}`, { method: "PATCH", body: { name } }); drawWreaders(); } catch (e) { toast(e.message); }
  });
}
let wrCodeShown = "";
$("#wrPair").onclick = async () => {
  try { const r = await api("api/wreader/code", { method: "POST", body: {} }); wrCodeShown = r.code; } catch (e) { toast(e.message); return; }
  clearTimeout(wrCodeT); wrCodeT = setTimeout(drawWreaders, 601000);    // hide the code once it has run out
  drawWreaders();
};
// web installer (GitHub Pages, needs https for USB): flashes the reader and sets it up over the cable.
// Address and a fresh pairing code go in the #fragment, which the browser does not send to GitHub.
$("#wrInstall").onclick = async () => {
  const win = window.open("about:blank", "_blank");   // open now: a window opened after an await gets blocked
  try {
    if (!wrCodeShown) {
      const r = await api("api/wreader/code", { method: "POST", body: {} }); wrCodeShown = r.code;
      clearTimeout(wrCodeT); wrCodeT = setTimeout(drawWreaders, 601000);
    }
    const d = await api("api/wreader");
    const frag = new URLSearchParams({ server: d.addresses[0] || location.origin, code: wrCodeShown, lang: LANG });
    if (win) { win.opener = null; win.location = d.installer + "#" + frag; }
  } catch (e) { win?.close(); toast(e.message); }
  drawWreaders();
};
drawWreaders();
document.querySelectorAll("[data-rmode]").forEach((b) => (b.onclick = () => saveSettings({ reader: b.dataset.rmode })));
$("#setScanPause").onchange = () => { const v = parseFloat(String($("#setScanPause").value).replace(",", ".")); if (!isNaN(v)) saveSettings({ scan_pause_ms: Math.round(v * 1000) }); };
$("#setLogRows").onchange = async () => { await saveSettings({ log_rows: $("#setLogRows").value }); drawLog(); };
document.querySelectorAll("[data-cam]").forEach((b) => (b.onclick = async () => {
  const m = b.dataset.cam;
  if (m === "max" && (SET().camera || "off") !== "max" && !await askConfirm(esc(L("Max shows every camera frame, up to 30 per second. This needs much more computing power, so PixxelSpool may become slower. Turn it on anyway?")) + (overview?.host?.kind === "pi" ? `<span class="dlgnote">${esc(L("The Pi gets noticeably warmer. A heatsink with a fan (e.g. the official Active Cooler) is recommended, otherwise it throttles itself when hot."))}</span>` : ""), { ok: L("Turn on anyway"), warn: true, html: true, title: L("Needs more computing power") })) return;
  cam.want = false; await saveSettings({ camera: m }); syncCam();
}));
// While the setup assistant shows the reader step, scans are only shown there (nothing is booked into storage).
// There is no button for it: the reader is always active, the test mode is renewed until the step is left.
async function setReaderTest(on) {
  readerTest.on = on; clearTimeout(readerTest.t);
  try { await api("api/reader/test", { method: "POST", body: { on } }); } catch (e) { toast(e.message); }
  const box = $("#readertest"); box.hidden = !on; box.classList.remove("hit");
  box.innerHTML = `<b>${L("Put a spool on the reader.")}</b> <span class="sub">${L("Nothing is booked into storage.")} ${T("tagUnderLogo")}</span>`;
  const renew = () => { readerTest.t = setTimeout(() => { if (readerTest.on) { api("api/reader/test", { method: "POST", body: { on: true } }).catch(() => {}); renew(); } }, 100000); };
  if (on) renew();
}
function showTestScan(tag, err) {
  const box = $("#readertest"); box.hidden = false;
  if (!tag) { box.classList.remove("hit"); box.innerHTML = `<b>${L("Tag detected but not readable.")}</b> <span class="sub">${esc(tr(err || ""))} ${L("Place the spool steadily and centered.")} ${T("tagUnderLogo")}</span>`; return; }
  box.classList.add("hit");
  if (tag.plain) { box.innerHTML = `<p>✓ <b>${L("NFC sticker detected")}</b> <span class="sub">${L("ID {0}", esc(tag.uid))}</span></p><p class="sub">${L("The reader works.")}${wiz.open ? "" : " " + L("Link stickers in a spool's view with “Add tag”.")}</p>`; return; }
  const hex = "#" + String(tag.color_rgba || "888888").slice(0, 6);
  box.innerHTML = `<div class="optrow"><span><span class="swatch" style="background:${esc(hex)};display:inline-block;vertical-align:middle"></span>
    <b>${esc(tag.detailed_type || tag.filament_type || L("Spool"))}</b> ${esc(hex.toUpperCase())}</span><span class="sub">${fmtW(tag.weight_g)} · ${esc(tag.variant_id || "")}</span></div>
    <p class="sub">✓ ${L("Reader works. Serial number {0}…", esc(String(tag.tray_uid || "").slice(0, 12)))}</p>`;
}

// ------------------------------------------------------------ setup wizard
const wiz = { open: false, i: 0, dir: 1, homes: new Map(), introStop: null };
const WIZICON = {   // stroke icons for the step headers
  reader: '<path d="M6 8.5a5 5 0 0 1 0 7M9.5 6a8.5 8.5 0 0 1 0 12M13 3.5a12 12 0 0 1 0 17"/>',
  storage: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M4 9h16M4 15h16"/>',
  printer: '<rect x="4" y="2.5" width="16" height="19" rx="2.5"/><rect x="7" y="6" width="10" height="9.5" rx="1.2"/><path d="M7 9.5h10M12 9.5v2.3M9 18.5h6"/>',
  ha: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M12 12a2.5 2.5 0 0 0 0 5"/>',
  privacy: '<path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6z"/><path d="M9 12l2 2 4-4"/>',
  phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.8"/><path d="M10.5 18.5h3"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 2.6 3.8 5.6 3.8 9s-1.2 6.4-3.8 9c-2.6-2.6-3.8-5.6-3.8-9S9.4 5.6 12 3z"/>',
};
const wizHead = (ico, title, text) => `<div class="wizicon"><svg viewBox="0 0 24 24" aria-hidden="true">${WIZICON[ico]}</svg></div>
  <h2>${title}</h2><p class="sub">${text}</p>`;   // title, text already translated
const WIZ = [
  { title: "Welcome", enter: () => {
      $("#wizbody").querySelectorAll("[data-wlang]").forEach((b) => (b.onclick = () => setLang(b.dataset.wlang)));
      $("#wizbody").querySelector("[data-wrestore]").onclick = () => $("#bkrestore").click();
    },
    leave: keepLang,
    next: "Let's go",
    html: () => `<div class="wizwelcome"><img class="hero" src="static/icon-512.png?v=5" alt="">
      <h1>${L("Welcome to PixxelSpool")}</h1><div class="wizby">by pixxelhoff</div>
      <div class="seg on-always wizlang">${LANG_NAMES.map(([k, n]) =>
        `<button data-wlang="${k}" class="${k === LANG ? "on" : ""}">${n}</button>`).join("")}</div>
      <p class="sub legal">${L("PixxelSpool is an independent hobby project and is not affiliated with Bambu Lab. “Bambu Lab” is a trademark of its owner. More under Options › Legal notice.")}</p>
      <button class="linkbtn wizrestore" data-wrestore>${L("Restore from a backup")}</button></div>` },
  // country and units: a fresh installation gets the guessed country's values at once, so "Next" is already right
  { title: "Country and units", tall: true, html: () => `${wizHead("globe", L("Where are you at home?"), L("So PixxelSpool shows weights, temperatures, prices and dates the way you are used to."))}
      <div id="wizregion" class="wizregion"></div>`,
    enter: async () => {
      const box = $("#wizregion");
      if (!SET().country) {
        const ha = await regionHint(), c = countryGuess(ha);
        try { overview.settings = await api("api/settings", { method: "PUT", body: { country: c, ...regionFor(c, ha) } }); } catch (e) {}
      }
      if (box.isConnected) { drawRegion(box, () => wizMore()); wizMore(); }
    } },
  // animated tour of the principle (intro.js); stopped when the step is left or redrawn
  { title: "How it works", html: () => `<div id="wizintro"></div>`,
    enter: () => {
      const h = $("#wizintro"), nx = $("#wiznext");
      h.addEventListener("pi-end", () => { nx.classList.remove("glow"); void nx.offsetWidth; nx.classList.add("glow"); });
      nx.onanimationend = () => nx.classList.remove("glow");
      wiz.introStop = mountIntro(h);
    }, leave: () => { stopIntro(); $("#wiznext").classList.remove("glow"); } },
  { title: "Privacy", html: () => `${wizHead("privacy", L("Your data stays with you"), L("PixxelSpool runs entirely in your home."))}
      <ul class="wizpoints">
        <li><b>${L("Everything stays local")}</b><span>${{ pi: L("Storage, settings and credentials stay on your Raspberry Pi only. No account, no cloud."), mac: L("Storage, settings and credentials stay on your Mac only. No account, no cloud."),
          windows: L("Storage, settings and credentials stay on your Windows PC only. No account, no cloud."), haapp: L("Storage, settings and credentials stay in your Home Assistant only. No account, no cloud."),
          docker: L("Storage, settings and credentials stay in the Docker volume on your server only. No account, no cloud.") }[hostKind()] || L("Storage, settings and credentials stay on this device only. No account, no cloud.")}</span></li>
        <li><b>${L("No data collection")}</b><span>${L("No tracking, no ads, no usage statistics. No data about you or your storage is sent anywhere.")}</span></li>
        <li><b>${L("Online only when needed")}</b><span>${hostKind() === "haapp" ? L("You get updates through Home Assistant. With a connected printer PixxelSpool loads the texts for printer error codes from Bambu Lab once a week.")
          : hostKind() === "docker" ? L("PixxelSpool asks GitHub whether there is a new image (you can turn this off). With a connected printer it loads the texts for printer error codes from Bambu Lab once a week.")
          : L("PixxelSpool asks GitHub for updates (you can turn this off). With a connected printer it loads the texts for printer error codes from Bambu Lab once a week.")}</span></li>
        <li><b>${L("Everything else is up to you")}</b><span>${L("Push notifications and remote access stay off until you turn them on.")}</span></li>
      </ul>` },
  { title: "NFC reader", borrow: "#readertool", ready: () => overview?.reader?.status === "ready" || !!overview?.wreaders?.online,
    skipAsk: () => hostKind() === "haapp"
      ? ask(L("PixxelSpool also works with the AMS alone: it recognizes Bambu Lab spools as soon as they go into the AMS. You can pair a wireless reader later under Options › NFC reader."),
        { title: L("No wireless reader yet?"), ok: L("Not yet"), cancel: L("Back") })
      : ask(L("PixxelSpool also works with the AMS alone: it recognizes Bambu Lab spools as soon as they go into the AMS. An NFC reader is still recommended: place a spool on it and PixxelSpool knows it right away and suggests a place in storage."),
      { title: L("Continue without a reader?"), ok: L("Next"), cancel: L("Back") }), enter: () => { setReaderTest(true); $("#readertool").querySelectorAll("details").forEach((d) => (d.open = false)); }, leave: () => setReaderTest(false),
    intro: () => hostKind() === "haapp" ? wizHead("reader", L("NFC reader"), L("Bambu Lab spools have an NFC chip, usually under the logo. In Home Assistant PixxelSpool reads it with a wireless reader: an ESP32 with an NFC board. Hold a spool to it and PixxelSpool shows you its place right away."))
      : wizHead("reader", L("NFC reader"), L("Bambu Lab spools have an NFC chip, usually under the logo. An NFC reader reads it: material, color and weight. Hold a spool to it and PixxelSpool shows you its place right away. Plug in your reader and put a spool on it to test.")) },
  { title: "Storage", borrow: "#layouttool", wide: true, help: () => $("#cabhelp").click(),
    enter: () => {
      cedOpen = null; blankCabDraft(); drawCabEditor();      // all closed: the overview with "Add another storage"
      if (!wiz.cabHelpSeen) { wiz.cabHelpSeen = true; setTimeout(() => WIZ[wiz.i] === WIZ.find((x) => x.borrow === "#layouttool") && $("#cabhelp").click(), 450); }  // the explanation opens by itself the first time
    },
    intro: () => wizHead("storage", L("Set up your storage"), L("Tell PixxelSpool where your spools are. It then knows a slot for each one. Tap ? for the short film.")),
    check: async () => {
      if (!cabDraft) return true;
      if (!cabDraft.every(cabFilled)) { await cabMissingAsk(); return false; }
      return applyCabs(true);
    } },   // "Weiter" applies unsaved changes
  { title: "Printer", borrow: "#bambutool", enter: () => loadBambuCfg(),
    ready: () => overview?.bambu?.status === "connected" || !!printerData?.printers?.some((p) => p.connected),
    intro: () => wizHead("printer", L("Connect your printer"), L("Connect your Bambu Lab printer: PixxelSpool then sees which spool is in which AMS slot, how much is left and whether it's enough for the running print.")) },
  { title: "Home Assistant", borrow: "#hatool", enter: () => { loadHaCfg(); loadSensors(); },
    // "Next" once connected or address and token are entered; it connects and saves the sensors (no separate save)
    ready: () => overview?.ha?.status === "connected" || !!haCfg?.managed || !!($("#haUrl").value.trim() && $("#haToken").value.trim()),
    check: async () => {
      if (overview?.ha?.status !== "connected" && !haCfg?.managed && !(await connectHa())) return false;
      if (haCfg?.managed && SET().ha_on === false) { await saveSettings({ ha_on: true }); await refresh(); }
      if ($("#climatecfg .climrow")) await saveSettings({ ha_poll_seconds: $("#setPoll").value, climate: readClimateCfg() });
      return true;
    },
    intro: () => wizHead("ha", "Home Assistant", haCfg?.managed
      ? L("PixxelSpool runs inside Home Assistant and is already connected. If you have sensors in your storage, assign them here: PixxelSpool then shows temperature and humidity and warns when it gets too damp. Otherwise just tap “Next”.")
      : L("Only if you use Home Assistant with sensors in your storage: PixxelSpool then shows temperature and humidity and warns when it gets too damp. Otherwise just tap “Skip”.")) },
  // the phone: at home only, or on the go too (then Tailscale is set up right here). Not in the Home Assistant app,
  // there the phone uses Home Assistant's own app (openWizard)
  { title: "Phone", not: "haapp", tall: true, ready: () => wiz.phone === "home" || (wiz.phone === "away" && (hostKind() === "docker" ? !!wiz.phoneLink && !wiz.phoneLink.local : !!remoteSt?.https)),
    html: () => `${wizHead("phone", L("PixxelSpool on your phone"), L("It opens there like an app. Where do you want to use it?"))}<div id="wizphone"></div>`,
    enter: () => { loadRemote().then(() => {
        if (!wiz.phone && (remoteSt?.https || (hostKind() === "pi" && remoteSt?.installed))) setWizPhone("away"); });      // already set up or chosen in the installer
      drawWizPhone(); },
    leave: () => {      // the hint about the phone after the tour would only say the same again
      clearTimeout(drawWizPhone.t);
      const done = SET().tips_seen || [];
      if (!done.includes("phone1")) api("api/settings", { method: "PUT", body: { tips_seen: [...done, "phone1"] } }).then((x) => (overview.settings = x)).catch(() => {});
    } },
  { title: "Finished", next: "Let's go", html: () => {
      const r = overview?.reader || {}, away = !!remoteSt?.https || (wiz.phone === "away" && !!wiz.phoneLink);
      const row = (ok, label, value) => `<li class="${ok ? "ok" : ""}"><span class="dot"></span><b>${label}</b><span>${value}</span></li>`;
      return `<div class="wizdone"><div class="check"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>
        <h2>${L("All set up")}</h2>
        <ul class="wizsum">
        ${row(r.status === "ready" || !!overview?.wreaders?.online, L("Reader"), r.status === "ready" ? L("ready") : overview?.wreaders?.online ? L("wireless, connected") : L("not detected yet"))}
        ${row(true, L("Storage"), `<svg class="wizok" viewBox="0 0 24 24" role="img" aria-label="${esc(L("ready"))}"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`)}
        ${row(overview?.bambu?.status === "connected", L("Printer"), L(overview?.bambu?.status === "connected" ? "connected" : "not connected"))}
        ${row(overview?.ha?.status === "connected", "Home Assistant", L(overview?.ha?.status === "connected" ? "connected" : "not connected"))}
        ${hostKind() === "haapp" ? "" : row(away, L("Remote access"), L(away ? "on" : "not set up"))}
        </ul></div>`; },
    finish: async () => { await api("api/setup/done", { method: "POST" }); } },
];
// ---- the phone step: "only at home" is just the QR code; "also on the go" leads through Tailscale (install, sign in,
// address), each part opens when the one before is done, then the phone
function setWizPhone(v) { wiz.phone = v; wiz.phoneLink = null; wiz.phoneErr = ""; drawWizPhone(); loadPhoneLink(); if (v === "away") loadRemote(); }
async function loadPhoneLink(addr = "") {
  const v = wiz.phone;
  if (v === "away" && !addr && (hostKind() === "docker" || !remoteSt?.https)) return;
  try { const r = await api("api/phone" + (v === "home" ? "?home=true" : addr ? "?addr=" + encodeURIComponent(addr) : "")); if (wiz.phone === v) { wiz.phoneLink = r; wiz.phoneErr = ""; } } catch (e) { wiz.phoneErr = tr(e.message); }
  drawWizPhone();
}
const linkify = (t) => esc(t).replace(/https:\/\/[^\s”“,]+/g, (u) => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`);
const TS_GET = { mac: "https://tailscale.com/download/mac", windows: "https://tailscale.com/download/windows", desktop: "https://tailscale.com/download" };
function drawWizPhone() {
  const box = $("#wizphone"); if (!box || !wiz.open) return;
  clearTimeout(drawWizPhone.t);
  const k = hostKind(), r = remoteSt || {}, away = wiz.phone === "away", docker = k === "docker", link = wiz.phoneLink, done = [r.installed, r.state === "Running", r.https];
  const tile = (v, pic, t, sub) => `<button type="button" class="phtile${wiz.phone === v ? " on" : ""}" data-ph="${v}" aria-pressed="${wiz.phone === v}"><svg viewBox="0 0 120 64" aria-hidden="true">${pic}</svg><b>${t}</b><span class="sub">${sub}</span></button>`;
  const phone = (x) => `<rect class="phdev" x="${x}" y="18" width="20" height="36" rx="4.5"/><path class="phln" d="M${x + 8} 49.5h4"/>`;
  const house = (x) => `<path class="phln" d="M${x} 32 ${x + 27} 10l27 22M${x + 6} 28v26h42V28"/>`;
  let h = `<div class="phtiles" role="group">${tile("home", house(33) + phone(50), L("Only at home"), L("In your own Wi-Fi. Nothing else needed."))}${tile("away", house(8) + `<path class="phdash" d="M60 40c8-10 17-10 25 0"/>` + phone(90), L("Also on the go"), L("Safe and free of charge with Tailscale. Takes about five minutes."))}</div>`;
  const err = wiz.phoneErr ? `<p class="uperr">${linkify(wiz.phoneErr)}</p>` : "";
  if (wiz.phone === "home") h += link ? `<div class="phpart">${phoneGuide(link)}<p class="iphnote local">${esc(L("This address only works in your home network (same Wi-Fi). You can set up access on the go later under Options › Remote access."))}</p></div>` : err;
  if (away) {
    const cur = docker ? -1 : [...done, false].findIndex((x) => !x);
    const btn = (a, t) => `<div class="actions"><button type="button" class="primary" data-ra="${a}">${L(t)}</button></div>`;
    const part = (i, t, body) => { const st = docker || i === cur ? "now" : i < cur ? "done" : "later";
      return `<li class="${st}"><span class="bhn">${st === "done" ? "✓" : i + 1}</span><div><b>${t}</b>${st === "now" ? body : ""}</div></li>`; };
    const onPhone = `<p class="sub">${L("Get the app Tailscale on your phone and sign in with the same account: {0}", TS_STORES)}</p>
      ${link ? phoneGuide(link) : ""}<p class="iphnote">${esc(L("This address works at home and on the go, as long as Tailscale is switched on on the phone."))}</p>
      ${authSt && !authSt.enabled && !wiz.homes.has("#authtool") ? `<div class="pwhint"><p class="sub">${L("Recommended: set a password. Every device in your Tailscale network (and everyone you share it with) can open PixxelSpool.")}</p><div class="actions"><button type="button" class="small" data-phpw>${L("Set password")}</button></div></div>` : ""}`;
    h += `<p class="sub phintro">${L("Tailscale connects only your own devices with each other, encrypted. Nothing has to be opened on the router. You need a free account, signing in works with Google, Apple, GitHub or Microsoft.")}</p><ol class="phsteps">` + (docker
      ? part(0, L("Set up Tailscale on the server"), dockerTs()) +
        part(1, L("Enter the address"), `<div class="inline phaddr"><input id="phaddr" type="url" inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="https://….ts.net" value="${esc(wiz.phoneAddr || (/\.ts\.net$/.test(location.hostname) ? location.origin : ""))}" aria-label="${esc(L("Enter the address"))}"><button type="button" class="primary" data-phaddr>${L("Show QR code")}</button></div>${err}`) +
        (link ? part(2, L("Set up the phone"), onPhone) : "")
      : part(0, L("Install Tailscale"), (k === "pi" ? `<p class="sub">${L("Tailscale is not installed on this Pi yet. Run this once on the Pi in the PixxelSpool folder:")}</p><pre class="cmd">./install.sh --remote</pre>`
          : `<p class="sub">${L("Download it, install it and open it once.")}</p><div class="actions"><a class="btn primary" href="${TS_GET[k] || TS_GET.desktop}" target="_blank" rel="noopener">${L("Download Tailscale")}</a></div>`) + waitLine(L("PixxelSpool notices by itself when it is installed."))) +
        part(1, L("Sign in"), r.state === "Stopped" ? `<p class="sub">${L("Switched off. The sign-in is kept.")}</p>${btn("on", "Turn on")}${err}`
          : r.state === "error" ? `<p class="sub">${esc(tr(r.detail || ""))}</p>${waitLine(L("This page updates by itself."))}`
          : r.auth_url ? `<p class="sub">${L("Now sign in to Tailscale, on this device or via QR code on your phone:")}</p><div class="actions"><a class="btn primary" href="${esc(r.auth_url)}" target="_blank" rel="noopener">${L("Open sign-in link")}</a></div><div class="rqr">${r.qr || ""}</div>${waitLine(L("This page updates by itself after you sign in."))}`
          : `<p class="sub">${L("With a free account, new or existing.")}</p>${btn("login", "Sign in to Tailscale")}${err}`) +
        part(2, L("Turn on the safe address"), r.https_auth ? allowHttps(r) : `<p class="sub">${L("PixxelSpool then gets an encrypted address of its own that only your devices can open.")}</p>${btn("https_on", "Turn on HTTPS address")}${err}`) +
        part(3, L("Set up the phone"), onPhone)) + "</ol>";
  }
  const sig = h; if (box.dataset.sig !== String(sig.length) + sig) {
    const val = $("#phaddr")?.value, y = $("#wizbody").scrollTop;
    box.innerHTML = h; box.dataset.sig = String(sig.length) + sig; if (val && $("#phaddr")) $("#phaddr").value = val;
    $("#wizbody").scrollTop = y;
    box.querySelectorAll("[data-ph]").forEach((b) => (b.onclick = () => wiz.phone !== b.dataset.ph && setWizPhone(b.dataset.ph)));
    box.querySelectorAll("[data-ra]").forEach((b) => (b.onclick = () => remoteAct(b.dataset.ra, b)));
    const a = box.querySelector("[data-phaddr]"); if (a) { a.onclick = () => { wiz.phoneAddr = $("#phaddr").value.trim(); wiz.phoneLink = null; if (wiz.phoneAddr) loadPhoneLink(wiz.phoneAddr); }; $("#phaddr").onkeydown = (e) => e.key === "Enter" && a.click(); }
    const pw = box.querySelector("[data-phpw]"); if (pw) pw.onclick = () => { wizBorrow("#authtool"); $("#authtool").classList.add("open", "phauth"); drawWizPhone(); $("#authtool").scrollIntoView({ block: "center", behavior: "smooth" }); $("#auNew")?.focus({ preventScroll: true }); };
    wizMore();
    // the part that is next comes into view
    const at = wiz.phone + (away && !docker ? [...done, false].findIndex((x) => !x) : "") + !!link;
    if (wiz.phone && box.dataset.at !== at) { box.dataset.at = at; (box.querySelector(docker && link ? ".phsteps > li:last-child" : ".phsteps > li.now") || box.querySelector(".phpart"))?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }
  }
  wizSync();
  if (away && !docker) {
    if (r.https && !link) loadPhoneLink();
    if (!r.https) drawWizPhone.t = setTimeout(loadRemote, 3500);      // waits for the installation, the sign-in, the permission
  }
}
function wizBorrow(sel) {
  const el = $(sel);
  if (!wiz.homes.has(sel)) { const ph = document.createComment(sel); el.before(ph); wiz.homes.set(sel, ph); }
  $("#wizbody").append(el);
}
function wizGiveBack() { wiz.homes.forEach((ph, sel) => ph.replaceWith($(sel))); wiz.homes.clear(); }
function stopIntro() { wiz.introStop?.(); wiz.introStop = null; }
function drawWizard() {
  const st = WIZ[wiz.i], body = $("#wizbody");
  stopIntro();
  wizGiveBack();
  $("#wizstep").textContent = L("Step {0} of {1}: {2}", wiz.i + 1, WIZ.length, L(st.title));
  $("#wizdots").innerHTML = WIZ.map((_, k) => `<span class="${k === wiz.i ? "on" : k < wiz.i ? "done" : ""}"></span>`).join("");
  $(".wizbox").classList.toggle("first", wiz.i === 0);
  body.innerHTML = st.html ? st.html() : st.intro ? st.intro() : "";
  if (st.borrow) { wizBorrow(st.borrow); $(st.borrow).classList.add("open"); }
  $("#wizback").style.visibility = wiz.i ? "visible" : "hidden";
  $("#wizskip").hidden = true;
  $("#wizhelp").hidden = !st.help; $("#wizhelp").onclick = () => st.help?.();      // "?" in the top right corner
  $(".wizbox").classList.toggle("tall", !!st.tall); $(".wizbox").classList.toggle("wide", !!st.wide);                                 // big steps use the room a large screen has
  wizSync();
  st.enter?.();
  body.scrollTop = 0; wizMore(); setTimeout(wizMore, 600);
  body.classList.remove("in-fwd", "in-back"); void body.offsetWidth;    // restart the slide-in
  body.classList.add(wiz.dir < 0 ? "in-back" : "in-fwd");
  drawWizTheme();
}
// light/dark switch in the wizard's corner; a fresh install starts light
const isDark = () => document.documentElement.dataset.theme === "dark" ||
  (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches);
function drawWizTheme() {
  const b = $("#wiztheme"), d = isDark();
  b.classList.toggle("dark", d); b.setAttribute("aria-pressed", d ? "true" : "false");
}
$("#wiztheme").onclick = () => switchTheme(() => { setPref("theme", isDark() ? "light" : "dark"); applyTheme(); drawWizTheme(); });
function openWizard(step = 0) {
  wiz.again = !!SET().setup_done;       // once more with the own data: it can be left at any time, and the look stays
  if (!wiz.again && pref("theme", "") === "") { setPref("theme", "light"); applyTheme(); }
  $("#wizclose").hidden = !wiz.again;
  if (hostKind() === "haapp") { const k = WIZ.findIndex((x) => x.not === "haapp"); if (k >= 0) WIZ.splice(k, 1); }
  wiz.phone = ""; wiz.phoneLink = null; wiz.phoneErr = "";
  wiz.open = true; wiz.cabHelpSeen = false; wiz.i = Math.max(0, Math.min(WIZ.length - 1, step)); wiz.dir = 1; $("#wizard").hidden = false; document.body.classList.add("wizopen"); drawWizard();
}
function closeWizard(animate = false) {
  wiz.open = false; const w = $("#wizard");
  stopIntro();
  document.body.classList.remove("wizopen");
  if (!animate) { wizGiveBack(); w.hidden = true; return; }
  w.classList.add("closing");                       // fade out over the now visible app, then hide
  setTimeout(() => { w.classList.remove("closing"); w.hidden = true; wizGiveBack(); }, 720);
}
// one step at a time: a second tap on "Next" while a step still checks, asks ("Continue without a reader?") or
// finishes would stack the question again or run the finish twice
let wizBusy = false;
async function wizGo(d, skip) {
  if (wizBusy) return;
  wizBusy = true;
  try { await wizStep(d, skip); } finally { wizBusy = false; }
}
async function wizStep(d, skip) {
  const st = WIZ[wiz.i];
  if (d > 0 && !skip && st.check && !(await st.check())) return;
  st.leave?.();
  if (d > 0 && st.finish) {
    document.body.classList.add("hintdue");   // the AMS questions wait for the tour and its hint (busyForAsk)
    try { await st.finish(); } catch (e) { document.body.classList.remove("hintdue"); toast(e.message); return; }
    await refresh(); showView("storage"); closeWizard(true); toast(L("PixxelSpool is set up"));
    if (wiz.again) { document.body.classList.remove("hintdue"); return; }      // knows the app already: no tour
    setTimeout(() => startTour(true), 900); return;
  }
  wiz.dir = d; wiz.i = Math.max(0, Math.min(WIZ.length - 1, wiz.i + d)); drawWizard();
}
function wizMore() { const b = $("#wizbody"); b.classList.toggle("more", b.scrollHeight - b.scrollTop - b.clientHeight > 4); }
$("#wizbody").addEventListener("scroll", wizMore, { passive: true });
$("#wizbody").addEventListener("toggle", () => setTimeout(wizMore, 50), true);   // opened or closed <details>
addEventListener("resize", () => wiz.open && wizMore());
// steps that can be left out offer only one button: "Skip" until the part is set up, then "Next"
function wizSync() {
  if (!wiz.open) return;
  const st = WIZ[wiz.i], ready = st.ready ? st.ready() : true;
  $("#wiznext").textContent = L(st.ready ? (ready ? "Next" : "Skip") : st.next || "Next");
  $("#wiznext").dataset.skip = ready ? "" : "1";
}
$("#wiznext").onclick = async () => {
  if (wizBusy) return;
  const skip = !!$("#wiznext").dataset.skip, st = WIZ[wiz.i];
  if (skip && st.skipAsk) {   // e.g. no reader: explain first that one is recommended
    wizBusy = true;
    let go; try { go = await st.skipAsk(); } finally { wizBusy = false; }
    if (!go) return;
  }
  wizGo(1, skip);
};
$("#wizclose").onclick = async () => {
  if (wizBusy) return;
  if ((cabDraft || resDraft) && !await askConfirm(L("Your changes to the storage are not applied yet."), { title: L("Discard the changes?"), ok: L("Discard"), cancel: L("Keep editing") })) return;
  WIZ[wiz.i].leave?.(); cabDraft = resDraft = null; closeWizard(); drawCabEditor(); refresh();
};
$("#wizback").onclick = () => wizGo(-1);
$("#wizskip").onclick = () => wizGo(1, true);
$("#wizopen").onclick = () => { closeNav?.(); openWizard(); };
// #192: the running print's name (readable file name, up to two lines): a tap renames it and puts it in a project.
// PixxelSpool remembers both for the file: the statistics take them over, and the same file printed again gets them too
function fitJobNames() {}
async function renameJob(n) {
  const file = n.dataset.file; if (!file) return;
  const cur = n.firstChild?.textContent?.trim() || "", names = [...new Set((statsData?.projects || []).map((x) => x.name))];
  const pr = ask(`<p class="sub">${esc(L("PixxelSpool remembers the name for this print file: the statistics take it over, and the next print of the same file gets it too."))}</p>
    <label class="jnfield"><span>${L("Name")}</span><input id="jnname" value="${esc(cur)}" maxlength="120" autocomplete="off"></label>
    <label class="jnfield"><span>${L("Project")}</span><input id="jnproj" list="jnprojs" value="${esc(n.dataset.project || "")}" maxlength="80" autocomplete="off" placeholder="${esc(L("e.g. Gift for Sam"))}"></label>
    <datalist id="jnprojs">${names.map((x) => `<option value="${esc(x)}">`).join("")}</datalist>
    <p class="sub">${esc(L("File: {0}", file))}</p>`, { block: true, title: L("Name this print"), ok: L("Save") });
  const v = { name: cur, project: n.dataset.project || "" }, ni = $("#jnname"), pi = $("#jnproj");
  if (ni) { ni.oninput = () => (v.name = ni.value); setTimeout(() => ni.select(), 50); }
  if (pi) pi.oninput = () => (v.project = pi.value);
  if (!(await pr)) return;
  try { await api("api/job/name", { method: "POST", body: { file, name: v.name, project: v.project } }); toast(L("Saved")); loadPrinter(); }
  catch (err) { toast(err.message); }
}
document.addEventListener("click", (e) => { const n = e.target.closest(".jobname[data-file]"); if (n && n.dataset.file) renameJob(n); });
document.addEventListener("keydown", (e) => { const n = e.target.closest?.(".jobname[data-file]"); if (n && n.dataset.file && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); renameJob(n); } });
// ------------------------------------------------------------ short tour after the wizard
// A few spotlights on the main parts of the screen. Each step names candidate elements; the first visible one is
// highlighted, so the tour fits every navigation layout (hamburger, top bar, tab row, rail).
const TOUR = [
  { sel: ["#panel"], title: "Place a spool", text: "It all starts here: place a spool on the reader. PixxelSpool recognizes it and shows you where it belongs." },
  { sel: ["header .search"], title: "Search", text: "Type a color, number, line or place, and you instantly see where the matching spool is." },
  { sel: ["#cabs .slot", "#cabs"], row: true, title: "Your storage", text: "Every field is a place in your storage. Tap one to store a spool without a reader or to look at it." },
  { sel: ["#burger", "#nav"], title: "Menu", text: "Switch here between Storage, Print, Catalog, Statistics and Options." },
  { sel: ["#stats", "#bell"], multi: true, title: "Status and notices", text: "The status shows reader, printer and Home Assistant. The bell collects notices, for example when a spool is almost empty." },
];
let tour = null;
function tourTarget(step) {
  // the first match that is visible: the first storage may be folded or hidden
  for (const sel of step.sel) for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden") return el;
  }
  return null;
}
// the area a step highlights: its first visible element, or all of its visible elements together (union)
function tourRect(step) {
  const first = tourTarget(step); if (!first) return null;
  const at = first.getBoundingClientRect(), row = step.row && first.matches(".slot");
  if (!step.union && !row) return at;
  // row: the slot together with its neighbours on the same level
  const rs = (row ? [...first.parentElement.querySelectorAll(":scope > .slot")] : step.sel.map((sel) => $(sel))).filter(Boolean).map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && (!row || Math.abs(r.top - at.top) < 4));
  const top = Math.min(...rs.map((r) => r.top)), left = Math.min(...rs.map((r) => r.left));
  const bottom = Math.max(...rs.map((r) => r.bottom)), right = Math.max(...rs.map((r) => r.right));
  return { top, left, bottom, right, width: right - left, height: bottom - top };
}
function startTour(afterWizard = false) {
  document.body.classList.remove("hintdue");   // from here on the tour itself holds the questions back
  if (tour) return;
  closeNav();
  if (view !== "storage") showView("storage");
  const box = document.createElement("div");
  box.id = "tour";
  box.innerHTML = `<svg class="tourmask" hidden><path fill-rule="evenodd"/></svg><div class="tourspot"></div><div class="tourspot extra nomask" hidden></div><div class="tourtip" role="dialog" aria-live="polite"><b></b><p></p>
    <div class="tourfoot"><span class="tourdots"></span><button class="small tourskip"></button><button class="small primary tournext"></button></div></div>`;
  document.body.appendChild(box);
  tour = { i: 0, box, afterWizard };
  box.querySelector(".tourskip").onclick = () => endTour();
  box.querySelector(".tournext").onclick = () => tourGo(1);
  box.onclick = (e) => { if (e.target === box) tourGo(1); };
  addEventListener("resize", placeTour); addEventListener("scroll", placeTour, true);
  addEventListener("keydown", tourKey);
  tourGo(0);
}
function tourKey(e) {
  if (e.key === "Escape") endTour();
  else if (e.key === "ArrowRight" || e.key === "Enter") { e.preventDefault(); tourGo(1); }
  else if (e.key === "ArrowLeft") tourGo(-1);
}
function tourGo(d) {
  let i = tour.i + d;
  while (i >= 0 && i < TOUR.length && !tourTarget(TOUR[i])) i += d || 1;   // skip parts this layout does not show
  if (i < 0) i = tour.i;
  if (i >= TOUR.length) return endTour();
  tour.i = i;
  const st = TOUR[i], b = tour.box;
  b.querySelector(".tourtip b").textContent = L(st.title);
  b.querySelector(".tourtip p").textContent = L(st.text);
  b.querySelector(".tourdots").innerHTML = TOUR.map((_, k) => `<i class="${k === i ? "on" : ""}"></i>`).join("");
  b.querySelector(".tourskip").textContent = L("Skip");
  b.querySelector(".tourskip").hidden = i === TOUR.length - 1;
  b.querySelector(".tournext").textContent = i === TOUR.length - 1 ? L("Finished") : L("Next");
  const el = tourTarget(st), r = el.getBoundingClientRect(), head = tourHead(el);
  if (r.height > innerHeight - head - 24) scrollBy({ top: r.top - head - 16, behavior: "smooth" });      // taller than the page: from its top
  else if (r.top < head || r.bottom > innerHeight) el.scrollIntoView({ block: "center", behavior: "smooth" });
  placeTour(); setTimeout(placeTour, 400);
}
// the storage scrolls under the header: its frame ends there
const tourHead = (el) => el.closest("#cabs") ? Math.max(0, $("header")?.getBoundingClientRect().bottom || 0) : 0;
function placeTour() {
  if (!tour) return;
  const step = TOUR[tour.i], r = tourRect(step); if (!r) return;
  const pad = 6, b = tour.box, head = tourHead(tourTarget(step));
  const box = (q) => { const t = Math.max(head + 4, q.top - pad), l = Math.max(4, q.left - pad);
    return { top: t, left: l, h: Math.min(q.bottom + pad, innerHeight - 4) - t, w: Math.min(q.right + pad, innerWidth - 4) - l }; };
  const px = (q) => ({ top: q.top + "px", left: q.left + "px", width: q.w + "px", height: q.h + "px" });
  // multi: each element gets its own spot (e.g. status and bell, without the menu between them)
  const parts = step.multi ? step.sel.map((sel) => $(sel)).filter((el) => el && el.getBoundingClientRect().width > 0).map((el) => box(el.getBoundingClientRect())) : [];
  const multi = parts.length > 1, spot = b.querySelector(".tourspot"), extra = b.querySelector(".tourspot.extra"), mask = b.querySelector(".tourmask");
  spot.classList.toggle("nomask", multi); extra.hidden = !multi; mask.toggleAttribute("hidden", !multi);
  const { top, left, h, w } = box(r);
  Object.assign(spot.style, px(multi ? parts[0] : { top, left, h, w }));
  if (multi) {
    Object.assign(extra.style, px(parts[1]));
    const rr = (q, k = 18) => `M${q.left + k},${q.top}h${q.w - 2 * k}a${k},${k} 0 0 1 ${k},${k}v${q.h - 2 * k}a${k},${k} 0 0 1 -${k},${k}h-${q.w - 2 * k}a${k},${k} 0 0 1 -${k},-${k}v-${q.h - 2 * k}a${k},${k} 0 0 1 ${k},-${k}z`;
    mask.setAttribute("viewBox", `0 0 ${innerWidth} ${innerHeight}`);
    mask.querySelector("path").setAttribute("d", `M0,0H${innerWidth}V${innerHeight}H0z` + parts.map((q) => rr(q, Math.min(18, q.h / 2, q.w / 2))).join(""));
  }
  const tip = b.querySelector(".tourtip"), tw = tip.offsetWidth, th = tip.offsetHeight, gap = 12;
  let y = top + h + gap;
  if (y + th > innerHeight - 8) y = top - th - gap;                   // not enough room below: above
  if (y < 8) y = Math.min(innerHeight - th - 8, Math.max(8, top + 16)); // large targets: over the target
  const x = Math.min(innerWidth - tw - 8, Math.max(8, left + w / 2 - tw / 2));
  Object.assign(tip.style, { top: y + "px", left: x + "px" });
}
function endTour() {
  if (!tour) return;
  setPref("tourdone", "1");
  removeEventListener("resize", placeTour); removeEventListener("scroll", placeTour, true); removeEventListener("keydown", tourKey);
  const b = tour.box, after = tour.afterWizard; tour = null;
  b.classList.add("closing"); setTimeout(() => b.remove(), 300);
  if (after) { document.body.classList.add("hintdue"); setTimeout(async () => { await phoneTip(); batchHint(); }, 500); }
}
// QR code of the address and the three steps to the home screen (on the phone itself: a link instead of the code)
function phoneGuide(r, lead = "") {
  const share = `<svg class="iphshare" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5v11M8.2 7.2 12 3.5l3.8 3.7"/><path d="M8.5 10.5H6.8a1.3 1.3 0 0 0-1.3 1.3v7.4a1.3 1.3 0 0 0 1.3 1.3h10.4a1.3 1.3 0 0 0 1.3-1.3v-7.4a1.3 1.3 0 0 0-1.3-1.3h-1.7"/></svg>`;
  const step = (n, t) => `<li><span class="bhn">${n}</span><span>${t}</span></li>`;
  return `<div class="iphwrap">
      ${PHONE ? "" : `<div class="iphqr">${r.qr || ""}<code>${esc(r.url)}</code></div>`}
      <div class="iphtext">${lead}
        <ol class="bhsteps">${step(1, PHONE ? L("Open {0} in Safari.", extLink(r.url, r.url)) : esc(L("Scan the code with the camera and open the link in Safari.")))}${step(2, L("Tap Share {0} at the bottom.", share))}${step(3, esc(L("Choose “Add to Home Screen”, then “Add”.")))}</ol>
        <p class="sub iphand">${esc(L("Android: in Chrome open the menu ⋮ and choose “Add to Home screen”."))}</p></div></div>`;
}
// after the first setup on a computer (once), and under Options › Help: open PixxelSpool on the phone and put it
// on the home screen. Without remote access the address only works at home, the window says so.
async function phoneTip(force = false) {
  if (overview?.host?.direct === false) {     // Home Assistant app with direct access off: no address for the phone
    if (force) await ask(esc(L("Direct access in the home network is switched off. On your phone, open PixxelSpool in the Home Assistant app, in the sidebar.")),
      { title: L("PixxelSpool on your iPhone"), ok: L("Got it"), noCancel: true });
    return;
  }
  if (!force) {
    const done = SET().tips_seen || [];
    if (PHONE || isStandalone() || done.includes("phone1")) return;
    try { overview.settings = await api("api/settings", { method: "PUT", body: { tips_seen: [...done, "phone1"] } }); } catch (e) { return; }
  }
  let r; try { r = await api("api/phone"); } catch (e) { if (force) toast(tr(e.message)); return; }
  const go = await ask(`${phoneGuide(r, `<p class="sub">${esc(L("Put PixxelSpool on your home screen: it then opens like an app."))}</p>`)}
    <p class="iphnote${r.local ? " local" : ""}">${esc(!r.local ? L("This is your remote access address: it works at home and on the go.")
      : overview?.host?.remote === false ? L("This address only works in your home network (same Wi-Fi). On the go, open PixxelSpool in the Home Assistant app, in the sidebar.")
      : L("This address only works in your home network (same Wi-Fi). To use PixxelSpool on the go, set up remote access under Options › Remote access."))}</p>`,
    { block: true, cls: "phonedlg", title: L("PixxelSpool on your iPhone"), ok: L("Got it"), noCancel: true,
      extra: r.local && overview?.host?.remote !== false ? [{ label: L("Set up remote access"), value: "remote" }] : [] });
  if (go === "remote") openOpt("remotetool");
}
// after the first tour: a hint on the bulk inventory for everyone with many spools to put away
async function batchHint() {
  document.body.classList.remove("hintdue");   // its window is open from here on, which holds the questions back by itself
  const step = (n, t) => `<li><span class="bhn">${n}</span>${t}</li>`;
  const r = await ask(`<div class="bhint"><span class="bhico" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/></svg></span>
    <h3>${L("Many spools to put away?")}</h3>
    <p class="sub">${L("The bulk inventory saves you the work: scan all spools one after the other, PixxelSpool then suggests a slot for each.")}</p>
    <ol class="bhsteps">${step(1, L("Scan all spools"))}${step(2, L("Check the suggested slots"))}${step(3, L("Put them away"))}</ol>
    <div class="bhtips"><p>💡 ${T("batchLogo")}</p><p>📦 ${T("batchTip")}</p></div>
    <p class="sub bhlater">${L("You find it later under Options › Bulk inventory.")}</p>
    ${allSpools().length ? "" : `<p class="sub bhimp">${L("Already listed in another program?")} <button type="button" class="linkbtn" data-dx="0">${L("Import data")}</button></p>`}</div>`,
    { block: true, ok: T("batchStart"), cancel: L("Later"), extra: [{ label: L("Import data"), value: "import", hidden: true }] });
  if (r === true) manyStart();
  if (r === "import") openOpt("spoolmantool");
}
$("#touropen").onclick = () => startTour();


document.body.dataset.view = view;
applyLang();
// the arranging card's height, so the storage can scroll its last rows above it
if (window.ResizeObserver) new ResizeObserver(() => document.documentElement.style.setProperty("--sbh", ($("#sortbar").offsetHeight || 0) + "px")).observe($("#sortbar"));
const booted = refresh().then(render);
api("api/batch").then(async (b) => { batch = b; drawBatch(); await booted; manyResume(); });
connectLive();
// logo and name in the header lead back to the storage
document.querySelectorAll("header img.logo, header h1").forEach((el) => (el.onclick = () => {
  if (view !== "storage") showView("storage");
  window.scrollTo({ top: 0, behavior: "smooth" });
}));
// large colour preview from the swatch in the spool panel; closes with ×, Esc or a tap beside it
document.addEventListener("click", (e) => {
  if (!e.target.closest("[data-swzoom]") || panel?.kind !== "spool") return;
  const s = panel.spool, prev = document.activeElement;
  const box = document.createElement("div"); box.className = "swzoom"; box.setAttribute("role", "dialog"); box.setAttribute("aria-modal", "true");
  // the profile card: colour without the refill hatching, name, number, temperatures, what is left
  box.innerHTML = `<button class="swx" aria-label="${esc(T("close"))}">×</button>
    <img class="swcard" src="${cardCanvas(s).toDataURL("image/png")}" alt="${esc(`${s.line} ${cname(s)}`)}">
    <button type="button" class="swshare">${esc(L("Share profile card"))}</button>`;
  box.querySelector(".swshare").onclick = (ev) => { ev.stopPropagation(); shareCard(s); };
  document.body.append(box); requestAnimationFrame(() => box.classList.add("in"));
  const close = () => { document.removeEventListener("keydown", key, true); box.classList.remove("in"); setTimeout(() => box.remove(), 200); prev?.focus?.(); };
  const key = (ev) => { if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); close(); } };
  document.addEventListener("keydown", key, true);
  box.onclick = (ev) => { if (!ev.target.closest(".swcard, .swshare")) close(); };
  box.querySelector(".swx").focus();
});
