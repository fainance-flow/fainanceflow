import { Router, type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import { Prisma, Role, type Disbursement } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { deleteReceipt, uploadReceipt } from "../lib/cloudinary";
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

const createSchema = z.object({
  payeeName: z.string().trim().min(1).max(120),
  amount: z.coerce.number().positive().max(1_000_000_000),
  description: z.string().trim().min(1).max(500),
  project: z.string().trim().max(80).optional().default(""),
  paidAt: z.string().trim().optional(),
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

function serialize(row: Disbursement) {
  return {
    id: row.id,
    payeeName: row.payeeName,
    amount: row.amount.toFixed(2),
    description: row.description,
    project: row.project,
    paidAt: row.paidAt.toISOString(),
    receiptUrl: row.receiptUrl,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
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
    if (!file) throw badRequest("Payment screenshot is required");

    if (!process.env.CLOUDINARY_URL) {
      throw new HttpError(503, "Cloudinary is not configured");
    }

    let uploaded: { secureUrl: string; publicId: string };
    try {
      const result = await uploadReceipt(file.buffer);
      uploaded = { secureUrl: result.secure_url, publicId: result.public_id };
    } catch (err) {
      console.error("[disbursements] cloudinary upload failed", err);
      throw new HttpError(502, "Couldn't upload the screenshot");
    }

    try {
      const row = await prisma.disbursement.create({
        data: {
          userId,
          payeeName: data.payeeName,
          amount: new Prisma.Decimal(data.amount.toFixed(2)),
          description: data.description,
          project: data.project,
          paidAt: parsePaidAt(data.paidAt),
          receiptUrl: uploaded.secureUrl,
          receiptPublicId: uploaded.publicId,
        },
      });
      res.status(201).json({ disbursement: serialize(row) });
    } catch (err) {
      await deleteReceipt(uploaded.publicId).catch((cleanupErr) => {
        console.error("[disbursements] failed to roll back Cloudinary upload", cleanupErr);
      });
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

    const patch: Prisma.DisbursementUpdateInput = {};
    if (data.payeeName !== undefined) patch.payeeName = data.payeeName;
    if (data.amount !== undefined) patch.amount = new Prisma.Decimal(data.amount.toFixed(2));
    if (data.description !== undefined) patch.description = data.description;
    if (data.project !== undefined) patch.project = data.project;
    if (data.paidAt !== undefined) patch.paidAt = parsePaidAt(data.paidAt);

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

    if (Object.keys(patch).length === 0) throw badRequest("Nothing to update");

    try {
      const row = await prisma.disbursement.update({
        where: { id: existing.id },
        data: patch,
      });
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
    await prisma.disbursement.delete({ where: { id: existing.id } });
    await deleteReceipt(existing.receiptPublicId).catch((err) => {
      console.error("[disbursements] failed to delete Cloudinary screenshot", err);
    });
    res.json({ ok: true });
  })
);

export default router;
