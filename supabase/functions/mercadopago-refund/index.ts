import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

/*
  Devuelve el dinero de un pedido pagado con Mercado Pago.
  Solo lo puede usar el superadmin (se verifica su sesion en el servidor).
  Reintegra el total y marca el pedido como reembolsado.
*/

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const supabase = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
);

const MP_ACCESS_TOKEN = Deno.env.get("MP_ACCESS_TOKEN") ?? "";
const SUPERADMIN_EMAIL = (Deno.env.get("SUPERADMIN_EMAIL") ?? "damiannarese@gmail.com").toLowerCase();

function jsonResponse(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function isSuperAdmin(authHeader: string | null): Promise<boolean> {
  const token = authHeader?.replace(/^Bearer\s+/i, "").trim();
  if (!token) return false;
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user?.email) return false;
  return data.user.email.toLowerCase() === SUPERADMIN_EMAIL;
}

type OrderTable = "orders" | "completed_orders";

async function findOrder(orderId: string): Promise<{ table: OrderTable; data: Record<string, unknown> } | null> {
  for (const table of ["orders", "completed_orders"] as OrderTable[]) {
    const { data } = await supabase.from(table).select("data").eq("id", orderId).maybeSingle();
    if (data?.data) return { table, data: data.data as Record<string, unknown> };
  }
  return null;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "Metodo no soportado" }, 405);

  try {
    if (!(await isSuperAdmin(req.headers.get("Authorization")))) {
      return jsonResponse({ error: "Solo el superadmin puede hacer reembolsos" }, 403);
    }
    if (!MP_ACCESS_TOKEN) return jsonResponse({ error: "Mercado Pago no esta configurado" }, 400);

    const body = await req.json().catch(() => ({})) as { orderId?: unknown; keepSale?: unknown };
    const orderId = typeof body.orderId === "string" ? body.orderId : "";
    // Si el sistema va a quitar la venta despues del reembolso, no la tocamos aca
    // (evita que el aviso de este cambio la vuelva a mostrar en pantalla).
    const keepSale = body.keepSale !== false;
    if (!orderId || orderId.length > 120) return jsonResponse({ error: "Pedido invalido" }, 400);

    const found = await findOrder(orderId);
    if (!found) return jsonResponse({ error: "No se encontro el pedido" }, 404);

    const order = found.data;
    const mpPaymentId = typeof order.mpPaymentId === "string" ? order.mpPaymentId : "";
    if (order.paymentMethod !== "mercadopago" || !mpPaymentId) {
      return jsonResponse({ error: "Este pedido no se pago con Mercado Pago" }, 400);
    }
    if (order.paymentStatus === "reembolsado") {
      return jsonResponse({ error: "Este pedido ya fue reembolsado" }, 400);
    }

    const mpResponse = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(mpPaymentId)}/refunds`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${MP_ACCESS_TOKEN}`,
        "Content-Type": "application/json",
        // Si se aprieta dos veces, Mercado Pago hace un solo reembolso
        "X-Idempotency-Key": `refund-${orderId}`,
      },
      body: JSON.stringify({}),
    });
    const mpData = await mpResponse.json().catch(() => null) as { id?: number; message?: string } | null;

    if (!mpResponse.ok || !mpData?.id) {
      console.error("Mercado Pago refund error:", mpResponse.status, JSON.stringify(mpData));
      return jsonResponse({ error: "Mercado Pago no acepto el reembolso. Revisalo desde tu cuenta de Mercado Pago." }, 502);
    }

    const refundedAt = new Date().toISOString();
    const refundInfo = { paymentStatus: "reembolsado", refundedAt, mpRefundId: String(mpData.id) };

    // Guarda la marca en la base; el sistema tambien la aplica en pantalla al recibir la respuesta
    const { data: current } = keepSale
      ? await supabase.from(found.table).select("data").eq("id", orderId).maybeSingle()
      : { data: null };
    if (current?.data) {
      await supabase
        .from(found.table)
        .update({ data: { ...(current.data as Record<string, unknown>), ...refundInfo }, updated_at: refundedAt })
        .eq("id", orderId);
    }

    return jsonResponse({ ok: true, ...refundInfo }, 200);
  } catch (error) {
    console.error("Error processing refund:", error);
    return jsonResponse({ error: "Error interno del servidor" }, 500);
  }
});
