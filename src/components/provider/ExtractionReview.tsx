import {useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {saveReview,loadReviewHistory,type ReviewEvent} from './romaxExtractionApi';
import {decisionLabels,decisionStyles,type Candidate,type ExtractionJob,type Proposal} from './romaxExtraction';

type Action='accepted'|'corrected'|'rejected';
const labels={description:'Descripción',quantity:'Cantidad normalizada',quantity_raw:'Cantidad original',unit_raw:'Unidad',code_raw:'Código',specification:'Especificación'} as const;
export default function ExtractionReview({org,op,job,candidate,onSaved}:{org:string;op:string;job:ExtractionJob;candidate:Candidate;onSaved:()=>void}){
 const [action,setAction]=useState<Action|null>(null),[draft,setDraft]=useState<Proposal>(candidate.correction??candidate.proposal),[reason,setReason]=useState(''),[ack,setAck]=useState(false);
 const sending=useRef(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[request,setRequest]=useState<string|null>(null);
 const [events,setEvents]=useState<ReviewEvent[]>([]),[historyOpen,setHistoryOpen]=useState(false),[historyBusy,setHistoryBusy]=useState(false),[more,setMore]=useState(false);
 const reset=(a:Action)=>{setAction(a);setDraft(candidate.correction??candidate.proposal);setReason('');setAck(false);setRequest(null);setError('');};
 const changed=()=>{setRequest(null);setError('');};
 const submit=async(selectedAction:Action|null=action)=>{
  if(sending.current||!selectedAction||!job.run_id)return;
  if(selectedAction==='corrected'&&(!draft.description?.trim()||(draft.quantity!=null&&draft.quantity!==''&&!/^[0-9]{1,12}(\.[0-9]{1,8})?$/.test(draft.quantity)))){setError('Revisa la descripción y la cantidad: usa un número no negativo con punto decimal.');return;}
  if(job.status==='partial'&&!ack){setError('Confirma que revisaste la cobertura parcial.');return;}
  const id=request??crypto.randomUUID();sending.current=true;setRequest(id);setBusy(true);setError('');
  try{await saveReview({p_org:org,p_op:op,p_doc:job.attachment_id,p_generation:job.generation,p_run:job.run_id,p_candidate:candidate.ordinal,p_expected:candidate.revision,p_request:id,p_decision:selectedAction,p_correction:selectedAction==='corrected'?draft:null,p_reason:reason.trim()||null,p_partial_ack:ack});setAction(null);setReason('');setAck(false);setRequest(null);onSaved();}
  catch(e){setError(e instanceof Error&&e.message==='conflict'?'La propuesta cambió en otra sesión. Actualiza los resultados antes de volver a revisar.':e instanceof Error&&e.message==='invalid'?'Revisa los valores y la justificación antes de volver a guardar.':'No se pudo guardar. Puedes reintentar la misma operación.');}finally{sending.current=false;setBusy(false);}
 };
 const history=async(before:number,append:boolean)=>{if(!job.run_id||historyBusy)return;setHistoryOpen(true);setHistoryBusy(true);try{const rows=await loadReviewHistory(org,op,job.run_id,candidate.ordinal,before);setEvents(old=>append?[...old,...rows]:rows);setMore(rows.length===50);}catch{setError('No se pudo cargar el historial.');}finally{setHistoryBusy(false);}};
 return <div className="space-y-2">
  {!action&&<details><summary className="cursor-pointer">Agregar observación opcional</summary><label className="block">Observación<textarea className="block w-full rounded border bg-background p-2" disabled={busy} maxLength={2000} value={reason} onChange={e=>{changed();setReason(e.target.value);}} /></label></details>}
  <div className="flex flex-wrap gap-2">{(['accepted','corrected','rejected'] as const).map(a=><Button key={a} size="sm" variant="outline" disabled={busy} onClick={()=>{if(a!=='corrected'&&job.status!=='partial'&&!action){setAction(a);void submit(a);}else reset(a);}}>{a==='accepted'?'Aceptar':a==='corrected'?'Corregir':'Rechazar'}</Button>)}<Button size="sm" variant="outline" onClick={()=>void history(2147483647,false)} disabled={historyBusy}>Historial</Button></div>
  {historyOpen&&<div className="space-y-2 rounded bg-muted p-2"><p className="font-medium">Historial de decisiones</p>{events.length===0&&!historyBusy&&<p>Sin decisiones registradas.</p>}{events.map(e=><div key={e.revision} className={`break-words rounded border p-2 ${decisionStyles[e.decision as Action]}`}><p>Versión {e.revision} · {decisionLabels[e.decision as Action]} · {e.created_at} · Actor {e.actor_id}</p>{e.justification&&<p>Justificación: {e.justification}</p>}{e.correction&&<pre className="whitespace-pre-wrap break-words">{JSON.stringify(e.correction,null,2)}</pre>}</div>)}{more&&<Button size="sm" variant="outline" disabled={historyBusy} onClick={()=>void history(events[events.length-1].revision,true)}>Más decisiones</Button>}</div>}
  {action&&<div className="space-y-2 rounded border p-3"><p className="font-medium">{action==='accepted'?'Confirmar valor original':action==='corrected'?'Corregir propuesta':'Rechazar propuesta'}</p><p className="whitespace-pre-wrap break-words">Original: {JSON.stringify(candidate.proposal)}</p>{candidate.revision>0&&<p>Esta decisión crea una nueva versión auditada de la revisión {candidate.revision}.</p>}
   {action==='corrected'&&(['description','quantity','quantity_raw','unit_raw','code_raw','specification'] as const).map(field=><label key={field} className="block">{labels[field]}<textarea className="block w-full rounded border bg-background p-2" disabled={busy} maxLength={field==='description'||field==='specification'?2000:100} value={draft[field]??''} onChange={e=>{changed();setDraft(d=>({...d,[field]:e.target.value||null} as Proposal));}} /></label>)}
   {action!=='accepted'&&<details><summary className="cursor-pointer">Agregar observación opcional</summary><label className="block">Observación<textarea className="block w-full rounded border bg-background p-2" disabled={busy} maxLength={2000} value={reason} onChange={e=>{changed();setReason(e.target.value);}} /></label></details>}
   {job.status==='partial'&&<label className="flex gap-2"><input type="checkbox" disabled={busy} checked={ack} onChange={e=>{changed();setAck(e.target.checked);}} />Reconozco que la extracción es parcial y requiere revisión adicional.</label>}
   <div className="flex gap-2"><Button size="sm" disabled={busy} onClick={()=>void submit()}>{busy?'Guardando…':'Confirmar decisión'}</Button><Button size="sm" variant="outline" disabled={busy} onClick={()=>setAction(null)}>Cancelar</Button></div>
  </div>}
  {error&&<p role="alert">{error}</p>}
 </div>;
}
