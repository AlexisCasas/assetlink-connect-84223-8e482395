// Synthetic evidence only: invented clients, items and prices.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {proposeFromEvidence,findContradictions,readDate} from '../src/components/provider/romaxDocumentProposals.ts';
import type {Evidence} from '../src/components/provider/romaxExtraction.ts';

const sheetRow=(ordinal:number,cells:Record<string,string>):Evidence=>({ordinal,location:{sheet:'Alcance',sheet_index:1,cells:Object.keys(cells)[0]},excerpt:JSON.stringify(Object.entries(cells).map(([cell,raw])=>({cell,raw,type:'inlineStr'})))});
const line=(ordinal:number,excerpt:string):Evidence=>({ordinal,location:{line:ordinal},excerpt});
const visit=[
 sheetRow(1,{A1:'CLIENTE: Cliente Ficticio',M1:'FECHA DE VISITA:',O1:'14/01/2030'}),
 sheetRow(2,{A2:'HORA DE VISITA: 10:30'}),
 sheetRow(3,{F3:'CATEGORÍA',I3:'# PERSONAL',K3:'H-H',M3:'DÍAS'}),
 sheetRow(4,{F4:'SOLDADOR',I4:'1',K4:'16',M4:'2'}),
 sheetRow(5,{F5:'PINTOR'}),
 sheetRow(6,{A6:'DETALLAR CANTIDADES, METRADOS, ACTIVIDADES CONCRETAS:',M6:'CANT.',N6:'U.M'}),
 sheetRow(7,{A7:'Desmontar cubierta de prueba',M7:'40',N7:'m2'}),
 sheetRow(8,{A8:'Descripción de equipos de apoyo',O8:'Cant.',P8:'Días'}),
 sheetRow(9,{A9:'Andamio ficticio',O9:'2',P9:'3'}),
 sheetRow(10,{A10:'DESCRIPCIÓN DEL MATERIAL',M10:'CANT.',N10:'U.M.',O10:'C.U.',P10:'C.T.'}),
 sheetRow(11,{A11:'Plancha ficticia',M11:'12',N11:'und',O11:'111',P11:'1332'}),
 sheetRow(12,{A12:'Flete ficticio',M12:'1',N12:'GLB',O12:'777'}),
 sheetRow(13,{A13:'Perno ficticio',M13:'30',N13:'und'}),
 sheetRow(14,{A14:'COMENTARIOS:'}),
 sheetRow(15,{A15:'Texto libre que no es un material',M15:'9'}),
];

test('visit format: dates, personnel, activities, tools and materials with evidence',()=>{
 const found=proposeFromEvidence(visit);
 const by=(g:string)=>found.filter(p=>p.group===g);
 assert.deepEqual([by('visit_date')[0].date,by('visit_date')[0].time],['2030-01-14','10:30']);
 assert.deepEqual(by('personnel').map(p=>[p.text,p.quantity,p.hours,p.days,p.ordinal]),[['SOLDADOR','1','16','2',4]]);
 assert.deepEqual(by('activity').map(p=>[p.text,p.quantity,p.unit]),[['Desmontar cubierta de prueba','40','m2']]);
 assert.deepEqual(by('tool').map(p=>[p.text,p.quantity,p.days]),[['Andamio ficticio','2','3']]);
 assert.deepEqual(by('material').map(p=>[p.text,p.priceState]),[['Plancha ficticia','priced'],['Flete ficticio','global'],['Perno ficticio','needs_review']]);
 assert.ok(!JSON.stringify(found).includes('1332')&&!JSON.stringify(found).includes('777'),'price amounts are never copied');
});

test('quote, visit and execution deadlines are told apart',()=>{
 const found=proposeFromEvidence([
  line(1,'Plazo de entrega de la cotización: 20 de enero de 2030 hasta las 5 p.m.'),
  line(2,'Fecha de visita técnica: 14/01/2030'),
  line(3,'TIEMPO/PLAZO DE ENTREGA: 10 días útiles'),
  line(4,'VALIDEZ OFERTA: 15 días'),
  line(5,'Alcance: Cambio ficticio de cubierta'),
 ]);
 assert.deepEqual(found.map(p=>[p.group,p.date,p.time,p.quantity,p.unit]),[
  ['quote_deadline','2030-01-20','17:00',null,null],['visit_date','2030-01-14',null,null,null],
  ['execution_time',null,null,'10','dias utiles'],['scope',null,null,null,null]]);
});

test('nothing is invented from incomplete or impossible dates',()=>{
 assert.equal(readDate('lunes 14 de enero').date,null);
 assert.equal(readDate('31/02/2030').date,null);
 assert.equal(readDate('47497').date,null);
 assert.equal(readDate('47497',14).date,'2030-01-14');
 assert.deepEqual(proposeFromEvidence([line(1,'Trabajos varios sin fecha ni plazo')]),[]);
});

test('contradictions with the ficha and the email are reported, never resolved',()=>{
 const found=proposeFromEvidence([line(1,'Fecha límite para enviar la cotización: 20/01/2030')]);
 const ficha={deadline_date:'2030-01-22',deadline_time:null,deadline_observations:[{date:'2030-01-18',time:null,kind:'quote',decision:'pending'},{date:'2030-01-01',time:null,kind:'quote',decision:'rejected'}]};
 const frozen=JSON.stringify(ficha);
 const messages=findContradictions(found,ficha);
 assert.equal(messages.length,2);
 assert.ok(messages[0].includes('2030-01-20')&&messages[0].includes('2030-01-22')&&messages[1].includes('2030-01-18'));
 assert.equal(JSON.stringify(ficha),frozen);
 assert.deepEqual(findContradictions(found,{deadline_date:'2030-01-20',deadline_time:'09:00'}),[]);
});

test('hostile text stays plain text',()=>{
 const found=proposeFromEvidence([line(1,'Alcance: <script>alert(1)</script> =cmd|calc'),{ordinal:2,location:{sheet:'x',sheet_index:1,cells:'A1'},excerpt:'no es JSON'}]);
 assert.equal(found.length,1);assert.equal(found[0].text,'<script>alert(1)</script> =cmd|calc');
});
