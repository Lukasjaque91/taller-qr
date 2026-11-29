// Servidor estático mínimo para probar las páginas sin publicarlas.
const http = require('http'), fs = require('fs'), path = require('path');
const raiz = process.env.RAIZ || path.join(__dirname, '..');
const tipos = { '.html': 'text/html; charset=utf-8', '.txt': 'text/plain', '.js': 'text/javascript' };
module.exports = function iniciar() {
  return new Promise(ok => {
    const s = http.createServer((req, res) => {
      const ruta = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      const archivo = path.join(raiz, ruta === '/' ? 'index.html' : ruta);
      if (!archivo.startsWith(raiz) || !fs.existsSync(archivo) || fs.statSync(archivo).isDirectory()) { res.writeHead(404); return res.end('404'); }
      res.writeHead(200, { 'Content-Type': tipos[path.extname(archivo)] || 'application/octet-stream' });
      fs.createReadStream(archivo).pipe(res);
    }).listen(0, '127.0.0.1', () => ok({ url: 'http://127.0.0.1:' + s.address().port, cerrar: () => s.close() }));
  });
};
