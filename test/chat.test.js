import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, sessionCookie } from './fixture.js';
import { createOpenAIChat } from '../llm/openai.js';
import { runAssistant, systemPrompt, offTopicReply } from '../chat.js';

// A scripted stand-in for the language model, so these tests run offline and cost nothing.
// Each step is a reply, or a function that inspects the request and returns a reply.
function scripted(steps) {
  const requests = [];
  const llm = async request => {
    requests.push({ ...request, messages: structuredClone(request.messages) });
    const step = steps.shift();
    if (!step) throw new Error('unexpected model call');
    return typeof step === 'function' ? step(request) : step;
  };
  return { llm, requests, steps };
}
const say = text => ({ text, toolCalls: [] });
const call = (name, args, id = name + '-1') => ({ text: '', toolCalls: [{ id, name, args }] });
const lastToolResult = request => JSON.parse(request.messages.at(-1).content);

test('without a model the assistant reports itself unavailable and search still works', async t => {
  const { request, register } = await fixture(t);
  assert.equal((await request('/api/chat')).status, 401);
  const cookie = sessionCookie(await register());
  assert.deepEqual(await (await request('/api/chat', { cookie })).json(), { available: false, messages: [] });
  const response = await request('/api/chat', { method: 'POST', body: { message: 'hi' }, cookie });
  assert.equal(response.status, 503);
  assert.equal((await request('/api/search?q=carrots', { cookie })).status, 200);
});

test('the assistant answers from catalogue tools, shows products and remembers the conversation', async t => {
  const model = scripted([
    call('search_products', { max_price: 1 }),
    request => {
      const result = lastToolResult(request);
      assert.deepEqual(result.products.map(product => product.id), ['carrots', 'potatoes']);
      assert.equal(result.products[0].price, '£0.99');
      return call('show_products', { ids: ['carrots', 'potatoes', 'laptops'] });
    },
    request => {
      assert.deepEqual(lastToolResult(request), { shown: ['carrots', 'potatoes'], unknown: ['laptops'] });
      return say('Carrots and potatoes are 99p each.');
    }
  ]);
  const { request, register, restart } = await fixture(t, { llm: model.llm });
  const alice = sessionCookie(await register());
  const send = (message, cookie = alice) => request('/api/chat', { method: 'POST', body: { message }, cookie });

  const response = await send('  products under £1 ');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { reply: 'Carrots and potatoes are 99p each.', products: ['carrots', 'potatoes'] });
  const [first] = model.requests;
  assert.deepEqual(first.messages, [{ role: 'user', content: 'products under £1' }]);
  assert.deepEqual(first.tools.map(tool => tool.name), ['search_products', 'view_basket', 'show_products']);
  assert.match(first.system, /eGrocer/);

  const conversation = [
    { role: 'user', content: 'products under £1', products: [] },
    { role: 'assistant', content: 'Carrots and potatoes are 99p each.', products: ['carrots', 'potatoes'] }
  ];
  await restart();
  assert.deepEqual(await (await request('/api/chat', { cookie: alice })).json(), { available: true, messages: conversation });

  // Earlier turns are sent as plain text; the assistant can read, but not change, the basket.
  await request('/api/basket/carrots', { method: 'PUT', body: { quantity: 2 }, cookie: alice });
  model.steps.push(
    request => {
      assert.deepEqual(request.messages.slice(0, 2), conversation.map(({ role, content }) => ({ role, content })));
      return call('view_basket', {});
    },
    request => {
      const basket = lastToolResult(request);
      assert.deepEqual(basket.lines, [{ id: 'carrots', name: 'Carrots', quantity: 2, subtotal: '£1.98' }]);
      assert.equal(basket.total, '£1.98');
      return say('You have 2 kg of carrots.');
    }
  );
  assert.equal((await (await send('what is in my basket?')).json()).reply, 'You have 2 kg of carrots.');

  const bob = sessionCookie(await register({ email: 'bob@example.com', password: 'another long password' }));
  assert.deepEqual((await (await request('/api/chat', { cookie: bob })).json()).messages, [], 'conversations are private');

  const cleared = await request('/api/chat', { method: 'DELETE', body: {}, cookie: alice });
  assert.deepEqual(await cleared.json(), { available: true, messages: [] });
  assert.deepEqual((await (await request('/api/chat', { cookie: alice })).json()).messages, []);
});

test('chat messages are validated, failures are not saved and only bursts are limited', async t => {
  let time = Date.UTC(2026, 11, 10);
  const model = scripted([]);
  const { request, register } = await fixture(t, { llm: model.llm, now: () => time });
  const cookie = sessionCookie(await register());
  const send = body => request('/api/chat', { method: 'POST', body, cookie });
  const history = async () => (await (await request('/api/chat', { cookie })).json()).messages;

  for (const body of [{}, { message: 5 }, { message: '   ' }, { message: 'x'.repeat(501) }]) {
    assert.equal((await send(body)).status, 400);
  }

  model.steps.push(() => { throw new Error('network down'); });
  const failed = await send({ message: 'hello' });
  assert.equal(failed.status, 503);
  assert.match((await failed.json()).error, /Search still works/);
  assert.deepEqual(await history(), []);

  model.steps.push(...Array(6).fill(call('view_basket', {})));
  const stuck = await (await send({ message: 'loop forever' })).json();
  assert.match(stuck.reply, /try asking another way/);

  let release;
  model.steps.push(() => new Promise(resolve => { release = () => resolve(say('done')); }));
  const slow = send({ message: 'first' });
  while (!release) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal((await send({ message: 'second' })).status, 429, 'one reply at a time per customer');
  release();
  assert.equal((await slow).status, 200);

  time += 60_000;
  model.steps.push(...Array(11).fill(say('ok')));
  for (let i = 0; i < 10; i++) assert.equal((await send({ message: 'question ' + i })).status, 200);
  const burst = await send({ message: 'one too many' });
  assert.equal(burst.status, 429);
  assert.ok(Number(burst.headers.get('retry-after')) > 0);
  time += 31_000;
  assert.equal((await send({ message: 'after a pause' })).status, 200, 'there is no daily limit');
});

test('the prompt sets a clear scope, and off-topic or overlong replies become the standard redirect', async () => {
  assert.match(systemPrompt, /general maths and homework/);
  assert.match(systemPrompt, /how much are 3 kg of carrots/, 'shopping sums stay in scope');
  assert.ok(systemPrompt.includes(offTopicReply));

  const reply = async (...steps) => runAssistant({ llm: scripted(steps).llm, message: 'q', basket: () => ({}) });
  assert.deepEqual(await reply(say(offTopicReply)), { reply: offTopicReply, products: [] });
  assert.deepEqual(await reply(call('show_products', { ids: ['apples'] }), say('Sure! I can only help with shopping at eGrocer, so…')),
    { reply: offTopicReply, products: [] }, 'a redirect with extra words is cleaned up');
  assert.deepEqual(await reply(say('Here is a long essay. '.repeat(40))), { reply: offTopicReply, products: [] });
  assert.deepEqual(await reply(say('Sure:\n```python\nprint(1)\n```')), { reply: offTopicReply, products: [] });
  assert.deepEqual(await reply(say('3 kg of carrots costs £2.97.')), { reply: '3 kg of carrots costs £2.97.', products: [] });
});

test('the OpenAI adapter converts messages and tool calls both ways', async () => {
  const sent = [];
  const replies = [
    { choices: [{ message: { content: null, tool_calls: [
      { id: 'c1', type: 'function', function: { name: 'search_products', arguments: '{"max_price":1}' } },
      { id: 'c2', type: 'function', function: { name: 'show_products', arguments: '{bad json' } }
    ] } }] },
    { choices: [{ message: { content: 'Carrots are 99p.' } }] }
  ];
  const client = { chat: { completions: { create: async (body, options) => {
    sent.push({ body, options });
    return replies.shift();
  } } } };
  const llm = createOpenAIChat({ client, model: 'test-model' });
  const tool = { name: 'view_basket', description: 'Read the basket', parameters: { type: 'object', properties: {} } };
  const signal = AbortSignal.timeout(1000);

  const first = await llm({ system: 'Be brief.', tools: [tool], signal, messages: [
    { role: 'user', content: 'cheap?' },
    { role: 'assistant', content: '', toolCalls: [{ id: 'c0', name: 'view_basket', args: {} }] },
    { role: 'tool', toolCallId: 'c0', content: '{"count":0}' }
  ] });
  assert.deepEqual(first, { text: '', toolCalls: [
    { id: 'c1', name: 'search_products', args: { max_price: 1 } },
    { id: 'c2', name: 'show_products', args: null }
  ] });
  assert.equal(sent[0].body.model, 'test-model');
  assert.equal(sent[0].body.max_completion_tokens, 1000, 'room for reasoning and a short reply, not an essay');
  assert.equal(sent[0].options.signal, signal);
  assert.deepEqual(sent[0].body.tools, [{ type: 'function', function: tool }]);
  assert.deepEqual(sent[0].body.messages, [
    { role: 'developer', content: 'Be brief.' },
    { role: 'user', content: 'cheap?' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'c0', type: 'function', function: { name: 'view_basket', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'c0', content: '{"count":0}' }
  ]);

  assert.deepEqual(await llm({ system: 'Be brief.', tools: [tool], messages: [{ role: 'user', content: 'hi' }] }),
    { text: 'Carrots are 99p.', toolCalls: [] });
});
