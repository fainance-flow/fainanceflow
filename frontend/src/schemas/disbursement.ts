import { z } from "zod";

export const disbursementSchema = z.object({
  payeeName: z.string().trim().min(1, "Who did you pay?").max(120),
  amount: z.coerce.number().positive("Amount must be greater than 0"),
  description: z.string().trim().min(1, "Add a short note").max(500),
  project: z.string().trim().max(80).optional(),
  paidAt: z.string().min(1, "Pick the payment date"),
  bankAccountId: z.string().optional(),
});

export type DisbursementFormValues = z.infer<typeof disbursementSchema>;
