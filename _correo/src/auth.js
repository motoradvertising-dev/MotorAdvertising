// Inicio de sesión del único administrador, sesiones, límite de intentos y CSRF.

import { error, json, leerJson } from './http.js';

const COOKIE = '__Host-mc_sesion';
const DURACION_SESION_S = 7 * 24 * 3600; // 7 días
const VENTANA_INTENTOS_S = 15 * 60; // 15 minutos
const MAX_INTENTOS_IP = 5; // fallos por IP en la ventana
const MAX_INTENTOS_TOTAL = 30; // fallos de todas las IP en la ventana
const MAX_ITERACIONES = 100_000; // límite de PBKDF2 en Cloudflare Workers

const ahora = () => Math.floor(Date.now() / 1000);
const enc = new TextEncoder();

function aBase64Url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function deBase64(b64) {
  const limpio = b64.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(limpio + '='.repeat((4 - (limpio.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function tokenAleatorio(n = 32) {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return aBase64Url(a);
}

async function sha256(texto) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(texto));
  return aBase64Url(new Uint8Array(d));
}

function igualesTiempoConstante(a, b) {
  if (a.length !== b.length) return false;
  let dif = 0;
  for (let i = 0; i < a.length; i++) dif |= a[i] ^ b[i];
  return dif === 0;
}

function textosIguales(a, b) {
  return igualesTiempoConstante(enc.encode(String(a)), enc.encode(String(b)));
}

// Formato del hash (lo genera tools/hash-password.mjs):
//   pbkdf2_sha256$<iteraciones>$<sal base64>$<hash base64>
export async function verificarContrasena(contrasena, guardado) {
  const partes = String(guardado || '').trim().split('$');
  if (partes.length !== 4 || partes[0] !== 'pbkdf2_sha256') {
    throw new Error('ADMIN_PASSWORD_HASH no tiene el formato esperado.');
  }
  const iteraciones = Number.parseInt(partes[1], 10);
  if (!Number.isInteger(iteraciones) || iteraciones < 10_000 || iteraciones > MAX_ITERACIONES) {
    throw new Error('ADMIN_PASSWORD_HASH tiene un número de iteraciones inválido.');
  }
  const sal = deBase64(partes[2]);
  const esperado = deBase64(partes[3]);
  const clave = await crypto.subtle.importKey('raw', enc.encode(contrasena), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: sal, iterations: iteraciones },
    clave,
    esperado.length * 8,
  );
  return igualesTiempoConstante(new Uint8Array(bits), esperado);
}

function leerCookie(request, nombre) {
  const cabecera = request.headers.get('Cookie') || '';
  for (const parte of cabecera.split(';')) {
    const i = parte.indexOf('=');
    if (i === -1) continue;
    if (parte.slice(0, i).trim() === nombre) return parte.slice(i + 1).trim();
  }
  return null;
}

function cookieSesion(valor, maxAge) {
  return `${COOKIE}=${valor}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}

// Devuelve { id, csrf } si la petición trae una sesión válida; si no, null.
export async function sesionActual(request, env) {
  const token = leerCookie(request, COOKIE);
  if (!token || token.length > 100) return null;
  const id = await sha256(token);
  const fila = await env.DB.prepare('SELECT id, csrf FROM sesiones WHERE id = ? AND expira > ?')
    .bind(id, ahora())
    .first();
  return fila || null;
}

// La petición viene de nuestra propia página (no de otro sitio).
export function mismoOrigen(request, url) {
  const origen = request.headers.get('Origin');
  if (origen) return origen === url.origin;
  return request.headers.get('Sec-Fetch-Site') === 'same-origin';
}

// Comprobación CSRF para toda acción que envía o modifica:
// mismo origen + JSON + token CSRF de la sesión en la cabecera X-CSRF-Token.
export function verificarCsrf(request, url, sesion) {
  if (!mismoOrigen(request, url)) return 'Origen no permitido.';
  const tipo = request.headers.get('Content-Type') || '';
  if (!tipo.startsWith('application/json')) return 'Tipo de contenido no permitido.';
  const token = request.headers.get('X-CSRF-Token') || '';
  if (!sesion || !token || !textosIguales(token, sesion.csrf)) return 'Token de seguridad inválido. Recarga la página.';
  return null;
}

export async function iniciarSesion(request, env, url) {
  if (!mismoOrigen(request, url)) return error('Origen no permitido.', 403);
  if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) {
    return error('Tipo de contenido no permitido.', 415);
  }
  if (!env.ADMIN_PASSWORD_HASH) return error('El panel no tiene contraseña configurada.', 503);

  const ip = request.headers.get('CF-Connecting-IP') || 'desconocida';
  const t = ahora();
  const desde = t - VENTANA_INTENTOS_S;

  const [porIp, total] = await env.DB.batch([
    env.DB.prepare('SELECT COUNT(*) AS n, MIN(ts) AS primero FROM intentos_login WHERE ip = ? AND ts > ?').bind(ip, desde),
    env.DB.prepare('SELECT COUNT(*) AS n, MIN(ts) AS primero FROM intentos_login WHERE ts > ?').bind(desde),
  ]);
  const filaIp = porIp.results[0];
  const filaTotal = total.results[0];
  if (filaIp.n >= MAX_INTENTOS_IP || filaTotal.n >= MAX_INTENTOS_TOTAL) {
    const primero = filaIp.n >= MAX_INTENTOS_IP ? filaIp.primero : filaTotal.primero;
    const espera = Math.max(1, Math.ceil((primero + VENTANA_INTENTOS_S - t) / 60));
    return error(`Demasiados intentos. Espera ${espera} minuto${espera === 1 ? '' : 's'} e inténtalo de nuevo.`, 429, {
      'Retry-After': String(espera * 60),
    });
  }

  let datos;
  try {
    datos = await leerJson(request, 2_000);
  } catch (e) {
    return error(e.message, e.estado || 400);
  }
  const contrasena = typeof datos.contrasena === 'string' ? datos.contrasena : '';
  let correcta = false;
  if (contrasena.length > 0 && contrasena.length <= 200) {
    correcta = await verificarContrasena(contrasena, env.ADMIN_PASSWORD_HASH);
  }

  if (!correcta) {
    await env.DB.prepare('INSERT INTO intentos_login (ip, ts) VALUES (?, ?)').bind(ip, t).run();
    return error('Contraseña incorrecta.', 401);
  }

  const token = tokenAleatorio();
  const csrf = tokenAleatorio();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM intentos_login WHERE ip = ? OR ts <= ?').bind(ip, desde),
    env.DB.prepare('DELETE FROM sesiones WHERE expira <= ?').bind(t),
    env.DB.prepare('INSERT INTO sesiones (id, csrf, creada, expira) VALUES (?, ?, ?, ?)').bind(
      await sha256(token),
      csrf,
      t,
      t + DURACION_SESION_S,
    ),
  ]);
  return json({ ok: true, csrf }, 200, { 'Set-Cookie': cookieSesion(token, DURACION_SESION_S) });
}

export async function cerrarSesion(request, env, sesion) {
  if (sesion) await env.DB.prepare('DELETE FROM sesiones WHERE id = ?').bind(sesion.id).run();
  return json({ ok: true }, 200, { 'Set-Cookie': cookieSesion('', 0) });
}
