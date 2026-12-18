// One short delay combines a publication's related deliveries. Only work
// that failed gets another alarm. A quiet repository makes no requests.
const SETTLE_MS = 5000;
const RETRIES_MS = [30_000, 120_000, 600_000, 3_600_000, 21_600_000];
const HISTORY = 64;

export async function enqueueRelease(storage, delivery) {
  const kv = storage.kv;
  const pending = kv.get('pending') || [];
  if (pending.includes(delivery) || kv.get('done')?.includes(delivery)) return;
  kv.put('pending', [...pending, delivery].slice(-HISTORY));
  if (!pending.length) await storage.setAlarm(Date.now() + SETTLE_MS);
}

export async function runReleaseBatch(storage, refresh) {
  const kv = storage.kv;
  const batch = kv.get('pending');
  if (!batch?.length) return;
  try {
    await refresh();
  } catch (error) {
    const attempt = kv.get('attempt') || 0;
    console.error('refreshReleases failed', attempt + 1, error.message);
    if (attempt < RETRIES_MS.length) {
      kv.put('attempt', attempt + 1);
      await storage.setAlarm(Math.max(Date.now() + RETRIES_MS[attempt], error.retryAt || 0));
      return;
    }
    // Leave exhausted deliveries eligible for manual GitHub redelivery.
    return finishBatch(storage, batch, false);
  }
  return finishBatch(storage, batch, true);
}

async function finishBatch(storage, batch, succeeded) {
  const kv = storage.kv;
  // A delivery received during the GitHub request needs a fresh read.
  const next = kv.get('pending').filter(id => !batch.includes(id));
  kv.delete('attempt');
  if (succeeded) kv.put('done', [...(kv.get('done') || []), ...batch].slice(-HISTORY));
  if (next.length) {
    kv.put('pending', next);
    await storage.setAlarm(Date.now() + SETTLE_MS);
  } else kv.delete('pending');
}
