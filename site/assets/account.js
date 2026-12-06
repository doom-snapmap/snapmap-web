/* Your account: unlink a PC. The page works without script; this only adds the button. */
(function () {
  "use strict";

  var status = document.getElementById("device-status");
  var armed = null;
  var timer = 0;

  function say(text, tone) {
    if (!status) return;
    status.textContent = text;
    if (tone) status.setAttribute("data-tone", tone);
    else status.removeAttribute("data-tone");
  }

  function disarm() {
    if (!armed) return;
    armed.button.lastChild.textContent = armed.label;
    armed.button.removeAttribute("data-armed");
    armed = null;
    window.clearTimeout(timer);
  }

  function unlink(button) {
    button.disabled = true;
    say("Unlinking " + (button.getAttribute("data-name") || "this PC") + "...", "");
    fetch("/account/device/unlink", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: button.getAttribute("data-unlink") })
    })
      .then(function (res) {
        if (!res.ok) throw new Error(res.status === 401 ? "Sign in again to unlink this PC." : "Could not unlink this PC. Try again.");
        window.location.reload();
      })
      .catch(function (err) {
        button.disabled = false;
        say(err && err.message ? err.message : "Could not unlink this PC. Try again.", "error");
      });
  }

  document.addEventListener("click", function (event) {
    var button = event.target.closest ? event.target.closest("[data-unlink]") : null;
    if (!button) return;
    if (armed && armed.button === button) {
      disarm();
      unlink(button);
      return;
    }
    disarm();
    // The first click arms the button; a second click within five seconds unlinks.
    armed = { button: button, label: button.lastChild.textContent };
    button.setAttribute("data-armed", "");
    button.lastChild.textContent = "Click again to confirm";
    say("This PC will stop syncing until you link it again.", "");
    timer = window.setTimeout(function () {
      disarm();
      say("", "");
    }, 5000);
  });
})();
