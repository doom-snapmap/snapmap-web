/* Shared download links, screenshot lightbox, guide navigation, mobile menu, the
 * account link and sign-in dialog (every page) and the changelog. Start each
 * feature only when its markup exists.
 * Release notes come from the product's published GitHub Releases: each body is
 * the reviewed CHANGELOG.md entry for that tag, in the changelog grammar
 * (headline, summary, New/Improved/Fixed groups, collapsed line). */

(function () {
  "use strict";

  var REPO = "doom-snapmap/snapmap-plus";
  var API = "/releases/latest";

  /* ---------- 1. download resolver ---------- */

  function resolveDownload() {
    var links = document.querySelectorAll("[data-dl]");
    if (!links.length) return;
    fetchReleases().then(function (rels) {
      if (!rels || !rels.length) return;
      var pick = null;
      for (var i = 0; i < rels.length; i++) {
        if (!rels[i].draft && !rels[i].prerelease) { pick = rels[i]; break; }
      }
      if (!pick) {
        for (var j = 0; j < rels.length; j++) {
          if (!rels[j].draft) { pick = rels[j]; break; }
        }
      }
      if (!pick) return;
      var asset = null;
      for (var k = 0; k < pick.assets.length; k++) {
        if (pick.assets[k].name === "snapmap-plus.exe") { asset = pick.assets[k]; break; }
      }
      if (!asset) return;
      links.forEach(function (a) { a.href = asset.browser_download_url; });
      var ver = document.getElementById("dl-version");
      if (ver) ver.textContent = pick.tag_name;
      var pill = document.getElementById("beta-pill");
      if (pill && pick.prerelease) pill.style.display = "inline-block";
    });
  }

  var releasesPromise = null;
  function fetchReleases() {
    if (!releasesPromise) {
      releasesPromise = fetch(API)
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (data) { return data && data.releases; })
        .catch(function () { return null; });
    }
    return releasesPromise;
  }

  /* ---------- 2. lightbox ---------- */

  function initLightbox() {
    var images = Array.prototype.slice.call(
      document.querySelectorAll(".shot img, .guide-doc img")
    );
    if (!images.length || typeof HTMLDialogElement === "undefined") return;

    var dialog = document.createElement("dialog");
    dialog.className = "lightbox";
    dialog.setAttribute("aria-label", "Image viewer");
    dialog.innerHTML =
      '<figure><img alt=""><figcaption></figcaption></figure>' +
      '<button class="lightbox-close" type="button" aria-label="Close image viewer">&#10005;</button>';
    document.body.appendChild(dialog);

    var img = dialog.querySelector("img");
    var cap = dialog.querySelector("figcaption");
    var current = -1;

    function captionFor(el) {
      var fig = el.closest("figure");
      var fc = fig && fig.querySelector("figcaption");
      if (fc) return fc.textContent;
      return el.getAttribute("alt") || "";
    }

    function show(i) {
      current = (i + images.length) % images.length;
      var src = images[current];
      img.src = src.currentSrc || src.src;
      img.alt = src.getAttribute("alt") || "";
      cap.textContent = captionFor(src);
    }

    images.forEach(function (el, i) {
      el.setAttribute("tabindex", "0");
      el.setAttribute("role", "button");
      el.setAttribute("aria-label", "Expand image: " + (el.getAttribute("alt") || "screenshot"));
      function open() { show(i); dialog.showModal(); }
      el.addEventListener("click", open);
      el.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); }
      });
    });

    dialog.querySelector(".lightbox-close").addEventListener("click", function () {
      dialog.close();
    });
    dialog.addEventListener("click", function (e) {
      if (e.target === dialog) dialog.close(); // backdrop click
    });
    dialog.addEventListener("keydown", function (e) {
      if (e.key === "ArrowRight") show(current + 1);
      if (e.key === "ArrowLeft") show(current - 1);
    });
  }

  /* ---------- 3. guide TOC ---------- */

  function initToc() {
    var toc = document.getElementById("guide-toc-list");
    var doc = document.querySelector(".guide-doc");
    if (!toc || !doc) return;
    var heads = Array.prototype.slice.call(doc.querySelectorAll("h2[id], h3[id]"));
    if (heads.length < 2) {
      var detailsBox = document.getElementById("guide-toc-details");
      var aside = toc.closest(".guide-toc");
      if (aside && aside.querySelector(".guide-hub-nav") && detailsBox) {
        detailsBox.style.display = "none";
      } else if (aside) {
        aside.style.display = "none";
      }
      return;
    }
    /* collapsed by default on small screens (it renders as a block above the doc there) */
    var details = document.getElementById("guide-toc-details");
    if (details && window.matchMedia("(max-width: 960px)").matches) {
      details.removeAttribute("open");
    }

    var links = {};
    heads.forEach(function (h) {
      var li = document.createElement("li");
      li.className = "toc-" + h.tagName.toLowerCase();
      var a = document.createElement("a");
      a.href = "#" + h.id;
      a.textContent = h.textContent;
      li.appendChild(a);
      toc.appendChild(li);
      links[h.id] = a;
    });

    if ("IntersectionObserver" in window) {
      var activeId = null;
      var observer = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            if (activeId && links[activeId]) links[activeId].classList.remove("active");
            activeId = entry.target.id;
            if (links[activeId]) links[activeId].classList.add("active");
          }
        });
      }, { rootMargin: "-80px 0px -70% 0px" });
      heads.forEach(function (h) { observer.observe(h); });
    }
  }

  /* ---------- 4. navigation dropdowns and mobile nav ---------- */

  var NAV_DROPS = {
    guides: {
      key: "sp_nav_guides",
      fallback: "player-guide",
      labels: {
        "player-guide": "Player Guide",
        "modding-guide": "Modding Guide"
      }
    },
    community: {
      key: "sp_nav_community",
      fallback: "workshop",
      labels: {
        "workshop": "Workshop",
        "discussions": "Discussions"
      }
    }
  };

  function initNav() {
    var header = document.querySelector(".site-header");
    if (!header) return;
    var drops = Array.prototype.slice.call(header.querySelectorAll(".nav-drop[data-nav-drop]"));
    var toggle = header.querySelector(".nav-toggle");
    var menu = header.querySelector(".nav-menu");

    function closeDrops(except) {
      drops.forEach(function (d) {
        if (d !== except) d.removeAttribute("open");
      });
    }

    function syncDrop(drop, persistActive) {
      var cfg = NAV_DROPS[drop.getAttribute("data-nav-drop")];
      if (!cfg) return;
      var labelEl = drop.querySelector(".nav-drop-label");
      if (!labelEl) return;
      var active = drop.querySelector('.nav-drop-menu a[aria-current="page"]');
      var pick = active && active.getAttribute("data-nav-pick");
      if (pick && cfg.labels[pick]) {
        labelEl.textContent = cfg.labels[pick];
        if (persistActive) {
          try { localStorage.setItem(cfg.key, pick); } catch (_) {}
        }
        return;
      }
      var saved = null;
      try { saved = localStorage.getItem(cfg.key); } catch (_) {}
      var chosen = saved && cfg.labels[saved] ? saved : cfg.fallback;
      labelEl.textContent = cfg.labels[chosen];
    }

    drops.forEach(function (drop) {
      syncDrop(drop, true);
      drop.addEventListener("toggle", function () {
        if (drop.open) closeDrops(drop);
      });
      drop.addEventListener("click", function (e) {
        var link = e.target.closest && e.target.closest("a[data-nav-pick]");
        if (!link) return;
        var cfg = NAV_DROPS[drop.getAttribute("data-nav-drop")];
        var pick = link.getAttribute("data-nav-pick");
        if (cfg && cfg.labels[pick]) {
          try { localStorage.setItem(cfg.key, pick); } catch (_) {}
          var labelEl = drop.querySelector(".nav-drop-label");
          if (labelEl) labelEl.textContent = cfg.labels[pick];
        }
        drop.removeAttribute("open");
      });
      drop.addEventListener("keydown", function (e) {
        var items = Array.prototype.slice.call(drop.querySelectorAll(".nav-drop-menu a"));
        if (!items.length) return;
        var summary = drop.querySelector(".nav-drop-btn");
        if (e.target === summary && e.key === "ArrowDown") {
          e.preventDefault();
          drop.open = true;
          items[0].focus();
          return;
        }
        var idx = items.indexOf(e.target);
        if (idx >= 0 && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
          e.preventDefault();
          var next = e.key === "ArrowDown" ? (idx + 1) % items.length : (idx - 1 + items.length) % items.length;
          items[next].focus();
        }
      });
    });

    window.addEventListener("storage", function (e) {
      drops.forEach(function (drop) {
        var cfg = NAV_DROPS[drop.getAttribute("data-nav-drop")];
        if (cfg && e.key === cfg.key) syncDrop(drop, false);
      });
    });

    function setOpen(open) {
      header.classList.toggle("nav-open", open);
      if (toggle) toggle.setAttribute("aria-expanded", open ? "true" : "false");
      if (!open) closeDrops(null);
    }

    if (toggle && menu) {
      toggle.addEventListener("click", function () {
        setOpen(!header.classList.contains("nav-open"));
      });

      // a tap on any menu link dismisses the panel
      menu.addEventListener("click", function (e) {
        if (e.target.closest("a")) setOpen(false);
      });

      // widening back to the desktop layout resets state
      var mq = window.matchMedia("(min-width: 961px)");
      var onChange = function (e) { if (e.matches) setOpen(false); };
      if (mq.addEventListener) mq.addEventListener("change", onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }

    // Escape closes an open dropdown first, then the mobile panel
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      var openDrop = null;
      for (var i = 0; i < drops.length; i++) {
        if (drops[i].open) { openDrop = drops[i]; break; }
      }
      if (openDrop) {
        openDrop.removeAttribute("open");
        var btn = openDrop.querySelector(".nav-drop-btn");
        if (btn) btn.focus();
        return;
      }
      if (header.classList.contains("nav-open")) {
        setOpen(false);
        if (toggle) toggle.focus();
      }
    });

    // a tap outside closes open dropdowns and the mobile panel
    document.addEventListener("click", function (e) {
      drops.forEach(function (d) {
        if (d.open && !d.contains(e.target)) d.removeAttribute("open");
      });
      if (header.classList.contains("nav-open") && !header.contains(e.target)) {
        setOpen(false);
      }
    });
  }


  /* ---------- 4b. account slot, sign-in dialog, account menu, avatars ---------- */

  var TONES = ["gold", "violet", "blue", "teal", "green", "rust", "module"];
  /* Same test as avatarSrc() in api/site_shell.js: an https picture or an uploaded one. */
  var AVATAR_PATH = /^\/account\/avatar\/[0-9a-f]{32}\.(?:png|jpg|webp)$/;

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    (children || []).forEach(function (c) {
      node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    });
    return node;
  }

  /* Same tint as tone() in api/site_shell.js. */
  function toneOf(seed) {
    var h = 0;
    Array.from(String(seed == null ? "" : seed)).forEach(function (c) {
      h = (h * 31 + c.codePointAt(0)) >>> 0;
    });
    return TONES[h % TONES.length];
  }

  /* Same markup as avatar() in api/site_shell.js; names and URLs only via textContent/setAttribute. */
  function avatarNode(person, size) {
    var name = String(person.display || person.name || person.handle || "?");
    var initial = (Array.from(name.trim())[0] || "?").toUpperCase();
    var node = el("span", {
      "class": "avatar avatar-" + size + " tone-" + toneOf(person.handle || person.login || name),
      "aria-hidden": "true"
    }, [initial]);
    var src = String(person.avatar || person.avatarUrl || "");
    if (/^https:\/\//.test(src) || AVATAR_PATH.test(src)) {
      node.appendChild(el("img", { src: src, alt: "", loading: "lazy", referrerpolicy: "no-referrer" }));
    }
    return node;
  }

  /* Same markup as accountLink() in api/site_shell.js. */
  function accountLinkNode(account) {
    var link = el("a", { "class": "account-link", href: "/account", title: "Your account" }, [
      avatarNode(account, "sm"),
      el("span", { "class": "account-name" }, [String(account.display || account.handle || "")])
    ]);
    if (account.role === "mod" || account.role === "admin") {
      link.appendChild(el("span", { "class": "role-badge" }, ["MOD"]));
    }
    return link;
  }

  /* Static pages ship the signed-out slot; GET /auth/me swaps in the account link. */
  function hydrateAccount() {
    var slot = document.querySelector("[data-account-slot][data-hydrate]");
    if (!slot) return;
    function done() { slot.removeAttribute("data-hydrate"); }
    fetch("/auth/me", { credentials: "same-origin", headers: { Accept: "application/json" } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (account) {
        if (!account || !account.handle) return;
        slot.textContent = "";
        slot.appendChild(accountLinkNode(account));
        var dialog = document.getElementById("signin-dialog");
        if (dialog && dialog.parentNode) dialog.parentNode.removeChild(dialog);
      })
      .catch(function () { /* keep the sign-in link */ })
      .then(done);
  }

  function refreshProviders() {
    var dialog = document.getElementById("signin-dialog");
    if (!dialog) return;
    fetch("/auth/providers", { credentials: "same-origin" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data || !Array.isArray(data.providers)) return;
        dialog.querySelectorAll(".provider-btn[data-provider]").forEach(function (a) {
          a.hidden = data.providers.indexOf(a.getAttribute("data-provider")) < 0;
        });
      })
      .catch(function () { /* keep the server-rendered set */ });
  }

  function safeReturn(value) {
    if (
      typeof value !== "string" ||
      value.charAt(0) !== "/" ||
      value.charAt(1) === "/" ||
      /[\\\s\x00-\x1f\x7f]/.test(value)
    )
      return null;
    try {
      var u = new URL(value, location.origin);
      if (u.origin === location.origin && u.pathname.charAt(0) === "/" && u.pathname.charAt(1) !== "/")
        return u.pathname + u.search + u.hash;
    } catch (err) {
      /* ignore */
    }
    return null;
  }

  function initSignin() {
    if (location.pathname === "/auth/signin") {
      try {
        var q = new URLSearchParams(location.search);
        if (q.has("error")) {
          q.delete("error");
          var rest = q.toString();
          history.replaceState(null, "", location.pathname + (rest ? "?" + rest : "") + location.hash);
        }
      } catch (_) {}
    }
    var dialog = document.getElementById("signin-dialog");
    if (!dialog || typeof dialog.showModal !== "function") return;

    document.addEventListener("click", function (e) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      var trigger = e.target.closest && e.target.closest("[data-signin-open]");
      if (!trigger || !document.body.contains(dialog)) return;
      e.preventDefault();
      var back = null;
      try { back = safeReturn(new URL(trigger.href, location.href).searchParams.get("return")); } catch (err) { back = null; }
      back = back || location.pathname + location.search;
      dialog.querySelectorAll(".provider-btn[data-provider]").forEach(function (a) {
        var base = (a.getAttribute("href") || "").split("?")[0];
        a.setAttribute("href", base + "?return=" + encodeURIComponent(back));
      });
      var header = document.querySelector(".site-header");
      if (header && header.classList.contains("nav-open")) {
        header.classList.remove("nav-open");
        var toggle = header.querySelector(".nav-toggle");
        if (toggle) toggle.setAttribute("aria-expanded", "false");
      }
      if (!dialog.open) dialog.showModal();
    });

    dialog.addEventListener("click", function (e) {
      if (e.target === dialog) dialog.close(); // backdrop click
    });
    refreshProviders();
  }

  /* A sign-out form marked data-logout-form signs out with fetch and reloads; without
     script it posts and follows the redirect. */
  function initLogout() {
    document.addEventListener("submit", function (e) {
      var form = e.target;
      if (!form || !form.matches || !form.matches("[data-logout-form]")) return;
      e.preventDefault();
      fetch("/auth/logout", { method: "POST", credentials: "same-origin", headers: { Accept: "application/json" } })
        .then(function (r) {
          if (!r.ok) throw new Error("logout " + r.status);
          location.reload();
        })
        .catch(function () { form.submit(); });
    });
  }

  /* An avatar image that fails to load leaves the initial. */
  function initAvatars() {
    function watch(img) {
      function drop() { if (img.parentNode) img.parentNode.removeChild(img); }
      if (img.complete && img.currentSrc && img.naturalWidth === 0) { drop(); return; }
      img.addEventListener("error", drop, { once: true });
    }
    function scan(root) {
      if (root.nodeType !== 1) return;
      if (root.matches && root.matches(".avatar img")) watch(root);
      root.querySelectorAll(".avatar img").forEach(watch);
    }
    scan(document.body);
    if (typeof MutationObserver === "function") {
      new MutationObserver(function (records) {
        records.forEach(function (r) { r.addedNodes.forEach(scan); });
      }).observe(document.body, { childList: true, subtree: true });
    }
  }

  /* ---------- 5. changelog ---------- */

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /* Inline Markdown as the changelog grammar allows it: code spans, bold,
   * italics and links. Everything is escaped first. */
  function inline(md) {
    var codes = [];
    var s = esc(md).replace(/`([^`]+)`/g, function (_, code) {
      codes.push(code);
      return "\u0000" + (codes.length - 1) + "\u0000";
    });
    s = s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\s][^*]*)\*(?!\*)/g, "$1<em>$2</em>")
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" rel="noopener">$1</a>');
    return s.replace(/\u0000(\d+)\u0000/g, function (_, i) { return "<code>" + codes[i] + "</code>"; });
  }

  /* The same grammar tools/changelog.py parses in snapmap-plus. */
  function parseNotes(body) {
    var out = { headline: "", summary: "", added: [], improved: [], fixed: [], collapsed: "" };
    var groups = { New: "added", Improved: "improved", Fixed: "fixed" };
    var group = null;
    var summary = [];
    String(body || "").split(/\r?\n/).forEach(function (raw) {
      var line = raw.replace(/\s+$/, "");
      if (!line.trim()) return;
      var m = /^### +(New|Improved|Fixed)\s*$/.exec(line);
      if (m) { group = groups[m[1]]; return; }
      m = /^- +(.*\S)\s*$/.exec(line);
      if (m && group) { out[group].push(m[1]); return; }
      if (group && out[group].length && /^[ \t]/.test(raw)) {
        out[group][out[group].length - 1] += " " + line.trim();
        return;
      }
      m = /^\*\*(.+?)\*\*\s*$/.exec(line);
      if (m && !out.headline) { out.headline = m[1]; return; }
      m = /^_(.+?)_\s*$/.exec(line);
      if (m) { out.collapsed = m[1]; return; }
      if (group === null) summary.push(line.trim());
    });
    out.summary = summary.join(" ");
    return out;
  }

  function longDate(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
  }

  var COPY_BUTTON =
    '<button class="release-copy" type="button" aria-label="Copy changelog" title="Copy changelog" hidden>' +
    /* Lucide copy and check icons; license: assets/lucide-license.txt */
    '<svg class="copy-icon" xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>' +
    '<svg class="check-icon" xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m20 6-11 11-5-5"/></svg>' +
    '</button>';

  var CHANGELOG_PER_PAGE = 10;
  var CHEVRON_LEFT_SVG =
    '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>';
  var CHEVRON_RIGHT_SVG =
    '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>';

  function releaseHtml(rel, isLatest) {
    var notes = parseNotes(rel.body);
    var idAttr = rel.tag_name ? ' id="' + esc(rel.tag_name) + '"' : "";
    var h = '<article class="release"' + idAttr + '><div class="release-head">';
    h += "<h2>" + esc(rel.tag_name) + "</h2>";
    h += '<time datetime="' + esc(rel.published_at || "") + '">' + esc(longDate(rel.published_at)) + "</time>";
    if (rel.prerelease) h += '<span class="tag-pill tag-beta">Beta</span>';
    if (isLatest) h += '<span class="tag-pill tag-latest">Latest</span>';
    h += '</div><div class="release-notes">';
    if (notes.headline) h += "<p><strong>" + inline(notes.headline) + "</strong></p>";
    if (notes.summary) h += "<p>" + inline(notes.summary) + "</p>";
    [["added", "New"], ["improved", "Improved"], ["fixed", "Fixed"]].forEach(function (g) {
      var items = notes[g[0]];
      if (!items.length) return;
      h += "<p><strong>" + g[1] + "</strong></p><ul>";
      items.forEach(function (item) { h += "<li>" + inline(item) + "</li>"; });
      h += "</ul>";
    });
    if (!notes.headline && !notes.summary && !notes.added.length && !notes.improved.length && !notes.fixed.length) {
      /* a body outside the grammar still shows, as plain paragraphs */
      String(rel.body || "").split(/\r?\n\s*\r?\n/).forEach(function (para) {
        if (para.trim()) h += "<p>" + inline(para.trim()) + "</p>";
      });
    }
    if (notes.collapsed) h += "<p><em>" + inline(notes.collapsed) + "</em></p>";
    h += "</div>";
    h += '<pre class="release-markdown" hidden>' + esc(String(rel.body || "").trim()) + "</pre>";
    h += '<div class="release-links"><a href="' + esc(rel.html_url) + '">View on GitHub</a>' + COPY_BUTTON +
      '<span class="release-copy-status" role="status"></span></div>';
    return h + "</article>";
  }

  function changelogPageHref(n) {
    var base = location.pathname || "/changelog";
    return n <= 1 ? base : base + "?page=" + n;
  }

  function changelogPaginationHtml(page, pages) {
    if (pages <= 1) return "";
    function link(n, label, content) {
      var attrs = ' aria-label="' + label + '"';
      if (n < 1 || n > pages) return "<span" + attrs + ' aria-disabled="true">' + content + "</span>";
      if (n === page) return "<span" + attrs + ' aria-current="page">' + content + "</span>";
      return '<a href="' + esc(changelogPageHref(n)) + '" data-changelog-page="' + n + '"' + attrs + ">" + content + "</a>";
    }
    var first = pages <= 7 || page <= 4 ? 1 : Math.min(page - 1, pages - 4);
    var last = pages <= 7 || page >= pages - 3 ? pages : Math.max(page + 1, 5);
    function number(n) { return link(n, "Page " + n, String(n)); }
    var gap = '<span class="wk-gap" aria-hidden="true">&hellip;</span>';
    var buttons = link(page - 1, "Previous page", CHEVRON_LEFT_SVG);
    if (first > 1) buttons += number(1) + gap;
    for (var n = first; n <= last; n++) buttons += number(n);
    if (last < pages) buttons += gap + number(pages);
    buttons += link(page + 1, "Next page", CHEVRON_RIGHT_SVG);
    return '<nav class="wk-pagination" aria-label="Pagination">' + buttons + "</nav>";
  }

  function changelogResultsHtml(total, page, pages) {
    if (pages <= 1) return "";
    var start = (page - 1) * CHANGELOG_PER_PAGE + 1;
    var end = Math.min(total, page * CHANGELOG_PER_PAGE);
    var word = total === 1 ? "release" : "releases";
    return '<div class="wk-results"><span>Showing ' +
      start.toLocaleString("en-US") + "-" + end.toLocaleString("en-US") +
      " of " + total.toLocaleString("en-US") + " " + word + "</span></div>";
  }

  function resolveChangelogPage(shown, pages) {
    var rawHash = String(location.hash || "").replace(/^#/, "");
    if (rawHash) {
      var tag = rawHash;
      try { tag = decodeURIComponent(rawHash); } catch (_) {}
      for (var i = 0; i < shown.length; i++) {
        if (shown[i].tag_name === tag) {
          return { page: Math.floor(i / CHANGELOG_PER_PAGE) + 1, anchor: tag };
        }
      }
    }
    var p = 1;
    try {
      var q = new URLSearchParams(location.search).get("page");
      if (q && /^\d+$/.test(q)) p = parseInt(q, 10);
    } catch (_) {}
    if (!p || p < 1) p = 1;
    if (p > pages) p = pages;
    return { page: p, anchor: "" };
  }

  function initChangelog() {
    var host = document.querySelector("[data-releases]");
    if (!host) return;
    var releasesUrl = "https://github.com/" + REPO + "/releases";
    fetchReleases().then(function (rels) {
      if (!rels) {
        host.innerHTML = '<div class="changelog-fallback">Couldn\u2019t load the release list. See ' +
          '<a href="' + releasesUrl + '">GitHub releases</a>.</div>';
        return;
      }
      var shown = rels.filter(function (r) { return !r.draft; });
      if (!shown.length) {
        host.innerHTML = '<div class="changelog-fallback">No releases yet. Watch ' +
          '<a href="' + releasesUrl + '">GitHub releases</a> for the first one.</div>';
        return;
      }
      var latest = null;
      for (var i = 0; i < shown.length; i++) {
        if (!shown[i].prerelease) { latest = shown[i].tag_name; break; }
      }
      var total = shown.length;
      var pages = Math.max(1, Math.ceil(total / CHANGELOG_PER_PAGE));
      var currentPage = 0;

      function renderPage(page, scrollMode, anchorTag) {
        var clamped = Math.max(1, Math.min(pages, page));
        if (clamped !== currentPage) {
          currentPage = clamped;
          var start = (clamped - 1) * CHANGELOG_PER_PAGE;
          var slice = shown.slice(start, start + CHANGELOG_PER_PAGE);
          host.innerHTML =
            changelogResultsHtml(total, clamped, pages) +
            '<div class="changelog-list">' +
            slice.map(function (r) { return releaseHtml(r, r.tag_name === latest); }).join("") +
            "</div>" +
            changelogPaginationHtml(clamped, pages);
          initChangelogCopy();
        }
        if (anchorTag) {
          var targetEl = document.getElementById(anchorTag);
          if (targetEl && typeof targetEl.scrollIntoView === "function") {
            targetEl.scrollIntoView({ block: "start" });
          }
        } else if (scrollMode === "top") {
          var topNode = host.closest(".page-doc") || host;
          if (topNode && typeof topNode.scrollIntoView === "function") {
            topNode.scrollIntoView({ behavior: "smooth", block: "start" });
          }
        }
      }

      var initial = resolveChangelogPage(shown, pages);
      renderPage(initial.page, "", initial.anchor);

      host.addEventListener("click", function (e) {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        var a = e.target.closest && e.target.closest("a[data-changelog-page]");
        if (!a || !host.contains(a)) return;
        var next = parseInt(a.getAttribute("data-changelog-page"), 10);
        if (!next || next < 1 || next > pages) return;
        e.preventDefault();
        if (typeof history !== "undefined" && typeof history.pushState === "function") {
          history.pushState(null, "", changelogPageHref(next));
        }
        renderPage(next, "top", "");
      });

      function syncFromLocation() {
        var resolved = resolveChangelogPage(shown, pages);
        renderPage(resolved.page, "", resolved.anchor);
      }
      window.addEventListener("popstate", syncFromLocation);
      window.addEventListener("hashchange", syncFromLocation);
    });
  }

  /* ---------- 6. changelog copy ---------- */

  function releaseAnnouncement(release) {
    var parts = [
      "## Snapmap+ " + release.querySelector("h2").textContent.trim(),
      release.querySelector("time").textContent.trim()
    ];
    // Copy the source so inline bold/code retain their exact Markdown boundaries.
    var notes = release.querySelector(".release-markdown").textContent.trim();
    if (notes) parts.push(notes);
    parts.push("[View on GitHub](" + release.querySelector(".release-links a").href + ")");
    return parts.join("\n\n");
  }

  function initChangelogCopy() {
    if (!navigator.clipboard || !navigator.clipboard.writeText) return;
    document.querySelectorAll(".release-copy").forEach(function (button) {
      var release = button.closest(".release");
      var status = release.querySelector(".release-copy-status");
      var label = "Copy changelog for " + release.querySelector("h2").textContent.trim();
      var resetTimer;
      var copying = false;
      button.hidden = false;
      button.setAttribute("aria-label", label);
      button.addEventListener("click", async function () {
        if (copying) return;
        copying = true;
        clearTimeout(resetTimer);
        button.classList.remove("is-copied");
        button.setAttribute("aria-label", label);
        button.title = "Copy changelog";
        status.textContent = "";
        try {
          await navigator.clipboard.writeText(releaseAnnouncement(release));
          button.classList.add("is-copied");
          button.setAttribute("aria-label", "Changelog copied");
          button.title = "Copied!";
          status.textContent = "Copied!";
        } catch (error) {
          status.textContent = "Couldn't copy. Try again or select the notes to copy manually.";
        } finally {
          copying = false;
          resetTimer = setTimeout(function () {
            button.classList.remove("is-copied");
            button.setAttribute("aria-label", label);
            button.title = "Copy changelog";
            status.textContent = "";
          }, 3000);
        }
      });
    });
  }

  /* ---------- 6b. code block copy ---------- */

  function initCodeCopy() {
    if (!navigator.clipboard || !navigator.clipboard.writeText) return;
    document.querySelectorAll(".code-block .code-copy").forEach(function (button) {
      var block = button.closest(".code-block");
      var codeEl = block && block.querySelector("pre code");
      if (!codeEl) return;
      var resetTimer;
      button.addEventListener("click", function () {
        clearTimeout(resetTimer);
        navigator.clipboard.writeText(codeEl.textContent).then(function () {
          button.classList.add("is-copied");
          button.setAttribute("aria-label", "Code copied");
          button.title = "Copied!";
          resetTimer = setTimeout(function () {
            button.classList.remove("is-copied");
            button.setAttribute("aria-label", "Copy code");
            button.title = "Copy code";
          }, 2200);
        }).catch(function () {});
      });
    });
  }

  /* ---------- theme (chosen on the account page; theme.js applies it before first paint) ---------- */

  /* Another tab that changes the theme updates this one. With no saved choice, CSS follows
     prefers-color-scheme. */
  function initTheme() {
    window.addEventListener("storage", function (e) {
      if (e.key !== "sp_theme") return;
      if (e.newValue === "light" || e.newValue === "dark") {
        document.documentElement.dataset.theme = e.newValue;
      } else {
        delete document.documentElement.dataset.theme;
      }
    });
  }

  /* ---------- boot ---------- */

  function boot() {
    initTheme();
    resolveDownload();
    initLightbox();
    initToc();
    initNav();
    initAvatars();
    initSignin();
    initLogout();
    hydrateAccount();
    initChangelog();
    initCodeCopy();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
