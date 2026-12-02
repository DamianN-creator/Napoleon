/*
  # "Mis pedidos" con seguimiento

  my_orders() ahora tambien devuelve:
    - status_history: cada cambio de estado con su hora
      ([{ "status": "preparando", "at": "..." }, ...])
    - estimated_time: minutos estimados que cargo la cocina
    - sent_at / delivered_at: para pedidos viejos que no tienen historial
    - cadete_name: nombre del cadete asignado (solo el nombre, sin telefono)

  Sigue devolviendo solo pedidos del cliente que llama y solo campos seguros
  (sin datos de caja ni de otros clientes).
*/

DROP FUNCTION IF EXISTS public.my_orders();

CREATE FUNCTION public.my_orders()
RETURNS TABLE (
  id text,
  order_number integer,
  created_at timestamptz,
  status text,
  order_type text,
  payment_method text,
  total numeric,
  customer_address text,
  items jsonb,
  status_history jsonb,
  estimated_time integer,
  sent_at timestamptz,
  delivered_at timestamptz,
  cadete_name text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH mine AS (
    SELECT c.id, c.data, 1 AS priority FROM completed_orders c
    WHERE auth.uid() IS NOT NULL AND c.data->>'customerUserId' = auth.uid()::text
    UNION ALL
    SELECT o.id, o.data, 2 AS priority FROM orders o
    WHERE auth.uid() IS NOT NULL AND o.data->>'customerUserId' = auth.uid()::text
  ),
  dedup AS (
    SELECT DISTINCT ON (id) id, data FROM mine ORDER BY id, priority
  )
  SELECT
    d.id,
    (d.data->>'orderNumber')::integer,
    (d.data->>'createdAt')::timestamptz,
    d.data->>'status',
    d.data->>'orderType',
    d.data->>'paymentMethod',
    (d.data->>'total')::numeric,
    d.data->>'customerAddress',
    coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'productId', i->>'productId',
        'productName', i->>'productName',
        'quantity', (i->>'quantity')::integer,
        'subtotal', (i->>'subtotal')::numeric
      ))
      FROM jsonb_array_elements(coalesce(d.data->'items', '[]'::jsonb)) AS i
    ), '[]'::jsonb),
    coalesce((
      SELECT jsonb_agg(jsonb_build_object('status', h->>'status', 'at', h->>'at'))
      FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(d.data->'statusHistory') = 'array' THEN d.data->'statusHistory' ELSE '[]'::jsonb END
      ) AS h
    ), '[]'::jsonb),
    CASE WHEN d.data->>'estimatedTime' ~ '^[0-9]+$' THEN (d.data->>'estimatedTime')::integer END,
    (d.data->>'sentAt')::timestamptz,
    coalesce(d.data->>'rendidoAt', d.data->>'completedAt')::timestamptz,
    nullif(left(trim(d.data->>'cadeteName'), 60), '')
  FROM dedup d
  ORDER BY 3 DESC
  LIMIT 50;
$$;

-- Supabase da EXECUTE a anon por defecto: lo sacamos (sin sesion no hay nada que ver)
REVOKE ALL ON FUNCTION public.my_orders() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.my_orders() TO authenticated;
REVOKE ALL ON FUNCTION public.is_staff() FROM anon;
