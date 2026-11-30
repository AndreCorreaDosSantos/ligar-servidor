/* Service worker: guarda o app no aparelho para ele abrir mesmo sem rede
 * até o site (o broker é acessado direto, por WebSocket, e não passa aqui).
 *
 * Estratégia "rede primeiro": com internet, sempre pega a versão atual do site
 * (revalidando com o servidor, sem confiar no cache HTTP de 10 min do GitHub
 * Pages); sem internet, usa a cópia guardada. */
const VERSAO = 'ligar-servidor-v5';
const ARQUIVOS = [
  './', 'index.html', 'app.js', 'mqtt-mini.js', 'manifest.webmanifest',
  'icones/icone.svg', 'icones/icone-192.png', 'icones/icone-512.png', 'icones/apple-touch-icon.png',
];

self.addEventListener('install', (ev) => {
  // cache: 'reload' ignora o cache HTTP do navegador e baixa tudo de novo.
  const pedidos = ARQUIVOS.map((u) => new Request(u, { cache: 'reload' }));
  ev.waitUntil(caches.open(VERSAO).then((c) => c.addAll(pedidos)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (ev) => {
  ev.waitUntil(
    caches.keys()
      .then((nomes) => Promise.all(nomes.filter((n) => n !== VERSAO).map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (ev) => {
  const req = ev.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  ev.respondWith(
    caches.open(VERSAO).then(async (cache) => {
      try {
        const resp = await fetch(req, { cache: 'no-cache' });   // pergunta ao servidor se mudou
        if (resp.ok) cache.put(req, resp.clone());
        return resp;
      } catch (_) {
        const guardado = await cache.match(req, { ignoreSearch: true });
        return guardado || Response.error();
      }
    })
  );
});
