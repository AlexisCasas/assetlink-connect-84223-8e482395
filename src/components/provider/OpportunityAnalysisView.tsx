import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Plus, RefreshCw, Save, Trash2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { navigateToEntity } from '@/lib/entityNavigation';
import { useToast } from '@/hooks/use-toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { OpportunityAnalysisHistory } from '@/components/provider/OpportunityAnalysisHistory';
import { RomaxOpportunityQuotation } from './RomaxOpportunityQuotation';
import DocumentAnalysisImport from './DocumentAnalysisImport';
import QuoteAssistPanel from './QuoteAssistPanel';
import VisitResultsImport from './VisitResultsImport';
import HistoricalReferencePanel from './HistoricalReferencePanel';
import QuoteReferenceDecision from './QuoteReferenceDecision';
import type {Origin} from './romaxHistoricalReference';
import { analysisGaps } from './romaxVisitResults';
import DocumentDataImport from './DocumentDataImport';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {parseUtpPilotWorkbook,stripXlsxCommentsForPilot,type UtpPilotExtraction} from './romaxUtpPilotXlsx';
import { itemPayload, ownOrigin as knownOrigin, saveFunction, sendsOrigin } from './romaxAnalysisSave';
import { liveSources, type LineSource } from './romaxDocumentAnalysis';
import { DocumentSourceList } from './DocumentSourceList';

type Props = { opportunityId?: string };
type WorkspaceTab = 'technical' | 'economic' | 'history';

type Opportunity = {
  id: string;
  status: string;
  subject: string | null;
  sender_email: string | null;
  commercial_client_id: string | null;
  commercial_site_id: string | null;
};

type CostItem = { id: string; name: string; default_unit_code: string; category_code: string };

type AnalysisItem = {
  id?: string;
  item_type: string;
  description: string;
  quantity: string;
  unit_code: string;
  technical_specification: string;
  suggested_cost_item_id: string;
  source_reference?: Origin | null;
};

type Analysis = {
  id: string;
  version_number: number;
  status: string;
  source_type: string;
  requested_service: string | null;
  scope_of_work: string | null;
  missing_information: unknown;
  technical_considerations: unknown;
  risks: unknown;
  document_sources?: LineSource[];
};

// Existing typed-adapter gap for ROMAX tables not present in generated types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

// VISIT-02: off until its migration is applied.
const visitResultsEnabled = import.meta.env.VITE_ROMAX_VISIT_RESULTS_ENABLED === 'true';
// HIST-REF-01: off until its migration is applied. With it on, items keep where they came from.
const historyReferenceEnabled = import.meta.env.VITE_ROMAX_HISTORY_REFERENCE_ENABLED === 'true';
// DOC-ORIGIN-01: a document origin is only sent once its migration is applied (older v3 refuses unknown origins).
const documentOriginEnabled = import.meta.env.VITE_ROMAX_DOCUMENT_ORIGIN_ENABLED === 'true';
// DOC-ORIGIN-02: same for the origin of text lines (scope, risks and the rest), with its own migration.
const lineOriginEnabled = import.meta.env.VITE_ROMAX_DOCUMENT_LINE_ORIGIN_ENABLED === 'true';
// QUOTE-ASSIST-01: needs the review screen and both origin migrations, so an assisted line never loses where it came from.
const quoteAssistEnabled = import.meta.env.VITE_ROMAX_QUOTE_ASSIST_ENABLED === 'true'
  && import.meta.env.VITE_ROMAX_EXTRACTION_REVIEW_ENABLED === 'true' && documentOriginEnabled && lineOriginEnabled;
const originFlags = { historyReference: historyReferenceEnabled, documentOrigin: documentOriginEnabled, lineOrigin: lineOriginEnabled };
const ownOrigin = (value: unknown): Origin | null => knownOrigin<Origin>(value);
const emptyItem = (): AnalysisItem => ({
  item_type: 'material',
  description: '',
  quantity: '',
  unit_code: '',
  technical_specification: '',
  suggested_cost_item_id: '',
});

const toLines = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((row): row is string => typeof row === 'string') : [];

const OpportunityAnalysisView = ({ opportunityId }: Props) => {
  const { currentOrganization, currentMembership } = useAuth();
  const { toast } = useToast();
  const organizationId = currentOrganization?.id ?? '';
  const authorized = currentOrganization?.organizationType === 'provider_company'
    && currentMembership?.isActive
    && currentMembership.organizationId === organizationId
    && ['owner', 'admin', 'manager', 'quote_manager'].includes(currentMembership.role);

  const [opportunity, setOpportunity] = useState<Opportunity | null>(null);
  const [resources, setResources] = useState<CostItem[]>([]);
  const [latestAnalysis, setLatestAnalysis] = useState<Analysis | null>(null);
  const [requestedService, setRequestedService] = useState('');
  const [scope, setScope] = useState('');
  const [missingInformation, setMissingInformation] = useState('');
  const [technicalConsiderations, setTechnicalConsiderations] = useState('');
  const [risks, setRisks] = useState('');
  const [items, setItems] = useState<AnalysisItem[]>([emptyItem()]);
  const [lineSources, setLineSources] = useState<LineSource[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [historyReload, setHistoryReload] = useState(0);
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>('technical');
  const [pilotPreview,setPilotPreview] = useState<UtpPilotExtraction|null>(null);
  const [pilotBusy,setPilotBusy] = useState(false);
  const [pilotAcknowledged,setPilotAcknowledged] = useState(false);
  const [pilotError,setPilotError] = useState('');
  const UTP_PILOT_ID='8491ae33-d8c3-4e74-9615-49361640e1fb';
  const pilotAllowed=opportunityId===UTP_PILOT_ID&&currentMembership?.role==='owner';

  const loadData = useCallback(async () => {
    if (!organizationId || !authorized || !opportunityId) return;
    setLoading(true);
    try {
      const [opportunityResult, resourceResult, analysisResult] = await Promise.all([
        db.from('romax_opportunities').select('id,status,subject,sender_email,commercial_client_id,commercial_site_id').eq('id', opportunityId).eq('organization_id', organizationId).maybeSingle(),
        db.from('provider_cost_items').select('id,name,default_unit_code,category_code').eq('organization_id', organizationId).eq('is_active', true).order('name'),
        db.from('romax_opportunity_analyses').select('*').eq('opportunity_id', opportunityId).eq('organization_id', organizationId).order('version_number', { ascending: false }).limit(1).maybeSingle(),
      ]);
      for (const result of [opportunityResult, resourceResult, analysisResult]) {
        if (result.error) throw new Error(result.error.message);
      }
      setOpportunity(opportunityResult.data as Opportunity | null);
      setResources((resourceResult.data ?? []) as CostItem[]);
      const analysis = analysisResult.data as Analysis | null;
      setLatestAnalysis(analysis);
      if (analysis) {
        setRequestedService(analysis.requested_service ?? '');
        setScope(analysis.scope_of_work ?? '');
        setMissingInformation(toLines(analysis.missing_information).join('\n'));
        setTechnicalConsiderations(toLines(analysis.technical_considerations).join('\n'));
        setRisks(toLines(analysis.risks).join('\n'));
        setLineSources(analysis.document_sources ?? []);
        const itemResult = await db.from('romax_opportunity_analysis_items').select('id,item_type,description,quantity,unit_code,technical_specification,suggested_cost_item_id,source_reference').eq('analysis_id', analysis.id).eq('organization_id', organizationId).order('created_at');
        if (itemResult.error) throw new Error(itemResult.error.message);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        setItems((itemResult.data ?? []).map((row: any) => ({
          id: row.id,
          item_type: row.item_type,
          description: row.description,
          quantity: row.quantity == null ? '' : String(row.quantity),
          unit_code: row.unit_code ?? '',
          technical_specification: row.technical_specification ?? '',
          suggested_cost_item_id: row.suggested_cost_item_id ?? '',
          source_reference: ownOrigin(row.source_reference),
        })));
      } else {
        // Clear the previous opportunity's draft when navigating to an
        // opportunity without an analysis (the component can remain mounted).
        setRequestedService('');
        setScope('');
        setMissingInformation('');
        setTechnicalConsiderations('');
        setRisks('');
        setItems([emptyItem()]);
        setLineSources([]);
      }
    } catch (error) {
      toast({ title: 'No se pudo cargar el análisis', description: error instanceof Error ? error.message : 'Error inesperado.', variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [organizationId, authorized, opportunityId, toast]);

  useEffect(() => { void loadData(); }, [loadData]);

  const validItems = useMemo(() => items.filter((item) => item.description.trim()), [items]);
  // A line that was edited or removed stops claiming the document it came from.
  const writtenSources = useMemo(
    () => liveSources({ requestedService, scope, missingInformation, technicalConsiderations, risks, items: [], lineSources }),
    [requestedService, scope, missingInformation, technicalConsiderations, risks, lineSources],
  );

  const readPilotXlsx=async(file:File|undefined)=>{
    setPilotPreview(null);setPilotAcknowledged(false);setPilotError('');
    if(!file)return;
    if(!file.name.toLowerCase().endsWith('.xlsx')||file.size>5*1024*1024||file.size<100){setPilotError('Selecciona un XLSX válido de hasta 5 MiB.');return;}
    setPilotBusy(true);
    try{
      const {default:ExcelJS}=await import('exceljs');
      const workbook=new ExcelJS.Workbook();
      const bytes=new Uint8Array(await file.arrayBuffer());
      const sanitized=await stripXlsxCommentsForPilot(bytes);
      await workbook.xlsx.load(sanitized as Parameters<typeof workbook.xlsx.load>[0]);
      setPilotPreview(parseUtpPilotWorkbook(workbook));
    }catch(error){setPilotError(error instanceof Error?error.message:'No se pudo interpretar el Excel.');}
    finally{setPilotBusy(false);}
  };
  const applyPilotDraft=()=>{
    if(!pilotPreview||!pilotAcknowledged||!pilotAllowed)return;
    setRequestedService(pilotPreview.requestedService);
    setScope(pilotPreview.scope);
    setMissingInformation(pilotPreview.missing.join('\n'));
    setTechnicalConsiderations(pilotPreview.considerations.join('\n'));
    setItems(pilotPreview.rooms.map(room=>({item_type:'service',description:'Reemplazo de malla de hilo - '+room,quantity:'1',unit_code:'und',technical_specification:'Ubicación: '+room+'. Dimensiones, material y anclajes por verificar. Hipótesis 1 malla por ubicación; '+pilotPreview.source, suggested_cost_item_id:''})));
    setPilotPreview(null);setPilotAcknowledged(false);
    toast({title:'Partidas cargadas en el borrador',description:'Revisa las 7 cantidades antes de pulsar Guardar análisis; no se ha guardado nada aún.'});
  };

  const updateItem = (index: number, patch: Partial<AnalysisItem>) => {
    setItems((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item));
  };

  const saveAnalysis = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!authorized || !organizationId || !opportunityId || saving) return;
    if (!requestedService.trim() && !scope.trim() && validItems.length === 0) {
      toast({ title: 'Falta información', description: 'Registra al menos el servicio solicitado, el alcance o una partida.', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      // A single SECURITY INVOKER RPC saves the analysis and its items, then
      // supersedes the previous version in the same transaction. No partial
      // versions are possible when an item fails validation.
      const carried = { items: validItems, lineSources: writtenSources };
      const withOrigin = sendsOrigin(originFlags, carried);
      const fn = saveFunction(originFlags, carried);
      const { data, error } = await db.rpc(fn, {
        p_opportunity_id: opportunityId,
        p_requested_service: requestedService.trim() || null,
        p_scope_of_work: scope.trim() || null,
        p_missing_information: missingInformation.split('\n').map((value) => value.trim()).filter(Boolean),
        p_technical_considerations: technicalConsiderations.split('\n').map((value) => value.trim()).filter(Boolean),
        p_risks: risks.split('\n').map((value) => value.trim()).filter(Boolean),
        p_items: validItems.map((item) => itemPayload(item, withOrigin)),
        ...(fn.endsWith('_v4') ? { p_document_sources: writtenSources } : {}),
      });
      if (error) throw new Error(error.message);
      const savedVersion = Array.isArray(data) ? data[0]?.version_number : null;
      if (!Number.isInteger(savedVersion) || savedVersion < 1) {
        throw new Error('El servidor no confirmó la versión del análisis.');
      }
      const createdNew = data[0]?.created_new === true;
      toast(createdNew
        ? { title: 'Análisis guardado', description: `Versión ${savedVersion} creada como borrador.` }
        : { title: 'Sin cambios', description: `La versión ${savedVersion} sigue vigente. No se creó otra versión.` });
      setHistoryReload((value) => value + 1);
      await loadData();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error inesperado.';
      toast({ title: 'No se pudo guardar el análisis', description: message.includes('Document origin not reviewed')
        ? 'Algo del borrador viene de una propuesta que ya no está aceptada. Pulse «Agregar al borrador» para ver cuál, y quítelo o vuelva a revisarlo.'
        : message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  if (!authorized) {
    return <div className="p-6"><Card><CardContent className="p-8 text-center"><p className="font-medium">Acceso restringido.</p></CardContent></Card></div>;
  }

  if (!opportunityId) {
    return <div className="p-6"><Card><CardContent className="p-8 text-center"><p className="font-medium">Selecciona una oportunidad para iniciar el análisis.</p></CardContent></Card></div>;
  }

  if (!loading && !opportunity) {
    return <div className="p-6"><Card><CardContent className="p-8 text-center"><p className="font-medium">No se encontró la oportunidad.</p></CardContent></Card></div>;
  }

  return (
    <div className="space-y-6 p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Button variant="ghost" className="mb-2 px-0" onClick={() => navigateToEntity({ view: 'opportunities', opportunityId })}>
            <ArrowLeft className="mr-2 h-4 w-4" />Volver a oportunidades
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">Expediente de cotización</h1>
            {latestAnalysis && <Badge variant="default">Versión {latestAnalysis.version_number} · {latestAnalysis.status === 'draft' ? 'Borrador vigente' : latestAnalysis.status === 'ready_for_review' ? 'En revisión' : 'Histórica'}</Badge>}
            {opportunity?.status && <Badge variant="outline">Oportunidad: {opportunity.status === 'in_analysis' ? 'En análisis' : opportunity.status === 'new' ? 'Nueva' : opportunity.status}</Badge>}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{opportunity?.subject || 'Solicitud sin asunto'} · {opportunity?.sender_email || 'Remitente no informado'}</p>
        </div>
        <Button variant="outline" onClick={() => void loadData()} disabled={loading}><RefreshCw className="mr-2 h-4 w-4" />Actualizar</Button>
      </header>

      <nav aria-label="Etapas del expediente" className="rounded-lg border bg-card p-2">
        <div role="tablist" aria-label="Etapas de la cotización" className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {([
            ['technical','1. Análisis técnico'],
            ['economic','2. Cotización económica'],
            ['history','3. PDF e historial'],
          ] as const).map(([id,label])=>(
            <Button key={id} type="button" role="tab" id={`romax-tab-${id}`}
              aria-controls={`romax-panel-${id}`} aria-selected={workspaceTab===id}
              variant={workspaceTab===id?'default':'ghost'} onClick={()=>setWorkspaceTab(id)}
              className="justify-center whitespace-normal text-center">
              {label}
            </Button>
          ))}
        </div>
        <p className="px-2 pt-2 text-xs text-muted-foreground">
          {workspaceTab==='technical'?'Define el alcance y las cantidades sin asignar precios.'
            :workspaceTab==='economic'?'Valoriza las partidas del último análisis guardado; los cambios generan versiones económicas.'
            :'Consulta versiones técnicas y económicas, genera el PDF y gestiona su revisión comercial.'}
        </p>
      </nav>
      <section id="romax-panel-technical" role="tabpanel" aria-labelledby="romax-tab-technical" hidden={workspaceTab!=='technical'} className="space-y-5">
      {pilotAllowed&&<Card><CardHeader><CardTitle className="text-base">Piloto UTP · extraer Excel local</CardTitle><CardDescription>La imagen de cuarentena no se descarga aquí. Selecciona el requerimiento original o la matriz preliminar UTP Lima Norte desde tu equipo. Lectura local sin antivirus previa, solo en este expediente. No se envía el archivo a un servidor ni se guarda automáticamente el análisis.</CardDescription></CardHeader><CardContent className="space-y-3"><Input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={pilotBusy||saving} onChange={event=>{void readPilotXlsx(event.target.files?.[0]);event.target.value='';}} />{pilotBusy&&<p role="status">Leyendo Excel…</p>}{pilotError&&<p role="alert" className="text-sm text-destructive">{pilotError}</p>}{pilotPreview&&<div className="space-y-2 rounded border p-3"><p className="font-medium">Propuesta de extracción · {pilotPreview.quantity} mallas · {pilotPreview.rooms.length} ubicaciones</p><ul className="list-disc pl-5 text-sm">{pilotPreview.rooms.map(room=><li key={room}>{room} — 1 malla provisional</li>)}</ul><p className="text-xs text-amber-800 dark:text-amber-300">La distribución de 1 malla por ubicación es una hipótesis. No hay dimensiones, especificaciones exactas ni precios. Se reemplazarán las partidas del borrador actual, sin guardar hasta tu confirmación posterior.</p><label className="flex gap-2 text-sm"><input type="checkbox" checked={pilotAcknowledged} onChange={e=>setPilotAcknowledged(e.target.checked)} />He contrastado las 7 ubicaciones y revisaré las cantidades antes de guardar.</label><Button type="button" disabled={!pilotAcknowledged||saving} onClick={applyPilotDraft}>Cargar 7 partidas en borrador</Button></div>}</CardContent></Card>}
      {visitResultsEnabled&&opportunityId&&<VisitResultsImport key={'visit:'+opportunityId} org={organizationId} op={opportunityId} disabled={loading||saving} draft={{requestedService,scope,missingInformation,technicalConsiderations,risks,items}} onApply={(draft)=>{setRequestedService(draft.requestedService);setScope(draft.scope);setMissingInformation(draft.missingInformation);setTechnicalConsiderations(draft.technicalConsiderations);setRisks(draft.risks);setItems(draft.items as AnalysisItem[]);}} />}
      {import.meta.env.VITE_ROMAX_EXTRACTION_REVIEW_ENABLED==='true'&&opportunityId&&<DocumentAnalysisImport key={opportunityId} org={organizationId} op={opportunityId} disabled={loading||saving} itemOrigin={documentOriginEnabled} draft={{requestedService,scope,missingInformation,technicalConsiderations,risks,items,...(lineOriginEnabled?{lineSources}:{})}} onApply={(draft)=>{setRequestedService(draft.requestedService);setScope(draft.scope);setMissingInformation(draft.missingInformation);setTechnicalConsiderations(draft.technicalConsiderations);setRisks(draft.risks);setItems(draft.items as AnalysisItem[]);if(draft.lineSources)setLineSources(draft.lineSources);}} />}
      {quoteAssistEnabled&&opportunityId&&<QuoteAssistPanel key={'assist:'+opportunityId} opportunityId={opportunityId} disabled={loading||saving} draft={{requestedService,scope,missingInformation,technicalConsiderations,risks,items,lineSources}} onApply={(draft)=>{setScope(draft.scope);setMissingInformation(draft.missingInformation);setTechnicalConsiderations(draft.technicalConsiderations);setRisks(draft.risks);setItems(draft.items as AnalysisItem[]);setLineSources(draft.lineSources??[]);}} />}
      {historyReferenceEnabled&&opportunityId&&<HistoricalReferencePanel key={'ref:'+opportunityId} org={organizationId} clientId={opportunity?.commercial_client_id??null} siteId={opportunity?.commercial_site_id??null} disabled={loading||saving} draft={{requestedService,scope,missingInformation,technicalConsiderations,risks,items}} onApply={(draft)=>{setItems(draft.items as AnalysisItem[]);}} />}
      {import.meta.env.VITE_ROMAX_EXTRACTION_REVIEW_ENABLED==='true'&&opportunityId&&<DocumentDataImport key={'data:'+opportunityId} org={organizationId} op={opportunityId} disabled={loading||saving} draft={{requestedService,scope,missingInformation,technicalConsiderations,risks,items}} onApply={(draft)=>{setRequestedService(draft.requestedService);setScope(draft.scope);setMissingInformation(draft.missingInformation);setTechnicalConsiderations(draft.technicalConsiderations);setRisks(draft.risks);setItems(draft.items as AnalysisItem[]);}} />}
      <form className="space-y-5" onSubmit={saveAnalysis}>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">1. Entender la solicitud</CardTitle>
            <CardDescription>Esta capa describe qué se está solicitando. Todavía no calcula costos ni precios. Guardar sin cambios no crea otra versión.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <div className="space-y-1.5"><Label htmlFor="analysis-service">Servicio solicitado</Label><Input id="analysis-service" value={requestedService} onChange={(event) => setRequestedService(event.target.value)} placeholder="Ej. instalación de ventiladores industriales" /></div>
            <div className="space-y-1.5"><Label htmlFor="analysis-scope">Alcance / trabajos incluidos</Label><Textarea id="analysis-scope" value={scope} onChange={(event) => setScope(event.target.value)} rows={5} placeholder="Describe los trabajos que deben ejecutarse." /></div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">2. Partidas identificadas</CardTitle><CardDescription>Materiales, equipos, mano de obra, movilización y otros elementos. Los precios quedan fuera de R4-A.</CardDescription></CardHeader>
          <CardContent className="space-y-3">
            {items.map((item, index) => (
              <div key={item.id ?? `new-${index}`} className="grid gap-3 rounded-md border p-3 md:grid-cols-[140px_1fr_100px_100px]">
                <select className="h-10 rounded-md border bg-background px-3 text-sm" value={item.item_type} onChange={(event) => updateItem(index, { item_type: event.target.value })}>
                  <option value="service">Servicio</option><option value="material">Material</option><option value="equipment">Equipo</option><option value="labor">Mano de obra</option><option value="mobilization">Movilización</option><option value="other">Otro</option>
                </select>
                <Input value={item.description} onChange={(event) => updateItem(index, { description: event.target.value })} placeholder="Descripción" />
                <Input type="number" min="0" step="any" value={item.quantity} onChange={(event) => updateItem(index, { quantity: event.target.value })} placeholder="Cantidad" />
                <Input value={item.unit_code} onChange={(event) => updateItem(index, { unit_code: event.target.value })} placeholder="Unidad" />
                {item.source_reference&&(item.source_reference.type==='document_proposal'
                  ?<p className="md:col-span-4 text-xs text-muted-foreground">Origen en el documento: {item.source_reference.filename}, {item.source_reference.decision==='corrected'?'propuesta corregida por una persona':'propuesta aceptada por una persona'}. Lo que no figura en el documento queda por completar.</p>
                  :<p className="md:col-span-4 text-xs text-muted-foreground">Referencia: {item.source_reference.reference??item.source_reference.title} ({item.source_reference.type==='historical_quote_line'?'trabajo anterior':'cotización terminada'}). Antecedente, no confirmado para este trabajo: complete descripción, unidad y cantidad.</p>)}
                <Textarea className="md:col-span-4" rows={2} value={item.technical_specification} onChange={(event) => updateItem(index, { technical_specification: event.target.value })} placeholder="Especificación / detalle técnico" />
                <select className="h-10 rounded-md border bg-background px-3 text-sm md:col-span-3" value={item.suggested_cost_item_id} onChange={(event) => updateItem(index, { suggested_cost_item_id: event.target.value })}>
                  <option value="">Sin recurso del catálogo todavía</option>
                  {resources.map((resource) => <option key={resource.id} value={resource.id}>{resource.name} · {resource.default_unit_code}</option>)}
                </select>
                <Button type="button" variant="ghost" onClick={() => setItems((current) => current.filter((_, itemIndex) => itemIndex !== index))} disabled={items.length === 1}><Trash2 className="mr-2 h-4 w-4" />Quitar</Button>
              </div>
            ))}
            <Button type="button" variant="outline" onClick={() => setItems((current) => [...current, emptyItem()])}><Plus className="mr-2 h-4 w-4" />Agregar partida</Button>
          </CardContent>
        </Card>

        <div className="grid gap-5 md:grid-cols-3">
          {visitResultsEnabled&&(()=>{const gaps=analysisGaps({requestedService,scope,missingInformation,technicalConsiderations,risks,items});return <Card><CardHeader><CardTitle className="text-base">Datos que faltan</CardTitle><CardDescription>Solo señala lo que el borrador no dice. No completa ni estima ningún dato.</CardDescription></CardHeader><CardContent>{gaps.length?<ul aria-label="Datos que faltan" className="list-disc space-y-1 pl-5 text-sm">{gaps.map((g,i)=><li key={g.code+i}>{g.text}</li>)}</ul>:<p className="text-sm">El borrador no tiene datos faltantes evidentes.</p>}</CardContent></Card>;})()}
          <Card><CardHeader><CardTitle className="text-base">Información faltante</CardTitle><CardDescription>Una línea por dato que debemos solicitar.</CardDescription></CardHeader><CardContent><Textarea value={missingInformation} onChange={(event) => setMissingInformation(event.target.value)} rows={7} placeholder="Ej. medidas del área\nEj. altura de instalación" /></CardContent></Card>
          <Card><CardHeader><CardTitle className="text-base">Consideraciones técnicas</CardTitle><CardDescription>Una línea por consideración.</CardDescription></CardHeader><CardContent><Textarea value={technicalConsiderations} onChange={(event) => setTechnicalConsiderations(event.target.value)} rows={7} placeholder="Ej. trabajo en altura\nEj. acceso restringido" /></CardContent></Card>
          <Card><CardHeader><CardTitle className="text-base">Riesgos</CardTitle><CardDescription>Una línea por riesgo detectado.</CardDescription></CardHeader><CardContent><Textarea value={risks} onChange={(event) => setRisks(event.target.value)} rows={7} placeholder="Ej. falta de medidas\nEj. interferencia con operación" /></CardContent></Card>
        </div>

        <DocumentSourceList sources={writtenSources} />

        <div className="flex justify-end gap-2">
          <Badge variant="outline">R4-A · análisis manual</Badge>
          <Button type="submit" disabled={saving || loading}><Save className="mr-2 h-4 w-4" />{saving ? 'Guardando…' : 'Guardar análisis'}</Button>
        </div>
      </form>
      </section>
      <section id="romax-panel-history" role="tabpanel" aria-labelledby="romax-tab-history" hidden={workspaceTab!=='history'} className="space-y-5">
        <OpportunityAnalysisHistory organizationId={organizationId} opportunityId={opportunityId} refreshKey={historyReload} />
      </section>
      {historyReferenceEnabled&&opportunityId&&workspaceTab==='history'&&<QuoteReferenceDecision key={'qref:'+opportunityId} org={organizationId} opportunityId={opportunityId} />}
      {opportunityId && <RomaxOpportunityQuotation organizationId={organizationId} opportunityId={opportunityId} refreshKey={historyReload} activeTab={workspaceTab}/> }
    </div>
  );
};

export default OpportunityAnalysisView;
