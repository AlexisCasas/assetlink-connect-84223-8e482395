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
// A saved version that already carries mobilization, overheads and profit as partidas: 2627.88 + 30 + 100 + 50.01.
const withMarkup=(over:Partial<DetailedInput>={}):DetailedInput=>input({quote:quote({subtotal:'2807.89',igv:'505.42',total:'3313.31',id:'4ce152bb-43e5-4f74-a466-780e62cbe3bd',
 lines:[...quote().lines,line('e','Gastos generales','glb','100.00','1',null,'manual'),line('f','Utilidad','glb','50.01','1',null,'manual'),line('g','Movilización de equipo','glb','30.00','1',null,'manual')]}) as never,
 itemTypes:{a:'material',b:'material',c:'labor',d:'service',e:'other',f:'other',g:'mobilization'},...over});
const sheetText=async(bytes:Uint8Array)=>{const wb=new ExcelJS.Workbook();await wb.xlsx.load(bytes);const out:string[]=[];
 wb.eachSheet((ws:any)=>ws.eachRow((r:any)=>r.eachCell({includeEmpty:false},(c:any)=>out.push(typeof c.value==='object'&&c.value!==null?JSON.stringify(c.value):String(c.value)))));return {wb,text:out.join('\n')};};
const rawXml=async(bytes:Uint8Array)=>{const zip=await JSZip.loadAsync(bytes);let xml='';for(const n of Object.keys(zip.files))if(/\.(xml|rels)$/.test(n))xml+=`\n#${n}\n`+await zip.files[n].async('string');return {zip,xml};};

test('categories follow the item type and a person can change each one',()=>{
 assert.deepEqual(['labor','equipment','material','mobilization','service','other'].map(t=>proposeCategory(t)),['mo','eq','ma','mv','sv','sv']);
 assert.equal(proposeCategory('other','Gastos generales'),'gu');assert.equal(proposeCategory('other','Utilidad 8 %'),'gu');
 const d=buildDetailed(input({categories:{a:'he'}}));
 assert.equal(d.lines.find(l=>l.description==='Cable sintético')!.category,'he');
 assert.deepEqual(d.perCategory,{mo:220.34,eq:0,he:1101.7,ma:1220.34,mv:0,sv:85.5,gu:0});
});

test('quantities, prices and totals are the draft\'s; nothing is invented',()=>{
 const d=buildDetailed(input());
 assert.deepEqual([d.subtotal,d.igv,d.total],[2627.88,473.02,3100.9]);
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

test('overheads and profit saved as partidas are one visible row; equipment and tools are one row of their own, only when the service has them',()=>{
 const without=buildDetailed(withMarkup());
 assert.equal(without.client.some(r=>r.group==='eh'),false,'no equipment row, and no invented cost, for a service without equipment');
 assert.equal(without.client.find(r=>r.group==='markup')!.amount,150.01);
 assert.equal(without.client.find(r=>r.group==='mv')!.amount,30);
 assert.deepEqual([without.subtotal,without.igv,without.total],[2807.89,505.42,3313.31]);   // exactly the saved version
 assert.deepEqual(without.pending,['Pruebas y protocolos','Entregables']);   // mobilization, overheads and profit are in the version
 const withEq=buildDetailed(withMarkup({categories:{a:'eq',d:'he'}}));
 assert.equal(withEq.client.find(r=>r.group==='eh')!.amount,1187.2);   // 1101.70 equipment + 85.50 tools, one row
 assert.equal(withEq.subtotal,2807.89);
 for(const d of [without,withEq])assert.equal(Math.round(d.client.reduce((a,r)=>a+(typeof r.amount==='number'?r.amount:0),0)*100)/100,d.subtotal);
});

test('an amount typed outside the saved version is refused: the Excel can only be the saved version',()=>{
 for(const e of [typed({gg:'100.00'}),typed({mov:'30'}),typed({uti:'12.345'})])
  assert.throws(()=>buildDetailed(input({extras:e})),/no están en la versión guardada/);
 // and the totals never move away from the version's own
 const d=buildDetailed(input());assert.equal(d.total,3100.9);
});

test('"no aplica" removes a PENDIENTE label without adding any amount',()=>{
 const d=buildDetailed(input({notApplicable:['pru','ent']}));
 assert.deepEqual(d.pending,['Movilización y desmovilización','Gastos generales','Utilidad']);
 assert.deepEqual([d.subtotal,d.total],[2627.88,3100.9]);
});

test('overheads already inside the line prices are never added a second time',()=>{
 assert.throws(()=>buildDetailed(withMarkup({markupIncluded:true})),/ya están incluidos/);   // a partida of overheads AND the flag: double counting
 const d=buildDetailed(input({markupIncluded:true}));
 assert.equal(d.client.find(r=>r.group==='markup')!.amount,INCLUDED);
 assert.equal(d.subtotal,2627.88);
 assert.ok(!d.pending.includes('Gastos generales')&&!d.pending.includes('Utilidad'));
});

test('a draft that does not add up is refused',()=>{
 assert.throws(()=>buildDetailed(input({quote:quote({subtotal:'2600.00'}) as never})),/no suman su subtotal/);
 assert.throws(()=>buildDetailed(input({quote:quote({igv:'400.00'}) as never})),/IGV o el total/);
});

test('CLIENT file: one visible sheet, plain values, nothing that recovers a cost or a margin',async()=>{
 const i=withMarkup();const d=buildDetailed(i);
 const bytes=await toClientXlsx(d,i);const {wb,text}=await sheetText(bytes);const {zip,xml}=await rawXml(bytes);
 assert.equal(wb.worksheets.length,1);assert.equal(wb.worksheets[0].state,'visible');
 assert.ok(!/<f[ >]/.test(xml),'the client file has formulas');
 assert.ok(!/definedName|<comment|hidden="1"|state="(hidden|veryHidden)"/.test(xml));
 assert.deepEqual(Object.keys(zip.files).filter(n=>/comments|vbaProject|externalLink|customXml|custom\.xml/.test(n)),[]);
 for(const s of Object.values(SECRET))assert.ok(!xml.includes(s),'leaked '+s);
 assert.ok(text.includes('Gastos generales y utilidad')&&text.includes('150.01'),'the combined row is missing');
 assert.ok(!/>(Utilidad|Gastos generales)</.test(xml),'overheads and profit are shown separately');
 assert.deepEqual([...new Set([...text.matchAll(/[^\n]{0,12}%/g)].map(m=>m[0].trim()))],['IGV (18 %'],'a percentage other than the IGV is visible');
 for(const w of ['847.46','254.24','Costo','costo','Margen','margen','Origen','tarifa','catalogo','price_','FII','unit_cost'])assert.ok(!xml.includes(w),'internal word '+w);
 for(const v of ['110.17','610.17','100','50.01'])assert.ok(!new RegExp(`>${v.replace('.','\\.')}<`).test(xml),'a unit price or typed overhead is visible: '+v);
 assert.equal(wb.creator,'ROMAX');assert.equal(wb.lastModifiedBy,'ROMAX');
 for(const h of ['COTIZACIÓN DE SERVICIOS','Cliente de prueba','SC-0000000000-0001','Versión 2','1. DESCRIPCIÓN DEL SERVICIO','2. CONSIDERACIONES DE SEGURIDAD','3. ACLARACIONES TÉCNICAS','4. TOTAL COSTOS POR EL SERVICIO','Total sin IGV','IGV (18 %)','Total con IGV','5. CONDICIONES DE VENTA','SIMULACIÓN'])
  assert.ok(text.includes(h),'missing '+h);
 assert.ok(text.includes('2807.89')&&text.includes('505.42')&&text.includes('3313.31'),'totals missing');   // the saved version's own
 assert.equal(wb.subject,'Versión 2');   // no internal id in the client file's properties
 for(const w of ['4ce152bb','Versión guardada','3313.31 ·'])assert.ok(!(wb.subject??'').includes(w),'internal trace in properties: '+w);
});

test('CLIENT file: nothing internal in any part of the package, with equipment or without',async()=>{
 for(const categories of [{},{a:'eq',d:'he'}] as const){
  const i=withMarkup({categories:categories as never});const d=buildDetailed(i);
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
 const i=withMarkup();const d=buildDetailed(i);
 const bytes=await toInternalXlsx(d,i);const {wb,text}=await sheetText(bytes);
 assert.equal(wb.worksheets.length,1);assert.equal(wb.worksheets[0].state,'visible');
 for(const h of ['CONTIENE COSTOS Y MÁRGENES INTERNOS - NO ENVIAR AL CLIENTE','Mano de obra','Materiales y consumibles','Servicios y otros','Gastos generales y utilidad','Margen','Costo total sin IGV','Origen del precio','Tarifa por revisar (sin aprobar) · por revisar','Precio ingresado por una persona','Referencia SC-0000000000-0001 · Versión 2',
  'Versión guardada V2 · 4ce152bb · total con IGV S/ 3313.31 · este archivo es exactamente esa versión guardada'])
  assert.ok(text.includes(h),'missing '+h);
 for(const n of ['847.46','254.24'])assert.ok(text.includes(n),n);
 assert.ok(text.includes('Partidas con costo de tarifa conocido: 3 de 7'));
 assert.ok(text.includes('"result":2807.89')&&text.includes('"result":505.42')&&text.includes('"result":3313.31'));
 // the internal total IS the client total IS the saved total
 const c=await toClientXlsx(d,i);const {text:ct}=await sheetText(c);
 for(const n of ['2807.89','505.42','3313.31'])assert.ok(ct.includes(n));
 const {xml}=await rawXml(bytes);for(const s of Object.values(SECRET))assert.ok(!xml.includes(s),'leaked '+s);   // reasons and people stay out of both files
});

test('INTERNAL file: pending concepts have no amount and the total is still the saved one',async()=>{
 const i=input();const d=buildDetailed(i);const {text}=await sheetText(await toInternalXlsx(d,i));
 assert.ok(text.includes('No está en la versión guardada')&&text.includes('PENDIENTE'));
 assert.ok(text.includes('"result":2627.88')&&text.includes('"result":3100.9'));
});

test('the two files cannot be mistaken for each other',()=>{
 assert.match(clientFileName('SC-1/x',3),/^Cotizacion_CLIENTE_SC-1_x_V3\.xlsx$/);
 assert.match(internalFileName('SC-1/x',3),/^Detalle_INTERNO_NO_ENVIAR_SC-1_x_V3\.xlsx$/);
});
