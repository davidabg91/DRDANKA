"use client";

/**
 * Формата на въпросника. Полетата и проверките идват от `src/data/vaprosnik.ts`
 * (същите ползва и сървърът), отговорите се пращат на `/api/vaprosnik`.
 * Попълненото се пази в браузъра, докато въпросникът не бъде изпратен —
 * презареждане на страницата не губи отговорите.
 */

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, FileText, Loader2, Paperclip, X } from "lucide-react";
import {
  NO,
  PROMO_GROUPS,
  UPLOAD_ACCEPT,
  UPLOAD_MAX_BYTES,
  UPLOAD_MAX_FILES,
  YES,
  isAllowedUploadType,
  parseGroup,
  sectionsFor,
  validateAnswers,
  type Answers,
  type Field,
  type PromoGroupNumber,
} from "@/data/vaprosnik";
import { AUTHOR } from "@/lib/siteConfig";

interface PaymentInfo {
  paid: boolean;
  email: string;
  amountEur: number;
  paymentRef: string;
  productName: string;
  siteType: string;
}

interface Props {
  initialGroup: PromoGroupNumber | null;
  oferta: boolean;
  sessionId: string;
  payment: PaymentInfo | null;
}

interface FileEntry {
  key: string;
  name: string;
  size: number;
  type: string;
  status: "uploading" | "done" | "error";
  path?: string;
}

const DRAFT_KEY = "vaprosnik_draft_v1";

const inputClass =
  "w-full rounded-xl border bg-[#FFFFFF] px-4 py-3 text-base text-brand-dark placeholder:text-brand-dark/35 transition-colors focus:outline-none focus:border-brand-green focus:ring-2 focus:ring-brand-gold/40";

const fmtSize = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

const randomId = (len: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(len)), (b) => (b % 36).toString(36)).join("");

function FieldLabel({ field, htmlFor, as = "label" }: { field: Pick<Field, "label" | "required">; htmlFor?: string; as?: "label" | "legend" }) {
  const Tag = as;
  return (
    <Tag htmlFor={as === "label" ? htmlFor : undefined} className="block text-sm font-semibold text-brand-dark mb-2">
      {field.label}
      {field.required ? (
        <span className="text-red-600" aria-hidden>
          {" "}
          *
        </span>
      ) : (
        <span className="font-normal text-brand-dark/45"> (по желание)</span>
      )}
    </Tag>
  );
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={`${id}-error`} role="alert" className="mt-1.5 flex items-start gap-1.5 text-sm text-red-700">
      <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />
      {message}
    </p>
  );
}

function Pills({
  field,
  options,
  value,
  error,
  onChange,
}: {
  field: Field;
  options: { value: string; label: string }[];
  value: string;
  error?: string;
  onChange: (v: string) => void;
}) {
  return (
    <fieldset id={`f-${field.id}`} aria-describedby={error ? `f-${field.id}-error` : undefined}>
      <FieldLabel field={field} as="legend" />
      <div className="flex flex-wrap gap-2.5">
        {options.map((o) => {
          const active = value === o.value;
          return (
            <label
              key={o.value}
              className={`inline-flex items-center justify-center min-h-11 min-w-[4.5rem] cursor-pointer select-none rounded-full border px-5 py-2 text-sm font-semibold transition-colors focus-within:ring-2 focus-within:ring-brand-gold/60 ${
                active
                  ? "border-brand-green bg-brand-green text-white"
                  : `bg-[#FFFFFF] text-brand-dark/80 hover:border-brand-green/60 ${error ? "border-red-400" : "border-brand-green/20"}`
              }`}
            >
              <input
                type="radio"
                name={field.id}
                value={o.value}
                checked={active}
                onChange={() => onChange(o.value)}
                className="sr-only"
              />
              {o.label}
            </label>
          );
        })}
      </div>
      {field.hint && <p className="mt-1.5 text-xs text-brand-dark/55">{field.hint}</p>}
      <FieldError id={`f-${field.id}`} message={error} />
    </fieldset>
  );
}

function FilesField({
  field,
  files,
  note,
  onAdd,
  onRemove,
}: {
  field: Field;
  files: FileEntry[];
  note?: string;
  onAdd: (list: FileList) => void;
  onRemove: (key: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div id={`f-${field.id}`}>
      <FieldLabel field={field} htmlFor={`in-${field.id}`} />
      <input
        ref={inputRef}
        id={`in-${field.id}`}
        type="file"
        multiple
        accept={UPLOAD_ACCEPT}
        className="sr-only"
        onChange={(e) => {
          if (e.target.files?.length) onAdd(e.target.files);
          e.target.value = "";
        }}
      />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        className="inline-flex items-center gap-2 rounded-full border border-brand-green/30 bg-[#FFFFFF] px-5 py-2.5 text-sm font-semibold text-brand-green hover:border-brand-green hover:bg-brand-green hover:text-white transition-colors cursor-pointer"
      >
        <Paperclip className="h-4 w-4" aria-hidden />
        Изберете файлове
      </button>
      {field.hint && <p className="mt-1.5 text-xs text-brand-dark/55">{field.hint}</p>}
      {files.length > 0 && (
        <ul className="mt-3 space-y-2">
          {files.map((f) => (
            <li
              key={f.key}
              className={`flex items-center gap-3 rounded-xl border px-3.5 py-2.5 text-sm ${
                f.status === "error" ? "border-red-300 bg-red-50" : "border-brand-green/15 bg-[#FFFFFF]"
              }`}
            >
              {f.status === "uploading" ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-brand-gold-dark" aria-hidden />
              ) : f.status === "done" ? (
                <FileText className="h-4 w-4 shrink-0 text-brand-green" aria-hidden />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0 text-red-600" aria-hidden />
              )}
              <span className="min-w-0 flex-1 truncate">
                {f.name}{" "}
                <span className="text-brand-dark/50">
                  · {f.status === "uploading" ? "качва се…" : f.status === "error" ? "не се качи" : fmtSize(f.size)}
                </span>
              </span>
              <button
                type="button"
                onClick={() => onRemove(f.key)}
                aria-label={`Премахни ${f.name}`}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-brand-dark/50 hover:bg-brand-green/10 hover:text-brand-dark cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {note && (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {note}
        </p>
      )}
    </div>
  );
}

export default function VaprosnikForm({ initialGroup, oferta, sessionId, payment }: Props) {
  const router = useRouter();
  const mode = { oferta };

  const [answers, setAnswers] = useState<Answers>(() => ({
    ...(initialGroup ? { group: String(initialGroup) } : {}),
    ...(payment?.email ? { email: payment.email, paymentRef: payment.email } : {}),
    ...(payment?.siteType ? { siteType: payment.siteType } : {}),
  }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Record<string, FileEntry[]>>({});
  const [fileNotes, setFileNotes] = useState<Record<string, string>>({});
  const [consent, setConsent] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [consentError, setConsentError] = useState(false);
  const [website, setWebsite] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "error">("idle");
  const [formError, setFormError] = useState("");
  const uploadIdRef = useRef("");
  const draftReady = useRef(false);

  // Чернова: връща попълненото след презареждане. Данните от адреса и от
  // плащането (група, имейл на платеца) имат предимство пред черновата.
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        const draft = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null") as Answers | null;
        if (draft && typeof draft === "object") {
          setAnswers((current) => {
            const merged: Answers = { ...draft };
            for (const [k, v] of Object.entries(current)) if (v) merged[k] = v;
            return merged;
          });
        }
      } catch {
        // няма чернова или хранилището е недостъпно
      }
      draftReady.current = true;
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!draftReady.current) return;
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(answers));
    } catch {
      // хранилището е недостъпно — продължаваме без чернова
    }
  }, [answers]);

  const group = parseGroup(answers.group);
  const sections = sectionsFor(group, mode);

  const setValue = (id: string, value: string) => {
    setAnswers((a) => ({ ...a, [id]: value }));
    setErrors((e) => {
      if (!e[id]) return e;
      const next = { ...e };
      delete next[id];
      return next;
    });
  };

  const patchFile = (fieldId: string, key: string, patch: Partial<FileEntry>) =>
    setFiles((all) => ({ ...all, [fieldId]: (all[fieldId] || []).map((f) => (f.key === key ? { ...f, ...patch } : f)) }));

  async function uploadOne(fieldId: string, entry: FileEntry, file: File) {
    if (!uploadIdRef.current) uploadIdRef.current = randomId(24);
    const uploadId = uploadIdRef.current;
    try {
      const res = await fetch("/api/vaprosnik/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uploadId, field: fieldId, name: file.name, type: file.type, size: file.size }),
      });
      if (!res.ok) throw new Error("session");
      const { uri, path } = (await res.json()) as { uri: string; path: string };
      let stored = false;
      try {
        const put = await fetch(uri, { method: "PUT", body: file });
        stored = put.ok;
      } catch {
        stored = false;
      }
      if (!stored) {
        // Отговорът може да е блокиран от браузъра, макар файлът да е стигнал — питаме сървъра.
        const check = await fetch("/api/vaprosnik/upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ uploadId, field: fieldId, checkPath: path }),
        });
        stored = check.ok && ((await check.json()) as { exists?: boolean }).exists === true;
      }
      if (!stored) throw new Error("put");
      patchFile(fieldId, entry.key, { status: "done", path });
    } catch {
      patchFile(fieldId, entry.key, { status: "error" });
      setFileNotes((n) => ({
        ...n,
        [fieldId]: `Файлът не можа да се качи. Опитайте отново или изпратете въпросника без него и пратете файла на ${AUTHOR.email}.`,
      }));
    }
  }

  const addFiles = (fieldId: string, list: FileList) => {
    const current = (files[fieldId] || []).filter((f) => f.status !== "error");
    let total = current.reduce((n, f) => n + f.size, 0);
    const accepted: { entry: FileEntry; file: File }[] = [];
    let note = "";
    for (const file of Array.from(list)) {
      if (!isAllowedUploadType(file.type, file.name)) {
        note = "Приемат се снимки, PDF и Word файлове.";
        continue;
      }
      if (current.length + accepted.length >= UPLOAD_MAX_FILES) {
        note = `Най-много ${UPLOAD_MAX_FILES} файла.`;
        break;
      }
      if (file.size <= 0 || total + file.size > UPLOAD_MAX_BYTES) {
        note = "Файловете са общо над 10 MB – изберете по-малки или по-малко файлове.";
        continue;
      }
      total += file.size;
      accepted.push({ entry: { key: randomId(10), name: file.name, size: file.size, type: file.type, status: "uploading" }, file });
    }
    setFileNotes((n) => ({ ...n, [fieldId]: note }));
    if (!accepted.length) return;
    setFiles((all) => ({ ...all, [fieldId]: [...current, ...accepted.map((a) => a.entry)] }));
    for (const a of accepted) void uploadOne(fieldId, a.entry, a.file);
  };

  const removeFile = (fieldId: string, key: string) => {
    setFiles((all) => ({ ...all, [fieldId]: (all[fieldId] || []).filter((f) => f.key !== key) }));
    setFileNotes((n) => ({ ...n, [fieldId]: "" }));
  };

  const focusField = (id: string) => {
    const el = document.getElementById(`f-${id}`);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    const target = el.matches("input,textarea,select") ? el : el.querySelector<HTMLElement>("input,textarea,select");
    (target as HTMLElement | null)?.focus({ preventScroll: true });
  };

  const showErrors = (found: Record<string, string>) => {
    setErrors(found);
    const order = sections.flatMap((s) => s.fields.flatMap((f) => (f.detail ? [f.id, f.detail.id] : [f.id])));
    const firstId = order.find((id) => found[id]);
    if (firstId) focusField(firstId);
  };

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (status === "sending") return;
    setFormError("");

    const found = validateAnswers(answers, mode);
    setConsentError(!consent);
    if (Object.keys(found).length > 0) {
      showErrors(found);
      setFormError("Моля, попълнете отбелязаните полета.");
      return;
    }
    if (!consent) {
      document.getElementById("f-consent")?.scrollIntoView({ behavior: "smooth", block: "center" });
      setFormError("Моля, потвърдете, че сте запознати с Политиката за поверителност.");
      return;
    }
    if (Object.values(files).some((list) => list.some((f) => f.status === "uploading"))) {
      setFormError("Файловете още се качват – изчакайте няколко секунди и опитайте отново.");
      return;
    }

    setStatus("sending");
    try {
      const uploads: Record<string, { path: string; name: string; size: number; type: string }[]> = {};
      for (const [fieldId, list] of Object.entries(files)) {
        const done = list.filter((f) => f.status === "done" && f.path);
        if (done.length) uploads[fieldId] = done.map((f) => ({ path: f.path!, name: f.name, size: f.size, type: f.type }));
      }
      const res = await fetch("/api/vaprosnik", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          answers,
          oferta,
          sessionId: sessionId || undefined,
          uploadId: uploadIdRef.current || undefined,
          uploads,
          consent: true,
          marketing,
          website,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; fields?: Record<string, string> };
      if (res.status === 400 && data.error === "invalid_fields" && data.fields) {
        setStatus("idle");
        showErrors(data.fields);
        setFormError("Моля, попълнете отбелязаните полета.");
        return;
      }
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      try {
        localStorage.removeItem(DRAFT_KEY);
      } catch {
        // без значение
      }
      router.push(oferta ? "/vaprosnik/blagodarya?oferta=1" : "/vaprosnik/blagodarya");
    } catch {
      setStatus("error");
      setFormError(
        `Въпросникът не беше изпратен. Отговорите Ви са запазени – моля, опитайте отново след малко или се обадете на ${AUTHOR.phone}.`
      );
    }
  }

  const renderField = (field: Field) => {
    const value = answers[field.id] || "";
    const error = errors[field.id];
    const describedBy = [field.hint ? `f-${field.id}-hint` : "", error ? `f-${field.id}-error` : ""].filter(Boolean).join(" ") || undefined;
    const border = error ? "border-red-400" : "border-brand-green/20";

    if (field.type === "files") {
      return (
        <FilesField
          field={field}
          files={files[field.id] || []}
          note={fileNotes[field.id]}
          onAdd={(list) => addFiles(field.id, list)}
          onRemove={(key) => removeFile(field.id, key)}
        />
      );
    }

    if (field.type === "yesno" || field.type === "choice") {
      const options =
        field.type === "yesno"
          ? [
              { value: YES, label: "Да" },
              { value: NO, label: "Не" },
            ]
          : field.options || [];
      const d = field.detail;
      return (
        <>
          <Pills field={field} options={options} value={value} error={error} onChange={(v) => setValue(field.id, v)} />
          {d && value === d.when && (
            <div className="mt-4">
              <FieldLabel field={{ label: d.label, required: d.required }} htmlFor={`f-${d.id}`} />
              <input
                id={`f-${d.id}`}
                type="text"
                value={answers[d.id] || ""}
                onChange={(e) => setValue(d.id, e.target.value)}
                placeholder={d.placeholder}
                aria-invalid={!!errors[d.id]}
                aria-describedby={errors[d.id] ? `f-${d.id}-error` : undefined}
                className={`${inputClass} ${errors[d.id] ? "border-red-400" : "border-brand-green/20"}`}
              />
              <FieldError id={`f-${d.id}`} message={errors[d.id]} />
            </div>
          )}
        </>
      );
    }

    const common = {
      id: `f-${field.id}`,
      name: field.id,
      value,
      "aria-invalid": !!error,
      "aria-describedby": describedBy,
      "aria-required": !!field.required,
    };

    return (
      <>
        <FieldLabel field={field} htmlFor={`f-${field.id}`} />
        {field.type === "textarea" ? (
          <textarea
            {...common}
            rows={3}
            placeholder={field.placeholder}
            onChange={(e) => setValue(field.id, e.target.value)}
            className={`${inputClass} ${border} resize-y min-h-[5.5rem]`}
          />
        ) : field.type === "group" ? (
          <select {...common} onChange={(e) => setValue(field.id, e.target.value)} className={`${inputClass} ${border} cursor-pointer`}>
            <option value="">Изберете група…</option>
            {PROMO_GROUPS.map((g) => (
              <option key={g.n} value={g.n}>
                Група {g.n} – {g.title}
              </option>
            ))}
          </select>
        ) : (
          <input
            {...common}
            type={field.type === "eik" ? "text" : field.type}
            inputMode={field.type === "eik" || field.type === "number" ? "numeric" : undefined}
            min={field.type === "number" ? 0 : undefined}
            maxLength={field.type === "eik" ? 13 : undefined}
            autoComplete={field.autoComplete}
            placeholder={field.placeholder}
            onChange={(e) => setValue(field.id, field.type === "eik" ? e.target.value.replace(/\D/g, "") : e.target.value)}
            className={`${inputClass} ${border}`}
          />
        )}
        {field.hint && (
          <p id={`f-${field.id}-hint`} className="mt-1.5 text-xs text-brand-dark/55">
            {field.hint}
          </p>
        )}
        <FieldError id={`f-${field.id}`} message={error} />
      </>
    );
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-6">
      {payment && !oferta && (
        <div
          className={`flex items-start gap-3 rounded-2xl border px-5 py-4 text-sm leading-relaxed ${
            payment.paid ? "border-brand-green/25 bg-[#EEF5EF] text-brand-dark" : "border-brand-gold/40 bg-brand-gold/10 text-brand-dark"
          }`}
        >
          <CheckCircle2 className={`h-5 w-5 mt-0.5 shrink-0 ${payment.paid ? "text-brand-green" : "text-brand-gold-dark"}`} aria-hidden />
          <p>
            {payment.paid ? (
              <>
                <strong>Плащането е получено – {payment.amountEur} €.</strong>{" "}
                {payment.productName && <>{payment.productName}. </>}Остава само въпросникът.
              </>
            ) : (
              <>
                <strong>Плащането още се обработва.</strong> Можете да попълните въпросника сега – ще го свържем с
                плащането, щом бъде потвърдено.
              </>
            )}
          </p>
        </div>
      )}

      {sections.map((section) => (
        <section
          key={section.id}
          aria-labelledby={`s-${section.id}`}
          className="rounded-2xl border border-brand-gold/25 bg-[#FFFDF8] p-5 sm:p-8 shadow-[0_6px_24px_rgba(10,31,24,0.05)]"
        >
          <h2 id={`s-${section.id}`} className="font-serif text-xl sm:text-2xl font-bold text-brand-green">
            {section.title}
          </h2>
          <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-6">
            {section.fields.map((field) => (
              <div key={field.id} className={field.half ? "" : "sm:col-span-2"}>
                {renderField(field)}
                {field.id === "paymentRef" && payment?.email && (
                  <p className="mt-1.5 text-xs text-brand-dark/55">Попълнено автоматично от плащането.</p>
                )}
              </div>
            ))}
          </div>
        </section>
      ))}

      {!group && (
        <p className="rounded-2xl border border-brand-gold/30 bg-brand-gold/10 px-5 py-4 text-sm text-brand-dark/80">
          Изберете „Група на обекта“ по-горе, за да се покажат допълнителните въпроси за Вашия вид обект.
        </p>
      )}

      <section className="rounded-2xl border border-brand-gold/25 bg-[#FFFDF8] p-5 sm:p-8 space-y-4">
        {/* Скрито поле срещу автоматични изпращания — не се попълва от хора. */}
        <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
          <label>
            Уебсайт
            <input type="text" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
          </label>
        </div>

        <label id="f-consent" className="flex items-start gap-3 cursor-pointer text-sm leading-relaxed text-brand-dark/85">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => {
              setConsent(e.target.checked);
              if (e.target.checked) setConsentError(false);
            }}
            aria-invalid={consentError}
            className="mt-0.5 h-5 w-5 shrink-0 accent-[#0F382B] cursor-pointer"
          />
          <span>
            Запознах се с{" "}
            <Link href="/privacy" target="_blank" className="font-semibold text-brand-green underline underline-offset-2 hover:text-brand-gold-dark">
              Политиката за поверителност
            </Link>{" "}
            и разбирам, че данните се използват само за изготвяне на поръчаната документация и връзка с мен по нея.
            <span className="text-red-600" aria-hidden>
              {" "}
              *
            </span>
          </span>
        </label>
        {consentError && (
          <p role="alert" className="flex items-start gap-1.5 text-sm text-red-700">
            <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />
            Отметката е задължителна, за да изпратите въпросника.
          </p>
        )}

        <label className="flex items-start gap-3 cursor-pointer text-sm leading-relaxed text-brand-dark/85">
          <input
            type="checkbox"
            checked={marketing}
            onChange={(e) => setMarketing(e.target.checked)}
            className="mt-0.5 h-5 w-5 shrink-0 accent-[#0F382B] cursor-pointer"
          />
          <span>
            Желая да получавам полезни материали и оферти по имейл. <span className="text-brand-dark/45">(по желание)</span>
          </span>
        </label>

        {formError && (
          <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">
            <AlertCircle className="h-5 w-5 shrink-0" aria-hidden />
            <span>{formError}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={status === "sending"}
          className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-brand-green hover:bg-[#0A1F18] disabled:opacity-60 disabled:cursor-wait text-white font-bold text-base px-8 py-4 transition-colors cursor-pointer"
        >
          {status === "sending" ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
              Изпращане…
            </>
          ) : (
            "Изпрати"
          )}
        </button>
        <p className="text-xs text-brand-dark/55 text-center">
          Полетата със <span className="text-red-600">*</span> са задължителни. Въпроси:{" "}
          <a href={AUTHOR.phoneTel} className="font-semibold text-brand-green whitespace-nowrap">
            {AUTHOR.phone}
          </a>
        </p>
      </section>
    </form>
  );
}
