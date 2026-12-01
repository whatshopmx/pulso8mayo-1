import { describe, expect, it } from "vitest";
import { assertSeedReset, SEED_PHASES } from "../../scripts/seed-plan";
import { readFileSync } from "node:fs";
import ts from "typescript";

describe("seed demo", () => {
  it.each(['05-workflows', '06-labor', '12-sales-pos', '13-receiving-matching'])(
    'la fase %s no arranca un reset fuera de los wrappers protegidos', (phase) => {
      const path = `scripts/seed-${phase}.ts`;
      const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
      const calls: string[] = [];
      function visit(node: ts.Node) {
        if (ts.isFunctionLike(node)) return;
        if (ts.isCallExpression(node) && node.expression.getText(source) === 'main') calls.push(node.getText(source));
        ts.forEachChild(node, visit);
      }
      visit(source);
      expect(calls).toEqual([]);
      expect(source.statements.some(node => ts.isFunctionDeclaration(node) && node.name?.text === 'main')).toBe(true);
    },
  );
  it("exige un reinicio explícito y rechaza producción", () => {
    expect(() => assertSeedReset([], "development")).toThrow("--reset");
    expect(() => assertSeedReset(["--reset"], "production")).toThrow("production");
    expect(() => assertSeedReset(["--reset"], "development")).not.toThrow();
  });

  it("ejecuta las dependencias antes del control ejecutivo", () => {
    // 16 fases de demo + seed-labor-law-rules (legal global, no tenant) +
    // seed-18-finance + seed-19-evidence-civil + seed-20-aguinaldo.
    expect(SEED_PHASES).toHaveLength(20);
    expect(SEED_PHASES[0]).toBe("seed-01-foundation");
    expect(SEED_PHASES[15]).toBe("seed-16-executive-control");
    expect(SEED_PHASES).toContain("seed-labor-law-rules");
    expect(SEED_PHASES[18]).toBe("seed-19-evidence-civil");
    expect(SEED_PHASES[19]).toBe("seed-20-aguinaldo");
    expect(new Set(SEED_PHASES).size).toBe(SEED_PHASES.length);
  });
});
