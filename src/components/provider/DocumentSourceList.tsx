import {locationLabel} from './romaxExtraction';
import type {LineSource} from './romaxDocumentAnalysis';

const fieldLabels:Record<LineSource['field'],string>={requested_service:'Servicio solicitado',scope_of_work:'Alcance',missing_information:'Información faltante',technical_considerations:'Consideraciones',risks:'Riesgos'};

/** Where the text of the analysis came from. Shown on screen only: it is not printed for the client. */
export function DocumentSourceList({sources}:{sources:LineSource[]}){
 if(!sources.length)return null;
 return <div className="rounded-md border p-3 text-xs text-muted-foreground"><p className="font-medium">Texto con origen en documentos</p>
  <ul aria-label="Texto con origen en documentos" className="list-disc pl-5">{sources.map(s=><li key={s.field+s.run_id+s.candidate+s.line}>
   {fieldLabels[s.field]}: {s.line} — {s.filename}{s.location?' · '+locationLabel(s.location):''}, {s.decision==='corrected'?'corregida':'aceptada'} por una persona.</li>)}</ul></div>;
}
