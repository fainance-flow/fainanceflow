import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createDisbursement,
  deleteDisbursement,
  fetchDisbursements,
  updateDisbursement,
  type DisbursementPayload,
} from "@services/disbursements";
import { queryKeys } from "@hooks/queryKeys";

export const useDisbursements = (enabled: boolean) =>
  useQuery({
    queryKey: queryKeys.disbursements.all,
    queryFn: fetchDisbursements,
    enabled,
  });

export const useCreateDisbursement = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ payload, file }: { payload: DisbursementPayload; file: File }) =>
      createDisbursement(payload, file),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.disbursements.all });
    },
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
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.disbursements.all });
    },
  });
};

export const useDeleteDisbursement = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteDisbursement(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.disbursements.all });
    },
  });
};
