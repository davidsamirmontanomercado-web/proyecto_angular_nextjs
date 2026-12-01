-- ============================================================
-- Migración: Añadir columnas de preferencias a la tabla usuarios
-- ============================================================

-- Añadir columna para notificaciones por correo (por defecto activada)
ALTER TABLE public.usuarios
  ADD COLUMN IF NOT EXISTS notificaciones_correo BOOLEAN NOT NULL DEFAULT true;

-- Añadir columna para modo privado (por defecto desactivado)
ALTER TABLE public.usuarios
  ADD COLUMN IF NOT EXISTS modo_privado BOOLEAN NOT NULL DEFAULT false;

-- Comentarios de las columnas
COMMENT ON COLUMN public.usuarios.notificaciones_correo IS 'Indica si el usuario recibe notificaciones por correo electrónico';
COMMENT ON COLUMN public.usuarios.modo_privado IS 'Indica si el usuario tiene activado el modo privado (oculta actividad en el feed público)';
