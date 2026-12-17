/* Applied before first paint to avoid any theme flash. */
(function () {
  try {
    var pref = localStorage.getItem("tb-theme") || "system";
    var dark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    var resolved = pref === "dark" || (pref === "system" && dark) ? "dark" : "light";
    var el = document.documentElement;
    el.setAttribute("data-theme", resolved);
    el.setAttribute("data-theme-pref", pref);
    el.style.colorScheme = resolved;
  } catch (e) {
    document.documentElement.setAttribute("data-theme", "light");
  }
})();
