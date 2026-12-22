import { readdirSync, createReadStream, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../../web/dist/', import.meta.url));
const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.jpeg':'image/jpeg','.ico':'image/x-icon','.woff2':'font/woff2','.json':'application/json','.glb':'model/gltf-binary','.wasm':'application/wasm'};
function files(dir, prefix = '') {
  return readdirSync(dir, {withFileTypes:true}).flatMap(entry => {
    const file = join(dir, entry.name), route = prefix + '/' + entry.name;
    if (entry.name.startsWith('.') || entry.isSymbolicLink()) return [];
    return entry.isDirectory() ? files(file, route) : entry.isFile() ? [[route, file]] : [];
  });
}
export function mountWeb(app) {
  const built = new Map(files(root));
  const index = built.get('/index.html');
  if (!index) throw new Error('Missing compiled frontend');
  function send(reply, request, file, cache) {
    const size=statSync(file).size;
    reply.header('X-Content-Type-Options','nosniff').header('Referrer-Policy','same-origin')
      .header('Permissions-Policy','camera=(self), microphone=()');
    reply.type(types[extname(file)] || 'application/octet-stream').header('Content-Length',size);
    reply.header('Cache-Control', cache ? 'public, max-age=31536000, immutable' : 'no-cache');
    return reply.send(request.method === 'HEAD' ? null : createReadStream(file));
  }
  app.setNotFoundHandler((request, reply) => {
    const path = request.url.split('?')[0];
    if (request.method === 'GET' || request.method === 'HEAD') {
      const file = built.get(path);
      if (file) return send(reply, request, file, path.startsWith('/assets/'));
      if (path === '/' || (!/^\/(?:api|ws|assets)(?:\/|$)/.test(path) && !path.includes('.') && /text\/html/i.test(request.headers.accept || '')))
        return send(reply, request, index, false);
    }
    return reply.code(404).send({message:'Not Found'});
  });
}
