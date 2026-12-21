// Synthetic amounts only. What the quotation screen shows and what blocks saving.
import test from 'node:test';
import assert from 'node:assert/strict';
import {cards,summary,type Candidate,type Decided,type Item} from '../src/components/provider/romaxQuoteDraft.ts';

const TODAY='2030-06-01';
const item=(o:Partial<Item>&{id:string}):Item=>({item_type:'material',description:'Partida '+o.id,quantity:'2',unit_code:'M',suggested_cost_item_id:null,...o});
const cand=(o:Partial<Candidate>&{analysis_item_id:string;id:string}):Candidate=>({cost_item_id:'c-'+o.id,cost_item_code:'X',cost_item_name:'Recurso',linked:false,expired:false,status:'approved',unit_code:'M',
 currency_code:'PEN',unit_cost_original:'100',unit_cost_pen:'100',tax_treatment:'inclusive',valid_until:null,version_number:1,...o});
const decided=(item_id:string,origin:string,price:string):Decided=>({decision_id:'d-'+item_id,analysis_item_id:item_id,price_origin:origin,unit_price:price,reason:origin==='catalogo_aprobado'?null:'motivo de prueba',rate_id:null});

test('normal path: an approved rate is offered, accepted by a person, and the totals follow',()=>{
 const items=[item({id:'a'})];
 const before=cards(items,[cand({id:'r1',analysis_item_id:'a'})],[],TODAY);
 assert.equal(before[0].state,'sin_confirmar');
 assert.equal(before[0].offers[0].suggestion.unit_price,'110.17');
 assert.equal(before[0].offers[0].needs_reason,false);assert.equal(before[0].offers[0].can_accept,true);
 const s0=summary(before,true);
 assert.equal(s0.ready,false);assert.equal(s0.subtotal,'0.00');assert.match(s0.blockers[0],/Falta confirmar el precio/);
 const after=cards(items,[cand({id:'r1',analysis_item_id:'a'})],[decided('a','catalogo_aprobado','110.17')],TODAY);
 const s1=summary(after,false);
 assert.equal(after[0].state,'confirmado');
 assert.deepEqual([s1.subtotal,s1.igv,s1.total,s1.ready],['220.34','39.66','260.00',true]);
});

test('no rate: the item stays without a price until a person types one',()=>{
 const items=[item({id:'a'})];
 const c=cards(items,[],[],TODAY);
 assert.equal(c[0].state,'sin_tarifa');assert.equal(summary(c,true).ready,false);
 const done=cards(items,[],[decided('a','manual','85.50')],TODAY);
 const s=summary(done,false);
 assert.deepEqual([s.subtotal,s.ready],['171.00',true]);
});

test('rates that are pending, expired, draft or in another unit are labelled and need a reason or cannot be accepted',()=>{
 const items=[item({id:'p'}),item({id:'e'}),item({id:'d'}),item({id:'u'})];
 const c=cards(items,[
  cand({id:'rp',analysis_item_id:'p',status:'pending_review'}),
  cand({id:'re',analysis_item_id:'e',status:'pending_review',valid_until:'2030-01-01'}),
  cand({id:'rd',analysis_item_id:'d',status:'draft'}),
  cand({id:'ru',analysis_item_id:'u',unit_code:'UND'})],[],TODAY);
 const o=(i:number)=>c[i].offers[0];
 assert.equal(o(0).suggestion.origin,'catalogo_por_revisar');assert.equal(o(0).needs_reason,true);assert.equal(o(0).can_accept,true);
 assert.equal(o(1).suggestion.origin,'catalogo_vencido');assert.equal(o(1).needs_reason,true);
 assert.equal(o(2).suggestion.origin,'catalogo_borrador');assert.equal(o(2).can_accept,false);assert.equal(o(2).suggestion.unit_price,null);
 assert.equal(o(3).can_accept,false);assert.ok(o(3).suggestion.flags.some(f=>f.startsWith('Unidad distinta')));
});

test('unapproved or expired prices only save as a simulation',()=>{
 const items=[item({id:'a'}),item({id:'b'})];
 const c=cards(items,[],[decided('a','catalogo_por_revisar','610.17'),decided('b','catalogo_vencido','220.34')],TODAY);
 assert.equal(summary(c,true).ready,true);assert.equal(summary(c,true).needs_review,2);
 assert.equal(summary(c,false).ready,false);assert.ok(summary(c,false).blockers.some(b=>b.includes('sin aprobar')));
});

test('a price change replaces the decision and the totals move with it',()=>{
 const items=[item({id:'a',quantity:'3'})];
 const first=summary(cards(items,[],[decided('a','catalogo_aprobado','110.17')],TODAY),false);
 const changed=summary(cards(items,[],[decided('a','manual','120.00')],TODAY),false);
 assert.equal(first.subtotal,'330.51');assert.equal(changed.subtotal,'360.00');
});

test('an item without quantity cannot be accepted and blocks saving',()=>{
 const items=[item({id:'a',quantity:null})];
 const c=cards(items,[cand({id:'r1',analysis_item_id:'a'})],[],TODAY);
 assert.equal(c[0].quantity_ok,false);assert.equal(c[0].offers[0].can_accept,false);
 assert.ok(summary(c,true).blockers.some(b=>b.startsWith('Falta la cantidad')));
});

test('offers of one item never appear on another',()=>{
 const items=[item({id:'a'}),item({id:'b'})];
 const c=cards(items,[cand({id:'r1',analysis_item_id:'a'})],[],TODAY);
 assert.equal(c[0].offers.length,1);assert.equal(c[1].offers.length,0);assert.equal(c[1].state,'sin_tarifa');
});
