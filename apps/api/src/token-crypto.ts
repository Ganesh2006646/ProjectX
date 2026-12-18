import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { config, parseGitHubTokenEncryptionKey } from "./config";

const TOKEN_VERSION = "v1";
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

function getEncryptionKey(): Buffer {
  return parseGitHubTokenEncryptionKey(config.githubTokenEncryptionKey);
}

export function encryptGitHubToken(plaintext: string): string {
  if (!plaintext) {
    throw new Error("GitHub access token cannot be empty");
  }
  const key = getEncryptionKey();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return [
    TOKEN_VERSION,
    iv.toString("base64url"),
    authTag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(":");
}

export function decryptGitHubToken(encoded: string): string {
  const parts = encoded.split(":");
  if (parts.length !== 4 || parts[0] !== TOKEN_VERSION) {
    throw new Error("Stored GitHub token format is invalid");
  }

  const key = getEncryptionKey();
  const iv = Buffer.from(parts[1], "base64url");
  const authTag = Buffer.from(parts[2], "base64url");
  const ciphertext = Buffer.from(parts[3], "base64url");
  if (
    iv.length !== IV_BYTES ||
    authTag.length !== AUTH_TAG_BYTES ||
    ciphertext.length === 0
  ) {
    throw new Error("Stored GitHub token payload is invalid");
  }

  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  return plaintext.toString("utf8");
}
