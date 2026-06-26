    const gridElement = document.querySelector("#serviceGrid");
    const gridStatusBar = document.querySelector("#gridStatusBar");
    const addServiceButton = document.querySelector("#addServiceButton");
    const addServicePanel = document.querySelector("#addServicePanel");
    const saveServiceButton = document.querySelector("#saveServiceButton");
    const cancelServiceButton = document.querySelector("#cancelServiceButton");
    const newServicePort = document.querySelector("#newServicePort");
    const newServiceFolder = document.querySelector("#newServiceFolder");
    const newServiceScript = document.querySelector("#newServiceScript");
    const filesToggleButton = document.querySelector("#filesToggleButton");
    const eventsToggleButton = document.querySelector("#eventsToggleButton");
    const stopManagedButton = document.querySelector("#stopManagedButton");
    const eventsPanel = document.querySelector("#eventsPanel");
    const eventsList = document.querySelector("#eventsList");
    const eventsCount = document.querySelector("#eventsCount");
    const refreshButton = document.querySelector("#refreshButton");
    const pm2Notice = document.querySelector("#pm2Notice");
    let isBusy = false;
    let pollTimer = null;
    let totalServiceCount = 0;
    let filesVisible = false;
    let isRowDragging = false;

    function statusCell(params) {
      const value = params.value || "";
      const safe = String(value).replace(/[^a-z0-9-]/gi, "-").toLowerCase();
      return `<span class="status-pill status-${safe}">${value}</span>`;
    }

    function formatUptime(params) {
      const ms = params.value;
      if (!ms) return "";
      const totalSeconds = Math.floor(ms / 1000);
      const hours = Math.floor(totalSeconds / 3600);
      const minutes = Math.floor((totalSeconds % 3600) / 60);
      if (hours > 0) return `${hours}h ${minutes}m`;
      return `${minutes}m`;
    }

    function formatDateTime(params) {
      if (!params.value) return "";
      return new Date(params.value).toLocaleString();
    }

    function escapeHtml(value) {
      return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
    }

    function formatPayload(payload) {
      try {
        return JSON.stringify(payload, null, 2);
      } catch (_error) {
        return String(payload);
      }
    }

    function browserReachableUrl(url) {
      if (!url) return "";
      const serviceUrl = new URL(url);
      if (serviceUrl.hostname === "localhost" || serviceUrl.hostname === "127.0.0.1") {
        serviceUrl.hostname = window.location.hostname;
      }
      return serviceUrl.toString();
    }

    function actionCell(params) {
      const name = params.data.name;
      const url = browserReachableUrl(params.data.healthUrl);
      const port = params.data.port;
      const pm2Status = params.data.pm2Status;
      const isHealthy = params.data.healthStatus === "healthy";
      const isConfigured = Boolean(params.data.isConfigured);
      const portControl = params.data.portControl || {};
      const canKillPort = Boolean(portControl.canKill);
      const killCommand = portControl.killCommand || "";
      const isAccessDenied = portControl.reason === "access-denied" && killCommand;
      const missingFields = Array.isArray(params.data.missingFields) ? params.data.missingFields : [];
      const title = isConfigured ? "" : `title="Missing ${escapeHtml(missingFields.join(", "))}"`;
      const disabled = isConfigured ? "" : "disabled";
      const buttons = [];
      const button = (action, label, extra = "") => {
        buttons.push(`<button class="action-pill action-${action}" data-action="${action}" data-name="${escapeHtml(name)}" data-port="${escapeHtml(port)}" ${extra}>${label}</button>`);
      };
      const copyKillButton = () => button(
        "copy-kill-command",
        "Copy Kill Command",
        `data-command="${escapeHtml(killCommand)}" ${disabled} ${title}`
      );

      if (!isConfigured) {
        button("delete", "Delete");
        return `<div class="actions">${buttons.join("")}</div>`;
      }

      if (pm2Status === "orphan") {
        if (isHealthy) {
          button("open", "Open", `data-url="${escapeHtml(url)}" ${disabled} ${title}`);
        }
        if (canKillPort) {
          button("adopt", "Adopt", `${disabled} ${title}`);
          button("kill-port", "Kill Port", `${disabled} ${title}`);
        } else if (isAccessDenied) {
          copyKillButton();
        }
        return `<div class="actions">${buttons.join("")}</div>`;
      }

      if (pm2Status === "already-running" || pm2Status === "external") {
        if (isHealthy) {
          button("open", "Open", `data-url="${escapeHtml(url)}" ${disabled} ${title}`);
          if (canKillPort) {
            button("adopt", "Adopt", `${disabled} ${title}`);
            button("kill-port", "Kill Port", `${disabled} ${title}`);
          } else if (isAccessDenied) {
            copyKillButton();
          }
        } else {
          button("start", "Start", `${disabled} ${title}`);
          button("delete", "Delete");
        }
        return `<div class="actions">${buttons.join("")}</div>`;
      }

      if (pm2Status === "online" || pm2Status === "launching") {
        if (isHealthy) {
          button("open", "Open", `data-url="${escapeHtml(url)}" ${disabled} ${title}`);
          button("restart", "Restart", `${disabled} ${title}`);
          button("stop", "Stop", `${disabled} ${title}`);
        }
        button("delete", "Delete");
        return `<div class="actions">${buttons.join("")}</div>`;
      }

      button("start", "Start", `${disabled} ${title}`);
      button("delete", "Delete");
      return `
        <div class="actions">
          ${buttons.join("")}
        </div>
      `;
    }

    const gridOptions = {
      rowData: [],
      defaultColDef: {
        sortable: true,
        filter: true,
        resizable: true
      },
      columnDefs: [
        {
          field: "title",
          headerName: "Service",
          width: 220, minWidth: 220,
          pinned: "left",
          editable: true,
          cellClass: "service-cell",
          rowDrag: true,
          rowDragText: (params) => params.rowNode.data.title || params.rowNode.data.name
        },
        {
          field: "port",
          headerName: "Port",
          flex: 0.7,
          minWidth: 85,
          editable: true,
          valueParser: (params) => Number(params.newValue)
        },
        { field: "cwd", headerName: "Folder", minWidth: 320, editable: true, hide: true },
        { field: "script", headerName: "Script", minWidth: 190, editable: true, hide: true },
        { field: "registeredAt", headerName: "Registered At", minWidth: 180, editable: false, hide: true, valueFormatter: formatDateTime },
        { field: "pm2Status", headerName: "PM2", flex: 1.1, minWidth: 135, cellRenderer: statusCell },
        { field: "healthStatus", headerName: "Health", flex: 0.9, minWidth: 115, cellRenderer: statusCell },
        { field: "latencyMs", headerName: "Latency", flex: 0.8, minWidth: 95, valueFormatter: (p) => p.value == null ? "" : `${p.value} ms` },
        { field: "healthCode", headerName: "HTTP", flex: 0.65, minWidth: 80 },
        { field: "pid", headerName: "PID", flex: 0.65, minWidth: 80 },
        { field: "cpu", headerName: "CPU", flex: 0.65, minWidth: 80, valueFormatter: (p) => p.value == null ? "" : `${p.value}%` },
        { field: "memoryMb", headerName: "Memory", flex: 0.9, minWidth: 100, valueFormatter: (p) => p.value == null ? "" : `${p.value} MB` },
        { field: "restartCount", headerName: "Restarts", flex: 0.85, minWidth: 100 },
        { field: "uptimeMs", headerName: "Uptime", flex: 0.85, minWidth: 100, valueFormatter: formatUptime },
        { headerName: "Actions", width: 260, minWidth: 260, maxWidth: 260, pinned: "right", sortable: false, filter: false, resizable: false, cellRenderer: actionCell }
      ],
      getRowId: (params) => params.data.name,
      animateRows: true,
      rowDragManaged: true,
      suppressMoveWhenRowDragging: false,
      singleClickEdit: true,
      stopEditingWhenCellsLoseFocus: true,
      onCellValueChanged: (params) => {
        if (!["title", "cwd", "script", "port"].includes(params.colDef.field)) return;
        saveServiceConfig(params);
      },
      onRowDragEnter: () => {
        isRowDragging = true;
      },
      onRowDragEnd: () => {
        isRowDragging = false;
        saveServiceOrder();
      },
      onFilterChanged: updateGridStatusBar,
      onModelUpdated: updateGridStatusBar
    };

    const gridApi = agGrid.createGrid(gridElement, gridOptions);

    function setText(id, value) {
      document.querySelector(`#${id}`).textContent = value;
    }

    function renderSummary(summary) {
      setText("statTotal", summary.total);
      setText("statOnline", summary.pm2Online);
      setText("statHealthy", summary.healthy);
      setText("statStopped", summary.stopped);
      setText("statOffline", summary.offline);
    }

    function updateGridStatusBar() {
      const visible = gridApi.getDisplayedRowCount ? gridApi.getDisplayedRowCount() : 0;
      const serviceWord = totalServiceCount === 1 ? "service" : "services";
      gridStatusBar.innerHTML = `<span><strong>total:</strong> ${totalServiceCount} ${serviceWord}, ${visible} of ${totalServiceCount}</span>`;
    }

    function renderPm2Notice(pm2) {
      if (pm2.available) {
        pm2Notice.classList.remove("show");
        pm2Notice.textContent = "";
        return;
      }

      pm2Notice.classList.add("show");
      const detail = Array.isArray(pm2.details) && pm2.details.length
        ? ` Details: ${pm2.details[0].split(/\r?\n/)[0]}`
        : "";
      pm2Notice.textContent = `${pm2.error}${detail}`;
    }

    function renderServiceEvents(events) {
      eventsCount.textContent = `${events.length} event${events.length === 1 ? "" : "s"}`;

      if (!events.length) {
        eventsList.innerHTML = `<div class="events-empty">No events yet.</div>`;
        return;
      }

      eventsList.innerHTML = events.map((event) => `
        <article class="event-item">
          <div class="event-meta">
            <span><span class="event-source">${escapeHtml(event.service)}</span> / ${escapeHtml(event.type)}</span>
            <time>${escapeHtml(new Date(event.time || event.receivedAt).toLocaleString())}</time>
          </div>
          <pre>${escapeHtml(formatPayload(event.payload))}</pre>
        </article>
      `).join("");
    }

    async function loadServiceEvents() {
      try {
        const data = await ServiceManagerApi.getServiceEvents();
        renderServiceEvents(data.events || []);
      } catch (error) {
        eventsCount.textContent = "0 events";
        eventsList.innerHTML = `<div class="events-empty">Unable to load events: ${escapeHtml(error.message)}</div>`;
      }
    }

    function setFilesVisible(visible) {
      filesVisible = visible;
      if (gridApi.setColumnsVisible) {
        gridApi.setColumnsVisible(["cwd", "script", "registeredAt"], visible);
      } else {
        gridApi.setColumnVisible("cwd", visible);
        gridApi.setColumnVisible("script", visible);
        gridApi.setColumnVisible("registeredAt", visible);
      }
      filesToggleButton.textContent = visible ? "Hide Files" : "Show Files";
    }

    function resetAddServiceForm() {
      newServicePort.value = "";
      newServiceFolder.value = "";
      newServiceScript.value = "";
    }

    function setAddServicePanelVisible(visible) {
      addServicePanel.hidden = !visible;
      if (visible) {
        newServicePort.focus();
      } else {
        resetAddServiceForm();
      }
    }

    function getNewServicePayload() {
      return {
        port: Number(newServicePort.value),
        cwd: newServiceFolder.value.trim(),
        script: newServiceScript.value.trim()
      };
    }

    async function addService() {
      const payload = getNewServicePayload();

      if (!Number.isInteger(payload.port) || payload.port < 1 || payload.port > 65535) {
        await Dialog.alert("Port must be an integer between 1 and 65535.");
        return;
      }

      if (!payload.cwd || !payload.script) {
        await Dialog.alert("Folder and Script cannot be empty.");
        return;
      }

      isBusy = true;
      saveServiceButton.disabled = true;
      refreshButton.disabled = true;

      try {
        await ServiceManagerApi.addService(payload);
        setAddServicePanelVisible(false);
      } catch (error) {
        await Dialog.alert(error.message);
      } finally {
        saveServiceButton.disabled = false;
        refreshButton.disabled = false;
        isBusy = false;
        await loadStatus();
      }
    }

    async function loadStatus() {
      if (isBusy || isRowDragging) return;
      isBusy = true;
      refreshButton.disabled = true;
      stopManagedButton.disabled = true;

      try {
        const data = await ServiceManagerApi.getStatus();
        totalServiceCount = data.services.length;
        gridApi.setGridOption("rowData", data.services);
        updateGridStatusBar();
        renderSummary(data.summary);
        renderPm2Notice(data.pm2);
        await loadServiceEvents();
        document.querySelector("#lastChecked").textContent = `Last checked: ${new Date(data.checkedAt).toLocaleString()}`;
      } catch (error) {
        pm2Notice.classList.add("show");
        pm2Notice.textContent = `Unable to load service status: ${error.message}`;
      } finally {
        refreshButton.disabled = false;
        stopManagedButton.disabled = false;
        isBusy = false;
      }
    }

    async function runAction(name, action, port) {
      let confirmed = true;
      if (action === "stop" || action === "restart") {
        confirmed = await Dialog.confirm(`${action.toUpperCase()} ${name}?`, {
          confirmText: "OK",
          cancelText: "Cancel",
          danger: action === "stop"
        });
      } else if (action === "adopt") {
        confirmed = await Dialog.confirm(`ADOPT ${name}? This will kill the current process on port ${port}, then restart it with PM2.`, {
          confirmText: "Adopt",
          cancelText: "Cancel",
          danger: true
        });
      } else if (action === "kill-port") {
        confirmed = await Dialog.confirm(`KILL PORT ${port} for ${name}? This force-stops the process currently listening on that port.`, {
          confirmText: "Kill Port",
          cancelText: "Cancel",
          danger: true
        });
      }
      if (!confirmed) return;

      isBusy = true;
      refreshButton.disabled = true;

      try {
        await ServiceManagerApi.runServiceAction(name, action);
        await loadStatus();
      } catch (error) {
        await Dialog.alert(error.message);
      } finally {
        isBusy = false;
        refreshButton.disabled = false;
        await loadStatus();
      }
    }

    async function copyText(value) {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(value);
        return;
      }

      const input = document.createElement("textarea");
      input.value = value;
      input.setAttribute("readonly", "");
      input.style.position = "fixed";
      input.style.opacity = "0";
      document.body.appendChild(input);
      input.select();
      document.execCommand("copy");
      input.remove();
    }

    async function copyKillCommand(command) {
      try {
        await copyText(command);
        await Dialog.alert(`Copied kill command:\n${command}\n\nRun it in an Administrator PowerShell, then refresh this page and press Start.`);
      } catch (error) {
        await Dialog.alert(`Unable to copy automatically. Run this in an Administrator PowerShell:\n${command}`);
      }
    }

    async function stopManagedServices() {
      const confirmed = await Dialog.confirm("Stop all services currently managed by PM2 and matched to this Service Manager config?", {
        confirmText: "Stop PM2 Services",
        cancelText: "Cancel",
        danger: true
      });
      if (!confirmed) return;

      isBusy = true;
      refreshButton.disabled = true;
      stopManagedButton.disabled = true;

      try {
        const result = await ServiceManagerApi.stopManagedServices();
        await Dialog.alert(`Stopped ${result.stopped.length} PM2 service${result.stopped.length === 1 ? "" : "s"}. Skipped ${result.skipped.length}.`);
      } catch (error) {
        await Dialog.alert(error.message);
      } finally {
        refreshButton.disabled = false;
        stopManagedButton.disabled = false;
        isBusy = false;
        await loadStatus();
      }
    }

    async function deleteService(name) {
      const confirmed = await Dialog.confirm(`DELETE ${name}? This removes it from service-manager.config.json and PM2.`, {
        confirmText: "OK",
        cancelText: "Cancel",
        danger: true,
        optionText: "Prevent this page from creating additional dialogs"
      });
      if (!confirmed) return;

      isBusy = true;
      refreshButton.disabled = true;

      try {
        await ServiceManagerApi.deleteService(name);
      } catch (error) {
        await Dialog.alert(error.message);
      } finally {
        refreshButton.disabled = false;
        isBusy = false;
        await loadStatus();
      }
    }

    async function saveServiceConfig(params) {
      const value = params.colDef.field === "port" ? Number(params.newValue) : String(params.newValue || "").trim();
      if (String(value) === String(params.oldValue).trim()) return;

      if (params.colDef.field === "port" && (!Number.isInteger(value) || value < 1 || value > 65535)) {
        await Dialog.alert("Port must be an integer between 1 and 65535.");
        await loadStatus();
        return;
      }

      if (params.colDef.field !== "port" && !value) {
        await Dialog.alert("Service, Folder, and Script cannot be empty.");
        await loadStatus();
        return;
      }

      isBusy = true;
      refreshButton.disabled = true;

      try {
        await ServiceManagerApi.updateServiceConfig(params.data.name, {
          title: params.data.title,
          cwd: params.data.cwd,
          script: params.data.script,
          port: params.data.port
        });
      } catch (error) {
        await Dialog.alert(error.message);
      } finally {
        refreshButton.disabled = false;
        isBusy = false;
        await loadStatus();
      }
    }

    async function saveServiceOrder() {
      const hasActiveFilter = typeof gridApi.isAnyFilterPresent === "function" && gridApi.isAnyFilterPresent();
      const hasActiveSort = typeof gridApi.getColumnState === "function"
        && gridApi.getColumnState().some((column) => Boolean(column.sort));

      if (hasActiveFilter || hasActiveSort) {
        await Dialog.alert("Please clear sorting and filters before reordering services.");
        await loadStatus();
        return;
      }

      const orderedNames = [];
      gridApi.forEachNodeAfterFilterAndSort((node) => {
        if (node.data && node.data.name) orderedNames.push(node.data.name);
      });

      if (orderedNames.length !== totalServiceCount) {
        await Dialog.alert("Unable to save order because not all services are currently visible.");
        await loadStatus();
        return;
      }

      isBusy = true;
      refreshButton.disabled = true;
      stopManagedButton.disabled = true;

      try {
        await ServiceManagerApi.reorderServices(orderedNames);
      } catch (error) {
        await Dialog.alert(error.message);
        await loadStatus();
      } finally {
        refreshButton.disabled = false;
        stopManagedButton.disabled = false;
        isBusy = false;
      }
    }

    gridElement.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-action]");
      if (!button) return;
      if (button.disabled) return;

      if (button.dataset.action === "open") {
        window.open(button.dataset.url, "_blank", "noopener");
        return;
      }

      if (button.dataset.action === "delete") {
        deleteService(button.dataset.name);
        return;
      }

      if (button.dataset.action === "copy-kill-command") {
        copyKillCommand(button.dataset.command);
        return;
      }

      runAction(button.dataset.name, button.dataset.action, button.dataset.port);
    });

    addServiceButton.addEventListener("click", () => {
      setAddServicePanelVisible(addServicePanel.hidden);
    });

    saveServiceButton.addEventListener("click", addService);

    cancelServiceButton.addEventListener("click", () => {
      setAddServicePanelVisible(false);
    });

    filesToggleButton.addEventListener("click", () => {
      setFilesVisible(!filesVisible);
    });

    eventsToggleButton.addEventListener("click", async () => {
      eventsPanel.hidden = !eventsPanel.hidden;
      if (!eventsPanel.hidden) {
        await loadServiceEvents();
      }
    });

    stopManagedButton.addEventListener("click", stopManagedServices);

    refreshButton.addEventListener("click", loadStatus);

    ServiceManagerApi.getConfig()
      .then((data) => {
        loadStatus();
        pollTimer = window.setInterval(loadStatus, data.manager.pollIntervalMs || 5000);
      })
      .catch(loadStatus);
