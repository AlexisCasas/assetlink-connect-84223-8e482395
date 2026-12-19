import {useCallback,useEffect,useMemo,useState} from 'react';
import {supabase} from '@/integrations/supabase/client';
import {useAuth} from '@/contexts/AuthContext';
import {useToast} from '@/hooks/use-toast';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Card,CardHeader,CardTitle,CardDescription,CardContent} from '@/components/ui/card';
import {downloadQuotationPdf,type QuoteSnapshot} from './RomaxQuotationPdf';

type Item={id:string;description:string;quantity:number;unit_code:string};
type Props={opportunityId:string;organizationId:string;refreshKey:number;activeTab:'technical'|'economic'|'history'};
// Quote tables and functions are not yet in the generated database types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db=supabase as any;
const money=(n:number|null)=>n===null?'No definido':new Intl.NumberFormat('es-PE',{style:'currency',currency:'PEN'}).format(n);
export function RomaxOpportunityQuotation({opportunityId,organizationId,refreshKey,activeTab}:Props){
 const {currentMembership}=useAuth();
 const {toast}=useToast();
 const [quotes,setQuotes]=useState<QuoteSnapshot[]>([]);
 const [items,setItems]=useState<Item[]>([]);
 const [prices,setPrices]=useState<Record<string,string>>({});
 const [identity,setIdentity]=useState({client:'Cliente',site:'Sede',service:'Servicio',reference:'Referencia'});
 const [simulated,setSimulated]=useState(true);
 const [loading,setLoading]=useState(true);
 const [working,setWorking]=useState(false);
 const [error,setError]=useState('');
 const role=currentMembership?.role??'';
 const canReview=['owner','admin','manager'].includes(role);
 const canEdit=canReview||role==='quote_manager';
 const load=useCallback(async()=>{
  setLoading(true);setError('');
  try{
   const [saved,latest,opp]=await Promise.all([
    db.from('romax_opportunity_quote_versions').select('*').eq('organization_id',organizationId).eq('opportunity_id',opportunityId).order('version_number',{ascending:false}),
    db.from('romax_opportunity_analyses').select('id,requested_service').eq('organization_id',organizationId).eq('opportunity_id',opportunityId).order('version_number',{ascending:false}).limit(1).maybeSingle(),
    db.from('romax_opportunities').select('subject,commercial_client_id,commercial_site_id').eq('organization_id',organizationId).eq('id',opportunityId).single()
   ]);
   if(saved.error||latest.error||opp.error)throw new Error('No se pudo cargar la cotización.');
   if(!latest.data)return;
   const result=await db.from('romax_opportunity_analysis_items').select('id,description,quantity,unit_code').eq('organization_id',organizationId).eq('analysis_id',latest.data.id).order('created_at');
   if(result.error)throw new Error('No se encontraron las partidas.');
   const current=(saved.data??[]) as QuoteSnapshot[];
   const nextItems=(result.data??[]) as Item[];
   setQuotes(current);setItems(nextItems);
   const amounts=new Map(current[0]?.lines.map(row=>[row.analysis_item_id,row.unit_price])??[]);
   setPrices(Object.fromEntries(nextItems.map(row=>[row.id,amounts.get(row.id)===null||amounts.get(row.id)===undefined?'':String(amounts.get(row.id))])));
   setSimulated(current[0]?.is_simulation??true);
   const o=opp.data;
   const [client,site]=await Promise.all([
    o.commercial_client_id?db.from('commercial_clients').select('business_name').eq('id',o.commercial_client_id).maybeSingle():Promise.resolve({data:null}),
    o.commercial_site_id?db.from('commercial_client_sites').select('site_name,city').eq('id',o.commercial_site_id).maybeSingle():Promise.resolve({data:null})
   ]);
   setIdentity({client:client.data?.business_name||'Cliente por confirmar',site:[site.data?.site_name,site.data?.city].filter(Boolean).join(' - ')||'Sede por confirmar',service:latest.data.requested_service||'Servicio por confirmar',reference:o.subject?.match(/SC-\d{10}-\d{4}/)?.[0]||'Sin referencia'});
  }catch(e){setError(e instanceof Error?e.message:'Error al consultar cotizaciones');}
  finally{setLoading(false);}
 },[opportunityId,organizationId]);
 useEffect(()=>{void load();},[load,refreshKey]);
 const latest=quotes[0];
 const valid=items.length>0&&items.every(row=>/^\d{1,6}(\.\d{1,2})?$/.test(prices[row.id]??'')&&Number(row.quantity)>0);
 const subtotal=useMemo(()=>Math.round(items.reduce((sum,row)=>sum+Number(row.quantity)*Number(prices[row.id]||0),0)*100)/100,[items,prices]);
 const act=async(kind:'save'|'submit'|'approve'|'reject',quote?:QuoteSnapshot)=>{
  setWorking(true);setError('');
  try{
   if(kind==='save'){
    if(!valid)throw new Error('Completa los precios unitarios con hasta dos decimales.');
    const res=await db.rpc('romax_save_quote_draft',{p_opportunity_id:opportunityId,p_expected_version:latest?.version_number??0,p_unit_prices:Object.fromEntries(items.map(item=>[item.id,prices[item.id]])),p_simulation:simulated});
    if(res.error)throw res.error;
   }else{
    if(!quote)throw new Error('Selecciona una cotización.');
    const res=await db.rpc('romax_review_quote',{p_quote_id:quote.id,p_action:kind,p_note:kind==='reject'?'Rechazo comercial; preparar nueva versión.':null});
    if(res.error)throw res.error;
   }
   toast({title:'Cotización actualizada',description:'El historial conserva las versiones previas.'});
   await load();
  }catch(e){
   // Someone else saved first: show their version, so it is reviewed before saving again.
   if((e as {code?:string}|null)?.code==='40001'){await load();setError('La cotización cambió: otra persona guardó una versión. Se cargó la versión actual; revísala y vuelve a aplicar tus cambios antes de guardar.');}
   else setError(e instanceof Error?e.message:'Error al guardar');
  }
  finally{setWorking(false);}
 };
 if(!canEdit)return null;
 return <Card className={activeTab==='technical'?'hidden':''}>
  <CardHeader><CardTitle className="text-base">{activeTab==='history'?'PDF e historial de cotizaciones':'Cotización económica · ROMAX'}</CardTitle>
   <CardDescription>{activeTab==='history'?'Descarga documentos por versión y revisa estados comerciales. El análisis técnico tiene su historial independiente.':'Valoriza las partidas del análisis técnico guardado. Cada modificación crea una versión económica sin duplicar las partidas de origen.'}</CardDescription>
  </CardHeader>
  <CardContent className="space-y-4">
   {loading?<p role="status">Cargando cotizaciones…</p>:<>
    <section id="romax-panel-economic" role="tabpanel" aria-labelledby="romax-tab-economic" hidden={activeTab!=='economic'} className="space-y-4">
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={simulated} onChange={e=>setSimulated(e.target.checked)}/>Precios simulados (no aprobables)</label>
    <div className="space-y-2">
     {items.map((row,i)=><div key={row.id} className="grid gap-2 rounded-md border p-2 sm:grid-cols-[1fr_82px_130px]">
      <span className="text-sm">{i+1}. {row.description} · {row.quantity} {row.unit_code||'und'}</span>
      <span className="self-center text-xs">S/ unidad</span>
      <Input aria-label={'Precio unitario '+row.description} type="number" min="0" max="999999" step="0.01" value={prices[row.id]??''} onChange={e=>setPrices(v=>({...v,[row.id]:e.target.value}))}/>
     </div>)}
    </div>
    <div className="rounded-md bg-muted/40 p-3 text-sm">Subtotal: {money(subtotal)} · IGV (18%): {money(Math.round(subtotal*18)/100)} · <strong>Total: {money(subtotal+Math.round(subtotal*18)/100)}</strong></div>
    <Button type="button" disabled={working||!valid} onClick={()=>void act('save')}>Guardar nueva versión</Button>
    <p className="text-xs text-muted-foreground">Los importes se recalculan en Supabase; guardar no modifica las versiones técnicas ni envía PDF al cliente.</p>
    </section>
    <section id="romax-panel-history-quotes" aria-label="Versiones económicas y PDF" hidden={activeTab!=='history'} className="space-y-3">
    <h3 className="font-semibold">Versiones económicas, documentos y aprobación</h3>
    {quotes.length===0&&<p className="text-sm">Sin cotizaciones registradas.</p>}
    {quotes.map(row=><div key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
     <div><strong>V{row.version_number}</strong> · {row.is_simulation?'Simulación':'Precio real por revisar'} · {row.quote_status}<p className="text-xs text-muted-foreground">{money(row.total)}</p></div>
     <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" variant="outline" disabled={working} onClick={()=>void downloadQuotationPdf(row,identity).catch(()=>setError('No se pudo generar el PDF.'))}>Generar PDF</Button>
      {canReview&&!row.is_simulation&&row.quote_status==='draft'&&<Button type="button" size="sm" disabled={working} onClick={()=>void act('submit',row)}>Solicitar aprobación</Button>}
      {canReview&&!row.is_simulation&&row.quote_status==='in_review'&&<>
       <Button type="button" size="sm" disabled={working} onClick={()=>void act('approve',row)}>Aprobar</Button>
       <Button type="button" size="sm" variant="outline" disabled={working} onClick={()=>void act('reject',row)}>Rechazar</Button>
      </>}
     </div>
    </div>)}
    </section>
   </>}
   {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  </CardContent>
 </Card>;
}
