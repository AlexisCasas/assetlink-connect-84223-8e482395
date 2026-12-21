// Client-facing quotation workbook in the layout of the ROMAX "Formato propio" (header, 1 resumen de costos
// with six sections, 2 seguridad, 3 aclaraciones, 4 total sin IGV, 5 condiciones de venta).
// Pure model + writer. Rules:
//  - Only an allow-list of line fields is read (description, unit, quantity, unit price, line total).
//    Origins, reasons, rate snapshots and costs of the saved quote lines are never copied.
//  - Which section an item goes to is a proposal that a person can change; ROMAX has not confirmed it.
//  - Concepts that do not come from the analysis (movilización, pruebas, entregables, gastos generales, utilidad)
//    are PENDIENTE unless a person typed an amount. No amount is ever invented.
//  - The export refuses a draft whose lines do not add up to its own subtotal.
import {sectionOf} from './romaxQuoteDraft.ts';

export type SectionKey='s1'|'s2'|'s3'|'s4'|'s5'|'s6';
export const SECTIONS:{key:SectionKey;code:string;title:string}[]=[
 {key:'s1',code:'1',title:'TRABAJOS PRELIMINARES, SERVICIOS Y MOVILIZACIÓN'},
 {key:'s2',code:'2',title:'SUMINISTRO'},
 {key:'s3',code:'3',title:'MANO DE OBRA'},
 {key:'s4',code:'4',title:'PRUEBAS Y PROTOCOLOS'},
 {key:'s5',code:'5',title:'ENTREGABLES'},
 {key:'s6',code:'6',title:'GASTOS GENERALES Y UTILIDAD'}];
/** Proposal only: it comes from the same rule the draft uses and is not confirmed by ROMAX. */
export const proposeSection=(itemType:string):SectionKey=>('s'+sectionOf(itemType)[0]) as SectionKey;

export type ExtraConcept={id:string;section:SectionKey;label:string;amount:string|null};
export const DEFAULT_EXTRAS:ExtraConcept[]=[
 {id:'mov',section:'s1',label:'Movilización y desmovilización',amount:null},
 {id:'pru',section:'s4',label:'Pruebas y protocolos',amount:null},
 {id:'ent',section:'s5',label:'Entregables',amount:null},
 {id:'gg',section:'s6',label:'Gastos generales',amount:null},
 {id:'uti',section:'s6',label:'Utilidad',amount:null}];

export const PENDING='PENDIENTE';
// Texts a person reviews before sending. Only the commercial values that the reference format states are prefilled.
export const DEFAULT_NOTES={
 security:['ROMAX CONTRATISTAS SAC proporciona a su personal equipos de seguridad personal y colectiva, según las necesidades de las faenas y las normas y procedimientos del cliente.'],
 clarifications:['Incluye personal técnico calificado.'],
 validity:'30 días',payment:'Facturación a 30 días',delivery:PENDING};

export type LineLike={analysis_item_id:string;description:string;quantity:number|string;unit_code:string|null;unit_price:number|string;line_total:number|string};
export type QuoteLike={id?:string;version_number:number;quote_status:string;is_simulation:boolean;subtotal:number|string|null;igv:number|string|null;total:number|string|null;lines:LineLike[]};
export type Identity={client:string;site:string;service:string;reference:string};
export type Notes={security:string[];clarifications:string[];validity:string;payment:string;delivery:string};
export type ExportInput={quote:QuoteLike;identity:Identity;itemTypes:Record<string,string>;sections:Record<string,SectionKey|undefined>;extras:ExtraConcept[];notes:Notes};
export type Row={no:string;description:string;unit:string;quantity:number|null;unit_price:number|null;total:number|string;kind:'item'|'extra'|'pending'|'empty'};
export type Model={title:string;banner:string[];identity:Identity;version:number;status:string;
 sections:{key:SectionKey;code:string;title:string;rows:Row[];subtotal:number}[];
 subtotal:number;igv:number;total:number;pending:string[];notes:Notes;extra_total:number};

const toCents=(v:number|string|null|undefined):bigint=>{
 const m=/^(-?)(\d+)(?:\.(\d{1,9}))?$/.exec(String(v??'').trim());
 if(!m)throw new Error('Importe no válido en el borrador');
 const scaled=BigInt(m[2])*1000000000n+BigInt((m[3]??'').padEnd(9,'0'));
 const cents=(scaled+5000000n)/10000000n; // half up, to cents
 return m[1]?-cents:cents;
};
const num=(c:bigint)=>Number(c)/100;
const half=(n:bigint,d:bigint)=>(2n*n+d)/(2n*d);

export function buildModel(input:ExportInput):Model{
 const {quote,identity,itemTypes,sections,extras,notes}=input;
 const list=SECTIONS.map(s=>({...s,rows:[] as Row[],cents:0n}));
 const by=(k:SectionKey)=>list.find(s=>s.key===k)!;
 let base=0n;
 quote.lines.forEach(line=>{
  // Only these five fields are read. Anything else on the saved line stays out of the file.
  const q=toCents(line.quantity),p=toCents(line.unit_price),t=toCents(line.line_total);
  const recomputed=half(q*p,100n);
  if(recomputed!==t)throw new Error('El borrador no es coherente: una partida no coincide con su cantidad por precio.');
  const key=sections[line.analysis_item_id]??proposeSection(itemTypes[line.analysis_item_id]??'service');
  const s=by(key);base+=t;s.cents+=t;
  s.rows.push({no:'',description:String(line.description),unit:line.unit_code||'und',quantity:Number(line.quantity),unit_price:num(p),total:num(t),kind:'item'});
 });
 if(quote.subtotal===null||base!==toCents(quote.subtotal))throw new Error('El borrador no es coherente: las partidas no suman su subtotal.');
 let extraTotal=0n;const pending:string[]=[];
 extras.forEach(e=>{
  const s=by(e.section);
  if(e.amount===null||e.amount.trim()===''){pending.push(e.label);s.rows.push({no:'',description:e.label,unit:'',quantity:null,unit_price:null,total:PENDING,kind:'pending'});return;}
  if(!/^\d{1,9}(\.\d{1,2})?$/.test(e.amount.trim())||Number(e.amount)<=0)throw new Error('Importe no válido en: '+e.label);
  const c=toCents(e.amount.trim());extraTotal+=c;s.cents+=c;
  s.rows.push({no:'',description:e.label,unit:'GLB',quantity:1,unit_price:num(c),total:num(c),kind:'extra'});
 });
 list.forEach(s=>{
  if(s.rows.length===0)s.rows.push({no:'',description:'Sin partidas: pendiente de definir',unit:'',quantity:null,unit_price:null,total:PENDING,kind:'empty'});
  s.rows.forEach((r,i)=>{r.no=`${s.code}.${String(i+1).padStart(2,'0')}`;});
 });
 const sub=base+extraTotal,igv=half(sub*18n,100n),total=sub+igv;
 if(extraTotal===0n&&(igv!==toCents(quote.igv)||total!==toCents(quote.total)))throw new Error('El borrador no es coherente: el IGV o el total no coinciden.');
 const banner:string[]=[];
 if(quote.is_simulation)banner.push('SIMULACIÓN - NO ENVIAR AL CLIENTE');
 else if(quote.quote_status!=='approved')banner.push('BORRADOR PARA REVISIÓN - NO ENVIAR AL CLIENTE');
 if(pending.length)banner.push('Conceptos pendientes que no están en el total: '+pending.join(', '));
 return {title:'COTIZACIÓN | ROMAX',banner,identity,version:quote.version_number,status:quote.quote_status,
  sections:list.map(s=>({key:s.key,code:s.code,title:s.title,rows:s.rows,subtotal:num(s.cents)})),
  subtotal:num(sub),igv:num(igv),total:num(total),pending,notes,extra_total:num(extraTotal)};
}

const MONEY='"S/ "#,##0.00';
/** Writes the workbook. Subtotals and totals are real formulas with their computed result. */
export async function toXlsx(model:Model):Promise<Uint8Array>{
 const mod=await import('exceljs');
 const ExcelJS=((mod as unknown as {default?:unknown}).default??mod) as typeof import('exceljs');
 const wb=new ExcelJS.Workbook();wb.creator='ROMAX';
 const ws=wb.addWorksheet('Cotización',{pageSetup:{orientation:'portrait',fitToPage:true,fitToWidth:1,fitToHeight:0}});
 ws.columns=[{width:9},{width:58},{width:8},{width:10},{width:16},{width:18}];
 const bold={bold:true},fill=(argb:string)=>({type:'pattern' as const,pattern:'solid' as const,fgColor:{argb}});
 const put=(cells:(string|number|{formula:string;result:number}|null)[],o:{b?:boolean;f?:string;wrap?:boolean}={})=>{
  const row=ws.addRow(cells);
  row.eachCell({includeEmpty:true},c=>{if(o.b)c.font=bold;if(o.f)c.fill=fill(o.f);if(o.wrap)c.alignment={wrapText:true,vertical:'top'};});
  return row;
 };
 const merged=(text:string,o:{b?:boolean;f?:string;h?:number}={})=>{const r=put([text],{b:o.b,f:o.f,wrap:true});ws.mergeCells(`A${r.number}:F${r.number}`);if(o.h)r.height=o.h;return r;};
 const t=ws.addRow([model.title]);t.getCell(1).font={bold:true,size:16};ws.mergeCells(`A${t.number}:F${t.number}`);
 model.banner.forEach(b=>{const r=merged(b,{b:true,f:'FFFFF2DC'});r.getCell(1).font={bold:true,color:{argb:'FF9C2B1E'}};});
 merged(`Versión ${model.version} · Estado: ${model.status}`);
 [['SEÑORES:',model.identity.client],['SEDE:',model.identity.site],['SERVICIO:',model.identity.service],['REFERENCIA / N° TICKET:',model.identity.reference],
  ['CONTACTO / TELÉFONO / E-MAIL:',PENDING],['COTIZADOR:',PENDING]].forEach(([a,b])=>{const r=put([a,b]);r.getCell(1).font=bold;ws.mergeCells(`B${r.number}:F${r.number}`);});
 merged('En respuesta a su amable solicitud de cotización, tengo el agrado de someter a su fina consideración nuestra mejor propuesta económica, detallada a continuación:',{h:32});
 merged('1. RESUMEN DE COSTOS',{b:true,f:'FFD9E5EF'});
 const head=put(['ITEM','DESCRIPCIÓN DEL REQUERIMIENTO','UNID','CANT','CU (sin IGV)','COSTO PARCIAL'],{b:true,f:'FFEAF2F8'});head.getCell(1).alignment={horizontal:'center'};
 const subRows:number[]=[];
 model.sections.forEach(s=>{
  const first=ws.rowCount+2,last=first+s.rows.length-1;
  const h=put([`${s.code}.00`,s.title,null,null,null,{formula:`SUM(F${first}:F${last})`,result:s.subtotal}],{b:true,f:'FFF2F2F2'});
  h.getCell(6).numFmt=MONEY;subRows.push(h.number);
  s.rows.forEach(r=>{
   const row=ws.addRow([r.no,r.description,r.unit||null,r.quantity,r.unit_price,null]);
   if(r.kind==='item'||r.kind==='extra'){row.getCell(6).value={formula:`ROUND(D${row.number}*E${row.number},2)`,result:r.total as number};}
   else{row.getCell(6).value=PENDING;row.getCell(6).font={italic:true,color:{argb:'FF9C2B1E'}};row.getCell(2).font={italic:true};}
   row.getCell(2).alignment={wrapText:true,vertical:'top'};row.getCell(5).numFmt=MONEY;row.getCell(6).numFmt=MONEY;
  });
 });
 merged('2. CONSIDERACIONES DE SEGURIDAD',{b:true,f:'FFD9E5EF'});
 (model.notes.security.length?model.notes.security:[PENDING]).forEach((x,i)=>merged(`2.${i+1} ${x}`,{h:30}));
 merged('3. ACLARACIONES TÉCNICAS',{b:true,f:'FFD9E5EF'});
 (model.notes.clarifications.length?model.notes.clarifications:[PENDING]).forEach(x=>merged(x));
 merged('4. TOTAL COSTOS POR EL SERVICIO',{b:true,f:'FFD9E5EF'});
 const sub=put([null,'COSTO TOTAL DEL SERVICIO SIN INCLUIR EL IGV',null,null,null,{formula:subRows.map(n=>`F${n}`).join('+'),result:model.subtotal}],{b:true});
 const igv=put([null,'IGV (18%) - referencial',null,null,null,{formula:`ROUND(F${sub.number}*0.18,2)`,result:model.igv}]);
 const tot=put([null,'TOTAL CON IGV - referencial',null,null,null,{formula:`F${sub.number}+F${igv.number}`,result:model.total}],{b:true});
 [sub,igv,tot].forEach(r=>{r.getCell(6).numFmt=MONEY;});
 if(model.pending.length)merged('El total no incluye los conceptos marcados como PENDIENTE.');
 merged('5. CONDICIONES DE VENTA',{b:true,f:'FFD9E5EF'});
 [['PRECIOS:','NO INCLUYEN IGV'],['VALIDEZ OFERTA:',model.notes.validity||PENDING],['FORMA DE PAGO:',model.notes.payment||PENDING],['TIEMPO DE ENTREGA:',model.notes.delivery||PENDING]]
  .forEach(([a,b])=>{const r=put([a,b]);r.getCell(1).font=bold;ws.mergeCells(`B${r.number}:F${r.number}`);});
 const buf=await wb.xlsx.writeBuffer();
 return new Uint8Array(buf as ArrayBuffer);
}

export const exportFileName=(reference:string,version:number)=>`Cotizacion_${reference.replace(/[^A-Za-z0-9_-]+/g,'_')||'sin-referencia'}_V${version}.xlsx`;
