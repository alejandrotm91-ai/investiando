// Tema antes de pintar: claro salvo que se haya elegido oscuro
try { document.documentElement.classList.add(localStorage.getItem("investiando_theme") === "dark" ? "dark" : "light"); }
catch (e) { document.documentElement.classList.add("light"); }

// Durante unos segundos tras publicar una versión puede faltar un archivo (o la pestaña pedir uno de la
// versión anterior): se recarga hasta 3 veces por minuto. true = hay una recarga en camino.
var reloadPlanned = false;
window.reloadForUpdate = function () {
  if (reloadPlanned) return true;
  try {
    var key = "investiando_reloads", now = Date.now();
    var recent = JSON.parse(sessionStorage.getItem(key) || "[]").filter(function (t) { return now - t < 60000; });
    if (recent.length >= 3) return false;
    sessionStorage.setItem(key, JSON.stringify(recent.concat(now)));
    reloadPlanned = true;
    setTimeout(function () { location.reload(); }, recent.length ? 5000 : 1500);
    return true;
  } catch (err) { return false; }
};
addEventListener("error", function (e) {
  var t = e.target, url = t && (t.src || t.href);
  if (url && (t.tagName === "SCRIPT" || t.tagName === "LINK") && url.indexOf(location.origin + "/static/") === 0) window.reloadForUpdate();
}, true);
