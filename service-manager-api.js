(function () {
  async function requestJson(url, options = {}) {
    const response = await fetch(url, options);
    const data = await response.json();

    if (!response.ok || data.ok === false) {
      throw new Error(data.error || `Request failed: ${response.status}`);
    }

    return data;
  }

  window.ServiceManagerApi = {
    getConfig() {
      return requestJson("/api/config");
    },
    getStatus() {
      return requestJson("/api/status");
    },
    getServiceEvents() {
      return requestJson("/api/service-events");
    },
    getSelectedServices() {
      return requestJson("/api/selected-services");
    },
    updateSelectedServices(selectedServices) {
      return requestJson("/api/selected-services", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ selectedServices })
      });
    },
    getServiceLogs(name, options = {}) {
      const range = options.range === "all" ? "?range=all" : "";
      return requestJson(`/api/services/${encodeURIComponent(name)}/logs${range}`);
    },
    addService(payload) {
      return requestJson("/api/services", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
    },
    updateServiceConfig(name, payload) {
      return requestJson(`/api/services/${encodeURIComponent(name)}/config`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
    },
    runServiceAction(name, action) {
      return requestJson(`/api/services/${encodeURIComponent(name)}/${action}`, {
        method: "POST"
      });
    },
    stopManagedServices() {
      return requestJson("/api/services/stop-managed", {
        method: "POST"
      });
    },
    reorderServices(orderedNames) {
      return requestJson("/api/services/reorder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderedNames })
      });
    },
    deleteService(name) {
      return requestJson(`/api/services/${encodeURIComponent(name)}`, {
        method: "DELETE"
      });
    }
  };
})();
