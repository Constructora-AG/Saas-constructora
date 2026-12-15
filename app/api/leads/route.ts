import { NextRequest, NextResponse } from "next/server";
import { exigirModulo, esRespuestaAutorizacion } from "@/lib/auth/servidor";
import { addLead } from "@/lib/smarthome/client";
import { buildLeadInput } from "@/lib/smarthome/leads";

// POST /api/leads — módulo «marketing».
// Body: { first_name, last_name, email, mobile_number, origin, comment?,
//         projectCode | projectName | projectId(encriptado), locationSourceId?, fieldList? }
//
// Acepta projectCode o projectName y resuelve el ProjectId ENCRIPTADO que exige leadForm.
// Solo se aceptan proyectos de PROJECTS (lib/smarthome/projects.ts).
export async function POST(req: NextRequest) {
  const u = await exigirModulo("marketing");
  if (esRespuestaAutorizacion(u)) return u;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  const built = buildLeadInput(body);
  if ("error" in built) return NextResponse.json({ error: built.error }, { status: 400 });

  try {
    const result = await addLead(built.lead);
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    console.error("POST /api/leads", err);
    return NextResponse.json({ ok: false, error: "No se pudo registrar el lead en Smarthome" }, { status: 502 });
  }
}
