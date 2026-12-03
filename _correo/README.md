# Panel de correo de Motor Advertising

Panel privado para leer y responder el correo de **comercial@motoradvertising.co** desde el celular o el computador, con **Resend Inboxes**.

- **Cómo se entra:** con tu sesión de Google en motoradvertising.co, sin otra contraseña. Icono de perfil → **Correo**, debajo de «Ver planes»; solo lo ve el superadmin. También sirve abrir `https://motoradvertising.co/admin/correo/`.
- **Dónde vive:** en un Cloudflare Worker (plan gratuito), en `https://motor-correo.motoradvertisingservice.workers.dev/admin/correo/`.
- **Por qué Cloudflare y no el sitio:** el sitio está en GitHub Pages, que solo sirve archivos estáticos. El panel necesita un servidor que guarde la clave de Resend y maneje la sesión con una cookie segura. Supabase no sirve para esto: su dominio es de terceros para el navegador, y Safari en el iPhone bloquea esas cookies. Vercel gratis no permite uso comercial.
- **Costo:** $0. Se usan el plan gratuito de Cloudflare Workers con la base D1 y el plan gratuito de Resend.

```
Navegador ──(cookie de sesión)──► Worker (Cloudflare) ──(clave de API)──► Resend
                                      ▲
Resend ──(webhook firmado)────────────┘──► aviso corto a Gmail
```

La clave de API de Resend **solo** existe como secreto del Worker. No está en el repositorio ni en el JavaScript del navegador.

---

## 1. Resend

### 1.1 Cuenta y dominio

La cuenta de Resend ya existe: el formulario del sitio envía con ella. El dominio `motoradvertising.co` ya está verificado para **enviar**, en la región `sa-east-1`. Solo falta activar la **recepción**.

### 1.2 Registros DNS

El DNS de motoradvertising.co está en **Hostinger**: Dominios → motoradvertising.co → DNS / Nameservers.

**Antes de agregar el MX, comprueba que el dominio no tenga registros MX que se perderían.** En PowerShell:

```powershell
Resolve-DnsName motoradvertising.co -Type MX -Server 1.1.1.1
```

- Si la respuesta muestra solo un registro `SOA` (sin líneas `MX`), el dominio no recibe correo hoy y no se pierde nada. Así estaba el 3 de diciembre de 2026.
- Si aparecen líneas `MX` (por ejemplo `mx1.hostinger.com` o `aspmx.l.google.com`), hoy hay otro servicio recibiendo el correo del dominio. Al agregar el MX de Resend con la prioridad más baja, ese servicio deja de recibirlo. En ese caso decide antes si migras esas cuentas, o si recibes en un subdominio (por ejemplo `correo.motoradvertising.co`).

Alternativa sin terminal: <https://toolbox.googleapps.com/apps/dig/#MX/motoradvertising.co>

**Lista completa de registros:**

| Tipo | Nombre (host) | Valor | Prioridad | Estado |
|---|---|---|---|---|
| **MX** | `@` | `receive-sae1.forge.rmta.net` | 10 | **Agregar** (recepción; TTL 3600) |
| MX | `send` | `feedback-smtp.sa-east-1.amazonses.com` | 10 | Ya existe, no tocar (rebotes de envío) |
| TXT (SPF) | `send` | `v=spf1 include:amazonses.com ~all` | — | Ya existe, no tocar |
| TXT (DKIM) | `resend._domainkey` | `p=MIGfMA0GCSqGSIb3DQEB…` (la clave larga que muestra Resend) | — | Ya existe, no tocar |
| TXT (DMARC) | `_dmarc` | `v=DMARC1; p=none;` | — | Ya existe; ver nota abajo |

- **Copia siempre el valor del MX desde Resend:** Domains → motoradvertising.co → Receiving. El de esta tabla es el que Resend mostró para esta cuenta.
- **SPF y DKIM:** el SPF va en `send` porque es la dirección de rebote que usa Resend. DMARC queda alineado gracias a la firma DKIM de `motoradvertising.co`. No hace falta un SPF en la raíz.
- **DMARC:** deja `p=none` las primeras 2 a 4 semanas. Cuando confirmes que todo lo que envías pasa DKIM (en Gmail, «Mostrar original» → `DMARC: PASS`), sube a:

  ```
  v=DMARC1; p=quarantine; adkim=r; aspf=r
  ```

  No pongas `rua=mailto:…@motoradvertising.co`: cada informe DMARC entraría a Resend y gastaría cupo diario.

### 1.3 Activar la recepción

1. Resend → **Domains** → `motoradvertising.co` → sección **Receiving** → activar.
2. Agrega en Hostinger el MX de la tabla y pulsa **I've added the record**.
3. Espera a que aparezca como verificado. Suele tardar minutos y puede llegar a unas horas.

### 1.4 Crear la bandeja comercial@motoradvertising.co

1. Resend → **Inboxes** → **Create inbox**.
2. Dirección: `comercial`. Dominio: `motoradvertising.co`.
3. Nombre: `Comercial`. Nombre del remitente: `Motor Advertising`.
4. Envía un correo de prueba desde tu Gmail a comercial@motoradvertising.co. Debe aparecer en el Inbox en segundos.

El plan gratuito permite **3 bandejas**. Las que crees después aparecen solas en el selector del panel.

### 1.5 Clave de API para el panel

1. Resend → **API Keys** → **Create API key**.
2. Nombre: `panel-correo (Cloudflare)`. Permiso: **Full access**, porque Inboxes lo necesita; la clave de solo envío no alcanza.
3. Cópiala una sola vez y pégala **solo** en el comando `npx wrangler secret put RESEND_API_KEY` del paso 2.5. Nunca la pegues en un chat, un correo ni un archivo del repositorio.

**También sirve la clave que ya usa el formulario (Supabase)**, siempre que en Resend → API Keys su permiso diga **Full access**. Si dice *Sending access*, el panel muestra «La clave de API de Resend no es válida o no tiene acceso completo» y hay que crear una nueva.

- Con una sola clave para los dos, si algún día la revocas o la cambias, el formulario y el panel dejan de funcionar a la vez. Hay que actualizarla en los dos lados: en Supabase con `supabase secrets set RESEND_API_KEY=…` y aquí con `npx wrangler secret put RESEND_API_KEY`.
- Con claves separadas, cada una se revoca sin afectar la otra.

---

## 2. Cloudflare

### 2.1 Cuenta

1. Crea una cuenta gratuita en <https://dash.cloudflare.com/sign-up>.
2. Abre **Workers & Pages**. La primera vez pide un **subdominio de workers.dev** (por ejemplo `motoradvertising`). El panel quedará en `https://motor-correo.motoradvertisingservice.workers.dev`.

No hace falta mover el DNS del dominio a Cloudflare.

### 2.2 Instalar e iniciar sesión (una vez, en este computador)

En PowerShell, dentro de la carpeta `_correo` del repositorio:

```powershell
npm install
npx wrangler login
```

`wrangler login` abre el navegador para autorizar tu cuenta de Cloudflare.

### 2.3 Base de datos D1

```powershell
npx wrangler d1 create motor-correo
```

Copia el `database_id` que imprime y reemplaza `PEGAR-AQUI-EL-ID-DE-D1` en `wrangler.jsonc`. Luego crea las tablas:

```powershell
npx wrangler d1 execute motor-correo --remote --file schema.sql
```

### 2.4 Publicar

```powershell
npx wrangler deploy
```

Al final imprime la dirección del panel: `https://motor-correo.motoradvertisingservice.workers.dev`.

### 2.5 Secretos (clave de Resend y contraseña de respaldo)

Guarda la clave de Resend. El comando te pide el valor:

```powershell
npx wrangler secret put RESEND_API_KEY          # pega la clave de API del paso 1.5
```

**Contraseña de respaldo (opcional).** Normalmente se entra con la cuenta de Google del sitio. La contraseña solo sirve si Supabase o el inicio de sesión del sitio fallan. Si la quieres:

```powershell
node tools/hash-password.mjs                    # pide la contraseña (14 caracteres o más) sin mostrarla
npx wrangler secret put ADMIN_PASSWORD_HASH     # pega el hash que imprimió el paso anterior
```

Sin ese secreto, la pantalla de acceso del panel no muestra la opción de contraseña. Para quitarla: `npx wrangler secret delete ADMIN_PASSWORD_HASH`.

Los secretos se aplican de inmediato, sin volver a publicar.

---

## 3. Webhook (aviso a Gmail cuando llega un correo)

1. Resend → **Webhooks** → **Add webhook**.
2. URL: `https://motor-correo.motoradvertisingservice.workers.dev/webhooks/resend`
3. Evento: **`inbox.email.received`**. Solo ese; los demás se ignoran.
4. Guarda, abre el webhook y copia el **Signing secret** (empieza por `whsec_`).
5. Guárdalo en el Worker:

   ```powershell
   npx wrangler secret put RESEND_WEBHOOK_SECRET
   ```

El Worker verifica la firma de cada llamada con el SDK oficial (`resend.webhooks.verify`). Rechaza con 401 lo que no venga firmado, lo que tenga la firma alterada y lo que tenga más de 5 minutos. Si Resend reintenta un evento, no se manda un aviso repetido.

El aviso incluye remitente, asunto y un enlace al hilo en el panel. **No** copia el contenido del correo.

---

## 4. Variables de entorno

**Secretos** (se guardan con `npx wrangler secret put NOMBRE`, nunca en archivos):

| Secreto | Qué es |
|---|---|
| `RESEND_API_KEY` | Clave de API de Resend con acceso completo (paso 1.5). |
| `RESEND_WEBHOOK_SECRET` | Secreto de firma del webhook, `whsec_…` (paso 3). |
| `ADMIN_PASSWORD_HASH` | Opcional. Hash de la contraseña de respaldo (`node tools/hash-password.mjs`). |

**Variables normales** (en `wrangler.jsonc` → `vars`; después de cambiarlas, ejecuta `npx wrangler deploy`):

| Variable | Valor actual | Qué hace |
|---|---|---|
| `NOTIFY_ENABLED` | `"true"` | `"false"` desactiva el aviso a Gmail. Cada aviso cuenta para el límite diario. |
| `NOTIFY_TO` | `motoradvertisingservice@gmail.com` | A dónde llega el aviso. |
| `NOTIFY_FROM` | `Avisos Motor Advertising <avisos@motoradvertising.co>` | Remitente del aviso. |
| `NOTIFY_RESERVE` | `"10"` | Si quedan menos de 10 correos en el cupo del día, no se avisa, para que siempre puedas responder. |
| `DAILY_LIMIT` | `"100"` | Límite diario, solo si Resend no lo informa. |
| `PANEL_URL` | `https://motoradvertising.co` | Dirección base del enlace del aviso. Pasa por el sitio para entrar con la cuenta de Google. |
| `SITIO_ORIGEN` | `https://motoradvertising.co` | Único sitio desde el que se acepta la entrada con cuenta (cabecera `Origin`). |
| `ADMIN_EMAILS` | `motoradvertisingservice@gmail.com` | Correos que pueden entrar con su cuenta, separados por coma. Además deben ser superadmin en el sitio. |
| `SUPABASE_URL` | `https://seeaexvmdvmlbbezuosm.supabase.co` | Proyecto de Supabase del sitio. |
| `SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…` | Clave pública de Supabase, la misma de `assets/js/auth.js`. No es secreta. |

Cambia estas variables en `wrangler.jsonc` y no en el panel de Cloudflare: cada `wrangler deploy` reemplaza lo que se haya cambiado en el panel.

---

## 5. Uso del panel

- **Bandejas:** el selector muestra todas las bandejas de la cuenta de Resend.
- **Carpetas:** Entrada, Enviados, Archivo, Spam y Papelera. Los no leídos se ven en negrita y con un punto azul.
- **Búsqueda:** busca en la carpeta abierta. Los correos de hace menos de un minuto pueden tardar en aparecer.
- **Leer:** los mensajes del hilo van en orden. Abrir un hilo lo marca como leído.
- **Responder y Responder a todos:** Resend fija los destinatarios (el remitente y, con «a todos», los demás) y deja la respuesta en el mismo hilo. Para sumar a alguien, usa CC o CCO.
- **Reenviar:** Para, CC y CCO son libres. El original y sus adjuntos van incluidos.
- **Redactar:** Para, CC, CCO y asunto. El correo nuevo queda en Enviados.
- **Organizar:** Archivar, Spam, Papelera, No leído, y A Entrada / Restaurar / No es spam.
- **Firma:** Firma y ajustes → nombre, cargo, web y WhatsApp. «Motor Advertising» va siempre. Cada correo trae la casilla «Incluir firma».
- **Contador de uso:** la pastilla «Hoy X/100» arriba a la derecha. Tócala para ver enviados y recibidos por separado y la hora de reinicio. El cupo se reinicia a medianoche UTC, que son las **7:00 p. m. en Colombia**.

Se aceptan **máximo 10 destinatarios por correo**. Este panel no hace envíos masivos: la política de Resend prohíbe correos no solicitados y contacto en frío. Úsalo para responder a quien te escribe y para conversaciones que ya existen.

---

## 6. Seguridad

- **Entrada con la cuenta del sitio (la normal):**
  - El menú del sitio envía al Worker el access token de Supabase de tu sesión, en un formulario POST. El token nunca va en la URL.
  - El Worker solo acepta el envío si viene de `https://motoradvertising.co` (cabecera `Origin`). Luego comprueba en su servidor tres cosas:
    1. que Supabase Auth acepte el token como válido y vigente;
    2. que el correo de la cuenta esté en `ADMIN_EMAILS`;
    3. que la función `is_superadmin()` de la base del sitio responda `true` con ese token.
  - Si todo cuadra, crea su propia sesión, con la misma cookie que abajo. El token de Supabase no se guarda.
  - Una cuenta de cliente, una sesión vencida o un token inventado vuelven a la pantalla de acceso con el motivo y cuentan como intento fallido.
  - Quien entre a la cuenta de Google motoradvertisingservice@gmail.com entra también al correo. Mantén activa la verificación en 2 pasos de esa cuenta.
- **Contraseña de respaldo (opcional):** hash PBKDF2-SHA256 con sal; la contraseña nunca se guarda.
  - Se usan 30.000 iteraciones porque el plan gratuito de Workers da unos 10 ms de CPU por petición. Lo compensan el límite de intentos y la contraseña de 14 caracteres o más.
- **Límite de intentos:** 5 fallos por IP en 15 minutos, y 30 fallos en total de todas las IP en 15 minutos.
  - Si alguien ataca desde muchas IP, el panel puede quedar bloqueado hasta 15 minutos también para ti. Es el precio de frenar el ataque.
- **Sesión:**
  - Cookie `__Host-mc_sesion` con `HttpOnly`, `Secure` y `SameSite=Strict`. Dura 7 días.
  - En la base solo se guarda el SHA-256 del token, no el token.
  - Cerrar sesión la borra en el servidor.
  - Todas las rutas del panel y de `/api/*` exigen sesión.
- **CSRF:** toda acción que envía o modifica exige tres cosas: mismo origen, cuerpo JSON y el token CSRF de la sesión en la cabecera `X-CSRF-Token`.
- **Correos recibidos:**
  - El HTML pasa por DOMPurify (incluido en el panel, sin CDN) y se muestra en un `iframe` con `sandbox`. Al iframe le falta `allow-scripts`, así que ningún script del correo se ejecuta.
  - El iframe tiene su propia política de seguridad (CSP), que bloquea las imágenes remotas (píxeles de rastreo) hasta que pulses **Cargar imágenes**.
  - Los enlaces abren en una pestaña nueva sin enviar el `Referer`.
- **Cabeceras:**
  - CSP estricta sin scripts en línea, `X-Frame-Options: DENY` y `Referrer-Policy: no-referrer`.
  - `X-Robots-Tag: noindex`, y `robots.txt` que bloquea todo. El panel solo aparece en el menú de perfil del superadmin; no está en el menú público ni en el sitemap.
- **Adjuntos:** el panel pide a Resend un enlace firmado y temporal, y redirige a él. El archivo se descarga desde Resend, nunca desde el dominio del panel.

**Cerrar todas las sesiones**, por ejemplo si perdiste el celular:

```powershell
npx wrangler d1 execute motor-correo --remote --command "DELETE FROM sesiones"
```

**Cambiar la contraseña de respaldo:** genera un hash nuevo con `node tools/hash-password.mjs` y guárdalo con `npx wrangler secret put ADMIN_PASSWORD_HASH`. Después cierra todas las sesiones con el comando anterior. Para quitarla del todo: `npx wrangler secret delete ADMIN_PASSWORD_HASH`.

**Si cambias el dominio del sitio o el proyecto de Supabase:** actualiza `SITIO_ORIGEN`, `SUPABASE_URL` y `SUPABASE_PUBLISHABLE_KEY` en `wrangler.jsonc`, y `CORREO_URL` en `assets/js/auth.js` si cambia la dirección del Worker. Luego publica con `npx wrangler deploy`.

**Las páginas del sitio desde las que se abre el correo no pueden usar `<meta name="referrer" content="no-referrer">`.** Con esa política el navegador envía `Origin: null` y el panel rechaza la entrada.

---

## 7. Lo que Resend no documenta (y cómo se resolvió)

Inboxes salió en octubre de 2026. Esta lista está verificada contra la documentación y el SDK oficial `resend` 6.41.0, la versión que fija `package.json`.

| Tema | Situación | Qué hace el panel |
|---|---|---|
| Descargar adjuntos de un hilo | Inboxes solo da `{id, filename, size}`. No documenta cómo descargarlos. | Usa los endpoints documentados de adjuntos de correos recibidos (`emails.receiving.attachments.get`) y enviados (`emails.attachments.get`) con el id del mensaje. **Confírmalo con la primera prueba real.** Si falla, el panel lo dice y el archivo sigue disponible en el dashboard de Resend. |
| Contador de uso diario | El SDK trae `resend.usage.get()` (`GET /usage`), con usados, límite, enviados, recibidos y hora de reinicio. No aparece en las páginas de documentación que leímos. | Lo usa como fuente principal. Si falla, usa la cabecera documentada `x-resend-daily-quota` del último envío (solo cuenta envíos) y lo indica. |
| Responder a todos | La página de la API no lo menciona. El SDK sí tiene `replyAll`. | Se usa `replyAll: true`. |
| Firma | Inboxes no tiene firmas. | El panel la agrega al final del mensaje. |

---

## 8. Desarrollo local (opcional)

```powershell
copy .dev.vars.ejemplo .dev.vars   # y completa los valores de prueba
npm run db:local
npm run dev                         # http://localhost:8787/admin/correo/
```

`RESEND_BASE_URL` solo existe para pruebas locales contra un simulador. No lo definas en producción.

**Al cambiar `app.js`, `app.css` o `entrar.js`:** sube el `?v=` en `index.html` o `entrar.html` y publica con `npx wrangler deploy`.

Para la lista de pruebas en producción, ver [PRUEBAS.md](PRUEBAS.md).
