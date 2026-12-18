import {useEffect,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {loadJobs,loadCandidates,loadEvidence,loadReviewCounts,type ReviewCounts} from './romaxExtractionApi';
import ExtractionReview from './ExtractionReview';
import DocumentDataReview from './DocumentDataReview';
import type {FichaDeadline} from './romaxDocumentProposals';
import {canExtract,statusLabels,kindLabels,decisionLabels,decisionStyles,reasonLabels,locationLabel,latestJobs,type ExtractionJob,type Evidence,type Candidate} from './romaxExtraction';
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
 const docMap=new Map(attachments.filter(a=>a.opportunity_id===opportunityId).map(a=>[a.id,a]));
 const jobs=page.rows.filter(j=>docMap.has(j.attachment_id));
 const latest=latestJobs(jobs);
 const active=jobs.find(j=>j.job_id===selected);
 const eligible=[...docMap.values()].filter(canExtract);
 return <section className="space-y-3 rounded border p-3">
  <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-medium">Extracción de información técnica</h3><Button size="sm" variant="outline" onClick={()=>{setPage(empty());setSelected(null);setOffset(0);setReload(n=>n+1);}}>Actualizar estados</Button></div>
  <p className="text-sm text-muted-foreground">Consulta de ejecuciones y evidencia. Los documentos originales permanecen intactos.</p>
  {owner&&<p className="rounded bg-muted p-2 text-sm">Motor operativo aún no activado. {eligible.length} documento(s) cumplen los criterios de formato y conservación; no se iniciará una extracción desde esta pantalla.</p>}
  {page.loading?<p role="status" className="text-sm">Consultando ejecuciones…</p>:page.failed?<p role="alert" className="text-sm">Extracción no disponible en este entorno o sin permisos. La gestión documental sigue disponible.</p>:<>
   <div className="space-y-1">{[...docMap.values()].map(a=><div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded bg-muted/40 p-2 text-sm"><span className="min-w-0 break-all">{a.filename}</span><Badge variant="outline">{latest.has(a.id)?statusLabels[latest.get(a.id)!.status]:canExtract(a)?'Sin ejecución en esta página':'No elegible'}</Badge></div>)}</div>
   <h4 className="text-sm font-medium">Centralizador de ejecuciones · página {offset/50+1}</h4>
   {!jobs.length&&<p className="text-sm text-muted-foreground">No hay ejecuciones visibles en esta página.</p>}
   {!!jobs.length&&<label className="block text-sm">Generación<select className="mt-1 block w-full rounded border bg-background p-2" value={selected??''} onChange={e=>setSelected(e.target.value||null)}><option value="">Selecciona una generación</option>{jobs.map(j=><option key={j.job_id} value={j.job_id}>{docMap.get(j.attachment_id)?.filename} · generación {j.generation} · {statusLabels[j.status]}</option>)}</select></label>}
   {active&&<p className="text-xs text-muted-foreground">{active.created_at} · {active.parser_version} · Intentos {active.attempts}{active.error_code&&` · ${reasonLabels[active.error_code]??'Motivo no reconocido'}`}</p>}
   <div className="flex gap-2"><Button size="sm" variant="outline" disabled={offset===0} onClick={()=>{setPage(empty());setSelected(null);setOffset(n=>Math.max(0,n-50));}}>Anterior</Button><Button size="sm" variant="outline" disabled={page.rows.length!==50||offset>=100000} onClick={()=>{setPage(empty());setSelected(null);setOffset(n=>n+50);}}>Siguiente</Button></div>
   {active?.run_id&&['succeeded','partial'].includes(active.status)&&<ReviewRun key={active.job_id} org={organizationId} op={opportunityId} job={active} ficha={ficha}/>}
  </>}
 </section>;
}
