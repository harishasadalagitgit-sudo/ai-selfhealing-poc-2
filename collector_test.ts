import { collectFailures } from './ai-engine/collector';
import { runPlaywrightTests } from './ai-engine/test-runner';

async function main() {
  console.log('\n=== Running tests to generate failure data ===\n');
  const run = runPlaywrightTests('should display all login form');
  console.log('Exit code:', run.exitCode);
  
  console.log('\n=== Collecting failures ===\n');
  const result = await collectFailures();
  
  console.log('\n=== Summary ===');
  console.log('Failures found:', result.failures.length);
  for (const f of result.failures) {
    console.log('\nTest:', f.testTitle);
    console.log('  Failing locator:', f.failingLocator);
    console.log('  Strategy:', f.locatorStrategy);
    console.log('  Category:', f.failureCategory);
    console.log('  Screenshot:', f.screenshotPath ? 'yes' : 'none');
    console.log('  DOM snapshot:', f.domSnapshot ? `${f.domSnapshot.length} chars` : 'none');
  }
}

main().catch(console.error);
