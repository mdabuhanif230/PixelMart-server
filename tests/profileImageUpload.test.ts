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

