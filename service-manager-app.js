    const gridElement = document.querySelector("#serviceGrid");
    const gridStatusBar = document.querySelector("#gridStatusBar");
    const addServiceButton = document.querySelector("#addServiceButton");
    const startSelectedButton = document.querySelector("#startSelectedButton");
    const addServicePanel = document.querySelector("#addServicePanel");
    const saveServiceButton = document.querySelector("#saveServiceButton");
    const cancelServiceButton = document.querySelector("#cancelServiceButton");
    const newServicePort = document.querySelector("#newServicePort");
    const newServiceFolder = document.querySelector("#newServiceFolder");
    const newServiceScript = document.querySelector("#newServiceScript");
    const filesToggleButton = document.querySelector("#filesToggleButton");
    const eventsToggleButton = document.querySelector("#eventsToggleButton");
    const stopManagedButton = document.querySelector("#stopManagedButton");
    const processGuideButton = document.querySelector("#processGuideButton");
    const processGuideBackdrop = document.querySelector("#processGuideBackdrop");
    const processGuideCloseButton = document.querySelector("#processGuideCloseButton");
    const processGuidePort = document.querySelector("#processGuidePort");
    const processGuidePid = document.querySelector("#processGuidePid");
    const processGuideServiceName = document.querySelector("#processGuideServiceName");
    const processGuideCommands = document.querySelector("#processGuideCommands");
    const eventsPanel = document.querySelector("#eventsPanel");
    const eventsList = document.querySelector("#eventsList");
    const eventsCount = document.querySelector("#eventsCount");
    const refreshButton = document.querySelector("#refreshButton");
    const pm2Notice = document.querySelector("#pm2Notice");
    const logsBackdrop = document.querySelector("#logsBackdrop");
    const logsTitle = document.querySelector("#logsTitle");
    const logsSubtitle = document.querySelector("#logsSubtitle");
    const logsOutPath = document.querySelector("#logsOutPath");
    const logsErrorPath = document.querySelector("#logsErrorPath");
    const logsOutContent = document.querySelector("#logsOutContent");
    const logsErrorContent = document.querySelector("#logsErrorContent");
    const logsRangeButton = document.querySelector("#logsRangeButton");
    const logsRefreshButton = document.querySelector("#logsRefreshButton");
    const logsCloseButton = document.querySelector("#logsCloseButton");
    const settingsButton = document.querySelector("#settingsButton");
    let isBusy = false;
    let pollTimer = null;
    let totalServiceCount = 0;
    let filesVisible = false;
    let isRowDragging = false;
    let isRestoringSelection = false;
    let activeLogsServiceName = "";
    let logsRange = "last-7-days";
    let settingsModeEnabled = true;
    let selectedServiceNames = new Set();

    async function loadSelectedServiceNames() {
      const data = await ServiceManagerApi.getSelectedServices();
      selectedServiceNames = new Set(Array.isArray(data.selectedServices) ? data.selectedServices : []);
      updateStartSelectedButtonState();
    }

    function saveSelectedServiceNames() {
      return ServiceManagerApi.updateSelectedServices([...selectedServiceNames])
        .catch((error) => {
          console.error("Unable to save selected services", error);
        });
    }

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
        button("logs", "Logs", `${disabled} ${title}`);
        button("delete", "Delete");
        return `<div class="actions">${buttons.join("")}</div>`;
      }

      if (pm2Status === "stopped") {
        button("start", "Start", `${disabled} ${title}`);
        button("logs", "Logs", `${disabled} ${title}`);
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
          colId: "selected",
          headerName: "",
          width: 48,
          minWidth: 48,
          maxWidth: 48,
          pinned: "left",
          lockPinned: true,
          checkboxSelection: true,
          headerCheckboxSelection: true,
          sortable: false,
          filter: false,
          resizable: false,
          suppressMovable: true
        },
        {
          field: "title",
          headerName: "Service",
          width: 220, minWidth: 220,
          pinned: "left",
          editable: true,
          cellClass: "service-cell",
          rowDrag: () => settingsModeEnabled,
          rowDragText: (params) => params.rowNode.data.title || params.rowNode.data.name
        },
        {
          field: "port",
          headerName: "Port",
          flex: 0.7,
          minWidth: 95,
          editable: true,
          valueParser: (params) => Number(params.newValue)
        },
        { field: "cwd", headerName: "Folder", minWidth: 320, editable: true, hide: true },
        { field: "script", headerName: "Script", minWidth: 190, editable: true, hide: true },
        { field: "registeredAt", headerName: "Registered At", minWidth: 180, editable: false, hide: true, valueFormatter: formatDateTime },
        { field: "pm2Status", headerName: "PM2", flex: 1.1, minWidth: 160, cellRenderer: statusCell },
        { field: "healthStatus", headerName: "Health", flex: 0.9, minWidth: 130, cellRenderer: statusCell },
        { field: "latencyMs", headerName: "Latency", flex: 0.8, minWidth: 115, valueFormatter: (p) => p.value == null ? "" : `${p.value} ms` },
        { field: "healthCode", headerName: "HTTP", flex: 0.65, minWidth: 95 },
        { field: "pid", headerName: "PID", flex: 0.65, minWidth: 90 },
        { field: "cpu", headerName: "CPU", flex: 0.65, minWidth: 90, valueFormatter: (p) => p.value == null ? "" : `${p.value}%` },
        { field: "memoryMb", headerName: "Memory", flex: 0.9, minWidth: 120, valueFormatter: (p) => p.value == null ? "" : `${p.value} MB` },
        { field: "restartCount", headerName: "Restarts", flex: 0.85, minWidth: 115 },
        { field: "uptimeMs", headerName: "Uptime", flex: 0.85, minWidth: 110, valueFormatter: formatUptime },
        { headerName: "Actions", width: 340, minWidth: 320, maxWidth: 380, pinned: "right", sortable: false, filter: false, resizable: false, cellRenderer: actionCell }
      ],
      getRowId: (params) => params.data.name,
      animateRows: true,
      rowSelection: "multiple",
      suppressRowClickSelection: true,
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
      onModelUpdated: updateGridStatusBar,
      onSelectionChanged: syncSelectedServicesFromGrid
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

    function updateStartSelectedButtonState() {
      const count = selectedServiceNames.size;
      startSelectedButton.disabled = isBusy || count === 0;
      startSelectedButton.textContent = count > 0 ? `Start Selected (${count})` : "Start Selected";
    }

    function syncSelectedServicesFromGrid() {
      if (isRestoringSelection) return;

      selectedServiceNames = new Set(
        gridApi.getSelectedRows()
          .map((service) => service.name)
          .filter(Boolean)
      );
      saveSelectedServiceNames();
      updateStartSelectedButtonState();
    }

    function restoreSelectedServices() {
      const availableServiceNames = new Set();
      isRestoringSelection = true;

      gridApi.forEachNode((node) => {
        const name = node.data && node.data.name;
        if (!name) return;
        availableServiceNames.add(name);
        node.setSelected(selectedServiceNames.has(name));
      });

      const prunedSelectedServiceNames = new Set(
        [...selectedServiceNames].filter((name) => availableServiceNames.has(name))
      );
      const removedStaleSelection = prunedSelectedServiceNames.size !== selectedServiceNames.size;
      selectedServiceNames = prunedSelectedServiceNames;
      if (removedStaleSelection) {
        saveSelectedServiceNames();
      }
      isRestoringSelection = false;
      updateStartSelectedButtonState();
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

    function setSettingsModeEnabled(enabled) {
      settingsModeEnabled = enabled;
      addServiceButton.hidden = !enabled;
      startSelectedButton.hidden = !enabled;
      refreshButton.hidden = !enabled;
      processGuideButton.hidden = !enabled;
      gridElement.classList.toggle("settings-mode-off", !enabled);
      if (gridApi && gridApi.setColumnsVisible) {
        gridApi.setColumnsVisible(["selected"], enabled);
      } else if (gridApi && gridApi.setColumnVisible) {
        gridApi.setColumnVisible("selected", enabled);
      }
      settingsButton.classList.toggle("active", enabled);
      settingsButton.setAttribute("aria-pressed", enabled ? "true" : "false");
      settingsButton.title = enabled ? "Disable settings mode" : "Enable settings mode";
      settingsButton.setAttribute("aria-label", enabled ? "Disable settings mode" : "Enable settings mode");
      if (gridApi && gridApi.refreshCells) {
        gridApi.refreshCells({ columns: ["title"], force: true });
      }
      if (!enabled) {
        setAddServicePanelVisible(false);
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
      updateStartSelectedButtonState();
      refreshButton.disabled = true;
      stopManagedButton.disabled = true;

      try {
        const data = await ServiceManagerApi.getStatus();
        totalServiceCount = data.services.length;
        gridApi.setGridOption("rowData", data.services);
        restoreSelectedServices();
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
        updateStartSelectedButtonState();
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

    function getProcessGuideValues() {
      return {
        port: String(processGuidePort.value || "").trim() || "3012",
        pid: String(processGuidePid.value || "").trim() || "PID_NUMBER",
        serviceName: String(processGuideServiceName.value || "").trim() || "server"
      };
    }

    function getProcessGuideCommands() {
      const { port, pid, serviceName } = getProcessGuideValues();
      const pm2Home = "C:\\Web_Practice\\0-bat\\service-manager\\service-manager-v2\\.pm2";
      const pm2Command = "C:\\Web_Practice\\node_modules\\.bin\\pm2.cmd";

      return [
        {
          title: "1. 查出正在監聽 Port 的 PID",
          description: "看哪個 process 正在 Listen 這個 port；LISTENING 那列最後一欄就是 PID。",
          command: `netstat -ano | findstr :${port}`
        },
        {
          title: "2. 查 PID 的啟動來源",
          description: "確認它是 node、PM2、bat、排程，或其它父程序拉起來的。",
          command: `Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" | Select-Object ProcessId, ParentProcessId, CommandLine`
        },
        {
          title: "3. 強制關閉 PID",
          description: "確認 PID 是目標服務後再執行；關閉後只剩 TIME_WAIT 代表服務已停。",
          command: `taskkill /PID ${pid} /F`
        },
        {
          title: "4. 再次確認 Port 是否關閉",
          description: "沒有 LISTENING 就是已關閉；TIME_WAIT 可以忽略，會自行消失。",
          command: `netstat -ano | findstr :${port}`
        },
        {
          title: "5. 查看 Service Manager 的 PM2 清單",
          description: "指定 Service Manager 的 PM2_HOME，避免查到另一套 PM2。",
          command: `$env:PM2_HOME="${pm2Home}"\n${pm2Command} list`
        },
        {
          title: "6. 從 Service Manager PM2 移除服務並保存",
          description: "如果服務還在這套 PM2 清單中，用 delete 移除，再 save 保存清單。",
          command: `$env:PM2_HOME="${pm2Home}"\n${pm2Command} delete ${serviceName}\n${pm2Command} save`
        }
      ];
    }

    function renderProcessGuideCommands() {
      processGuideCommands.innerHTML = getProcessGuideCommands().map((item, index) => `
        <article class="command-card">
          <div class="command-card-header">
            <div>
              <h3>${escapeHtml(item.title)}</h3>
              <p>${escapeHtml(item.description)}</p>
            </div>
            <button class="command-copy" data-command-index="${index}">Copy</button>
          </div>
          <pre>${escapeHtml(item.command)}</pre>
        </article>
      `).join("");
    }

    function getFirstSelectedService() {
      const selectedRows = gridApi.getSelectedRows();
      if (selectedRows.length) return selectedRows[0];
      return null;
    }

    function openProcessGuide() {
      const service = getFirstSelectedService();
      if (service) {
        processGuidePort.value = service.port || "";
        processGuideServiceName.value = service.name || "";
      }
      renderProcessGuideCommands();
      processGuideBackdrop.hidden = false;
      processGuidePort.focus();
    }

    function closeProcessGuide() {
      processGuideBackdrop.hidden = true;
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

    function canStartService(service) {
      if (!service || !service.isConfigured) return false;
      if (service.pm2Status === "online" || service.pm2Status === "launching" || service.pm2Status === "orphan") return false;
      if ((service.pm2Status === "already-running" || service.pm2Status === "external") && service.healthStatus === "healthy") return false;
      return true;
    }

    async function startSelectedServices() {
      const selectedServices = gridApi.getSelectedRows();
      if (!selectedServices.length) {
        await Dialog.alert("Select one or more services first.");
        return;
      }

      selectedServiceNames = new Set(
        selectedServices.map((service) => service.name).filter(Boolean)
      );
      saveSelectedServiceNames();

      const startableServices = selectedServices.filter(canStartService);
      const skippedServices = selectedServices.filter((service) => !canStartService(service));

      if (!startableServices.length) {
        await Dialog.alert("No selected services can be started.");
        return;
      }

      isBusy = true;
      refreshButton.disabled = true;
      stopManagedButton.disabled = true;
      updateStartSelectedButtonState();
      startSelectedButton.textContent = `Starting ${startableServices.length}...`;

      const started = [];
      const failures = [];
      try {
        for (const service of startableServices) {
          try {
            await ServiceManagerApi.runServiceAction(service.name, "start");
            started.push(service.name);
          } catch (error) {
            failures.push(`${service.name}: ${error.message}`);
          }
        }
      } finally {
        refreshButton.disabled = false;
        stopManagedButton.disabled = false;
        isBusy = false;
        await loadStatus();
      }

      const skippedText = skippedServices.length
        ? `\nSkipped ${skippedServices.length} unconfigured service${skippedServices.length === 1 ? "" : "s"}.`
        : "";

      if (failures.length) {
        await Dialog.alert(`Started ${started.length} selected service${started.length === 1 ? "" : "s"}.${skippedText}\n\nCould not start:\n${failures.join("\n")}`);
      } else {
        await Dialog.alert(`Started ${started.length} selected service${started.length === 1 ? "" : "s"}.${skippedText}`);
      }
    }

    function formatLog(log, label) {
      if (!log || !log.exists) return `${label} log file does not exist yet.`;
      const prefix = log.truncated
        ? `[File is ${Math.round(log.size / 1024)}KB; showing newest entries from the readable portion]\n\n`
        : "";
      return `${prefix}${log.content || `${label} log is empty.`}`;
    }

    function renderServiceLogs(data) {
      logsTitle.textContent = `${data.title || data.service} Logs`;
      const rangeText = data.range === "all" ? "All log entries" : "Last 7 days, newest first";
      logsSubtitle.textContent = data.pm2Available
        ? `${rangeText} · Reading from ${data.logsRoot}`
        : `${rangeText} · PM2 unavailable: ${data.pm2Error || "unable to resolve live PM2 paths"}`;
      logsRangeButton.textContent = data.range === "all" ? "Show Last 7 Days" : "Show All";
      logsOutPath.textContent = data.out && data.out.path ? data.out.path : "";
      logsErrorPath.textContent = data.error && data.error.path ? data.error.path : "";
      logsOutContent.textContent = formatLog(data.out, "OUT");
      logsErrorContent.textContent = formatLog(data.error, "ERROR");
      logsOutContent.scrollTop = 0;
      logsErrorContent.scrollTop = 0;
    }

    async function loadServiceLogs(name) {
      logsRangeButton.disabled = true;
      logsRefreshButton.disabled = true;
      logsOutContent.textContent = "Loading OUT log...";
      logsErrorContent.textContent = "Loading ERROR log...";

      try {
        const data = await ServiceManagerApi.getServiceLogs(name, { range: logsRange });
        renderServiceLogs(data);
      } catch (error) {
        logsTitle.textContent = "Service Logs";
        logsSubtitle.textContent = "";
        logsOutPath.textContent = "";
        logsErrorPath.textContent = "";
        logsOutContent.textContent = `Unable to load logs: ${error.message}`;
        logsErrorContent.textContent = `Unable to load logs: ${error.message}`;
      } finally {
        logsRangeButton.disabled = false;
        logsRefreshButton.disabled = false;
      }
    }

    async function showServiceLogs(name) {
      activeLogsServiceName = name;
      logsRange = "last-7-days";
      logsBackdrop.hidden = false;
      await loadServiceLogs(name);
    }

    function closeServiceLogs() {
      activeLogsServiceName = "";
      logsBackdrop.hidden = true;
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

      if (button.dataset.action === "logs") {
        showServiceLogs(button.dataset.name);
        return;
      }

      runAction(button.dataset.name, button.dataset.action, button.dataset.port);
    });

    addServiceButton.addEventListener("click", () => {
      setAddServicePanelVisible(addServicePanel.hidden);
    });

    startSelectedButton.addEventListener("click", startSelectedServices);

    processGuideButton.addEventListener("click", openProcessGuide);

    processGuideCloseButton.addEventListener("click", closeProcessGuide);

    [processGuidePort, processGuidePid, processGuideServiceName].forEach((input) => {
      input.addEventListener("input", renderProcessGuideCommands);
    });

    processGuideCommands.addEventListener("click", async (event) => {
      const button = event.target.closest("button[data-command-index]");
      if (!button) return;
      const command = getProcessGuideCommands()[Number(button.dataset.commandIndex)].command;
      try {
        await copyText(command);
        button.textContent = "Copied";
        window.setTimeout(() => {
          button.textContent = "Copy";
        }, 1200);
      } catch (error) {
        await Dialog.alert(`Unable to copy command:\n${command}`);
      }
    });

    settingsButton.addEventListener("click", () => {
      setSettingsModeEnabled(!settingsModeEnabled);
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

    logsRefreshButton.addEventListener("click", () => {
      if (activeLogsServiceName) loadServiceLogs(activeLogsServiceName);
    });

    logsRangeButton.addEventListener("click", () => {
      logsRange = logsRange === "all" ? "last-7-days" : "all";
      if (activeLogsServiceName) loadServiceLogs(activeLogsServiceName);
    });

    logsCloseButton.addEventListener("click", closeServiceLogs);

    logsBackdrop.addEventListener("click", (event) => {
      if (event.target === logsBackdrop) closeServiceLogs();
    });

    processGuideBackdrop.addEventListener("click", (event) => {
      if (event.target === processGuideBackdrop) closeProcessGuide();
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !logsBackdrop.hidden) closeServiceLogs();
      if (event.key === "Escape" && !processGuideBackdrop.hidden) closeProcessGuide();
    });

    ServiceManagerApi.getConfig()
      .then(async (data) => {
        await loadSelectedServiceNames();
        await loadStatus();
        pollTimer = window.setInterval(loadStatus, data.manager.pollIntervalMs || 5000);
      })
      .catch(loadStatus);
