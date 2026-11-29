/**
 * TALLER QR — Entrada/salida y préstamo de herramientas
 * Universidad de Talca · Ingeniería Civil Mecánica
 *
 * - QR fijo en la puerta del taller: el primer escaneo del día marca ENTRADA,
 *   el siguiente marca SALIDA (y así sucesivamente si sale y vuelve a entrar).
 * - Cada herramienta lleva una etiqueta QR: si está disponible, el alumno la
 *   pide prestada; si la tiene él, la devuelve.
 * - Al final de la jornada un cierre automático marca a quienes no registraron
 *   salida y envía al dueño de la planilla la lista de herramientas no devueltas.
 */

// ======================= CONFIGURACIÓN =======================
const CONFIG = {
  USAR_LISTA_ALUMNOS: true,      // true: solo RUT que estén en la hoja "Alumnos"
  HORA_CIERRE: 22,               // hora (0-23) del cierre automático diario
  AVISO_POR_CORREO: true,        // enviar resumen del cierre al dueño de la planilla
  MIN_ENTRE_ESCANEOS_MIN: 1,     // ignora un segundo escaneo de la puerta dentro de este tiempo
  ZONA_HORARIA: 'America/Santiago',
  NOMBRE: 'Taller · Ingeniería Civil Mecánica · Universidad de Talca',
  // URL pública de la app (termina en /exec). Si se deja vacía se detecta sola.
  URL_APP: 'https://script.google.com/macros/s/AKfycbzFk5KTwxrKi8L8ldmCbj3x5I6aoonC6CO6Ngo7ZzahgDtFeEy50sXB68_sPegRH5ZA/exec',
  // Página pública fuera de Google (GitHub Pages) que abren los QR. Si se deja vacía, los QR abren la app de Google.
  URL_PUBLICA: 'https://lukasjaque91.github.io/taller-qr/',

  // Verificación de ubicación al marcar entrada y salida
  UBICACION: {
    ACTIVA: true,
    LAT: -35.0019821,             // Escuela de Ingeniería Civil Mecánica (de tu enlace de Google Maps)
    LNG: -71.2292256,
    RADIO_M: 150,                 // distancia máxima permitida al taller, en metros
    PERMITIR_SIN_UBICACION: false, // true: si el alumno no da permiso, se registra pero queda marcado
  },
};

const H = {
  REGISTRO: 'Registro taller',
  ALUMNOS: 'Alumnos',
  HERR: 'Herramientas',
  MOV: 'Movimientos herramientas',
};
const ENC = {
  REGISTRO: ['Fecha', 'RUT', 'Nombre', 'Entrada', 'Salida', 'Tiempo (h:mm)', 'Dispositivo', 'Observación',
             'Ubicación entrada', 'Distancia entrada (m)', 'Ubicación salida', 'Distancia salida (m)'],
  ALUMNOS: ['RUT', 'Nombre', 'Email', 'Notas'],
  HERR: ['Código', 'Herramienta', 'Estado', 'Prestada a (RUT)', 'Nombre', 'Desde'],
  MOV: ['Fecha', 'Hora', 'Código', 'Herramienta', 'RUT', 'Nombre', 'Acción'],
};

// ======================= MENÚ =======================
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Taller QR')
    .addItem('1. Configuración inicial', 'configurarInicial')
    .addItem('2. Activar cierre automático diario', 'activarCierre')
    .addItem('Ver enlace para imprimir etiquetas QR', 'mostrarEnlaces')
    .addItem('Ejecutar cierre ahora', 'cierreManual')
    .addItem('Cambiar clave del encargado', 'cambiarClave')
    .addToUi();
}

// Seguridad: las funciones del menú llaman primero a getUi(). Desde la aplicación web
// (google.script.run) getUi() falla, así que nadie de afuera puede ejecutarlas.
function configurarInicial() {
  const ui = SpreadsheetApp.getUi();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone(CONFIG.ZONA_HORARIA);
  Object.keys(H).forEach(k => prepararHoja_(ss, H[k], ENC[k]));
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('SECRETO')) props.setProperty('SECRETO', Utilities.getUuid() + Utilities.getUuid());
  if (!props.getProperty('CLAVE')) cambiarClave();
  ui.alert(
    'Hojas creadas. Pasos siguientes:\n' +
    '1) Llena "Alumnos" y "Herramientas" (código y nombre).\n' +
    '2) Publica: Extensiones > Apps Script > Implementar > Nueva implementación > Aplicación web.\n' +
    '3) Menú Taller QR > Activar cierre automático diario.\n' +
    '4) Menú Taller QR > Ver enlace para imprimir etiquetas QR.'
  );
}

function cambiarClave() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('Clave del encargado', 'Clave del panel y de las etiquetas QR (mínimo 10 caracteres; usa una frase larga):', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const c = r.getResponseText().trim();
  if (c.length < 10) { ui.alert('Mínimo 10 caracteres.'); return; }
  PropertiesService.getScriptProperties().setProperty('CLAVE', c);
  ui.alert('Clave guardada.');
}

function activarCierre() {
  const ui = SpreadsheetApp.getUi();
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'cierreDiario')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('cierreDiario').timeBased().everyDays(1).atHour(CONFIG.HORA_CIERRE).create();
  ui.alert('Cierre automático activado todos los días alrededor de las ' + CONFIG.HORA_CIERRE + ':00.');
}

function mostrarEnlaces() {
  const ui = SpreadsheetApp.getUi();
  const url = urlApp_();
  if (!url) { ui.alert('Primero publica la aplicación web (Implementar > Nueva implementación).'); return; }
  ui.alert('Página para imprimir las etiquetas (pide la clave del encargado):\n\n' + (CONFIG.URL_PUBLICA ? CONFIG.URL_PUBLICA + 'etiquetas.html' : url + '?p=etiquetas'));
}

function prepararHoja_(ss, nombre, encabezados) {
  let hoja = ss.getSheetByName(nombre);
  if (!hoja) hoja = ss.insertSheet(nombre);
  if (hoja.getLastRow() === 0) {
    hoja.appendRow(encabezados);
    hoja.getRange(1, 1, 1, encabezados.length).setFontWeight('bold').setBackground('#e8eaf6');
    hoja.setFrozenRows(1);
  }
  // Todo como texto para que Sheets no convierta fechas, horas ni RUT
  hoja.getRange(1, 1, hoja.getMaxRows(), encabezados.length).setNumberFormat('@');
  return hoja;
}

function hoja_(clave) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName(H[clave]) || prepararHoja_(ss, H[clave], ENC[clave]);
}

// ======================= APLICACIÓN WEB =======================
function doGet(e) {
  const p = (e && e.parameter) || {};
  const esEtiquetas = p.p === 'etiquetas';
  return HtmlService.createHtmlOutputFromFile(esEtiquetas ? 'Etiquetas' : 'Escanear')
    .setTitle(esEtiquetas ? 'Etiquetas QR · Taller' : 'Taller · Ing. Civil Mecánica UTalca')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/**
 * API para la página pública (fuera de Google). Recibe JSON en el cuerpo (text/plain)
 * y responde JSON. Así el celular no necesita abrir script.google.com y no importa
 * cuántas cuentas de Google tenga abiertas.
 */
function doPost(e) {
  let r;
  try {
    const cuerpo = (e && e.postData && e.postData.contents) || '{}';
    if (cuerpo.length > MAX_CUERPO) throw falla_('Solicitud demasiado grande.');
    let d;
    try { d = JSON.parse(cuerpo); } catch (x) { throw falla_('Solicitud no válida.'); }
    if (!d || typeof d !== 'object' || Array.isArray(d)) throw falla_('Solicitud no válida.');
    if (d.accion === 'consultar') r = consultar(d);
    else if (d.accion === 'registrar') r = registrar(d);
    else if (d.accion === 'etiquetas') r = { ok: true, lista: listarEtiquetas(d.clave) };
    else r = panelApi_(d); // panel del profesor (Demo.gs)
  } catch (err) {
    r = error_(mensajePublico_(err));
  }
  return ContentService.createTextOutput(JSON.stringify(r)).setMimeType(ContentService.MimeType.JSON);
}

/** Lo llama la página del alumno al abrirse: dice qué va a pasar si confirma. */
function consultar(datos) {
  datos = datos || {};
  const rut = datos.rut ? normalizarRut(datos.rut) : null;
  if (datos.a === 'puerta') {
    if (!firmaValida_('PUERTA', datos.k)) return error_('Este QR no es válido.');
    if (!rut) return { ok: true, tipo: 'puerta', titulo: 'Entrada / salida del taller', accion: 'Registrar' };
    const abierta = entradaAbierta_(rut);
    return { ok: true, tipo: 'puerta', titulo: 'Entrada / salida del taller', accion: abierta ? 'Registrar SALIDA' : 'Registrar ENTRADA' };
  }
  if (datos.h) {
    const codigo = limpiarCodigo_(datos.h);
    if (!codigo || !firmaValida_('H|' + codigo, datos.k)) return error_('Este QR no es válido.');
    const herr = buscarHerramienta_(codigo);
    if (!herr) return error_('La herramienta ' + codigo + ' no está registrada. Avisa al encargado.');
    const d = herr.datos;
    let accion = 'Pedir prestada', detalle = 'Disponible';
    if (d[3]) {
      if (rut && d[3] === rut) { accion = 'Devolver'; detalle = 'La tienes tú desde ' + d[5]; }
      else { accion = ''; detalle = 'Prestada a ' + nombreCorto_(d[4]) + ' desde ' + d[5]; }
    }
    return { ok: true, tipo: 'herramienta', titulo: d[1] + ' (' + codigo + ')', detalle: detalle, accion: accion };
  }
  return error_('Abre esta página escaneando un QR del taller.');
}

/** Lo llama la página del alumno al presionar el botón. */
function registrar(datos) {
  datos = datos || {};
  const rut = normalizarRut(datos.rut);
  if (!rut) return error_('RUT no válido. Escríbelo con dígito verificador, ej. 12345678-5.');
  let nombre = '';
  if (CONFIG.USAR_LISTA_ALUMNOS) {
    const al = buscarAlumno_(rut);
    if (!al) return error_('Tu RUT no está en la lista del taller. Avisa al encargado.');
    nombre = al.nombre;
  }
  const dispositivo = String(datos.dispositivo || '').replace(/[^a-zA-Z0-9-]/g, '').slice(0, 40);

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return error_('Hay muchos registros a la vez. Intenta de nuevo.');
  try {
    if (datos.a === 'puerta') {
      if (!firmaValida_('PUERTA', datos.k)) return error_('Este QR no es válido.');
      const ubic = evaluarUbicacion_(datos.geo);
      if (ubic.rechazar) return error_(ubic.mensaje);
      return marcarPuerta_(rut, nombre, dispositivo, ubic);
    }
    const codigo = limpiarCodigo_(datos.h);
    if (!codigo || !firmaValida_('H|' + codigo, datos.k)) return error_('Este QR no es válido.');
    return moverHerramienta_(codigo, rut, nombre);
  } finally {
    lock.releaseLock();
  }
}

// ----- Puerta -----
function entradaAbierta_(rut) {
  const hoja = hoja_('REGISTRO');
  const hoy = fechaHoy_();
  const ult = hoja.getLastRow();
  if (ult < 2) return null;
  const desde = Math.max(2, ult - 2000 + 1);
  const datos = hoja.getRange(desde, 1, ult - desde + 1, 5).getDisplayValues();
  for (let i = datos.length - 1; i >= 0; i--) {
    const f = datos[i];
    if (f[0] !== hoy) continue;
    if (f[1] === rut) return f[4] ? null : { fila: desde + i, entrada: f[3] };
  }
  return null;
}

function marcarPuerta_(rut, nombre, dispositivo, ubic) {
  ubic = ubic || { texto: '', distancia: '', obs: '' };
  const hoja = hoja_('REGISTRO');
  const ahora = horaAhora_();
  const abierta = entradaAbierta_(rut);
  if (abierta) {
    const min = minutos_(ahora) - minutos_(abierta.entrada);
    if (min < CONFIG.MIN_ENTRE_ESCANEOS_MIN) {
      return { ok: true, mensaje: 'Tu entrada ya quedó registrada a las ' + abierta.entrada.slice(0, 5) + '.', nombre: nombre };
    }
    hoja.getRange(abierta.fila, 5, 1, 2).setValues([[ahora, hhmm_(min)]]);
    hoja.getRange(abierta.fila, 11, 1, 2).setValues([[ubic.texto, ubic.distancia]]);
    if (ubic.obs) {
      const celdaObs = hoja.getRange(abierta.fila, 8);
      const previa = celdaObs.getDisplayValues()[0][0];
      celdaObs.setValue((previa ? previa + ' · ' : '') + 'Salida: ' + ubic.obs);
      hoja.getRange(abierta.fila, 1, 1, ENC.REGISTRO.length).setBackground('#fff3cd');
    }
    const pendientes = herramientasDe_(rut);
    let msg = 'Salida registrada a las ' + ahora.slice(0, 5) + '. Estuviste ' + hhmm_(min) + ' h.';
    if (pendientes.length) msg += '\n⚠️ Aún tienes: ' + pendientes.join(', ') + '. Devuélvelas antes de irte.';
    return { ok: true, mensaje: msg, nombre: nombre, alerta: pendientes.length > 0 };
  }
  // Nueva entrada. Marcar si el mismo celular ya registró a otro RUT hoy.
  let obs = '';
  if (dispositivo && hoja.getLastRow() > 1) {
    const ult = hoja.getLastRow(), desde = Math.max(2, ult - 2000 + 1);
    const otros = hoja.getRange(desde, 1, ult - desde + 1, 7).getDisplayValues()
      .filter(f => f[0] === fechaHoy_() && f[6] === dispositivo && f[1] !== rut).map(f => f[1]);
    if (otros.length) obs = 'Mismo celular que: ' + Array.from(new Set(otros)).join(', ');
  }
  if (ubic.obs) obs = (obs ? obs + ' · ' : '') + 'Entrada: ' + ubic.obs;
  hoja.appendRow([fechaHoy_(), rut, nombre, ahora, '', '', dispositivo, obs, ubic.texto, ubic.distancia, '', '']);
  if (obs) hoja.getRange(hoja.getLastRow(), 1, 1, ENC.REGISTRO.length).setBackground('#fff3cd');
  return { ok: true, mensaje: 'Entrada registrada a las ' + ahora.slice(0, 5) + '. Al irte, escanea el mismo QR para marcar la salida.', nombre: nombre };
}

// ----- Ubicación -----
/**
 * geo = {lat, lng, precision} enviado por el celular, o {error: '...'} si no se pudo obtener.
 * La precisión del GPS dentro de edificios es baja, por eso se descuenta (hasta 100 m) antes de comparar.
 */
function evaluarUbicacion_(geo) {
  const U = CONFIG.UBICACION;
  if (!U || !U.ACTIVA) return { texto: '', distancia: '', obs: '' };
  const lat = geo && Number(geo.lat), lng = geo && Number(geo.lng);
  if (!geo || !isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    const motivo = String((geo && geo.error) || 'sin permiso').slice(0, 60);
    if (!U.PERMITIR_SIN_UBICACION) {
      return { rechazar: true, mensaje: 'Debes permitir el acceso a tu ubicación para registrarte. Actívala en tu navegador y vuelve a escanear.' };
    }
    return { texto: '', distancia: '', obs: 'Sin ubicación (' + motivo + ')' };
  }
  const precision = Math.max(0, Number(geo.precision) || 0);
  const distancia = Math.round(distanciaM_(lat, lng, U.LAT, U.LNG));
  const texto = lat.toFixed(6) + ',' + lng.toFixed(6) + ' ±' + Math.round(precision) + 'm';
  if (distancia - Math.min(precision, 100) > U.RADIO_M) {
    return { rechazar: true, mensaje: 'Estás a unos ' + distancia + ' m del taller. Debes estar en el taller para registrarte.' };
  }
  return { texto: texto, distancia: distancia, obs: precision > 300 ? 'Ubicación imprecisa' : '' };
}

function distanciaM_(lat1, lng1, lat2, lng2) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad, dLng = (lng2 - lng1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// ----- Herramientas -----
function buscarHerramienta_(codigo) {
  const hoja = hoja_('HERR');
  const ult = hoja.getLastRow();
  if (ult < 2) return null;
  const datos = hoja.getRange(2, 1, ult - 1, 6).getDisplayValues();
  for (let i = 0; i < datos.length; i++) {
    if (limpiarCodigo_(datos[i][0]) === codigo) return { fila: i + 2, datos: datos[i] };
  }
  return null;
}

function moverHerramienta_(codigo, rut, nombre) {
  const herr = buscarHerramienta_(codigo);
  if (!herr) return error_('La herramienta ' + codigo + ' no está registrada.');
  const hoja = hoja_('HERR');
  const d = herr.datos;
  const ahora = horaAhora_();
  const cuando = fechaHoy_() + ' ' + ahora.slice(0, 5);
  let accion;
  if (!d[3]) {
    hoja.getRange(herr.fila, 3, 1, 4).setValues([['Prestada', rut, nombre, cuando]]);
    hoja.getRange(herr.fila, 1, 1, 6).setBackground('#fde7e7');
    accion = 'Préstamo';
  } else if (d[3] === rut) {
    hoja.getRange(herr.fila, 3, 1, 4).setValues([['Disponible', '', '', '']]);
    hoja.getRange(herr.fila, 1, 1, 6).setBackground(null);
    accion = 'Devolución';
  } else {
    return error_(d[1] + ' está prestada a ' + nombreCorto_(d[4]) + ' desde ' + d[5] + '. Esa persona debe devolverla escaneando el QR.');
  }
  hoja_('MOV').appendRow([fechaHoy_(), ahora, codigo, d[1], rut, nombre, accion]);
  return {
    ok: true, nombre: nombre,
    mensaje: accion === 'Préstamo' ? 'Te llevaste: ' + d[1] + '. Para devolverla escanea el mismo QR.' : 'Devolviste: ' + d[1] + '. ¡Gracias!',
  };
}

function herramientasDe_(rut) {
  const hoja = hoja_('HERR');
  if (hoja.getLastRow() < 2) return [];
  return hoja.getRange(2, 1, hoja.getLastRow() - 1, 4).getDisplayValues()
    .filter(f => f[3] === rut).map(f => f[1]);
}

// ======================= CIERRE DIARIO =======================
/**
 * Lo llama el disparador diario. Solo se ejecuta si el evento viene de un disparador
 * real de este proyecto: así nadie puede forzar el cierre desde la aplicación web.
 */
function cierreDiario(e) {
  const uid = e && e.triggerUid ? String(e.triggerUid) : '';
  if (!uid || !ScriptApp.getProjectTriggers().some(t => t.getUniqueId() === uid)) throw falla_('No autorizado.');
  return cierre_();
}

/** Menú "Ejecutar cierre ahora" (solo desde la planilla). */
function cierreManual() {
  const ui = SpreadsheetApp.getUi();
  const r = cierre_();
  ui.alert('Cierre hecho. Sin salida: ' + r.sinSalida.length + ' · Herramientas prestadas: ' + r.prestadas.length);
}

function cierre_() {
  const hoy = fechaHoy_();
  const reg = hoja_('REGISTRO');
  const sinSalida = [];
  if (reg.getLastRow() > 1) {
    const ult = reg.getLastRow(), desde = Math.max(2, ult - 2000 + 1);
    const datos = reg.getRange(desde, 1, ult - desde + 1, 8).getDisplayValues();
    datos.forEach((f, i) => {
      if (f[0] === hoy && f[3] && !f[4]) {
        const fila = desde + i;
        reg.getRange(fila, 8).setValue((f[7] ? f[7] + ' · ' : '') + 'Sin salida registrada');
        reg.getRange(fila, 1, 1, 8).setBackground('#fde7e7');
        sinSalida.push((f[2] || f[1]) + ' (entró ' + f[3].slice(0, 5) + ')');
      }
    });
  }
  const herr = hoja_('HERR');
  const prestadas = herr.getLastRow() > 1
    ? herr.getRange(2, 1, herr.getLastRow() - 1, 6).getDisplayValues()
        .filter(f => f[3]).map(f => f[1] + ' (' + f[0] + ') → ' + (f[4] || f[3]) + ', desde ' + f[5])
    : [];
  if (CONFIG.AVISO_POR_CORREO && (sinSalida.length || prestadas.length)) {
    const cuerpo =
      'Cierre del ' + hoy + ' · ' + CONFIG.NOMBRE + '\n\n' +
      'Sin salida registrada (' + sinSalida.length + '):\n' + (sinSalida.join('\n') || '—') + '\n\n' +
      'Herramientas no devueltas (' + prestadas.length + '):\n' + (prestadas.join('\n') || '—') + '\n\n' +
      SpreadsheetApp.getActiveSpreadsheet().getUrl();
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(), 'Taller: cierre del ' + hoy, cuerpo);
  }
  return { sinSalida: sinSalida, prestadas: prestadas };
}

// ======================= ETIQUETAS =======================
function listarEtiquetas(clave) {
  verificarClave_(clave);
  const url = CONFIG.URL_PUBLICA || urlApp_();
  const lista = [{ titulo: 'ENTRADA / SALIDA', sub: CONFIG.NOMBRE, url: url + '?a=puerta&k=' + firmar_('PUERTA'), grande: true }];
  const hoja = hoja_('HERR');
  if (hoja.getLastRow() > 1) {
    hoja.getRange(2, 1, hoja.getLastRow() - 1, 2).getDisplayValues().forEach(f => {
      const c = limpiarCodigo_(f[0]);
      if (c) lista.push({ titulo: f[1] || c, sub: c, url: url + '?h=' + encodeURIComponent(c) + '&k=' + firmar_('H|' + c) });
    });
  }
  return lista;
}

// ======================= UTILIDADES =======================
function normalizarRut(valor) {
  const r = String(valor || '').toUpperCase().replace(/[^0-9K]/g, '');
  if (r.length < 2) return null;
  const cuerpo = r.slice(0, -1).replace(/^0+/, '');
  const dv = r.slice(-1);
  if (!/^\d{6,8}$/.test(cuerpo)) return null;
  let suma = 0, mult = 2;
  for (let i = cuerpo.length - 1; i >= 0; i--) {
    suma += Number(cuerpo[i]) * mult;
    mult = mult === 7 ? 2 : mult + 1;
  }
  const resto = 11 - (suma % 11);
  const dvCalc = resto === 11 ? '0' : resto === 10 ? 'K' : String(resto);
  return dvCalc === dv ? cuerpo + '-' + dv : null;
}

function buscarAlumno_(rut) {
  const cache = CacheService.getScriptCache();
  let mapa;
  const c = cache.get('alumnos');
  if (c) mapa = JSON.parse(c);
  else {
    mapa = {};
    const hoja = hoja_('ALUMNOS');
    if (hoja.getLastRow() > 1) {
      hoja.getRange(2, 1, hoja.getLastRow() - 1, 2).getDisplayValues().forEach(f => {
        const r = normalizarRut(f[0]);
        if (r) mapa[r] = { nombre: f[1].trim() };
      });
    }
    try { cache.put('alumnos', JSON.stringify(mapa), 300); } catch (e) { /* lista muy grande */ }
  }
  return mapa[rut] || null;
}

function limpiarCodigo_(c) {
  c = String(c || '').trim().toUpperCase();
  return /^[A-Z0-9_.\-]{1,30}$/.test(c) ? c : null;
}

function firmar_(texto) {
  const secreto = PropertiesService.getScriptProperties().getProperty('SECRETO');
  if (!secreto) throw falla_('Falta la configuración inicial.');
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(texto, secreto)).replace(/=+$/, '').slice(0, 16);
}

function firmaValida_(texto, firma) {
  return !!firma && igualSeguro_(firmar_(texto), String(firma));
}

/** Compara dos textos en tiempo constante (evita ataques de tiempo). */
function igualSeguro_(a, b) {
  a = String(a); b = String(b);
  let dif = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) dif |= (a.charCodeAt(i) | 0) ^ (b.charCodeAt(i) | 0);
  return dif === 0;
}

/** "Lukas Jaque Figueroa" → "Lukas J." (no mostrar nombres completos a terceros). */
function nombreCorto_(n) {
  const p = String(n || '').trim().split(/\s+/).filter(Boolean);
  if (!p.length) return 'otro alumno';
  return p[0] + (p[1] ? ' ' + p[1].charAt(0).toUpperCase() + '.' : '');
}

function fechaHoy_() { return Utilities.formatDate(new Date(), CONFIG.ZONA_HORARIA, 'yyyy-MM-dd'); }
function horaAhora_() { return Utilities.formatDate(new Date(), CONFIG.ZONA_HORARIA, 'HH:mm:ss'); }
function minutos_(hms) { const p = String(hms).split(':').map(Number); return p[0] * 60 + p[1] + (p[2] || 0) / 60; }
function hhmm_(min) { min = Math.max(0, Math.round(min)); return Math.floor(min / 60) + ':' + ('0' + (min % 60)).slice(-2); }
function urlApp_() { return CONFIG.URL_APP || ScriptApp.getService().getUrl(); }
function error_(m) { return { ok: false, mensaje: m }; }

// ----- Errores -----
const MAX_CUERPO = 8000; // bytes máximos aceptados por la API

/** Error con un mensaje que sí se puede mostrar al usuario. */
function falla_(m) { const e = new Error(m); e.publico = true; return e; }

/** Nunca devuelve detalles internos: solo mensajes creados con falla_(). */
function mensajePublico_(err) {
  if (err && err.publico) return err.message;
  console.error(err && err.stack || err);
  return 'Ocurrió un error interno. Intenta de nuevo en un momento.';
}
