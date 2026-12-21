// Read-only reconciliation between ROMAX's price workbook and the rates registered in One Facility.
// Pure function: it never writes, approves or changes a rate. It only classifies each workbook row.
//
// Registered rates store the market cost with IGV (PEN) rounded to 2 decimals. The workbook keeps up to 6
// decimals and may apply an exceptional FII chosen by the commercial lead. The sale price is derived:
//   with_igv = round(cost * (1 + FII), 2);  without_igv = round(with_igv / 1.18, 2)
// FII by cost tier: < 500 -> 30 %, 500..<1000 -> 20 %, >= 1000 -> 15 %.

export type MatrixRow={code:string;unit:string;cost:number;consulted:string;validityDays:number;priceWithIgv:number;priceWithoutIgv:number;approved:boolean};
export type RegisteredRate={code:string;unit:string;cost:number;status:'draft'|'pending_review'|'approved'|'rejected'|string;validFrom:string;validUntil:string|null;version:number};

export type Category=
 |'coincide'              // same cost (after rounding) and the standard formula gives the workbook price
 |'redondeo_de_costo'     // workbook cost has more than 2 decimals; prices differ by cents only
 |'fii_excepcional'       // workbook price is not the standard formula for its own cost
 |'versiones_en_conflicto'// several registered rates for the same code and date with different costs
 |'costo_distinto'        // same code and date, cost differs by more than rounding
 |'unidad_distinta'
 |'sin_tarifa_en_fecha'   // the code exists but no rate for the workbook date
 |'sin_recurso';          // the code is not registered at all

const r2=(x:number)=>Math.round((x+Number.EPSILON)*100)/100;
export const standardFii=(cost:number)=>cost>=1000?0.15:cost>=500?0.2:0.3;
export const standardPrice=(cost:number)=>{const withIgv=r2(cost*(1+standardFii(cost)));return{withIgv,withoutIgv:r2(withIgv/1.18)}};
const addDays=(iso:string,days:number)=>{const d=new Date(iso+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10)};

export type RowResult={code:string;category:Category;workbookCost:number;registeredCost:number|null;priceDelta:number|null;
 registeredStatus:string|null;renewal:'vigente'|'vencida'|'sin_fecha';needsApproval:boolean;reasons:string[]};

export function reconcile(matrix:MatrixRow[],registered:RegisteredRate[],today:string):RowResult[]{
 const byCode=new Map<string,RegisteredRate[]>();
 for(const r of registered){const l=byCode.get(r.code)??[];l.push(r);byCode.set(r.code,l)}
 return matrix.map(m=>{
  const all=byCode.get(m.code)??[];
  const std=standardPrice(m.cost);
  const exceptional=Math.abs(std.withIgv-m.priceWithIgv)>0.005||Math.abs(std.withoutIgv-m.priceWithoutIgv)>0.005;
  const expires=addDays(m.consulted,m.validityDays);
  const renewal:RowResult['renewal']=!m.consulted?'sin_fecha':expires>=today?'vigente':'vencida';
  const base={code:m.code,workbookCost:m.cost,renewal};
  if(!all.length)return{...base,category:'sin_recurso' as Category,registeredCost:null,priceDelta:null,registeredStatus:null,needsApproval:true,reasons:['El código no está registrado en el catálogo.']};
  const sameDate=all.filter(r=>r.validFrom===m.consulted);
  if(!sameDate.length)return{...base,category:'sin_tarifa_en_fecha' as Category,registeredCost:null,priceDelta:null,registeredStatus:null,needsApproval:true,reasons:['Existe el recurso pero no una tarifa con la fecha de consulta del libro.']};
  if(sameDate.some(r=>r.unit!==m.unit))return{...base,category:'unidad_distinta' as Category,registeredCost:sameDate[0].cost,priceDelta:null,registeredStatus:sameDate[0].status,needsApproval:true,reasons:['La unidad del libro y la registrada no coinciden; no se convierte sola.']};
  // The registered rate that counts is the latest version that is not a draft or rejected one.
  const live=[...sameDate].filter(r=>r.status!=='draft'&&r.status!=='rejected').sort((a,b)=>b.version-a.version)[0]??[...sameDate].sort((a,b)=>b.version-a.version)[0];
  const distinctCosts=new Set(sameDate.map(r=>r.cost.toFixed(2)));
  const registeredStd=standardPrice(live.cost);
  const delta=r2(registeredStd.withoutIgv-m.priceWithoutIgv);
  const needsApproval=live.status!=='approved';
  const out=(category:Category,reasons:string[])=>({...base,category,registeredCost:live.cost,priceDelta:delta,registeredStatus:live.status,needsApproval,reasons});
  if(Math.abs(live.cost-r2(m.cost))>0.005)return out('costo_distinto',['El costo registrado difiere del libro más allá del redondeo.']);
  if(distinctCosts.size>1)return out('versiones_en_conflicto',['Hay varias versiones con la misma fecha y costos distintos; la vigente coincide con el libro, las otras son borradores.']);
  if(exceptional)return out('fii_excepcional',['El precio del libro no sigue la fórmula estándar: lo fijó un FII excepcional que One Facility no guarda.']);
  if(Math.abs(delta)>0.005)return out('redondeo_de_costo',['El libro conserva más decimales de costo que la tarifa registrada; el precio difiere en centavos.']);
  return out('coincide',[]);
 });
}

export function summarize(results:RowResult[]){
 const count=(f:(r:RowResult)=>boolean)=>results.filter(f).length;
 const byCategory:Record<string,number>={};
 for(const r of results)byCategory[r.category]=(byCategory[r.category]??0)+1;
 return{
  total:results.length,byCategory,
  vigentes:count(r=>r.renewal==='vigente'),vencidas:count(r=>r.renewal==='vencida'),
  // A rate can be proposed for approval only when it matches the workbook and is not yet approved.
  listasParaAprobar:count(r=>r.needsApproval&&(r.category==='coincide'||r.category==='redondeo_de_costo')&&r.renewal==='vigente'),
  paraRenovar:count(r=>r.renewal==='vencida'),
 };
}
