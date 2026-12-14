import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import ConversationHistory from './ConversationHistory';
import { loadConversations, type ConversationMessage } from './conversation';

// ROMAX AI tables are not in the generated client types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

/** Everything received in the conversations tied to one request. Read only. */
export default function RequestConversation({ organizationId, opportunityId, threadId }: { organizationId: string; opportunityId: string; threadId: string | null }) {
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  useEffect(() => {
    let current = true;
    void (async () => {
      const threads = new Set(threadId ? [threadId] : []);
      try {
        const { data } = await db.from('romax_gmail_ai_decisions').select('thread_id')
          .eq('organization_id', organizationId).eq('opportunity_id', opportunityId);
        for (const d of data ?? []) threads.add(d.thread_id);
      } catch { /* the request's own conversation is enough */ }
      const found = await loadConversations(db, organizationId, [...threads]);
      if (current) setMessages([...found.values()].flat().sort((a, b) => (a.received_at ?? '').localeCompare(b.received_at ?? '')));
    })();
    return () => { current = false; };
  }, [organizationId, opportunityId, threadId]);
  if (!messages.length) return null;
  const last = messages[messages.length - 1];
  return <section className="space-y-2"><h3 className="font-medium">Conversación de origen</h3>
    <p className="text-sm">Último mensaje: {last.snippet || last.subject || 'Sin extracto'}</p>
    <ConversationHistory messages={messages} />
  </section>;
}
