/**
 * Changing the quantity on a line that already exists, on a work order or a
 * purchase order. Each function runs inside the caller's shop transaction, so
 * the line, the stock counts and the totals move together or not at all.
 */
import type postgres from "postgres";

type Tx = postgres.TransactionSql;

const refuse = (message: string) => Object.assign(new Error(message), { code: "P0001" });

/**
 * More parts: reserve what's on the shelf, backorder the rest. Fewer: drop the
 * backorder first (nothing is held for it), then release reserved stock.
 */
export async function setWorkOrderPartQty(
  tx: Tx, userId: string, workOrderId: string, lineId: string, qty: number,
): Promise<void> {
  const [line] = await tx<{
    part_id: string; description: string; qty: number;
    qty_reserved: number; qty_backordered: number; qty_consumed: number; is_warranty: boolean;
  }[]>`
    SELECT part_id, description, qty, qty_reserved, qty_backordered, qty_consumed, is_warranty
    FROM grip.work_order_part_lines
    WHERE id = ${lineId} AND work_order_id = ${workOrderId}
    FOR UPDATE`;
  if (!line) throw refuse("That part line is no longer on this work order.");

  const [wo] = await tx<{ status: string; number: number }[]>`
    SELECT status, number FROM grip.work_orders WHERE id = ${workOrderId} FOR UPDATE`;
  await tx`SELECT grip.assert_work_order_editable(${wo.status}::grip.work_order_status)`;
  if (line.qty_consumed > 0) throw refuse("These parts have already been used, so the quantity is fixed.");
  if (qty === line.qty) return;

  const [stock] = await tx<{ available: number }[]>`
    SELECT qty_on_hand - qty_reserved AS available
    FROM grip.part_stock WHERE part_id = ${line.part_id} FOR UPDATE`;

  let reserved = line.qty_reserved;
  let backordered = line.qty_backordered;
  const delta = qty - line.qty;
  if (delta > 0) {
    const take = Math.min(delta, Math.max(stock?.available ?? 0, 0));
    reserved += take;
    backordered += delta - take;
  } else {
    const fromBackorder = Math.min(-delta, backordered);
    backordered -= fromBackorder;
    reserved -= Math.min(-delta - fromBackorder, reserved);
  }

  const held = reserved - line.qty_reserved;
  if (held !== 0) {
    await tx`
      UPDATE grip.part_stock SET qty_reserved = qty_reserved + ${held}, updated_at = now()
      WHERE part_id = ${line.part_id}`;
    await tx`
      INSERT INTO grip.stock_movements
        (tenant_id, part_id, kind, delta, ref_type, ref_id, user_id, note)
      VALUES
        (grip.current_tenant_id(), ${line.part_id}, ${held > 0 ? "reserve" : "release"}, ${held},
         'work_order', ${workOrderId}, ${userId}, ${`quantity changed on work order ${wo.number}`})`;
  }

  await tx`
    UPDATE grip.work_order_part_lines
    SET qty = ${qty}, qty_reserved = ${reserved}, qty_backordered = ${backordered},
        edited_by_user_id = ${userId}, edited_at = now(), updated_at = now()
    WHERE id = ${lineId}`;

  // The warranty record carries what the parts cost the shop.
  if (line.is_warranty) {
    await tx`
      UPDATE grip.warranty_claims c SET cost = ${qty} * l.unit_cost
      FROM grip.work_order_part_lines l
      WHERE l.id = ${lineId} AND c.id = (
        SELECT id FROM grip.warranty_claims WHERE part_line_id = ${lineId}
        ORDER BY created_at DESC LIMIT 1)`;
  }

  await tx`SELECT grip.recalculate_work_order(${workOrderId})`;
  await tx`
    SELECT grip.log_audit('part.qty_changed', 'work_order', ${workOrderId},
      ${JSON.stringify({ line: lineId, description: line.description, from: line.qty, to: qty })}::text::jsonb)`;
}

/**
 * Draft orders can be set to anything. On a placed order the quantity can't go
 * below what has already arrived, and the on-order count follows the change.
 */
export async function setPurchaseOrderLineQty(
  tx: Tx, poId: string, lineId: string, qty: number,
): Promise<void> {
  const [po] = await tx<{ status: string }[]>`
    SELECT status FROM grip.purchase_orders WHERE id = ${poId} FOR UPDATE`;
  const [line] = await tx<{ part_id: string; qty_ordered: number; qty_received: number }[]>`
    SELECT part_id, qty_ordered, qty_received FROM grip.purchase_order_lines
    WHERE id = ${lineId} AND purchase_order_id = ${poId} FOR UPDATE`;
  if (!po || !line) throw refuse("That line is no longer on this purchase order.");
  if (!["draft", "ordered", "partial"].includes(po.status)) {
    throw refuse("This purchase order is closed, so its quantities are fixed.");
  }
  if (qty < line.qty_received) {
    throw refuse(`${line.qty_received} already received — the quantity can't be lower than that.`);
  }
  if (qty === line.qty_ordered) return;

  await tx`UPDATE grip.purchase_order_lines SET qty_ordered = ${qty} WHERE id = ${lineId}`;

  if (po.status !== "draft") {
    await tx`
      UPDATE grip.part_stock
      SET qty_on_order = greatest(qty_on_order + ${qty - line.qty_ordered}, 0), updated_at = now()
      WHERE part_id = ${line.part_id}`;
    // Lowering the last outstanding line to what arrived completes the order.
    await tx`
      UPDATE grip.purchase_orders po
      SET status = CASE
        WHEN NOT EXISTS (SELECT 1 FROM grip.purchase_order_lines l
                         WHERE l.purchase_order_id = po.id AND l.qty_received < l.qty_ordered)
          THEN 'received'::grip.purchase_order_status
        WHEN EXISTS (SELECT 1 FROM grip.purchase_order_lines l
                     WHERE l.purchase_order_id = po.id AND l.qty_received > 0)
          THEN 'partial'::grip.purchase_order_status
        ELSE po.status
      END
      WHERE po.id = ${poId}`;
  }

  await tx`SELECT grip.recalculate_purchase_order(${poId})`;
}
