// Copies human-reviewed document proposals into an unsaved analysis draft.
// Append only: existing values are never replaced and no price is ever set.
import type {Candidate} from './romaxExtraction.ts';

export type DraftItem={id?:string;item_type:string;description:string;quantity:string;unit_code:string;technical_specification:string;suggested_cost_item_id:string;source_reference?:unknown};
/** `lineSources` is present only when the caller keeps the origin of text lines; without it nothing is recorded. */
export type Draft={requestedService:string;scope:string;missingInformation:string;technicalConsiderations:string;risks:string;items:DraftItem[];lineSources?:LineSource[]};
/** Where in a document an item came from. Ids point at the reviewed proposal; nothing here is a price or a quantity. */
export type DocumentOrigin={type:'document_proposal';attachment_id:string;run_id:string;candidate:number;revision:number;decision:'accepted'|'corrected';filename:string;location:Candidate['location']}&Partial<AssistedOrigin>;
/** Extra trace of a line worded by the assisted draft. `claims: false`: it cites the proposal without standing for it. */
export type AssistedOrigin={claims:boolean;assisted:string;received_at:string|null};
export type LineField='requested_service'|'scope_of_work'|'missing_information'|'technical_considerations'|'risks';
/** Where a line of the analysis text came from. `line` is the exact saved text: an edited line no longer claims the document. */
export type LineSource=Omit<DocumentOrigin,'type'>&{field:LineField;line:string};
export const draftField:Record<LineField,keyof Pick<Draft,'requestedService'|'scope'|'missingInformation'|'technicalConsiderations'|'risks'>>={
 requested_service:'requestedService',scope_of_work:'scope',missing_information:'missingInformation',technical_considerations:'technicalConsiderations',risks:'risks'};
/** Only the sources whose line is still written, word for word, in its field. */
export const liveSources=(draft:Draft):LineSource[]=>(draft.lineSources??[]).filter(s=>draft[draftField[s.field]].split('\n').some(l=>l.trim()===s.line));
/** `shared`: one proposal may back several text lines, so only the text itself tells a repeat apart. */
export type Reviewed={candidate:Candidate;filename:string;attachment_id?:string;run_id?:string;shared?:boolean;extra?:AssistedOrigin};
export type Skipped={description:string;reason:string};
export const maxItems=100;

const squash=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/\s+/g,' ').trim();
const where=(c:Candidate)=>{const l=c.location;return 'sheet' in l?'hoja '+l.sheet+', celdas '+l.cells:'page' in l?'página '+l.page+', bloque '+l.block:'table' in l?'tabla '+l.table+', fila '+l.row:'paragraph' in l?'párrafo '+l.paragraph:'línea '+l.line;};
const targets:Record<string,[LineField,string]>={
 scope:['scope_of_work',''],deliverable:['technical_considerations','Entregable: '],technical_requirement:['technical_considerations',''],exclusion:['technical_considerations','Exclusión: '],
 risk:['risks',''],missing_information:['missing_information',''],conflict:['missing_information','Conflicto por resolver: '],
};
const amount=(quantity:string,unit:string)=>(quantity||'sin cantidad')+(unit?' '+unit:'');

/**
 * `added` counts what entered the draft from a proposal; `noted` counts contradictions written into the pending list
 * so they are still there after saving and opening again. Proposals already in the draft are recognised by their
 * review record, so editing what was imported does not bring it in a second time.
 */
export function addReviewed(draft:Draft,reviewed:Reviewed[]):{draft:Draft;added:number;noted:number;skipped:Skipped[]}{
 const next:Draft={...draft,items:draft.items.filter(i=>i.description.trim()).map(i=>({...i})),...(draft.lineSources?{lineSources:[...draft.lineSources]}:{})};
 const skipped:Skipped[]=[];let added=0,noted=0;
 for(const {candidate,filename,attachment_id,run_id,shared,extra} of reviewed){
  const decision=candidate.decision;
  const value=decision==='corrected'?candidate.correction:candidate.proposal;
  const description=value?.description.replace(/\s+/g,' ').trim();
  if(!value||!description)continue;
  const skip=(reason:string)=>skipped.push({description,reason});
  const known=run_id&&!shared?[...next.items.map(i=>i.source_reference as DocumentOrigin|null|undefined),...(next.lineSources??[])]
   .find(o=>!!o&&o.claims!==false&&o.run_id===run_id&&o.candidate===candidate.ordinal&&!('line' in o&&o.line.startsWith('Conflicto por resolver: «'))):undefined;
  // Pending and rejected proposals never pass.
  if(decision!=='accepted'&&decision!=='corrected'){
   if(known&&decision==='rejected')skip('Esta propuesta ya estaba en el borrador y ahora está rechazada. Quite lo que vino de ella o revísela de nuevo antes de guardar.');
   continue;
  }
  if(known){
   if(known.revision<candidate.revision)skip('La propuesta se corrigió después de agregarla. El borrador no se cambió: compárelo a mano.');
   continue;
  }
  const origin=attachment_id&&run_id?{attachment_id,run_id,candidate:candidate.ordinal,revision:candidate.revision,decision,filename,location:candidate.location,...extra}:null;
  const itemOrigin=():DocumentOrigin=>({type:'document_proposal',...origin!});
  const record=(field:LineField,line:string)=>{
   if(origin&&next.lineSources&&!next.lineSources.some(s=>s.field===field&&s.line===line)){next.lineSources.push({...origin,field,line});return true;}
   return false;
  };
  const has=(field:LineField,line:string)=>next[draftField[field]].split('\n').find(x=>squash(x)===squash(line));
  const append=(field:LineField,line:string)=>{const key=draftField[field];next[key]=next[key].trim()?next[key].replace(/\n+$/,'')+'\n'+line:line;record(field,line);};
  const contradiction=(text:string)=>{
   const line='Conflicto por resolver: '+text;
   // A note the person already reworded is not written again.
   const already=has('missing_information',line)||(run_id&&next.lineSources?.some(s=>s.run_id===run_id&&s.candidate===candidate.ordinal&&s.field==='missing_information'));
   if(!already){append('missing_information',line);noted++;}
  };
  if(candidate.kind==='requested_service'){
   if(!next.requestedService.trim()){next.requestedService=description;record('requested_service',description);added++;}
   else if(squash(next.requestedService)===squash(description)){if(record('requested_service',next.requestedService.trim()))added++;}
   else{skip('El análisis ya tiene otro servicio solicitado; no se reemplaza.');contradiction('«'+description+'» es otro servicio solicitado según el documento; el análisis dice «'+next.requestedService.trim()+'».');}
   continue;
  }
  if(candidate.kind!=='item'){
   const target=targets[candidate.kind];if(!target){skip('Tipo no reconocido.');continue;}
   const [field,prefix]=target,line=prefix+description,written=has(field,line);
   if(written!==undefined){if(record(field,written.trim()))added++;continue;}
   append(field,line);added++;
   continue;
  }
  const unit=(value.unit_raw??'').trim(),quantity=/^\d{1,12}(\.\d{1,8})?$/.test(value.quantity??'')?value.quantity!:'';
  const same=next.items.find(i=>squash(i.description)===squash(description)&&squash(i.unit_code)===squash(unit));
  if(same){
   const sameQuantity=!(Number(same.quantity||NaN)!==Number(quantity||NaN)&&(same.quantity||quantity));
   // The same item saved before without its origin (for example by an older screen): it keeps its place and only gains the origin. Nothing is duplicated.
   if(sameQuantity&&!same.source_reference&&origin){same.source_reference=itemOrigin();added++;continue;}
   if(!sameQuantity){
    skip('Ya existe con otra cantidad ('+(same.quantity||'sin cantidad')+' frente a '+(quantity||'sin cantidad')+'); revisar a mano.');
    contradiction('«'+description+'»: el análisis indica '+amount(same.quantity,same.unit_code)+' y el documento '+amount(quantity,unit)+'.');
   }
   continue;
  }
  if(next.items.length>=maxItems){skip('El análisis admite como máximo '+maxItems+' partidas.');continue;}
  const otherUnit=unit?next.items.find(i=>squash(i.description)===squash(description)&&i.unit_code.trim()):undefined;
  if(otherUnit)contradiction('«'+description+'» figura con dos unidades ('+otherUnit.unit_code.trim()+' y '+unit+'). Confirmar si son partidas distintas.');
  // A quantity the reader saw but could not read safely stays visible as written; it never becomes a number.
  const unread=!quantity&&(value.quantity_raw??value.quantity??'').trim();
  const specification=[value.specification?.trim(),/^(glb|global)\.?$/i.test(unit)?'Partida global.':'',
   unread?'Cantidad escrita en el documento sin interpretar: «'+unread+'».':'',
   'Origen documental: '+filename+', '+where(candidate)+(candidate.revision>0?' (revisión '+candidate.revision+').':' (revisado en pantalla).')].filter(Boolean).join('\n');
  next.items.push({item_type:'other',description,quantity,unit_code:unit,technical_specification:specification,suggested_cost_item_id:'',
   ...(origin?{source_reference:itemOrigin()}:{})});added++;
 }
 if(!next.items.length)next.items=draft.items;
 return {draft:next,added,noted,skipped};
}
