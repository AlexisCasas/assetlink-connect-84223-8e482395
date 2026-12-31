// DOC-ORIGIN-01. Synthetic data only. The application side of the journey, end to end, with the reader's
// output replaced by fixtures: the person chooses an attachment, sees what could and could not be read, reviews,
// adds to the draft, complements with a historical reference, and what would be saved carries no price.
import test from 'node:test';
import assert from 'node:assert/strict';
import {canExtract,readingState,readingLabels,limitationNote,latestJobs,type Candidate,type ExtractionJob} from '../src/components/provider/romaxExtraction.ts';
import {addReviewed,type Draft} from '../src/components/provider/romaxDocumentAnalysis.ts';
import {addHistoricalReference,classifyLines,type Header,type Line} from '../src/components/provider/romaxHistoricalReference.ts';
import type {Attachment} from '../src/components/provider/romaxRequestList.ts';

const XLSX='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const att=(id:string,filename:string,mime:string):Attachment=>({id,opportunity_id:'op1',filename,mime_type:mime,size_bytes:5000,processing_status:'downloaded',created_at:'2026-01-01T00:00:00Z',
 source_system:'gmail',availability_status:'quarantined',scan_status:'pending',restriction_code:null});
const job=(o:Partial<ExtractionJob>):ExtractionJob=>({job_id:'j1',attachment_id:'a1',generation:1,status:'succeeded',parser_version:'xlsx-restricted-v2',source_hash:'a'.repeat(64),attempts:1,created_at:'2026-01-02T00:00:00Z',finished_at:null,error_code:null,run_id:'11111111-1111-4111-8111-111111111111',...o});
const cand=(ordinal:number,kind:string,description:string,decision:Candidate['decision'],extra:Partial<Candidate['proposal']>={},correction:Candidate['proposal']|null=null):Candidate=>
 ({ordinal,kind,proposal:{description,...extra},location:{sheet:'Metrados',sheet_index:1,cells:'A'+(ordinal+1)+':F'+(ordinal+1)},excerpt:'texto literal',revision:decision==='pending'?0:1,decision,correction});

test('step 1: only readable formats of this request can be chosen; an image or a scan says so plainly', () => {
  assert.equal(canExtract(att('a1','alcance.xlsx',XLSX)),true);
  assert.equal(canExtract(att('a2','foto.png','image/png')),false,'images are not read: there is no OCR');
  assert.equal(canExtract(att('a3','plano.jpg','image/jpeg')),false);
  assert.equal(canExtract({...att('a4','x.xlsx',XLSX),scan_status:'clean'}),true,'a clean receipt does not take the reading away');
  assert.equal(canExtract({...att('a4','x.xlsx',XLSX),scan_status:'infected'}),false);
  assert.equal(canExtract({...att('a5','x.xlsx',XLSX),restriction_code:'blocked'}),false);
  assert.match(limitationNote(job({status:'failed',error_code:'no_text'}),'application/pdf')!,/OCR/);
});

test('step 2-3: what the person sees at each state, including incomplete readings', () => {
  assert.equal(readingLabels[readingState(job({status:'queued',run_id:null}))],'Pendiente de escaneo');
  assert.equal(readingLabels[readingState(job({status:'running'}))],'En procesamiento');
  assert.equal(readingLabels[readingState(job({status:'succeeded'}))],'Listo para revisar');
  assert.equal(readingLabels[readingState(job({status:'unsupported',error_code:'unsupported_format'}))],'Rechazado');
  assert.equal(readingLabels[readingState(job({status:'failed',error_code:'worker_error'}))],'Error');
  assert.match(limitationNote(job({status:'partial',error_code:'limit'}),XLSX)!,/límite de lectura/);
  assert.match(limitationNote(job({status:'partial',error_code:null}),'application/pdf')!,/sin columnas/);
  const newer=job({job_id:'j2',generation:2,created_at:'2026-01-03T00:00:00Z'});
  assert.equal(latestJobs([job({}),newer]).get('a1')!.job_id,'j2','only the newest reading of each document is offered');
});

const base:Draft={requestedService:'',scope:'Alcance escrito a mano',missingInformation:'',technicalConsiderations:'Nota previa',risks:'',
 items:[{item_type:'service',description:'Partida propia',quantity:'7',unit_code:'und',technical_specification:'detalle propio',suggested_cost_item_id:'cat-1'}]};
const reviewed=[
 cand(1,'scope','Cambio de cobertura en nave 2','accepted'),
 cand(2,'item','Plancha policarbonato','accepted',{quantity:'12.5',unit_raw:'m2',specification:'6 mm'}),
 cand(3,'item','Informe final','accepted',{quantity:'1,250',quantity_raw:'1,250',unit_raw:'glb'}),
 cand(4,'item','Pernos','corrected',{quantity:'999',unit_raw:'und'},{description:'Pernos de anclaje',quantity:'40',unit_raw:'und'}),
 cand(5,'item','Andamio','rejected',{quantity:'3',unit_raw:'und'}),
 cand(6,'item','Retiro de escombros','pending',{quantity:'2',unit_raw:'m3'}),
 cand(7,'item','Pintura sin cantidad','accepted',{unit_raw:'m2'}),
].map(candidate=>({candidate,filename:'alcance-ficticio.xlsx',attachment_id:'22222222-2222-4222-8222-222222222222',run_id:'11111111-1111-4111-8111-111111111111'}));

test('step 4-5: only reviewed proposals enter; what was written stays; nothing is invented', () => {
  const r=addReviewed(base,reviewed);
  assert.equal(r.draft.scope,'Alcance escrito a mano\nCambio de cobertura en nave 2');
  assert.equal(r.draft.technicalConsiderations,'Nota previa');
  assert.deepEqual(r.draft.items[0],base.items[0],'the written item is untouched');
  const names=r.draft.items.map(i=>i.description);
  assert.deepEqual(names,['Partida propia','Plancha policarbonato','Informe final','Pernos de anclaje','Pintura sin cantidad']);
  const by=(d:string)=>r.draft.items.find(i=>i.description===d)!;
  assert.equal(by('Plancha policarbonato').quantity,'12.5');
  assert.equal(by('Informe final').quantity,'','a quantity that is not a plain number is not copied');
  assert.equal(by('Pernos de anclaje').quantity,'40','the person correction wins over the reader');
  assert.equal(by('Pintura sin cantidad').quantity,'');
  assert.ok(!names.includes('Andamio')&&!names.includes('Retiro de escombros'));
  for(const i of r.draft.items.slice(1))assert.equal(i.suggested_cost_item_id,'');
});

test('the origin in the document is kept, structured, and carries no price', () => {
  const r=addReviewed(base,reviewed);
  const item=r.draft.items.find(i=>i.description==='Pernos de anclaje')!;
  assert.deepEqual(item.source_reference,{type:'document_proposal',attachment_id:'22222222-2222-4222-8222-222222222222',run_id:'11111111-1111-4111-8111-111111111111',
   candidate:4,revision:1,decision:'corrected',filename:'alcance-ficticio.xlsx',location:{sheet:'Metrados',sheet_index:1,cells:'A5:F5'}});
  assert.match(item.technical_specification,/Origen documental: alcance-ficticio\.xlsx, hoja Metrados, celdas A5:F5/);
  assert.equal(r.draft.items[0].source_reference,undefined,'the hand-written item has no document origin');
  assert.doesNotMatch(JSON.stringify(r.draft),/price|precio|unit_price|total/i,'no price anywhere in the draft');
});

test('step 5-6: the draft can be complemented with a historical reference without losing document origins', () => {
  const doc=addReviewed(base,reviewed);
  const header:Header={id:'h1',source:'historico_importado',reference:'SYN-9',title:'Cobertura anterior',date:null,clientId:null,siteId:null,clientName:null,siteName:null,saleConfirmed:true,priceReview:'pending'};
  const lines:Line[]=[{id:'l1',section:'service',order:1,description:'Cobertura histórica',unit:'glb',quantity:1,unitPrice:5000,lineTotal:5000,currency:'PEN',note:null,extractedStatus:'extracted_unverified'}];
  const chosen=classifyLines(lines,[])[0];
  const both=addHistoricalReference(doc.draft as never,{header,chosen,children:[chosen],confirmedAt:'2026-01-05T00:00:00Z'});
  assert.equal(both.added,true);
  const items=both.draft.items;
  assert.equal(items.length,doc.draft.items.length+1);
  assert.deepEqual(items.slice(0,doc.draft.items.length),doc.draft.items,'document items and the written one are intact');
  const hist=items[items.length-1];
  assert.equal(hist.quantity,'');assert.equal(hist.unit_code,'');
  assert.equal((hist.source_reference as {type:string}).type,'historical_quote_line');
  // and the other way round: a document import after the reference keeps the reference.
  const again=addReviewed(both.draft as never,reviewed);
  assert.equal(again.added,0,'importing again adds nothing');
  assert.equal(again.draft.items.length,items.length);
  assert.ok(again.draft.items.some(i=>(i.source_reference as {type?:string}|undefined)?.type==='historical_quote_line'));
});
