import assert from "node:assert/strict";
import test from "node:test";
import { PDFDocument } from "pdf-lib";

import { construirInformePdf, pesosPdf, porcentajePdf, type InformeParaPdf } from "@/lib/cartera/informePdf";
import { tramoRecaudo } from "@/lib/cartera/informes";

test("el bono depende del cumplimiento sin redondear y no deja huecos entre tramos", () => {
  const bono = (c: number | null) => tramoRecaudo(c)?.bono ?? 0;
  assert.deepEqual([null, 0, 0.7999].map(bono), [0, 0, 0]);
  assert.deepEqual([0.8, 0.9, 0.905, 0.90999].map(bono), [600_000, 600_000, 600_000, 600_000]);
  assert.deepEqual([0.91, 1.04, 1.045, 1.04999].map(bono), [900_000, 900_000, 900_000, 900_000]);
  assert.deepEqual([1.05, 1.2696].map(bono), [1_200_000, 1_200_000]);
});

test("los valores del PDF salen sin redondear", () => {
  assert.equal(pesosPdf(86_534_601), "$ 86.534.601");
  assert.equal(pesosPdf(5_977_588.5), "$ 5.977.588,50");
  assert.equal(pesosPdf(0.1 + 0.2), "$ 0,30");
  assert.equal(porcentajePdf(1.26958878), "126,9588 %"); // se corta, no sube a 126,9589
  assert.equal(porcentajePdf(0.7999999), "79,9999 %"); // sin bono: no puede leerse 80 %
  assert.equal(porcentajePdf(0.29), "29,0000 %"); // 0.29 * 100 da 28,999… en coma flotante
  assert.equal(porcentajePdf(-0.0845679), "-8,4567 %");
  assert.equal(porcentajePdf(null), "-");
});

const manual: InformeParaPdf = {
  id: "o", periodo: "2026-10-01", estado: "aprobado", origen: "manual", analisis: null, recomendaciones: null, adjunto_nombre: null,
  observaciones: null, corte_desde: null, corte_hasta: null, generado_at: null, creado_por: null, enviado_at: null, revisado_por: null,
  revisado_at: null, historial: [], created_at: "", updated_at: "",
  cifras: [{ proyecto: "lotes_manantial", recaudo_pagado: 900_000, recaudo_programado: 1_000_000, mora: 0, cartera_total: 5_000_000 }],
  separaciones: [], mora_destacada: [],
};
const paginas = async (inf: InformeParaPdf, anterior: InformeParaPdf | null) =>
  (await PDFDocument.load(await construirInformePdf(inf, anterior))).getPageCount();

test("un informe manual sale sin anexo, aunque sea el primero y no tenga programado", async () => {
  assert.equal(await paginas(manual, null), 1);
  assert.equal(await paginas({ ...manual, cifras: [{ ...manual.cifras[0], recaudo_programado: 0, cartera_total: 0 }] }, null), 1);
});

test("un informe generado lleva el anexo y reparte las tablas largas en varias páginas", async () => {
  const generado = (n: number): InformeParaPdf => ({
    ...manual, id: "n", periodo: "2026-11-01", origen: "smarthome",
    // Caracteres fuera de la fuente estándar: no pueden tumbar el PDF.
    analisis: "Recaudo → meta ✅\n\n" + "palabra ".repeat(200),
    mora_destacada: Array.from({ length: n }, () => ({ prospect_id: "A", cliente: "María Fernanda Rodríguez de la Espriella", proyecto: "lotes_manantial" as const, detalle: "Mz 4 Lote 21 · 3 cuotas vencidas", valor: 1_234_567_890 })),
    detalle: {
      corte: { desde: "2026-11-01", hasta: "2026-11-30" }, sincronizado: "2026-12-23T09:05:00Z", porRevisar: [], pagosSinSmarthome: [],
      proyectos: [{
        proyecto: "lotes_manantial", registradoTarde: 0, moraAnterior: 0, ventasEnMora: n, subsidioPendiente: 0, ventasConSubsidio: 0, contado: 0, ventasContado: 0,
        porDesistir: { ventas: 0, mora: 0, saldo: 0, subsidio: 0, credito: 0 }, creditoSaldo: 0, creditoMora: 0,
        pagos: Array.from({ length: n }, (_, i) => ({ id: `p${i}`, prospect_id: "A", cliente: "Cliente ł", unidad: "Mz 1 Lote 2", fecha: "2026-11-05", monto: 500_000, venceCuota: null, ventaRetirada: false, clase: "del_mes" as const })),
      }],
    },
  });
  const corto = await paginas(generado(1), manual);
  assert.ok(corto >= 2);
  assert.ok((await paginas(generado(120), manual)) >= corto + 4);
});
