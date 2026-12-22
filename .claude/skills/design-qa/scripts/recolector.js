// design-qa · se inyecta en la página y lee lo que el navegador dibujó. No hace clic, no escribe ni envía nada.
// Los textos salen enmascarados (letras → x, dígitos → 0): las pantallas muestran datos personales de clientes.
// Adaptado de collect_snapshot.js (alirezarezvani/claude-skills, MIT; ver LICENSE).
(() => {
  const INTERACTIVOS =
    'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="checkbox"], ' +
    '[role="switch"], [role="tab"], [role="menuitem"], [role="option"], [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';
  const ESTILOS_FOCO = ["outlineStyle", "outlineWidth", "outlineColor", "boxShadow", "borderColor", "backgroundColor", "textDecorationLine", "color"];

  const enmascarar = (t) => t.trim().replace(/\s+/g, " ").slice(0, 40).replace(/\p{L}/gu, "x").replace(/\d/g, "0");

  // El navegador convierte cualquier formato (Tailwind 4 usa oklab y color-mix) a RGBA al pintar un píxel.
  const lienzo = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  const colores = new Map();
  function leerColor(c) {
    if (!colores.has(c)) {
      lienzo.clearRect(0, 0, 1, 1);
      lienzo.fillStyle = c;
      lienzo.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = lienzo.getImageData(0, 0, 1, 1).data;
      colores.set(c, { r, g, b, a: a / 255 });
    }
    return colores.get(c);
  }

  const premultiplicar = (c) => ({ r: c.r * c.a, g: c.g * c.a, b: c.b * c.a, a: c.a });
  const sobre = (s, d) => ({ r: s.r + d.r * (1 - s.a), g: s.g + d.g * (1 - s.a), b: s.b + d.b * (1 - s.a), a: s.a + d.a * (1 - s.a) });
  /** Color que se ve en un elemento: texto (opcional) sobre cada fondo, con la opacidad de cada ancestro, sobre blanco. */
  function colorVisible(el, texto) {
    let acumulado = texto ? premultiplicar(texto) : { r: 0, g: 0, b: 0, a: 0 };
    for (let n = el; n; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.backgroundImage !== "none") return null;
      acumulado = sobre(acumulado, premultiplicar(leerColor(s.backgroundColor)));
      const o = parseFloat(s.opacity);
      acumulado = { r: acumulado.r * o, g: acumulado.g * o, b: acumulado.b * o, a: acumulado.a * o };
    }
    const { r, g, b } = sobre(acumulado, { r: 255, g: 255, b: 255, a: 1 });
    return [r, g, b].map(Math.round);
  }

  function nombreAccesible(el) {
    const ids = el.getAttribute("aria-labelledby");
    if (ids) return ids.split(/\s+/).map((i) => document.getElementById(i)?.textContent ?? "").join(" ");
    const imagen = el.querySelector("img[alt], svg[aria-label], [aria-label]");
    return el.getAttribute("aria-label") || [...(el.labels ?? [])].map((l) => l.textContent).join(" ") || (el.matches("select, textarea") ? "" : el.textContent)
      || imagen?.getAttribute("alt") || imagen?.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("placeholder") || (el.matches('input[type="submit"]') ? el.value : "") || "";
  }

  function selector(el) {
    const partes = [];
    for (let n = el; n && partes.length < 5; n = n.parentElement) {
      const hermanos = n.parentElement ? [...n.parentElement.children].filter((x) => x.tagName === n.tagName) : [];
      const nombre = n.getAttribute("name");
      partes.unshift(n.tagName.toLowerCase() + (nombre ? `[name="${nombre}"]` : hermanos.length > 1 ? `:nth-of-type(${hermanos.indexOf(n) + 1})` : ""));
      if (nombre) break;
    }
    return partes.join(" > ");
  }

  const estilosFoco = (el) => { const s = getComputedStyle(el); return Object.fromEntries(ESTILOS_FOCO.map((k) => [k, s[k]])); };

  const elementos = new Map();
  window.designQaRecolectar = () => {
    document.activeElement?.blur?.();
    const interactivos = new Set(document.querySelectorAll(INTERACTIVOS));
    const textoPropio = (el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(" ").trim();
    const todos = [...document.body.querySelectorAll("*")].filter((el) => (interactivos.has(el) || textoPropio(el)) && !el.matches("script, style, option, optgroup, noscript"));
    const salida = [];
    for (const el of todos) {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      // 1×1 es el texto solo para lectores de pantalla (sr-only).
      if (r.width <= 1 || r.height <= 1 || s.visibility === "hidden") continue;
      const texto = textoPropio(el);
      const fondo = colorVisible(el);
      const cortado = (el.scrollWidth > el.clientWidth + 1 && /hidden|clip/.test(s.overflowX)) || (el.scrollHeight > el.clientHeight + 1 && /hidden|clip/.test(s.overflowY));
      elementos.set(el, salida.length);
      salida.push({
        id: selector(el), etiqueta: el.tagName.toLowerCase(), interactivo: interactivos.has(el), nombre: interactivos.has(el) ? enmascarar(nombreAccesible(el)) : "",
        texto: enmascarar(texto), decorativo: !!el.closest('[aria-hidden="true"]'), inactivo: el.matches(":disabled") || el.getAttribute("aria-disabled") === "true",
        radio: el.matches('input[type="radio"]'),
        caja: { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height },
        color: fondo && colorVisible(el, leerColor(s.color)), fondo, tamano: parseFloat(s.fontSize), peso: parseInt(s.fontWeight, 10) || 400,
        cortado: cortado && !!texto, puntos: s.textOverflow === "ellipsis" || parseInt(s.webkitLineClamp, 10) > 0,
        enTexto: el.matches("a") && getComputedStyle(el.parentElement).display.match(/^(block|inline|list-item|table-cell)$/) !== null && textoPropio(el.parentElement).length > 20,
        reposo: estilosFoco(el),
      });
    }
    return { ruta: location.pathname, ancho: innerWidth, anchoPagina: document.documentElement.scrollWidth, anchoVisible: document.documentElement.clientWidth, elementos: salida };
  };

  /** Elemento que tiene el foco real del teclado. */
  window.designQaFoco = () => {
    const el = document.activeElement;
    if (!el || el === document.body) return null;
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const puntos = [[r.left + r.width / 2, r.top + r.height / 2], [r.left + 2, r.top + 2], [r.right - 2, r.bottom - 2]].filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight);
    const seVe = puntos.some(([x, y]) => { const t = document.elementFromPoint(x, y); return t && (el.contains(t) || t.contains(el)); });
    return {
      indice: elementos.get(el) ?? -1, contorno: (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== "none",
      estilos: estilosFoco(el), tapado: puntos.length > 0 && !seVe,
    };
  };
})();
