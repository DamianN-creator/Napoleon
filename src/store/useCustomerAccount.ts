import { useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { storeSupabase } from '../lib/storeSupabase';

export interface CustomerProfile {
  name: string;
  phone: string;
  address: string;
  addressNotes: string;
  // Acepto recibir ofertas, promociones y novedades por email
  marketingOptIn: boolean;
}

export interface MyOrderItem {
  productId: string;
  productName: string;
  quantity: number;
  subtotal: number;
}

export interface MyOrder {
  id: string;
  // null mientras el pago con Mercado Pago no se aprueba (todavia no es un pedido)
  orderNumber: number | null;
  createdAt: string;
  status: string;
  orderType: 'delivery' | 'retiro' | string;
  paymentMethod: string;
  total: number;
  customerAddress: string | null;
  items: MyOrderItem[];
  statusHistory: { status: string; at: string }[];
  estimatedTime: number | null;
  sentAt: string | null;
  deliveredAt: string | null;
  cadeteName: string | null;
  // Mercado Pago: 'aprobado' / 'reembolsado' en pedidos; ultimo resultado ('rejected', ...) en pagos pendientes
  paymentStatus: string | null;
  // Link para completar el pago (solo pagos pendientes no vencidos)
  paymentUrl: string | null;
}

const EMPTY_PROFILE: CustomerProfile = { name: '', phone: '', address: '', addressNotes: '', marketingOptIn: false };

// Mismas reglas que las restricciones de la tabla customer_profiles
export const LIMITS = { name: 100, address: 200, addressNotes: 200 };
const PHONE_RE = /^[0-9+() -]{6,25}$/;

export function validateProfile(p: CustomerProfile): string | null {
  if (!p.name.trim()) return 'Completa tu nombre.';
  if (p.name.trim().length > LIMITS.name) return 'El nombre es demasiado largo.';
  if (!p.phone.trim()) return 'Completa tu telefono.';
  if (!PHONE_RE.test(p.phone.trim()) || p.phone.replace(/\D/g, '').length < 6) {
    return 'El telefono no es valido. Usa solo numeros (podes incluir codigo de area).';
  }
  if (!p.address.trim()) return 'Completa tu direccion de entrega.';
  if (p.address.trim().length > LIMITS.address) return 'La direccion es demasiado larga.';
  if (p.addressNotes.trim().length > LIMITS.addressNotes) return 'La referencia es demasiado larga.';
  return null;
}

export function isProfileComplete(p: CustomerProfile | null) {
  return Boolean(p && validateProfile(p) === null);
}

// Contrasena: minimo 8 caracteres, con letras y numeros
export function validatePassword(password: string): string | null {
  if (password.length < 8) return 'La contrasena tiene que tener al menos 8 caracteres.';
  if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) return 'La contrasena tiene que tener letras y numeros.';
  return null;
}

export function storeRedirectUrl() {
  // Vuelve a la tienda tanto en el dominio del sistema (/tienda) como en el dominio de la tienda
  const path = window.location.pathname.startsWith('/tienda') ? '/tienda' : '/';
  return `${window.location.origin}${path}`;
}

function profileFromMetadata(meta: Record<string, unknown>): CustomerProfile {
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  return {
    name: str(meta.name),
    phone: str(meta.phone),
    address: str(meta.address),
    addressNotes: str(meta.addressNotes),
    marketingOptIn: meta.marketingOptIn === true,
  };
}

export function useCustomerAccount() {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<CustomerProfile | null>(null);
  const [ready, setReady] = useState(false);
  const [recoveringPassword, setRecoveringPassword] = useState(false);
  const [orders, setOrders] = useState<MyOrder[] | null>(null);
  const [ordersError, setOrdersError] = useState<string | null>(null);

  useEffect(() => {
    storeSupabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      if (!data.session) setReady(true);
    });
    const { data: { subscription } } = storeSupabase.auth.onAuthStateChange((event, newSession) => {
      if (event === 'PASSWORD_RECOVERY') setRecoveringPassword(true);
      setSession(newSession);
      if (!newSession) {
        setProfile(null);
        setOrders(null);
        setReady(true);
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  const userId = session?.user?.id;

  const persistProfile = useCallback(async (uid: string, next: CustomerProfile) => {
    return storeSupabase.from('customer_profiles').upsert({
      user_id: uid,
      name: next.name.trim(),
      phone: next.phone.trim(),
      address: next.address.trim(),
      address_notes: next.addressNotes.trim(),
      marketing_opt_in: next.marketingOptIn,
      updated_at: new Date().toISOString(),
    });
  }, []);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    setReady(false);
    storeSupabase
      .from('customer_profiles')
      .select('name, phone, address, address_notes, marketing_opt_in')
      .eq('user_id', userId)
      .maybeSingle()
      .then(async ({ data }) => {
        if (cancelled) return;
        if (data) {
          setProfile({
            name: data.name,
            phone: data.phone,
            address: data.address,
            addressNotes: data.address_notes,
            marketingOptIn: data.marketing_opt_in === true,
          });
        } else {
          // Primer acceso: tomamos lo que cargo al registrarse y lo guardamos en su perfil
          const fromSignup = profileFromMetadata(session?.user?.user_metadata ?? {});
          setProfile({ ...EMPTY_PROFILE, ...fromSignup });
          if (isProfileComplete(fromSignup)) await persistProfile(userId, fromSignup);
        }
        setReady(true);
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const saveProfile = useCallback(async (next: CustomerProfile) => {
    if (!userId) return { error: 'No hay sesion iniciada' };
    const invalid = validateProfile(next);
    if (invalid) return { error: invalid };
    const { error } = await persistProfile(userId, next);
    if (error) return { error: 'No pudimos guardar tus datos. Intenta de nuevo.' };
    setProfile(next);
    return { error: null };
  }, [userId, persistProfile]);

  const loadOrders = useCallback(async () => {
    if (!userId) return;
    setOrdersError(null);
    const { data, error } = await storeSupabase.rpc('my_orders');
    if (error) {
      setOrdersError('No pudimos cargar tus pedidos. Intenta de nuevo.');
      return;
    }
    setOrders((data || []).map((row: Record<string, unknown>) => ({
      id: row.id as string,
      orderNumber: (row.order_number as number | null) ?? null,
      createdAt: row.created_at as string,
      status: row.status as string,
      orderType: row.order_type as string,
      paymentMethod: row.payment_method as string,
      total: Number(row.total),
      customerAddress: (row.customer_address as string) ?? null,
      items: (row.items as MyOrderItem[]) ?? [],
      statusHistory: (row.status_history as { status: string; at: string }[]) ?? [],
      estimatedTime: (row.estimated_time as number | null) ?? null,
      sentAt: (row.sent_at as string | null) ?? null,
      deliveredAt: (row.delivered_at as string | null) ?? null,
      cadeteName: (row.cadete_name as string | null) ?? null,
      paymentStatus: (row.payment_status as string | null) ?? null,
      paymentUrl: (row.payment_url as string | null) ?? null,
    })));
  }, [userId]);

  const signIn = (email: string, password: string) =>
    storeSupabase.auth.signInWithPassword({ email: email.trim(), password });

  const signUp = (email: string, password: string, data: CustomerProfile) =>
    storeSupabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: {
          source: 'tienda',
          name: data.name.trim(),
          phone: data.phone.trim(),
          address: data.address.trim(),
          addressNotes: data.addressNotes.trim(),
          marketingOptIn: data.marketingOptIn,
        },
        emailRedirectTo: storeRedirectUrl(),
      },
    });

  const sendPasswordReset = (email: string) =>
    storeSupabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: storeRedirectUrl() });

  const updatePassword = async (password: string) => {
    const result = await storeSupabase.auth.updateUser({ password });
    if (!result.error) setRecoveringPassword(false);
    return result;
  };

  // scope 'local': cierra la sesion en este dispositivo
  const signOut = () => storeSupabase.auth.signOut({ scope: 'local' });
  // Cierra la sesion en todos los dispositivos (por si perdio el celular, etc.)
  const signOutEverywhere = () => storeSupabase.auth.signOut({ scope: 'global' });

  return {
    session,
    email: session?.user?.email ?? null,
    profile,
    profileComplete: isProfileComplete(profile),
    ready,
    recoveringPassword,
    orders,
    ordersError,
    loadOrders,
    saveProfile,
    signIn,
    signUp,
    sendPasswordReset,
    updatePassword,
    signOut,
    signOutEverywhere,
  };
}

export type CustomerAccount = ReturnType<typeof useCustomerAccount>;
