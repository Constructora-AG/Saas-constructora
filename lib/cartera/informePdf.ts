// ════════════════════════════════════════════════════════════════════
// Informe mensual de cartera en PDF (carta vertical, membrete AG): resumen, variable
// de recaudo, comparación, mora y separaciones; si es generado, también los valores
// aparte y un anexo con los pagos del mes. La variable de recaudo solo sale aquí.
// pdf-lib se importa dinámicamente (solo en el navegador).
// ════════════════════════════════════════════════════════════════════
import type { PDFFont, RGB } from "pdf-lib";
import { EMPRESA, LOGO_AG_PNG_B64 } from "@/lib/aaa/empresa";
import { NOMBRE_PROYECTO, TRAMOS_RECAUDO, calcularResumen, nombrePeriodo, tramoRecaudo, type InformeResumen } from "@/lib/cartera/informes";
import { rangoCorte, type DetalleSmarthome } from "@/lib/cartera/informeSmarthome";
import type { ClasePago } from "@/lib/cartera/referenciaSmarthome";
import { b64ToBytes, downloadBlob } from "@/lib/transporte/export";

export type InformeParaPdf = InformeResumen & { detalle?: DetalleSmarthome | null };
interface Columna { h: string; w: number; derecha?: boolean }
interface Fila { v: string[]; total?: boolean; color?: (RGB | undefined)[] }

const N0 = new Intl.NumberFormat("es-CO", { maximumFractionDigits: 0 });
const N2 = new Intl.NumberFormat("es-CO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const N4 = new Intl.NumberFormat("es-CO", { minimumFractionDigits: 4, maximumFractionDigits: 4 });
/** Pesos completos, con centavos si los hay. */
export function pesosPdf(n: number): string {
  const c = Math.round(n * 100) / 100; // solo quita el ruido de sumar decimales
  return `$ ${Number.isInteger(c) ? N0.format(c) : N2.format(c)}`;
}
/** Porcentaje sin redondear: se cortan los decimales después del cuarto. */
export function porcentajePdf(v: number | null): string {
  return v === null ? "-" : `${N4.format(Math.trunc(v * 1e6 + Math.sign(v) * 1e-6) / 1e4)} %`;
}
/** Texto seguro para la fuente estándar (WinAnsi). */
const sane = (s: string) => s.replace(/[‘’‚]/g, "'").replace(/[“”„]/g, '"').replace(/[–—−]/g, "-").replace(/…/g, "...").replace(/•/g, "-").replace(/\s/g, " ").replace(/[^ -ÿ]/g, "?");
const fecha = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");
const NOMBRE_CLASE: Record<ClasePago, string> = {
  del_mes: "Cuota del mes", anticipo: "Anticipo", mora_recuperada: "Mora recuperada", separacion: "Separación", contado: "Contado",
};

export async function construirInformePdf(inf: InformeParaPdf, anterior: InformeResumen | null): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  const normal = await doc.embedFont(StandardFonts.Helvetica), negrita = await doc.embedFont(StandardFonts.HelveticaBold);
  doc.setTitle(`Informe de cartera - ${nombrePeriodo(inf.periodo)}`);
  doc.setLanguage("es-CO");
  const PW = 612, PH = 792, M = 42, W = PW - 2 * M, ALTO = 16.5;
  const hex = (h: string) => rgb(parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4), 16) / 255);
  // Los mismos tonos de app/globals.css.
  const azul = hex("123a7a"), tinta = hex("0e1b2e"), gris = hex("56606f"), borde = hex("d5dbe4"), suave = hex("eef3fb");
  const verde = hex("0f7a48"), verdeSuave = hex("e8f4ed"), rojo = hex("9e2323"), blanco = rgb(1, 1, 1);

  let pagina = doc.addPage([PW, PH]), y = PH - M;
  const nueva = () => { pagina = doc.addPage([PW, PH]); y = PH - M; };
  const asegurar = (h: number) => { if (y - h < M + 24) nueva(); };
  const texto = (s: string, x: number, yy: number, size = 9, f: PDFFont = normal, color = tinta) => pagina.drawText(sane(s), { x, y: yy, size, font: f, color });
  const textoDer = (s: string, x: number, yy: number, size = 9, f: PDFFont = normal, color = tinta) => texto(s, x - f.widthOfTextAtSize(sane(s), size), yy, size, f, color);
  const linea = (x: number, yy: number, w: number, grosor = 0.5, color = borde) => pagina.drawLine({ start: { x, y: yy }, end: { x: x + w, y: yy }, thickness: grosor, color });
  const recortar = (s: string, w: number, size: number, f: PDFFont) => {
    let o = sane(s);
    if (f.widthOfTextAtSize(o, size) <= w) return o;
    while (o && f.widthOfTextAtSize(`${o}...`, size) > w) o = o.slice(0, -1);
    return `${o.trimEnd()}...`;
  };
  const parrafo = (s: string, size = 9, color = gris) => {
    for (const bloque of s.split("\n")) {
      let actual = "";
      const lineas: string[] = [];
      for (const p of sane(bloque).split(" ")) {
        const junto = actual ? `${actual} ${p}` : p;
        if (actual && normal.widthOfTextAtSize(junto, size) > W) { lineas.push(actual); actual = p; } else actual = junto;
      }
      for (const l of [...lineas, actual]) { asegurar(size + 4); y -= size + 3.5; texto(l, M, y, size, normal, color); }
    }
  };
  const titulo = (s: string, alto = 70) => { asegurar(alto); y -= 19; texto(s, M, y, 11, negrita, azul); y -= 5; };
  const tabla = (cols: Columna[], filas: Fila[], alto = ALTO) => {
    const k = W / cols.reduce((t, c) => t + c.w, 0);
    const celdas = (v: string[], size: number, f: (i: number) => PDFFont, color: (i: number) => RGB) => {
      let x = M;
      cols.forEach((c, i) => {
        const w = c.w * k, s = recortar(v[i], w - 10, size, f(i));
        if (c.derecha) textoDer(s, x + w - 6, y + alto / 2 - 3, size, f(i), color(i)); else texto(s, x + 6, y + alto / 2 - 3, size, f(i), color(i));
        x += w;
      });
    };
    const encabezado = () => {
      y -= alto;
      pagina.drawRectangle({ x: M, y, width: W, height: alto, color: azul });
      celdas(cols.map((c) => c.h), 7.8, () => negrita, () => blanco);
    };
    asegurar(alto * 2);
    encabezado();
    for (const fila of filas) {
      if (y - alto < M + 24) { nueva(); encabezado(); }
      y -= alto;
      if (fila.total) pagina.drawRectangle({ x: M, y, width: W, height: alto, color: suave });
      celdas(fila.v, 8.5, (i) => (fila.total || (i === 0 && alto === ALTO) ? negrita : normal), (i) => fila.color?.[i] ?? tinta);
      linea(M, y, W);
    }
  };

  // ── Membrete ──
  const logo = await doc.embedPng(b64ToBytes(LOGO_AG_PNG_B64)), altoLogo = 40, anchoLogo = (logo.width / logo.height) * altoLogo;
  pagina.drawImage(logo, { x: M + W - anchoLogo, y: y - altoLogo, width: anchoLogo, height: altoLogo });
  texto(EMPRESA.nombre, M, y - 9, 9, negrita, gris);
  texto("Informe mensual de cartera", M, y - 30, 18, negrita, azul);
  texto(nombrePeriodo(inf.periodo), M, y - 47, 13, negrita);
  y -= 56;
  linea(M, y, W, 1.5, azul);
  y -= 14;
  const corte = rangoCorte(inf.periodo), sincronizado = inf.detalle?.sincronizado;
  texto(`Período: ${fecha(corte.desde)} al ${fecha(corte.hasta)}${sincronizado ? `  ·  Datos de SmartHome al ${fecha(sincronizado)}` : ""}`, M, y, 8.5, normal, gris);

  // ── Indicadores ──
  const resumen = calcularResumen(inf.cifras, inf.separaciones, inf.origen), sub = resumen.subtotal;
  const cumple = sub.cumplimiento !== null && sub.cumplimiento >= 1, espacio = 10, ancho = (W - 3 * espacio) / 4, altoKpi = 58;
  y -= 14 + altoKpi;
  const kpis: [string, string, string, RGB][] = [
    ["Recaudo real", pesosPdf(sub.real), `de ${pesosPdf(sub.programado)} programados`, tinta],
    ["Cumplimiento", porcentajePdf(sub.cumplimiento), sub.cumplimiento === null ? "Sin recaudo programado" : cumple ? "Cumplió la meta" : "No alcanzó la meta", sub.cumplimiento === null ? tinta : cumple ? verde : rojo],
    ["Cartera en mora", pesosPdf(sub.mora), sub.indicadorCartera === null ? "Sin cartera" : `${porcentajePdf(sub.indicadorCartera)} de la cartera`, tinta],
    ["Cartera total", pesosPdf(sub.carteraTotal), "al cierre del mes", tinta],
  ];
  kpis.forEach(([nombre, valor, nota, color], i) => {
    const x = M + i * (ancho + espacio);
    pagina.drawRectangle({ x, y, width: ancho, height: altoKpi, color: blanco, borderColor: borde, borderWidth: 0.8 });
    pagina.drawRectangle({ x, y: y + altoKpi - 3, width: ancho, height: 3, color: azul });
    texto(nombre, x + 9, y + altoKpi - 17, 8, normal, gris);
    // Las cifras con centavos o de miles de millones se achican para no salirse del recuadro.
    texto(valor, x + 9, y + 21, Math.min(13.5, ((ancho - 14) / negrita.widthOfTextAtSize(sane(valor), 1))), negrita, color);
    texto(recortar(nota, ancho - 14, 7.5, normal), x + 9, y + 8, 7.5, normal, gris);
  });

  titulo("Resultado por proyecto");
  tabla(
    [{ h: "Proyecto", w: 27 }, { h: "Recaudo real", w: 14, derecha: true }, { h: "Programado", w: 14, derecha: true }, { h: "Cumplimiento", w: 13, derecha: true }, { h: "Mora", w: 12, derecha: true }, { h: "Cartera total", w: 15, derecha: true }],
    [
      ...resumen.proyectos.map((p) => ({ v: [p.nombre, pesosPdf(p.real), pesosPdf(p.programado), p.cumplimiento === null ? "Sin programado" : porcentajePdf(p.cumplimiento), pesosPdf(p.mora), pesosPdf(p.carteraTotal)] })),
      { v: ["Total", pesosPdf(sub.real), pesosPdf(sub.programado), porcentajePdf(sub.cumplimiento), pesosPdf(sub.mora), pesosPdf(sub.carteraTotal)], total: true },
    ],
  );
  parrafo("Recaudo real = pagos de cuota inicial del mes, sin separaciones. Cumplimiento = recaudo real / programado.", 7.8);

  // ── Variable de recaudo ──
  titulo("Variable de recaudo", 110);
  {
    const ganado = tramoRecaudo(sub.cumplimiento), wTabla = W * 0.62, xBono = M + wTabla * 0.68, xFin = M + wTabla - 6, arriba = y;
    y -= ALTO;
    pagina.drawRectangle({ x: M, y, width: wTabla, height: ALTO, color: azul });
    texto("Cumplimiento del recaudo", M + 6, y + 5.5, 7.8, negrita, blanco);
    textoDer("Bono", xBono, y + 5.5, 7.8, negrita, blanco);
    textoDer("Resultado", xFin, y + 5.5, 7.8, negrita, blanco);
    for (const t of TRAMOS_RECAUDO) {
      const es = t === ganado, f = es ? negrita : normal, color = es ? verde : tinta;
      y -= ALTO;
      if (es) pagina.drawRectangle({ x: M, y, width: wTabla, height: ALTO, color: verdeSuave });
      texto(t.texto, M + 6, y + 5, 8.5, f, color);
      textoDer(pesosPdf(t.bono), xBono, y + 5, 8.5, f, color);
      textoDer(es ? "Bono ganado" : "-", xFin, y + 5, 8.5, f, es ? verde : gris);
      linea(M, y, wTabla);
    }
    const x = M + wTabla + 12;
    pagina.drawRectangle({ x, y, width: W - wTabla - 12, height: arriba - y, color: ganado ? verdeSuave : blanco, borderColor: ganado ? verde : borde, borderWidth: 1 });
    texto("Bono ganado por el trabajador", x + 10, arriba - 16, 8, normal, gris);
    texto(ganado ? pesosPdf(ganado.bono) : "Sin bono", x + 10, arriba - 38, 17, negrita, ganado ? verde : tinta);
    texto(`Cumplimiento: ${porcentajePdf(sub.cumplimiento)}`, x + 10, arriba - 55, 8.5, negrita);
  }
  parrafo("Se calcula con el cumplimiento total del informe, sin redondear. Cada tramo llega hasta donde empieza el siguiente; menos de 80 % no tiene bono.", 7.5);

  if (anterior) {
    const previo = calcularResumen(anterior.cifras, anterior.separaciones, anterior.origen).subtotal;
    titulo(`Comparación con ${nombrePeriodo(anterior.periodo)}`);
    tabla(
      [{ h: "Total de los proyectos", w: 28 }, { h: nombrePeriodo(anterior.periodo), w: 20, derecha: true }, { h: nombrePeriodo(inf.periodo), w: 20, derecha: true }, { h: "Diferencia", w: 20, derecha: true }, { h: "Variación", w: 12, derecha: true }],
      ([["Recaudo real", "real"], ["Recaudo programado", "programado"], ["Cartera en mora", "mora"], ["Cartera total", "carteraTotal"]] as const).map(([nombre, k]) => {
        const a = previo[k], b = sub[k];
        return { v: [nombre, pesosPdf(a), pesosPdf(b), `${b > a ? "+ " : b < a ? "- " : ""}${pesosPdf(Math.abs(b - a))}`, a > 0 ? `${b > a ? "+" : ""}${porcentajePdf((b - a) / a)}` : "-"] };
      }),
    );
    if (anterior.origen !== inf.origen) parrafo(`${nombrePeriodo(anterior.periodo)} se registró a mano; ${nombrePeriodo(inf.periodo)} sale de SmartHome.`, 7.8);
  }

  titulo("Clientes en mora");
  if (inf.mora_destacada.length) {
    tabla(
      [{ h: "Cliente", w: 25 }, { h: "Proyecto", w: 23 }, { h: "Detalle", w: 39 }, { h: "Valor", w: 13, derecha: true }],
      inf.mora_destacada.map((m) => ({ v: [m.cliente, NOMBRE_PROYECTO[m.proyecto], m.detalle, pesosPdf(m.valor)], color: [undefined, undefined, undefined, rojo] })),
    );
  } else parrafo("No se destacaron clientes en mora.");

  titulo("Separaciones del mes (no suman en el recaudo real)");
  if (inf.separaciones.length) {
    tabla(
      [{ h: "Cliente", w: 40 }, { h: "Proyecto", w: 26 }, { h: "Unidad", w: 20 }, { h: "Valor", w: 14, derecha: true }],
      inf.separaciones.map((s) => ({ v: [s.cliente, NOMBRE_PROYECTO[s.proyecto], s.manzana ? `Mz ${s.manzana} Lote ${s.lote}` : s.lote || "-", pesosPdf(s.valor)] })),
    );
  } else parrafo("No hubo separaciones.");

  const proyectos = inf.detalle?.proyectos ?? [];
  if (proyectos.length) {
    titulo("Valores aparte (no suman en el informe)");
    tabla(
      [{ h: "Proyecto", w: 28 }, { h: "Crédito por desembolsar", w: 24, derecha: true }, { h: "Subsidios pendientes", w: 24, derecha: true }, { h: "Ventas por desistir", w: 24, derecha: true }],
      proyectos.map((p) => ({ v: [NOMBRE_PROYECTO[p.proyecto], pesosPdf(p.creditoSaldo), pesosPdf(p.subsidioPendiente), p.porDesistir.ventas ? `${p.porDesistir.ventas} (${pesosPdf(p.porDesistir.saldo)})` : "Ninguna"] })),
    );
  }
  if (inf.analisis) { titulo("Análisis del mes"); parrafo(inf.analisis, 9.5, tinta); }
  if (inf.recomendaciones) { titulo("Propuestas y recomendaciones"); parrafo(inf.recomendaciones, 9.5, tinta); }

  // ── Anexo ──
  if (proyectos.length) {
    nueva();
    texto("Anexo: pagos recibidos en el mes", M, y - 12, 14, negrita, azul);
    y -= 14;
    for (const p of proyectos) {
      const total = pesosPdf(p.pagos.reduce((t, x) => t + x.monto, 0));
      titulo(`${NOMBRE_PROYECTO[p.proyecto]} · ${p.pagos.length} ${p.pagos.length === 1 ? "pago" : "pagos"} · ${total}`);
      if (!p.pagos.length) { parrafo("Sin pagos de cuota inicial en el mes."); continue; }
      tabla(
        [{ h: "Fecha", w: 12 }, { h: "Cliente", w: 36 }, { h: "Unidad", w: 22 }, { h: "Tipo de pago", w: 17 }, { h: "Valor", w: 14, derecha: true }],
        [...p.pagos.map((x) => ({ v: [fecha(x.fecha), x.cliente, x.unidad, NOMBRE_CLASE[x.clase], pesosPdf(x.monto)] })), { v: ["Total", "", "", "", total], total: true }],
        15,
      );
    }
  }

  const paginas = doc.getPages(), generado = new Date().toLocaleString("es-CO", { timeZone: "America/Bogota", dateStyle: "short", timeStyle: "short" });
  paginas.forEach((p, i) => {
    pagina = p;
    linea(M, M + 8, W);
    texto(`Generado el ${generado} · Contiene datos de clientes: uso interno`, M, M - 4, 7.5, normal, gris);
    textoDer(`Página ${i + 1} de ${paginas.length}`, M + W, M - 4, 7.5, normal, gris);
  });
  return doc.save();
}

/** Arma el PDF y lo descarga en el navegador. */
export async function descargarInformePdf(inf: InformeParaPdf, anterior: InformeResumen | null): Promise<void> {
  const bytes = await construirInformePdf(inf, anterior);
  downloadBlob(new Blob([bytes as BlobPart], { type: "application/pdf" }), `Informe_cartera_${inf.periodo.slice(0, 7)}.pdf`, "application/pdf");
}
