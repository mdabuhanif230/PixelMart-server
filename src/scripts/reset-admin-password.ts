import mongoose from "mongoose";
import { hashPassword } from "better-auth/crypto";
import { connectDB, disconnectDB } from "../config/db";

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? "admin@example.test";

function readSecret(prompt: string): Promise<string> {
  const input = process.stdin;
  if (!input.isTTY || typeof input.setRawMode !== "function") {
    throw new Error("Run this command from an interactive terminal.");
  }

  input.setEncoding("utf8");
  input.setRawMode(true);
  input.resume();
  process.stdout.write(prompt);

  return new Promise((resolve, reject) => {
    let value = "";

    const finish = (error?: Error) => {
      input.off("data", onData);
      input.setRawMode(false);
      input.pause();
      process.stdout.write("\n");
      if (error) reject(error);
      else resolve(value);
    };

    const onData = (chunk: string | Buffer) => {
      for (const character of chunk.toString()) {
        if (character === "\u0003" || character === "\u0004") {
          finish(new Error("Password reset cancelled."));
          return;
        }
        if (character === "\r" || character === "\n") {
          finish();
          return;
        }
        if (character === "\u007f" || character === "\b") {
          value = Array.from(value).slice(0, -1).join("");
          process.stdout.write("\b \b");
          continue;
        }
        if (character >= " ") {
          value += character;
          process.stdout.write("*");
        }
      }
    };

    input.on("data", onData);
  });
}

async function main() {
  const password = await readSecret("New admin password: ");
  const confirmation = await readSecret("Confirm new admin password: ");

  if (password !== confirmation) throw new Error("Passwords do not match.");
  if (!/^(?=.*[a-z])(?=.*[A-Z]).{6,}$/.test(password)) {
    throw new Error("Password must have uppercase and lowercase letters and at least 6 characters.");
  }

  await connectDB();

  const userCollection = mongoose.connection.collection("user");
  const admin = await userCollection.findOne(
    { email: ADMIN_EMAIL },
    { projection: { _id: 1, role: 1 } }
  );
  if (!admin || String(admin.role).toLowerCase() !== "admin") {
    throw new Error(`Admin account ${ADMIN_EMAIL} was not found.`);
  }

  const userId = String(admin._id);
  const accountCollection = mongoose.connection.collection("account");
  const credentialAccount = await accountCollection.findOne({
    userId,
    accountId: userId,
    providerId: "credential",
  });
  if (!credentialAccount) throw new Error("This admin account has no email/password credential to reset.");

  const passwordHash = await hashPassword(password);
  const result = await accountCollection.updateOne(
    { _id: credentialAccount._id },
    { $set: { password: passwordHash, updatedAt: new Date() } }
  );
  if (result.matchedCount !== 1) throw new Error("Could not update the admin credential.");

  const roleResult = await userCollection.updateOne({ _id: admin._id }, { $set: { role: "admin" } });
  if (roleResult.matchedCount !== 1) throw new Error("Could not normalize the admin role.");

  await mongoose.connection.collection("session").deleteMany({ userId });
  console.log(`Password reset for ${ADMIN_EMAIL}. Sign in with the new password.`);
}

main()
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "Unexpected error.";
    console.error("[admin-reset] failed:", message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDB();
  });
