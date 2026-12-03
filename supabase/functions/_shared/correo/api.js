// Rutas de la API del panel. Llegan aquí solo después de comprobar la sesión
// del administrador (ver servidor.js).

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

export class ErrorUsuario extends Error {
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

// Ajuste de avisos guardado en la tabla; sin fila, los avisos están activos.
export async function avisosActivos(almacen) {
  const v = await almacen.leer('avisos');
  return !(v && v.activos === false);
}

// `Resend`: clase del SDK. `almacen`: ajustes en Supabase (con el token del administrador).
export function crearApi({ config, Resend, almacen }) {
  const resend = () => clienteResend(config, Resend);

  async function leerFirma() {
    const v = await almacen.leer('firma');
    return v && typeof v === 'object' ? { ...FIRMA_POR_DEFECTO, ...v } : { ...FIRMA_POR_DEFECTO };
  }

  async function bandejas() {
    const { data, error: err } = await resend().inboxes.list({ limit: 100 });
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

  async function hilos(url) {
    const p = url.searchParams;
    const inboxId = id(p.get('bandeja'), 'bandeja');
    const carpeta = p.get('carpeta') || 'inbox';
    if (!CARPETAS.includes(carpeta)) throw new ErrorUsuario('Carpeta inválida.');
    const q = (p.get('q') || '').trim();
    if (q.length > 256) throw new ErrorUsuario('La búsqueda es demasiado larga.');
    const opciones = { inboxId, folders: [carpeta], limit: 25 };
    if (p.get('despues')) opciones.after = id(p.get('despues'), 'página');

    const r = resend();
    const { data, error: err } = q
      ? await r.inboxes.threads.search({ ...opciones, query: q })
      : await r.inboxes.threads.list(opciones);
    if (err) return errorResend(err);
    return json({ hilos: data.data, hay_mas: data.has_more });
  }

  async function hilo(url) {
    const inboxId = id(url.searchParams.get('bandeja'), 'bandeja');
    const threadId = id(url.searchParams.get('id'), 'hilo');
    const r = resend();

    const [resumen, primera] = await Promise.all([
      r.inboxes.threads.get({ inboxId, threadId }),
      r.inboxes.threads.emails.list({ inboxId, threadId, limit: 100 }),
    ]);
    if (resumen.error) return errorResend(resumen.error);
    if (primera.error) return errorResend(primera.error);

    const correos = [...primera.data.data];
    let hayMas = primera.data.has_more;
    for (let pagina = 1; hayMas && pagina < 5 && correos.length; pagina++) {
      const sig = await r.inboxes.threads.emails.list({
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

  async function cambiarEstado(request) {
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

    const { data, error: err } = await resend().inboxes.threads.update({ inboxId, threadId, ...cambios });
    if (err) return errorResend(err);
    return json({ ok: true, hilo: data });
  }

  async function enviar(request) {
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

    const firma = d.firma === false ? null : await leerFirma();
    let cita = null;
    if (d.cita && typeof d.cita === 'object' && (modo === 'responder' || modo === 'responder_todos')) {
      cita = { encabezado: texto(d.cita.encabezado, 300, 'cita'), texto: texto(d.cita.texto, 20_000, 'cita') };
    }
    const { text, html } = armarCuerpo({ mensaje, firma, cita });
    const r = resend();
    const extra = {};
    if (cc.length) extra.cc = cc;
    if (cco.length) extra.bcc = cco;

    let resultado;
    if (modo === 'nuevo') {
      if (!para.length) throw new ErrorUsuario('Agrega al menos un destinatario en Para.');
      if (!asunto) throw new ErrorUsuario('Escribe un asunto.');
      const borrador = await r.inboxes.drafts.create(
        { inboxId, to: para, subject: asunto, text, html, ...extra },
        { idempotencyKey: `borrador-${clave}` },
      );
      if (borrador.error) return errorResend(borrador.error);
      resultado = await r.inboxes.drafts.send({ inboxId, draftId: borrador.data.id }, { idempotencyKey: `envio-${clave}` });
      if (resultado.error) {
        // Se deja limpio: si no salió, se borra el borrador para no acumularlos.
        await r.inboxes.drafts.remove({ inboxId, draftId: borrador.data.id }).catch(() => {});
      }
    } else {
      const threadId = id(d.hilo, 'hilo');
      const emailId = id(d.correo, 'correo');
      if (modo === 'reenviar') {
        if (!para.length) throw new ErrorUsuario('Agrega al menos un destinatario en Para.');
        resultado = await r.inboxes.threads.emails.forward(
          { inboxId, threadId, emailId, to: para, text, html, ...(asunto ? { subject: asunto } : {}), ...extra },
          { idempotencyKey: clave },
        );
      } else {
        // En las respuestas el destinatario lo fija Resend (el remitente y, con
        // «responder a todos», los demás). Resend agrega In-Reply-To y References,
        // así la respuesta queda en el mismo hilo.
        resultado = await r.inboxes.threads.emails.reply(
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

    if (resultado.headers) await guardarCabeceraCuota(almacen, resultado.headers).catch(() => {});
    if (resultado.error) return errorResend(resultado.error);
    return json({ ok: true, id: resultado.data && resultado.data.id });
  }

  // Devuelve el enlace de descarga (temporal, de Resend). El panel lo abre en
  // una pestaña nueva: la descarga no pasa por aquí.
  async function adjunto(url) {
    const p = url.searchParams;
    const emailId = id(p.get('correo'), 'correo');
    const attId = id(p.get('id'), 'adjunto');
    const direccion = p.get('dir') === 'outbound' ? 'outbound' : 'inbound';
    const r = resend();
    // Inboxes no documenta la descarga de adjuntos. Se usan los endpoints
    // documentados de correos recibidos / enviados con el id del mensaje.
    const { data, error: err } =
      direccion === 'inbound'
        ? await r.emails.receiving.attachments.get({ emailId, id: attId })
        : await r.emails.attachments.get({ emailId, id: attId });
    if (err || !data || !data.download_url) {
      if (err) console.error('Adjunto no disponible', err.name, err.message);
      return error('No se pudo obtener el adjunto desde Resend. Ábrelo desde el panel de Resend (Emails → Receiving).', 502);
    }
    let destino;
    try {
      destino = new URL(data.download_url);
    } catch {
      destino = null;
    }
    if (!destino || destino.protocol !== 'https:') return error('Enlace de descarga inválido.', 502);
    return json({ url: destino.toString() });
  }

  async function uso() {
    return json(await usoDiario(config, resend(), almacen));
  }

  async function ajustes() {
    const [firma, avisos] = await Promise.all([leerFirma(), avisosActivos(almacen)]);
    return json({ firma, avisos });
  }

  async function guardarFirma(request) {
    const d = await leerJson(request, 5_000);
    let firma;
    try {
      firma = validarFirma(d);
    } catch (e) {
      throw new ErrorUsuario(e.message);
    }
    await almacen.guardar('firma', firma);
    return json({ ok: true, firma });
  }

  async function guardarAvisos(request) {
    const d = await leerJson(request, 1_000);
    if (typeof d.activos !== 'boolean') throw new ErrorUsuario('Valor inválido para los avisos.');
    await almacen.guardar('avisos', { activos: d.activos });
    return json({ ok: true, avisos: d.activos });
  }

  const RUTAS = {
    'GET /bandejas': () => bandejas(),
    'GET /hilos': (req, url) => hilos(url),
    'GET /hilo': (req, url) => hilo(url),
    'POST /hilo/estado': (req) => cambiarEstado(req),
    'POST /enviar': (req) => enviar(req),
    'GET /adjunto': (req, url) => adjunto(url),
    'GET /uso': () => uso(),
    'GET /ajustes': () => ajustes(),
    'POST /firma': (req) => guardarFirma(req),
    'POST /avisos': (req) => guardarAvisos(req),
  };

  return async function manejarApi(request, ruta, url) {
    const manejador = RUTAS[`${request.method} ${ruta}`];
    if (!manejador) return error('Ruta no encontrada.', 404);
    try {
      return await manejador(request, url);
    } catch (e) {
      if (e instanceof ErrorUsuario || (e && e.estado)) return error(e.message, e.estado || 400);
      throw e;
    }
  };
}
