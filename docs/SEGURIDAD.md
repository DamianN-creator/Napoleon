# Seguridad de la tienda online

## Lo que ya esta implementado

| Area | Medida |
|---|---|
| Acceso a datos | Solo el personal (tabla `staff_members`) accede a pedidos, caja, clientes, WhatsApp e imagenes. Cada cliente solo ve su propio perfil (`customer_profiles`, RLS por `auth.uid()`). |
| Historial de pedidos | Funcion `my_orders()`: devuelve solo pedidos del cliente logueado y solo campos seguros (sin cadetes, caja ni datos de otros). |
| Cuentas | Registro con email + contrasena (minimo 8, letras y numeros), confirmacion por email, recuperacion por link, "cerrar sesion en todos mis dispositivos". El mensaje de recuperacion no revela si un email esta registrado. |
| Sesiones | La sesion del cliente se guarda separada de la del personal. Una cuenta de cliente no puede entrar al panel interno. |
| Pedidos | El precio y el total se calculan siempre en el servidor (`create-online-order`), nunca se confia en el navegador. Limites de cantidad, tamano de textos y formato de telefono. |
| Base de datos | Restricciones de largo/formato en los datos del perfil. |
| Navegador | Encabezados de seguridad en `vercel.json`: HTTPS obligatorio (HSTS), CSP (solo se conecta a nuestro Supabase), prohibido mostrar el sitio dentro de un iframe ajeno (clickjacking), sin acceso a camara/micro/ubicacion. |

## Pagos con Mercado Pago (implementado: Checkout Pro)

Como funciona:
- La tienda ofrece "Tarjeta / Mercado Pago" solo si el secreto `MP_ACCESS_TOKEN` esta cargado y el cliente ingreso a su cuenta. Un solo pago (sin cuotas), sin Rapipago/Pago Facil.
- `create-online-order` calcula el total en el servidor, guarda el pedido en `online_payments` (no en `orders`) y crea la preferencia de pago (vence a los 30 minutos).
- `mercadopago-webhook` recibe el aviso, consulta el pago a la API de Mercado Pago y, si esta aprobado y cubre el total, crea el pedido en `orders` (recien ahi lo ve la cocina). Es idempotente.
- `mercadopago-refund`: reembolso total, solo superadmin, desde el detalle del pedido en Historial de ventas.
- Las ventas por Mercado Pago se muestran aparte en cierre de caja, historial e informe (no entran al efectivo del arqueo).

Puesta en marcha (los secretos los carga el dueno, nunca por chat ni en el repositorio):
```
npx supabase secrets set MP_ACCESS_TOKEN=<access token de prueba o produccion>
npx supabase secrets set MP_WEBHOOK_SECRET=<clave secreta de Webhooks del panel de Mercado Pago>
```
En el panel de Mercado Pago Developers > tu aplicacion > Webhooks: URL
`https://kumjakbtxykqhyoosrpa.supabase.co/functions/v1/mercadopago-webhook`, evento "Pagos".
Opcionales: `STORE_URL` (por defecto la tienda publicada) y `SUPERADMIN_EMAIL`.

## Pagos con tarjeta: reglas de seguridad

**Regla principal: los datos de la tarjeta nunca pasan por nuestro sistema.** Ni por el navegador de nuestra pagina, ni por Supabase, ni por la base de datos. Asi no hace falta certificar PCI DSS completo (quedamos en el nivel mas simple, SAQ A).

Opcion recomendada para Argentina: **Mercado Pago**.

1. **Checkout Pro** (lo mas seguro y simple): el cliente confirma el pedido, una Edge Function crea la "preferencia de pago" con el total calculado en el servidor, y el cliente paga en la pagina de Mercado Pago. Vuelve a la tienda al terminar.
2. **Card Payment Brick** (el cliente paga sin salir de la tienda): el formulario de tarjeta es un iframe de Mercado Pago; nosotros solo recibimos un token de un solo uso. Requiere agregar los dominios de Mercado Pago a la CSP de `vercel.json` (`script-src`, `frame-src`, `connect-src`).

En ambos casos:
- El pedido se marca como pagado **solo** cuando llega la notificacion (webhook) de Mercado Pago a una Edge Function, verificando su firma (`x-signature`) y consultando el pago a la API de Mercado Pago. Nunca por lo que diga el navegador.
- La Access Token de Mercado Pago vive solo como secreto de Supabase (`supabase secrets set`), nunca en el frontend ni en el repositorio.
- Guardar en el pedido solo el id del pago, el estado y, como mucho, los ultimos 4 digitos y la marca que devuelve Mercado Pago.
- Si se quiere "tarjeta guardada", usar los clientes/tarjetas de Mercado Pago (tokenizadas por ellos), nunca guardar numeros propios.

## Configuracion pendiente en Supabase (Authentication)

- [ ] **Antes de aplicar la migracion:** revisar Authentication -> Users. La migracion marca como personal a todas las cuentas existentes salvo las creadas desde la tienda (las que tienen telefono o `source = tienda` en sus datos de registro). Borrar cualquier cuenta desconocida.
- [ ] URL Configuration: agregar la URL de la tienda (con `/tienda` y el dominio de la tienda si existe) a Redirect URLs.
- [ ] Providers -> Email: dejar activado "Confirm email". Subir el largo minimo de contrasena a 8 y exigir letras y numeros.
- [ ] Attack Protection: activar "Leaked password protection" (rechaza contrasenas filtradas) y CAPTCHA (Cloudflare Turnstile) para registro e ingreso, contra bots.
- [ ] SMTP propio (Resend, Brevo, etc.): el servidor de correo incluido manda muy pocos emails por hora.
- [ ] Rate limits: revisar los limites de registro/ingreso por IP.
