// Prepares a quotation draft for human review from a technical analysis and the cost catalogue.
// Pure functions, no I/O. Rules:
//  - No amount is ever invented. A line without a usable rate and without a person's decision has no price.
//  - A catalogue rate is only a suggestion: it counts in the totals once a person accepts it.
//  - Rates that are not approved, expired, in draft or in another unit are labelled, never hidden.
//  - Sale price from a cost follows the workbook formulas verified in ECO-00A (FII markup, IGV removed once).

export type Rate={id:string;cost_item_id:string;status:string;unit_code:string;currency_code:string;
 unit_cost_original:number|string|null;unit_cost_pen:number|string|null;tax_treatment:string;valid_until:string|null;version_number?:number};
export type Item={id:string;item_type:string;description:string;quantity:number|string|null;unit_code:string|null;suggested_cost_item_id:string|null};
export type Decision={kind:'accept_rate'}|{kind:'manual';unit_price:string};
export type Origin='manual'|'catalogo_aprobado'|'catalogo_por_revisar'|'catalogo_vencido'|'catalogo_borrador'|'sin_precio';
export type Suggestion={rate_id:string;origin:Origin;unit_price:string|null;flags:string[]};
export type Line={item_id:string;section:string;description:string;quantity:string|null;unit:string|null;
 suggestion:Suggestion|null;unit_price:string|null;origin:Origin;needs_review:boolean;flags:string[];line_total:string|null};
export type Draft={lines:Line[];subtotal:string;igv:string;total:string;priced:number;missing:number;needs_review:number;complete:boolean};

const S=10n**9n; // exact decimal scale
const half=(n:bigint,d:bigint)=>(2n*n+d)/(2n*d); // positive values, half up like the workbook
export function parse(v:number|string|null|undefined):bigint|null{
 if(v===null||v===undefined||v==='')return null;
 const t=String(v).trim(),m=/^(\d{1,12})(?:\.(\d{1,9}))?$/.exec(t);
 if(!m)return null;
 return BigInt(m[1])*S+BigInt((m[2]??'').padEnd(9,'0'));
}
export const fmt=(cents:bigint)=>`${cents/100n}.${String(cents%100n).padStart(2,'0')}`;
const centsOf=(v:string)=>{const m=/^(\d+)\.(\d{2})$/.exec(v);return m?BigInt(m[1])*100n+BigInt(m[2]):0n};

/** Standard FII by the cost rounded to cents: <500 30%, 500..<1000 20%, >=1000 15%. Null below 0.01. */
export function standardFii(cost:bigint|null):bigint|null{
 if(cost===null||cost<S/100n)return null;
 const rounded=half(cost*100n,S);
 return rounded>=100000n?15n:rounded>=50000n?20n:30n;
}
/** Sale price without IGV in cents: round(round(cost*(1+FII),2)/1.18,2). Cost includes IGV; it is only removed. */
export function salePriceWithoutIgv(cost:bigint|null):{with_igv:bigint;without_igv:bigint}|null{
 const fii=standardFii(cost);
 if(fii===null||cost===null)return null;
 const with_igv=half(cost*100n*(100n+fii),S*100n);
 return {with_igv,without_igv:half(with_igv*100n,118n)};
}

export const sectionOf=(type:string)=>type==='labor'?'3. MANO DE OBRA':type==='material'||type==='equipment'?'2. SUMINISTRO':'1. SERVICIOS Y TRABAJOS';
const sameUnit=(a:string|null,b:string)=>(a??'').trim().toUpperCase().replace(/^ML$/,'M')===b.trim().toUpperCase().replace(/^ML$/,'M');
const rank:Record<Origin,number>={catalogo_aprobado:0,catalogo_por_revisar:1,catalogo_vencido:2,catalogo_borrador:3,manual:9,sin_precio:9};

/** Best catalogue rate for one item, or null when there is none to show. */
export function suggest(item:Item,rates:Rate[],today:string):Suggestion|null{
 if(!item.suggested_cost_item_id)return null;
 const found:{s:Suggestion;version:number}[]=[];
 for(const r of rates){
  if(r.cost_item_id!==item.suggested_cost_item_id||r.status==='rejected'||r.status==='archived')continue;
  const flags:string[]=[],expired=!!r.valid_until&&r.valid_until<today;
  const origin:Origin=r.status==='approved'?(expired?'catalogo_vencido':'catalogo_aprobado'):r.status==='pending_review'?(expired?'catalogo_vencido':'catalogo_por_revisar'):'catalogo_borrador';
  if(r.status!=='approved')flags.push(r.status==='draft'?'Antecedente: no es un precio vigente':'Tarifa sin aprobar');
  if(expired)flags.push('Tarifa vencida el '+r.valid_until);
  let price:string|null=null;
  if(!sameUnit(item.unit_code,r.unit_code))flags.push(`Unidad distinta: la partida usa ${item.unit_code??'—'} y la tarifa ${r.unit_code}`);
  else if(r.currency_code!=='PEN'||r.unit_cost_pen===null)flags.push('Tarifa en otra moneda o sin costo en soles');
  else if(r.tax_treatment!=='inclusive')flags.push('Tarifa sin IGV definido');
  else{const p=salePriceWithoutIgv(parse(r.unit_cost_pen));if(p)price=fmt(p.without_igv);else flags.push('Costo no válido');}
  if(origin==='catalogo_borrador')price=null;
  found.push({s:{rate_id:r.id,origin,unit_price:price,flags},version:r.version_number??0});
 }
 // Usable price first, then approved > pending > expired > draft, then the newest version.
 found.sort((x,y)=>Number(y.s.unit_price!==null)-Number(x.s.unit_price!==null)||rank[x.s.origin]-rank[y.s.origin]||y.version-x.version);
 return found[0]?.s??null;
}

export function build(items:Item[],rates:Rate[],decisions:Record<string,Decision|undefined>,today:string):Draft{
 const lines:Line[]=items.map(item=>{
  const q=parse(item.quantity),quantity=q!==null&&q>0n?String(item.quantity):null;
  const flags:string[]=[];if(quantity===null)flags.push('Falta la cantidad');
  const suggestion=suggest(item,rates,today),d=decisions[item.id];
  let unit_price:string|null=null,origin:Origin='sin_precio',needs_review=false;
  if(d?.kind==='manual'){
   const m=/^(\d{1,6})(\.\d{1,2})?$/.test(d.unit_price)&&centsOf(d.unit_price.includes('.')?d.unit_price.padEnd(d.unit_price.indexOf('.')+3,'0'):d.unit_price+'.00')>0n;
   if(m){const t=d.unit_price.includes('.')?d.unit_price.padEnd(d.unit_price.indexOf('.')+3,'0'):d.unit_price+'.00';unit_price=t;origin='manual';}
   else flags.push('Precio ingresado no válido');
  }else if(d?.kind==='accept_rate'){
   if(suggestion?.unit_price){unit_price=suggestion.unit_price;origin=suggestion.origin;needs_review=suggestion.origin!=='catalogo_aprobado';}
   else flags.push('La tarifa sugerida no tiene un precio utilizable');
  }
  if(unit_price===null){if(!suggestion)flags.push('Sin tarifa en el catálogo: ingresar el precio');else if(suggestion.unit_price)flags.push('Precio sugerido por aceptar o corregir');else flags.push('La tarifa no se puede usar: ingresar el precio');}
  if(origin!=='manual'&&origin!=='sin_precio'&&suggestion)flags.push(...suggestion.flags);
  const line_total=unit_price!==null&&quantity!==null?fmt(half(centsOf(unit_price)*(parse(quantity) as bigint),S)):null;
  return {item_id:item.id,section:sectionOf(item.item_type),description:item.description,quantity,unit:item.unit_code,suggestion,unit_price,origin,needs_review,flags,line_total};
 });
 const sub=lines.reduce((a,l)=>a+(l.line_total?centsOf(l.line_total):0n),0n),igv=half(sub*18n,100n);
 const priced=lines.filter(l=>l.line_total!==null).length;
 return {lines,subtotal:fmt(sub),igv:fmt(igv),total:fmt(sub+igv),priced,missing:lines.length-priced,
  needs_review:lines.filter(l=>l.needs_review).length,complete:lines.length>0&&priced===lines.length};
}

// ---- Screen model: what the page shows for each item, from the server's candidates and decisions ----
export type Candidate=Rate&{analysis_item_id?:string;cost_item_code:string;cost_item_name:string;linked:boolean;expired:boolean};
export type Decided={decision_id:string;analysis_item_id:string;price_origin:string;unit_price:number|string;reason:string|null;rate_id:string|null};
export type Offer={candidate:Candidate;suggestion:Suggestion;needs_reason:boolean;can_accept:boolean};
export type Card={item:Item;offers:Offer[];decided:Decided|null;state:'confirmado'|'sin_confirmar'|'sin_tarifa';quantity_ok:boolean};
export const ORIGIN_LABEL:Record<string,string>={manual:'Precio ingresado por una persona',catalogo_aprobado:'Tarifa aprobada',
 catalogo_por_revisar:'Tarifa por revisar (sin aprobar)',catalogo_vencido:'Tarifa vencida',catalogo_borrador:'Antecedente en borrador (sin precio)',sin_precio:'Sin precio'};

/** One card per item. Offers are only suggestions: nothing is priced until a decision exists. */
export function cards(items:Item[],candidates:Candidate[],latestDecisions:Decided[],today:string):Card[]{
 const byItem=new Map(latestDecisions.map(x=>[x.analysis_item_id,x]));
 return items.map(item=>{
  const q=parse(item.quantity),quantity_ok=q!==null&&q>0n;
  const offers=candidates.filter(c=>c.analysis_item_id===item.id).map(candidate=>{
   const suggestion=suggest({...item,suggested_cost_item_id:candidate.cost_item_id},[candidate],today) as Suggestion;
   return {candidate,suggestion,needs_reason:suggestion.origin!=='catalogo_aprobado',
    can_accept:quantity_ok&&suggestion.unit_price!==null&&suggestion.origin!=='catalogo_borrador'};
  });
  const decided=byItem.get(item.id)??null;
  return {item,offers,decided,quantity_ok,state:decided?'confirmado':offers.length?'sin_confirmar':'sin_tarifa'} as Card;
 });
}

/** Totals only from confirmed prices; says exactly what still blocks saving. */
export function summary(list:Card[],simulation:boolean){
 let sub=0n,needs_review=0;const blockers:string[]=[];
 for(const c of list){
  if(!c.quantity_ok)blockers.push(`Falta la cantidad en: ${c.item.description}`);
  if(!c.decided){blockers.push(`Falta confirmar el precio de: ${c.item.description}`);continue;}
  const price=parse(c.decided.unit_price),q=parse(c.item.quantity);
  if(price!==null&&q!==null)sub+=half(half(price*100n,S)*q,S);
  if(c.decided.price_origin==='catalogo_por_revisar'||c.decided.price_origin==='catalogo_vencido')needs_review++;
 }
 if(!simulation&&needs_review>0)blockers.push('Hay tarifas sin aprobar o vencidas: guarda como simulación o aprueba las tarifas');
 const igv=half(sub*18n,100n);
 return {subtotal:fmt(sub),igv:fmt(igv),total:fmt(sub+igv),needs_review,blockers,ready:blockers.length===0&&list.length>0};
}

// ---- Traceability between the page and the saved versions (the Excel only ever holds a saved version) ----
type SavedLike={id:string;version_number:number;is_simulation:boolean;total:number|string|null;lines?:{analysis_item_id:string;quantity:number|string;unit_price:number|string}[]};
const moneyPen=(n:number)=>new Intl.NumberFormat('es-PE',{style:'currency',currency:'PEN'}).format(n);
/** True when the confirmed prices/quantities on screen (or the simulation flag) differ from the latest saved version. */
export function hasUnsavedChanges(list:Card[],simulated:boolean,latest:SavedLike|undefined):boolean{
 if(!latest)return false;
 const screen=list.filter(c=>c.decided).map(c=>[c.item.id,Number(c.item.quantity),Number(c.decided!.unit_price)].join('|')).sort().join(';');
 const saved=(latest.lines??[]).map(l=>[l.analysis_item_id,Number(l.quantity),Number(l.unit_price)].join('|')).sort().join(';');
 return screen!==saved||simulated!==latest.is_simulation;
}
/** What the export screen must say so nobody sends an Excel that is not the version they think it is. */
export function exportWarnings(row:SavedLike,latest:SavedLike|undefined,unsaved:boolean,screenTotal:string):string[]{
 const out:string[]=[];
 if(latest&&row.id!==latest.id)out.push(`V${row.version_number} no es la versión más reciente (V${latest.version_number}). Este Excel refleja V${row.version_number}.`);
 if(unsaved&&latest)out.push(`Hay cambios sin guardar en la pantalla (total ${moneyPen(Number(screenTotal))} frente a ${moneyPen(Number(latest.total))} de V${latest.version_number}). El Excel solo contiene lo guardado en V${row.version_number}: guarda una nueva versión y exporta esa.`);
 return out;
}
