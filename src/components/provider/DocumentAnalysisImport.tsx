import {useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Card,CardContent,CardDescription,CardHeader,CardTitle} from '@/components/ui/card';
import {supabase} from '@/integrations/supabase/client';
import {loadJobs,loadCandidates} from './romaxExtractionApi';
import {latestJobs,type ExtractionJob} from './romaxExtraction';
import {addReviewed,type Draft,type Reviewed,type Skipped} from './romaxDocumentAnalysis';

async function loadReviewed(org:string,op:string,signal:AbortSignal):Promise<Reviewed[]>{
 const jobs:ExtractionJob[]=[];
 for(let page=0;page<10;page++){const rows=await loadJobs(org,op,page*50,signal);jobs.push(...rows);if(rows.length<50)break;}
 // Existing typed-adapter gap for ROMAX tables not present in generated types.
 // eslint-disable-next-line @typescript-eslint/no-explicit-any
 const files=await (supabase as any).from('romax_opportunity_attachments').select('id,filename').eq('organization_id',org).eq('opportunity_id',op);
 if(files.error)throw new Error('unavailable');
 const names=new Map<string,string>((files.data??[]).map((f:{id:string;filename:string})=>[f.id,f.filename]));
 const result:Reviewed[]=[];
 // Only the newest execution of each document that is still attached.
 for(const job of latestJobs(jobs).values()){
  const filename=names.get(job.attachment_id);
  if(!filename||!job.run_id||!['succeeded','partial'].includes(job.status))continue;
  for(let after=0,page=0;page<10;page++){
   const rows=await loadCandidates(org,op,job.run_id,after,signal);
   // Rejected ones travel too: they never enter the draft, but one added earlier has to be reported.
   result.push(...rows.filter(c=>c.decision!=='pending').map(candidate=>({candidate,filename,attachment_id:job.attachment_id,run_id:job.run_id})));
   if(rows.length<50)break;after=rows[rows.length-1].ordinal;
  }
 }
 return result;
}

export default function DocumentAnalysisImport({org,op,draft,disabled,itemOrigin,onApply}:{org:string;op:string;draft:Draft;disabled:boolean;itemOrigin:boolean;onApply:(draft:Draft)=>void}){
 // What the person types while the proposals are loading must not be overwritten.
 const current=useRef(draft);current.current=draft;
 const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[skipped,setSkipped]=useState<Skipped[]>([]);
 const add=async()=>{
  setBusy(true);setMessage('');setSkipped([]);
  try{
   const reviewed=await loadReviewed(org,op,new AbortController().signal);
   const result=addReviewed(current.current,reviewed);
   // Until its migration is applied the database refuses a document origin, so none is attached.
   if(!itemOrigin)result.draft.items=result.draft.items.map(item=>current.current.items.some(old=>old.source_reference===item.source_reference)?item:{...item,source_reference:null});
   if(result.added||result.noted)onApply(result.draft);
   setSkipped(result.skipped);
   const usable=reviewed.some(r=>r.candidate.decision!=='rejected');
   setMessage(!usable?'No hay propuestas aceptadas o corregidas.'
    :result.added||result.noted?[result.added&&result.added+' dato(s) agregados al borrador.',result.noted&&result.noted+' contradicción(es) anotadas en «Información faltante».','Nada se guarda hasta pulsar «Guardar análisis», que crea una versión nueva.'].filter(Boolean).join(' ')
    :'No había datos nuevos que agregar.');
  }catch{setMessage('No se pudieron consultar las propuestas.');}
  finally{setBusy(false);}
 };
 return <Card><CardHeader><CardTitle className="text-base">Propuestas revisadas de documentos</CardTitle><CardDescription>Agrega al borrador solo lo aceptado o corregido. No reemplaza lo que ya está escrito ni asigna precios.</CardDescription></CardHeader>
  <CardContent className="space-y-2 text-sm"><Button type="button" variant="outline" disabled={busy||disabled} onClick={()=>void add()}>{busy?'Consultando…':'Agregar al borrador'}</Button>
   {message&&<p role="status">{message}</p>}
   {skipped.map((s,i)=><p key={i} className="text-amber-700 dark:text-amber-400">{s.description}: {s.reason}</p>)}
  </CardContent></Card>;
}
