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
const reopen=(rows:Record<string,unknown>[])=>rows.map(r=>({...r,source_reference:ownOrigin(r.source_reference)}));
const save=(draft:Draft,flags:OriginFlags)=>{
 const items=draft.items.filter(i=>i.description),carried={items,lineSources:draft.lineSources},fn=saveFunction(flags,carried);
 return {fn,rows:server(fn,items.map(i=>itemPayload(i,sendsOrigin(flags,carried))))};
};

test('the Preview flags of the rehearsal (document origin only) keep the origin after saving and reopening',()=>{
 const flags={historyReference:false,documentOrigin:true};
 const {fn,rows}=save(reviewed(),flags);
 assert.equal(fn,'romax_save_opportunity_analysis_v3');
 assert.equal(rows.length,3);
 const again=reopen(rows) as {source_reference:{type:string;filename:string;decision:string;location:{sheet:string}}|null}[];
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
 const again=reopen(save(draft,flags).rows) as {source_reference:{type:string}|null}[];
 assert.deepEqual(again.map(r=>r.source_reference?.type),['document_proposal','document_proposal','document_proposal','historical_quote_line']);
});

test('with every flag off and no stored origin, nothing is sent and the old function is used',()=>{
 const flags={historyReference:false,documentOrigin:false};
 const plain:Draft={...empty,items:[{item_type:'other',description:'Escrita a mano',quantity:'1',unit_code:'und',technical_specification:'',suggested_cost_item_id:''}]};
 const {fn,rows}=save(plain,flags);
 assert.equal(fn,'romax_save_opportunity_analysis_v2');
 assert.equal(sendsOrigin(flags),false);
 assert.ok(rows.every(r=>r.source_reference===null));
 assert.ok(!('source_reference' in itemPayload(plain.items[0],false)));
});

test('an origin already saved is kept when its flag is off: saving again must not erase it',()=>{
 // Production had history reference on and document origin off: the next save dropped every document origin.
 for(const flags of [{historyReference:true,documentOrigin:false},{historyReference:false,documentOrigin:false}]){
  const {fn,rows}=save(reviewed(),flags);
  assert.equal(fn,'romax_save_opportunity_analysis_v3');
  assert.ok((reopen(rows) as {source_reference:{type:string}|null}[]).every(r=>r.source_reference?.type==='document_proposal'));
 }
 assert.equal(ownOrigin({type:'unknown'}),null);
 assert.equal(ownOrigin(null),null);
});

test('text origins need v4, by flag or because the version already carries them',()=>{
 const off={historyReference:true,documentOrigin:true};
 assert.equal(saveFunction({...off,lineOrigin:true}),'romax_save_opportunity_analysis_v4');
 assert.equal(saveFunction(off,{lineSources:[{}]}),'romax_save_opportunity_analysis_v4');
 assert.equal(saveFunction(off,{lineSources:[]}),'romax_save_opportunity_analysis_v3');
});

test('saving the same reviewed draft twice sends identical payloads (no new version for no change)',()=>{
 const flags={historyReference:false,documentOrigin:true};
 const d=reviewed();
 assert.equal(JSON.stringify(save(d,flags).rows),JSON.stringify(save(d,flags).rows));
});

test('re-adding the accepted proposals to a version saved WITHOUT origin gives each item its origin and duplicates nothing',()=>{
 const input=['Luminarias ficticias|12|und','Pintura ficticia|85|m2','Limpieza ficticia|1|glb'].map((s,i)=>{const [d,q,u]=s.split('|');
  return {candidate:candidate(i+1,d,q,u),filename:'PRUEBA_FICTICIA_ROMAX.xlsx',attachment_id:'11111111-1111-4111-8111-111111111111',run_id:'22222222-2222-4222-8222-222222222222'};});
 const manual:Draft={...empty,items:input.map(r=>({item_type:'other',description:r.candidate.proposal.description,quantity:String(r.candidate.proposal.quantity),unit_code:String(r.candidate.proposal.unit_raw),technical_specification:'x',suggested_cost_item_id:'',source_reference:null}))};
 const frozen=JSON.stringify(manual);
 const r=addReviewed(manual,input);
 assert.equal(JSON.stringify(manual),frozen);                       // the stored draft is not modified in place
 assert.equal(r.draft.items.length,3);                                // nothing duplicated
 assert.deepEqual(r.draft.items.map(i=>i.description),manual.items.map(i=>i.description));
 assert.ok(r.draft.items.every(i=>(i.source_reference as {type:string})?.type==='document_proposal'));
 assert.deepEqual(r.draft.items.map(i=>[i.quantity,i.unit_code,i.technical_specification]),manual.items.map(i=>[i.quantity,i.unit_code,i.technical_specification]));
 assert.equal(addReviewed(r.draft,input).added,0);                    // repeating again adds nothing
 const flags={historyReference:false,documentOrigin:true};
 const again=reopen(save(r.draft,flags).rows) as {source_reference:{type:string}|null}[];
 assert.ok(again.every(x=>x.source_reference?.type==='document_proposal'));
});

test('a same-named item with another quantity is not touched and not given an origin',()=>{
 const c={candidate:candidate(1,'Pintura ficticia','85','m2'),filename:'f.xlsx',attachment_id:'11111111-1111-4111-8111-111111111111',run_id:'22222222-2222-4222-8222-222222222222'};
 const d:Draft={...empty,items:[{item_type:'other',description:'Pintura ficticia',quantity:'80',unit_code:'m2',technical_specification:'',suggested_cost_item_id:'',source_reference:null}]};
 const r=addReviewed(d,[c]);
 assert.equal(r.added,0);assert.equal(r.skipped.length,1);assert.equal(r.draft.items[0].source_reference,null);
});
