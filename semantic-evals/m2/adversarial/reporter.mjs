// Consume the structured test events. A loader, runtime or fixture error is
// never an assertion kill, even if a different test failed by assertion.
export default async function* outcomes(events) {
  const result = { passed: [], assertions: [], invalid: [] };
  for await (const { type, data } of events) {
    if (type !== "test:pass" && type !== "test:fail") continue;
    if (data.skip || data.todo) result.invalid.push(data.name);
    else if (type === "test:pass") result.passed.push(data.name);
    else if (data.details.error?.cause?.code === "ERR_ASSERTION") result.assertions.push(data.name);
    else result.invalid.push(data.name);
  }
  yield JSON.stringify(result);
}
