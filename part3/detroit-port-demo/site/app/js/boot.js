// Classic script. The local server sends no cache headers, so a browser can keep an old copy of one module
// beside new copies of the others and the page breaks. Before starting, ask the server about every module
// the page imports (a cheap "changed since?" check), then start main.js.
(function () {
  var ENTRY = new URL('js/main.js', document.baseURI).href;
  var IMPORT = /(?:from\s*|import\s*\(\s*|import\s+)['"](\.{1,2}\/[^'"]+)['"]/g;
  var seen = new Set();

  function refresh(url) {
    if (seen.has(url)) return Promise.resolve();
    seen.add(url);
    return fetch(url, { cache: 'no-cache' })
      .then(function (r) { return r.ok ? r.text() : ''; })
      .then(function (text) {
        var next = [];
        var m;
        IMPORT.lastIndex = 0;
        while ((m = IMPORT.exec(text))) next.push(new URL(m[1], url).href);
        return Promise.all(next.map(refresh));
      })
      .catch(function () { /* offline or blocked: start with whatever the browser has */ });
  }

  var styles = Array.prototype.map.call(document.querySelectorAll('link[rel=stylesheet]'), function (l) {
    return fetch(l.href, { cache: 'no-cache' }).catch(function () {});
  });

  Promise.all([refresh(ENTRY)].concat(styles)).then(function () { return import(ENTRY); });
})();
