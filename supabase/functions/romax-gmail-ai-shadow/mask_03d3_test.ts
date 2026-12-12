// GMAIL-IA-03D.3: synthetic cases only. Every name below is invented.
import { maskText, participants } from "./mask.ts";

const same = (value: string) => {
  const out = maskText(value);
  if (out !== value) throw new Error(`changed commercial text: ${JSON.stringify(out)}`);
};
const hides = (value: string, secret: string) => {
  const out = maskText(value);
  if (out.includes(secret)) throw new Error(`leak of ${secret}: ${JSON.stringify(out)}`);
};

Deno.test("03D3 hides a name between dashes before a reference", () => {
  hides("Cambio de techo - Zulema Quispe - SC-0000157011-2026", "Quispe");
  hides("Cambio de techo - Orlena Valdivia - SC-0000157011-2026", "Valdivia");
  if (!maskText("Cambio de techo - Zulema Quispe - SC-0000157011-2026").includes("SC-0000157011-2026")) throw new Error("reference lost");
});
Deno.test("03D3 hides a name followed by a phone, a DNI or an address", () => {
  hides("Contacto de la sede: Tamsin Peralta, 987654321", "Peralta");
  hides("Contacto de la sede: Brisa Cuntur Lazo - 987654321", "Cuntur");
  hides("Ingresa EVELIO CARRION 45678912", "CARRION");
  hides("Cc: Ana Lopez <ana@cliente.example>, Ilsa Torrealba <rg@cliente.example>", "Torrealba");
});
Deno.test("03D3 hides names in attendee lists, even in capitals", () => {
  hides("Asistentes: ELBIA CARRILLO, ONOFRE LUCANO, TEOBALDO RIVAS", "CARRILLO");
  hides("Participantes: Nilda Ccopa Vela; Ubaldo Paredes Soto", "Ccopa");
  hides("Asistente Nombre DNI\nAMBROSIA LEON 45678912\nCELSO NAVARRO 45678913", "LEON");
});
Deno.test("03D3 treats non-breaking spaces like spaces", () => {
  hides("Cc: Ana Lopez <ana@cliente.example>, Ilsa Torrealba <rg@cliente.example>", "Torrealba");
});
Deno.test("03D3 keeps companies, sites, labels and references", () => {
  same("Correctivo Servicios Generales - UTP Lima Sur - SC-0000155948-156922-2026");
  same("Estimados representantes de CENCOSUD RETAIL PERÚ S.A.: solicitamos cotización");
  same("Asistente Nombre DNI");
  same("Ticket Atlas: TK-20261201-123456 | Categoría: Almacén");
  same("Invitación Cóctel Empresarial XPLORA SAP – Arequipa");
  same("VISITA TÉCNICA ROMAX - PV LA MOLINA");
  same("Cambio de techo policarbonato - Plaza Vea Sur - SC-0000157011-2026");
  same("Importe total S/ 12,500.00 + IGV, plazo 15 días");
});
Deno.test("03D3 learns names from a participant header too", () => {
  const people = participants([{ from: "Xiomara Quillahuaman <xq@cliente.example>", body: "" }]);
  if (maskText("Gracias, Quillahuaman.", people).includes("Quillahuaman")) throw new Error("participant name leaked");
});

Deno.test("03D4 hides a name that wraps onto the next line inside a header", () => {
  const header = "Cc: Ilsa Torrealba <ilsa@example.test>, Orlena\nValdivia <orlena@example.test>, Tamsin Peralta <tamsin@example.test>";
  const out = maskText(header);
  for (const secret of ["Orlena", "Valdivia", "Ilsa", "Torrealba", "Tamsin", "Peralta"]) {
    if (out.includes(secret)) throw new Error(`leak of ${secret}: ${JSON.stringify(out)}`);
  }
  hides("Para: Orlena\nValdivia <orlena@example.test>", "Valdivia");
});

Deno.test("03D4 keeps wrapped areas and companies", () => {
  same("Gerente Plaza Vea\nPiura <[correo]>");
  same("Atencion: Area\nComercial <[correo]>");
});
