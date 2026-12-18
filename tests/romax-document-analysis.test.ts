// Synthetic proposals only.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {addReviewed,maxItems,type Draft} from '../src/components/provider/romaxDocumentAnalysis.ts';
import type {Candidate} from '../src/components/provider/romaxExtraction.ts';

const make=(kind:string,decision:Candidate['decision'],description:string,extra:Partial<Candidate['proposal']>={},correction:Candidate['proposal']|null=null)=>({filename:'alcance-ficticio.xlsx',candidate:{ordinal:1,kind,decision,proposal:{description,...extra},correction,location:{sheet:'Alcance',sheet_index:1,cells:'A13:P13'},excerpt:'',revision:2} as Candidate});
const empty:Draft={requestedService:'',scope:'',missingInformation:'',technicalConsiderations:'',risks:'',items:[{item_type:'material',description:'',quantity:'',unit_code:'',technical_specification:'',suggested_cost_item_id:''}]};

test('only reviewed proposals enter the draft, with their origin and no price',()=>{
 const r=addReviewed(empty,[make('item','pending','Pendiente'),make('item','rejected','Rechazada'),
  make('item','accepted','Plancha ficticia',{quantity:'12',unit_raw:'und'}),
  make('item','corrected','Original',{quantity:'1'},{description:'Flete ficticio',quantity:'1',unit_raw:'GLB'})]);
 assert.deepEqual(r.draft.items.map(i=>[i.description,i.quantity,i.unit_code,i.suggested_cost_item_id]),[['Plancha ficticia','12','und',''],['Flete ficticio','1','GLB','']]);
 assert.ok(r.draft.items[0].technical_specification.includes('alcance-ficticio.xlsx, hoja Alcance, celdas A13:P13 (revisión 2)'));
 assert.ok(r.draft.items[1].technical_specification.includes('Partida global.'));
 assert.equal(r.added,2);
});

test('existing values are never replaced and repeating adds nothing',()=>{
 const draft:Draft={...empty,requestedService:'Servicio aprobado',scope:'Alcance aprobado',items:[{item_type:'material',description:'Plancha ficticia',quantity:'10',unit_code:'und',technical_specification:'Nota aprobada',suggested_cost_item_id:''}]};
 const frozen=JSON.stringify(draft);
 const input=[make('requested_service','accepted','Otro servicio'),make('scope','accepted','Retirar cubierta'),make('item','accepted','PLANCHA FICTICIA',{quantity:'12',unit_raw:'und'})];
 const r=addReviewed(draft,input);
 assert.equal(JSON.stringify(draft),frozen);
 assert.equal(r.draft.requestedService,'Servicio aprobado');
 assert.equal(r.draft.scope,'Alcance aprobado\nRetirar cubierta');
 assert.deepEqual(r.draft.items,draft.items);
 assert.equal(r.skipped.length,2);
 assert.equal(addReviewed(r.draft,input).added,0);
});

test('the item limit of the save operation is respected',()=>{
 const r=addReviewed(empty,Array.from({length:maxItems+3},(_,i)=>make('item','accepted','Partida ficticia '+i)));
 assert.equal(r.draft.items.length,maxItems);assert.equal(r.skipped.length,3);
});
