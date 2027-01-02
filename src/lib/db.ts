import fs from 'fs';
import os from 'os';
import path from 'path';
import { Category, Product, Coupon, StoreSettings, Order, Review } from '@/types';
import {
  INITIAL_CATEGORIES,
  INITIAL_PRODUCTS,
  INITIAL_COUPONS,
  INITIAL_SETTINGS,
  INITIAL_ORDERS,
  INITIAL_REVIEWS,
} from '@/data/initialData';
import { firestore } from '@/lib/firebase';
import { collection, getDocs, getDoc, doc, setDoc, deleteDoc } from 'firebase/firestore';

interface DatabaseSchema {
  categories: Category[];
  products: Product[];
  coupons: Coupon[];
  settings: StoreSettings;
  orders: Order[];
  reviews: Review[];
}

const DB_FILE_PATH = path.join(process.cwd(), 'src', 'data', 'db.json');
const TMP_DB_FILE_PATH = path.join(os.tmpdir(), 'the-islamic-legacy-db.json');

// In-memory cache for fast access and serverless fallback
let memoryDb: DatabaseSchema | null = null;
let isReadOnlyBundle = false;

function stripUndefined<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function normalizeParsedDb(parsed: any): DatabaseSchema {
  return {
    categories: parsed.categories || INITIAL_CATEGORIES,
    products: parsed.products || INITIAL_PRODUCTS,
    coupons: parsed.coupons || INITIAL_COUPONS,
    settings: parsed.settings || INITIAL_SETTINGS,
    orders: parsed.orders || INITIAL_ORDERS,
    reviews: parsed.reviews || INITIAL_REVIEWS,
  };
}

function getInitialData(): DatabaseSchema {
  return {
    categories: [...INITIAL_CATEGORIES],
    products: [...INITIAL_PRODUCTS],
    coupons: [...INITIAL_COUPONS],
    settings: { ...INITIAL_SETTINGS },
    orders: [...INITIAL_ORDERS],
    reviews: [...INITIAL_REVIEWS],
  };
}

export function readDb(): DatabaseSchema {
  const runningReadOnly = isReadOnlyBundle || Boolean(process.env.VERCEL);

  if (runningReadOnly) {
    if (memoryDb) return memoryDb;
    try {
      if (fs.existsSync(TMP_DB_FILE_PATH)) {
        const tmpContent = fs.readFileSync(TMP_DB_FILE_PATH, 'utf-8');
        const parsedTmp = normalizeParsedDb(JSON.parse(tmpContent));
        memoryDb = parsedTmp;
        return parsedTmp;
      }
    } catch (err) {
      console.warn('Could not read tmp db:', err);
    }
  }

  try {
    if (fs.existsSync(DB_FILE_PATH)) {
      const content = fs.readFileSync(DB_FILE_PATH, 'utf-8');
      const parsed = normalizeParsedDb(JSON.parse(content));
      memoryDb = parsed;
      return parsed;
    }
  } catch (err) {
    console.warn('Could not read db.json, falling back to initial data:', err);
  }

  if (memoryDb) {
    return memoryDb;
  }

  const initial = getInitialData();
  memoryDb = initial;
  writeDb(initial);
  return memoryDb;
}

export function writeDb(data: DatabaseSchema): boolean {
  memoryDb = data;
  const serialized = JSON.stringify(data, null, 2);
  try {
    const dir = path.dirname(DB_FILE_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(DB_FILE_PATH, serialized, 'utf-8');
    return true;
  } catch (err) {
    isReadOnlyBundle = true;
    try {
      fs.writeFileSync(TMP_DB_FILE_PATH, serialized, 'utf-8');
      return true;
    } catch (tmpErr) {
      console.error('Failed to write db.json and tmp fallback:', err, tmpErr);
      return false;
    }
  }
}

// Helper to fetch an entire Firestore collection safely with timeout & local fallback
async function fetchFirestoreCollection<T>(name: string): Promise<T[] | null> {
  if (!firestore) return null;
  try {
    const snap = await getDocs(collection(firestore, name));
    const list: T[] = [];
    snap.forEach((d) => list.push(d.data() as T));
    return list;
  } catch (err) {
    console.error(`[DB ERROR] Failed to fetch collection ${name}:`, err);
    return null;
  }
}

async function writeFirestoreDoc(
  col: string,
  id: string,
  data: any,
  options?: { strict?: boolean }
): Promise<void> {
  if (!firestore) {
    const msg = `[DB ERROR] Firestore is not initialized for ${col}/${id}`;
    if (options?.strict) throw new Error(msg);
    console.error(msg);
    return;
  }
  try {
    await setDoc(doc(firestore, col, id), stripUndefined(data));
  } catch (err: any) {
    console.error(`[DB ERROR] Failed to write ${col}/${id} to Firestore:`, err);
    if (options?.strict) {
      throw new Error(err?.message || `Firestore write failed for ${col}/${id}`);
    }
  }
}

async function deleteFirestoreDoc(
  col: string,
  id: string,
  options?: { strict?: boolean }
): Promise<void> {
  if (!firestore) {
    const msg = `[DB ERROR] Firestore is not initialized for ${col}/${id}`;
    if (options?.strict) throw new Error(msg);
    console.error(msg);
    return;
  }
  try {
    await deleteDoc(doc(firestore, col, id));
  } catch (err: any) {
    console.error(`[DB ERROR] Failed to delete ${col}/${id} from Firestore:`, err);
    if (options?.strict) {
      throw new Error(err?.message || `Firestore delete failed for ${col}/${id}`);
    }
  }
}

// ----------------- Category Operations -----------------
export async function getCategories(): Promise<Category[]> {
  const remote = await fetchFirestoreCollection<Category>('categories');
  if (remote && remote.length > 0) {
    return remote.sort((a, b) => (a.order || 0) - (b.order || 0));
  }
  const db = readDb();
  return [...db.categories].sort((a, b) => (a.order || 0) - (b.order || 0));
}

export async function getCategoryBySlug(slug: string): Promise<Category | null> {
  const categories = await getCategories();
  return categories.find((c) => c.slug === slug) || null;
}

export async function saveCategory(category: Category): Promise<Category> {
  await writeFirestoreDoc('categories', category.id, category, { strict: true });

  const db = readDb();
  const index = db.categories.findIndex((c) => c.id === category.id);
  if (index >= 0) {
    db.categories[index] = { ...category };
  } else {
    db.categories.push(category);
  }
  writeDb(db);
  return category;
}

export async function deleteCategory(idOrSlug: string): Promise<boolean> {
  const targetKey = idOrSlug.trim();
  const db = readDb();

  const existing = db.categories.find(
    (c) => c.id === targetKey || c.slug === targetKey
  );

  const idsToTry = new Set<string>([targetKey]);
  if (existing?.id) idsToTry.add(existing.id);
  if (existing?.slug) idsToTry.add(existing.slug);

  let firestoreDeleted = false;

  if (firestore) {
    try {
      const snap = await getDocs(collection(firestore, 'categories'));
      snap.forEach((d) => {
        const data = d.data() as Partial<Category>;
        if (
          d.id === targetKey ||
          data.id === targetKey ||
          data.slug === targetKey ||
          (existing && (d.id === existing.id || data.slug === existing.slug))
        ) {
          idsToTry.add(d.id);
        }
      });
    } catch (err) {
      console.error('[DB ERROR] Failed to scan categories before delete:', err);
    }

    for (const docId of idsToTry) {
      try {
        await deleteFirestoreDoc('categories', docId, { strict: true });
        firestoreDeleted = true;
      } catch (err) {
        // Ignore missing doc IDs; keep trying remaining candidate keys
        console.warn(`[DB WARN] Category delete skipped for ${docId}:`, err);
      }
    }
  }

  const initialLen = db.categories.length;
  db.categories = db.categories.filter(
    (c) => !idsToTry.has(c.id) && (!c.slug || !idsToTry.has(c.slug))
  );
  const localDeleted = db.categories.length !== initialLen;

  if (localDeleted) {
    writeDb(db);
  }

  return localDeleted || firestoreDeleted;
}

// ----------------- Product Operations -----------------
export async function getProducts(options?: {
  categoryId?: string;
  categorySlug?: string;
  featured?: boolean;
  bestseller?: boolean;
  newArrival?: boolean;
  search?: string;
  status?: 'published' | 'draft' | 'all';
}): Promise<Product[]> {
  const remoteProducts = await fetchFirestoreCollection<Product>('products');
  const db = readDb();
  let list = remoteProducts && remoteProducts.length > 0 ? [...remoteProducts] : [...db.products];

  // Default to published only unless explicitly requested
  if (options?.status !== 'all') {
    const requiredStatus = options?.status || 'published';
    list = list.filter((p) => p.status === requiredStatus);
  }

  if (options?.categoryId) {
    list = list.filter((p) => p.categoryId === options.categoryId);
  }

  if (options?.categorySlug) {
    const categories = await getCategories();
    const cat = categories.find((c) => c.slug === options.categorySlug);
    if (cat) {
      list = list.filter((p) => p.categoryId === cat.id);
    }
  }

  if (options?.featured !== undefined) {
    list = list.filter((p) => p.featured === options.featured);
  }

  if (options?.bestseller !== undefined) {
    list = list.filter((p) => p.bestseller === options.bestseller);
  }

  if (options?.newArrival !== undefined) {
    list = list.filter((p) => p.newArrival === options.newArrival);
  }

  if (options?.search) {
    const q = options.search.toLowerCase().trim();
    list = list.filter((p) => {
      const inName = p.name.toLowerCase().includes(q);
      const inDesc = p.description.toLowerCase().includes(q);
      const inCat = p.categoryName?.toLowerCase().includes(q);
      const inSku = p.sku.toLowerCase().includes(q);
      const inKeywords = p.searchKeywords?.some((k) => k.toLowerCase().includes(q));
      return inName || inDesc || inCat || inSku || inKeywords;
    });
  }

  return list;
}

export async function getProductBySlug(slug: string): Promise<Product | null> {
  const products = await getProducts({ status: 'all' });
  return products.find((p) => p.slug === slug) || null;
}

export async function getProductById(id: string): Promise<Product | null> {
  const products = await getProducts({ status: 'all' });
  return products.find((p) => p.id === id) || null;
}

export async function saveProduct(product: Product): Promise<Product> {
  const db = readDb();
  const categories = await getCategories();
  const cat = categories.find((c) => c.id === product.categoryId);
  if (cat) {
    product.categoryName = cat.name;
  }

  const now = new Date().toISOString();
  const index = db.products.findIndex((p) => p.id === product.id);
  const savedProd: Product =
    index >= 0
      ? { ...product, updatedAt: now }
      : { ...product, createdAt: product.createdAt || now, updatedAt: now };

  // Strict Firestore write first so failures are not masked as "saved"
  await writeFirestoreDoc('products', savedProd.id, savedProd, { strict: true });

  if (index >= 0) {
    db.products[index] = savedProd;
  } else {
    db.products.push(savedProd);
  }
  writeDb(db);
  return savedProd;
}

export async function deleteProduct(id: string): Promise<boolean> {
  await deleteFirestoreDoc('products', id, { strict: true });

  const db = readDb();
  const initialLen = db.products.length;
  db.products = db.products.filter((p) => p.id !== id);
  const localDeleted = db.products.length !== initialLen;
  if (localDeleted) {
    writeDb(db);
  }
  return localDeleted || Boolean(firestore);
}

// ----------------- Coupon Operations -----------------
export async function getCoupons(): Promise<Coupon[]> {
  const remote = await fetchFirestoreCollection<Coupon>('coupons');
  if (remote && remote.length > 0) {
    return remote;
  }
  const db = readDb();
  return db.coupons;
}

export async function getCouponByCode(code: string): Promise<Coupon | null> {
  const coupons = await getCoupons();
  const normalized = code.trim().toUpperCase();
  return coupons.find((c) => c.code.toUpperCase() === normalized) || null;
}

export async function saveCoupon(coupon: Coupon): Promise<Coupon> {
  const db = readDb();
  coupon.code = coupon.code.trim().toUpperCase();
  const index = db.coupons.findIndex((c) => c.id === coupon.id || c.code === coupon.code);
  if (index >= 0) {
    db.coupons[index] = { ...coupon };
  } else {
    db.coupons.push(coupon);
  }
  writeDb(db);
  await writeFirestoreDoc('coupons', coupon.code, coupon);
  return coupon;
}

export async function deleteCoupon(id: string): Promise<boolean> {
  const db = readDb();
  const target = db.coupons.find((c) => c.id === id);
  const initialLen = db.coupons.length;
  db.coupons = db.coupons.filter((c) => c.id !== id);
  const localDeleted = db.coupons.length !== initialLen;
  if (localDeleted) {
    writeDb(db);
  }
  if (target) {
    await deleteFirestoreDoc('coupons', target.code);
  }
  return localDeleted || Boolean(firestore);
}

export async function incrementCouponUsage(code: string): Promise<void> {
  const coupon = await getCouponByCode(code);
  if (coupon) {
    coupon.usedCount = (coupon.usedCount || 0) + 1;
    await saveCoupon(coupon);
  }
}

// ----------------- Order Operations -----------------
export async function getOrders(): Promise<Order[]> {
  const remote = await fetchFirestoreCollection<Order>('orders');
  if (remote !== null) {
    return [...remote].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }
  const db = readDb();
  return [...db.orders].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

export async function getOrderById(id: string): Promise<Order | null> {
  const orders = await getOrders();
  return orders.find((o) => o.id === id) || null;
}

export async function getOrderByNumber(orderNumber: string): Promise<Order | null> {
  const orders = await getOrders();
  return orders.find((o) => o.orderNumber === orderNumber) || null;
}

export async function createOrder(order: Order): Promise<Order> {
  const db = readDb();
  db.orders.unshift(order);

  // Decrement stock for ordered items (checking live product list first)
  for (const item of order.items) {
    const product = await getProductById(item.productId);
    if (product) {
      product.stock = Math.max(0, product.stock - item.quantity);
      await saveProduct(product);
    }
  }

  // Increment coupon usage if used
  if (order.couponCode) {
    await incrementCouponUsage(order.couponCode);
  }

  writeDb(db);
  await writeFirestoreDoc('orders', order.id, order);
  return order;
}

export async function updateOrderStatus(
  id: string,
  orderStatus: Order['orderStatus'],
  paymentStatus?: Order['paymentStatus']
): Promise<Order | null> {
  const db = readDb();
  let order = db.orders.find((o) => o.id === id);
  if (!order) {
    const remoteOrders = await getOrders();
    order = remoteOrders.find((o) => o.id === id);
    if (order) db.orders.unshift(order);
  }
  if (order) {
    order.orderStatus = orderStatus;
    if (paymentStatus) {
      order.paymentStatus = paymentStatus;
    }
    writeDb(db);
    await writeFirestoreDoc('orders', order.id, order);
    return order;
  }
  return null;
}

export async function deleteOrder(id: string): Promise<boolean> {
  const db = readDb();
  const initialLen = db.orders.length;
  db.orders = db.orders.filter((o) => o.id !== id);
  const localDeleted = db.orders.length !== initialLen;
  if (localDeleted) {
    writeDb(db);
  }
  await deleteFirestoreDoc('orders', id);
  return localDeleted || Boolean(firestore);
}

// ----------------- Settings Operations -----------------
export async function getSettings(): Promise<StoreSettings> {
  if (firestore) {
    try {
      const snap = await getDoc(doc(firestore, 'settings', 'store'));
      if (snap.exists()) {
        return snap.data() as StoreSettings;
      }
    } catch {
      // Fallback to local db
    }
  }
  const db = readDb();
  return db.settings;
}

export async function updateSettings(settings: Partial<StoreSettings>): Promise<StoreSettings> {
  const db = readDb();
  const current = await getSettings();
  db.settings = { ...current, ...settings };
  writeDb(db);
  await writeFirestoreDoc('settings', 'store', db.settings);
  return db.settings;
}

// ----------------- Review Operations -----------------
export async function getReviews(options?: {
  productId?: string;
  status?: 'approved' | 'pending' | 'hidden' | 'all';
}): Promise<Review[]> {
  const remote = await fetchFirestoreCollection<Review>('reviews');
  const db = readDb();
  let list = remote !== null ? [...remote] : [...(db.reviews || [])];

  if (options?.status !== 'all') {
    const requiredStatus = options?.status || 'approved';
    list = list.filter((r) => r.status === requiredStatus);
  }

  if (options?.productId) {
    list = list.filter((r) => r.productId === options.productId);
  }

  return list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function saveReview(review: Review): Promise<Review> {
  const db = readDb();
  if (!db.reviews) db.reviews = [];
  const index = db.reviews.findIndex((r) => r.id === review.id);
  if (index >= 0) {
    db.reviews[index] = { ...review };
  } else {
    db.reviews.unshift(review);
  }
  writeDb(db);
  await writeFirestoreDoc('reviews', review.id, review);
  return review;
}

export async function deleteReview(id: string): Promise<boolean> {
  const db = readDb();
  if (!db.reviews) db.reviews = [];
  const initialLen = db.reviews.length;
  db.reviews = db.reviews.filter((r) => r.id !== id);
  const localDeleted = db.reviews.length !== initialLen;
  if (localDeleted) {
    writeDb(db);
  }
  await deleteFirestoreDoc('reviews', id);
  return localDeleted || Boolean(firestore);
}
