// Cliente del SDK oficial de Resend, errores en español y contador de uso diario.

import { error } from './http.js';

// `Resend` es la clase del SDK: la función la importa (npm:resend) y la pasa
// aquí, así este archivo también se puede probar con Node.
export function clienteResend(config, Resend) {
  if (!config.resendKey) {
    const e = new Error('Falta la clave de API de Resend (RESEND_API_KEY en los secretos de Supabase).');
    e.estado = 503;
    throw e;
  }
  // RESEND_BASE_URL solo se usa en pruebas locales para apuntar a un simulador.
  const opciones = config.resendBaseUrl ? { baseUrl: config.resendBaseUrl } : {};
  return new Resend(config.resendKey, opciones);
}

// Convierte un error del SDK en una respuesta clara en español.
export function errorResend(err) {
  const nombre = err && err.name;
  switch (nombre) {
    case 'daily_quota_exceeded':
      return error(
        'Se alcanzó el límite diario de 100 correos del plan gratuito de Resend. Se reinicia a las 7:00 p. m. (hora de Colombia).',
        429,
      );
    case 'monthly_quota_exceeded':
      return error('Se alcanzó el límite mensual de correos del plan de Resend.', 429);
    case 'rate_limit_exceeded':
      return error('Demasiadas solicitudes seguidas a Resend. Espera unos segundos e inténtalo de nuevo.', 429);
    case 'not_found':
      return error('No se encontró en Resend (puede que se haya borrado).', 404);
    case 'validation_error':
    case 'invalid_parameter':
    case 'missing_required_field':
    case 'invalid_from_address':
    case 'invalid_attachment':
      return error(`Resend rechazó la solicitud: ${err.message}`, 422);
    case 'invalid_idempotent_request':
    case 'concurrent_idempotent_requests':
      return error('Este envío ya se estaba procesando. Revisa Enviados antes de reintentar.', 409);
    case 'missing_api_key':
    case 'invalid_api_key':
    case 'restricted_api_key':
      return error('La clave de API de Resend no es válida o no tiene acceso completo.', 502);
    default:
      console.error('Error de Resend', nombre, err && err.statusCode, err && err.message);
      return error('Resend no respondió correctamente. Inténtalo de nuevo.', 502);
  }
}

const hoyUtc = () => new Date().toISOString().slice(0, 10);

function proximaMedianocheUtc() {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)).toISOString();
}

// Respaldo: Resend informa en la cabecera x-resend-daily-quota cuántos correos
// se han enviado hoy (solo en el plan gratuito y solo envíos). Se guarda la
// última lectura por si el endpoint de uso no responde.
export async function guardarCabeceraCuota(almacen, cabeceras) {
  const valor = cabeceras && cabeceras['x-resend-daily-quota'];
  const usados = Number.parseInt(valor, 10);
  if (!almacen || !Number.isFinite(usados)) return;
  await almacen.guardar('cuota_cabecera', { dia: hoyUtc(), usados });
}

// Uso del día frente al límite. Fuente principal: resend.usage.get() (GET /usage).
export async function usoDiario(config, resend, almacen) {
  const limitePorDefecto = config.limiteDiario;
  let detalle = null;
  try {
    const { data, error: err } = await resend.usage.get();
    const dia = data && data.emails && data.emails.daily;
    if (dia && Number.isFinite(dia.used)) {
      return {
        fuente: 'api',
        usados: dia.used,
        limite: dia.limit ?? null,
        enviados: dia.sent,
        recibidos: dia.received,
        reinicia: dia.resets_at || proximaMedianocheUtc(),
      };
    }
    detalle = err ? err.message : 'Respuesta sin datos diarios.';
  } catch (e) {
    detalle = e.message;
  }
  console.warn('No se pudo leer el uso de Resend:', detalle);

  let v = null;
  try {
    v = almacen ? await almacen.leer('cuota_cabecera') : null;
  } catch {
    v = null;
  }
  if (v && v.dia === hoyUtc() && Number.isFinite(v.usados)) {
    return {
      fuente: 'cabecera',
      usados: v.usados,
      limite: limitePorDefecto,
      enviados: v.usados,
      recibidos: null,
      reinicia: proximaMedianocheUtc(),
    };
  }
  return { fuente: 'ninguna', usados: null, limite: limitePorDefecto, reinicia: proximaMedianocheUtc() };
}
