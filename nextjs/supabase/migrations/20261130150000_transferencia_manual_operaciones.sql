alter table public.pedidos
  add column if not exists pago_verificado_por uuid references public.usuarios(id) on delete set null,
  add column if not exists pago_verificado_at timestamptz,
  add column if not exists pago_operacion_referencia text,
  add column if not exists pago_operacion_por uuid references public.usuarios(id) on delete set null,
  add column if not exists pago_operacion_at timestamptz,
  add column if not exists pago_observacion text;

alter table public.pedidos
  drop constraint if exists pedidos_pago_estado_check;

alter table public.pedidos
  add constraint pedidos_pago_estado_check
  check (
    pago_estado in (
      'pendiente',
      'reportado',
      'verificado',
      'liberacion_pendiente',
      'reembolso_pendiente',
      'liberado',
      'reembolsado',
      'no_pagado',
      'no_aplica'
    )
  );

create index if not exists pedidos_transferencia_revision_idx
  on public.pedidos (pago_estado, created_at)
  where metodo_pago = 'transferencia';

revoke insert, update, delete on public.pedidos from authenticated;
revoke insert, update, delete on public.pedido_items from authenticated;
grant select on public.pedidos, public.pedido_items to authenticated;
grant all on public.pedidos, public.pedido_items to service_role;
grant usage, select on all sequences in schema public to service_role;
