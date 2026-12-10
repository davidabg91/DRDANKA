import { NextRequest, NextResponse } from "next/server";
import { PROMO_ACTIVE, findOffer } from "@/data/decemberPromo";
import { PROMO_PAYMENTS_ENABLED, createPromoCheckout } from "@/lib/promoPayments";
import { AUTHOR, SITE_URL } from "@/lib/siteConfig";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /plati/<code> — линк за плащане на промоционална цена
 * (напр. /plati/grupa-6). Създава Stripe Checkout с цената от
 * `src/data/decemberPromo.ts` и пренасочва към него. След плащане Stripe
 * връща клиента на /vaprosnik?grupa=N&session_id=…
 *
 * Линкът може да се праща и директно на клиент (Viber, имейл).
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ kod: string }> }) {
  const { kod } = await params;
  const offer = findOffer(kod);
  if (!PROMO_ACTIVE || !offer) {
    return NextResponse.redirect(`${SITE_URL}/`, 303);
  }
  if (!PROMO_PAYMENTS_ENABLED()) {
    return unavailable(503);
  }
  try {
    return NextResponse.redirect(await createPromoCheckout(offer), 303);
  } catch (err) {
    console.error("Promo checkout error:", err);
    return unavailable(502);
  }
}

/** Кратка страница, когато Stripe не отговаря — с телефона и път назад. */
function unavailable(status: number) {
  const html = `<!doctype html>
<html lang="bg"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Плащането временно не е достъпно</title></head>
<body style="margin:0;background:#F3EAD9;font:16px/1.6 Arial,sans-serif;color:#1B2421;">
<div style="max-width:520px;margin:12vh auto;padding:32px 28px;background:#FFFDF8;border-radius:20px;text-align:center;">
<h1 style="font:700 26px/1.25 Georgia,serif;color:#0F382B;margin:0 0 12px;">Плащането с карта временно не е достъпно</h1>
<p style="margin:0 0 20px;">Моля, опитайте отново след малко или се обадете на <a href="${AUTHOR.phoneTel}" style="color:#0F382B;font-weight:700;">${AUTHOR.phone}</a>.</p>
<a href="/#promo" style="display:inline-block;background:#0F382B;color:#FAF6EE;font-weight:700;text-decoration:none;padding:13px 26px;border-radius:999px;">Обратно към цените</a>
</div></body></html>`;
  return new NextResponse(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}
