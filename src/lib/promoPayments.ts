/**
 * Плащания за декемврийската промоция (НАССР / ДПХП по групи обекти).
 *
 * Сървърен модул. Линкът `/plati/<code>` създава Stripe Checkout с точната
 * цена от `src/data/decemberPromo.ts`; след плащане Stripe връща клиента на
 * `/vaprosnik?grupa=N&session_id=…`, а въпросникът чете плащането оттук.
 */

import type Stripe from "stripe";
import { stripe } from "@/lib/stripe";
import { adminDb } from "@/lib/firebaseAdmin";
import { sendTelegramNotification } from "@/lib/telegram";
import { SITE_URL } from "@/lib/siteConfig";
import { PROMO_DEADLINE, findOffer, type PromoOffer } from "@/data/decemberPromo";

export const PROMO_PAYMENTS_ENABLED = () => !!process.env.STRIPE_SECRET_KEY;

export const isCheckoutSessionId = (raw: unknown): raw is string =>
  typeof raw === "string" && /^cs_[A-Za-z0-9_]{10,200}$/.test(raw);

/** Създава страницата за плащане в Stripe и връща адреса ѝ. */
export async function createPromoCheckout(offer: PromoOffer): Promise<string> {
  const metadata = { kind: "promo", promoCode: offer.code, group: String(offer.group) };
  const session = await stripe().checkout.sessions.create({
    mode: "payment",
    locale: "bg",
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "eur",
          unit_amount: Math.round(offer.priceEur * 100),
          product_data: {
            name: offer.productName,
            description: `Декемврийска промоция до ${PROMO_DEADLINE} Редовна цена: ${offer.oldPriceEur} €.`,
          },
        },
      },
    ],
    metadata,
    payment_intent_data: { metadata, description: offer.productName },
    custom_text: {
      submit: {
        message: `След плащането ще попълните кратък въпросник, по който се изготвя документацията. С плащането приемате [Общите условия](${SITE_URL}/terms).`,
      },
    },
    success_url: `${SITE_URL}/vaprosnik?grupa=${offer.group}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${SITE_URL}/#promo`,
  });
  if (!session.url) throw new Error("no_checkout_url");
  return session.url;
}

/** Това, което въпросникът знае за плащането. */
export interface PromoPayment {
  sessionId: string;
  paid: boolean;
  email: string;
  name: string;
  amountEur: number;
  /** Номерът на плащането в Stripe (pi_…) — по него се намира в таблото. */
  paymentRef: string;
  offerCode: string;
  group: number | null;
  productName: string;
  /** Предлага се за „Вид на обекта“ (Група 7). */
  siteType: string;
}

function toPayment(session: Stripe.Checkout.Session): PromoPayment | null {
  if (session.metadata?.kind !== "promo") return null;
  const offer = findOffer(session.metadata.promoCode || "");
  const pi = session.payment_intent;
  return {
    sessionId: session.id,
    paid: session.payment_status === "paid",
    email: (session.customer_details?.email || session.customer_email || "").trim().toLowerCase(),
    name: session.customer_details?.name || "",
    amountEur: (session.amount_total || 0) / 100,
    paymentRef: (typeof pi === "string" ? pi : pi?.id) || session.id,
    offerCode: offer?.code || session.metadata.promoCode || "",
    group: offer?.group ?? (Number(session.metadata.group) || null),
    productName: offer?.productName || "",
    siteType: offer?.siteType || "",
  };
}

/** Чете плащането от Stripe. null = няма такова / не е от промоцията / Stripe не е настроен. */
export async function readPromoPayment(sessionId: unknown): Promise<PromoPayment | null> {
  if (!PROMO_PAYMENTS_ENABLED() || !isCheckoutSessionId(sessionId)) return null;
  try {
    return toPayment(await stripe().checkout.sessions.retrieve(sessionId));
  } catch (err) {
    console.error("readPromoPayment failed:", err);
    return null;
  }
}

/**
 * Webhook: платена промо поръчка. Записва я в `promoOrders/{sessionId}` и
 * известява по Telegram — така поръчката се вижда, дори клиентът да не
 * попълни въпросника веднага. Идемпотентно (повторните доставки не правят нищо).
 */
export async function recordPromoPayment(session: Stripe.Checkout.Session): Promise<void> {
  const payment = toPayment(session);
  if (!payment || !payment.paid) return;
  const ref = adminDb().collection("promoOrders").doc(payment.sessionId);
  try {
    await ref.create({ ...payment, paidAt: new Date().toISOString(), questionnaireId: null });
  } catch (err) {
    // 6 = ALREADY_EXISTS → вече е записана (повторна доставка или въпросникът е изпреварил).
    if ((err as { code?: number }).code === 6) return;
    throw err;
  }
  await sendTelegramNotification(
    `💶 <b>ПЛАТЕНА ПРОМО ПОРЪЧКА</b>\n\n` +
      `📋 ${escapeHtml(payment.productName || payment.offerCode)}\n` +
      `💰 <b>${payment.amountEur} €</b>\n` +
      `📧 ${escapeHtml(payment.email || "—")}${payment.name ? ` · ${escapeHtml(payment.name)}` : ""}\n\n` +
      `Очаква се въпросникът от клиента.`
  );
}

/** Свързва платената поръчка с изпратения въпросник. */
export async function linkQuestionnaireToOrder(payment: PromoPayment, questionnaireId: string): Promise<void> {
  if (!payment.paid) return;
  await adminDb()
    .collection("promoOrders")
    .doc(payment.sessionId)
    .set({ ...payment, questionnaireId, questionnaireAt: new Date().toISOString() }, { merge: true });
}

function escapeHtml(raw: string): string {
  return raw.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
