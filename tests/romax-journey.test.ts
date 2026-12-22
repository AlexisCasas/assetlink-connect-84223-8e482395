// The pure part of the journey, chained: mail text -> visit suggestion -> person decision -> visit result -> analysis draft -> gaps -> saved quote model.
// Synthetic data only. The database part runs in .github/workflows/romax-journey.yml.
import test from 'node:test';
import assert from 'node:assert/strict';
import {suggestVisit,effectiveVisit} from '../src/components/provider/romaxVisit.ts';
import {addVisitResults,analysisGaps,validateVisitResult,emptyVisitForm} from '../src/components/provider/romaxVisitResults.ts';
import {DEFAULT_EXTRAS,DEFAULT_NOTES} from '../src/components/provider/romaxQuoteExport.ts';
import {buildDetailed,toClientXlsx,toInternalXlsx,type DetailedInput} from '../src/components/provider/romaxQuoteDetailed.ts';

const mail={subject:'Cotización - cambio de cableado del tablero, sede Norte',snippet:'Estimados, solicitamos cotizar el cambio del cableado del tablero general. Necesitamos coordinar una visita técnica a la sede Norte antes de enviar la propuesta.'};
const noVisit={subject:'Cotización - reposición de luminarias',snippet:'Requerimos cotizar la reposición de 20 luminarias iguales. No se requiere visita técnica, la ubicación ya la conocen.'};

test('visit needed: suggestion, human decision, results, draft, gaps, then a quote that adds up',async()=>{
 const s=suggestVisit({...mail,attachments:0});
 assert.equal(s.value,'required');assert.ok(s.evidence.length>0,'evidence is shown');
assert.deepEqual(effectiveVisit(s,undefined),{bucket:'required',byPerson:false},'before a person decides it is only a suggestion');
 const form={...emptyVisitForm(),visitedOn:'2027-01-08',technician:'Técnico Sintético',summary:'Cableado antiguo en el tablero general.',missing:'Plano unifilar',
  items:[{item_type:'material' as const,description:'Cable sintético',quantity:'10',unit_code:'M',note:''},{item_type:'labor' as const,description:'Instalación sintética',quantity:'',unit_code:'und',note:''}]};
 const v=validateVisitResult(form,'2027-01-11');assert.ok(v.ok);if(!v.ok)return;
 const result={opportunity_id:'o',revision:1,visited_on:v.value.visitedOn,technician:v.value.technician,summary:v.value.summary,conditions:'',missing:v.value.missing,actor_name:'Ana',created_at:'2027-01-08T10:00:00Z',
  items:v.value.items.map(i=>({...i,quantity:i.quantity||null}))};
 const {draft}=addVisitResults({requestedService:'',scope:'',missingInformation:'',technicalConsiderations:'',risks:'',items:[]},result);
 const gaps=analysisGaps(draft).map(g=>g.code);
 assert.ok(gaps.includes('quantity')&&gaps.includes('service'),'what the visit did not say is reported, not invented');
 assert.equal(draft.items.every(i=>i.suggested_cost_item_id===''),true,'no price or resource chosen by the system');
 // A person completes the quantity; prices are entered by a person (origin manual) and the version is saved by the database.
 const line=(id:string,d:string,u:string,price:string,qty:string)=>({analysis_item_id:id,description:d,quantity:qty,unit_code:u,unit_price:price,line_total:(Number(qty)*Number(price)).toFixed(2),price_origin:'manual',price_reason:'MOTIVO-INTERNO',price_rate:null,needs_review:false});
 const quote={version_number:1,quote_status:'draft',is_simulation:true,subtotal:'300.00',igv:'54.00',total:'354.00',lines:[line('a','Cable sintético','M','20.00','10'),line('b','Instalación sintética','und','100.00','1')]};
 const input:DetailedInput={quote:quote as never,identity:{client:'Cliente de prueba',site:'Sede de prueba',service:'Servicio de prueba',reference:'JOURNEY'},itemTypes:{a:'material',b:'labor'},categories:{},
  extras:DEFAULT_EXTRAS.map(e=>({...e})),markupIncluded:false,generatedOn:'2027-01-11T00:00:00Z',notes:{security:DEFAULT_NOTES.security,clarifications:DEFAULT_NOTES.clarifications,validity:DEFAULT_NOTES.validity,payment:DEFAULT_NOTES.payment,delivery:DEFAULT_NOTES.delivery}};
 const d=buildDetailed(input);
 assert.deepEqual([d.subtotal,d.igv,d.total],[300,54,354]);
 const client=Buffer.from(await toClientXlsx(d,input)).toString('latin1'),internal=await toInternalXlsx(d,input);
 assert.ok(internal.length>0);assert.ok(!client.includes('MOTIVO-INTERNO'));
 // A total that does not match the saved version is refused.
 assert.throws(()=>buildDetailed({...input,quote:{...quote,total:'999.00'} as never}));
});

test('no visit needed: a person can still go on with the information available, and nothing forces a visit',()=>{
 const s=suggestVisit({...noVisit,attachments:0});
 assert.equal(s.value,'probably_not');assert.match(s.evidence[0].excerpt,/No se requiere visita/);
 const draft={requestedService:'Reposición de luminarias',scope:'Reponer 20 luminarias.',missingInformation:'',technicalConsiderations:'',risks:'',items:[{item_type:'material' as const,description:'Luminaria',quantity:'20',unit_code:'und',technical_specification:'',suggested_cost_item_id:''}]};
 assert.ok(!analysisGaps(draft).some(g=>g.code==='quantity'||g.code==='service'));
});

test('an unclear request stays "to define"',()=>assert.equal(suggestVisit({subject:'Consulta',snippet:'Buenos días, necesito información.',attachments:0}).value,'undefined'));
