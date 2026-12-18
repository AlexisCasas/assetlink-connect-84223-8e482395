import { createServiceClient, getAuthenticatedUser, isUuid } from '../_shared/adminAuth.ts';
import { randomToken, hashState, pkceChallenge, importKey, seal, unseal, READ_SCOPE, exactScope } from './crypto.ts';

import { DAY_MS, readPreview, importPolicy } from './preview.ts';
import { processingStatus, type ThreadRecords } from './processing-status.ts';
import { auditBucket, auditSince, type KnownRequest } from './history-audit.ts';
import { syncNow, syncStatus } from './sync-control.ts';
import { candidateDigest, issueConfirmation, openConfirmation, senderEmail } from './import.ts';
import { discoverAttachments, registryPayload, currentDownloadLocator, type RegistryRow } from './attachments.ts';
import { fetchQuarantineBytes, QuarantineError, QUARANTINE_BUCKET, type Claim } from './quarantine.ts';

const env = (name: string) => Deno.env.get(name) ?? '';

// Read-only. A missing table or a failed read leaves the state unknown; it never blocks the preview.
async function threadRecords(db: Db, organization: string, threads: string[]): Promise<ThreadRecords|null> {
  try {
    const read = async (from: string, columns: string, key = 'thread_id') => {
      const { data, error } = await db.from(from).select(columns).eq('organization_id',organization).in(key,threads).limit(1000);
      if (error) throw new Error('database');
      return data ?? [];
    };
    const [queue,alerts,exclusions,opportunities,links] = await Promise.all([
      read('romax_gmail_ai_queue','thread_id,state,available_at'),
      read('romax_gmail_ai_alerts','thread_id,status'),
      read('romax_gmail_ai_exclusions','thread_id,recovered_at'),
      read('romax_opportunities','source_thread_id,classification_reason','source_thread_id'),
      read('romax_gmail_ai_decisions','thread_id,action'),
    ]);
    return { queue,alerts,exclusions,opportunities,links } as unknown as ThreadRecords;
  } catch { return null; }
}
const table = 'romax_gmail_connections';
const clearAttempt = { attempt_hash: null, attempt_owner: null, attempt_verifier: null, attempt_expires_at: null };
const clearConnection = { mailbox_email: null, refresh_ciphertext: null, connected_by: null, connected_at: null };
class SafeError extends Error { constructor(readonly status: number, message: string) { super(message); } }
function configuration(readEnv: typeof env) {
  const organization = readEnv('ROMAX_GMAIL_ORGANIZATION_ID');
  const mailbox = readEnv('ROMAX_GMAIL_EXPECTED_EMAIL').trim().toLowerCase();
  const origin = readEnv('ROMAX_GMAIL_APP_ORIGIN');
  const clientId = readEnv('ROMAX_GMAIL_CLIENT_ID');
  const clientSecret = readEnv('ROMAX_GMAIL_CLIENT_SECRET');
  const key = readEnv('ROMAX_GMAIL_ENCRYPTION_KEY');
  if (!isUuid(organization) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mailbox) || !clientId || !clientSecret || !key) throw new SafeError(503,'Conexión Gmail no configurada');
  let parsed: URL;
  try { parsed = new URL(origin); } catch { throw new SafeError(503,'Conexión Gmail no configurada'); }
  if (parsed.protocol !== 'https:' || parsed.origin !== origin) throw new SafeError(503,'Conexión Gmail no configurada');
  return { organization, mailbox, origin, clientId, clientSecret, key, redirectUri: origin + '/gmail/callback' };
}
type Config = ReturnType<typeof configuration>;
type Db = ReturnType<typeof createServiceClient>;
async function assertOwner(db: Db, organization: string, user: string) {
  const { data, error } = await db.from('organization_members').select('id, organizations!inner(organization_type,status)')
    .eq('organization_id', organization).eq('user_id',user).eq('role','owner').eq('is_active',true)
    .eq('organizations.organization_type','provider_company').eq('organizations.status','active').limit(1);
  if (error) throw new SafeError(503,'No se pudo verificar el acceso');
  if (!data?.length) throw new SafeError(403,'Acceso restringido');
}
async function getRow(db: Db, organization: string) {
  const { data, error } = await db.from(table).select('*').eq('organization_id',organization).maybeSingle();
  if (error) throw new SafeError(503,'Conexión Gmail no disponible');
  return data;
}
async function googleToken(config: Config, values: Record<string,string>, request: typeof fetch) {
  const response = await request('https://oauth2.googleapis.com/token', {
    method:'POST', body:new URLSearchParams({ client_id:config.clientId, client_secret:config.clientSecret, ...values }),
    signal:AbortSignal.timeout(15000), redirect:'error',
  });
  if (!response.ok) throw new SafeError(409,'Google no autorizó la conexión; vuelve a intentarlo');
  const data = await response.json();
  if (typeof data.access_token !== 'string' || !data.access_token) throw new SafeError(409,'Respuesta de Google incompleta');
  return data;
}
async function verifyMailbox(config: Config, accessToken: string, request: typeof fetch) {
  const response = await request('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
    headers:{ Authorization:'Bearer '+accessToken }, signal:AbortSignal.timeout(15000), redirect:'error',
  });
  if (!response.ok) throw new SafeError(409,'No se pudo verificar el buzón de Gmail');
  const data = await response.json();
  if (typeof data.emailAddress !== 'string' || data.emailAddress.trim().toLowerCase() !== config.mailbox) throw new SafeError(403,'Selecciona exclusivamente el buzón comercial autorizado');
}
type Dependencies = { authenticate: (req: Request) => Promise<{id:string}>; service: () => Db; request: typeof fetch; readEnv: typeof env };
export function createHandler(deps: Dependencies = { authenticate:getAuthenticatedUser, service:createServiceClient, request:fetch, readEnv:env }, allowedActions?: ReadonlySet<string>) {
  const { request, readEnv } = deps;
  return async (req: Request): Promise<Response> => {
  const configuredOrigin = readEnv('ROMAX_GMAIL_APP_ORIGIN');
  const headers = { 'Access-Control-Allow-Origin':configuredOrigin, 'Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version', 'Access-Control-Allow-Methods':'POST, OPTIONS', 'Vary':'Origin', 'Content-Type':'application/json', 'Cache-Control':'no-store', 'Referrer-Policy':'no-referrer' };
  const reply = (body:unknown,status=200) => new Response(JSON.stringify(body),{status,headers});
  if (!configuredOrigin || req.headers.get('Origin') !== configuredOrigin) return reply({error:'Origen no autorizado'},403);
  if (req.method === 'OPTIONS') return new Response(null,{status:204,headers});
  if (req.method !== 'POST') return reply({error:'Método no permitido'},405);
  try {
    const user = await deps.authenticate(req);
    const config = configuration(readEnv);
    const body = await req.json();
    if (!body || body.organization_id !== config.organization) throw new SafeError(403,'Acceso restringido');
    if (allowedActions && (typeof body.action !== 'string' || !allowedActions.has(body.action))) throw new SafeError(403,'Acción no habilitada en este entorno');
    const db = deps.service();
    await assertOwner(db,config.organization,user.id);
    const organization = config.organization;
    const row = await getRow(db,organization);
    const expired = row?.attempt_expires_at && Date.parse(row.attempt_expires_at) <= Date.now();
    const now = () => new Date().toISOString();
    const key = await importKey(config.key);
    const context = (purpose:string) => organization + ':' + purpose;
    const importEnabled=readEnv('ROMAX_GMAIL_IMPORT_ENABLED')==='true';
    const confirmationContext=context('import:'+user.id+':'+row?.connected_at+':'+config.origin);
    if (body.action === 'status') return reply({
      status: expired ? 'disconnected' : row?.status ?? 'disconnected',
      mailbox: row?.status === 'connected' ? row.mailbox_email : null,
      connected_at: row?.status === 'connected' ? row.connected_at : null,
      // Availability only, never the configured value: lets the screen disable rereading beforehand.
      enrichment_enabled: readEnv('ROMAX_GMAIL_ENRICHMENT_ENABLED') === 'true',
    });
    // Owner only (checked above). Not part of the QA entrypoint's allowed actions.
    if (body.action === 'sync_status') {
      try { return reply({ sync: await syncStatus(db,organization) }); }
      catch { throw new SafeError(503,'No se pudo consultar la sincronización'); }
    }
    if (body.action === 'sync_now') {
      if (!row || row.status !== 'connected' || row.mailbox_email !== config.mailbox) throw new SafeError(409,'No hay una conexión activa');
      return reply({ sync_now: await syncNow(request,readEnv) });
    }
    if (body.action === 'start') {
      if (row && !['disconnected','pending','exchanging'].includes(row.status)) throw new SafeError(409,'Desconecta la cuenta antes de volver a conectar');
      if (row?.status === 'exchanging' && !expired) throw new SafeError(409,'Hay una conexión en curso');
      const state = randomToken();
      const verifier = randomToken();
      const hash = await hashState(state);
      const values = { status:'pending', attempt_hash:hash, attempt_owner:user.id, attempt_verifier:await seal(key,verifier,context('pkce:'+hash)), attempt_expires_at:new Date(Date.now()+10*60*1000).toISOString(), updated_at:now(), ...clearConnection };
      // Ensure an initial row exists without overwriting a concurrent connection.
      const inserted = await db.from(table).upsert({organization_id:organization},{onConflict:'organization_id',ignoreDuplicates:true});
      if (inserted.error) throw new SafeError(503,'No se pudo iniciar conexión');
      let update = db.from(table).update(values).eq('organization_id',organization);
      if (!row) update = update.eq('status','disconnected');
      else {
        update = update.eq('status',row.status);
        update = row.attempt_hash ? update.eq('attempt_hash',row.attempt_hash) : update.is('attempt_hash',null);
      }
      const result = await update.select('organization_id').maybeSingle();
      if (result.error || !result.data) throw new SafeError(409,'La conexión cambió; vuelve a intentar');
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.search = new URLSearchParams({client_id:config.clientId,redirect_uri:config.redirectUri,response_type:'code',scope:READ_SCOPE,access_type:'offline',prompt:'consent select_account',include_granted_scopes:'false',login_hint:config.mailbox,state,code_challenge:await pkceChallenge(verifier),code_challenge_method:'S256'}).toString();
      return reply({authorization_url:url.toString(),state});
    }
    if (body.action === 'complete') {
      if (typeof body.state !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(body.state) || typeof body.code !== 'string' || !body.code || body.code.length>4096) throw new SafeError(400,'Respuesta OAuth inválida');
      const hash = await hashState(body.state);
      if (!row || row.status !== 'pending' || row.attempt_hash !== hash || row.attempt_owner !== user.id || expired) throw new SafeError(409,'La solicitud de conexión expiró o ya fue utilizada');
      // Atomic single-use claim: only one exchange can proceed.
      const claim = await db.from(table).update({status:'exchanging',updated_at:now()}).eq('organization_id',organization).eq('status','pending').eq('attempt_hash',hash).eq('attempt_owner',user.id).gt('attempt_expires_at',now()).select('organization_id').maybeSingle();
      if (claim.error || !claim.data) throw new SafeError(409,'La solicitud de conexión ya fue utilizada');
      try {
        const verifier = await unseal(key,row.attempt_verifier,context('pkce:'+hash));
        const tokens = await googleToken(config,{grant_type:'authorization_code',code:body.code,code_verifier:verifier,redirect_uri:config.redirectUri},request);
        if (!exactScope(tokens.scope) || typeof tokens.refresh_token !== 'string' || !tokens.refresh_token) throw new SafeError(409,'Google no concedió exclusivamente lectura con acceso persistente');
        await verifyMailbox(config,tokens.access_token,request);
        await assertOwner(db,organization,user.id);
        const stored = await db.from(table).update({status:'connected',...clearAttempt,mailbox_email:config.mailbox,refresh_ciphertext:await seal(key,tokens.refresh_token,context('refresh')),connected_by:user.id,connected_at:now(),updated_at:now()}).eq('organization_id',organization).eq('status','exchanging').eq('attempt_hash',hash).eq('attempt_owner',user.id).gt('attempt_expires_at',now()).select('organization_id').maybeSingle();
        if (stored.error || !stored.data) throw new SafeError(409,'No se pudo completar la conexión');
        return reply({status:'connected',mailbox:config.mailbox});
      } catch (error) {
        await db.from(table).update({status:'disconnected',...clearAttempt,...clearConnection,updated_at:now()}).eq('organization_id',organization).eq('status','exchanging').eq('attempt_hash',hash);
        throw error;
      }
    }

    if (body.action === 'held_mail_metadata') {
      if (readEnv('ROMAX_GMAIL_RECONCILIATION_ENABLED') !== 'true') throw new SafeError(403,'Reconciliación no habilitada');
      if (Object.keys(body).some(k=>!['action','organization_id','queue_id'].includes(k)) || !isUuid(body.queue_id))
        throw new SafeError(400,'Correo retenido inválido');
      const lookup=async()=>{
        const found=await db.from('romax_gmail_ai_queue').select('message_id,thread_id')
          .eq('organization_id',organization).eq('id',body.queue_id).in('state',['pending','retry']).eq('available_at','infinity').maybeSingle();
        if(found.error)throw new SafeError(503,'No se pudo comprobar el correo retenido');
        if(!found.data)throw new SafeError(404,'Correo retenido no disponible');
        return found.data;
      };
      const held=await lookup();
      if (!row || row.status !== 'connected' || row.mailbox_email !== config.mailbox || !row.connected_at)
        throw new SafeError(409,'No hay una conexión activa');
      const refresh=await unseal(key,row.refresh_ciphertext,context('refresh'));
      const tokens=await googleToken(config,{grant_type:'refresh_token',refresh_token:refresh},request);
      if(tokens.scope!==undefined&&!exactScope(tokens.scope))throw new SafeError(409,'Permiso de Google inesperado');
      await verifyMailbox(config,tokens.access_token,request);
      const url=new URL('https://gmail.googleapis.com/gmail/v1/users/me/messages/'+encodeURIComponent(held.message_id));
      url.searchParams.set('format','metadata');
      for(const header of ['Subject','From','Date'])url.searchParams.append('metadataHeaders',header);
      url.searchParams.set('fields','id,threadId,internalDate,payload(headers)');
      const remote=await request(url.toString(),{headers:{Authorization:'Bearer '+tokens.access_token},signal:AbortSignal.timeout(15000),redirect:'error'});
      if(remote.status!==404&&!remote.ok)throw new SafeError(503,'No se pudo consultar Gmail');
      const message=remote.ok?await remote.json():null;
      if(message&&(message.id!==held.message_id||message.threadId!==held.thread_id))
        throw new SafeError(409,'Identidad del mensaje no verificable');
      await assertOwner(db,organization,user.id);
      const current=await getRow(db,organization);
      if(current?.status!=='connected'||current.connected_at!==row.connected_at||current.mailbox_email!==config.mailbox)
        throw new SafeError(409,'La conexión cambió');
      const stillHeld=await lookup();
      if(stillHeld.message_id!==held.message_id||stillHeld.thread_id!==held.thread_id)throw new SafeError(409,'El correo cambió');
      const matches=await db.from('romax_opportunities').select('id').eq('organization_id',organization)
        .eq('source_system','gmail').eq('source_thread_id',held.thread_id).neq('status','discarded').limit(20);
      if(matches.error)throw new SafeError(503,'No se pudieron consultar coincidencias');
      const header=(name:string,max:number)=>{
        const value=message?.payload?.headers?.find((h:{name?:string;value?:unknown})=>h.name?.toLowerCase()===name)?.value;
        return typeof value==='string'?value.slice(0,max):null;
      };
      return reply({available:!!message,subject:header('subject',500),sender:header('from',500),
        date:header('date',200),candidate_opportunity_ids:(matches.data??[]).map(x=>x.id)});
    }
    if (body.action === 'preview') {
      if (!row || row.status !== 'connected' || row.mailbox_email !== config.mailbox) throw new SafeError(409,'No hay una conexión activa');
      let to = Date.now(), pageToken: string|undefined;
      const cursorContext = context('preview:'+user.id+':'+row.connected_at);
      if (body.cursor !== undefined) {
        if(typeof body.cursor !== 'string' || body.cursor.length>12000) throw new SafeError(400,'Página inválida');
        try {
          const cursor=JSON.parse(await unseal(key,body.cursor,cursorContext));
          if(!Number.isSafeInteger(cursor.to)||cursor.to>Date.now()||Date.now()-cursor.to>15*60*1000||typeof cursor.next!=='string'||!cursor.next||cursor.next.length>=4096) throw new Error('Invalid cursor');
          to=cursor.to;pageToken=cursor.next;
        } catch { throw new SafeError(400,'La revisión expiró. Sincroniza nuevamente.'); }
      }
      const from=to-7*DAY_MS;
      const refresh=await unseal(key,row.refresh_ciphertext,context('refresh'));
      const tokens=await googleToken(config,{grant_type:'refresh_token',refresh_token:refresh},request);
      if(tokens.scope!==undefined&&!exactScope(tokens.scope))throw new SafeError(409,'Permiso de Google inesperado');
      await verifyMailbox(config,tokens.access_token,request);
      let page;
      try { page=await readPreview(request,tokens.access_token,from,to,pageToken); }
      catch { throw new SafeError(503,'No se pudo leer esta página de Gmail. Reintenta sin importar datos.'); }
      await assertOwner(db,organization,user.id);
      const current=await getRow(db,organization);
      if(current?.status!=='connected'||current.connected_at!==row.connected_at)throw new SafeError(409,'La conexión cambió');
      if(page.candidates.length){
        const existing=await db.from('romax_opportunities').select('id,source_thread_id,status').eq('organization_id',organization).eq('source_system','gmail').in('source_thread_id',page.candidates.map(x=>x.thread_id));
        if(existing.error)throw new SafeError(503,'No se pudo comprobar duplicados');
        for(const candidate of page.candidates){const linked=existing.data?.find(x=>x.source_thread_id===candidate.thread_id);candidate.existing_status=linked?.status??null;candidate.existing_opportunity_id=linked?.id??null;candidate.import_policy=importPolicy(candidate);}
      }
      const records=page.candidates.length?await threadRecords(db,organization,page.candidates.map(x=>x.thread_id)):null;
      const candidates=await Promise.all(page.candidates.map(async candidate=>({ ...candidate, processing:records?processingStatus(candidate.thread_id,records):null, confirmation_token:importEnabled&&candidate.import_policy==='new_candidate'?await issueConfirmation(key,confirmationContext,candidate,from):null })));
      const next_cursor=page.next?await seal(key,JSON.stringify({to,next:page.next}),cursorContext):null;
      return reply({status:'connected',window_start:new Date(from).toISOString(),window_end:new Date(to).toISOString(),candidates,scanned:page.scanned,estimate:page.estimate,next_cursor});
    }
    // ACT-04B: owner only, read-only. Not part of the QA entrypoint's allowed actions.
    if (body.action === 'history_audit') {
      if (!row || row.status !== 'connected' || row.mailbox_email !== config.mailbox) throw new SafeError(409,'No hay una conexión activa');
      if (Object.keys(body).some(k=>!['action','organization_id','since','cursor'].includes(k))) throw new SafeError(400,'Solicitud inválida');
      let to = Date.now(), pageToken: string|undefined;
      const from = auditSince(body.since, to);
      if (from === null) throw new SafeError(400,'Elige una fecha de los últimos 45 días');
      const cursorContext = context('audit:'+user.id+':'+row.connected_at+':'+from);
      if (body.cursor !== undefined && body.cursor !== null) {
        if(typeof body.cursor !== 'string' || body.cursor.length>12000) throw new SafeError(400,'Página inválida');
        try {
          const cursor=JSON.parse(await unseal(key,body.cursor,cursorContext));
          if(!Number.isSafeInteger(cursor.to)||cursor.to>Date.now()||Date.now()-cursor.to>30*60*1000||typeof cursor.next!=='string'||!cursor.next||cursor.next.length>=4096) throw new Error('Invalid cursor');
          to=cursor.to;pageToken=cursor.next;
        } catch { throw new SafeError(400,'La auditoría expiró. Vuelve a iniciarla.'); }
      }
      const refresh=await unseal(key,row.refresh_ciphertext,context('refresh'));
      const tokens=await googleToken(config,{grant_type:'refresh_token',refresh_token:refresh},request);
      if(tokens.scope!==undefined&&!exactScope(tokens.scope))throw new SafeError(409,'Permiso de Google inesperado');
      await verifyMailbox(config,tokens.access_token,request);
      let page;
      try { page=await readPreview(request,tokens.access_token,from,to,pageToken); }
      catch { throw new SafeError(503,'No se pudo leer esta página de Gmail. Vuelve a intentarlo.'); }
      await assertOwner(db,organization,user.id);
      // Without the records nothing can be called unregistered.
      const records=page.candidates.length?await threadRecords(db,organization,page.candidates.map(x=>x.thread_id)):null;
      const known=await db.from('romax_opportunities').select('subject,sender_email').eq('organization_id',organization).limit(1000);
      if((page.candidates.length&&!records)||known.error)throw new SafeError(503,'No se pudieron consultar los registros');
      const items=page.candidates.map(c=>({ thread_id:c.thread_id, subject:c.subject, sender:c.sender, received_at:c.received_at,
        reason:c.reason, bucket:auditBucket(c,processingStatus(c.thread_id,records!),(known.data??[]) as KnownRequest[]) }));
      const next_cursor=page.next?await seal(key,JSON.stringify({to,next:page.next}),cursorContext):null;
      return reply({ audit:{ items, scanned:page.scanned, next_cursor } });
    }
    if (body.action === 'download_unscanned_attachment') {
      if(readEnv('ROMAX_GMAIL_ATTACHMENT_UNSCANNED_ENABLED')!=='true')throw new SafeError(403,'Acceso a documentos sin escaneo no habilitado');
      if(Object.keys(body).some(k=>!['action','organization_id','opportunity_id','attachment_id','acknowledged'].includes(k))||
        body.acknowledged!==true||!isUuid(body.opportunity_id)||!isUuid(body.attachment_id))throw new SafeError(400,'Confirma el riesgo de descargar un archivo sin escaneo');
      const args={p_org:organization,p_opportunity:body.opportunity_id,p_actor:user.id,p_attachment:body.attachment_id,p_ack:true};
      const prepared=await db.rpc('romax_unscanned_document_access',{...args,p_commit:false,p_attempt:null,p_hash:null});
      if(prepared.error)throw new SafeError(prepared.error.code==='42501'?403:409,'Documento no disponible');
      const a=prepared.data;
      if(!a||!isUuid(a.attempt)||a.path!=='quarantine/'+organization+'/'+body.opportunity_id+'/'+body.attachment_id+'/'+a.attempt||
        typeof a.hash!=='string'||!/^[a-f0-9]{64}$/.test(a.hash)||!Number.isSafeInteger(a.size)||a.size<1||a.size>10485760||
        !['application/pdf','image/jpeg','image/png','text/plain','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.openxmlformats-officedocument.wordprocessingml.document'].includes(a.mime))throw new SafeError(503,'Documento no verificable');
      const object=await db.storage.from(QUARANTINE_BUCKET).download(a.path);
      if(object.error||!object.data||object.data.size!==a.size)throw new SafeError(409,'No se pudo verificar el objeto');
      const bytes=await object.data.arrayBuffer();
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
      if(hash!==a.hash)throw new SafeError(409,'La integridad del documento no coincide');
      await assertOwner(db,organization,user.id);
      const final=await db.rpc('romax_unscanned_document_access',{...args,p_commit:true,p_attempt:a.attempt,p_hash:hash});
      if(final.error||final.data?.status!=='released_unscanned')throw new SafeError(409,'No se pudo autorizar el acceso');
      // No signed URL, object path, inline rendering or clean claim; bytes only after audited authorization.
      return new Response(bytes,{status:200,headers:{...headers,'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="document"','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"}});
    }
    if (body.action === 'quarantine_attachments') {
      if(readEnv('ROMAX_GMAIL_ATTACHMENT_QUARANTINE_ENABLED')!=='true')throw new SafeError(403,'Descarga a cuarentena no habilitada');
      if(Object.keys(body).some(k=>!['action','organization_id','opportunity_id','attachment_ids','confirmed'].includes(k))||
         body.confirmed!==true||!isUuid(body.opportunity_id)||!Array.isArray(body.attachment_ids)||
         body.attachment_ids.length<1||body.attachment_ids.length>5||!body.attachment_ids.every(isUuid)||
         new Set(body.attachment_ids).size!==body.attachment_ids.length)throw new SafeError(400,'Selección de documentos inválida');
      if(!row||row.status!=='connected'||row.mailbox_email!==config.mailbox||!row.connected_at)throw new SafeError(409,'Conexión no disponible');
      const signal=AbortSignal.timeout(90000);
      const boundedRequest:typeof fetch=(input,init)=>request(input,{...init,signal:init?.signal?AbortSignal.any([signal,init.signal]):signal});
      const refresh=await unseal(key,row.refresh_ciphertext,context('refresh'));
      const tokens=await googleToken(config,{grant_type:'refresh_token',refresh_token:refresh},boundedRequest);
      if(tokens.scope!==undefined&&!exactScope(tokens.scope))throw new SafeError(409,'Permiso de Google inesperado');
      await verifyMailbox(config,tokens.access_token,boundedRequest);
      const stillAuthorized=async()=>{
        signal.throwIfAborted();await assertOwner(db,organization,user.id);
        const current=await getRow(db,organization);
        if(!current||current.status!=='connected'||current.connected_at!==row.connected_at||current.mailbox_email!==config.mailbox)
          throw new SafeError(409,'La conexión cambió');
      };
      await stillAuthorized();
      const args={p_org:organization,p_opportunity:body.opportunity_id,p_actor:user.id,p_connection_at:row.connected_at};
      const reserved=await db.rpc('romax_claim_attachment_downloads',{...args,p_ids:body.attachment_ids});
      if(reserved.error)throw new SafeError(reserved.error.code==='42501'?403:reserved.error.code==='22023'?400:reserved.error.code==='40001'?409:503,'No se pudo reservar la selección');
      const claims=reserved.data?.claims as Claim[]|undefined,skipped=reserved.data?.skipped;
      if(!Array.isArray(claims)||!Number.isInteger(skipped)||skipped<0||claims.length+skipped!==body.attachment_ids.length||
        claims.some(c=>!isUuid(c.id)||!isUuid(c.attempt)||!body.attachment_ids.includes(c.id)||
          c.path!=='quarantine/'+organization+'/'+body.opportunity_id+'/'+c.id+'/'+c.attempt)||
        new Set(claims.map(c=>c.id)).size!==claims.length||
        claims.some(c=>!Number.isSafeInteger(c.size)||c.size<1||c.size>10485760)||
        claims.reduce((sum,c)=>sum+c.size,0)>26214400||new Set(claims.map(c=>c.thread)).size>1)
        throw new SafeError(503,'Reserva no verificable');
      let metadata:Awaited<ReturnType<typeof discoverAttachments>>|null=null;
      let existing:RegistryRow[]|null=null;
      if(claims.length){const reg=await db.from('romax_opportunity_attachments').select('source_message_id,source_attachment_id,source_locator_kind,filename,mime_type,size_bytes,source_received_at,source_direction').eq('organization_id',organization).eq('opportunity_id',body.opportunity_id).eq('source_system','gmail').limit(501);if(!reg.error&&Array.isArray(reg.data)&&reg.data.length<=500)existing=reg.data as RegistryRow[];}
      if(claims.length){try{metadata=await discoverAttachments(boundedRequest,tokens.access_token,claims[0].thread,config.mailbox,signal);}catch{/* fail closed per reservation */}}
      const results:{id:string;status:string}[]=[];
      for(const claim of claims){
        const finishArgs={...args,p_attachment:claim.id,p_attempt:claim.attempt};
        let outcome:'quarantined'|'failed'|'uncertain'='uncertain',hash:string|null=null,error:string|null=null;
        let uploadStarted=false;
        try{
          await stillAuthorized();
          if(!metadata||!existing)throw new QuarantineError('remote_error');
          const locator=currentDownloadLocator(claim,metadata.items,existing,metadata.partial);
          if(!locator)throw new QuarantineError('source_changed');
          const binary=await fetchQuarantineBytes(boundedRequest,tokens.access_token,{...claim,locator},signal);
          await stillAuthorized();
          uploadStarted=true;
          const stored=await db.storage.from(QUARANTINE_BUCKET).upload(claim.path,new Blob([binary.bytes],{type:'application/octet-stream'}),{contentType:'application/octet-stream',upsert:false});
          if(stored.error){error='storage_uncertain';}
          else{hash=binary.hash;}
        }catch(e){error=uploadStarted?'storage_uncertain':e instanceof QuarantineError?e.code:'remote_error';}
        try{
          // A lost response can leave a private orphan. Never overwrite or delete it here.
          const final=await db.rpc('romax_finish_attachment_download',{...finishArgs,p_hash:hash,p_size:hash?claim.size:null,p_error:error});
          if(!final.error&&final.data?.status===(hash?'quarantined':'failed'))outcome=final.data.status;
        }catch{/* reservation expires; reconciliation is a separate controlled operation */}
        results.push({id:claim.id,status:outcome});
      }
      return reply({quarantine:{results,skipped,available:0,scan_required:true}});
    }
    if (body.action === 'discover_attachments') {
      if(readEnv('ROMAX_GMAIL_ATTACHMENT_DISCOVERY_ENABLED')!=='true')throw new SafeError(403,'Detección de adjuntos no habilitada');
      if(Object.keys(body).some(k=>!['action','organization_id','opportunity_id','confirmed'].includes(k))||
         body.confirmed!==true||!isUuid(body.opportunity_id))throw new SafeError(400,'Confirma la detección de la solicitud');
      if(!row||row.status!=='connected'||row.mailbox_email!==config.mailbox||!row.connected_at)throw new SafeError(409,'Conexión no disponible');
      const lookup=await db.from('romax_opportunities').select('id,source_thread_id,source_system')
        .eq('organization_id',organization).eq('id',body.opportunity_id).eq('source_system','gmail').maybeSingle();
      if(lookup.error||!lookup.data?.source_thread_id)throw new SafeError(404,'Solicitud no disponible o sin acceso');
      const signal=AbortSignal.timeout(30000);
      const boundedRequest:typeof fetch=(input,init)=>request(input,{...init,signal:init?.signal?AbortSignal.any([signal,init.signal]):signal});
      const refresh=await unseal(key,row.refresh_ciphertext,context('refresh'));
      const tokens=await googleToken(config,{grant_type:'refresh_token',refresh_token:refresh},boundedRequest);
      if(tokens.scope!==undefined&&!exactScope(tokens.scope))throw new SafeError(409,'Permiso de Google inesperado');
      await verifyMailbox(config,tokens.access_token,boundedRequest);
      let discovery;
      try{discovery=await discoverAttachments(boundedRequest,tokens.access_token,lookup.data.source_thread_id,config.mailbox,signal);}
      catch{throw new SafeError(409,'No se pudo verificar los metadatos del hilo; vuelve a intentarlo');}
      await assertOwner(db,organization,user.id);
      const current=await getRow(db,organization);
      if(!current||current.status!=='connected'||current.connected_at!==row.connected_at||current.mailbox_email!==config.mailbox)
        throw new SafeError(409,'La conexión cambió');
      signal.throwIfAborted();
      const {items,...stats}=discovery;
      const reg=await db.from('romax_opportunity_attachments').select('source_message_id,source_attachment_id,source_locator_kind,filename,mime_type,size_bytes,source_received_at,source_direction').eq('organization_id',organization).eq('opportunity_id',body.opportunity_id).eq('source_system','gmail').limit(501);
      if(reg.error||!Array.isArray(reg.data)||reg.data.length>500)throw new SafeError(409,'Registro documental no verificable');
      let payload;try{payload=registryPayload(items,reg.data as RegistryRow[],stats.partial);}catch{throw new SafeError(409,'Identidad documental ambigua; no se modificaron los registros');}
      const result=await db.rpc('romax_register_gmail_attachment_metadata',{p_org:organization,p_opportunity:body.opportunity_id,
        p_actor:user.id,p_connection_at:row.connected_at,p_thread:lookup.data.source_thread_id,p_items:payload});
      if(result.error)throw new SafeError(result.error.code==='42501'?403:result.error.code==='23505'?409:503,'No se pudo registrar la detección');
      const registered=result.data?.registered,unchanged=result.data?.unchanged;
      if(!Number.isInteger(registered)||!Number.isInteger(unchanged)||registered<0||unchanged<0||registered+unchanged!==items.length)
        throw new SafeError(503,'Resultado de detección no verificable');
      // No source IDs, filenames, raw errors, credentials or binary contents in response.
      return reply({discovery:{...stats,detected:items.length,registered,unchanged}});
    }
    if (body.action === 'enrichment_preview') {
      if(readEnv('ROMAX_GMAIL_ENRICHMENT_ENABLED')!=='true')throw new SafeError(403,'Enriquecimiento Gmail no habilitado');
      if(!isUuid(body.opportunity_id)||!row||row.status!=='connected'||row.mailbox_email!==config.mailbox)
        throw new SafeError(409,'Solicitud o conexión no disponible');
      const lookup=await db.from('romax_opportunities').select('id,source_thread_id,source_system,received_at')
        .eq('organization_id',organization).eq('id',body.opportunity_id).eq('source_system','gmail').maybeSingle();
      if(lookup.error||!lookup.data?.source_thread_id)throw new SafeError(404,'Solicitud no disponible o sin acceso');
      const refresh=await unseal(key,row.refresh_ciphertext,context('refresh'));
      const tokens=await googleToken(config,{grant_type:'refresh_token',refresh_token:refresh},request);
      if(tokens.scope!==undefined&&!exactScope(tokens.scope))throw new SafeError(409,'Permiso de Google inesperado');
      await verifyMailbox(config,tokens.access_token,request);
      let candidate;
      try{
        // Existing opportunity, not a new seven-day candidate. Never accept browser thread ids.
        const page=await readPreview(request,tokens.access_token,0,Date.now(),undefined,lookup.data.source_thread_id,true);
        candidate=page.candidates[0];
      }catch{throw new SafeError(409,'No se pudo leer el hilo completo dentro de los límites. Conserva la revisión manual');}
      if(!candidate||candidate.body_limited)throw new SafeError(409,'Hilo no disponible para revisión completa');
      await assertOwner(db,organization,user.id);
      const current=await getRow(db,organization);
      if(!current||current.status!=='connected'||current.connected_at!==row.connected_at||current.mailbox_email!==config.mailbox)
        throw new SafeError(409,'La conexión cambió');
      // No IDs, body, tokens or attachments in browser response. Parsed dates are suggestions, not approved values.
      const proofContext=context('enrichment:'+user.id+':'+row.connected_at+':'+config.origin+':'+body.opportunity_id);
      const evidence=(value:unknown,excerpt:string,message_id:string,received_at:string)=>({value,evidence:excerpt,message_id,received_at,parser:'romax-r3-gmail-2.2'});
      const choices:Record<string,unknown[]>={title:[evidence(candidate.subject.slice(0,300),candidate.subject.slice(0,300),candidate.message_id,candidate.received_at)],summary:[evidence(candidate.snippet,candidate.snippet.slice(0,500),candidate.message_id,candidate.received_at)]};
      if(candidate.reference&&candidate.reference_source){choices.reference=[evidence(candidate.reference,candidate.reference,candidate.reference_source.message_id,candidate.reference_source.received_at)];}
      const observations:Record<string,unknown>={};
      const deadlines=[];
      if(candidate.deadline_events.length>30)throw new SafeError(409,'Demasiados eventos de plazo; revisa manualmente el hilo');
      for(const event of candidate.deadline_events){
        if(!event.source_message_id||!event.source_received_at)continue;
        const eventKey=await hashState(JSON.stringify([event.source_message_id,event.raw,event.date,event.time,event.kind]));
        const value={key:eventKey,raw:event.raw,date:event.date,time:event.time,kind:event.kind,ambiguous:event.status==='ambiguous'};
        deadlines.push(value);observations[eventKey]=evidence(value,event.raw,event.source_message_id,event.source_received_at);
        if(event.status==='ambiguous'||!event.date)continue;
        for(const [field,value] of [['deadline_date',event.date],['deadline_time',event.time],['deadline_note',event.raw]] as const){
          (choices[field]??=[]).push({...evidence(value,event.raw.slice(0,500),event.source_message_id,event.source_received_at),event_key:eventKey});
        }
      }
      const proof=await seal(key,JSON.stringify({expires:Date.now()+15*60*1000,choices,observations}),proofContext);
      return reply({enrichment:{subject:candidate.subject,sender:senderEmail(candidate.sender),excerpt:candidate.snippet,
        reference:candidate.reference,reference_kind:candidate.reference&&/^RMX[- ]/i.test(candidate.reference)?'internal_quote':candidate.reference_source?'client_request':'unknown',reference_verified:!!candidate.reference_source,
        deadlines,
        source_received_at:candidate.received_at,text_source:candidate.text_source,parser:'romax-r3-gmail-2.2',category:candidate.category,proof}});
    }
    if(body.action==='save_enrichment'){
      if(readEnv('ROMAX_GMAIL_ENRICHMENT_ENABLED')!=='true')throw new SafeError(403,'Enriquecimiento Gmail no habilitado');
      if(body.confirmed!==true||!isUuid(body.opportunity_id)||!isUuid(body.request_id)||!Number.isInteger(body.expected_revision)||body.expected_revision<0||
        typeof body.proof!=='string'||body.proof.length>180000||!body.snapshot||typeof body.snapshot!=='object'||Array.isArray(body.snapshot)||JSON.stringify(body.snapshot).length>32768)
        throw new SafeError(400,'Revisión inválida');
      const args={p_org:organization,p_opportunity:body.opportunity_id,p_expected:body.expected_revision,p_request:body.request_id,p_snapshot:body.snapshot,p_actor:user.id};
      const receipt=await db.rpc('romax_find_request_review_receipt',args);
      if(receipt.error)throw new SafeError(receipt.error.code==='22023'?409:503,'No se pudo comprobar el resultado anterior');
      if(receipt.data)return reply({review:receipt.data,recovered:true});
      if(!row||row.status!=='connected'||row.mailbox_email!==config.mailbox)throw new SafeError(409,'Conexión no disponible');
      const proofContext=context('enrichment:'+user.id+':'+row.connected_at+':'+config.origin+':'+body.opportunity_id);
      let decoded;
      try{decoded=JSON.parse(await unseal(key,body.proof,proofContext));}catch{throw new SafeError(409,'Propuesta inválida; vuelve a leer Gmail');}
      if(!Number.isFinite(decoded.expires)||decoded.expires<=Date.now()||!decoded.choices)throw new SafeError(409,'Propuesta vencida; vuelve a leer Gmail');
      const fields:Record<string,unknown>={};
      for(const [field,source] of Object.entries(body.snapshot.provenance??{})){
        const s=source as {source?:string;evidence?:string};
        if(s.source!=='gmail_reviewed')continue;
        const options=decoded.choices[field];
        if(!Array.isArray(options))continue;
        const match=options.find(x=>JSON.stringify(x.value)===JSON.stringify(body.snapshot[field])&&x.evidence===s.evidence&&
          (!field.startsWith('deadline_')||body.snapshot.deadline_observations?.some((event:{key:string;decision:string;date:string;time:string|null;raw:string})=>event.key===x.event_key&&event.decision==='accepted'&&event.date===body.snapshot.deadline_date&&event.time===body.snapshot.deadline_time&&event.raw===body.snapshot.deadline_note)));
        if(match)fields[field]=match;
      }
      const observations:Record<string,unknown>={};
      if(Array.isArray(body.snapshot.deadline_observations))for(const event of body.snapshot.deadline_observations){if(event&&typeof event.key==='string'&&/^[0-9a-f]{64}$/.test(event.key)&&decoded.observations?.[event.key])observations[event.key]=decoded.observations[event.key];}
      const result=await db.rpc('romax_save_request_review_verified',{...args,p_verified:{connection_at:row.connected_at,fields,observations}});
      if(result.error)throw new SafeError(result.error.code==='40001'?409:422,'No se pudo guardar la revisión; verifica los datos y la versión');
      return reply({review:result.data});
    }
    if (body.action === 'confirm_import') {
      if(!importEnabled)throw new SafeError(403,'Importación no habilitada');
      if(body.confirmed!==true||!row||row.status!=='connected'||row.mailbox_email!==config.mailbox)throw new SafeError(409,'Confirma la importación con una conexión activa');
      let confirmation;
      try{confirmation=await openConfirmation(key,confirmationContext,body.confirmation_token);}
      catch{throw new SafeError(409,'La confirmación expiró o cambió; sincroniza nuevamente');}
      const refresh=await unseal(key,row.refresh_ciphertext,context('refresh'));
      const tokens=await googleToken(config,{grant_type:'refresh_token',refresh_token:refresh},request);
      if(tokens.scope!==undefined&&!exactScope(tokens.scope))throw new SafeError(409,'Permiso de Google inesperado');
      await verifyMailbox(config,tokens.access_token,request);
      const page=await readPreview(request,tokens.access_token,confirmation.from,Date.now(),undefined,confirmation.thread);
      const candidate=page.candidates[0];
      if(!candidate||candidate.message_id!==confirmation.message||importPolicy(candidate)!=='new_candidate'||await candidateDigest(candidate)!==confirmation.digest)
        throw new SafeError(409,'La conversación cambió o requiere revisión; sincroniza nuevamente');
      await assertOwner(db,organization,user.id);
      const result=await db.rpc('romax_confirm_gmail_import',{
        p_org:organization,p_actor:user.id,p_connected_at:row.connected_at,
        p_confirmation_hash:await hashState(confirmation.nonce),p_digest:confirmation.digest,
        p_expires_at:new Date(confirmation.expires).toISOString(),
        p_thread:candidate.thread_id,p_message:candidate.message_id,p_subject:candidate.subject,
        p_sender:senderEmail(candidate.sender),p_received_at:candidate.received_at,
        p_snippet:candidate.snippet.slice(0,500),p_reason:candidate.reason
      });
      if(result.error||!result.data)throw new SafeError(409,'No se pudo confirmar la importación; sincroniza para comprobar su estado');
      return reply(result.data);
    }
    if (body.action === 'verify') {
      if (!row || row.status !== 'connected' || row.mailbox_email !== config.mailbox) throw new SafeError(409,'No hay una conexión activa');
      const refresh = await unseal(key,row.refresh_ciphertext,context('refresh'));
      const tokens = await googleToken(config,{grant_type:'refresh_token',refresh_token:refresh},request);
      if (tokens.scope !== undefined && !exactScope(tokens.scope)) throw new SafeError(409,'Permiso de Google inesperado');
      await verifyMailbox(config,tokens.access_token,request);
      return reply({status:'connected',mailbox:config.mailbox,verified:true});
    }
    if (body.action === 'disconnect') {
      if (!row || row.status === 'disconnected') return reply({status:'disconnected'});
      if (row.status === 'pending' || (row.status === 'exchanging' && expired)) {
        const cancelled = await db.from(table).update({status:'disconnected',...clearAttempt,...clearConnection,updated_at:now()}).eq('organization_id',organization).eq('status',row.status).eq('attempt_hash',row.attempt_hash).select('organization_id').maybeSingle();
        if (cancelled.error || !cancelled.data) throw new SafeError(409,'La conexión cambió; vuelve a intentar');
        return reply({status:'disconnected'});
      }
      if (row.status !== 'connected' && row.status !== 'revoking') throw new SafeError(409,'Hay una conexión en curso');
      if (row.status === 'revoking' && Date.now() - Date.parse(row.updated_at) < 60000) throw new SafeError(409,'Revocación en curso; vuelve a consultar el estado');
      // No new OAuth attempt is allowed while revoking. Retrying revocation is safe.
      const locked = await db.from(table).update({status:'revoking',updated_at:now()}).eq('organization_id',organization).eq('status',row.status).eq('updated_at',row.updated_at).select('updated_at').maybeSingle();
      if (locked.error || !locked.data) throw new SafeError(409,'La conexión cambió; vuelve a intentar');
      const refresh = await unseal(key,row.refresh_ciphertext,context('refresh'));
      const response = await request('https://oauth2.googleapis.com/revoke',{method:'POST',body:new URLSearchParams({token:refresh}),signal:AbortSignal.timeout(15000),redirect:'error'});
      if (!response.ok && response.status !== 400) throw new SafeError(503,'Revocación pendiente; vuelve a intentar');
      if (response.status===400) {
        // Do not infer that a generic 400 revoked a credential.
        const data = await response.json().catch(()=>null);
        if (data?.error !== 'invalid_token') throw new SafeError(503,'Revocación pendiente; vuelve a intentar');
      }
      const cleared = await db.from(table).update({status:'disconnected',...clearAttempt,...clearConnection,updated_at:now()}).eq('organization_id',organization).eq('status','revoking').eq('updated_at',locked.data.updated_at).select('organization_id').maybeSingle();
      if (cleared.error || !cleared.data) throw new SafeError(409,'Revocación pendiente; vuelve a intentar');
      return reply({status:'disconnected'});
    }
    throw new SafeError(400,'Acción no disponible');
  } catch (error) {
    // Never log codes, tokens, provider response bodies or raw exceptions.
    if (error instanceof SafeError) return reply({error:error.message},error.status);
    if (error instanceof Error && error.message === 'Unauthorized') return reply({error:'Sesión requerida'},401);
    return reply({error:'No se pudo completar la operación de Gmail'},503);
  }
  };
}


// Isolated Preview-only entrypoint. This origin is the stable Vercel branch alias;
// OAuth lifecycle is blocked; confirmation is disabled unless its separate QA flag is enabled.
export const QA_APP_ORIGIN = 'https://one-facility-git-feature-romax-r3-29c35c-alexiscasasrs-projects.vercel.app';
export function createQaHandler() {
  const readEnv = (name: string) => name === 'ROMAX_GMAIL_APP_ORIGIN' ? (env('ROMAX_GMAIL_QA_APP_ORIGIN')||QA_APP_ORIGIN) : name==='ROMAX_GMAIL_IMPORT_ENABLED' ? env('ROMAX_GMAIL_QA_IMPORT_ENABLED') : name==='ROMAX_GMAIL_ENRICHMENT_ENABLED' ? env('ROMAX_GMAIL_QA_ENRICHMENT_ENABLED') : name==='ROMAX_GMAIL_ATTACHMENT_DISCOVERY_ENABLED' ? env('ROMAX_GMAIL_QA_ATTACHMENT_DISCOVERY_ENABLED') : name==='ROMAX_GMAIL_ATTACHMENT_QUARANTINE_ENABLED' ? env('ROMAX_GMAIL_QA_ATTACHMENT_QUARANTINE_ENABLED') : name==='ROMAX_GMAIL_ATTACHMENT_UNSCANNED_ENABLED' ? env('ROMAX_GMAIL_QA_ATTACHMENT_UNSCANNED_ENABLED') : env(name);
  return createHandler({ authenticate:getAuthenticatedUser, service:createServiceClient, request:fetch, readEnv }, new Set(['status','preview','confirm_import','enrichment_preview','save_enrichment','discover_attachments','quarantine_attachments','download_unscanned_attachment']));
}
