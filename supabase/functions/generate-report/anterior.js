// Reporte del período anterior: la IA lo recibe como contexto para que el reporte
// nuevo, y sobre todo su conclusión, retome lo que pasó y lo que se propuso el mes
// pasado. Sin esto cada mes se escribía como si fuera el primero.
//
// JavaScript puro (sin Deno ni Supabase) para poder probarlo con Node.

const MESES = {
  enero: 1, ene: 1, febrero: 2, feb: 2, marzo: 3, mar: 3, abril: 4, abr: 4,
  mayo: 5, may: 5, junio: 6, jun: 6, julio: 7, jul: 7, agosto: 8, ago: 8,
  septiembre: 9, setiembre: 9, sept: 9, sep: 9, set: 9, octubre: 10, oct: 10,
  noviembre: 11, nov: 11, diciembre: 12, dic: 12,
};

// Hasta cuántos meses atrás se busca si el mes anterior no tiene reporte.
export const MESES_ATRAS_MAX = 3;

// "Septiembre  2026", "septiembre de 2026", "Sep 2026", "09/2026", "2026-09"
// → número de mes absoluto (año * 12 + mes - 1); null si no se reconoce.
// En un rango ("15 de agosto al 15 de septiembre 2026") cuenta el primer mes.
export function periodoClave(texto) {
  const t = String(texto ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  let m = t.match(/\b(20\d{2})[-/.](0?[1-9]|1[0-2])\b/);
  if (m) return Number(m[1]) * 12 + Number(m[2]) - 1;
  m = t.match(/\b(0?[1-9]|1[0-2])[-/.](20\d{2})\b/);
  if (m) return Number(m[2]) * 12 + Number(m[1]) - 1;
  const anio = t.match(/\b(20\d{2})\b/);
  if (!anio) return null;
  for (const palabra of t.match(/[a-z]+/g) ?? []) {
    if (MESES[palabra]) return Number(anio[1]) * 12 + MESES[palabra] - 1;
  }
  return null;
}

// Ids de los reportes (solo id y periodo) que caen en la ventana de meses
// anteriores: así se baja el contenido completo solo de esos pocos.
export function candidatosAnterior(filas, periodoActual) {
  const actual = periodoClave(periodoActual);
  if (actual == null) return [];
  return (filas ?? []).filter((f) => {
    const clave = periodoClave(f?.periodo);
    return clave != null && clave < actual && actual - clave <= MESES_ATRAS_MAX;
  }).map((f) => f.id).slice(0, 50);
}

// Entre los reportes guardados del cliente, el del período anterior más cercano
// (máximo MESES_ATRAS_MAX meses antes). Si hay varios del mismo período gana el
// publicado (es el que vio el cliente) y, entre iguales, el más reciente.
export function elegirAnterior(filas, periodoActual) {
  const actual = periodoClave(periodoActual);
  if (actual == null) return null;
  let mejor = null;
  for (const fila of filas ?? []) {
    const clave = periodoClave(fila?.periodo);
    if (clave == null || clave >= actual || actual - clave > MESES_ATRAS_MAX) continue;
    const rep = fila.report;
    if (!rep || typeof rep !== 'object' || Array.isArray(rep) || typeof rep.titulo !== 'string') continue;
    const publicado = fila.status === 'publicado' ? 1 : 0;
    const fecha = String(fila.created_at ?? '');
    if (!mejor || clave > mejor.clave ||
        (clave === mejor.clave && (publicado > mejor.publicado ||
          (publicado === mejor.publicado && fecha > mejor.fecha)))) {
      mejor = { clave, publicado, fecha, fila };
    }
  }
  return mejor ? { ...mejor.fila, meses_atras: actual - mejor.clave } : null;
}

const corto = (v, max) => {
  if (v == null) return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
};
const lista = (v, mapa, max) => {
  if (Array.isArray(v)) return v.slice(0, max).map(mapa);
  return typeof v === 'string' ? corto(v, 1500) : []; // reportes antiguos: texto plano
};

// Lo que la IA necesita del reporte anterior: cifras, lo que se dijo y lo que se
// propuso. Sin gráficas ni tablas, para gastar pocos tokens.
export function resumenAnterior(fila) {
  const r = fila.report;
  const p = r.proyeccion_presupuesto && typeof r.proyeccion_presupuesto === 'object' ? r.proyeccion_presupuesto : null;
  const notasEquipo = String(fila.metricas_raw ?? '')
    .replace(/^\[\d+ captura\(s\) de pantalla adjunta\(s\)\]\n?/, '').trim();
  return {
    periodo: corto(fila.periodo, 80),
    estado: fila.status === 'publicado' ? 'publicado (lo vio el cliente)' : 'borrador',
    moneda: corto(r.moneda, 20),
    kpis: lista(r.kpis, (k) => ({ label: corto(k?.label, 60), valor: corto(k?.valor, 40), delta: corto(k?.delta, 20) }), 8),
    resumen_ejecutivo: corto(r.resumen_ejecutivo, 1500),
    hallazgos: lista(r.hallazgos, (h) => ({ tipo: corto(h?.tipo, 20), titulo: corto(h?.titulo, 120), descripcion: corto(h?.descripcion, 300) }), 6),
    recomendaciones: lista(r.recomendaciones, (x) => ({ prioridad: corto(x?.prioridad, 10), accion: corto(x?.accion, 250), impacto_esperado: corto(x?.impacto_esperado, 250) }), 6),
    proyeccion: p ? {
      metrica: corto(p.metrica, 60),
      presupuesto_base: p.presupuesto_base ?? null,
      resultado_base: p.resultado_base ?? null,
      costo_por_resultado_base: p.costo_por_resultado_base ?? null,
      variacion_recomendada_pct: p.variacion_recomendada_pct ?? null,
    } : null,
    conclusion: corto(r.conclusion, 1000),
    notas_del_equipo: notasEquipo ? corto(notasEquipo, 2000) : null,
  };
}

// Bloque de texto que se agrega al mensaje para la IA.
export function textoAnterior(fila, periodoActual) {
  if (!fila) {
    return '\n\n---\nREPORTE DEL PERÍODO ANTERIOR: no hay un reporte anterior de este cliente en los ' +
      MESES_ATRAS_MAX + ' meses previos a ' + corto(periodoActual, 80) +
      '. No menciones ni compares con meses anteriores salvo que las métricas de arriba traigan esa comparación.';
  }
  const aviso = fila.meses_atras > 1
    ? ` No hay reporte del mes inmediatamente anterior: este es el más reciente, de ${fila.meses_atras} meses antes; nómbralo por su período.`
    : '';
  return '\n\n---\nREPORTE DEL PERÍODO ANTERIOR (' + corto(fila.periodo, 80) + '), ya entregado a este cliente.' + aviso +
    ' Es contexto para dar continuidad (sección 1 del prompt): sus cifras son de ese período, no de este.\n' +
    JSON.stringify(resumenAnterior(fila));
}
