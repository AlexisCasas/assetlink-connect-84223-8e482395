// Hides personal identifiers before text leaves the mailbox: to the model, to the labelling
// screen and to anything stored. Request references (SC-…, RMX-…) and dates survive.
// Names of people and companies are NOT detected; that limit is documented.
const NOT_REFERENCE = "(?<![A-Za-z0-9-])(?<!\\b(?:SC|RMX) )";
const RULES: [RegExp, string][] = [
  [/\b(?:https?:\/\/|www\.)[^\s<>"')\]]+/gi, "[enlace]"],
  [/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[correo]"],
  // Bank accounts and cards: 13 digits or more, possibly grouped.
  [new RegExp(NOT_REFERENCE + "\\d(?:[ -]?\\d){12,22}(?!\\d)", "g"), "[cuenta]"],
  // RUC.
  [new RegExp(NOT_REFERENCE + "(?:10|15|17|20)\\d{9}(?!\\d)", "g"), "[ruc]"],
  // Phones: international, Peruvian mobile and landline.
  [/\+\d{1,3}(?:[ .-]?\(?\d{1,4}\)?){2,5}/g, "[telefono]"],
  [new RegExp(NOT_REFERENCE + "9\\d{2}[ .-]?\\d{3}[ .-]?\\d{3}(?!\\d)", "g"), "[telefono]"],
  [/\(0\d{1,2}\)[ .-]?\d{3}[ .-]?\d{3,4}(?!\d)/g, "[telefono]"],
  [new RegExp(NOT_REFERENCE + "0\\d{1,2}[ -]\\d{3}[ -]?\\d{4}(?!\\d)", "g"), "[telefono]"],
  // DNI.
  [new RegExp(NOT_REFERENCE + "(?<!\\d[.,])\\d{8}(?![\\d-]|[.,]\\d)", "g"), "[dni]"],
];

export function maskText(text: string): string {
  return RULES.reduce((out, [pattern, label]) => out.replace(pattern, label), text);
}
