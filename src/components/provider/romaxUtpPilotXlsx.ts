import JSZip from 'jszip';
// Only imports editable textual cells. Comments, notes and VML objects are not required.
// ExcelJS 4.4 fails to reconcile some valid OPC comment paths, so scrub such
// relationships from an IN-MEMORY copy. Never modify the input file.
type Cell={text:string};
type Sheet={getCell:(ref:string)=>Cell};
type Workbook={getWorksheet:(name:string)=>Sheet|undefined};
export type UtpPilotExtraction={requestedService:string;scope:string;rooms:string[];quantity:number;missing:string[];considerations:string[];source:string};
const roomsExpected=['10 B VARONES','12 B DAMAS','12 B VARONES','13 B VARONES','14 B VARONES','15 B VARONES','15 B DAMAS'];
function validateRooms(rooms:string[],quantity:number){
 if(quantity!==7||rooms.length!==quantity||rooms.some((s,i)=>s.toUpperCase()!==roomsExpected[i]))
  throw new Error('Las 7 ubicaciones no coinciden con el requerimiento UTP Lima Norte; verifica el archivo.');
}
export function parseUtpPilotWorkbook(book:Workbook):UtpPilotExtraction{
 const source=book.getWorksheet('Alcance');
 let text:string,rooms:string[],label:string,quantity:number;
 if(source){
  const site=source.getCell('C5').text.trim();
  if(!/SL06\s*-\s*UTP Lima Norte/i.test(site))throw new Error('El Excel no pertenece a UTP Lima Norte (SL06).');
  text=source.getCell('B12').text.trim();
  const head=text.match(/servicio de correctivo de reemplazo de\s+(\d+)\s+mallas de hilo\s+en los balcones de torre b/i);
  if(!head)throw new Error('No se encontró el alcance original en Alcance!B12.');
  quantity=Number(head[1]);
  rooms=text.split(/\r?\n/).map(s=>s.trim()).filter(s=>s.startsWith('-')).map(s=>s.replace(/^-\s*/,'').replace(/\s+/g,' ').trim());
  label='Requerimiento original UTP · Alcance!B12';
 }else{
  const estimate=book.getWorksheet('Presupuesto preliminar');
  if(!estimate)throw new Error('Este archivo no es el requerimiento original ni la matriz preliminar UTP.');
  if(!estimate.getCell('A2').text.includes('SC-0000157486-2026')||!/reemplazo de 7 mallas de hilo/i.test(estimate.getCell('A4').text))
   throw new Error('La matriz no corresponde al expediente UTP Lima Norte SC-0000157486-2026.');
  rooms=Array.from({length:7},(_,i)=>estimate.getCell('B'+(i+7)).text.trim());
  const quantities=Array.from({length:7},(_,i)=>Number(estimate.getCell('D'+(i+7)).text.trim()));
  if(quantities.some(n=>n!==1))throw new Error('La matriz contiene cantidades distintas de las provisionales; revisa manualmente.');
  quantity=quantities.reduce((a,b)=>a+b,0);
  text=estimate.getCell('A4').text.replace(/^ALCANCE:\s*/i,'').trim()+'\n'+rooms.map(r=>'- '+r).join('\n');
  label='Matriz preliminar UTP · Presupuesto preliminar!B7:D13 (derivada, no fuente original)';
 }
 validateRooms(rooms,quantity);
 return {
  requestedService:'Servicio correctivo de reemplazo de 7 mallas de hilo en balcones de Torre B',
  scope:text,rooms,quantity,
  missing:['Medidas y dimensiones de cada malla','Material/resistencia/color de hilo y tipo de malla','Fijaciones, anclajes y método de instalación','Fechas vigentes de visita y ejecución'],
  considerations:['Visita técnica solicitada; verificar acceso y método de trabajo','Entregar informe de trabajo realizado'],
  source:label
 };
}

export async function stripXlsxCommentsForPilot(bytes:Uint8Array):Promise<Uint8Array>{
 if(bytes.byteLength<100||bytes.byteLength>5*1024*1024)throw new Error('El Excel debe tener entre 100 bytes y 5 MiB.');
 const zip=await JSZip.loadAsync(bytes,{checkCRC32:true});
 const names=Object.keys(zip.files);
 if(names.length>250||!zip.file('xl/workbook.xml')||!zip.file('[Content_Types].xml'))
  throw new Error('El XLSX no tiene una estructura admitida para este piloto.');
 let changed=false;
 for(const name of names){
  if(/^xl\/worksheets\/_rels\/sheet\d+\.xml\.rels$/.test(name)){
   const file=zip.file(name);if(!file)continue;
   const xml=await file.async('string');
   const next=xml.replace(/<Relationship\b(?=[^>]*\bType\s*=\s*["'][^"']*\/(?:comments|vmlDrawing)["'])[^>]*\/>/gi,'');
   if(next!==xml){zip.file(name,next);changed=true;}
  }
  if(/^xl\/(?:comments\d+\.xml|comments\/[^/]+\.xml|drawings\/(?:commentsDrawing\d+|vmlDrawing\d+)\.vml)$/i.test(name)){
   zip.remove(name);changed=true;
  }
  if(/^xl\/worksheets\/sheet\d+\.xml$/.test(name)){
   const file=zip.file(name);if(!file)continue;
   const xml=await file.async('string');
   const next=xml.replace(/<legacyDrawing\b[^>]*\/>/gi,'');
   if(next!==xml){zip.file(name,next);changed=true;}
  }
 }
 if(!changed)return bytes;
 const types=zip.file('[Content_Types].xml');
 if(types){
  const xml=await types.async('string');
  zip.file('[Content_Types].xml',xml.replace(/<Override\b(?=[^>]*\bPartName\s*=\s*["']\/xl\/comments(?:\/[^"']+|\d+)\.xml["'])[^>]*\/>/gi,''));
 }
 return zip.generateAsync({type:'uint8array',compression:'DEFLATE',compressionOptions:{level:5}});
}
