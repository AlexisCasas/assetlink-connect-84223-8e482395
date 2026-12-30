// Screen entry for the assistant. The person writes or pastes the text to analyse (nothing is read from the mailbox or
// from files automatically), sees exactly what would be sent after masking, confirms, and only then is a request made.
// The answer goes to AiAssistPanel, where every suggestion still needs a human decision. Off unless the flag is on.
import {useMemo,useState} from 'react';
import {supabase} from '@/integrations/supabase/client';
import {Button} from '@/components/ui/button';
import {Card,CardContent,CardDescription,CardHeader,CardTitle} from '@/components/ui/card';
import {Textarea} from '@/components/ui/textarea';
import AiAssistPanel from './AiAssistPanel';
import AiAssistHistoryPicker from './AiAssistHistoryPicker';
import {historySources,makeHistoryLoaders,type HistoryLoaders,type HistoryPick} from './romaxAiAssistHistory';
import {buildAssistInput,estimateTokens} from './romaxAiAssist';
import {runAssist,type Invoke,type RunResult} from './romaxAiAssistRun';
import type {Draft} from './romaxDocumentAnalysis';

/** `invoke` is only replaced by the on-screen demo (simulated provider); the app always uses the server function. */
const serverInvoke:Invoke=async body=>{const {data,error}=await supabase.functions.invoke('romax-ai-assist',{body});return {data,error};};

export type HistoryAccess={org:string;clientId:string|null;siteId:string|null;loaders?:HistoryLoaders};

export default function AiAssistLauncher({opportunityId,subject,draft,disabled,onApply,invoke=serverInvoke,history,defaults}:{opportunityId:string;subject:string;draft:Draft;disabled:boolean;onApply:(draft:Draft)=>void;invoke?:Invoke;history?:HistoryAccess;defaults?:{email?:string;doc?:string}}){
 const [email,setEmail]=useState(defaults?.email??''),[doc,setDoc]=useState(defaults?.doc??''),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false);
 const [run,setRun]=useState<RunResult|null>(null),[picks,setPicks]=useState<HistoryPick[]>([]);
 const loaders=useMemo(()=>history?(history.loaders??makeHistoryLoaders(supabase,history.org)):null,[history]);
 const input=useMemo(()=>buildAssistInput([
  {id:'correo',kind:'email',label:'Correo de la solicitud',text:[subject,email].filter(Boolean).join('\n')},
  {id:'documento',kind:'document',label:'Documento autorizado (texto pegado)',text:doc},
  ...historySources(picks),
 ]),[subject,email,doc,picks]);
 const send=async()=>{
  setBusy(true);setRun(null);
  setRun(await runAssist(opportunityId,input,invoke));
  setBusy(false);setConfirmed(false);
 };
 return <>
  <Card>
   <CardHeader>
    <CardTitle>Asistente de IA (sugerencias)</CardTitle>
    <CardDescription>Escriba o pegue el texto del correo y, si ROMAX lo autorizó, el del documento. Verá exactamente qué se enviaría, ya enmascarado. Nada se guarda ni se valoriza sin su decisión.</CardDescription>
   </CardHeader>
   <CardContent className="space-y-3">
    <label className="block text-sm">Texto del correo<Textarea value={email} maxLength={6000} onChange={e=>{setEmail(e.target.value);setConfirmed(false);}} disabled={disabled||busy}/></label>
    <label className="block text-sm">Texto del documento autorizado (opcional)<Textarea value={doc} maxLength={6000} onChange={e=>{setDoc(e.target.value);setConfirmed(false);}} disabled={disabled||busy}/></label>
    {history&&loaders&&<AiAssistHistoryPicker clientId={history.clientId} siteId={history.siteId} texts={[subject,email,doc,...draft.items.map(i=>i.description)]} loaders={loaders} disabled={disabled||busy} picks={picks} onChange={p=>{setPicks(p);setConfirmed(false);setRun(null);}}/>}
    <div className="rounded-md border p-3 text-xs">
     <p className="font-medium">Lo que se enviaría ({input.sources.reduce((n,s)=>n+s.text.length,0)} caracteres, ≈{estimateTokens(input)} tokens)</p>
     {input.sources.length===0&&<p>Nada todavía.</p>}
     {input.sources.map(s=><details key={s.id}><summary>{s.label}</summary><pre className="whitespace-pre-wrap">{s.text}</pre></details>)}
     {input.truncated.length>0&&<p className="text-amber-700">Se recortó el texto de: {input.truncated.join(', ')}.</p>}
    </div>
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={disabled||busy}/>
     Confirmo que ROMAX autorizó enviar este texto a un proveedor de IA y que no contiene datos que no deban salir.</label>
    <Button disabled={disabled||busy||!confirmed||input.sources.length===0} onClick={send}>{busy?'Consultando…':'Pedir sugerencias'}</Button>
    {run&&run.ok===false&&<p role="alert" className="text-sm text-destructive">{run.message}</p>}
   </CardContent>
  </Card>
  {run&&run.ok===true&&<AiAssistPanel result={run.result} draft={draft} disabled={disabled} onApply={onApply}/>}
 </>;
}
