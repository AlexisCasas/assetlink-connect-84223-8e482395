// Read-only proposals derived from the literal evidence of one extraction run.
// Nothing here is saved or applied, and no price amount is ever copied out.
import type {Evidence,Location} from './romaxExtraction.ts';

export type ProposalGroup='quote_deadline'|'visit_date'|'execution_time'|'scope'|'activity'|'material'|'tool'|'personnel'|'line';
export type PriceState='global'|'priced'|'needs_review';
export type DocumentProposal={key:string;group:ProposalGroup;text:string;date:string|null;time:string|null;quantity:string|null;unit:string|null;hours:string|null;days:string|null;priceState:PriceState|null;ordinal:number;location:Location;notes:string[]};
export type FichaDeadline={deadline_date:string|null;deadline_time:string|null;deadline_observations?:{date:string|null;time:string|null;kind:string;decision:string}[]};

export const groupLabels:Record<ProposalGroup,string>={quote_deadline:'Plazo para enviar la cotización',visit_date:'Fecha de visita',execution_time:'Tiempo de ejecución',scope:'Alcance',activity:'Actividades',material:'Materiales',tool:'Equipos y herramientas',personnel:'Personal',line:'Partidas del documento'};
export const priceLabels:Record<PriceState,string>={global:'Partida global',priced:'Con precio en el documento (no es tarifa vigente)',needs_review:'Precio por revisar'};

type Cell={column:number;text:string;format:number|null};
type Row={ordinal:number;location:Location;cells:Cell[];area:string};

const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
const squash=(s:string)=>fold(s).replace(/\s+/g,' ').trim();
const columnNumber=(ref:string)=>[...ref.replace(/[0-9]/g,'')].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0);

function rows(evidence:Evidence[]):Row[]{
 const result:Row[]=[];const tables=new Map<string,Row>();
 for(const e of [...evidence].sort((a,b)=>a.ordinal-b.ordinal)){
  const loc=e.location;
  if('sheet' in loc){
   let parsed:unknown;try{parsed=JSON.parse(e.excerpt);}catch{continue;}
   if(!Array.isArray(parsed))continue;
   const cells=parsed.filter((c):c is {cell:string;raw:string;number_format_id?:number}=>!!c&&typeof c.cell==='string'&&typeof c.raw==='string')
    .map(c=>({column:columnNumber(c.cell),text:c.raw.normalize('NFC'),format:c.number_format_id??null}));
   result.push({ordinal:e.ordinal,location:loc,cells,area:'s'+loc.sheet_index});
  }else if('table' in loc){
   const key=loc.table+':'+loc.row;let row=tables.get(key);
   if(!row){row={ordinal:e.ordinal,location:loc,cells:[],area:'t'+loc.table};tables.set(key,row);result.push(row);}
   const column=Number(loc.cell);const old=row.cells.find(c=>c.column===column);
   if(old)old.text+=' '+e.excerpt.normalize('NFC');else row.cells.push({column,text:e.excerpt.normalize('NFC'),format:null});
  }else result.push({ordinal:e.ordinal,location:loc,cells:[{column:1,text:e.excerpt.normalize('NFC'),format:null}],area:'text'});
 }
 return result;
}

const months=['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
function isoDate(y:number,m:number,d:number):string|null{
 const date=new Date(Date.UTC(y,m-1,d));
 return y>=2000&&y<=2099&&date.getUTCFullYear()===y&&date.getUTCMonth()===m-1&&date.getUTCDate()===d?date.toISOString().slice(0,10):null;
}
export function readDate(text:string,format:number|null=null):{date:string|null;notes:string[]}{
 const t=squash(text);const found=new Set<string>();let m:RegExpMatchArray|null;
 // Day/month/year, as used in Peru.
 for(m of t.matchAll(/(?<![\d/.-])(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?![\d/.-])/g)){const v=isoDate(+m[3],+m[2],+m[1]);if(v)found.add(v);}
 for(m of t.matchAll(/(?<![\d-])(\d{4})-(\d{2})-(\d{2})(?![\d-])/g)){const v=isoDate(+m[1],+m[2],+m[3]);if(v)found.add(v);}
 for(m of t.matchAll(/(?<!\d)(\d{1,2}) de ([a-z]+) (?:de|del) (\d{4})/g)){const v=isoDate(+m[3],months.indexOf(m[2].replace('setiembre','septiembre'))+1,+m[1]);if(v)found.add(v);}
 if(!found.size&&format!==null&&[14,15,16,17,22].includes(format)&&/^\d{5}(\.\d+)?$/.test(t)){
  const day=new Date(Date.UTC(1899,11,30)+Math.floor(+t)*86400000).toISOString().slice(0,10);
  return {date:day,notes:['Fecha leída de una celda numérica de Excel: confirmar.']};
 }
 if(found.size===1)return {date:[...found][0],notes:[]};
 return {date:null,notes:[found.size?'Hay varias fechas en el mismo dato.':'No se reconoció una fecha completa.']};
}
function readTime(text:string):string|null{
 const m=squash(text).match(/(?<!\d)([01]?\d|2[0-3])(?::([0-5]\d))? ?(a\.? ?m\.?|p\.? ?m\.?|horas|hrs|h\b)|(?<!\d)([01]?\d|2[0-3]):([0-5]\d)(?!\d)/);
 if(!m)return null;
 let hour=+(m[1]??m[4]);const minute=m[2]??m[5]??'00';const suffix=m[3]??'';
 if(suffix.startsWith('p')&&hour<12)hour+=12;if(suffix.startsWith('a')&&hour===12)hour=0;
 return String(hour).padStart(2,'0')+':'+minute;
}

const labels:[ProposalGroup|'visit_time',RegExp][]=[
 ['quote_deadline',/(?:(?:plazo|fecha(?: y hora)?(?: limite| maxima)?|limite) (?:para |de )?(?:el |la )?(?:envio|enviar|presentacion|presentar|entrega|entregar|remision|recepcion) (?:de )?(?:la |su |las )?(?:cotizacion(?:es)?|propuestas?|ofertas?)|(?:cotizar|enviar (?:la |su )?(?:cotizacion|propuesta)) (?:hasta|antes) (?:el|del)?)/],
 ['visit_date',/fecha(?: y hora)? de (?:la )?visita(?: tecnica)?/],
 ['visit_time',/hora de (?:la )?visita(?: tecnica)?/],
 ['execution_time',/(?:(?:(?:tiempo ?\/ ?)?plazo|tiempo) (?:de |para )?(?:la )?(?:ejecucion|entrega)(?: del servicio| de los trabajos)?|duracion (?:del servicio|del trabajo|de los trabajos))/],
];
const duration=/(?<![\d.,])(\d{1,4}) ?(?:\([a-z ]+\) )?(dias?|semanas?|mes(?:es)?|horas?)( utiles| habiles| calendarios?)?/;

type Columns={description:number;quantity?:number;unit?:number;days?:number;price?:number;count?:number;hours?:number};
type Section={group:'activity'|'material'|'tool'|'personnel'|'line';columns:Columns;area:string};
const headings:[Section['group'],RegExp][]=[
 ['personnel',/^categoria$/],
 ['activity',/actividades concretas|^actividades?:?$|^descripcion (?:de la actividad|de actividades|del trabajo)$/],
 ['tool',/^descripcion de (?:equipos|herramientas)|^(?:equipos|herramientas)(?: de apoyo| y herramientas)?$/],
 ['material',/^(?:descripcion del material|listado de material|materiales?$)/],
 ['line',/^(?:descripcion del requerimiento|descripcion del producto|descripcion de partida|descripcion)$/],
];
const columnNames:Record<Exclude<keyof Columns,'description'>,RegExp>={
 quantity:/^(?:cant\.?|cantidad|metrado|qty|cant\. y\/o metraje)$/,unit:/^(?:u\.?m\.?|und\.?|unid\.?|unidad)$/,days:/^(?:dias|dias de trabajo)$/,
 price:/^(?:c\.?u\.?|cu|p\.?u\.?|precio unitario|cost\/uni|costo unitario)$/,count:/^(?:# ?personal|n[°º]? ?(?:de )?personal|personal)$/,hours:/^(?:h-?h|horas(?:[ -]hombre)?)$/,
};
function heading(row:Row):Section|null{
 for(const [group,pattern] of headings){
  const main=row.cells.find(c=>pattern.test(squash(c.text)));if(!main)continue;
  const columns:Columns={description:main.column};
  for(const cell of row.cells)for(const [name,test] of Object.entries(columnNames) as [keyof typeof columnNames,RegExp][])if(cell!==main&&test.test(squash(cell.text)))columns[name]??=cell.column;
  if(group==='personnel'?columns.count===undefined&&columns.hours===undefined:columns.quantity===undefined&&columns.unit===undefined)continue;
  return {group,columns,area:row.area};
 }
 return null;
}
const sectionEnd=/^(?:comentarios?|responsables?|observaciones|condiciones|validez|forma de pago|garantia|tiempo|plazo|nota|sub ?total|total|igv)\b/;
const number=(s:string|undefined)=>s!==undefined&&/^\d{1,9}(\.\d{1,8})?$/.test(s.trim())?s.trim():null;

export function proposeFromEvidence(evidence:Evidence[]):DocumentProposal[]{
 const out:DocumentProposal[]=[];let section:Section|null=null;let visitTime:string|null=null;
 const add=(row:Row,group:ProposalGroup,text:string,more:Partial<DocumentProposal>={})=>{
  out.push({key:group+':'+row.ordinal+':'+out.length,group,text:text.slice(0,2000),date:null,time:null,quantity:null,unit:null,hours:null,days:null,priceState:null,ordinal:row.ordinal,location:row.location,notes:[],...more});
 };
 for(const row of rows(evidence)){
  const next=heading(row);if(next){section=next;continue;}
  let labelled=false;
  for(let i=0;i<row.cells.length;i++){
   const cell=row.cells[i],plain=squash(cell.text);
   const scope=cell.text.match(/^\s*(?:alcance(?: del servicio| de los trabajos)?|objeto(?: del servicio)?)\s*:\s*(\S.*)$/is);
   if(scope){add(row,'scope',scope[1].trim());labelled=true;continue;}
   for(const [group,pattern] of labels){
    const hit=plain.match(pattern);if(!hit)continue;
    labelled=true;
    // The value is what follows the label, in the same cell or the next filled one.
    let value=plain.slice(hit.index!+hit[0].length).replace(/^[\s:.\-–]+/,'');let format=cell.format;
    if(!value&&row.cells[i+1]){value=row.cells[i+1].text.trim();format=row.cells[i+1].format;}
    if(!value)break;
    if(group==='visit_time'){visitTime=readTime(value);break;}
    if(group==='execution_time'){
     const d=squash(value).match(duration);
     add(row,group,d?d[0].trim():value,d?{quantity:d[1],unit:(d[2]+(d[3]??'')).trim()}:{notes:['No se reconoció una duración.']});
    }else{const read=readDate(value,format);add(row,group,value,{date:read.date,time:readTime(value),notes:read.notes});}
    break;
   }
  }
  if(!section||labelled)continue;
  if(section.area!==row.area){section=null;continue;}
  const at=(column:number|undefined)=>row.cells.find(c=>c.column===column)?.text.trim();
  const columns:Columns=section.columns;
  const text=at(columns.description);
  if(row.cells.some(c=>sectionEnd.test(squash(c.text)))){section=null;continue;}
  if(!text)continue;
  const quantity=number(at(columns.quantity)),unit=at(columns.unit)?.slice(0,100)||null,days=number(at(columns.days));
  if(section.group==='personnel'){
   const count=number(at(columns.count)),hours=number(at(columns.hours));
   if(count||hours||days)add(row,'personnel',text,{quantity:count,unit:count?'persona(s)':null,hours,days});
   continue;
  }
  // Activities may legitimately lack a quantity; other rows without one are titles.
  if(section.group!=='activity'&&!quantity&&!unit)continue;
  let priceState:PriceState|null=null;
  if(columns.price!==undefined){
   priceState=unit&&/^(?:glb|global)\.?$/i.test(unit)?'global':Number(number(at(columns.price)))>0?'priced':'needs_review';
  }
  add(row,section.group,text,{quantity,unit,days,priceState,notes:quantity?[]:['Sin cantidad documentada.']});
 }
 if(visitTime)for(const p of out)if(p.group==='visit_date'&&!p.time)p.time=visitTime;
 return out;
}

const when=(date:string,time:string|null)=>date+(time?' '+time:'');
const differs=(a:{date:string;time:string|null},b:{date:string;time:string|null})=>a.date!==b.date||(!!a.time&&!!b.time&&a.time!==b.time);

/** Reports disagreements only. A person decides; nothing is changed. */
export function findContradictions(proposals:DocumentProposal[],ficha?:FichaDeadline|null):string[]{
 const messages=new Set<string>();
 for(const group of ['quote_deadline','visit_date'] as const){
  const dated=proposals.filter((p):p is DocumentProposal&{date:string}=>p.group===group&&!!p.date);
  const name=groupLabels[group].toLowerCase();
  for(const p of dated){
   const other=dated.find(q=>differs(p,q));
   if(other){messages.add('El documento indica fechas distintas para '+name+': '+[...new Set(dated.map(d=>when(d.date,d.time)))].join(' y ')+'.');break;}
  }
  for(const p of dated){
   if(group==='quote_deadline'&&ficha?.deadline_date&&differs(p,{date:ficha.deadline_date,time:ficha.deadline_time}))
    messages.add('El documento indica '+when(p.date,p.time)+' y la ficha aprobada '+when(ficha.deadline_date,ficha.deadline_time)+' ('+name+').');
   for(const o of ficha?.deadline_observations??[]){
    if(!o.date||o.decision==='rejected'||/visit/i.test(o.kind)!==(group==='visit_date'))continue;
    if(differs(p,{date:o.date,time:o.time}))messages.add('El documento indica '+when(p.date,p.time)+' y el correo '+when(o.date,o.time)+' ('+name+').');
   }
  }
 }
 return [...messages];
}
