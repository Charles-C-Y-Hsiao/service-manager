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
    const eventsPanel = document.querySelector("#eventsPanel");
    const eventsList = document.querySelector("#eventsList");
    const eventsCount = document.querySelector("#eventsCount");
    const refreshButton = document.querySelector("#refreshButton");
    const pm2Notice = document.querySelector("#pm2Notice");
    let isBusy = false;
    let pollTimer = null;
    let totalServiceCount = 0;
    let filesVisible = false;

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
      const disabled = params.data.isConfigured ? "" : "disabled";
      const missingFields = Array.isArray(params.data.missingFields) ? params.data.missingFields : [];
      const title = params.data.isConfigured ? "" : `title="Missing ${missingFields.join(", ")}"`;
      return `
        <div class="actions">
          <button class="action-pill action-open" data-action="open" data-url="${url}" ${disabled} ${title}>Open</button>
          <button class="action-pill action-start" data-action="start" data-name="${name}" ${disabled} ${title}>Start</button>
          <button class="action-pill action-restart" data-action="restart" data-name="${name}" ${disabled} ${title}>Restart</button>
          <button class="action-pill action-stop" data-action="stop" data-name="${name}" ${disabled} ${title}>Stop</button>
          <button class="action-pill action-delete" data-action="delete" data-name="${name}">Delete</button>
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
        { field: "title", headerName: "Service", minWidth: 190, pinned: "left", editable: true },
        {
          field: "port",
          headerName: "Port",
          width: 95,
          editable: true,
          valueParser: (params) => Number(params.newValue)
        },
        { field: "cwd", headerName: "Folder", minWidth: 320, editable: true, hide: true },
        { field: "script", headerName: "Script", minWidth: 190, editable: true, hide: true },
        { field: "registeredAt", headerName: "Registered At", minWidth: 180, editable: false, hide: true, valueFormatter: formatDateTime },
        { field: "pm2Status", headerName: "PM2", width: 125, cellRenderer: statusCell },
        { field: "healthStatus", headerName: "Health", width: 125, cellRenderer: statusCell },
        { field: "latencyMs", headerName: "Latency", width: 110, valueFormatter: (p) => p.value == null ? "" : `${p.value} ms` },
        { field: "healthCode", headerName: "HTTP", width: 90 },
        { field: "pid", headerName: "PID", width: 90 },
        { field: "cpu", headerName: "CPU", width: 90, valueFormatter: (p) => p.value == null ? "" : `${p.value}%` },
        { field: "memoryMb", headerName: "Memory", width: 110, valueFormatter: (p) => p.value == null ? "" : `${p.value} MB` },
        { field: "restartCount", headerName: "Restarts", width: 110 },
        { field: "uptimeMs", headerName: "Uptime", width: 110, valueFormatter: formatUptime },
        { headerName: "Actions", width: 310, pinned: "right", sortable: false, filter: false, cellRenderer: actionCell }
      ],
      getRowId: (params) => params.data.name,
      animateRows: true,
      singleClickEdit: true,
      stopEditingWhenCellsLoseFocus: true,
      onCellValueChanged: (params) => {
        if (!["title", "cwd", "script", "port"].includes(params.colDef.field)) return;
        saveServiceConfig(params);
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
      pm2Notice.textContent = `${pm2.error} After installing PM2, refresh this page.`;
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
      if (isBusy) return;
      isBusy = true;
      refreshButton.disabled = true;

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
        isBusy = false;
      }
    }

    async function runAction(name, action) {
      const confirmed = action === "stop" || action === "restart"
        ? await Dialog.confirm(`${action.toUpperCase()} ${name}?`, {
            confirmText: "OK",
            cancelText: "Cancel",
            danger: action === "stop"
          })
        : true;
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

      runAction(button.dataset.name, button.dataset.action);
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

    refreshButton.addEventListener("click", loadStatus);

    ServiceManagerApi.getConfig()
      .then((data) => {
        loadStatus();
        pollTimer = window.setInterval(loadStatus, data.manager.pollIntervalMs || 5000);
      })
      .catch(loadStatus);
