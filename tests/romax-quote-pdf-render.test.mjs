// Real PDF regression: renders the ROMAX quotation with React PDF, the same component the browser uses,
// and checks the text written into the file. All cases are made-up data.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { writeFile,unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';
const tmp=resolve('.romax-quote-pdf-render-ci.mjs');

// React PDF deflates each page and writes Helvetica text as hex strings inside TJ operators.
const readPdf=buffer=>{
 const binary=buffer.toString('latin1');
 let text='';
 for(const [,stream] of binary.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)){
  let content;
  try{content=inflateSync(Buffer.from(stream,'latin1')).toString('latin1');}catch{continue;}
  for(const [,parts] of content.matchAll(/\[([^\]]*)\] TJ/g))
   text+=[...parts.matchAll(/<([0-9a-f]+)>/gi)].map(m=>Buffer.from(m[1],'hex').toString('latin1')).join('')+' ';
 }
 return {text:text.replace(/\s+/g,' '),pages:(binary.match(/\/Type\s*\/Page\b/g)||[]).length};
};

try{
 const buildResult=await build({
  entryPoints:['src/components/provider/RomaxQuotationPdf.tsx'],
  platform:'node',format:'esm',bundle:true,packages:'external',
  jsx:'automatic',write:false,target:'node22'
 });
 await writeFile(tmp,buildResult.outputFiles[0].contents);
 const {RomaxQuotationPdf}=await import(pathToFileURL(tmp).href);
 const React=(await import('react')).default;
 const {pdf}=await import('@react-pdf/renderer');
 const render=async(quote,analysis)=>{
  const identity={client:'Cliente ficticio QA',site:'Sede ficticia',reference:'Sin referencia'};
  const blob=await pdf(React.createElement(RomaxQuotationPdf,{quote,identity,analysis})).toBlob();
  const buffer=Buffer.from(await blob.arrayBuffer());
  assert.ok(buffer.toString('latin1').startsWith('%PDF-'));
  return readPdf(buffer);
 };
 const quoteOf=(lines,subtotal,igv,total)=>({id:'qa',version_number:1,quote_status:'draft',is_simulation:true,
  subtotal,igv,total,analysis_id:'qa-analysis',created_at:'2026-01-01T00:00:00.000Z',lines});
 const line=(id,description,unit_code,price)=>({analysis_item_id:id,description,quantity:1,unit_code,unit_price:price,line_total:price});
 // Text that belongs to one job, or asserts facts nobody recorded.
 const foreign=/ubicaciones|balcones|mallas?|visita|fijaci[oó]n|antes y despu[eé]s/i;
 const warnings=['SIMULACIÓN - NO EMITIR','PRECIOS FICTICIOS PARA QA','No enviar al cliente'];

 // 1. A single global service item with a pending documentary discrepancy.
 const service='Suministro e instalación de amplificador de sonido';
 const discrepancy='Confirmar cuál referencia documental es válida: el Excel indica TDR-2026-098 y el PDF TDR-2026-096.';
 const amp=await render(quoteOf([line('1',service,'Unidad',1)],1,0.18,1.18),{
  requested_service:service,
  scope_of_work:'Suministro e instalación de 1 amplificador de sonido. Plazo de 1 día en ambos turnos. Entregar informe técnico, acta y evidencia fotográfica.\nPendiente de aclaración documental: el Excel señala TDR-2026-098 y el PDF TDR-2026-096.',
  missing_information:[discrepancy],
  technical_considerations:['Cumplir los requisitos de SST.'],risks:[]});
 assert.equal(amp.pages,2);
 assert.doesNotMatch(amp.text,foreign);
 for(const expected of ['Pendientes por aclarar',discrepancy,'ambos turnos','Cumplir los requisitos de SST.','Unidad','S/ 1.00','S/ 0.18','S/ 1.18','Página 2 de 2',...warnings])
  assert.ok(amp.text.includes(expected),'missing: '+expected);
 assert.ok(!amp.text.includes('Riesgos registrados'));

 // 2. Another scope keeps its own data, over seven items, and nothing from case 1.
 const rooms=['A1','A2','A3','A4','A5','A6','A7'];
 const nets=await render(quoteOf(rooms.map(r=>line(r,'Reemplazo de malla - '+r,'und',850)),5950,1071,7021),{
  requested_service:'Reemplazo de mallas en balcones',scope_of_work:'Reemplazo de 7 mallas en balcones.',
  missing_information:['Dimensiones por verificar.'],technical_considerations:[],risks:['Trabajo en altura en balcones.']});
 assert.equal(nets.pages,2);
 for(const expected of ['Reemplazo de malla - A7','Dimensiones por verificar.','Riesgos registrados','Trabajo en altura en balcones.','7,021.00'])
  assert.ok(nets.text.includes(expected),'missing: '+expected);
 assert.doesNotMatch(nets.text,/amplificador|TDR-2026/i);

 // 3. An analysis with no notes adds nothing of its own.
 const empty=await render(quoteOf([line('1','Servicio general','und',10)],10,1.8,11.8),
  {requested_service:null,scope_of_work:null,missing_information:[],technical_considerations:null,risks:[]});
 assert.doesNotMatch(empty.text,foreign);
 assert.ok(empty.text.includes('Servicio por confirmar'));
 assert.ok(empty.text.includes('Sin aclaraciones registradas'));
 assert.ok(!empty.text.includes('Pendientes por aclarar'));

 // 4. Long saved text flows onto more pages, numbered correctly, with its last entry intact.
 const long=await render(quoteOf([line('1','Servicio extenso','und',10)],10,1.8,11.8),{
  requested_service:'Servicio extenso',scope_of_work:'Alcance detallado del trabajo registrado. '.repeat(80),
  missing_information:Array.from({length:60},(_,i)=>'Dato pendiente número '+(i+1)+'.'),technical_considerations:[],risks:[]});
 assert.ok(long.pages>2);
 assert.ok(long.text.includes('Dato pendiente número 60.'));
 assert.ok(long.text.includes(`Página ${long.pages} de ${long.pages}`));
 // 5. A clarification saved both in the scope and as pending is printed once, under the pending list.
 const times=(text,part)=>text.split(part).length-1;
 for(const code of ['TDR-2026-098','TDR-2026-096'])assert.equal(times(amp.text,code),1,code+' must appear once');
 assert.doesNotMatch(amp.text,/Pendiente de aclaración documental/);
 assert.ok(amp.text.indexOf('TDR-2026-098')>amp.text.indexOf('Pendientes por aclarar'));
 for(const kept of ['Suministro e instalación de 1 amplificador de sonido.','Plazo de 1 día en ambos turnos.','Entregar informe técnico, acta y evidencia fotográfica.'])
  assert.ok(amp.text.includes(kept),'scope lost: '+kept);
 const scoped=(scope_of_work,missing_information)=>render(quoteOf([line('1','Servicio general','und',10)],10,1.8,11.8),
  {requested_service:'Servicio general',scope_of_work,missing_information,technical_considerations:[],risks:[]});
 const pendingPlan='Confirmar cuál plano rige: el acta indica PL-11 y el correo PL-12.';
 const note='Pendiente de aclaración documental: el acta menciona PL-11 y el correo PL-12.';
 // Other codes, with the note between other sentences of the same paragraph.
 const inline=await scoped('Pintar el almacén. '+note+' Retirar los desechos al terminar.',[pendingPlan]);
 assert.equal(times(inline.text,'PL-11'),1);
 assert.equal(times(inline.text,'PL-12'),1);
 assert.ok(inline.text.includes('Pintar el almacén. Retirar los desechos al terminar.'));
 // Nothing is hidden unless the pending list says the same thing.
 for(const [label,scope,pending] of [
  ['no pending entry','Pintar el almacén.\n'+note,[]],
  ['unrelated pending entry','Pintar el almacén.\n'+note,['Confirmar el color.']],
  ['codes swapped','Pintar el almacén.\n'+note,['El acta indica PL-12 y el correo PL-11.']],
  ['note says more','Pintar el almacén.\n'+note.slice(0,-1)+', y falta el metrado.',[pendingPlan]],
  ['abbreviation inside note','Pintar el almacén.\nPendiente de aclaración documental: el acta indica la pág. 4 del PL-11.',['El acta indica la pág.']],
 ]){
  const kept=await scoped(scope,pending);
  assert.ok(kept.text.includes('Pendiente de aclaración documental:'),'hidden: '+label);
  assert.ok(kept.text.includes('PL-11'),'hidden: '+label);
 }
 const plain=await scoped('Cambiar dos luminarias.\nLimpiar el área.',['Confirmar el horario.']);
 for(const kept of ['Cambiar dos luminarias.','Limpiar el área.','Confirmar el horario.'])assert.ok(plain.text.includes(kept));
 console.log('ROMAX_QUOTE_PDF_RENDER=PASS cases=5');
}finally{await unlink(tmp).catch(()=>{});}
