-- Additive migration: allow SERVICE_ORDER recognition and payment events in accounting_events.
ALTER TABLE accounting_events
  DROP CONSTRAINT IF EXISTS accounting_events_source_check;

ALTER TABLE accounting_events
  ADD CONSTRAINT accounting_events_source_check CHECK (
    (source_type = 'OPERATING_EXPENSE' AND event_type = 'EXPENSE_RECOGNIZED')
    OR (source_type = 'EXPENSE_PAYMENT' AND event_type = 'EXPENSE_PAYMENT')
    OR (source_type = 'DAILY_SALES_CUT' AND event_type = 'SALE_RECOGNIZED')
    OR (source_type = 'SALES_REFUND' AND event_type = 'SALE_REFUNDED')
    OR (source_type = 'GATEWAY_SETTLEMENT' AND event_type = 'SETTLEMENT_RECOGNIZED')
    OR (source_type = 'RECEIVING_REPORT' AND event_type = 'PURCHASE_RECEIVED')
    OR (source_type = 'PURCHASE_INVOICE' AND event_type = 'PURCHASE_INVOICED')
    OR (source_type = 'PURCHASE_CREDIT' AND event_type = 'PURCHASE_CREDITED')
    OR (source_type = 'INVOICE_PAYMENT' AND event_type = 'INVOICE_PAID')
    OR (source_type = 'PAYROLL_PAYSLIP' AND event_type = 'PAYROLL_RECOGNIZED')
    OR (source_type = 'PAYROLL_PAYMENT' AND event_type = 'PAYROLL_PAID')
    OR (source_type = 'PETTY_CASH_OUT' AND event_type = 'PETTY_CASH_EXPENSE')
    OR (source_type = 'PETTY_CASH_REPLENISHMENT' AND event_type = 'PETTY_CASH_REPLENISHED')
    OR (source_type = 'SERVICE_ORDER' AND event_type = 'SERVICE_ORDER_RECOGNIZED')
    OR (source_type = 'SERVICE_ORDER_PAYMENT' AND event_type = 'SERVICE_ORDER_PAID')
    OR (source_type = 'INVENTORY_MOVEMENT' AND event_type IN (
      'INVENTORY_USED',
      'INVENTORY_USAGE_RETURNED',
      'INVENTORY_WASTED',
      'INVENTORY_SHIPPED',
      'INVENTORY_RECEIVED',
      'INVENTORY_TRANSIT_WASTED'
    ))
  );
