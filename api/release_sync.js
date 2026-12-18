import { DurableObject } from 'cloudflare:workers';
import { refreshReleases } from './product_releases.js';
import { enqueueRelease, runReleaseBatch } from './release_queue.js';

export class ReleaseSync extends DurableObject {
  enqueue(delivery) {
    return enqueueRelease(this.ctx.storage, delivery);
  }

  alarm() {
    return runReleaseBatch(this.ctx.storage, () => refreshReleases(this.env));
  }
}
