// Firma de correo configurable y armado del cuerpo (texto + HTML) de los mensajes.

import { escaparHtml } from './http.js';

export const EMPRESA = 'Motor Advertising';

export const FIRMA_POR_DEFECTO = {
  nombre: '',
  cargo: '',
  web: 'https://motoradvertising.co',
  whatsapp: 'https://wa.link/9k84s7',
};

const LIMITES = { nombre: 80, cargo: 80, web: 200, whatsapp: 200 };

function urlSegura(valor) {
  try {
    const u = new URL(valor);
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

// Valida y normaliza lo que llega del formulario de Ajustes.
export function validarFirma(datos) {
  const firma = {};
  for (const campo of Object.keys(LIMITES)) {
    const v = typeof datos[campo] === 'string' ? datos[campo].trim() : '';
    if (v.length > LIMITES[campo]) throw new Error(`El campo «${campo}» es demasiado largo.`);
    firma[campo] = v;
  }
  if (firma.web) {
    if (!/^https?:\/\//i.test(firma.web)) firma.web = 'https://' + firma.web;
    if (!urlSegura(firma.web)) throw new Error('La web debe ser una dirección https válida.');
  }
  if (firma.whatsapp) {
    const soloDigitos = firma.whatsapp.replace(/[\s()+-]/g, '');
    if (/^\d{8,15}$/.test(soloDigitos)) {
      firma.whatsapp = firma.whatsapp.trim(); // número: se enlaza con wa.me
    } else if (!urlSegura(firma.whatsapp)) {
      throw new Error('WhatsApp debe ser un número (con indicativo) o un enlace https.');
    }
  }
  return firma;
}

function enlaceWhatsapp(valor) {
  const digitos = valor.replace(/[\s()+-]/g, '');
  if (/^\d{8,15}$/.test(digitos)) return { url: `https://wa.me/${digitos}`, texto: valor };
  return { url: valor, texto: 'WhatsApp' };
}

function webVisible(url) {
  return url.replace(/^https?:\/\//i, '').replace(/\/$/, '');
}

export function firmaTexto(firma) {
  const lineas = ['--'];
  if (firma.nombre) lineas.push(firma.nombre);
  if (firma.cargo) lineas.push(firma.cargo);
  lineas.push(EMPRESA);
  if (firma.web) lineas.push(webVisible(firma.web));
  if (firma.whatsapp) {
    const w = enlaceWhatsapp(firma.whatsapp);
    lineas.push(`WhatsApp: ${w.texto === 'WhatsApp' ? w.url : w.texto}`);
  }
  return lineas.join('\n');
}

export function firmaHtml(firma) {
  const filas = [];
  if (firma.nombre) filas.push(`<strong style="font-size:14px;color:#0F394A">${escaparHtml(firma.nombre)}</strong>`);
  if (firma.cargo) filas.push(`<span style="color:#555555">${escaparHtml(firma.cargo)}</span>`);
  filas.push(`<strong style="letter-spacing:1px">${escaparHtml(EMPRESA.toUpperCase())}</strong>`);
  const enlaces = [];
  if (firma.web) {
    enlaces.push(
      `<a href="${escaparHtml(firma.web)}" style="color:#0F394A;text-decoration:none">${escaparHtml(webVisible(firma.web))}</a>`,
    );
  }
  if (firma.whatsapp) {
    const w = enlaceWhatsapp(firma.whatsapp);
    enlaces.push(`<a href="${escaparHtml(w.url)}" style="color:#0F394A;text-decoration:none">${escaparHtml(w.texto)}</a>`);
  }
  if (enlaces.length) filas.push(enlaces.join(' &nbsp;·&nbsp; '));
  return (
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" ' +
    'style="margin-top:18px;border-top:2px solid #0F394A;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.55;color:#222222">' +
    `<tr><td style="padding-top:10px">${filas.join('<br>')}</td></tr></table>`
  );
}

function textoAHtml(texto) {
  return escaparHtml(texto).replace(/\r\n|\r|\n/g, '<br>');
}

// Arma el cuerpo final a partir del texto que escribiste, la firma y (en las
// respuestas) la cita del mensaje original.
export function armarCuerpo({ mensaje, firma, cita }) {
  const partesTexto = [mensaje.trimEnd()];
  let html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#222222">${textoAHtml(mensaje.trimEnd())}</div>`;

  if (firma) {
    partesTexto.push('', firmaTexto(firma));
    html += firmaHtml(firma);
  }

  if (cita && cita.texto) {
    const encabezado = String(cita.encabezado || '').slice(0, 300);
    const original = String(cita.texto).slice(0, 20_000);
    partesTexto.push('', encabezado, original.split(/\r\n|\r|\n/).map((l) => `> ${l}`).join('\n'));
    html +=
      `<div style="margin-top:18px;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#555555">${textoAHtml(encabezado)}</div>` +
      '<blockquote style="margin:6px 0 0 0;padding:0 0 0 12px;border-left:3px solid #cccccc;color:#555555;' +
      `font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.5">${textoAHtml(original)}</blockquote>`;
  }

  return { text: partesTexto.join('\n'), html };
}
