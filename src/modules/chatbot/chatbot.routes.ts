import { Router, Request, Response } from "express";
import { z } from "zod";
import { Product } from "../../models/product.model";
import { env } from "../../config/env";
import { catchAsync } from "../../utils/catchAsync";

export const chatbotRouter = Router();

/**
 * Customer-facing AI chatbot for PixelMart.
 * The Gemini key stays on the server; the browser only ever talks to this
 * Express route. Failures degrade to a friendly canned reply so the widget
 * never throws at the user.
 */

const chatSchema = z.object({
  message: z.string().trim().min(1, "Please type a message.").max(2000, "Message is too long."),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(4000),
      })
    )
    .max(20)
    .optional()
    .default([]),
});

interface CatalogEntry {
  id: string;
  name: string;
  category: string;
  price: number;
  discountPrice: number | null;
  rating: number;
  sales: number;
  tags: string[];
  fileType: string;
  description: string;
}

/** A compact slice of the live catalogue so answers are grounded in real products. */
async function loadCatalog(): Promise<CatalogEntry[]> {
  try {
    const products = await Product.find({ status: "approved" })
      .sort({ totalSales: -1, createdAt: -1 })
      .limit(24)
      .select("name categoryName price discountPrice tags fileType ratingAvg totalSales shortDescription")
      .lean();

    return products.map((p) => ({
      id: String(p._id),
      name: p.name,
      category: p.categoryName,
      price: p.price,
      discountPrice: p.discountPrice ?? null,
      rating: p.ratingAvg ?? 0,
      sales: p.totalSales ?? 0,
      tags: p.tags ?? [],
      fileType: p.fileType,
      description: (p.shortDescription ?? "").slice(0, 140),
    }));
  } catch (error) {
    console.warn("[chatbot] Could not load product catalog:", (error as Error).message);
    return [];
  }
}

function systemPrompt(catalog: CatalogEntry[]): string {
  return (
    "You are 'Pixel Assistant', the friendly support and shopping assistant for PixelMart, " +
    "a marketplace where creators sell digital products (website templates, UI kits, source code, " +
    "graphics, e-books, presentation templates, icons and fonts).\n\n" +
    "Rules:\n" +
    "- Be warm, concise and helpful. Use short paragraphs and simple '- ' bullet lists. No markdown headings.\n" +
    "- Answer general questions normally. For product or shopping questions, use ONLY the LIVE CATALOG below.\n" +
    "- Recommend real products by their exact name and price from the catalog. When you mention one, include its link: /products/<id>\n" +
    "- Never invent products, prices, discounts or links. If nothing matches, suggest browsing /explore.\n" +
    "- Buying flow: browse Explore, open a product, checkout with Stripe (test card 4242 4242 4242 4242), then download from My Purchases.\n" +
    "- Sellers can apply via Become a Seller; approved sellers add products in their dashboard.\n" +
    "- Keep replies under ~150 words unless the user asks for detail. Reply in the same language as the user.\n\n" +
    `LIVE CATALOG (${catalog.length} products):\n${JSON.stringify(catalog)}`
  );
}

type GeminiContent = { role: "user" | "model"; parts: Array<{ text: string }> };

/** Normalize chat history into Gemini's alternating user/model turns. */
function buildContents(
  history: Array<{ role: "user" | "assistant"; content: string }>,
  message: string
): GeminiContent[] {
  const turns: GeminiContent[] = [
    ...history.slice(-12).map((m) => ({
      role: (m.role === "assistant" ? "model" : "user") as "user" | "model",
      parts: [{ text: m.content.slice(0, 4000) }],
    })),
    { role: "user" as const, parts: [{ text: message }] },
  ];

  const merged: GeminiContent[] = [];
  for (const turn of turns) {
    const previous = merged[merged.length - 1];
    if (previous && previous.role === turn.role) previous.parts.push(...turn.parts);
    else merged.push({ role: turn.role, parts: [...turn.parts] });
  }
  while (merged.length && merged[0].role !== "user") merged.shift();
  return merged.slice(-12);
}

async function askGemini(
  catalog: CatalogEntry[],
  message: string,
  history: Array<{ role: "user" | "assistant"; content: string }>
): Promise<string | null> {
  if (!env.geminiApiKey) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);

  try {
    const url = `${env.geminiBaseUrl.replace(/\/$/, "")}/models/${encodeURIComponent(
      env.geminiModel
    )}:generateContent?key=${encodeURIComponent(env.geminiApiKey)}`;

    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt(catalog) }] },
        contents: buildContents(history, message),
        generationConfig: { temperature: 0.7, topP: 0.9, maxOutputTokens: 700 },
      }),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(`Gemini responded ${response.status}: ${detail.slice(0, 200)}`);
    }

    const data = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const reply = (data.candidates?.[0]?.content?.parts ?? [])
      .map((part) => part.text ?? "")
      .join("")
      .trim();

    if (!reply) throw new Error("Gemini returned an empty reply");
    return reply;
  } catch (error) {
    console.warn("[chatbot] Falling back — Gemini unavailable:", (error as Error).message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Honest, useful responses when no API key is configured or Gemini is down. */
function fallbackReply(message: string): string {
  const q = message.toLowerCase();
  if (/^(hi|hello|hey|assalam|salam|yo)\b/.test(q)) {
    return "Hello! I'm Pixel Assistant 👋 I can help you find digital products, explain pricing and checkout, or point you to your downloads. What are you looking for?";
  }
  if (/download|my purchas|order|license/.test(q)) {
    return "Once a purchase is complete, your files are available under **My Purchases** in your buyer dashboard — open a product there and use the Download button. Downloads are restricted to paid orders for your account.";
  }
  if (/pay|stripe|card|checkout|refund/.test(q)) {
    return "Checkout is handled securely by Stripe. In test mode you can use card 4242 4242 4242 4242 with any future expiry and any CVC. Payments are verified by our server before an order is confirmed.";
  }
  if (/sell|seller|become|upload/.test(q)) {
    return "Creators can apply through **Become a Seller**. Once approved, use the seller dashboard to add products (multiple files, up to 20 MB each). New products are reviewed before going live, and sellers keep 90% of each sale.";
  }
  if (/product|template|ui kit|price|recommend|icon|font|ebook|design/.test(q)) {
    return "You can explore the full catalogue on the **Explore** page, with filters for category, price, rating and file type. Describe what you need in the AI recommendation box on the home page and I'll match it to real products. My live AI service is briefly unavailable, so please try again in a moment.";
  }
  return "Sorry — my AI service is temporarily unavailable. Please try again shortly. In the meantime, Explore has the full catalogue, and the home page has an AI recommendation tool. I'm happy to help as soon as I'm back online!";
}

/** POST /api/chatbot/chat — send a message, get a grounded Gemini reply. */
chatbotRouter.post(
  "/chat",
  catchAsync(async (req: Request, res: Response) => {
    const { message, history } = chatSchema.parse(req.body);
    const catalog = await loadCatalog();
    const reply = await askGemini(catalog, message, history);

    res.json({
      success: true,
      reply: reply ?? fallbackReply(message),
      source: reply ? "gemini" : "fallback",
      model: reply ? env.geminiModel : null,
      catalogSize: catalog.length,
    });
  })
);

/** GET /api/chatbot/status — lets the widget show an online/offline hint. */
chatbotRouter.get(
  "/status",
  catchAsync(async (_req: Request, res: Response) => {
    res.json({
      success: true,
      configured: Boolean(env.geminiApiKey),
      model: env.geminiApiKey ? env.geminiModel : null,
    });
  })
);
