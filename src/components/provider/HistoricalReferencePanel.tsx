// Reference search inside the analysis: related earlier quotations (with the reason and the origin of each), their lines
// (verified or still to review), and one explicit step to add a chosen line to the UNSAVED draft. Prices shown here are
// antecedents only: they never enter the draft and never become a current price.
import {useEffect,useMemo,useState} from 'react';
import {supabase} from '@/integrations/supabase/client';
import {Badge} from '@/components/ui/badge';
import {Button} from '@/components/ui/button';
import {Card,CardContent,CardDescription,CardHeader,CardTitle} from '@/components/ui/card';
import {Input} from '@/components/ui/input';
import {roleNames} from './romaxHistoricalRole';
import {addFinishedReference,addHistoricalReference,classifyLines,finishedLines,rankHistory,sourceNames,type Classified,type DraftWithOrigin,type Header} from './romaxHistoricalReference';
import {loadFinishedLines,loadHeaders,loadHistoryLines} from './historicalReferenceData';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db=supabase as any;
const money=(v:number|null,c:string)=>v===null?'—':(c==='PEN'?'S/ ':c+' ')+v.toLocaleString('es-PE',{minimumFractionDigits:2,maximumFractionDigits:2});

export default function HistoricalReferencePanel({org,clientId,siteId,draft,disabled,onApply}:{org:string;clientId:string|null;siteId:string|null;
 draft:DraftWithOrigin;disabled:boolean;onApply:(draft:DraftWithOrigin)=>void}){
 const [headers,setHeaders]=useState<Header[]|null>(null),[notes,setNotes]=useState<string[]>([]),[error,setError]=useState('');
 const [query,setQuery]=useState(''),[open,setOpen]=useState(false);
 const [selected,setSelected]=useState<Header|null>(null),[rows,setRows]=useState<Classified[]>([]),[busy,setBusy]=useState(false);
 const [confirming,setConfirming]=useState<string|null>(null),[message,setMessage]=useState('');
 useEffect(()=>{
  if(!open||headers)return;
  let live=true;
  loadHeaders(db,org).then(r=>{if(live){setHeaders(r.headers);setNotes(r.notes);}}).catch(()=>{if(live)setError('No se pudo consultar el historial.');});
  return()=>{live=false;};
 },[open,headers,org]);
 const texts=useMemo(()=>[draft.requestedService,draft.scope,...draft.items.map(i=>i.description)].filter(Boolean),[draft]);
 const ranked=useMemo(()=>headers?rankHistory(headers,{clientId,siteId,texts,query}):[],[headers,clientId,siteId,texts,query]);
 const choose=async(h:Header)=>{
  setSelected(h);setRows([]);setConfirming(null);setMessage('');setBusy(true);
  try{
   if(h.source==='historico_importado'){const r=await loadHistoryLines(db,org,h.id);setRows(classifyLines(r.lines,r.reviews));}
   else setRows(classifyLines(finishedLines(await loadFinishedLines(db,org,h.id)),[]));
  }catch{setMessage('No se pudieron consultar las partidas.');}
  finally{setBusy(false);}
 };
 const confirm=(c:Classified)=>{
  if(!selected)return;
  const at=new Date().toISOString();
  const r=selected.source==='historico_importado'?addHistoricalReference(draft,{header:selected,chosen:c,children:rows,confirmedAt:at}):addFinishedReference(draft,{header:selected,versionId:selected.id,line:c.line,confirmedAt:at});
  setConfirming(null);
  if(r.added){onApply(r.draft);setMessage('Partida agregada al borrador con su origen. Complete descripción, unidad y cantidad; nada se guarda hasta pulsar «Guardar análisis».');}
  else setMessage(r.reason??'No se pudo agregar.');
 };
 return <Card><CardHeader><CardTitle className="text-base">Trabajos anteriores como referencia</CardTitle>
  <CardDescription>Busque cotizaciones anteriores relacionadas y elija una partida como referencia. No reemplaza lo escrito, no copia cantidades y los precios son solo antecedentes.</CardDescription></CardHeader>
  <CardContent className="space-y-3 text-sm">
   {!open?<Button type="button" variant="outline" disabled={disabled} onClick={()=>setOpen(true)}>Buscar trabajos anteriores</Button>:<>
    <Input aria-label="Buscar en el historial" placeholder="Palabras del trabajo (opcional)" value={query} onChange={e=>setQuery(e.target.value)}/>
    {error&&<p role="alert">{error}</p>}{notes.map(n=><p key={n} className="text-muted-foreground">{n}</p>)}
    {headers&&!ranked.length&&<p role="status">No hay trabajos anteriores con algo en común. Pruebe con otras palabras.</p>}
    <ul className="space-y-2">{ranked.map(r=><li key={r.header.id} className="rounded-md border p-3">
     <div className="flex flex-wrap items-center gap-2"><strong>{r.header.reference??'Sin correlativo'}</strong><span>{r.header.title}</span>
      <Badge variant="outline">{sourceNames[r.header.source]}</Badge>{r.header.saleConfirmed&&<Badge variant="outline">Venta confirmada por ROMAX</Badge>}
      {r.header.priceReview!=='verified'&&<Badge variant="outline">Precios sin verificar</Badge>}</div>
     <p className="text-muted-foreground">Por qué aparece: {r.reasons.join(' · ')}</p>
     <Button type="button" size="sm" variant="ghost" onClick={()=>void choose(r.header)}>Ver partidas</Button></li>)}</ul>
    {selected&&<div className="space-y-2 border-t pt-3"><p className="font-medium">Partidas de {selected.reference??selected.title}</p>
     {busy&&<p role="status">Consultando…</p>}
     <ul className="space-y-2">{rows.map(c=><li key={c.line.id} className="rounded-md border p-3">
      <div className="flex flex-wrap items-center gap-2"><span>{c.line.description}</span>
       <Badge variant="outline">{roleNames[c.role]}</Badge>
       <Badge variant={c.verified?'default':'outline'}>{c.verified?'Confirmada por una persona':c.roleBy==='sugerida'?'Tipo sugerido, por revisar':'Requiere aclaración'}</Badge></div>
      <p className="text-muted-foreground">Antecedente histórico (no vigente): cantidad {c.antecedent.quantity??'—'} {c.antecedent.unit??''} · precio unitario {money(c.antecedent.unitPrice,c.antecedent.currency)} · importe {money(c.antecedent.lineTotal,c.antecedent.currency)}{c.antecedent.verified?'':' · sin verificar'}</p>
      {c.addable==='no'?<p className="text-muted-foreground">{c.why}</p>:confirming===c.line.id
       ?<div className="space-y-1"><p>¿Agregar «{c.line.description}» como referencia? Entra sin cantidad ni unidad ni precio; usted los completa para este trabajo.{c.why&&' '+c.why}</p>
         <Button type="button" size="sm" onClick={()=>confirm(c)}>Confirmar y agregar al borrador</Button> <Button type="button" size="sm" variant="ghost" onClick={()=>setConfirming(null)}>Cancelar</Button></div>
       :<Button type="button" size="sm" variant="outline" disabled={disabled} onClick={()=>setConfirming(c.line.id)}>Usar como referencia</Button>}
     </li>)}</ul></div>}
    {message&&<p role="status">{message}</p>}
   </>}
  </CardContent></Card>;
}
