// Copies human-reviewed document proposals into an unsaved analysis draft.
// Append only: existing values are never replaced and no price is ever set.
import type {Candidate} from './romaxExtraction.ts';

export type DraftItem={id?:string;item_type:string;description:string;quantity:string;unit_code:string;technical_specification:string;suggested_cost_item_id:string;source_reference?:unknown};
export type Draft={requestedService:string;scope:string;missingInformation:string;technicalConsiderations:string;risks:string;items:DraftItem[]};
/** Where in a document an item came from. Ids point at the reviewed proposal; nothing here is a price or a quantity. */
export type DocumentOrigin={type:'document_proposal';attachment_id:string;run_id:string;candidate:number;revision:number;decision:'accepted'|'corrected';filename:string;location:Candidate['location']};
export type Reviewed={candidate:Candidate;filename:string;attachment_id?:string;run_id?:string};
export type Skipped={description:string;reason:string};
export const maxItems=100;

const squash=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/\s+/g,' ').trim();
const where=(c:Candidate)=>{const l=c.location;return 'sheet' in l?'hoja '+l.sheet+', celdas '+l.cells:'page' in l?'página '+l.page+', bloque '+l.block:'table' in l?'tabla '+l.table+', fila '+l.row:'paragraph' in l?'párrafo '+l.paragraph:'línea '+l.line;};
const targets:Record<string,[keyof Omit<Draft,'items'|'requestedService'>,string]>={
 scope:['scope',''],deliverable:['technicalConsiderations','Entregable: '],technical_requirement:['technicalConsiderations',''],exclusion:['technicalConsiderations','Exclusión: '],
 risk:['risks',''],missing_information:['missingInformation',''],conflict:['missingInformation','Conflicto por resolver: '],
};

export function addReviewed(draft:Draft,reviewed:Reviewed[]):{draft:Draft;added:number;skipped:Skipped[]}{
 const next:Draft={...draft,items:draft.items.filter(i=>i.description.trim()).map(i=>({...i}))};
 const skipped:Skipped[]=[];let added=0;
 for(const {candidate,filename,attachment_id,run_id} of reviewed){
  // Pending and rejected proposals never pass.
  if(candidate.decision!=='accepted'&&candidate.decision!=='corrected')continue;
  const value=candidate.decision==='corrected'?candidate.correction:candidate.proposal;
  const description=value?.description.replace(/\s+/g,' ').trim();
  if(!value||!description)continue;
  const skip=(reason:string)=>skipped.push({description,reason});
  if(candidate.kind==='requested_service'){
   if(!next.requestedService.trim()){next.requestedService=description;added++;}
   else if(squash(next.requestedService)!==squash(description))skip('El análisis ya tiene otro servicio solicitado; no se reemplaza.');
   continue;
  }
  if(candidate.kind!=='item'){
   const target=targets[candidate.kind];if(!target){skip('Tipo no reconocido.');continue;}
   const [field,prefix]=target,line=prefix+description;
   if(next[field].split('\n').some(x=>squash(x)===squash(line)))continue;
   next[field]=next[field].trim()?next[field].replace(/\n+$/,'')+'\n'+line:line;added++;
   continue;
  }
  const unit=(value.unit_raw??'').trim(),quantity=/^\d{1,12}(\.\d{1,8})?$/.test(value.quantity??'')?value.quantity!:'';
  const same=next.items.find(i=>squash(i.description)===squash(description)&&squash(i.unit_code)===squash(unit));
  if(same){
   const sameQuantity=!(Number(same.quantity||NaN)!==Number(quantity||NaN)&&(same.quantity||quantity));
   // The same item saved before without its origin (for example by an older screen): it keeps its place and only gains the origin. Nothing is duplicated.
   if(sameQuantity&&!same.source_reference&&attachment_id&&run_id){same.source_reference={type:'document_proposal',attachment_id,run_id,candidate:candidate.ordinal,revision:candidate.revision,decision:candidate.decision,filename,location:candidate.location} satisfies DocumentOrigin;added++;continue;}
   if(!sameQuantity)skip('Ya existe con otra cantidad ('+(same.quantity||'sin cantidad')+' frente a '+(quantity||'sin cantidad')+'); revisar a mano.');
   continue;
  }
  if(next.items.length>=maxItems){skip('El análisis admite como máximo '+maxItems+' partidas.');continue;}
  const specification=[value.specification?.trim(),/^(glb|global)\.?$/i.test(unit)?'Partida global.':'',
   'Origen documental: '+filename+', '+where(candidate)+(candidate.revision>0?' (revisión '+candidate.revision+').':' (revisado en pantalla).')].filter(Boolean).join('\n');
  next.items.push({item_type:'other',description,quantity,unit_code:unit,technical_specification:specification,suggested_cost_item_id:'',
   ...(attachment_id&&run_id?{source_reference:{type:'document_proposal',attachment_id,run_id,candidate:candidate.ordinal,revision:candidate.revision,decision:candidate.decision,filename,location:candidate.location} satisfies DocumentOrigin}:{})});added++;
 }
 if(!next.items.length)next.items=draft.items;
 return {draft:next,added,skipped};
}
