// Real PDF regression: render ROMAX UTP quotation with React PDF, assert 2 pages.
// Uses the same React-PDF component as the browser, not a textual source check.
import { build } from 'esbuild';
import { readFile,writeFile,unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const tmp=resolve('.romax-quote-pdf-render-ci.mjs');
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
 const locations=['10 B VARONES','12 B DAMAS','12 B VARONES','13 B VARONES','14 B VARONES','15 B VARONES','15 B DAMAS'];
 const quote={
  id:'v2-qa',version_number:2,quote_status:'draft',is_simulation:true,
  subtotal:5950,igv:1071,total:7021,analysis_id:'a584cc2d-6212-445d-8195-394226ed38cc',
  created_at:'2026-12-04T23:00:00.000Z',
  lines:locations.map((room,i)=>({
   analysis_item_id:String(i+1),description:'Reemplazo de malla de hilo - '+room,
   quantity:1,unit_code:'und',unit_price:850,line_total:850
  }))
 };
 const identity={client:'Universidad Tecnológica del Perú (UTP)',site:'Lima Norte - Lima',
  service:'Servicio correctivo de reemplazo de 7 mallas de hilo en balcones de Torre B',reference:'SC-0000157486-2026'};
 const blob=await pdf(React.createElement(RomaxQuotationPdf,{quote,identity})).toBlob();
 const buffer=Buffer.from(await blob.arrayBuffer());
 const binary=buffer.toString('latin1');
 const pageCount=(binary.match(/\/Type\s*\/Page\b/g)||[]).length;
 if(pageCount!==2)throw Error('ROMAX PDF page regression: expected exactly 2 pages, got '+pageCount);
 // Ensure the generated PDF includes two logical sections, no third overflow page.
 if(!binary.startsWith('%PDF-'))throw Error('Invalid PDF signature');
 console.log('ROMAX_QUOTE_PDF_RENDER=PASS pages='+pageCount+' bytes='+buffer.length);
}finally{await unlink(tmp).catch(()=>{});}
