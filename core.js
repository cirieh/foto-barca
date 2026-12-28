/* Logica della ripresa guidata: geometria dei fogli, copertura, prossima istruzione. Nessun accesso alla pagina. */
(function (G) {
"use strict";
// ------------------------------------------------------------------ fogli A-R (6 marker da 48 mm, centri a +-45, 75/0/-75; Y in alto)
const LETTERS = "ABCDEFGHIJKLMNOPQR".split("");
const HALF = 24, CENTERS = [[-45, 75], [45, 75], [-45, 0], [45, 0], [-45, -75], [45, -75]];
const letterOf = (id) => (id >= 0 && id < 108 ? LETTERS[Math.floor(id / 6)] : null);
const cornersOf = (id) => { const [x, y] = CENTERS[id % 6]; return [[x - HALF, y + HALF], [x + HALF, y + HALF], [x + HALF, y - HALF], [x - HALF, y - HALF]]; };

// target ritagliati (ID 108-218): ognuno sta per conto suo, anche se messi a due o a tre. Chiave "ID124", come nel programma sul PC
const SIDES = [[108, 150], [112, 120], [116, 90], [124, 60], [136, 30], [184, 24], [219, 0]];
const sideOf = (id) => (id < 108 || id > 218 ? 0 : SIDES.filter(([a]) => id >= a).at(-1)[1]), isTarget = (l) => /^ID\d+$/.test(l), label = (l) => (isTarget(l) ? l.slice(2) : l);
const square = (s) => [[-s / 2, s / 2], [s / 2, s / 2], [s / 2, -s / 2], [-s / 2, -s / 2]];
const byName = (a, b) => isTarget(a) - isTarget(b) || (isTarget(a) ? a.slice(2) - b.slice(2) : a < b ? -1 : +(a > b));

// foglio di calibrazione ChArUco: 7 x 9 caselle da 27 mm, marker da 20 mm (ID 219-249) nelle caselle bianche; origine al centro, Y in alto
const BOARD = { cols: 7, rows: 9, sq: 27, mk: 20, first: 219 }, BW = 189, BH = 243, BCELL = {};
{ let id = BOARD.first; for (let r = 0; r < BOARD.rows; r++) for (let c = 0; c < BOARD.cols; c++) if ((r + c) % 2) BCELL[id++] = [c, r]; }
const boardCorners = (id) => { const [c, r] = BCELL[id], m = (BOARD.sq - BOARD.mk) / 2, x = c * BOARD.sq + m - BW / 2, y = BH / 2 - r * BOARD.sq - m, k = BOARD.mk; return [[x, y], [x + k, y], [x + k, y - k], [x, y - k]]; };
/** Foglio e angoli di un marker qualunque: lettera A-R, "#" per il foglio di calibrazione, null per i target singoli. */
const plateOf = (id) => letterOf(id) || (BCELL[id] ? "#" : null), geometry = (id) => (BCELL[id] ? boardCorners(id) : cornersOf(id));

// soglie
const NEED = 4;            // direzioni diverse da cui riprendere ogni foglio
const MIN = 3;             // minimo per foglio e per collegamento (come nel programma sul PC)
const NEED_T = 3;          // foto da lati diversi per ogni target ritagliato, sempre con un foglio o un altro target
const ALONE_T = 6;         // senza nessun foglio ne servono di piu': con 3 foto l'errore e' il triplo che con 8
const LEVEL = 60;          // mm: oltre, un target non e' sullo stesso piano del foglio vicino (la stima dal telefono sbaglia di qualche centimetro)
const NEW_DEG = 15, NEW_DIST = 1.35;   // sotto entrambe, due viste sono la stessa
const MIN_SIDE = 0.0125;   // lato minimo di un marker, in quota del lato lungo dell'immagine
const MIN_SIDE_T = 0.010;  // per i target ritagliati: 40 pixel su una foto da 4000
const MAX_TILT = 65;       // oltre, il foglio e' troppo di taglio
const STILL = 0.022;       // velocita' massima dell'immagine, in larghezze al secondo

/** Riferimenti stampati sui fogli A-R, [lungo il foglio, di traverso] in mm: gli assi, o i segni negli angoli dei fogli senza assi. */
const FOGLIO = { assi: [280, 190], segni: [281, 194] };
/** Le due misure prese su un foglio -> {esito, metodo, lungo, corto} oppure {errore: "numero" | "discordi"}.
 *  ok: entro mezzo millimetro, meglio a occhio non si legge. corretta: entro l'1%, ristampare non serve, ci pensa il programma. diversa: non e' al 100%. */
function stampa(metodo, lungo, corto) {
  const N = FOGLIO[metodo], cm = (v) => (v < 50 ? v * 10 : v); lungo = cm(lungo); corto = cm(corto); if (corto > lungo) [lungo, corto] = [corto, lungo];      // centimetri, o misure scambiate
  const y = lungo / N[0], x = corto / N[1]; if (!(x > 0.8 && x < 1.2 && y > 0.8 && y < 1.2)) return { errore: "numero" }; if (Math.abs(x / y - 1) > 0.008) return { errore: "discordi" };
  const via = Math.max(Math.abs(lungo - N[0]), Math.abs(corto - N[1])); return { esito: via <= 0.5 + 1e-9 ? "ok" : Math.max(Math.abs(x - 1), Math.abs(y - 1)) <= 0.01 ? "corretta" : "diversa", metodo, lungo, corto };
}
/** Senza riga: a che tacca della barra 0-100 arriva una tessera (85,60 mm, ISO 7810) appoggiata sullo zero. Vede solo gli errori grossi. */
function conTessera(tacca) { const mm = 8560 / tacca; return mm > 80 && mm < 120 ? { esito: Math.abs(tacca - 85.6) <= 0.5 + 1e-9 ? "ok" : "diversa", metodo: "tessera", mm: Math.round(mm * 10) / 10 } : { errore: "numero" }; }

// ------------------------------------------------------------------ algebra minima
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => Math.hypot(...a);
const scale = (a, k) => a.map((v) => v * k);
/** Testo nella lingua scelta (lingue.js); da solo questo file parla italiano. */
const tr = (s, ...a) => (G.Lingue ? G.Lingue.tr(s, ...a) : s.replace(/\{(\d)\}/g, (_, i) => a[i]));
const deg = (r) => r * 180 / Math.PI;
/** Trasformazione rigida {R: righe, t}. mul(A,B) = prima B poi A. */
const mul = (A, B) => ({ R: A.R.map((r) => [0, 1, 2].map((j) => r[0] * B.R[0][j] + r[1] * B.R[1][j] + r[2] * B.R[2][j])), t: A.R.map((r, i) => dot(r, B.t) + A.t[i]) });
const inv = (A) => { const R = [0, 1, 2].map((i) => [A.R[0][i], A.R[1][i], A.R[2][i]]); return { R, t: R.map((r) => -dot(r, A.t)) }; };
const ID = { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] };

function solve(A, b) {                         // Gauss con pivot
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const k = M[r][c] / M[c][c]; for (let j = c; j <= n; j++) M[r][j] -= k * M[c][j]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}

/** Posa del foglio rispetto alla camera (foglio -> camera), con focale tipica da telefono: basta per guidare, non per misurare. */
function pose(obj, img, w, h, f = 0.76 * Math.max(w, h)) {
  const AtA = Array.from({ length: 8 }, () => Array(8).fill(0)), Atb = Array(8).fill(0);
  const add = (r, b) => { for (let i = 0; i < 8; i++) { Atb[i] += r[i] * b; for (let j = 0; j < 8; j++) AtA[i][j] += r[i] * r[j]; } };
  obj.forEach(([X, Y], k) => {
    const x = X / 100, y = Y / 100, u = (img[k][0] - w / 2) / f, v = (img[k][1] - h / 2) / f;
    add([x, y, 1, 0, 0, 0, -u * x, -u * y], u); add([0, 0, 0, x, y, 1, -v * x, -v * y], v);
  });
  const H = solve(AtA, Atb); if (!H) return null;
  let a = [H[0], H[3], H[6]], b = [H[1], H[4], H[7]], t = [H[2], H[5], 1];
  const s = 2 / (norm(a) + norm(b)); a = scale(a, s); b = scale(b, s); t = scale(t, s * 100);
  if (t[2] < 0) return null;
  a = scale(a, 1 / norm(a)); const k = dot(a, b); b = b.map((v, i) => v - k * a[i]); b = scale(b, 1 / norm(b));
  const c = cross(a, b);
  return { R: [0, 1, 2].map((i) => [a[i], b[i], c[i]]), t };
}

/** Un quadrato solo da' bene la posizione ma ammette due inclinazioni quasi uguali. Quella giusta e' la stessa per tutti:
 *  si prende dal foglio della foto o, senza fogli, dalla scelta che mette piu' d'accordo i target tra loro. */
function straighten(out, w, h) {
  const T = Object.keys(out).filter(isTarget), z = (l) => out[l].T.R.map((r) => r[2]), f = 0.76 * Math.max(w, h), unit = (v) => scale(v, 1 / norm(v));
  const two = Object.fromEntries(T.map((t) => { const n = z(t), v = unit(out[t].T.t), k = 2 * dot(n, v); return [t, [n, v.map((x, i) => k * x - n[i])]]; })), near = (t, n) => two[t].reduce((a, b) => (dot(b, n) > dot(a, n) ? b : a));
  const sheet = Object.keys(out).filter((l) => !isTarget(l) && out[l].ok).sort((a, b) => out[b].side * out[b].n - out[a].side * out[a].n)[0]; let n = sheet && z(sheet);
  const lay = (t, n) => {                                      // il quadrato steso sul piano di normale n: posa, e quanto non torna quadrato (in lati d'immagine)
    const o = out[t], P = o.q.map(([x, y]) => { const d = [(x - w / 2) / f, (y - h / 2) / f, 1]; return scale(d, dot(n, o.T.t) / dot(n, d)); }), d = P[1].map((x, i) => x - P[0][i] + P[2][i] - P[3][i]), k = dot(d, n), x = unit(d.map((v, i) => v - k * n[i])), y = cross(n, x);
    const m = scale(P.reduce((s, p) => s.map((v, i) => v + p[i])), 0.25), c = P.map((p) => { const v = p.map((q, i) => q - m[i]); return [dot(v, x), dot(v, y)]; }), g = c.reduce((s, [u, v], i) => s + (u * [-1, 1, 1, -1][i] + v * [1, 1, -1, -1][i]) / 8, 0);
    return { T: { R: [0, 1, 2].map((i) => [x[i], y[i], n[i]]), t: scale(o.T.t, o.mm / 2 / g) }, err: o.side * Math.sqrt(c.reduce((s, [u, v], i) => s + (u / g - [-1, 1, 1, -1][i]) ** 2 + (v / g - [1, 1, -1, -1][i]) ** 2, 0) / 8) / 2 };
  };
  if (!n && T.length > 1) {
    const vote = (c) => T.reduce((s, t) => s + out[t].side * dot(near(t, c), c), 0), c = T.flatMap((t) => two[t]).reduce((a, b) => (vote(b) > vote(a) ? b : a));
    n = unit(T.reduce((s, t) => s.map((x, i) => x + out[t].side * near(t, c)[i]), [0, 0, 0]));
    // tre o piu': se stanno sullo stesso piano, i centri dicono l'inclinazione molto meglio dei singoli quadrati; se il piano non spiega la loro forma (un gradino) non si usa
    const plane = (t) => { let best = 0, p = null; for (let i = 0; i < T.length; i++) for (let j = i + 1; j < T.length; j++) for (let k = j + 1; k < T.length; k++) { const a = t[i], u = t[j].map((q, c) => q - a[c]), v = t[k].map((q, c) => q - a[c]), x = cross(u, v), hgt = norm(x) / Math.max(norm(u), norm(v), norm(v.map((q, c) => q - u[c]))); if (hgt > best) { best = hgt; p = scale(unit(x), dot(x, a) > 0 ? -1 : 1); } } return best > 150 ? p : null; };
    const bad = (m) => Math.max(...T.map((t) => lay(t, m).err)); let top = null;
    for (let m of [n, plane(T.map((t) => out[t].T.t))]) for (let i = 0; m && i < 6; i++) { m = plane(T.map((t) => lay(t, m).T.t)); if (m && bad(m) < (top ? top.e : Infinity)) top = { m, e: bad(m) }; }      // dal piano le distanze, dalle distanze il piano
    if (top && top.e < 5e-4) n = top.m;
  }
  if (n) for (const t of T) if (dot(near(t, n), n) > 0.8 || lay(t, n).err < 5e-4) out[t].T = lay(t, n).T;                       // su una parete tiene la sua
}

/** Da marker rilevati a fogli visti: posa, posizione della camera, inclinazione, idoneita'. */
function sheetsIn(markers, w, h) {
  const by = {}, big = Math.max(w, h);
  for (const m of markers) { const l = letterOf(m.id); if (l) (by[l] = by[l] || []).push(m); }
  const out = {};
  for (const l in by) {
    const ms = by[l], obj = ms.flatMap((m) => cornersOf(m.id)), img = ms.flatMap((m) => m.corners.map((c) => [c.x, c.y]));
    const T = pose(obj, img, w, h); if (!T) continue;
    const cam = inv(T).t; if (cam[2] <= 0) continue;
    const side = ms.reduce((s, m) => s + m.corners.reduce((q, c, i) => { const d = m.corners[(i + 1) % 4]; return q + Math.hypot(c.x - d.x, c.y - d.y) / 4; }, 0), 0) / ms.length;
    const tilt = deg(Math.acos(Math.min(1, cam[2] / norm(cam))));
    out[l] = { T, cam, tilt, n: ms.length, side: side / big, small: side / big < MIN_SIDE, steep: tilt > MAX_TILT, ok: ms.length >= 3 && side / big >= MIN_SIDE && tilt <= MAX_TILT };
  }
  for (const m of markers) {
    const mm = sideOf(m.id); if (!mm) continue;
    const q = m.corners.map((c) => [c.x, c.y]), T = pose(square(mm), q, w, h); if (!T || inv(T).t[2] <= 0) continue;
    const side = q.reduce((s, c, i) => s + Math.hypot(c[0] - q[(i + 1) % 4][0], c[1] - q[(i + 1) % 4][1]) / 4, 0) / big;
    out["ID" + m.id] = { T, n: 1, mm, side, small: side < MIN_SIDE_T, q };
  }
  straighten(out, w, h);
  for (const t in out) if (isTarget(t)) { const v = out[t]; delete v.q; v.cam = inv(v.T).t; v.tilt = deg(Math.acos(Math.min(1, Math.abs(v.cam[2]) / norm(v.cam)))); v.steep = v.tilt > MAX_TILT; v.ok = !v.small && !v.steep; }
  return out;
}

// ------------------------------------------------------------------ posa rifinita: p = rotazione (3) e posizione (3); g = {obj, img in larghezze dal centro}
const res = (p, g, f) => { const [rx, ry, rz, tx, ty, tz] = p, t = Math.hypot(rx, ry, rz) || 1e-12, k = [rx / t, ry / t, rz / t], c = Math.cos(t), s = Math.sin(t), v = 1 - c;
  const a = [c + k[0] * k[0] * v, k[1] * k[0] * v + k[2] * s, k[2] * k[0] * v - k[1] * s], b = [k[0] * k[1] * v - k[2] * s, c + k[1] * k[1] * v, k[2] * k[1] * v + k[0] * s], out = [];
  g.obj.forEach(([X, Y], i) => { const z = a[2] * X + b[2] * Y + tz; out.push(f * (a[0] * X + b[0] * Y + tx) / z - g.img[i][0], f * (a[1] * X + b[1] * Y + ty) / z - g.img[i][1]); }); return out; };
const rot = (R) => { const t = Math.acos(Math.max(-1, Math.min(1, (R[0][0] + R[1][1] + R[2][2] - 1) / 2))), s = 2 * Math.sin(t); if (Math.abs(s) > 1e-3) return [(R[2][1] - R[1][2]) / s * t, (R[0][2] - R[2][0]) / s * t, (R[1][0] - R[0][1]) / s * t];
  const x = Math.sqrt(Math.max(0, (R[0][0] + 1) / 2)), y = Math.sqrt(Math.max(0, (R[1][1] + 1) / 2)), z = Math.sqrt(Math.max(0, (R[2][2] + 1) / 2)); return x >= y && x >= z ? [x * t, R[0][1] / 2 / x * t, R[0][2] / 2 / x * t] : y >= z ? [R[0][1] / 2 / y * t, y * t, R[1][2] / 2 / y * t] : [R[0][2] / 2 / z * t, R[1][2] / 2 / z * t, z * t]; };
const sq = (r) => r.reduce((q, x) => q + x * x, 0);
const fit = (g, f, p0) => {                                  // Gauss-Newton smorzato sulla sola posa
  let p = p0; if (!p) { const T = pose(g.obj, g.img.map(([x, y]) => [x + 0.5, y + 0.5]), 1, 1, f); if (!T) return null; p = [...rot(T.R), ...T.t]; }
  let r = res(p, g, f), c = sq(r), lam = 1e-3;
  for (let it = 0; it < 25; it++) {
    const J = p.map((v, j) => { const h = j < 3 ? 1e-5 : 1e-3, q = [...p]; q[j] += h; const s = res(q, g, f); return s.map((x, i) => (x - r[i]) / h); });
    const A = J.map((a, i) => J.map((b, j) => { let s = 0; for (let k = 0; k < r.length; k++) s += a[k] * b[k]; return i === j ? s * (1 + lam) : s; })), d = solveScaled(A, J.map((a) => -a.reduce((s, x, k) => s + x * r[k], 0)));
    if (!d) break; const q = p.map((v, i) => v + d[i]), s = res(q, g, f), e = sq(s);
    if (e < c) { const stop = c - e < 1e-9 * c; p = q; r = s; c = e; lam = Math.max(lam / 5, 1e-9); if (stop) break; } else { lam *= 8; if (lam > 1e4) break; }
  }
  return { p, c };
};

/** Focale dai fogli: ognuno e' un piano di misure note, quindi la prospettiva rivela l'obiettivo.
 *  Ritorna la focale in larghezze d'immagine che spiega meglio gli angoli, e quanto e' affidabile (sigma relativa). */
function focal(shots) {
  // un foglio visto di fronte non ha prospettiva: la distorsione basterebbe a inventare una focale
  const G = focalSheets(shots), r = focalFit(G); if (!r) return null;
  const T = G.filter((_, i) => r.tilt[i] >= 11); if (T.length === G.length) return r;
  return T.length ? focalFit(T) : { ...r, sigma: Infinity };
}
function focalSheets(shots) {
  // shots: [{markers, w, h}]; residuo di riproiezione al variare della focale, con posa ottima per ogni foglio
  const G = [];
  for (const s of shots) { const by = {}; for (const m of s.markers) { const l = plateOf(m.id); if (l) (by[l] = by[l] || []).push(m); }
    for (const l in by) if (by[l].length >= 4) G.push({ obj: by[l].flatMap((m) => geometry(m.id)), img: by[l].flatMap((m) => m.corners.map((c) => [(c.x - s.w / 2) / Math.max(s.w, s.h), (c.y - s.h / 2) / Math.max(s.w, s.h)])) }); }
  return G;
}
function focalFit(G) {
  if (!G.length) return null;
  const P = G.map(() => null);
  const cost = (f) => { let c = 0; G.forEach((g, i) => { const a = fit(g, f, null), b = P[i] ? fit(g, f, P[i]) : null, m = !a ? b : !b || a.c <= b.c ? a : b; if (m) { P[i] = m.p; c += m.c; } else c += 1; }); return c; };
  let best = [Infinity, 1], L = []; for (let x = Math.log(0.28); x < Math.log(4); x += 0.12) { const c = cost(Math.exp(x)); L.push([x, c]); if (c < best[0]) best = [c, x]; }
  let a = best[1] - 0.12, b = best[1] + 0.12; const k = 0.618; let x1 = b - k * (b - a), x2 = a + k * (b - a), c1 = cost(Math.exp(x1)), c2 = cost(Math.exp(x2));
  for (let i = 0; i < 12; i++) if (c1 < c2) { b = x2; x2 = x1; c2 = c1; x1 = b - k * (b - a); c1 = cost(Math.exp(x1)); } else { a = x1; x1 = x2; c1 = c2; x2 = a + k * (b - a); c2 = cost(Math.exp(x2)); }
  const x = (a + b) / 2, c0 = cost(Math.exp(x)), h = 0.05, cur = (cost(Math.exp(x + h)) + cost(Math.exp(x - h)) - 2 * c0) / h / h;
  const n = G.reduce((s, g) => s + 2 * g.obj.length, 0) - 6 * G.length - 1;
  return { f: Math.exp(x), sigma: cur > 0 ? Math.sqrt(2 * c0 / n / cur) : Infinity, fogli: G.length, tilt: P.map((p) => (p ? deg(Math.acos(Math.min(1, Math.abs(matOf(p).R[2][2])))) : 0)) };
}
function solveScaled(A, b) { const d = A.map((r, i) => Math.sqrt(r[i]) || 1), x = solve(A.map((r, i) => r.map((v, j) => v / d[i] / d[j])), b.map((v, i) => v / d[i])); return x && x.map((v, i) => v / d[i]); }

// Focale equivalente riferita alla larghezza (36 mm): non cambia se il telefono ritaglia la foto da 4:3 a 16:9
const eq = (f) => 36 * f, GRANDANGOLO = 19, ZOOM = 39;
/** Tipo di obiettivo; "incerto" se la stima non basta a dirlo. */
function lensType(r) {
  if (!r || !(r.sigma < 0.3)) return "incerto";
  const lo = eq(r.f) * (1 - 2 * r.sigma), hi = eq(r.f) * (1 + 2 * r.sigma);
  return hi < GRANDANGOLO ? "grandangolo" : lo > ZOOM ? "zoom" : lo > GRANDANGOLO * 0.8 && hi < ZOOM * 1.25 ? "principale" : "incerto";
}
/** (0,05: la distorsione dell'obiettivo, non compensata, sposta la stima di qualche percento secondo la zona inquadrata.)
 *  Motivo per cui una foto non va d'accordo con le altre, oppure "". now, ref: {r: focale stimata, x: dati EXIF}. */
function lensProblem(now, ref, tol = 0.2) {
  const x = now.x || {}, y = (ref && ref.x) || {};
  if (x.model && y.model && x.model !== y.model) return "telefono";
  if (x.zoom > 1.05 && !(y.zoom > 1.05)) return "zoom";
  if (x.focal && y.focal && Math.abs(Math.log(x.focal / y.focal)) > 0.03) return "diverso";
  if (x.lens && y.lens && x.lens !== y.lens) return "diverso";
  if (x.f35 && x.f35 < 18) return "grandangolo";
  const t = lensType(now.r); if (t === "grandangolo" || t === "zoom") return t;
  if (now.r && ref && ref.r && now.r.sigma < 0.35 && ref.r.sigma < 0.15 && Math.abs(Math.log(now.r.f / ref.r.f)) > Math.max(tol, 3 * Math.hypot(now.r.sigma, ref.r.sigma, 0.05))) return "diverso";
  return "";
}
/** Camera posteriore principale tra quelle elencate dal browser. Su iPhone quelle "doppie" e "triple" cambiano obiettivo da sole. */
function pickCamera(devs) {
  const cams = devs.filter((d) => d.kind === "videoinput" && d.label), back = cams.filter((d) => /back|rear|posterior|trasera|traseira|arri[eè]re|rück|environment/i.test(d.label));
  const one = back.filter((d) => !/ultra|grand|tele|dual|dopp|doble|trip|desk|scriv|depth|macro|mono/i.test(d.label));
  return one.find((d) => /camera2? ?0\b/i.test(d.label)) || one[0] || null;
}

/** Tipo di una fotocamera posteriore dal nome che le da' il telefono e, se si sa, dalla focale equivalente in mm. */
function tipoLente(nome, eq) {
  if (eq) return eq < GRANDANGOLO ? "grandangolo" : eq > ZOOM ? "zoom" : "principale";
  if (/ultra|grand[- ]?ang|ultragrande|gran angular|weitwinkel/i.test(nome)) return "grandangolo"; if (/tele/i.test(nome)) return "zoom";
  return /dual|dopp|doble|double|tripl|dreifach|depth|macro|mono|desk/i.test(nome) ? "altro" : "";
}

/** Velocita' dell'immagine tra due rilevamenti, in larghezze al secondo; null se non c'e' nulla in comune. */
function speed(a, b, dt, w) {
  const old = new Map(a.map((m) => [m.id, m])), d = [];
  for (const m of b) { const o = old.get(m.id); if (o) m.corners.forEach((c, i) => d.push(Math.hypot(c.x - o.corners[i].x, c.y - o.corners[i].y))); }
  if (!d.length || dt <= 0) return null;
  d.sort((x, y) => x - y);
  return d[Math.floor(d.length / 2)] / w / dt;
}

const same = (p, q) => { const a = norm(p), b = norm(q); return deg(Math.acos(Math.max(-1, Math.min(1, dot(p, q) / a / b)))) < NEW_DEG && Math.max(a / b, b / a) < NEW_DIST; };

// ------------------------------------------------------------------ rilievo
class Survey {
  /** auto: i fogli non sono stati indicati, si aggiungono man mano che si vedono. ancora: il cliente dice che ne manca qualcuno. tolti: da ignorare.
   *  attesi: quante superfici ha dichiarato, cioe' il minimo di cose da trovare (0 = non si sa). */
  constructor(sheets, { auto = false, ancora = false, tolti = [], target = [], attesi = 0 } = {}) { this.attesi = attesi || 0; this.targets = [...target].sort(byName); this.sheets = [...sheets].sort(); this.shots = []; this.skips = {}; this.since = {}; this.auto = auto; this.ancora = ancora; this.tolti = [...tolti]; this._visti = {}; this._foto = {}; }
  setSheets(L) { this.sheets = [...L].sort(); this._map = this._live = this._goal = this._dir = null; }
  /** Fogli nuovi in questa inquadratura: almeno 3 marker su 6, e dal vivo per 3 volte, cosi' una lettura sbagliata non aggiunge fogli. */
  discover(views, vivo = false) {
    const out = Object.keys(views).filter((l) => !this.sheets.includes(l) && !this.tolti.includes(l) && views[l].n >= 3 && (!vivo || (this._visti[l] = (this._visti[l] || 0) + 1) >= 3));
    if (out.length) { this.setSheets([...this.sheets, ...out]); this.ancora = false; } return out;
  }
  setTargets(L) { this.targets = [...L].sort(byName); this._goal = this._dir = this._map = this._live = null; }
  /** Target ritagliati nuovi. Un marker solo si legge male piu' facilmente di un foglio: serve qualcos'altro accanto, a una distanza simile, e due foto (o 4 volte dal vivo). */
  discoverTargets(views, vivo = false) {
    // senza nessun foglio, piu' target insieme si confermano a vicenda: altrimenti la prima foto non si potrebbe mai tenere
    const soli = !this.sheets.length && !Object.keys(views).some((l) => !isTarget(l)), seconda = (t) => soli || (this._foto[t] = (this._foto[t] || 0) + 1) >= 2 || this.shots.some((s) => s.views[t]);
    const near = (t) => Object.keys(views).some((o) => o !== t && Math.abs(Math.log(views[o].T.t[2] / views[t].T.t[2])) < 1.4);
    const out = Object.keys(views).filter((t) => isTarget(t) && !this.targets.includes(t) && !this.tolti.includes(t) && near(t) && (vivo ? (this._visti[t] = (this._visti[t] || 0) + 1) >= 4 : seconda(t)));
    if (out.length) { this.setTargets([...this.targets, ...out]); this.ancora = false; } return out;
  }
  /** views: risultato di sheetsIn sulla FOTO salvata, non sull'anteprima. */
  add(views, meta = {}) { const g = this.gain(views); this.shots.push({ ...meta, views }); this._map = this._live = null; return g; }
  remove(i) { this.shots.splice(i, 1); this._map = this._live = null; }
  /** Il foglio si e' spostato: le foto fino alla numero ``last`` (indice) per lui non valgono piu'. */
  moved(l, last) { this.since[l] = last + 1; delete this.skips[l]; this._map = this._live = this._goal = this._dir = null; }
  /** Foto con le sole posizioni ancora valide. */
  live() { return this._live || (this._live = !Object.keys(this.since).length ? this.shots : this.shots.map((s, i) => ({ ...s, views: Object.fromEntries(Object.entries(s.views).filter(([l]) => i >= (this.since[l] || 0))) }))); }
  known(views) { return Object.keys(views).filter((l) => this.sheets.includes(l)); }
  good(views) { return this.known(views).filter((l) => views[l].ok); }
  /** Fogli che contano: una foto con un foglio solo non dice nulla sulla sua posizione rispetto agli altri. */
  useful(views) { const g = this.good(views); return g.length > 1 || (this.sheets.length === 1 && !this.auto) || (g.length && this.goodT(views).length) ? g : []; }
  /** Target utili in questa inquadratura: uno da solo in tutta la foto non dice dov'e' rispetto al resto. */
  goodT(views) { const T = this.targets.filter((t) => views[t] && views[t].ok); return T.length > 1 || this.good(views).length ? T : []; }
  items(views) { return [...this.good(views), ...this.goodT(views)]; }
  seen(views) { return [...this.sheets, ...this.targets].filter((l) => views[l]); }
  extra() { return [...new Set(this.shots.flatMap((s) => Object.keys(s.views)))].filter((l) => !isTarget(l) && !this.sheets.includes(l)).sort(); }
  /** Target letti in una foto sola: possono essere veri (e allora serve un'altra foto) o letture sbagliate. */
  once() { const n = {}; for (const s of this.shots) for (const t in s.views) if (isTarget(t)) n[t] = (n[t] || 0) + 1; return Object.keys(n).filter((t) => n[t] === 1 && !this.targets.includes(t) && !this.tolti.includes(t)).sort(byName); }

  /** Posizione di un target sulla pianta: mediana delle foto, dal foglio meglio visto o, senza fogli, dagli altri target. */
  spot(t) {
    const W = this.map(), P = []; if (!W[t]) return null; const q = (v) => v.side * v.n;
    for (const { views } of this.live()) if (this.goodT(views).includes(t)) { const S = this.good(views).filter((l) => W[l]), a = (S.length ? S : this.goodT(views).filter((l) => l !== t && W[l])).sort((x, y) => q(views[y]) - q(views[x]))[0]; if (a) P.push(mul(W[a], mul(inv(views[a].T), views[t].T)).t); }
    return P.length ? [0, 1, 2].map((k) => P.map((p) => p[k]).sort((a, b) => a - b)[P.length >> 1]) : W[t].t;
  }
  /** Target a un'altezza diversa dai fogli vicini, a gruppi: uno solo non basta a controllare la quota, due si', tre danno anche l'inclinazione. */
  levels() {
    const W = this.map(), S = this.sheets.filter((l) => W[l]), free = [];
    for (const t of this.targets) {
      const p = this.spot(t); if (!p) continue; const d = S.map((l) => { const v = p.map((x, i) => x - W[l].t[i]); return [norm(v), Math.abs(dot(v, W[l].R.map((r) => r[2])))]; }).sort((a, b) => a[0] - b[0]);
      if (d.filter(([mm], i) => !i || mm < 1000).every(([, h]) => h > LEVEL)) free.push({ t, p });
    }
    const out = []; for (const f of free) { const g = out.filter((q) => q.some((o) => Math.abs(o.p[2] - f.p[2]) <= LEVEL)); for (const q of g) out.splice(out.indexOf(q), 1); out.push([...g.flat(), f]); }
    return out.map((g) => g.map((f) => f.t).sort(byName));
  }
  /** Ne manca ancora qualcuno: lo dice il cliente, oppure sono meno delle superfici da rilevare. */
  mancano() { return this.ancora || this.sheets.length + this.targets.length < this.attesi; }
  /** Differenza d'altezza tra due fogli o target, vista dal piano dei fogli: {alto, mm, su}, oppure null; su: di quanto b e' piu' in alto di a, col segno. Approssimata, qualche centimetro. */
  dislivello(a, b) {
    const W = this.map(), P = [a, b].map((l) => (isTarget(l) ? this.spot(l) : W[l] && W[l].t)); if (!P[0] || !P[1]) return null;
    const v = P[1].map((x, i) => x - P[0][i]), h = [a, b].filter((l) => !isTarget(l)).map((l) => dot(v, W[l].R.map((r) => r[2]))).sort((p, q) => Math.abs(p) - Math.abs(q));
    return h.length ? { alto: Math.abs(h[0]), mm: norm(v), su: h[0] } : null;
  }
  /** Coppia di pezzi che non puo' stare sulla stessa superficie: di solito il cliente ha toccato la lettera sbagliata. */
  discordi(L) { for (const [i, a] of L.entries()) for (const b of L.slice(i + 1)) { const d = this.dislivello(a, b); if (d && d.alto > Math.max(100, 0.12 * d.mm)) return [a, b]; } return null; }
  /** Gradini elencati dal primo all'ultimo, ognuno coi suoi pezzi: 1 se salgono, -1 se scendono, 0 se sono mescolati o non si capisce. */
  verso(L) {
    const s = L.slice(1).map((b, i) => { const d = L[i].length && b.length && this.dislivello(L[i][0], b[0]); return d && Math.abs(d.su) > 50 ? Math.sign(d.su) : 0; });
    return s.length && s.every((x) => x === s[0]) ? s[0] : 0;
  }
  alone() { return this.levels().filter((g) => g.length === 1).map((g) => g[0]); }

  /** Direzioni diverse gia' riprese per un foglio. */
  dirs(l) {
    const out = []; if (isTarget(l)) { for (const { views } of this.live()) if (this.goodT(views).includes(l) && !out.some((p) => same(p, views[l].cam))) out.push(views[l].cam); return out; }
    for (const s of this.live()) { const v = this.useful(s.views).includes(l) && s.views[l]; if (v && !out.some((p) => same(p, v.cam))) out.push(v.cam); } return out;
  }
  isNew(l, v) { const in_ = isTarget(l) ? (q) => this.goodT(q) : (q) => this.useful(q); return !this.live().some((s) => in_(s.views).includes(l) && same(s.views[l].cam, v.cam)); }
  counts() { return Object.fromEntries([...this.sheets, ...this.targets].map((l) => [l, this.dirs(l).length])); }
  need(l) { return !isTarget(l) ? NEED : this.sheets.length ? NEED_T : ALONE_T; }
  few() { return this.targets.filter((t) => this.dirs(t).length < this.need(t)); }

  /** Una foto lega due zone se le vede entrambe abbastanza bene: per ognuna un foglio, oppure due target, oppure il target che e' tutta la zona. */
  joins(p, a, b) { const has = (z) => { const v = (L) => L.reduce((s, l) => s + (isTarget(l) ? 1 : 2), 0); return v(p.filter((l) => z.includes(l))) >= Math.min(2, v(z)); }; return has(a) && has(b); }
  /** Zone unite dalle piu' legate alle meno legate: restituisce le unioni sotto il minimo. */
  weakLinks() {
    const P = this.live().map((s) => this.items(s.views)).filter((p) => p.length > 1), z = [...this.sheets, ...this.targets].map((l) => [l]), out = [];
    const n = (a, b) => P.filter((p) => this.joins(p, a, b)).length;
    while (z.length > 1) {
      let best = [-1, 0, 1];
      for (let i = 0; i < z.length; i++) for (let j = i + 1; j < z.length; j++) { const k = n(z[i], z[j]); if (k > best[0]) best = [k, i, j]; }
      const [k, i, j] = best; if (k < MIN) out.push({ a: z[i], b: z[j], n: k });
      z[i] = z[i].concat(z[j]); z.splice(j, 1);
    }
    return out;
  }

  /** Quanto aggiunge un'inquadratura: 0 = c'e' gia'. */
  gain(views, ok = this.useful(views)) {
    let g = 0; const T = this.goodT(views), all = [...ok, ...T], fresh = all.filter((l) => this.isNew(l, views[l]));
    for (const l of fresh) { const need = this.need(l); g += Math.max(0, need - this.dirs(l).length) / need; }
    if (fresh.length) for (const w of this.weakLinks()) if (this.joins(all, w.a, w.b)) g += 1;
    return g;
  }

  progress() {
    const c = this.counts(), s = this.sheets.length; if (!s) return 0;
    const a = (this.sheets.reduce((q, l) => q + Math.min(c[l], NEED) / NEED, 0) + this.targets.reduce((q, t) => q + Math.min(c[t], this.need(t)) / this.need(t), 0)) / (s + this.targets.length);
    const b = s < 2 ? 1 : 1 - this.weakLinks().reduce((q, w) => q + 1 - w.n / MIN, 0) / (s - 1);
    return 0.75 * a + 0.25 * b;
  }
  /** Niente piu' da chiedere: tutto ripreso, o saltato perche' irraggiungibile. */
  done() { return !this.goal({}); }
  complete() { const c = this.counts(); return !this.lonely() && !this.few().length && !this.mancano() && this.sheets.every((l) => c[l] >= NEED) && !this.weakLinks().length; }
  /** Con l'elenco automatico servono almeno due cose che si vedano insieme: fogli o target. */
  lonely() { return this.auto && this.sheets.length + this.targets.length < 2; }
  /** "Qui non posso andare": prima si prova dall'altra parte, poi si rinuncia a quella richiesta. */
  skip(g) { if (g.kind === "nuovi") { this.ancora = false; this.attesi = 0; return; } const k = g.kind === "foglio" ? g.sheet : g.kind === "target" ? g.target : g.key; this.skips[k] = (this.skips[k] || 0) + (g.kind === "foglio" ? 1 : 2); }
  skipped(k) { return (this.skips[k] || 0) >= 2; }
  /** Il minimo per un rilievo calcolabile. */
  enough() { const c = this.counts(); return this.sheets.every((l) => c[l] >= MIN) && !this.few().length && !this.weakLinks().length; }

  /** Pianta approssimata dei fogli {lettera: trasformazione foglio -> pianta}, dal primo foglio visto. */
  map() {
    if (this._map) return this._map;
    const W = {}, first = this.sheets.find((l) => this.live().some((s) => s.views[l] && s.views[l].ok)) || this.targets.find((t) => this.live().some((s) => this.goodT(s.views).includes(t)));
    if (first) {
      W[first] = ID;
      for (let grown = true; grown;) {
        grown = false; let best = null;
        for (const s of this.live()) { const ok = this.items(s.views); for (const a of ok) if (W[a]) for (const b of ok) if (!W[b]) { const q = Math.min(s.views[a].side * s.views[a].n, s.views[b].side * s.views[b].n); if (!best || q > best.q) best = { q, a, b, s }; } }
        if (best) { W[best.b] = mul(W[best.a], mul(inv(best.s.views[best.a].T), best.s.views[best.b].T)); grown = true; }
      }
    }
    return (this._map = W);
  }

  /** Direzione sullo schermo verso un foglio non inquadrato: {dx, dy} (y in basso) oppure null. */
  toward(l, views) {
    const W = this.map(), q = isTarget(l) ? this.spot(l) : W[l] && W[l].t; if (!q) return null;
    const s = this.seen(views).filter((k) => W[k]).sort((a, b) => views[b].n * views[b].side - views[a].n * views[a].side)[0]; if (!s) return null;
    const p = mul(views[s].T, inv(W[s])), c = p.R.map((r, i) => dot(r, q) + p.t[i]), n = Math.hypot(c[0], c[1]);
    return n < 1 ? null : { dx: c[0] / n, dy: c[1] / n, mm: n };
  }

  /** Verso in cui girare intorno a un foglio per una vista nuova: "destra" o "sinistra". */
  around(l, v) {
    const k = l + this.shots.length + (this.skips[l] || 0); if (!this._dir || this._dir.k !== k) this._dir = { k, d: this._around(l, v) };
    return this._dir.d;
  }
  _around(l, v) {
    const az = this.dirs(l).filter((p) => Math.hypot(p[0], p[1]) > 0.15 * norm(p)).map((p) => Math.atan2(p[1], p[0])).sort((a, b) => a - b);
    if (!az.length) return "destra";
    let gap = -1, mid = 0; az.forEach((a, i) => { const g = (i + 1 < az.length ? az[i + 1] : az[0] + 2 * Math.PI) - a; if (g > gap) { gap = g; mid = a + g / 2; } });
    const d = mid - Math.atan2(v.cam[1], v.cam[0]);
    return (Math.sin(d) >= 0) !== (this.skips[l] === 1) ? "destra" : "sinistra";      // antiorario visto dall'alto = alla destra di chi guarda il foglio
  }

  /** Obiettivo da raggiungere: preferisce cio' che e' gia' inquadrato, per far camminare meno. */
  goal(views) {
    // la richiesta resta la stessa finche' non si scatta o si salta: se cambia a ogni passo confonde
    const k = this.shots.length + JSON.stringify([this.skips, this.since, this.sheets, this.targets, this.ancora, this.attesi]); if (this._goal && this._goal.k === k && this._goal.g) return this._goal.g;
    const g = this._pick(views); this._goal = { k, g: this.seen(views).length || !g ? g : null }; return g;
  }
  _pick(views) {
    const c = this.counts(), now = new Set(this.seen(views)), few = this.few();
    const weak = this.weakLinks().map((w) => ({ ...w, key: "z" + w.b.join("") })).filter((w) => !this.skipped(w.key) && ![w.a, w.b].some((z) => z.length === 1 && (few.includes(z[0]) || this.skipped(z[0]) && isTarget(z[0]))));      // un target ancora da riprendere si chiede per nome
    const seen = this.sheets.filter((l) => c[l] > 0);
    const byNeed = (l) => c[l] + (now.has(l) ? 0 : 2.5);
    const miss = this.sheets.filter((l) => c[l] < NEED && !this.skipped(l)).sort((x, y) => byNeed(x) - byNeed(y));
    if (this.lonely()) return { kind: "nuovi" };
    if (miss.length && (now.has(miss[0]) || !weak.length || !seen.length)) return { kind: "foglio", sheet: miss[0], have: c[miss[0]] };
    if (weak.length) {
      const w = weak.sort((x, y) => (y.a.concat(y.b).some((l) => now.has(l)) - x.a.concat(x.b).some((l) => now.has(l))) || y.n - x.n)[0], [a, b] = this._near(w);
      return { kind: "legame", a, b, n: w.n, key: w.key };
    }
    if (miss.length) return { kind: "foglio", sheet: miss[0], have: c[miss[0]] };
    const T = few.filter((t) => !this.skipped(t)).sort((x, y) => now.has(y) - now.has(x) || c[y] - c[x]);         // prima quelli inquadrati, poi quelli gia' cominciati
    return T.length ? { kind: "target", target: T[0], have: c[T[0]] } : this.mancano() ? { kind: "nuovi" } : null;
  }
  _near(w) {                                                       // coppia piu' vicina tra due zone, sulla pianta
    const W = this.map(); const at = (l) => (isTarget(l) ? +l.slice(2) : LETTERS.indexOf(l)); let best = [w.a[0], w.b[0]], d = Infinity;
    for (const a of w.a) for (const b of w.b) if (Math.abs(at(a) - at(b)) < d) { d = Math.abs(at(a) - at(b)); best = [a, b]; }   // non ancora sulla pianta: lettere vicine
    d = Infinity;
    for (const a of w.a) for (const b of w.b) if (W[a] && W[b]) { const q = Math.hypot(W[a].t[0] - W[b].t[0], W[a].t[1] - W[b].t[1]); if (q < d) { d = q; best = [a, b]; } }
    return best;
  }

  /** Istruzione per cio' che si vede adesso. state: cerca | allontana | avvicina | alza | fermo | gia | finito. */
  instruction(views) {
    if (this.done()) return { state: "finito", title: this.sheets.length ? tr("Fogli completi") : tr("Target completi"), text: "" };
    const near = this.known(views), ok = this.good(views), T = this.goodT(views), all = this.seen(views), g = this.goal(views), tg = g && g.kind === "target" && g.target, nt = tg && label(tg);
    if (!all.length && g && g.kind === "nuovi") return this.ancora || !this.lonely() ? { state: "cerca", title: tr("Cerca quelli che mancano"), text: tr("Cammina piano: li riconosco da solo."), goal: g } : { state: "cerca", title: tr("Inquadra fogli e target"), text: tr("Li riconosco da solo: inquadrane almeno due insieme."), goal: g };
    if (tg && !all.length) return { state: "cerca", title: tr("Cerca il target {0}", nt), text: tr("Inquadralo insieme a un foglio o ad altri target."), goal: g };
    if (!all.length) return { state: "cerca", title: g && g.kind === "foglio" ? tr("Cerca il foglio {0}", g.sheet) : tr("Inquadra i fogli"), text: tr("Punta il telefono verso la coperta."), goal: g };
    if (!ok.length && !T.length) {
      const v = all.map((l) => views[l]);
      if (v.every((x) => x.small)) return { state: "avvicina", title: tr("Avvicinati"), text: tr("Sono troppo piccoli nella foto."), goal: g };
      if (v.some((x) => x.steep)) return { state: "alza", title: tr("Alza il telefono"), text: tr("Li stai guardando troppo di taglio."), goal: g };
      if (!near.length) return { state: "allontana", title: tr("Fai entrare qualcos'altro"), text: tr("Vedo solo il target {0}: serve anche un foglio o un altro target.", label(all.find((t) => views[t].ok) || all[0])), goal: g };
      return { state: "allontana", title: tr("Fai entrare il foglio intero"), text: tr("Fai un passo indietro."), goal: g };
    }
    if (this.gain(views, ok) > 0) {
      if (!this.useful(views).length && !T.length) return { state: "allontana", title: this.targets.length ? tr("Fai entrare qualcos'altro") : tr("Servono due fogli insieme"), text: tr("Vedo solo il {0}. Fai un passo indietro.", ok[0]), goal: g };
      const f = ok.sort().join(", "), t = T.map(label).join(", "); return { state: "fermo", title: tr("Fermo così"), text: f && t ? tr("Fogli {0}, target {1}", f, t) : f ? tr("Fogli {0}", f) : tr("Target {0}", t), goal: g };
    }
    if (g.kind === "nuovi") { const L = [...this.sheets, ...this.targets].map(label); return L.length < 2 ? { state: "allontana", title: tr("Servono due fogli insieme"), text: tr("Vedo solo il {0}. Fai un passo indietro.", L[0]), goal: g } : { state: "gia", title: tr("Cerca quelli che mancano"), text: tr("Per ora ne ho trovati {0}: {1}.", L.length, L.join(", ")), goal: g }; }
    if (g.kind === "legame") {
      const all = this.items(views), other = all.includes(g.a) ? g.b : g.a;
      return { state: "gia", title: tr("Ora {0} e {1} insieme", label(g.a), label(g.b)), text: all.includes(g.a) && all.includes(g.b) ? tr("Fai un passo di lato e inquadrali ancora.") : tr("Devono stare tutti e due nella stessa foto."), goal: g, arrow: this.toward(other, views) };
    }
    if (tg) {
      const v = views[tg]; if (!v) return { state: "gia", title: tr("Vai al target {0}", nt), text: tr("Inquadralo insieme a un foglio o ad altri target."), goal: g, arrow: this.toward(tg, views) };
      if (!v.ok) return v.small ? { state: "gia", title: tr("Avvicinati al target {0}", nt), text: tr("Tieni nella foto anche un foglio o un altro target."), goal: g, arrow: this.toward(tg, views) } : { state: "gia", title: tr("Alza il telefono"), text: tr("Stai guardando il target {0} troppo di taglio.", nt), goal: g };
      return { state: "gia", title: this.around(tg, v) === "destra" ? tr("Spostati a destra") : tr("Spostati a sinistra"), text: tr("Uno o due passi attorno al target {0}, tenendolo inquadrato.", nt), goal: g };
    }
    if (near.includes(g.sheet)) {
      if (!ok.includes(g.sheet)) return { state: "gia", title: tr("Inquadra tutto il foglio {0}", g.sheet), text: views[g.sheet].small ? tr("Avvicinati un po'.") : tr("Per ora è tagliato."), goal: g, arrow: this.toward(g.sheet, views) };
      return { state: "gia", title: this.around(g.sheet, views[g.sheet]) === "destra" ? tr("Spostati a destra") : tr("Spostati a sinistra"), text: tr("Uno o due passi attorno al foglio {0}, tenendolo inquadrato.", g.sheet), goal: g };
    }
    return { state: "gia", title: tr("Vai al foglio {0}", g.sheet), text: g.have ? tr("Mancano {0} riprese.", NEED - g.have) : tr("Non è ancora stato ripreso."), goal: g, arrow: this.toward(g.sheet, views) };
  }

  /** Coppie da misurare col metro: la piu' lunga, poi la piu' lunga tra fogli diversi da quelli. */
  pairs() {
    const W = this.map(), S = this.sheets.filter((l) => W[l]), L = S.length > 1 ? S : [...S, ...this.targets.filter((t) => W[t])], P = [];           // coi fogli la croce al centro e' piu' comoda
    L.forEach((a, i) => L.slice(i + 1).forEach((b) => P.push({ a, b, mm: norm(W[a].t.map((v, k) => v - W[b].t[k])) })));
    P.sort((x, y) => y.mm - x.mm); if (!P.length) return [];
    const second = P.slice(1).find((p) => ![P[0].a, P[0].b].includes(p.a) && ![P[0].a, P[0].b].includes(p.b)) || P[1];
    return second ? [P[0], second] : [P[0]];
  }
}

// ------------------------------------------------------------------ fogli spostati durante le foto (stesso metodo di moved.py, soglie piu' larghe)
const PHONE = { deg: 2, mm: 10, rel: 0.025, t2: 60, minMm: 20, minDeg: 3 };   // qui la distorsione dell'obiettivo non e' nota
const inverse = (A) => { const n = A.length, I = A.map((_, j) => solveScaled(A, A.map((__, i) => +(i === j)))); return I.some((c) => !c) ? null : A.map((_, i) => I.map((c) => c[i])); };
const plus = (A, B) => A.map((r, i) => r.map((v, j) => v + B[i][j])), times = (A, v) => A.map((r) => r.reduce((s, x, i) => s + x * v[i], 0));
const matOf = (p) => { const t = Math.hypot(p[0], p[1], p[2]) || 1e-12, k = [p[0] / t, p[1] / t, p[2] / t], c = Math.cos(t), s = Math.sin(t), v = 1 - c; return { R: [[c + k[0] * k[0] * v, k[0] * k[1] * v - k[2] * s, k[0] * k[2] * v + k[1] * s], [k[1] * k[0] * v + k[2] * s, c + k[1] * k[1] * v, k[1] * k[2] * v - k[0] * s], [k[2] * k[0] * v - k[1] * s, k[2] * k[1] * v + k[0] * s, c + k[2] * k[2] * v]], t: [p[3], p[4], p[5]] }; };
/** Pose con incertezza dei fogli di una foto: {lettera: {p, C, q}}; q = posa con focale +3%. */
function precise(markers, w, h, f) {
  const by = {}, big = Math.max(w, h), out = {}; for (const m of markers) { const l = letterOf(m.id); if (l) (by[l] = by[l] || []).push(m); }
  for (const l in by) {
    if (by[l].length < 4) continue;
    const g = { obj: by[l].flatMap((m) => cornersOf(m.id)), img: by[l].flatMap((m) => m.corners.map((c) => [(c.x - w / 2) / big, (c.y - h / 2) / big])) }, a = fit(g, f, null), b = a && fit(g, f * 1.03, a.p); if (!b) continue;
    const r = res(a.p, g, f), J = a.p.map((_, j) => { const d = j < 3 ? 1e-5 : 1e-3, q = [...a.p]; q[j] += d; return res(q, g, f).map((x, i) => (x - r[i]) / d); }), s = Math.max(0.6 / big, Math.sqrt(a.c / (r.length - 6)));
    const C = inverse(J.map((u) => J.map((v) => u.reduce((q, x, i) => q + x * v[i], 0) / s / s))); if (C) out[l] = { p: a.p, C, q: b.p };
  }
  return out;
}
/** Foglio che si e' mosso rispetto agli altri: {sheet, last, first, mm, deg, sure} (indici delle foto) oppure null. since: {foglio: prima foto valida}. */
function findMoved(list, since = {}) {
  const P = list.map((o, i) => Object.fromEntries(Object.entries(o || {}).filter(([l]) => i >= (since[l] || 0)))), L = [...new Set(P.flatMap(Object.keys))].sort(), R = [];
  const rel = (a, b) => mul(inv(matOf(a)), matOf(b)), diff = (A, B) => { const M = mul(B, { R: inv({ R: A.R, t: [0, 0, 0] }).R, t: [0, 0, 0] }).R; return [...rot(M), ...B.t.map((v, i) => v - A.t[i])]; };
  L.forEach((a, ia) => L.slice(ia + 1).forEach((b) => {
    const idx = P.map((o, i) => (o[a] && o[b] ? i : -1)).filter((i) => i >= 0); if (idx.length < 3) return;
    const T = idx.map((i) => rel(P[i][a].p, P[i][b].p)), far = (x) => { const d = T.map((y) => { const e = diff(x, y); return Math.hypot(300 * e[0], 300 * e[1], 300 * e[2], e[3], e[4], e[5]); }).sort((u, v) => u - v); return d[Math.floor(d.length / 2)]; }, T0 = T.reduce((m, x) => (far(x) < far(m) ? x : m));
    const D = [], W = []; for (const [n, i] of idx.entries()) {
      const xa = P[i][a], xb = P[i][b], e = diff(T0, T[n]), J = []; for (let k = 0; k < 12; k++) { const h = k % 6 < 3 ? 1e-6 : 1e-3, ya = [...xa.p], yb = [...xb.p]; (k < 6 ? ya : yb)[k % 6] += h; J.push(diff(T0, rel(ya, yb)).map((v, r) => (v - e[r]) / h)); }
      const g = diff(T0, rel(xa.q, xb.q)).map((v, r) => v - e[r]), d = norm(T[n].t), fr = (PHONE.deg / deg(1)) ** 2, ft = PHONE.mm ** 2 + (PHONE.rel * d) ** 2;
      const C = e.map((_, r) => e.map((__, c) => { let s = g[r] * g[c]; for (let u = 0; u < 6; u++) for (let v = 0; v < 6; v++) s += J[u][r] * xa.C[u][v] * J[v][c] + J[6 + u][r] * xb.C[u][v] * J[6 + v][c]; return s + (r === c ? (r < 3 ? fr : ft) : 0); }));
      const w = inverse(C); if (!w) return; D.push(e); W.push(w);
    }
    let best = { t2: 0 }; for (let k = 1; k < idx.length; k++) {
      const sum = (x) => x.reduce(plus), A = sum(W.slice(0, k)), B = sum(W.slice(k)), mean = (M, s, e) => solveScaled(M, D.slice(s, e).map((d, i) => times(W[s + i], d)).reduce((u, v) => u.map((x, i) => x + v[i]))), m1 = mean(A, 0, k), m2 = mean(B, k, idx.length), Ai = inverse(A), Bi = inverse(B); if (!m1 || !m2 || !Ai || !Bi) return;
      const m = m2.map((x, i) => x - m1[i]), z = solveScaled(plus(Ai, Bi), m); if (!z) return; const t2 = m.reduce((s, x, i) => s + x * z[i], 0);
      if (t2 > best.t2) best = { t2, lo: idx[k - 1], hi: idx[k], mm: norm(m.slice(3)), deg: deg(norm(m.slice(0, 3))) };
    }
    R.push({ a, b, idx, ...best, hit: best.t2 > PHONE.t2 && (best.mm > PHONE.minMm || best.deg > PHONE.minDeg) });
  }));
  const cand = L.map((l) => {
    const mine = R.filter((r) => r.a === l || r.b === l), hit = mine.filter((r) => r.hit).sort((x, y) => y.t2 - x.t2); if (!hit.length) return null;
    let { lo, hi } = hit[0]; const use = hit.filter((r) => { const o = Math.max(lo, r.lo) < Math.min(hi, r.hi); if (o) { lo = Math.max(lo, r.lo); hi = Math.min(hi, r.hi); } return o; }), still = mine.filter((r) => !r.hit && r.idx[0] <= lo && r.idx[r.idx.length - 1] >= hi).length;
    return { sheet: l, last: lo, first: hi, mm: hit[0].mm, deg: hit[0].deg, score: use.length - still, w: use.reduce((s, r) => s + r.t2, 0) };
  }).filter(Boolean).sort((x, y) => y.score - x.score || y.w - x.w);
  return cand.length ? { ...cand[0], sure: !(cand[1] && cand[1].score === cand[0].score) } : null;
}

// ------------------------------------------------------------------ calibrazione del telefono col foglio ChArUco
/** Vista del foglio: riquadro nell'immagine (0-1), inclinazione e posa. Con meno di 8 marker la vista non serve. */
function boardIn(markers, w, h) {
  const ms = markers.filter((m) => BCELL[m.id]); if (ms.length < 6) return {};
  const T = pose(ms.flatMap((m) => boardCorners(m.id)), ms.flatMap((m) => m.corners.map((c) => [c.x, c.y])), w, h); if (!T) return {};
  const f = 0.76 * Math.max(w, h), P = [[-BW / 2, BH / 2], [BW / 2, BH / 2], [BW / 2, -BH / 2], [-BW / 2, -BH / 2]].map(([x, y]) => { const p = T.R.map((r, i) => r[0] * x + r[1] * y + T.t[i]); return [0.5 + f * p[0] / p[2] / w, 0.5 + f * p[1] / p[2] / h]; });
  const xs = P.map((p) => p[0]), ys = P.map((p) => p[1]), n = [T.R[0][2], T.R[1][2], T.R[2][2]];
  const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  // n = verticale del foglio vista dalla camera: n[0] < 0 se la camera e' alla destra del foglio
  return { "#": { T, cam: inv(T).t, box, quad: P, side: -deg(Math.asin(Math.max(-1, Math.min(1, n[0])))), pitch: -deg(Math.asin(Math.max(-1, Math.min(1, n[1])))), n: ms.length, size: box[3] - box[1], asp: w / h, ok: ms.length >= 8 } };
}
/** Le 12 foto della calibrazione. c = dove sta il foglio (0, 0.5, 1: bordo, centro, bordo opposto), h = altezza col foglio coricato, side e pitch = inclinazione.
 *  Nove col foglio dritto, in giro orario, e tre inclinate. Simulate contro le 17 di prima: stessa precisione, e meno errore se il foglio non e' ben piano. */
const VISTE = [
  { title: "Foglio al centro", c: [0.5, 0.5], h: 0.82 },
  { title: "Foglio in alto a sinistra", c: [0, 0], h: 0.6 }, { title: "Foglio in alto", c: [0.5, 0], h: 0.6 }, { title: "Foglio in alto a destra", c: [1, 0], h: 0.6 },
  { title: "Foglio a destra", c: [1, 0.5], h: 0.6 }, { title: "Foglio in basso a destra", c: [1, 1], h: 0.6 }, { title: "Foglio in basso", c: [0.5, 1], h: 0.6 },
  { title: "Foglio in basso a sinistra", c: [0, 1], h: 0.6 }, { title: "Foglio a sinistra", c: [0, 0.5], h: 0.6 },
  { title: "Foglio visto da destra", c: [0.5, 0.5], h: 0.74, side: 28, hint: "Porta il telefono a destra" },
  { title: "Foglio visto da sinistra", c: [0.5, 0.5], h: 0.74, side: -28, hint: "Porta il telefono a sinistra" },
  { title: "Foglio visto dal tuo lato", c: [0.5, 0.5], h: 0.66, pitch: 32, hint: "Porta il telefono verso di te" },
];
const area = (q) => Math.abs(q.reduce((s, p, i) => { const n = q[(i + 1) % 4]; return s + p[0] * n[1] - n[0] * p[1]; }, 0)) / 2;
const mid = (q) => [0, 1].map((k) => (Math.min(...q.map((p) => p[k])) + Math.max(...q.map((p) => p[k]))) / 2);
const _sag = new Map();
/** Sagoma del foglio per la vista i: angoli nell'immagine (0-1) e proiezione di un punto qualunque del foglio. lying = lato lungo in orizzontale, asp = larghezza/altezza. */
function sagoma(i, lying, asp) {
  const key = [i, lying, asp.toFixed(3)].join(); if (_sag.has(key)) return _sag.get(key);
  const g = VISTE[i], rad = Math.PI / 180, s = (g.side || 0) * rad, p = -(g.pitch || 0) * rad, w = asp, h = 1, f = 0.76 * Math.max(w, h), cs = Math.cos(s), ss = Math.sin(s), cp = Math.cos(p), sp = Math.sin(p);
  // Rx(p) * Ry(s) * diag(1, -1, -1) * Rz(0 o 90)
  const M = [[cs, 0, ss], [sp * ss, cp, -sp * cs], [-cp * ss, sp, cp * cs]].map((r) => [r[0], -r[1], -r[2]]), R = lying ? M.map((r) => [r[1], -r[0], r[2]]) : M;
  const alto = lying ? g.h : Math.min(0.9, 1.25 * g.h), E = 0.03; let z = 500, u = w / 2, v = h / 2, P, q;
  for (let k = 0; k < 60; k++) {
    const t = [z * (u - w / 2) / f, z * (v - h / 2) / f, z]; P = (x, y) => { const e = R.map((r, j) => r[0] * x + r[1] * y + t[j]); return [(w / 2 + f * e[0] / e[2]) / w, (h / 2 + f * e[1] / e[2]) / h]; };
    q = [[-BW / 2, BH / 2], [BW / 2, BH / 2], [BW / 2, -BH / 2], [-BW / 2, -BH / 2]].map(([x, y]) => P(x, y));
    const lo = [0, 1].map((j) => Math.min(...q.map((a) => a[j]))), hi = [0, 1].map((j) => Math.max(...q.map((a) => a[j])));
    z *= Math.max((hi[1] - lo[1]) / alto, (hi[0] - lo[0]) / 0.9) ** 0.8; const d = g.c.map((x, j) => (x === 0 ? E - lo[j] : x === 1 ? 1 - E - hi[j] : 0.5 - (lo[j] + hi[j]) / 2)); u += 0.7 * d[0] * w; v += 0.7 * d[1] * h;
  }
  const o = { quad: q, P, area: area(q), mid: mid(q) }; _sag.set(key, o); return o;
}
class Calib {
  constructor() { this.sheets = ["#"]; this.shots = []; this.skips = {}; this.calib = true; }
  add(views, meta = {}) { const i = this.next(views); this.shots.push({ ...meta, views, i }); return 1; }
  remove(i) { this.shots.splice(i, 1); }
  known(views) { return views["#"] ? ["#"] : []; }
  good(views) { return views["#"] && views["#"].ok && views["#"].size >= 0.32 ? ["#"] : []; }
  useful(views) { return this.good(views); }
  extra() { return []; } counts() { return { "#": this.shots.length }; } weakLinks() { return []; } map() { return {}; } pairs() { return []; }
  open() { const f = new Set([...this.shots.map((s) => s.i), ...Object.keys(this.skips).map(Number)]); return VISTE.map((_, i) => i).filter((i) => !f.has(i)); }
  /** Che cosa non torna rispetto alla vista i, in ordine di importanza; k allarga le tolleranze (la foto puo' avere un altro formato dell'anteprima). */
  off(i, v, k = 1) {
    const g = VISTE[i], lying = this.lying(v), T = sagoma(i, lying, v.asp), s = Math.sqrt(area(v.quad) / T.area), m = mid(v.quad), x = v.T.R[0][0], y = v.T.R[1][0], giro = deg(Math.min(Math.atan2(Math.abs(x), Math.abs(y)), Math.atan2(Math.abs(y), Math.abs(x))));
    const S = v.side, B = v.pitch, e = 8 * (k - 1) / 0.6;
    if (s < 0.78 / k) return "vicino"; if (s > 1.28 * k) return "lontano";
    if (giro > 20 * k) return "storto";
    if (g.side ? S * Math.sign(g.side) < 15 - e || Math.abs(S) > 50 + e || Math.abs(B) > 30 + e : g.pitch ? B < 18 - e || B > 52 + e || Math.abs(S) > 20 + e : Math.hypot(S, B) > 25 + e) return "inclinazione";
    if (Math.abs(m[0] - T.mid[0]) > 0.07 * k || Math.abs(m[1] - T.mid[1]) > 0.09 * k) return "posto";
    return "";
  }
  lying(v) { return Math.abs(v.T.R[0][1]) > Math.abs(v.T.R[0][0]); }
  fits(i, v) { return !this.off(i, v, 1.6); }
  /** Richiesta soddisfatta da questa vista: prima quella mostrata, poi una qualunque ancora aperta. */
  next(views) { const v = views["#"], o = this.open(); if (!v) return -1; const i = o.find((k) => this.fits(k, v)); return i == null ? -1 : i; }
  gain(views) { return this.good(views).length && this.next(views) >= 0 ? 1 : 0; }
  goal() { const i = this.open()[0]; return i == null ? null : { ...VISTE[i], kind: "vista", i }; }
  skip(g) { this.skips[g.i] = 1; }
  done() { return !this.open().length; }
  enough() { return this.shots.length >= VISTE.length && this.corners() === 4; }
  complete() { return this.shots.length >= VISTE.length; }
  corners() { return new Set(this.shots.map((s) => VISTE[s.i] && VISTE[s.i].c).filter((q) => q && q[0] !== 0.5 && q[1] !== 0.5).map(String)).size; }
  progress() { return 1 - this.open().length / VISTE.length; }
  instruction(views) {
    const g = this.goal(); if (!g) return { state: "finito", title: tr("Calibrazione completa"), text: "" };
    const v = views["#"], t = { goal: g, text: tr("Foto {0} di {1}: {2}", VISTE.length - this.open().length + 1, VISTE.length, tr(g.title)) };
    if (!v) return { state: "cerca", title: tr("Inquadra il foglio con la scacchiera"), ...t };
    if (!v.ok) return { state: "allontana", title: tr("Fai entrare tutto il foglio"), ...t };
    const e = this.off(g.i, v);
    if (!e) return { state: "fermo", title: tr("Fermo così"), ...t };
    if (e === "vicino") return { state: "avvicina", title: tr("Avvicinati"), ...t };
    if (e === "lontano") return { state: "allontana", title: tr("Allontanati"), ...t };
    if (e === "storto") return { state: "gia", title: tr("Raddrizza il telefono"), ...t };
    if (e === "inclinazione") t.text = g.side || g.pitch ? tr("Inclinazione {0}°: ne servono circa {1}°.", Math.max(0, Math.round(g.pitch ? v.pitch : v.side * Math.sign(g.side))), 30) : tr("È inclinato di {0}°: deve essere quasi dritto.", Math.round(Math.hypot(v.side, v.pitch)));
    if (e === "inclinazione") return { state: "gia", title: g.hint ? tr(g.hint) : tr("Tieni il telefono parallelo al foglio"), ...t };
    return { state: "gia", title: tr("Porta il foglio nella sagoma"), ...t };
  }
}

// ------------------------------------------------------------------ nitidezza
/** Bordi piu' larghi del limite = foto mossa o fuori fuoco. Il limite cresce con la risoluzione. */
const sharpLimit = (w) => Math.max(4.5, 5.5 * w / 4000);
/** Coppie {senza, con} di {marker, px, tempo, iso} -> valori tipici e chi si legge meglio. Prima contano i quadrati persi (riflessi, buio),
 *  poi la nitidezza; differenze sotto il 3% dei quadrati e il 10% dei bordi non dicono niente. */
function confrontaFlash(P) {
  if (!P.length) return null;
  const med = (L) => { L = L.filter((x) => x != null).sort((a, b) => a - b); const h = L.length >> 1; return !L.length ? null : L.length % 2 ? L[h] : (L[h - 1] + L[h]) / 2; };
  const di = (k) => { const L = P.map((p) => p[k]); return { marker: L.reduce((q, x) => q + x.marker, 0), px: med(L.map((x) => x.px)), tempo: med(L.map((x) => x.tempo)), iso: med(L.map((x) => x.iso)) }; };
  const senza = di("senza"), con = di("con"), m = senza.marker ? con.marker / senza.marker : con.marker ? 2 : 1, q = senza.px && con.px ? con.px / senza.px : 1;
  return { senza, con, esito: m < 0.97 ? "senza" : m > 1.03 ? "con" : q < 0.9 ? "con" : q > 1.1 ? "senza" : "pari" };
}
const sharpness = (edge, w) => { const q = edge / sharpLimit(w); return !(q <= 1) ? "scarsa" : q <= 0.5 ? "ottima" : q <= 0.8 ? "buona" : "al limite"; };
/** Quanti millimetri copre un pixel della foto sul foglio (media sul foglio). */
const mmPerPixel = (v, w, h) => 48 / (v.side * Math.max(w, h));
/** Larghezza 10-90% dei bordi di un marker, in pixel. gray(x, y) = luminosita' interpolata. */
function edgeWidth(gray, corners) {
  const ctr = corners.reduce((s, c) => [s[0] + c.x / 4, s[1] + c.y / 4], [0, 0]), ws = [];
  for (let i = 0; i < 4; i++) {
    const a = corners[i], b = corners[(i + 1) % 4], L = Math.hypot(b.x - a.x, b.y - a.y), r = Math.min(12, Math.max(2, 0.45 * L / 6));
    let n = [(b.y - a.y) / L, -(b.x - a.x) / L]; if (n[0] * ((a.x + b.x) / 2 - ctr[0]) + n[1] * ((a.y + b.y) / 2 - ctr[1]) < 0) n = [-n[0], -n[1]];
    for (const s of [0.3, 0.5, 0.7]) {
      const p = []; for (let t = -r; t <= r; t += 0.2) p.push(gray(a.x + s * (b.x - a.x) + t * n[0], a.y + s * (b.y - a.y) + t * n[1]));
      const q = Math.floor(p.length / 5), med = (x) => [...x].sort((u, v) => u - v)[Math.floor(x.length / 2)], lo = med(p.slice(0, q)), hi = med(p.slice(-q));
      if (hi - lo < 25) continue;
      const i1 = p.findIndex((v) => v > lo + 0.1 * (hi - lo)), i2 = p.findIndex((v) => v > lo + 0.9 * (hi - lo)); if (i2 > i1) ws.push((i2 - i1) * 0.2);
    }
  }
  ws.sort((x, y) => x - y);
  return ws.length ? ws[Math.floor(ws.length / 2)] : Infinity;
}

// ------------------------------------------------------------------ stampa controllata con una foto: la carta A4 (210 x 297) fa da metro
/** Pixel <-> millimetri del foglio: omografia dai punti P (mm) ai punti Q (pixel). */
function omografia(P, Q, w, h) {
  const k = Math.max(w, h) / 2, A = Array.from({ length: 8 }, () => Array(8).fill(0)), b = Array(8).fill(0), add = (r, v) => { for (let i = 0; i < 8; i++) { b[i] += r[i] * v; for (let j = 0; j < 8; j++) A[i][j] += r[i] * r[j]; } };
  P.forEach(([X, Y], i) => { const x = X / 100, y = Y / 100, u = (Q[i][0] - w / 2) / k, v = (Q[i][1] - h / 2) / k; add([x, y, 1, 0, 0, 0, -u * x, -u * y], u); add([0, 0, 0, x, y, 1, -v * x, -v * y], v); });
  const H = solve(A, b); if (!H) return null;
  return {
    px: (X, Y) => { const x = X / 100, y = Y / 100, d = H[6] * x + H[7] * y + 1; return [(H[0] * x + H[1] * y + H[2]) / d * k + w / 2, (H[3] * x + H[4] * y + H[5]) / d * k + h / 2]; },
    mm: (a, c) => { const u = (a - w / 2) / k, v = (c - h / 2) / k, m = [[H[0] - u * H[6], H[1] - u * H[7]], [H[3] - v * H[6], H[4] - v * H[7]]], e = u - H[2], f = v - H[5], D = m[0][0] * m[1][1] - m[0][1] * m[1][0]; return [100 * (e * m[1][1] - f * m[0][1]) / D, 100 * (m[0][0] * f - m[1][0] * e) / D]; },
  };
}
const medio = (L) => { L = [...L].sort((a, b) => a - b); const n = L.length; return n ? (L[(n - 1) >> 1] + L[n >> 1]) / 2 : NaN; };
/** Retta y = a + b x che ignora i punti fuori posto; {a, b, rms, n}. */
function retta(P) {
  let L = P, r = null;
  for (let g = 0; g < 4 && L.length >= 3; g++) {
    const n = L.length, mx = L.reduce((s, p) => s + p[0], 0) / n, my = L.reduce((s, p) => s + p[1], 0) / n, b = L.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0) / (L.reduce((s, p) => s + (p[0] - mx) ** 2, 0) || 1), a = my - b * mx;
    r = { a, b, n, rms: Math.sqrt(L.reduce((s, p) => s + (p[1] - a - b * p[0]) ** 2, 0) / n) };
    const d = P.map((p) => Math.abs(p[1] - a - b * p[0])), lim = Math.max(3 * 1.48 * medio(d), 1e-3); L = P.filter((_, i) => d[i] <= lim);
  }
  return r;
}
/** Come retta(), quando molti punti sono sbagliati (piano a disegni): tiene la retta con cui vanno d'accordo in piu'. onda: scarto dei punti vicini, cioe' carta non piana. */
function rettaForte(P, tol = 0.35) {
  let B = null; for (let i = 0; i < P.length; i++) for (let j = i + 5; j < P.length; j++) { const b = (P[j][1] - P[i][1]) / (P[j][0] - P[i][0]), a = P[i][1] - b * P[i][0]; if (Math.abs(b) > 0.02) continue; const L = P.filter((p) => Math.abs(p[1] - a - b * p[0]) < tol); if (!B || L.length > B.length) B = L; }
  const r = B && retta(B); if (!r) return null; const V = P.map((p) => p[1] - r.a - r.b * p[0]).filter((d) => Math.abs(d) < 4); r.buoni = B.length; r.onda = Math.sqrt(V.reduce((q, d) => q + d * d, 0) / V.length); return r;
}
/** Dove una fila di luminosita' attraversa la mezza via tra i due livelli alle estremita'; null se non c'e' contrasto. */
function salto(v, n, minimo = 40) {
  const a = medio(v.slice(0, n)), b = medio(v.slice(-n)); if (Math.abs(a - b) < minimo) return null;
  const m = (a + b) / 2, s = Math.sign(b - a); for (let i = 1; i < v.length; i++) if ((v[i] - m) * s >= 0) return { i: i - 1 + (m - v[i - 1]) / (v[i] - v[i - 1] || 1), a, b };
  return null;
}
/** Primo bordo della carta andando verso l'esterno. Il piano puo' avere disegni: il livello "fuori" si legge subito oltre il bordo. */
function orlo(v, mm) {
  const a = medio(v.slice(0, mm(5))), i0 = v.findIndex((x) => x < 0.8 * a); if (!(a > 60) || i0 < 1 || v[mm(1)] < 0.8 * a) return null;
  const b = medio(v.slice(i0 + mm(1.2), i0 + mm(2.6))); if (!(a - b > 40) || b > 0.68 * a) return null;
  const m = (a + b) / 2; for (let i = Math.max(1, i0 - mm(1)); i < Math.min(v.length, i0 + mm(2)); i++) if (v[i] <= m) return i - 1 + (v[i - 1] - m) / (v[i - 1] - v[i] || 1);
  return null;
}
const CARTA = [210, 297];
/** Quanto misura davvero un millimetro stampato, da una foto di un foglio A-R intero su un piano scuro.
 *  gray(x, y): luminosita' a piena risoluzione; markers: angoli in quei pixel.
 *  -> {foglio, x, y (scala sul lato corto e lungo), alone, liscio (mm)} oppure {errore: "foglio" | "tagliato" | "chiaro" | "storto"}. */
function carta(gray, markers, w, h) {
  const by = {}; for (const m of markers) { const l = letterOf(m.id); if (l) (by[l] = by[l] || []).push(m); }
  const l = Object.keys(by).sort((a, b) => by[b].length - by[a].length)[0], visti = by[l]; if (!visti || visti.length < 4) return { errore: "foglio" };
  const cen = (m) => CENTERS[m.id % 6], ang = (m, q) => { const [x, y] = cen(m); return [[x - q, y + q], [x + q, y + q], [x + q, y - q], [x - q, y - q]]; };
  const base = LETTERS.indexOf(l) * 6, ms = [0, 1, 2, 3, 4, 5].map((k) => ({ id: base + k }));      // uno o due sfuggiti al riconoscimento si ritrovano dal posto
  let H = omografia(visti.flatMap((m) => ang(m, HALF)), visti.flatMap((m) => m.corners.map((c) => [c.x, c.y])), w, h), alone = 0; if (!H) return { errore: "foglio" };
  for (const [x, y] of [[-105, 148.5], [105, 148.5], [105, -148.5], [-105, -148.5]]) { const p = H.px(x * 1.06, y * 1.05); if (!(p[0] > 2 && p[1] > 2 && p[0] < w - 3 && p[1] < h - 3)) return { errore: "tagliato" }; }
  // angoli dei marker rifatti sui lati, allo stesso mezzo livello che si usa per la carta: cosi' l'alone del bianco e' lo stesso e si toglie
  const passo = 0.12, lato = (m, i) => {
    const [cx, cy] = cen(m), o = [[0, 1], [1, 0], [0, -1], [-1, 0]][i], P = [];
    for (let t = -18; t <= 18; t += 3) { const v = []; for (let r = -3; r <= 3; r += passo) { const p = H.px(cx + o[0] * (HALF + r) + o[1] * t, cy + o[1] * (HALF + r) + o[0] * t); v.push(gray(p[0], p[1])); } const s = salto(v, 8); if (s) P.push([t, HALF - 3 + s.i * passo]); }
    return P.length >= 7 ? retta(P) : null;
  };
  for (let giro = 0; giro < 3; giro++) {
    const Pm = [], Qp = [], L = [];
    for (const m of ms) {
      const q = [0, 1, 2, 3].map((i) => lato(m, i)); if (q.some((r) => !r)) continue; const [cx, cy] = cen(m), [s, d, g, c] = q;       // sopra, destra, sotto, sinistra
      const inc = (or, ve, so, sv) => { let x = sv * ve.a, y = so * or.a; for (let k = 0; k < 3; k++) { y = so * (or.a + or.b * so * x); x = sv * (ve.a + ve.b * sv * y); } return [x, y]; };
      const K = [inc(s, c, 1, -1), inc(s, d, 1, 1), inc(g, d, -1, 1), inc(g, c, -1, -1)];
      K.forEach(([x, y]) => Qp.push(H.px(cx + x, cy + y))); Pm.push(m); L.push((s.a + g.a + d.a + c.a) / 2);
    }
    if (Pm.length < 5) return { errore: "foglio" };
    for (let k = 0; k < 6; k++) {
      const N = omografia(Pm.flatMap((m) => ang(m, HALF - alone)), Qp, w, h); if (!N) return { errore: "foglio" }; H = N;
      const lati = Pm.map((_, i) => { const q = Qp.slice(4 * i, 4 * i + 4).map((p) => H.mm(...p)); return q.reduce((s, p, j) => s + Math.hypot(p[0] - q[(j + 1) % 4][0], p[1] - q[(j + 1) % 4][1]) / 4, 0); });
      alone = Math.max(-0.6, Math.min(1.2, HALF - medio(lati) / 2));
    }
  }
  const bordi = [], larghi = [105, 148.5]; let chiari = 0, tutti = 0; const onda = [];
  for (const [a, s] of [[0, 1], [0, -1], [1, 1], [1, -1]]) {
    const P = [], T = larghi[1 - a] * 0.84;
    for (let i = 0; i < 29; i++) {
      const t = -T + 2 * T * i / 28, v = []; for (let r = -13; r <= 13; r += passo) { const e = s * (larghi[a] + r), p = a ? H.px(t, e) : H.px(e, t); v.push(gray(p[0], p[1])); }
      const q = orlo(v, (z) => Math.round(z / passo)); tutti++; if (q == null) { chiari++; continue; } P.push([t, larghi[a] - 13 + q * passo]);
    }
    if (P.length < 13) return { errore: "chiaro" }; const r = rettaForte(P); if (!r || r.buoni < 10) return { errore: P.length > 22 ? "storto" : "chiaro" }; if (r.buoni < 0.5 * P.length) return { errore: "storto" }; onda.push(r.onda); bordi.push(r.a);
  }
  const x = CARTA[0] / (bordi[0] + bordi[1] - 2 * alone), y = CARTA[1] / (bordi[2] + bordi[3] - 2 * alone), v3 = (v) => Math.round(v * 1e5) / 1e5;
  if (Math.abs(x / y - 1) > 0.012 || medio(onda) > 0.8) return { errore: "storto" };
  return { foglio: l, x: v3(x), y: v3(y), alone: v3(alone), liscio: Math.round(100 * medio(onda)) / 100, chiari: Math.round(100 * chiari / tutti) };
}
const CARTA_FOTO = 3, CARTA_PASSO = 90;     // foto da fare, e di quanti mm deve spostarsi il telefono tra una e l'altra
/** Che cosa dire a chi inquadra il foglio per il controllo della stampa. fatte: posizioni del telefono nelle foto gia' prese. */
function guidaCarta(views, fatte, w, h) {
  const l = Object.keys(views).filter((k) => !isTarget(k)).sort((a, b) => views[b].n - views[a].n)[0], v = views[l], text = tr("Foto {0} di {1}", fatte.length + 1, CARTA_FOTO);
  if (!v) return { state: "cerca", title: tr("Inquadra il foglio dall'alto"), text, l: null };
  const L = Math.max(w, h), dentro = [[-105, 148.5], [105, 148.5], [105, -148.5], [-105, -148.5]].every(([x, y]) => { const p = v.T.R.map((q, i) => 1.05 * (q[0] * x + q[1] * y) + v.T.t[i]); return Math.abs(p[0] / p[2]) * 0.76 * L < 0.49 * w && Math.abs(p[1] / p[2]) * 0.76 * L < 0.49 * h; });
  if (v.n < 4 || !dentro) return { state: "gia", title: tr("Fai entrare tutto il foglio"), text, l };
  if (v.cam[2] < 550) return { state: "allontana", title: tr("Allontanati"), text, l }; if (v.cam[2] > 1400) return { state: "avvicina", title: tr("Avvicinati"), text, l };
  if (v.tilt > 20) return { state: "gia", title: tr("Mettiti proprio sopra il foglio"), text: tr("È inclinato di {0}°: deve essere quasi dritto.", Math.round(v.tilt)), l };
  if (fatte.some((c) => Math.hypot(...c.map((q, i) => q - v.cam[i])) < CARTA_PASSO)) return { state: "gia", title: tr("Sposta il telefono di un palmo"), text, l };
  return { state: "fermo", title: tr("Fermo così"), text, l };
}
/** Le foto della carta messe insieme -> come stampa(): lungo e corto sono quanto misurerebbero i due assi. */
function stampaDaFoto(L) {
  const giro = (k) => Math.max(...L.map((r) => r[k])) - Math.min(...L.map((r) => r[k])), x = medio(L.map((r) => r.x)), y = medio(L.map((r) => r.y)), d1 = (v) => Math.round(10 * v) / 10;
  if (giro("x") > 0.009 || giro("y") > 0.009 || Math.abs(x / y - 1) > 0.008) return { errore: "discordi" };
  const via = Math.max(Math.abs(x - 1), Math.abs(y - 1)), [N, K] = FOGLIO.assi;
  return { esito: via <= 0.0025 ? "ok" : via <= 0.01 ? "corretta" : "diversa", metodo: "foto", lungo: d1(N * y), corto: d1(K * x), foto: L };
}

// ------------------------------------------------------------------ file: JPEG, EXIF, ZIP
/** {w, h, exif, sof} dai marcatori JPEG: dimensioni vere del file, prima di ogni rotazione. */
function jpegInfo(u8) {
  if (u8[0] !== 0xff || u8[1] !== 0xd8) return null;
  let i = 2, exif = false;
  while (i + 9 < u8.length) {
    if (u8[i] !== 0xff) return null;
    const m = u8[i + 1]; if (m === 0xff) { i++; continue; }
    const len = (u8[i + 2] << 8) | u8[i + 3];
    if (m === 0xe1 && u8[i + 4] === 0x45 && u8[i + 5] === 0x78 && u8[i + 6] === 0x69 && u8[i + 7] === 0x66) exif = true;
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { h: (u8[i + 5] << 8) | u8[i + 6], w: (u8[i + 7] << 8) | u8[i + 8], exif };
    i += 2 + len;
  }
  return null;
}
/** Dati EXIF che dicono con che cosa e' stata fatta la foto; {} se il telefono li ha tolti. */
function qualitaJpeg(u8) {                  // qualita' 1-100 ricavata dalla tabella di compressione della luminosita' (scala della libreria IJG)
  for (let i = 2; i + 4 < u8.length && u8[i] === 0xff && u8[i + 1] !== 0xda; i += 2 + ((u8[i + 2] << 8) | u8[i + 3])) if (u8[i + 1] === 0xdb && !(u8[i + 4] & 15)) {
    const b = u8[i + 4] >> 4 ? 2 : 1; let t = 0; for (let k = 0; k < 64; k++) t += b === 2 ? (u8[i + 5 + 2 * k] << 8) | u8[i + 6 + 2 * k] : u8[i + 5 + k];
    const S = 100 * t / 3688; return Math.round(Math.max(1, Math.min(100, S <= 100 ? (200 - S) / 2 : 5000 / S)));
  }
  return null;
}
function readExif(u8) {
  let i = 2; const out = {};
  try {
    while (i + 9 < u8.length && u8[i] === 0xff && u8[i + 1] !== 0xda) {
      const len = (u8[i + 2] << 8) | u8[i + 3];
      if (u8[i + 1] === 0xe1 && String.fromCharCode(...u8.slice(i + 4, i + 8)) === "Exif") {
        const d = new DataView(u8.buffer, u8.byteOffset + i + 10, len - 8), le = d.getUint16(0) === 0x4949, u16 = (p) => d.getUint16(p, le), u32 = (p) => d.getUint32(p, le);
        const ifd = (p) => { const r = {}; for (let k = 0, n = u16(p); k < n; k++) { const e = p + 2 + 12 * k, t = u16(e + 2), c = u32(e + 4), size = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 }[t] || 1, at = size * c > 4 ? u32(e + 8) : e + 8;
          r[u16(e)] = t === 2 ? new TextDecoder().decode(new Uint8Array(d.buffer, d.byteOffset + at, c)).replace(/\0.*$/s, "").trim() : t === 3 ? u16(at) : t === 4 ? u32(at) : t === 5 ? u32(at) / (u32(at + 4) || 1) : t === 10 ? d.getInt32(at, le) / (d.getInt32(at + 4, le) || 1) : null; } return r; };
        const a = ifd(u32(4)), b = a[34665] ? ifd(a[34665]) : {}, put = (k, v) => { if (v != null && v !== "" && v !== 0) out[k] = v; };
        put("make", a[271]); put("model", a[272]); put("software", a[305]); put("lens", b[42036]); put("focal", b[37386]); put("f35", b[41989]); put("zoom", b[41988]); put("exposure", b[33434]); put("iso", b[34855]); put("apertura", b[33437]); put("distanza", b[37382]); put("correzione", b[37380]); if (b[41987] === 1) out.bianco = "manuale"; if (b[37385] & 1) out.flash = true;
        return out;
      }
      i += 2 + len;
    }
  } catch { /* dati rovinati: come se non ci fossero */ }
  return out;
}
/** Segmento EXIF con marca, modello e data, per le foto che il browser consegna senza. */
function exifSegment(make, model, date) {
  const asc = (s) => { const b = [...s.normalize("NFD").replace(/[^\x20-\x7e]/g, "")].map((c) => c.charCodeAt(0)); b.push(0); return b; };
  const tags = [[0x010f, asc(make)], [0x0110, asc(model)], [0x0132, asc(date)]], b = [];
  const u16 = (v) => b.push(v >> 8 & 255, v & 255), u32 = (v) => b.push(v >>> 24, v >> 16 & 255, v >> 8 & 255, v & 255);
  b.push(0x4d, 0x4d); u16(42); u32(8); u16(tags.length);
  let off = 8 + 2 + 12 * tags.length + 4;
  for (const [t, v] of tags) { u16(t); u16(2); u32(v.length); if (v.length <= 4) b.push(...v, ...Array(4 - v.length).fill(0)); else { u32(off); off += v.length; } }
  u32(0); for (const [, v] of tags) if (v.length > 4) b.push(...v);
  const n = b.length + 8;
  return new Uint8Array([0xff, 0xe1, n >> 8, n & 255, 0x45, 0x78, 0x69, 0x66, 0, 0, ...b]);
}
const CRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[i] = c >>> 0; } return t; })();
const crc32 = (u8) => { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
/** Archivio ZIP senza compressione (le foto sono gia' compresse). files: [{name, blob}]. Legge un file alla volta. */
async function zip(files, onStep = () => {}) {
  const parts = [], dir = []; let off = 0; const enc = new TextEncoder();
  const now = new Date(), time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1), day = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const head = (sig, f, extra) => {
    const b = new Uint8Array((extra ? 46 : 30) + f.n.length), d = new DataView(b.buffer); let p = 0; const s = (v) => { d.setUint16(p, v, true); p += 2; }, l = (v) => { d.setUint32(p, v, true); p += 4; };
    l(sig); if (extra) s(20); s(20); s(0x0800); s(0); s(time); s(day); l(f.crc); l(f.size); l(f.size); s(f.n.length); s(0); if (extra) { s(0); s(0); s(0); l(0); l(f.off); } b.set(f.n, p); return b;
  };
  for (const [i, x] of files.entries()) {
    const u8 = new Uint8Array(await x.blob.arrayBuffer()), f = { n: enc.encode(x.name), crc: crc32(u8), size: u8.length, off }, h = head(0x04034b50, f, false);
    parts.push(h, x.blob); off += h.length + f.size; dir.push(head(0x02014b50, f, true)); onStep((i + 1) / files.length);
  }
  const size = dir.reduce((s, b) => s + b.length, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...dir, e.buffer], { type: "application/zip" });
}
/** "12,5" cm, "1250" mm... -> mm, oppure null. */
function toMm(text, unit) { const v = parseFloat(String(text).trim().replace(",", ".")); const mm = v * { mm: 1, cm: 10, m: 1000 }[unit]; return isFinite(mm) && mm >= 100 && mm <= 50000 ? Math.round(mm * 10) / 10 : null; }
/** "A-I", "A,B,D", "ABD" -> lettere. */
function parseSheets(s) {
  const out = new Set();
  for (const p of String(s || "").toUpperCase().split(/[,; ]+/).filter(Boolean)) {
    const r = p.match(/^([A-R])-([A-R])$/);
    if (r) { const [i, j] = [LETTERS.indexOf(r[1]), LETTERS.indexOf(r[2])].sort((a, b) => a - b); LETTERS.slice(i, j + 1).forEach((l) => out.add(l)); }
    else [...p].filter((c) => LETTERS.includes(c)).forEach((c) => out.add(c));
  }
  return [...out].sort();
}

G.Core = { FOGLIO, stampa, conTessera, carta, stampaDaFoto, guidaCarta, CARTA_FOTO, tipoLente, qualitaJpeg, omografia, medio, isTarget, label, sideOf, byName, sagoma, BW, BH, sharpLimit, sharpness, confrontaFlash, mmPerPixel, PHONE, precise, findMoved, Calib, VISTE, boardIn, boardCorners, focal, eq, lensType, lensProblem, pickCamera, readExif, LETTERS, NEED, MIN, STILL, letterOf, cornersOf, pose, sheetsIn, speed, Survey, edgeWidth, jpegInfo, exifSegment, crc32, zip, toMm, parseSheets, mul, inv };
if (typeof module !== "undefined") module.exports = G.Core;
})(typeof self !== "undefined" ? self : globalThis);
