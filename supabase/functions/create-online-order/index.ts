import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const supabase = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
);

interface Product {
  id: string;
  name: string;
  price: number;
  available: boolean;
  publishedOnline?: boolean;
}

interface Customer {
  id: string;
  name: string;
  phone: string;
  address?: string;
  email?: string;
  createdAt: string;
  totalSpent: number;
  orderCount: number;
  orderHistory: string[];
}

interface OnlineOrderItemInput {
  productId: string;
  quantity: number;
  notes?: string;
}

interface OnlineOrderRequest {
  customerName: string;
  customerPhone: string;
  customerAddress?: string;
  orderType: 'delivery' | 'retiro';
  paymentMethod: 'efectivo' | 'transferencia' | 'mercadopago';
  cashAmount?: number;
  notes?: string;
  items: OnlineOrderItemInput[];
}

function jsonResponse(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// Limites para que nadie pueda mandar pedidos gigantes o textos enormes
const MAX_ITEMS = 30;
const MAX_QUANTITY_PER_ITEM = 50;
const MAX_NAME = 100;
const MAX_ADDRESS = 400;
const MAX_NOTES = 500;
const MAX_CASH = 10_000_000;
const PHONE_RE = /^[0-9+() -]{6,25}$/;

function validateRequest(body: unknown): { ok: true; value: OnlineOrderRequest } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Cuerpo de la solicitud invalido' };
  const b = body as Record<string, unknown>;

  const customerName = typeof b.customerName === 'string' ? b.customerName.trim() : '';
  const customerPhone = typeof b.customerPhone === 'string' ? b.customerPhone.trim() : '';
  if (!customerName) return { ok: false, error: 'Falta el nombre del cliente' };
  if (!customerPhone) return { ok: false, error: 'Falta el telefono del cliente' };
  if (customerName.length > MAX_NAME) return { ok: false, error: 'El nombre es demasiado largo' };
  if (!PHONE_RE.test(customerPhone)) return { ok: false, error: 'El telefono no es valido' };

  const orderType = b.orderType;
  if (orderType !== 'delivery' && orderType !== 'retiro') {
    return { ok: false, error: 'Tipo de pedido invalido' };
  }

  const customerAddress = typeof b.customerAddress === 'string' ? b.customerAddress.trim() : '';
  if (orderType === 'delivery' && !customerAddress) {
    return { ok: false, error: 'Falta la direccion de entrega' };
  }
  if (customerAddress.length > MAX_ADDRESS) return { ok: false, error: 'La direccion es demasiado larga' };

  const paymentMethod = b.paymentMethod;
  if (paymentMethod !== 'efectivo' && paymentMethod !== 'transferencia' && paymentMethod !== 'mercadopago') {
    return { ok: false, error: 'Metodo de pago invalido' };
  }

  let cashAmount: number | undefined;
  if (paymentMethod === 'efectivo') {
    cashAmount = typeof b.cashAmount === 'number' ? b.cashAmount : NaN;
    if (!Number.isFinite(cashAmount) || cashAmount <= 0 || cashAmount > MAX_CASH) {
      return { ok: false, error: 'Falta indicar con cuanto se paga' };
    }
  }

  if (!Array.isArray(b.items) || b.items.length === 0) {
    return { ok: false, error: 'El carrito esta vacio' };
  }
  if (b.items.length > MAX_ITEMS) return { ok: false, error: 'El pedido tiene demasiados productos' };

  const notes = typeof b.notes === 'string' ? b.notes.trim() : '';
  if (notes.length > MAX_NOTES) return { ok: false, error: 'Las notas son demasiado largas' };

  const items: OnlineOrderItemInput[] = [];
  for (const raw of b.items) {
    if (!raw || typeof raw !== 'object') return { ok: false, error: 'Item de pedido invalido' };
    const item = raw as Record<string, unknown>;
    const productId = typeof item.productId === 'string' ? item.productId : '';
    const quantity = typeof item.quantity === 'number' ? item.quantity : NaN;
    if (!productId || productId.length > 100 || !Number.isInteger(quantity) || quantity <= 0 || quantity > MAX_QUANTITY_PER_ITEM) {
      return { ok: false, error: 'Item de pedido invalido' };
    }
    items.push({
      productId,
      quantity,
      notes: typeof item.notes === 'string' ? item.notes.trim().slice(0, MAX_NOTES) || undefined : undefined,
    });
  }

  return {
    ok: true,
    value: {
      customerName,
      customerPhone,
      customerAddress: orderType === 'delivery' ? customerAddress : undefined,
      orderType,
      paymentMethod,
      cashAmount,
      notes: notes || undefined,
      items,
    },
  };
}

async function isShopOpen(): Promise<boolean> {
  const { data, error } = await supabase.from('cash_shifts').select('data');
  if (error || !data) return false;
  return data.some(row => (row.data as { status?: string } | null)?.status === 'open');
}

async function fetchProductsById(ids: string[]): Promise<Map<string, Product>> {
  const { data, error } = await supabase.from('products').select('id, data');
  const map = new Map<string, Product>();
  if (error || !data) return map;
  for (const row of data) {
    const product = row.data as Product;
    if (product && ids.includes(row.id as string)) {
      map.set(row.id as string, product);
    }
  }
  return map;
}

async function findOrCreateCustomer(name: string, phone: string, address?: string, email?: string): Promise<string> {
  const { data: existing } = await supabase.from('customers').select('id, data');
  const match = existing?.find(row => (row.data as Customer)?.phone === phone);
  if (match) {
    // Si el cliente compra con su cuenta y la ficha no tiene email, se lo agregamos.
    // Si el personal ya cargo uno, no lo pisamos.
    const current = match.data as Customer;
    if (email && !current.email) {
      await supabase
        .from('customers')
        .update({ data: { ...current, email }, updated_at: new Date().toISOString() })
        .eq('id', match.id);
    }
    return match.id as string;
  }

  const now = new Date().toISOString();
  const customerId = `customer-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const customer: Customer = {
    id: customerId,
    name,
    phone,
    address,
    email,
    createdAt: now,
    totalSpent: 0,
    orderCount: 0,
    orderHistory: [],
  };
  await supabase.from('customers').insert({ id: customerId, data: customer, updated_at: now });
  return customerId;
}

async function getNextOrderNumber(): Promise<number> {
  const { data } = await supabase
    .from('app_settings')
    .select('value')
    .eq('key', 'currentOrderNumber')
    .maybeSingle();

  const current = typeof data?.value === 'number' ? data.value : 1;

  await supabase.from('app_settings').upsert({
    key: 'currentOrderNumber',
    value: current + 1,
    updated_at: new Date().toISOString(),
  });

  return current;
}

interface CustomerAccount {
  userId: string;
  email?: string;
}

// Si el pedido viene de un cliente logueado en la tienda, devuelve su usuario y email.
// Con la anon key (cliente sin cuenta) getUser falla y el pedido queda como invitado.
async function getCustomerAccount(authHeader: string | null): Promise<CustomerAccount | undefined> {
  const token = authHeader?.replace(/^Bearer\s+/i, '').trim();
  if (!token) return undefined;
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) return undefined;
  return { userId: data.user.id, email: data.user.email?.toLowerCase() || undefined };
}

const MP_ACCESS_TOKEN = Deno.env.get("MP_ACCESS_TOKEN") ?? "";
const STORE_URL = Deno.env.get("STORE_URL") ?? "https://napoleon-two.vercel.app/tienda";
const PAYMENT_WINDOW_MINUTES = 30;

// Mercado Pago pide fechas con zona horaria; usamos la de Argentina (-03:00)
function toArgentinaIso(date: Date): string {
  return new Date(date.getTime() - 3 * 60 * 60 * 1000).toISOString().replace('Z', '-03:00');
}

// A donde vuelve el cliente despues de pagar: la misma tienda desde la que compro
// (si es la publicada o una de prueba local), si no la tienda publicada.
function storeUrlFor(origin: string | null): string {
  if (origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return `${origin}/tienda`;
  return STORE_URL;
}

interface OrderItemOut {
  id: string;
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
  notes?: string;
}

// Pago con Mercado Pago: el pedido queda guardado aparte (online_payments) y recien
// entra a la cocina cuando mercadopago-webhook confirma el pago.
async function startMercadoPagoCheckout(
  req: OnlineOrderRequest,
  account: CustomerAccount,
  orderItems: OrderItemOut[],
  total: number,
  origin: string | null,
): Promise<Response> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + PAYMENT_WINDOW_MINUTES * 60 * 1000);
  const paymentId = `pay-${now.getTime()}-${crypto.randomUUID().slice(0, 8)}`;
  const storeUrl = storeUrlFor(origin);

  const orderDraft = {
    customerName: req.customerName,
    customerPhone: req.customerPhone,
    customerAddress: req.customerAddress,
    notes: req.notes,
    orderType: req.orderType,
    channel: 'online',
    customerUserId: account.userId,
    items: orderItems,
    total,
    paymentMethod: 'mercadopago',
  };

  const { error: insertError } = await supabase.from('online_payments').insert({
    id: paymentId,
    user_id: account.userId,
    order_draft: orderDraft,
    total,
    expires_at: expiresAt.toISOString(),
  });
  if (insertError) {
    console.error('Error creating online payment:', insertError);
    return jsonResponse({ error: 'No pudimos iniciar el pago. Intenta de nuevo.' }, 500);
  }

  const preference = {
    items: orderItems.map(item => ({
      id: item.productId,
      title: item.productName.slice(0, 250),
      quantity: item.quantity,
      unit_price: item.unitPrice,
      currency_id: 'ARS',
    })),
    payer: { name: req.customerName, email: account.email },
    external_reference: paymentId,
    notification_url: `${Deno.env.get("SUPABASE_URL")}/functions/v1/mercadopago-webhook`,
    back_urls: {
      success: `${storeUrl}?pago=aprobado`,
      failure: `${storeUrl}?pago=rechazado`,
      pending: `${storeUrl}?pago=pendiente`,
    },
    // Volver solo a la tienda al aprobarse (Mercado Pago no lo permite hacia localhost)
    ...(storeUrl.startsWith('https://') ? { auto_return: 'approved' } : {}),
    // Solo pagos que se aprueban o rechazan en el momento (nada de efectivo en Rapipago/Pago Facil)
    binary_mode: true,
    payment_methods: {
      installments: 1,
      excluded_payment_types: [{ id: 'ticket' }, { id: 'atm' }],
    },
    expires: true,
    expiration_date_from: toArgentinaIso(now),
    expiration_date_to: toArgentinaIso(expiresAt),
    statement_descriptor: 'NAPOLEON PIZZERIA',
  };

  const mpResponse = await fetch('https://api.mercadopago.com/checkout/preferences', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${MP_ACCESS_TOKEN}`,
      'Content-Type': 'application/json',
      'X-Idempotency-Key': paymentId,
    },
    body: JSON.stringify(preference),
  });
  const mpData = await mpResponse.json().catch(() => null) as { id?: string; init_point?: string } | null;

  if (!mpResponse.ok || !mpData?.id || !mpData.init_point) {
    console.error('Mercado Pago preference error:', mpResponse.status, JSON.stringify(mpData));
    await supabase.from('online_payments').delete().eq('id', paymentId);
    return jsonResponse({ error: 'No pudimos conectar con Mercado Pago. Intenta de nuevo o elegi otro medio de pago.' }, 502);
  }

  await supabase
    .from('online_payments')
    .update({ preference_id: mpData.id, checkout_url: mpData.init_point, updated_at: new Date().toISOString() })
    .eq('id', paymentId);

  return jsonResponse({ paymentId, checkoutUrl: mpData.init_point, total }, 200);
}

async function handleCreateOrder(req: OnlineOrderRequest, account: CustomerAccount | undefined, origin: string | null): Promise<Response> {
  const customerUserId = account?.userId;

  if (req.paymentMethod === 'mercadopago') {
    if (!MP_ACCESS_TOKEN) {
      return jsonResponse({ error: 'El pago con Mercado Pago todavia no esta disponible.' }, 400);
    }
    if (!account?.email) {
      return jsonResponse({ error: 'Ingresa a tu cuenta para pagar con Mercado Pago.' }, 401);
    }
  }

  if (!(await isShopOpen())) {
    return jsonResponse({ error: 'El local esta cerrado en este momento. Intenta mas tarde.' }, 400);
  }

  const productIds = [...new Set(req.items.map(i => i.productId))];
  const products = await fetchProductsById(productIds);

  const orderItems = [];
  let total = 0;
  for (const [index, item] of req.items.entries()) {
    const product = products.get(item.productId);
    if (!product || product.available === false || product.publishedOnline !== true || typeof product.price !== 'number') {
      return jsonResponse({ error: `El producto seleccionado ya no esta disponible` }, 400);
    }
    const subtotal = product.price * item.quantity;
    total += subtotal;
    orderItems.push({
      id: `item-${Date.now()}-${index}`,
      productId: product.id,
      productName: product.name,
      quantity: item.quantity,
      unitPrice: product.price,
      subtotal,
      notes: item.notes,
      extras: [],
      removedIngredients: [],
    });
  }

  if (req.paymentMethod === 'efectivo' && (req.cashAmount === undefined || req.cashAmount < total)) {
    return jsonResponse({ error: 'El monto en efectivo es menor al total del pedido' }, 400);
  }

  const changeAmount = req.paymentMethod === 'efectivo' && req.cashAmount! > total
    ? req.cashAmount! - total
    : undefined;

  await findOrCreateCustomer(req.customerName, req.customerPhone, req.customerAddress, account?.email);

  if (req.paymentMethod === 'mercadopago') {
    return await startMercadoPagoCheckout(req, account!, orderItems, total, origin);
  }

  const orderNumber = await getNextOrderNumber();
  const now = new Date().toISOString();
  const orderId = `order-online-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

  const order = {
    id: orderId,
    orderNumber,
    createdAt: now,
    updatedAt: now,
    customerName: req.customerName,
    customerPhone: req.customerPhone,
    customerAddress: req.customerAddress,
    notes: req.notes,
    orderType: req.orderType,
    channel: 'online',
    customerUserId,
    items: orderItems,
    total,
    paymentMethod: req.paymentMethod,
    cashAmount: req.paymentMethod === 'efectivo' ? req.cashAmount : undefined,
    changeAmount,
    status: 'pendiente',
    statusHistory: [{ status: 'pendiente', at: now }],
  };

  const { error } = await supabase.from('orders').insert({ id: orderId, data: order, updated_at: now });
  if (error) {
    console.error('Error creating online order:', error);
    return jsonResponse({ error: 'No se pudo crear el pedido' }, 500);
  }

  return jsonResponse({ orderId, orderNumber, total, changeAmount }, 200);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: 'Metodo no soportado' }, 404);
  }

  try {
    const body = await req.json();
    const validation = validateRequest(body);
    if (!validation.ok) {
      return jsonResponse({ error: validation.error }, 400);
    }
    const account = await getCustomerAccount(req.headers.get('Authorization'));
    return await handleCreateOrder(validation.value, account, req.headers.get('Origin'));
  } catch (error) {
    console.error('Error processing online order request:', error);
    return jsonResponse({ error: 'Error interno del servidor' }, 500);
  }
});
