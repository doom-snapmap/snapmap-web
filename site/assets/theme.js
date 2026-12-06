/* Apply saved color scheme before first paint; when unset, CSS follows prefers-color-scheme. */
(function () {
  try {
    var saved = localStorage.getItem("sp_theme");
    if (saved === "light" || saved === "dark") {
      document.documentElement.dataset.theme = saved;
    }
  } catch (_) {}
})();
