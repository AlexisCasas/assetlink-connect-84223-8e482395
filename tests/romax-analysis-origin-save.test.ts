// Synthetic data only. The document origin must survive: accept -> add to draft -> save -> open again.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {addReviewed,type Draft} from '../src/components/provider/romaxDocumentAnalysis.ts';
import {itemPayload,ownOrigin,saveFunction,sendsOrigin,type OriginFlags} from '../src/components/provider/romaxAnalysisSave.ts';
import type {Candidate} from '../src/components/provider/romaxExtraction.ts';

const candidate=(ordinal:number,description:string,quantity:string,unit:string):Candidate=>({
 ordinal,revision:1,kind:'item',decision:'accepted',proposal:{description,quantity,unit_raw:unit,code:String(ordinal)},correction:null,
 location:{sheet:'Alcance',cells:'A'+(ordinal+2)+':D'+(ordinal+2)}} as unknown as Candidate);
const empty:Draft={requestedService:'',scope:'',missingInformation:'',technicalConsiderations:'',risks:'',items:[{item_type:'material',description:'',quantity:'',unit_code:'',technical_specification:'',suggested_cost_item_id:''}]};
const reviewed=()=>addReviewed(empty,['Luminarias ficticias|12|und','Pintura ficticia|85|m2','Limpieza ficticia|1|glb'].map((s,i)=>{
 const [d,q,u]=s.split('|');
 return {candidate:candidate(i+1,d,q,u),filename:'PRUEBA_FICTICIA_ROMAX.xlsx',attachment_id:'11111111-1111-4111-8111-111111111111',run_id:'22222222-2222-4222-8222-222222222222'};
})).draft;

/** What the database does: v2 has no column for an origin, v3 stores what it receives. */
const server=(fn:string,items:Record<string,unknown>[])=>items.map(i=>({...i,source_reference:fn.endsWith('_v3')?(i.source_reference??null):null}));
/** What the screen does when it opens the saved analysis again. */
const reopen=(rows:Record<string,unknown>[],flags:OriginFlags)=>rows.map(r=>({...r,source_reference:ownOrigin(r.source_reference,flags)}));
const save=(draft:Draft,flags:OriginFlags)=>{
 const fn=saveFunction(flags);
 return {fn,rows:server(fn,draft.items.filter(i=>i.description).map(i=>itemPayload(i,flags)))};
};

test('the Preview flags of the rehearsal (document origin only) keep the origin after saving and reopening',()=>{
 const flags={historyReference:false,documentOrigin:true};
 const {fn,rows}=save(reviewed(),flags);
 assert.equal(fn,'romax_save_opportunity_analysis_v3');
 assert.equal(rows.length,3);
 const again=reopen(rows,flags) as {source_reference:{type:string;filename:string;decision:string;location:{sheet:string}}|null}[];
 for(const r of again){
  assert.equal(r.source_reference?.type,'document_proposal');
  assert.equal(r.source_reference?.filename,'PRUEBA_FICTICIA_ROMAX.xlsx');
  assert.equal(r.source_reference?.decision,'accepted');
  assert.equal(r.source_reference?.location.sheet,'Alcance');
 }
});

test('regression: before the fix, document origin alone saved with v2 and lost every origin',()=>{
 const flags={historyReference:false,documentOrigin:true};
 const oldChoice=flags.historyReference?'romax_save_opportunity_analysis_v3':'romax_save_opportunity_analysis_v2';
 assert.equal(oldChoice,'romax_save_opportunity_analysis_v2');
 assert.notEqual(saveFunction(flags),oldChoice);
});

test('both flags on still keep document and historical origins',()=>{
 const flags={historyReference:true,documentOrigin:true};
 const historical={type:'historical_quote_line',reference:'COT-FICTICIA',title:'x'};
 const draft=reviewed();draft.items.push({item_type:'other',description:'Con referencia',quantity:'1',unit_code:'und',technical_specification:'',suggested_cost_item_id:'',source_reference:historical});
 const again=reopen(save(draft,flags).rows,flags) as {source_reference:{type:string}|null}[];
 assert.deepEqual(again.map(r=>r.source_reference?.type),['document_proposal','document_proposal','document_proposal','historical_quote_line']);
});

test('with both flags off nothing is sent and the old function is used',()=>{
 const flags={historyReference:false,documentOrigin:false};
 const {fn,rows}=save(reviewed(),flags);
 assert.equal(fn,'romax_save_opportunity_analysis_v2');
 assert.equal(sendsOrigin(flags),false);
 assert.ok(rows.every(r=>r.source_reference===null));
 assert.ok(itemPayload(reviewed().items[0],flags) && !('source_reference' in itemPayload(reviewed().items[0],flags)));
});

test('an origin whose own feature is off is neither sent nor shown',()=>{
 const onlyHistory={historyReference:true,documentOrigin:false};
 assert.equal(itemPayload(reviewed().items[0],onlyHistory).source_reference,null);
 const onlyDocument={historyReference:false,documentOrigin:true};
 assert.equal(ownOrigin({type:'historical_quote_line'},onlyDocument),null);
 assert.equal(ownOrigin({type:'unknown'},{historyReference:true,documentOrigin:true}),null);
 assert.equal(ownOrigin(null,onlyDocument),null);
});

test('saving the same reviewed draft twice sends identical payloads (no new version for no change)',()=>{
 const flags={historyReference:false,documentOrigin:true};
 const d=reviewed();
 assert.equal(JSON.stringify(save(d,flags).rows),JSON.stringify(save(d,flags).rows));
});
