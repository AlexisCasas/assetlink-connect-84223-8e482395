import { dateLabel } from './romaxRequestList';
import { intentLabels } from './aiAlerts';
import type { ConversationMessage } from './conversation';

export default function ConversationHistory({ messages }: { messages: ConversationMessage[] }) {
  return <ol className="space-y-2" aria-label="Mensajes de la conversación">{messages.map((m) =>
    <li key={m.message_id} className="rounded-md border p-2 text-sm">
      <p className="break-words text-xs text-muted-foreground">
        {m.own_sent ? 'Enviado' : 'Recibido'} · {dateLabel(m.received_at)} · {m.sender_email || 'Remitente no disponible'}
        {m.intent ? ` · ${intentLabels[m.intent] ?? m.intent}` : ''}{m.has_documents ? ' · Con adjuntos sin analizar' : ''}
      </p>
      {m.snippet && <p className="mt-1 break-words">{m.snippet}</p>}
    </li>)}</ol>;
}
