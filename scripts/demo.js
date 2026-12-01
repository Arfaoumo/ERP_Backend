const { randomBytes } = require('node:crypto');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const Category = require('../src/models/Category');
const Customer = require('../src/models/Customer');
const Product = require('../src/models/Product');
const Sale = require('../src/models/Sale');
const StockMovement = require('../src/models/StockMovement');
const Supplier = require('../src/models/Supplier');
const SupplierOrder = require('../src/models/SupplierOrder');
const User = require('../src/models/User');

const port = 5055;
const email = 'demo@designet.example';
const password = 'Demo-Designet-2027';
const now = new Date();
const daysAgo = (days) => new Date(now.getTime() - days * 86_400_000);
const money = (amount) => Number(amount.toFixed(2));

async function seed() {
  const user = await User.create({ firstName: 'Camille', lastName: 'Démo', email, password, role: 'Admin' });
  const [hardware, furniture] = await Category.create([
    { name: 'Équipement informatique', taxRate: 0.2 },
    { name: 'Mobilier de bureau', taxRate: 0.2 }
  ]);
  const products = await Product.create([
    { name: 'Écran 27 pouces', sku: 'DEMO-E27', category: hardware.id, sellingPrice: 249, buyingPrice: 165, currentStock: 210 },
    { name: 'Station USB-C', sku: 'DEMO-USB', category: hardware.id, sellingPrice: 129, buyingPrice: 72, currentStock: 180 },
    { name: 'Bureau réglable', sku: 'DEMO-BUR', category: furniture.id, sellingPrice: 425, buyingPrice: 280, currentStock: 180 },
    { name: 'Siège ergonomique', sku: 'DEMO-SIE', category: furniture.id, sellingPrice: 315, buyingPrice: 205, currentStock: 180 },
    { name: 'Clavier compact', sku: 'DEMO-CLA', category: hardware.id, sellingPrice: 65, buyingPrice: 30, currentStock: 5 }
  ]);
  const names = ['Atelier Pinson', 'Studio Genévrier', 'Bureau Aster', 'Collectif Éclat', 'Maison Silex', 'Agence Noroît'];
  const customers = await Customer.create(names.map((name, index) => ({
    name,
    email: `client-${index + 1}@designet.example`
  })));
  const suppliers = await Supplier.create([
    { name: 'Comptoir Quartz', email: 'quartz@designet.example', products: products.slice(0, 2).map(p => p.id) },
    { name: 'Mobilier Opale', email: 'opale@designet.example', products: products.slice(2, 4).map(p => p.id) }
  ]);

  for (const [index, productIndex, quantity, days, status] of [
    [0, 0, 30, 8, 'Pending'], [1, 2, 20, 6, 'Received'], [0, 1, 25, 2, 'Received']
  ]) {
    const product = products[productIndex];
    const createdAt = daysAgo(days);
    const order = await SupplierOrder.create({
      supplier: suppliers[index].id,
      orderedBy: user.id,
      documentNumber: `DEMO-ACH-${productIndex + 1}`,
      documentType: 'Order',
      products: [{ product: product.id, quantity, buyingPrice: product.buyingPrice }],
      totalAmount: money(quantity * product.buyingPrice),
      status,
      paymentStatus: status === 'Received' ? 'Paid' : 'Unpaid',
      createdAt,
      receivedDate: status === 'Received' ? daysAgo(days - 1) : undefined
    });
    if (status === 'Received') {
      product.currentStock += quantity;
      await StockMovement.create({ product: product.id, type: 'IN', quantity, reason: 'Réception fournisseur', user: user.id, sourceType: 'SupplierOrder', sourceDocument: order.id, createdAt: order.receivedDate });
    }
  }

  let sequence = 0;
  async function addSale(customer, product, quantity, endType, invoiceDate, paymentStatus) {
    sequence += 1;
    const totalAmount = money(quantity * product.sellingPrice);
    const taxAmount = money(totalAmount * 0.2);
    const totalWithTax = money(totalAmount + taxAmount);
    const types = ['Quote', 'Order', 'DeliveryNote', 'Invoice'];
    const steps = types.slice(0, types.indexOf(endType) + 1);
    let parentDocument = null;
    for (const [index, documentType] of steps.entries()) {
      const last = index === steps.length - 1;
      const createdAt = new Date(invoiceDate.getTime() - (steps.length - 1 - index) * 86_400_000);
      const paid = documentType === 'Invoice' && paymentStatus === 'Paid';
      const document = await Sale.create({
        customer: customer.id,
        documentType,
        parentDocument,
        documentNumber: `DEMO-${documentType.toUpperCase()}-${String(sequence).padStart(3, '0')}`,
        items: [{ product: product.id, quantity, sellingPrice: product.sellingPrice, subtotal: totalAmount }],
        totalAmount, taxAmount, totalWithTax, createdAt,
        status: documentType === 'Invoice' ? (paymentStatus === 'Overdue' ? 'Overdue' : 'Finalized')
          : documentType === 'DeliveryNote' ? (last ? 'In Transit' : 'Delivered')
            : last ? 'Pending' : 'Processed',
        paymentStatus: documentType === 'Invoice' ? paymentStatus : 'Pending',
        amountPaid: paid ? totalWithTax : 0,
        payments: paid ? [{ amount: totalWithTax, paymentMethod: 'Cash', date: createdAt }] : []
      });
      if (documentType === 'DeliveryNote') {
        product.currentStock -= quantity;
        await StockMovement.create({ product: product.id, type: 'OUT', quantity, reason: 'Livraison client', user: user.id, sourceType: 'Sale', sourceDocument: parentDocument, createdAt });
      }
      if (documentType === 'Invoice') customer.totalSpent = money(customer.totalSpent + totalAmount);
      parentDocument = document.id;
    }
  }

  for (const [index, quantity] of [15, 24, 19, 30, 27, 38].entries()) {
    const date = index === 5 ? now : new Date(now.getFullYear(), now.getMonth() - 5 + index, 18, 12);
    await addSale(customers[index], products[index % 4], quantity, 'Invoice', date, 'Paid');
  }
  await addSale(customers[0], products[2], 12, 'Invoice', daysAgo(55), 'Overdue');
  await addSale(customers[2], products[0], 16, 'Order', daysAgo(2));
  await addSale(customers[3], products[1], 12, 'Order', daysAgo(1));
  await addSale(customers[4], products[3], 18, 'DeliveryNote', daysAgo(1));
  await addSale(customers[5], products[2], 8, 'DeliveryNote', now);
  await Promise.all([...products, ...customers].map(document => document.save()));
}

async function main() {
  const mongo = await MongoMemoryReplSet.create({
    instanceOpts: [{ ip: '127.0.0.1' }],
    replSet: { count: 1, ip: '127.0.0.1', storageEngine: 'wiredTiger' }
  });
  let server;
  const stop = async () => {
    server?.close();
    await mongoose.disconnect();
    await mongo.stop();
  };
  try {
    process.env.NODE_ENV = 'development';
    process.env.JWT_SECRET = randomBytes(32).toString('hex');
    process.env.CORS_ORIGINS = 'http://127.0.0.1:5173,http://localhost:5173';
    delete process.env.OPENAI_API_KEY;
    await mongoose.connect(mongo.getUri('designet_demo'));
    await seed();
    const app = require('../app');
    await new Promise((resolve, reject) => {
      server = app.listen(port, '127.0.0.1', resolve);
      server.once('error', reject);
    });
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    console.log(`Designet ERP demo: http://127.0.0.1:${port} | ${email} / ${password}`);
  } catch (error) {
    await stop();
    throw error;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
