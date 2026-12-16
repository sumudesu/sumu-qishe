export default {
  async fetch(request,env){
    const path=new URL(request.url).pathname;
    if(path.startsWith('/api/'))return handle(request,env.DB);
    if(!['GET','HEAD'].includes(request.method))return new Response('Method not allowed',{status:405});
    const asset=assets[path==='/'?'/index.html':path];
    if(!asset)return new Response('Page not found',{status:404});
    const html=asset[0].startsWith('text/html');
    const nonce=html?btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18)))):'';
    const scripts=html?"script-src 'self' 'nonce-"+nonce+"'; ":'';
    const cached=/\.(webp|woff2|svg)$/.test(path)||path==='/think.js';
    const headers={'Content-Type':asset[0],'Cache-Control':html?'no-store':cached?'public, max-age=86400':'no-cache','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
      'Content-Security-Policy':"default-src 'self'; "+scripts+"worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'"};
    let bytes=request.method==='HEAD'?null:Uint8Array.from(atob(asset[1]),s=>s.charCodeAt(0));
    if(html&&bytes)bytes=new TextDecoder().decode(bytes).replaceAll('<script defer','<script nonce="'+nonce+'" defer');
    return new Response(bytes,{headers});
  }
};
