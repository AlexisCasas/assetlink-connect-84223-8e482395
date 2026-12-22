-- First complete quotation journey, SYNTHETIC. Disposable database only (CI).
-- Stage 0: people, an organization and two requests that "arrived by Gmail".
-- Simulated: the two mails are rows made by hand; Gmail is not read and no attachment exists.
\set ON_ERROR_STOP on
INSERT INTO auth.users(id,email) VALUES
 ('d2100000-0000-4000-8000-000000000001','jr-owner@example.test'),('d2100000-0000-4000-8000-000000000002','jr-logistics@example.test'),
 ('d2100000-0000-4000-8000-000000000003','jr-validator@example.test'),('d2100000-0000-4000-8000-000000000004','jr-quote@example.test'),
 ('d2100000-0000-4000-8000-000000000005','jr-nocost@example.test'),('d2100000-0000-4000-8000-000000000006','jr-viewer@example.test');
INSERT INTO public.organizations(id,name,organization_type) VALUES ('d2200000-0000-4000-8000-00000000000a','Journey ROMAX synthetic','provider_company');
INSERT INTO public.organization_members(organization_id,user_id,role,is_active) VALUES
 ('d2200000-0000-4000-8000-00000000000a','d2100000-0000-4000-8000-000000000001','owner',true),
 ('d2200000-0000-4000-8000-00000000000a','d2100000-0000-4000-8000-000000000002','manager',true),
 ('d2200000-0000-4000-8000-00000000000a','d2100000-0000-4000-8000-000000000003','manager',true),
 ('d2200000-0000-4000-8000-00000000000a','d2100000-0000-4000-8000-000000000004','quote_manager',true),
 ('d2200000-0000-4000-8000-00000000000a','d2100000-0000-4000-8000-000000000005','quote_manager',true),
 ('d2200000-0000-4000-8000-00000000000a','d2100000-0000-4000-8000-000000000006','viewer',true);
INSERT INTO public.romax_opportunities(id,organization_id,source_system,source_message_id,source_thread_id,subject,sender_email,received_at,snippet,status,classification) VALUES
 ('d2300000-0000-4000-8000-000000000001','d2200000-0000-4000-8000-00000000000a','gmail','synthetic-message-0001','synthetic-thread-0001',
  'Cotización - cambio de cableado del tablero, sede Norte','compras@cliente-sintetico.example','2027-01-05T15:00:00Z',
  'Estimados, solicitamos cotizar el cambio del cableado del tablero general. Necesitamos coordinar una visita técnica a la sede Norte antes de enviar la propuesta. Quedamos atentos a su respuesta y agradecemos la atención.','new','quote_request'),
 ('d2300000-0000-4000-8000-000000000002','d2200000-0000-4000-8000-00000000000a','gmail','synthetic-message-0002','synthetic-thread-0002',
  'Cotización - reposición de luminarias','compras@cliente-sintetico.example','2027-01-06T15:00:00Z',
  'Buenos días, requerimos cotizar la reposición de 20 luminarias iguales a las instaladas. No se requiere visita técnica, la ubicación y los modelos ya los conocen. Quedamos atentos a su respuesta y agradecemos la atención.','new','quote_request');
