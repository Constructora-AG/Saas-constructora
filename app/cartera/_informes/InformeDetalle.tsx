"use client";
// Vista de un informe de cartera: lectura completa y acciones de Operación (preparar) y Subgerencia (revisar).
import { useId, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  ACCION_LABEL,
  NOMBRE_PROYECTO,
  calcularResumen,
  carteraAtipica,
  enPreparacion,
  faltantesDelInforme,
  formatoVariacion,
  nombrePeriodo,
  type InformeResumen,
  type ProyectoInforme,
  type ResumenInforme,
  type ResumenProyecto,
} from "@/lib/cartera/informes";
import { IconAlert, IconChart, IconCoins, IconWallet } from "../../icons";
import { COP, Cumplimiento, EstadoBadge, ResumenTabla, fmtFechaHora, pct } from "./comun";
import { ReferenciaSmarthome } from "./ReferenciaSmarthome";
import { DetalleSmarthome } from "./DetalleSmarthome";

export type AccionFlujo = "enviar" | "aprobar" | "devolver";

type CampoComparado = "real" | "programado" | "mora" | "carteraTotal";
// Cartera total primero: es la que puede pedir explicación y debe verse sin desplazar la tabla.
const COMPARADOS: { key: CampoComparado; label: string }[] = [
  { key: "carteraTotal", label: "Cartera total" },
  { key: "mora", label: "Cartera en mora" },
  { key: "real", label: "Recaudo real" },
  { key: "programado", label: "Programado" },
];
const CELDA = { padding: "10px 12px" } as const;

/** Celda de comparación: variación (texto + flecha) y valor anterior. */
function Variacion({ actual, anterior }: { actual: number; anterior: number | undefined }) {
  if (anterior === undefined) return <span className="muted">Sin dato anterior</span>;
  const v = anterior > 0 ? (actual - anterior) / anterior : null;
  const txt = v === null ? (actual > 0 ? "Nuevo" : "Sin cambio") : Math.abs(v) < 0.005 ? "Sin cambio" : `${v > 0 ? "▲" : "▼"} ${formatoVariacion(v)}`;
  return (
    <span style={{ display: "block" }}>
      <b style={{ color: "var(--text)" }}>{txt}</b>
      <span className="cc-dias">antes {COP.format(anterior)}</span>
    </span>
  );
}

/** Cifras de este informe frente al informe anterior, con las explicaciones de lo atípico. */
function Comparacion({ informe, resumen, anterior }: { informe: InformeResumen; resumen: ResumenInforme; anterior: InformeResumen | null }) {
  if (!anterior) return <p className="muted" style={{ margin: 0, fontSize: 13 }}>No hay un informe anterior para comparar.</p>;
  const previo = calcularResumen(anterior.cifras, anterior.separaciones, anterior.origen);
  const tuvo = (p: ProyectoInforme) => anterior.cifras.some((x) => x.proyecto === p);
  // Aqua generado (un solo proyecto) frente a un informe manual: se compara con la suma de sus dos etapas.
  const valorAnterior = (p: ProyectoInforme, k: CampoComparado): number | undefined => {
    if (p === "aqua" && !tuvo("aqua") && (tuvo("aqua_e1") || tuvo("aqua_e2"))) {
      return previo.proyectos.filter((x) => x.proyecto === "aqua_e1" || x.proyecto === "aqua_e2").reduce((t, x: ResumenProyecto) => t + x[k], 0);
    }
    const ant = previo.proyectos.find((x) => x.proyecto === p);
    return tuvo(p) && ant ? ant[k] : undefined;
  };
  const cambioDeOrigen = (anterior.origen ?? "manual") !== (informe.origen ?? "manual");
  // Solo se muestran las explicaciones que existen (ya no se exigen).
  const atipicos = carteraAtipica(informe.cifras, anterior).filter((a) => a.justificacion);
  return (
    <>
      {cambioDeOrigen && (
        <div className="info-bar" role="note" style={{ margin: 0 }}>
          <IconAlert />
          <div>
            {informe.origen === "smarthome" ? <>{nombrePeriodo(anterior.periodo)} se digitó a mano y este informe sale de SmartHome</> : <>{nombrePeriodo(anterior.periodo)} salió de SmartHome y este informe se digitó a mano</>}:
            las cifras pueden diferir por cómo quedó registrado cada dato en SmartHome (por ejemplo, ventas nuevas o pagos corregidos), no necesariamente por un cambio real de la cartera.
          </div>
        </div>
      )}
      <div className="table-wrap table-scroll">
        <table className="clean" aria-label={`Variación frente a ${nombrePeriodo(anterior.periodo)}`}>
          <thead>
            <tr>
              <th scope="col" style={CELDA}>Proyecto</th>
              {COMPARADOS.map((c) => <th key={c.key} scope="col" style={CELDA}>{c.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {resumen.proyectos.map((p) => {
              return (
                <tr key={p.proyecto}>
                  <td style={{ ...CELDA, whiteSpace: "normal", minWidth: 120 }}><b>{p.nombre}</b></td>
                  {COMPARADOS.map((c) => {
                    return (
                      <td key={c.key} style={CELDA}>
                        <Variacion actual={p[c.key]} anterior={valorAnterior(p.proyecto, c.key)} />
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {atipicos.length > 0 && (
        <div style={{ display: "grid", gap: 6 }}>
          <b style={{ fontSize: 13, color: "var(--text)" }}>Explicaciones de quien subió el informe</b>
          <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4, fontSize: 13 }}>
            {atipicos.map((a) => (
              <li key={a.proyecto}>
                <b>{NOMBRE_PROYECTO[a.proyecto]}</b> · cartera total {formatoVariacion(a.variacion)} ({COP.format(a.anterior)} → {COP.format(a.actual)}):{" "}
<span style={{ whiteSpace: "pre-wrap" }}>«{a.justificacion}»</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

export function InformeDetalle({
  informe,
  anterior,
  puedePreparar,
  puedeRevisar,
  onEditar,
  onFlujo,
  onAbrirAdjunto,
  onActualizado,
  avisoSmarthome,
  pie,
}: {
  informe: InformeResumen;
  /** Informe anterior más reciente, para la comparación (null si no hay). */
  anterior: InformeResumen | null;
  /** Operación: completa el informe, lo aprueba y lo envía. */
  puedePreparar: boolean;
  /** Subgerencia: lo aprueba o lo devuelve. */
  puedeRevisar: boolean;
  onEditar: () => void;
  /** Cambia el estado del informe; devuelve el error o null. */
  onFlujo: (accion: AccionFlujo, nota: string) => Promise<string | null>;
  onAbrirAdjunto: () => void;
  /** Un informe generado se actualizó desde SmartHome (para refrescar la lista). */
  onActualizado?: (i: InformeResumen, texto: string) => void;
  avisoSmarthome?: string | null;
  /** Pie fijo del panel donde van las acciones (si no hay, quedan al final del contenido). */
  pie?: HTMLElement | null;
}) {
  const uid = useId();
  const resumen = useMemo(() => calcularResumen(informe.cifras, informe.separaciones, informe.origen), [informe]);
  const preparando = enPreparacion(informe);
  const faltan = preparando ? faltantesDelInforme(informe) : [];
  const [devolviendo, setDevolviendo] = useState(false);
  const [nota, setNota] = useState("");
  const [ocupado, setOcupado] = useState<AccionFlujo | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function mover(accion: AccionFlujo) {
    setError(null);
    if (accion === "devolver" && !nota.trim()) { setError("Escribe qué debe corregir Operación."); return; }
    setOcupado(accion);
    // Si sale bien, el panel se vuelve a montar con el informe actualizado.
    const err = await onFlujo(accion, nota.trim());
    setOcupado(null);
    if (err) setError(err);
  }

  const sub = resumen.subtotal;
  const separacionesTotal = informe.separaciones.reduce((s, x) => s + x.valor, 0);
  const moraTotal = informe.mora_destacada.reduce((s, x) => s + x.valor, 0);

  return (
    <div style={{ display: "grid", gap: 20 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <EstadoBadge informe={informe} />
        <span className="muted" style={{ fontSize: 12.5 }}>
          {informe.origen === "smarthome"
            ? <>Generado desde SmartHome el {fmtFechaHora(informe.generado_at)}
              {informe.enviado_at && !preparando && <> · enviado a Subgerencia {fmtFechaHora(informe.enviado_at)}</>}
              {informe.estado === "aprobado" && informe.revisado_por && <> · aprobado por {informe.revisado_por}, {fmtFechaHora(informe.revisado_at)}</>}</>
            : <>Registrado por <b>{informe.creado_por ?? "—"}</b>{informe.revisado_por && informe.revisado_at && <> · revisado por {informe.revisado_por}, {fmtFechaHora(informe.revisado_at)}</>}</>}
        </span>
      </div>

      {informe.estado === "observado" && informe.observaciones && (
        <div className="info-bar" role="note" style={{ background: "var(--warn-soft)", color: "var(--text)" }}>
          <IconAlert />
          <div><b>Subgerencia pidió corregir:</b> <span style={{ whiteSpace: "pre-wrap" }}>{informe.observaciones}</span></div>
        </div>
      )}
      {faltan.length > 0 && (
        <div className="info-bar" role="note">
          <IconAlert />
          <div><b>Informe incompleto.</b> Falta: {faltan.join("; ")}.{puedePreparar && <> Complétalo con «Editar Cascada Real y textos».</>}</div>
        </div>
      )}

      {/* Generado: el respaldo de sus cifras (pagos, crédito y ventas por revisar), para todos. */}
      {informe.origen === "smarthome" && (
        <section aria-labelledby={`${uid}-sh`} style={{ display: "grid", gap: 8 }}>
          <h3 id={`${uid}-sh`} className="section-title" style={{ margin: 0 }}>Datos de SmartHome</h3>
          <DetalleSmarthome informe={informe} puedeActualizar={puedePreparar} onActualizado={onActualizado} aviso={avisoSmarthome} />
        </section>
      )}

      {/* Manual: solo con el permiso, y primero: lo que más se mira es si el recaudo del mes coincide con Smarthome. */}
      {puedeRevisar && informe.origen !== "smarthome" && (
        <section aria-labelledby={`${uid}-sh`} style={{ display: "grid", gap: 8 }}>
          <h3 id={`${uid}-sh`} className="section-title" style={{ margin: 0 }}>Referencia Smarthome</h3>
          <ReferenciaSmarthome informe={informe} />
        </section>
      )}

      <div className="kpis" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))" }}>
        <div className="kpi"><div className="kpi-head"><span className="kpi-ico s-ok"><IconCoins /></span><span className="kpi-label">Recaudo real</span></div><div className="kpi-value" style={{ fontSize: 20 }}>{COP.format(sub.real)}</div><div className="kpi-foot">programado {COP.format(sub.programado)}</div></div>
        <div className="kpi"><div className="kpi-head"><span className="kpi-ico s-brand"><IconChart /></span><span className="kpi-label">Cumplimiento</span></div><div className="kpi-value" style={{ fontSize: 20 }}>{pct(sub.cumplimiento)}</div><div className="kpi-foot">{sub.cumplimiento === null ? "sin recaudo programado" : sub.real >= sub.programado ? `superó la meta en ${COP.format(sub.real - sub.programado)}` : `faltaron ${COP.format(sub.programado - sub.real)}`}</div></div>
        <div className="kpi"><div className="kpi-head"><span className="kpi-ico s-high"><IconAlert /></span><span className="kpi-label">Cartera en mora</span></div><div className="kpi-value" style={{ fontSize: 20 }}>{COP.format(sub.mora)}</div><div className="kpi-foot">{pct(sub.indicadorCartera, "—")} de la cartera total</div></div>
        <div className="kpi"><div className="kpi-head"><span className="kpi-ico"><IconWallet /></span><span className="kpi-label">Cartera total</span></div><div className="kpi-value" style={{ fontSize: 20 }}>{COP.format(sub.carteraTotal)}</div><div className="kpi-foot">al cierre del mes</div></div>
      </div>

      <section aria-labelledby={`${uid}-cifras`} style={{ display: "grid", gap: 8 }}>
        <h3 id={`${uid}-cifras`} className="section-title" style={{ margin: 0 }}>Cifras por proyecto</h3>
        <ResumenTabla resumen={resumen} caption={`Cifras por proyecto de ${nombrePeriodo(informe.periodo)}`} />
        <span className="muted" style={{ fontSize: 12 }}>Recaudo real = recaudo pagado − separaciones · Ind. cartera = cartera en mora ÷ cartera total.</span>
      </section>

      <section aria-labelledby={`${uid}-comp`} style={{ display: "grid", gap: 8 }}>
        <h3 id={`${uid}-comp`} className="section-title" style={{ margin: 0 }}>
          Comparación con {anterior ? nombrePeriodo(anterior.periodo) : "el informe anterior"}
        </h3>
        <Comparacion informe={informe} resumen={resumen} anterior={anterior} />
      </section>

      <section aria-labelledby={`${uid}-sep`} style={{ display: "grid", gap: 8 }}>
        <h3 id={`${uid}-sep`} className="section-title" style={{ margin: 0 }}>Separaciones eliminadas del proyectado</h3>
        {informe.separaciones.length === 0 ? (
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>No se reportaron separaciones eliminadas.</p>
        ) : (
          <div className="table-wrap table-scroll">
            <table className="clean" aria-label="Separaciones eliminadas">
              <thead><tr><th scope="col">Cliente</th><th scope="col">Proyecto</th><th scope="col">Lote / manzana</th><th scope="col" style={{ textAlign: "right" }}>Valor</th></tr></thead>
              <tbody>
                {informe.separaciones.map((s, i) => (
                  <tr key={i}>
                    <td><b>{s.cliente}</b></td>
                    <td>{NOMBRE_PROYECTO[s.proyecto]}</td>
                    <td>{[s.lote && `Lote ${s.lote}`, s.manzana && `Manzana ${s.manzana}`].filter(Boolean).join(", ") || "—"}</td>
                    <td className="num" style={{ textAlign: "right" }}>{COP.format(s.valor)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><td colSpan={3} style={{ fontWeight: 600 }}>Total</td><td className="num" style={{ textAlign: "right" }}><b>{COP.format(separacionesTotal)}</b></td></tr></tfoot>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby={`${uid}-mora`} style={{ display: "grid", gap: 8 }}>
        <h3 id={`${uid}-mora`} className="section-title" style={{ margin: 0 }}>Clientes en mora destacados</h3>
        {informe.mora_destacada.length === 0 ? (
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>No se destacaron clientes en mora.</p>
        ) : (
          <div className="table-wrap table-scroll">
            <table className="clean" aria-label="Clientes en mora destacados">
              <thead><tr><th scope="col">Cliente</th><th scope="col">Proyecto</th><th scope="col">Detalle</th><th scope="col" style={{ textAlign: "right" }}>Valor en mora</th></tr></thead>
              <tbody>
                {informe.mora_destacada.map((m, i) => (
                  <tr key={i}>
                    <td><b>{m.cliente}</b><span className="cc-dias">{m.prospect_id ? "Vinculado a la cartera" : "Sin vincular"}</span></td>
                    <td>{NOMBRE_PROYECTO[m.proyecto]}</td>
                    <td style={{ whiteSpace: "normal", minWidth: 180 }}>{m.detalle || "—"}</td>
                    <td className="num" style={{ textAlign: "right" }}>{COP.format(m.valor)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><td colSpan={3} style={{ fontWeight: 600 }}>Total</td><td className="num" style={{ textAlign: "right" }}><b>{COP.format(moraTotal)}</b></td></tr></tfoot>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby={`${uid}-analisis`} style={{ display: "grid", gap: 8 }}>
        <h3 id={`${uid}-analisis`} className="section-title" style={{ margin: 0 }}>Análisis del mes</h3>
        <p style={{ margin: 0, whiteSpace: "pre-wrap", fontSize: 13.5, color: "var(--text-2)" }}>{informe.analisis || <span className="muted">{informe.adjunto_nombre ? "Sin análisis escrito; ver la presentación adjunta." : "Sin análisis."}</span>}</p>
        <h3 className="section-title" style={{ margin: "8px 0 0" }}>Propuestas y recomendaciones</h3>
        <p style={{ margin: 0, whiteSpace: "pre-wrap", fontSize: 13.5, color: "var(--text-2)" }}>{informe.recomendaciones || <span className="muted">Sin recomendaciones.</span>}</p>
      </section>

      <section aria-labelledby={`${uid}-adj`} style={{ display: "grid", gap: 8 }}>
        <h3 id={`${uid}-adj`} className="section-title" style={{ margin: 0 }}>Presentación o soporte</h3>
        {informe.adjunto_nombre ? (
          <div><button type="button" className="btn btn-ghost btn-sm" onClick={onAbrirAdjunto}>Abrir «{informe.adjunto_nombre}»</button></div>
        ) : (
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>Sin adjunto.</p>
        )}
      </section>

      <section aria-labelledby={`${uid}-hist`} style={{ display: "grid", gap: 8 }}>
        <h3 id={`${uid}-hist`} className="section-title" style={{ margin: 0 }}>Historial</h3>
        <ol style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 6, fontSize: 13 }}>
          {[...informe.historial].reverse().map((h, i) => (
            <li key={i}>
              <b>{ACCION_LABEL[h.accion] ?? h.accion}</b> · {h.por} · <span className="muted">{fmtFechaHora(h.at)}</span>
              {h.nota && <div className="muted" style={{ whiteSpace: "pre-wrap" }}>«{h.nota}»</div>}
            </li>
          ))}
        </ol>
      </section>

      {/* Acciones: en el pie fijo del panel. */}
      {(() => { const acciones = (
        <div style={{ display: "grid", gap: 10 }}>
          {devolviendo && (
            <label className="field">
              Qué debe corregir Operación *
              <textarea className="input" rows={3} value={nota} autoFocus onChange={(e) => { setNota(e.target.value); setError(null); }}
                placeholder="Ej. Revisar el pago de Cascada Real de este mes." style={{ resize: "vertical", fontFamily: "inherit" }} />
            </label>
          )}
          {error && <div role="alert" style={{ color: "var(--high)", fontSize: 13 }}>{error}</div>}
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "flex-end", alignItems: "center" }}>
            {preparando && puedePreparar ? (
              <>
                <button type="button" className="btn btn-ghost" disabled={ocupado !== null} onClick={onEditar}>Editar Cascada Real y textos</button>
                <button type="button" className="btn btn-primary" disabled={ocupado !== null || faltan.length > 0} onClick={() => void mover("enviar")}>
                  {ocupado === "enviar" ? "Enviando…" : "Aprobar y enviar a Subgerencia"}
                </button>
              </>
            ) : informe.estado === "enviado" && puedeRevisar ? (
              devolviendo ? (
                <>
                  <button type="button" className="btn btn-ghost" disabled={ocupado !== null} onClick={() => { setDevolviendo(false); setNota(""); setError(null); }}>Cancelar</button>
                  <button type="button" className="btn btn-peligro" disabled={ocupado !== null} onClick={() => void mover("devolver")}>{ocupado === "devolver" ? "Devolviendo…" : "Devolver a Operación"}</button>
                </>
              ) : (
                <>
                  <button type="button" className="btn btn-ghost" disabled={ocupado !== null} onClick={() => { setDevolviendo(true); setError(null); }}>Devolver con observaciones…</button>
                  <button type="button" className="btn btn-primary" disabled={ocupado !== null} onClick={() => void mover("aprobar")}>{ocupado === "aprobar" ? "Aprobando…" : "Aprobar informe"}</button>
                </>
              )
            ) : (
              <span style={{ fontSize: 12.5, color: "var(--text-2)" }}>
                {preparando ? "Operación aún prepara este informe." : informe.estado === "enviado" ? "En revisión de Subgerencia: no se puede cambiar." : "Informe aprobado: ya no se puede cambiar."}
              </span>
            )}
          </div>
        </div>
      ); return pie ? createPortal(acciones, pie) : acciones; })()}
    </div>
  );
}
