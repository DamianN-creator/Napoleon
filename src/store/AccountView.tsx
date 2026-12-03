import { useEffect, useState } from 'react';
import { Check, ChevronDown, ClipboardList, CreditCard, LogOut, Mail, RefreshCw, RotateCcw, ShieldCheck, User } from 'lucide-react';
import OrderTracker, { isActiveOrder } from './OrderTracker';
import {
  LIMITS,
  validatePassword,
  validateProfile,
  type CustomerAccount,
  type CustomerProfile,
  type MyOrder,
} from './useCustomerAccount';

const inputClass =
  'w-full bg-gray-800 border border-gray-700 text-white rounded-lg px-4 py-3 focus:border-yellow-500 focus:outline-none';

const EMPTY_PROFILE: CustomerProfile = { name: '', phone: '', address: '', addressNotes: '', marketingOptIn: false };

type AuthMode = 'login' | 'signup' | 'reset';

function translateAuthError(message: string) {
  const m = message.toLowerCase();
  if (m.includes('invalid login credentials')) return 'Email o contrasena incorrectos.';
  if (m.includes('email not confirmed')) return 'Todavia no confirmaste tu email. Revisa tu casilla (y la carpeta de spam).';
  if (m.includes('already registered') || m.includes('already been registered')) return 'Ya existe una cuenta con ese email. Proba ingresando.';
  if (m.includes('password should be') || m.includes('weak password')) return 'La contrasena es muy debil. Usa al menos 8 caracteres con letras y numeros.';
  if (m.includes('pwned') || m.includes('leaked') || m.includes('compromised')) return 'Esa contrasena aparecio en filtraciones de datos. Elegi otra.';
  if (m.includes('rate limit') || m.includes('too many')) return 'Demasiados intentos. Espera unos minutos y volve a probar.';
  if (m.includes('invalid email') || m.includes('unable to validate email')) return 'El email no es valido.';
  return 'Algo salio mal. Intenta de nuevo.';
}

function ProfileFields({ value, onChange }: { value: CustomerProfile; onChange: (next: CustomerProfile) => void }) {
  const set = (key: keyof CustomerProfile) => (e: React.ChangeEvent<HTMLInputElement>) =>
    onChange({ ...value, [key]: e.target.value });

  return (
    <>
      <div>
        <label className="text-gray-400 text-sm block mb-1">Nombre y apellido</label>
        <input value={value.name} onChange={set('name')} className={inputClass} placeholder="Tu nombre" autoComplete="name" maxLength={LIMITS.name} required />
      </div>
      <div>
        <label className="text-gray-400 text-sm block mb-1">Telefono</label>
        <input value={value.phone} onChange={set('phone')} className={inputClass} placeholder="Ej: 381 555-1234" type="tel" inputMode="tel" autoComplete="tel" maxLength={25} required />
      </div>
      <div>
        <label className="text-gray-400 text-sm block mb-1">Direccion de entrega</label>
        <input value={value.address} onChange={set('address')} className={inputClass} placeholder="Calle y numero" autoComplete="street-address" maxLength={LIMITS.address} required />
      </div>
      <div>
        <label className="text-gray-400 text-sm block mb-1">Referencia (opcional)</label>
        <input value={value.addressNotes} onChange={set('addressNotes')} className={inputClass} placeholder="Piso, depto, porton negro..." maxLength={LIMITS.addressNotes} />
      </div>
      <label className="flex items-start gap-3 bg-gray-800/60 border border-gray-700 rounded-lg p-3 cursor-pointer">
        <input
          type="checkbox"
          checked={value.marketingOptIn}
          onChange={e => onChange({ ...value, marketingOptIn: e.target.checked })}
          className="mt-0.5 w-5 h-5 accent-yellow-500 shrink-0"
        />
        <span className="text-sm text-gray-300">
          Quiero recibir ofertas, promociones y novedades de Napoleon por email.
          <span className="block text-xs text-gray-500 mt-0.5">Podes darte de baja cuando quieras desde "Mis datos".</span>
        </span>
      </label>
    </>
  );
}

function AuthForms({ account }: { account: CustomerAccount }) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [profile, setProfile] = useState<CustomerProfile>(EMPTY_PROFILE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError(null);
    setInfo(null);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);

    if (mode === 'signup') {
      const invalid = validateProfile(profile) || validatePassword(password);
      if (invalid) return setError(invalid);
      if (password !== passwordConfirm) return setError('Las contrasenas no coinciden.');
    }

    setBusy(true);
    if (mode === 'login') {
      const { error } = await account.signIn(email, password);
      if (error) setError(translateAuthError(error.message));
    } else if (mode === 'signup') {
      const { data, error } = await account.signUp(email, password, profile);
      if (error) {
        setError(translateAuthError(error.message));
      } else if (!data.session) {
        setInfo('Te enviamos un email para confirmar tu cuenta. Abri el link y vas a quedar con la sesion iniciada.');
      }
    } else {
      const { error } = await account.sendPasswordReset(email);
      if (error) setError(translateAuthError(error.message));
      // Mismo mensaje exista o no la cuenta, para no revelar que emails estan registrados
      else setInfo('Si el email esta registrado, te llega un link para elegir una nueva contrasena.');
    }
    setBusy(false);
  };

  return (
    <div className="space-y-4">
      <div className="text-center space-y-1">
        <div className="bg-yellow-500/20 w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-3">
          <User className="w-8 h-8 text-yellow-400" />
        </div>
        <h2 className="text-white font-bold text-xl">
          {mode === 'login' ? 'Ingresa a tu cuenta' : mode === 'signup' ? 'Crea tu cuenta' : 'Recuperar contrasena'}
        </h2>
        <p className="text-gray-400 text-sm">
          {mode === 'reset'
            ? 'Te mandamos un link a tu email para elegir una nueva.'
            : 'Guarda tus datos y segui tus pedidos.'}
        </p>
      </div>

      {mode !== 'reset' && (
        <div className="grid grid-cols-2 gap-2 bg-gray-800 p-1 rounded-xl border border-gray-700">
          <button type="button" onClick={() => switchMode('login')}
            className={`py-2 rounded-lg font-medium text-sm ${mode === 'login' ? 'bg-yellow-500 text-gray-900' : 'text-gray-300'}`}>
            Ingresar
          </button>
          <button type="button" onClick={() => switchMode('signup')}
            className={`py-2 rounded-lg font-medium text-sm ${mode === 'signup' ? 'bg-yellow-500 text-gray-900' : 'text-gray-300'}`}>
            Crear cuenta
          </button>
        </div>
      )}

      <form onSubmit={submit} className="space-y-3" noValidate={mode === 'signup'}>
        {mode === 'signup' && <ProfileFields value={profile} onChange={setProfile} />}

        <div>
          <label className="text-gray-400 text-sm block mb-1">Email</label>
          <input value={email} onChange={e => setEmail(e.target.value)} className={inputClass} placeholder="tu@email.com" type="email" autoComplete="email" maxLength={254} required />
        </div>

        {mode !== 'reset' && (
          <div>
            <label className="text-gray-400 text-sm block mb-1">Contrasena</label>
            <input
              value={password}
              onChange={e => setPassword(e.target.value)}
              className={inputClass}
              placeholder={mode === 'signup' ? 'Minimo 8 caracteres, con letras y numeros' : 'Tu contrasena'}
              type="password"
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              maxLength={72}
              required
            />
          </div>
        )}

        {mode === 'signup' && (
          <div>
            <label className="text-gray-400 text-sm block mb-1">Repeti la contrasena</label>
            <input value={passwordConfirm} onChange={e => setPasswordConfirm(e.target.value)} className={inputClass} type="password" autoComplete="new-password" maxLength={72} required />
          </div>
        )}

        {error && <p className="text-red-400 text-sm">{error}</p>}
        {info && (
          <div className="bg-green-500/10 border border-green-500/50 rounded-lg p-3 flex gap-2 text-green-300 text-sm">
            <Mail className="w-5 h-5 shrink-0" />
            <span>{info}</span>
          </div>
        )}

        <button type="submit" disabled={busy}
          className="w-full bg-yellow-500 hover:bg-yellow-600 disabled:opacity-60 text-gray-900 font-bold py-3 rounded-xl flex items-center justify-center gap-2">
          {busy && <RefreshCw className="w-5 h-5 animate-spin" />}
          {mode === 'login' ? 'Ingresar' : mode === 'signup' ? 'Crear cuenta' : 'Enviar link'}
        </button>
      </form>

      <div className="text-center">
        {mode === 'login' && (
          <button onClick={() => switchMode('reset')} className="text-gray-400 hover:text-yellow-400 text-sm">Me olvide la contrasena</button>
        )}
        {mode === 'reset' && (
          <button onClick={() => switchMode('login')} className="text-gray-400 hover:text-yellow-400 text-sm">Volver a ingresar</button>
        )}
      </div>
    </div>
  );
}

function NewPasswordForm({ account }: { account: CustomerAccount }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const invalid = validatePassword(password);
    if (invalid) return setError(invalid);
    setBusy(true);
    const { error } = await account.updatePassword(password);
    setBusy(false);
    if (error) setError(translateAuthError(error.message));
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <h2 className="text-white font-bold text-xl">Elegi tu nueva contrasena</h2>
      <input value={password} onChange={e => setPassword(e.target.value)} className={inputClass} type="password"
        autoComplete="new-password" placeholder="Minimo 8 caracteres, con letras y numeros" maxLength={72} required />
      {error && <p className="text-red-400 text-sm">{error}</p>}
      <button type="submit" disabled={busy} className="w-full bg-yellow-500 hover:bg-yellow-600 text-gray-900 font-bold py-3 rounded-xl">
        Guardar contrasena
      </button>
    </form>
  );
}

// Formulario de datos. Se usa en "Mis datos" y como paso obligatorio si el perfil esta incompleto.
export function ProfileForm({ account, required = false }: { account: CustomerAccount; required?: boolean }) {
  const [draft, setDraft] = useState<CustomerProfile>(account.profile ?? EMPTY_PROFILE);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { if (account.profile) setDraft(account.profile); }, [account.profile]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await account.saveProfile(draft);
    setBusy(false);
    if (error) setError(error);
    else setSaved(true);
  };

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {required ? (
        <div className="text-center space-y-1">
          <h2 className="text-white font-bold text-xl">Completa tus datos</h2>
          <p className="text-gray-400 text-sm">Los necesitamos para tomar y entregar tus pedidos.</p>
        </div>
      ) : (
        <p className="text-gray-400 text-sm">{account.email}</p>
      )}

      <ProfileFields value={draft} onChange={next => { setSaved(false); setDraft(next); }} />

      {error && <p className="text-red-400 text-sm">{error}</p>}

      <button type="submit" disabled={busy}
        className="w-full bg-yellow-500 hover:bg-yellow-600 disabled:opacity-60 text-gray-900 font-bold py-3 rounded-xl flex items-center justify-center gap-2">
        {busy ? <RefreshCw className="w-5 h-5 animate-spin" /> : saved ? <Check className="w-5 h-5" /> : null}
        {required ? 'Continuar' : saved ? 'Datos guardados' : 'Guardar datos'}
      </button>

      {required && (
        <button type="button" onClick={() => account.signOut()} className="w-full text-gray-400 hover:text-gray-200 text-sm py-2">
          Cerrar sesion
        </button>
      )}
    </form>
  );
}

const STATUS_LABELS: Record<string, { label: string; className: string }> = {
  pendiente: { label: 'Recibido', className: 'bg-blue-500/20 text-blue-300' },
  preparando: { label: 'En preparacion', className: 'bg-orange-500/20 text-orange-300' },
  listo: { label: 'Listo', className: 'bg-yellow-500/20 text-yellow-300' },
  enviado: { label: 'En camino', className: 'bg-purple-500/20 text-purple-300' },
  rendido: { label: 'Entregado', className: 'bg-green-500/20 text-green-300' },
  cancelado: { label: 'Cancelado', className: 'bg-red-500/20 text-red-300' },
  pago_pendiente: { label: 'Falta pagar', className: 'bg-yellow-500/20 text-yellow-300' },
  pago_vencido: { label: 'Pago no completado', className: 'bg-gray-700 text-gray-300' },
};

function statusFor(order: MyOrder) {
  if (order.status === 'listo' && order.orderType === 'retiro') {
    return { label: 'Listo para retirar', className: 'bg-yellow-500/20 text-yellow-300' };
  }
  return STATUS_LABELS[order.status] ?? { label: order.status, className: 'bg-gray-700 text-gray-300' };
}

function OrdersList({ account, onRepeat }: { account: CustomerAccount; onRepeat: (order: MyOrder) => void }) {
  const { loadOrders, orders, ordersError } = account;
  const [expanded, setExpanded] = useState<string | null>(null);
  const hasActive = Boolean(orders?.some(isActiveOrder));

  useEffect(() => { void loadOrders(); }, [loadOrders]);

  // Mientras haya un pedido en curso, refrescamos el seguimiento seguido
  useEffect(() => {
    if (!hasActive) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadOrders();
    }, 15000);
    return () => window.clearInterval(timer);
  }, [hasActive, loadOrders]);

  if (ordersError) return <p className="text-red-400 text-sm">{ordersError}</p>;
  if (!orders) {
    return <div className="flex justify-center py-12"><RefreshCw className="w-6 h-6 text-yellow-400 animate-spin" /></div>;
  }
  if (orders.length === 0) {
    return (
      <div className="text-center py-12 space-y-2">
        <ClipboardList className="w-10 h-10 text-gray-600 mx-auto" />
        <p className="text-gray-400">Todavia no hiciste pedidos con tu cuenta.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {orders.map(order => {
        const status = statusFor(order);
        const active = isActiveOrder(order);
        const unpaid = order.status === 'pago_pendiente' || order.status === 'pago_vencido';
        const open = !unpaid && (active || expanded === order.id);
        return (
          <div key={order.id} className={`bg-gray-800 border rounded-xl p-4 space-y-3 ${active ? 'border-yellow-500/60' : 'border-gray-700'}`}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-white font-bold">{order.orderNumber != null ? `Pedido #${order.orderNumber}` : 'Pedido sin pagar'}</p>
                <p className="text-gray-400 text-xs">
                  {new Date(order.createdAt).toLocaleString('es-AR', { dateStyle: 'medium', timeStyle: 'short' })}
                  {' · '}{order.orderType === 'retiro' ? 'Retiro en local' : 'Delivery'}
                </p>
              </div>
              <span className={`shrink-0 text-xs font-medium px-2 py-1 rounded-full ${status.className}`}>{status.label}</span>
            </div>
            {order.status === 'pago_pendiente' && (
              <div className="bg-yellow-500/10 border border-yellow-500/40 rounded-lg p-3 space-y-2 text-sm">
                <p className="text-gray-300">
                  {order.paymentStatus === 'rejected'
                    ? 'El pago fue rechazado. Podes intentar de nuevo con otra tarjeta.'
                    : 'Tu pedido todavia no esta pago. Entra a la cocina apenas se apruebe el pago.'}
                </p>
                {order.paymentUrl && (
                  <a href={order.paymentUrl}
                    className="inline-flex items-center gap-1 bg-yellow-500 hover:bg-yellow-600 text-gray-900 font-bold px-4 py-2 rounded-lg">
                    <CreditCard className="w-4 h-4" />
                    Pagar
                  </a>
                )}
              </div>
            )}
            {order.status === 'pago_vencido' && (
              <p className="text-gray-400 text-sm">
                El tiempo para pagar este pedido se vencio y no se cobro nada. Si lo queres igual, usa "Repetir pedido".
              </p>
            )}
            {unpaid ? null : open ? (
              <div className="pt-1">
                <OrderTracker order={order} />
                {!active && (
                  <button onClick={() => setExpanded(null)} className="text-xs text-gray-400 hover:text-gray-200">
                    Ocultar seguimiento
                  </button>
                )}
              </div>
            ) : (
              <button onClick={() => setExpanded(order.id)} className="text-xs text-gray-400 hover:text-gray-200 flex items-center gap-1">
                <ChevronDown className="w-3.5 h-3.5" />
                Ver seguimiento
              </button>
            )}
            <ul className="text-sm text-gray-300 space-y-1">
              {order.items.map((item, i) => (
                <li key={i} className="flex justify-between gap-2">
                  <span className="min-w-0 truncate">{item.quantity} x {item.productName}</span>
                  <span className="text-gray-400 shrink-0">${Number(item.subtotal).toLocaleString()}</span>
                </li>
              ))}
            </ul>
            <div className="flex items-center justify-between border-t border-gray-700 pt-3">
              <div>
                <span className="text-white font-bold">${order.total.toLocaleString()}</span>
                {order.paymentMethod === 'mercadopago' && !unpaid && (
                  <p className={`text-xs ${order.paymentStatus === 'reembolsado' ? 'text-sky-300' : 'text-green-400'}`}>
                    {order.paymentStatus === 'reembolsado' ? 'Pago reembolsado' : 'Pagado con Mercado Pago'}
                  </p>
                )}
              </div>
              <button onClick={() => onRepeat(order)}
                className="flex items-center gap-1 text-sm font-medium text-yellow-400 hover:text-yellow-300">
                <RotateCcw className="w-4 h-4" />
                Repetir pedido
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function SecuritySection({ account }: { account: CustomerAccount }) {
  const [sent, setSent] = useState(false);
  return (
    <div className="bg-gray-800/60 border border-gray-700 rounded-xl p-4 space-y-3">
      <p className="text-white font-medium flex items-center gap-2 text-sm">
        <ShieldCheck className="w-4 h-4 text-green-400" />
        Seguridad
      </p>
      <button
        type="button"
        disabled={sent}
        onClick={async () => { if (account.email) { await account.sendPasswordReset(account.email); setSent(true); } }}
        className="w-full bg-gray-800 border border-gray-700 text-gray-300 hover:bg-gray-700 text-sm py-2 rounded-lg"
      >
        {sent ? 'Te enviamos un link a tu email' : 'Cambiar contrasena'}
      </button>
      <button type="button" onClick={() => account.signOutEverywhere()}
        className="w-full bg-gray-800 border border-gray-700 text-gray-300 hover:bg-gray-700 text-sm py-2 rounded-lg">
        Cerrar sesion en todos mis dispositivos
      </button>
    </div>
  );
}

type AccountTab = 'orders' | 'profile';

export default function AccountView({ account, onRepeat }: { account: CustomerAccount; onRepeat: (order: MyOrder) => void }) {
  const [tab, setTab] = useState<AccountTab>('orders');

  if (account.recoveringPassword && account.session) return <NewPasswordForm account={account} />;
  if (!account.session) return <AuthForms account={account} />;
  if (!account.ready || !account.profile) {
    return <div className="flex justify-center py-12"><RefreshCw className="w-6 h-6 text-yellow-400 animate-spin" /></div>;
  }
  if (!account.profileComplete) return <ProfileForm account={account} required />;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-white font-bold text-xl truncate">Hola, {account.profile.name.split(' ')[0]}</h2>
        <button onClick={() => account.signOut()} className="shrink-0 text-gray-400 hover:text-white text-sm flex items-center gap-1">
          <LogOut className="w-4 h-4" />
          Salir
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2 bg-gray-800 p-1 rounded-xl border border-gray-700">
        <button onClick={() => setTab('orders')}
          className={`py-2 rounded-lg font-medium text-sm ${tab === 'orders' ? 'bg-yellow-500 text-gray-900' : 'text-gray-300'}`}>
          Mis pedidos
        </button>
        <button onClick={() => setTab('profile')}
          className={`py-2 rounded-lg font-medium text-sm ${tab === 'profile' ? 'bg-yellow-500 text-gray-900' : 'text-gray-300'}`}>
          Mis datos
        </button>
      </div>

      {tab === 'orders' ? (
        <OrdersList account={account} onRepeat={onRepeat} />
      ) : (
        <div className="space-y-4">
          <ProfileForm account={account} />
          <SecuritySection account={account} />
        </div>
      )}
    </div>
  );
}
