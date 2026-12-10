import type { Metadata } from "next";
import { parseGroup } from "@/data/decemberPromo";
import { readPromoPayment } from "@/lib/promoPayments";
import VaprosnikForm from "./VaprosnikForm";

export const metadata: Metadata = {
  title: "Въпросник за изготвяне на документацията",
  description: "Въпросник след поръчка на НАССР система и ДПХП – по отговорите се изготвя документацията за обекта.",
  robots: { index: false, follow: false },
};

type Search = Promise<{ [key: string]: string | string[] | undefined }>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

/**
 * /vaprosnik?grupa=N[&session_id=cs_…][&oferta=1]
 *
 * След плащане Stripe връща клиента тук с номера на групата и сесията —
 * плащането се чете от Stripe и се попълва само. `oferta=1` е запитване за
 * оферта без плащане.
 */
export default async function VaprosnikPage({ searchParams }: { searchParams: Search }) {
  const query = await searchParams;
  const oferta = first(query.oferta) === "1";
  const sessionId = first(query.session_id);
  const payment = oferta || !sessionId ? null : await readPromoPayment(sessionId);
  const group = parseGroup(query.grupa) ?? parseGroup(payment?.group);

  return (
    <div className="bg-gradient-to-r from-[#FAF6EE] via-[#F3EAD9] to-[#E9D9BF]">
      <section className="bg-[#0A1F18] border-b border-brand-gold/20">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
          <p className="text-sm font-semibold text-brand-gold">
            {oferta ? "Запитване за оферта" : "След плащането"}
          </p>
          <h1 className="mt-3 font-logo text-4xl sm:text-5xl font-bold text-white tracking-tight leading-[1.08]">
            Въпросник за Вашия обект
          </h1>
          <p className="mt-5 text-base sm:text-lg text-white/80 leading-relaxed">
            {oferta
              ? "Моля, попълнете въпросника. Въз основа на отговорите ще получите индивидуална оферта, а след потвърждаване документацията е готова до 3–5 работни дни. Попълването отнема около 10 минути."
              : "След плащането моля попълнете въпросника. Въз основа на отговорите се изготвя документацията, която е готова до 3–5 работни дни. Попълването отнема около 10 минути."}
          </p>
        </div>
      </section>

      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 sm:py-14">
        <VaprosnikForm
          initialGroup={group}
          oferta={oferta}
          sessionId={payment ? payment.sessionId : ""}
          payment={
            payment && {
              paid: payment.paid,
              email: payment.email,
              amountEur: payment.amountEur,
              paymentRef: payment.paymentRef,
              productName: payment.productName,
              siteType: payment.siteType,
            }
          }
        />
      </div>
    </div>
  );
}
