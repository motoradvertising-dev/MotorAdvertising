// Panel privado de correo de Motor Advertising — Cloudflare Worker.
//
//   /admin/correo/        Panel (con sesión) o pantalla de acceso (sin sesión)
//   /admin/correo/sso     Entrada con la cuenta de motoradvertising.co (POST desde el sitio)
//   /api/*                API interna del panel (exige sesión y, al modificar, CSRF)
//   /webhooks/resend      Webhook de Resend (exige firma válida)
//
// La clave de API de Resend solo existe aquí, en el servidor (secreto del Worker).

import { manejarApi } from './api.js';
import { entrarConCuentaDelSitio, sesionActual } from './auth.js';
import { conSeguridad, error } from './http.js';
import { manejarWebhook } from './webhook.js';

const PANEL = '/admin/correo/';
const PAGINAS_PANEL = new Set(['/admin/correo', '/admin/correo/', '/admin/correo/index.html']);

async function servirArchivo(env, request, ruta) {
  const url = new URL(request.url);
  url.pathname = ruta;
  url.search = '';
  return env.ASSETS.fetch(new Request(url.toString(), { method: 'GET', headers: request.headers }));
}

async function manejar(request, env, url) {
  if (url.pathname === '/webhooks/resend') return manejarWebhook(request, env, url);
  if (url.pathname.startsWith('/api/')) return manejarApi(request, env, url);

  // Entrada desde el menú de motoradvertising.co con la cuenta de Google (Supabase).
  if (url.pathname === '/admin/correo/sso') {
    if (request.method !== 'POST') return Response.redirect(url.origin + PANEL, 302);
    return entrarConCuentaDelSitio(request, env, url);
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') return error('Método no permitido.', 405);

  if (url.pathname === '/' || url.pathname === '/admin' || url.pathname === '/admin/') {
    return Response.redirect(url.origin + PANEL, 302);
  }

  // Las páginas del panel exigen sesión: sin ella se muestra la pantalla de acceso.
  if (PAGINAS_PANEL.has(url.pathname)) {
    if (url.pathname !== PANEL) return Response.redirect(url.origin + PANEL, 302);
    const sesion = await sesionActual(request, env);
    return servirArchivo(env, request, sesion ? '/admin/correo/index.html' : '/admin/correo/entrar.html');
  }
  if (url.pathname === '/admin/correo/entrar.html') return Response.redirect(url.origin + PANEL, 302);

  // CSS, JS, fuentes, robots.txt (sin datos; no requieren sesión).
  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    let respuesta;
    try {
      respuesta = await manejar(request, env, url);
    } catch (e) {
      console.error('Error no controlado:', e && e.message);
      respuesta = error(e && e.estado ? e.message : 'Error interno del panel.', (e && e.estado) || 500);
    }
    return conSeguridad(respuesta, url);
  },
};
