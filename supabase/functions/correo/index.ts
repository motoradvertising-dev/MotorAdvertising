/**
 * correo — Supabase Edge Function (Deno)
 * ----------------------------------------------------------------------------
 * API del panel de correo de comercial@motoradvertising.co (Resend Inboxes).
 * El panel es https://motoradvertising.co/admin/correo/ y llama aquí con el
 * token de la sesión de Google del sitio:
 *
 *   GET  /correo/bandejas | /hilos | /hilo | /adjunto | /uso | /ajustes
 *   POST /correo/hilo/estado | /enviar | /firma | /avisos
 *
 * Seguridad:
 *   - El gateway exige JWT válido (verify_jwt = true) y la función vuelve a
 *     comprobar la sesión, el correo (CORREO_ADMINS) y el rol superadmin.
 *   - RESEND_API_KEY vive SOLO en Supabase Secrets.
 *   - Sin cookies: el token viaja en Authorization, así que no hace falta CSRF.
 *   - Máximo 10 destinatarios por correo; no hay envíos masivos ni listas.
 *
 * Código: supabase/functions/_shared/correo/ (README.md en esta carpeta).
 * Deploy: npx supabase functions deploy correo --project-ref seeaexvmdvmlbbezuosm --use-api
 */

import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { Resend } from "npm:resend@6.41.0";
import { crearServidorCorreo } from "../_shared/correo/servidor.js";

Deno.serve(crearServidorCorreo({
  obtenerEnv: (nombre: string) => Deno.env.get(nombre),
  Resend,
  createClient,
}));
