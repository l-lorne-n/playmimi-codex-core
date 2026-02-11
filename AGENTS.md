# AGENT.md — playmimi (闭源云端版)

## 项目定位

本项目 `playmimi` 是 **闭源云端版**，部署于 Vercel，使用以下核心技术栈：

- **框架**: Next.js
- **数据库**: PostgreSQL (Neon Serverless)
- **ORM**: Drizzle ORM (仅 PostgreSQL dialect)
- **认证**: Clerk
- **存储**: Vercel Blob / AWS S3

本项目 **不** 支持 SQLite，**不** 支持 Better Auth。不要花费精力在这两者上，专注于云端版本的稳定性和功能开发。

## 开源版 (`../playmimi_open`)

`playmimi_open` 是本项目的 **开源版本**，技术栈有所不同：

- **框架**: Nitro + Hono
- **数据库**: 支持 SQLite + PostgreSQL (多 dialect)
- **认证**: Better Auth
- **定位**: 可自托管的开源替代方案，并且可以存在桌面端。

## 开发工作流

1. **所有新功能、新界面、新特性，均需要在本项目 (`playmimi`) 中先行实现和验证。**
2. 功能稳定后，通过 **cherry-pick** 的方式移植到开源版 (`playmimi_open`) 中。
3. 移植时需注意技术栈差异（Next.js → Nitro+Hono，Clerk → Better Auth，PostgreSQL-only → 多 dialect）。

## 注意事项

- 本项目数据库只需维护 `schema-pg.ts`，无需维护 SQLite schema。
- 不要引入 `better-sqlite3` 或任何 SQLite 相关依赖。
- 不要引入 `better-auth` 或相关适配代码。
- 环境变量中不需要 `DB_DIALECT` 或 `SQLITE_PATH`。


These examples should be used as guidance when configuring Sentry functionality within a project.

# Exception Catching

Use `Sentry.captureException(error)` to capture an exception and log the error in Sentry.
Use this in try catch blocks or areas where exceptions are expected

# Tracing Examples

Spans should be created for meaningful actions within an applications like button clicks, API calls, and function calls
Use the `Sentry.startSpan` function to create a span
Child spans can exist within a parent span

## Custom Span instrumentation in component actions

The `name` and `op` properties should be meaninful for the activities in the call.
Attach attributes based on relevant information and metrics from the request

```javascript
function TestComponent() {
  const handleTestButtonClick = () => {
    // Create a transaction/span to measure performance
    Sentry.startSpan(
      {
        op: "ui.click",
        name: "Test Button Click",
      },
      (span) => {
        const value = "some config";
        const metric = "some metric";

        // Metrics can be added to the span
        span.setAttribute("config", value);
        span.setAttribute("metric", metric);

        doSomething();
      },
    );
  };

  return (
    <button type="button" onClick={handleTestButtonClick}>
      Test Sentry
    </button>
  );
}
```

## Custom span instrumentation in API calls

The `name` and `op` properties should be meaninful for the activities in the call.
Attach attributes based on relevant information and metrics from the request

```javascript
async function fetchUserData(userId) {
  return Sentry.startSpan(
    {
      op: "http.client",
      name: `GET /api/users/${userId}`,
    },
    async () => {
      const response = await fetch(`/api/users/${userId}`);
      const data = await response.json();
      return data;
    },
  );
}
```

# Logs

Where logs are used, ensure Sentry is imported using `import * as Sentry from "@sentry/nextjs"`
Enable logging in Sentry using `Sentry.init({  enableLogs: true })`
Reference the logger using `const { logger } = Sentry`
Sentry offers a consoleLoggingIntegration that can be used to log specific console error types automatically without instrumenting the individual logger calls

## Configuration

In NextJS the client side Sentry initialization is in `instrumentation-client.(js|ts)`, the server initialization is in `sentry.server.config.ts` and the edge initialization is in `sentry.edge.config.ts`
Initialization does not need to be repeated in other files, it only needs to happen the files mentioned above. You should use `import * as Sentry from "@sentry/nextjs"` to reference Sentry functionality

### Baseline

```javascript
import * as Sentry from "@sentry/nextjs";

Sentry.init({
  dsn: "https://ac059d7c9335ca24bd87111d5328324d@o4510411750768640.ingest.us.sentry.io/4510779899052032",

  enableLogs: true,
});
```

### Logger Integration

```javascript
Sentry.init({
  dsn: "https://ac059d7c9335ca24bd87111d5328324d@o4510411750768640.ingest.us.sentry.io/4510779899052032",
  integrations: [
    // send console.log, console.warn, and console.error calls as logs to Sentry
    Sentry.consoleLoggingIntegration({ levels: ["log", "warn", "error"] }),
  ],
});
```

## Logger Examples

`logger.fmt` is a template literal function that should be used to bring variables into the structured logs.

```javascript
logger.trace("Starting database connection", { database: "users" });
logger.debug(logger.fmt`Cache miss for user: ${userId}`);
logger.info("Updated profile", { profileId: 345 });
logger.warn("Rate limit reached for endpoint", {
  endpoint: "/api/results/",
  isEnterprise: false,
});
logger.error("Failed to process payment", {
  orderId: "order_123",
  amount: 99.99,
});
logger.fatal("Database connection pool exhausted", {
  database: "users",
  activeConnections: 100,
});
```