import test from 'node:test';
import assert from 'node:assert/strict';
import {parseUtpPilotWorkbook} from '../src/components/provider/romaxUtpPilotXlsx.ts';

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
