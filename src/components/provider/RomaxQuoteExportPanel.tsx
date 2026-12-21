import {useMemo,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {DEFAULT_EXTRAS,DEFAULT_NOTES,type Identity,type QuoteLike} from './romaxQuoteExport';
import {CATEGORIES,buildDetailed,clientFileName,internalFileName,proposeCategory,toClientXlsx,toInternalXlsx,type CategoryKey} from './romaxQuoteDetailed';

export function downloadBytes(bytes:Uint8Array,name:string){
 const url=URL.createObjectURL(new Blob([bytes as BlobPart],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
 const a=document.createElement('a');a.href=url;a.download=name;a.click();URL.revokeObjectURL(url);
}
type Props={quote:QuoteLike;identity:Identity;itemTypes:Record<string,string>;onClose:()=>void;costAccess?:boolean;
 /** Reasons the saved version may not match what the page shows (set by the page; shown before the download buttons). */
 warnings?:string[];onDownload?:(bytes:Uint8Array,name:string)=>void};
const lines=(s:string)=>s.split('\n').map(x=>x.trim()).filter(Boolean);
/** Review step before the two workbooks. The Excel is exactly the saved version: categories are a proposal, nothing can be typed that changes an amount. */
export function RomaxQuoteExportPanel({quote,identity,itemTypes,onClose,costAccess=false,warnings=[],onDownload=downloadBytes}:Props){
 const [categories,setCategories]=useState<Record<string,CategoryKey>>({});
 const [markupIncluded,setMarkupIncluded]=useState(false);
 const [notApplicable,setNotApplicable]=useState<string[]>([]);
 const [security,setSecurity]=useState(DEFAULT_NOTES.security.join('\n'));
 const [clar,setClar]=useState(DEFAULT_NOTES.clarifications.join('\n'));
 const [validity,setValidity]=useState(DEFAULT_NOTES.validity);
 const [payment,setPayment]=useState(DEFAULT_NOTES.payment);
 const [delivery,setDelivery]=useState(DEFAULT_NOTES.delivery);
 const [error,setError]=useState('');
 const input=useMemo(()=>({quote,identity,itemTypes,categories,markupIncluded,notApplicable,generatedOn:new Date().toISOString(),extras:DEFAULT_EXTRAS.map(e=>({...e})),notes:{security:lines(security),clarifications:lines(clar),validity,payment,delivery}}),[quote,identity,itemTypes,categories,markupIncluded,notApplicable,security,clar,validity,payment,delivery]);
 const preview=useMemo(()=>{try{return buildDetailed(input);}catch(e){return e as Error;}},[input]);
 const ok=!(preview instanceof Error);
 const money=(n:number)=>new Intl.NumberFormat('es-PE',{style:'currency',currency:'PEN'}).format(n);
 const download=async(kind:'client'|'internal')=>{
  setError('');
  try{
   if(kind==='internal'&&!costAccess)throw new Error('El detalle interno requiere permiso de costos.');
   const d=buildDetailed(input);
   if(kind==='client')onDownload(await toClientXlsx(d,input),clientFileName(identity.reference,quote.version_number));
   else onDownload(await toInternalXlsx(d,input),internalFileName(identity.reference,quote.version_number));
  }catch(e){setError(e instanceof Error?e.message:'No se pudo generar el Excel.');}
 };
 return <div role="region" aria-label="Exportar Excel al formato detallado" className="space-y-3 rounded-md border bg-muted/30 p-3 text-sm">
  <p className="font-medium">Exportar Excel · V{quote.version_number}{quote.is_simulation?' · SIMULACIÓN':''}</p>
  <p data-testid="export-trace" className="text-xs">El Excel es exactamente la versión guardada V{quote.version_number}: mismas partidas y mismo total ({money(Number(quote.total))} con IGV). No se puede escribir ningún importe aquí.</p>
  {warnings.map(w=><p key={w} role="alert" className="rounded border border-destructive/50 bg-destructive/10 p-2 text-xs font-medium text-destructive">⚠ {w}</p>)}
  <p className="text-xs text-muted-foreground">Se generan dos archivos separados: el del cliente (solo valores, sin costos, márgenes ni fórmulas) y el detalle interno para ROMAX (con costos y márgenes: no se envía). La categoría de cada partida es una propuesta sin confirmar por ROMAX: revísala.</p>
  <div className="space-y-1">
   {quote.lines.map(l=><div key={l.analysis_item_id} className="flex flex-wrap items-center gap-2">
    <span className="min-w-0 flex-1 truncate">{l.description}</span>
    <select aria-label={`Categoría de ${l.description}`} className="rounded border bg-background px-2 py-1" value={categories[l.analysis_item_id]??proposeCategory(itemTypes[l.analysis_item_id]??'service',l.description)} onChange={e=>setCategories({...categories,[l.analysis_item_id]:e.target.value as CategoryKey})}>
     {CATEGORIES.map(c=><option key={c.key} value={c.key}>{c.title}</option>)}
    </select>
   </div>)}
  </div>
  {ok&&preview.extras.length>0&&<div className="space-y-1" data-testid="export-pending">
   <p className="font-medium">Conceptos que no están en la versión guardada (PENDIENTE: no suman al total)</p>
   <p className="text-xs text-muted-foreground">Para incluir un importe, agrégalo como partida en el análisis técnico, confírmale precio y guarda una nueva versión; luego exporta esa versión.</p>
   {preview.extras.map(e=>{const def=DEFAULT_EXTRAS.find(x=>x.label===e.label)!;return <div key={def.id} className="flex flex-wrap items-center gap-2">
    <span className="flex-1">{e.label} <span className="text-xs text-destructive">PENDIENTE</span></span>
    {e.category!=='markup'&&<label className="flex items-center gap-1 text-xs"><input type="checkbox" aria-label={`${e.label}: no aplica o ya está en las partidas`} checked={notApplicable.includes(def.id)} onChange={ev=>setNotApplicable(ev.target.checked?[...notApplicable,def.id]:notApplicable.filter(x=>x!==def.id))}/>No aplica / ya está en las partidas</label>}
   </div>;})}
  </div>}
  <label className="flex items-center gap-2"><input type="checkbox" aria-label="Los precios de las partidas ya incluyen gastos generales y utilidad" checked={markupIncluded} onChange={e=>setMarkupIncluded(e.target.checked)}/>Los precios de las partidas ya incluyen gastos generales y utilidad (no se suman otra vez; la fila dice «Incluidos en las partidas»). Si ya existe una partida de gastos generales y utilidad en la versión, esta casilla no se puede usar</label>
  <label className="block">Consideraciones de seguridad (una por línea)<textarea aria-label="Consideraciones de seguridad" className="mt-1 w-full rounded border bg-background p-2" rows={2} value={security} onChange={e=>setSecurity(e.target.value)}/></label>
  <label className="block">Aclaraciones técnicas (una por línea)<textarea aria-label="Aclaraciones técnicas" className="mt-1 w-full rounded border bg-background p-2" rows={2} value={clar} onChange={e=>setClar(e.target.value)}/></label>
  <div className="grid gap-2 sm:grid-cols-3">
   <label>Validez<Input aria-label="Validez de la oferta" value={validity} onChange={e=>setValidity(e.target.value)}/></label>
   <label>Forma de pago<Input aria-label="Forma de pago" value={payment} onChange={e=>setPayment(e.target.value)}/></label>
   <label>Tiempo de entrega<Input aria-label="Tiempo de entrega" value={delivery} onChange={e=>setDelivery(e.target.value)}/></label>
  </div>
  {ok?<p data-testid="export-totals">Subtotal sin IGV {money(preview.subtotal)} · IGV {money(preview.igv)} · Total {money(preview.total)}{preview.pending.length>0&&` · ${preview.pending.length} concepto(s) pendientes`}</p>
   :<p role="alert" className="text-destructive">{preview.message}</p>}
  {error&&<p role="alert" className="text-destructive">{error}</p>}
  <div className="flex gap-2"><Button type="button" size="sm" disabled={!ok} onClick={()=>void download('client')}>Descargar Excel del cliente</Button>{costAccess&&<Button type="button" size="sm" variant="secondary" disabled={!ok} onClick={()=>void download('internal')}>Descargar detalle interno (no enviar)</Button>}<Button type="button" size="sm" variant="outline" onClick={onClose}>Cerrar</Button></div>
 </div>;
}
