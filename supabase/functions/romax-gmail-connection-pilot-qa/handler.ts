import { createHandler } from '../romax-gmail-connection-qa/handler.ts';
import { createServiceClient, getAuthenticatedUser } from '../_shared/adminAuth.ts';

// Fixed to the PR #152 branch alias; no wildcard and no production origin.
export const PILOT_QA_ORIGIN = 'https://one-facility-git-feature-romax-r3-2dbd33-alexiscasasrs-projects.vercel.app';
const env = (name: string) => Deno.env.get(name) ?? '';
export function createPilotQaHandler() {
  const readEnv = (name: string) => name === 'ROMAX_GMAIL_APP_ORIGIN' ? PILOT_QA_ORIGIN
    : name === 'ROMAX_GMAIL_IMPORT_ENABLED' ? env('ROMAX_GMAIL_QA_IMPORT_ENABLED')
    : name === 'ROMAX_GMAIL_ENRICHMENT_ENABLED' ? env('ROMAX_GMAIL_QA_ENRICHMENT_ENABLED')
    : name === 'ROMAX_GMAIL_ATTACHMENT_DISCOVERY_ENABLED' ? env('ROMAX_GMAIL_QA_ATTACHMENT_DISCOVERY_ENABLED')
    : name === 'ROMAX_GMAIL_ATTACHMENT_QUARANTINE_ENABLED' ? env('ROMAX_GMAIL_QA_ATTACHMENT_QUARANTINE_ENABLED')
    : name === 'ROMAX_GMAIL_ATTACHMENT_UNSCANNED_ENABLED' ? env('ROMAX_GMAIL_QA_ATTACHMENT_UNSCANNED_ENABLED')
    : env(name);
  return createHandler({ authenticate: getAuthenticatedUser, service: createServiceClient, request: fetch, readEnv },
    new Set(['status','preview','confirm_import','enrichment_preview','save_enrichment','discover_attachments','quarantine_attachments','download_unscanned_attachment']));
}
