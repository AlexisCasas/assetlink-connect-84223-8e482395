// Synthetic rows only. The reconciliation classifies; it never approves or changes anything.
import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcile,summarize,standardPrice,type MatrixRow,type RegisteredRate} from '../src/components/provider/romaxPriceReconcile.ts';

const TODAY='2026-12-21';
const row=(code:string,cost:number,over:Partial<MatrixRow>={}):MatrixRow=>{const p=standardPrice(cost);
 return{code,unit:'UND',cost,consulted:'2026-11-30',validityDays:120,priceWithIgv:p.withIgv,priceWithoutIgv:p.withoutIgv,approved:false,...over}};
const rate=(code:string,cost:number,over:Partial<RegisteredRate>={}):RegisteredRate=>({code,unit:'UND',cost,status:'pending_review',validFrom:'2026-11-30',validUntil:'2027-03-30',version:1,...over});
const cat=(m:MatrixRow,r:RegisteredRate[])=>reconcile([m],r,TODAY)[0];

test('standard price follows the cost tiers',()=>{
 assert.deepEqual(standardPrice(100),{withIgv:130,withoutIgv:110.17});
 assert.equal(standardPrice(600).withIgv,720);
 assert.equal(standardPrice(1000).withIgv,1150);
});
test('matching rate',()=>{const r=cat(row('S-1',100),[rate('S-1',100)]);assert.equal(r.category,'coincide');assert.equal(r.needsApproval,true)});
test('approved rate does not need approval',()=>{assert.equal(cat(row('S-1',100),[rate('S-1',100,{status:'approved'})]).needsApproval,false)});
test('cost with extra decimals is a rounding case',()=>{
 const r=cat(row('S-2',320.0042),[rate('S-2',320)]);assert.equal(r.category,'redondeo_de_costo');assert.ok(Math.abs(r.priceDelta!)<=0.02)});
test('exceptional FII is detected from the workbook price',()=>{
 const m=row('S-3',4,{priceWithIgv:10,priceWithoutIgv:8.47});assert.equal(cat(m,[rate('S-3',4)]).category,'fii_excepcional')});
test('different cost',()=>{assert.equal(cat(row('S-4',100),[rate('S-4',90)]).category,'costo_distinto')});
test('draft versions with the same date and other costs',()=>{
 const rs=[rate('S-5',80,{status:'draft',version:1}),rate('S-5',47.2,{version:2})];
 const r=cat(row('S-5',47.2),rs);assert.equal(r.category,'versiones_en_conflicto');assert.equal(r.registeredCost,47.2)});
test('unit mismatch is never converted',()=>{assert.equal(cat(row('S-6',10,{unit:'ZZ'}),[rate('S-6',10)]).category,'unidad_distinta')});
test('no rate on the date and no resource',()=>{
 assert.equal(cat(row('S-7',10),[rate('S-7',10,{validFrom:'2026-01-01'})]).category,'sin_tarifa_en_fecha');
 assert.equal(cat(row('S-8',10),[]).category,'sin_recurso')});
test('renewal uses the workbook date plus its validity',()=>{
 assert.equal(cat(row('S-9',10,{consulted:'2026-06-01'}),[rate('S-9',10,{validFrom:'2026-06-01'})]).renewal,'vencida');
 assert.equal(cat(row('S-10',10,{consulted:'2026-12-01'}),[rate('S-10',10,{validFrom:'2026-12-01'})]).renewal,'vigente')});
test('summary counts ready-to-approve only for current, matching, unapproved rates',()=>{
 const m=[row('A',100,{consulted:'2026-12-01'}),row('B',100,{consulted:'2026-06-01'}),row('C',100,{consulted:'2026-12-01'})];
 const rs=[rate('A',100,{validFrom:'2026-12-01'}),rate('B',100,{validFrom:'2026-06-01'}),rate('C',100,{validFrom:'2026-12-01',status:'approved'})];
 const s=summarize(reconcile(m,rs,TODAY));
 assert.equal(s.listasParaAprobar,1);assert.equal(s.paraRenovar,1);assert.equal(s.total,3)});
test('the result carries no supplier or internal text',()=>{
 const s=JSON.stringify(reconcile([row('A',100)],[rate('A',100)],TODAY));
 assert.ok(!/ruc|proveedor|supplier|decided/i.test(s))});
