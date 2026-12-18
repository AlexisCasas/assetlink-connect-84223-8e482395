import {useEffect,useState} from 'react';
import {Badge} from '@/components/ui/badge';
import {loadEvidence} from './romaxExtractionApi';
import {locationLabel,type Evidence} from './romaxExtraction';
import {proposeFromEvidence,findContradictions,groupLabels,priceLabels,type FichaDeadline,type ProposalGroup} from './romaxDocumentProposals';

export default function DocumentDataReview({org,op,run,partial,ficha}:{org:string;op:string;run:string;partial:boolean;ficha?:FichaDeadline|null}){
 const [state,setState]=useState<{rows:Evidence[];loading:boolean;failed:boolean}>({rows:[],loading:true,failed:false});
 useEffect(()=>{
  const ctrl=new AbortController();
  setState({rows:[],loading:true,failed:false});
  void(async()=>{
   const all:Evidence[]=[];
   // At most 1000 blocks per run, served 50 at a time.
   for(let after=0,page=0;page<20;page++){
    const rows=await loadEvidence(org,op,run,after,ctrl.signal);
    all.push(...rows);if(rows.length<50)break;after=rows[rows.length-1].ordinal;
   }
   if(!ctrl.signal.aborted)setState({rows:all,loading:false,failed:false});
  })().catch(()=>{if(!ctrl.signal.aborted)setState({rows:[],loading:false,failed:true});});
  return()=>ctrl.abort();
 },[org,op,run]);
 if(state.loading)return <p role="status" className="text-sm">Leyendo la evidencia…</p>;
 if(state.failed)return <p role="alert" className="text-sm">No se pudo consultar la evidencia.</p>;
 const proposals=proposeFromEvidence(state.rows),conflicts=findContradictions(proposals,ficha);
 const byOrdinal=new Map(state.rows.map(e=>[e.ordinal,e.excerpt]));
 return <div className="space-y-3 text-sm">
  <p className="rounded bg-muted p-2">Datos leídos del documento, pendientes de revisión. No se guardan ni modifican la ficha, el análisis ni la cotización. Para fijar un plazo, usa la ficha de la solicitud.</p>
  {partial&&<p role="note">La lectura fue parcial: pueden faltar datos.</p>}
  {!!conflicts.length&&<div role="alert" className="rounded border border-amber-400 p-2"><p className="font-medium">Fechas que no coinciden: decide una persona</p>{conflicts.map(c=><p key={c}>{c}</p>)}</div>}
  {!proposals.length&&<p>No se reconocieron datos. No significa que el documento no los tenga.</p>}
  {(Object.keys(groupLabels) as ProposalGroup[]).map(group=>{const list=proposals.filter(p=>p.group===group);return !list.length?null:<div key={group} className="space-y-2">
   <h5 className="font-medium">{groupLabels[group]} ({list.length})</h5>
   {list.map(p=><article key={p.key} className="space-y-1 rounded border p-2">
    <div className="flex flex-wrap gap-2"><Badge variant="outline">Pendiente de revisión</Badge>{p.priceState&&<Badge variant="outline">{priceLabels[p.priceState]}</Badge>}</div>
    <p className="whitespace-pre-wrap break-words">{p.text}</p>
    <p>{[p.date&&'Fecha: '+p.date,p.time&&'Hora: '+p.time,p.quantity&&'Cantidad: '+p.quantity+(p.unit?' '+p.unit:''),p.hours&&'Horas-hombre: '+p.hours,p.days&&'Días: '+p.days].filter(Boolean).join(' · ')}</p>
    {p.notes.map(n=><p key={n} className="text-xs text-amber-700 dark:text-amber-400">{n}</p>)}
    <details><summary className="cursor-pointer">Evidencia · {locationLabel(p.location)}</summary><pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-muted p-2 text-xs">{byOrdinal.get(p.ordinal)}</pre></details>
   </article>)}
  </div>;})}
 </div>;
}
