import Stripe from "stripe";
import { env } from "../config/env";

let stripeClient: Stripe | null = null;

export function getStripe(): Stripe {
  if (!env.stripeSecretKey) {
    throw new Error("Stripe is not configured. Add STRIPE_SECRET_KEY to the server .env file.");
  }
  if (!stripeClient) {
    stripeClient = new Stripe(env.stripeSecretKey, { apiVersion: "2025-01-27.acacia" as Stripe.LatestApiVersion });
  }
  return stripeClient;
}

export function stripeConfigured() {
  return Boolean(env.stripeSecretKey);
}
