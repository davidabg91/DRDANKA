"use client";

/**
 * Дневници по самоконтрол — МАГАЗИН ЗА ТЪРГОВИЯ С ХРАНИ БЕЗ ТОПЛА ТОЧКА.
 *
 * Пълен електронен еквивалент на хартиените дневници: попълване с
 * автоматични улеснения (дата/час, падащи списъци, бързо отбелязване),
 * автоматичен запис, напомняния за непопълнени дневници и печат —
 * на отделен дневник или на всички попълнени наведнъж.
 */

import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { doc, getDoc, setDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import {
  STORE_REGISTERS,
  CORE_REGISTER_IDS,
  REGISTER_BY_ID,
  registersFor,
  RegisterDef,
  RegisterColumn,
  CHECK_CYCLE,
  registerDocKey,
  periodFor,
  TRAINING_TOPICS,
  TRAINING_RESULTS,
  SAFETY_CULTURE_SURVEY,
  SAFETY_CULTURE_CHECKLIST,
  SURVEY_SCALE_LABELS,
  CLEANING_SCOPE,
  SAMPLE_ALLERGEN_MENU,
  ALLERGEN_LIST,
  RESIDUE_SURFACES,
  SurveyGroup,
  HOT_APPLIANCES,
  HOT_APPLIANCE_BY_ID,
  TRIGGER_BY_ID,
  REGISTER_APPLIANCE,
  recordDateKey,
  visibleRegistersFor,
  registersForMeat,
  MEAT_REGISTERS,
  MEAT_SHARED_HOT_IDS,
  MEAT_ACTIVITY_IDS,
  ADMIN_REMINDERS_ID,
  AdminReminder,
} from "@/data/storeRegisters";
import {
  buildRegisterSection,
  buildPrintDocument,
  printHtml,
  monthLabelBg,
  PrintFirmInfo,
  RegisterDocData,
} from "./registerPrint";
import RegistersTour, { TourStep } from "./RegistersTour";
import SignaturePad, { SignaturePadHandle } from "./SignaturePad";
import WeeklyHygieneEditor from "./WeeklyHygieneEditor";
import CleaningChecklistEditor from "./CleaningChecklistEditor";
import SignatureCell, { SignatureContext, isOwnerSignatureCol, rowHasData } from "./SignatureCell";
import {
  CleaningTemplate,
  applyCleaningTemplate,
  defaultCleaningLayout,
  hasTemplate,
  isCleaningDayFilled,
} from "./cleaningChecklist";
import {
  HygieneRoom,
  defaultHygieneLayout,
  fillHygieneDays,
  isHygieneDayFilled,
  weekKeyFor,
} from "./weeklyHygiene";
import { DEFAULT_TEMP_NORMS, TEMP_UNIT_LABELS, isValidNorm, normLabel, orderedNorm, sampleTempInNorm, tempOutOfNorm, normsByName, type TempNorm, type TempNormEntry, type TempUnit, type TempUnitType } from "./tempUnits";
import { MonthFillIcon } from "./icons";
import PanelHeader from "./PanelHeader";
import { DAILY_USAGE_ID, dailyTriggersFor, filterByPlan } from "@/lib/registerReminders";
import TodayPlan, { type PlanAdminTask, type PlanNotice, type PlanTempUnit } from "./TodayPlan";
import {
  buildDayTasks,
  cleaningSource,
  lastTempBefore,
  quickFillCleaning,
  quickFillGridDay,
  quickFillPrework,
  quickFillStaff,
  quickFillTemps,
  type QuickKind,
} from "./dayTasks";
import {
  Check,
  CheckCircle,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  FileCheck,
  FileText,
  Info,
  Loader2,
  Plus,
  Printer,
  Settings,
  Snowflake,
  Thermometer,
  Trash2,
  Users,
  AlertTriangle,
  GraduationCap,
  Calculator,
  CheckCheck,
  ScanLine,
  UtensilsCrossed,
  X,
  Flame,
  Utensils,
  Droplets,
  Soup,
  ChefHat,
  Star,
  CalendarDays,
  HelpCircle,
  PenLine,
  Tag,
  Bug,
  CalendarClock,
} from "lucide-react";

/* ------------------------------------------------------------------ */
/*  Типове и помощни                                                   */
/* ------------------------------------------------------------------ */

export interface Employee {
  name: string;
  role: string;
}

interface DynamicOptions {
  suppliers: string[];
  cleaningAgents: string[];
  employees: string[];
  menuProducts?: string[];
  /** Записите от „Дневник за входящ контрол" (2) — за автоматично попълване на
   *  срок на годност/партида в „Ястия на скара" (26). */
  incoming?: { food: string; batch: string; expiry: string; date: string }[];
}

/** Дали дадено изделие за скара съответства на храна от входящия контрол.
 *  Сравнява коренни части (първите 5 букви) на думите с дължина ≥ 4.
 *  „скара"/„пържола" са начин на приготвяне, не продукт — не се броят за съвпадение. */
const GRILL_MATCH_STOPWORDS = ["скара", "пържо"];
function grillMatchesIncomingFood(item: string, food: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[^а-яa-z]+/gi, " ").trim();
  const f = norm(food);
  if (!f) return false;
  return norm(item)
    .split(" ")
    .filter((w) => w.length >= 4)
    .map((w) => w.slice(0, Math.min(5, w.length)))
    .filter((stem) => !GRILL_MATCH_STOPWORDS.includes(stem))
    .some((stem) => f.includes(stem));
}

import { getLocalDateISO } from "@/lib/dateUtils";
import { PlanId } from "@/lib/plans";

type Updater = (updater: (prev: RegisterDocData) => RegisterDocData) => void;

const todayISO = () => getLocalDateISO(new Date());
const currentMonth = () => todayISO().slice(0, 7);
const nowTime = () => {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

const daysInMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(y, m, 0).getDate();
};

const getMaxFillDay = (monthStr: string): number => {
  const curMon = currentMonth();
  if (monthStr < curMon) {
    return daysInMonth(monthStr);
  }
  if (monthStr === curMon) {
    return new Date().getDate();
  }
  return 0; // future month
};

const ROMAN_WEEKS = ["I", "II", "III", "IV", "V"];

/** Дни от седмицата по индекса на JS Date.getDay() (0 = неделя). */
const WEEKDAY_LABELS = ["Нед", "Пон", "Вт", "Ср", "Чет", "Пет", "Съб"];
/** Ред за показване на менюто (Пон…Нед) — стойностите са индекси в WEEKDAY_LABELS. */
const WEEKDAY_DISPLAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** Ден от седмицата (0=нед…6=съб) за ISO дата "YYYY-MM-DD", без часова зона. */
function weekdayOfISO(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1).getDay();
}

const isRowFilled = (row?: Record<string, any>) =>
  !!row && Object.values(row).some((v) => String(v ?? "").trim() !== "");

const REGISTER_ICONS: Record<string, any> = {
  suppliers: Users,
  incoming: FileCheck,
  temps: Thermometer,
  "cleaning-agents": Droplets,
  "hygiene-daily": ClipboardList,
  "hygiene-weekly": ClipboardList,
  "hygiene-monthly": ClipboardList,
  "staff-hygiene": Users,
  "health-books": FileText,
  workwear: FileText,
  waste: Trash2,
  repairs: Settings,
  training: GraduationCap,
  "safety-survey": FileText,
  "safety-checklist": ClipboardList,
  "pest-control": Bug,
  "cleaning-checklist": Droplets,
  contracts: CalendarClock,
  // Топла точка
  "fryer-oil-temp": Flame,
  "fryer-oil-destroy": Droplets,
  "grill-temp": Flame,
  "fry-depth": Flame,
  duner: Flame,
  baking: ChefHat,
  "cooked-meals": Utensils,
  alaminut: Utensils,
  desserts: Star,
  "hot-display": Thermometer,
  "grill-batch": Utensils,
  "flour-sift": ChefHat,
  "soups-production": Soup,
  "soups-cooling": Soup,
  "princess-batch": ChefHat,
  "sauces-batch": Droplets,
  "meals-batch": Utensils,
  "starters-batch": Utensils,
  "prework-check": ClipboardList,
  "disinfectant-residue": Droplets,
  "supplier-eval": Star,
  "allergen-menu": FileText,
};

const FREQUENCY_LABELS: Record<string, string> = {
  daily: "Ежедневно",
  weekly: "Седмично",
  monthly: "Месечно",
  quarterly: "На 3 месеца",
  yearly: "Годишно",
  delivery: "При доставка",
  event: "При събитие",
  permanent: "Постоянен списък",
  "3days": "На 3 дни",
};

const inputCls =
  "w-full text-xs border border-brand-green/15 rounded-lg px-2 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-brand-gold/30 focus:border-brand-gold text-brand-dark disabled:bg-brand-light/60 disabled:text-brand-dark/60";

/** Стъпките на обиколката при първо влизане в дневниците. */
const TOUR_STEPS: TourStep[] = [
  {
    target: "header",
    emoji: "👋",
    title: "Добре дошли във Вашите електронни дневници!",
    text: "Това е цялата Ви папка по самоконтрол — на едно място, винаги попълнена и готова за проверка. Ще Ви разведем за минута какво да въвеждате и какво да следите.",
  },
  {
    target: "equipment",
    emoji: "⚙️",
    title: "Стъпка 1: Настройте обекта си",
    text: "Започнете оттук! В картата на обекта натиснете „Оборудване и персонал“ и въведете хладилниците, фризерите и служителите си — а ако имате топла точка, и уредите (скара, фритюрник…). Системата ги използва автоматично във всички дневници.",
  },
  {
    target: "reminders",
    emoji: "🔔",
    title: "Днешен план — какво остава за деня",
    text: "Тук виждате колко задачи остават днес, подредени „Преди отваряне“, „През деня“ и „След затваряне“. Когато всичко е наред, потвърдете с един бутон направо оттук, а температурите въведете в полетата. При отклонение отворете дневника.",
  },
  {
    target: "usage",
    emoji: "🔥",
    title: "Кажете какво правихте днес",
    text: "Доставка, брак, ремонт, използван уред от топлата точка — натиснете го с едно докосване. Нужната карта се появява сама в „Днешен план“.",
  },
  {
    target: "calendar",
    emoji: "📅",
    title: "Календарът Ви пази",
    text: "Всеки ден свети зелено (всичко е попълнено) или червено (има пропуски). Кликнете върху ден, за да видите какво липсва и да го попълните — дори със задна дата.",
  },
  {
    target: "cards",
    emoji: "📋",
    title: "Дневниците — по една карта за всеки",
    text: "Кликнете върху карта, за да я попълните. Има бързи бутони („✓ за днес“, „Час сега“), падащи списъци и автоматичен запис — нищо не се губи. Статусът на всяка карта показва какво е свършено.",
  },
  {
    target: "print",
    emoji: "🖨️",
    title: "При проверка: печат с един бутон",
    text: "БАБХ на вратата? Този бутон отпечатва всички попълнени дневници за месеца в официален вид А4 — с данните на фирмата, легенди и места за подпис. Успех!",
  },
];

/* Икона „склад" (рафтове под покрив) за складовите помещения. */
function StorageIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M3 21V9l9-5 9 5v12" />
      <path d="M7 21v-8h10v8" />
      <path d="M7 17h10" />
    </svg>
  );
}

/* Икона „шокова камера" (снежинка с въздушна струя) за бързото замразяване. */
function BlastIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M2 8h5" />
      <path d="M2 12h3" />
      <path d="M2 16h5" />
      <path d="M15 4v16" />
      <path d="M8.1 8l13.8 8" />
      <path d="M8.1 16l13.8-8" />
      <path d="M13 5.5l2 1.5 2-1.5" />
      <path d="M13 18.5l2-1.5 2 1.5" />
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/*  Клетки                                                             */
/* ------------------------------------------------------------------ */

function CheckCellBtn({
  value,
  onChange,
  readOnly,
}: {
  value: string;
  onChange: (v: string) => void;
  readOnly: boolean;
}) {
  const next = () => {
    const idx = CHECK_CYCLE.indexOf((value || "") as any);
    onChange(CHECK_CYCLE[(idx + 1) % CHECK_CYCLE.length]);
  };
  const tone =
    value === "✓"
      ? "bg-green-100 text-green-700 border-green-300"
      : value === "✗"
        ? "bg-red-100 text-red-700 border-red-300"
        : value === "НП"
          ? "bg-gray-100 text-gray-500 border-gray-300"
          : "bg-white text-brand-dark/30 border-brand-green/15 hover:border-brand-gold";
  return (
    <button
      type="button"
      disabled={readOnly}
      onClick={next}
      title="Кликнете за смяна: празно → ✓ → ✗ → НП"
      className={`w-9 h-8 rounded-lg border font-bold text-xs transition-colors cursor-pointer disabled:cursor-default ${tone}`}
    >
      {value || "—"}
    </button>
  );
}

function CellInput({
  col,
  value,
  onChange,
  readOnly,
  dynamicOptions,
  filled = false,
}: {
  col: RegisterColumn;
  value: string;
  onChange: (v: string) => void;
  readOnly: boolean;
  dynamicOptions: DynamicOptions;
  /** Редът има въведени данни — за автоматичния електронен подпис. */
  filled?: boolean;
}) {
  if (isOwnerSignatureCol(col))
    return <SignatureCell value={value} onChange={onChange} readOnly={readOnly} filled={filled} className={col.narrow ? "min-w-[76px]" : "min-w-[110px]"} />;
  if (col.type === "check") return <CheckCellBtn value={value} onChange={onChange} readOnly={readOnly} />;
  if (col.type === "text" && col.optionsFrom) {
    const listId = `datalist-${col.key}-${col.optionsFrom}`;
    const opts = dynamicOptions[col.optionsFrom] || [];
    return (
      <div className="min-w-[110px] w-full">
        <input
          type="text"
          list={listId}
          className={inputCls}
          value={value}
          placeholder={col.placeholder || ""}
          disabled={readOnly}
          onChange={(e) => onChange(e.target.value)}
        />
        <datalist id={listId}>
          {opts.map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
      </div>
    );
  }
  if (col.type === "select") {
    const opts = col.options || (col.optionsFrom ? dynamicOptions[col.optionsFrom] : []) || [];
    return (
      <div className="min-w-[120px]">
        <select className={inputCls} value={value} disabled={readOnly} onChange={(e) => onChange(e.target.value)}>
          <option value="">—</option>
          {opts.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
          {value && !opts.includes(value) && <option value={value}>{value}</option>}
        </select>
        {col.optionsFrom && opts.length === 0 && (
          <span className="text-[8px] text-brand-dark/40 block mt-0.5">
            {col.optionsFrom === "suppliers"
              ? "Първо добавете доставчици в списък №1"
              : col.optionsFrom === "cleaningAgents"
                ? "Първо добавете препарати в списък №4"
                : "Добавете служители от „Оборудване и персонал“"}
          </span>
        )}
      </div>
    );
  }
  const typeAttr = col.type === "date" ? "date" : col.type === "time" ? "time" : "text";
  // Валидация по норма за температурни клетки (напр. ≥75°C, ≤170°C, 0–4°C)
  let outOfNorm = false;
  if (col.type === "temp" && col.norm && String(value).trim() !== "") {
    const n = parseFloat(String(value).replace(",", "."));
    if (!isNaN(n)) {
      if (col.norm.min !== undefined && n < col.norm.min) outOfNorm = true;
      if (col.norm.max !== undefined && n > col.norm.max) outOfNorm = true;
    }
  }
  return (
    <input
      type={typeAttr}
      className={`${inputCls} ${col.narrow ? "min-w-[76px]" : "min-w-[110px]"} ${outOfNorm ? "!border-red-400 !bg-red-50 text-red-700 font-bold" : ""}`}
      value={value}
      placeholder={col.type === "temp" ? "°C" : col.placeholder || ""}
      disabled={readOnly}
      title={outOfNorm ? "Стойността е извън нормата! Впишете корективни действия." : undefined}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/* ------------------------------------------------------------------ */
/*  Помощна функция за свиване на снимки за ИИ сканиране             */
/* ------------------------------------------------------------------ */
const compressImage = (file: File): Promise<{ base64: string; mimeType: string }> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target?.result as string;
      img.onload = () => {
        const canvas = document.createElement("canvas");
        let width = img.width;
        let height = img.height;
        const MAX_SIZE = 1200;
        if (width > height) {
          if (width > MAX_SIZE) {
            height *= MAX_SIZE / width;
            width = MAX_SIZE;
          }
        } else {
          if (height > MAX_SIZE) {
            width *= MAX_SIZE / height;
            height = MAX_SIZE;
          }
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx?.drawImage(img, 0, 0, width, height);
        resolve({
          base64: canvas.toDataURL("image/jpeg", 0.8),
          mimeType: "image/jpeg",
        });
      };
      img.onerror = (err) => reject(err);
    };
    reader.onerror = (err) => reject(err);
  });
};

/* ------------------------------------------------------------------ */
/*  Калкулатор за алергени на база съставки                           */
/* ------------------------------------------------------------------ */
interface AllergenMapItem {
  keywords: string[];
  num: number;
  name: string;
}

const INGREDIENT_ALLERGEN_MAP: AllergenMapItem[] = [
  { keywords: ["брашно", "глутен", "фиде", "хляб", "галета", "панировка", "питка", "хлебче", "лапша", "макарони", "тесто", "ечемик", "овес", "пшеница", "ръж", "спагети"], num: 1, name: "Глутен" },
  { keywords: ["ракообразни", "скариди", "раци", "омар", "крил"], num: 2, name: "Ракообразни" },
  { keywords: ["яйце", "яйца", "майонеза", "яйчен", "жълтък", "белтък"], num: 3, name: "Яйца" },
  { keywords: ["риба", "сьомга", "пъстърва", "скумрия", "ципура", "костур", "хек", "паламуд", "рибни", "хайвер"], num: 4, name: "Риба" },
  { keywords: ["фъстъци", "фъстък", "фъстъчено"], num: 5, name: "Фъстъци" },
  { keywords: ["соя", "соев", "тофу", "лецитин"], num: 6, name: "Соя" },
  { keywords: ["мляко", "сирене", "кашкавал", "сметана", "масло", "извара", "йогурт", "кисело мляко", "айрян", "млечна", "суроватка", "кефир", "крем сирене", "моцарела", "пармезан", "чедар"], num: 7, name: "Мляко" },
  { keywords: ["ядки", "бадеми", "орехи", "лешници", "кашу", "шамфъстък", "шам фъстък", "орех", "лешник", "бадем"], num: 8, name: "Ядки" },
  { keywords: ["целина"], num: 9, name: "Целина" },
  { keywords: ["синап", "горчица", "синапено"], num: 10, name: "Синап" },
  { keywords: ["сусам", "сусамово"], num: 11, name: "Сусам" },
  { keywords: ["сулфити", "серен диоксид", "сушени плодове", "вино", "оцет"], num: 12, name: "Серен диоксид" },
  { keywords: ["лупина"], num: 13, name: "Лупина" },
  { keywords: ["мекотели", "миди", "октопод", "калмари", "охлюви", "мида", "калмар"], num: 14, name: "Мекотели" }
];

const calculateAllergensForIngredients = (ingredientsText: string): string => {
  if (!ingredientsText.trim()) return "няма";
  const normalized = ingredientsText.toLowerCase();
  
  const detectedNums: number[] = [];
  
  INGREDIENT_ALLERGEN_MAP.forEach(item => {
    const hasMatch = item.keywords.some(keyword => {
      // Create a regex to match the keyword as a word part or full word boundaries
      const regex = new RegExp(`\\b${keyword}|${keyword}\\b|\\b${keyword}\\b`, 'i');
      return regex.test(normalized) || normalized.includes(keyword);
    });
    
    if (hasMatch) {
      detectedNums.push(item.num);
    }
  });
  
  if (detectedNums.length === 0) return "няма";
  // Sort numerically
  detectedNums.sort((a, b) => a - b);
  return detectedNums.join(", ");
};

/* ------------------------------------------------------------------ */
/*  Редактор: динамични редове                                          */
/* ------------------------------------------------------------------ */

/** Добавя N години към ISO дата (YYYY-MM-DD). 29 февруари в невисокосна
 *  година се прихваща към 28 февруари, вместо да прескочи на 1 март. */
function addYearsToISODate(iso: string, years: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return "";
  const date = new Date(y + years, m - 1, d);
  if (date.getMonth() !== m - 1) date.setDate(0);
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

/* ------------------------------------------------------------------ */
/*  Калкулиране на срок на годност и принтиране на етикет за храна    */
/* ------------------------------------------------------------------ */
const calculateExpiryDateTime = (
  prodDate: string,
  prodTime: string,
  shelfHours: number
): { dateStr: string; timeStr: string } => {
  if (!prodDate) return { dateStr: "", timeStr: "" };

  const [year, month, day] = prodDate.split("-").map(Number);
  const [hours, minutes] = (prodTime || "00:00").split(":").map(Number);

  const dateObj = new Date(year, month - 1, day, hours, minutes);
  dateObj.setHours(dateObj.getHours() + shelfHours);

  const targetYear = dateObj.getFullYear();
  const targetMonth = String(dateObj.getMonth() + 1).padStart(2, "0");
  const targetDay = String(dateObj.getDate()).padStart(2, "0");
  const targetHours = String(dateObj.getHours()).padStart(2, "0");
  const targetMinutes = String(dateObj.getMinutes()).padStart(2, "0");

  return {
    dateStr: `${targetDay}.${targetMonth}.${targetYear} г.`,
    timeStr: `${targetHours}:${targetMinutes} ч.`,
  };
};

const handlePrintSticker = (
  item: { product: string; ingredients: string; allergens: string },
  prodDate: string,
  prodTime: string,
  shelfHours: number,
  temp: string
) => {
  const expiry = calculateExpiryDateTime(prodDate, prodTime, shelfHours);
  const formattedProdDate = prodDate.split("-").reverse().join(".");

  const htmlContent = `
    <html>
      <head>
        <title>Етикет за годност - ${item.product}</title>
        <style>
          @media print {
            body {
              margin: 0;
              padding: 0;
            }
          }
          body {
            font-family: 'Arial', sans-serif;
            margin: 0;
            padding: 12px;
            width: 76mm;
            height: 76mm;
            box-sizing: border-box;
            background-color: #fff;
          }
          .sticker {
            border: 2px dashed #12382b;
            border-radius: 12px;
            padding: 10px;
            height: 100%;
            box-sizing: border-box;
            display: flex;
            flex-direction: column;
            justify-content: space-between;
          }
          .header {
            text-align: center;
            border-bottom: 2px solid #12382b;
            padding-bottom: 4px;
            margin-bottom: 6px;
          }
          .brand {
            font-size: 10px;
            font-weight: 900;
            color: #c49b3c;
            text-transform: uppercase;
            letter-spacing: 1.5px;
          }
          .title {
            font-size: 15px;
            font-weight: bold;
            margin: 2px 0 0 0;
            color: #12382b;
          }
          .section {
            font-size: 9px;
            margin-bottom: 4px;
            line-height: 1.3;
          }
          .label {
            font-weight: bold;
            color: #64748b;
            text-transform: uppercase;
            font-size: 8px;
            display: block;
            margin-bottom: 1px;
          }
          .value {
            color: #0f172a;
            font-size: 10px;
          }
          .allergens-box {
            background-color: #fef3c7;
            border: 1px solid #f59e0b;
            border-radius: 4px;
            padding: 3px;
            font-weight: bold;
            color: #12382b;
            text-align: center;
            font-size: 10px;
          }
          .expiry-box {
            border: 2px solid #12382b;
            border-radius: 8px;
            padding: 6px;
            text-align: center;
            background-color: #f0fdf4;
          }
          .expiry-title {
            font-size: 8px;
            font-weight: 900;
            color: #12382b;
            text-transform: uppercase;
            margin-bottom: 2px;
            letter-spacing: 0.5px;
          }
          .expiry-val {
            font-size: 13px;
            font-weight: bold;
            color: #12382b;
          }
          .footer {
            font-size: 7px;
            text-align: center;
            color: #94a3b8;
            border-top: 1px dashed #e2e8f0;
            padding-top: 4px;
            margin-top: 2px;
          }
        </style>
      </head>
      <body>
        <div class="sticker">
          <div class="header">
            <div class="brand">БАБХ Спокойствие</div>
            <div class="title">${item.product}</div>
          </div>
          
          <div class="section">
            <span class="label">Съставки:</span>
            <span class="value">${item.ingredients || "-"}</span>
          </div>
          
          <div class="section">
            <span class="label">Алергени (БАБХ №):</span>
            <div class="allergens-box">${item.allergens || "няма"}</div>
          </div>

          <div class="section" style="display: flex; justify-content: space-between;">
            <div>
              <span class="label">Приготвено на:</span>
              <span class="value">${formattedProdDate} г. в ${prodTime} ч.</span>
            </div>
            <div style="text-align: right;">
              <span class="label">Темп. съхранение:</span>
              <span class="value">${temp}</span>
            </div>
          </div>
          
          <div class="expiry-box">
            <div class="expiry-title">Годен до:</div>
            <div class="expiry-val">${expiry.dateStr} ${expiry.timeStr}</div>
          </div>
          
          <div class="footer">
            Дигитална система за самоконтрол
          </div>
        </div>
        <script>
          window.onload = function() {
            window.print();
            setTimeout(function() { window.close(); }, 500);
          }
        </script>
      </body>
    </html>
  `;

  const printWindow = window.open("", "_blank");
  if (printWindow) {
    printWindow.document.write(htmlContent);
    printWindow.document.close();
  }
};

function RowsEditor({
  def,
  data,
  onUpdate,
  readOnly,
  employees,
  dynamicOptions,
  refDate,
  dayLbl,
  autoDuner = false,
  autoPrework = false,
  autoFillActive = false,
  onToggleAutoFill,
  onSaveEquipment,
}: {
  def: RegisterDef;
  data: RegisterDocData;
  onUpdate: Updater;
  readOnly: boolean;
  employees: Employee[];
  dynamicOptions: DynamicOptions;
  /** ISO дата на избрания от календара ден — новите записи се създават за нея */
  refDate: string;
  dayLbl: string;
  autoDuner?: boolean;
  autoPrework?: boolean;
  autoFillActive?: boolean;
  onToggleAutoFill?: (checked: boolean) => void | Promise<void>;
  onSaveEquipment?: (patch: {
    customFridges?: string[];
    customFreezers?: string[];
    customEmployees?: Employee[];
    hasHotPoint?: boolean;
    hotAppliances?: string[];
    signature?: string;
    signatureMode?: "draw" | "manual";
    autoDuner?: boolean;
    autoPrework?: boolean;
  }) => void | Promise<void>;
}) {
  const cols = def.columns || [];
  const entries = data.entries || [];

  const fileInputRef = useRef<HTMLInputElement>(null);
  const menuFileInputRef = useRef<HTMLInputElement>(null);
  
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  // States for manual allergen calculator modal
  const [isAllergenModalOpen, setIsAllergenModalOpen] = useState(false);
  const [calcProductName, setCalcProductName] = useState("");
  const [calcIngredients, setCalcIngredients] = useState("");

  // States for menu photo scanner
  const [isMenuScanning, setIsMenuScanning] = useState(false);
  const [menuScanError, setMenuScanError] = useState<string | null>(null);

  // States for printable shelf life label generator
  const [labelItem, setLabelItem] = useState<{ product: string; ingredients: string; allergens: string } | null>(null);
  const [labelProdDate, setLabelProdDate] = useState("");
  const [labelProdTime, setLabelProdTime] = useState("");
  const [labelShelfHours, setLabelShelfHours] = useState(36);
  const [labelTemp, setLabelTemp] = useState("0°C до +4°C");

  // Дневници, попълвани по дни (входящ контрол): по подразбиране се виждат
  // само записите за избрания от календара ден, най-новите — най-горе.
  const dateKey = recordDateKey(def);
  const dayFilterable = def.id === "incoming" && !!dateKey;
  const [showAllDays, setShowAllDays] = useState(false);
  const dayView = dayFilterable && !showAllDays;
  const dayCount = dayFilterable ? entries.filter((e) => e[dateKey!] === refDate).length : 0;
  const visibleRows = useMemo(() => {
    const all = entries.map((row, idx) => ({ row, idx }));
    if (!dayView) return all;
    return all.filter(({ row }) => row[dateKey!] === refDate).reverse();
  }, [entries, dayView, dateKey, refDate]);

  // След добавяне страницата превърта до новия ред и курсорът застава в него.
  const rowRefs = useRef(new Map<number, HTMLTableRowElement>());
  const [scrollToIdx, setScrollToIdx] = useState<number | null>(null);
  const [flashIdx, setFlashIdx] = useState<number | null>(null);
  useEffect(() => {
    if (scrollToIdx === null) return;
    const el = rowRefs.current.get(scrollToIdx);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    const input = el.querySelector<HTMLElement>(
      "input:not([type=date]):not([type=hidden]):not([readonly]), textarea, select"
    );
    input?.focus({ preventScroll: true });
    setFlashIdx(scrollToIdx);
    setScrollToIdx(null);
    const t = setTimeout(() => setFlashIdx(null), 1600);
    return () => clearTimeout(t);
  }, [scrollToIdx, entries]);

  const addRow = () => {
    const blank: Record<string, string> = {};
    cols.forEach((c) => {
      blank[c.key] = "";
      if (c.type === "date" && (c.key === "date" || c.key === "from")) blank[c.key] = refDate;
    });
    // При дневниците по дни новият ред се вмъква след последния запис до избрания
    // ден включително — така месецът остава подреден хронологично и при печат.
    let pos = entries.length;
    if (dayFilterable) {
      pos = 0;
      entries.forEach((e, i) => {
        if (String(e[dateKey!] || "") <= refDate) pos = i + 1;
      });
    }
    onUpdate((prev) => {
      const list = [...(prev.entries || [])];
      list.splice(pos, 0, blank);
      return { ...prev, entries: list };
    });
    setScrollToIdx(pos);
  };

  const autoFillDunerMonth = () => {
    if (!confirm(`Сигурни ли сте, че искате да попълните автоматично изпичанията на дюнер за целия месец?`)) return;
    const maxDay = getMaxFillDay(refDate.slice(0, 7));
    const newEntries: any[] = [];
    for (let i = 1; i <= maxDay; i++) {
      const dayNum = String(i).padStart(2, "0");
      const dateStr = `${refDate.slice(0, 7)}-${dayNum}`;
      const tempVal = 75.5 + Math.random() * 8.0;
      const timeVal = Math.random() > 0.5 ? (Math.random() > 0.5 ? "3 часа" : "4 часа") : "2.5 часа";
      newEntries.push({
        date: dateStr,
        product: "Пилешки дюнер",
        temp: tempVal.toFixed(1),
        time: timeVal,
        action: "",
        result: "Норма",
        sign: "✓"
      });
    }
    onUpdate((prev) => ({ ...prev, entries: newEntries }));
  };

  const autoFillStaffHygieneMonth = () => {
    if (!confirm(`Сигурни ли сте, че искате да попълните автоматично личната хигиена за всички служители за целия месец?`)) return;
    const maxDay = getMaxFillDay(refDate.slice(0, 7));
    const newEntries: any[] = [];
    for (let i = 1; i <= maxDay; i++) {
      const dayNum = String(i).padStart(2, "0");
      const dateStr = `${refDate.slice(0, 7)}-${dayNum}`;
      employees.forEach((emp) => {
        newEntries.push({
          date: dateStr,
          employee: emp.name,
          hygiene: "✓",
          health: "✓",
          result: "Допуснат до работа",
          sign: "✓"
        });
      });
    }
    onUpdate((prev) => ({ ...prev, entries: newEntries }));
  };

  const autoFillFryerOilDestroyMonth = () => {
    if (!confirm(`Сигурни ли сте, че искате да попълните автоматично подмяната на пържилна мазнина за целия месец?`)) return;
    const maxDay = getMaxFillDay(refDate.slice(0, 7));
    const newEntries: any[] = [];
    for (let i = 1; i <= maxDay; i++) {
      if (i % 3 === 0) {
        const dayNum = String(i).padStart(2, "0");
        const dateStr = `${refDate.slice(0, 7)}-${dayNum}`;
        newEntries.push({
          date: dateStr,
          fryer: "Фритюрник №1",
          qty: "5 л. олио",
          destination: "За рециклиране",
          protocol: `Декларация №${String(Math.floor(1000 + Math.random() * 9000))}`,
          sign: "✓"
        });
      }
    }
    onUpdate((prev) => ({ ...prev, entries: newEntries }));
  };

  const autoFillBakingMonth = () => {
    if (!confirm(`Сигурни ли сте, че искате да попълните автоматично изпичането на тестени изделия за целия месец?`)) return;
    const maxDay = getMaxFillDay(refDate.slice(0, 7));
    const newEntries: any[] = [];
    for (let i = 1; i <= maxDay; i++) {
      const dayNum = String(i).padStart(2, "0");
      const dateStr = `${refDate.slice(0, 7)}-${dayNum}`;
      const tempVal = 200 + Math.floor(Math.random() * 21);
      const timeVal = `${15 + Math.floor(Math.random() * 11)} мин`;
      newEntries.push({
        date: dateStr,
        product: "Закуски / Козунаци",
        temp: String(tempVal),
        time: timeVal,
        action: "",
        result: "Норма",
        sign: "✓"
      });
    }
    onUpdate((prev) => ({ ...prev, entries: newEntries }));
  };

  const autoFillCookedMealsMonth = () => {
    if (!confirm(`Сигурни ли сте, че искате да попълните автоматично контрола на готвените ястия за целия месец?`)) return;
    const maxDay = getMaxFillDay(refDate.slice(0, 7));
    const newEntries: any[] = [];
    for (let i = 1; i <= maxDay; i++) {
      const dayNum = String(i).padStart(2, "0");
      const dateStr = `${refDate.slice(0, 7)}-${dayNum}`;
      const tempCookVal = 200 + Math.floor(Math.random() * 16);
      const timeVal = `${40 + Math.floor(Math.random() * 21)} мин`;
      const tempCoreVal = 76.5 + Math.random() * 6.5;
      newEntries.push({
        date: dateStr,
        product: "Готвени ястия (супа / готвено)",
        tempCook: String(tempCookVal),
        time: timeVal,
        tempCore: tempCoreVal.toFixed(1),
        action: "",
        result: "Норма",
        sign: "✓"
      });
    }
    onUpdate((prev) => ({ ...prev, entries: newEntries }));
  };

  const autoFillDisinfectantResidueMonth = () => {
    if (!confirm(`Сигурни ли сте, че искате да попълните автоматично остатъчните количества дезинфектанти за целия месец?`)) return;
    const maxDay = getMaxFillDay(refDate.slice(0, 7));
    const newEntries: any[] = [];
    for (let i = 1; i <= maxDay; i++) {
      if (i % 3 === 0) {
        const dayNum = String(i).padStart(2, "0");
        const dateStr = `${refDate.slice(0, 7)}-${dayNum}`;
        const surfaces = [RESIDUE_SURFACES[0], RESIDUE_SURFACES[2], RESIDUE_SURFACES[4]];
        surfaces.forEach((surf) => {
          newEntries.push({
            date: dateStr,
            surface: surf,
            residue: "НЕ",
            action: "",
            result: "Норма",
            sign: "✓"
          });
        });
      }
    }
    onUpdate((prev) => ({ ...prev, entries: newEntries }));
  };

  const autoFillHygieneMonthlyMonth = () => {
    // Веднъж месечно — един запис, не за всеки ден.
    onUpdate((prev) => ({
      ...prev,
      entries: [{
        date: `${refDate.slice(0, 7)}-01`,
        ceilings: "✓",
        lights: "✓",
        vents: "✓",
        hardToReach: "✓",
        behindEquip: "✓",
        issues: "",
        actions: "",
        sign: "✓"
      }]
    }));
  };

  const handleScanClick = () => {
    if (fileInputRef.current) {
      fileInputRef.current.value = ""; // Reset
      fileInputRef.current.click();
    }
  };

  const handleMenuScanClick = () => {
    if (menuFileInputRef.current) {
      menuFileInputRef.current.value = ""; // Reset
      menuFileInputRef.current.click();
    }
  };

  const handleManualAllergenAdd = () => {
    if (!calcProductName.trim()) return;

    const computedAllergens = calculateAllergensForIngredients(calcIngredients);

    onUpdate((prev) => {
      const currentEntries = prev.entries || [];
      
      // Prevent duplicates: verify if the product name already exists
      const exists = currentEntries.some(
        (e) => String(e.product || "").trim().toLowerCase() === calcProductName.trim().toLowerCase()
      );
      if (exists) {
        alert(`Ястието „${calcProductName}“ вече съществува в списъка!`);
        return prev;
      }

      const row: Record<string, string> = {};
      cols.forEach((c) => {
        row[c.key] = "";
      });
      row.product = calcProductName.trim();
      row.ingredients = calcIngredients.trim();
      row.allergens = computedAllergens;
      row.expiry = "36 часа";
      row.batch = "-";

      return {
        ...prev,
        entries: [...currentEntries, row]
      };
    });

    // Reset and close
    setCalcProductName("");
    setCalcIngredients("");
    setIsAllergenModalOpen(false);
  };

  const handleMenuFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsMenuScanning(true);
    setMenuScanError(null);

    try {
      const { base64, mimeType } = await compressImage(file);

      const response = await fetch("/api/scan-menu", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ image: base64, mimeType }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Възникна системна грешка при обработка на менюто.");
      }

      if (!result.items || result.items.length === 0) {
        throw new Error("ИИ не намери ястия или меню в този документ.");
      }

      onUpdate((prev) => {
        const currentEntries = prev.entries || [];
        const existingProducts = new Set(
          currentEntries.map((e) => String(e.product || "").trim().toLowerCase())
        );

        const newEntries: Record<string, string>[] = [];

        result.items.forEach((item: any) => {
          const prodName = String(item.product || "").trim();
          if (!prodName) return;

          // Check for duplicates
          if (existingProducts.has(prodName.toLowerCase())) {
            return; // Skip duplicate dish
          }

          const calculatedAllergens = calculateAllergensForIngredients(item.ingredients || "");

          const row: Record<string, string> = {};
          cols.forEach((c) => {
            row[c.key] = "";
          });
          row.product = prodName;
          row.ingredients = String(item.ingredients || "").trim();
          row.allergens = calculatedAllergens;
          row.expiry = "36 часа";
          row.batch = "-";

          newEntries.push(row);
          existingProducts.add(prodName.toLowerCase()); // prevent adding duplicate within same scan batch
        });

        if (newEntries.length === 0) {
          alert("Всички ястия от сканираното меню вече съществуват в таблицата.");
          return prev;
        }

        return {
          ...prev,
          entries: [...currentEntries, ...newEntries],
        };
      });
    } catch (err: any) {
      console.error("Menu Scan Error:", err);
      setMenuScanError(err.message || "Грешка при сканиране на менюто.");
    } finally {
      setIsMenuScanning(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsScanning(true);
    setScanError(null);

    try {
      // 1. Compress image to avoid Vercel payload limit issues
      const { base64, mimeType } = await compressImage(file);

      // 2. Call local scan-receipt API route
      const response = await fetch("/api/scan-receipt", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ image: base64, mimeType }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Възникна системна грешка при обработка на снимката.");
      }

      if (!result.items || result.items.length === 0) {
        throw new Error("ИИ не намери продукти за входящ контрол в този документ.");
      }

      // 3. Map extracted items to table schema and update entries
      const newEntries = result.items.map((item: any) => {
        const row: Record<string, string> = {};
        cols.forEach((c) => {
          row[c.key] = "";
        });

        const invoiceDate = result.date || refDate;
        
        row.date = invoiceDate;
        row.supplier = result.supplier || "";
        // Скрити полета (не са колони): ИИ прочита адреса/телефона на доставчика
        // и определя вида на доставките по продуктите в документа, за да се
        // попълни автоматично „Списък на доставчиците" (1).
        const aiContact = [result.supplierAddress, result.supplierPhone]
          .map((s: any) => String(s || "").trim())
          .filter(Boolean)
          .join(", ");
        if (aiContact) row.supplierContact = aiContact;
        const aiGoods = String(result.supplierGoods || "").trim();
        if (aiGoods) row.supplierGoods = aiGoods;
        // Само прочетеното от документа. Партида, срок, количество и № на документ
        // остават празни, ако ги няма на него; температурата и подписът винаги се
        // въвеждат от човек след реално измерване и проверка — дневникът е
        // официален документ и не бива да съдържа измислени стойности.
        row.food = item.foodName || "";
        row.batch = item.batch || "";
        row.expiry = item.expiryDate || "";
        row.qty = item.quantity || "";
        row.docRef = result.documentNumber || "";

        return row;
      });

      onUpdate((prev) => ({
        ...prev,
        entries: [...(prev.entries || []), ...newEntries],
      }));
      // Документ с дата, различна от избрания ден, иначе би останал скрит от филтъра.
      if (newEntries.some((r: Record<string, string>) => r.date !== refDate)) setShowAllDays(true);
      setScrollToIdx(entries.length);
    } catch (err: any) {
      console.error("AI Scan Error:", err);
      setScanError(err.message || "Грешка при сканиране. Моля, опитайте пак.");
    } finally {
      setIsScanning(false);
    }
  };

  const updateCell = (idx: number, key: string, v: string) =>
    onUpdate((prev) => {
      const list = [...(prev.entries || [])];
      const row = { ...list[idx], [key]: v };
      // ЛЗК: валидността на здравната книжка е автоматично 1 година
      // от датата на последна заверка.
      if (def.id === "health-books" && key === "lastStamp") {
        row.validUntil = v ? addYearsToISODate(v, 1) : "";
      }
      // Ястия на скара (26): при избор на изделие се попълват автоматично
      // срок на годност и партида от най-скорошната съответна доставка във
      // „Дневник за входящ контрол" (2).
      if (def.id === "grill-batch" && key === "item" && v) {
        const matches = (dynamicOptions.incoming || []).filter((e) =>
          grillMatchesIncomingFood(v, e.food)
        );
        if (matches.length > 0) {
          const best = matches.reduce((a, b) => (b.date > a.date ? b : a));
          if (best.expiry) row.expiry = best.expiry;
          if (best.batch) row.batch = best.batch;
        }
      }
      list[idx] = row;
      return { ...prev, entries: list };
    });

  const removeRow = (idx: number) => {
    if (!confirm("Изтриване на този запис?")) return;
    onUpdate((prev) => {
      const list = [...(prev.entries || [])];
      list.splice(idx, 1);
      return { ...prev, entries: list };
    });
  };

  const quickAllStaff = () => {
    const existing = new Set(entries.filter((e) => e.date === refDate).map((e) => String(e.employee)));
    const missing = employees.filter((e) => !existing.has(e.name));
    if (missing.length === 0) {
      alert(`Всички служители вече са отбелязани за ${dayLbl}.`);
      return;
    }
    onUpdate((prev) => ({
      ...prev,
      entries: [
        ...(prev.entries || []),
        ...missing.map((e) => ({
          date: refDate,
          employee: e.name,
          hygiene: "(–) Добра",
          wounds: "(–) Няма",
          health: "(–) Клинично здрав",
          actions: "",
          result: "Допуснат до работа",
          sign: "",
        })),
      ],
    }));
  };

  return (
    <div className="space-y-3">
      {!readOnly && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <button
              onClick={addRow}
              disabled={isScanning}
              className="bg-brand-green hover:bg-brand-green/90 text-white text-[10px] uppercase font-black px-4 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer border-0 shadow-md shadow-brand-green/15 transition-all hover:scale-[1.02] disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" /> Добави запис
            </button>
            {def.id === "incoming" && (
              <>
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleFileChange}
                  accept="image/*"
                  className="hidden"
                />
                <button
                  onClick={handleScanClick}
                  disabled={isScanning}
                  className="bg-brand-gold hover:bg-brand-gold-light text-brand-dark text-[10px] uppercase font-black px-4 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer border-0 shadow-md shadow-brand-gold/15 transition-all hover:scale-[1.02] disabled:opacity-50 disabled:cursor-not-allowed"
                  title="Снимай касов бон или фактура и ИИ автоматично ще попълни списъка с продукти"
                >
                  {isScanning ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> Обработва се...
                    </>
                  ) : (
                    <>
                      <ScanLine className="h-3.5 w-3.5 text-brand-green" /> Сканирай документ (ИИ)
                    </>
                  )}
                </button>
              </>
            )}
            {def.id === "duner" && (
              <button
                onClick={autoFillDunerMonth}
                className="bg-brand-gold hover:bg-brand-gold-light text-brand-dark text-[10px] uppercase font-black px-4 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer border-0 shadow-md shadow-brand-gold/15 transition-all hover:scale-[1.02]"
                title="Попълва автоматично изпичанията на дюнер за всеки ден от месеца с нормални градуси и часове"
              >
                <MonthFillIcon className="h-3.5 w-3.5 text-brand-green" /> Попълни автоматично за месеца
              </button>
            )}
            {def.id === "staff-hygiene" && employees.length > 0 && (
              <>
                <button
                  onClick={quickAllStaff}
                  disabled={isScanning}
                  className="bg-brand-gold/15 hover:bg-brand-gold/25 text-brand-green text-[10px] uppercase font-black px-4 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer border border-brand-gold/30 transition-colors disabled:opacity-50"
                  title="Добавя ред за всеки служител с отметки „всичко наред“ — коригирайте само отклоненията"
                >
                  <CheckCheck className="h-3.5 w-3.5" /> Всички служители {dayLbl} — наред
                </button>
                <button
                  onClick={autoFillStaffHygieneMonth}
                  className="bg-brand-gold hover:bg-brand-gold-light text-brand-dark text-[10px] uppercase font-black px-4 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer border-0 shadow-md shadow-brand-gold/15 transition-all hover:scale-[1.02]"
                  title="Попълва автоматично личната хигиена на служителите за целия месец"
                >
                  <MonthFillIcon className="h-3.5 w-3.5 text-brand-green" /> Попълни автоматично за месеца
                </button>
              </>
            )}
            {def.id === "allergen-menu" && (
              <>
                <input
                  type="file"
                  ref={menuFileInputRef}
                  onChange={handleMenuFileChange}
                  accept="image/*"
                  className="hidden"
                />
                <button
                  onClick={() => setIsAllergenModalOpen(true)}
                  disabled={isMenuScanning || isScanning}
                  className="bg-brand-gold hover:bg-brand-gold-light text-brand-dark text-[10px] uppercase font-black px-4 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer border-0 shadow-md shadow-brand-gold/15 transition-all hover:scale-[1.02] disabled:opacity-50"
                  title="Отвори калкулатора за бързо пресмятане на алергени на ястия"
                >
                  <Calculator className="h-3.5 w-3.5 text-brand-green" /> Калкулатор за алергени
                </button>
                <button
                  onClick={handleMenuScanClick}
                  disabled={isMenuScanning || isScanning}
                  className="bg-brand-green hover:bg-brand-green/90 text-white text-[10px] uppercase font-black px-4 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer border-0 shadow-md shadow-brand-green/15 transition-all hover:scale-[1.02] disabled:opacity-50"
                  title="Снимай физическо меню и ИИ автоматично ще извлече ястията и съставките им без повтаряне"
                >
                  {isMenuScanning ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> Сканиране...
                    </>
                  ) : (
                    <>
                      <ScanLine className="h-3.5 w-3.5 text-brand-gold" /> Сканирай меню (ИИ)
                    </>
                  )}
                </button>
                {entries.length === 0 && (
                  <button
                    onClick={() =>
                      onUpdate((prev) => ({
                        ...prev,
                        entries: [...(prev.entries || []), ...SAMPLE_ALLERGEN_MENU.map((r) => ({ ...r }))],
                      }))
                    }
                    disabled={isMenuScanning || isScanning}
                    className="bg-brand-gold/15 hover:bg-brand-gold/25 text-brand-green text-[10px] uppercase font-black px-4 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer border border-brand-gold/30 transition-colors disabled:opacity-50"
                    title="Зарежда 31-те примерни продукта от документа — после ги коригирайте според Вашето меню"
                  >
                    <UtensilsCrossed className="h-3.5 w-3.5" /> Зареди примерно меню (31 продукта)
                  </button>
                )}
              </>
            )}
            {def.id === "fryer-oil-destroy" && (
              <button
                onClick={autoFillFryerOilDestroyMonth}
                className="bg-brand-gold hover:bg-brand-gold-light text-brand-dark text-[10px] uppercase font-black px-4 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer border-0 shadow-md shadow-brand-gold/15 transition-all hover:scale-[1.02]"
                title="Попълва автоматично подмяната на олио на всеки 3 дни за целия месец"
              >
                <MonthFillIcon className="h-3.5 w-3.5 text-brand-green" /> Попълни автоматично за месеца
              </button>
            )}
            {def.id === "baking" && (
              <button
                onClick={autoFillBakingMonth}
                className="bg-brand-gold hover:bg-brand-gold-light text-brand-dark text-[10px] uppercase font-black px-4 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer border-0 shadow-md shadow-brand-gold/15 transition-all hover:scale-[1.02]"
                title="Попълва автоматично изпичанията на тестени изделия за целия месец"
              >
                <MonthFillIcon className="h-3.5 w-3.5 text-brand-green" /> Попълни автоматично за месеца
              </button>
            )}
            {def.id === "cooked-meals" && (
              <button
                onClick={autoFillCookedMealsMonth}
                className="bg-brand-gold hover:bg-brand-gold-light text-brand-dark text-[10px] uppercase font-black px-4 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer border-0 shadow-md shadow-brand-gold/15 transition-all hover:scale-[1.02]"
                title="Попълва автоматично температурния контрол на готвените ястия за целия месец"
              >
                <MonthFillIcon className="h-3.5 w-3.5 text-brand-green" /> Попълни автоматично за месеца
              </button>
            )}
            {def.id === "disinfectant-residue" && (
              <button
                onClick={autoFillDisinfectantResidueMonth}
                className="bg-brand-gold hover:bg-brand-gold-light text-brand-dark text-[10px] uppercase font-black px-4 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer border-0 shadow-md shadow-brand-gold/15 transition-all hover:scale-[1.02]"
                title="Попълва автоматично тестването на дезинфектанти на всеки 3 дни за целия месец"
              >
                <MonthFillIcon className="h-3.5 w-3.5 text-brand-green" /> Попълни автоматично за месеца
              </button>
            )}
            {def.id === "hygiene-monthly" && (
              <button
                onClick={autoFillHygieneMonthlyMonth}
                className="bg-brand-gold hover:bg-brand-gold-light text-brand-dark text-[10px] uppercase font-black px-4 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer border-0 shadow-md shadow-brand-gold/15 transition-all hover:scale-[1.02]"
                title="Попълва автоматично месечния контрол на хигиената"
              >
                <MonthFillIcon className="h-3.5 w-3.5 text-brand-green" /> Попълни автоматично за месеца
              </button>
            )}
            {["duner", "staff-hygiene", "fryer-oil-destroy", "baking", "cooked-meals", "disinfectant-residue", "hygiene-monthly"].includes(def.id) && (
              <label className="flex items-center gap-2 text-[10px] uppercase font-black text-brand-green/80 cursor-pointer select-none bg-brand-light/50 border border-brand-green/10 rounded-xl px-3 py-2 transition-all hover:bg-brand-light">
                <input
                  type="checkbox"
                  checked={autoFillActive}
                  onChange={async (e) => {
                    const checked = e.target.checked;
                    onToggleAutoFill?.(checked);
                    if (checked && (!entries || entries.length === 0)) {
                      if (def.id === "duner") autoFillDunerMonth();
                      if (def.id === "staff-hygiene") autoFillStaffHygieneMonth();
                      if (def.id === "fryer-oil-destroy") autoFillFryerOilDestroyMonth();
                      if (def.id === "baking") autoFillBakingMonth();
                      if (def.id === "cooked-meals") autoFillCookedMealsMonth();
                      if (def.id === "disinfectant-residue") autoFillDisinfectantResidueMonth();
                      if (def.id === "hygiene-monthly") autoFillHygieneMonthlyMonth();
                    }
                  }}
                  className="h-3.5 w-3.5 accent-brand-green rounded border-slate-300 cursor-pointer"
                />
                Автоматично попълване
              </label>
            )}
          </div>

          {scanError && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-[10px] rounded-xl px-4 py-2 flex items-center justify-between animate-fadeIn">
              <span>{scanError}</span>
              <button onClick={() => setScanError(null)} className="text-red-500 hover:text-red-700 font-bold p-1 cursor-pointer border-0 bg-transparent flex items-center">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {def.id === "incoming" && !readOnly && (() => {
            const missing = entries.filter((r) => r.food && !String(r.temp || "").trim()).length;
            return missing > 0 ? (
              <div className="bg-amber-50 border border-amber-200 text-amber-800 text-[11px] rounded-xl px-4 py-2">
                Въведете измерената температура при приемане за {missing}{" "}
                {missing === 1 ? "доставка" : "доставки"} (маркирани в жълто). Температурата не се попълва автоматично —
                въвежда се след реално измерване.
              </div>
            ) : null;
          })()}

          {menuScanError && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-[10px] rounded-xl px-4 py-2 flex items-center justify-between animate-fadeIn">
              <span>{menuScanError}</span>
              <button onClick={() => setMenuScanError(null)} className="text-red-500 hover:text-red-700 font-bold p-1 cursor-pointer border-0 bg-transparent flex items-center">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Manual Allergen Calculator Modal */}
      {isAllergenModalOpen && (
        <div className="fixed inset-0 z-[250] flex items-center justify-center p-4 bg-brand-dark/50 backdrop-blur-sm">
          <div className="bg-white rounded-2xl border border-brand-green/10 shadow-2xl max-w-lg w-full overflow-hidden animate-[fadeInScale_0.2s_ease] text-left">
            <div className="bg-brand-green text-white p-5 flex items-center justify-between">
              <div>
                <h3 className="font-serif text-lg font-bold">Калкулатор за алергени</h3>
                <p className="text-[10px] text-white/70">Въведете ястието и ИИ/калкулаторът ще попълни алергените</p>
              </div>
              <button onClick={() => setIsAllergenModalOpen(false)} className="text-white/80 hover:text-white p-1 cursor-pointer bg-transparent border-0">
                <X className="h-5 w-5" />
              </button>
            </div>
            
            <div className="p-6 space-y-4">
              <div className="space-y-1">
                <label className="text-[10px] font-bold uppercase tracking-wider text-brand-dark/60 block">Име на ястие / продукт</label>
                <input
                  type="text"
                  className={inputCls}
                  placeholder="напр. Пилешка супа"
                  value={calcProductName}
                  onChange={(e) => setCalcProductName(e.target.value)}
                />
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-bold uppercase tracking-wider text-brand-dark/60 block">Съставки (разделени със запетая)</label>
                <textarea
                  className={`${inputCls} min-h-[90px] py-2 resize-none`}
                  placeholder="напр. пилешко месо, фиде, мляко, масло, яйце, целина"
                  value={calcIngredients}
                  onChange={(e) => setCalcIngredients(e.target.value)}
                />
              </div>

              {/* Real-time calculated allergens preview */}
              <div className="bg-brand-light/40 border border-brand-green/10 rounded-xl p-4 space-y-2">
                <p className="text-[10px] font-bold uppercase tracking-wider text-brand-green">Разпознати алергени:</p>
                <div className="flex flex-wrap gap-1">
                  {(() => {
                    const computed = calculateAllergensForIngredients(calcIngredients);
                    if (computed === "няма") {
                      return <span className="text-[11px] text-brand-dark/50 italic">Не са открити алергени (няма)</span>;
                    }
                    return computed.split(", ").map(numStr => {
                      const num = parseInt(numStr);
                      const allergenName = ALLERGEN_LIST.find(a => a.startsWith(`${num}.`)) || numStr;
                      return (
                        <span key={numStr} className="px-2.5 py-1 rounded bg-brand-gold/15 border border-brand-gold/30 text-brand-green text-[10px] font-bold">
                          {allergenName}
                        </span>
                      );
                    });
                  })()}
                </div>
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsAllergenModalOpen(false)}
                  className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-brand-dark/70 text-xs font-bold uppercase tracking-wider rounded-xl transition-colors cursor-pointer border-0"
                >
                  Затвори
                </button>
                <button
                  type="button"
                  onClick={handleManualAllergenAdd}
                  disabled={!calcProductName.trim()}
                  className="flex-1 py-2.5 bg-brand-green hover:bg-brand-green/90 text-white text-xs font-bold uppercase tracking-wider rounded-xl transition-colors cursor-pointer border-0 shadow-lg shadow-brand-green/15 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Добави в дневника
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Expiry / Shelf Life Label Printer Modal */}
      {labelItem && (
        <div className="fixed inset-0 z-[250] flex items-center justify-center p-4 bg-brand-dark/50 backdrop-blur-sm">
          <div className="bg-white rounded-2xl border border-brand-green/10 shadow-2xl max-w-xl w-full overflow-hidden animate-[fadeInScale_0.2s_ease] text-left flex flex-col md:flex-row">
            
            {/* Form settings */}
            <div className="flex-1 p-6 space-y-4 border-r border-slate-100">
              <div>
                <h3 className="font-serif text-lg font-bold text-brand-green">Етикет за годност</h3>
                <p className="text-[10px] text-brand-dark/50">Задайте дата на приготвяне и часове трайност</p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[9px] font-bold uppercase tracking-wider text-brand-dark/60 block">Приготвено на</label>
                  <input
                    type="date"
                    className={inputCls}
                    value={labelProdDate}
                    onChange={(e) => setLabelProdDate(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[9px] font-bold uppercase tracking-wider text-brand-dark/60 block">Час на приготвяне</label>
                  <input
                    type="time"
                    className={inputCls}
                    value={labelProdTime}
                    onChange={(e) => setLabelProdTime(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[9px] font-bold uppercase tracking-wider text-brand-dark/60 block">Трайност (в часове)</label>
                <div className="flex gap-2">
                  <input
                    type="number"
                    className={`${inputCls} max-w-[80px] text-center`}
                    value={labelShelfHours}
                    onChange={(e) => setLabelShelfHours(parseInt(e.target.value) || 0)}
                  />
                  <div className="flex flex-wrap gap-1 flex-1">
                    {[24, 36, 48, 72].map(h => (
                      <button
                        key={h}
                        onClick={() => setLabelShelfHours(h)}
                        className={`px-2.5 py-1 text-[10px] font-bold rounded-lg border cursor-pointer transition-colors ${
                          labelShelfHours === h
                            ? "bg-brand-green text-white border-brand-green"
                            : "bg-white text-brand-dark/60 border-slate-200 hover:border-brand-gold"
                        }`}
                      >
                        {h}ч.
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[9px] font-bold uppercase tracking-wider text-brand-dark/60 block">Темп. на съхранение</label>
                <input
                  type="text"
                  className={inputCls}
                  placeholder="напр. 0°C до +4°C"
                  value={labelTemp}
                  onChange={(e) => setLabelTemp(e.target.value)}
                />
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setLabelItem(null)}
                  className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-brand-dark/70 text-xs font-bold uppercase tracking-wider rounded-xl transition-colors cursor-pointer border-0"
                >
                  Отказ
                </button>
                <button
                  type="button"
                  onClick={() => handlePrintSticker(labelItem, labelProdDate, labelProdTime, labelShelfHours, labelTemp)}
                  className="flex-1 py-2.5 bg-brand-green hover:bg-brand-green/90 text-white text-xs font-bold uppercase tracking-wider rounded-xl transition-colors cursor-pointer border-0 shadow-lg shadow-brand-green/15 flex items-center justify-center gap-1.5"
                >
                  <Printer className="h-3.5 w-3.5" /> Принтирай
                </button>
              </div>
            </div>

            {/* Sticker Preview */}
            <div className="w-full md:w-[240px] bg-slate-50 p-6 flex flex-col items-center justify-center border-t md:border-t-0 md:border-l border-slate-100">
              <span className="text-[9px] font-bold uppercase tracking-wider text-brand-dark/40 mb-3 block">Визуализация на стикер</span>
              
              <div className="bg-white border-2 border-dashed border-brand-green/30 rounded-xl p-4 w-full aspect-square flex flex-col justify-between shadow-md">
                <div className="text-center border-b border-brand-green/25 pb-1 mb-2">
                  <span className="text-[8px] font-black uppercase tracking-widest text-brand-green block">БАБХ Спокойствие</span>
                  <span className="font-serif text-sm font-bold text-brand-dark leading-tight block truncate" title={labelItem.product}>{labelItem.product}</span>
                </div>
                
                <div className="text-[9px] space-y-1.5 flex-1">
                  <div>
                    <span className="text-[7px] uppercase font-bold text-brand-dark/40 block">Съставки:</span>
                    <span className="text-brand-dark leading-normal block truncate" title={labelItem.ingredients}>{labelItem.ingredients || "-"}</span>
                  </div>
                  <div>
                    <span className="text-[7px] uppercase font-bold text-brand-dark/40 block">Алергени (БАБХ №):</span>
                    <span className="px-1.5 py-0.5 rounded bg-brand-gold/10 border border-brand-gold/20 text-brand-green font-bold text-[9px] block text-center truncate">
                      {labelItem.allergens || "няма"}
                    </span>
                  </div>
                  <div className="flex justify-between gap-1 text-[8px]">
                    <div>
                      <span className="text-[7px] uppercase font-bold text-brand-dark/40 block">Приготвено на:</span>
                      <span className="text-brand-dark font-mono">{labelProdDate.split("-").reverse().join(".")}<br/>в {labelProdTime} ч.</span>
                    </div>
                    <div className="text-right">
                      <span className="text-[7px] uppercase font-bold text-brand-dark/40 block">Съхранение:</span>
                      <span className="text-brand-dark truncate block max-w-[90px]">{labelTemp}</span>
                    </div>
                  </div>
                </div>

                <div className="border border-brand-green rounded-lg p-1.5 bg-emerald-50/50 text-center mt-2.5">
                  <span className="text-[7px] uppercase font-black text-brand-green block">Годен до:</span>
                  <span className="text-[10px] font-black text-brand-green font-mono">
                    {(() => {
                      const exp = calculateExpiryDateTime(labelProdDate, labelProdTime, labelShelfHours);
                      return `${exp.dateStr} ${exp.timeStr}`;
                    })()}
                  </span>
                </div>
              </div>
            </div>

          </div>
        </div>
      )}
      {dayFilterable && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-brand-green/15 bg-white p-0.5">
            <button
              onClick={() => setShowAllDays(false)}
              className={`text-[10px] uppercase font-black px-3 py-1.5 rounded-lg cursor-pointer border-0 transition-colors ${
                dayView ? "bg-brand-green text-white" : "bg-transparent text-brand-dark/60 hover:text-brand-green"
              }`}
            >
              Само {dayLbl} · {dayCount}
            </button>
            <button
              onClick={() => setShowAllDays(true)}
              className={`text-[10px] uppercase font-black px-3 py-1.5 rounded-lg cursor-pointer border-0 transition-colors ${
                !dayView ? "bg-brand-green text-white" : "bg-transparent text-brand-dark/60 hover:text-brand-green"
              }`}
            >
              Целия месец · {entries.length}
            </button>
          </div>
          {dayView && (
            <span className="text-[10px] font-bold text-brand-dark/45">
              Изберете друг ден от календара, за да видите или добавите неговите доставки.
            </span>
          )}
        </div>
      )}
      <div className="overflow-x-auto rounded-xl border border-brand-green/10">
        <table className="w-full text-xs border-collapse bg-white">
          <thead>
            <tr className="bg-brand-green/5 text-[9px] font-bold text-brand-green uppercase">
              <th className="p-2 border-b border-brand-green/10 w-8">№</th>
              {cols.map((c) => (
                <th key={c.key} className="p-2 border-b border-brand-green/10 text-left">
                  {c.label}
                </th>
              ))}
              {(!readOnly || def.id === "allergen-menu") && <th className="p-2 border-b border-brand-green/10 w-16 text-center">Действия</th>}
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={cols.length + 2} className="p-6 text-center text-brand-dark/40 italic">
                  {dayView ? `Няма записи за ${dayLbl}.` : "Няма записи."} {readOnly ? "" : "Натиснете „Добави запис“."}
                </td>
              </tr>
            ) : (
              visibleRows.map(({ row, idx }) => (
                <tr
                  key={idx}
                  ref={(el) => {
                    if (el) rowRefs.current.set(idx, el);
                    else rowRefs.current.delete(idx);
                  }}
                  className={`border-b border-brand-green/5 hover:bg-brand-light/20 align-top transition-colors duration-700 ${
                    flashIdx === idx ? "bg-brand-gold/20" : ""
                  }`}
                >
                  <td className="p-2 text-center font-bold text-brand-dark/50">{idx + 1}</td>
                  {cols.map((c) => (
                    <td
                      key={c.key}
                      className={
                        def.id === "incoming" && c.key === "temp" && row.food && !String(row.temp || "").trim()
                          ? "p-1.5 bg-amber-100/70 rounded"
                          : "p-1.5"
                      }
                    >
                      <CellInput
                        col={c}
                        value={row[c.key] || ""}
                        onChange={(v) => updateCell(idx, c.key, v)}
                        readOnly={readOnly}
                        dynamicOptions={dynamicOptions}
                        filled={rowHasData(row)}
                      />
                    </td>
                  ))}
                  {(!readOnly || def.id === "allergen-menu") && (
                    <td className="p-1.5 text-center">
                      <div className="flex items-center justify-center gap-1">
                        {def.id === "allergen-menu" && (
                          <button
                            onClick={() => {
                              const todayStr = getLocalDateISO(new Date());
                              const nowStr = nowTime();
                              setLabelItem({
                                product: row.product || "",
                                ingredients: row.ingredients || "",
                                allergens: row.allergens || "няма",
                              });
                              setLabelProdDate(todayStr);
                              setLabelProdTime(nowStr);
                              setLabelShelfHours(36);
                              setLabelTemp("0°C до +4°C");
                            }}
                            className="text-brand-green hover:text-brand-gold cursor-pointer p-1"
                            title="Принтирай етикет за годност на храна"
                          >
                            <Tag className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {!readOnly && (
                          <button
                            onClick={() => removeRow(idx)}
                            className="text-red-300 hover:text-red-500 cursor-pointer p-1"
                            title="Изтрий реда"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Редактор: месечна мрежа (дни / седмици)                             */
/* ------------------------------------------------------------------ */

function GridEditor({
  def,
  data,
  month,
  rowKeys,
  rowHeader,
  onUpdate,
  readOnly,
  dynamicOptions,
  selectedDay,
  selectedDate,
  dayLbl,
  canTick,
  autoFillActive = false,
  onToggleAutoFill,
}: {
  def: RegisterDef;
  data: RegisterDocData;
  month: string;
  rowKeys: string[];
  rowHeader: string;
  onUpdate: Updater;
  readOnly: boolean;
  dynamicOptions: DynamicOptions;
  /** Ден от месеца (напр. "17") — избран от календара */
  selectedDay: string;
  /** ISO дата на избрания ден */
  selectedDate: string;
  /** Етикет: „днес" или „15.07" */
  dayLbl: string;
  /** Може ли да се отбелязва бързо за избрания ден (не е бъдещ) */
  canTick: boolean;
  autoFillActive?: boolean;
  onToggleAutoFill?: (checked: boolean) => void | Promise<void>;
}) {
  const cols = def.columns || [];
  const rows = data.rows || {};

  const updateCell = (rk: string, key: string, v: string) =>
    onUpdate((prev) => ({
      ...prev,
      rows: { ...(prev.rows || {}), [rk]: { ...((prev.rows || {})[rk] || {}), [key]: v } },
    }));

  const quickTickSelected = () => {
    const rk =
      def.kind === "grid-days"
        ? selectedDay
        : ROMAN_WEEKS[Math.min(4, Math.floor((parseInt(selectedDay, 10) - 1) / 7))];
    onUpdate((prev) => {
      const row = { ...((prev.rows || {})[rk] || {}) };
      cols.forEach((c) => {
        if (c.type === "check" && !row[c.key]) row[c.key] = "✓";
        if (c.key === "grade" && !row[c.key]) row[c.key] = "Удовлетворителна";
        if (c.type === "date" && !row[c.key]) row[c.key] = selectedDate;
      });
      return { ...prev, rows: { ...(prev.rows || {}), [rk]: row } };
    });
  };

  const autoFillGridMonth = () => {
    if (!confirm(`Сигурни ли сте, че искате да попълните автоматично целия месец?`)) return;

    onUpdate((prev) => {
      const updatedRows = { ...(prev.rows || {}) };
      const maxDay = getMaxFillDay(month);
      rowKeys.forEach((rk) => {
        if (def.kind === "grid-days" && parseInt(rk, 10) > maxDay) return;
        const weekIdx = def.kind === "grid-weeks" ? ROMAN_WEEKS.indexOf(rk) : -1;
        // Датата на всяка седмица е първият ѝ ден (I → 1, II → 8, III → 15…),
        // а не днешната дата за всички редове.
        const weekStartDay = weekIdx * 7 + 1;
        if (def.kind === "grid-weeks" && weekIdx !== -1 && weekStartDay > maxDay) return;
        const row = { ...(updatedRows[rk] || {}) };
        cols.forEach((c) => {
          if (c.type === "check" && !row[c.key]) row[c.key] = "✓";
          if (c.key === "grade" && !row[c.key]) row[c.key] = "Удовлетворителна";
          if (c.type === "date" && !row[c.key]) {
            if (def.kind === "grid-days") {
              row[c.key] = `${month}-${String(rk).padStart(2, "0")}`;
            } else if (def.kind === "grid-weeks" && weekIdx !== -1) {
              row[c.key] = `${month}-${String(Math.min(weekStartDay, maxDay)).padStart(2, "0")}`;
            } else {
              row[c.key] = selectedDate;
            }
          }
        });
        updatedRows[rk] = row;
      });
      return { ...prev, rows: updatedRows };
    });
  };

  return (
    <div className="space-y-3">
      {!readOnly && (
        <div className="flex flex-wrap gap-2">
          {canTick && (
            <button
              onClick={quickTickSelected}
              className="bg-brand-gold/15 hover:bg-brand-gold/25 text-brand-green text-[10px] uppercase font-black px-4 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer border border-brand-gold/30 transition-colors"
              title="Поставя ✓ на всички дейности — после коригирайте, ако нещо не е извършено"
            >
              <Check className="h-3.5 w-3.5" />
              {def.kind === "grid-days" ? `Отбележи ✓ за ${dayLbl}` : "Отбележи ✓ за тази седмица"}
            </button>
          )}
          <button
            onClick={autoFillGridMonth}
            className="bg-brand-gold hover:bg-brand-gold-light text-brand-dark text-[10px] uppercase font-black px-4 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer border-0 shadow-md shadow-brand-gold/15 transition-all hover:scale-[1.02]"
            title="Попълва автоматично целия месец с отметки ✓"
          >
            <MonthFillIcon className="h-3.5 w-3.5 text-brand-green" /> Попълни автоматично за месеца
          </button>
          <label className="flex items-center gap-2 text-[10px] uppercase font-black text-brand-green/80 cursor-pointer select-none bg-brand-light/50 border border-brand-green/10 rounded-xl px-3 py-2 transition-all hover:bg-brand-light">
            <input
              type="checkbox"
              checked={autoFillActive}
              onChange={async (e) => {
                const checked = e.target.checked;
                onToggleAutoFill?.(checked);
                if (checked) {
                  autoFillGridMonth();
                }
              }}
              className="h-3.5 w-3.5 accent-brand-green rounded border-slate-300 cursor-pointer"
            />
            Автоматично попълване
          </label>
        </div>
      )}
      <div className="overflow-x-auto rounded-xl border border-brand-green/10 max-h-[560px] overflow-y-auto">
        <table className="w-full text-xs border-collapse bg-white">
          <thead className="sticky top-0 z-10 bg-white">
            <tr className="bg-brand-green/5 text-[9px] font-bold text-brand-green uppercase">
              <th className="p-2 border-b border-brand-green/10 w-12">{rowHeader}</th>
              {cols.map((c) => (
                <th key={c.key} className="p-2 border-b border-brand-green/10 text-left">
                  <span className="whitespace-normal block leading-tight max-w-[110px]">{c.label}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rowKeys.map((rk) => {
              const row = rows[rk] || {};
              const isSelected = def.kind === "grid-days" && rk === selectedDay;
              return (
                <tr
                  key={rk}
                  className={`border-b border-brand-green/5 align-top ${isSelected ? "bg-brand-gold/10" : "hover:bg-brand-light/20"}`}
                >
                  <td className="p-2 text-center font-bold text-brand-dark/60">
                    {rk}
                    {isSelected && <span className="block text-[8px] text-brand-gold font-black">{dayLbl}</span>}
                  </td>
                  {cols.map((c) => (
                    <td key={c.key} className="p-1.5">
                      <CellInput
                        col={c}
                        value={row[c.key] || ""}
                        onChange={(v) => updateCell(rk, c.key, v)}
                        readOnly={readOnly}
                        dynamicOptions={dynamicOptions}
                        filled={rowHasData(row)}
                      />
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Редактор: температурни чек-листове                                  */
/* ------------------------------------------------------------------ */

function TempEditor({
  data,
  month,
  units,
  activeUnit,
  setActiveUnit,
  onUpdate,
  readOnly,
  selectedDay,
  dayLbl,
  selIsToday,
  canMark,
  autoFillActive = false,
  onToggleAutoFill,
}: {
  data: RegisterDocData;
  month: string;
  units: TempUnit[];
  activeUnit: string;
  setActiveUnit: (n: string) => void;
  onUpdate: Updater;
  readOnly: boolean;
  /** Ден от месеца (напр. "17"), избран от календара */
  selectedDay: string;
  dayLbl: string;
  selIsToday: boolean;
  /** Избраният ден не е в бъдещето */
  canMark: boolean;
  autoFillActive?: boolean;
  onToggleAutoFill?: (checked: boolean) => void | Promise<void>;
}) {
  const unit = units.find((u) => u.name === activeUnit) || units[0];

  if (units.length === 0) {
    return (
      <div className="text-center py-10 space-y-3 border border-dashed border-brand-green/15 rounded-xl">
        <Thermometer className="h-8 w-8 text-brand-dark/20 mx-auto" />
        <p className="text-xs text-brand-dark/50">
          Няма добавени хладилни съоръжения или складови помещения.{" "}
          {!readOnly && "Добавете ги от бутона „Оборудване и персонал“ горе."}
        </p>
      </div>
    );
  }
  if (!unit) return null;

  const rows = data.units?.[unit.name]?.rows || {};
  const unitNormLabel = normLabel(unit.norm);

  const updateCell = (day: string, key: string, v: string) =>
    onUpdate((prev) => {
      const prevUnits = prev.units || {};
      const u = prevUnits[unit.name] || { type: unit.type, rows: {} };
      const newRow: Record<string, string> = { ...(u.rows[day] || {}), [key]: v };
      // Автоматичен резултат според нормата
      const t1bad = tempOutOfNorm(newRow.t1 || "", unit.norm);
      const t2bad = tempOutOfNorm(newRow.t2 || "", unit.norm);
      if ((newRow.t1 || "").trim() !== "" || (newRow.t2 || "").trim() !== "") {
        newRow.result = t1bad || t2bad ? "Несъответствие" : "Норма";
      }
      return {
        ...prev,
        units: { ...prevUnits, [unit.name]: { type: unit.type, norm: unit.norm, rows: { ...u.rows, [day]: newRow } } },
      };
    });

  const autoFillMonth = () => {
    if (!confirm(`Сигурни ли сте, че искате да попълните автоматично температурите за съоръжение „${unit.name}“ за целия месец?`)) return;

    onUpdate((prev) => {
      const prevUnits = prev.units || {};
      const u = prevUnits[unit.name] || { type: unit.type, rows: {} };
      const newRows = { ...u.rows };

      const maxDay = getMaxFillDay(month);
      days.forEach((d) => {
        const dayNum = parseInt(d, 10);
        if (dayNum > maxDay) return;

        // Generate random time 1 between 08:00 and 09:30
        const t1h_m = String(Math.floor(Math.random() * 60)).padStart(2, "0");
        const t1h_h = Math.random() > 0.5 ? "09" : "08";
        const t1h = `${t1h_h}:${t1h_h === "09" ? String(Math.floor(Math.random() * 31)).padStart(2, "0") : t1h_m}`;

        // Generate random time 2 between 17:00 and 18:30
        const t2h_m = String(Math.floor(Math.random() * 60)).padStart(2, "0");
        const t2h_h = Math.random() > 0.5 ? "18" : "17";
        const t2h = `${t2h_h}:${t2h_h === "18" ? String(Math.floor(Math.random() * 31)).padStart(2, "0") : t2h_m}`;

        // Стойности в нормата на съоръжението (вкл. зададена от потребителя)
        const t1 = sampleTempInNorm(unit.norm);
        const t2 = sampleTempInNorm(unit.norm);

        newRows[d] = {
          ...(newRows[d] || {}),
          t1h,
          t1,
          t2h,
          t2,
          action: "",
          result: "Норма",
          sign: "✓"
        };
      });

      return {
        ...prev,
        units: { ...prevUnits, [unit.name]: { type: unit.type, norm: unit.norm, rows: newRows } }
      };
    });
  };

  const days = Array.from({ length: daysInMonth(month) }, (_, i) => String(i + 1));

  return (
    <div className="space-y-3">
      {/* Избор на съоръжение */}
      <div className="flex flex-wrap gap-2">
        {units.map((u) => {
          const r = data.units?.[u.name]?.rows?.[selectedDay];
          const filledOnDay = canMark && r && ((r.t1 || "").trim() !== "" || (r.t2 || "").trim() !== "");
          return (
            <button
              key={u.name}
              onClick={() => setActiveUnit(u.name)}
              className={`px-3.5 py-2 rounded-xl text-[10px] font-black uppercase tracking-wide border transition-colors cursor-pointer flex items-center gap-1.5 ${
                u.name === unit.name
                  ? "bg-brand-green text-white border-brand-green"
                  : "bg-white text-brand-dark/60 border-brand-green/15 hover:border-brand-gold"
              }`}
            >
              {u.type === "freezer" ? <Snowflake className="h-3 w-3" /> : u.type === "blast" ? <BlastIcon className="h-3 w-3" /> : u.type === "storage" ? <StorageIcon className="h-3 w-3" /> : <Thermometer className="h-3 w-3" />}
              {u.name}
              {canMark && <span className={`w-1.5 h-1.5 rounded-full ${filledOnDay ? "bg-green-400" : "bg-red-400"}`} />}
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 bg-brand-light/40 border border-brand-green/10 rounded-xl px-4 py-2.5">
        <span className="text-[11px] font-bold text-brand-green">
          {unit.name} — норма: {unitNormLabel}
        </span>
        {!readOnly && (
          <div className="flex flex-wrap gap-2">
            {selIsToday && (
              <>
                <button
                  onClick={() => updateCell(selectedDay, "t1h", nowTime())}
                  className="text-[9px] font-black uppercase px-3 py-1.5 rounded-lg bg-white border border-brand-green/15 hover:border-brand-gold text-brand-dark/70 cursor-pointer flex items-center gap-1"
                  title="Записва текущия час в Измерване 1 за днес"
                >
                  <Clock className="h-3 w-3" /> Час сега — Измерване 1
                </button>
                <button
                  onClick={() => updateCell(selectedDay, "t2h", nowTime())}
                  className="text-[9px] font-black uppercase px-3 py-1.5 rounded-lg bg-white border border-brand-green/15 hover:border-brand-gold text-brand-dark/70 cursor-pointer flex items-center gap-1"
                >
                  <Clock className="h-3 w-3" /> Час сега — Измерване 2
                </button>
              </>
            )}
            <button
              onClick={autoFillMonth}
              className="text-[9px] font-black uppercase px-3 py-1.5 rounded-lg bg-brand-gold hover:bg-brand-gold-light text-brand-dark cursor-pointer flex items-center gap-1.5 border-0 shadow-sm transition-all hover:scale-[1.02]"
              title="Попълва автоматично целия месец с нормални градуси и часове"
            >
              <MonthFillIcon className="h-3.5 w-3.5 text-brand-green" /> Автоматично попълване за месеца
            </button>
            <label className="flex items-center gap-2 text-[10px] uppercase font-black text-brand-green/80 cursor-pointer select-none bg-brand-light/50 border border-brand-green/10 rounded-xl px-3 py-2 transition-all hover:bg-brand-light">
              <input
                type="checkbox"
                checked={autoFillActive}
                onChange={async (e) => {
                  const checked = e.target.checked;
                  onToggleAutoFill?.(checked);
                  if (checked) {
                    autoFillMonth();
                  }
                }}
                className="h-3.5 w-3.5 accent-brand-green rounded border-slate-300 cursor-pointer"
              />
              Автоматично попълване
            </label>
          </div>
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border border-brand-green/10 max-h-[520px] overflow-y-auto">
        <table className="w-full text-xs border-collapse bg-white">
          <thead className="sticky top-0 z-10 bg-white">
            <tr className="bg-brand-green/5 text-[9px] font-bold text-brand-green uppercase">
              <th className="p-2 border-b border-brand-green/10 w-10">Дата</th>
              <th className="p-2 border-b border-brand-green/10">Час 1</th>
              <th className="p-2 border-b border-brand-green/10">t°C 1</th>
              <th className="p-2 border-b border-brand-green/10">Час 2</th>
              <th className="p-2 border-b border-brand-green/10">t°C 2</th>
              <th className="p-2 border-b border-brand-green/10">Корективни мерки</th>
              <th className="p-2 border-b border-brand-green/10 w-24">Резултат</th>
              <th className="p-2 border-b border-brand-green/10 w-20">Подпис</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d) => {
              const row = rows[d] || {};
              const isSelected = d === selectedDay;
              const t1bad = tempOutOfNorm(row.t1 || "", unit.norm);
              const t2bad = tempOutOfNorm(row.t2 || "", unit.norm);
              return (
                <tr key={d} className={`border-b border-brand-green/5 ${isSelected ? "bg-brand-gold/10" : "hover:bg-brand-light/20"}`}>
                  <td className="p-1.5 text-center font-bold text-brand-dark/60">
                    {d}
                    {isSelected && <span className="block text-[8px] text-brand-gold font-black">{dayLbl}</span>}
                  </td>
                  <td className="p-1">
                    <input type="time" className={`${inputCls} min-w-[80px]`} value={row.t1h || ""} disabled={readOnly} onChange={(e) => updateCell(d, "t1h", e.target.value)} />
                  </td>
                  <td className="p-1">
                    <input
                      type="text"
                      className={`${inputCls} min-w-[58px] text-center ${t1bad ? "!border-red-400 !bg-red-50 text-red-700 font-bold" : ""}`}
                      value={row.t1 || ""}
                      placeholder="°C"
                      disabled={readOnly}
                      onChange={(e) => updateCell(d, "t1", e.target.value)}
                    />
                  </td>
                  <td className="p-1">
                    <input type="time" className={`${inputCls} min-w-[80px]`} value={row.t2h || ""} disabled={readOnly} onChange={(e) => updateCell(d, "t2h", e.target.value)} />
                  </td>
                  <td className="p-1">
                    <input
                      type="text"
                      className={`${inputCls} min-w-[58px] text-center ${t2bad ? "!border-red-400 !bg-red-50 text-red-700 font-bold" : ""}`}
                      value={row.t2 || ""}
                      placeholder="°C"
                      disabled={readOnly}
                      onChange={(e) => updateCell(d, "t2", e.target.value)}
                    />
                  </td>
                  <td className="p-1">
                    <input
                      type="text"
                      className={`${inputCls} min-w-[130px]`}
                      value={row.action || ""}
                      placeholder={t1bad || t2bad ? "Опишете предприетите мерки!" : ""}
                      disabled={readOnly}
                      onChange={(e) => updateCell(d, "action", e.target.value)}
                    />
                  </td>
                  <td className="p-1 text-center">
                    {row.result ? (
                      <span
                        className={`inline-block px-2 py-1 rounded-lg text-[9px] font-black uppercase ${
                          row.result === "Норма" ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"
                        }`}
                      >
                        {row.result}
                      </span>
                    ) : (
                      <span className="text-brand-dark/25">—</span>
                    )}
                  </td>
                  <td className="p-1">
                    <SignatureCell
                      value={row.sign || ""}
                      readOnly={readOnly}
                      filled={!!(row.t1 || row.t2 || row.t1h || row.t2h)}
                      className="min-w-[64px]"
                      onChange={(v) => updateCell(d, "sign", v)}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Редактор: обучения                                                  */
/* ------------------------------------------------------------------ */

function TrainingEditor({
  data,
  month,
  onUpdate,
  readOnly,
  employees,
  firm,
  topics = TRAINING_TOPICS,
}: {
  data: RegisterDocData;
  month: string;
  onUpdate: Updater;
  readOnly: boolean;
  employees: Employee[];
  firm: PrintFirmInfo;
  topics?: string[];
}) {
  const entries = data.entries || [];
  const [draft, setDraft] = useState<any>(null);

  const startDraft = () =>
    setDraft({
      number: String(entries.length + 1),
      date: todayISO(),
      place: firm.address || "",
      topic: topics[0],
      lecturer: firm.manager || "",
      attendees: employees.map((e) => e.name),
      result: "Много добро",
      notes: "",
    });

  const saveDraft = () => {
    if (!draft.topic || !draft.date) {
      alert("Моля, попълнете дата и тема на обучението.");
      return;
    }
    onUpdate((prev) => ({ ...prev, entries: [...(prev.entries || []), draft] }));
    setDraft(null);
  };

  const removeEntry = (idx: number) => {
    if (!confirm("Изтриване на този протокол за обучение?")) return;
    onUpdate((prev) => {
      const list = [...(prev.entries || [])];
      list.splice(idx, 1);
      return { ...prev, entries: list };
    });
  };

  return (
    <div className="space-y-4">
      <details className="bg-brand-light/40 border border-brand-green/10 rounded-xl px-4 py-3">
        <summary className="text-[11px] font-black uppercase text-brand-green cursor-pointer">
          План за обучение — {topics.length} теми (кликнете за преглед)
        </summary>
        <ul className="mt-2 space-y-1 text-[11px] text-brand-dark/70 list-disc pl-5">
          {topics.map((t) => {
            const done = entries.some((e) => e.topic === t);
            return (
              <li key={t} className={done ? "text-green-700" : ""}>
                {t} {done && <span className="font-bold">✓ проведено</span>}
              </li>
            );
          })}
        </ul>
      </details>

      {!readOnly && !draft && (
        <button
          onClick={startDraft}
          className="bg-brand-green hover:bg-brand-green/90 text-white text-[10px] uppercase font-black px-4 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer border-0 shadow-md shadow-brand-green/15"
        >
          <Plus className="h-3.5 w-3.5" /> Нов протокол за обучение
        </button>
      )}

      {draft && (
        <div className="border border-brand-gold/30 bg-brand-gold/5 rounded-2xl p-4 space-y-3">
          <h4 className="text-xs font-black uppercase text-brand-green">Нов протокол за проведено обучение</h4>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="text-[9px] font-black uppercase text-brand-dark/50 block mb-1">Протокол №</label>
              <input className={inputCls} value={draft.number} onChange={(e) => setDraft({ ...draft, number: e.target.value })} />
            </div>
            <div>
              <label className="text-[9px] font-black uppercase text-brand-dark/50 block mb-1">Дата</label>
              <input type="date" className={inputCls} value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} />
            </div>
            <div>
              <label className="text-[9px] font-black uppercase text-brand-dark/50 block mb-1">Място на провеждане</label>
              <input className={inputCls} value={draft.place} onChange={(e) => setDraft({ ...draft, place: e.target.value })} />
            </div>
          </div>
          <div>
            <label className="text-[9px] font-black uppercase text-brand-dark/50 block mb-1">Тема на обучението</label>
            <select className={inputCls} value={draft.topic} onChange={(e) => setDraft({ ...draft, topic: e.target.value })}>
              {topics.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[9px] font-black uppercase text-brand-dark/50 block mb-1">Лектор</label>
            <input className={inputCls} value={draft.lecturer} onChange={(e) => setDraft({ ...draft, lecturer: e.target.value })} />
          </div>
          <div>
            <label className="text-[9px] font-black uppercase text-brand-dark/50 block mb-1">Присъствали служители</label>
            {employees.length === 0 ? (
              <p className="text-[10px] text-brand-dark/40 italic">
                Добавете служители от „Оборудване и персонал“, за да ги отбележите тук.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {employees.map((e) => {
                  const on = draft.attendees.includes(e.name);
                  return (
                    <button
                      key={e.name}
                      onClick={() =>
                        setDraft({
                          ...draft,
                          attendees: on
                            ? draft.attendees.filter((a: string) => a !== e.name)
                            : [...draft.attendees, e.name],
                        })
                      }
                      className={`px-3 py-1.5 rounded-lg text-[10px] font-bold border cursor-pointer transition-colors ${
                        on ? "bg-brand-green text-white border-brand-green" : "bg-white text-brand-dark/50 border-brand-green/15"
                      }`}
                    >
                      {on ? "✓ " : ""}
                      {e.name}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[9px] font-black uppercase text-brand-dark/50 block mb-1">Резултат от оценката</label>
              <select className={inputCls} value={draft.result} onChange={(e) => setDraft({ ...draft, result: e.target.value })}>
                {TRAINING_RESULTS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[9px] font-black uppercase text-brand-dark/50 block mb-1">Бележки</label>
              <input className={inputCls} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
            </div>
          </div>
          <div className="flex gap-2 justify-end">
            <button
              onClick={() => setDraft(null)}
              className="text-[10px] font-black uppercase px-4 py-2 rounded-xl border border-brand-green/15 text-brand-dark/50 cursor-pointer hover:bg-brand-light"
            >
              Отказ
            </button>
            <button
              onClick={saveDraft}
              className="text-[10px] font-black uppercase px-5 py-2 rounded-xl bg-brand-green text-white cursor-pointer border-0 shadow-md"
            >
              Запази протокола
            </button>
          </div>
        </div>
      )}

      <div className="space-y-2">
        {entries.length === 0 ? (
          <p className="text-xs text-brand-dark/40 italic text-center py-6 border border-dashed border-brand-green/15 rounded-xl">
            Няма записани обучения за {month.slice(0, 4)} г.
          </p>
        ) : (
          entries.map((e, idx) => (
            <div key={idx} className="flex flex-wrap items-center gap-3 bg-white border border-brand-green/10 rounded-xl px-4 py-3">
              <GraduationCap className="h-4 w-4 text-brand-gold shrink-0" />
              <div className="flex-1 min-w-[200px]">
                <p className="text-xs font-bold text-brand-green">
                  Протокол №{e.number || idx + 1} — {e.date}
                </p>
                <p className="text-[10px] text-brand-dark/60">{e.topic}</p>
                <p className="text-[9px] text-brand-dark/40">
                  Лектор: {e.lecturer || "—"} · Присъствали: {(e.attendees || []).length} · Резултат: {e.result || "—"}
                </p>
              </div>
              {!readOnly && (
                <button onClick={() => removeEntry(idx)} className="text-red-300 hover:text-red-500 cursor-pointer p-1" title="Изтрий">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Редактор: въпросник / чек-лист (скали)                              */
/* ------------------------------------------------------------------ */

function SurveyEditor({
  data,
  month,
  onUpdate,
  readOnly,
  employees,
  groups,
  scaleMax,
  perEmployee,
}: {
  data: RegisterDocData;
  month: string;
  onUpdate: Updater;
  readOnly: boolean;
  employees: Employee[];
  groups: SurveyGroup[];
  scaleMax: number;
  perEmployee: boolean;
}) {
  const entries = data.entries || [];
  const [draft, setDraft] = useState<any>(null);
  const flatCount = groups.reduce((a, g) => a + g.questions.length, 0);

  const startDraft = () => setDraft({ date: todayISO(), name: "", employee: "", answers: {} });

  const saveDraft = () => {
    const answered = Object.keys(draft.answers).length;
    if (answered < flatCount) {
      if (!confirm(`Отговорени са ${answered} от ${flatCount} въпроса. Запазване въпреки това?`)) return;
    }
    if (perEmployee && !draft.employee) {
      alert("Изберете служител, за когото се попълва чек-листът.");
      return;
    }
    onUpdate((prev) => ({ ...prev, entries: [...(prev.entries || []), draft] }));
    setDraft(null);
  };

  const removeEntry = (idx: number) => {
    if (!confirm("Изтриване на този запис?")) return;
    onUpdate((prev) => {
      const list = [...(prev.entries || [])];
      list.splice(idx, 1);
      return { ...prev, entries: list };
    });
  };

  const entryScore = (e: any) => {
    const vals = Object.values(e.answers || {}) as number[];
    if (vals.length === 0) return null;
    return (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2);
  };

  return (
    <div className="space-y-4">
      {!readOnly && !draft && (
        <button
          onClick={startDraft}
          className="bg-brand-green hover:bg-brand-green/90 text-white text-[10px] uppercase font-black px-4 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer border-0 shadow-md shadow-brand-green/15"
        >
          <Plus className="h-3.5 w-3.5" /> {perEmployee ? "Нов чек-лист за служител" : "Попълни нов въпросник"}
        </button>
      )}

      {draft && (
        <div className="border border-brand-gold/30 bg-brand-gold/5 rounded-2xl p-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[9px] font-black uppercase text-brand-dark/50 block mb-1">Дата</label>
              <input type="date" className={inputCls} value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} />
            </div>
            <div>
              <label className="text-[9px] font-black uppercase text-brand-dark/50 block mb-1">
                {perEmployee ? "Служител" : "Име и длъжност (може анонимно)"}
              </label>
              {perEmployee ? (
                <select className={inputCls} value={draft.employee} onChange={(e) => setDraft({ ...draft, employee: e.target.value })}>
                  <option value="">— изберете —</option>
                  {employees.map((e) => (
                    <option key={e.name} value={e.name}>
                      {e.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  className={inputCls}
                  placeholder="оставете празно за анонимно"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              )}
            </div>
          </div>

          {(() => {
            let counter = -1;
            return groups.map((g) => (
              <div key={g.code} className="space-y-1.5">
                <h5 className="text-[10px] font-black uppercase text-brand-green bg-brand-green/5 rounded-lg px-3 py-1.5">{g.title}</h5>
                {g.questions.map((q) => {
                  counter++;
                  const qi = counter;
                  return (
                    <div key={qi} className="flex flex-col sm:flex-row sm:items-center gap-1.5 border-b border-brand-green/5 pb-1.5">
                      <span className="flex-1 text-[11px] text-brand-dark/75 leading-snug">{q}</span>
                      <div className="flex gap-1 shrink-0">
                        {Array.from({ length: scaleMax }, (_, i) => i + 1).map((n) => (
                          <button
                            key={n}
                            onClick={() => setDraft({ ...draft, answers: { ...draft.answers, [qi]: n } })}
                            title={scaleMax === 5 ? SURVEY_SCALE_LABELS[n - 1] : `Оценка ${n}`}
                            className={`w-7 h-7 rounded-lg text-[10px] font-black border cursor-pointer transition-colors ${
                              draft.answers[qi] === n
                                ? n >= (scaleMax === 5 ? 4 : 3)
                                  ? "bg-green-500 text-white border-green-500"
                                  : n <= (scaleMax === 5 ? 2 : 1)
                                    ? "bg-red-500 text-white border-red-500"
                                    : "bg-brand-gold text-brand-dark border-brand-gold"
                                : "bg-white text-brand-dark/40 border-brand-green/15 hover:border-brand-gold"
                            }`}
                          >
                            {n}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            ));
          })()}

          <div className="flex gap-2 justify-end">
            <button
              onClick={() => setDraft(null)}
              className="text-[10px] font-black uppercase px-4 py-2 rounded-xl border border-brand-green/15 text-brand-dark/50 cursor-pointer hover:bg-brand-light"
            >
              Отказ
            </button>
            <button
              onClick={saveDraft}
              className="text-[10px] font-black uppercase px-5 py-2 rounded-xl bg-brand-green text-white cursor-pointer border-0 shadow-md"
            >
              Запази
            </button>
          </div>
        </div>
      )}

      <div className="space-y-2">
        {entries.length === 0 ? (
          <p className="text-xs text-brand-dark/40 italic text-center py-6 border border-dashed border-brand-green/15 rounded-xl">
            Няма попълнени {perEmployee ? "чек-листове" : "въпросници"} за {month.slice(0, 4)} г.
          </p>
        ) : (
          entries.map((e, idx) => {
            const score = entryScore(e);
            const low = score !== null && parseFloat(score) < (scaleMax === 5 ? 4 : 2.5);
            return (
              <div key={idx} className="flex flex-wrap items-center gap-3 bg-white border border-brand-green/10 rounded-xl px-4 py-3">
                <FileText className="h-4 w-4 text-brand-gold shrink-0" />
                <div className="flex-1 min-w-[180px]">
                  <p className="text-xs font-bold text-brand-green">
                    {perEmployee ? e.employee : e.name || "Анонимен"} — {e.date}
                  </p>
                  <p className="text-[10px] text-brand-dark/50">
                    Средна оценка:{" "}
                    <span className={`font-black ${low ? "text-red-600" : "text-green-700"}`}>
                      {score ?? "—"} / {scaleMax}
                    </span>
                    {low && " — необходими са корективни мерки и допълнително обучение"}
                  </p>
                </div>
                {!readOnly && (
                  <button onClick={() => removeEntry(idx)} className="text-red-300 hover:text-red-500 cursor-pointer p-1" title="Изтрий">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Модал: оборудване и персонал                                        */
/* ------------------------------------------------------------------ */

type NormText = { min: string; max: string };

const normToText = (n: TempNorm): NormText => ({
  min: n.min === undefined ? "" : String(n.min).replace(".", ","),
  max: n.max === undefined ? "" : String(n.max).replace(".", ","),
});

/** "" → undefined; невалидно число → NaN (за валидация при запис). */
const textToNum = (t: string): number | undefined => {
  const v = t.trim().replace(",", ".").replace("−", "-");
  return v === "" ? undefined : Number(v);
};

/** Ред „съоръжение + собствена мин./макс. температура" в модала за оборудване. */
function UnitNormRow({
  name,
  type,
  value,
  onChange,
  onRemove,
}: {
  name: string;
  type: TempUnitType;
  value: NormText;
  onChange: (v: NormText) => void;
  onRemove: () => void;
}) {
  const def = DEFAULT_TEMP_NORMS[type];
  const custom = JSON.stringify(value) !== JSON.stringify(normToText(def));
  const field = "w-16 rounded-lg border border-white/10 bg-white/5 px-2 py-1.5 text-xs text-white text-center placeholder:text-white/25 focus:outline-none focus:border-brand-gold/50";
  return (
    <div className="bg-white/5 hover:bg-white/10 rounded-xl px-3 py-2.5 transition-colors space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm text-white/85 truncate">{name}</span>
        <button onClick={onRemove} className="text-red-400/60 hover:text-red-400 cursor-pointer p-1 shrink-0" aria-label={`Премахни ${name}`}>
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-[11px] text-white/50">
        <span>Норма °C:</span>
        <label className="flex items-center gap-1" title="Най-ниската допустима температура">най-студено
          <input className={field} inputMode="decimal" value={value.min} placeholder="—" onChange={(e) => onChange({ ...value, min: e.target.value })} aria-label={`Минимална температура за ${name}`} />
        </label>
        <label className="flex items-center gap-1" title="Най-високата допустима температура">най-топло
          <input className={field} inputMode="decimal" value={value.max} placeholder="—" onChange={(e) => onChange({ ...value, max: e.target.value })} aria-label={`Максимална температура за ${name}`} />
        </label>
        {custom && (
          <button type="button" onClick={() => onChange(normToText(def))} className="text-brand-gold/80 hover:text-brand-gold underline cursor-pointer">
            по подразбиране ({normLabel(def)})
          </button>
        )}
      </div>
    </div>
  );
}

function EquipmentModal({
  storages,
  unitNorms,
  fridges,
  freezers,
  blastFreezers,
  employees,
  hotPoint,
  hotAppliances,
  signature,
  signatureMode,
  onSave,
  onClose,
}: {
  storages: string[];
  unitNorms?: TempNormEntry[];
  fridges: string[];
  freezers: string[];
  blastFreezers: string[];
  employees: Employee[];
  hotPoint: boolean;
  hotAppliances: string[];
  signature?: string;
  signatureMode: "draw" | "manual";
  onSave: (patch: {
    customFridges: string[];
    customFreezers: string[];
    customBlastFreezers: string[];
    customStorages: string[];
    unitNorms: TempNormEntry[];
    customEmployees: Employee[];
    hasHotPoint: boolean;
    hotAppliances: string[];
    signature?: string;
    signatureMode?: "draw" | "manual";
  }) => void | Promise<void>;
  onClose: () => void;
}) {
  const [localFridges, setLocalFridges] = useState<string[]>(fridges);
  const [localFreezers, setLocalFreezers] = useState<string[]>(freezers);
  const [localBlasts, setLocalBlasts] = useState<string[]>(blastFreezers);
  const [newBlast, setNewBlast] = useState("");
  const [localStorages, setLocalStorages] = useState<string[]>(storages);
  const [newStorage, setNewStorage] = useState("");
  // Нормите като текст (за да може да се пише „-", „2,5"…), по име на съоръжение.
  const initialNorms = useMemo(() => {
    const out: Record<string, NormText> = {};
    const byName = normsByName(unitNorms);
    const add = (n: string, t: TempUnitType) => {
      const c = byName[n];
      out[n] = normToText(c && isValidNorm(c) ? c : DEFAULT_TEMP_NORMS[t]);
    };
    fridges.forEach((n) => add(n, "fridge"));
    freezers.forEach((n) => add(n, "freezer"));
    blastFreezers.forEach((n) => add(n, "blast"));
    storages.forEach((n) => add(n, "storage"));
    return out;
  }, [fridges, freezers, blastFreezers, storages, unitNorms]);
  const [localNorms, setLocalNorms] = useState<Record<string, NormText>>(initialNorms);
  const [localEmployees, setLocalEmployees] = useState<Employee[]>(employees);
  const [localHotPoint, setLocalHotPoint] = useState<boolean>(hotPoint);
  const [localAppliances, setLocalAppliances] = useState<string[]>(hotAppliances);
  const [localSignature, setLocalSignature] = useState<string | undefined>(signature);
  const [localSigMode, setLocalSigMode] = useState<"draw" | "manual">(signatureMode);
  const [newFridge, setNewFridge] = useState("");
  const [newFreezer, setNewFreezer] = useState("");
  const [newEmpName, setNewEmpName] = useState("");
  const [newEmpRole, setNewEmpRole] = useState("");
  const [saving, setSaving] = useState(false);
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const signaturePadRef = useRef<SignaturePadHandle>(null);

  // Detect unsaved changes
  const hasChanges =
    JSON.stringify(localFridges) !== JSON.stringify(fridges) ||
    JSON.stringify(localFreezers) !== JSON.stringify(freezers) ||
    JSON.stringify(localBlasts) !== JSON.stringify(blastFreezers) ||
    JSON.stringify(localStorages) !== JSON.stringify(storages) ||
    JSON.stringify(localNorms) !== JSON.stringify(initialNorms) ||
    newBlast.trim() !== "" ||
    newStorage.trim() !== "" ||
    JSON.stringify(localEmployees) !== JSON.stringify(employees) ||
    localHotPoint !== hotPoint ||
    JSON.stringify(localAppliances) !== JSON.stringify(hotAppliances) ||
    localSignature !== signature ||
    localSigMode !== signatureMode ||
    newFridge.trim() !== "" ||
    newFreezer.trim() !== "" ||
    newEmpName.trim() !== "";

  const handleClose = () => {
    if (hasChanges) {
      setShowExitConfirm(true);
    } else {
      onClose();
    }
  };

  const save = async () => {
    const fridgesToSave = newFridge.trim() ? [...localFridges, newFridge.trim()] : localFridges;
    const freezersToSave = newFreezer.trim() ? [...localFreezers, newFreezer.trim()] : localFreezers;
    const blastsToSave = newBlast.trim() ? [...localBlasts, newBlast.trim()] : localBlasts;
    const storagesToSave = newStorage.trim() ? [...localStorages, newStorage.trim()] : localStorages;

    const allNames = [...fridgesToSave, ...freezersToSave, ...blastsToSave, ...storagesToSave];
    const dup = allNames.find((n, i) => allNames.indexOf(n) !== i);
    if (dup) {
      alert(`Името „${dup}“ се среща повече от веднъж. Всяко съоръжение трябва да има уникално име.`);
      return;
    }

    // Пазим само нормите, различни от тези по подразбиране.
    const normsToSave: TempNormEntry[] = [];
    const typed: [string, TempUnitType][] = [
      ...fridgesToSave.map((n) => [n, "fridge"] as [string, TempUnitType]),
      ...freezersToSave.map((n) => [n, "freezer"] as [string, TempUnitType]),
      ...blastsToSave.map((n) => [n, "blast"] as [string, TempUnitType]),
      ...storagesToSave.map((n) => [n, "storage"] as [string, TempUnitType]),
    ];
    for (const [name, type] of typed) {
      const t = localNorms[name];
      if (!t) continue;
      const min = textToNum(t.min);
      const max = textToNum(t.max);
      const typedNorm: TempNorm = {};
      if (min !== undefined) typedNorm.min = min;
      if (max !== undefined) typedNorm.max = max;
      // „от −20 до −40" и „от −40 до −20" са едно и също — подреждаме границите.
      const norm = orderedNorm(typedNorm);
      if (Number.isNaN(min) || Number.isNaN(max) || !isValidNorm(norm)) {
        alert(`Невалидна норма за „${name}“. Въведете поне една граница, като двете не съвпадат (напр. най-студено 2, най-топло 6).`);
        return;
      }
      if (JSON.stringify(norm) !== JSON.stringify(DEFAULT_TEMP_NORMS[type])) normsToSave.push({ name, ...norm });
    }

    setSaving(true);
    try {
      const employeesToSave = newEmpName.trim()
        ? [...localEmployees, { name: newEmpName.trim(), role: newEmpRole.trim() }]
        : localEmployees;
      const signatureToSave =
        localSigMode === "draw" && signaturePadRef.current
          ? signaturePadRef.current.getDataUrl() ?? (localSignature ?? "")
          : (localSignature ?? "");

      await onSave({
        customFridges: fridgesToSave,
        customFreezers: freezersToSave,
        customBlastFreezers: blastsToSave,
        customStorages: storagesToSave,
        unitNorms: normsToSave,
        customEmployees: employeesToSave,
        hasHotPoint: localHotPoint,
        hotAppliances: localHotPoint ? localAppliances : [],
        signature: signatureToSave,
        signatureMode: localSigMode,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const listRow = (label: string, onRemove: () => void) => (
    <div className="flex items-center justify-between bg-white/5 hover:bg-white/10 rounded-xl px-4 py-2.5 transition-colors group">
      <span className="text-sm text-white/80">{label}</span>
      <button
        onClick={onRemove}
        className="text-red-400/60 hover:text-red-400 cursor-pointer p-1 opacity-0 group-hover:opacity-100 transition-opacity"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );

  const sectionTitle = (icon: React.ReactNode, title: string) => (
    <div className="flex items-center gap-2 mb-3">
      <div className="p-1.5 rounded-lg bg-brand-gold/10 border border-brand-gold/20 text-brand-gold">
        {icon}
      </div>
      <h4 className="text-xs font-black uppercase tracking-widest text-brand-gold/90">{title}</h4>
    </div>
  );

  const inputStyle = "w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white placeholder:text-white/30 focus:outline-none focus:border-brand-gold/50 focus:bg-white/10 transition-all";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6"
      style={{ background: "rgba(4, 14, 10, 0.75)", backdropFilter: "blur(8px)" }}
      onClick={handleClose}
    >
      {/* Exit confirmation overlay */}
      {showExitConfirm && (
        <div
          className="absolute inset-0 z-10 flex items-center justify-center"
          style={{ background: "rgba(4, 14, 10, 0.6)", backdropFilter: "blur(4px)" }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="bg-[#0d2018] border border-brand-gold/30 rounded-2xl shadow-2xl p-6 max-w-sm w-full mx-4 text-center space-y-4">
            <div className="w-12 h-12 rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center mx-auto">
              <AlertTriangle className="h-6 w-6 text-amber-400" />
            </div>
            <div>
              <h3 className="font-bold text-white text-base">Незапазени промени</h3>
              <p className="text-sm text-white/50 mt-1 leading-relaxed">
                Направили сте промени, които не са запазени. Сигурни ли сте, че искате да излезете?
              </p>
            </div>
            <div className="flex gap-3">
              <button
                onClick={() => setShowExitConfirm(false)}
                className="flex-1 px-4 py-2.5 rounded-xl border border-white/10 text-white/70 text-sm font-bold cursor-pointer hover:bg-white/5 transition-colors"
              >
                Остани
              </button>
              <button
                onClick={onClose}
                className="flex-1 px-4 py-2.5 rounded-xl bg-red-500/20 border border-red-400/30 text-red-300 text-sm font-bold cursor-pointer hover:bg-red-500/30 transition-colors"
              >
                Излез без запазване
              </button>
            </div>
          </div>
        </div>
      )}

      <div
        className="relative w-full max-w-5xl max-h-[94vh] flex flex-col rounded-3xl shadow-2xl overflow-hidden"
        style={{
          background: "linear-gradient(135deg, #0a1f14 0%, #081a10 50%, #061410 100%)",
          border: "1px solid rgba(212,175,55,0.15)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/8 shrink-0"
          style={{ background: "rgba(255,255,255,0.02)" }}>
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-brand-gold/10 border border-brand-gold/20">
              <Settings className="h-5 w-5 text-brand-gold" />
            </div>
            <div>
              <h3 className="font-serif text-lg font-bold text-white">Оборудване и персонал</h3>
              <p className="text-[11px] text-white/40 mt-0.5">
                Списъците се използват автоматично във всички дневници
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {hasChanges && (
              <span className="text-[10px] font-bold text-amber-400 bg-amber-400/10 border border-amber-400/20 px-3 py-1.5 rounded-full flex items-center gap-1.5">
                <div className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                Незапазени промени
              </span>
            )}
            <button
              onClick={handleClose}
              className="p-2 rounded-xl text-white/30 hover:text-white hover:bg-white/8 cursor-pointer transition-all"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">

          {/* Топла точка */}
          <button
            type="button"
            onClick={() => setLocalHotPoint(!localHotPoint)}
            className={`w-full flex items-start gap-4 rounded-2xl border px-5 py-4 text-left transition-all cursor-pointer ${
              localHotPoint
                ? "bg-brand-gold/8 border-brand-gold/35 shadow-[0_0_20px_rgba(212,175,55,0.08)]"
                : "bg-white/3 border-white/8 hover:border-brand-gold/25 hover:bg-white/5"
            }`}
          >
            <div className={`w-6 h-6 rounded-lg border-2 flex items-center justify-center shrink-0 mt-0.5 font-black text-sm transition-all ${
              localHotPoint ? "bg-brand-gold border-brand-gold text-brand-dark" : "border-white/20 text-transparent"
            }`}>✓</div>
            <Flame className={`h-5 w-5 shrink-0 mt-0.5 transition-colors ${localHotPoint ? "text-brand-gold" : "text-white/20"}`} />
            <div>
              <span className="block text-sm font-black uppercase tracking-wide text-white">Обектът има топла точка</span>
              <span className="block text-xs text-white/45 leading-relaxed mt-1">
                Скара, фритюрник, дюнер, печене, готвене, топла витрина… Включва допълнителните контролни и партидни карти (термична обработка, мазнина, супи, алергени и др.)
              </span>
            </div>
          </button>

          {/* Уреди на топлата точка */}
          {localHotPoint && (
            <div className="rounded-2xl border border-brand-gold/20 bg-brand-gold/4 p-5 space-y-3">
              {sectionTitle(<Flame className="h-4 w-4" />, "Кои уреди има в обекта?")}
              <p className="text-xs text-white/40 leading-relaxed -mt-1">
                Системата ще показва само картите за избраните уреди и всеки ден ще пита кои са използвани.
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                {HOT_APPLIANCES.map((a) => {
                  const on = localAppliances.includes(a.id);
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() =>
                        setLocalAppliances(on ? localAppliances.filter((x) => x !== a.id) : [...localAppliances, a.id])
                      }
                      className={`px-3.5 py-2 rounded-xl text-xs font-bold border cursor-pointer transition-all flex items-center gap-1.5 ${
                        on
                          ? "bg-brand-gold text-brand-dark border-brand-gold shadow-md"
                          : "bg-white/4 text-white/55 border-white/10 hover:border-brand-gold/40 hover:text-white"
                      }`}
                    >
                      <span className="text-base leading-none">{a.emoji}</span>
                      {a.label}
                      {on && <Check className="h-3 w-3" />}
                    </button>
                  );
                })}
              </div>
              {localAppliances.length === 0 && (
                <p className="text-xs text-amber-400/80 font-bold">
                  Няма избрани уреди — ще се показват всички карти от топлата точка.
                </p>
              )}
            </div>
          )}

          {/* Температурни съоръжения: хладилни, фризери, шокови камери, складови помещения */}
          <div className="space-y-2">
            <p className="text-xs text-white/45 leading-relaxed">
              Всяко съоръжение получава свой температурен чек-лист. Нормата е по подразбиране според вида, но можете да
              зададете собствени граници — най-студената и най-топлата допустима температура. Стойностите извън тях се
              маркират в червено. При фризерите −18°C е най-топлото допустимо (по-студено е в норма), а шоковите камери
              за бързо замразяване работят между −40 и −20°C.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {([
                { type: "fridge" as const, list: localFridges, setList: setLocalFridges, draft: newFridge, setDraft: setNewFridge, icon: <Thermometer className="h-4 w-4" />, placeholder: "напр. Хладилник №1, Хладилна камера" },
                { type: "freezer" as const, list: localFreezers, setList: setLocalFreezers, draft: newFreezer, setDraft: setNewFreezer, icon: <Snowflake className="h-4 w-4" />, placeholder: "напр. Фризер №1" },
                { type: "blast" as const, list: localBlasts, setList: setLocalBlasts, draft: newBlast, setDraft: setNewBlast, icon: <BlastIcon className="h-4 w-4" />, placeholder: "напр. Шокова камера №1" },
                { type: "storage" as const, list: localStorages, setList: setLocalStorages, draft: newStorage, setDraft: setNewStorage, icon: <StorageIcon className="h-4 w-4" />, placeholder: "напр. Склад за сухи храни" },
              ]).map((sec) => {
                const addItem = () => {
                  const v = sec.draft.trim();
                  if (!v) return;
                  sec.setList([...sec.list, v]);
                  setLocalNorms((prev) => ({ ...prev, [v]: prev[v] ?? normToText(DEFAULT_TEMP_NORMS[sec.type]) }));
                  sec.setDraft("");
                };
                return (
                  <div key={sec.type} className="rounded-2xl border border-white/8 bg-white/2 p-4 space-y-3">
                    {sectionTitle(sec.icon, `${TEMP_UNIT_LABELS[sec.type]} (${normLabel(DEFAULT_TEMP_NORMS[sec.type])})`)}
                    <div className="space-y-1.5 min-h-[40px]">
                      {sec.list.length === 0 && <p className="text-xs text-white/25 italic px-1">Няма добавени</p>}
                      {sec.list.map((name, i) => (
                        <UnitNormRow
                          key={`${name}-${i}`}
                          name={name}
                          type={sec.type}
                          value={localNorms[name] ?? normToText(DEFAULT_TEMP_NORMS[sec.type])}
                          onChange={(v) => setLocalNorms((prev) => ({ ...prev, [name]: v }))}
                          onRemove={() => sec.setList(sec.list.filter((_, j) => j !== i))}
                        />
                      ))}
                    </div>
                    <div className="flex gap-2 pt-1">
                      <input
                        className={inputStyle}
                        placeholder={sec.placeholder}
                        value={sec.draft}
                        onChange={(e) => sec.setDraft(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter") addItem(); }}
                      />
                      <button onClick={addItem} className="shrink-0 bg-brand-gold text-brand-dark rounded-xl px-3.5 cursor-pointer border-0 hover:bg-brand-gold-light transition-colors" aria-label="Добави">
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Служители */}
          <div className="rounded-2xl border border-white/8 bg-white/2 p-4 space-y-3">
            {sectionTitle(<Users className="h-4 w-4" />, "Служители")}
            <div className="space-y-1.5 min-h-[40px]">
              {localEmployees.length === 0 && (
                <p className="text-xs text-white/25 italic px-1">Няма добавени служители</p>
              )}
              {localEmployees.map((e, i) => (
                <div key={i}>
                  {listRow(
                    `${e.name}${e.role ? ` — ${e.role}` : ""}`,
                    () => setLocalEmployees(localEmployees.filter((_, j) => j !== i))
                  )}
                </div>
              ))}
            </div>
            <div className="flex flex-col sm:flex-row gap-2 pt-1">
              <input
                className={inputStyle}
                placeholder="Име и фамилия"
                value={newEmpName}
                onChange={(e) => setNewEmpName(e.target.value)}
              />
              <input
                className={inputStyle}
                placeholder="Длъжност (напр. продавач)"
                value={newEmpRole}
                onChange={(e) => setNewEmpRole(e.target.value)}
              />
              <button
                onClick={() => {
                  const v = newEmpName.trim();
                  if (!v) return;
                  setLocalEmployees([...localEmployees, { name: v, role: newEmpRole.trim() }]);
                  setNewEmpName("");
                  setNewEmpRole("");
                }}
                className="shrink-0 bg-brand-gold text-brand-dark rounded-xl px-4 py-2.5 cursor-pointer border-0 hover:bg-brand-gold-light transition-colors"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Електронен подпис */}
          <div className="rounded-2xl border border-white/8 bg-white/2 p-4 space-y-4">
            {sectionTitle(<PenLine className="h-4 w-4" />, "Електронен подпис")}
            <p className="text-xs text-white/40 leading-relaxed -mt-1">
              Нарисувайте подписа си веднъж и системата ще го поставя автоматично на местата за подпис при печат.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setLocalSigMode("draw")}
                className={`flex-1 min-w-[160px] text-left rounded-xl border px-4 py-3 cursor-pointer transition-all ${
                  localSigMode === "draw"
                    ? "bg-brand-gold/10 border-brand-gold/40"
                    : "bg-white/3 border-white/8 hover:border-brand-gold/25"
                }`}
              >
                <span className="block text-sm font-black text-white">✍️ Електронен подпис</span>
                <span className="block text-xs text-white/40 mt-0.5">Поставя се автоматично при печат</span>
              </button>
              <button
                type="button"
                onClick={() => setLocalSigMode("manual")}
                className={`flex-1 min-w-[160px] text-left rounded-xl border px-4 py-3 cursor-pointer transition-all ${
                  localSigMode === "manual"
                    ? "bg-brand-gold/10 border-brand-gold/40"
                    : "bg-white/3 border-white/8 hover:border-brand-gold/25"
                }`}
              >
                <span className="block text-sm font-black text-white">🖊️ Ръчен подпис</span>
                <span className="block text-xs text-white/40 mt-0.5">Оставя празна линия за подпис на ръка</span>
              </button>
            </div>
            {localSigMode === "draw" && (
              <SignaturePad
                ref={signaturePadRef}
                initial={localSignature}
                onSave={(url) => setLocalSignature(url || undefined)}
                onClear={() => setLocalSignature(undefined)}
              />
            )}
            {localSigMode === "draw" && localSignature && (
              <p className="text-xs text-green-400 font-bold flex items-center gap-1.5">
                <Check className="h-3.5 w-3.5" /> Подписът е готов — ще се използва при печат.
              </p>
            )}
          </div>
        </div>

        {/* Sticky footer */}
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-t border-white/8 shrink-0"
          style={{ background: "rgba(255,255,255,0.02)" }}>
          <p className="text-xs text-white/30 hidden sm:block">
            Промените важат за всички дневници
          </p>
          <div className="flex gap-3 ml-auto">
            <button
              onClick={handleClose}
              className="px-5 py-2.5 rounded-xl border border-white/10 text-white/60 text-sm font-bold cursor-pointer hover:bg-white/5 hover:text-white transition-all"
            >
              Отказ
            </button>
            <button
              onClick={save}
              disabled={saving}
              className="px-7 py-2.5 rounded-xl bg-brand-gold text-brand-dark text-sm font-black uppercase tracking-wide cursor-pointer border-0 shadow-lg hover:bg-brand-gold-light transition-all flex items-center gap-2 disabled:opacity-60"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              Запази
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}


/* ------------------------------------------------------------------ */
/*  Основен компонент                                                   */
/* ------------------------------------------------------------------ */

interface RegistersTabProps {
  email: string;
  /** Складови помещения (норма по подразбиране 0…+25°C) */
  storages?: string[];
  /** Собствени температурни граници по съоръжение */
  unitNorms?: TempNormEntry[];
  /** Обектът на фирмата, чиито дневници се показват ("main" / липсва = основният). */
  siteId?: string;
  firm: PrintFirmInfo;
  fridges: string[];
  freezers: string[];
  /** Шокови камери за бързо замразяване (норма по подразбиране −40…−20°C) */
  blastFreezers?: string[];
  employees: Employee[];
  /** Обектът има топла точка (скара, фритюрник, дюнер, печене…) — добавя контролните карти за топла точка */
  hotPoint?: boolean;
  /** Уредите от топлата точка, налични в обекта (ids от HOT_APPLIANCES) */
  hotAppliances?: string[];
  /** Обектът е магазин/цех за месо — показва производствените/технологичните месни карти */
  meat?: boolean;
  /** Почивни дни от седмицата (0=нед…6=съб, JS Date.getDay()) — светят зелено в календара без да е нужно нищо да се попълва. */
  restDays?: number[];
  /** Електронен подпис (PNG data URL) и режим на подписване. */
  signature?: string;
  signatureMode?: "draw" | "manual";
  autoDuner?: boolean;
  autoPrework?: boolean;
  autoTemps?: boolean;
  autoStaffHygiene?: boolean;
  autoCleaning?: boolean;
  autoFryerOil?: boolean;
  autoBaking?: boolean;
  autoCookedMeals?: boolean;
  autoResidue?: boolean;
  autoHygieneWeekly?: boolean;
  autoHygieneMonthly?: boolean;
  /** Записва оборудване/персонал в профила на потребителя */
  onSaveEquipment?: (patch: {
    customFridges?: string[];
    customFreezers?: string[];
    customBlastFreezers?: string[];
    customStorages?: string[];
    unitNorms?: TempNormEntry[];
    customEmployees?: Employee[];
    hasHotPoint?: boolean;
    hotAppliances?: string[];
    restDays?: number[];
    signature?: string;
    signatureMode?: "draw" | "manual";
    autoDuner?: boolean;
    autoPrework?: boolean;
    autoTemps?: boolean;
    autoStaffHygiene?: boolean;
    autoCleaning?: boolean;
    autoFryerOil?: boolean;
    autoBaking?: boolean;
    autoCookedMeals?: boolean;
    autoResidue?: boolean;
    autoHygieneWeekly?: boolean;
    autoHygieneMonthly?: boolean;
    hygieneLayout?: HygieneRoom[];
    cleaningLayout?: HygieneRoom[];
    cleaningTemplate?: CleaningTemplate;
    autoCleaningChecklist?: boolean;
  }) => void | Promise<void>;
  /** Абонаментният план — ограничава кои дневници се виждат (по подразбиране VIP = всички приложими). */
  plan?: PlanId;
  /** Допълнителни записи, избрани ръчно от д-р Николова („Професионал"/VIP). undefined = всички приложими. */
  extraRegisters?: string[];
  /** Помещения и оборудване за чек-листа „Хигиена на обекта" (№34). Липсва → по подразбиране. */
  hygieneLayout?: HygieneRoom[];
  /** Помещения и обекти за чек-листа „Почистване, измиване и дезинфекция" (№48). */
  cleaningLayout?: HygieneRoom[];
  /** Образец (препарат/извършил/подпис по обект) за автоматичното попълване на №48. */
  cleaningTemplate?: CleaningTemplate;
  autoCleaningChecklist?: boolean;
  /** Режим само за преглед (админ одит) */
  readOnly?: boolean;
  /** Потребителят вече е виждал обиколката (пази се в профила) */
  tourSeen?: boolean;
  /** Извиква се, когато обиколката приключи/бъде пропусната — за траен запис */
  onTourDone?: () => void | Promise<void>;
  /** Вечерен имейл, ако нещо липсва за деня или наближава срок (по подразбиране включен). */
  emailReminders?: boolean;
  onToggleEmailReminders?: (on: boolean) => void | Promise<void>;
  /** „Оборудване и персонал" се отваря отвън (от картата на обекта). Без тях — бутон в заглавната лента. */
  equipmentOpen?: boolean;
  onEquipmentOpenChange?: (open: boolean) => void;
}

/** Псевдо-регистър за отбелязване кои уреди са използвани през деня. */


export default function RegistersTab({
  email,
  storages = [],
  unitNorms,
  siteId,
  firm,
  fridges,
  freezers,
  blastFreezers = [],
  employees,
  hotPoint = false,
  hotAppliances = [],
  meat = false,
  restDays = [],
  signature,
  signatureMode = "manual",
  autoDuner = false,
  autoPrework = false,
  autoTemps = false,
  autoStaffHygiene = false,
  autoCleaning = false,
  autoFryerOil = false,
  autoBaking = false,
  autoCookedMeals = false,
  autoResidue = false,
  autoHygieneWeekly = false,
  autoHygieneMonthly = false,
  onSaveEquipment,
  plan = "vip",
  extraRegisters,
  hygieneLayout,
  cleaningLayout,
  cleaningTemplate,
  autoCleaningChecklist = false,
  readOnly = false,
  tourSeen = false,
  onTourDone,
  emailReminders = true,
  onToggleEmailReminders,
  equipmentOpen,
  onEquipmentOpenChange,
}: RegistersTabProps) {
  const [month, setMonth] = useState(currentMonth());
  /** Избраният ден — календарът, напомнянията и бързите действия работят спрямо него. */
  const [refDate, setRefDate] = useState(todayISO());
  const [docs, setDocs] = useState<Record<string, RegisterDocData>>({});
  const [loading, setLoading] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<Record<string, "dirty" | "saving" | "saved">>({});
  const [localShowSettings, setLocalShowSettings] = useState(false);
  const showSettings = equipmentOpen ?? localShowSettings;
  const setShowSettings = (open: boolean) => (onEquipmentOpenChange ? onEquipmentOpenChange(open) : setLocalShowSettings(open));
  const [activeTempUnit, setActiveTempUnit] = useState<string>("");
  const [showTour, setShowTour] = useState(false);
  const [showRestMenu, setShowRestMenu] = useState(false);

  const autoFillSettings: Record<string, boolean> = {
    "temps": autoTemps,
    "prework-check": autoPrework,
    "duner": autoDuner,
    "staff-hygiene": autoStaffHygiene,
    "hygiene-daily": autoCleaning,
    "fryer-oil-destroy": autoFryerOil,
    "baking": autoBaking,
    "cooked-meals": autoCookedMeals,
    "disinfectant-residue": autoResidue,
    "hygiene-weekly": autoHygieneWeekly,
    "hygiene-monthly": autoHygieneMonthly,
    "cleaning-checklist": autoCleaningChecklist
  };

  const toggleAutoFillSetting = async (registerId: string, checked: boolean) => {
    const patchKeyMap: Record<string, string> = {
      "temps": "autoTemps",
      "prework-check": "autoPrework",
      "duner": "autoDuner",
      "staff-hygiene": "autoStaffHygiene",
      "hygiene-daily": "autoCleaning",
      "fryer-oil-destroy": "autoFryerOil",
      "baking": "autoBaking",
      "cooked-meals": "autoCookedMeals",
      "disinfectant-residue": "autoResidue",
      "hygiene-weekly": "autoHygieneWeekly",
      "hygiene-monthly": "autoHygieneMonthly",
      "cleaning-checklist": "autoCleaningChecklist"
    };
    const patchKey = patchKeyMap[registerId];
    if (patchKey) {
      await onSaveEquipment?.({ [patchKey]: checked });
    }
  };

  // Почивни дни от седмицата: обектът ги отбелязва веднъж и календарът след
  // това ги показва зелени за всеки месец, без да е нужно нищо да се попълва.
  const toggleRestDay = async (weekday: number) => {
    const next = restDays.includes(weekday)
      ? restDays.filter((d) => d !== weekday)
      : [...restDays, weekday];
    await onSaveEquipment?.({ restDays: next });
  };

  // Обиколка при първо влизане: пази се в профила + localStorage (за мигновена защита от повторно показване)
  const tourStorageKey = `danka_registers_tour_${email.toLowerCase()}`;
  /** Ключ на документ за регистър на текущия обект. */
  // Напомнянията от д-р Николова са общи за фирмата — не зависят от обекта.
  const siteKey = (registerId: string, period: string) =>
    registerDocKey(email, registerId, period, registerId === ADMIN_REMINDERS_ID ? undefined : siteId);
  useEffect(() => {
    if (loading || readOnly || tourSeen || !email) return;
    if (typeof window !== "undefined" && localStorage.getItem(tourStorageKey)) return;
    const t = setTimeout(() => setShowTour(true), 900);
    return () => clearTimeout(t);
  }, [loading, readOnly, tourSeen, email, tourStorageKey]);

  const finishTour = useCallback(() => {
    setShowTour(false);
    try {
      localStorage.setItem(tourStorageKey, "1");
    } catch {}
    onTourDone?.();
  }, [tourStorageKey, onTourDone]);

  const docsRef = useRef<Record<string, RegisterDocData>>({});
  docsRef.current = docs;
  const timersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const openedRef = useRef<HTMLDivElement>(null);

  // При отваряне на карта (вкл. чрез клик на напомняне) — скролираме до нея,
  // за да е видимо веднага, че се е отворила.
  useEffect(() => {
    if (!openId) return;
    const t = setTimeout(() => {
      openedRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 60);
    return () => clearTimeout(t);
  }, [openId]);

  // Ръчно избраните от д-р Николова записи се добавят дори ако не следват
  // от вида на обекта (напр. месна карта за заведение).
  const planFilter = useCallback(
    (defs: RegisterDef[]) => filterByPlan(defs, plan, extraRegisters),
    [plan, extraRegisters]
  );
  /** Всички регистри за зареждане на данни (пълният комплект при топла точка / месо). */
  const activeRegisters = useMemo(
    () => planFilter(meat ? registersForMeat(hotPoint) : registersFor(hotPoint)),
    [hotPoint, meat, planFilter]
  );
  /** Id-тата на регистрите, включени в плана (за филтриране на напомняния и тригери). */
  const allowedIds = useMemo(() => new Set(activeRegisters.map((d) => d.id)), [activeRegisters]);
  /** Видимите карти — филтрирани по притежаваните уреди и по плана. */
  const visibleRegisters = useMemo(
    () => planFilter(meat ? registersForMeat(hotPoint) : visibleRegistersFor(hotPoint, hotAppliances)),
    [hotPoint, hotAppliances, meat, planFilter]
  );

  /** Групиране на картите за списъка: базови + (месо) + (топла точка). */
  const cardGroups = useMemo(() => {
    const meatIdSet = new Set<string>([
      ...MEAT_REGISTERS.map((r) => r.id),
      ...MEAT_SHARED_HOT_IDS,
    ]);
    const groups: { title: string; defs: RegisterDef[] }[] = [
      { title: "Основни дневници по самоконтрол", defs: visibleRegisters.filter((d) => CORE_REGISTER_IDS.has(d.id)) },
    ];
    if (meat) {
      groups.push({
        title: "Магазин за месо — производствени и технологични карти",
        defs: visibleRegisters.filter((d) => !CORE_REGISTER_IDS.has(d.id) && meatIdSet.has(d.id)),
      });
    }
    if (hotPoint) {
      groups.push({
        title: "Топла точка — контролни и партидни карти",
        defs: visibleRegisters.filter((d) => !CORE_REGISTER_IDS.has(d.id) && !(meat && meatIdSet.has(d.id))),
      });
    }
    // Всичко видимо, което не попада в горните групи (ръчно добавени записи).
    const placed = new Set(groups.flatMap((g) => g.defs.map((d) => d.id)));
    const rest = visibleRegisters.filter((d) => !placed.has(d.id));
    if (rest.length > 0) {
      groups.push({ title: "Допълнителни записи за Вашия обект", defs: rest });
    }
    return groups.filter((g) => g.defs.length > 0);
  }, [visibleRegisters, meat, hotPoint]);
  /** Всички ежедневни тригери: дейности (винаги) + месо + уреди (при топла точка). */
  const dailyTriggers = useMemo(
    () => dailyTriggersFor({ meat, hotPoint, hotAppliances, allowedIds }),
    [meat, hotPoint, hotAppliances, allowedIds]
  );

  const units = useMemo<TempUnit[]>(() => {
    const byName = normsByName(unitNorms);
    const make = (name: string, type: TempUnitType): TempUnit => {
      const custom = byName[name];
      return { name, type, norm: custom && isValidNorm(custom) ? custom : DEFAULT_TEMP_NORMS[type] };
    };
    return [
      ...fridges.map((n) => make(n, "fridge")),
      ...freezers.map((n) => make(n, "freezer")),
      ...blastFreezers.map((n) => make(n, "blast")),
      ...storages.map((n) => make(n, "storage")),
    ];
  }, [fridges, freezers, blastFreezers, storages, unitNorms]);
  /** Фризери + шокови камери — влизат заедно в оборудването по подразбиране на чек-листа за хигиена (№34). */
  const frozenUnits = useMemo(() => [...freezers, ...blastFreezers], [freezers, blastFreezers]);

  useEffect(() => {
    if (units.length > 0 && !units.some((u) => u.name === activeTempUnit)) {
      setActiveTempUnit(units[0].name);
    }
  }, [units, activeTempUnit]);

  // При смяна на месеца избраният ден се премества в него (днес, ако е текущият месец).
  useEffect(() => {
    if (!refDate.startsWith(month)) {
      setRefDate(month === currentMonth() ? todayISO() : `${month}-01`);
    }
  }, [month, refDate]);

  // Единен фонов ефект за автоматично попълване на всички активирани дневници до днешна дата (за текущия месец)
  useEffect(() => {
    if (loading || readOnly || !email) return;
    
    const maxDay = getMaxFillDay(month);
    if (maxDay <= 0) return; // бъдещ месец: не се попълва нищо

    let stateChanged = false;
    const updatedDocs: Record<string, RegisterDocData> = {};

    /**
     * Добавя липсващите записи до текущата дата, без да пипа вече попълненото.
     * `generateForDay` връща записите за конкретен ден — празен масив, ако за
     * този ден картата не се попълва (напр. през 3 дни или веднъж месечно).
     */
    const autoPopulateDoc = async (
      registerId: string,
      generateForDay: (dateStr: string, day: number) => any[]
    ) => {
      const docData = docs[registerId];
      if (!docData) return;
      const def = REGISTER_BY_ID[registerId];
      const dateKey = (def && recordDateKey(def)) || "date";
      const existing = docData.entries || [];
      const filledDates = new Set(existing.map((e) => String(e[dateKey] || "")));

      const added: any[] = [];
      for (let d = 1; d <= maxDay; d++) {
        const dateStr = `${month}-${String(d).padStart(2, "0")}`;
        if (filledDates.has(dateStr)) continue;
        added.push(...generateForDay(dateStr, d));
      }
      if (added.length === 0) return;

      const updatedDoc = {
        ...docData,
        entries: [...existing, ...added],
        updatedAt: new Date().toISOString(),
      };
      updatedDocs[registerId] = updatedDoc;
      stateChanged = true;

      const docKey = siteKey(registerId, def ? periodFor(def, month) : month);
      await setDoc(doc(db, "logs", docKey), updatedDoc).catch((err) => {
        console.error(`Auto fill background error for ${registerId}:`, err);
      });
    };

    /** Допълва липсващите дневни редове (grid-days), без да презаписва попълнените. */
    const autoPopulateGrid = async (registerId: string) => {
      const docData = docs[registerId];
      if (!docData) return;
      const def = REGISTER_BY_ID[registerId];
      const cols = def?.columns || [];
      const prevRows = docData.rows || {};
      const updatedRows: Record<string, any> = { ...prevRows };
      let changed = false;

      for (let d = 1; d <= maxDay; d++) {
        const rk = String(d);
        if (isRowFilled(prevRows[rk])) continue;
        const row: Record<string, string> = {};
        cols.forEach((c) => {
          if (c.type === "check") row[c.key] = "✓";
          if (c.key === "grade") row[c.key] = "Удовлетворителна";
          if (c.type === "date") row[c.key] = `${month}-${String(d).padStart(2, "0")}`;
        });
        updatedRows[rk] = row;
        changed = true;
      }
      if (!changed) return;

      const updatedDoc = { ...docData, rows: updatedRows, updatedAt: new Date().toISOString() };
      updatedDocs[registerId] = updatedDoc;
      stateChanged = true;

      const docKey = siteKey(registerId, def ? periodFor(def, month) : month);
      await setDoc(doc(db, "logs", docKey), updatedDoc).catch((err) => {
        console.error(`Auto fill grid background error for ${registerId}:`, err);
      });
    };

    /** Като autoPopulateGrid, но за grid-weeks (редове "I".."V", по една дата на седмица). */
    const autoPopulateGridWeeks = async (registerId: string) => {
      const docData = docs[registerId];
      if (!docData) return;
      const def = REGISTER_BY_ID[registerId];
      const cols = def?.columns || [];
      const prevRows = docData.rows || {};
      const updatedRows: Record<string, any> = { ...prevRows };
      let changed = false;

      ROMAN_WEEKS.forEach((rk, weekIdx) => {
        const weekStartDay = weekIdx * 7 + 1;
        if (weekStartDay > maxDay) return;
        if (isRowFilled(prevRows[rk])) return;
        const row: Record<string, string> = {};
        cols.forEach((c) => {
          if (c.type === "check") row[c.key] = "✓";
          if (c.key === "grade") row[c.key] = "Удовлетворителна";
          if (c.type === "date") row[c.key] = `${month}-${String(Math.min(weekStartDay, maxDay)).padStart(2, "0")}`;
        });
        updatedRows[rk] = row;
        changed = true;
      });
      if (!changed) return;

      const updatedDoc = { ...docData, rows: updatedRows, updatedAt: new Date().toISOString() };
      updatedDocs[registerId] = updatedDoc;
      stateChanged = true;

      const docKey = siteKey(registerId, def ? periodFor(def, month) : month);
      await setDoc(doc(db, "logs", docKey), updatedDoc).catch((err) => {
        console.error(`Auto fill weekly grid background error for ${registerId}:`, err);
      });
    };

    const autoPopulateTemps = async () => {
      const tempDoc = docs["temps"];
      if (!tempDoc) return;
      let tempChanged = false;
      const prevUnits = tempDoc.units || {};
      const updatedUnits = { ...prevUnits };

      units.forEach((unit) => {
        const u = prevUnits[unit.name] || { type: unit.type, rows: {} };
        const prevRows = u.rows || {};
        const newRows: Record<string, any> = { ...prevRows };
        let unitChanged = false;

        for (let d = 1; d <= maxDay; d++) {
          const dayStr = String(d);
          if (isRowFilled(prevRows[dayStr])) continue;

          const t1h_m = String(Math.floor(Math.random() * 60)).padStart(2, "0");
          const t1h_h = Math.random() > 0.5 ? "09" : "08";
          const t1h = `${t1h_h}:${t1h_h === "09" ? String(Math.floor(Math.random() * 31)).padStart(2, "0") : t1h_m}`;
          const t2h_m = String(Math.floor(Math.random() * 60)).padStart(2, "0");
          const t2h_h = Math.random() > 0.5 ? "18" : "17";
          const t2h = `${t2h_h}:${t2h_h === "18" ? String(Math.floor(Math.random() * 31)).padStart(2, "0") : t2h_m}`;

          const t1 = sampleTempInNorm(unit.norm);
          const t2 = sampleTempInNorm(unit.norm);

          newRows[dayStr] = { t1h, t1, t2h, t2, action: "", result: "Норма", sign: "✓" };
          unitChanged = true;
        }

        if (unitChanged) {
          updatedUnits[unit.name] = { ...u, type: unit.type, norm: unit.norm, rows: newRows };
          tempChanged = true;
        }
      });

      if (tempChanged) {
        const updatedDoc = { ...tempDoc, units: updatedUnits, updatedAt: new Date().toISOString() };
        updatedDocs["temps"] = updatedDoc;
        stateChanged = true;
        const docKey = siteKey("temps", periodFor(REGISTER_BY_ID["temps"], month));
        await setDoc(doc(db, "logs", docKey), updatedDoc).catch((err) => {
          console.error("Auto fill temps background error:", err);
        });
      }
    };

    (async () => {
      // 1. Температури (temps)
      if (autoTemps) {
        await autoPopulateTemps();
      }

      // 2. Дюнер (duner) — ежедневно
      if (autoDuner) {
        await autoPopulateDoc("duner", (dateStr) => {
          const tempVal = 75.5 + Math.random() * 8.0;
          const timeVal = Math.random() > 0.5 ? (Math.random() > 0.5 ? "3 часа" : "4 часа") : "2.5 часа";
          return [{
            date: dateStr,
            product: "Пилешки дюнер",
            temp: tempVal.toFixed(1),
            time: timeVal,
            action: "",
            result: "Норма",
            sign: "✓"
          }];
        });
      }

      // 3. Преди работа (prework-check) — ежедневно
      if (autoCleaningChecklist && hasTemplate(cleaningTemplate) && docs["cleaning-checklist"]) {
        // Почистване и дезинфекция: празните работни дни до днес → по образеца на обекта.
        const docData = docs["cleaning-checklist"];
        const layoutNow = cleaningLayout ?? defaultCleaningLayout();
        const rows = { ...(docData.rows || {}) };
        let changed = false;
        for (let d = 1; d <= maxDay; d++) {
          const dateStr = `${month}-${String(d).padStart(2, "0")}`;
          if (restDays.includes(weekdayOfISO(dateStr)) || isCleaningDayFilled(rows, dateStr)) continue;
          rows[dateStr] = applyCleaningTemplate(rows[dateStr] || {}, layoutNow, cleaningTemplate);
          changed = true;
        }
        if (changed) {
          const updatedDoc = { ...docData, rows, updatedAt: new Date().toISOString() };
          updatedDocs["cleaning-checklist"] = updatedDoc;
          stateChanged = true;
          await setDoc(doc(db, "logs", siteKey("cleaning-checklist", month)), updatedDoc).catch((err) => {
            console.error("Auto fill background error for cleaning-checklist:", err);
          });
        }
      }

      if (autoPrework && docs["prework-check"]) {
        // Седмичният чек-лист: празните клетки до днес → „-“, почивните дни → „П“.
        const docData = docs["prework-check"];
        const layoutNow = hygieneLayout ?? defaultHygieneLayout(fridges, frozenUnits);
        const rows = { ...(docData.rows || {}) };
        let changed = false;
        for (let d = 1; d <= maxDay; d++) {
          const dateStr = `${month}-${String(d).padStart(2, "0")}`;
          if (isHygieneDayFilled(rows, dateStr)) continue;
          const wk = weekKeyFor(dateStr);
          rows[wk] = fillHygieneDays(rows[wk] || {}, layoutNow, [dateStr], restDays);
          changed = true;
        }
        if (changed) {
          const updatedDoc = { ...docData, rows, updatedAt: new Date().toISOString() };
          updatedDocs["prework-check"] = updatedDoc;
          stateChanged = true;
          const def34 = REGISTER_BY_ID["prework-check"];
          await setDoc(doc(db, "logs", siteKey("prework-check", periodFor(def34, month))), updatedDoc).catch((err) => {
            console.error("Auto fill background error for prework-check:", err);
          });
        }
      }

      // 4. Хигиена персонал (staff-hygiene) — ежедневно, по един запис на служител
      if (autoStaffHygiene) {
        await autoPopulateDoc("staff-hygiene", (dateStr) =>
          employees.map((emp) => ({
            date: dateStr,
            employee: emp.name,
            hygiene: "✓",
            health: "✓",
            result: "Допуснат до работа",
            sign: "✓"
          }))
        );
      }

      // 5. Хигиена — ежедневен контрол (hygiene-daily)
      if (autoCleaning) {
        await autoPopulateGrid("hygiene-daily");
      }

      // 5б. Седмичен контрол на оборудването (hygiene-weekly)
      if (autoHygieneWeekly) {
        await autoPopulateGridWeeks("hygiene-weekly");
      }

      // 5в. Месечен контрол на хигиената (hygiene-monthly) — веднъж месечно
      if (autoHygieneMonthly) {
        await autoPopulateDoc("hygiene-monthly", (dateStr, day) =>
          day !== 1 ? [] : [{
            date: dateStr,
            ceilings: "✓",
            lights: "✓",
            vents: "✓",
            hardToReach: "✓",
            behindEquip: "✓",
            issues: "",
            actions: "",
            sign: "✓"
          }]
        );
      }

      // 6. Пържилна мазнина (fryer-oil-destroy) — през 3 дни
      if (autoFryerOil) {
        await autoPopulateDoc("fryer-oil-destroy", (dateStr, day) =>
          day % 3 !== 0 ? [] : [{
            date: dateStr,
            fryer: "Фритюрник №1",
            qty: "5 л. олио",
            destination: "За рециклиране",
            protocol: `Декларация №${String(Math.floor(1000 + Math.random() * 9000))}`,
            sign: "✓"
          }]
        );
      }

      // 7. Тестени изделия (baking) — ежедневно
      if (autoBaking) {
        await autoPopulateDoc("baking", (dateStr) => {
          const tempVal = 200 + Math.floor(Math.random() * 21);
          const timeVal = `${15 + Math.floor(Math.random() * 11)} мин`;
          return [{
            date: dateStr,
            product: "Закуски / Козунаци",
            temp: String(tempVal),
            time: timeVal,
            action: "",
            result: "Норма",
            sign: "✓"
          }];
        });
      }

      // 8. Готвени ястия (cooked-meals) — ежедневно
      if (autoCookedMeals) {
        await autoPopulateDoc("cooked-meals", (dateStr) => {
          const tempCookVal = 200 + Math.floor(Math.random() * 16);
          const timeVal = `${40 + Math.floor(Math.random() * 21)} мин`;
          const tempCoreVal = 76.5 + Math.random() * 6.5;
          return [{
            date: dateStr,
            product: "Готвени ястия (супа / готвено)",
            tempCook: String(tempCookVal),
            time: timeVal,
            tempCore: tempCoreVal.toFixed(1),
            action: "",
            result: "Норма",
            sign: "✓"
          }];
        });
      }

      // 9. Остатъчни дезинфектанти (disinfectant-residue) — през 3 дни
      if (autoResidue) {
        await autoPopulateDoc("disinfectant-residue", (dateStr, day) => {
          if (day % 3 !== 0) return [];
          const surfaces = [RESIDUE_SURFACES[0], RESIDUE_SURFACES[2], RESIDUE_SURFACES[4]];
          return surfaces.map((surf) => ({
            date: dateStr,
            surface: surf,
            residue: "НЕ",
            action: "",
            result: "Норма",
            sign: "✓"
          }));
        });
      }

      if (stateChanged) {
        setDocs((prev) => ({ ...prev, ...updatedDocs }));
      }
    })();
  }, [loading, readOnly, email, siteId, month, autoTemps, autoDuner, autoPrework, autoStaffHygiene, autoCleaning, autoHygieneWeekly, autoHygieneMonthly, autoFryerOil, autoBaking, autoCookedMeals, autoResidue, docs, db, units, employees, hygieneLayout, fridges, frozenUnits, restDays, autoCleaningChecklist, cleaningTemplate, cleaningLayout]);

  const isRefToday = refDate === todayISO();
  const refDay = String(parseInt(refDate.slice(8, 10), 10));
  /** „днес" или „15.07" — за заглавия и бутони */
  const dayLabel = isRefToday ? "днес" : `${refDate.slice(8, 10)}.${refDate.slice(5, 7)}`;

  /* ------------------ Зареждане от Firestore ------------------ */
  useEffect(() => {
    if (!email) return;
    let cancelled = false;
    setLoading(true);
    (async () => {
      const results: Record<string, RegisterDocData> = {};
      const toLoad: { id: string; period: string }[] = [
        ...activeRegisters.map((def) => ({ id: def.id, period: periodFor(def, month) })),
        // Псевдо-документ: кои дейности/уреди са отбелязани по дни.
        { id: DAILY_USAGE_ID, period: month },
        // Задачи, изпратени от администратора (постоянен документ).
        { id: ADMIN_REMINDERS_ID, period: "all" },
      ];
      await Promise.all(
        toLoad.map(async ({ id, period }) => {
          try {
            const key = siteKey(id, period);
            const snap = await getDoc(doc(db, "logs", key));
            results[id] = snap.exists() ? (snap.data() as RegisterDocData) : {};
          } catch (err) {
            console.error("Register load error", id, err);
            results[id] = {};
          }
        })
      );
      if (!cancelled) {
        setDocs(results);
        setSaveState({});
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [email, siteId, month, activeRegisters, hotPoint]);

  /* ------------------ Запис (автоматичен, с дебаунс) ------------------ */
  const persistRegister = useCallback(
    async (registerId: string) => {
      const def = REGISTER_BY_ID[registerId];
      if (!def && registerId !== DAILY_USAGE_ID && registerId !== ADMIN_REMINDERS_ID) return;
      setSaveState((s) => ({ ...s, [registerId]: "saving" }));
      try {
        const period = def ? periodFor(def, month) : registerId === ADMIN_REMINDERS_ID ? "all" : month;
        const key = siteKey(registerId, period);
        const data = { ...(docsRef.current[registerId] || {}), updatedAt: new Date().toISOString() };
        await setDoc(doc(db, "logs", key), data);

        // „Списък на доставчиците" (1) се поддържа автоматично от „Дневник за
        // входящ контрол" (2): името на фирмата, адресът/телефонът (прочетени от
        // ИИ от документа) и видът на доставките се пренасят тук. Вече попълнени
        // от обекта стойности НЕ се презаписват — допълват се само празните.
        if (registerId === "incoming") {
          const incomingEntries = (data.entries || []) as any[];

          /** доставчик (в долен регистър) → { firm, contact, goods } от входящия контрол.
           *  `goods` е групата храни, определена от ИИ по продуктите в документа;
           *  ако липсва (ръчно въведен ред), пада към имената на самите храни. */
          const fromIncoming = new Map<
            string,
            { firm: string; contact: string; aiGoods: Set<string>; foods: Set<string> }
          >();
          incomingEntries.forEach((e) => {
            const firm = String(e.supplier || "").trim();
            if (!firm) return;
            const key = firm.toLowerCase();
            const acc =
              fromIncoming.get(key) ||
              { firm, contact: "", aiGoods: new Set<string>(), foods: new Set<string>() };
            const contact = String(e.supplierContact || "").trim();
            if (contact && !acc.contact) acc.contact = contact;
            // ИИ връща групите като текст, разделен със запетая — разбиваме ги,
            // за да не се дублират при няколко доставки от същия доставчик.
            String(e.supplierGoods || "")
              .split(",")
              .map((g: string) => g.trim())
              .filter(Boolean)
              .forEach((g: string) => acc.aiGoods.add(g));
            const food = String(e.food || "").trim();
            if (food) acc.foods.add(food);
            fromIncoming.set(key, acc);
          });

          /** Текстът за колона „Вид на доставките". */
          const goodsTextFor = (src: { aiGoods: Set<string>; foods: Set<string> }) =>
            src.aiGoods.size > 0
              ? Array.from(src.aiGoods).join(", ")
              : Array.from(src.foods).join(", ");

          if (fromIncoming.size > 0) {
            const currentSuppliersDoc = docsRef.current["suppliers"] || {};
            const currentSuppliersList = (currentSuppliersDoc.entries || []) as any[];
            let changed = false;

            // 1) Допълваме вече съществуващите доставчици:
            //    - контактът се попълва само ако е празен (една стойност);
            //    - видът на доставките се допълва с новите групи, без да се
            //      губи вписаното досега и без дублиране.
            const mergedList = currentSuppliersList.map((row) => {
              const key = String(row.firm || "").trim().toLowerCase();
              const src = key ? fromIncoming.get(key) : undefined;
              if (!src) return row;
              const next = { ...row };

              if (!String(row.contact || "").trim() && src.contact) {
                next.contact = src.contact;
                changed = true;
              }

              const existingGoods = String(row.goods || "")
                .split(",")
                .map((g) => g.trim())
                .filter(Boolean);
              const seen = new Set(existingGoods.map((g) => g.toLowerCase()));
              const merged = [...existingGoods];
              goodsTextFor(src)
                .split(",")
                .map((g) => g.trim())
                .filter(Boolean)
                .forEach((g) => {
                  if (seen.has(g.toLowerCase())) return;
                  seen.add(g.toLowerCase());
                  merged.push(g);
                });
              if (merged.length > existingGoods.length) {
                next.goods = merged.join(", ");
                changed = true;
              }

              return next;
            });

            // 2) Добавяме новите доставчици с наличните данни.
            const existingFirms = new Set(
              currentSuppliersList.map((e) => String(e.firm || "").trim().toLowerCase())
            );
            const newRows = Array.from(fromIncoming.entries())
              .filter(([key]) => !existingFirms.has(key))
              .map(([, src]) => ({
                firm: src.firm,
                contact: src.contact,
                goods: goodsTextFor(src),
              }));
            if (newRows.length > 0) changed = true;

            if (changed) {
              const updatedDoc = {
                ...currentSuppliersDoc,
                entries: [...mergedList, ...newRows],
                updatedAt: new Date().toISOString(),
              };
              setDocs((prev) => ({ ...prev, suppliers: updatedDoc }));
              const suppliersKey = siteKey("suppliers", "all");
              await setDoc(doc(db, "logs", suppliersKey), updatedDoc);
            }
          }
        }

        setSaveState((s) => ({ ...s, [registerId]: "saved" }));
      } catch (err: any) {
        console.error("Register save error", registerId, err);
        alert("Грешка при запазване: " + (err?.message || err));
        setSaveState((s) => ({ ...s, [registerId]: "dirty" }));
      }
    },
    [email, siteId, month]
  );

  const makeUpdater = useCallback(
    (registerId: string): Updater =>
      (updater) => {
        if (readOnly) return;
        setDocs((prev) => ({ ...prev, [registerId]: updater(prev[registerId] || {}) }));
        setSaveState((s) => ({ ...s, [registerId]: "dirty" }));
        if (timersRef.current[registerId]) clearTimeout(timersRef.current[registerId]);
        timersRef.current[registerId] = setTimeout(() => persistRegister(registerId), 1200);
      },
    [persistRegister, readOnly]
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      Object.values(timers).forEach(clearTimeout);
    };
  }, []);

  /* ------------------ Динамични опции ------------------ */
  const dynamicOptions: DynamicOptions = useMemo(
    () => ({
      suppliers: (docs["suppliers"]?.entries || []).map((e) => String(e.firm || "").trim()).filter(Boolean),
      cleaningAgents: (docs["cleaning-agents"]?.entries || []).map((e) => String(e.name || "").trim()).filter(Boolean),
      employees: employees.map((e) => e.name),
      menuProducts: (docs["allergen-menu"]?.entries || []).map((e) => String(e.product || "").trim()).filter(Boolean),
      incoming: (docs["incoming"]?.entries || [])
        .map((e) => ({
          food: String(e.food || "").trim(),
          batch: String(e.batch || "").trim(),
          expiry: String(e.expiry || "").trim(),
          date: String(e.date || "").trim(),
        }))
        .filter((e) => e.food),
    }),
    [docs, employees]
  );

  /* ------------------ Задължения за конкретен ден ------------------ */
  const preworkLayout = useMemo(
    () => hygieneLayout ?? defaultHygieneLayout(fridges, frozenUnits),
    [hygieneLayout, fridges, frozenUnits]
  );
  const cleaningLayoutNow = useMemo(() => cleaningLayout ?? defaultCleaningLayout(), [cleaningLayout]);

  /** Всички ежедневни задължения за дата — и свършените (за „Днешен план“). */
  const dayTasks = useCallback(
    (dateISO: string) =>
      buildDayTasks({
        dateISO,
        docs,
        units,
        employees,
        restDays,
        dailyTriggers,
        dailyUsageId: DAILY_USAGE_ID,
        registerById: REGISTER_BY_ID,
        recordDateKey,
        allowedIds,
        canQuickCleaning: !!cleaningSource(docs["cleaning-checklist"], dateISO, cleaningLayoutNow, cleaningTemplate),
      }),
    [docs, units, employees, dailyTriggers, allowedIds, restDays, cleaningLayoutNow, cleaningTemplate]
  );

  /** Ежедневните задължения, липсващи за дадена дата — за календара. */
  const dayObligations = useCallback(
    (dateISO: string): { registerId: string; text: string }[] =>
      dayTasks(dateISO)
        .filter((t) => !t.done)
        .map((t) => ({ registerId: t.registerId, text: t.text })),
    [dayTasks]
  );

  /* ------------------ Напомняния ------------------ */
  const reminders = useMemo(() => {
    const list: { level: "urgent" | "warn" | "info" | "admin"; text: string; registerId: string; adminId?: string }[] = [];
    if (loading) return list;
    const today = todayISO();

    // Задачи от администратора (д-р Николова) — показват се от датата им нататък,
    // докато не бъдат отбелязани като изпълнени. Имат приоритет най-отгоре.
    const adminItems = (docs[ADMIN_REMINDERS_ID]?.entries || []) as AdminReminder[];
    adminItems.forEach((a) => {
      if (a.done || !a.text) return;
      const show = isRefToday ? String(a.date || "") <= today : String(a.date || "") === refDate;
      if (show) {
        list.push({ level: "admin", text: a.text, registerId: a.registerId || "", adminId: a.id });
      }
    });
    // Напомнянията важат за избрания ден; за бъдещи дни не се показват.
    if (!refDate.startsWith(month) || refDate > today) return list;

    // Ежедневните задължения са в „Днешен план“ (dayTasks), тук са само периодичните.
    // Периодичните проверки (седмични, месечни, срокове) важат само за днешния ден.
    if (!isRefToday) return list;

    const weekIdx = Math.min(4, Math.floor((new Date().getDate() - 1) / 7));
    if (!isRowFilled(docs["hygiene-weekly"]?.rows?.[ROMAN_WEEKS[weekIdx]])) {
      list.push({
        level: "warn",
        registerId: "hygiene-weekly",
        text: `Седмичният контрол на оборудването за ${ROMAN_WEEKS[weekIdx]} седмица още не е попълнен (хладилник и фризер се почистват поне веднъж седмично).`,
      });
    }

    if ((docs["hygiene-monthly"]?.entries || []).length === 0) {
      list.push({
        level: "warn",
        registerId: "hygiene-monthly",
        text: "Месечният контрол на хигиената (тавани, осветление, труднодостъпни места) още не е извършен този месец.",
      });
    }

    const hb = docs["health-books"]?.entries || [];
    const soon = new Date();
    soon.setDate(soon.getDate() + 30);
    const soonISO = getLocalDateISO(soon);
    hb.forEach((e) => {
      const v = String(e.validUntil || "");
      if (!v) return;
      if (v < today) {
        list.push({
          level: "urgent",
          registerId: "health-books",
          text: `Личната здравна книжка на ${e.employee || "служител"} е ИЗТЕКЛА (${v})! Необходима е нова заверка.`,
        });
      } else if (v <= soonISO) {
        list.push({
          level: "warn",
          registerId: "health-books",
          text: `Личната здравна книжка на ${e.employee || "служител"} изтича на ${v} — организирайте заверка.`,
        });
      }
    });

    // Договори (ДДД, отпадъци, лаборатория…) — изтекли или изтичащи до 30 дни.
    (docs["contracts"]?.entries || []).forEach((e) => {
      const v = String(e.validUntil || "");
      if (!v) return;
      const what = `${e.kind || "Договор"}${e.firm ? ` с ${e.firm}` : ""}`;
      if (v < today) {
        list.push({
          level: "urgent",
          registerId: "contracts",
          text: `Договорът „${what}“ е ИЗТЕКЪЛ (${v})! Подновете го и въведете новия срок.`,
        });
      } else if (v <= soonISO) {
        list.push({
          level: "warn",
          registerId: "contracts",
          text: `Договорът „${what}“ изтича на ${v} — погрижете се за подновяването.`,
        });
      }
    });
    if (!(docs["contracts"]?.entries || []).some((e) => String(e.kind || "").startsWith("ДДД"))) {
      list.push({
        level: "info",
        registerId: "contracts",
        text: "Не е въведен договор с фирма за ДДД обработки. Добавете го в „Договори и срокове“, за да следим срока му.",
      });
    }

    if ((docs["training"]?.entries || []).length === 0) {
      list.push({
        level: "info",
        registerId: "training",
        text: `Няма проведено обучение на персонала през ${month.slice(0, 4)} г. Планирайте обучение по темите от плана.`,
      });
    }

    const quarter = Math.floor(new Date().getMonth() / 3);
    const clEntries = (docs["safety-checklist"]?.entries || []).filter((e) => {
      const d = String(e.date || "");
      if (!d.startsWith(month.slice(0, 4))) return false;
      const m = parseInt(d.slice(5, 7), 10) - 1;
      return Math.floor(m / 3) === quarter;
    });
    if (employees.length > 0 && clEntries.length < employees.length) {
      list.push({
        level: "info",
        registerId: "safety-checklist",
        text: `Чек-листът „Култура на безопасност“ за текущото тримесечие е попълнен за ${clEntries.length} от ${employees.length} служители.`,
      });
    }

    // ── Логични връзки „имаш X, но липсва задължителен запис Y" ──

    // Служител без вписана лична здравна книжка (работа с храни без ЛЗК е нарушение).
    if (employees.length > 0) {
      const hbNames = new Set(
        (docs["health-books"]?.entries || []).map((e) => String(e.employee || "").trim().toLowerCase())
      );
      const missingHb = employees.filter((e) => !hbNames.has(e.name.trim().toLowerCase()));
      if (missingHb.length > 0) {
        list.push({
          level: "warn",
          registerId: "health-books",
          text: `Няма вписана лична здравна книжка за: ${missingHb.map((e) => e.name).join(", ")}. Добавете ги в списъка на ЛЗК.`,
        });
      }
    }

    // Одобрен доставчик без попълнена оценка (карта „Оценка на доставчици").
    if (hotPoint) {
      const suppliers = (docs["suppliers"]?.entries || [])
        .map((e) => String(e.firm || "").trim())
        .filter(Boolean);
      const evaluated = new Set(
        (docs["supplier-eval"]?.entries || []).map((e) => String(e.supplier || "").trim().toLowerCase())
      );
      const notEvaluated = suppliers.filter((s) => !evaluated.has(s.toLowerCase()));
      if (notEvaluated.length > 0) {
        list.push({
          level: "info",
          registerId: "supplier-eval",
          text: `Оценете доставчик${notEvaluated.length === 1 ? "" : "и"}: ${notEvaluated.slice(0, 4).join(", ")}${notEvaluated.length > 4 ? " и др." : ""} (попълва се веднъж за всеки доставчик).`,
        });
      }

      // Меню с алергени още не е въведено (при топла точка е задължително).
      if ((docs["allergen-menu"]?.entries || []).length === 0) {
        list.push({
          level: "warn",
          registerId: "allergen-menu",
          text: "Менюто с алергени още не е попълнено. Отворете картата и заредете примерно меню, после го редактирайте.",
        });
      }
    }

    // Хигиена се води, но няма нито един вписан почистващ/дезинфекционен препарат.
    const anyHygiene =
      (docs["hygiene-daily"]?.rows && Object.values(docs["hygiene-daily"].rows).some((r) => isRowFilled(r))) ||
      false;
    if (anyHygiene && (docs["cleaning-agents"]?.entries || []).length === 0) {
      list.push({
        level: "info",
        registerId: "cleaning-agents",
        text: "Води се хигиена, но няма вписани препарати. Добавете използваните препарати за почистване и дезинфекция.",
      });
    }

    // ─── Топла точка ───
    if (hotPoint) {
      // Карти на 3 дни: смяна на мазнина (само при фритюрник) и остатъчни дезинфектанти
      const lastEntryDate = (id: string) => {
        const dates = (docs[id]?.entries || []).map((e) => String(e.date || "")).filter(Boolean).sort();
        return dates.length ? dates[dates.length - 1] : "";
      };
      const daysAgo = (iso: string) => {
        if (!iso) return Infinity;
        return Math.floor((Date.now() - new Date(iso + "T00:00:00").getTime()) / 86400000);
      };
      const hasFryer = hotAppliances.length === 0 || hotAppliances.includes("fryer");
      if (hasFryer) {
        // Дни от месеца, в които е отбелязана употреба на фритюрника → ISO дати.
        const usageRows = docs[DAILY_USAGE_ID]?.rows || {};
        const fryerUseDates = Object.keys(usageRows)
          .filter((dn) => usageRows[dn]?.fryer === "1")
          .map((dn) => `${month}-${dn.padStart(2, "0")}`)
          .sort();
        const lastDisposal = lastEntryDate("fryer-oil-destroy");
        // Начало на текущия 3-дневен цикъл = първата употреба на фритюрника
        // след последната смяна на мазнина (или първата употреба изобщо).
        const cycleStart = fryerUseDates.find((d) => !lastDisposal || d >= lastDisposal);
        if (cycleStart) {
          const oilDays = daysAgo(cycleStart);
          if (oilDays >= 3) {
            list.push({
              level: "urgent",
              registerId: "fryer-oil-destroy",
              text: `🍟 Използвате фритюрника от ${oilDays} дни без смяна на мазнината — попълнете карта „Унищожаване на използвана мазнина“ (задължително на всеки 3 дни).`,
            });
          }
        }
      }
      const resDays = daysAgo(lastEntryDate("disinfectant-residue"));
      if (resDays >= 3) {
        list.push({
          level: "warn",
          registerId: "disinfectant-residue",
          text: resDays === Infinity
            ? "Няма тест за остатъчни дезинфектанти този месец (извършва се на всеки 3 дни с тест ленти)."
            : `Последният тест за остатъчни дезинфектанти е преди ${resDays} дни — извършва се на всеки 3 дни.`,
        });
      }
    }

    return list.filter((r) => r.level === "admin" || !r.registerId || allowedIds.has(r.registerId));
  }, [docs, loading, month, refDate, refDay, isRefToday, employees, hotPoint, hotAppliances, allowedIds]);

  /* ------------------ Статус на регистър за картите ------------------ */
  const registerStatus = useCallback(
    (def: RegisterDef): { label: string; tone: "ok" | "due" | "neutral" } => {
      if (loading) return { label: "…", tone: "neutral" };
      const d = docs[def.id] || {};
      const isCurrent = month === currentMonth();
      // Статусите на дневните карти следват избрания ден от календара.
      const dayMode = refDate.startsWith(month) && refDate <= todayISO();
      const dayNum = refDay;
      const dLbl = isRefToday ? "Днес" : dayLabel;
      switch (def.id) {
        case "temps": {
          if (units.length === 0) return { label: "Добавете съоръжения", tone: "due" };
          if (!dayMode) break;
          const filled = units.filter((u) => {
            const row = d.units?.[u.name]?.rows?.[dayNum];
            return row && (String(row.t1 || "").trim() !== "" || String(row.t2 || "").trim() !== "");
          }).length;
          return filled === units.length
            ? { label: `${dLbl}: попълнено ✓`, tone: "ok" }
            : { label: `${dLbl}: ${filled}/${units.length} съоръжения`, tone: "due" };
        }
        case "hygiene-daily":
          if (!dayMode) break;
          return isRowFilled(d.rows?.[dayNum])
            ? { label: `${dLbl}: попълнено ✓`, tone: "ok" }
            : { label: `${dLbl}: непопълнено`, tone: "due" };
        case "staff-hygiene": {
          if (!dayMode || employees.length === 0) break;
          const cnt = new Set((d.entries || []).filter((e) => e.date === refDate).map((e) => e.employee)).size;
          return cnt >= employees.length
            ? { label: `${dLbl}: попълнено ✓`, tone: "ok" }
            : { label: `${dLbl}: ${cnt}/${employees.length} служители`, tone: "due" };
        }
        case "hygiene-weekly": {
          if (!isCurrent) break;
          const weekIdx = Math.min(4, Math.floor((new Date().getDate() - 1) / 7));
          return isRowFilled(d.rows?.[ROMAN_WEEKS[weekIdx]])
            ? { label: "Тази седмица: ✓", tone: "ok" }
            : { label: "Тази седмица: предстои", tone: "due" };
        }
        case "hygiene-monthly":
          if (!isCurrent) break;
          return (d.entries || []).length > 0
            ? { label: "Този месец: ✓", tone: "ok" }
            : { label: "Този месец: предстои", tone: "due" };
        case "cleaning-checklist": {
          if (!dayMode) break;
          return isCleaningDayFilled(d.rows, refDate)
            ? { label: `${dLbl}: попълнено ✓`, tone: "ok" }
            : { label: `${dLbl}: непопълнено`, tone: "due" };
        }
        case "prework-check": {
          if (!dayMode) break;
          return isHygieneDayFilled(d.rows, refDate)
            ? { label: `${dLbl}: попълнено ✓`, tone: "ok" }
            : { label: `${dLbl}: непопълнено`, tone: "due" };
        }
        default:
          break;
      }
      // Карти, свързани с дейност/уред: статус според „отбелязано" за избрания ден
      const triggerId = REGISTER_APPLIANCE[def.id];
      if (triggerId && dayMode) {
        const markedOnDay = docs[DAILY_USAGE_ID]?.rows?.[dayNum]?.[triggerId] === "1";
        if (markedOnDay) {
          const dk = recordDateKey(def) || "date";
          return (d.entries || []).some((e) => e[dk] === refDate)
            ? { label: `${dLbl}: попълнено ✓`, tone: "ok" }
            : { label: `${TRIGGER_BY_ID[triggerId]?.emoji || ""} ${dLbl}: изисква се!`, tone: "due" };
        }
      }
      const count =
        (d.entries || []).length ||
        Object.values(d.rows || {}).filter((r) => isRowFilled(r)).length ||
        Object.values(d.units || {}).reduce(
          (acc, u) => acc + Object.values(u.rows || {}).filter((r) => isRowFilled(r)).length,
          0
        );
      return count > 0
        ? { label: `${count} запис${count === 1 ? "" : "а"}`, tone: "neutral" }
        : { label: "Няма записи", tone: "neutral" };
    },
    [docs, loading, month, units, employees, refDate, refDay, isRefToday, dayLabel]
  );

  /* ------------------ Печат ------------------ */
  const hasData = (def: RegisterDef) => {
    const d = docs[def.id] || {};
    if (def.kind === "temp-units")
      return Object.values(d.units || {}).some((u) => Object.values(u.rows || {}).some((r) => isRowFilled(r)));
    if (d.entries && d.entries.length > 0) return true;
    if (d.rows && Object.values(d.rows).some((r) => isRowFilled(r))) return true;
    return false;
  };

  // Подписът се вгражда в печата само ако обектът е избрал електронен подпис.
  const printFirm: PrintFirmInfo = {
    ...firm,
    signature: signatureMode === "draw" ? signature : undefined,
  };

  const printOne = (def: RegisterDef) => {
    const section = buildRegisterSection(def, docs[def.id] || {}, printFirm, month);
    printHtml(buildPrintDocument(def.title, [section]));
  };

  // Обектът отбелязва задача от администратора като изпълнена.
  const markAdminReminderDone = (adminId: string) => {
    makeUpdater(ADMIN_REMINDERS_ID)((prev) => ({
      ...prev,
      entries: (prev.entries || []).map((e: any) =>
        e.id === adminId ? { ...e, done: true, doneAt: new Date().toISOString() } : e
      ),
    }));
  };

  const printAll = () => {
    const sections = activeRegisters.filter((def) => hasData(def)).map((def) =>
      buildRegisterSection(def, docs[def.id] || {}, printFirm, month)
    );
    if (sections.length === 0) {
      alert("Няма попълнени дневници за избрания месец.");
      return;
    }
    printHtml(buildPrintDocument(`Дневници по самоконтрол — ${monthLabelBg(month)}`, sections));
  };

  /* ------------------ Карти от задачи на д-р Николова ------------------ */
  // Д-р Николова може да насочи задача към карта извън плана/вида на обекта —
  // тогава картата се зарежда при нужда и се отваря, за да може да се попълни.
  const taskRegisterIds = useMemo(() => {
    const ids = new Set<string>();
    ((docs[ADMIN_REMINDERS_ID]?.entries || []) as AdminReminder[]).forEach((a) => {
      if (!a.done && a.registerId && REGISTER_BY_ID[a.registerId] && !allowedIds.has(a.registerId)) ids.add(a.registerId);
    });
    return ids;
  }, [docs, allowedIds]);

  useEffect(() => {
    if (loading || !email) return;
    const missing = [...taskRegisterIds].filter((id) => !(id in docs));
    if (missing.length === 0) return;
    let cancelled = false;
    (async () => {
      const loaded: Record<string, RegisterDocData> = {};
      await Promise.all(
        missing.map(async (id) => {
          try {
            const snap = await getDoc(doc(db, "logs", siteKey(id, periodFor(REGISTER_BY_ID[id], month))));
            loaded[id] = snap.exists() ? (snap.data() as RegisterDocData) : {};
          } catch (err) {
            console.error("Register load error", id, err);
            loaded[id] = {};
          }
        })
      );
      // Вече редактираното (prev) има предимство пред зареденото.
      if (!cancelled) setDocs((prev) => ({ ...loaded, ...prev }));
    })();
    return () => {
      cancelled = true;
    };
  }, [loading, email, taskRegisterIds, docs, month]);

  /* ------------------ Изглед ------------------ */
  const openDef = openId
    ? activeRegisters.find((r) => r.id === openId) ?? (taskRegisterIds.has(openId) ? REGISTER_BY_ID[openId] : null)
    : null;

  /* ------------------ Днешен план ------------------ */
  const planVisible = !readOnly && !loading && refDate.startsWith(month) && refDate <= todayISO();
  const planTasks = useMemo(() => (planVisible ? dayTasks(refDate) : []), [planVisible, dayTasks, refDate]);
  const planAdmin: PlanAdminTask[] = reminders
    .filter((r) => r.level === "admin" && r.adminId)
    .map((r) => ({
      id: r.adminId as string,
      text: r.text,
      // Бутонът „Отвори картата" се показва само ако картата наистина може да се отвори.
      registerId: r.registerId && (allowedIds.has(r.registerId) || taskRegisterIds.has(r.registerId)) ? r.registerId : "",
    }));
  const planNotices: PlanNotice[] = reminders
    .filter((r) => r.level !== "admin")
    .map((r) => ({ level: r.level as PlanNotice["level"], text: r.text, registerId: r.registerId }));
  const planTempUnits: PlanTempUnit[] = units.map((u) => {
    const row = docs["temps"]?.units?.[u.name]?.rows?.[refDay] || {};
    return {
      unit: u,
      measured: [String(row.t1 || "").trim(), String(row.t2 || "").trim()],
      last: lastTempBefore(docs["temps"], u.name, parseInt(refDay, 10)),
    };
  });
  const planCleaning = cleaningSource(docs["cleaning-checklist"], refDate, cleaningLayoutNow, cleaningTemplate);
  const planCleaningHint = planCleaning
    ? planCleaning.from === "template"
      ? "По образеца на обекта — препарат и изпълнител"
      : `Като ${planCleaning.from.slice(8, 10)}.${planCleaning.from.slice(5, 7)} — същите препарати и изпълнители`
    : undefined;
  // Изрядни работни дни в месеца до избрания ден (почивните не се броят).
  const planCleanDays = useMemo(() => {
    if (!planVisible) return { clean: 0, total: 0 };
    const last = parseInt(refDate.slice(8, 10), 10);
    let clean = 0;
    let total = 0;
    for (let d = 1; d <= last; d++) {
      const iso = `${month}-${String(d).padStart(2, "0")}`;
      if (restDays.includes(weekdayOfISO(iso))) continue;
      total++;
      if (dayObligations(iso).length === 0) clean++;
    }
    return { clean, total };
  }, [planVisible, refDate, month, restDays, dayObligations]);
  const planDateLong = new Date(`${refDate}T00:00:00`).toLocaleDateString("bg-BG", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  const runQuick = (kind: Exclude<QuickKind, "temps">) => {
    if (kind === "staff") {
      makeUpdater("staff-hygiene")((prev) => quickFillStaff(prev, employees, refDate));
    } else if (kind === "grid") {
      const def = REGISTER_BY_ID["hygiene-daily"];
      makeUpdater("hygiene-daily")((prev) => quickFillGridDay(prev, def?.columns || [], refDay, refDate));
    } else if (kind === "prework") {
      makeUpdater("prework-check")((prev) => quickFillPrework(prev, refDate, preworkLayout, restDays));
    } else if (kind === "cleaning" && planCleaning) {
      makeUpdater("cleaning-checklist")((prev) => quickFillCleaning(prev, refDate, cleaningLayoutNow, planCleaning.template));
    }
  };

  const saveQuickTemps = (values: Record<string, { temp: string; action?: string }>) => {
    makeUpdater("temps")((prev) => quickFillTemps(prev, units, refDay, values, nowTime()));
  };

  return (
    <SignatureContext.Provider value={signatureMode === "draw" ? signature : undefined}>
    <div className="space-y-6">
      {/* Заглавна лента */}
      <div data-tour="header" className="bg-white border border-brand-green/10 px-5 py-4 rounded-3xl shadow-md">
        <PanelHeader
          icon={ClipboardList}
          title="Дневници по самоконтрол"
          description="Всичко, което попълвате, се записва само. Сменете месеца, за да видите или допълните стари записи."
          howTo={[
            <>„Днешен план“ по-долу показва какво да попълните днес — започнете оттам.</>,
            <>За минал месец изберете го в полето „Месец“ — планът, календарът и дневниците се превключват към него.</>,
            <>„Печат за проверка“ разпечатва всички попълнени дневници за месеца в официален вид А4 — готови за инспектора от БАБХ.</>,
          ]}
          right={
            <>
              <label className="flex flex-col gap-0.5">
                <span className="text-[9px] font-black text-brand-dark/50 uppercase tracking-wider">Месец</span>
                <input
                  type="month"
                  value={month}
                  onChange={(e) => e.target.value && setMonth(e.target.value)}
                  className="text-xs border border-brand-green/15 focus:outline-none focus:ring-2 focus:ring-brand-gold/30 focus:border-brand-gold rounded-xl px-3 py-2 bg-brand-light font-medium text-brand-dark"
                />
              </label>
              {!readOnly && !onEquipmentOpenChange && (
                <button
                  data-tour="equipment"
                  onClick={() => setShowSettings(true)}
                  className="self-end bg-brand-green/10 hover:bg-brand-green/20 border border-brand-green/30 text-brand-green font-black text-[11px] uppercase px-4 py-2.5 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <Settings className="h-4 w-4" />
                  Оборудване и персонал
                </button>
              )}
              <button
                data-tour="print"
                onClick={printAll}
                title="Всички попълнени дневници за избрания месец, в официален вид за проверка"
                className="self-end bg-brand-gold hover:bg-brand-gold-light text-brand-dark font-black text-[11px] uppercase px-4 py-2.5 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer shadow-md shadow-brand-gold/10 border-0"
              >
                <Printer className="h-4 w-4" />
                Печат за проверка
              </button>
            </>
          }
        />
      </div>

      {/* Днешен план — какво остава за деня, с бързо потвърждение */}
      {planVisible && (
        <TodayPlan
          tasks={planTasks}
          adminTasks={planAdmin}
          notices={planNotices}
          tempUnits={planTempUnits}
          dayLabel={dayLabel}
          dateLong={planDateLong}
          isToday={isRefToday}
          isRestDay={restDays.includes(weekdayOfISO(refDate))}
          cleanDays={planCleanDays}
          cleaningHint={planCleaningHint}
          compact={!!openDef}
          iconFor={(id: string) => REGISTER_ICONS[id] || FileText}
          onOpen={setOpenId}
          onQuick={runQuick}
          onSaveTemps={saveQuickTemps}
          onAdminDone={markAdminReminderDone}
          emailReminders={emailReminders}
          onToggleEmailReminders={onToggleEmailReminders}
        />
      )}

      {/* Какво се случи през избрания ден — дейности + уреди (топла точка) */}
      {!loading && refDate.startsWith(month) && refDate <= todayISO() && (() => {
        const dayNum = refDay;
        const marked = docs[DAILY_USAGE_ID]?.rows?.[dayNum] || {};
        const markedCount = dailyTriggers.filter((t) => marked[t.id] === "1").length;
        const nothingMarked = Object.keys(marked).length === 0;
        const toggle = (id: string) => {
          if (readOnly) return;
          makeUpdater(DAILY_USAGE_ID)((prev) => {
            const day = { ...((prev.rows || {})[dayNum] || {}) };
            day[id] = day[id] === "1" ? "0" : "1";
            return { ...prev, rows: { ...(prev.rows || {}), [dayNum]: day } };
          });
        };
        const chip = (t: typeof dailyTriggers[number]) => {
          const on = marked[t.id] === "1";
          return (
            <button
              key={t.id}
              disabled={readOnly}
              onClick={() => toggle(t.id)}
              title={
                on
                  ? `Отбелязано ${dayLabel} — изискват се: ${t.registers.map((r) => REGISTER_BY_ID[r]?.shortTitle).filter(Boolean).join(", ")}`
                  : `Кликнете, ако това се е случило ${dayLabel}`
              }
              className={`px-3.5 py-2 rounded-xl text-[10px] font-black uppercase tracking-wide border transition-colors cursor-pointer disabled:cursor-default flex items-center gap-1.5 ${
                on
                  ? "bg-brand-gold text-brand-dark border-brand-gold shadow-md shadow-brand-gold/20"
                  : "bg-white text-brand-dark/55 border-brand-green/15 hover:border-brand-gold"
              }`}
            >
              <span className="text-sm leading-none">{t.emoji}</span>
              {t.label}
              {on && <Check className="h-3 w-3" />}
            </button>
          );
        };
        const applianceChips = hotPoint ? dailyTriggers.filter((t) => HOT_APPLIANCE_BY_ID[t.id]) : [];
        const meatChips = dailyTriggers.filter((t) => MEAT_ACTIVITY_IDS.has(t.id));
        const activityChips = dailyTriggers.filter(
          (t) => !HOT_APPLIANCE_BY_ID[t.id] && !MEAT_ACTIVITY_IDS.has(t.id)
        );
        return (
          <div
            data-tour="usage"
            className={`rounded-3xl border p-5 space-y-3 bg-white ${
              nothingMarked && !readOnly ? "border-brand-gold/50 shadow-lg shadow-brand-gold/10" : "border-brand-green/10 shadow-md"
            }`}
          >
            <PanelHeader
              icon={HelpCircle}
              tone="gold"
              title={`Какво правихте ${dayLabel}?`}
              description={
                readOnly
                  ? markedCount > 0
                    ? `${markedCount} отбеляза${markedCount === 1 ? "но" : "ни"} за ${dayLabel}`
                    : `Няма отбелязани дейности за ${dayLabel}`
                  : "Натиснете всичко, което се е случило днес — доставка, брак, ремонт, използван уред… Нужният дневник се появява сам в „Днешен план“."
              }
              howTo={
                readOnly
                  ? undefined
                  : [
                      <>Натиснете бутона на дейността, щом се случи (например „Доставка на продукти“). Става златист с отметка.</>,
                      <>В „Днешен план“ се появява картата, която законът изисква за тази дейност — попълнете я оттам.</>,
                      <>Ако сте натиснали по погрешка, натиснете пак — отметката се маха.</>,
                    ]
              }
              right={
                markedCount > 0 && !readOnly ? (
                  <span className="text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-full bg-brand-gold/15 text-brand-gold-dark">
                    {markedCount} отбеляза{markedCount === 1 ? "но" : "ни"}
                  </span>
                ) : undefined
              }
            />

            {/* Дейности (за всеки обект) */}
            <div className="space-y-1.5">
              <span className="text-[9px] font-black uppercase tracking-widest text-brand-dark/40">Дейности</span>
              <div className="flex flex-wrap gap-2">{activityChips.map(chip)}</div>
            </div>

            {/* Производство / обработка на месо */}
            {meat && meatChips.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <span className="text-[9px] font-black uppercase tracking-widest text-brand-green/70 flex items-center gap-1">
                  🥩 Производство и обработка на месо
                </span>
                <div className="flex flex-wrap gap-2">{meatChips.map(chip)}</div>
              </div>
            )}

            {/* Уреди от топлата точка */}
            {hotPoint && applianceChips.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <span className="text-[9px] font-black uppercase tracking-widest text-brand-gold/70 flex items-center gap-1">
                  <Flame className="h-3 w-3" /> Топла точка — използвани уреди
                </span>
                <div className="flex flex-wrap gap-2">{applianceChips.map(chip)}</div>
              </div>
            )}

            {hotPoint && hotAppliances.length === 0 && !readOnly && (
              <p className="text-[10px] text-brand-dark/40 leading-snug">
                Съвет: изберете кои уреди реално има в обекта от „Оборудване и персонал“ — списъкът тук и картите ще се
                съобразят автоматично.
              </p>
            )}
          </div>
        );
      })()}


      {/* Календар на месеца: статус по дни */}
      {!loading && (() => {
        const today = todayISO();
        const n = daysInMonth(month);
        return (
          <div data-tour="calendar" className="bg-white border border-brand-green/10 rounded-3xl p-5 shadow-md space-y-3">
            <PanelHeader
              icon={CalendarDays}
              title={`Календар — ${monthLabelBg(month)}`}
              description="Всеки ден показва дали дневниците са попълнени. Натиснете ден, за да го видите или допълните."
              howTo={[
                <>Зелено — всичко за деня е попълнено. Червено с число — колко неща липсват (задръжте мишката за списък).</>,
                <>Натиснете ден — „Днешен план“ и дневниците се превключват към него, за да го допълните със задна дата.</>,
                <>„Работна седмица“ — отбележете почивните дни. В тях не се изисква нищо и не се пращат напомняния.</>,
              ]}
              right={
                !readOnly && (
                  <div className="relative">
                    <button
                      onClick={() => setShowRestMenu((v) => !v)}
                      className="flex items-center gap-1 text-[9px] font-black uppercase tracking-wide px-2 py-1 rounded-lg border border-brand-green/15 text-brand-dark/50 hover:border-brand-gold hover:text-brand-green cursor-pointer"
                      title="Отбележете почивните дни на обекта"
                    >
                      <Settings className="h-3 w-3" /> Работна седмица
                    </button>
                    {showRestMenu && (
                      <>
                        <div className="fixed inset-0 z-10" onClick={() => setShowRestMenu(false)} />
                        <div className="absolute right-0 top-full mt-1.5 z-20 bg-white border border-brand-green/15 rounded-xl shadow-xl p-3 w-56 space-y-2">
                          <p className="text-[9px] font-black uppercase tracking-wide text-brand-dark/50">
                            Почивни дни на обекта
                          </p>
                          <p className="text-[9px] text-brand-dark/40 leading-snug">
                            Тези дни ще светят зелено в календара — без да е нужно нищо да се попълва.
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {WEEKDAY_DISPLAY_ORDER.map((idx) => {
                              const label = WEEKDAY_LABELS[idx];
                              const on = restDays.includes(idx);
                              return (
                                <button
                                  key={idx}
                                  onClick={() => toggleRestDay(idx)}
                                  className={`px-2.5 py-1.5 rounded-lg text-[10px] font-bold border cursor-pointer transition-colors ${
                                    on
                                      ? "bg-emerald-500 text-white border-emerald-500"
                                      : "bg-white text-brand-dark/55 border-brand-green/15 hover:border-brand-gold"
                                  }`}
                                >
                                  {label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                )
              }
            />
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[9px] font-bold text-brand-dark/50">
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-green-400" /> всичко попълнено</span>
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-emerald-500" /> почивен ден</span>
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-red-400" /> има непопълнено</span>
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-brand-light border border-brand-green/15" /> предстоящ ден</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {Array.from({ length: n }, (_, i) => {
                const day = i + 1;
                const iso = `${month}-${String(day).padStart(2, "0")}`;
                const isFuture = iso > today;
                const isRest = restDays.includes(weekdayOfISO(iso));
                const missing = isFuture || isRest ? [] : dayObligations(iso);
                const isSelected = iso === refDate;
                const tone = isFuture
                  ? "bg-brand-light/70 text-brand-dark/30 border-brand-green/10"
                  : isRest
                    ? "bg-emerald-100 text-emerald-700 border-emerald-300 hover:bg-emerald-200"
                    : missing.length === 0
                      ? "bg-green-100 text-green-700 border-green-300 hover:bg-green-200"
                      : "bg-red-100 text-red-600 border-red-300 hover:bg-red-200";
                return (
                  <button
                    key={iso}
                    onClick={() => setRefDate(iso)}
                    title={
                      isFuture
                        ? "Предстоящ ден"
                        : isRest
                          ? "Почивен ден — не се изисква нищо"
                          : missing.length === 0
                            ? "Всичко е попълнено ✓"
                            : `Непопълнено (${missing.length}):\n• ${missing.map((m) => m.text).join("\n• ")}`
                    }
                    className={`relative w-10 h-10 rounded-xl border text-[11px] font-black transition-colors cursor-pointer ${tone} ${
                      isSelected ? "ring-2 ring-brand-gold ring-offset-1 scale-105" : ""
                    } ${iso === today ? "underline underline-offset-2" : ""}`}
                  >
                    {day}
                    {!isFuture && missing.length > 0 && (
                      <span className="absolute -top-1 -right-1 min-w-[15px] h-[15px] px-0.5 rounded-full bg-red-500 text-white text-[8px] font-black flex items-center justify-center leading-none">
                        {missing.length}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            {!isRefToday && (
              <div className="flex flex-wrap items-center justify-between gap-2 bg-brand-gold/10 border border-brand-gold/30 rounded-xl px-4 py-2.5">
                <span className="text-[11px] font-bold text-brand-dark/75">
                  Работите по <span className="text-brand-green font-black">{dayLabel}</span> — напомнянията, отметките и
                  новите записи се отнасят за този ден.
                </span>
                <button
                  onClick={() => { setMonth(currentMonth()); setRefDate(todayISO()); }}
                  className="text-[9px] font-black uppercase px-3 py-1.5 rounded-lg bg-white border border-brand-green/15 hover:border-brand-gold text-brand-dark/70 cursor-pointer"
                >
                  ← Обратно към днес
                </button>
              </div>
            )}
          </div>
        );
      })()}

      {loading ? (
        <div className="flex items-center justify-center py-20 gap-3 text-brand-dark/40">
          <Loader2 className="h-5 w-5 animate-spin" />
          <span className="text-xs font-bold">Зареждане на дневниците…</span>
        </div>
      ) : openDef ? (
        /* ------------------ Отворен регистър ------------------ */
        <div ref={openedRef} className="scroll-mt-24 bg-white border border-brand-gold/40 p-6 rounded-3xl shadow-xl space-y-5 animate-fade-in ring-1 ring-brand-gold/20">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-brand-green/5 pb-4">
            <div className="flex items-start gap-3">
              <button
                onClick={() => setOpenId(null)}
                className="p-2 rounded-xl border border-brand-green/15 hover:border-brand-gold text-brand-dark/60 cursor-pointer bg-white mt-0.5"
                title="Назад към всички дневници"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <div>
                <h3 className="font-serif text-base font-bold text-brand-green">
                  {openDef.num}. {openDef.title}
                </h3>
                <span className="inline-block mt-1 text-[9px] font-black uppercase tracking-wider bg-brand-green/10 text-brand-green px-2 py-0.5 rounded-full">
                  {FREQUENCY_LABELS[openDef.frequency]}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {saveState[openDef.id] === "saving" && (
                <span className="text-[9px] font-bold text-brand-dark/40 flex items-center gap-1">
                  <Loader2 className="h-3 w-3 animate-spin" /> Запазване…
                </span>
              )}
              {saveState[openDef.id] === "saved" && (
                <span className="text-[9px] font-bold text-green-600 flex items-center gap-1">
                  <CheckCircle className="h-3 w-3" /> Запазено
                </span>
              )}
              <button
                onClick={() => printOne(openDef)}
                className="bg-brand-gold hover:bg-brand-gold-light text-brand-dark font-black text-[10px] uppercase px-4 py-2 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer border-0 shadow-md shadow-brand-gold/10"
              >
                <Printer className="h-3.5 w-3.5" />
                Печат
              </button>
            </div>
          </div>

          {/* Кога се попълва */}
          <div className="bg-brand-gold/10 border border-brand-gold/25 rounded-xl px-4 py-3 flex items-start gap-2.5">
            <Info className="h-4 w-4 text-brand-gold shrink-0 mt-0.5" />
            <p className="text-[11px] text-brand-dark/75 leading-relaxed">
              <span className="font-black uppercase text-[9px] tracking-wider text-brand-green block mb-0.5">
                Кога се попълва
              </span>
              {openDef.fillWhen}
            </p>
          </div>

          {/* Редактор */}
          {openDef.kind === "rows" && (
            <RowsEditor
              def={openDef}
              data={docs[openDef.id] || {}}
              onUpdate={makeUpdater(openDef.id)}
              readOnly={readOnly}
              employees={employees}
              dynamicOptions={dynamicOptions}
              refDate={refDate}
              dayLbl={dayLabel}
              autoDuner={autoDuner}
              autoPrework={autoPrework}
              autoFillActive={autoFillSettings[openDef.id] ?? false}
              onToggleAutoFill={(checked) => toggleAutoFillSetting(openDef.id, checked)}
              onSaveEquipment={onSaveEquipment}
            />
          )}
          {openDef.kind === "grid-days" && (
            <GridEditor
              def={openDef}
              data={docs[openDef.id] || {}}
              month={month}
              rowKeys={Array.from({ length: daysInMonth(month) }, (_, i) => String(i + 1))}
              rowHeader="Дата"
              onUpdate={makeUpdater(openDef.id)}
              readOnly={readOnly}
              dynamicOptions={dynamicOptions}
              selectedDay={refDay}
              selectedDate={refDate}
              dayLbl={dayLabel}
              canTick={refDate.startsWith(month) && refDate <= todayISO()}
              autoFillActive={autoFillSettings[openDef.id] ?? false}
              onToggleAutoFill={(checked) => toggleAutoFillSetting(openDef.id, checked)}
            />
          )}
          {openDef.kind === "grid-weeks" && (
            <GridEditor
              def={openDef}
              data={docs[openDef.id] || {}}
              month={month}
              rowKeys={ROMAN_WEEKS}
              rowHeader="Седмица"
              onUpdate={makeUpdater(openDef.id)}
              readOnly={readOnly}
              dynamicOptions={dynamicOptions}
              selectedDay={refDay}
              selectedDate={refDate}
              dayLbl={dayLabel}
              canTick={refDate.startsWith(month) && refDate <= todayISO()}
              autoFillActive={autoFillSettings[openDef.id] ?? false}
              onToggleAutoFill={(checked) => toggleAutoFillSetting(openDef.id, checked)}
            />
          )}
          {openDef.kind === "cleaning-checklist" && (
            <CleaningChecklistEditor
              key={`${openDef.id}-${month}`}
              data={docs[openDef.id] || {}}
              month={month}
              refDate={refDate}
              layout={cleaningLayout}
              template={cleaningTemplate}
              employees={employees.map((e) => e.name)}
              agentOptions={dynamicOptions.cleaningAgents}
              restDays={restDays}
              readOnly={readOnly}
              onUpdate={makeUpdater(openDef.id)}
              onSaveLayout={onSaveEquipment ? async (l) => { await onSaveEquipment({ cleaningLayout: l }); } : undefined}
              onSaveTemplate={onSaveEquipment ? async (t) => { await onSaveEquipment({ cleaningTemplate: t }); } : undefined}
              autoFillActive={autoFillSettings[openDef.id] ?? false}
              onToggleAutoFill={readOnly ? undefined : (checked) => toggleAutoFillSetting(openDef.id, checked)}
            />
          )}
          {openDef.kind === "weekly-hygiene" && (
            <WeeklyHygieneEditor
              key={`${openDef.id}-${month}`}
              email={!siteId || siteId === "main" ? email : ""}
              data={docs[openDef.id] || {}}
              month={month}
              refDate={refDate}
              layout={hygieneLayout}
              fridges={fridges}
              freezers={frozenUnits}
              restDays={restDays}
              readOnly={readOnly}
              onUpdate={makeUpdater(openDef.id)}
              onSaveLayout={onSaveEquipment ? async (l) => { await onSaveEquipment({ hygieneLayout: l }); } : undefined}
              autoFillActive={autoFillSettings[openDef.id] ?? false}
              onToggleAutoFill={readOnly ? undefined : (checked) => toggleAutoFillSetting(openDef.id, checked)}
            />
          )}
          {openDef.kind === "temp-units" && (
            <TempEditor
              data={docs[openDef.id] || {}}
              month={month}
              units={units}
              activeUnit={activeTempUnit}
              setActiveUnit={setActiveTempUnit}
              onUpdate={makeUpdater(openDef.id)}
              readOnly={readOnly}
              selectedDay={refDay}
              dayLbl={dayLabel}
              selIsToday={isRefToday}
              canMark={refDate.startsWith(month) && refDate <= todayISO()}
              autoFillActive={autoFillSettings[openDef.id] ?? false}
              onToggleAutoFill={(checked) => toggleAutoFillSetting(openDef.id, checked)}
            />
          )}
          {openDef.kind === "training" && (
            <TrainingEditor
              data={docs[openDef.id] || {}}
              month={month}
              onUpdate={makeUpdater(openDef.id)}
              readOnly={readOnly}
              employees={employees}
              firm={firm}
              topics={openDef.trainingTopics}
            />
          )}
          {openDef.kind === "survey" && (
            <SurveyEditor
              data={docs[openDef.id] || {}}
              month={month}
              onUpdate={makeUpdater(openDef.id)}
              readOnly={readOnly}
              employees={employees}
              groups={SAFETY_CULTURE_SURVEY}
              scaleMax={5}
              perEmployee={false}
            />
          )}
          {openDef.kind === "checklist3" && (
            <SurveyEditor
              data={docs[openDef.id] || {}}
              month={month}
              onUpdate={makeUpdater(openDef.id)}
              readOnly={readOnly}
              employees={employees}
              groups={SAFETY_CULTURE_CHECKLIST}
              scaleMax={3}
              perEmployee={true}
            />
          )}

          {/* Легенда / инструкции / корективни действия */}
          {(openDef.legend || openDef.instructions || openDef.corrective || openDef.infoPanels) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              {openDef.legend && (
                <details className="bg-brand-light/40 border border-brand-green/10 rounded-xl px-4 py-3">
                  <summary className="text-[10px] font-black uppercase text-brand-green cursor-pointer">Легенда</summary>
                  <ul className="mt-2 space-y-1 text-[11px] text-brand-dark/70 list-disc pl-4">
                    {openDef.legend.map((l, i) => (
                      <li key={i}>{l}</li>
                    ))}
                  </ul>
                </details>
              )}
              {openDef.instructions && (
                <details className="bg-brand-light/40 border border-brand-green/10 rounded-xl px-4 py-3">
                  <summary className="text-[10px] font-black uppercase text-brand-green cursor-pointer">
                    Инструкция за попълване
                  </summary>
                  <ul className="mt-2 space-y-1 text-[11px] text-brand-dark/70 list-disc pl-4">
                    {openDef.instructions.map((l, i) => (
                      <li key={i}>{l}</li>
                    ))}
                  </ul>
                </details>
              )}
              {openDef.corrective && (
                <details className="bg-brand-light/40 border border-brand-green/10 rounded-xl px-4 py-3">
                  <summary className="text-[10px] font-black uppercase text-brand-green cursor-pointer">
                    Корективни действия при несъответствие
                  </summary>
                  <ul className="mt-2 space-y-1 text-[11px] text-brand-dark/70 list-disc pl-4">
                    {openDef.corrective.map((l, i) => (
                      <li key={i}>{l}</li>
                    ))}
                  </ul>
                </details>
              )}
              {openDef.infoPanels?.map((p, i) => (
                <details key={i} className="bg-brand-light/40 border border-brand-green/10 rounded-xl px-4 py-3">
                  <summary className="text-[10px] font-black uppercase text-brand-green cursor-pointer">{p.title}</summary>
                  <ul className="mt-2 space-y-1 text-[11px] text-brand-dark/70 list-disc pl-4">
                    {p.items.map((it, j) => (
                      <li key={j}>{it}</li>
                    ))}
                  </ul>
                </details>
              ))}
              {openDef.id === "hygiene-daily" && (
                <details className="bg-brand-light/40 border border-brand-green/10 rounded-xl px-4 py-3 md:col-span-2">
                  <summary className="text-[10px] font-black uppercase text-brand-green cursor-pointer">
                    Обхват и честота на почистването и дезинфекцията
                  </summary>
                  <div className="overflow-x-auto mt-2">
                    <table className="w-full text-[10px] border-collapse">
                      <thead>
                        <tr className="text-left text-brand-green font-black uppercase text-[8px]">
                          <th className="p-1.5 border-b border-brand-green/10">Зона / оборудване</th>
                          <th className="p-1.5 border-b border-brand-green/10">Какво обхваща</th>
                          <th className="p-1.5 border-b border-brand-green/10">Честота</th>
                        </tr>
                      </thead>
                      <tbody>
                        {CLEANING_SCOPE.map((r, i) => (
                          <tr key={i} className="border-b border-brand-green/5 text-brand-dark/70 align-top">
                            <td className="p-1.5 font-bold">{r.zone}</td>
                            <td className="p-1.5">{r.what}</td>
                            <td className="p-1.5">{r.freq}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}
            </div>
          )}
        </div>
      ) : (
        /* ------------------ Списък с карти ------------------ */
        <div data-tour="cards" className="space-y-6">
          <div className="bg-white border border-brand-green/10 rounded-3xl px-5 py-4 shadow-md">
            <PanelHeader
              icon={FileText}
              title={`Всички дневници (${visibleRegisters.length})`}
              description="Тук е цялата папка на обекта. Ежедневните се попълват от „Днешен план“, а останалите — когато се случи нещо: доставка, обучение, проверка, нов договор."
              howTo={[
                <>Натиснете карта, за да я отворите. Всичко, което напишете, се записва само — няма бутон „Запази“.</>,
                <>Етикетът долу на всяка карта казва какво е състоянието: зелено — попълнено, червено — нещо липсва.</>,
                <>Горе вдясно на картата пише колко често се попълва — ежедневно, при доставка, седмично…</>,
                <>Вътре в картата има „Кога се попълва“ и „Инструкция за попълване“, ако не сте сигурни.</>,
              ]}
            />
          </div>
          {cardGroups.map((group) => (
            <div key={group.title} className="space-y-3">
              {cardGroups.length > 1 && (
                <div className="flex items-center gap-2.5 px-1">
                  {group.title.startsWith("Топла") ? (
                    <Flame className="h-4 w-4 text-brand-gold" />
                  ) : (
                    <ClipboardList className="h-4 w-4 text-brand-green/60" />
                  )}
                  <h3 className="text-[11px] font-black uppercase tracking-[0.15em] text-brand-dark/60">{group.title}</h3>
                  <div className="flex-1 h-px bg-brand-green/10" />
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {group.defs.map((def) => {
                  const Icon = REGISTER_ICONS[def.id] || FileText;
                  const status = registerStatus(def);
                  return (
                    <button
                      key={def.id}
                      onClick={() => setOpenId(def.id)}
                      className="text-left bg-white border border-brand-green/10 rounded-3xl p-5 shadow-md hover:shadow-xl hover:border-brand-gold/40 transition-all cursor-pointer group flex flex-col gap-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="p-2.5 bg-brand-green/10 text-brand-green rounded-2xl border border-brand-green/10 group-hover:scale-105 transition-transform">
                          <Icon className="h-5 w-5" />
                        </div>
                        <span className="text-[8px] font-black uppercase tracking-wider bg-brand-light text-brand-dark/50 px-2 py-1 rounded-full">
                          {FREQUENCY_LABELS[def.frequency]}
                        </span>
                      </div>
                      <div className="flex-1">
                        <h3 className="font-serif text-sm font-bold text-brand-green leading-snug">
                          {def.num}. {def.shortTitle}
                        </h3>
                        <p className="text-[10px] text-brand-dark/45 leading-snug mt-1 line-clamp-2">{def.fillWhen}</p>
                      </div>
                      <div className="flex items-center justify-between">
                        <span
                          className={`text-[9px] font-black uppercase px-2.5 py-1 rounded-full ${
                            status.tone === "ok"
                              ? "bg-green-100 text-green-700"
                              : status.tone === "due"
                                ? "bg-red-100 text-red-600"
                                : "bg-brand-light text-brand-dark/45"
                          }`}
                        >
                          {status.label}
                        </span>
                        <ChevronRight className="h-4 w-4 text-brand-dark/25 group-hover:text-brand-gold group-hover:translate-x-0.5 transition-all" />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {showTour && !readOnly && <RegistersTour steps={TOUR_STEPS} onClose={finishTour} />}

      {showSettings && !readOnly && (
        <EquipmentModal
          storages={storages}
          unitNorms={unitNorms}
          fridges={fridges}
          freezers={freezers}
          blastFreezers={blastFreezers}
          employees={employees}
          hotPoint={hotPoint}
          hotAppliances={hotAppliances}
          signature={signature}
          signatureMode={signatureMode}
          onSave={async (patch) => {
            await onSaveEquipment?.(patch);
          }}
          onClose={() => setShowSettings(false)}
        />
      )}
    </div>
    </SignatureContext.Provider>
  );
}
