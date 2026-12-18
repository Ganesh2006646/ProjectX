import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyGitHubSignature } from "./github-signature";

describe("GitHub webhook signatures", () => {
  it("accepts a valid GitHub webhook signature", () => {
    const body = Buffer.from('{"action":"opened"}');
    const secret = "test-webhook-secret";
    const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

    expect(verifyGitHubSignature(body, signature, secret)).toBe(true);
  });

  it("rejects missing, malformed, and incorrect signatures", () => {
    const body = Buffer.from('{"action":"opened"}');

    expect(verifyGitHubSignature(body, undefined, "secret")).toBe(false);
    expect(verifyGitHubSignature(body, "sha256=bad", "secret")).toBe(false);
    expect(
      verifyGitHubSignature(body, `sha256=${"0".repeat(64)}`, "secret"),
    ).toBe(false);
  });
});
