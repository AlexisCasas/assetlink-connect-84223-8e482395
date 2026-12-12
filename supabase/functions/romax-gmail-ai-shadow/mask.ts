// Hides personal identifiers before text leaves the mailbox: to the model, to the labelling
// screen and to anything stored. Company names, amounts, dates and request references
// (SC-…, RMX-…) survive, because the classification needs them.
// Names of people and exact addresses are found by rules, not by understanding the text:
// an unusual name written alone can get through. That limit is documented.
const NOT_REFERENCE = "(?<![A-Za-z0-9-])(?<!\\b(?:SC|RMX) )";
// ACT-03a: labelled numbers and addresses the generic rules below do not recognise.
const LABELLED: [RegExp, string][] = [
  // Short bank accounts: only after a word that says it is one.
  [/(?<![\p{L}])((?:cta|cuenta|cci)(?![\p{L}])\.?(?:[ \t]*(?:cte\.?|corriente|de ahorros?|ahorros?|en soles|soles|en d[oó]lares|d[oó]lares|interbancari[ao]|n[°º]\.?|nro\.?|n[uú]mero|[:#-]))*[ \t]*)\d(?:[ -]?\d){6,24}(?!\d)/giu, "$1[cuenta]"],
  [/(?<![\p{L}])((?:pasaporte|carn[eé] de extranjer[ií]a)[ \t]*(?:n[°º]\.?|nro\.?|:)?[ \t]*)[A-Z]{0,2}\d{6,12}(?!\d)/giu, "$1[documento]"],
  [/(?<![\p{L}])((?:C\.E\.|CE)[ \t]*(?:n[°º]\.?|nro\.?|:)?[ \t]*)\d{8,12}(?!\d)/gu, "$1[documento]"],
];

const RULES: [RegExp, string][] = [
  [/\b(?:https?:\/\/|www\.)[^\s<>"')\]]+/gi, "[enlace]"],
  [/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[correo]"],
  // Links written without a scheme, with a path: shared folders, short links, tracking.
  [/(?<![\p{L}\d@.-])(?:[a-z0-9-]+\.)+(?:com|pe|net|org|io|ly|me|co|app|link|gl)\/[^\s<>"')\]]*/giu, "[enlace]"],
  // Exact addresses: a street with its number or kilometre. A street name alone often names a site.
  [
    new RegExp(
      "(?<![\\p{L}\\d])(?:av(?:\\.|da\\.?|enida)?|jr\\.?|jir[oó]n|calle|ca\\.|psje\\.?|pje\\.?|pasaje|prolongaci[oó]n|prol\\.|carretera|alameda|malec[oó]n)(?![\\p{L}])\\.?" +
        "[ \\t]*(?:[\\p{L}\\d'.°º-]+[ \\t]+){0,6}?(?:(?:n[°º]\\.?|nro\\.?|n\\.|#|km\\.?)[ \\t]*)?\\d{1,5}(?:\\.\\d)?(?![\\d/\\p{L}]|[.,]\\d)" +
        "(?![ \\t]*(?:m2|m²|ml|mts?|metros|und|unid\\p{L}*|d[ií]as|pisos|puertas)(?![\\p{L}]))" +
        "(?:[ \\t]*(?:n[°º]\\.?|nro\\.?|#)[ \\t]*\\d{1,5})?" +
        "(?:[ \\t]*,?[ \\t]*(?:int|interior|of|oficina|dpto|depto|piso)\\.?[ \\t]*\\d{1,4})?",
      "giu",
    ),
    "[direccion]",
  ],
  [/(?<![\p{L}\d])mz\.?[ \t]*[a-z0-9]{1,3}[ \t,-]*(?:lt|lte|lote)\.?[ \t]*\d{1,4}/giu, "[direccion]"],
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

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const words = (list: string) => new Set(list.trim().split(/\s+/));

// Common first names in Peru. Month names and everyday words (julio, rosa, luz) are left out.
const FIRST_NAMES = words(`
  aaron abel abraham adolfo adrian adriana agustin alan alberto aldo alejandra alejandro alex alexander alexandra alexis
  alfonso alfredo alicia alonso alvaro amalia amanda ana analia andrea andres angel angela angelica anthony antonio
  araceli arturo augusto aurora beatriz benjamin berenice bertha brenda brian bruno carla carlos carmen carolina cecilia
  cesar christian cinthia cindy clara claudia claudio cristhian cristian cristina cynthia daniel daniela dante dario david
  dayana deisy denis denisse diana diego dina dora edgar edith eduardo edwin elena elias elisa elizabeth elmer elsa elvis
  emilio emma enrique erick erika ernesto esteban esther evelyn fabian fabiola fatima federico felipe felix fernanda
  fernando fiorella flavio flor francisco franco franklin fredy gabriel gabriela gaby genesis george gerardo german
  gianfranco gina giovanna giovanni gisela giuliana gladys gloria gonzalo grace graciela grecia gustavo guillermo hans
  hector helen henry hernan hilda hugo ignacio ines ingrid irene iris isaac isabel israel ivan ivonne jackeline jaime
  james janet janeth javier jazmin jean jefferson jenny jeremy jesica jessica jesus jimena jimmy joan joaquin joel
  johana johanna john johnny jonathan jorge jose josue juan juana juanita judith julia julian juliana julissa junior
  karen karina karla katherine katia kelly kevin kiara kimberly lady laura leonardo leslie leticia lidia liliana linda
  lisbeth liset lizbeth lorena lourdes lucero lucia luciana luis luisa lupe magaly manuel marcela marcelo marco marcos
  margarita maria mariana maribel maricarmen marilyn marina mario marisol maritza marlene marta martha martin mary
  mateo mauricio max mayra melissa mercy michael michelle miguel milagros milton mirian miriam moises monica nadia
  nancy natalia natalie natalio nathaly nelly nelson nestor nicolas nicole nilda noelia noemi nora norma octavio olga
  omar orlando oscar pablo paola patricia patricio paul paula pedro percy peter piero rafael ramiro ramon raquel raul
  rebeca renato renzo ricardo richard rina robert roberto rocio rodolfo rodrigo roger rolando romina ronald rosario
  rosaura roxana ruben ruth sabrina sally samuel sandra sandro santiago sara saul sebastian segundo sergio sheyla
  silvana silvia sofia sonia stefany stephanie susan susana tania tatiana teresa thalia tito tomas ursula valeria
  vanessa veronica vicente victor victoria vilma violeta virginia vivian walter wendy wilfredo william wilmer wilson
  ximena yadira yanet yesenia yolanda yovana yuri zoila
  frank willy yvan jhon yhon jhonatan jhonny kenny deivid brayan bryan jhoel anderson yessica yessenia
  lizeth katty shirley yeni yenny
`);

// Words that follow a greeting or sit in a signature without being anybody's name.
// Spelled without accents: every comparison is made on folded text.
const NOT_A_NAME = words(`
  senor senora senores sres sr sra srta todos todas equipo area cliente clientes proveedor proveedores colega colegas
  buenos buenas buen dia dias tardes noches estimado estimada estimados estimadas hola saludos atentamente atte
  cordialmente gracias favor adjunto adjunta cotizacion cotizaciones propuesta presupuesto solicitud requerimiento
  servicio servicios trabajo trabajos mantenimiento compras ventas logistica operaciones administracion gerencia
  jefatura coordinacion coordinador coordinadora supervisor supervisora jefe jefa gerente asistente analista residente
  ingeniero ingenieria proyecto proyectos infraestructura facturacion contabilidad soporte notificaciones informes info
  tienda sede local oficina planta almacen obra piso torre pabellon sac saa srl eirl sa corp corporacion grupo empresa
  company holding retail center peru lima norte sur este oeste centro mall plaza real san santa santo universidad
  instituto clinica banco municipalidad el la los las un una de del por para con sin que se su mi nos les le lo en al
  es son ante segun asunto fecha enviado
`);
// Ordinary words that can precede a name. Removal of the words before a detected name stops here.
const ORDINARY = words(`
  a e o u ni ya no si me te ha he fue sera esta estan estoy estamos hay ver como cuando donde
  visita visitar coordinar coordine coordinen coordinando contactar contacte contacten llamar llame llamen
  escribir escriba hablar habla indicar indica informar informa enviar envie envien remitir adjuntar
  cotizar cotice coticen cotizacion requerimos requiere necesitamos necesita solicitamos solicita
  pedimos confirmar confirme confirmen atender atienda reunion llamada correo copia atencion
  pintura obra trabajo trabajos visitas acceso ingreso entrega revision soy llamo nombre
`);
const HONORIFIC = /^(sr|sra|srta|senor|senora|senorita|ing|arq|lic|dr|dra|don|dona|mg)$/;
const GREETING = /^(estimado|estimada|querido|querida|hola|dear)$/;
const CONNECTOR = /^(de|del|la|las|los)$/;
const PLACE_PREFIX = /^(san|santa|santo|av|avenida|jr|jiron|calle)$/;
const COMPANY_MARK = /(?<![\p{L}])(s\.?a\.?c|s\.?r\.?l|e\.?i\.?r\.?l|s\.?a\.?a?)\.?(?![\p{L}])/iu;
const CLOSING = /^\s*(saludos( cordiales)?|atentamente|atte\.?|cordialmente|gracias|slds\.?)[\s,.!:]*$/i;

/** Who takes part in a conversation: name words to hide, and company words to keep. */
export type People = { names: Set<string>; companies: Set<string> };
export type Participant = { from: string; body: string; payload?: unknown };

export function participants(messages: Participant[]): People {
  const entries: string[] = [];
  for (const m of messages) {
    entries.push(m.from);
    const headers = (m.payload as { headers?: { name: string; value: string }[] } | undefined)?.headers ?? [];
    entries.push(...headers.filter((h) => /^(from|to|cc|bcc|reply-to)$/i.test(h.name)).map((h) => h.value));
    // Quoted and forwarded headers inside the text.
    for (const line of m.body.matchAll(/^[\s>*]*(?:de|from|para|to|cc)\s*:\s*(.+)$/gim)) entries.push(line[1]);
  }
  const companies = new Set<string>();
  for (const entry of entries) {
    for (const address of entry.matchAll(/@([A-Za-z0-9.-]+)/g)) {
      for (const label of fold(address[1]).split(".")) {
        if (label.length > 2 && !["com", "edu", "gob", "net", "org", "gmail", "hotmail", "outlook", "yahoo"].includes(label)) companies.add(label);
      }
    }
  }
  const names = new Set<string>();
  for (const entry of entries) {
    for (const part of entry.split(/[;>]/)) {
      const display = part.replace(/<.*$/, "").replace(/\[?mailto:.*$/i, "").replace(/\S+@\S+/g, " ").replace(/["']/g, " ");
      for (const segment of display.split(/[-|/()\[\],:_]/)) {
        const found = (segment.match(/\p{L}+/gu) ?? []).map(fold);
        if (!found.length || found.length > 5 || COMPANY_MARK.test(segment)) continue;
        // An area or a company, not a person.
        if (found.some((w) => (NOT_A_NAME.has(w) && !CONNECTOR.test(w)) || companies.has(w)) || companies.has(found.join(""))) continue;
        if (found.length === 1 && !FIRST_NAMES.has(found[0])) continue;
        for (const w of found) if (w.length > 2 && !CONNECTOR.test(w)) names.add(w);
      }
    }
  }
  return { names, companies };
}

function maskPeople(text: string, people: People): string {
  const tokens = [...text.matchAll(/\p{L}+/gu)].map((m) => ({ start: m.index!, end: m.index! + m[0].length, raw: m[0], key: fold(m[0]) }));
  const between = (a: number, b: number) => text.slice(tokens[a].end, tokens[b].start);
  const canBeName = (i: number) => {
    const t = tokens[i];
    return t.raw.length > 1 && /^\p{Lu}/u.test(t.raw) && !HONORIFIC.test(t.key) && !NOT_A_NAME.has(t.key) && !people.companies.has(t.key);
  };
  const starts = (i: number) => {
    if (!canBeName(i)) return false;
    const t = tokens[i];
    if (people.names.has(t.key) && t.key.length > 2) return true;
    const previous = i > 0 ? tokens[i - 1].key : "";
    if (FIRST_NAMES.has(t.key) && !PLACE_PREFIX.test(previous)) return true;
    return i > 0 && (HONORIFIC.test(previous) || GREETING.test(previous)) && /^[.,]?[ \t]+$/.test(between(i - 1, i));
  };
  let out = "", copied = 0;
  for (let i = 0; i < tokens.length; i++) {
    if (!starts(i)) continue;
    let end = i;
    for (let j = i + 1, taken = 0; j < tokens.length && taken < 3 && /^[ \t]+$/.test(between(j - 1, j)); j++) {
      if (canBeName(j)) {
        end = j;
        taken++;
      } else if (!CONNECTOR.test(tokens[j].key)) break;
    }
    out += text.slice(copied, tokens[i].start) + "[persona]";
    copied = tokens[end].end;
    i = end;
  }
  return out + text.slice(copied);
}

/** The line under "Saludos" or "Atentamente" is usually who signs, even with an unknown name. */
function maskSignatures(text: string, people: People): string {
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (!CLOSING.test(lines[i])) continue;
    let next = i + 1;
    while (next < lines.length && !lines[next].trim()) next++;
    const line = lines[next]?.trim() ?? "";
    if (!/^\p{Lu}[\p{L}'.]*(?:[ \t]+(?:(?:de|del|la)[ \t]+)?\p{Lu}[\p{L}'.]*){1,4}$/u.test(line) || COMPANY_MARK.test(line)) continue;
    const found = (line.match(/\p{L}+/gu) ?? []).map(fold);
    if (found.some((w) => (NOT_A_NAME.has(w) && !CONNECTOR.test(w)) || people.companies.has(w))) continue;
    lines[next] = "[persona]";
  }
  return lines.join("\n");
}


const NAME_WORD = "(?:\\p{Lu}[\\p{Ll}'’]+|\\p{Lu}{3,})";
const NAME_SEQUENCE = NAME_WORD + "(?:[ \\t]+" + NAME_WORD + "){1,2}";
const LIST_LABEL = "(?:asistentes?|participantes?|nombres?(?: y apellidos)?|contactos?|responsables?|residentes?|personal|atenci[oó]n|solicitante|ingresantes?|invitados?)";

/** Two to three capitalised words with nothing that marks an area, a place or a company. */
function looksLikeName(value: string): boolean {
  const tokens = (value.match(/\p{L}+/gu) ?? []).map(fold);
  return tokens.length >= 2 && tokens.length <= 3 && tokens.every((w) => w.length > 2 && !NOT_A_NAME.has(w)) && !COMPANY_MARK.test(value);
}

// Names around identifiers: "Name, [telefono]", "NAME [dni]", lists after "Asistentes:", and
// "- Name - SC-…" in a subject. Heuristic: a name written alone and unannounced can still pass.
function maskNamesNearIdentifiers(text: string): string {
  return text
    // ACT-03a: people who introduce themselves.
    .replace(new RegExp("((?<![\\p{L}])(?:[Ss]oy|[Mm]e llamo|[Mm]i nombre es)[ \\t]+)(" + NAME_SEQUENCE + ")", "gu"),
      (whole, lead: string, name: string) => looksLikeName(name) ? lead + "[persona]" : whole)
    .replace(new RegExp("(" + NAME_SEQUENCE + ")(?=[ \\t]*[,;:\\-–]?[ \\t]*(?:\\[telefono\\]|\\[dni\\]|<\\[correo\\]>|<mailto))", "gu"),
      (name) => looksLikeName(name) ? "[persona]" : name)
    .replace(new RegExp("(" + LIST_LABEL + "[ \\t]*:[ \\t]*)([^\\n]+)", "giu"), (_, label: string, rest: string) =>
      label + rest.split(/([,;])/).map((part) => {
        const name = part.replace(/\[dni\]|\[telefono\]/g, "").trim();
        return name && new RegExp("^" + NAME_SEQUENCE + "$", "u").test(name) && looksLikeName(name) ? part.replace(name, "[persona]") : part;
      }).join(""))
    .replace(new RegExp("(?<=[-–][ \\t])(\\p{Lu}[\\p{Ll}'’]+[ \\t]+\\p{Lu}[\\p{Ll}'’]+)(?=[ \\t]*[-–][ \\t]*\\uE000)", "gu"),
      (name) => looksLikeName(name) ? "[persona]" : name);
}

// Contextual masking of contact lines and forwarded headers, including lowercase names.
function maskContactContext(text: string): string {
  return text
    .replace(/(?<![\p{L}])(?:panamericana(?:\s+(?:sur|norte))?|carretera)\s+(?:km\.?\s*)\d+(?:[.,]\d+)?/giu, "[direccion]")
    .replace(/(?:[\p{L}][\p{L}'’-]*[ \t]+){1,5}(?=\[persona\])/gu, (value) => {
      // Keep everything up to the last ordinary word; drop only what follows it.
      const tokens = [...value.matchAll(/\S+/g)];
      for (let i = tokens.length - 1; i >= 0; i--) {
        const word = fold(tokens[i][0]);
        if (NOT_A_NAME.has(word) || ORDINARY.has(word) || PLACE_PREFIX.test(word)) {
          return i === tokens.length - 1 ? value : value.slice(0, tokens[i + 1].index);
        }
      }
      return "";
    })
    .replace(/(?:^|[;,]\s*|:\s*)([\p{L}][\p{L}'’-]*(?:[ \t]+[\p{L}][\p{L}'’-]*){1,4})(?=[ \t]*(?:<\[correo\]>|\[telefono\]))/gimu,
      (whole, name: string) => {
        const tokens = name.split(/\s+/).map(fold);
        return tokens.some((w) => NOT_A_NAME.has(w)) || COMPANY_MARK.test(name) ? whole : whole.slice(0, whole.length - name.length) + "[persona]";
      })
    // GMAIL-IA-03D.4: a header can wrap inside a name ("Name\nSurname <[correo]>").
    .replace(/((?:^|[;,:])[ \t]*)(\p{Lu}[\p{Ll}'’]+)[ \t]*\n[ \t]*(\p{Lu}[\p{Ll}'’]+(?:[ \t]+\p{Lu}[\p{Ll}'’]+)?)(?=[ \t]*(?:<\[correo\]>|\[telefono\]))/gmu,
      (whole, lead: string, first: string, rest: string) => looksLikeName(first + " " + rest) ? lead + "[persona]" : whole);
}

export function cleanShadowText(text: string): string {
  return text.replace(/&#(?:x(?:200[bcdf]|034f|feff)|(?:8199|847|8203|8204|8205|65279));/gi, "")
    .replace(/[\u034f\u200b-\u200d\ufeff]/g, "")
    .replace(/[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g, " ")
    .replace(/\[cid:[^\]\r\n]*\]/gi, "")
    .replace(/[ \t]{3,}/g, " ")
    .replace(/\n{4,}/g, "\n\n\n");
}

// GMAIL-IA-03D.6: machine content (bounce diagnostics, transport headers, encoded or encrypted
// blocks) has no commercial meaning and nobody can review it, so it never leaves the mailbox.
// Only recognised structures are removed: a code or a long line on its own stays.
export const OMITTED = "[contenido técnico omitido]";
const TECHNICAL_HEADER =
  /^(?:(?:ARC-[\w-]+|DKIM-Signature|X-(?:Google|Gm|MS|Microsoft|Forefront|EOP|Received|Originating)[\w-]*|Received-SPF|Authentication-Results|MIME-Version|Message-ID|Content-Transfer-Encoding|Return-Path):|Received:[ \t]*(?:from|by)[ \t]|Content-Type:[ \t]*[\w.+-]+\/[\w.+-]+)/i;
/** A folded header value that lost its indentation: one long token, or "k=value;" pairs. */
const OPAQUE_CONTINUATION = /^(?:[A-Za-z0-9+\/=]{40,}|(?:[a-z]{1,3}=\S+;?[ \t]*)+)$/;
const BASE64_LINE = /^[ \t]*[A-Za-z0-9+\/]{60,}={0,2}[ \t]*$/;
const mixed = (value: string) => /[a-z]/.test(value) && /[A-Z]/.test(value) && /\d/.test(value);

/** Transport headers and their folded lines. From, To, Cc, Date and Subject are kept and masked. */
function omitHeaders(lines: string[]): string[] {
  const out: string[] = [];
  let technical = false;
  for (const line of lines) {
    if (TECHNICAL_HEADER.test(line)) technical = true;
    else if (!technical || !line.trim() || !(/^[ \t]/.test(line) || OPAQUE_CONTINUATION.test(line))) technical = false;
    out.push(technical ? OMITTED : line);
  }
  return out;
}

// ACT-03a: secrets and identifiers with no commercial meaning written inside a line.
// Hyphens are not part of the token, so hyphenated product and request codes stay.
const WEB_TOKEN = /\beyJ[\w-]{8,}\.[\w-]+\.[\w-]+/g;
const LONG_HEX = /\b(?=[a-f]*\d)(?=\d*[a-f])[0-9a-f]{32,}\b/gi;
const LONG_TOKEN = /[A-Za-z0-9+_=]{32,}/g;

/** MIME bodies pasted as text: three or more full base64 lines in a row, or one very long one. */
function omitEncodedBlocks(lines: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < lines.length;) {
    let end = i;
    while (end < lines.length && BASE64_LINE.test(lines[end])) end++;
    const block = lines.slice(i, end).join("").replace(/\s/g, "");
    if (end > i && mixed(block) && (end - i >= 3 || block.length >= 200)) {
      // The last line of a block is usually shorter and padded.
      if (end < lines.length && /^[ \t]*[A-Za-z0-9+\/]+={1,2}[ \t]*$/.test(lines[end])) end++;
      out.push(OMITTED);
      i = end;
    } else out.push(lines[i++]);
  }
  return out;
}

export function omitTechnical(text: string): string {
  const inline = text
    .replace(/-----BEGIN ([A-Z0-9 ]*(?:PGP|PKCS7|ENCRYPTED|CERTIFICATE|SIGNATURE)[A-Z0-9 ]*)-----[\s\S]*?-----END \1-----/g, OMITTED)
    .replace(/\[BeginDiagnosticData\][\s\S]*?(?:\[EndDiagnosticData\]|(?=\n[ \t]*\n)|$)/g, OMITTED)
    // A bounce keeps its status ("554 5.2.2 mailbox full"), not the server's internal trace.
    .replace(/^([ \t]*Remote server returned '\d{3}[^;'\n]{0,160});.*$/gim, `$1; ${OMITTED}'`)
    .replace(/^[ \t]*Generating server:.*$/gim, OMITTED)
    .replace(/data:[\w.+\/-]+;base64,[A-Za-z0-9+\/=]{40,}/gi, OMITTED)
    // MIME encoded words are opaque to the masking rules, so a name inside one would pass.
    .replace(/(?:=\?[\w.-]+\?[BQ]\?[^\s?]*\?=[ \t]*)+/gi, OMITTED);
  const out: string[] = [];
  for (const line of omitEncodedBlocks(omitHeaders(inline.split("\n")))) {
    // One marker stands for a whole run.
    if (line === OMITTED) {
      let last = out.length - 1;
      while (last >= 0 && !out[last].trim()) last--;
      if (out[last] === OMITTED) {
        out.length = last + 1;
        continue;
      }
    }
    out.push(line);
  }
  // Last, so whole encoded blocks above are recognised first.
  return out.join("\n").replace(WEB_TOKEN, OMITTED).replace(LONG_HEX, OMITTED)
    .replace(LONG_TOKEN, (token) => mixed(token) ? OMITTED : token);
}

const NOBODY: People = { names: new Set(), companies: new Set() };

export function maskText(text: string, people: People = NOBODY): string {
  const references: string[] = [];
  const protectedText = cleanShadowText(omitTechnical(text)).replace(/\b(?:SC|OC|RMX|TK)[- ]\d+(?:-\d+){1,4}\b/gi, (ref) => {
    references.push(ref);
    return "\uE000" + (references.length - 1).toString(36) + "\uE001";
  });
  const identifiers = [...LABELLED, ...RULES].reduce((out, [pattern, label]) => out.replace(pattern, label), protectedText);
  return maskNamesNearIdentifiers(maskContactContext(maskPeople(maskSignatures(identifiers, people), people)))
    .replace(/\uE000([0-9a-z]+)\uE001/g, (_, i: string) => references[parseInt(i, 36)] ?? "[referencia]");
}

/** Subject and body of every message, with names learned from the whole conversation. */
export function maskMessages<M extends Participant & { subject: string }>(messages: M[]): M[] {
  const people = participants(messages);
  return messages.map((m) => ({ ...m, subject: maskText(m.subject, people), body: maskText(m.body, people) }));
}
