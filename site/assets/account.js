/* Your account: enhancements on top of a page that already works without script.
 * Every control is a real form; this file only intercepts it to avoid a page load.
 * Nothing here writes HTML: nodes are built with createElement/textContent/setAttribute. */
(function () {
  "use strict";

  var MAX_AVATAR = 2 * 1024 * 1024;
  var AVATAR_TYPES = ["image/png", "image/jpeg", "image/webp"];
  var TONES = ["gold", "violet", "blue", "teal", "green", "rust", "module"];
  var DEFAULT_HINT = "PNG, JPEG or WebP, up to 2 MB.";

  function $(selector, root) { return (root || document).querySelector(selector); }
  function $all(selector, root) { return Array.prototype.slice.call((root || document).querySelectorAll(selector)); }

  function say(node, text, tone) {
    if (!node) return;
    node.textContent = text || "";
    if (tone) node.setAttribute("data-tone", tone);
    else node.removeAttribute("data-tone");
  }

  function failure(res, fallback) {
    if (res.status === 401) return "You were signed out. Sign in again and retry.";
    if (res.status === 429) return "You are doing that too quickly. Wait a moment and try again.";
    return fallback;
  }

  /* ---------- no-script controls go away ---------- */
  $all(".acct-nojs").forEach(function (node) { node.hidden = true; });

  /* ---------- theme (site.js and theme.js apply the same key on every page) ---------- */
  (function theme() {
    var picker = $("[data-theme-picker]");
    if (!picker) return;
    function sync(value) {
      var target = value === "light" || value === "dark" ? value : "system";
      $all("input[name='theme']", picker).forEach(function (radio) {
        radio.checked = radio.value === target;
      });
    }
    var saved = null;
    try { saved = window.localStorage.getItem("sp_theme"); } catch (_) {}
    sync(saved);
    $all("input[name='theme']", picker).forEach(function (radio) {
      radio.addEventListener("change", function () {
        if (!radio.checked) return;
        var value = radio.value;
        try {
          if (value === "system") window.localStorage.removeItem("sp_theme");
          else window.localStorage.setItem("sp_theme", value);
        } catch (_) {}
        if (value === "system") delete document.documentElement.dataset.theme;
        else document.documentElement.dataset.theme = value;
      });
    });
    window.addEventListener("storage", function (event) {
      if (event.key !== "sp_theme" && event.key !== null) return;
      sync(event.newValue);
    });
  })();

  /* ---------- the current section in the settings rail ---------- */
  (function rail() {
    var links = $all("[data-rail]");
    if (!links.length) return;
    var sections = links.map(function (link) { return document.getElementById(link.getAttribute("data-rail")); });
    var rail = $(".acct-rail");
    var active = null;
    var queued = false;

    function mark(id) {
      if (id === active) return;
      active = id;
      links.forEach(function (link) {
        if (link.getAttribute("data-rail") === id) {
          link.setAttribute("aria-current", "location");
          if (rail && rail.scrollWidth > rail.clientWidth) {
            rail.scrollLeft = link.offsetLeft - (rail.clientWidth - link.offsetWidth) / 2;
          }
        } else {
          link.removeAttribute("aria-current");
        }
      });
    }

    function update() {
      queued = false;
      var rect = rail ? rail.getBoundingClientRect() : null;
      var line = (rect && rect.height < 80 ? Math.ceil(rect.bottom) + 40 : 110);
      var pick = 0;
      var atEnd = window.innerHeight + window.pageYOffset >= document.documentElement.scrollHeight - 4;
      if (atEnd) pick = sections.length - 1;
      else sections.forEach(function (section, i) {
        if (section && section.getBoundingClientRect().top <= line) pick = i;
      });
      mark(links[pick].getAttribute("data-rail"));
    }

    function schedule() {
      if (queued) return;
      queued = true;
      window.requestAnimationFrame(update);
    }

    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("hashchange", schedule);
    links.forEach(function (link) {
      link.addEventListener("click", function () { mark(link.getAttribute("data-rail")); });
    });
    update();
  })();

  /* ---------- avatars on the page and in the header ---------- */
  function toneOf(seed) {
    var h = 0;
    Array.from(String(seed || "")).forEach(function (c) { h = (h * 31 + c.codePointAt(0)) >>> 0; });
    return TONES[h % TONES.length];
  }

  function avatarHolders() {
    return $all("[data-acct-preview], [data-acct-head-avatar], .site-header .account-link");
  }

  function paintAvatar(src, previewOnly) {
    avatarHolders().forEach(function (holder) {
      if (previewOnly && !holder.hasAttribute("data-acct-preview")) return;
      var node = $(".avatar", holder);
      if (!node) return;
      var img = $("img", node);
      if (!src) {
        if (img) img.parentNode.removeChild(img);
        return;
      }
      if (!img) {
        img = document.createElement("img");
        img.setAttribute("alt", "");
        img.setAttribute("referrerpolicy", "no-referrer");
        node.appendChild(img);
      }
      img.setAttribute("src", src);
    });
  }

  function currentAvatar() {
    var img = $("[data-acct-preview] .avatar img");
    return img ? img.getAttribute("src") : "";
  }

  function paintIdentity(profile) {
    var shown = profile.display || profile.handle;
    $all("[data-acct-name]").forEach(function (node) { node.textContent = shown; });
    $all("[data-acct-handle]").forEach(function (node) { node.textContent = "@" + profile.handle; });
    $all(".site-header .account-link .account-name").forEach(function (node) { node.textContent = shown; });
    var initial = (Array.from(String(shown).trim())[0] || "?").toUpperCase();
    var tone = "tone-" + toneOf(profile.handle);
    avatarHolders().forEach(function (holder) {
      var node = $(".avatar", holder);
      if (!node) return;
      if (node.firstChild && node.firstChild.nodeType === 3) node.firstChild.nodeValue = initial;
      node.className = node.className.replace(/\btone-\S+/, tone);
    });
  }

  /* ---------- profile form ---------- */
  (function profile() {
    var form = $("#profile-form");
    if (!form) return;
    form.noValidate = true;
    var status = $("#profile-status");
    var button = $("button[type='submit']", form);
    var fields = {
      handle: { input: $("#profile-handle"), error: $("#handle-error") },
      display: { input: $("#profile-display"), error: $("#display-error") },
      bio: { input: $("#profile-bio"), error: $("#bio-error") }
    };
    var counter = $("#bio-count");
    var HANDLE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{2,31}$/;
    var WHERE = {
      handle_invalid: "handle", handle_reserved: "handle", handle_taken: "handle",
      display_invalid: "display", bio_invalid: "bio"
    };
    var MESSAGES = {
      handle_invalid: "Usernames are 3 to 32 characters: letters, numbers, underscores and hyphens, starting with a letter or number.",
      handle_reserved: "That username is reserved. Please choose another.",
      handle_taken: "That username is already taken.",
      display_invalid: "Display names can be at most 48 characters.",
      bio_invalid: "Bios can be at most 300 characters."
    };

    function clearField(name) {
      var field = fields[name];
      field.input.removeAttribute("aria-invalid");
      field.error.hidden = true;
      field.error.textContent = "";
    }
    function flag(name, message) {
      var field = fields[name];
      field.input.setAttribute("aria-invalid", "true");
      field.error.textContent = message;
      field.error.hidden = false;
    }
    function clearAll() { Object.keys(fields).forEach(clearField); }

    function count() {
      var n = fields.bio.input.value.length;
      if (counter) {
        counter.textContent = n + " / 300";
        counter.classList.toggle("is-over", n > 300);
      }
    }
    count();
    fields.bio.input.addEventListener("input", function () { count(); clearField("bio"); });
    fields.handle.input.addEventListener("input", function () { clearField("handle"); });
    fields.display.input.addEventListener("input", function () { clearField("display"); });

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      clearAll();
      var handle = fields.handle.input.value.trim();
      var display = fields.display.input.value.trim();
      var bio = fields.bio.input.value;
      var bad = null;
      if (!HANDLE.test(handle)) { flag("handle", MESSAGES.handle_invalid); bad = bad || "handle"; }
      if (display.length > 48) { flag("display", MESSAGES.display_invalid); bad = bad || "display"; }
      if (bio.length > 300) { flag("bio", MESSAGES.bio_invalid); bad = bad || "bio"; }
      if (bad) {
        say(status, "Fix the highlighted field and save again.", "error");
        fields[bad].input.focus();
        return;
      }
      button.disabled = true;
      say(status, "Saving...", "");
      fetch("/account/profile", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ handle: handle, display: display, bio: bio })
      })
        .then(function (res) {
          return res.json().catch(function () { return {}; }).then(function (body) { return { res: res, body: body }; });
        })
        .then(function (out) {
          button.disabled = false;
          var body = out.body || {};
          if (out.res.ok && body.ok && body.profile) {
            var p = body.profile;
            fields.handle.input.value = p.handle;
            fields.display.input.value = p.display || "";
            fields.bio.input.value = p.bio || "";
            count();
            paintIdentity(p);
            say(status, "Profile saved.", "ok");
            return;
          }
          var where = WHERE[body.error];
          var message = typeof body.message === "string" && body.message ? body.message
            : MESSAGES[body.error] || failure(out.res, "Could not save your profile. Try again.");
          if (where) {
            flag(where, message);
            fields[where].input.focus();
          }
          say(status, message, "error");
        })
        .catch(function () {
          button.disabled = false;
          say(status, "Could not reach Snapmap+. Check your connection and try again.", "error");
        });
    });
  })();

  /* ---------- profile picture ---------- */
  (function photo() {
    var input = $("#avatar-input");
    if (!input) return;
    var label = $(".acct-file-label");
    var status = $("#avatar-status");
    var hint = $("#avatar-hint");
    var remove = $("#avatar-remove");
    var removeForm = $("#avatar-remove-form");
    var busy = false;

    function sniff(file) {
      return new Promise(function (resolve) {
        var reader = new FileReader();
        reader.onload = function () {
          var b = new Uint8Array(reader.result);
          var type = "";
          if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
              b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) type = "image/png";
          else if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) type = "image/jpeg";
          else if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
              b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) type = "image/webp";
          resolve(type);
        };
        reader.onerror = function () { resolve(""); };
        reader.readAsArrayBuffer(file.slice(0, 12));
      });
    }

    function preview(file) {
      return new Promise(function (resolve) {
        var reader = new FileReader();
        reader.onload = function () { resolve(String(reader.result || "")); };
        reader.onerror = function () { resolve(""); };
        reader.readAsDataURL(file);
      });
    }

    function setBusy(on) {
      busy = on;
      input.disabled = on;
      if (label) label.classList.toggle("is-busy", on);
      if (remove) remove.disabled = on || !currentAvatar();
    }

    function reject(text) {
      say(status, text, "error");
      input.value = "";
    }

    function upload(file, before, contentType) {
      setBusy(true);
      say(status, "Uploading... 0%", "");
      var xhr = new XMLHttpRequest();
      xhr.open("POST", "/account/avatar");
      xhr.withCredentials = true;
      xhr.setRequestHeader("Content-Type", contentType || file.type || "application/octet-stream");
      xhr.setRequestHeader("Accept", "application/json");
      xhr.upload.onprogress = function (event) {
        if (event.lengthComputable) say(status, "Uploading... " + Math.round((event.loaded / event.total) * 100) + "%", "");
      };
      function fail(text) {
        paintAvatar(before, true);
        setBusy(false);
        say(status, text, "error");
        input.value = "";
      }
      xhr.onerror = function () { fail("Could not reach Snapmap+. Check your connection and try again."); };
      xhr.onload = function () {
        var body = {};
        try { body = JSON.parse(xhr.responseText); } catch (_) {}
        if (xhr.status === 200 && body && body.ok && body.avatar) {
          paintAvatar(body.avatar);
          setBusy(false);
          input.value = "";
          if (hint) hint.textContent = DEFAULT_HINT;
          say(status, "Profile photo updated.", "ok");
          return;
        }
        if (xhr.status === 413 || (body && body.error === "avatar_size")) return fail("That photo is too large. Profile photos can be up to 2 MB.");
        if (xhr.status === 415 || (body && body.error === "avatar_type")) return fail("Profile photos must be PNG, JPEG or WebP images.");
        if (xhr.status === 429) return fail("You are doing that too quickly. Wait a moment and try again.");
        if (xhr.status === 401) return fail("You were signed out. Sign in again and retry.");
        fail("Could not upload that photo. Try again.");
      };
      xhr.send(file);
    }

    input.addEventListener("change", function () {
      var file = input.files && input.files[0];
      if (!file || busy) return;
      if (file.size > MAX_AVATAR) return reject("That photo is too large. Profile photos can be up to 2 MB.");
      if (file.size === 0) return reject("That file is empty.");
      var before = currentAvatar();
      sniff(file).then(function (detected) {
        if (!detected || AVATAR_TYPES.indexOf(detected) < 0) return reject("Profile photos must be PNG, JPEG or WebP images.");
        return preview(file).then(function (url) {
          if (!url) return reject("Could not read that file.");
          paintAvatar(url, true);
          upload(file, before, detected);
        });
      });
    });

    if (removeForm) {
      removeForm.addEventListener("submit", function (event) {
        event.preventDefault();
        if (busy || !remove || remove.disabled) return;
        setBusy(true);
        say(status, "Removing...", "");
        fetch("/account/avatar", { method: "DELETE", credentials: "same-origin", headers: { Accept: "application/json" } })
          .then(function (res) {
            return res.json().catch(function () { return {}; }).then(function (body) {
              if (!res.ok || !body.ok) throw new Error(failure(res, "Could not remove your photo. Try again."));
              paintAvatar("");
              setBusy(false);
              if (hint) hint.textContent = DEFAULT_HINT;
              say(status, "Profile photo removed.", "ok");
            });
          })
          .catch(function (err) {
            setBusy(false);
            say(status, err && err.message ? err.message : "Could not remove your photo. Try again.", "error");
          });
      });
    }
  })();

  /* ---------- two-click confirm, shared by Unlink and Disconnect ---------- */
  var armed = null;
  var armTimer = 0;
  function disarm(clearStatus) {
    if (!armed) return;
    var prev = armed;
    prev.button.textContent = prev.label;
    prev.button.removeAttribute("data-armed");
    armed = null;
    window.clearTimeout(armTimer);
    if (clearStatus !== false && prev.status && prev.status.getAttribute("data-arm") === "1") {
      say(prev.status, "", "");
      prev.status.removeAttribute("data-arm");
    }
  }
  /* The first click arms the button; a second click within five seconds confirms. */
  function confirmClick(button, statusNode, message, run) {
    if (armed && armed.button === button) {
      disarm(false);
      run();
      return;
    }
    disarm(true);
    armed = { button: button, label: button.textContent, status: statusNode };
    button.setAttribute("data-armed", "");
    button.textContent = "Click again to confirm";
    say(statusNode, message, "");
    if (statusNode) statusNode.setAttribute("data-arm", "1");
    armTimer = window.setTimeout(function () { disarm(true); }, 5000);
  }

  function countDown(id, by) {
    var node = document.getElementById(id);
    if (!node) return 0;
    var n = Math.max(0, (parseInt(node.textContent, 10) || 0) - by);
    node.textContent = String(n);
    return n;
  }

  /* ---------- linked PCs ---------- */
  (function devices() {
    var status = $("#device-status");

    document.addEventListener("click", function (event) {
      var button = event.target.closest ? event.target.closest("[data-unlink]") : null;
      if (!button || button.disabled) return;
      event.preventDefault();
      confirmClick(button, status, "This PC will stop syncing until you link it again.", function () {
        button.disabled = true;
        say(status, "Unlinking " + (button.getAttribute("data-name") || "this PC") + "...", "");
        fetch("/account/device/unlink", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ key: button.getAttribute("data-unlink") })
        })
          .then(function (res) {
            if (!res.ok) throw new Error(failure(res, "Could not unlink this PC. Try again."));
            var row = button.closest("li");
            var side = button.closest(".acct-row-side");
            if (side) {
              while (side.firstChild) side.removeChild(side.firstChild);
              var badge = document.createElement("span");
              badge.className = "st-badge st-badge-danger";
              badge.textContent = "Revoked";
              side.appendChild(badge);
            }
            if (row) row.setAttribute("data-revoked", "");
            countDown("devices-count", 1);
            say(status, "PC unlinked. It will stop syncing until you link it again.", "ok");
          })
          .catch(function (err) {
            button.disabled = false;
            say(status, err && err.message ? err.message : "Could not unlink this PC. Try again.", "error");
          });
      });
    });

    var code = $("#account-link-code");
    if (code) {
      code.form.addEventListener("submit", function () {
        var raw = code.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
        code.value = raw.length === 8 ? raw.slice(0, 4) + "-" + raw.slice(4) : code.value.trim().toUpperCase();
      });
    }
  })();

  /* ---------- sign-in methods ---------- */
  (function signIn() {
    var status = $("#signin-status");

    document.addEventListener("click", function (event) {
      var button = event.target.closest ? event.target.closest("[data-disconnect]") : null;
      if (!button || button.disabled) return;
      event.preventDefault();
      var id = button.getAttribute("data-disconnect");
      var name = button.getAttribute("data-name") || "this sign-in";
      confirmClick(button, status, "Disconnect " + name + "? You can connect it again later.", function () {
        button.disabled = true;
        say(status, "Disconnecting " + name + "...", "");
        fetch("/account/identities/" + encodeURIComponent(id), {
          method: "DELETE",
          credentials: "same-origin",
          headers: { Accept: "application/json" }
        })
          .then(function (res) {
            return res.json().catch(function () { return {}; }).then(function (body) {
              if (res.ok && body.ok) {
                window.location.assign("/account?notice=provider_unlinked#sign-in");
                return;
              }
              if (res.status === 409 || body.error === "cannot_unlink_last_provider") {
                throw new Error("You need at least one sign-in method. Connect another before disconnecting this one.");
              }
              throw new Error(failure(res, "Could not disconnect " + name + ". Try again."));
            });
          })
          .catch(function (err) {
            button.disabled = false;
            say(status, err && err.message ? err.message : "Could not disconnect " + name + ". Try again.", "error");
          });
      });
    });
  })();

  /* ---------- mod subscriptions ---------- */
  (function subscriptions() {
    var status = $("#subs-status");
    var list = $("#subs-list");
    var empty = $("#subs-empty");
    if (!list) return;

    list.addEventListener("submit", function (event) {
      var button = event.target.querySelector ? event.target.querySelector("[data-unsubscribe]") : null;
      if (!button) return;
      event.preventDefault();
      if (button.disabled) return;
      var id = button.getAttribute("data-unsubscribe");
      var name = button.getAttribute("data-name") || "that mod";
      button.disabled = true;
      say(status, "Unsubscribing from " + name + "...", "");
      fetch("/account/subscriptions", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ subscriptions: [{ mod: id, state: "unsubscribed", changed_at: Date.now() }] })
      })
        .then(function (res) {
          if (!res.ok) throw new Error(failure(res, "Could not unsubscribe. Try again."));
          return res.json().catch(function () { return {}; });
        })
        .then(function (body) {
          var listOut = Array.isArray(body && body.subscriptions) ? body.subscriptions : [];
          var stillSub = listOut.some(function (s) { return s.mod === id && s.state === "subscribed"; });
          if (stillSub) throw new Error("Could not unsubscribe right now. Reload and try again.");
          var row = button.closest("li");
          if (row && row.parentNode) row.parentNode.removeChild(row);
          var left = countDown("subscriptions-count", 1);
          if (!list.children.length) {
            list.hidden = true;
            if (empty) empty.hidden = false;
          }
          say(status, "Unsubscribed from " + name + ".", "ok");
          return left;
        })
        .catch(function (err) {
          button.disabled = false;
          say(status, err && err.message ? err.message : "Could not unsubscribe. Try again.", "error");
        });
    });
  })();

  /* ---------- a banner from the query string is shown once ---------- */
  (function tidyUrl() {
    try {
      var params = new URLSearchParams(window.location.search);
      if (!params.has("notice") && !params.has("error")) return;
      params.delete("notice");
      params.delete("error");
      var rest = params.toString();
      window.history.replaceState(null, "", window.location.pathname + (rest ? "?" + rest : "") + window.location.hash);
    } catch (_) {}
  })();
})();
