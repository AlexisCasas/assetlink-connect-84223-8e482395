// Writes a synthetic example workbook (fictitious client and prices). Usage: node --experimental-strip-types scripts/qa/romax_quote_export_sample.ts <out.xlsx>
import {writeFileSync} from 'node:fs';
import {buildModel,toXlsx,DEFAULT_EXTRAS,DEFAULT_NOTES} from '../../src/components/provider/romaxQuoteExport.ts';
const line=(id:string,description:string,unit:string,price:string,qty:string)=>({analysis_item_id:id,description,quantity:qty,unit_code:unit,unit_price:price,line_total:(Math.round(Number(qty)*Number(price)*100)/100).toFixed(2)});
const model=buildModel({
 quote:{version_number:1,quote_status:'draft',is_simulation:true,subtotal:'2627.88',igv:'473.02',total:'3100.90',
  lines:[line('a','Cable sintético de prueba','M','110.17','10'),line('b','Tubo sintético de prueba','M','610.17','2'),line('c','Instalación sintética (mano de obra)','und','220.34','1'),line('d','Servicio sintético de prueba','und','85.50','1')]},
 identity:{client:'CLIENTE DE PRUEBA S.A.C.',site:'Sede de prueba',service:'Servicio sintético de demostración',reference:'DEMO-0001'},
 itemTypes:{a:'material',b:'material',c:'labor',d:'service'},sections:{},
 extras:DEFAULT_EXTRAS.map(e=>({...e})),notes:{security:DEFAULT_NOTES.security,clarifications:DEFAULT_NOTES.clarifications,validity:DEFAULT_NOTES.validity,payment:DEFAULT_NOTES.payment,delivery:DEFAULT_NOTES.delivery}});
writeFileSync(process.argv[2],await toXlsx(model));
console.log(JSON.stringify({subtotal:model.subtotal,igv:model.igv,total:model.total,pending:model.pending}));
