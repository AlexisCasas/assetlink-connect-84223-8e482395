import {Document,Page,Text,View,StyleSheet,pdf} from '@react-pdf/renderer';
export type QuoteLine={analysis_item_id:string;description:string;quantity:number;unit_code:string;unit_price:number;line_total:number;technical_specification?:string|null};
export type QuoteSnapshot={id:string;version_number:number;quote_status:string;is_simulation:boolean;subtotal:number|null;igv:number|null;total:number|null;lines:QuoteLine[];analysis_id:string;created_at:string};
type Identity={client:string;site:string;service:string;reference:string};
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
 point:{paddingLeft:7,paddingVertical:3,fontSize:8.5},
 sum:{flexDirection:'row',justifyContent:'space-between',paddingVertical:5,paddingHorizontal:10,backgroundColor:PALE},
 footer:{position:'absolute',bottom:17,left:34,right:34,flexDirection:'row',justifyContent:'space-between',borderTop:'1 solid #cbd9e3',paddingTop:5,fontSize:7,color:MUTED},
 warning:{marginTop:12,padding:9,backgroundColor:'#fff2dc',color:'#775318',fontSize:9},
});
const money=(n:number|null)=>n===null?'No definido':'S/ '+Number(n).toLocaleString('es-PE',{minimumFractionDigits:2,maximumFractionDigits:2});
const section=(title:string,items:string[])=><><Text style={styles.band}>{title}</Text>{items.map((v,i)=><Text key={i} style={styles.point}>{'• '+v}</Text>)}</>;
export function RomaxQuotationPdf({quote,identity}:{quote:QuoteSnapshot;identity:Identity}){
 const mock=quote.is_simulation;
 return <Document title={`ROMAX - Cotizacion ${identity.reference} V${quote.version_number}`} author="ROMAX CONTRATISTAS S.A.C.">
 <Page size="A4" style={styles.page}>
  <Text style={styles.mark}>ROMAX</Text>
  <View style={styles.header}><Text style={styles.title}>COTIZACIÓN | ROMAX</Text>
   <Text style={styles.small}>ROMAX CONTRATISTAS S.A.C. · RUC 20604268843</Text>
   <Text style={styles.small}>Versión {quote.version_number} · {mock?'SIMULACIÓN - NO EMITIR':'BORRADOR PARA REVISIÓN'}</Text></View>
  <View style={styles.info}>
   {[['Cliente',identity.client],['Sede / ciudad',identity.site],['Servicio',identity.service],['Referencia',identity.reference]].map(([a,b])=><View key={a} style={styles.infoRow}><Text style={styles.infoLabel}>{a}</Text><Text style={styles.infoVal}>{b}</Text></View>)}
  </View>
  <Text style={styles.band}>1. ALCANCE Y PARTIDAS</Text>
  <View style={[styles.line,styles.headLine]}><Text style={styles.itemNum}>N°</Text><Text style={styles.desc}>Alcance / partida</Text><Text style={styles.unit}>Und.</Text><Text style={styles.qty}>Cant.</Text><Text style={styles.unitPrice}>P. unit. S/</Text><Text style={styles.amount}>Importe S/</Text></View>
  {quote.lines.map((item,i)=><View key={item.analysis_item_id} style={styles.line} wrap={false}>
   <Text style={styles.itemNum}>{i+1}</Text><Text style={styles.desc}>{item.description}</Text><Text style={styles.unit}>{item.unit_code||'und'}</Text><Text style={styles.qty}>{item.quantity}</Text><Text style={styles.unitPrice}>{money(item.unit_price)}</Text><Text style={styles.amount}>{money(item.line_total)}</Text>
  </View>)}
  {section('2. ACLARACIONES TÉCNICAS',['Personal técnico calificado y herramientas acordes al servicio.','Medidas, material y sistema de fijación pendientes de confirmar en visita técnica.','Las 7 ubicaciones y cantidades provienen del análisis registrado en ROMAX.'])}
  {section('3. CONSIDERACIONES DE SEGURIDAD',['EPP y protecciones colectivas de acuerdo con la evaluación de riesgos.','SCTR, documentos SST y permisos aplicables al ingreso y ejecución.','Evaluar condiciones de acceso y riesgos de trabajo en balcones.'])}
  {section('4. SOPORTE DE GESTIÓN Y ENTREGA',['Coordinación de accesos y programación de trabajos.','Registro fotográfico del antes y después.','Informe técnico del trabajo realizado y conformidad de entrega.'])}
  <View fixed style={styles.footer}><Text>ventas@romaxfm.com · ROMAX</Text><Text>Página 1 de 2</Text></View>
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
   'Plazo de ejecución: por confirmar luego de visita técnica.',
   'Horario: sujeto a coordinación con la sede.',
   'Garantía: por definir al cerrar el alcance técnico.'
  ])}
  <Text style={styles.band}>7. CONTROL DE VERSIÓN Y APROBACIÓN</Text>
  <Text style={styles.point}>Referencia: {identity.reference} · versión {quote.version_number}</Text>
  <Text style={styles.point}>Estado de revisión: {quote.quote_status}</Text>
  <Text style={styles.point}>Fuente: análisis técnico #{quote.analysis_id}</Text>
  {mock&&<Text style={styles.warning}>Documento de simulación. No enviar al cliente ni tratar sus importes como precios reales.</Text>}
  <View style={styles.footer}><Text>ventas@romaxfm.com · ROMAX</Text><Text>Página 2 de 2</Text></View>
 </Page>
 </Document>;
}
export async function downloadQuotationPdf(quote:QuoteSnapshot,identity:Identity){
 const file=await pdf(<RomaxQuotationPdf quote={quote} identity={identity}/>).toBlob();
 const url=URL.createObjectURL(file);const anchor=document.createElement('a');
 anchor.href=url;anchor.download=`ROMAX_${identity.reference.replace(/[^\w-]/g,'_')}_V${quote.version_number}.pdf`;
 document.body.appendChild(anchor);anchor.click();anchor.remove();
 setTimeout(()=>URL.revokeObjectURL(url),5000);
}
