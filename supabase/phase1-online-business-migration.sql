-- ═══════════════════════════════════════════════════════════════════════════
--  Phase 1 — Online Business features
-- ═══════════════════════════════════════════════════════════════════════════
-- Kya adds karta hai:
--   1) Invoice par online channel + courier/shipping details
--   2) Credit Note (Sales Return) ko original invoice se link karne ke liye column
--   3) Purchase Return / Debit Note ko normal purchase se alag pehchanne ke liye
--
-- NOTE:
--   • Sales Return ek "Credit Note" invoice ki tarah save hoti hai jisme
--     quantity aur tax NEGATIVE hote hain. Isse stock wapas add hota hai aur
--     GST / sales reports me reversal apne aap aa jata hai.
--   • Purchase Return `purchases` table me NEGATIVE quantity row ki tarah save
--     hota hai with entry_type = 'Purchase Return'. Isse stock ghat ta hai aur
--     purchase ITC reversal apne aap ho jata hai.
--
-- Ye migration idempotent hai — dobara chalane par error nahi dega.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 1) Sales invoice par online business details ────────────────────────────
alter table public.invoices add column if not exists sales_channel      text;
alter table public.invoices add column if not exists channel_order_id   text;
alter table public.invoices add column if not exists courier_name       text;
alter table public.invoices add column if not exists awb_number         text;
alter table public.invoices add column if not exists tracking_no        text;
alter table public.invoices add column if not exists shipping_charges   numeric(14,2) not null default 0;
alter table public.invoices add column if not exists cod_amount         numeric(14,2) not null default 0;
alter table public.invoices add column if not exists rto_status         text;

-- Credit Note ko original sales invoice se link karne ke liye.
alter table public.invoices add column if not exists original_invoice_no text;

create index if not exists invoices_channel_idx on public.invoices (company_id, sales_channel);
create index if not exists invoices_channel_order_idx on public.invoices (company_id, channel_order_id);
create index if not exists invoices_original_no_idx on public.invoices (company_id, original_invoice_no);

-- ── 2) Purchase Return / Debit Note ────────────────────────────────────────
-- Default 'Purchase' hone se purani rows automatically normal purchase rehti hain.
alter table public.purchases add column if not exists entry_type text not null default 'Purchase';
-- Purchase return ko original inward/purchase line se link karne ke liye.
alter table public.purchases add column if not exists original_inward_no text;

create index if not exists purchases_entry_type_idx on public.purchases (company_id, entry_type);
create index if not exists purchases_original_inward_idx on public.purchases (company_id, original_inward_no);

-- ── VERIFY ─────────────────────────────────────────────────────────────────
select table_name, column_name, data_type
from information_schema.columns
where table_schema = 'public'
  and (
    (table_name = 'invoices' and column_name in (
      'sales_channel', 'channel_order_id', 'courier_name', 'awb_number',
      'tracking_no', 'shipping_charges', 'cod_amount', 'rto_status',
      'original_invoice_no'
    ))
    or
    (table_name = 'purchases' and column_name in ('entry_type', 'original_inward_no'))
  )
order by table_name, column_name;
