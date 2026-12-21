// Turns detected data that a person checked (and maybe corrected) into draft entries.
import {addReviewed,type Draft,type Skipped} from './romaxDocumentAnalysis.ts';
import {groupLabels,type DocumentProposal} from './romaxDocumentProposals.ts';

export type Detected={key:string;filename:string;proposal:DocumentProposal;excerpt:string;partial:boolean};
export type Choice={selected:boolean;text:string;quantity:string;unit:string};
export const startingChoice=(p:DocumentProposal):Choice=>({selected:false,text:p.text,quantity:p.quantity??'',unit:p.unit??''});
/** Deadlines of the quotation and visits belong to the request record, not to the analysis draft. */
export const addable=(p:DocumentProposal)=>p.group!=='quote_deadline'&&p.group!=='visit_date';
export const validQuantity=(v:string)=>v===''||/^\d{1,12}(\.\d{1,8})?$/.test(v);

export function addDetected(draft:Draft,rows:Detected[],choices:Record<string,Choice>):{draft:Draft;added:number;skipped:Skipped[]}{
 const reviewed=rows.flatMap(({key,filename,proposal:p})=>{
  const c=choices[key];
  if(!c?.selected||!addable(p)||!c.text.trim()||!validQuantity(c.quantity))return [];
  const item=p.group!=='scope'&&p.group!=='execution_time';
  const corrected=c.text!==p.text||c.quantity!==(p.quantity??'')||c.unit!==(p.unit??'');
  const value={description:(p.group==='execution_time'?groupLabels.execution_time+': ':'')+c.text.trim(),quantity:item?c.quantity||null:null,unit_raw:item?c.unit.trim()||null:null,
   specification:[p.hours&&'Horas-hombre: '+p.hours,p.days&&'Días: '+p.days].filter(Boolean).join(' · ')||null};
  const kind=p.group==='scope'?'scope':p.group==='execution_time'?'technical_requirement':'item';
  return [{filename,candidate:{ordinal:p.ordinal,kind,proposal:value,location:p.location,excerpt:'',revision:0,
   decision:corrected?'corrected' as const:'accepted' as const,correction:corrected?value:null}}];
 });
 return addReviewed(draft,reviewed);
}
