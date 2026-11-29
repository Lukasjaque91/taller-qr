// Pruebas de las páginas públicas en Chromium (Playwright), con la API de Apps Script simulada.
// Ejecutar: node --test tests/   (requiere playwright; axe-core opcional vía AXE_PATH o npm install)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const { chromium } = require('playwright');
const iniciar = require('./servidor.js');

let AXE = null;
try { AXE = fs.readFileSync(process.env.AXE_PATH || require.resolve('axe-core/axe.min.js'), 'utf8'); } catch (e) { /* sin axe */ }

const XSS = '<img src=x onerror="window.__xss=1">"\'><svg onload="window.__xss=1">';
const PANEL = {
  ok: true, actualizado: '22:45', fecha: '2026-11-28',
  stats: { dentro: 1, visitasHoy: 2, prestadas: 1, totalHerramientas: 2, alertas: 1 },
  dentro: [{ fecha: '2026-11-28', rut: '11111111-1', nombre: XSS, entrada: '21:00:00', salida: '', tiempo: '', obs: XSS, distEntrada: '12' }],
  registroHoy: [
    { fecha: '2026-11-28', rut: '11111111-1', nombre: '=HYPERLINK("http://malo","x")', entrada: '21:00:00', salida: '', tiempo: '', obs: '', distEntrada: '12' },
    { fecha: '2026-11-28', rut: '22222222-2', nombre: 'Ana Pérez', entrada: '18:00:00', salida: '19:30:00', tiempo: '1:30', obs: 'Sin ubicación', distEntrada: '' },
  ],
  herramientas: [
    { codigo: 'LL-10" onclick="window.__xss=1', nombre: XSS, estado: 'Prestada', rut: '11111111-1', persona: XSS, desde: '2026-11-28 21:05' },
    { codigo: 'TAL-01', nombre: 'Taladro', estado: 'Disponible', rut: '', persona: '', desde: '' },
  ],
  movimientos: [{ fecha: '2026-11-28', hora: '21:05:00', codigo: 'LL-10', herramienta: 'Llave', rut: '11111111-1', nombre: 'Ana', accion: 'Préstamo' }],
  dias: Array.from({ length: 14 }, (_, i) => ({ fecha: '2026-11-' + String(15 + i).padStart(2, '0'), visitas: i % 4 })),
  ranking: [{ rut: '11111111-1', nombre: 'Ana', minutos: 250, visitas: 3 }],
  planilla: 'https://docs.google.com/spreadsheets/d/x',
};

let srv, navegador;
test.before(async () => { srv = await iniciar(); navegador = await chromium.launch(); });
test.after(async () => { await navegador.close(); srv.cerrar(); });

async function pagina(op = {}) {
  const ctx = await navegador.newContext({ acceptDownloads: true, permissions: ['geolocation'], geolocation: { latitude: -35.0019821, longitude: -71.2292256, accuracy: 20 } });
  const p = await ctx.newPage();
  const problemas = [];
  p.on('pageerror', e => problemas.push('pageerror: ' + e.message));
  p.on('console', m => { if (m.type() === 'error') problemas.push('console: ' + m.text()); });
  const llamadas = [];
  await p.route('https://script.google.com/**', async r => {
    const d = JSON.parse(r.request().postData() || '{}');
    llamadas.push(d);
    let body = { ok: false, mensaje: 'Clave incorrecta.' };
    if (d.accion === 'consultar') body = { ok: true, tipo: 'puerta', titulo: 'Entrada / salida del taller', accion: 'Registrar ENTRADA' };
    if (d.accion === 'registrar') body = { ok: true, mensaje: 'Entrada registrada a las 21:00.', nombre: 'Ana' };
    if (d.clave === 'buena') {
      if (d.accion === 'login') body = { ok: true };
      if (d.accion === 'panel') body = PANEL;
    }
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await p.route('https://cdnjs.cloudflare.com/**', r => op.cdn ? op.cdn(r) : r.abort());
  return { p, ctx, problemas, llamadas };
}

async function axe(p) {
  if (!AXE) return [];
  await p.addScriptTag({ content: AXE });
  const r = await p.evaluate(() => axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'] }));
  return r.violations.map(v => v.id + ' → ' + v.nodes.map(n => n.target.join(' ')).join(', '));
}

for (const [nombre, ruta] of [['inicio', '/'], ['privacidad', '/privacidad.html'], ['panel (login)', '/panel.html'], ['etiquetas (login)', '/etiquetas.html']]) {
  test('página ' + nombre + ': sin errores, con CSP, noindex y sin fallas de accesibilidad', async () => {
    const { p, ctx, problemas } = await pagina();
    await p.goto(srv.url + ruta);
    await p.waitForTimeout(300);
    assert.ok(await p.$('meta[http-equiv="Content-Security-Policy"]'), 'falta CSP');
    assert.strictEqual(await p.getAttribute('meta[name="robots"]', 'content'), 'noindex, nofollow');
    assert.strictEqual(await p.getAttribute('meta[name="referrer"]', 'content'), 'no-referrer');
    assert.deepStrictEqual(await axe(p), []);
    assert.deepStrictEqual(problemas.filter(x => !/cdnjs|ERR_FAILED/.test(x)), []);
    await ctx.close();
  });
}

test('alumno: escanear puerta, escribir RUT y registrar entrada con ubicación', async () => {
  const { p, ctx, problemas, llamadas } = await pagina();
  await p.goto(srv.url + '/?a=puerta&k=firma');
  await p.waitForSelector('#rut');
  assert.ok(await p.$('a[href="privacidad.html"]'), 'falta aviso de privacidad en el formulario');
  await p.fill('#rut', '111111111');
  assert.strictEqual(await p.inputValue('#rut'), '11.111.111-1');
  assert.deepStrictEqual(await axe(p), []);
  await p.click('#btn');
  await p.waitForSelector('text=Entrada registrada');
  const reg = llamadas.find(d => d.accion === 'registrar');
  assert.strictEqual(reg.rut, '11.111.111-1');
  assert.ok(reg.geo && Math.abs(reg.geo.lat - -35.0019821) < 1e-6, 'no envió la ubicación');
  assert.deepStrictEqual(problemas, []);
  await ctx.close();
});

test('panel: clave incorrecta muestra error y no guarda la clave', async () => {
  const { p, ctx } = await pagina();
  await p.goto(srv.url + '/panel.html');
  await p.fill('#clave', 'mala');
  await p.click('#entrar');
  await p.waitForSelector('text=Clave incorrecta.');
  assert.strictEqual(await p.evaluate(() => sessionStorage.getItem('taller_clave')), null);
  await ctx.close();
});

test('panel: datos con HTML malicioso no se ejecutan (XSS) y todas las pestañas funcionan', async () => {
  const { p, ctx, problemas } = await pagina();
  await p.goto(srv.url + '/panel.html');
  await p.fill('#clave', 'buena');
  await p.click('#entrar');
  await p.waitForSelector('.kpis');
  for (const t of ['ahora', 'herramientas', 'hoy', 'movimientos', 'estadisticas']) { await p.click('[data-tab="' + t + '"]'); await p.waitForTimeout(50); }
  await p.click('[data-tab="herramientas"]');
  assert.strictEqual(await p.evaluate(() => window.__xss), undefined, 'se ejecutó código inyectado');
  assert.strictEqual(await p.$$eval('#app img, #app svg[onload]', e => e.length), 0);
  assert.strictEqual(await p.getAttribute('[data-devolver]', 'data-devolver'), 'LL-10" onclick="window.__xss=1');
  await p.click('[data-tab="ahora"]');
  assert.deepStrictEqual(await axe(p), []);
  assert.deepStrictEqual(problemas, []);
  await ctx.close();
});

test('panel: el CSV neutraliza fórmulas (inyección en Excel)', async () => {
  const { p, ctx } = await pagina();
  await p.goto(srv.url + '/panel.html');
  await p.fill('#clave', 'buena');
  await p.click('#entrar');
  await p.waitForSelector('.kpis');
  await p.click('[data-tab="hoy"]');
  const [descarga] = await Promise.all([p.waitForEvent('download'), p.click('#csvHoy')]);
  const texto = fs.readFileSync(await descarga.path(), 'utf8');
  assert.ok(texto.includes('"\'=HYPERLINK('), 'la fórmula no fue neutralizada');
  assert.ok(texto.includes('"Ana Pérez"'));
  await ctx.close();
});

test('panel: se cierra la sesión tras 30 minutos sin uso', async () => {
  const { p, ctx } = await pagina();
  await p.clock.install();
  await p.goto(srv.url + '/panel.html');
  await p.fill('#clave', 'buena');
  await p.click('#entrar');
  await p.waitForSelector('.kpis');
  await p.clock.runFor(31 * 60000);
  await p.waitForSelector('text=Sesión cerrada por inactividad.');
  assert.strictEqual(await p.evaluate(() => sessionStorage.getItem('taller_clave')), null);
  await ctx.close();
});

test('etiquetas: una librería QR alterada en el CDN es bloqueada (SRI)', async () => {
  const { p, ctx, problemas } = await pagina({
    cdn: r => r.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: 'window.QRCode=function(){};window.__malo=1;' }),
  });
  await p.goto(srv.url + '/etiquetas.html');
  await p.waitForTimeout(300);
  assert.strictEqual(await p.evaluate(() => window.__malo), undefined);
  assert.ok(problemas.some(x => /integrity/i.test(x)), 'el navegador no reportó el bloqueo por integridad');
  await ctx.close();
});

test('las páginas no se dejan incrustar en otro sitio (clickjacking)', async () => {
  const { p, ctx } = await pagina();
  await p.goto(srv.url + '/privacidad.html');
  await p.setContent('<iframe src="' + srv.url + '/panel.html"></iframe>');
  await p.waitForTimeout(500);
  assert.ok(p.url().endsWith('/panel.html'), 'el panel siguió dentro del iframe');
  await ctx.close();
});
