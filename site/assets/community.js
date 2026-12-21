/* Shared Community and Workshop editors and discussion actions. */
(function () {
  "use strict";
  function esc(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g,"&quot;");
  }
  function apiError(response, fallback) { return response.data?.error || fallback; }
  async function api(path, method, payload) {
    const res = await fetch(path, { method, credentials:"same-origin", headers:payload?{"Content-Type":"application/json"}:{},
      body:payload?JSON.stringify(payload):undefined });
    const data=await res.json();
    if (!res.ok) throw new Error(data.error || "Request failed.");
    return data;
  }
  var ICONS = {
    search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
    up: '<path d="M12 19V5"/><path d="m5 12 7-7 7 7"/>',
    comment: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    reply: '<polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>',
    edit: '<path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    chevron: '<polyline points="6 9 12 15 18 9"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21"/>',
    bold: '<path d="M6 4h8a4 4 0 0 1 0 8H6z"/><path d="M6 12h9a4 4 0 0 1 0 8H6z"/>',
    italic: '<line x1="19" y1="4" x2="10" y2="4"/><line x1="14" y1="20" x2="5" y2="20"/><line x1="15" y1="4" x2="9" y2="20"/>',
    strike: '<path d="M16 4H9a3 3 0 0 0-2.83 4"/><path d="M14 12a4 4 0 0 1 0 8H6"/><line x1="4" y1="12" x2="20" y2="12"/>',
    quote: '<path d="M3 21c3-1 5-3.5 5-8V5H3v8h4"/><path d="M13 21c3-1 5-3.5 5-8V5h-5v8h4"/>',
    code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
    listUl: '<line x1="9" y1="6" x2="21" y2="6"/><line x1="9" y1="12" x2="21" y2="12"/><line x1="9" y1="18" x2="21" y2="18"/><line x1="4" y1="6" x2="4.01" y2="6"/><line x1="4" y1="12" x2="4.01" y2="12"/><line x1="4" y1="18" x2="4.01" y2="18"/>',
    listOl: '<line x1="10" y1="6" x2="21" y2="6"/><line x1="10" y1="12" x2="21" y2="12"/><line x1="10" y1="18" x2="21" y2="18"/><path d="M4 6h1v4"/><path d="M4 10h2"/><path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/>',
    external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.46 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
    check: '<polyline points="20 6 9 17 4 12"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    signout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
  };

  function ic(name, cls) {
    return '<svg class="ic' + (cls ? " " + cls : "") + '" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" ' +
      'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[name] + "</svg>";
  }

  var modalEl = null;

  function buildModal() {
    if (modalEl) return modalEl;
    modalEl = document.createElement("dialog");
    modalEl.className = "st-dialog smp-modal";
    modalEl.setAttribute("aria-labelledby", "cm-modal-title");
    document.body.appendChild(modalEl);
    return modalEl;
  }

  /* opts: { title, message, confirmLabel, cancelLabel, danger, input:{label?,placeholder,value} } */
  function openModal(opts) {
    var dlg = buildModal();
    return new Promise(function (resolve) {
      dlg.innerHTML =
        '<div class="st-dialog-head">' +
          '<h2 id="cm-modal-title" class="modal-title' + (opts.danger ? " is-danger" : "") + '">' +
            ic(opts.danger ? "alert" : "check") + esc(opts.title) + "</h2>" +
        "</div>" +
        '<div class="st-dialog-body">' +
          (opts.message ? '<p class="modal-msg">' + esc(opts.message) + "</p>" : "") +
          (opts.input ? '<input class="st-input" type="text" placeholder="' + esc(opts.input.placeholder || "") +
            '" value="' + esc(opts.input.value || "") + '" aria-label="' + esc(opts.title) + '">' : "") +
        "</div>" +
        '<div class="st-dialog-foot">' +
          '<button class="st-btn st-btn-secondary" type="button" data-m-cancel>' + esc(opts.cancelLabel || "Cancel") + "</button>" +
          '<button class="st-btn ' + (opts.danger ? "st-btn-solid-danger" : "st-btn-primary") + '" type="button" data-m-ok>' +
            esc(opts.confirmLabel || "OK") + "</button>" +
        "</div>";

      var input = dlg.querySelector("input");
      var done = false;
      function finish(val) {
        if (done) return;
        done = true;
        dlg.close();
        resolve(val);
      }
      dlg.querySelector("[data-m-cancel]").addEventListener("click", function () { finish(opts.input ? null : false); });
      dlg.querySelector("[data-m-ok]").addEventListener("click", function () {
        finish(opts.input ? (input.value.trim() || null) : true);
      });
      if (input) {
        input.addEventListener("keydown", function (e) {
          if (e.key === "Enter") { e.preventDefault(); finish(input.value.trim() || null); }
        });
      }
      dlg.addEventListener("cancel", function () { finish(opts.input ? null : false); }, { once: true });
      dlg.showModal();
      if (input) { input.focus(); input.select(); }
    });
  }

  function confirmModal(opts) { return openModal(opts); }
  function promptModal(opts) { opts.input = opts.input || { placeholder: "" }; return openModal(opts); }

  var toastHost = null;
  function toast(msg, isError) {
    if (!toastHost) {
      toastHost = document.createElement("div");
      toastHost.className = "toast-host";
      document.body.appendChild(toastHost);
    }
    var el = document.createElement("div");
    el.className = "toast" + (isError ? " is-error" : "");
    el.setAttribute("role", "status");
    el.innerHTML = ic(isError ? "alert" : "check") + "<span>" + esc(msg) + "</span>";
    toastHost.appendChild(el);
    setTimeout(function () { el.remove(); }, 4200);
  }

  function escapeMd(t) {
    return t.replace(/([\\`*_~\[\]])/g, "\\$1");
  }

  function inlineMd(node) {
    var out = "";
    var kids = node.childNodes;
    for (var i = 0; i < kids.length; i++) {
      var n = kids[i];
      if (n.nodeType === 3) { out += escapeMd(n.nodeValue.replace(/\s+/g, " ")); continue; }
      if (n.nodeType !== 1) continue;
      var tag = n.tagName;
      if (tag === "BR") { out += "\n"; continue; }
      if (tag === "SCRIPT" || tag === "STYLE" || tag === "SVG" || tag === "BUTTON" || tag === "TEMPLATE") continue;
      if (n.classList && n.classList.contains("video-embed")) continue;
      if (tag === "STRONG" || tag === "B") { out += "**" + inlineMd(n) + "**"; continue; }
      if (tag === "EM" || tag === "I") { out += "*" + inlineMd(n) + "*"; continue; }
      if (tag === "DEL" || tag === "S" || tag === "STRIKE") { out += "~~" + inlineMd(n) + "~~"; continue; }
      if (tag === "CODE") { out += "`" + n.textContent + "`"; continue; }
      if (tag === "A") {
        var href = n.getAttribute("href") || "";
        if (n.classList && n.classList.contains("anchor")) continue;   // GitHub heading permalinks
        var text = inlineMd(n);
        out += (text.trim() === href || !text.trim()) ? href : "[" + text + "](" + href + ")";
        continue;
      }
      if (tag === "IMG") {
        out += "![" + (n.getAttribute("alt") || "screenshot") + "](" + (n.getAttribute("src") || "") + ")";
        continue;
      }
      if (tag === "INPUT") { continue; }   // task-list checkboxes handled at the <li> level
      out += inlineMd(n);
    }
    return out;
  }

  function listMd(node, ordered, indent) {
    var out = [];
    var idx = 1;
    var kids = node.children;
    for (var i = 0; i < kids.length; i++) {
      var li = kids[i];
      if (li.tagName !== "LI") continue;
      var marker = ordered ? (idx + ". ") : "- ";
      var box = li.querySelector && li.querySelector(':scope > input[type="checkbox"], :scope > p > input[type="checkbox"]');
      if (box) marker += box.checked ? "[x] " : "[ ] ";
      var sub = "";
      var clone = li.cloneNode(true);
      var nested = clone.querySelectorAll(":scope > ul, :scope > ol");
      for (var j = 0; j < nested.length; j++) {
        sub += "\n" + listMd(nested[j], nested[j].tagName === "OL", indent + "  ");
        nested[j].remove();
      }
      out.push(indent + marker + inlineMd(clone).trim() + sub);
      idx++;
    }
    return out.join("\n");
  }

  function blockMd(node) {
    var blocks = [];
    var kids = node.childNodes;
    // A contenteditable can place text, formatting and pasted images directly
    // at its root. Serialize adjacent inline nodes together as one paragraph.
    var run = [];
    function flushRun() {
      if (!run.length) return;
      var paragraph = inlineMd({ childNodes: run }).trim();
      if (paragraph) blocks.push(paragraph);
      run = [];
    }
    for (var i = 0; i < kids.length; i++) {
      var n = kids[i];
      if (n.nodeType === 3 || /^(BR|STRONG|B|EM|I|DEL|S|STRIKE|CODE|A|IMG|SPAN)$/.test(n.tagName)) {
        run.push(n);
        continue;
      }
      flushRun();
      if (n.nodeType !== 1) continue;
      var tag = n.tagName;
      if (tag === "SCRIPT" || tag === "STYLE" || tag === "SVG" || tag === "BUTTON" || tag === "TEMPLATE") continue;
      if (n.classList && n.classList.contains("video-embed")) continue;
      if (/^H[1-6]$/.test(tag)) {
        blocks.push("#".repeat(+tag[1]) + " " + inlineMd(n).trim());
      } else if (tag === "P") {
        var p = inlineMd(n).trim();
        if (p) blocks.push(p);
      } else if (tag === "UL" || tag === "OL") {
        blocks.push(listMd(n, tag === "OL", ""));
      } else if (tag === "BLOCKQUOTE") {
        blocks.push(blockMd(n).split("\n").map(function (l) { return "> " + l; }).join("\n"));
      } else if (tag === "PRE") {
        var lang = "";
        var cls = (n.className || "") + " " + ((n.parentElement && n.parentElement.className) || "");
        var lm = cls.match(/highlight-source-(\w+)/) || cls.match(/language-(\w+)/);
        if (lm) lang = lm[1];
        blocks.push("```" + lang + "\n" + n.textContent.replace(/\n$/, "") + "\n```");
      } else if (tag === "HR") {
        blocks.push("---");
      } else if (tag === "TABLE") {
        blocks.push(n.textContent.trim());   // tables degrade to text (the editor never produces them)
      } else if (tag === "DIV" || tag === "SECTION" || tag === "ARTICLE") {
        var inner = blockMd(n);
        if (inner) blocks.push(inner);
      } else {
        var flow = inlineMd(n).trim();
        if (flow) blocks.push(flow);
      }
    }
    flushRun();
    return blocks.join("\n\n");
  }

  function htmlToMarkdown(root) {
    return blockMd(root).replace(/\n{3,}/g, "\n\n").trim();
  }

  /* ---------- rich text editor ---------- */

  async function uploadImageFile(file, onDone, onNote) {
    if (!file) return;
    onNote("Uploading " + (file.name || "image") + "...");
    await fetch("/media/upload", { method: "POST", credentials: "same-origin", body: file })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
      .then(function (r) {
        if (r.ok && r.data.url) { onNote(""); onDone(r.data.url); }
        else onNote("Upload failed: " + apiError(r, "error"));
      })
      .catch(function () { onNote("Upload failed - check your connection."); });
  }

  /* opts: { compact, placeholder, initialHTML } */
  function createEditor(opts) {
    opts = opts || {};
    var root = document.createElement("div");
    root.className = "rte" + (opts.compact ? " rte-compact" : "");

    var TOOLS = opts.compact
      ? ["bold", "italic", "|", "code", "link", "image"]
      : ["bold", "italic", "strike", "|", "h2", "h3", "|", "listUl", "listOl", "|", "quote", "code", "|", "link", "image"];

    var LABELS = {
      bold: "Bold", italic: "Italic", strike: "Strikethrough", h2: "Heading", h3: "Subheading",
      listUl: "Bullet list", listOl: "Numbered list", quote: "Quote", code: "Code block",
      link: "Insert link", image: "Insert screenshot",
    };

    var tb = document.createElement("div");
    tb.className = "rte-toolbar";
    tb.setAttribute("role", "toolbar");
    TOOLS.forEach(function (t) {
      if (t === "|") {
        var sep = document.createElement("span");
        sep.className = "rte-sep";
        tb.appendChild(sep);
        return;
      }
      var b = document.createElement("button");
      b.type = "button";
      b.className = "rte-btn";
      b.setAttribute("data-t", t);
      b.setAttribute("title", LABELS[t]);
      b.setAttribute("aria-label", LABELS[t]);
      b.innerHTML = (t === "h2" || t === "h3") ? t.toUpperCase() : ic(t, "ic-sm");
      tb.appendChild(b);
    });

    var area = document.createElement("div");
    area.className = "rte-area st-md";
    area.contentEditable = "true";
    area.setAttribute("data-placeholder", opts.placeholder || "Write here...");
    if (opts.initialHTML) area.innerHTML = opts.initialHTML;

    var note = document.createElement("div");
    note.className = "rte-note";
    note.setAttribute("aria-live", "polite");

    var file = document.createElement("input");
    file.type = "file";
    file.accept = "image/png,image/jpeg,image/gif,image/webp";
    file.hidden = true;

    root.appendChild(tb);
    root.appendChild(area);
    root.appendChild(file);

    /* comment-style editors dock their actions INSIDE the editor (bottom-right footer);
       the full post composer keeps its actions on the page below instead */
    var submitBtn = null, cancelBtn = null;
    if (opts.submit) {
      var footer = document.createElement("div");
      footer.className = "rte-footer";
      footer.appendChild(note);
      if (opts.cancel) {
        cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "st-btn st-btn-ghost";
        cancelBtn.textContent = opts.cancel.label || "Cancel";
        cancelBtn.addEventListener("click", function () { opts.cancel.onClick(); });
        footer.appendChild(cancelBtn);
      }
      submitBtn = document.createElement("button");
      submitBtn.type = "button";
      submitBtn.className = "st-btn st-btn-primary";
      submitBtn.textContent = opts.submit.label;
      submitBtn.addEventListener("click", function () { opts.submit.onClick(); });
      footer.appendChild(submitBtn);
      root.appendChild(footer);
    }

    function setNote(t) { note.textContent = t; }

    function exec(cmd, val) {
      area.focus();
      document.execCommand(cmd, false, val || null);
      refreshState();
    }

    function curBlock() {
      var v = "";
      try { v = String(document.queryCommandValue("formatBlock") || "").toLowerCase(); } catch (e) {}
      return v.replace(/[<>]/g, "");
    }

    function toggleBlock(tag) {
      exec("formatBlock", curBlock() === tag ? "<p>" : "<" + tag + ">");
    }

    let pending = 0;
    async function upload(image) {
      pending++;
      try { await uploadImageFile(image, insertImage, setNote); }
      finally { pending--; }
    }
    function insertImage(url) {
      area.focus();
      exec("insertHTML", '<img src="' + esc(url) + '" alt="screenshot">');
    }

    var actions = {
      bold: function () { exec("bold"); },
      italic: function () { exec("italic"); },
      strike: function () { exec("strikeThrough"); },
      h2: function () { toggleBlock("h2"); },
      h3: function () { toggleBlock("h3"); },
      listUl: function () { exec("insertUnorderedList"); },
      listOl: function () { exec("insertOrderedList"); },
      quote: function () { toggleBlock("blockquote"); },
      code: function () { toggleBlock("pre"); },
      link: function () {
        var sel = window.getSelection();
        var saved = sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
        promptModal({ title: "Insert link", input: { placeholder: "https://..." }, confirmLabel: "Insert" })
          .then(function (url) {
            if (!url) return;
            if (!/^https?:\/\//i.test(url)) url = "https://" + url;
            area.focus();
            if (saved) { sel.removeAllRanges(); sel.addRange(saved); }
            if (saved && !saved.collapsed) document.execCommand("createLink", false, url);
            else document.execCommand("insertHTML", false, '<a href="' + esc(url) + '">' + esc(url) + "</a>");
          });
      },
      image: function () { file.click(); },
    };

    tb.addEventListener("mousedown", function (e) { e.preventDefault(); });   // keep the selection
    tb.addEventListener("click", function (e) {
      var b = e.target.closest("[data-t]");
      if (b) actions[b.getAttribute("data-t")]();
    });

    file.addEventListener("change", function () {
      upload(this.files[0]);
      this.value = "";
    });
    area.addEventListener("dragover", function (e) { e.preventDefault(); });
    area.addEventListener("drop", function (e) {
      e.preventDefault();
      if (e.dataTransfer.files.length) {
        upload(e.dataTransfer.files[0]);
      }
    });
    area.addEventListener("paste", function (e) {
      var files = e.clipboardData && e.clipboardData.files;
      if (files && files.length) {
        e.preventDefault();
        upload(files[0]);
        return;
      }
      e.preventDefault();   // paste as plain text - formatting comes from the toolbar
      var text = e.clipboardData.getData("text/plain");
      if (text) document.execCommand("insertText", false, text);
    });

    function refreshState() {
      var states = { bold: 0, italic: 0, strike: 0 };
      try {
        states.bold = document.queryCommandState("bold");
        states.italic = document.queryCommandState("italic");
        states.strike = document.queryCommandState("strikeThrough");
      } catch (e) {}
      var blk = curBlock();
      tb.querySelectorAll("[data-t]").forEach(function (b) {
        var t = b.getAttribute("data-t");
        var on = false;
        if (t === "bold" || t === "italic" || t === "strike") on = !!states[t];
        else if (t === "h2" || t === "h3") on = blk === t;
        else if (t === "quote") on = blk === "blockquote";
        else if (t === "code") on = blk === "pre";
        b.classList.toggle("on", on);
      });
    }
    document.addEventListener("selectionchange", function () {
      if (area.contains((window.getSelection() || {}).anchorNode)) refreshState();
    });

    return {
      root: root,
      area: area,
      note: note,
      submitBtn: submitBtn,
      cancelBtn: cancelBtn,
      setNote: setNote,
      isEmpty: function () { return !area.textContent.trim() && !area.querySelector("img"); },
      get uploading() { return pending > 0; },
      getMarkdown: function () { return htmlToMarkdown(area); },
      focus: function () { area.focus(); },
    };
  }

  /* ---------- video embeds (rendered posts) ---------- */

  function videoEmbed(href) {
    var m = href.match(/^https?:\/\/(?:www\.)?youtube\.com\/watch\?(?:.*&)?v=([\w-]{6,20})/) ||
            href.match(/^https?:\/\/youtu\.be\/([\w-]{6,20})/);
    if (m) return "https://www.youtube-nocookie.com/embed/" + m[1];
    m = href.match(/^https?:\/\/(?:www\.)?streamable\.com\/([a-z0-9]{4,12})$/i);
    if (m) return "https://streamable.com/e/" + m[1];
    return null;
  }

  function enhanceVideos(container) {
    if (!container) return;
    Array.prototype.slice.call(container.querySelectorAll("a[href]")).forEach(function (a) {
      var src = videoEmbed(a.getAttribute("href") || "");
      if (!src) return;
      if (a.textContent.trim() !== a.getAttribute("href")) return;   // only bare links
      var frame = document.createElement("div");
      frame.className = "video-embed";
      var iframe = document.createElement("iframe");
      iframe.src = src;
      iframe.setAttribute("allowfullscreen", "");
      iframe.setAttribute("loading", "lazy");
      iframe.setAttribute("title", "Embedded video");
      iframe.setAttribute("allow", "encrypted-media; picture-in-picture");
      frame.appendChild(iframe);
      a.parentNode.insertBefore(frame, a.nextSibling);
    });
  }


  function bindForm(form) {
    const textarea=form.elements.body, status=form.querySelector("[data-status]");
    const draftKey=form.dataset.viewer
      ? "workshop:draft:"+JSON.stringify([form.dataset.viewer, form.dataset.target, form.dataset.parent])
      : "discussions:draft:"+form.dataset.target+":"+(form.dataset.parent||"");
    const legacyDraftKey=form.dataset.viewer
      ? null
      : "community:draft:"+form.dataset.target.replace(/^\/discussions\/posts/,"/community/discussions").replace(/^\/discussions\//,"/community/")+":"+(form.dataset.parent||"");
    let saved=null;
    if (form.dataset.method==="POST") {
      try { saved=JSON.parse(localStorage.getItem(draftKey) || (legacyDraftKey && localStorage.getItem(legacyDraftKey))); } catch {}
    }
    const editor=createEditor({compact:!form.elements.title,initialHTML:form.querySelector("template").innerHTML});
    let userTyped=false;
    if (saved?.body) {
      editor.area.textContent="";
      String(saved.body).replace(/\r\n?/g,"\n").split(/\n{2,}/).forEach(function (para) {
        var p=document.createElement("p");
        var lines=para.split("\n");
        lines.forEach(function (line,idx) {
          if (idx>0) p.appendChild(document.createElement("br"));
          p.appendChild(document.createTextNode(line));
        });
        editor.area.appendChild(p);
      });
      api("/discussions/preview","POST",{text:saved.body})
        .then(function (data) {
          if (!userTyped && data && typeof data.html==="string") editor.area.innerHTML=data.html;
        })
        .catch(function () {});
    }
    if (saved?.title && form.elements.title) form.elements.title.value=saved.title;
    let edited=Boolean(saved?.body);
    editor.area.addEventListener("input",()=>{edited=true;userTyped=true;});
    textarea.hidden=true;
    textarea.required=false;
    editor.area.setAttribute("role","textbox");
    editor.area.setAttribute("aria-label",textarea.labels[0].textContent);
    editor.area.setAttribute("aria-multiline","true");
    textarea.after(editor.root,editor.note);
    const markdown=()=>edited || !textarea.value ? editor.getMarkdown() : textarea.value;
    function uploading() {
      if (!editor.uploading) return false;
      status.textContent="Wait for the image upload to finish.";
      return true;
    }
    const preview=document.createElement("button");
    preview.type="button";
    preview.className="st-btn st-btn-ghost st-btn-sm cm-preview";
    preview.textContent="Preview";
    preview.setAttribute("aria-pressed","false");
    const rendered=document.createElement("div");
    rendered.className="st-md rte-preview";
    rendered.hidden=true;
    editor.area.after(rendered);
    const toolbar=editor.root.querySelector(".rte-toolbar");
    toolbar.append(preview);
    preview.addEventListener("click",async ()=>{
      if (uploading()) return;
      const show=rendered.hidden;
      if (show) {
        const text=markdown();
        if (!text) { status.textContent="Write something first."; editor.focus(); return; }
        preview.disabled=true;
        status.textContent="Loading preview...";
        try {
          const data=await api("/discussions/preview","POST",{text});
          // Only the server's escaped Markdown renderer supplies this markup.
          rendered.innerHTML=data.html;
          status.textContent="";
          if (uploading() || text!==markdown()) return;
        } catch (error) {
          status.textContent=error.message;
          return;
        } finally { preview.disabled=false; }
      }
      toolbar.querySelectorAll("[data-t]").forEach(button=>{button.disabled=show;});
      editor.area.hidden=show;
      rendered.hidden=!show;
      preview.textContent=show?"Write":"Preview";
      preview.setAttribute("aria-pressed",String(show));
      if (!show) editor.focus();
    });
    if (form.dataset.method==="POST") form.addEventListener("input",()=>{
      try { localStorage.setItem(draftKey,JSON.stringify({title:form.elements.title?.value,body:editor.getMarkdown()})); } catch {}
    });
    form.addEventListener("submit",async event=>{
      event.preventDefault();
      const submit=form.querySelector('[type="submit"]');
      if (submit.disabled || uploading()) return;
      const payload={body:markdown()};
      if (!payload.body) { status.textContent="Write something first."; editor.focus(); return; }
      const widget=form.querySelector(".cf-turnstile");
      if (widget) {
        payload.turnstile=form.querySelector('[name="cf-turnstile-response"]')?.value;
        if (!payload.turnstile) { status.textContent="Complete the verification before posting."; return; }
      }
      if (form.elements.title) { payload.title=form.elements.title.value; payload.categoryId=form.elements.categoryId.value; }
      if (form.dataset.parent) payload.replyToId=form.dataset.parent;
      submit.disabled=true;
      status.textContent="Saving...";
      try {
        const data=await api(form.dataset.target,form.dataset.method,payload);
        try {
          localStorage.removeItem(draftKey);
          if (legacyDraftKey) localStorage.removeItem(legacyDraftKey);
        } catch {}
        location.assign(data.url || (data.number?"/discussions/"+data.number:location.pathname));
      } catch (error) {
        status.textContent=error.message;
        submit.disabled=false;
        if (widget && window.turnstile) window.turnstile.reset(widget);
      }
    });
  }
  document.querySelectorAll("[data-delete][hidden]").forEach(button=>{button.hidden=false;});
  document.querySelectorAll("[data-compose]").forEach(bindForm);
  document.querySelectorAll(".post-body,.comment-body").forEach(enhanceVideos);
  document.addEventListener("click",async event=>{
    const button=event.target.closest("[data-delete],[data-react]");
    if (!button || button.disabled) return;
    event.preventDefault();
    if (button.dataset.delete && !await confirmModal({title:"Delete this entry?",message:"Anyone viewing this discussion will see the change.",confirmLabel:"Delete",danger:true})) return;
    button.disabled=true;
    try {
      if (button.dataset.react) {
        const removing=button.getAttribute("aria-pressed")==="true";
        const endpoint=button.form?.action;
        const payload={content:"THUMBS_UP"};
        if (!endpoint) payload.subjectId=button.dataset.react;
        else if (button.form.elements.commentId) payload.commentId=button.dataset.react;
        const data=await api(endpoint || "/discussions/reactions",removing?"DELETE":"POST",payload);
        const reacted=typeof data.reacted==="boolean"?data.reacted:!removing;
        button.setAttribute("aria-pressed",reacted?"true":"false");
        if (endpoint) button.value=reacted?"remove":"add";
        if (typeof data.count==="number") {
          button.title=data.count+(data.count===1?" reaction":" reactions");
          let countEl=button.querySelector(".react-count");
          if (data.count>0 || endpoint) {
            if (!countEl) {
              countEl=document.createElement("span");
              countEl.className="react-count";
              countEl.setAttribute("aria-hidden","true");
              button.appendChild(countEl);
            }
            countEl.textContent=String(data.count);
          } else if (countEl) {
            countEl.remove();
          }
        }
        button.disabled=false;
      } else {
        const data=await api(button.dataset.delete,"DELETE");
        const isPostDelete=button.dataset.delete.startsWith("/discussions/posts/") || button.dataset.delete.startsWith("/community/discussions/");
        const next=new URL(data.url || (isPostDelete?"/discussions":location.pathname), location.href);
        if (next.pathname===location.pathname && next.search===location.search) {
          // A fragment-only navigation would leave the deleted entry on screen.
          history.replaceState(null,"",next);
          location.reload();
        } else location.assign(next);
      }
    } catch (error) { toast(error.message,true); button.disabled=false; }
  });
})();
