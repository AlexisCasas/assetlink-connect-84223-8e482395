import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { changeField, initialSnapshot, type Review } from './romaxEnrichment';
import type { Opportunity, Client, Site, Contact } from './romaxRequestList';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
const select = 'h-10 w-full min-w-0 rounded-md border bg-background px-2 text-sm';
const methods: Record<string, string> = {
  contact_email: 'correo de un contacto', corporate_domain: 'dominio corporativo', business_name: 'nombre comercial',
  legal_name: 'razón social', commercial_code: 'código de cliente', alias: 'alias', site_code: 'código de sede', site_name: 'nombre de sede',
};
type Props = {
  organizationId: string; opportunity: Opportunity; review?: Review; clients: Client[]; sites: Site[]; contacts: Contact[];
  canManageMaster: boolean; onSaved: () => Promise<void>;
};
type Links = { client: string; site: string; contact: string };

/** Shows automatic associations and proposals that require human review. */
export default function IdentificationPanel({ organizationId, opportunity: o, review, clients, sites, contacts, canManageMaster, onSaved }: Props) {
  const match = o.suggested_match ?? null;
  const confirmed = o.match_status === 'confirmed';
  const [editing, setEditing] = useState(false);
  const [siteReviewed, setSiteReviewed] = useState(false);
  useEffect(() => { setSiteReviewed(false); }, [o.id, match?.site_id, match?.client_id, match?.contact_id]);
  const [links, setLinks] = useState<Links>({ client: '', site: '', contact: '' });
  const [alias, setAlias] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const guard = useRef(false);
  const key = useRef<{ payload: string; id: string } | null>(null);

  // Proposals saved before explicit site evidence may carry the sender contact's site.
  const siteFromContact = !!match?.site_id && !match.candidates?.some(c => c.client_id === match.client_id
    && c.evidence.some(e => e.method === 'site_name' || e.method === 'site_code'));

  const clientName = (id?: string | null) => clients.find(c => c.id === id)?.business_name ?? 'Sin identificar';
  const siteName = (id?: string | null) => sites.find(s => s.id === id)?.site_name ?? 'Sin identificar';
  const contactName = (id?: string | null) => contacts.find(c => c.id === id)?.full_name ?? 'Sin identificar';

  const run = async (work: () => Promise<{ error: { code?: string } | null }>, done: string) => {
    if (guard.current) return;
    guard.current = true; setBusy(true); setMessage('');
    try {
      const { error } = await work();
      if (error) {
        setMessage(error.code === '40001' ? 'La solicitud cambió. Actualiza antes de volver a intentarlo.' : 'No se pudo completar. Comprueba los datos y tus permisos.');
        return;
      }
      setEditing(false); setMessage(done); await onSaved();
    } catch {
      setMessage('Resultado incierto. Vuelve a intentarlo.');
    } finally { guard.current = false; setBusy(false); }
  };

  // Confirming and correcting are the same reviewed, versioned save.
  const save = (value: Links) => run(async () => {
    let snapshot = initialSnapshot(o, review);
    const reviewed = { source: 'master_reviewed' as const };
    snapshot = changeField(snapshot, 'client_id', value.client || null, reviewed);
    snapshot = changeField(snapshot, 'site_id', value.site || null, reviewed);
    snapshot = changeField(snapshot, 'contact_id', value.contact || null, reviewed);
    const payload = JSON.stringify(snapshot);
    if (key.current?.payload !== payload) key.current = { payload, id: crypto.randomUUID() };
    return db.rpc('romax_save_request_review', {
      p_org: organizationId, p_opportunity: o.id, p_expected: review?.revision ?? 0, p_request: key.current.id, p_snapshot: snapshot,
    });
  }, 'Vinculación guardada.');

  const call = (name: string, done: string) => run(() => db.rpc(name, { p_org: organizationId, p_opportunity: o.id }), done);

  const addAlias = () => run(async () => {
    const value = alias.trim();
    const current = await db.from('commercial_clients').select('aliases').eq('organization_id', organizationId).eq('id', links.client).single();
    if (current.error) return current;
    const result = await db.from('commercial_clients').update({ aliases: [...new Set([...(current.data.aliases ?? []), value])] })
      .eq('organization_id', organizationId).eq('id', links.client);
    if (!result.error) setAlias('');
    return result;
  }, 'Alias guardado. Se usará en las próximas identificaciones.');

  const startCorrection = () => {
    setLinks({
      client: o.commercial_client_id ?? match?.client_id ?? '',
      site: o.commercial_site_id ?? '',
      contact: o.commercial_contact_id ?? '',
    });
    setMessage(''); setEditing(true);
  };

  const activeClients = clients.filter(c => c.is_active);
  const clientSites = sites.filter(s => s.is_active && s.commercial_client_id === links.client);
  const clientContacts = contacts.filter(c => c.is_active && c.commercial_client_id === links.client
    && (!c.commercial_site_id || c.commercial_site_id === links.site));

  return <section aria-label="Identificación del cliente" className="space-y-3 rounded-md border p-3 text-sm">
    <h3 className="font-medium">Identificación</h3>
    {!editing && <>
      {confirmed && <p>{match?.assignment === 'automatic' && match.client_id === o.commercial_client_id && match.site_id === o.commercial_site_id && match.contact_id === o.commercial_contact_id ? 'Vinculación automática verificada.' : 'Vinculación confirmada.'}</p>}
      {!confirmed && match?.status === 'proposed' && <div className="space-y-1">
        <p className="break-words">Propuesta: <strong>{clientName(match.client_id)}</strong> · Sede: {siteName(match.site_id)} · Contacto: {contactName(match.contact_id)}</p>
        <p className="text-muted-foreground">Por {methods[match.method ?? ''] ?? 'reglas'}. {match.sender_verified ? 'Remitente autenticado.' : 'Remitente no verificado.'}</p>
        {siteFromContact && <p role="alert">Esta sede no aparece en el asunto ni en el extracto del pedido: se propuso a partir del contacto. Usa «Corregir» si no la puedes comprobar.</p>}
        {match.site_id && <label className="flex items-start gap-2"><input type="checkbox" checked={siteReviewed} onChange={e => setSiteReviewed(e.target.checked)} /><span>Verifiqué que la sede propuesta corresponde a este pedido. La sede del contacto puede ser diferente.</span></label>}
      </div>}
      {!confirmed && match?.status === 'ambiguous' && <p>Hay varios clientes posibles. Elige el correcto.</p>}
      {!confirmed && match?.status === 'rejected' && <p>Propuesta rechazada.</p>}
      {!confirmed && !match && <p>No hay una propuesta para esta solicitud.</p>}
      {!confirmed && !!match?.candidates?.length && <ul className="space-y-1 text-muted-foreground">
        {match.candidates.map(c => <li key={c.client_id} className="break-words">{clientName(c.client_id)}: {c.evidence.map(e => `${methods[e.method] ?? e.method} «${e.value}»`).join(', ')}</li>)}
      </ul>}
      <div className="flex flex-wrap gap-2">
        {!confirmed && match?.status === 'proposed' && <Button size="sm" disabled={busy || (!!match.site_id && !siteReviewed)}
          onClick={() => void save({ client: match.client_id ?? '', site: match.site_id ?? '', contact: match.contact_id ?? '' })}>Confirmar</Button>}
        <Button size="sm" variant="outline" disabled={busy} onClick={startCorrection}>Corregir</Button>
        {!confirmed && (match?.status === 'proposed' || match?.status === 'ambiguous') && <Button size="sm" variant="outline" disabled={busy}
          onClick={() => void call('romax_opportunity_reject_identification', 'Propuesta rechazada.')}>Rechazar</Button>}
        {!confirmed && <Button size="sm" variant="ghost" disabled={busy}
          onClick={() => void call('romax_opportunity_identify', 'Identificación actualizada.')}>Volver a identificar</Button>}
      </div>
    </>}
    {editing && <fieldset disabled={busy} className="space-y-2">
      <label className="grid gap-1">Cliente<select className={select} value={links.client} onChange={e => setLinks({ client: e.target.value, site: '', contact: '' })}>
        <option value="">Sin vincular</option>{activeClients.map(c => <option key={c.id} value={c.id}>{c.business_name}</option>)}</select></label>
      <label className="grid gap-1">Sede<select className={select} disabled={!links.client} value={links.site} onChange={e => setLinks({ ...links, site: e.target.value, contact: '' })}>
        <option value="">Sin vincular</option>{clientSites.map(s => <option key={s.id} value={s.id}>{s.site_name}</option>)}</select></label>
      <label className="grid gap-1">Contacto<select className={select} disabled={!links.client} value={links.contact} onChange={e => setLinks({ ...links, contact: e.target.value })}>
        <option value="">Sin vincular</option>{clientContacts.map(c => <option key={c.id} value={c.id}>{c.full_name}</option>)}</select></label>
      {canManageMaster && links.client && <div className="flex flex-wrap items-end gap-2">
        <label className="grid flex-1 gap-1">Otro nombre del cliente<Input value={alias} maxLength={120} onChange={e => setAlias(e.target.value)} /></label>
        <Button size="sm" variant="outline" disabled={alias.trim().length < 3} onClick={() => void addAlias()}>Guardar alias</Button>
      </div>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => setEditing(false)}>Cancelar</Button>
        <Button size="sm" onClick={() => void save(links)}>Guardar vinculación</Button>
      </div>
    </fieldset>}
    {message && <p role="status">{message}</p>}
  </section>;
}
