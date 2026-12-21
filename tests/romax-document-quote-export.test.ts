// Synthetic amounts only. The client workbook: layout, totals that match the draft, nothing internal.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {buildModel,toXlsx,proposeSection,DEFAULT_EXTRAS,DEFAULT_NOTES,SECTIONS,type ExportInput,type ExtraConcept} from '../src/components/provider/romaxQuoteExport.ts';

const require=createRequire(import.meta.url);
const ExcelJS=require('exceljs');
const SECRET={cost:'7777.77',reason:'MOTIVO-INTERNO-ZZ',snapshot:'CABLE-INTERNO-PX',decider:'11111111-2222-3333-4444-555555555555'};
// Saved lines carry internal fields; the export must never copy them.
const line=(id:string,description:string,q:string,u:string,qty:string)=>({analysis_item_id:id,description,quantity:qty,unit_code:q,unit_price:u,
 line_total:(Math.round(Number(qty)*Number(u)*100)/100).toFixed(2),price_origin:'catalogo_por_revisar',price_reason:SECRET.reason,price_decided_by:SECRET.decider,
 price_rate:{unit_cost_pen:SECRET.cost,cost_item_name:SECRET.snapshot},price_rate_id:'r1',needs_review:true});
const quote=(over:Record<string,unknown>={})=>({version_number:2,quote_status:'draft',is_simulation:true,subtotal:'2627.88',igv:'473.02',total:'3100.90',
 lines:[line('a','Cable sintético','M','110.17','10'),line('b','Tubo sintético','M','610.17','2'),line('c','Instalación sintética','und','220.34','1'),line('d','Servicio sintético','und','85.50','1')],...over});
const input=(o:Partial<ExportInput>={}):ExportInput=>({quote:quote() as unknown as ExportInput['quote'],identity:{client:'Cliente de prueba',site:'Sede de prueba',service:'Servicio de prueba',reference:'SC-0000000000-0001'},
 itemTypes:{a:'material',b:'material',c:'labor',d:'service'},sections:{},extras:DEFAULT_EXTRAS.map(e=>({...e})),notes:{security:DEFAULT_NOTES.security,clarifications:DEFAULT_NOTES.clarifications,validity:DEFAULT_NOTES.validity,payment:DEFAULT_NOTES.payment,delivery:DEFAULT_NOTES.delivery},...o});
const read=async(bytes:Uint8Array)=>{const wb=new ExcelJS.Workbook();await wb.xlsx.load(bytes);return wb;};
const cells=(ws:any)=>{const out:{r:number;c:number;v:any}[]=[];ws.eachRow((row:any,r:number)=>row.eachCell({includeEmpty:false},(cell:any,c:number)=>out.push({r,c,v:cell.value})));return out;};
const text=(v:any)=>typeof v==='object'&&v!==null?(v.formula?`=${v.formula}`:JSON.stringify(v)):String(v);
const findRow=(ws:any,needle:string)=>{let hit=0;ws.eachRow((row:any,n:number)=>{if(!hit&&row.values.some((x:any)=>typeof x==='string'&&x.includes(needle)))hit=n;});return hit;};
const result=(cell:any)=>typeof cell.value==='object'?cell.value.result:cell.value;

test('sections are a proposal that follows the draft rule and can be changed per item',()=>{
 assert.equal(proposeSection('material'),'s2');assert.equal(proposeSection('equipment'),'s2');assert.equal(proposeSection('labor'),'s3');assert.equal(proposeSection('service'),'s1');
 const m=buildModel(input({sections:{a:'s3'}}));
 const rows=(k:string)=>m.sections.find(s=>s.key===k)!.rows.filter(r=>r.kind==='item').map(r=>r.description);
 assert.deepEqual(rows('s3'),['Cable sintético','Instalación sintética']);assert.deepEqual(rows('s2'),['Tubo sintético']);
});

test('totals match the draft and pending concepts are marked, not invented',()=>{
 const m=buildModel(input());
 assert.deepEqual([m.subtotal,m.igv,m.total,m.extra_total],[2627.88,473.02,3100.9,0]);
 assert.deepEqual(m.pending,['Movilización y desmovilización','Pruebas y protocolos','Entregables','Gastos generales','Utilidad']);
 assert.ok(m.banner.some(b=>b.startsWith('SIMULACIÓN')));assert.ok(m.banner.some(b=>b.includes('pendientes')));
 for(const s of m.sections)assert.ok(s.rows.length>0);
 assert.equal(m.sections.find(s=>s.key==='s6')!.rows.filter(r=>r.kind==='pending').length,2);
});

test('amounts typed by a person are added to the total, separately from the draft',()=>{
 const extras:ExtraConcept[]=DEFAULT_EXTRAS.map(e=>e.id==='mov'?{...e,amount:'100.00'}:e.id==='uti'?{...e,amount:'50.5'}:{...e});
 const m=buildModel(input({extras}));
 assert.equal(m.extra_total,150.5);assert.equal(m.subtotal,2778.38);assert.equal(m.igv,500.11);assert.equal(m.total,3278.49);
 assert.equal(m.pending.length,3);
 assert.throws(()=>buildModel(input({extras:[{id:'x',section:'s1',label:'Mal',amount:'12.345'}]})),/Importe no válido/);
 assert.throws(()=>buildModel(input({extras:[{id:'x',section:'s1',label:'Cero',amount:'0'}]})),/Importe no válido/);
});

test('a draft that does not add up is refused',()=>{
 assert.throws(()=>buildModel(input({quote:quote({subtotal:'2600.00'}) as never})),/no suman su subtotal/);
 assert.throws(()=>buildModel(input({quote:quote({igv:'400.00'}) as never})),/IGV o el total/);
 const bad=quote();(bad.lines[0] as any).line_total='1.00';
 assert.throws(()=>buildModel(input({quote:bad as never})),/no coincide con su cantidad/);
});

test('the workbook has the ROMAX layout, real formulas and the same totals as the draft',async()=>{
 const m=buildModel(input());const wb=await read(await toXlsx(m));const ws=wb.getWorksheet('Cotización');
 assert.equal(wb.worksheets.length,1);
 for(const h of ['COTIZACIÓN | ROMAX','SEÑORES:','1. RESUMEN DE COSTOS','ITEM','2. CONSIDERACIONES DE SEGURIDAD','3. ACLARACIONES TÉCNICAS','4. TOTAL COSTOS POR EL SERVICIO','COSTO TOTAL DEL SERVICIO SIN INCLUIR EL IGV','5. CONDICIONES DE VENTA','NO INCLUYEN IGV'])
  assert.ok(findRow(ws,h)>0,'missing: '+h);
 for(const s of SECTIONS)assert.ok(findRow(ws,s.title)>0,'section '+s.title);
 const sub=ws.getRow(findRow(ws,'COSTO TOTAL DEL SERVICIO SIN INCLUIR EL IGV')).getCell(6);
 const igv=ws.getRow(findRow(ws,'IGV (18%)')).getCell(6),tot=ws.getRow(findRow(ws,'TOTAL CON IGV')).getCell(6);
 assert.deepEqual([result(sub),result(igv),result(tot)],[2627.88,473.02,3100.9]);
 assert.ok(typeof sub.value==='object'&&String((sub.value as any).formula).includes('F'));
 // Every item row: ROUND(qty*price,2) equals the saved line total; section subtotals add up.
 let items=0;ws.eachRow((row:any)=>{const f=row.getCell(6).value;if(f&&typeof f==='object'&&String((f as any).formula).startsWith('ROUND(D')){items++;
  assert.equal(Math.round(Number(row.getCell(4).value)*Number(row.getCell(5).value)*100)/100,(f as any).result);}});
 assert.equal(items,4);
 const pending=[];ws.eachRow((row:any)=>{if(row.getCell(6).value==='PENDIENTE')pending.push(row.getCell(2).value);});
 assert.ok(pending.length>=5);
 assert.equal(ws.getRow(findRow(ws,'TIEMPO DE ENTREGA:')).getCell(2).value,'PENDIENTE');
});

test('nothing internal reaches the file: no costs, reasons, origins, rate names or people',async()=>{
 const bytes=await toXlsx(buildModel(input()));
 const wb=await read(bytes);const all=cells(wb.getWorksheet('Cotización')).map(x=>text(x.v)).join('\n');
 for(const secret of Object.values(SECRET))assert.ok(!all.includes(secret),'leaked '+secret);
 for(const word of ['catalogo','por_revisar','price_','needs_review','rate'])assert.ok(!all.toLowerCase().includes(word),'internal word '+word);
 // Also in the raw package, not only in the cells that exceljs reads back.
 const raw=Buffer.from(bytes).toString('latin1');
 assert.ok(!raw.includes(SECRET.reason));
 const JSZip=require('jszip');const zip=await JSZip.loadAsync(bytes);let xml='';
 for(const name of Object.keys(zip.files))if(/\.xml$/.test(name))xml+=await zip.files[name].async('string');
 for(const secret of Object.values(SECRET))assert.ok(!xml.includes(secret),'leaked in xml '+secret);
 assert.ok(!xml.includes(SECRET.cost));
});

test('a real draft without simulation is labelled for review, never as sent',()=>{
 const m=buildModel(input({quote:quote({is_simulation:false}) as never}));
 assert.ok(m.banner.some(b=>b.startsWith('BORRADOR PARA REVISIÓN')));
});
