import axios from "@libs/axios";
import type { Disbursement } from "@utils/types";

export type DisbursementPayload = {
  payeeName: string;
  amount: number;
  description: string;
  project?: string;
  paidAt: string;
  bankAccountId?: string;
};

export type DisbursementList = {
  disbursements: Disbursement[];
  totalAmount: string;
  count: number;
};

function buildForm(payload: DisbursementPayload, file?: File | null): FormData {
  const body = new FormData();
  body.append("payeeName", payload.payeeName);
  body.append("amount", String(payload.amount));
  body.append("description", payload.description);
  body.append("project", payload.project ?? "");
  body.append("paidAt", payload.paidAt);
  body.append("bankAccountId", payload.bankAccountId ?? "");
  if (file) body.append("receipt", file);
  return body;
}

const uploadConfig = { timeout: 60_000 };

export const fetchDisbursements = async (): Promise<DisbursementList> => {
  const { data } = await axios.get<DisbursementList>("/admin/disbursements");
  return data;
};

export const createDisbursement = async (
  payload: DisbursementPayload,
  file?: File | null
): Promise<Disbursement> => {
  const { data } = await axios.post<{ disbursement: Disbursement }>(
    "/admin/disbursements",
    buildForm(payload, file),
    uploadConfig
  );
  return data.disbursement;
};

export const updateDisbursement = async (
  id: string,
  payload: DisbursementPayload,
  file?: File | null
): Promise<Disbursement> => {
  const { data } = await axios.patch<{ disbursement: Disbursement }>(
    `/admin/disbursements/${id}`,
    buildForm(payload, file),
    uploadConfig
  );
  return data.disbursement;
};

export const deleteDisbursement = async (id: string): Promise<void> => {
  await axios.delete(`/admin/disbursements/${id}`);
};
