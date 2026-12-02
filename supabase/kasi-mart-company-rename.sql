-- ═══════════════════════════════════════════════════════════════════════════
--  Kasi Mart & Enterprises — company rename + GST registration details
-- ═══════════════════════════════════════════════════════════════════════════
-- Supabase SQL Editor me ek baar chalao (dobara chalana bhi safe hai).
--
-- Kya karta hai:
--   1) Company ka naam "Kasi Mart & Enterprises" karta hai
--   2) Tax mode "Regular GST" set karta hai
--   3) GSTIN 24ABHFB2568A1ZV (Gujarat, state code 24) set karta hai
--   4) Invoice prefix "INV-GST-" set karta hai (dono tables me same)
--   5) company_settings me bhi wahi details sync karta hai

begin;

update public.companies
   set name = 'Kasi Mart & Enterprises',
       tax_mode = 'Regular GST',
       gstin = '24ABHFB2568A1ZV',
       state_code = '24',
       state_name = 'Gujarat',
       invoice_prefix = 'INV-GST-'
 where id = 1
    or lower(trim(name)) = 'maruti module service';

-- Agar company_settings ka row abhi tak nahi bana, to bana do.
insert into public.company_settings
  (company_id, business_name, tax_mode, gstin, state, state_code, invoice_prefix)
select 1, 'Kasi Mart & Enterprises', 'Regular GST', '24ABHFB2568A1ZV', 'Gujarat', '24', 'INV-GST-'
where not exists (
  select 1 from public.company_settings where company_id = 1
);

update public.company_settings
   set business_name = 'Kasi Mart & Enterprises',
       tax_mode = 'Regular GST',
       gstin = '24ABHFB2568A1ZV',
       state = coalesce(nullif(trim(state), ''), 'Gujarat'),
       state_code = coalesce(nullif(trim(state_code), ''), '24'),
       invoice_prefix = 'INV-GST-',
       updated_at = now()
 where company_id = 1
    or lower(trim(business_name)) = 'maruti module service';

commit;

-- Verify:
select id, name, tax_mode, gstin, state_code, state_name, invoice_prefix
  from public.companies
 order by id;

select id, company_id, business_name, tax_mode, gstin, state, state_code, invoice_prefix
  from public.company_settings
 order by id;
