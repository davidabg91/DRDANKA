/**
 * Имейлите за въпросника (`/vaprosnik`): известие до д-р Николова и копие на
 * отговорите до клиента. Сървърен модул — ползва се от `/api/vaprosnik`.
 *
 * Env: RESEND_API_KEY (без него нищо не се праща), VAPROSNIK_FROM (подател,
 * по подразбиране адрес на домейна mail.haccpspokoystvie.bg).
 */

import { AUTHOR, SITE_URL } from "@/lib/siteConfig";
import type { AnswerSection } from "@/data/vaprosnik";

const DEFAULT_FROM = "Д-р Данка Николова <vaprosnik@mail.haccpspokoystvie.bg>";

/** Къде пристигат въпросниците. */
export const VAPROSNIK_INBOX = AUTHOR.email;

const esc = (raw: unknown) =>
  String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** Многоредов текст → HTML с нови редове. */
const multiline = (raw: string) => esc(raw).replace(/\r?\n/g, "<br>");

export interface VaprosnikEmailInput {
  id: string;
  group: number;
  groupTitle: string;
  siteName: string;
  firmName: string;
  contactName: string;
  clientEmail: string;
  phone: string;
  oferta: boolean;
  sections: AnswerSection[];
  /** Какво знаем за плащането от Stripe (ако клиентът идва от линк за плащане). */
  payment: { paid: boolean; amountEur: number; email: string; ref: string; productName: string } | null;
  marketingConsent: boolean;
  /** Качените файлове; `url` е временен линк, ако не са прикачени към писмото. */
  files: { field: string; name: string; url?: string }[];
  filesAttached: boolean;
  submittedAt: string;
}

function sectionsHtml(sections: AnswerSection[]): string {
  return sections
    .map(
      (s) => `<tr><td style="padding:18px 0 6px;font:700 11px/1.4 Arial,sans-serif;letter-spacing:.12em;text-transform:uppercase;color:#A4855C;">${esc(s.title)}</td></tr>
${s.rows
  .map(
    (r) => `<tr><td style="padding:9px 0;border-top:1px solid #EFE6D5;">
  <div style="font:12px/1.4 Arial,sans-serif;color:#6B6F69;">${esc(r.label)}</div>
  <div style="font:14px/1.5 Arial,sans-serif;color:#1B2421;margin-top:2px;">${multiline(r.value)}</div>
</td></tr>`
  )
  .join("")}`
    )
    .join("");
}

function sectionsText(sections: AnswerSection[]): string[] {
  return sections.flatMap((s) => ["", s.title.toUpperCase(), ...s.rows.map((r) => `${r.label}: ${r.value}`)]);
}

function shell(opts: { eyebrow: string; title: string; subtitle: string; body: string; footer: string }): string {
  return `<!doctype html>
<html lang="bg"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(opts.title)}</title></head>
<body style="margin:0;padding:0;background:#F3EAD9;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#F3EAD9;">
  <tr><td align="center" style="padding:24px 12px;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#FFFFFF;border-radius:20px;overflow:hidden;">
      <tr><td style="background:#0F382B;padding:26px 28px;">
        <div style="font:700 11px/1.4 Arial,sans-serif;letter-spacing:.18em;text-transform:uppercase;color:#C5A880;">${esc(opts.eyebrow)}</div>
        <div style="font:700 24px/1.25 Georgia,'Times New Roman',serif;color:#FAF6EE;margin-top:6px;">${esc(opts.title)}</div>
        <div style="font:13px/1.4 Arial,sans-serif;color:#B9C7BF;margin-top:6px;">${esc(opts.subtitle)}</div>
      </td></tr>
      ${opts.body}
      <tr><td style="background:#FAF6EE;padding:16px 28px;font:11px/1.6 Arial,sans-serif;color:#7A7F79;">${opts.footer}</td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;
}

function paymentLine(input: VaprosnikEmailInput): string {
  const p = input.payment;
  if (input.oferta) return "Запитване за оферта – без плащане.";
  if (!p) return "Плащането не е потвърдено автоматично – вижте посочения от клиента номер/имейл в отговорите.";
  if (!p.paid) return `Плащането в Stripe още НЕ е потвърдено (${p.ref}).`;
  return `Платено с карта: ${p.amountEur} € · ${p.productName || "промоция"} · ${p.email || "без имейл"} · ${p.ref}`;
}

/** Известието до д-р Николова: „Нов въпросник – Група N – [име на обекта]“. */
export function buildOwnerEmail(input: VaprosnikEmailInput): { subject: string; html: string; text: string } {
  const subject = `Нов въпросник – Група ${input.group} – ${input.siteName}${input.oferta ? " (запитване за оферта)" : ""}`;
  const pay = paymentLine(input);
  const paidOk = !!input.payment?.paid;
  const files = input.files.length
    ? input.filesAttached
      ? `Прикачени файлове: ${input.files.map((f) => f.name).join(", ")}`
      : "Файловете са твърде големи за прикачване – отворете ги от линковете (валидни 7 дни):"
    : "";
  const fileLinks = !input.filesAttached
    ? input.files
        .filter((f) => f.url)
        .map((f) => `<div style="margin-top:4px;"><a href="${esc(f.url)}" style="color:#0F382B;">${esc(f.name)}</a></div>`)
        .join("")
    : "";

  const body = `<tr><td style="padding:20px 28px 0;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${input.oferta ? "#FBF6EA" : paidOk ? "#EEF5EF" : "#FDF0EE"};border:1px solid ${input.oferta ? "#EBDDB9" : paidOk ? "#CFE3D2" : "#F2C7C0"};border-radius:12px;">
    <tr><td style="padding:12px 14px;font:14px/1.5 Arial,sans-serif;color:#1B2421;"><strong>${esc(pay)}</strong></td></tr>
  </table>
</td></tr>
<tr><td style="padding:14px 28px 0;font:14px/1.6 Arial,sans-serif;color:#1B2421;">
  <strong>${esc(input.contactName)}</strong> · <a href="tel:${esc(input.phone.replace(/[^\d+]/g, ""))}" style="color:#0F382B;">${esc(input.phone)}</a> · <a href="mailto:${esc(input.clientEmail)}" style="color:#0F382B;">${esc(input.clientEmail)}</a>
  ${files ? `<div style="margin-top:8px;font-size:13px;color:#6B6F69;">${esc(files)}${fileLinks}</div>` : ""}
</td></tr>
<tr><td style="padding:0 28px 20px;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0">${sectionsHtml(input.sections)}</table>
</td></tr>`;

  const html = shell({
    eyebrow: `Въпросник · Група ${input.group}`,
    title: input.siteName,
    subtitle: `${input.firmName} · ${input.groupTitle}`,
    body,
    footer: `Съгласие за полезни материали и оферти по имейл: <strong>${input.marketingConsent ? "ДА" : "не"}</strong> · Изпратен на ${esc(input.submittedAt)} · № ${esc(input.id)}<br>Отговорете на това писмо, за да пишете директно на клиента.`,
  });

  const text = [
    subject,
    pay,
    `${input.contactName} · ${input.phone} · ${input.clientEmail}`,
    ...(files ? [files, ...(!input.filesAttached ? input.files.filter((f) => f.url).map((f) => `${f.name}: ${f.url}`) : [])] : []),
    ...sectionsText(input.sections),
    "",
    `Съгласие за материали и оферти по имейл: ${input.marketingConsent ? "ДА" : "не"}`,
    `Изпратен на ${input.submittedAt} · № ${input.id}`,
  ].join("\n");

  return { subject, html, text };
}

/** Копието на отговорите до клиента. */
export function buildClientEmail(input: VaprosnikEmailInput): { subject: string; html: string; text: string } {
  const subject = `Въпросникът е получен – ${input.siteName}`;
  const intro = input.oferta
    ? "Благодаря, въпросникът е получен! До 1 работен ден ще се свържа с вас с индивидуална оферта. След потвърждаване на поръчката документацията е готова до 3–5 работни дни."
    : "Благодаря, въпросникът е получен! До 1 работен ден ще се свържа с вас, за да потвърдя поръчката или да уточня детайли. Документацията ще бъде готова до 3–5 работни дни след това.";
  const gift = input.oferta
    ? "Към всяка поръчка получавате и 1 месец безплатно „Дигитално спокойствие“ – достъпът се изпраща заедно с документите."
    : "Както обещахме, получавате и 1 месец безплатно „Дигитално спокойствие“ – достъпът ще ви бъде изпратен заедно с документите.";
  const contact = `Ако имате въпрос: ${AUTHOR.phone} или ${AUTHOR.email}.`;

  const body = `<tr><td style="padding:22px 28px 0;font:14px/1.65 Arial,sans-serif;color:#1B2421;">
  <p style="margin:0 0 12px;">${esc(intro)}</p>
  <p style="margin:0 0 12px;">${esc(gift)}</p>
  <p style="margin:0;">Ако имате въпрос: <a href="${AUTHOR.phoneTel}" style="color:#0F382B;font-weight:700;">${esc(AUTHOR.phone)}</a> или <a href="mailto:${esc(AUTHOR.email)}" style="color:#0F382B;font-weight:700;">${esc(AUTHOR.email)}</a>.</p>
  <p style="margin:14px 0 0;font:italic 15px/1.5 Georgia,'Times New Roman',serif;color:#0F382B;">д-р Данка Николова</p>
</td></tr>
<tr><td style="padding:10px 28px 0;font:700 15px/1.4 Georgia,'Times New Roman',serif;color:#0F382B;">Вашите отговори</td></tr>
<tr><td style="padding:0 28px 22px;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0">${sectionsHtml(input.sections)}</table>
</td></tr>`;

  const html = shell({
    eyebrow: `Въпросник · Група ${input.group}`,
    title: "Въпросникът е получен",
    subtitle: `${input.siteName} · ${input.firmName}`,
    body,
    footer: `Получавате това писмо, защото попълнихте въпросника на ${esc(SITE_URL.replace("https://", ""))}. Данните се използват само за изготвяне на поръчаната документация и връзка с вас по нея.`,
  });

  const text = [intro, "", gift, "", contact, "", "д-р Данка Николова", "", "ВАШИТЕ ОТГОВОРИ", ...sectionsText(input.sections)].join("\n");

  return { subject, html, text };
}

export interface EmailAttachment {
  filename: string;
  /** Съдържанието в base64. */
  content: string;
}

export async function sendVaprosnikEmail(opts: {
  to: string;
  replyTo: string;
  subject: string;
  html: string;
  text: string;
  attachments?: EmailAttachment[];
}): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { ok: false, error: "RESEND_API_KEY is not set" };
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.VAPROSNIK_FROM || DEFAULT_FROM,
        to: [opts.to],
        reply_to: opts.replyTo,
        subject: opts.subject,
        html: opts.html,
        text: opts.text,
        ...(opts.attachments?.length ? { attachments: opts.attachments } : {}),
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok || !body.id) return { ok: false, error: body.message || `HTTP ${res.status}` };
    return { ok: true, id: body.id };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
