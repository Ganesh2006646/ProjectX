import {
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { config } from "./config";
import { prisma } from "./db";

export const ALLOWED_ATTACHMENT_CONTENT_TYPES = new Set([
  "application/pdf",
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
  "application/zip",
  "application/x-zip-compressed",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);

export type ObjectStorageErrorCode =
  | "R2_NOT_CONFIGURED"
  | "INVALID_ATTACHMENT_TYPE"
  | "ATTACHMENT_TOO_LARGE"
  | "INVALID_ATTACHMENT_KEY"
  | "ATTACHMENT_NOT_UPLOADED"
  | "R2_SIGNING_FAILED";

export class ObjectStorageError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: ObjectStorageErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ObjectStorageError";
  }
}

let client: S3Client | undefined;

export function isObjectStorageConfigured(): boolean {
  return Boolean(
    config.r2AccountId &&
    config.r2AccessKeyId &&
    config.r2SecretAccessKey &&
    config.r2BucketName,
  );
}

function getR2Client(): S3Client {
  const { r2AccountId, r2AccessKeyId, r2SecretAccessKey, r2BucketName } =
    config;
  if (!r2AccountId || !r2AccessKeyId || !r2SecretAccessKey || !r2BucketName) {
    throw new ObjectStorageError(
      503,
      "R2_NOT_CONFIGURED",
      "File attachments are unavailable because Cloudflare R2 object storage is not configured.",
    );
  }

  client ??= new S3Client({
    endpoint: `https://${r2AccountId}.r2.cloudflarestorage.com`,
    region: "auto",
    forcePathStyle: true,
    requestChecksumCalculation: "WHEN_REQUIRED",
    credentials: {
      accessKeyId: r2AccessKeyId,
      secretAccessKey: r2SecretAccessKey,
    },
  });
  return client;
}

function validateObjectKey(objectKey: string): void {
  const trimmed = objectKey.trim();
  if (
    !trimmed ||
    trimmed.startsWith("/") ||
    trimmed.includes("\\") ||
    trimmed.split("/").includes("..")
  ) {
    throw new ObjectStorageError(
      400,
      "INVALID_ATTACHMENT_KEY",
      "Object key must be a valid relative key.",
    );
  }
}

export function normalizeAllowedAttachmentContentType(
  contentType: unknown,
): string {
  if (typeof contentType !== "string") {
    throw new ObjectStorageError(
      400,
      "INVALID_ATTACHMENT_TYPE",
      "A valid file content type is required.",
    );
  }
  const normalized = contentType.split(";")[0].trim().toLowerCase();
  if (!ALLOWED_ATTACHMENT_CONTENT_TYPES.has(normalized)) {
    throw new ObjectStorageError(
      400,
      "INVALID_ATTACHMENT_TYPE",
      "Unsupported file type. Allowed formats: PDF, text/Markdown/CSV/JSON, ZIP, Office documents, and PNG/JPEG/WEBP/GIF images.",
    );
  }
  return normalized;
}

export function validateAttachmentSizeBytes(sizeBytes: unknown): number {
  if (
    typeof sizeBytes !== "number" ||
    !Number.isInteger(sizeBytes) ||
    sizeBytes < 1
  ) {
    throw new ObjectStorageError(
      400,
      "ATTACHMENT_TOO_LARGE",
      "File size must be a positive integer in bytes.",
    );
  }
  if (sizeBytes > config.r2MaxFileSizeBytes) {
    const maxMb = (config.r2MaxFileSizeBytes / (1024 * 1024))
      .toFixed(1)
      .replace(/\.0$/, "");
    throw new ObjectStorageError(
      413,
      "ATTACHMENT_TOO_LARGE",
      `File exceeds the maximum allowed attachment size of ${maxMb} MB.`,
    );
  }
  return sizeBytes;
}

function safeDownloadFilename(objectKey: string): string {
  const baseName = objectKey.split("/").pop() ?? "attachment";
  const withoutUuid = baseName.replace(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-/i,
    "",
  );
  const sanitized = (withoutUuid || baseName).replace(/[^a-zA-Z0-9._-]/g, "_");
  return sanitized && sanitized !== "." && sanitized !== ".."
    ? sanitized
    : "attachment";
}

export async function createAttachmentUploadUrl(
  objectKey: string,
  contentType: string,
  sizeBytes?: number,
  immutable = false,
): Promise<string> {
  validateObjectKey(objectKey);
  const normalizedType = normalizeAllowedAttachmentContentType(contentType);
  const validatedSize =
    sizeBytes !== undefined
      ? validateAttachmentSizeBytes(sizeBytes)
      : undefined;
  const r2Client = getR2Client();

  try {
    return await getSignedUrl(
      r2Client,
      new PutObjectCommand({
        Bucket: config.r2BucketName,
        Key: objectKey,
        ContentType: normalizedType,
        ...(immutable ? { IfNoneMatch: "*" } : {}),
        ...(validatedSize !== undefined
          ? { ContentLength: validatedSize }
          : {}),
      }),
      { expiresIn: 15 * 60,
        ...(immutable ? { signableHeaders: new Set(["content-type", "content-length", "if-none-match"]) } : {}),
      },
    );
  } catch (error) {
    if (error instanceof ObjectStorageError) {
      throw error;
    }
    throw new ObjectStorageError(
      502,
      "R2_SIGNING_FAILED",
      "Unable to prepare the file upload URL right now. Verify Cloudflare R2 storage settings.",
    );
  }
}

// Unclaimed uploads are deleted after the presigned URL has expired.
export async function trackUpload(objectKey: string) {
  await prisma.objectDeletion.create({
    data: { objectKey, deleteAfter: new Date(Date.now() + 16 * 60_000) },
  });
}

export async function inspectUpload(objectKey: string) {
  validateObjectKey(objectKey);
  try {
    const object = await getR2Client().send(new HeadObjectCommand({
      Bucket: config.r2BucketName, Key: objectKey,
    }), { abortSignal: AbortSignal.timeout(5000) });
    return { contentType: normalizeAllowedAttachmentContentType(object.ContentType),
      sizeBytes: validateAttachmentSizeBytes(object.ContentLength) };
  } catch (error) {
    if (error instanceof ObjectStorageError) throw error;
    if (typeof error === "object" && error !== null && "$metadata" in error &&
        (error.$metadata as { httpStatusCode?: number }).httpStatusCode === 404) {
      throw new ObjectStorageError(400, "ATTACHMENT_NOT_UPLOADED", "Upload the file before submitting it");
    }
    throw new ObjectStorageError(503, "R2_SIGNING_FAILED", "Object storage is temporarily unavailable");
  }
}

export async function cleanDeletedObjects() {
  if (!isObjectStorageConfigured()) return;
  for (let attempt = 0; attempt < 10; attempt++) {
    const processed = await prisma.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<{ objectKey: string }[]>`
        SELECT "objectKey" FROM "ObjectDeletion" WHERE "deleteAfter" <= CURRENT_TIMESTAMP
        ORDER BY "deleteAfter" FOR UPDATE SKIP LOCKED LIMIT 1
      `;
      if (!row) return false;
      const { objectKey } = row;
      const [task, file] = await Promise.all([
        tx.task.findFirst({ where: { attachmentKey: objectKey }, select: { id: true } }),
        tx.submissionFile.findUnique({ where: { objectKey }, select: { id: true } }),
      ]);
      try {
        if (!task && !file) {
          await getR2Client().send(new DeleteObjectCommand({ Bucket: config.r2BucketName, Key: objectKey }),
            { abortSignal: AbortSignal.timeout(3500) });
        }
        await tx.objectDeletion.delete({ where: { objectKey } });
      } catch (error) {
        console.error("Object deletion will be retried", error instanceof Error ? error.name : "Unknown error");
        await tx.objectDeletion.update({ where: { objectKey }, data: { deleteAfter: new Date(Date.now() + 60_000) } });
      }
      return true;
    }, { timeout: 8000 });
    if (!processed) break;
  }
}

export async function createAttachmentDownloadUrl(
  objectKey: string,
): Promise<string> {
  validateObjectKey(objectKey);
  const r2Client = getR2Client();
  const downloadName = safeDownloadFilename(objectKey);

  try {
    return await getSignedUrl(
      r2Client,
      new GetObjectCommand({
        Bucket: config.r2BucketName,
        Key: objectKey,
        ResponseContentDisposition: `attachment; filename="${downloadName}"`,
      }),
      { expiresIn: 15 * 60 },
    );
  } catch (error) {
    if (error instanceof ObjectStorageError) {
      throw error;
    }
    throw new ObjectStorageError(
      502,
      "R2_SIGNING_FAILED",
      "Unable to prepare the file download URL right now. Verify Cloudflare R2 storage settings.",
    );
  }
}

export function closeObjectStorage(): void {
  client?.destroy();
  client = undefined;
}
