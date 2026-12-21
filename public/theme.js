// Tema antes de pintar: claro salvo que se haya elegido oscuro
try { document.documentElement.classList.add(localStorage.getItem("investiando_theme") === "dark" ? "dark" : "light"); }
catch (e) { document.documentElement.classList.add("light"); }

// Durante unos segundos tras publicar una versión puede faltar un archivo: se recarga (una vez por minuto)
addEventListener("error", function (e) {
  var t = e.target, url = t && (t.src || t.href);
  if (!url || (t.tagName !== "SCRIPT" && t.tagName !== "LINK") || url.indexOf(location.origin + "/static/") !== 0) return;
  try {
    var key = "investiando_reloaded_at";
    if (Date.now() - Number(sessionStorage.getItem(key) || 0) < 60000) return;
    sessionStorage.setItem(key, String(Date.now()));
    setTimeout(function () { location.reload(); }, 3000);
  } catch (err) {}
}, true);
