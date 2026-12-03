/*
  # Pagos online con Mercado Pago

  1. online_payments
     Un cobro iniciado desde la tienda. Mientras no se paga, el pedido vive aca
     (no en `orders`), asi la cocina nunca ve pedidos sin pagar. Cuando Mercado
     Pago confirma el pago, la funcion mercadopago-webhook crea el pedido real
     en `orders` y marca este registro como 'pagado'.
       - status: pendiente -> procesando -> pagado
         (un pago 'pendiente' cuyo expires_at ya paso se muestra como vencido)
       - order_draft: el pedido armado por el servidor (precios del servidor)
     Solo lo escriben las funciones (service role). El personal puede leerlo.

  2. my_orders() ahora tambien devuelve:
       - los cobros sin pagar del cliente (status 'pago_pendiente' con el link
         para pagar, o 'pago_vencido' durante 24 hs)
       - payment_status de cada pedido (aprobado / reembolsado)
*/

CREATE TABLE IF NOT EXISTS online_payments (
  id text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pendiente'
    CHECK (status IN ('pendiente', 'procesando', 'pagado')),
  order_draft jsonb NOT NULL,
  total numeric NOT NULL CHECK (total > 0),
  preference_id text,
  checkout_url text,
  order_id text,
  order_number integer,
  mp_payment_id text,
  last_payment_status text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS online_payments_user_idx ON online_payments (user_id, created_at DESC);

ALTER TABLE online_payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can view online payments" ON online_payments;
CREATE POLICY "Staff can view online payments"
  ON online_payments FOR SELECT
  TO authenticated
  USING (is_staff());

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
  cadete_name text,
  payment_status text,
  payment_url text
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
  ),
  real_orders AS (
    SELECT
      d.id,
      (d.data->>'orderNumber')::integer AS order_number,
      (d.data->>'createdAt')::timestamptz AS created_at,
      d.data->>'status' AS status,
      d.data->>'orderType' AS order_type,
      d.data->>'paymentMethod' AS payment_method,
      (d.data->>'total')::numeric AS total,
      d.data->>'customerAddress' AS customer_address,
      d.data->'items' AS raw_items,
      coalesce((
        SELECT jsonb_agg(jsonb_build_object('status', h->>'status', 'at', h->>'at'))
        FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(d.data->'statusHistory') = 'array' THEN d.data->'statusHistory' ELSE '[]'::jsonb END
        ) AS h
      ), '[]'::jsonb) AS status_history,
      CASE WHEN d.data->>'estimatedTime' ~ '^[0-9]+$' THEN (d.data->>'estimatedTime')::integer END AS estimated_time,
      (d.data->>'sentAt')::timestamptz AS sent_at,
      coalesce(d.data->>'rendidoAt', d.data->>'completedAt')::timestamptz AS delivered_at,
      nullif(left(trim(d.data->>'cadeteName'), 60), '') AS cadete_name,
      d.data->>'paymentStatus' AS payment_status,
      NULL::text AS payment_url
    FROM dedup d
  ),
  unpaid AS (
    SELECT
      p.id,
      NULL::integer,
      p.created_at,
      CASE WHEN p.expires_at > now() THEN 'pago_pendiente' ELSE 'pago_vencido' END,
      p.order_draft->>'orderType',
      'mercadopago',
      p.total,
      p.order_draft->>'customerAddress',
      p.order_draft->'items',
      '[]'::jsonb,
      NULL::integer,
      NULL::timestamptz,
      NULL::timestamptz,
      NULL::text,
      p.last_payment_status,
      CASE WHEN p.expires_at > now() THEN p.checkout_url END
    FROM online_payments p
    WHERE auth.uid() IS NOT NULL
      AND p.user_id = auth.uid()
      AND p.status = 'pendiente'
      AND p.created_at > now() - interval '24 hours'
  ),
  everything AS (
    SELECT * FROM real_orders
    UNION ALL
    SELECT * FROM unpaid
  )
  SELECT
    e.id,
    e.order_number,
    e.created_at,
    e.status,
    e.order_type,
    e.payment_method,
    e.total,
    e.customer_address,
    coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'productId', i->>'productId',
        'productName', i->>'productName',
        'quantity', (i->>'quantity')::integer,
        'subtotal', (i->>'subtotal')::numeric
      ))
      FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(e.raw_items) = 'array' THEN e.raw_items ELSE '[]'::jsonb END
      ) AS i
    ), '[]'::jsonb),
    e.status_history,
    e.estimated_time,
    e.sent_at,
    e.delivered_at,
    e.cadete_name,
    e.payment_status,
    e.payment_url
  FROM everything e
  ORDER BY 3 DESC
  LIMIT 50;
$$;

REVOKE ALL ON FUNCTION public.my_orders() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.my_orders() TO authenticated;
