// Carga datos de prueba para la demo y activa el cierre diario. Se puede borrar después.
// Termina en "_" (privada): así no se puede llamar desde la aplicación web. Borra los movimientos.
function prepararDemo_() {
  const alumnos = hoja_('ALUMNOS');
  if (!buscarFila_(alumnos, '22187213-4')) alumnos.appendRow(['22187213-4', 'Lukas Jaque', '', '']);
  const herr = hoja_('HERR');
  [['LL-10', 'Llave punta corona 10 mm'], ['TAL-01', 'Taladro percutor'], ['CAJA-01', 'Caja de herramientas N°1']]
    .forEach(h => { if (!buscarFila_(herr, h[0])) herr.appendRow([h[0], h[1], 'Disponible', '', '', '']); });
  const mov = hoja_('MOV');
  if (mov.getLastRow() > 1) mov.getRange(2, 1, mov.getLastRow() - 1, ENC.MOV.length).clearContent();
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'cierreDiario').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('cierreDiario').timeBased().everyDays(1).atHour(CONFIG.HORA_CIERRE).create();
  CacheService.getScriptCache().remove('alumnos');
  console.log('Clave configurada: ' + !!PropertiesService.getScriptProperties().getProperty('CLAVE'));
  console.log('URL: ' + ScriptApp.getService().getUrl());
  console.log('Puerta: ' + ScriptApp.getService().getUrl() + '?a=puerta&k=' + firmar_('PUERTA'));
  console.log('Disparadores: ' + ScriptApp.getProjectTriggers().map(t => t.getHandlerFunction()).join(','));
}

function buscarFila_(hoja, valor) {
  if (hoja.getLastRow() < 2) return false;
  return hoja.getRange(2, 1, hoja.getLastRow() - 1, 1).getDisplayValues().some(f => f[0].trim().toUpperCase() === valor);
}

function enlacesPrueba_() {
  const base = CONFIG.URL_PUBLICA || urlApp_();
  console.log('PUERTA ' + base + '?a=puerta&k=' + firmar_('PUERTA'));
  const herr = hoja_('HERR');
  herr.getRange(2, 1, herr.getLastRow() - 1, 2).getDisplayValues().forEach(f => {
    const c = limpiarCodigo_(f[0]);
    if (c) console.log('HERR ' + f[1] + ' | ' + base + '?h=' + encodeURIComponent(c) + '&k=' + firmar_('H|' + c));
  });
}


/**
 * PANEL DEL PROFESOR — API protegida con la clave del encargado.
 * Se llama desde panel.html (GitHub Pages) a través de doPost.
 */
function panelApi_(d) {
  switch (d.accion) {
    case 'panel': verificarClave_(d.clave); return panelDatos_();
    case 'devolver': verificarClave_(d.clave); return devolverManual_(d.codigo);
    case 'cerrarSalida': verificarClave_(d.clave); return cerrarSalidaManual_(d.rut);
    case 'login': verificarClave_(d.clave); return { ok: true };
    default: return error_('Acción no válida.');
  }
}

/**
 * Verifica la clave del encargado con freno contra fuerza bruta:
 * después de MAX_FALLOS intentos fallidos en 15 minutos se bloquea el acceso por 15 minutos.
 * (Los alumnos no se ven afectados: el bloqueo solo aplica al panel y a las etiquetas.)
 */
const MAX_FALLOS = 10;
function verificarClave_(clave) {
  const cache = CacheService.getScriptCache();
  const fallos = Number(cache.get('fallos_clave') || 0);
  if (fallos >= MAX_FALLOS) throw falla_('Demasiados intentos fallidos. Espera 15 minutos.');
  const real = PropertiesService.getScriptProperties().getProperty('CLAVE');
  if (!real || !igualSeguro_(String(clave || ''), real)) {
    cache.put('fallos_clave', String(fallos + 1), 900);
    if (fallos + 1 === MAX_FALLOS) console.warn('Panel bloqueado por ' + MAX_FALLOS + ' intentos fallidos de clave.');
    Utilities.sleep(1000);
    throw falla_('Clave incorrecta.');
  }
}

function filas_(clave, n) {
  const hoja = hoja_(clave);
  const ult = hoja.getLastRow();
  if (ult < 2) return [];
  const desde = Math.max(2, ult - (n || 3000) + 1);
  return hoja.getRange(desde, 1, ult - desde + 1, ENC[clave].length).getDisplayValues();
}

function panelDatos_() {
  const hoy = fechaHoy_();
  const reg = filas_('REGISTRO', 3000);
  const registroHoy = reg.filter(f => f[0] === hoy).map(f => ({
    fecha: f[0], rut: f[1], nombre: f[2], entrada: f[3], salida: f[4], tiempo: f[5],
    obs: f[7], distEntrada: f[9], distSalida: f[11],
  })).reverse();
  const dentro = registroHoy.filter(r => r.entrada && !r.salida);

  // Visitas por día (últimos 14 días)
  const porDia = {};
  reg.forEach(f => { if (f[0]) porDia[f[0]] = (porDia[f[0]] || 0) + 1; });
  const dias = [];
  for (let i = 13; i >= 0; i--) {
    const fecha = Utilities.formatDate(new Date(Date.now() - i * 86400000), CONFIG.ZONA_HORARIA, 'yyyy-MM-dd');
    dias.push({ fecha: fecha, visitas: porDia[fecha] || 0 });
  }

  // Horas acumuladas por alumno (últimos 30 días)
  const limite = Utilities.formatDate(new Date(Date.now() - 30 * 86400000), CONFIG.ZONA_HORARIA, 'yyyy-MM-dd');
  const horas = {};
  reg.forEach(f => {
    if (f[0] < limite || !f[5]) return;
    const p = f[5].split(':').map(Number);
    const min = (p[0] || 0) * 60 + (p[1] || 0);
    const k = f[1];
    horas[k] = horas[k] || { rut: f[1], nombre: f[2], minutos: 0, visitas: 0 };
    horas[k].minutos += min;
    horas[k].visitas++;
  });
  const ranking = Object.keys(horas).map(k => horas[k]).sort((a, b) => b.minutos - a.minutos).slice(0, 15);

  const herramientas = filas_('HERR').map(f => ({
    codigo: f[0], nombre: f[1], estado: f[3] ? 'Prestada' : 'Disponible', rut: f[3], persona: f[4], desde: f[5],
  })).filter(h => h.codigo);

  const movimientos = filas_('MOV', 60).reverse().map(f => ({
    fecha: f[0], hora: f[1], codigo: f[2], herramienta: f[3], rut: f[4], nombre: f[5], accion: f[6],
  }));

  const alertas = registroHoy.filter(r => r.obs).length;
  return {
    ok: true,
    actualizado: horaAhora_().slice(0, 5),
    fecha: hoy,
    stats: {
      dentro: dentro.length,
      visitasHoy: registroHoy.length,
      prestadas: herramientas.filter(h => h.estado === 'Prestada').length,
      totalHerramientas: herramientas.length,
      alertas: alertas,
    },
    dentro: dentro,
    registroHoy: registroHoy,
    herramientas: herramientas,
    movimientos: movimientos,
    dias: dias,
    ranking: ranking,
    planilla: SpreadsheetApp.getActiveSpreadsheet().getUrl(),
  };
}

function devolverManual_(codigo) {
  codigo = limpiarCodigo_(codigo);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const herr = buscarHerramienta_(codigo);
    if (!herr) return error_('Herramienta no encontrada.');
    const d = herr.datos;
    if (!d[3]) return error_('La herramienta ya está disponible.');
    const hoja = hoja_('HERR');
    hoja.getRange(herr.fila, 3, 1, 4).setValues([['Disponible', '', '', '']]);
    hoja.getRange(herr.fila, 1, 1, 6).setBackground(null);
    hoja_('MOV').appendRow([fechaHoy_(), horaAhora_(), codigo, d[1], d[3], d[4], 'Devolución (manual, encargado)']);
    return { ok: true, mensaje: d[1] + ' marcada como devuelta.' };
  } finally {
    lock.releaseLock();
  }
}

function cerrarSalidaManual_(rut) {
  rut = normalizarRut(rut);
  if (!rut) return error_('RUT no válido.');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const abierta = entradaAbierta_(rut);
    if (!abierta) return error_('Ese alumno no tiene una entrada abierta hoy.');
    const hoja = hoja_('REGISTRO');
    const ahora = horaAhora_();
    const min = minutos_(ahora) - minutos_(abierta.entrada);
    hoja.getRange(abierta.fila, 5, 1, 2).setValues([[ahora, hhmm_(min)]]);
    const celda = hoja.getRange(abierta.fila, 8);
    const previa = celda.getDisplayValues()[0][0];
    celda.setValue((previa ? previa + ' · ' : '') + 'Salida marcada por el encargado');
    return { ok: true, mensaje: 'Salida registrada a las ' + ahora.slice(0, 5) + '.' };
  } finally {
    lock.releaseLock();
  }
}
