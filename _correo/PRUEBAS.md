# Pruebas del panel de correo

Lista para comprobar en producción que todo funciona. Marca cada punto.

Cada correo enviado o recibido gasta 1 del cupo de 100 diarios, y cada destinatario cuenta aparte. Esta lista completa gasta unos 25. Hazla en un día tranquilo, o desactiva los avisos (`NOTIFY_ENABLED`) mientras pruebas.

Cambia `<panel>` por `https://motor-correo.motoradvertisingservice.workers.dev`.

## A. DNS y Resend

- [ ] `Resolve-DnsName motoradvertising.co -Type MX -Server 1.1.1.1` muestra `receive-sae1.forge.rmta.net`, prioridad 10.
- [ ] `Resolve-DnsName motoradvertising.co -Type MX -Server 8.8.8.8` muestra lo mismo (propagación).
- [ ] En Resend → Domains, la recepción de motoradvertising.co aparece como verificada.
- [ ] En Resend → Inboxes existe `comercial@motoradvertising.co`.

## B. Entrar con la cuenta de Google y bloquear a los demás

- [ ] Con tu sesión de Google de Motor en el sitio: icono de perfil → aparece **Correo** debajo de «Ver planes». Al tocarlo se abre el panel sin pedir contraseña.
- [ ] `https://motoradvertising.co/admin/correo/` también abre el panel directo.
- [ ] Desde el panel, «atrás» vuelve a la página del sitio y no reabre el correo solo.
- [ ] Con una cuenta de cliente (otra cuenta de Google): el menú **no** muestra «Correo», y `https://motoradvertising.co/admin/correo/` dice «Esta sección es solo para el administrador».
- [ ] En una ventana de incógnito, `<panel>/admin/correo/` muestra «Entrar con mi cuenta» y ningún correo.
- [ ] En incógnito, `<panel>/api/bandejas` responde `{"error":"Sesión requerida."}`.
- [ ] En incógnito, `<panel>/api/hilos?bandeja=x&carpeta=inbox` también responde `Sesión requerida.`.
- [ ] En las herramientas del navegador (Application → Cookies del panel), la cookie `__Host-mc_sesion` aparece con HttpOnly ✓, Secure ✓ y SameSite Strict.
- [ ] El enlace de un aviso abierto en el celular con la sesión del sitio iniciada abre ese hilo directamente.
- [ ] «Cerrar sesión» en el panel vuelve a la pantalla de acceso. Al recargar o tocar «atrás» no se ven correos.
- [ ] `curl.exe -I <panel>/admin/correo/` muestra `x-robots-tag: noindex, nofollow, noarchive` y `content-security-policy`.
- [ ] Solo si configuraste la contraseña de respaldo: «Usar contraseña de respaldo» con una contraseña incorrecta dice «Contraseña incorrecta.». Al 6.º fallo seguido dice «Demasiados intentos…» y no deja entrar.
  - Para desbloquear antes: `npx wrangler d1 execute motor-correo --remote --command "DELETE FROM intentos_login"`

## C. Recibir

- [ ] Desde **Gmail**, envía a comercial@motoradvertising.co un correo con asunto «Prueba 1» y un PDF adjunto.
  - [ ] Aparece en Entrada en segundos (botón ↻), en negrita y con el punto azul.
  - [ ] Llega el aviso a motoradvertisingservice@gmail.com con remitente, asunto y botón «Abrir en el panel», **sin** el texto del correo.
  - [ ] El botón del aviso abre ese hilo en el panel.
  - [ ] Al abrirlo, deja de estar en negrita.
  - [ ] **El adjunto se descarga.** Esta es la parte que Resend no documenta: si falla, avísame con el mensaje que sale.
- [ ] Desde **Outlook/Hotmail**, envía «Prueba 2». Llega igual.
- [ ] Un correo con imágenes (un boletín o una firma con logo) muestra «Imágenes remotas bloqueadas». Al pulsar «Cargar imágenes» aparecen.
- [ ] En Resend → Webhooks → tu webhook, los eventos aparecen con estado 200.

## D. Responder (y que no caiga en spam)

- [ ] Responde «Prueba 1» desde el panel.
  - [ ] En Gmail llega **en la misma conversación**, en Recibidos y no en Spam, con la firma y la cita del mensaje original.
  - [ ] En Gmail → ⋮ → «Mostrar original» se ve `SPF: PASS`, `DKIM: PASS` con dominio motoradvertising.co y `DMARC: PASS`.
  - [ ] Si respondes otra vez desde Gmail, el mensaje aparece en el mismo hilo del panel.
- [ ] Responde «Prueba 2». En Outlook llega a la Bandeja de entrada (no a Correo no deseado) y en la misma conversación.
- [ ] «A todos» en un correo que tenía CC: llega al remitente y a los de CC.
- [ ] «Reenviar» a otra de tus cuentas: llega con el original y el adjunto.
- [ ] «Redactar» un correo nuevo a otra de tus cuentas: llega, y en el panel aparece en **Enviados**.
- [ ] Puntaje de entregabilidad: en <https://www.mail-tester.com> copia la dirección que te dan, envíale un correo normal desde «Redactar» y revisa el puntaje. Debe ser **9/10 o más**.

## E. Organizar

- [ ] Archivar → sale de Entrada y aparece en Archivo. «A Entrada» lo devuelve.
- [ ] Spam → aparece en Spam. «No es spam» lo devuelve.
- [ ] Papelera → aparece en Papelera. «Restaurar» lo devuelve.
- [ ] «No leído» → vuelve a la lista en negrita.
- [ ] La búsqueda encuentra «Prueba 1» (puede tardar un minuto después de llegar).

## F. Firma, contador y avisos

- [ ] Firma y ajustes: guarda nombre, cargo y WhatsApp. La vista previa y el siguiente correo los muestran.
- [ ] La pastilla «Hoy X/100» coincide con <https://resend.com/settings/usage>, y al tocarla muestra enviados, recibidos y la hora de reinicio (7:00 p. m.).
- [ ] Con `NOTIFY_ENABLED` en `"false"` y `npx wrangler deploy`, un correo nuevo ya no genera aviso. Vuelve a `"true"` si quieres los avisos.

## G. Celular

- [ ] En el celular: entra, lee, responde y archiva sin hacer zoom y sin que nada se salga de la pantalla.
- [ ] El botón «Redactar» no tapa los botones de responder.
