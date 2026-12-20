import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { User } from "../src/models/user.model";
import { signToken } from "../src/middleware/verifyToken";

const app = createApp();
let adminToken = "";
let buyerToken = "";

beforeEach(async () => {
  await User.deleteMany({});
  const admin = await User.create({ name: "Admin", email: "admin@test.dev", role: "admin" });
  const buyer = await User.create({ name: "Buyer", email: "buyer@test.dev", role: "buyer" });
  adminToken = signToken({ sub: String(admin._id), email: admin.email, role: admin.role, name: admin.name });
  buyerToken = signToken({ sub: String(buyer._id), email: buyer.email, role: buyer.role, name: buyer.name });
});

describe("authentication & RBAC", () => {
  it("rejects a request without a token", async () => {
    const res = await request(app).get("/api/admin/users");
    expect(res.status).toBe(401);
    expect(res.body.message).toMatch(/log in/i);
  });

  it("rejects a forged/invalid token", async () => {
    const res = await request(app).get("/api/admin/users").set("Authorization", "Bearer not-a-jwt");
    expect(res.status).toBe(401);
  });

  it("forbids a buyer from the admin user list", async () => {
    const res = await request(app).get("/api/admin/users").set("Authorization", `Bearer ${buyerToken}`);
    expect(res.status).toBe(403);
  });

  it("allows an admin to list users", async () => {
    const res = await request(app).get("/api/admin/users").set("Authorization", `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.users).toHaveLength(2);
  });

  it("blocks access immediately when a user is blocked in the DB", async () => {
    const buyer = await User.findOne({ email: "buyer@test.dev" });
    buyer!.isBlocked = true;
    await buyer!.save();

    const res = await request(app).get("/api/me").set("Authorization", `Bearer ${buyerToken}`);
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/blocked/i);
  });

  it("rejects a token whose user no longer exists", async () => {
    await User.deleteMany({ email: "buyer@test.dev" });
    const res = await request(app).get("/api/me").set("Authorization", `Bearer ${buyerToken}`);
    expect(res.status).toBe(401);
  });
});
