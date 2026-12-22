// design-qa · paso 1: busca en el código pantallas sin terminar. Solo lee archivos.
//
//   node .claude/skills/design-qa/scripts/revisar-codigo.mjs [archivo o carpeta…]
//
// Sin argumentos revisa app/. Termina en 1 si hay algo que bloquea, 2 si la entrada no es válida.
// Adaptado de finish_lint.py (alirezarezvani/claude-skills, MIT; ver LICENSE).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const BLOQUEA = "BLOQUEA";
const REVISAR = "REVISAR";
const AVISO = "AVISO";
const ORDEN = [BLOQUEA, REVISAR, AVISO];

const MANEJADOR_VACIO = /^\{\s*(?:undefined|null|\(?[\w,\s]*\)?\s*=>\s*(?:\{\s*\}|null|undefined|\{?\s*(?:console\.\w+|alert)\([^)]*\)\s*;?\s*\}?))\s*\}$/;
// TODO, TBD y FIXME solo en mayúsculas: «todo» es una palabra normal en español.
const TEXTO_PENDIENTE = /\b(?:TODO|TBD|FIXME|XXX)\b|[Ll]orem ipsum|\[\s*[Ii]nsert(?:ar|e)?\b[^\]]*\]|[Tt]exto de ejemplo|[Pp]or definir\b|[Pp]róximamente/g;
const DATO_DE_EJEMPLO = /\b(?:Juan|Pepito|María) P[ée]rez\b|\b(?:John|Jane) Doe\b|[\w.]+@(?:example|ejemplo)\.(?:com|org)/g;
const FOCO_REEMPLAZADO = /focus(?:-visible)?:(?:ring|outline-(?!none)|shadow|border|underline|bg-)/;
const COLOR_SUELTO = /#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi;

/** Reemplaza los comentarios por espacios, para conservar posiciones y líneas. */
function sinComentarios(texto) {
  const blanco = (t) => t.replace(/[^\n]/g, " ");
  return texto.replace(/\/\*[\s\S]*?\*\//g, blanco).replace(/(^|[\s{;])\/\/[^\n]*/g, blanco);
}

/** Etiquetas de apertura con sus atributos, aunque ocupen varias líneas o contengan «=>». */
function* etiquetas(texto, nombres) {
  const inicio = new RegExp(`<(${nombres})(?=[\\s>/])`, "g");
  for (const m of texto.matchAll(inicio)) {
    let llaves = 0;
    let comilla = "";
    let i = m.index + m[0].length;
    for (; i < texto.length; i++) {
      const c = texto[i];
      if (comilla) { if (c === comilla) comilla = ""; }
      else if (c === '"' || c === "'" || c === "`") comilla = c;
      else if (c === "{") llaves++;
      else if (c === "}") llaves--;
      else if (c === ">" && llaves === 0) break;
    }
    yield { nombre: m[1], posicion: m.index, fin: i, atributos: texto.slice(m.index + m[0].length, i) };
  }
}

/** Valor de un atributo: "texto" o {expresión} con las llaves balanceadas. */
function atributo(atributos, nombre) {
  const m = new RegExp(`(?:^|\\s)${nombre}\\s*=\\s*`).exec(atributos);
  if (!m) return null;
  const i = m.index + m[0].length;
  if (atributos[i] !== "{") return /^(["'])(.*?)\1/s.exec(atributos.slice(i))?.[0] ?? "";
  let llaves = 0;
  for (let j = i; j < atributos.length; j++) {
    if (atributos[j] === "{") llaves++;
    if (atributos[j] === "}" && --llaves === 0) return atributos.slice(i, j + 1);
  }
  return atributos.slice(i);
}

function revisarTsx(codigo, anotar) {
  const formularios = [...etiquetas(codigo, "form")].map((f) => ({ desde: f.posicion, hasta: (codigo.indexOf("</form>", f.fin) + 1 || codigo.length + 1) - 1 }));
  for (const e of etiquetas(codigo, "[A-Za-z][\\w.]*")) {
    for (const evento of ["onClick", "onSubmit", "onChange"]) {
      const valor = atributo(e.atributos, evento);
      if (valor && MANEJADOR_VACIO.test(valor)) anotar(e.posicion, "CONTROL_INERTE", BLOQUEA, `<${e.nombre}> tiene un ${evento} que no hace nada.`);
    }
    if (e.nombre === "a" || e.nombre === "Link") {
      const href = atributo(e.atributos, "href");
      if (href !== null && /^\{?\s*(["'`])\s*(?:#|javascript:.*)?\s*\1\s*\}?$/.test(href) && !atributo(e.atributos, "onClick")) {
        anotar(e.posicion, "ENLACE_MUERTO", BLOQUEA, "El enlace no lleva a ninguna parte. Si ejecuta una acción, debe ser un <button>.");
      }
    }
    if (e.nombre === "button" && !/onClick|\btype\s*=\s*["'](?:submit|reset)|\{\s*\.\.\.|\bform(?:Action)?\s*=/.test(e.atributos)
      && !formularios.some((f) => e.posicion > f.desde && e.posicion < f.hasta)) {
      anotar(e.posicion, "BOTON_SIN_ACCION", REVISAR, "Botón sin onClick ni formulario en este archivo. Confirme que el formulario está en el componente que lo usa.");
    }
    const clases = atributo(e.atributos, "className") ?? "";
    if (/(?<![\w-])(?:focus:|focus-visible:)?outline-none(?![\w-])/.test(clases) && !FOCO_REEMPLAZADO.test(clases)) {
      anotar(e.posicion, "FOCO_QUITADO", BLOQUEA, "Se quitó el contorno de foco sin reemplazarlo: con teclado no se sabe dónde se está.");
    }
  }
  for (const m of codigo.matchAll(TEXTO_PENDIENTE)) anotar(m.index, "TEXTO_PENDIENTE", BLOQUEA, `Texto sin terminar: «${m[0]}».`);
  for (const m of codigo.matchAll(DATO_DE_EJEMPLO)) anotar(m.index, "DATO_DE_EJEMPLO", AVISO, `Parece un dato de ejemplo: «${m[0]}».`);
  for (const m of codigo.matchAll(COLOR_SUELTO)) anotar(m.index, "COLOR_FUERA_DEL_TEMA", AVISO, `Color ${m[0]} escrito a mano. Use los tokens de app/globals.css (var(--brand), var(--high)…).`);
}

function revisarCss(codigo, anotar) {
  for (const m of codigo.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    if (!/outline(?:-style)?\s*:\s*(?:none|0(?:px)?)\s*(?:;|$)/.test(m[2])) continue;
    if (/box-shadow|border(?:-color)?\s*:|background(?:-color)?\s*:|text-decoration/.test(m[2]) || m[1].includes(":not(:focus-visible)")) continue;
    anotar(m.index + m[1].length - m[1].trimStart().length, "FOCO_QUITADO", BLOQUEA, `«${m[1].trim()}» quita el contorno de foco sin reemplazarlo.`);
  }
}

/** Excepción en la misma línea o en la anterior: design-qa: permitir CODIGO (motivo). El motivo es obligatorio. */
const permitido = (lineas, n, codigo) =>
  [lineas[n - 1], lineas[n - 2]].some((l) => new RegExp(`design-qa:\\s*permitir\\s+${codigo}\\s*\\([^)]{5,}\\)`).test(l ?? ""));

function archivos(ruta) {
  if (statSync(ruta).isFile()) return [ruta];
  return readdirSync(ruta, { withFileTypes: true })
    .filter((d) => !d.name.startsWith(".") && d.name !== "node_modules")
    .flatMap((d) => (d.isDirectory() ? archivos(path.join(ruta, d.name)) : /\.(tsx|jsx|css)$/.test(d.name) ? [path.join(ruta, d.name)] : []));
}

const rutas = process.argv.slice(2).length ? process.argv.slice(2) : ["app"];
const faltante = rutas.find((r) => !existsSync(r));
if (faltante) {
  console.error(`No existe: ${faltante}`);
  process.exit(2);
}

const hallazgos = [];
const lista = rutas.flatMap(archivos);
for (const archivo of lista) {
  const texto = readFileSync(archivo, "utf8");
  const lineas = texto.split("\n");
  const codigo = sinComentarios(texto);
  const anotar = (posicion, clave, gravedad, mensaje) => {
    const linea = codigo.slice(0, posicion).split("\n").length;
    if (!permitido(lineas, linea, clave)) hallazgos.push({ archivo, linea, clave, gravedad, mensaje });
  };
  if (archivo.endsWith(".css")) revisarCss(codigo, anotar);
  else revisarTsx(codigo, anotar);
}

hallazgos.sort((a, b) => ORDEN.indexOf(a.gravedad) - ORDEN.indexOf(b.gravedad) || a.archivo.localeCompare(b.archivo) || a.linea - b.linea);
for (const h of hallazgos) console.log(`[${h.gravedad}] ${h.clave}  ${h.archivo}:${h.linea}\n    ${h.mensaje}`);
const cuenta = (g) => hallazgos.filter((h) => h.gravedad === g).length;
console.log(`\n${lista.length} archivos: ${cuenta(BLOQUEA)} bloquean, ${cuenta(REVISAR)} por revisar, ${cuenta(AVISO)} avisos.`);
process.exit(cuenta(BLOQUEA) > 0 ? 1 : 0);
