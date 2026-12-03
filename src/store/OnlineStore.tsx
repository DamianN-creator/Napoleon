import { useEffect, useMemo, useState } from 'react';
import { storeSupabase as supabase } from '../lib/storeSupabase';
import { useCustomerAccount, type MyOrder } from './useCustomerAccount';
import AccountView, { ProfileForm } from './AccountView';
import { setupStorePwa, useInstallPrompt } from './pwa';
import { ProductCategoryDef, mergeCategories, categoryLabelFor } from '../data/categories';
import { Product, ProductCategory } from '../types';
import { ShoppingCart, Plus, Minus, Trash2, ArrowLeft, Check, RefreshCw, DollarSign, Phone, MessageCircle, MapPin, Clock, User, Download, Share, X } from 'lucide-react';

const QUICK_CASH_AMOUNTS = [1000, 2000, 5000, 10000, 20000, 50000];

interface CartItem {
  productId: string;
  productName: string;
  unitPrice: number;
  quantity: number;
  notes?: string;
}

type View = 'catalog' | 'cart' | 'checkout' | 'confirmation' | 'account';
type OrderType = 'delivery' | 'retiro';
type PaymentMethod = 'efectivo' | 'mercadopago';

// Al volver de Mercado Pago la tienda recibe ?pago=aprobado|rechazado|pendiente
const PAYMENT_RETURN_NOTICES: Record<string, string> = {
  aprobado: 'Pago aprobado. En unos segundos tu pedido aparece aca y pasa a la cocina.',
  pendiente: 'Tu pago se esta procesando. Te mostramos el pedido apenas se confirme.',
  rechazado: 'El pago no se pudo completar. Podes intentar de nuevo con "Pagar" o elegir otro medio de pago.',
};

function readPaymentReturn(): string | null {
  const params = new URLSearchParams(window.location.search);
  const result = params.get('pago');
  if (!result) return null;
  // Limpia la URL para que al recargar no se repita el aviso
  window.history.replaceState(null, '', window.location.pathname);
  return PAYMENT_RETURN_NOTICES[result] ?? null;
}

export default function OnlineStore() {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [shopOpen, setShopOpen] = useState(true);
  const [paymentReturnNotice, setPaymentReturnNotice] = useState<string | null>(readPaymentReturn);
  const [view, setView] = useState<View>(paymentReturnNotice ? 'account' : 'catalog');
  const [mercadoPagoEnabled, setMercadoPagoEnabled] = useState(false);
  // Categorias de fabrica + las creadas en el sistema, en ese orden
  const [categories, setCategories] = useState<ProductCategoryDef[]>(() => mergeCategories([]));
  const [cart, setCart] = useState<CartItem[]>([]);
  const [activeCategory, setActiveCategory] = useState<ProductCategory | null>(null);

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [orderType, setOrderType] = useState<OrderType>('delivery');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('efectivo');
  const [cashInput, setCashInput] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmedOrderNumber, setConfirmedOrderNumber] = useState<number | null>(null);
  const [confirmedChangeAmount, setConfirmedChangeAmount] = useState<number | null>(null);
  const [customerAddressNotes, setCustomerAddressNotes] = useState('');
  const [accountReturnView, setAccountReturnView] = useState<View>('catalog');

  const account = useCustomerAccount();
  const installPrompt = useInstallPrompt();

  useEffect(() => { setupStorePwa(); }, []);

  // Si el cliente vuelve del email de recuperar contrasena, lo llevamos directo a su cuenta
  useEffect(() => {
    if (account.recoveringPassword) setView('account');
  }, [account.recoveringPassword]);

  // Completa el formulario con los datos guardados del cliente (sin pisar lo que ya escribio)
  useEffect(() => {
    const p = account.profile;
    if (!p) return;
    setCustomerName(prev => prev || p.name);
    setCustomerPhone(prev => prev || p.phone);
    setCustomerAddress(prev => prev || p.address);
    setCustomerAddressNotes(prev => prev || p.addressNotes);
  }, [account.profile]);

  const [repeatNotice, setRepeatNotice] = useState<string | null>(null);

  // El aviso de vuelta de Mercado Pago se muestra solo hasta salir de Mi cuenta
  useEffect(() => {
    if (view !== 'account') setPaymentReturnNotice(null);
  }, [view]);

  // Arma el carrito con los productos de un pedido anterior, a los precios de hoy
  const repeatOrder = (order: MyOrder) => {
    const next: CartItem[] = [];
    let missing = 0;
    for (const item of order.items) {
      const product = products.find(p => p.id === item.productId);
      if (!product) { missing++; continue; }
      const existing = next.find(i => i.productId === product.id);
      if (existing) existing.quantity += item.quantity;
      else next.push({ productId: product.id, productName: product.name, unitPrice: product.price, quantity: item.quantity });
    }
    if (next.length === 0) {
      setRepeatNotice('Los productos de ese pedido ya no estan disponibles.');
      return;
    }
    setCart(next);
    setRepeatNotice(missing > 0 ? 'Algunos productos de ese pedido ya no estan disponibles y no se agregaron.' : null);
    setView('cart');
  };

  const mustCompleteProfile = Boolean(account.session && account.ready && account.profile && !account.profileComplete);

  const openAccount = () => {
    setAccountReturnView(view === 'account' ? 'catalog' : view === 'confirmation' ? 'catalog' : view);
    setView('account');
  };

  useEffect(() => {
    let cancelled = false;

    Promise.all([
      supabase.from('products').select('id, data'),
      supabase.functions.invoke('get-shop-status'),
    ]).then(([productsResult, statusResult]) => {
      if (cancelled) return;
      if (productsResult.error) {
        setLoadError('No pudimos cargar el menu. Intenta de nuevo en unos minutos.');
        setLoading(false);
        return;
      }
      const available = (productsResult.data || [])
        .map(row => row.data as Product)
        .filter(p => p && p.available !== false && p.publishedOnline === true && typeof p.price === 'number');
      setProducts(available);
      setShopOpen(statusResult.data?.open === true);
      setMercadoPagoEnabled(statusResult.data?.mercadoPago === true);
      setCategories(mergeCategories(statusResult.data?.categories));
      setLoading(false);
    });

    return () => { cancelled = true; };
  }, []);

  const productsByCategory = useMemo(() => {
    const groups = new Map<ProductCategory, Product[]>();
    for (const category of categories) groups.set(category.id, []);
    for (const product of products) {
      if (!groups.has(product.category)) groups.set(product.category, []);
      groups.get(product.category)!.push(product);
    }
    for (const list of groups.values()) list.sort((a, b) => a.name.localeCompare(b.name));
    return groups;
  }, [products, categories]);

  // Solo las categorias con productos publicados (el Map conserva el orden de categories)
  const availableCategories = useMemo(
    () => [...productsByCategory.keys()].filter(cat => (productsByCategory.get(cat) || []).length > 0),
    [productsByCategory]
  );

  useEffect(() => {
    if (availableCategories.length === 0) return;
    if (!activeCategory || !availableCategories.includes(activeCategory)) {
      setActiveCategory(availableCategories[0]);
    }
  }, [availableCategories, activeCategory]);

  const total = cart.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
  const itemCount = cart.reduce((sum, item) => sum + item.quantity, 0);

  const addToCart = (product: Product) => {
    setCart(prev => {
      const existing = prev.find(i => i.productId === product.id);
      if (existing) {
        return prev.map(i => i.productId === product.id ? { ...i, quantity: i.quantity + 1 } : i);
      }
      return [...prev, { productId: product.id, productName: product.name, unitPrice: product.price, quantity: 1 }];
    });
  };

  const changeQuantity = (productId: string, delta: number) => {
    setCart(prev => prev
      .map(i => i.productId === productId ? { ...i, quantity: i.quantity + delta } : i)
      .filter(i => i.quantity > 0));
  };

  const removeFromCart = (productId: string) => {
    setCart(prev => prev.filter(i => i.productId !== productId));
  };

  const canCheckout = Boolean(customerName.trim() && customerPhone.trim() &&
    (orderType === 'retiro' || customerAddress.trim()) && cart.length > 0 &&
    (paymentMethod === 'efectivo'
      ? Boolean(cashInput && Number(cashInput) >= total)
      : mercadoPagoEnabled && Boolean(account.session)));

  const submitOrder = async () => {
    if (!canCheckout) return;
    setSubmitting(true);
    setSubmitError(null);

    const addressForOrder = [customerAddress.trim(), customerAddressNotes.trim()].filter(Boolean).join(' - ');

    const { data, error } = await supabase.functions.invoke('create-online-order', {
      body: {
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        customerAddress: orderType === 'delivery' ? addressForOrder : undefined,
        orderType,
        paymentMethod,
        cashAmount: paymentMethod === 'efectivo' ? Number(cashInput) : undefined,
        notes: notes.trim() || undefined,
        items: cart.map(item => ({ productId: item.productId, quantity: item.quantity, notes: item.notes })),
      },
    });

    if (error || !data || data.error) {
      setSubmitting(false);
      let message = data?.error as string | undefined;
      // Los errores de la funcion (4xx/5xx) vienen dentro de error.context
      if (!message && error && 'context' in error) {
        const body = await (error as { context?: Response }).context?.json?.().catch(() => null);
        message = body?.error;
      }
      setSubmitError(message || 'No pudimos confirmar tu pedido. Intenta de nuevo.');
      return;
    }

    // Guarda los datos usados en el pedido para la proxima vez
    if (account.session) {
      void account.saveProfile({
        marketingOptIn: account.profile?.marketingOptIn ?? false,
        name: customerName.trim(),
        phone: customerPhone.trim(),
        address: orderType === 'delivery' ? customerAddress.trim() : account.profile?.address ?? '',
        addressNotes: orderType === 'delivery' ? customerAddressNotes.trim() : account.profile?.addressNotes ?? '',
      });
    }

    // Mercado Pago: el pedido entra a la cocina recien cuando se aprueba el pago
    if (paymentMethod === 'mercadopago' && typeof data.checkoutUrl === 'string') {
      setCart([]);
      window.location.assign(data.checkoutUrl);
      return;
    }

    setSubmitting(false);
    setConfirmedOrderNumber(data.orderNumber);
    setConfirmedChangeAmount(typeof data.changeAmount === 'number' ? data.changeAmount : null);
    setCart([]);
    setCashInput('');
    setView('confirmation');
  };

  // Se muestra en el catalogo y tambien con la tienda cerrada, para poder instalar la app a cualquier hora
  const installBanner = installPrompt.mode ? (
    <div className="bg-gray-800 border border-yellow-500/40 rounded-xl p-3 flex items-center gap-3 text-left w-full">
      <img src="/icons/icon-192.png" alt="" className="w-10 h-10 rounded-lg shrink-0" />
      <div className="min-w-0 flex-1 text-sm">
        <p className="text-white font-medium">Instala la app de Napoleon</p>
        {installPrompt.mode === 'prompt' ? (
          <p className="text-gray-400">Pedi en segundos desde tu celular.</p>
        ) : (
          <p className="text-gray-400">
            Toca <Share className="w-3.5 h-3.5 inline -mt-0.5" /> Compartir y despues "Agregar a inicio".
          </p>
        )}
      </div>
      {installPrompt.mode === 'prompt' && (
        <button
          onClick={installPrompt.install}
          className="shrink-0 bg-yellow-500 hover:bg-yellow-600 text-gray-900 font-bold px-3 py-2 rounded-lg text-sm flex items-center gap-1"
        >
          <Download className="w-4 h-4" />
          Instalar
        </button>
      )}
      <button onClick={installPrompt.dismiss} aria-label="Cerrar" className="shrink-0 text-gray-500 hover:text-gray-300 p-1">
        <X className="w-4 h-4" />
      </button>
    </div>
  ) : null;

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-900 flex items-center justify-center">
        <RefreshCw className="w-8 h-8 text-yellow-400 animate-spin" />
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen bg-gray-900 flex items-center justify-center p-4">
        <p className="text-gray-300 text-center">{loadError}</p>
      </div>
    );
  }

  if (!shopOpen) {
    return (
      <div className="min-h-screen bg-gray-900 flex flex-col items-center justify-center p-6 text-center gap-4">
        <img
          src="/logo.jpg"
          alt="Napoleon Pizzeria"
          className="h-32 w-32 object-contain rounded-lg mix-blend-screen"
        />
        <div className="bg-gray-800 border border-gray-700 rounded-full p-4">
          <Clock className="w-8 h-8 text-yellow-400" />
        </div>
        <h1 className="text-white font-bold text-2xl">Estamos cerrados</h1>
        <p className="text-gray-400 max-w-sm">
          En este momento no estamos tomando pedidos online. Volve a intentarlo durante nuestro horario de atencion.
        </p>
        <div className="flex flex-col items-center gap-2 text-gray-300 text-sm mt-2">
          <a href="tel:2307127" className="flex items-center gap-2 hover:text-yellow-400">
            <Phone className="w-4 h-4 text-yellow-400" />
            2307127
          </a>
          <a
            href="https://wa.me/5493812098719"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-2 hover:text-yellow-400"
          >
            <MessageCircle className="w-4 h-4 text-yellow-400" />
            381 209-8719
          </a>
          <span className="flex items-center gap-2">
            <MapPin className="w-4 h-4 text-yellow-400" />
            Santa Fe 153
          </span>
        </div>
        {installBanner && <div className="mt-4 w-full max-w-md">{installBanner}</div>}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-900 pb-24">
      <header className="bg-gray-800 border-b border-gray-700 px-4 py-4 sticky top-0 z-20">
        <div className="max-w-4xl mx-auto flex items-center gap-3">
          {view !== 'catalog' && (
            <button
              onClick={() => setView(view === 'checkout' ? 'cart' : view === 'account' ? accountReturnView : 'catalog')}
              className="text-gray-400 hover:text-white p-1"
            >
              <ArrowLeft className="w-6 h-6" />
            </button>
          )}
          <img
            src="/logo.jpg"
            alt="Napoleon Pizzeria"
            className="h-20 w-20 object-contain rounded-lg mix-blend-screen shrink-0"
          />
          <div className="min-w-0">
            <h1 className="text-white font-bold text-xl leading-tight">Napoleon Pizzeria</h1>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-gray-400 text-xs">
              <a href="tel:2307127" className="flex items-center gap-1 hover:text-yellow-400">
                <Phone className="w-3.5 h-3.5 text-yellow-400 shrink-0" />
                2307127
              </a>
              <a
                href="https://wa.me/5493812098719"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1 hover:text-yellow-400"
              >
                <MessageCircle className="w-3.5 h-3.5 text-yellow-400 shrink-0" />
                381 209-8719
              </a>
              <span className="flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5 text-yellow-400 shrink-0" />
                Santa Fe 153
              </span>
            </div>
          </div>
          <button
            onClick={openAccount}
            aria-label={account.session ? 'Mi cuenta' : 'Ingresar'}
            className={`ml-auto shrink-0 flex flex-col items-center gap-1 text-xs ${view === 'account' ? 'text-yellow-400' : 'text-gray-300 hover:text-yellow-400'}`}
          >
            <span className={`w-10 h-10 rounded-full flex items-center justify-center border ${account.session ? 'bg-yellow-500 text-gray-900 border-yellow-500' : 'bg-gray-700 border-gray-600'}`}>
              {account.session && account.profile?.name
                ? <span className="font-bold text-base">{account.profile.name.trim().charAt(0).toUpperCase()}</span>
                : <User className="w-5 h-5" />}
            </span>
            {account.session ? 'Mi cuenta' : 'Ingresar'}
          </button>
        </div>
      </header>

      <main className="max-w-4xl mx-auto p-4">
        {mustCompleteProfile && (
          <div className="max-w-md mx-auto">
            <ProfileForm account={account} required />
          </div>
        )}

        {!mustCompleteProfile && view === 'account' && (
          <div className="max-w-md mx-auto">
            {repeatNotice && <p className="text-yellow-400 text-sm mb-3">{repeatNotice}</p>}
            {paymentReturnNotice && (
              <p className="bg-gray-800 border border-yellow-500/40 text-yellow-300 text-sm rounded-lg p-3 mb-3">{paymentReturnNotice}</p>
            )}
            <AccountView account={account} onRepeat={repeatOrder} />
          </div>
        )}

        {!mustCompleteProfile && view === 'catalog' && (
          <div className="space-y-4">
            {installBanner}

            {availableCategories.length > 0 && (
              <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4 sticky top-[113px] bg-gray-900 z-10">
                {availableCategories.map(category => (
                  <button
                    key={category}
                    onClick={() => setActiveCategory(category)}
                    className={`shrink-0 px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap transition-colors ${
                      activeCategory === category
                        ? 'bg-yellow-500 text-gray-900'
                        : 'bg-gray-800 text-gray-300 border border-gray-700 hover:bg-gray-700'
                    }`}
                  >
                    {categoryLabelFor(category, categories)}
                  </button>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {(productsByCategory.get(activeCategory as ProductCategory) || []).map(product => {
                const inCart = cart.find(i => i.productId === product.id);
                return (
                  <div key={product.id} className="bg-gray-800 border border-gray-700 rounded-xl p-4 flex justify-between items-center gap-3">
                    <div className="min-w-0 flex items-center gap-3">
                      {product.image && (
                        <img
                          src={product.image}
                          alt=""
                          className="w-14 h-14 rounded-lg object-cover border border-gray-700 shrink-0"
                        />
                      )}
                      <div className="min-w-0">
                        <p className="text-white font-medium truncate">{product.name}</p>
                        {product.description && (
                          <p className="text-gray-400 text-sm line-clamp-2">{product.description}</p>
                        )}
                        <p className="text-yellow-400 font-bold">${product.price.toLocaleString()}</p>
                      </div>
                    </div>
                    {inCart ? (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => changeQuantity(product.id, -1)}
                          className="w-8 h-8 rounded-lg bg-gray-700 text-white flex items-center justify-center hover:bg-gray-600"
                        >
                          <Minus className="w-4 h-4" />
                        </button>
                        <span className="text-white font-bold w-5 text-center">{inCart.quantity}</span>
                        <button
                          onClick={() => changeQuantity(product.id, 1)}
                          className="w-8 h-8 rounded-lg bg-yellow-500 text-gray-900 flex items-center justify-center hover:bg-yellow-600"
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      </div>
                    ) : (
                      <button
                        onClick={() => addToCart(product)}
                        className="shrink-0 bg-yellow-500 hover:bg-yellow-600 text-gray-900 font-bold px-4 py-2 rounded-lg"
                      >
                        Agregar
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            {products.length === 0 && (
              <p className="text-gray-400 text-center py-12">No hay productos disponibles en este momento.</p>
            )}
          </div>
        )}

        {!mustCompleteProfile && view === 'cart' && (
          <div className="space-y-4">
            <h2 className="text-white font-bold text-lg">Tu pedido</h2>
            {repeatNotice && <p className="text-yellow-400 text-sm">{repeatNotice}</p>}
            {cart.length === 0 ? (
              <p className="text-gray-400">Tu carrito esta vacio.</p>
            ) : (
              <div className="space-y-3">
                {cart.map(item => (
                  <div key={item.productId} className="bg-gray-800 border border-gray-700 rounded-xl p-4 flex justify-between items-center gap-3">
                    <div>
                      <p className="text-white font-medium">{item.productName}</p>
                      <p className="text-gray-400 text-sm">${item.unitPrice.toLocaleString()} c/u</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button onClick={() => changeQuantity(item.productId, -1)} className="w-8 h-8 rounded-lg bg-gray-700 text-white flex items-center justify-center hover:bg-gray-600">
                        <Minus className="w-4 h-4" />
                      </button>
                      <span className="text-white font-bold w-5 text-center">{item.quantity}</span>
                      <button onClick={() => changeQuantity(item.productId, 1)} className="w-8 h-8 rounded-lg bg-yellow-500 text-gray-900 flex items-center justify-center hover:bg-yellow-600">
                        <Plus className="w-4 h-4" />
                      </button>
                      <button onClick={() => removeFromCart(item.productId)} className="w-8 h-8 rounded-lg bg-red-500/20 text-red-400 flex items-center justify-center hover:bg-red-500/30 ml-1">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
                <div className="flex justify-between text-white font-bold text-lg pt-2">
                  <span>Total</span>
                  <span>${total.toLocaleString()}</span>
                </div>
                <button
                  onClick={() => setView('checkout')}
                  className="w-full bg-yellow-500 hover:bg-yellow-600 text-gray-900 font-bold py-3 rounded-xl"
                >
                  Continuar
                </button>
              </div>
            )}
          </div>
        )}

        {!mustCompleteProfile && view === 'checkout' && (
          <div className="space-y-4">
            <h2 className="text-white font-bold text-lg">Tus datos</h2>

            {account.ready && !account.session && (
              <button
                onClick={openAccount}
                className="w-full bg-gray-800 border border-yellow-500/40 rounded-xl p-3 flex items-center gap-3 text-left hover:bg-gray-700"
              >
                <User className="w-5 h-5 text-yellow-400 shrink-0" />
                <span className="text-sm text-gray-300">
                  <span className="text-white font-medium">Ingresa o crea tu cuenta</span> para que tus datos queden guardados y pedir mas rapido la proxima vez.
                </span>
              </button>
            )}

            <div>
              <label className="text-gray-400 text-sm block mb-1">Nombre</label>
              <input
                value={customerName}
                onChange={e => setCustomerName(e.target.value)}
                className="w-full bg-gray-800 border border-gray-700 text-white rounded-lg px-4 py-3 focus:border-yellow-500 focus:outline-none"
                placeholder="Tu nombre"
              />
            </div>

            <div>
              <label className="text-gray-400 text-sm block mb-1">Telefono</label>
              <input
                value={customerPhone}
                onChange={e => setCustomerPhone(e.target.value)}
                className="w-full bg-gray-800 border border-gray-700 text-white rounded-lg px-4 py-3 focus:border-yellow-500 focus:outline-none"
                placeholder="Tu telefono"
                type="tel"
              />
            </div>

            <div>
              <label className="text-gray-400 text-sm block mb-1">Entrega</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => setOrderType('delivery')}
                  className={`py-3 rounded-lg font-medium ${orderType === 'delivery' ? 'bg-yellow-500 text-gray-900' : 'bg-gray-800 text-gray-300 border border-gray-700'}`}
                >
                  Delivery
                </button>
                <button
                  onClick={() => setOrderType('retiro')}
                  className={`py-3 rounded-lg font-medium ${orderType === 'retiro' ? 'bg-yellow-500 text-gray-900' : 'bg-gray-800 text-gray-300 border border-gray-700'}`}
                >
                  Retiro en local
                </button>
              </div>
            </div>

            {orderType === 'delivery' && (
              <div>
                <label className="text-gray-400 text-sm block mb-1">Direccion</label>
                <input
                  value={customerAddress}
                  onChange={e => setCustomerAddress(e.target.value)}
                  className="w-full bg-gray-800 border border-gray-700 text-white rounded-lg px-4 py-3 focus:border-yellow-500 focus:outline-none"
                  placeholder="Calle y numero"
                />
                <input
                  value={customerAddressNotes}
                  onChange={e => setCustomerAddressNotes(e.target.value)}
                  className="w-full mt-2 bg-gray-800 border border-gray-700 text-white rounded-lg px-4 py-3 focus:border-yellow-500 focus:outline-none"
                  placeholder="Referencia: piso, depto, porton... (opcional)"
                />
              </div>
            )}

            <div>
              <label className="text-gray-400 text-sm block mb-1">Pago</label>
              {mercadoPagoEnabled ? (
                <div className="grid grid-cols-2 gap-2">
                  {([
                    { id: 'efectivo', label: 'Efectivo' },
                    { id: 'mercadopago', label: 'Tarjeta / Mercado Pago' },
                  ] as { id: PaymentMethod; label: string }[]).map(option => (
                    <button
                      key={option.id}
                      onClick={() => setPaymentMethod(option.id)}
                      className={`py-3 px-3 rounded-lg font-medium text-sm transition-colors ${
                        paymentMethod === option.id
                          ? 'bg-yellow-500 text-gray-900'
                          : 'bg-gray-800 border border-gray-700 text-gray-300 hover:bg-gray-700'
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="py-3 px-4 rounded-lg font-medium bg-yellow-500 text-gray-900 text-center">
                  Efectivo
                </div>
              )}
              {paymentMethod === 'efectivo' ? (
                <p className="text-gray-500 text-xs mt-2">
                  Pagas en efectivo al recibir o retirar tu pedido.
                </p>
              ) : account.session ? (
                <p className="text-gray-500 text-xs mt-2">
                  Pagas con tarjeta de credito, debito o dinero en cuenta de Mercado Pago, en un pago.
                  Te llevamos a Mercado Pago y tu pedido pasa a la cocina apenas se aprueba el pago.
                  Tenes 30 minutos para completarlo.
                </p>
              ) : (
                <div className="mt-2 bg-gray-800 border border-yellow-500/40 rounded-lg p-3 text-sm">
                  <p className="text-gray-300">Para pagar con tarjeta tenes que ingresar a tu cuenta.</p>
                  <button onClick={openAccount} className="text-yellow-400 font-medium mt-1 hover:underline">
                    Ingresar o crear cuenta
                  </button>
                </div>
              )}
            </div>

            {paymentMethod === 'efectivo' && (
              <div className="bg-gray-800 border border-gray-700 rounded-lg p-4">
                <label className="text-gray-400 text-sm flex items-center gap-1 mb-2">
                  <DollarSign className="w-4 h-4" />
                  Con cuanto vas a pagar?
                </label>
                <input
                  type="number"
                  value={cashInput}
                  onChange={e => setCashInput(e.target.value)}
                  className="w-full bg-gray-700 text-white text-xl font-bold px-4 py-3 rounded-lg border border-gray-600 focus:border-yellow-500 focus:outline-none text-center"
                  placeholder="0"
                  min="0"
                  step="100"
                />

                <div className="grid grid-cols-3 gap-2 mt-3">
                  {QUICK_CASH_AMOUNTS.map(amount => (
                    <button
                      key={amount}
                      onClick={() => setCashInput(String(amount))}
                      className={`py-2 rounded-lg text-sm font-medium transition-colors ${
                        cashInput === String(amount)
                          ? 'bg-yellow-500 text-gray-900'
                          : 'bg-gray-700 text-gray-300 hover:bg-gray-600'
                      }`}
                    >
                      ${amount.toLocaleString()}
                    </button>
                  ))}
                </div>

                {cashInput !== '' && Number(cashInput) > 0 && (
                  <div className={`rounded-lg p-3 mt-3 text-center ${
                    Number(cashInput) >= total ? 'bg-green-500/20 border border-green-500' : 'bg-red-500/20 border border-red-500'
                  }`}>
                    {Number(cashInput) >= total ? (
                      <>
                        <p className="text-green-400 text-xs mb-1">Vuelto</p>
                        <p className="text-green-400 text-2xl font-bold">${(Number(cashInput) - total).toLocaleString()}</p>
                      </>
                    ) : (
                      <>
                        <p className="text-red-400 text-xs mb-1">Falta</p>
                        <p className="text-red-400 text-2xl font-bold">${(total - Number(cashInput)).toLocaleString()}</p>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

            <div>
              <label className="text-gray-400 text-sm block mb-1">Notas (opcional)</label>
              <textarea
                value={notes}
                onChange={e => setNotes(e.target.value)}
                className="w-full bg-gray-800 border border-gray-700 text-white rounded-lg px-4 py-3 focus:border-yellow-500 focus:outline-none"
                placeholder="Aclaraciones sobre tu pedido"
                rows={2}
              />
            </div>

            {submitError && (
              <p className="text-red-400 text-sm">{submitError}</p>
            )}

            <div className="flex justify-between text-white font-bold text-lg pt-2">
              <span>Total</span>
              <span>${total.toLocaleString()}</span>
            </div>

            <button
              onClick={submitOrder}
              disabled={!canCheckout || submitting}
              className={`w-full font-bold py-3 rounded-xl flex items-center justify-center gap-2 ${
                canCheckout && !submitting
                  ? 'bg-yellow-500 hover:bg-yellow-600 text-gray-900'
                  : 'bg-gray-700 text-gray-400 cursor-not-allowed'
              }`}
            >
              {submitting ? <RefreshCw className="w-5 h-5 animate-spin" /> : <Check className="w-5 h-5" />}
              {paymentMethod === 'mercadopago' ? 'Ir a pagar' : 'Confirmar pedido'}
            </button>
          </div>
        )}

        {!mustCompleteProfile && view === 'confirmation' && (
          <div className="flex flex-col items-center text-center py-16 gap-4">
            <div className="bg-green-500/20 w-20 h-20 rounded-full flex items-center justify-center">
              <Check className="w-10 h-10 text-green-400" />
            </div>
            <h2 className="text-white font-bold text-2xl">Pedido confirmado</h2>
            <p className="text-gray-400">Tu numero de pedido es</p>
            <p className="text-yellow-400 font-bold text-4xl">#{confirmedOrderNumber}</p>
            {confirmedChangeAmount != null && confirmedChangeAmount > 0 && (
              <div className="bg-green-500/20 border border-green-500 rounded-lg px-6 py-3">
                <p className="text-green-400 text-xs mb-1">Llevamos de vuelto</p>
                <p className="text-green-400 text-2xl font-bold">${confirmedChangeAmount.toLocaleString()}</p>
              </div>
            )}
            <p className="text-gray-400 max-w-sm">
              Ya lo recibimos en el local. Te contactamos al telefono que dejaste para coordinar la entrega y el pago.
            </p>
            {account.session && (
              <button
                onClick={openAccount}
                className="mt-4 bg-yellow-500 hover:bg-yellow-600 text-gray-900 font-bold px-6 py-3 rounded-xl"
              >
                Seguir mi pedido
              </button>
            )}
            <button
              onClick={() => setView('catalog')}
              className={`${account.session ? '' : 'mt-4 '}bg-gray-800 border border-gray-700 text-white font-medium px-6 py-3 rounded-xl hover:bg-gray-700`}
            >
              Hacer otro pedido
            </button>
          </div>
        )}
      </main>

      {!mustCompleteProfile && view === 'catalog' && cart.length > 0 && (
        <button
          onClick={() => setView('cart')}
          className="fixed bottom-4 left-4 right-4 max-w-4xl mx-auto bg-yellow-500 hover:bg-yellow-600 text-gray-900 font-bold py-4 rounded-xl flex items-center justify-between px-6 shadow-lg"
        >
          <span className="flex items-center gap-2">
            <ShoppingCart className="w-5 h-5" />
            {itemCount} {itemCount === 1 ? 'producto' : 'productos'}
          </span>
          <span>${total.toLocaleString()}</span>
        </button>
      )}
    </div>
  );
}
