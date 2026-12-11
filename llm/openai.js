// OpenAI adapter for the shopping assistant.
//
// Every adapter is a function: ({ system, messages, tools, signal }) => { text, toolCalls }.
//   messages: { role: 'user', content }
//             { role: 'assistant', content, toolCalls?: [{ id, name, args }] }
//             { role: 'tool', toolCallId, content }
//   tools:    [{ name, description, parameters }] with parameters as JSON Schema
//   toolCalls in the reply have args parsed from JSON, or null when the model sent invalid JSON.
// To use another provider, such as Claude, write another file with the same shape and choose it in server.js.

export function createOpenAIChat({ apiKey, model, client, reasoningEffort, maxTokens = 1000 }) {
  let ready = client ? Promise.resolve(client) : undefined;
  const connect = () => ready ??= import('openai').then(({ default: OpenAI }) =>
    new OpenAI({ apiKey, timeout: 20_000, maxRetries: 1 }));

  return async function chat({ system, messages, tools, signal }) {
    const openai = await connect();
    const completion = await openai.chat.completions.create({
      model,
      messages: [{ role: 'developer', content: system }, ...messages.map(toOpenAI)],
      tools: tools.map(tool => ({ type: 'function', function: tool })),
      max_completion_tokens: maxTokens,
      ...(reasoningEffort && { reasoning_effort: reasoningEffort })
    }, { signal });
    const message = completion.choices[0]?.message ?? {};
    return {
      text: message.content ?? '',
      toolCalls: (message.tool_calls ?? []).filter(call => call.type === 'function').map(call => ({
        id: call.id, name: call.function.name, args: parse(call.function.arguments)
      }))
    };
  };
}

function toOpenAI(message) {
  if (message.role === 'tool') return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
  if (message.role === 'assistant' && message.toolCalls?.length) {
    return {
      role: 'assistant',
      content: message.content || null,
      tool_calls: message.toolCalls.map(call => ({
        id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args ?? {}) }
      }))
    };
  }
  return { role: message.role, content: message.content };
}

function parse(json) {
  try {
    const value = JSON.parse(json || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}
