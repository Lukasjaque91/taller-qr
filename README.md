# Taller QR · Ingeniería Civil Mecánica, Universidad de Talca

Registro de entrada/salida y préstamo de herramientas del taller con códigos QR.

## Páginas (GitHub Pages)

- `index.html`: página que abre el alumno al escanear la puerta o una herramienta.
- `panel.html`: panel del profesor (pide la clave del encargado).
- `etiquetas.html`: afiche de la puerta y etiquetas de herramientas para imprimir (pide la clave).
- `privacidad.html`: aviso de privacidad para los alumnos (Ley 19.628 / Ley 21.719).

## Backend (Google Apps Script)

La carpeta `backend/` es una copia exacta del proyecto de Apps Script vinculado a la planilla
"Taller Mecánica". Para publicar un cambio: pegar cada archivo en el editor de Apps Script,
guardar, y en *Implementar → Administrar implementaciones → Editar → Nueva versión → Implementar*
(la URL `/exec` no cambia).

| Archivo | Contenido |
|---|---|
| `Code.gs` | Configuración, API (`doPost`), puerta, herramientas, cierre diario, utilidades |
| `Demo.gs` | Datos de demostración (funciones privadas) y API del panel del profesor |
| `Escanear.html`, `Etiquetas.html` | Páginas antiguas servidas por Apps Script (respaldo) |

Los datos se guardan solo en la planilla de Google Sheets. En este repositorio no hay datos de alumnos ni claves.

## Seguridad (resumen)

- Los QR llevan una firma HMAC-SHA256 con un secreto guardado en las propiedades del script.
- La clave del encargado se verifica en el servidor, en tiempo constante, con bloqueo de 15 minutos tras 10 intentos fallidos.
- Solo quedan públicas (llamables desde `google.script.run`) las funciones necesarias; las del menú fallan fuera de la planilla y el cierre diario exige un disparador real.
- La API nunca devuelve errores internos; acepta como máximo 8 KB por solicitud.
- Las páginas tienen CSP, `no-referrer`, `noindex`, protección contra incrustación y SRI en la librería de QR.

## Pruebas

```
npm install
npx playwright install chromium
npm test
```

`tests/backend.test.js` prueba el código de Apps Script en Node con los servicios de Google simulados.
`tests/paginas.test.js` abre las páginas en Chromium con la API simulada y revisa accesibilidad (axe-core),
XSS, CSV, sesión, SRI y clickjacking. Se ejecutan también en GitHub Actions en cada cambio.
