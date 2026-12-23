"use client";
// ════════════════════════════════════════════════════════════════════
// Respaldo de un informe generado desde SmartHome. Sus cifras se actualizan con
// SmartHome hasta que se aprueba; aquí también se puede actualizar a demanda.
// Muestra las ventas con mora vieja que siguen pagando y, por proyecto, los pagos del período y el crédito (tipo 5), que no suma en la cartera.
// ════════════════════════════════════════════════════════════════════
import { useCallback, useEffect, useState } from "react";
import { NOMBRE_PROYECTO, enPreparacion, type InformeResumen } from "@/lib/cartera/informes";
import { DIAS_MORA_POR_REVISAR, DIAS_PAGO_RECIENTE, type DetalleSmarthome as Detalle } from "@/lib/cartera/informeSmarthome";
import { COP, fmtFechaHora } from "./comun";
import { PagosDelMes, fechaCorta } from "./ReferenciaSmarthome";

const tarjeta = { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: "var(--radius)", boxShadow: "var(--shadow-xs)", padding: "16px 18px", display: "grid", gap: 14 } as const;

/** Pagos que el CRM registró para ventas retiradas: SmartHome ya no entrega esas ventas. */
function PagosSinSmarthome({ pagos }: { pagos: Detalle["pagosSinSmarthome"] }) {
  if (!pagos?.length) return null;
  const r = { textAlign: "right" as const };
  const total = pagos.reduce((t, p) => t + p.monto, 0);
  return (
    <div style={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderLeft: "4px solid var(--warn)", borderRadius: "var(--radius-sm)", padding: "10px 14px", display: "grid", gap: 8, fontSize: 13 }}>
      <b style={{ color: "var(--text)" }}>
        <span aria-hidden="true" style={{ color: "var(--warn)" }}>! </span>Pagos que no llegan desde SmartHome · {pagos.length} {pagos.length === 1 ? "pago" : "pagos"} por <span className="num">{COP.format(total)}</span>
      </b>
      <span style={{ color: "var(--text-2)" }}>
        Son de ventas que se retiraron de SmartHome (desistidas o anuladas): SmartHome ya no entrega su plan, pero el CRM registró estos pagos en el mes.
        No suman en el informe. Si son recaudo del mes, menciónalos en el análisis o corrígelos en SmartHome.
      </span>
      <div className="table-wrap table-scroll" tabIndex={0} role="region" aria-label="Pagos que no llegan desde SmartHome (desplazable)">
        <table className="clean tabla-compacta" aria-label="Pagos que no llegan desde SmartHome" style={{ fontSize: 12.5 }}>
          <thead>
            <tr>
              <th scope="col">Cliente</th>
              <th scope="col">Registrado en el CRM</th>
              <th scope="col" style={r}>Valor</th>
            </tr>
          </thead>
          <tbody>
            {pagos.map((p, i) => (
              <tr key={`${p.prospect_id}-${p.fecha}-${i}`}>
                <td style={{ whiteSpace: "normal", minWidth: 150 }}>
                  <b>{p.cliente}</b>
                  <span className="cc-dias">{[p.unidad.toLowerCase(), NOMBRE_PROYECTO[p.proyecto]].filter(Boolean).join(" · ")}</span>
                </td>
                <td style={{ whiteSpace: "nowrap" }}>{fechaCorta(p.fecha)}</td>
                <td className="num" style={{ ...r, whiteSpace: "nowrap" }}>{COP.format(p.monto)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Ventas con mora vieja cuyo cliente sigue pagando. */
function PorRevisar({ ventas }: { ventas: Detalle["porRevisar"] }) {
  if (!ventas.length) return null;
  const r = { textAlign: "right" as const };
  return (
    <div style={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderLeft: "4px solid var(--warn)", borderRadius: "var(--radius-sm)", padding: "10px 14px", display: "grid", gap: 8, fontSize: 13 }}>
      <b style={{ color: "var(--text)" }}>
        <span aria-hidden="true" style={{ color: "var(--warn)" }}>! </span>Por revisar en SmartHome · {ventas.length} {ventas.length === 1 ? "venta con mora vieja sigue" : "ventas con mora vieja siguen"} pagando
      </b>
      <span style={{ color: "var(--text-2)" }}>
        Deben desde hace más de {DIAS_MORA_POR_REVISAR} días, pero pagaron en los últimos {DIAS_PAGO_RECIENTE} días antes del corte. Conviene confirmar si el plan de pagos
        está al día. Su mora sí suma en el informe.
      </span>
      <div className="table-wrap table-scroll" tabIndex={0} role="region" aria-label="Ventas por revisar en SmartHome (desplazable)">
        <table className="clean tabla-compacta" aria-label="Ventas por revisar en SmartHome" style={{ fontSize: 12.5 }}>
          <thead>
            <tr>
              <th scope="col">Cliente</th>
              <th scope="col" style={r}>Mora</th>
              <th scope="col" style={r}>Pagó en {DIAS_PAGO_RECIENTE} días</th>
            </tr>
          </thead>
          <tbody>
            {ventas.map((v) => (
              <tr key={v.prospect_id}>
                <td style={{ whiteSpace: "normal", minWidth: 150 }}>
                  <b>{v.cliente}</b>
                  <span className="cc-dias">{[v.unidad.toLowerCase(), NOMBRE_PROYECTO[v.proyecto]].filter(Boolean).join(" · ")}</span>
                </td>
                <td className="num" style={{ ...r, whiteSpace: "nowrap" }}>
                  {COP.format(v.mora)}
                  <span className="cc-dias">desde hace {v.diasMora} días</span>
                </td>
                <td className="num" style={{ ...r, whiteSpace: "nowrap" }}>
                  {COP.format(v.pagadoReciente)}
                  <span className="cc-dias">último {fechaCorta(v.ultimoPago)}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function DetalleSmarthome({ informe, puedeActualizar, onActualizado, aviso = null }: {
  informe: InformeResumen;
  /** Solo quien prepara el informe pide la actualización. */
  puedeActualizar: boolean;
  onActualizado?: (i: InformeResumen, texto: string) => void;
  /** Resultado de la última actualización: el panel se vuelve a montar al cambiar el informe. */
  aviso?: string | null;
}) {
  const [detalle, setDetalle] = useState<Detalle | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actualizando, setActualizando] = useState(false);
  const [resultado, setResultado] = useState<{ ok: boolean; texto: string } | null>(aviso ? { ok: true, texto: aviso } : null);
  const actualizable = enPreparacion(informe);

  const cargar = useCallback(async () => {
    setCargando(true);
    setError(null);
    try {
      const res = await fetch(`/api/cartera/informes?id=${informe.id}`);
      const body = (await res.json().catch(() => ({}))) as { informe?: { detalle?: Detalle | null }; error?: string };
      if (!res.ok) throw new Error(body.error ?? `Error ${res.status}`);
      setDetalle(body.informe?.detalle ?? null);
    } catch {
      setError("No se pudo cargar el respaldo de SmartHome.");
    } finally {
      setCargando(false);
    }
  }, [informe.id]);
  // Se recarga también cuando cambia el informe (por ejemplo, tras actualizarlo).
  useEffect(() => { void cargar(); }, [cargar, informe.updated_at]);

  async function actualizar() {
    setActualizando(true);
    setResultado(null);
    try {
      const res = await fetch("/api/cartera/informes/generar", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: informe.id, accion: "actualizar" }),
      });
      const body = (await res.json().catch(() => ({}))) as { informe?: InformeResumen; cambio?: boolean; error?: string };
      if (!res.ok || !body.informe) throw new Error(body.error ?? "No se pudo actualizar el informe.");
      const texto = body.cambio ? "Cifras actualizadas: SmartHome tenía cambios." : "Sin cambios: las cifras ya coincidían con SmartHome.";
      setResultado({ ok: true, texto });
      onActualizado?.(body.informe, texto);
    } catch (e) {
      setResultado({ ok: false, texto: e instanceof Error ? e.message : "No se pudo actualizar el informe." });
    } finally {
      setActualizando(false);
    }
  }

  // Va sobre el fondo gris del panel del informe: --muted no alcanza 4,5:1 ahí.
  if (cargando && !detalle) return <p role="status" style={{ margin: 0, fontSize: 13, color: "var(--text-2)" }}>Cargando el respaldo de SmartHome…</p>;
  if (error) {
    return (
      <div role="alert" style={{ fontSize: 13, color: "var(--high)" }}>
        {error}{" "}
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void cargar()}>Reintentar</button>
      </div>
    );
  }
  if (!detalle) return <p style={{ margin: 0, fontSize: 13, color: "var(--text-2)" }}>Este informe no tiene guardado el respaldo de SmartHome.</p>;

  return (
    <div style={tarjeta}>
      <div style={{ display: "grid", gap: 8 }}>
        <p style={{ margin: 0, fontSize: 13, color: "var(--text-2)" }}>
          Corte del <b style={{ color: "var(--text)" }}>{fechaCorta(detalle.corte.desde)}</b> al <b style={{ color: "var(--text)" }}>{fechaCorta(detalle.corte.hasta)}</b>.{" "}
          {actualizable
            ? <>Las cifras se actualizan cada día con SmartHome hasta que Operación apruebe el informe. Última actualización: {fmtFechaHora(detalle.calculado ?? informe.generado_at)} (datos sincronizados el {fmtFechaHora(detalle.sincronizado)}).</>
            : <>Las cifras quedaron fijas cuando Operación aprobó el informe (datos de SmartHome sincronizados el {fmtFechaHora(detalle.sincronizado)}).</>}
        </p>
        {actualizable && puedeActualizar && (
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void actualizar()} disabled={actualizando}>
              {actualizando ? "Actualizando…" : "Actualizar ahora con SmartHome"}
            </button>
            {resultado && (
              <span role={resultado.ok ? "status" : "alert"} style={{ fontSize: 12.5, color: resultado.ok ? "var(--text-2)" : "var(--high)" }}>
                {resultado.ok ? <span aria-hidden="true">✓ </span> : <span aria-hidden="true">! </span>}{resultado.texto}
              </span>
            )}
          </div>
        )}
      </div>

      <PorRevisar ventas={detalle.porRevisar} />
      {/* Informes generados antes de este dato no lo tienen guardado hasta su próxima actualización. */}
      <PagosSinSmarthome pagos={detalle.pagosSinSmarthome ?? []} />

      {detalle.proyectos.map((p) => (
        <div key={p.proyecto} style={{ display: "grid", gap: 6 }}>
          <b style={{ fontSize: 13.5, color: "var(--text)" }}>{NOMBRE_PROYECTO[p.proyecto]}</b>
          <span style={{ fontSize: 13, color: "var(--text-2)" }}>
            {/* Informes generados antes de este dato no lo tienen guardado hasta su próxima actualización. */}
            {p.ventasEnMora} {p.ventasEnMora === 1 ? "venta" : "ventas"} en mora al corte
            {(p.moraAnterior ?? 0) > 0 && <>{" · "}de la mora, <b className="num" style={{ color: "var(--text)" }}>{COP.format(p.moraAnterior)}</b> viene de meses anteriores</>}
          </span>
          <span style={{ fontSize: 13, color: "var(--text-2)" }}>
            {(p.registradoTarde ?? 0) > 0 && <>De los pagos del período, <b className="num" style={{ color: "var(--text)" }}>{COP.format(p.registradoTarde)}</b> entraron a SmartHome después del cierre del mes.<br /></>}
            {(p.subsidioPendiente ?? 0) > 0 && <>Ajeno al mes: <b className="num" style={{ color: "var(--text)" }}>{COP.format(p.subsidioPendiente)}</b> en subsidios que faltan por entrar de {p.ventasConSubsidio} {p.ventasConSubsidio === 1 ? "venta" : "ventas"} (no suma en el informe).<br /></>}
            {(p.contado ?? 0) > 0 && <>Ventas de contado: <b className="num" style={{ color: "var(--text)" }}>{COP.format(p.contado)}</b> de {p.ventasContado} {p.ventasContado === 1 ? "venta" : "ventas"} (no suma en el recaudo ni en el programado).<br /></>}
            {(p.porDesistir?.ventas ?? 0) > 0 && <>
              Por desistir: {p.porDesistir.ventas} {p.porDesistir.ventas === 1 ? "venta" : "ventas"} con{" "}
              <b className="num" style={{ color: "var(--text)" }}>{COP.format(p.porDesistir.saldo)}</b> de cuota inicial pendiente (vencido <b className="num" style={{ color: "var(--text)" }}>{COP.format(p.porDesistir.mora)}</b>),{" "}
              <b className="num" style={{ color: "var(--text)" }}>{COP.format(p.porDesistir.subsidio)}</b> de subsidios y <b className="num" style={{ color: "var(--text)" }}>{COP.format(p.porDesistir.credito)}</b> de crédito.
              Nada de esto suma en el informe; sus pagos sí cuentan en el recaudo.<br />
            </>}
            Crédito (desembolso del banco u otra financiación; no suma en la cartera del informe):
            saldo <b className="num" style={{ color: "var(--text)" }}>{COP.format(p.creditoSaldo)}</b>, vencido <b className="num" style={{ color: "var(--text)" }}>{COP.format(p.creditoMora)}</b>
          </span>
          {p.pagos.length
            ? <PagosDelMes pagos={p.pagos} etiqueta={`Pagos del período · ${NOMBRE_PROYECTO[p.proyecto]}`} />
            : <span style={{ fontSize: 13, color: "var(--text-2)" }}>Sin pagos de cuota inicial en el período.</span>}
        </div>
      ))}

      <p className="muted" style={{ margin: 0, fontSize: 11.5 }}>
        Solo cuota inicial, incluidas las cesantías: el crédito y los subsidios van aparte. La mora de cada venta es lo vencido al corte menos lo pagado, con las deudas de meses anteriores, igual que en el reporte de proyección de SmartHome.
      </p>
    </div>
  );
}
