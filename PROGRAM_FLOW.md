# Service Manager 專案流程文件

本文件整理 `service-manager-v2` 的主要架構、啟動方式、前後端互動，以及中央事件收集流程。  
設計目標是讓 Markdown 可被 GitHub Pages 上的 HTML 讀取，並可在約 400px 寬的手機視窗中閱讀。

## 專案定位

`service-manager-v2` 是一個本機服務管理 dashboard，預設執行於 `http://localhost:3010`。  
它負責讀取 `service-manager.config.json`，顯示各 service 狀態，並透過 PM2 啟動、停止、重啟服務。

目前已加入中央事件收集功能：其他 service 可以把使用者觸發的事件 POST 回 Service Manager，讓 `3010` 的 dashboard 統一顯示。

## 核心檔案

| 檔案 | 用途 |
|---|---|
| `service-manager-server.js` | Express 後端、PM2 控制、健康檢查、中央事件 API |
| `service-manager.html` | Dashboard HTML 結構 |
| `service-manager-app.js` | Dashboard 前端邏輯、AG Grid、事件面板 |
| `service-manager-api.js` | 前端呼叫後端 API 的封裝 |
| `service-manager.css` | Dashboard 樣式與響應式排版 |
| `service-manager.config.json` | Manager 設定與 service 清單 |
| `service_manager_dashboard.bat` | Windows 啟動批次檔 |

## 整體架構

```mermaid
flowchart TD
  A["Browser<br/>Dashboard :3010"] --> B["service-manager-app.js"]
  B --> C["service-manager-api.js"]
  C --> D["Express Server<br/>service-manager-server.js"]
  D --> E["service-manager.config.json"]
  D --> F["PM2<br/>start / stop / restart"]
  D --> G["Health Check<br/>HTTP service URLs"]
  D --> H["Central Events<br/>memory store"]
  I["Managed Services<br/>:3001 / :3005 / ..."] --> D
```

## 啟動流程

```mermaid
flowchart TD
  A["Start<br/>node service-manager-server.js"] --> B["Read config"]
  B --> C["Normalize services"]
  C --> D["Write normalized config"]
  D --> E["Serve static files"]
  E --> F["Listen on port 3010"]
  F --> G["Browser opens dashboard"]
```

## Dashboard 載入流程

```mermaid
sequenceDiagram
  participant U as User
  participant P as Page
  participant A as API Wrapper
  participant S as Manager Server
  participant M as PM2

  U->>P: Open localhost:3010
  P->>A: getConfig()
  A->>S: GET /api/config
  S-->>A: manager settings
  P->>A: getStatus()
  A->>S: GET /api/status
  S->>M: pm2 jlist
  S->>S: health checks
  S-->>P: services + summary
  P->>P: render grid and stats
```

## Service 管理流程

Dashboard 的每一列代表一個 service。  
使用者可以執行 `Open`、`Start`、`Restart`、`Stop`、`Delete`。

```mermaid
flowchart TD
  A["User clicks action"] --> B{"Action type"}
  B -->|Open| C["Open service URL"]
  B -->|Start| D["POST /api/services/:name/start"]
  B -->|Restart| E["POST /api/services/:name/restart"]
  B -->|Stop| F["POST /api/services/:name/stop"]
  B -->|Delete| G["DELETE /api/services/:name"]
  D --> H["Run PM2 command"]
  E --> H
  F --> H
  G --> I["Remove from config"]
  H --> J["Refresh status"]
  I --> J
```

## 中央事件收集

方法 3 的概念是讓 Service Manager 成為中央事件收集器。  
各 service 發生使用者觸發事件時，把事件送回 `http://localhost:3010/api/service-events`。

```mermaid
flowchart TD
  A["User action<br/>inside service"] --> B["Service route<br/>example: /saveData"]
  B --> C["broadcastMessage(type, payload)"]
  C --> D["Local SSE<br/>service page"]
  C --> E["POST central event"]
  E --> F["Service Manager<br/>/api/service-events"]
  F --> G["Record event<br/>memory array"]
  G --> H["Dashboard Events panel"]
```

## 事件資料格式

Service 送出的事件建議格式：

```json
{
  "service": "port-mgmt",
  "type": "saveData",
  "time": "2026-06-23T17:04:42.892Z",
  "payload": {
    "uuid": "example-id",
    "port": 3001,
    "comment": "user edited row"
  }
}
```

Service Manager 收到後會補上：

| 欄位 | 說明 |
|---|---|
| `id` | Manager 產生的事件 ID |
| `receivedAt` | Manager 收到事件的時間 |
| `service` | 事件來源 service |
| `type` | 事件類型 |
| `time` | service 端事件時間 |
| `payload` | 事件內容 |

## 目前 API

| Method | Path | 用途 |
|---|---|---|
| `GET` | `/api/config` | 讀取 manager 設定與 service 清單 |
| `GET` | `/api/status` | 讀取 PM2 狀態、健康檢查、統計 |
| `GET` | `/api/service-events` | 讀取中央事件 |
| `POST` | `/api/service-events` | 接收 service 傳來的事件 |
| `POST` | `/api/services` | 新增 service |
| `PATCH` | `/api/services/:name/config` | 更新 service 設定 |
| `POST` | `/api/services/:name/start` | 啟動 service |
| `POST` | `/api/services/:name/restart` | 重啟 service |
| `POST` | `/api/services/:name/stop` | 停止 service |
| `DELETE` | `/api/services/:name` | 刪除 service |

## port-mgmt 事件流程

`port_mgmt_v1` 目前是第一個接上中央事件的 service。  
當 `/saveData` 收到資料時，它會：

1. 印出 `console.log('incoming payload:', payload)`
2. 呼叫 `broadcastMessage('saveData', payload)`
3. 將訊息推送到自己的前端 `/events`
4. 將同一份事件 POST 到 Service Manager

```mermaid
sequenceDiagram
  participant U as User
  participant P as port_mgmt page
  participant S as port_mgmt server
  participant M as Service Manager

  U->>P: Submit form
  P->>S: POST /saveData
  S->>S: Save data.json
  S->>P: SSE /events
  S->>M: POST /api/service-events
  M->>M: Store event
  P-->>U: Update local page
```

## 狹窄視窗閱讀建議

為了配合約 400px 寬的手機顯示，本文件採用以下寫法：

- Mermaid 圖多使用 `flowchart TD` 直向排列
- 節點文字保持短句
- 表格欄位數控制在 2 到 3 欄
- 長路徑與程式碼使用 inline code 或 code block
- 避免過寬的左右並排圖

## GitHub Pages 讀取方式

若 HTML 與本文件放在同一層，可用：

```js
const response = await fetch('PROGRAM_FLOW.md', { cache: 'no-store' });
const markdown = await response.text();
```

Mermaid code block 使用標準格式：

````markdown
```mermaid
flowchart TD
  A["Start"] --> B["End"]
```
````

這種格式可被 GitHub Markdown 與自製 HTML renderer 讀取。

## 後續可擴充

目前中央事件保存在記憶體中，Service Manager 重啟後會清空。  
如果需要長期保存，可以擴充為：

- `service-events.json`
- SQLite
- 依 service 分檔保存
- 加入事件搜尋與篩選

```mermaid
flowchart TD
  A["Central events<br/>memory"] --> B{"Need persistence?"}
  B -->|No| C["Keep current design"]
  B -->|Yes| D["Write to file or DB"]
  D --> E["Read events on startup"]
  E --> F["Show history in dashboard"]
```
