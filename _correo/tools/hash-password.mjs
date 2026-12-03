#!/usr/bin/env node
// Genera el valor de ADMIN_PASSWORD_HASH para el panel de correo.
//
//   node tools/hash-password.mjs
//
// Pide la contraseña sin mostrarla en pantalla e imprime el hash.
// Copia el hash y guárdalo como secreto del Worker:
//   npx wrangler secret put ADMIN_PASSWORD_HASH
// La contraseña nunca se guarda ni sale de tu computador.

import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { stdin, stdout } from 'node:process';

// Cloudflare Workers (plan gratuito) tiene ~10 ms de CPU por petición y PBKDF2
// admite como máximo 100.000 iteraciones. 30.000 cabe holgado; la seguridad la
// completan el límite de intentos del panel y una contraseña larga.
const ITERACIONES = 30_000;
const MIN_LARGO = 14;

function preguntarOculto(pregunta) {
  return new Promise((resolve, reject) => {
    if (!stdin.isTTY) {
      reject(new Error('Ejecuta este comando en una terminal interactiva.'));
      return;
    }
    stdout.write(pregunta);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let valor = '';
    const alTeclear = (tecla) => {
      for (const c of tecla) {
        if (c === '\r' || c === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', alTeclear);
          stdout.write('\n');
          resolve(valor);
          return;
        }
        if (c === '\u0003') {
          stdout.write('\n');
          process.exit(130);
        }
        if (c === '\u007f' || c === '\b') {
          valor = valor.slice(0, -1);
        } else {
          valor += c;
        }
      }
    };
    stdin.on('data', alTeclear);
  });
}

const contrasena = await preguntarOculto(`Contraseña nueva del panel (mínimo ${MIN_LARGO} caracteres): `);
if (contrasena.length < MIN_LARGO) {
  console.error(`La contraseña debe tener al menos ${MIN_LARGO} caracteres. Una frase de 4 o 5 palabras funciona bien.`);
  process.exit(1);
}
if (contrasena.length > 200) {
  console.error('La contraseña es demasiado larga (máximo 200 caracteres).');
  process.exit(1);
}
const repetida = await preguntarOculto('Repítela: ');
if (repetida !== contrasena) {
  console.error('Las contraseñas no coinciden.');
  process.exit(1);
}

const sal = randomBytes(16);
const hash = pbkdf2Sync(contrasena, sal, ITERACIONES, 32, 'sha256');
console.log('\nADMIN_PASSWORD_HASH:\n');
console.log(`pbkdf2_sha256$${ITERACIONES}$${sal.toString('base64')}$${hash.toString('base64')}`);
console.log('\nGuárdalo con:  npx wrangler secret put ADMIN_PASSWORD_HASH   (y pega el valor cuando lo pida)');
