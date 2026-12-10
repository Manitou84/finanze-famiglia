/* Finanze di Famiglia — rende la web app apribile anche senza rete.
   I dati non passano di qui: vanno a Supabase e restano nel telefono. */
const CACHE = "finanze-v86";
const FILES = ["./", "index.html", "style.css", "vetro.css", "layout.js", "app.js", "dati.js", "scontrino.js", "bollette.js", "nspdf.js", "jszip.min.js", "config.js", "regole_predefinite.json",
  "manifest.webmanifest", "icon-192.png", "icon-512.png", "apple-touch-icon.png"];
self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys()
  .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;   // Supabase e lettore scontrini: sempre in rete
  // prima la rete, chiedendo sempre la versione aggiornata (GitHub altrimenti tiene in memoria i file per 10 minuti);
  // senza rete, la copia salvata
  // solo le risposte buone si salvano: un file mancante o una pagina d'errore non deve prendere il posto di quello giusto
  e.respondWith(fetch(e.request, { cache: "no-cache" }).then(r => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; }
      return caches.match(e.request).then(c => c || r);
    })
    .catch(() => caches.match(e.request).then(r => r || (e.request.mode === "navigate" ? caches.match("index.html") : Response.error()))));
});
