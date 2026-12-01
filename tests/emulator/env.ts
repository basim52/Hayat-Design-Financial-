import { initializeApp, deleteApp, type FirebaseApp } from 'firebase/app';
import { getFirestore, connectFirestoreEmulator, type Firestore } from 'firebase/firestore';

export const PROJECT = 'demo-hayat';
export const HOST = '127.0.0.1';
export const PORT = 8085;
const apps: FirebaseApp[] = [];
let n = 0;

export function client(uid: string | null, email?: string): Firestore {
  const app = initializeApp({ projectId: PROJECT, apiKey: 'demo-key' }, `t${n++}`);
  apps.push(app);
  const db = getFirestore(app);
  connectFirestoreEmulator(db, HOST, PORT, uid ? { mockUserToken: { sub: uid, user_id: uid, email, email_verified: true } as any } : undefined);
  return db;
}

export const ABU = { uid: 'abu-uid', email: 'basim5252@gmail.com' };
export const UMM = { uid: 'umm-uid', email: 'Hayatalzaki@gmail.com' };
export const STRANGER = { uid: 'x-uid', email: 'someone@example.com' };

export async function clearDb() {
  const res = await fetch(`http://${HOST}:${PORT}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  if (!res.ok) throw new Error(`clear failed ${res.status}`);
}

export async function closeAll() { await Promise.all(apps.splice(0).map(a => deleteApp(a))); }

export async function denied(p: Promise<unknown>) {
  try { await p; } catch (e: any) { if (e?.code === 'permission-denied') return; throw e; }
  throw new Error('expected permission-denied');
}
