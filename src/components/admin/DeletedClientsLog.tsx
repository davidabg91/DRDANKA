"use client";

/**
 * Админ → „Потребители“: журнал на изтритите клиенти. Всеки запис идва от
 * /api/admin/delete-user (колекция `admin_audit`) — кой админ, кой клиент, кога.
 * Записите не могат да се променят или трият (firestore.rules).
 */

import { useEffect, useState } from "react";
import { collection, limit, onSnapshot, orderBy, query } from "firebase/firestore";
import { ChevronDown, History } from "lucide-react";
import { db } from "@/lib/firebase";
import { formatDateTime } from "./adminInbox";

type AuditEntry = {
  id: string;
  action?: string;
  targetEmail?: string;
  by?: string;
  at?: string;
  firmName?: string;
  eik?: string;
};

export default function DeletedClientsLog() {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    return onSnapshot(
      query(collection(db, "admin_audit"), orderBy("at", "desc"), limit(100)),
      (snap) =>
        setEntries(
          snap.docs
            .map((d) => ({ ...(d.data() as Omit<AuditEntry, "id">), id: d.id }))
            .filter((e) => e.action === "delete_user")
        ),
      () => setEntries([])
    );
  }, []);

  const count = entries?.length ?? 0;

  return (
    <div className="border border-brand-green/10 rounded-xl font-sans">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left cursor-pointer bg-transparent border-0"
      >
        <span className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-brand-green">
          <History className="h-4 w-4 text-brand-gold" />
          Журнал на изтритите клиенти
          <span className="text-brand-dark/50 font-mono normal-case">({entries === null ? "…" : count})</span>
        </span>
        <ChevronDown className={`h-4 w-4 text-brand-dark/50 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div className="border-t border-brand-green/10 px-4 py-3">
          {count === 0 ? (
            <p className="text-xs text-brand-dark/50 italic">
              Няма изтрити клиенти, откакто журналът се води.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="text-[10px] uppercase tracking-wider text-brand-dark/50">
                    <th className="py-2 pr-4 font-bold">Кога</th>
                    <th className="py-2 pr-4 font-bold">Клиент</th>
                    <th className="py-2 pr-4 font-bold">Фирма</th>
                    <th className="py-2 font-bold">Изтрит от</th>
                  </tr>
                </thead>
                <tbody>
                  {entries!.map((e) => (
                    <tr key={e.id} className="border-t border-brand-green/5">
                      <td className="py-2 pr-4 whitespace-nowrap text-brand-dark/70">{formatDateTime(e.at)}</td>
                      <td className="py-2 pr-4 font-mono text-brand-dark/90">{e.targetEmail}</td>
                      <td className="py-2 pr-4 text-brand-dark/80">
                        {e.firmName || "—"}
                        {e.eik ? <span className="text-brand-dark/45 font-mono"> · ЕИК {e.eik}</span> : null}
                      </td>
                      <td className="py-2 font-mono text-brand-dark/70">{e.by}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
