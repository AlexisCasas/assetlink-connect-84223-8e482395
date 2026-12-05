-- ROMAX: controlled manual creation of commercial clients, sites and contacts.
-- Existing RLS checks active provider organization and owner/admin/manager membership.
-- No broad UPDATE/DELETE grants or Gmail/attachment permissions are introduced.
CREATE UNIQUE INDEX IF NOT EXISTS commercial_clients_tenant_normalized_name_manual_uniq
  ON public.commercial_clients (organization_id, lower(btrim(business_name)));
CREATE UNIQUE INDEX IF NOT EXISTS commercial_client_sites_tenant_normalized_name_manual_uniq
  ON public.commercial_client_sites (organization_id, commercial_client_id, lower(btrim(site_name)));
CREATE UNIQUE INDEX IF NOT EXISTS commercial_client_contacts_tenant_email_manual_uniq
  ON public.commercial_client_contacts (organization_id, commercial_client_id, lower(btrim(email)))
  WHERE NULLIF(btrim(email),'') IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS commercial_client_contacts_tenant_nameless_email_manual_uniq
  ON public.commercial_client_contacts (organization_id, commercial_client_id, coalesce(commercial_site_id,'00000000-0000-0000-0000-000000000000'::uuid), lower(btrim(full_name)))
  WHERE NULLIF(btrim(email),'') IS NULL;

GRANT INSERT (organization_id, business_name, legal_name, tax_id, commercial_code, notes)
  ON public.commercial_clients TO authenticated;
GRANT INSERT (organization_id, commercial_client_id, site_name, site_code, country_code, region, city, district, address, notes)
  ON public.commercial_client_sites TO authenticated;
GRANT INSERT (organization_id, commercial_client_id, commercial_site_id, full_name, job_title, email, phone, notes)
  ON public.commercial_client_contacts TO authenticated;
