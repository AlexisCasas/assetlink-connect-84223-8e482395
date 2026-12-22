// DOC-ORIGIN-02. Synthetic data only. What must stay visible after review: where each text line came from,
// contradictions, missing data, and proposals whose review changed after they entered the draft.
import test from 'node:test';
import assert from 'node:assert/strict';
import {addReviewed,liveSources,type Draft,type Reviewed} from '../src/components/provider/romaxDocumentAnalysis.ts';
import type {Candidate,Proposal} from '../src/components/provider/romaxExtraction.ts';

const RUN='11111111-1111-4111-8111-111111111111',DOC='22222222-2222-4222-8222-222222222222';
const make=(ordinal:number,kind:string,proposal:Proposal,decision:Candidate['decision']='accepted',revision=1,correction:Proposal|null=null):Reviewed=>
 ({candidate:{ordinal,kind,proposal,decision,revision,correction,excerpt:'texto literal',location:{line:ordinal}},filename:'alcance-ficticio.txt',attachment_id:DOC,run_id:RUN});
const empty=():Draft=>({requestedService:'',scope:'',missingInformation:'',technicalConsiderations:'',risks:'',items:[],lineSources:[]});
const texts=[make(1,'requested_service',{description:'Servicio ficticio'}),make(2,'scope',{description:'Cambiar cobertura ficticia'}),
 make(3,'exclusion',{description:'Obras civiles'}),make(4,'risk',{description:'Trabajo en altura'}),make(5,'missing_information',{description:'Falta el plano'}),
 make(6,'risk',{description:'Riesgo rechazado'},'rejected'),make(7,'scope',{description:'Alcance pendiente'},'pending',0)];

test('each accepted text line keeps its document and place; pending and rejected leave no trace',()=>{
 const r=addReviewed(empty(),texts);
 assert.equal(r.added,5);
 assert.deepEqual(r.draft.lineSources!.map(s=>[s.field,s.line,s.candidate,s.decision]),[
  ['requested_service','Servicio ficticio',1,'accepted'],['scope_of_work','Cambiar cobertura ficticia',2,'accepted'],
  ['technical_considerations','Exclusión: Obras civiles',3,'accepted'],['risks','Trabajo en altura',4,'accepted'],['missing_information','Falta el plano',5,'accepted']]);
 assert.ok(r.draft.lineSources!.every(s=>s.filename==='alcance-ficticio.txt'&&s.attachment_id===DOC&&s.run_id===RUN));
 assert.doesNotMatch(JSON.stringify(r.draft),/price|precio|total/i);
 assert.equal(addReviewed(r.draft,texts).added,0,'importing again adds nothing');
});

test('a caller that does not keep text origins gets none',()=>{
 const {lineSources:_,...plain}=empty();
 assert.equal('lineSources' in addReviewed(plain,texts).draft,false);
});

test('an edited line stops claiming the document, and is not brought in a second time',()=>{
 const r=addReviewed(empty(),texts);
 const edited={...r.draft,risks:'Trabajo en altura con línea de vida'};
 assert.ok(!liveSources(edited).some(s=>s.field==='risks'));
 assert.equal(liveSources(edited).length,4);
 const again=addReviewed(edited,texts);
 assert.equal(again.added,0);
 assert.equal(again.draft.risks,'Trabajo en altura con línea de vida');
});

test('an imported item that the person edited is not duplicated',()=>{
 const input=[make(1,'item',{description:'Plancha ficticia',quantity:'12',unit_raw:'m2'})];
 const first=addReviewed(empty(),input).draft;
 first.items[0]={...first.items[0],description:'Plancha ficticia de 6 mm',quantity:'14'};
 const again=addReviewed(first,input);
 assert.equal(again.added,0);assert.equal(again.noted,0);assert.equal(again.draft.items.length,1);
});

test('contradictions are written in the pending list once and nothing is overwritten',()=>{
 const draft:Draft={...empty(),requestedService:'Servicio escrito',items:[{item_type:'other',description:'Pintura ficticia',quantity:'80',unit_code:'m2',technical_specification:'',suggested_cost_item_id:''}]};
 const input=[make(1,'requested_service',{description:'Otro servicio'}),make(2,'item',{description:'Pintura ficticia',quantity:'85',unit_raw:'m2'}),
  make(3,'item',{description:'Pintura ficticia',quantity:'3',unit_raw:'gal'})];
 const r=addReviewed(draft,input);
 assert.equal(r.noted,3);
 assert.equal(r.draft.requestedService,'Servicio escrito');
 assert.equal(r.draft.items[0].quantity,'80');
 assert.match(r.draft.missingInformation,/Pintura ficticia»: el análisis indica 80 m2 y el documento 85 m2\./);
 assert.match(r.draft.missingInformation,/dos unidades \(m2 y gal\)/);
 assert.doesNotMatch(r.draft.missingInformation,/alcance-ficticio/,'the pending list is printed for the client: no file names');
 const again=addReviewed(r.draft,input);
 assert.equal(again.noted,0);assert.equal(again.added,0);assert.equal(again.draft.missingInformation,r.draft.missingInformation);
});

test('missing and unreadable data stays visible and is never filled in',()=>{
 const r=addReviewed(empty(),[make(1,'item',{description:'Informe ficticio',quantity:null,quantity_raw:'1,250',unit_raw:'glb'}),
  make(2,'item',{description:'Andamio ficticio',quantity:null,unit_raw:null})]);
 assert.deepEqual(r.draft.items.map(i=>[i.quantity,i.unit_code]),[['','glb'],['','']]);
 assert.match(r.draft.items[0].technical_specification,/Cantidad escrita en el documento sin interpretar: «1,250»/);
 assert.doesNotMatch(r.draft.items[1].technical_specification,/sin interpretar/);
});

test('a proposal rejected or corrected after entering the draft is reported, not silently changed',()=>{
 const p={description:'Perno ficticio',quantity:'10',unit_raw:'und'};
 const draft=addReviewed(empty(),[make(1,'item',p),texts[3]]).draft;
 const rejected=addReviewed(draft,[make(1,'item',p,'rejected',2),make(4,'risk',{description:'Trabajo en altura'},'rejected',2)]);
 assert.equal(rejected.added,0);assert.equal(rejected.skipped.length,2);
 assert.ok(rejected.skipped.every(s=>/ahora está rechazada/.test(s.reason)));
 assert.deepEqual(rejected.draft.items,draft.items);
 const corrected=addReviewed(draft,[make(1,'item',p,'corrected',2,{...p,quantity:'12'})]);
 assert.equal(corrected.draft.items[0].quantity,'10');
 assert.match(corrected.skipped[0].reason,/se corrigió después/);
});
