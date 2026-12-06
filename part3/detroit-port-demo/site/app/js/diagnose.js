// Classic script, loaded before the modules: if the page fails to start, say why on screen
// so one screenshot from the failing browser is enough. Shown only when the link carries ?diagnose=1.
(function () {
  var lines = [];
  var box = null;
  var SLOW_MS = 20000;
  var WANTED = /[?&]diagnose=1/.test(location.search);

  function webgl() {
    try {
      var c = document.createElement('canvas');
      var gl = c.getContext('webgl2');
      if (!gl) return 'webgl2: NOT AVAILABLE (webgl1: ' + (c.getContext('webgl') ? 'yes' : 'no') + ')';
      var ext = gl.getExtension('WEBGL_debug_renderer_info');
      return 'webgl2: ok, ' + (ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'renderer hidden');
    } catch (e) { return 'webgl2: error ' + e.message; }
  }

  function show() {
    if (!document.body || !WANTED) return;
    if (!box) {
      box = document.createElement('pre');
      box.id = 'diagnose';
      box.style.cssText = 'position:fixed;left:50%;top:76px;transform:translateX(-50%);z-index:99999;max-width:min(900px,90vw);max-height:60vh;overflow:auto;'
        + 'margin:0;padding:10px 12px;background:#12203f;color:#fff;font:12px/1.45 ui-monospace,Menlo,monospace;'
        + 'white-space:pre-wrap;border:2px solid #d8a02a;border-radius:4px;user-select:text;-webkit-user-select:text';
      document.body.appendChild(box);
    }
    box.textContent = ['PAGE DIAGNOSTICS (send a screenshot of this box)', navigator.userAgent, webgl(), '']
      .concat(lines).join('\n');
  }

  function note(text) {
    lines.push(new Date().toISOString().slice(11, 19) + '  ' + text);
    if (document.body) show(); else document.addEventListener('DOMContentLoaded', show);
  }

  window.addEventListener('error', function (e) {
    var t = e.target;
    if (t && t !== window && (t.src || t.href)) note('FAILED TO LOAD ' + (t.src || t.href));
    else note('ERROR ' + e.message + (e.filename ? '  @ ' + e.filename.split('/').slice(-2).join('/') + ':' + e.lineno : ''));
  }, true);
  window.addEventListener('unhandledrejection', function (e) {
    var r = e.reason;
    note('REJECTED ' + (r && (r.stack || r.message) || String(r)).slice(0, 600));
  });
  ['error', 'warn'].forEach(function (level) {
    var original = console[level];
    console[level] = function () {
      try { note('console.' + level + ' ' + Array.prototype.map.call(arguments, function (a) { return a && a.message || String(a); }).join(' ').slice(0, 400)); } catch (e) { /* keep logging */ }
      return original.apply(console, arguments);
    };
  });

  function canvases() {
    return Array.prototype.map.call(document.querySelectorAll('canvas'), function (c) {
      var gl = null;
      try { gl = c.getContext('webgl2'); } catch (e) { /* a 2D canvas */ }
      return (c.id || c.className || 'canvas') + ' ' + c.width + 'x' + c.height + (gl ? (gl.isContextLost() ? ' 3D CONTEXT LOST' : ' 3D ok') : ' 2D');
    }).join(' | ') || 'no canvas on the page';
  }

  document.addEventListener('webglcontextlost', function () { note('WEBGL CONTEXT LOST (the browser dropped the 3D view)'); }, true);

  window.addEventListener('DOMContentLoaded', function () {
    if (/[?&]diagnose=1/.test(location.search)) note('diagnostics requested');
    if (/[?&]diagnose=1/.test(location.search)) {
      var frames = 0;
      (function tick() { frames += 1; requestAnimationFrame(tick); })();
      setTimeout(function () { note('after 8 s: ' + frames + ' browser frames; ' + canvases()); }, 8000);
    }
    setTimeout(function () {
      var loading = document.getElementById('loading');
      if (loading && getComputedStyle(loading).display !== 'none' && loading.offsetParent !== null) {
        note('STILL LOADING after ' + SLOW_MS / 1000 + ' s, no error reported');
      }
    }, SLOW_MS);
  });
})();
