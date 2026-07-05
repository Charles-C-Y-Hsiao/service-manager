const express = require("express");
const path = require("path");
const fs = require("fs");
const http = require("http");
const https = require("https");
const { execFile } = require("child_process");

const configPath = path.join(__dirname, "service-manager.config.json");
let config = JSON.parse(fs.readFileSync(configPath, "utf8"));
config.services = Array.isArray(config.services) ? config.services : [];
const app = express();
const managerPort = config.manager.port || 3010;
const pm2Candidates = config.manager.pm2Candidates || ["pm2.cmd", "pm2"];
const pm2Home = config.manager.pm2Home
  ? path.resolve(__dirname, config.manager.pm2Home)
  : path.join(__dirname, ".pm2");
const statePath = path.join(__dirname, ".service-manager-state.json");
const pm2LogsPath = path.join(pm2Home, "logs");
const serviceEvents = [];
const maxServiceEvents = config.manager.maxServiceEvents || 500;
let managerState = readManagerState();
const startupReachableServices = new Set();

app.use(express.json());
app.use(express.static(__dirname));
app.use("/ag-grid", express.static(path.join(__dirname, "..", "node_modules", "ag-grid-community")));

function execFileAsync(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const isCmdShim = command.toLowerCase().endsWith(".cmd") || command.toLowerCase().endsWith(".bat");
    const file = isCmdShim ? "cmd.exe" : command;
    const finalArgs = isCmdShim ? ["/d", "/s", "/c", command, ...args] : args;

    execFile(file, finalArgs, { windowsHide: true, maxBuffer: 10 * 1024 * 1024, ...options }, (error, stdout, stderr) => {
      if (error) {
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

async function runPm2(args, options = {}) {
  const errors = [];
  const env = { ...process.env, PM2_HOME: pm2Home };

  for (const candidate of pm2Candidates) {
    if (path.isAbsolute(candidate) && !fs.existsSync(candidate)) {
      errors.push(`${candidate}: file not found`);
      continue;
    }

    try {
      const result = await execFileAsync(candidate, args, { ...options, env });
      return { ...result, command: candidate };
    } catch (error) {
      errors.push(`${candidate}: ${error.message}`);
    }
  }

  const unavailable = new Error(formatPm2UnavailableMessage(errors));
  unavailable.details = errors;
  throw unavailable;
}

function formatPm2UnavailableMessage(errors) {
  const combined = errors.join("\n");

  if (/connect EPERM .*\\\\\.\\pipe\\rpc\.sock/i.test(combined) || /connect EPERM .*rpc\.sock/i.test(combined)) {
    return "PM2 is installed, but Service Manager cannot connect to the PM2 daemon pipe. This is usually a Windows permission or stale PM2 daemon issue.";
  }

  if (/EPERM/i.test(combined)) {
    return "PM2 is installed, but Windows denied access while Service Manager was connecting to PM2.";
  }

  if (/file not found|ENOENT|not recognized|���O����/i.test(combined)) {
    return "PM2 is not available. Install pm2 in C:\\Web_Practice or add pm2 to PATH.";
  }

  return "PM2 could not be started by Service Manager.";
}

async function getPm2List() {
  try {
    const { stdout, command } = await runPm2(["jlist"]);
    const cleanStdout = stdout
      .replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, "")
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith("[PM2]"))
      .join("\n")
      .trim();

    return {
      available: true,
      command,
      processes: JSON.parse(cleanStdout || "[]")
    };
  } catch (error) {
    return {
      available: false,
      command: null,
      error: error.message,
      details: error.details || [error.stderr, error.stdout].filter(Boolean),
      processes: []
    };
  }
}

function healthCheck(url) {
  return new Promise((resolve) => {
    if (typeof url !== "string" || !url.trim()) {
      resolve({ ok: false, statusCode: null, latencyMs: null, error: "missing healthUrl" });
      return;
    }

    const started = Date.now();
    const client = url.startsWith("https:") ? https : http;
    const request = client.get(url, { timeout: 2500 }, (response) => {
      response.resume();
      resolve({
        ok: response.statusCode >= 200 && response.statusCode < 500,
        statusCode: response.statusCode,
        latencyMs: Date.now() - started
      });
    });

    request.on("timeout", () => {
      request.destroy();
      resolve({ ok: false, statusCode: null, latencyMs: Date.now() - started, error: "timeout" });
    });

    request.on("error", (error) => {
      resolve({ ok: false, statusCode: null, latencyMs: Date.now() - started, error: error.code || error.message });
    });
  });
}

function readManagerState() {
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath, "utf8"));
    return {
      services: parsed && typeof parsed.services === "object" && parsed.services ? parsed.services : {},
      selectedServices: Array.isArray(parsed.selectedServices)
        ? parsed.selectedServices.map((name) => String(name || "").trim()).filter(Boolean)
        : []
    };
  } catch (_error) {
    return { services: {}, selectedServices: [] };
  }
}

function writeManagerState() {
  fs.writeFileSync(statePath, `${JSON.stringify(managerState, null, 2)}\n`, "utf8");
}

function serviceStateMatches(service, state) {
  if (!state) return false;
  return Number(state.port) === Number(service.port)
    && String(state.cwd || "") === String(service.cwd || "")
    && String(state.script || "") === String(service.script || "");
}

function rememberManagedService(service) {
  managerState.services[service.name] = {
    port: service.port,
    cwd: service.cwd,
    script: service.script,
    startedByManagerAt: new Date().toISOString()
  };
  writeManagerState();
}

function forgetManagedService(serviceName) {
  if (!managerState.services[serviceName]) return;
  delete managerState.services[serviceName];
  writeManagerState();
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function assertPathInside(parentPath, targetPath) {
  const relative = path.relative(parentPath, targetPath);
  return relative && !relative.startsWith("..") && !path.isAbsolute(relative);
}

function readLogFileSync(filePath, maxBytes = 10 * 1024 * 1024) {
  if (!fs.existsSync(filePath)) {
    return { exists: false, path: filePath, size: 0, content: "" };
  }

  const stats = fs.statSync(filePath);
  const size = stats.size;
  const bytesToRead = Math.min(size, maxBytes);
  const buffer = Buffer.alloc(bytesToRead);
  const fd = fs.openSync(filePath, "r");

  try {
    fs.readSync(fd, buffer, 0, bytesToRead, Math.max(0, size - bytesToRead));
  } finally {
    fs.closeSync(fd);
  }

  return {
    exists: true,
    path: filePath,
    size,
    truncated: size > maxBytes,
    content: buffer.toString("utf8")
  };
}

function logTimestamp(value) {
  const match = String(value || "").match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})/);
  return match ? match[1] : "";
}

function logEntryTime(entry) {
  const timestamp = logTimestamp(entry);
  if (!timestamp) return null;
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? null : date;
}

function newestFirstLogContent(content, options = {}) {
  const lines = String(content || "").split(/\r?\n/);
  const groups = [];

  for (const line of lines) {
    if (!line && !groups.length) continue;

    const timestamp = logTimestamp(line);
    const latestGroup = groups[groups.length - 1];

    if (timestamp && latestGroup && latestGroup.timestamp === timestamp) {
      latestGroup.lines.push(line);
    } else if (timestamp) {
      groups.push({ timestamp, lines: [line] });
    } else if (latestGroup) {
      latestGroup.lines.push(line);
    } else {
      groups.push({ timestamp: "", lines: [line] });
    }
  }

  const cutoff = options.days ? Date.now() - options.days * 24 * 60 * 60 * 1000 : null;
  const filtered = cutoff
    ? groups.filter((group) => {
        const date = group.timestamp ? new Date(group.timestamp) : logEntryTime(group.lines[0]);
        return date ? date.getTime() >= cutoff : true;
      })
    : groups;

  return filtered
    .reverse()
    .map((group) => group.lines.join("\n"))
    .join("\n");
}

function readServiceLog(filePath, options = {}) {
  const maxBytes = options.all ? 10 * 1024 * 1024 : 2 * 1024 * 1024;
  const log = readLogFileSync(filePath, maxBytes);

  if (!log.exists) return log;

  const days = options.all ? null : 7;
  return {
    ...log,
    mode: options.all ? "all" : "last-7-days",
    newestFirst: true,
    filteredDays: days,
    content: newestFirstLogContent(log.content, { days })
  };
}

function defaultPm2LogPath(service, type) {
  return path.join(pm2LogsPath, `${service.name}-${type}.log`);
}

function processLogPath(processInfo, type) {
  const env = processInfo ? processInfo.pm2_env || {} : {};
  return type === "out" ? env.pm_out_log_path : env.pm_err_log_path;
}

function safeLogPath(service, processInfo, type) {
  const candidate = processLogPath(processInfo, type) || defaultPm2LogPath(service, type);
  const resolved = path.resolve(candidate);

  if (!assertPathInside(pm2LogsPath, resolved)) {
    return defaultPm2LogPath(service, type);
  }

  return resolved;
}

async function captureStartupReachableServices() {
  const results = await Promise.all(config.services.map(async (service) => {
    const validation = validateServiceConfig(service);
    if (!validation.ok) return { service, health: { ok: false } };
    return {
      service,
      health: await healthCheck(service.healthUrl || `http://localhost:${service.port}`)
    };
  }));

  results
    .filter(({ health }) => health.ok)
    .forEach(({ service }) => startupReachableServices.add(service.name));
}

function getUnmanagedPm2Status(service, health) {
  if (!health.ok) return "not-managed";

  if (serviceStateMatches(service, managerState.services[service.name])) {
    return "orphan";
  }

  if (startupReachableServices.has(service.name)) {
    return "already-running";
  }

  return "external";
}

function toServiceRow(service, processInfo, health, portControl) {
  const pm2Env = processInfo ? processInfo.pm2_env || {} : {};
  const monit = processInfo ? processInfo.monit || {} : {};
  const validation = validateServiceConfig(service);
  const pm2Status = pm2Env.status || getUnmanagedPm2Status(service, health);

  return {
    ...service,
    isConfigured: validation.ok,
    missingFields: validation.missing,
    pm2Status,
    pid: processInfo ? processInfo.pid : null,
    restartCount: pm2Env.restart_time || 0,
    uptimeMs: pm2Env.pm_uptime ? Date.now() - pm2Env.pm_uptime : null,
    memoryMb: monit.memory ? Math.round((monit.memory / 1024 / 1024) * 10) / 10 : null,
    cpu: typeof monit.cpu === "number" ? monit.cpu : null,
    healthStatus: health.ok ? "healthy" : "offline",
    healthCode: health.statusCode,
    latencyMs: health.latencyMs,
    healthError: health.error || null,
    portControl
  };
}

function serviceByName(name) {
  return config.services.find((service) => service.name === name);
}

function writeConfig() {
  fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");
}

function validateServiceConfig(service) {
  const missing = [];
  const port = Number(service.port);

  if (!Number.isInteger(port) || port < 1 || port > 65535) missing.push("port");
  if (typeof service.cwd !== "string" || !service.cwd.trim()) missing.push("folder");
  if (typeof service.script !== "string" || !service.script.trim()) missing.push("script");

  return { ok: missing.length === 0, missing };
}

function toSlug(value) {
  const slug = String(value || "")
    .replace(/\.[^.]+$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return slug || "service";
}

function uniqueServiceName(baseName) {
  let name = toSlug(baseName);
  let index = 2;

  while (config.services.some((service) => service.name === name)) {
    name = `${toSlug(baseName)}-${index}`;
    index += 1;
  }

  return name;
}

function buildService({ port, cwd, script }) {
  const trimmedCwd = String(cwd || "").trim();
  const trimmedScript = String(script || "").trim();
  const serviceName = uniqueServiceName(path.basename(trimmedScript) || path.basename(trimmedCwd));

  return {
    name: serviceName,
    title: path.basename(trimmedCwd) || serviceName,
    cwd: trimmedCwd,
    script: trimmedScript,
    port: Number(port),
    healthUrl: `http://localhost:${Number(port)}`,
    registeredAt: new Date().toISOString()
  };
}

function normalizeLoadedServices(services) {
  const usedNames = new Set();

  return services.map((service, index) => {
    const sourceName = service.name || service.script || service.title || `service-${index + 1}`;
    let name = toSlug(sourceName);
    let suffix = 2;

    while (usedNames.has(name)) {
      name = `${toSlug(sourceName)}-${suffix}`;
      suffix += 1;
    }

    usedNames.add(name);

    const port = Number(service.port);
    const hasValidPort = Number.isInteger(port) && port >= 1 && port <= 65535;

    return {
      ...service,
      name,
      title: service.title || path.basename(service.cwd || "") || name,
      port: hasValidPort ? port : service.port,
      healthUrl: service.healthUrl || (hasValidPort ? `http://localhost:${port}` : ""),
      registeredAt: service.registeredAt || new Date().toISOString()
    };
  });
}

config.services = normalizeLoadedServices(config.services);
writeConfig();

function pickManagedProcess(processes, serviceName) {
  const matches = processes.filter((processInfo) => processInfo.name === serviceName);
  if (!matches.length) return null;

  const score = {
    online: 4,
    launching: 3,
    stopping: 2,
    stopped: 1,
    errored: 0
  };

  return matches.sort((a, b) => {
    const aStatus = a.pm2_env ? a.pm2_env.status : "";
    const bStatus = b.pm2_env ? b.pm2_env.status : "";
    return (score[bStatus] || 0) - (score[aStatus] || 0);
  })[0];
}

function processMatchesService(processInfo, service) {
  if (!processInfo || !processInfo.pm2_env) return false;
  const expectedScript = path.resolve(service.cwd, service.script).toLowerCase();
  const actualScript = path.resolve(processInfo.pm2_env.pm_exec_path || "").toLowerCase();
  const expectedCwd = path.resolve(service.cwd).toLowerCase();
  const actualCwd = path.resolve(processInfo.pm2_env.pm_cwd || "").toLowerCase();
  return expectedScript === actualScript && expectedCwd === actualCwd;
}

function localAddressPort(localAddress) {
  const match = String(localAddress || "").match(/:(\d+)$/);
  return match ? Number(match[1]) : null;
}

function buildKillCommand(pids) {
  const safePids = pids
    .map((pid) => Number(pid))
    .filter((pid) => Number.isInteger(pid) && pid > 0);

  if (!safePids.length) return "";
  return `Stop-Process -Id ${safePids.join(",")} -Force`;
}

async function findListeningPidsByPort(port) {
  const { stdout } = await execFileAsync("netstat", ["-ano"]);
  const pids = new Set();

  stdout.split(/\r?\n/).forEach((line) => {
    const parts = line.trim().split(/\s+/);
    if (parts[0] !== "TCP") return;
    if (localAddressPort(parts[1]) !== Number(port)) return;
    if (parts[3] !== "LISTENING") return;

    const pid = Number(parts[4]);
    if (Number.isInteger(pid) && pid > 0 && pid !== process.pid) {
      pids.add(pid);
    }
  });

  return Array.from(pids);
}

async function getPortControl(service) {
  try {
    const pids = await findListeningPidsByPort(service.port);
    if (!pids.length) {
      return { hasProcess: false, canKill: false, pids: [], reason: "no-listener", killCommand: "" };
    }

    const deniedPids = [];
    for (const pid of pids) {
      try {
        await execFileAsync("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV"]);
      } catch (_error) {
        deniedPids.push(pid);
      }
    }

    if (deniedPids.length) {
      return {
        hasProcess: true,
        canKill: false,
        pids,
        reason: "access-denied",
        killCommand: buildKillCommand(pids)
      };
    }

    return { hasProcess: true, canKill: true, pids, reason: null, killCommand: buildKillCommand(pids) };
  } catch (error) {
    return {
      hasProcess: false,
      canKill: false,
      pids: [],
      reason: error.message,
      killCommand: ""
    };
  }
}

async function killPortForService(service) {
  const port = Number(service.port);
  if (port === Number(managerPort)) {
    const error = new Error(`Refusing to kill manager port ${managerPort}.`);
    error.statusCode = 400;
    throw error;
  }

  const pids = await findListeningPidsByPort(port);
  if (!pids.length) {
    const error = new Error(`No listening process found on port ${port}.`);
    error.statusCode = 404;
    throw error;
  }

  const killedPids = [];
  const errors = [];

  for (const pid of pids) {
    try {
      await execFileAsync("taskkill", ["/PID", String(pid), "/F"]);
      killedPids.push(pid);
    } catch (error) {
      errors.push(`PID ${pid}: ${error.message}`);
    }
  }

  if (errors.length) {
    const error = new Error(`Unable to kill all processes on port ${port}.`);
    error.details = errors;
    error.statusCode = 500;
    throw error;
  }

  return { port, killedPids };
}

async function waitForServiceOffline(service, attempts = 10) {
  for (let index = 0; index < attempts; index += 1) {
    const health = await healthCheck(service.healthUrl || `http://localhost:${service.port}`);
    if (!health.ok) return true;
    await delay(300);
  }

  return false;
}

async function startManagedService(service) {
  const pm2 = await getPm2List();
  const existingProcess = pickManagedProcess(pm2.processes, service.name);
  if (existingProcess && processMatchesService(existingProcess, service)) {
    await runPm2(["restart", service.name]);
  } else {
    if (existingProcess) {
      await runPm2(["delete", service.name]);
    }
    await runPm2(["start", service.script, "--name", service.name, "--cwd", service.cwd, "--time"]);
  }
  rememberManagedService(service);
}

async function stopManagedServices() {
  const pm2 = await getPm2List();
  if (!pm2.available) {
    const error = new Error(pm2.error || "PM2 is not available.");
    error.details = pm2.details || [];
    throw error;
  }

  const stopped = [];
  const skipped = [];
  const failed = [];

  for (const service of config.services) {
    const processInfo = pickManagedProcess(pm2.processes, service.name);
    const status = processInfo && processInfo.pm2_env ? processInfo.pm2_env.status : null;

    if (!processInfo) {
      skipped.push({ service: service.name, reason: "not-in-pm2" });
      continue;
    }

    if (!processMatchesService(processInfo, service)) {
      skipped.push({ service: service.name, reason: "pm2-process-does-not-match-config" });
      continue;
    }

    if (status === "stopped") {
      skipped.push({ service: service.name, reason: "already-stopped" });
      continue;
    }

    try {
      await runPm2(["stop", service.name]);
      forgetManagedService(service.name);
      stopped.push({ service: service.name, previousStatus: status || "unknown" });
    } catch (error) {
      failed.push({
        service: service.name,
        error: error.message,
        details: error.details || [error.stderr, error.stdout].filter(Boolean)
      });
    }
  }

  if (failed.length) {
    const error = new Error(`Unable to stop ${failed.length} PM2 managed service${failed.length === 1 ? "" : "s"}.`);
    error.details = failed;
    error.stopped = stopped;
    error.skipped = skipped;
    throw error;
  }

  return { stopped, skipped };
}

function recordServiceEvent(event) {
  const normalized = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    receivedAt: new Date().toISOString(),
    service: String(event.service || "unknown"),
    type: String(event.type || "message"),
    time: event.time || new Date().toISOString(),
    payload: event.payload ?? null
  };

  serviceEvents.unshift(normalized);
  if (serviceEvents.length > maxServiceEvents) {
    serviceEvents.pop();
  }

  return normalized;
}

app.get("/", (_request, response) => {
  response.sendFile(path.join(__dirname, "service-manager.html"));
});

app.get("/api/config", (_request, response) => {
  response.json({
    manager: {
      port: managerPort,
      pollIntervalMs: config.manager.pollIntervalMs || 5000
    },
    services: config.services
  });
});

app.get("/api/status", async (_request, response) => {
  const pm2 = await getPm2List();
  const healthResults = await Promise.all(config.services.map((service) => {
    const validation = validateServiceConfig(service);
    if (!validation.ok) {
      return {
        ok: false,
        statusCode: null,
        latencyMs: null,
        error: `missing ${validation.missing.join(", ")}`
      };
    }

    return healthCheck(service.healthUrl || `http://localhost:${service.port}`);
  }));
  const portControls = await Promise.all(config.services.map((service, index) => {
    if (!healthResults[index].ok) {
      return Promise.resolve({ hasProcess: false, canKill: false, pids: [], reason: "offline" });
    }

    return getPortControl(service);
  }));
  const services = config.services.map((service, index) => toServiceRow(
    service,
    pickManagedProcess(pm2.processes, service.name),
    healthResults[index],
    portControls[index]
  ));
  const summary = {
    total: services.length,
    pm2Online: services.filter((service) => service.pm2Status === "online").length,
    healthy: services.filter((service) => service.healthStatus === "healthy").length,
    stopped: services.filter((service) => service.pm2Status === "stopped").length,
    offline: services.filter((service) => service.healthStatus !== "healthy").length
  };

  response.json({ pm2, summary, services, checkedAt: new Date().toISOString() });
});

app.get("/api/service-events", (request, response) => {
  const limit = Math.min(Math.max(Number(request.query.limit) || 100, 1), maxServiceEvents);
  const service = typeof request.query.service === "string" ? request.query.service.trim() : "";
  const events = service
    ? serviceEvents.filter((event) => event.service === service)
    : serviceEvents;

  response.json({ ok: true, events: events.slice(0, limit) });
});

app.get("/api/selected-services", (_request, response) => {
  response.json({ ok: true, selectedServices: managerState.selectedServices || [] });
});

app.put("/api/selected-services", (request, response) => {
  const configuredNames = new Set(config.services.map((service) => service.name));
  const selectedServices = Array.isArray(request.body.selectedServices)
    ? request.body.selectedServices
        .map((name) => String(name || "").trim())
        .filter((name, index, names) => name && configuredNames.has(name) && names.indexOf(name) === index)
    : [];

  managerState.selectedServices = selectedServices;
  writeManagerState();
  response.json({ ok: true, selectedServices });
});

app.post("/api/service-events", (request, response) => {
  const event = recordServiceEvent(request.body || {});
  response.status(201).json({ ok: true, event });
});

app.post("/api/services/stop-managed", async (_request, response) => {
  try {
    const result = await stopManagedServices();
    response.json({ ok: true, ...result });
  } catch (error) {
    response.status(500).json({
      ok: false,
      error: error.message,
      details: error.details || [error.stderr, error.stdout].filter(Boolean),
      stopped: error.stopped || [],
      skipped: error.skipped || []
    });
  }
});

app.post("/api/services/reorder", (request, response) => {
  const orderedNames = Array.isArray(request.body.orderedNames)
    ? request.body.orderedNames.map((name) => String(name || "").trim()).filter(Boolean)
    : [];
  const currentNames = config.services.map((service) => service.name);
  const currentNameSet = new Set(currentNames);
  const orderedNameSet = new Set(orderedNames);

  if (
    orderedNames.length !== currentNames.length ||
    orderedNameSet.size !== orderedNames.length ||
    !currentNames.every((name) => orderedNameSet.has(name)) ||
    !orderedNames.every((name) => currentNameSet.has(name))
  ) {
    response.status(400).json({
      ok: false,
      error: "Service order must include every configured service exactly once."
    });
    return;
  }

  const byName = new Map(config.services.map((service) => [service.name, service]));
  config.services = orderedNames.map((name) => byName.get(name));
  writeConfig();
  response.json({ ok: true, orderedNames });
});

app.get("/api/services/:name/logs", async (request, response) => {
  const service = serviceByName(request.params.name);

  if (!service) {
    response.status(404).json({ ok: false, error: `Unknown service: ${request.params.name}` });
    return;
  }

  try {
    const pm2 = await getPm2List();
    const processInfo = pickManagedProcess(pm2.processes, service.name);
    const showAll = request.query.range === "all";
    const outPath = safeLogPath(service, processInfo, "out");
    const errorPath = safeLogPath(service, processInfo, "error");

    response.json({
      ok: true,
      service: service.name,
      title: service.title || service.name,
      range: showAll ? "all" : "last-7-days",
      pm2Available: pm2.available,
      pm2Error: pm2.available ? null : pm2.error,
      logsRoot: pm2LogsPath,
      out: readServiceLog(outPath, { all: showAll }),
      error: readServiceLog(errorPath, { all: showAll })
    });
  } catch (error) {
    response.status(500).json({
      ok: false,
      service: service.name,
      error: error.message,
      details: error.details || [error.stderr, error.stdout].filter(Boolean)
    });
  }
});

app.post("/api/services/:name/:action", async (request, response) => {
  const service = serviceByName(request.params.name);
  const action = request.params.action;

  if (!service) {
    response.status(404).json({ ok: false, error: `Unknown service: ${request.params.name}` });
    return;
  }

  if (!["start", "stop", "restart", "adopt", "kill-port"].includes(action)) {
    response.status(400).json({ ok: false, error: `Unsupported action: ${action}` });
    return;
  }

  const validation = validateServiceConfig(service);
  if (!validation.ok) {
    response.status(400).json({
      ok: false,
      service: service.name,
      action,
      error: `Service is missing required fields: ${validation.missing.join(", ")}`
    });
    return;
  }

  try {
    if (action === "start") {
      await startManagedService(service);
    } else if (action === "adopt") {
      const health = await healthCheck(service.healthUrl || `http://localhost:${service.port}`);
      if (!health.ok) {
        response.status(409).json({
          ok: false,
          service: service.name,
          action,
          error: `Port ${service.port} is not currently healthy, so there is nothing to adopt.`
        });
        return;
      }

      const killResult = await killPortForService(service);
      await waitForServiceOffline(service);
      await startManagedService(service);
      response.json({ ok: true, service: service.name, action, killedPids: killResult.killedPids });
      return;
    } else if (action === "kill-port") {
      const killResult = await killPortForService(service);
      forgetManagedService(service.name);
      response.json({ ok: true, service: service.name, action, killedPids: killResult.killedPids });
      return;
    } else {
      await runPm2([action, service.name]);
      if (action === "stop") {
        forgetManagedService(service.name);
      }
    }

    response.json({ ok: true, service: service.name, action });
  } catch (error) {
    response.status(error.statusCode || 500).json({
      ok: false,
      service: service.name,
      action,
      error: error.message,
      details: error.details || [error.stderr, error.stdout].filter(Boolean)
    });
  }
});

app.patch("/api/services/:name/config", async (request, response) => {
  const service = serviceByName(request.params.name);

  if (!service) {
    response.status(404).json({ ok: false, error: `Unknown service: ${request.params.name}` });
    return;
  }

  const nextCwd = typeof request.body.cwd === "string" ? request.body.cwd.trim() : service.cwd;
  const nextScript = typeof request.body.script === "string" ? request.body.script.trim() : service.script;
  const nextPort = request.body.port === undefined ? service.port : Number(request.body.port);
  const nextTitle = typeof request.body.title === "string" ? request.body.title.trim() : service.title;

  if (!nextCwd || !nextScript) {
    response.status(400).json({ ok: false, error: "Folder and Script cannot be empty." });
    return;
  }

  if (!Number.isInteger(nextPort) || nextPort < 1 || nextPort > 65535) {
    response.status(400).json({ ok: false, error: "Port must be an integer between 1 and 65535." });
    return;
  }

  try {
    const pm2 = await getPm2List();
    const existingProcess = pickManagedProcess(pm2.processes, service.name);
    if (existingProcess) {
      await runPm2(["delete", service.name]);
    }
    forgetManagedService(service.name);

    service.cwd = nextCwd;
    service.script = nextScript;
    service.port = nextPort;
    service.title = nextTitle || service.name;
    service.healthUrl = `http://localhost:${nextPort}`;
    writeConfig();

    response.json({ ok: true, service });
  } catch (error) {
    response.status(500).json({
      ok: false,
      service: service.name,
      error: error.message,
      details: error.details || [error.stderr, error.stdout].filter(Boolean)
    });
  }
});

app.delete("/api/services/:name", async (request, response) => {
  const service = serviceByName(request.params.name);

  if (!service) {
    response.status(404).json({ ok: false, error: `Unknown service: ${request.params.name}` });
    return;
  }

  try {
    const pm2 = await getPm2List();
    const existingProcess = pickManagedProcess(pm2.processes, service.name);
    if (existingProcess) {
      await runPm2(["delete", service.name]);
    }

    config.services = config.services.filter((item) => item.name !== service.name);
    forgetManagedService(service.name);
    writeConfig();
    response.json({ ok: true, service: service.name });
  } catch (error) {
    response.status(500).json({
      ok: false,
      service: service.name,
      error: error.message,
      details: error.details || [error.stderr, error.stdout].filter(Boolean)
    });
  }
});

app.post("/api/services", async (request, response) => {
  const service = buildService({
    port: request.body.port,
    cwd: request.body.cwd,
    script: request.body.script
  });
  const validation = validateServiceConfig(service);

  if (!validation.ok) {
    response.status(400).json({
      ok: false,
      error: `Service is missing required fields: ${validation.missing.join(", ")}`
    });
    return;
  }

  config.services.push(service);
  writeConfig();
  response.status(201).json({ ok: true, service });
});

captureStartupReachableServices()
  .catch((error) => {
    console.warn(`Unable to capture startup service state: ${error.message}`);
  })
  .finally(() => {
    app.listen(managerPort, () => {
      console.log(`Service Manager is running on http://localhost:${managerPort}`);
    });
  });
