// Which save function the analysis uses and which origins travel with it.
// Kept apart from the screen so the same rules are tested for saving and for opening again.
export type OriginFlags = { historyReference: boolean; documentOrigin: boolean; lineOrigin?: boolean };
/** What the draft already carries. A stored origin is kept whatever the flags say: its migration was there when it was saved. */
export type Carried = { items?: { source_reference?: unknown }[]; lineSources?: unknown[] };

const V2 = 'romax_save_opportunity_analysis_v2';
const V3 = 'romax_save_opportunity_analysis_v3';
const V4 = 'romax_save_opportunity_analysis_v4';

const originType = (value: unknown) => (value as { type?: string } | null | undefined)?.type;
const KNOWN = ['document_proposal', 'historical_quote_line', 'finished_quote_line'];

/** Only a known kind of origin is shown and sent back; the database validates it again on every save. */
export const ownOrigin = <T extends { type?: string }>(value: unknown): T | null =>
  KNOWN.includes(originType(value) ?? '') ? (value as T) : null;

/**
 * v2 cannot store an origin, so any origin (or any flag that can create one) needs v3; otherwise it is dropped silently.
 * v4 is v3 plus the origin of text lines, and is used only once its migration is known to be there.
 */
export const saveFunction = (flags: OriginFlags, carried: Carried = {}) =>
  flags.lineOrigin || carried.lineSources?.length ? V4
    : flags.historyReference || flags.documentOrigin || carried.items?.some((item) => ownOrigin(item.source_reference)) ? V3 : V2;
/** True when the save payload carries `source_reference` for each item. */
export const sendsOrigin = (flags: OriginFlags, carried: Carried = {}) => saveFunction(flags, carried) !== V2;

type SaveItem = {
  item_type: string; description: string; quantity: string; unit_code: string;
  technical_specification: string; suggested_cost_item_id: string; source_reference?: unknown;
};

export const itemPayload = (item: SaveItem, withOrigin: boolean) => ({
  item_type: item.item_type,
  description: item.description.trim(),
  quantity: item.quantity.trim() ? Number(item.quantity) : null,
  unit_code: item.unit_code.trim() || null,
  technical_specification: item.technical_specification.trim() || null,
  suggested_cost_item_id: item.suggested_cost_item_id || null,
  ...(withOrigin ? { source_reference: ownOrigin(item.source_reference) } : {}),
});
