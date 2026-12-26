/* Riconoscimento dei marker, in un processo a parte per non bloccare l'anteprima. */
"use strict";
if (typeof importScripts === "function") importScripts("lib/cv.js", "lib/aruco.js", "lib/aruco_4x4_1000.js");
const _AR = typeof AR !== "undefined" ? AR : require("./lib/aruco.js").AR;
if (typeof importScripts !== "function") { globalThis.AR = _AR; require("./lib/aruco_4x4_1000.js"); }
// DICT_4X4_250 di OpenCV = i primi 250 codici del dizionario da 1000
const _d = _AR.DICTIONARIES.ARUCO_4X4_1000;
_AR.DICTIONARIES.T2D = { nBits: _d.nBits, tau: 3, codeList: _d.codeList.slice(0, 250) };
const _det = new _AR.Detector({ dictionaryName: "T2D", maxHammingDistance: 1 });
/** Marker del rilievo (ID 0-218) e del foglio di calibrazione (219-249), ognuno una volta sola. */
function detect(img) {
  const ms = _det.detectImage(img.width, img.height, img.data).filter((m) => m.id < 250), n = {};
  ms.forEach((m) => { n[m.id] = (n[m.id] || 0) + 1; });
  return ms.filter((m) => n[m.id] === 1).map((m) => ({ id: m.id, corners: m.corners.map((c) => ({ x: c.x, y: c.y })) }));
}
if (typeof importScripts === "function") self.onmessage = (e) => { const t = performance.now(); let markers = []; try { markers = detect(e.data.img); } catch (x) { console.error(x); } self.postMessage({ k: e.data.k, markers, ms: performance.now() - t }); };
else module.exports = { detect };
