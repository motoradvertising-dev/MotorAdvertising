-- ============================================================================
-- Panel de correo (comercial@motoradvertising.co) — Motor Advertising
-- ----------------------------------------------------------------------------
-- EJECUTAR UNA VEZ en: Supabase Dashboard → SQL Editor → New query → Run
-- (Requiere haber ejecutado antes setup-profiles.sql. Es idempotente.)
--
-- Guarda los ajustes del panel /admin/correo/:
--   firma           nombre, cargo, web y WhatsApp que van al final de los correos
--   avisos          { "activos": true|false } — aviso a Gmail cuando llega un correo
--   cuota_cabecera  último dato de cupo diario que informó Resend (respaldo)
--
-- Los correos NO se guardan aquí: viven en Resend (Inboxes).
--
-- Acceso:
--   - Solo el superadmin lee y cambia los ajustes (RLS). La función `correo`
--     los usa con el token del administrador.
--   - La función `correo-webhook` solo los lee, con la clave de servicio.
--   - Nadie sin sesión puede leerlos.
-- ============================================================================

create table if not exists public.correo_ajustes (
  clave       text primary key
              check (clave in ('firma', 'avisos', 'cuota_cabecera')),
  valor       jsonb not null,
  actualizado timestamptz not null default now()
);

alter table public.correo_ajustes enable row level security;

revoke all on public.correo_ajustes from anon;
revoke all on public.correo_ajustes from authenticated;
grant select, insert, update on public.correo_ajustes to authenticated;

drop policy if exists "correo ajustes: solo superadmin" on public.correo_ajustes;
create policy "correo ajustes: solo superadmin" on public.correo_ajustes
  for all to authenticated
  using (public.is_superadmin())
  with check (public.is_superadmin());
