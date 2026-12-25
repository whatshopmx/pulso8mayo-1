import { inngest } from "@/lib/inngest/client";
import { generateWarrantyExpirationAlerts } from "@/lib/services/equipment-warranty-service";

export const cronEquipmentWarranties = inngest.createFunction({
  id: "cron-equipment-warranties", triggers: [{ cron: "0 * * * *" }], retries: 3,
}, async ({ step }) => step.run("generate-warranty-expiration-alerts", () => generateWarrantyExpirationAlerts()));
