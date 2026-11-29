// Pruebas del código de Apps Script (backend/*.gs) en Node, con los servicios de Google simulados.
// Ejecutar: node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const FUENTES = ['Code.gs', 'Demo.gs'].map(f => fs.readFileSync(path.join(process.env.BACKEND_DIR || path.join(__dirname, '..', 'backend'), f), 'utf8'));

/** Crea un entorno nuevo con los servicios de Google simulados y carga el código. */
function entorno(op = {}) {
  const props = Object.assign({ SECRETO: 'secreto-de-prueba', CLAVE: 'clave-correcta-larga' }, op.props);
  const cache = new Map();
  const registro = { sleeps: 0, zona: [], triggersBorrados: 0, errores: [] };
  const triggers = (op.triggers || []).map(id => ({ getUniqueId: () => id, getHandlerFunction: () => 'cierreDiario' }));
  const ctx = {
    console: { log() {}, warn() {}, error: (e) => registro.errores.push(String(e)) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
    CacheService: { getScriptCache: () => ({ get: k => (cache.has(k) ? cache.get(k) : null), put: (k, v) => cache.set(k, v), remove: k => cache.delete(k) }) },
    Utilities: {
      sleep: () => { registro.sleeps++; },
      computeHmacSha256Signature: (t, s) => Array.from(crypto.createHmac('sha256', s).update(t).digest()),
      base64EncodeWebSafe: b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      formatDate: () => '2026-11-28',
    },
    SpreadsheetApp: {
      getUi: () => { if (op.web) throw new Error('Cannot call SpreadsheetApp.getUi() from this context.'); return { alert() {}, prompt() {}, ButtonSet: {}, Button: {} }; },
      getActiveSpreadsheet: () => ({ setSpreadsheetTimeZone: z => registro.zona.push(z), getSheetByName: () => null, insertSheet: () => { throw new Error('no se esperaba tocar hojas'); } }),
    },
    ScriptApp: {
      getProjectTriggers: () => triggers,
      deleteTrigger: () => { registro.triggersBorrados++; },
      newTrigger: () => { throw new Error('no se esperaba crear disparadores'); },
      getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/x/exec' }),
    },
    ContentService: { createTextOutput: t => ({ texto: t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock() {}, releaseLock() {} }) },
  };
  vm.createContext(ctx);
  FUENTES.forEach(f => vm.runInContext(f, ctx));
  return { ctx, registro, cache };
}

function post(ctx, cuerpo) {
  const salida = ctx.doPost({ postData: { contents: cuerpo } });
  return JSON.parse(salida.texto);
}

test('normalizarRut acepta RUT válidos y rechaza dígito verificador incorrecto', () => {
  const { ctx } = entorno();
  assert.strictEqual(ctx.normalizarRut('12.345.678-5'), '12345678-5');
  assert.strictEqual(ctx.normalizarRut('11111111-1'), '11111111-1');
  assert.strictEqual(ctx.normalizarRut('12345678-9'), null);
  assert.strictEqual(ctx.normalizarRut('=HYPERLINK("x")'), null);
  assert.strictEqual(ctx.normalizarRut(''), null);
});

test('doPost rechaza JSON inválido sin filtrar detalles internos', () => {
  const { ctx } = entorno();
  const r = post(ctx, '{no json');
  assert.deepStrictEqual(r, { ok: false, mensaje: 'Solicitud no válida.' });
});

test('doPost rechaza cuerpos demasiado grandes', () => {
  const { ctx } = entorno();
  const r = post(ctx, JSON.stringify({ accion: 'consultar', k: 'x'.repeat(9000) }));
  assert.strictEqual(r.mensaje, 'Solicitud demasiado grande.');
});

test('doPost rechaza listas y valores que no son objetos', () => {
  const { ctx } = entorno();
  assert.strictEqual(post(ctx, '[1,2]').mensaje, 'Solicitud no válida.');
  assert.strictEqual(post(ctx, 'null').mensaje, 'Solicitud no válida.');
});

test('doPost: acción desconocida', () => {
  const { ctx } = entorno();
  assert.strictEqual(post(ctx, '{"accion":"borrarTodo"}').mensaje, 'Acción no válida.');
});

test('doPost oculta errores internos inesperados y los registra', () => {
  const { ctx, registro } = entorno();
  ctx.consultar = () => { throw new Error('Exception: Service Spreadsheets failed at Code.gs:123'); };
  const r = post(ctx, '{"accion":"consultar"}');
  assert.strictEqual(r.mensaje, 'Ocurrió un error interno. Intenta de nuevo en un momento.');
  assert.ok(!JSON.stringify(r).includes('Code.gs'));
  assert.strictEqual(registro.errores.length, 1);
});

test('clave correcta permite entrar al panel', () => {
  const { ctx } = entorno();
  assert.deepStrictEqual(post(ctx, JSON.stringify({ accion: 'login', clave: 'clave-correcta-larga' })), { ok: true });
});

test('clave incorrecta se rechaza y se bloquea tras 10 intentos', () => {
  const { ctx } = entorno();
  for (let i = 0; i < 10; i++) {
    assert.strictEqual(post(ctx, JSON.stringify({ accion: 'login', clave: 'intento' + i })).mensaje, 'Clave incorrecta.');
  }
  // Bloqueado: incluso la clave correcta se rechaza hasta que pase el tiempo
  assert.strictEqual(post(ctx, JSON.stringify({ accion: 'login', clave: 'clave-correcta-larga' })).mensaje,
    'Demasiados intentos fallidos. Espera 15 minutos.');
  assert.strictEqual(post(ctx, JSON.stringify({ accion: 'etiquetas', clave: 'clave-correcta-larga' })).mensaje,
    'Demasiados intentos fallidos. Espera 15 minutos.');
});

test('sin clave configurada nadie entra', () => {
  const { ctx } = entorno({ props: { CLAVE: null } });
  assert.strictEqual(post(ctx, JSON.stringify({ accion: 'panel', clave: '' })).mensaje, 'Clave incorrecta.');
});

test('igualSeguro_ compara correctamente', () => {
  const { ctx } = entorno();
  assert.strictEqual(ctx.igualSeguro_('abc', 'abc'), true);
  assert.strictEqual(ctx.igualSeguro_('abc', 'abd'), false);
  assert.strictEqual(ctx.igualSeguro_('abc', 'abcd'), false);
  assert.strictEqual(ctx.igualSeguro_('', ''), true);
});

test('firmas de QR: válidas solo con el secreto correcto', () => {
  const { ctx } = entorno();
  const k = ctx.firmar_('PUERTA');
  assert.strictEqual(k.length, 16);
  assert.strictEqual(ctx.firmaValida_('PUERTA', k), true);
  assert.strictEqual(ctx.firmaValida_('PUERTA', k.slice(0, 15) + (k[15] === 'A' ? 'B' : 'A')), false);
  assert.strictEqual(ctx.firmaValida_('H|LL-10', k), false);
  assert.strictEqual(ctx.firmaValida_('PUERTA', ''), false);
});

test('cierreDiario no se puede ejecutar sin un disparador real del proyecto', () => {
  const { ctx } = entorno({ triggers: ['12345'] });
  let llamadas = 0;
  ctx.cierre_ = () => { llamadas++; return { sinSalida: [], prestadas: [] }; };
  assert.throws(() => ctx.cierreDiario(), /No autorizado/);
  assert.throws(() => ctx.cierreDiario({}), /No autorizado/);
  assert.throws(() => ctx.cierreDiario({ triggerUid: '99999' }), /No autorizado/);
  assert.strictEqual(llamadas, 0);
  ctx.cierreDiario({ triggerUid: '12345' });
  assert.strictEqual(llamadas, 1);
});

test('funciones del menú no hacen nada si se llaman desde la aplicación web', () => {
  const { ctx, registro } = entorno({ web: true });
  let cierres = 0;
  ctx.cierre_ = () => { cierres++; };
  for (const f of ['onOpen', 'configurarInicial', 'cambiarClave', 'activarCierre', 'mostrarEnlaces', 'cierreManual']) {
    assert.throws(() => ctx[f](), /getUi/, f);
  }
  assert.strictEqual(cierres, 0);
  assert.deepStrictEqual(registro.zona, []);
  assert.strictEqual(registro.triggersBorrados, 0);
});

test('solo funciones seguras quedan públicas (llamables con google.script.run)', () => {
  const publicas = FUENTES.join('\n').match(/^function\s+([A-Za-z0-9]+)\s*\(/gm)
    .map(l => l.replace(/^function\s+/, '').replace(/\s*\($/, ''))
    .filter(n => !n.endsWith('_')).sort();
  assert.deepStrictEqual(publicas, [
    'activarCierre', 'cambiarClave', 'cierreDiario', 'cierreManual', 'configurarInicial', 'consultar',
    'doGet', 'doPost', 'listarEtiquetas', 'mostrarEnlaces', 'normalizarRut', 'onOpen', 'registrar',
  ]);
});

test('ubicación: dentro del radio se acepta, lejos o sin permiso se rechaza', () => {
  const { ctx } = entorno();
  const U = vm.runInContext('CONFIG.UBICACION', ctx);
  assert.ok(!ctx.evaluarUbicacion_({ lat: U.LAT, lng: U.LNG, precision: 10 }).rechazar);
  assert.ok(ctx.evaluarUbicacion_({ lat: -35.4264, lng: -71.6554, precision: 10 }).rechazar); // Talca centro
  assert.ok(ctx.evaluarUbicacion_({ error: 'denegado' }).rechazar);
  assert.ok(ctx.evaluarUbicacion_({ lat: 'NaN', lng: 0 }).rechazar);
  assert.ok(ctx.evaluarUbicacion_({ lat: 200, lng: 0 }).rechazar);
});

test('nombreCorto_ no expone el nombre completo', () => {
  const { ctx } = entorno();
  assert.strictEqual(ctx.nombreCorto_('Lukas Jaque Figueroa'), 'Lukas J.');
  assert.strictEqual(ctx.nombreCorto_('Ana'), 'Ana');
  assert.strictEqual(ctx.nombreCorto_(''), 'otro alumno');
});

test('hhmm_ y minutos_', () => {
  const { ctx } = entorno();
  assert.strictEqual(ctx.hhmm_(125), '2:05');
  assert.strictEqual(ctx.hhmm_(-5), '0:00');
  assert.strictEqual(ctx.minutos_('01:30:30'), 90.5);
});
