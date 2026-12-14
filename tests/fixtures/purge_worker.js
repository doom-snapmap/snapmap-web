import { UnitRegistry } from '../../api/mods_registry.js';
export { default, CommunityQuota, ModChecker } from '../../api/worker.js';

// Advance only the stream deadline. Production has no clock override or force-drain route.
export class PurgeRegistry extends UnitRegistry {
  async drain() {
    const { sql } = this.ctx.storage;
    const { due } = sql.exec('SELECT min(after) AS due FROM dead_later').toArray()[0];
    const alarm = await this.ctx.storage.getAlarm();
    sql.exec('UPDATE dead_later SET after=1');
    await this.alarm();
    return { due, alarm };
  }
}
