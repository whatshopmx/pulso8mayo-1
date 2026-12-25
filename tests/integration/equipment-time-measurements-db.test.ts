import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

it("migrates a legacy copy without certifying its duration and enforces measurement limits", async () => {
  const pg = new PGlite();
  try {
    await pg.exec("CREATE TABLE equipment_maintenance_history (id integer PRIMARY KEY, duration_minutes integer); INSERT INTO equipment_maintenance_history VALUES (1, 90), (2, NULL)");
    const migration = readFileSync("drizzle/0211_equipment_time_measurements.sql", "utf8");
    await pg.exec("BEGIN");
    await pg.exec(migration);
    const rows = (await pg.query("SELECT * FROM equipment_maintenance_history ORDER BY id")).rows;
    expect(rows).toEqual([
      { id: 1, duration_minutes: 90, estimated_duration_minutes: null, actual_duration_minutes: null, downtime_minutes: null },
      { id: 2, duration_minutes: null, estimated_duration_minutes: null, actual_duration_minutes: null, downtime_minutes: null },
    ]);
    await pg.exec("COMMIT");
    for (const column of ["estimated_duration_minutes", "actual_duration_minutes", "downtime_minutes"]) {
      await expect(pg.exec(`UPDATE equipment_maintenance_history SET ${column} = -1 WHERE id=1`)).rejects.toThrow();
      await pg.exec(`UPDATE equipment_maintenance_history SET ${column} = 0 WHERE id=1`);
    }
    expect((await pg.query<{duration_minutes:number}>("SELECT duration_minutes FROM equipment_maintenance_history WHERE id=1")).rows[0].duration_minutes).toBe(90);
  } finally { await pg.close(); }
});
