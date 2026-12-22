import {Document,Page,Text,View,StyleSheet,pdf} from '@react-pdf/renderer';
export type QuoteLine={analysis_item_id:string;description:string;quantity:number;unit_code:string;unit_price:number;line_total:number;technical_specification?:string|null};
export type QuoteSnapshot={id:string;version_number:number;quote_status:string;is_simulation:boolean;subtotal:number|null;igv:number|null;total:number|null;lines:QuoteLine[];analysis_id:string;created_at:string};
type Identity={client:string;site:string;service:string;reference:string};
// The saved technical analysis the quote version was built from. Nothing about the job is written in this file.
export type QuoteAnalysis={requested_service:string|null;scope_of_work:string|null;missing_information:unknown;technical_considerations:unknown;risks:unknown};
const NAVY='#193f5d',PALE='#eaf2f8',MUTED='#536b7b';
const styles=StyleSheet.create({
 page:{fontFamily:'Helvetica',fontSize:9,color:'#183246',paddingTop:34,paddingHorizontal:34,paddingBottom:53},
 header:{borderBottom:'1 solid #b5cad8',paddingBottom:12,marginBottom:13},
 title:{fontSize:18,color:NAVY,fontFamily:'Helvetica-Bold',textAlign:'right'},
 small:{fontSize:8,color:MUTED,marginTop:4,textAlign:'right'},
 mark:{position:'absolute',top:34,left:34,fontSize:17,fontFamily:'Helvetica-Bold',color:NAVY},
 info:{marginBottom:10,gap:5},infoRow:{flexDirection:'row'},infoLabel:{width:105,fontFamily:'Helvetica-Bold'},infoVal:{flex:1},
 band:{backgroundColor:NAVY,color:'#ffffff',paddingVertical:6,paddingHorizontal:8,fontFamily:'Helvetica-Bold',fontSize:9,marginTop:13,marginBottom:5},
 line:{flexDirection:'row',alignItems:'center',paddingVertical:6,paddingHorizontal:5,borderBottom:'1 solid #d7e3eb'},
 headLine:{backgroundColor:PALE,fontFamily:'Helvetica-Bold'},
 itemNum:{width:22},desc:{flex:1},unit:{width:35,textAlign:'center'},qty:{width:39,textAlign:'right'},unitPrice:{width:83,textAlign:'right'},amount:{width:90,textAlign:'right'},
 point:{paddingLeft:7,paddingVertical:3,fontSize:8.5,lineHeight:1.4},
 subhead:{paddingLeft:7,paddingTop:5,paddingBottom:2,fontSize:8.5,fontFamily:'Helvetica-Bold',color:NAVY},
 sum:{flexDirection:'row',justifyContent:'space-between',paddingVertical:5,paddingHorizontal:10,backgroundColor:PALE},
 footer:{position:'absolute',bottom:17,left:34,right:34,flexDirection:'row',justifyContent:'space-between',borderTop:'1 solid #cbd9e3',paddingTop:5,fontSize:7,color:MUTED},
 warning:{marginTop:12,padding:9,backgroundColor:'#fff2dc',color:'#775318',fontSize:9},
});
const money=(n:number|null)=>n===null?'No definido':'S/ '+Number(n).toLocaleString('es-PE',{minimumFractionDigits:2,maximumFractionDigits:2});
const points=(items:string[])=>items.map((v,i)=><Text key={i} style={styles.point}>{'• '+v}</Text>);
// minPresenceAhead keeps a title from being left alone at the foot of a page.
const band=(title:string)=><Text style={styles.band} minPresenceAhead={40}>{title}</Text>;
const section=(title:string,items:string[])=><>{band(title)}{points(items)}</>;
const group=(title:string,items:string[])=>items.length>0&&<><Text style={styles.subhead} minPresenceAhead={25}>{title}</Text>{points(items)}</>;
const saved=(value:unknown):string[]=>Array.isArray(value)?value.filter((v):v is string=>typeof v==='string'&&!!v.trim()).map(v=>v.trim()):[];
// A documentary clarification is often written both in the scope and in the pending list. It is left out of the
// printed scope only when a pending entry ends with the same statement; anything else stays. Saved data is not touched.
const clarification=/(?:pendiente de aclaraci[oó]n(?: documental)?|aclaraci[oó]n(?: documental)? pendiente)\s*:\s*([\s\S]*?)(?:\.(?=\s+\p{Lu}|\s*$)|(?=\n)|$)/giu;
const comparable=(text:string)=>' '+text.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/\b(?:senala|consigna|menciona)\b/g,'indica').replace(/[^a-z0-9-]+/g,' ').trim();
const withoutRepeated=(scope:string,pending:string[])=>{
 const listed=pending.map(comparable);
 const printed=scope.replace(clarification,(note:string,body:string)=>{
  const said=comparable(body);
  return said.trim()&&listed.some(entry=>entry.endsWith(said))?'':note;
 });
 // Spacing is only tidied where a note was taken out.
 if(printed===scope)return scope.trim();
 return printed.replace(/[ \t]+$/gm,'').replace(/[ \t]{2,}/g,' ').replace(/\n{2,}/g,'\n').trim();
};
// Pages grow with the saved text, so the number is computed at render time.
const footer=<View fixed style={styles.footer}><Text>ventas@romaxfm.com · ROMAX</Text><Text render={({pageNumber,totalPages})=>`Página ${pageNumber} de ${totalPages}`}/></View>;
export function RomaxQuotationPdf({quote,identity,analysis}:{quote:QuoteSnapshot;identity:Omit<Identity,'service'>;analysis:QuoteAnalysis}){
 const mock=quote.is_simulation;
 const service=analysis.requested_service?.trim()||'Servicio por confirmar';
 const pending=saved(analysis.missing_information),considerations=saved(analysis.technical_considerations),risks=saved(analysis.risks);
 const scope=withoutRepeated(analysis.scope_of_work??'',pending);
 return <Document title={`ROMAX - Cotizacion ${identity.reference} V${quote.version_number}`} author="ROMAX CONTRATISTAS S.A.C.">
 <Page size="A4" style={styles.page}>
  <Text style={styles.mark}>ROMAX</Text>
  <View style={styles.header}><Text style={styles.title}>COTIZACIÓN | ROMAX</Text>
   <Text style={styles.small}>ROMAX CONTRATISTAS S.A.C. · RUC 20604268843</Text>
   <Text style={styles.small}>Versión {quote.version_number} · {mock?'SIMULACIÓN - NO EMITIR':'BORRADOR PARA REVISIÓN'}</Text></View>
  <View style={styles.info}>
   {[['Cliente',identity.client],['Sede / ciudad',identity.site],['Servicio',service],['Referencia',identity.reference]].map(([a,b])=><View key={a} style={styles.infoRow}><Text style={styles.infoLabel}>{a}</Text><Text style={styles.infoVal}>{b}</Text></View>)}
  </View>
  {band('1. ALCANCE Y PARTIDAS')}
  {!!scope&&<Text style={[styles.point,{marginBottom:5}]}>{scope}</Text>}
  <View style={[styles.line,styles.headLine]}><Text style={styles.itemNum}>N°</Text><Text style={styles.desc}>Alcance / partida</Text><Text style={styles.unit}>Und.</Text><Text style={styles.qty}>Cant.</Text><Text style={styles.unitPrice}>P. unit. S/</Text><Text style={styles.amount}>Importe S/</Text></View>
  {quote.lines.map((item,i)=><View key={item.analysis_item_id} style={styles.line} wrap={false}>
   <Text style={styles.itemNum}>{i+1}</Text><Text style={styles.desc}>{item.description}</Text><Text style={styles.unit}>{item.unit_code||'und'}</Text><Text style={styles.qty}>{item.quantity}</Text><Text style={styles.unitPrice}>{money(item.unit_price)}</Text><Text style={styles.amount}>{money(item.line_total)}</Text>
  </View>)}
  {band('2. ACLARACIONES TÉCNICAS')}
  {group('Pendientes por aclarar',pending)}
  {group('Consideraciones registradas',considerations)}
  {pending.length+considerations.length===0&&<Text style={styles.point}>Sin aclaraciones registradas en el análisis técnico.</Text>}
  {section('3. CONSIDERACIONES DE SEGURIDAD',['EPP y protecciones colectivas de acuerdo con la evaluación de riesgos.','SCTR, documentos SST y permisos aplicables al ingreso y ejecución.'])}
  {group('Riesgos registrados',risks)}
  {section('4. SOPORTE DE GESTIÓN Y ENTREGA',['Coordinación de accesos y programación de trabajos.','Entregables y conformidad según el alcance registrado y lo que se acuerde en la revisión comercial.'])}
  {footer}
 </Page>
 <Page size="A4" style={styles.page}>
  <Text style={styles.mark}>ROMAX</Text>
  <View style={styles.header}><Text style={styles.title}>COTIZACIÓN | ROMAX</Text><Text style={styles.small}>Versión {quote.version_number} · {mock?'SIMULACIÓN':'BORRADOR COMERCIAL'}</Text></View>
  <Text style={styles.band}>5. RESUMEN ECONÓMICO</Text>
  {[['Subtotal sin IGV',quote.subtotal],['IGV (18%)',quote.igv],['Total de la propuesta',quote.total]].map(([label,value])=><View key={String(label)} style={styles.sum}><Text>{String(label)}</Text><Text style={{fontFamily:'Helvetica-Bold'}}>{money(value as number|null)}</Text></View>)}
  {mock&&<Text style={styles.warning}>PRECIOS FICTICIOS PARA QA. No representa una oferta comercial aprobada.</Text>}
  {section('6. CONDICIONES COMERCIALES',[
   'Validez de oferta: 30 días (referencial, sujeto a aprobación).',
   'Forma de pago: por confirmar en revisión comercial.',
   'Plazo de ejecución y horario: según lo indicado en el alcance registrado o, si no consta, por confirmar.',
   'Garantía: por definir al cerrar el alcance técnico.'
  ])}
  <Text style={styles.band}>7. CONTROL DE VERSIÓN Y APROBACIÓN</Text>
  <Text style={styles.point}>Referencia: {identity.reference} · versión {quote.version_number}</Text>
  <Text style={styles.point}>Estado de revisión: {quote.quote_status}</Text>
  <Text style={styles.point}>Fuente: análisis técnico #{quote.analysis_id}</Text>
  {mock&&<Text style={styles.warning}>Documento de simulación. No enviar al cliente ni tratar sus importes como precios reales.</Text>}
  {footer}
 </Page>
 </Document>;
}
export async function downloadQuotationPdf(quote:QuoteSnapshot,identity:Omit<Identity,'service'>,analysis:QuoteAnalysis){
 const file=await pdf(<RomaxQuotationPdf quote={quote} identity={identity} analysis={analysis}/>).toBlob();
 const url=URL.createObjectURL(file);const anchor=document.createElement('a');
 anchor.href=url;anchor.download=`ROMAX_${identity.reference.replace(/[^\w-]/g,'_')}_V${quote.version_number}.pdf`;
 document.body.appendChild(anchor);anchor.click();anchor.remove();
 setTimeout(()=>URL.revokeObjectURL(url),5000);
}
