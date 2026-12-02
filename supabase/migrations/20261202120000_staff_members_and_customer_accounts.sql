/*
  # Staff allowlist + customer accounts for the online store

  1. Problem
    Every app table had `FOR ALL TO authenticated USING (true)`, so ANY
    Supabase Auth user had full access to the business data. Public signups
    are enabled (needed now that store customers create their own accounts),
    so a customer account would have been able to read/modify orders,
    customers, cash shifts, etc.

  2. Changes
    - `staff_members`: allowlist of auth users that are staff. Seeded with
      the auth users that exist when this migration runs, EXCEPT accounts
      created from the online store (they carry `source = 'tienda'` or a
      `phone` in their signup metadata). New staff accounts are added by
      scripts/create-staff-user.mjs.
    - `is_staff()`: SECURITY DEFINER helper used by the policies.
    - All staff policies now require `is_staff()` instead of `true`.
    - `customer_profiles`: one row per store customer (auth user), readable
      and writable only by its owner (and readable by staff).
*/

CREATE TABLE IF NOT EXISTS staff_members (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE staff_members ENABLE ROW LEVEL SECURITY;
-- No policies: only the service role (and SECURITY DEFINER functions) can touch it.

INSERT INTO staff_members (user_id)
SELECT id FROM auth.users
WHERE coalesce(raw_user_meta_data->>'source', '') <> 'tienda'
  AND coalesce(raw_user_meta_data->>'phone', '') = ''
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.is_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM staff_members WHERE user_id = auth.uid());
$$;

REVOKE ALL ON FUNCTION public.is_staff() FROM public;
GRANT EXECUTE ON FUNCTION public.is_staff() TO authenticated;

-- Replace the permissive staff policies with staff-only ones
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT * FROM (VALUES
      ('products', 'Authenticated users can manage products'),
      ('orders', 'Authenticated users can manage orders'),
      ('customers', 'Authenticated users can manage customers'),
      ('cadetes', 'Authenticated users can manage cadetes'),
      ('daily_reports', 'Authenticated users can manage daily reports'),
      ('cash_shifts', 'Authenticated users can manage cash shifts'),
      ('completed_orders', 'Authenticated users can manage completed orders'),
      ('raw_materials', 'Authenticated users can manage raw materials'),
      ('stock_movements', 'Authenticated users can manage stock movements'),
      ('sub_products', 'Authenticated users can manage sub products'),
      ('extras', 'Authenticated users can manage extras'),
      ('app_settings', 'Authenticated users can manage app settings'),
      ('whatsapp_config', 'Authenticated users can manage whatsapp config'),
      ('whatsapp_conversations', 'Authenticated users can manage conversations')
    ) AS v(tbl, old_policy)
  LOOP
    IF to_regclass('public.' || t.tbl) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t.old_policy, t.tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'Staff can manage ' || t.tbl, t.tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.is_staff()) WITH CHECK (public.is_staff())',
      'Staff can manage ' || t.tbl, t.tbl
    );
  END LOOP;

  -- Read-only staff tables
  FOR t IN
    SELECT * FROM (VALUES
      ('whatsapp_messages', 'Authenticated users can view messages'),
      ('whatsapp_orders', 'Authenticated users can view whatsapp orders')
    ) AS v(tbl, old_policy)
  LOOP
    IF to_regclass('public.' || t.tbl) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t.old_policy, t.tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'Staff can view ' || t.tbl, t.tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_staff())',
      'Staff can view ' || t.tbl, t.tbl
    );
  END LOOP;
END $$;

-- Product images: only staff can upload/replace/delete (public read stays)
DROP POLICY IF EXISTS "Authenticated users can manage product images" ON storage.objects;
DROP POLICY IF EXISTS "Staff can manage product images" ON storage.objects;
CREATE POLICY "Staff can manage product images"
  ON storage.objects FOR ALL
  TO authenticated
  USING (bucket_id = 'product-images' AND public.is_staff())
  WITH CHECK (bucket_id = 'product-images' AND public.is_staff());

-- Logged-in customers still need to see the public catalog (same rule as anon)
DROP POLICY IF EXISTS "Customers can view published products" ON products;
CREATE POLICY "Customers can view published products"
  ON products FOR SELECT
  TO authenticated
  USING (
    (data->>'available')::boolean = true
    AND (data->>'publishedOnline')::boolean = true
  );

-- Customer profiles
CREATE TABLE IF NOT EXISTS customer_profiles (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  address_notes text NOT NULL DEFAULT '',
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  CONSTRAINT customer_profiles_name_len CHECK (char_length(name) <= 100),
  CONSTRAINT customer_profiles_phone_format CHECK (phone = '' OR phone ~ '^[0-9+() -]{6,25}

ALTER TABLE customer_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Customers can read own profile" ON customer_profiles;
CREATE POLICY "Customers can read own profile"
  ON customer_profiles FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR public.is_staff());

DROP POLICY IF EXISTS "Customers can create own profile" ON customer_profiles;
CREATE POLICY "Customers can create own profile"
  ON customer_profiles FOR INSERT
  TO authenticated
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Customers can update own profile" ON customer_profiles;
CREATE POLICY "Customers can update own profile"
  ON customer_profiles FOR UPDATE
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());
),
  CONSTRAINT customer_profiles_address_len CHECK (char_length(address) <= 200),
  CONSTRAINT customer_profiles_address_notes_len CHECK (char_length(address_notes) <= 200)
);

ALTER TABLE customer_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Customers can read own profile" ON customer_profiles;
CREATE POLICY "Customers can read own profile"
  ON customer_profiles FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR public.is_staff());

DROP POLICY IF EXISTS "Customers can create own profile" ON customer_profiles;
CREATE POLICY "Customers can create own profile"
  ON customer_profiles FOR INSERT
  TO authenticated
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Customers can update own profile" ON customer_profiles;
CREATE POLICY "Customers can update own profile"
  ON customer_profiles FOR UPDATE
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- "Mis pedidos": historial del cliente logueado.
-- Devuelve solo campos seguros (sin datos de cadetes ni de caja) y solo pedidos
-- del usuario que llama. Los pedidos de turnos ya cerrados viven en completed_orders.
CREATE OR REPLACE FUNCTION public.my_orders()
RETURNS TABLE (
  id text,
  order_number integer,
  created_at timestamptz,
  status text,
  order_type text,
  payment_method text,
  total numeric,
  customer_address text,
  items jsonb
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
    ), '[]'::jsonb)
  FROM dedup d
  ORDER BY 3 DESC
  LIMIT 50;
$$;

REVOKE ALL ON FUNCTION public.my_orders() FROM public;
GRANT EXECUTE ON FUNCTION public.my_orders() TO authenticated;
