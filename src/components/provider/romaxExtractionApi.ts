import {supabase} from '@/integrations/supabase/client';
import {parseJobs,parseEvidence,parseCandidates} from './romaxExtraction';
type ReadName='romax_extract_read_jobs'|'romax_extract_read_candidates'|'romax_extract_read_evidence';
type Reader={rpc:(name:ReadName,args:Record<string,string|number>)=>{abortSignal:(signal:AbortSignal)=>PromiseLike<{data:unknown;error:unknown}>}};
async function read(name:ReadName,args:Record<string,string|number>,signal:AbortSignal){
 const {data,error}=await (supabase as unknown as Reader).rpc(name,args).abortSignal(signal);
 if(error)throw new Error('Extraction unavailable');
 return data;
}
export async function loadJobs(org:string,op:string,offset:number,signal:AbortSignal){return parseJobs(await read('romax_extract_read_jobs',{p_org:org,p_op:op,p_offset:offset,p_limit:50},signal));}
export async function loadCandidates(org:string,op:string,run:string,after:number,signal:AbortSignal){return parseCandidates(await read('romax_extract_read_candidates',{p_org:org,p_op:op,p_run:run,p_after:after,p_limit:50},signal));}
/** Asks for one attachment to be read. The reader, its limits and the scan are decided by the server. */
export async function requestRead(org:string,op:string,doc:string,request:string,retry:boolean){
 return reviewRpc('romax_extract_request_read',{p_org:org,p_op:op,p_doc:doc,p_request:request,p_ack:true,p_retry:retry});
}
export async function loadAllEvidence(org:string,op:string,run:string,signal:AbortSignal){
 const all=[] as Awaited<ReturnType<typeof loadEvidence>>;
 // At most 1000 blocks per run, served 50 at a time.
 for(let after=0,page=0;page<20;page++){
  const rows=await loadEvidence(org,op,run,after,signal);
  all.push(...rows);if(rows.length<50)break;after=rows[rows.length-1].ordinal;
 }
 return all;
}
export async function loadEvidence(org:string,op:string,run:string,after:number,signal:AbortSignal){return parseEvidence(await read('romax_extract_read_evidence',{p_org:org,p_op:op,p_run:run,p_after:after,p_limit:50},signal));}

type ReviewArgs={p_org:string;p_op:string;p_doc:string;p_generation:number;p_run:string;p_candidate:number;p_expected:number;p_request:string;p_decision:string;p_correction:unknown;p_reason:string|null;p_partial_ack:boolean};
type RpcResult={data:unknown;error:{code?:string}|null};
type ReviewClient={rpc:(name:string,args:Record<string,unknown>)=>PromiseLike<RpcResult>};
async function reviewRpc(name:string,args:Record<string,unknown>){const {data,error}=await (supabase as unknown as ReviewClient).rpc(name,args);if(error)throw new Error(error.code==='40001'?'conflict':error.code==='22023'?'invalid':'unavailable');return data;}
export async function saveReview(args:ReviewArgs){return reviewRpc('romax_extract_review_human',args);}
export type ReviewCounts={pending:number;accepted:number;corrected:number;rejected:number};
export async function loadReviewCounts(org:string,op:string,run:string):Promise<ReviewCounts>{
 const v=await reviewRpc('romax_extract_review_summary',{p_org:org,p_op:op,p_run:run});
 if(!v||typeof v!=='object')throw new Error('Invalid response');
 const x=v as Record<string,unknown>;for(const k of ['pending','accepted','corrected','rejected'])if(!Number.isInteger(x[k])||Number(x[k])<0||Number(x[k])>500)throw new Error('Invalid response');
 return x as ReviewCounts;
}
export type ReviewEvent={revision:number;actor_id:string;decision:string;correction:unknown;justification:string|null;created_at:string};
export async function loadReviewHistory(org:string,op:string,run:string,candidate:number,before:number):Promise<ReviewEvent[]>{
 const v=await reviewRpc('romax_extract_review_history',{p_org:org,p_op:op,p_run:run,p_candidate:candidate,p_before:before,p_limit:50});
 if(!Array.isArray(v)||v.length>50||v.some(x=>!x||!Number.isInteger(x.revision)||typeof x.actor_id!=='string'||!['accepted','corrected','rejected'].includes(x.decision)||!(x.justification===null||typeof x.justification==='string')||typeof x.created_at!=='string'))throw new Error('Invalid response');
 return v as ReviewEvent[];
}
