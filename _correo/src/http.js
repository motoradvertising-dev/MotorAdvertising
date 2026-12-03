// Utilidades HTTP y cabeceras de seguridad comunes a todas las respuestas.

// Política de seguridad del panel. Sin scripts en línea ni de terceros.
// - style-src 'unsafe-inline' e img-src https: hacen falta porque el iframe del
//   correo (srcdoc) hereda esta política: los correos traen estilos en línea y,
//   solo cuando pulsas «Cargar imágenes», imágenes remotas. El iframe además
//   lleva su propia CSP más estricta y no puede ejecutar scripts (sandbox).
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export function conSeguridad(respuesta, url) {
  const r = new Response(respuesta.body, respuesta);
  const h = r.headers;
  h.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('X-Frame-Options', 'DENY');
  h.set('Referrer-Policy', 'no-referrer');
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  if (url.protocol === 'https:') {
    h.set('Strict-Transport-Security', 'max-age=31536000');
  }
  const tipo = h.get('Content-Type') || '';
  if (tipo.includes('text/html')) {
    h.set('Content-Security-Policy', CSP);
    h.set('Cache-Control', 'no-store');
  }
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/webhooks/')) {
    h.set('Cache-Control', 'no-store');
  }
  return r;
}

export function json(datos, estado = 200, extra = {}) {
  return new Response(JSON.stringify(datos), {
    status: estado,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...extra },
  });
}

export function error(mensaje, estado = 400, extra = {}) {
  return json({ error: mensaje }, estado, extra);
}

// Lee el cuerpo JSON de una petición con un tamaño máximo.
export function demasiadoGrande(request, maxBytes) {
  const largo = Number.parseInt(request.headers.get('Content-Length') || '0', 10);
  return Number.isFinite(largo) && largo > maxBytes;
}

export async function leerJson(request, maxBytes = 200_000) {
  if (demasiadoGrande(request, maxBytes)) {
    const e = new Error('La solicitud es demasiado grande.');
    e.estado = 413;
    throw e;
  }
  const texto = await request.text();
  if (texto.length > maxBytes) {
    const e = new Error('La solicitud es demasiado grande.');
    e.estado = 413;
    throw e;
  }
  try {
    const datos = JSON.parse(texto || '{}');
    if (!datos || typeof datos !== 'object' || Array.isArray(datos)) throw new Error();
    return datos;
  } catch {
    const e = new Error('Solicitud con formato inválido.');
    e.estado = 400;
    throw e;
  }
}

export function escaparHtml(texto) {
  return String(texto ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
