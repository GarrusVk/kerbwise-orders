import { z } from "zod";

const emailSchema = z.string({ error: "a valid email is required" }).trim().max(254).email("a valid email is required");

export const createOrderSchema = z.object({
    customerName: z.string({ error: "customerName is required" }).trim().min(1, "customerName is required").max(200, "customerName is too long"),
    email: emailSchema,
    amount: z
        .number({ error: "amount must be above 0" })
        .positive("amount must be above 0")
        .max(100_000, "amount must be at most 100000")
        .refine((amount) => Math.abs(amount * 100 - Math.round(amount * 100)) <= 1e-6, "amount can have at most 2 decimals"),
    currency: z.literal("GBP", { error: "currency must be GBP" }),
});

export const paymentEventSchema = z.object({
    id: z.string().min(1),
    type: z.string().min(1),
    created: z.number().int().safe(),
    data: z.object({
        orderRef: z.unknown().optional(),
        amount: z.unknown().optional(),
        currency: z.unknown().optional(),
    }),
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>;
export type PaymentEvent = z.infer<typeof paymentEventSchema>;
