import {useState} from 'react';
import {Button} from '@/components/ui/button';
import {Card,CardContent,CardDescription,CardHeader,CardTitle} from '@/components/ui/card';
import {supabase} from '@/integrations/supabase/client';
import {loadJobs,loadAllEvidence} from './romaxExtractionApi';
import {latestJobs,limitationNote,locationLabel,type ExtractionJob} from './romaxExtraction';
import {proposeFromEvidence,groupLabels,priceLabels} from './romaxDocumentProposals';
import {addDetected,addable,startingChoice,validQuantity,type Choice,type Detected} from './romaxDataImport';
import type {Draft,Skipped} from './romaxDocumentAnalysis';

async function loadDetected(org:string,op:string,signal:AbortSignal){
 const jobs:ExtractionJob[]=[];
 for(let page=0;page<10;page++){const rows=await loadJobs(org,op,page*50,signal);jobs.push(...rows);if(rows.length<50)break;}
 // Existing typed-adapter gap for ROMAX tables not present in generated types.
 // eslint-disable-next-line @typescript-eslint/no-explicit-any
 const files=await (supabase as any).from('romax_opportunity_attachments').select('id,filename,mime_type').eq('organization_id',org).eq('opportunity_id',op);
 if(files.error)throw new Error('unavailable');
 const docs=new Map<string,{filename:string;mime_type:string|null}>((files.data??[]).map((f:{id:string;filename:string;mime_type:string|null})=>[f.id,f]));
 const rows:Detected[]=[],notes:string[]=[];
 for(const job of latestJobs(jobs).values()){
  const doc=docs.get(job.attachment_id);if(!doc)continue;
  const note=limitationNote(job,doc.mime_type);if(note)notes.push(doc.filename+': '+note);
  if(!job.run_id||!['succeeded','partial'].includes(job.status))continue;
  const evidence=await loadAllEvidence(org,op,job.run_id,signal);
  const excerpts=new Map(evidence.map(e=>[e.ordinal,e.excerpt]));
  for(const proposal of proposeFromEvidence(evidence))rows.push({key:job.run_id+':'+proposal.key,filename:doc.filename,proposal,excerpt:excerpts.get(proposal.ordinal)??'',partial:job.status==='partial'});
 }
 return {rows,notes};
}

export default function DocumentDataImport({org,op,draft,disabled,onApply}:{org:string;op:string;draft:Draft;disabled:boolean;onApply:(draft:Draft)=>void}){
 const [data,setData]=useState<{rows:Detected[];notes:string[]}|null>(null),[choices,setChoices]=useState<Record<string,Choice>>({});
 const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[skipped,setSkipped]=useState<Skipped[]>([]);
 const load=async()=>{
  setBusy(true);setMessage('');setSkipped([]);setData(null);setChoices({});
  try{const found=await loadDetected(org,op,new AbortController().signal);setData(found);setChoices(Object.fromEntries(found.rows.map(r=>[r.key,startingChoice(r.proposal)])));}
  catch{setMessage('No se pudieron consultar los datos detectados.');}
  finally{setBusy(false);}
 };
 const change=(key:string,patch:Partial<Choice>)=>setChoices(old=>({...old,[key]:{...old[key],...patch}}));
 const chosen=data?.rows.filter(r=>choices[r.key]?.selected)??[];
 const invalid=chosen.some(r=>!choices[r.key].text.trim()||!validQuantity(choices[r.key].quantity));
 const apply=()=>{
  if(!data||!chosen.length||invalid||disabled)return;
  const result=addDetected(draft,data.rows,choices);
  if(result.added)onApply(result.draft);
  setSkipped(result.skipped);
  setChoices(old=>Object.fromEntries(Object.entries(old).map(([k,c])=>[k,{...c,selected:false}])));
  setMessage(result.added?result.added+' dato(s) agregados al borrador. Nada se guarda hasta pulsar «Guardar análisis».':'No había datos nuevos que agregar.');
 };
 return <Card><CardHeader><CardTitle className="text-base">Plazos, alcance y recursos detectados</CardTitle><CardDescription>Marca y corrige lo que quieras llevar al borrador. No se copian precios y nada se guarda solo.</CardDescription></CardHeader>
  <CardContent className="space-y-2 text-sm">
   <Button type="button" variant="outline" disabled={busy} onClick={()=>void load()}>{busy?'Consultando…':'Ver datos detectados'}</Button>
   {data?.notes.map(n=><p key={n} role="note" className="text-amber-700 dark:text-amber-400">{n}</p>)}
   {data&&!data.rows.length&&<p>No se reconocieron datos. No significa que el documento no los tenga.</p>}
   {data?.rows.map(r=>{const c=choices[r.key],p=r.proposal;return <article key={r.key} className="space-y-1 rounded border p-2">
    <p className="text-xs font-medium">{groupLabels[p.group]} · {r.filename}{r.partial?' · lectura parcial':''}{p.priceState?' · '+priceLabels[p.priceState]:''}</p>
    {addable(p)?<div className="flex flex-wrap items-start gap-2">
      <input type="checkbox" aria-label={'Incluir: '+p.text} checked={c.selected} onChange={e=>change(r.key,{selected:e.target.checked})}/>
      <textarea aria-label={'Texto: '+p.text} className="min-w-0 flex-1 rounded border bg-background p-2" maxLength={2000} value={c.text} onChange={e=>change(r.key,{text:e.target.value})}/>
      {p.group!=='scope'&&p.group!=='execution_time'&&<><input aria-label={'Cantidad: '+p.text} placeholder="Cantidad" className="w-24 rounded border bg-background p-2" value={c.quantity} onChange={e=>change(r.key,{quantity:e.target.value})}/><input aria-label={'Unidad: '+p.text} placeholder="Unidad" maxLength={100} className="w-24 rounded border bg-background p-2" value={c.unit} onChange={e=>change(r.key,{unit:e.target.value})}/></>}
     </div>:<><p>{p.text}</p><p className="text-xs text-muted-foreground">{p.date?'Fecha leída: '+p.date+(p.time?' '+p.time:'')+'. ':''}Regístralo en la ficha de la solicitud; no entra al análisis.</p></>}
    {p.notes.map(n=><p key={n} className="text-xs text-amber-700 dark:text-amber-400">{n}</p>)}
    <details><summary className="cursor-pointer">Origen · {locationLabel(p.location)}</summary><pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-muted p-2 text-xs">{r.excerpt}</pre></details>
   </article>;})}
   {!!data?.rows.length&&<><Button type="button" disabled={disabled||!chosen.length||invalid} onClick={apply}>Agregar seleccionados al borrador ({chosen.length})</Button>{invalid&&<p role="alert">Revisa el texto y la cantidad: usa un número con punto decimal.</p>}</>}
   {message&&<p role="status">{message}</p>}
   {skipped.map((s,i)=><p key={i} className="text-amber-700 dark:text-amber-400">{s.description}: {s.reason}</p>)}
  </CardContent></Card>;
}
