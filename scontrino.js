/* ==========================================================================
   Lettura dello scontrino: testo riconosciuto dalla foto -> importo, data, esercente.
   Pensato per i "documenti commerciali" italiani (TOTALE COMPLESSIVO, IMPORTO PAGATO…).
   ========================================================================== */
"use strict";

const SCONTRINO = (() => {
  // importo con 2 decimali, anche con spazi o lettere lette male (O al posto di 0)
  const AMOUNT = /(\d{1,3}(?:[.\s]\d{3})*|\d+)\s?[,.]\s?(\d{2})(?!\d)/g;
  const fixOcr = s => s.replace(/(?<=\d)[oO](?=\d|\b)/g, "0").replace(/(?<=\d)[lI|](?=\d)/g, "1");
  const toNum = (int, dec) => parseFloat(int.replace(/[.\s]/g, "") + "." + dec);

  // parole che indicano la riga del totale, dalla più affidabile
  const TOTAL_KEYS = [
    /totale\s*complessivo/i, /importo\s*pagato/i, /totale\s*(?:euro|eur|€)/i, /tot(?:ale)?\.?\s*da\s*pagare/i,
    /pagamento\s*(?:elettronico|carta|bancomat|pos)/i, /(?<!sub)(?<!sub\s)totale/i, /\btot\b/i,
  ];
  const NOT_TOTAL = /(sub\s?totale|iva|imponibile|resto|sconto|risparmio|punti|aliquota|di cui)/i;

  function amountsIn(line) {
    const out = []; let m; AMOUNT.lastIndex = 0;
    while ((m = AMOUNT.exec(line))) out.push(toNum(m[1], m[2]));
    return out;
  }

  function findTotal(lines) {
    for (const key of TOTAL_KEYS) {
      for (let i = 0; i < lines.length; i++) {
        if (!key.test(lines[i]) || NOT_TOTAL.test(lines[i])) continue;
        // importo sulla stessa riga, altrimenti su quella successiva
        const here = amountsIn(lines[i]);
        if (here.length) return here[here.length - 1];
        const next = lines[i + 1] ? amountsIn(lines[i + 1]) : [];
        if (next.length) return next[next.length - 1];
      }
    }
    // ripiego: l'importo più ricorrente tra i più alti (spesso compare 2-3 volte: totale, pagato, carta)
    const all = lines.filter(l => !NOT_TOTAL.test(l)).flatMap(amountsIn).filter(n => n > 0 && n < 10000);
    if (!all.length) return null;
    const count = {}; all.forEach(n => count[n] = (count[n] || 0) + 1);
    const repeated = Object.keys(count).map(Number).filter(n => count[n] > 1);
    return repeated.length ? Math.max(...repeated) : Math.max(...all);
  }

  function findDate(text, today) {
    const re = /\b(\d{1,2})\s?[\/\-.]\s?(\d{1,2})\s?[\/\-.]\s?(\d{4}|\d{2})\b/g;
    let m; const found = [];
    while ((m = re.exec(text))) {
      let [, d, mo, y] = m.map(Number);
      if (y < 100) y += 2000;
      if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 2015) continue;
      const iso = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      if (iso <= today) found.push(iso);
    }
    return found.length ? found.sort().reverse()[0] : null;
  }

  const SKIP_NAME = /(documento|commerciale|scontrino|fiscale|vendita|prestazione|p\.?\s?iva|partita|c\.?\s?f\.?|tel|via |viale|piazza|corso|www|http|cassa|operatore|descrizione|prezzo|benvenut|grazie|^\W*$)/i;
  function findMerchant(lines) {
    for (const l of lines.slice(0, 6)) {
      const clean = l.replace(/[^\p{L}\p{N}&'.\- ]/gu, " ").replace(/\s+/g, " ").trim();
      const letters = (clean.match(/\p{L}/gu) || []).length;
      if (letters >= 3 && letters / clean.replace(/ /g, "").length > 0.6 && !SKIP_NAME.test(clean)) {
        // Esselunga SPA -> Esselunga
        return clean.replace(/\b\d{3,}\b/g, " ").replace(/\b(s\.?p\.?a\.?|s\.?r\.?l\.?|s\.?n\.?c\.?|s\.?a\.?s\.?)\b\.?/gi, "").trim()
          .toLowerCase().replace(/(^|\s)\p{L}/gu, c => c.toUpperCase());
      }
    }
    return null;
  }

  function parse(text, today) {
    const fixed = fixOcr(text || "");
    const lines = fixed.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    return { amount: findTotal(lines), date: findDate(fixed, today || new Date().toISOString().slice(0, 10)),
      merchant: findMerchant(lines), text: fixed };
  }

  // Foto -> immagine più leggibile: ridimensionata, in scala di grigi, con più contrasto
  async function prepare(file) {
    const img = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    const ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0, c.width, c.height);
    const px = ctx.getImageData(0, 0, c.width, c.height); const d = px.data;
    for (let i = 0; i < d.length; i += 4) {
      const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      const v = Math.max(0, Math.min(255, (g - 128) * 1.6 + 140));
      d[i] = d[i + 1] = d[i + 2] = v;
    }
    ctx.putImageData(px, 0, 0);
    return c;
  }

  let libLoading;
  function loadLib() {
    if (window.Tesseract) return Promise.resolve();
    libLoading = libLoading || new Promise((ok, ko) => {
      const s = document.createElement("script");
      s.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
      s.onload = ok; s.onerror = () => { libLoading = null; ko(new Error("Serve internet la prima volta per scaricare il lettore di scontrini")); };
      document.head.appendChild(s);
    });
    return libLoading;
  }

  // Legge la foto sul telefono (niente viene inviato altrove) e restituisce i dati trovati
  async function read(file, onProgress) {
    await loadLib();
    onProgress && onProgress("Preparo la foto…");
    const canvas = await prepare(file);
    const worker = await Tesseract.createWorker("ita", 1, {
      logger: m => { if (m.status === "recognizing text" && onProgress) onProgress(`Leggo lo scontrino… ${Math.round(m.progress * 100)}%`); },
    });
    try {
      const { data } = await worker.recognize(canvas);
      return parse(data.text);
    } finally {
      await worker.terminate();
    }
  }

  /* ---------- righe dei prodotti (lista della spesa: prezzi Alì / Famila) ----------
     Funziona con il testo riga per riga (lettore del telefono) e anche con il testo copiato
     dal «Testo dal vivo» dell'iPhone, che a volte mette prima tutti i nomi e poi tutti i prezzi. */
  const PRICE_END = /(-?\s?\d{1,4}\s?[,.]\s?\d{2})\s*[€]?\s*$/;
  const IVA_END = /\s+(?:[A-Z]{1,2}[\s_]?)?\d{1,2}(?:[,.]\d)?\s*[%38x]?\s*$/i;
  const QTY = /^(\d{1,3})\s*[xX×*]\s*(\d{1,4}[,.]\d{2})\s*$/;
  const KG = /(\d+[,.]\d{2,3})\s*kg\s*[xX×*]\s*(\d+[,.]\d{2})/i;
  const DISCOUNT = /(sconto|promo|offerta|risparmi|taglio prezzo|carta fedelt|-\s?\d+[,.]\d{2}\s*$)/i;
  const BAG = /(sacc|shopper|borsa|busta|sacchett)/i;
  const START = /(descrizione|prezzo\s*\(|saldo punti iniziale)/i;
  const STOP = /(subtotale|totale\s*complessivo|totale\s*euro|^totale\b)/i;
  const NOISE = /(codice card|saldo punti|articoli\b|punti spesa|documento commerciale|di vendita|partita iva|^iva\b|^prezzo)/i;
  const num = t => parseFloat(String(t).replace(/\s/g, "").replace(",", "."));
  // supermercato: dal nome o dalla partita IVA (anche letta con una o due cifre sbagliate)
  const near = (a, b) => a.length === b.length && [...a].filter((c, i) => c !== b[i]).length <= 2;
  const storeOf = t => {
    if (/famila|unicomm/i.test(t)) return "Famila";
    if (/\bal[iìí]['’`]?\s*s\.?p\.?a|^\s*al[iìí]['’`]?\b/im.test(t)) return "Alì";
    for (const m of t.match(/\d{11}/g) || []) { if (near(m, "01274580248")) return "Famila"; if (near(m, "00348980285")) return "Alì"; }
    return null;
  };
  function dayOf(t, today) {
    const ms = [...t.matchAll(/\b(\d{2})[.\-\/](\d{2})[.\-\/](\d{2}|\d{4})\b/g)];
    for (const m of ms.reverse()) {
      const y = m[3].length === 2 ? "20" + m[3] : m[3], d = `${y}-${m[2]}-${m[1]}`;
      if (+m[2] >= 1 && +m[2] <= 12 && +m[1] >= 1 && +m[1] <= 31 && +y >= 2020 && d <= (today || "9999")) return d;
    }
    return today || null;
  }
  // via sporcizia del bordo letta come testo («3 YOG.BIANCO…», «° MULLER…»)
  function cleanName(n) { return n.replace(/\s+(?:[A-Za-z]{1,2}[_\s]?)?\d{1,2}[,.:]\d{1,2}\s*[%38]?(?:\s.*)?$/, "").replace(/^(?:[^A-Za-z]{1,3}\s+)+/, "").replace(/^[^A-Za-z0-9]+/, "").replace(/\s{2,}/g, " ").trim(); }
  const IVA_AS_PRICE = /(?<![\d,.])(?:4|5|10|22)[,.]0\d\s*$/;   // «22,0%» letto «22,08»: è l'IVA, il prezzo non è stato letto
  function items(text, today) {
    const lines = fixOcr(String(text || "")).split(/\r?\n/).map(l => l.replace(/[|‘’'“”"°«»]+\s*$/, "").trim()).filter(Boolean);
    let a = lines.findIndex(l => START.test(l));
    if (a < 0) a = Math.max(0, lines.findIndex(l => PRICE_END.test(l) && /[A-Za-z]{4}/.test(l.replace(PRICE_END, ""))) - 1);   // intestazione non letta: si parte dalla prima riga con un prezzo
    let b = lines.findIndex((l, i) => i > a && STOP.test(l)); if (b < 0) b = lines.length;
    const body = lines.slice(a + 1, b).filter(l => !NOISE.test(l));
    const total = findTotal(lines);
    const rows = [];
    let pendQty = null;
    const priced = body.filter(l => PRICE_END.test(l) && !QTY.test(l)).length;
    const named = body.filter(l => /[A-Za-z]{3}/.test(l)).length;
    if (named && priced / named < 0.4) {
      // testo a colonne: prima i nomi, poi i prezzi (nello stesso ordine)
      const names = body.filter(l => /[A-Za-z]{3}/.test(l.replace(IVA_END, "")) && !DISCOUNT.test(l)).map(l => cleanName(l.replace(PRICE_END, "").replace(IVA_END, "")));
      const prices = body.filter(l => /^\s*-?\s?\d{1,4}\s?[,.]\s?\d{2}\s*$/.test(l)).map(num);
      names.forEach((n, i) => { if (prices[i] != null) rows.push({ name: n, price: prices[i], qty: 1 }); });
    } else {
      for (const raw of body) {
        const q = raw.match(QTY); if (q) { pendQty = { n: +q[1], unit: num(q[2]) }; continue; }
        const kg = raw.match(KG); if (kg && rows.length && !PRICE_END.test(raw.replace(KG, ""))) { const r = rows[rows.length - 1]; r.kg = num(kg[1]); r.perKg = num(kg[2]); continue; }
        const m = raw.match(PRICE_END);
        if (!m) { if (/[A-Za-z]{3}/.test(raw)) rows.push({ name: cleanName(raw.replace(IVA_END, "")), price: null, qty: 1 }); continue; }
        if (IVA_AS_PRICE.test(raw) && !/\d[,.]\d{2}\s+\S*\s*\d{1,2}[,.]0\d\s*$/.test(raw)) { const nm = cleanName(raw.replace(IVA_AS_PRICE, "").replace(IVA_END, "")); if (/[A-Za-z]{3}/.test(nm)) rows.push({ name: nm, price: null, qty: 1 }); continue; }
        const v = num(m[1]), rest = raw.slice(0, m.index).replace(IVA_END, "").trim();
        if ((v < 0 || DISCOUNT.test(raw)) && rows.length) { const r = rows[rows.length - 1]; r.discount = Math.round(((r.discount || 0) + Math.abs(v)) * 100) / 100; continue; }
        const last = rows[rows.length - 1];
        if (!/[A-Za-z]{3}/.test(rest)) { if (last && last.price == null) last.price = v; continue; }   // prezzo andato a capo
        const r = { name: cleanName(rest), price: v, qty: 1 };
        if (pendQty) { if (Math.abs(pendQty.n * pendQty.unit - v) < 0.02) { r.qty = pendQty.n; r.unit = pendQty.unit; } else if (last && Math.abs(pendQty.n * pendQty.unit - last.price) < 0.02) { last.qty = pendQty.n; last.unit = pendQty.unit; } pendQty = null; }
        rows.push(r);
      }
    }
    // le righe senza prezzo restano (il prezzo lo scrivi tu), fuori dalla somma
    const out = rows.filter(r => r.name && (r.price == null || r.price > 0)).map(r => {
      if (r.price == null) return { name: r.name, price: null, qty: 1, unit: null, discount: 0, paid: 0, unitPaid: null, bag: BAG.test(r.name), weight: /sfus|\bkg\b/i.test(r.name), missing: true };
      const paid = Math.round((r.price - (r.discount || 0)) * 100) / 100;
      const unit = r.unit || Math.round(r.price / (r.qty || 1) * 100) / 100;
      return { name: r.name, price: r.price, qty: r.qty || 1, unit, discount: r.discount || 0, paid,
        unitPaid: Math.round(paid / (r.qty || 1) * 100) / 100, bag: BAG.test(r.name), weight: !!r.kg || /sfus|\bkg\b/i.test(r.name), kg: r.kg || null, perKg: r.perKg || null };
    });
    let sum = Math.round(out.reduce((s, r) => s + r.paid, 0) * 100) / 100;
    // se il totale non torna, prova le cifre che il lettore confonde spesso (3/9, 6/8, 5/6, 1/7, 0/8): se UNA sola correzione
    // fa tornare il totale, la applica e la segnala
    if (total != null && Math.abs(total - sum) >= 0.02) {
      const SW = { 3: "98", 9: "3", 6: "85", 8: "60", 5: "6", 1: "7", 7: "1", 0: "8" }, fixes = [];
      out.forEach((r, i) => { if (r.price == null) return; const t = r.price.toFixed(2);
        [...t].forEach((c, k) => (SW[c] || "").split("").forEach(n => { const v = parseFloat(t.slice(0, k) + n + t.slice(k + 1)); if (Math.abs(sum - r.price + v - total) < 0.005) fixes.push([i, v]); })); });
      if (fixes.length === 1) { const [i, v] = fixes[0], r = out[i]; r.fixedFrom = r.price; r.price = v; r.unit = Math.round(v / r.qty * 100) / 100; r.paid = Math.round((v - r.discount) * 100) / 100; r.unitPaid = Math.round(r.paid / r.qty * 100) / 100;
        sum = Math.round(out.reduce((s, x) => s + x.paid, 0) * 100) / 100; }
    }
    return { store: storeOf(text), day: dayOf(text, today), items: out, total, sum, ok: total != null && Math.abs(total - sum) < 0.02 };
  }

  // foto -> immagine per leggere le righe: ritaglia lo scontrino (la parte chiara), lo ingrandisce e toglie ombre e pieghe
  async function prepareItems(file, target) {
    const img = await createImageBitmap(file);
    const s0 = Math.min(1, 1400 / Math.max(img.width, img.height));
    let c = document.createElement("canvas"); c.width = Math.round(img.width * s0); c.height = Math.round(img.height * s0);
    let ctx = c.getContext("2d"); ctx.drawImage(img, 0, 0, c.width, c.height);
    let px = ctx.getImageData(0, 0, c.width, c.height).data; const W = c.width, H = c.height;
    const col = new Float32Array(W), row = new Float32Array(H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4, g = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]; if (g > 170) { col[x]++; row[y]++; } }
    let x0 = 0, x1 = W - 1, y0 = 0, y1 = H - 1;
    while (x0 < W - 1 && col[x0] < H * 0.55) x0++; while (x1 > x0 && col[x1] < H * 0.55) x1--;
    while (y0 < H - 1 && row[y0] < (x1 - x0) * 0.25) y0++; while (y1 > y0 && row[y1] < (x1 - x0) * 0.25) y1--;
    if (x1 - x0 < W * 0.15) { x0 = 0; x1 = W - 1; y0 = 0; y1 = H - 1; }
    const cw = x1 - x0 + 1, ch = y1 - y0 + 1, k = Math.min(3, (target || 1500) / cw);
    const out = document.createElement("canvas"); out.width = Math.round(cw * k); out.height = Math.round(ch * k);
    const o = out.getContext("2d"); o.imageSmoothingQuality = "high"; o.drawImage(img, x0 / s0, y0 / s0, cw / s0, ch / s0, 0, 0, out.width, out.height);
    const id = o.getImageData(0, 0, out.width, out.height), d = id.data, w = out.width, h = out.height;
    const g = new Float32Array(w * h); for (let i = 0; i < w * h; i++) g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    // sfondo locale (media su un quadrato) con l'immagine integrale
    const I = new Float64Array((w + 1) * (h + 1));
    for (let y = 1; y <= h; y++) { let r = 0; for (let x = 1; x <= w; x++) { r += g[(y - 1) * w + x - 1]; I[y * (w + 1) + x] = I[(y - 1) * (w + 1) + x] + r; } }
    const R = Math.round(Math.max(15, w / 40));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const ax = Math.max(0, x - R), ay = Math.max(0, y - R), bx = Math.min(w, x + R + 1), by = Math.min(h, y + R + 1);
      const bg = (I[by * (w + 1) + bx] - I[ay * (w + 1) + bx] - I[by * (w + 1) + ax] + I[ay * (w + 1) + ax]) / ((bx - ax) * (by - ay));
      const v = 255 - (bg - g[y * w + x]) * 3 > 150 ? 255 : 0, i = (y * w + x) * 4; d[i] = d[i + 1] = d[i + 2] = v;
    }
    o.putImageData(id, 0, 0);
    return out;
  }
  async function readItems(file, onProgress, today) {
    await loadLib();
    onProgress && onProgress("Preparo la foto…");
    const canvas = await prepareItems(file);
    const worker = await Tesseract.createWorker("ita", 1, {
      logger: m => { if (m.status === "recognizing text" && onProgress) onProgress(`Leggo lo scontrino… ${Math.round(m.progress * 100)}%`); },
    });
    try {
      await worker.setParameters({ tessedit_pageseg_mode: "6" });
      const { data } = await worker.recognize(canvas);
      return Object.assign(items(data.text, today), { text: data.text });
    } finally { await worker.terminate(); }
  }

  // testo di una o più foto di un documento (es. bolletta): stessa preparazione e stesso lettore, poi la foto si scarta
  async function ocrText(files, onProgress, label, target) {
    await loadLib(); const out = [];
    const worker = await Tesseract.createWorker("ita", 1, { logger: m => { if (m.status === "recognizing text" && onProgress) onProgress(`${label || "Leggo"}… ${Math.round(m.progress * 100)}%`); } });
    try {
      await worker.setParameters({ tessedit_pageseg_mode: "6" });
      for (const f of files) { onProgress && onProgress("Preparo la foto…"); const { data } = await worker.recognize(await prepareItems(f, target)); out.push(data.text); }
    } finally { await worker.terminate(); }
    return out.join("\n");
  }

  return { parse, read, items, readItems, ocrText };
})();
if (typeof module !== "undefined") module.exports = SCONTRINO;
