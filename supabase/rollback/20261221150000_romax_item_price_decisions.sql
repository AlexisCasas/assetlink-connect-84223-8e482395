-- Manual rollback of 20261221150000_romax_item_price_decisions.
-- The migration only adds objects, so the rollback only removes them. Nothing that existed before is touched:
-- romax_save_quote_draft (the previous function) and every existing quote version stay as they are.
-- Run as the project owner, only after deciding to. It deletes the price decisions recorded so far
-- (they cannot be edited or deleted one by one); the quote versions saved with them stay.
BEGIN;
DROP FUNCTION IF EXISTS public.romax_save_quote_draft_v2(uuid,integer,boolean);
DROP FUNCTION IF EXISTS public.romax_decide_item_price(uuid,text,uuid,text,text);
DROP FUNCTION IF EXISTS public.romax_link_item_resource(uuid,uuid);
DROP FUNCTION IF EXISTS public.romax_price_candidates(uuid,uuid,text);
DROP FUNCTION IF EXISTS public.romax_sale_price_without_igv(numeric);
DROP FUNCTION IF EXISTS public.romax_can_read_rates(uuid);
DROP TABLE IF EXISTS public.romax_item_price_decisions;
DROP FUNCTION IF EXISTS public.romax_price_decision_immutable();
COMMIT;
