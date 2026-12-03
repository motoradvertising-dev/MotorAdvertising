// Configuración del correo leída de los secretos de Supabase (variables de entorno).
// Todo tiene un valor por defecto salvo las claves; ver supabase/functions/correo/README.md.

// Páginas que pueden llamar a la API del panel desde el navegador.
export const ORIGENES = new Set(['https://motoradvertising.co', 'https://www.motoradvertising.co']);

function entero(valor, porDefecto) {
  const n = Number.parseInt(valor, 10);
  return Number.isFinite(n) && n >= 0 ? n : porDefecto;
}

// `obtener(nombre)` devuelve el valor de una variable (Deno.env.get en Supabase).
export function leerConfig(obtener) {
  const v = (nombre, porDefecto) => {
    const valor = obtener(nombre);
    return valor == null || String(valor).trim() === '' ? porDefecto : String(valor).trim();
  };
  return {
    resendKey: v('RESEND_API_KEY', ''),
    resendBaseUrl: v('RESEND_BASE_URL', ''),
    webhookSecret: v('RESEND_WEBHOOK_SECRET', ''),
    supabaseUrl: v('SUPABASE_URL', ''),
    supabaseAnonKey: v('SUPABASE_ANON_KEY', ''),
    supabaseServiceKey: v('SUPABASE_SERVICE_ROLE_KEY', ''),
    // Solo entra quien tenga sesión en el sitio, sea superadmin y tenga uno de estos correos.
    admins: v('CORREO_ADMINS', 'motoradvertisingservice@gmail.com')
      .split(',')
      .map((c) => c.trim().toLowerCase())
      .filter(Boolean),
    avisoPara: v('CORREO_AVISO_PARA', 'motoradvertisingservice@gmail.com'),
    avisoDe: v('CORREO_AVISO_DE', 'Avisos Motor Advertising <avisos@motoradvertising.co>'),
    // Si quedan menos de estos correos en el cupo del día, no se manda el aviso.
    avisoReserva: entero(v('CORREO_AVISO_RESERVA', '10'), 10),
    // Límite diario del plan gratuito (solo se usa si Resend no lo informa).
    limiteDiario: entero(v('CORREO_LIMITE_DIARIO', '100'), 100) || 100,
    // El enlace del aviso abre el hilo en este sitio.
    panelUrl: v('CORREO_PANEL_URL', 'https://motoradvertising.co').replace(/\/+$/, ''),
  };
}
