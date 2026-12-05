// Strict pilot reader for a user-selected local XLSX. Does not upload bytes,
// persist evidence, approve technical facts, or bypass the quarantined-storage path.
type Cell={text:string};
type Sheet={getCell:(ref:string)=>Cell};
type Workbook={getWorksheet:(name:string)=>Sheet|undefined};
export type UtpPilotExtraction={requestedService:string;scope:string;rooms:string[];quantity:number;missing:string[];considerations:string[];source:string};
export function parseUtpPilotWorkbook(book:Workbook):UtpPilotExtraction{
 const sheet=book.getWorksheet('Alcance');
 if(!sheet)throw new Error('La hoja Alcance no está presente.');
 const site=sheet.getCell('C5').text.trim();
 if(!/SL06\s*-\s*UTP Lima Norte/i.test(site))throw new Error('El Excel no pertenece al caso UTP Lima Norte SL06.');
 const text=sheet.getCell('B12').text.trim();
 const head=text.match(/servicio de correctivo de reemplazo de\s+(\d+)\s+mallas de hilo\s+en los balcones de torre b/i);
 if(!head)throw new Error('No se encontró el alcance esperado en Alcance!B12.');
 const quantity=Number(head[1]);
 const rooms=text.split(/\r?\n/).map(s=>s.trim()).filter(s=>s.startsWith('-')).map(s=>s.replace(/^-\s*/, '').replace(/\s+/g,' ').trim());
 if(quantity!==7||rooms.length!==quantity||rooms.some(s=>!/^\d+\s+B\s+(?:VARONES|DAMAS)$/i.test(s))||new Set(rooms.map(s=>s.toUpperCase())).size!==quantity)
  throw new Error('La cantidad declarada no coincide con siete ubicaciones válidas; revisar manualmente.');
 return {
  requestedService:'Servicio correctivo de reemplazo de 7 mallas de hilo en balcones de Torre B',
  scope:text,rooms,quantity,
  missing:['Medidas y dimensiones de cada malla','Material/resistencia/color de hilo y tipo de malla','Fijaciones, anclajes y método de instalación','Fechas vigentes de visita y ejecución'],
  considerations:['Visita técnica solicitada; verificar acceso y método de trabajo','Entregar informe de trabajo realizado'],
  source:'Excel UTP Lima Norte · hoja Alcance · celda B12'
 };
}
