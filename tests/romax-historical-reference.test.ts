// Synthetic data only. Reuse of earlier work: related quotations with reasons, line types, and adding ONE chosen line
// to an unsaved draft without copying quantities or prices.
import test from 'node:test';
import assert from 'node:assert/strict';
import {rankHistory,classifyLines,addHistoricalReference,finishedLines,addFinishedReference,tokens,type Header,type Line,type Review} from '../src/components/provider/romaxHistoricalReference.ts';

const H=(o:Partial<Header>&{id:string}):Header=>({source:'historico_importado',reference:'SYN-001',title:'Cambio de cobertura de techo',date:'2026-05-01',clientId:null,siteId:null,clientName:null,siteName:null,saleConfirmed:true,priceReview:'pending',...o});
const L=(o:Partial<Line>&{id:string;order:number}):Line=>({section:'service',description:'Linea',unit:'und',quantity:5,unitPrice:100,lineTotal:500,currency:'PEN',note:null,extractedStatus:'extracted_unverified',...o});
const empty={requestedService:'',scope:'',missingInformation:'',technicalConsiderations:'',risks:'',items:[]};

test('related quotations come with the reasons a person can check', () => {
  const ranked=rankHistory([
    H({id:'a',clientId:'c1',siteId:'s1',title:'Cambio de cobertura policarbonato lobby'}),
    H({id:'b',clientId:'c2',title:'Pintado de ductos'}),
    H({id:'c',clientId:'c1',title:'Pintado de ductos'}),
  ],{clientId:'c1',siteId:'s1',texts:['Cambio de techo de policarbonato - lobby']});
  assert.deepEqual(ranked.map(r=>r.header.id),['a','c']);
  assert.deepEqual(ranked[0].reasons.slice(0,2),['Mismo cliente','Misma sede']);
  assert.match(ranked[0].reasons[2],/Palabras en común: .*lobby.*policarbonato/);
  assert.deepEqual(ranked[1].reasons,['Mismo cliente']);
  assert.equal(ranked.find(r=>r.header.id==='b'),undefined,'no reason, no result');
});
test('a search narrows by words and says so; accents and plurals do not matter', () => {
  const rows=[H({id:'a',title:'Reparación de coches tipo L'}),H({id:'b',title:'Ventiladores'})];
  const r=rankHistory(rows,{clientId:null,siteId:null,texts:[],query:'reparacion coche'});
  assert.deepEqual(r.map(x=>x.header.id),['a']);assert.ok(r[0].reasons.includes('Coincide con su búsqueda'));
  assert.deepEqual(tokens('Instalación de 12 ventiladores'),['ventilador']);
});

const lines:Line[]=[
  L({id:'p',order:1,description:'Diagnóstico (global)',note:'PDF 1. PROPUESTA ECONÓMICA; Grupo 1',unitPrice:null,quantity:1,lineTotal:15000}),
  L({id:'d1',order:2,description:'Levantamiento de datos',note:'subpartida incluida, sin precio visible',unitPrice:null,quantity:null,lineTotal:null}),
  L({id:'alt',order:3,description:'Si se opta por acero',note:'Opción alterna',unitPrice:null,quantity:null,lineTotal:null}),
  L({id:'x',order:4,description:'Concepto dudoso',unitPrice:null,quantity:null,lineTotal:null,note:null}),
  L({id:'i',section:'material',order:1,description:'Plancha',unit:'und',quantity:10,unitPrice:80,lineTotal:800}),
];
test('global, included, alternative and doubtful lines are told apart; nothing is verified unless a person did it', () => {
  const c=classifyLines(lines,[]);const by=(id:string)=>c.find(x=>x.line.id===id)!;
  assert.equal(by('p').role,'priced_parent');assert.equal(by('d1').role,'included_detail');assert.equal(by('d1').parentId,'p');
  assert.equal(by('alt').role,'alternative');assert.equal(by('x').role,'needs_review');assert.equal(by('i').role,'individually_priced');
  assert.ok(c.every(x=>!x.verified&&x.roleBy==='sugerida'),'suggestions are never verifications');
  assert.deepEqual(['p','d1','alt','x','i'].map(id=>by(id).addable),['yes','no','no','with_warning','yes']);
});
test('a person review wins, marks the line verified and supplies the antecedent they confirmed', () => {
  const r:Review[]=[{id:'r1',lineId:'x',role:'individually_priced',state:'confirmed',quantity:3,unit:'glb',unitPrice:200,lineTotal:600,at:'2026-01-02'},
   {id:'r0',lineId:'x',role:'alternative',state:'needs_review',quantity:null,unit:null,unitPrice:null,lineTotal:null,at:'2026-01-01'}];
  const x=classifyLines(lines,r).find(c=>c.line.id==='x')!;
  assert.equal(x.role,'individually_priced');assert.equal(x.verified,true);assert.equal(x.roleBy,'persona');assert.equal(x.addable,'yes');
  assert.deepEqual([x.antecedent.quantity,x.antecedent.unit,x.antecedent.unitPrice],[3,'glb',200]);
  const unconfirmed=classifyLines(lines,[{id:'r2',lineId:'i',role:'individually_priced',state:'needs_review',quantity:99,unit:'x',unitPrice:1,lineTotal:1,at:'2026-02-01'}]).find(c=>c.line.id==='i')!;
  assert.equal(unconfirmed.verified,false);assert.equal(unconfirmed.antecedent.quantity,10,'a review that is not confirmed never replaces the extracted antecedent');
});

const header=H({id:'h1',reference:'SYN-0209'});
const pick=(c:ReturnType<typeof classifyLines>,id:string)=>({header,chosen:c.find(x=>x.line.id===id)!,children:c,confirmedAt:'2026-12-23T10:00:00Z'});
test('a chosen line is appended with its origin; quantity, unit, price and catalogue stay empty', () => {
  const c=classifyLines(lines,[]);
  const r=addHistoricalReference(empty,pick(c,'p'));
  assert.equal(r.added,true);const it=r.draft.items[0];
  assert.equal(it.description,'Diagnóstico (global)');assert.equal(it.quantity,'');assert.equal(it.unit_code,'');assert.equal(it.suggested_cost_item_id,'');
  assert.equal(it.source_reference?.type,'historical_quote_line');
  assert.equal(it.source_reference?.type==='historical_quote_line'&&it.source_reference.line_id,'p');
  assert.match(it.technical_specification,/SYN-0209/);assert.match(it.technical_specification,/incluía: Levantamiento de datos/);
  assert.doesNotMatch(JSON.stringify([it.description,it.quantity,it.technical_specification]),/15000|15,000|\b800\b|\b500\b/,'no historical amount or quantity is copied into the text');
  assert.equal(it.source_reference?.antecedent.note,'antecedente historico, no vigente');
});
test('an included subactivity or an alternative never becomes an extra item', () => {
  const c=classifyLines(lines,[]);
  for(const id of ['d1','alt']){const r=addHistoricalReference(empty,pick(c,id));assert.equal(r.added,false);assert.equal(r.draft.items.length,0);assert.ok(r.reason);}
});
test('what is already written is never replaced; the same reference is not added twice', () => {
  const c=classifyLines(lines,[]);
  const mine={...empty,requestedService:'Mi servicio',scope:'Mi alcance',items:[{item_type:'service',description:'Mi partida',quantity:'7',unit_code:'m2',technical_specification:'x',suggested_cost_item_id:'cat-1'}]};
  const one=addHistoricalReference(mine,pick(c,'i'));
  assert.equal(one.draft.requestedService,'Mi servicio');assert.equal(one.draft.scope,'Mi alcance');
  assert.deepEqual(one.draft.items[0],mine.items[0]);assert.equal(one.draft.items.length,2);assert.equal(one.draft.items[1].item_type,'material');
  const two=addHistoricalReference(one.draft,pick(c,'i'));assert.equal(two.added,false);assert.equal(two.draft.items.length,2);
});
test('a line whose type is doubtful is added marked as needing review', () => {
  const c=classifyLines(lines,[]);const r=addHistoricalReference(empty,pick(c,'x'));
  assert.equal(r.added,true);assert.match(r.draft.items[0].technical_specification,/requiere revisión/);
  assert.equal(r.draft.items[0].source_reference?.type==='historical_quote_line'&&r.draft.items[0].source_reference.role_verified,false);
});
test('the draft keeps its limit', () => {
  const c=classifyLines(lines,[]);
  const full={...empty,items:Array.from({length:3},(_,i)=>({item_type:'other',description:'p'+i,quantity:'',unit_code:'',technical_specification:'',suggested_cost_item_id:''}))};
  assert.equal(addHistoricalReference(full,pick(c,'i'),3).added,false);
});
test('lines of a finished quotation are antecedents too and carry their version', () => {
  const ls=finishedLines([{analysis_item_id:'it1',description:'Pintado',quantity:'12',unit_code:'m2',unit_price:'30.5',line_total:'366.00'},{bad:1},null]);
  assert.equal(ls.length,1);assert.equal(ls[0].unitPrice,30.5);
  const h=H({id:'q1',source:'cotizacion_terminada',reference:'V2'});
  const r=addFinishedReference(empty,{header:h,versionId:'q1',line:ls[0],confirmedAt:'2026-12-23T10:00:00Z'});
  assert.equal(r.added,true);assert.equal(r.draft.items[0].quantity,'');assert.equal(r.draft.items[0].unit_code,'');
  assert.equal(r.draft.items[0].source_reference?.type,'finished_quote_line');
  assert.equal(addFinishedReference(r.draft,{header:h,versionId:'q1',line:ls[0],confirmedAt:'x'}).added,false);
});

test('explicit reference searches preserve numeric components', () => {
  const rows=[H({id:'a',reference:'RMX-2026-0209',title:'Estudio estructural'}),H({id:'b',reference:'RMX-2026-0212',title:'Estudio estructural'})];
  const ctx={clientId:null,siteId:null,texts:[] as string[]};
  for(const query of ['RMX-2026-0209','0209']){
    const result=rankHistory(rows,{...ctx,query});
    assert.deepEqual(result.map(r=>r.header.id),['a']);
    assert.ok(result[0].reasons.includes('Coincide con su búsqueda'));
  }
  assert.deepEqual(rankHistory(rows,{...ctx,query:'9999'}),[]);
  assert.deepEqual(rankHistory(rows,{...ctx,query:'estructural'}).map(r=>r.header.id),['a','b']);
});
