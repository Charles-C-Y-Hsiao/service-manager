(function () {
  function showDialog(options) {
    const settings = {
      title: "Service Manager",
      message: "",
      confirmText: "OK",
      cancelText: "Cancel",
      showCancel: false,
      danger: false,
      optionText: "",
      ...options
    };

    return new Promise((resolve) => {
      const previousActiveElement = document.activeElement;
      const backdrop = document.createElement("div");
      backdrop.className = "dialog-backdrop";
      backdrop.innerHTML = `
        <section class="dialog-card" role="dialog" aria-modal="true" aria-labelledby="dialogTitle" aria-describedby="dialogMessage">
          <div class="dialog-body">
            <h2 class="dialog-title" id="dialogTitle"></h2>
            <p class="dialog-message" id="dialogMessage"></p>
            ${settings.optionText ? `
              <label class="dialog-option">
                <input type="checkbox" id="dialogOption">
                <span></span>
              </label>
            ` : ""}
          </div>
          <div class="dialog-actions">
            ${settings.showCancel ? `<button class="dialog-button" data-dialog-action="cancel"></button>` : ""}
            <button class="dialog-button dialog-button-primary${settings.danger ? " dialog-button-danger" : ""}" data-dialog-action="confirm"></button>
          </div>
        </section>
      `;

      const titleElement = backdrop.querySelector("#dialogTitle");
      const messageElement = backdrop.querySelector("#dialogMessage");
      const optionLabel = backdrop.querySelector(".dialog-option span");
      const confirmButton = backdrop.querySelector('[data-dialog-action="confirm"]');
      const cancelButton = backdrop.querySelector('[data-dialog-action="cancel"]');

      titleElement.textContent = settings.title;
      messageElement.textContent = settings.message;
      confirmButton.textContent = settings.confirmText;
      if (cancelButton) cancelButton.textContent = settings.cancelText;
      if (optionLabel) optionLabel.textContent = settings.optionText;

      function close(result) {
        document.removeEventListener("keydown", onKeyDown);
        backdrop.remove();
        if (previousActiveElement && previousActiveElement.focus) {
          previousActiveElement.focus();
        }
        resolve(result);
      }

      function onKeyDown(event) {
        if (event.key === "Escape") {
          close(false);
        }
        if (event.key === "Enter") {
          close(true);
        }
      }

      backdrop.addEventListener("click", (event) => {
        const action = event.target.dataset.dialogAction;
        if (action === "confirm") close(true);
        if (action === "cancel") close(false);
      });

      document.addEventListener("keydown", onKeyDown);
      document.body.appendChild(backdrop);
      confirmButton.focus();
    });
  }

  window.Dialog = {
    alert(message, options = {}) {
      return showDialog({
        title: options.title || window.location.host || "Service Manager",
        message,
        confirmText: options.confirmText || "OK"
      });
    },
    confirm(message, options = {}) {
      return showDialog({
        title: options.title || window.location.host || "Service Manager",
        message,
        confirmText: options.confirmText || "OK",
        cancelText: options.cancelText || "Cancel",
        showCancel: true,
        danger: Boolean(options.danger),
        optionText: options.optionText || ""
      });
    }
  };
})();
