import { afterEach, describe, expect, it, vi } from "vitest";
import {
  connectGoogle,
  contentHash,
  GoogleDriveHttpError,
  GoogleReconnectRequiredError,
  listDriveSnapshots,
} from "./google";

import { emptyData, parseBackup } from "../domain/data";

describe("Google Drive HTTP diagnostics", () => {
  it("keeps only the status for a denied Drive request", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 403 }));
    await expect(
      listDriveSnapshots("private-token", fetcher),
    ).rejects.toMatchObject({
      name: "Error",
      status: 403,
    } satisfies Partial<GoogleDriveHttpError>);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("keeps expired access distinct from other HTTP errors", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 401 }));
    await expect(
      listDriveSnapshots("private-token", fetcher),
    ).rejects.toBeInstanceOf(GoogleReconnectRequiredError);
  });
});

it("preserva o hash do documento v8 ao normalizar e restaurar um backup", async () => {
  const data = emptyData();
  data.hydrationQuickAmounts = [350, 400, 600];
  const restored = parseBackup(JSON.parse(JSON.stringify(data)));
  expect(await contentHash(restored)).toBe(await contentHash(data));
});

describe("Google authorization diagnostics", () => {
  type CodeOptions = Parameters<
    NonNullable<typeof window.google>["accounts"]["oauth2"]["initCodeClient"]
  >[0];

  function mockGoogle(reply: (options: CodeOptions) => void) {
    vi.stubGlobal("google", {
      accounts: {
        oauth2: {
          initCodeClient: (options: CodeOptions) => ({
            requestCode: () => reply(options),
          }),
        },
      },
    });
  }

  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["popup_failed_to_open", "popup_failed_to_open"],
    ["popup_closed", "popup_closed"],
    ["private-provider-detail", "popup_unknown"],
  ])(
    "classifies popup failure %s before the backend call",
    async (type, reason) => {
      mockGoogle((options) => options.error_callback({ type }));
      const fetcher = vi.fn();
      vi.stubGlobal("fetch", fetcher);
      await expect(connectGoogle("test-client")).rejects.toMatchObject({
        reason,
      });
      expect(fetcher).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["access_denied", "oauth_access_denied"],
    ["interaction_required", "oauth_interaction_required"],
    ["unrecognized-provider-detail", "oauth_error"],
    [undefined, "oauth_missing_code"],
  ])("classifies an OAuth response without a code", async (error, reason) => {
    mockGoogle((options) => options.callback({ error }));
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    await expect(connectGoogle("test-client")).rejects.toMatchObject({
      reason,
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("keeps the status of a rejected authorization exchange", async () => {
    mockGoogle((options) => options.callback({ code: "synthetic" }));
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(null, { status: 409 })),
    );
    await expect(connectGoogle("test-client")).rejects.toMatchObject({
      reason: "auth_http_failed",
      status: 409,
    });
  });

  it("distinguishes network errors and invalid exchange responses", async () => {
    mockGoogle((options) => options.callback({ code: "synthetic" }));
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("private network detail"))
      .mockResolvedValueOnce(new Response("invalid", { status: 200 }));
    vi.stubGlobal("fetch", fetcher);
    await expect(connectGoogle("test-client")).rejects.toMatchObject({
      reason: "auth_network_failed",
    });
    await expect(connectGoogle("test-client")).rejects.toMatchObject({
      reason: "auth_response_invalid",
      status: 200,
    });
  });
});
