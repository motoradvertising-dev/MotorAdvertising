// Utilidades HTTP del panel de correo (respuestas JSON, lectura segura del cuerpo).

export function json(datos, estado = 200, extra = {}) {
  return new Response(JSON.stringify(datos), {
    status: estado,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extra,
    },
  });
}

export function error(mensaje, estado = 400, extra = {}) {
  return json({ error: mensaje }, estado, extra);
}

export function demasiadoGrande(request, maxBytes) {
  const largo = Number.parseInt(request.headers.get('Content-Length') || '0', 10);
  return Number.isFinite(largo) && largo > maxBytes;
}

// Lee el cuerpo JSON de una petición con un tamaño máximo.
export async function leerJson(request, maxBytes = 200_000) {
  const grande = () => Object.assign(new Error('La solicitud es demasiado grande.'), { estado: 413 });
  if (demasiadoGrande(request, maxBytes)) throw grande();
  const texto = await request.text();
  if (texto.length > maxBytes) throw grande();
  try {
    const datos = JSON.parse(texto || '{}');
    if (!datos || typeof datos !== 'object' || Array.isArray(datos)) throw new Error();
    return datos;
  } catch {
    throw Object.assign(new Error('Solicitud con formato inválido.'), { estado: 400 });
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
