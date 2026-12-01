alter table public.perfiles_empresariales
  add column if not exists nequi_numero text,
  add column if not exists nequi_titular text;

alter table public.pedidos
  add column if not exists pago_destino text;

alter table public.pedidos
  drop constraint if exists pedidos_pago_destino_check;

alter table public.pedidos
  add constraint pedidos_pago_destino_check
  check (pago_destino is null or pago_destino in ('plataforma', 'vendedor'));

create index if not exists pedidos_transferencia_vendedor_idx
  on public.pedidos (vendedor_id, pago_estado, created_at)
  where metodo_pago = 'transferencia' and pago_destino = 'vendedor';

comment on column public.perfiles_empresariales.nequi_numero is
  'Número de Nequi que recibe directamente los pagos de pedidos del vendedor.';

comment on column public.perfiles_empresariales.nequi_titular is
  'Titular de la cuenta Nequi del vendedor.';

comment on column public.pedidos.pago_destino is
  'Cuenta que recibió la transferencia: vendedor para pagos directos; plataforma para registros históricos.';
