// First complete quotation journey, synthetic. Three steps called by .github/workflows/romax-journey.yml:
//   suggest  <opportunities.json> <out.json>     the screen's visit suggestion, from the stored mail text
//   analysis <visit-result.json>  <out.json>     the analysis payload a person saves, from the visit result
//   export   <facts.json> <outdir>               client and internal Excel from the SAME saved version
// Usage: node --experimental-strip-types scripts/qa/romax_journey.ts <step> <in> <out>
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createRequire} from 'node:module';
import {suggestVisit} from '../../src/components/provider/romaxVisit.ts';
import {addVisitResults,analysisGaps} from '../../src/components/provider/romaxVisitResults.ts';
import {DEFAULT_EXTRAS,DEFAULT_NOTES} from '../../src/components/provider/romaxQuoteExport.ts';
import {buildDetailed,toClientXlsx,toInternalXlsx,clientFileName,internalFileName,traceText,type DetailedInput} from '../../src/components/provider/romaxQuoteDetailed.ts';
const require=createRequire(import.meta.url);
const fail=(m:string):never=>{console.error('FAIL: '+m);process.exit(1);};
const ok=(c:unknown,m:string)=>{if(!c)fail(m);};
const [step,input,out]=process.argv.slice(2);
const read=(p:string)=>JSON.parse(readFileSync(p,'utf8'));
const OPP1='d2300000-0000-4000-8000-000000000001',OPP2='d2300000-0000-4000-8000-000000000002';

if(step==='suggest'){
 const rows=read(input) as {id:string;subject:string;snippet:string;source:string}[];
 const by=(id:string)=>rows.find(r=>r.id===id)!;
 ok(rows.every(r=>r.source==='gmail'),'both requests come from the Gmail origin');
 const s1=suggestVisit({subject:by(OPP1).subject,snippet:by(OPP1).snippet,attachments:0});
 const s2=suggestVisit({subject:by(OPP2).subject,snippet:by(OPP2).snippet,attachments:0});
 ok(s1.value==='required'&&/visita técnica/.test(s1.evidence[0]?.excerpt??''),'request 1 should suggest "requires visit" with the mail sentence as evidence');
 ok(s2.value==='probably_not'&&/No se requiere visita/.test(s2.evidence[0]?.excerpt??''),'request 2 should suggest "probably not" with the mail sentence as evidence');
 writeFileSync(out,JSON.stringify({rules:s1.rulesVersion,suggested1:s1.value,evidence1:JSON.stringify(s1.evidence),suggested2:s2.value,evidence2:JSON.stringify(s2.evidence)}));
 console.log(JSON.stringify({request1:[s1.value,s1.evidence[0].excerpt],request2:[s2.value,s2.evidence[0].excerpt]}));
}else if(step==='analysis'){
 const r=read(input);
 const added=addVisitResults({requestedService:'',scope:'',missingInformation:'',technicalConsiderations:'',risks:'',items:[]},r);
 ok(added.skipped.length===0,'nothing skipped');
 const before=analysisGaps(added.draft).map(g=>g.text);
 // The visit did not give the electrician's quantity: it is reported, not invented.
 ok(before.includes('«Electricista (jornada)»: falta la cantidad.'),'the missing quantity must be reported');
 ok(added.draft.items.find(i=>i.description==='Electricista (jornada)')!.quantity==='','the system did not fill the quantity');
 ok(before.includes('Falta el servicio solicitado.'),'the missing service must be reported');
 // A person completes what the visit did not say, and chooses the catalogue resource of two materials.
 const draft={...added.draft,requestedService:'Cambio del cableado del tablero general, sede Norte'};
 const resource:Record<string,string>={'Cable sintético 10 mm':'d2600000-0000-4000-8000-000000000001','Tubo sintético 1 pulgada':'d2600000-0000-4000-8000-000000000002'};
 draft.items=draft.items.map(i=>({...i,quantity:i.description==='Electricista (jornada)'?'2':i.quantity,suggested_cost_item_id:resource[i.description]??''}));
 const after=analysisGaps(draft).map(g=>g.text);
 ok(!after.some(t=>/falta la cantidad|falta la unidad|Falta el servicio|Falta el alcance/.test(t)),'completed gaps are gone');
 ok(after.some(t=>/Pendiente de obtener: Plano unifilar/.test(t)),'what the visit could not get stays listed');
 const lines=(v:string)=>v.split('\n').map(x=>x.trim()).filter(Boolean);
 const payload={requested_service:draft.requestedService,scope:draft.scope,missing:lines(draft.missingInformation),considerations:lines(draft.technicalConsiderations),
  items:draft.items.map(i=>({item_type:i.item_type,description:i.description,quantity:i.quantity.trim()?Number(i.quantity):null,unit_code:i.unit_code.trim()||null,technical_specification:i.technical_specification.trim()||null,suggested_cost_item_id:i.suggested_cost_item_id||null}))};
 ok(payload.items.length===4,'four items reach the analysis');
 writeFileSync(out,JSON.stringify(payload));
 console.log(JSON.stringify({items:payload.items.length,gaps_before:before.length,gaps_after:after.length}));
}else if(step==='export'){
 const {facts,quote,items,decisions,analyses,statuses}=read(input) as any;
 // Who may see what.
 ok(facts.with_cost===true&&facts.without_cost===false,'only the person with cost access can read rates');
 ok(facts.quote_manager_versions>=1,'the quote manager reads the saved version');
 ok(facts.viewer_versions===0&&facts.viewer_results===0&&facts.viewer_decisions===0,'a viewer reads no quotation, visit result or visit decision');
 // The two human decisions and what the screen had suggested.
 const d1=decisions.find((d:any)=>d.opportunity_id===OPP1),d2=decisions.find((d:any)=>d.opportunity_id===OPP2);
 ok(d1.decision==='required'&&d1.suggested==='required'&&d1.agreed,'request 1: visit confirmed by a person');
 ok(d2.decision==='not_required'&&d2.suggested==='probably_not'&&d2.agreed,'request 2: "no visit" confirmed by a person');
 ok(analyses.length===2&&analyses.find((a:any)=>a.opportunity_id===OPP1).items===4&&analyses.find((a:any)=>a.opportunity_id===OPP2).items===1,'both analyses saved');
 ok(statuses.every((s:any)=>s.status==='in_analysis'),'saving the analysis moved both requests to "in analysis" and nothing else: none is marked quoted or sent');
 // The saved version and where each price came from.
 ok(quote.is_simulation===true&&quote.quote_status==='draft','saved as a draft simulation (one rate is still pending)');
 const origins=(quote.lines as any[]).map(l=>l.price_origin).sort();
 ok(JSON.stringify(origins)===JSON.stringify(['catalogo_aprobado','catalogo_por_revisar','manual','manual']),'price origins: '+origins.join(','));
 ok((quote.lines as any[]).filter(l=>l.needs_review).length===1,'exactly one line needs review (the pending rate)');
 const unitCosts=Object.fromEntries((quote.lines as any[]).map(l=>[l.description,l.quantity]));
 ok(Number(unitCosts['Electricista (jornada)'])===2&&Number(unitCosts['Cable sintético 10 mm'])===40,'quantities are the ones typed, not invented');
 const di:DetailedInput={quote,identity:{client:'CLIENTE SINTÉTICO S.A.C.',site:'Sede Norte (sintética)',service:'Cambio del cableado del tablero general',reference:'JOURNEY-0001'},
  itemTypes:Object.fromEntries((items as any[]).map(i=>[i.id,i.item_type])),categories:{},extras:DEFAULT_EXTRAS.map(e=>({...e})),markupIncluded:false,generatedOn:'2027-01-11T15:00:00Z',
  notes:{security:DEFAULT_NOTES.security,clarifications:DEFAULT_NOTES.clarifications,validity:DEFAULT_NOTES.validity,payment:DEFAULT_NOTES.payment,delivery:DEFAULT_NOTES.delivery}};
 const d=buildDetailed(di);   // refuses when the lines do not add up to the saved totals
 ok(d.subtotal===Number(quote.subtotal)&&d.igv===Number(quote.igv)&&d.total===Number(quote.total),'totals are the saved version\'s');
 const client=await toClientXlsx(d,di);
 mkdirSync(out,{recursive:true});
 writeFileSync(out+'/'+clientFileName(di.identity.reference,quote.version_number),client);
 let internalWritten=false;
 // Same rule as the panel: the internal detail is produced only for a person with cost access.
 if(facts.with_cost){const internal=await toInternalXlsx(d,di);writeFileSync(out+'/'+internalFileName(di.identity.reference,quote.version_number),internal);internalWritten=true;
  const ExcelJS=require('exceljs');const text=async(b:Uint8Array)=>{const wb=new ExcelJS.Workbook();await wb.xlsx.load(b);let t='';wb.eachSheet((ws:any)=>ws.eachRow((r:any)=>r.eachCell({includeEmpty:false},(c:any)=>{t+=(typeof c.value==='object'&&c.value!==null?JSON.stringify(c.value):String(c.value))+'\n';})));return {wb,t};};
  const i=await text(internal),c=await text(client);
  ok(/NO ENVIAR AL CLIENTE/.test(i.t),'the internal file says it is internal');
  ok(d.lines.length===4&&d.lines.filter(l=>l.cost_unit_with_igv!==null).length>=2,'the internal detail carries costs for the lines that have a rate');
  for(const l of d.lines)ok(i.t.includes(l.description),'internal file lists '+l.description);
  for(const l of d.lines)ok(c.t.includes(l.description),'client file lists '+l.description);
  // Nothing internal in the client file: reasons, rate snapshot, origins, decision ids, "NO ENVIAR".
  const secrets=(quote.lines as any[]).flatMap(l=>[l.price_reason,l.price_decision_id,l.price_decided_by,l.price_rate_id,l.price_rate?.cost_item_code,l.price_rate?.cost_item_name]).filter(Boolean) as string[];
  for(const s of new Set(secrets))ok(!c.t.includes(s),'internal value in the client file: '+s);
  ok(/SIMULACIÓN - NO ENVIAR AL CLIENTE/.test(c.t),'a simulation says so on the client file');
  ok(!/DETALLE INTERNO|COSTOS INTERNOS|MARGEN|MÁRGEN|catalogo_/i.test(c.t),'the client file has no internal marker, margin or price origin code');
  ok(i.t.includes('V'+quote.version_number)&&traceText(d,di).includes('V'+quote.version_number),'the internal file names the saved version it came from');
 }
 console.log(JSON.stringify({version:quote.version_number,simulation:quote.is_simulation,lines:quote.lines.length,subtotal:d.subtotal,igv:d.igv,total:d.total,pending_concepts:d.pending.length,internal_written:internalWritten}));
}else fail('unknown step');
