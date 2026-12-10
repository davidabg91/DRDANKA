/**
 * Икони за групите обекти в промоционалната секция — нарисувани за сайта
 * (без стандартните „ИИ“ символи). Стил като lucide: 24×24, линия, currentColor.
 */

import type { ComponentType, SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

const base: IconProps = {
  xmlns: "http://www.w3.org/2000/svg",
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.7,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
};

/** Група 1 — магазин с вълнообразен сенник, врата и рафт със стока. */
export function ShopFrontIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M4.5 3.5h15L21 8.2q-1.5 2-3 0q-1.5 2-3 0q-1.5 2-3 0q-1.5 2-3 0q-1.5 2-3 0q-1.5 2-3 0z" />
      <path d="M5 10.6v8.9a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-8.9" />
      <path d="M8 20.5v-5.2a.8.8 0 0 1 .8-.8h2.4a.8.8 0 0 1 .8.8v5.2" />
      <path d="M14.5 14.5h2.5M14.5 17h2.5" />
    </svg>
  );
}

/** Група 2 — сергия на колела с раиран навес (подвижен обект). */
export function MarketStallIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M3 9.5l2-5.5h14l2 5.5z" />
      <path d="M9 4l-1 5.5M15 4l1 5.5M12 4v5.5" />
      <path d="M5 9.5v7.5M19 9.5v7.5" />
      <path d="M4 13h16v4H4z" />
      <circle cx="8" cy="19.2" r="1.6" />
      <circle cx="16" cy="19.2" r="1.6" />
    </svg>
  );
}

/** Група 3 — вендинг автомат: витрина с рафтове, бутони и улей за взимане. */
export function VendingMachineIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="5" y="2.5" width="14" height="19" rx="1.6" />
      <rect x="7.5" y="5" width="6" height="8.5" rx="0.6" />
      <path d="M7.5 9.2h6" />
      <path d="M16.2 5.6v.1M16.2 8.2v.1M16.2 10.8v.1" strokeWidth="2.2" />
      <rect x="8" y="16" width="8" height="2.6" rx="0.6" />
    </svg>
  );
}

/** Група 4 — екран на компютър с пазарска кошница (онлайн поръчка). */
export function OnlineOrderIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="2.5" y="4" width="19" height="12.5" rx="1.6" />
      <path d="M9 20.5h6M12 16.5v4" />
      <path d="M8 9h8l-1 4.2H9z" />
      <path d="M10.3 9l1-2M13.7 9l-1-2" />
    </svg>
  );
}

/** Група 5 — термометър между пара (топла точка) и снежинка (охлаждане). */
export function HotColdIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M10 13.2V5a2 2 0 0 1 4 0v8.2a4 4 0 1 1-4 0z" />
      <path d="M12 9v6.2" />
      <circle cx="12" cy="16.8" r="1.1" fill="currentColor" stroke="none" />
      <path d="M19.5 4v6M17 5.5l5 3M22 5.5l-5 3" />
      <path d="M4.5 4.5q-1.6 1.4 0 2.8t0 2.8" />
    </svg>
  );
}

/** Група 6 — готварска шапка (кухня с пълен цикъл). */
export function ChefHatIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M7 14.5a4 4 0 0 1-.7-7.9 5.8 5.8 0 0 1 11.4 0A4 4 0 0 1 17 14.5" />
      <path d="M7 14.5V19a1.5 1.5 0 0 0 1.5 1.5h7A1.5 1.5 0 0 0 17 19v-4.5" />
      <path d="M7 17.2h10" />
      <path d="M10 11.5v2.2M14 11.5v2.2" />
    </svg>
  );
}

/** Група 7 — производствен цех с назъбен покрив, комин и прозорци. */
export function FactoryIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M3 20.5V11l5 3.2V11l5 3.2V11l5 3.2V4.5h3v16z" />
      <path d="M3 20.5h18" />
      <path d="M7 17.5h2M11.5 17.5h2M16 17.5h2" />
    </svg>
  );
}

/** Подаръкът — кутия с панделка. */
export function GiftBoxIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="3.5" y="8" width="17" height="4" rx="0.8" />
      <path d="M5 12v7.5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V12" />
      <path d="M12 8v12.5" />
      <path d="M12 8C10 3.5 6 4.5 7 6.8 7.6 8 10 8 12 8zM12 8c2-4.5 6-3.5 5-1.2C16.4 8 14 8 12 8z" />
    </svg>
  );
}

export const GROUP_ICONS: Record<number, ComponentType<IconProps>> = {
  1: ShopFrontIcon,
  2: MarketStallIcon,
  3: VendingMachineIcon,
  4: OnlineOrderIcon,
  5: HotColdIcon,
  6: ChefHatIcon,
  7: FactoryIcon,
};
