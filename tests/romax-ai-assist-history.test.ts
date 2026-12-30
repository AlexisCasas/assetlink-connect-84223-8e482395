// Synthetic data only. No provider is contacted: `request` is a fake that records what it would have received.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createAssistHandler} from '../supabase/functions/romax-ai-assist/handler.ts';
import {applyDecisions,buildAssistInput,toApply,type AssistSource} from '../src/components/provider/romaxAiAssist.ts';
import {historySource,historySources,historyLimits,makeHistoryLoaders,redactMoney,HISTORY_NOTE} from '../src/components/provider/romaxAiAssistHistory.ts';
import {addHistoricalReference,classifyLines,rankHistory,type DraftWithOrigin,type Header,type Line} from '../src/components/provider/romaxHistoricalReference.ts';
import {runAssist} from '../src/components/provider/romaxAiAssistRun.ts';

const header:Header={id:'h1',source:'historico_importado',reference:'COT-0001',title:'Cambio de luminarias sede ficticia',date:'2026-03-04',clientId:'c1',siteId:'s1',
 clientName:'Cliente Ficticio SAC',siteName:'Sede Norte Ficticia',saleConfirmed:true,priceReview:'verified'};
const L=(id:string,order:number,description:string,extra:Partial<Line>={}):Line=>({id,section:'service',order,description,unit:'und',quantity:40,unitPrice:95,lineTotal:3800,currency:'PEN',
 note:'Margen 30% sobre costo S/ 66.50',extractedStatus:'verified',...extra});
const lines=[L('l1',1,'Suministro e instalación de luminarias LED a S/ 95.00 cada una'),L('l2',2,'Pintura de muros interiores'),L('l3',3,'Informe de pruebas eléctricas',{unitPrice:null,lineTotal:null,quantity:null})];
const classified=classifyLines(lines,[]);
const pick=(ids:string[])=>({header,lines:classified,selected:new Set(ids)});

const email:AssistSource={id:'correo',kind:'email',label:'Correo',text:'Cotizar cambio de 12 luminarias LED y pintura de muros. Contacto persona.ficticia@ejemplo.test.'};

test('del antecedente solo sale la descripción de lo elegido, sin cantidades, precios, costos, márgenes ni nombres del cliente',()=>{
 const s=historySource(pick(['l1','l3']),0)!;
 assert.equal(s.kind,'history');assert.equal(s.id,'antecedente-1');
 assert.ok(s.text.includes(HISTORY_NOTE)&&s.text.includes('COT-0001'));
 assert.ok(s.text.includes('- Suministro e instalación de luminarias LED a [importe] cada una'));
 assert.ok(s.text.includes('- Informe de pruebas eléctricas'));
 assert.ok(!s.text.includes('Pintura'),'una partida no elegida no sale');
 for(const prohibido of ['95','3800','3 800','40','Margen','66.50','Cliente Ficticio','Sede Norte','und','30%'])assert.ok(!s.text.includes(prohibido),'no debe salir: '+prohibido);
 assert.equal(redactMoney('Pintura a S/ 12.50 el m2 o 15 soles'),'Pintura a [importe] el m2 o [importe]');
 assert.equal(historySource(pick([]),0),null);
});

test('hay topes de antecedentes y de partidas por antecedente',()=>{
 const many=Array.from({length:40},(_,i)=>L('x'+i,i,'Partida ficticia '+i));
 const big={header,lines:classifyLines(many,[]),selected:new Set(many.map(l=>l.id))};
 assert.equal(historySource(big,0)!.text.split('\n').filter(l=>l.startsWith('- ')).length,historyLimits.maxLinesPerQuote);
 assert.equal(historySources(Array.from({length:7},()=>big)).length,historyLimits.maxQuotes);
});

test('la persona elige cuáles antecedentes buscar: la búsqueda existente los ordena y explica por qué',()=>{
 const other:Header={...header,id:'h2',reference:'COT-0002',title:'Pintura de fachada',clientId:'c9',siteId:null};
 const r=rankHistory([other,header],{clientId:'c1',siteId:'s1',texts:['Cambio de luminarias']});
 assert.equal(r[0].header.id,'h1');assert.ok(r[0].reasons.some(x=>/Mismo cliente/.test(x)));
});

function fakeProvider(answer:unknown){
 const calls:{body:{messages:{content:string}[]}}[]=[];
 const handler=createAssistHandler({readEnv:n=>({ROMAX_AI_ASSIST_ENABLED:'true',ROMAX_AI_ASSIST_SEND_ENABLED:'true',ROMAX_AI_ASSIST_BASE_URL:'https://api.ejemplo.test/v1',
  ROMAX_AI_ASSIST_ALLOWED_HOSTS:'api.ejemplo.test',ROMAX_AI_ASSIST_MODEL:'modelo-ficticio',ROMAX_AI_ASSIST_API_KEY:'clave-ficticia'} as Record<string,string>)[n],
  request:(async(_u:unknown,init:RequestInit)=>{calls.push({body:JSON.parse(String(init.body))});
   return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(answer)}}],usage:{prompt_tokens:300,completion_tokens:100}}));}) as typeof fetch,
  canRead:async()=>true,log:()=>{}});
 return {calls,invoke:async(b:unknown)=>{const r=await handler(new Request('https://f.test/x',{method:'POST',body:JSON.stringify(b)}));return {data:await r.json(),error:r.ok?null:{message:'x'}};}};
}
const modelAnswer={suggestions:[
 {kind:'item',description:'Luminarias LED',quantity:'40',unit:'und',price:95,evidence:[{source_id:'antecedente-1',quote:'Suministro e instalación de luminarias LED'}]},
 {kind:'item',description:'Luminarias LED del pedido',quantity:'12',evidence:[{source_id:'correo',quote:'cambio de 12 luminarias LED'},{source_id:'antecedente-1',quote:'Suministro e instalación de luminarias LED'}]},
 {kind:'item',description:'Informe de pruebas eléctricas',evidence:[{source_id:'antecedente-1',quote:'Informe de pruebas eléctricas'}]},
 {kind:'item',description:'Partida inventada',evidence:[{source_id:'antecedente-1',quote:'Instalación de ascensores'}]},
]};

test('lo que recibe el proveedor incluye el antecedente elegido pero ningún dato económico, y el resultado queda marcado como antecedente',async()=>{
 const p=fakeProvider(modelAnswer);
 const input=buildAssistInput([email,...historySources([pick(['l1','l3'])])]);
 const run=await runAssist('11111111-1111-4111-8111-111111111111',input,p.invoke as never);
 assert.ok(run.ok);if(!run.ok)return;
 const sent=p.calls[0].body.messages[1].content;
 assert.ok(sent.includes('antecedente-1')&&sent.includes('luminarias LED a [importe]'));
 for(const prohibido of ['3800','Margen','66.50','Cliente Ficticio','persona.ficticia@ejemplo.test'])assert.ok(!sent.includes(prohibido),prohibido);
 const [hist,mixto,informe]=run.result.suggestions;
 assert.equal(run.result.suggestions.length,3,'la partida inventada se descarta');
 assert.equal(hist.origin,'history');assert.equal(hist.quantity,null,'la cantidad 40 del antecedente no entra');
 assert.ok(hist.notes.some(n=>/histórico/i.test(n)));
 assert.equal(mixto.origin,'mixed');assert.equal(mixto.quantity,'12','la cantidad solo vale si está en el correo');
 assert.equal(informe.origin,'history');
 assert.equal(run.result.discardedPrices,1);assert.equal(run.result.rejected.length,1);
});

const draft:DraftWithOrigin={requestedService:'Mantenimiento ficticio',scope:'Alcance escrito por la persona',missingInformation:'',technicalConsiderations:'',risks:'',
 items:[{item_type:'service',description:'Pintura de muros interiores',quantity:'85',unit_code:'m2',technical_specification:'Escrita a mano',suggested_cost_item_id:'cost-1'}]};
const rates:Record<string,number>={'cost-1':40};
const total=(d:{items:{quantity:string;suggested_cost_item_id:string}[]})=>d.items.reduce((s,i)=>s+(Number(i.quantity)||0)*(rates[i.suggested_cost_item_id]??0),0);

test('el borrador no cambia sin decisión; aceptar agrega sin precio, sin duplicar y sin mover los totales',async()=>{
 const withRef=addHistoricalReference(draft,{header,chosen:classified.find(c=>c.line.id==='l3')!,children:classified,confirmedAt:'2026-12-26T00:00:00Z'}).draft;
 assert.equal(withRef.items.length,2);
 const run=await runAssist('11111111-1111-4111-8111-111111111111',buildAssistInput([email,...historySources([pick(['l1','l3'])])]),fakeProvider(modelAnswer).invoke as never);
 assert.ok(run.ok);if(!run.ok)return;
 const before=JSON.stringify(withRef),totalBefore=total(withRef);
 // 1. sin decisión: nada cambia
 const none=applyDecisions(withRef,run.result,{});
 assert.equal(none.added,0);assert.equal(JSON.stringify(none.draft),before);assert.equal(JSON.stringify(withRef),before,'la entrada no se muta');
 // 2. rechazar tampoco cambia
 const ids=run.result.suggestions.map(s=>s.id);
 assert.equal(JSON.stringify(applyDecisions(withRef,run.result,Object.fromEntries(ids.map(i=>[i,{action:'reject' as const}]))).draft),before);
 // 3. aceptar todo: la del informe ya está como referencia → no se duplica
 const all=Object.fromEntries(ids.map(i=>[i,{action:'accept' as const}]));
 const done=applyDecisions(withRef,run.result,all);
 assert.equal(done.added,2);assert.ok(done.skipped.some(s=>/Ya existe/.test(s.reason)&&/Informe de pruebas/.test(s.description)));
 assert.equal(done.draft.items.length,4);
 const descriptions=done.draft.items.map(i=>i.description.toLowerCase());assert.equal(new Set(descriptions).size,descriptions.length,'sin descripciones repetidas');
 // 4. lo existente queda idéntico, incluido su origen con el antecedente
 assert.equal(JSON.stringify(done.draft.items.slice(0,2)),JSON.stringify(withRef.items));
 assert.equal(done.draft.scope,withRef.scope);
 // 5. lo agregado: sin costo, sin precio, cantidad solo si salió del correo, marcado como antecedente
 const added=done.draft.items.slice(2);
 for(const i of added){assert.equal(i.suggested_cost_item_id,'');assert.ok(!('unit_price' in i)&&!('price' in i));assert.ok(/Antecedente histórico, no vigente/.test(i.technical_specification));}
 assert.deepEqual(added.map(i=>i.quantity).sort(),['','12'],'una sin cantidad (antecedente) y otra con la del correo');
 assert.ok(!added.some(i=>i.quantity==='40'));
 // 6. los totales no cambian
 assert.equal(total(done.draft),totalBefore);
 // 7. repetir las mismas decisiones no duplica nada
 const again=applyDecisions(done.draft,run.result,all);
 assert.equal(again.added,0);assert.equal(again.draft.items.length,4);assert.equal(total(again.draft),totalBefore);
});

test('los cargadores del historial solo leen: ninguna llamada de escritura',async()=>{
 const used:string[]=[];
 const chain=(table:string):unknown=>{const q:Record<string,unknown>={};
  for(const m of ['select','eq','in','order','limit','maybeSingle'])q[m]=(...a:unknown[])=>{used.push(table+'.'+m);return m==='maybeSingle'||m==='limit'?Promise.resolve({data:table==='commercial_quote_history'?[{id:'h1',reference_document:'COT-0001',service_title:'Ficticio',proposal_date:'2026-03-04',price_review:'verified'}]:[],error:null}):q;};
  (q as {then:unknown}).then=(res:(v:unknown)=>void)=>res({data:[],error:null});return q;};
 const db={from:(t:string)=>chain(t)};
 const l=makeHistoryLoaders(db,'org-ficticia');
 const h=await l.headers();assert.ok(Array.isArray(h.headers));
 assert.ok(used.length>0&&used.every(u=>/\.(select|eq|in|order|limit|maybeSingle)$/.test(u)),'solo lecturas');
 assert.ok(!used.some(u=>/insert|update|upsert|delete|rpc/.test(u)));
});

test('el estado de cada propuesta distingue agregada, ya existía, rechazada y pendiente, y no se vuelve a agregar',async()=>{
 const withRef=addHistoricalReference(draft,{header,chosen:classified.find(c=>c.line.id==='l3')!,children:classified,confirmedAt:'2026-12-26T00:00:00Z'}).draft;
 const run=await runAssist('11111111-1111-4111-8111-111111111111',buildAssistInput([email,...historySources([pick(['l1','l3'])])]),fakeProvider(modelAnswer).invoke as never);
 assert.ok(run.ok);if(!run.ok)return;
 const [a,b,c]=run.result.suggestions.map(s=>s.id);
 const decisions={[a]:{action:'accept' as const},[b]:{action:'correct' as const,description:'Luminarias LED 18 W',quantity:'12',unit:'und'},[c]:{action:'accept' as const}};
 const handled:Record<string,unknown>={};
 assert.equal(toApply(decisions,handled),3,'tres decisiones esperan ser agregadas');
 assert.equal(toApply({...decisions,[a]:{action:'reject'}},handled),2,'rechazar no cuenta para agregar');
 const first=applyDecisions(withRef,run.result,decisions);
 assert.equal(first.outcomes[a],'added');assert.equal(first.outcomes[b],'added');assert.equal(first.outcomes[c],'already_present','la del informe ya estaba como referencia');
 Object.assign(handled,first.outcomes);
 assert.equal(toApply(decisions,handled),0,'después de agregar no queda nada por agregar');
 // un segundo clic con las mismas decisiones: el panel solo manda las no manejadas → nada
 const fresh=Object.fromEntries(Object.entries(decisions).filter(([id])=>!handled[id]));
 const second=applyDecisions(first.draft,run.result,fresh);
 assert.equal(second.added,0);assert.equal(JSON.stringify(second.draft),JSON.stringify(first.draft));
 // aun si se reenviaran todas, la corrección ya presente no se duplica
 assert.equal(applyDecisions(first.draft,run.result,decisions).added,0);
 assert.equal(first.draft.items.length,4);
 assert.equal(total(first.draft),total(withRef),'los totales existentes no cambian');
 assert.equal(JSON.stringify(first.draft.items.slice(0,2)),JSON.stringify(withRef.items),'cantidades y partidas existentes intactas');
});
