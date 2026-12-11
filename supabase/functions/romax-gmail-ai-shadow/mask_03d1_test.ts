import { maskText } from "./mask.ts";
Deno.test("03D1 removes residual HTML and CID", () => {
  const value = maskText("Oferta &#8199;&#847; [cid:synthetic] descuento");
  if (value.includes("&#") || value.includes("[cid:")) throw new Error("HTML residue");
});
Deno.test("03D1 protects commercial codes", () => {
  for (const ref of ["OC-0000123456-2026", "SC-0000123456-2026", "RMX-2026-1234", "TK-20261201-123456"]) {
    if (!maskText(ref).includes(ref)) throw new Error("reference lost");
  }
});
Deno.test("03D1 masks kilometre address and partial personal names", () => {
  const value = maskText("PANAMERICANA SUR KM 123\nNombre: ejemplo ficticio [persona]");
  if (value.includes("KM 123") || value.includes("ficticio")) throw new Error("privacy leak");
});
