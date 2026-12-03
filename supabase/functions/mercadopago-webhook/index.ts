import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

/*
  Recibe los avisos de Mercado Pago.

  Nunca confia en lo que dice el aviso: con el id del pago le pregunta a la API
  de Mercado Pago (con nuestra clave) el estado real y el monto. Si el pago esta
  aprobado y cubre el total, crea el pedido en `orders` (recien ahi lo ve la
  cocina). Es idempotente: si el mismo aviso llega varias veces, el pedido se
  crea una sola vez.

  Si MP_WEBHOOK_SECRET esta configurado, ademas verifica la firma x-signature.
*/

const supabase = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
);

const MP_ACCESS_TOKEN = Deno.env.get("MP_ACCESS_TOKEN") ?? "";
const MP_WEBHOOK_SECRET = Deno.env.get("MP_WEBHOOK_SECRET") ?? "";

function reply(status: number, message = "ok") {
  return new Response(message, { status });
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(signature)).map(b => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Firma de Mercado Pago: x-signature = "ts=...,v1=..." sobre
// "id:<data.id>;request-id:<x-request-id>;ts:<ts>;"
async function hasValidSignature(req: Request, dataId: string): Promise<boolean> {
  const header = req.headers.get("x-signature") ?? "";
  const requestId = req.headers.get("x-request-id") ?? "";
  const parts = Object.fromEntries(
    header.split(",").map(p => p.split("=").map(s => s.trim())).filter(p => p.length === 2),
  ) as Record<string, string>;
  if (!parts.ts || !parts.v1) return false;

  const id = /^[a-z0-9]+$/i.test(dataId) ? dataId.toLowerCase() : dataId;
  let manifest = `id:${id};`;
  if (requestId) manifest += `request-id:${requestId};`;
  manifest += `ts:${parts.ts};`;

  const expected = await hmacSha256Hex(MP_WEBHOOK_SECRET, manifest);
  return safeEqual(expected, parts.v1.toLowerCase());
}

async function getNextOrderNumber(): Promise<number> {
  const { data } = await supabase
    .from("app_settings")
    .select("value")
    .eq("key", "currentOrderNumber")
    .maybeSingle();

  const current = typeof data?.value === "number" ? data.value : 1;

  await supabase.from("app_settings").upsert({
    key: "currentOrderNumber",
    value: current + 1,
    updated_at: new Date().toISOString(),
  });

  return current;
}

interface MpPayment {
  id: number;
  status: string;
  status_detail?: string;
  external_reference?: string;
  transaction_amount?: number;
  currency_id?: string;
  date_approved?: string;
}

async function fetchPayment(paymentId: string): Promise<MpPayment | null> {
  const res = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(paymentId)}`, {
    headers: { Authorization: `Bearer ${MP_ACCESS_TOKEN}` },
  });
  if (!res.ok) {
    console.error("Mercado Pago payment lookup failed:", res.status, await res.text().catch(() => ""));
    return null;
  }
  return await res.json() as MpPayment;
}

async function handlePayment(mpPaymentId: string): Promise<Response> {
  const payment = await fetchPayment(mpPaymentId);
  // Si Mercado Pago no responde, devolvemos error para que reintente el aviso
  if (!payment) return reply(502, "payment lookup failed");

  const reference = payment.external_reference ?? "";
  if (!reference.startsWith("pay-")) return reply(200, "ignored");

  const { data: row } = await supabase
    .from("online_payments")
    .select("id, status, total, order_draft, order_id")
    .eq("id", reference)
    .maybeSingle();
  if (!row) return reply(200, "unknown reference");

  if (payment.status !== "approved") {
    if (row.status === "pendiente") {
      await supabase
        .from("online_payments")
        .update({ last_payment_status: payment.status, mp_payment_id: String(payment.id), updated_at: new Date().toISOString() })
        .eq("id", row.id);
    }
    return reply(200, "not approved");
  }

  const paidAmount = Number(payment.transaction_amount ?? 0);
  if (payment.currency_id !== "ARS" || paidAmount + 0.01 < Number(row.total)) {
    console.error("Payment amount mismatch", { reference, paidAmount, expected: row.total, currency: payment.currency_id });
    await supabase
      .from("online_payments")
      .update({ last_payment_status: "monto_incorrecto", mp_payment_id: String(payment.id), updated_at: new Date().toISOString() })
      .eq("id", row.id);
    return reply(200, "amount mismatch");
  }

  // Toma el cobro de forma atomica: solo un aviso puede pasar de 'pendiente' a 'procesando'
  const { data: claimed } = await supabase
    .from("online_payments")
    .update({ status: "procesando", updated_at: new Date().toISOString() })
    .eq("id", row.id)
    .eq("status", "pendiente")
    .select("id");
  if (!claimed || claimed.length === 0) return reply(200, "already processed");

  const now = new Date().toISOString();
  const orderNumber = await getNextOrderNumber();
  const orderId = `order-online-${Date.now()}-${crypto.randomUUID().slice(0, 7)}`;
  const order = {
    ...(row.order_draft as Record<string, unknown>),
    id: orderId,
    orderNumber,
    createdAt: now,
    updatedAt: now,
    paymentMethod: "mercadopago",
    paymentStatus: "aprobado",
    mpPaymentId: String(payment.id),
    paidAt: payment.date_approved ?? now,
    status: "pendiente",
    statusHistory: [{ status: "pendiente", at: now }],
  };

  const { error: orderError } = await supabase.from("orders").insert({ id: orderId, data: order, updated_at: now });
  if (orderError) {
    console.error("Error creating paid order:", orderError);
    // Lo devolvemos a pendiente para que el proximo aviso lo reintente
    await supabase.from("online_payments").update({ status: "pendiente", updated_at: now }).eq("id", row.id);
    return reply(500, "order insert failed");
  }

  await supabase
    .from("online_payments")
    .update({
      status: "pagado",
      order_id: orderId,
      order_number: orderNumber,
      mp_payment_id: String(payment.id),
      last_payment_status: "approved",
      updated_at: now,
    })
    .eq("id", row.id);

  return reply(200, "order created");
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return reply(405, "method not allowed");
  if (!MP_ACCESS_TOKEN) return reply(503, "not configured");

  try {
    const url = new URL(req.url);
    const body = await req.json().catch(() => ({})) as { type?: string; action?: string; data?: { id?: string | number } };

    const type = url.searchParams.get("type") ?? url.searchParams.get("topic") ?? body.type ?? "";
    const dataId = String(url.searchParams.get("data.id") ?? url.searchParams.get("id") ?? body.data?.id ?? "");

    if (type !== "payment" || !/^[0-9]{1,30}$/.test(dataId)) return reply(200, "ignored");

    if (MP_WEBHOOK_SECRET && req.headers.get("x-signature")) {
      if (!(await hasValidSignature(req, dataId))) {
        console.warn("Invalid Mercado Pago signature", { dataId });
        return reply(401, "invalid signature");
      }
    }

    return await handlePayment(dataId);
  } catch (error) {
    console.error("Error processing Mercado Pago notification:", error);
    return reply(500, "error");
  }
});
