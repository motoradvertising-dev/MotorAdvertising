#!/usr/bin/env node
/* ============================================================================
   Copia el prompt legible (PROMPT.md) de una Edge Function a un módulo
   TypeScript (prompt.ts) para que el código y el documento no se desincronicen.

   Uso:  node tools/sync-prompt.js generate-proposal
   Luego: npx supabase functions deploy generate-proposal --project-ref seeaexvmdvmlbbezuosm --use-api
   ============================================================================ */
'use strict';
const fs = require('fs');
const path = require('path');

const fn = process.argv[2];
if (!fn) { console.error('Uso: node tools/sync-prompt.js <nombre-de-la-funcion>'); process.exit(1); }
const dir = path.resolve(__dirname, '..', 'supabase', 'functions', fn);
const md = fs.readFileSync(path.join(dir, 'PROMPT.md'), 'utf8').replace(/\r\n/g, '\n').trim();
let out = '// GENERADO por tools/sync-prompt.js a partir de PROMPT.md y ejemplo*.json — no editar a mano.\n' +
          'export const SYSTEM_PROMPT: string = ' + JSON.stringify(md) + ';\n';
// ejemplo*.json (opcionales, en orden alfabético): propuestas completas de la casa
// que se adjuntan al prompt como ejemplos de forma y profundidad. La clave
// "_ejemplo" de cada archivo describe para qué sirve y no se envía como parte
// del JSON. Se compactan para gastar menos tokens. EJEMPLOS se exporta SIEMPRE
// (lista vacía si no hay archivos) para que el import de index.ts no rompa.
const archivos = fs.readdirSync(dir).filter((f) => /^ejemplo[\w-]*\.json$/.test(f)).sort();
const ejemplos = archivos.map((f) => {
    const obj = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const descripcion = typeof obj._ejemplo === 'string' && obj._ejemplo.trim() ? obj._ejemplo.trim() : f;
    delete obj._ejemplo;
    return { descripcion: descripcion, json: JSON.stringify(obj) };
});
if (!ejemplos.length) console.warn('Aviso: no hay ejemplo*.json en ' + dir + '; el prompt sale sin ejemplos completos.');
out += 'export const EJEMPLOS: { descripcion: string; json: string }[] = ' + JSON.stringify(ejemplos) + ';\n';
fs.writeFileSync(path.join(dir, 'prompt.ts'), out);
console.log('prompt.ts actualizado:', md.length, 'caracteres de instrucciones +', ejemplos.length, 'ejemplo(s):',
    archivos.join(', ') || '—', '(' + ejemplos.reduce((n, e) => n + e.json.length, 0) + ' caracteres)');
