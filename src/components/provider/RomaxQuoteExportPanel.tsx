import {useMemo,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {SECTIONS,DEFAULT_EXTRAS,DEFAULT_NOTES,PENDING,buildModel,toXlsx,exportFileName,proposeSection,type ExtraConcept,type Identity,type QuoteLike,type SectionKey} from './romaxQuoteExport';

export function downloadBytes(bytes:Uint8Array,name:string){
 const url=URL.createObjectURL(new Blob([bytes as BlobPart],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
 const a=document.createElement('a');a.href=url;a.download=name;a.click();URL.revokeObjectURL(url);
}
type Props={quote:QuoteLike;identity:Identity;itemTypes:Record<string,string>;onClose:()=>void;onDownload?:(bytes:Uint8Array,name:string)=>void};
const lines=(s:string)=>s.split('\n').map(x=>x.trim()).filter(Boolean);
/** Review step before the client workbook: sections are a proposal, extra concepts stay PENDIENTE until a person types an amount. */
export function RomaxQuoteExportPanel({quote,identity,itemTypes,onClose,onDownload=downloadBytes}:Props){
 const [sections,setSections]=useState<Record<string,SectionKey>>({});
 const [extras,setExtras]=useState<ExtraConcept[]>(DEFAULT_EXTRAS.map(e=>({...e})));
 const [security,setSecurity]=useState(DEFAULT_NOTES.security.join('\n'));
 const [clar,setClar]=useState(DEFAULT_NOTES.clarifications.join('\n'));
 const [validity,setValidity]=useState(DEFAULT_NOTES.validity);
 const [payment,setPayment]=useState(DEFAULT_NOTES.payment);
 const [delivery,setDelivery]=useState(DEFAULT_NOTES.delivery);
 const [error,setError]=useState('');
 const input=useMemo(()=>({quote,identity,itemTypes,sections,extras,notes:{security:lines(security),clarifications:lines(clar),validity,payment,delivery}}),[quote,identity,itemTypes,sections,extras,security,clar,validity,payment,delivery]);
 const preview=useMemo(()=>{try{return buildModel(input);}catch(e){return e as Error;}},[input]);
 const ok=!(preview instanceof Error);
 const money=(n:number)=>new Intl.NumberFormat('es-PE',{style:'currency',currency:'PEN'}).format(n);
 const download=async()=>{
  setError('');
  try{const m=buildModel(input);onDownload(await toXlsx(m),exportFileName(identity.reference,quote.version_number));}
  catch(e){setError(e instanceof Error?e.message:'No se pudo generar el Excel.');}
 };
 return <div role="region" aria-label="Exportar Excel al formato ROMAX" className="space-y-3 rounded-md border bg-muted/30 p-3 text-sm">
  <p className="font-medium">Exportar Excel · V{quote.version_number}{quote.is_simulation?' · SIMULACIÓN':''}</p>
  <p className="text-xs text-muted-foreground">El archivo para el cliente no incluye costos internos, tarifas ni quién decidió cada precio. La sección de cada partida es una propuesta sin confirmar por ROMAX: revísala.</p>
  <div className="space-y-1">
   {quote.lines.map(l=><div key={l.analysis_item_id} className="flex flex-wrap items-center gap-2">
    <span className="min-w-0 flex-1 truncate">{l.description}</span>
    <select aria-label={`Sección de ${l.description}`} className="rounded border bg-background px-2 py-1" value={sections[l.analysis_item_id]??proposeSection(itemTypes[l.analysis_item_id]??'service')} onChange={e=>setSections({...sections,[l.analysis_item_id]:e.target.value as SectionKey})}>
     {SECTIONS.map(s=><option key={s.key} value={s.key}>{s.code}. {s.title}</option>)}
    </select>
   </div>)}
  </div>
  <div className="space-y-1">
   <p className="font-medium">Conceptos que no vienen del análisis</p>
   {extras.map((e,i)=><div key={e.id} className="flex flex-wrap items-center gap-2">
    <span className="flex-1">{e.label}</span>
    <Input aria-label={`Monto de ${e.label} sin IGV`} className="w-32" inputMode="decimal" placeholder={PENDING} value={e.amount??''} onChange={ev=>setExtras(extras.map((x,j)=>j===i?{...x,amount:ev.target.value.trim()===''?null:ev.target.value}:x))}/>
    {e.amount===null&&<span className="text-xs text-destructive">PENDIENTE: no suma al total</span>}
   </div>)}
  </div>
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
  <div className="flex gap-2"><Button type="button" size="sm" disabled={!ok} onClick={()=>void download()}>Descargar Excel</Button><Button type="button" size="sm" variant="outline" onClick={onClose}>Cerrar</Button></div>
 </div>;
}
