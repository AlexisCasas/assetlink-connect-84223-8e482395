// Detailed quotation format, two separate outputs from ONE validated draft:
//  - the CLIENT proposal: service description, security, clarifications, totals by category, sale conditions.
//    Plain values only: one visible sheet, no formulas, no unit costs, no margins, no origin of any price.
//  - the INTERNAL detail for ROMAX: labour, equipment, tools, materials, mobilization, overheads and profit,
//    with the cost basis kept in the saved line, margins and where each price came from.
// Rules shared with romaxQuoteExport.ts (whose validation it reuses): quantities, prices and totals are the
// saved version's; nothing is invented; a concept with no amount stays PENDIENTE and is not added to the total.
// Traceability: the Excel is ALWAYS the saved version, to the cent. No amount can be typed on the export screen;
// overheads, profit, mobilization and so on become partidas of the analysis and go through "Guardar nueva versión".
import {buildModel,PENDING,type ExportInput,type ExtraConcept,type LineLike,type Model} from './romaxQuoteExport.ts';

export type CategoryKey='mo'|'eq'|'he'|'ma'|'mv'|'sv'|'gu';
export const CATEGORIES:{key:CategoryKey;title:string;client:ClientGroup|'markup'}[]=[
 {key:'mo',title:'Mano de obra',client:'mo'},
 {key:'eq',title:'Equipos y maquinaria',client:'eh'},
 {key:'he',title:'Herramientas',client:'eh'},
 {key:'ma',title:'Materiales y consumibles',client:'ma'},
 {key:'mv',title:'Movilización y desmovilización',client:'mv'},
 {key:'sv',title:'Servicios y otros',client:'sv'},
 {key:'gu',title:'Gastos generales y utilidad',client:'markup'}];
export type ClientGroup='mo'|'eh'|'ma'|'mv'|'sv';
export const CLIENT_GROUPS:{key:ClientGroup;title:string}[]=[
 {key:'mo',title:'Mano de obra'},{key:'eh',title:'Equipos y herramientas'},{key:'ma',title:'Materiales y consumibles'},
 {key:'mv',title:'Movilización y desmovilización'},{key:'sv',title:'Servicios y otros'}];
/** Proposal only; ROMAX has not confirmed this mapping, and a person can change each item. */
export const proposeCategory=(itemType:string,description=''):CategoryKey=>
 /gastos\s+generales|utilidad/i.test(description)?'gu':itemType==='labor'?'mo':itemType==='equipment'?'eq':itemType==='material'?'ma':itemType==='mobilization'?'mv':'sv';
const EXTRA_CATEGORY:Record<string,CategoryKey|'markup'>={mov:'mv',pru:'sv',ent:'sv',gg:'markup',uti:'markup'};

/** `markupIncluded`: the line prices already carry overheads and profit, so no amount may be added for them again. */
export type DetailedInput=Omit<ExportInput,'sections'>&{categories:Record<string,CategoryKey|undefined>;markupIncluded:boolean;generatedOn:string;
 /** ids of pending concepts a person marked «no aplica / ya está en las partidas»; they stop being PENDIENTE, they never add an amount */
 notApplicable?:string[]};
type CostedLine=LineLike&{price_origin?:string|null;needs_review?:boolean|null;price_rate?:{unit_cost_pen?:string|number|null}|null};

export type DLine={category:CategoryKey;description:string;unit:string;quantity:number;unit_price:number;total:number;
 cost_unit_with_igv:number|null;cost_total_without_igv:number|null;margin:number|null;origin:string;needs_review:boolean};
export type DExtra={label:string;category:CategoryKey|'markup';amount:null};
export const INCLUDED='Incluidos en las partidas';
export type ClientRow={group:ClientGroup|'markup';title:string;amount:number|typeof PENDING|typeof INCLUDED};
export type Detailed={base:Model;lines:DLine[];extras:DExtra[];client:ClientRow[];
 perCategory:Record<CategoryKey,number>;subtotal:number;igv:number;total:number;pending:string[]};

const ORIGINS:Record<string,string>={manual:'Precio ingresado por una persona',catalogo_aprobado:'Tarifa aprobada',catalogo_por_revisar:'Tarifa por revisar (sin aprobar)',
 catalogo_vencido:'Tarifa vencida',catalogo_borrador:'Antecedente en borrador (sin precio)',sin_precio:'Sin precio'};

const cents=(v:number|string):bigint=>{
 const m=/^(-?)(\d+)(?:\.(\d{1,9}))?$/.exec(String(v).trim());
 if(!m)throw new Error('Importe no válido en el borrador');
 const c=(BigInt(m[2])*1000000000n+BigInt((m[3]??'').padEnd(9,'0'))+5000000n)/10000000n;return m[1]?-c:c;
};
const num=(c:bigint)=>Number(c)/100;
const half=(n:bigint,d:bigint)=>(2n*n+d)/(2n*d);

export function buildDetailed(input:DetailedInput):Detailed{
 const {categories,markupIncluded,...rest}=input;
 // Nothing outside the saved version may change the total: a typed amount is refused, never summed.
 if(input.extras.some(e=>e.amount!==null&&e.amount.trim()!==''))
  throw new Error('Los importes que no están en la versión guardada no se escriben en el Excel: agrégalos como partidas del análisis y guarda una nueva versión.');
 // Same checks as the old export: lines add up to the draft's subtotal, IGV and total.
 const base=buildModel({...rest,sections:{},extras:[]} as ExportInput);
 const lines:DLine[]=[];const per:Record<CategoryKey,bigint>={mo:0n,eq:0n,he:0n,ma:0n,mv:0n,sv:0n,gu:0n};
 (input.quote.lines as CostedLine[]).forEach(l=>{
  const category=categories[l.analysis_item_id]??proposeCategory(input.itemTypes[l.analysis_item_id]??'service',String(l.description));
  const q=cents(l.quantity),total=cents(l.line_total);
  const costRaw=l.price_rate?.unit_cost_pen;
  const cost=costRaw===undefined||costRaw===null||String(costRaw).trim()===''?null:cents(costRaw);
  const costNet=cost===null?null:half(q*cost,118n);   // the tariff cost includes IGV; the price does not
  per[category]+=total;
  lines.push({category,description:String(l.description),unit:l.unit_code||'und',quantity:Number(l.quantity),unit_price:num(cents(l.unit_price)),total:num(total),
   cost_unit_with_igv:cost===null?null:num(cost),cost_total_without_igv:costNet===null?null:num(costNet),margin:costNet===null?null:num(total-costNet),
   origin:ORIGINS[String(l.price_origin??'')]??PENDING,needs_review:l.needs_review===true});
 });
 if(markupIncluded&&per.gu>0n)throw new Error('Gastos generales y utilidad ya están incluidos en las partidas: no se pueden sumar otra vez.');
 const na=new Set(input.notApplicable??[]);const extras:DExtra[]=[];const pending:string[]=[];
 input.extras.forEach((e:ExtraConcept)=>{
  const category=EXTRA_CATEGORY[e.id]??'sv';
  const covered=na.has(e.id)||(category==='markup'?markupIncluded||per.gu>0n:category==='mv'&&per.mv>0n);
  if(covered)return;
  pending.push(e.label);extras.push({label:e.label,category,amount:null});
 });
 const subtotal=base.subtotal,igv=base.igv,total=base.total;
 const sum=Object.values(per).reduce((a,b)=>a+b,0n);
 if(num(sum)!==subtotal)throw new Error('El detalle no es coherente: las categorías no suman el total.');
 // What the client sees: five groups plus, if the markup is shown, one row for overheads and profit.
 const groupCents:Record<ClientGroup,bigint>={mo:0n,eh:0n,ma:0n,mv:0n,sv:0n};
 CATEGORIES.forEach(c=>{if(c.client!=='markup')groupCents[c.client]+=per[c.key];});
 const client:ClientRow[]=[];
 CLIENT_GROUPS.forEach(g=>{
  const hasItems=lines.some(l=>CATEGORIES.find(c=>c.key===l.category)!.client===g.key);
  const pendingHere=extras.some(x=>x.category!=='markup'&&CATEGORIES.find(c=>c.key===x.category)!.client===g.key);
  if(g.key==='mv'||hasItems||groupCents[g.key]>0n)
   client.push({group:g.key,title:g.title,amount:(groupCents[g.key]===0n&&(pendingHere||!hasItems))?PENDING:num(groupCents[g.key])});
 });
 client.push({group:'markup',title:'Gastos generales y utilidad',amount:markupIncluded?INCLUDED:per.gu>0n?num(per.gu):PENDING});
 const shown=client.reduce((a,r)=>a+(typeof r.amount==='number'?cents(r.amount):0n),0n);
 if(num(shown)!==subtotal)throw new Error('El detalle no es coherente: el resumen no suma el total.');
 const perCategory=Object.fromEntries(Object.entries(per).map(([k,v])=>[k,num(v)])) as Record<CategoryKey,number>;
 return {base,lines,extras,client,perCategory,subtotal,igv,total,pending};
}

const MONEY='"S/ "#,##0.00';
const loadExcel=async()=>{const mod=await import('exceljs');return ((mod as unknown as {default?:unknown}).default??mod) as typeof import('exceljs');};
const meta=(wb:import('exceljs').Workbook,on:string)=>{wb.creator='ROMAX';wb.lastModifiedBy='ROMAX';wb.created=new Date(on);wb.modified=new Date(on);};
/** Short, non-sensitive link between the file and the saved version it came from. */
export const traceText=(d:Detailed,input:DetailedInput)=>`Versión guardada V${d.base.version}${input.quote.id?' · '+String(input.quote.id).slice(0,8):''} · total con IGV S/ ${d.total.toFixed(2)}`;

/** CLIENT workbook: one visible sheet, plain values. Nothing here can be used to recover a cost or a margin. */
export async function toClientXlsx(d:Detailed,input:DetailedInput):Promise<Uint8Array>{
 const ExcelJS=await loadExcel();const wb=new ExcelJS.Workbook();meta(wb,input.generatedOn);
 wb.subject='Versión '+d.base.version;   // the client file never carries the internal version id; the internal detail and the system keep it
 const ws=wb.addWorksheet('Propuesta',{pageSetup:{orientation:'portrait',fitToPage:true,fitToWidth:1,fitToHeight:0}});
 ws.columns=[{width:3},{width:34},{width:46},{width:10},{width:12},{width:18}];
 const bold={bold:true};const fill=(argb:string)=>({type:'pattern' as const,pattern:'solid' as const,fgColor:{argb}});
 const line=(cells:(string|number|null)[],o:{b?:boolean;f?:string;wrap?:boolean}={})=>{
  const r=ws.addRow([null,...cells]);r.eachCell({includeEmpty:false},c=>{if(o.b)c.font=bold;if(o.f)c.fill=fill(o.f);if(o.wrap)c.alignment={wrapText:true,vertical:'top'};});return r;};
 const wide=(text:string,o:{b?:boolean;f?:string;h?:number}={})=>{const r=line([text],{...o,wrap:true});ws.mergeCells(`B${r.number}:F${r.number}`);if(o.h)r.height=o.h;return r;};
 const t=line(['COTIZACIÓN DE SERVICIOS']);t.getCell(2).font={bold:true,size:16};
 line(['Propuesta para el cliente']);
 d.base.banner.forEach(b=>{const r=wide(b,{b:true,f:'FFFFF2DC'});r.getCell(2).font={bold:true,color:{argb:'FF9C2B1E'}};});
 line([`Versión ${d.base.version}`]);
 ws.addRow([]);
 [['Cliente',input.identity.client],['Sede',input.identity.site],['Referencia',input.identity.reference],['Servicio',input.identity.service]].forEach(([a,b])=>{
  const r=line([a,b]);r.getCell(2).font=bold;ws.mergeCells(`C${r.number}:F${r.number}`);});
 ws.addRow([]);
 wide('1. DESCRIPCIÓN DEL SERVICIO',{b:true,f:'FFD9E5EF'});
 line(['Actividad o requerimiento','Descripción','Unidad','Cantidad'],{b:true,f:'FFEAF2F8'});
 d.lines.filter(l=>l.category!=='gu').forEach(l=>{const r=line([CATEGORIES.find(c=>c.key===l.category)!.title,l.description,l.unit,l.quantity],{wrap:true});r.getCell(5).alignment={horizontal:'right'};});
 ws.addRow([]);
 wide('2. CONSIDERACIONES DE SEGURIDAD',{b:true,f:'FFD9E5EF'});
 (input.notes.security.length?input.notes.security:[PENDING]).forEach(x=>wide(x,{h:30}));
 ws.addRow([]);
 wide('3. ACLARACIONES TÉCNICAS',{b:true,f:'FFD9E5EF'});
 (input.notes.clarifications.length?input.notes.clarifications:[PENDING]).forEach(x=>wide(x));
 ws.addRow([]);
 wide('4. TOTAL COSTOS POR EL SERVICIO',{b:true,f:'FFD9E5EF'});
 d.client.forEach(r=>{const row=line([r.title,null,null,null,r.amount]);ws.mergeCells(`B${row.number}:E${row.number}`);const c=row.getCell(6);
  if(typeof r.amount==='string'){c.font={italic:true,color:r.amount===PENDING?{argb:'FF9C2B1E'}:undefined};c.alignment={horizontal:'right'};}else c.numFmt=MONEY;});
 [['Total sin IGV',d.subtotal,true],['IGV (18 %)',d.igv,false],['Total con IGV',d.total,true]].forEach(([a,v,b])=>{
  const row=line([a as string,null,null,null,v as number],{b:b as boolean});ws.mergeCells(`B${row.number}:E${row.number}`);row.getCell(6).numFmt=MONEY;});
 if(d.pending.length)wide('El total no incluye los conceptos marcados como PENDIENTE.');
 ws.addRow([]);
 wide('5. CONDICIONES DE VENTA',{b:true,f:'FFD9E5EF'});
 [['Precios','No incluyen IGV'],['Validez de la oferta',input.notes.validity||PENDING],['Forma de pago',input.notes.payment||PENDING],['Tiempo de entrega',input.notes.delivery||PENDING]]
  .forEach(([a,b])=>{const r=line([a,b]);r.getCell(2).font=bold;ws.mergeCells(`C${r.number}:F${r.number}`);});
 return new Uint8Array(await wb.xlsx.writeBuffer() as ArrayBuffer);
}

/** INTERNAL workbook for ROMAX only. Subtotals are formulas with their results; it says so on every page. */
export async function toInternalXlsx(d:Detailed,input:DetailedInput):Promise<Uint8Array>{
 const ExcelJS=await loadExcel();const wb=new ExcelJS.Workbook();meta(wb,input.generatedOn);
 const ws=wb.addWorksheet('Detalle interno',{pageSetup:{orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0}});
 ws.columns=[{width:3},{width:30},{width:42},{width:9},{width:10},{width:15},{width:16},{width:16},{width:16},{width:16},{width:34}];
 ws.headerFooter={oddHeader:'&CCONTIENE COSTOS INTERNOS - NO ENVIAR AL CLIENTE'};
 const bold={bold:true};const fill=(argb:string)=>({type:'pattern' as const,pattern:'solid' as const,fgColor:{argb}});
 const row=(cells:(string|number|{formula:string;result:number}|null)[],o:{b?:boolean;f?:string}={})=>{
  const r=ws.addRow([null,...cells]);r.eachCell({includeEmpty:false},c=>{if(o.b)c.font=bold;if(o.f)c.fill=fill(o.f);});return r;};
 const t=row(['DETALLE INTERNO DE COSTOS']);t.getCell(2).font={bold:true,size:16};
 const w=row(['CONTIENE COSTOS Y MÁRGENES INTERNOS - NO ENVIAR AL CLIENTE'],{b:true,f:'FFFFF2DC'});w.getCell(2).font={bold:true,color:{argb:'FF9C2B1E'}};
 d.base.banner.forEach(b=>row([b],{b:true}));
 row([`Referencia ${input.identity.reference} · Versión ${d.base.version} · Estado: ${d.base.status}`]);
 row([`${traceText(d,input)} · este archivo es exactamente esa versión guardada`]);
 ws.addRow([]);
 row(['Categoría','Recurso o actividad','Unidad','Cantidad','Precio unit. sin IGV','Importe sin IGV','Costo unit. con IGV (tarifa)','Costo total sin IGV','Margen','Origen del precio'],{b:true,f:'FFEAF2F8'});
 const subRows:number[]=[];
 CATEGORIES.forEach(c=>{
  const mine=d.lines.filter(l=>l.category===c.key);const extras=d.extras.filter(e=>e.category===c.key);
  if(mine.length===0&&extras.length===0)return;
  const first=ws.rowCount+2,last=first+mine.length+extras.length-1;
  const h=row([c.title,null,null,null,null,{formula:`SUM(G${first}:G${last})`,result:d.perCategory[c.key]}],{b:true,f:'FFF2F2F2'});h.getCell(7).numFmt=MONEY;subRows.push(h.number);
  mine.forEach(l=>{
   const r=row([c.title,l.description,l.unit,l.quantity,l.unit_price,{formula:`ROUND(E${ws.rowCount+1}*F${ws.rowCount+1},2)`,result:l.total},
    l.cost_unit_with_igv??PENDING,l.cost_total_without_igv??PENDING,l.margin??PENDING,l.origin+(l.needs_review?' · por revisar':'')]);
   [6,7,8,9,10].forEach(i=>{r.getCell(i).numFmt=MONEY;});
  });
  extras.forEach(e=>{
   const r=row([c.title,e.label,null,null,null,PENDING,PENDING,PENDING,PENDING,'No está en la versión guardada']);
   r.getCell(7).font={italic:true,color:{argb:'FF9C2B1E'}};
  });
 });
 const markup=d.extras.filter(e=>e.category==='markup');
 if(markup.length||input.markupIncluded){
  const rowsM=markup.length?markup.map(e=>e.label):['Gastos generales y utilidad'];
  const first=ws.rowCount+2,last=first+rowsM.length-1;
  const h=row(['Gastos generales y utilidad',null,null,null,null,{formula:`SUM(G${first}:G${last})`,result:0}],{b:true,f:'FFF2F2F2'});h.getCell(7).numFmt=MONEY;subRows.push(h.number);
  rowsM.forEach(label=>{const r=row(['Gastos generales y utilidad',label,null,null,null,input.markupIncluded?INCLUDED:PENDING,PENDING,PENDING,PENDING,input.markupIncluded?'Ya incluido en el precio de las partidas':'No está en la versión guardada']);
   if(!input.markupIncluded)r.getCell(7).font={italic:true,color:{argb:'FF9C2B1E'}};[6,7].forEach(i=>{r.getCell(i).numFmt=MONEY;});});
 }
 ws.addRow([]);
 const sub=row(['Total sin IGV',null,null,null,null,{formula:subRows.map(n=>`G${n}`).join('+'),result:d.subtotal}],{b:true});
 const igv=row(['IGV (18 %)',null,null,null,null,{formula:`ROUND(G${sub.number}*0.18,2)`,result:d.igv}]);
 const tot=row(['Total con IGV',null,null,null,null,{formula:`G${sub.number}+G${igv.number}`,result:d.total}],{b:true});
 [sub,igv,tot].forEach(r=>{r.getCell(7).numFmt=MONEY;});
 const costed=d.lines.filter(l=>l.cost_total_without_igv!==null);
 if(costed.length){
  const c=Math.round(costed.reduce((a,l)=>a+(l.cost_total_without_igv as number)*100,0))/100,m=Math.round(costed.reduce((a,l)=>a+(l.margin as number)*100,0))/100;
  ws.addRow([]);row([`Partidas con costo de tarifa conocido: ${costed.length} de ${d.lines.length}. Costo total sin IGV S/ ${c.toFixed(2)} · margen S/ ${m.toFixed(2)}. Las demás: ${PENDING}.`]);
 }
 row(['Los conceptos PENDIENTE no tienen importe y no están en el total. Las categorías de cada partida son una propuesta sin confirmar por ROMAX.']);
 return new Uint8Array(await wb.xlsx.writeBuffer() as ArrayBuffer);
}

export const clientFileName=(reference:string,version:number)=>`Cotizacion_CLIENTE_${reference.replace(/[^A-Za-z0-9_-]+/g,'_')||'sin-referencia'}_V${version}.xlsx`;
export const internalFileName=(reference:string,version:number)=>`Detalle_INTERNO_NO_ENVIAR_${reference.replace(/[^A-Za-z0-9_-]+/g,'_')||'sin-referencia'}_V${version}.xlsx`;
