// Ajustes del correo (firma, avisos, último dato de cupo) en la tabla
// public.correo_ajustes. Ver supabase/setup-correo.sql.

const SIN_TABLA = new Set(['42P01', 'PGRST205']);

function falla(error) {
  const sinTabla = error && SIN_TABLA.has(error.code);
  console.error('correo_ajustes:', error && error.code, error && error.message);
  return Object.assign(
    new Error(
      sinTabla
        ? 'Falta crear la tabla de ajustes del correo: ejecuta supabase/setup-correo.sql en el SQL Editor de Supabase.'
        : 'No se pudieron leer o guardar los ajustes del correo. Inténtalo de nuevo.',
    ),
    { estado: sinTabla ? 503 : 502 },
  );
}

// `supa` es un cliente de supabase-js: con el token del administrador (aplica
// RLS) en la API del panel, o con la clave de servicio en el webhook.
export function almacenSupabase(supa) {
  return {
    async leer(clave) {
      const { data, error } = await supa.from('correo_ajustes').select('valor').eq('clave', clave).maybeSingle();
      if (error) throw falla(error);
      return data ? data.valor : null;
    },
    async guardar(clave, valor) {
      const { error } = await supa
        .from('correo_ajustes')
        .upsert({ clave, valor, actualizado: new Date().toISOString() }, { onConflict: 'clave' });
      if (error) throw falla(error);
    },
  };
}
