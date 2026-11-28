/** Serialize JSON into the text result understood by MCP tool clients. */
export function jsonToolResult(data: unknown, indentation: 0 | 2 = 2) {
  return {
    content: [
      { type: 'text' as const, text: JSON.stringify(data, null, indentation) },
    ],
  };
}
