import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import request from "supertest";
import { createApp } from "../src/app";
import { User } from "../src/models/user.model";
import { signToken } from "../src/middleware/verifyToken";
import { UPLOADS_DIR } from "../src/middleware/upload";

const app = createApp();
const email = "profile-photo@test.dev";
const imageBytes = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=",
  "base64"
);
let buyerToken = "";
let uploadedPath: string | null = null;

beforeEach(async () => {
  await User.deleteMany({ email });
  const buyer = await User.create({ name: "Photo Buyer", email, role: "buyer" });
  buyerToken = signToken({
    sub: String(buyer._id),
    email: buyer.email,
    role: buyer.role,
    name: buyer.name,
  });
});

afterEach(() => {
  if (uploadedPath && fs.existsSync(uploadedPath)) fs.unlinkSync(uploadedPath);
  uploadedPath = null;
});

describe("profile image upload", () => {
  it("requires authentication before accepting an image", async () => {
    const response = await request(app)
      .post("/api/upload/image")
      .attach("image", imageBytes, { filename: "avatar.png", contentType: "image/png" });

    expect(response.status).toBe(401);
  });

  it("stores an authenticated user's image and returns its public path", async () => {
    const response = await request(app)
      .post("/api/upload/image")
      .set("Authorization", `Bearer ${buyerToken}`)
      .attach("image", imageBytes, { filename: "avatar.png", contentType: "image/png" });

    expect(response.status).toBe(201);
    expect(response.body.success).toBe(true);
    expect(response.body.image).toMatch(/^\/uploads\/\d+-\d+-avatar\.png$/);

    uploadedPath = path.join(UPLOADS_DIR, path.basename(response.body.image));
    expect(fs.existsSync(uploadedPath)).toBe(true);
  });
});
