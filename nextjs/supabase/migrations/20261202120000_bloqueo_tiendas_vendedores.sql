-- Suspensión administrativa de tiendas con enforcement en catálogo y RLS.
alter table public.usuarios
  add column if not exists tienda_bloqueada boolean not null default false,
  add column if not exists tienda_bloqueo_motivo text,
  add column if not exists tienda_bloqueada_at timestamptz,
  add column if not exists tienda_bloqueada_por uuid
    references public.usuarios(id) on delete set null;

create index if not exists usuarios_tiendas_bloqueadas_idx
  on public.usuarios (id)
  where tienda_bloqueada = true;

comment on column public.usuarios.tienda_bloqueada is
  'Impide que la cuenta publique productos, inicie emisiones o reciba nuevos pedidos.';
comment on column public.usuarios.tienda_bloqueo_motivo is
  'Motivo administrativo del bloqueo de la tienda.';

-- La vista pública deja de exponer productos de vendedores bloqueados.
create or replace view public.productos_tienda
with (security_barrier = true)
as
select
  p.id,
  p.nombre,
  p.descripcion,
  p.categoria_id,
  c.nombre as categoria,
  p.subcategoria,
  p.precio,
  p.moneda,
  p.imagenes,
  case
    when jsonb_typeof(p.imagenes) = 'array' then p.imagenes ->> 0
    else null
  end as imagen,
  p.condicion,
  p.stock,
  p.garantia,
  p.entrega,
  p.etiquetas,
  p.estado_publicacion,
  p.fecha_publicacion,
  p.fecha_actualizacion,
  pe.usuario_id as vendedor_id,
  pe.nombre_empresa as vendedor_nombre
from public.productos p
join public.perfiles_empresariales pe on pe.id = p.empresa_id
join public.usuarios u on u.id = pe.usuario_id
join public.categorias c on c.id = p.categoria_id
where p.estado_publicacion = 'activo'
  and c.activa = true
  and u.rol = 'vendedor'
  and u.tienda_bloqueada = false;

grant select on public.productos_tienda to anon, authenticated;

-- RLS impide publicar o reactivar productos por REST directo mientras la tienda
-- está bloqueada; no dependemos solamente de la interfaz Angular.
drop policy if exists productos_publicados_select on public.productos;
create policy productos_publicados_select
on public.productos
for select
to authenticated
using (
  estado_publicacion = 'activo'
  and exists (
    select 1
    from public.perfiles_empresariales pe
    join public.usuarios u on u.id = pe.usuario_id
    where pe.id = productos.empresa_id
      and u.tienda_bloqueada = false
      and u.rol = 'vendedor'
  )
);

drop policy if exists productos_vendedor_insert on public.productos;
create policy productos_vendedor_insert
on public.productos
for insert
to authenticated
with check (
  exists (
    select 1
    from public.perfiles_empresariales pe
    join public.usuarios u on u.id = pe.usuario_id
    where pe.id = productos.empresa_id
      and pe.usuario_id = (select auth.uid())
      and u.tienda_bloqueada = false
      and u.rol = 'vendedor'
  )
);

drop policy if exists productos_vendedor_update on public.productos;
create policy productos_vendedor_update
on public.productos
for update
to authenticated
using (
  exists (
    select 1
    from public.perfiles_empresariales pe
    join public.usuarios u on u.id = pe.usuario_id
    where pe.id = productos.empresa_id
      and pe.usuario_id = (select auth.uid())
      and u.tienda_bloqueada = false
      and u.rol = 'vendedor'
  )
)
with check (
  exists (
    select 1
    from public.perfiles_empresariales pe
    join public.usuarios u on u.id = pe.usuario_id
    where pe.id = productos.empresa_id
      and pe.usuario_id = (select auth.uid())
      and u.tienda_bloqueada = false
      and u.rol = 'vendedor'
  )
);

-- Una política restrictiva evita que otra política permisiva antigua permita
-- operar sobre publicaciones de una tienda suspendida.
drop policy if exists productos_tiendas_no_bloqueadas on public.productos;
create policy productos_tiendas_no_bloqueadas
on public.productos
as restrictive
for all
to authenticated
using (
  exists (
    select 1
    from public.perfiles_empresariales pe
    join public.usuarios u on u.id = pe.usuario_id
    where pe.id = productos.empresa_id
      and u.rol = 'vendedor'
      and u.tienda_bloqueada = false
  )
)
with check (
  exists (
    select 1
    from public.perfiles_empresariales pe
    join public.usuarios u on u.id = pe.usuario_id
    where pe.id = productos.empresa_id
      and pe.usuario_id = (select auth.uid())
      and u.rol = 'vendedor'
      and u.tienda_bloqueada = false
  )
);

-- Las emisiones nuevas también quedan sujetas al estado de la tienda.
drop policy if exists transmisiones_crear_propietario on public.transmisiones;
create policy transmisiones_crear_propietario
  on public.transmisiones
  for insert
  to authenticated
  with check (
    anfitrion_id = auth.uid()
    and exists (
      select 1
      from public.usuarios u
      where u.id = auth.uid()
        and u.tienda_bloqueada = false
        and u.rol = 'vendedor'
    )
  );

drop policy if exists transmisiones_editar_propietario on public.transmisiones;
create policy transmisiones_editar_propietario
  on public.transmisiones
  for update
  to authenticated
  using (anfitrion_id = auth.uid())
  with check (
    anfitrion_id = auth.uid()
    and (
      estado in ('cancelada', 'finalizada')
      or exists (
        select 1
        from public.usuarios u
        where u.id = auth.uid()
          and u.tienda_bloqueada = false
          and u.rol = 'vendedor'
      )
    )
  );

-- Las políticas restrictivas aseguran que una política permisiva preexistente
-- no permita crear o reactivar emisiones para una tienda bloqueada.
drop policy if exists transmisiones_tienda_activa_insert on public.transmisiones;
create policy transmisiones_tienda_activa_insert
  on public.transmisiones
  as restrictive
  for insert
  to authenticated
  with check (
    anfitrion_id = (select auth.uid())
    and exists (
      select 1
      from public.usuarios u
      where u.id = (select auth.uid())
        and u.rol = 'vendedor'
        and u.tienda_bloqueada = false
    )
  );

drop policy if exists transmisiones_tienda_activa_update on public.transmisiones;
create policy transmisiones_tienda_activa_update
  on public.transmisiones
  as restrictive
  for update
  to authenticated
  using (anfitrion_id = (select auth.uid()))
  with check (
    anfitrion_id = (select auth.uid())
    and (
      estado in ('cancelada', 'finalizada')
      or exists (
        select 1
        from public.usuarios u
        where u.id = (select auth.uid())
          and u.rol = 'vendedor'
          and u.tienda_bloqueada = false
      )
    )
  );
