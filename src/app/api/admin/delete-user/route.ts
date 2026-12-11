import { NextRequest, NextResponse } from "next/server";
import { adminAuth, adminDb } from "@/lib/firebaseAdmin";
import { stripe } from "@/lib/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Същите администратори като `isAdmin()` във firestore.rules. */
const ADMIN_EMAILS = ["d.nikolova.haccp@gmail.com", "davida1991@gmail.com", "davidabg91@gmail.com"];

/**
 * POST /api/admin/delete-user  (Authorization: Bearer <Firebase ID token на админ>)
 * Body: { email: string }
 *
 * Изтрива клиента изцяло: профила (`users/{email}`), входа му (Firebase Auth)
 * и автоматичното месечно плащане в Stripe. Само профилът не стига — останал
 * вход без профил не може да се регистрира наново, а покупките му няма къде
 * да се запишат. Заявките и плащанията остават за отчетността.
 *
 * Body: { email, confirmEmail } — двете трябва да съвпадат. Всяко изтриване
 * оставя запис в `admin_audit` (кой админ, кой клиент, кога + копие на профила).
 */
export async function POST(req: NextRequest) {
  const header = req.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  let caller: string;
  try {
    const decoded = await adminAuth().verifyIdToken(token);
    if (!decoded.email) throw new Error("no_email");
    caller = decoded.email.toLowerCase();
  } catch {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const db = adminDb();
  const isAdmin = ADMIN_EMAILS.includes(caller) || (await db.collection("users").doc(caller).get()).data()?.role === "admin";
  if (!isAdmin) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const email = String(body?.email || "").trim().toLowerCase();
  if (!email) return NextResponse.json({ error: "missing_email" }, { status: 400 });
  if (email === caller || ADMIN_EMAILS.includes(email)) return NextResponse.json({ error: "cannot_delete_admin" }, { status: 400 });
  // Админът изписва имейла на клиента на ръка — случайно натиснат бутон не трие нищо.
  if (String(body?.confirmEmail || "").trim().toLowerCase() !== email) {
    return NextResponse.json({ error: "confirm_mismatch" }, { status: 400 });
  }

  try {
    const userRef = db.collection("users").doc(email);
    const profile = (await userRef.get()).data();
    const subscriptionId = profile?.stripeSubscriptionId as string | undefined;

    // Журналът се пише преди изтриването: без запис кой и кога — няма изтриване.
    // Пази и копие на профила, за да може да се върне.
    const entry = {
      action: "delete_user",
      targetEmail: email,
      by: caller,
      at: new Date().toISOString(),
      firmName: String(profile?.firmName || ""),
      eik: String(profile?.eik || ""),
      subscriptionStatus: String(profile?.subscriptionStatus || ""),
      hadProfile: !!profile,
    };
    const audit = db.collection("admin_audit").doc();
    await audit.set({ ...entry, profile: profile ?? null }).catch(() =>
      // Профил над лимита за документ — записваме поне кой, кого и кога.
      audit.set({ ...entry, profile: null, profileOmitted: true })
    );

    if (subscriptionId && process.env.STRIPE_SECRET_KEY) {
      // Иначе картата на изтрития клиент продължава да се таксува всеки месец.
      await stripe().subscriptions.cancel(subscriptionId).catch((err) => {
        if (err?.code !== "resource_missing") throw err;
      });
    }
    await userRef.delete();
    const account = await adminAuth().getUserByEmail(email).catch(() => null);
    if (account) await adminAuth().deleteUser(account.uid);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("delete-user failed:", err);
    return NextResponse.json({ error: "delete_failed" }, { status: 500 });
  }
}
