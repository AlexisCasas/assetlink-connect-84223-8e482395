// Shows what the assistant suggests, with the quote and its origin, and lets a person accept, correct or reject each one.
// It never saves: "Agregar al borrador" only hands a new unsaved draft to the parent, which keeps its own Save button.
// Prices are not shown or accepted here; they are decided later with an approved rate or a manual entry with a reason.
import {useMemo,useState} from 'react';
import {Badge} from '@/components/ui/badge';
import {Button} from '@/components/ui/button';
import {Card,CardContent,CardDescription,CardHeader,CardTitle} from '@/components/ui/card';
import {Input} from '@/components/ui/input';
import {applyDecisions,pendingCount,toApply,type Decisions,type Evidence,type Outcome,type Validated} from './romaxAiAssist';
import type {Draft} from './romaxDocumentAnalysis';

const kindNames={email:'Correo',document:'Documento autorizado',history:'Antecedente histórico (no vigente)'} as const;
const kindLabels={item:'Partida',scope:'Alcance',missing_information:'Dato pendiente'} as const;

function Quotes({evidence}:{evidence:Evidence[]}){
 return <ul className="mt-1 space-y-1 text-xs text-muted-foreground">
  {evidence.map((e,i)=><li key={i}><Badge variant="outline" className="mr-1">{kindNames[e.kind]}</Badge>{e.label}: «{e.quote}»</li>)}
 </ul>;
}

export default function AiAssistPanel({result,draft,disabled,onApply}:{result:Validated;draft:Draft;disabled:boolean;onApply:(draft:Draft)=>void}){
 const [decisions,setDecisions]=useState<Decisions>({}),[editing,setEditing]=useState<string|null>(null),[message,setMessage]=useState('');
 const [form,setForm]=useState({description:'',quantity:'',unit:''});
 // `handled` remembers what each applied suggestion became, so it cannot be added twice and the person still sees its state.
 const [handled,setHandled]=useState<Record<string,{outcome:Outcome;corrected:boolean}>>({});
 // A new answer from the assistant starts clean: decisions and states of an older answer never carry over.
 const [seen,setSeen]=useState(result);
 if(seen!==result){setSeen(result);setDecisions({});setHandled({});setEditing(null);setMessage('');}
 const pending=pendingCount(result,decisions);
 const decided=useMemo(()=>toApply(decisions,handled),[decisions,handled]);
 const counts=useMemo(()=>{const c={added:0,present:0,rejected:0,waiting:0,pending};for(const s of result.suggestions){const d=decisions[s.id],h=handled[s.id];if(h){if(h.outcome==='added')c.added++;else c.present++;}else if(d?.action==='reject')c.rejected++;else if(d)c.waiting++;}return c;},[result,decisions,handled,pending]);
 const apply=()=>{
  // Only decisions not applied before: a second click can never add the same suggestion again.
  const fresh:Decisions=Object.fromEntries(Object.entries(decisions).filter(([id])=>!handled[id]));
  const r=applyDecisions(draft,result,fresh);
  if(r.added>0)onApply(r.draft);
  setHandled({...handled,...Object.fromEntries(Object.entries(r.outcomes).map(([id,outcome])=>[id,{outcome,corrected:decisions[id]?.action==='correct'}]))});
  setMessage(r.added+' agregado(s) al borrador sin guardar.'+(r.skipped.length?' No se agregaron '+r.skipped.length+': '+r.skipped.map(s=>s.reason).join(' '):''));
 };
 return <Card>
  <CardHeader>
   <CardTitle>Asistente de análisis (sugerencias)</CardTitle>
   <CardDescription>Son sugerencias con su cita de origen. No cambian el análisis, las tarifas ni los totales hasta que usted las acepte y guarde. Los precios no se sugieren.</CardDescription>
  </CardHeader>
  <CardContent className="space-y-4">
   {result.warnings.map((w,i)=><p key={i} role="alert" className="text-sm text-amber-700">{w}</p>)}
   {result.summary&&<section>
    <h4 className="text-sm font-medium">Resumen del requerimiento {!result.summary.verified&&<Badge variant="destructive">No verificado</Badge>}</h4>
    <p className="text-sm">{result.summary.text}</p><Quotes evidence={result.summary.evidence}/>
   </section>}
   <section className="space-y-3">
    <h4 className="text-sm font-medium">Partidas y alcance sugeridos ({result.suggestions.length}; pendientes {pending})</h4>
    <p aria-label="Resumen de decisiones" className="text-xs text-muted-foreground">Pendientes {counts.pending} · Aceptadas o corregidas por agregar {counts.waiting} · Agregadas {counts.added} · Ya existían {counts.present} · Rechazadas {counts.rejected}</p>
    {result.suggestions.map(s=>{
     const d=decisions[s.id],h=handled[s.id];
     return <div key={s.id} className="rounded-md border p-3">
      <div className="flex flex-wrap items-center gap-2"><Badge>{kindLabels[s.kind]}</Badge>
       {s.origin==='history'&&<Badge variant="secondary">Solo referencia histórica</Badge>}
       {h?<Badge variant={h.outcome==='added'?'default':'secondary'}>{h.outcome==='added'?(h.corrected?'Agregada (corregida)':'Agregada al borrador'):h.outcome==='already_present'?'Ya existía; no se agregó':'No se pudo agregar'}</Badge>
        :d?<Badge variant={d.action==='reject'?'destructive':'outline'}>{d.action==='accept'?'Aceptada · falta agregar':d.action==='correct'?'Corregida · falta agregar':'Rechazada'}</Badge>
        :<Badge variant="outline">Pendiente</Badge>}</div>
      <p className="mt-1 text-sm font-medium">{s.description}</p>
      <p className="text-xs">{s.kind==='item'?('Cantidad: '+(s.quantity??'sin dato en la fuente')+(s.unit?' '+s.unit:'')):''}</p>
      <Quotes evidence={s.evidence}/>
      {s.notes.map((n,i)=><p key={i} className="text-xs text-amber-700">{n}</p>)}
      {h?<p className="mt-2 text-xs text-muted-foreground">Ya decidida: para cambiarla edite la partida en el borrador.</p>:editing===s.id?<div className="mt-2 flex flex-wrap gap-2">
       <Input aria-label="Descripción" value={form.description} onChange={e=>setForm({...form,description:e.target.value})}/>
       <Input aria-label="Cantidad" className="w-28" value={form.quantity} onChange={e=>setForm({...form,quantity:e.target.value})}/>
       <Input aria-label="Unidad" className="w-24" value={form.unit} onChange={e=>setForm({...form,unit:e.target.value})}/>
       <Button size="sm" disabled={disabled} onClick={()=>{setDecisions({...decisions,[s.id]:{action:'correct',...form}});setEditing(null);}}>Guardar corrección</Button>
      </div>:<div className="mt-2 flex gap-2">
       <Button size="sm" disabled={disabled} onClick={()=>setDecisions({...decisions,[s.id]:{action:'accept'}})}>Aceptar</Button>
       <Button size="sm" variant="outline" disabled={disabled} onClick={()=>{setForm({description:s.description,quantity:s.quantity??'',unit:s.unit});setEditing(s.id);}}>Corregir</Button>
       <Button size="sm" variant="outline" disabled={disabled} onClick={()=>setDecisions({...decisions,[s.id]:{action:'reject'}})}>Rechazar</Button>
      </div>}
     </div>;
    })}
    {result.suggestions.length===0&&<p className="text-sm text-muted-foreground">Sin sugerencias con cita verificable.</p>}
   </section>
   {result.missing.length>0&&<section>
    <h4 className="text-sm font-medium">Datos que faltan</h4>
    <ul className="space-y-2 text-sm">{result.missing.map(m=><li key={m.id}>{m.question}
     {m.checked.length>0&&<span className="block text-xs text-muted-foreground">No aparece en las fuentes revisadas: {m.checked.join(', ')}.</span>}
     <Quotes evidence={m.evidence}/></li>)}</ul>
   </section>}
   {result.rejected.length>0&&<p className="text-xs text-muted-foreground">El asistente propuso {result.rejected.length} cosa(s) sin respaldo en las fuentes y se descartaron.</p>}
   <div className="flex items-center gap-3">
    <Button disabled={disabled||decided===0} onClick={apply}>Agregar aceptadas al borrador</Button>
    <span className="text-xs text-muted-foreground">No guarda: después use «Guardar nueva versión».</span>
   </div>
   {message&&<p role="status" className="text-sm">{message}</p>}
  </CardContent>
 </Card>;
}
