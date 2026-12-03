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

async function isShopOpen(): Promise<boolean> {
  const { data, error } = await supabase.from('cash_shifts').select('data');
  if (error || !data) return false;
  return data.some(row => (row.data as { status?: string } | null)?.status === 'open');
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  const open = await isShopOpen();

  // La tienda ofrece pagar con Mercado Pago solo si la clave esta cargada en el servidor
  const mercadoPago = Boolean(Deno.env.get("MP_ACCESS_TOKEN"));

  // Categorias creadas desde el sistema (solo id y nombre)
  const { data: categoriesRow } = await supabase
    .from('app_settings')
    .select('value')
    .eq('key', 'productCategories')
    .maybeSingle();
  const categories = Array.isArray(categoriesRow?.value)
    ? (categoriesRow.value as { id?: unknown; label?: unknown; hidden?: unknown }[])
      .filter(c => typeof c?.id === 'string' && typeof c?.label === 'string')
      .map(c => ({ id: c.id as string, label: (c.label as string).slice(0, 40), hidden: c.hidden === true }))
    : [];

  return new Response(JSON.stringify({ open, mercadoPago, categories }), {
    status: 200,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
});
