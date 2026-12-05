# Candidate image for serverless synthetic QA

**No real documents.** This candidate is built and checked in public-repository GitHub Actions only. It is not published, deployed, or approved for pilot operation.

The recipe fixes the base image digest, Debian ClamAV packages and hash-checked pypdf version. The image build fetches official ClamAV signature databases with FreshClam; the resulting image must be referenced by its final registry digest, not by a mutable tag. Signature database bytes change over time, so reproducible operation requires a fresh, reviewed build and a new digest; stale signatures must fail closed. Record the signed update evidence and review future dependency changes before promotion. This candidate does not yet implement automated signature refresh.

CI builds a linux/amd64 image, reports its local image ID and size, bounds the image to 1 GiB, runs a pinned vulnerability scanner with a high-severity gate and exercises four synthetic readers and ClamAV in a networkless container. These checks do not prove Vercel Sandbox compatibility, per-reader microVM isolation, trusted attestation, current production availability or end-to-end Cloud access. No document data, tokens or .env files are included.

## Budget and resource guard

The repository is public, so standard GitHub-hosted runner minutes for public repositories are documented as free; account limits and nonstandard machines must still be checked. Vercel Pro publishes Sandbox rates for `iad1` of USD 0.128 per active CPU-hour, USD 0.0212 per GB-hour of provisioned memory and USD 0.60 per million creations. A conservative five-minute synthetic session with two fully active vCPUs and 4 GiB is approximately USD 0.0285 plus transfer/registry costs. Region `pdx1` is a closer candidate to Supabase `us-west-2`; its actual rates must be confirmed before creation. The [Vercel pricing page](https://vercel.com/pricing) lists VCR storage at USD 0.10 per GB-month on Pro; 1 GiB for one day is approximately USD 0.0034 before credits, tax and proration. Transfer and image preparation charges are not yet established for this team. These figures are estimates, not hard spend enforcement.

Do not register or retain the image until its compressed size, all applicable transfer/build charges, remaining credit and a tested deletion method can keep the entire experiment within USD 0.05 without recurring commitments. GitHub-to-VCR publication uses short-lived [GitHub OIDC federation](https://vercel.com/changelog/vcr-login-github-action); the team needs a workflow- and repository-restricted VCR policy. Never put a long-lived Vercel token in repository files, CI output, images or artifacts.

After publication by digest and before document handling, a separate follow-up must verify the image in an ephemeral Sandbox with network deny-all, no service credentials, no persistence, independent reader isolation, official signature freshness, EICAR, failures and cleanup. If any check fails, do not activate the pilot.

References: [Sandbox prices](https://vercel.com/docs/sandbox/pricing), [custom images](https://vercel.com/docs/sandbox/concepts/images), [GitHub Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions), [ClamAV signatures](https://docs.clamav.net/manual/Usage/SignatureManagement.html).


First candidate **failed** the mandatory high/critical vulnerability gate in [Actions 47274094464](https://github.com/AlexisCasas/assetlink-connect-84223-8e482395/actions/runs/47274094464); affected components include libcurl, glibc and ClamAV. It must not be published. The next CI also resolves a newer official Ubuntu base and tests GitHub-to-Vercel OIDC authentication without pushing an image. Synthetic image tests run even if the vulnerability gate fails, but the job remains failed and publishing is blocked. Scanner findings need triage against vendor advisories; no exclusions or severity downgrades are approved.


The OIDC preflight [Actions 47274414106](https://github.com/AlexisCasas/assetlink-connect-84223-8e482395/actions/runs/47274414106) returned `Not authorized` and did not publish anything. A narrowly scoped Vercel Container Registry policy for the named repository, this exact workflow and feature branch is required. The available Vercel MCP tools do not expose OIDC policy management; do not use a long-lived token as a workaround.

The next candidate uses the Ubuntu 26.04 base resolved to `sha256:a8417def3fc37c2d8cf513fe69ef871d415a45a27847779fae461c5047710edd` in the CI discovery job, plus pinned ClamAV 1.5.4 and Python 3.14 package versions. This changes the candidate, not the high/critical vulnerability gate. The base and transitive packages remain subject to a full new scan; no inference of safety is made from the version number.
