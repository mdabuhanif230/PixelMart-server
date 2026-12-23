import { Router, Request, Response } from "express";
import { z } from "zod";
import { Product } from "../../models/product.model";
import { Order } from "../../models/order.model";
import { ApiError } from "../../utils/ApiError";
import { catchAsync } from "../../utils/catchAsync";
import { env } from "../../config/env";
import { attachOptionalUser } from "../../middleware/verifyToken";

export const aiRouter = Router();

const schema = z.object({
  query: z.string().min(2, "Tell us what you are looking for.").max(400),
  limit: z.coerce.number().int().min(1).max(8).optional().default(6),
});

const forYouSchema = z.object({
  limit: z.coerce.number().int().min(1).max(8).optional().default(4),
});

interface CatalogEntry {
  id: string;
  name: string;
  category: string;
  seller: string;
  price: number;
  discountPrice: number | null;
  tags: string[];
  fileType: string;
  rating: number;
  sales: number;
  shortDescription: string;
}

async function loadCatalog(): Promise<CatalogEntry[]> {
  const products = await Product.find({ status: "approved" })
    .sort({ totalSales: -1, createdAt: -1 })
    .limit(80)
    .select("name categoryName sellerName price discountPrice tags fileType ratingAvg totalSales shortDescription")
    .lean();

  return products.map((p) => ({
    id: String(p._id),
    name: p.name,
    category: p.categoryName,
    seller: p.sellerName,
    price: p.price,
    discountPrice: p.discountPrice ?? null,
    tags: p.tags ?? [],
    fileType: p.fileType,
    rating: p.ratingAvg ?? 0,
    sales: p.totalSales ?? 0,
    shortDescription: (p.shortDescription ?? "").slice(0, 160),
  }));
}

/** Deterministic relevance scoring — also the graceful fallback when the AI API is unavailable. */
function localScore(catalog: CatalogEntry[], query: string, limit: number) {
  const tokens = query.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1);
  const scored = catalog.map((item) => {
    const haystack = `${item.name} ${item.category} ${item.seller} ${item.tags.join(" ")} ${item.fileType} ${item.shortDescription}`.toLowerCase();
    let score = 0;
    for (const token of tokens) {
      if (item.name.toLowerCase().includes(token)) score += 5;
      if (item.category.toLowerCase().includes(token)) score += 3;
      if (item.tags.some((t) => t.toLowerCase().includes(token))) score += 3;
      if (haystack.includes(token)) score += 1;
    }
    score += item.rating * 0.5 + Math.min(item.sales, 50) * 0.05;
    return { item, score };
  });

  const matches = scored.filter((s) => s.score > 1).sort((a, b) => b.score - a.score);
  return (matches.length ? matches : scored.sort((a, b) => b.score - a.score)).slice(0, limit).map((s) => s.item.id);
}

async function askAI(catalog: CatalogEntry[], query: string, limit: number) {
  if (!env.aiApiKey) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);

  try {
    const response = await fetch(`${env.aiBaseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.aiApiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: env.aiModel,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "You are the product recommendation engine of PixelMart, a digital product marketplace. " +
              "Given the buyer query and the catalog JSON, pick the best matching products. " +
              'Reply ONLY with JSON: {"ids": ["<id>", ...], "reason": "<one short sentence>"}. ' +
              `Return at most ${limit} ids, ordered best-first. Only use ids present in the catalog.`,
          },
          {
            role: "user",
            content: `QUERY: ${query}\n\nCATALOG:\n${JSON.stringify(catalog)}`,
          },
        ],
      }),
    });

    if (!response.ok) throw new Error(`AI API responded with ${response.status}`);
    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const content = data.choices?.[0]?.message?.content ?? "";

    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error("AI returned an unparseable response");
    const parsed = JSON.parse(jsonMatch[0]) as { ids?: unknown; reason?: unknown };

    const validIds = Array.isArray(parsed.ids)
      ? (parsed.ids as unknown[]).map(String).filter((id) => catalog.some((c) => c.id === id)).slice(0, limit)
      : [];

    return {
      ids: validIds,
      reason: typeof parsed.reason === "string" ? parsed.reason : "Matched to your query.",
    };
  } catch (error) {
    console.warn("[ai] Falling back to local ranking:", (error as Error).message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * POST /api/ai/recommend — AI-powered product recommendations.
 * The AI API key stays on the server; failures degrade to a local
 * relevance engine so the feature never hard-errors for the user.
 */
aiRouter.post(
  "/recommend",
  attachOptionalUser,
  catchAsync(async (req: Request, res: Response) => {
    const { query, limit } = schema.parse(req.body);
    const catalog = await loadCatalog();

    if (!catalog.length) {
      throw ApiError.notFound("No products are available yet.");
    }

    const aiResult = await askAI(catalog, query, limit);
    const ids = aiResult?.ids?.length ? aiResult.ids : localScore(catalog, query, limit);

    const products = await Product.find({ _id: { $in: ids }, status: "approved" })
      .select("-fileKey -rejectionReason -description")
      .lean();

    // keep AI ordering
    const ordered = ids
      .map((id) => products.find((p) => String(p._id) === id))
      .filter(Boolean) as typeof products;

    res.json({
      success: true,
      source: aiResult?.ids?.length ? "ai" : "local",
      reason: aiResult?.ids?.length
        ? aiResult.reason
        : env.aiApiKey
          ? "AI service was unavailable, so results were ranked locally."
          : "No AI key configured — results ranked by relevance engine.",
      query,
      products: ordered,
    });
  })
);

/** GET /api/ai/status — lets the client show whether the AI engine is live */
aiRouter.get(
  "/status",
  catchAsync(async (_req: Request, res: Response) => {
    res.json({ success: true, aiConfigured: Boolean(env.aiApiKey), model: env.aiApiKey ? env.aiModel : null });
  })
);

/**
 * GET /api/ai/for-you — personalize recommendations from saved and purchased products.
 * Guests and new users receive a popular-products starter feed.
 */
aiRouter.get(
  "/for-you",
  attachOptionalUser,
  catchAsync(async (req: Request, res: Response) => {
    const { limit } = forYouSchema.parse(req.query);
    const buyerId = req.user?._id;
    const paidOrders = buyerId
      ? await Order.find({ buyer: buyerId, status: "paid" })
          .sort({ createdAt: -1 })
          .limit(30)
          .select("items.product")
          .lean()
      : [];
    const purchasedIds = paidOrders.flatMap((order) => order.items.map((item) => String(item.product)));
    const savedIds = req.user?.wishlist ?? [];
    const signalIds = [...new Set([...savedIds.map((id) => String(id)), ...purchasedIds])];

    const [signals, candidates] = await Promise.all([
      signalIds.length
        ? Product.find({ _id: { $in: signalIds }, status: "approved" })
            .select("categoryName tags")
            .lean()
        : Promise.resolve([]),
      Product.find({
        status: "approved",
        ...(signalIds.length ? { _id: { $nin: signalIds } } : {}),
        ...(buyerId ? { seller: { $ne: buyerId } } : {}),
      })
        .sort({ totalSales: -1, ratingAvg: -1, createdAt: -1 })
        .limit(80)
        .select("-fileKey -rejectionReason -description")
        .lean(),
    ]);

    const categoryWeights = new Map<string, number>();
    const tagWeights = new Map<string, number>();
    for (const product of signals) {
      const weight = savedIds.some((id) => String(id) === String(product._id)) ? 3 : 2;
      const category = product.categoryName?.trim().toLowerCase();
      if (category) categoryWeights.set(category, (categoryWeights.get(category) ?? 0) + weight);
      for (const tag of product.tags ?? []) {
        const normalizedTag = tag.trim().toLowerCase();
        if (normalizedTag) tagWeights.set(normalizedTag, (tagWeights.get(normalizedTag) ?? 0) + weight);
      }
    }

    const personalized = candidates
      .map((product) => {
        const categoryScore = categoryWeights.get(product.categoryName?.trim().toLowerCase()) ?? 0;
        const tagScore = (product.tags ?? []).reduce(
          (total, tag) => total + (tagWeights.get(tag.trim().toLowerCase()) ?? 0),
          0
        );
        const interestScore = categoryScore * 4 + tagScore * 2;
        return {
          product,
          interestScore,
          score: interestScore + (product.ratingAvg ?? 0) * 0.25 + Math.min(product.totalSales ?? 0, 40) * 0.03,
        };
      })
      .filter((entry) => entry.interestScore > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    const hasPersonalizedMatches = personalized.length > 0;
    const products = hasPersonalizedMatches
      ? personalized.map(({ product }) => product)
      : candidates.slice(0, limit);
    const interests = [...categoryWeights.keys()].slice(0, 2);

    res.json({
      success: true,
      source: hasPersonalizedMatches ? "personalized" : "popular",
      reason: hasPersonalizedMatches
        ? `Matched to your saved products and purchases${interests.length ? ` in ${interests.join(" and ")}` : ""}.`
        : signalIds.length
          ? "No close matches yet — here are popular picks to explore."
          : "Save a few products or make a purchase to build your personal picks.",
      products,
    });
  })
);
