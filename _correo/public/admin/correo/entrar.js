// Pantalla de acceso del panel de correo.
//
// La forma normal de entrar es con la cuenta de motoradvertising.co (Google):
// el botón lleva al sitio, que comprueba la sesión y la envía al panel
// (/admin/correo/sso). La contraseña es solo un respaldo y aparece si está configurada.
(function () {
  'use strict';

  var SITIO = 'https://motoradvertising.co/admin/correo/';
  var RE_DESTINO = /^#\/[A-Za-z0-9_\/-]{0,300}$/;

  var MENSAJES = {
    vencido: 'Tu sesión en motoradvertising.co venció. Entra de nuevo con tu cuenta.',
    denegado: 'Esa cuenta no tiene acceso al correo. Entra con la cuenta de Google de Motor Advertising.',
    intentos: 'Demasiados intentos fallidos. Espera 15 minutos e inténtalo de nuevo.',
    error: 'No se pudo comprobar tu cuenta en este momento. Inténtalo de nuevo en un minuto.',
    'sin-configurar': 'El acceso con la cuenta del sitio todavía no está configurado. Usa la contraseña de respaldo.'
  };

  var caja = document.getElementById('cajaAcceso');
  var aviso = document.getElementById('errorAcceso');
  var btnCuenta = document.getElementById('btnCuenta');
  var respaldo = document.getElementById('respaldo');
  var form = document.getElementById('formAcceso');
  var campo = document.getElementById('contrasena');
  var boton = document.getElementById('btnEntrar');

  var destino = RE_DESTINO.test(location.hash) ? location.hash : '';
  btnCuenta.href = SITIO + destino;

  // Resultado de un intento de entrada con la cuenta del sitio (?acceso=...).
  var codigo = (/[?&]acceso=([a-z-]+)/.exec(location.search) || [])[1];
  var yaSeIntento = /[?&]e=/.test(location.search);
  if (codigo || yaSeIntento) history.replaceState(null, '', location.pathname + destino);

  // Abre el panel conservando el enlace (#/b/.../h/...) del aviso.
  // El parámetro ?e= fuerza una navegación nueva desde esta misma página, así la
  // cookie de sesión (SameSite=Strict) viaja aunque vengas de otro sitio.
  function abrirPanel() {
    location.replace('/admin/correo/?e=' + Date.now() + destino);
  }

  function mostrar(conContrasena) {
    if (codigo && MENSAJES[codigo]) aviso.textContent = MENSAJES[codigo];
    respaldo.hidden = !conContrasena;
    if (codigo === 'sin-configurar' && conContrasena) respaldo.open = true;
    caja.hidden = false;
  }

  // Si ya hay sesión (por ejemplo, acabas de entrar con tu cuenta), abre el panel.
  // Solo una vez: si ya se intentó (?e=), no se repite, para no recargar en bucle.
  fetch('/api/sesion', { credentials: 'same-origin' })
    .then(function (r) { return r.ok ? r.json() : {}; })
    .then(function (d) {
      if (d && d.autenticado && !yaSeIntento) { abrirPanel(); return; }
      mostrar(!d || d.contrasena !== false);
    })
    .catch(function () { mostrar(true); });

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    aviso.textContent = '';
    if (!campo.value) {
      aviso.textContent = 'Escribe la contraseña.';
      campo.focus();
      return;
    }
    boton.disabled = true;
    boton.textContent = 'Entrando…';
    fetch('/api/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contrasena: campo.value })
    })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, d: d }; });
      })
      .then(function (res) {
        if (res.ok) {
          campo.value = '';
          abrirPanel();
          return;
        }
        aviso.textContent = res.d.error || 'No se pudo iniciar sesión.';
        campo.select();
      })
      .catch(function () {
        aviso.textContent = 'Sin conexión. Revisa tu internet e inténtalo de nuevo.';
      })
      .finally(function () {
        boton.disabled = false;
        boton.textContent = 'Entrar con contraseña';
      });
  });
})();
