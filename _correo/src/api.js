// API interna del panel (/api/*). Todo, salvo /api/login, exige sesión;
// toda acción que envía o modifica exige además el token CSRF.

import { cerrarSesion, iniciarSesion, sesionActual, verificarCsrf } from './auth.js';
import { FIRMA_POR_DEFECTO, armarCuerpo, validarFirma } from './firma.js';
import { error, json, leerJson } from './http.js';
import { clienteResend, errorResend, guardarCabeceraCuota, usoDiario } from './resend.js';

const CARPETAS = ['inbox', 'sent', 'archive', 'spam', 'trash'];
const CARPETAS_DESTINO = ['inbox', 'archive', 'spam', 'trash'];
const MODOS = ['nuevo', 'responder', 'responder_todos', 'reenviar'];
const MAX_DESTINATARIOS = 10; // sin envíos masivos
const RE_ID = /^[A-Za-z0-9_-]{1,100}$/;
const RE_CORREO =
  /^[^\s@<>()",;:\\[\]]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

class ErrorUsuario extends Error {
  constructor(mensaje, estado = 400) {
    super(mensaje);
    this.estado = estado;
  }
}

function id(valor, nombre) {
  if (typeof valor !== 'string' || !RE_ID.test(valor)) throw new ErrorUsuario(`Identificador inválido: ${nombre}.`);
  return valor;
}

function listaCorreos(valor, campo) {
  if (valor == null || valor === '') return [];
  const partes = (Array.isArray(valor) ? valor : String(valor).split(/[,;\n]/))
    .map((s) => String(s).trim())
    .filter(Boolean);
  const vistos = new Set();
  const lista = [];
  for (const p of partes) {
    if (p.length > 254 || !RE_CORREO.test(p)) throw new ErrorUsuario(`Dirección no válida en ${campo}: ${p}`);
    const clave = p.toLowerCase();
    if (!vistos.has(clave)) {
      vistos.add(clave);
      lista.push(p);
    }
  }
  return lista;
}

function texto(valor, max, campo) {
  if (valor == null) return '';
  if (typeof valor !== 'string') throw new ErrorUsuario(`Campo inválido: ${campo}.`);
  if (valor.length > max) throw new ErrorUsuario(`El campo «${campo}» es demasiado largo.`);
  return valor;
}

async function leerFirma(env) {
  const fila = await env.DB.prepare('SELECT valor FROM ajustes WHERE clave = ?').bind('firma').first();
  return fila ? { ...FIRMA_POR_DEFECTO, ...JSON.parse(fila.valor) } : { ...FIRMA_POR_DEFECTO };
}

// ---------------------------------------------------------------------------

async function bandejas(env) {
  const resend = clienteResend(env);
  const { data, error: err } = await resend.inboxes.list({ limit: 100 });
  if (err) return errorResend(err);
  return json({
    bandejas: data.data.map((b) => ({
      id: b.id,
      direccion: b.email_address,
      nombre: b.name,
      no_leidos: b.unread,
    })),
  });
}

async function hilos(env, url) {
  const p = url.searchParams;
  const inboxId = id(p.get('bandeja'), 'bandeja');
  const carpeta = p.get('carpeta') || 'inbox';
  if (!CARPETAS.includes(carpeta)) throw new ErrorUsuario('Carpeta inválida.');
  const q = (p.get('q') || '').trim();
  if (q.length > 256) throw new ErrorUsuario('La búsqueda es demasiado larga.');
  const opciones = { inboxId, folders: [carpeta], limit: 25 };
  if (p.get('despues')) opciones.after = id(p.get('despues'), 'página');

  const resend = clienteResend(env);
  const { data, error: err } = q
    ? await resend.inboxes.threads.search({ ...opciones, query: q })
    : await resend.inboxes.threads.list(opciones);
  if (err) return errorResend(err);
  return json({ hilos: data.data, hay_mas: data.has_more });
}

async function hilo(env, url) {
  const inboxId = id(url.searchParams.get('bandeja'), 'bandeja');
  const threadId = id(url.searchParams.get('id'), 'hilo');
  const resend = clienteResend(env);

  const [resumen, primera] = await Promise.all([
    resend.inboxes.threads.get({ inboxId, threadId }),
    resend.inboxes.threads.emails.list({ inboxId, threadId, limit: 100 }),
  ]);
  if (resumen.error) return errorResend(resumen.error);
  if (primera.error) return errorResend(primera.error);

  const correos = [...primera.data.data];
  let hayMas = primera.data.has_more;
  for (let pagina = 1; hayMas && pagina < 5 && correos.length; pagina++) {
    const sig = await resend.inboxes.threads.emails.list({
      inboxId,
      threadId,
      limit: 100,
      after: correos[correos.length - 1].id,
    });
    if (sig.error) return errorResend(sig.error);
    correos.push(...sig.data.data);
    hayMas = sig.data.has_more;
  }
  return json({ hilo: resumen.data, correos, incompleto: hayMas });
}

async function cambiarEstado(request, env) {
  const d = await leerJson(request);
  const inboxId = id(d.bandeja, 'bandeja');
  const threadId = id(d.id, 'hilo');
  const cambios = {};
  if (typeof d.leido === 'boolean') cambios.read = d.leido;
  if (d.carpeta != null) {
    if (!CARPETAS_DESTINO.includes(d.carpeta)) throw new ErrorUsuario('Carpeta de destino inválida.');
    cambios.folder = d.carpeta;
  }
  if (!Object.keys(cambios).length) throw new ErrorUsuario('No hay cambios que aplicar.');

  const resend = clienteResend(env);
  const { data, error: err } = await resend.inboxes.threads.update({ inboxId, threadId, ...cambios });
  if (err) return errorResend(err);
  return json({ ok: true, hilo: data });
}

async function enviar(request, env) {
  const d = await leerJson(request, 300_000);
  const modo = d.modo;
  if (!MODOS.includes(modo)) throw new ErrorUsuario('Tipo de envío inválido.');
  const inboxId = id(d.bandeja, 'bandeja');
  const clave = typeof d.clave === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(d.clave) ? d.clave : null;
  if (!clave) throw new ErrorUsuario('Falta la clave de envío. Recarga la página.');

  const para = listaCorreos(d.para, 'Para');
  const cc = listaCorreos(d.cc, 'CC');
  const cco = listaCorreos(d.cco, 'CCO');
  const asunto = texto(d.asunto, 300, 'Asunto').replace(/[\r\n\t]+/g, ' ').trim();
  const mensaje = texto(d.mensaje, 50_000, 'Mensaje');
  if (!mensaje.trim()) throw new ErrorUsuario('Escribe un mensaje.');
  if (para.length + cc.length + cco.length > MAX_DESTINATARIOS) {
    throw new ErrorUsuario(`Máximo ${MAX_DESTINATARIOS} destinatarios por correo. Este panel no hace envíos masivos.`);
  }

  const firma = d.firma === false ? null : await leerFirma(env);
  let cita = null;
  if (d.cita && typeof d.cita === 'object' && (modo === 'responder' || modo === 'responder_todos')) {
    cita = { encabezado: texto(d.cita.encabezado, 300, 'cita'), texto: texto(d.cita.texto, 20_000, 'cita') };
  }
  const { text, html } = armarCuerpo({ mensaje, firma, cita });
  const resend = clienteResend(env);
  const extra = {};
  if (cc.length) extra.cc = cc;
  if (cco.length) extra.bcc = cco;

  let resultado;
  if (modo === 'nuevo') {
    if (!para.length) throw new ErrorUsuario('Agrega al menos un destinatario en Para.');
    if (!asunto) throw new ErrorUsuario('Escribe un asunto.');
    const borrador = await resend.inboxes.drafts.create(
      { inboxId, to: para, subject: asunto, text, html, ...extra },
      { idempotencyKey: `borrador-${clave}` },
    );
    if (borrador.error) return errorResend(borrador.error);
    resultado = await resend.inboxes.drafts.send({ inboxId, draftId: borrador.data.id }, { idempotencyKey: `envio-${clave}` });
    if (resultado.error) {
      // Se deja limpio: si no salió, se borra el borrador para no acumularlos.
      await resend.inboxes.drafts.remove({ inboxId, draftId: borrador.data.id }).catch(() => {});
    }
  } else {
    const threadId = id(d.hilo, 'hilo');
    const emailId = id(d.correo, 'correo');
    if (modo === 'reenviar') {
      if (!para.length) throw new ErrorUsuario('Agrega al menos un destinatario en Para.');
      resultado = await resend.inboxes.threads.emails.forward(
        { inboxId, threadId, emailId, to: para, text, html, ...(asunto ? { subject: asunto } : {}), ...extra },
        { idempotencyKey: clave },
      );
    } else {
      // En las respuestas el destinatario lo fija Resend (el remitente y, con
      // «responder a todos», los demás). Resend agrega In-Reply-To y References,
      // así la respuesta queda en el mismo hilo.
      resultado = await resend.inboxes.threads.emails.reply(
        {
          inboxId,
          threadId,
          emailId,
          text,
          html,
          replyAll: modo === 'responder_todos',
          ...(asunto ? { subject: asunto } : {}),
          ...extra,
        },
        { idempotencyKey: clave },
      );
    }
  }

  if (resultado.headers) await guardarCabeceraCuota(env, resultado.headers).catch(() => {});
  if (resultado.error) return errorResend(resultado.error);
  return json({ ok: true, id: resultado.data && resultado.data.id });
}

async function adjunto(env, url) {
  const p = url.searchParams;
  const emailId = id(p.get('correo'), 'correo');
  const attId = id(p.get('id'), 'adjunto');
  const direccion = p.get('dir') === 'outbound' ? 'outbound' : 'inbound';
  const resend = clienteResend(env);
  // Inboxes no documenta la descarga de adjuntos. Se usan los endpoints
  // documentados de correos recibidos / enviados con el id del mensaje.
  const { data, error: err } =
    direccion === 'inbound'
      ? await resend.emails.receiving.attachments.get({ emailId, id: attId })
      : await resend.emails.attachments.get({ emailId, id: attId });
  if (err || !data || !data.download_url) {
    return new Response(
      'No se pudo obtener el adjunto desde Resend. Ábrelo desde el panel de Resend (Emails → Receiving).',
      { status: 502, headers: { 'Content-Type': 'text/plain; charset=utf-8' } },
    );
  }
  let destino;
  try {
    destino = new URL(data.download_url);
  } catch {
    destino = null;
  }
  if (!destino || destino.protocol !== 'https:') {
    return new Response('Enlace de descarga inválido.', { status: 502, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  return Response.redirect(destino.toString(), 302);
}

async function uso(env) {
  const resend = clienteResend(env);
  return json(await usoDiario(env, resend));
}

async function guardarFirma(request, env) {
  const d = await leerJson(request, 5_000);
  let firma;
  try {
    firma = validarFirma(d);
  } catch (e) {
    throw new ErrorUsuario(e.message);
  }
  await env.DB.prepare(
    'INSERT INTO ajustes (clave, valor, actualizado) VALUES (?, ?, ?) ' +
      'ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado = excluded.actualizado',
  )
    .bind('firma', JSON.stringify(firma), Math.floor(Date.now() / 1000))
    .run();
  return json({ ok: true, firma });
}

// ---------------------------------------------------------------------------

const RUTAS = {
  'GET /api/bandejas': (req, env, url) => bandejas(env),
  'GET /api/hilos': (req, env, url) => hilos(env, url),
  'GET /api/hilo': (req, env, url) => hilo(env, url),
  'POST /api/hilo/estado': (req, env) => cambiarEstado(req, env),
  'POST /api/enviar': (req, env) => enviar(req, env),
  'GET /api/adjunto': (req, env, url) => adjunto(env, url),
  'GET /api/uso': (req, env) => uso(env),
  'GET /api/firma': async (req, env) => json({ firma: await leerFirma(env) }),
  'POST /api/firma': (req, env) => guardarFirma(req, env),
};

export async function manejarApi(request, env, url) {
  const clave = `${request.method} ${url.pathname}`;

  if (clave === 'POST /api/login') return iniciarSesion(request, env, url);

  const sesion = await sesionActual(request, env);
  // La pantalla de acceso pregunta si ya hay sesión: sin sesión no es un error.
  if (!sesion && clave === 'GET /api/sesion') {
    return json({ autenticado: false, contrasena: Boolean(env.ADMIN_PASSWORD_HASH) });
  }
  if (!sesion) return error('Sesión requerida.', 401);

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const problema = verificarCsrf(request, url, sesion);
    if (problema) return error(problema, 403);
  }

  if (clave === 'GET /api/sesion') {
    return json({ autenticado: true, csrf: sesion.csrf, avisos: env.NOTIFY_ENABLED === 'true' });
  }
  if (clave === 'POST /api/salir') return cerrarSesion(request, env, sesion);

  const manejador = RUTAS[clave];
  if (!manejador) return error('Ruta no encontrada.', 404);
  try {
    return await manejador(request, env, url);
  } catch (e) {
    if (e instanceof ErrorUsuario || e.estado) return error(e.message, e.estado || 400);
    throw e;
  }
}
