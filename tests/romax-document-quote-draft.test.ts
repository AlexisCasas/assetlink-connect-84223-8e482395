// Synthetic amounts only. Same vectors as the ECO-00A economics tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import {build,fmt,parse,salePriceWithoutIgv,standardFii,suggest,type Item,type Rate} from '../src/components/provider/romaxQuoteDraft.ts';

const TODAY='2030-06-01';
const rate=(o:Partial<Rate>&{id:string}):Rate=>({cost_item_id:'c1',status:'approved',unit_code:'UND',currency_code:'PEN',unit_cost_original:'118',unit_cost_pen:'118',tax_treatment:'inclusive',valid_until:'2030-12-31',version_number:1,...o});
const item=(o:Partial<Item>&{id:string}):Item=>({item_type:'material',description:'Material de prueba',quantity:'2',unit_code:'UND',suggested_cost_item_id:'c1',...o});

test('tiers follow the cost rounded to cents',()=>{
 const t=(v:string)=>standardFii(parse(v));
 assert.equal(t('0.009'),null);assert.equal(t('0.01'),30n);assert.equal(t('499.994'),30n);
 assert.equal(t('499.995'),20n);assert.equal(t('999.994'),20n);assert.equal(t('999.995'),15n);assert.equal(t('1000'),15n);
 assert.equal(standardFii(null),null);assert.equal(parse('-5'),null);assert.equal(parse('abc'),null);
});

test('IGV is removed once and never added',()=>{
 const p=salePriceWithoutIgv(parse('118'))!;
 assert.equal(fmt(p.with_igv),'153.40');assert.equal(fmt(p.without_igv),'130.00');
 assert.equal(fmt(salePriceWithoutIgv(parse('10'))!.with_igv),'13.00');
});

test('no rate, no decision: no price and no invented amount',()=>{
 const d=build([item({id:'a',suggested_cost_item_id:null})],[],{},TODAY);
 assert.equal(d.lines[0].unit_price,null);assert.equal(d.lines[0].origin,'sin_precio');
 assert.equal(d.subtotal,'0.00');assert.equal(d.missing,1);assert.equal(d.complete,false);
 assert.ok(d.lines[0].flags.some(f=>f.includes('Sin tarifa')));
});

test('an approved rate is only a suggestion until a person accepts it',()=>{
 const rates=[rate({id:'r1'})];
 const before=build([item({id:'a'})],rates,{},TODAY);
 assert.equal(before.lines[0].suggestion?.unit_price,'130.00');assert.equal(before.lines[0].unit_price,null);assert.equal(before.subtotal,'0.00');
 const after=build([item({id:'a'})],rates,{a:{kind:'accept_rate'}},TODAY);
 assert.equal(after.lines[0].unit_price,'130.00');assert.equal(after.lines[0].origin,'catalogo_aprobado');assert.equal(after.lines[0].needs_review,false);
 assert.equal(after.lines[0].line_total,'260.00');assert.equal(after.subtotal,'260.00');assert.equal(after.igv,'46.80');assert.equal(after.total,'306.80');assert.equal(after.complete,true);
});

test('pending, expired and draft rates are labelled; a draft never gives a price',()=>{
 const pend=suggest(item({id:'a'}),[rate({id:'r1',status:'pending_review'})],TODAY)!;
 assert.equal(pend.origin,'catalogo_por_revisar');assert.equal(pend.unit_price,'130.00');assert.ok(pend.flags.includes('Tarifa sin aprobar'));
 const old=suggest(item({id:'a'}),[rate({id:'r1',valid_until:'2030-05-31'})],TODAY)!;
 assert.equal(old.origin,'catalogo_vencido');assert.ok(old.flags.some(f=>f.startsWith('Tarifa vencida')));
 const dr=suggest(item({id:'a'}),[rate({id:'r1',status:'draft'})],TODAY)!;
 assert.equal(dr.origin,'catalogo_borrador');assert.equal(dr.unit_price,null);
 const d=build([item({id:'a'})],[rate({id:'r1',status:'pending_review'})],{a:{kind:'accept_rate'}},TODAY);
 assert.equal(d.lines[0].needs_review,true);assert.equal(d.needs_review,1);
 const dd=build([item({id:'a'})],[rate({id:'r1',status:'draft'})],{a:{kind:'accept_rate'}},TODAY);
 assert.equal(dd.lines[0].unit_price,null);assert.equal(dd.priced,0);
});

test('rejected rates are ignored and approved beats pending',()=>{
 assert.equal(suggest(item({id:'a'}),[rate({id:'r1',status:'rejected'})],TODAY),null);
 const s=suggest(item({id:'a'}),[rate({id:'p',status:'pending_review',unit_cost_pen:'50'}),rate({id:'ok'})],TODAY)!;
 assert.equal(s.rate_id,'ok');
});

test('a different unit, another currency or unknown tax give no price',()=>{
 for(const r of [rate({id:'u',unit_code:'M2'}),rate({id:'c',currency_code:'USD',unit_cost_pen:null}),rate({id:'t',tax_treatment:'unknown'})]){
  const s=suggest(item({id:'a'}),[r],TODAY)!;assert.equal(s.unit_price,null,r.id);assert.ok(s.flags.length>0);
 }
 assert.equal(suggest(item({id:'a',unit_code:'ml'}),[rate({id:'m',unit_code:'M'})],TODAY)!.unit_price,'130.00');
});

test('a person can enter a price; invalid prices are refused; quantity is required',()=>{
 const m=build([item({id:'a',suggested_cost_item_id:null})],[],{a:{kind:'manual',unit_price:'45.5'}},TODAY);
 assert.equal(m.lines[0].unit_price,'45.50');assert.equal(m.lines[0].origin,'manual');assert.equal(m.lines[0].line_total,'91.00');
 for(const bad of ['0','-1','abc','1.234','']){
  const x=build([item({id:'a',suggested_cost_item_id:null})],[],{a:{kind:'manual',unit_price:bad}},TODAY);
  assert.equal(x.lines[0].unit_price,null,bad);assert.ok(x.lines[0].flags.includes('Precio ingresado no válido'));
 }
 const q=build([item({id:'a',quantity:null})],[rate({id:'r'})],{a:{kind:'accept_rate'}},TODAY);
 assert.equal(q.lines[0].unit_price,'130.00');assert.equal(q.lines[0].line_total,null);assert.ok(q.lines[0].flags.includes('Falta la cantidad'));assert.equal(q.complete,false);
});

test('sections follow the ROMAX quotation format and mixed drafts total only priced lines',()=>{
 const items=[item({id:'s',item_type:'service',suggested_cost_item_id:null}),item({id:'l',item_type:'labor',suggested_cost_item_id:null}),item({id:'m'}),item({id:'e',item_type:'equipment',suggested_cost_item_id:null})];
 const d=build(items,[rate({id:'r'})],{s:{kind:'manual',unit_price:'100'},m:{kind:'accept_rate'}},TODAY);
 assert.deepEqual(d.lines.map(l=>l.section),['1. SERVICIOS Y TRABAJOS','3. MANO DE OBRA','2. SUMINISTRO','2. SUMINISTRO']);
 assert.equal(d.priced,2);assert.equal(d.missing,2);assert.equal(d.subtotal,'460.00');assert.equal(d.complete,false);
 assert.equal(build([],[],{},TODAY).complete,false);
});

// ---- the page must say when the screen is not the saved version the Excel is made from ----
import {cards as _cards,hasUnsavedChanges,exportWarnings} from '../src/components/provider/romaxQuoteDraft.ts';
{
 const item=(id:string)=>({id,item_type:'service',description:'P '+id,quantity:2,unit_code:'und',suggested_cost_item_id:null});
 const dec=(id:string,price:string)=>({decision_id:'d'+id,analysis_item_id:id,price_origin:'manual',unit_price:price,reason:'r',rate_id:null});
 const saved=(over={})=>({id:'q1',version_number:1,is_simulation:true,total:'620.89',lines:[{analysis_item_id:'a',quantity:'2',unit_price:'110.17'}],...over});
 test('unsaved changes: same prices are not a change; a new price, a new line or the simulation flag are',()=>{
  const same=_cards([item('a')],[],[dec('a','110.17')],'2026-12-21');
  assert.equal(hasUnsavedChanges(same,true,saved()),false);
  assert.equal(hasUnsavedChanges(_cards([item('a')],[],[dec('a','120.00')],'2026-12-21'),true,saved()),true);
  assert.equal(hasUnsavedChanges(_cards([item('a'),item('b')],[],[dec('a','110.17'),dec('b','5')],'2026-12-21'),true,saved()),true);
  assert.equal(hasUnsavedChanges(same,false,saved()),true);
  assert.equal(hasUnsavedChanges(same,true,undefined),false);
 });
 test('export warnings: unsaved changes and older versions are both said, with both totals',()=>{
  assert.deepEqual(exportWarnings(saved() as never,saved() as never,false,'620.89'),[]);
  const w=exportWarnings(saved() as never,saved() as never,true,'738.89');
  assert.equal(w.length,1);assert.match(w[0],/cambios sin guardar/);assert.match(w[0],/738[.,]89/);assert.match(w[0],/620[.,]89/);
  const old=exportWarnings(saved({id:'q0',version_number:1}) as never,saved({id:'q1',version_number:2}) as never,false,'0');
  assert.match(old[0],/V1 no es la versión más reciente \(V2\)/);
 });
}
