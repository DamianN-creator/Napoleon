import { createClient } from '@supabase/supabase-js';

// Cliente separado para la tienda online: guarda la sesion del cliente con otra clave,
// asi no se mezcla con la sesion del personal si se usa el mismo navegador.
export const storeSupabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,
  { auth: { storageKey: 'napoleon-tienda-auth' } }
);
