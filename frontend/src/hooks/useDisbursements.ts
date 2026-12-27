import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
  createDisbursement,
  deleteDisbursement,
  fetchDisbursements,
  updateDisbursement,
  type DisbursementPayload,
} from "@services/disbursements";
import { queryKeys } from "@hooks/queryKeys";

function invalidateFinance(qc: QueryClient): void {
  qc.invalidateQueries({ queryKey: queryKeys.disbursements.all });
  qc.invalidateQueries({ queryKey: queryKeys.accounts.all });
  qc.invalidateQueries({ queryKey: queryKeys.transactions.all });
  qc.invalidateQueries({ queryKey: queryKeys.dashboard.summary });
  qc.invalidateQueries({ queryKey: queryKeys.dashboard.chart });
}

export const useDisbursements = (enabled: boolean) =>
  useQuery({
    queryKey: queryKeys.disbursements.all,
    queryFn: fetchDisbursements,
    enabled,
  });

export const useCreateDisbursement = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ payload, file }: { payload: DisbursementPayload; file?: File | null }) =>
      createDisbursement(payload, file),
    onSuccess: () => invalidateFinance(qc),
  });
};

export const useUpdateDisbursement = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      payload,
      file,
    }: {
      id: string;
      payload: DisbursementPayload;
      file?: File | null;
    }) => updateDisbursement(id, payload, file),
    onSuccess: () => invalidateFinance(qc),
  });
};

export const useDeleteDisbursement = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteDisbursement(id),
    onSuccess: () => invalidateFinance(qc),
  });
};
