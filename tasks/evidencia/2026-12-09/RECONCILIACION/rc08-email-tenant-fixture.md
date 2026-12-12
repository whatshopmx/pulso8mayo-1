# RC-08.m3j — Empresa explícita en ingesta POS por correo

Fecha: 2026-12-11. Base 1f1eb848 + árbol compartido. Un fixture.

El caso positivo enviaba un destinatario genérico cortes+CDMX01 sin empresa y esperaba buscar sucursal globalmente. La ruta vigente exige identificar primero el tenant y rechaza ese payload con 400. Se incorpora un companyId sintético UUID coherente con la sucursal y las expectativas del writer/importador. La guarda no se modifica.

GREEN: email-pos-ingest, **3/3, exit 0**, 8.25 s; ESLint exit 0. Conserva secreto inválido 401, parser CSV real, resolución de producto conocido, SKU pendiente, importador/writer y aviso simulados. No acredita entrega de correo ni persistencia remota. Resueltos focalmente 79 de 85 fallos; seis y la suite global pendientes.
