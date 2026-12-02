import React, { createContext, useContext, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';

const SUPERADMIN_EMAIL = import.meta.env.VITE_SUPERADMIN_EMAIL ?? 'damiannarese@gmail.com';

interface AuthContextType {
  session: Session | null;
  loading: boolean;
  isSuperAdmin: boolean;
  // false cuando la sesion pertenece a una cuenta de cliente de la tienda online
  isStaff: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [isStaff, setIsStaff] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      if (!session) setLoading(false);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
    });

    return () => subscription.unsubscribe();
  }, []);

  const userId = session?.user?.id;

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    setLoading(true);
    supabase.rpc('is_staff').then(({ data, error }) => {
      if (cancelled) return;
      // Si la funcion todavia no existe (migracion sin aplicar) no bloqueamos al personal:
      // la proteccion real de los datos la dan las politicas RLS.
      setIsStaff(error ? true : data === true);
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [userId]);

  const isSuperAdmin = Boolean(
    SUPERADMIN_EMAIL && session?.user?.email === SUPERADMIN_EMAIL
  );

  return <AuthContext.Provider value={{ session, loading, isSuperAdmin, isStaff }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
