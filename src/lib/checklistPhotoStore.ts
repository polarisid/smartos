// Fotos do checklist de veículo lançadas sem internet, guardadas no aparelho até subirem.

import { openDB, type IDBPDatabase } from "idb";
import type { ChecklistSlot } from "@/lib/vehicleChecklist";

export type ChecklistPhotoSet = {
  slots: Partial<Record<ChecklistSlot, Blob>>;
  extras: { blob: Blob; label?: string }[];
};

const DB_NAME = "smartos-checklist-photos";
const STORE = "photos";

let dbPromise: Promise<IDBPDatabase> | null = null;

function getDb(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, 1, { upgrade(db) { db.createObjectStore(STORE); } });
  }
  return dbPromise;
}

export async function putChecklistPhotos(checklistId: string, photos: ChecklistPhotoSet): Promise<void> {
  const db = await getDb();
  await db.put(STORE, photos, checklistId);
}

/** null = o aparelho perdeu as fotos (o checklist não tem como subir). */
export async function getChecklistPhotos(checklistId: string): Promise<ChecklistPhotoSet | null> {
  try {
    return ((await (await getDb()).get(STORE, checklistId)) as ChecklistPhotoSet | undefined) ?? null;
  } catch (e) {
    console.warn("Banco local indisponível ao ler as fotos do checklist", e);
    return null;
  }
}

export async function deleteChecklistPhotos(checklistId: string): Promise<void> {
  try { await (await getDb()).delete(STORE, checklistId); } catch { /* sobra no aparelho, sem efeito */ }
}
