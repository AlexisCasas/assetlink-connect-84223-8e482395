// Earlier quotations as context for the assistant. Pure functions, no data access, no model.
//  - Only the person's chosen lines leave the browser, and only their DESCRIPTION: never quantities, units, prices, totals,
//    costs, margins, source notes or client/site names. Amounts written inside a description are replaced by «[importe]».
//  - What would be sent is built here and shown as is; the preview and the request use the same text.
import type {AssistSource} from './romaxAiAssist.ts';
import {fold,finishedLines,type Classified,type Header,type Line,type Review} from './romaxHistoricalReference.ts';
import {loadFinishedLines,loadHeaders,loadHistoryLines} from './historicalReferenceData.ts';

export const historyLimits={maxQuotes:4,maxLinesPerQuote:25,maxDescription:200};
export const HISTORY_NOTE='Antecedente histórico (no vigente): sirve solo para revisar qué partidas suelen existir; no es un requerimiento, ni una cantidad, ni una tarifa.';

const money=/(?:s\/\.?|\$|usd|pen)\s?\d[\d.,]*|\d[\d.,]*\s?(?:soles|usd|dolares|dólares)\b/gi;
/** Descriptions can carry a price typed by whoever wrote the old quotation. It never leaves. */
export const redactMoney=(text:string)=>text.replace(money,'[importe]').replace(/\s+/g,' ').trim();

export type HistoryPick={header:Header;lines:Classified[];selected:ReadonlySet<string>};

/** One source per chosen quotation. Returns null when nothing usable is selected. */
export function historySource(pick:HistoryPick,index:number):AssistSource|null{
 const lines=pick.lines.filter(c=>pick.selected.has(c.line.id)).slice(0,historyLimits.maxLinesPerQuote)
  .map(c=>redactMoney(c.line.description).slice(0,historyLimits.maxDescription)).filter(Boolean);
 if(!lines.length)return null;
 const head='Antecedente '+(pick.header.reference??'sin correlativo')+' — '+redactMoney(pick.header.title)+(pick.header.date?' ('+pick.header.date+')':'')+'.';
 return {id:'antecedente-'+(index+1),kind:'history',label:'Antecedente: '+(pick.header.reference??pick.header.title.slice(0,40)),
  text:[HISTORY_NOTE,head,...lines.map(l=>'- '+l)].join('\n')};
}

export function historySources(picks:HistoryPick[]):AssistSource[]{
 const out:AssistSource[]=[];
 for(const p of picks.slice(0,historyLimits.maxQuotes)){const s=historySource(p,out.length);if(s)out.push(s);}
 return out;
}

/** Words the search can use from what the person already wrote (subject, e-mail text, document text). */
export const searchTexts=(parts:string[])=>parts.map(p=>p.slice(0,2000)).filter(Boolean);

/** A line already in the draft (as a reference added by hand or by the assistant) is not offered as a new suggestion twice. */
export const alreadyInDraft=(items:{description:string}[],description:string)=>items.some(i=>fold(i.description).replace(/\s+/g,' ').trim()===fold(description).replace(/\s+/g,' ').trim());

export type HistoryLoaders={
 headers:()=>Promise<{headers:Header[];notes:string[]}>;
 lines:(h:Header)=>Promise<{lines:Line[];reviews:Review[]}>;
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db=any;
/** Read-only loaders of the existing reference search, with the viewer's own session (row security applies). */
export const makeHistoryLoaders=(db:Db,org:string):HistoryLoaders=>({
 headers:()=>loadHeaders(db,org),
 lines:async h=>h.source==='historico_importado'?loadHistoryLines(db,org,h.id):{lines:finishedLines(await loadFinishedLines(db,org,h.id)),reviews:[]},
});
