// GMAIL-V2-03: the messages of a conversation. Pure rules plus the one read they need.
export type ConversationMessage = {
  thread_id: string; message_id: string; intent: string | null; reason: string; subject: string | null;
  sender_email: string | null; received_at: string | null; snippet: string | null; own_sent: boolean; has_documents: boolean;
};
export const conversationColumns = 'thread_id,message_id,intent,reason,subject,sender_email,received_at,snippet,own_sent,has_documents';

/** Messages by conversation, oldest first. An unavailable table leaves every screen as it was. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function loadConversations(db: any, organizationId: string, threads: string[]): Promise<Map<string, ConversationMessage[]>> {
  const result = new Map<string, ConversationMessage[]>();
  if (!threads.length) return result;
  try {
    const { data, error } = await db.from('romax_gmail_ai_messages').select(conversationColumns)
      .eq('organization_id', organizationId).in('thread_id', threads).order('received_at', { ascending: true }).limit(1000);
    if (error) return result;
    for (const row of (data ?? []) as ConversationMessage[]) result.set(row.thread_id, [...(result.get(row.thread_id) ?? []), row]);
  } catch { /* backend without GMAIL-V2-03 */ }
  return result;
}
