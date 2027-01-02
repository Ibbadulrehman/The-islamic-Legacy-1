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

export async function deleteCategory(id: string): Promise<boolean> {
  await deleteFirestoreDoc('categories', id, { strict: true });

  const db = readDb();
  const initialLen = db.categories.length;
  db.categories = db.categories.filter((c) => c.id !== id);
  const localDeleted = db.categories.length !== initialLen;
  if (localDeleted) {
    writeDb(db);
  }
  return localDeleted || Boolean(firestore);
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

  if (options?.newArrival
