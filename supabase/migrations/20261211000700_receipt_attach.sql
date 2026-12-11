-- attach_receipt — add a scanned receipt (metadata and line items) to a transaction the user
-- already has, e.g. a card payment imported from a statement, instead of creating a duplicate.
-- Security invoker: RLS and the (transaction_id, user_id) foreign keys limit it to the caller's
-- own transactions. The transaction's amount and date are left exactly as they were.
create or replace function public.attach_receipt(p_transaction_id uuid, payload jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_receipt uuid;
  r jsonb := payload -> 'receipt';
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not exists (select 1 from public.transactions where id = p_transaction_id and user_id = auth.uid()) then
    raise exception 'transaction not found' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.receipts where transaction_id = p_transaction_id) then
    raise exception 'this transaction already has a receipt' using errcode = '23505';
  end if;
  if jsonb_typeof(payload -> 'items') is distinct from 'array' or jsonb_array_length(payload -> 'items') > 200 then
    raise exception 'items must be an array of at most 200 lines' using errcode = '22023';
  end if;

  insert into public.receipts
    (transaction_id, merchant, purchase_date, currency, subtotal, tax, discount, total, payment_method, ocr_confidence, image_path)
  values (
    p_transaction_id,
    nullif(r ->> 'merchant', ''),
    nullif(r ->> 'purchase_date', '')::date,
    coalesce(nullif(r ->> 'currency', ''), 'SGD'),
    nullif(r ->> 'subtotal', '')::numeric(14, 2),
    nullif(r ->> 'tax', '')::numeric(14, 2),
    nullif(r ->> 'discount', '')::numeric(14, 2),
    (r ->> 'total')::numeric(14, 2),
    nullif(r ->> 'payment_method', ''),
    nullif(r ->> 'ocr_confidence', '')::real,
    nullif(r ->> 'image_path', '')
  )
  returning id into v_receipt;

  delete from public.transaction_items where transaction_id = p_transaction_id;
  insert into public.transaction_items (transaction_id, name, quantity, unit_price, amount, line_type, category_id, sort_order)
  select p_transaction_id,
         i ->> 'name',
         coalesce(nullif(i ->> 'quantity', '')::numeric(10, 3), 1),
         nullif(i ->> 'unit_price', '')::numeric(14, 2),
         (i ->> 'amount')::numeric(14, 2),
         coalesce(nullif(i ->> 'line_type', ''), 'item'),
         nullif(i ->> 'category_id', '')::uuid,
         ord::integer
    from jsonb_array_elements(payload -> 'items') with ordinality as x(i, ord);

  update public.transactions
     set merchant = coalesce(merchant, nullif(r ->> 'merchant', ''))
   where id = p_transaction_id;

  return v_receipt;
end;
$$;

revoke all on function public.attach_receipt(uuid, jsonb) from public, anon;
grant execute on function public.attach_receipt(uuid, jsonb) to authenticated;
