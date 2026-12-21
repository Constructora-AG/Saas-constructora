import assert from "node:assert/strict";
import test from "node:test";

import { retiradosDelPlan, ventasRetiradas } from "@/lib/smarthome/vigencia";

test("marca las ventas guardadas que SmartHome ya no devuelve", () => {
  assert.deepEqual(ventasRetiradas(["A", "B", "C"], ["A", "C", "D"]), ["B"]);
});

test("una lista de ventas vacía no retira nada: puede ser una respuesta fallida de SmartHome", () => {
  assert.deepEqual(ventasRetiradas(["A", "B"], []), []);
});

test("marca las cuotas o pagos que ya no están en el plan, solo de ventas leídas con plan", () => {
  const guardados = [
    { id: "a1", prospect_id: "A" },
    { id: "a2", prospect_id: "A" }, // ya no está en el plan de A
    { id: "b1", prospect_id: "B" }, // B devolvió un plan vacío: no se toca
    { id: "c1", prospect_id: "C" }, // C falló o no se consultó: no se toca
  ];
  const planes = [
    { prospect_id: "A", cuotas: 3, ids: ["a1"] },
    { prospect_id: "B", cuotas: 0, ids: [] },
  ];
  assert.deepEqual(retiradosDelPlan(guardados, planes), ["a2"]);
});

test("una venta con plan pero sin pagos retira los pagos que tenía guardados", () => {
  // El plan existe (2 cuotas) pero SmartHome ya no muestra pagos: fueron anulados.
  assert.deepEqual(retiradosDelPlan([{ id: "p1", prospect_id: "A" }], [{ prospect_id: "A", cuotas: 2, ids: [] }]), ["p1"]);
});
