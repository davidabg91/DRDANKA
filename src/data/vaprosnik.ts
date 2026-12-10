/**
 * Въпросникът след плащане (`/vaprosnik`) — полетата, проверките и
 * подреждането на отговорите за имейлите.
 *
 * Един източник за формата в браузъра и за сървъра (`/api/vaprosnik`),
 * за да не се разминават задължителните полета и текстовете.
 */

import { isValidEik } from "@/lib/eik";
import { PROMO_GROUPS, groupTitle, parseGroup, type PromoGroupNumber } from "@/data/decemberPromo";

export type Answers = Record<string, string>;

export interface UploadedFile {
  /** Път в Storage (непубличен). */
  path: string;
  name: string;
  size: number;
  type: string;
}
export type Uploads = Record<string, UploadedFile[]>;

export type FieldType =
  | "text"
  | "textarea"
  | "tel"
  | "email"
  | "eik"
  | "number"
  | "date"
  | "yesno"
  | "choice"
  | "group"
  | "files";

export interface Field {
  id: string;
  label: string;
  type: FieldType;
  required?: boolean;
  hint?: string;
  placeholder?: string;
  options?: { value: string; label: string }[];
  /** Допълнително поле, което се показва при определен отговор. */
  detail?: { id: string; label: string; when: string; required?: boolean; placeholder?: string };
  autoComplete?: string;
  /** Половин ширина на широк екран. */
  half?: boolean;
}

export interface Section {
  id: string;
  title: string;
  fields: Field[];
}

export const YES = "da";
export const NO = "ne";

/** Качване на файлове: общо до 10 MB на поле. */
export const UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
export const UPLOAD_MAX_FILES = 8;
export const UPLOAD_ACCEPT = "image/*,application/pdf,.pdf,.doc,.docx";
export const UPLOAD_FIELDS = ["photos", "labels"] as const;
export type UploadFieldId = (typeof UPLOAD_FIELDS)[number];

export function isAllowedUploadType(type: string, name: string): boolean {
  if (/^image\/(jpeg|png|webp|heic|heif|gif)$/.test(type)) return true;
  if (type === "application/pdf") return true;
  if (type === "application/msword") return true;
  if (type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") return true;
  // Някои телефони не подават тип за HEIC — тогава се гледа разширението.
  return type === "" && /\.(jpe?g|png|webp|heic|heif|pdf|docx?)$/i.test(name);
}

const COMPANY_FIELDS: Field[] = [
  { id: "firmName", label: "Наименование на фирмата", type: "text", required: true, autoComplete: "organization", half: true },
  { id: "eik", label: "ЕИК / БУЛСТАТ", type: "eik", required: true, hint: "9 или 13 цифри; 10 за физическо лице (напр. земеделски производител)", half: true },
  { id: "contactName", label: "Име на лицето за контакт", type: "text", required: true, autoComplete: "name", half: true },
  { id: "phone", label: "Телефон", type: "tel", required: true, autoComplete: "tel", half: true },
  { id: "email", label: "Имейл", type: "email", required: true, autoComplete: "email", half: true },
];

export const PAYMENT_FIELD: Field = {
  id: "paymentRef",
  label: "Номер на плащането или имейлът, с който е платено",
  type: "text",
  required: true,
  half: true,
};

const SITE_FIELDS: Field[] = [
  { id: "siteName", label: "Търговско име на обекта", type: "text", required: true, half: true },
  { id: "siteAddress", label: "Адрес на обекта", type: "text", required: true, autoComplete: "street-address", half: true },
  { id: "group", label: "Група на обекта", type: "group", required: true, half: true },
  { id: "siteType", label: "Вид на обекта", type: "text", required: true, placeholder: "напр. пицария, месарница", half: true },
  {
    id: "babh",
    label: "Регистриран ли е обектът в БАБХ?",
    type: "choice",
    required: true,
    options: [
      { value: "registered", label: "Да, с удостоверение" },
      { value: "in_progress", label: "В процес на регистрация" },
      { value: "new", label: "Нов обект" },
    ],
    detail: { id: "babhNumber", label: "Номер на удостоверението", when: "registered", required: true, placeholder: "№ …" },
  },
  { id: "workHours", label: "Работно време", type: "text", placeholder: "напр. пон–съб, 8:00–20:00", half: true },
  { id: "staffCount", label: "Брой служители, работещи с храни", type: "number", required: true, half: true },
  { id: "rooms", label: "Помещения", type: "textarea", required: true, placeholder: "търговска зала, кухня, склад, санитарни и др." },
  { id: "hotPoint", label: "Има ли топла точка или приготвяне на храна?", type: "yesno", required: true },
  { id: "fridges", label: "Хладилно оборудване", type: "textarea", required: true, placeholder: "брой хладилници, витрини, фризери, камери" },
  { id: "otherEquipment", label: "Друго оборудване", type: "textarea", placeholder: "фурна, фритюрник, скара, котлон, миялна машина" },
];

const ACTIVITY_FIELDS: Field[] = [
  { id: "foods", label: "Какви храни предлагате или произвеждате?", type: "textarea", required: true },
  {
    id: "chilled",
    label: "Има ли храни с охлаждане или замразяване?",
    type: "yesno",
    required: true,
    detail: { id: "chilledWhich", label: "Кои храни?", when: YES, required: true },
  },
  { id: "delivery", label: "Извършвате ли доставка до клиента?", type: "yesno", required: true },
  { id: "suppliers", label: "Основни доставчици", type: "textarea" },
  { id: "ddd", label: "Имате ли договор за ДДД?", type: "yesno", hint: "Дезинфекция, дезинсекция и дератизация." },
  { id: "existingDocs", label: "Има ли досегашна документация?", type: "yesno" },
  { id: "photos", label: "Снимки или план на обекта", type: "files", hint: "Снимки, PDF или Word – общо до 10 MB." },
  { id: "neededBy", label: "Кога ви е нужна документацията?", type: "date", half: true },
  { id: "extra", label: "Допълнителна информация", type: "textarea" },
];

const GROUP_FIELDS: Record<PromoGroupNumber, Field[]> = {
  1: [
    {
      id: "g1_bulk",
      label: "Насипни или само пакетирани храни?",
      type: "choice",
      required: true,
      options: [
        { value: "packaged", label: "Само пакетирани" },
        { value: "bulk", label: "Има и насипни" },
      ],
    },
    { id: "g1_produce", label: "Има ли щанд за плодове и зеленчуци?", type: "yesno", required: true },
  ],
  2: [
    { id: "g2_whereWhen", label: "Къде и кога работи обектът?", type: "textarea", required: true },
    { id: "g2_water", label: "Има ли течаща вода?", type: "yesno", required: true },
    { id: "g2_coldTransport", label: "Как се пазят храните хладни при транспорт?", type: "textarea", required: true },
    { id: "g2_vehicle", label: "Номер на МПС (за мобилен обект)", type: "text", half: true },
  ],
  3: [
    { id: "g3_machines", label: "Брой автомати и адреси", type: "textarea", required: true },
    { id: "g3_offer", label: "Какво предлагат автоматите?", type: "textarea", required: true },
    { id: "g3_service", label: "Кой ги зарежда и почиства?", type: "text", required: true },
  ],
  4: [
    { id: "g4_link", label: "Линк към сайта или профила", type: "text", required: true, placeholder: "https://…" },
    { id: "g4_delivery", label: "Как се доставят храните?", type: "textarea", required: true },
    { id: "g4_storage", label: "Има ли склад и къде?", type: "text", required: true },
    { id: "g4_chilled", label: "Има ли храни с режим на охлаждане?", type: "yesno", required: true },
  ],
  5: [
    { id: "g5_prepared", label: "Какво се приготвя или подгрява?", type: "textarea", required: true },
    { id: "g5_counter", label: "Има ли месо, риба или млечни продукти на щанд?", type: "yesno", required: true },
    { id: "g5_fleet", label: "За склад или транспорт: брой хладилни камери или превозни средства", type: "text" },
  ],
  6: [
    { id: "g6_seats", label: "Брой места", type: "text", required: true, half: true },
    { id: "g6_portions", label: "Порции на ден", type: "text", required: true, half: true },
    {
      id: "g6_deliveryCatering",
      label: "Предлагате ли доставка или кетъринг?",
      type: "choice",
      required: true,
      options: [
        { value: "none", label: "Не" },
        { value: "delivery", label: "Доставка" },
        { value: "catering", label: "Кетъринг" },
        { value: "both", label: "И двете" },
      ],
    },
    { id: "g6_vulnerable", label: "Обслужвате ли деца, болни или възрастни хора?", type: "yesno", required: true },
  ],
  7: [
    { id: "g7_products", label: "Списък на продуктите", type: "textarea", required: true },
    {
      id: "g7_process",
      label: "Технологичен процес",
      type: "textarea",
      required: true,
      hint: "Опишете накратко стъпките – от суровините до готовия продукт.",
    },
    { id: "g7_capacity", label: "Капацитет (кг или броя на ден)", type: "text", required: true, half: true },
    {
      id: "g7_sales",
      label: "Продажба на дребно, на едро или двете?",
      type: "choice",
      required: true,
      options: [
        { value: "retail", label: "На дребно" },
        { value: "wholesale", label: "На едро" },
        { value: "both", label: "И двете" },
      ],
    },
    { id: "labels", label: "Етикети", type: "files", hint: "Снимки или PDF на етикетите – общо до 10 MB." },
  ],
};

export interface FormMode {
  /** Запитване за оферта — без плащане (и без полето за номер на плащане). */
  oferta: boolean;
}

/** Разделите на въпросника за избраната група (null = още не е избрана). */
export function sectionsFor(group: PromoGroupNumber | null, mode: FormMode): Section[] {
  const sections: Section[] = [
    { id: "company", title: "Фирма и контакт", fields: mode.oferta ? COMPANY_FIELDS : [...COMPANY_FIELDS, PAYMENT_FIELD] },
    { id: "site", title: "Обектът", fields: SITE_FIELDS },
    { id: "activity", title: "Дейността", fields: ACTIVITY_FIELDS },
  ];
  if (group) {
    sections.push({
      id: "group",
      title: `Допълнителни въпроси за Група ${group} – ${groupTitle(group)}`,
      fields: GROUP_FIELDS[group],
    });
  }
  return sections;
}

const MAX_LEN: Partial<Record<FieldType, number>> = { textarea: 4000 };
const DEFAULT_MAX_LEN = 300;

const REQUIRED = "Полето е задължително.";

function checkField(field: Field, raw: string | undefined): string | null {
  const value = (raw ?? "").trim();
  if (!value) return field.required ? (field.type === "yesno" || field.type === "choice" || field.type === "group" ? "Моля, изберете отговор." : REQUIRED) : null;
  if (value.length > (MAX_LEN[field.type] ?? DEFAULT_MAX_LEN)) return "Текстът е твърде дълъг.";
  switch (field.type) {
    case "email":
      return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value) ? null : "Въведете валиден имейл адрес.";
    case "tel":
      return value.replace(/\D/g, "").length >= 7 && /^[0-9+()\s./-]+$/.test(value) ? null : "Въведете валиден телефонен номер.";
    case "eik": {
      if (!/^\d+$/.test(value) || ![9, 10, 13].includes(value.length)) return "ЕИК трябва да е от 9 или 13 цифри (10 за БУЛСТАТ на физическо лице).";
      // 10 цифри = БУЛСТАТ на физическо лице (земеделски производител, свободна професия) — без контролна цифра.
      if (value.length === 10) return null;
      return isValidEik(value) ? null : "Този ЕИК не е валиден – проверете цифрите.";
    }
    case "number":
      return /^\d{1,5}$/.test(value) ? null : "Въведете число.";
    case "date":
      return /^\d{4}-\d{2}-\d{2}$/.test(value) ? null : "Изберете дата.";
    case "yesno":
      return value === YES || value === NO ? null : "Моля, изберете отговор.";
    case "choice":
      return field.options?.some((o) => o.value === value) ? null : "Моля, изберете отговор.";
    case "group":
      return parseGroup(value) ? null : "Моля, изберете група.";
    default:
      return null;
  }
}

/** Проверява всички полета. Връща { идентификатор на поле: съобщение }. */
export function validateAnswers(answers: Answers, mode: FormMode): Record<string, string> {
  const errors: Record<string, string> = {};
  const group = parseGroup(answers.group);
  for (const section of sectionsFor(group, mode)) {
    for (const field of section.fields) {
      if (field.type === "files") continue;
      const err = checkField(field, answers[field.id]);
      if (err) errors[field.id] = err;
      const d = field.detail;
      if (d && (answers[field.id] ?? "") === d.when) {
        const detailErr = checkField({ id: d.id, label: d.label, type: "text", required: d.required }, answers[d.id]);
        if (detailErr) errors[d.id] = detailErr;
      }
    }
  }
  return errors;
}

/** Оставя само познатите полета за избраната група, подрязани. */
export function cleanAnswers(raw: unknown, mode: FormMode): Answers {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const pick = (id: string) => (typeof input[id] === "string" ? (input[id] as string).trim().slice(0, 5000) : "");
  const out: Answers = {};
  const group = parseGroup(pick("group"));
  for (const section of sectionsFor(group, mode)) {
    for (const field of section.fields) {
      if (field.type === "files") continue;
      out[field.id] = pick(field.id);
      if (field.detail) out[field.detail.id] = out[field.id] === field.detail.when ? pick(field.detail.id) : "";
    }
  }
  return out;
}

function fmtDate(iso: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)} г.` : iso;
}

function fmtSize(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Отговорът на едно поле като четим текст („Да – кои: …“). */
export function displayValue(field: Field, answers: Answers, uploads: Uploads): string {
  if (field.type === "files") {
    const files = uploads[field.id] || [];
    return files.map((f) => `${f.name} (${fmtSize(f.size)})`).join(", ");
  }
  const value = answers[field.id] || "";
  if (!value) return "";
  let text = value;
  if (field.type === "yesno") text = value === YES ? "Да" : "Не";
  else if (field.type === "choice") text = field.options?.find((o) => o.value === value)?.label ?? value;
  else if (field.type === "group") text = `Група ${value} – ${groupTitle(Number(value))}`;
  else if (field.type === "date") text = fmtDate(value);
  const detail = field.detail && value === field.detail.when ? answers[field.detail.id] : "";
  return detail ? `${text} – ${field.id === "babh" ? "№ " : ""}${detail}` : text;
}

export interface AnswerSection {
  title: string;
  rows: { label: string; value: string }[];
}

/** Попълнените отговори по раздели — за имейлите и записа. Празните се пропускат. */
export function answerSections(answers: Answers, uploads: Uploads, mode: FormMode): AnswerSection[] {
  const group = parseGroup(answers.group);
  return sectionsFor(group, mode)
    .map((section) => ({
      title: section.title,
      rows: section.fields
        .map((field) => ({ label: field.label, value: displayValue(field, answers, uploads) }))
        .filter((row) => row.value),
    }))
    .filter((section) => section.rows.length > 0);
}

export { PROMO_GROUPS, parseGroup, groupTitle };
export type { PromoGroupNumber };
