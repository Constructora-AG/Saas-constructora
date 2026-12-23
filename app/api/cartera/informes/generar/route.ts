import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { syncAutorizado } from "@/lib/sync/auth";
import { exigirModulo, esRespuestaAutorizacion } from "@/lib/auth/servidor";
import { preparaInformes } from "@/lib/auth/modulos";
import {
  COLUMNAS_LISTA,
  aplicarSmarthome,
  cascadaDelMes,
  enPreparacion,
  nombrePeriodo,
  periodoDesdeMes,
  type CifraProyecto,
  type EstadoInforme,
  type EventoHistorial,
  type MoraDestacada,
  type SeparacionInforme,
} from "@/lib/cartera/informes";
import {
  PRIMER_PERIODO_AUTOMATICO,
  fechasDesistimiento,
  generarInformeSmarthome,
  hoyColombia,
  rangoCorte,
  ultimoPeriodoCerrado,
  type AbonoGen,
  type CuotaGen,
  type EventoCicloGen,
  type EventoPagoGen,
  type VentaGen,
} from "@/lib/cartera/informeSmarthome";

export const maxDuration = 60;

// ════════════════════════════════════════════════════════════════════
// /api/cartera/informes/generar — informe mensual desde SmartHome (mes calendario).
//   GET  (cron diario, CRON_SECRET), después de las sincronizaciones:
//        1. genera el del último período cerrado si aún no existe (desde
//           PRIMER_PERIODO_AUTOMATICO); si SmartHome aún no se sincronizó tras el
//           cierre del mes, espera al día siguiente (así entran los pagos del último día);
//        2. actualiza con SmartHome los informes que Operación aún prepara.
//   POST { periodo: "YYYY-MM" } (rol Operación): genera un período cerrado sin informe.
//   POST { id, accion: "actualizar" } (rol Operación): actualiza ya ese informe.
// El informe sale «en preparación», con la cuota fija de Cascada Real propuesta. Operación la
// confirma, lo aprueba y lo envía a Subgerencia; desde ahí sus cifras no cambian, salvo que lo
// devuelva (`enPreparacion`). Lo que corrija de Cascada Real y los textos no se toca
// (lib/cartera/informes.ts).
// ════════════════════════════════════════════════════════════════════

const PAGINA = 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Supa = ReturnType<typeof supabaseAdmin>;
type Por = { nombre: string; id: string | null };
type Resultado = { status: number; body: Record<string, unknown> };
interface DatosSmarthome { cuotas: CuotaGen[]; abonos: AbonoGen[]; ventas: VentaGen[]; eventos: EventoPagoGen[]; sincronizado: string | null }
interface InformeGuardado {
  id: string; periodo: string; estado: EstadoInforme; origen: string; updated_at: string;
  cifras: CifraProyecto[]; separaciones: SeparacionInforme[]; mora_destacada: MoraDestacada[]; historial: EventoHistorial[] | null;
}
const COLUMNAS_ACTUALIZAR = "id, periodo, estado, origen, updated_at, cifras, separaciones, mora_destacada, historial";

/** Lee todas las filas paginando (PostgREST devuelve máximo 1000 por consulta). */
async function todas<T>(consulta: (desde: number, hasta: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let desde = 0; ; desde += PAGINA) {
    const { data, error } = await consulta(desde, desde + PAGINA - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < PAGINA) return out;
  }
}

/** Los datos sincronizados de SmartHome, leídos una vez para todos los informes. */
async function leerSmarthome(supa: Supa): Promise<DatosSmarthome> {
  const { data: sync, error } = await supa.from("sh_cuotas").select("synced_at").order("synced_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  const [cuotas, abonos, ventas] = await Promise.all([
    todas<CuotaGen>((d, h) => supa.from("sh_cuotas").select("payment_id, prospect_id, project_name, fecha, tipo, programado, motivo_retiro").order("payment_id").range(d, h)),
    todas<AbonoGen>((d, h) => supa.from("sh_abonos").select("id, prospect_id, fecha, monto, motivo_retiro, primera_vez_at").order("id").range(d, h)),
    todas<VentaGen>((d, h) => supa.from("cartera").select("prospect_id, cliente, module, project_name, vigente, retirado_at, total_valor").order("prospect_id").range(d, h)),
  ]);
  // Pagos que el CRM registró para ventas retiradas: SmartHome ya no entrega su plan.
  const retiradas = ventas.filter((v) => v.vigente === false).map((v) => v.prospect_id);
  // Y su cambio de ciclo, que dice qué día desistieron.
  const [eventos, ciclos] = retiradas.length
    ? await Promise.all([
        todas<EventoPagoGen>((d, h) => supa.from("sh_eventos").select("prospect_id, fecha, monto, recibo, contenido").eq("es_pago", true).gt("monto", 0).in("prospect_id", retiradas).order("fecha").range(d, h)),
        todas<EventoCicloGen>((d, h) => supa.from("sh_eventos").select("prospect_id, fecha, contenido").ilike("contenido", "%ciclo de venta de%").in("prospect_id", retiradas).order("event_id").range(d, h)),
      ])
    : [[], []];
  const desistio = fechasDesistimiento(ciclos);
  return { cuotas, abonos, ventas: ventas.map((v) => ({ ...v, desistio_el: desistio.get(v.prospect_id) ?? null })), eventos, sincronizado: (sync?.synced_at as string | undefined) ?? null };
}

/** ¿Hubo una sincronización después del día de corte? Sin ella faltarían los pagos del último día. */
const sincronizadoTrasCorte = (datos: DatosSmarthome, hasta: string) => !!datos.sincronizado && hoyColombia(new Date(datos.sincronizado)) > hasta;

async function generar(supa: Supa, periodo: string, por: Por, cargar: () => Promise<DatosSmarthome>): Promise<Resultado> {
  const corte = rangoCorte(periodo);
  if (corte.hasta >= hoyColombia()) {
    return { status: 409, body: { error: `El período de ${nombrePeriodo(periodo)} cierra el ${corte.hasta}; se genera desde el día siguiente.` } };
  }
  const { data: existe, error: e1 } = await supa.from("cartera_informes").select("id").eq("periodo", periodo).maybeSingle();
  if (e1) throw new Error(e1.message);
  if (existe) return { status: 409, body: { error: `Ya existe el informe de ${nombrePeriodo(periodo)}.`, id: existe.id } };
  const datos = await cargar();
  if (!sincronizadoTrasCorte(datos, corte.hasta)) {
    return { status: 503, body: { error: "SmartHome aún no se sincroniza después del corte; el informe se genera cuando termine la sincronización." } };
  }
  // Mes anterior: el día previo al inicio de este período.
  const mesAnterior = `${new Date(Date.parse(corte.desde) - 86_400_000).toISOString().slice(0, 7)}-01`;
  const { data: previo, error: e3 } = await supa.from("cartera_informes").select("cifras").eq("periodo", mesAnterior).maybeSingle();
  if (e3) throw new Error(e3.message);
  const cascada = cascadaDelMes((previo?.cifras ?? []) as CifraProyecto[]);
  const inf = generarInformeSmarthome(periodo, datos.cuotas, datos.abonos, datos.ventas, datos.sincronizado, datos.eventos);
  const ahora = new Date().toISOString();
  const historial: EventoHistorial[] = [{ accion: "generado", por: por.nombre, por_id: por.id, at: ahora, nota: `Corte del ${corte.desde} al ${corte.hasta}` }];
  const { data, error: e2 } = await supa
    .from("cartera_informes")
    .insert({
      periodo, origen: "smarthome", corte_desde: corte.desde, corte_hasta: corte.hasta, generado_at: ahora,
      cifras: cascada ? [...inf.cifras, cascada] : inf.cifras, separaciones: inf.separaciones, mora_destacada: inf.mora_destacada, detalle: { ...inf.detalle, calculado: ahora },
      historial, creado_por: por.nombre, creado_por_id: por.id,
    })
    .select(COLUMNAS_LISTA)
    .single();
  if (e2) {
    if (e2.code === "23505") return { status: 409, body: { error: `Ya existe el informe de ${nombrePeriodo(periodo)}.` } };
    throw new Error(e2.message);
  }
  return { status: 200, body: { ok: true, generado: true, informe: data } };
}

/** Recalcula un informe generado con lo que hay hoy en SmartHome (solo mientras Operación lo prepara). */
async function actualizar(supa: Supa, actual: InformeGuardado, por: Por, datos: DatosSmarthome): Promise<Resultado> {
  if (actual.origen !== "smarthome") return { status: 409, body: { error: "Solo se actualizan los informes generados desde SmartHome." } };
  if (!enPreparacion({ origen: "smarthome", estado: actual.estado })) {
    return { status: 409, body: { error: `Operación ya aprobó el informe de ${nombrePeriodo(actual.periodo)}: sus cifras quedaron fijas.` } };
  }
  const inf = generarInformeSmarthome(actual.periodo, datos.cuotas, datos.abonos, datos.ventas, datos.sincronizado, datos.eventos);
  const r = aplicarSmarthome(actual, inf);
  const ahora = new Date().toISOString();
  const patch: Record<string, unknown> = {
    cifras: r.cifras, separaciones: r.separaciones, mora_destacada: r.mora_destacada, detalle: { ...inf.detalle, calculado: ahora },
    // El período también se recalcula: si cambia la regla del corte, las columnas no quedan con la vieja.
    corte_desde: inf.detalle.corte.desde, corte_hasta: inf.detalle.corte.hasta,
  };
  // Solo se anota en el historial si algo cambió: el cron recalcula todos los días.
  if (r.cambio) patch.historial = [...(actual.historial ?? []), { accion: "actualizado", por: por.nombre, por_id: por.id, at: ahora, nota: null }];
  // Si alguien guardó algo mientras tanto (Cascada Real, textos), no se pisa.
  const { data, error } = await supa.from("cartera_informes").update(patch).eq("id", actual.id).eq("updated_at", actual.updated_at).select(COLUMNAS_LISTA).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return { status: 409, body: { error: "Alguien cambió el informe mientras se actualizaba. Recarga la página y vuelve a intentarlo." } };
  return { status: 200, body: { ok: true, actualizado: true, cambio: r.cambio, informe: data } };
}

export async function GET(req: NextRequest) {
  if (!syncAutorizado(req)) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const supa = supabaseAdmin();
  const auto: Por = { nombre: "SmartHome (automático)", id: null };
  try {
    let datos: DatosSmarthome | null = null;
    const cargar = async () => (datos ??= await leerSmarthome(supa));

    // 1. El informe del último período cerrado, si falta.
    const periodo = ultimoPeriodoCerrado(hoyColombia());
    let generacion: unknown = "Período anterior a los informes automáticos";
    if (periodo >= PRIMER_PERIODO_AUTOMATICO) {
      const r = await generar(supa, periodo, auto, cargar);
      // Que ya exista es lo normal los días siguientes al corte, y si falta la sincronización
      // se reintenta mañana: ninguno de los dos impide actualizar los demás informes.
      generacion = r.status === 200 ? "generado" : r.body.error;
    }

    // 2. Los que Operación aún prepara (de cualquier mes), con lo que SmartHome haya corregido.
    const { data: abiertos, error } = await supa.from("cartera_informes").select(COLUMNAS_ACTUALIZAR).eq("origen", "smarthome").in("estado", ["borrador", "observado"]);
    if (error) throw new Error(error.message);
    let actualizados = 0, conCambios = 0;
    for (const inf of (abiertos ?? []) as InformeGuardado[]) {
      const r = await actualizar(supa, inf, auto, await cargar());
      if (r.status === 200) { actualizados++; if (r.body.cambio) conCambios++; }
    }
    return NextResponse.json({ ok: true, generacion, actualizados, conCambios });
  } catch (e) {
    console.error("GET /api/cartera/informes/generar", e);
    return NextResponse.json({ error: "No se pudo generar o actualizar el informe" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const u = await exigirModulo("cartera");
  if (esRespuestaAutorizacion(u)) return u;
  if (!preparaInformes(u)) return NextResponse.json({ error: "Solo Operación genera y actualiza los informes de cartera." }, { status: 403 });
  let b: Record<string, unknown> = {};
  try {
    const x: unknown = await req.json();
    if (x && typeof x === "object" && !Array.isArray(x)) b = x as Record<string, unknown>;
  } catch { /* cuerpo vacío o inválido: se valida abajo */ }
  const por: Por = { nombre: u.nombre, id: UUID.test(u.id) ? u.id : null };
  const supa = supabaseAdmin();
  try {
    if (b.accion === "actualizar") {
      if (typeof b.id !== "string" || !UUID.test(b.id)) return NextResponse.json({ error: "Id inválido" }, { status: 400 });
      const { data: actual, error } = await supa.from("cartera_informes").select(COLUMNAS_ACTUALIZAR).eq("id", b.id).maybeSingle();
      if (error) throw new Error(error.message);
      if (!actual) return NextResponse.json({ error: "Informe no encontrado" }, { status: 404 });
      const r = await actualizar(supa, actual as InformeGuardado, por, await leerSmarthome(supa));
      return NextResponse.json(r.body, { status: r.status });
    }
    const periodo = periodoDesdeMes(b.periodo);
    if (!periodo) return NextResponse.json({ error: "Elige el mes del informe" }, { status: 400 });
    const r = await generar(supa, periodo, por, () => leerSmarthome(supa));
    return NextResponse.json(r.body, { status: r.status });
  } catch (e) {
    console.error("POST /api/cartera/informes/generar", e);
    return NextResponse.json({ error: "No se pudo generar o actualizar el informe desde SmartHome" }, { status: 500 });
  }
}
