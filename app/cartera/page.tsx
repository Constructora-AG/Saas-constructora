import { supabaseAdmin } from "@/lib/supabase/server";
import { DEMO_CARTERA, DEMO_COBRADORES, supabaseConfigured } from "@/lib/demo";
import { CarteraClient, type CarteraRow, type Cobrador } from "./CarteraClient";
import { IconInfo } from "../icons";
import Actualizado from "@/app/Actualizado";
import { TIPO_SUBSIDIO, creditosVencidos, subsidiosPendientes } from "@/lib/cartera/compute";
import { usuarioServidor } from "@/lib/auth/servidor";
import { preparaInformes, revisaInformes } from "@/lib/auth/modulos";
import { InformeMensual, type ClienteCartera } from "./_informes/InformeMensual";

export const dynamic = "force-dynamic";

export default async function CarteraPage() {
  const demo = !supabaseConfigured();
  let rows: CarteraRow[];
  let cobradores: Cobrador[];

  if (demo) {
    rows = DEMO_CARTERA as CarteraRow[];
    cobradores = DEMO_COBRADORES;
  } else {
    const supa = supabaseAdmin();
    const [{ data: cartera }, { data: gestion }, { data: cobs }, { data: roles }, { data: subsidios }, { data: creditos }] = await Promise.all([
      // Las ventas que SmartHome ya no devuelve (desistidas o anuladas) no se cobran.
      supa.from("cartera").select("*").eq("vigente", true).order("dias_mora", { ascending: false }),
      supa.from("cartera_gestion").select("*"),
      supa.from("cobradores").select("id, nombre").eq("activo", true),
      supa.from("usuarios_rol").select("nombre").in("rol", ["cartera", "administracion"]),
      supa.from("sh_cuotas").select("prospect_id, programado, pagado").eq("tipo", TIPO_SUBSIDIO).eq("vigente", true),
      supa.from("sh_cuotas").select("prospect_id, project_name, fecha, programado, pagado").eq("tipo", 5).eq("vigente", true),
    ]);
    const gMap = new Map((gestion ?? []).map((g: any) => [g.prospect_id, g]));
    const subsidioDe = subsidiosPendientes(subsidios ?? []);
    const creditoDe = creditosVencidos(creditos ?? []);
    rows = (cartera ?? []).map((c: any) => ({
      ...c,
      subsidio_pendiente: subsidioDe.get(c.prospect_id) ?? 0,
      credito_vencido: creditoDe.get(c.prospect_id) ?? null,
      estado: gMap.get(c.prospect_id)?.estado ?? "sin_gestion",
      ultima_gestion_at: gMap.get(c.prospect_id)?.ultima_gestion_at ?? null,
      ultimo_canal: gMap.get(c.prospect_id)?.ultimo_canal ?? null,
    }));
    // Solo el equipo de cartera/cobranza puede registrar gestiones (Yomaira, etc.).
    const carteraNombres = new Set((roles ?? []).map((r: any) => r.nombre));
    const all = (cobs ?? []) as Cobrador[];
    const soloCartera = all.filter((c) => carteraNombres.has(c.nombre));
    cobradores = soloCartera.length ? soloCartera : all;
  }

  // Informe mensual: Operación lo prepara y Subgerencia (permiso «cartera_revision») lo revisa.
  const usuario = demo ? null : await usuarioServidor();
  const clientes: ClienteCartera[] = rows.map((r) => ({ prospect_id: r.prospect_id, cliente: r.cliente, project_name: r.project_name, monto_en_mora: r.monto_en_mora }));

  return (
    <>
      <div className="page-head">
        <h1 className="page-title">Control de cartera</h1>
        <Actualizado tabla="cartera" />
        <p className="page-sub">Consulta qué clientes están retrasados y quiénes al día. Filtra por proyecto, nivel de mora, vencimiento y busca por nombre.</p>
      </div>

      {demo && (
        <div className="info-bar">
          <IconInfo />
          <div><b>Modo demostración</b> — datos de ejemplo. Al conectar Supabase y Smarthome verás tus clientes reales.</div>
        </div>
      )}

      {!demo && <InformeMensual clientes={clientes} puedePreparar={preparaInformes(usuario)} puedeRevisar={revisaInformes(usuario)} />}

      {rows.length === 0 ? (
        <div className="table-wrap" style={{ padding: 24 }}>
          <p style={{ marginTop: 0 }}>Aún no hay cartera cargada. Sincroniza desde Smarthome:</p>
          <pre style={{ background: "var(--surface-2)", border: "1px solid var(--border)", padding: 12, borderRadius: 8, overflowX: "auto", fontSize: 12.5 }}>
{`curl -X POST "http://localhost:3000/api/cartera/sync?secret=TU_CARTERA_SYNC_SECRET"`}
          </pre>
        </div>
      ) : (
        <CarteraClient initialRows={rows} cobradores={cobradores} demo={demo} />
      )}
    </>
  );
}
