/**
 * PixelMart development seed.
 *   npm run seed          → wipes domain collections and rebuilds demo data
 *
 * Users are created through Better Auth (same config as the client) so
 * passwords are hashed exactly the way the app expects.
 */
import mongoose from "mongoose";
import fs from "fs";
import path from "path";
import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { connectDB, disconnectDB } from "../config/db";
import { env } from "../config/env";
import { User } from "../models/user.model";
import { Category } from "../models/category.model";
import { Product } from "../models/product.model";
import { Order } from "../models/order.model";
import { Review } from "../models/review.model";
import { SellerApplication } from "../models/sellerApplication.model";
import { recomputeProductRating } from "../modules/product/product.service";
import { PLATFORM_COMMISSION_RATE } from "../services/order.service";

const PRIVATE_DIR = path.join(process.cwd(), "private");

const img = (seed: string, w = 800, h = 600) => `https://picsum.photos/seed/${seed}/${w}/${h}`;

const daysAgo = (d: number) => new Date(Date.now() - d * 864e5);

function requiredSeedPassword(key: string): string {
  const value = process.env[key];
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

type AuthInstance = {
  api: {
    signUpEmail: (opts: { body: { name: string; email: string; password: string } }) => Promise<unknown>;
  };
};

async function ensureUser(
  auth: AuthInstance,
  profile: { name: string; email: string; password: string; image: string }
) {
  try {
    await auth.api.signUpEmail({
      body: { name: profile.name, email: profile.email, password: profile.password },
    });
  } catch {
    /* already exists */
  }
  const user = await User.findOne({ email: profile.email });
  if (!user) throw new Error(`Failed to create ${profile.email}`);
  return user;
}

async function main() {
  const adminPassword = requiredSeedPassword("SEED_ADMIN_PASSWORD");
  const sellerPassword = requiredSeedPassword("SEED_SELLER_PASSWORD");
  const buyerPassword = requiredSeedPassword("SEED_BUYER_PASSWORD");
  const adminEmail = process.env.SEED_ADMIN_EMAIL ?? "admin@example.test";

  console.log("[seed] connecting…");
  await connectDB();

  const db = mongoose.connection.db!;
  const auth = betterAuth({
    baseURL: env.betterAuthUrl,
    secret: env.betterAuthSecret,
    database: mongodbAdapter(db),
    session: { expiresIn: 60 * 60 * 24 * 7, updateAge: 60 * 60 * 24 },
    emailAndPassword: { enabled: true },
    user: {
      additionalFields: {
        role: { type: "string", defaultValue: "buyer", required: false, input: false },
        isBlocked: { type: "boolean", defaultValue: false, required: false, input: false },
        bio: { type: "string", defaultValue: "", required: false },
        phone: { type: "string", defaultValue: "", required: false },
      },
    },
  });

  /* ---------- wipe ---------- */
  console.log("[seed] clearing collections…");
  await Promise.all([
    User.deleteMany({}),
    Category.deleteMany({}),
    Product.deleteMany({}),
    Order.deleteMany({}),
    Review.deleteMany({}),
    SellerApplication.deleteMany({}),
    mongoose.connection.collection("session").deleteMany({}),
    mongoose.connection.collection("account").deleteMany({}),
  ]);

  /* ---------- users ---------- */
  console.log("[seed] creating users (Better Auth)…");
  const admin = await ensureUser(auth, {
    name: "Ayaan Rahman",
    email: adminEmail,
    password: adminPassword,
    image: img("pixelmart-admin", 200, 200),
  });
  const seller1 = await ensureUser(auth, {
    name: "Nusrat Jahan",
    email: "seller1@example.test",
    password: sellerPassword,
    image: img("pixelmart-seller1", 200, 200),
  });
  const seller2 = await ensureUser(auth, {
    name: "Tanvir Ahmed",
    email: "seller2@example.test",
    password: sellerPassword,
    image: img("pixelmart-seller2", 200, 200),
  });
  const seller3 = await ensureUser(auth, {
    name: "Sadia Islam",
    email: "seller3@example.test",
    password: sellerPassword,
    image: img("pixelmart-seller3", 200, 200),
  });
  const buyer1 = await ensureUser(auth, {
    name: "Rafiul Karim",
    email: "buyer1@example.test",
    password: buyerPassword,
    image: img("pixelmart-buyer1", 200, 200),
  });
  const buyer2 = await ensureUser(auth, {
    name: "Mehjabin Chowdhury",
    email: "buyer2@example.test",
    password: buyerPassword,
    image: img("pixelmart-buyer2", 200, 200),
  });
  const buyer3 = await ensureUser(auth, {
    name: "Imran Hossain",
    email: "buyer3@example.test",
    password: buyerPassword,
    image: img("pixelmart-buyer3", 200, 200),
  });
  const pendingBuyer = await ensureUser(auth, {
    name: "Farhana Akter",
    email: "pending-buyer@example.test",
    password: buyerPassword,
    image: img("pixelmart-buyer4", 200, 200),
  });

  admin.role = "admin";
  admin.bio = "Platform administrator at PixelMart.";
  await admin.save();
  for (const s of [seller1, seller2, seller3]) {
    s.role = "seller";
    await s.save();
  }
  buyer1.bio = "Frontend developer who ships fast.";
  await buyer1.save();

  /* ---------- categories ---------- */
  console.log("[seed] categories…");
  const categoryDefs = [
    { name: "Website Templates", slug: "website-templates", icon: "layout" },
    { name: "UI Kits", slug: "ui-kits", icon: "component" },
    { name: "Source Code", slug: "source-code", icon: "code" },
    { name: "Graphics & Illustrations", slug: "graphics", icon: "palette" },
    { name: "E-books", slug: "ebooks", icon: "book" },
    { name: "Presentation Templates", slug: "presentations", icon: "presentation" },
    { name: "Icons & Vectors", slug: "icons", icon: "sparkles" },
    { name: "Fonts", slug: "fonts", icon: "type" },
  ];
  const categories = await Category.insertMany(
    categoryDefs.map((c) => ({ ...c, description: `${c.name} for digital creators` }))
  );
  const cat = (slug: string) => categories.find((c) => c.slug === slug)!;

  /* ---------- private demo files ---------- */
  if (!fs.existsSync(PRIVATE_DIR)) fs.mkdirSync(PRIVATE_DIR, { recursive: true });
  const demoFile = (slug: string, label: string) => {
    const key = `demo-${slug}.txt`;
    fs.writeFileSync(
      path.join(PRIVATE_DIR, key),
      `PixelMart demo package — ${label}\n\nThis is a placeholder file used by the seeded demo product.\nReal sellers upload real ZIP packages through the dashboard.\n`
    );
    return key;
  };

  /* ---------- products ---------- */
  console.log("[seed] products…");
  type P = {
    name: string;
    cat: string;
    seller: typeof seller1;
    price: number;
    discount?: number;
    tags: string[];
    fileType: string;
    short: string;
    desc: string;
    status?: "pending" | "rejected" | "approved";
    sales: number;
    days: number;
  };

  const defs: P[] = [
    {
      name: "Nebula SaaS Landing Page Template",
      cat: "website-templates",
      seller: seller1,
      price: 49,
      discount: 34,
      tags: ["landing", "saas", "nextjs", "responsive"],
      fileType: "ZIP",
      short: "Conversion-focused SaaS landing page built with Next.js and Tailwind.",
      desc: "Nebula is a production-ready SaaS landing page template with 12 sections, dark mode, blog layout and a fully responsive grid. Ships with clean, documented code so you can rebrand it in under an hour.",
      sales: 148,
      days: 120,
    },
    {
      name: "Aurora Dashboard UI Kit (Figma)",
      cat: "ui-kits",
      seller: seller1,
      price: 39,
      discount: 27,
      tags: ["dashboard", "figma", "ui-kit", "charts"],
      fileType: "FIG",
      short: "120+ dashboard screens, auto-layout components and design tokens.",
      desc: "Aurora is a complete dashboard design system: light & dark themes, data tables, charts, settings flows and 120 pixel-perfect screens. Variables and components are named for handoff to developers.",
      sales: 96,
      days: 96,
    },
    {
      name: "PixelMart Boilerplate — Next.js + Stripe",
      cat: "source-code",
      seller: seller2,
      price: 79,
      discount: 59,
      tags: ["nextjs", "stripe", "boilerplate", "typescript"],
      fileType: "ZIP",
      short: "Full-stack starter with auth, payments and a modular Express API.",
      desc: "Ship your next marketplace in days. Includes Better Auth integration, Stripe checkout, role-based dashboards, MongoDB models and a modular Express backend with JWT middleware.",
      sales: 212,
      days: 150,
    },
    {
      name: "Retro Wave Illustration Pack",
      cat: "graphics",
      seller: seller3,
      price: 24,
      tags: ["illustration", "retro", "vectors", "bundle"],
      fileType: "PNG",
      short: "45 hand-drawn retro illustrations in PNG and SVG.",
      desc: "A curated pack of 45 synthwave-inspired illustrations — suns, grids, skylines and characters — exported as crisp PNGs and editable SVGs.",
      sales: 64,
      days: 60,
    },
    {
      name: "The Freelance Designer Playbook",
      cat: "ebooks",
      seller: seller2,
      price: 19,
      discount: 12,
      tags: ["ebook", "freelance", "career", "pdf"],
      fileType: "PDF",
      short: "120-page guide to pricing, pitching and retaining design clients.",
      desc: "Learn the business side of design: positioning, proposals, pricing psychology, contracts and client retention — with templates you can copy today.",
      sales: 331,
      days: 200,
    },
    {
      name: "Investor Pitch Deck System",
      cat: "presentations",
      seller: seller1,
      price: 29,
      tags: ["pitch", "keynote", "powerpoint", "startup"],
      fileType: "PPTX",
      short: "60-slide investor deck with charts, mockups and speaker notes.",
      desc: "A story-driven pitch deck used by two seed-funded startups. Includes editable charts, product mockups, financial slides and guidance notes for every slide.",
      sales: 87,
      days: 45,
    },
    {
      name: "Lineal — 320 Pixel-Perfect Icons",
      cat: "icons",
      seller: seller3,
      price: 15,
      tags: ["icons", "svg", "line", "ui"],
      fileType: "SVG",
      short: "320 consistent 24px line icons with multiple stroke weights.",
      desc: "A systematic icon family drawn on a 24px grid with 1.5 and 2px strokes. Delivered as individual SVGs plus a Figma library.",
      sales: 410,
      days: 110,
    },
    {
      name: "Grotesk Display Font Family",
      cat: "fonts",
      seller: seller2,
      price: 35,
      discount: 25,
      tags: ["font", "typography", "display", "variable"],
      fileType: "OTF",
      short: "Variable display font with 6 weights and extended language support.",
      desc: "A confident grotesk for headlines: 6 weights, variable axis, 400+ glyphs with Latin Extended and Cyrillic coverage. Web fonts included (woff2).",
      sales: 58,
      days: 75,
    },
    {
      name: "E-commerce Admin Dashboard Template",
      cat: "website-templates",
      seller: seller2,
      price: 55,
      tags: ["admin", "ecommerce", "react", "dashboard"],
      fileType: "ZIP",
      short: "Admin template with products, orders, customers and analytics views.",
      desc: "A complete admin experience for commerce teams — inventory tables, order pipelines, customer segmentation and revenue charts, all wired to mock APIs.",
      sales: 121,
      days: 88,
    },
    {
      name: "Mobile Banking App UI Kit",
      cat: "ui-kits",
      seller: seller3,
      price: 44,
      discount: 31,
      tags: ["mobile", "fintech", "ui-kit", "figma"],
      fileType: "FIG",
      short: "90 fintech screens: onboarding, transfers, cards and insights.",
      desc: "Design a banking product in a weekend. Includes biometric onboarding, card management, transfers, budgeting insights and a complete component library.",
      sales: 173,
      days: 130,
    },
    {
      name: "React Component Library Source",
      cat: "source-code",
      seller: seller1,
      price: 69,
      tags: ["react", "components", "typescript", "storybook"],
      fileType: "ZIP",
      short: "48 accessible React components with Storybook and tests.",
      desc: "A headless, accessible component library: forms, menus, dialogs, tables and charts — written in TypeScript, documented in Storybook, covered by tests.",
      sales: 92,
      days: 66,
    },
    {
      name: "Watercolor Botanical Illustrations",
      cat: "graphics",
      seller: seller3,
      price: 22,
      discount: 16,
      tags: ["watercolor", "botanical", "png", "art"],
      fileType: "PNG",
      short: "30 scanned watercolor botanical elements with transparent backgrounds.",
      desc: "Hand-painted watercolor leaves, flowers and branches scanned at 300 DPI and cleaned for transparent compositing — perfect for packaging and print.",
      sales: 47,
      days: 34,
    },
    {
      name: "Product Management Fundamentals",
      cat: "ebooks",
      seller: seller1,
      price: 21,
      tags: ["product", "ebook", "roadmap", "pdf"],
      fileType: "PDF",
      short: "From discovery to launch: a practical PM field guide.",
      desc: "Frameworks for discovery, prioritisation, roadmapping and stakeholder alignment — drawn from 40+ real product launches.",
      sales: 139,
      days: 140,
    },
    {
      name: "Quarterly Business Review Deck",
      cat: "presentations",
      seller: seller2,
      price: 26,
      discount: 18,
      tags: ["business", "qbr", "slides", "report"],
      fileType: "PPTX",
      short: "Clean QBR template with KPI tables and trend visuals.",
      desc: "Impress your stakeholders with a structured QBR: objectives, KPI scorecards, wins/misses, and next-quarter plans in a clean editable deck.",
      sales: 66,
      days: 25,
    },
    {
      name: "Gradient Mesh Backgrounds Vol. 2",
      cat: "graphics",
      seller: seller1,
      price: 12,
      tags: ["gradient", "background", "mesh", "abstract"],
      fileType: "PNG",
      short: "40 abstract mesh gradients in 4K resolution.",
      desc: "Soft, modern mesh gradients rendered in 4K — ideal for hero sections, app backgrounds and social posts.",
      sales: 289,
      days: 55,
      status: "pending",
    },
    {
      name: "Todo App Starter (Unfinished)",
      cat: "source-code",
      seller: seller3,
      price: 9,
      tags: ["todo", "starter"],
      fileType: "ZIP",
      short: "Basic todo starter kit.",
      desc: "A simple todo application starter with local state only. Submitted for review.",
      sales: 0,
      days: 5,
      status: "pending",
    },
    {
      name: "Generic Resume Template",
      cat: "presentations",
      seller: seller2,
      price: 8,
      tags: ["resume", "cv"],
      fileType: "DOCX",
      short: "Single-column resume template.",
      desc: "A plain resume template that duplicates an existing listing.",
      sales: 0,
      days: 8,
      status: "rejected",
    },
  ];

  const products = await Product.insertMany(
    defs.map((d, i) => {
      const category = cat(d.cat);
      const slug = `demo-${i + 1}`;
      return {
        name: d.name,
        seller: d.seller._id,
        category: category._id,
        categoryName: category.name,
        shortDescription: d.short,
        description: d.desc,
        thumbnail: img(slug, 800, 600),
        previews: [img(`${slug}-b`, 800, 450), img(`${slug}-c`, 800, 450)],
        fileKey: demoFile(slug, d.name),
        fileName: `${d.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.${d.fileType.toLowerCase()}`,
        price: d.price,
        discountPrice: d.discount ?? null,
        tags: d.tags,
        fileType: d.fileType,
        fileSize: `${(2 + (i % 9))}.${i % 10} MB`,
        status: d.status ?? "approved",
        rejectionReason: d.status === "rejected" ? "Duplicates an existing marketplace listing." : "",
        totalSales: d.sales,
        sellerName: d.seller.name,
        createdAt: daysAgo(d.days),
        updatedAt: daysAgo(Math.max(1, d.days - 10)),
      };
    })
  );

  /* ---------- orders (spread over 6 months for charts) ---------- */
  console.log("[seed] orders…");
  const approved = products.filter((p) => p.status === "approved");
  const orderDefs: Array<{ buyer: typeof buyer1; picks: Array<[number, number]>; days: number; status?: "pending" | "failed" }> = [
    { buyer: buyer1, picks: [[0, 1], [2, 1]], days: 130 },
    { buyer: buyer2, picks: [[4, 1], [6, 2]], days: 110 },
    { buyer: buyer3, picks: [[1, 1]], days: 82 },
    { buyer: buyer1, picks: [[8, 1], [11, 1]], days: 64 },
    { buyer: buyer2, picks: [[9, 1], [13, 1]], days: 41 },
    { buyer: buyer3, picks: [[3, 1], [7, 1]], days: 27 },
    { buyer: buyer1, picks: [[5, 1]], days: 12 },
    { buyer: buyer2, picks: [[10, 1], [12, 1]], days: 3 },
    { buyer: buyer3, picks: [[0, 1]], days: 1, status: "pending" },
    { buyer: buyer1, picks: [[2, 1]], days: 2, status: "failed" },
  ];

  const orders = [];
  let orderSeq = 0;
  for (const def of orderDefs) {
    const items = def.picks.map(([idx, qty]) => {
      const p = approved[idx % approved.length];
      const effective = p.discountPrice && p.discountPrice > 0 ? p.discountPrice : p.price;
      const gross = Math.round(effective * qty * 100) / 100;
      const commission = Math.round(gross * PLATFORM_COMMISSION_RATE * 100) / 100;
      return {
        product: p._id,
        seller: p.seller,
        title: p.name,
        thumbnail: p.thumbnail,
        price: p.price,
        discountPrice: p.discountPrice ?? null,
        quantity: qty,
        gross,
        commission,
        net: Math.round((gross - commission) * 100) / 100,
      };
    });
    const total = Math.round(items.reduce((s, i) => s + i.gross, 0) * 100) / 100;
    const subtotal = Math.round(items.reduce((s, i) => s + i.price * i.quantity, 0) * 100) / 100;
    orderSeq += 1;

    const paid = !def.status || def.status === "pending";
    const order = await Order.create({
      buyer: def.buyer._id,
      items,
      subtotal,
      discount: Math.max(0, Math.round((subtotal - total) * 100) / 100),
      total,
      currency: "usd",
      status: def.status === "pending" ? "pending" : def.status === "failed" ? "failed" : "paid",
      orderNumber: `PM-SEED${String(orderSeq).padStart(4, "0")}`,
      payment: {
        gateway: "stripe",
        paymentIntentId: `pi_seed_${orderSeq}_${Date.now().toString(36)}`,
        transactionId: `pi_seed_${orderSeq}`,
        status: def.status === "failed" ? "failed" : paid ? "paid" : "unpaid",
        paidAt: paid ? daysAgo(def.days) : null,
        cardBrand: "visa",
        last4: "4242",
      },
      createdAt: daysAgo(def.days),
      updatedAt: daysAgo(def.days),
    });
    orders.push(order);
  }

  /* ---------- reviews (from buyers who actually paid) ---------- */
  console.log("[seed] reviews…");
  const paidOrders = orders.filter((o) => o.status === "paid");
  const reviewDefs: Array<{ orderIdx: number; itemIdx: number; rating: number; comment: string; days: number }> = [
    { orderIdx: 0, itemIdx: 0, rating: 5, comment: "Exactly what our launch needed — the sections dropped straight into our stack.", days: 118 },
    { orderIdx: 0, itemIdx: 1, rating: 5, comment: "The component quality is outstanding and the docs are genuinely useful.", days: 117 },
    { orderIdx: 1, itemIdx: 0, rating: 4, comment: "Beautiful ebook, practical templates. Wanted a couple more case studies.", days: 100 },
    { orderIdx: 1, itemIdx: 1, rating: 5, comment: "Icon consistency is perfect for our design system. Great value.", days: 99 },
    { orderIdx: 2, itemIdx: 0, rating: 5, comment: "Saved us at least two weeks of dashboard design work.", days: 78 },
    { orderIdx: 3, itemIdx: 0, rating: 4, comment: "Solid admin template. A few charts needed tweaking but support replied fast.", days: 60 },
    { orderIdx: 4, itemIdx: 0, rating: 5, comment: "The banking flows are thoughtful — onboarding alone was worth the price.", days: 38 },
    { orderIdx: 5, itemIdx: 1, rating: 5, comment: "Font renders beautifully at display sizes. Web fonts worked first try.", days: 24 },
    { orderIdx: 6, itemIdx: 0, rating: 4, comment: "Clear storytelling structure. Used it for our seed deck.", days: 10 },
    { orderIdx: 7, itemIdx: 1, rating: 5, comment: "Watercolor assets are gorgeous and the cutouts are clean.", days: 2 },
  ];

  for (const rd of reviewDefs) {
    const order = paidOrders[rd.orderIdx];
    if (!order) continue;
    const item = order.items[rd.itemIdx];
    if (!item) continue;
    const buyer = await User.findById(order.buyer);
    if (!buyer) continue;
    await Review.create({
      product: item.product,
      reviewer: buyer._id,
      rating: rd.rating,
      comment: rd.comment,
      reviewerName: buyer.name,
      productName: item.title,
      createdAt: daysAgo(rd.days),
      updatedAt: daysAgo(rd.days),
    });
  }

  /* ---------- seller applications ---------- */
  console.log("[seed] seller applications…");
  await SellerApplication.insertMany([
    {
      user: pendingBuyer._id,
      storeName: "Farhana's UI Studio",
      storeDescription: "I design calm, accessible interfaces for fintech and health products and want to share my kits with the world.",
      contactPhone: "+8801799887766",
      website: "https://farhana.design",
      status: "pending",
      createdAt: daysAgo(2),
    },
    {
      user: buyer3._id,
      storeName: "Imran Code Works",
      storeDescription: "Full-stack developer packaging production-grade starters and utilities for indie hackers.",
      contactPhone: "+8801611223344",
      status: "rejected",
      reviewNote: "Portfolio link does not show original work yet — please reapply with samples.",
      reviewedBy: admin._id,
      reviewedAt: daysAgo(4),
      createdAt: daysAgo(9),
    },
    {
      user: seller1._id,
      storeName: "Nebula Studio",
      storeDescription: "Template studio crafting high-converting landing pages and dashboard systems since 2021.",
      contactPhone: "+8801555667788",
      website: "https://nebula.studio",
      status: "approved",
      reviewedBy: admin._id,
      reviewedAt: daysAgo(120),
      createdAt: daysAgo(122),
    },
  ]);

  /* ---------- recompute denormalized ratings ---------- */
  console.log("[seed] recomputing ratings…");
  for (const p of products) await recomputeProductRating(p._id);

  /* ---------- summary ---------- */
  const counts = {
    users: await User.countDocuments(),
    categories: await Category.countDocuments(),
    products: await Product.countDocuments(),
    orders: await Order.countDocuments(),
    reviews: await Review.countDocuments(),
    applications: await SellerApplication.countDocuments(),
  };
  console.log("[seed] done ✅", counts);
  console.log("[seed] Demo accounts initialized. See the server README for development credentials.");

  await disconnectDB();
}

main().catch(async (error) => {
  console.error("[seed] failed:", error);
  await disconnectDB();
  process.exit(1);
});
