// Pantalla de acceso del panel de correo.
(function () {
  'use strict';

  var form = document.getElementById('formAcceso');
  var campo = document.getElementById('contrasena');
  var boton = document.getElementById('btnEntrar');
  var aviso = document.getElementById('errorAcceso');

  // Abre el panel conservando el enlace (#/b/.../h/...) del aviso de Gmail.
  // El parámetro ?e= fuerza una navegación nueva desde esta misma página, así la
  // cookie de sesión (SameSite=Strict) viaja aunque vengas desde Gmail.
  function abrirPanel() {
    location.replace('/admin/correo/?e=' + Date.now() + location.hash);
  }

  // Si ya hay sesión (por ejemplo, llegaste desde el enlace del aviso), entra directo.
  // Solo una vez: si ya se intentó (?e= en la dirección), no se repite, para no
  // quedar recargando en bucle.
  if (!/[?&]e=/.test(location.search)) {
    fetch('/api/sesion', { credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : {}; })
      .then(function (d) { if (d && d.autenticado) abrirPanel(); })
      .catch(function () {});
  }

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
        boton.textContent = 'Entrar';
      });
  });
})();
