import type { Metadata } from "next";
import Link from "next/link";
import { AUTHOR } from "@/lib/siteConfig";

export const metadata: Metadata = {
  title: "Въпросникът е получен",
  robots: { index: false, follow: false },
};

type Search = Promise<{ [key: string]: string | string[] | undefined }>;

/** Страницата след изпратен въпросник. `?oferta=1` — запитване за оферта без плащане. */
export default async function VaprosnikThanksPage({ searchParams }: { searchParams: Search }) {
  const oferta = (await searchParams).oferta === "1";

  return (
    <div className="min-h-[70vh] flex items-center justify-center px-4 py-16 bg-gradient-to-r from-[#FAF6EE] via-[#F3EAD9] to-[#E9D9BF]">
      <div className="w-full max-w-xl rounded-3xl overflow-hidden border border-brand-gold/25 bg-[#FFFDF8] shadow-[0_20px_50px_rgba(10,31,24,0.10)]">
        <div className="bg-[#0A1F18] px-6 py-9 sm:px-10 text-center">
          <svg
            viewBox="0 0 48 48"
            className="h-14 w-14 mx-auto text-brand-gold plan-pop"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <circle cx="24" cy="24" r="20" />
            <path d="M15 24.5l6 6 12-13" className="plan-draw" />
          </svg>
          <h1 className="mt-4 font-logo text-3xl sm:text-4xl font-bold text-white leading-tight">
            Благодаря, въпросникът е получен!
          </h1>
        </div>

        <div className="px-6 py-8 sm:px-10 space-y-4 text-[15px] leading-relaxed text-brand-dark/85">
          {oferta ? (
            <>
              <p>До 1 работен ден ще се свържа с вас с индивидуална оферта.</p>
              <p>След потвърждаване на поръчката документацията ще бъде готова до 3–5 работни дни.</p>
              <p>
                Към всяка поръчка получавате и 1 месец безплатно „Дигитално спокойствие“ – достъпът се изпраща заедно
                с документите.
              </p>
            </>
          ) : (
            <>
              <p>До 1 работен ден ще се свържа с вас, за да потвърдя поръчката или да уточня детайли.</p>
              <p>Документацията ще бъде готова до 3–5 работни дни след това.</p>
              <p>
                Както обещахме, получавате и 1 месец безплатно „Дигитално спокойствие“ – достъпът ще ви бъде изпратен
                заедно с документите.
              </p>
            </>
          )}
          <p>
            Ако имате въпрос:{" "}
            <a href={AUTHOR.phoneTel} className="font-bold text-brand-green whitespace-nowrap hover:text-brand-gold-dark">
              {AUTHOR.phone}
            </a>{" "}
            или{" "}
            <a href={`mailto:${AUTHOR.email}`} className="font-bold text-brand-green break-words hover:text-brand-gold-dark">
              {AUTHOR.email}
            </a>
            .
          </p>
          <p className="pt-2 font-logo text-xl italic font-semibold text-brand-green">д-р Данка Николова</p>

          <div className="pt-4 border-t border-brand-green/10 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <p className="text-xs text-brand-dark/55">Копие на отговорите е изпратено на Вашия имейл.</p>
            <Link
              href="/"
              className="inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-full border border-brand-green/50 px-6 py-2.5 text-sm font-bold text-brand-green hover:bg-brand-green hover:text-white transition-colors"
            >
              Към началната страница
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
