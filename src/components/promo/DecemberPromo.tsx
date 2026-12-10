import Link from "next/link";
import {
  PROMO_CARDS,
  PROMO_DEADLINE,
  PROMO_PRODUCTION_ROWS,
  QUOTE_HREF,
  findOffer,
  groupTitle,
  payHref,
} from "@/data/decemberPromo";
import { AUTHOR } from "@/lib/siteConfig";
import { GROUP_ICONS, GiftBoxIcon } from "./icons";

/**
 * Декемврийска промоция на началната страница: цени по групи обекти с бутони
 * за плащане. Данните и флагът за изключване са в `src/data/decemberPromo.ts`.
 *
 * Бутоните са обикновени <a> (не next/link): `/plati/<code>` създава плащане
 * в Stripe при всяко отваряне и не бива да се зарежда предварително.
 */
export default function DecemberPromo() {
  const FactoryIcon = GROUP_ICONS[7];

  return (
    <section id="promo" aria-labelledby="promo-title" className="scroll-mt-20 border-b border-brand-gold/25">
      {/* Тъмната лента със заглавието и подаръка */}
      <div className="relative overflow-hidden bg-[#0A1F18]">
        <div aria-hidden className="absolute -left-40 -bottom-56 w-[34rem] h-[34rem] rounded-full border border-brand-gold/10 pointer-events-none" />
        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-16 lg:py-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-end">
            <div className="lg:col-span-8">
              <p className="text-sm font-semibold text-brand-gold">
                Декемврийска промоция · до {PROMO_DEADLINE}
              </p>
              <h2
                id="promo-title"
                className="mt-3 font-logo text-4xl sm:text-5xl lg:text-[3.4rem] font-bold text-white tracking-tight leading-[1.06] max-w-2xl text-balance"
              >
                Месецът на чудесата за производители и търговци на храни
              </h2>
              <p className="mt-5 text-base sm:text-lg text-white/80 leading-relaxed max-w-xl">
                НАССР системи и Добри производствени и хигиенни практики (ДПХП) с{" "}
                <strong className="font-bold text-brand-gold whitespace-nowrap">−20% и повече</strong>. Изработени лично
                от д-р Данка Николова.
              </p>
            </div>

            <div className="lg:col-span-4">
              <div className="rounded-2xl bg-white/[0.07] border border-brand-gold/25 p-6">
                <div className="flex items-center gap-2.5 text-brand-gold">
                  <GiftBoxIcon className="h-5 w-5 shrink-0" />
                  <span className="text-xs font-bold">Подарък към всяка поръчка</span>
                </div>
                <p className="mt-3 font-logo text-2xl font-semibold text-white leading-snug">
                  1 месец безплатно „Дигитално спокойствие“
                </p>
                <p className="mt-2 text-sm text-white/65">Електронни записи по системата</p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Цените */}
      <div className="bg-gradient-to-r from-[#FAF6EE] via-[#F3EAD9] to-[#E9D9BF]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-14">
          <div id="promo-ceni" className="scroll-mt-24 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {PROMO_CARDS.map((card) => {
              const offer = findOffer(card.offerCode);
              if (!offer) return null;
              const Icon = GROUP_ICONS[card.group];
              return (
                <article
                  key={card.group}
                  className="flex flex-col rounded-2xl bg-[#FFFDF8] border border-brand-gold/25 p-6 shadow-[0_6px_24px_rgba(10,31,24,0.05)] hover:border-brand-gold/60 hover:shadow-[0_10px_30px_rgba(197,168,128,0.18)] transition-all duration-300"
                >
                  <div className="flex items-center gap-3">
                    <span className="grid place-items-center h-12 w-12 shrink-0 rounded-full bg-[#F1E6D2] text-brand-green">
                      <Icon className="h-6 w-6" />
                    </span>
                    <span className="text-sm font-medium text-brand-dark/60">Група {card.group}</span>
                  </div>

                  <h3 className="mt-4 font-serif text-xl font-bold text-brand-green leading-snug">
                    {groupTitle(card.group)}
                  </h3>
                  <p className="mt-3 text-sm text-brand-dark/70 leading-relaxed">{card.description}</p>

                  <div className="mt-auto pt-6">
                    <div className="border-t border-brand-green/10 pt-5 flex items-baseline gap-3">
                      <s className="text-sm text-brand-dark/50">
                        <span className="sr-only">Редовна цена: </span>
                        {offer.oldPriceEur} €
                      </s>
                      <span className="font-serif text-4xl font-bold text-brand-green leading-none">
                        <span className="sr-only">Промоционална цена: </span>
                        {offer.priceEur} €
                      </span>
                    </div>

                    {card.extra && (
                      <div className="mt-4 rounded-xl bg-[#F1E6D2]/80 px-4 py-3">
                        <p className="text-sm text-brand-dark/75">{card.extra.label}</p>
                        <p className="mt-0.5 text-sm">
                          <s className="text-brand-dark/50">{card.extra.oldPrice}</s>{" "}
                          <strong className="font-bold text-brand-green">{card.extra.price}</strong>
                        </p>
                      </div>
                    )}

                    <a
                      href={payHref(offer.code)}
                      rel="nofollow"
                      aria-label={`Поръчай и плати — Група ${card.group}, ${offer.priceEur} €`}
                      className="mt-5 flex items-center justify-center rounded-full bg-brand-green hover:bg-[#0A1F18] text-white font-bold text-sm px-6 py-3.5 transition-colors duration-300"
                    >
                      Поръчай и плати
                    </a>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Група 7 — Производство */}
          <div className="mt-6 rounded-3xl bg-[#0A1F18] px-6 py-8 sm:px-8 lg:px-10 lg:py-10">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10">
              <div className="lg:col-span-4">
                <div className="flex items-center gap-3">
                  <span className="grid place-items-center h-12 w-12 shrink-0 rounded-full bg-white/[0.08] text-brand-gold">
                    <FactoryIcon className="h-6 w-6" />
                  </span>
                  <span className="text-sm font-medium text-brand-gold">Група 7</span>
                </div>
                <h3 className="mt-4 font-serif text-3xl font-bold text-white">{groupTitle(7)}</h3>
                <p className="mt-3 text-sm text-white/65 leading-relaxed max-w-sm">
                  Пълна НАССР система с технологична документация според асортимента. Други производствени обекти – по
                  запитване.
                </p>
              </div>

              <ul className="lg:col-span-8 divide-y divide-white/10">
                {PROMO_PRODUCTION_ROWS.map((row) => {
                  const offer = "offerCode" in row ? findOffer(row.offerCode) : undefined;
                  const oldPrice = offer ? `${offer.oldPriceEur} €` : "quote" in row ? row.oldPrice : "";
                  const price = offer ? `${offer.priceEur} €` : "quote" in row ? row.price : "";
                  return (
                    <li
                      key={row.label}
                      className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-x-6 gap-y-2.5 py-4 first:pt-0 last:pb-0"
                    >
                      <span className="text-[15px] text-white/90">{row.label}</span>
                      <span className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                        <span className="flex items-baseline gap-3">
                          <s className="text-sm text-white/45">{oldPrice}</s>
                          <strong className="text-lg font-bold text-brand-gold whitespace-nowrap">{price}</strong>
                        </span>
                        {offer ? (
                          <a
                            href={payHref(offer.code)}
                            rel="nofollow"
                            aria-label={`Плати — ${row.label}, ${price}`}
                            className="inline-flex items-center justify-center min-w-[5.5rem] rounded-full bg-brand-gold hover:bg-brand-gold-light text-brand-dark font-bold text-sm px-5 py-2.5 transition-colors duration-300"
                          >
                            Плати
                          </a>
                        ) : (
                          <Link
                            href={QUOTE_HREF}
                            aria-label={`Оферта — ${row.label}`}
                            className="inline-flex items-center justify-center min-w-[5.5rem] rounded-full bg-brand-gold hover:bg-brand-gold-light text-brand-dark font-bold text-sm px-5 py-2.5 transition-colors duration-300"
                          >
                            Оферта
                          </Link>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>

          {/* Срок, телефон и двата бутона */}
          <div className="mt-10 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
            <p className="text-sm text-brand-dark/70 leading-relaxed max-w-xl">
              Документите са готови до 3–5 работни дни. Промоцията важи за поръчки до {PROMO_DEADLINE} Тел.{" "}
              <a href={AUTHOR.phoneTel} className="font-semibold text-brand-green whitespace-nowrap hover:text-brand-gold-dark">
                {AUTHOR.phone}
              </a>
            </p>
            <div className="flex flex-col sm:flex-row gap-3 shrink-0">
              <a
                href="#promo-ceni"
                className="inline-flex items-center justify-center rounded-full bg-brand-gold hover:bg-brand-gold-light text-brand-dark font-bold text-sm px-7 py-3.5 transition-colors duration-300"
              >
                Поръчайте сега
              </a>
              <Link
                href="/consultations#booking"
                className="inline-flex items-center justify-center rounded-full border border-brand-green/60 hover:border-brand-green hover:bg-brand-green hover:text-white text-brand-green font-bold text-sm px-7 py-3.5 transition-colors duration-300"
              >
                Безплатен 10-минутен разговор
              </Link>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
