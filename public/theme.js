// Aplica o tema salvo antes da interface aparecer (evita piscar). Padrão: claro.
(function () {
  var KEY = 'gestaoAguaTema';
  function read() { try { var v = window.localStorage.getItem(KEY); return v === 'dark' ? 'dark' : 'light'; } catch (_) { return 'light'; } }
  function apply(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0f1a22' : '#1684b4');
  }
  window.AppTheme = {
    get: function () { return document.documentElement.getAttribute('data-theme') || read(); },
    set: function (theme) { theme = theme === 'dark' ? 'dark' : 'light'; try { window.localStorage.setItem(KEY, theme); } catch (_) {} apply(theme); }
  };
  apply(read());
})();
