import { v2 as cloudinary, type UploadApiResponse } from "cloudinary";

let configured = false;

function ensureConfig(): void {
  if (configured) return;

  const raw = process.env.CLOUDINARY_URL;
  if (!raw) throw new Error("CLOUDINARY_URL is not set");

  const match = /^cloudinary:\/\/([^:]+):([^@]+)@([^/?]+)/.exec(raw);
  const apiKey = match?.[1];
  const apiSecret = match?.[2];
  const cloudName = match?.[3];
  if (!apiKey || !apiSecret || !cloudName) {
    throw new Error("CLOUDINARY_URL is invalid");
  }

  cloudinary.config({
    cloud_name: cloudName,
    api_key: apiKey,
    api_secret: apiSecret,
    secure: true,
  });
  configured = true;
}

export function uploadReceipt(buffer: Buffer): Promise<UploadApiResponse> {
  ensureConfig();
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { folder: "financeflow/disbursements", resource_type: "image" },
      (error, result) => {
        if (error || !result) {
          reject(error ?? new Error("Cloudinary upload failed"));
          return;
        }
        resolve(result);
      }
    );
    stream.end(buffer);
  });
}

export async function deleteReceipt(publicId: string): Promise<void> {
  if (!publicId) return;
  ensureConfig();
  await cloudinary.uploader.destroy(publicId, { resource_type: "image", invalidate: true });
}
