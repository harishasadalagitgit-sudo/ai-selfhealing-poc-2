# AI Self-Healing Test Automation using Small Language Models - PoC

## Overview

Automated UI test suites break frequently as web applications evolve. 
When element identifiers are renamed, test selectors become stale and the entire test run fails — requiring costly manual intervention.
This dissertation implements an **AI-driven self-healing mechanism** that uses a locally-deployed Small Language Model (**Phi-3 Mini 3.8B via Ollama**) to:
  1. Detect broken Playwright test selectors from test failure reports
  2. Inspect the live page DOM using a headless browser
  3. Generate a replacement selector using chain-of-thought prompt engineering
  4. Validate the suggestion against the running application (composite score 0–100)
  5. Patch the test file — after human approval or in CI auto-approve mode
  6. Roll back automatically if the post-patch re-run fails

Proof experiments demonstrate good composite confidence on two independent selector-rename scenarios, with Phi-3 identifying the exact renamed element in both cases.

## Tech Stack

| Component         |       Technology               |
|-------------------|------------------------------- |
| Test framework    | Playwright(TypeScript)         |
| Language model    | Phi-3 Mini 3.8B via Ollama     |
| Web application   | Express.js + static HTML pages |
| Language          | TypeScript (ts-node, Node 18+) |
| BrowserAutomation | Playwright Chromium (headless) |
| Report format     | Playwright JSON reporter       |

## Prerequisites

- **Node.js** 18 or higher
- **Ollama** installed and running — [ollama.ai](https://ollama.ai)
- **Phi-3** model pulled locally

```bash
# Pull the model (one-time, ~2.3 GB)
ollama pull phi3

# Verify Ollama is running
curl http://127.0.0.1:11434/api/tags
```

---

## Installation

```bash
git clone <repo-url>
cd ai-selfhealing-poc2

npm install
npx playwright install chromium
```

---

## Quick Start

### 1. Start the web application
```bash
npm run webapp
# Express server starts at http://localhost:3000
```

### 2. Run the Playwright test suite
```bash
npm test
```

### 3. Run the self-healing engine
```bash
# Interactive mode — shows confidence breakdown, asks y/n before patching
npm run heal

# CI / automated mode — auto-approves patches scoring ≥ 95/100
npm run heal -- --auto
```

### 4. Generate academic proof artifacts
```bash
npx ts-node proof-demo.ts
# Evidence saved to artifacts/proof/
```

---

## How It Works

```
┌─────────────────────────────────────────────────────────────┐
│  1. Playwright test fails — selector not found              │
│                      │                                      |
│  2. Collector parses test-results.json                      │
│     → extracts failing locator + classifies failure         │
│                      │                                      │
│  3. DOM Extractor launches headless browser                 │
│     → authenticates + captures live page innerHTML          │
│                      │                                      │
│  4. Prompt Generator builds chain-of-thought prompt         │
│     → includes DOM, id= attribute list, worked example      │
│                      │                                      │
│  5. Phi-3 Client calls Ollama REST API                      │
│     → POST http://127.0.0.1:11434/api/generate              │
│                      │                                      │
│  6. Parser extracts JSON from Phi-3 response                │
│     → sanitises JSON, normalises selector                   │
│                      │                                      │
│  7. Validator scores the patch (0–100)                      │
│     DOM found (45) + syntax (25) + type (20) + Phi-3 (10)   │
│                      │                                      │
│  8. Human approval gate  →  patch applied to test file      │
│     (or auto-approved in CI mode if score ≥ 95)             │
│                      │                                      │
│  9. Full suite re-run → rollback from .bak if it fails      │
└─────────────────────────────────────────────────────────────┘
```

### Confidence Scoring
|---------------------|--------|------------------------------------  |
|     Dimension       | Points |           Method                     |
|---------------------|--------|------------------------------------  |
| DOM element found   |   45   | Live browser `locator().count() > 0` |
| Syntactically valid |   25   | CSS selector parses without error    |
| FailureType aligned |   20   | Category matches `broken-selector`   |
| Phi-3 self-confiden |   10   | Phi-3's reported confidence × 0.1    |
| **Total**           |   100  | **Threshold to apply: 95**           |
|---------------------|--------|------------------------------------  |
---

## Project Structure
```
ai-selfhealing-poc2/
│
├── webapp/
│   ├── server.ts              #Express REST API (port 3000)
│   └── public/
│       ├── login.html
│       ├── dashboard.html
│       ├── rooms.html
│       └── booking.html
│
├── tests/
│   ├── helpers/auth.ts        #REST auth helper (loginViaApi)
│   ├── login.spec.ts          #8 tests
│   ├── dashboard.spec.ts      #8 tests
│   ├── rooms.spec.ts          #12 tests
│   └── booking.spec.ts        #11 tests
│
├── ai-engine/
│   ├── types.ts               #Shared TypeScript interfaces
│   ├── test-runner.ts         #Runs Playwright, reads JSON report
│   ├── collector.ts           #Parses failures, classifies category
│   ├── dom-extractor.ts       #Headless browser → sanitised DOM
│   ├── prompt-generator.ts    #Chain-of-thought prompt builder
│   ├── phi-client.ts          #Ollama REST API client
│   ├── parser.ts              #JSON extractor + sanitiser
│   ├── validator.ts           #Composite confidence scorer
│   ├── patcher.ts             #Backup + string replace + rollback
│   ├── self-healer.ts         #Full pipeline orchestrator
│   └── main.ts                #CLI entry point
│
├── proof-demo.ts              #Academic evidence generator
├── artifacts/                 #Generated output (gitignored)
├── CLAUDE.md                  #Claude Code repository guide
├── softwaredesign.md          #Architecture and module design
├── memory.md                  #Implementation quick-reference
├── playwright.config.ts
├── tsconfig.json
└── package.json
```

---

## npm Scripts
|--------------------------|------------------------------------------------|
|     Script               |           Description                          |
|--------------------------|------------------------------------------------|
| `npm run webapp`         | Start Express web application on port 3000     |
| `npm test`               | Run all 39 Playwright tests (headless)         |
| `npm run test:headed`    | Run tests with visible browser                 |
| `npm run test:ui`        | Open Playwright interactive UI mode            |
| `npm run heal`           | Run self-healing engine (interactive approval) |
| `npm run heal -- --auto` | Run in CI mode (auto-approve patches ≥ 95/100) |
|--------------------------|------------------------------------------------|
---

## Proof of Concept Results

Two scenarios were executed with real Playwright failures and full pipeline evidence:
|------------------|---------------------|--------------------|----------------------|---------|
|     Scenario     |     Broken Selector |     Renamed To     |   Phi-3 Suggested    | Score   |
|------------------|---------------------|--------------------|----------------------|---------|
| Dashboard button | `#manage-rooms-btn` | `#nav-rooms-btn`   | `#nav-rooms-btn` ✓   | 100/100 |
| Rooms button     | `#add-room-btn`     | `#create-room-btn` | `#create-room-btn` ✓ | 100/100 |
|------------------|---------------------|--------------------|----------------------|---------|
Evidence artifacts saved to `artifacts/proof/` — 7 files per scenario (failure report, prompt, Phi-3 response, parsed patch, DOM verification, verdict).

|----------------------|-------------|--------------------------|
| Confidence threshold | `95 / 100`  | `ai-engine/validator.ts` |
| Per-test timeout     | `30 000 ms` | `playwright.config.ts`   |
| Web app port         | `3000`      | `webapp/server.ts`       |
|----------------------|-------------|--------------------------|
---

## Academic Context

This repository is the implementation artifact for the dissertation:

**"AI-Small Language Model for Self-Healing Automation"**

- **Institution:** Birla Institute of Technology & Science, Pilani (Rajasthan)
- **Programme:** MTech, Artificial Intelligence and Machine Learning
- **Course:** AIMLCZG628T — Dissertation
- **Student:** HARISHA SADALA · ID: 2024AB05149
- **Supervisor:** Hyun Chul Kim · Senior Staff Engineer, Five9, Melbourne
- **Examiner:** Nathan Ning · Senior Software Engineer, Five9, Melbourne

The project investigates whether a locally-deployed Small Language Model can replace manual engineer effort in repairing broken UI test selectors — delivering privacy-preserving, zero-cost, offline-capable self-healing for enterprise CI/CD pipelines.

---

## Known Limitations

- Phi-3 accuracy degrades on pages with large or deeply nested DOMs beyond ~4000 characters
- Patcher uses string replacement — not AST-aware; may affect comments containing the selector string
- Timing and navigation failures are classified but not yet validated end-to-end
- Booking test state accumulates between runs when using `reuseExistingServer: true`
- `#type-filter` in `rooms.html` is referenced by page JavaScript — do not rename it

---

## License

Academic research project — not licensed for commercial use.
## Configuration

Key settings and where to change them:
|-----------------|----------------------------|---------------------------|
|     Setting     |       Value                |           File            |
|-----------------|----------------------------|---------------------------|
| Ollama endpoint | `http://127.0.0.1:11434`   | `ai-engine/phi-client.ts` |
| Model           | `phi3:latest`              | `ai-engine/phi-client.ts` |
| Temperature     | `0.1` (near-deterministic) | `ai-engine/phi-client.ts` |
|-----------------|----------------------------|---------------------------|
