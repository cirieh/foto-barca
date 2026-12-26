/* Ripresa guidata: schermate, fotocamera, archivio sul telefono, invio. La logica e' in core.js. */
"use strict";
{
const $ = (id) => document.getElementById(id), C = Core, VERSIONE = "0.7", tr = Lingue.tr;
const ponte = window.Ponte || null;                // presente solo nell'app Android (android/): permessi, schermo, salvataggio e invio
const SCHERMI = ["inizio", "fogli", "prepara", "camera", "nativa", "mosso", "manca", "misure", "fine", "foto", "scheda"];
const BORDI = [["prua", "Vai a prua (davanti)"], ["dritta", "Vai sul lato destro"], ["poppa", "Vai a poppa (dietro)"], ["sinistra", "Vai sul lato sinistro"]];
const PER_BORDO = 2, LATO_VIVO = 1280, LATO_FOTO = 1600, FERMO_MS = 450;
const OBIETTIVO = {
  grandangolo: ["Obiettivo sbagliato", "È il grandangolo: porta lo zoom su 1x."], zoom: ["Zoom inserito", "Porta lo zoom su 1x e rifai la foto."],
  diverso: ["Obiettivo diverso dalle altre foto", "Usa sempre lo stesso, con lo zoom su 1x."], telefono: ["Foto di un altro telefono", "Tutte le foto vanno fatte con lo stesso telefono."],
};
let rif = [], rifiuti = 0;                     // marker delle ultime foto buone, per riconoscere un cambio di obiettivo
let st = null, sv = null, modo = "viva";      // st: stato salvato, sv: Survey ricostruito dalle foto

// ------------------------------------------------------------------ archivio sul telefono (sopravvive a chiusure e chiamate)
const db = {
  open() { return this._p || (this._p = new Promise((ok, no) => { const r = indexedDB.open("ripresa", 1); r.onupgradeneeded = () => { r.result.createObjectStore("foto", { keyPath: "n" }); r.result.createObjectStore("stato"); }; r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); })); },
  async do(store, mode, fn) { const d = await this.open(); return new Promise((ok, no) => { const t = d.transaction(store, mode), r = fn(t.objectStore(store)); t.oncomplete = () => ok(r && r.result); t.onerror = t.onabort = () => no(t.error); }); },
  put: (o) => db.do("foto", "readwrite", (s) => s.put(o)),
  all: () => db.do("foto", "readonly", (s) => s.getAll()),
  one: (n) => db.do("foto", "readonly", (s) => s.get(n)),
  state: () => db.do("stato", "readonly", (s) => s.get("st")),
  save: () => db.do("stato", "readwrite", (s) => s.put(st, "st")),
  async clear() { await db.do("foto", "readwrite", (s) => s.clear()); await db.do("stato", "readwrite", (s) => s.clear()); },
};
const nuovo = () => ({ barca: "", fogli: [], bordo: 0, bordoFoto: 0, tappa: "fogli", w: 0, h: 0, verso: null, misure: [], senzaMetro: false, salti: {}, n: 0, metodo: "", spostati: [], fermi: [], viste: 12, telefono: "", creato: new Date().toISOString() });

/** Rilievo di una barca oppure calibrazione del telefono: stesso percorso, richieste diverse. */
const calibra = () => st.scopo === "calibra", crea = () => (calibra() ? new C.Calib() : new C.Survey(st.fogli)), vedi = (m, w, h) => (calibra() ? C.boardIn(m, w, h) : C.sheetsIn(m, w, h));
function show(id) {
  for (const s of SCHERMI) $(s).hidden = s !== id;
  if (id !== "camera") viva.stop();
  if (ponte) ponte.fotocamera(id === "camera");
  scrollTo(0, 0);
}

// ------------------------------------------------------------------ marker in un processo a parte
const worker = new Worker("detect.js"), attese = new Map(); let kk = 0;
worker.onmessage = (e) => { const f = attese.get(e.data.k); attese.delete(e.data.k); if (f) f(e.data); };
const tela = (w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h });
const lavoro = tela(1, 1), lctx = lavoro.getContext("2d", { willReadFrequently: true });
function cerca(src, w, h, lato) {               // -> {markers, w, h, k} con k = scala rispetto all'originale
  const k = Math.min(1, lato / Math.max(w, h)), W = Math.round(w * k), H = Math.round(h * k);
  if (lavoro.width !== W || lavoro.height !== H) { lavoro.width = W; lavoro.height = H; }
  lctx.imageSmoothingQuality = "high"; lctx.drawImage(src, 0, 0, W, H);
  const img = lctx.getImageData(0, 0, W, H);
  return new Promise((ok) => { const n = ++kk; attese.set(n, (d) => ok({ markers: d.markers, ms: d.ms, w: W, h: H, k })); worker.postMessage({ k: n, img }, [img.data.buffer]); });
}

// ------------------------------------------------------------------ controllo della foto vera
function bordoDi(bmp, m, k) {                   // larghezza dei bordi di un marker, a piena risoluzione
  const c = m.corners.map((p) => ({ x: p.x / k, y: p.y / k })), x0 = Math.floor(Math.min(...c.map((p) => p.x))) - 16, y0 = Math.floor(Math.min(...c.map((p) => p.y))) - 16;
  const w = Math.ceil(Math.max(...c.map((p) => p.x))) - x0 + 16, h = Math.ceil(Math.max(...c.map((p) => p.y))) - y0 + 16;
  const t = tela(w, h), g = t.getContext("2d", { willReadFrequently: true }); g.drawImage(bmp, x0, y0, w, h, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data, px = (x, y) => { x = Math.max(0, Math.min(w - 1, x)); y = Math.max(0, Math.min(h - 1, y)); const i = 4 * (y * w + x); return 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]; };
  const gray = (x, y) => { const a = Math.floor(x), b = Math.floor(y), u = x - a, v = y - b; return px(a, b) * (1 - u) * (1 - v) + px(a + 1, b) * u * (1 - v) + px(a, b + 1) * (1 - u) * v + px(a + 1, b + 1) * u * v; };
  return C.edgeWidth(gray, c.map((p) => ({ x: p.x - x0, y: p.y - y0 })));
}
const mediana = (L) => { L = [...L].sort((a, b) => a - b); return L.length ? L[Math.floor(L.length / 2)] : Infinity; };
/** Nitidezza della foto: su al piu' 4 marker sparsi. */
const nitidezza = (bmp, markers, k) => { const step = Math.max(1, Math.floor(markers.length / 4)); return mediana(markers.filter((_, i) => i % step === 0).slice(0, 4).map((m) => bordoDi(bmp, m, k))); };
/** E foglio per foglio: dice se il fuoco e' caduto su uno solo. */
const nitidezzaFogli = (bmp, markers, k, views) => Object.fromEntries(Object.keys(views).filter((l) => l !== "#").map((l) => { const m = markers.filter((q) => C.letterOf(q.id) === l), b = mediana([m[0], m[m.length >> 1], m.at(-1)].map((q) => bordoDi(bmp, q, k))); return [l, isFinite(b) ? Math.round(b * 10) / 10 : null]; }));
const miniatura = (bmp) => { const w = 480, h = Math.round(w * bmp.height / bmp.width), t = tela(w, h), g = t.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(bmp, 0, 0, w, h); return new Promise((ok) => t.toBlob(ok, "image/jpeg", 0.8)); };
const inJpeg = (src, w, h) => new Promise((ok, no) => { const t = tela(w, h); t.getContext("2d").drawImage(src, 0, 0); t.toBlob((b) => (b ? ok(b) : no(new Error("foto non salvata"))), "image/jpeg", 0.95); });

/** Controlla e salva una foto. Ritorna {ok, titolo, testo, views, w, h}. Il giudizio e' sulla foto, non sull'anteprima. */
async function accetta(blob, verso, metodo, scatto = null) {
  const no = (titolo, testo, views = {}) => ({ ok: false, titolo, testo, views });
  let bmp; try { bmp = await createImageBitmap(blob); } catch { return no(tr("Foto non leggibile"), tr("Scatta ancora.")); }
  try {
    let u8 = new Uint8Array(await blob.arrayBuffer()), i = C.jpegInfo(u8);
    if (!i) { blob = await inJpeg(bmp, bmp.width, bmp.height); u8 = new Uint8Array(await blob.arrayBuffer()); i = C.jpegInfo(u8); }
    if (bmp.height > bmp.width) return no(tr("Foto in verticale"), tr("Gira il telefono in orizzontale e rifalla."));
    if (st.w && (i.w !== st.w || i.h !== st.h)) return no(tr("Foto di misura diversa"), tr("Usa sempre la stessa fotocamera, senza zoom."));
    if (!i.exif && st.verso != null && verso != null && verso !== st.verso) return no(tr("Telefono capovolto"), tr("Giralo dall'altra parte, come nelle prime foto."));
    const r = await cerca(bmp, bmp.width, bmp.height, LATO_FOTO), views = vedi(r.markers, r.w, r.h), good = sv.good(views);
    const bordo = st.tappa === "bordo";
    if (calibra() && !sv.useful(views).length) return no(tr("Foglio tagliato o troppo piccolo"), tr("Deve entrare quasi tutto e restare fermo."), views);
    if (!sv.known(views).length) return no(tr("Non vedo nessun foglio"), tr("Inquadra almeno un foglio e resta fermo: senza fogli la foto non si può usare."), views);
    const lim = C.sharpLimit(i.w), lar = nitidezza(bmp, r.markers, r.k);
    if (lar > lim) return no(tr("Foto mossa"), tr("Resta fermo ancora un secondo."), views);
    if (!bordo && !sv.useful(views).length) return no(good.length ? tr("Servono due fogli insieme") : tr("Fogli troppo piccoli o tagliati"), good.length ? tr("Fai un passo indietro.") : tr("Inquadrali interi, un po' più da vicino."), views);
    if (!bordo && !(sv.gain(views) > 0)) return no(calibra() ? tr("Non è la posizione richiesta") : tr("Questa vista c'è già"), calibra() ? tr(sv.goal().title) : "", views);
    // obiettivo: dati della foto se il telefono li lascia, e in ogni caso la prospettiva dei fogli
    const x = C.readExif(u8), foc = C.focal([r]), male = C.lensProblem({ r: foc, x }, { r: rif.length ? C.focal(rif) : null, x: st.exif || {} }, calibra() ? 0.4 : 0.2);
    if (male && ++rifiuti < 4) return no(...OBIETTIVO[male].map((x) => tr(x)), views);          // dopo tre rifiuti si accetta e si segnala: il cliente non resta bloccato
    rifiuti = 0;
    const d = new Date(), z = (v) => String(v).padStart(2, "0"), data = `${d.getFullYear()}:${z(d.getMonth() + 1)}:${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`;
    if (!i.exif) blob = new Blob([u8.slice(0, 2), C.exifSegment("webapp", `${st.telefono || st.dichiarato || "telefono"} ${i.w}x${i.h} ${metodo}`, data), u8.slice(2)], { type: "image/jpeg" });
    const rec = { n: st.n + 1, blob, w: i.w, h: i.h, exif: i.exif, metodo, data, bordo: bordo ? BORDI[st.bordo][0] : "", nitidezza: Math.round(lar * 10) / 10, views, x, dubbio: male, fogli_nitidezza: nitidezzaFogli(bmp, r.markers, r.k, views), scatto, mini: await miniatura(bmp), marker: { w: r.w, h: r.h, markers: r.markers } };
    st.n = rec.n; st.w = i.w; st.h = i.h; if (st.verso == null) st.verso = verso; st.metodo = metodo;
    if (!st.exif && Object.keys(x).length) st.exif = x;
    if (!male) rif = [...rif, rec.marker].slice(-6);
    sv.add(views, { n: rec.n }); if (calibra()) rec.i = sv.shots.at(-1).i;
    else { const ff = C.focal(rif.length ? rif : [rec.marker]); rec.px = sv.shots.at(-1).px = male || !ff || !(ff.sigma < 0.1) ? {} : C.precise(r.markers, r.w, r.h, ff.f); }
    try { await db.put(rec); } catch (e) { sv.shots.pop(); st.n--; throw e; }
    if (bordo && ++st.bordoFoto >= PER_BORDO) prossimoBordo();
    else if (!bordo && sv.done()) st.tappa = dopoFogli();
    await db.save();
    if (navigator.vibrate) navigator.vibrate(60);
    const mosso = calibra() ? null : C.findMoved(sv.shots.map((s) => s.px), sv.since);      // gia' qui, finche' il cliente e' a bordo
    ultima = rec; return { ok: true, titolo: tr("Presa"), testo: "", views, mosso: mosso && !(st.fermi || []).includes(mosso.sheet) ? mosso : null };
  } finally { bmp.close(); }
}
const dopoFogli = () => (calibra() || st.bordo >= BORDI.length ? "misure" : "bordo");
/** Un foglio si e' mosso: da quella foto in poi vale come uno nuovo, e servono altre foto solo per lui. */
let ultima = null, sospetto = null, pronto = null;
function chiediMosso(m) {
  sospetto = m || null; $("tMosso").textContent = m ? tr("Il foglio {0} si è mosso?", m.sheet) : tr("Quale foglio si è mosso?");
  $("nMosso").textContent = m ? tr("Tra la foto {0} e la {1} sembra aver cambiato posizione. Guardalo: la carta si è sollevata, o qualcuno l'ha urtato?", sv.shots[m.last].n, sv.shots[m.first].n) : tr("Tocca la sua lettera."); $("lMosso").hidden = !!m && m.sure;
  const sc = m ? m.sheet : ""; $("lMosso").innerHTML = sv.sheets.map((l) => `<button type="button" aria-pressed="${l === sc}">${l}</button>`).join(""); $("bMosso").textContent = m ? tr("Sì, si è mosso") : tr("Avanti"); $("bMosso").disabled = !sc; $("bFermo").textContent = m ? tr("No, è fermo") : tr("Torna indietro"); show("mosso");
}
$("lMosso").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; for (const x of $("lMosso").children) x.setAttribute("aria-pressed", x === b); $("bMosso").disabled = false; if (sospetto) $("tMosso").textContent = tr("Il foglio {0} si è mosso?", b.textContent); };
$("bMosso").onclick = async () => {
  const b = $("lMosso").querySelector("[aria-pressed=true]"); if (!b) return; const l = b.textContent, last = sospetto && sospetto.sheet === l ? sospetto.last : sospetto ? sospetto.last : sv.shots.length - 1;
  if (sv.shots.slice(0, last + 1).some((s) => s.views[l])) { st.spostati.push({ foglio: l, dopo: sv.shots[last].n }); sv.moved(l, last); st.salti = sv.skips; if (!sv.done()) st.tappa = "foto"; }
  st.misure = []; pronto = null; await db.save(); scattare();
};
$("bFermo").onclick = async () => { if (sospetto) { (st.fermi = st.fermi || []).push(sospetto.sheet); await db.save(); } if (st.tappa === "misure") fineFoto(); else scattare(); };
function prossimoBordo() { st.bordoFoto = 0; if (++st.bordo >= BORDI.length) st.tappa = "misure"; }

/** Istruzione corrente, sia dal vivo sia con l'app Fotocamera. */
function istruzione(views) {
  if (st.tappa === "bordo") {
    const t = tr(BORDI[st.bordo][1]), g = sv.good(views);
    return { state: g.length ? "bordo" : "cerca", title: t, text: tr("Inquadra il bordo e almeno un foglio, poi scatta. Foto {0} di {1}.", st.bordoFoto + 1, PER_BORDO), bordo: true };
  }
  return sv.instruction(views);
}
function salta() {
  if (st.tappa === "bordo") { prossimoBordo(); st.saltiBordo = (st.saltiBordo || 0) + 1; }
  else { const g = sv.goal(ultime); if (g) { sv.skip(g); st.salti = sv.skips; } if (sv.done()) st.tappa = dopoFogli(); }
  return db.save();
}
let ultime = {};

// ------------------------------------------------------------------ disegni comuni
function scrivi(box, i, cls = "") {
  box.className = "istr " + cls; const s = box.querySelector("strong"); if (s.textContent !== i.title) s.textContent = i.title;
  box.querySelector("span").textContent = i.text || ""; const f = box.querySelector(".freccia");
  f.toggleAttribute("hidden", !i.arrow); if (i.arrow) f.style.transform = `rotate(${Math.atan2(i.arrow.dx, -i.arrow.dy) * 180 / Math.PI}deg)`;
}
const TAVOLA = []; for (let r = 0; r < 9; r++) for (let c = r % 2; c < 7; c += 2) TAVOLA.push([c * 27 - C.BW / 2, C.BH / 2 - r * 27]);      // caselle nere
let coricato = true;                                     // come sta il foglio adesso: la sagoma lo segue
const formato = () => (st.w ? st.w / st.h : 4 / 3);
/** L'inquadratura da ottenere: cornice, posizioni gia' fatte, foglio con la scacchiera al suo posto. */
function disegnoVista(goal, fatte) {
  const W = 400, H = Math.round(W / formato()), pt = (q) => q.map(([x, y]) => `${(x * W).toFixed(1)},${(y * H).toFixed(1)}`).join(" "), ok = fatte ? fatte.shots.filter((s) => C.VISTE[s.i]).map((s) => `<circle cx="${C.sagoma(s.i, coricato, W / H).mid[0] * W}" cy="${C.sagoma(s.i, coricato, W / H).mid[1] * H}" r="9" fill="#0fa596"/>`) : [];
  let f = ""; if (goal) { const s = C.sagoma(goal.i, coricato, W / H); f = `<polygon points="${pt(s.quad)}" fill="#fff" stroke="#d93a0b" stroke-width="7" stroke-linejoin="round"/>${TAVOLA.map(([x, y]) => `<polygon points="${pt([s.P(x, y), s.P(x + 27, y), s.P(x + 27, y - 27), s.P(x, y - 27)])}" fill="#0b1f24"/>`).join("")}`; }
  return `<svg viewBox="-6 -6 ${W + 12} ${H + 12}"><rect width="${W}" height="${H}" rx="14" fill="#e3f0f1" stroke="#0b1f24" stroke-width="6"/>${f}${ok.join("")}</svg>`;
}
function pianta(el, goal) {
  if (calibra()) { el.innerHTML = disegnoVista(goal, sv); return; }
  const W = sv.map(), c = sv.counts(), pos = {}, L = sv.sheets, noti = L.filter((l) => W[l]);
  noti.forEach((l) => { pos[l] = [W[l].t[0], -W[l].t[1]]; });
  const xs = noti.map((l) => pos[l][0]), ys = noti.map((l) => pos[l][1]), x0 = Math.min(0, ...xs), y0 = Math.min(0, ...ys), lato = Math.max(900, Math.max(0, ...xs) - x0, Math.max(0, ...ys) - y0), k = 130 / lato;
  const at = (l) => [32 + (pos[l][0] - x0) * k, 32 + (pos[l][1] - y0) * k], ignoti = L.filter((l) => !W[l]);
  const H = Math.max(64, 64 + (Math.max(0, ...ys) - y0) * k), vuole = goal ? (goal.kind === "foglio" ? [goal.sheet] : [goal.a, goal.b]) : [];
  const q = (l, x, y) => { const p = Math.min(1, c[l] / C.NEED), r = 15, on = vuole.includes(l); return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><rect x="${-r}" y="${-r}" width="30" height="30" rx="5" fill="#fff" stroke="${on ? "#d93a0b" : "#0b1f24"}" stroke-width="${on ? 4 : 2}"/><rect x="${-r + 2}" y="${r - 2 - 26 * p}" width="26" height="${26 * p}" rx="3" fill="#8fd3cd"/><text y="6.5" text-anchor="middle" font-size="19" font-weight="800" fill="#0b1f24" font-family="system-ui,sans-serif">${l}</text></g>`; };
  const righe = Math.ceil(ignoti.length / 6), leg = [], w = sv.weakLinks();
  for (const [i, a] of noti.entries()) for (const b of noti.slice(i + 1)) if (sv.shots.filter((s) => sv.good(s.views).includes(a) && sv.good(s.views).includes(b)).length >= C.MIN) leg.push([at(a), at(b)]);
  const h = noti.length ? H : 0;
  el.innerHTML = `<svg viewBox="0 0 196 ${h + righe * 34 + 4}">${leg.map(([a, b]) => `<path d="M${a}L${b}" stroke="#005c69" stroke-width="3" opacity=".35"/>`).join("")}${noti.map((l) => q(l, ...at(l))).join("")}${ignoti.map((l, i) => q(l, 18 + (i % 6) * 32, h + 18 + Math.floor(i / 6) * 34)).join("")}</svg>`;
}

// ------------------------------------------------------------------ fotocamera dal vivo
const viva = {
  stream: null, cap: null, on: false, prev: null, da: 0, blocco: false, msg: null,
  async start() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error("no");
    const giro = window.DeviceMotionEvent; this.rot = 0;                                      // il giroscopio aiuta solo quando non si vedono fogli
    try { if (giro && giro.requestPermission) await giro.requestPermission(); } catch { /* facoltativo */ }
    addEventListener("devicemotion", this.moto = (e) => { const r = e.rotationRate; if (r) this.rot = Math.hypot(r.alpha || 0, r.beta || 0, r.gamma || 0); });
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 3840 }, height: { ideal: 2160 } } });
    await this.principale();
    const v = $("video"), t = this.stream.getVideoTracks()[0]; v.srcObject = this.stream; await v.play();
    try { const c = t.getCapabilities ? t.getCapabilities() : {}; if (c.zoom) await t.applyConstraints({ advanced: [{ zoom: Math.max(1, c.zoom.min) }] }); } catch { /* senza zoom regolabile */ }
    const s = t.getSettings ? t.getSettings() : {}; st.camera = { ...st.camera, nome: t.label, larghezza: s.width, altezza: s.height, zoom: s.zoom, fuoco_m: s.focusDistance };
    this.cap = null; if ("ImageCapture" in window) try { this.cap = new ImageCapture(t); } catch { /* si usa il fotogramma */ }
    this.max = null;
    if (this.cap && st.metodo !== "fotogramma") try {
      const c = await Promise.race([this.cap.getPhotoCapabilities(), new Promise((_, no) => setTimeout(() => no(new Error("lenta")), 2000))]); if (c.imageWidth && c.imageWidth.max) this.max = [c.imageWidth.max, c.imageHeight.max];
      const f = this.max && this.max[0] / this.max[1];                 // cio' che si vede deve essere cio' che si fotografa: stesso formato, 4:3 su quasi tutti i telefoni
      if (f && Math.abs(f / (v.videoWidth / v.videoHeight) - 1) > 0.05) await t.applyConstraints({ width: { ideal: 1920 }, height: { ideal: Math.round(1920 / f) }, aspectRatio: { ideal: f } });
    } catch (e) { console.info("formato dell'anteprima", e.message); }
    t.onended = () => { if (this.on) { errCamera(tr("La fotocamera si è chiusa. Riaprila: le foto già fatte ci sono ancora.")); show("prepara"); } };
    try { this.luce = await navigator.wakeLock.request("screen"); } catch { /* lo schermo puo' spegnersi */ }
    this.on = true; this.prev = null; this.da = 0; this.blocco = false; this.msg = null; this.ciclo();
  },
  /** Se il browser ha aperto un obiettivo diverso dal principale, passa a quello. I nomi si leggono solo dopo il permesso. */
  async principale() {
    try {
      const devs = await navigator.mediaDevices.enumerateDevices(), voglio = C.pickCamera(devs), t = this.stream.getVideoTracks()[0];
      st.camera = { disponibili: devs.filter((d) => d.kind === "videoinput").map((d) => d.label) };
      if (!voglio || voglio.label === t.label) return;
      t.stop(); const video = { width: { ideal: 3840 }, height: { ideal: 2160 } };
      try { this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...video, deviceId: { exact: voglio.deviceId } } }); }
      catch { this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...video, facingMode: { ideal: "environment" } } }); }
    } catch (e) { console.warn("scelta obiettivo", e); if (!this.stream.active) throw e; }
  },
  stop() {
    this.on = false; if (this.moto) removeEventListener("devicemotion", this.moto);
    if (this.stream) this.stream.getTracks().forEach((t) => { t.onended = null; t.stop(); }); this.stream = null; $("video").srcObject = null;
    if (this.luce) this.luce.release().catch(() => {}); this.luce = null;
  },
  /** Quello che la fotocamera dice di se' adesso: non tutti i telefoni rispondono a tutto. */
  impostazioni() {
    const t = this.stream && this.stream.getVideoTracks()[0], s = t && t.getSettings ? t.getSettings() : {}, o = {};
    for (const k of ["focusMode", "focusDistance", "iso", "exposureTime", "colorTemperature", "zoom"]) if (s[k] != null && s[k] !== 0) o[k] = s[k];
    return Object.keys(o).length ? o : null;
  },
  dati() {
    const v = $("video"), s = this.impostazioni() || {}, L = [this.max ? tr("Foto fino a {0}", misura(...this.max)) : tr("Anteprima {0}", misura(v.videoWidth, v.videoHeight))];
    if (s.focusDistance) L.push(tr("Fuoco a {0} m", num(s.focusDistance, 1)));
    if (ultima) L.push(tr("Ultima: {0}, nitidezza {1}", misura(ultima.w, ultima.h), tr(C.sharpness(ultima.nitidezza, ultima.w))));
    const t = L.join("\n"); if ($("dati").textContent !== t) $("dati").textContent = t;
  },
  verso() { return screen.orientation ? screen.orientation.angle : null; },
  async ciclo() {
    while (this.on) {
      const v = $("video"), t0 = performance.now();
      if (!this.blocco && v.videoWidth > v.videoHeight && !document.hidden) {
        const r = await cerca(v, v.videoWidth, v.videoHeight, LATO_VIVO); if (!this.on) break;
        if (!this.blocco) await this.passo(r, t0);
      }
      await new Promise((ok) => setTimeout(ok, Math.max(20, 90 - (performance.now() - t0))));
    }
  },
  async passo(r, t) {
    const views = vedi(r.markers, r.w, r.h), vel = this.prev ? C.speed(this.prev.markers, r.markers, (t - this.prev.t) / 1000, r.w) : null;
    this.prev = { markers: r.markers, t }; ultime = views;
    const i = istruzione(views), fermo = vel != null && vel < C.STILL;
    this.disegna(r, views, i); barra(); this.dati(); pianta($("camera").querySelector(".pianta"), i.goal);
    if (!fermo || i.state !== "fermo") this.da = 0; else if (!this.da) this.da = t;
    const q = this.da ? Math.min(1, (t - this.da) / FERMO_MS) : 0; $("anello").style.strokeDashoffset = 264 * (1 - q);
    if (this.msg && t < this.msg.fino) scrivi($("istr"), this.msg, this.msg.cls);
    else if (i.state === "cerca" && this.rot > 60) scrivi($("istr"), { title: tr("Più piano"), text: tr("Muovi il telefono lentamente.") });
    else scrivi($("istr"), i, i.state === "fermo" ? "fermo" : "");
    if (q >= 1 && !(this.msg && t < this.msg.fino)) await this.scatta();
  },
  async prendi() {                                  // foto a piena risoluzione se il telefono la da', altrimenti il fotogramma
    const v = $("video"), frame = () => inJpeg(v, v.videoWidth, v.videoHeight);
    if (!this.cap || st.metodo === "fotogramma") return [await frame(), "fotogramma"];
    try {
      let o = {}; try { const c = await this.cap.getPhotoCapabilities(); if (c.imageWidth && c.imageWidth.max) o = { imageWidth: c.imageWidth.max, imageHeight: c.imageHeight.max }; } catch { /* misura predefinita */ }
      const b = await Promise.race([this.cap.takePhoto(o).catch(() => this.cap.takePhoto()), new Promise((_, no) => setTimeout(() => no(new Error("lenta")), 8000))]);
      const m = await createImageBitmap(b), grande = Math.max(m.width, m.height) >= v.videoWidth; m.close();
      if (grande || st.metodo === "foto") return [b, "foto"];
    } catch (e) { console.warn("takePhoto", e); if (st.metodo === "foto") throw e; }
    return [await frame(), "fotogramma"];
  },
  async scatta() {
    if (this.blocco) return; this.blocco = true; this.da = 0; $("lampo").classList.remove("on");
    try {
      const verso = this.verso(), impo = this.impostazioni(), [b, metodo] = await this.prendi(); void $("lampo").offsetWidth; $("lampo").classList.add("on");
      scrivi($("istr"), { title: tr("Controllo la foto"), text: "" }, "fermo");
      const r = await accetta(b, verso, metodo, impo); if (!this.on) return;
      this.msg = { title: r.titolo, text: r.testo, cls: r.ok ? "fermo" : "errore", fino: performance.now() + (r.ok ? 500 : 2200) };
      if (r.mosso) return chiediMosso(r.mosso);
      if (r.ok && st.tappa === "misure") return fineFoto();
      if (r.ok && Math.max(st.w, st.h) < 3000 && !st.avvisatoRis) { st.avvisatoRis = true; await db.save(); show("prepara"); errCamera(tr("Da qui il telefono scatta solo a {0}x{1}: poco per misurare bene. Meglio usare la sua app Fotocamera: ti guido lo stesso.", st.w, st.h), true); }
    } catch (e) { console.error(e); this.msg = { title: tr("Scatto non riuscito"), text: piena(e) ? tr("La memoria del telefono è piena.") : tr("Riprova."), cls: "errore", fino: performance.now() + 2500 }; }
    finally { this.blocco = false; this.prev = null; const v = $("video"); if (this.on && v.paused) v.play().catch(() => {}); }
  },
  disegna(r, views, i) {
    const c = $("sopra"); if (c.width !== r.w || c.height !== r.h) { c.width = r.w; c.height = r.h; }
    const g = c.getContext("2d"), n = sv.counts(); g.clearRect(0, 0, r.w, r.h); g.lineWidth = r.w / 200; g.textAlign = "center"; g.textBaseline = "middle"; g.font = `800 ${r.w / 26}px system-ui,sans-serif`;
    if (calibra()) {
      const v = views["#"], via = (P) => { P.forEach(([x, y], k) => g[k ? "lineTo" : "moveTo"](x * r.w, y * r.h)); g.closePath(); }; if (v) coricato = sv.lying(v);
      if (!i || !i.goal) return; const s = C.sagoma(i.goal.i, coricato, r.w / r.h), ok = i.state === "fermo", u = r.w / 100;
      g.fillStyle = "#0b1f2480"; g.beginPath(); g.rect(0, 0, r.w, r.h); via(s.quad); g.fill("evenodd");                              // fuori dalla sagoma piu' scuro
      if (!v || !ok) { g.globalAlpha = 0.3; g.fillStyle = "#fff"; g.beginPath(); for (const [x, y] of TAVOLA) via([s.P(x, y), s.P(x + 27, y), s.P(x + 27, y - 27), s.P(x, y - 27)]); g.fill(); g.globalAlpha = 1; }
      g.lineJoin = "round"; g.strokeStyle = "#0b1f24"; g.lineWidth = 1.3 * u; g.beginPath(); via(s.quad); g.stroke(); g.strokeStyle = ok ? "#38d6c4" : "#fff"; g.lineWidth = 0.8 * u; if (!ok) g.setLineDash([2.4 * u, 1.4 * u]); g.stroke(); g.setLineDash([]);
      if (v && !ok) {
        g.strokeStyle = "#ff6a3d"; g.lineWidth = 0.6 * u; g.beginPath(); via(v.quad); g.stroke();
        const a = [0, 1].map((k) => v.quad.reduce((q, p) => q + p[k] / 4, 0) * (k ? r.h : r.w)), b = [0, 1].map((k) => s.quad.reduce((q, p) => q + p[k] / 4, 0) * (k ? r.h : r.w)), d = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (d > 6 * u) { const t = Math.atan2(b[1] - a[1], b[0] - a[0]); g.save(); g.translate(...a); g.rotate(t); g.beginPath(); g.moveTo(0, -u); g.lineTo(d - 4 * u, -u); g.lineTo(d - 4 * u, -2.8 * u); g.lineTo(d, 0); g.lineTo(d - 4 * u, 2.8 * u); g.lineTo(d - 4 * u, u); g.lineTo(0, u); g.closePath(); g.fillStyle = "#ff6a3d"; g.strokeStyle = "#fff"; g.lineWidth = 0.4 * u; g.fill(); g.stroke(); g.restore(); }
      }
      $("camera").classList.toggle("sotto", s.mid[1] < 0.48); return;                                                             // il messaggio sta dalla parte opposta
    }
    const f = 0.76 * r.w, pr = (T, x, y) => { const p = T.R.map((q, i) => q[0] * x + q[1] * y + T.t[i]); return [r.w / 2 + f * p[0] / p[2], r.h / 2 + f * p[1] / p[2]]; };
    for (const l in views) {
      const T = views[l].T, P = [[-100, 142], [100, 142], [100, -142], [-100, -142]].map(([x, y]) => pr(T, x, y)), mio = sv.sheets.includes(l);
      g.strokeStyle = !mio ? "#999" : views[l].ok ? (n[l] >= C.NEED ? "#0fa596" : "#0b1f24") : "#d93a0b"; g.beginPath(); P.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); g.closePath(); g.stroke();
      const [x, y] = pr(T, 0, 0), s = r.w / 20; g.fillStyle = "#0b1f24"; g.fillRect(x - s / 2, y - s / 2, s, s); g.fillStyle = "#fff"; g.fillText(l, x, y + 1);
    }
  },
};
const piena = (e) => /quota/i.test(e && (e.name + e.message));
function barra() { const q = calibra() ? sv.progress() : st.tappa === "bordo" ? 0.8 + 0.2 * (st.bordo * PER_BORDO + st.bordoFoto) / (BORDI.length * PER_BORDO) : 0.8 * sv.progress(), b = $("camera").querySelector(".barra"); b.firstElementChild.style.width = 100 * q + "%"; b.setAttribute("aria-valuenow", Math.round(100 * q)); }
function errCamera(t, nativa) { $("eCamera").hidden = !t; $("eCamera").textContent = t || ""; $("bNativa").className = nativa ? "si" : "testo"; $("bNativa").textContent = nativa ? tr("Usa l'app Fotocamera") : tr("La fotocamera non si apre?"); $("bCamera").className = nativa ? "" : "si"; }

async function apriViva() {
  modo = "viva"; errCamera(""); $("bCamera").disabled = true; show("camera"); $("camera").classList.toggle("calibra", calibra());
  try { await viva.start(); }
  catch (e) {
    viva.stop(); show("prepara");
    errCamera(!isSecureContext ? tr("Questa pagina va aperta da un indirizzo https.") : e.name === "NotAllowedError" ? ponte ? tr("Il telefono non ha dato il permesso di usare la fotocamera. Consentilo nelle impostazioni del telefono, alla voce App, oppure usa l'app Fotocamera.") : tr("Il telefono non ha dato il permesso di usare la fotocamera. Consentilo nelle impostazioni del browser, oppure usa l'app Fotocamera.") : tr("La fotocamera non si apre da qui. Usa l'app Fotocamera: ti guido lo stesso."), true);
  } finally { $("bCamera").disabled = false; }
}

// ------------------------------------------------------------------ con l'app Fotocamera
function apriNativa(r) {
  modo = "nativa"; show("nativa"); const box = $("nativa").querySelector(".istr"), i = istruzione(ultime);
  if (r && !r.ok) scrivi(box, { title: r.titolo, text: r.testo }, "errore");
  else if (calibra()) scrivi(box, { title: tr("Fai una foto come questa"), text: i.text }, "");
  else scrivi(box, { ...i, title: i.state === "fermo" ? tr("Scatta da qui") : i.title }, "");
  $("nNativa").textContent = (r && r.ok ? tr("Foto {0} presa. ", st.n) : "") + tr("Telefono in orizzontale, niente zoom, fermo quando scatti."); pianta($("nativa").querySelector(".pianta"), i.goal);
}
$("scattoNativo").onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  scrivi($("nativa").querySelector(".istr"), { title: tr("Controllo la foto"), text: "" }, "fermo");
  let r; try { r = await accetta(f, null, "app fotocamera"); } catch (x) { console.error(x); r = { ok: false, titolo: tr("Foto non salvata"), testo: piena(x) ? tr("La memoria del telefono è piena.") : tr("Riprova.") }; }
  if (r.views && Object.keys(r.views).length) ultime = r.views;
  if (r.mosso) chiediMosso(r.mosso); else if (r.ok && st.tappa === "misure") fineFoto(); else apriNativa(r);
};
const scattare = () => (modo === "nativa" ? apriNativa() : apriViva());

// ------------------------------------------------------------------ fine delle foto, misure, invio
function mancanze() {                             // [[testo, valori...], [testo, valori...]]: tradotti solo a schermo
  if (calibra()) { const n = sv.shots.length, k = sv.corners(), o = []; if (n < C.VISTE.length) o.push([["Solo {0} foto", n], ["Ne servono almeno {0}.", C.VISTE.length]]); if (k < 4) o.push([["Mancano {0} angoli dell'inquadratura", 4 - k], ["Lì l'obiettivo deforma di più: senza quelle foto la calibrazione non vale ai bordi."]]); return o; }
  const c = sv.counts(), out = [], zero = sv.sheets.filter((l) => !c[l]), poche = sv.sheets.filter((l) => c[l] && c[l] < C.MIN);
  if (zero.length) out.push([["Fogli mai ripresi: {0}", zero.join(", ")], ["Se non li hai messi, torna all'elenco dei fogli e toglili."]]);
  if (poche.length) out.push([["Fogli ripresi poco: {0}", poche.join(", ")], ["Servono almeno {0} foto da lati diversi.", C.MIN]]);
  for (const w of sv.weakLinks()) if (!w.a.concat(w.b).some((l) => zero.includes(l))) { const [a, b] = sv._near(w); out.push([["Fogli {0} e {1} quasi mai insieme", a, b], ["Servono almeno {0} foto che li mostrino tutti e due.", C.MIN]]); }
  if (st.bordo < BORDI.length) out.push([["Bordo della barca"], ["Non è stato ripreso tutto il giro."]]);
  return out;
}
const mancaQui = () => mancanze().map((r) => r.map((x) => tr(...x)));
/** Telefono e obiettivo ricavati da tutte le foto. */
async function apparecchio() {
  const f = await db.all(), m = f.filter((q) => q.marker && !q.dubbio).map((q) => q.marker), passo = Math.max(1, Math.ceil(m.length / 12)), r = m.length ? C.focal(m.filter((_, i) => i % passo === 0)) : null, x = st.exif || {};
  return {
    modello: x.model || st.telefono || st.dichiarato || "", origine: x.model ? "dati della foto" : st.telefono && !/^iP/.test(st.telefono) ? (ponte ? "app" : "browser") : st.dichiarato ? "scritto dal cliente" : "", marca: x.make || (ponte ? ponte.marca() : ""), dichiarato: st.dichiarato || "",
    obiettivo: C.lensType(r), focale_eq_mm: r ? Math.round(C.eq(r.f) * 10) / 10 : null, incertezza_percento: r && isFinite(r.sigma) ? Math.round(1000 * r.sigma) / 10 : null, exif: x, camera: st.camera || null, fotocamere: fotocamere(), foto_dubbie: f.filter((q) => q.dubbio).map((q) => q.n),
  };
}
const voci = (el, L) => { el.replaceChildren(...L.map(([a, b]) => { const li = document.createElement("li"), t = document.createElement("b"); t.textContent = a; li.append(t, b || ""); return li; })); };
async function fineFoto() { const m = mancaQui(); if (m.length) { voci($("lManca"), m); show("manca"); } else await misure(); }
async function misure() {
  if (calibra()) return fine();
  st.tappa = "misure"; const P = sv.pairs(); if (!P.length) return fine();
  st.misure = P.map((p) => st.misure.find((m) => m.a === p.a && m.b === p.b) || { a: p.a, b: p.b, testo: "", unita: "cm", stima: p.mm }); await db.save();
  $("lMisure").innerHTML = st.misure.map((m, i) => `<div class="misura"><label for="m${i}">${tr("Dal foglio {0} al foglio {1}", m.a, m.b)}</label><input id="m${i}" inputmode="decimal" autocomplete="off"><select id="u${i}" aria-label="${tr("Unità")}"><option>cm</option><option>mm</option><option>m</option></select></div>`).join("");
  st.misure.forEach((m, i) => { $("m" + i).value = m.testo; $("u" + i).value = m.unita; }); $("eMisure").textContent = ""; show("misure");
}
$("bMisure").onclick = async () => {
  for (const [i, m] of st.misure.entries()) {
    m.testo = $("m" + i).value.trim(); m.unita = $("u" + i).value; m.mm = m.testo ? C.toMm(m.testo, m.unita) : null;
    if (m.testo && m.mm == null) { $("eMisure").textContent = tr("Controlla la misura da {0} a {1}: numero o unità non tornano.", m.a, m.b); $("m" + i).focus(); return; }
    const k = m.mm && m.mm / m.stima;                                    // stima grossolana: serve solo a scoprire unita' o fogli scambiati
    if (k && (k < 0.6 || k > 1.6) && m.dubbio !== m.mm) { m.dubbio = m.mm; $("eMisure").textContent = tr("Da {0} a {1} mi aspettavo circa {2} cm. Ricontrolla; se è giusta, premi ancora Avanti.", m.a, m.b, Math.round(m.stima / 100) * 10); $("m" + i).focus(); return; }
  }
  if (!st.misure.some((m) => m.mm)) { $("eMisure").textContent = tr("Scrivi almeno una misura."); return; }
  st.senzaMetro = false; await db.save(); fine();
};
$("bSenza").onclick = async () => { st.senzaMetro = true; await db.save(); fine(); };
async function fine() {
  st.tappa = "fine"; await db.save(); const m = mancaQui(), mis = st.misure.filter((x) => x.mm);
  const ap = await apparecchio(), ob = { principale: tr("Obiettivo principale"), grandangolo: tr("Grandangolo: le foto non vanno bene"), zoom: tr("Zoom inserito: le foto non vanno bene"), incerto: tr("Obiettivo non riconosciuto") }[ap.obiettivo];
  $("tFine").textContent = m.length ? tr("Foto fatte, con qualcosa che manca") : tr("Foto complete");
  const mv = (st.spostati || []).map((m) => m.foglio); voci($("lFine"), [...(mv.length ? [[tr("Fogli spostati: {0}", [...new Set(mv)].join(", ")), tr("Ne terremo conto noi: non rimetterli a posto.")]] : []), [calibra() ? tr("{0} foto del foglio di calibrazione", sv.shots.length) : tr("{0} foto, {1} fogli", sv.shots.length, sv.sheets.length), ""], calibra() ? [tr("Da ora usa sempre questo stesso modo di scattare"), st.metodo === "app fotocamera" ? tr("App Fotocamera, telefono in orizzontale, zoom 1x.") : ponte ? tr("Questa app, telefono in orizzontale, zoom 1x.") : tr("Questa pagina, telefono in orizzontale, zoom 1x.")] : [mis.length ? mis.length === 1 ? tr("1 misura col metro") : tr("{0} misure col metro", mis.length) : tr("Nessuna misura col metro"), mis.length ? "" : tr("Appena puoi, misura e mandacela.")], [ap.modello || tr("Telefono non riconosciuto"), ap.focale_eq_mm ? tr("{0}, circa {1} mm", ob, Math.round(ap.focale_eq_mm)) : ob], ...m]);
  $("aFine").hidden = calibra(); $("eFine").textContent = ""; show("fine");
}
async function pacchetto() {
  const foto = await db.all(), nome = (n) => `foto_${String(n).padStart(3, "0")}.jpg`, r3 = (v) => Math.round(v);
  const info = {
    schema: 2, tipo: calibra() ? "calibrazione" : "rilievo", apparecchio: await apparecchio(), programma: `Ripresa guidata ${VERSIONE}${ponte ? ` (app Android ${ponte.android()})` : ""}`, barca: st.barca, fogli: st.fogli, creato: st.creato, telefono: st.telefono, browser: navigator.userAgent, lingua: Lingue.codice, formato: [st.w, st.h], completo: !mancanze().length, mancanze: mancanze().map((x) => Lingue.it(...x[0])), saltati: st.salti, spostati: (st.spostati || []).map((m) => ({ foglio: m.foglio, dopo: nome(m.dopo) })), extra: sv.extra(),
    misure: st.misure.filter((m) => m.mm).map(({ a, b, mm }) => ({ a, b, mm })),
    foto: foto.map((f) => ({ file: nome(f.n), metodo: f.metodo, bordo: f.bordo, bordo_marker_px: f.nitidezza, exif_originale: f.exif, exif: f.x || {}, pixel: [f.w, f.h], byte: f.blob.size, nitidezza: C.sharpness(f.nitidezza, f.w), nitidezza_fogli_px: f.fogli_nitidezza || {}, mm_per_pixel: scala(f), scatto: f.scatto || null, obiettivo_dubbio: f.dubbio || "", fogli: Object.keys(f.views).sort(), camera_mm: Object.fromEntries(Object.entries(f.views).map(([l, v]) => [l, v.cam.map(r3)])) })),
  };
  const mis = info.misure.map((m) => `${m.a}-${m.b}=${String(m.mm).replace(".", ",")}`).join("\r\n");
  const files = [...foto.map((f) => ({ name: nome(f.n), blob: f.blob })), { name: "ripresa.json", blob: new Blob([JSON.stringify(info, null, 1)]) }, { name: "distanze.txt", blob: new Blob([mis + "\r\n"]) }];
  const z = await C.zip(files, (q) => { $("eFine").textContent = tr("Preparo il file: {0}%", Math.round(100 * q)); });
  const base = (calibra() ? `calibrazione ${st.telefono && !/^iP/.test(st.telefono) ? st.telefono : st.dichiarato || "telefono"}` : st.barca || "barca").normalize("NFD").replace(/[^\w -]/g, "").trim().replace(/\s+/g, "_") || "barca";
  return new File([z], `${base}_${st.creato.slice(0, 10)}.zip`, { type: "application/zip" });
}
const scarica = (f) => { const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };
/** App Android: lo ZIP passa al telefono a pezzi, poi si apre "Salva" o "Condividi" di Android. */
const pezzo = (b) => new Promise((ok, no) => { const l = new FileReader(); l.onload = () => ok(l.result.slice(l.result.indexOf(",") + 1)); l.onerror = () => no(l.error); l.readAsDataURL(b); });
let passato = null;
async function passa(f) {
  if (passato === f) return;
  passato = null; if (!ponte.apri(f.name)) throw new Error("file non creato");
  for (let i = 0; i < f.size; i += 1 << 20) { if (!ponte.scrivi(await pezzo(f.slice(i, i + (1 << 20))))) throw new Error("quota: memoria piena"); $("eFine").textContent = tr("Preparo il file: {0}%", Math.round(100 * Math.min(1, (i + (1 << 20)) / f.size))); }
  if (ponte.chiudi() !== f.size) throw new Error("quota: file incompleto"); passato = f;
}
window.esito = (cosa, ok, testo) => { testo = testo && tr(testo);                 // risposta del telefono
  if (cosa === "salva") $("eFine").textContent = ok ? tr("Salvato: {0} ({1} MB). Mandalo come documento, non come foto.", pronto.name, Math.round(pronto.size / 1e6)) : testo || tr("Non salvato.");
  else if (testo) { if (!$("nativa").hidden) scrivi($("nativa").querySelector(".istr"), { title: tr("Foto non fatta"), text: testo }, "errore"); else { errCamera(testo, true); if (!$("inizio").hidden) $("pInizio").textContent = testo; } }
};
/** Tasto Indietro di Android: vero se la pagina ha gestito da sola il ritorno. */
window.indietro = () => {
  const s = SCHERMI.find((x) => !$(x).hidden);
  if (s === "scheda") mostraFoto(); else if (s === "foto") daFoto(); else if (s === "camera" || s === "nativa") show("prepara"); else if (s === "prepara") { if (calibra() && $("lTel").hidden) show("inizio"); else show("fogli"); } else if (s === "fogli") show("inizio"); else if (s === "mosso") $("bFermo").click(); else return false;
  return true;
};
const conFile = (fn) => async () => { $("bManda").disabled = $("bSalva").disabled = true; try { pronto = pronto || await pacchetto(); await fn(pronto); } catch (e) { if (e.name !== "AbortError") { console.error(e); $("eFine").textContent = piena(e) ? tr("Non riesco a preparare il file: memoria del telefono piena.") : tr("Non riesco a preparare il file: riprova, o usa Salva sul telefono."); } } finally { $("bManda").disabled = $("bSalva").disabled = false; } };
$("bSalva").onclick = conFile(async (f) => { if (ponte) { await passa(f); $("eFine").textContent = tr("Scegli dove salvarlo."); return ponte.salva(); } scarica(f); $("eFine").textContent = tr("Salvato come {0} ({1} MB). Mandalo come documento, non come foto.", f.name, Math.round(f.size / 1e6)); });
$("bManda").onclick = conFile(async (f) => {
  if (ponte) { await passa(f); $("eFine").textContent = tr("Mandalo come documento, e controlla che l'invio sia arrivato in fondo prima di chiudere."); return ponte.manda(); }
  if (!navigator.canShare || !navigator.canShare({ files: [f] })) { scarica(f); $("eFine").textContent = tr("Questo telefono non può mandarlo da qui: ho salvato {0}. Mandalo come documento.", f.name); return; }
  try { await navigator.share({ files: [f], title: f.name }); $("eFine").textContent = tr("Controlla che l'invio sia arrivato in fondo prima di chiudere."); }
  catch (e) { if (e.name !== "NotAllowedError") throw e; $("eFine").textContent = tr("Il file è pronto: premi ancora Manda le foto."); }     // la preparazione ha consumato il tocco
});

// ------------------------------------------------------------------ dettagli delle foto
const num = (v, d = 0) => v.toLocaleString(Lingue.codice, { maximumFractionDigits: d }), misura = (w, h) => `${w} × ${h}`;
const scala = (f) => Object.fromEntries(Object.entries(f.views).filter(([l]) => l !== "#").map(([l, v]) => [l, Math.round(1000 * C.mmPerPixel(v, f.w, f.h)) / 1000]));
const tempo = (s) => (s >= 0.3 ? `${num(s, 1)} s` : `1/${Math.round(1 / s)} s`);
let elenco = [], aperte = [], ritorno = null;
const indirizzo = (b) => { const u = URL.createObjectURL(b); aperte.push(u); return u; }, libera = () => { aperte.forEach((u) => URL.revokeObjectURL(u)); aperte = []; };
async function mostraFoto(da) {
  if (da) ritorno = da; libera(); elenco = await db.all(); show("foto");
  const n = (g) => elenco.filter((f) => C.sharpness(f.nitidezza, f.w) === g).length, f0 = elenco[0], limite = n("al limite") + n("scarsa");
  $("pFoto").textContent = !f0 ? tr("Non ci sono ancora foto.") : `${tr("{0} foto da {1} pixel ({2} megapixel).", elenco.length, misura(f0.w, f0.h), num(f0.w * f0.h / 1e6, 1))} ${limite ? tr("Nitidezza al limite in {0}.", limite) : tr("Tutte nitide.")}`;
  $("nTelefono").textContent = fotocamere().filter((c) => c.lato === "dietro").map((c) => tr("Fotocamera {0} mm: foto fino a {1}, apertura f/{2}", num(c.eq, 0), misura(...c.foto), num(c.apertura, 1))).join("\n");
  $("lFoto").replaceChildren(...elenco.map((f, i) => {
    const b = document.createElement("button"), m = document.createElement("img"), t = document.createElement("b"), s = document.createElement("span"), g = C.sharpness(f.nitidezza, f.w);
    m.src = indirizzo(f.mini || f.blob); m.alt = ""; t.textContent = tr("Foto {0}", f.n); s.textContent = `${tr("Nitidezza {0}", tr(g))}${Object.keys(f.views).some((l) => l !== "#") ? `, ${Object.keys(f.views).sort().join("\u00a0")}` : ""}`; if (g === "al limite" || g === "scarsa" || f.dubbio) s.className = "attento";
    b.type = "button"; b.append(m, t, s); b.onclick = () => scheda(i); return b;
  }));
}
function righe(f) {
  const x = f.x || {}, s = f.scatto || {}, g = C.sharpness(f.nitidezza, f.w), R = [], di = (k, v) => { if (v != null && v !== "") R.push([k, v]); };
  di(tr("Risoluzione"), `${misura(f.w, f.h)} (${num(f.w * f.h / 1e6, 1)} MP)`); di(tr("Peso"), `${num(f.blob.size / 1e6, 1)} MB`); di(tr("Ora"), f.data.replace(/^(\d+):(\d+):/, "$1-$2-"));
  di(tr("Nitidezza"), `${tr(g)}: ${tr("bordi di {0} pixel, limite {1}", num(f.nitidezza, 1), num(C.sharpLimit(f.w), 1))}`);
  di(tr("Distanza di fuoco"), x.distanza ? `${num(x.distanza, 2)} m` : s.focusDistance ? `${num(s.focusDistance, 2)} m` : ""); di(tr("Fuoco"), { continuous: tr("automatico continuo"), "single-shot": tr("automatico singolo"), manual: tr("manuale"), none: tr("fisso") }[s.focusMode]);
  const e = x.exposure || (s.exposureTime ? s.exposureTime / 10000 : 0); di(tr("Tempo di posa"), e ? tempo(e) : ""); di("ISO", x.iso || s.iso); di(tr("Apertura"), x.apertura ? `f/${num(x.apertura, 1)}` : "");
  di(tr("Focale"), x.focal ? `${num(x.focal, 1)} mm${x.f35 ? ` (${tr("equivalente {0} mm", x.f35)})` : ""}` : ""); di(tr("Obiettivo"), x.lens); di(tr("Zoom"), x.zoom || s.zoom ? `${num(x.zoom || s.zoom, 1)}x` : ""); if (x.flash) di("Flash", tr("sì"));
  di(tr("Telefono"), x.model || st.telefono || st.dichiarato); di(tr("Scattata con"), { foto: tr("scatto dalla pagina"), fotogramma: tr("fotogramma del video"), "app fotocamera": tr("app Fotocamera") }[f.metodo]);
  if (f.dubbio) di(tr("Attenzione"), tr(OBIETTIVO[f.dubbio][0]));
  return R;
}
function scheda(i) {
  const f = elenco[i]; libera(); show("scheda"); $("tScheda").textContent = tr("Foto {0}", f.n); $("iScheda").src = indirizzo(f.blob);
  const R = righe(f); $("lScheda").replaceChildren(...R.flatMap(([a, b]) => { const t = document.createElement("dt"), d = document.createElement("dd"); t.textContent = a; d.textContent = b; return [t, d]; }));
  $("nScheda").hidden = !!(f.exif && f.x && (f.x.exposure || f.x.iso));
  const mm = scala(f), L = Object.keys(mm).sort(); $("fScheda").hidden = !L.length;
  $("cScheda").replaceChildren(...L.map((l) => { const v = f.views[l], r = document.createElement("tr"), b = (f.fogli_nitidezza || {})[l]; for (const q of [l, `${num(Math.hypot(...v.cam) / 1000, 1)} m`, `${num(v.tilt)}°`, `${num(mm[l], 2)} mm`, b ? tr(C.sharpness(b, f.w)) : "–"]) { const d = document.createElement("td"); d.textContent = q; r.append(d); } return r; }));
  $("bPrima").disabled = !i; $("bDopo").disabled = i === elenco.length - 1; $("bPrima").onclick = () => scheda(i - 1); $("bDopo").onclick = () => scheda(i + 1);
}
const fotocamere = () => { try { return JSON.parse(ponte.fotocamere()); } catch { return []; } };      // solo nell'app Android
const daFoto = () => { libera(); if (ritorno === "camera") apriViva(); else if (ritorno === "nativa") apriNativa(); else show(ritorno || "fine"); };
$("dati").onclick = () => mostraFoto("camera"); $("bFotoFine").onclick = () => mostraFoto("fine"); $("bFotoNativa").onclick = () => mostraFoto("nativa"); $("bFotoIndietro").onclick = daFoto; $("bElenco").onclick = () => mostraFoto();

// ------------------------------------------------------------------ aggiornamenti (solo app Android: la pagina web e' sempre l'ultima)
let nuova = null, chiesto = false;
const avviso = (t) => { $("nAggiorna").textContent = t; $("nAggiorna").hidden = !t; };
/** versione.json -> {versione, codice, file, sha256, byte, novita} se e' piu' recente di questa app, altrimenti null. */
function piuNuova(testo, codice) {
  let v; try { v = JSON.parse(testo); } catch { return null; }
  return v && Number.isInteger(v.codice) && v.codice > codice && /^[\w][\w.-]*\.apk$/.test(v.file) && /^[0-9a-f]{64}$/i.test(v.sha256) && Number.isInteger(v.byte) && v.byte > 0 ? v : null;
}
window.aggiornamento = (stato, testo) => {              // risposte del telefono
  $("bAggiorna").disabled = stato === "scarico";
  if (stato === "elenco") {
    nuova = piuNuova(testo, ponte.codice()); $("bAggiorna").className = nuova ? "" : "testo"; $("bAggiorna").textContent = nuova ? tr("Aggiorna adesso") : tr("Controlla aggiornamenti");
    const n = nuova && nuova.novita && (nuova.novita[Lingue.codice] || nuova.novita.en || nuova.novita.it);
    avviso(nuova ? `${tr("C'è una versione nuova: {0}.", String(nuova.versione).slice(0, 12))}${n ? ` ${String(n).slice(0, 200)}` : ""}` : chiesto ? tr("Hai già l'ultima versione.") : "");
  } else if (stato === "niente rete") avviso(chiesto ? tr("Non riesco a controllare: serve la connessione a Internet.") : "");
  else if (stato === "scarico") avviso(tr("Scarico l'aggiornamento: {0}%", testo));
  else if (stato === "conferma") avviso(tr("Conferma l'installazione nella finestra di Android. La prima volta ti chiede di consentire le installazioni da questa app. Le foto già fatte restano."));
  else avviso({ diverso: tr("Il file scaricato non è quello giusto: non lo installo."), "non si apre": tr("Su questo telefono non riesco ad aprire l'installazione.") }[stato] || tr("Aggiornamento non riuscito: riprova più tardi."));
};
$("bAggiorna").onclick = () => {
  chiesto = true; $("bAggiorna").disabled = true;
  if (nuova) { avviso(tr("Scarico l'aggiornamento: {0}%", 0)); ponte.aggiorna(nuova.file, nuova.sha256, nuova.byte); } else { avviso(tr("Cerco aggiornamenti…")); ponte.cercaAggiornamento(); }
};
$("nVersione").textContent = tr("Versione {0}", ponte && ponte.versione ? ponte.versione() : VERSIONE);
if (ponte && ponte.cercaAggiornamento) { $("bAggiorna").hidden = false; ponte.cercaAggiornamento(); }      // all'apertura, in silenzio se non c'e' rete

// ------------------------------------------------------------------ avvio e comandi
function lettere() {
  $("lettere").innerHTML = C.LETTERS.map((l) => `<button type="button" aria-pressed="${st.fogli.includes(l)}">${l}</button>`).join("");
  $("nFogli").textContent = st.fogli.length ? tr("{0} fogli: {1}", st.fogli.length, st.fogli.join(", ")) : tr("Nessun foglio scelto");
}
$("lettere").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; const l = b.textContent; st.fogli = st.fogli.includes(l) ? st.fogli.filter((x) => x !== l) : [...st.fogli, l].sort(); const i = C.LETTERS.indexOf(l); lettere(); $("lettere").children[i].focus(); };
/** Scritte diverse per la barca e per la calibrazione, anche quando si riprende. */
function adatta() {
  document.querySelectorAll(".salta").forEach((b) => { b.textContent = calibra() ? tr("Salta questa") : tr("Qui non posso"); });
  $("esempio").hidden = !calibra(); if (calibra()) $("esempio").innerHTML = disegnoVista({ i: 1 }, null);
  document.querySelectorAll("[data-per]").forEach((e) => { e.hidden = (e.dataset.per === "calibra") !== calibra(); });
}
$("bInizia").onclick = async () => {
  if (st.n && !confirm(tr("Le foto già fatte verranno cancellate. Ricominciare?"))) return;
  if (st.n || st.creato.slice(0, 10) !== new Date().toISOString().slice(0, 10)) { await db.clear(); st = { ...nuovo(), ...daLink() }; sv = null; rif = []; rifiuti = 0; }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  if (ponte) st.telefono = ponte.modello();
  else try { const h = await navigator.userAgentData.getHighEntropyValues(["model"]); st.telefono = h.model; } catch { /* iPhone e altri */ }
  st.telefono = st.telefono || (/iPhone|iPad/.exec(navigator.userAgent) || [""])[0]; $("barca").value = st.barca; const ignoto = !st.telefono || /^iP/.test(st.telefono); $("lTel").hidden = !ignoto; $("telefono").value = st.dichiarato || ""; lettere();
  $("tFogli").textContent = calibra() ? tr("Che telefono è?") : tr("Quali fogli hai messo?"); $("lettere").hidden = $("pFogli").hidden = $("lBarca").hidden = calibra(); if (calibra()) $("nFogli").textContent = st.telefono && !ignoto ? tr("Telefono riconosciuto: {0}", st.telefono) : "";
  adatta();
  if (calibra() && !ignoto) $("bFogli").click(); else show("fogli");
};
$("bRiprendi").onclick = () => { if (st.tappa === "fine") fine(); else if (st.tappa === "misure") misure(); else show("prepara"); };
$("bFogli").onclick = async () => {
  if (calibra() && !$("lTel").hidden && !$("telefono").value.trim()) { $("nFogli").textContent = tr("Scrivi il modello: la calibrazione vale solo per questo telefono."); $("telefono").focus(); return; }
  if (!calibra() && st.fogli.length < 2) { $("nFogli").textContent = tr("Servono almeno due fogli."); return; }
  st.barca = $("barca").value.trim(); st.dichiarato = $("telefono").value.trim(); const old = sv; sv = crea(); if (old && !!old.calib === calibra()) { sv.shots = old.shots; sv.skips = old.skips; sv.since = old.since; } if (st.tappa === "fogli") st.tappa = "foto"; await db.save(); show("prepara");
};
$("bScopo").onclick = async () => { await db.clear(); location.hash = calibra() ? "" : "calibra"; location.reload(); };
$("bCamera").onclick = apriViva; $("bNativa").onclick = () => apriNativa(); $("scatta").onclick = () => viva.scatta();
document.querySelectorAll(".salta").forEach((b) => { b.onclick = async () => { await salta(); if (st.tappa === "misure") fineFoto(); else if (modo === "nativa") apriNativa(); }; });
document.querySelectorAll(".urtato").forEach((b) => { b.onclick = () => (sv.shots.length ? chiediMosso(null) : null); });
document.querySelectorAll(".avanti").forEach((b) => { b.onclick = fineFoto; });
document.querySelector(".esci").onclick = () => show("prepara");
const altre = async () => {
  if (calibra()) { st.tappa = "foto"; sv.skips = st.salti = {}; pronto = null; await db.save(); if (sv.done()) return fine(); return scattare(); }
  st.tappa = sv.complete() ? (st.bordo < BORDI.length ? "bordo" : "foto") : "foto"; if (sv.complete() && st.bordo >= BORDI.length) { st.bordo = 0; st.tappa = "bordo"; } sv.skips = st.salti = {}; pronto = null; await db.save(); scattare(); };
$("bTorna").onclick = altre; $("bAncora").onclick = altre; $("bComunque").onclick = misure;
$("bCancella").onclick = async () => { if (confirm(tr("Cancellare tutte le foto da questa pagina? Fallo solo dopo la nostra conferma."))) { await db.clear(); location.reload(); } };
document.addEventListener("visibilitychange", () => { if (!document.hidden && viva.on) { viva.prev = null; $("video").play().catch(() => {}); } });

/** Il link per il cliente porta nome e fogli dopo il #: non arrivano al server. */
function daLink() { const p = new URLSearchParams(location.hash.slice(1)), o = {}; if (p.has("calibra")) return { scopo: "calibra" }; if (p.get("barca")) o.barca = p.get("barca").slice(0, 60); const f = C.parseSheets(p.get("fogli")); if (f.length) o.fogli = f; return o; }
if (ponte && ponte.parole) ponte.parole(tr("Sì"), tr("No"), tr("Manda le foto con"));
$("lingua").value = Lingue.codice; $("lingua").onchange = (e) => { Lingue.scegli(e.target.value); location.reload(); };
(async () => {
  try { st = await db.state(); } catch (e) { console.error(e); $("inizio").hidden = false; $("bInizia").disabled = true; $("saluto").textContent = tr("Esci dalla navigazione privata"); return; }
  if (st && st.n) {
    sv = crea(); sv.skips = st.salti || {}; for (const f of await db.all()) { sv.add(f.views, { n: f.n, px: f.px }); if (calibra() && st.viste === 12) sv.shots.at(-1).i = f.i; if (f.marker && !f.dubbio) rif = [...rif, f.marker].slice(-6); }
    for (const m of st.spostati || []) sv.moved(m.foglio, sv.shots.findIndex((s) => s.n === m.dopo));
    $("bRiprendi").hidden = false; $("bRiprendi").textContent = tr("Riprendi: {0} foto già fatte", st.n); $("bRiprendi").className = "si"; $("bInizia").className = ""; $("bInizia").textContent = tr("Ricomincia da capo");
  } else st = { ...nuovo(), ...daLink() };
  if (st.scopo !== daLink().scopo && !st.n) st = { ...nuovo(), ...daLink() };
  adatta();
  if (calibra()) { $("saluto").textContent = tr("Calibra il telefono"); $("pInizio").textContent = tr("Una volta sola per telefono. Serve il foglio con la scacchiera, stampato e incollato su un supporto piatto e rigido. Si fanno 12 foto."); $("bInizia").textContent = st.n ? tr("Ricomincia da capo") : tr("Comincia"); }
  if (!calibra() && st.barca) $("saluto").textContent = tr("Fotografa {0}", st.barca);
  show("inizio");
  if (ponte && !st.n) { $("bScopo").hidden = false; $("bScopo").textContent = calibra() ? tr("Torna alle foto della barca") : tr("Calibra questo telefono"); }      // nell'app non c'e' un indirizzo a cui aggiungere #calibra
  if (!ponte && "serviceWorker" in navigator && isSecureContext) navigator.serviceWorker.register("sw.js").catch(() => {});
})();
}
