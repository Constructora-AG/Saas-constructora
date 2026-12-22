// design-qa · paso 3: abre una pantalla en Chromium, la recorre con la tecla Tab y mide contraste, foco, tamaño y ajuste.
//
//   node .claude/skills/design-qa/scripts/revisar-pantalla.mjs /cartera            (con dev-demo.mjs corriendo)
//   node --env-file=.env.pruebas .claude/skills/design-qa/scripts/revisar-pantalla.mjs /cartera --ingresar
//
// Opciones: --ancho 320 (por defecto 320 y 1280), --puerto 3000, --espera 2500, --ingresar, --excepciones archivo.json
// Necesita «node .claude/skills/design-qa/scripts/dev-demo.mjs» (o «npm run dev») corriendo y Chromium (o CHROMIUM=/ruta). Solo abre localhost y, salvo el ingreso, bloquea todo lo
// que no sea lectura. No guarda archivos: las pantallas muestran datos de clientes. Termina en 1 si algo bloquea, 2 si no pudo revisar.
// Adaptado de capture_snapshot.mjs y rendered_audit.py (alirezarezvani/claude-skills, MIT; ver LICENSE).
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

const CARPETA = path.dirname(import.meta.dirname);
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const salir = (mensaje) => { throw Object.assign(new Error(mensaje), { previsto: true }); };

// ───────────── Reglas (WCAG 2.2 AA) ─────────────

const MINIMO = 24;
const luminancia = (c) => {
  const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contraste = (a, b) => {
  const [claro, oscuro] = [luminancia(a), luminancia(b)].sort((x, y) => y - x);
  return (claro + 0.05) / (oscuro + 0.05);
};
const pequeno = (e) => e.caja.w < MINIMO || e.caja.h < MINIMO;
const centro = ({ caja: c }) => [c.x + c.w / 2, c.y + c.h / 2];
/** Excepción de espaciado (2.5.8): un círculo de 24 px en el centro no toca otro control. */
function conEspacio(e, controles) {
  const [x, y] = centro(e);
  return controles.every((o) => {
    if (o === e) return true;
    if (pequeno(o)) return Math.hypot(x - centro(o)[0], y - centro(o)[1]) >= MINIMO;
    const dx = Math.max(o.caja.x - x, 0, x - (o.caja.x + o.caja.w));
    const dy = Math.max(o.caja.y - y, 0, y - (o.caja.y + o.caja.h));
    return Math.hypot(dx, dy) >= MINIMO / 2;
  });
}

function auditar(p, excepciones) {
  const hallazgos = [];
  const anotar = (id, clave, gravedad, mensaje) => {
    if (!excepciones.some((x) => x.ruta === p.ruta && x.id === id && x.clave === clave)) hallazgos.push({ id, clave, gravedad, mensaje });
  };
  const sobra = p.anchoPagina - p.anchoVisible;
  if (sobra > 1) {
    const culpable = p.elementos.filter((e) => e.caja.x + e.caja.w > p.anchoVisible + 1).sort((a, b) => b.caja.x + b.caja.w - (a.caja.x + a.caja.w))[0];
    anotar("página", "DESPLAZAMIENTO_HORIZONTAL", p.ancho <= 320 ? "BLOQUEA" : "REVISAR", `La página se desborda ${sobra}px. Lo más ancho: ${culpable?.id ?? "sin identificar"}`);
  }
  const controles = p.elementos.filter((e) => e.interactivo && !e.inactivo);
  for (const e of p.elementos) {
    if (e.texto && !e.decorativo && !e.inactivo) {
      if (!e.fondo) anotar(e.id, "CONTRASTE_SIN_MEDIR", "AVISO", "Texto sobre imagen o degradado: revíselo a ojo.");
      else {
        const exigido = e.tamano >= 24 || (e.tamano >= 18.66 && e.peso >= 700) ? 3 : 4.5;
        const medido = contraste(e.color, e.fondo);
        if (medido < exigido) anotar(e.id, "CONTRASTE", "BLOQUEA", `${medido.toFixed(2)}:1 y necesita ${exigido}:1 (rgb ${e.color} sobre rgb ${e.fondo}, ${e.tamano}px)`);
      }
    }
    if (e.cortado) anotar(e.id, e.puntos ? "TEXTO_RECORTADO" : "TEXTO_CORTADO", e.puntos ? "AVISO" : "REVISAR", e.puntos ? "Termina en puntos suspensivos: confirme que se pueda leer completo." : "El texto se corta sin indicarlo.");
    if (!controles.includes(e)) continue;
    if (!e.nombre.trim()) anotar(e.id, "SIN_NOMBRE", "BLOQUEA", `<${e.etiqueta}> sin nombre para lectores de pantalla: agregue <label>, texto o aria-label.`);
    if (pequeno(e) && !e.enTexto && !conEspacio(e, controles)) anotar(e.id, "CONTROL_PEQUENO", "BLOQUEA", `Mide ${Math.round(e.caja.w)}×${Math.round(e.caja.h)}px y está muy cerca de otro. Mínimo 24×24.`);
    if (!e.foco) {
      // Con Tab se entra a un solo botón de cada grupo de radio; los demás se recorren con las flechas.
      if (!e.radio) anotar(e.id, p.recorridoCompleto ? "SIN_TECLADO" : "FOCO_SIN_COMPROBAR", p.recorridoCompleto ? "REVISAR" : "AVISO", p.recorridoCompleto ? "No se llega con la tecla Tab." : "El recorrido terminó antes de llegar aquí.");
      continue;
    }
    if (!e.foco.visible) anotar(e.id, "FOCO_INVISIBLE", "BLOQUEA", "No se nota cuándo tiene el foco.");
    if (e.foco.tapado) anotar(e.id, "FOCO_TAPADO", "BLOQUEA", "Al recibir el foco queda tapado por otro elemento.");
  }
  return hallazgos;
}

// ───────────── Navegador ─────────────

function buscarChromium() {
  const opciones = [process.env.CHROMIUM, "chromium", "chromium-browser", "google-chrome", "google-chrome-stable"].filter(Boolean);
  return opciones.find((c) => spawnSync(c, ["--version"], { stdio: "ignore" }).status === 0) ?? salir("No se encontró Chromium. Instálelo o indique su ruta en la variable CHROMIUM.");
}

async function abrirNavegador(perfil) {
  const proceso = spawn(buscarChromium(), ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${perfil}`, "--no-first-run", "about:blank"], { stdio: "ignore" });
  const archivo = path.join(perfil, "DevToolsActivePort");
  for (let i = 0; i < 100 && !(existsSync(archivo) && readFileSync(archivo, "utf8").includes("\n")); i++) await esperar(100);
  if (!existsSync(archivo)) { proceso.kill(); salir("Chromium no arrancó."); }
  const puerto = readFileSync(archivo, "utf8").split("\n")[0];
  const pagina = (await (await fetch(`http://127.0.0.1:${puerto}/json`)).json()).find((t) => t.type === "page");
  const ws = new WebSocket(pagina.webSocketDebuggerUrl);
  await new Promise((listo, fallo) => { ws.onopen = listo; ws.onerror = fallo; });
  const pendientes = new Map();
  const oyentes = new Map();
  let n = 0;
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id) { pendientes.get(d.id)?.(d); pendientes.delete(d.id); } else oyentes.get(d.method)?.(d.params);
  };
  const orden = (method, params = {}) => new Promise((listo, fallo) => {
    pendientes.set(++n, (d) => (d.error ? fallo(new Error(`${method}: ${d.error.message}`)) : listo(d.result)));
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  const evaluar = async (expression) => {
    const r = await orden("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "Error en la página");
    return r.result.value;
  };
  /** Cierre ordenado: si solo se mata el proceso, sus hijos siguen escribiendo en el perfil temporal. */
  const cerrar = async () => {
    const terminado = new Promise((r) => (proceso.exitCode !== null ? r() : proceso.once("exit", r)));
    orden("Browser.close").catch(() => {});
    await Promise.race([terminado, esperar(5000).then(() => proceso.kill("SIGKILL"))]);
  };
  return { orden, evaluar, al: (evento, f) => oyentes.set(evento, f), cerrar };
}

async function hasta(condicion, ms) {
  for (const fin = Date.now() + ms; Date.now() < fin; await esperar(250)) if (await condicion().catch(() => false)) return true;
  return false;
}

async function ir(nav, url, espera) {
  const r = await nav.orden("Page.navigate", { url });
  if (r.errorText) salir(`No se pudo abrir ${url} (${r.errorText}). ¿Está corriendo dev-demo.mjs o «npm run dev»?`);
  await hasta(() => nav.evaluar("document.readyState === 'complete'"), 60_000);
  await esperar(espera);
}

async function ingresar(nav, base, espera) {
  const { PRUEBAS_CORREO: correo, PRUEBAS_CONTRASENA: contrasena } = process.env;
  if (!correo || !contrasena) salir("--ingresar necesita PRUEBAS_CORREO y PRUEBAS_CONTRASENA: use node --env-file=.env.pruebas");
  await ir(nav, `${base}/login`, espera);
  // En modo demo /login redirige al inicio: no hay sesión que abrir.
  if (await nav.evaluar("location.pathname !== '/login'")) return;
  // El formulario de app/login/page.tsx no usa atributos name: se ubica por tipo de campo.
  await nav.evaluar(`(() => {
    for (const [tipo, v] of ${JSON.stringify([["email", correo], ["password", contrasena]])}) {
      const c = document.querySelector('form input[type="' + tipo + '"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(c, v);
      c.dispatchEvent(new Event("input", { bubbles: true }));
    }
    document.querySelector('form button[type="submit"]').click();
  })()`);
  if (!(await hasta(() => nav.evaluar("location.pathname !== '/login'"), 60_000))) salir("No se pudo ingresar con el usuario de pruebas (credenciales, correo sin confirmar o cuenta desactivada).");
}

async function revisar(nav, url, ancho, espera) {
  await nav.orden("Emulation.setDeviceMetricsOverride", { width: ancho, height: 900, deviceScaleFactor: 1, mobile: false });
  await ir(nav, url, espera);
  await nav.evaluar(readFileSync(path.join(import.meta.dirname, "recolector.js"), "utf8"));
  const pantalla = await nav.evaluar("designQaRecolectar()");
  if (pantalla.ruta !== new URL(url).pathname) salir(`La página redirigió a ${pantalla.ruta}. Si pide sesión, use dev-demo.mjs o --ingresar; si ya lo usa, el usuario no tiene el módulo.`);
  const vistos = new Set();
  for (let i = 0; i < pantalla.elementos.length + 20; i++) {
    for (const type of ["rawKeyDown", "keyUp"]) await nav.orden("Input.dispatchKeyEvent", { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    const f = await nav.evaluar("new Promise((r) => requestAnimationFrame(() => r(designQaFoco())))");
    if (!f || f.indice < 0) continue;
    if (vistos.has(f.indice)) { pantalla.recorridoCompleto = true; break; }
    vistos.add(f.indice);
    const e = pantalla.elementos[f.indice];
    e.foco = { visible: f.contorno || Object.keys(f.estilos).some((k) => f.estilos[k] !== e.reposo[k]), tapado: f.tapado };
  }
  return { ...pantalla, alcanzados: vistos.size };
}

// ───────────── Programa ─────────────

function leerExcepciones(archivo) {
  if (!existsSync(archivo)) return [];
  const lista = JSON.parse(readFileSync(archivo, "utf8"));
  const mala = lista.find((x) => !x.ruta || !x.id || !x.clave || !(x.motivo?.trim().length > 5));
  if (mala) salir(`Cada excepción necesita ruta, id, clave y motivo: ${JSON.stringify(mala)}`);
  return lista;
}

function mostrar(p, hallazgos) {
  console.log(`\n${p.ruta} a ${p.ancho}px: ${p.elementos.length} elementos, ${p.alcanzados} alcanzados con Tab`);
  // Las filas repetidas de una tabla solo difieren en el número: se agrupan.
  const grupos = Map.groupBy(hallazgos, (h) => `${h.clave} ${h.id.replace(/:nth-of-type\(\d+\)/g, "")}`);
  const orden = ["BLOQUEA", "REVISAR", "AVISO"];
  for (const [h, ...mas] of [...grupos.values()].sort((a, b) => orden.indexOf(a[0].gravedad) - orden.indexOf(b[0].gravedad))) {
    console.log(`[${h.gravedad}] ${h.clave}${mas.length ? ` ×${mas.length + 1}` : ""}  ${h.id}\n    ${h.mensaje}`);
  }
  console.log(`  ${hallazgos.filter((h) => h.gravedad === "BLOQUEA").length} bloquean de ${hallazgos.length} hallazgos.`);
}

const perfil = mkdtempSync(path.join(tmpdir(), "design-qa-"));
let nav;
try {
  const { values: o, positionals: [ruta] } = parseArgs({
    allowPositionals: true,
    options: {
      ancho: { type: "string", multiple: true, default: ["320", "1280"] }, puerto: { type: "string", default: "3000" }, espera: { type: "string", default: "2500" },
      ingresar: { type: "boolean", default: false }, excepciones: { type: "string", default: path.join(CARPETA, "excepciones.json") },
    },
  });
  if (!ruta?.startsWith("/") || ruta.startsWith("//")) salir("Indique la ruta de la pantalla, p. ej. /cartera. Solo se abre localhost.");
  const base = `http://localhost:${Number(o.puerto)}`;
  const excepciones = leerExcepciones(o.excepciones);
  nav = await abrirNavegador(perfil);
  await nav.orden("Page.enable");
  await nav.orden("Emulation.setFocusEmulationEnabled", { enabled: true });
  if (o.ingresar) await ingresar(nav, base, Number(o.espera));
  nav.al("Fetch.requestPaused", ({ requestId, request }) => {
    const lectura = request.method === "GET" || request.method === "HEAD";
    nav.orden(lectura ? "Fetch.continueRequest" : "Fetch.failRequest", lectura ? { requestId } : { requestId, errorReason: "BlockedByClient" }).catch(() => {});
  });
  await nav.orden("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
  let bloquea = false;
  for (const ancho of o.ancho.map(Number)) {
    const pantalla = await revisar(nav, base + ruta, ancho, Number(o.espera));
    const hallazgos = auditar(pantalla, excepciones);
    mostrar(pantalla, hallazgos);
    bloquea ||= hallazgos.some((h) => h.gravedad === "BLOQUEA");
  }
  process.exitCode = bloquea ? 1 : 0;
} catch (e) {
  console.error(e.previsto || e.code?.startsWith("ERR_PARSE_ARGS") ? e.message : e);
  process.exitCode = 2;
} finally {
  await nav?.cerrar();
  rmSync(perfil, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
