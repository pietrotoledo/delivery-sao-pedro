import { createCheckout } from "@/lib/payment";
import { adminOnly, db, getOrder, json, paymentHandle, sameOrigin } from "@/lib/store";
import { scheduleOrderNotifications, type OrderNotice } from "@/lib/order-notifications";
import { restoreStockStatements, takeStockStatements } from "@/lib/stock";
import { deliveryAreas } from "@/lib/delivery-areas";
import { brazilianMobileError, normalizeBrazilianMobile } from "@/lib/phone";

const statuses = ["paid","preparing","ready","out_for_delivery"];

export async function PATCH(request: Request, context: {params:Promise<{id:string}>}) {
  if (!await adminOnly(request) || !sameOrigin(request)) return json({error:"Acesso restrito."},403);
  const {id} = await context.params;
  const order = await getOrder(id);
  if (!order) return json({error:"Pedido não encontrado."},404);
  const body = await request.json() as {action?:string;fee?:number;status?:string;note?:string;name?:string;phone?:string;method?:string;neighborhood?:string;address?:string;notes?:string};
  const now = new Date().toISOString();
  if (body.action === "edit") {
    // Correção feita pela equipe: dados do cliente e retirada/entrega. Valores e pagamento não mudam.
    const name = String(body.name ?? "").trim().slice(0,100);
    const phone = normalizeBrazilianMobile(body.phone);
    const method = body.method === "delivery" ? "delivery" : body.method === "pickup" ? "pickup" : null;
    const neighborhood = method === "delivery" ? deliveryAreas.find(area => area.name === String(body.neighborhood ?? "").trim())?.name ?? null : null;
    const address = method === "delivery" ? String(body.address ?? "").trim().replace(/\s+/g," ").slice(0,220) : null;
    const notes = String(body.notes ?? "").trim().slice(0,300) || null;
    if (name.length < 3) return json({error:"Informe um nome com pelo menos 3 caracteres."},400);
    if (!phone) return json({error:brazilianMobileError(body.phone)},400);
    if (!method) return json({error:"Escolha retirada ou delivery."},400);
    if (method === "delivery" && (!neighborhood || !address || address.length < 8)) return json({error:"Escolha um bairro atendido e informe o endereço completo."},400);
    if (["completed","refunded"].includes(order.status)) return json({error:"Pedido concluído ou devolvido não pode ser editado."},400);
    if (method === "pickup" && order.status === "out_for_delivery") return json({error:"Este pedido já saiu para entrega. Volte a etapa antes de trocar para retirada."},400);
    const changed = await db().prepare("UPDATE orders SET name=?,phone=?,method=?,neighborhood=?,address=?,notes=?,updated_at=? WHERE id=? AND status NOT IN ('completed','refunded')")
      .bind(name,phone,method,neighborhood,address,notes,now,id).run();
    if (!changed.meta.changes) return json({error:"Este pedido já mudou. Recarregue o painel."},409);
    // Virou retirada: sai da rota do entregador (a tabela só existe depois da primeira rota).
    if (method === "pickup") await db().prepare("DELETE FROM delivery_route_orders WHERE order_id=?").bind(id).run().catch(() => undefined);
  } else if (body.action === "quote") {
    if (order.method !== "delivery" || order.paid_at || order.checkout_url || !Number.isInteger(body.fee) || body.fee! < 0 || body.fee! > 10000) return json({error:"Taxa inválida."},400);
    // Pedido expirado já devolveu o estoque: reabrir aqui faria o estoque voltar duas vezes na próxima expiração.
    const quoted = await db().prepare("UPDATE orders SET delivery_fee=?,total=?,status='ready_for_payment',updated_at=? WHERE id=? AND paid_at IS NULL AND checkout_url IS NULL AND status IN ('ready_for_payment','awaiting_payment')")
      .bind(body.fee,order.subtotal+body.fee!,now,id).run();
    if (!quoted.meta.changes) return json({error:"Este pedido expirou ou já mudou de situação. Peça para o cliente fazer um novo pedido."},409);
    if (paymentHandle()) {
      try {
        const updated = await getOrder(id);
        if (updated) await createCheckout(updated, new URL(request.url).origin);
      } catch {
        // A taxa está salva; o link também pode ser gerado depois na página do pedido.
      }
    }
  } else if (body.action === "status") {
    if (!order.paid_at || !statuses.includes(body.status ?? "") || ["refunded", "completed"].includes(order.status) || (order.method === "pickup" && body.status === "out_for_delivery")) return json({error:"Estado inválido."},400);
    const changed = await db().prepare("UPDATE orders SET status=?,updated_at=? WHERE id=? AND status<>?").bind(body.status,now,id,body.status).run();
    if (changed.meta.changes && ["preparing", "ready", "out_for_delivery"].includes(body.status!)) {
      scheduleOrderNotifications(id, body.status as OrderNotice, new URL(request.url).origin);
    }
  } else if (body.action === "manual_handoff") {
    const note = String(body.note ?? "").trim().slice(0, 300);
    const expected = order.method === "delivery" ? "out_for_delivery" : "ready";
    // O motivo é opcional: a equipe conclui pelo painel quando o cliente já confirmou o recebimento.
    if (!order.paid_at || order.status !== expected) return json({error:"Só dá para concluir um pedido pago e pronto para entrega ou retirada."},400);
    const result = await db().prepare("UPDATE orders SET status='completed',handoff_confirmed_at=?,handoff_note=?,updated_at=? WHERE id=? AND status=? AND paid_at IS NOT NULL")
      .bind(now,note ? `Confirmação manual: ${note}` : "Confirmação manual pelo painel",now,id,expected).run();
    if (!result.meta.changes) return json({error:"Este pedido já foi atualizado. Recarregue o painel."},409);
    scheduleOrderNotifications(id, "completed", new URL(request.url).origin);
  } else if (body.action === "demo_paid") {
    if (paymentHandle() || order.total===null || order.paid_at) return json({error:"Simulação indisponível."},400);
    await db().batch([
      ...takeStockStatements(order, "paid_at IS NULL AND status='expired'", []),
      db().prepare("UPDATE orders SET status='paid',payment_mode='demo',paid_at=?,updated_at=? WHERE id=? AND paid_at IS NULL").bind(now,now,id),
    ]);
  } else if (body.action === "manual_paid") {
    const note = String(body.note ?? "").trim().slice(0, 300);
    if (!note || order.total === null || order.paid_at || order.status === "refunded" || !["ready_for_payment", "awaiting_payment", "expired"].includes(order.status)) {
      return json({error:"Confirme um pagamento pendente e informe a referência do recebimento."},400);
    }
    const results = await db().batch([
      ...takeStockStatements(order, "paid_at IS NULL AND status='expired'", []),
      db().prepare("UPDATE orders SET status='paid',payment_mode='manual',payment_note=?,paid_at=?,updated_at=? WHERE id=? AND paid_at IS NULL AND status IN ('ready_for_payment','awaiting_payment','expired')")
        .bind(note,now,now,id),
    ]);
    const result = results.at(-1)!;
    if (!result.meta.changes) return json({error:"Este pedido já foi atualizado. Recarregue o painel."},409);
    scheduleOrderNotifications(id, "paid", new URL(request.url).origin);
  } else if (body.action === "refund") {
    const note = String(body.note??"").trim().slice(0,300);
    if (!order.paid_at || order.status==="refunded" || !note) return json({error:"Registre o motivo e devolva o valor antes de marcar como reembolsado."},400);
    // Pedido devolvido antes de sair para entrega ou ser retirado: os produtos voltam ao estoque.
    await db().batch([
      ...restoreStockStatements(order, "status IN ('paid','preparing','ready')", []),
      db().prepare("UPDATE orders SET status='refunded',refund_note=?,updated_at=? WHERE id=? AND status<>'refunded'").bind(note,now,id),
    ]);
  } else return json({error:"Ação inválida."},400);
  return json({ok:true});
}

export async function DELETE(request: Request, context: {params:Promise<{id:string}>}) {
  if (!await adminOnly(request) || !sameOrigin(request)) return json({error:"Acesso restrito."},403);
  const {id} = await context.params;
  const order = await getOrder(id);
  if (!order) return json({error:"Pedido não encontrado."},404);
  const database = db();
  const unpaid = !order.paid_at;
  const statements = unpaid ? [
    // Pedido expirado já devolveu o estoque.
    ...restoreStockStatements(order, "paid_at IS NULL AND status NOT IN ('expired','refunded')", []),
    database.prepare("DELETE FROM orders WHERE id=? AND paid_at IS NULL").bind(id),
  ] : [database.prepare("DELETE FROM orders WHERE id=? AND paid_at IS NOT NULL").bind(id)];
  const results = await database.batch(statements);
  if (!results.at(-1)?.meta.changes) return json({error:"O pagamento deste pedido mudou. Atualize o painel e tente novamente."},409);
  return json({ok:true});
}
