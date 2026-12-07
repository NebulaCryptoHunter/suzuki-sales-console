'use strict';
const OFFLINE_PAGE = '<!doctype html><html lang="id"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#06325c"><title>Suzuki Sales Console • Offline</title><style>body{font:16px system-ui;margin:0;min-height:100vh;display:grid;place-items:center;color:#102744;background:#f4f6fa;padding:1rem;box-sizing:border-box}main{max-width:420px;padding:1.5rem;background:white;border:1px solid #d9e4ef;border-radius:16px}h1{font-size:1.38rem}p{line-height:1.5}a{display:inline-block;background:#07539a;border-radius:8px;padding:.7rem 1rem;color:white;text-decoration:none;font-weight:700}</style><main><h1>Suzuki Sales Console sedang offline</h1><p>Sambungkan ke internet untuk membuka Console dan memastikan harga serta paket kredit yang ditampilkan terbaru.</p><a href="/">Coba lagi</a></main></html>';
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{
  const {request}=event;
  if(request.method!=='GET'||request.mode!=='navigate') return;
  const url=new URL(request.url);
  if(url.origin!==self.location.origin||!['/','/index.html'].includes(url.pathname)) return;
  // No user files, stock entries, prices, or credit estimates are cached by the app.
  event.respondWith(fetch(request,{cache:'no-cache'}).catch(()=>new Response(OFFLINE_PAGE,{
    status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}
  })));
});
