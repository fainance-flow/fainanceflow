import { Router, type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import { Prisma, Role, TransactionType, type Disbursement } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { deleteReceipt, uploadReceipt } from "../lib/cloudinary";
import { dashboardKey, safeDel } from "../lib/redis";
import { asyncHandler } from "../utils/asyncHandler";
import { requireAuth, requireRole, type AuthedRequest } from "../middleware/auth";
import { HttpError, badRequest, notFound } from "../utils/httpError";

const router = Router();
router.use(requireAuth, requireRole(Role.admin));

const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_TYPES.has(file.mimetype)) cb(null, true);
    else cb(new Error("Screenshot must be a JPG, PNG, or WEBP image"));
  },
});

function acceptReceipt(req: Request, res: Response, next: NextFunction): void {
  upload.single("receipt")(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
      next(badRequest("Screenshot must be 5 MB or smaller"));
      return;
    }
    next(badRequest(err instanceof Error ? err.message : "Invalid screenshot"));
  });
}

const optionalWalletId = z
  .string()
  .trim()
  .max(40)
  .optional()
  .transform((value) => (value === undefined ? undefined : value === "" ? null : value));

const accountInclude = {
  account: { select: { id: true, bankName: true, color: true } },
} as const;

type DisbursementRow = Disbursement & {
  account: { id: string; bankName: string; color: string } | null;
};

const createSchema = z.object({
  payeeName: z.string().trim().min(1).max(120),
  amount: z.coerce.number().positive().max(1_000_000_000),
  description: z.string().trim().min(1).max(500),
  project: z.string().trim().max(80).optional().default(""),
  paidAt: z.string().trim().optional(),
  bankAccountId: optionalWalletId,
});

const optionalAmount = z.preprocess(
  (value) => (value === "" || value === undefined || value === null ? undefined : value),
  z.coerce.number().positive().max(1_000_000_000).optional()
);

const updateSchema = z.object({
  payeeName: z.string().trim().min(1).max(120).optional(),
  amount: optionalAmount,
  description: z.string().trim().min(1).max(500).optional(),
  project: z.string().trim().max(80).optional(),
  paidAt: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? value : undefined)),
  bankAccountId: optionalWalletId,
});

const querySchema = z.object({
  project: z.string().trim().max(80).optional(),
  q: z.string().trim().max(120).optional(),
});

function parsePaidAt(value: string | undefined): Date {
  if (!value) return new Date();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const year = Number(match?.[1]);
  const month = Number(match?.[2]);
  const day = Number(match?.[3]);
  if (!match || !Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    throw badRequest("Date must be YYYY-MM-DD");
  }
  const date = new Date(year, month - 1, day, 12, 0, 0, 0);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    throw badRequest("Invalid date");
  }
  return date;
}

function serialize(row: DisbursementRow) {
  return {
    id: row.id,
    payeeName: row.payeeName,
    amount: row.amount.toFixed(2),
    description: row.description,
    project: row.project,
    paidAt: row.paidAt.toISOString(),
    receiptUrl: row.receiptUrl,
    bankAccountId: row.bankAccountId,
    walletName: row.account?.bankName ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

type ExpenseCopy = {
  payeeName: string;
  description: string;
  project: string;
  amount: Prisma.Decimal;
  paidAt: Date;
};

async function clearLinkedExpense(
  db: Prisma.TransactionClient,
  userId: string,
  previous: { bankAccountId: string | null; transactionId: string | null; amount: Prisma.Decimal }
): Promise<void> {
  if (!previous.transactionId) return;
  if (previous.bankAccountId) {
    const account = await db.bankAccount.findFirst({
      where: { id: previous.bankAccountId, userId },
      select: { id: true },
    });
    if (account) {
      await db.bankAccount.update({
        where: { id: account.id },
        data: { balance: { increment: previous.amount } },
      });
    }
  }
  await db.transaction.deleteMany({ where: { id: previous.transactionId, userId } });
}

async function applyExpense(
  db: Prisma.TransactionClient,
  userId: string,
  bankAccountId: string,
  copy: ExpenseCopy
): Promise<string> {
  const account = await db.bankAccount.findFirst({
    where: { id: bankAccountId, userId },
    select: { id: true },
  });
  if (!account) throw notFound("Wallet not found");

  const category = (copy.project.trim() || "Payment").slice(0, 60);
  const description = `Paid ${copy.payeeName}: ${copy.description}`.slice(0, 280);
  const tx = await db.transaction.create({
    data: {
      userId,
      bankAccountId: account.id,
      type: TransactionType.expense,
      amount: copy.amount,
      category,
      description,
      date: copy.paidAt,
      tags: ["sent-payment"],
    },
  });
  await db.bankAccount.update({
    where: { id: account.id },
    data: { balance: { decrement: copy.amount } },
  });
  return tx.id;
}

async function findOwned(userId: string, id: string): Promise<Disbursement> {
  const row = await prisma.disbursement.findFirst({ where: { id, userId } });
  if (!row) throw notFound("Payment not found");
  return row;
}

function receiptFile(req: Request): Express.Multer.File | undefined {
  return (req as Request & { file?: Express.Multer.File }).file;
}

router.get(
  "/",
  asyncHandler(async (req, res) => {
    const userId = (req as AuthedRequest).userId;
    const q = querySchema.parse(req.query);

    const where: Prisma.DisbursementWhereInput = { userId };
    if (q.project) where.project = { equals: q.project, mode: "insensitive" };
    if (q.q) {
      where.OR = [
        { payeeName: { contains: q.q, mode: "insensitive" } },
        { description: { contains: q.q, mode: "insensitive" } },
        { project: { contains: q.q, mode: "insensitive" } },
      ];
    }

    const [rows, count, totals] = await Promise.all([
      prisma.disbursement.findMany({
        where,
        orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }],
        take: 500,
        include: accountInclude,
      }),
      prisma.disbursement.count({ where }),
      prisma.disbursement.aggregate({ where, _sum: { amount: true } }),
    ]);

    res.json({
      disbursements: rows.map(serialize),
      totalAmount: totals._sum.amount?.toFixed(2) ?? "0.00",
      count,
    });
  })
);

router.post(
  "/",
  acceptReceipt,
  asyncHandler(async (req, res) => {
    const userId = (req as AuthedRequest).userId;
    const data = createSchema.parse(req.body);
    const file = receiptFile(req);
    let uploaded: { secureUrl: string; publicId: string } | null = null;
    if (file) {
      if (!process.env.CLOUDINARY_URL) {
        throw new HttpError(503, "Cloudinary is not configured");
      }
      try {
        const result = await uploadReceipt(file.buffer);
        uploaded = { secureUrl: result.secure_url, publicId: result.public_id };
      } catch (err) {
        console.error("[disbursements] cloudinary upload failed", err);
        throw new HttpError(502, "Couldn't upload the screenshot");
      }
    }

    try {
      const amount = new Prisma.Decimal(data.amount.toFixed(2));
      const paidAt = parsePaidAt(data.paidAt);
      const row = await prisma.$transaction(async (db) => {
        const created = await db.disbursement.create({
          data: {
            userId,
            payeeName: data.payeeName,
            amount,
            description: data.description,
            project: data.project,
            paidAt,
            // Empty string means no screenshot was attached.
            receiptUrl: uploaded?.secureUrl ?? "",
            receiptPublicId: uploaded?.publicId ?? "",
          },
        });
        if (!data.bankAccountId) {
          return db.disbursement.findFirstOrThrow({
            where: { id: created.id },
            include: accountInclude,
          });
        }
        const transactionId = await applyExpense(db, userId, data.bankAccountId, {
          payeeName: data.payeeName,
          description: data.description,
          project: data.project,
          amount,
          paidAt,
        });
        return db.disbursement.update({
          where: { id: created.id },
          data: { bankAccountId: data.bankAccountId, transactionId },
          include: accountInclude,
        });
      });
      await safeDel(dashboardKey(userId));
      res.status(201).json({ disbursement: serialize(row) });
    } catch (err) {
      if (uploaded) {
        await deleteReceipt(uploaded.publicId).catch((cleanupErr) => {
          console.error("[disbursements] failed to roll back Cloudinary upload", cleanupErr);
        });
      }
      throw err;
    }
  })
);

router.patch(
  "/:id",
  acceptReceipt,
  asyncHandler(async (req, res) => {
    const userId = (req as AuthedRequest).userId;
    const id = req.params.id;
    if (!id) throw badRequest("Missing id");

    const existing = await findOwned(userId, id);
    const data = updateSchema.parse(req.body);
    const file = receiptFile(req);

    const patch: Prisma.DisbursementUncheckedUpdateInput = {};
    if (data.payeeName !== undefined) patch.payeeName = data.payeeName;
    if (data.amount !== undefined) patch.amount = new Prisma.Decimal(data.amount.toFixed(2));
    if (data.description !== undefined) patch.description = data.description;
    if (data.project !== undefined) patch.project = data.project;
    if (data.paidAt !== undefined) patch.paidAt = parsePaidAt(data.paidAt);

    const nextWallet =
      data.bankAccountId !== undefined ? data.bankAccountId : existing.bankAccountId;
    const detailsTouched =
      data.payeeName !== undefined ||
      data.amount !== undefined ||
      data.description !== undefined ||
      data.project !== undefined ||
      data.paidAt !== undefined;
    const walletTouched =
      data.bankAccountId !== undefined && data.bankAccountId !== existing.bankAccountId;
    const shouldSync =
      walletTouched || Boolean(detailsTouched && (existing.transactionId || nextWallet));

    let uploaded: { secureUrl: string; publicId: string } | null = null;
    if (file) {
      if (!process.env.CLOUDINARY_URL) {
        throw new HttpError(503, "Cloudinary is not configured");
      }
      try {
        const result = await uploadReceipt(file.buffer);
        uploaded = { secureUrl: result.secure_url, publicId: result.public_id };
      } catch (err) {
        console.error("[disbursements] cloudinary upload failed", err);
        throw new HttpError(502, "Couldn't upload the screenshot");
      }
      patch.receiptUrl = uploaded.secureUrl;
      patch.receiptPublicId = uploaded.publicId;
    }

    if (Object.keys(patch).length === 0 && !shouldSync) throw badRequest("Nothing to update");

    try {
      const nextAmount =
        data.amount !== undefined ? new Prisma.Decimal(data.amount.toFixed(2)) : existing.amount;
      const nextPaidAt = data.paidAt !== undefined ? parsePaidAt(data.paidAt) : existing.paidAt;
      const row = await prisma.$transaction(async (db) => {
        let transactionId = existing.transactionId;
        let bankAccountId = existing.bankAccountId;
        if (shouldSync) {
          await clearLinkedExpense(db, userId, existing);
          if (nextWallet) {
            transactionId = await applyExpense(db, userId, nextWallet, {
              payeeName: data.payeeName ?? existing.payeeName,
              description: data.description ?? existing.description,
              project: data.project ?? existing.project,
              amount: nextAmount,
              paidAt: nextPaidAt,
            });
            bankAccountId = nextWallet;
          } else {
            transactionId = null;
            bankAccountId = null;
          }
        }
        return db.disbursement.update({
          where: { id: existing.id },
          data: { ...patch, bankAccountId, transactionId },
          include: accountInclude,
        });
      });
      await safeDel(dashboardKey(userId));
      if (uploaded) {
        await deleteReceipt(existing.receiptPublicId).catch((cleanupErr) => {
          console.error("[disbursements] failed to delete replaced screenshot", cleanupErr);
        });
      }
      res.json({ disbursement: serialize(row) });
    } catch (err) {
      if (uploaded) {
        await deleteReceipt(uploaded.publicId).catch((cleanupErr) => {
          console.error("[disbursements] failed to roll back Cloudinary upload", cleanupErr);
        });
      }
      throw err;
    }
  })
);

router.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    const userId = (req as AuthedRequest).userId;
    const id = req.params.id;
    if (!id) throw badRequest("Missing id");

    const existing = await findOwned(userId, id);
    await prisma.$transaction(async (db) => {
      await clearLinkedExpense(db, userId, existing);
      await db.disbursement.delete({ where: { id: existing.id } });
    });
    await safeDel(dashboardKey(userId));
    await deleteReceipt(existing.receiptPublicId).catch((err) => {
      console.error("[disbursements] failed to delete Cloudinary screenshot", err);
    });
    res.json({ ok: true });
  })
);

export default router;
