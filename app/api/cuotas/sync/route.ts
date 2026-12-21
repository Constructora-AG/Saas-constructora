import { NextRequest, NextResponse } from "next/server";
import { syncAutorizado } from "@/lib/sync/auth";
import { rest } from "@/lib/smarthome/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import { retiradosDelPlan, type PlanLeido } from "@/lib/smarthome/vigencia";

export const maxDuration = 300;

// POST/GET /api/cuotas/sync?secret=...  (opcional &project=CODE)
// Guarda el detalle del plan de pagos (cada cuota: fecha, programado, pagado) por proyecto.
// Base del módulo de recaudo por proyecto. Solo consulta ventas vigentes y marca como
// «retirado_del_plan» las cuotas y pagos que SmartHome ya no muestra en su plan.
async function handler(req: NextRequest) {
  if (!syncAutorizado(req)) return NextResponse.json({ error: "No autorizado" }, { status: 401 });

  const supa = supabaseAdmin();
  const onlyProject = req.nextUrl.searchParams.get("project");
  let q = supa.from("cartera").select("prospect_id, project_code, project_name").eq("vigente", true);
  if (onlyProject) q = q.eq("project_code", onlyProject);
  const { data: cart } = await q;
  const clientes = (cart ?? []) as Array<{ prospect_id: string; project_code: string; project_name: string }>;

  let cuotas = 0;
  let abonos = 0;
  let retirados = 0;
  const errors: string[] = [];
  const BATCH = 6;
  for (let i = 0; i < clientes.length; i += BATCH) {
    const slice = clientes.slice(i, i + BATCH);
    const lotes = await Promise.all(slice.map(async (cl) => {
      if (!cl.project_code) return { cuotas: [] as any[], abonos: [] as any[], plan: null };
      try {
        const plan = await rest.getPaymentSummary(cl.project_code, cl.prospect_id);
        const cuotasRows: any[] = [];
        const abonosRows: any[] = [];
        plan.forEach((it: any, idx: number) => {
          const tipo = typeof it.paymentType === "number" ? it.paymentType : Number(it.paymentType) || 0;
          const pid = String(it.paymentId ?? `${cl.prospect_id}-${idx}`);
          const pagado = (it.payments ?? []).reduce((s: number, p: any) => s + (p.amountValue ?? 0), 0);
          cuotasRows.push({
            payment_id: pid, prospect_id: cl.prospect_id, project_code: cl.project_code, project_name: cl.project_name,
            fecha: it.date ? String(it.date).slice(0, 10) : null, tipo, programado: it.scheduledPaymentAmountValue ?? 0, pagado,
            vigente: true, retirado_at: null, motivo_retiro: null, synced_at: new Date().toISOString(),
          });
          (it.payments ?? []).forEach((p: any, pi: number) => {
            if (!p.date || !(p.amountValue > 0)) return;
            abonosRows.push({
              id: `${pid}-${p.paymentId ?? pi}`, prospect_id: cl.prospect_id, project_code: cl.project_code,
              project_name: cl.project_name, tipo, fecha: String(p.date).slice(0, 10), monto: p.amountValue ?? 0,
              vigente: true, retirado_at: null, motivo_retiro: null, synced_at: new Date().toISOString(),
            });
          });
        });
        return { cuotas: cuotasRows, abonos: abonosRows, plan: { prospect_id: cl.prospect_id, cuotas: cuotasRows.length } };
      } catch (e) {
        errors.push(`${cl.prospect_id}: ${String(e)}`);
        return { cuotas: [], abonos: [], plan: null };
      }
    }));
    const cRows = lotes.flatMap((l) => l.cuotas);
    const aRows = lotes.flatMap((l) => l.abonos);
    let escrito = true;
    for (let j = 0; j < cRows.length; j += 500) {
      const { error } = await supa.from("sh_cuotas").upsert(cRows.slice(j, j + 500), { onConflict: "payment_id" });
      if (error) { escrito = false; errors.push(`cuotas: ${error.message}`); } else cuotas += Math.min(500, cRows.length - j);
    }
    for (let j = 0; j < aRows.length; j += 500) {
      const { error } = await supa.from("sh_abonos").upsert(aRows.slice(j, j + 500), { onConflict: "id" });
      if (error) { escrito = false; errors.push(`abonos: ${error.message}`); } else abonos += Math.min(500, aRows.length - j);
    }

    // Sin escribir el lote no se sabe qué quedó vigente: no se marca nada.
    const leidas = lotes.flatMap((l) => (l.plan ? [l.plan] : []));
    if (!escrito || !leidas.length) continue;
    const ids = leidas.map((p) => p.prospect_id);
    const marcas = [
      { tabla: "sh_cuotas" as const, clave: "payment_id" as const, devueltos: cRows },
      { tabla: "sh_abonos" as const, clave: "id" as const, devueltos: aRows },
    ];
    for (const { tabla, clave, devueltos } of marcas) {
      const { data: guardados, error: eg } = await supa.from(tabla).select(`${clave}, prospect_id`).in("prospect_id", ids).eq("vigente", true);
      if (eg) { errors.push(`vigencia ${tabla}: ${eg.message}`); continue; }
      const planes: PlanLeido[] = leidas.map((p) => ({
        ...p,
        ids: devueltos.filter((r) => r.prospect_id === p.prospect_id).map((r) => String(r[clave])),
      }));
      const retiro = retiradosDelPlan(
        ((guardados ?? []) as unknown as Array<Record<string, string>>).map((g) => ({ id: g[clave], prospect_id: g.prospect_id })),
        planes,
      );
      for (let j = 0; j < retiro.length; j += 100) {
        const { error } = await supa.from(tabla)
          .update({ vigente: false, retirado_at: new Date().toISOString(), motivo_retiro: "retirado_del_plan" })
          .in(clave, retiro.slice(j, j + 100));
        if (error) errors.push(`retiro ${tabla}: ${error.message}`); else retirados += Math.min(100, retiro.length - j);
      }
    }
  }

  return NextResponse.json({ ok: true, clientes: clientes.length, cuotas, abonos, retirados, errores: errors.slice(0, 15) });
}

export const GET = handler;
export const POST = handler;
