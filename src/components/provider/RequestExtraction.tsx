import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {loadJobs,loadCandidates,loadEvidence,loadReviewCounts,requestRead,type ReviewCounts} from './romaxExtractionApi';
import ExtractionReview from './ExtractionReview';
import DocumentDataReview from './DocumentDataReview';
import type {FichaDeadline} from './romaxDocumentProposals';
import {canExtract,canRetry,readingState,readingLabels,limitationNote,statusLabels,kindLabels,decisionLabels,decisionStyles,reasonLabels,locationLabel,latestJobs,type ExtractionJob,type Evidence,type Candidate} from './romaxExtraction';
import type {Attachment} from './romaxRequestList';
type Props={organizationId:string;opportunityId:string;attachments:Attachment[];owner:boolean;ficha?:FichaDeadline|null};
type Page<T>={rows:T[];loading:boolean;failed:boolean};
const empty=<T,>():Page<T>=>({rows:[],loading:true,failed:false});
function ReviewRun({org,op,job,ficha}:{org:string;op:string;job:ExtractionJob;ficha?:FichaDeadline|null}){
 const [tab,setTab]=useState<'candidates'|'evidence'|'data'>('candidates');
 const [after,setAfter]=useState(0),[history,setHistory]=useState<number[]>([]);
 const [candidatePage,setCandidates]=useState<Page<Candidate>>(empty),[evidencePage,setEvidence]=useState<Page<Evidence>>(empty);
 const [reload,setReload]=useState(0);
 const [counts,setCounts]=useState<ReviewCounts|null>(null);
 useEffect(()=>{let active=true;if(job.run_id)void loadReviewCounts(org,op,job.run_id).then(v=>{if(active)setCounts(v);}).catch(()=>{if(active)setCounts(null);});return()=>{active=false;};},[org,op,job.run_id,reload]);
 useEffect(()=>{
  if(!job.run_id||tab==='data')return;
  const ctrl=new AbortController();
  if(tab==='candidates'){
   setCandidates(empty());
   void loadCandidates(org,op,job.run_id,after,ctrl.signal).then(rows=>{if(!ctrl.signal.aborted)setCandidates({rows,loading:false,failed:false});}).catch(()=>{if(!ctrl.signal.aborted)setCandidates({rows:[],loading:false,failed:true});});
  }else{
   setEvidence(empty());
   void loadEvidence(org,op,job.run_id,after,ctrl.signal).then(rows=>{if(!ctrl.signal.aborted)setEvidence({rows,loading:false,failed:false});}).catch(()=>{if(!ctrl.signal.aborted)setEvidence({rows:[],loading:false,failed:true});});
  }
  return()=>ctrl.abort();
 },[org,op,job.run_id,tab,after,reload]);
 const page=tab==='candidates'?candidatePage:evidencePage;
 const changeTab=(next:'candidates'|'evidence'|'data')=>{setAfter(0);setHistory([]);setCandidates(empty());setEvidence(empty());setTab(next);};
 return <div className="space-y-3 rounded border p-3">
  <h4 className="font-medium">Resultado de extracción · generación {job.generation}</h4>
  {job.status==='partial'&&<p role="note" className="rounded bg-amber-500/10 p-2 text-sm">Resultado parcial. La ausencia de un dato no significa que el documento no lo contenga. Requiere revisión adicional.</p>}
  <p className="text-xs text-muted-foreground">Las decisiones se conservan por propuesta. La incorporación al análisis técnico aún no está habilitada.</p>
  {counts?<p className="text-sm">Pendientes: {counts.pending} · Aceptadas: {counts.accepted} · Corregidas: {counts.corrected} · Rechazadas: {counts.rejected}</p>:<p className="text-sm">Contadores no disponibles.</p>}
  <div className="flex flex-wrap gap-2"><Button size="sm" variant={tab==='candidates'?'default':'outline'} onClick={()=>changeTab('candidates')}>Propuestas</Button><Button size="sm" variant={tab==='evidence'?'default':'outline'} onClick={()=>changeTab('evidence')}>Toda la evidencia</Button><Button size="sm" variant={tab==='data'?'default':'outline'} onClick={()=>changeTab('data')}>Plazos y recursos</Button><Button size="sm" variant="outline" onClick={()=>{setCandidates(empty());setEvidence(empty());setReload(n=>n+1);}}>Actualizar</Button></div>
  {tab==='data'&&job.run_id?<DocumentDataReview org={org} op={op} run={job.run_id} partial={job.status==='partial'} ficha={ficha}/>:page.loading?<p role="status" className="text-sm">Cargando resultados…</p>:page.failed?<p role="alert" className="text-sm">No se pudo consultar el resultado. Comprueba permisos o configuración.</p>:!page.rows.length?<p className="text-sm">No hay registros en esta página. No equivale a una extracción completa.</p>:tab==='candidates'?candidatePage.rows.map(c=><article key={c.ordinal} className={`space-y-2 rounded border p-3 text-sm ${decisionStyles[c.decision]}`}>
    <div className="flex flex-wrap gap-2"><Badge variant="outline">{kindLabels[c.kind]}</Badge><Badge variant="outline" className={decisionStyles[c.decision]}>{decisionLabels[c.decision]}</Badge></div>
    <p className="whitespace-pre-wrap break-words font-medium">{(c.correction??c.proposal).description}</p>
    {c.correction&&<p className="break-words text-xs text-muted-foreground">Corrección manual · Propuesta original: {c.proposal.description}</p>}
    <p>Cantidad: {(c.correction??c.proposal).quantity??'No confirmada'} · Unidad: {(c.correction??c.proposal).unit_raw??'No informada'}</p>
    {(c.correction??c.proposal).code_raw&&<p>Código: {(c.correction??c.proposal).code_raw}</p>}
    {(c.correction??c.proposal).specification&&<p className="whitespace-pre-wrap break-words">{(c.correction??c.proposal).specification}</p>}
    {!!c.proposal.flags?.length&&<p className="break-words text-xs text-amber-700 dark:text-amber-400">Revisar: {c.proposal.flags.join(', ')}</p>}
    <p className="text-xs text-muted-foreground">{locationLabel(c.location)} · Revisión {c.revision}</p>
    <details><summary className="cursor-pointer text-sm">Ver evidencia literal</summary><pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-muted p-2 text-xs">{c.excerpt}</pre></details>
    <ExtractionReview key={`${c.ordinal}-${c.revision}`} org={org} op={op} job={job} candidate={c} onSaved={()=>setReload(n=>n+1)} />
   </article>):evidencePage.rows.map(e=><article key={e.ordinal} className="rounded border p-3"><p className="text-xs text-muted-foreground">{locationLabel(e.location)}</p><pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words text-xs">{e.excerpt}</pre></article>)}
  {tab!=='data'&&<div className="flex gap-2"><Button size="sm" variant="outline" disabled={!history.length||page.loading} onClick={()=>{setAfter(history[history.length-1]);setHistory(h=>h.slice(0,-1));setCandidates(empty());setEvidence(empty());}}>Anterior</Button><Button size="sm" variant="outline" disabled={page.loading||page.failed||page.rows.length!==50} onClick={()=>{setHistory(h=>[...h,after]);setAfter(page.rows[page.rows.length-1].ordinal);setCandidates(empty());setEvidence(empty());}}>Siguiente</Button></div>}
 </div>;
}
export default function RequestExtraction({organizationId,opportunityId,attachments,owner,ficha}:Props){
 const [page,setPage]=useState<Page<ExtractionJob>>(empty),[offset,setOffset]=useState(0),[reload,setReload]=useState(0),[selected,setSelected]=useState<string|null>(null);
 useEffect(()=>{
  const ctrl=new AbortController();
  setPage(empty());setSelected(null);
  void loadJobs(organizationId,opportunityId,offset,ctrl.signal).then(rows=>{if(!ctrl.signal.aborted)setPage({rows,loading:false,failed:false});}).catch(()=>{if(!ctrl.signal.aborted)setPage({rows:[],loading:false,failed:true});});
  return()=>ctrl.abort();
 },[organizationId,opportunityId,offset,reload]);
 const canRequest=owner&&import.meta.env.VITE_ROMAX_EXTRACTION_REQUEST_ENABLED==='true';
 const [asking,setAsking]=useState<string|null>(null),[sending,setSending]=useState(false),[notice,setNotice]=useState('');
 const busy=useRef(false),requests=useRef(new Map<string,string>());
 const ask=async(doc:string,retry:boolean)=>{
  if(!canRequest||busy.current)return;
  busy.current=true;setSending(true);setNotice('');
  // The same identifier is reused until it succeeds, so a repeated click cannot queue twice.
  const key=doc+':'+retry,id=requests.current.get(key)??crypto.randomUUID();requests.current.set(key,id);
  try{
   const answer=await requestRead(organizationId,opportunityId,doc,id,retry) as {status?:string}|null;
   // The database returns the existing job when this file was already read with this reader.
   requests.current.delete(key);setAsking(null);setNotice(answer?.status==='queued'?'Lectura solicitada. Queda pendiente de escaneo.':'Este archivo ya tenía una lectura. Se actualizaron los estados; no se pidió otra.');setOffset(0);setReload(n=>n+1);
  }catch{setNotice('No se pudo solicitar la lectura. Puede estar desactivada, faltar permisos o el archivo no ser elegible.');}
  finally{busy.current=false;setSending(false);}
 };
 const docMap=new Map(attachments.filter(a=>a.opportunity_id===opportunityId).map(a=>[a.id,a]));
 const jobs=page.rows.filter(j=>docMap.has(j.attachment_id));
 const latest=latestJobs(jobs);
 const active=jobs.find(j=>j.job_id===selected);
 return <section className="space-y-3 rounded border p-3">
  <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-medium">Extracción de información técnica</h3><Button size="sm" variant="outline" onClick={()=>{setPage(empty());setSelected(null);setOffset(0);setReload(n=>n+1);}}>Actualizar estados</Button></div>
  <p className="text-sm text-muted-foreground">Cada archivo se escanea antes de leerlo. Los documentos originales permanecen intactos.</p>
  {owner&&!canRequest&&<p className="rounded bg-muted p-2 text-sm">La solicitud de lectura no está activada.</p>}
  <p role="status" className="text-sm">{notice}</p>
  {page.loading?<p role="status" className="text-sm">Consultando ejecuciones…</p>:page.failed?<p role="alert" className="text-sm">Extracción no disponible en este entorno o sin permisos. La gestión documental sigue disponible.</p>:<>
   <ul className="space-y-1">{[...docMap.values()].map(a=>{
    const job=latest.get(a.id),note=job?limitationNote(job,a.mime_type):null,state=job?readingState(job):null;
    // Only on the first page is "no job" known to mean that it was never requested here.
    const retry=!!job&&canRetry(job),offer=canRequest&&offset===0&&canExtract(a)&&(!job||retry);
    return <li key={a.id} className="space-y-1 rounded bg-muted/40 p-2 text-sm">
     <div className="flex flex-wrap items-center justify-between gap-2"><span className="min-w-0 break-all">{a.filename}</span><Badge variant="outline">{state?readingLabels[state]:canExtract(a)?'Sin solicitar':'No elegible'}</Badge></div>
     {job&&state!=='ready'&&job.error_code&&<p className="text-xs text-muted-foreground">{reasonLabels[job.error_code]??'Motivo no reconocido'}</p>}
     {note&&<p role="note" className="text-xs text-amber-700 dark:text-amber-400">{note}</p>}
     {state==='ready'&&job&&<Button size="sm" variant="outline" aria-label={'Revisar '+a.filename} onClick={()=>setSelected(job.job_id)}>Revisar</Button>}
     {offer&&asking!==a.id&&<Button size="sm" variant="outline" disabled={sending} aria-label={(retry?'Reintentar lectura de ':'Solicitar lectura de ')+a.filename} onClick={()=>{setAsking(a.id);setNotice('');}}>{retry?'Reintentar lectura':'Solicitar lectura'}</Button>}
     {offer&&asking===a.id&&<div className="space-y-2 rounded border p-2"><p>Se pedirá la lectura solo de «{a.filename}». Antes de leerlo se escanea; si el escaneo no es posible o detecta una amenaza, no se lee.</p><div className="flex flex-wrap gap-2"><Button size="sm" disabled={sending} onClick={()=>void ask(a.id,retry)}>{sending?'Solicitando…':'Confirmar solicitud'}</Button><Button size="sm" variant="outline" disabled={sending} onClick={()=>setAsking(null)}>Cancelar</Button></div></div>}
    </li>;})}</ul>
   <h4 className="text-sm font-medium">Centralizador de ejecuciones · página {offset/50+1}</h4>
   {!jobs.length&&<p className="text-sm text-muted-foreground">No hay ejecuciones visibles en esta página.</p>}
   {!!jobs.length&&<label className="block text-sm">Generación<select className="mt-1 block w-full rounded border bg-background p-2" value={selected??''} onChange={e=>setSelected(e.target.value||null)}><option value="">Selecciona una generación</option>{jobs.map(j=><option key={j.job_id} value={j.job_id}>{docMap.get(j.attachment_id)?.filename} · generación {j.generation} · {statusLabels[j.status]}</option>)}</select></label>}
   {active&&<p className="text-xs text-muted-foreground">{active.created_at} · {active.parser_version} · Intentos {active.attempts}{active.error_code&&` · ${reasonLabels[active.error_code]??'Motivo no reconocido'}`}</p>}
   <div className="flex gap-2"><Button size="sm" variant="outline" disabled={offset===0} onClick={()=>{setPage(empty());setSelected(null);setOffset(n=>Math.max(0,n-50));}}>Anterior</Button><Button size="sm" variant="outline" disabled={page.rows.length!==50||offset>=100000} onClick={()=>{setPage(empty());setSelected(null);setOffset(n=>n+50);}}>Siguiente</Button></div>
   {active?.run_id&&['succeeded','partial'].includes(active.status)&&<ReviewRun key={active.job_id} org={organizationId} op={opportunityId} job={active} ficha={ficha}/>}
  </>}
 </section>;
}
