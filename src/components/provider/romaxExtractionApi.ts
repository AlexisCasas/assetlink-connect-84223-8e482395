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
export async function loadEvidence(org:string,op:string,run:string,after:number,signal:AbortSignal){return parseEvidence(await read('romax_extract_read_evidence',{p_org:org,p_op:op,p_run:run,p_after:after,p_limit:50},signal));}
