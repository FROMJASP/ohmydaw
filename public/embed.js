/*!
 * OhMyDAW recorder embed (https://ohmydaw.com, AGPL-3.0-or-later, source: https://github.com/FROMJASP/ohmydaw)
 *
 *   <div id="rec"></div>
 *   <script src="https://ohmydaw.com/embed.js"></script>
 *   <script>
 *     OhMyDAW.recorder({
 *       el: "#rec", partner: "stemacteren",
 *       onDone(file, info) { // file is a File (audio/mpeg or audio/wav); upload it to your own server
 *       },
 *     });
 *   </script>
 *
 * Or as an element: <ohmydaw-recorder partner="stemacteren"></ohmydaw-recorder>
 * (events "done" with detail { file, info }, and "reset").
 *
 * onReset() / event "reset": the visitor starts over ("New recording" or "Record again"). Any file you
 * got from onDone is no longer valid; drop it. onDone can come more than once (Done, Edit, Done): the
 * last file wins. onCancel / "cancel" is the old name of onReset and still fires.
 * onEdit() / event "edit": after Done the visitor went back to editing; the file from onDone may change,
 * so hold off on handing it in until the next onDone.
 *
 * Inside another iframe (your page is itself framed): every iframe on the way down needs
 * allow="microphone", or the browser blocks the microphone. This script sets it on its own iframe;
 * the frame around your page must set it too, and its origin must be in the partner's ancestors.
 *
 * The audio never passes through an OhMyDAW server: it is recorded and encoded in the browser and
 * handed to this page with postMessage. Docs: docs/embed.md in the repository.
 */
(function () {
  "use strict";
  if (window.OhMyDAW && window.OhMyDAW.recorder) return;

  // Where the recorder lives: the origin this script was loaded from.
  var script = document.currentScript;
  var HOST = "https://ohmydaw.com";
  try {
    if (script && script.src) HOST = new URL(script.src, location.href).origin;
  } catch {}

  var OPTS = ["format", "bitrate", "maxSeconds", "loudness", "lang", "theme", "id"];

  function recorder(o) {
    o = o || {};
    var host = o.host ? new URL(o.host, location.href).origin : HOST;
    var el = typeof o.el === "string" ? document.querySelector(o.el) : o.el;
    if (!el) throw new Error("OhMyDAW.recorder: el not found");
    if (!o.partner) throw new Error("OhMyDAW.recorder: partner is required");

    var q = new URLSearchParams();
    q.set("partner", o.partner);
    q.set("origin", location.origin);
    for (var i = 0; i < OPTS.length; i++) {
      var k = OPTS[i];
      if (o[k] === undefined || o[k] === null) continue;
      q.set(k, k === "loudness" && o[k] === false ? "off" : String(o[k]));
    }

    var frame = document.createElement("iframe");
    frame.src = host + "/embed/record?" + q.toString();
    frame.title = o.title || "Recorder";
    frame.setAttribute("allow", "microphone; autoplay");
    frame.style.cssText = "display:block;width:100%;border:0;background:transparent;height:" + (o.height || 330) + "px;color-scheme:normal";
    el.appendChild(frame);

    var api = {
      iframe: frame,
      /** Clear the recorder for a new take. */
      reset: function () {
        if (frame.contentWindow) frame.contentWindow.postMessage({ source: "ohmydaw-host", type: "reset" }, host);
      },
      destroy: function () {
        window.removeEventListener("message", onMessage);
        if (frame.parentNode) frame.parentNode.removeChild(frame);
      },
    };

    function onMessage(e) {
      // Only our own iframe, from the recorder's origin.
      if (e.source !== frame.contentWindow || e.origin !== host) return;
      var d = e.data;
      if (!d || d.source !== "ohmydaw-recorder") return;
      if (d.type === "height" && typeof d.height === "number" && !o.height) {
        frame.style.height = Math.max(120, Math.min(2000, d.height)) + 2 + "px";
      } else if (d.type === "ready") {
        if (o.onReady) o.onReady(api);
      } else if (d.type === "recording") {
        if (o.onRecording) o.onRecording();
      } else if (d.type === "done" && d.data instanceof ArrayBuffer && d.info) {
        var info = d.info;
        var file;
        try {
          file = new File([d.data], String(info.name), { type: String(info.type) });
        } catch {
          file = new Blob([d.data], { type: String(info.type) });
          file.name = String(info.name);
        }
        if (o.onDone) o.onDone(file, info);
      } else if (d.type === "edit") {
        if (o.onEdit) o.onEdit();
      } else if (d.type === "reset" || d.type === "cancel") {
        if (o.onReset) o.onReset();
        if (o.onCancel) o.onCancel();
      }
    }
    window.addEventListener("message", onMessage);
    return api;
  }

  window.OhMyDAW = window.OhMyDAW || {};
  window.OhMyDAW.recorder = recorder;

  // <ohmydaw-recorder partner="..." format="mp3" bitrate="128" max-seconds="300" lang="nl">
  if (window.customElements && !customElements.get("ohmydaw-recorder")) {
    class OhMyDAWRecorder extends HTMLElement {
      connectedCallback() {
        if (this._rec) return;
        const a = (n) => this.getAttribute(n) || undefined;
        if (!this.style.display) this.style.display = "block";
        this._rec = recorder({
          el: this,
          partner: a("partner"),
          host: a("host"),
          format: a("format"),
          bitrate: a("bitrate"),
          maxSeconds: a("max-seconds"),
          loudness: a("loudness"),
          lang: a("lang"),
          theme: a("theme"),
          id: a("record-id"),
          onDone: (file, info) => this.dispatchEvent(new CustomEvent("done", { detail: { file, info } })),
          onEdit: () => this.dispatchEvent(new CustomEvent("edit")),
          onReset: () => {
            this.dispatchEvent(new CustomEvent("reset"));
            this.dispatchEvent(new CustomEvent("cancel"));
          },
        });
        this.reset = this._rec.reset;
      }
      disconnectedCallback() {
        if (this._rec) this._rec.destroy();
        this._rec = null;
      }
    }
    customElements.define("ohmydaw-recorder", OhMyDAWRecorder);
  }
})();
