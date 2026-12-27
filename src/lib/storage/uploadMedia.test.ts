/** @jest-environment node */
const put = jest.fn(async () => undefined);
const remove = jest.fn(async () => undefined);
const waitUntil = jest.fn();

jest.mock("../../env.mjs", () => ({
  env: {
    NEXT_PUBLIC_S3_BUCKET: "bucket",
    R2_MEDIA_PROXY_URL: "https://media.example.com",
    R2_MEDIA_PROXY_SECRET: "test-secret-test-secret",
  },
}));
jest.mock("aws4fetch", () => ({ AwsClient: jest.fn() }));
jest.mock("nanoid", () => ({ nanoid: () => "abc" }));
jest.mock("../auth/require-admin", () => ({
  requireAdminActionUser: jest.fn(),
}));
jest.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: async () => ({
    env: { MEDIA_BUCKET: { put, delete: remove } },
    ctx: { waitUntil },
  }),
}));

import { deleteObjects } from "@/lib/s3";
import { uploadMediaToR2 } from "./uploadMedia";

const upload = (extension = "png") =>
  uploadMediaToR2(Buffer.from([1]), `image/${extension}`, extension, "upload", {
    auth: "trusted-server",
  });

describe("uploadMediaToR2 image copies", () => {
  const realFetch = global.fetch;
  const fetchMock = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    global.fetch = fetchMock as unknown as typeof fetch;
  });
  afterAll(() => {
    global.fetch = realFetch;
  });

  it("requests copies in the background after saving the original", async () => {
    // Never resolves: the upload must not wait for the copies.
    fetchMock.mockReturnValue(new Promise(() => undefined));
    await expect(upload()).resolves.toBe("uploads/upload-abc.png");
    expect(put).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://media.example.com/variants?key=uploads%2Fupload-abc.png",
    );
    expect(waitUntil).toHaveBeenCalledTimes(1);
  });

  it("keeps the upload successful when copies fail", async () => {
    fetchMock.mockRejectedValue(new Error("down"));
    await expect(upload()).resolves.toBe("uploads/upload-abc.png");
    await expect(waitUntil.mock.calls[0][0]).resolves.toBeUndefined();
  });

  it("does not request copies for SVG", async () => {
    await upload("svg");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("deletes the copies together with the original", async () => {
    await deleteObjects({
      keys: ["uploads/upload-abc.png", "uploads/staging/x.png"],
      auth: "trusted-server",
    });
    expect(remove).toHaveBeenCalledWith([
      "uploads/upload-abc.png",
      "variants/v1/w400/uploads/upload-abc.png.webp",
      "variants/v1/w800/uploads/upload-abc.png.webp",
      "variants/v1/w1600/uploads/upload-abc.png.webp",
      "uploads/staging/x.png",
    ]);
  });
});
