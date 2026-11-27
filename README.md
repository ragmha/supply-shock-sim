# Supply Shock Simulator

A demo for the Octocat Supply stack: break a (fictional) supplier, see which orders slip, and compare
mitigation strategies live. A built-in chaos panel injects API faults so **Azure SRE Agent** can pick up
the Azure Monitor alert and investigate.

> All suppliers, customers and orders are synthetic demo data.

## Architecture

| Layer | Tech |
| --- | --- |
| Frontend | React 19, Vite, Tailwind CSS 4 (`web/`) |
| API | TypeScript, Express 5 (`server/`) |
| Database | SQLite (`node:sqlite`, seeded in-memory at startup) |
| Hosting | Azure Container Apps + Azure Container Registry |
| Telemetry | Application Insights via Azure Monitor OpenTelemetry |
| Alerts | Metric alerts on failed requests (Sev1) and response time > 2s (Sev2) |
| Ops | Azure SRE Agent scoped to the resource group, Review mode, high access |
| CI/CD | GitHub Actions with OIDC to a user-assigned managed identity (no secrets) |

## Run locally

```powershell
cd server; npm install; npm run dev     # API on :8080
cd web;    npm install; npm run dev     # UI on :5173, proxies /api
```

Tests: `cd server; npm test`

## Deploy to Azure

```powershell
az login
pwsh ./infra/deploy.ps1   # defaults: rg-supply-shock-sim, swedencentral, ragmha/supply-shock-sim
```

The script provisions infrastructure and the SRE Agent, builds the image in ACR, deploys the container app,
and sets the GitHub Actions variables. After that, every push to `main` builds and deploys automatically.

## Demo script

1. Pick **Cedar Textiles**, drag the delay to ~12 days and surge to +20%. Show *Smart mix* is recommended.
2. Click a strategy card to show the order-level impact table.
3. In the **Ops chaos panel**, enter the chaos key and click **Failing supplier API (60%)**.
   Keep moving the sliders to generate traffic.
4. Within ~5 minutes the `alert-supplyshock-failed-requests` alert fires. Open
   [sre.azure.com](https://sre.azure.com) → `sre-supplyshock` → the incident thread.
5. Ask the agent for the root cause and a mitigation; approve it (Review mode) or click **Healthy**.

Get the chaos key:

```powershell
az containerapp secret show -n ca-supplyshock -g rg-supply-shock-sim --secret-name chaos-key --query value -o tsv
```

## One-time SRE Agent setup (portal)

1. [sre.azure.com](https://sre.azure.com) → `sre-supplyshock` → **Incidents** → confirm **Azure Monitor** is the
   connected platform.
2. **Triggers & response plans** → create a plan for Sev1–Sev2 alerts in **Review** mode.
3. Optional: **Connectors → Code repositories** → add this GitHub repo so the agent can correlate deployments.

## Clean up

```powershell
az group delete -n rg-supply-shock-sim --yes --no-wait
```
