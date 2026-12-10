/**
 * Декемврийска промоция „Месецът на чудесата“ — цени за НАССР системи и ДПХП.
 *
 * Един източник за: секцията на началната страница (`DecemberPromo`),
 * линковете за плащане (`/plati/<code>`) и въпросника (`/vaprosnik`).
 *
 * ИЗКЛЮЧВАНЕ: след 31.12.2026 г. сложете `PROMO_ACTIVE = false` — секцията
 * изчезва от началната страница и линковете за плащане спират да работят.
 * Въпросникът `/vaprosnik` остава достъпен за вече платилите.
 */
export const PROMO_ACTIVE = true;

export const PROMO_DEADLINE = "31.12.2026 г.";

/** Групите обекти — ползват се и в падащото меню на въпросника. */
export const PROMO_GROUPS = [
  { n: 1, title: "Стационарна търговия без обработка" },
  { n: 2, title: "Временни и подвижни обекти" },
  { n: 3, title: "Вендинг" },
  { n: 4, title: "Онлайн търговия с храни" },
  { n: 5, title: "Търговия с топла точка или охлаждане" },
  { n: 6, title: "Обществено хранене с пълен цикъл" },
  { n: 7, title: "Производство" },
] as const;

export type PromoGroupNumber = (typeof PROMO_GROUPS)[number]["n"];

export function parseGroup(raw: unknown): PromoGroupNumber | null {
  const n = Number(Array.isArray(raw) ? raw[0] : raw);
  return PROMO_GROUPS.some((g) => g.n === n) ? (n as PromoGroupNumber) : null;
}

export function groupTitle(n: number): string {
  return PROMO_GROUPS.find((g) => g.n === n)?.title ?? "";
}

/** Едно платимо предложение = един линк за плащане `/plati/<code>`. */
export interface PromoOffer {
  /** Кодът в адреса на линка за плащане. */
  code: string;
  group: PromoGroupNumber;
  /** Името на продукта в Stripe (разписка, табло). */
  productName: string;
  /** Какво се попълва във „Вид на обекта“ на въпросника (само за Група 7). */
  siteType?: string;
  oldPriceEur: number;
  priceEur: number;
}

export const PROMO_OFFERS: PromoOffer[] = [
  { code: "grupa-1", group: 1, productName: "НАССР – Група 1, Стационарна търговия без обработка", oldPriceEur: 150, priceEur: 120 },
  { code: "grupa-2", group: 2, productName: "НАССР – Група 2, Временни и подвижни обекти", oldPriceEur: 100, priceEur: 80 },
  { code: "grupa-3", group: 3, productName: "НАССР – Група 3, Вендинг", oldPriceEur: 90, priceEur: 70 },
  { code: "grupa-4", group: 4, productName: "НАССР – Група 4, Онлайн търговия с храни", oldPriceEur: 90, priceEur: 70 },
  { code: "grupa-5", group: 5, productName: "НАССР – Група 5, Търговия с топла точка или охлаждане", oldPriceEur: 175, priceEur: 140 },
  { code: "grupa-6", group: 6, productName: "НАССР – Група 6, Обществено хранене", oldPriceEur: 215, priceEur: 170 },
  { code: "grupa-7-hlyab-sladkarstvo", group: 7, productName: "НАССР – Група 7, Хлебопроизводство и сладкарски цех", siteType: "Хлебопроизводство, сладкарски цех", oldPriceEur: 250, priceEur: 200 },
  { code: "grupa-7-konservi", group: 7, productName: "НАССР – Група 7, Малък цех за консерви, туршии, лютеница", siteType: "Малък цех за консерви, туршии, лютеница", oldPriceEur: 315, priceEur: 250 },
  { code: "grupa-7-dobavki", group: 7, productName: "НАССР – Група 7, Производство на хранителни добавки", siteType: "Производство на хранителни добавки", oldPriceEur: 315, priceEur: 250 },
  { code: "grupa-7-malki-kolichestva", group: 7, productName: "НАССР – Група 7, Малки количества храни (ферми, домашни цехове)", siteType: "Малки количества храни (ферма, домашен цех)", oldPriceEur: 315, priceEur: 250 },
  { code: "grupa-7-napitki", group: 7, productName: "НАССР – Група 7, Производство на напитки", siteType: "Производство на напитки", oldPriceEur: 325, priceEur: 260 },
];

export function findOffer(code: string): PromoOffer | undefined {
  return PROMO_OFFERS.find((o) => o.code === code);
}

export const payHref = (code: string) => `/plati/${code}`;

/** Картите за групи 1–6 на началната страница. */
export const PROMO_CARDS: {
  group: PromoGroupNumber;
  description: string;
  offerCode: string;
  /** Отделен ред „от … €“ без собствен бутон (Група 6). */
  extra?: { label: string; oldPrice: string; price: string };
}[] = [
  {
    group: 1,
    description:
      "Магазин за пакетирани храни, магазин за плодове и зеленчуци, супермаркет без топла точка, кафе, бар, дискотека без приготвяне на храна, склад за търговия на едро и други обекти от тази категория",
    offerCode: "grupa-1",
  },
  {
    group: 2,
    description:
      "Щанд, сергия, пазарен обект, мобилен обект, каравана, фуудтрак, обект на панаир или събитие и други обекти от тази категория",
    offerCode: "grupa-2",
  },
  {
    group: 3,
    description: "Автомати за пакетирани храни и напитки, кафе автомати и други обекти от тази категория",
    offerCode: "grupa-3",
  },
  {
    group: 4,
    description: "Онлайн магазин, продажба през социални мрежи или платформи и други обекти от тази категория",
    offerCode: "grupa-4",
  },
  {
    group: 5,
    description:
      "Магазин с топла точка, супермаркет с топла точка или щандове за насипни храни, кафе-сладкарница, кафе-аперитив, месарница, рибен магазин, магазин за млечни продукти, хладилен склад, транспорт под температурен режим и други обекти от тази категория",
    offerCode: "grupa-5",
  },
  {
    group: 6,
    description:
      "Ресторант, механа, бирария, бистро, пицария, бързо хранене, дюнер, баничарница, закусвалня, кетъринг, хотелски ресторант и други обекти от тази категория",
    offerCode: "grupa-6",
    extra: { label: "Столова, детска кухня, кухня-майка", oldPrice: "от 250 €", price: "от 200 €" },
  },
];

/** Редовете в тъмната лента за Група 7 (Производство). */
export const PROMO_PRODUCTION_ROWS: (
  | { label: string; offerCode: string }
  | { label: string; quote: true; oldPrice: string; price: string }
)[] = [
  { label: "Хлебопроизводство, сладкарски цех", offerCode: "grupa-7-hlyab-sladkarstvo" },
  { label: "Малък цех за консерви, туршии, лютеница", offerCode: "grupa-7-konservi" },
  { label: "Производство на хранителни добавки", offerCode: "grupa-7-dobavki" },
  { label: "Малки количества храни (ферми, домашни цехове)", offerCode: "grupa-7-malki-kolichestva" },
  { label: "Производство на напитки", offerCode: "grupa-7-napitki" },
  { label: "Месопреработка, млекопреработка", quote: true, oldPrice: "от 375 €", price: "от 300 €" },
];

/** Въпросник без плащане — за редовете „Оферта“. */
export const QUOTE_HREF = "/vaprosnik?grupa=7&oferta=1";
