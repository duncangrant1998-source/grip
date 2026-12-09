-- Grip — 0033 — two new work order stages: Scheduled and Closed.
--
-- The new stage list is
--   quote -> approved -> scheduled -> in_progress -> completed -> paid -> closed
-- plus cancelled. This file only adds the enum values. Postgres will not let a
-- value added in a transaction be used until that transaction has committed,
-- and the migration runner wraps each file in one — so everything that USES
-- 'scheduled' and 'closed' is in 0034.
--
-- 'invoiced' stays in the enum, unused: Postgres cannot drop an enum value, and
-- recreating the type would mean rewriting every column and function that
-- names it. 0034 moves every row off it and nothing writes it any more.

ALTER TYPE grip.work_order_status ADD VALUE IF NOT EXISTS 'scheduled' BEFORE 'in_progress';
ALTER TYPE grip.work_order_status ADD VALUE IF NOT EXISTS 'closed' AFTER 'paid';
