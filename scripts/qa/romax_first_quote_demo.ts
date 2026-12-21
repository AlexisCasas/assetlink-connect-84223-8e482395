// Reads the draft saved by supabase/qa/first-quote/demo.sql and writes the client workbook.
// Usage: node --experimental-strip-types scripts/qa/romax_first_quote_demo.ts <quote.json> <out.xlsx>
import {readFileSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {buildModel,toXlsx,DEFAULT_EXTRAS,DEFAULT_NOTES} from '../../src/components/provider/romaxQuoteExport.ts';
const require=createRequire(import.meta.url);
const {quote,items}=JSON.parse(readFileSync(process.argv[2],'utf8')) as {quote:any;items:{id:string;item_type:string}[]};
const model=buildModel({quote,identity:{client:'CLIENTE DE PRUEBA S.A.C.',site:'Sede de prueba',service:'Servicio sintético de demostración',reference:'DEMO-CI'},
 itemTypes:Object.fromEntries(items.map(i=>[i.id,i.item_type])),sections:{},extras:DEFAULT_EXTRAS.map(e=>({...e})),
 notes:{security:DEFAULT_NOTES.security,clarifications:DEFAULT_NOTES.clarifications,validity:DEFAULT_NOTES.validity,payment:DEFAULT_NOTES.payment,delivery:DEFAULT_NOTES.delivery}});
const bytes=await toXlsx(model);writeFileSync(process.argv[3],bytes);
const fail=(m:string)=>{console.error('FAIL: '+m);process.exit(1);};
// 1. Totals in the workbook are the totals the database saved.
if(model.subtotal!==Number(quote.subtotal)||model.igv!==Number(quote.igv)||model.total!==Number(quote.total))fail('totals differ from the saved draft');
const ExcelJS=require('exceljs');const wb=new ExcelJS.Workbook();await wb.xlsx.load(bytes);const ws=wb.getWorksheet('Cotización');
let all='';const exact=new Set<string>();ws.eachRow((r:any)=>r.eachCell({includeEmpty:false},(c:any)=>{all+=JSON.stringify(c.value)+'\n';const v=c.value;exact.add(String(typeof v==='object'&&v!==null?(v.result??''):v));}));
// 2. Nothing internal: no reasons, rate snapshot data, origins or decision ids.
const internal=[...new Set<string>((quote.lines as any[]).flatMap(l=>[l.price_reason,l.price_decision_id,l.price_decided_by,l.price_rate_id,l.price_origin,l.price_rate?.cost_item_code,l.price_rate?.cost_item_name,String(l.price_rate?.unit_cost_pen??'')]).filter(Boolean))];
// Numbers are compared as whole cell values (a short number is a substring of unrelated text); text is searched everywhere.
for(const s of internal){const numeric=/^-?\d+(\.\d+)?$/.test(s);if(numeric?(exact.has(s)||exact.has(String(Number(s)))):all.includes(s))fail('internal value in the workbook: '+s);}
const needsReview=(quote.lines as any[]).filter(l=>l.needs_review).length;
console.log(JSON.stringify({version:quote.version_number,simulation:quote.is_simulation,lines:quote.lines.length,lines_needing_review:needsReview,subtotal:model.subtotal,igv:model.igv,total:model.total,pending_concepts:model.pending.length,internal_values_checked:internal.length,internal_values_found:0}));
