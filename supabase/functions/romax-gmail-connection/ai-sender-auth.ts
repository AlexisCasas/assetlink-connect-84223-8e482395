// GMAIL-IA-03A: is the From address really who sent the message?
// Only the verdict Gmail itself wrote is trusted: the topmost Authentication-Results header,
// signed by mx.google.com. Anything lower arrived with the message and can be forged.
// Fails closed: whatever cannot be established reliably goes to a person.

export type Header = { name: string; value: string };
export type SenderAuth = {
  /** "unknown" and "failed" both mean human review; "failed" is positive evidence against. */
  status: "authenticated" | "failed" | "unknown";
  reason:
    | "mailbox_sent" | "dmarc_pass" | "dkim_aligned" | "dmarc_fail" | "dmarc_misaligned" | "spf_fail"
    | "missing_results" | "untrusted_results" | "malformed_results" | "ambiguous_from" | "not_aligned";
  spf: string | null;
  dkim: string | null;
  dmarc: string | null;
};

const TRUSTED_SERVER = "mx.google.com";
const MAX_HEADER = 8000;

/** Splits on ";" outside quotes and comments, dropping comments. Null if either never closes. */
function segments(value: string): string[] | null {
  const out: string[] = [];
  let current = "", depth = 0, quoted = false;
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === "\\" && (quoted || depth > 0)) {
      if (quoted) current += c + (value[i + 1] ?? "");
      i++;
    } else if (quoted) {
      current += c;
      if (c === '"') quoted = false;
    } else if (c === "(") depth++;
    else if (c === ")") {
      if (depth === 0) return null;
      depth--;
      current += " ";
    } else if (depth > 0) continue;
    else if (c === '"') {
      quoted = true;
      current += c;
    } else if (c === ";") {
      out.push(current.trim());
      current = "";
    } else current += c;
  }
  if (quoted || depth) return null;
  out.push(current.trim());
  return out.filter(Boolean);
}

type Result = { method: string; result: string; props: Record<string, string> };

function parseResult(segment: string): Result | null {
  // key=value tokens; a quoted value stays one token, so text inside it is never read as a result.
  const tokens = [...segment.replace(/\s*=\s*/g, "=").matchAll(/([A-Za-z0-9._-]+)=((?:"(?:\\.|[^"\\])*"|[^\s"])*)/g)];
  if (!tokens.length || tokens[0].index !== 0) return null;
  const [, method, result] = tokens[0];
  const props: Record<string, string> = {};
  for (const [, key, value] of tokens.slice(1)) props[key.toLowerCase()] ??= value.toLowerCase();
  return { method: method.toLowerCase(), result: result.toLowerCase(), props };
}

const DOMAIN = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
const domainOf = (value: string | undefined) => {
  const domain = (value ?? "").slice((value ?? "").lastIndexOf("@") + 1).replace(/\.$/, "");
  return DOMAIN.test(domain) ? domain : null;
};

/** The single domain of the From header, or null when there is any doubt about which it is. */
export function fromDomain(headers: Header[]): string | null {
  const from = headers.filter((h) => h.name.toLowerCase() === "from");
  if (from.length !== 1) return null;
  // Display names may legally contain addresses inside quotes; they are not the sender.
  const bare = from[0].value.replace(/"(?:\\.|[^"\\])*"/g, " ").trim();
  if (/[()\\"]/.test(bare)) return null;
  const angled = [...bare.matchAll(/<([^<>]*)>/g)];
  if (angled.length > 1) return null;
  const address = angled.length ? angled[0][1].trim() : bare;
  // A second address anywhere outside the brackets (or a list of senders) is ambiguous.
  const outside = angled.length ? bare.replace(angled[0][0], " ") : "";
  if (outside.includes("@") || address.includes(",") || !/^[^\s@<>]+@[^\s@<>]+$/.test(address)) return null;
  return domainOf(address.toLowerCase());
}

export function verifySender(headers: Header[], labels: string[]): SenderAuth {
  const verdict = (status: SenderAuth["status"], reason: SenderAuth["reason"], seen: Partial<SenderAuth> = {}): SenderAuth =>
    ({ status, reason, spf: null, dkim: null, dmarc: null, ...seen });
  // Gmail sets SENT only on what this mailbox sent; a sender cannot choose it.
  if (labels.includes("SENT")) return verdict("authenticated", "mailbox_sent");

  const domain = fromDomain(headers);
  if (!domain) return verdict("unknown", "ambiguous_from");
  const top = headers.find((h) => h.name.toLowerCase() === "authentication-results");
  if (!top) return verdict("unknown", "missing_results");
  if (top.value.length > MAX_HEADER) return verdict("unknown", "malformed_results");
  const parts = segments(top.value);
  if (!parts || parts.length < 2) return verdict("unknown", "malformed_results");
  if (parts[0].split(/\s+/)[0].toLowerCase() !== TRUSTED_SERVER) return verdict("unknown", "untrusted_results");

  const results = parts.slice(1).map(parseResult).filter((r): r is Result => r !== null);
  const of = (method: string) => results.filter((r) => r.method === method);
  const dmarc = of("dmarc"), dkim = of("dkim"), spf = of("spf");
  const seen = {
    spf: spf[0]?.result ?? null,
    dkim: dkim.find((r) => r.result === "pass")?.result ?? dkim[0]?.result ?? null,
    dmarc: dmarc[0]?.result ?? null,
  };
  if (dmarc.length > 1) return verdict("unknown", "malformed_results", seen);
  if (dmarc[0]?.result === "fail") return verdict("failed", "dmarc_fail", seen);
  if (dmarc[0]?.result === "pass") {
    return domainOf(dmarc[0].props["header.from"]) === domain
      ? verdict("authenticated", "dmarc_pass", seen)
      : verdict("failed", "dmarc_misaligned", seen);
  }
  // No DMARC verdict: a valid signature by exactly the From domain is still proof. Subdomain
  // alignment needs the public suffix list, so it is deliberately not accepted.
  if (dkim.some((r) => r.result === "pass" && domainOf(r.props["header.d"] ?? r.props["header.i"]) === domain)) {
    return verdict("authenticated", "dkim_aligned", seen);
  }
  if (seen.spf === "fail") return verdict("failed", "spf_fail", seen);
  // SPF alone speaks about the envelope, not the From the reader sees.
  return verdict("unknown", "not_aligned", seen);
}
