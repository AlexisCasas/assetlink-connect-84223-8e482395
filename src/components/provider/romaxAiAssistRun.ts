// Runs one assistant request: sends the already masked sources through the function and validates the answer against them.
// The transport is injected so tests never reach a provider. Nothing here saves or applies anything.
import {validateAssistOutput,type AssistInput,type Validated} from './romaxAiAssist.ts';

export type Invoke=(body:{opportunity_id:string;sources:AssistInput['sources'];consent:true})=>Promise<{data:unknown;error:{message?:string;context?:{status?:number}|unknown}|null}>;

const messages:Record<string,string>={
 disabled:'El asistente está apagado en el servidor.',
 privacy_review_required:'El envío de contenido a un proveedor de IA aún no está autorizado en el servidor.',
 not_configured:'No hay proveedor de IA configurado en el servidor.',
 forbidden:'No tiene acceso a esta solicitud.',
 consent_required:'Falta la confirmación de envío.',
 too_large:'El texto es demasiado largo.',
 provider_unreachable:'No se pudo contactar al proveedor. No se envió nada más.',
 provider_error:'El proveedor respondió con error. Pruebe más tarde.',
};

export type RunResult={ok:true;result:Validated;model:string;sent:{id:string;kind:string;chars:number}[]}|{ok:false;message:string};

export async function runAssist(opportunityId:string,input:AssistInput,invoke:Invoke):Promise<RunResult>{
 if(!input.sources.length)return {ok:false,message:'No hay texto que enviar.'};
 let response:Awaited<ReturnType<Invoke>>;
 try{response=await invoke({opportunity_id:opportunityId,sources:input.sources,consent:true});}
 catch{return {ok:false,message:'No se pudo llamar al asistente.'};}
 const data=response.data as {content?:unknown;model?:unknown;sent?:unknown;error?:unknown}|null;
 if(response.error||!data||typeof data.content!=='string'){
  const code=typeof data?.error==='string'?data.error:'';
  return {ok:false,message:messages[code]??'El asistente no pudo responder.'};
 }
 return {ok:true,result:validateAssistOutput(data.content,input),model:typeof data.model==='string'?data.model:'',
  sent:Array.isArray(data.sent)?(data.sent as {id:string;kind:string;chars:number}[]):[]};
}
