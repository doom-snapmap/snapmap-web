// Entry point for the loopback identity and challenge simulator.
import website from '../api/worker.js';
export { CommunityQuota, UnitRegistry, ModChecker, ReleaseSync } from '../api/worker.js';

export default {
  scheduled: website.scheduled,
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.hostname !== '127.0.0.1' || env.LOCAL_DEVELOPMENT !== '1') return new Response(null, { status: 403 });
    if (url.pathname === '/__local/widget.js' || url.pathname === '/__local/challenge') {
      return env.LOCAL_WIDGET.fetch(request);
    }
    const response = await website.fetch(request, env, ctx);
    if (!/^\/(discussions|community|workshop)(?:\/|$)/.test(url.pathname) || !response.headers.get('Content-Type')?.startsWith('text/html'))
      return response;
    return new HTMLRewriter()
      .on('script[src="https://challenges.cloudflare.com/turnstile/v0/api.js"]', {
        element(tag) {
          tag.setAttribute('src', '/__local/widget.js');
        }
      })
      .transform(response);
  }
};
