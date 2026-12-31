import {useCallback,useEffect,useMemo,useState} from 'react';
import {supabase} from '@/integrations/supabase/client';
import {useAuth} from '@/contexts/AuthContext';
import {useToast} from '@/hooks/use-toast';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Card,CardHeader,CardTitle,CardDescription,CardContent} from '@/components/ui/card';
import {downloadQuotationPdf,type QuoteSnapshot} from './RomaxQuotationPdf';
import {RomaxQuoteExportPanel} from './RomaxQuoteExportPanel';
import {cards,summary,hasUnsavedChanges,exportWarnings,ORIGIN_LABEL,type Candidate,type Decided} from './romaxQuoteDraft';

type Item={id:string;item_type:string;description:string;quantity:number;unit_code:string;suggested_cost_item_id:string|null};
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
 const [candidates,setCandidates]=useState<Candidate[]>([]);
 const [decisions,setDecisions]=useState<Decided[]>([]);
 const [reasons,setReasons]=useState<Record<string,string>>({});
 const [manual,setManual]=useState<Record<string,string>>({});
 const [search,setSearch]=useState<Record<string,string>>({});
 const [pricingAccess,setPricingAccess]=useState(true);
 const [costAccess,setCostAccess]=useState(false);   // fail closed: only the server's answer opens the internal cost file
 const [identity,setIdentity]=useState({client:'Cliente',site:'Sede',service:'Servicio',reference:'Referencia'});
 const [exporting,setExporting]=useState<string|null>(null);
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
   const result=await db.from('romax_opportunity_analysis_items').select('id,item_type,description,quantity,unit_code,suggested_cost_item_id').eq('organization_id',organizationId).eq('analysis_id',latest.data.id).order('created_at');
   if(result.error)throw new Error('No se encontraron las partidas.');
   const current=(saved.data??[]) as QuoteSnapshot[];
   const nextItems=(result.data??[]) as Item[];
   setQuotes(current);setItems(nextItems);
   // Rates are only offered to people with pricing access; the others type prices by hand.
   const [offered,made,access]=await Promise.all([
    db.rpc('romax_price_candidates',{p_opportunity_id:opportunityId}),
    db.from('romax_item_price_decisions').select('id,analysis_item_id,price_origin,unit_price,reason,rate_id').eq('organization_id',organizationId).eq('analysis_id',latest.data.id).order('decided_at',{ascending:false}),
    db.rpc('romax_can_read_rates',{p_org:organizationId})
   ]);
   setCandidates(offered.error?[]:((offered.data??[]) as Candidate[]));
   setPricingAccess(access.data===true);setCostAccess(access.error==null&&access.data===true);
   const seen=new Set<string>();
   setDecisions(((made.data??[]) as (Decided&{id:string})[]).filter(row=>!seen.has(row.analysis_item_id)&&!!seen.add(row.analysis_item_id)).map(row=>({...row,decision_id:row.id})));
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
 const today=new Date().toISOString().slice(0,10);
 const list=useMemo(()=>cards(items,candidates,decisions,today),[items,candidates,decisions,today]);
 const totals=useMemo(()=>summary(list,simulated),[list,simulated]);
 // What the page shows vs what is saved: the Excel only ever contains the saved version, so any difference is said out loud.
 const unsaved=hasUnsavedChanges(list,simulated,latest);
 const decide=async(itemId:string,kind:'rate'|'manual',rate?:Candidate)=>{
  setWorking(true);setError('');
  try{
   const res=await db.rpc('romax_decide_item_price',{p_item_id:itemId,p_kind:kind,p_rate_id:rate?.id??null,p_manual_price:kind==='manual'?(manual[itemId]??'').trim():null,p_reason:(reasons[itemId]??'').trim()||null});
   if(res.error)throw res.error;
   // Remember the resource so the next quote starts from it; a failure here does not undo the decision.
   if(rate)await db.rpc('romax_link_item_resource',{p_item_id:itemId,p_cost_item_id:rate.cost_item_id});
   toast({title:'Precio confirmado',description:'Queda registrado quién lo confirmó y de dónde salió.'});
   await load();
  }catch(e){setError(e instanceof Error?e.message:(e as {message?:string})?.message??'No se pudo confirmar el precio');}
  finally{setWorking(false);}
 };
 const look=async(itemId:string)=>{
  setWorking(true);setError('');
  try{
   const res=await db.rpc('romax_price_candidates',{p_opportunity_id:opportunityId,p_item_id:itemId,p_search:(search[itemId]??'').trim()});
   if(res.error)throw res.error;
   setCandidates(prev=>[...prev.filter(row=>row.analysis_item_id!==itemId),...((res.data??[]) as Candidate[])]);
  }catch(e){setError((e as {message?:string})?.message??'No se pudo buscar en el catálogo');}
  finally{setWorking(false);}
 };
 // The PDF of a version describes the analysis that version was priced from, not the latest one.
 const generatePdf=async(quote:QuoteSnapshot)=>{
  setError('');
  try{
   const res=await db.from('romax_opportunity_analyses').select('requested_service,scope_of_work,missing_information,technical_considerations,risks').eq('organization_id',organizationId).eq('opportunity_id',opportunityId).eq('id',quote.analysis_id).single();
   if(res.error)throw res.error;
   await downloadQuotationPdf(quote,identity,res.data);
  }catch{setError('No se pudo generar el PDF.');}
 };
 const act=async(kind:'save'|'submit'|'approve'|'reject',quote?:QuoteSnapshot)=>{
  setWorking(true);setError('');
  try{
   if(kind==='save'){
    if(!totals.ready)throw new Error(totals.blockers[0]??'Confirma el precio de cada partida.');
    const res=await db.rpc('romax_save_quote_draft_v2',{p_opportunity_id:opportunityId,p_expected_version:latest?.version_number??0,p_simulation:simulated});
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
    {!pricingAccess&&<p role="note" className="rounded-md border p-2 text-sm">Sin acceso a tarifas del catálogo: puedes ingresar los precios a mano, con su motivo. Pide acceso de lectura de costos si necesitas ver tarifas.</p>}
    <div className="space-y-3">
     {list.map((card,i)=><div key={card.item.id} className="space-y-2 rounded-md border p-3" data-testid={'item-'+card.item.id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
       <span className="text-sm font-medium">{i+1}. {card.item.description} · {card.item.quantity??'sin cantidad'} {card.item.unit_code||'und'}</span>
       <span className={'text-xs '+(card.decided?'':'text-destructive')}>{card.decided?`Confirmado: ${ORIGIN_LABEL[card.decided.price_origin]??card.decided.price_origin} · ${money(Number(card.decided.unit_price))}`:card.state==='sin_tarifa'?'Pendiente de precio · sin tarifa en el catálogo':'Pendiente de precio · sin confirmar'}</span>
      </div>
      {card.decided?.reason&&<p className="text-xs text-muted-foreground">Motivo: {card.decided.reason}</p>}
      {!card.quantity_ok&&<p className="text-xs text-destructive">Falta la cantidad en el análisis técnico.</p>}
      {card.offers.map(o=><div key={o.candidate.id} className="grid gap-2 rounded bg-muted/40 p-2 text-sm sm:grid-cols-[1fr_auto]">
       <div><strong>{o.candidate.cost_item_name}</strong> ({o.candidate.cost_item_code}) · v{o.candidate.version_number} · {ORIGIN_LABEL[o.suggestion.origin]}
        <p className="text-xs">{o.suggestion.unit_price?`Precio de venta sugerido: ${money(Number(o.suggestion.unit_price))} sin IGV`:'Sin precio utilizable'}</p>
        {o.suggestion.flags.map(f=><p key={f} className="text-xs text-muted-foreground">⚠ {f}</p>)}</div>
       <Button type="button" size="sm" variant="outline" disabled={working||!o.can_accept||(o.needs_reason&&!(reasons[card.item.id]??'').trim())} onClick={()=>void decide(card.item.id,'rate',o.candidate)}>Aceptar esta tarifa</Button>
      </div>)}
      {pricingAccess&&<div className="flex flex-wrap gap-2"><Input aria-label={'Buscar recurso para '+card.item.description} className="max-w-xs" placeholder="Buscar recurso del catálogo (3+ letras)" value={search[card.item.id]??''} onChange={e=>setSearch(v=>({...v,[card.item.id]:e.target.value}))}/>
       <Button type="button" size="sm" variant="outline" disabled={working||(search[card.item.id]??'').trim().length<3} onClick={()=>void look(card.item.id)}>Buscar</Button></div>}
      <div className="grid gap-2 sm:grid-cols-[130px_1fr_auto]">
       <Input aria-label={'Precio manual '+card.item.description} type="number" min="0" max="999999" step="0.01" placeholder="S/ unidad" value={manual[card.item.id]??''} onChange={e=>setManual(v=>({...v,[card.item.id]:e.target.value}))}/>
       <Input aria-label={'Motivo '+card.item.description} placeholder="Motivo (obligatorio para precio manual o tarifa sin aprobar/vencida)" value={reasons[card.item.id]??''} onChange={e=>setReasons(v=>({...v,[card.item.id]:e.target.value}))}/>
       <Button type="button" size="sm" disabled={working||!card.quantity_ok||!/^\d{1,6}(\.\d{1,2})?$/.test((manual[card.item.id]??'').trim())||!(reasons[card.item.id]??'').trim()} onClick={()=>void decide(card.item.id,'manual')}>Confirmar precio manual</Button>
      </div>
     </div>)}
    </div>
    <div className="rounded-md bg-muted/40 p-3 text-sm">Subtotal: {money(Number(totals.subtotal))} · IGV (18%): {money(Number(totals.igv))} · <strong>Total: {money(Number(totals.total))}</strong>
     {totals.needs_review>0&&<p className="text-xs">⚠ {totals.needs_review} partida(s) usan tarifas sin aprobar o vencidas.</p>}
     {totals.blockers.length>0&&<ul className="mt-1 list-disc pl-4 text-xs text-muted-foreground">{totals.blockers.slice(0,4).map(b=><li key={b}>{b}</li>)}</ul>}</div>
    {unsaved&&<p role="status" className="rounded border border-destructive/50 bg-destructive/10 p-2 text-xs font-medium text-destructive">Hay cambios sin guardar: el total de la pantalla ({money(Number(totals.total))}) no es el de la última versión guardada (V{latest?.version_number}, {money(Number(latest?.total))}). El Excel exporta solo versiones guardadas.</p>}
    <Button type="button" disabled={working||!totals.ready} onClick={()=>void act('save')}>Guardar nueva versión</Button>
    <p className="text-xs text-muted-foreground">Gastos generales, utilidad, movilización u otros importes: agrégalos como partidas del análisis técnico, confirma su precio y guarda la versión. El Excel no permite escribirlos aparte, para que siempre coincida con la versión guardada.</p>
    <p className="text-xs text-muted-foreground">Los precios y totales los recalcula Supabase a partir de lo confirmado; guardar no modifica las versiones técnicas ni envía PDF al cliente.</p>
    </section>
    <section id="romax-panel-history-quotes" aria-label="Versiones económicas y PDF" hidden={activeTab!=='history'} className="space-y-3">
    <h3 className="font-semibold">Versiones económicas, documentos y aprobación</h3>
    {quotes.length===0&&<p className="text-sm">Sin cotizaciones registradas.</p>}
    {quotes.map(row=><div key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
     <div><strong>V{row.version_number}</strong> · {row.is_simulation?'Simulación':'Precio real por revisar'} · {row.quote_status}<p className="text-xs text-muted-foreground">{money(row.total)}</p></div>
     <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" variant="outline" disabled={working} onClick={()=>void generatePdf(row)}>Generar PDF</Button>
      <Button type="button" size="sm" variant="outline" disabled={working} onClick={()=>setExporting(exporting===row.id?null:row.id)}>Exportar Excel</Button>
      {canReview&&!row.is_simulation&&row.quote_status==='draft'&&<Button type="button" size="sm" disabled={working} onClick={()=>void act('submit',row)}>Solicitar aprobación</Button>}
      {canReview&&!row.is_simulation&&row.quote_status==='in_review'&&<>
       <Button type="button" size="sm" disabled={working} onClick={()=>void act('approve',row)}>Aprobar</Button>
       <Button type="button" size="sm" variant="outline" disabled={working} onClick={()=>void act('reject',row)}>Rechazar</Button>
      </>}
     </div>
     {exporting===row.id&&<div className="w-full"><RomaxQuoteExportPanel quote={row as never} identity={identity} itemTypes={Object.fromEntries(items.map(i=>[i.id,i.item_type]))} costAccess={costAccess} warnings={exportWarnings(row,latest,unsaved,totals.total)} onClose={()=>setExporting(null)}/></div>}
    </div>)}
    </section>
   </>}
   {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  </CardContent>
 </Card>;
}
