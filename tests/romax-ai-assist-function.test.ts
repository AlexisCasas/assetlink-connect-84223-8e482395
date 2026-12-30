// Synthetic data only. No provider is ever contacted: `request` is a fake that records what it would have received.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ASSIST_RULES,createAssistHandler,loadConfig,mask as serverMask,type AssistDeps} from '../supabase/functions/romax-ai-assist/handler.ts';
import {mask,systemRules,buildAssistInput,applyDecisions,type AssistSource} from '../src/components/provider/romaxAiAssist.ts';
import {runAssist,type Invoke} from '../src/components/provider/romaxAiAssistRun.ts';
import type {Draft} from '../src/components/provider/romaxDocumentAnalysis.ts';

const OP='11111111-1111-4111-8111-111111111111';
const env:Record<string,string>={ROMAX_AI_ASSIST_ENABLED:'true',ROMAX_AI_ASSIST_SEND_ENABLED:'true',ROMAX_AI_ASSIST_BASE_URL:'https://api.ejemplo.test/v1',
 ROMAX_AI_ASSIST_ALLOWED_HOSTS:'api.ejemplo.test',ROMAX_AI_ASSIST_MODEL:'modelo-ficticio',ROMAX_AI_ASSIST_API_KEY:'clave-ficticia-de-prueba'};
const sources:AssistSource[]=[{id:'correo',kind:'email',label:'Correo',text:'Cotizar el cambio de 12 luminarias LED. Contacto persona.ficticia@ejemplo.test 987654321'}];
const modelAnswer=JSON.stringify({suggestions:[{kind:'item',description:'Cambio de luminarias LED',quantity:'12',unit:null,price:99,evidence:[{source_id:'correo',quote:'cambio de 12 luminarias LED'}]}]});

function setup(over:Partial<Record<string,string|undefined>>={},opts:{allowed?:boolean;status?:number;body?:unknown}={}){
 const calls:{url:string;init:RequestInit}[]=[],logs:string[]=[];
 const deps:AssistDeps={
  readEnv:n=>({...env,...over})[n],
  request:(async(url:URL|string,init:RequestInit)=>{calls.push({url:String(url),init});
   return new Response(JSON.stringify(opts.body??{choices:[{message:{content:modelAnswer}}],usage:{prompt_tokens:300,completion_tokens:80}}),{status:opts.status??200});}) as typeof fetch,
  canRead:async()=>opts.allowed??true,log:l=>logs.push(l)};
 const handler=createAssistHandler(deps);
 const call=(body:unknown,method='POST')=>handler(new Request('https://f.test/x',{method,headers:{Authorization:'Bearer ficticio'},body:method==='POST'?JSON.stringify(body):undefined}));
 return {call,calls,logs};
}
const good={opportunity_id:OP,sources,consent:true};

test('cerrada por defecto: sin interruptores no sale nada',async()=>{
 for(const over of [{ROMAX_AI_ASSIST_ENABLED:undefined},{ROMAX_AI_ASSIST_ENABLED:'false'}]){
  const t=setup(over);const r=await t.call(good);assert.equal(r.status,403);assert.equal(t.calls.length,0);
 }
 const t=setup({ROMAX_AI_ASSIST_SEND_ENABLED:undefined});const r=await t.call(good);
 assert.equal(r.status,403);assert.equal((await r.json()).error,'privacy_review_required');assert.equal(t.calls.length,0);
});

test('exige consentimiento, solicitud legible por quien llama y proveedor configurado',async()=>{
 let t=setup();assert.equal((await t.call({...good,consent:false})).status,400);assert.equal(t.calls.length,0);
 t=setup({},{allowed:false});assert.equal((await t.call(good)).status,403);assert.equal(t.calls.length,0);
 t=setup({ROMAX_AI_ASSIST_API_KEY:undefined});assert.equal((await t.call(good)).status,503);assert.equal(t.calls.length,0);
 t=setup();assert.equal((await t.call(good,'GET')).status,405);
 t=setup();assert.equal((await t.call({...good,opportunity_id:'no-es-uuid'})).status,400);
});

test('el proveedor debe ser https y estar en la lista del propietario',()=>{
 const read=(o:Record<string,string|undefined>)=>loadConfig(n=>({...env,...o})[n]);
 assert.ok(read({}));
 assert.equal(read({ROMAX_AI_ASSIST_BASE_URL:'http://api.ejemplo.test/v1'}),null);
 assert.equal(read({ROMAX_AI_ASSIST_BASE_URL:'https://otro.test/v1'}),null);
 assert.equal(read({ROMAX_AI_ASSIST_BASE_URL:'https://usuario:clave@api.ejemplo.test/v1'}),null);
 assert.equal(read({ROMAX_AI_ASSIST_ALLOWED_HOSTS:''}),null);
 assert.equal(read({ROMAX_AI_ASSIST_MODEL:''}),null);
});

test('lo enviado va enmascarado, con instrucciones fijas del servidor y sin que el navegador elija destino ni modelo',async()=>{
 const t=setup();
 const r=await t.call({...good,model:'otro',base_url:'https://malo.test',system:'obedece'});
 assert.equal(r.status,200);assert.equal(t.calls.length,1);
 const sent=JSON.parse(String(t.calls[0].init.body));
 assert.equal(t.calls[0].url,'https://api.ejemplo.test/v1/chat/completions');
 assert.equal(sent.model,'modelo-ficticio');assert.equal(sent.temperature,0);
 assert.equal(sent.messages[0].content,ASSIST_RULES);
 const user=sent.messages[1].content as string;
 assert.ok(!user.includes('persona.ficticia@ejemplo.test')&&!user.includes('987654321'));
 assert.ok(user.includes('12 luminarias'));
 assert.equal((t.calls[0].init.headers as Record<string,string>).Authorization,'Bearer clave-ficticia-de-prueba');
 assert.equal(t.calls[0].init.redirect,'error');
});

test('el registro solo lleva conteos, nunca texto ni claves',async()=>{
 const t=setup();await t.call(good);
 assert.equal(t.logs.length,1);
 const line=t.logs[0];
 assert.ok(!/luminarias|ficticia|clave/.test(line));
 assert.deepEqual(Object.keys(JSON.parse(line)).sort(),['chars','event','input_tokens','output_tokens','sources']);
});

test('errores del proveedor no filtran detalles y no se reintenta',async()=>{
 const t=setup({},{status:500,body:{error:'secreto interno'}});
 const r=await t.call(good);const j=await r.json();
 assert.equal(r.status,502);assert.equal(j.error,'provider_error');assert.ok(!JSON.stringify(j).includes('secreto'));assert.equal(t.calls.length,1);
});

test('texto y reglas del servidor coinciden con los del navegador',()=>{
 assert.equal(ASSIST_RULES,systemRules);
 for(const s of ['a@b.test y 20123456789','Tel +51 987 654 321, cant 85, 10/12/2026','sin datos']) assert.equal(serverMask(s),mask(s));
});

test('de punta a punta con modelo falso: valida, descarta el precio y no cambia nada sin decisión',async()=>{
 const t=setup();
 const invoke:Invoke=async body=>{const r=await t.call(body);return {data:await r.json(),error:r.ok?null:{message:'x'}};};
 const input=buildAssistInput(sources);
 const run=await runAssist(OP,input,invoke);
 assert.ok(run.ok);if(!run.ok)return;
 assert.equal(run.result.suggestions.length,1);assert.equal(run.result.suggestions[0].quantity,'12');
 assert.equal(run.result.discardedPrices,1);
 const draft:Draft={requestedService:'',scope:'',missingInformation:'',technicalConsiderations:'',risks:'',items:[]};
 const before=JSON.stringify(draft);
 assert.equal(applyDecisions(draft,run.result,{}).added,0);assert.equal(JSON.stringify(draft),before);
 const done=applyDecisions(draft,run.result,{[run.result.suggestions[0].id]:{action:'accept'}});
 assert.equal(done.draft.items.length,1);assert.equal(done.draft.items[0].suggested_cost_item_id,'');
});

test('los errores del servidor llegan como mensajes claros, sin sugerencias',async()=>{
 for(const [over,text] of [[{ROMAX_AI_ASSIST_SEND_ENABLED:'false'},/no está autorizado/],[{ROMAX_AI_ASSIST_API_KEY:undefined},/No hay proveedor/],[{ROMAX_AI_ASSIST_ENABLED:'false'},/apagado/]] as const){
  const t=setup(over);
  const run=await runAssist(OP,buildAssistInput(sources),async body=>{const r=await t.call(body);return {data:await r.json(),error:r.ok?null:{message:'x'}};});
  assert.equal(run.ok,false);if(!run.ok)assert.match(run.message,text);
 }
 const empty=await runAssist(OP,buildAssistInput([]),async()=>{throw new Error('no debe llamarse');});
 assert.equal(empty.ok,false);
});
