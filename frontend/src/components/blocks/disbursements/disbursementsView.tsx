"use client";

import { useMemo, useState } from "react";
import { Banknote, ImageIcon, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import PageLayout from "@components/common/PageLayout";
import Button from "@components/common/Button";
import Badge from "@components/common/Badge";
import Modal from "@components/common/Modal";
import Input from "@components/common/Input";
import FallBackState from "@components/common/FallBackState";
import LoadingOverlay from "@components/common/LoadingOverlay";
import DisbursementForm from "@components/blocks/forms/disbursementForm";
import { useDeleteDisbursement, useDisbursements } from "@hooks/useDisbursements";
import { useAppSelector } from "@hooks/useTypedRedux";
import { formatPKR } from "@utils/currency";
import { formatDate } from "@utils/date";
import type { Disbursement } from "@utils/types";

const DisbursementsView = () => {
  const user = useAppSelector((s) => s.auth.user);
  const isAdmin = user?.role === "admin";
  const { data, isLoading, isError, refetch } = useDisbursements(isAdmin);
  const remove = useDeleteDisbursement();

  const [query, setQuery] = useState("");
  const [project, setProject] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [editPayment, setEditPayment] = useState<Disbursement | null>(null);
  const [preview, setPreview] = useState<Disbursement | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Disbursement | null>(null);

  const rows = useMemo(() => data?.disbursements ?? [], [data?.disbursements]);
  const projects = useMemo(
    () => Array.from(new Set(rows.map((row) => row.project.trim()).filter(Boolean))).sort(),
    [rows]
  );

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (project && row.project.toLowerCase() !== project.toLowerCase()) return false;
      if (!q) return true;
      return (
        row.payeeName.toLowerCase().includes(q) ||
        row.description.toLowerCase().includes(q) ||
        row.project.toLowerCase().includes(q)
      );
    });
  }, [rows, query, project]);

  const visibleTotal = visible.reduce((sum, row) => sum + Number(row.amount), 0);

  const onConfirmDelete = async (): Promise<void> => {
    if (!confirmDelete) return;
    try {
      await remove.mutateAsync(confirmDelete.id);
      toast.success(`Payment removed · ${confirmDelete.payeeName}`);
      setConfirmDelete(null);
    } catch {
      toast.error("Couldn't delete that payment.");
    }
  };

  if (!isAdmin) {
    return (
      <PageLayout
        eyebrow="Admin"
        title={
          <>
            Sent <em className="italic text-gold">payments</em>
          </>
        }
        subtitle="Only an admin can record money sent out."
      >
        <FallBackState
          icon={Banknote}
          variant="error"
          title="Admin only"
          description="This ledger is hidden from regular accounts."
        />
      </PageLayout>
    );
  }

  return (
    <PageLayout
      eyebrow="Money you sent"
      title={
        <>
          Sent <em className="italic text-gold">payments</em>
        </>
      }
      subtitle="Who you paid, which wallet it came from, and an optional screenshot."
      actions={
        <Button variant="gold" onClick={() => setCreateOpen(true)}>
          <Plus className="h-4 w-4" />
          Add payment
        </Button>
      }
    >
      <section className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <article className="rounded-2xl border border-line-strong bg-surface p-5">
          <p className="font-mono text-[10px] tracking-[0.16em] uppercase text-muted">Showing</p>
          <p className="font-display text-3xl mt-2 tabular">{formatPKR(visibleTotal)}</p>
          <p className="text-sm text-muted mt-1">
            {visible.length} payment{visible.length === 1 ? "" : "s"}
          </p>
        </article>
        <article className="rounded-2xl border border-line-strong bg-surface p-5">
          <p className="font-mono text-[10px] tracking-[0.16em] uppercase text-muted">All saved</p>
          <p className="font-display text-3xl mt-2 tabular">{formatPKR(data?.totalAmount ?? 0)}</p>
          <p className="text-sm text-muted mt-1">
            {data?.count ?? 0} payment{(data?.count ?? 0) === 1 ? "" : "s"} on your account
          </p>
        </article>
      </section>

      <div className="flex flex-col gap-3">
        <Input
          label="Search"
          placeholder="Name, note, or project"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          leading={<Search className="h-3.5 w-3.5" />}
        />
        {projects.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setProject(null)}
              className={`rounded-full border px-3 py-1 text-xs ${
                project === null
                  ? "border-primary bg-primary text-on-primary"
                  : "border-line-strong text-muted"
              }`}
            >
              All
            </button>
            {projects.map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => setProject(name)}
                className={`rounded-full border px-3 py-1 text-xs ${
                  project === name
                    ? "border-primary bg-primary text-on-primary"
                    : "border-line-strong text-muted"
                }`}
              >
                {name}
              </button>
            ))}
          </div>
        )}
      </div>

      {isLoading ? (
        <LoadingOverlay rows={3} />
      ) : isError ? (
        <FallBackState
          icon={Banknote}
          variant="error"
          title="Couldn't load payments"
          description="Check that the API is running, then try again."
          action={
            <Button variant="outline" onClick={() => void refetch()}>
              Retry
            </Button>
          }
        />
      ) : visible.length === 0 ? (
        <FallBackState
          icon={Banknote}
          title={rows.length === 0 ? "No payments yet" : "No payments match"}
          description={
            rows.length === 0
              ? "Add the person, the amount, and a note. A transfer screenshot is optional."
              : "Try another name or project."
          }
          action={
            rows.length === 0 ? (
              <Button variant="gold" onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" />
                Add the first payment
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="ff-card-grid ff-stagger">
          {visible.map((row) => (
            <article
              key={row.id}
              className="rounded-2xl border border-line-strong bg-surface p-5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-display text-2xl truncate">{row.payeeName}</h3>
                  <p className="font-mono text-[10px] tracking-[0.16em] uppercase text-muted mt-1">
                    {formatDate(row.paidAt)}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    aria-label={`Edit payment to ${row.payeeName}`}
                    onClick={() => setEditPayment(row)}
                    className="h-8 w-8 grid place-items-center rounded-md border border-line-strong text-muted hover:border-gold/40 hover:text-ink transition-all"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete payment to ${row.payeeName}`}
                    onClick={() => setConfirmDelete(row)}
                    className="h-8 w-8 grid place-items-center rounded-md border border-line-strong text-muted hover:border-terra/40 hover:text-terra transition-all"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <p className="font-display text-3xl tabular mt-4">{formatPKR(row.amount)}</p>
              {row.walletName ? (
                <p className="mt-2 text-sm text-muted">From {row.walletName}</p>
              ) : (
                <button
                  type="button"
                  onClick={() => setEditPayment(row)}
                  className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline cursor-pointer"
                >
                  Add wallet
                </button>
              )}
              <p className="text-sm text-muted mt-2 line-clamp-3">{row.description}</p>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                {row.project ? <Badge tone="gold">{row.project}</Badge> : <span />}
                {row.receiptUrl && (
                  <button
                    type="button"
                    onClick={() => setPreview(row)}
                    className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline cursor-pointer"
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    View screenshot
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      <Modal
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="New payment"
        description="Name, amount, note, and an optional transfer screenshot."
        size="lg"
      >
        <DisbursementForm onDone={() => setCreateOpen(false)} />
      </Modal>

      <Modal
        open={Boolean(editPayment)}
        onOpenChange={(open) => {
          if (!open) setEditPayment(null);
        }}
        title="Edit payment"
        description={editPayment?.payeeName}
        size="lg"
      >
        {editPayment && (
          <DisbursementForm payment={editPayment} onDone={() => setEditPayment(null)} />
        )}
      </Modal>

      <Modal
        open={Boolean(preview)}
        onOpenChange={(open) => {
          if (!open) setPreview(null);
        }}
        title={preview?.payeeName}
        description={
          preview ? `${formatPKR(preview.amount)} · ${formatDate(preview.paidAt)}` : undefined
        }
        size="xl"
      >
        {preview && (
          // Receipt is a Cloudinary URL opened from the card link, not rendered on the card.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={preview.receiptUrl}
            alt={`Payment screenshot for ${preview.payeeName}`}
            className="mx-auto max-h-[70vh] w-full rounded-xl bg-white object-contain"
          />
        )}
      </Modal>

      <Modal
        open={Boolean(confirmDelete)}
        onOpenChange={(open) => {
          if (!open) setConfirmDelete(null);
        }}
        title="Delete this payment?"
        description="The record and any screenshot will be removed."
        size="sm"
      >
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setConfirmDelete(null)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            loading={remove.isPending}
            onClick={() => void onConfirmDelete()}
          >
            Delete
          </Button>
        </div>
      </Modal>
    </PageLayout>
  );
};

export default DisbursementsView;
