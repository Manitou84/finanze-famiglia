/* ==========================================================================
   Bollette della luce in PDF, lette sul telefono (stesse regole del Mac: api_bollette_pdf.py).
   Si tengono SOLO i numeri: periodo, consumi (F1/F2/F3), totale, scadenza, prezzo, offerta, canone RAI.
   Nome, indirizzo, codice fiscale, POD, codice cliente e il file NON vengono salvati; del numero fattura
   resta un'impronta (stessa del Mac) per riconoscere le bollette già caricate.
   ========================================================================== */
"use strict";

const BOLLETTE = (() => {
  const MESI = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
  const SUPPLIERS = ["Octopus Energy", "Enel Energia", "Servizio Elettrico Nazionale", "Edison", "Sorgenia", "A2A", "Iren", "Hera", "Eni Plenitude", "Plenitude",
    "E.ON", "Acea", "Illumia", "Pulsee", "Ascotrade", "Estra", "Engie", "Wekiwi", "Iberdrola", "NeN", "Dolomiti Energia", "AGSM", "Alperia"];
  const num = s => s ? parseFloat(s.replace(/\./g, "").replace(",", ".")) : null;
  const iso = d => { if (!d) return null; const [g, m, a] = d.split("/"); return `${a}-${m}-${g}`; };

  async function sha1(s) { const b = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(s)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join(""); }

  async function parse(text) {
    const t = text.replace(/’/g, "'").replace(/[ \t ]+/g, " "), flat = t.replace(/\s+/g, " "), low = flat.toLowerCase();
    const f = (pat, s = flat) => { const m = s.match(new RegExp(pat, "i")); return m ? (m.length > 2 ? m.slice(1) : m[1]) : null; };
    const out = {};
    const gas = low.includes("smc") && (low.includes("gas naturale") || low.includes("bolletta gas") || low.includes("pdr"));
    out.type = gas ? "Gas" : "Energia elettrica"; const unit = out.unit = gas ? "Smc" : "kWh";
    out.supplier = SUPPLIERS.find(s => low.includes(s.toLowerCase())) || null;
    const mm = f(`bolletta di (${MESI.join("|")}) (\\d{4})`); if (mm) out.month = `${mm[1]}-${String(MESI.indexOf(mm[0].toLowerCase()) + 1).padStart(2, "0")}`;
    const per = f("periodo di riferimento:? dal (\\d{2}/\\d{2}/\\d{4}) al (\\d{2}/\\d{2}/\\d{4})");
    if (per) { out.from = iso(per[0]); out.to = iso(per[1]); if (!out.month) out.month = out.to.slice(0, 7); }
    out.issued = iso(f("data (?:emissione |della )?fattura:? (\\d{2}/\\d{2}/\\d{4})"));
    out.due = iso(f("entro il (\\d{2}/\\d{2}/\\d{4})") || f("scadenza(?: pagamento)?:? (\\d{2}/\\d{2}/\\d{4})"));
    out.total = num(f("totale da pagare:? ([\\d.]+,\\d{2}) ?€") || f("dovrai pagare:? ([\\d.]+,\\d{2}) ?€"));
    out.energy_total = num(f("totale bolletta:? ([\\d.]+,\\d{2}) ?€"));
    out.units = num(f(`consumo fatturato:? ([\\d.]+(?:,\\d+)?) ?${unit}`));
    out.annual_units = num(f(`([\\d.]+) ?${unit}/anno`) || f(`consumo annuo:.*?: ([\\d.]+) ?${unit}`));
    out.annual_spend = num(f("spesa annua:.*?: ([\\d.]+,\\d{2}) ?€"));
    out.price = num(f(`prezzo fisso:? ([\\d,]+) ?€/${unit}`) || f(`prezzo (?:materia )?(?:energia|gas):? ([\\d,]+) ?€/${unit}`));
    const off = f("nome offerta:? (.+?) data di scadenza dell'offerta:? (\\d{2}/\\d{2}/\\d{4})");
    if (off) { out.offer = off[0].trim().replace(/( [A-ZÀ-Ù]+)+$/, "").slice(0, 60); out.offer_end = iso(off[1]); }
    else out.offer_end = iso(f("data scadenza offerta:? (\\d{2}/\\d{2}/\\d{4})"));
    out.canone = [...flat.matchAll(/televisione per uso privato ([\d,]+) ?€ riferito a (\d{2})-(\d{4})/gi)].map(m => ({ month: `${m[3]}-${m[2]}`, amount: num(m[1]) }));
    const reads = [...flat.matchAll(/(\d{2}\/\d{2}\/\d{4}) (\d+) (\d+) (\d+) (Rilevata|Stimata|Autolettura|Effettiva)/gi)];
    if (reads.length >= 2) { const a = reads[0], b = reads[1], fs = [2, 3, 4].map(i => +a[i] - +b[i]);
      if (fs.every(x => x >= 0)) [out.f1, out.f2, out.f3] = fs; out.reading = a[5][0].toUpperCase() + a[5].slice(1).toLowerCase(); }
    const inv = f("numero fattura[^:]{0,60}: ([A-Z0-9][A-Z0-9\\-/]{4,})", t);
    const key = inv || `${out.from || "None"}|${out.to || "None"}|${out.total != null ? pyFloat(out.total) : "None"}`;
    out.id = (await sha1("bill:" + key)).slice(0, 16);
    const res = {}; for (const [k, v] of Object.entries(out)) if (v != null && v !== "" && !(Array.isArray(v) && !v.length)) res[k] = v;
    res.canone = out.canone; return res;
  }
  const pyFloat = v => Number.isInteger(v) ? v.toFixed(1) : String(v);   // come str(float) in Python, per la stessa impronta del Mac

  let lib;
  function loadLib() {
    if (window.pdfjsLib) return Promise.resolve();
    lib = lib || new Promise((ok, ko) => { const s = document.createElement("script");
      s.src = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js";
      s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js"; ok(); };
      s.onerror = () => { lib = null; ko(new Error("Serve internet la prima volta per scaricare il lettore di PDF")); }; document.head.appendChild(s); });
    return lib;
  }
  // testo del PDF riga per riga (come lo estrae il Mac), poi il file si scarta
  async function textOf(file) {
    await loadLib();
    const pdf = await window.pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise, pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const c = await (await pdf.getPage(i)).getTextContent(), rows = [];
      for (const it of c.items) { if (!it.str) continue; const y = Math.round(it.transform[5]); let r = rows.find(z => Math.abs(z.y - y) <= 2); if (!r) rows.push(r = { y, xs: [] }); r.xs.push([it.transform[4], it.str]); }
      rows.sort((a, b) => b.y - a.y); pages.push(rows.map(r => r.xs.sort((a, b) => a[0] - b[0]).map(x => x[1]).join(" ")).join("\n"));
    }
    await pdf.destroy(); return pages.join("\n");
  }
  async function read(file) {
    const b = await parse(await textOf(file));
    if (!b.total || !(b.units || (b.canone || []).length)) throw new Error("Non riconosco questa bolletta (manca il totale o il consumo)");
    return b;
  }
  return { parse, read, textOf };
})();
if (typeof module !== "undefined") module.exports = BOLLETTE;
