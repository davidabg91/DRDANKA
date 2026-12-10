import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebaseAdmin";
import { sendTelegramNotification } from "@/lib/telegram";
import { answerSections, cleanAnswers, groupTitle, parseGroup, validateAnswers, type UploadFieldId } from "@/data/vaprosnik";
import { linkQuestionnaireToOrder, readPromoPayment } from "@/lib/promoPayments";
import { UPLOADS_ENABLED, downloadUpload, signedReadUrl, verifyUploads } from "@/lib/vaprosnikUploads";
import {
  VAPROSNIK_INBOX,
  buildClientEmail,
  buildOwnerEmail,
  sendVaprosnikEmail,
  type EmailAttachment,
  type VaprosnikEmailInput,
} from "@/lib/vaprosnikEmail";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Над този общ размер файловете не се прикачват към писмото, а се дават като линкове. */
const ATTACH_LIMIT_BYTES = 18 * 1024 * 1024;

const tgEsc = (raw: string) => raw.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * POST /api/vaprosnik
 * Body: { answers, oferta, sessionId?, uploadId?, uploads?, consent: true, marketing }
 *
 * Записва въпросника в Firestore (`questionnaires/{id}` — без правило за
 * достъп от браузъра, чете се само през сървъра/конзолата), праща го на
 * д-р Николова с файловете и копие на отговорите до клиента.
 */
export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }

  // Скрито поле срещу ботове: хората не го виждат и не го попълват.
  if (typeof body.website === "string" && body.website.trim()) {
    return NextResponse.json({ ok: true });
  }
  if (body.consent !== true) {
    return NextResponse.json({ error: "consent_required" }, { status: 400 });
  }

  const mode = { oferta: body.oferta === true };
  const answers = cleanAnswers(body.answers, mode);
  const fields = validateAnswers(answers, mode);
  const group = parseGroup(answers.group);
  if (!group || Object.keys(fields).length > 0) {
    return NextResponse.json({ error: "invalid_fields", fields }, { status: 400 });
  }

  try {
    const uploadFields: UploadFieldId[] = group === 7 ? ["photos", "labels"] : ["photos"];
    const [uploads, payment] = await Promise.all([
      verifyUploads(body.uploads, body.uploadId, uploadFields).catch((err) => {
        console.error("Vaprosnik verifyUploads failed:", err);
        return {};
      }),
      mode.oferta ? Promise.resolve(null) : readPromoPayment(body.sessionId),
    ]);

    const now = new Date();
    const id = `v_${now.getTime()}_${Math.random().toString(36).slice(2, 7)}`;
    const submittedAt = now.toLocaleString("bg-BG", {
      timeZone: "Europe/Sofia",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
    const marketingConsent = body.marketing === true;
    const sections = answerSections(answers, uploads, mode);
    const allFiles = Object.entries(uploads).flatMap(([field, files]) => files.map((f) => ({ field, ...f })));

    // 1. Запис — непубличен (Admin SDK; правилата отказват всичко от браузъра).
    let saved = false;
    try {
      await adminDb()
        .collection("questionnaires")
        .doc(id)
        .set({
          id,
          createdAt: now.toISOString(),
          status: "new",
          seenByAdmin: false,
          group,
          groupTitle: groupTitle(group),
          oferta: mode.oferta,
          siteName: answers.siteName,
          firmName: answers.firmName,
          email: answers.email.toLowerCase(),
          phone: answers.phone,
          answers,
          files: uploads,
          payment,
          privacyConsentAt: now.toISOString(),
          marketingConsent,
        });
      saved = true;
    } catch (err) {
      console.error("Vaprosnik save failed:", err);
    }

    // 2. Имейл до д-р Николова — с файловете (или с линкове, ако са твърде големи).
    const emailInput: VaprosnikEmailInput = {
      id,
      group,
      groupTitle: groupTitle(group),
      siteName: answers.siteName,
      firmName: answers.firmName,
      contactName: answers.contactName,
      clientEmail: answers.email,
      phone: answers.phone,
      oferta: mode.oferta,
      sections,
      payment: payment && {
        paid: payment.paid,
        amountEur: payment.amountEur,
        email: payment.email,
        ref: payment.paymentRef,
        productName: payment.productName,
      },
      marketingConsent,
      files: allFiles.map((f) => ({ field: f.field, name: f.name })),
      filesAttached: true,
      submittedAt,
    };

    let attachments: EmailAttachment[] = [];
    const totalBytes = allFiles.reduce((n, f) => n + f.size, 0);
    if (allFiles.length && totalBytes <= ATTACH_LIMIT_BYTES) {
      try {
        attachments = await Promise.all(
          allFiles.map(async (f) => ({ filename: f.name, content: (await downloadUpload(f.path)).toString("base64") }))
        );
      } catch (err) {
        console.error("Vaprosnik attachment download failed:", err);
        attachments = [];
      }
    }
    const withLinks = async (): Promise<VaprosnikEmailInput> => ({
      ...emailInput,
      filesAttached: false,
      files: await Promise.all(
        allFiles.map(async (f) => ({ field: f.field, name: f.name, url: await signedReadUrl(f.path).catch(() => undefined) }))
      ),
    });

    let ownerInput = allFiles.length && !attachments.length ? await withLinks() : emailInput;
    let ownerMail = buildOwnerEmail(ownerInput);
    let ownerRes = await sendVaprosnikEmail({ to: VAPROSNIK_INBOX, replyTo: answers.email, ...ownerMail, attachments });
    if (!ownerRes.ok && attachments.length) {
      // Писмото с прикачени файлове не мина — праща се без тях, с линкове.
      console.error("Vaprosnik owner email with attachments failed:", ownerRes.error);
      ownerInput = await withLinks();
      ownerMail = buildOwnerEmail(ownerInput);
      ownerRes = await sendVaprosnikEmail({ to: VAPROSNIK_INBOX, replyTo: answers.email, ...ownerMail });
    }
    if (!ownerRes.ok) console.error("Vaprosnik owner email failed:", ownerRes.error);

    // Нито запис, нито писмо → клиентът трябва да опита пак (нищо не е стигнало).
    const dryRun = !saved && !ownerRes.ok && process.env.NODE_ENV !== "production" && !process.env.RESEND_API_KEY && !UPLOADS_ENABLED();
    if (!saved && !ownerRes.ok && !dryRun) {
      return NextResponse.json({ error: "delivery_failed" }, { status: 502 });
    }

    // 3. Копие на отговорите до клиента.
    const clientMail = buildClientEmail(emailInput);
    const clientRes = await sendVaprosnikEmail({ to: answers.email, replyTo: VAPROSNIK_INBOX, ...clientMail });
    if (!clientRes.ok && !dryRun) console.error("Vaprosnik client email failed:", clientRes.error);

    // 4. Следи: резултатът от писмата, връзка с платената поръчка, Telegram.
    if (saved) {
      await adminDb()
        .collection("questionnaires")
        .doc(id)
        .set(
          {
            ownerEmail: ownerRes.ok ? { id: ownerRes.id } : { error: ownerRes.error },
            clientEmail: clientRes.ok ? { id: clientRes.id } : { error: clientRes.error },
          },
          { merge: true }
        )
        .catch((err) => console.error("Vaprosnik delivery log failed:", err));
      if (payment) await linkQuestionnaireToOrder(payment, id).catch((err) => console.error("Vaprosnik order link failed:", err));
    }
    // При пробно изпълнение (локално, без ключове) не се праща нищо навън.
    if (!dryRun) await sendTelegramNotification(
      `📝 <b>НОВ ВЪПРОСНИК – Група ${group}</b>${mode.oferta ? " (запитване за оферта)" : ""}\n\n` +
        `🏪 <b>${tgEsc(answers.siteName)}</b> · ${tgEsc(answers.firmName)}\n` +
        `👤 ${tgEsc(answers.contactName)} · ${tgEsc(answers.phone)}\n` +
        `📧 ${tgEsc(answers.email)}\n` +
        (payment?.paid ? `💰 Платено: ${payment.amountEur} €\n` : mode.oferta ? "" : `⚠️ Плащането не е потвърдено автоматично\n`) +
        (ownerRes.ok ? `\nПълните отговори са на имейла.` : `\n⚠️ Имейлът не беше изпратен — отговорите са записани (№ ${id}).`)
    ).catch(() => false);

    return NextResponse.json({
      ok: true,
      id,
      ...(dryRun ? { dryRun: true, preview: { owner: ownerMail, client: clientMail } } : {}),
    });
  } catch (err) {
    console.error("Vaprosnik API error:", err);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
