import worker from '../api/worker.js';
import { reconcileWorkshop } from '../api/workshop.js';
import { UnitRegistry } from '../api/mods_registry.js';
export { ModChecker, CommunityQuota } from '../api/worker.js';

// Only this test entrypoint exposes claim membership and stops after selected durable writes.
export class InspectRegistry extends UnitRegistry {
  claimed(ref) {
    return this.s.sql
      .exec(
        'SELECT cu.unit FROM map_claim c JOIN map_claim_unit cu ON cu.claim=c.id WHERE c.ref=? ORDER BY cu.unit',
        ref
      )
      .toArray()
      .map((row) => row.unit);
  }
}
function instrument(env, stop, hold) {
  const trace = [];
  let interrupted = false;
  async function after(promise, label) {
    const result = await promise;
    trace.push(label);
    if (trace.length === hold) await env.GATE.fetch('http://gate.local/hold');
    if (trace.length === stop) {
      interrupted = true;
      throw new Error('Stopped after ' + label);
    }
    return result;
  }
  const raw = env.DB;
  const statements = new WeakMap();
  function statement(s, sql) {
    const wrapped = new Proxy(s, {
      get(target, field) {
        if (field === 'bind') return (...args) => statement(target.bind(...args), sql);
        if (['all', 'first', 'run'].includes(field) && /^\s*(?:INSERT|UPDATE|DELETE)/i.test(sql))
          return (...args) => after(target[field](...args), 'D1 ' + sql.trim().split(/\s+/).slice(0, 3).join(' '));
        return typeof target[field] === 'function' ? target[field].bind(target) : target[field];
      }
    });
    statements.set(wrapped, s);
    return wrapped;
  }
  const DB = {
    prepare: (sql) => statement(raw.prepare(sql), sql),
    batch: (batch) => after(raw.batch(batch.map((s) => statements.get(s) || s)), 'D1 catalog transaction')
  };
  const ns = env.UNIT_REGISTRY;
  const UNIT_REGISTRY = {
    idFromName: (name) => ns.idFromName(name),
    get: (id) => {
      const stub = ns.get(id);
      return new Proxy(stub, {
        get(target, method) {
          if (method === 'workshopClaim' || method === 'workshopBlocks')
            return (...args) => after(target[method](...args), 'DO ' + method);
          return (...args) => target[method](...args);
        }
      });
    }
  };
  return { env: { ...env, DB, UNIT_REGISTRY }, trace, stopped: () => interrupted };
}
export default {
  async fetch(req, env, ctx) {
    if (!req.headers.has('X-Test-Stop')) return worker.fetch(req, env, ctx);
    const probe = instrument(env, Number(req.headers.get('X-Test-Stop')), Number(req.headers.get('X-Test-Hold')));
    let res;
    try {
      if (new URL(req.url).pathname === '/__reconcile') {
        await reconcileWorkshop(probe.env);
        res = Response.json({ ok: true });
      } else res = await worker.fetch(req, probe.env, ctx);
    } catch (err) {
      if (!probe.stopped()) throw err;
    }
    if (probe.stopped()) res = Response.json({ stopped: true }, { status: 599 });
    const out = new Response(res.body, res);
    out.headers.set('X-Test-Trace', JSON.stringify(probe.trace));
    return out;
  }
};
