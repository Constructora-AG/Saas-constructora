// ════════════════════════════════════════════════════════════════════
// Vigencia de lo sincronizado desde SmartHome (cartera, sh_cuotas, sh_abonos).
// La sincronización solo hace upsert, así que lo que SmartHome deja de
// devolver se quedaba como si siguiera vigente: ventas desistidas con su mora
// y pagos de planes rehechos contados dos veces. Se marca y no se borra,
// porque los pagos de una venta retirada fueron dinero real recibido en su mes.
// ════════════════════════════════════════════════════════════════════

/**
 * «venta_retirada»: la venta completa ya no está en SmartHome (sus pagos son historia real).
 * «retirado_del_plan»: la venta sigue, pero la cuota o el pago ya no está en su plan
 * (reemplazado al rehacer el plan, o anulado): no debe contarse.
 */
export type MotivoRetiro = "venta_retirada" | "retirado_del_plan";

/**
 * Ventas guardadas que SmartHome no devolvió. Una lista vacía no retira nada:
 * no se distingue de una respuesta fallida, y vaciaría la cartera de un proyecto.
 */
export function ventasRetiradas(guardadas: readonly string[], devueltas: readonly string[]): string[] {
  if (!devueltas.length) return [];
  const siguen = new Set(devueltas);
  return [...new Set(guardadas)].filter((id) => !siguen.has(id));
}

/** Plan de una venta leído con éxito: cuántas cuotas trajo y los ids devueltos (de cuotas o de pagos). */
export interface PlanLeido { prospect_id: string; cuotas: number; ids: readonly string[] }

/**
 * Cuotas o pagos guardados que ya no están en el plan de su venta. Solo cuenta
 * las ventas leídas con éxito y con plan: un plan vacío no prueba que se anuló.
 */
export function retiradosDelPlan(guardados: readonly { id: string; prospect_id: string }[], planes: readonly PlanLeido[]): string[] {
  const porVenta = new Map(planes.filter((p) => p.cuotas > 0).map((p) => [p.prospect_id, new Set(p.ids)]));
  return guardados.filter((g) => porVenta.get(g.prospect_id)?.has(g.id) === false).map((g) => g.id);
}

/** ¿Cuenta como dato de SmartHome? Lo retirado del plan fue reemplazado o anulado allá. */
export const cuentaEnSmarthome = (r: { motivo_retiro?: MotivoRetiro | null }) => r.motivo_retiro !== "retirado_del_plan";
