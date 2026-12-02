/*
  # Completar email en fichas de clientes existentes

  Las fichas de `customers` creadas antes de que create-online-order cargara el
  email no lo tienen. Se completa con el email de la cuenta de la tienda cuyo
  perfil tiene el mismo telefono, solo si la ficha no tiene email (nunca pisa
  uno cargado por el personal).
*/

UPDATE customers c
SET data = c.data || jsonb_build_object('email', lower(u.email)),
    updated_at = now()
FROM customer_profiles p
JOIN auth.users u ON u.id = p.user_id
WHERE p.phone <> ''
  AND c.data->>'phone' = p.phone
  AND coalesce(c.data->>'email', '') = ''
  AND u.email IS NOT NULL;
