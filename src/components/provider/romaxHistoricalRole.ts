// The vocabulary and the suggested type of a historical quotation line, shared by the review panel and by the
// reference search of the analysis. A suggestion is never a verification: only a person's review confirms a type.
import type {CommercialQuoteLineItem} from '@/lib/commercialQuoteHistory';
export type Role='priced_parent'|'included_detail'|'individually_priced'|'alternative'|'descriptive'|'needs_review';
export const roleNames:Record<Role,string>={
 priced_parent:'Precio global',included_detail:'Incluida en precio global',
 individually_priced:'Precio individual',alternative:'Alternativa no acumulable',
 descriptive:'Solo descripción del alcance',needs_review:'Tipo por determinar',
};
export function suggestHistoricalRole(line:CommercialQuoteLineItem,withinPricedGroup:boolean):Role {
 if(/^PDF 1\. PROPUESTA ECON.MICA; Grupo \d+(?:[, :]|$)/i.test(line.source_note??''))return 'priced_parent';
 if(withinPricedGroup){
  if(/opci[oó]n|se opta por/i.test(line.source_note??'')||/si se opta por/i.test(line.description))return 'alternative';
  if(/sin precio visible|subpartida incluida|sin precio/i.test(line.source_note??'')&&line.line_total===null)return 'included_detail';
  // Do not silently absorb a priced independent row or an ambiguous source into a global group.
  return 'needs_review';
 }
 if(line.line_total!==null&&line.quantity!==null&&line.unit_price!==null)return 'individually_priced';
 return 'needs_review';
}
