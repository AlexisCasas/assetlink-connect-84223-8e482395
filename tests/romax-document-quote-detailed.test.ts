// Synthetic amounts only. The detailed format: one validated draft, two separate files.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {DEFAULT_EXTRAS,DEFAULT_NOTES,type ExtraConcept} from '../src/components/provider/romaxQuoteExport.ts';
import {INCLUDED,buildDetailed,clientFileName,internalFileName,proposeCategory,toClientXlsx,toInternalXlsx,type DetailedInput} from '../src/components/provider/romaxQuoteDetailed.ts';

const require=createRequire(import.meta.url);
const ExcelJS=require('exceljs');const JSZip=require('jszip');
const SECRET={reason:'MOTIVO-INTERNO-ZZ',snapshot:'CABLE-INTERNO-PX',decider:'11111111-2222-3333-4444-555555555555'};
const line=(id:string,description:string,unit:string,price:string,qty:string,cost:string|null,origin='catalogo_aprobado')=>({analysis_item_id:id,description,quantity:qty,unit_code:unit,unit_price:price,
 line_total:(Math.round(Number(qty)*Number(price)*100)/100).toFixed(2),price_origin:origin,price_reason:SECRET.reason,price_decided_by:SECRET.decider,
 price_rate:cost===null?null:{unit_cost_pen:cost,cost_item_name:SECRET.snapshot},needs_review:origin!=='catalogo_aprobado'&&origin!=='manual'});
const quote=(over:Record<string,unknown>={})=>({version_number:2,quote_status:'draft',is_simulation:true,subtotal:'2627.88',igv:'473.02',total:'3100.90',
 lines:[line('a','Cable sintético','M','110.17','10','100.00'),line('b','Tubo sintético','M','610.17','2','600.00','catalogo_por_revisar'),line('c','Instalación sintética','und','220.34','1','200.00'),line('d','Servicio sintético','und','85.50','1',null,'manual')],...over});
const input=(o:Partial<DetailedInput>={}):DetailedInput=>({quote:quote() as never,identity:{client:'Cliente de prueba',site:'Sede de prueba',service:'Servicio de prueba',reference:'SC-0000000000-0001'},
 itemTypes:{a:'material',b:'material',c:'labor',d:'service'},categories:{},extras:DEFAULT_EXTRAS.map(e=>({...e})),markupIncluded:false,generatedOn:'2026-12-21T00:00:00Z',
 notes:{security:DEFAULT_NOTES.security,clarifications:DEFAULT_NOTES.clarifications,validity:DEFAULT_NOTES.validity,payment:DEFAULT_NOTES.payment,delivery:DEFAULT_NOTES.delivery},...o});
const typed=(over:Record<string,string>):ExtraConcept[]=>DEFAULT_EXTRAS.map(e=>({...e,amount:over[e.id]??null}));
const sheetText=async(bytes:Uint8Array)=>{const wb=new ExcelJS.Workbook();await wb.xlsx.load(bytes);const out:string[]=[];
 wb.eachSheet((ws:any)=>ws.eachRow((r:any)=>r.eachCell({includeEmpty:false},(c:any)=>out.push(typeof c.value==='object'&&c.value!==null?JSON.stringify(c.value):String(c.value)))));return {wb,text:out.join('\n')};};
const rawXml=async(bytes:Uint8Array)=>{const zip=await JSZip.loadAsync(bytes);let xml='';for(const n of Object.keys(zip.files))if(/\.(xml|rels)$/.test(n))xml+=`\n#${n}\n`+await zip.files[n].async('string');return {zip,xml};};

test('categories follow the item type and a person can change each one',()=>{
 assert.deepEqual(['labor','equipment','material','mobilization','service','other'].map(proposeCategory),['mo','eq','ma','mv','sv','sv']);
 const d=buildDetailed(input({categories:{a:'he'}}));
 assert.equal(d.lines.find(l=>l.description==='Cable sintético')!.category,'he');
 assert.deepEqual(d.perCategory,{mo:220.34,eq:0,he:1101.7,ma:1220.34,mv:0,sv:85.5});
});

test('quantities, prices and totals are the draft\'s; nothing is invented',()=>{
 const d=buildDetailed(input());
 assert.deepEqual([d.subtotal,d.igv,d.total,d.extraTotal],[2627.88,473.02,3100.9,0]);
 assert.deepEqual(d.lines.map(l=>[l.quantity,l.unit_price,l.total]),[[10,110.17,1101.7],[2,610.17,1220.34],[1,220.34,220.34],[1,85.5,85.5]]);
 assert.deepEqual(d.pending,['Movilización y desmovilización','Pruebas y protocolos','Entregables','Gastos generales','Utilidad']);
 const mv=d.client.find(r=>r.group==='mv')!,gg=d.client.find(r=>r.group==='markup')!;
 assert.equal(mv.amount,'PENDIENTE');assert.equal(gg.amount,'PENDIENTE');
 const shown=d.client.reduce((a,r)=>a+(typeof r.amount==='number'?r.amount:0),0);assert.equal(Math.round(shown*100)/100,2627.88);
});

test('cost basis is kept only where the saved line has it',()=>{
 const d=buildDetailed(input());const by=(s:string)=>d.lines.find(l=>l.description.startsWith(s))!;
 assert.deepEqual([by('Cable').cost_total_without_igv,by('Cable').margin],[847.46,254.24]);
 assert.deepEqual([by('Servicio').cost_total_without_igv,by('Servicio').margin],[null,null]);
 assert.equal(by('Servicio').origin,'Precio ingresado por una persona');
 assert.equal(by('Tubo').needs_review,true);
});

test('overheads and profit are one visible row; equipment and tools are one row of their own, only when the service has them',()=>{
 const extras=typed({gg:'100.00',uti:'50.01',mov:'30'});
 const without=buildDetailed(input({extras}));
 assert.equal(without.client.some(r=>r.group==='eh'),false,'no equipment row, and no invented cost, for a service without equipment');
 assert.equal(without.client.find(r=>r.group==='markup')!.amount,150.01);
 assert.equal(without.client.find(r=>r.group==='mv')!.amount,30);
 assert.equal(without.subtotal,2807.89);
 const withEq=buildDetailed(input({extras,categories:{a:'eq',d:'he'}}));
 assert.equal(withEq.client.find(r=>r.group==='eh')!.amount,1187.2);   // 1101.70 equipment + 85.50 tools, one row
 assert.equal(withEq.subtotal,2807.89);
 for(const d of [without,withEq])assert.equal(Math.round(d.client.reduce((a,r)=>a+(typeof r.amount==='number'?r.amount:0),0)*100)/100,d.subtotal);
 assert.throws(()=>buildDetailed(input({extras:[{id:'gg',section:'s6',label:'Mal',amount:'12.345'}]})),/Importe no válido/);
});

test('overheads already inside the line prices are never added a second time',()=>{
 assert.throws(()=>buildDetailed(input({markupIncluded:true,extras:typed({gg:'100.00'})})),/ya están incluidos/);
 const d=buildDetailed(input({markupIncluded:true}));
 assert.equal(d.client.find(r=>r.group==='markup')!.amount,INCLUDED);
 assert.equal(d.subtotal,2627.88);assert.equal(d.extraTotal,0);
 assert.ok(!d.pending.includes('Gastos generales')&&!d.pending.includes('Utilidad'));
});

test('a draft that does not add up is refused',()=>{
 assert.throws(()=>buildDetailed(input({quote:quote({subtotal:'2600.00'}) as never})),/no suman su subtotal/);
 assert.throws(()=>buildDetailed(input({quote:quote({igv:'400.00'}) as never})),/IGV o el total/);
});

test('CLIENT file: one visible sheet, plain values, nothing that recovers a cost or a margin',async()=>{
 const i=input({extras:typed({gg:'100.00',uti:'50.00'})});const d=buildDetailed(i);
 const bytes=await toClientXlsx(d,i);const {wb,text}=await sheetText(bytes);const {zip,xml}=await rawXml(bytes);
 assert.equal(wb.worksheets.length,1);assert.equal(wb.worksheets[0].state,'visible');
 assert.ok(!/<f[ >]/.test(xml),'the client file has formulas');
 assert.ok(!/definedName|<comment|hidden="1"|state="(hidden|veryHidden)"/.test(xml));
 assert.deepEqual(Object.keys(zip.files).filter(n=>/comments|vbaProject|externalLink|customXml|custom\.xml/.test(n)),[]);
 for(const s of Object.values(SECRET))assert.ok(!xml.includes(s),'leaked '+s);
 assert.ok(text.includes('Gastos generales y utilidad')&&text.includes('150'),'the combined row is missing');
 assert.ok(!/>(Utilidad|Gastos generales)</.test(xml),'overheads and profit are shown separately');
 assert.deepEqual([...new Set([...text.matchAll(/[^\n]{0,12}%/g)].map(m=>m[0].trim()))],['IGV (18 %'],'a percentage other than the IGV is visible');
 for(const w of ['847.46','254.24','Costo','costo','Margen','margen','Origen','tarifa','catalogo','price_','FII','unit_cost'])assert.ok(!xml.includes(w),'internal word '+w);
 for(const v of ['110.17','610.17','100','50'])assert.ok(!new RegExp(`>${v.replace('.','\\.')}<`).test(xml),'a unit price or typed overhead is visible: '+v);
 assert.equal(wb.creator,'ROMAX');assert.equal(wb.lastModifiedBy,'ROMAX');
 for(const h of ['COTIZACIÓN DE SERVICIOS','Cliente de prueba','SC-0000000000-0001','Versión 2','1. DESCRIPCIÓN DEL SERVICIO','2. CONSIDERACIONES DE SEGURIDAD','3. ACLARACIONES TÉCNICAS','4. TOTAL COSTOS POR EL SERVICIO','Total sin IGV','IGV (18 %)','Total con IGV','5. CONDICIONES DE VENTA','SIMULACIÓN'])
  assert.ok(text.includes(h),'missing '+h);
 assert.ok(text.includes('2777.88')&&text.includes('500.02')&&text.includes('3277.9'),'totals missing');   // 2627.88 + 150
});

test('CLIENT file: nothing internal in any part of the package, with equipment or without',async()=>{
 for(const categories of [{},{a:'eq',d:'he'}] as const){
  const i=input({extras:typed({gg:'100.00',uti:'50.00'}),categories:categories as never});const d=buildDetailed(i);
  const bytes=await toClientXlsx(d,i);const {zip,xml}=await rawXml(bytes);
  const names=Object.keys(zip.files);
  assert.deepEqual(names.filter(n=>/sheet\d+\.xml$/.test(n)),['xl/worksheets/sheet1.xml']);
  assert.ok(!/(price_|unit_cost|cost_item|decider|approved|aprobad|decidid|motivo|MOTIVO|CABLE-INTERNO)/i.test(xml.replace(/aprobada/gi,'')) || !/MOTIVO|CABLE-INTERNO|price_|unit_cost|11111111/.test(xml));
  for(const s of [...Object.values(SECRET),'catalogo','Tarifa','tarifa','Origen','Margen','Costo','FII','price_origin'])assert.ok(!xml.includes(s),'leaked '+s);
  assert.equal((xml.match(/<f[ >]/g)||[]).length,0);
  assert.equal(/Equipos y herramientas/.test(xml),categories.a==='eq');
 }
});

test('CLIENT file: pending concepts are marked, with no amount',async()=>{
 const i=input();const {text}=await sheetText(await toClientXlsx(buildDetailed(i),i));
 assert.ok(text.includes('PENDIENTE'));assert.ok(text.includes('El total no incluye los conceptos marcados como PENDIENTE.'));
 assert.ok(text.includes('2627.88')&&text.includes('3100.9'));
});

test('INTERNAL file: every category, costs, margins and the same totals and version as the client file',async()=>{
 const i=input({extras:typed({gg:'100.00',uti:'50.00'})});const d=buildDetailed(i);
 const bytes=await toInternalXlsx(d,i);const {wb,text}=await sheetText(bytes);
 assert.equal(wb.worksheets.length,1);assert.equal(wb.worksheets[0].state,'visible');
 for(const h of ['CONTIENE COSTOS Y MÁRGENES INTERNOS - NO ENVIAR AL CLIENTE','Mano de obra','Materiales y consumibles','Servicios y otros','Gastos generales y utilidad','Margen','Costo total sin IGV','Origen del precio','Tarifa por revisar (sin aprobar) · por revisar','Precio ingresado por una persona','Referencia SC-0000000000-0001 · Versión 2'])
  assert.ok(text.includes(h),'missing '+h);
 for(const n of ['847.46','254.24'])assert.ok(text.includes(n),n);
 assert.ok(text.includes('Partidas con costo de tarifa conocido: 3 de 4'));
 assert.ok(text.includes('"result":2777.88')&&text.includes('"result":500.02')&&text.includes('"result":3277.9'));
 const {xml}=await rawXml(bytes);for(const s of Object.values(SECRET))assert.ok(!xml.includes(s),'leaked '+s);   // reasons and people stay out of both files
});

test('the two files cannot be mistaken for each other',()=>{
 assert.match(clientFileName('SC-1/x',3),/^Cotizacion_CLIENTE_SC-1_x_V3\.xlsx$/);
 assert.match(internalFileName('SC-1/x',3),/^Detalle_INTERNO_NO_ENVIAR_SC-1_x_V3\.xlsx$/);
});
