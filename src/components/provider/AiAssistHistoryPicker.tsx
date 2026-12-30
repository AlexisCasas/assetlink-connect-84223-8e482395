// Lets the person choose which earlier quotations (and which of their lines) go to the assistant as antecedents.
// Reads with the viewer's own session through the existing reference-search loaders. Nothing is sent from here:
// the chosen lines only become sources of the launcher, whose preview shows the exact text.
import {useMemo,useState} from 'react';
import {Badge} from '@/components/ui/badge';
import {Button} from '@/components/ui/button';
import {roleNames} from './romaxHistoricalRole';
import {classifyLines,rankHistory,sourceNames,type Classified,type Header} from './romaxHistoricalReference';
import {historyLimits,searchTexts,type HistoryLoaders,type HistoryPick} from './romaxAiAssistHistory';

export default function AiAssistHistoryPicker({clientId,siteId,texts,loaders,disabled,picks,onChange}:{clientId:string|null;siteId:string|null;texts:string[];
 loaders:HistoryLoaders;disabled:boolean;picks:HistoryPick[];onChange:(picks:HistoryPick[])=>void}){
 const [open,setOpen]=useState(false),[headers,setHeaders]=useState<Header[]|null>(null),[notes,setNotes]=useState<string[]>([]),[error,setError]=useState('');
 const [busy,setBusy]=useState<string|null>(null),[query,setQuery]=useState('');
 const ranked=useMemo(()=>headers?rankHistory(headers,{clientId,siteId,texts:searchTexts(texts),query}):[],[headers,clientId,siteId,texts,query]);
 const start=async()=>{
  setOpen(true);if(headers)return;
  try{const r=await loaders.headers();setHeaders(r.headers);setNotes(r.notes);}catch{setError('No se pudo consultar el historial.');}
 };
 const add=async(h:Header)=>{
  if(picks.some(p=>p.header.id===h.id)||picks.length>=historyLimits.maxQuotes)return;
  setBusy(h.id);setError('');
  try{
   const r=await loaders.lines(h);
   const lines:Classified[]=classifyLines(r.lines,r.reviews);
   onChange([...picks,{header:h,lines,selected:new Set()}]);
  }catch{setError('No se pudieron consultar las partidas.');}
  finally{setBusy(null);}
 };
 const toggle=(id:string,lineId:string)=>onChange(picks.map(p=>{
  if(p.header.id!==id)return p;
  const next=new Set(p.selected);
  if(next.has(lineId))next.delete(lineId);else if(next.size<historyLimits.maxLinesPerQuote)next.add(lineId);
  return {...p,selected:next};
 }));
 const remove=(id:string)=>onChange(picks.filter(p=>p.header.id!==id));
 return <div className="space-y-2 rounded-md border p-3 text-sm">
  <p className="font-medium">Antecedentes (opcional)</p>
  <p className="text-xs text-muted-foreground">Elija trabajos anteriores y las partidas que quiere que el asistente vea. Solo se envía la descripción de cada partida: nunca cantidades, precios, costos ni márgenes, y nada se agrega al borrador sin su decisión.</p>
  {!open?<Button type="button" size="sm" variant="outline" disabled={disabled} onClick={()=>void start()}>Buscar antecedentes</Button>:<>
   <input aria-label="Buscar antecedentes" className="w-full rounded-md border px-2 py-1" placeholder="Palabras del trabajo (opcional)" value={query} onChange={e=>setQuery(e.target.value)}/>
   {error&&<p role="alert" className="text-destructive">{error}</p>}{notes.map(n=><p key={n} className="text-xs text-muted-foreground">{n}</p>)}
   {headers&&!ranked.length&&<p role="status">No hay trabajos anteriores con algo en común.</p>}
   <ul className="space-y-1">{ranked.map(r=><li key={r.header.id} className="rounded border p-2">
    <div className="flex flex-wrap items-center gap-2"><strong>{r.header.reference??'Sin correlativo'}</strong><span>{r.header.title}</span><Badge variant="outline">{sourceNames[r.header.source]}</Badge></div>
    <p className="text-xs text-muted-foreground">Por qué aparece: {r.reasons.join(' · ')}</p>
    {picks.some(p=>p.header.id===r.header.id)?<span className="text-xs">Ya elegido</span>
     :<Button type="button" size="sm" variant="ghost" disabled={disabled||busy!==null||picks.length>=historyLimits.maxQuotes} onClick={()=>void add(r.header)}>{busy===r.header.id?'Consultando…':'Elegir partidas'}</Button>}
   </li>)}</ul></>}
  {picks.map(p=><div key={p.header.id} className="space-y-1 border-t pt-2">
   <div className="flex items-center justify-between"><p className="font-medium">{p.header.reference??p.header.title} · {p.selected.size} de {p.lines.length} partidas</p>
    <Button type="button" size="sm" variant="ghost" onClick={()=>remove(p.header.id)}>Quitar</Button></div>
   <ul className="space-y-1">{p.lines.map(c=><li key={c.line.id} className="flex items-start gap-2">
    <input type="checkbox" aria-label={'Enviar: '+c.line.description} checked={p.selected.has(c.line.id)} disabled={disabled} onChange={()=>toggle(p.header.id,c.line.id)}/>
    <span>{c.line.description} <Badge variant="outline">{roleNames[c.role]}</Badge>{!c.verified&&<span className="text-xs text-muted-foreground"> · tipo por revisar</span>}</span></li>)}</ul>
  </div>)}
 </div>;
}

