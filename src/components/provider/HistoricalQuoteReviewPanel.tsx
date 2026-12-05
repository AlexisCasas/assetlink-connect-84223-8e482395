import {useEffect,useMemo,useState} from 'react';
import {supabase} from '@/integrations/supabase/client';
import {useAuth} from '@/contexts/AuthContext';
import {Button} from '@/components/ui/button';
import {Card,CardHeader,CardTitle,CardContent,CardDescription} from '@/components/ui/card';
import {Badge} from '@/components/ui/badge';
import {Input} from '@/components/ui/input';
import {Textarea} from '@/components/ui/textarea';
import {Select,SelectContent,SelectItem,SelectTrigger,SelectValue} from '@/components/ui/select';
import type {CommercialQuoteLineItem} from '@/lib/commercialQuoteHistory';

// Migration HIST-01 extends the database types not yet regenerated.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db=supabase as any;
type Role='priced_parent'|'included_detail'|'individually_priced'|'alternative'|'descriptive'|'needs_review';
type LineReview={id:string;line_id:string;line_role:Role;review_state:string;quantity_override:number|null;unit_override:string|null;unit_price_override:number|null;line_total_override:number|null;reason:string;reviewed_at:string};
type Draft={role:Role;state:'confirmed'|'needs_review';quantity:string;unit:string;unitPrice:string;total:string;reason:string};
const roleNames:Record<Role,string>={
 priced_parent:'Precio global',included_detail:'Incluida en precio global',
 individually_priced:'Precio individual',alternative:'Alternativa no acumulable',
 descriptive:'Solo descripción del alcance',needs_review:'Tipo por determinar',
};
export function suggestHistoricalRole(line:CommercialQuoteLineItem,withinPricedGroup:boolean):Role {
 if(/^PDF 1\. PROPUESTA ECON.MICA; Grupo \d+(?:[, :]|$)/i.test(line.source_note??''))return 'priced_parent';
 if(withinPricedGroup){
  if(/opci[oó]n|se opta por/i.test(line.source_note??'')||/si se opta por/i.test(line.description))return 'alternative';
  if(/sin precio visible|subpartida incluida|sin precio/i.test(line.source_note??'')&&line.line_total===null)return 'included_detail';
  // Do not silently absorb a priced independent row or an ambiguous source into a global group.
  return 'needs_review';
 }
 if(line.line_total!==null&&line.quantity!==null&&line.unit_price!==null)return 'individually_priced';
 return 'needs_review';
}
function suggestions(lines:CommercialQuoteLineItem[]):Map<string,Role>{
 const result=new Map<string,Role>();
 const grouped=new Map<string,boolean>();
 for(const line of [...lines].sort((a,b)=>a.section_kind.localeCompare(b.section_kind)||a.line_order-b.line_order)){
  const group=grouped.get(line.section_kind)??false;
  const role=suggestHistoricalRole(line,group);
  result.set(line.id,role);
  if(role==='priced_parent') grouped.set(line.section_kind,true);
 }
 return result;
}
function draftOf(role:Role,review?:LineReview):Draft{
 return {role:review?.line_role??role,state:review?.review_state==='confirmed'?'confirmed':'needs_review',
  quantity:review?.quantity_override===null||review?.quantity_override===undefined?'':String(review.quantity_override),
  unit:review?.unit_override??'',unitPrice:review?.unit_price_override===null||review?.unit_price_override===undefined?'':String(review.unit_price_override),
  total:review?.line_total_override===null||review?.line_total_override===undefined?'':String(review.line_total_override),
  reason:''};
}
const currency=(value:number|null)=>value===null?'—':'S/ '+Number(value).toLocaleString('es-PE',{minimumFractionDigits:2,maximumFractionDigits:2});
export function HistoricalQuoteReviewPanel({organizationId,historyId,lines}:{
 organizationId:string;historyId:string;lines:CommercialQuoteLineItem[]
}){
 const {currentMembership}=useAuth();
 const allowed=Boolean(currentMembership?.isActive&&currentMembership.organizationId===organizationId&&
  ['owner','admin','manager','quote_manager'].includes(currentMembership.role));
 const [reviews,setReviews]=useState<LineReview[]>([]);
 const [loading,setLoading]=useState(true);
 const [error,setError]=useState('');
 const [selected,setSelected]=useState<string|null>(null);
 const [draft,setDraft]=useState<Draft|null>(null);
 const [saving,setSaving]=useState(false);
 const [showAll,setShowAll]=useState(false);
 const suggested=useMemo(()=>suggestions(lines),[lines]);
 const latest=useMemo(()=>{
  const map=new Map<string,LineReview>();
  for(const x of [...reviews].sort((a,b)=>b.reviewed_at.localeCompare(a.reviewed_at)||b.id.localeCompare(a.id))){
   if(!map.has(x.line_id))map.set(x.line_id,x);
  }
  return map;
 },[reviews]);
 const counted=useMemo(()=>lines.map(line=>{
  const existing=latest.get(line.id);
  const role=existing?.line_role??suggested.get(line.id)??'needs_review';
  // Suggested classifications are NEVER equivalent to a human documentary verification.
  const needsReview=existing?.review_state!=='confirmed';
  const reviewLabel=existing?.review_state==='confirmed'?'Confirmada por el usuario'
    :existing?.review_state==='needs_review'||role==='needs_review'?'Requiere aclaración'
    :'Pendiente de validar';
  return {line,role,needsReview,reviewed:Boolean(existing),reviewLabel};
 }),[lines,latest,suggested]);
 const pending=counted.filter(x=>x.needsReview);
 const rows=showAll?counted:pending;
 useEffect(()=>{
  let active=true;
  setSelected(null);setDraft(null);setLoading(true);setError('');
  void db.from('commercial_quote_line_reviews').select('id,line_id,line_role,review_state,quantity_override,unit_override,unit_price_override,line_total_override,reason,reviewed_at')
    .eq('organization_id',organizationId).eq('history_id',historyId).order('reviewed_at',{ascending:false})
    .then(({data,error}: {data:LineReview[]|null;error:{message:string}|null})=>{
     if(!active)return;if(error)setError(error.message);else setReviews(data??[]);
    }).finally(()=>{if(active)setLoading(false);});
  return ()=>{active=false;};
 },[organizationId,historyId]);
 function selectLine(id:string,role:Role){
  if(selected===id){setSelected(null);setDraft(null);return;}
  setSelected(id);setDraft(draftOf(role,latest.get(id)));setError('');
 }
 async function save(){
  if(!selected||!draft||!allowed)return;
  if(draft.reason.trim().length<10){setError('Explica la validación o corrección con al menos 10 caracteres.');return;}
  const hasValue=(v:string)=>v.trim()!=='';
  const parse=(v:string)=>hasValue(v)?Number(v):null;
  for(const val of [draft.quantity,draft.unitPrice,draft.total]){
   if(hasValue(val)&&(!/^\d+(\.\d{1,4})?$/.test(val)||!Number.isFinite(Number(val)))){setError('Revisa los números: deben ser positivos y sin separadores de miles.');return;}
  }
  if(draft.total&& !/^\d+(\.\d{1,2})?$/.test(draft.total)){setError('El importe solo admite dos decimales.');return;}
  if(['included_detail','descriptive','alternative'].includes(draft.role)&&(hasValue(draft.unitPrice)||hasValue(draft.total))){
   setError('Los detalles incluidos o alternativos no llevan precios adicionales.');return;
  }
  setSaving(true);setError('');
  const payload={organization_id:organizationId,history_id:historyId,line_id:selected,line_role:draft.role,review_state:draft.state,
   quantity_override:parse(draft.quantity),unit_override:draft.unit.trim()||null,
   unit_price_override:parse(draft.unitPrice),line_total_override:parse(draft.total),reason:draft.reason.trim()};
  try{
   const {data,error}=await db.from('commercial_quote_line_reviews').insert(payload).select('id,line_id,line_role,review_state,quantity_override,unit_override,unit_price_override,line_total_override,reason,reviewed_at').single();
   if(error)throw new Error(error.message);
   setReviews(v=>[data as LineReview,...v]);setSelected(null);setDraft(null);
  }catch(e){setError(e instanceof Error?e.message:'No se pudo registrar la revisión');}
  finally{setSaving(false);}
 }
 return <Card>
  <CardHeader>
   <CardTitle className="text-base">Revisión de partidas históricas</CardTitle>
   <CardDescription>Cada partida muestra dos datos independientes: tipo de partida (interpretación sugerida) y estado de revisión documental (confirmación humana). La venta ya está confirmada comercialmente, pero eso no verifica sus cifras. Los detalles incluidos no vuelven a sumar al precio global.</CardDescription>
  </CardHeader>
  <CardContent className="space-y-3">
   <div className="flex flex-wrap items-center justify-between gap-2">
    <span className="text-sm">{loading?'Consultando…':pending.length+' pendientes de validación o aclaración de '+lines.length+' partidas'} · {counted.filter(x=>!x.needsReview).length} confirmadas · {latest.size} con revisión registrada</span>
    <Button type="button" variant="outline" size="sm" onClick={()=>setShowAll(v=>!v)}>{showAll?'Mostrar pendientes':'Ver todas'}</Button>
   </div>
   {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
   {!loading&&rows.length===0&&<p className="text-sm text-muted-foreground">Todas las partidas tienen una revisión humana confirmada. Puedes consultar el historial con «Ver todas».</p>}
   {rows.map(({line,role,reviewed,reviewLabel})=><div key={line.id} className="rounded border p-3 space-y-2">
    <div className="flex flex-wrap items-start justify-between gap-2">
     <div className="min-w-0 flex-1"><p className="font-medium text-sm">{line.description}</p><p className="text-xs text-muted-foreground">Orden {line.line_order} · PDF pág. {line.source_page} · {currency(line.line_total)} (original)</p>
      {latest.get(line.id)&&<div className="mt-2 space-y-1 rounded-md border p-2 text-xs">
       <p><strong>Última revisión:</strong> {latest.get(line.id)?.reason}</p>
       <p><strong>Correcciones registradas:</strong> {[
        latest.get(line.id)?.quantity_override!==null?'Cantidad '+latest.get(line.id)?.quantity_override:null,
        latest.get(line.id)?.unit_override?'Unidad '+latest.get(line.id)?.unit_override:null,
        latest.get(line.id)?.unit_price_override!==null?'P. unitario '+currency(latest.get(line.id)?.unit_price_override??null):null,
        latest.get(line.id)?.line_total_override!==null?'Importe '+currency(latest.get(line.id)?.line_total_override??null):null,
       ].filter(Boolean).join(' · ')||'Sin modificaciones de valores originales'}</p>
       <p className="text-muted-foreground">Eventos auditados: {reviews.filter(r=>r.line_id===line.id).length} · La fuente permanece intacta</p>
      </div>}</div>
     <div className="flex flex-wrap items-center gap-2">
      <Badge variant="outline">{roleNames[role]}</Badge>
      <Badge variant={reviewLabel==='Confirmada por el usuario'?'secondary':'outline'}>
       {reviewLabel}
      </Badge>
      {!reviewed&&<span className="text-xs text-muted-foreground">Tipo sugerido automáticamente</span>}
     </div>
    </div>
    {allowed&&<Button type="button" size="sm" variant="outline" onClick={()=>selectLine(line.id,role)}>{selected===line.id?'Cancelar':'Revisar / justificar'}</Button>}
    {selected===line.id&&draft&&<div className="space-y-3 rounded bg-muted/40 p-3">
      <label className="block text-sm font-medium">Clasificación
       <Select value={draft.role} onValueChange={v=>setDraft(p=>p?{...p,role:v as Role,unitPrice:['included_detail','descriptive','alternative'].includes(v)?'':p.unitPrice,total:['included_detail','descriptive','alternative'].includes(v)?'':p.total}:p)}>
        <SelectTrigger className="mt-1"><SelectValue/></SelectTrigger>
        <SelectContent>{Object.entries(roleNames).map(([v,n])=><SelectItem key={v} value={v}>{n}</SelectItem>)}</SelectContent>
       </Select>
      </label>
      <label className="block text-sm font-medium">Revisión
       <Select value={draft.state} onValueChange={v=>setDraft(p=>p?{...p,state:v as 'confirmed'|'needs_review'}:p)}>
        <SelectTrigger className="mt-1"><SelectValue/></SelectTrigger>
        <SelectContent><SelectItem value="confirmed">Confirmada por el usuario (contrastada con PDF)</SelectItem><SelectItem value="needs_review">Requiere aclaración</SelectItem></SelectContent>
       </Select>
      </label>
      <p className="text-xs text-muted-foreground">Deja vacío un campo si no necesitas corregir el valor extraído. Nunca se inventa una cantidad o precio.</p>
      <div className="grid gap-2 sm:grid-cols-2">
       <label className="text-xs">Cantidad corregida<Input type="number" min="0" step="0.0001" value={draft.quantity} onChange={e=>setDraft(v=>v?{...v,quantity:e.target.value}:v)}/></label>
       <label className="text-xs">Unidad corregida<Input value={draft.unit} maxLength={60} onChange={e=>setDraft(v=>v?{...v,unit:e.target.value}:v)}/></label>
       {!['included_detail','descriptive','alternative'].includes(draft.role)&&<>
       <label className="text-xs">Precio unitario corregido<Input type="number" min="0" step="0.0001" value={draft.unitPrice} onChange={e=>setDraft(v=>v?{...v,unitPrice:e.target.value}:v)}/></label>
       <label className="text-xs">Importe corregido<Input type="number" min="0" step="0.01" value={draft.total} onChange={e=>setDraft(v=>v?{...v,total:e.target.value}:v)}/></label>
       </>}
      </div>
      <label className="block text-sm">Justificación y evidencia<Textarea rows={2} value={draft.reason} onChange={e=>setDraft(v=>v?{...v,reason:e.target.value}:v)} placeholder="Ej.: Incluida en el precio global de diagnóstico, PDF pág. 1"/></label>
      <Button type="button" disabled={saving||draft.reason.trim().length<10} onClick={()=>void save()}>Guardar revisión auditada</Button>
     </div>}
   </div>)}
  </CardContent>
 </Card>;
}
