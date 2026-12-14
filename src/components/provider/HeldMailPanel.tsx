import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { dateLabel, type Opportunity } from './romaxRequestList';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
type Held = { queue_id:string; thread_id:string; message_id:string; created_at:string };
type Metadata = { available:boolean; subject:string|null; sender:string|null; date:string|null; candidate_opportunity_ids:string[] };
const choices = { handled_link:'Atendido con oportunidad', handled_no_opportunity:'Atendido sin oportunidad', noncommercial:'No comercial', release:'Pendiente de clasificar' };
type Outcome = keyof typeof choices;
function HeldCard({row,organizationId,opportunities,busy,onResolve}:{row:Held;organizationId:string;opportunities:Opportunity[];busy:boolean;onResolve:(id:string,outcome:Outcome,reason:string,opportunity:string|null)=>Promise<void>}){
 const [meta,setMeta]=useState<Metadata|null>(null),[error,setError]=useState(''),[reading,setReading]=useState(false);
 const [outcome,setOutcome]=useState<Outcome|''>(''),[reason,setReason]=useState(''),[opportunity,setOpportunity]=useState('');
 const read=async()=>{
  setReading(true);setError('');setMeta(null);
  try {
   const {data,error:err}=await supabase.functions.invoke('romax-gmail-connection',{body:{action:'held_mail_metadata',organization_id:organizationId,queue_id:row.queue_id}});
   if(err||typeof data?.available!=='boolean'||!Array.isArray(data.candidate_opportunity_ids))throw new Error('unavailable');
   setMeta(data as Metadata);
  }catch{setError('No se pudo consultar Gmail. Reintenta antes de decidir.');}finally{setReading(false);}
 };
 const candidates=meta?.candidate_opportunity_ids??[];
 const linkable=opportunities.filter(o=>o.status!=='discarded').sort((a,b)=>Number(candidates.includes(b.id))-Number(candidates.includes(a.id)));
 return <Card><CardContent className="space-y-3 p-4 text-sm">
  <p className="font-medium">{meta?.subject||'Correo retenido'}</p>
  <p className="text-muted-foreground">Registrado: {dateLabel(row.created_at)}</p>
  <Button variant="outline" size="sm" disabled={reading||busy} onClick={()=>void read()}>{reading?'Consultando…':'Consultar datos en Gmail'}</Button>
  {error&&<p role="alert">{error}</p>}
  {meta&&<><p>{meta.available?(meta.sender||'Remitente no informado')+' · '+(meta.date||'Fecha no informada'):'Mensaje ya no disponible en Gmail.'}</p>
  <form className="space-y-2" onSubmit={e=>{e.preventDefault();if(outcome&&reason.trim().length>=3&&(outcome!=='handled_link'||opportunity))void onResolve(row.queue_id,outcome,reason.trim(),outcome==='handled_link'?opportunity:null);}}>
   <label className="grid gap-1">Decisión<select className="rounded border bg-background p-2" value={outcome} onChange={e=>{setOutcome(e.target.value as Outcome|'');setOpportunity('');}} disabled={busy}><option value="">Elegir…</option>{Object.entries(choices).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
   {outcome==='handled_link'&&<label className="grid gap-1">Oportunidad<select className="rounded border bg-background p-2" value={opportunity} onChange={e=>setOpportunity(e.target.value)} disabled={busy}><option value="">Elegir…</option>{linkable.map(o=><option key={o.id} value={o.id}>{candidates.includes(o.id)?'Coincidencia de hilo · ':''}{o.subject||'Sin asunto'}</option>)}</select></label>}
   {outcome&&<><label className="grid gap-1">Motivo<Textarea value={reason} onChange={e=>setReason(e.target.value)} maxLength={500} disabled={busy}/></label><Button type="submit" disabled={busy||reason.trim().length<3||(outcome==='handled_link'&&!opportunity)}>Confirmar decisión</Button></>}
  </form></>}
 </CardContent></Card>;
}
export default function HeldMailPanel({organizationId,opportunities}:{organizationId:string;opportunities:Opportunity[]}){
 const [rows,setRows]=useState<Held[]|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 const request=useRef(0),saving=useRef(false);
 const load=useCallback(async(after:string|null=null)=>{
  const seq=++request.current;setError('');
  try{const {data,error:err}=await db.rpc('romax_held_mail_list',{p_org:organizationId,p_limit:100,p_after:after});
   if(err||!Array.isArray(data))throw new Error('unavailable');
   if(seq===request.current)setRows(old=>after?[...(old??[]),...data]:data);
  }catch{if(seq===request.current){setRows(null);setError('No se pudo consultar la cola retenida.');}}
 },[organizationId]);
 useEffect(()=>{void load();return()=>{request.current+=1;};},[load]);
 const resolve=async(id:string,outcome:Outcome,reason:string,opportunity:string|null)=>{
  if(saving.current)return;saving.current=true;setBusy(true);setError('');setNotice('');
  try{const {data,error:err}=await db.rpc('romax_held_mail_resolve',{p_org:organizationId,p_queue:id,p_outcome:outcome,p_reason:reason,p_opportunity:opportunity});
   if(err||!['resolved','unchanged','already_resolved'].includes(data?.outcome))throw new Error('unavailable');
   setNotice(data.outcome==='resolved'?'Decisión registrada.':'El correo ya fue resuelto; no se modificó la decisión.');await load();
  }catch{setError('No se pudo registrar la decisión. Revisa la configuración y vuelve a intentarlo.');}finally{saving.current=false;setBusy(false);}
 };
 return <section className="space-y-3">
  <p className="text-sm text-muted-foreground">Revisa individualmente los correos retenidos. No se modifica Gmail ni se crean oportunidades automáticamente.</p>
  <Button variant="outline" size="sm" disabled={busy} onClick={()=>void load()}>Actualizar</Button>
  {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
  {rows===null&&!error&&<p role="status">Cargando…</p>}
  {rows?.length===0&&<p>No hay correos retenidos.</p>}
  {rows?.map(row=><HeldCard key={row.queue_id} row={row} organizationId={organizationId} opportunities={opportunities} busy={busy} onResolve={resolve}/>)}
  {!!rows?.length&&rows.length%100===0&&<Button variant="outline" disabled={busy} onClick={()=>void load(rows[rows.length-1].queue_id)}>Cargar más</Button>}
 </section>;
}
