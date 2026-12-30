/* Ripresa guidata: schermate, fotocamera, archivio sul telefono, invio. La logica e' in core.js. */
"use strict";
{
const $ = (id) => document.getElementById(id), C = Core, VERSIONE = "0.17.0", tr = Lingue.tr;
const ponte = window.Ponte || null;                // presente solo nell'app Android (android/): permessi, schermo, salvataggio e invio
const SCHERMI = ["inizio", "fogli", "stampa", "prepara", "camera", "nativa", "mosso", "manca", "misure", "fine", "foto", "scheda", "guida", "trovati", "superfici", "assegna", "scoperte", "indice", "manuale", "pdf"];
const BORDI = [["prua", "Vai a prua (davanti)"], ["dritta", "Vai sul lato destro"], ["poppa", "Vai a poppa (dietro)"], ["sinistra", "Vai sul lato sinistro"]];
const PER_BORDO = 2, LATO_VIVO = 1280, LATO_FOTO = 1600, FERMO_MS = 450;
const OBIETTIVO = {
  grandangolo: ["Obiettivo sbagliato", "È il grandangolo: porta lo zoom su 1x."], zoom: ["Zoom inserito", "Porta lo zoom su 1x e rifai la foto."],
  diverso: ["Obiettivo diverso dalle altre foto", "Usa sempre lo stesso, con lo zoom su 1x."], telefono: ["Foto di un altro telefono", "Tutte le foto vanno fatte con lo stesso telefono."],
};
/** Superfici da rivestire: [nome nell'elenco, nome di ognuna]. L'ordine e' quello delle domande finali. */
const SUPERFICI = {
  pavimento: ["Coperta o pavimento", "Pavimento"], gradino: ["Gradini", "Gradino"], panca: ["Panche e sedute", "Panca"],
  rialzo: ["Prua o altre zone rialzate", "Zona rialzata"], plancetta: ["Plancette", "Plancetta"], altro: ["Altre superfici", "Altra superficie"],
};
const MAX_SUPERFICI = 30;
let lente = null, carta = null;                // lente: focale misurata dai fogli finora; carta: controllo della stampa in corso
let rif = [], rifiuti = 0;                     // marker delle ultime foto buone, per riconoscere un cambio di obiettivo
let st = null, sv = null, modo = "viva";      // st: stato salvato, sv: Survey ricostruito dalle foto

// ------------------------------------------------------------------ archivio sul telefono (sopravvive a chiusure e chiamate)
const db = {
  open() {
    return this._p || (this._p = new Promise((ok, no) => {
      const r = indexedDB.open("ripresa", 2);
      r.onupgradeneeded = (e) => {
        const d = r.result, t = r.transaction; d.createObjectStore("lavori", { keyPath: "id" }); const scatti = d.createObjectStore("scatti", { keyPath: ["s", "n"] });
        if (e.oldVersion !== 1) return;                  // fino alla 0.7 c'era un lavoro solo: diventa il primo della lista
        t.objectStore("stato").get("st").onsuccess = (q) => {
          const v = q.target.result; if (!v || !v.n) { d.deleteObjectStore("foto"); d.deleteObjectStore("stato"); return; }
          v.id = Date.parse(v.creato) || Date.now(); v.modificato = v.modificato || v.creato; t.objectStore("lavori").put(v);
          t.objectStore("foto").openCursor().onsuccess = (k) => { const c = k.target.result; if (c) { scatti.put({ ...c.value, s: v.id }); c.continue(); } else { d.deleteObjectStore("foto"); d.deleteObjectStore("stato"); } };
        };
      };
      r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); ok(r.result); }; r.onerror = () => no(r.error);
    }));
  },
  async do(store, mode, fn) { const d = await this.open(); return new Promise((ok, no) => { const t = d.transaction(store, mode, { durability: mode === "readwrite" ? "strict" : "default" }), r = fn(t.objectStore(store)); t.oncomplete = () => ok(r && r.result); t.onerror = t.onabort = () => no(t.error); }); },
  put: (o) => db.do("scatti", "readwrite", (s) => s.put(Object.assign(o, { s: st.id }))),
  all: (id = st.id) => db.do("scatti", "readonly", (s) => s.getAll(IDBKeyRange.bound([id, 1], [id, []]))),
  carte: (id = 0) => db.do("scatti", "readonly", (s) => s.getAll(IDBKeyRange.bound([id, -9], [id, 0]))),         // foto del controllo della stampa: numeri negativi, sotto il lavoro 0 perche' valgono per tutte le barche
  prima: (id) => db.do("scatti", "readonly", (s) => s.openCursor(IDBKeyRange.bound([id, 1], [id, []]))).then((c) => c && c.value),
  lavori: () => db.do("lavori", "readonly", (s) => s.getAll()),
  save: () => { st.modificato = new Date().toISOString(); return db.do("lavori", "readwrite", (s) => s.put(st)); },
  async togli(id) { await db.do("scatti", "readwrite", (s) => s.delete(IDBKeyRange.bound([id], [id, []]))); await db.do("lavori", "readwrite", (s) => s.delete(id)); },
};
const nuovo = () => ({ id: Date.now(), barca: "", modello: "", anno: "", email: "", lente: "", flash: "no", superfici: null, assegnate: false, attesi: 0, fogli: [], auto: true, confermati: false, ancora: false, tolti: [], target: [], bordo: 0, bordoFoto: 0, tappa: "fogli", w: 0, h: 0, verso: null, misure: [], stampa: null, senzaMetro: false, salti: {}, n: 0, metodo: "", spostati: [], fermi: [], viste: 12, telefono: "", creato: new Date().toISOString() });

/** Rilievo di una barca oppure calibrazione del telefono: stesso percorso, richieste diverse. */
const calibra = () => st.scopo === "calibra", crea = () => (calibra() ? new C.Calib() : new C.Survey(st.fogli, st)), vedi = (m, w, h) => (calibra() ? C.boardIn(m, w, h) : C.sheetsIn(m, w, h));
function show(id) {
  document.querySelectorAll(".avanti").forEach((b) => { b.textContent = carta ? tr("Torna indietro") : tr("Ho finito"); });
  for (const s of SCHERMI) $(s).hidden = s !== id;
  if (id !== "camera") viva.stop(); if (id === "prepara") { carta = null; obiettivo(); rigaPrepara(); }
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
const nitidezzaFogli = (bmp, markers, k, views) => Object.fromEntries(Object.keys(views).filter((l) => l !== "#").map((l) => { const m = markers.filter((q) => (C.letterOf(q.id) || "ID" + q.id) === l), b = mediana([m[0], m[m.length >> 1], m.at(-1)].map((q) => bordoDi(bmp, q, k))); return [l, isFinite(b) ? Math.round(b * 10) / 10 : null]; }));
const miniatura = (bmp) => { const w = 480, h = Math.round(w * bmp.height / bmp.width), t = tela(w, h), g = t.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(bmp, 0, 0, w, h); return new Promise((ok) => t.toBlob(ok, "image/jpeg", 0.8)); };
const inJpeg = (src, w, h) => new Promise((ok, no) => { const t = tela(w, h); t.getContext("2d").drawImage(src, 0, 0); t.toBlob((b) => (b ? ok(b) : no(new Error("foto non salvata"))), "image/jpeg", 0.95); });

/** Controlla e salva una foto. Ritorna {ok, titolo, testo, views, w, h}. Il giudizio e' sulla foto, non sull'anteprima. */
async function accetta(blob, verso, metodo, scatto = null, lampo = "") {
  const no = (titolo, testo, views = {}) => ({ ok: false, titolo, testo, views });
  let bmp; try { bmp = await createImageBitmap(blob); } catch { return no(tr("Foto non leggibile"), tr("Scatta ancora.")); }
  try {
    let u8 = new Uint8Array(await blob.arrayBuffer()), i = C.jpegInfo(u8);
    if (!i) { blob = await inJpeg(bmp, bmp.width, bmp.height); u8 = new Uint8Array(await blob.arrayBuffer()); i = C.jpegInfo(u8); }
    if (bmp.height > bmp.width) return no(tr("Foto in verticale"), tr("Gira il telefono in orizzontale e rifalla."));
    if (st.w && (i.w !== st.w || i.h !== st.h)) return no(tr("Foto di misura diversa"), tr("Usa sempre la stessa fotocamera, senza zoom."));
    if (!i.exif && st.verso != null && verso != null && verso !== st.verso) return no(tr("Telefono capovolto"), tr("Giralo dall'altra parte, come nelle prime foto."));
    const r = await cerca(bmp, bmp.width, bmp.height, LATO_FOTO), views = vedi(r.markers, r.w, r.h); scopri(views); const good = sv.good(views);
    const bordo = st.tappa === "bordo";
    if (calibra() && !sv.useful(views).length) return no(tr("Foglio tagliato o troppo piccolo"), tr("Deve entrare quasi tutto e restare fermo."), views);
    if (!calibra() && !sv.seen(views).length) return no(tr("Non vedo né fogli né target"), tr("Inquadrane almeno due insieme e resta fermo."), views);
    const lim = C.sharpLimit(i.w), lar = nitidezza(bmp, r.markers, r.k);
    if (lar > lim) return no(tr("Foto mossa"), tr("Resta fermo ancora un secondo."), views);
    if (!bordo && !sv.useful(views).length && !sv.goodT(views).length) return no(good.length || sv.targets.some((t) => views[t] && views[t].ok) ? tr("Servono almeno due cose insieme, fogli o target") : tr("Troppo piccoli o tagliati"), good.length || sv.targets.some((t) => views[t] && views[t].ok) ? tr("Fai un passo indietro.") : tr("Inquadrali interi, un po' più da vicino."), views);
    if (!bordo && !(sv.gain(views) > 0)) return no(calibra() ? tr("Non è la posizione richiesta") : tr("Questa vista c'è già"), calibra() ? tr(sv.goal().title) : "", views);
    // obiettivo: dati della foto se il telefono li lascia, e in ogni caso la prospettiva dei fogli
    const x = C.readExif(u8), foc = C.focal([r]), male = C.lensProblem({ r: foc, x }, { r: rif.length ? C.focal(rif) : null, x: st.exif || {} }, calibra() ? 0.4 : 0.2);
    if (male && ++rifiuti < 4) return no(...OBIETTIVO[male].map((x) => tr(x)), views);          // dopo tre rifiuti si accetta e si segnala: il cliente non resta bloccato
    rifiuti = 0;
    const d = new Date(), z = (v) => String(v).padStart(2, "0"), data = `${d.getFullYear()}:${z(d.getMonth() + 1)}:${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`;
    if (!i.exif) blob = new Blob([u8.slice(0, 2), C.exifSegment("webapp", `${st.telefono || st.dichiarato || "telefono"} ${i.w}x${i.h} ${metodo}`, data), u8.slice(2)], { type: "image/jpeg" });
    const rec = { n: st.n + 1, blob, w: i.w, h: i.h, exif: i.exif, metodo, data, bordo: bordo ? BORDI[st.bordo][0] : "", nitidezza: Math.round(lar * 10) / 10, views, x, dubbio: male, fogli_nitidezza: nitidezzaFogli(bmp, r.markers, r.k, views), scatto, lampo, mini: await miniatura(bmp), marker: { w: r.w, h: r.h, markers: r.markers } };
    st.n = rec.n; st.w = i.w; st.h = i.h; if (st.verso == null) st.verso = verso; st.metodo = metodo;
    if (!st.exif && Object.keys(x).length) st.exif = x;
    rec.focale = foc && foc.sigma < 0.3 ? { mm: Math.round(10 * C.eq(foc.f)) / 10, piu_meno: Math.round(10 * C.eq(foc.f) * foc.sigma) / 10 } : null; rec.qualita = i.exif || metodo !== "fotogramma" ? C.qualitaJpeg(u8) : 95; rec.camera = metodo === "app fotocamera" ? "" : (st.camera || {}).nome || "";
    if (!male) { rif = [...rif, rec.marker].slice(-6); misuraLente(); }
    sv.add(views, { n: rec.n }); if (calibra()) rec.i = sv.shots.at(-1).i;
    else { const ff = C.focal(rif.length ? rif : [rec.marker]); rec.px = sv.shots.at(-1).px = male || !ff || !(ff.sigma < 0.1) ? {} : C.precise(r.markers, r.w, r.h, ff.f); }
    try { await db.put(rec); } catch (e) { sv.shots.pop(); st.n--; throw e; }
    if (bordo && ++st.bordoFoto >= PER_BORDO) prossimoBordo();
    else if (!bordo && sv.done()) st.tappa = dopoFogli();
    st.mandato = ""; await db.save();
    if (navigator.vibrate) navigator.vibrate(60);
    const mosso = calibra() ? null : C.findMoved(sv.shots.map((s) => s.px), sv.since);      // gia' qui, finche' il cliente e' a bordo
    ultima = rec; return { ok: true, titolo: tr("Presa"), testo: "", views, lampo: scattato(rec.lampo, rec.exif, x), mosso: mosso && !(st.fermi || []).includes(mosso.sheet) ? mosso : null };
  } finally { bmp.close(); }
}
/** Solo un foglio visto di sbieco dice la focale: finche' le ultime foto sono tutte dall'alto resta valida la misura di prima. */
const misuraLente = (daCapo) => { const r = rif.length ? C.focal(rif) : null; if (daCapo) lente = null; if (r && r.sigma < 0.3) lente = { mm: C.eq(r.f), tipo: C.lensType(r) }; };
const dopoFogli = () => (calibra() ? "misure" : st.auto && !st.confermati ? "conferma" : daAssegnare() ? "superfici" : st.bordo >= BORDI.length ? "misure" : "bordo");
/** Aggiunge all'elenco i fogli che si vedono per la prima volta. Le sessioni nate prima della 0.9 tengono l'elenco scelto a mano. */
function scopri(views, vivo) { if (calibra() || st.auto == null) return; const n = [...sv.discover(views, vivo), ...sv.discoverTargets(views, vivo)]; if (!n.length) return; st.fogli = [...sv.sheets]; st.target = [...sv.targets]; st.ancora = false; st.assegnate = false; if (vivo) { if (navigator.vibrate) navigator.vibrate(25); db.save(); } }
/** Finita una parte: apre la schermata che segue. Falso se si continua a fotografare. */
const oltre = () => { if (st.tappa === "conferma") conferma(); else if (st.tappa === "superfici") assegna(); else if (st.tappa === "misure") fineFoto(); else return false; return true; };
/** Un foglio si e' mosso: da quella foto in poi vale come uno nuovo, e servono altre foto solo per lui. */
let ultima = null, sospetto = null, pronto = null;
const casella = (l, on) => `<button type="button" data-l="${l}"${C.isTarget(l) ? ` class="num" aria-label="${tr("Target {0}", C.label(l))}"` : ""} aria-pressed="${!!on}">${C.label(l)}</button>`;
function chiediMosso(m) {
  sospetto = m || null; $("tMosso").textContent = m ? tr("Il foglio {0} si è mosso?", m.sheet) : sv.targets.length ? tr("Quale foglio o target si è mosso?") : tr("Quale foglio si è mosso?");
  $("nMosso").textContent = m ? tr("Tra la foto {0} e la {1} sembra aver cambiato posizione. Guardalo: la carta si è sollevata, o qualcuno l'ha urtato?", sv.shots[m.last].n, sv.shots[m.first].n) : tr("Tocca la sua lettera."); $("lMosso").hidden = !!m && m.sure;
  const sc = m ? m.sheet : ""; $("lMosso").innerHTML = [...sv.sheets, ...(m ? [] : sv.targets)].map((l) => casella(l, l === sc)).join(""); $("bMosso").textContent = m ? tr("Sì, si è mosso") : tr("Avanti"); $("bMosso").disabled = !sc; $("bFermo").textContent = m ? tr("No, è fermo") : tr("Torna indietro"); show("mosso");
}
$("lMosso").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; for (const x of $("lMosso").children) x.setAttribute("aria-pressed", x === b); $("bMosso").disabled = false; if (sospetto) $("tMosso").textContent = tr("Il foglio {0} si è mosso?", b.dataset.l); };
$("bMosso").onclick = async () => {
  const b = $("lMosso").querySelector("[aria-pressed=true]"); if (!b) return; const l = b.dataset.l, last = sospetto && sospetto.sheet === l ? sospetto.last : sospetto ? sospetto.last : sv.shots.length - 1;
  if (sv.shots.slice(0, last + 1).some((s) => s.views[l])) { st.spostati.push({ foglio: l, dopo: sv.shots[last].n }); sv.moved(l, last); st.salti = sv.skips; if (!sv.done()) st.tappa = "foto"; }
  st.misure = []; pronto = null; await db.save(); scattare();
};
$("bFermo").onclick = async () => { if (sospetto) { (st.fermi = st.fermi || []).push(sospetto.sheet); await db.save(); } if (!oltre()) scattare(); };
function prossimoBordo() { st.bordoFoto = 0; if (++st.bordo >= BORDI.length) st.tappa = "misure"; }

/** Istruzione corrente, sia dal vivo sia con l'app Fotocamera. */
function istruzione(views) {
  if (st.tappa === "bordo") {
    const t = tr(BORDI[st.bordo][1]), g = sv.items(views);
    return { state: g.length ? "bordo" : "cerca", title: t, text: tr("Inquadra il bordo e almeno un foglio o due target, poi scatta. Foto {0} di {1}.", st.bordoFoto + 1, PER_BORDO), bordo: true };
  }
  return sv.instruction(views);
}
function salta() {
  if (st.tappa === "bordo") { prossimoBordo(); st.saltiBordo = (st.saltiBordo || 0) + 1; }
  else { const g = sv.goal(ultime); if (g) { sv.skip(g); st.salti = sv.skips; st.ancora = !!sv.ancora; st.attesi = sv.attesi; } if (sv.done()) st.tappa = dopoFogli(); }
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
  const W = sv.map(), c = sv.counts(), pos = {}, L = [...sv.sheets, ...sv.targets];
  for (const l of L) { const t = C.isTarget(l) ? sv.spot(l) : W[l] && W[l].t; if (t) pos[l] = [t[0], -t[1]]; }
  const noti = L.filter((l) => pos[l]);
  const xs = noti.map((l) => pos[l][0]), ys = noti.map((l) => pos[l][1]), x0 = Math.min(0, ...xs), y0 = Math.min(0, ...ys), lato = Math.max(900, Math.max(0, ...xs) - x0, Math.max(0, ...ys) - y0), k = 130 / lato;
  const at = (l) => [32 + (pos[l][0] - x0) * k, 32 + (pos[l][1] - y0) * k], ignoti = L.filter((l) => !pos[l]);
  const H = Math.max(64, 64 + (Math.max(0, ...ys) - y0) * k), vuole = goal ? (goal.kind === "foglio" ? [goal.sheet] : goal.kind === "legame" ? [goal.a, goal.b] : goal.kind === "target" ? [goal.target] : []) : [];
  const q = (l, x, y) => { const t = C.isTarget(l), p = Math.min(1, c[l] / sv.need(l)), r = 15, on = vuole.includes(l); return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><rect x="${-r}" y="${-r}" width="30" height="30" rx="5" fill="#fff" stroke="${on ? "#d93a0b" : "#0b1f24"}" stroke-width="${on ? 4 : 2}"${t && !on ? ` stroke-dasharray="4 3"` : ""}/><rect x="${-r + 2}" y="${r - 2 - 26 * p}" width="26" height="${26 * p}" rx="3" fill="#8fd3cd"/><text y="${t ? 4.5 : 6.5}" text-anchor="middle" font-size="${t ? 13 : 19}" font-weight="800" fill="#0b1f24" font-family="system-ui,sans-serif">${C.label(l)}</text></g>`; };
  const righe = Math.ceil(ignoti.length / 6), leg = [], w = sv.weakLinks();
  for (const [i, a] of noti.entries()) for (const b of noti.slice(i + 1)) if (sv.shots.filter((s) => sv.good(s.views).includes(a) && sv.good(s.views).includes(b)).length >= C.MIN) leg.push([at(a), at(b)]);
  const h = noti.length ? H : 0;
  el.innerHTML = `<svg viewBox="0 0 196 ${h + righe * 34 + 4}">${leg.map(([a, b]) => `<path d="M${a}L${b}" stroke="#005c69" stroke-width="3" opacity=".35"/>`).join("")}${noti.map((l) => q(l, ...at(l))).join("")}${ignoti.map((l, i) => q(l, 18 + (i % 6) * 32, h + 18 + Math.floor(i / 6) * 34)).join("")}</svg>`;
}

// ------------------------------------------------------------------ flash
/** Il flash e' scattato? Lo dice la foto; null se il telefono non lascia i dati, o se la luce era accesa come una torcia. */
const scattato = (modo, exif, x) => (!modo ? !!(x && x.flash) : x && x.flash ? true : exif && modo === "flash" ? false : null);
const letti = (views) => Object.values(views || {}).reduce((q, v) => q + (v.n || 0), 0);
/** Mette accanto all'ultima foto la sua gemella col flash. Serve solo al confronto: nel rilievo entra quella senza. */
async function affianca(blob, metodo, modo) {
  const rec = await db.do("scatti", "readonly", (s) => s.get([st.id, st.n])), bmp = await createImageBitmap(blob);
  try {
    let u8 = new Uint8Array(await blob.arrayBuffer()), i = C.jpegInfo(u8); if (!i) { blob = await inJpeg(bmp, bmp.width, bmp.height); u8 = new Uint8Array(await blob.arrayBuffer()); i = C.jpegInfo(u8); }
    const r = await cerca(bmp, bmp.width, bmp.height, LATO_FOTO), views = vedi(r.markers, r.w, r.h), lar = nitidezza(bmp, r.markers, r.k), x = C.readExif(u8);
    if (!i.exif) blob = new Blob([u8.slice(0, 2), C.exifSegment("webapp", `${st.telefono || st.dichiarato || "telefono"} ${i.w}x${i.h} ${metodo}`, rec.data), u8.slice(2)], { type: "image/jpeg" });
    rec.flash = { blob, w: i.w, h: i.h, exif: i.exif, x, modo, metodo, scattato: scattato(modo, i.exif, x), nitidezza: isFinite(lar) ? Math.round(lar * 10) / 10 : null, views, fogli_nitidezza: nitidezzaFogli(bmp, r.markers, r.k, views) };
    await db.put(rec); return rec.flash.scattato !== false;
  } finally { bmp.close(); }
}
const datiFlash = (f) => ({ marker: letti(f.views), px: f.nitidezza, tempo: (f.x || {}).exposure || null, iso: (f.x || {}).iso || null });
const coppie = (L) => L.filter((f) => f.flash && f.flash.scattato !== false).map((f) => ({ senza: datiFlash(f), con: datiFlash(f.flash) }));
/** Tabella senza / col flash: una foto sola, oppure i valori tipici di tutte. */
function tabellaFlash(el, c) {
  const v = (x, fn) => (x == null ? "–" : fn(x)), R = [[tr("Quadrati letti"), (q) => num(q.marker)], [tr("Bordi sfumati (meno è meglio)"), (q) => v(q.px, (x) => `${num(x, 1)} px`)], [tr("Tempo di posa"), (q) => v(q.tempo, tempo)], ["ISO", (q) => v(q.iso, (x) => num(x))]];
  el.replaceChildren(...R.map(([t, f]) => { const r = document.createElement("tr"); for (const q of [t, f(c.senza), f(c.con)]) { const d = document.createElement("td"); d.textContent = q; r.append(d); } return r; }));
}
const FLASH = { no: "Flash: spento", si: "Flash: acceso", confronto: "Flash: confronto" };
/** Resta scritto in ripresa.json: dal PC si capisce perche' su quel telefono la luce non va. */
const errLuce = (e) => { console.info("luce", e.message); st.luci = { ...st.luci, errore: `${e.name}: ${e.message}`.slice(0, 200) }; };
function tastoFlash() { $("bFlash").hidden = !viva.flash || calibra() || !!carta; $("bFlash").textContent = tr(FLASH[st.flash || "no"]); $("bFlash").classList.toggle("acceso", !!st.flash && st.flash !== "no"); }
$("bFlash").onclick = async () => {
  if (viva.blocco) return; const L = Object.keys(FLASH); st.flash = L[(L.indexOf(st.flash || "no") + 1) % L.length]; tastoFlash();
  viva.blocco = true;                                    // la luce si accende subito: si vede se funziona prima di fare le foto
  try { if (viva.puo.torcia) { if (st.flash !== "no") await viva.torcia(true); if (st.flash !== "si") await viva.torcia(false); } }
  catch (e) { errLuce(e); if (!viva.puo.flash) { st.flash = "no"; tastoFlash(); viva.msg = { title: tr("La luce non si accende"), text: e.message, cls: "errore", fino: performance.now() + 4000 }; await db.save(); return; } }
  finally { viva.blocco = false; viva.prev = null; }
  if (!viva.on) return;
  viva.da = 0; viva.msg = { title: tr(FLASH[st.flash]), text: { no: tr("Foto con la luce che c'è."), si: tr("Da ora tutte le foto sono col flash."), confronto: tr("Due foto ogni volta, senza e col flash: resta fermo finché ha finito.") }[st.flash], cls: "fermo", fino: performance.now() + 2600 }; await db.save();
};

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
    this.accesa = false; this.puo = { torcia: false, flash: false }; let modi = [];
    this.cap = null; if ("ImageCapture" in window) try { this.cap = new ImageCapture(t); } catch { /* si usa il fotogramma */ }
    this.max = null;
    if (this.cap && st.metodo !== "fotogramma") try {
      const c = await Promise.race([this.cap.getPhotoCapabilities(), new Promise((_, no) => setTimeout(() => no(new Error("lenta")), 2000))]); if (c.imageWidth && c.imageWidth.max) this.max = [c.imageWidth.max, c.imageHeight.max]; modi = c.fillLightMode || []; this.puo.flash = modi.includes("flash");
      const f = this.max && this.max[0] / this.max[1];                 // cio' che si vede deve essere cio' che si fotografa: stesso formato, 4:3 su quasi tutti i telefoni
      if (f && Math.abs(f / (v.videoWidth / v.videoHeight) - 1) > 0.05) await t.applyConstraints({ width: { ideal: 1920 }, height: { ideal: Math.round(1920 / f) }, aspectRatio: { ideal: f } });
    } catch (e) { console.info("formato dell'anteprima", e.message); }
    t.onended = () => { if (this.on && carta) controllaStampa("foto"); else if (this.on) { errCamera(tr("La fotocamera si è chiusa. Riaprila: le foto già fatte ci sono ancora.")); show("prepara"); } };
    try { this.luce = await navigator.wakeLock.request("screen"); } catch { /* lo schermo puo' spegnersi */ }
    // La luce fissa e' la strada sicura: il flash vero il telefono lo dichiara, ma sul Galaxy S22 la foto non arrivava (28 dicembre 2026). A volte la dichiara in ritardo.
    for (let i = 0; i < 3 && !this.puo.torcia; i++) { if (i) await new Promise((ok) => setTimeout(ok, 300)); try { this.puo.torcia = !!(t.getCapabilities && t.getCapabilities().torch); } catch { break; } }
    this.flash = this.puo.torcia ? "torcia" : this.puo.flash ? "flash" : ""; st.luci = { ...st.luci, torcia: this.puo.torcia, modi: [...modi] };
    if (st.flash === "si" && this.puo.torcia && !carta && !calibra()) await this.torcia(true).catch(errLuce);
    tastoFlash(); this.on = true; this.prev = null; this.da = 0; this.blocco = false; this.msg = null; this.ciclo();
  },
  /** Se il browser ha aperto un obiettivo diverso dal principale, passa a quello. I nomi si leggono solo dopo il permesso. */
  async principale() {
    try {
      const devs = await navigator.mediaDevices.enumerateDevices(), voglio = devs.find((d) => st.lente && d.deviceId === st.lente) || C.pickCamera(devs), t = this.stream.getVideoTracks()[0];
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
    const v = $("video"), s = this.impostazioni() || {}, L = [frase(), this.max ? tr("Foto fino a {0}", misura(...this.max)) : tr("Anteprima {0}", misura(v.videoWidth, v.videoHeight))];
    if (s.focusDistance) L.push(tr("Fuoco a {0} m", num(s.focusDistance, 1)));
    if (ultima) L.push(tr("Ultima: {0}, nitidezza {1}", misura(ultima.w, ultima.h), tr(C.sharpness(ultima.nitidezza, ultima.w))));
    const t = L.join("\n"); if ($("dati").textContent !== t) $("dati").textContent = t;
  },
  verso() { return screen.orientation ? screen.orientation.angle : null; },
  async ciclo() {
    while (this.on) {
      const v = $("video"), t0 = performance.now();
      if (!this.blocco && $("passo").hidden && v.videoWidth > v.videoHeight && !document.hidden) {
        const r = await cerca(v, v.videoWidth, v.videoHeight, LATO_VIVO); if (!this.on) break;
        if (!this.blocco) await this.passo(r, t0);
      }
      await new Promise((ok) => setTimeout(ok, Math.max(20, 90 - (performance.now() - t0))));
    }
  },
  async passo(r, t) {
    if (carta) return this.passoCarta(r, t);
    const views = vedi(r.markers, r.w, r.h), vel = this.prev ? C.speed(this.prev.markers, r.markers, (t - this.prev.t) / 1000, r.w) : null;
    this.prev = { markers: r.markers, t }; ultime = views; scopri(views, true);
    const i = istruzione(views), fermo = vel != null && vel < C.STILL;
    if (calibra() && i.goal && spiega(i.goal.i)) return;
    this.disegna(r, views, i); barra(); this.dati(); pianta($("camera").querySelector(".pianta"), i.goal);
    if (!fermo || i.state !== "fermo") this.da = 0; else if (!this.da) this.da = t;
    const q = this.da ? Math.min(1, (t - this.da) / FERMO_MS) : 0; $("anello").style.strokeDashoffset = 264 * (1 - q);
    if (this.msg && t < this.msg.fino) scrivi($("istr"), this.msg, this.msg.cls);
    else if (i.state === "cerca" && this.rot > 60) scrivi($("istr"), { title: tr("Più piano"), text: tr("Muovi il telefono lentamente.") });
    else scrivi($("istr"), i, i.state === "fermo" ? "fermo" : "");
    if (q >= 1 && !(this.msg && t < this.msg.fino)) await this.scatta();
  },
  /** Come passo(), per il foglio su un piano: si vede solo il contorno e la distanza giusta. */
  async passoCarta(r, t) {
    const views = C.sheetsIn(r.markers, r.w, r.h), vel = this.prev ? C.speed(this.prev.markers, r.markers, (t - this.prev.t) / 1000, r.w) : null; this.prev = { markers: r.markers, t };
    const i = C.guidaCarta(views, carta.map((q) => q.cam), r.w, r.h), fermo = vel != null && vel < C.STILL, v = views[i.l];
    const c = $("sopra"); if (c.width !== r.w || c.height !== r.h) { c.width = r.w; c.height = r.h; } const g = c.getContext("2d"), f = 0.76 * r.w; g.clearRect(0, 0, r.w, r.h);
    if (v) { g.lineWidth = r.w / 180; g.strokeStyle = i.state === "fermo" ? "#38d6c4" : "#ff6a3d"; g.beginPath(); [[-105, 148.5], [105, 148.5], [105, -148.5], [-105, -148.5]].forEach(([x, y], k) => { const p = v.T.R.map((q, j) => q[0] * x + q[1] * y + v.T.t[j]); g[k ? "lineTo" : "moveTo"](r.w / 2 + f * p[0] / p[2], r.h / 2 + f * p[1] / p[2]); }); g.closePath(); g.stroke(); }
    if (!fermo || i.state !== "fermo") this.da = 0; else if (!this.da) this.da = t;
    const q = this.da ? Math.min(1, (t - this.da) / FERMO_MS) : 0, avviso = this.msg && t < this.msg.fino; $("anello").style.strokeDashoffset = 264 * (1 - q);
    if (avviso) scrivi($("istr"), this.msg, this.msg.cls); else scrivi($("istr"), i, i.state === "fermo" ? "fermo" : "");
    if (q >= 1 && !avviso) await this.scatta();
  },
  async torcia(on) {
    if (this.accesa === on) return; const g = this.stream.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: on }] });
    await Promise.race([g, new Promise((_, no) => setTimeout(() => no(new Error("luce lenta")), 3000))]); this.accesa = on; if (on) await new Promise((ok) => setTimeout(ok, 900));      // il tempo di regolare l'esposizione
  },
  /** Con la luce accesa come una torcia; col flash vero solo se la torcia non c'e' o non si accende. this.flash dice quale ha usato. */
  async prendi(flash = false) {
    if (!flash) { await this.torcia(false); return this.foto(false); }
    if (this.puo.torcia) try { await this.torcia(true); this.flash = "torcia"; } catch (e) { errLuce(e); if (!this.puo.flash) throw e; }
    if (!this.accesa) { this.flash = "flash"; return this.foto(true); }
    try { return await this.foto(null); } finally { if (st.flash !== "si") await this.torcia(false).catch(errLuce); }
  },
  async foto(flash) {                                  // foto a piena risoluzione se il telefono la da', altrimenti il fotogramma
    const v = $("video"), frame = () => inJpeg(v, v.videoWidth, v.videoHeight);
    if (!this.cap || st.metodo === "fotogramma") return [await frame(), "fotogramma"];
    try {
      let o = {}; try { const c = await this.cap.getPhotoCapabilities(); if (c.imageWidth && c.imageWidth.max) o = { imageWidth: c.imageWidth.max, imageHeight: c.imageHeight.max }; const m = flash ? "flash" : "off"; if (flash !== null && (c.fillLightMode || []).includes(m)) o.fillLightMode = m; } catch { /* misura predefinita */ }
      const b = await Promise.race([this.cap.takePhoto(o).catch(() => (flash ? this.cap.takePhoto({ fillLightMode: "flash" }) : this.cap.takePhoto())), new Promise((_, no) => setTimeout(() => no(new Error("lenta")), 8000))]);
      const m = await createImageBitmap(b), grande = Math.max(m.width, m.height) >= v.videoWidth; m.close();
      if (grande || st.metodo === "foto") return [b, "foto"];
    } catch (e) { console.warn("takePhoto", e); if (flash || st.metodo === "foto") throw e; }
    return [await frame(), "fotogramma"];
  },
  async scatta() {
    if (this.blocco) return; this.blocco = true; this.da = 0; $("lampo").classList.remove("on");
    try {
      const verso = this.verso(), impo = this.impostazioni(), lampo = carta || calibra() || !this.flash ? "no" : st.flash || "no", fallita = (e) => { errLuce(e); buio = true; }; let buio = false, due = null;
      const [b, metodo] = lampo === "si" ? await this.prendi(true).catch((e) => { fallita(e); return this.foto(null); }) : await this.prendi(false);
      if (lampo === "confronto") { scrivi($("istr"), { title: tr("Resta fermo"), text: tr("Ora la stessa foto col flash.") }, "fermo"); due = await this.prendi(true).catch(fallita); }
      const modoF = this.flash;
      void $("lampo").offsetWidth; $("lampo").classList.add("on");
      scrivi($("istr"), { title: tr("Controllo la foto"), text: "" }, "fermo");
      const r = carta ? await accettaCarta(b, metodo) : await accetta(b, verso, metodo, impo, lampo === "si" && !buio ? modoF : ""); if (!this.on) return;
      const col = lampo === "confronto" && r.ok ? !!due && await affianca(...due, modoF) : lampo === "si" && r.ok ? !buio && r.lampo !== false : true; if (!this.on) return;
      this.msg = { title: r.titolo, text: r.testo, cls: r.ok ? "fermo" : "errore", fino: performance.now() + (r.ok ? 500 : 2200) };
      if (!col) this.msg = { title: tr("Il flash non è scattato"), text: tr("La foto senza flash è salva.") + (buio ? ` (${st.luci.errore})` : ""), cls: "errore", fino: performance.now() + (buio ? 4000 : 2200) };
      if (carta) return carta.length >= C.CARTA_FOTO ? fineCarta() : undefined;
      if (r.mosso) return chiediMosso(r.mosso);
      if (r.ok && oltre()) return;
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
      const T = views[l].T, a = C.isTarget(l), u = a ? 0.62 * views[l].mm : 0, P = (a ? [[-u, u], [u, u], [u, -u], [-u, -u]] : [[-100, 142], [100, 142], [100, -142], [-100, -142]]).map(([x, y]) => pr(T, x, y)), mio = sv.sheets.includes(l) || sv.targets.includes(l);
      g.strokeStyle = !mio ? "#999" : views[l].ok ? (n[l] >= sv.need(l) ? "#0fa596" : "#0b1f24") : "#d93a0b"; g.beginPath(); P.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); g.closePath(); g.stroke();
      const [x, y] = pr(T, 0, 0), s = r.w / 20, sy = a ? Math.min(...P.map((p) => p[1])) - s * 0.6 : y; g.fillStyle = "#0b1f24"; g.fillRect(x - s * (a ? 0.8 : 0.5), sy - s / 2, s * (a ? 1.6 : 1), s); g.fillStyle = "#fff"; g.fillText(C.label(l), x, sy + 1);      // il numero sta sopra: il target e' piccolo
    }
  },
};
const piena = (e) => /quota/i.test(e && (e.name + e.message));
function barra() { const q = calibra() ? sv.progress() : st.tappa === "bordo" ? 0.8 + 0.2 * (st.bordo * PER_BORDO + st.bordoFoto) / (BORDI.length * PER_BORDO) : 0.8 * sv.progress(), b = $("camera").querySelector(".barra"); b.firstElementChild.style.width = 100 * q + "%"; b.setAttribute("aria-valuenow", Math.round(100 * q)); }
function errCamera(t, nativa) { $("eCamera").hidden = !t; $("eCamera").textContent = t || ""; $("bNativa").className = nativa ? "si" : "testo"; $("bNativa").textContent = nativa ? tr("Usa l'app Fotocamera") : tr("La fotocamera non si apre?"); $("bCamera").className = nativa ? "" : "si"; }

// ------------------------------------------------------------------ quale obiettivo si usa
const TIPI = { principale: "Principale (1x)", grandangolo: "Grandangolo (0,6x)", zoom: "Teleobiettivo", altro: "Fotocamera combinata: cambia obiettivo da sola", "": "Fotocamera posteriore" };
/** Fotocamere posteriori come le elenca il browser. I nomi ci sono solo dopo il permesso; la focale solo nell'app Android. */
async function lenti() {
  const D = navigator.mediaDevices && navigator.mediaDevices.enumerateDevices ? (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((d) => d.kind === "videoinput" && d.label) : [], scelta = C.pickCamera(D), F = fotocamere();
  return D.filter((d) => !/front|anterior|user|frontal|avant|vorder/i.test(d.label)).map((d) => {
    const n = (/camera2? ?(\d+)/i.exec(d.label) || [])[1], f = F.find((q) => q.id === n), eq = f ? f.eq : null, tipo = C.tipoLente(d.label, eq) || (scelta && scelta.deviceId === d.deviceId ? "principale" : "");
    return { id: d.deviceId, nome: d.label, eq, tipo, auto: !!scelta && scelta.deviceId === d.deviceId };
  });
}
/** Il giudizio che conta e' quello misurato: i fogli hanno misure note, quindi ogni foto dice da sola con che focale e' stata fatta. */
const frase = () => (!lente ? tr("Obiettivo: lo controllo dalla prima foto inclinata") : lente.tipo === "principale" ? tr("Obiettivo principale, {0} mm: giusto", num(lente.mm)) : lente.tipo === "incerto" ? tr("Obiettivo da confermare, circa {0} mm", num(lente.mm)) : tr("Obiettivo sbagliato: {0} mm", num(lente.mm)));
async function obiettivo(apri = false) {
  const L = await lenti(), usata = L.find((q) => q.id === st.lente) || L.find((q) => q.auto) || L.find((q) => q.nome === (st.camera || {}).nome) || (L.length === 1 ? L[0] : null), via = sv.shots.length > 0;
  $("nObiettivo").textContent = lente ? `${frase()}. ${tr("L'ho misurato dai fogli nelle foto.")}` : usata && usata.tipo === "principale" ? tr("Uso quello principale (1x), il più preciso. Lo ricontrollo in ogni foto e ti avviso se cambia.") : tr("Scelgo da solo quello principale (1x), il più preciso. Lo ricontrollo in ogni foto e ti avviso se cambia.");
  $("lObiettivo").hidden = !apri || !L.length; $("bObiettivo").hidden = apri && !!L.length; if (!apri) return;
  if (!L.length) { $("nObiettivo").textContent = tr("Il telefono non mi dice quali obiettivi ha. Li controllo comunque dalle foto."); return; }
  $("lObiettivo").replaceChildren(...L.map((q) => {
    const b = document.createElement("button"), t = document.createElement("span"), male = q.tipo === "grandangolo" || q.tipo === "zoom", mia = usata && usata.id === q.id; b.type = "button"; b.setAttribute("role", "radio"); b.setAttribute("aria-checked", String(!!mia));
    b.append(`${tr(TIPI[q.tipo])}${q.eq ? `, ${num(q.eq)} mm` : ""}`, t); t.textContent = male ? tr("Non va bene per misurare: deforma o inquadra troppo poco.") : mia ? (q.auto ? tr("In uso, scelto da solo") : tr("In uso, scelto da te")) : via ? tr("Non si può cambiare a metà: tutte le foto vanno fatte con lo stesso.") : q.nome;
    b.disabled = male || (via && !mia); b.onclick = async () => { st.lente = q.auto ? "" : q.id; await db.save(); obiettivo(true); }; return b;
  }));
}
$("bObiettivo").onclick = async () => {
  if (!(await lenti()).length) try { const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" } } }); s.getTracks().forEach((t) => t.stop()); } catch { /* lo dice obiettivo() */ }
  obiettivo(true);
};

async function apriViva() {
  modo = "viva"; errCamera(""); $("bCamera").disabled = true; $("passo").hidden = true; show("camera"); $("camera").classList.toggle("calibra", calibra()); $("camera").classList.toggle("carta", !!carta);
  try { await viva.start(); if ($("camera").hidden) viva.stop(); }          // nel frattempo si puo' essere gia' passati oltre
  catch (e) {
    viva.stop(); if ($("camera").hidden) return; if (carta) { controllaStampa("foto"); $("eStampa").textContent = tr("La fotocamera non si apre da qui: usa l'app Fotocamera."); return; } show("prepara");
    errCamera(!isSecureContext ? tr("Questa pagina va aperta da un indirizzo https.") : e.name === "NotAllowedError" ? ponte ? tr("Il telefono non ha dato il permesso di usare la fotocamera. Consentilo nelle impostazioni del telefono, alla voce App, oppure usa l'app Fotocamera.") : tr("Il telefono non ha dato il permesso di usare la fotocamera. Consentilo nelle impostazioni del browser, oppure usa l'app Fotocamera.") : tr("La fotocamera non si apre da qui. Usa l'app Fotocamera: ti guido lo stesso."), true);
  } finally { $("bCamera").disabled = false; }
}

// ------------------------------------------------------------------ con l'app Fotocamera
function apriNativa(r) {
  modo = "nativa"; show("nativa"); const box = $("nativa").querySelector(".istr"); $("nativa").classList.toggle("carta", !!carta);
  if (carta) {
    scrivi(box, r && !r.ok ? { title: r.titolo, text: r.testo } : { title: tr("Fotografa il foglio dall'alto"), text: tr("Foto {0} di {1}", carta.length + 1, C.CARTA_FOTO) }, r && !r.ok ? "errore" : ""); $("sNativa").hidden = false; $("sNativa").innerHTML = disegnoCarta();
    $("nNativa").textContent = tr("Telefono in orizzontale, a circa un metro, niente zoom. Tra una foto e l'altra spostalo di un palmo."); return;
  }
  const i = istruzione(ultime);
  if (r && !r.ok) scrivi(box, { title: r.titolo, text: r.testo }, "errore");
  else if (calibra()) scrivi(box, { title: tr("Fai una foto come questa"), text: tr("Foto {0} di {1}: {2}", C.VISTE.length - sv.open().length + 1, C.VISTE.length, i.goal ? tr(i.goal.title) : "") }, "");
  else scrivi(box, { ...i, title: i.state === "fermo" ? tr("Scatta da qui") : i.title }, "");
  $("sNativa").hidden = !calibra() || !i.goal; if (calibra() && i.goal) { const k = PASSI[passoDi(i.goal.i)]; $("sNativa").innerHTML = scena(k.scena); const e = document.createElement("p"); e.textContent = tr(k.testo); $("sNativa").append(e); }
  $("nNativa").textContent = (r && r.ok ? tr("Foto {0} presa. ", st.n) : "") + tr("Telefono in orizzontale, niente zoom, fermo quando scatti."); pianta($("nativa").querySelector(".pianta"), i.goal);
}
$("scattoNativo").onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  scrivi($("nativa").querySelector(".istr"), { title: tr("Controllo la foto"), text: "" }, "fermo");
  let r; try { r = carta ? await accettaCarta(f, "app fotocamera") : await accetta(f, null, "app fotocamera"); } catch (x) { console.error(x); r = { ok: false, titolo: tr("Foto non salvata"), testo: piena(x) ? tr("La memoria del telefono è piena.") : tr("Riprova.") }; }
  if (carta) return carta.length >= C.CARTA_FOTO ? fineCarta() : apriNativa(r);
  if (r.views && Object.keys(r.views).length) ultime = r.views;
  if (r.mosso) chiediMosso(r.mosso); else if (!r.ok || !oltre()) apriNativa(r);
};
/** Una foto del foglio su un piano scuro: misura i bordi della carta. Le foto restano nel file, per ricontrollare, ma non entrano nel rilievo. */
async function accettaCarta(blob, metodo) {
  const no = (titolo, testo) => ({ ok: false, titolo, testo }); let bmp; try { bmp = await createImageBitmap(blob); } catch { return no(tr("Foto non leggibile"), tr("Scatta ancora.")); }
  try {
    const W = bmp.width, H = bmp.height, r = await cerca(bmp, W, H, LATO_FOTO), views = C.sheetsIn(r.markers, r.w, r.h), i = C.guidaCarta(views, carta.map((q) => q.cam), r.w, r.h); if (i.state !== "fermo") return no(i.title, i.text);
    const ms = r.markers.filter((m) => C.letterOf(m.id) === i.l); if (nitidezza(bmp, ms, r.k) > C.sharpLimit(W)) return no(tr("Foto mossa"), tr("Resta fermo ancora un secondo."));
    const T = views[i.l].T, L = 0.76 * Math.max(W, H), P = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([x, y]) => { const p = T.R.map((q, j) => q[0] * x * 122 + q[1] * y * 168 + T.t[j]); return [W / 2 + L * p[0] / p[2], H / 2 + L * p[1] / p[2]]; }), xs = P.map((p) => p[0]), ys = P.map((p) => p[1]);
    const x0 = Math.max(0, Math.floor(Math.min(...xs))), y0 = Math.max(0, Math.floor(Math.min(...ys))), w = Math.min(W, Math.ceil(Math.max(...xs))) - x0, h = Math.min(H, Math.ceil(Math.max(...ys))) - y0;
    const t = tela(w, h), g = t.getContext("2d", { willReadFrequently: true }); g.drawImage(bmp, x0, y0, w, h, 0, 0, w, h); const d = g.getImageData(0, 0, w, h).data, px = (x, y) => { const k = 4 * (y * w + x); return 0.3 * d[k] + 0.59 * d[k + 1] + 0.11 * d[k + 2]; };
    const gray = (x, y) => { x = Math.max(0, Math.min(w - 1.001, x)); y = Math.max(0, Math.min(h - 1.001, y)); const a = Math.floor(x), b = Math.floor(y), u = x - a, v = y - b; return (px(a, b) * (1 - u) + px(a + 1, b) * u) * (1 - v) + (px(a, b + 1) * (1 - u) + px(a + 1, b + 1) * u) * v; };
    const m = C.carta(gray, ms.map((q) => ({ id: q.id, corners: q.corners.map((c) => ({ x: (c.x + 0.5) / r.k - 0.5 - x0, y: (c.y + 0.5) / r.k - 0.5 - y0 })) })), w, h);
    if (m.errore === "chiaro") return no(tr("Non distinguo i bordi del foglio"), tr("Il piano sotto è troppo chiaro. Prova su un tavolo scuro o sul pavimento."));
    if (m.errore === "storto") return no(tr("Il foglio non è piatto"), tr("Stendilo bene. Se si arriccia, metti una moneta su ogni angolo."));
    if (m.errore) return no(tr("Fai entrare tutto il foglio"), tr("Lascia un po' di spazio attorno."));
    if (!carta.length) await db.do("scatti", "readwrite", (s) => s.delete(IDBKeyRange.bound([0, -9], [0, 0])));
    const n = -carta.length - 1; await db.do("scatti", "readwrite", (s) => s.put({ s: 0, n, blob })); carta.push({ ...m, cam: views[i.l].cam, x35: C.readExif(new Uint8Array(await blob.arrayBuffer())).f35 || null }); if (navigator.vibrate) navigator.vibrate(60);
    return { ok: true, titolo: tr("Presa"), testo: "" };
  } finally { bmp.close(); }
}
/** Tre foto fatte: giudizio, oppure si ricomincia se non vanno d'accordo. */
async function fineCarta() {
  const L = carta.map(({ cam, ...m }) => ({ ...m, distanza_mm: Math.round(cam[2]) })), s = C.stampaDaFoto(L); carta = null;
  if (s.errore) { controllaStampa("foto"); $("eStampa").textContent = tr("Le tre foto non vanno d'accordo: di solito il foglio non è piatto. Stendilo meglio e rifalle."); return; }
  pronta = s; if (s.esito === "diversa") return controllaStampa("storta"); await segna(s); controllaStampa("fatta");
}
const scattare = () => (modo === "nativa" ? apriNativa() : apriViva());

// ------------------------------------------------------------------ fine delle foto, misure, invio
function mancanze() {                             // [[testo, valori...], [testo, valori...]]: tradotti solo a schermo
  if (calibra()) { const n = sv.shots.length, k = sv.corners(), o = []; if (n < C.VISTE.length) o.push([["Solo {0} foto", n], ["Ne servono almeno {0}.", C.VISTE.length]]); if (k < 4) o.push([["Mancano {0} angoli dell'inquadratura", 4 - k], ["Lì l'obiettivo deforma di più: senza quelle foto la calibrazione non vale ai bordi."]]); return o; }
  const c = sv.counts(), out = [], zero = sv.sheets.filter((l) => !c[l]), poche = sv.sheets.filter((l) => c[l] && c[l] < C.MIN);
  if (sv.sheets.length + sv.targets.length < 2) out.push([["Fogli o target fotografati: {0}", sv.sheets.length + sv.targets.length], ["Ne servono almeno due, visti insieme."]]);
  if (zero.length) out.push([["Fogli mai ripresi: {0}", zero.join(", ")], ["Se non li hai messi, torna all'elenco dei fogli e toglili."]]);
  if (poche.length) out.push([["Fogli ripresi poco: {0}", poche.join(", ")], ["Servono almeno {0} foto da lati diversi.", C.MIN]]);
  const t0 = sv.few().filter((t) => c[t] < 2), t1 = sv.few().filter((t) => c[t] >= 2), una = sv.once().map(C.label).join(", ");
  if (t0.length) out.push([["Target ripresi troppo poco: {0}", t0.map(C.label).join(", ")], ["Con meno di due foto non si possono usare."]]);
  if (t1.length) out.push([["Target ripresi poco: {0}", t1.map(C.label).join(", ")], ["Si possono usare, ma con meno precisione."]]);
  if (una) out.push([["Target visti in una foto sola: {0}", una], ["Se ci sono davvero, fanne un'altra da un altro lato."]]);
  for (const w of sv.weakLinks()) if (!w.a.concat(w.b).some((l) => zero.includes(l)) && ![w.a, w.b].some((z) => z.length === 1 && t0.includes(z[0]))) { const [a, b] = sv._near(w); out.push([["{0} e {1} quasi mai insieme", C.label(a), C.label(b)], ["Servono almeno {0} foto che li mostrino tutti e due.", C.MIN]]); }
  if (st.assegnate && superfici().length > 1) {
    const no = superfici().filter((s) => !s.pezzi.length).map((s) => s.nome), uno = superfici().filter((s) => s.pezzi.length === 1 && C.isTarget(s.pezzi[0])).map((s) => s.nome);
    if (no.length) out.push([["Superfici senza fogli né target: {0}", no.join(", ")], ["Lì non si può misurare niente."]]);
    if (uno.length) out.push([["Superfici con un target solo: {0}", uno.join(", ")], ["L'altezza non si può controllare: attaccane altri due."]]);
  }
  if (st.bordo < BORDI.length) out.push([["Bordo della barca"], ["Non è stato ripreso tutto il giro."]]);
  return out;
}
const mancaQui = () => mancanze().map((r) => r.map((x) => tr(...x)));
/** Telefono e obiettivo ricavati da tutte le foto. */
async function apparecchio() {
  const f = await db.all(), buone = f.filter((q) => q.marker && !q.dubbio), viste = buone.filter((q) => q.focale), m = (viste.length ? viste : buone).map((q) => q.marker), passo = Math.max(1, Math.ceil(m.length / 12)), r = m.length ? C.focal(m.filter((_, i) => i % passo === 0)) : null, x = st.exif || {};
  return {
    modello: x.model || st.telefono || st.dichiarato || "", origine: x.model ? "dati della foto" : st.telefono && !/^iP/.test(st.telefono) ? (ponte ? "app" : "browser") : st.dichiarato ? "scritto dal cliente" : "", marca: x.make || (ponte ? ponte.marca() : ""), dichiarato: st.dichiarato || "",
    obiettivo: C.lensType(r), focale_eq_mm: r ? Math.round(C.eq(r.f) * 10) / 10 : null, incertezza_percento: r && isFinite(r.sigma) ? Math.round(1000 * r.sigma) / 10 : null, exif: x, camera: st.camera || null, fotocamere: fotocamere(), foto_dubbie: f.filter((q) => q.dubbio).map((q) => q.n),
  };
}
const voci = (el, L) => { el.replaceChildren(...L.map(([a, b]) => { const li = document.createElement("li"), t = document.createElement("b"); t.textContent = a; li.append(t, b || ""); return li; })); };
/** "Ho trovato 6 fogli: sono tutti?" Un foglio mai inquadrato l'app non puo' saperlo: lo sa solo chi e' sulla barca. */
let daFine = false;
function conferma(fine = false) { daFine = fine && st.tappa !== "conferma"; $("lTrovati").dataset.mano = ""; elencoTrovati(); show("trovati"); }
const quanti = () => { const n = sv.sheets.length, t = sv.targets.length, f = n === 1 ? tr("1 foglio") : tr("{0} fogli", n); const g = t === 1 ? tr("1 target") : tr("{0} target", t); return !t ? f : !n ? g : tr("{0} e {1}", f, g); };
function elencoTrovati() {
  const mano = $("lTrovati").dataset.mano, soli = sv.alone().map(C.label); $("tTrovati").textContent = tr("Ho trovato {0}", quanti()); $("bMano2").hidden = !!mano; $("bTutti").disabled = sv.lonely();
  $("nTrovati").textContent = mano ? tr("Tocca una casella per aggiungerla o toglierla.") : "";
  $("nSoli").hidden = !!mano || !soli.length; $("nSoli").textContent = soli.length === 1 ? tr("Il target {0} è da solo alla sua altezza, per esempio su un gradino. Se puoi, attaccane altri due lì vicino, non in fila: così l'altezza si può controllare.", soli[0]) : tr("I target {0} sono ognuno da solo alla sua altezza, per esempio su un gradino. Se puoi, attaccane altri due vicino a ognuno, non in fila: così l'altezza si può controllare.", soli.join(", "));
  $("lTrovati").innerHTML = mano ? [...C.LETTERS, ...[...new Set([...sv.targets, ...sv.tolti.filter(C.isTarget), ...sv.once()])].sort(C.byName)].map((l) => casella(l, sv.sheets.includes(l) || sv.targets.includes(l))).join("") : [...sv.sheets, ...sv.targets].map((l) => `<b${C.isTarget(l) ? ` class="num"` : ""}>${C.label(l)}</b>`).join("");
}
$("lTrovati").onclick = (e) => {
  const b = e.target.closest("button"); if (!b) return; const l = b.dataset.l, t = C.isTarget(l), L = t ? sv.targets : sv.sheets, c = L.includes(l), N = c ? L.filter((x) => x !== l) : [...L, l]; if (t) sv.setTargets(N); else sv.setSheets(N);
  st.tolti = sv.tolti = c ? [...sv.tolti, l] : sv.tolti.filter((x) => x !== l); st.fogli = [...sv.sheets]; st.target = [...sv.targets]; elencoTrovati(); $("lTrovati").querySelector(`[data-l="${l}"]`).focus();
};
$("bMano2").onclick = () => { $("lTrovati").dataset.mano = "1"; elencoTrovati(); };
$("bTutti").onclick = async () => { st.confermati = true; st.ancora = sv.ancora = false; st.attesi = sv.attesi = 0; if (st.tappa === "conferma" || !daFine) st.tappa = sv.done() ? dopoFogli() : "foto"; await db.save(); if (daFine) fineFoto(); else if (!oltre()) scattare(); };
$("bAltri").onclick = async () => { st.ancora = sv.ancora = true; st.tappa = "foto"; await db.save(); scattare(); };
async function fineFoto() { if (!calibra() && st.auto && !st.confermati && sv.sheets.length + sv.targets.length) return conferma(true); if (daAssegnare()) return assegna(true); const m = mancaQui(); if (m.length) { voci($("lManca"), m); show("manca"); } else await misure(); }
/** Il metro serve solo se nessuno ha controllato la stampa: e' quella che decide la scala. In barca due misure lunghe spesso non si possono prendere. */
const scalaSicura = () => !!st.stampa && /^(ok|corretta)$/.test(st.stampa.esito) && st.stampa.metodo !== "tessera";      // la tessera vede solo gli errori grossi
async function misure(forza = false) {
  if (calibra() || (scalaSicura() && !forza)) return fine();
  st.tappa = "misure"; const P = sv.pairs(); if (!P.length) return fine();
  st.misure = P.map((p) => st.misure.find((m) => m.a === p.a && m.b === p.b) || { a: p.a, b: p.b, testo: "", unita: "cm", stima: p.mm }); await db.save();
  $("lMisure").innerHTML = st.misure.map((m, i) => `<div class="misura"><label for="m${i}">${[m.a, m.b].some(C.isTarget) ? tr("Dal {0} al {1}, da centro a centro", C.label(m.a), C.label(m.b)) : tr("Dal foglio {0} al foglio {1}", m.a, m.b)}</label><input id="m${i}" inputmode="decimal" autocomplete="off"><select id="u${i}" aria-label="${tr("Unità")}"><option>cm</option><option>mm</option><option>m</option></select></div>`).join("");
  st.misure.forEach((m, i) => { $("m" + i).value = m.testo; $("u" + i).value = m.unita; }); $("eMisure").textContent = ""; show("misure");
}
$("bMisure").onclick = async () => {
  for (const [i, m] of st.misure.entries()) {
    m.testo = $("m" + i).value.trim(); m.unita = $("u" + i).value; m.mm = m.testo ? C.toMm(m.testo, m.unita) : null;
    if (m.testo && m.mm == null) { $("eMisure").textContent = tr("Controlla la misura da {0} a {1}: numero o unità non tornano.", C.label(m.a), C.label(m.b)); $("m" + i).focus(); return; }
    const k = m.mm && m.mm / m.stima;                                    // stima grossolana: serve solo a scoprire unita' o fogli scambiati
    if (k && (k < 0.6 || k > 1.6) && m.dubbio !== m.mm) { m.dubbio = m.mm; $("eMisure").textContent = tr("Da {0} a {1} mi aspettavo circa {2} cm. Ricontrolla; se è giusta, premi ancora Avanti.", C.label(m.a), C.label(m.b), Math.round(m.stima / 100) * 10); $("m" + i).focus(); return; }
  }
  if (!st.misure.some((m) => m.mm)) { $("eMisure").textContent = tr("Scrivi almeno una misura."); return; }
  st.senzaMetro = false; await db.save(); fine();
};
$("bSenza").onclick = async () => { st.senzaMetro = true; await db.save(); fine(); };
async function fine() {
  st.tappa = "fine"; await db.save(); const m = mancaQui(), mis = st.misure.filter((x) => x.mm);
  const ap = await apparecchio(), ob = { principale: tr("Obiettivo principale"), grandangolo: tr("Grandangolo: le foto non vanno bene"), zoom: tr("Zoom inserito: le foto non vanno bene"), incerto: tr("Obiettivo non riconosciuto") }[ap.obiettivo];
  $("tFine").textContent = m.length ? tr("Foto fatte, con qualcosa che manca") : tr("Foto complete");
  const mv = (st.spostati || []).map((m) => m.foglio); voci($("lFine"), [...(calibra() || !st.modello ? [] : [[[st.barca, st.modello, st.anno].filter(Boolean).join(", "), st.email]]), ...(mv.length ? [[tr("Spostati: {0}", [...new Set(mv)].map(C.label).join(", ")), tr("Ne terremo conto noi: non rimetterli a posto.")]] : []), [calibra() ? tr("{0} foto del foglio di calibrazione", sv.shots.length) : tr("{0} foto, {1}", sv.shots.length, quanti()), ""], ...(calibra() || superfici().length < 2 ? [] : [[tr("{0} superfici", superfici().length), superfici().map((s) => `${s.nome}: ${s.pezzi.map(C.label).join(", ") || "-"}`).join("; ")]]), ...(calibra() ? [[tr("Da ora usa sempre questo stesso modo di scattare"), st.metodo === "app fotocamera" ? tr("App Fotocamera, telefono in orizzontale, zoom 1x.") : ponte ? tr("Questa app, telefono in orizzontale, zoom 1x.") : tr("Questa pagina, telefono in orizzontale, zoom 1x.")]] : [...rigaStampa(), ...(mis.length ? [[mis.length === 1 ? tr("1 misura col metro") : tr("{0} misure col metro", mis.length), ""]] : scalaSicura() ? [] : [[tr("Nessuna misura col metro"), tr("Appena puoi, misura e mandacela.")]])]), [ap.modello || tr("Telefono non riconosciuto"), ap.focale_eq_mm ? tr("{0}, circa {1} mm", ob, Math.round(ap.focale_eq_mm)) : ob], ...m]);
  $("aFine").hidden = calibra(); $("bMetro").hidden = calibra() || !!mis.length || !sv.pairs().length; $("eFine").textContent = ""; show("fine");
}
/** Foto del controllo che vale per questo lavoro: nella 0.13 stavano nel lavoro, e un controllo rifatto dopo riguarda altri fogli. */
const carteDi = async (s) => { const L = await db.carte(s.id); return L.length || (controllo() || {}).quando !== s.stampa.quando ? L : db.carte(); };
/** Riga del riepilogo sulla stampa; niente per la calibrazione, dove la scala non conta. */
const rigaStampa = () => { const s = st.stampa || {}, m = s.lungo ? tr("Il foglio misura {0} × {1} mm: ne terremo conto noi.", num(s.lungo, 1), num(s.corto, 1)) : s.mm ? tr("La barra da 100 mm ne misura {0}: ne terremo conto noi.", num(s.mm, 1)) : ""; return calibra() ? [] : [s.esito === "ok" ? [tr("Stampa dei fogli controllata"), ""] : s.esito === "corretta" ? [tr("Stampa dei fogli controllata"), m] : s.esito === "diversa" ? [tr("Stampa non al 100%"), m] : [tr("Stampa dei fogli non controllata"), tr("Appena puoi, fai le tre foto a un foglio su un piano scuro.")]]; };
async function pacchetto() {
  const foto = await db.all(), nome = (n) => `foto_${String(n).padStart(3, "0")}.jpg`, r3 = (v) => Math.round(v);
  const info = {
    schema: 2, tipo: calibra() ? "calibrazione" : "rilievo", flash: { scelta: st.flash || "no", ...st.luci }, apparecchio: await apparecchio(), programma: `Ripresa guidata ${VERSIONE}${ponte ? ` (app Android ${ponte.android()})` : ""}`, barca: st.barca, modello_barca: st.modello || "", anno_barca: st.anno || "", email: st.email || "", fogli: st.fogli, fogli_da: st.auto ? "riconosciuti" : "indicati", fogli_confermati: !st.auto || !!st.confermati, creato: st.creato, telefono: st.telefono, browser: navigator.userAgent, lingua: Lingue.codice, formato: [st.w, st.h], completo: !mancanze().length, mancanze: mancanze().map((x) => Lingue.it(...x[0])), saltati: st.salti, spostati: (st.spostati || []).map((m) => ({ foglio: m.foglio, dopo: nome(m.dopo) })), extra: calibra() ? [] : sv.extra(), target: calibra() ? [] : sv.targets, target_soli: calibra() ? [] : sv.alone(), superfici: calibra() ? [] : superfici(Lingue.it).map(({ tipo, nome, pezzi }) => ({ tipo, nome, pezzi })), stampa: calibra() ? null : st.stampa || { esito: "non controllata" },
    misure: st.misure.filter((m) => m.mm).map(({ a, b, mm }) => ({ a, b, mm })),
    foto: foto.map((f) => ({ file: nome(f.n), metodo: f.metodo, bordo: f.bordo, bordo_marker_px: f.nitidezza, exif_originale: f.exif, marker_letti: letti(f.views), flash_chiesto: f.lampo || "", flash_scattato: scattato(f.lampo, f.exif, f.x), con_flash: f.flash ? { file: `con_flash/${nome(f.n)}`, modo: f.flash.modo, scattato: f.flash.scattato, metodo: f.flash.metodo, pixel: [f.flash.w, f.flash.h], byte: f.flash.blob.size, exif_originale: f.flash.exif, exif: f.flash.x, bordo_marker_px: f.flash.nitidezza, nitidezza_fogli_px: f.flash.fogli_nitidezza, marker_letti: letti(f.flash.views) } : null, exif: f.x || {}, pixel: [f.w, f.h], byte: f.blob.size, nitidezza: C.sharpness(f.nitidezza, f.w), nitidezza_fogli_px: f.fogli_nitidezza || {}, mm_per_pixel: scala(f), scatto: f.scatto || null, qualita_jpeg: f.qualita || null, focale_misurata: f.focale || null, camera: f.camera || "", obiettivo_dubbio: f.dubbio || "", fogli: Object.keys(f.views).filter((l) => !C.isTarget(l)).sort(), target: Object.keys(f.views).filter(C.isTarget).sort(C.byName), camera_mm: Object.fromEntries(Object.entries(f.views).filter(([l]) => !C.isTarget(l)).map(([l, v]) => [l, v.cam.map(r3)])) })),
  };
  const mis = info.misure.map((m) => `${m.a}-${m.b}=${String(m.mm).replace(".", ",")}`).join("\r\n");
  const files = [...foto.map((f) => ({ name: nome(f.n), blob: f.blob })), ...foto.filter((f) => f.flash).map((f) => ({ name: `con_flash/${nome(f.n)}`, blob: f.flash.blob })), ...(st.stampa && st.stampa.metodo === "foto" ? (await carteDi(st)).reverse().map((f) => ({ name: `carta_${-f.n}.jpg`, blob: f.blob })) : []), { name: "ripresa.json", blob: new Blob([JSON.stringify(info, null, 1)]) }, { name: "distanze.txt", blob: new Blob([mis + "\r\n"]) }];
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
const uscita = () => (carta ? controllaStampa("foto") : show("prepara"));
/** Tasto Indietro di Android: vero se la pagina ha gestito da sola il ritorno. */
window.indietro = () => {
  const s = SCHERMI.find((x) => !$(x).hidden);
  if (s === "pdf") chiudiPdf(); else if (s === "manuale") indice(); else if (s === "indice") torna(); else if (s === "scheda") mostraFoto(); else if (s === "foto") daFoto(); else if (s === "camera" && !$("passo").hidden) $("bPasso").click(); else if (s === "guida") { if (pagina) guida(pagina - 1); else show("prepara"); } else if (s === "camera" || s === "nativa") uscita(); else if (s === "prepara") { if (calibra() && $("lTel").hidden) casa(); else if (!calibra() && st.superfici) elencoSuperfici(); else { modulo(); show("fogli"); } }
  else if (s === "superfici") { if (dopoElenco) assegna(daAssegna); else { modulo(); show("fogli"); } } else if (s === "assegna") { if (iSup) chiediSup(iSup - 1); else show("prepara"); } else if (s === "scoperte") chiediSup(st.superfici.length - 1);
  else if (s === "stampa") { if (fase === "foto" || fase === "fatta") lasciaStampa(); else controllaStampa(fase === "assi" ? "foto" : fase === "tacca" ? "tessera" : fase === "storta" && pronta.metodo === "tessera" ? "tacca" : fase === "storta" ? (pronta.metodo === "foto" ? "foto" : metro) : "assi"); } else if (s === "fogli" || s === "misure" || s === "fine" || s === "manca") casa(); else if (s === "trovati") show("prepara"); else if (s === "mosso") $("bFermo").click(); else return false;
  return true;
};
const conFile = (fn) => async () => { $("bManda").disabled = $("bSalva").disabled = true; try { pronto = pronto || await pacchetto(); await fn(pronto); st.mandato = new Date().toISOString(); await db.save(); } catch (e) { if (e.name !== "AbortError") { console.error(e); $("eFine").textContent = piena(e) ? tr("Non riesco a preparare il file: memoria del telefono piena.") : tr("Non riesco a preparare il file: riprova, o usa Salva sul telefono."); } } finally { $("bManda").disabled = $("bSalva").disabled = false; } };
$("bSalva").onclick = conFile(async (f) => { if (ponte) { await passa(f); $("eFine").textContent = tr("Scegli dove salvarlo."); return ponte.salva(); } scarica(f); $("eFine").textContent = tr("Salvato come {0} ({1} MB). Mandalo come documento, non come foto.", f.name, Math.round(f.size / 1e6)); });
$("bManda").onclick = conFile(async (f) => {
  if (ponte) { await passa(f); $("eFine").textContent = tr("Mandalo come documento, e controlla che l'invio sia arrivato in fondo prima di chiudere."); return ponte.manda(); }
  if (!navigator.canShare || !navigator.canShare({ files: [f] })) { scarica(f); $("eFine").textContent = tr("Questo telefono non può mandarlo da qui: ho salvato {0}. Mandalo come documento.", f.name); return; }
  try { await navigator.share({ files: [f], title: f.name }); $("eFine").textContent = tr("Controlla che l'invio sia arrivato in fondo prima di chiudere."); }
  catch (e) { if (e.name !== "NotAllowedError") throw e; $("eFine").textContent = tr("Il file è pronto: premi ancora Manda le foto."); }     // la preparazione ha consumato il tocco
});

// ------------------------------------------------------------------ guida alla calibrazione
/** Dove va il telefono rispetto al foglio. Gli stessi disegni stanno nella guida, durante le foto e con l'app Fotocamera. */
const PASSI = {
  dritto: { scena: "dritto", titolo: "Foto da 1 a 9: telefono parallelo al foglio", testo: "Tieni il telefono piatto sopra il foglio, come un coperchio. Per portare il foglio nella sagoma sposta tutto il telefono, senza inclinarlo." },
  destra: { scena: "destra", titolo: "Foto 10: dal lato destro", testo: "Porta il telefono 15-30 cm a destra del foglio, poi giralo verso il foglio finché torna al centro dello schermo." },
  sinistra: { scena: "sinistra", titolo: "Foto 11: dal lato sinistro", testo: "Porta il telefono 15-30 cm a sinistra del foglio, poi giralo verso il foglio finché torna al centro dello schermo." },
  vicino: { scena: "vicino", titolo: "Foto 12: dal tuo lato", testo: "Porta il telefono 15-30 cm verso di te, poi inclinalo in avanti finché il foglio torna al centro dello schermo." },
};
const passoDi = (i) => ["destra", "sinistra", "vicino"][i - 9] || "dritto";
function scena(tipo) {
  const tel = (x, y, a, o = 1) => `<g transform="translate(${x} ${y}) rotate(${a})" opacity="${o}"><path d="M-9 8L-52 118H52L9 8Z" fill="#8fd3cd" opacity=".45"/><rect x="-46" y="-8" width="92" height="16" rx="7" fill="#0b1f24"/><rect x="-9" y="6" width="18" height="6" rx="2" fill="#005c69"/></g>`;
  const fr = (d) => `<path d="${d}" fill="none" stroke="#d93a0b" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`, tavolo = `<path d="M20 206H380" stroke="#0b1f24" stroke-width="8" stroke-linecap="round"/><rect x="140" y="192" width="120" height="9" fill="#fff" stroke="#0b1f24" stroke-width="3"/><path d="M152 196.500h12m12 0h12m12 0h12m12 0h12" stroke="#0b1f24" stroke-width="5"/>`;
  const S = {
    foglio: `<path d="M150 118 254 118 330 178 74 178Z" fill="#fff" stroke="#0b1f24" stroke-width="6" stroke-linejoin="round"/><g fill="#0b1f24"><path d="M150 118h26l-10 15h-34zM202 118h26l10 15h-36zM166 133h36v19h-46zM238 133h34l22 19h-46zM132 152h24l-14 26H98zM202 152h46l14 26h-60z"/></g><path d="M74 178v16h256v-16" fill="#8fd3cd" stroke="#0b1f24" stroke-width="6" stroke-linejoin="round"/>`,
    dritto: tel(200, 66, 0) + fr("M130 28H60m18-16L60 28l18 16M270 28h70m-18-16 18 16-18 16"),
    destra: tel(200, 66, 0, 0.18) + tel(296, 92, 38) + fr("M218 24q60-6 92 22m-4-24 4 24-24 2"),
    sinistra: tel(200, 66, 0, 0.18) + tel(104, 92, -38) + fr("M182 24q-60-6-92 22m4-24-4 24 24 2"),
    vicino: tel(200, 66, 0, 0.18) + tel(296, 92, 38) + fr("M218 24q60-6 92 22m-4-24 4 24-24 2") + `<g fill="#005c69"><circle cx="374" cy="60" r="17"/><path d="M350 200v-84q0-30 24-30t24 30v84z"/></g>`,
  };
  return `<svg class="scena" viewBox="${tipo === "foglio" ? "0 100 404 116" : "0 0 404 216"}" aria-hidden="true">${S[tipo]}${tipo === "foglio" ? `<path d="M20 206H380" stroke="#0b1f24" stroke-width="8" stroke-linecap="round"/>` : tavolo}</svg>`;
}
let spiegati = new Set();
/** Dal vivo: prima di cambiare tipo di foto si ferma tutto e si mostra dove mettere il telefono. */
function spiega(i, forza) {
  const k = passoDi(i); if (spiegati.has(k) && !forza) return false; spiegati.add(k); const q = PASSI[k];
  $("tPasso").textContent = tr(q.titolo); $("pPasso").textContent = tr(q.testo); $("dPasso").innerHTML = scena(q.scena) + (k === "dritto" ? "" : disegnoVista({ i }, null)); $("passo").hidden = false; viva.da = 0; return true;
}
$("bPasso").onclick = () => { $("passo").hidden = true; viva.prev = null; };
$("bAiuto").onclick = () => { const g = calibra() && sv.goal(ultime); if (g) spiega(g.i, true); };
const GUIDA = [
  { t: "Prepara il foglio", d: () => scena("foglio"), p: ["Stampa il foglio con la scacchiera e incollalo su qualcosa di piano e rigido: vetro, forex o alluminio.", "Meglio A3: il telefono sta a 35-55 cm. Con A4 sta a 25-35 cm, e alcuni telefoni così vicino non mettono a fuoco.", "Appoggialo su un tavolo. Non importa da che parte è girato: gli angoli del foglio sono tutti uguali."] },
  { t: "Metti il telefono sopra il foglio", d: () => scena("dritto"), p: ["Tieni il telefono in orizzontale e piatto sopra il foglio, come un coperchio.", "Per spostare il foglio sullo schermo muovi tutto il telefono, senza inclinarlo."] },
  { t: "Riempi la sagoma", d: () => legenda(), p: ["La sagoma tratteggiata è il posto dove deve stare il foglio.", "La freccia arancione dice da che parte portarlo.", "Quando la sagoma diventa verde resta fermo: la foto parte da sola."] },
  { t: "Foto da 1 a 9: tutto lo schermo", d: () => `<div class="nove">${C.VISTE.slice(0, 9).map((_, i) => `<figure>${disegnoVista({ i }, null)}<figcaption>${i + 1}</figcaption></figure>`).join("")}</div>`, p: ["Prima al centro, poi in giro in senso orario. Ogni volta il foglio va in un punto diverso dello schermo, sempre dritto."] },
  { t: "Foto 10, 11 e 12: di lato", d: () => `<div class="tre">${[9, 10, 11].map((i) => `<figure>${scena(PASSI[passoDi(i)].scena)}${disegnoVista({ i }, null)}<figcaption>${tr(PASSI[passoDi(i)].titolo)}</figcaption></figure>`).join("")}</div>`, p: ["A sinistra vedi dove va il telefono, a destra come deve apparire il foglio.", "Il foglio resta fermo sul tavolo e al centro dello schermo: si muove solo il telefono."] },
];
/** Schermo d'esempio: sagoma, foglio fuori posto, freccia. */
function legenda() {
  const s = C.sagoma(1, true, 4 / 3), P = (q, dx = 0, dy = 0) => q.map(([x, y]) => `${(x * 400 + dx).toFixed(0)},${(y * 300 + dy).toFixed(0)}`).join(" "), m = s.mid;
  return `<svg viewBox="-6 -6 412 312" aria-hidden="true"><rect width="400" height="300" rx="14" fill="#5d7478" stroke="#0b1f24" stroke-width="6"/><polygon points="${P(s.quad, 130, 88)}" fill="#fff" stroke="#ff6a3d" stroke-width="6"/><polygon points="${P(s.quad)}" fill="#fff" fill-opacity=".25" stroke="#fff" stroke-width="7" stroke-dasharray="20 12"/><path d="M${m[0] * 400 + 130} ${m[1] * 300 + 88}L${m[0] * 400 + 26} ${m[1] * 300 + 18}" stroke="#ff6a3d" stroke-width="14"/><path d="M${m[0] * 400} ${m[1] * 300}l42 4-24 34z" fill="#ff6a3d"/></svg>`;
}
let pagina = 0;
function guida(k = 0) {
  pagina = k; const g = GUIDA[k]; show("guida"); $("nGuida").textContent = tr("Guida, {0} di {1}", k + 1, GUIDA.length); $("tGuida").textContent = tr(g.t); $("dGuida").innerHTML = g.d();
  $("pGuida").replaceChildren(...g.p.map((x) => { const l = document.createElement("li"); l.textContent = tr(x); return l; })); $("bGuidaAvanti").textContent = k < GUIDA.length - 1 ? tr("Avanti") : tr("Ho capito, si comincia"); $("bGuidaIndietro").disabled = !k; $("bGuidaSalta").hidden = k === GUIDA.length - 1;
}
$("bGuidaAvanti").onclick = () => (pagina < GUIDA.length - 1 ? guida(pagina + 1) : show("prepara")); $("bGuidaIndietro").onclick = () => guida(Math.max(0, pagina - 1)); $("bGuidaSalta").onclick = () => show("prepara"); $("bGuida").onclick = () => guida();

// ------------------------------------------------------------------ guida per il cliente e fogli da stampare
const DIS = (d) => `<svg viewBox="0 0 320 170" aria-hidden="true">${d}</svg>`;
const foglio = (x, y, l, k = 1, r = 0) => `<g transform="translate(${x} ${y}) rotate(${r}) scale(${k})"><path d="M-21-30H21V30H-21Z" fill="#fff" stroke="#0b1f24" stroke-width="2.5"/><path d="M-15-12h11v11h-11zM4-12h11v11H4zM-15 4h11v11h-11zM4 4h11v11H4z" fill="#0b1f24"/><text y="-16" text-anchor="middle" font-size="12" font-weight="800" fill="#0b1f24">${l}</text></g>`;
const telefono = (x, y, r = 0, k = 1) => `<g transform="translate(${x} ${y}) rotate(${r}) scale(${k})"><rect x="-32" y="-17" width="64" height="34" rx="6" fill="#005c69" stroke="#0b1f24" stroke-width="2.5"/><rect x="-25" y="-12" width="50" height="24" rx="2" fill="#e3f0f1"/></g>`;
const coperta = `<path d="M10 30Q10 16 26 15Q200 4 310 85Q200 166 26 155Q10 154 10 140Z" fill="#e3f0f1" stroke="#005c69" stroke-width="5"/>`, rosso = (d, w = 5) => `<path d="${d}" fill="none" stroke="#d93a0b" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const si = (x, y) => `<circle cx="${x}" cy="${y}" r="15" fill="#1d7a46"/><path d="M${x - 7} ${y}l5 6 9-11" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`, mai = (x, y) => `<circle cx="${x}" cy="${y}" r="15" fill="#b42e07"/><path d="M${x - 6} ${y - 6}l12 12M${x + 6} ${y - 6}l-12 12" stroke="#fff" stroke-width="4" stroke-linecap="round"/>`;
/** I capitoli. I testi stanno dentro tr() perche' si traducano come gli altri; i nomi tra virgolette sono quelli dei pulsanti. */
const MANUALE = [
  { t: () => tr("Che cosa ti serve"), d: telefono(65, 85, 0, 1.4) + foglio(160, 85, "A", 1.5) + `<circle cx="258" cy="85" r="36" fill="#ffd84a" stroke="#0b1f24" stroke-width="3"/><circle cx="258" cy="85" r="13" fill="#fff" stroke="#0b1f24" stroke-width="3"/><path d="M258 121H312V108H286" fill="#ffd84a" stroke="#0b1f24" stroke-width="3"/>`,
    p: () => [tr("Il telefono carico, con spazio libero in memoria e l'obiettivo pulito."), tr("I fogli con i codici, stampati su carta A4 opaca."), tr("Nastro adesivo che non lascia segni, e un metro."), tr("La barca libera da cime, cuscini e borse. Meglio se tutta all'ombra.")] },
  { t: () => tr("Stampa i fogli"), pdf: true, d: foglio(80, 78, "A", 1.7) + `<text x="80" y="160" text-anchor="middle" font-size="20" font-weight="800" fill="#1d7a46">100%</text>` + si(128, 34) + `<path d="M187 27H273V129H187Z" fill="none" stroke="#9aa9ad" stroke-width="2.5" stroke-dasharray="6 5"/>` + foglio(230, 78, "A", 1.25) + mai(284, 34),
    p: () => [tr("Apri i PDF qui sotto, oppure manda i link al computer."), tr("Stampa al 100%, cioè «Dimensioni effettive». Mai «Adatta alla pagina»."), tr("La prima pagina contiene solo istruzioni. Ogni lettera va stampata una volta sola: due fogli uguali confondono il rilievo.")] },
  { t: () => tr("Controlla la stampa"), d: `<path d="M20 130H300L270 162H50Z" fill="#c9a27a" stroke="#0b1f24" stroke-width="2.5"/><path d="M130 136H190L196 154H124Z" fill="#fff" stroke="#0b1f24" stroke-width="2.5"/>` + telefono(160, 42) + telefono(75, 58, -22, 0.8) + telefono(245, 58, 22, 0.8) + rosso("M160 66V126M90 78L138 128M230 78L182 128", 3),
    p: () => [tr("Nella prima schermata premi «{0}».", tr("Controlla la stampa")), tr("Appoggia un foglio su un piano non bianco e fai tre foto dall'alto: l'app vede se la stampante ha cambiato le misure."), tr("Si fa una volta per ogni stampa, prima di attaccare i fogli.")] },
  { t: () => tr("Attacca i fogli"), d: coperta + foglio(52, 50, "A", 0.75, 8) + foglio(58, 122, "B", 0.75, -10) + foglio(140, 84, "C", 0.75, 90) + foglio(196, 56, "D", 0.65, 20) + foglio(196, 114, "E", 0.65, -20) + foglio(256, 85, "F", 0.6, 90),
    p: () => [tr("Ben piatti, col nastro su tutti e quattro gli angoli: se un foglio si solleva, la misura è sbagliata."), tr("Coprono tutta la zona, fino ai bordi, abbastanza vicini da vederne almeno due in ogni foto."), tr("Dove un foglio non ci sta metti tre target piccoli, non in fila."), tr("Da qui in poi non si toccano più, fino alla nostra conferma.")] },
  { t: () => tr("Gradini e panche"), d: `<path d="M20 160V125H110V90H200V55H300V160Z" fill="#e3f0f1" stroke="#0b1f24" stroke-width="3" stroke-linejoin="round"/>` + rosso("M24 125H106M114 90H196M204 55H296", 7) + [[65, 112, 1], [155, 77, 2], [250, 42, 3]].map(([x, y, n]) => `<text x="${x}" y="${y}" text-anchor="middle" font-size="24" font-weight="800" fill="#b42e07">${n}</text>`).join(""),
    p: () => [tr("Ogni superficie da rivestire vuole il suo foglio, anche il gradino più piccolo."), tr("Prima delle foto dici quante sono. Dopo le foto dici quale foglio sta su ognuna."), tr("I gradini si contano dal basso: il numero 1 è il più basso.")] },
  { t: () => tr("Fai le foto"), d: foglio(130, 100, "A", 0.9, 90) + foglio(192, 100, "B", 0.9, 90) + telefono(160, 26, 0, 0.8) + telefono(42, 92, -62, 0.8) + telefono(278, 92, 62, 0.8) + telefono(160, 154, 0, 0.8) + rosso("M118 30Q62 38 50 60M202 30Q258 38 270 60M50 124Q64 146 118 152M270 124Q256 146 202 152", 3),
    p: () => [tr("Tieni il telefono in orizzontale e segui le indicazioni: quando sei fermo la foto parte da sola."), tr("Riprendi ogni foglio da quattro lati, col telefono inclinato. Guardando sempre dritto dall'alto, le altezze vengono sbagliate."), tr("Non fermarti alle prime foto: continua finché l'app non chiede più niente."), tr("Fermati prima di guardare lo schermo, e non camminare all'indietro.")] },
  { t: () => tr("Luce e flash"), d: telefono(90, 85, 0, 1.6) + `<circle cx="172" cy="85" r="9" fill="#ffd84a" stroke="#0b1f24" stroke-width="2.5"/><path d="M186 78L300 30V140L186 92Z" fill="#ffd84a" fill-opacity=".45"/>` + foglio(262, 85, "A", 1.1),
    p: () => [tr("Al chiuso o con poca luce accendi il flash, col pulsante dentro la fotocamera."), tr("Se i fogli o la coperta fanno riflesso, spegnilo."), tr("Se il pulsante non c'è, su questo telefono non si può usare: le foto vanno bene lo stesso.")] },
  { t: () => tr("Se qualcosa va storto"), d: `<path d="M20 20H300V150H20Z" fill="#e3f0f1" stroke="#005c69" stroke-width="4"/><path d="M75 55H117V115H75Z" fill="none" stroke="#9aa9ad" stroke-width="2.5" stroke-dasharray="6 5"/>` + foglio(195, 88, "C", 1, 24) + rosso("M124 85H158M148 75L159 85L148 95", 4),
    p: () => [tr("Un foglio si è spostato: lascialo dov'è e premi «{0}».", tr("Ho urtato un foglio")), tr("Non puoi raggiungere un punto: premi «{0}».", tr("Qui non posso")), tr("Devi smettere: chiudi pure. Le foto restano, e il lavoro si riprende dalla prima schermata.")] },
  { t: () => tr("Manda le foto"), d: telefono(80, 85, 0, 1.6) + rosso("M150 85H205M192 72L206 85L192 98", 6) + `<path d="M228 40H278L300 62V130H228Z" fill="#fff" stroke="#0b1f24" stroke-width="3" stroke-linejoin="round"/><path d="M278 40V62H300" fill="none" stroke="#0b1f24" stroke-width="3"/><text x="264" y="103" text-anchor="middle" font-size="22" font-weight="800" fill="#005c69">ZIP</text>`,
    p: () => [tr("Alla fine premi «{0}» e aspetta che l'invio finisca.", tr("Manda le foto")), tr("Con WhatsApp manda il file come documento, non come foto."), tr("Lascia i fogli attaccati finché non ti confermiamo che va tutto bene.")] },
];
let capitolo = 0, origine = "inizio", primaPdf = "inizio";
const adesso = () => SCHERMI.find((x) => !$(x).hidden) || "inizio", torna = () => (origine === "inizio" ? casa() : show(origine));
function indice() {
  $("lIndice").replaceChildren(...MANUALE.map((c, i) => { const l = document.createElement("li"), b = document.createElement("button"), n = document.createElement("b"); b.type = "button"; n.textContent = i + 1; b.append(n, c.t()); b.onclick = () => manuale(i); l.append(b); return l; })); show("indice");
}
function manuale(i) {
  capitolo = i; const c = MANUALE[i], fine = i === MANUALE.length - 1; $("nManuale").textContent = tr("Guida, {0} di {1}", i + 1, MANUALE.length); $("tManuale").textContent = c.t(); $("dManuale").innerHTML = DIS(c.d);
  $("pManuale").replaceChildren(...c.p().map((x) => { const l = document.createElement("li"); l.textContent = x; return l; })); $("bManualePdf").hidden = !c.pdf; $("bManualeAvanti").textContent = fine ? tr("Fine") : tr("Avanti"); $("bManualeIndietro").disabled = !i; show("manuale");
}
$("bManuale").onclick = () => { origine = "inizio"; indice(); }; $("bComeFoto").onclick = () => { origine = "prepara"; manuale(5); }; $("bIndiceChiudi").onclick = () => torna(); $("bManualeIndice").onclick = () => indice();
$("bManualeAvanti").onclick = () => (capitolo < MANUALE.length - 1 ? manuale(capitolo + 1) : torna()); $("bManualeIndietro").onclick = () => manuale(Math.max(0, capitolo - 1));
/** PDF nel deposito pubblico, cartella pdf (li copia android/pubblica.py). Stessi nomi di programma/target_stampa. */
const PDF = [
  ["1-FogliSet_A-R_ArUco.pdf", () => tr("Fogli A-R"), () => tr("18 fogli A4, uno per lettera. Servono sempre.")],
  ["3-TargetPiccoli_ArUco.pdf", () => tr("Target piccoli"), () => tr("Da ritagliare. Per gradini stretti e angoli: almeno tre per superficie.")],
  ["2-TargetSingoli_ArUco.pdf", () => tr("Target singoli"), () => tr("Più grandi, da 6 a 15 cm. Dove il foglio A4 non ci sta ma c'è un po' di spazio.")],
  ["4-Calibrazione_ChArUco_A3.pdf", () => tr("Calibrazione, A3"), () => tr("Solo se ti abbiamo chiesto di calibrare il telefono.")],
  ["4-Calibrazione_ChArUco_A4.pdf", () => tr("Calibrazione, A4"), () => tr("Come sopra, se non puoi stampare in A3.")],
];
const SITO = "https://raw.githubusercontent.com/cirieh/foto-barca/main/";
const dovePdf = (f) => (ponte || !/^https:/.test(location.protocol) ? SITO : new URL(".", location.href).href) + `pdf/${f}`;
function mostraPdf() {
  primaPdf = adesso(); $("ePdf").textContent = tr("Per aprirli serve Internet.");
  $("lPdf").replaceChildren(...PDF.map(([f, t, d]) => { const l = document.createElement("li"), b = document.createElement("b"), s = document.createElement("span"), a = document.createElement("a"); b.textContent = t(); s.textContent = d(); a.textContent = tr("Apri"); a.setAttribute("aria-label", `${tr("Apri")} ${t()}`); a.href = dovePdf(f); a.target = "_blank"; a.rel = "noopener"; a.onclick = (e) => { if (!ponte) return; e.preventDefault(); $("ePdf").textContent = ponte.apriPdf(f) ? tr("Il PDF si apre nel browser, o finisce tra i file scaricati.") : tr("Non riesco ad aprirlo: manda i link al computer."); }; l.append(b, s, a); return l; })); show("pdf");
}
const chiudiPdf = () => (primaPdf === "inizio" ? casa() : show(primaPdf));
for (const b of ["bPdf", "bPdfSup", "bManualePdf"]) $(b).onclick = mostraPdf; $("bPdfChiudi").onclick = () => chiudiPdf();
$("bPdfManda").onclick = async () => {
  const testo = [tr("Fogli da stampare al 100%, senza «Adatta alla pagina»:"), ...PDF.map(([f, t]) => `${t()}: ${dovePdf(f)}`)].join("\n");
  if (ponte) return ponte.mandaLink(testo, tr("Manda i link al computer"));
  try { if (navigator.share) return await navigator.share({ text: testo }); await navigator.clipboard.writeText(testo); $("ePdf").textContent = tr("Link copiati: incollali in un messaggio o in una email."); } catch (e) { if (e.name !== "AbortError") $("ePdf").textContent = tr("Non riesco a mandarli: apri i PDF da qui."); }
};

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
    m.src = indirizzo(f.mini || f.blob); m.alt = ""; t.textContent = tr("Foto {0}", f.n); s.textContent = `${tr("Nitidezza {0}", tr(g))}${Object.keys(f.views).some((l) => l !== "#") ? `, ${Object.keys(f.views).sort(C.byName).map(C.label).join("\u00a0")}` : ""}`; if (g === "al limite" || g === "scarsa" || f.dubbio) s.className = "attento";
    if (f.flash) t.textContent += ` + ${tr("flash")}`; b.type = "button"; b.append(m, t, s); b.onclick = () => scheda(i); return b;
  }));
  const P = coppie(elenco), c = C.confrontaFlash(P); $("confronto").hidden = !c; if (!c) return; tabellaFlash($("cFlash"), c);
  $("pFlash").textContent = `${P.length < 5 ? tr("{0} coppie di foto: per giudicare ne servono almeno 5.", P.length) : tr("{0} coppie di foto.", P.length)} ${{ con: tr("Col flash i fogli si leggono meglio."), senza: tr("Senza flash i fogli si leggono meglio."), pari: tr("Quasi nessuna differenza.") }[c.esito]}`;
}
function righe(f) {
  const x = f.x || {}, s = f.scatto || {}, g = C.sharpness(f.nitidezza, f.w), R = []; let titolo = "";
  const capo = (t) => { titolo = t; }, di = (k, v) => { if (v == null || v === "") return; if (titolo) { R.push([titolo]); titolo = ""; } R.push([k, v]); };
  // obiettivo: prima cio' che si misura dai fogli, poi cio' che dichiara il telefono
  const r = f.focale || (f.marker && !calibra() ? ((q) => (q && q.sigma < 0.3 ? { mm: C.eq(q.f), piu_meno: C.eq(q.f) * q.sigma } : null))(C.focal([f.marker])) : null), tipo = r ? C.lensType({ f: r.mm / 36, sigma: r.piu_meno / r.mm }) : "", dich = x.f35 ? C.tipoLente("", x.f35) : "", F = fotocamere().find((c) => x.focal && c.lato === "dietro" && Math.abs(c.focale / x.focal - 1) < 0.02);
  capo(tr("Obiettivo"));
  di(tr("Giudizio"), f.dubbio ? tr(OBIETTIVO[f.dubbio][0]) : (tipo === "principale" || dich === "principale") ? tr("Quello giusto: principale (1x)") : tipo === "grandangolo" || dich === "grandangolo" ? tr("Obiettivo sbagliato") : tr("Uguale alle altre foto"));
  di(tr("Misurato dai fogli"), r ? tr("{0} mm, più o meno {1}", num(r.mm), num(Math.max(1, r.piu_meno))) : tr("non si può: serve un foglio visto di sbieco")); di(tr("Dichiarato dal telefono"), x.f35 ? tr("equivalente {0} mm", x.f35) : F ? tr("equivalente {0} mm", num(F.eq)) : "");
  di(tr("Focale vera"), x.focal ? `${num(x.focal, 1)} mm` : ""); di(tr("Apertura"), x.apertura ? `f/${num(x.apertura, 1)}` : ""); di(tr("Zoom"), x.zoom || s.zoom ? `${num(x.zoom || s.zoom, 1)}x` : ""); di(tr("Nome"), x.lens || f.camera); di(tr("Sensore"), F ? `${num(F.sensore_mm[0], 1)} × ${num(F.sensore_mm[1], 1)} mm` : "");
  capo(tr("Scatto"));
  di(tr("Nitidezza"), `${tr(g)}: ${tr("bordi di {0} pixel, limite {1}", num(f.nitidezza, 1), num(C.sharpLimit(f.w), 1))}`);
  const e = x.exposure || (s.exposureTime ? s.exposureTime / 10000 : 0); di(tr("Tempo di posa"), e ? `${tempo(e)}${e > 1 / 50 ? `. ${tr("Lungo: con più luce viene più nitida.")}` : ""}` : ""); di("ISO", x.iso || s.iso ? `${x.iso || s.iso}${(x.iso || s.iso) > 800 ? `. ${tr("Alto: c'è poca luce.")}` : ""}` : "");
  di(tr("Correzione dell'esposizione"), x.correzione ? `${x.correzione > 0 ? "+" : ""}${num(x.correzione, 1)} EV` : ""); di(tr("Distanza di fuoco"), x.distanza ? `${num(x.distanza, 2)} m` : s.focusDistance ? `${num(s.focusDistance, 2)} m` : ""); di(tr("Fuoco"), { continuous: tr("automatico continuo"), "single-shot": tr("automatico singolo"), manual: tr("manuale"), none: tr("fisso") }[s.focusMode]);
  const fl = scattato(f.lampo, f.exif, x); if (fl || f.lampo) di("Flash", fl === false ? tr("chiesto, ma non è scattato") : f.lampo === "torcia" ? tr("luce accesa") : tr("sì")); di(tr("Ora"), f.data.replace(/^(\d+):(\d+):/, "$1-$2-"));
  capo(tr("File"));
  di(tr("Risoluzione"), `${misura(f.w, f.h)} (${num(f.w * f.h / 1e6, 1)} MP)`); di(tr("Formato"), f.qualita ? tr("JPEG, qualità {0} su 100", f.qualita) : "JPEG"); di(tr("Peso"), `${num(f.blob.size / 1e6, 1)} MB`);
  di(tr("Telefono"), x.model || st.telefono || st.dichiarato); di(tr("Programma del telefono"), f.exif ? x.software : ""); di(tr("Scattata con"), { foto: tr("scatto dalla pagina"), fotogramma: tr("fotogramma del video"), "app fotocamera": tr("app Fotocamera") }[f.metodo]);
  return R;
}
function scheda(i) {
  const f = elenco[i]; libera(); show("scheda"); $("tScheda").textContent = tr("Foto {0}", f.n); $("iScheda").src = indirizzo(f.blob); const gf = f.flash; $("sFlash").hidden = $("nSenza").hidden = !gf; if (gf) { $("iFlash").src = indirizzo(gf.blob); $("nCon").textContent = gf.scattato === false ? tr("Seconda foto: il flash non è scattato") : tr("Col flash"); tabellaFlash($("cCoppia"), { senza: datiFlash(f), con: datiFlash(gf) }); } else $("iFlash").removeAttribute("src");
  const R = righe(f); $("lScheda").replaceChildren(...R.flatMap(([a, b]) => { if (b == null) { const c = document.createElement("dt"); c.className = "gruppo"; c.textContent = a; return [c]; } const t = document.createElement("dt"), d = document.createElement("dd"); t.textContent = a; d.textContent = b; return [t, d]; }));
  $("nScheda").hidden = !!(f.exif && f.x && (f.x.exposure || f.x.iso));
  const mm = scala(f), L = Object.keys(mm).sort(C.byName); $("fScheda").hidden = $("tFogli2").hidden = !L.length;
  $("cScheda").replaceChildren(...L.map((l) => { const v = f.views[l], r = document.createElement("tr"), b = (f.fogli_nitidezza || {})[l]; for (const q of [C.label(l), `${num(Math.hypot(...v.cam) / 1000, 1)} m`, C.isTarget(l) ? "–" : `${num(v.tilt)}°`, `${num(mm[l], 2)} mm`, b ? tr(C.sharpness(b, f.w)) : "–"]) { const d = document.createElement("td"); d.textContent = q; r.append(d); } return r; }));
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
  $("bAggiorna").disabled = false;
  if (stato === "elenco") {
    nuova = piuNuova(testo, ponte.codice()); $("bAggiorna").className = nuova ? "" : "testo"; $("bAggiorna").textContent = nuova ? tr("Aggiorna adesso") : tr("Controlla aggiornamenti");
    const n = nuova && nuova.novita && (nuova.novita[Lingue.codice] || nuova.novita.en || nuova.novita.it);
    avviso(nuova ? `${tr("C'è una versione nuova: {0}.", String(nuova.versione).slice(0, 12))}${n ? ` ${String(n).slice(0, 200)}` : ""}` : chiesto ? tr("Hai già l'ultima versione.") : "");
  } else if (stato === "niente rete") avviso(chiesto ? tr("Non riesco a controllare: serve la connessione a Internet.") : "");
  else avviso(stato === "browser" ? tr("Il browser scarica la versione nuova: quando ha finito, apri il file e conferma. Le foto già fatte restano.") : tr("Aggiornamento non riuscito: riprova più tardi."));
};
$("bAggiorna").onclick = () => {
  chiesto = true; $("bAggiorna").disabled = true;
  if (nuova) ponte.apriAggiornamento(nuova.file); else { avviso(tr("Cerco aggiornamenti…")); ponte.cercaAggiornamento(); }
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
/** Ogni barca e ogni calibrazione e' un lavoro a se', con le sue foto. Nessuno si cancella da solo. */
const nome = (s) => (s.scopo === "calibra" ? tr("Calibrazione {0}", s.dichiarato || s.telefono || tr("telefono")) : s.barca || tr("Barca senza nome"));
function carica(s, foto = []) {                           // riporta tutto a questo lavoro
  st = s; sv = crea(); sv.skips = st.salti || {}; rif = []; rifiuti = 0; ultima = sospetto = pronto = passato = null; ultime = {}; spiegati = new Set(); modo = "viva"; $("eFine").textContent = ""; errCamera("");
  for (const f of foto) { if (!calibra() && f.marker) f.views = vedi(f.marker.markers, f.marker.w, f.marker.h);          // le foto fatte prima della 0.10 non avevano i target
    sv.add(f.views, { n: f.n, px: f.px }); if (calibra() && st.viste === 12) sv.shots.at(-1).i = f.i; if (f.marker && !f.dubbio) rif = [...rif, f.marker].slice(-6); }
  for (const m of st.spostati || []) sv.moved(m.foglio, sv.shots.findIndex((q) => q.n === m.dopo));
  misuraLente(true); { const g = foto.filter((f) => f.focale && f.marker && !f.dubbio); if (!lente && g.length) { const r = C.focal(g.slice(-6).map((f) => f.marker)); if (r && r.sigma < 0.3) lente = { mm: C.eq(r.f), tipo: C.lensType(r) }; } } adatta();
}
async function inizia(scopo) {
  try { localStorage.removeItem("ristampa"); } catch { /* lo scriveva la 0.13 */ }
  carica({ ...nuovo(), ...(scopo ? { scopo } : { stampa: controllo(), ...daLink() }) }); if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  if (ponte) st.telefono = ponte.modello();
  else try { const h = await navigator.userAgentData.getHighEntropyValues(["model"]); st.telefono = h.model; } catch { /* iPhone e altri */ }
  st.telefono = st.telefono || (/iPhone|iPad/.exec(navigator.userAgent) || [""])[0]; modulo();
  if (calibra() && $("lTel").hidden) $("bFogli").click(); else show("fogli");
}
const ricordo = (k) => { try { return localStorage.getItem(k) || ""; } catch { return ""; } };      // l'email non si riscrive per ogni barca: resta solo su questo telefono
/** Dati della barca: nome, modello ed email servono sempre, l'anno se si sa. */
function datiBarca() {
  const v = (i) => $(i).value.trim(), no = (i, t) => { $("nFogli").textContent = t; $(i).focus(); return false; }, a = v("anno");
  if (!v("barca")) return no("barca", tr("Scrivi il nome della barca.")); if (!v("modello")) return no("modello", tr("Scrivi il modello della barca."));
  if (a && !(/^\d{4}$/.test(a) && +a >= 1900 && +a <= new Date().getFullYear() + 1)) return no("anno", tr("L'anno va scritto con quattro cifre, per esempio 2015."));
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v("email"))) return no("email", v("email") ? tr("L'email non sembra giusta: ricontrollala.") : tr("Scrivi la tua email."));
  st.modello = v("modello"); st.anno = a; st.email = v("email"); try { localStorage.setItem("email", st.email); } catch { /* si riscrive */ } return true;
}
/** Schermata con fogli, nome e telefono del lavoro aperto. */
function mano() {
  const c = calibra(), a = !!st.auto; $("lettere").hidden = $("pFogli").hidden = c || a; $("pAuto").hidden = c || !a; $("bMano").hidden = c || st.auto == null; $("bMano").textContent = a ? tr("Scegli i fogli a mano") : tr("Riconosci i fogli da solo");
  if (!c) $("nFogli").textContent = st.fogli.length ? tr("{0} fogli: {1}", st.fogli.length, st.fogli.join(", ")) : a ? "" : tr("Nessun foglio scelto");
}
$("bMano").onclick = () => { st.auto = !st.auto; if (st.auto && !sv.shots.length) st.fogli = []; lettere(); mano(); };
function modulo() {
  $("barca").value = st.barca; $("modello").value = st.modello || ""; $("anno").value = st.anno || ""; $("email").value = st.email || ricordo("email"); const ignoto = !st.telefono || /^iP/.test(st.telefono); $("lTel").hidden = !ignoto; $("telefono").value = st.dichiarato || ""; lettere();
  $("tFogli").textContent = calibra() ? tr("Che telefono è?") : tr("Che barca è?"); $("lBarca").hidden = calibra(); mano(); if (calibra()) $("nFogli").textContent = st.telefono && !ignoto ? tr("Telefono riconosciuto: {0}", st.telefono) : "";
}
async function riprendi(s) {
  carica(s, await db.all(s.id)); modulo();
  if (st.tappa === "fine") fine(); else if (st.tappa === "misure") misure(); else if (st.tappa === "conferma") conferma(); else if (st.tappa === "superfici") assegna(); else show("prepara");
}
/** Prima schermata, con i lavori salvati dal piu' recente. */
async function casa() {
  libera(); const L = []; for (const s of (await db.lavori()).sort((a, b) => (a.modificato < b.modificato ? 1 : -1))) if (s.n) L.push(s); else await db.togli(s.id);
  carica({ ...nuovo(), ...daLink() });
  const righe = await Promise.all(L.map(async (s) => {
    const li = document.createElement("li"), b = document.createElement("button"), x = document.createElement("button"), m = document.createElement("img"), t = document.createElement("b"), d = document.createElement("span"), q = document.createElement("span"), f = await db.prima(s.id);
    if (f) m.src = indirizzo(f.mini || f.blob); m.alt = ""; t.textContent = nome(s); d.textContent = `${s.n === 1 ? tr("1 foto") : tr("{0} foto", s.n)}, ${new Date(s.modificato).toLocaleString(Lingue.codice, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`;
    q.textContent = s.mandato ? tr("File già preparato") : s.tappa === "fine" ? tr("Finito, da mandare") : tr("Da finire: tocca per riprendere"); q.className = s.mandato ? "" : "attento";
    b.type = x.type = "button"; b.className = "apri"; b.append(m, t, d, q); b.onclick = () => riprendi(s); x.className = "testo"; x.textContent = tr("Cancella"); x.setAttribute("aria-label", `${tr("Cancella")} ${nome(s)}`); x.onclick = () => cancella(s);
    li.append(b, x); return li;
  }));
  $("lLavori").replaceChildren(...righe); $("lavori").hidden = !L.length; document.querySelector("#inizio .disegno").toggleAttribute("hidden", !!L.length);
  const e = L.length && navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate().catch(() => null) : null;
  $("nLavori").textContent = [e && e.usage > 1e6 ? tr("Occupano circa {0} MB.", Math.round(e.usage / 1e6)) : "", L.length && !ponte && /iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone ? tr("Su iPhone, Safari può cancellarle se non apri questa pagina per 7 giorni: mandale prima.") : ""].filter(Boolean).join(" ");
  $("saluto").textContent = calibra() ? tr("Calibra il telefono") : st.barca ? tr("Fotografa {0}", st.barca) : tr("Fotografa la barca");
  $("pInizio").textContent = calibra() ? tr("Una volta sola per telefono. Serve il foglio con la scacchiera, stampato e incollato su un supporto piatto e rigido. Si fanno 12 foto.") : tr("Il telefono ti dice dove metterti e scatta da solo quando sei fermo. Alla fine controlla che non manchi niente.");
  $("bInizia").textContent = !L.length || calibra() ? tr("Comincia") : tr("Nuova barca"); $("bScopo").hidden = !ponte || calibra(); $("controllo").hidden = calibra() || !!st.stampa; $("nControllo").textContent = esitoControllo(controllo()); $("bControllo").textContent = controllo() ? tr("Ho stampato altri fogli: controlla") : tr("Controlla la stampa"); show("inizio");
}
async function cancella(s) {
  if (!confirm(tr("Cancellare «{0}» da questo telefono? Foto che si perdono: {1}. Fallo solo dopo la nostra conferma.", nome(s), s.n))) return;
  await db.togli(s.id); casa();
}
$("bInizia").onclick = () => inizia(); $("bScopo").onclick = () => inizia("calibra"); document.querySelectorAll(".dopo").forEach((b) => { b.onclick = casa; });
$("bFogli").onclick = async () => {
  if (calibra() && !$("lTel").hidden && !$("telefono").value.trim()) { $("nFogli").textContent = tr("Scrivi il modello: la calibrazione vale solo per questo telefono."); $("telefono").focus(); return; }
  if (!calibra() && !st.auto && st.fogli.length < 2) { $("nFogli").textContent = tr("Servono almeno due fogli."); return; }
  if (!calibra() && !datiBarca()) return;
  st.barca = $("barca").value.trim(); st.dichiarato = $("telefono").value.trim(); const old = sv; sv = crea(); if (old && !!old.calib === calibra()) { sv.shots = old.shots; sv.skips = old.skips; sv.since = old.since; } if (st.tappa === "fogli") st.tappa = "foto"; await db.save(); if (calibra() && !st.n && !st.guida) { st.guida = true; guida(); } else if (!calibra() && (st.superfici || !st.n)) elencoSuperfici(); else show("prepara");
};
// ------------------------------------------------------------------ superfici a piu' altezze
/** Il rilievo trova da solo le altezze, ma solo dove c'e' un foglio o un target: una panca dimenticata non la puo' sapere.
 *  Percio' il cliente dice prima che cosa va rivestito, e dopo le foto che cosa c'e' su ogni superficie. */
const presenti = () => [...sv.sheets, ...sv.targets], quante = (t) => (st.superfici || []).filter((s) => s.tipo === t).length;
const nomeSup = (s, t = tr) => { const L = st.superfici.filter((x) => x.tipo === s.tipo); return t(SUPERFICI[s.tipo][1]) + (L.length > 1 ? ` ${L.indexOf(s) + 1}` : ""); };
/** Superfici con nome e pezzi ancora presenti. Con una sola, tutto sta li'. */
const superfici = (t = tr) => (st.superfici || []).map((s, i, L) => ({ tipo: s.tipo, nome: s.nome || nomeSup(s, t), pezzi: L.length === 1 ? presenti() : s.pezzi.filter((l) => presenti().includes(l)) }));
const daAssegnare = () => !calibra() && !!st.superfici && st.superfici.length > 1 && !st.assegnate;
let dopoElenco = false, daAssegna = false, iSup = 0, avvisato = "";
function disegnoSup(t) {
  const su = (d) => `<path d="${d}" stroke="#d93a0b" stroke-width="8" stroke-linecap="round" fill="none"/>`, base = (d) => `<path d="${d}" fill="#e3f0f1" stroke="#0b1f24" stroke-width="3" stroke-linejoin="round"/>`;
  return `<svg viewBox="0 0 108 72" aria-hidden="true">${{
    pavimento: base("M8 40H100V60H8Z") + su("M12 40H96"), gradino: base("M8 64V52H36V36H64V20H100V64Z") + su("M12 52H32M40 36H60M68 20H96"), panca: base("M8 64V60H48V32H96V8H102V64Z") + su("M52 32H92"),
    rialzo: base("M8 60V52H44V26Q86 22 102 40L88 60Z") + su("M48 26Q78 22 94 33"), plancetta: base("M36 12H100V60H44Z") + base("M6 48H40V58H6Z") + su("M10 47H34"), altro: base("M22 14H86V60H22Z") + `<path d="M54 26V48M43 37H65" stroke="#d93a0b" stroke-width="8" stroke-linecap="round"/>`,
  }[t]}</svg>`;
}
function elencoSuperfici(dopo = false) {
  dopoElenco = dopo; if (!st.superfici) st.superfici = [{ tipo: "pavimento", nome: "", pezzi: [] }];
  $("lSuperfici").innerHTML = Object.keys(SUPERFICI).map((t) => `<li data-t="${t}">${disegnoSup(t)}<b>${tr(SUPERFICI[t][0])}${t === "gradino" ? `<small>${tr("Il numero 1 è il più basso")}</small>` : ""}</b><div><button type="button" data-d="-1" aria-label="${tr("Togli: {0}", tr(SUPERFICI[t][0]))}">−</button><output></output><button type="button" data-d="1" aria-label="${tr("Aggiungi: {0}", tr(SUPERFICI[t][0]))}">+</button></div></li>`).join("");
  contaSuperfici(); show("superfici");
}
function contaSuperfici() {
  const n = st.superfici.length;
  for (const li of $("lSuperfici").children) { const q = quante(li.dataset.t); li.querySelector("output").textContent = q; li.querySelector("[data-d='-1']").disabled = !q; li.querySelector("[data-d='1']").disabled = n >= MAX_SUPERFICI; }
  $("nSuperfici").textContent = !n ? tr("Indica almeno una superficie.") : n === 1 ? tr("Una superficie sola.") : n > C.LETTERS.length ? tr("{0} superfici: i fogli sono {1}, sulle altre metti tre target.", n, C.LETTERS.length) : tr("{0} superfici: servono almeno {0} fogli.", n); $("bSuperfici").disabled = !n;
}
$("lSuperfici").onclick = (e) => {
  const b = e.target.closest("button"); if (!b) return; const t = b.closest("li").dataset.t, L = st.superfici;
  if (b.dataset.d === "1") L.push({ tipo: t, nome: "", pezzi: [] }); else L.splice(L.map((s) => s.tipo).lastIndexOf(t), 1);
  const o = Object.keys(SUPERFICI); L.sort((a, z) => o.indexOf(a.tipo) - o.indexOf(z.tipo)); st.assegnate = false; contaSuperfici();
};
$("bSuperfici").onclick = async () => { if (!dopoElenco) st.attesi = sv.attesi = st.superfici.length > 1 ? st.superfici.length : 0; pronto = null; await db.save(); if (dopoElenco) assegna(daAssegna); else show("prepara"); };
/** Una domanda per superficie, da quella che manca. fine: ci si arriva da "Ho finito", quindi dopo si va al controllo finale. */
function assegna(fine = false) {
  daAssegna = fine; if (!daAssegnare()) return assegnate();
  const S = superfici(), i = S.findIndex((s) => !s.pezzi.length); if (i < 0) controllaSup(); else chiediSup(i);
}
function chiediSup(i) {
  iSup = i; avvisato = ""; const s = st.superfici[i], n = quante(s.tipo); $("nAssegna").textContent = tr("Superficie {0} di {1}", i + 1, st.superfici.length); titoloSup();
  const g = s.tipo === "gradino" && n > 1; $("dAssegna").hidden = !g; if (g) $("dAssegna").innerHTML = disegnoGradino(st.superfici.filter((x) => x.tipo === "gradino").indexOf(s), n);
  $("pAssegna").textContent = tr("Tocca i fogli e i target che stanno qui sopra.") + (s.tipo === "gradino" && n > 1 ? ` ${tr("Conta i gradini dal basso: il primo è il più basso.")}` : "");
  $("iAssegna").value = s.nome; $("iAssegna").placeholder = nomeSup(s); $("eAssegna").textContent = ""; pezziSup(); show("assegna");
}
/** "Gradino 1: il piu' basso". Contarli dall'alto viene spontaneo (Marco l'ha fatto due volte), percio' si dice, si disegna e alla fine si controlla. */
function titoloSup() {
  const s = st.superfici[iSup], G = st.superfici.filter((x) => x.tipo === "gradino"), k = G.indexOf(s), n = superfici()[iSup].nome;
  $("tAssegna").textContent = G.length < 2 || k < 0 ? n : k === 0 ? tr("{0}: il più basso", n) : k === G.length - 1 ? tr("{0}: il più alto", n) : n;
}
/** Scala vista di lato, col gradino da indicare in rosso e i numeri dal basso. */
function disegnoGradino(k, n) {
  const w = Math.min(64, 300 / n), h = Math.min(26, 110 / n), W = w * n + 8, H = h * n + 34, x = (i) => 4 + i * w, y = (i) => H - 6 - (i + 1) * h, f = Math.min(17, w * 0.55);
  let d = `M4 ${H - 6}`; for (let i = 0; i < n; i++) d += `V${y(i)}H${x(i + 1)}`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${tr("Gradino {0} contando dal basso", k + 1)}" style="max-width:${W}px"><path d="${d}V${H - 6}Z" fill="#e3f0f1" stroke="#0b1f24" stroke-width="2.5" stroke-linejoin="round"/>` +
    `<path d="M${x(k) + 3} ${y(k)}H${x(k + 1) - 3}" stroke="#d93a0b" stroke-width="7" stroke-linecap="round"/>` + Array.from({ length: n }, (_, i) => `<text x="${x(i) + w / 2}" y="${y(i) - 7}" text-anchor="middle" font-size="${f}" font-weight="${i === k ? 800 : 500}" fill="${i === k ? "#b42e07" : "#4b6066"}">${i + 1}</text>`).join("") + "</svg>";
}
function pezziSup() { const s = st.superfici[iSup]; $("lAssegna").innerHTML = presenti().map((l) => casella(l, s.pezzi.includes(l))).join(""); for (const b of $("lAssegna").children) b.classList.toggle("altrove", st.superfici.some((x) => x !== s && x.pezzi.includes(b.dataset.l))); }
$("lAssegna").onclick = (e) => {
  const b = e.target.closest("button"); if (!b) return; const l = b.dataset.l, s = st.superfici[iSup], c = s.pezzi.includes(l);
  for (const x of st.superfici) x.pezzi = x.pezzi.filter((q) => q !== l); if (!c) s.pezzi.push(l);        // un foglio sta su una superficie sola
  s.pezzi.sort(C.byName); $("eAssegna").textContent = ""; pezziSup(); $("lAssegna").querySelector(`[data-l="${l}"]`).focus();
};
$("iAssegna").onchange = () => { const s = st.superfici[iSup]; s.nome = $("iAssegna").value.trim(); titoloSup(); };
async function prossimaSup() { st.superfici[iSup].nome = $("iAssegna").value.trim(); pronto = null; const g = db.save(); if (iSup + 1 < st.superfici.length) chiediSup(iSup + 1); else controllaSup(); await g; }      // subito: un doppio tocco non salta una domanda
$("bAssegna").onclick = () => {
  const p = superfici()[iSup].pezzi, k = p.join(); if (!p.length) { $("eAssegna").textContent = tr("Tocca almeno un foglio, oppure premi «Qui non c'è niente»."); return; }
  const d = sv.discordi(p), t = !d && p.length < 3 && p.every(C.isTarget) ? tr("Con meno di tre target l'inclinazione non è sicura: se puoi, attaccane altri.") : d ? tr("{0} e {1} sembrano ad altezze diverse: sono proprio sulla stessa superficie?", C.label(d[0]), C.label(d[1])) : "";
  if (t && avvisato !== k) { avvisato = k; $("eAssegna").textContent = `${t} ${tr("Se va bene così, premi ancora Avanti.")}`; return; }
  prossimaSup();
};
$("bNiente").onclick = () => { st.superfici[iSup].pezzi = []; prossimaSup(); };
$("bElencoSup").onclick = () => { st.superfici[iSup].nome = $("iAssegna").value.trim(); elencoSuperfici(true); };
/** Dopo l'ultima domanda: superfici rimaste senza niente, poi fogli che non stanno su nessuna. */
function controllaSup() {
  const S = superfici(), no = S.filter((s) => !s.pezzi.length), fuori = presenti().filter((l) => !S.some((s) => s.pezzi.includes(l))); if (!no.length && !fuori.length) return alRovescio() ? chiediVerso() : assegnate();
  const a = !!no.length; $("scoperte").dataset.caso = a ? "vuote" : "fuori"; $("tScoperte").textContent = a ? tr("Qui manca un foglio") : tr("Questi dove sono?");
  voci($("lScoperte"), a ? no.map((s) => [s.nome, ""]) : [[fuori.map(C.label).join(", "), tr("Non stanno su nessuna delle superfici indicate.")]]);
  $("pScoperte").textContent = a ? tr("Attaccane uno adesso, con una lettera non ancora usata, oppure tre target. Non toccare quelli già attaccati: ti chiederò solo le foto che servono.") : tr("Se hai dimenticato una superficie, aggiungila all'elenco.");
  $("bScoperte").textContent = a ? tr("Attaccati: torno a fotografare") : tr("Aggiungi una superficie"); show("scoperte");
}
const gradini = () => st.superfici.filter((s) => s.tipo === "gradino");
/** Le altezze misurate dicono che il gradino 1 e' il piu' alto. */
const alRovescio = () => { const G = gradini(); return G.length > 1 && !st.versoVisto && sv.verso(G.map((s) => s.pezzi.filter((l) => presenti().includes(l)))) < 0; };
function chiediVerso() {
  $("scoperte").dataset.caso = "verso"; $("tScoperte").textContent = tr("Hai contato i gradini dall'alto"); const G = gradini();
  voci($("lScoperte"), [[tr("Il gradino 1 deve essere il più basso"), tr("Dalle foto risulta che {0} è il più alto.", G[0].pezzi.map(C.label).join(", "))]]);
  $("pScoperte").textContent = tr("Posso rimettere io i numeri in ordine: i fogli non si toccano."); $("bScoperte").textContent = tr("Sì, metti in ordine"); show("scoperte");
}
/** Si scambia tutto, nomi scritti dal cliente compresi: "Primo" resta sul foglio a cui l'ha dato. */
async function raddrizza() { const G = gradini(), V = G.map(({ nome, pezzi }) => ({ nome, pezzi })).reverse(); G.forEach((s, i) => Object.assign(s, V[i])); await assegnate(); }
async function cercaScoperte() { const n = superfici().filter((s) => !s.pezzi.length).length; st.ancora = sv.ancora = true; st.attesi = sv.attesi = presenti().length + n; st.assegnate = false; st.tappa = "foto"; pronto = null; await db.save(); scattare(); }
$("bScoperte").onclick = () => ($("scoperte").dataset.caso === "vuote" ? cercaScoperte() : $("scoperte").dataset.caso === "verso" ? raddrizza() : elencoSuperfici(true));
$("bScoperteNo").onclick = () => { if ($("scoperte").dataset.caso === "verso") st.versoVisto = true; else if (alRovescio()) return chiediVerso(); return assegnate(); };
async function assegnate() { st.assegnate = true; if (st.tappa === "superfici") st.tappa = sv.done() ? dopoFogli() : "foto"; pronto = null; await db.save(); if (daAssegna) fineFoto(); else if (!oltre()) scattare(); }
// ------------------------------------------------------------------ controllo della stampa, separato dalla ripresa
/** Fasi: foto (tre foto a un foglio su un piano scuro: la carta A4 fa da riga), fatta (il risultato), assi (due misure sul foglio), segni (lo stesso, tra i segni negli angoli dei fogli senza assi), tessera (senza riga), tacca (dove arriva la tessera), storta (non e' al 100%). */
let fase = "foto", metro = "assi", pronta = null;
/** Il controllo e' una fase a se': si fa una volta, prima di attaccare i fogli, e vale per tutte le barche fotografate con quella stampa. */
let daDove = "inizio";
const controllo = () => { try { const s = JSON.parse(ricordo("stampa")); return s && s.esito && s.quando ? s : null; } catch { return null; } };
async function segna(s) { s.quando = new Date().toISOString(); try { localStorage.setItem("stampa", JSON.stringify(s)); } catch { /* vale solo per il lavoro aperto */ } if (daDove === "prepara") { st.stampa = s; await db.save(); } }
const lasciaStampa = () => (daDove === "prepara" ? show("prepara") : casa());
const scarto = (s) => num(s.lungo ? 100 * Math.max(...["assi", "segni"].map((k) => C.FOGLIO[k]).filter((q) => Math.abs(s.corto / q[1] - s.lungo / q[0]) < 0.012).map((q) => Math.max(Math.abs(s.lungo / q[0] - 1), Math.abs(s.corto / q[1] - 1)))) : s.mm ? Math.abs(s.mm - 100) : 0, 1);
function esitoControllo(s) {
  if (!s) return tr("Prima di attaccarli controlla che siano stampati in misura. Bastano tre foto a un foglio, una volta sola.");
  const g = s.quando ? new Date(s.quando).toLocaleDateString(Lingue.codice, { day: "numeric", month: "long" }) : "";
  if (!g) return s.esito === "ok" ? tr("Già controllati: stampa al 100%.") : tr("Non controllati.");
  return s.esito === "ok" ? tr("Controllati il {0}: stampa al 100%.", g) : s.esito === "corretta" ? tr("Controllati il {0}: differenza di {1}%, la correggo io.", g, scarto(s)) : tr("Controllati il {0}: la stampa è fuori misura. Se puoi, ristampa al 100%.", g);
}
function rigaPrepara() {
  if (calibra()) return; if (!st.stampa && controllo()) { st.stampa = controllo(); db.save(); }
  $("nStampaPrepara").textContent = st.stampa ? esitoControllo(st.stampa) : tr("Non ancora controllati. Puoi farlo adesso con un foglio di scorta; altrimenti alla fine ti chiedo due misure col metro."); $("bStampaPrepara").hidden = scalaSicura();
}
$("bControllo").onclick = () => { daDove = "inizio"; controllaStampa("foto"); }; $("bStampaPrepara").onclick = () => { daDove = "prepara"; controllaStampa("foto"); };
function controllaStampa(f) {
  carta = null; if (f === "foto" || f === "fatta") return stampaFoto(f);
  fase = f; const mis = f === "assi" || f === "segni", storta = f === "storta", tessera = f === "tessera" || f === "tacca"; if (mis) metro = f; const [L, K] = C.FOGLIO[metro];
  $("tStampa").textContent = storta ? tr("La stampa non è al 100%") : tr("Controlla la stampa");
  $("dStampa").innerHTML = storta ? "" : tessera ? disegnoTessera() : disegnoFoglio(metro);
  $("pStampa").textContent = storta ? (pronta.metodo === "tessera" ? tr("La barra da 100 mm ne misura circa {0}.", num(pronta.mm, 1)) : tr("Il foglio misura {0} × {1} mm invece di {2} × {3}.", num(pronta.lungo, 1), num(pronta.corto, 1), L, K))
    : f === "assi" ? tr("Prendi un foglio e misura i due assi con una riga rigida, da una lineetta all'altra. Leggi anche il mezzo millimetro.") : f === "segni" ? tr("Misura tra le linee dei segni a squadra negli angoli, con una riga rigida. Leggi anche il mezzo millimetro.")
    : f === "tacca" ? tr("Scrivi la tacca dove arriva il bordo della tessera, anche con mezzo millimetro.") : tr("Prendi un bancomat, una patente o una tessera sanitaria: sono tutte larghe 85,6 mm. Metti un bordo sullo 0 della barra in basso: l'altro deve cadere tra la tacca 85 e la 86.");
  $("nStampa").textContent = storta ? tr("Ristampa scegliendo «Dimensioni effettive» o «100%», mai «Adatta alla pagina». Poi ricontrolla.") : mis ? tr("Basta un foglio per ogni volta che hai stampato. Se usi un metro, parti dalla tacca dei 10 cm: il gancio ha gioco.") : tessera ? tr("Così si vedono solo gli errori grossi: se trovi una riga è meglio.") : "";
  $("lLungo").hidden = $("lCorto").hidden = !mis; $("lTacca").hidden = f !== "tacca"; $("sLungo").textContent = tr("Asse lungo, in millimetri ({0})", L); $("sCorto").textContent = tr("Asse corto, in millimetri ({0})", K); for (const i of ["iLungo", "iCorto", "iTacca"]) $(i).value = ""; $("eStampa").textContent = "";
  $("bStampaSi").textContent = storta ? tr("Ristampo e torno dopo") : f === "tessera" ? tr("Sì, arriva lì") : tr("Avanti");
  $("bStampaNo").hidden = f === "tacca"; $("bStampaNo").className = mis ? "testo" : ""; $("bStampaNo").textContent = storta ? tr("Sono già attaccati: continuo") : f === "tessera" ? tr("No, arriva altrove") : f === "assi" ? tr("I miei fogli non hanno gli assi") : tr("I miei fogli hanno gli assi");
  $("bStampaSenza").hidden = storta || f === "tacca"; $("bStampaSenza").textContent = f === "tessera" ? tr("Non posso controllare adesso") : tr("Non ho una riga"); show("stampa"); if (f === "tacca") $("iTacca").focus();
}
function stampaFoto(f) {
  fase = f; const ok = f === "fatta", s = pronta || {}; $("tStampa").textContent = ok ? tr("Stampa controllata") : tr("Controlla la stampa"); $("dStampa").innerHTML = ok ? "" : disegnoCarta();
  $("pStampa").textContent = !ok ? tr("Appoggia un foglio ben disteso su un piano che non sia bianco: un tavolo scuro o il pavimento. Poi fagli tre foto dall'alto, da circa un metro.")
    : s.esito === "ok" ? tr("I fogli sono stampati al 100%: si può cominciare.") : tr("La stampa differisce di {0}%: la correggo io, non serve ristampare.", scarto(s));
  $("nStampa").textContent = ok ? tr("Vale per i fogli stampati insieme a questo. Se ne hai stampati altri in un altro momento, controlla anche quelli.") : tr("Il foglio A4 fa da riga: non serve misurare niente. Se la carta si arriccia, metti una moneta su ogni angolo.");
  $("lLungo").hidden = $("lCorto").hidden = $("lTacca").hidden = true; $("eStampa").textContent = ""; $("bStampaSi").textContent = ok ? tr("Fatto") : tr("Apri la fotocamera");
  $("bStampaNo").hidden = false; $("bStampaNo").className = ok ? "testo" : ""; $("bStampaNo").textContent = ok ? tr("Controlla un altro foglio") : tr("Usa l'app Fotocamera"); $("bStampaSenza").hidden = ok; $("bStampaSenza").textContent = tr("Preferisco misurare con una riga"); show("stampa");
}
/** Misurata con la riga: stesso riepilogo delle foto, tranne quando la stampa resta fuori misura. */
async function stampata(s) { pronta = s; if (s.esito === "non controllata") return lasciaStampa(); await segna(s); if (/^(ok|corretta)$/.test(s.esito) && s.lungo) controllaStampa("fatta"); else lasciaStampa(); }
$("bStampaSi").onclick = async () => {
  if (fase === "foto") { carta = []; return apriViva(); } if (fase === "fatta") return lasciaStampa();
  if (fase === "storta") { try { localStorage.removeItem("stampa"); } catch { /* niente */ } return lasciaStampa(); }      // il controllo si rifa' sui fogli nuovi
  if (fase === "tessera") return stampata({ esito: "ok", metodo: "tessera", mm: 100 });
  const v = (i) => parseFloat($(i).value.replace(",", ".")), s = fase === "tacca" ? C.conTessera(v("iTacca")) : C.stampa(fase, v("iLungo"), v("iCorto"));
  if (s.errore) { $("eStampa").textContent = s.errore === "discordi" ? tr("Le due misure non vanno d'accordo tra loro: ricontrollale tutte e due.") : tr("I numeri non tornano: scrivi i millimetri, per esempio {0}.", fase === "tacca" ? "85,5" : num(C.FOGLIO[fase][0] + 0.5, 1)); return; }
  pronta = s; if (s.esito === "diversa") controllaStampa("storta"); else stampata(s);
};
$("bStampaNo").onclick = () => (fase === "foto" ? ((carta = []), apriNativa()) : fase === "fatta" ? controllaStampa("foto") : fase === "storta" ? stampata(pronta) : controllaStampa({ assi: "segni", segni: "assi", tessera: "tacca" }[fase]));
$("bStampaSenza").onclick = () => (fase === "foto" ? controllaStampa("assi") : fase === "tessera" ? stampata({ esito: "non controllata" }) : controllaStampa("tessera"));
/** Il foglio con le due misure da prendere. */
function disegnoFoglio(m) {
  const q = [36, 126].flatMap((x) => [49, 124, 199].map((y) => `<rect x="${x}" y="${y}" width="48" height="48" fill="#b9c4c6"/>`)).join(""), [L, K] = C.FOGLIO[m], a = m === "assi", x = a ? 20 : 8, y = a ? 20.5 : 8, y0 = (297 - L) / 2, x0 = (210 - K) / 2;
  const segni = [[8, 8, 1, 1], [202, 8, -1, 1], [8, 289, 1, -1], [202, 289, -1, -1]].map(([u, v, i, j]) => `M${u + 14 * i} ${v}H${u}V${v + 14 * j}`).join(""), t = (s, u, v, g) => `<g transform="translate(${u} ${v})${g ? " rotate(-90)" : ""}"><rect x="-20" y="-9" width="40" height="18" rx="4" fill="#d93a0b"/><text y="5" text-anchor="middle" fill="#fff">${s}</text></g>`;
  return `<svg class="disegno" viewBox="-8 -4 226 305" aria-hidden="true" font-family="system-ui,sans-serif" font-size="14" font-weight="800"><rect width="210" height="297" fill="#fff" stroke="#0b1f24" stroke-width="2"/>${q}<path d="${segni}" stroke="#0b1f24" stroke-width="${a ? 1 : 2.5}" fill="none"/>
    <path d="M${x} ${y0}V${y0 + L}M${x - 6} ${y0}h12M${x - 6} ${y0 + L}h12M${x0} ${y}H${x0 + K}M${x0} ${y - 6}v12M${x0 + K} ${y - 6}v12" stroke="#d93a0b" stroke-width="3" fill="none"/>${t(L, x + (a ? 0 : 6), 186, true)}${t(K, 105, y + (a ? 0 : 6))}</svg>`;
}
/** Foglio su un tavolo scuro visto dall'alto, col telefono sopra: una posizione piena e due spostate di un palmo. */
function disegnoCarta() {
  const q = [0, 1, 2].flatMap((r) => [0, 1].map((c) => `<rect x="${143 + 27 * c}" y="${43 + 27 * r}" width="18" height="18" fill="#0b1f24"/>`)).join(""), tel = (x, y, pieno) => `<g transform="translate(${x} ${y})"><rect x="-58" y="-28" width="116" height="56" rx="9" fill="${pieno ? "#8fd3cd" : "none"}" fill-opacity=".55" stroke="${pieno ? "#005c69" : "#8fd3cd"}" stroke-width="4"${pieno ? "" : " stroke-dasharray=\"9 7\""}/>${pieno ? `<circle cx="42" cy="0" r="6" fill="#005c69"/>` : ""}</g>`;
  return `<svg class="disegno" viewBox="0 0 330 170" aria-hidden="true"><rect width="330" height="170" rx="14" fill="#5b4636"/><rect x="125" y="28" width="81" height="114" fill="#fff"/>${q}<path d="M125 21v-8M206 21v-8M125 17h81M118 28h-8M118 142h-8M114 28v114" stroke="#ff8a5c" stroke-width="3" fill="none"/>${tel(222, 62)}${tel(210, 128)}${tel(165, 85, true)}</svg>`;
}
/** La barra 0-100 con una tessera appoggiata sotto, allineata allo zero. */
function disegnoTessera() {
  const x0 = 30, k = 3.2, X = (mm) => x0 + mm * k, tacche = [...Array(101)].map((_, i) => `M${X(i)} 60v${i % 10 ? i % 5 ? -7 : -11 : -17}`).join(""), numeri = [...Array(11)].map((_, i) => `<text x="${X(i * 10)}" y="36" text-anchor="middle">${i * 10}</text>`).join("");
  return `<svg class="disegno" viewBox="0 14 390 158" aria-hidden="true" font-family="system-ui,sans-serif" font-size="13" font-weight="700" fill="#0b1f24"><path d="M${x0} 60H${X(100)}${tacche}" stroke="#0b1f24" stroke-width="1.4" fill="none"/>${numeri}<rect x="${x0}" y="68" width="${85.6 * k}" height="92" rx="10" fill="#8fd3cd" stroke="#0b1f24" stroke-width="3"/><rect x="${x0 + 18}" y="92" width="40" height="30" rx="5" fill="#fff" stroke="#0b1f24" stroke-width="2"/><path d="M${X(85.6)} 40V166" stroke="#d93a0b" stroke-width="3"/></svg>`;
}
$("bCamera").onclick = () => { modo = "viva"; if (!oltre()) apriViva(); }; $("bNativa").onclick = () => { modo = "nativa"; if (!oltre()) apriNativa(); }; $("scatta").onclick = () => viva.scatta();
document.querySelectorAll(".salta").forEach((b) => { b.onclick = async () => { await salta(); if (!oltre() && modo === "nativa") apriNativa(); }; });
document.querySelectorAll(".urtato").forEach((b) => { b.onclick = () => (sv.shots.length ? chiediMosso(null) : null); });
document.querySelectorAll(".avanti").forEach((b) => { b.onclick = () => (carta ? uscita() : fineFoto()); });
document.querySelector(".esci").onclick = () => uscita();
const altre = async () => {
  if (calibra()) { st.tappa = "foto"; sv.skips = st.salti = {}; pronto = null; await db.save(); if (sv.done()) return fine(); return scattare(); }
  if (st.assegnate && superfici().length > 1 && superfici().some((s) => !s.pezzi.length)) return cercaScoperte();
  st.tappa = sv.complete() ? (st.bordo < BORDI.length ? "bordo" : "foto") : "foto"; if (sv.complete() && st.bordo >= BORDI.length) { st.bordo = 0; st.tappa = "bordo"; } sv.skips = st.salti = {}; pronto = null; await db.save(); scattare(); };
$("bTorna").onclick = altre; $("bAncora").onclick = altre; $("bComunque").onclick = () => misure(); $("bMetro").onclick = () => misure(true);
$("bCancella").onclick = () => cancella(st);
document.addEventListener("visibilitychange", () => { if (!document.hidden && viva.on) { viva.prev = null; $("video").play().catch(() => {}); } });

/** Il link per il cliente porta nome e fogli dopo il #: non arrivano al server. */
function daLink() { const p = new URLSearchParams(location.hash.slice(1)), o = {}; if (p.has("calibra")) return { scopo: "calibra" }; if (p.get("barca")) o.barca = p.get("barca").slice(0, 60); if (p.get("modello")) o.modello = p.get("modello").slice(0, 60); if (/^\d{4}$/.test(p.get("anno") || "")) o.anno = p.get("anno"); if (p.get("email")) o.email = p.get("email").slice(0, 120); const f = C.parseSheets(p.get("fogli")); if (f.length) { o.fogli = f; o.auto = false; } if (p.get("stampa") === "ok") o.stampa = { esito: "ok", mm: null, metodo: "fornitore" }; return o; }
if (ponte && ponte.parole) ponte.parole(tr("Sì"), tr("No"), tr("Manda le foto con"));
$("lingua").value = Lingue.codice; $("lingua").onchange = (e) => { Lingue.scegli(e.target.value); location.reload(); };
(async () => {
  try { await casa(); } catch (e) { console.error(e); show("inizio"); $("bInizia").disabled = $("bScopo").disabled = true; $("saluto").textContent = tr("Esci dalla navigazione privata"); return; }
  if (!ponte && "serviceWorker" in navigator && isSecureContext) navigator.serviceWorker.register("sw.js").catch(() => {});
})();
}
