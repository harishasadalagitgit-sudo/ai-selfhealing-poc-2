import * as fs from 'fs';
import { checkOllamaHealth, callPhi3 } from './ai-engine/phi-client';
import { generatePrompt } from './ai-engine/prompt-generator';
import { parsePhiResponse } from './ai-engine/parser';
import type { FailureInfo } from './ai-engine/types';

async function main() {
  // Step 1: Health check
  console.log('\n=== Step 1: Ollama health check ===');
  const health = await checkOllamaHealth();
  console.log('Status:', health.ok ? 'OK' : 'FAIL', '|', health.model);
  if (!health.ok) { console.error(health.error); process.exit(1); }

  // Step 2: Load the failure JSON we collected
  console.log('\n=== Step 2: Load failure ===');
  const failurePath = 'artifacts/failures/failure-login-page-should-display-all-login-form-elements.json';
  const failure: FailureInfo = JSON.parse(fs.readFileSync(failurePath, 'utf-8'));
  console.log('Test:', failure.testTitle);
  console.log('Failing locator:', failure.failingLocator);
  console.log('DOM snippet:', failure.domSnapshot?.slice(0, 200));

  // Step 3: Generate prompt
  console.log('\n=== Step 3: Generate prompt ===');
  const prompt = generatePrompt(failure);
  console.log(`Prompt length: ${prompt.length} chars`);
  console.log('Prompt preview:\n' + prompt.slice(0, 400) + '\n...');

  // Step 4: Call Phi-3
  console.log('\n=== Step 4: Call Phi-3 ===');
  console.log('Calling Ollama (this may take 10-30s)…');
  const t0 = Date.now();
  const rawResponse = await callPhi3(prompt);
  console.log(`Response received in ${((Date.now() - t0)/1000).toFixed(1)}s`);
  console.log('Raw response:\n', rawResponse);

  // Step 5: Parse response
  console.log('\n=== Step 5: Parse response ===');
  const patch = parsePhiResponse(rawResponse, failure);
  if (!patch) {
    console.error('Parser returned null — Phi-3 response could not be parsed');
    process.exit(1);
  }
  console.log('\nPatch:');
  console.log(JSON.stringify(patch, null, 2));
}

main().catch(console.error);
