-- Base de datos D1 del panel de correo (motor-correo).
-- Aplicar con: npx wrangler d1 execute motor-correo --remote --file schema.sql
-- Es idempotente: se puede ejecutar varias veces.

-- Sesiones del administrador. Se guarda el SHA-256 del token, nunca el token.
CREATE TABLE IF NOT EXISTS sesiones (
  id      TEXT PRIMARY KEY,
  csrf    TEXT NOT NULL,
  creada  INTEGER NOT NULL,
  expira  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sesiones_expira ON sesiones (expira);

-- Intentos fallidos de inicio de sesión (para el límite de intentos).
CREATE TABLE IF NOT EXISTS intentos_login (
  ip  TEXT NOT NULL,
  ts  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_intentos_ip_ts ON intentos_login (ip, ts);
CREATE INDEX IF NOT EXISTS idx_intentos_ts ON intentos_login (ts);

-- Ajustes del panel (firma, último dato de cuota visto).
CREATE TABLE IF NOT EXISTS ajustes (
  clave       TEXT PRIMARY KEY,
  valor       TEXT NOT NULL,
  actualizado INTEGER NOT NULL
);

-- Webhooks ya procesados (Resend reintenta con el mismo svix-id).
CREATE TABLE IF NOT EXISTS webhooks_procesados (
  id  TEXT PRIMARY KEY,
  ts  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_webhooks_ts ON webhooks_procesados (ts);
