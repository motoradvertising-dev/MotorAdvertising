// Webhook de Resend (POST /webhooks/resend).
// Verifica la firma con RESEND_WEBHOOK_SECRET y rechaza lo que no venga firmado.
// Con el evento inbox.email.received envía un aviso corto a Gmail (remitente,
// asunto y enlace al hilo, sin el contenido del correo).

import { demasiadoGrande, error, escaparHtml, json } from './http.js';
import { clienteResend, usoDiario } from './resend.js';

const MAX_CUERPO = 512_000;
const RETENCION_S = 14 * 24 * 3600;

function direccionDe(texto) {
  const m = String(texto || '').match(/<([^>]+)>/);
  return (m ? m[1] : String(texto || '')).trim().toLowerCase();
}

function recortar(texto, max) {
  const t = String(texto || '').replace(/[\r\n\t]+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
}

async function enviarAviso(evento, env, origen, svixId) {
  if (env.NOTIFY_ENABLED !== 'true') return 'desactivado';
  if (!env.NOTIFY_TO || !env.NOTIFY_FROM) return 'sin-configurar';

  const datos = evento.data || {};
  const resend = clienteResend(env);

  let correo = datos.email;
  if (!correo && datos.inbox_id && datos.thread_id && datos.email_id) {
    const r = await resend.inboxes.threads.emails.get({
      inboxId: datos.inbox_id,
      threadId: datos.thread_id,
      emailId: datos.email_id,
    });
    if (r.data) correo = r.data;
  }
  const remitente = recortar(correo && correo.from, 200) || '(remitente desconocido)';
  const asunto = recortar((correo && correo.subject) || (datos.thread && datos.thread.subject), 150) || '(sin asunto)';

  // Evita bucles: nunca avisar de un correo enviado por la propia dirección de avisos.
  if (direccionDe(remitente) === direccionDe(env.NOTIFY_FROM)) return 'bucle-evitado';

  // Deja margen en el cupo diario para poder responder.
  const reserva = Number.parseInt(env.NOTIFY_RESERVE || '10', 10) || 0;
  const uso = await usoDiario(env, resend);
  if (uso.usados != null && uso.limite != null && uso.usados >= uso.limite - reserva) {
    console.warn('Aviso omitido para cuidar el cupo diario', uso.usados, uso.limite);
    return 'omitido-por-cupo';
  }

  const enlace = `${origen}/admin/correo/#/b/${encodeURIComponent(datos.inbox_id || '')}/h/${encodeURIComponent(datos.thread_id || '')}`;
  const { error: err } = await resend.emails.send(
    {
      from: env.NOTIFY_FROM,
      to: [env.NOTIFY_TO],
      subject: recortar(`Correo nuevo: ${asunto}`, 160),
      text: `Llegó un correo nuevo a la bandeja de Motor Advertising.\n\nDe: ${remitente}\nAsunto: ${asunto}\n\nÁbrelo en el panel: ${enlace}\n`,
      html:
        '<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#222222">' +
        '<p style="margin:0 0 12px">Llegó un correo nuevo a la bandeja de Motor Advertising.</p>' +
        `<p style="margin:0 0 4px"><strong>De:</strong> ${escaparHtml(remitente)}</p>` +
        `<p style="margin:0 0 16px"><strong>Asunto:</strong> ${escaparHtml(asunto)}</p>` +
        `<p style="margin:0"><a href="${escaparHtml(enlace)}" style="display:inline-block;padding:10px 18px;background:#0F394A;color:#ffffff;text-decoration:none;border-radius:4px">Abrir en el panel</a></p>` +
        '</div>',
    },
    { idempotencyKey: `aviso-${svixId}`.slice(0, 256) },
  );
  if (err) {
    const e = new Error(`No se pudo enviar el aviso: ${err.name} ${err.message}`);
    e.reintentar = err.name !== 'daily_quota_exceeded' && err.name !== 'monthly_quota_exceeded';
    throw e;
  }
  return 'enviado';
}

export async function manejarWebhook(request, env, url) {
  if (request.method !== 'POST') return error('Método no permitido.', 405, { Allow: 'POST' });
  if (!env.RESEND_WEBHOOK_SECRET) return error('Webhook sin configurar.', 503);

  const svixId = request.headers.get('svix-id');
  const svixTimestamp = request.headers.get('svix-timestamp');
  const svixSignature = request.headers.get('svix-signature');
  if (!svixId || !svixTimestamp || !svixSignature) return error('Falta la firma.', 401);

  if (demasiadoGrande(request, MAX_CUERPO)) return error('Cuerpo demasiado grande.', 413);
  const cuerpo = await request.text();
  if (cuerpo.length > MAX_CUERPO) return error('Cuerpo demasiado grande.', 413);

  let evento;
  try {
    // Verificación oficial del SDK (Standard Webhooks / Svix): firma HMAC del
    // cuerpo exacto + marca de tiempo con tolerancia de 5 minutos.
    evento = clienteResend(env).webhooks.verify({
      payload: cuerpo,
      headers: { id: svixId, timestamp: svixTimestamp, signature: svixSignature },
      webhookSecret: env.RESEND_WEBHOOK_SECRET,
    });
  } catch {
    return error('Firma inválida.', 401);
  }

  const ya = await env.DB.prepare('SELECT 1 FROM webhooks_procesados WHERE id = ?').bind(svixId).first();
  if (ya) return json({ ok: true, repetido: true });

  let resultado = 'ignorado';
  if (evento && evento.type === 'inbox.email.received') {
    try {
      resultado = await enviarAviso(evento, env, env.PANEL_URL || url.origin, svixId);
    } catch (e) {
      console.error(e.message);
      // 500 => Resend reintenta; la clave de idempotencia evita avisos duplicados.
      if (e.reintentar) return error('No se pudo enviar el aviso.', 500);
      resultado = 'fallido';
    }
  }

  const t = Math.floor(Date.now() / 1000);
  await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO webhooks_procesados (id, ts) VALUES (?, ?)').bind(svixId, t),
    env.DB.prepare('DELETE FROM webhooks_procesados WHERE ts < ?').bind(t - RETENCION_S),
  ]);
  return json({ ok: true, resultado });
}
