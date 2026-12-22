// Reuse of earlier work inside the analysis. Pure functions: no data access, no AI, no learning.
//  - rankHistory: which earlier quotations may be related, and WHY (plain reasons a person can check).
//  - classifyLines: what each line of a quotation is (individual price, global price, included detail...), and
//    whether a person has verified it. A suggested type is never a verification.
//  - addHistoricalReference: copies ONE chosen line into an unsaved draft. It appends, never replaces, never
//    copies a quantity or a price, and keeps the origin. The person completes unit and quantity by hand.
import {suggestHistoricalRole,type Role} from './romaxHistoricalRole.ts';
import type {Draft,DraftItem,DocumentOrigin} from './romaxDocumentAnalysis.ts';

export type Source='historico_importado'|'cotizacion_terminada';
export const sourceNames:Record<Source,string>={historico_importado:'Histórico importado de ROMAX',cotizacion_terminada:'Cotización terminada en el sistema'};

export type Header={id:string;source:Source;reference:string|null;title:string;date:string|null;clientId:string|null;siteId:string|null;
 clientName:string|null;siteName:string|null;saleConfirmed:boolean;priceReview:string};
export type Context={clientId:string|null;siteId:string|null;texts:string[];query?:string};
export type Ranked={header:Header;score:number;reasons:string[]};

const stop=new Set('de la el los las un una unos unas y o a en con por para del al se su sus que lo como mas sin sobre entre cambio servicio trabajos trabajo suministro instalacion mantenimiento sede cotizacion solicitud rmx pv mk'.split(' '));
export const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
export function tokens(text:string):string[]{
 const out=new Set<string>();
 for(const w of fold(text).split(/[^a-z0-9]+/)){if(w.length>=4&&!stop.has(w)&&!/^\d+$/.test(w))out.add(w.replace(/(es|s)$/,''));}
 return [...out];
}

export function rankHistory(headers:Header[],ctx:Context,limit=12):Ranked[]{
 const want=new Set(ctx.texts.flatMap(tokens));
 const rawQuery=ctx.query??'';
 // Reference numbers matter in explicit search, but not for related-work scoring.
 const asked=[...new Set([...tokens(rawQuery),...fold(rawQuery).split(/[^a-z0-9]+/).filter(w=>/^\d{3,}$/.test(w))])];
 const out:Ranked[]=[];
 for(const header of headers){
  const own=new Set(tokens([header.title,header.reference??'',header.clientName??'',header.siteName??''].join(' ')));
  const referenceNumbers=fold(header.reference??'').split(/[^a-z0-9]+/).filter(w=>/^\d{3,}$/.test(w));
  const searchTerms=new Set([...own,...referenceNumbers]);
  if(asked.length&&!asked.every(t=>searchTerms.has(t)||[...searchTerms].some(o=>o.includes(t)||t.includes(o))))continue;
  const reasons:string[]=[];let score=0;
  if(ctx.clientId&&header.clientId===ctx.clientId){score+=3;reasons.push('Mismo cliente');}
  if(ctx.siteId&&header.siteId===ctx.siteId){score+=2;reasons.push('Misma sede');}
  const shared=[...own].filter(t=>want.has(t)).sort();
  if(shared.length){score+=Math.min(shared.length,6);reasons.push('Palabras en común: '+shared.slice(0,6).join(', '));}
  if(asked.length){score+=1;reasons.push('Coincide con su búsqueda');}
  if(!reasons.length)continue;
  out.push({header,score,reasons});
 }
 return out.sort((a,b)=>b.score-a.score||(b.header.date??'').localeCompare(a.header.date??'')||a.header.id.localeCompare(b.header.id)).slice(0,limit);
}

export type Line={id:string;section:string;order:number;description:string;unit:string|null;quantity:number|null;unitPrice:number|null;lineTotal:number|null;
 currency:string;note:string|null;extractedStatus:string};
export type Review={id:string;lineId:string;role:Role;state:string;quantity:number|null;unit:string|null;unitPrice:number|null;lineTotal:number|null;at:string};
export type Addable='yes'|'with_warning'|'no';
export type Classified={line:Line;role:Role;verified:boolean;roleBy:'persona'|'sugerida';parentId:string|null;addable:Addable;why:string;
 antecedent:{quantity:number|null;unit:string|null;unitPrice:number|null;lineTotal:number|null;currency:string;verified:boolean}};

export function classifyLines(lines:Line[],reviews:Review[]):Classified[]{
 const latest=new Map<string,Review>();
 for(const r of [...reviews].sort((a,b)=>b.at.localeCompare(a.at)||b.id.localeCompare(a.id)))if(!latest.has(r.lineId))latest.set(r.lineId,r);
 const sorted=[...lines].sort((a,b)=>a.section.localeCompare(b.section)||a.order-b.order);
 const grouped=new Map<string,boolean>();const parentOf=new Map<string,string>();
 const out:Classified[]=[];
 for(const line of sorted){
  const review=latest.get(line.id);
  const asLine={id:line.id,section_kind:line.section,line_order:line.order,description:line.description,unit_label:line.unit,quantity:line.quantity,unit_price:line.unitPrice,
   line_total:line.lineTotal,currency_code:line.currency,source_page:0,source_note:line.note,review_status:line.extractedStatus} as Parameters<typeof suggestHistoricalRole>[0];
  const role=review?.role??suggestHistoricalRole(asLine,grouped.get(line.section)??false);
  const verified=review?.state==='confirmed';
  if(role==='priced_parent'){grouped.set(line.section,true);parentOf.set(line.section,line.id);}
  const parentId=role==='included_detail'?(parentOf.get(line.section)??null):null;
  let addable:Addable='yes',why='';
  if(role==='included_detail'){addable='no';why='Está incluida en una partida global: se agrega la partida global, no esta subactividad.';}
  else if(role==='alternative'){addable='no';why='Es una alternativa no acumulable: no se agrega como partida adicional.';}
  else if(role==='descriptive'){addable='no';why='Solo describe el alcance: no es una partida.';}
  else if(role==='needs_review'||(!verified&&role!=='priced_parent'&&role!=='individually_priced')){addable='with_warning';why='Su tipo requiere revisión: se agrega marcada para completar a mano.';}
  const useOverride=verified&&review;
  out.push({line,role,verified,roleBy:review?'persona':'sugerida',parentId,addable,why,
   antecedent:{quantity:useOverride&&review.quantity!==null?review.quantity:line.quantity,unit:useOverride&&review.unit?review.unit:line.unit,
    unitPrice:useOverride&&review.unitPrice!==null?review.unitPrice:line.unitPrice,lineTotal:useOverride&&review.lineTotal!==null?review.lineTotal:line.lineTotal,
    currency:line.currency,verified:Boolean(useOverride)||line.extractedStatus==='verified'}});
 }
 return out;
}

const itemType=(section:string):DraftItem['item_type']=>section==='service'||section==='material'||section==='equipment'?section:'other';
export type Origin=DocumentOrigin|{type:'historical_quote_line';history_id:string;line_id:string;reference:string|null;title:string;source:Source;line_role:Role;
 role_verified:boolean;confirmed_at:string;antecedent:Classified['antecedent']&{note:'antecedente historico, no vigente'};includes:string[]}
 |{type:'finished_quote_line';quote_version_id:string;analysis_item_id:string;reference:string|null;title:string;source:Source;confirmed_at:string;
 antecedent:{quantity:number|null;unit:string|null;unitPrice:number|null;lineTotal:number|null;currency:string;verified:boolean;note:'antecedente historico, no vigente'};includes:string[]};
export type DraftWithOrigin=Omit<Draft,'items'>&{items:(DraftItem&{source_reference?:Origin|null})[]};

/** Appends one confirmed reference line to the draft. The quantity and the unit stay empty and no price enters. */
export function addHistoricalReference(draft:DraftWithOrigin,pick:{header:Header;chosen:Classified;children:Classified[];confirmedAt:string},max=100):
 {draft:DraftWithOrigin;added:boolean;reason?:string}{
 const {header,chosen,children,confirmedAt}=pick;
 if(chosen.addable==='no')return {draft,added:false,reason:chosen.why};
 if(draft.items.some(i=>i.source_reference&&i.source_reference.type==='historical_quote_line'&&i.source_reference.line_id===chosen.line.id))
  return {draft,added:false,reason:'Esta partida de referencia ya está en el borrador.'};
 if(draft.items.filter(i=>i.description.trim()).length>=max)return {draft,added:false,reason:'El análisis admite como máximo '+max+' partidas.'};
 const includes=children.filter(c=>c.parentId===chosen.line.id).map(c=>c.line.description);
 const spec=['Referencia histórica: '+(header.reference??'sin correlativo')+' — '+header.title+' ('+sourceNames[header.source]+').',
  'Descripción, unidad y cantidad por confirmar para este trabajo; no se copiaron del antecedente.',
  chosen.addable==='with_warning'?'El historial no confirma el tipo de esta línea: requiere revisión.':'',
  includes.length?'La partida histórica incluía: '+includes.join('; ')+'.':''].filter(Boolean).join('\n');
 const item:DraftItem&{source_reference:Origin}={item_type:itemType(chosen.line.section),description:chosen.line.description,quantity:'',unit_code:'',technical_specification:spec,
  suggested_cost_item_id:'',source_reference:{type:'historical_quote_line',history_id:header.id,line_id:chosen.line.id,reference:header.reference,title:header.title,
   source:header.source,line_role:chosen.role,role_verified:chosen.verified,confirmed_at:confirmedAt,antecedent:{...chosen.antecedent,note:'antecedente historico, no vigente'},includes}};
 const base=draft.items.filter(i=>i.description.trim());
 return {draft:{...draft,items:[...base,item]},added:true};
}

/** Lines of a finished quotation chosen as reference (their prices are antecedents too, never current prices). */
export type FinishedLine={analysis_item_id:string;description:string;quantity:number|string|null;unit_code:string|null;unit_price:number|string|null;line_total:number|string|null;
 technical_specification?:string|null;price_origin?:string|null};
export function finishedLines(lines:unknown):Line[]{
 if(!Array.isArray(lines))return [];
 const num=(v:unknown)=>v===null||v===undefined||v===''||Number.isNaN(Number(v))?null:Number(v);
 return (lines as FinishedLine[]).filter(l=>l&&typeof l.analysis_item_id==='string'&&typeof l.description==='string').map((l,i)=>({
  id:l.analysis_item_id,section:'other',order:i+1,description:l.description,unit:l.unit_code??null,quantity:num(l.quantity),unitPrice:num(l.unit_price),
  lineTotal:num(l.line_total),currency:'PEN',note:null,extractedStatus:'verified'}));
}
export function addFinishedReference(draft:DraftWithOrigin,pick:{header:Header;versionId:string;line:Line;confirmedAt:string},max=100):{draft:DraftWithOrigin;added:boolean;reason?:string}{
 const {header,versionId,line,confirmedAt}=pick;
 if(draft.items.some(i=>i.source_reference&&i.source_reference.type==='finished_quote_line'&&i.source_reference.quote_version_id===versionId&&i.source_reference.analysis_item_id===line.id))
  return {draft,added:false,reason:'Esta partida de referencia ya está en el borrador.'};
 if(draft.items.filter(i=>i.description.trim()).length>=max)return {draft,added:false,reason:'El análisis admite como máximo '+max+' partidas.'};
 const item:DraftItem&{source_reference:Origin}={item_type:'other',description:line.description,quantity:'',unit_code:'',suggested_cost_item_id:'',
  technical_specification:'Referencia: cotización terminada '+(header.reference??header.title)+' ('+sourceNames.cotizacion_terminada+').\nDescripción, unidad y cantidad por confirmar para este trabajo; no se copiaron del antecedente.',
  source_reference:{type:'finished_quote_line',quote_version_id:versionId,analysis_item_id:line.id,reference:header.reference,title:header.title,source:'cotizacion_terminada',confirmed_at:confirmedAt,
   antecedent:{quantity:line.quantity,unit:line.unit,unitPrice:line.unitPrice,lineTotal:line.lineTotal,currency:line.currency,verified:true,note:'antecedente historico, no vigente'},includes:[]}};
 return {draft:{...draft,items:[...draft.items.filter(i=>i.description.trim()),item]},added:true};
}
