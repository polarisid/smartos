// Fotos de abastecimentos lançados sem internet, guardadas no aparelho até subirem.

import { openDB, type IDBPDatabase } from "idb";

export type FuelPhotos = { panel?: Blob; panelAfter?: Blob; receipt?: Blob };

const DB_NAME = "smartos-fuel-photos";
const STORE = "photos";

let dbPromise: Promise<IDBPDatabase> | null = null;

function getDb(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, 1, { upgrade(db) { db.createObjectStore(STORE); } });
  }
  return dbPromise;
}

export async function putFuelPhotos(logId: string, photos: FuelPhotos): Promise<void> {
  if (!photos.panel && !photos.panelAfter && !photos.receipt) return;
  const db = await getDb();
  await db.put(STORE, photos, logId);
}

/** Se o aparelho perdeu as fotos, o abastecimento sobe sem elas (e entra com ressalva). */
export async function getFuelPhotos(logId: string): Promise<FuelPhotos> {
  try {
    return ((await (await getDb()).get(STORE, logId)) as FuelPhotos | undefined) ?? {};
  } catch (e) {
    console.warn("Banco local indisponível ao ler as fotos do abastecimento", e);
    return {};
  }
}

export async function deleteFuelPhotos(logId: string): Promise<void> {
  try { await (await getDb()).delete(STORE, logId); } catch { /* sobra no aparelho, sem efeito */ }
}
