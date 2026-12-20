/**
 * Not `out.push(...lines)`: a spread passes every line as a call argument, and a
 * record with enough lines exceeds the engine's argument limit.
 */
export function appendLines(out: string[], lines: readonly string[]): void {
  for (const line of lines) out.push(line);
}
