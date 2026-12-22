// Which save function the analysis uses and which item origins travel with it.
// Kept apart from the screen so the same rules are tested for saving and for opening again.
export type OriginFlags = { historyReference: boolean; documentOrigin: boolean };

const V2 = 'romax_save_opportunity_analysis_v2';
const V3 = 'romax_save_opportunity_analysis_v3';

/** v2 cannot store an origin. Any flag that lets an origin be saved needs v3, otherwise the origin is dropped silently. */
export const saveFunction = (flags: OriginFlags) => (flags.historyReference || flags.documentOrigin ? V3 : V2);
/** True when the save payload carries `source_reference` for each item. */
export const sendsOrigin = (flags: OriginFlags) => saveFunction(flags) === V3;

/** An origin is kept only if its own feature is on; anything else is not shown and not sent. */
export const ownOrigin = <T extends { type?: string }>(value: unknown, flags: OriginFlags): T | null => {
  const type = (value as { type?: string } | null)?.type;
  if (type === 'document_proposal') return flags.documentOrigin ? (value as T) : null;
  if (type === 'historical_quote_line' || type === 'finished_quote_line') return flags.historyReference ? (value as T) : null;
  return null;
};

type SaveItem = {
  item_type: string; description: string; quantity: string; unit_code: string;
  technical_specification: string; suggested_cost_item_id: string; source_reference?: unknown;
};

export const itemPayload = (item: SaveItem, flags: OriginFlags) => ({
  item_type: item.item_type,
  description: item.description.trim(),
  quantity: item.quantity.trim() ? Number(item.quantity) : null,
  unit_code: item.unit_code.trim() || null,
  technical_specification: item.technical_specification.trim() || null,
  suggested_cost_item_id: item.suggested_cost_item_id || null,
  ...(sendsOrigin(flags) ? { source_reference: ownOrigin(item.source_reference, flags) } : {}),
});
