import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function addHeadTag(tag: string, attrs: Record<string, string>) {
  const selector = `${tag}[${Object.entries(attrs).slice(0, 1).map(([k, v]) => `${k}="${v}"`).join('')}]`;
  if (document.head.querySelector(selector)) return;
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  document.head.appendChild(el);
}

// Solo la tienda se ofrece como app instalable (el sistema interno no carga el manifest)
export function setupStorePwa() {
  document.title = 'Napoleon Pizzeria - Pedidos online';
  addHeadTag('link', { rel: 'manifest', href: '/manifest-tienda.webmanifest' });
  addHeadTag('link', { rel: 'apple-touch-icon', href: '/icons/apple-touch-icon.png' });
  addHeadTag('meta', { name: 'apple-mobile-web-app-capable', content: 'yes' });
  addHeadTag('meta', { name: 'mobile-web-app-capable', content: 'yes' });
  addHeadTag('meta', { name: 'apple-mobile-web-app-title', content: 'Napoleon' });
  addHeadTag('meta', { name: 'apple-mobile-web-app-status-bar-style', content: 'black' });

  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register('/sw-tienda.js', { scope: '/' }).catch(() => {});
  }
}

function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function isIos() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

const DISMISS_KEY = 'napoleon-tienda-install-dismissed';

export function useInstallPrompt() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(isStandalone());
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISS_KEY) === '1');

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setInstalled(true);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferred) return;
    await deferred.prompt();
    const { outcome } = await deferred.userChoice;
    if (outcome === 'accepted') setInstalled(true);
    setDeferred(null);
  };

  const dismiss = () => {
    localStorage.setItem(DISMISS_KEY, '1');
    setDismissed(true);
  };

  return {
    // Android/Chrome: boton nativo de instalar. iPhone: hay que explicar "Compartir > Agregar a inicio".
    mode: installed || dismissed ? null : deferred ? 'prompt' as const : isIos() ? 'ios' as const : null,
    install,
    dismiss,
  };
}
