import test from 'node:test';
import assert from 'node:assert/strict';
import {parseUtpPilotWorkbook,stripXlsxCommentsForPilot} from '../src/components/provider/romaxUtpPilotXlsx.ts';
import JSZip from 'jszip';
import ExcelJS from 'exceljs';

function workbook(text:string,site='SL06 - UTP Lima Norte'){
 return {getWorksheet:(name:string)=>name==='Alcance'?{getCell:(ref:string)=>({text:ref==='C5'?site:ref==='B12'?text:''})}:undefined};
}
const source='SERVICIO DE CORRECTIVO DE REEMPLAZO DE 7 MALLAS DE HILO EN LOS BALCONES DE TORRE B\n- 10 B VARONES\n- 12 B DAMAS\n- 12 B VARONES\n- 13 B VARONES\n- 14 B VARONES\n- 15 B VARONES\n- 15 B DAMAS';
test('reads only the explicit seven locations and does not invent dimensions',()=>{
 const x=parseUtpPilotWorkbook(workbook(source));
 assert.equal(x.quantity,7);
 assert.deepEqual(x.rooms,['10 B VARONES','12 B DAMAS','12 B VARONES','13 B VARONES','14 B VARONES','15 B VARONES','15 B DAMAS']);
 assert.ok(x.missing.some(v=>v.toLowerCase().includes('medidas')));
});
test('rejects mismatched quantity, location, and unrelated workbook',()=>{
 assert.throws(()=>parseUtpPilotWorkbook(workbook(source.replace('7 MALLAS','8 MALLAS'))));
 assert.throws(()=>parseUtpPilotWorkbook(workbook(source.replace('12 B DAMAS','10 B VARONES'))));
 assert.throws(()=>parseUtpPilotWorkbook(workbook(source,'SL08 - UTP Lima Sur')));
 assert.throws(()=>parseUtpPilotWorkbook({getWorksheet:()=>undefined}));
});

const locations=['10 B VARONES','12 B DAMAS','12 B VARONES','13 B VARONES','14 B VARONES','15 B VARONES','15 B DAMAS'];
function matrix(){
 return {getWorksheet:(name:string)=>name==='Presupuesto preliminar'?{
  getCell:(ref:string)=>({text:ref==='A2'?'SC-0000157486-2026':ref==='A4'?'ALCANCE: Servicio correctivo de reemplazo de 7 mallas de hilo en balcones de Torre B':/^B(?:[7-9]|1[0-3])$/.test(ref)?locations[Number(ref.slice(1))-7]:/^D(?:[7-9]|1[0-3])$/.test(ref)?'1':''})
 }:undefined};
}
test('accepts only UTP preliminary quotation matrix with seven provisional quantities',()=>{
 const x=parseUtpPilotWorkbook(matrix());
 assert.equal(x.quantity,7);
 assert.deepEqual(x.rooms,locations);
 assert.match(x.source,/derivada/);
});
test('stripXlsxCommentsForPilot removes incompatible XLSX comment relationships without discarding cell data',async()=>{
 const wb=new ExcelJS.Workbook();const ws=wb.addWorksheet('Alcance');ws.getCell('C5').value='SL06 - UTP Lima Norte';ws.getCell('B12').value=source;ws.getCell('B12').note='nota de prueba';
 const bytes=new Uint8Array(await wb.xlsx.writeBuffer());
 const zip=await JSZip.loadAsync(bytes);
 const relationships=zip.file('xl/worksheets/_rels/sheet1.xml.rels');
 assert.ok(relationships);
 const old=await relationships.async('string');
 assert.match(old,/comments/);
 // Simulate a standards-compliant comments part at an alternate path,
 // which ExcelJS 4.4 cannot reconcile.
 const comments=zip.file('xl/comments1.xml');
 assert.ok(comments);
 zip.file('xl/comments/comment1.xml',await comments.async('uint8array'));zip.remove('xl/comments1.xml');
 zip.file('xl/worksheets/_rels/sheet1.xml.rels',old.replace('../comments1.xml','/xl/comments/comment1.xml'));
 const malformedForExcelJS=await zip.generateAsync({type:'uint8array'});
 const clean=await stripXlsxCommentsForPilot(malformedForExcelJS);
 const cleaned=await JSZip.loadAsync(clean);
 assert.equal(cleaned.file('xl/comments/comment1.xml'),null);
 const relationshipAfter=await cleaned.file('xl/worksheets/_rels/sheet1.xml.rels')?.async('string');
 assert.ok(relationshipAfter&&!relationshipAfter.includes('relationships/comments'));
 const loaded=new ExcelJS.Workbook();await loaded.xlsx.load(clean as Parameters<typeof loaded.xlsx.load>[0]);
 assert.equal(parseUtpPilotWorkbook(loaded).quantity,7);
});
