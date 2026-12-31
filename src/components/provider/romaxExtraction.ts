import type {Attachment} from './romaxRequestList';
export const extractionMimes=['application/pdf','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.openxmlformats-officedocument.wordprocessingml.document','text/plain'] as const;
export const statuses=['queued','running','succeeded','partial','unsupported','failed','cancelled'] as const;
export type ExtractionStatus=typeof statuses[number];
export type ExtractionJob={job_id:string;attachment_id:string;generation:number;status:ExtractionStatus;parser_version:string;source_hash:string;attempts:number;created_at:string;finished_at:string|null;error_code:string|null;run_id:string|null};
export type Location=Record<string,string|number>;
export type Evidence={ordinal:number;location:Location;excerpt:string};
export type Proposal={description:string;quantity?:string|null;quantity_raw?:string|null;unit_raw?:string|null;code_raw?:string|null;specification?:string|null;flags?:string[]};
export type Candidate={ordinal:number;kind:string;proposal:Proposal;location:Location;excerpt:string;revision:number;decision:'pending'|'accepted'|'corrected'|'rejected';correction:Proposal|null};
export const statusLabels:Record<ExtractionStatus,string>={queued:'En cola',running:'Procesando',succeeded:'Completado',partial:'Parcial · revisar cobertura',unsupported:'No compatible',failed:'Fallido',cancelled:'Cancelado'};
export const kindLabels:Record<string,string>={requested_service:'Servicio solicitado',scope:'Alcance',technical_requirement:'Requisito técnico',exclusion:'Exclusión',risk:'Seguridad / riesgo',missing_information:'Información faltante',deliverable:'Entregable',item:'Partida',conflict:'Conflicto'};
export const decisionLabels:Record<Candidate['decision'],string>={pending:'Pendiente',accepted:'Aceptada',corrected:'Corregida',rejected:'Rechazada'};
export const decisionStyles:Record<Candidate['decision'],string>={pending:'border-border bg-muted/30 text-foreground',accepted:'border-green-300 bg-green-50 text-green-900 dark:border-green-800 dark:bg-green-950 dark:text-green-100',corrected:'border-blue-300 bg-blue-50 text-blue-900 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-100',rejected:'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100'};
export const reasonLabels:Record<string,string>={limit:'Límite de procesamiento',no_text:'Sin texto recuperable / posible OCR',unsupported_format:'Formato o cobertura no compatible',unsafe_structure:'Rechazado por seguridad o estructura no admitida',encrypted:'Archivo cifrado',timeout:'Tiempo agotado',worker_error:'Error del motor',source_changed:'Original no coincide',cancelled:'Cancelado',lease_expired:'Reserva vencida'};
export type ReadingState='pending_scan'|'processing'|'ready'|'rejected'|'error';
export const readingLabels:Record<ReadingState,string>={pending_scan:'Pendiente de escaneo',processing:'En procesamiento',ready:'Listo para revisar',rejected:'Rechazado',error:'Error'};
const technical=['worker_error','timeout','lease_expired'];
export function readingState(job:Pick<ExtractionJob,'status'|'error_code'>):ReadingState{
 if(job.status==='queued')return 'pending_scan';
 if(job.status==='running')return 'processing';
 if(job.status==='succeeded'||job.status==='partial')return 'ready';
 if(job.status==='unsupported'||(job.status==='failed'&&!technical.includes(job.error_code??'')))return 'rejected';
 return 'error';
}
/** The database decides again; this only avoids offering what it would refuse. */
export const canRetry=(job:Pick<ExtractionJob,'status'|'error_code'>)=>job.status==='cancelled'||(job.status==='failed'&&technical.includes(job.error_code??''));
/** What the reader could not do, in plain words. Null when there is nothing to warn about. */
export function limitationNote(job:Pick<ExtractionJob,'status'|'error_code'>,mime:string|null):string|null{
 const pdf=mime==='application/pdf';
 if(job.error_code==='no_text')return pdf?'No se encontró texto: el PDF puede ser una imagen o un escaneo. No hay reconocimiento de imágenes (OCR).':'No se encontró texto legible en el archivo.';
 if(job.status!=='partial'&&job.status!=='unsupported')return null;
 const why=job.error_code==='limit'?'Se alcanzó un límite de lectura.':job.error_code==='encrypted'?'El archivo está protegido con contraseña.':'Alguna parte no se pudo interpretar (por ejemplo imágenes, encabezados, fórmulas o tablas).';
 return why+(pdf?' En PDF las tablas se leen como texto suelto, sin columnas.':'')+' Revisa el documento original.';
}
export function canExtract(a:Attachment){return a.source_system==='gmail'&&['quarantined','released_unscanned'].includes(a.availability_status??'')&&(a.scan_status==='pending'||a.scan_status==='clean')&&a.processing_status==='downloaded'&&!a.restriction_code&&typeof a.size_bytes==='number'&&a.size_bytes>0&&a.size_bytes<=10485760&&extractionMimes.some(m=>m===a.mime_type);}
export function locationLabel(x:Location){if('page' in x)return 'Página '+x.page+' · Bloque '+x.block;if('sheet' in x)return 'Hoja '+x.sheet+' (#'+x.sheet_index+') · '+x.cells;if('table' in x)return 'Tabla '+x.table+' · Fila '+x.row+' · Celda '+x.cell+' · Párrafo '+x.paragraph;if('paragraph' in x)return 'Párrafo '+x.paragraph;if('line' in x)return 'Línea '+x.line;return 'Ubicación no reconocida';}
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const integer=(v:unknown,min:number,max:number):v is number=>typeof v==='number'&&Number.isInteger(v)&&v>=min&&v<=max;
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const string=(v:unknown,max:number):v is string=>typeof v==='string'&&v.length<=max;
const nullable=(v:unknown,limit:number)=>v===null||string(v,limit);
const exact=(o:Record<string,unknown>,keys:string[])=>Object.keys(o).length===keys.length&&keys.every(k=>Object.prototype.hasOwnProperty.call(o,k));
const cell=(v:string)=>/^[A-Z]{1,3}[1-9][0-9]{0,6}(:[A-Z]{1,3}[1-9][0-9]{0,6})?$/.test(v);
function location(v:unknown):v is Location{
 if(!object(v))return false;
 if(exact(v,['page','block']))return integer(v.page,1,100)&&integer(v.block,1,999999);
 if(exact(v,['sheet','sheet_index','cells']))return string(v.sheet,31)&&v.sheet.length>0&&integer(v.sheet_index,1,20)&&string(v.cells,32)&&cell(v.cells);
 if(exact(v,['paragraph']))return integer(v.paragraph,1,999999);
 if(exact(v,['line']))return integer(v.line,1,999999);
 return exact(v,['table','row','cell','paragraph'])&&Object.values(v).every(x=>integer(x,1,999999));
}
function proposal(v:unknown):v is Proposal{
 if(!object(v)||!string(v.description,2000)||!v.description.trim()||Object.keys(v).some(k=>!['description','quantity','quantity_raw','unit_raw','code_raw','specification','flags'].includes(k)))return false;
 for(const k of ['quantity','quantity_raw','unit_raw','code_raw','specification'])if(k in v&&!nullable(v[k],k==='specification'?2000:100))return false;
 return !('flags' in v)||(Array.isArray(v.flags)&&v.flags.length<=12&&v.flags.every(f=>string(f,64)));
}
function page<T>(v:unknown,check:(x:unknown)=>x is T,unique:(x:T)=>string|number):T[]{
 if(!Array.isArray(v)||v.length>50||!v.every(check)||new Set(v.map(unique)).size!==v.length)throw new Error('Invalid extraction response');
 return v;
}
export const parseJobs=(v:unknown)=>page(v,(x):x is ExtractionJob=>object(x)&&uuid(x.job_id)&&uuid(x.attachment_id)&&integer(x.generation,1,2147483647)&&statuses.some(s=>s===x.status)&&string(x.parser_version,80)&&typeof x.source_hash==='string'&&/^[a-f0-9]{64}$/.test(x.source_hash)&&integer(x.attempts,0,3)&&string(x.created_at,64)&&nullable(x.finished_at,64)&&nullable(x.error_code,64)&&(x.run_id===null||uuid(x.run_id)),x=>x.job_id);
export const parseEvidence=(v:unknown)=>page(v,(x):x is Evidence=>object(x)&&integer(x.ordinal,1,1000)&&location(x.location)&&string(x.excerpt,4000),x=>x.ordinal);
export const parseCandidates=(v:unknown)=>page(v,(x):x is Candidate=>object(x)&&integer(x.ordinal,1,500)&&typeof x.kind==='string'&&Object.prototype.hasOwnProperty.call(kindLabels,x.kind)&&proposal(x.proposal)&&location(x.location)&&string(x.excerpt,4000)&&integer(x.revision,0,2147483647)&&['pending','accepted','corrected','rejected'].some(s=>s===x.decision)&&(x.correction===null||proposal(x.correction))&&((x.decision==='corrected')===(x.correction!==null)),x=>x.ordinal);
export const latestJobs=(jobs:ExtractionJob[])=>{const map=new Map<string,ExtractionJob>();for(const job of jobs){const old=map.get(job.attachment_id);if(!old||job.created_at>old.created_at||(job.created_at===old.created_at&&job.job_id<old.job_id))map.set(job.attachment_id,job);}return map;};
