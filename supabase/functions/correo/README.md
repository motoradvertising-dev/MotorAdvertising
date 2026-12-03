# Panel de correo de Motor Advertising

Panel privado para leer y responder el correo de **comercial@motoradvertising.co** desde el celular o el computador, con **Resend Inboxes**.

- **Cómo se entra:** con tu sesión de Google en motoradvertising.co, sin otra contraseña. Icono de perfil → **Correo**, debajo de «Ver planes». Solo lo ve el superadmin. También sirve abrir directamente `https://motoradvertising.co/admin/correo/`.
- **Dónde vive:** todo en lo que ya usa el sitio, sin servicios nuevos.
  - La página del panel está en GitHub Pages: `admin/correo/` del repositorio.
  - El servidor son dos Edge Functions de Supabase:
    - `correo`: la API del panel.
    - `correo-webhook`: el aviso de correo nuevo.
  - Los ajustes se guardan en la tabla `correo_ajustes` de Supabase.
- **Costo:** $0. Usa el plan actual de Supabase y el plan gratuito de Resend.

```
Navegador ──(token de la sesión de Google del sitio)──► función correo ──(clave de API)──► Resend
                                                              │
                                                              └─► tabla correo_ajustes (firma, avisos)
Resend ──(webhook firmado)──► función correo-webhook ──► aviso corto a Gmail
```

La clave de API de Resend **solo** existe en los secretos de Supabase (`RESEND_API_KEY`). No está en el repositorio ni en el JavaScript del navegador.

Código:

| Qué | Dónde |
|---|---|
| Página del panel | `admin/correo/` (`index.html`, `app.js`, `app.css`; DOMPurify y supabase-js copiados ahí) |
| Funciones | `supabase/functions/correo/index.ts`, `supabase/functions/correo-webhook/index.ts` |
| Lógica compartida | `supabase/functions/_shared/correo/` |
| Tabla de ajustes | `supabase/setup-correo.sql` |
| Lista de pruebas en producción | [PRUEBAS.md](PRUEBAS.md) |

---

## 1. Puesta en marcha (una vez)

### 1.1 Resend: recepción y bandeja

Esto ya quedó hecho el 3 de diciembre de 2026: recepción activa en `motoradvertising.co` (MX `receive-sae1.forge.rmta.net`, prioridad 10, en Hostinger) y la bandeja `comercial@motoradvertising.co` creada en Resend → **Inboxes**.

El plan gratuito permite **3 bandejas**. Las que crees después aparecen solas en el selector del panel.

### 1.2 Tabla de ajustes

Supabase → **SQL Editor** → **New query** → pega el contenido de `supabase/setup-correo.sql` → **Run**. Se puede ejecutar varias veces sin dañar nada.

### 1.3 Secretos de Supabase

Supabase → **Edge Functions** → **Secrets**:

| Secreto | Qué es |
|---|---|
| `RESEND_API_KEY` | Ya existe: es la clave que usa el formulario del sitio. En Resend → API Keys su permiso debe decir **Full access**. Si dice *Sending access*, el panel muestra «La clave de API de Resend no es válida o no tiene acceso completo». |
| `RESEND_WEBHOOK_SECRET` | El *Signing secret* del webhook de Resend (empieza por `whsec_`). Ver el paso 1.5. |

Los secretos se escriben **solo** ahí. Nunca en un chat, un correo ni un archivo del repositorio.

`SUPABASE_URL`, `SUPABASE_ANON_KEY` y `SUPABASE_SERVICE_ROLE_KEY` los pone Supabase solo; no hay que crearlos.

**Opcionales** (si no existen, se usa el valor por defecto):

| Variable | Por defecto | Qué hace |
|---|---|---|
| `CORREO_ADMINS` | `motoradvertisingservice@gmail.com` | Correos que pueden entrar, separados por coma. Además deben ser superadmin en el sitio. |
| `CORREO_AVISO_PARA` | `motoradvertisingservice@gmail.com` | A dónde llega el aviso de correo nuevo. |
| `CORREO_AVISO_DE` | `Avisos Motor Advertising <avisos@motoradvertising.co>` | Remitente del aviso. |
| `CORREO_AVISO_RESERVA` | `10` | Si quedan menos de estos correos en el cupo del día, no se avisa, para que siempre puedas responder. |
| `CORREO_LIMITE_DIARIO` | `100` | Límite diario, solo si Resend no lo informa. |
| `CORREO_PANEL_URL` | `https://motoradvertising.co` | Dirección base del enlace del aviso. |

### 1.4 Publicar las funciones

En PowerShell, en la raíz del repositorio. Primero comprueba que la CLI ve el proyecto `seeaexvmdvmlbbezuosm`:

```powershell
npx supabase projects list
npx supabase functions deploy correo --project-ref seeaexvmdvmlbbezuosm --use-api
npx supabase functions deploy correo-webhook --project-ref seeaexvmdvmlbbezuosm --use-api
```

`supabase/config.toml` ya fija `verify_jwt = true` para `correo` y `verify_jwt = false` para `correo-webhook` (a ese lo llama Resend, que no tiene sesión; lo protege la firma).

Publica las funciones **antes** de subir el sitio. Si no, el menú lleva a un panel que todavía no tiene servidor.

### 1.5 Webhook (aviso a Gmail cuando llega un correo)

1. Resend → **Webhooks** → abre el webhook del correo, o crea uno con **Add webhook**.
2. URL: `https://seeaexvmdvmlbbezuosm.supabase.co/functions/v1/correo-webhook`
3. Evento: **`inbox.email.received`**. Solo ese; los demás se ignoran.
4. Copia el **Signing secret** (`whsec_…`) a `RESEND_WEBHOOK_SECRET` en los secretos de Supabase (paso 1.3). Si solo cambiaste la URL de un webhook que ya existía, el secreto es el mismo.

El aviso incluye remitente, asunto y un enlace al hilo en el panel. **No** copia el contenido del correo. Se apaga y se enciende desde el panel: **Firma y ajustes → Avisos a Gmail**.

---

## 2. Uso del panel

- **Bandejas:** el selector muestra todas las bandejas de la cuenta de Resend.
- **Carpetas:** Entrada, Enviados, Archivo, Spam y Papelera. Los no leídos se ven en negrita y con un punto azul.
- **Búsqueda:** busca en la carpeta abierta. Los correos de hace menos de un minuto pueden tardar en aparecer.
- **Leer:** los mensajes del hilo van en orden. Abrir un hilo lo marca como leído.
- **Responder y Responder a todos:** Resend fija los destinatarios (el remitente y, con «a todos», los demás) y deja la respuesta en el mismo hilo. Para sumar a alguien, usa CC o CCO.
- **Reenviar:** Para, CC y CCO son libres. El original y sus adjuntos van incluidos.
- **Redactar:** Para, CC, CCO y asunto. El correo nuevo queda en Enviados.
- **Organizar:** Archivar, Spam, Papelera, No leído, y A Entrada / Restaurar / No es spam.
- **Adjuntos:** al tocarlos se abren en una pestaña nueva, desde un enlace temporal de Resend.
- **Firma y ajustes:**
  - **Firma:** nombre, cargo, web y WhatsApp. «Motor Advertising» va siempre. Cada correo trae la casilla «Incluir firma».
  - **Avisos a Gmail:** casilla para encenderlos o apagarlos.
- **Contador de uso:** la pastilla «Hoy X/100» arriba a la derecha. Tócala para ver enviados y recibidos por separado y la hora de reinicio. El cupo se reinicia a medianoche UTC, que son las **7:00 p. m. en Colombia**.
- **Cerrar sesión** cierra la sesión del sitio (es la misma). Si cierras sesión en otra pestaña del sitio, el panel deja de mostrar el correo.

Se aceptan **máximo 10 destinatarios por correo**. Este panel no hace envíos masivos ni tiene listas de contactos: la política de Resend prohíbe correos no solicitados y contacto en frío. Úsalo para responder a quien te escribe y para conversaciones que ya existen.

---

## 3. Seguridad

- **Quién entra.** El panel manda el token de tu sesión del sitio en la cabecera `Authorization` a la función `correo`. Cada llamada pasa dos filtros:
  - La puerta de Supabase rechaza lo que no traiga un token válido (`verify_jwt = true`).
  - La función comprueba tres cosas, en cada llamada:
    1. que Supabase Auth acepte el token como vigente;
    2. que el correo de la cuenta esté en `CORREO_ADMINS`;
    3. que `is_superadmin()` responda `true` con ese token.

  Una cuenta de cliente ve «Esta sección es solo para el administrador», sin ningún correo. Sin sesión, el panel pide iniciar sesión.
- **Tu cuenta de Google es la llave.** Quien entre a motoradvertisingservice@gmail.com entra también al correo. Mantén activa la verificación en 2 pasos de esa cuenta.
- **Sin CSRF posible.** No hay cookies. El token viaja en una cabecera que otra página no puede poner por ti. Además, la función solo responde a `https://motoradvertising.co` (y `www`): rechaza cualquier otro `Origin` y el CORS solo autoriza esas dos.
- **Ajustes.** La tabla `correo_ajustes` tiene RLS: solo el superadmin la lee y la cambia. El webhook solo la lee, con la clave de servicio, para saber si los avisos están encendidos.
- **Correos recibidos:**
  - El HTML pasa por DOMPurify (copiado en `admin/correo/`, sin CDN) y se muestra en un `iframe` con `sandbox`. Al iframe le falta `allow-scripts`, así que ningún script del correo se ejecuta.
  - El iframe tiene su propia política de seguridad (CSP), que bloquea las imágenes remotas (píxeles de rastreo) hasta que pulses **Cargar imágenes**.
  - Los enlaces abren en una pestaña nueva sin enviar el `Referer`.
- **La página del panel:**
  - Tiene CSP sin scripts en línea ni de terceros. supabase-js 2.120.0 y DOMPurify 3.5.1 están copiados en la carpeta.
  - Solo puede hablar con `seeaexvmdvmlbbezuosm.supabase.co`.
  - Lleva `noindex` y `no-referrer`.
  - GitHub Pages no deja poner cabeceras como `X-Frame-Options`. Por eso el panel se oculta y no pide nada si lo cargan dentro de un marco de otra página.
- **Adjuntos:** la función pide a Resend un enlace firmado y temporal y se lo da al panel. El archivo se descarga desde Resend.
- **Webhook:** verifica la firma de cada llamada con el SDK oficial (`resend.webhooks.verify`). Rechaza con 401 lo que no venga firmado, lo que tenga la firma alterada y lo que tenga más de 5 minutos. Si Resend reintenta un evento, la clave de idempotencia `aviso-<id del evento>` evita un aviso repetido.

**Cerrar todas las sesiones**, por ejemplo si perdiste el celular: en el sitio, entra y usa **Cerrar sesión**. Eso cierra la sesión en todos los dispositivos. Luego cambia la contraseña de la cuenta de Google si hace falta.

---

## 4. Lo que Resend no documenta (y cómo se resolvió)

Inboxes salió en octubre de 2026. Esta lista está verificada contra la documentación y el SDK oficial `resend` 6.41.0, la versión que importan las funciones.

| Tema | Situación | Qué hace el panel |
|---|---|---|
| Descargar adjuntos de un hilo | Inboxes solo da `{id, filename, size}`. No documenta cómo descargarlos. | Usa los endpoints documentados de adjuntos de correos recibidos (`emails.receiving.attachments.get`) y enviados (`emails.attachments.get`) con el id del mensaje. **Confírmalo con la primera prueba real.** Si falla, el panel lo dice y el archivo sigue disponible en el dashboard de Resend. |
| Contador de uso diario | El SDK trae `resend.usage.get()` (`GET /usage`), con usados, límite, enviados, recibidos y hora de reinicio. No aparece en las páginas de documentación que leímos. | Lo usa como fuente principal. Si falla, usa la cabecera documentada `x-resend-daily-quota` del último envío (solo cuenta envíos) y lo indica. |
| Responder a todos | La página de la API no lo menciona. El SDK sí tiene `replyAll`. | Se usa `replyAll: true`. |
| Firma | Inboxes no tiene firmas. | El panel la agrega al final del mensaje. |

---

## 5. Cambios al código

- **Al cambiar `admin/correo/app.js` o `app.css`:** sube el `?v=` en `admin/correo/index.html`.
- **Al cambiar algo en `supabase/functions/_shared/correo/`:** publica de nuevo las dos funciones (paso 1.4).
- **`RESEND_BASE_URL`** solo existe para pruebas locales contra un simulador de Resend. No lo definas en Supabase.
- **Si cambia el proyecto de Supabase o el dominio:**
  - Actualiza `SUPABASE_URL` y `SUPABASE_KEY` en `admin/correo/app.js`.
  - Actualiza `connect-src` en la CSP de `admin/correo/index.html`.
  - Actualiza `ORIGENES` en `supabase/functions/_shared/correo/config.js`.
