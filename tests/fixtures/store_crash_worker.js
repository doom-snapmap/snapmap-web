/* Miniflare entry point. Cut a request at a named R2/registry boundary while retaining real storage. */
import { UnitRegistry } from '../../api/mods_registry.js';
import { handleMods, purgeMods } from '../../api/mods_store.js';
export { CommunityQuota } from '../../api/quota.js';

export class InspectionRegistry extends UnitRegistry {
  snapshot() {
    const sql = this.ctx.storage.sql;
    return {
      packs: sql.exec('SELECT object FROM pack').toArray().map(row => row.object),
      uploads: sql.exec('SELECT object FROM upload').toArray().map(row => row.object),
      claims: sql.exec('SELECT c.ref,c.state,c.rev,x.unit FROM map_claim c LEFT JOIN map_claim_unit x ON x.claim=c.id').toArray(),
    };
  }
  expire(hash) {
    this.ctx.storage.sql.exec('UPDATE unit SET unclaimed_at=1 WHERE hash=? AND claims=0', hash);
    this.ctx.storage.sql.exec('UPDATE dead_later SET after=1');
  }
  idle(sha) { this.ctx.storage.sql.exec('UPDATE upload SET updated=1 WHERE sha=?', sha); }
}

export default {
  async fetch(request, env, ctx) {
    const db = env.UNIT_REGISTRY.getByName('registry');
    const url = new URL(request.url);
    if (url.pathname === '/snapshot') return Response.json(await db.snapshot());
    if (url.pathname === '/block') {
      const body = await request.json();
      return Response.json(await db.workshopBlocks('cachetst', [body.sha], 'fixture', body.blocked, body.fence));
    }
    if (url.pathname === '/expire') { await db.expire(url.searchParams.get('unit')); return new Response(); }
    if (url.pathname === '/idle') { await db.idle(url.searchParams.get('sha')); return new Response(); }
    const stop = request.headers.get('x-cut');
    let stopped = false, invalidDelete = false;
    function boundary(label) {
      if (label === stop || stopped) {
        stopped = true;
        throw new Error('interrupted at ' + label);
      }
    }
    function intercept(target, prefix) {
      return new Proxy({}, {get(_, method) {
        return async (...args) => {
          const label = prefix + '.' + method;
          boundary('before ' + label);
          if (label === 'r2.delete') {
            const { packs, uploads } = await db.snapshot();
            const keys = Array.isArray(args[0]) ? args[0] : [args[0]];
            for (const key of keys) if (packs.includes(key) || uploads.includes(key)) invalidDelete = true;
          }
          const value = await target[method](...args);
          boundary('after ' + label);
          return value;
        };
      }});
    }
    const bucket = intercept(env.MODS, 'r2');
    const mods = {
      ...env,
      // Exercise the production checker functions in this isolate to place a boundary inside their RPC.
      MOD_CHECKER: undefined,
      MODS: new Proxy({}, {get(_, method) {
        if (method === 'resumeMultipartUpload') return (...args) => intercept(env.MODS.resumeMultipartUpload(...args), 'multipart');
        return bucket[method];
      }}),
      UNIT_REGISTRY: {idFromName: () => 'registry', get: () => intercept(db, 'registry')},
    };
    let response;
    try {
      response = url.pathname === '/purge' ? Response.json(await purgeMods(mods, {now: Date.now() + 172800000})) :
        await handleMods(request, mods, url.pathname, ctx);
    } catch (error) {
      if (!stopped) throw error;
      response = new Response('request interrupted', {status: 503});
    }
    const out = new Response(response.body, response);
    out.headers.set('x-invalid-delete', String(invalidDelete));
    out.headers.set('x-cut-reached', String(stopped));
    return out;
  },
};
