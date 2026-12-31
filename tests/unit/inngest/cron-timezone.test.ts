import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * P0-1: Todo cron de Inngest con hora/día fijo de negocio debe declarar
 * zona horaria explícita (`TZ=America/Mexico_City`) para no dispararse en UTC
 * (lo que provocaba alertas de madrugada y cortes de KPIs antes de la cena).
 */
describe("Inngest business cron triggers declare explicit timezone", () => {
  const functionsDir = path.resolve(process.cwd(), "lib/inngest/functions");
  const indexSrc = fs.readFileSync(path.join(functionsDir, "index.ts"), "utf8");

  const activeFiles = fs
    .readdirSync(functionsDir)
    .filter((f) => f.endsWith(".ts") && f !== "index.ts")
    .filter((f) => indexSrc.includes(`./${f.replace(/\.ts$/, "")}`));

  it("ensures every fixed-hour/fixed-day active cron specifies TZ=America/Mexico_City", () => {
    const violations: string[] = [];

    for (const file of activeFiles) {
      const src = fs.readFileSync(path.join(functionsDir, file), "utf8");
      const matches = [...src.matchAll(/cron:\s*["']([^"']+)["']/g)];

      for (const m of matches) {
        const expr = m[1].trim();
        const withoutTz = expr.replace(/^TZ=\S+\s+/, "");
        const parts = withoutTz.split(/\s+/);
        if (parts.length !== 5) continue;

        const [, hour, dayOfMonth, month, dayOfWeek] = parts;
        const isPureInterval =
          (hour === "*" || hour.startsWith("*/")) &&
          dayOfMonth === "*" &&
          month === "*" &&
          dayOfWeek === "*";

        if (!isPureInterval && !expr.startsWith("TZ=America/Mexico_City ")) {
          violations.push(`${file}: "${expr}"`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
