import test from 'node:test';
import assert from 'node:assert/strict';
import {canExtract,locationLabel,parseJobs,parseCandidates,parseEvidence,latestJobs} from '../src/components/provider/romaxExtraction.ts';
import type {Attachment} from '../src/components/provider/romaxRequestList.ts';
const a={id:'a',source_system:'gmail',availability_status:'released_unscanned',scan_status:'pending',processing_status:'downloaded',size_bytes:1024,mime_type:'application/pdf'} as Attachment;
const job={job_id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',attachment_id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',generation:1,status:'partial',parser_version:'pdf-v1',source_hash:'a'.repeat(64),attempts:1,created_at:'2026-11-28T20:00:00Z',finished_at:'2026-11-28T20:00:01Z',error_code:'no_text',run_id:'cccccccc-cccc-4ccc-8ccc-cccccccccccc'};
const c={ordinal:1,kind:'scope',proposal:{description:'Synthetic',flags:[]},location:{page:1,block:2},excerpt:'Synthetic',revision:0,decision:'pending',correction:null};
test('eligible only four retained pilot formats',()=>{for(const mime_type of ['application/pdf','text/plain','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.openxmlformats-officedocument.wordprocessingml.document'])assert.equal(canExtract({...a,mime_type}),true);assert.equal(canExtract({...a,mime_type:'image/png'}),false);assert.equal(canExtract({...a,scan_status:'infected'}),false);assert.equal(canExtract({...a,availability_status:'metadata_only'}),false);assert.equal(canExtract({...a,size_bytes:10485761}),false);});
test('all provenance labels',()=>{assert.equal(locationLabel({page:1,block:2}),'Página 1 · Bloque 2');assert.equal(locationLabel({sheet:'A',sheet_index:1,cells:'A1:B1'}),'Hoja A (#1) · A1:B1');assert.equal(locationLabel({table:1,row:2,cell:3,paragraph:4}),'Tabla 1 · Fila 2 · Celda 3 · Párrafo 4');assert.equal(locationLabel({paragraph:2}),'Párrafo 2');assert.equal(locationLabel({line:3}),'Línea 3');});
test('job page and unknown state denied',()=>{assert.equal(parseJobs([job]).length,1);assert.throws(()=>parseJobs([{...job,status:'invented'}]));assert.throws(()=>parseJobs([job,job]));assert.throws(()=>parseJobs(Array(51).fill(job)));});
test('latest chooses timestamp not generation across configs',()=>{const old={...job,generation:9,created_at:'2026-11-28T19:00:00Z',job_id:'dddddddd-dddd-4ddd-8ddd-dddddddddddd'};const jobs=parseJobs([old,job]);assert.equal(latestJobs(jobs).get(job.attachment_id)?.job_id,job.job_id);});
test('candidate shape and correction contract',()=>{assert.equal(parseCandidates([c])[0].excerpt,'Synthetic');assert.throws(()=>parseCandidates([{...c,location:{page:0,block:1}}]));assert.throws(()=>parseCandidates([{...c,proposal:{description:'Synthetic',price:1}}]));assert.throws(()=>parseCandidates([{...c,decision:'corrected'}]));assert.equal(parseCandidates([{...c,decision:'corrected',revision:1,correction:{description:'Corrected'}}])[0].correction?.description,'Corrected');});
test('evidence-only table block valid, invalid bounds denied',()=>{const e={ordinal:1,location:{table:1,row:2,cell:3,paragraph:1},excerpt:'12'};assert.equal(parseEvidence([e])[0].excerpt,'12');assert.throws(()=>parseEvidence([{...e,location:{table:1,row:2}}]));assert.throws(()=>parseEvidence([{...e,excerpt:'x'.repeat(4001)}]));});


test('real pilot fails closed for pending, blocked, unsupported and claimed clean documents',async()=>{
 const {realPilotDocumentStatus}=await import('../src/components/provider/romaxDocuments.ts');
 assert.equal(realPilotDocumentStatus(a),'pending');
 assert.equal(realPilotDocumentStatus({...a,scan_status:'clean'}),'pending');
 assert.equal(realPilotDocumentStatus({...a,scan_status:'infected'}),'blocked');
 assert.equal(realPilotDocumentStatus({...a,restriction_code:'unsafe'}),'blocked');
 assert.equal(realPilotDocumentStatus({...a,mime_type:'image/png'}),'unsupported');
 assert.equal(realPilotDocumentStatus({...a,size_bytes:10485761}),'unsupported');
});
