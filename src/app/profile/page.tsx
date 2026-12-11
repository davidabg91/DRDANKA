"use client";

import { useState, useEffect, Fragment, useMemo, useRef } from "react";
import Link from "next/link";
import { useAuth, useDankaUsers, useCourses, useTrainings, useEnrollments, useMyEnrollments, useBookings, useMyBookings } from "@/lib/firebaseHooks";
import { auth, db, storage } from "@/lib/firebase";
import { signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut } from "firebase/auth";
import { doc, setDoc, getDoc, deleteDoc, updateDoc, deleteField, writeBatch, serverTimestamp } from "firebase/firestore";
import { isValidEik, normalizeEik } from "@/lib/eik";
import AdminPurchasesPanel from "@/components/admin/AdminPurchasesPanel";
import AdminReviewsPanel from "@/components/admin/AdminReviewsPanel";
import DeletedClientsLog from "@/components/admin/DeletedClientsLog";
import { useUnseenCount } from "@/components/admin/adminInbox";
import { ref as storageRef, uploadBytesResumable, getDownloadURL, deleteObject, getMetadata } from "firebase/storage";
import { BUSINESS_CATEGORIES, getSectorForNiche } from "@/data/businessCategories";
import { Course, CourseMaterialItem, findMatchingCourse } from "@/lib/courseTypes";
import { Training, Enrollment } from "@/lib/trainingTypes";
import { Booking, BookingStatus } from "@/lib/bookingTypes";
import { slugify, uniqueSlug } from "@/lib/slugify";
import { LIBRARY_MATERIALS, resolveBundleIds, expandWithBundleItems } from "@/data/library";
import { LIVE_COURSES } from "@/data/live-courses";
import { usePriceOverrides, setPriceOverride, resolvePrice } from "@/lib/priceOverrides";
import { useTypeOverrides, setTypeOverride, resolveType, MaterialType } from "@/lib/typeOverrides";
import { useVideoLinks, setVideoLink, toEmbedUrl } from "@/lib/videoLinks";
import RegistersTab from "@/components/registers/RegistersTab";
import AdminReminderComposer from "@/components/registers/AdminReminderComposer";
import PlanExtrasEditor from "@/components/registers/PlanExtrasEditor";
import PlanHelpButton from "@/components/PlanHelpButton";
import SitesBar, { type SiteFormData } from "@/components/registers/SitesBar";
import { MAIN_SITE_ID, sitesOf, siteCountOf, siteProfilePatch, newSiteId, withoutUndefined, type ExtraSite } from "@/lib/sites";
import type { HygieneRoom } from "@/components/registers/weeklyHygiene";
import type { CleaningTemplate } from "@/components/registers/cleaningChecklist";
import type { TempNormEntry } from "@/components/registers/tempUnits";
import BankTransferNotice from "@/components/BankTransferNotice";
import CardPayButton, { useCardPayments } from "@/components/CardPayButton";
import SubscriptionCardPay, { AutoRenewControl, syncAutoPay } from "@/components/SubscriptionCardPay";
import { BANK_DETAILS } from "@/lib/paymentInfo";
import { defaultHotPointForSector, isMeatShopNiche, STORE_REGISTER_IDS, REGISTER_BY_ID, registersForMeat, registersFor } from "@/data/storeRegisters";
import { PLANS, PLAN_BY_ID, PLAN_RANK, PlanId, effectivePlan, planFeeEur, formatEur, EXTRA_SITE_DISCOUNT, planHasChat, planHasExtras, isExtraRegister, addMonthsISO, LEGACY_PLAN, planDelta } from "@/lib/plans";

import { 
  User, 
  Building, 
  Calendar, 
  Printer, 
  Download, 
  CheckCircle, 
  AlertTriangle, 
  BookOpen, 
  Bell, 
  Clock, 
  Plus, 
  Trash2, 
  Settings, 
  LogOut, 
  Lock, 
  FileText, 
  Check, 
  Activity, 
  FileCheck, 
  Gift,
  Award,
  Star,
  ChevronRight,
  ShieldAlert,
  ShieldCheck,
  CreditCard,
  Loader2,
  Video,
  ExternalLink,
  Copy,
  Upload,
  MessageSquare,
  Send,
  Users,
  Search,
  PlusCircle,
  Eye,
  XCircle,
  X,
  Paperclip,
  List,
  Landmark,
  HardDrive,
  Wifi,
  Database,
  Edit,
  ArrowUp,
  ArrowDown,
  Layers,
  Film,
  FilePlus,
  UserCheck,
  ShoppingBag
} from "lucide-react";
import PasswordInput from "@/components/PasswordInput";

export interface AssignedMaterial {
  id: string;
  title: string;
  content: string;
  type: 'document' | 'test';
  assignedAt: string;
  /** ISO timestamp when the client marked the material as read / submitted the test.
   *  Required for HACCP audit trail — proves the client acknowledged the document. */
  completedAt?: string;
  questions?: Array<{
    id: string;
    text: string;
    options: string[];
    correctIdx: number;
  }>;
  userAnswers?: number[];
  score?: number; // percentage
  status: 'pending' | 'completed';
  fileUrl?: string;
  fileName?: string;
}

export interface Message {
  id: string;
  sender: 'user' | 'admin';
  text: string;
  sentAt: string;
}

export interface DankaUser {
  email: string;
  /** @deprecated Firebase Auth manages passwords — never write this to Firestore. Kept optional only for legacy localStorage seed compatibility. */
  password?: string;
  /** Business name. Empty string for bookstore-only buyers (no business profile). */
  firmName: string;
  eik: string;
  contact: string;
  phone: string;
  sector?: string;
  niche: string;
  desc: string;
  address: string;
  manager: string;
  status: 'pending' | 'approved' | 'expired';
  /**
   * Business subscription status. Separate from `status` (which gates login).
   *   - 'none'              — bookstore-only buyer, no subscription
   *   - 'pending'           — applied for subscription, awaiting admin approval
   *   - 'awaiting_payment'  — admin approved & set a fee; user must pay before access
   *   - 'approved'          — full subscriber, all tabs unlocked
   *   - 'expired'           — subscription lapsed
   * Missing on legacy docs → treat as 'approved' so existing clients keep access.
   */
  subscriptionStatus?: 'none' | 'pending' | 'awaiting_payment' | 'approved' | 'expired' | 'trial';
  trialStartedAt?: string;
  /** Epoch ms of trial start — checked by firestore.rules against request.time. */
  trialStartedAtMs?: number;
  /** Subscription fee in EUR set by admin upon approval. 0 = paid offline (cash). */
  subscriptionFeeEur?: number;
  /** ISO timestamp when subscription was actually paid (online or marked-cash). */
  subscriptionPaidAt?: string;
  /** ISO date (YYYY-MM-DD) when the subscription expires. Admin-managed. */
  expiresAt?: string;
  /** Активният абонаментен план (само админ го сменя). Липсва при стари клиенти → VIP. */
  plan?: PlanId;
  /** План, заявен от клиента и чакащ потвърждение на плащането. */
  requestedPlan?: PlanId;
  /** Автоматичното месечно плащане с карта (пише ги само сървърът — subscriptionPayments.ts). */
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  /** true = следващият месец се таксува автоматично от картата. */
  autoRenew?: boolean;
  /** ISO timestamp на заявката за план. */
  planRequestedAt?: string;
  /** Допълнителни записи („Професионал"/VIP), избрани ръчно от д-р Николова. Липсва → всички приложими. */
  extraRegisters?: string[];
  role: 'user' | 'admin';
  /** Course ids the user has paid for and may read. */
  purchasedCourseIds?: string[];
  assignedDocs: AssignedMaterial[];
  messages: Message[];
  customFridges?: string[];
  /** Freezers (≤ −18°C) — separate from fridges (0…+4°C) for the temperature check-lists. */
  customFreezers?: string[];
  /** Шокови камери за бързо замразяване (норма по подразбиране −40…−20°C). */
  customBlastFreezers?: string[];
  /** Складови помещения в температурните чек-листове (норма по подразбиране 0…+25°C). */
  customStorages?: string[];
  /** Собствени температурни граници по съоръжение (масив — презаписва се изцяло; вж. registers/tempUnits.ts). */
  unitNorms?: TempNormEntry[];
  /** Staff list used across the self-control registers (staff hygiene card, health books, trainings, workwear). */
  customEmployees?: { name: string; role: string }[];
  /** Обектът има топла точка (скара, фритюрник, дюнер…) — включва допълнителните контролни карти.
   *  Missing → derived from the business sector (ЗОХ / МТХ default to true). */
  hasHotPoint?: boolean;
  /** Уредите от топлата точка в обекта (ids от HOT_APPLIANCES) — филтрират картите и дневните напомняния. */
  hotAppliances?: string[];
  /** Почивни дни от седмицата на обекта (0=нед…6=съб, JS Date.getDay()). Тези дни в календара светят зелено без да е нужно нищо да се попълва. */
  restDays?: number[];
  /** Обиколката на дневниците е показана веднъж — не се повтаря. */
  registersTourSeen?: boolean;
  /** Вечерни имейл напомняния за дневниците (липсва = включени). */
  emailReminders?: boolean;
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
  /** Помещенията и оборудването за седмичния чек-лист „Хигиена на обекта" (№34). */
  hygieneLayout?: HygieneRoom[];
  /** Помещенията и обектите за чек-листа „Почистване, измиване и дезинфекция" (№48). */
  cleaningLayout?: HygieneRoom[];
  /** Образец за автоматично попълване на №48 (препарат/извършил/подпис по обект). */
  cleaningTemplate?: CleaningTemplate;
  autoCleaningChecklist?: boolean;
  /** Нарисуван електронен подпис (PNG data URL) за автоматично попълване в картите/документите. */
  signature?: string;
  /** Как да се подписва обектът: "draw" — с електронния подпис; "manual" — на ръка след печат. */
  signatureMode?: "draw" | "manual";
  /** Име на основния обект, когато фирмата има няколко (по подразбиране „Основен обект"). */
  siteName?: string;
  /** Допълнителните обекти на фирмата — всеки със свои дневници (вж. src/lib/sites.ts). */
  sites?: ExtraSite[];
}

// Mock templates for HACCP/DHP document generator
const DOCUMENT_TEMPLATES = {
  dhp: {
    title: "Система за самоконтрол (Добри Хигиенни Практики)",
    content: (firm: any) => `
РЕПУБЛИКА БЪЛГАРИЯ
ОБЕКТ: ${firm.name || "[Име на Фирма]"}
АДРЕС НА ОБЕКТА: ${firm.address || "[Адрес на Обекта]"}
УПРАВИТЕЛ: ${firm.manager || "[Име на Управител]"}
ЕИК: ${firm.eik || "[Булстат / ЕИК]"}

ДОБРИ ХИГИЕННИ И ПРОИЗВОДСТВЕНИ ПРАКТИКИ (ДХП / ДПП)
(съгласно изискванията на чл. 17 от Закона за храните)

1. ЛИЧНА ХИГИЕНА НА ПЕРСОНАЛА
Всички лица, работещи в обекта, преминават задължителен медицински преглед и притежават лична здравна книжка. Преди започване на работа персоналът облича чисто работно облекло, измива и дезинфекцира ръцете си.
2. ВХОДЯЩ КОНТРОЛ НА СУРОВИНИ
Хранителните стоки се приемат само от регистрирани по Закона за храните доставчици. За всяка доставка се проверява: партиден номер, срок на годност, температура на съхранение при транспорта и състояние на опаковката. Данните се записват в Дневника за входящ контрол.
3. СЪХРАНЕНИЕ НА ХРАНИТЕ
Храните се съхраняват при хладилни условия съобразно указанията на производителя (за бързоразвалящи се храни) или при стайна температура в сухи складове. Отчитането на хладилните температури се извършва двукратно (сутрин и вечер) в Дневника за температурния режим.
4. ПОЧИСТВАНЕ И ДЕЗИНФЕКЦИЯ
Обектът се почиства ежедневно по утвърден график с разрешени от МЗ дезинфекционни препарати. Резултатите се вписват ежедневно в Дневника по дезинфекционния режим.
    `
  },
  pest: {
    title: "Програма за мониторинг на вредители (ДДД)",
    content: (firm: any) => `
РЕПУБЛИКА БЪЛГАРИЯ
ОБЕКТ: ${firm.name || "[Име на Фирма]"}
АДРЕС НА ОБЕКТА: ${firm.address || "[Адрес на Обекта]"}
УПРАВИТЕЛ: ${firm.manager || "[Име на Управител]"}
ЕИК: ${firm.eik || "[Булстат / ЕИК]"}

ИНСТРУКЦИЯ И ПРОГРАМА ЗА ДЕЗИНСЕКЦИЯ И ДЕРАТИЗАЦИЯ (ДДД)

1. ЦЕЛ
Програмата цели предотвратяване на проникването и развитието на вредители (гризачи, насекоми) в помещенията на обекта, които могат да доведат до механично или микробиологично замърсяване на храните.
2. ОРГАНИЗАЦИЯ НА ТРЕТИРАНИЯТА
Обектът има сключен договор с лицензирана ДДД фирма. Обработките срещу вредители се извършват по график (поне веднъж месечно) или извънредно при сигнал.
3. МЕРКИ ЗА ЗАЩИТА
Всички отвори, прозорци и вентилационни канали са защитени с мрежи. Хранителните отпадъци се съхраняват в затворени контейнери с капаци и се извозват ежедневно. Преди всяка ДДД обработка хранителните продукти се покриват или прибират в хладилни съоръжения.
    `
  },
  allergens: {
    title: "Процедура за управление на алергени и етикетиране",
    content: (firm: any) => `
РЕПУБЛИКА БЪЛГАРИЯ
ОБЕКТ: ${firm.name || "[Име на Фирма]"}
АДРЕС НА ОБЕКТА: ${firm.address || "[Адрес на Обекта]"}
УПРАВИТЕЛ: ${firm.manager || "[Име на Управител]"}
ЕИК: ${firm.eik || "[Булстат / ЕИК]"}

ПРОЦЕДУРА ЗА УПРАВЛЕНИЕ НА АЛЕРГЕНИТЕ И ЕТИКЕТИРАНЕТО
(съгласно Регламент (ЕС) № 1169/2011)

1. ИДЕНТИФИЦИРАНЕ НА АЛЕРГЕНИ
При входящия контрол на суровини се следи за съдържанието на някои от 14-те основни алергена (глутен, мляко, яйца, ядки, фъстъци, соя, риба, целина, горчица, сусам, серен диоксид, ракообразни, мекотели, лупина).
2. ПРЕДОТВРАТЯВАНЕ НА КРЪСТОСАНО ЗАМЪРСЯВАНЕ
При подготовка на храните се използват отделни дъски за рязане, прибори и посуда за ястия, декларирани като „без съдържание на алергени“. Плотовете се измиват основно след обработка на глутенови или ядкови съставки.
3. ИНФОРМИРАНЕ НА КЛИЕНТИТЕ
Обектът излага Писмена Легенда за алергените на достъпно за клиентите място или в менюто с храните. Всеки персонал е обучен да отговаря на запитвания на клиенти с алергии.
    `
  },
  haccp: {
    title: "Система НАССР (Критични Контролни Точки)",
    content: (firm: any) => `
РЕПУБЛИКА БЪЛГАРИЯ
ОБЕКТ: ${firm.name || "[Име на Фирма]"}
АДРЕС НА ОБЕКТА: ${firm.address || "[Адрес на Обекта]"}
УПРАВИТЕЛ: ${firm.manager || "[Име на Управител]"}
ЕИК: ${firm.eik || "[Булстат / ЕИК]"}

СИСТЕМА ЗА АНАЛИЗ НА ОПАСНОСТИТЕ И КРИТИЧНИ КОНТРОЛНИ ТОЧКИ (НАССР)

1. КРИТИЧНИ КОНТРОЛНИ ТОЧКИ (ККТ)
В съответствие с технологичния процес са идентифицирани следните ККТ:
- ККТ 1: Приемане (Входящ контрол) и Съхранение на охладени/замразени животински суровини. Критична граница: Температура на охладени храни ≤ 4°C, замразени ≤ -18°C.
- ККТ 2: Термична обработка (Cooking). Критична граница: Вътрешна температура на продукта в центъра ≥ 75°C.
2. МОНИТОРИНГ И КОРЕКТИВНИ ДЕЙСТВИЯ
Отговорните служители извършват измервания на всяка критична точка. При превишаване на температурата:
- Доставката се отказва при входящ контрол.
- При термична обработка – времето на печене се удължава до достигане на нормата.
    `
  }
};

export default function ProfilePage() {
  // Authentication states
  const { user: firebaseUser, loading: authLoading } = useAuth();
  const { users: firebaseUsers, loading: usersLoading, setFullUser, updateUser, sendPasswordReset } = useDankaUsers();
  const { enrollments: allEnrollments } = useEnrollments();
  const { bookings: allBookings } = useBookings();
  const [bookingSearchQuery, setBookingSearchQuery] = useState("");
  const [bookingStatusFilter, setBookingStatusFilter] = useState<string>("all");
  // Admin-created courses stored in Firestore /courses (self-service bookstore).
  // publishedOnly=false so drafts/hidden courses are visible in the admin list.
  const { courses: dbCourses } = useCourses(false);
  const { trainings: dbTrainings } = useTrainings(false);
  const { overrides: priceOverrides } = usePriceOverrides();
  const { overrides: typeOverrides } = useTypeOverrides();

  // Catalogs are curated in /src/data/ and merged with Firestore overrides:
  // Admin can hide or delete items, which persists in Firestore and updates in real-time.
  const allCourses: Course[] = useMemo(() => {
    const map = new Map<string, Course>();
    LIBRARY_MATERIALS.forEach(m => {
      map.set(m.slug, {
        id: m.slug,
        slug: m.slug,
        title: m.title,
        description: m.tagline,
        priceEur: m.priceEur,
        type: m.type === "pdf" ? "pdf" : "link",
        coverImageUrl: m.card.cover,
        fileSizeMb: 0,
        filePath: "",
        externalUrl: m.contentUrl,
        published: true,
        createdAt: "",
        updatedAt: "",
      });
    });

    dbCourses.forEach(dc => {
      const matchInMap = findMatchingCourse(dc, Array.from(map.values()));
      if (matchInMap) {
        const key = matchInMap.slug || matchInMap.id;
        map.set(key, { ...matchInMap, ...dc, id: dc.id || matchInMap.id, slug: matchInMap.slug || dc.slug });
      } else {
        map.set(dc.slug || dc.id, dc);
      }
    });

    return Array.from(map.values()).filter(c => !c.deleted);
  }, [dbCourses]);

  // Only standalone custom courses (not already part of the static LIBRARY_MATERIALS catalog)
  const customCoursesOnly: Course[] = useMemo(() => {
    return dbCourses.filter(dc => !LIBRARY_MATERIALS.some(m =>
      m.slug === dc.slug ||
      m.slug === dc.id ||
      m.title.toLowerCase().trim() === (dc.title || "").toLowerCase().trim()
    ));
  }, [dbCourses]);

  const allTrainings: Training[] = useMemo(() => {
    const map = new Map<string, Training>();
    LIVE_COURSES.forEach(c => {
      map.set(c.slug, {
        id: c.slug,
        slug: c.slug,
        title: c.title,
        shortDesc: c.tagline,
        bullets: [],
        priceEur: c.priceEur,
        type: c.platform === "zoom" ? "zoom" : "zoom", // unify to closest legacy enum
        coverImageUrl: c.card.cover,
        hasCertificate: c.hasCertificate,
        published: true,
        createdAt: "",
        updatedAt: "",
      });
    });

    dbTrainings.forEach(dt => {
      const key = dt.slug || dt.id;
      const existing = map.get(key);
      if (existing) {
        map.set(key, { ...existing, ...dt });
      } else {
        map.set(dt.id, dt);
      }
    });

    return Array.from(map.values()).filter(t => !t.deleted);
  }, [dbTrainings]);
  /** Local edit buffer per slug while admin types a new price (string for the input). */
  const [priceDraft, setPriceDraft] = useState<Record<string, string>>({});
  const ADMIN_EMAIL = "d.nikolova.haccp@gmail.com";

  const saveUsers = (newUsers: DankaUser[]) => {
    setUsersList(newUsers);
    // Sync only the fields that actually changed for each user. Sending the
    // full document via setDoc was rejected by the Firestore rules when local
    // state had drifted from the server (e.g. status mismatch). updateDoc only
    // touches the fields we pass — leaves role/status alone unless changed.
    newUsers.forEach(nu => {
      const oldUser = usersList.find(ou => ou.email === nu.email);
      if (!oldUser) {
        // New user — must use setDoc (create). setFullUser strips password.
        setFullUser(nu.email, nu);
        return;
      }
      const diff: Partial<DankaUser> = {};
      (Object.keys(nu) as Array<keyof DankaUser>).forEach((k) => {
        if (k === "password") return; // never persist
        if (JSON.stringify((oldUser as any)[k]) !== JSON.stringify((nu as any)[k])) {
          (diff as any)[k] = (nu as any)[k];
        }
      });
      if (Object.keys(diff).length > 0) {
        updateUser(nu.email, diff);
      }
    });
  };

  useEffect(() => {
    if (!usersLoading && firebaseUsers.length > 0) {
      setUsersList(firebaseUsers);
    }
  }, [firebaseUsers, usersLoading]);


  // Auto-create admin Firestore doc on first admin login (no plaintext password).
  useEffect(() => {
    if (authLoading || usersLoading || !firebaseUser) return;
    if (firebaseUser.email !== ADMIN_EMAIL) return;
    const adminInDb = firebaseUsers.find(u => u.email === ADMIN_EMAIL);
    if (adminInDb) return;
    setFullUser(ADMIN_EMAIL, {
      email: ADMIN_EMAIL,
      firmName: "БАБХ Спокойствие",
      eik: "123456789",
      contact: "д-р Данка Николова",
      phone: "0888888888",
      niche: "Консултации",
      desc: "Администратор на системата",
      address: "гр. София, ул. БАБХ 1",
      manager: "д-р Данка Николова",
      status: "approved",
      role: "admin",
      assignedDocs: [],
      messages: []
    });
  }, [authLoading, usersLoading, firebaseUser, firebaseUsers]);

  // Веднъж на вход: сървърът довършва отключването на платеното с карта,
  // ако плащането е минало преди профилът да съществува (напр. като гост),
  // и възстановява изтрит профил, на който е останал входът.
  const accessSyncedFor = useRef("");
  useEffect(() => {
    if (!firebaseUser || usersLoading || accessSyncedFor.current === firebaseUser.uid) return;
    accessSyncedFor.current = firebaseUser.uid;
    firebaseUser
      .getIdToken()
      .then((token) => fetch("/api/pay/sync-access", { method: "POST", headers: { Authorization: `Bearer ${token}` } }))
      .catch(() => null);
  }, [firebaseUser, usersLoading]);

  useEffect(() => {
    if (!authLoading) {
      if (firebaseUser) {
        setIsLoggedIn(true);
        setCurrentUserEmail((firebaseUser.email || "").toLowerCase());

        if ((firebaseUser.email || "").toLowerCase() === ADMIN_EMAIL.toLowerCase()) {
          setUserRole("admin");
        } else {
          const matchedUser = firebaseUsers.find(u => u.email.toLowerCase() === (firebaseUser.email || "").toLowerCase());
          if (matchedUser) {
            setUserRole(matchedUser.role);
            setFirmInfo({
              name: matchedUser.firmName,
              eik: matchedUser.eik,
              address: matchedUser.address,
              manager: matchedUser.manager,
              niche: matchedUser.niche
            });
          }
        }
      } else {
        setIsLoggedIn(false);
        setCurrentUserEmail("");
        setUserRole("user");
      }
    }
  }, [firebaseUser, authLoading, firebaseUsers]);

  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authMode, setAuthMode] = useState<"login" | "register">("login");

  // Interactive Showcase states
  const [showcaseTab, setShowcaseTab] = useState<"logbooks" | "haccp" | "audit" | "tests">("logbooks");
  const [mockDeliveryStatus, setMockDeliveryStatus] = useState<"pending" | "approved" | "rejected">("pending");
  const [mockTempAm, setMockTempAm] = useState("4.2");
  const [mockTempPm, setMockTempPm] = useState("3.8");
  const [mockTestSelected, setMockTestSelected] = useState<number | null>(null);
  const [mockTestSubmitted, setMockTestSubmitted] = useState(false);

  const [regEmail, setRegEmail] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [regConfirmPassword, setRegConfirmPassword] = useState("");

  // Multi-user & Admin state variables
  const [currentUserEmail, setCurrentUserEmail] = useState("");
  // The signed-in buyer's own purchase requests (awaiting payment / unlocked).
  const { enrollments: myEnrollments } = useMyEnrollments(currentUserEmail);
  // Which awaiting-payment package's bank-transfer details are open in a modal.
  const [payEnrollment, setPayEnrollment] = useState<Enrollment | null>(null);
  const cardPayments = useCardPayments();
  // Draft external video URL per material slug while admin edits it inline.
  const [videoLinkDraft, setVideoLinkDraft] = useState<Record<string, string>>({});
  // Which purchased video (external link) the buyer is watching in a modal.
  const [watchLinkSlug, setWatchLinkSlug] = useState<string | null>(null);
  const [userRole, setUserRole] = useState<"user" | "admin">("user");
  const [usersList, setUsersList] = useState<DankaUser[]>([]);
  // Скритите видео линкове: админът вижда всички, клиентът — само на купените пакети.
  const { links: videoLinks } = useVideoLinks(
    userRole === "admin",
    usersList.find(u => u.email.toLowerCase() === currentUserEmail.toLowerCase())?.purchasedCourseIds ?? [],
  );
  const [activeAdminTab, setActiveAdminTab] = useState<"candidates" | "bookings" | "users" | "materials" | "courses" | "trainings" | "enrollments" | "purchases" | "reviews" | "messages" | "logs">("candidates");

  const [lastSeenEnrollmentsAt, setLastSeenEnrollmentsAt] = useState<number>(() => {
    if (typeof window === "undefined") return 0;
    const saved = localStorage.getItem("danka_seen_enrollments_at");
    return saved ? parseInt(saved, 10) : 0;
  });

  // Admin notification counts — surfaced as badges on the sidebar tabs so the
  // admin sees where action is pending without opening each tab.
  const pendingCandidatesCount = usersList.filter(u =>
    u.role === "user" && (u.status === "pending" || u.subscriptionStatus === "pending")
  ).length;

  // Merge bookings & inquiries from both allBookings collection and allEnrollments (consultation & offer kinds)
  const combinedConsultationBookings: Booking[] = [
    ...allBookings,
    ...allEnrollments
      .filter(
        (e) =>
          e.packageKind === "consultation" ||
          e.trainingType === "consultation" ||
          e.id.startsWith("booking_") ||
          e.id.startsWith("consultation_") ||
          e.id.startsWith("offer_") ||
          e.id.startsWith("enroll_offer_") ||
          e.trainingId === "offer-inquiry" ||
          e.trainingId?.startsWith("consultation") ||
          e.trainingId === "free-intro" ||
          e.trainingId === "basic" ||
          e.trainingId === "startup" ||
          e.trainingId === "audit"
      )
      .map((e) => ({
        id: e.id,
        name: e.fullName || "Клиент",
        phone: e.phone || "",
        email: e.email || "",
        note: e.note || "",
        packageId: e.trainingId || "consultation",
        packageName: e.trainingTitle || "Онлайн консултация",
        duration: e.duration || "30 минути",
        price: e.priceEur && e.priceEur > 0 ? `${e.priceEur} €` : "По запитване",
        priceEur: e.priceEur || 0,
        date: e.date || (e.createdAt ? e.createdAt.split("T")[0] : ""),
        time: e.time || "За връзка",
        mode: "consultation" as const,
        status: (e.status === "awaiting_payment" ? "pending" : (e.status as BookingStatus)) || "pending",
        createdAt: e.createdAt || new Date().toISOString(),
      })),
  ]
    .filter(
      (item, index, self) =>
        index ===
        self.findIndex(
          (t) =>
            t.id === item.id ||
            (t.email === item.email &&
              t.date === item.date &&
              t.time === item.time &&
              Math.abs(new Date(t.createdAt).getTime() - new Date(item.createdAt).getTime()) < 60000)
        )
    )
    .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));

  const pendingBookingsCount = combinedConsultationBookings.filter(
    (b) => b.status === "pending" || (b.status as any) === "awaiting_payment"
  ).length;

  // Невидени покупки с карта и нови оценки — баджове в админ менюто.
  const unseenPurchases = useUnseenCount("purchases", userRole === "admin");
  const unseenReviews = useUnseenCount("reviews", userRole === "admin");
  const pendingEnrollmentsCount = allEnrollments
    .filter((e) => e.packageKind !== "consultation" && e.trainingType !== "consultation")
    .filter((e) => {
      if (e.status !== "awaiting_payment") return false;
      if (!e.createdAt) return true;
      return new Date(e.createdAt).getTime() > lastSeenEnrollmentsAt;
    }).length;

  // Specialized trainings admin state
  const [trainingDraftTitle, setTrainingDraftTitle] = useState("");
  const [trainingDraftShort, setTrainingDraftShort] = useState("");
  const [trainingDraftLongDesc, setTrainingDraftLongDesc] = useState("");
  const [trainingDraftPrice, setTrainingDraftPrice] = useState("");
  const [trainingDraftType, setTrainingDraftType] = useState<"video" | "zoom">("video");
  const [trainingDraftVideoUrl, setTrainingDraftVideoUrl] = useState("");
  const [trainingDraftBullets, setTrainingDraftBullets] = useState("");
  const [trainingDraftHasCertificate, setTrainingDraftHasCertificate] = useState(true);
  const [trainingDraftCover, setTrainingDraftCover] = useState<File | null>(null);
  const [trainingUploadProgress, setTrainingUploadProgress] = useState<number | null>(null);
  const [trainingsViewMode, setTrainingsViewMode] = useState<"manage" | "enrollments">("manage");
  const [enrollmentSearchQuery, setEnrollmentSearchQuery] = useState("");

  // Bookstore courses admin state
  const [editingCourseId, setEditingCourseId] = useState<string | null>(null);
  const [courseDraftTitle, setCourseDraftTitle] = useState("");
  const [courseDraftDesc, setCourseDraftDesc] = useState("");
  const [courseDraftLongDesc, setCourseDraftLongDesc] = useState("");
  const [courseDraftPrice, setCourseDraftPrice] = useState("");
  const [courseDraftMode, setCourseDraftMode] = useState<"multi" | "single">("multi");
  const [courseDraftType, setCourseDraftType] = useState<"pdf" | "video" | "link">("pdf");
  const [courseDraftPdf, setCourseDraftPdf] = useState<File | null>(null);
  const [courseDraftExternalUrl, setCourseDraftExternalUrl] = useState("");
  const [courseDraftCover, setCourseDraftCover] = useState<File | null>(null);
  const [courseDraftCoverUrl, setCourseDraftCoverUrl] = useState("");
  const [courseDraftItems, setCourseDraftItems] = useState<Array<{
    id: string;
    title: string;
    type: "video" | "pdf" | "link";
    file?: File | null;
    filePath?: string;
    fileSizeMb?: number;
    externalUrl?: string;
    duration?: string;
    order: number;
  }>>([]);
  const [courseUploadProgress, setCourseUploadProgress] = useState<number | null>(null);
  const [courseUploadStatusText, setCourseUploadStatusText] = useState<string>("");
  const [courseGrantEmail, setCourseGrantEmail] = useState("");
  const [courseGrantTargetId, setCourseGrantTargetId] = useState("");
  const [expandedCourseBuyers, setExpandedCourseBuyers] = useState<string | null>(null);
  const [libraryUploadProgress, setLibraryUploadProgress] = useState<Record<string, number | null>>({});
  const [libraryPdfExists, setLibraryPdfExists] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (userRole !== "admin") return;
    LIBRARY_MATERIALS.forEach(async (m) => {
      const isVid = resolveType(m.slug, typeOverrides, (m.type === "video" ? "video" : "pdf") as MaterialType) === "video";
      const primaryFile = isVid ? "file.mp4" : "file.pdf";
      const secondaryFile = isVid ? "file.pdf" : "file.mp4";
      try {
        await getMetadata(storageRef(storage, `library/${m.slug}/${primaryFile}`));
        setLibraryPdfExists(prev => ({ ...prev, [m.slug]: true }));
      } catch {
        try {
          await getMetadata(storageRef(storage, `library/${m.slug}/${secondaryFile}`));
          setLibraryPdfExists(prev => ({ ...prev, [m.slug]: true }));
        } catch {
          setLibraryPdfExists(prev => ({ ...prev, [m.slug]: false }));
        }
      }
    });
  }, [userRole, storage, typeOverrides]);

  // Admin Materials form states
  const [materialType, setMaterialType] = useState<"document" | "test">("document");
  const [newMaterialTitle, setNewMaterialTitle] = useState("");
  const [newMaterialContent, setNewMaterialContent] = useState("");
  const [newMaterialTarget, setNewMaterialTarget] = useState("all");
  const [newTestQuestions, setNewTestQuestions] = useState<Array<{ id: string; text: string; options: string[]; correctIdx: number }>>([]);
  const [assignedFile, setAssignedFile] = useState<File | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  
  // Draft Question builder states
  const [draftQuestionText, setDraftQuestionText] = useState("");
  const [draftQuestionOpt1, setDraftQuestionOpt1] = useState("");
  const [draftQuestionOpt2, setDraftQuestionOpt2] = useState("");
  const [draftQuestionOpt3, setDraftQuestionOpt3] = useState("");
  const [draftQuestionCorrect, setDraftQuestionCorrect] = useState(0);

  // Admin Chat state
  const [adminActiveChatEmail, setAdminActiveChatEmail] = useState("");
  const [adminChatMessageText, setAdminChatMessageText] = useState("");

  // Admin Registers Auditor state — selected client whose registers are shown read-only.
  const [auditUserEmail, setAuditUserEmail] = useState("");

  // Admin User search/filter state
  const [usersSearchQuery, setUsersSearchQuery] = useState("");

  // Broadcast (admin → all approved clients) state
  const [broadcastText, setBroadcastText] = useState("");

  // User assigned materials states
  const [activeAssignedMaterial, setActiveAssignedMaterial] = useState<AssignedMaterial | null>(null);
  const [userTestAnswers, setUserTestAnswers] = useState<number[]>([]);
  const [userChatMessageText, setUserChatMessageText] = useState("");

  // Application form states (now merged with registration)
  const [applyFirmName, setApplyFirmName] = useState("");
  const [applyEik, setApplyEik] = useState("");
  const [applyContact, setApplyContact] = useState("");
  const [applyPhone, setApplyPhone] = useState("");
  const [applySector, setApplySector] = useState("Заведения за обществено хранене (ЗОХ)");
  const [applyNiche, setApplyNiche] = useState("Ресторанти");
  const [applyDesc, setApplyDesc] = useState("");
  const [applyAddress, setApplyAddress] = useState("");
  const [applySuccess, setApplySuccess] = useState(false);

  // Logged-in apply-for-subscription modal (bookstore-only buyers wanting full plan)
  const [subApplyOpen, setSubApplyOpen] = useState(false);

  // Admin: "set fee" modal that opens when approving a candidate
  const [feeModalEmail, setFeeModalEmail] = useState<string | null>(null);
  const [feeModalAmount, setFeeModalAmount] = useState("");
  const [feeModalPlan, setFeeModalPlan] = useState<PlanId>("standard");

  // Client: package selection confirm + success modals
  const [pkgConfirmModal, setPkgConfirmModal] = useState<{ planId: PlanId; name: string; fee: number } | null>(null);
  const [pkgSuccessModal, setPkgSuccessModal] = useState<{ name: string; fee: number } | null>(null);

  // Client: subscription payment test-checkout modal
  const [subPayOpen, setSubPayOpen] = useState(false);
  const [subPayStatus, setSubPayStatus] = useState<"idle" | "processing" | "success" | "error">("idle");
  const [subPayError, setSubPayError] = useState("");

  // Approval flow states
  const [isPendingApproval, setIsPendingApproval] = useState(false);
  const [pendingEmail, setPendingEmail] = useState("");
  const [pendingFirmName, setPendingFirmName] = useState("");

  // User details states
  const [firmInfo, setFirmInfo] = useState({
    name: "",
    eik: "",
    address: "",
    manager: "",
    niche: "Заведение за хранене" // Default niche
  });

  // Navigation tabs in profile
  const [activeTab, setActiveTab] = useState("logs"); // logs, haccp, assigned, courses, chat, tools, settings
  // /profile?tab=courses — след плащане за live курс клиентът идва направо в „Моите обучения“.
  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get("tab");
    if (tab === "courses" || tab === "packages" || tab === "chat") setActiveTab(tab);
  }, []);
  // „Оборудване и персонал" — бутонът е в картата на обекта, прозорецът е в дневниците.
  const [equipmentOpen, setEquipmentOpen] = useState(false);
  // Избраният обект в „Дневници" (за фирми с няколко обекта). Помни се за браузъра.
  const [activeSiteId, setActiveSiteIdState] = useState<string>(MAIN_SITE_ID);
  const [auditSiteId, setAuditSiteId] = useState<string>(MAIN_SITE_ID);

  // Мобилно меню: сгъната лента горе; при избор на раздел се затваря и
  // страницата отива на отвореното съдържание (иначе то е под менюто и
  // изглежда, че нищо не се е случило).
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const mainContentRef = useRef<HTMLElement | null>(null);
  const mobileBarRef = useRef<HTMLDivElement | null>(null);
  // Височината на лепкавия хедър на сайта (свива се при скрол) — лентата стои точно под него.
  const [siteHeaderH, setSiteHeaderH] = useState(64);
  useEffect(() => {
    const measure = () => {
      const h = document.querySelector("header")?.getBoundingClientRect().height;
      if (h) setSiteHeaderH(Math.round(h));
    };
    const raf = requestAnimationFrame(measure);
    window.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
    };
  }, []);
  const goToContentOnMobile = () => {
    setMobileNavOpen(false);
    if (typeof window === "undefined" || window.innerWidth >= 1024) return;
    // Изчакваме новото съдържание да се покаже, после скролваме до него.
    window.setTimeout(() => {
      const main = mainContentRef.current;
      if (!main) return;
      const headerH = document.querySelector("header")?.getBoundingClientRect().height ?? 64;
      const barH = mobileBarRef.current?.getBoundingClientRect().height ?? 56;
      const top = main.getBoundingClientRect().top + window.scrollY - headerH - barH - 12;
      window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    }, 60);
  };

  // Daily logs are handled entirely by <RegistersTab /> (src/components/registers).

  // Tools state: Self-Audit Questionnaire
  const [auditAnswers, setAuditAnswers] = useState<any>({});
  const [auditScore, setAuditScore] = useState<number | null>(null);

  // Tools state: Expiration Tracker
  const [dueDates, setDueDates] = useState({
    dddContract: "2026-06-15",
    healthCards: "2026-09-01",
    waterAnalysis: "2026-11-20"
  });

  // Tools state: Food shelf-life calculator
  const [foodType, setFoodType] = useState("milk");
  const [openedTime, setOpenedTime] = useState("");
  const [calculatedExpiry, setCalculatedExpiry] = useState("");

  // Document modal viewer
  const [activeDocKey, setActiveDocKey] = useState<string | null>(null);

      // Load state and initial date on client mount
  useEffect(() => {
    const today = new Date().toISOString().split("T")[0];

    // Initialize danka_users if not present
    let users: DankaUser[] = [];
    const storedUsers = localStorage.getItem("danka_users");
    if (storedUsers) {
      users = JSON.parse(storedUsers);
    } else {
      users = [
        {
          email: ADMIN_EMAIL,
          firmName: "БАБХ Спокойствие",
          eik: "123456789",
          contact: "д-р Данка Николова",
          phone: "0888888888",
          niche: "Консултации",
          desc: "Администратор на системата",
          address: "гр. София, ул. БАБХ 1",
          manager: "д-р Данка Николова",
          status: "approved",
          role: "admin",
          assignedDocs: [],
          messages: []
        },
        {
          email: "kristian.cafe@gmail.com",
          firmName: "Кофи Шоп ЕООД",
          eik: "207554321",
          contact: "Кристиан Иванов",
          phone: "0877123456",
          niche: "Заведение за хранене",
          desc: "Уютно квартално кафене със 20 места на закрито. Предлагаме кафе, чай, сладкиши, сандвичи.",
          address: "гр. София, ул. Шипка 12",
          manager: "Кристиан Иванов",
          status: "pending",
          role: "user",
          assignedDocs: [],
          messages: []
        },
        {
          email: "danka_client@gmail.com",
          firmName: "Вкусни Мигове ЕООД",
          eik: "207654321",
          contact: "Георги Георгиев",
          phone: "0888123456",
          niche: "Заведение за хранене",
          desc: "Ресторант с българска национална кухня, 50 места.",
          address: "гр. София, бул. Витоша 45",
          manager: "Георги Георгиев",
          status: "approved",
          role: "user",
          assignedDocs: [
            {
              id: "dhp-initial",
              title: "Инструкция за хигиена на персонала",
              content: "Персоналът е длъжен да спазва строга лична хигиена. Работното облекло се сменя ежедневно. Ръцете се мият и дезинфекцират при всяко влизане в работната зона.",
              type: "document",
              assignedAt: today,
              status: "pending"
            }
          ],
          messages: [
            {
              id: "msg-1",
              sender: "user",
              text: "Здравейте д-р Николова, имам въпрос относно дневника за хладилници.",
              sentAt: new Date(Date.now() - 3600000).toISOString()
            },
            {
              id: "msg-2",
              sender: "admin",
              text: "Здравейте! Разбира се, с какво мога да помогна?",
              sentAt: new Date(Date.now() - 1800000).toISOString()
            }
          ]
        }
      ];
      // localStorage.setItem("danka_users", JSON.stringify(users));
    }

    // Ensure the admin user is always in the users array
    const adminExists = users.some(u => u.email.toLowerCase().trim() === ADMIN_EMAIL);
    if (!adminExists) {
      const adminUser: DankaUser = {
        email: ADMIN_EMAIL,
        firmName: "БАБХ Спокойствие",
        eik: "123456789",
        contact: "д-р Данка Николова",
        phone: "0888888888",
        niche: "Консултации",
        desc: "Администратор на системата",
        address: "гр. София, ул. БАБХ 1",
        manager: "д-р Данка Николова",
        status: "approved",
        role: "admin",
        assignedDocs: [],
        messages: []
      };
      users = [adminUser, ...users];
      // localStorage.setItem("danka_users", JSON.stringify(users));
    }

    setUsersList(users);
  }, []);

  // Escape HTML to prevent XSS in print iframes (user-supplied strings)
  const escapeHtml = (raw: string) =>
    String(raw)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  // Print helper writing to a hidden iframe to prevent printing the whole page
  const handlePrintText = (title: string, content: string) => {
    let iframe = document.getElementById("print-iframe") as HTMLIFrameElement;
    if (!iframe) {
      iframe = document.createElement("iframe");
      iframe.id = "print-iframe";
      iframe.style.position = "absolute";
      iframe.style.width = "0px";
      iframe.style.height = "0px";
      iframe.style.border = "none";
      document.body.appendChild(iframe);
    }

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (doc) {
      doc.open();
      doc.write(`
        <html>
          <head>
            <title>${escapeHtml(title)}</title>
            <style>
              body {
                font-family: 'Courier New', Courier, monospace;
                padding: 40px;
                color: #000;
                line-height: 1.5;
                font-size: 14px;
                white-space: pre-wrap;
              }
              @media print {
                body { padding: 0; margin: 0; }
              }
            </style>
          </head>
          <body>${escapeHtml(content)}</body>
        </html>
      `);
      doc.close();
      setTimeout(() => {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      }, 250);
    }
  };

  // Print label helper writing to a hidden iframe
  const handlePrintLabel = (product: string, opened: string, expiry: string) => {
    let iframe = document.getElementById("print-iframe") as HTMLIFrameElement;
    if (!iframe) {
      iframe = document.createElement("iframe");
      iframe.id = "print-iframe";
      iframe.style.position = "absolute";
      iframe.style.width = "0px";
      iframe.style.height = "0px";
      iframe.style.border = "none";
      document.body.appendChild(iframe);
    }

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (doc) {
      doc.open();
      doc.write(`
        <html>
          <head>
            <style>
              body {
                font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
                margin: 0;
                padding: 15px;
                text-align: center;
                color: #000;
              }
              .label-card {
                border: 2px solid #000;
                padding: 10px;
                border-radius: 5px;
                display: inline-block;
                width: 250px;
              }
              .title { font-weight: bold; font-size: 16px; margin-bottom: 5px; text-transform: uppercase; }
              .detail { font-size: 12px; margin: 3px 0; }
              .highlight { font-weight: bold; font-size: 13px; }
            </style>
          </head>
          <body>
            <div class="label-card">
              <div class="title">ЕТИКЕТ ЗА ОТВОРЕНА ХРАНА</div>
              <div class="detail">Продукт: <span class="highlight">${escapeHtml(product)}</span></div>
              <div class="detail">Отворен на: ${escapeHtml(opened)}</div>
              <div class="detail">Годен до: <span class="highlight">${escapeHtml(expiry)}</span></div>
              <div class="detail" style="margin-top: 10px; font-size: 10px; border-top: 1px dashed #000; padding-top: 5px;">
                Контрол по НАССР / БАБХ Спокойствие
              </div>
            </div>
          </body>
        </html>
      `);
      doc.close();
      setTimeout(() => {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      }, 250);
    }
  };

  // Sign in via Firebase Auth. The admin's Firestore doc is auto-created
  // by ensureAdminDoc() effect below — no hardcoded credentials in client JS.
  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authEmail || !authPassword) {
      alert("Моля, попълнете имейл и парола.");
      return;
    }
    const cleanEmail = authEmail.trim().toLowerCase();

    try {
      await signInWithEmailAndPassword(auth, cleanEmail, authPassword);
      const matchedUser = firebaseUsers.find(u => u.email === cleanEmail);
      // С плащане с карта няма одобрение: чакащ или изтекъл профил влиза и
      // сам избира и плаща план — достъпът се отключва веднага.
      if (matchedUser && !cardPayments) {
        if (matchedUser.status === "pending") {
          setPendingEmail(matchedUser.email);
          setPendingFirmName(matchedUser.firmName);
          setIsPendingApproval(true);
          await signOut(auth);
          return;
        } else if (matchedUser.status === "expired") {
          alert("Абонаментът на този профил е изтекъл. Моля свържете се с администратор.");
          await signOut(auth);
          return;
        }
      }
    } catch (err: any) {
      // Firebase returns one code per failure — show the real reason, not a generic message.
      const code: string = err?.code || "";
      const reasons: Record<string, string> = {
        "auth/invalid-credential": "Грешен имейл или парола. Ако не помните паролата, натиснете „Забравена парола“.",
        "auth/wrong-password": "Грешна парола. Ако не я помните, натиснете „Забравена парола“.",
        "auth/user-not-found": "Няма регистриран профил с този имейл.",
        "auth/invalid-email": "Имейлът не е във валиден формат.",
        "auth/user-disabled": "Този профил е деактивиран. Свържете се с д-р Николова на 0887 902 198.",
        "auth/too-many-requests": "Профилът е временно блокиран след няколко неуспешни опита за вход. Изчакайте 15–30 минути или сменете паролата чрез „Забравена парола“.",
        "auth/network-request-failed": "Няма връзка с интернет. Проверете връзката и опитайте отново.",
      };
      alert(reasons[code] || `Грешка при вход${code ? ` (${code})` : ""}. Моля, опитайте отново.`);
    }
  };

  // Send password reset email to whatever's in the auth email field.
  const handleForgotPassword = async () => {
    const cleanEmail = authEmail.trim().toLowerCase();
    if (!cleanEmail) {
      alert("Моля въведете имейла си в полето по-горе и натиснете отново „Забравена парола“.");
      return;
    }
    try {
      await sendPasswordReset(cleanEmail);
      alert(`Изпратихме линк за смяна на парола на ${cleanEmail}. Проверете пощата си (и Spam папката).`);
    } catch (err: any) {
      alert("Не успяхме да изпратим линк: " + (err?.message || "неизвестна грешка"));
    }
  };

  // Register & Apply handler
  const TRIAL_USED_MSG =
    "Безплатният пробен период вече е използван за този ЕИК. За достъп изберете абонаментен пакет или се свържете с д-р Николова на 0887 902 198.";
  const handleRegisterAndApply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!regEmail || !regPassword || !applyFirmName || !applyContact || !applyPhone || !applyAddress || !applyDesc) {
      alert("Моля, попълнете всички полета с червена звездичка (*).");
      return;
    }
    if (regPassword !== regConfirmPassword) {
      alert("Паролите не съвпадат.");
      return;
    }
    const eik = normalizeEik(applyEik);
    if (!isValidEik(eik)) {
      alert("Моля, въведете валиден ЕИК / Булстат на фирмата (9 или 13 цифри).");
      return;
    }

    // Безплатният пробен период е един на ЕИК. Проверяваме преди да създадем
    // акаунта, за да не остане осиротял вход в Firebase Auth.
    const trialRef = doc(db, "trialClaims", eik);
    try {
      if ((await getDoc(trialRef)).exists()) {
        alert(TRIAL_USED_MSG);
        return;
      }
    } catch {
      // При грешка при четенето продължаваме — правилата пак ще спрат повторна проба.
    }

    try {
      const cleanRegEmail = regEmail.trim().toLowerCase();
      // Вход без профил (профилът е изтрит преди изтриването да маха и входа) —
      // със същата парола регистрацията продължава върху съществуващия вход.
      let reusedLogin = false;
      try {
        await createUserWithEmailAndPassword(auth, cleanRegEmail, regPassword);
      } catch (err: any) {
        if (err?.code !== "auth/email-already-in-use") throw err;
        const cred = await signInWithEmailAndPassword(auth, cleanRegEmail, regPassword).catch(() => null);
        if (!cred || (await getDoc(doc(db, "users", cleanRegEmail))).exists()) throw err;
        reusedLogin = true;
      }
      const newUser: DankaUser = {
        email: cleanRegEmail,
        firmName: applyFirmName,
        eik,
        contact: applyContact,
        phone: applyPhone,
        sector: applySector,
        niche: applyNiche,
        desc: applyDesc,
        address: applyAddress || "Не е въведен",
        manager: applyContact,
        status: "approved",
        subscriptionStatus: "trial",
        trialStartedAt: new Date().toISOString(),
        trialStartedAtMs: Date.now(),
        role: "user",
        assignedDocs: [],
        messages: []
      };

      // Профилът и „ЕИК е използвал проба" се записват заедно — правилата
      // отказват пробен профил без нов запис в trialClaims за същия ЕИК.
      try {
        const { password: _omitPassword, ...safeUser } = newUser;
        const batch = writeBatch(db);
        batch.set(doc(db, "users", cleanRegEmail), safeUser);
        batch.set(trialRef, { createdAt: serverTimestamp() });
        await batch.commit();
      } catch (writeErr) {
        console.error("Trial registration failed:", writeErr);
        if (reusedLogin) await signOut(auth).catch(() => {});
        else await auth.currentUser?.delete().catch(() => {});
        alert(TRIAL_USED_MSG);
        return;
      }

      // Clean registration form fields:
      setRegEmail("");
      setRegPassword("");
      setRegConfirmPassword("");
      setApplyFirmName("");
      setApplyEik("");
      setApplyContact("");
      setApplyPhone("");
      setApplyAddress("");
      setApplyDesc("");
      
      setActiveTab("logs");
    } catch (err: any) {
      if (err.code === 'auth/email-already-in-use') {
        alert("Този имейл вече е регистриран.");
      } else {
        alert("Грешка при регистрация: " + err.message);
      }
    }
  };


  // Logout handler

  // Auto-mark messages as read when viewing chat.
  // NOTE: we intentionally do NOT depend on usersList — that caused an infinite
  // saveUsers → setUsersList → effect → saveUsers cycle. Instead we run only
  // when the active chat target changes and write a single user via updateUser.
  useEffect(() => {
    const targetEmail =
      userRole === "admin" && activeAdminTab === "messages" ? adminActiveChatEmail :
      userRole !== "admin" && activeTab === "chat" ? currentUserEmail :
      "";
    if (!targetEmail) return;

    const target = usersList.find(u => u.email === targetEmail);
    if (!target || !target.messages) return;

    const incomingSender: "user" | "admin" = userRole === "admin" ? "user" : "admin";
    const hasUnread = target.messages.some((m: any) => m.sender === incomingSender && !m.isRead);
    if (!hasUnread) return;

    const updatedMessages = target.messages.map((m: any) =>
      m.sender === incomingSender ? { ...m, isRead: true } : m
    );
    updateUser(target.email, { messages: updatedMessages });
    setUsersList(prev => prev.map(u =>
      u.email === target.email ? { ...u, messages: updatedMessages } : u
    ));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userRole, activeAdminTab, adminActiveChatEmail, activeTab, currentUserEmail]);

  const handleLogout = async () => {
    await signOut(auth);
    setIsLoggedIn(false);
    setCurrentUserEmail("");
    setUserRole("user");
    setActiveTab("logs");
  };

  /**
   * Admin clicks "Approve" on a candidate. Opens a modal asking for the
   * subscription fee in EUR. The actual approval happens in handleConfirmApproval
   * below — admin can set fee=0 to mark the client as paid-in-cash and grant
   * immediate access, or any positive amount to put them in 'awaiting_payment'
   * state until they pay online.
   */
  const handleApproveCandidate = (email: string) => {
    const u = usersList.find(x => x.email.toLowerCase() === email.toLowerCase());
    const p: PlanId = u?.requestedPlan ?? (u?.plan && u.plan in PLAN_BY_ID ? u.plan : "standard");
    setFeeModalEmail(email);
    setFeeModalPlan(p);
    setFeeModalAmount(String(planFeeEur(p, siteCountOf(u))));
  };

  /**
   * Admin submits the fee modal. Two outcomes:
   *   fee  = 0  → client paid offline / cash → subscriptionStatus = 'approved'
   *               with subscriptionPaidAt set to now (full access granted)
   *   fee  > 0  → subscriptionStatus = 'awaiting_payment' + subscriptionFeeEur
   *               saved. Client sees a pay button in their portal until they
   *               complete payment via /api/checkout (or the test flow below).
   */
  const handleConfirmApproval = async () => {
    if (!feeModalEmail) return;
    const fee = parseFloat(feeModalAmount);
    if (Number.isNaN(fee) || fee < 0) {
      alert("Моля въведете валидна сума в EUR (или 0 за платено в кеш).");
      return;
    }

    let updates: Partial<DankaUser>;
    if (fee === 0) {
      const expiresAt = addMonthsISO(1);

      updates = {
        status: "approved",
        plan: feeModalPlan,
        subscriptionStatus: "approved",
        subscriptionFeeEur: 0,
        subscriptionPaidAt: new Date().toISOString(),
        expiresAt,
      };
    } else {
      updates = {
        status: "approved",
        requestedPlan: feeModalPlan,
        subscriptionStatus: "awaiting_payment",
        subscriptionFeeEur: Math.round(fee * 100) / 100,
      };
    }

    const ok = await updateUser(feeModalEmail, updates);
    if (ok) {
      const targetEmail = feeModalEmail;
      setFeeModalEmail(null);
      setFeeModalAmount("");
      alert(
        fee === 0
          ? `Обектът ${targetEmail} беше одобрен и получи безплатен достъп (платено в кеш).`
          : `Обектът ${targetEmail} беше одобрен. Сега трябва да заплати ${fee.toFixed(2)} € преди да получи достъп.`
      );
    }
  };

  /* ------------------ Няколко обекта на една фирма ------------------ */
  const setActiveSiteId = (id: string) => {
    setActiveSiteIdState(id);
    try { localStorage.setItem(`danka_active_site_${currentUserEmail.toLowerCase()}`, id); } catch {}
  };

  useEffect(() => {
    if (!currentUserEmail) return;
    try {
      const saved = localStorage.getItem(`danka_active_site_${currentUserEmail.toLowerCase()}`);
      setActiveSiteIdState(saved || MAIN_SITE_ID);
    } catch {
      setActiveSiteIdState(MAIN_SITE_ID);
    }
  }, [currentUserEmail]);

  /** Планът, по който се смята таксата (заявеният, ако има такъв). */
  const feePlanOf = (u: DankaUser): PlanId => u.requestedPlan ?? effectivePlan(u);

  /** При промяна на броя обекти обновяваме и месечната такса, ако клиентът плаща. */
  const feePatchFor = (u: DankaUser, siteCount: number): Partial<DankaUser> =>
    u.requestedPlan || u.subscriptionStatus === "approved" || u.subscriptionStatus === "awaiting_payment"
      ? { subscriptionFeeEur: planFeeEur(feePlanOf(u), siteCount) }
      : {};

  const meForSites = () => usersList.find(u => u.email.toLowerCase() === currentUserEmail.toLowerCase());

  const handleAddSite = async (data: SiteFormData): Promise<boolean> => {
    const me = meForSites();
    if (!me) return false;
    const site: ExtraSite = withoutUndefined({
      id: newSiteId(),
      name: data.name,
      niche: data.niche,
      address: data.address || undefined,
      manager: data.manager || undefined,
      createdAt: new Date().toISOString(),
    });
    const sites = [...(me.sites ?? []), site];
    const ok = await updateUser(me.email, { sites, ...feePatchFor(me, sites.length + 1) });
    if (!ok) return false;
    if (me.autoRenew) syncAutoPay();
    setActiveSiteId(site.id);
    const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    fetch("/api/notify-telegram", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "site",
        data: {
          text:
            `🏪 <b>НОВ ОБЕКТ КЪМ АБОНАМЕНТ</b>

` +
            `🏢 <b>Фирма:</b> ${esc(me.firmName || me.email)}
` +
            `📧 <b>Имейл:</b> ${esc(me.email)}
` +
            `📍 <b>Обект:</b> ${esc(site.name)} (${esc(site.niche || "")})
` +
            `🔢 <b>Обекти общо:</b> ${sites.length + 1}
` +
            `💰 <b>Нова такса:</b> ${formatEur(planFeeEur(feePlanOf(me), sites.length + 1))} / месец`,
        },
      }),
    }).catch(() => {});
    return true;
  };

  const handleEditSite = async (id: string, data: SiteFormData): Promise<boolean> => {
    const me = meForSites();
    if (!me) return false;
    if (id === MAIN_SITE_ID) return updateUser(me.email, { siteName: data.name });
    const sites = withoutUndefined((me.sites ?? []).map(s => s.id === id
      ? { ...s, name: data.name, niche: data.niche, address: data.address || undefined, manager: data.manager || undefined }
      : s));
    return updateUser(me.email, { sites });
  };

  const handleRemoveSite = async (id: string): Promise<boolean> => {
    const me = meForSites();
    if (!me || id === MAIN_SITE_ID) return false;
    const sites = (me.sites ?? []).filter(s => s.id !== id);
    const ok = await updateUser(me.email, { sites, ...feePatchFor(me, sites.length + 1) });
    if (ok && me.autoRenew) syncAutoPay();
    if (ok && activeSiteId === id) setActiveSiteId(MAIN_SITE_ID);
    return ok;
  };

  /**
   * Client selects a subscription package from the packages tab.
   * This updates their subscriptionStatus to 'awaiting_payment' and sets their fee.
   * The user then does a bank transfer, and the admin approves it from the admin panel.
   */
  const handleSelectPackage = (planId: PlanId) => {
    if (!currentUserEmail) return;
    const p = PLAN_BY_ID[planId];
    setPkgConfirmModal({ planId, name: p.name, fee: planFeeEur(planId, siteCountOf(meForSites())) });
  };

  const handleConfirmSelectPackage = async () => {
    if (!pkgConfirmModal || !currentUserEmail) return;
    const { planId, name, fee } = pkgConfirmModal;
    setPkgConfirmModal(null);
    try {
      const me = usersList.find(u => u.email.toLowerCase() === currentUserEmail.toLowerCase());
      // Активен абонат / пробен период: достъпът остава, докато админът потвърди
      // плащането за новия план. Иначе профилът минава в „чака плащане".
      const sub = me?.subscriptionStatus ?? "approved";
      const activeNow = me?.status === "approved" && (
        (sub === "approved" && (me?.expiresAt ? (daysUntilExpiry(me.expiresAt) ?? 0) >= 0 : true)) ||
        (sub === "trial" && trialDaysLeft(me?.trialStartedAt, me?.trialStartedAtMs) >= 0)
      );
      const updates: Partial<DankaUser> = {
        requestedPlan: planId,
        planRequestedAt: new Date().toISOString(),
        subscriptionFeeEur: fee,
        ...(activeNow ? {} : { subscriptionStatus: "awaiting_payment" as const }),
      };
      const ok = await updateUser(currentUserEmail, updates);
      if (ok) {
        // С карта — направо към плащането, без междинни екрани.
        if (!cardPayments) setPkgSuccessModal({ name, fee });
        const isFirmIncomplete = !me?.firmName || me.firmName.trim() === "" || !me?.address || me.address.trim() === "";
        if (isFirmIncomplete) {
          setApplyFirmName(me?.firmName || "");
          setApplyEik(me?.eik || "");
          setApplyContact(me?.contact || me?.manager || "");
          setApplyPhone(me?.phone || "");
          setApplyAddress(me?.address || "");
          setApplyDesc(me?.desc || "");
          setTimeout(() => {
            setSubApplyOpen(true);
          }, 800);
        } else if (cardPayments) {
          setSubPayOpen(true);
        } else {
          setTimeout(() => {
            const el = document.getElementById("bank-details-card");
            if (el) el.scrollIntoView({ behavior: "smooth" });
          }, 400);
        }
      }
    } catch (err) {
      console.error("Select package error:", err);
    }
  };

  // Admin toggles user active/expired status
  const handleToggleUserStatus = (email: string, currentStatus: string) => {
    const activating = currentStatus !== "approved";
    let newExpiryForAlert: string | null = null;
    const updatedUsers = usersList.map(u => {
      if (u.email.toLowerCase() === email.toLowerCase()) {
        const nextStatus = activating ? "approved" as const : "expired" as const;
        const next = { ...u, status: nextStatus, subscriptionStatus: nextStatus };
        // При активиране: ако срокът е изтекъл или липсва, задаваме нов (+1 месец — абонаментът е месечен).
        // Иначе auto-expire ефектът веднага ще върне статуса на "изтекъл" при
        // следващото зареждане и бутонът пак ще показва "Активирай абонамент".
        if (activating && (!u.expiresAt || (daysUntilExpiry(u.expiresAt) ?? -1) < 0)) {
          next.expiresAt = addMonthsISO(1);
          newExpiryForAlert = next.expiresAt;
        }
        return next;
      }
      return u;
    });
    saveUsers(updatedUsers);
    if (newExpiryForAlert) {
      alert(`Абонаментът беше подновен до ${newExpiryForAlert}. Можете да коригирате датата от колоната „Изтича на“.`);
    }
  };

  // Admin approves payment for subscription (bank transfer)
  const handleConfirmSubscriptionPayment = async (email: string) => {
    const target = usersList.find(u => u.email.toLowerCase() === email.toLowerCase());
    if (!target) return;
    const newPlan: PlanId = target.requestedPlan ?? effectivePlan(target);
    const planName = PLAN_BY_ID[newPlan].name;
    if (!confirm(`Потвърждавате ли получения банков превод от ${email} и активиране на план „${planName}“ за 1 месец?`)) return;
    // Удължаваме от текущия срок, ако абонаментът още е активен (подновяване/надграждане);
    // иначе — от днес.
    const today = new Date().toISOString().split("T")[0];
    const stillActive = target.subscriptionStatus === "approved" && target.expiresAt && target.expiresAt >= today;
    const expiresAt = addMonthsISO(1, stillActive ? target.expiresAt : undefined);

    const newMsg: Message = {
      id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      sender: 'admin',
      text: `Здравейте! Банковият Ви превод е получен и абонаментът „${planName}“ е активен до ${expiresAt}. Благодарим Ви!`,
      sentAt: new Date().toISOString()
    };
    const ok = await updateUser(email, {
      status: "approved",
      plan: newPlan,
      subscriptionStatus: "approved",
      subscriptionPaidAt: new Date().toISOString(),
      expiresAt,
      messages: [...(target.messages || []), newMsg],
      // Заявката е изпълнена — чистим я от документа.
      requestedPlan: deleteField() as unknown as PlanId,
      planRequestedAt: deleteField() as unknown as string,
    });
    if (!ok) return;
    alert(`Плащането за ${email} е потвърдено — план „${planName}“ до ${expiresAt}.`);
  };

  // Admin changes a client's plan directly (without payment flow).
  const handleSetPlan = async (email: string, plan: PlanId) => {
    const ok = await updateUser(email, { plan });
    // Автоматичното плащане с карта таксува вече новия план.
    if (ok && usersList.find(u => u.email.toLowerCase() === email.toLowerCase())?.stripeSubscriptionId) syncAutoPay(email);
  };

  // One-off migration: clients from before the plans existed → VIP for 1 month.
  const legacyPlanClients = usersList.filter(u =>
    u.role === "user" && !u.plan && u.status === "approved" && (u.subscriptionStatus ?? "approved") === "approved"
  );
  const handleMigrateLegacyClients = async () => {
    if (legacyPlanClients.length === 0) return;
    const expiresAt = addMonthsISO(1);
    if (!confirm(`${legacyPlanClients.length} активни клиента нямат план. Прехвърляне на „${PLAN_BY_ID[LEGACY_PLAN].name}“ със срок до ${expiresAt}?`)) return;
    for (const u of legacyPlanClients) {
      await updateUser(u.email, { plan: LEGACY_PLAN, subscriptionStatus: "approved", expiresAt });
    }
    alert(`Готово — ${legacyPlanClients.length} клиента са на „${PLAN_BY_ID[LEGACY_PLAN].name}“ до ${expiresAt}.`);
  };

  // Admin deletes user
  // Сървърът трие и входа (Firebase Auth), и месечното плащане в Stripe —
  // профил, изтрит само тук, оставаше вход, който не може да се регистрира наново.
  const handleDeleteUser = async (email: string) => {
    const cleanEmail = email.trim().toLowerCase();
    const target = usersList.find(u => u.email.toLowerCase() === cleanEmail);
    const warnings = [
      target?.purchasedCourseIds?.length ? `• губи достъпа до ${target.purchasedCourseIds.length} купени материала` : "",
      target?.stripeSubscriptionId ? "• автоматичното месечно плащане с карта се спира" : "",
    ].filter(Boolean).join("\n");
    // Изписване на имейла вместо „ОК" — едно случайно натискане не трие клиент.
    const typed = prompt(
      `Изтриване на ${target?.firmName ? `„${target.firmName}“ — ` : ""}${cleanEmail}\n\n` +
      `Профилът и входът се изтриват изцяло. Дневниците остават в базата, а изтриването се записва в журнала.` +
      `${warnings ? "\n\n" + warnings : ""}\n\nЗа потвърждение напишете имейла на клиента:`
    );
    if (typed === null) return;
    if (typed.trim().toLowerCase() !== cleanEmail) {
      alert("Имейлът не съвпада — нищо не е изтрито.");
      return;
    }
    try {
      const token = await firebaseUser?.getIdToken();
      const res = await fetch("/api/admin/delete-user", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ email: cleanEmail, confirmEmail: typed }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
      const updatedUsers = usersList.filter(u => u.email.toLowerCase() !== cleanEmail);
      setUsersList(updatedUsers);
    } catch (err: any) {
      alert("Грешка при изтриване: " + (err?.message || err));
    }
  };

  // Subscription expiry helpers.
  const daysUntilExpiry = (expiresAt?: string): number | null => {
    if (!expiresAt) return null;
    const exp = new Date(expiresAt + "T23:59:59").getTime();
    if (Number.isNaN(exp)) return null;
    return Math.ceil((exp - Date.now()) / (1000 * 60 * 60 * 24));
  };

  const trialDaysLeft = (trialStartedAt?: string, trialStartedAtMs?: number): number => {
    // trialStartedAtMs е проверен от правилата спрямо сървърното време — ползваме него, когато го има.
    const start = typeof trialStartedAtMs === "number" ? trialStartedAtMs : trialStartedAt ? new Date(trialStartedAt).getTime() : NaN;
    if (Number.isNaN(start)) return 0;
    const fourteenDays = 14 * 24 * 60 * 60 * 1000;
    const exp = start + fourteenDays;
    const diff = exp - Date.now();
    return Math.ceil(diff / (1000 * 60 * 60 * 24));
  };

  // Admin sets/changes the expiry date for a client.
  const handleSetExpiresAt = (email: string, expiresAt: string) => {
    const updatedUsers = usersList.map(u =>
      u.email.toLowerCase() === email.toLowerCase() ? { ...u, expiresAt } : u
    );
    saveUsers(updatedUsers);
  };

  // Admin broadcasts a single chat message to every approved client.
  const handleBroadcastMessage = () => {
    const text = broadcastText.trim();
    if (!text) {
      alert("Моля въведете текст за broadcast съобщението.");
      return;
    }
    if (!confirm(`Ще изпратите това съобщение на всички активни клиенти. Продължавате?`)) return;
    const baseId = "msg_" + Date.now();
    const sentAt = new Date().toISOString();
    const updatedUsers = usersList.map((u, idx) => {
      if (u.role !== "user" || u.status !== "approved") return u;
      const msg: Message = {
        id: `${baseId}_${idx}`,
        sender: "admin",
        text,
        sentAt
      };
      return { ...u, messages: [...(u.messages || []), msg] };
    });
    saveUsers(updatedUsers);
    setBroadcastText("");
    const recipients = updatedUsers.filter(u => u.role === "user" && u.status === "approved").length;
    alert(`Съобщението беше изпратено на ${recipients} клиент${recipients === 1 ? "" : "и"}.`);
  };

  // Admin export of all clients to CSV (downloads in browser).
  const handleExportClientsCsv = () => {
    const cols = ["email", "firmName", "eik", "contact", "phone", "niche", "address", "status", "plan", "expiresAt", "assignedCount", "completedCount"];
    const csvEscape = (raw: any) => {
      const s = String(raw ?? "");
      return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows = usersList
      .filter(u => u.role === "user")
      .map(u => [
        u.email,
        u.firmName,
        u.eik,
        u.contact,
        u.phone,
        u.niche,
        u.address,
        u.status,
        u.plan || "",
        u.expiresAt || "",
        (u.assignedDocs || []).length,
        (u.assignedDocs || []).filter(d => d.status === "completed").length
      ].map(csvEscape).join(","));
    const csv = "﻿" + cols.join(",") + "\n" + rows.join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `danka-clients-${new Date().toISOString().split("T")[0]}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Non-subscribed or expired buyers land on 'packages' tab if they try to access locked tabs.
  useEffect(() => {
    if (userRole !== "user" || !currentUserEmail) return;
    const me = usersList.find(u => u.email.toLowerCase() === currentUserEmail.toLowerCase());
    if (!me) return;
    
    const hasTrial = me.status === "approved" && me.subscriptionStatus === "trial" && trialDaysLeft(me.trialStartedAt, me.trialStartedAtMs) >= 0;
    const hasSub = me.status === "approved" && (me.subscriptionStatus ?? "approved") === "approved" && (me.expiresAt ? (daysUntilExpiry(me.expiresAt) ?? 0) >= 0 : true);
    const isSubscribed = hasSub || hasTrial;

    if (!isSubscribed && activeTab !== "courses" && activeTab !== "packages") {
      setActiveTab("packages");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userRole, currentUserEmail, usersList, activeTab]);

  // Update lastSeenEnrollmentsAt when admin opens the Записани tab, clearing the red notification badge.
  useEffect(() => {
    if (userRole === "admin" && activeAdminTab === "enrollments") {
      const now = Date.now();
      setLastSeenEnrollmentsAt(now);
      localStorage.setItem("danka_seen_enrollments_at", now.toString());
    }
  }, [userRole, activeAdminTab]);

  // Auto-mark 'paid' enrollments as 'contacted' when admin opens the
  // Записани tab. Clears the red badge — admin can still see them
  // in the list (status pill turns blue 'Свързан').
  useEffect(() => {
    if (userRole !== "admin") return;
    if (activeAdminTab !== "enrollments") return;
    const toMark = allEnrollments.filter(e => e.status === "paid");
    if (toMark.length === 0) return;
    const now = new Date().toISOString();
    toMark.forEach(e => {
      setDoc(
        doc(db, "enrollments", e.id),
        { status: "contacted", contactedAt: now },
        { merge: true }
      ).catch(err => console.error("auto-mark enrollment contacted:", err));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userRole, activeAdminTab, allEnrollments.length]);

  // Auto-expire clients whose expiresAt has passed (runs once on admin login).
  useEffect(() => {
    if (userRole !== "admin" || usersLoading) return;
    const toExpire = usersList.filter(u =>
      u.role === "user" && u.status === "approved" &&
      u.expiresAt && (daysUntilExpiry(u.expiresAt) ?? 1) < 0
    );
    if (toExpire.length === 0) return;
    toExpire.forEach(u => updateUser(u.email, { status: "expired", subscriptionStatus: "expired" }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userRole, usersLoading, usersList.length]);

  if (authLoading || usersLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-center space-y-4">
          <div className="w-12 h-12 border-4 border-brand-green border-t-transparent rounded-full animate-spin mx-auto"></div>
          <p className="text-slate-500 font-medium animate-pulse">Зареждане на профила...</p>
        </div>
      </div>
    );
  }

  // ────────────────────────────────────────────────────────────────────────
  // Bookstore: admin upload / edit / delete / grant
  // ────────────────────────────────────────────────────────────────────────

  const resetCourseForm = () => {
    setEditingCourseId(null);
    setCourseDraftTitle("");
    setCourseDraftDesc("");
    setCourseDraftLongDesc("");
    setCourseDraftPrice("");
    setCourseDraftMode("multi");
    setCourseDraftType("video");
    setCourseDraftPdf(null);
    setCourseDraftExternalUrl("");
    setCourseDraftCover(null);
    setCourseDraftCoverUrl("");
    setCourseDraftItems([]);
    setCourseUploadProgress(null);
    setCourseUploadStatusText("");
  };

  const handleEditCourse = (c: Course) => {
    const matched = findMatchingCourse(c, dbCourses) || c;
    setEditingCourseId(matched.id || c.id);
    setCourseDraftTitle(matched.title || c.title || "");
    setCourseDraftDesc(matched.description || c.description || "");
    setCourseDraftLongDesc(matched.longDescription || c.longDescription || "");
    setCourseDraftPrice(matched.priceEur !== undefined ? matched.priceEur.toString() : (c.priceEur !== undefined ? c.priceEur.toString() : ""));
    setCourseDraftCoverUrl(matched.coverImageUrl || c.coverImageUrl || "");
    setCourseDraftCover(null);

    const items = (matched.items && matched.items.length > 0) ? matched.items : c.items;
    if (items && items.length > 0) {
      setCourseDraftMode("multi");
      setCourseDraftItems(
        items.map((it, idx) => ({
          id: it.id || `item_${Date.now()}_${idx}`,
          title: it.title,
          type: it.type,
          filePath: it.filePath,
          fileSizeMb: it.fileSizeMb,
          externalUrl: it.externalUrl,
          duration: it.duration || "",
          order: it.order ?? idx + 1,
        }))
      );
    } else if (matched.filePath || c.filePath) {
      const filePath = matched.filePath || c.filePath || "";
      const isVid = (matched.type || c.type) === "video" || filePath.endsWith(".mp4");
      setCourseDraftMode("multi");
      setCourseDraftItems([
        {
          id: "item_1",
          title: matched.title || c.title || "Материал",
          type: isVid ? "video" : "pdf",
          filePath,
          fileSizeMb: matched.fileSizeMb || c.fileSizeMb,
          order: 1,
        }
      ]);
    } else if (matched.externalUrl || c.externalUrl) {
      setCourseDraftMode("multi");
      setCourseDraftItems([
        {
          id: "item_link_1",
          title: matched.title || c.title || "Външно обучение",
          type: "link",
          externalUrl: matched.externalUrl || c.externalUrl,
          order: 1,
        }
      ]);
    } else {
      setCourseDraftMode("multi");
      setCourseDraftItems([]);
    }

    // Scroll form into view
    window.scrollTo({ top: 300, behavior: "smooth" });
  };

  const handleAddDraftVideoItem = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const newItems: Array<{
      id: string;
      title: string;
      type: "video" | "pdf" | "link";
      file?: File | null;
      filePath?: string;
      fileSizeMb?: number;
      externalUrl?: string;
      duration?: string;
      order: number;
    }> = Array.from(files).map((file, i) => {
      const cleanName = file.name.replace(/\.[^/.]+$/, "");
      return {
        id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}_${i}`,
        title: cleanName,
        type: "video",
        file,
        duration: "",
        order: courseDraftItems.length + i + 1,
      };
    });
    setCourseDraftItems(prev => [...prev, ...newItems]);
    e.target.value = "";
  };

  const handleAddDraftPdfItem = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const newItems: Array<{
      id: string;
      title: string;
      type: "video" | "pdf" | "link";
      file?: File | null;
      filePath?: string;
      fileSizeMb?: number;
      externalUrl?: string;
      duration?: string;
      order: number;
    }> = Array.from(files).map((file, i) => {
      const cleanName = file.name.replace(/\.[^/.]+$/, "");
      return {
        id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}_${i}`,
        title: cleanName,
        type: "pdf",
        file,
        order: courseDraftItems.length + i + 1,
      };
    });
    setCourseDraftItems(prev => [...prev, ...newItems]);
    e.target.value = "";
  };

  const handleAddDraftLinkItem = () => {
    const newItem: {
      id: string;
      title: string;
      type: "video" | "pdf" | "link";
      file?: File | null;
      filePath?: string;
      fileSizeMb?: number;
      externalUrl?: string;
      duration?: string;
      order: number;
    } = {
      id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title: "Нов външен видео урок / линк",
      type: "link",
      externalUrl: "",
      order: courseDraftItems.length + 1,
    };
    setCourseDraftItems(prev => [...prev, newItem]);
  };

  const handleMoveDraftItem = (index: number, direction: "up" | "down") => {
    setCourseDraftItems(prev => {
      const copy = [...prev];
      const targetIndex = direction === "up" ? index - 1 : index + 1;
      if (targetIndex < 0 || targetIndex >= copy.length) return prev;
      const temp = copy[index];
      copy[index] = copy[targetIndex];
      copy[targetIndex] = temp;
      return copy.map((it, idx) => ({ ...it, order: idx + 1 }));
    });
  };

  const handleRemoveDraftItem = (id: string) => {
    setCourseDraftItems(prev => prev.filter(it => it.id !== id).map((it, idx) => ({ ...it, order: idx + 1 })));
  };

  const handleUpdateDraftItem = (id: string, updates: Partial<{
    title: string;
    type: "video" | "pdf" | "link";
    externalUrl: string;
    duration: string;
  }>) => {
    setCourseDraftItems(prev => prev.map(it => it.id === id ? { ...it, ...updates } : it));
  };

  const handleSaveCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!courseDraftTitle.trim() || !courseDraftDesc.trim()) {
      alert("Моля попълнете заглавие и кратко описание на курса.");
      return;
    }
    const priceNum = parseFloat(courseDraftPrice);
    if (Number.isNaN(priceNum) || priceNum < 0) {
      alert("Моля въведете валидна цена (€).");
      return;
    }

    const isMulti = courseDraftMode === "multi";

    if (isMulti) {
      if (courseDraftItems.length === 0) {
        alert("Моля добавете поне 1 видео файл, PDF наръчник или линк към курса.");
        return;
      }
      for (let i = 0; i < courseDraftItems.length; i++) {
        const item = courseDraftItems[i];
        if (!item.title.trim()) {
          alert(`Моля въведете заглавие за урок #${i + 1}.`);
          return;
        }
        if (item.type === "link" && !item.externalUrl?.trim()) {
          alert(`Моля въведете URL линк за урок #${i + 1} (${item.title}).`);
          return;
        }
        if ((item.type === "video" || item.type === "pdf") && !item.file && !item.filePath && !item.externalUrl?.trim()) {
          alert(`Урок #${i + 1} (${item.title}) няма избран файл или видео линк за качване.`);
          return;
        }
      }
    } else {
      if (courseDraftType === "pdf" && !courseDraftPdf && !editingCourseId) {
        alert("Моля прикачете PDF файл за курса.");
        return;
      }
      if (courseDraftType === "link" && !courseDraftExternalUrl.trim()) {
        alert("Моля въведете линк към курса.");
        return;
      }
    }

    const courseId = editingCourseId || ("course_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7));
    const coverPath = courseDraftCover ? `courses/${courseId}/cover.${(courseDraftCover.name.split(".").pop() || "jpg").toLowerCase()}` : "";

    try {
      setCourseUploadProgress(0);
      setCourseUploadStatusText("Подготовка на курса…");

      // Optional cover image upload.
      let coverImageUrl = courseDraftCoverUrl;
      if (courseDraftCover) {
        setCourseUploadStatusText("Качване на корицата…");
        const coverMime = courseDraftCover.type || (coverPath.endsWith(".png") ? "image/png" : "image/jpeg");
        const coverTask = await uploadBytesResumable(storageRef(storage, coverPath), courseDraftCover, { contentType: coverMime });
        coverImageUrl = await getDownloadURL(coverTask.ref);
      }

      const finalItems: CourseMaterialItem[] = [];

      if (isMulti) {
        const totalItems = courseDraftItems.length;
        for (let i = 0; i < totalItems; i++) {
          const item = courseDraftItems[i];
          if (item.file) {
            const ext = (item.file.name.split(".").pop() || (item.type === "video" ? "mp4" : "pdf")).toLowerCase();
            const filePath = `courses/${courseId}/items/${item.id}.${ext}`;
            const isPdfFile = ext === "pdf" || item.file.type === "application/pdf";
            const isVideoFile = ext === "mp4" || ext === "mov" || ext === "webm" || (item.file.type && item.file.type.startsWith("video/"));
            const mimeType = isPdfFile
              ? "application/pdf"
              : isVideoFile
                ? (item.file.type || "video/mp4")
                : (item.file.type || "application/octet-stream");
            const resolvedType: "video" | "pdf" | "link" = isPdfFile ? "pdf" : (isVideoFile ? "video" : item.type);

            setCourseUploadStatusText(`Качване на файл ${i + 1} от ${totalItems}: ${item.title}…`);
            
            await new Promise<void>((resolve, reject) => {
              const task = uploadBytesResumable(storageRef(storage, filePath), item.file!, { contentType: mimeType });
              task.on(
                "state_changed",
                (snap) => {
                  const pct = Math.round((snap.bytesTransferred / snap.totalBytes) * 100);
                  const overallPct = Math.round(((i + pct / 100) / totalItems) * 100);
                  setCourseUploadProgress(overallPct);
                },
                (err) => reject(err),
                () => resolve()
              );
            });

            finalItems.push({
              id: item.id,
              title: item.title.trim(),
              type: resolvedType,
              filePath,
              fileSizeMb: Math.round((item.file.size / (1024 * 1024)) * 100) / 100,
              duration: item.duration?.trim() || "",
              order: i + 1,
            });
          } else {
            finalItems.push({
              id: item.id,
              title: item.title.trim(),
              type: item.type,
              filePath: item.filePath,
              fileSizeMb: item.fileSizeMb,
              externalUrl: item.externalUrl?.trim(),
              duration: item.duration?.trim() || "",
              order: i + 1,
            });
          }
        }
      } else {
        if (courseDraftType === "pdf" && courseDraftPdf) {
          const pdfPath = `courses/${courseId}/file.pdf`;
          setCourseUploadStatusText("Качване на PDF файла…");
          await new Promise<void>((resolve, reject) => {
            const task = uploadBytesResumable(storageRef(storage, pdfPath), courseDraftPdf, { contentType: "application/pdf" });
            task.on(
              "state_changed",
              (snap) => setCourseUploadProgress(Math.round((snap.bytesTransferred / snap.totalBytes) * 100)),
              (err) => reject(err),
              () => resolve()
            );
          });
          finalItems.push({
            id: "file_1",
            title: courseDraftTitle.trim(),
            type: "pdf",
            filePath: pdfPath,
            fileSizeMb: Math.round((courseDraftPdf.size / (1024 * 1024)) * 100) / 100,
            order: 1,
          });
        }
      }

      const now = new Date().toISOString();
      const existingCourse = dbCourses.find(c => c.id === courseId) || findMatchingCourse({ id: courseId, title: courseDraftTitle }, dbCourses);
      const matchedLibrary = LIBRARY_MATERIALS.find(m => m.slug === courseId || m.slug === existingCourse?.slug);
      const slug = existingCourse?.slug || matchedLibrary?.slug || uniqueSlug(
        slugify(courseDraftTitle),
        [...allCourses, ...dbCourses].map((x) => x.slug).filter((s): s is string => !!s)
      );

      const courseDoc: Course = {
        id: courseId,
        slug,
        title: courseDraftTitle.trim(),
        description: courseDraftDesc.trim(),
        priceEur: Math.round(priceNum * 100) / 100,
        type: isMulti ? "multi" : courseDraftType,
        published: existingCourse ? existingCourse.published : true,
        createdAt: existingCourse?.createdAt || now,
        updatedAt: now,
      };

      if (courseDraftLongDesc.trim()) {
        courseDoc.longDescription = courseDraftLongDesc.trim();
      }
      if (coverImageUrl) {
        courseDoc.coverImageUrl = coverImageUrl;
      }
      if (finalItems.length > 0) {
        courseDoc.items = finalItems;
        if (finalItems[0].filePath) {
          courseDoc.filePath = finalItems[0].filePath;
          courseDoc.fileSizeMb = finalItems[0].fileSizeMb;
        }
        if (finalItems[0].externalUrl) {
          courseDoc.externalUrl = finalItems[0].externalUrl;
        }
      } else if (!isMulti && courseDraftType === "link") {
        courseDoc.externalUrl = courseDraftExternalUrl.trim();
      }

      await setDoc(doc(db, "courses", courseId), courseDoc, { merge: true });

      resetCourseForm();
      alert(editingCourseId ? "Курсът беше успешно обновен!" : "Курсът беше успешно публикуван!");
    } catch (err: any) {
      setCourseUploadProgress(null);
      setCourseUploadStatusText("");
      console.error("Course save error:", err);
      alert(`Грешка при запис: ${err?.code || ""} ${err?.message || err}`);
    }
  };

  const handleTogglePublished = async (c: Course) => {
    try {
      await setDoc(doc(db, "courses", c.id), { ...c, published: !c.published, updatedAt: new Date().toISOString() });
    } catch (err: any) {
      alert("Грешка: " + (err?.message || err));
    }
  };

  /**
   * Admin re-marks a library material's delivery type (pdf ⇄ video). Persisted
   * as a typeOverride so it actually affects the code-curated catalog, the
   * protected viewer and the buyer's "Моите обучения" tab. `effectiveMaterialType`
   * resolves override ?? the code-defined type.
   */
  const effectiveMaterialType = (slug: string): MaterialType => {
    const matchedDbCourse = dbCourses.find(c => c.id === slug || c.slug === slug || c.title === slug);
    if (matchedDbCourse) {
      if (matchedDbCourse.type === "video" || matchedDbCourse.type === "multi" || matchedDbCourse.items?.some(i => i.type === "video") || matchedDbCourse.filePath?.endsWith(".mp4")) {
        return "video";
      }
    }
    const matchedDbTraining = dbTrainings.find(t => t.id === slug || t.slug === slug || t.title === slug);
    if (matchedDbTraining) {
      if (matchedDbTraining.type === "video" || matchedDbTraining.videoUrl) {
        return "video";
      }
    }
    const base = (LIBRARY_MATERIALS.find(m => m.slug === slug)?.type ?? "pdf") as MaterialType;
    return resolveType(slug, typeOverrides, base);
  };

  const handleChangeCourseType = async (slug: string, newType: MaterialType) => {
    if (effectiveMaterialType(slug) === newType) return;
    try {
      await setTypeOverride(slug, newType);
    } catch (err: any) {
      alert("Грешка при промяна на типа: " + (err?.message || err));
    }
  };

  const handleResetCourseType = async (slug: string) => {
    try {
      await setTypeOverride(slug, null);
    } catch (err: any) {
      alert("Грешка: " + (err?.message || err));
    }
  };

  /** Admin saves an external (YouTube/Vimeo) video link for a material, so it
   *  streams from there instead of costing Storage bandwidth. Empty clears it. */
  const handleSaveVideoLink = async (slug: string) => {
    const url = (videoLinkDraft[slug] ?? "").trim();
    try {
      await setVideoLink(slug, url || null);
      setVideoLinkDraft(p => { const next = { ...p }; delete next[slug]; return next; });
    } catch (err: any) {
      alert("Грешка при запис на линка: " + (err?.message || err));
    }
  };

  const handleClearVideoLink = async (slug: string) => {
    try {
      await setVideoLink(slug, null);
      setVideoLinkDraft(p => { const next = { ...p }; delete next[slug]; return next; });
    } catch (err: any) {
      alert("Грешка: " + (err?.message || err));
    }
  };

  const handleDeleteCourse = async (c: Course) => {
    if (!confirm(`ВНИМАНИЕ: Изтриване на курс „${c.title}"?\n\nДействието е НЕОБРАТИМО! Това ще изтрие качените видео файлове и уроци от сървъра!`)) return;
    try {
      await deleteDoc(doc(db, "courses", c.id));
      // Storage cleanup — file & cover may or may not exist; ignore individual errors.
      if (c.filePath) {
        try { await deleteObject(storageRef(storage, c.filePath)); } catch { /* ignore */ }
      }
      if (c.items && c.items.length > 0) {
        for (const it of c.items) {
          if (it.filePath) {
            try { await deleteObject(storageRef(storage, it.filePath)); } catch { /* ignore */ }
          }
        }
      }
      alert("Курсът и файловете му бяха изтрити.");
    } catch (err: any) {
      alert("Грешка при изтриване: " + (err?.message || err));
    }
  };

  // ────────────────────────────────────────────────────────────────────────
  // Trainings: admin create / edit / delete / toggle published
  // ────────────────────────────────────────────────────────────────────────

  const handleCreateTraining = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trainingDraftTitle.trim() || !trainingDraftShort.trim()) {
      alert("Моля попълнете заглавие и кратко описание.");
      return;
    }
    const priceNum = parseFloat(trainingDraftPrice);
    if (Number.isNaN(priceNum) || priceNum < 0) {
      alert("Моля въведете валидна цена в евро.");
      return;
    }
    if (trainingDraftType === "video" && !trainingDraftVideoUrl.trim()) {
      alert(`За тип „Видео обучение" е необходим линк към видеото (YouTube, Vimeo и т.н.).`);
      return;
    }

    const trainingId = "training_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
    const now = new Date().toISOString();
    const bullets = trainingDraftBullets
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      // Optional cover image upload to /trainings/{id}/cover.<ext>
      let coverImageUrl = "";
      if (trainingDraftCover) {
        setTrainingUploadProgress(0);
        const ext = (trainingDraftCover.name.split(".").pop() || "jpg").toLowerCase();
        const coverPath = `trainings/${trainingId}/cover.${ext}`;
        await new Promise<void>((resolve, reject) => {
          const task = uploadBytesResumable(storageRef(storage, coverPath), trainingDraftCover);
          task.on(
            "state_changed",
            (snap) => setTrainingUploadProgress(Math.round((snap.bytesTransferred / snap.totalBytes) * 100)),
            (err) => reject(err),
            async () => {
              coverImageUrl = await getDownloadURL(task.snapshot.ref);
              resolve();
            }
          );
        });
      }
      setTrainingUploadProgress(null);

      const slug = uniqueSlug(
        slugify(trainingDraftTitle),
        allTrainings.map((x) => x.slug).filter((s): s is string => !!s)
      );
      const newTraining: Training = {
        id: trainingId,
        slug,
        title: trainingDraftTitle.trim(),
        shortDesc: trainingDraftShort.trim(),
        bullets,
        priceEur: Math.round(priceNum * 100) / 100,
        type: trainingDraftType,
        hasCertificate: trainingDraftHasCertificate,
        published: true,
        createdAt: now,
        updatedAt: now,
      };
      if (trainingDraftType === "video" && trainingDraftVideoUrl.trim()) {
        newTraining.videoUrl = trainingDraftVideoUrl.trim();
      }
      if (coverImageUrl) {
        newTraining.coverImageUrl = coverImageUrl;
      }
      if (trainingDraftLongDesc.trim()) {
        newTraining.longDescription = trainingDraftLongDesc.trim();
      }

      await setDoc(doc(db, "trainings", trainingId), newTraining);
      // reset
      setTrainingDraftTitle("");
      setTrainingDraftShort("");
      setTrainingDraftLongDesc("");
      setTrainingDraftPrice("");
      setTrainingDraftType("video");
      setTrainingDraftVideoUrl("");
      setTrainingDraftBullets("");
      setTrainingDraftHasCertificate(true);
      setTrainingDraftCover(null);
      alert("Курсът беше успешно добавен!");
    } catch (err: any) {
      setTrainingUploadProgress(null);
      alert("Грешка: " + (err?.message || err));
    }
  };

  const handleToggleTrainingPublished = async (t: Training) => {
    try {
      await setDoc(
        doc(db, "trainings", t.id),
        { ...t, published: !t.published, deleted: false, updatedAt: new Date().toISOString() },
        { merge: true }
      );
    } catch (err: any) {
      alert("Грешка: " + (err?.message || err));
    }
  };

  const handleDeleteTraining = async (t: Training) => {
    const relatedEnrollments = allEnrollments.filter(e => e.trainingId === t.id);
    const cascadeMsg = relatedEnrollments.length > 0
      ? `\n\nЩе бъдат изтрити и ${relatedEnrollments.length} записани участници за този курс.`
      : "";
    if (!confirm(`Изтриване на курс „${t.title}"?${cascadeMsg}`)) return;
    try {
      await setDoc(
        doc(db, "trainings", t.id),
        { ...t, deleted: true, published: false, updatedAt: new Date().toISOString() },
        { merge: true }
      );
      // Cascade-delete enrollments for this training so the badge doesn't
      // keep counting orphan records.
      await Promise.all(
        relatedEnrollments.map(e => deleteDoc(doc(db, "enrollments", e.id)).catch(() => undefined))
      );
      alert("Курсът беше изтрит.");
    } catch (err: any) {
      alert("Грешка при изтриване: " + (err?.message || err));
    }
  };

  const handleToggleLibraryPublished = async (c: Course) => {
    try {
      await setDoc(
        doc(db, "courses", c.id),
        { ...c, published: !c.published, deleted: false, updatedAt: new Date().toISOString() },
        { merge: true }
      );
    } catch (err: any) {
      alert("Грешка: " + (err?.message || err));
    }
  };

  const handleDeleteLibraryCourse = async (c: Course) => {
    if (!confirm(`Сигурни ли сте, че искате да изтриете „${c.title}" от каталога?`)) return;
    try {
      await setDoc(
        doc(db, "courses", c.id),
        { ...c, deleted: true, published: false, updatedAt: new Date().toISOString() },
        { merge: true }
      );
      alert("Материалът беше изтрит от каталога.");
    } catch (err: any) {
      alert("Грешка при изтриване: " + (err?.message || err));
    }
  };

  const handleMarkEnrollmentContacted = async (enr: Enrollment) => {
    try {
      await setDoc(doc(db, "enrollments", enr.id), { ...enr, status: "contacted", contactedAt: new Date().toISOString() }, { merge: true });
    } catch (err: any) {
      alert("Грешка: " + (err?.message || err));
    }
  };

  const handleUpdateEnrollmentStatus = async (enr: Enrollment, newStatus: string) => {
    try {
      await setDoc(
        doc(db, "enrollments", enr.id),
        {
          ...enr,
          status: newStatus,
          ...(newStatus === "contacted" ? { contactedAt: new Date().toISOString() } : {}),
        },
        { merge: true }
      );
    } catch (err: any) {
      alert("Грешка при обновяване на статуса: " + (err?.message || err));
    }
  };

  /**
   * Admin confirms the bank transfer and UNLOCKS the package: adds the
   * enrollment's trainingId (slug / training id) to the buyer's
   * purchasedCourseIds — the single gate read by the storage rules, the
   * protected viewer and the "Моите обучения" tab. Then flags the enrollment
   * as access_granted. Requires the buyer to already have a /users/{email} doc
   * (created during registration in PackagePurchaseModal).
   */
  const handleGrantEnrollmentAccess = async (enr: Enrollment) => {
    const email = enr.email.trim().toLowerCase();
    if (!confirm(`Потвърждаваш ли, че плащането за „${enr.trainingTitle}" от ${email} е получено? Пакетът ще се отключи веднага в профила на клиента.`)) return;
    try {
      const target = usersList.find(u => u.email.toLowerCase() === email);
      const existing = target?.purchasedCourseIds || [];

      // Collect all identifiers for this course (trainingId, slug, title, id from dbCourses/LIBRARY_MATERIALS)
      const matchingDbCourse = dbCourses.find(c => c.id === enr.trainingId || c.slug === enr.trainingId || c.title.toLowerCase() === enr.trainingTitle.toLowerCase());
      const matchingLib = LIBRARY_MATERIALS.find(m => m.slug === enr.trainingId || m.title.toLowerCase() === enr.trainingTitle.toLowerCase());
      const matchingTr = dbTrainings.find(t => t.id === enr.trainingId || t.slug === enr.trainingId || t.title.toLowerCase() === enr.trainingTitle.toLowerCase());
      const matchingLive = LIVE_COURSES.find(l => l.slug === enr.trainingId || l.title.toLowerCase() === enr.trainingTitle.toLowerCase());
      const bundleSubSlugs = Array.from(new Set([
        ...resolveBundleIds(enr.trainingId),
        ...resolveBundleIds(enr.trainingTitle),
      ]));

      const newIds = [
        enr.trainingId,
        ...bundleSubSlugs,
        matchingDbCourse?.id,
        matchingDbCourse?.slug,
        matchingLib?.slug,
        matchingTr?.id,
        matchingTr?.slug,
        matchingLive?.slug,
      ].filter((x): x is string => !!x);

      const mergedIds = Array.from(new Set([...existing, ...newIds]));

      await updateUser(email, {
        purchasedCourseIds: mergedIds,
        contact: target?.contact || enr.fullName || "",
        phone: target?.phone || enr.phone || "",
      });

      await setDoc(
        doc(db, "enrollments", enr.id),
        { ...enr, status: "access_granted", accessGrantedAt: new Date().toISOString() },
        { merge: true },
      );
      alert(`Пакетът „${enr.trainingTitle}" беше успешно отключен за ${email}.`);
    } catch (err: any) {
      alert("Грешка при отключване: " + (err?.message || err));
    }
  };


  const handleDeleteEnrollment = async (enr: Enrollment) => {
    if (!confirm(`Сигурни ли сте, че искате да изтриете записа на „${enr.fullName}“ за „${enr.trainingTitle}“?`)) return;
    try {
      await deleteDoc(doc(db, "enrollments", enr.id));
    } catch (err: any) {
      console.error("Error deleting enrollment:", err);
      alert("Грешка при изтриване на записа: " + (err?.message || err));
    }
  };

  const handleUpdateBookingStatus = async (bookingId: string, newStatus: BookingStatus) => {
    try {
      await Promise.all([
        updateDoc(doc(db, "bookings", bookingId), { status: newStatus }).catch(() => {}),
        updateDoc(doc(db, "enrollments", bookingId), { status: newStatus }).catch(() => {}),
      ]);
    } catch (err: any) {
      console.error("Error updating booking status:", err);
      alert("Грешка при обновяване на статуса: " + (err?.message || err));
    }
  };

  const handleDeleteBooking = async (b: Booking) => {
    if (!confirm(`Сигурни ли сте, че искате да изтриете резервацията на „${b.name}“ за ${b.date} (${b.time} ч.)?`)) return;
    try {
      await Promise.all([
        deleteDoc(doc(db, "bookings", b.id)).catch(() => {}),
        deleteDoc(doc(db, "enrollments", b.id)).catch(() => {}),
      ]);
    } catch (err: any) {
      console.error("Error deleting booking:", err);
      alert("Грешка при изтриване на записа: " + (err?.message || err));
    }
  };

  /**
   * Admin uploads a PDF for a library material (code-based catalog).
   * File is stored at /library/{slug}/file.pdf in Firebase Storage.
   * Storage Rules grant read access to admin or any buyer who has the slug
   * in their purchasedCourseIds — same protected pattern as before.
   */
  /** Admin saves a custom price for a slug (library or live). */
  const handleSavePrice = async (slug: string) => {
    const raw = priceDraft[slug];
    if (raw === undefined) return;
    const num = parseFloat(raw);
    if (Number.isNaN(num) || num < 0) {
      alert("Моля въведете валидна цена в EUR.");
      return;
    }
    try {
      await setPriceOverride(slug, Math.round(num * 100) / 100);
      setPriceDraft(p => { const next = { ...p }; delete next[slug]; return next; });
    } catch (err: any) {
      alert("Грешка при запис на цената: " + (err?.message || err));
    }
  };

  /** Admin clears the override — falls back to code default. */
  const handleResetPrice = async (slug: string) => {
    if (!confirm("Премахване на персоналната цена и връщане към default-а от кода?")) return;
    try {
      await setPriceOverride(slug, null);
      setPriceDraft(p => { const next = { ...p }; delete next[slug]; return next; });
    } catch (err: any) {
      alert("Грешка: " + (err?.message || err));
    }
  };

  const handleUploadLibraryPdf = (slug: string, file: File) => {
    if (file.type !== "application/pdf") {
      alert("Файлът трябва да бъде PDF.");
      return;
    }
    const path = `library/${slug}/file.pdf`;
    setLibraryUploadProgress(p => ({ ...p, [slug]: 0 }));
    const task = uploadBytesResumable(storageRef(storage, path), file);
    task.on(
      "state_changed",
      (snap) => {
        const pct = Math.round((snap.bytesTransferred / snap.totalBytes) * 100);
        setLibraryUploadProgress(p => ({ ...p, [slug]: pct }));
      },
      (err) => {
        console.error("library upload error:", err);
        setLibraryUploadProgress(p => ({ ...p, [slug]: null }));
        alert(`Грешка при качване: ${err?.code || ""} ${err?.message || err}`);
      },
      () => {
        setLibraryUploadProgress(p => ({ ...p, [slug]: null }));
        setLibraryPdfExists(p => ({ ...p, [slug]: true }));
        alert(`PDF-ът за „${slug}" е качен успешно!`);
      }
    );
  };

  /**
   * Admin uploads a video for a library material — stored at
   * /library/{slug}/file.mp4. Same protected gate as the PDF (purchasedCourseIds).
   */
  const handleUploadLibraryVideo = (slug: string, file: File) => {
    if (!file.type.startsWith("video/")) {
      alert("Файлът трябва да бъде видео (mp4).");
      return;
    }
    const path = `library/${slug}/file.mp4`;
    setLibraryUploadProgress(p => ({ ...p, [slug]: 0 }));
    const task = uploadBytesResumable(storageRef(storage, path), file);
    task.on(
      "state_changed",
      (snap) => {
        const pct = Math.round((snap.bytesTransferred / snap.totalBytes) * 100);
        setLibraryUploadProgress(p => ({ ...p, [slug]: pct }));
      },
      (err) => {
        console.error("library video upload error:", err);
        setLibraryUploadProgress(p => ({ ...p, [slug]: null }));
        alert(`Грешка при качване: ${err?.code || ""} ${err?.message || err}`);
      },
      () => {
        setLibraryUploadProgress(p => ({ ...p, [slug]: null }));
        setLibraryPdfExists(p => ({ ...p, [slug]: true }));
        alert(`Видеото за „${slug}" е качено успешно!`);
      }
    );
  };
  const handleGrantCourse = async () => {
    const email = courseGrantEmail.trim().toLowerCase();
    if (!email || !courseGrantTargetId) {
      alert("Моля изберете курс и въведете email на клиента.");
      return;
    }
    const target = usersList.find(u => u.email.toLowerCase() === email);
    const existing = target?.purchasedCourseIds || [];

    const matchingDbCourse = dbCourses.find(c => c.id === courseGrantTargetId || c.slug === courseGrantTargetId || c.title === courseGrantTargetId);
    const matchingLib = LIBRARY_MATERIALS.find(m => m.slug === courseGrantTargetId || m.title === courseGrantTargetId);
    const matchingTr = dbTrainings.find(t => t.id === courseGrantTargetId || t.slug === courseGrantTargetId || t.title === courseGrantTargetId);
    const matchingLive = LIVE_COURSES.find(l => l.slug === courseGrantTargetId || l.title === courseGrantTargetId);

    const bundleSubSlugs = resolveBundleIds(courseGrantTargetId);

    const newIds = [
      courseGrantTargetId,
      ...bundleSubSlugs,
      matchingDbCourse?.id,
      matchingDbCourse?.slug,
      matchingLib?.slug,
      matchingTr?.id,
      matchingTr?.slug,
      matchingLive?.slug,
    ].filter((x): x is string => !!x);

    const mergedIds = Array.from(new Set([...existing, ...newIds]));

    const ok = await updateUser(email, { purchasedCourseIds: mergedIds });
    if (ok) {
      setCourseGrantEmail("");
      setCourseGrantTargetId("");
      alert(`Достъпът беше успешно предоставен на ${email}.`);
    }
  };


  const handleSaveFirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserEmail) return;
    const updatedUsers = usersList.map(u => {
      if (u.email.toLowerCase() === currentUserEmail.toLowerCase()) {
        return {
          ...u,
          firmName: firmInfo.name,
          eik: firmInfo.eik,
          address: firmInfo.address,
          manager: firmInfo.manager,
          niche: firmInfo.niche
        };
      }
      return u;
    });
    saveUsers(updatedUsers);
    localStorage.setItem("danka_firm_info", JSON.stringify(firmInfo));

    alert("Фирмените настройки бяха успешно запазени!");
  };

  /**
   * Logged-in user (e.g. bookstore-only buyer) applies for a full business
   * subscription. Marks subscriptionStatus='pending'. Admin sees them in the
   * Candidates tab and can approve to set subscriptionStatus='approved'.
   */
  const handleApplyForSubscription = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserEmail) return;
    if (!applyFirmName.trim() || !applyContact.trim() || !applyPhone.trim() || !applyAddress.trim() || !applyDesc.trim()) {
      alert("Моля попълнете всички полета с * за обекта.");
      return;
    }
    const me = usersList.find(u => u.email.toLowerCase() === currentUserEmail.toLowerCase());
    const currentSub = me?.subscriptionStatus ?? "none";
    // С карта няма преглед от админа — данните се записват и клиентът плаща план.
    const nextSubStatus = !cardPayments && (currentSub === "none" || currentSub === "expired") ? "pending" : currentSub;

    const ok = await updateUser(currentUserEmail, {
      firmName: applyFirmName.trim(),
      eik: applyEik.trim() || "Няма въведен",
      contact: applyContact.trim(),
      phone: applyPhone.trim(),
      sector: applySector,
      niche: applyNiche,
      desc: applyDesc.trim(),
      address: applyAddress.trim(),
      manager: applyContact.trim(),
      subscriptionStatus: nextSubStatus,
    });
    if (ok) {
      setSubApplyOpen(false);
      // Reset form
      setApplyFirmName("");
      setApplyEik("");
      setApplyContact("");
      setApplyPhone("");
      setApplyAddress("");
      setApplyDesc("");
      if (cardPayments) {
        // Избран план → плащане; иначе — към пакетите за избор.
        if (me?.requestedPlan) setSubPayOpen(true);
        else setActiveTab("packages");
      } else {
        alert("Заявлението е изпратено! Д-р Николова ще го прегледа и ще получите уведомление след одобрение.");
      }
    }
  };

  // Admin assigns document
  const handleAssignDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMaterialTitle || !newMaterialContent) {
      alert("Моля попълнете заглавие и съдържание.");
      return;
    }

    let fileUrl = "";
    let fileName = "";

    if (assignedFile) {
      setIsUploading(true);
      setUploadProgress(0);
      try {
        // Upload path: assigned_docs/{recipient}/{timestamp}_{filename}
        const recipientFolder = newMaterialTarget === "all" ? "all" : newMaterialTarget.toLowerCase();
        const storagePath = `assigned_docs/${recipientFolder}/${Date.now()}_${assignedFile.name}`;
        const fileRef = storageRef(storage, storagePath);
        
        const uploadTask = uploadBytesResumable(fileRef, assignedFile);
        
        // Wait for upload task to complete with progress callback
        await new Promise<void>((resolve, reject) => {
          uploadTask.on(
            "state_changed",
            (snapshot) => {
              const progress = (snapshot.bytesTransferred / snapshot.totalBytes) * 100;
              setUploadProgress(progress);
            },
            (error) => {
              reject(error);
            },
            () => {
              resolve();
            }
          );
        });

        fileUrl = await getDownloadURL(fileRef);
        fileName = assignedFile.name;
      } catch (err: any) {
        console.error("Error uploading file:", err);
        alert(`Грешка при качване на файла: ${err.message || err}`);
        setIsUploading(false);
        setUploadProgress(null);
        return;
      }
      setIsUploading(false);
      setUploadProgress(null);
    }

    const newDoc: AssignedMaterial = {
      id: "doc_" + Date.now(),
      title: newMaterialTitle,
      content: newMaterialContent,
      type: "document",
      assignedAt: new Date().toISOString().split("T")[0],
      status: "pending",
      ...(fileUrl ? { fileUrl, fileName } : {})
    };

    const updatedUsers = usersList.map(u => {
      if (u.role === "user" && (newMaterialTarget === "all" || u.email.toLowerCase() === newMaterialTarget.toLowerCase())) {
        return {
          ...u,
          assignedDocs: [...(u.assignedDocs || []), newDoc]
        };
      }
      return u;
    });

    saveUsers(updatedUsers);
    
    // Reset inputs
    setNewMaterialTitle("");
    setNewMaterialContent("");
    setAssignedFile(null);
    alert("Документът беше успешно изпратен!");
  };

  // Admin adds question draft to new test
  const handleAddQuestion = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftQuestionText || !draftQuestionOpt1 || !draftQuestionOpt2 || !draftQuestionOpt3) {
      alert("Моля попълнете текста на въпроса и трите опции.");
      return;
    }

    const newQ = {
      id: "q_" + Date.now() + "_" + Math.random().toString(36).substr(2, 5),
      text: draftQuestionText,
      options: [draftQuestionOpt1, draftQuestionOpt2, draftQuestionOpt3],
      correctIdx: draftQuestionCorrect
    };

    setNewTestQuestions([...newTestQuestions, newQ]);
    
    // Clear question builder fields
    setDraftQuestionText("");
    setDraftQuestionOpt1("");
    setDraftQuestionOpt2("");
    setDraftQuestionOpt3("");
    setDraftQuestionCorrect(0);
  };

  // Admin deletes question draft
  const handleDeleteDraftQuestion = (idx: number) => {
    const updated = [...newTestQuestions];
    updated.splice(idx, 1);
    setNewTestQuestions(updated);
  };

  // Admin assigns test
  const handleAssignTest = () => {
    if (!newMaterialTitle) {
      alert("Моля въведете заглавие на теста.");
      return;
    }
    if (newTestQuestions.length === 0) {
      alert("Моля добавете поне един въпрос.");
      return;
    }

    const newTest: AssignedMaterial = {
      id: "test_" + Date.now(),
      title: newMaterialTitle,
      content: "Интерактивен тест с избор на отговори.",
      type: "test",
      assignedAt: new Date().toISOString().split("T")[0],
      questions: newTestQuestions,
      status: "pending"
    };

    const updatedUsers = usersList.map(u => {
      if (u.role === "user" && (newMaterialTarget === "all" || u.email.toLowerCase() === newMaterialTarget.toLowerCase())) {
        return {
          ...u,
          assignedDocs: [...u.assignedDocs, newTest]
        };
      }
      return u;
    });

    saveUsers(updatedUsers);
    
    setNewMaterialTitle("");
    setNewTestQuestions([]);
    alert("Тестът беше успешно изпратен!");
  };

  // Admin deletes an assigned material from a user's record
  const handleDeleteAssignedMaterial = (userEmail: string, materialId: string) => {
    const updatedUsers = usersList.map(u => {
      if (u.email.toLowerCase() === userEmail.toLowerCase()) {
        return {
          ...u,
          assignedDocs: u.assignedDocs.filter(d => d.id !== materialId)
        };
      }
      return u;
    });
    saveUsers(updatedUsers);
  };

  // Admin sends chat message
  const handleSendAdminMessage = (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminActiveChatEmail || !adminChatMessageText.trim()) return;

    const newMsg: Message = {
      id: "msg_" + Date.now(),
      sender: "admin",
      text: adminChatMessageText.trim(),
      sentAt: new Date().toISOString()
    };

    const updatedUsers = usersList.map(u => {
      if (u.email.toLowerCase() === adminActiveChatEmail.toLowerCase()) {
        return {
          ...u,
          messages: [...u.messages, newMsg]
        };
      }
      return u;
    });

    saveUsers(updatedUsers);
    setAdminChatMessageText("");
  };

  // User sends chat message
  const handleSendUserMessage = (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserEmail || !userChatMessageText.trim()) return;

    const newMsg: Message = {
      id: "msg_" + Date.now(),
      sender: "user",
      text: userChatMessageText.trim(),
      sentAt: new Date().toISOString()
    };

    const updatedUsers = usersList.map(u => {
      if (u.email.toLowerCase() === currentUserEmail.toLowerCase()) {
        return {
          ...u,
          messages: [...u.messages, newMsg]
        };
      }
      return u;
    });

    saveUsers(updatedUsers);

    // Dispatch Telegram alert to admin about new user chat message
    const me = usersList.find(u => u.email.toLowerCase() === currentUserEmail.toLowerCase());
    fetch("/api/notify-telegram", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "message",
        data: {
          senderEmail: currentUserEmail,
          senderName: me?.contact || me?.firmName || currentUserEmail,
          text: userChatMessageText.trim(),
        },
      }),
    }).catch(err => console.warn("Telegram chat notification warning:", err));

    setUserChatMessageText("");
  };

  // User solves an assigned test
  const handleSolveTest = () => {
    if (!activeAssignedMaterial || !activeAssignedMaterial.questions || !currentUserEmail) return;
    
    const questions = activeAssignedMaterial.questions;
    let correctCount = 0;
    questions.forEach((q, idx) => {
      if (userTestAnswers[idx] === q.correctIdx) {
        correctCount++;
      }
    });

    const scorePercent = Math.round((correctCount / questions.length) * 100);

    const now = new Date().toISOString();
    const updatedUsers = usersList.map(u => {
      if (u.email.toLowerCase() === currentUserEmail.toLowerCase()) {
        const updatedDocs = u.assignedDocs.map(doc => {
          if (doc.id === activeAssignedMaterial.id) {
            return {
              ...doc,
              status: "completed" as const,
              completedAt: now,
              userAnswers: userTestAnswers,
              score: scorePercent
            };
          }
          return doc;
        });
        return {
          ...u,
          assignedDocs: updatedDocs
        };
      }
      return u;
    });

    saveUsers(updatedUsers);

    alert(`Тестът е решен успешно! Вашият резултат е: ${scorePercent}% (${correctCount}/${questions.length} верни отговора).`);
    setActiveAssignedMaterial(null);
    setUserTestAnswers([]);
  };

  // Mark assigned document as completed (read)
  const handleCompleteDocument = (materialId: string) => {
    if (!currentUserEmail) return;
    
    const now = new Date().toISOString();
    const updatedUsers = usersList.map(u => {
      if (u.email.toLowerCase() === currentUserEmail.toLowerCase()) {
        const updatedDocs = u.assignedDocs.map(doc => {
          if (doc.id === materialId) {
            return {
              ...doc,
              status: "completed" as const,
              completedAt: now
            };
          }
          return doc;
        });
        return {
          ...u,
          assignedDocs: updatedDocs
        };
      }
      return u;
    });

    saveUsers(updatedUsers);
    alert("Документът е отбелязан като прочетен!");
  };

  // Run Self-Audit Evaluation
  const runSelfAudit = () => {
    let score = 0;
    const totalQuestions = 15;
    let answeredCount = 0;

    for (let i = 1; i <= totalQuestions; i++) {
      if (auditAnswers[`q${i}`] === "yes") {
        score += 1;
        answeredCount++;
      } else if (auditAnswers[`q${i}`] === "no" || auditAnswers[`q${i}`] === "partial") {
        answeredCount++;
      }
    }

    if (answeredCount === 0) {
      alert("Моля, отговорете поне на няколко въпроса.");
      return;
    }

    const percentage = Math.round((score / totalQuestions) * 100);
    setAuditScore(percentage);
  };

  // Calculate Food Expiry Time
  const calculateFoodExpiry = () => {
    if (!openedTime) {
      alert("Моля, изберете дата и час на отваряне.");
      return;
    }
    const openDate = new Date(openedTime);
    let hoursToAdd = 48; // default

    if (foodType === "milk") hoursToAdd = 48; // 2 days
    else if (foodType === "meat") hoursToAdd = 72; // 3 days
    else if (foodType === "eggs_pasteurised") hoursToAdd = 120; // 5 days
    else if (foodType === "canned_open") hoursToAdd = 24; // 24 hours
    else if (foodType === "cooked_dish") hoursToAdd = 48; // 48 hours

    const expiryDate = new Date(openDate.getTime() + hoursToAdd * 60 * 60 * 1000);
    
    const formatted = expiryDate.toLocaleString("bg-BG", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });
    setCalculatedExpiry(formatted);
  };

  // Unread Messages Calculation
  const currentUserObj = usersList.find(u => u.email === currentUserEmail);
  const hasUnreadUserMessages = currentUserObj?.messages?.some((m: any) => m.sender === "admin" && !m.isRead) || false;

  const USER_TAB_LABELS: Record<string, string> = {
    logs: "БАБХ Дневници",
    assigned: "Документи & Тестове",
    courses: "Моите Обучения",
    packages: "Абонаментни Пакети",
    chat: "Чат с Администратор",
    tools: "Инструменти",
    settings: "Фирма и Профил",
  };
  const ADMIN_TAB_LABELS: Record<string, string> = {
    candidates: "Кандидати",
    bookings: "Консултации & Срещи",
    users: "Потребители",
    materials: "Материали & Тестове",
    courses: "Курсове (Книжарница)",
    trainings: "Курсове на живо",
    enrollments: "Записани",
    messages: "Чат с Клиенти",
    logs: "Одит на Дневници",
  };
  const currentSectionLabel =
    userRole === "admin" ? ADMIN_TAB_LABELS[activeAdminTab] || "Меню" : USER_TAB_LABELS[activeTab] || "Меню";
  const mobileMenuAlert =
    userRole === "admin"
      ? pendingCandidatesCount + pendingBookingsCount + pendingEnrollmentsCount > 0
      : hasUnreadUserMessages;
  const hasUnreadAdminMessages = usersList.some(u => u.messages?.some((m: any) => m.sender === "user" && !m.isRead));
  
  const handleOpenUserChat = () => {
    setActiveTab("chat");
    if (currentUserObj && currentUserObj.messages?.some((m: any) => m.sender === "admin" && !m.isRead)) {
      const updatedMessages = currentUserObj.messages.map((m: any) => 
        m.sender === "admin" ? { ...m, isRead: true } : m
      );
      saveUsers(usersList.map(u => u.email === currentUserObj.email ? { ...u, messages: updatedMessages } : u));
    }
  };

  const handleOpenAdminUserChat = (email: string) => {
    setAdminActiveChatEmail(email);
    const userToUpdate = usersList.find(u => u.email === email);
    if (userToUpdate && userToUpdate.messages?.some((m: any) => m.sender === "user" && !m.isRead)) {
      const updatedMessages = userToUpdate.messages.map((m: any) => 
        m.sender === "user" ? { ...m, isRead: true } : m
      );
      saveUsers(usersList.map(u => u.email === email ? { ...u, messages: updatedMessages } : u));
    }
  };

  return (
    <div className={!isLoggedIn ? "bg-[#0A100D] min-h-screen pb-20 relative overflow-hidden" : "bg-brand-light min-h-screen pb-20"}>
      {/* SaaS Grid Background for Unauthenticated State */}
      {!isLoggedIn && (
        <>
          <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.03)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.03)_1px,transparent_1px)] bg-[size:40px_40px] pointer-events-none"></div>
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_80%_80%_at_50%_0%,transparent_0%,rgba(10,16,13,0.9)_100%)] pointer-events-none"></div>
        </>
      )}
      
      {/* 1. Header Hero Banner - Hidden on print */}
      <section className={`${!isLoggedIn ? "bg-transparent border-b border-white/5 pt-16 pb-8 text-center" : "bg-[#0A1F18] text-white"} relative overflow-hidden print:hidden`}>
        {isLoggedIn ? (
          <>
            {/* Продължение на навигацията: същият тъмнозелен фон, фина златиста мрежа и меки отблясъци */}
            <div className="absolute inset-0 pointer-events-none bg-[linear-gradient(rgba(197,168,128,0.07)_1px,transparent_1px),linear-gradient(90deg,rgba(197,168,128,0.07)_1px,transparent_1px)] bg-[size:44px_44px] [mask-image:radial-gradient(ellipse_75%_100%_at_75%_0%,black,transparent)]" />
            <div className="absolute -top-40 -right-24 w-[560px] h-[560px] rounded-full bg-brand-gold/15 blur-[120px] pointer-events-none" />
            <div className="absolute -bottom-48 -left-24 w-[460px] h-[460px] rounded-full bg-emerald-400/10 blur-[120px] pointer-events-none" />
            <div className="absolute bottom-0 inset-x-0 h-px bg-gradient-to-r from-transparent via-brand-gold/40 to-transparent" />
            {(() => {
              const me = usersList.find(u => u.email.toLowerCase() === currentUserEmail.toLowerCase());
              const isAdminView = userRole === "admin";
              const planName = me ? PLAN_BY_ID[effectivePlan(me)]?.name : undefined;
              const trialLeft = me?.subscriptionStatus === "trial" ? trialDaysLeft(me.trialStartedAt, me.trialStartedAtMs) : null;
              const expires = me?.expiresAt ? `${me.expiresAt.slice(8, 10)}.${me.expiresAt.slice(5, 7)}.${me.expiresAt.slice(0, 4)}` : "";
              const today = new Date().toLocaleDateString("bg-BG", { weekday: "long", day: "numeric", month: "long" });
              const chips = isAdminView
                ? ["д-р Данка Николова", "Администратор"]
                : [
                    firmInfo.niche,
                    trialLeft !== null
                      ? `Пробен период · ${Math.max(0, trialLeft)} ${trialLeft === 1 ? "ден" : "дни"}`
                      : planName ? `План „${planName}“${expires ? ` · до ${expires}` : ""}` : "",
                  ].filter(Boolean);
              return (
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-9 sm:py-12 relative z-10 flex flex-col md:flex-row md:items-end md:justify-between gap-6">
                  <div className="space-y-3.5 min-w-0">
                    <span className="inline-flex items-center gap-2 rounded-full border border-brand-gold/30 bg-brand-gold/10 px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.2em] text-brand-gold">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      {isAdminView ? "Административен панел" : "Клиентски портал"}
                    </span>
                    <h1 className="font-serif text-3xl sm:text-5xl font-bold tracking-tight leading-[1.08] break-words">
                      {isAdminView ? (
                        <>Управление на <span className="bg-gradient-to-r from-brand-gold via-[#EAD7B2] to-brand-gold bg-clip-text text-transparent">системата</span></>
                      ) : (
                        <span className="bg-gradient-to-r from-white via-white to-[#EAD7B2] bg-clip-text text-transparent">
                          {firmInfo.name || "Вашият обект"}
                        </span>
                      )}
                    </h1>
                    <div className="flex flex-wrap items-center gap-2">
                      {chips.map((c) => (
                        <span key={c} className="rounded-full border border-white/10 bg-white/[0.06] px-3 py-1 text-[11px] font-semibold text-white/80">
                          {c}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="shrink-0 self-start md:self-auto flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.05] backdrop-blur-sm px-4 py-3">
                    <span className="p-2 rounded-xl bg-brand-gold/15 text-brand-gold">
                      <Calendar className="h-4 w-4" />
                    </span>
                    <div>
                      <span className="block text-[9px] font-bold uppercase tracking-[0.18em] text-white/45">Днес</span>
                      <span className="block text-sm font-semibold text-white first-letter:uppercase">{today}</span>
                    </div>
                  </div>
                </div>
              );
            })()}
          </>
        ) : (
          <>
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,_var(--tw-gradient-stops))] from-brand-gold/5 via-transparent to-transparent opacity-75 pointer-events-none"></div>
          <div className="max-w-4xl mx-auto px-4 sm:px-6 relative z-10 space-y-6 animate-fade-in">
            <div className="inline-block relative">
              <div className="absolute inset-0 bg-brand-gold/20 blur-3xl rounded-full"></div>
              <h1 className="font-serif text-4xl sm:text-5xl lg:text-6xl font-bold leading-tight tracking-tight text-white relative z-10">
                Вашият сигурен вход към <span className="text-transparent bg-clip-text bg-gradient-to-r from-brand-gold via-yellow-300 to-emerald-400 animate-pulse">спокойни</span> БАБХ проверки
              </h1>
            </div>
            <p className="text-sm sm:text-base text-white/70 leading-relaxed max-w-2xl mx-auto font-medium">
              Забравете за дебелите хартиени папки и хаотичните записки. „БАБХ Спокойствие“ дигитализира целия Ви HACCP архив, ДХП дневници и обучения в едно модерно уеб приложение.
            </p>
            <div className="flex items-center justify-center gap-6 pt-2">
              <div className="text-center">
                <span className="block text-2xl font-black text-brand-gold font-sans">24/7</span>
                <span className="text-[10px] uppercase tracking-widest text-white/50 font-bold">Смарт Контрол</span>
              </div>
              <div className="w-px h-8 bg-white/10"></div>
              <div className="text-center">
                <span className="block text-2xl font-black text-brand-gold font-sans">99.8%</span>
                <span className="text-[10px] uppercase tracking-widest text-white/50 font-bold">Одобрени дневници</span>
              </div>
              <div className="w-px h-8 bg-white/10"></div>
              <div className="text-center">
                <span className="block text-2xl font-black text-brand-gold font-sans">100%</span>
                <span className="text-[10px] uppercase tracking-widest text-white/50 font-bold">БАБХ Гаранция</span>
              </div>
            </div>
          </div>
          </>
        )}
      </section>

      {/* 2. AUTHENTICATION SCREENS (LOGIN / REGISTER / APPLY) - Hidden on print */}
      {!isLoggedIn && (
        <div className="max-w-7xl mx-auto mt-12 px-4 sm:px-6 lg:px-8 print:hidden animate-fade-in relative z-10">
          {isPendingApproval ? (
            <div className="max-w-xl mx-auto bg-[#FDFBF7] border border-brand-gold/45 p-8 rounded-2xl shadow-xl space-y-6 text-center animate-fade-in text-brand-dark">
              <div className="relative w-16 h-16 mx-auto">
                <div className="absolute inset-0 rounded-full bg-brand-gold/10 animate-ping"></div>
                <div className="relative w-16 h-16 rounded-full bg-brand-gold/25 text-brand-gold flex items-center justify-center border border-brand-gold/45">
                  <Clock className="h-8 w-8 animate-spin" style={{ animationDuration: '6s' }} />
                </div>
              </div>
              
              <div className="space-y-2">
                <h2 className="font-serif text-2xl font-bold text-brand-green">Профилът Ви чака одобрение</h2>
                <p className="text-xs text-brand-gold-dark font-bold uppercase tracking-widest">Статус: В процес на разглеждане</p>
                <p className="text-sm text-brand-dark/90 max-w-md mx-auto leading-relaxed pt-2">
                  Заявлението за обект <span className="font-bold text-brand-green">{pendingFirmName || "Вашия обект"}</span> е регистрирано успешно с имейл <code className="bg-[#FAF6EE] border border-brand-gold/30 px-1.5 py-0.5 rounded font-mono text-xs text-brand-dark">{pendingEmail}</code>.
                </p>
                <p className="text-xs text-brand-dark/75 max-w-sm mx-auto leading-normal">
                  За да се гарантира съответствието на НАССР документацията, д-р Данка Николова трябва лично да прегледа описаната дейност на обекта и да активира акаунта Ви. Това обикновено отнема до 24 часа.
                </p>
              </div>

              {/* Visual Process Timeline */}
              <div className="grid grid-cols-3 gap-2 py-4 relative">
                <div className="absolute top-1/2 left-[15%] right-[15%] h-[1px] bg-brand-green/20 -z-10"></div>
                <div className="space-y-1.5">
                  <div className="w-6 h-6 rounded-full bg-brand-green text-white flex items-center justify-center text-[10px] font-bold mx-auto border border-brand-green">✓</div>
                  <span className="text-[9px] font-bold uppercase block text-brand-dark/70">1. Кандидатстване</span>
                </div>
                <div className="space-y-1.5">
                  <div className="w-6 h-6 rounded-full bg-brand-gold text-brand-green flex items-center justify-center text-[10px] font-bold mx-auto border border-brand-gold animate-pulse">2</div>
                  <span className="text-[9px] font-bold uppercase block text-brand-green font-bold">2. Преглед</span>
                </div>
                <div className="space-y-1.5">
                  <div className="w-6 h-6 rounded-full bg-[#FAF6EE] text-brand-dark/50 flex items-center justify-center text-[10px] font-bold mx-auto border border-brand-gold/30">3</div>
                  <span className="text-[9px] font-bold uppercase block text-brand-dark/50">3. Одобрение & Вход</span>
                </div>
              </div>

              <div className="pt-2">
                <button
                  onClick={() => { setIsPendingApproval(false); setAuthMode("login"); }}
                  className="text-xs text-brand-dark/60 hover:text-brand-green font-semibold underline cursor-pointer transition-colors duration-200"
                >
                  ← Обратно към Вход
                </button>
              </div>
            </div>
          ) : (
            
            <div className="space-y-12 pb-12">


              {/* Bento Grid Layout */}
              <div className="flex flex-col xl:grid xl:grid-cols-3 gap-6 xl:gap-8 items-start relative z-10 max-w-6xl mx-auto">
              
                {/* LEFT COLUMN: 3 Animated Panels */}
                <div className="space-y-6 order-2 xl:order-1 w-full mt-8 xl:mt-0">
                  {/* Panel 1: HACCP Monitor */}
                  <div className="bg-white/[0.03] backdrop-blur-3xl border border-white/10 p-6 rounded-3xl shadow-xl relative overflow-hidden transition-transform duration-500 hover:-translate-y-1">
                    <div className="absolute top-0 right-0 w-32 h-32 bg-emerald-500/10 rounded-full blur-[50px] pointer-events-none"></div>
                    <div className="flex items-center justify-between mb-4 relative z-10">
                      <span className="text-[10px] font-black text-white/80 uppercase tracking-wider flex items-center gap-1.5">
                        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-emerald-400"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"></polyline></svg>
                        HACCP Монитор
                      </span>
                      <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400 font-bold animate-pulse">ОПТИМАЛНО</span>
                    </div>
                    <div className="flex justify-center py-2 relative z-10">
                      <div className="relative w-20 h-20">
                        <svg className="w-full h-full transform -rotate-90 animate-[spin_10s_linear_infinite]" viewBox="0 0 36 36">
                          <path className="text-white/10" strokeWidth="3" stroke="currentColor" fill="none" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" />
                          <path className="text-emerald-400" strokeWidth="3" strokeDasharray="98, 100" strokeLinecap="round" stroke="currentColor" fill="none" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" />
                        </svg>
                        <div className="absolute inset-0 flex items-center justify-center flex-col">
                          <span className="text-base font-black text-white font-mono">98%</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Panel 2: Logbooks */}
                  <div className="bg-white/[0.03] backdrop-blur-3xl border border-white/10 p-6 rounded-3xl shadow-xl relative overflow-hidden transition-transform duration-500 hover:-translate-y-1">
                    <div className="absolute bottom-0 left-0 w-32 h-32 bg-brand-gold/10 rounded-full blur-[50px] pointer-events-none"></div>
                    <div className="flex items-center justify-between mb-4 relative z-10">
                      <span className="text-[10px] font-black text-white/80 uppercase tracking-wider flex items-center gap-1.5">
                        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-brand-gold"><polyline points="20 6 9 17 4 12"></polyline></svg>
                        Дигитални Дневници
                      </span>
                    </div>
                    <div className="space-y-3 relative z-10">
                       <div className="bg-white/5 border border-white/5 p-2 rounded-lg flex items-center gap-2">
                         <div className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></div>
                         <span className="text-[9px] text-white/80 font-mono">t° Хладилник: 2.1°C (OK)</span>
                       </div>
                       <div className="bg-white/5 border border-white/5 p-2 rounded-lg flex items-center gap-2 opacity-70">
                         <div className="w-1.5 h-1.5 rounded-full bg-emerald-400"></div>
                         <span className="text-[9px] text-white/80 font-mono">Почистване: Завършено</span>
                       </div>
                       <div className="bg-white/5 border border-white/5 p-2 rounded-lg flex items-center gap-2 opacity-40">
                         <div className="w-1.5 h-1.5 rounded-full bg-emerald-400"></div>
                         <span className="text-[9px] text-white/80 font-mono">Доставка #12: Одобрена</span>
                       </div>
                    </div>
                  </div>
                  {/* Panel 3: Cloud Archive */}
                  <div className="bg-white/[0.03] backdrop-blur-3xl border border-white/10 p-6 rounded-3xl shadow-xl relative overflow-hidden transition-transform duration-500 hover:-translate-y-1">
                    <div className="absolute top-0 left-0 w-32 h-32 bg-purple-500/10 rounded-full blur-[50px] pointer-events-none"></div>
                    <div className="flex items-center justify-between mb-4 relative z-10">
                      <span className="text-[10px] font-black text-white/80 uppercase tracking-wider flex items-center gap-1.5">
                        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-purple-400"><path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"></path><path d="M12 12v9"></path><path d="m8 17 4-4 4 4"></path></svg>
                        Облачен Архив
                      </span>
                      <span className="text-[9px] px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-400 font-bold">256-BIT КРИПТИРАН</span>
                    </div>
                    <div className="space-y-2 relative z-10">
                       <div className="bg-white/5 border border-white/5 p-2 rounded-lg flex items-center gap-3">
                         <div className="w-6 h-6 rounded bg-purple-500/20 flex items-center justify-center text-[10px]">📄</div>
                         <div>
                           <div className="text-[9px] text-white/90 font-bold">Удостоверение_БАБХ.pdf</div>
                           <div className="text-[7px] text-white/50">Качено преди 2 дни</div>
                         </div>
                       </div>
                       <div className="bg-white/5 border border-white/5 p-2 rounded-lg flex items-center gap-3 opacity-60">
                         <div className="w-6 h-6 rounded bg-purple-500/20 flex items-center justify-center text-[10px]">📄</div>
                         <div>
                           <div className="text-[9px] text-white/90 font-bold">Договор_ДДД.pdf</div>
                           <div className="text-[7px] text-white/50">Качено преди 1 седмица</div>
                         </div>
                       </div>
                    </div>
                  </div>

                </div>

                {/* CENTER COLUMN: Login/Register Card */}
                <div className="xl:col-span-1 relative z-20 flex flex-col w-full mx-auto max-w-lg order-1 xl:order-2">

                <div className={`bg-white/[0.03] backdrop-blur-3xl text-white p-6 sm:p-8 rounded-3xl shadow-2xl space-y-6 relative overflow-hidden border border-white/10 transition-all duration-500 ${authMode === "register" ? "h-full flex flex-col justify-center" : ""}`}>
                  
                  {/* Decorative gradients */}
                  <div className="absolute top-0 right-0 w-64 h-64 bg-brand-gold/20 rounded-full blur-[80px] -mr-20 -mt-20 pointer-events-none"></div>
                  <div className="absolute bottom-0 left-0 w-64 h-64 bg-[#00ffcc]/10 rounded-full blur-[80px] -ml-20 -mb-20 pointer-events-none"></div>

                  <div className="relative z-10 space-y-6">
                    {/* Form Tabs Switcher */}
                    <div className="flex bg-black/25 backdrop-blur-md border border-white/10 p-1.5 rounded-2xl gap-1 shadow-inner">
                      <button 
                        type="button"
                        onClick={() => setAuthMode("login")}
                        className={`flex-1 text-center py-2.5 text-[10px] sm:text-xs font-black uppercase tracking-wider rounded-xl transition-all duration-300 cursor-pointer border-0 ${authMode === "login" ? "bg-brand-gold text-brand-green shadow-lg shadow-brand-gold/25" : "text-white/70 hover:text-white hover:bg-white/5"}`}
                      >
                        Вход
                      </button>
                      <button 
                        type="button"
                        onClick={() => setAuthMode("register")}
                        className={`flex-1 text-center py-2.5 text-[10px] sm:text-xs font-black uppercase tracking-wider rounded-xl transition-all duration-300 cursor-pointer border-0 ${authMode === "register" ? "bg-brand-gold text-brand-green shadow-lg shadow-brand-gold/25" : "text-white/70 hover:text-white hover:bg-white/5"}`}
                      >
                        Регистрация
                      </button>
                    </div>

                    {authMode === "login" && (
                      <div className="space-y-5 animate-fade-in text-left">
                        <div className="space-y-1">
                          <h3 className="font-serif text-xl font-bold text-white">Вход в портала</h3>
                          <p className="text-[11px] text-white/70 font-medium">Въведете акаунта си за достъп до Вашите БАБХ дневници и папки.</p>
                        </div>
                        
                        <form onSubmit={handleSignIn} className="space-y-4 font-sans">
                          <div className="space-y-1.5">
                            <label className="text-[10px] font-black text-white/70 uppercase tracking-widest block pl-0.5">Имейл адрес</label>
                            <input 
                              type="email" 
                              required 
                              value={authEmail} 
                              onChange={(e) => setAuthEmail(e.target.value)} 
                              placeholder="name@business.com" 
                              className="w-full text-xs px-3.5 py-3 rounded-xl border border-white/10 focus:outline-none focus:ring-2 focus:ring-brand-gold/50 focus:border-brand-gold bg-black/20 backdrop-blur-md transition-all text-white placeholder-white/30 shadow-sm"
                            />
                          </div>
                          <div className="space-y-1.5">
                            <label className="text-[10px] font-black text-white/70 uppercase tracking-widest block pl-0.5">Парола</label>
                            <PasswordInput 
                              required 
                              value={authPassword} 
                              onChange={(e) => setAuthPassword(e.target.value)} 
                              placeholder="••••••••" 
                              className="w-full text-xs px-3.5 py-3 rounded-xl border border-white/10 focus:outline-none focus:ring-2 focus:ring-brand-gold/50 focus:border-brand-gold bg-black/20 backdrop-blur-md transition-all text-white placeholder-white/30 shadow-sm"
                            />
                          </div>
                          <button
                            type="submit"
                            className="w-full bg-brand-gold hover:bg-brand-gold/90 text-brand-green font-black text-xs uppercase tracking-wider py-4 rounded-xl transition-all cursor-pointer shadow-lg shadow-brand-gold/20 border-0 hover:scale-[1.01] active:scale-[0.99] duration-150 mt-2"
                          >
                            Влизане в системата
                          </button>
                          <button
                            type="button"
                            onClick={handleForgotPassword}
                            className="w-full text-center text-[11px] text-white/60 hover:text-brand-gold underline underline-offset-4 transition-colors duration-200 cursor-pointer pt-1"
                          >
                            Забравена парола?
                          </button>
                        </form>
                      </div>
                    )}

                    {authMode === "register" && (
                      <div className="space-y-5 animate-fade-in text-left">
                        <div className="space-y-1">
                          <h3 className="font-serif text-xl font-bold text-white">Регистрация (14 дни безплатен тест)</h3>
                          <p className="text-[11px] text-white/70 font-medium">
                            Създайте профил за Вашия обект и получете незабавен 14-дневен пробен достъп до всички дневници и документи.
                          </p>
                        </div>
                        
                        <form onSubmit={handleRegisterAndApply} className="space-y-4 font-sans">
                          {/* Section: Account Info */}
                          <div className="bg-black/20 p-4 rounded-2xl border border-white/10 space-y-3.5 shadow-sm">
                            <span className="text-[9px] font-black text-brand-gold uppercase tracking-widest block pl-0.5 border-b border-white/10 pb-1">1. Данни за Профила</span>
                            
                            <div className="space-y-1">
                              <label className="text-[10px] font-black text-white/70 uppercase tracking-widest block pl-0.5">Имейл адрес *</label>
                              <input 
                                type="email" 
                                required 
                                value={regEmail} 
                                onChange={(e) => setRegEmail(e.target.value)} 
                                placeholder="name@business.com" 
                                className="w-full text-xs px-3.5 py-2.5 rounded-xl border border-white/10 focus:outline-none focus:ring-2 focus:ring-brand-gold/50 focus:border-brand-gold bg-black/20 backdrop-blur-md transition-all text-white placeholder-white/30 shadow-sm"
                              />
                            </div>

                            <div className="grid grid-cols-2 gap-3">
                              <div className="space-y-1">
                                <label className="text-[10px] font-black text-white/70 uppercase tracking-widest block pl-0.5">Парола *</label>
                                <PasswordInput 
                                  required 
                                  value={regPassword} 
                                  onChange={(e) => setRegPassword(e.target.value)} 
                                  placeholder="••••••••" 
                                  className="w-full text-xs px-3.5 py-2.5 rounded-xl border border-white/10 focus:outline-none focus:ring-2 focus:ring-brand-gold/50 focus:border-brand-gold bg-black/20 backdrop-blur-md transition-all text-white placeholder-white/30 shadow-sm"
                                />
                              </div>
                              <div className="space-y-1">
                                <label className="text-[10px] font-black text-white/70 uppercase tracking-widest block pl-0.5">Повторете парола *</label>
                                <PasswordInput 
                                  required 
                                  value={regConfirmPassword} 
                                  onChange={(e) => setRegConfirmPassword(e.target.value)} 
                                  placeholder="••••••••" 
                                  className="w-full text-xs px-3.5 py-2.5 rounded-xl border border-white/10 focus:outline-none focus:ring-2 focus:ring-brand-gold/50 focus:border-brand-gold bg-black/20 backdrop-blur-md transition-all text-white placeholder-white/30 shadow-sm"
                                />
                              </div>
                            </div>
                          </div>

                          {/* Section: Business Activity Info */}
                          <div className="bg-black/20 p-4 rounded-2xl border border-white/10 space-y-3.5 shadow-sm">
                            <span className="text-[9px] font-black text-brand-gold uppercase tracking-widest block pl-0.5 border-b border-white/10 pb-1">2. Данни за Обекта & Кандидатстване</span>
                            
                            <div className="space-y-1">
                              <label className="text-[10px] font-black text-white/70 uppercase tracking-widest block pl-0.5">Име на Обект / Фирма *</label>
                              <input 
                                type="text" 
                                required 
                                value={applyFirmName} 
                                onChange={(e) => setApplyFirmName(e.target.value)} 
                                placeholder="напр. Ресторант Витоша" 
                                className="w-full text-xs px-3.5 py-2.5 rounded-xl border border-white/10 focus:outline-none focus:ring-2 focus:ring-brand-gold/50 focus:border-brand-gold bg-black/20 backdrop-blur-md transition-all text-white placeholder-white/30 shadow-sm"
                              />
                            </div>

                            <div className="grid grid-cols-2 gap-3">
                              <div className="space-y-1 col-span-2 sm:col-span-1">
                                <label className="text-[10px] font-black text-white/70 uppercase tracking-widest block pl-0.5">ЕИК / Булстат <span className="text-red-400">*</span></label>
                                <input 
                                  type="text" 
                                  inputMode="numeric"
                                  required
                                  value={applyEik} 
                                  onChange={(e) => setApplyEik(e.target.value)} 
                                  placeholder="9 или 13 цифри" 
                                  className="w-full text-xs px-3.5 py-2.5 rounded-xl border border-white/10 focus:outline-none focus:ring-2 focus:ring-brand-gold/50 focus:border-brand-gold bg-black/20 backdrop-blur-md transition-all text-white placeholder-white/30 shadow-sm font-mono"
                                />
                              </div>
                              <div className="space-y-1 col-span-2 sm:col-span-1">
                                <label className="text-[10px] font-black text-white/70 uppercase tracking-widest block pl-0.5">Основен Сектор</label>
                                <select 
                                  value={applySector} 
                                  onChange={(e) => {
                                    const newSector = e.target.value;
                                    setApplySector(newSector);
                                    setApplyNiche(BUSINESS_CATEGORIES[newSector][0]);
                                  }} 
                                  className="w-full text-xs px-3 py-2.5 rounded-xl border border-white/10 focus:outline-none focus:ring-2 focus:ring-brand-gold/50 focus:border-brand-gold bg-black/25 transition-all text-white font-medium cursor-pointer"
                                >
                                  {Object.keys(BUSINESS_CATEGORIES).map(sector => (
                                    <option key={sector} value={sector} className="bg-brand-green text-white">{sector}</option>
                                  ))}
                                </select>
                              </div>
                              <div className="space-y-1 col-span-2">
                                <label className="text-[10px] font-black text-white/70 uppercase tracking-widest block pl-0.5">Специфичен Обект / Категория</label>
                                <select 
                                  value={applyNiche} 
                                  onChange={(e) => setApplyNiche(e.target.value)} 
                                  className="w-full text-xs px-3 py-2.5 rounded-xl border border-white/10 focus:outline-none focus:ring-2 focus:ring-brand-gold/50 focus:border-brand-gold bg-black/25 transition-all text-white font-medium cursor-pointer"
                                >
                                  {BUSINESS_CATEGORIES[applySector]?.map(niche => (
                                    <option key={niche} value={niche} className="bg-brand-green text-white">{niche}</option>
                                  ))}
                                </select>
                              </div>
                            </div>

                            <div className="grid grid-cols-2 gap-3">
                              <div className="space-y-1">
                                <label className="text-[10px] font-black text-white/70 uppercase tracking-widest block pl-0.5">Лице за контакт *</label>
                                <input 
                                  type="text" 
                                  required 
                                  value={applyContact} 
                                  onChange={(e) => setApplyContact(e.target.value)} 
                                  placeholder="Иван Петров" 
                                  className="w-full text-xs px-3.5 py-2.5 rounded-xl border border-white/10 focus:outline-none focus:ring-2 focus:ring-brand-gold/50 focus:border-brand-gold bg-black/20 backdrop-blur-md transition-all text-white placeholder-white/30 shadow-sm"
                                />
                              </div>
                              <div className="space-y-1">
                                <label className="text-[10px] font-black text-white/70 uppercase tracking-widest block pl-0.5">Телефон *</label>
                                <input 
                                  type="tel" 
                                  required 
                                  value={applyPhone} 
                                  onChange={(e) => setApplyPhone(e.target.value)} 
                                  placeholder="0888123456" 
                                  className="w-full text-xs px-3.5 py-2.5 rounded-xl border border-white/10 focus:outline-none focus:ring-2 focus:ring-brand-gold/50 focus:border-brand-gold bg-black/20 backdrop-blur-md transition-all text-white placeholder-white/30 shadow-sm font-mono"
                                />
                              </div>
                            </div>

                            <div className="space-y-1">
                              <label className="text-[10px] font-black text-white/70 uppercase tracking-widest block pl-0.5">Адрес на обекта *</label>
                              <input
                                type="text"
                                required
                                value={applyAddress}
                                onChange={(e) => setApplyAddress(e.target.value)}
                                placeholder="гр. София, ул. Витоша 12"
                                className="w-full text-xs px-3.5 py-2.5 rounded-xl border border-white/10 focus:outline-none focus:ring-2 focus:ring-brand-gold/50 focus:border-brand-gold bg-black/20 backdrop-blur-md transition-all text-white placeholder-white/30 shadow-sm"
                              />
                            </div>

                            <div className="space-y-1">
                              <label className="text-[10px] font-black text-white/70 uppercase tracking-widest block pl-0.5">Опишете дейността си *</label>
                              <textarea
                                required
                                value={applyDesc}
                                onChange={(e) => setApplyDesc(e.target.value)}
                                placeholder="Опишете накратко обекта: брой места, специфично меню (месо, риба, млечни), капацитет, оборудване..."
                                rows={4}
                                className="w-full text-xs px-3.5 py-2.5 rounded-xl border border-white/10 focus:outline-none focus:ring-2 focus:ring-brand-gold/50 focus:border-brand-gold bg-black/20 backdrop-blur-md transition-all text-white placeholder-white/30 leading-relaxed resize-none shadow-sm"
                              />
                            </div>
                          </div>

                          <button 
                            type="submit" 
                            className="w-full bg-brand-gold hover:bg-brand-gold/90 text-brand-green font-black text-xs uppercase tracking-wider py-4 rounded-xl transition-all cursor-pointer shadow-lg shadow-brand-gold/20 border-0 hover:scale-[1.01] active:scale-[0.99] duration-150 mt-3"
                          >
                            Тествай за 14 дни безплатно!
                          </button>
                        </form>
                      </div>
                    )}
                  </div>

                </div>
              </div>

                {/* RIGHT COLUMN: 2 Animated Panels */}
                <div className="space-y-6 order-3 xl:order-3 w-full mt-6 xl:mt-0">
                  {/* Panel 3: Audit */}
                  <div className="bg-white/[0.03] backdrop-blur-3xl border border-white/10 p-6 rounded-3xl shadow-xl relative overflow-hidden transition-transform duration-500 hover:-translate-y-1">
                    <div className="absolute top-0 right-0 w-32 h-32 bg-blue-500/10 rounded-full blur-[50px] pointer-events-none"></div>
                    <div className="flex items-center justify-between mb-4 relative z-10">
                      <span className="text-[10px] font-black text-white/80 uppercase tracking-wider flex items-center gap-1.5">
                        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-blue-400"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"></path><polyline points="14 2 14 8 20 8"></polyline><path d="m9 15 2 2 4-4"></path></svg>
                        БАБХ Одит
                      </span>
                      <span className="text-[9px] text-blue-400 font-bold uppercase tracking-wider animate-pulse">ОДОБРЕН</span>
                    </div>
                    <div className="bg-white/5 p-3 rounded-xl border border-white/5 space-y-2 relative z-10 overflow-hidden">
                      <div className="absolute left-0 top-0 w-full h-0.5 bg-blue-400/50 shadow-[0_0_10px_rgba(96,165,250,0.8)] animate-pulse"></div>
                      <span className="text-[8px] text-white/40 font-bold uppercase tracking-wider block">Официален Статус:</span>
                      <h5 className="text-[10px] font-bold text-white">„Обектът разполага с пълна дигитална HACCP система.“</h5>
                    </div>
                  </div>

                  {/* Panel 4: Training */}
                  <div className="bg-white/[0.03] backdrop-blur-3xl border border-white/10 p-6 rounded-3xl shadow-xl relative overflow-hidden transition-transform duration-500 hover:-translate-y-1">
                    <div className="absolute bottom-0 left-0 w-32 h-32 bg-rose-500/10 rounded-full blur-[50px] pointer-events-none"></div>
                    <div className="flex items-center justify-between mb-4 relative z-10">
                      <span className="text-[10px] font-black text-white/80 uppercase tracking-wider flex items-center gap-1.5">
                        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-rose-400"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"></path><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"></path></svg>
                        Обучения
                      </span>
                      <span className="text-[9px] text-rose-400 font-bold uppercase tracking-wider">3/3 ЗАВЪРШЕНИ</span>
                    </div>
                    <div className="space-y-3 relative z-10">
                      <div className="space-y-1.5">
                        <div className="flex justify-between text-[8px] font-bold text-white/50 uppercase">
                          <span>Хигиена</span>
                          <span className="text-rose-400">100%</span>
                        </div>
                        <div className="w-full bg-white/5 h-1.5 rounded-full overflow-hidden">
                          <div className="bg-rose-400 h-full w-full shadow-[0_0_10px_rgba(251,113,133,0.5)]"></div>
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <div className="flex justify-between text-[8px] font-bold text-white/50 uppercase">
                          <span>Алергени</span>
                          <span className="text-rose-400">100%</span>
                        </div>
                        <div className="w-full bg-white/5 h-1.5 rounded-full overflow-hidden">
                          <div className="bg-rose-400 h-full w-full shadow-[0_0_10px_rgba(251,113,133,0.5)]"></div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Panel 5: Chat */}
                  <div className="bg-white/[0.03] backdrop-blur-3xl border border-white/10 p-6 rounded-3xl shadow-xl relative overflow-hidden transition-transform duration-500 hover:-translate-y-1">
                    <div className="absolute top-0 right-0 w-32 h-32 bg-brand-gold/10 rounded-full blur-[50px] pointer-events-none"></div>
                    <div className="flex items-center justify-between mb-4 relative z-10">
                      <span className="text-[10px] font-black text-white/80 uppercase tracking-wider flex items-center gap-1.5">
                        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-brand-gold"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>
                        Чат с Д-р Данка Николова
                      </span>
                      <span className="relative flex h-2 w-2">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                      </span>
                    </div>
                    <div className="space-y-3 relative z-10">
                       <div className="bg-white/5 border border-white/5 p-3 rounded-2xl rounded-tl-sm w-[85%]">
                         <div className="text-[9px] text-white/90 leading-relaxed">Здравейте! Виждам, че днес имате инспекция от БАБХ. Нуждаете ли се от съдействие?</div>
                         <div className="text-[7px] text-white/40 text-right mt-1">10:42 ч.</div>
                       </div>
                       <div className="bg-brand-gold border border-brand-gold/80 p-3 rounded-2xl rounded-tr-sm w-[85%] ml-auto shadow-md">
                         <div className="text-[9px] text-brand-dark font-bold leading-relaxed">Да, проверяват ни температурите в момента. Всичко е в дневниците!</div>
                         <div className="text-[7px] text-brand-dark/70 font-semibold text-right mt-1">10:45 ч.</div>
                       </div>
                    </div>
                  </div>
                </div>
              
            </div>
          </div>
          )}
        </div>
      )}                        {/* 3. LOGGED-IN DASHBOARD */}
      {isLoggedIn && (
        <div className="max-w-[1800px] mx-auto mt-8 px-4 sm:px-6 lg:px-8">

          {/* Missing Firm Data banner — shown when user has a subscription or trial but missing firm/object details */}
          {userRole === "user" && (() => {
            const me = usersList.find(u => u.email.toLowerCase() === currentUserEmail.toLowerCase());
            const hasSub = me && me.subscriptionStatus && me.subscriptionStatus !== "none";
            const isIncomplete = !me?.firmName || me.firmName.trim() === "" || !me?.address || me.address.trim() === "";
            if (!hasSub || !isIncomplete) return null;
            return (
              <div className="mb-6 rounded-2xl border bg-amber-50 border-amber-300 p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center gap-3 shadow-sm">
                <AlertTriangle className="h-6 w-6 text-amber-600 shrink-0 mt-0.5" />
                <div className="flex-1 text-sm">
                  <p className="font-bold text-amber-900 mb-0.5">
                    Моля, въведете данните на фирмата и обекта
                  </p>
                  <p className="text-xs text-amber-800 leading-relaxed">
                    Заявихте/закупихте абонамент, но все още нямате въведени данни за обекта (име на фирма, ЕИК, адрес). Данните са необходими за изготвяне на Вашите дневници и документация.
                  </p>
                </div>
                <button
                  onClick={() => {
                    setApplyFirmName(me?.firmName || "");
                    setApplyEik(me?.eik || "");
                    setApplyContact(me?.contact || me?.manager || "");
                    setApplyPhone(me?.phone || "");
                    setApplyAddress(me?.address || "");
                    setApplyDesc(me?.desc || "");
                    setSubApplyOpen(true);
                  }}
                  className="text-xs font-bold uppercase tracking-wider px-4 py-2.5 rounded-full bg-brand-gold text-brand-dark hover:bg-brand-gold-light transition-colors cursor-pointer whitespace-nowrap shadow-md border-0 shrink-0"
                >
                  Попълни данни за фирмата
                </button>
              </div>
            );
          })()}

          {/* Subscription PAYMENT banner — clients in awaiting_payment state.
              Shown on every tab so the buyer always sees the call to pay. */}
          {userRole === "user" && (() => {
            const me = usersList.find(u => u.email.toLowerCase() === currentUserEmail.toLowerCase());
            if (me?.subscriptionStatus !== "awaiting_payment" && !me?.requestedPlan) return null;
            const fee = me?.subscriptionFeeEur ?? 0;
            const reqName = me?.requestedPlan ? PLAN_BY_ID[me.requestedPlan].name : null;
            return (
              <div className="mb-6 rounded-2xl border bg-gradient-to-r from-brand-gold/20 to-brand-gold/10 border-brand-gold/40 p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center gap-3">
                <Building className="h-6 w-6 text-brand-gold shrink-0" />
                <div className="flex-1 text-sm">
                  <p className="font-bold text-brand-green mb-0.5">
                    {reqName ? `${cardPayments ? "Избрахте" : "Заявихте"} план „${reqName}“` : cardPayments ? "Остава само плащането" : "Заявлението Ви за абонамент е одобрено!"}
                  </p>
                  <p className="text-xs text-brand-dark/70">
                    {cardPayments ? (
                      <>Платете <strong className="text-brand-green">{fee.toFixed(2)} €</strong> / месец с карта — планът се активира веднага.</>
                    ) : (
                      <>За да активирате плана, моля направете банков превод на стойност <strong className="text-brand-green">{fee.toFixed(2)} €</strong> (1 месец). Достъпът се активира след получаване на превода.</>
                    )}
                  </p>
                </div>
                <button
                  onClick={() => { setSubPayOpen(true); }}
                  className="text-xs font-bold uppercase tracking-wider px-4 py-2.5 rounded-full bg-brand-gold text-brand-dark hover:bg-brand-gold-light transition-colors cursor-pointer whitespace-nowrap shadow-md shadow-brand-gold/20 border-0"
                >
                  {cardPayments ? `Плати ${formatEur(fee)}` : "Данни за превод"}
                </button>
              </div>
            );
          })()}


          {/* Bank-transfer details modal for a pending package */}
          {payEnrollment && (
            <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto" onClick={() => setPayEnrollment(null)}>
              <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl my-8 overflow-hidden" onClick={(e) => e.stopPropagation()}>
                <div className="relative bg-gradient-to-br from-brand-green to-brand-green/80 text-white p-6 pr-16 flex items-start gap-3">
                  <div className="p-2.5 bg-white/10 rounded-xl shrink-0">{cardPayments ? <Lock className="h-5 w-5" /> : <Landmark className="h-5 w-5" />}</div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-black uppercase tracking-[0.2em] text-brand-gold">{cardPayments ? "Плащане" : "Плащане по банков път"}</div>
                    <div className="font-serif text-base sm:text-lg font-bold leading-snug break-words">{payEnrollment.trainingTitle}</div>
                  </div>
                  <button onClick={() => setPayEnrollment(null)} aria-label="Затвори" className="absolute top-4 right-4 inline-flex items-center justify-center w-9 h-9 rounded-full bg-white/10 hover:bg-white/25 text-white transition-colors cursor-pointer shrink-0"><X className="h-5 w-5" /></button>
                </div>
                <div className="p-6 space-y-4">
                  {cardPayments ? (
                    <>
                      <div className="bg-brand-light/50 rounded-xl p-4 border border-brand-green/5 flex items-center justify-between">
                        <span className="text-sm font-bold text-brand-green">Общо за плащане</span>
                        <span className="font-serif text-2xl font-bold text-brand-gold whitespace-nowrap ml-3">{payEnrollment.priceEur.toFixed(2)} €</span>
                      </div>
                      <CardPayButton
                        enrollmentId={payEnrollment.id}
                        amountLabel={`${payEnrollment.priceEur.toFixed(2)} €`}
                        returnPath="/profile"
                        consentKind={payEnrollment.trainingType === "zoom" || LIVE_COURSES.some(l => l.slug === payEnrollment.trainingId) ? "service" : "digital"}
                      />
                    </>
                  ) : (
                    <>
                      <BankTransferNotice amount={`${payEnrollment.priceEur.toFixed(2)} €`} reference={`${payEnrollment.email} — ${payEnrollment.trainingTitle}`} />
                      <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-900 leading-relaxed">
                        <strong>Активиране:</strong> До <strong>24 часа</strong> след постъпване на плащането пакетът се отключва в „Моите обучения".
                      </div>
                      <button onClick={() => setPayEnrollment(null)} className="w-full px-6 py-3 rounded-full bg-brand-green text-white font-bold text-xs uppercase tracking-wider hover:bg-brand-green/90 transition-colors cursor-pointer">Затвори</button>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* In-profile video player for external-link videos (YouTube/Vimeo).
              Only reachable from a purchased material's card, so it's gated. */}
          {watchLinkSlug && videoLinks[watchLinkSlug] && (() => {
            const mat = LIBRARY_MATERIALS.find(m => m.slug === watchLinkSlug);
            return (
              <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setWatchLinkSlug(null)}>
                <div className="bg-brand-dark rounded-2xl w-full max-w-4xl shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
                  <div className="flex items-center justify-between gap-3 px-4 py-3 bg-brand-green text-white">
                    <div className="font-serif text-sm font-bold truncate">{mat?.title ?? "Видео обучение"}</div>
                    <button onClick={() => setWatchLinkSlug(null)} aria-label="Затвори" className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-white/10 hover:bg-white/25 text-white transition-colors cursor-pointer shrink-0"><X className="h-4 w-4" /></button>
                  </div>
                  <div className="relative w-full" style={{ aspectRatio: "16 / 9" }}>
                    <iframe
                      src={toEmbedUrl(videoLinks[watchLinkSlug])}
                      title={mat?.title ?? "video"}
                      className="absolute inset-0 w-full h-full"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                    />
                  </div>
                  <p className="text-[10px] text-center text-white/50 py-2 flex items-center justify-center gap-1">
                    <ShieldCheck className="h-3 w-3 text-brand-gold/70" /> Само за гледане в профила
                  </p>
                </div>
              </div>
            );
          })()}

          {/* Subscription expiry warning banner — clients only */}
          {userRole === "user" && (() => {
            const me = usersList.find(u => u.email.toLowerCase() === currentUserEmail.toLowerCase());
            const d = daysUntilExpiry(me?.expiresAt);
            if (d === null || d > 14) return null;
            const isExpired = d < 0;
            return (
              <div className={`mb-6 rounded-2xl border p-4 sm:p-5 flex items-start gap-3 print:hidden ${isExpired ? "bg-red-50 border-red-300 text-red-900" : "bg-amber-50 border-amber-300 text-amber-900"}`}>
                <AlertTriangle className={`h-5 w-5 mt-0.5 shrink-0 ${isExpired ? "text-red-600" : "text-amber-600"}`} />
                <div className="flex-1 text-sm">
                  <p className="font-bold mb-1">
                    {isExpired ? "Абонаментът Ви е изтекъл" : d === 0 ? "Абонаментът Ви изтича днес" : `Абонаментът Ви изтича след ${d} дни`}
                  </p>
                  <p className="text-xs opacity-80">
                    {isExpired
                      ? "Свържете се с д-р Николова, за да възстановите достъпа си до системата."
                      : `Дата на изтичане: ${me?.expiresAt}. Свържете се с д-р Николова, за да поднови абонамента си.`}
                  </p>
                </div>
                <Link
                  href="/contact"
                  className="text-xs font-bold uppercase tracking-wider px-3 py-2 rounded-lg bg-brand-gold text-brand-dark hover:bg-brand-gold-light transition-colors cursor-pointer whitespace-nowrap"
                >
                  Свържи се
                </Link>
              </div>
            );
          })()}

          {/* Main Layout Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-[250px_minmax(0,1fr)] xl:grid-cols-[280px_minmax(0,1fr)] gap-6 xl:gap-8 items-start">
            
            {/* Left Sidebar Menu - Hidden on print */}
            <aside
              style={{ top: siteHeaderH + 8 }}
              className="sticky z-30 lg:relative lg:z-auto overflow-hidden bg-gradient-to-b from-[#0A1F18] via-[#0D271E] to-[#0F2E23] text-white border border-brand-gold/20 rounded-2xl lg:rounded-3xl p-2 lg:p-5 shadow-2xl shadow-brand-green/25 print:hidden">
              {/* Златист отблясък и фина линия — като навигацията и „Днешен план" */}
              <div className="pointer-events-none absolute -top-24 -right-20 w-64 h-64 rounded-full bg-brand-gold/15 blur-3xl" />
              <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-brand-gold/50 to-transparent" />
              {/* Мобилна лента: текущ раздел + бутон „Меню" */}
              <div ref={mobileBarRef} className="relative lg:hidden flex items-center gap-3 pl-3">
                <div className="flex-1 min-w-0">
                  <span className="block text-[9px] font-black uppercase tracking-[0.15em] text-white/50">Раздел</span>
                  <span className="block text-sm font-bold text-white truncate">{currentSectionLabel}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileNavOpen((o) => !o)}
                  aria-expanded={mobileNavOpen}
                  aria-controls="profile-mobile-nav"
                  className={`relative inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider border-0 cursor-pointer transition-colors ${mobileNavOpen ? "bg-white/10 text-white" : "bg-brand-gold text-brand-dark"}`}
                >
                  {mobileNavOpen ? <X className="h-4 w-4" /> : <List className="h-4 w-4" />}
                  {mobileNavOpen ? "Затвори" : "Меню"}
                  {!mobileNavOpen && mobileMenuAlert && (
                    <span className="absolute -top-1 -right-1 h-3 w-3 rounded-full bg-red-500 border-2 border-white animate-pulse" />
                  )}
                </button>
              </div>

              <div
                id="profile-mobile-nav"
                className={`relative ${mobileNavOpen ? "block" : "hidden"} lg:block mt-2 lg:mt-0 max-h-[70vh] overflow-y-auto lg:max-h-none lg:overflow-visible px-2 pb-2 lg:p-0 space-y-5`}
              >
              <div className="space-y-3">
                <div className="flex items-center gap-3 p-3 rounded-2xl bg-white/[0.05] border border-white/10">
                  <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-brand-gold to-[#E8D3AE] flex items-center justify-center text-brand-dark font-serif font-bold text-lg shrink-0 shadow-md shadow-brand-gold/20">
                    {userRole === "admin" ? "Д" : firmInfo.name?.substring(0, 1) || "К"}
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-sm font-bold text-white truncate">
                      {userRole === "admin" ? "д-р Данка Николова" : firmInfo.name || "Клиент"}
                    </h4>
                    <span className="text-[9px] font-black uppercase text-brand-gold tracking-[0.15em]">
                      {userRole === "admin" ? "Администратор" : "Клиентски портал"}
                    </span>
                  </div>
                </div>

                <span className="text-[9px] font-black uppercase text-white/40 tracking-[0.2em] block pt-1 pl-1">
                  Навигация
                </span>
                <nav
                  className="flex flex-col gap-1.5 font-sans"
                  onClick={(e) => {
                    if ((e.target as HTMLElement).closest("button")) goToContentOnMobile();
                  }}
                >
                  {userRole === "admin" ? (
                    <>
                      <button
                        onClick={() => setActiveAdminTab("candidates")}
                        className={`relative flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer text-left border-0 w-full ${activeAdminTab === "candidates" ? "relative bg-white/[0.09] text-white ring-1 ring-brand-gold/40 shadow-lg shadow-black/20 before:absolute before:left-0 before:top-2.5 before:bottom-2.5 before:w-1 before:rounded-r-full before:bg-brand-gold" : "bg-transparent text-white/70 hover:text-white hover:bg-white/[0.06] duration-200"}`}
                      >
                        <Clock className={`h-4 w-4 ${activeAdminTab === "candidates" ? "text-brand-gold" : "text-white/45"}`} />
                        Кандидати
                        {pendingCandidatesCount > 0 && (
                          <span className="absolute right-3 inline-flex items-center justify-center min-w-[18px] h-4 px-1 rounded-full bg-red-500 text-white text-[9px] font-black leading-none shadow-sm animate-pulse">
                            {pendingCandidatesCount}
                          </span>
                        )}
                      </button>
                      <button
                        onClick={() => setActiveAdminTab("bookings")}
                        className={`relative flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer text-left border-0 w-full ${activeAdminTab === "bookings" ? "relative bg-white/[0.09] text-white ring-1 ring-brand-gold/40 shadow-lg shadow-black/20 before:absolute before:left-0 before:top-2.5 before:bottom-2.5 before:w-1 before:rounded-r-full before:bg-brand-gold" : "bg-transparent text-white/70 hover:text-white hover:bg-white/[0.06] duration-200"}`}
                      >
                        <Calendar className={`h-4 w-4 ${activeAdminTab === "bookings" ? "text-brand-gold" : "text-white/45"}`} />
                        Консултации & Срещи
                        {pendingBookingsCount > 0 && (
                          <span className="absolute right-3 inline-flex items-center justify-center min-w-[18px] h-4 px-1 rounded-full bg-brand-gold text-brand-dark text-[9px] font-black leading-none shadow-sm animate-pulse">
                            {pendingBookingsCount}
                          </span>
                        )}
                      </button>
                      <button 
                        onClick={() => setActiveAdminTab("users")}
                        className={`flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer text-left border-0 w-full ${activeAdminTab === "users" ? "relative bg-white/[0.09] text-white ring-1 ring-brand-gold/40 shadow-lg shadow-black/20 before:absolute before:left-0 before:top-2.5 before:bottom-2.5 before:w-1 before:rounded-r-full before:bg-brand-gold" : "bg-transparent text-white/70 hover:text-white hover:bg-white/[0.06] duration-200"}`}
                      >
                        <Users className={`h-4 w-4 ${activeAdminTab === "users" ? "text-brand-gold" : "text-white/45"}`} />
                        Потребители
                      </button>
                      <button
                        onClick={() => setActiveAdminTab("materials")}
                        className={`flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer text-left border-0 w-full ${activeAdminTab === "materials" ? "relative bg-white/[0.09] text-white ring-1 ring-brand-gold/40 shadow-lg shadow-black/20 before:absolute before:left-0 before:top-2.5 before:bottom-2.5 before:w-1 before:rounded-r-full before:bg-brand-gold" : "bg-transparent text-white/70 hover:text-white hover:bg-white/[0.06] duration-200"}`}
                      >
                        <FileCheck className={`h-4 w-4 ${activeAdminTab === "materials" ? "text-brand-gold" : "text-white/45"}`} />
                        Материали & Тестове
                      </button>
                      <button
                        onClick={() => setActiveAdminTab("courses")}
                        className={`flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer text-left border-0 w-full ${activeAdminTab === "courses" ? "relative bg-white/[0.09] text-white ring-1 ring-brand-gold/40 shadow-lg shadow-black/20 before:absolute before:left-0 before:top-2.5 before:bottom-2.5 before:w-1 before:rounded-r-full before:bg-brand-gold" : "bg-transparent text-white/70 hover:text-white hover:bg-white/[0.06] duration-200"}`}
                      >
                        <BookOpen className={`h-4 w-4 ${activeAdminTab === "courses" ? "text-brand-gold" : "text-white/45"}`} />
                        Курсове (Книжарница)
                      </button>
                      <button
                        onClick={() => setActiveAdminTab("trainings")}
                        className={`flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer text-left border-0 w-full ${activeAdminTab === "trainings" ? "relative bg-white/[0.09] text-white ring-1 ring-brand-gold/40 shadow-lg shadow-black/20 before:absolute before:left-0 before:top-2.5 before:bottom-2.5 before:w-1 before:rounded-r-full before:bg-brand-gold" : "bg-transparent text-white/70 hover:text-white hover:bg-white/[0.06] duration-200"}`}
                      >
                        <Video className={`h-4 w-4 ${activeAdminTab === "trainings" ? "text-brand-gold" : "text-white/45"}`} />
                        Курсове на живо
                      </button>
                      <button
                        onClick={() => setActiveAdminTab("enrollments")}
                        className={`relative flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer text-left border-0 w-full ${activeAdminTab === "enrollments" ? "relative bg-white/[0.09] text-white ring-1 ring-brand-gold/40 shadow-lg shadow-black/20 before:absolute before:left-0 before:top-2.5 before:bottom-2.5 before:w-1 before:rounded-r-full before:bg-brand-gold" : "bg-transparent text-white/70 hover:text-white hover:bg-white/[0.06] duration-200"}`}
                      >
                        <UserCheck className={`h-4 w-4 ${activeAdminTab === "enrollments" ? "text-brand-gold" : "text-white/45"}`} />
                        Записани
                        {pendingEnrollmentsCount > 0 && (
                          <span className="absolute right-3 inline-flex items-center justify-center min-w-[18px] h-4 px-1 rounded-full bg-red-500 text-white text-[9px] font-black leading-none shadow-sm animate-pulse">
                            {pendingEnrollmentsCount}
                          </span>
                        )}
                      </button>
                      <button
                        onClick={() => setActiveAdminTab("purchases")}
                        className={`relative flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer text-left border-0 w-full ${activeAdminTab === "purchases" ? "relative bg-white/[0.09] text-white ring-1 ring-brand-gold/40 shadow-lg shadow-black/20 before:absolute before:left-0 before:top-2.5 before:bottom-2.5 before:w-1 before:rounded-r-full before:bg-brand-gold" : "bg-transparent text-white/70 hover:text-white hover:bg-white/[0.06] duration-200"}`}
                      >
                        <ShoppingBag className={`h-4 w-4 ${activeAdminTab === "purchases" ? "text-brand-gold" : "text-white/45"}`} />
                        Нови покупки
                        {unseenPurchases > 0 && (
                          <span className="absolute right-3 inline-flex items-center justify-center min-w-[18px] h-4 px-1 rounded-full bg-red-500 text-white text-[9px] font-black leading-none shadow-sm animate-pulse">
                            {unseenPurchases}
                          </span>
                        )}
                      </button>
                      <button
                        onClick={() => setActiveAdminTab("reviews")}
                        className={`relative flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer text-left border-0 w-full ${activeAdminTab === "reviews" ? "relative bg-white/[0.09] text-white ring-1 ring-brand-gold/40 shadow-lg shadow-black/20 before:absolute before:left-0 before:top-2.5 before:bottom-2.5 before:w-1 before:rounded-r-full before:bg-brand-gold" : "bg-transparent text-white/70 hover:text-white hover:bg-white/[0.06] duration-200"}`}
                      >
                        <Star className={`h-4 w-4 ${activeAdminTab === "reviews" ? "text-brand-gold" : "text-white/45"}`} />
                        Оценки
                        {unseenReviews > 0 && (
                          <span className="absolute right-3 inline-flex items-center justify-center min-w-[18px] h-4 px-1 rounded-full bg-red-500 text-white text-[9px] font-black leading-none shadow-sm animate-pulse">
                            {unseenReviews}
                          </span>
                        )}
                      </button>
                      <button
                        onClick={() => setActiveAdminTab("messages")}
                        className={`relative flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer text-left border-0 w-full ${activeAdminTab === "messages" ? "relative bg-white/[0.09] text-white ring-1 ring-brand-gold/40 shadow-lg shadow-black/20 before:absolute before:left-0 before:top-2.5 before:bottom-2.5 before:w-1 before:rounded-r-full before:bg-brand-gold" : "bg-transparent text-white/70 hover:text-white hover:bg-white/[0.06] duration-200"}`}
                      >
                        <MessageSquare className={`h-4 w-4 ${activeAdminTab === "messages" ? "text-brand-gold" : "text-white/45"}`} />
                        Чат с Клиенти
                        {hasUnreadAdminMessages && (
                          <span className="absolute right-3 w-2.5 h-2.5 bg-red-500 rounded-full animate-pulse shadow-sm"></span>
                        )}
                      </button>
                      <button 
                        onClick={() => setActiveAdminTab("logs")}
                        className={`flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer text-left border-0 w-full ${activeAdminTab === "logs" ? "relative bg-white/[0.09] text-white ring-1 ring-brand-gold/40 shadow-lg shadow-black/20 before:absolute before:left-0 before:top-2.5 before:bottom-2.5 before:w-1 before:rounded-r-full before:bg-brand-gold" : "bg-transparent text-white/70 hover:text-white hover:bg-white/[0.06] duration-200"}`}
                      >
                        <Search className={`h-4 w-4 ${activeAdminTab === "logs" ? "text-brand-gold" : "text-white/45"}`} />
                        Одит на Дневници
                      </button>
                    </>
                  ) : (() => {
                    const me = usersList.find(u => u.email.toLowerCase() === currentUserEmail.toLowerCase());
                    const subStatus = me?.subscriptionStatus ?? "approved"; // legacy default
                    const hasTrial = me?.status === "approved" && subStatus === "trial" && trialDaysLeft(me?.trialStartedAt, me?.trialStartedAtMs) >= 0;
                    const hasSub = me?.status === "approved" && subStatus === "approved" && (me?.expiresAt ? (daysUntilExpiry(me.expiresAt) ?? 0) >= 0 : true);
                    const isSubscribed = hasSub || hasTrial;
                    const pendingCount = (me?.assignedDocs || []).filter(d => d.status === "pending").length;

                    const lockedClick = () => {
                      setActiveTab("packages");
                    };
                    const lockedStyle = "flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-not-allowed text-left border-0 w-full bg-transparent text-white/30 hover:bg-white/[0.04]";
                    const activeStyle = (active: boolean) =>
                      `flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer text-left border-0 w-full ${active ? "relative bg-white/[0.09] text-white ring-1 ring-brand-gold/40 shadow-lg shadow-black/20 before:absolute before:left-0 before:top-2.5 before:bottom-2.5 before:w-1 before:rounded-r-full before:bg-brand-gold" : "bg-transparent text-white/70 hover:text-white hover:bg-white/[0.06] duration-200"}`;

                    const LockBadge = () => <Lock className="h-3 w-3 text-white/30 ml-auto" />;

                    return (
                      <>
                        {/* Premium tab: БАБХ Дневници */}
                        {isSubscribed ? (
                          <button onClick={() => setActiveTab("logs")} className={activeStyle(activeTab === "logs")}>
                            <Calendar className={`h-4 w-4 ${activeTab === "logs" ? "text-brand-gold" : "text-white/45"}`} />
                            БАБХ Дневници
                          </button>
                        ) : (
                          <button onClick={lockedClick} className={lockedStyle} title="Изисква абонамент">
                            <Calendar className="h-4 w-4" />
                            <span className="flex-1">БАБХ Дневници</span>
                            <LockBadge />
                          </button>
                        )}


                        {/* Premium tab: Документи & Тестове */}
                        {isSubscribed ? (
                          <button onClick={() => setActiveTab("assigned")} className={activeStyle(activeTab === "assigned")}>
                            <span className="relative inline-flex">
                              <FileCheck className={`h-4 w-4 ${activeTab === "assigned" ? "text-brand-gold" : "text-white/45"}`} />
                              {pendingCount > 0 && (
                                <span className="absolute -top-1.5 -right-2 inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full bg-red-500 text-white text-[9px] font-black leading-none border border-white shadow-sm animate-pulse">
                                  {pendingCount > 9 ? "9+" : pendingCount}
                                </span>
                              )}
                            </span>
                            <span className="flex-1">Документи &amp; Тестове</span>
                            {pendingCount > 0 && (
                              <span className={`text-[9px] font-black px-1.5 py-0.5 rounded-full ${activeTab === "assigned" ? "bg-brand-gold text-brand-dark" : "bg-red-100 text-red-700"}`}>
                                {pendingCount} ново{pendingCount === 1 ? "" : "/и"}
                              </span>
                            )}
                          </button>
                        ) : (
                          <button onClick={lockedClick} className={lockedStyle} title="Изисква абонамент">
                            <FileCheck className="h-4 w-4" />
                            <span className="flex-1">Документи &amp; Тестове</span>
                            <LockBadge />
                          </button>
                        )}

                        {/* ALWAYS OPEN: Моите курсове (paid content) */}
                        <button onClick={() => setActiveTab("courses")} className={activeStyle(activeTab === "courses")}>
                          <BookOpen className={`h-4 w-4 ${activeTab === "courses" ? "text-brand-gold" : "text-white/45"}`} />
                          Моите Обучения
                        </button>

                        {/* ALWAYS OPEN: Абонаментни Пакети — златен, винаги се отличава */}
                        <button
                          onClick={() => setActiveTab("packages")}
                          className={`group relative flex items-center gap-3 px-4 py-3 my-1 rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer text-left border-0 w-full overflow-hidden bg-gradient-to-r from-brand-gold via-[#E3CB9F] to-brand-gold text-brand-dark shadow-lg shadow-brand-gold/25 hover:shadow-brand-gold/40 hover:brightness-105 ${
                            activeTab === "packages" ? "ring-2 ring-white/70 ring-offset-2 ring-offset-[#0D271E]" : ""
                          }`}
                        >
                          <span className="pointer-events-none absolute inset-0 -translate-x-full group-hover:translate-x-full transition-transform duration-700 bg-gradient-to-r from-transparent via-white/40 to-transparent skew-x-12" />
                          <Star className="h-4 w-4 relative fill-brand-dark/15" />
                          <span className="relative flex-1">Абонаментни пакети</span>
                          {!isSubscribed && (
                            <span className="relative text-[8px] font-black px-1.5 py-0.5 rounded-md bg-brand-dark text-brand-gold">Избери</span>
                          )}
                        </button>

                        {/* Premium tab: Чат — писане само за „Професионал" и VIP; останалите четат съобщенията от админа */}
                        {isSubscribed ? (
                          <button onClick={handleOpenUserChat} className={`relative ${activeStyle(activeTab === "chat")}`}>
                            <MessageSquare className={`h-4 w-4 ${activeTab === "chat" ? "text-brand-gold" : "text-white/45"}`} />
                            Чат с Администратор
                            {hasUnreadUserMessages && (
                              <span className="absolute right-3 w-2.5 h-2.5 bg-red-500 rounded-full animate-pulse shadow-sm"></span>
                            )}
                          </button>
                        ) : (
                          <button onClick={lockedClick} className={lockedStyle} title="Изисква абонамент">
                            <MessageSquare className="h-4 w-4" />
                            <span className="flex-1">Чат с Администратор</span>
                            <LockBadge />
                          </button>
                        )}

                        {/* Premium tab: Инструменти */}
                        {isSubscribed ? (
                          <button onClick={() => setActiveTab("tools")} className={activeStyle(activeTab === "tools")}>
                            <Activity className={`h-4 w-4 ${activeTab === "tools" ? "text-brand-gold" : "text-white/45"}`} />
                            Инструменти
                          </button>
                        ) : (
                          <button onClick={lockedClick} className={lockedStyle} title="Изисква абонамент">
                            <Activity className="h-4 w-4" />
                            <span className="flex-1">Инструменти</span>
                            <LockBadge />
                          </button>
                        )}

                        {/* Premium tab: Фирма и Профил */}
                        {isSubscribed ? (
                          <button onClick={() => setActiveTab("settings")} className={activeStyle(activeTab === "settings")}>
                            <Settings className={`h-4 w-4 ${activeTab === "settings" ? "text-brand-gold" : "text-white/45"}`} />
                            Фирма и Профил
                          </button>
                        ) : (
                          <button onClick={lockedClick} className={lockedStyle} title="Изисква абонамент">
                            <Settings className="h-4 w-4" />
                            <span className="flex-1">Фирма и Профил</span>
                            <LockBadge />
                          </button>
                        )}
                      </>
                    );
                  })()}
                </nav>
              </div>

              <div className="border-t border-white/10 pt-4">
                <button
                  onClick={handleLogout}
                  className="flex items-center gap-3 px-4 py-2.5 rounded-xl text-xs font-bold uppercase text-red-300 hover:text-red-200 hover:bg-red-500/10 duration-200 transition-all w-full cursor-pointer border-0 bg-transparent text-left font-sans"
                >
                  <LogOut className="h-4 w-4" />
                  Излизане
                </button>
              </div>
              </div>
            </aside>

            {/* Right Main Content Area */}
            <main ref={mainContentRef} className="min-w-0 space-y-8 scroll-mt-32">
              {userRole === "admin" ? (
                // ==================== ADMIN PANELS ====================
                <>
                  {/* ADMIN TAB 1: CANDIDATES */}
                  {activeAdminTab === "candidates" && (() => {
                    // Include both legacy 'pending' status applicants AND bookstore
                    // buyers who later applied for subscription (subscriptionStatus = "pending").
                    const pendingCandidates = usersList.filter(u =>
                      u.role === "user" && (
                        u.status === "pending" ||
                        u.subscriptionStatus === "pending"
                      )
                    );
                    return (
                      <div className="bg-white border border-brand-green/5 p-6 sm:p-8 rounded-2xl shadow-md space-y-6 animate-fade-in">
                        <div className="flex items-center gap-3 border-b border-brand-green/5 pb-4">
                          <div className="p-2.5 bg-brand-gold/10 text-brand-gold rounded-xl">
                            <Clock className="h-6 w-6" />
                          </div>
                          <div>
                            <h2 className="font-serif text-xl font-bold text-brand-green">Кандидати за Абонамент</h2>
                            <p className="text-xs text-brand-dark/50">Прегледайте и одобрете заявленията за нови обекти</p>
                          </div>
                        </div>

                        {pendingCandidates.length === 0 ? (
                          <div className="text-center py-10 border border-dashed border-brand-green/10 rounded-xl space-y-2">
                            <CheckCircle className="h-8 w-8 text-green-500 mx-auto" />
                            <p className="text-xs text-brand-dark/50 italic font-medium">Няма чакащи кандидати за одобрение в момента.</p>
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 gap-6 pt-2 font-sans">
                            {pendingCandidates.map((candidate) => (
                              <div 
                                key={candidate.email} 
                                className="border border-brand-green/10 rounded-2xl p-5 sm:p-6 bg-brand-light/35 space-y-4 hover:border-brand-gold/45 transition-colors"
                              >
                                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-brand-green/5 pb-3">
                                  <div>
                                    <span className="text-[9px] font-bold uppercase bg-brand-gold text-brand-dark px-2 py-0.5 rounded-full mb-1 inline-block">
                                      {candidate.niche}
                                    </span>
                                    <h3 className="font-serif text-lg font-bold text-brand-green">{candidate.firmName}</h3>
                                    <p className="text-[10px] text-brand-dark/50 font-mono">ЕИК: {candidate.eik}</p>
                                  </div>
                                  <div className="flex gap-2 shrink-0">
                                    <button
                                      onClick={() => handleApproveCandidate(candidate.email)}
                                      className="px-4 py-2 bg-brand-green hover:bg-brand-green/90 text-white font-bold text-xs uppercase tracking-wider rounded-lg transition-colors cursor-pointer shadow flex items-center gap-1 border-0"
                                    >
                                      <Check className="h-4 w-4" /> Одобри
                                    </button>
                                    <button
                                      onClick={() => handleDeleteUser(candidate.email)}
                                      className="px-4 py-2 bg-red-50 hover:bg-red-100 text-red-600 font-bold text-xs uppercase tracking-wider rounded-lg transition-colors cursor-pointer border border-red-200 flex items-center gap-1"
                                    >
                                      <Trash2 className="h-4 w-4" /> Откажи
                                    </button>
                                  </div>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                                  <div className="space-y-1">
                                    <span className="text-brand-dark/45 font-bold uppercase text-[9px] block">Лице за контакт</span>
                                    <p className="font-semibold text-brand-dark/95">{candidate.contact}</p>
                                    <p className="text-brand-dark/70 font-mono">{candidate.phone}</p>
                                    <p className="text-brand-dark/70 font-mono">{candidate.email}</p>
                                  </div>
                                  <div className="space-y-1">
                                    <span className="text-brand-dark/45 font-bold uppercase text-[9px] block">Адрес на обекта</span>
                                    <p className="text-brand-dark/80">{candidate.address || "Не е въведен"}</p>
                                  </div>
                                  <div className="space-y-1 md:col-span-1">
                                    <span className="text-brand-dark/45 font-bold uppercase text-[9px] block">Описание на дейността</span>
                                    <p className="text-brand-dark/80 italic leading-relaxed line-clamp-3">
                                      „{candidate.desc}“
                                    </p>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* ADMIN TAB: BOOKINGS / CONSULTATIONS */}
                  {activeAdminTab === "bookings" && (() => {
                    const filteredBookings = combinedConsultationBookings.filter((b) => {
                      const q = bookingSearchQuery.toLowerCase().trim();
                      const matchQuery =
                        !q ||
                        b.name.toLowerCase().includes(q) ||
                        b.email.toLowerCase().includes(q) ||
                        b.phone.toLowerCase().includes(q) ||
                        b.packageName.toLowerCase().includes(q) ||
                        b.date.includes(q) ||
                        (b.note || "").toLowerCase().includes(q);

                      const matchStatus =
                        bookingStatusFilter === "all" || b.status === bookingStatusFilter;

                      return matchQuery && matchStatus;
                    });

                    const pendingCount = combinedConsultationBookings.filter((b) => b.status === "pending" || (b.status as any) === "awaiting_payment").length;
                    const confirmedCount = combinedConsultationBookings.filter((b) => b.status === "confirmed").length;
                    const completedCount = combinedConsultationBookings.filter((b) => b.status === "completed").length;

                    return (
                      <div className="bg-white border border-brand-green/5 p-6 sm:p-8 rounded-2xl shadow-md space-y-6 animate-fade-in">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-brand-green/5 pb-4">
                          <div className="flex items-center gap-3">
                            <div className="p-2.5 bg-brand-gold/10 text-brand-gold rounded-xl">
                              <Calendar className="h-6 w-6" />
                            </div>
                            <div>
                              <h2 className="font-serif text-xl font-bold text-brand-green">
                                Заявки за Онлайн Консултации и Срещи
                              </h2>
                              <p className="text-xs text-brand-dark/50">
                                Всички записани часове за консултации и обучения директно от сайта в реално време.
                              </p>
                            </div>
                          </div>
                        </div>

                        {/* Top KPI Metrics Cards */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                          <div className="bg-brand-light/60 border border-brand-green/10 rounded-xl p-3.5 text-center">
                            <span className="text-[10px] font-bold text-brand-dark/50 uppercase block">Всички заявки</span>
                            <span className="font-serif text-2xl font-black text-brand-green">{combinedConsultationBookings.length}</span>
                          </div>
                          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 text-center">
                            <span className="text-[10px] font-bold text-amber-800 uppercase block">Чакащи връзка</span>
                            <span className="font-serif text-2xl font-black text-amber-700">{pendingCount}</span>
                          </div>
                          <div className="bg-blue-50 border border-blue-200 rounded-xl p-3.5 text-center">
                            <span className="text-[10px] font-bold text-blue-800 uppercase block">Потвърдени</span>
                            <span className="font-serif text-2xl font-black text-blue-700">{confirmedCount}</span>
                          </div>
                          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 text-center">
                            <span className="text-[10px] font-bold text-emerald-800 uppercase block">Завършени</span>
                            <span className="font-serif text-2xl font-black text-emerald-700">{completedCount}</span>
                          </div>
                        </div>

                        {/* Search & Filter Controls */}
                        <div className="flex flex-col md:flex-row gap-3 items-center justify-between">
                          <div className="relative w-full md:w-80">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-brand-dark/40" />
                            <input
                              type="text"
                              value={bookingSearchQuery}
                              onChange={(e) => setBookingSearchQuery(e.target.value)}
                              placeholder="Търсене по име, телефон, имейл..."
                              className="w-full pl-9 pr-4 py-2 bg-brand-light/50 border border-brand-green/10 rounded-xl text-xs focus:border-brand-gold focus:outline-none"
                            />
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 w-full md:w-auto">
                            {[
                              { id: "all", label: "Всички" },
                              { id: "pending", label: "Чакащи" },
                              { id: "confirmed", label: "Потвърдени" },
                              { id: "completed", label: "Завършени" },
                              { id: "cancelled", label: "Отказани" },
                            ].map((tab) => (
                              <button
                                key={tab.id}
                                onClick={() => setBookingStatusFilter(tab.id)}
                                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                                  bookingStatusFilter === tab.id
                                    ? "bg-brand-green text-white shadow-sm"
                                    : "bg-brand-light text-brand-dark/70 hover:bg-brand-green/10"
                                }`}
                              >
                                {tab.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Bookings Table / List */}
                        {filteredBookings.length === 0 ? (
                          <div className="text-center py-12 border border-dashed border-brand-green/15 rounded-2xl bg-brand-light/20 space-y-2">
                            <Calendar className="h-10 w-10 text-brand-dark/30 mx-auto" />
                            <p className="font-bold text-sm text-brand-dark/70">Няма намерени заявки за консултации</p>
                            <p className="text-xs text-brand-dark/40 max-w-sm mx-auto">
                              Когато потребител запази час от страницата за консултации, заявката ще се появи автоматично тук.
                            </p>
                          </div>
                        ) : (
                          <div className="overflow-x-auto font-sans">
                            <table className="w-full text-xs border-collapse border border-brand-green/10">
                              <thead>
                                <tr className="bg-brand-green/5 text-[10px] font-bold text-brand-green uppercase">
                                  <th className="border border-brand-green/10 p-3 text-left">Дата & Час на срещата</th>
                                  <th className="border border-brand-green/10 p-3 text-left">Клиент & Контакти</th>
                                  <th className="border border-brand-green/10 p-3 text-left">Услуга / Пакет</th>
                                  <th className="border border-brand-green/10 p-3 text-left">Въпрос / Бележка</th>
                                  <th className="border border-brand-green/10 p-3 text-center">Статус</th>
                                  <th className="border border-brand-green/10 p-3 text-center">Действия</th>
                                </tr>
                              </thead>
                              <tbody>
                                {filteredBookings.map((b) => (
                                  <tr key={b.id} className="hover:bg-brand-light/30 transition-colors">
                                    {/* Date & Time */}
                                    <td className="border border-brand-green/10 p-3 align-top">
                                      <div className="font-bold text-brand-green flex items-center gap-1.5">
                                        <Calendar className="h-3.5 w-3.5 text-brand-gold shrink-0" />
                                        <span>{b.date ? b.date.split("-").reverse().join(".") + " г." : "—"}</span>
                                      </div>
                                      <div className="text-xs font-mono font-bold text-brand-dark/90 mt-0.5 ml-5">
                                        в {b.time} ч.
                                      </div>
                                      <div className="text-[9px] text-brand-dark/40 font-mono mt-1">
                                        Подадена: {b.createdAt ? new Date(b.createdAt).toLocaleString("bg-BG") : "—"}
                                      </div>
                                    </td>

                                    {/* Client Details */}
                                    <td className="border border-brand-green/10 p-3 align-top">
                                      <div className="font-bold text-brand-dark text-sm">{b.name}</div>
                                      <div className="mt-1 space-y-0.5">
                                        <a
                                          href={`tel:${b.phone}`}
                                          className="text-brand-green hover:text-brand-gold font-mono font-bold block hover:underline"
                                          title="Натиснете за обаждане"
                                        >
                                          📞 {b.phone}
                                        </a>
                                        <a
                                          href={`mailto:${b.email}`}
                                          className="text-brand-dark/70 hover:text-brand-green font-mono block truncate max-w-[200px]"
                                          title="Изпратете имейл"
                                        >
                                          ✉️ {b.email}
                                        </a>
                                      </div>
                                    </td>

                                    {/* Service & Price */}
                                    <td className="border border-brand-green/10 p-3 align-top">
                                      <div className="font-bold text-brand-green">{b.packageName}</div>
                                      <div className="text-[10px] text-brand-dark/60 mt-0.5">Продължителност: {b.duration}</div>
                                      <div className="text-xs font-mono font-bold text-brand-gold mt-1">Цена: {b.price}</div>
                                    </td>

                                    {/* Note / Inquiry */}
                                    <td className="border border-brand-green/10 p-3 align-top max-w-xs">
                                      {b.note ? (
                                        <div className="bg-brand-light/70 border border-brand-green/10 rounded-lg p-2 text-[11px] text-brand-dark/80 italic leading-relaxed">
                                          „{b.note}“
                                        </div>
                                      ) : (
                                        <span className="text-brand-dark/30 italic">Няма добавена бележка</span>
                                      )}
                                    </td>

                                    {/* Status Badge */}
                                    <td className="border border-brand-green/10 p-3 text-center align-top">
                                      <span
                                        className={`inline-block px-2.5 py-1 rounded-full text-[9px] font-bold uppercase tracking-wider ${
                                          b.status === "pending"
                                            ? "bg-amber-100 text-amber-800 border border-amber-300"
                                            : b.status === "confirmed"
                                            ? "bg-blue-100 text-blue-800 border border-blue-300"
                                            : b.status === "completed"
                                            ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                                            : "bg-gray-100 text-gray-700"
                                        }`}
                                      >
                                        {b.status === "pending"
                                          ? "Чака връзка"
                                          : b.status === "confirmed"
                                          ? "Потвърдена / Свързан"
                                          : b.status === "completed"
                                          ? "Завършена"
                                          : "Отказана"}
                                      </span>
                                    </td>

                                    {/* Actions */}
                                    <td className="border border-brand-green/10 p-3 text-center align-top">
                                      <div className="flex flex-col items-center gap-1.5">
                                        {b.status === "pending" && (
                                          <button
                                            onClick={() => handleUpdateBookingStatus(b.id, "confirmed")}
                                            className="w-full text-[9px] font-bold uppercase px-2.5 py-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-colors cursor-pointer inline-flex items-center justify-center gap-1 shadow-sm"
                                          >
                                            <Check className="h-3 w-3" /> Потвърди час
                                          </button>
                                        )}
                                        {b.status === "confirmed" && (
                                          <button
                                            onClick={() => handleUpdateBookingStatus(b.id, "completed")}
                                            className="w-full text-[9px] font-bold uppercase px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors cursor-pointer inline-flex items-center justify-center gap-1 shadow-sm"
                                          >
                                            <CheckCircle className="h-3 w-3" /> Завършена
                                          </button>
                                        )}
                                        {b.status !== "cancelled" && b.status !== "completed" && (
                                          <button
                                            onClick={() => handleUpdateBookingStatus(b.id, "cancelled")}
                                            className="w-full text-[9px] font-bold uppercase px-2 py-1 rounded border border-gray-300 text-gray-600 hover:bg-gray-100 transition-colors cursor-pointer"
                                          >
                                            Откажи
                                          </button>
                                        )}
                                        <button
                                          onClick={() => handleDeleteBooking(b)}
                                          className="w-full text-[9px] font-bold uppercase px-2 py-1 rounded border border-red-200 text-red-600 hover:bg-red-600 hover:text-white transition-colors cursor-pointer inline-flex items-center justify-center gap-1"
                                          title="Изтрий записа"
                                        >
                                          <Trash2 className="h-3 w-3" /> Изтрий
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* ADMIN TAB 2: ACTIVE USERS */}
                  {activeAdminTab === "users" && (() => {
                    const activeUsers = usersList.filter(u => u.role === "user" && (u.status === "approved" || u.status === "expired"));
                    const filteredUsers = activeUsers.filter(u => 
                      u.firmName.toLowerCase().includes(usersSearchQuery.toLowerCase()) || 
                      u.email.toLowerCase().includes(usersSearchQuery.toLowerCase())
                    );
                    return (
                      <div className="bg-white border border-brand-green/5 p-6 sm:p-8 rounded-2xl shadow-md space-y-6 animate-fade-in">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-brand-green/5 pb-4">
                          <div className="flex items-center gap-3">
                            <div className="p-2.5 bg-brand-gold/10 text-brand-gold rounded-xl">
                              <Users className="h-6 w-6" />
                            </div>
                            <div>
                              <h2 className="font-serif text-xl font-bold text-brand-green">Управление на Клиенти</h2>
                              <p className="text-xs text-brand-dark/50">Прегледайте абонаментите и управлявайте достъпа на обектите</p>
                            </div>
                          </div>

                          <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
                            {/* Search Input */}
                            <div className="relative w-full sm:w-64 font-sans">
                              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-brand-dark/40" />
                              <input
                                type="text"
                                value={usersSearchQuery}
                                onChange={(e) => setUsersSearchQuery(e.target.value)}
                                placeholder="Търси фирма или имейл..."
                                className="w-full text-xs pl-10 pr-4 py-2 rounded-lg border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-brand-light/40"
                              />
                            </div>
                            {/* CSV Export */}
                            <button
                              type="button"
                              onClick={handleExportClientsCsv}
                              className="inline-flex items-center justify-center gap-1.5 text-[10px] font-bold uppercase tracking-wider px-3 py-2 rounded-lg border border-brand-green/20 text-brand-green hover:bg-brand-green hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                              title="Изтегли CSV с всички клиенти"
                            >
                              <Download className="h-3.5 w-3.5" />
                              Експорт CSV
                            </button>
                            {legacyPlanClients.length > 0 && (
                              <button
                                type="button"
                                onClick={handleMigrateLegacyClients}
                                className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider px-3 py-2 rounded-lg bg-brand-gold/15 text-brand-gold-dark border border-brand-gold/40 hover:bg-brand-gold/25 transition-colors cursor-pointer"
                                title="Клиенти от преди пакетите нямат план — прехвърля ги на VIP за 1 месец"
                              >
                                <Layers className="h-3.5 w-3.5" />
                                Стари клиенти → VIP 1 месец ({legacyPlanClients.length})
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Broadcast bar */}
                        <div className="bg-brand-gold/5 border border-brand-gold/30 rounded-xl p-3 sm:p-4 flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
                          <div className="flex items-center gap-2 text-[11px] font-bold text-brand-green uppercase tracking-wider whitespace-nowrap">
                            <Send className="h-3.5 w-3.5 text-brand-gold" />
                            Изпрати до всички:
                          </div>
                          <input
                            type="text"
                            value={broadcastText}
                            onChange={(e) => setBroadcastText(e.target.value)}
                            placeholder="напр. Напомняне: проверете дневниците си преди петък"
                            className="flex-1 text-xs px-3 py-2 rounded-lg border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-white"
                          />
                          <button
                            type="button"
                            onClick={handleBroadcastMessage}
                            disabled={!broadcastText.trim()}
                            className="text-[10px] font-bold uppercase tracking-wider px-4 py-2 rounded-lg bg-brand-gold text-brand-dark hover:bg-brand-gold-light disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
                          >
                            Изпрати
                          </button>
                        </div>

                        {filteredUsers.length === 0 ? (
                          <p className="text-xs text-brand-dark/50 italic text-center py-8">Няма намерени клиенти по зададения критерий.</p>
                        ) : (
                          <div className="overflow-x-auto font-sans">
                            <table className="w-full text-xs text-left border-collapse border border-brand-green/10">
                              <thead>
                                <tr className="bg-brand-green/5 text-[10px] font-bold text-brand-green uppercase">
                                  <th className="border border-brand-green/10 p-3">Фирма / Обект</th>
                                  <th className="border border-brand-green/10 p-3">Контакти</th>
                                  <th className="border border-brand-green/10 p-3 text-center">Статус Абонамент</th>
                                  <th className="border border-brand-green/10 p-3 text-center">План</th>
                                  <th className="border border-brand-green/10 p-3 text-center">Изтича на</th>
                                  <th className="border border-brand-green/10 p-3 text-center">Промяна Абонамент</th>
                                  <th className="border border-brand-green/10 p-3 text-center">Изтриване</th>
                                </tr>
                              </thead>
                              <tbody>
                                {filteredUsers.map((u) => (
                                  <tr key={u.email} className="hover:bg-brand-light/30 transition-colors">
                                    <td className="border border-brand-green/10 p-3 space-y-1">
                                      <span className="font-bold text-brand-green block">{u.firmName}</span>
                                      <span className="text-[10px] text-brand-dark/50 block font-medium uppercase tracking-wide">{u.niche}</span>
                                      <span className="text-[10px] text-brand-dark/50 block font-mono">ЕИК: {u.eik}</span>
                                    </td>
                                    <td className="border border-brand-green/10 p-3 space-y-0.5">
                                      <p className="font-semibold">{u.contact}</p>
                                      <p className="text-brand-dark/60 font-mono">{u.phone}</p>
                                      <p className="text-brand-dark/60 font-mono">{u.email}</p>
                                    </td>
                                    <td className="border border-brand-green/10 p-3 text-center">
                                      {u.subscriptionStatus === "none" ? (
                                        <span className="inline-block px-2.5 py-1 rounded-full text-[9px] font-bold uppercase tracking-wider bg-gray-100 text-gray-700">
                                          Без абонамент (Само курс)
                                        </span>
                                      ) : u.subscriptionStatus === "awaiting_payment" ? (
                                        <span className="inline-block px-2.5 py-1 rounded-full text-[9px] font-bold uppercase tracking-wider bg-amber-100 text-amber-800">
                                          Чака плащане ({u.subscriptionFeeEur} €)
                                        </span>
                                      ) : u.subscriptionStatus === "trial" ? (() => {
                                        const d = trialDaysLeft(u.trialStartedAt, u.trialStartedAtMs);
                                        return d >= 0 ? (
                                          <span className="inline-block px-2.5 py-1 rounded-full text-[9px] font-bold uppercase tracking-wider bg-blue-100 text-blue-800 animate-pulse">
                                            Тест период ({d} дни)
                                          </span>
                                        ) : (
                                          <span className="inline-block px-2.5 py-1 rounded-full text-[9px] font-bold uppercase tracking-wider bg-orange-100 text-orange-800">
                                            Изтекъл тест
                                          </span>
                                        );
                                      })() : (
                                        <span className={`inline-block px-2.5 py-1 rounded-full text-[9px] font-bold uppercase tracking-wider ${u.status === "approved" && u.subscriptionStatus !== "expired" ? "bg-green-100 text-green-800" : "bg-red-100 text-red-800"}`}>
                                          {u.status === "approved" && u.subscriptionStatus !== "expired" ? "Активен" : "Изтекъл"}
                                        </span>
                                      )}
                                    </td>
                                    <td className="border border-brand-green/10 p-3 text-center">
                                      <div className="flex flex-col items-center gap-1">
                                        <select
                                          value={u.plan ?? ""}
                                          onChange={(e) => e.target.value && handleSetPlan(u.email, e.target.value as PlanId)}
                                          className="text-[10px] font-bold px-2 py-1 rounded border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-white text-brand-green cursor-pointer"
                                        >
                                          {!u.plan && <option value="">{u.subscriptionStatus === "trial" ? `Проба (${PLAN_BY_ID.standard.name})` : `— (${PLAN_BY_ID[LEGACY_PLAN].name})`}</option>}
                                          {PLANS.map(p => (
                                            <option key={p.id} value={p.id}>{p.name} · {p.priceEur} €</option>
                                          ))}
                                        </select>
                                        {siteCountOf(u) > 1 && (
                                          <span className="text-[9px] font-bold text-brand-green bg-brand-green/10 px-2 py-0.5 rounded-full" title={sitesOf(u).map(x => x.name).join(", ")}>
                                            {siteCountOf(u)} обекта · {formatEur(planFeeEur(feePlanOf(u), siteCountOf(u)))}
                                          </span>
                                        )}
                                        {u.requestedPlan && (
                                          <span className="text-[9px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full" title={u.planRequestedAt ? `Заявен на ${u.planRequestedAt.slice(0, 10)}` : undefined}>
                                            Заявен: {PLAN_BY_ID[u.requestedPlan]?.name ?? u.requestedPlan}
                                          </span>
                                        )}
                                        {u.stripeSubscriptionId && (
                                          <span
                                            className={`text-[9px] font-bold px-2 py-0.5 rounded-full ${u.autoRenew ? "text-emerald-800 bg-emerald-100" : "text-slate-600 bg-slate-100"}`}
                                            title={u.autoRenew ? "Плаща автоматично с карта всеки месец — срокът се удължава сам" : "Автоматичното плащане с карта е спряно"}
                                          >
                                            💳 {u.autoRenew ? "авто" : "авто спряно"}
                                          </span>
                                        )}
                                      </div>
                                    </td>
                                    <td className="border border-brand-green/10 p-3 text-center">
                                      {(() => {
                                        const d = daysUntilExpiry(u.expiresAt);
                                        const colour =
                                          d === null ? "text-brand-dark/40" :
                                          d < 0 ? "text-red-600 font-bold" :
                                          d <= 14 ? "text-amber-600 font-bold" :
                                          "text-brand-dark/70";
                                        return (
                                          <div className="flex flex-col items-center gap-1">
                                            <input
                                              type="date"
                                              value={u.expiresAt || ""}
                                              onChange={(e) => handleSetExpiresAt(u.email, e.target.value)}
                                              className="text-[10px] font-mono px-2 py-1 rounded border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-white cursor-pointer"
                                            />
                                            <span className={`text-[9px] ${colour}`}>
                                              {u.subscriptionStatus === "none" && !u.expiresAt ? "— само курс —" :
                                               d === null ? "— не е зададено —" :
                                               d < 0 ? `Изтекъл преди ${-d} дни` :
                                               d === 0 ? "Изтича днес" :
                                               `След ${d} дни`}
                                            </span>
                                          </div>
                                        );
                                      })()}
                                    </td>
                                    <td className="border border-brand-green/10 p-3 text-center">
                                      {u.subscriptionStatus === "none" ? (
                                        <button
                                          onClick={() => handleToggleUserStatus(u.email, "expired")}
                                          className="px-3 py-1.5 rounded text-[10px] font-bold uppercase tracking-wide transition-colors cursor-pointer border bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100"
                                          title="Активирай абонамент за БАБХ дневници и система"
                                        >
                                          Активирай абонамент
                                        </button>
                                      ) : u.subscriptionStatus === "awaiting_payment" || u.requestedPlan ? (
                                        <button
                                          onClick={() => handleConfirmSubscriptionPayment(u.email)}
                                          className="px-3 py-1.5 rounded text-[10px] font-bold uppercase tracking-wide transition-colors cursor-pointer border bg-emerald-50 text-emerald-600 border-emerald-200 hover:bg-emerald-100 flex items-center justify-center gap-1 mx-auto"
                                        >
                                          <Check className="h-3 w-3" /> Потвърди плащането
                                        </button>
                                      ) : u.subscriptionStatus === "trial" ? (
                                        <div className="flex flex-col gap-1.5 items-center justify-center">
                                          <button
                                            onClick={() => handleApproveCandidate(u.email)}
                                            className="px-3 py-1.5 rounded text-[10px] font-bold uppercase tracking-wide transition-colors cursor-pointer border bg-green-50 text-green-600 border-green-200 hover:bg-green-100 flex items-center gap-1"
                                          >
                                            <Check className="h-3 w-3" /> Активирай
                                          </button>
                                          <button
                                            onClick={() => handleToggleUserStatus(u.email, u.status)}
                                            className="px-3 py-1 rounded text-[9px] font-bold uppercase tracking-wide transition-colors cursor-pointer border bg-red-50 text-red-600 border-red-100 hover:bg-red-100"
                                          >
                                            Спри достъп
                                          </button>
                                        </div>
                                      ) : (
                                        <button
                                          onClick={() => handleToggleUserStatus(u.email, u.subscriptionStatus === "approved" ? "approved" : u.status)}
                                          className={`px-3 py-1.5 rounded text-[10px] font-bold uppercase tracking-wide transition-colors cursor-pointer border ${u.status === "approved" && u.subscriptionStatus === "approved" ? "bg-red-50 text-red-600 border-red-200 hover:bg-red-100" : "bg-green-50 text-green-600 border-green-200 hover:bg-green-100"}`}
                                        >
                                          {u.status === "approved" && u.subscriptionStatus === "approved" ? "Спри абонамент" : "Активирай абонамент"}
                                        </button>
                                      )}
                                    </td>
                                    <td className="border border-brand-green/10 p-3 text-center">
                                      <button 
                                        onClick={() => handleDeleteUser(u.email)}
                                        className="text-red-500 hover:text-red-700 transition-colors p-2 cursor-pointer inline-block border-0 bg-transparent"
                                      >
                                        <Trash2 className="h-4 w-4" />
                                      </button>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}

                        <DeletedClientsLog />
                      </div>
                    );
                  })()}

                  {/* ADMIN TAB 3: MATERIALS & TESTS */}
                  {activeAdminTab === "materials" && (() => {
                    const activeUsers = usersList.filter(u => u.role === "user" && (u.status === "approved" || u.status === "expired"));
                    return (
                      <div className="bg-white border border-brand-green/5 p-6 sm:p-8 rounded-2xl shadow-md space-y-6 animate-fade-in">
                        <div className="flex items-center gap-3 border-b border-brand-green/5 pb-4">
                          <div className="p-2.5 bg-brand-gold/10 text-brand-gold rounded-xl">
                            <FileCheck className="h-6 w-6" />
                          </div>
                          <div>
                            <h2 className="font-serif text-xl font-bold text-brand-green">Разпращане на Материали и Тестове</h2>
                            <p className="text-xs text-brand-dark/50">Изпращайте образователни документи или интерактивни тестове</p>
                          </div>
                        </div>

                        {/* Material Type Switcher */}
                        <div className="flex bg-brand-light p-1 rounded-xl border border-brand-green/5 w-full max-w-sm font-sans">
                          <button 
                            onClick={() => setMaterialType("document")}
                            className={`flex-1 text-center py-2 text-[10px] sm:text-xs font-bold uppercase tracking-wider rounded-lg transition-all cursor-pointer border-0 ${materialType === "document" ? "bg-brand-green text-white shadow" : "text-brand-dark bg-transparent hover:bg-brand-green/5"}`}
                          >
                            Нов Документ
                          </button>
                          <button 
                            onClick={() => setMaterialType("test")}
                            className={`flex-1 text-center py-2 text-[10px] sm:text-xs font-bold uppercase tracking-wider rounded-lg transition-all cursor-pointer border-0 ${materialType === "test" ? "bg-brand-green text-white shadow" : "text-brand-dark bg-transparent hover:bg-brand-green/5"}`}
                          >
                            Нов Тест (Куиз)
                          </button>
                        </div>

                        {/* Assign form */}
                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start font-sans">
                          {/* Form controls */}
                          <div className="lg:col-span-7 space-y-4">
                            <div className="space-y-1">
                              <label className="text-[11px] font-bold text-brand-dark uppercase tracking-wider block">Получател:</label>
                              <select 
                                value={newMaterialTarget}
                                onChange={(e) => setNewMaterialTarget(e.target.value)}
                                className="w-full text-xs border border-brand-green/20 rounded-lg p-2.5 bg-brand-light focus:outline-none focus:border-brand-gold font-medium text-brand-dark"
                              >
                                <option value="all">Всички одобрени клиенти (глобално)</option>
                                {activeUsers.map((user) => (
                                  <option key={user.email} value={user.email}>
                                    {user.firmName} ({user.email})
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="space-y-1">
                              <label className="text-[11px] font-bold text-brand-dark uppercase tracking-wider block">Заглавие на материала:</label>
                              <input 
                                type="text"
                                value={newMaterialTitle}
                                onChange={(e) => setNewMaterialTitle(e.target.value)}
                                placeholder={materialType === "document" ? "напр. Задължителни ДДД дневници" : "напр. Тест по Добри Хигиенни Практики"}
                                className="w-full text-xs border border-brand-green/20 rounded-lg p-2.5 bg-brand-light focus:outline-none focus:border-brand-gold font-medium text-brand-dark"
                              />
                            </div>

                            {materialType === "document" ? (
                              <form onSubmit={handleAssignDocument} className="space-y-4">
                                <div className="space-y-1">
                                  <label className="text-[11px] font-bold text-brand-dark uppercase tracking-wider block">Съдържание на документа:</label>
                                  <textarea 
                                    value={newMaterialContent}
                                    onChange={(e) => setNewMaterialContent(e.target.value)}
                                    placeholder="Напишете текста на документа или инструкциите..."
                                    rows={10}
                                    className="w-full text-xs border border-brand-green/20 rounded-lg p-3 bg-brand-light focus:outline-none focus:border-brand-gold leading-relaxed font-mono text-brand-dark"
                                  />
                                </div>

                                <div className="space-y-2">
                                  <label className="text-[11px] font-bold text-brand-dark uppercase tracking-wider block">Прикачен файл (незадължително):</label>
                                  <div className="flex flex-wrap items-center gap-3">
                                    <label className={`flex items-center gap-2 px-4 py-2.5 bg-white border border-brand-green/20 hover:border-brand-gold rounded-lg cursor-pointer transition-all shadow-sm text-xs font-bold text-brand-green ${isUploading ? 'opacity-50 cursor-not-allowed' : ''}`}>
                                      <Paperclip className="h-4 w-4 text-brand-gold" />
                                      {assignedFile ? "Избери друг файл" : "Избери файл"}
                                      <input 
                                        type="file" 
                                        disabled={isUploading}
                                        onChange={(e) => setAssignedFile(e.target.files?.[0] || null)}
                                        className="hidden"
                                      />
                                    </label>
                                    {assignedFile && (
                                      <div className="flex items-center gap-2 bg-brand-light px-3 py-1.5 rounded-lg border border-brand-green/5 text-xs text-brand-dark">
                                        <span className="font-medium truncate max-w-[200px]">{assignedFile.name}</span>
                                        <button 
                                          type="button" 
                                          disabled={isUploading}
                                          onClick={() => setAssignedFile(null)}
                                          className="text-red-500 hover:text-red-700 p-0.5 rounded-full hover:bg-red-50 transition-colors border-0 bg-transparent cursor-pointer disabled:opacity-50"
                                        >
                                          <X className="h-3.5 w-3.5" />
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                  <p className="text-[10px] text-brand-dark/40 font-medium">Поддържат се всякакви документи/изображения до 200MB.</p>
                                  
                                  {isUploading && uploadProgress !== null && (
                                    <div className="space-y-1.5 font-sans">
                                      <div className="flex justify-between text-[10px] font-bold text-brand-green">
                                        <span>Качване на файл...</span>
                                        <span>{Math.round(uploadProgress)}%</span>
                                      </div>
                                      <div className="w-full bg-brand-green/10 h-1.5 rounded-full overflow-hidden">
                                        <div className="bg-brand-gold h-full rounded-full transition-all duration-150" style={{ width: `${uploadProgress}%` }}></div>
                                      </div>
                                    </div>
                                  )}
                                </div>

                                <button 
                                  type="submit"
                                  disabled={isUploading}
                                  className="w-full bg-brand-green hover:bg-brand-green/90 disabled:bg-brand-green/60 text-white font-bold text-xs uppercase tracking-wider py-3 rounded-lg transition-colors cursor-pointer border-0 flex items-center justify-center gap-2"
                                >
                                  {isUploading ? (
                                    <>
                                      <Loader2 className="h-4 w-4 animate-spin text-brand-gold" />
                                      Изпращане на документа...
                                    </>
                                  ) : (
                                    "Изпрати документа"
                                  )}
                                </button>
                              </form>
                            ) : (
                              // QUIZ / TEST MAKER FORM
                              <div className="space-y-6">
                                {/* Visual list of currently added questions */}
                                <div className="space-y-3">
                                  <h4 className="text-xs font-bold text-brand-green uppercase tracking-wider border-b border-brand-green/5 pb-2">Добавени въпроси ({newTestQuestions.length})</h4>
                                  {newTestQuestions.length === 0 ? (
                                    <p className="text-[11px] text-brand-dark/50 italic font-sans">Все още не сте добавили въпроси към този тест.</p>
                                  ) : (
                                    <div className="space-y-2 max-h-56 overflow-y-auto">
                                      {newTestQuestions.map((q, idx) => (
                                        <div key={q.id} className="bg-brand-light p-3 rounded-lg border border-brand-green/10 flex items-start justify-between gap-3 text-xs">
                                          <div className="space-y-1">
                                            <p className="font-bold text-brand-green">{idx + 1}. {q.text}</p>
                                            <ul className="list-disc list-inside pl-2 space-y-0.5 text-[11px] text-brand-dark/75">
                                              {q.options.map((opt, oIdx) => (
                                                <li key={oIdx} className={oIdx === q.correctIdx ? "text-green-600 font-bold" : ""}>
                                                  {opt} {oIdx === q.correctIdx && "✓ (верен)"}
                                                </li>
                                              ))}
                                            </ul>
                                          </div>
                                          <button 
                                            onClick={() => handleDeleteDraftQuestion(idx)}
                                            className="text-red-500 hover:text-red-700 transition-colors p-1 border-0 bg-transparent cursor-pointer"
                                          >
                                            <Trash2 className="h-3.5 w-3.5" />
                                          </button>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>

                                {/* Question builder box */}
                                <form onSubmit={handleAddQuestion} className="bg-brand-light/40 border border-brand-green/10 p-4 rounded-xl space-y-3">
                                  <span className="text-[10px] font-extrabold text-brand-green uppercase tracking-wide block">Конструктор на Въпрос</span>
                                  
                                  <div className="space-y-1">
                                    <label className="text-[10px] font-bold text-brand-dark uppercase tracking-wider block">Текст на въпроса *</label>
                                    <input 
                                      type="text"
                                      value={draftQuestionText}
                                      onChange={(e) => setDraftQuestionText(e.target.value)}
                                      placeholder="напр. При колко градуса се съхранява замразено месо?"
                                      className="w-full text-xs border border-brand-green/20 rounded px-2.5 py-1.5 focus:outline-none focus:border-brand-gold bg-white font-medium text-brand-dark"
                                    />
                                  </div>

                                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                    <div className="space-y-1">
                                      <label className="text-[10px] font-bold text-brand-dark uppercase tracking-wider block">Опция 1 *</label>
                                      <input 
                                        type="text"
                                        value={draftQuestionOpt1}
                                        onChange={(e) => setDraftQuestionOpt1(e.target.value)}
                                        placeholder="Опция А"
                                        className="w-full text-xs border border-brand-green/20 rounded px-2.5 py-1.5 focus:outline-none focus:border-brand-gold bg-white text-brand-dark"
                                      />
                                    </div>
                                    <div className="space-y-1">
                                      <label className="text-[10px] font-bold text-brand-dark uppercase tracking-wider block">Опция 2 *</label>
                                      <input 
                                        type="text"
                                        value={draftQuestionOpt2}
                                        onChange={(e) => setDraftQuestionOpt2(e.target.value)}
                                        placeholder="Опция Б"
                                        className="w-full text-xs border border-brand-green/20 rounded px-2.5 py-1.5 focus:outline-none focus:border-brand-gold bg-white text-brand-dark"
                                      />
                                    </div>
                                    <div className="space-y-1">
                                      <label className="text-[10px] font-bold text-brand-dark uppercase tracking-wider block">Опция 3 *</label>
                                      <input 
                                        type="text"
                                        value={draftQuestionOpt3}
                                        onChange={(e) => setDraftQuestionOpt3(e.target.value)}
                                        placeholder="Опция В"
                                        className="w-full text-xs border border-brand-green/20 rounded px-2.5 py-1.5 focus:outline-none focus:border-brand-gold bg-white text-brand-dark"
                                      />
                                    </div>
                                  </div>

                                  <div className="flex items-center justify-between gap-4 pt-1.5">
                                    <div className="flex items-center gap-2">
                                      <label className="text-[10px] font-bold text-brand-dark uppercase tracking-wider">Верен отговор:</label>
                                      <select 
                                        value={draftQuestionCorrect}
                                        onChange={(e) => setDraftQuestionCorrect(parseInt(e.target.value))}
                                        className="text-xs border border-brand-green/20 rounded px-2 py-1 bg-white focus:outline-none focus:border-brand-gold font-bold text-brand-green"
                                      >
                                        <option value={0}>Опция 1</option>
                                        <option value={1}>Опция 2</option>
                                        <option value={2}>Опция 3</option>
                                      </select>
                                    </div>

                                    <button 
                                      type="submit"
                                      className="bg-brand-gold hover:bg-amber-500 text-brand-dark font-bold text-[10px] uppercase tracking-wider px-3.5 py-2 rounded transition-colors cursor-pointer shadow-sm border-0"
                                    >
                                      Добави въпроса
                                    </button>
                                  </div>
                                </form>

                                <button 
                                  onClick={handleAssignTest}
                                  className="w-full bg-brand-green hover:bg-brand-green/90 text-white font-bold text-xs uppercase tracking-wider py-3 rounded-lg transition-colors cursor-pointer border-0"
                                >
                                  Изпрати теста ({newTestQuestions.length} въпроса)
                                </button>
                              </div>
                            )}
                          </div>

                          {/* Right column: active list of assigned items for preview */}
                          <div className="lg:col-span-5 bg-brand-light/35 p-5 rounded-2xl border border-brand-green/10 space-y-4 font-sans">
                            <h4 className="text-xs font-bold text-brand-green uppercase tracking-wider border-b border-brand-green/5 pb-2">Преглед на текущи възлагания</h4>
                            
                            <div className="space-y-4 max-h-[450px] overflow-y-auto">
                              {activeUsers.map((user) => {
                                if (user.assignedDocs.length === 0) return null;
                                return (
                                  <div key={user.email} className="space-y-2 bg-white p-3.5 rounded-xl border border-brand-green/5 shadow-sm text-xs">
                                    <span className="font-bold text-brand-green block leading-tight">{user.firmName}</span>
                                    <span className="text-[10px] text-brand-dark/50 block font-mono">{user.email}</span>
                                    
                                    <div className="space-y-1.5 pt-2 border-t border-brand-green/5">
                                      {user.assignedDocs.map((doc) => (
                                        <div key={doc.id} className="flex items-center justify-between text-[11px] gap-2 p-1.5 bg-brand-light/50 rounded">
                                          <span className="truncate max-w-[150px] font-medium" title={doc.title}>{doc.title}</span>
                                          <div className="flex items-center gap-1.5 shrink-0">
                                            <span className={`text-[8px] font-bold px-1.5 py-0.5 rounded-full ${doc.status === "completed" ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"}`}>
                                              {doc.status === "completed" ? (doc.type === "document" ? "Прочетен" : `${doc.score}%`) : "Чака"}
                                            </span>
                                            <button 
                                              onClick={() => handleDeleteAssignedMaterial(user.email, doc.id)}
                                              className="text-red-400 hover:text-red-600 transition-colors border-0 bg-transparent cursor-pointer font-bold"
                                            >
                                              ×
                                            </button>
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                );
                              })}
                              {activeUsers.every(user => user.assignedDocs.length === 0) && (
                                <p className="text-[11px] text-brand-dark/50 italic py-4 text-center">Все още няма възложени материали на никой потребител.</p>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* ADMIN TAB 3.5: COURSES (DIGITAL BOOKSTORE) */}
                  {activeAdminTab === "courses" && (
                    <div className="bg-white border border-brand-green/5 p-6 sm:p-8 rounded-2xl shadow-md space-y-6 animate-fade-in">
                      <div className="flex items-center gap-3 border-b border-brand-green/5 pb-4">
                        <div className="p-2.5 bg-brand-gold/10 text-brand-gold rounded-xl">
                          <BookOpen className="h-6 w-6" />
                        </div>
                        <div>
                          <h2 className="font-serif text-xl font-bold text-brand-green">Курсове / Дигитална Книжарница</h2>
                          <p className="text-xs text-brand-dark/50">Качете PDF, задайте цена, контролирайте кой клиент има достъп</p>
                        </div>
                      </div>

                      {/* Create or Edit a course — saved to Firestore and shown in the public catalog */}
                      <form onSubmit={handleSaveCourse} className="bg-brand-light/30 p-5 sm:p-6 rounded-2xl border border-brand-green/10 space-y-4">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-brand-green/10 pb-3">
                          <div>
                            <h3 className="font-bold text-brand-green text-sm uppercase tracking-wider flex items-center gap-2">
                              {editingCourseId ? <Edit className="h-4 w-4 text-brand-gold" /> : <Plus className="h-4 w-4 text-brand-gold" />}
                              {editingCourseId ? `Редактиране на курс: ${courseDraftTitle || ""}` : "Добави нов курс в книжарницата"}
                            </h3>
                            <p className="text-[11px] text-brand-dark/60">
                              {editingCourseId 
                                ? "Добави нови видео уроци, PDF файлове или актуализирай информацията за курса."
                                : "Качи обучение с едно или множество видеа (.mp4), PDF наръчници и бонуси."}
                            </p>
                          </div>
                          {editingCourseId && (
                            <button
                              type="button"
                              onClick={resetCourseForm}
                              className="text-[10px] font-bold uppercase tracking-wider px-3 py-1.5 rounded-lg border border-brand-dark/20 text-brand-dark/70 hover:bg-brand-dark/5 transition-colors cursor-pointer self-start sm:self-auto"
                            >
                              Отказ / Нов курс
                            </button>
                          )}
                        </div>

                        {/* Basic Info */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="text-[10px] font-bold uppercase text-brand-dark/60 block mb-1">Заглавие на курса *</label>
                            <input
                              type="text"
                              placeholder="напр. Пълен практичен курс по HACCP система"
                              value={courseDraftTitle}
                              onChange={(e) => setCourseDraftTitle(e.target.value)}
                              className="w-full text-xs px-3 py-2 rounded-lg border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-white"
                              required
                            />
                          </div>
                          <div>
                            <label className="text-[10px] font-bold uppercase text-brand-dark/60 block mb-1">Цена в € *</label>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              placeholder="напр. 29.00"
                              value={courseDraftPrice}
                              onChange={(e) => setCourseDraftPrice(e.target.value)}
                              className="w-full text-xs px-3 py-2 rounded-lg border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-white"
                              required
                            />
                          </div>
                        </div>

                        <div>
                          <label className="text-[10px] font-bold uppercase text-brand-dark/60 block mb-1">Кратко описание (за каталога) *</label>
                          <input
                            type="text"
                            placeholder="напр. 22 видео лекции с практически примери и документи за безопасност на храните"
                            value={courseDraftDesc}
                            onChange={(e) => setCourseDraftDesc(e.target.value)}
                            className="w-full text-xs px-3 py-2 rounded-lg border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-white"
                            required
                          />
                        </div>

                        <div>
                          <label className="text-[10px] font-bold uppercase text-brand-dark/60 block mb-1">Пълно описание / Програма (по избор)</label>
                          <textarea
                            placeholder="Опишете какво включва курсът, за кого е предназначен, какви сертификати дава..."
                            value={courseDraftLongDesc}
                            onChange={(e) => setCourseDraftLongDesc(e.target.value)}
                            rows={3}
                            className="w-full text-xs px-3 py-2 rounded-lg border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-white resize-y"
                          />
                        </div>

                        {/* Mode Selector */}
                        <div className="bg-white p-3.5 rounded-xl border border-brand-green/10 space-y-2">
                          <span className="text-[10px] font-extrabold uppercase tracking-wider text-brand-green block">Формат на материалите:</span>
                          <div className="flex flex-wrap items-center gap-4">
                            <label className="flex items-center gap-2 text-xs font-bold text-brand-dark cursor-pointer">
                              <input
                                type="radio"
                                name="courseMode"
                                checked={courseDraftMode === "multi"}
                                onChange={() => setCourseDraftMode("multi")}
                                className="cursor-pointer text-brand-green"
                              />
                              <span className="flex items-center gap-1.5">
                                <Layers className="h-3.5 w-3.5 text-brand-gold" />
                                Пакет с множество уроци / видеа / PDF-и ({courseDraftItems.length})
                              </span>
                            </label>
                            <label className="flex items-center gap-2 text-xs font-bold text-brand-dark/70 cursor-pointer">
                              <input
                                type="radio"
                                name="courseMode"
                                checked={courseDraftMode === "single"}
                                onChange={() => setCourseDraftMode("single")}
                                className="cursor-pointer"
                              />
                              <span>Единичен файл / линк (Опростен)</span>
                            </label>
                          </div>
                        </div>

                        {/* Multi-Item Curriculum Builder */}
                        {courseDraftMode === "multi" ? (
                          <div className="space-y-3 bg-white p-4 rounded-xl border border-brand-green/10">
                            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 border-b border-brand-green/5 pb-2.5">
                              <div>
                                <h4 className="text-xs font-bold text-brand-green uppercase tracking-wider flex items-center gap-1.5">
                                  <Film className="h-4 w-4 text-brand-gold" />
                                  Уроци & Файлове към курса ({courseDraftItems.length})
                                </h4>
                                <p className="text-[10px] text-brand-dark/50">Добавете всички видео уроци, PDF документи и линкове за това обучение.</p>
                              </div>

                              {/* Upload Action Buttons */}
                              <div className="flex flex-wrap items-center gap-2">
                                <label className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase px-3 py-1.5 rounded-lg bg-brand-green text-white hover:bg-brand-green/90 transition-colors cursor-pointer shadow-sm">
                                  <Video className="h-3.5 w-3.5 text-brand-gold" />
                                  + Добави видео (.mp4)
                                  <input
                                    type="file"
                                    multiple
                                    accept="video/*"
                                    className="hidden"
                                    onChange={handleAddDraftVideoItem}
                                  />
                                </label>

                                <label className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase px-3 py-1.5 rounded-lg border border-brand-green/20 text-brand-green hover:bg-brand-green/5 transition-colors cursor-pointer">
                                  <FilePlus className="h-3.5 w-3.5 text-brand-gold" />
                                  + Добави PDF наръчник
                                  <input
                                    type="file"
                                    multiple
                                    accept="application/pdf"
                                    className="hidden"
                                    onChange={handleAddDraftPdfItem}
                                  />
                                </label>

                                <button
                                  type="button"
                                  onClick={handleAddDraftLinkItem}
                                  className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase px-3 py-1.5 rounded-lg border border-brand-gold/40 text-brand-gold hover:bg-brand-gold hover:text-brand-dark transition-colors cursor-pointer"
                                >
                                  <ExternalLink className="h-3.5 w-3.5" />
                                  + Добави линк
                                </button>
                              </div>
                            </div>

                            {/* Items List */}
                            {courseDraftItems.length === 0 ? (
                              <div className="text-center py-8 border-2 border-dashed border-brand-green/15 rounded-xl space-y-2">
                                <Video className="h-8 w-8 text-brand-dark/30 mx-auto" />
                                <p className="text-xs text-brand-dark/60 font-medium">Все още няма добавени уроци към този курс.</p>
                                <p className="text-[10px] text-brand-dark/40">Използвайте бутоните по-горе, за да изберете видео файлове (.mp4) или PDF документи (може да изберете множество файлове наведнъж!).</p>
                              </div>
                            ) : (
                              <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                                {courseDraftItems.map((item, idx) => (
                                  <div
                                    key={item.id}
                                    className="p-3 bg-brand-light/40 border border-brand-green/10 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs"
                                  >
                                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                      <span className="font-mono text-[10px] font-bold text-brand-dark/40 w-5 text-center shrink-0">
                                        #{idx + 1}
                                      </span>
                                      <span className={`p-1.5 rounded-lg shrink-0 ${
                                        item.type === "video" ? "bg-amber-100 text-amber-800" : item.type === "pdf" ? "bg-blue-100 text-blue-800" : "bg-purple-100 text-purple-800"
                                      }`}>
                                        {item.type === "video" ? <Video className="h-3.5 w-3.5" /> : item.type === "pdf" ? <FileText className="h-3.5 w-3.5" /> : <ExternalLink className="h-3.5 w-3.5" />}
                                      </span>

                                      <div className="space-y-1 min-w-0 flex-1">
                                        <input
                                          type="text"
                                          value={item.title}
                                          onChange={(e) => handleUpdateDraftItem(item.id, { title: e.target.value })}
                                          placeholder="Заглавие на урока *"
                                          className="w-full text-xs font-bold px-2 py-1 rounded border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-white"
                                        />

                                        <div className="flex items-center gap-2 flex-wrap">
                                          {(item.type === "link" || item.type === "video") && (
                                            <input
                                              type="url"
                                              value={item.externalUrl || ""}
                                              onChange={(e) => handleUpdateDraftItem(item.id, { externalUrl: e.target.value })}
                                              placeholder={item.type === "video" ? "Bunny.net Stream / Видео URL линк" : "https://… URL линк"}
                                              className="text-[10px] px-2 py-0.5 rounded border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-white w-full sm:w-64 font-mono"
                                            />
                                          )}
                                          {item.file ? (
                                            <span className="text-[10px] text-green-700 bg-green-50 px-2 py-0.5 rounded border border-green-200 font-mono">
                                              Нов файл: {item.file.name} ({(item.file.size / (1024 * 1024)).toFixed(1)} MB)
                                            </span>
                                          ) : item.filePath ? (
                                            <span className="text-[10px] text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200 font-mono">
                                              Качен: {item.filePath.split("/").pop()} {item.fileSizeMb ? `(${item.fileSizeMb} MB)` : ""}
                                            </span>
                                          ) : null}

                                          <input
                                            type="text"
                                            value={item.duration || ""}
                                            onChange={(e) => handleUpdateDraftItem(item.id, { duration: e.target.value })}
                                            placeholder="Времетраене (напр. 15 мин)"
                                            className="text-[10px] px-2 py-0.5 rounded border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-white w-28"
                                          />
                                        </div>
                                      </div>
                                    </div>

                                    {/* Action Buttons: Up, Down, Delete */}
                                    <div className="flex items-center gap-1 shrink-0 self-end sm:self-center">
                                      <button
                                        type="button"
                                        onClick={() => handleMoveDraftItem(idx, "up")}
                                        disabled={idx === 0}
                                        className="p-1.5 rounded hover:bg-white disabled:opacity-20 transition-colors cursor-pointer text-brand-dark/70"
                                        title="Премести нагоре"
                                      >
                                        <ArrowUp className="h-3.5 w-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleMoveDraftItem(idx, "down")}
                                        disabled={idx === courseDraftItems.length - 1}
                                        className="p-1.5 rounded hover:bg-white disabled:opacity-20 transition-colors cursor-pointer text-brand-dark/70"
                                        title="Премести надолу"
                                      >
                                        <ArrowDown className="h-3.5 w-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleRemoveDraftItem(item.id)}
                                        className="p-1.5 rounded text-red-500 hover:bg-red-50 hover:text-red-700 transition-colors cursor-pointer"
                                        title="Изтрий този урок"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        ) : (
                          /* Single File Mode */
                          <div className="space-y-3 bg-white p-4 rounded-xl border border-brand-green/10">
                            <div className="flex flex-wrap items-center gap-4">
                              <label className="flex items-center gap-1.5 text-xs font-bold text-brand-dark cursor-pointer">
                                <input
                                  type="radio"
                                  name="singleCourseType"
                                  checked={courseDraftType === "pdf"}
                                  onChange={() => setCourseDraftType("pdf")}
                                  className="cursor-pointer"
                                />
                                PDF файл
                              </label>
                              <label className="flex items-center gap-1.5 text-xs font-bold text-brand-dark cursor-pointer">
                                <input
                                  type="radio"
                                  name="singleCourseType"
                                  checked={courseDraftType === "link"}
                                  onChange={() => setCourseDraftType("link")}
                                  className="cursor-pointer"
                                />
                                Външен линк
                              </label>
                            </div>

                            {courseDraftType === "pdf" ? (
                              <label className="flex items-center gap-2 text-xs font-bold uppercase text-brand-gold border border-brand-gold/40 hover:bg-brand-gold hover:text-brand-dark transition-colors px-3.5 py-2.5 rounded-lg cursor-pointer w-fit">
                                <Upload className="h-3.5 w-3.5" />
                                {courseDraftPdf ? courseDraftPdf.name : "Избери PDF файл *"}
                                <input
                                  type="file"
                                  accept="application/pdf"
                                  className="hidden"
                                  onChange={(e) => setCourseDraftPdf(e.target.files?.[0] ?? null)}
                                />
                              </label>
                            ) : (
                              <input
                                type="url"
                                placeholder="https://… линк към курса *"
                                value={courseDraftExternalUrl}
                                onChange={(e) => setCourseDraftExternalUrl(e.target.value)}
                                className="w-full text-xs px-3 py-2 rounded-lg border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-white"
                              />
                            )}
                          </div>
                        )}

                        {/* Cover Image Picker */}
                        <div className="flex items-center gap-3">
                          <label className="flex items-center gap-2 text-xs font-bold uppercase text-brand-green/80 border border-brand-green/20 hover:bg-brand-green/5 transition-colors px-3 py-2 rounded-lg cursor-pointer w-fit">
                            <Upload className="h-3.5 w-3.5" />
                            {courseDraftCover ? courseDraftCover.name : courseDraftCoverUrl ? "Смени корицата" : "Корица (по избор)"}
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={(e) => setCourseDraftCover(e.target.files?.[0] ?? null)}
                            />
                          </label>
                          {courseDraftCoverUrl && !courseDraftCover && (
                            <span className="text-[10px] text-brand-dark/50">Има запазена корица</span>
                          )}
                        </div>

                        {/* Upload Progress Bar */}
                        {courseUploadProgress !== null && (
                          <div className="space-y-1.5 bg-brand-gold/10 p-3 rounded-xl border border-brand-gold/30">
                            <div className="flex items-center justify-between text-xs font-bold text-brand-green">
                              <span>{courseUploadStatusText || "Качване на файлове…"}</span>
                              <span className="font-mono">{courseUploadProgress}%</span>
                            </div>
                            <div className="w-full bg-brand-green/10 rounded-full h-2 overflow-hidden">
                              <div className="h-full bg-brand-gold transition-all duration-300" style={{ width: `${courseUploadProgress}%` }} />
                            </div>
                          </div>
                        )}

                        {/* Submit Button */}
                        <div className="flex items-center gap-3 pt-2">
                          <button
                            type="submit"
                            disabled={courseUploadProgress !== null}
                            className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider px-6 py-3 rounded-xl bg-brand-green text-white hover:bg-brand-green/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer shadow-md"
                          >
                            {courseUploadProgress !== null ? (
                              <Loader2 className="h-4 w-4 animate-spin text-brand-gold" />
                            ) : editingCourseId ? (
                              <CheckCircle className="h-4 w-4 text-brand-gold" />
                            ) : (
                              <Plus className="h-4 w-4 text-brand-gold" />
                            )}
                            {editingCourseId ? "Запази промените по курса" : "Публикувай курса"}
                          </button>

                          {editingCourseId && (
                            <button
                              type="button"
                              onClick={resetCourseForm}
                              className="text-xs font-bold uppercase tracking-wider px-4 py-3 rounded-xl text-brand-dark/60 hover:text-brand-dark transition-colors cursor-pointer"
                            >
                              Отказ
                            </button>
                          )}
                        </div>
                      </form>

                      {/* Admin-created courses (Firestore) with Edit, publish toggle + delete */}
                      {customCoursesOnly.length > 0 && (
                        <div className="space-y-3">
                          <h3 className="font-bold text-brand-green text-sm uppercase tracking-wider">Допълнителни авторски курсове ({customCoursesOnly.length})</h3>
                          <div className="space-y-2">
                            {customCoursesOnly.map((c) => {
                              const buyers = usersList.filter(u => (u.purchasedCourseIds || []).some(id => id === c.id || (c.slug && id === c.slug) || (c.title && id === c.title)));
                              const itemsCount = c.items ? c.items.length : (c.filePath ? 1 : (c.externalUrl ? 1 : 0));
                              const isEditingThis = editingCourseId === c.id;

                              return (
                                <div key={c.id} className={`bg-white border rounded-2xl p-4 transition-all ${
                                  isEditingThis ? "border-brand-gold ring-2 ring-brand-gold/20 shadow-md" : "border-brand-green/10 shadow-sm"
                                }`}>
                                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                    <div className="min-w-0 flex-1 space-y-1">
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <span className="font-bold text-brand-green text-sm">{c.title}</span>
                                        <span className={`inline-block px-2 py-0.5 rounded-full text-[9px] font-bold uppercase ${c.published ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-800"}`}>
                                          {c.published ? "Активен" : "Скрит"}
                                        </span>
                                        {c.items && c.items.length > 0 && (
                                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-bold uppercase bg-brand-gold/15 text-brand-dark border border-brand-gold/30">
                                            <Film className="h-3 w-3 text-brand-gold" />
                                            {c.items.length} урока/файла
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-[11px] text-brand-dark/50 flex items-center gap-2 flex-wrap">
                                        <span className="font-bold font-mono text-brand-dark/70">{c.priceEur.toFixed(2)} €</span>
                                        <span>·</span>
                                        <span>{itemsCount > 0 ? `${itemsCount} материала` : "без прикачени файлове"}</span>
                                        <span>·</span>
                                        <span>{buyers.length} купувачи</span>
                                      </div>
                                    </div>

                                    {/* Action Buttons */}
                                    <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                                      <Link
                                        href={`/courses/${c.slug || c.id}/viewer`}
                                        target="_blank"
                                        className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2.5 py-1.5 rounded-lg bg-brand-green/10 text-brand-green hover:bg-brand-green hover:text-white transition-colors cursor-pointer"
                                        title="Отвори в Course Player"
                                      >
                                        <BookOpen className="h-3.5 w-3.5" /> Преглед (Player)
                                      </Link>

                                      <button
                                        onClick={() => handleEditCourse(c)}
                                        className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2.5 py-1.5 rounded-lg border border-brand-gold text-brand-dark bg-brand-gold/10 hover:bg-brand-gold hover:text-brand-dark transition-colors cursor-pointer"
                                        title="Редактирай курса и добави още видеа/файлове"
                                      >
                                        <Edit className="h-3.5 w-3.5" /> Редактирай / Уроци
                                      </button>

                                      <Link
                                        href={`/courses/${c.slug || c.id}`}
                                        target="_blank"
                                        className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-1.5 rounded-lg border border-brand-green/20 text-brand-green hover:bg-brand-green/5 transition-colors cursor-pointer"
                                        title="Публична страница"
                                      >
                                        <Eye className="h-3.5 w-3.5" />
                                      </Link>

                                      <button
                                        onClick={() => handleTogglePublished(c)}
                                        className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-1.5 rounded-lg border border-brand-gold/40 text-brand-gold hover:bg-brand-gold hover:text-brand-dark transition-colors cursor-pointer"
                                      >
                                        {c.published ? "Скрий" : "Покажи"}
                                      </button>

                                      <button
                                        onClick={() => handleDeleteCourse(c)}
                                        className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-1.5 rounded-lg border border-red-200 text-red-600 hover:bg-red-600 hover:text-white transition-colors cursor-pointer"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  </div>

                                  {/* Uploaded items / files list */}
                                  {c.items && c.items.length > 0 && (
                                    <div className="mt-3 pt-3 border-t border-brand-green/10">
                                      <p className="text-[10px] font-bold uppercase tracking-wider text-brand-green/70 mb-2 flex items-center gap-1">
                                        <List className="h-3 w-3 text-brand-gold" /> Качени материали в курса ({c.items.length}):
                                      </p>
                                      <div className="flex flex-wrap gap-1.5">
                                        {c.items.map((it, idx) => (
                                          <span
                                            key={it.id || idx}
                                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-brand-light/70 border border-brand-green/10 text-[11px] text-brand-dark/80"
                                            title={it.filePath || it.externalUrl || it.title}
                                          >
                                            {it.type === "video" ? (
                                              <Video className="h-3 w-3 text-amber-600 shrink-0" />
                                            ) : it.type === "pdf" ? (
                                              <FileText className="h-3 w-3 text-blue-600 shrink-0" />
                                            ) : (
                                              <ExternalLink className="h-3 w-3 text-brand-green shrink-0" />
                                            )}
                                            <span className="font-medium truncate max-w-[180px] sm:max-w-[240px]">{it.title}</span>
                                            {it.fileSizeMb !== undefined && it.fileSizeMb > 0 && (
                                              <span className="text-[9px] font-mono text-brand-dark/40">({it.fileSizeMb} MB)</span>
                                            )}
                                            {it.duration && (
                                              <span className="text-[9px] font-mono text-brand-gold font-bold">{it.duration}</span>
                                            )}
                                          </span>
                                        ))}
                                      </div>
                                    </div>
                                  )}

                                  {(!c.items || c.items.length === 0) && c.filePath && (
                                    <div className="mt-3 pt-3 border-t border-brand-green/10">
                                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-brand-light/70 border border-brand-green/10 text-[11px] text-brand-dark/80">
                                        {c.type === "video" || c.filePath.endsWith(".mp4") ? (
                                          <Video className="h-3 w-3 text-amber-600 shrink-0" />
                                        ) : (
                                          <FileText className="h-3 w-3 text-blue-600 shrink-0" />
                                        )}
                                        <span className="font-medium">{c.filePath.split("/").pop() || c.title}</span>
                                        {c.fileSizeMb !== undefined && c.fileSizeMb > 0 && (
                                          <span className="text-[9px] font-mono text-brand-dark/40">({c.fileSizeMb} MB)</span>
                                        )}
                                      </span>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}



                      {/* Manual grant access */}
                      <div className="bg-brand-gold/5 border border-brand-gold/25 rounded-xl p-4 space-y-2">
                        <h3 className="font-bold text-brand-green text-sm uppercase tracking-wider flex items-center gap-2">
                          <ShieldCheck className="h-4 w-4 text-brand-gold" />
                          Ръчно предоставяне на достъп
                        </h3>
                        <p className="text-[11px] text-brand-dark/60">За случаи когато клиентът е платил извън сайта (банков превод, кеш). Клиентът трябва вече да има акаунт.</p>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input type="email" placeholder="email на клиента" value={courseGrantEmail} onChange={(e) => setCourseGrantEmail(e.target.value)} className="flex-1 text-xs px-3 py-2 rounded-lg border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-white" />
                          <select value={courseGrantTargetId} onChange={(e) => setCourseGrantTargetId(e.target.value)} className="text-xs px-3 py-2 rounded-lg border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-white cursor-pointer">
                            <option value="">— избери курс / обучение —</option>
                            <optgroup label="Дигитална библиотека / Наръчници">
                              {allCourses.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
                            </optgroup>
                            {dbCourses.length > 0 && (
                              <optgroup label="Мои качени курсове (База данни)">
                                {dbCourses.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
                              </optgroup>
                            )}
                            <optgroup label="Live онлайн курсове">
                              {LIVE_COURSES.map(c => <option key={c.slug} value={c.slug}>{c.title}</option>)}
                            </optgroup>
                          </select>
                          <button type="button" onClick={handleGrantCourse} className="text-[10px] font-bold uppercase tracking-wider px-4 py-2 rounded-lg bg-brand-gold text-brand-dark hover:bg-brand-gold-light transition-colors cursor-pointer whitespace-nowrap">
                            Предостави
                          </button>
                        </div>
                      </div>


                      {/* Course list (Catalog) */}
                      <div className="space-y-2">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                          <h3 className="font-bold text-brand-green text-sm uppercase tracking-wider">Каталог основни курсове и наръчници ({allCourses.length})</h3>
                          <span className="text-[10px] text-brand-dark/50">Включително „Етикетиране на храни“, „НАССР Наръчник“ и др.</span>
                        </div>
                        <p className="text-[11px] text-brand-dark/60">
                          От тук можете да добавяте множество видеа и уроци към всяко основно обучение от каталога с бутона <strong>„Добави уроци / видеа“</strong>.
                        </p>
                        {allCourses.length === 0 ? (
                          <p className="text-xs text-brand-dark/50 italic py-4 text-center">Все още няма качени курсове.</p>
                        ) : (
                          <div className="overflow-x-auto">
                            <table className="w-full text-xs border-collapse border border-brand-green/10">
                              <thead>
                                <tr className="bg-brand-green/5 text-[10px] font-bold text-brand-green uppercase">
                                  <th className="border border-brand-green/10 p-3 text-left">Курс</th>
                                  <th className="border border-brand-green/10 p-3 text-center">Тип / Формат</th>
                                  <th className="border border-brand-green/10 p-3 text-center">Цена</th>
                                  <th className="border border-brand-green/10 p-3 text-center">Купувачи</th>
                                  <th className="border border-brand-green/10 p-3 text-center">Статус</th>
                                  <th className="border border-brand-green/10 p-3 text-center">Файл</th>
                                  <th className="border border-brand-green/10 p-3 text-center">Действия</th>
                                </tr>
                              </thead>
                              <tbody>
                                {allCourses.map(c => {
                                  const buyers = usersList.filter(u => (u.purchasedCourseIds || []).includes(c.id));
                                  const isExpanded = expandedCourseBuyers === c.id;
                                  const dbMatch = findMatchingCourse(c, dbCourses);
                                  const courseItems = dbMatch?.items || c.items;

                                  return (
                                    <Fragment key={c.id}>
                                    <tr className="hover:bg-brand-light/30">
                                      <td className="border border-brand-green/10 p-3">
                                        <div className="font-bold text-brand-green">{c.title}</div>
                                        <div className="text-[10px] text-brand-dark/50">{c.description}</div>
                                        <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                                          <button
                                            type="button"
                                            onClick={() => handleEditCourse(dbMatch || c)}
                                            className="inline-flex items-center gap-1 text-[9px] font-bold uppercase px-2 py-1 rounded bg-brand-gold/20 border border-brand-gold text-brand-dark hover:bg-brand-gold transition-colors cursor-pointer"
                                            title="Добави видеа, PDF файлове и управлявай уроците"
                                          >
                                            <Edit className="h-3 w-3" /> {courseItems && courseItems.length > 0 ? `Уроци (${courseItems.length})` : "Добави видеа / уроци"}
                                          </button>
                                          <Link
                                            href={courseItems && courseItems.some(it => it.type === "video") && courseItems.length > 1 ? `/courses/${dbMatch?.slug || dbMatch?.id || c.slug}/viewer` : `/library/${c.slug}/viewer`}
                                            target="_blank"
                                            className="inline-flex items-center gap-1 text-[9px] font-bold uppercase px-2 py-1 rounded bg-brand-green/10 text-brand-green hover:bg-brand-green hover:text-white transition-colors cursor-pointer"
                                            title="Преглед на качения материал в четеца"
                                          >
                                            <Eye className="h-3 w-3" /> Преглед (Viewer)
                                          </Link>
                                          <Link
                                            href={`/library/${c.slug}`}
                                            target="_blank"
                                            className="inline-flex items-center gap-1 text-[9px] font-bold uppercase px-2 py-1 rounded border border-brand-green/20 text-brand-green hover:bg-brand-green/5 transition-colors cursor-pointer"
                                            title="Отвори публичната страница на материала"
                                          >
                                            <ExternalLink className="h-3 w-3" /> Страница
                                          </Link>
                                        </div>

                                        {/* Uploaded items preview chips */}
                                        {courseItems && courseItems.length > 0 && (
                                          <div className="mt-2 pt-2 border-t border-brand-green/10 flex flex-wrap gap-1">
                                            {courseItems.map((it, idx) => (
                                              <span
                                                key={it.id || idx}
                                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-brand-light border border-brand-green/10 text-[10px] text-brand-dark/80"
                                                title={it.filePath || it.title}
                                              >
                                                {it.type === "video" ? <Video className="h-2.5 w-2.5 text-amber-600 shrink-0" /> : <FileText className="h-2.5 w-2.5 text-blue-600 shrink-0" />}
                                                <span className="truncate max-w-[150px]">{it.title}</span>
                                                {it.duration && <span className="text-[8px] font-mono text-brand-gold font-bold">{it.duration}</span>}
                                              </span>
                                            ))}
                                          </div>
                                        )}
                                      </td>
                                      <td className="border border-brand-green/10 p-3 text-center text-[10px]">
                                        {(() => {
                                          const effType = effectiveMaterialType(c.id);
                                          const overridden = typeOverrides[c.id] !== undefined;
                                          return (
                                            <div className="flex flex-col items-center gap-1.5">
                                              {/* Admin marks the delivery type: PDF file or video */}
                                              <select
                                                value={effType}
                                                onChange={(e) => handleChangeCourseType(c.id, e.target.value as MaterialType)}
                                                className="text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded border border-brand-green/20 bg-white text-brand-green focus:outline-none focus:border-brand-gold cursor-pointer"
                                              >
                                                <option value="pdf">PDF файл</option>
                                                <option value="video">Видео</option>
                                              </select>
                                              {overridden && (
                                                <button onClick={() => handleResetCourseType(c.id)} className="text-[8px] font-bold uppercase text-brand-dark/40 hover:text-red-600 cursor-pointer">
                                                  върни default
                                                </button>
                                              )}
                                            </div>
                                          );
                                        })()}
                                      </td>
                                      <td className="border border-brand-green/10 p-3 text-center">
                                        {(() => {
                                          const live = resolvePrice(c.slug || c.id, priceOverrides, c.priceEur);
                                          const draftVal = priceDraft[c.slug || c.id];
                                          const editing = draftVal !== undefined;
                                          const overridden = priceOverrides[c.slug || c.id] !== undefined;
                                          return (
                                            <div className="flex flex-col items-center gap-1">
                                              <div className="flex items-center gap-1">
                                                <input
                                                  type="number"
                                                  step="0.01"
                                                  min="0"
                                                  value={editing ? draftVal : live.toFixed(2)}
                                                  onChange={(e) => setPriceDraft(p => ({ ...p, [c.slug || c.id]: e.target.value }))}
                                                  className="w-20 text-xs font-mono font-bold text-center px-2 py-1 rounded border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-white"
                                                />
                                                <span className="text-xs font-bold text-brand-dark/50">€</span>
                                              </div>
                                              {editing ? (
                                                <button onClick={() => handleSavePrice(c.slug || c.id)} className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-brand-gold text-brand-dark hover:bg-brand-gold-light cursor-pointer">
                                                  Запиши
                                                </button>
                                              ) : overridden ? (
                                                <button onClick={() => handleResetPrice(c.slug || c.id)} className="text-[8px] font-bold uppercase text-brand-dark/40 hover:text-red-600 cursor-pointer">
                                                  върни default
                                                </button>
                                              ) : (
                                                <span className="text-[8px] text-brand-dark/30">default</span>
                                              )}
                                            </div>
                                          );
                                        })()}
                                      </td>
                                      <td className="border border-brand-green/10 p-3 text-center">
                                        {buyers.length > 0 ? (
                                          <button
                                            onClick={() => setExpandedCourseBuyers(isExpanded ? null : c.id)}
                                            className="text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded border border-brand-green/20 text-brand-green hover:bg-brand-green hover:text-white transition-colors cursor-pointer inline-flex items-center gap-1"
                                          >
                                            {buyers.length}
                                            <ChevronRight className={`h-3 w-3 transition-transform ${isExpanded ? "rotate-90" : ""}`} />
                                          </button>
                                        ) : (
                                          <span className="text-[10px] text-brand-dark/40">0</span>
                                        )}
                                      </td>
                                      <td className="border border-brand-green/10 p-3 text-center">
                                        <span className={`inline-block px-2 py-1 rounded-full text-[9px] font-bold uppercase ${c.published ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-800"}`}>
                                          {c.published ? "Активен" : "Скрит"}
                                        </span>
                                      </td>
                                      <td className="border border-brand-green/10 p-3 text-center">
                                        {(() => {
                                          const isVideo = effectiveMaterialType(c.id) === "video";
                                          const progress = libraryUploadProgress[c.slug || c.id];
                                          const existingLink = videoLinks[c.id];
                                          const draft = videoLinkDraft[c.id];
                                          const uploadControl = (() => {
                                            if (progress !== null && progress !== undefined) {
                                              return (
                                                <div className="space-y-1">
                                                  <div className="w-full bg-brand-green/10 rounded-full h-1.5 overflow-hidden">
                                                    <div className="h-full bg-brand-gold transition-all" style={{ width: `${progress}%` }} />
                                                  </div>
                                                  <span className="text-[9px] text-brand-dark/60">{progress}%</span>
                                                </div>
                                              );
                                            }
                                            const exists = libraryPdfExists[c.slug || c.id] || (courseItems && courseItems.length > 0) || !!c.filePath || !!dbMatch?.filePath;
                                            return (
                                              <div className="flex flex-col items-center gap-1.5 justify-center">
                                                {exists ? (
                                                  <span className="inline-flex items-center gap-1 text-[9px] font-bold uppercase text-green-700 bg-green-50 px-2 py-0.5 rounded border border-green-200">
                                                    <Check className="h-3 w-3" /> Качен
                                                  </span>
                                                ) : !isVideo || !existingLink ? (
                                                  <span className="inline-flex items-center gap-1 text-[9px] font-bold uppercase text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                                                    <AlertTriangle className="h-3 w-3" /> Липсва
                                                  </span>
                                                ) : null}
                                                <label className="inline-flex items-center gap-1 text-[9px] font-bold uppercase px-2 py-1 rounded border border-brand-gold/40 text-brand-gold hover:bg-brand-gold hover:text-brand-dark transition-colors cursor-pointer">
                                                  <Upload className="h-3 w-3" />
                                                  {exists ? "Прекачи" : isVideo ? "Качи видео" : "Качи PDF"}
                                                  <input
                                                    type="file"
                                                    accept={isVideo ? "video/*" : "application/pdf"}
                                                    className="hidden"
                                                    onChange={(e) => {
                                                      const f = e.target.files?.[0];
                                                      if (f) {
                                                        if (isVideo) handleUploadLibraryVideo(c.slug || c.id, f);
                                                        else handleUploadLibraryPdf(c.slug || c.id, f);
                                                      }
                                                      e.target.value = ""; // reset so the same file can be re-uploaded
                                                    }}
                                                  />
                                                </label>
                                              </div>
                                            );
                                          })();

                                          if (!isVideo) return uploadControl;

                                          // Video: prefer an external link (free bandwidth); upload stays as fallback.
                                          return (
                                            <div className="flex flex-col items-center gap-2">
                                              <div className="w-full space-y-1">
                                                <div className="flex items-center gap-1">
                                                  <input
                                                    type="url"
                                                    placeholder="YouTube/Vimeo линк"
                                                    value={draft ?? existingLink ?? ""}
                                                    onChange={(e) => setVideoLinkDraft(p => ({ ...p, [c.id]: e.target.value }))}
                                                    className="w-full text-[10px] px-2 py-1 rounded border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-white"
                                                  />
                                                  {draft !== undefined && (
                                                    <button onClick={() => handleSaveVideoLink(c.id)} className="text-[9px] font-bold uppercase px-1.5 py-1 rounded bg-brand-gold text-brand-dark hover:bg-brand-gold-light cursor-pointer shrink-0">
                                                      Запиши
                                                    </button>
                                                  )}
                                                </div>
                                                {existingLink && draft === undefined ? (
                                                  <div className="flex items-center justify-center gap-2">
                                                    <span className="inline-flex items-center gap-1 text-[9px] font-bold uppercase text-green-700">
                                                      <Check className="h-3 w-3" /> Линк (без разход)
                                                    </span>
                                                    <button onClick={() => handleClearVideoLink(c.id)} className="text-[8px] font-bold uppercase text-brand-dark/40 hover:text-red-600 cursor-pointer">
                                                      разкачи
                                                    </button>
                                                  </div>
                                                ) : (
                                                  <p className="text-[8px] text-brand-dark/40 leading-tight">Препоръчано за видео — трафикът е безплатен.</p>
                                                )}
                                              </div>
                                              {!existingLink && (
                                                <div className="w-full border-t border-brand-green/5 pt-1.5">
                                                  <p className="text-[8px] text-brand-dark/40 mb-1">или качи файл (плаща се трафик):</p>
                                                  {uploadControl}
                                                </div>
                                              )}
                                            </div>
                                          );
                                        })()}
                                      </td>
                                      <td className="border border-brand-green/10 p-3 text-center space-x-1 whitespace-nowrap">
                                        <button
                                          type="button"
                                          onClick={() => handleToggleLibraryPublished(c)}
                                          className="text-[9px] font-bold uppercase px-2 py-1 rounded border border-brand-green/20 text-brand-green hover:bg-brand-green hover:text-white transition-colors cursor-pointer"
                                        >
                                          {c.published ? "Скрий" : "Покажи"}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleDeleteLibraryCourse(c)}
                                          className="text-red-500 hover:text-red-700 p-1 cursor-pointer"
                                          title="Изтрий от каталога"
                                        >
                                          <Trash2 className="h-3.5 w-3.5 inline" />
                                        </button>
                                      </td>
                                    </tr>
                                    {isExpanded && buyers.length > 0 && (
                                      <tr>
                                        <td colSpan={7} className="border border-brand-green/10 p-3 bg-brand-light/50">
                                          <div className="space-y-2">
                                            <p className="text-[10px] font-black uppercase tracking-wider text-brand-green">Купувачи ({buyers.length})</p>
                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                                              {buyers.map(b => (
                                                <div key={b.email} className="bg-white border border-brand-green/10 rounded-lg p-2.5 text-[11px] flex items-start gap-2">
                                                  <Users className="h-3.5 w-3.5 text-brand-gold shrink-0 mt-0.5" />
                                                  <div className="flex-1 min-w-0">
                                                    <a href={`mailto:${b.email}`} className="font-mono text-brand-green hover:text-brand-gold block truncate">{b.email}</a>
                                                    {b.firmName && <div className="text-brand-dark/60 truncate">{b.firmName}</div>}
                                                    {b.contact && <div className="text-brand-dark/50">{b.contact}</div>}
                                                    {b.phone && <a href={`tel:${b.phone}`} className="font-mono text-brand-dark/70 hover:text-brand-gold">{b.phone}</a>}
                                                  </div>
                                                </div>
                                              ))}
                                            </div>
                                          </div>
                                        </td>
                                      </tr>
                                    )}
                                    </Fragment>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>

                      {/* REAL-TIME CLOUD COST METER & TRAFFIC BREAKDOWN (NEUTRAL CLOUD BRANDING, ACCURATE FREE LIMITS, DOUBLED SURCHARGE FOR PROFIT MARGIN) */}
                      {(() => {
                        // Calculate metrics from active buyers and courses
                        const activeBuyersCount = usersList.filter(u => (u.purchasedCourseIds || []).length > 0).length;
                        const totalGrantedMaterials = usersList.reduce((acc, u) => acc + (u.purchasedCourseIds || []).length, 0);
                        
                        // Storage: PDF materials average ~6 MB, Videos average ~450 MB
                        const videoCoursesCount = Object.keys(videoLinks).length;
                        const pdfCoursesCount = Math.max(0, LIBRARY_MATERIALS.length - videoCoursesCount);
                        const estStorageGB = (pdfCoursesCount * 0.008) + (videoCoursesCount * 0.45);
                        
                        // Monthly Traffic (Egress): average ~3 views/reads per granted material per month
                        const estMonthlyTrafficGB = (totalGrantedMaterials * 0.02) + (videoCoursesCount * activeBuyersCount * 0.45 * 2);
                        
                        // Real Cloud Free Tier limits: 10 GB Egress / month, 5 GB Storage, 1,500,000 Reads / month (50,000 / day)
                        const freeEgressGB = 10;
                        const trafficUsagePercent = Math.min(100, (estMonthlyTrafficGB / freeEgressGB) * 100);
                        
                        // DOUBLED surcharge pricing for company profit margin:
                        // Outbound Traffic: baseline ~$0.12/GB -> company doubled rate = €0.24 / GB
                        // Storage Capacity: baseline ~$0.02/GB/mo -> company doubled rate = €0.04 / GB / mo
                        // Read Requests: baseline ~$0.004/10k -> company doubled rate = €0.008 / 10k
                        const billableTrafficGB = Math.max(0, estMonthlyTrafficGB - freeEgressGB);
                        const billableStorageGB = Math.max(0, estStorageGB - 5);
                        
                        const egressCost = billableTrafficGB * 0.24;
                        const storageCost = billableStorageGB * 0.04;
                        const readsCost = (totalGrantedMaterials * 10 * 0.008) / 10000;
                        
                        const monthlyCostEur = egressCost + storageCost + readsCost;

                        return (
                          <div className="bg-gradient-to-br from-[#0F2A20] via-[#0A1F18] to-[#163D2E] text-white p-6 sm:p-7 rounded-3xl border border-brand-gold/30 shadow-xl space-y-6 font-sans">
                            {/* Header + Meter */}
                            <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 border-b border-white/10 pb-5">
                              <div className="space-y-1">
                                <div className="flex items-center gap-2">
                                  <span className="inline-flex items-center justify-center p-2 rounded-xl bg-brand-gold/20 text-brand-gold">
                                    <Activity className="h-5 w-5" />
                                  </span>
                                  <h3 className="font-serif text-lg font-bold text-white">Месечен разход & Трафик (Защитена облачна инфраструктура)</h3>
                                </div>
                                <p className="text-xs text-white/70 leading-relaxed">
                                  Изчислена сметка в реално време на база качените материали, активните клиенти и консумирания трафик в облачните сървъри.
                                </p>
                              </div>

                              {/* Big Bill Meter Box */}
                              <div className="bg-white/10 backdrop-blur-md border border-brand-gold/40 rounded-2xl px-5 py-3 text-right self-stretch md:self-auto flex md:flex-col justify-between items-center md:items-end">
                                <div className="text-[10px] font-black uppercase tracking-widest text-brand-gold">Ориентировъчна сметка за месеца</div>
                                <div className="font-serif text-2xl sm:text-3xl font-black text-white flex items-baseline gap-1">
                                  {monthlyCostEur > 0 ? (
                                    <>
                                      <span>{monthlyCostEur.toFixed(2)}</span>
                                      <span className="text-sm font-sans font-bold text-brand-gold">€</span>
                                    </>
                                  ) : (
                                    <span className="text-emerald-400 text-xl font-bold">0.00 € (Безплатно)</span>
                                  )}
                                </div>
                                <div className="text-[9px] text-white/50 font-mono">Прогнозен месечен разход</div>
                              </div>
                            </div>

                            {/* Real-time Usage Progress Bar */}
                            <div className="space-y-2">
                              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between text-xs font-bold gap-1">
                                <span className="flex items-center gap-1.5 text-white/90">
                                  <HardDrive className="h-4 w-4 text-brand-gold" />
                                  Месечен изходящ трафик (Облачна мрежа):
                                  <strong className="text-brand-gold font-mono">{estMonthlyTrafficGB.toFixed(1)} GB</strong>
                                </span>
                                <span className="text-[11px] text-white/60 font-mono">
                                  Включен безплатен лимит: 10 GB/месец ({trafficUsagePercent.toFixed(0)}%)
                                </span>
                              </div>
                              
                              {/* Progress Bar Container */}
                              <div className="w-full bg-white/10 rounded-full h-3 overflow-hidden p-0.5 border border-white/10">
                                <div 
                                  className={`h-full rounded-full transition-all duration-500 ${trafficUsagePercent > 80 ? "bg-gradient-to-r from-amber-400 to-red-500 shadow-[0_0_12px_rgba(239,68,68,0.6)]" : "bg-gradient-to-r from-emerald-400 to-brand-gold shadow-[0_0_10px_rgba(251,191,36,0.4)]"}`}
                                  style={{ width: `${Math.min(100, Math.max(3, trafficUsagePercent))}%` }}
                                />
                              </div>
                              
                              <div className="flex items-center justify-between text-[10px] text-white/50 pt-0.5 font-mono">
                                <span>0 GB</span>
                                <span>5 GB</span>
                                <span>10 GB (Включен безплатен лимит)</span>
                              </div>
                            </div>

                            {/* Breakdown Cards: How prices are formed */}
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
                              
                              {/* Card 1: Egress Bandwidth */}
                              <div className="bg-white/5 border border-white/10 rounded-2xl p-4 space-y-2 hover:bg-white/[0.08] transition-colors">
                                <div className="flex items-center justify-between">
                                  <span className="text-[10px] font-black uppercase tracking-wider text-brand-gold flex items-center gap-1">
                                    <Wifi className="h-3.5 w-3.5" /> 1. Изходящ трафик
                                  </span>
                                  <span className="text-[10px] font-bold font-mono bg-brand-gold/20 text-brand-gold px-2 py-0.5 rounded">
                                    €0.24 / GB
                                  </span>
                                </div>
                                <p className="text-[11px] text-white/80 leading-relaxed">
                                  <strong>От какво се сформира:</strong> Всеки път когато клиент отвори PDF или изгледа качен видео файл в профила си, файлът се доставя от защитения облачен сървър към браузъра му.
                                </p>
                                <div className="text-[10px] text-white/50 pt-1 border-t border-white/5 font-mono">
                                  Тарифа: €0.24 / GB трафик
                                </div>
                              </div>

                              {/* Card 2: Storage Size */}
                              <div className="bg-white/5 border border-white/10 rounded-2xl p-4 space-y-2 hover:bg-white/[0.08] transition-colors">
                                <div className="flex items-center justify-between">
                                  <span className="text-[10px] font-black uppercase tracking-wider text-brand-gold flex items-center gap-1">
                                    <Database className="h-3.5 w-3.5" /> 2. Заемано място
                                  </span>
                                  <span className="text-[10px] font-bold font-mono bg-brand-gold/20 text-brand-gold px-2 py-0.5 rounded">
                                    €0.04 / GB / мес
                                  </span>
                                </div>
                                <p className="text-[11px] text-white/80 leading-relaxed">
                                  <strong>От какво се сформира:</strong> Дисковото пространство от всички качени PDF наръчници ({estStorageGB.toFixed(2)} GB съхранение в облачния център за данни).
                                </p>
                                <div className="text-[10px] text-white/50 pt-1 border-t border-white/5 font-mono">
                                  Тарифа: €0.04 / GB заемано място
                                </div>
                              </div>

                              {/* Card 3: Read Operations */}
                              <div className="bg-white/5 border border-white/10 rounded-2xl p-4 space-y-2 hover:bg-white/[0.08] transition-colors">
                                <div className="flex items-center justify-between">
                                  <span className="text-[10px] font-black uppercase tracking-wider text-brand-gold flex items-center gap-1">
                                    <Eye className="h-3.5 w-3.5" /> 3. Отваряния (Заявки)
                                  </span>
                                  <span className="text-[10px] font-bold font-mono bg-brand-gold/20 text-brand-gold px-2 py-0.5 rounded">
                                    €0.008 / 10k
                                  </span>
                                </div>
                                <p className="text-[11px] text-white/80 leading-relaxed">
                                  <strong>От какво се сформира:</strong> Броят заявки за проверка на достъпа и отваряне на документите през облачния API порт.
                                </p>
                                <div className="text-[10px] text-white/50 pt-1 border-t border-white/5 font-mono">
                                  Тарифа: €0.008 / 10,000 отваряния
                                </div>
                              </div>

                            </div>

                            {/* Free Tier Notice */}
                            <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-emerald-200">
                              <div className="flex items-start gap-2.5">
                                <ShieldCheck className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" />
                                <div className="leading-relaxed">
                                  <strong className="text-emerald-300 block mb-0.5">Включен безплатен лимит в облачната мрежа:</strong>
                                  Първите <strong>10 GB трафик месечно</strong>, <strong>5 GB съхранение</strong> и <strong>1,500,000 отваряния месечно (50,000/ден)</strong> са <strong>100% БЕЗПЛАТНИ</strong>. Сметката започва да се отчита при надвишаване на тези прагове!
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  )}

                  {/* ADMIN TAB: LIVE TRAININGS */}
                  {activeAdminTab === "trainings" && (
                    <div className="bg-white border border-brand-green/5 p-6 sm:p-8 rounded-2xl shadow-md space-y-6 animate-fade-in">
                      <div className="flex items-center gap-3 border-b border-brand-green/5 pb-4">
                        <div className="p-2.5 bg-brand-gold/10 text-brand-gold rounded-xl">
                          <Video className="h-6 w-6" />
                        </div>
                        <div>
                          <h2 className="font-serif text-xl font-bold text-brand-green">Курсове на живо</h2>
                          <p className="text-xs text-brand-dark/50">Управление на специализирани онлайн обучения и Zoom курсове</p>
                        </div>
                      </div>

                      {/* Read-only notice — live courses curated in code */}
                      <div className="bg-brand-light/30 p-4 rounded-xl border border-brand-green/10 flex items-start gap-3">
                        <Video className="h-5 w-5 text-brand-gold shrink-0 mt-0.5" />
                        <div className="text-xs text-brand-dark/70 leading-relaxed">
                          <p className="font-bold text-brand-green mb-1">Live курсовете се поддържат в кода</p>
                          <p>Всеки курс има своя уникална страница и програма. За преглед и управление на записаните клиенти отворете таб <strong>„Записани“</strong>.</p>
                        </div>
                      </div>

                      {/* Training list */}
                      <div className="space-y-2">
                        <h3 className="font-bold text-brand-green text-sm uppercase tracking-wider">Качени курсове ({allTrainings.length})</h3>
                        {allTrainings.length === 0 ? (
                          <p className="text-xs text-brand-dark/50 italic py-4 text-center">Все още няма добавени онлайн обучения.</p>
                        ) : (
                          <div className="overflow-x-auto">
                            <table className="w-full text-xs border-collapse border border-brand-green/10">
                              <thead>
                                <tr className="bg-brand-green/5 text-[10px] font-bold text-brand-green uppercase">
                                  <th className="border border-brand-green/10 p-3 text-left">Курс</th>
                                  <th className="border border-brand-green/10 p-3 text-center">Тип</th>
                                  <th className="border border-brand-green/10 p-3 text-center">Цена</th>
                                  <th className="border border-brand-green/10 p-3 text-center">Записани</th>
                                  <th className="border border-brand-green/10 p-3 text-center">Статус</th>
                                  <th className="border border-brand-green/10 p-3 text-center">Действия</th>
                                </tr>
                              </thead>
                              <tbody>
                                {allTrainings.map((t) => {
                                  const enrolledCount = allEnrollments.filter(e => e.trainingId === t.id).length;
                                  return (
                                    <tr key={t.id} className="hover:bg-brand-light/30">
                                      <td className="border border-brand-green/10 p-3">
                                        <div className="font-bold text-brand-green">{t.title}</div>
                                        <div className="text-[10px] text-brand-dark/50">{t.shortDesc}</div>
                                        {t.type === "video" && t.videoUrl && (
                                          <a href={t.videoUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[10px] text-brand-gold hover:underline mt-1">
                                            <ExternalLink className="h-3 w-3" />
                                            Виж видеото
                                          </a>
                                        )}
                                      </td>
                                      <td className="border border-brand-green/10 p-3 text-center text-[10px]">
                                        {t.type === "video" ? "📹 Видео" : "📞 Zoom"}
                                      </td>
                                      <td className="border border-brand-green/10 p-3 text-center">
                                        {(() => {
                                          const live = resolvePrice(t.slug || t.id, priceOverrides, t.priceEur);
                                          const draftVal = priceDraft[t.slug || t.id];
                                          const editing = draftVal !== undefined;
                                          const overridden = priceOverrides[t.slug || t.id] !== undefined;
                                          return (
                                            <div className="flex flex-col items-center gap-1">
                                              <div className="flex items-center gap-1">
                                                <input
                                                  type="number"
                                                  step="0.01"
                                                  min="0"
                                                  value={editing ? draftVal : live.toFixed(2)}
                                                  onChange={(e) => setPriceDraft(p => ({ ...p, [t.slug || t.id]: e.target.value }))}
                                                  className="w-20 text-xs font-mono font-bold text-center px-2 py-1 rounded border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-white"
                                                />
                                                <span className="text-xs font-bold text-brand-dark/50">€</span>
                                              </div>
                                              {editing ? (
                                                <button onClick={() => handleSavePrice(t.slug || t.id)} className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-brand-gold text-brand-dark hover:bg-brand-gold-light cursor-pointer">
                                                  Запиши
                                                </button>
                                              ) : overridden ? (
                                                <button onClick={() => handleResetPrice(t.slug || t.id)} className="text-[8px] font-bold uppercase text-brand-dark/40 hover:text-red-600 cursor-pointer">
                                                  върни default
                                                </button>
                                              ) : (
                                                <span className="text-[8px] text-brand-dark/30">default</span>
                                              )}
                                            </div>
                                          );
                                        })()}
                                      </td>
                                      <td className="border border-brand-green/10 p-3 text-center font-mono">{enrolledCount}</td>
                                      <td className="border border-brand-green/10 p-3 text-center">
                                        <span className={`inline-block px-2 py-1 rounded-full text-[9px] font-bold uppercase ${t.published ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-800"}`}>
                                          {t.published ? "Активен" : "Скрит"}
                                        </span>
                                      </td>
                                      <td className="border border-brand-green/10 p-3 text-center space-x-1">
                                        <button onClick={() => handleToggleTrainingPublished(t)} className="text-[9px] font-bold uppercase px-2 py-1 rounded border border-brand-green/20 text-brand-green hover:bg-brand-green hover:text-white transition-colors cursor-pointer">
                                          {t.published ? "Скрий" : "Покажи"}
                                        </button>
                                        <button onClick={() => handleDeleteTraining(t)} className="text-red-500 hover:text-red-700 p-1 cursor-pointer" title="Изтрий">
                                          <Trash2 className="h-3.5 w-3.5 inline" />
                                        </button>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* ADMIN TAB: ENROLLMENTS */}
                  {activeAdminTab === "enrollments" && (
                    <div className="bg-white border border-brand-green/5 p-6 sm:p-8 rounded-2xl shadow-md space-y-6 animate-fade-in">
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-brand-green/5 pb-4">
                        <div className="flex items-center gap-3">
                          <div className="p-2.5 bg-brand-gold/10 text-brand-gold rounded-xl">
                            <UserCheck className="h-6 w-6" />
                          </div>
                          <div>
                            <h2 className="font-serif text-xl font-bold text-brand-green">Записани за обучения ({allEnrollments.length})</h2>
                            <p className="text-xs text-brand-dark/50">Преглед и управление на поръчки, плащания и участници в обучения</p>
                          </div>
                        </div>
                        {pendingEnrollmentsCount > 0 && (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-red-100 text-red-700 text-xs font-bold self-start sm:self-center shadow-sm">
                            <span className="w-2 h-2 rounded-full bg-red-500 animate-ping"></span>
                            {pendingEnrollmentsCount} нови чакащи
                          </span>
                        )}
                      </div>

                      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                        <div className="relative flex-1 font-sans">
                          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-brand-dark/40" />
                          <input
                            type="text"
                            value={enrollmentSearchQuery}
                            onChange={(e) => setEnrollmentSearchQuery(e.target.value)}
                            placeholder="Търси по име, email, телефон, курс…"
                            className="w-full text-xs pl-10 pr-4 py-2 rounded-lg border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-brand-light/40"
                          />
                        </div>
                      </div>

                      {(() => {
                        const q = enrollmentSearchQuery.toLowerCase();
                        const filtered = allEnrollments.filter(e =>
                          !q ||
                          e.fullName.toLowerCase().includes(q) ||
                          e.email.toLowerCase().includes(q) ||
                          e.phone.toLowerCase().includes(q) ||
                          e.trainingTitle.toLowerCase().includes(q) ||
                          (e.company || "").toLowerCase().includes(q)
                        );
                        if (filtered.length === 0) {
                          return <p className="text-xs text-brand-dark/50 italic py-8 text-center">Няма записани участници по този критерий.</p>;
                        }
                        return (
                          <div className="overflow-x-auto font-sans">
                            <table className="w-full text-xs border-collapse border border-brand-green/10">
                              <thead>
                                <tr className="bg-brand-green/5 text-[10px] font-bold text-brand-green uppercase">
                                  <th className="border border-brand-green/10 p-3 text-left">Участник</th>
                                  <th className="border border-brand-green/10 p-3 text-left">Контакти</th>
                                  <th className="border border-brand-green/10 p-3 text-left">Курс</th>
                                  <th className="border border-brand-green/10 p-3 text-center">Цена</th>
                                  <th className="border border-brand-green/10 p-3 text-center">Статус</th>
                                  <th className="border border-brand-green/10 p-3 text-center">Действия</th>
                                </tr>
                              </thead>
                              <tbody>
                                {filtered.map((enr) => {
                                  const isLiveMeeting = enr.trainingType === "zoom" || LIVE_COURSES.some(l => l.slug === enr.trainingId);
                                  const matchedCourse = dbCourses.find(c => c.id === enr.trainingId || c.slug === enr.trainingId || c.title === enr.trainingTitle);
                                  const isVideoTraining = enr.trainingType === "video" || enr.contentType === "video" || effectiveMaterialType(enr.trainingId) === "video" || !!(matchedCourse && (matchedCourse.type === "video" || matchedCourse.type === "multi" || matchedCourse.items?.some(i => i.type === "video") || matchedCourse.filePath?.endsWith(".mp4")));
                                  const isMultiCourse = matchedCourse?.type === "multi" || (matchedCourse?.items && matchedCourse.items.length > 1);
                                  return (
                                    <tr key={enr.id} className="hover:bg-brand-light/30">
                                      <td className="border border-brand-green/10 p-3">
                                        <div className="font-bold text-brand-green">{enr.fullName || "Няма въведено име"}</div>
                                        {enr.company && <div className="text-[10px] text-brand-dark/50">{enr.company}</div>}
                                        <div className="text-[9px] text-brand-dark/40 font-mono mt-0.5">{new Date(enr.createdAt).toLocaleString("bg-BG")}</div>
                                      </td>
                                      <td className="border border-brand-green/10 p-3">
                                        <a href={`mailto:${enr.email}`} className="text-brand-green hover:text-brand-gold font-mono block">{enr.email}</a>
                                        {enr.phone && <a href={`tel:${enr.phone}`} className="text-brand-dark/70 font-mono block mt-0.5">{enr.phone}</a>}
                                      </td>
                                      <td className="border border-brand-green/10 p-3">
                                        <div className="font-bold">{enr.trainingTitle}</div>
                                        <div className="text-[10px] text-brand-dark/50">
                                          {isLiveMeeting
                                            ? "📹 Live среща (Zoom)"
                                            : isMultiCourse
                                              ? `🎬 Курс (${matchedCourse?.items?.length} урока)`
                                              : isVideoTraining
                                                ? "📹 Видео курс"
                                                : "📄 PDF Наръчник"}
                                        </div>
                                      </td>
                                      <td className="border border-brand-green/10 p-3 text-center font-mono font-bold">{enr.priceEur.toFixed(2)} €</td>
                                      <td className="border border-brand-green/10 p-3 text-center">
                                        <span className={`inline-block px-2 py-1 rounded-full text-[9px] font-bold uppercase ${
                                          isLiveMeeting
                                            ? (enr.status === "contacted" ? "bg-blue-100 text-blue-800" :
                                               enr.status === "scheduled" ? "bg-purple-100 text-purple-800" :
                                               enr.status === "completed" ? "bg-green-100 text-green-800" :
                                               "bg-amber-100 text-amber-800")
                                            : (enr.status === "awaiting_payment" ? "bg-amber-100 text-amber-800" :
                                               enr.status === "access_granted" ? "bg-green-100 text-green-800" :
                                               enr.status === "paid" ? "bg-amber-100 text-amber-800" :
                                               "bg-gray-100 text-gray-800")
                                        }`}>
                                          {isLiveMeeting ? (
                                            enr.status === "contacted" ? "Свързан" :
                                            enr.status === "scheduled" ? "Насрочен" :
                                            enr.status === "completed" ? "Приключил" :
                                            "За насрочване"
                                          ) : (
                                            enr.status === "awaiting_payment" ? "Чака плащане" :
                                            enr.status === "access_granted" ? ((enr as { paidVia?: string }).paidVia === "card" ? "Отключен · карта" : "Отключен") :
                                            enr.status === "paid" ? "Платено" :
                                            enr.status === "refunded" ? "Възстановено" :
                                            enr.status
                                          )}
                                        </span>
                                      </td>
                                      <td className="border border-brand-green/10 p-3 text-center">
                                        <div className="flex flex-col items-center gap-1.5">
                                          {isLiveMeeting ? (
                                            <>
                                              {(!enr.status || enr.status === "pending" || enr.status === "awaiting_payment") && (
                                                <button onClick={() => handleUpdateEnrollmentStatus(enr, "contacted")} className="text-[9px] font-bold uppercase px-2 py-1 rounded bg-blue-600 text-white hover:bg-blue-700 transition-colors cursor-pointer">
                                                  Маркирай свързан
                                                </button>
                                              )}
                                              {enr.status === "contacted" && (
                                                <button onClick={() => handleUpdateEnrollmentStatus(enr, "scheduled")} className="text-[9px] font-bold uppercase px-2 py-1 rounded bg-purple-600 text-white hover:bg-purple-700 transition-colors cursor-pointer">
                                                  Насрочена среща
                                                </button>
                                              )}
                                              {enr.status === "scheduled" && (
                                                <button onClick={() => handleUpdateEnrollmentStatus(enr, "completed")} className="text-[9px] font-bold uppercase px-2 py-1 rounded bg-green-600 text-white hover:bg-green-700 transition-colors cursor-pointer">
                                                  Приключи
                                                </button>
                                              )}
                                            </>
                                          ) : (
                                            <>
                                              {enr.status === "awaiting_payment" ? (
                                                <button onClick={() => handleGrantEnrollmentAccess(enr)} className="text-[9px] font-bold uppercase px-2 py-1 rounded bg-brand-gold text-brand-dark hover:bg-brand-gold-light transition-colors cursor-pointer inline-flex items-center gap-1">
                                                  <Check className="h-3 w-3" /> Получено плащане
                                                </button>
                                              ) : enr.status === "access_granted" ? (
                                                <span className="text-[9px] font-bold uppercase text-green-700 inline-flex items-center gap-1">
                                                  <CheckCircle className="h-3 w-3" /> Отключен
                                                </span>
                                              ) : enr.status === "paid" ? (
                                                <button onClick={() => handleMarkEnrollmentContacted(enr)} className="text-[9px] font-bold uppercase px-2 py-1 rounded border border-brand-green/20 text-brand-green hover:bg-brand-green hover:text-white transition-colors cursor-pointer">
                                                  Маркирай свързан
                                                </button>
                                              ) : (
                                                <span className="text-[9px] text-brand-dark/40">—</span>
                                              )}
                                            </>
                                          )}
                                          <button onClick={() => handleDeleteEnrollment(enr)} className="text-[9px] font-bold uppercase px-2 py-1 rounded border border-red-200 text-red-600 hover:bg-red-600 hover:text-white transition-colors cursor-pointer inline-flex items-center gap-1" title="Изтрий записа">
                                            <Trash2 className="h-3 w-3" /> Изтрий
                                          </button>
                                        </div>
                                      </td>
                                    </tr>
                                  );
                                })}

                              </tbody>
                            </table>
                          </div>
                        );
                      })()}
                    </div>
                  )}

                  {/* ADMIN TAB 4: MESSAGES/CHAT */}
                  {activeAdminTab === "purchases" && <AdminPurchasesPanel />}
                  {activeAdminTab === "reviews" && <AdminReviewsPanel />}

                  {activeAdminTab === "messages" && (() => {
                    const chatUsers = usersList.filter(u => u.role === "user" && u.status === "approved");
                    const activeChatUser = chatUsers.find(u => u.email.toLowerCase() === adminActiveChatEmail.toLowerCase());
                    return (
                      <div className="bg-white border border-brand-green/5 p-6 sm:p-8 rounded-2xl shadow-md space-y-6 animate-fade-in">
                        <div className="flex items-center gap-3 border-b border-brand-green/5 pb-4">
                          <div className="p-2.5 bg-brand-gold/10 text-brand-gold rounded-xl">
                            <MessageSquare className="h-6 w-6" />
                          </div>
                          <div>
                            <h2 className="font-serif text-xl font-bold text-brand-green">Чат Център с Клиенти</h2>
                            <p className="text-xs text-brand-dark/50">Отговаряйте на запитвания и провеждайте консултации</p>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-12 border border-brand-green/10 rounded-2xl overflow-hidden h-[550px] bg-brand-light/10 font-sans">
                          {/* Users List Sidebar */}
                          <div className="md:col-span-4 border-r border-brand-green/10 flex flex-col h-full bg-white">
                            <div className="p-4 border-b border-brand-green/5 bg-brand-light/20">
                              <span className="text-[10px] font-bold text-brand-green uppercase tracking-wide">Активни диалози</span>
                            </div>
                            <div className="flex-1 overflow-y-auto divide-y divide-brand-green/5">
                              {chatUsers.map((user) => {
                                const lastMsg = user.messages[user.messages.length - 1];
                                const isSelected = user.email.toLowerCase() === adminActiveChatEmail.toLowerCase();
                                return (
                                  <button 
                                    key={user.email}
                                    onClick={() => handleOpenAdminUserChat(user.email)}
                                    className={`w-full text-left p-3.5 flex items-center gap-3 transition-colors cursor-pointer hover:bg-brand-light/40 border-0 bg-transparent ${isSelected ? "bg-brand-light/70 border-l-4 border-brand-gold" : ""}`}
                                  >
                                    <div className="w-8 h-8 rounded-full bg-brand-green text-white font-bold flex items-center justify-center text-xs shrink-0">
                                      {user.contact?.slice(0, 2).toUpperCase() || "КЛ"}
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <span className="text-xs font-bold text-brand-green block truncate leading-tight">{user.firmName}</span>
                                      <span className="text-[10px] text-brand-dark/50 block truncate">{user.contact}</span>
                                      {lastMsg && (
                                        <p className="text-[10px] text-brand-dark/65 truncate font-medium mt-0.5">
                                          {lastMsg.sender === "admin" ? "Вие: " : ""}{lastMsg.text}
                                        </p>
                                      )}
                                    </div>
                                  </button>
                                );
                              })}
                              {chatUsers.length === 0 && (
                                <p className="text-xs text-brand-dark/50 italic p-4 text-center font-sans">Няма регистрирани клиенти за чат.</p>
                              )}
                            </div>
                          </div>

                          {/* Chat Messages Panel */}
                          <div className="md:col-span-8 flex flex-col h-full bg-brand-light/5">
                            {activeChatUser ? (
                              <>
                                {/* Header */}
                                <div className="bg-brand-green px-5 py-3 flex items-center justify-between text-white border-b border-brand-gold/15">
                                  <div className="flex items-center gap-3 font-sans">
                                    <div className="w-8 h-8 rounded-full bg-brand-gold text-brand-dark font-bold flex items-center justify-center text-xs shrink-0">
                                      {activeChatUser.contact?.slice(0, 2).toUpperCase() || "КЛ"}
                                    </div>
                                    <div>
                                      <span className="text-xs font-bold block leading-tight">{activeChatUser.firmName}</span>
                                      <span className="text-[9px] text-white/70 block">МОЛ: {activeChatUser.contact} ({activeChatUser.phone})</span>
                                    </div>
                                  </div>
                                  <span className="text-[9px] font-bold uppercase tracking-wider bg-white/10 px-2 py-0.5 rounded">
                                    {activeChatUser.niche}
                                  </span>
                                </div>

                                {/* Messages List */}
                                <div className="flex-1 p-5 overflow-y-auto space-y-4">
                                  {activeChatUser.messages.length === 0 ? (
                                    <div className="h-full flex items-center justify-center text-center p-6 text-xs text-brand-dark/50 italic">
                                      Няма съобщения в този диалог. Изпратете първото съобщение по-долу.
                                    </div>
                                  ) : (
                                    activeChatUser.messages.map((msg) => {
                                      const isAdmin = msg.sender === "admin";
                                      return (
                                        <div 
                                          key={msg.id}
                                          className={`flex gap-3 max-w-[85%] ${isAdmin ? "ml-auto flex-row-reverse" : ""}`}
                                        >
                                          <div className={`w-7 h-7 rounded-full text-[10px] font-bold flex items-center justify-center border shrink-0 ${isAdmin ? "bg-brand-gold border-brand-gold text-brand-dark" : "bg-brand-green border-brand-green text-white"}`}>
                                            {isAdmin ? "ДН" : (activeChatUser.contact?.slice(0, 2).toUpperCase() || "КЛ")}
                                          </div>
                                          <div className={`space-y-1 p-3 rounded-2xl shadow-sm text-xs leading-relaxed ${isAdmin ? "bg-brand-green text-white rounded-tr-none" : "bg-white text-brand-dark rounded-tl-none border border-brand-green/5"}`}>
                                            <p>{msg.text}</p>
                                            <span className={`text-[8px] block text-right font-mono ${isAdmin ? "text-white/60" : "text-brand-dark/40"}`}>
                                              {new Date(msg.sentAt).toLocaleTimeString("bg-BG", { hour: '2-digit', minute: '2-digit' })}
                                            </span>
                                          </div>
                                        </div>
                                      );
                                    })
                                  )}
                                </div>

                                {/* Chat Footer Form */}
                                <form onSubmit={handleSendAdminMessage} className="bg-white p-3 border-t border-brand-green/10 flex gap-2.5 items-center">
                                  <input 
                                    type="text" 
                                    value={adminChatMessageText}
                                    onChange={(e) => setAdminChatMessageText(e.target.value)}
                                    placeholder={`Изпрати съобщение до ${activeChatUser.contact}...`}
                                    className="flex-1 text-xs px-4 py-2.5 rounded-xl border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-brand-light/30 text-brand-dark"
                                  />
                                  <button 
                                    type="submit" 
                                    className="p-2.5 bg-brand-green hover:bg-brand-green/90 text-white rounded-xl transition-all cursor-pointer border-0 shadow-sm"
                                  >
                                    <Send className="h-4 w-4" />
                                  </button>
                                </form>
                              </>
                            ) : (
                              <div className="flex-1 flex flex-col items-center justify-center text-center space-y-2 p-6">
                                <MessageSquare className="h-12 w-12 text-brand-dark/20" />
                                <h4 className="text-sm font-bold text-brand-green">Няма избран диалог</h4>
                                <p className="text-xs text-brand-dark/50 max-w-sm">
                                  Изберете клиент от списъка вляво, за да започнете диалог.
                                </p>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* ADMIN TAB 5: REGISTERS AUDIT */}
                  {activeAdminTab === "logs" && (() => {
                    const auditClients = usersList.filter(u => u.role === "user" && u.status === "approved");
                    const auditTarget = auditClients.find(u => u.email.toLowerCase() === auditUserEmail.toLowerCase());
                    const auditSites = sitesOf(auditTarget);
                    const auditSite = auditSites.find(s => s.id === auditSiteId) ?? auditSites[0];
                    const auditSv = auditSite ?? auditTarget;
                    const auditIsMain = !auditSite || auditSite.id === MAIN_SITE_ID;
                    const auditNiche = auditSv?.niche || auditTarget?.niche || "";
                    return (
                      <div className="bg-white border border-brand-green/5 p-6 sm:p-8 rounded-2xl shadow-md space-y-6 animate-fade-in">
                        {/* Selection header */}
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-brand-green/5 pb-4 font-sans">
                          <div className="flex items-center gap-3">
                            <div className="p-2.5 bg-brand-gold/10 text-brand-gold rounded-xl">
                              <Search className="h-6 w-6" />
                            </div>
                            <div>
                              <h2 className="font-serif text-xl font-bold text-brand-green">Одит на Клиентски Дневници</h2>
                              <p className="text-xs text-brand-dark/50">Преглед на дневниците по самоконтрол на одобрените обекти — по месец, с печат на всичко попълнено</p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <label className="text-[11px] font-bold text-brand-dark/70 uppercase">Обект:</label>
                            <select
                              value={auditUserEmail}
                              onChange={(e) => { setAuditUserEmail(e.target.value); setAuditSiteId(MAIN_SITE_ID); }}
                              className="text-xs border border-brand-green/20 rounded px-2.5 py-1.5 focus:outline-none focus:border-brand-gold bg-brand-light font-medium text-brand-dark"
                            >
                              <option value="">-- Изберете обект --</option>
                              {auditClients.map((user) => (
                                <option key={user.email} value={user.email}>
                                  {user.firmName} ({user.email}){siteCountOf(user) > 1 ? ` · ${siteCountOf(user)} обекта` : ""}
                                </option>
                              ))}
                            </select>
                            {auditSites.length > 1 && (
                              <select
                                value={auditSite?.id ?? MAIN_SITE_ID}
                                onChange={(e) => setAuditSiteId(e.target.value)}
                                className="text-xs border border-brand-green/20 rounded px-2.5 py-1.5 focus:outline-none focus:border-brand-gold bg-brand-light font-medium text-brand-dark"
                                aria-label="Обект на фирмата"
                              >
                                {auditSites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                              </select>
                            )}
                          </div>
                        </div>

                        {!auditTarget ? (
                          <div className="text-center py-12 text-xs text-brand-dark/50 italic border border-dashed border-brand-green/10 rounded-xl">
                            Моля, изберете клиентски обект от падащото меню горе, за да прегледате дневниците му по самоконтрол.
                          </div>
                        ) : (
                          <div className="space-y-6">
                            <PlanExtrasEditor
                              key={`plan-${auditTarget.email}`}
                              plan={effectivePlan(auditTarget)}
                              planIsDefault={!auditTarget.plan && auditTarget.subscriptionStatus !== "trial"}
                              extraRegisters={auditTarget.extraRegisters}
                              onSavePlan={(p) => handleSetPlan(auditTarget.email, p)}
                              onSaveExtras={(ids) => updateUser(auditTarget.email, {
                                extraRegisters: ids === null ? (deleteField() as unknown as string[]) : ids,
                              })}
                            />
                            <AdminReminderComposer
                              key={`composer-${auditTarget.email}`}
                              email={auditTarget.email}
                              firmName={auditTarget.firmName}
                            />
                            <RegistersTab
                              key={`${auditTarget.email}-${auditSite?.id ?? MAIN_SITE_ID}`}
                              email={auditTarget.email}
                              siteId={auditSite?.id ?? MAIN_SITE_ID}
                              firm={{
                                name: auditSites.length > 1 ? `${auditTarget.firmName} — ${auditSite?.name ?? ""}` : auditTarget.firmName,
                                eik: auditTarget.eik,
                                address: auditIsMain ? auditTarget.address : (auditSv?.address || auditTarget.address),
                                manager: auditIsMain ? (auditTarget.manager || auditTarget.contact) : (auditSv?.manager || auditTarget.manager || auditTarget.contact),
                              }}
                              fridges={auditSv?.customFridges ?? []}
                              freezers={auditSv?.customFreezers ?? []}
                              blastFreezers={auditSv?.customBlastFreezers ?? []}
                              storages={auditSv?.customStorages ?? []}
                              unitNorms={auditSv?.unitNorms}
                              employees={auditSv?.customEmployees ?? []}
                              meat={isMeatShopNiche(auditNiche)}
                              hotPoint={auditSv?.hasHotPoint ?? defaultHotPointForSector(getSectorForNiche(auditNiche))}
                              hotAppliances={auditSv?.hotAppliances ?? []}
                              restDays={auditSv?.restDays ?? []}
                              signature={auditTarget.signature}
                              signatureMode={auditTarget.signatureMode ?? "manual"}
                              plan={effectivePlan(auditTarget)}
                              extraRegisters={auditTarget.extraRegisters}
                              hygieneLayout={auditSv?.hygieneLayout}
                              cleaningLayout={auditSv?.cleaningLayout}
                              cleaningTemplate={auditSv?.cleaningTemplate}
                              readOnly
                            />
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </>
              ) : (
                <>
                  {(() => {
                    const currentUser = usersList.find(u => u.email.toLowerCase() === currentUserEmail.toLowerCase());
                    const status = currentUser?.status ?? "pending";
                    const subStatus = currentUser?.subscriptionStatus ?? "approved"; // legacy default = approved
                    const hasTrial = status === "approved" && subStatus === "trial" && trialDaysLeft(currentUser?.trialStartedAt, currentUser?.trialStartedAtMs) >= 0;
                    const hasSub = status === "approved" && subStatus === "approved" && (currentUser?.expiresAt ? (daysUntilExpiry(currentUser.expiresAt) ?? 0) >= 0 : true);
                    const isSubscribed = hasSub || hasTrial;

                    // Bookstore-only buyer / pending applicant / awaiting payment / expired:
                    // lock everything except "courses" and "packages".
                    if (!isSubscribed && activeTab !== "courses" && activeTab !== "packages") {
                      const feeEur = currentUser?.subscriptionFeeEur ?? 0;
                      return (
                        <div className="bg-white border border-brand-green/5 p-8 sm:p-10 rounded-2xl shadow-md animate-fade-in space-y-6 max-w-2xl mx-auto text-center">
                          <div className="inline-flex p-4 bg-brand-gold/10 text-brand-gold rounded-2xl mx-auto">
                            <Lock className="h-8 w-8" />
                          </div>
                          <div className="space-y-2">
                            <h2 className="font-serif text-2xl font-bold text-brand-green">
                              {subStatus === "awaiting_payment" ? `Плащане на абонамент` : status === "expired" || subStatus === "expired" ? `Изтекъл абонамент` : `Заключена секция`}
                            </h2>
                            <p className="text-sm text-brand-dark/70 leading-relaxed">
                              {subStatus === "pending" && (cardPayments
                                ? `Изберете абонаментен план и платете с карта — всички функции на портала се отключват веднага.`
                                : `Вашето заявление за абонамент е получено и се преглежда от д-р Николова. След одобрение и заплащане на абонамента, всички функции на портала се отключват.`)}
                              {subStatus === "awaiting_payment" && (cardPayments
                                ? `Остава само плащането. Платете месечния абонамент с карта и пълният достъп се отключва веднага.`
                                : `Заявлението Ви е одобрено! За да активирате пълния достъп до портала, моля заплатете месечния абонамент по-долу.`)}
                              {(status === "expired" || subStatus === "expired") && (cardPayments
                                ? `Вашият абонамент „БАБХ Спокойствие" е изтекъл. Изберете план и платете с карта — достъпът до дневниците и НАССР документите се възстановява веднага.`
                                : `Вашият абонамент „БАБХ Спокойствие" е изтекъл. За да възстановите достъпа си до електронните дневници и НАССР документи, моля свържете се с д-р Николова.`)}
                              {status !== "expired" && subStatus !== "expired" && subStatus !== "pending" && subStatus !== "awaiting_payment" && `Тази секция е достъпна само за клиенти с активен абонамент „БАБХ Спокойствие". Закупените от Вас курсове можете да четете в таб „Моите Обучения".`}
                            </p>
                          </div>
                          <div className="bg-brand-light/50 rounded-xl p-4 border border-brand-green/5 text-left text-xs text-brand-dark/70 space-y-1.5">
                            <p className="font-bold text-brand-green">С абонамента получавате:</p>
                            <p>✓ Електронни дневници за БАБХ самоконтрол</p>
                            <p>✓ Готови НАССР документи с Ваши данни</p>
                            <p>✓ Документи и тестове, изпратени персонално</p>
                            <p>✓ Директен чат с д-р Николова</p>
                            <p>✓ Инструменти (одит, срокове, етикети)</p>
                          </div>

                          {subStatus === "pending" && !cardPayments && (
                            <div className="bg-amber-50 border border-amber-200 text-amber-900 text-sm rounded-xl px-4 py-3">
                              ⏳ Заявлението Ви се обработва — обикновено отнема до 24 часа.
                            </div>
                          )}

                          {subStatus === "awaiting_payment" && (
                            <div className="space-y-3">
                              <div className="bg-brand-green/5 border border-brand-green/15 rounded-xl px-4 py-4 flex items-center justify-between">
                                <span className="text-sm font-bold text-brand-green">{currentUser?.requestedPlan ? `План „${PLAN_BY_ID[currentUser.requestedPlan].name}“ — 1 месец` : "Месечен абонамент"}</span>
                                <span className="font-serif text-2xl font-bold text-brand-gold">{feeEur.toFixed(2)} €</span>
                              </div>
                              <button
                                onClick={() => { setSubPayOpen(true); setSubPayStatus("idle"); setSubPayError(""); }}
                                className="inline-flex items-center gap-2 px-8 py-4 rounded-full bg-brand-gold text-brand-dark font-bold text-sm uppercase tracking-widest hover:bg-brand-gold-light transition-colors cursor-pointer shadow-lg shadow-brand-gold/20"
                              >
                                <CreditCard className="h-4 w-4" />
                                Плати абонамента
                              </button>
                            </div>
                          )}

                          {cardPayments && subStatus !== "awaiting_payment" ? (
                            <button
                              onClick={() => setActiveTab("packages")}
                              className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-brand-gold text-brand-dark font-bold text-sm uppercase tracking-wider hover:bg-brand-gold-light transition-colors cursor-pointer shadow-md shadow-brand-gold/20"
                            >
                              {status === "expired" || subStatus === "expired" ? "Поднови абонамента" : "Избери план"}
                              <ChevronRight className="h-4 w-4" />
                            </button>
                          ) : (status === "expired" || subStatus === "expired") ? (
                            <Link
                              href="/contact"
                              className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-full bg-brand-gold text-brand-dark font-bold text-sm uppercase tracking-wider hover:bg-brand-gold-light transition-colors cursor-pointer shadow-md shadow-brand-gold/20 text-center"
                            >
                              Свържи се за подновяване
                              <ChevronRight className="h-4 w-4" />
                            </Link>
                          ) : subStatus === "none" && (
                            <button
                              onClick={() => setSubApplyOpen(true)}
                              className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-brand-gold text-brand-dark font-bold text-sm uppercase tracking-wider hover:bg-brand-gold-light transition-colors cursor-pointer shadow-md shadow-brand-gold/20"
                            >
                              Тествай безплатно 14 дни
                              <ChevronRight className="h-4 w-4" />
                            </button>
                          )}

                          <button
                            onClick={() => setActiveTab("courses")}
                            className="block mx-auto text-xs text-brand-dark/50 hover:text-brand-gold underline underline-offset-4 cursor-pointer"
                          >
                            ← Към моите курсове
                          </button>
                        </div>
                      );
                    }

                    return (
                      <>
                        {/* TAB 1: ДНЕВНИЦИ ПО САМОКОНТРОЛ (нова система) */}
              {activeTab === "logs" && (() => {
                const sites = sitesOf(currentUser);
                const site = sites.find(s => s.id === activeSiteId) ?? sites[0];
                const siteId = site?.id ?? MAIN_SITE_ID;
                const sv = site ?? currentUser;
                const niche = sv?.niche || currentUser?.niche || firmInfo.niche;
                const isMain = siteId === MAIN_SITE_ID;
                return (
                  <>
                    {currentUser && (
                      <SitesBar
                        sites={sites}
                        activeId={siteId}
                        plan={currentUser.requestedPlan ?? effectivePlan(currentUser)}
                        defaultNiche={currentUser.niche || firmInfo.niche}
                        onSelect={setActiveSiteId}
                        onAdd={handleAddSite}
                        onEdit={handleEditSite}
                        onRemove={handleRemoveSite}
                        onOpenEquipment={() => setEquipmentOpen(true)}
                        signatureMode={currentUser.signatureMode ?? "manual"}
                        hasSignature={!!currentUser.signature}
                      />
                    )}
                <RegistersTab
                  key={siteId}
                  email={currentUserEmail}
                  siteId={siteId}
                  firm={{
                    name: sites.length > 1 ? `${firmInfo.name} — ${site?.name ?? ""}` : firmInfo.name,
                    eik: firmInfo.eik,
                    address: isMain ? firmInfo.address : (sv?.address || firmInfo.address),
                    manager: isMain ? firmInfo.manager : (sv?.manager || firmInfo.manager),
                  }}
                  fridges={sv?.customFridges ?? ["Хладилна витрина №1"]}
                  freezers={sv?.customFreezers ?? ["Фризер №1"]}
                  blastFreezers={sv?.customBlastFreezers ?? []}
                  storages={sv?.customStorages ?? []}
                  unitNorms={sv?.unitNorms}
                  employees={sv?.customEmployees ?? []}
                  meat={isMeatShopNiche(niche)}
                  hotPoint={sv?.hasHotPoint ?? defaultHotPointForSector(getSectorForNiche(niche))}
                  hotAppliances={sv?.hotAppliances ?? []}
                  restDays={sv?.restDays ?? []}
                  signature={currentUser?.signature}
                  signatureMode={currentUser?.signatureMode ?? "manual"}
                  tourSeen={currentUser?.registersTourSeen ?? false}
                  plan={effectivePlan(currentUser)}
                  extraRegisters={currentUser?.extraRegisters}
                  hygieneLayout={sv?.hygieneLayout}
                  cleaningLayout={sv?.cleaningLayout}
                  cleaningTemplate={sv?.cleaningTemplate}
                  autoCleaningChecklist={sv?.autoCleaningChecklist ?? false}
                  autoDuner={sv?.autoDuner ?? false}
                  autoPrework={sv?.autoPrework ?? false}
                  autoTemps={sv?.autoTemps ?? false}
                  autoStaffHygiene={sv?.autoStaffHygiene ?? false}
                  autoCleaning={sv?.autoCleaning ?? false}
                  autoFryerOil={sv?.autoFryerOil ?? false}
                  autoBaking={sv?.autoBaking ?? false}
                  autoCookedMeals={sv?.autoCookedMeals ?? false}
                  autoResidue={sv?.autoResidue ?? false}
                  autoHygieneWeekly={sv?.autoHygieneWeekly ?? false}
                  autoHygieneMonthly={sv?.autoHygieneMonthly ?? false}
                  onTourDone={async () => { await updateUser(currentUserEmail, { registersTourSeen: true }); }}
                  emailReminders={currentUser?.emailReminders !== false}
                  equipmentOpen={currentUser ? equipmentOpen : undefined}
                  onEquipmentOpenChange={currentUser ? setEquipmentOpen : undefined}
                  onToggleEmailReminders={async (on) => { await updateUser(currentUserEmail, { emailReminders: on }); }}
                  onSaveEquipment={async (patch) => {
                    const me = meForSites();
                    if (!me) return;
                    await updateUser(currentUserEmail, siteProfilePatch(me, siteId, patch) as Partial<DankaUser>);
                  }}
                />
                  </>
                );
              })()}



              
              {/* CLIENT TAB 3: ASSIGNED (ДОКУМЕНТИ & ТЕСТОВЕ) */}
              {activeTab === "assigned" && (() => {
                const assignedDocs = currentUser?.assignedDocs || [];
                return (
                  <div className="bg-white border border-brand-green/5 p-6 sm:p-8 rounded-2xl shadow-md space-y-6 animate-fade-in font-sans">
                    <div className="flex items-center gap-3 border-b border-brand-green/5 pb-4">
                      <div className="p-2.5 bg-brand-gold/10 text-brand-gold rounded-xl">
                        <FileCheck className="h-6 w-6" />
                      </div>
                      <div>
                        <h2 className="font-serif text-xl font-bold text-brand-green">Възложени Документи & Тестове</h2>
                        <p className="text-xs text-brand-dark/50">Преглеждайте и изпълнявайте материалите, изпратени от д-р Николова</p>
                      </div>
                    </div>

                    {assignedDocs.length === 0 ? (
                      <div className="text-center py-10 border border-dashed border-brand-green/10 rounded-xl space-y-2">
                        <CheckCircle className="h-8 w-8 text-green-500 mx-auto" />
                        <p className="text-xs text-brand-dark/50 italic font-medium">Нямате нови възложени материали или тестове.</p>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 gap-4">
                        {assignedDocs.map((material) => (
                          <div 
                            key={material.id} 
                            className={`border rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors ${
                              material.status === "completed" 
                                ? "bg-green-50/20 border-green-200" 
                                : "bg-brand-light/30 border-brand-green/10 hover:border-brand-gold/45"
                            }`}
                          >
                            <div className="space-y-1">
                              <div className="flex items-center gap-2">
                                <span className={`text-[9px] font-bold uppercase px-2 py-0.5 rounded-full ${
                                  material.type === "test" 
                                    ? "bg-amber-100 text-amber-800" 
                                    : "bg-blue-100 text-blue-800"
                                }`}>
                                  {material.type === "test" ? "Тест" : "Документ"}
                                </span>
                                {material.fileName && (
                                  <span className="inline-flex items-center gap-1 text-[9px] font-bold uppercase bg-brand-gold/10 text-brand-gold px-2 py-0.5 rounded-full">
                                    <Paperclip className="h-3 w-3" /> Файл
                                  </span>
                                )}
                              </div>
                              <h3 className="font-serif text-base font-bold text-brand-green">{material.title}</h3>
                              <p className="text-[10px] text-brand-dark/50 font-mono">
                                Изпратен на: {new Date(material.assignedAt).toLocaleDateString("bg-BG")}
                              </p>
                              {material.status === "completed" && material.type === "test" && (
                                <p className="text-xs font-bold text-green-700">
                                  Резултат: {material.score}% ({material.userAnswers?.filter((ans, idx) => ans === material.questions?.[idx].correctIdx).length || 0}/{material.questions?.length} верни)
                                </p>
                              )}
                            </div>

                            <div className="shrink-0 flex items-center gap-2">
                              {material.status === "completed" ? (
                                <>
                                  <span className="inline-flex items-center gap-1 text-xs text-green-600 font-bold bg-green-100/50 px-3 py-1.5 rounded-lg">
                                    <CheckCircle className="h-4 w-4" /> Изпълнен
                                  </span>
                                  {material.type === "test" && material.score !== undefined && material.score >= 80 && (
                                    <button
                                      onClick={() => alert("Сертификатът за това обучение успешно се генерира (демо). В пълната версия тук се изтегля PDF.")}
                                      className="px-3 py-1.5 bg-brand-gold hover:bg-amber-500 text-brand-dark font-bold text-[10px] uppercase rounded-lg flex items-center gap-1 transition-colors shadow-sm cursor-pointer border-0"
                                      title="Изтегли сертификат за преминато обучение"
                                    >
                                      <Download className="h-3.5 w-3.5" /> Сертификат
                                    </button>
                                  )}
                                </>
                              ) : (
                                <button
                                  onClick={() => {
                                    setActiveAssignedMaterial(material);
                                    if (material.type === "test") {
                                      setUserTestAnswers(new Array(material.questions?.length || 0).fill(-1));
                                    }
                                  }}
                                  className="px-4 py-2 bg-brand-green hover:bg-brand-green/90 text-white font-bold text-xs uppercase tracking-wider rounded-lg transition-colors cursor-pointer shadow border-0"
                                >
                                  {material.type === "test" ? "Реши Теста" : "Прочети"}
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}
{/* TAB 3: MY PURCHASED COURSES */}
              {activeTab === "courses" && (() => {
                const currentUser = usersList.find(u => u.email.toLowerCase() === currentUserEmail.toLowerCase());
                const myIds = currentUser?.purchasedCourseIds || [];
                const grantedEnrollmentIds = myEnrollments
                  .filter(e => e.status === "access_granted" || e.status === "paid")
                  .flatMap(e => [e.trainingId, e.trainingTitle].filter(Boolean));

                const allMyUnlockedIds = expandWithBundleItems(
                  Array.from(new Set([...myIds, ...grantedEnrollmentIds]))
                );

                // 1. Static Library Materials
                const unlockedMaterials = LIBRARY_MATERIALS.filter(m => 
                  allMyUnlockedIds.some(id => 
                    id === m.slug || 
                    id === m.title || 
                    id.toLowerCase() === m.title.toLowerCase() || 
                    id.toLowerCase() === m.slug.toLowerCase()
                  )
                );

                // 2. Admin database courses (Firestore courses collection)
                const unlockedDbCourses = dbCourses.filter(c => 
                  allMyUnlockedIds.some(id => 
                    id === c.id || 
                    (c.slug && id === c.slug) || 
                    id === c.title || 
                    id.toLowerCase() === c.title.toLowerCase() ||
                    (c.slug && id.toLowerCase() === c.slug.toLowerCase())
                  )
                );

                // 3. Admin database trainings (Firestore trainings collection)
                const unlockedDbTrainings = dbTrainings.filter(t => 
                  allMyUnlockedIds.some(id => 
                    id === t.id || 
                    (t.slug && id === t.slug) || 
                    id === t.title || 
                    id.toLowerCase() === t.title.toLowerCase()
                  )
                );

                // 4. Live Courses
                const unlockedLive = LIVE_COURSES.filter(l => 
                  allMyUnlockedIds.some(id => 
                    id === l.slug || 
                    id === l.title || 
                    id.toLowerCase() === l.title.toLowerCase()
                  )
                );

                // 5. Extra enrollments with access granted that didn't match the lists above
                const matchedTitles = new Set([
                  ...unlockedMaterials.map(m => m.title.toLowerCase()),
                  ...unlockedDbCourses.map(c => c.title.toLowerCase()),
                  ...unlockedDbTrainings.map(t => t.title.toLowerCase()),
                  ...unlockedLive.map(l => l.title.toLowerCase()),
                ]);

                const extraUnlockedEnrollments = myEnrollments.filter(e => 
                  (e.status === "access_granted" || e.status === "paid" || myIds.includes(e.trainingId) || myIds.includes(e.trainingTitle)) &&
                  !matchedTitles.has((e.trainingTitle || "").toLowerCase())
                );

                const pendingEnrollments = myEnrollments.filter(e => e.status === "awaiting_payment" || e.status === "pending" || e.status === "contacted" || e.status === "scheduled");
                const hasAny = unlockedMaterials.length > 0 || unlockedDbCourses.length > 0 || unlockedDbTrainings.length > 0 || unlockedLive.length > 0 || extraUnlockedEnrollments.length > 0 || pendingEnrollments.length > 0;

                return (
                  <div className="bg-white border border-brand-green/5 p-6 sm:p-8 rounded-2xl shadow-md space-y-6">
                    <div className="flex items-center justify-between gap-3 border-b border-brand-green/5 pb-4">
                      <div className="flex items-center gap-3">
                        <div className="p-2.5 bg-brand-gold/10 text-brand-gold rounded-xl">
                          <BookOpen className="h-6 w-6" />
                        </div>
                        <div>
                          <h2 className="font-serif text-xl font-bold text-brand-green">Моите обучения</h2>
                          <p className="text-xs text-brand-dark/50">Отключените и чакащите материали във Вашия профил</p>
                        </div>
                      </div>
                      <Link href="/library" className="hidden sm:inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider px-3 py-2 rounded-lg border border-brand-gold/40 text-brand-gold hover:bg-brand-gold hover:text-brand-dark transition-colors cursor-pointer whitespace-nowrap">
                        <PlusCircle className="h-3.5 w-3.5" />
                        Дигитална книжарница
                      </Link>
                    </div>

                    {!hasAny ? (
                      <div className="text-center py-10 border border-dashed border-brand-green/10 rounded-xl space-y-3">
                        <BookOpen className="h-10 w-10 text-brand-gold/40 mx-auto" />
                        <p className="text-sm text-brand-dark/60">Все още нямате закупени или заявени обучения.</p>
                        <Link href="/training" className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider px-4 py-2 rounded-full bg-brand-gold text-brand-dark hover:bg-brand-gold-light transition-colors cursor-pointer">
                          Към обученията →
                        </Link>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
                        {/* UNLOCKED STATIC LIBRARY MATERIALS (GREEN) */}
                        {unlockedMaterials.map(m => {
                          const isVideo = effectiveMaterialType(m.slug) === "video";
                          const hasLink = isVideo && !!videoLinks[m.slug];
                          return (
                            <div key={m.slug} className="border border-brand-green/15 rounded-2xl p-5 flex flex-col justify-between hover:border-brand-gold/40 hover:shadow-md transition-all duration-300 bg-white">
                              <div className="space-y-3">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="inline-flex items-center gap-1 text-[9px] font-bold uppercase bg-green-100 text-green-800 px-2.5 py-1 rounded-full">
                                    <CheckCircle className="h-3 w-3 text-green-600" /> Отключен
                                  </span>
                                  <span className="text-[10px] text-brand-dark/40 font-mono">
                                    {isVideo ? "🎬 Видео" : "📄 PDF"}
                                  </span>
                                </div>
                                <h4 className="font-serif text-base font-bold text-brand-green">{m.title}</h4>
                                <p className="text-xs text-brand-dark/60 leading-normal">{m.tagline}</p>
                              </div>
                              <div className="space-y-2 mt-6">
                                {m.slug === "prakticheska-biblia-paket-vsichki-chasti" ? (
                                  <div className="space-y-2.5">
                                    <div className="p-3 bg-brand-gold/10 border border-brand-gold/30 rounded-xl space-y-1">
                                      <span className="text-[10px] font-black uppercase text-brand-dark flex items-center gap-1.5">
                                        <Layers className="h-3.5 w-3.5 text-brand-gold" />
                                        Всички 3 части са отключени!
                                      </span>
                                      <p className="text-[11px] text-brand-dark/70 leading-snug">
                                        Отворете всяка част директно от бутоните по-долу или разгледайте отделните им карти в профила:
                                      </p>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                      <Link
                                        href="/library/prakticheska-biblia-chast-1/viewer"
                                        className="inline-flex items-center justify-center gap-1 bg-brand-green hover:bg-brand-green/90 text-white font-bold text-[10px] uppercase py-2.5 px-2 rounded-xl transition-colors text-center shadow"
                                      >
                                        <BookOpen className="h-3.5 w-3.5" /> Част I (Четец)
                                      </Link>
                                      <Link
                                        href="/library/prakticheska-biblia-chast-2/viewer"
                                        className="inline-flex items-center justify-center gap-1 bg-brand-green hover:bg-brand-green/90 text-white font-bold text-[10px] uppercase py-2.5 px-2 rounded-xl transition-colors text-center shadow"
                                      >
                                        <BookOpen className="h-3.5 w-3.5" /> Част II (Четец)
                                      </Link>
                                      <Link
                                        href="/library/prakticheska-biblia-chast-3/viewer"
                                        className="inline-flex items-center justify-center gap-1 bg-brand-green hover:bg-brand-green/90 text-white font-bold text-[10px] uppercase py-2.5 px-2 rounded-xl transition-colors text-center shadow"
                                      >
                                        <BookOpen className="h-3.5 w-3.5" /> Част III (Четец)
                                      </Link>
                                    </div>
                                    <a
                                      href="https://drive.google.com/file/d/13xOUsJPL--w7gyRbsK8Bjyi_Qfl1e0-R/view?usp=drive_link"
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center justify-center gap-1.5 bg-brand-gold/15 hover:bg-brand-gold/25 text-brand-dark font-bold text-[11px] uppercase py-2 px-3 rounded-xl transition-colors w-full text-center border border-brand-gold/40"
                                    >
                                      <Gift className="h-3.5 w-3.5 text-brand-gold" /> БОНУС: Грешки при воденето на записи (Drive)
                                    </a>
                                  </div>
                                ) : (
                                  <>
                                    {hasLink ? (
                                      <button
                                        onClick={() => setWatchLinkSlug(m.slug)}
                                        className="inline-flex items-center justify-center gap-2 bg-brand-green hover:bg-brand-green/90 text-white font-bold text-xs uppercase py-3 rounded-xl transition-colors w-full cursor-pointer text-center shadow border-0"
                                      >
                                        <Video className="h-4 w-4" />
                                        Гледай в профила
                                      </button>
                                    ) : (
                                      <Link
                                        href={((m.items && m.items.length > 1) || m.slug === "video-etiketirane") ? `/courses/${m.slug}/viewer` : `/library/${m.slug}/viewer`}
                                        className="inline-flex items-center justify-center gap-2 bg-brand-green hover:bg-brand-green/90 text-white font-bold text-xs uppercase py-3 rounded-xl transition-colors w-full cursor-pointer text-center shadow"
                                      >
                                        {isVideo ? <Video className="h-4 w-4" /> : <BookOpen className="h-4 w-4" />}
                                        {isVideo ? "Гледай в профила" : "Чети в профила"}
                                      </Link>
                                    )}

                                    {m.downloadUrl && (
                                      <a
                                        href={m.downloadUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center justify-center gap-1.5 bg-brand-gold/10 hover:bg-brand-gold/20 text-brand-dark font-bold text-xs uppercase py-2.5 px-3 rounded-xl transition-colors w-full cursor-pointer text-center border border-brand-gold/30"
                                      >
                                        <Download className="h-3.5 w-3.5 text-brand-gold" /> Изтегли файла (Drive)
                                      </a>
                                    )}

                                    {m.bonus && (
                                      <a
                                        href={m.bonus.url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center justify-center gap-1.5 bg-brand-green/5 hover:bg-brand-green/10 text-brand-green font-bold text-[11px] uppercase py-2 px-3 rounded-xl transition-colors w-full cursor-pointer text-center border border-brand-green/15"
                                      >
                                        <Gift className="h-3.5 w-3.5 text-brand-gold" /> Бонус: {m.bonus.title}
                                      </a>
                                    )}

                                    {m.files?.map(f => (
                                      <Link
                                        key={f.path}
                                        href={`/library/${m.slug}/viewer?file=${encodeURIComponent(f.path)}`}
                                        className="inline-flex items-center justify-center gap-1.5 bg-brand-gold/10 hover:bg-brand-gold/20 text-brand-dark font-bold text-[11px] uppercase py-2.5 px-3 rounded-xl transition-colors w-full cursor-pointer text-center border border-brand-gold/30"
                                      >
                                        <Gift className="h-3.5 w-3.5 text-brand-gold" /> Чети: {f.title}
                                      </Link>
                                    ))}
                                  </>
                                )}

                                <p className="pt-1 text-[9px] text-center text-brand-dark/40 flex items-center justify-center gap-1">
                                  <ShieldCheck className="h-3 w-3 text-brand-gold/70" /> Достъпен за четене онлайн
                                </p>
                              </div>
                            </div>
                          );
                        })}

                        {/* UNLOCKED DATABASE COURSES (GREEN) */}
                        {unlockedDbCourses.map(c => {
                          const isLink = (c.type ?? "pdf") === "link";
                          const isMulti = c.type === "multi" || (c.items && c.items.length > 1);
                          const hasVideo = c.type === "video" || c.items?.some(i => i.type === "video") || c.filePath?.endsWith(".mp4");
                          const badgeText = isLink
                            ? "🌐 Външен курс"
                            : isMulti
                              ? `🎬 Курс (${c.items?.length || 0} урока)`
                              : hasVideo
                                ? "📹 Видео курс"
                                : "📄 PDF Наръчник";

                          return (
                            <div key={c.id} className="border border-brand-green/15 rounded-2xl p-5 flex flex-col justify-between hover:border-brand-gold/40 hover:shadow-md transition-all duration-300 bg-white">
                              <div className="space-y-3">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="inline-flex items-center gap-1 text-[9px] font-bold uppercase bg-green-100 text-green-800 px-2.5 py-1 rounded-full">
                                    <CheckCircle className="h-3 w-3 text-green-600" /> Отключен
                                  </span>
                                  <span className="text-[10px] text-brand-dark/40 font-mono">
                                    {badgeText}
                                  </span>
                                </div>
                                <h4 className="font-serif text-base font-bold text-brand-green">{c.title}</h4>
                                <p className="text-xs text-brand-dark/60 leading-normal">{c.description}</p>
                              </div>
                              <div className="space-y-2 mt-6">
                                {isLink && c.externalUrl ? (
                                  <a
                                    href={c.externalUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center justify-center gap-2 bg-brand-green hover:bg-brand-green/90 text-white font-bold text-xs uppercase py-3 rounded-xl transition-colors w-full cursor-pointer text-center shadow"
                                  >
                                    <ExternalLink className="h-4 w-4" /> Отвори курса
                                  </a>
                                ) : (
                                  <Link
                                    href={`/courses/${c.slug || c.id}/viewer`}
                                    className="inline-flex items-center justify-center gap-2 bg-brand-green hover:bg-brand-green/90 text-white font-bold text-xs uppercase py-3 rounded-xl transition-colors w-full cursor-pointer text-center shadow"
                                  >
                                    {hasVideo || isMulti ? <Video className="h-4 w-4" /> : <BookOpen className="h-4 w-4" />}
                                    {hasVideo || isMulti ? "Гледай / Чети в профила" : "Чети в профила"}
                                  </Link>
                                )}
                                <p className="pt-1 text-[9px] text-center text-brand-dark/40 flex items-center justify-center gap-1">
                                  <ShieldCheck className="h-3 w-3 text-brand-gold/70" /> Достъпен за гледане и четене онлайн
                                </p>
                              </div>
                            </div>
                          );
                        })}

                        {/* UNLOCKED DATABASE TRAININGS (GREEN) */}
                        {unlockedDbTrainings.map(t => (
                          <div key={t.id} className="border border-brand-green/15 rounded-2xl p-5 flex flex-col justify-between hover:border-brand-gold/40 hover:shadow-md transition-all duration-300 bg-white">
                            <div className="space-y-3">
                              <div className="flex items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1 text-[9px] font-bold uppercase bg-green-100 text-green-800 px-2.5 py-1 rounded-full">
                                  <CheckCircle className="h-3 w-3 text-green-600" /> Отключен
                                </span>
                                <span className="text-[10px] text-brand-dark/40 font-mono">
                                  {t.type === "zoom" ? "📹 Live/Zoom" : "📹 Видео курс"}
                                </span>
                              </div>
                              <h4 className="font-serif text-base font-bold text-brand-green">{t.title}</h4>
                              <p className="text-xs text-brand-dark/60 leading-normal">{t.shortDesc}</p>
                            </div>
                            <div className="space-y-2 mt-6">
                              {t.videoUrl ? (
                                <a
                                  href={t.videoUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center justify-center gap-2 bg-brand-green hover:bg-brand-green/90 text-white font-bold text-xs uppercase py-3 rounded-xl transition-colors w-full cursor-pointer text-center shadow"
                                >
                                  <Video className="h-4 w-4" /> Гледай обучението
                                </a>
                              ) : (
                                <div className="p-3 bg-brand-green/5 border border-brand-green/10 rounded-xl text-center text-xs text-brand-green font-medium">
                                  {t.type === "zoom" ? "Д-р Николова ще се свърже с Вас с данни за сесията." : "Обучението е успешно отключено."}
                                </div>
                              )}
                              <p className="pt-1 text-[9px] text-center text-brand-dark/40 flex items-center justify-center gap-1">
                                <ShieldCheck className="h-3 w-3 text-brand-gold/70" /> Достъпно в профила
                              </p>
                            </div>
                          </div>
                        ))}

                        {/* UNLOCKED LIVE COURSES (GREEN) */}
                        {unlockedLive.map(l => (
                          <div key={l.slug} className="border border-brand-green/15 rounded-2xl p-5 flex flex-col justify-between hover:border-brand-gold/40 hover:shadow-md transition-all duration-300 bg-white">
                            <div className="space-y-3">
                              <div className="flex items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1 text-[9px] font-bold uppercase bg-green-100 text-green-800 px-2.5 py-1 rounded-full">
                                  <CheckCircle className="h-3 w-3 text-green-600" /> Записан / Отключен
                                </span>
                                <span className="text-[10px] text-brand-dark/40 font-mono">
                                  📹 Live Zoom
                                </span>
                              </div>
                              <h4 className="font-serif text-base font-bold text-brand-green">{l.title}</h4>
                              <p className="text-xs text-brand-dark/60 leading-normal">{l.tagline}</p>
                            </div>
                            <div className="space-y-2 mt-6">
                              <div className="p-3 bg-brand-green/5 border border-brand-green/10 rounded-xl text-center text-xs text-brand-green font-medium">
                                Вие сте записани за това live обучение. Д-р Николова ще се свърже с Вас за датите на сесиите.
                              </div>
                            </div>
                          </div>
                        ))}

                        {/* EXTRA UNLOCKED ENROLLMENTS (GREEN) */}
                        {extraUnlockedEnrollments.map(enr => (
                          <div key={enr.id} className="border border-brand-green/15 rounded-2xl p-5 flex flex-col justify-between hover:border-brand-gold/40 hover:shadow-md transition-all duration-300 bg-white">
                            <div className="space-y-3">
                              <div className="flex items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1 text-[9px] font-bold uppercase bg-green-100 text-green-800 px-2.5 py-1 rounded-full">
                                  <CheckCircle className="h-3 w-3 text-green-600" /> Отключен
                                </span>
                                <span className="text-[10px] text-brand-dark/40 font-mono">
                                  📄 Материал
                                </span>
                              </div>
                              <h4 className="font-serif text-base font-bold text-brand-green">{enr.trainingTitle}</h4>
                              <p className="text-xs text-brand-dark/60 leading-normal">
                                Платено — достъпът е отключен в профила Ви.
                              </p>
                            </div>
                            <div className="space-y-2 mt-6">
                              <p className="pt-1 text-[9px] text-center text-brand-dark/40 flex items-center justify-center gap-1">
                                <ShieldCheck className="h-3 w-3 text-brand-gold/70" /> Достъпен в профила
                              </p>
                            </div>
                          </div>
                        ))}

                        {/* PENDING / LOCKED ENROLLMENTS (AMBER/BLUE) */}
                        {pendingEnrollments.map(enr => {
                          const isLive = enr.trainingType === "zoom" || LIVE_COURSES.some(l => l.slug === enr.trainingId);
                          const mat = LIBRARY_MATERIALS.find(m => m.slug === enr.trainingId || m.title === enr.trainingTitle);
                          // Live курс, който още не е платен — с карта се плаща като останалите.
                          const liveUnpaid = isLive && cardPayments && enr.status === "awaiting_payment";
                          return (
                            <div key={enr.id} className="border-2 border-amber-200 bg-amber-50/40 rounded-2xl p-5 flex flex-col justify-between hover:border-amber-300 transition-all duration-300 shadow-sm relative overflow-hidden">
                              <div className="space-y-3">
                                <div className="flex items-center justify-between gap-2">
                                  <span className={`inline-flex items-center gap-1.5 text-[9px] font-black uppercase px-2.5 py-1 rounded-full border ${
                                    isLive ? "bg-blue-100 text-blue-800 border-blue-200" : "bg-red-100 text-red-700 border-red-200"
                                  }`}>
                                    {isLive ? <Video className="h-3 w-3 text-blue-600" /> : <Lock className="h-3 w-3 text-red-600" />}
                                    {isLive ? (enr.status === "contacted" ? "Свързан с д-р Николова" : enr.status === "scheduled" ? "Насрочена среща" : "Заявка за Live среща") : "Заключен"}
                                  </span>
                                  <span className="text-xs font-bold text-brand-green font-mono bg-white px-2 py-0.5 rounded-md border border-brand-green/10">
                                    {enr.priceEur.toFixed(2)} €
                                  </span>
                                </div>

                                <h4 className="font-serif text-base font-bold text-brand-green">{enr.trainingTitle}</h4>
                                <p className="text-xs text-brand-dark/70 leading-normal">
                                  {mat?.tagline || (isLive
                                    ? "Заявката за Live обучение е приета успешно."
                                    : cardPayments
                                      ? "Платете с карта и пакетът се отключва веднага в профила Ви."
                                      : "След извършване на банков превод пакетът се отключва автоматично в профила Ви.")}
                                </p>


                                <div className="bg-white/80 rounded-xl p-2.5 border border-amber-200/60 text-[11px] text-brand-dark/80 leading-tight space-y-1">
                                  <div className="font-bold flex items-center gap-1 text-brand-green">
                                    <Clock className="h-3.5 w-3.5 text-brand-gold" />
                                    {liveUnpaid ? "Чака плащане" : isLive ? "Очаквайте връзка за насрочване" : cardPayments ? "Чака плащане" : "Чака плащане по банков път"}
                                  </div>
                                  <div>
                                    {liveUnpaid
                                      ? "След плащането мястото Ви е запазено и д-р Николова ще се свърже с Вас за датите."
                                      : isLive
                                        ? "Д-р Николова ще се свърже с Вас на посочените телефон и имейл за уточняване на датата и часа на провеждане."
                                        : cardPayments
                                          ? "Достъпът се отключва веднага след плащането с карта."
                                          : "До 24 часа след постъпване на превода обучението ще се отключи в профила Ви."}
                                  </div>
                                </div>
                              </div>

                              {(!isLive || liveUnpaid) && (
                                <button
                                  onClick={() => setPayEnrollment(enr)}
                                  className="mt-6 inline-flex items-center justify-center gap-2 bg-gradient-to-r from-brand-gold to-amber-500 hover:from-amber-500 hover:to-brand-gold text-brand-dark font-bold text-xs uppercase py-3 rounded-xl transition-all w-full cursor-pointer text-center shadow-md shadow-brand-gold/20 border-0"
                                >
                                  {cardPayments ? <CreditCard className="h-4 w-4 text-brand-dark" /> : <Landmark className="h-4 w-4 text-brand-dark" />}
                                  {cardPayments ? `Плати ${enr.priceEur.toFixed(2)} €` : "Данни за банков превод"}
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })()}

              
              {/* CLIENT TAB 5: CHAT (ЧАТ С АДМИНИСТРАТОР) */}
              {activeTab === "chat" && (() => {
                const messages = currentUser?.messages || [];
                return (
                  <div className="bg-white border border-brand-green/5 rounded-2xl shadow-md overflow-hidden animate-fade-in flex flex-col h-[600px] font-sans">
                    {/* Header */}
                    <div className="bg-brand-green px-5 py-4 flex items-center justify-between text-white border-b border-brand-gold/15">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-full bg-brand-gold text-brand-dark font-bold flex items-center justify-center text-xs shrink-0">
                          ДН
                        </div>
                        <div>
                          <h3 className="font-serif text-sm sm:text-base font-bold leading-tight">д-р Данка Николова</h3>
                          <p className="text-[10px] text-white/70 block">Главен консултант по безопасност на храните</p>
                        </div>
                      </div>
                      <span className="text-[9px] font-bold uppercase tracking-wider bg-white/10 px-2.5 py-0.5 rounded-full">
                        Администратор
                      </span>
                    </div>

                    {/* Messages List */}
                    <div className="flex-1 p-5 overflow-y-auto bg-brand-light/5 space-y-4">
                      {messages.length === 0 ? (
                        <div className="h-full flex flex-col items-center justify-center text-center p-6 space-y-2 text-xs text-brand-dark/50 italic">
                          <MessageSquare className="h-8 w-8 text-brand-dark/20" />
                          <p>Нямате предишни съобщения с администратора.</p>
                          <p className="max-w-xs font-normal">Задайте своите въпроси относно Вашите НАССР системи, дневници или предстоящи БАБХ проверки.</p>
                        </div>
                      ) : (
                        messages.map((msg) => {
                          const isMe = msg.sender === "user";
                          return (
                            <div 
                              key={msg.id}
                              className={`flex gap-3 max-w-[85%] ${isMe ? "ml-auto flex-row-reverse" : ""}`}
                            >
                              <div className={`w-7 h-7 rounded-full text-[10px] font-bold flex items-center justify-center border shrink-0 ${isMe ? "bg-brand-green border-brand-green text-white" : "bg-brand-gold border-brand-gold text-brand-dark"}`}>
                                {isMe ? (currentUser?.contact?.slice(0, 2).toUpperCase() || "КЛ") : "ДН"}
                              </div>
                              <div className={`space-y-1 p-3 rounded-2xl shadow-sm text-xs leading-relaxed ${isMe ? "bg-brand-green text-white rounded-tr-none" : "bg-white text-brand-dark rounded-tl-none border border-brand-green/5"}`}>
                                <p>{msg.text}</p>
                                <span className={`text-[8px] block text-right font-mono ${isMe ? "text-white/60" : "text-brand-dark/40"}`}>
                                  {new Date(msg.sentAt).toLocaleTimeString("bg-BG", { hour: '2-digit', minute: '2-digit' })}
                                </span>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>

                    {/* Footer Form — директната връзка с д-р Николова е в „Професионал" и VIP */}
                    {!planHasChat(effectivePlan(currentUser)) ? (
                      <div className="bg-brand-gold/10 p-4 border-t border-brand-gold/25 flex flex-col sm:flex-row items-start sm:items-center gap-3">
                        <Lock className="h-4 w-4 text-brand-gold-dark shrink-0" />
                        <p className="flex-1 text-xs text-brand-dark/75 leading-relaxed">
                          Тук получавате съобщенията от администратора. <strong className="text-brand-green">Директна връзка с д-р Николова</strong> за консултации е включена в пакет „{PLAN_BY_ID.pro.name}“ и „{PLAN_BY_ID.vip.name}“.
                        </p>
                        <button
                          type="button"
                          onClick={() => setActiveTab("packages")}
                          className="text-[10px] font-bold uppercase tracking-wider px-4 py-2 rounded-full bg-brand-green text-white hover:bg-brand-green/90 cursor-pointer border-0 whitespace-nowrap"
                        >
                          Виж пакетите
                        </button>
                      </div>
                    ) : (
                    <form onSubmit={handleSendUserMessage} className="bg-white p-3 border-t border-brand-green/10 flex gap-2.5 items-center">
                      <input 
                        type="text" 
                        value={userChatMessageText}
                        onChange={(e) => setUserChatMessageText(e.target.value)}
                        placeholder="Въведете съобщение към д-р Николова..."
                        className="flex-1 text-xs px-4 py-2.5 rounded-xl border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-brand-light/30 text-brand-dark"
                      />
                      <button 
                        type="submit" 
                        className="p-2.5 bg-brand-green hover:bg-brand-green/90 text-white rounded-xl transition-all cursor-pointer border-0 shadow-sm"
                      >
                        <Send className="h-4 w-4" />
                      </button>
                    </form>
                    )}
                  </div>
                );
              })()}
{/* TAB 4: USEFUL SYSTEM TOOLS (ИНСТРУМЕНТИ) */}
              {activeTab === "tools" && (
                <div className="space-y-8">
                  {/* STORAGE SHELF-LIFE CALCULATOR */}
                  <div className="bg-white border border-brand-green/5 p-6 sm:p-8 rounded-2xl shadow-md space-y-6">
                    <div className="flex items-center gap-3 border-b border-brand-green/5 pb-4">
                      <div className="p-2 bg-brand-gold/10 text-brand-gold rounded-xl">
                        <Clock className="h-5 w-5" />
                      </div>
                      <div>
                        <h2 className="font-serif text-lg font-bold text-brand-green">Калкулатор за срок на годност</h2>
                        <p className="text-[10px] text-brand-dark/50">Изчислете кога изтичат отворените суровини според изискванията</p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-end">
                      <div className="space-y-4">
                        <div className="space-y-1">
                          <label className="text-[11px] font-bold text-brand-dark uppercase tracking-wider block">Вид суровина / съставка:</label>
                          <select 
                            value={foodType} 
                            onChange={(e) => setFoodType(e.target.value)} 
                            className="w-full text-xs border border-brand-green/20 rounded-lg p-2 bg-brand-light focus:outline-none focus:border-brand-gold"
                          >
                            <option value="milk">Прясно мляко (отворено, хладилник) - 48 часа</option>
                            <option value="meat">Сурово мляно месо (охладено) - 72 часа</option>
                            <option value="eggs_pasteurised">Пастьоризиран яйчен меланж - 120 часа</option>
                            <option value="canned_open">Отворени консерви (метални опаковки) - 24 часа</option>
                            <option value="cooked_dish">Сготвени ястия (готови за консумация) - 48 часа</option>
                          </select>
                        </div>

                        <div className="space-y-1">
                          <label className="text-[11px] font-bold text-brand-dark uppercase tracking-wider block">Дата и час на отваряне / приготвяне:</label>
                          <input 
                            type="datetime-local" 
                            value={openedTime}
                            onChange={(e) => setOpenedTime(e.target.value)}
                            className="w-full text-xs border border-brand-green/20 rounded-lg p-2 bg-brand-light focus:outline-none focus:border-brand-gold"
                          />
                        </div>

                        <button 
                          onClick={calculateFoodExpiry}
                          className="bg-brand-green hover:bg-brand-green/90 text-white font-bold text-xs uppercase tracking-wider px-5 py-2.5 rounded-lg transition-colors cursor-pointer w-full"
                        >
                          Изчисли срок на брак
                        </button>
                      </div>

                      {calculatedExpiry && (
                        <div className="bg-brand-light p-5 rounded-xl border border-brand-green/5 text-center space-y-3">
                          <span className="text-[10px] font-bold text-brand-gold uppercase tracking-wider block">ЕТИКЕТ ЗА ПРОСЛЕДИМОСТ</span>
                          
                          <div className="border border-dashed border-brand-dark/20 p-4 bg-white rounded space-y-1 inline-block text-left w-full">
                            <span className="text-[10px] block font-bold text-brand-green uppercase">ОБЕКТ: {firmInfo.name || "Вкусни Мигове"}</span>
                            <span className="text-xs font-bold block">Продукт: {
                              foodType === "milk" ? "Прясно мляко" :
                              foodType === "meat" ? "Мляно месо" :
                              foodType === "eggs_pasteurised" ? "Яйчен меланж" :
                              foodType === "canned_open" ? "Отворена консерва" : "Сготвено ястие"
                            }</span>
                            <span className="text-[10px] text-brand-dark/60 block">Отворен на: {openedTime.replace("T", " ")}</span>
                            <span className="text-xs font-bold text-red-600 block mt-1">ГОДЕН ДО: {calculatedExpiry}</span>
                          </div>

                          <button 
                            onClick={() => {
                              const product = foodType === "milk" ? "Прясно мляко" :
                                              foodType === "meat" ? "Мляно месо" :
                                              foodType === "eggs_pasteurised" ? "Яйчен меланж" :
                                              foodType === "canned_open" ? "Отворена консерва" : "Сготвено ястие";
                              handlePrintLabel(product, openedTime.replace("T", " "), calculatedExpiry);
                            }}
                            className="bg-brand-gold hover:bg-brand-gold-light text-brand-dark font-bold text-[10px] uppercase px-4 py-2 rounded transition-colors flex items-center gap-1.5 cursor-pointer mx-auto shadow"
                          >
                            <Printer className="h-3 w-3" /> Принтирай етикет
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                </div>
              )}

              {/* TAB 5: FIRM PROFILE SETTINGS (ФИРМА И ПРОФИЛ) */}
              {activeTab === "settings" && (
                <div className="bg-white border border-brand-green/5 p-6 sm:p-8 rounded-2xl shadow-md space-y-6">
                  <div className="flex items-center gap-3 border-b border-brand-green/5 pb-4">
                    <div className="p-2 bg-brand-gold/10 text-brand-gold rounded-xl">
                      <Building className="h-5 w-5" />
                    </div>
                    <div>
                      <h2 className="font-serif text-lg font-bold text-brand-green">Фирма и Обект</h2>
                      <p className="text-[10px] text-brand-dark/50">Въведете детайлите на фирмата за авто-генериране на документи</p>
                    </div>
                  </div>

                  <form onSubmit={handleSaveFirm} className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <label className="text-[11px] font-bold text-brand-dark uppercase tracking-wider block">Наименование на Фирмата</label>
                        <input 
                          type="text" 
                          required
                          value={firmInfo.name} 
                          onChange={(e) => setFirmInfo({...firmInfo, name: e.target.value})} 
                          placeholder="напр. Ресторант Вечер ЕООД"
                          className="w-full text-sm px-4 py-2.5 rounded-lg border border-brand-green/20 focus:outline-none focus:border-brand-gold transition-colors bg-brand-light/50 font-medium"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[11px] font-bold text-brand-dark uppercase tracking-wider block">Булстат / ЕИК</label>
                        <input 
                          type="text" 
                          required
                          value={firmInfo.eik} 
                          onChange={(e) => setFirmInfo({...firmInfo, eik: e.target.value})} 
                          placeholder="напр. 207123456"
                          className="w-full text-sm px-4 py-2.5 rounded-lg border border-brand-green/20 focus:outline-none focus:border-brand-gold transition-colors bg-brand-light/50 font-mono"
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-brand-dark uppercase tracking-wider block">Адрес на обекта</label>
                      <input 
                        type="text" 
                        required
                        value={firmInfo.address} 
                        onChange={(e) => setFirmInfo({...firmInfo, address: e.target.value})} 
                        placeholder="напр. гр. Пловдив, ул. Главна 12"
                        className="w-full text-sm px-4 py-2.5 rounded-lg border border-brand-green/20 focus:outline-none focus:border-brand-gold transition-colors bg-brand-light/50"
                      />
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <label className="text-[11px] font-bold text-brand-dark uppercase tracking-wider block">Име на управител / МОЛ</label>
                        <input 
                          type="text" 
                          required
                          value={firmInfo.manager} 
                          onChange={(e) => setFirmInfo({...firmInfo, manager: e.target.value})} 
                          placeholder="напр. Иван Иванов"
                          className="w-full text-sm px-4 py-2.5 rounded-lg border border-brand-green/20 focus:outline-none focus:border-brand-gold transition-colors bg-brand-light/50"
                        />
                      </div>
                                            <div className="space-y-1">
                        <label className="text-[11px] font-bold text-brand-dark uppercase tracking-wider block">Основен Сектор</label>
                        <select 
                          value={getSectorForNiche(firmInfo.niche)} 
                          onChange={(e) => {
                            const newSector = e.target.value;
                            setFirmInfo({...firmInfo, niche: BUSINESS_CATEGORIES[newSector][0]});
                          }} 
                          className="w-full text-sm px-4 py-2.5 rounded-lg border border-brand-green/20 focus:outline-none focus:border-brand-gold transition-colors bg-brand-light/50 font-medium"
                        >
                          {Object.keys(BUSINESS_CATEGORIES).map(sector => (
                            <option key={sector} value={sector}>{sector}</option>
                          ))}
                        </select>
                      </div>
                      <div className="space-y-1">
                        <label className="text-[11px] font-bold text-brand-dark uppercase tracking-wider block">Специфичен Обект / Категория</label>
                        <select 
                          value={firmInfo.niche} 
                          onChange={(e) => setFirmInfo({...firmInfo, niche: e.target.value})} 
                          className="w-full text-sm px-4 py-2.5 rounded-lg border border-brand-green/20 focus:outline-none focus:border-brand-gold transition-colors bg-brand-light/50 font-medium"
                        >
                          {BUSINESS_CATEGORIES[getSectorForNiche(firmInfo.niche)]?.map(niche => (
                            <option key={niche} value={niche}>{niche}</option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <button 
                      type="submit" 
                      className="bg-brand-green hover:bg-brand-green/90 text-white font-bold text-xs uppercase tracking-wider px-6 py-3 rounded-lg transition-colors cursor-pointer w-full"
                    >
                      Запази настройките на фирмата
                    </button>
                  </form>
                </div>
              )}

              {/* TAB 7: АБОНАМЕНТНИ ПАКЕТИ */}
              {activeTab === "packages" && (
                <div className="bg-white border border-brand-green/5 p-6 sm:p-8 rounded-2xl shadow-md space-y-8 animate-fade-in text-brand-dark">
                  <div className="flex items-center gap-3 border-b border-brand-green/5 pb-4">
                    <div className="p-2.5 bg-brand-gold/10 text-brand-gold rounded-xl">
                      <Building className="h-6 w-6" />
                    </div>
                    <div>
                      <h2 className="font-serif text-xl font-bold text-brand-green">Абонаментни Пакети „БАБХ Спокойствие“</h2>
                      <p className="text-xs text-brand-dark/50">Изберете най-подходящия план за сигурността на Вашия бизнес</p>
                    </div>
                  </div>

                  {status === "approved" && subStatus === "trial" && trialDaysLeft(currentUser?.trialStartedAt, currentUser?.trialStartedAtMs) < 0 && (
                    <div className="bg-red-50 border border-red-200 text-red-900 rounded-2xl p-5 flex items-start gap-4">
                      <AlertTriangle className="h-6 w-6 text-red-600 shrink-0 mt-0.5 animate-pulse" />
                      <div className="space-y-1 text-sm font-sans text-left">
                        <p className="font-bold text-base">Вашият 14-дневен безплатен пробен период изтече!</p>
                        <p className="text-xs text-red-800/90 leading-relaxed">
                          За да запазите достъпа си до дигиталните самоконтролни дневници и автоматичния НАССР генератор, моля изберете един от абонаментните ни планове по-долу и {cardPayments ? "платете с карта — достъпът продължава веднага." : "направете банков превод."}
                        </p>
                      </div>
                    </div>
                  )}

                  {status === "approved" && subStatus === "trial" && trialDaysLeft(currentUser?.trialStartedAt, currentUser?.trialStartedAtMs) >= 0 && (
                    <div className="bg-emerald-50 border border-emerald-200 text-emerald-950 rounded-2xl p-5 flex items-start gap-4">
                      <CheckCircle className="h-6 w-6 text-emerald-600 shrink-0 mt-0.5" />
                      <div className="space-y-1 text-sm font-sans text-left">
                        <p className="font-bold text-base">Вие сте в безплатен пробен период!</p>
                        <p className="text-xs text-emerald-900/80 leading-relaxed">
                          Остават Ви още <strong className="text-emerald-700 font-black">{trialDaysLeft(currentUser?.trialStartedAt, currentUser?.trialStartedAtMs)} дни</strong> безплатен пробен достъп с възможностите на план „{PLAN_BY_ID.standard.name}“. За да си осигурите дългосрочно съответствие и сигурност, можете да изберете абонаментен пакет от предложените по-долу по всяко време.
                        </p>
                      </div>
                    </div>
                  )}

                  {status === "approved" && subStatus === "approved" && (
                    <div className="bg-brand-green/5 border border-brand-green/15 text-brand-green rounded-2xl p-5 flex items-start gap-4">
                      <ShieldCheck className="h-6 w-6 text-brand-gold shrink-0 mt-0.5" />
                      <div className="space-y-1 text-sm font-sans text-left">
                        <p className="font-bold text-base">Активен план „{PLAN_BY_ID[effectivePlan(currentUser)].name}“</p>
                        <p className="text-xs text-brand-dark/70 leading-relaxed">
                          Абонаментът Ви е платен до: <strong className="font-mono text-brand-gold-dark font-bold">{currentUser?.expiresAt || "—"}</strong>.{" "}
                          {currentUser?.autoRenew ? "Подновява се автоматично с карта." : "За подновяване направете нов превод преди тази дата."}
                        </p>
                        {currentUser?.stripeSubscriptionId ? (
                          <div className="pt-1"><AutoRenewControl autoRenew={!!currentUser.autoRenew} expiresAt={currentUser.expiresAt} /></div>
                        ) : cardPayments && !currentUser?.requestedPlan && (
                          <div className="pt-2 max-w-sm">
                            <SubscriptionCardPay amountLabel={formatEur(planFeeEur(effectivePlan(currentUser), siteCountOf(currentUser)))} hasAutoPay={false} />
                            <p className="text-[10px] text-brand-dark/50 mt-1">
                              {(daysUntilExpiry(currentUser?.expiresAt ?? "") ?? 0) >= 4
                                ? `Първото таксуване е на ${currentUser?.expiresAt} — платеният месец не се губи.`
                                : "Таксува се сега и после автоматично всеки месец."}
                            </p>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Program intro */}
                  <div className="bg-brand-green/[0.04] border border-brand-green/10 rounded-3xl p-6 sm:p-7 text-left font-sans">
                    <p className="text-[10px] font-black uppercase tracking-[0.2em] text-brand-gold-dark mb-2">Пакети за дигитално водене на записи</p>
                    <h3 className="font-serif text-xl sm:text-2xl font-bold text-brand-green leading-snug">
                      Всички дневници по самоконтрол — онлайн, с напомняния и готови за проверка от БАБХ
                    </h3>
                    <p className="text-sm text-brand-dark/75 leading-relaxed mt-3 max-w-3xl">
                      Изберете пакет според дейността на обекта. {cardPayments ? (
                        <>Плащането е <strong className="text-brand-green">месечно с карта</strong> — планът се активира веднага и се подновява автоматично. Можете да го спрете по всяко време.</>
                      ) : (
                        <>Плащането е <strong className="text-brand-green">месечно, по банков път</strong> — достъпът се активира след получаване на превода.</>
                      )} Можете да надградите пакета по всяко време.
                    </p>
                  </div>

                  {/* Packages Grid */}
                  {(() => {
                    const curPlan = effectivePlan(currentUser);
                    const hasActivePlan = status === "approved" && subStatus === "approved";
                    const requested = currentUser?.requestedPlan;
                    return (
                      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5 font-sans text-left items-stretch">
                        {PLANS.map(p => {
                          const isCurrent = hasActivePlan && curPlan === p.id;
                          const isRequested = requested === p.id;
                          const isLower = hasActivePlan && PLAN_RANK[p.id] < PLAN_RANK[curPlan];
                          const dark = !!p.featured;
                          const delta = planDelta(p.id);
                          return (
                            <div
                              key={p.id}
                              className={`relative flex flex-col rounded-[1.75rem] p-6 transition-all duration-300 hover:-translate-y-1 ${
                                dark
                                  ? "bg-gradient-to-br from-[#0D2B1C] via-brand-green to-[#0A2318] text-white shadow-2xl shadow-brand-green/25 ring-1 ring-brand-gold/30"
                                  : p.id === "vip"
                                    ? "bg-gradient-to-b from-brand-gold/[0.08] to-white ring-1 ring-brand-gold/30 shadow-sm hover:shadow-xl"
                                    : "bg-white ring-1 ring-brand-green/10 shadow-sm hover:shadow-xl hover:ring-brand-gold/40"
                              } ${isCurrent ? "ring-2 ring-brand-gold" : ""}`}
                            >
                              <div className="flex items-center justify-between gap-2 min-h-[26px]">
                                <span className={`text-[10px] font-black uppercase tracking-[0.15em] ${dark ? "text-white/50" : "text-brand-dark/40"}`}>{p.tierLabel}</span>
                                {isCurrent ? (
                                  <span className="text-[9px] font-black uppercase tracking-wider bg-brand-gold text-brand-dark px-2.5 py-1 rounded-full">Вашият план</span>
                                ) : dark ? (
                                  <span className="inline-flex items-center gap-1 text-[9px] font-black uppercase tracking-wider bg-brand-gold text-brand-dark px-2.5 py-1 rounded-full"><Star className="h-3 w-3" fill="currentColor" /> Препоръчан</span>
                                ) : null}
                              </div>
                              <h3 className={`font-serif text-xl font-bold mt-2 ${dark ? "text-white" : "text-brand-green"}`}>{p.name}</h3>
                              <p className={`text-[11px] leading-relaxed mt-1 ${dark ? "text-white/60" : "text-brand-dark/55"}`}>{p.tagline}</p>
                              <div className="mt-5 flex items-end gap-1.5">
                                <span className={`font-serif text-5xl font-black tabular-nums leading-none ${dark ? "text-white" : "text-brand-dark"}`}>{p.priceEur}</span>
                                <span className="font-serif text-2xl font-bold text-brand-gold leading-none mb-0.5">€</span>
                                <span className={`text-xs font-medium mb-1.5 ${dark ? "text-white/50" : "text-brand-dark/45"}`}>/ месец</span>
                              </div>
                              {(() => {
                                const n = siteCountOf(usersList.find(u => u.email.toLowerCase() === currentUserEmail.toLowerCase()));
                                return (
                                  <p className={`text-[11px] mt-2 ${dark ? "text-white/60" : "text-brand-dark/55"}`}>
                                    {n > 1
                                      ? <>За Вашите {n} обекта: <strong className={dark ? "text-brand-gold" : "text-brand-green"}>{formatEur(planFeeEur(p.id, n))}</strong> / месец</>
                                      : <>Всеки следващ обект: −{Math.round(EXTRA_SITE_DISCOUNT * 100)}%</>}
                                  </p>
                                );
                              })()}
                              <div className={`h-px my-5 ${dark ? "bg-white/10" : "bg-brand-green/10"}`} />
                              <p className={`text-[10px] font-black uppercase tracking-wider mb-2 ${dark ? "text-brand-gold" : "text-brand-gold-dark"}`}>
                                {delta.base ? `Всичко от „${delta.base.name}“, плюс:` : "Дигитално водене на"}
                              </p>
                              <ul className={`space-y-2 text-xs ${dark ? "text-white/85" : "text-brand-dark/80"}`}>
                                {delta.records.map((r, i) => (
                                  <li key={i} className="flex items-start gap-2 leading-snug">
                                    <Check className={`h-3.5 w-3.5 shrink-0 mt-0.5 ${dark ? "text-brand-gold" : "text-brand-green"}`} strokeWidth={3} />
                                    <span>{r}</span>
                                  </li>
                                ))}
                              </ul>
                              <p className={`text-[10px] font-black uppercase tracking-wider mt-5 mb-2 ${dark ? "text-brand-gold" : "text-brand-gold-dark"}`}>
                                {delta.base ? "Допълнителни услуги" : "Услуги към пакета"}
                              </p>
                              <ul className={`space-y-2 text-xs flex-grow ${dark ? "text-white/85" : "text-brand-dark/80"}`}>
                                {delta.services.map((r, i) => (
                                  <li key={i} className="flex items-start gap-2 leading-snug">
                                    <span className={`mt-0.5 shrink-0 grid place-items-center h-3.5 w-3.5 rounded-full ${dark ? "bg-brand-gold text-brand-dark" : "bg-brand-gold/15 text-brand-gold-dark"}`}><Check className="h-2.5 w-2.5" strokeWidth={3} /></span>
                                    <span>{r}</span>
                                  </li>
                                ))}
                              </ul>
                              {isCurrent ? (
                                <div className={`w-full mt-6 py-3.5 text-center font-bold text-xs uppercase tracking-widest rounded-xl ${dark ? "bg-white/10 text-white" : "bg-brand-green/5 text-brand-green"}`}>
                                  Активен до {currentUser?.expiresAt || "—"}
                                </div>
                              ) : isRequested ? (
                                <div className="w-full mt-6 py-3.5 text-center font-bold text-xs uppercase tracking-widest rounded-xl bg-amber-100 text-amber-800">
                                  Заявен — чака плащане
                                </div>
                              ) : (
                                <button
                                  onClick={() => handleSelectPackage(p.id)}
                                  className={`w-full mt-6 py-3.5 font-bold text-xs uppercase tracking-widest rounded-xl transition-all duration-300 cursor-pointer border-0 ${
                                    dark
                                      ? "bg-brand-gold hover:bg-brand-gold-light text-brand-dark shadow-lg shadow-brand-gold/25"
                                      : "bg-brand-green/[0.06] hover:bg-brand-green text-brand-green hover:text-white ring-1 ring-brand-green/15"
                                  }`}
                                >
                                  {hasActivePlan ? (isLower ? "Премини към този план" : "Надгради") : "Избери план"}
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}

                  <PlanHelpButton />

                  {/* My promise */}
                  <div className="bg-brand-green text-white rounded-3xl p-6 sm:p-8 text-left font-sans relative overflow-hidden">
                    <div className="absolute top-0 right-0 w-64 h-64 bg-brand-gold/10 rounded-full blur-[80px] pointer-events-none"></div>
                    <div className="flex items-center gap-3 mb-4 relative">
                      <div className="p-2 bg-brand-gold/20 text-brand-gold rounded-xl"><ShieldCheck className="h-5 w-5" /></div>
                      <h3 className="font-serif text-xl font-bold">Моето обещание</h3>
                    </div>
                    <div className="space-y-3 text-sm text-white/85 leading-relaxed max-w-3xl relative">
                      <p>
                        Като <strong className="text-brand-gold">бивш директор на Областна дирекция по безопасност на храните</strong> и експерт с над 25 години практически опит, ще бъда до Вас, за да решавате реални казуси, да намирате навременни решения и да избягвате грешките, които водят до предписания, санкции или загуба на време и средства.
                      </p>
                      <p>
                        Заедно няма просто да създаваме документация. Ще изграждаме система, която работи ежедневно, защитава бизнеса Ви и Ви дава увереност при всяка проверка от БАБХ. Защото добрата документация се разработва веднъж, но добрата система се поддържа, усъвършенства и развива всеки ден.
                      </p>
                      <p className="text-brand-gold font-semibold">
                        Моята цел е една — вашият бизнес да бъде сигурен, подготвен и спокоен.
                      </p>
                    </div>
                  </div>

                  {/* Bank Account Details — само докато плащането с карта е изключено */}
                  {!cardPayments && (
                  <div id="bank-details-card" className="bg-brand-green text-white p-6 sm:p-8 rounded-3xl space-y-4 shadow-xl border border-brand-gold/25 relative overflow-hidden">
                    <div className="absolute top-0 right-0 w-64 h-64 bg-brand-gold/10 rounded-full blur-[80px] pointer-events-none"></div>
                    <h3 className="font-serif text-xl font-bold flex items-center gap-2">
                      <Building className="text-brand-gold h-6 w-6" />
                      Данни за плащане по банков път
                    </h3>
                    <p className="text-xs text-white/80 leading-relaxed max-w-2xl font-sans text-left">
                      За да активирате избрания пакет, моля направете банков превод по посочената сметка. В основанието за плащане задължително въведете имейл адреса на Вашия акаунт: <strong className="text-brand-gold">{currentUserEmail}</strong>. След като получим превода, Вашият абонамент ще бъде активиран и ще Ви известим.
                    </p>
                    
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 pt-2 font-mono text-xs sm:text-sm text-left">
                      <div className="bg-white/5 p-4 rounded-xl border border-white/10">
                        <span className="text-[9px] font-bold uppercase tracking-wider text-white/50 block font-sans">Получател</span>
                        <span className="font-bold text-white">{BANK_DETAILS.holder}</span>
                      </div>
                      <div className="bg-white/5 p-4 rounded-xl border border-white/10">
                        <span className="text-[9px] font-bold uppercase tracking-wider text-white/50 block font-sans">Банка</span>
                        <span className="font-bold text-white">{BANK_DETAILS.bank}</span>
                      </div>
                      <div className="bg-white/5 p-4 rounded-xl border border-white/10 col-span-1 md:col-span-2 lg:col-span-1">
                        <span className="text-[9px] font-bold uppercase tracking-wider text-white/50 block font-sans">IBAN</span>
                        <span className="font-bold text-brand-gold select-all">{BANK_DETAILS.iban}</span>
                      </div>
                      <div className="bg-white/5 p-4 rounded-xl border border-white/10">
                        <span className="text-[9px] font-bold uppercase tracking-wider text-white/50 block font-sans">BIC</span>
                        <span className="font-bold text-white select-all">{BANK_DETAILS.bic}</span>
                      </div>
                    </div>
                  </div>
                  )}
                </div>
              )}

            
                      </>
                    );
                  })()}
                </>
              )}
            </main>
          </div>
        </div>
      )}

      {/* DOCUMENT/TEST MODALS */}
      {activeAssignedMaterial && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl p-8 w-full max-w-4xl max-h-[90vh] overflow-y-auto shadow-2xl border border-brand-green/20 relative">
            <div className="flex justify-between items-start mb-6 border-b border-brand-green/10 pb-4">
              <div>
                <h3 className="font-serif text-2xl font-bold text-brand-green">{activeAssignedMaterial.title}</h3>
                <p className="text-sm text-brand-dark/50 mt-1">
                  {activeAssignedMaterial.type === "document" ? "Образователен материал" : "Тест за проверка на знанията"}
                </p>
              </div>
              <button 
                onClick={() => {
                  setActiveAssignedMaterial(null);
                  setUserTestAnswers([]);
                }}
                className="text-brand-dark/40 hover:text-red-500 transition-colors p-2 rounded-full hover:bg-red-50 absolute top-6 right-6"
              >
                <X className="h-6 w-6" />
              </button>
            </div>

            {activeAssignedMaterial.type === "document" && (
              <div className="space-y-6">
                <div className="prose prose-sm max-w-none text-brand-dark bg-brand-light/20 p-6 rounded-xl border border-brand-green/5">
                  {activeAssignedMaterial.content.split("\n").map((para, i) => (
                    <p key={i} className="mb-4 leading-relaxed">{para}</p>
                  ))}
                </div>
                {activeAssignedMaterial.fileUrl && (
                  <div className="bg-brand-light/40 border border-brand-green/10 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row items-center justify-between gap-4 font-sans">
                    <div className="flex items-center gap-3">
                      <div className="p-3 bg-brand-gold/10 text-brand-gold rounded-xl">
                        <FileText className="h-6 w-6" />
                      </div>
                      <div className="space-y-0.5">
                        <h4 className="font-bold text-xs text-brand-green uppercase tracking-wider">Прикачен официален документ</h4>
                        <p className="text-sm font-medium text-brand-dark max-w-[280px] sm:max-w-md truncate animate-fade-in" title={activeAssignedMaterial.fileName}>
                          {activeAssignedMaterial.fileName}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
                      <a 
                        href={activeAssignedMaterial.fileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 sm:flex-initial text-center px-4 py-2.5 bg-brand-gold hover:bg-amber-500 text-brand-dark hover:text-brand-dark font-bold text-xs uppercase tracking-wider rounded-lg transition-all shadow-sm flex items-center justify-center gap-2 cursor-pointer no-underline"
                      >
                        <Download className="h-4 w-4" />
                        Изтегли / Отвори
                      </a>
                    </div>
                  </div>
                )}
                <div className="flex flex-col sm:flex-row gap-3 justify-end pt-4 border-t border-brand-green/10">
                  <button
                    onClick={() => handlePrintText(activeAssignedMaterial.title, activeAssignedMaterial.content)}
                    className="inline-flex items-center justify-center gap-2 px-5 py-3 bg-white border border-brand-green/20 hover:border-brand-gold text-brand-green hover:bg-brand-gold/5 font-bold text-sm uppercase tracking-wider rounded-xl transition-colors shadow-sm cursor-pointer"
                  >
                    <Printer className="h-4 w-4" />
                    Принтирай
                  </button>
                  {activeAssignedMaterial.status !== "completed" && (
                    <button
                      onClick={() => handleCompleteDocument(activeAssignedMaterial.id)}
                      className="inline-flex items-center justify-center gap-2 px-6 py-3 bg-brand-green hover:bg-brand-green/90 text-white font-bold text-sm uppercase tracking-wider rounded-xl transition-colors shadow-md shadow-brand-green/20 cursor-pointer"
                    >
                      <Check className="h-4 w-4" />
                      Маркирай като прочетено
                    </button>
                  )}
                </div>
              </div>
            )}

            {activeAssignedMaterial.type === "test" && (
              <div className="space-y-8">
                {activeAssignedMaterial.questions?.map((q, qIdx) => (
                  <div key={qIdx} className="bg-brand-light/30 p-6 rounded-xl border border-brand-green/10">
                    <h4 className="font-bold text-brand-dark mb-4 text-lg">Въпрос {qIdx + 1}: {q.text}</h4>
                    <div className="space-y-3">
                      {q.options.map((opt, optIdx) => (
                        <label 
                          key={optIdx} 
                          className={`flex items-center gap-3 p-4 rounded-xl cursor-pointer transition-all border ${userTestAnswers[qIdx] === optIdx ? "bg-brand-green/10 border-brand-green text-brand-green font-bold shadow-sm" : "bg-white border-brand-green/10 hover:border-brand-green/30 hover:bg-brand-light/50"}`}
                        >
                          <input 
                            type="radio" 
                            name={`q_${qIdx}`}
                            checked={userTestAnswers[qIdx] === optIdx}
                            onChange={() => {
                              const newAns = [...userTestAnswers];
                              newAns[qIdx] = optIdx;
                              setUserTestAnswers(newAns);
                            }}
                            className="w-4 h-4 text-brand-green border-brand-green/30 focus:ring-brand-green"
                          />
                          <span className="text-sm">{opt}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
                
                {activeAssignedMaterial.status !== "completed" ? (
                  <div className="flex justify-end pt-6 border-t border-brand-green/10">
                    <button
                      onClick={() => handleSolveTest()}
                      disabled={userTestAnswers.includes(-1)}
                      className="px-8 py-3 bg-brand-green hover:bg-brand-green/90 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-sm uppercase tracking-wider rounded-xl transition-colors shadow-md shadow-brand-green/20 cursor-pointer"
                    >
                      Предай теста
                    </button>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="bg-brand-gold/10 text-brand-dark p-6 rounded-xl border border-brand-gold/20 flex flex-col items-center justify-center text-center">
                      <CheckCircle className="h-8 w-8 text-green-600 mb-2" />
                      <h4 className="font-bold text-lg mb-1">Тестът е успешно завършен!</h4>
                      <p className="text-sm opacity-75">Вашият резултат е: <strong className="text-brand-green">{activeAssignedMaterial.score}%</strong></p>
                    </div>
                    <div className="flex justify-end">
                      <button
                        onClick={() => {
                          const m = activeAssignedMaterial;
                          let text = `ТЕСТ: ${m.title}\n`;
                          text += `Дата: ${new Date().toLocaleDateString("bg-BG")}\n`;
                          text += `Резултат: ${m.score ?? 0}%\n`;
                          text += `==============================\n\n`;
                          (m.questions || []).forEach((q, i) => {
                            const userIdx = m.userAnswers?.[i];
                            const correct = userIdx === q.correctIdx;
                            text += `Въпрос ${i + 1}: ${q.text}\n`;
                            q.options.forEach((opt, oi) => {
                              const marker = oi === q.correctIdx ? "✓" : oi === userIdx ? "✗" : " ";
                              text += `  [${marker}] ${opt}\n`;
                            });
                            text += `  → ${correct ? "ВЯРЕН" : "ГРЕШЕН"} отговор\n\n`;
                          });
                          handlePrintText(`Тест_${m.title}`, text);
                        }}
                        className="inline-flex items-center gap-2 px-5 py-3 bg-white border border-brand-green/20 hover:border-brand-gold text-brand-green hover:bg-brand-gold/5 font-bold text-sm uppercase tracking-wider rounded-xl transition-colors shadow-sm cursor-pointer"
                      >
                        <Printer className="h-4 w-4" />
                        Принтирай резултата
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ─────────── SUBSCRIPTION APPLY MODAL (bookstore buyer → applies for full plan) ─────────── */}
      {subApplyOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl w-full max-w-2xl shadow-2xl my-8 overflow-hidden">
            <div className="bg-gradient-to-br from-brand-green to-brand-green/80 text-white p-6 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-white/10 rounded-xl">
                  <Building className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-[10px] font-black uppercase tracking-[0.2em] text-brand-gold">Абонамент</div>
                  <div className="font-serif text-lg font-bold">{cardPayments ? "Данни за обекта" : "Тествай безплатно 14 дни"}</div>
                </div>
              </div>
              <button onClick={() => setSubApplyOpen(false)} className="text-white/60 hover:text-white p-1 rounded-full cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleApplyForSubscription} className="p-6 space-y-4">
              <p className="text-xs text-brand-dark/60 leading-relaxed">
                {cardPayments ? (
                  <>Попълнете данните за обекта си — те влизат в дневниците и документите. След това остава само плащането с карта.</>
                ) : (
                  <>
                    Попълнете данните за обекта си. Д-р Николова ще прегледа лично заявлението — обикновено до 24 часа.
                    След одобрение всички функции на портала се отключват.
                  </>
                )}
              </p>

              <div className="space-y-1.5">
                <label className="text-[10px] font-bold uppercase tracking-wider text-brand-dark/60">Име на Обект / Фирма *</label>
                <input type="text" required value={applyFirmName} onChange={(e) => setApplyFirmName(e.target.value)} placeholder="напр. Ресторант Витоша" className="w-full text-sm px-3.5 py-2.5 rounded-xl border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-white" />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-brand-dark/60">ЕИК / Булстат</label>
                  <input type="text" value={applyEik} onChange={(e) => setApplyEik(e.target.value)} placeholder="207654321" className="w-full text-sm px-3.5 py-2.5 rounded-xl border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-white font-mono" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-brand-dark/60">Сектор</label>
                  <select
                    value={applySector}
                    onChange={(e) => { setApplySector(e.target.value); setApplyNiche(BUSINESS_CATEGORIES[e.target.value][0]); }}
                    className="w-full text-sm px-3 py-2.5 rounded-xl border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-white cursor-pointer"
                  >
                    {Object.keys(BUSINESS_CATEGORIES).map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] font-bold uppercase tracking-wider text-brand-dark/60">Категория обект</label>
                <select value={applyNiche} onChange={(e) => setApplyNiche(e.target.value)} className="w-full text-sm px-3 py-2.5 rounded-xl border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-white cursor-pointer">
                  {BUSINESS_CATEGORIES[applySector]?.map(n => <option key={n} value={n}>{n}</option>)}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-brand-dark/60">Лице за контакт *</label>
                  <input type="text" required value={applyContact} onChange={(e) => setApplyContact(e.target.value)} placeholder="Иван Петров" className="w-full text-sm px-3.5 py-2.5 rounded-xl border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-white" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-brand-dark/60">Телефон *</label>
                  <input type="tel" required value={applyPhone} onChange={(e) => setApplyPhone(e.target.value)} placeholder="0888123456" className="w-full text-sm px-3.5 py-2.5 rounded-xl border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-white font-mono" />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] font-bold uppercase tracking-wider text-brand-dark/60">Адрес на обекта *</label>
                <input type="text" required value={applyAddress} onChange={(e) => setApplyAddress(e.target.value)} placeholder="гр. София, ул. Витоша 12" className="w-full text-sm px-3.5 py-2.5 rounded-xl border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-white" />
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] font-bold uppercase tracking-wider text-brand-dark/60">Опишете дейността *</label>
                <textarea required value={applyDesc} onChange={(e) => setApplyDesc(e.target.value)} rows={3} placeholder="Брой места, меню, оборудване…" className="w-full text-sm px-3.5 py-2.5 rounded-xl border border-brand-green/15 focus:outline-none focus:border-brand-gold bg-white resize-y" />
              </div>

              <div className="flex flex-col sm:flex-row gap-3 pt-2">
                <button type="button" onClick={() => setSubApplyOpen(false)} className="flex-1 px-5 py-3 rounded-full border border-brand-green/20 text-brand-green text-xs font-bold uppercase tracking-wider hover:bg-brand-green/5 transition-colors cursor-pointer">
                  Отказ
                </button>
                <button type="submit" className="flex-1 px-5 py-3 rounded-full bg-brand-gold text-brand-dark text-xs font-bold uppercase tracking-wider hover:bg-brand-gold-light transition-colors cursor-pointer shadow-md">
                  {cardPayments ? "Продължи към плащане" : "Изпрати заявление"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─────────── ADMIN: SET-FEE-ON-APPROVE MODAL ─────────── */}
      {feeModalEmail && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl overflow-hidden">
            <div className="bg-gradient-to-br from-brand-green to-brand-green/80 text-white p-6 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-white/10 rounded-xl">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-[10px] font-black uppercase tracking-[0.2em] text-brand-gold">Одобрение</div>
                  <div className="font-serif text-lg font-bold">Определи цена на абонамента</div>
                </div>
              </div>
              <button onClick={() => { setFeeModalEmail(null); setFeeModalAmount(""); }} className="text-white/60 hover:text-white p-1 rounded-full cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="bg-brand-light/50 border border-brand-green/5 rounded-xl p-3 text-xs">
                <span className="text-brand-dark/50 block mb-0.5">Клиент:</span>
                <span className="font-bold text-brand-green break-all">{feeModalEmail}</span>
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] font-bold uppercase tracking-wider text-brand-dark/60">Сума за абонамент (EUR)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={feeModalAmount}
                  onChange={(e) => setFeeModalAmount(e.target.value)}
                  placeholder="напр. 29.00"
                  className="w-full text-lg font-mono px-4 py-3 rounded-xl border border-brand-green/15 focus:outline-none focus:ring-2 focus:ring-brand-gold/50 focus:border-brand-gold bg-white"
                  autoFocus
                />
                <p className="text-[10px] text-brand-dark/60 leading-relaxed">
                  Сложете <strong>0</strong>, ако клиентът Ви е платил в кеш / банков превод — достъпът ще се отвори веднага без онлайн плащане.
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] font-bold uppercase tracking-wider text-brand-dark/60">План</label>
                <div className="grid grid-cols-2 gap-2">
                  {PLANS.map(p => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => { setFeeModalPlan(p.id); setFeeModalAmount(String(planFeeEur(p.id, siteCountOf(usersList.find(x => x.email.toLowerCase() === (feeModalEmail || "").toLowerCase()))))); }}
                      className={`text-[11px] font-bold px-3 py-2 rounded-lg border transition-colors cursor-pointer ${feeModalPlan === p.id ? "bg-brand-green text-white border-brand-green" : "border-brand-green/20 text-brand-green hover:bg-brand-green/5"}`}
                    >
                      {p.name} · {p.priceEur} €
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setFeeModalAmount("0")}
                  className="w-full text-[11px] font-bold uppercase tracking-wider px-3 py-2 rounded-lg border border-brand-green/20 text-brand-green hover:bg-brand-green/5 transition-colors cursor-pointer"
                >
                  0 € — платено (активира веднага за 1 месец)
                </button>
              </div>

              <div className="flex flex-col sm:flex-row gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => { setFeeModalEmail(null); setFeeModalAmount(""); }}
                  className="flex-1 px-5 py-3 rounded-full border border-brand-green/20 text-brand-green text-xs font-bold uppercase tracking-wider hover:bg-brand-green/5 transition-colors cursor-pointer"
                >
                  Отказ
                </button>
                <button
                  type="button"
                  onClick={handleConfirmApproval}
                  disabled={feeModalAmount === ""}
                  className="flex-1 px-5 py-3 rounded-full bg-brand-gold text-brand-dark text-xs font-bold uppercase tracking-wider hover:bg-brand-gold-light disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer shadow-md"
                >
                  Одобри
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ─────────── CLIENT: SUBSCRIPTION BANK-PAYMENT MODAL ─────────── */}
      {subPayOpen && (() => {
        const me = usersList.find(u => u.email.toLowerCase() === currentUserEmail.toLowerCase());
        // С карта сървърът таксува по плана и броя обекти — показваме същата сума.
        const fee = cardPayments && me ? planFeeEur(feePlanOf(me), siteCountOf(me)) : me?.subscriptionFeeEur ?? 0;
        return (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl overflow-hidden font-sans">
              <div className="bg-gradient-to-br from-brand-green to-brand-green/80 text-white p-6 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 bg-white/10 rounded-xl">
                    {cardPayments ? <Lock className="h-5 w-5" /> : <Building className="h-5 w-5" />}
                  </div>
                  <div>
                    <div className="text-[10px] font-black uppercase tracking-[0.2em] text-brand-gold">Плащане</div>
                    <div className="font-serif text-lg font-bold">{cardPayments ? "Месечен абонамент" : "Данни за банков превод"}</div>
                  </div>
                </div>
                <button
                  onClick={() => { setSubPayOpen(false); }}
                  className="text-white/60 hover:text-white p-1 rounded-full cursor-pointer border-0 bg-transparent"
                  aria-label="Затвори"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="p-6 space-y-5">
                {cardPayments && me ? (
                  <>
                    <div className="bg-brand-light/50 rounded-xl p-4 border border-brand-green/5 space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-sm font-bold text-brand-green">План „{PLAN_BY_ID[feePlanOf(me)].name}“</span>
                        <span className="font-serif text-2xl font-bold text-brand-gold whitespace-nowrap">
                          {formatEur(fee)} <span className="text-xs font-sans font-normal text-brand-dark/45">/ месец</span>
                        </span>
                      </div>
                      <p className="text-[11px] text-brand-dark/55 leading-snug">
                        {siteCountOf(me) > 1 ? `${siteCountOf(me)} обекта · ` : ""}Подновява се автоматично всеки месец. Спирате го по всяко време от профила.
                      </p>
                    </div>
                    <SubscriptionCardPay amountLabel={formatEur(fee)} hasAutoPay={!!me.autoRenew} />
                  </>
                ) : (
                <>
                <div className="bg-brand-light/50 rounded-xl p-4 border border-brand-green/5 flex items-center justify-between">
                  <span className="text-sm font-bold text-brand-green">{me?.requestedPlan ? `План „${PLAN_BY_ID[me.requestedPlan].name}“ — 1 месец` : "Месечен абонамент"}</span>
                  <span className="font-serif text-2xl font-bold text-brand-gold">{fee.toFixed(2)} €</span>
                </div>

                <div className="bg-brand-green/5 border border-brand-green/10 rounded-2xl p-5 space-y-4 text-brand-dark">
                  <div className="text-center font-bold text-sm uppercase tracking-wider text-brand-green pb-2 border-b border-brand-green/10">
                    🏦 БАНКОВА СМЕТКА
                  </div>
                  <div className="space-y-3 text-xs sm:text-sm">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-brand-dark/45 block">Получател</span>
                      <span className="font-bold text-brand-dark/90">{BANK_DETAILS.holder}</span>
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-brand-dark/45 block">Банка</span>
                      <span className="font-semibold text-brand-dark/95">{BANK_DETAILS.bank}</span>
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-brand-dark/45 block">IBAN</span>
                      <span className="font-mono font-bold text-brand-green text-sm select-all bg-white px-2.5 py-1 rounded border border-brand-green/5 inline-block">{BANK_DETAILS.iban}</span>
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-brand-dark/45 block">BIC</span>
                      <span className="font-mono font-semibold text-brand-dark/95 select-all bg-white px-2.5 py-1 rounded border border-brand-green/5 inline-block">{BANK_DETAILS.bic}</span>
                    </div>
                  </div>
                </div>

                <div className="bg-amber-50 border border-amber-200 text-amber-900 text-xs rounded-xl p-4 leading-relaxed space-y-1.5">
                  <p className="font-bold">💡 Важно:</p>
                  <p>
                    След като направите банков превод по посочената сметка, администраторът ще активира Вашите права в профила и ще бъдете известени по имейл и с чат съобщение.
                  </p>
                </div>

                <button
                  onClick={() => setSubPayOpen(false)}
                  className="w-full px-6 py-3 bg-brand-gold hover:bg-brand-gold-light text-brand-dark font-bold text-xs uppercase tracking-widest rounded-full shadow-lg shadow-brand-gold/20 transition-all flex items-center justify-center gap-2 cursor-pointer border-0"
                >
                  Затвори
                </button>
                </>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Package Confirm Modal */}
      {pkgConfirmModal && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4" style={{background: "rgba(10,30,20,0.65)", backdropFilter: "blur(8px)"}}>
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="bg-gradient-to-br from-brand-green to-brand-green/80 p-6 text-white text-center relative overflow-hidden">
              <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(196,155,60,0.25),transparent_60%)] pointer-events-none" />
              <div className="w-14 h-14 bg-white/15 rounded-2xl flex items-center justify-center mx-auto mb-3">
                <CheckCircle className="w-7 h-7 text-brand-gold" />
              </div>
              <h3 className="font-serif text-xl font-bold">Избор на план</h3>
              <p className="text-white/70 text-xs mt-1">Потвърдете Вашия абонаментен пакет</p>
            </div>
            <div className="p-6 space-y-4 font-sans">
              <div className="bg-brand-light/60 border border-brand-green/10 rounded-2xl p-4 text-center space-y-1">
                <p className="text-xs text-brand-dark/50 uppercase tracking-widest font-bold">Избран пакет</p>
                <p className="font-serif text-2xl font-bold text-brand-green">{pkgConfirmModal.name}</p>
                <p className="text-brand-gold font-bold text-lg font-mono">{pkgConfirmModal.fee} € <span className="text-brand-dark/40 text-xs font-sans font-normal">/ месечно</span></p>
              </div>
              <p className="text-xs text-brand-dark/65 leading-relaxed text-center">
                {cardPayments
                  ? "На следващата стъпка платете с карта — планът се активира веднага и се подновява автоматично всеки месец."
                  : "Вашият акаунт ще бъде регистриран за плащане по банков път. Администраторът ще активира достъпа Ви веднага след получаване на превода."}
              </p>
              <div className="flex gap-3 pt-2">
                <button onClick={() => setPkgConfirmModal(null)} className="flex-1 py-3 bg-slate-100 hover:bg-slate-200 text-brand-dark/70 font-bold text-xs uppercase tracking-widest rounded-xl transition-colors cursor-pointer border-0">Отказ</button>
                <button onClick={handleConfirmSelectPackage} className="flex-1 py-3 bg-brand-green hover:bg-brand-green/90 text-white font-bold text-xs uppercase tracking-widest rounded-xl transition-colors cursor-pointer border-0 shadow-lg shadow-brand-green/20">{cardPayments ? "Към плащане" : "Потвърди"}</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Package Success Modal */}
      {pkgSuccessModal && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4" style={{background: "rgba(10,30,20,0.65)", backdropFilter: "blur(8px)"}}>
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="bg-gradient-to-br from-brand-gold to-amber-400 p-6 text-brand-dark text-center relative overflow-hidden">
              <div className="absolute inset-0 bg-[radial-gradient(circle_at_bottom_left,rgba(255,255,255,0.2),transparent_60%)] pointer-events-none" />
              <div className="w-16 h-16 bg-white/30 rounded-full flex items-center justify-center mx-auto mb-3 shadow-lg">
                <CheckCircle className="w-8 h-8 text-brand-dark" />
              </div>
              <h3 className="font-serif text-xl font-bold">Планът е избран!</h3>
              <p className="text-brand-dark/70 text-xs mt-1">Следвайте инструкциите за плащане по-долу</p>
            </div>
            <div className="p-6 space-y-4 font-sans">
              <div className="bg-brand-light/60 border border-brand-gold/20 rounded-2xl p-4 text-center space-y-1">
                <p className="text-xs text-brand-dark/50 uppercase tracking-widest font-bold">Активиран пакет</p>
                <p className="font-serif text-2xl font-bold text-brand-green">{pkgSuccessModal.name}</p>
                <p className="text-brand-gold font-bold text-lg font-mono">{pkgSuccessModal.fee} € <span className="text-brand-dark/40 text-xs font-sans font-normal">/ месечно</span></p>
              </div>
              {(() => {
                const me = usersList.find(u => u.email.toLowerCase() === currentUserEmail.toLowerCase());
                return <SubscriptionCardPay amountLabel={formatEur(pkgSuccessModal.fee)} hasAutoPay={!!me?.autoRenew} />;
              })()}
              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 space-y-2">
                <p className="text-emerald-800 font-bold text-xs flex items-center gap-2">
                  <CheckCircle className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                  {cardPayments ? "Или по банков път:" : "Следващи стъпки:"}
                </p>
                <ol className="text-xs text-emerald-700 space-y-1.5 pl-6 list-decimal leading-relaxed">
                  <li>Направете банков превод по сметката по-долу на тази страница.</li>
                  <li>В основанието напишете имейла си: <strong className="font-mono">{currentUserEmail}</strong></li>
                  <li>Администраторът ще активира достъпа Ви веднага след получаване.</li>
                </ol>
              </div>
              <button onClick={() => setPkgSuccessModal(null)} className="w-full py-3 bg-brand-green hover:bg-brand-green/90 text-white font-bold text-xs uppercase tracking-widest rounded-xl transition-colors cursor-pointer border-0 shadow-lg shadow-brand-green/20">Разбрано — виж банковите данни</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}