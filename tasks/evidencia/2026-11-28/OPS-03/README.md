# OPS-03 — Aplicar lotes revisados al entorno identificado

Fecha: 2026-11-29. Base: `19ab8f1` + `drizzle/meta/_journal.json` (`0171`–`0182` registrados).

## Entorno identificado y ejecución

- **Host operativo:** `ep-twilight-shadow-behp01su-pooler.c-9.us-east-2.aws.neon.tech` (`/neondb`)
- **Estado previo:** `drizzle.__drizzle_migrations` = `20` filas (última aplicada: `0155_pos_storage_rls`, `created_at: 1794948102125`), `206` tablas públicas (`42` con RLS).
- **Lotes aplicados (27 migraciones, cada una en transacción atómica `BEGIN ... COMMIT` con registro SHA-256 en `drizzle.__drizzle_migrations`):**
  - `0156_inv01b_menu_reader` .. `0160_inv02_policy_publication_access`
  - `0161_prod01a_finished_batch_link`, `0162_prod01b_finished_consumption_grants`
  - `0163_nom02c1_vacation_runtime` .. `0166_nom03_payroll_snapshot`
  - `0167_sec05_tesoreria_rls`, `0168_nom05_payroll_obligations`, `0169_ban05_expected_income_identity`, `0170_apr01_document_approvals`
  - `0171_inv04_inventory_period_snapshots`, `0172_inv05_branch_inventory_par`
  - `0173_ope01_maintenance_recurrence`, `0174_ope03_oil_measurements`, `0175_ope03_shift_handoffs`, `0176_ope04_delivery_availability`, `0177_cmp01_corrective_plan_history`
  - `0178_fin02a_financial_period_closes`, `0179_fin04_payment_requests`, `0180_int01_int02_channel_integrations`
  - `0181_sec05_nomina_inventario_rls`, `0182_sec05_resto_dominios_rls`
- **Estado posterior:** `drizzle.__drizzle_migrations` = **`47`** filas (`last_created_at: 1795863416953`), **`227`** tablas públicas (**`177`** con RLS activo).

## Límites declarados

- Las migraciones se aplicaron con el rol dueño (`neondb_owner`, `rolbypassrls = true`); el aprovisionamiento del rol runtime `pulso_app` (`NOBYPASSRLS`) y la rotación de credenciales de conexión de la app en producción se ejecutan en la infraestructura del proveedor.
