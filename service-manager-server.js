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
const pm2Home = config.manager.pm2Home || path.join(__dirname, ".pm2");
const serviceEvents = [];
const maxServiceEvents = config.manager.maxServiceEvents || 500;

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

  const unavailable = new Error("PM2 is not available. Install pm2 in C:\\Web_Practice or add pm2 to PATH.");
  unavailable.details = errors;
  throw unavailable;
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

function toServiceRow(service, processInfo, health) {
  const pm2Env = processInfo ? processInfo.pm2_env || {} : {};
  const monit = processInfo ? processInfo.monit || {} : {};
  const validation = validateServiceConfig(service);

  return {
    ...service,
    isConfigured: validation.ok,
    missingFields: validation.missing,
    pm2Status: pm2Env.status || "not-managed",
    pid: processInfo ? processInfo.pid : null,
    restartCount: pm2Env.restart_time || 0,
    uptimeMs: pm2Env.pm_uptime ? Date.now() - pm2Env.pm_uptime : null,
    memoryMb: monit.memory ? Math.round((monit.memory / 1024 / 1024) * 10) / 10 : null,
    cpu: typeof monit.cpu === "number" ? monit.cpu : null,
    healthStatus: health.ok ? "healthy" : "offline",
    healthCode: health.statusCode,
    latencyMs: health.latencyMs,
    healthError: health.error || null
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
  const services = config.services.map((service, index) => toServiceRow(service, pickManagedProcess(pm2.processes, service.name), healthResults[index]));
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

app.post("/api/service-events", (request, response) => {
  const event = recordServiceEvent(request.body || {});
  response.status(201).json({ ok: true, event });
});

app.post("/api/services/:name/:action", async (request, response) => {
  const service = serviceByName(request.params.name);
  const action = request.params.action;

  if (!service) {
    response.status(404).json({ ok: false, error: `Unknown service: ${request.params.name}` });
    return;
  }

  if (!["start", "stop", "restart"].includes(action)) {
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
    } else {
      await runPm2([action, service.name]);
    }

    response.json({ ok: true, service: service.name, action });
  } catch (error) {
    response.status(500).json({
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

app.listen(managerPort, () => {
  console.log(`Service Manager is running on http://localhost:${managerPort}`);
});
