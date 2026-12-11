// Synthetic headers only.
import { fromDomain, verifySender } from "./ai-sender-auth.ts";

function equal(actual: unknown, expected: unknown, label: string) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: expected ${e}, got ${a}`);
}
const from = (value: string) => ({ name: "From", value });
const results = (value: string) => ({ name: "Authentication-Results", value });
const CLIENT = from("Compras <compras@cliente.example>");
const GOOD =
  "mx.google.com;\r\n dkim=pass header.i=@cliente.example header.s=k1 header.b=abc;\r\n spf=pass (google.com: domain of compras@cliente.example designates 192.0.2.1 as permitted sender) smtp.mailfrom=compras@cliente.example;\r\n dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=cliente.example";

const check = (name: string, headers: { name: string; value: string }[], expected: string, labels: string[] = ["INBOX"]) =>
  Deno.test(name, () => {
    const v = verifySender(headers, labels);
    equal(`${v.status}:${v.reason}`, expected, name);
  });

check("aligned DMARC pass", [results(GOOD), CLIENT], "authenticated:dmarc_pass");
check("DKIM by the From domain without DMARC", [results("mx.google.com; dkim=pass header.d=cliente.example"), CLIENT], "authenticated:dkim_aligned");
check("DKIM identity form", [results("mx.google.com; dkim=pass header.i=@cliente.example"), CLIENT], "authenticated:dkim_aligned");
check("one aligned signature among several", [results("mx.google.com; dkim=pass header.d=mailer.example; dkim=pass header.d=cliente.example"), CLIENT], "authenticated:dkim_aligned");
check("sent by the mailbox itself", [from("ventas@romaxfm.com")], "authenticated:mailbox_sent", ["SENT"]);

check("DMARC fail", [results("mx.google.com; dkim=pass header.d=cliente.example; dmarc=fail header.from=cliente.example"), CLIENT], "failed:dmarc_fail");
check("DMARC pass for another domain", [results("mx.google.com; dmarc=pass header.from=atacante.example"), CLIENT], "failed:dmarc_misaligned");
check("SPF fail and no signature", [results("mx.google.com; spf=fail smtp.mailfrom=compras@cliente.example"), CLIENT], "failed:spf_fail");
check("SPF pass alone is not enough", [results("mx.google.com; spf=pass smtp.mailfrom=compras@cliente.example"), CLIENT], "unknown:not_aligned");
check("signature by someone else", [results("mx.google.com; dkim=pass header.d=mailer.example"), CLIENT], "unknown:not_aligned");
check("lookalike domain signature", [results("mx.google.com; dkim=pass header.d=cliente.example.atacante.example"), CLIENT], "unknown:not_aligned");
check("parent domain is not accepted", [results("mx.google.com; dkim=pass header.d=example"), CLIENT], "unknown:not_aligned");
check("no results at all", [CLIENT], "unknown:missing_results");
check("results from another server", [results("mx.atacante.example; dmarc=pass header.from=cliente.example"), CLIENT], "unknown:untrusted_results");
check("lookalike server name", [results("mx.google.com.atacante.example; dmarc=pass header.from=cliente.example"), CLIENT], "unknown:untrusted_results");
check("ARC results are ignored", [{ name: "ARC-Authentication-Results", value: "i=1; " + GOOD }, CLIENT], "unknown:missing_results");

// Forgeries.
check("forged pass below Gmail's real failure", [results("mx.google.com; dmarc=fail header.from=cliente.example"), results(GOOD), CLIENT], "failed:dmarc_fail");
check("forged pass below Gmail's inconclusive verdict", [results("mx.google.com; spf=none"), results(GOOD), CLIENT], "unknown:not_aligned");
check("forged text inside a comment", [results("mx.google.com; spf=pass (dmarc=pass header.from=cliente.example; x) smtp.mailfrom=a@atacante.example"), CLIENT], "unknown:not_aligned");
check("forged text inside a quoted address", [results('mx.google.com; spf=pass smtp.mailfrom="x; dmarc=pass header.from=cliente.example"@atacante.example'), CLIENT], "unknown:not_aligned");
check("unbalanced quote", [results('mx.google.com; dmarc=pass header.from=cliente.example; spf=pass smtp.mailfrom="x'), CLIENT], "unknown:malformed_results");
check("unbalanced comment", [results("mx.google.com; dmarc=pass header.from=cliente.example ("), CLIENT], "unknown:malformed_results");
check("two DMARC verdicts", [results("mx.google.com; dmarc=pass header.from=cliente.example; dmarc=fail header.from=cliente.example"), CLIENT], "unknown:malformed_results");
check("oversized header", [results(GOOD + " ".repeat(9000)), CLIENT], "unknown:malformed_results");
check("two From headers", [results(GOOD), CLIENT, from("otro@atacante.example")], "unknown:ambiguous_from");
check("two senders in one From", [results(GOOD), from("a@cliente.example, b@atacante.example")], "unknown:ambiguous_from");
check("address outside the brackets", [results(GOOD), from("compras@cliente.example <x@atacante.example>")], "unknown:ambiguous_from");

Deno.test("display name does not choose the domain", () => {
  equal(fromDomain([from('"compras@cliente.example" <x@atacante.example>')]), "atacante.example", "quoted name");
  equal(fromDomain([from("COMPRAS@Cliente.Example")]), "cliente.example", "case");
  equal(fromDomain([from("sin arroba")]), null, "invalid");
});
Deno.test("the impersonating message is rejected end to end", () => {
  const v = verifySender([results("mx.google.com; spf=pass smtp.mailfrom=x@atacante.example; dkim=pass header.d=atacante.example; dmarc=fail header.from=cliente.example"), CLIENT], ["INBOX"]);
  equal([v.status, v.spf, v.dkim, v.dmarc], ["failed", "pass", "pass", "fail"], "verdicts are recorded");
});
