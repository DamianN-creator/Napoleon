import { Bike, Check, ChefHat, ClipboardCheck, PackageCheck, Store, XCircle } from 'lucide-react';
import type { MyOrder } from './useCustomerAccount';

type StepStatus = 'pendiente' | 'preparando' | 'listo' | 'enviado' | 'rendido';

interface Step {
  status: StepStatus;
  label: string;
  hint: string;
  Icon: typeof Check;
}

const DELIVERY_STEPS: Step[] = [
  { status: 'pendiente', label: 'Pedido recibido', hint: 'Ya lo tenemos en el local', Icon: ClipboardCheck },
  { status: 'preparando', label: 'En preparacion', hint: 'La cocina esta preparando tu pedido', Icon: ChefHat },
  { status: 'listo', label: 'Listo', hint: 'Esperando al cadete', Icon: PackageCheck },
  { status: 'enviado', label: 'En camino', hint: 'El cadete va para tu casa', Icon: Bike },
  { status: 'rendido', label: 'Entregado', hint: 'Que lo disfrutes!', Icon: Check },
];

const PICKUP_STEPS: Step[] = [
  { status: 'pendiente', label: 'Pedido recibido', hint: 'Ya lo tenemos en el local', Icon: ClipboardCheck },
  { status: 'preparando', label: 'En preparacion', hint: 'La cocina esta preparando tu pedido', Icon: ChefHat },
  { status: 'listo', label: 'Listo para retirar', hint: 'Te esperamos en Santa Fe 153', Icon: Store },
  { status: 'rendido', label: 'Retirado', hint: 'Que lo disfrutes!', Icon: Check },
];

export function isActiveOrder(order: MyOrder) {
  // 'pago_pendiente' cuenta como activo para refrescar seguido y mostrar el pedido apenas se paga
  return order.status !== 'rendido' && order.status !== 'cancelado' && order.status !== 'pago_vencido';
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
}

// Hora de cada estado: primero el historial; para pedidos viejos, los campos sueltos
function timeFor(order: MyOrder, status: string): string | null {
  const entry = order.statusHistory.find(h => h.status === status);
  if (entry?.at) return entry.at;
  if (status === 'pendiente') return order.createdAt;
  if (status === 'enviado') return order.sentAt;
  if (status === 'rendido') return order.deliveredAt;
  return null;
}

export default function OrderTracker({ order }: { order: MyOrder }) {
  if (order.status === 'cancelado') {
    const at = timeFor(order, 'cancelado');
    return (
      <div className="flex items-center gap-3 bg-red-500/10 border border-red-500/40 rounded-lg p-3">
        <XCircle className="w-5 h-5 text-red-400 shrink-0" />
        <div className="text-sm">
          <p className="text-red-300 font-medium">Pedido cancelado{at ? ` a las ${formatTime(at)}` : ''}</p>
          <p className="text-gray-400">Si tenes dudas, escribinos por WhatsApp.</p>
        </div>
      </div>
    );
  }

  const steps = order.orderType === 'retiro' ? PICKUP_STEPS : DELIVERY_STEPS;
  // Un pedido de retiro nunca pasa por "enviado"; si figura asi, lo mostramos como listo
  const effectiveStatus = order.orderType === 'retiro' && order.status === 'enviado' ? 'listo' : order.status;
  const currentIndex = Math.max(0, steps.findIndex(s => s.status === effectiveStatus));

  const preparingAt = timeFor(order, 'preparando');
  const readyEstimate = order.status === 'preparando' && order.estimatedTime && preparingAt
    ? new Date(new Date(preparingAt).getTime() + order.estimatedTime * 60000).toISOString()
    : null;

  return (
    <ol className="relative">
      {steps.map((step, index) => {
        const done = index < currentIndex;
        const current = index === currentIndex;
        const at = index <= currentIndex ? timeFor(order, step.status) : null;
        const last = index === steps.length - 1;
        return (
          <li key={step.status} className="flex gap-3">
            <div className="flex flex-col items-center">
              <span
                className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 border-2 ${
                  current && !last
                    ? 'bg-yellow-500 border-yellow-500 text-gray-900'
                    : done || (current && last)
                      ? 'bg-green-500 border-green-500 text-gray-900'
                      : 'bg-gray-800 border-gray-600 text-gray-500'
                }`}
              >
                <step.Icon className="w-4 h-4" />
              </span>
              {!last && <span className={`w-0.5 flex-1 min-h-[20px] ${done ? 'bg-green-500' : 'bg-gray-700'}`} />}
            </div>
            <div className={`pb-4 min-w-0 ${index > currentIndex ? 'opacity-50' : ''}`}>
              <p className={`text-sm font-medium ${current ? 'text-white' : 'text-gray-300'}`}>
                {step.label}
                {at && <span className="text-gray-500 font-normal"> · {formatTime(at)}</span>}
              </p>
              {current && <p className="text-xs text-gray-400">{step.hint}</p>}
              {step.status === 'enviado' && index <= currentIndex && order.cadeteName && (
                <p className="text-xs text-gray-300 mt-0.5 flex items-center gap-1">
                  <Bike className="w-3.5 h-3.5 text-yellow-400" />
                  Cadete: <span className="font-medium text-white">{order.cadeteName}</span>
                </p>
              )}
              {current && readyEstimate && (
                <p className="text-xs text-yellow-400 mt-0.5">Listo aprox. a las {formatTime(readyEstimate)}</p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
