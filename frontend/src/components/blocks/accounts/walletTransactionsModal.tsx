"use client";

import { useMemo, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, Receipt } from "lucide-react";
import Modal from "@components/common/Modal";
import Badge from "@components/common/Badge";
import FallBackState from "@components/common/FallBackState";
import LoadingOverlay from "@components/common/LoadingOverlay";
import { useTransactions } from "@hooks/useTransactions";
import { categoryFor } from "@utils/categories";
import { formatPKR } from "@utils/currency";
import { formatDate } from "@utils/date";
import { cn } from "@utils/cn";
import type { Transaction, Wallet } from "@utils/types";

type Props = {
  wallet: Wallet | null;
  onClose: () => void;
};

type Flow = "all" | "in" | "out";

const FLOW_TABS: { value: Flow; label: string }[] = [
  { value: "all", label: "All" },
  { value: "in", label: "Money in" },
  { value: "out", label: "Money out" },
];

const isInflow = (t: Transaction): boolean =>
  t.type === "income" || (t.type === "transfer" && t.transferDirection === "in");

const monthLabel = (iso: string): string =>
  new Date(iso).toLocaleString("en-US", { month: "long", year: "numeric" });

const WalletTransactions = ({ wallet }: { wallet: Wallet }) => {
  const { data, isLoading } = useTransactions({ walletId: wallet.id });
  const [flow, setFlow] = useState<Flow>("all");

  const rows = useMemo(
    () => [...(data ?? [])].sort((a, b) => b.date.localeCompare(a.date)),
    [data]
  );
  const totalIn = rows.filter(isInflow).reduce((s, t) => s + t.amount, 0);
  const totalOut = rows.filter((t) => !isInflow(t)).reduce((s, t) => s + t.amount, 0);

  // Group the visible rows by month so long histories stay scannable.
  const groups = useMemo(() => {
    const visible = rows.filter((t) =>
      flow === "all" ? true : flow === "in" ? isInflow(t) : !isInflow(t)
    );
    const map = new Map<string, Transaction[]>();
    for (const t of visible) {
      const key = monthLabel(t.date);
      map.set(key, [...(map.get(key) ?? []), t]);
    }
    return [...map.entries()];
  }, [rows, flow]);

  if (isLoading) return <LoadingOverlay rows={4} />;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-3 gap-2">
        {[
          { label: "Money in", value: totalIn, cls: "text-emerald" },
          { label: "Money out", value: totalOut, cls: "text-terra" },
          { label: "Net", value: totalIn - totalOut, cls: "text-ink" },
        ].map((s) => (
          <div key={s.label} className="rounded-xl border border-line-strong bg-surface-2 p-3">
            <p className="font-mono text-[10px] tracking-[0.14em] uppercase text-muted">
              {s.label}
            </p>
            <p className={cn("font-display text-lg tabular mt-1 truncate", s.cls)}>
              {s.value < 0 ? "−" : ""}
              {formatPKR(Math.abs(s.value), { showSymbol: false })}
            </p>
          </div>
        ))}
      </div>

      <div className="flex gap-1 rounded-lg border border-line-strong p-1 w-fit">
        {FLOW_TABS.map((tab) => (
          <button
            key={tab.value}
            type="button"
            onClick={() => setFlow(tab.value)}
            className={cn(
              "px-3 h-8 rounded-md text-xs cursor-pointer transition-colors",
              flow === tab.value ? "bg-primary text-on-primary" : "text-muted hover:text-ink"
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {groups.length === 0 ? (
        <FallBackState
          icon={Receipt}
          title="No transactions"
          description={
            rows.length === 0
              ? "Nothing has moved through this wallet yet."
              : "Nothing matches this filter."
          }
        />
      ) : (
        <div className="space-y-5 max-h-[50vh] overflow-y-auto pr-1">
          {groups.map(([month, items]) => (
            <section key={month}>
              <p className="font-mono text-[10px] tracking-[0.16em] uppercase text-muted mb-2">
                {month} · {items.length}
              </p>
              <ul className="divide-y divide-line-strong rounded-xl border border-line-strong">
                {items.map((t) => {
                  const inflow = isInflow(t);
                  const def = categoryFor(t.category);
                  const Arrow = inflow ? ArrowDownLeft : ArrowUpRight;
                  return (
                    <li key={t.id} className="flex items-center gap-3 px-3 py-2.5">
                      <span
                        className="h-8 w-8 rounded-lg grid place-items-center shrink-0"
                        style={{ background: `${def.color}1f`, color: def.color }}
                      >
                        <def.icon className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm text-ink truncate">
                          {t.description ?? t.category}
                        </p>
                        <p className="flex items-center gap-1.5 text-xs text-muted">
                          <span className="font-mono">{formatDate(t.date)}</span>·
                          <span>
                            {t.type === "transfer"
                              ? inflow
                                ? "Transfer in"
                                : "Transfer out"
                              : t.category}
                          </span>
                          {t.pending && (
                            <Badge tone="gold" className="text-[10px]">
                              Syncing…
                            </Badge>
                          )}
                        </p>
                      </div>
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 font-display text-base tabular",
                          inflow ? "text-emerald" : "text-ink"
                        )}
                      >
                        <Arrow className="h-3.5 w-3.5" />
                        {inflow ? "+" : "−"}
                        {formatPKR(t.amount, { showSymbol: false })}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
};

const WalletTransactionsModal = ({ wallet, onClose }: Props) => (
  <Modal
    open={!!wallet}
    onOpenChange={(v) => !v && onClose()}
    title={wallet ? `${wallet.name} · transactions` : undefined}
    description="Everything that came into and went out of this wallet."
    size="lg"
  >
    {wallet && <WalletTransactions wallet={wallet} />}
  </Modal>
);

export default WalletTransactionsModal;
