// A person decides whether a FINISHED quotation of this opportunity may be offered as a reference for future analyses.
// Nothing is decided by the system: a draft, a simulation or an unapproved version cannot be offered, and every
// decision is kept with who, when and why. Withdrawing a reference never changes the quotation itself.
import {useCallback,useEffect,useState} from 'react';
import {supabase} from '@/integrations/supabase/client';
import {Badge} from '@/components/ui/badge';
import {Button} from '@/components/ui/button';
import {Card,CardContent,CardDescription,CardHeader,CardTitle} from '@/components/ui/card';
import {Textarea} from '@/components/ui/textarea';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db=supabase as any;
type Version={id:string;version_number:number;quote_status:string;is_simulation:boolean};
type Current={quote_version_id:string;revision:number;decision:'include'|'exclude';reason:string;actor_name:string;created_at:string};
const statusNames:Record<string,string>={draft:'Borrador',in_review:'En revisión',approved:'Aprobada',rejected:'Rechazada'};

export default function QuoteReferenceDecision({org,opportunityId}:{org:string;opportunityId:string}){
 const [versions,setVersions]=useState<Version[]>([]),[current,setCurrent]=useState<Map<string,Current>>(new Map()),[error,setError]=useState('');
 const [reasonFor,setReasonFor]=useState<string|null>(null),[reason,setReason]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const load=useCallback(async()=>{
  const v=await db.from('romax_opportunity_quote_versions').select('id,version_number,quote_status,is_simulation').eq('organization_id',org).eq('opportunity_id',opportunityId).order('version_number',{ascending:false});
  if(v.error){setError('No se pudieron consultar las versiones.');return;}
  setVersions(v.data??[]);
  const d=await db.from('romax_quote_reference_current').select('quote_version_id,revision,decision,reason,actor_name,created_at').eq('organization_id',org);
  setCurrent(new Map(((d.error?[]:d.data??[]) as Current[]).map(x=>[x.quote_version_id,x])));
 },[org,opportunityId]);
 useEffect(()=>{void load();},[load]);
 const decide=async(v:Version,decision:'include'|'exclude')=>{
  setBusy(true);setMessage('');
  try{
   const r=await db.rpc('romax_quote_reference_decide',{p_org:org,p_version:v.id,p_expected:current.get(v.id)?.revision??0,p_request:crypto.randomUUID(),p_decision:decision,p_reason:reason.trim()});
   if(r.error)throw new Error(r.error.message);
   const outcome=r.data?.outcome;
   setMessage(outcome==='not_finished'?'Solo una versión aprobada y no simulada puede ofrecerse como referencia.':decision==='include'?'La versión queda disponible como referencia. La cotización no cambió.':'La versión ya no se ofrece como referencia.');
   setReasonFor(null);setReason('');await load();
  }catch{setMessage('No se pudo registrar la decisión. Revise la versión y vuelva a intentar.');}
  finally{setBusy(false);}
 };
 if(!versions.length&&!error)return null;
 return <Card><CardHeader><CardTitle className="text-base">Usar como referencia futura</CardTitle>
  <CardDescription>Una persona decide si una cotización terminada se ofrece como referencia. No es aprendizaje automático: solo aparece en la búsqueda de trabajos anteriores, sus precios son antecedentes y puede retirarse cuando quiera.</CardDescription></CardHeader>
  <CardContent className="space-y-2 text-sm">{error&&<p role="alert">{error}</p>}
   {versions.map(v=>{const c=current.get(v.id);const finished=v.quote_status==='approved'&&!v.is_simulation;
    return <div key={v.id} className="rounded-md border p-3 space-y-1">
     <div className="flex flex-wrap items-center gap-2"><strong>Versión {v.version_number}</strong><Badge variant="outline">{statusNames[v.quote_status]??v.quote_status}</Badge>{v.is_simulation&&<Badge variant="outline">Simulación</Badge>}
      {c?.decision==='include'&&<Badge>Se ofrece como referencia</Badge>}</div>
     {c&&<p className="text-muted-foreground">{c.decision==='include'?'Incorporada':'Retirada'} por {c.actor_name} el {c.created_at.slice(0,10)}: {c.reason}</p>}
     {!finished&&c?.decision!=='include'&&<p className="text-muted-foreground">Todavía no es una cotización terminada: debe estar aprobada y no ser simulación.</p>}
     {reasonFor===v.id?<div className="space-y-1"><Textarea aria-label="Motivo" rows={2} value={reason} onChange={e=>setReason(e.target.value)} placeholder="Motivo (mínimo 10 caracteres)"/>
       <Button type="button" size="sm" disabled={busy||reason.trim().length<10} onClick={()=>void decide(v,c?.decision==='include'?'exclude':'include')}>{c?.decision==='include'?'Confirmar retiro':'Confirmar: ofrecer como referencia'}</Button>{' '}
       <Button type="button" size="sm" variant="ghost" onClick={()=>setReasonFor(null)}>Cancelar</Button></div>
      :(finished||c?.decision==='include')&&<Button type="button" size="sm" variant="outline" onClick={()=>{setReasonFor(v.id);setReason('');}}>{c?.decision==='include'?'Retirar como referencia':'Ofrecer como referencia'}</Button>}
    </div>;})}
   {message&&<p role="status">{message}</p>}</CardContent></Card>;
}
