/**
 * Roda um fluxo salvo num processo Node à parte (nunca no main): conecta no navegador da aba pelo
 * CDP, executa cada `// passo N` em ordem e imprime uma linha JSON com o resultado. Na falha, tira
 * um print. Não fecha o navegador: só sai, e a conexão cai. `params` e `secrets` chegam pela entrada
 * padrão (nunca na linha de comando, que outros processos veem).
 */
export const FLOW_RUNNER_SCRIPT = String.raw`'use strict';
const fs = require('node:fs');
const [corePath, testPath, endpoint, flowFile, shotFile, timeoutArg] = process.argv.slice(2);
const AsyncFunction = (async () => undefined).constructor;
const out = (result) => { process.stdout.write(JSON.stringify(result) + '\n'); process.exit(0); };
const firstLine = (error) => String((error && error.message) || error).split('\n')[0].slice(0, 300);

function parseSteps(source) {
  const steps = [];
  let current = null;
  for (const line of source.split(/\r?\n/)) {
    const marker = /^\/\/ passo (\d+)(?: · (.*))?$/.exec(line);
    if (marker) {
      current = { n: Number(marker[1]), tool: marker[2] || '', code: [] };
      steps.push(current);
    } else if (current) {
      current.code.push(line);
    }
  }
  return steps;
}

function readVars() {
  const raw = fs.readFileSync(0, 'utf8');
  const vars = raw ? JSON.parse(raw) : {};
  return { params: Object.freeze({ ...vars.params }), secrets: Object.freeze({ ...vars.secrets }) };
}

async function main() {
  const { params, secrets } = readVars();
  const { chromium } = require(corePath);
  const { expect } = require(testPath);
  const steps = parseSteps(fs.readFileSync(flowFile, 'utf8'));
  const browser = await chromium.connectOverCDP(endpoint);
  const context = browser.contexts()[0] || (await browser.newContext());
  const page = context.pages().at(-1) || (await context.newPage());
  page.setDefaultTimeout(Number(timeoutArg) || 15000);
  const started = Date.now();
  for (const step of steps) {
    try {
      await new AsyncFunction('page', 'expect', 'params', 'secrets', step.code.join('\n'))(page, expect, params, secrets);
    } catch (error) {
      const screenshot = await page.screenshot({ path: shotFile }).then(() => shotFile, () => null);
      out({ ok: false, steps: steps.length, failedStep: step.n, tool: step.tool, error: firstLine(error), url: page.url(), screenshot });
    }
  }
  out({ ok: true, steps: steps.length, url: page.url(), ms: Date.now() - started });
}

main().catch((error) => out({ ok: false, steps: 0, error: firstLine(error) }));
`;
