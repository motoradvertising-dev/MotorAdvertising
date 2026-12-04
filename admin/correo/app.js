// Panel de correo — Motor Advertising.
// Nunca se inserta HTML de correos en esta página: el contenido pasa por
// DOMPurify y se muestra dentro de un iframe con sandbox (sin scripts) y una CSP
// propia que bloquea las imágenes remotas hasta que pulses «Cargar imágenes».
//
// Entra con la sesión de Google del sitio (supabase-js, la misma de
// assets/js/auth.js) y habla con la función de Supabase `correo`, que comprueba
// que seas el administrador y es la única que tiene la clave de Resend.
(function () {
  'use strict';

  // Dentro de un marco de otra página no se muestra nada (clickjacking).
  if (window.top !== window.self) return;
  document.documentElement.classList.add('mc-listo');

  var SUPABASE_URL = 'https://seeaexvmdvmlbbezuosm.supabase.co';
  var SUPABASE_KEY = 'sb_publishable_zxgQiR6EV3uWV_SCdlmz4w_A8XYtS9r'; // pública por diseño
  var API = SUPABASE_URL + '/functions/v1/correo';
  var sb = window.supabase && typeof window.supabase.createClient === 'function'
    ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
    })
    : null;

  var NS = 'http://www.w3.org/2000/svg';
  var CARPETAS = [
    { id: 'inbox', nombre: 'Entrada', icono: 'i-entrada' },
    { id: 'sent', nombre: 'Enviados', icono: 'i-enviar' },
    { id: 'archive', nombre: 'Archivo', icono: 'i-archivo' },
    { id: 'spam', nombre: 'Spam', icono: 'i-spam' },
    { id: 'trash', nombre: 'Papelera', icono: 'i-papelera' }
  ];
  var TITULOS_REDACCION = {
    nuevo: 'Nuevo correo',
    responder: 'Responder',
    responder_todos: 'Responder a todos',
    reenviar: 'Reenviar'
  };
  // Los correos se ven en oscuro, como el resto del panel (pedido del usuario,
  // 2026-12-04: «ni siquiera los correos los quiero en blanco»). El fondo es el de
  // la tarjeta del mensaje (--superficie sobre negro) para que el marco no se note.
  var ESTILO_MARCO =
    ':root{color-scheme:dark}html,body{margin:0;background:#0a0a0a}' +
    'body{padding:14px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#e6e6e6;overflow-wrap:anywhere;word-break:break-word}' +
    'img{max-width:100%;height:auto}pre{white-space:pre-wrap;font-family:inherit;margin:0}table{max-width:100%}' +
    'blockquote{margin:0 0 0 6px;padding-left:10px;border-left:3px solid #333;color:#a0a0a0}a{color:#59a8c4}';

  var estado = {
    bloqueado: false,
    bandejas: [],
    bandeja: null,
    carpeta: 'inbox',
    q: '',
    hilos: [],
    hayMas: false,
    pedidoLista: 0,
    pedidoHilo: 0,
    hiloId: null,
    hilo: null,
    correos: [],
    vista: 'lista',
    vinoDeLista: false,
    redaccion: null,
    uso: null
  };

  var $ = function (id) { return document.getElementById(id); };
  var enc = encodeURIComponent;

  // ------------------------------------------------------------------ utilidades

  function el(tag, attrs, hijos) {
    var n = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v == null || v === false) return;
        if (k === 'class') n.className = v;
        else if (k === 'text') n.textContent = v;
        else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
        else n.setAttribute(k, v === true ? '' : v);
      });
    }
    (hijos || []).forEach(function (h) {
      if (h == null || h === false) return;
      n.appendChild(typeof h === 'string' ? document.createTextNode(h) : h);
    });
    return n;
  }

  function icono(id) {
    var s = document.createElementNS(NS, 'svg');
    s.setAttribute('class', 'mc-icono');
    s.setAttribute('aria-hidden', 'true');
    var u = document.createElementNS(NS, 'use');
    u.setAttribute('href', '#' + id);
    s.appendChild(u);
    return s;
  }

  function escaparHtml(t) {
    return String(t == null ? '' : t)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function ErrorPanel(mensaje, estadoHttp) {
    this.message = mensaje;
    this.estado = estadoHttp;
  }

  // Pantalla que reemplaza al panel cuando no hay sesión o la cuenta no es la del administrador.
  var ACCESOS = {
    'sin-sesion': {
      titulo: 'Inicia sesión',
      texto: 'Entra con la cuenta de Google de Motor Advertising. Después abre «Correo» desde el menú de tu perfil o vuelve a este enlace.',
      login: true
    },
    vencida: {
      titulo: 'Sesión vencida',
      texto: 'Tu sesión del sitio terminó. Vuelve a iniciar sesión con la cuenta de Google de Motor Advertising.',
      login: true
    },
    denegado: { titulo: 'Sin acceso', texto: 'Esta sección es solo para el administrador.' },
    error: { titulo: 'Correo', texto: 'No se pudo abrir el correo.', reintentar: true }
  };

  function mostrarAcceso(tipo, mensaje) {
    var a = ACCESOS[tipo] || ACCESOS.error;
    estado.bloqueado = true;
    document.body.classList.add('mc-bloqueado');
    cerrarMenu();
    $('accesoTitulo').textContent = a.titulo;
    $('accesoTexto').textContent = mensaje || a.texto;
    $('accesoLogin').hidden = !a.login;
    $('accesoReintentar').hidden = !a.reintentar;
    $('acceso').hidden = false;
  }

  function token() {
    if (!sb) return Promise.resolve(null);
    return sb.auth.getSession().then(
      function (r) { return r && r.data && r.data.session ? r.data.session.access_token : null; },
      function () { return null; }
    );
  }

  function api(ruta, opciones) {
    opciones = opciones || {};
    return token().then(function (t) {
      if (!t) {
        mostrarAcceso('sin-sesion');
        throw new ErrorPanel('Inicia sesión para ver el correo.', 401);
      }
      var init = {
        method: opciones.metodo || 'GET',
        credentials: 'omit',
        cache: 'no-store',
        headers: { Authorization: 'Bearer ' + t, apikey: SUPABASE_KEY }
      };
      if (init.method !== 'GET') {
        init.headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(opciones.datos || {});
      }
      return fetch(API + ruta, init).then(
        function (r) {
          return r.json().catch(function () { return {}; }).then(function (d) {
            if (r.status === 401) {
              mostrarAcceso('vencida');
              throw new ErrorPanel(d.error || 'Tu sesión terminó.', 401);
            }
            if (r.status === 403) {
              mostrarAcceso('denegado', d.error);
              throw new ErrorPanel(d.error || 'Sin acceso.', 403);
            }
            if (!r.ok) throw new ErrorPanel(d.error || 'Error ' + r.status + '.', r.status);
            return d;
          });
        },
        function () { throw new ErrorPanel('Sin conexión. Revisa tu internet e inténtalo de nuevo.', 0); }
      );
    });
  }

  var temporizadorToast = null;
  function toast(mensaje, esError) {
    if (estado.bloqueado) return; // la pantalla de acceso ya lo explica
    var t = $('toast');
    t.textContent = mensaje;
    t.className = 'mc-toast' + (esError ? ' error' : '');
    t.hidden = false;
    clearTimeout(temporizadorToast);
    temporizadorToast = setTimeout(function () { t.hidden = true; }, esError ? 7000 : 4000);
  }

  function nuevaClave() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    var a = new Uint8Array(16);
    crypto.getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }

  function direccion(texto) {
    var m = String(texto || '').match(/<([^>]+)>/);
    return (m ? m[1] : String(texto || '')).trim();
  }

  function nombreCorto(texto) {
    var t = String(texto || '').trim();
    var m = t.match(/^"?([^"<]+?)"?\s*<[^>]+>$/);
    return m ? m[1].trim() : t;
  }

  function esHoy(d) {
    var h = new Date();
    return d.getFullYear() === h.getFullYear() && d.getMonth() === h.getMonth() && d.getDate() === h.getDate();
  }

  function fechaCorta(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d)) return '';
    if (esHoy(d)) return d.toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });
    var opciones = { day: 'numeric', month: 'short' };
    if (d.getFullYear() !== new Date().getFullYear()) opciones.year = 'numeric';
    return d.toLocaleDateString('es-CO', opciones);
  }

  function fechaLarga(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d)) return '';
    return d.toLocaleString('es-CO', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  }

  function horaColombia(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return '7:00 p. m.';
    return d.toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' });
  }

  function tamano(bytes) {
    if (!bytes && bytes !== 0) return '';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
    return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  }

  function nombreCarpeta(id) {
    for (var i = 0; i < CARPETAS.length; i++) if (CARPETAS[i].id === id) return CARPETAS[i].nombre;
    return id;
  }

  // ------------------------------------------------------------ HTML de correos

  if (window.DOMPurify) {
    DOMPurify.addHook('afterSanitizeAttributes', function (n) {
      if (n.tagName === 'A' && n.hasAttribute('href')) {
        n.setAttribute('target', '_blank');
        n.setAttribute('rel', 'noopener noreferrer');
      }
    });
  }
  var CONFIG_PURIFY = {
    FORCE_BODY: true,
    ADD_ATTR: ['target'],
    FORBID_TAGS: ['form', 'input', 'button', 'textarea', 'select', 'option', 'base', 'link', 'meta', 'iframe',
      'frame', 'frameset', 'object', 'embed', 'svg', 'math', 'audio', 'video', 'source', 'track', 'portal'],
    FORBID_ATTR: ['action', 'formaction', 'ping']
  };

  function limpiarHtml(html) {
    if (!window.DOMPurify) return null;
    // DOMParser crea un documento inerte: no ejecuta scripts ni carga imágenes.
    var doc = new DOMParser().parseFromString(String(html), 'text/html');
    var estilos = '';
    if (doc.head) {
      Array.prototype.forEach.call(doc.head.querySelectorAll('style'), function (s) {
        estilos += '<style>' + s.textContent + '</style>';
      });
    }
    return DOMPurify.sanitize(estilos + (doc.body ? doc.body.innerHTML : ''), CONFIG_PURIFY);
  }

  function tieneImagenesRemotas(html) {
    return /(<img\b[^>]*\bsrc\s*=\s*["']?\s*(https?:)?\/\/)|(url\(\s*["']?\s*(https?:)?\/\/)|(\bbackground\s*=\s*["']?\s*(https?:)?\/\/)/i.test(html || '');
  }

  function textoPlano(c) {
    if (c.text) return String(c.text).trim();
    if (!c.html || !window.DOMPurify) return '';
    var doc = new DOMParser().parseFromString(DOMPurify.sanitize(String(c.html), CONFIG_PURIFY), 'text/html');
    Array.prototype.forEach.call(doc.querySelectorAll('style'), function (n) { n.remove(); });
    Array.prototype.forEach.call(doc.querySelectorAll('br'), function (n) { n.replaceWith('\n'); });
    Array.prototype.forEach.call(doc.querySelectorAll('p,div,tr,li,h1,h2,h3,h4,h5,h6,blockquote'), function (n) { n.append('\n'); });
    return (doc.body ? doc.body.textContent : '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  function ajustarAltura(f) {
    try {
      var d = f.contentDocument;
      if (!d || !d.documentElement) return;
      var alto = Math.max(d.documentElement.scrollHeight, d.body ? d.body.scrollHeight : 0);
      f.style.height = Math.min(alto + 2, 30000) + 'px';
    } catch (e) { /* sin acceso: se queda con la altura mínima */ }
  }

  // ---------------------------------------------------- modo oscuro de correos
  // Como Gmail y Outlook en el celular: los fondos claros pasan a oscuros y los
  // textos oscuros a claros, conservando el tono (un botón azul sigue azul, un
  // aviso amarillo pasa a dorado oscuro). Se hace al cargar el marco, sobre los
  // estilos ya calculados, porque los correos ponen sus colores en <style>, en
  // style="" y en atributos viejos (bgcolor, <font color>). Las imágenes no se tocan.
  function colorDe(txt) {
    var m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)\s*(?:[,\/]\s*([\d.]+)(%?))?\s*\)$/.exec(txt || '');
    if (!m) return null;
    return { r: +m[1], g: +m[2], b: +m[3], a: m[4] == null ? 1 : parseFloat(m[4]) / (m[5] ? 100 : 1) };
  }

  function luminancia(c) {
    function lin(v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
    return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  }

  function aHsl(c) {
    var r = c.r / 255, g = c.g / 255, b = c.b / 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, h = 0, s = 0;
    if (max !== min) {
      var d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      h = (max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4) / 6;
    }
    return { h: h, s: s, l: l };
  }

  function deHsl(h, s, l) {
    l = Math.min(1, Math.max(0, l));
    if (!s) { var v = Math.round(l * 255); return { r: v, g: v, b: v }; }
    var q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    function t(x) {
      x = x < 0 ? x + 1 : x > 1 ? x - 1 : x;
      return x < 1 / 6 ? p + (q - p) * 6 * x : x < 1 / 2 ? q : x < 2 / 3 ? p + (q - p) * (2 / 3 - x) * 6 : p;
    }
    return { r: Math.round(t(h + 1 / 3) * 255), g: Math.round(t(h) * 255), b: Math.round(t(h - 1 / 3) * 255) };
  }

  function cssColor(rgb, a) {
    return 'rgba(' + rgb.r + ', ' + rgb.g + ', ' + rgb.b + ', ' + a + ')';
  }

  // Claro → oscuro con el mismo tono. «base» es la luz que toma el blanco (fondos
  // 0.04 = el del marco; bordes 0.1, un poco más claros para que se sigan viendo)
  // y «techo» la luminancia máxima, para que el texto claro encima se lea siempre.
  function aOscuro(c, base, techo) {
    var hsl = aHsl(c), L = Math.min(hsl.l, base + (1 - hsl.l) * 0.6), rgb = deHsl(hsl.h, hsl.s, L);
    while (luminancia(rgb) > techo && L > 0.02) { L -= 0.02; rgb = deHsl(hsl.h, hsl.s, L); }
    return cssColor(rgb, c.a);
  }

  // Oscuro → claro: el negro queda en #e6e6e6 y los colores suben hasta leerse bien.
  function aClaro(c) {
    var hsl = aHsl(c), L = Math.max(hsl.l, 0.9 - hsl.l * 0.5), rgb = deHsl(hsl.h, hsl.s, L);
    while (luminancia(rgb) < 0.3 && L < 0.95) { L += 0.03; rgb = deHsl(hsl.h, hsl.s, L); }
    return cssColor(rgb, c.a);
  }

  function oscurecerCorreo(d) {
    if (!d || !d.body || d.documentElement.hasAttribute('data-mc-oscuro')) return;
    d.documentElement.setAttribute('data-mc-oscuro', '');
    var win = d.defaultView;
    var nodos = [d.body].concat(Array.prototype.slice.call(d.body.querySelectorAll('*')));
    var cambios = [];
    // Primero se leen todos los colores y después se escriben: si se escribiera
    // sobre la marcha, los hijos heredarían el color ya cambiado del padre.
    nodos.forEach(function (n) {
      if (n.tagName === 'STYLE' || n.tagName === 'BR') return;
      var cs = win.getComputedStyle(n), props = [];
      var fondo = colorDe(cs.backgroundColor);
      if (fondo && fondo.a > 0 && luminancia(fondo) > 0.3) props.push(['background-color', aOscuro(fondo, 0.04, 0.06)]);
      var img = cs.backgroundImage || '';
      if (img.indexOf('gradient(') >= 0) {
        var paradas = (img.match(/rgba?\([^)]*\)/g) || []).map(colorDe).filter(Boolean);
        var claras = paradas.filter(function (p) { return p.a > 0 && luminancia(p) > 0.3; });
        if (claras.length && claras.length === paradas.filter(function (p) { return p.a > 0; }).length) {
          props.push(['background-image', 'none']);
          props.push(['background-color', aOscuro(claras[0], 0.04, 0.06)]);
        }
      }
      var texto = colorDe(cs.color);
      if (texto && luminancia(texto) < 0.4) props.push(['color', aClaro(texto)]);
      ['top', 'right', 'bottom', 'left'].forEach(function (lado) {
        var estilo = cs.getPropertyValue('border-' + lado + '-style');
        if (estilo === 'none' || estilo === 'hidden' || !parseFloat(cs.getPropertyValue('border-' + lado + '-width'))) return;
        var b = colorDe(cs.getPropertyValue('border-' + lado + '-color'));
        if (b && b.a > 0 && luminancia(b) > 0.3) props.push(['border-' + lado + '-color', aOscuro(b, 0.1, 0.1)]);
      });
      if (props.length) cambios.push([n, props]);
    });
    cambios.forEach(function (x) {
      x[1].forEach(function (p) { x[0].style.setProperty(p[0], p[1], 'important'); });
    });
  }

  function crearMarco(c, permitirImagenes) {
    var limpio = c.html ? limpiarHtml(c.html) : null;
    var cuerpo = limpio != null ? limpio : '<pre>' + escaparHtml(c.text || '(Sin contenido)') + '</pre>';
    var csp = "default-src 'none'; style-src 'unsafe-inline'; img-src data:" + (permitirImagenes ? ' https:' : '') + "; font-src data:";
    var f = document.createElement('iframe');
    f.className = 'mc-marco';
    // Sin allow-scripts: ningún script del correo puede ejecutarse.
    f.setAttribute('sandbox', 'allow-same-origin allow-popups allow-popups-to-escape-sandbox');
    f.setAttribute('referrerpolicy', 'no-referrer');
    f.setAttribute('title', 'Contenido del correo');
    f.srcdoc =
      '<!DOCTYPE html><html><head><meta charset="utf-8">' +
      '<meta http-equiv="Content-Security-Policy" content="' + csp + '">' +
      '<meta name="referrer" content="no-referrer">' +
      '<style>' + ESTILO_MARCO + '</style></head><body>' + cuerpo + '</body></html>';
    f.style.visibility = 'hidden'; // hasta pasarlo a oscuro: sin destello blanco
    f.addEventListener('load', function () {
      try { oscurecerCorreo(f.contentDocument); } catch (e) { /* se queda con sus colores */ }
      f.style.visibility = '';
      ajustarAltura(f);
      try {
        Array.prototype.forEach.call(f.contentDocument.images, function (img) {
          img.addEventListener('load', function () { ajustarAltura(f); });
        });
      } catch (e) { /* nada */ }
    });
    return { iframe: f, remotas: tieneImagenesRemotas(limpio) };
  }

  var temporizadorResize = null;
  window.addEventListener('resize', function () {
    clearTimeout(temporizadorResize);
    temporizadorResize = setTimeout(function () {
      Array.prototype.forEach.call(document.querySelectorAll('.mc-marco'), ajustarAltura);
    }, 150);
  });

  // ---------------------------------------------------------------- navegación

  function leerRuta() {
    var partes = location.hash.replace(/^#\/?/, '').split('/');
    if (partes[0] === 'ajustes') return { vista: 'ajustes' };
    if (partes[0] === 'b' && partes[1]) {
      if (partes[2] === 'h' && partes[3]) {
        return { vista: 'hilo', bandeja: decodeURIComponent(partes[1]), hilo: decodeURIComponent(partes[3]) };
      }
      return { vista: 'lista', bandeja: decodeURIComponent(partes[1]), carpeta: partes[2] || 'inbox' };
    }
    return { vista: 'lista' };
  }

  function rutaLista() {
    return '#/b/' + enc(estado.bandeja.id) + '/' + estado.carpeta;
  }

  function buscarBandeja(id) {
    for (var i = 0; i < estado.bandejas.length; i++) if (estado.bandejas[i].id === id) return estado.bandejas[i];
    return null;
  }

  function mostrar(vista) {
    estado.vista = vista;
    var cuerpo = $('cuerpo');
    $('vistaHilo').hidden = vista !== 'hilo';
    $('vistaAjustes').hidden = vista !== 'ajustes';
    cuerpo.classList.toggle('con-hilo', vista === 'hilo');
    cuerpo.classList.toggle('en-ajustes', vista === 'ajustes');
    cuerpo.classList.toggle('sin-hilo', vista === 'lista');
    document.body.classList.toggle('v-hilo', vista === 'hilo');
    document.body.classList.toggle('v-ajustes', vista === 'ajustes');
  }

  function aplicarRuta() {
    var r = leerRuta();
    cerrarMenu();
    if (r.vista === 'ajustes') {
      mostrar('ajustes');
      pintarCarpetas();
      window.scrollTo(0, 0);
      cargarAjustes();
      return;
    }
    var bandeja = buscarBandeja(r.bandeja) || estado.bandeja || estado.bandejas[0];
    if (!bandeja) return;
    var cambioBandeja = !estado.bandeja || bandeja.id !== estado.bandeja.id;
    estado.bandeja = bandeja;
    try { localStorage.setItem('mc_bandeja', bandeja.id); } catch (e) { /* modo privado */ }
    $('selBandeja').value = bandeja.id;

    if (r.vista === 'hilo') {
      mostrar('hilo');
      window.scrollTo(0, 0);
      if (cambioBandeja || !estado.hilos.length) {
        estado.hilos = [];
        cargarLista(true);
      }
      abrirHilo(r.hilo);
    } else {
      var carpeta = CARPETAS.some(function (c) { return c.id === r.carpeta; }) ? r.carpeta : 'inbox';
      var cambioCarpeta = carpeta !== estado.carpeta;
      estado.carpeta = carpeta;
      if (cambioBandeja || cambioCarpeta) {
        estado.q = '';
        $('q').value = '';
        estado.hilos = [];
      }
      estado.hiloId = null;
      estado.vinoDeLista = false;
      mostrar('lista');
      cargarLista(true);
    }
    pintarCarpetas();
  }

  window.addEventListener('hashchange', aplicarRuta);

  // -------------------------------------------------------------- menú lateral

  function abrirMenu() {
    $('nav').classList.add('abierto');
    $('velo').hidden = false;
    $('btnMenu').setAttribute('aria-expanded', 'true');
  }
  function cerrarMenu() {
    $('nav').classList.remove('abierto');
    $('velo').hidden = true;
    $('btnMenu').setAttribute('aria-expanded', 'false');
  }

  function pintarSelector() {
    var sel = $('selBandeja');
    sel.replaceChildren();
    estado.bandejas.forEach(function (b) {
      sel.appendChild(el('option', { value: b.id, text: b.direccion }));
    });
    if (estado.bandeja) sel.value = estado.bandeja.id;
  }

  function pintarCarpetas() {
    var ul = $('carpetas');
    ul.replaceChildren();
    CARPETAS.forEach(function (c) {
      var activa = estado.vista !== 'ajustes' && c.id === estado.carpeta;
      var num = c.id === 'inbox' && estado.bandeja && estado.bandeja.no_leidos > 0
        ? el('span', { class: 'mc-num', text: String(estado.bandeja.no_leidos) }) : null;
      ul.appendChild(el('li', null, [
        el('button', {
          type: 'button',
          class: activa ? 'activa' : '',
          'aria-current': activa ? 'page' : null,
          onclick: function () {
            if (!estado.bandeja) return;
            var destino = '#/b/' + enc(estado.bandeja.id) + '/' + c.id;
            if (location.hash === destino) { cerrarMenu(); cargarLista(true); } else location.hash = destino;
          }
        }, [icono(c.icono), el('span', { text: c.nombre }), num])
      ]));
    });
  }

  function recargarBandejas() {
    return api('/bandejas').then(function (d) {
      estado.bandejas = d.bandejas || [];
      if (estado.bandeja) estado.bandeja = buscarBandeja(estado.bandeja.id) || estado.bandejas[0] || null;
      pintarSelector();
      pintarCarpetas();
    }).catch(function () { /* se mantiene lo anterior */ });
  }

  // ------------------------------------------------------------------- la lista

  function pintarEstadoLista(texto, esError) {
    var caja = $('estadoLista');
    caja.replaceChildren();
    if (!texto) return;
    caja.appendChild(el('div', { class: esError ? 'mc-vacio' : 'mc-cargando', text: texto }));
    if (esError) {
      caja.appendChild(el('div', { class: 'mc-mas' }, [
        el('button', { type: 'button', class: 'mc-btn', text: 'Reintentar', onclick: function () { cargarLista(true); } })
      ]));
    }
  }

  function cargarLista(reiniciar) {
    var b = estado.bandeja;
    if (!b) return;
    var token = ++estado.pedidoLista;
    if (reiniciar && !estado.hilos.length) {
      $('hilos').replaceChildren();
      pintarEstadoLista('Cargando…');
    }
    pintarTituloLista();
    var ultimo = estado.hilos[estado.hilos.length - 1];
    var params = 'bandeja=' + enc(b.id) + '&carpeta=' + enc(estado.carpeta) +
      (estado.q ? '&q=' + enc(estado.q) : '') +
      (!reiniciar && ultimo ? '&despues=' + enc(ultimo.id) : '');
    $('btnMas').disabled = true;
    api('/hilos?' + params).then(function (d) {
      if (token !== estado.pedidoLista) return;
      estado.hilos = reiniciar ? d.hilos : estado.hilos.concat(d.hilos);
      estado.hayMas = !!d.hay_mas;
      pintarLista();
    }).catch(function (e) {
      if (token !== estado.pedidoLista) return;
      if (estado.hilos.length) toast(e.message, true);
      else pintarEstadoLista(e.message, true);
    }).finally(function () {
      $('btnMas').disabled = false;
    });
  }

  function pintarTituloLista() {
    $('tituloCarpeta').textContent = estado.q ? 'Resultados' : nombreCarpeta(estado.carpeta);
    $('subLista').textContent = estado.q
      ? '«' + estado.q + '» en ' + nombreCarpeta(estado.carpeta) + '. Los correos de hace menos de un minuto pueden no aparecer todavía.'
      : (estado.bandeja ? estado.bandeja.direccion : '');
    $('q').placeholder = 'Buscar en ' + nombreCarpeta(estado.carpeta);
  }

  function pintarLista() {
    pintarTituloLista();
    var ul = $('hilos');
    ul.replaceChildren();
    estado.hilos.forEach(function (h) { ul.appendChild(itemHilo(h)); });
    if (!estado.hilos.length) {
      pintarEstadoLista(estado.q ? 'No hay resultados.' : 'No hay correos en ' + nombreCarpeta(estado.carpeta) + '.');
    } else {
      pintarEstadoLista('');
    }
    $('btnMas').hidden = !estado.hayMas;
  }

  function itemHilo(h) {
    var noLeido = !h.read;
    var de = estado.carpeta === 'sent'
      ? 'Para: ' + (h.to || []).map(nombreCorto).join(', ')
      : nombreCorto(h.from);
    var asunto = h.subject || '(Sin asunto)';
    var boton = el('button', {
      type: 'button',
      class: 'mc-item' + (noLeido ? ' no-leido' : '') + (h.id === estado.hiloId ? ' activo' : ''),
      'data-id': h.id,
      'aria-label': (noLeido ? 'No leído. ' : '') + (de || '') + '. ' + asunto,
      onclick: function () {
        estado.vinoDeLista = true;
        location.hash = '#/b/' + enc(estado.bandeja.id) + '/h/' + enc(h.id);
      }
    }, [
      el('span', { class: 'mc-punto', 'aria-hidden': 'true' }),
      el('span', { class: 'mc-de', text: de || '(Sin remitente)' }),
      el('span', { class: 'mc-fecha', text: fechaCorta(h.received_at) }),
      el('span', { class: 'mc-asunto' }, [
        h.has_attachment ? icono('i-clip') : null,
        el('span', { class: 'mc-asunto-texto', text: asunto }),
        h.email_count > 1 ? el('span', { class: 'mc-cuenta', text: String(h.email_count) }) : null
      ])
    ]);
    return el('li', null, [boton]);
  }

  function actualizarItem(id, cambios) {
    estado.hilos.forEach(function (h) { if (h.id === id) Object.assign(h, cambios); });
    if (estado.vista !== 'hilo' || window.matchMedia('(min-width: 1000px)').matches) pintarLista();
  }

  // ------------------------------------------------------------------- un hilo

  function abrirHilo(id) {
    estado.hiloId = id;
    var token = ++estado.pedidoHilo;
    $('hiloAsunto').textContent = '';
    $('hiloInfo').textContent = '';
    $('mensajes').replaceChildren(el('div', { class: 'mc-cargando', text: 'Cargando…' }));
    ['btnEntrada', 'btnArchivar', 'btnSpam', 'btnPapelera', 'btnNoLeido'].forEach(function (b) { $(b).hidden = true; });
    Array.prototype.forEach.call(document.querySelectorAll('.mc-item'), function (n) {
      n.classList.toggle('activo', n.getAttribute('data-id') === id);
    });
    api('/hilo?bandeja=' + enc(estado.bandeja.id) + '&id=' + enc(id)).then(function (d) {
      if (token !== estado.pedidoHilo) return;
      estado.hilo = d.hilo;
      estado.correos = d.correos || [];
      pintarHilo(d);
      if (d.hilo && !d.hilo.read) marcarLeido(true, true);
    }).catch(function (e) {
      if (token !== estado.pedidoHilo) return;
      $('mensajes').replaceChildren(
        el('div', { class: 'mc-vacio', text: e.message }),
        el('div', { class: 'mc-mas' }, [el('button', { type: 'button', class: 'mc-btn', text: 'Reintentar', onclick: function () { abrirHilo(id); } })])
      );
    });
  }

  function pintarHilo(d) {
    var h = d.hilo || {};
    $('hiloAsunto').textContent = h.subject || '(Sin asunto)';
    var n = estado.correos.length;
    $('hiloInfo').textContent = n + (n === 1 ? ' mensaje' : ' mensajes') + ' · ' + nombreCarpeta(h.folder) +
      (d.incompleto ? ' · Se muestran los primeros ' + n : '');

    var f = h.folder;
    $('btnEntrada').hidden = !(f === 'archive' || f === 'spam' || f === 'trash');
    var textoEntrada = f === 'spam' ? 'No es spam' : (f === 'trash' ? 'Restaurar' : 'A Entrada');
    $('btnEntrada').querySelector('.mc-txt').textContent = textoEntrada;
    $('btnEntrada').setAttribute('aria-label', textoEntrada === 'A Entrada' ? 'Mover a Entrada' : textoEntrada);
    $('btnEntrada').title = $('btnEntrada').getAttribute('aria-label');
    $('btnArchivar').hidden = !(f === 'inbox' || f === 'sent');
    $('btnSpam').hidden = !(f === 'inbox' || f === 'archive');
    $('btnPapelera').hidden = f === 'trash';
    $('btnNoLeido').hidden = false;

    var cont = $('mensajes');
    cont.replaceChildren();
    estado.correos.forEach(function (c) { cont.appendChild(tarjetaCorreo(c)); });
    if (!n) cont.appendChild(el('div', { class: 'mc-vacio', text: 'Esta conversación no tiene mensajes.' }));
  }

  function destinatariosTexto(c) {
    var partes = [];
    if (c.to && c.to.length) partes.push('Para: ' + c.to.join(', '));
    if (c.cc && c.cc.length) partes.push('CC: ' + c.cc.join(', '));
    if (c.bcc && c.bcc.length) partes.push('CCO: ' + c.bcc.join(', '));
    return partes.join(' · ');
  }

  function respuestaPara(c) {
    if (c.direction === 'outbound') return (c.to || []).slice();
    return (c.reply_to && c.reply_to.length ? c.reply_to : [c.from]).slice();
  }

  function respuestaTodos(c) {
    var propia = estado.bandeja ? estado.bandeja.direccion.toLowerCase() : '';
    var vistos = {};
    var lista = [];
    respuestaPara(c).concat(c.to || [], c.cc || []).forEach(function (x) {
      var a = direccion(x).toLowerCase();
      if (!a || a === propia || vistos[a]) return;
      vistos[a] = true;
      lista.push(x);
    });
    return lista;
  }

  function tarjetaCorreo(c) {
    var saliente = c.direction === 'outbound';
    var nombre = nombreCorto(c.from);
    var dir = direccion(c.from);
    var caja = el('article', { class: 'mc-mensaje' + (saliente ? ' saliente' : '') }, [
      el('div', { class: 'mc-mensaje-cab' }, [
        el('div', { class: 'mc-mensaje-de' }, [
          saliente ? 'Tú' : (nombre || dir || '(Sin remitente)'),
          saliente || (nombre && nombre !== dir) ? el('span', { class: 'mc-mensaje-dir', text: dir }) : null
        ]),
        el('div', { class: 'mc-mensaje-fecha', text: fechaLarga(c.received_at) }),
        el('div', { class: 'mc-mensaje-dest', text: destinatariosTexto(c) })
      ])
    ]);
    var marco = crearMarco(c, false);
    caja.appendChild(marco.iframe);

    if (marco.remotas) {
      var barra = el('div', { class: 'mc-imagenes' }, [
        el('span', { text: 'Imágenes remotas bloqueadas para proteger tu privacidad.' })
      ]);
      barra.appendChild(el('button', {
        type: 'button', class: 'mc-btn', onclick: function () {
          var nuevo = crearMarco(c, true);
          caja.replaceChild(nuevo.iframe, marco.iframe);
          marco = nuevo;
          barra.remove();
        }
      }, [icono('i-imagen'), 'Cargar imágenes']));
      caja.appendChild(barra);
    }

    if (c.attachments && c.attachments.length) {
      var adj = el('div', { class: 'mc-adjuntos' });
      c.attachments.forEach(function (a) {
        adj.appendChild(el('button', {
          type: 'button',
          class: 'mc-adjunto',
          title: 'Descargar ' + (a.filename || 'adjunto'),
          onclick: function () { abrirAdjunto(c.id, a.id, saliente); }
        }, [icono('i-clip'), el('span', { text: a.filename || 'adjunto' }), el('small', { text: tamano(a.size) })]));
      });
      caja.appendChild(adj);
    }

    var acciones = el('div', { class: 'mc-acciones' }, [
      el('button', { type: 'button', class: 'mc-btn', onclick: function () { abrirRedaccion('responder', c); } }, [icono('i-responder'), 'Responder'])
    ]);
    if (respuestaTodos(c).length > respuestaPara(c).length) {
      acciones.appendChild(el('button', {
        type: 'button', class: 'mc-btn', 'aria-label': 'Responder a todos', title: 'Responder a todos',
        onclick: function () { abrirRedaccion('responder_todos', c); }
      }, [icono('i-responder-todos'), 'A todos']));
    }
    acciones.appendChild(el('button', { type: 'button', class: 'mc-btn', onclick: function () { abrirRedaccion('reenviar', c); } }, [icono('i-reenviar'), 'Reenviar']));
    caja.appendChild(acciones);
    return caja;
  }

  // La pestaña se abre en el mismo clic (si no, el navegador la bloquea) y,
  // cuando llega el enlace temporal de descarga de Resend, se carga en ella.
  function abrirAdjunto(correoId, adjuntoId, saliente) {
    var w = null;
    try { w = window.open('', '_blank'); } catch (e) { w = null; }
    if (w) {
      try { w.opener = null; w.document.title = 'Descargando…'; } catch (e) { /* nada */ }
    }
    api('/adjunto?correo=' + enc(correoId) + '&id=' + enc(adjuntoId) + '&dir=' + (saliente ? 'outbound' : 'inbound'))
      .then(function (d) {
        if (!d || typeof d.url !== 'string' || !/^https:\/\//i.test(d.url)) {
          throw new ErrorPanel('Enlace de descarga inválido.', 502);
        }
        if (w && !w.closed) w.location.replace(d.url);
        else location.assign(d.url);
      })
      .catch(function (e) {
        if (w && !w.closed) w.close();
        toast(e.message, true);
      });
  }

  function volverALista() {
    if (estado.vinoDeLista && history.length > 1) {
      history.back();
    } else {
      location.replace(rutaLista());
    }
  }

  function cambiarHilo(datos, mensajeOk, volver) {
    var id = estado.hiloId;
    datos.bandeja = estado.bandeja.id;
    datos.id = id;
    return api('/hilo/estado', { metodo: 'POST', datos: datos }).then(function () {
      if (mensajeOk) toast(mensajeOk);
      // Si cambió de carpeta, ya no pertenece a la lista que se estaba viendo.
      if (datos.carpeta) estado.hilos = estado.hilos.filter(function (h) { return h.id !== id; });
      if (volver) volverALista();
      recargarBandejas();
    }).catch(function (e) { toast(e.message, true); });
  }

  function marcarLeido(leido, silencioso) {
    var id = estado.hiloId;
    return cambiarHilo({ leido: leido }, silencioso ? null : (leido ? 'Marcado como leído.' : 'Marcado como no leído.'), !leido)
      .then(function () {
        if (estado.hilo) estado.hilo.read = leido;
        actualizarItem(id, { read: leido });
      });
  }

  // ------------------------------------------------------------------- redactar

  function abrirRedaccion(modo, correo) {
    var r = { modo: modo, correo: correo || null, clave: nuevaClave() };
    estado.redaccion = r;
    $('redTitulo').textContent = TITULOS_REDACCION[modo];
    var esRespuesta = modo === 'responder' || modo === 'responder_todos';
    var para = $('redPara');
    para.readOnly = esRespuesta;
    para.value = esRespuesta ? (modo === 'responder' ? respuestaPara(correo) : respuestaTodos(correo)).join(', ') : '';
    $('redCc').value = '';
    $('redCco').value = '';
    var asunto = (correo && (correo.subject || (estado.hilo && estado.hilo.subject))) || '';
    if (modo === 'nuevo') $('redAsunto').value = '';
    else if (modo === 'reenviar') $('redAsunto').value = /^(fwd?|rv):/i.test(asunto) ? asunto : 'Fwd: ' + asunto;
    else $('redAsunto').value = /^re:/i.test(asunto) ? asunto : 'Re: ' + asunto;
    $('redMensaje').value = '';
    $('redFirma').checked = true;
    $('redCita').checked = true;
    $('redCitaLbl').hidden = !esRespuesta;
    var nota = $('redNota');
    if (esRespuesta) {
      nota.textContent = 'Resend envía la respuesta a ' + (modo === 'responder' ? 'esta dirección' : 'estas direcciones') +
        ' y la deja en el mismo hilo. Para sumar a alguien, usa CC o CCO.';
      nota.hidden = false;
    } else if (modo === 'reenviar') {
      nota.textContent = 'El mensaje original y sus adjuntos van incluidos debajo de lo que escribas.';
      nota.hidden = false;
    } else {
      nota.hidden = true;
    }
    $('btnEnviar').disabled = false;
    $('redactar').hidden = false;
    document.body.style.overflow = 'hidden';
    setTimeout(function () { (esRespuesta ? $('redMensaje') : para).focus(); }, 50);
  }

  function cerrarRedaccion(forzar) {
    if (!forzar && $('redMensaje').value.trim() && !window.confirm('¿Descartar este correo?')) return;
    $('redactar').hidden = true;
    document.body.style.overflow = '';
    estado.redaccion = null;
  }

  function enviarRedaccion(ev) {
    ev.preventDefault();
    var r = estado.redaccion;
    if (!r || !estado.bandeja) return;
    var c = r.correo;
    var datos = {
      bandeja: estado.bandeja.id,
      modo: r.modo,
      clave: r.clave,
      para: r.modo === 'nuevo' || r.modo === 'reenviar' ? $('redPara').value : '',
      cc: $('redCc').value,
      cco: $('redCco').value,
      asunto: $('redAsunto').value,
      mensaje: $('redMensaje').value,
      firma: $('redFirma').checked
    };
    if (!datos.mensaje.trim()) { toast('Escribe un mensaje.', true); $('redMensaje').focus(); return; }
    if (c) {
      datos.hilo = estado.hiloId;
      datos.correo = c.id;
      if ((r.modo === 'responder' || r.modo === 'responder_todos') && $('redCita').checked) {
        datos.cita = { encabezado: 'El ' + fechaLarga(c.received_at) + ', ' + (c.from || '') + ' escribió:', texto: textoPlano(c) };
      }
    }
    var boton = $('btnEnviar');
    boton.disabled = true;
    boton.lastChild.textContent = 'Enviando…';
    api('/enviar', { metodo: 'POST', datos: datos }).then(function () {
      toast('Enviado.');
      cerrarRedaccion(true);
      cargarUso();
      if (c && estado.vista === 'hilo' && estado.hiloId) abrirHilo(estado.hiloId);
      else if (estado.vista === 'lista') cargarLista(true);
    }).catch(function (e) {
      toast(e.message, true);
      // Si hubo respuesta del servidor, el envío no salió: la próxima vez es un intento nuevo.
      // Si se cortó la conexión, se reusa la misma clave para no enviarlo dos veces.
      if (e.estado !== 0) r.clave = nuevaClave();
    }).finally(function () {
      boton.disabled = false;
      boton.lastChild.textContent = 'Enviar';
    });
  }

  // ---------------------------------------------------------------------- uso

  function cargarUso() {
    return api('/uso').then(pintarUso).catch(function () {
      pintarUso({ fuente: 'ninguna', usados: null });
    });
  }

  function detalleUso(u) {
    if (u.fuente === 'api') {
      var base = u.limite == null
        ? 'Tu plan de Resend no tiene límite diario. Hoy: ' + u.usados + ' correos.'
        : 'Hoy van ' + u.usados + ' de ' + u.limite + ' correos del plan gratuito de Resend';
      return base + ' (' + u.enviados + ' enviados y ' + u.recibidos + ' recibidos). Se reinicia a las ' +
        horaColombia(u.reinicia) + ', hora de Colombia.';
    }
    if (u.fuente === 'cabecera') {
      return 'Dato aproximado: ' + u.usados + ' correos enviados hoy (no incluye los recibidos). Se reinicia a las ' +
        horaColombia(u.reinicia) + ', hora de Colombia.';
    }
    return 'Resend no informó el uso de hoy. Puedes verlo en resend.com/settings/usage.';
  }

  function pintarUso(u) {
    estado.uso = u;
    var pastilla = $('uso');
    var texto = u.usados == null ? 'Uso: —' : 'Hoy ' + u.usados + (u.limite ? '/' + u.limite : '');
    pastilla.replaceChildren(el('i'), el('span', { text: texto }));
    var pct = u.usados != null && u.limite ? u.usados / u.limite : 0;
    pastilla.classList.toggle('alerta', pct >= 0.7 && pct < 0.9);
    pastilla.classList.toggle('peligro', pct >= 0.9);
    pastilla.title = detalleUso(u);
    pastilla.setAttribute('aria-label', detalleUso(u));
    $('detalleUso').textContent = detalleUso(u);
  }

  // ------------------------------------------------------------------ ajustes

  function previaFirma() {
    var caja = $('previaFirma');
    caja.replaceChildren();
    var nombre = $('fNombre').value.trim();
    var cargo = $('fCargo').value.trim();
    var web = $('fWeb').value.trim();
    var wa = $('fWhatsapp').value.trim();
    caja.appendChild(el('div', { class: 'mc-previa-linea' }));
    if (nombre) caja.appendChild(el('div', { class: 'n', text: nombre }));
    if (cargo) caja.appendChild(el('div', { text: cargo }));
    caja.appendChild(el('div', { class: 'e', text: 'MOTOR ADVERTISING' }));
    var enlaces = [];
    if (web) enlaces.push(web.replace(/^https?:\/\//i, '').replace(/\/$/, ''));
    if (wa) enlaces.push(/^\+?[\d\s()-]{8,}$/.test(wa) ? wa : 'WhatsApp');
    if (enlaces.length) caja.appendChild(el('div', { class: 'l', text: enlaces.join('  ·  ') }));
  }

  function cargarAjustes() {
    if (estado.uso) $('detalleUso').textContent = detalleUso(estado.uso);
    var chk = $('chkAvisos');
    chk.disabled = true;
    api('/ajustes').then(function (d) {
      var f = d.firma || {};
      $('fNombre').value = f.nombre || '';
      $('fCargo').value = f.cargo || '';
      $('fWeb').value = f.web || '';
      $('fWhatsapp').value = f.whatsapp || '';
      previaFirma();
      chk.checked = d.avisos !== false;
      chk.disabled = false;
    }).catch(function (e) { toast(e.message, true); });
  }

  function cambiarAvisos() {
    var chk = $('chkAvisos');
    var activos = chk.checked;
    chk.disabled = true;
    api('/avisos', { metodo: 'POST', datos: { activos: activos } }).then(function (d) {
      chk.checked = !!d.avisos;
      toast(d.avisos ? 'Avisos a Gmail activados.' : 'Avisos a Gmail desactivados.');
    }).catch(function (e) {
      chk.checked = !activos;
      toast(e.message, true);
    }).finally(function () { chk.disabled = false; });
  }

  function guardarFirma(ev) {
    ev.preventDefault();
    var boton = $('btnGuardarFirma');
    boton.disabled = true;
    api('/firma', {
      metodo: 'POST',
      datos: { nombre: $('fNombre').value, cargo: $('fCargo').value, web: $('fWeb').value, whatsapp: $('fWhatsapp').value }
    }).then(function (d) {
      $('fWeb').value = d.firma.web || '';
      previaFirma();
      toast('Firma guardada.');
    }).catch(function (e) { toast(e.message, true); }).finally(function () { boton.disabled = false; });
  }

  // ------------------------------------------------------------------- inicio

  function enlazar() {
    $('btnMenu').addEventListener('click', function () {
      if ($('nav').classList.contains('abierto')) cerrarMenu(); else abrirMenu();
    });
    $('velo').addEventListener('click', cerrarMenu);
    $('lnkAjustes').addEventListener('click', cerrarMenu);
    $('selBandeja').addEventListener('change', function () {
      location.hash = '#/b/' + enc(this.value) + '/inbox';
    });
    // Cierra la sesión del sitio (la misma de Google con la que se entra aquí).
    // Si Supabase no responde, igual se borra la sesión guardada en este navegador.
    $('btnSalir').addEventListener('click', function () {
      this.disabled = true;
      var borrarLocal = function () {
        try { localStorage.removeItem('sb-seeaexvmdvmlbbezuosm-auth-token'); } catch (e) { /* nada */ }
      };
      sb.auth.signOut().then(function (r) { if (r && r.error) borrarLocal(); }, borrarLocal)
        .then(function () { location.replace('/'); });
    });
    $('accesoReintentar').addEventListener('click', function () { location.reload(); });
    $('chkAvisos').addEventListener('change', cambiarAvisos);
    $('formBuscar').addEventListener('submit', function (ev) {
      ev.preventDefault();
      estado.q = $('q').value.trim();
      estado.hilos = [];
      if (estado.vista !== 'lista') location.hash = rutaLista();
      else cargarLista(true);
    });
    $('q').addEventListener('search', function () {
      if (!this.value && estado.q) { estado.q = ''; estado.hilos = []; cargarLista(true); }
    });
    $('btnRecargar').addEventListener('click', function () { cargarLista(true); recargarBandejas(); cargarUso(); });
    $('btnMas').addEventListener('click', function () { cargarLista(false); });
    $('btnVolver').addEventListener('click', volverALista);
    $('btnArchivar').addEventListener('click', function () { cambiarHilo({ carpeta: 'archive' }, 'Archivado.', true); });
    $('btnSpam').addEventListener('click', function () { cambiarHilo({ carpeta: 'spam' }, 'Marcado como spam.', true); });
    $('btnPapelera').addEventListener('click', function () { cambiarHilo({ carpeta: 'trash' }, 'Enviado a la papelera.', true); });
    $('btnEntrada').addEventListener('click', function () { cambiarHilo({ carpeta: 'inbox' }, 'Movido a Entrada.', true); });
    $('btnNoLeido').addEventListener('click', function () { marcarLeido(false, false); });
    $('fab').addEventListener('click', function () { abrirRedaccion('nuevo', null); });
    $('btnCerrarRed').addEventListener('click', function () { cerrarRedaccion(false); });
    $('btnDescartar').addEventListener('click', function () { cerrarRedaccion(false); });
    $('formRed').addEventListener('submit', enviarRedaccion);
    $('formFirma').addEventListener('submit', guardarFirma);
    ['fNombre', 'fCargo', 'fWeb', 'fWhatsapp'].forEach(function (id) { $(id).addEventListener('input', previaFirma); });
    $('uso').addEventListener('click', function () { if (estado.uso) toast(detalleUso(estado.uso)); });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') {
        if (!$('redactar').hidden) cerrarRedaccion(false);
        else cerrarMenu();
      }
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState !== 'visible' || !estado.bandeja || estado.bloqueado) return;
      cargarUso();
      recargarBandejas();
      if (estado.vista === 'lista') cargarLista(true);
    });
  }

  function iniciar() {
    if (location.search) history.replaceState(null, '', '/admin/correo/' + location.hash);
    enlazar();
    if (!sb) {
      mostrarAcceso('error', 'No se pudo cargar el inicio de sesión. Recarga la página.');
      return;
    }
    // Si se cierra la sesión en otra pestaña del sitio, el correo deja de verse aquí.
    sb.auth.onAuthStateChange(function (evento) {
      if (evento === 'SIGNED_OUT') {
        $('mensajes').replaceChildren();
        $('hilos').replaceChildren();
        mostrarAcceso('sin-sesion');
      }
    });
    if (!window.DOMPurify) {
      toast('No se pudo cargar el limpiador de HTML; los correos se mostrarán como texto.', true);
    }
    api('/bandejas').then(function (d) {
      cargarUso();
      estado.bandejas = d.bandejas || [];
      pintarSelector();
      if (!estado.bandejas.length) {
        mostrar('lista');
        $('tituloCarpeta').textContent = 'Sin bandejas';
        pintarEstadoLista('Todavía no hay bandejas en Resend. Crea comercial@motoradvertising.co en Resend → Inboxes y recarga.');
        return;
      }
      var ruta = leerRuta();
      if (ruta.vista !== 'ajustes' && !ruta.bandeja) {
        var guardada = null;
        try { guardada = localStorage.getItem('mc_bandeja'); } catch (e) { /* nada */ }
        var b = buscarBandeja(guardada) || estado.bandejas[0];
        location.replace('#/b/' + enc(b.id) + '/inbox'); // dispara hashchange → aplicarRuta
      } else {
        aplicarRuta();
      }
    }).catch(function (e) {
      if (e.estado === 401 || e.estado === 403) return;
      pintarEstadoLista(e.message, true);
      $('estadoLista').querySelector('button').onclick = function () { location.reload(); };
    });
  }

  iniciar();
})();
