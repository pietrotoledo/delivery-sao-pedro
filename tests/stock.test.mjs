import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const load = (path, modules) => {
  const context = { exports: {}, require: name => modules[name], Date, Map, Array, Math, JSON, URL, console };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, context);
  return context.exports;
};

// Adaptador mínimo da API do D1 sobre SQLite, com lote transacional como no Cloudflare.
function d1(sqlite) {
  const prepare = sql => {
    const statement = {
      args: [],
      bind(...args) { statement.args = args; return statement; },
      run() { return { meta: { changes: Number(sqlite.prepare(sql).run(...statement.args).changes) } }; },
      first() { return sqlite.prepare(sql).get(...statement.args) ?? null; },
      all() { return { results: sqlite.prepare(sql).all(...statement.args) }; },
    };
    return statement;
  };
  return {
    prepare,
    async batch(statements) {
      sqlite.exec('BEGIN');
      try { const results = statements.map(statement => statement.run()); sqlite.exec('COMMIT'); return results; }
      catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
}

function setup() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE products(id TEXT PRIMARY KEY, stock INTEGER, updated_at TEXT);
    INSERT INTO products VALUES ('classic',4,'x'),('combo',4,'x'),('coke',9,'x'),('fries-small',NULL,'x');
    CREATE TABLE orders(id TEXT PRIMARY KEY, created_at TEXT, updated_at TEXT, items_json TEXT, burger_count INTEGER, status TEXT, paid_at TEXT, event_day TEXT NOT NULL DEFAULT '2026-12-03');
    CREATE TABLE settings(id INTEGER PRIMARY KEY, capacity INTEGER, paused INTEGER, current_day TEXT);
    INSERT INTO settings VALUES (1,10,0,'2026-12-03');`);
  const database = d1(sqlite);
  const menuOptions = load('../lib/menu-options.ts', {});
  const rules = load('../lib/stock-rules.ts', { './menu-options': menuOptions });
  const store = {
    db: () => database, ensureSchema: async () => {},
    orderItems: order => JSON.parse(order.items_json),
  };
  const stock = load('../lib/stock.ts', { './stock-rules': rules, './store': store });
  const ago = minutes => new Date(Date.now() - minutes * 60_000).toISOString();
  const addOrder = (id, status, minutes, paid = false) => sqlite.prepare('INSERT INTO orders (id,created_at,updated_at,items_json,burger_count,status,paid_at) VALUES (?,?,?,?,?,?,?)')
    .run(id, ago(minutes), ago(minutes), JSON.stringify([{ id: 'classic', quantity: 1 }, { id: 'combo', quantity: 1, unitDrinks: ['Coca-Cola normal'] }, { id: 'fries-small', quantity: 1 }]), 2, status, paid ? ago(minutes) : null);
  const stockOf = id => sqlite.prepare('SELECT stock FROM products WHERE id=?').get(id).stock;
  const statusOf = id => sqlite.prepare('SELECT status FROM orders WHERE id=?').get(id).status;
  return { sqlite, database, stock, addOrder, stockOf, statusOf };
}

test('Pix não pago em 30 minutos expira e devolve o estoque uma única vez', async () => {
  const { stock, addOrder, stockOf, statusOf } = setup();
  addOrder('vencido', 'awaiting_payment', 31);
  addOrder('recente', 'awaiting_payment', 10);
  addOrder('pago', 'paid', 60, true);
  assert.equal(await stock.releaseExpiredOrders(), 1);
  assert.equal(statusOf('vencido'), 'expired');
  assert.equal(statusOf('recente'), 'awaiting_payment');
  assert.equal(statusOf('pago'), 'paid');
  assert.equal(stockOf('classic'), 5);
  assert.equal(stockOf('combo'), 5);
  assert.equal(stockOf('coke'), 10, 'a bebida do combo também volta');
  assert.equal(stockOf('fries-small'), null, 'produto sem limite continua sem limite');
  assert.equal(await stock.releaseExpiredOrders(), 0);
  assert.equal(stockOf('classic'), 5, 'não devolve duas vezes');
});

test('Pagamento que chega depois de expirar reserva o estoque de novo', async () => {
  const { database, stock, addOrder, stockOf, statusOf } = setup();
  addOrder('atrasado', 'awaiting_payment', 45);
  await stock.releaseExpiredOrders();
  assert.equal(stockOf('classic'), 5);
  const order = { id: 'atrasado', items_json: JSON.stringify([{ id: 'classic', quantity: 1 }, { id: 'combo', quantity: 1, unitDrinks: ['Coca-Cola normal'] }]) };
  const pay = () => database.batch([
    ...stock.takeStockStatements(order, "paid_at IS NULL AND status='expired'", []),
    database.prepare("UPDATE orders SET status='paid',paid_at='agora' WHERE id=? AND paid_at IS NULL AND status IN ('ready_for_payment','awaiting_payment','expired')").bind('atrasado'),
  ]);
  await pay();
  assert.equal(statusOf('atrasado'), 'paid');
  assert.equal(stockOf('classic'), 4);
  assert.equal(stockOf('coke'), 9);
  await pay();
  assert.equal(stockOf('classic'), 4, 'aviso de pagamento repetido não desconta de novo');
});

test('Devolução repõe o estoque só antes da entrega', async () => {
  const { database, stock, addOrder, stockOf } = setup();
  addOrder('preparo', 'preparing', 5, true);
  addOrder('entregue', 'completed', 5, true);
  for (const id of ['preparo', 'entregue']) {
    const order = { id, items_json: JSON.stringify([{ id: 'classic', quantity: 2 }]) };
    await database.batch([
      ...stock.restoreStockStatements(order, "status IN ('paid','preparing','ready')", []),
      database.prepare("UPDATE orders SET status='refunded' WHERE id=? AND status<>'refunded'").bind(id),
    ]);
  }
  assert.equal(stockOf('classic'), 6, 'só o pedido em preparo devolveu 2');
});

test('Limite de hambúrgueres ignora pedidos expirados e devolvidos', async () => {
  const { sqlite, stock, addOrder } = setup();
  addOrder('a', 'paid', 5, true);
  addOrder('b', 'awaiting_payment', 5);
  addOrder('c', 'expired', 50);
  addOrder('d', 'refunded', 50, true);
  assert.deepEqual({ ...await stock.burgerAvailability() }, { reserved: 4, capacity: 10, left: 6 });
  sqlite.exec('UPDATE settings SET capacity=3');
  assert.equal((await stock.burgerAvailability()).left, 0);
});

test('Trocar o dia de vendas zera o limite e mantém os pedidos do dia anterior', async () => {
  const { sqlite, stock, addOrder } = setup();
  addOrder('a', 'paid', 5, true);
  addOrder('b', 'awaiting_payment', 5);
  sqlite.exec("UPDATE settings SET current_day='2026-12-10'");
  assert.deepEqual({ ...await stock.burgerAvailability() }, { reserved: 0, capacity: 10, left: 10 });
  sqlite.exec("UPDATE settings SET current_day='2026-12-03'");
  assert.equal((await stock.burgerAvailability()).reserved, 4);
});

// Exercita a rota administrativa real, incluindo estoque e avanço das etapas.
function manualPaymentSetup(status = 'expired', method = 'pickup') {
  const h = setup();
  h.addOrder('manual', status, 45);
  h.sqlite.exec(`ALTER TABLE orders ADD COLUMN total INTEGER DEFAULT 7000;
    ALTER TABLE orders ADD COLUMN method TEXT;
    ALTER TABLE orders ADD COLUMN payment_mode TEXT;
    ALTER TABLE orders ADD COLUMN payment_note TEXT;
    ALTER TABLE orders ADD COLUMN handoff_confirmed_at TEXT;
    ALTER TABLE orders ADD COLUMN handoff_note TEXT;`);
  h.sqlite.prepare('UPDATE orders SET method=?').run(method);
  const notifications = [];
  const route = load('../app/api/admin/orders/[id]/route.ts', {
    '@/lib/payment': {},
    '@/lib/store': {
      adminOnly: async () => true, sameOrigin: () => true,
      db: () => h.database,
      getOrder: async id => h.sqlite.prepare('SELECT * FROM orders WHERE id=?').get(id),
      json: (body, status = 200) => ({ body, status }),
    },
    '@/lib/stock': h.stock,
    '@/lib/order-notifications': {
      scheduleOrderNotifications: (...args) => notifications.push(args),
    },
  });
  const patch = body => route.PATCH({
    url: 'https://example.invalid/api/admin/orders/manual', json: async () => body,
  }, { params: Promise.resolve({ id: 'manual' }) });
  return { ...h, notifications, patch };
}

for (const status of ['ready_for_payment', 'awaiting_payment', 'expired']) {
  test(`Confirmação manual de ${status} registra pagamento e reserva estoque apenas uma vez`, async () => {
    const h = manualPaymentSetup(status);
    const before = h.stockOf('classic');
    const result = await h.patch({ action: 'manual_paid', note: ' Pix conferido no extrato ' });
    assert.equal(result.status, 200);
    const paid = h.sqlite.prepare('SELECT * FROM orders WHERE id=?').get('manual');
    assert.equal(paid.status, 'paid');
    assert.equal(paid.payment_mode, 'manual');
    assert.equal(paid.payment_note, 'Pix conferido no extrato');
    assert.ok(paid.paid_at);
    const expected = before - (status === 'expired' ? 1 : 0);
    assert.equal(h.stockOf('classic'), expected);
    assert.equal(h.stockOf('coke'), 9 - (status === 'expired' ? 1 : 0));
    assert.equal(h.notifications.length, 1);
    assert.equal(h.notifications[0][1], 'paid');
    assert.equal((await h.patch({ action: 'manual_paid', note: 'Repetição' })).status, 400);
    assert.equal(h.stockOf('classic'), expected);
    assert.equal(h.notifications.length, 1);
    h.sqlite.close();
  });
}

for (const method of ['pickup', 'delivery']) {
  test(`Pedido expirado pago manualmente segue todas as etapas de ${method}`, async () => {
    const h = manualPaymentSetup('expired', method);
    await h.patch({ action: 'manual_paid', note: 'Recebimento conferido' });
    assert.equal((await h.patch({ action: 'manual_handoff', note: 'Recebido' })).status, 400);
    for (const status of ['preparing', 'ready', ...(method === 'delivery' ? ['out_for_delivery'] : [])]) {
      assert.equal((await h.patch({ action: 'status', status })).status, 200);
      assert.equal(h.statusOf('manual'), status);
    }
    assert.equal((await h.patch({ action: 'manual_handoff' })).status, 200, 'concluir pelo painel não exige motivo');
    assert.equal(h.statusOf('manual'), 'completed');
    assert.equal((await h.patch({ action: 'status', status: 'paid' })).status, 400);
    assert.equal(h.stockOf('classic'), 3, 'avançar etapas não desconta novamente');
    h.sqlite.close();
  });
}

test('Pagamento manual exige referência e total, e não reabre devoluções', async () => {
  const h = manualPaymentSetup();
  assert.equal((await h.patch({ action: 'manual_paid', note: ' ' })).status, 400);
  h.sqlite.exec('UPDATE orders SET total=NULL');
  assert.equal((await h.patch({ action: 'manual_paid', note: 'Recebido' })).status, 400);
  h.sqlite.exec("UPDATE orders SET total=7000,status='refunded'");
  assert.equal((await h.patch({ action: 'manual_paid', note: 'Recebido' })).status, 400);
  assert.equal(h.stockOf('classic'), 4);
  assert.equal(h.notifications.length, 0);
  h.sqlite.close();
});
