// Tema antes de pintar: claro salvo que se haya elegido oscuro
try { document.documentElement.classList.add(localStorage.getItem("investiando_theme") === "dark" ? "dark" : "light"); }
catch (e) { document.documentElement.classList.add("light"); }
