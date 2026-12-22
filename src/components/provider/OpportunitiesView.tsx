import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BriefcaseBusiness, Plus, RefreshCw, Search, Mail, Eye, ChevronLeft, ChevronRight } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { navigateToEntity } from '@/lib/entityNavigation';
import { useToast } from '@/hooks/use-toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import GmailConnectionPanel from './GmailConnectionPanel';
import ShadowEvaluationPanel from './ShadowEvaluationPanel';
import AiAlertsPanel, { ExclusionHistory } from './AiAlertsPanel';
import HeldMailPanel from './HeldMailPanel';
import RequestDetail from './RequestDetail';
import IdentificationPanel from './IdentificationPanel';
import RequestDocuments from './RequestDocuments';
import RequestEnrichment from './RequestEnrichment';
import RequestConversation from './RequestConversation';
import AiConfirmation from './AiConfirmation';
import {deadlineStatus,specialties,type Review} from './romaxEnrichment';
import ResponsibilityPanel from './ResponsibilityPanel';
import {loadResponsibility,matchesResponsibility,expiredUnquoted,inUnquotedQueue,hasReason,type Responsibility,type ReasonFilter} from './romaxResponsibility';
import PriorityPanel from './PriorityPanel';
import VisitPanel from './VisitPanel';
import {loadVisit} from './visitData';
import {suggestVisit,matchesVisit,visitFilterLabels,VISIT_FILTERS,suggestionLabels,decisionLabels,type VisitFilter,type VisitDecision,type VisitSuggestion} from './romaxVisit';
import {loadPriority,type PriorityData} from './priorityData';
import {LEVELS,levelLabels,criticalityLabels,parsePriorityConfig,evaluate,sortByPriority,matchesPriority,type Evaluation,type PriorityFilter} from './romaxPriority';
import { collectPages, canViewRequests, createListMemory, dateLabel, dayLabel, emptyFilters, filterRows, isOpportunityId, linkedLabel, metrics, paginate, statusLabels, classificationLabels, matchLabels, confirmedBy, confirmationLabels, type Opportunity, type Client, type Site, type Contact, type Attachment, type Filters, type ListMemory } from './romaxRequestList';

const emptyForm={subject:'',sender_email:'',received_at:'',snippet:'',classification:'quote_request',commercial_client_id:'',commercial_site_id:'',commercial_contact_id:''};
type Dataset={visit:Map<string,VisitDecision>|null;responsibility:Responsibility|null;priority:PriorityData|null;documentsReady:boolean;reviews:Review[]|null;opportunities:Opportunity[];clients:Client[];sites:Site[];contacts:Contact[];attachments:Attachment[]};
type Props={focusOpportunityId?:string;memory?:ListMemory};
// ROMAX tables are not yet in the generated client types; preserve the existing adapter.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db=supabase as any;
const ROMAX='a76fb740-78cf-4ed5-97dd-1e1e24fcab68';
// Off until the shadow evaluation backend is deployed.
const shadowEnabled=import.meta.env.VITE_ROMAX_AI_EVALUATION_ENABLED==='true';
// Off until the alert resolution migration is applied.
const alertsEnabled=import.meta.env.VITE_ROMAX_AI_ALERTS_ENABLED==='true';
const reconciliationEnabled=import.meta.env.VITE_ROMAX_RECONCILIATION_ENABLED==='true';
// Off until the identification migration is applied.
const identificationEnabled=import.meta.env.VITE_ROMAX_IDENTIFICATION_ENABLED==='true';
// ROMAX-RESP-01A: off until its migration is applied.
const assignmentEnabled=import.meta.env.VITE_ROMAX_ASSIGNMENT_ENABLED==='true';
// PRI-01A.2: off by default. Levels are only calculated with a complete configuration approved by ROMAX.
const priorityEnabled=import.meta.env.VITE_ROMAX_PRIORITY_ENABLED==='true';
// VISIT-01: off by default. Suggestion and filter need no migration; recording a decision needs romax_visit_decisions.
const visitEnabled=import.meta.env.VITE_ROMAX_VISIT_ENABLED==='true';
const priorityConfig=priorityEnabled?parsePriorityConfig(import.meta.env.VITE_ROMAX_PRIORITY_CONFIG):null;
const priorityFilters:[PriorityFilter,string][]=[['all','Todas'],...LEVELS.map(l=>[l,levelLabels[l]] as [PriorityFilter,string]),['closed',levelLabels.closed],['manual','Ajustadas a mano'],['review','Ajuste por revisar'],['readjustment','Reajuste confirmado'],['possible','Posible reajuste']];
function VisitLine({s,d}:{s?:VisitSuggestion;d?:VisitDecision|null}){
  if(!s)return null;
  return <div className="mt-1 text-xs font-normal"><Badge variant={d?'default':s.value==='undefined'?'outline':'secondary'}>Visita: {d?decisionLabels[d.decision]+' (decidido por '+d.actor_name+')':suggestionLabels[s.value]+' (sugerida)'}</Badge>{!d&&s.missing.length>0&&<span className="ml-1 text-muted-foreground">{s.missing[0].code==='attachments_unread'?'adjunto sin leer':s.missing[0].code==='attachments_unregistered'?'adjunto sin registrar':s.missing[0].code==='conditional'?'solo si fuera necesaria':'poca información'}</span>}</div>;
}
function PriorityLine({e}:{e?:Evaluation}){
  if(!e)return null;
  return <div className="mt-1 space-y-0.5 text-xs font-normal"><div className="flex flex-wrap items-center gap-1"><Badge variant={e.level==='closed'?'outline':'secondary'}>{e.level==='overdue'&&<span aria-hidden="true" className="mr-1">⚠</span>}{levelLabels[e.level]}</Badge>{e.criticality&&<Badge variant="outline">Criticidad {criticalityLabels[e.criticality].toLowerCase()}</Badge>}{e.manual&&<Badge variant="outline">Ajustada a mano</Badge>}{e.readjustment&&<Badge variant="outline">Reajuste confirmado</Badge>}{e.review&&<Badge variant="destructive">Revisar ajuste</Badge>}</div><p className="break-words">{e.reason}</p>{(e.manual||e.readjustment)&&e.computed.level!=='closed'&&<p className="break-words text-muted-foreground">{e.computed.reason}</p>}{e.warnings.map(w=><p key={w.code} className="break-words text-muted-foreground">Aviso: {w.text}</p>)}</div>;
}
const selectClass='h-10 min-w-0 max-w-full rounded-md border bg-background px-2 text-sm';
const statusName=(v:string)=>statusLabels[v]??'Estado desconocido';
const matchName=(v:string)=>matchLabels[v]??'Vinculación desconocida';
const originName=(v:string)=>v==='gmail'?'Gmail':v==='manual'?'Manual':'No informado';
const fieldList='id,status,classification,classification_confidence,classification_reason,commercial_client_id,commercial_site_id,commercial_contact_id,match_status,suggested_match,subject,sender_email,received_at,snippet,source_system,source_thread_id,created_at,updated_at';

function FilterSelect({label,value,onChange,options}:{label:string;value:string;onChange:(v:string)=>void;options:[string,string][]}){
  return <label className="grid min-w-0 gap-1 text-xs text-muted-foreground">{label}<select className={selectClass} value={value} onChange={e=>onChange(e.target.value)}>{options.map(([v,t])=><option key={v} value={v}>{t}</option>)}</select></label>;
}
function ScopedView({focusOpportunityId,memory,organizationId,gmailAllowed,extractionAllowed,canManageMaster}:{focusOpportunityId?:string;memory:ListMemory;organizationId:string;gmailAllowed:boolean;extractionAllowed:boolean;canManageMaster:boolean}){
  const {toast}=useToast();
  const [data,setData]=useState<Dataset|null>(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [filters,setFilters]=useState<Filters>(()=>({...memory.filters}));
  const [page,setPage]=useState(memory.page);
  const [pageSize,setPageSize]=useState(memory.pageSize);
  const [tab,setTab]=useState('requests');
  const [section,setSection]=useState('confirmed');
  const [exclusionsOpen,setExclusionsOpen]=useState(false),[evaluationOpen,setEvaluationOpen]=useState(false);
  const [confirmation,setConfirmation]=useState('all');
  const [form,setForm]=useState(emptyForm);
  const [manualOpen,setManualOpen]=useState(false);
  const [saving,setSaving]=useState(false);
  const [notice,setNotice]=useState('');
  const [sort,setSort]=useState<'received'|'priority'>(memory.priority?.sort??'received'),[priorityFilter,setPriorityFilter]=useState<PriorityFilter>(memory.priority?.level??'all');
  const [responsibleFilter,setResponsibleFilter]=useState(memory.responsibility?.responsible??'all'),[reasonFilter,setReasonFilter]=useState<ReasonFilter>(memory.responsibility?.reason??'all');
  useEffect(()=>{memory.responsibility={responsible:responsibleFilter,reason:reasonFilter};},[memory,responsibleFilter,reasonFilter]);
  const [visitFilter,setVisitFilter]=useState<VisitFilter>('all');
  const [now,setNow]=useState(()=>new Date());
  useEffect(()=>{memory.priority={sort,level:priorityFilter};},[memory,sort,priorityFilter]);
  // A deadline can pass, or the Lima day change, while the screen stays open.
  useEffect(()=>{if(!priorityConfig)return;const timer=setInterval(()=>setNow(new Date()),60000);return ()=>clearInterval(timer);},[]);
  const [specialtyFilter,setSpecialtyFilter]=useState(memory.enrichmentFilters?.specialty??'all'),[deadlineFilter,setDeadlineFilter]=useState(memory.enrichmentFilters?.deadline??'all'),[referenceFilter,setReferenceFilter]=useState(memory.enrichmentFilters?.reference??'');
  useEffect(()=>{memory.enrichmentFilters={specialty:specialtyFilter,deadline:deadlineFilter,reference:referenceFilter};},[memory,specialtyFilter,deadlineFilter,referenceFilter]);
  const root=useRef<HTMLDivElement>(null);
  const opener=useRef<HTMLElement|null>(null);
  const abortRef=useRef<AbortController|null>(null);
  const mounted=useRef(true);
  const savingRef=useRef(false);
  const restored=useRef(false);
  const loadData=useCallback(async()=>{
    abortRef.current?.abort();
    const controller=new AbortController();abortRef.current=controller;
    const signal=controller.signal;
    setLoading(true);setError('');
    try{
      const read=<T extends {id:string}>(table:string,columns:string,ordered=false)=>collectPages<T>((from,to)=>{
        let query=db.from(table).select(columns,{count:'exact'}).eq('organization_id',organizationId);
        if(ordered)query=query.order('received_at',{ascending:false,nullsFirst:false}).order('created_at',{ascending:false});
        return query.order('id',{ascending:true}).range(from,to).abortSignal(signal);
      },signal);
      const [opportunities,clients,sites,contacts,legacyAttachments]=await Promise.all([
        read<Opportunity>('romax_opportunities',fieldList,true),
        read<Client>('commercial_clients','id,business_name,legal_name,commercial_code,is_active'),
        read<Site>('commercial_client_sites','id,commercial_client_id,site_name,site_code,city,is_active'),
        read<Contact>('commercial_client_contacts','id,commercial_client_id,commercial_site_id,full_name,email,is_active'),
        read<Attachment>('romax_opportunity_attachments','id,opportunity_id,filename,mime_type,size_bytes,processing_status,created_at'),
      ]);
      let attachments=legacyAttachments,documentsReady=false;
      try{attachments=await read<Attachment>('romax_attachment_metadata','id,opportunity_id,filename,mime_type,size_bytes,processing_status,created_at,source_system,source_direction,source_received_at,availability_status,scan_status,restriction_code,source_locator_kind');documentsReady=true;}catch{/* pre-migration Preview retains read-only legacy list */}
      let reviews:Review[]|null=null;
      try{reviews=await collectPages<Review & {id:string}>((from,to)=>db.from('romax_request_current').select('id:opportunity_id,organization_id,opportunity_id,revision,reviewed_at,snapshot',{count:'exact'}).eq('organization_id',organizationId).order('opportunity_id').range(from,to).abortSignal(signal),signal);}catch{/* pre-migration Preview: preserve base inbox, explicitly disable enrichment */}
      const priority=priorityEnabled?await loadPriority(db,organizationId,opportunities,signal):null;
      if(signal.aborted)return;
      setNow(new Date());
      const responsibility=assignmentEnabled?await loadResponsibility(db,organizationId,signal):null;
      if(signal.aborted)return;
      const visit=visitEnabled?await loadVisit(db,organizationId,signal):null;
      if(signal.aborted)return;
      setData({visit,responsibility,priority,opportunities,clients,sites,contacts,attachments,reviews,documentsReady});
      return true;
    }catch{
      if(!signal.aborted){setError('No se pudo cargar la lista completa. Actualiza para volver a intentarlo.');setData(null);}
      return false;
    }finally{if(!signal.aborted)setLoading(false);}
  },[organizationId]);
  useEffect(()=>{mounted.current=true;void loadData();return ()=>{mounted.current=false;abortRef.current?.abort();};},[loadData]);
  useEffect(()=>{if(data&&!loading&&!restored.current){restored.current=true;const main=root.current?.closest('main');if(main)main.scrollTop=memory.scroll;}},[data,loading,memory]);
  useEffect(()=>{memory.filters={...filters};memory.page=page;memory.pageSize=pageSize;},[filters,page,pageSize,memory]);
  const opportunities=useMemo(()=>data?.opportunities??[],[data]);
  const clients=useMemo(()=>data?.clients??[],[data]);
  const sites=useMemo(()=>data?.sites??[],[data]);
  const contacts=useMemo(()=>data?.contacts??[],[data]);
  const attachments=useMemo(()=>data?.attachments??[],[data]);
  const attachmentCounts=useMemo(()=>{const result=new Map<string,number>();for(const a of attachments)result.set(a.opportunity_id,(result.get(a.opportunity_id)??0)+1);return result;},[attachments]);
  const filteredSites=useMemo(()=>sites.filter(s=>s.is_active&&(!form.commercial_client_id||s.commercial_client_id===form.commercial_client_id)),[sites,form.commercial_client_id]);
  const filteredContacts=useMemo(()=>contacts.filter(c=>c.is_active&&(!form.commercial_client_id||c.commercial_client_id===form.commercial_client_id)&&(!form.commercial_site_id||!c.commercial_site_id||c.commercial_site_id===form.commercial_site_id)),[contacts,form.commercial_client_id,form.commercial_site_id]);
  const clientName=(id:string|null)=>linkedLabel(id,clients,x=>x.id,x=>x.business_name+(x.is_active?'':' (inactivo)'));
  const siteName=(id:string|null)=>linkedLabel(id,sites,x=>x.id,x=>x.site_name+(x.is_active?'':' (inactiva)'));
  const contactName=(id:string|null)=>linkedLabel(id,contacts,x=>x.id,x=>x.full_name+(x.is_active?'':' (inactivo)'));
  const reviews=useMemo(()=>new Map((data?.reviews??[]).map(r=>[r.opportunity_id,r])),[data]);
  const alerts=useMemo(()=>opportunities.map(o=>deadlineStatus(o,reviews.get(o.id)?.snapshot)),[opportunities,reviews]);
  const filtered=useMemo(()=>filterRows(opportunities,filters,clients,sites).filter(o=>confirmation==='all'||confirmedBy(o)===confirmation).filter(o=>{const s=reviews.get(o.id)?.snapshot;return data?.reviews===null||((specialtyFilter==='all'||(s?.specialty??'none')===specialtyFilter)&&(deadlineFilter==='all'||deadlineStatus(o,s)===deadlineFilter)&&(!referenceFilter||!!s?.reference?.toLowerCase().includes(referenceFilter.toLowerCase())));}).filter(o=>!data?.responsibility||matchesResponsibility(o,reviews.get(o.id)?.snapshot,data.responsibility,{responsible:responsibleFilter,reason:data.reviews===null?'all':reasonFilter},now)),[opportunities,filters,clients,sites,reviews,specialtyFilter,deadlineFilter,referenceFilter,data?.reviews,confirmation,data?.responsibility,responsibleFilter,reasonFilter,now]);
  const counts=useMemo(()=>metrics(opportunities),[opportunities]);
  const evaluations=useMemo(()=>{
    const result=new Map<string,Evaluation>();
    // Without the reviewed data, "no deadline" would be a false statement: calculate nothing.
    if(!priorityConfig||!data?.priority||data.reviews===null)return result;
    for(const o of opportunities){const r=reviews.get(o.id);result.set(o.id,evaluate({opportunity:o,snapshot:r?.snapshot,reviewedAt:r?.reviewed_at,adjustment:data.priority.adjustments?.get(o.id),signals:data.priority.signals?.get(o.id),signalsReady:data.priority.signals!==null,readjustment:data.priority.readjustments?.get(o.id),config:priorityConfig,now}));}
    return result;
  },[data,opportunities,reviews,now]);
  const prioritized=evaluations.size>0;
  // Filter, then order, then paginate: a page never changes what the order means.
  // Calculated on screen from stored text: no model call, nothing stored, old mail included.
  const suggestions=useMemo(()=>{
    const result=new Map<string,VisitSuggestion>();
    if(!visitEnabled)return result;
    for(const o of opportunities){const sn=reviews.get(o.id)?.snapshot;result.set(o.id,suggestVisit({subject:o.subject,snippet:o.snippet,review:sn,attachments:attachmentCounts.get(o.id)??0}));}
    return result;
  },[opportunities,reviews,attachmentCounts]);
  const visitRows=useMemo(()=>visitEnabled&&visitFilter!=='all'?filtered.filter(o=>{const s=suggestions.get(o.id);return !!s&&matchesVisit(s,data?.visit?.get(o.id),visitFilter);}):filtered,[filtered,suggestions,data,visitFilter]);
  const ordered=useMemo(()=>{
    if(!prioritized||!priorityConfig)return visitRows;
    const matching=visitRows.filter(o=>matchesPriority(evaluations.get(o.id),priorityFilter));
    return sort==='priority'?sortByPriority(matching,evaluations,priorityConfig):matching;
  },[visitRows,evaluations,prioritized,priorityFilter,sort]);
  const paging=paginate(ordered,page,pageSize);
  useEffect(()=>{if(data&&!loading&&page!==paging.page)setPage(paging.page);},[data,loading,page,paging.page]);
  const updateFilter=(key:keyof Filters,value:string)=>{setFilters(f=>({...f,[key]:value}));setPage(1);};
  const resetForm=()=>setForm(emptyForm);
  const rememberScroll=()=>{memory.scroll=root.current?.closest('main')?.scrollTop??0;};
  const openDetail=(id:string)=>{
    if(!isOpportunityId(id))return;
    rememberScroll();opener.current=document.activeElement instanceof HTMLElement?document.activeElement:null;
    setTab('requests');setSection('confirmed');navigateToEntity({view:'opportunities',opportunityId:id});
    if(!opportunities.some(o=>o.id===id))void loadData();
  };
  const closeDetail=()=>{navigateToEntity({view:'opportunities'});};
  const openAnalysis=(id:string)=>{rememberScroll();navigateToEntity({view:'opportunity-analysis',opportunityId:id});};
  const onImported=async()=>{const ok=await loadData();if(mounted.current)setNotice(ok?'Bandeja actualizada. Los filtros se conservan; si no ves la solicitud, revisa los filtros activos.':'La importación respondió; vuelve a cargar las solicitudes para consultar el resultado.');};
  const createOpportunity=async(event:React.FormEvent<HTMLFormElement>)=>{
    event.preventDefault();
    if(!mounted.current||savingRef.current||!data)return;
    savingRef.current=true;setSaving(true);
    try{
      const payload={organization_id:organizationId,status:'new',classification:form.classification,
        commercial_client_id:form.commercial_client_id||null,commercial_site_id:form.commercial_site_id||null,
        commercial_contact_id:form.commercial_contact_id||null,match_status:form.commercial_client_id?'confirmed':'unmatched',
        subject:form.subject.trim()||null,sender_email:form.sender_email.trim()||null,
        received_at:form.received_at?new Date(form.received_at+'-05:00').toISOString():null,snippet:form.snippet.trim()||null,source_system:'manual'};
      const {error:writeError}=await db.from('romax_opportunities').insert(payload);
      if(writeError)throw writeError;
      if(!mounted.current)return;
      resetForm();setManualOpen(false);setNotice('Solicitud registrada. Los filtros se conservan.');
      toast({title:'Oportunidad registrada',description:'La solicitud quedó disponible para revisión.'});await loadData();
    }catch{if(mounted.current)toast({title:'No se pudo registrar la oportunidad',description:'Revisa los datos y vuelve a intentarlo.',variant:'destructive'});}
    finally{savingRef.current=false;if(mounted.current)setSaving(false);}
  };
  const selected=isOpportunityId(focusOpportunityId)?opportunities.find(o=>o.id===focusOpportunityId):undefined;
  const ownerLine=(o:Opportunity)=>{
    const r=data?.responsibility;if(!r)return null;
    const a=r.assignments?.get(o.id),s=reviews.get(o.id)?.snapshot;
    return <div className="mt-1 text-xs font-normal text-muted-foreground">{r.assignments&&<p className="break-words">{a?.member_id?'Responsable: '+a.member_name:'Sin responsable'}</p>}{r.notQuoted&&data?.reviews!==null&&expiredUnquoted(o,s,now)&&(hasReason(r.notQuoted.get(o.id),s)||inUnquotedQueue(o,s,now))&&<p className="break-words">{hasReason(r.notQuoted.get(o.id),s)?'No cotizada: '+r.notQuoted.get(o.id)!.reason:'Vencida sin motivo registrado'}</p>}</div>;
  };
  const activeFilters=(assignmentEnabled&&(responsibleFilter!=='all'||reasonFilter!=='all'))||(prioritized&&priorityFilter!=='all')||(visitEnabled&&visitFilter!=='all')||confirmation!=='all'||specialtyFilter!=='all'||deadlineFilter!=='all'||!!referenceFilter||Object.entries(filters).some(([k,v])=>['search','from','to'].includes(k)?!!v:v!=='all');
  const hasReview=alertsEnabled||(gmailAllowed&&reconciliationEnabled);
  const badDates=!!filters.from&&!!filters.to&&filters.from>filters.to;
  const filtersList:[string,string][]=[['all','Todos'],...Object.entries(statusLabels)];
  const kpis:[keyof typeof counts,string][]=[['new','Nuevas'],['reviewing','En revisión'],['ready_for_analysis','Listas para análisis'],['in_analysis','En análisis'],['quoted','Cotizadas'],['unmatched','Sin vincular']];
  return <div ref={root} className="min-w-0 space-y-4 p-3 sm:p-6">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0"><h1 tabIndex={-1} className="flex items-center gap-2 text-xl font-semibold sm:text-2xl"><BriefcaseBusiness className="h-6 w-6 shrink-0"/>Solicitudes comerciales</h1><p className="mt-1 text-sm text-muted-foreground">Centralizador de oportunidades y cotizaciones.</p></div>
      <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={loading} onClick={()=>void loadData()}><RefreshCw className="mr-2 h-4 w-4"/>Actualizar</Button><Button disabled={!data||!!error} onClick={()=>{resetForm();setManualOpen(true);}}><Plus className="mr-2 h-4 w-4"/>Nueva solicitud</Button></div>
    </header>
    <Tabs value={tab} onValueChange={setTab}>
      <TabsList className="h-auto max-w-full flex-wrap justify-start"><TabsTrigger value="requests">Solicitudes</TabsTrigger>{gmailAllowed&&<TabsTrigger value="gmail"><Mail className="mr-2 h-4 w-4"/>Bandeja Gmail</TabsTrigger>}</TabsList>
      <TabsContent value="requests" forceMount className={tab==='requests'?'space-y-4':'hidden'}>
      <Tabs value={section} onValueChange={setSection}>
      {hasReview&&<TabsList className="h-auto max-w-full flex-wrap justify-start" aria-label="Estado de las solicitudes"><TabsTrigger value="confirmed">Confirmadas</TabsTrigger><TabsTrigger value="review">Por evaluar</TabsTrigger></TabsList>}
      <TabsContent value="confirmed" forceMount className={section==='confirmed'?'space-y-4':'hidden'}>
        {notice&&<p role="status" className="text-sm text-muted-foreground">{notice}</p>}
        {loading&&<p role="status" className="text-sm text-muted-foreground">{data?'Actualizando solicitudes…':'Cargando solicitudes…'}</p>}
        {error&&<div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border p-3 text-sm">{error}<Button variant="outline" size="sm" onClick={()=>void loadData()}>Reintentar</Button></div>}
        {data&&<>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
            {kpis.map(([k,title])=><button type="button" key={k} aria-pressed={k==='unmatched'?filters.match===k:filters.status===k} onClick={()=>updateFilter(k==='unmatched'?'match':'status',(k==='unmatched'?filters.match:filters.status)===k?'all':k)} className="min-w-0 rounded-lg border bg-card p-3 text-left hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary"><span className="block text-xs text-muted-foreground">{title}</span><span className="block text-2xl font-semibold">{counts[k]}</span></button>)}
          </div>
          {data.reviews!==null?<div className="grid grid-cols-3 gap-2">{([['near','Por vencer'],['overdue','Vencidas'],['none','Sin plazo confirmado']] as const).map(([key,label])=><button type="button" aria-pressed={deadlineFilter===key} key={key} className="rounded border p-2 text-left text-sm" onClick={()=>{setDeadlineFilter(deadlineFilter===key?'all':key);setPage(1);}}>{label}<strong className="block text-lg">{alerts.filter(x=>x===key).length}</strong></button>)}</div>:<p role="status" className="text-sm text-muted-foreground">Enriquecimiento no disponible en este ambiente. La bandeja original sigue operativa.</p>}
          <p className="text-xs text-muted-foreground">Indicadores de todas las solicitudes autorizadas{error?' (última lectura disponible)':''}. Sin vincular es independiente del estado.</p>
          <div className="space-y-3 rounded-lg border p-3">
            <label className="block space-y-1 text-xs text-muted-foreground">Buscar solicitud<div className="relative"><Search className="absolute left-3 top-3 h-4 w-4"/><Input value={filters.search} onChange={e=>updateFilter('search',e.target.value)} className="pl-9" placeholder="Asunto, extracto, remitente, cliente o sede"/></div></label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
              <FilterSelect label="Estado" value={filters.status} onChange={v=>updateFilter('status',v)} options={filtersList}/>
              <FilterSelect label="Cliente" value={filters.client} onChange={v=>updateFilter('client',v)} options={ [['all','Todos'],['none','Sin vincular'],...clients.map(c=>[c.id,clientName(c.id)] as [string,string]).sort((a,b)=>a[1].localeCompare(b[1],'es'))] }/>
              <FilterSelect label="Origen" value={filters.source} onChange={v=>updateFilter('source',v)} options={ [['all','Todos'],['gmail','Gmail'],['manual','Manual']] }/>
              <FilterSelect label="Confirmación" value={confirmation} onChange={v=>{setConfirmation(v);setPage(1);}} options={ [['all','Todas'],['ai',confirmationLabels.ai],['manual',confirmationLabels.manual]] }/>
              <FilterSelect label="Vinculación" value={filters.match} onChange={v=>updateFilter('match',v)} options={ [['all','Todas'],...Object.entries(matchLabels)] }/>
              <FilterSelect label="Clasificación" value={filters.classification} onChange={v=>updateFilter('classification',v)} options={ [['all','Todas'],...Object.entries(classificationLabels)] }/>
              <label className="grid min-w-0 gap-1 text-xs text-muted-foreground">Recibida desde (Lima)<Input className="min-w-0" type="date" value={filters.from} onChange={e=>updateFilter('from',e.target.value)}/></label>
              <label className="grid min-w-0 gap-1 text-xs text-muted-foreground">Recibida hasta (Lima)<Input className="min-w-0" type="date" value={filters.to} onChange={e=>updateFilter('to',e.target.value)}/></label>
              {data.reviews!==null&&<><FilterSelect label="Especialidad" value={specialtyFilter} onChange={v=>{setSpecialtyFilter(v);setPage(1);}} options={ [['all','Todas'],['none','Por determinar'],...Object.entries(specialties)] }/><FilterSelect label="Plazo" value={deadlineFilter} onChange={v=>{setDeadlineFilter(v);setPage(1);}} options={ [['all','Todos'],['near','Por vencer'],['overdue','Vencidas'],['none','Sin plazo confirmado'],['later','Vigentes'],['closed','Cerradas']] }/><label className="grid gap-1 text-xs">Referencia externa<Input value={referenceFilter} onChange={e=>{setReferenceFilter(e.target.value);setPage(1);}}/></label></>}
              {prioritized&&<><FilterSelect label="Prioridad" value={priorityFilter} onChange={v=>{setPriorityFilter(v as PriorityFilter);setPage(1);}} options={priorityFilters}/><FilterSelect label="Ordenar por" value={sort} onChange={v=>{setSort(v as 'received'|'priority');setPage(1);}} options={ [['received','Recepción (actual)'],['priority','Prioridad']] }/></>}
              {data.responsibility?.assignments&&<FilterSelect label="Responsable" value={responsibleFilter} onChange={v=>{setResponsibleFilter(v);setPage(1);}} options={ [['all','Todos'],['none','Sin responsable'],...(data.responsibility.candidates??[]).map(c=>[c.member_id,c.name] as [string,string])] }/>}
              {data.responsibility?.notQuoted&&data.reviews!==null&&<FilterSelect label="Vencidas sin cotizar" value={reasonFilter} onChange={v=>{setReasonFilter(v as ReasonFilter);setPage(1);}} options={ [['all','No filtrar'],['missing','Sin motivo'],['recorded','Con motivo']] }/>}
              {visitEnabled&&<FilterSelect label="Visita técnica" value={visitFilter} onChange={v=>{setVisitFilter(v as VisitFilter);setPage(1);}} options={VISIT_FILTERS.map(f=>[f,visitFilterLabels[f]] as [string,string])}/>}
              <div className="flex items-end"><Button variant="outline" disabled={!activeFilters} onClick={()=>{setFilters({...emptyFilters});setConfirmation('all');setSpecialtyFilter('all');setDeadlineFilter('all');setReferenceFilter('');setPriorityFilter('all');setVisitFilter('all');setResponsibleFilter('all');setReasonFilter('all');setPage(1);}}>Limpiar filtros</Button></div>
            </div>
            {priorityEnabled&&(!priorityConfig?<p role="status" className="text-sm text-muted-foreground">Prioridad sin configurar: faltan las reglas aprobadas. La bandeja funciona como siempre.</p>:data.reviews===null?<p role="status" className="text-sm text-muted-foreground">Prioridad no disponible: no se pudo leer la información revisada.</p>:<>
              {data.priority?.adjustments===null&&<p role="status" className="text-sm text-muted-foreground">No se pudieron leer los ajustes manuales: se muestran solo niveles calculados.</p>}
              {data.priority?.signals===null&&<p role="status" className="text-sm text-muted-foreground">Avisos de correo no disponibles.</p>}
              {data.priority?.readjustments===null&&<p role="status" className="text-sm text-muted-foreground">No se pudieron leer los reajustes confirmados.</p>}
            </>)}
            {badDates&&<p role="alert" className="text-sm text-destructive">El inicio del rango no puede ser posterior al final.</p>}
          </div>
          {paging.total===0?<Card><CardContent className="p-6 text-center"><p className="font-medium">{opportunities.length?'No hay solicitudes con estos filtros.':'Todavía no hay solicitudes registradas.'}</p><p className="mt-1 text-sm text-muted-foreground">{opportunities.length?'Ajusta los filtros para ampliar la búsqueda.':'Registra una solicitud manual o revisa la bandeja Gmail si tienes autorización.'}</p></CardContent></Card>:<>
            <div className="hidden overflow-x-auto rounded-lg border xl:block">
              <table className="w-full table-fixed text-left text-sm"><thead className="border-b bg-muted/50 text-xs text-muted-foreground"><tr>{[['Recepción', 'w-[12%]'],['Solicitud','w-[24%]'],['Cliente / sede','w-[18%]'],['Origen','w-[8%]'],['Estado','w-[12%]'],['Vinculación','w-[11%]'],['Docs.','w-[5%]'],['Acción','w-[10%]']].map(([name,width])=><th key={name} scope="col" className={'p-2 font-medium '+width}>{name}</th>)}</tr></thead><tbody>
                {paging.rows.map(o=><tr key={o.id} className="border-b align-top last:border-b-0 hover:bg-muted/30"><td className="break-words p-2 text-xs">{dateLabel(o.received_at)}</td><td className="break-words p-2 font-medium">{reviews.get(o.id)?.snapshot.title||o.subject||'Solicitud sin asunto'}{reviews.get(o.id)&&<div className="text-xs font-normal text-muted-foreground">{specialties[reviews.get(o.id)?.snapshot.specialty??'']??'Por determinar'} · {dayLabel(reviews.get(o.id)?.snapshot.deadline_date??'Sin plazo')}</div>}<PriorityLine e={evaluations.get(o.id)}/>{visitEnabled&&<VisitLine s={suggestions.get(o.id)} d={data?.visit?.get(o.id)}/>}{ownerLine(o)}</td><td className="break-words p-2">{clientName(o.commercial_client_id)}<div className="text-xs text-muted-foreground">{siteName(o.commercial_site_id)}</div></td><td className="break-words p-2">{originName(o.source_system)}<div className="text-xs text-muted-foreground">{confirmationLabels[confirmedBy(o)]}</div></td><td className="break-words p-2">{statusName(o.status)}</td><td className="break-words p-2 text-xs">{matchName(o.match_status)}</td><td className="p-2" title="Documentos registrados, no adjuntos detectados en Gmail">{attachmentCounts.get(o.id)??0}</td><td className="p-2"><Button size="sm" variant="outline" aria-label={'Ver solicitud: '+(o.subject||'Sin asunto')} onClick={()=>openDetail(o.id)}><Eye className="mr-1 h-4 w-4"/>Ver</Button></td></tr>)}
              </tbody></table>
            </div>
            <div className="space-y-2 xl:hidden">{paging.rows.map(o=><Card key={o.id}><CardContent className="space-y-2 p-3"><div className="break-words font-medium">{reviews.get(o.id)?.snapshot.title||o.subject||'Solicitud sin asunto'}</div>{reviews.get(o.id)&&<div className="text-xs text-muted-foreground">{specialties[reviews.get(o.id)?.snapshot.specialty??'']??'Por determinar'} · {dayLabel(reviews.get(o.id)?.snapshot.deadline_date??'Sin plazo')}</div>}<PriorityLine e={evaluations.get(o.id)}/>{visitEnabled&&<VisitLine s={suggestions.get(o.id)} d={data?.visit?.get(o.id)}/>}{ownerLine(o)}<div className="flex flex-wrap gap-2"><Badge variant="secondary">{statusName(o.status)}</Badge><Badge variant="outline">{originName(o.source_system)}</Badge><Badge variant="outline">{confirmationLabels[confirmedBy(o)]}</Badge><Badge variant="outline">{matchName(o.match_status)}</Badge></div><div className="break-words text-sm">{clientName(o.commercial_client_id)} · {siteName(o.commercial_site_id)}</div><div className="text-xs text-muted-foreground">{dateLabel(o.received_at)} · {attachmentCounts.get(o.id)??0} documentos registrados</div><Button variant="outline" size="sm" onClick={()=>openDetail(o.id)}><Eye className="mr-1 h-4 w-4"/>Ver solicitud</Button></CardContent></Card>)}</div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><span>Mostrando {paging.start}–{paging.end} de {paging.total}</span><div className="flex flex-wrap items-center gap-2"><label className="text-xs">Por página <select className="rounded border bg-background p-1" value={pageSize} onChange={e=>{setPageSize(Number(e.target.value));setPage(1);}}>{[15,30,50].map(n=><option key={n}>{n}</option>)}</select></label><Button variant="outline" size="icon" aria-label="Página anterior" disabled={paging.page<=1} onClick={()=>setPage(paging.page-1)}><ChevronLeft className="h-4 w-4"/></Button><span>{paging.page} / {paging.pageCount}</span><Button variant="outline" size="icon" aria-label="Página siguiente" disabled={paging.page>=paging.pageCount} onClick={()=>setPage(paging.page+1)}><ChevronRight className="h-4 w-4"/></Button></div></div>
          </>}
        </>}
      </TabsContent>
      {hasReview&&<TabsContent value="review" className="space-y-4">
        {alertsEnabled&&<AiAlertsPanel organizationId={organizationId} opportunities={opportunities} onResolved={loadData} onOpenOpportunity={openDetail}/>}
        {gmailAllowed&&reconciliationEnabled&&<HeldMailPanel organizationId={organizationId} opportunities={opportunities}/>}
      </TabsContent>}
      </Tabs>
      </TabsContent>
      {gmailAllowed&&<TabsContent value="gmail" forceMount className={tab==='gmail'?'space-y-3':'hidden'}>
        <GmailConnectionPanel organizationId={organizationId} onImported={onImported} onOpenOpportunity={openDetail}/>
        {alertsEnabled&&<details className="rounded-lg border p-3" onToggle={e=>setExclusionsOpen(e.currentTarget.open)}><summary className="cursor-pointer text-sm font-medium">Excluidos recuperables</summary>{exclusionsOpen&&<div className="pt-3"><ExclusionHistory organizationId={organizationId} onRecovered={loadData}/></div>}</details>}
        {/* GMAIL-V2-01: out of the main navigation; history and records stay available to the owner. */}
        {gmailAllowed&&shadowEnabled&&<details className="rounded-lg border p-3" onToggle={e=>setEvaluationOpen(e.currentTarget.open)}><summary className="cursor-pointer text-xs text-muted-foreground">Acceso técnico: historial de Evaluación IA</summary>{evaluationOpen&&<div className="pt-3"><ShadowEvaluationPanel organizationId={organizationId}/></div>}</details>}
      </TabsContent>}
    </Tabs>
    <Dialog open={manualOpen} onOpenChange={v=>{if(!savingRef.current){setManualOpen(v);if(!v)resetForm();}}}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"><DialogHeader><DialogTitle>Nueva solicitud</DialogTitle><DialogDescription>Registro manual. La fecha de recepción se interpreta en horario de Lima.</DialogDescription></DialogHeader>
      <form className="space-y-3" onSubmit={createOpportunity}>
              <div className="space-y-1.5"><Label htmlFor="opportunity-subject">Asunto</Label><Input id="opportunity-subject" value={form.subject} onChange={(event) => setForm({ ...form, subject: event.target.value })} maxLength={300} /></div>
              <div className="space-y-1.5"><Label htmlFor="opportunity-sender">Remitente</Label><Input id="opportunity-sender" type="email" value={form.sender_email} onChange={(event) => setForm({ ...form, sender_email: event.target.value })} maxLength={320} /></div>
              <div className="space-y-1.5"><Label htmlFor="opportunity-received">Fecha de recepción</Label><Input id="opportunity-received" type="datetime-local" value={form.received_at} onChange={(event) => setForm({ ...form, received_at: event.target.value })} /></div>
              <div className="space-y-1.5"><Label htmlFor="opportunity-classification">Clasificación</Label><select id="opportunity-classification" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={form.classification} onChange={(event) => setForm({ ...form, classification: event.target.value })}>{Object.entries(classificationLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
              <div className="space-y-1.5"><Label htmlFor="opportunity-client">Cliente</Label><select id="opportunity-client" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={form.commercial_client_id} onChange={(event) => setForm({ ...form, commercial_client_id: event.target.value, commercial_site_id: '', commercial_contact_id: '' })}><option value="">Sin vincular</option>{clients.filter(client=>client.is_active).map((client) => <option key={client.id} value={client.id}>{client.business_name}</option>)}</select></div>
              <div className="space-y-1.5"><Label htmlFor="opportunity-site">Sede</Label><select id="opportunity-site" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={form.commercial_site_id} onChange={(event) => setForm({ ...form, commercial_site_id: event.target.value, commercial_contact_id: '' })} disabled={!form.commercial_client_id}><option value="">Sin vincular</option>{filteredSites.map((site) => <option key={site.id} value={site.id}>{site.site_name}</option>)}</select></div>
              <div className="space-y-1.5"><Label htmlFor="opportunity-contact">Contacto</Label><select id="opportunity-contact" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={form.commercial_contact_id} onChange={(event) => setForm({ ...form, commercial_contact_id: event.target.value })} disabled={!form.commercial_client_id}><option value="">Sin vincular</option>{filteredContacts.map((contact) => <option key={contact.id} value={contact.id}>{contact.full_name}{contact.email ? ` · ${contact.email}` : ''}</option>)}</select></div>
              <div className="space-y-1.5"><Label htmlFor="opportunity-snippet">Resumen / contenido inicial</Label><Textarea id="opportunity-snippet" value={form.snippet} onChange={(event) => setForm({ ...form, snippet: event.target.value })} rows={5} placeholder="Pega aquí temporalmente el resumen de la solicitud." /></div>
              <Button type="submit" className="w-full" disabled={saving}><Plus className="mr-2 h-4 w-4" />{saving ? 'Registrando…' : 'Registrar oportunidad'}</Button>
            </form>
      </DialogContent>
    </Dialog>
    <RequestDetail visit={visitEnabled&&selected&&suggestions.get(selected.id)?<VisitPanel key={selected.id} organizationId={organizationId} opportunity={selected} suggestion={suggestions.get(selected.id)!} decision={data?.visit?data.visit.get(selected.id)??null:undefined} onSaved={loadData}/>:undefined} responsibility={selected&&data?.responsibility?<ResponsibilityPanel key={selected.id} organizationId={organizationId} opportunity={selected} snapshot={reviews.get(selected.id)?.snapshot} data={data.responsibility} onSaved={loadData}/>:undefined} priority={priorityEnabled&&selected&&data?.priority?<PriorityPanel key={selected.id} organizationId={organizationId} opportunity={selected} config={priorityConfig} evaluation={evaluations.get(selected.id)} adjustment={data.priority.adjustments?data.priority.adjustments.get(selected.id)??null:undefined} sent={data.priority.sent?data.priority.sent.get(selected.id)??null:undefined} readjustment={data.priority.readjustments?data.priority.readjustments.get(selected.id)??null:undefined} onSaved={loadData}/>:undefined} confirmation={alertsEnabled&&selected&&confirmedBy(selected)==='ai'?<AiConfirmation key={selected.id} organizationId={organizationId} opportunityId={selected.id} onSaved={loadData}/>:undefined} conversation={alertsEnabled&&selected?<RequestConversation key={selected.id} organizationId={organizationId} opportunityId={selected.id} threadId={selected.source_thread_id??null}/>:undefined} identification={identificationEnabled&&selected&&data?.reviews?<IdentificationPanel key={selected.id} organizationId={organizationId} opportunity={selected} review={reviews.get(selected.id)} clients={clients} sites={sites} contacts={contacts} canManageMaster={canManageMaster} onSaved={async()=>{await loadData();}}/>:undefined} documents={selected&&data?.documentsReady?<RequestDocuments key={selected.id} organizationId={organizationId} opportunity={selected} attachments={attachments.filter(a=>a.opportunity_id===selected.id)} gmailAllowed={gmailAllowed} extractionAllowed={extractionAllowed} ficha={reviews.get(selected.id)?.snapshot} onChanged={async()=>{await loadData();}}/>:undefined} enrichment={selected&&data?.reviews!==null&&data?<RequestEnrichment key={selected.id} organizationId={organizationId} opportunity={selected} review={reviews.get(selected.id)} clients={clients} sites={sites} contacts={contacts} gmailAllowed={gmailAllowed} canManageMaster={canManageMaster} onSaved={async()=>{await loadData();}}/>:undefined} open={!!focusOpportunityId} loading={loading&&!data} error={!!error&&!data} opportunity={selected} attachments={selected?attachments.filter(a=>a.opportunity_id===selected.id):[]} clientName={selected?clientName(selected.commercial_client_id):''} siteName={selected?siteName(selected.commercial_site_id):''} contactName={selected?contactName(selected.commercial_contact_id):''} onClose={closeDetail} onAnalyze={openAnalysis} onRetry={async()=>{await loadData();}} returnFocus={()=>{if(opener.current?.isConnected&&opener.current.getClientRects().length)opener.current.focus();else root.current?.querySelector<HTMLElement>('h1')?.focus();}}/>
  </div>;
}
export default function OpportunitiesView({focusOpportunityId,memory}:Props){
  const {user,currentOrganization,currentMembership}=useAuth();
  const ownMemory=useMemo(createListMemory,[user?.id,currentOrganization?.id,currentMembership?.role,currentMembership?.isActive,currentOrganization?.status]);
  const organizationId=currentOrganization?.id??'';
  const authorized=!!user&&currentOrganization?.status==='active'&&canViewRequests(currentOrganization.organizationType,!!currentMembership?.isActive,organizationId,currentMembership?.organizationId,currentMembership?.role);
  if(!authorized)return <div className="p-8 text-center"><p className="font-semibold">Acceso restringido</p><p className="text-sm text-muted-foreground">Disponible únicamente para miembros autorizados de organizaciones proveedoras.</p></div>;
  return <ScopedView key={user.id+':'+organizationId+':'+currentMembership?.role} focusOpportunityId={focusOpportunityId} memory={memory??ownMemory} organizationId={organizationId} gmailAllowed={currentMembership?.role==='owner'&&organizationId===ROMAX} canManageMaster={['owner','admin','manager'].includes(currentMembership?.role??'')} extractionAllowed={import.meta.env.VITE_ROMAX_EXTRACTION_REVIEW_ENABLED==='true'&&organizationId===ROMAX}/>;
}
