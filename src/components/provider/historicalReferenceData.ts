// Reads for the reference search. Read only, with the viewer's own session: row security keeps every
// organization apart. Nothing here writes, and the finished-quotation part is skipped when its table is not installed.
import type {Header,Line,Review} from './romaxHistoricalReference.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db=any;
const num=(v:unknown)=>v===null||v===undefined?null:Number(v);

export async function loadHeaders(db:Db,org:string):Promise<{headers:Header[];notes:string[]}>{
 const notes:string[]=[];
 const [hist,sales]=await Promise.all([
  db.from('commercial_quote_history').select('id,reference_document,reference_filename,service_title,proposal_date,commercial_client_id,commercial_site_id,source_client_name,source_site_name,price_review')
   .eq('organization_id',org).order('proposal_date',{ascending:false}).limit(300),
  db.from('commercial_quote_sale_confirmations').select('history_id').eq('organization_id',org).limit(1000),
 ]);
 if(hist.error)throw new Error('history');
 const confirmed=new Set<string>(((sales.data??[]) as {history_id:string}[]).map(s=>s.history_id));
 const headers:Header[]=((hist.data??[]) as Record<string,string|null>[]).map(h=>({id:h.id as string,source:'historico_importado',reference:h.reference_document??h.reference_filename,
  title:h.service_title??'',date:h.proposal_date,clientId:h.commercial_client_id,siteId:h.commercial_site_id,clientName:h.source_client_name,siteName:h.source_site_name,
  saleConfirmed:confirmed.has(h.id as string),priceReview:h.price_review??'pending'}));
 // Finished quotations a person decided to offer as references. Not installed yet: the search simply has no such part.
 const dec=await db.from('romax_quote_reference_current').select('quote_version_id').eq('organization_id',org).eq('decision','include').limit(200);
 if(!dec.error&&dec.data?.length){
  const ids=(dec.data as {quote_version_id:string}[]).map(d=>d.quote_version_id);
  const versions=await db.from('romax_opportunity_quote_versions').select('id,opportunity_id,version_number,created_at').eq('organization_id',org).in('id',ids);
  const opps=await db.from('romax_opportunities').select('id,subject,commercial_client_id,commercial_site_id').eq('organization_id',org)
   .in('id',[...new Set(((versions.data??[]) as {opportunity_id:string}[]).map(v=>v.opportunity_id))]);
  const byOpp=new Map<string,Record<string,string|null>>(((opps.data??[]) as Record<string,string|null>[]).map(o=>[o.id as string,o]));
  for(const v of (versions.data??[]) as {id:string;opportunity_id:string;version_number:number;created_at:string}[]){
   const o=byOpp.get(v.opportunity_id);
   headers.push({id:v.id,source:'cotizacion_terminada',reference:'Versión '+v.version_number,title:o?.subject??'Cotización terminada',date:v.created_at.slice(0,10),
    clientId:o?.commercial_client_id??null,siteId:o?.commercial_site_id??null,clientName:null,siteName:null,saleConfirmed:false,priceReview:'verified'});
  }
 }else if(dec.error)notes.push('Las cotizaciones terminadas todavía no están disponibles como referencia.');
 return {headers,notes};
}

export async function loadHistoryLines(db:Db,org:string,historyId:string):Promise<{lines:Line[];reviews:Review[]}>{
 const [l,r]=await Promise.all([
  db.from('commercial_quote_history_line_items').select('id,section_kind,line_order,description,unit_label,quantity,unit_price,line_total,currency_code,source_note,review_status')
   .eq('organization_id',org).eq('history_id',historyId).order('section_kind').order('line_order'),
  db.from('commercial_quote_line_reviews').select('id,line_id,line_role,review_state,quantity_override,unit_override,unit_price_override,line_total_override,reviewed_at')
   .eq('organization_id',org).eq('history_id',historyId),
 ]);
 if(l.error||r.error)throw new Error('lines');
 return {lines:((l.data??[]) as Record<string,unknown>[]).map(x=>({id:x.id as string,section:x.section_kind as string,order:x.line_order as number,description:x.description as string,
   unit:(x.unit_label as string|null)??null,quantity:num(x.quantity),unitPrice:num(x.unit_price),lineTotal:num(x.line_total),currency:(x.currency_code as string)??'PEN',
   note:(x.source_note as string|null)??null,extractedStatus:x.review_status as string})),
  reviews:((r.data??[]) as Record<string,unknown>[]).map(x=>({id:x.id as string,lineId:x.line_id as string,role:x.line_role as Review['role'],state:x.review_state as string,
   quantity:num(x.quantity_override),unit:(x.unit_override as string|null)??null,unitPrice:num(x.unit_price_override),lineTotal:num(x.line_total_override),at:x.reviewed_at as string}))};
}

export async function loadFinishedLines(db:Db,org:string,versionId:string):Promise<unknown>{
 const q=await db.from('romax_opportunity_quote_versions').select('lines').eq('organization_id',org).eq('id',versionId).maybeSingle();
 if(q.error)throw new Error('lines');
 return q.data?.lines??[];
}
