// easyrdv booking widget. Paste on any website:
// <script src="https://YOUR-EASYRDV/embed.js" data-clinic="your-clinic" async></script>
(function () {
  var script = document.currentScript;
  if (!script || !script.dataset.clinic) return;
  var frame = document.createElement("iframe");
  frame.src = new URL("/" + encodeURIComponent(script.dataset.clinic) + "?src=widget", script.src).href;
  frame.title = script.dataset.title || "Book an appointment";
  frame.loading = "lazy";
  frame.style.cssText = "width:100%;max-width:480px;height:760px;border:0";
  script.after(frame);
})();
