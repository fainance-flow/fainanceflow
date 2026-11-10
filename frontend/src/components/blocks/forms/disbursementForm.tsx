"use client";

import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import Input from "@components/common/Input";
import Select from "@components/common/Select";
import Button from "@components/common/Button";
import { useAccounts } from "@hooks/useAccounts";
import { useCreateDisbursement, useUpdateDisbursement } from "@hooks/useDisbursements";
import { disbursementSchema, type DisbursementFormValues } from "@schemas/disbursement";
import type { Disbursement } from "@utils/types";

type Props = {
  onDone?: () => void;
  payment?: Disbursement | null;
};

function todayInputValue(): string {
  const d = new Date();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

function toDateInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return todayInputValue();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

function apiMessage(err: unknown, fallback: string): string {
  if (typeof err === "object" && err && "response" in err) {
    const message = (err as { response?: { data?: { message?: string } } }).response?.data?.message;
    if (message) return message;
  }
  return fallback;
}

const DisbursementForm = ({ onDone, payment }: Props) => {
  const create = useCreateDisbursement();
  const update = useUpdateDisbursement();
  const { data: wallets } = useAccounts();
  const isEdit = Boolean(payment);
  const pending = isEdit ? update.isPending : create.isPending;

  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(payment?.receiptUrl ?? null);
  const [fileError, setFileError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<DisbursementFormValues>({
    resolver: zodResolver(disbursementSchema),
    defaultValues: {
      payeeName: payment?.payeeName ?? "",
      amount: payment ? Number(payment.amount) : 0,
      description: payment?.description ?? "",
      project: payment?.project ?? "",
      paidAt: payment ? toDateInput(payment.paidAt) : todayInputValue(),
      bankAccountId: payment?.bankAccountId ?? "",
    },
  });

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const onFile = (next: File | null): void => {
    setFileError(null);
    if (!next) {
      setFile(null);
      setPreview(payment?.receiptUrl ?? null);
      return;
    }
    if (!["image/jpeg", "image/png", "image/webp"].includes(next.type)) {
      setFileError("Use a JPG, PNG, or WEBP screenshot.");
      return;
    }
    if (next.size > 5 * 1024 * 1024) {
      setFileError("Screenshot must be 5 MB or smaller.");
      return;
    }
    setFile(next);
  };

  const onSubmit = async (values: DisbursementFormValues): Promise<void> => {
    if (!isEdit && !file) {
      setFileError("Add the payment screenshot.");
      return;
    }
    const payload = {
      payeeName: values.payeeName,
      amount: values.amount,
      description: values.description,
      project: values.project ?? "",
      paidAt: values.paidAt,
      bankAccountId: values.bankAccountId ?? "",
    };
    try {
      if (isEdit && payment) {
        await update.mutateAsync({ id: payment.id, payload, file });
        toast.success(`Payment updated · ${values.payeeName}`);
      } else if (file) {
        await create.mutateAsync({ payload, file });
        toast.success(`Payment saved · ${values.payeeName}`);
      }
      onDone?.();
    } catch (err) {
      toast.error(
        apiMessage(err, isEdit ? "Couldn't update that payment." : "Couldn't save that payment.")
      );
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      <Input
        label="Paid to"
        placeholder="Contractor, supplier, relative…"
        autoFocus
        error={errors.payeeName?.message}
        {...register("payeeName")}
      />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Input
          label="Amount (PKR)"
          type="number"
          inputMode="decimal"
          min={0}
          step="0.01"
          placeholder="25000"
          leading={<span className="font-mono text-xs">₨</span>}
          error={errors.amount?.message}
          {...register("amount")}
        />
        <Input label="Date" type="date" error={errors.paidAt?.message} {...register("paidAt")} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Select
          label="Wallet"
          options={[
            {
              value: "",
              label: isEdit && !payment?.bankAccountId ? "Add a wallet" : "No wallet yet",
            },
            ...(wallets ?? []).map((wallet) => ({ value: wallet.id, label: wallet.name })),
          ]}
          {...register("bankAccountId")}
        />
        <p className="font-mono text-[10px] tracking-wide text-muted">
          Optional. The amount is taken from this wallet as an expense.
        </p>
      </div>
      <Input
        label="Project"
        placeholder="House"
        hint="Optional. Use the same name to group payments, like House."
        error={errors.project?.message}
        {...register("project")}
      />
      <div className="flex flex-col gap-1.5">
        <label
          htmlFor="payment-description"
          className="font-mono text-[10px] tracking-[0.16em] uppercase text-muted"
        >
          Description
        </label>
        <textarea
          id="payment-description"
          rows={3}
          placeholder="Cement advance, labour for this week…"
          className="rounded-md border border-line-strong bg-surface px-3 py-2.5 text-[16px] sm:text-sm text-ink placeholder:text-muted/60 focus:outline-none focus:border-ink focus:ring-2 focus:ring-info/35"
          {...register("description")}
        />
        {errors.description?.message && (
          <p className="text-xs text-terra">{errors.description.message}</p>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <label
          htmlFor="payment-receipt"
          className="font-mono text-[10px] tracking-[0.16em] uppercase text-muted"
        >
          Screenshot
        </label>
        <input
          id="payment-receipt"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="text-sm text-muted file:mr-3 file:rounded-md file:border-0 file:bg-surface-2 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-ink"
          onChange={(e) => onFile(e.target.files?.[0] ?? null)}
        />
        <p className="text-xs text-muted">
          {isEdit ? "Leave empty to keep the current screenshot. " : ""}
          JPG, PNG, or WEBP, up to 5 MB.
        </p>
        {fileError && <p className="text-xs text-terra">{fileError}</p>}
        {preview && (
          // Blob previews are local object URLs, so next/image cannot optimize them.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={preview}
            alt="Payment screenshot preview"
            className="mt-2 h-40 w-full rounded-xl object-cover border border-line-strong bg-surface-2"
          />
        )}
      </div>

      <div className="flex justify-end gap-2 pt-2">
        <Button type="submit" variant="gold" loading={pending}>
          {isEdit ? "Save changes" : "Save payment"}
        </Button>
      </div>
    </form>
  );
};

export default DisbursementForm;
